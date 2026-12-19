//! 随包网关的所有权归桌面进程；绝不按端口杀进程或信任陌生健康响应。
use sha2::{Digest, Sha256};
use std::{path::PathBuf, process::{Child, Command, Stdio}, sync::{Mutex, OnceLock, atomic::{AtomicBool, Ordering}}, time::{Duration, Instant}};
use tauri::Manager;

static TOKEN: OnceLock<String> = OnceLock::new();
static CHILD: Mutex<Option<Child>> = Mutex::new(None);
static STOPPING: AtomicBool = AtomicBool::new(false);
use crate::runtime_profile::{base, port};

/// 开发者可显式使用自己的网关；发布默认由 App 创建并拥有子进程。
pub fn managed() -> bool {
    std::env::var("OPENLUMIND_EXTERNAL_GATEWAY").as_deref() != Ok("1")
}

/// 随机令牌只活在当前进程，启动前生成，所有窗口共享。
fn token() -> &'static str {
    TOKEN.get_or_init(|| format!("{}{}", uuid::Uuid::new_v4().simple(), uuid::Uuid::new_v4().simple()))
}

/// 只给真实的本机网关地址加头；搜索和任意外部 API 永远不带本地凭据。
pub fn is_local(url: &str) -> bool {
    is_local_port(url, port())
}

fn is_local_port(url: &str, expected_port: u16) -> bool {
    url::Url::parse(url).map(|u| u.scheme() == "http" && u.host_str() == Some("127.0.0.1")
        && u.port_or_known_default() == Some(expected_port) && u.username().is_empty() && u.password().is_none()).unwrap_or(false)
}

pub fn authorize(request: reqwest::RequestBuilder, url: &str) -> reqwest::RequestBuilder {
    if managed() && is_local(url) { request.header("x-openlumind-token", token()) } else { request }
}

/// 生成官方页面的初始化脚本。`__OPENLUMIND_PROFILE__` 独立于 managed 配置注入：
/// 即使受管对象缺失或被页面环境破坏，前端仍能判断当前是 Next 还是正式版，不会回退 8787。
fn runtime_init_script(profile: &str, managed: bool, base_url: &str, token: &str) -> String {
    let profile_json = serde_json::Value::String(profile.to_string());
    let runtime_value = if managed {
        let config = serde_json::json!({
            "managed": true,
            "profile": profile,
            "baseUrl": base_url,
            "token": token,
        });
        format!("Object.freeze({config})")
    } else {
        "null".to_string()
    };
    format!(
        r#"if (window.top === window && ((location.protocol === 'tauri:' && location.hostname === 'localhost') || location.origin === 'http://tauri.localhost' || location.origin === 'https://tauri.localhost')) {{ Object.defineProperty(window, '__OPENLUMIND_PROFILE__', {{ value: {profile_json}, writable: false, configurable: false }}); Object.defineProperty(window, '__OPENLUMIND_RUNTIME__', {{ value: {runtime_value}, writable: false, configurable: false }}); }}"#
    )
}

/// 在官方页面脚本之前注入配置；远端网页和内嵌页面得不到令牌。
pub fn plugin() -> tauri::plugin::TauriPlugin<tauri::Wry> {
    let profile = if crate::runtime_profile::is_next() { "next" } else { "release" };
    tauri::plugin::Builder::new("openlumind-runtime")
        .js_init_script(runtime_init_script(profile, managed(), &base(), token()))
        .build()
}

/// 从安装位置寻找二进制，源码运行仅回退到 Tauri 约定的 target-triple 名称。
fn executable() -> Result<PathBuf, String> {
    let current = std::env::current_exe().map_err(|e| e.to_string())?;
    let packaged = current.parent().ok_or("无法定位应用目录")?.join(if cfg!(windows) { "openlumind-brain.exe" } else { "openlumind-brain" });
    if packaged.is_file() { return Ok(packaged); }
    if cfg!(debug_assertions) {
        let triple = if cfg!(target_os = "macos") && cfg!(target_arch = "aarch64") { "aarch64-apple-darwin" } else { "unsupported" };
        let dev = PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("binaries").join(format!("openlumind-brain-{triple}"));
        if dev.is_file() { return Ok(dev); }
    }
    Err("安装包缺少本地大脑，请重新安装完整的 OpenLumind".into())
}

