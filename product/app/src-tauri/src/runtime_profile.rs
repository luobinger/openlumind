//! Finder 和 CLI 都以编译进 Tauri 的 identifier 为准，不把环境变量当作信任来源。
//!
//! Next 必须同时隔离数据根、WebView 存储、网关端口与全部子进程环境。只改 bundle id
//! 不够：Tauri 的 `app_data_dir`、`mcp::app_dir`、Python 网关的 `Path.home()`、
//! automation-server 与 crash log 都直接读取 `HOME`。因此 Next 在创建任何线程、插件和
//! 子进程之前，把自身同 PID 重新 exec 到一个独立 HOME（`$HOME/.openlumind-next`），
//! 并清掉所有能把路径/网关指回正式版的环境变量。
use std::{env, ffi::OsString, fs, path::{Path, PathBuf}, sync::OnceLock};

pub const NEXT_ID: &str = "ai.openlumind.next";
pub const NEXT_PRODUCT_NAME: &str = "OpenLumind Next";
pub const NEXT_HOME_DIR: &str = ".openlumind-next";

pub const RELEASE_GATEWAY_PORT: u16 = 8787;
pub const NEXT_GATEWAY_PORT: u16 = 18787;
pub const RELEASE_AUTOMATION_PORT: u16 = 3037;
pub const NEXT_AUTOMATION_PORT: u16 = 13037;
pub const RELEASE_BROWSER_BRIDGE_PORT: u16 = 48630;
pub const NEXT_BROWSER_BRIDGE_PORT: u16 = 18630;

static NEXT: OnceLock<bool> = OnceLock::new();

pub fn is_next() -> bool {
    NEXT.get().copied().unwrap_or(false)
}

pub fn port_for(next: bool) -> u16 {
    if next { NEXT_GATEWAY_PORT } else { RELEASE_GATEWAY_PORT }
}

pub fn port() -> u16 {
    port_for(is_next())
}

pub fn base_for(next: bool) -> String {
    format!("http://127.0.0.1:{}", port_for(next))
}

pub fn base() -> String {
    base_for(is_next())
}

pub fn automation_port_for(next: bool) -> u16 {
    if next { NEXT_AUTOMATION_PORT } else { RELEASE_AUTOMATION_PORT }
}

pub fn automation_port() -> u16 {
    automation_port_for(is_next())
}

pub fn browser_bridge_port_for(next: bool) -> u16 {
    if next { NEXT_BROWSER_BRIDGE_PORT } else { RELEASE_BROWSER_BRIDGE_PORT }
}

pub fn browser_bridge_port() -> u16 {
    browser_bridge_port_for(is_next())
}

/// 产品名与 identifier 必须成对出现：只改 bundle id 或只改 productName 的配置
/// 会让运行期身份和打包路径各说各话，必须在启动时拒绝。
pub fn valid_identity_pair(product_name: Option<&str>, identifier: &str) -> bool {
    (product_name == Some(NEXT_PRODUCT_NAME)) == (identifier == NEXT_ID)
}

fn usable_home(value: Option<OsString>) -> Option<PathBuf> {
    let path = PathBuf::from(value?);
    if path.is_absolute() && path.parent().is_some() && path.is_dir() {
        Some(path)
    } else {
        None
    }
}

#[cfg(unix)]
fn passwd_home_dir() -> Option<PathBuf> {
    use std::ffi::CStr;
    use std::mem;
    use std::os::unix::ffi::OsStringExt;
    // 与 dirs-sys / Tauri home_dir 在 $HOME 缺失时的回退一致：getpwuid_r。
    unsafe {
        let amt = match libc::sysconf(libc::_SC_GETPW_R_SIZE_MAX) {
            n if n < 0 => 512,
            n => n as usize,
        };
        let mut buf = vec![0u8; amt];
        let mut passwd: libc::passwd = mem::zeroed();
        let mut result: *mut libc::passwd = std::ptr::null_mut();
        let rc = libc::getpwuid_r(
            libc::getuid(),
            &mut passwd,
            buf.as_mut_ptr().cast::<libc::c_char>(),
            buf.len(),
            &mut result,
        );
        if rc == 0 && !result.is_null() && !passwd.pw_dir.is_null() {
            let bytes = CStr::from_ptr(passwd.pw_dir).to_bytes();
            if !bytes.is_empty() {
                return Some(PathBuf::from(OsString::from_vec(bytes.to_vec())));
            }
        }
        None
    }
}

