//! Finder 和 CLI 都以编译进 Tauri 的 identifier 为准，不把环境变量当作信任来源。
use std::{env, fs, path::PathBuf, sync::OnceLock};

pub const NEXT_ID: &str = "ai.openlumind.next";
static NEXT: OnceLock<bool> = OnceLock::new();

pub fn is_next() -> bool {
    NEXT.get().copied().unwrap_or(false)
}

pub fn port() -> u16 {
    if is_next() { 18787 } else { 8787 }
}

pub fn base() -> String {
    format!("http://127.0.0.1:{}", port())
}

/// 只在 run 入口、创建线程和插件之前调用。MCP 和 Python 都直接读取 HOME。
pub fn init(identifier: &str) -> Result<(), String> {
    let next = identifier == NEXT_ID;
    NEXT.set(next).map_err(|_| "重复初始化运行环境")?;
    if !next {
        return Ok(());
    }
    let parent = PathBuf::from(env::var("HOME").map_err(|_| "Next 缺少 HOME")?);
    if !parent.is_absolute() || !parent.is_dir() || parent.parent().is_none() {
        return Err("Next HOME 无效".into());
    }
    let home = if parent.ends_with(".openlumind-next") {
        parent
    } else {
        parent.join(".openlumind-next")
    };
    let data = home.join(".openlumind");
    for dir in [&home, &data] {
        let mut builder = fs::DirBuilder::new();
        #[cfg(unix)]
        {
            use std::os::unix::fs::DirBuilderExt;
            builder.mode(0o700);
        }
        if let Err(e) = builder.create(dir) {
            if e.kind() != std::io::ErrorKind::AlreadyExists || dir.is_symlink() || !dir.is_dir() {
                return Err(format!("Next 隔离目录不可用：{e}"));
            }
        }
    }
    // 同 PID 重新执行，确保 Foundation、目录缓存和 sidecar 从进程诞生就看到隔离根。
    // 不在运行中的进程修改全局环境，也不信任 CLI 传来的“已隔离”标记。
    let mut command = std::process::Command::new(env::current_exe().map_err(|e| e.to_string())?);
    command.args(env::args_os().skip(1));
    for key in ["HOME", "USERPROFILE", "CFFIXED_USER_HOME", "ZDOTDIR"] {
        command.env(key, &home);
    }
    for (key, subdir) in [
        ("XDG_CONFIG_HOME", ".config"),
        ("XDG_DATA_HOME", ".local/share"),
        ("XDG_CACHE_HOME", ".cache"),
        ("XDG_STATE_HOME", ".local/state"),
    ] {
        command.env(key, home.join(subdir));
    }
    command.env("OPENLUMIND_DATA_DIR", data);
    command.env_remove("OPENLUMIND_APPDATA"); // 由 gateway_command 传实际 Tauri 数据目录
    command.env_remove("OPENLUMIND_EXTERNAL_GATEWAY");
    command.env("OPENLUMIND_GATEWAY", format!("{}/v1", base()));
    if command.get_envs().all(|(key, value)| env::var_os(key).as_deref() == value) {
        return Ok(());
    }
    #[cfg(unix)]
    {
        use std::os::unix::process::CommandExt;
        Err(format!("Next 隔离启动失败：{}", command.exec()))
    }
    #[cfg(not(unix))]
    Err("Next 隔离启动只支持 Unix".into())
}

#[cfg(all(test, unix))]
mod tests {
    use super::*;

    // 在独立进程走真实 exec，避免污染同一测试二进制里其他用例的 HOME。
    #[test]
    fn next_launch_isolated() {
        const CASE: &str = "OPENLUMIND_PROFILE_TEST_ROOT";
        if let Some(root) = env::var_os(CASE) {
            init(NEXT_ID).unwrap();
            let home = PathBuf::from(root).join(".openlumind-next");
            assert_eq!(env::var_os("HOME").unwrap(), home.as_os_str());
            assert_eq!(env::var_os("OPENLUMIND_DATA_DIR").unwrap(), home.join(".openlumind"));
            assert!(env::var_os("OPENLUMIND_EXTERNAL_GATEWAY").is_none());
            assert_eq!(base(), "http://127.0.0.1:18787");
            assert_eq!(env::var("OPENLUMIND_GATEWAY").unwrap(), format!("{}/v1", base()));
            return;
        }
        let root = env::temp_dir().join(format!("next-profile-{}", std::process::id()));
        fs::create_dir(&root).unwrap();
        let result = std::process::Command::new(env::current_exe().unwrap())
            .args(["--exact", std::thread::current().name().unwrap()])
            .env(CASE, &root)
            .env("HOME", &root)
            .env("OPENLUMIND_EXTERNAL_GATEWAY", "1")
            .env("OPENLUMIND_GATEWAY", "http://127.0.0.1:8787/v1")
            .status()
            .unwrap();
        assert!(result.success());
        assert!(!root.join(".openlumind").exists());
        fs::remove_dir(root.join(".openlumind-next/.openlumind")).unwrap();
        fs::remove_dir(root.join(".openlumind-next")).unwrap();
        fs::remove_dir(root).unwrap();
    }
}
