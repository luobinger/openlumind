//! Only the agent's list_dir uses this narrower, bounded view of a workspace.
use super::{
    blocked_home_subpath, home_dir, skip_walk_entry, WorkspaceDirEntry, WorkspaceDirListing,
    ALLOWED_ROOTS, MAX_FILE,
};
use ignore::gitignore::{Gitignore, GitignoreBuilder};
use std::ffi::{CStr, CString, OsStr};
use std::fs::{File, OpenOptions};
use std::io::{self, BufRead, Read};
use std::os::fd::{AsRawFd, FromRawFd, IntoRawFd, RawFd};
use std::os::unix::ffi::OsStrExt;
use std::os::unix::fs::OpenOptionsExt;
use std::path::{Component, Path, PathBuf};

const MAX_ENTRIES: usize = 500;
const DIR_FLAGS: i32 = libc::O_DIRECTORY | libc::O_NOFOLLOW;

// realpath is useful for link policy and cycle detection, but it doesn't identify
// the object we ended up opening. Ask the kernel about that descriptor instead.
#[cfg(target_os = "macos")]
fn descriptor_path(file: &File) -> io::Result<PathBuf> {
    let mut bytes = [0u8; libc::PATH_MAX as usize];
    // SAFETY: F_GETPATH writes at most PATH_MAX bytes to this live buffer.
    if unsafe { libc::fcntl(file.as_raw_fd(), libc::F_GETPATH, bytes.as_mut_ptr()) } < 0 {
        return Err(io::Error::last_os_error());
    }
    let path = CStr::from_bytes_until_nul(&bytes).map_err(|_| io::ErrorKind::InvalidData)?;
    Ok(Path::new(OsStr::from_bytes(path.to_bytes())).to_owned())
}

#[cfg(target_os = "linux")]
fn descriptor_path(file: &File) -> io::Result<PathBuf> {
    std::fs::read_link(format!("/proc/self/fd/{}", file.as_raw_fd()))
}

fn verify(file: &File, expected: &Path) -> io::Result<()> {
    let actual = descriptor_path(file)?;
    if actual != expected || blocked_home_subpath(&actual).is_some() {
        return Err(io::Error::new(io::ErrorKind::PermissionDenied, "workspace path changed or protected"));
    }
    Ok(())
}

// Every openat gets a single component, never an absolute path, '..' or a
// multi-component string whose intermediate links would escape O_NOFOLLOW.
fn open_at(parent: &File, name: &OsStr, flags: i32) -> io::Result<File> {
    let name = CString::new(name.as_bytes())?;
    // SAFETY: the parent and nul-terminated name live through the call. No creation flags.
    let fd = unsafe {
        libc::openat(
            parent.as_raw_fd(),
            name.as_ptr(),
            libc::O_RDONLY | libc::O_CLOEXEC | libc::O_NOFOLLOW | flags,
        )
    };
    if fd < 0 {
        return Err(io::Error::last_os_error());
    }
    // SAFETY: openat returned a fresh owned descriptor.
    Ok(unsafe { File::from_raw_fd(fd) })
}

fn descend(root: &File, relative: &Path) -> io::Result<File> {
    let mut current = root.try_clone()?;
    for component in relative.components() {
        let Component::Normal(name) = component else { return Err(io::ErrorKind::InvalidInput.into()) };
        current = open_at(&current, name, libc::O_DIRECTORY)?;
    }
    Ok(current)
}

// The tree's gitignore_for_root reopens by path. Keep its two sources and
// precedence, but don't let a link in either source read files outside this root.
fn ignore_rules(root: &File, base: &Path) -> io::Result<Gitignore> {
    let mut builder = GitignoreBuilder::new(base);
    for relative in [".gitignore", ".git/info/exclude"] {
        let path = Path::new(relative);
        let Ok(parent) = descend(root, path.parent().unwrap()) else { continue };
        let Ok(file) = open_at(&parent, path.file_name().unwrap(), libc::O_NONBLOCK) else { continue };
        let absolute = base.join(relative);
        if !file.metadata()?.is_file() {
            continue;
        }
        verify(&file, &absolute)?;
        // A single giant ignore line must not turn a bounded listing into an
        // unbounded allocation. Never silently recurse with incomplete rules.
        let mut bytes = Vec::new();
        file.take(MAX_FILE + 1).read_to_end(&mut bytes)?;
        if bytes.len() as u64 > MAX_FILE {
            return Err(io::Error::new(io::ErrorKind::InvalidData, "workspace ignore file too large"));
        }
        for (i, line) in bytes.as_slice().lines().map_while(Result::ok).enumerate() {
            let line = if i == 0 { line.trim_start_matches('\u{feff}') } else { &line };
            let _ = builder.add_line(Some(absolute.clone()), line);
        }
    }
    Ok(builder.build().unwrap_or_else(|_| Gitignore::empty()))
}