#[cfg(not(unix))]
fn passwd_home_dir() -> Option<PathBuf> {
    None
}

/// 平台 home 解析：优先 HOME（Windows 为 USERPROFILE），缺失或指向非目录时回退
/// passwd 记录。Finder 双击的 GUI 进程没有登录 shell 导出的环境，不能只信一个空
/// 或相对的 HOME，更不能把隔离目录建到当前目录或 `/`。
///
/// 已对照依赖源码核实一致：Tauri 2.11 的 `path.home_dir` → `dirs::home_dir`，
/// `app_data_dir` → `dirs::data_dir`（macOS 为 `$HOME/Library/Application Support/<identifier>`）；
/// dirs-sys 在 Unix 上优先 `HOME`，为空时回退 `getpwuid_r`，与本函数同序。re-exec 后
/// HOME 固定为隔离目录，Rust 的 `files::home_dir` / `mcp::app_dir`、Tauri 的
/// `app_data_dir` 与 Python 的 `expanduser("~")` 因而看到同一个隔离根。
pub fn resolve_user_home(
    env_home: Option<OsString>,
    env_userprofile: Option<OsString>,
    passwd_home: Option<PathBuf>,
) -> Option<PathBuf> {
    usable_home(env_home)
        .or_else(|| usable_home(env_userprofile))
        .or_else(|| usable_home(passwd_home.map(PathBuf::into_os_string)))
}

fn ensure_private_dir(dir: &Path) -> Result<(), String> {
    let mut builder = fs::DirBuilder::new();
    #[cfg(unix)]
    {
        use std::os::unix::fs::DirBuilderExt;
        builder.mode(0o700);
    }
    match builder.create(dir) {
        Ok(()) => {}
        Err(e) if e.kind() == std::io::ErrorKind::AlreadyExists => {
            let meta = fs::symlink_metadata(dir)
                .map_err(|err| format!("Next 隔离目录不可用（{}）：{err}", dir.display()))?;
            if meta.file_type().is_symlink() || !meta.is_dir() {
                return Err(format!("Next 隔离目录不可用：{} 不是普通目录", dir.display()));
            }
        }
        Err(e) => return Err(format!("Next 隔离目录不可用（{}）：{e}", dir.display())),
    }
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        let meta = fs::symlink_metadata(dir)
            .map_err(|err| format!("Next 隔离目录不可用（{}）：{err}", dir.display()))?;
        if meta.file_type().is_symlink() || !meta.is_dir() {
            return Err(format!("Next 隔离目录不可用：{} 不是普通目录", dir.display()));
        }
        if meta.permissions().mode() & 0o077 != 0 {
            fs::set_permissions(dir, fs::Permissions::from_mode(0o700))
                .map_err(|err| format!("Next 隔离目录无法收紧到 0700（{}）：{err}", dir.display()))?;
        }
    }
    Ok(())
}

/// 目录存在不等于可用：只读目录会让后续网关/数据库失败得更晚、更难查，
/// 还可能让某个组件回落到其它可写路径。这里用一次性探针文件提前 fail-closed。
fn verify_writable(dir: &Path) -> Result<(), String> {
    let probe = dir.join(format!(
        ".write-probe-{}-{}",
        std::process::id(),
        uuid::Uuid::new_v4().simple()
    ));
    match fs::OpenOptions::new().write(true).create_new(true).open(&probe) {
        Ok(file) => {
            drop(file);
            let _ = fs::remove_file(&probe);
            Ok(())
        }
        Err(e) => Err(format!("Next 隔离目录不可写（{}）：{e}", dir.display())),
    }
}