/// 组装网关子进程。**PATH 必须显式注入**：从 Finder / Dock 启动的 macOS 应用只继承
/// `/usr/bin:/bin:/usr/sbin:/sbin`，网关里的 `shutil.which("node")` 于是看不到 Homebrew
/// （`/opt/homebrew/bin`）、官方 pkg（`/usr/local/bin`）或 nvm 的 node，
/// `code_map_bridge` 只能回 `code-map-unavailable`，线上表现是用户一对话就报
/// 「Code Map SessionStart 失败」并中断（2026-12-12 P0）。`augmented_path` 会并上
/// 用户登录 shell 的真实 PATH，版本管理器装的 node 也能找到。
fn gateway_command(binary: &std::path::Path, data: &std::path::Path) -> Command {
    let mut command = Command::new(binary);
    command
        .env("PATH", crate::process_util::augmented_path(None))
        .env("OPENLUMIND_MANAGED_RUNTIME", "1")
        .env("OPENLUMIND_RUNTIME_TOKEN", token())
        .env("OPENLUMIND_PARENT_PID", std::process::id().to_string())
        .env("OPENLUMIND_APPDATA", data)
        .env("HOST", "127.0.0.1")
        .env("PORT", port().to_string())
        .env_remove("UPSTREAM_BASE")
        .env_remove("UPSTREAM_KEY")
        .env_remove("UPSTREAM_MODEL")
        .env_remove("OPENLUMIND_CAPTURE")
        .env_remove("OPENLUMIND_CAPTURE_ALL");
    command
}

/// 端口预检：只探测占用，绝不终止或复用未知监听者。抽出来便于在隔离端口上证明
/// 8787 被占时 Next 仍只使用自己的 18787，且占用错误不会退化成盲发凭据。
fn ensure_port_free(address: std::net::SocketAddr) -> Result<(), String> {
    let probe = std::net::TcpListener::bind(address).map_err(|_| {
        format!("端口 {} 已被占用，应用不会终止或复用未知进程", address.port())
    })?;
    drop(probe);
    Ok(())
}