struct Directory(*mut libc::DIR);

impl Drop for Directory {
    fn drop(&mut self) {
        // SAFETY: only created by fdopendir on success, closed exactly once.
        unsafe { libc::closedir(self.0); }
    }
}

impl Directory {
    fn open(file: File, expected: &Path) -> io::Result<Self> {
        verify(&file, expected)?;
        // SAFETY: fdopendir takes ownership only on success. No path is reopened.
        let stream = unsafe { libc::fdopendir(file.as_raw_fd()) };
        if stream.is_null() { return Err(io::Error::last_os_error()); }
        let _ = file.into_raw_fd();
        Ok(Self(stream))
    }

    fn next(&mut self) -> io::Result<Option<String>> {
        loop {
            // SAFETY: errno is thread-local. Clear it immediately before readdir
            // to distinguish EOF from an I/O error. Copy d_name before advancing.
            let entry = unsafe {
                #[cfg(target_os = "macos")]
                { *libc::__error() = 0; }
                #[cfg(target_os = "linux")]
                { *libc::__errno_location() = 0; }
                libc::readdir(self.0)
            };
            if entry.is_null() {
                let error = io::Error::last_os_error();
                return if error.raw_os_error() == Some(0) { Ok(None) } else { Err(error) };
            }
            // SAFETY: the live, exclusively borrowed stream owns this nul-terminated name.
            let name = unsafe { CStr::from_ptr(std::ptr::addr_of!((*entry).d_name).cast()) };
            if matches!(name.to_bytes(), b"." | b"..") { continue; }
            // Lossy replacement could send recursion into a different, valid UTF-8 sibling.
            return Ok(Some(name.to_str().map_err(|_| io::ErrorKind::InvalidData)?.to_owned()));
        }
    }

    fn batch(
        &mut self,
        limit: usize,
        root: &File,
        base: &Path,
        path: &Path,
        rules: &Gitignore,
    ) -> io::Result<WorkspaceDirListing> {
        let mut entries = Vec::with_capacity(limit);
        // Do not read even one extra entry to probe for EOF. An exact fit is
        // conservatively reported as truncated so the next level never overspends.
        while entries.len() < limit {
            let Some(name) = self.next()? else { break };
            let child = path.join(&name);
            // SAFETY: the stream remains live, dirfd is borrowed only for fstatat.
            let kind = file_kind(unsafe { libc::dirfd(self.0) }, OsStr::new(&name))?;
            let (is_dir, outside_workspace) = if kind == libc::S_IFLNK {
                link_kind(root, base, &child)?
            } else {
                (kind == libc::S_IFDIR, false)
            };
            let ignored = skip_walk_entry(&name, is_dir)
                || rules.matched_path_or_any_parents(&child, is_dir).is_ignore();
            entries.push(WorkspaceDirEntry { name, is_dir, ignored, outside_workspace });
        }
        Ok(WorkspaceDirListing {
            truncated: entries.len() == limit,
            entries,
        })
    }
}

fn file_kind(parent: RawFd, name: &OsStr) -> io::Result<libc::mode_t> {
    let name = CString::new(name.as_bytes())?;
    let mut stat = std::mem::MaybeUninit::<libc::stat>::uninit();
    // SAFETY: fstatat initializes stat on success; never follow an unverified link.
    if unsafe { libc::fstatat(parent, name.as_ptr(), stat.as_mut_ptr(), libc::AT_SYMLINK_NOFOLLOW) } < 0 {
        return Err(io::Error::last_os_error());
    }
    Ok(unsafe { stat.assume_init() }.st_mode & libc::S_IFMT)
}

