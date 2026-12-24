//! Linux 的只读挂载无法保护出现在另一可写挂载里的同一 inode。
//! 核查命令启动时项目授权目录中的既有别名。不跟随符号链接，不对并发换名作保证。
use std::collections::{HashMap, HashSet};
use std::fs;
use std::os::unix::fs::MetadataExt;
use std::path::PathBuf;

pub(super) fn check(roots: &[PathBuf], denied: &[PathBuf]) -> Result<(), String> {
    let mut pending = roots.to_vec();
    let mut dirs = HashSet::new();
    let mut links = HashMap::new();
    let unreadable = |e| format!("无法核查项目硬链接，未启动命令：{e}");
    while let Some(dir) = pending.pop() {
        if denied.iter().any(|p| dir.starts_with(p)) {
            continue;
        }
        let meta = fs::symlink_metadata(&dir).map_err(unreadable)?;
        if !meta.is_dir() {
            return Err("核查硬链接时项目目录发生变化，未启动命令".into());
        }
        // 重叠授权或重复绑定同一目录时不可重复计数。
        if !dirs.insert((meta.dev(), meta.ino())) {
            continue;
        }
        for entry in fs::read_dir(dir).map_err(unreadable)? {
            let entry = entry.map_err(unreadable)?;
            let meta = entry.metadata().map_err(unreadable)?;
            if meta.is_dir() {
                pending.push(entry.path());
            } else if meta.is_file() && meta.nlink() > 1 {
                let path = entry.path();
                if denied.iter().any(|p| path.starts_with(p)) {
                    continue;
                }
                let (expected, count, _) = links.entry((meta.dev(), meta.ino()))
                    .or_insert((meta.nlink(), 0u64, path));
                if *expected != meta.nlink() {
                    return Err("核查期间硬链接发生变化，未启动命令".into());
                }
                *count += 1;
            }
        }
    }
    if let Some((_, _, path)) = links.values().find(|(total, seen, _)| total != seen) {
        return Err(format!("项目可写范围外存在硬链接，未启动命令：{}", path.display()));
    }
    Ok(())
}

#[test]
fn count_distinct_entries_only_inside_authorized_roots() {
    let root = std::env::temp_dir().join(format!("ol-inode-{}", std::process::id()));
    fs::create_dir(&root).unwrap();
    let a = root.join("a");
    let b = root.join("b");
    fs::create_dir(&a).unwrap();
    fs::create_dir(&b).unwrap();
    let file = a.join("original");
    fs::write(&file, "fixture").unwrap();
    fs::hard_link(&file, b.join("alias")).unwrap();
    std::os::unix::fs::symlink(&b, a.join("shortcut")).unwrap();
    assert!(check(&[a.clone(), a.clone()], &[]).is_err());
    assert!(check(&[a, b.clone()], &[]).is_ok());
    assert!(check(std::slice::from_ref(&root), &[b]).is_err());
    fs::remove_dir_all(root).unwrap();
}
