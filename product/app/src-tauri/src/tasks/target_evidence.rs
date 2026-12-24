// 只核对声明的普通文件。逐段 openat 防止命令在结束前把父目录替换成外部软链。
use std::path::{Path, PathBuf};

pub(super) struct Targets(Vec<(PathBuf, Option<[u8; 32]>)>);

#[cfg(unix)]
fn fingerprint(root: &Path, path: &Path, budget: &mut u64) -> Result<Option<[u8; 32]>, String> {
    use sha2::{Digest, Sha256};
    use std::{ffi::CString, fs::File, io::{self, Read}, os::unix::{ffi::OsStrExt, fs::MetadataExt, io::{AsRawFd, FromRawFd}}};
    let mut file = File::open(root).map_err(|e| e.to_string())?;
    let mut parts = path.iter().peekable();
    while let Some(part) = parts.next() {
        let name = CString::new(part.as_bytes()).map_err(|e| e.to_string())?;
        let flags = libc::O_RDONLY | libc::O_NOFOLLOW | libc::O_NONBLOCK | libc::O_CLOEXEC
            | if parts.peek().is_some() { libc::O_DIRECTORY } else { 0 };
        // SAFETY: 父目录句柄和以 NUL 结尾的组件名在系统调用期间有效。
        let fd = unsafe { libc::openat(file.as_raw_fd(), name.as_ptr(), flags) };
        if fd < 0 {
            let e = io::Error::last_os_error();
            return if e.kind() == io::ErrorKind::NotFound { Ok(None) } else { Err(e.to_string()) };
        }
        // SAFETY: openat 成功后由 File 独占新描述符。
        file = unsafe { File::from_raw_fd(fd) };
    }
    let meta = file.metadata().map_err(|e| e.to_string())?;
    if !meta.is_file() || meta.nlink()!=1 || meta.len() > *budget {
        return Err("目标不是独立普通文件或超出核查预算".into());
    }
    let mut hash = Sha256::new();
    let n = io::copy(&mut (&file).take(meta.len()+1), &mut hash).map_err(|e| e.to_string())?;
    let after = file.metadata().map_err(|e| e.to_string())?;
    if n!=meta.len() || after.len()!=n || after.modified().ok()!=meta.modified().ok() || after.nlink()!=1 {
        return Err("核查期间文件发生变化".into());
    }
    *budget -= n;
    Ok(Some(hash.finalize().into()))
}

#[cfg(not(unix))]
fn fingerprint(_: &Path, _: &Path, _: &mut u64) -> Result<Option<[u8;32]>,String> {
    Err("此平台暂无法安全核查 writeTargets".into())
}

impl Targets {
    pub(super) fn capture(root:&Path, paths:&[String], scope:Option<&[PathBuf]>) -> Result<Self,String> {
        if paths.len()>128 { return Err("writeTargets 超过 128 项".into()); }
        let mut budget=64*1024*1024;
        let mut entries=Vec::new();
        for raw in paths {
            let path=crate::sandbox::normalize_write_scope_entry(Path::new(raw))?;
            if let Some(scope)=scope {
                if !scope.iter().any(|s| crate::sandbox::normalize_write_scope_entry(s).is_ok_and(|dir| path.starts_with(dir))) {
                    return Err("writeTargets 超出 writeScope".into());
                }
            }
            if entries.iter().any(|(p,_)| *p==path) { continue; }
            let before=fingerprint(root,&path,&mut budget)?;
            entries.push((path,before));
        }
        Ok(Self(entries))
    }

    pub(super) fn changes(self,root:&Path)->Result<Option<Vec<String>>,String>{
        if self.0.is_empty() { return Ok(None); }
        let mut budget=64*1024*1024;
        let mut changed=Vec::new();
        for (path,before) in self.0 {
            let after=fingerprint(root,&path,&mut budget)?;
            if before.is_none() && after.is_none() { return Err("未找到声明目标".into()); }
            if before!=after { changed.push(path.to_string_lossy().into_owned()); }
        }
        Ok(Some(changed))
    }
}

#[cfg(all(test,unix))]
#[test]
fn verifies_only_declared_files() {
    let dir=std::env::temp_dir().join(uuid::Uuid::new_v4().to_string());
    std::fs::create_dir_all(dir.join("docs")).unwrap();
    let file=dir.join("docs/out");
    let capture=||Targets::capture(&dir,&["docs/out".into()], Some(&["docs".into()])).unwrap();
    let before=capture();
    std::fs::write(&file,"one").unwrap();
    assert_eq!(before.changes(&dir).unwrap().unwrap(),["docs/out"]);
    assert!(capture().changes(&dir).unwrap().unwrap().is_empty());
    let before=capture();
    std::fs::write(&file,"two").unwrap();
    assert_eq!(before.changes(&dir).unwrap().unwrap(),["docs/out"]);
    assert!(Targets::capture(&dir,&["../escape".into()],None).is_err());
    assert!(Targets::capture(&dir,&["elsewhere".into()],Some(&["docs".into()])).is_err());
    let before=capture();
    std::fs::rename(dir.join("docs"),dir.join("old")).unwrap();
    std::os::unix::fs::symlink(dir.join("old"),dir.join("docs")).unwrap();
    assert!(before.changes(&dir).is_err());
}
