//! OpenLumind user-browser commands: proxy high-level OPS to the independent
//! native-messaging host control port instead of the headless chromium.
//! The host forwards to the OpenLumind MV3 extension -> chrome.debugger/CDP.
//!
//! Why a separate module: browser.rs drives chromiumoxide (a second browser);
//! this module drives the user's already-logged-in Chrome without touching it.
//! 正式版控制端口为 48630；Next 使用 18630，避免默认连到正式版 native host。
//! native host 的 profile-scoped 注册尚未完成，注册前 Next 浏览器桥保持不可用。
use serde_json::{json, Value};
use std::io::{BufRead, BufReader, Read, Write};
use std::net::TcpStream;
use std::path::{Path, PathBuf};
use std::time::Duration;

const MAX_RESPONSE_BYTES: u64 = 16 * 1024 * 1024;
/// 与随包 Chrome MV3 扩展 `product/openlumind_browser/extension/manifest.json` 保持同步。
pub const BUNDLED_EXTENSION_VERSION: &str = "1.1.0";

fn control_port() -> u16 {
    std::env::var("OPENLUMIND_NM_CONTROL_PORT")
        .ok()
        .and_then(|v| v.parse().ok())
        .unwrap_or_else(crate::runtime_profile::browser_bridge_port)
}

fn control_token_path() -> Result<PathBuf, String> {
    if let Ok(path) = std::env::var("OPENLUMIND_NM_TOKEN_FILE") {
        if !path.trim().is_empty() {
            return Ok(PathBuf::from(path));
        }
    }
    Ok(crate::mcp::app_dir()?.join("browser-bridge.token"))
}

fn valid_token(token: &str) -> bool {
    (32..=128).contains(&token.len()) && token.chars().all(|c| c.is_ascii_hexdigit())
}

fn read_control_token(path: &Path) -> Result<String, String> {
    let token = std::fs::read_to_string(path)
        .map_err(|e| format!("无法读取浏览器桥凭据 {}：{e}", path.display()))?;
    let token = token.trim().to_string();
    if !valid_token(&token) {
        return Err(format!("浏览器桥凭据 {} 格式不合法", path.display()));
    }
    Ok(token)
}

/// Chrome 拉起的 native host 不继承 App 环境，所以凭据必须落在双方都能读的应用目录。
/// 文件仅当前用户可读；这拦的是无凭据 loopback 调用，不是同用户下能读文件的恶意进程。
pub(crate) fn ensure_control_token() -> Result<String, String> {
    let path = control_token_path()?;
    match std::fs::read_to_string(&path) {
        Ok(_) => return read_control_token(&path),
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => {}
        Err(e) => return Err(format!("无法读取浏览器桥凭据 {}：{e}", path.display())),
    }
    let parent = path.parent().ok_or("浏览器桥凭据路径缺少父目录")?;
    std::fs::create_dir_all(parent).map_err(|e| e.to_string())?;
    crate::mcp::restrict_to_current_user(parent, true)?;
    let token = uuid::Uuid::new_v4().simple().to_string();
    let tmp = parent.join(format!(".browser-bridge.token.{}.tmp", uuid::Uuid::new_v4().simple()));
    let mut file = std::fs::OpenOptions::new().write(true).create_new(true).open(&tmp)
        .map_err(|e| e.to_string())?;
    file.write_all(token.as_bytes()).map_err(|e| e.to_string())?;
    drop(file);
    crate::mcp::restrict_to_current_user(&tmp, false)?;
    // hard_link 不覆盖已存在的目标：两个 App 实例同时首启时，后到者读先到者写下的那份。
    match std::fs::hard_link(&tmp, &path) {
        Ok(()) => {
            let _ = std::fs::remove_file(&tmp);
            Ok(token)
        }
        Err(e) if e.kind() == std::io::ErrorKind::AlreadyExists => {
            let _ = std::fs::remove_file(&tmp);
            read_control_token(&path)
        }
        Err(e) => {
            let _ = std::fs::remove_file(&tmp);
            Err(format!("无法落盘浏览器桥凭据：{e}"))
        }
    }
}