/// 启动前只做端口占用探测；令牌不会发送给已有监听者。就绪使用随机挑战验证子进程身份。
pub fn start(app: &tauri::AppHandle) -> Result<(), String> {
    if !managed() { return Ok(()); }
    if STOPPING.load(Ordering::SeqCst) {
        return Err("应用正在退出，跳过启动本地大脑".into());
    }
    let mut slot = CHILD.lock().map_err(|_| "本地大脑状态锁异常")?;
    if STOPPING.load(Ordering::SeqCst) {
        return Err("应用正在退出，跳过启动本地大脑".into());
    }
    if slot.is_some() { return Ok(()); }
    let binary = executable()?;
    let data = app.path().app_data_dir().map_err(|e| e.to_string())?;
    std::fs::create_dir_all(&data).map_err(|e| e.to_string())?;
    let port = port();
    let address = std::net::SocketAddr::from(([127, 0, 0, 1], port));
    let mut last_err = String::new();
    for attempt in 0..2 {
        ensure_port_free(address)?;
        let mut child = gateway_command(&binary, &data)
            .stdin(Stdio::piped())
            .stdout(Stdio::null())
            .stderr(Stdio::inherit())
            .spawn()
            .map_err(|e| format!("本地大脑启动失败：{e}"))?;
        let mut saw_wrong_identity = false;
        let check = (|| {
            let client = reqwest::blocking::Client::builder()
                .no_proxy()
                .redirect(reqwest::redirect::Policy::none())
                .timeout(Duration::from_millis(700))
                .build()
                .map_err(|e| e.to_string())?;
            let challenge = uuid::Uuid::new_v4().to_string();
            let proof = format!(
                "{:x}",
                Sha256::digest(format!("{}:{challenge}", token()).as_bytes())
            );
            let deadline = Instant::now() + Duration::from_secs(30);
            while Instant::now() < deadline {
                if STOPPING.load(Ordering::SeqCst) {
                    return Err("应用正在退出，中止本地大脑启动".into());
                }
                if let Some(status) = child.try_wait().map_err(|e| e.to_string())? {
                    let port_taken = std::net::TcpListener::bind(address).is_err();
                    if port_taken {
                        return Err(format!(
                            "本地大脑启动期间端口 {port} 被其他进程抢占（子进程退出：{status}）；未向未知服务发送凭据"
                        ));
                    }
                    return Err(format!("本地大脑提前退出（{status}），请检查安装包资源"));
                }
                if let Ok(response) = client.get(format!("{}/health?challenge={challenge}", base())).send() {
                    if let Ok(value) = response.json::<serde_json::Value>() {
                        if value["proof"].as_str() == Some(proof.as_str())
                            && value["runtime_protocol"] == 1
                        {
                            return Ok(());
                        }
                        saw_wrong_identity = true;
                    }
                }
                std::thread::sleep(Duration::from_millis(100));
            }
            if saw_wrong_identity {
                return Err(format!("端口 {port} 响应了非本进程启动的服务（挑战校验不匹配），未向未知服务发送凭据"));
            }
            Err("本地大脑启动超时（30 秒），未向未知服务发送凭据".into())
        })();
        match check {
            Ok(()) => {
                *slot = Some(child);
                return Ok(());
            }
            Err(error) => {
                let _ = child.kill();
                let _ = child.wait();
                last_err = error;
                // 仅在瞬态退出且端口已释放时重试一次；被占/校验不匹配/正在退出直接失败。
                let retryable = attempt == 0
                    && !STOPPING.load(Ordering::SeqCst)
                    && !saw_wrong_identity
                    && std::net::TcpListener::bind(address).is_ok();
                if !retryable {
                    return Err(last_err);
                }
                std::thread::sleep(Duration::from_millis(150));
            }
        }
    }
    Err(last_err)
}

/// 仅回收本进程创建的句柄；外部开发网关不会进入 CHILD。
pub fn stop() {
    STOPPING.store(true, Ordering::SeqCst);
    if let Ok(mut slot) = CHILD.lock() {
        if let Some(mut child) = slot.take() {
            // onefile bootloader 必须收到可转发的终止信号，让 Python 完成关闭并清除解包目录。
            #[cfg(unix)]
            unsafe { libc::kill(child.id() as i32, libc::SIGTERM); }
            #[cfg(not(unix))]
            let _ = child.kill();
            let deadline = Instant::now() + Duration::from_secs(5);
            while Instant::now() < deadline {
                if matches!(child.try_wait(), Ok(Some(_))) { return; }
                std::thread::sleep(Duration::from_millis(50));
            }
            let _ = child.kill();
            let _ = child.wait();
        }
    }
}

/// 只重启崩溃的自有网关三次，不重放模型请求；失败通知所有窗口。
pub fn supervise(app: tauri::AppHandle) {
    if !managed() { return; }
    std::thread::spawn(move || {
        let mut restarts = 0;
        while !STOPPING.load(Ordering::SeqCst) {
            std::thread::sleep(Duration::from_secs(1));
            let crashed = if let Ok(mut slot) = CHILD.lock() {
                match slot.as_mut().map(|child| child.try_wait()) {
                    Some(Ok(Some(_))) => { slot.take(); true },
                    _ => false,
                }
            } else { false };
            if crashed && !STOPPING.load(Ordering::SeqCst) {
                use tauri::Emitter;
                if restarts >= 3 {
                    let _ = app.emit("openlumind-runtime-error", "本地大脑多次退出，请重启应用；本轮请求没有自动重发");
                    break;
                }
                restarts += 1;
                if let Err(error) = start(&app) {
                    let _ = app.emit("openlumind-runtime-error", error);
                    break;
                }
            }
        }
    });
}

#[cfg(test)]
mod tests {
    use super::*;