fn link_kind(root: &File, base: &Path, child: &Path) -> io::Result<(bool, bool)> {
    // Only resolve here; never enumerate a link target. Broken links remain leaf entries.
    let Ok(target) = child.canonicalize() else { return Ok((false, false)) };
    let Ok(relative) = target.strip_prefix(base) else { return Ok((false, true)) };
    if blocked_home_subpath(&target).is_some() { return Ok((false, true)); }
    if relative.as_os_str().is_empty() { return Ok((true, false)); }
    let parent = descend(root, relative.parent().unwrap())?;
    let kind = file_kind(parent.as_raw_fd(), relative.file_name().unwrap())?;
    Ok((kind == libc::S_IFDIR, false))
}

pub(super) fn list(base: &Path, path: &Path, limit: usize) -> Result<WorkspaceDirListing, String> {
    // ALLOWED_ROOTS also contains bootstrap HOME. Neither that implicit grant,
    // temp directories nor grant_read_path qualify as a selected workspace.
    let home = home_dir().ok_or("workspace root unavailable")?;
    let canonical_home = std::fs::canonicalize(&home).map_err(|e| e.to_string())?;
    if limit == 0 || !base.is_absolute() || base == canonical_home || base == Path::new(&home)
        || !ALLOWED_ROOTS.lock().map_err(|e| e.to_string())?.iter().any(|r| r == base)
    {
        return Err("explicit registered workspace and positive limit required".into());
    }
    let relative = path.strip_prefix(base).map_err(|_| "outside current workspace")?;
    enumerate(base, relative, limit.min(MAX_ENTRIES)).map_err(|e| e.to_string())
}