/// One JSON-line request/response over the native host loopback control socket.
pub fn call(op: &str, args: Value, timeout_sec: u64) -> Result<Value, String> {
    let token = ensure_control_token()?;
    let addr = format!("127.0.0.1:{}", control_port());
    let mut stream = TcpStream::connect_timeout(
        &addr.parse().map_err(|e| format!("bad control addr: {e}"))?,
        Duration::from_secs(3),
    ).map_err(|e| format!(
        "OpenLumind browser bridge not running on {addr}: {e}. Start Chrome with the OpenLumind extension."
    ))?;
    stream.set_read_timeout(Some(Duration::from_secs(timeout_sec))).ok();
    stream.set_write_timeout(Some(Duration::from_secs(timeout_sec))).ok();
    let req = json!({"op": op, "args": args, "token": token});
    stream.write_all(req.to_string().as_bytes()).and_then(|_| stream.write_all(b"\n"))
        .and_then(|_| stream.flush()).map_err(|e| e.to_string())?;
    let mut reader = BufReader::new(stream.take(MAX_RESPONSE_BYTES + 1));
    let mut line = String::new();
    let n = reader.read_line(&mut line).map_err(|e| e.to_string())?;
    if n as u64 > MAX_RESPONSE_BYTES {
        return Err(format!("bridge response exceeded {} bytes", MAX_RESPONSE_BYTES));
    }
    let v: Value = serde_json::from_str(line.trim()).map_err(|e| e.to_string())?;
    if v.get("ok").and_then(Value::as_bool) == Some(true) {
        Ok(v.get("result").cloned().unwrap_or(Value::Null))
    } else {
        Err(v.get("error").and_then(Value::as_str).unwrap_or("bridge error").to_string())
    }
}

async fn call_async(op: &'static str, args: Value, timeout_sec: u64) -> Result<Value, String> {
    tokio::task::spawn_blocking(move || call(op, args, timeout_sec))
        .await
        .map_err(|e| e.to_string())?
}

#[tauri::command]
pub async fn olb_status() -> Result<Value, String> { call_async("status", json!({}), 5).await }

#[tauri::command]
pub async fn olb_tabs_list(on: Option<Value>) -> Result<Value, String> { scoped_call("tabs.list", json!({}), on, 20).await }

#[tauri::command]
pub async fn olb_tabs_create(url: Option<String>, active: Option<bool>, on: Option<Value>) -> Result<Value, String> {
    if let Some(url) = url.as_deref().filter(|url| !url.is_empty() && *url != "about:blank") {
        crate::embedded_browser::validate_embedded_url(url).await?;
    }
    scoped_call("tabs.create", json!({"url": url, "active": active.unwrap_or(true)}), on, 20).await
}

#[tauri::command]
pub async fn olb_tabs_navigate(tab_id: i64, url: String, on: Option<Value>) -> Result<Value, String> {
    crate::embedded_browser::validate_embedded_url(&url).await?;
    scoped_call("tabs.navigate", json!({"tabId": tab_id, "url": url}), on, 20).await
}

#[tauri::command]
pub async fn olb_tabs_activate(tab_id: i64, on: Option<Value>) -> Result<Value, String> {
    scoped_call("tabs.activate", json!({"tabId": tab_id}), on, 20).await
}

#[tauri::command]
pub async fn olb_tabs_close(tab_id: i64, on: Option<Value>) -> Result<Value, String> {
    scoped_call("tabs.close", json!({"tabId": tab_id}), on, 20).await
}

#[tauri::command]
pub async fn olb_dbg_attach(tab_id: i64, on: Option<Value>) -> Result<Value, String> {
    scoped_call("dbg.attach", json!({"tabId": tab_id}), on, 20).await
}

#[tauri::command]
pub async fn olb_dbg_detach(tab_id: i64, on: Option<Value>) -> Result<Value, String> {
    scoped_call("dbg.detach", json!({"tabId": tab_id}), on, 20).await
}

#[tauri::command]
pub async fn olb_dbg_send(tab_id: i64, method: String, params: Option<Value>, on: Option<Value>) -> Result<Value, String> {
    let owner = crate::browser::scope::resolve(on.as_ref(), None)?;
    if method == "OpenLumind.cookies.getAll" {
        let args = params.ok_or("cookies.getAll requires parameters")?;
        let result = read_cookies(args).await?;
        owner.ensure_active()?;
        return Ok(result);
    }
    scoped_call("dbg.send", json!({"tabId": tab_id, "method": method, "params": params.unwrap_or(json!({}))}), on, 60).await
}