    /// 线上 P0（2026-12-12）：Finder / Dock 启动的 App 只继承极简 PATH，网关里的
    /// `shutil.which("node")` 找不到 Homebrew 的 node，Code Map 每个 SessionStart 都回
    /// `code-map-unavailable`，前端据此中断整轮对话。这里钉的是**子进程实际拿到的环境**：
    /// 删掉 `gateway_command` 里的 `PATH` 注入，这条会红。
    #[test]
    fn gateway_child_gets_the_augmented_path_for_node_discovery() {
        let mut command = gateway_command(
            std::path::Path::new("/fixture/openlumind-brain"),
            std::path::Path::new("/fixture/appdata"),
        );
        let envs: std::collections::HashMap<std::ffi::OsString, Option<std::ffi::OsString>> = command
            .get_envs()
            .map(|(key, value)| (key.to_os_string(), value.map(|v| v.to_os_string())))
            .collect();
        let path = envs
            .get(std::ffi::OsStr::new("PATH"))
            .cloned()
            .flatten()
            .expect("网关子进程必须显式注入 PATH，否则 Code Map 找不到 node");
        assert_eq!(
            path,
            std::ffi::OsString::from(crate::process_util::augmented_path(None))
        );
        #[cfg(not(windows))]
        {
            let dirs: Vec<std::path::PathBuf> = std::env::split_paths(&path).collect();
            for dir in ["/opt/homebrew/bin", "/usr/local/bin", "/usr/bin", "/bin"] {
                assert!(
                    dirs.iter().any(|part| part == std::path::Path::new(dir)),
                    "PATH 缺少 {dir}: {path:?}"
                );
            }
        }
    }

    #[test]
    fn credentials_are_scoped_to_exact_gateway_origin() {
        assert!(is_local("http://127.0.0.1:8787/api/me"));
        for url in ["https://example.com/api/me", "http://127.0.0.1:8788/api/me", "http://127.0.0.1.evil:8787", "http://user@127.0.0.1:8787", "https://127.0.0.1:8787"] {
            assert!(!is_local(url), "{url}");
        }
    }

    #[test]
    fn gateway_origin_is_scoped_to_the_profile_port() {
        assert!(is_local_port("http://127.0.0.1:8787/api/me", 8787));
        assert!(is_local_port("http://127.0.0.1:18787/api/me", 18787));
        // 正式版 8787 的 URL 不能被 Next（18787）当成自家网关；反之亦然。
        assert!(!is_local_port("http://127.0.0.1:8787/api/me", 18787));
        assert!(!is_local_port("http://127.0.0.1:18787/api/me", 8787));
        for url in [
            "https://127.0.0.1:18787/api/me",
            "http://localhost:18787/api/me",
            "http://user@127.0.0.1:18787/api/me",
            "http://127.0.0.1:18788/api/me",
        ] {
            assert!(!is_local_port(url, 18787), "{url}");
        }
    }

    #[test]
    fn runtime_init_script_exposes_profile_independently_of_managed_token() {
        let next_unmanaged = runtime_init_script("next", false, "http://127.0.0.1:18787", "");
        assert!(next_unmanaged.contains("__OPENLUMIND_PROFILE__"));
        assert!(next_unmanaged.contains("value: \"next\""));
        assert!(next_unmanaged.contains("__OPENLUMIND_RUNTIME__"));
        assert!(next_unmanaged.contains("value: null"));
        assert!(!next_unmanaged.contains("127.0.0.1:8787"));
        assert!(!next_unmanaged.contains("managed\":true"));

        let next_managed = runtime_init_script("next", true, "http://127.0.0.1:18787", "tok-next");
        assert!(next_managed.contains("\"profile\":\"next\""));
        assert!(next_managed.contains("\"baseUrl\":\"http://127.0.0.1:18787\""));
        assert!(next_managed.contains("\"token\":\"tok-next\""));
        assert!(next_managed.contains("Object.freeze("));
        assert!(!next_managed.contains("127.0.0.1:8787"));

        let release = runtime_init_script("release", true, "http://127.0.0.1:8787", "tok-release");
        assert!(release.contains("value: \"release\""));
        assert!(release.contains("\"profile\":\"release\""));
        assert!(release.contains("\"baseUrl\":\"http://127.0.0.1:8787\""));
    }

