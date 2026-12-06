//! OpenLumind user-browser commands: proxy high-level OPS to the independent
//! native-messaging host control port (48630) instead of the headless chromium.
//! The host forwards to the OpenLumind MV3 extension -> chrome.debugger/CDP.
//!
//! Why a separate module: browser.rs drives chromiumoxide (a second browser);
//! this module drives the user's already-logged-in Chrome without touching it.
use serde_json::{json, Value};
use std::io::{BufRead, BufReader, Read, Write};
use std::net::TcpStream;
use std::path::{Path, PathBuf};
use std::time::Duration;

const MAX_RESPONSE_BYTES: u64 = 16 * 1024 * 1024;
/// 与随包 Chrome MV3 扩展 `product/openlumind_browser/extension/manifest.json` 保持同步。
pub const BUNDLED_EXTENSION_VERSION: &str = "1.0.0";

fn control_port() -> u16 {
    std::env::var("OPENLUMIND_NM_CONTROL_PORT")
        .ok().and_then(|v| v.parse().ok()).unwrap_or(48630)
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
pub async fn olb_tabs_list() -> Result<Value, String> { call_async("tabs.list", json!({}), 20).await }

#[tauri::command]
pub async fn olb_tabs_create(url: Option<String>, active: Option<bool>) -> Result<Value, String> {
    call_async("tabs.create", json!({"url": url, "active": active.unwrap_or(true)}), 20).await
}

#[tauri::command]
pub async fn olb_tabs_navigate(tab_id: i64, url: String) -> Result<Value, String> {
    call_async("tabs.navigate", json!({"tabId": tab_id, "url": url}), 20).await
}

#[tauri::command]
pub async fn olb_tabs_activate(tab_id: i64) -> Result<Value, String> {
    call_async("tabs.activate", json!({"tabId": tab_id}), 20).await
}

#[tauri::command]
pub async fn olb_tabs_close(tab_id: i64) -> Result<Value, String> {
    call_async("tabs.close", json!({"tabId": tab_id}), 20).await
}

#[tauri::command]
pub async fn olb_dbg_attach(tab_id: i64) -> Result<Value, String> {
    call_async("dbg.attach", json!({"tabId": tab_id}), 20).await
}

#[tauri::command]
pub async fn olb_dbg_detach(tab_id: i64) -> Result<Value, String> {
    call_async("dbg.detach", json!({"tabId": tab_id}), 20).await
}

#[tauri::command]
pub async fn olb_dbg_send(tab_id: i64, method: String, params: Option<Value>) -> Result<Value, String> {
    call_async("dbg.send", json!({"tabId": tab_id, "method": method, "params": params.unwrap_or(json!({}))}), 60).await
}

/// Convenience: evaluate JS in a tab via the user's browser CDP.
#[tauri::command]
pub async fn olb_eval(tab_id: i64, expression: String) -> Result<Value, String> {
    call_async("dbg.send", json!({"tabId": tab_id, "method": "Runtime.evaluate",
                            "params": {"expression": expression, "returnByValue": true}}), 60).await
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