async fn scoped_call(op: &'static str, mut args: Value, on: Option<Value>, timeout: u64) -> Result<Value, String> {
    let owner = crate::browser::scope::resolve(on.as_ref(), None)?;
    tokio::task::spawn_blocking(move || {
        let _operation = owner.bridge_operation.lock().map_err(|_| "browser operation lock poisoned")?;
        owner.ensure_active()?;
        owner.bridge_used.store(true, std::sync::atomic::Ordering::Release);
        call("scope.open", json!({"on": owner.handle}), 5)?;
        owner.ensure_active()?;
        args["on"] = json!(owner.handle);
        let result = call(op, args, timeout)?;
        owner.ensure_active()?;
        Ok(result)
    }).await.map_err(|error| error.to_string())?
}

pub fn release_scope(owner: std::sync::Arc<crate::browser::scope::Scope>) {
    if !owner.bridge_used.load(std::sync::atomic::Ordering::Acquire) { return }
    std::thread::spawn(move || {
        let Ok(_operation) = owner.bridge_operation.lock() else { return };
        if let Err(error) = call("scope.close", json!({"on": owner.handle}), 5) {
            tracing::debug!("releasing extension browser scope failed: {error}");
        }
    });
}

pub async fn read_cookies(args: Value) -> Result<Value, String> {
    validate_cookie_args(&args).await?;
    call_async("cookies.getAll", args, 20).await
}

#[cfg(test)]
thread_local! {
    static COOKIE_DNS: std::cell::RefCell<Option<Vec<std::net::SocketAddr>>> = const { std::cell::RefCell::new(None) };
}

async fn validate_cookie_args(args: &Value) -> Result<(), String> {
    let raw = cookie_url(args)?;
    #[cfg(test)]
    if let Some(addresses) = COOKIE_DNS.with(|resolver| resolver.borrow().clone()) {
        crate::net_guard::validate_with_resolver(&raw, crate::net_guard::EgressPolicy::PublicOnly, |_, _| Ok(addresses))?;
        return Ok(());
    }
    crate::net_guard::resolve_and_validate(&raw, crate::net_guard::EgressPolicy::PublicOnly).await?;
    Ok(())
}

fn cookie_url(args: &Value) -> Result<String, String> {
    let object = args.as_object().ok_or("invalid cookie parameters")?;
    if object.keys().any(|key| key != "url" && key != "includeValues") ||
        object.get("includeValues").is_some_and(|value| !value.is_boolean()) {
        return Err("invalid cookie parameters".into());
    }
    let raw = object.get("url").and_then(Value::as_str).ok_or("missing cookie URL")?;
    let parsed = url::Url::parse(raw).map_err(|_| "invalid cookie URL")?;
    let host = parsed.host_str().unwrap_or("").to_ascii_lowercase();
    if parsed.scheme() != "https" || !parsed.username().is_empty() || parsed.password().is_some() ||
        parsed.query().is_some() || parsed.fragment().is_some() || !host.contains('.') ||
        host.trim_matches(['[', ']']).parse::<std::net::IpAddr>().is_ok() ||
        ["localhost", "local", "internal", "test"].iter().any(|suffix| host == *suffix || host.ends_with(&format!(".{suffix}"))) {
        return Err("cookies require a public HTTPS URL without credentials, query or fragment".into());
    }
    Ok(raw.to_string())
}

/// Convenience: evaluate JS in a tab via the user's browser CDP.
#[tauri::command]
pub async fn olb_eval(tab_id: i64, expression: String, on: Option<Value>) -> Result<Value, String> {
    scoped_call("dbg.send", json!({"tabId": tab_id, "method": "Runtime.evaluate",
                            "params": {"expression": expression, "returnByValue": true}}), on, 60).await
}

fn browser_user_status_from_bridge(status_res: Result<Value, String>, bundled: &str) -> Value {
    match status_res {
        Ok(val) => {
            if let Some(list) = val.get("browsers").and_then(Value::as_array) {
                return json!({
                    "browsers": list,
                    "bundled": val
                        .get("bundled")
                        .and_then(Value::as_str)
                        .unwrap_or(bundled),
                });
            }
            let app = val
                .get("app")
                .or_else(|| val.get("browser"))
                .and_then(Value::as_str)
                .map(str::trim)
                .filter(|s| !s.is_empty())
                .unwrap_or("Google Chrome");
            let version = val
                .get("version")
                .and_then(Value::as_str)
                .map(str::trim)
                .filter(|s| !s.is_empty())
                .unwrap_or(bundled);
            json!({
                "browsers": [{ "app": app, "version": version }],
                "bundled": bundled,
            })
        }
        Err(_) => json!({
            "browsers": [],
            "bundled": bundled,
        }),
    }
}