    /// 占用端口必须明确报错、绝不接管已有监听者；释放后才能通过预检。
    /// 用临时回环端口模拟，不触碰本机真实 8787/18787 服务。
    #[test]
    fn occupied_port_is_reported_and_never_reused() {
        let occupied = std::net::TcpListener::bind("127.0.0.1:0").unwrap();
        let addr = occupied.local_addr().unwrap();
        let error = ensure_port_free(addr).expect_err("occupied port must fail preflight");
        assert!(
            error.contains(&format!("端口 {} 已被占用", addr.port())),
            "unexpected error: {error}"
        );
        assert!(error.contains("不会终止或复用未知进程"));
        drop(occupied);
        ensure_port_free(addr).expect("released port must pass preflight");
    }

    /// 在独立进程走真实 re-exec，验证 Next 配置下网关子进程拿到 18787、隔离 HOME 与
    /// 隔离的 APPDATA/app_dir，而不是正式版 8787 或生产 HOME。
    #[cfg(unix)]
    #[test]
    fn next_profile_gateway_command_uses_next_port_and_isolated_runtime() {
        const CASE: &str = "OPENLUMIND_NEXT_GATEWAY_TEST_ROOT";
        if let Some(root) = std::env::var_os(CASE) {
            crate::runtime_profile::init(crate::runtime_profile::NEXT_ID).unwrap();
            let home = std::path::PathBuf::from(&root).join(".openlumind-next");
            let data = home.join(".openlumind");
            let command = gateway_command(std::path::Path::new("/bin/echo"), &data);
            let envs: std::collections::HashMap<std::ffi::OsString, std::ffi::OsString> = command
                .get_envs()
                .filter_map(|(key, value)| value.map(|v| (key.to_os_string(), v.to_os_string())))
                .collect();
            assert_eq!(envs.get(std::ffi::OsStr::new("PORT")).unwrap().to_str().unwrap(), "18787");
            assert_eq!(envs.get(std::ffi::OsStr::new("HOST")).unwrap().to_str().unwrap(), "127.0.0.1");
            assert_eq!(
                envs.get(std::ffi::OsStr::new("OPENLUMIND_APPDATA")).unwrap().as_os_str(),
                data.as_os_str()
            );
            assert_eq!(
                envs.get(std::ffi::OsStr::new("OPENLUMIND_MANAGED_RUNTIME")).unwrap().to_str().unwrap(),
                "1"
            );
            assert!(envs.contains_key(std::ffi::OsStr::new("OPENLUMIND_RUNTIME_TOKEN")));
            assert_eq!(std::env::var_os("HOME").unwrap().as_os_str(), home.as_os_str());
            assert_eq!(std::env::var("OPENLUMIND_GATEWAY").unwrap(), "http://127.0.0.1:18787/v1");
            assert_eq!(crate::mcp::app_dir().unwrap(), data);
            assert!(is_local("http://127.0.0.1:18787/api/me"));
            assert!(!is_local("http://127.0.0.1:8787/api/me"));
            return;
        }
        let root = std::env::temp_dir().join(format!(
            "next-gateway-cmd-{}-{}",
            std::process::id(),
            uuid::Uuid::new_v4().simple()
        ));
        std::fs::create_dir_all(&root).unwrap();
        let output = std::process::Command::new(std::env::current_exe().unwrap())
            .args(["--exact", std::thread::current().name().unwrap(), "--nocapture"])
            .env("HOME", &root)
            .env("USERPROFILE", &root)
            .env(CASE, &root)
            .env("OPENLUMIND_EXTERNAL_GATEWAY", "1")
            .env("OPENLUMIND_GATEWAY", "http://127.0.0.1:8787/v1")
            .output()
            .unwrap();
        let _ = std::fs::remove_dir_all(&root);
        assert!(
            output.status.success(),
            "child failed: {}\n{}",
            String::from_utf8_lossy(&output.stdout),
            String::from_utf8_lossy(&output.stderr)
        );
    }
}