fn enumerate(base: &Path, relative: &Path, limit: usize) -> io::Result<WorkspaceDirListing> {
    let root = OpenOptions::new().read(true).custom_flags(DIR_FLAGS).open(base)?;
    verify(&root, base)?;
    let dir = descend(&root, relative)?;
    let path = base.join(relative);
    let rules = ignore_rules(&root, base)?;
    let mut stream = Directory::open(dir, &path)?;
    stream.batch(limit, &root, base, &path, &rules)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::files::{read_dir, read_workspace_dir, register_workspace_root, roots_serial};
    use std::fs;
    use std::os::unix::fs::symlink;

    fn scratch() -> PathBuf {
        let path = std::env::temp_dir().join(format!("list-dir-{}", uuid::Uuid::new_v4()));
        fs::create_dir(&path).unwrap();
        path.canonicalize().unwrap()
    }

    fn text(path: &Path) -> String {
        path.to_str().unwrap().to_owned()
    }

    #[test]
    fn only_the_selected_registered_root_counts_even_for_globally_readable_paths() {
        let _roots = roots_serial();
        let base = scratch();
        let home = base.join("home");
        let other = base.join("other");
        fs::create_dir_all(home.join(".ssh")).unwrap();
        fs::create_dir(&other).unwrap();
        let _env = crate::test_env::EnvGuard::set(&[("HOME", home.to_str())]);
        let read = |root: &Path, dir: &Path| read_workspace_dir(text(root), text(dir), 10);
        assert!(read(&base, &base).is_err(), "temp alone isn't registration");
        register_workspace_root(text(&base)).unwrap();
        assert!(read(&home, &home).is_err(), "bootstrap HOME isn't a workspace");
        assert!(read(&base, &home.join(".ssh")).is_err(), "protected even under a registered parent");
        assert!(read(&other, &other).is_err(), "subdirectory isn't itself a registered root");
        register_workspace_root(text(&other)).unwrap();
        assert!(read(&other, &base).is_err(), "a different registered workspace isn't current");
        assert!(read(&other, &other).unwrap().entries.is_empty());
        assert!(read(&other, &other.join("missing")).is_err());
        fs::write(other.join("file"), "ok").unwrap();
        assert!(read(&other, &other.join("file")).is_err());
        fs::remove_dir_all(base).unwrap();
    }

    #[test]
    fn real_batches_keep_ignore_rules_and_resolve_in_workspace_aliases_without_following_others() {
        let _roots = roots_serial();
        let _env = crate::test_env::EnvGuard::serial();
        let root = scratch();
        let other = scratch();
        let src = root.join("src");
        let sub = src.join("子目录");
        fs::create_dir_all(&sub).unwrap();
        fs::write(sub.join("part.txt"), "part").unwrap();
        fs::create_dir_all(root.join(".git/info")).unwrap();
        fs::write(root.join(".git/info/exclude"), "local/\n").unwrap();
        fs::write(root.join(".gitignore"), "src/generated/\n*.tmp\n!keep.tmp\n").unwrap();
        for name in ["generated", "local", "node_modules"] { fs::create_dir(src.join(name)).unwrap(); }
        for name in ["ignored.tmp", "keep.tmp"] { fs::write(src.join(name), "").unwrap(); }
        symlink("src", root.join("alias")).unwrap();
        symlink(&root, src.join("loop")).unwrap();
        symlink(&other, root.join("other")).unwrap();
        symlink("missing", root.join("dangling")).unwrap();
        register_workspace_root(text(&root)).unwrap();
        let read = |path: &Path| read_workspace_dir(text(&root), text(path), 50);
        let first = read(&root).unwrap();
        assert!(!first.truncated);
        let at = |name: &str| first.entries.iter().find(|e| e.name == name).unwrap();
        assert!(at(".git").ignored && at("alias").is_dir && at("other").outside_workspace);
        assert!(!at("dangling").is_dir);
        // The host only passes resolved targets; opening an unresolved alias must not follow it.
        assert!(read(&root.join("alias")).is_err());
        let alias = crate::core_zone::core_zone_realpath(text(&root.join("alias"))).unwrap();
        assert_eq!(alias, text(&src));
        let second = read(Path::new(&alias)).unwrap();
        let child = |name: &str| second.entries.iter().find(|e| e.name == name).unwrap();
        for name in ["generated", "local", "node_modules", "ignored.tmp"] { assert!(child(name).ignored); }
        assert!(!child("keep.tmp").ignored);
        assert!(child("loop").is_dir && !child("loop").outside_workspace);
        assert_eq!(read(&sub).unwrap().entries[0].name, "part.txt");
        assert!(read(&other).is_err());
        // A short directory budget must not cause a partial ignore file to be applied.
        File::create(root.join(".gitignore")).unwrap().set_len(MAX_FILE + 1).unwrap();
        assert!(read(&src).err().unwrap().contains("ignore file too large"));
        fs::remove_dir_all(root).unwrap();
        fs::remove_dir_all(other).unwrap();
    }

    #[test]
    fn hard_cap_and_remaining_budget_stop_the_stream_not_just_the_return_value() {
        let _roots = roots_serial();
        let _env = crate::test_env::EnvGuard::serial();
        let root = scratch();
        for i in 0..503 { fs::write(root.join(format!("item-{i}")), "").unwrap(); }
        register_workspace_root(text(&root)).unwrap();
        let read = |limit| read_workspace_dir(text(&root), text(&root), limit);
        assert!(read(0).is_err());
        let small = read(3).unwrap();
        assert_eq!(small.entries.len(), 3);
        assert!(small.truncated);
        let large = read(usize::MAX).unwrap();
        assert_eq!(large.entries.len(), 500);
        assert!(large.truncated);
        assert_eq!(read_dir(text(&root)).unwrap().len(), 503, "file tree stays uncapped");

        // A Vec::truncate implementation returns the right count but leaves no
        // entries on the same stream. A one-entry EOF probe would lose one too.
        let file = File::open(&root).unwrap();
        assert!(Directory::open(file.try_clone().unwrap(), &root.join("different")).is_err());
        let mut stream = Directory::open(file.try_clone().unwrap(), &root).unwrap();
        let rules = Gitignore::empty();
        let page = stream.batch(500, &file, &root, &root, &rules).unwrap();
        assert_eq!(page.entries.len(), 500);
        let rest = stream.batch(500, &file, &root, &root, &rules).unwrap();
        assert_eq!(rest.entries.len(), 3);
        assert!(!rest.truncated);
        fs::remove_dir_all(root).unwrap();
    }
}