/// 查询用户浏览器是否已连上 OpenLumind 扩展桥（对齐 0.14.31 前端 `mft`/`gft` 协议）。
///
/// 以前 `openlumind_compat::browser_user_status` 硬返回 `{"available": false}`，缺少前端
/// `gft()` 消费的 `{ browsers: [{ app, version }], bundled }` 结构。这里仅探测本机
/// `127.0.0.1:48630` OpenLumind native host，不拉起也不抢占用户 Chrome。
#[tauri::command]
pub async fn browser_user_status() -> Value {
    let res = call_async("status", json!({}), 2).await;
    browser_user_status_from_bridge(res, BUNDLED_EXTENSION_VERSION)
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::io::{BufRead, Write};
    use std::net::TcpListener;
    use std::thread;

    #[tokio::test]
    async fn extension_ipc_registers_only_real_scope_and_overwrites_request_owner() {
        // 原olb_*入口绕过了browser numeric on，直接把任意tab交给扩展。
        let listener = TcpListener::bind("127.0.0.1:0").unwrap();
        listener.set_nonblocking(true).unwrap();
        let port = listener.local_addr().unwrap().port().to_string();
        let dir = std::env::temp_dir().join(format!("olb-scope-{}", uuid::Uuid::new_v4()));
        let token = dir.join("token");
        let _env = crate::test_env::EnvGuard::set(&[
            ("OPENLUMIND_NM_CONTROL_PORT", Some(&port)),
            ("OPENLUMIND_NM_TOKEN_FILE", token.to_str()),
        ]);
        assert!(olb_tabs_list(Some(json!(1))).await.is_err());
        assert!(!token.exists());
        let page = crate::browser::scope::page("get", Some("extension-ipc-owner"), None, None).unwrap();
        let on = page["on"].as_u64().unwrap();
        let server = thread::spawn(move || {
            let mut requests = Vec::new();
            for _ in 0..2 {
                let deadline = std::time::Instant::now() + Duration::from_secs(4);
                let mut socket = loop {
                    match listener.accept() {
                        Ok((socket, _)) => break socket,
                        Err(error) if error.kind() == std::io::ErrorKind::WouldBlock && std::time::Instant::now() < deadline => thread::sleep(Duration::from_millis(10)),
                        Err(error) => panic!("scoped IPC did not reach host: {error}"),
                    }
                };
                socket.set_read_timeout(Some(Duration::from_secs(3))).unwrap();
                let mut line = String::new();
                BufReader::new(socket.try_clone().unwrap()).read_line(&mut line).unwrap();
                requests.push(serde_json::from_str::<Value>(&line).unwrap());
                socket.write_all(b"{\"ok\":true,\"result\":{\"tabs\":[]}}\n").unwrap();
            }
            requests
        });
        assert_eq!(olb_tabs_list(Some(json!(on))).await.unwrap(), json!({"tabs":[]}));
        let requests = server.join().unwrap();
        assert_eq!(requests[0]["op"], "scope.open");
        assert_eq!(requests[1]["op"], "tabs.list");
        assert!(requests.iter().all(|request| request["args"]["on"] == on));
        crate::browser::scope::release(on).unwrap();
        assert!(olb_dbg_send(7, "Page.printToPDF".into(), None, Some(json!(on))).await.is_err());
    }

    #[tokio::test]
    async fn browser_cookie_route_reaches_fake_host_without_launching_automation() {
        let listener = TcpListener::bind("127.0.0.1:0").unwrap();
        listener.set_nonblocking(true).unwrap();
        let port = listener.local_addr().unwrap().port().to_string();
        let dir = std::env::temp_dir().join(format!("olb-cookie-route-{}", uuid::Uuid::new_v4().simple()));
        std::fs::create_dir_all(&dir).unwrap();
        let token_path = dir.join("token");
        let _env = crate::test_env::EnvGuard::set(&[
            ("OPENLUMIND_NM_CONTROL_PORT", Some(&port)),
            ("OPENLUMIND_NM_TOKEN_FILE", token_path.to_str()),
        ]);
        struct DnsReset;
        impl Drop for DnsReset {
            fn drop(&mut self) { COOKIE_DNS.with(|resolver| *resolver.borrow_mut() = None); }
        }
        let _dns_reset = DnsReset;
        COOKIE_DNS.with(|resolver| *resolver.borrow_mut() = Some(vec!["93.184.216.34:443".parse().unwrap()]));
        let fake_host = thread::spawn(move || {
            let deadline = std::time::Instant::now() + Duration::from_secs(4);
            let mut socket = loop {
                match listener.accept() {
                    Ok((socket, _)) => break socket,
                    Err(error) if error.kind() == std::io::ErrorKind::WouldBlock && std::time::Instant::now() < deadline => thread::sleep(Duration::from_millis(10)),
                    Err(error) => panic!("cookie route did not reach fake host: {error}"),
                }
            };
            socket.set_read_timeout(Some(Duration::from_secs(3))).unwrap();
            let mut line = String::new();
            BufReader::new(socket.try_clone().unwrap()).read_line(&mut line).unwrap();
            let request: Value = serde_json::from_str(&line).unwrap();
            assert_eq!(request["op"], "cookies.getAll");
            assert_eq!(request["args"], json!({"url":"https://example.com/login","includeValues":false}));
            assert!(request["token"].as_str().is_some_and(valid_token));
            socket.write_all(b"{\"ok\":true,\"result\":{\"cookies\":[{\"name\":\"mock\",\"httpOnly\":true}],\"valuesIncluded\":false}}\n").unwrap();
        });
        let page = crate::browser::scope::page("get", Some("cookie-route-test"), None, None).unwrap();
        let on = page.get("on").cloned();
        let owner = crate::browser::scope::resolve(on.as_ref(), None).unwrap();
        let launches = crate::browser::LAUNCH_ATTEMPTS.load(std::sync::atomic::Ordering::SeqCst);
        let result = crate::browser::browser_cookies(None, Some("https://example.com/login".into()), None, on.clone()).await.unwrap();
        fake_host.join().unwrap();
        let result = serde_json::to_value(result).unwrap();
        let body: Value = serde_json::from_str(result["result"].as_str().unwrap()).unwrap();
        assert_eq!(body["valuesIncluded"], false);
        assert!(body["cookies"][0].get("value").is_none());
        assert_eq!(result["screenshot"], "");
        assert_eq!(crate::browser::LAUNCH_ATTEMPTS.load(std::sync::atomic::Ordering::SeqCst), launches);
        assert!(crate::browser::browser_cookies(None, Some("https://example.com".into()), None, Some(json!(1))).await.is_err());
        crate::browser::scope::release(owner.handle).unwrap();
        assert!(crate::browser::browser_cookies(None, Some("https://example.com".into()), None, on).await.is_err());
    }

    #[tokio::test]
    async fn cookie_url_boundaries_reject_before_contacting_bridge_or_browser() {
        for args in [
            json!({}), json!({"url":"http://example.com"}),
            json!({"url":"https://user:pass@example.com"}),
            json!({"url":"https://example.com/?token=secret"}),
            json!({"url":"https://example.com/#secret"}),
            json!({"url":"https://example.com", "includeValues":"true"}),
            json!({"url":"https://example.com", "domain":"other.com"}),
            json!({"url":"https://127.0.0.1"}),
            json!({"url":"https://169.254.169.254"}),
        ] {
            assert!(validate_cookie_args(&args).await.is_err());
        }
        assert_eq!(cookie_url(&json!({"url":"https://example.com/", "includeValues":true})).unwrap(), "https://example.com/");
    }

    #[test] fn call_sends_op_and_returns_result() {
        // A fake control server proves call() reaches the socket, sends the op,
        // and unwraps result — not just that a helper function exists.
        let listener = TcpListener::bind("127.0.0.1:0").unwrap();
        let port = listener.local_addr().unwrap().port();
        let port_str = port.to_string();
        let dir = std::env::temp_dir().join(format!("olb-token-test-{}", uuid::Uuid::new_v4().simple()));
        std::fs::create_dir_all(&dir).unwrap();
        let token_path = dir.join("browser-bridge.token");
        let token_path_str = token_path.to_str().unwrap().to_string();
        // EnvGuard serializes against all other env-mutating tests and restores on Drop.
        let _env = crate::test_env::EnvGuard::set(&[
            ("OPENLUMIND_NM_CONTROL_PORT", Some(&port_str)),
            ("OPENLUMIND_NM_TOKEN_FILE", Some(&token_path_str)),
        ]);
        let h = thread::spawn(move || {
            let (s, _) = listener.accept().unwrap();
            let mut reader = BufReader::new(s.try_clone().unwrap());
            let mut line = String::new();
            reader.read_line(&mut line).unwrap();
            let req: Value = serde_json::from_str(line.trim()).unwrap();
            assert_eq!(req["op"], "tabs.list");
            let token = std::fs::read_to_string(&token_path).unwrap();
            assert_eq!(req["token"].as_str(), Some(token.trim()));
            let mut s = s;
            s.write_all(b"{\"ok\":true,\"result\":{\"tabs\":[{\"id\":1}]}}\n").unwrap();
        });
        let out = call("tabs.list", json!({}), 5).unwrap();
        h.join().unwrap();
        let _ = std::fs::remove_dir_all(&dir);
        assert_eq!(out["tabs"][0]["id"], 1);
    }

    #[test] fn token_file_is_created_private_and_reused() {
        let dir = std::env::temp_dir().join(format!("olb-token-test-{}", uuid::Uuid::new_v4().simple()));
        let token_path = dir.join("browser-bridge.token");
        let token_path_str = token_path.to_str().unwrap().to_string();
        let _env = crate::test_env::EnvGuard::set(&[("OPENLUMIND_NM_TOKEN_FILE", Some(&token_path_str))]);
        let first = ensure_control_token().unwrap();
        let second = ensure_control_token().unwrap();
        assert_eq!(first, second);
        assert!(valid_token(&first));
        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            assert_eq!(std::fs::metadata(&token_path).unwrap().permissions().mode() & 0o777, 0o600);
            assert_eq!(std::fs::metadata(&dir).unwrap().permissions().mode() & 0o777, 0o700);
        }
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test] fn control_addr_and_payload_shape() {
        // No bridge needed: pin the request shape the native host expects.
        let req = json!({"op":"dbg.send","args":{"tabId":7,"method":"Runtime.evaluate","params":{}}});
        assert_eq!(req["op"], "dbg.send");
        assert_eq!(req["args"]["tabId"], 7);
        assert!(control_port() > 0);
    }

    #[test]
    fn browser_user_status_matches_frontend_gft_contract() {
        let offline = browser_user_status_from_bridge(Err("not running".into()), BUNDLED_EXTENSION_VERSION);
        assert_eq!(offline["browsers"], json!([]));
        assert_eq!(offline["bundled"], BUNDLED_EXTENSION_VERSION);

        // native_host.py 的 status 返回 {"ok":true,"host":true,...} 无 result 字段，call() 返回 Ok(Value::Null)
        let connected_null = browser_user_status_from_bridge(Ok(Value::Null), BUNDLED_EXTENSION_VERSION);
        assert_eq!(connected_null["browsers"][0]["app"], "Google Chrome");
        assert_eq!(connected_null["browsers"][0]["version"], BUNDLED_EXTENSION_VERSION);
        assert_eq!(connected_null["bundled"], BUNDLED_EXTENSION_VERSION);

        let connected_custom = browser_user_status_from_bridge(
            Ok(json!({"browser": "Arc", "version": "0.9.0"})),
            BUNDLED_EXTENSION_VERSION,
        );
        assert_eq!(connected_custom["browsers"][0]["app"], "Arc");
        assert_eq!(connected_custom["browsers"][0]["version"], "0.9.0");

        // 校验常量与扩展 manifest.json 版本号未漂移
        let manifest: Value = serde_json::from_str(
            include_str!("../../../openlumind_browser/extension/manifest.json")
        ).unwrap();
        assert_eq!(manifest["version"].as_str(), Some(BUNDLED_EXTENSION_VERSION));
    }

    #[test]
    fn browser_user_status_is_wired_to_openlumind_browser_not_compat_stub() {
        let lib_code: String = include_str!("lib.rs")
            .lines()
            .map(|line| line.split("//").next().unwrap_or(""))
            .collect::<Vec<_>>()
            .join("\n");
        let real_reg = format!("openlumind_browser::{},", "browser_user_status");
        let old_reg = format!("openlumind_compat::{},", "browser_user_status");
        assert!(lib_code.contains(&real_reg), "lib.rs 未注册 {real_reg}");
        assert!(!lib_code.contains(&old_reg), "lib.rs 仍指向旧桩 {old_reg}");
    }
}