/// 在主目录下准备并验证 Next 的隔离 HOME 与数据目录，返回隔离 HOME。
/// 传入的 parent 已经是 `.openlumind-next`（exec 后的第二次启动）时直接复用，
/// 不会嵌套成 `.openlumind-next/.openlumind-next`。
pub fn plan_isolated_home(parent: &Path) -> Result<PathBuf, String> {
    if !parent.is_absolute() || !parent.is_dir() || parent.parent().is_none() {
        return Err(format!("Next 主目录无效：{}", parent.display()));
    }
    let home = if parent.file_name().and_then(|name| name.to_str()) == Some(NEXT_HOME_DIR) {
        parent.to_path_buf()
    } else {
        parent.join(NEXT_HOME_DIR)
    };
    let data = home.join(".openlumind");
    ensure_private_dir(&home)?;
    ensure_private_dir(&data)?;
    verify_writable(&home)?;
    verify_writable(&data)?;
    Ok(home)
}

/// 只在 run 入口、创建线程和插件之前调用。MCP 和 Python 都直接读取 HOME。
pub fn init(identifier: &str) -> Result<(), String> {
    let next = identifier == NEXT_ID;
    NEXT.set(next).map_err(|_| "重复初始化运行环境")?;
    if !next {
        return Ok(());
    }
    let parent = resolve_user_home(
        env::var_os("HOME"),
        env::var_os("USERPROFILE"),
        passwd_home_dir(),
    )
    .ok_or_else(|| "Next 无法解析有效的主目录（HOME）".to_string())?;
    let home = plan_isolated_home(&parent)?;
    let data = home.join(".openlumind");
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
    command.env("OPENLUMIND_DATA_DIR", &data);
    // 浏览器桥：Next 用自己的端口与隔离目录里的令牌文件，不能读正式版令牌或连 48630。
    // native host 的 profile-scoped 注册由安装/预览流程另管；注册前 Next 浏览器桥保持不可用。
    command.env(
        "OPENLUMIND_NM_CONTROL_PORT",
        browser_bridge_port_for(true).to_string(),
    );
    command.env("OPENLUMIND_NM_TOKEN_FILE", data.join("browser-bridge.token"));
    command.env("OPENLUMIND_AUTOMATION_HOME", data.join("automation"));
    // 任何能把数据、凭据或网关指回正式版的继承环境都在这里清掉。
    for key in [
        "OPENLUMIND_APPDATA", // 由 gateway_command 传实际 Tauri 数据目录
        "OPENLUMIND_EXTERNAL_GATEWAY",
        "OPENLUMIND_CREDENTIALS_JSON",
        "OPENLUMIND_MODELS_JSON",
        "OPENLUMIND_MSE_KEY_PATH",
        "OPENLUMIND_SKILLS_DIR",
        "OPENLUMIND_CAPTURE",
        "OPENLUMIND_CAPTURE_ALL",
        "OPENLUMIND_RUNTIME_TOKEN",
        "OPENLUMIND_MANAGED_RUNTIME",
        "OPENLUMIND_PARENT_PID",
        "UPSTREAM_BASE",
        "UPSTREAM_KEY",
        "UPSTREAM_MODEL",
    ] {
        command.env_remove(key);
    }
    command.env("OPENLUMIND_GATEWAY", format!("{}/v1", base_for(true)));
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
    use std::os::unix::fs::PermissionsExt;
    use std::process::{Command, Stdio};

    struct TempDir(PathBuf);
    impl TempDir {
        fn new(tag: &str) -> Self {
            let path = env::temp_dir().join(format!(
                "next-profile-{tag}-{}-{}",
                std::process::id(),
                uuid::Uuid::new_v4().simple()
            ));
            fs::create_dir_all(&path).unwrap();
            Self(path)
        }
    }
    impl Drop for TempDir {
        fn drop(&mut self) {
            let _ = fs::set_permissions(&self.0, fs::Permissions::from_mode(0o700));
            let _ = fs::remove_dir_all(&self.0);
        }
    }

    fn run_child(test_name: &str, root: &Path, extra_env: &[(&str, &str)]) -> std::process::Output {
        let mut command = Command::new(env::current_exe().unwrap());
        command
            .args(["--exact", test_name, "--nocapture"])
            .env("HOME", root)
            .env("USERPROFILE", root)
            .stdout(Stdio::piped())
            .stderr(Stdio::piped());
        for (key, value) in extra_env {
            command.env(key, value);
        }
        command.output().unwrap()
    }

    #[test]
    fn profile_ports_and_identity_pairing_are_distinct() {
        assert_eq!(port_for(false), 8787);
        assert_eq!(port_for(true), 18787);
        assert_ne!(port_for(true), port_for(false));
        assert_eq!(base_for(false), "http://127.0.0.1:8787");
        assert_eq!(base_for(true), "http://127.0.0.1:18787");
        assert_eq!(automation_port_for(false), 3037);
        assert_eq!(automation_port_for(true), 13037);
        assert_ne!(automation_port_for(true), automation_port_for(false));
        assert_eq!(browser_bridge_port_for(false), 48630);
        assert_eq!(browser_bridge_port_for(true), 18630);
        assert_ne!(browser_bridge_port_for(true), browser_bridge_port_for(false));

        assert!(valid_identity_pair(Some("OpenLumind"), "ai.openlumind"));
        assert!(valid_identity_pair(Some("OpenLumind Dev"), "ai.openlumind.dev"));
        assert!(valid_identity_pair(Some(NEXT_PRODUCT_NAME), NEXT_ID));
        assert!(!valid_identity_pair(Some(NEXT_PRODUCT_NAME), "ai.openlumind"));
        assert!(!valid_identity_pair(Some("OpenLumind"), NEXT_ID));
    }

    #[test]
    fn home_resolution_prefers_valid_home_then_profile_then_passwd() {
        let tmp = TempDir::new("home-resolve");
        let home = tmp.0.join("real-home");
        fs::create_dir(&home).unwrap();
        let passwd = tmp.0.join("passwd-home");
        fs::create_dir(&passwd).unwrap();

        assert_eq!(
            resolve_user_home(Some(home.clone().into_os_string()), None, Some(passwd.clone())),
            Some(home.clone())
        );
        // 相对路径、不存在路径、根目录都不是可用 HOME；回退 passwd，不落到当前目录。
        assert_eq!(
            resolve_user_home(Some(OsString::from("relative")), None, Some(passwd.clone())),
            Some(passwd.clone())
        );
        assert_eq!(
            resolve_user_home(
                Some(tmp.0.join("missing").into_os_string()),
                None,
                Some(passwd.clone())
            ),
            Some(passwd.clone())
        );
        assert_eq!(
            resolve_user_home(Some(OsString::from("/")), None, Some(passwd.clone())),
            Some(passwd.clone())
        );
        assert_eq!(
            resolve_user_home(None, Some(passwd.clone().into_os_string()), None),
            Some(passwd.clone())
        );
        assert_eq!(resolve_user_home(None, None, None), None);
    }

    #[test]
    fn isolated_home_creates_private_dirs_idempotently_and_rejects_unsafe_layouts() {
        let tmp = TempDir::new("plan-home");
        let root = tmp.0.join("root");
        fs::create_dir(&root).unwrap();
        let isolated = plan_isolated_home(&root).unwrap();
        assert_eq!(isolated, root.join(".openlumind-next"));
        let data = isolated.join(".openlumind");
        assert!(isolated.is_dir() && data.is_dir());
        assert_eq!(fs::metadata(&isolated).unwrap().permissions().mode() & 0o777, 0o700);
        assert_eq!(fs::metadata(&data).unwrap().permissions().mode() & 0o777, 0o700);
        // 已隔离的 HOME 直接复用，不嵌套第二层。
        assert_eq!(plan_isolated_home(&isolated).unwrap(), isolated);
        assert!(!isolated.join(".openlumind-next").exists());

        let symlink_root = tmp.0.join("symlink-root");
        let target = tmp.0.join("target");
        fs::create_dir(&symlink_root).unwrap();
        fs::create_dir(&target).unwrap();
        std::os::unix::fs::symlink(&target, symlink_root.join(".openlumind-next")).unwrap();
        assert!(plan_isolated_home(&symlink_root).is_err());

        let file_root = tmp.0.join("file-root");
        fs::create_dir(&file_root).unwrap();
        fs::write(file_root.join(".openlumind-next"), "not a dir").unwrap();
        assert!(plan_isolated_home(&file_root).is_err());

        assert!(plan_isolated_home(&tmp.0.join("missing")).is_err());
        assert!(plan_isolated_home(Path::new("/")).is_err());

        // 只读父目录无法建立隔离根：必须报错，不能让调用方继续用生产 HOME。
        let readonly_root = tmp.0.join("readonly-root");
        fs::create_dir(&readonly_root).unwrap();
        fs::set_permissions(&readonly_root, fs::Permissions::from_mode(0o500)).unwrap();
        let result = plan_isolated_home(&readonly_root);
        fs::set_permissions(&readonly_root, fs::Permissions::from_mode(0o700)).unwrap();
        assert!(result.is_err(), "read-only home must fail closed: {result:?}");

        // 隔离 HOME 内已有只读数据目录：探测文件失败时必须报错。
        let readonly_data_root = tmp.0.join("readonly-data-root");
        fs::create_dir(&readonly_data_root).unwrap();
        let isolated = plan_isolated_home(&readonly_data_root).unwrap();
        let data = isolated.join(".openlumind");
        fs::set_permissions(&data, fs::Permissions::from_mode(0o500)).unwrap();
        let result = plan_isolated_home(&isolated);
        fs::set_permissions(&data, fs::Permissions::from_mode(0o700)).unwrap();
        assert!(result.is_err(), "unwritable data dir must fail closed: {result:?}");
    }

    // 在独立进程走真实 exec，避免污染同一测试二进制里其他用例的 HOME。
    #[test]
    fn next_launch_isolated() {
        const CASE: &str = "OPENLUMIND_PROFILE_TEST_ROOT";
        if let Some(root) = env::var_os(CASE) {
            init(NEXT_ID).unwrap();
            assert!(is_next());
            let root = PathBuf::from(root);
            let home = root.join(".openlumind-next");
            let data = home.join(".openlumind");
            assert_eq!(env::var_os("HOME").unwrap().as_os_str(), home.as_os_str());
            assert_eq!(env::var_os("USERPROFILE").unwrap().as_os_str(), home.as_os_str());
            assert_eq!(env::var_os("CFFIXED_USER_HOME").unwrap().as_os_str(), home.as_os_str());
            assert_eq!(env::var_os("ZDOTDIR").unwrap().as_os_str(), home.as_os_str());
            assert_eq!(env::var_os("XDG_CONFIG_HOME").unwrap().as_os_str(), home.join(".config").as_os_str());
            assert_eq!(env::var_os("OPENLUMIND_DATA_DIR").unwrap().as_os_str(), data.as_os_str());
            assert_eq!(env::var_os("OPENLUMIND_NM_CONTROL_PORT").unwrap().to_str().unwrap(), "18630");
            assert_eq!(
                env::var_os("OPENLUMIND_NM_TOKEN_FILE").unwrap().as_os_str(),
                data.join("browser-bridge.token").as_os_str()
            );
            assert_eq!(
                env::var_os("OPENLUMIND_AUTOMATION_HOME").unwrap().as_os_str(),
                data.join("automation").as_os_str()
            );
            for cleared in [
                "OPENLUMIND_APPDATA",
                "OPENLUMIND_EXTERNAL_GATEWAY",
                "OPENLUMIND_CREDENTIALS_JSON",
                "OPENLUMIND_MODELS_JSON",
                "OPENLUMIND_MSE_KEY_PATH",
                "OPENLUMIND_SKILLS_DIR",
                "OPENLUMIND_CAPTURE",
                "OPENLUMIND_CAPTURE_ALL",
                "OPENLUMIND_RUNTIME_TOKEN",
                "OPENLUMIND_MANAGED_RUNTIME",
                "OPENLUMIND_PARENT_PID",
                "UPSTREAM_BASE",
                "UPSTREAM_KEY",
                "UPSTREAM_MODEL",
            ] {
                assert!(env::var_os(cleared).is_none(), "{cleared} must be cleared for Next");
            }
            assert_eq!(base(), "http://127.0.0.1:18787");
            assert_eq!(port(), 18787);
            assert_eq!(automation_port(), 13037);
            assert_eq!(browser_bridge_port(), 18630);
            assert_eq!(env::var("OPENLUMIND_GATEWAY").unwrap(), format!("{}/v1", base()));
            assert_eq!(crate::files::home_dir(), Some(home.to_string_lossy().into_owned()));
            return;
        }
        let tmp = TempDir::new("launch");
        let root = tmp.0.clone();
        let output = run_child(
            std::thread::current().name().unwrap(),
            &root,
            &[
                (CASE, root.to_str().unwrap()),
                ("OPENLUMIND_EXTERNAL_GATEWAY", "1"),
                ("OPENLUMIND_GATEWAY", "http://127.0.0.1:8787/v1"),
                ("OPENLUMIND_APPDATA", "/tmp/production-appdata"),
                ("OPENLUMIND_CREDENTIALS_JSON", "/tmp/production-credentials.json"),
                ("OPENLUMIND_MODELS_JSON", "/tmp/production-models.json"),
                ("OPENLUMIND_MSE_KEY_PATH", "/tmp/production-mse.der"),
                ("OPENLUMIND_SKILLS_DIR", "/tmp/production-skills"),
                ("OPENLUMIND_NM_TOKEN_FILE", "/tmp/production-browser-bridge.token"),
                ("OPENLUMIND_NM_CONTROL_PORT", "48630"),
                ("OPENLUMIND_AUTOMATION_HOME", "/tmp/production-automation"),
                ("OPENLUMIND_RUNTIME_TOKEN", "stale-production-token"),
                ("OPENLUMIND_MANAGED_RUNTIME", "1"),
                ("UPSTREAM_BASE", "http://127.0.0.1:8787/v1"),
                ("UPSTREAM_KEY", "stale-key"),
                ("UPSTREAM_MODEL", "stale-model"),
                ("XDG_CONFIG_HOME", "/tmp/production-xdg"),
                ("ZDOTDIR", "/tmp/production-zdotdir"),
            ],
        );
        assert!(
            output.status.success(),
            "child failed: {}\n{}",
            String::from_utf8_lossy(&output.stdout),
            String::from_utf8_lossy(&output.stderr)
        );
        assert!(!root.join(".openlumind").exists(), "production .openlumind was touched");
        assert!(root.join(".openlumind-next/.openlumind").is_dir());
    }

    #[test]
    fn next_launch_fails_closed_when_isolated_home_is_unusable() {
        const CASE: &str = "OPENLUMIND_PROFILE_BAD_ROOT";
        if let Some(root) = env::var_os(CASE) {
            let error = init(NEXT_ID).expect_err("unusable isolation home must fail");
            assert!(
                error.contains("隔离目录") || error.contains("隔离启动"),
                "unexpected error: {error}"
            );
            assert!(!PathBuf::from(root).join(".openlumind").exists());
            return;
        }
        let tmp = TempDir::new("bad-home");
        let root = tmp.0.clone();
        fs::write(root.join(".openlumind-next"), "occupied by a file").unwrap();
        let output = run_child(
            std::thread::current().name().unwrap(),
            &root,
            &[(CASE, root.to_str().unwrap())],
        );
        assert!(
            output.status.success(),
            "child failed: {}\n{}",
            String::from_utf8_lossy(&output.stdout),
            String::from_utf8_lossy(&output.stderr)
        );
        assert!(!root.join(".openlumind").exists());
    }

    #[test]
    fn release_init_is_a_noop_and_keeps_production_home() {
        const CASE: &str = "OPENLUMIND_PROFILE_RELEASE_ROOT";
        if let Some(root) = env::var_os(CASE) {
            init("ai.openlumind").unwrap();
            assert!(!is_next());
            assert_eq!(base(), "http://127.0.0.1:8787");
            assert_eq!(port(), 8787);
            assert_eq!(automation_port(), 3037);
            assert_eq!(browser_bridge_port(), 48630);
            assert_eq!(env::var_os("HOME").unwrap(), PathBuf::from(&root).into_os_string());
            assert!(!is_next());
            assert!(!PathBuf::from(root).join(".openlumind-next").exists());
            return;
        }
        let tmp = TempDir::new("release");
        let root = tmp.0.clone();
        let output = run_child(
            std::thread::current().name().unwrap(),
            &root,
            &[(CASE, root.to_str().unwrap())],
        );
        assert!(
            output.status.success(),
            "child failed: {}\n{}",
            String::from_utf8_lossy(&output.stdout),
            String::from_utf8_lossy(&output.stderr)
        );
        assert!(!root.join(".openlumind-next").exists());
    }
}
