//! 应用数据目录的最小权限。
//!
//! `~/Library/Application Support/ai.openlumind` 默认由进程 umask 创建成 0755，
//! 里面的 settings.json / session.json / conversations.sqlite3 是 0644：同一台
//! 机器上的其他本地账户可以穿过父目录读到完整对话，运行期间还能拿到网关令牌。
//! 目录权限是真正的闸门（0700 后其他用户连遍历都不行），文件 0600 是第二道。
//!
//! 只处理应用自己的数据根：
//!   - 数据根 0700；
//!   - 顶层普通文件 0600（原本可执行的保留 0700，避免扩展二进制失去执行位）；
//!   - top-level 子目录 0700；
//!   - `sink/`、`stream-drafts/` 再落一层（遥测与草稿都可能是用户内容）。
//!
//! 不跟随符号链接：应用数据根里出现一个指向别处的链接时，改的是链接目标，
//! 那等于让本应用替别人改权限。链接本身跳过即可。

use std::path::Path;

#[cfg(unix)]
const DIR_MODE: u32 = 0o700;
#[cfg(unix)]
const FILE_MODE: u32 = 0o600;
#[cfg(unix)]
const EXEC_MODE: u32 = 0o700;

/// 子目录里也可能有用户内容，需要再落一层。
const RECURSE_DIRS: &[&str] = &["sink", "stream-drafts"];

/// 修正应用数据根的权限。目录本身失败会报错；单个文件失败只跳过，
/// 因为一个正在被别的进程写着的文件不该阻止应用启动。
pub fn secure(app_data_dir: &Path) -> Result<(), String> {
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;

        let metadata = std::fs::symlink_metadata(app_data_dir)
            .map_err(|e| format!("数据目录不可访问：{e}"))?;
        if metadata.file_type().is_symlink() {
            return Err("数据目录是符号链接，拒绝修改其权限".into());
        }
        if !metadata.is_dir() {
            return Err("数据目录不是目录".into());
        }
        std::fs::set_permissions(app_data_dir, std::fs::Permissions::from_mode(DIR_MODE))
            .map_err(|e| format!("无法收紧数据目录权限：{e}"))?;

        let entries = std::fs::read_dir(app_data_dir)
            .map_err(|e| format!("无法读取数据目录：{e}"))?;
        for entry in entries.flatten() {
            let path = entry.path();
            let Ok(metadata) = std::fs::symlink_metadata(&path) else {
                continue;
            };
            // symlink_metadata 已经能识别链接；这里显式跳过，避免 chmod 到目标。
            if metadata.file_type().is_symlink() {
                continue;
            }
            if metadata.is_dir() {
                let _ = std::fs::set_permissions(&path, std::fs::Permissions::from_mode(DIR_MODE));
                if RECURSE_DIRS
                    .iter()
                    .any(|name| path.file_name().and_then(|n| n.to_str()) == Some(*name))
                {
                    if let Ok(children) = std::fs::read_dir(&path) {
                        for child in children.flatten() {
                            secure_file(&child.path());
                        }
                    }
                }
            } else if metadata.is_file() {
                secure_file(&path);
            }
        }
    }
    Ok(())
}

/// 把一个文件收紧到 0600；原本带执行位的保留 0700。符号链接一律跳过。
pub fn secure_file(path: &Path) {
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        let Ok(metadata) = std::fs::symlink_metadata(path) else {
            return;
        };
        if metadata.file_type().is_symlink() || !metadata.is_file() {
            return;
        }
        let mode = if metadata.permissions().mode() & 0o111 != 0 {
            EXEC_MODE
        } else {
            FILE_MODE
        };
        let _ = std::fs::set_permissions(path, std::fs::Permissions::from_mode(mode));
    }
    #[cfg(not(unix))]
    {
        let _ = path;
    }
}

#[cfg(all(test, unix))]
mod tests {
    use super::*;
    use std::os::unix::fs::PermissionsExt;
    use std::path::PathBuf;

    fn temp_root(tag: &str) -> PathBuf {
        let nonce = std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .unwrap()
            .as_nanos();
        let root = std::env::temp_dir().join(format!("ol-perm-{tag}-{nonce}"));
        std::fs::create_dir_all(&root).unwrap();
        root
    }

    fn mode(path: &Path) -> u32 {
        std::fs::symlink_metadata(path).unwrap().permissions().mode() & 0o777
    }

    fn make(path: &Path, mode: u32, content: &str) {
        std::fs::write(path, content).unwrap();
        std::fs::set_permissions(path, std::fs::Permissions::from_mode(mode)).unwrap();
    }

    #[test]
    fn directory_and_files_are_tightened() {
        let root = temp_root("basic");
        std::fs::set_permissions(&root, std::fs::Permissions::from_mode(0o755)).unwrap();
        make(&root.join("settings.json"), 0o644, "{}");
        make(&root.join("conversations.sqlite3"), 0o644, "");
        make(&root.join("conversations.sqlite3-wal"), 0o666, "");
        make(&root.join("editor-session.json"), 0o640, "{}");

        secure(&root).unwrap();

        assert_eq!(mode(&root), 0o700, "数据根必须是 0700");
        for name in [
            "settings.json",
            "conversations.sqlite3",
            "conversations.sqlite3-wal",
            "editor-session.json",
        ] {
            assert_eq!(mode(&root.join(name)), 0o600, "{name} 必须是 0600");
        }
        std::fs::remove_dir_all(root).ok();
    }

    #[test]
    fn nested_sink_and_draft_dirs_are_tightened() {
        let root = temp_root("nested");
        let sink = root.join("sink");
        let drafts = root.join("stream-drafts");
        std::fs::create_dir_all(&sink).unwrap();
        std::fs::create_dir_all(&drafts).unwrap();
        std::fs::set_permissions(&sink, std::fs::Permissions::from_mode(0o755)).unwrap();
        make(&sink.join("worklog.jsonl"), 0o644, "{}\n");
        make(&drafts.join("draft.json"), 0o644, "{}");

        secure(&root).unwrap();

        assert_eq!(mode(&sink), 0o700);
        assert_eq!(mode(&drafts), 0o700);
        assert_eq!(mode(&sink.join("worklog.jsonl")), 0o600);
        assert_eq!(mode(&drafts.join("draft.json")), 0o600);
        std::fs::remove_dir_all(root).ok();
    }

    #[test]
    fn executable_bit_is_preserved() {
        // 扩展目录里可能有要执行的工具；不能因为收紧权限把执行位摘掉。
        let root = temp_root("exec");
        let bin = root.join("helper");
        make(&bin, 0o755, "#!/bin/sh\n");
        secure(&root).unwrap();
        assert_eq!(mode(&bin), 0o700);
        std::fs::remove_dir_all(root).ok();
    }

    #[test]
    fn symlink_targets_are_not_touched() {
        // 攻击面：数据根里放一个指向外部文件的链接，不能借 chmod 改外部权限。
        let root = temp_root("symlink");
        let outside = std::env::temp_dir().join(format!(
            "ol-perm-outside-{}.json",
            std::process::id()
        ));
        make(&outside, 0o644, "{}");
        std::os::unix::fs::symlink(&outside, root.join("settings.json")).unwrap();

        secure(&root).unwrap();

        assert_eq!(mode(&outside), 0o644, "符号链接目标被误改");
        assert!(std::fs::symlink_metadata(root.join("settings.json"))
            .unwrap()
            .file_type()
            .is_symlink());
        std::fs::remove_dir_all(root).ok();
        std::fs::remove_file(outside).ok();
    }

    #[test]
    fn missing_directory_reports_error() {
        let root = temp_root("missing");
        let missing = root.join("nope");
        assert!(secure(&missing).is_err());
        std::fs::remove_dir_all(root).ok();
    }
}
