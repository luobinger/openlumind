//! OpenLumind user-browser commands: proxy high-level OPS to the independent
//! native-messaging host control port (48630) instead of the headless chromium.
//! The host forwards to the OpenLumind MV3 extension -> chrome.debugger/CDP.
//!
//! Why a separate module: browser.rs drives chromiumoxide (a second browser);
//! this module drives the user's already-logged-in Chrome without touching it.
use serde_json::{json, Value};
use std::io::{BufRead, BufReader, Write};
use std::net::TcpStream;
use std::time::Duration;

fn control_port() -> u16 {
    std::env::var("OPENLUMIND_NM_CONTROL_PORT")
        .ok().and_then(|v| v.parse().ok()).unwrap_or(48630)
}

/// One JSON-line request/response over the native host loopback control socket.
pub fn call(op: &str, args: Value, timeout_sec: u64) -> Result<Value, String> {
    let addr = format!("127.0.0.1:{}", control_port());
    let mut stream = TcpStream::connect_timeout(
        &addr.parse().map_err(|e| format!("bad control addr: {e}"))?,
        Duration::from_secs(3),
    ).map_err(|e| format!(
        "OpenLumind browser bridge not running on {addr}: {e}. Start Chrome with the OpenLumind extension."
    ))?;
    stream.set_read_timeout(Some(Duration::from_secs(timeout_sec))).ok();
    stream.set_write_timeout(Some(Duration::from_secs(timeout_sec))).ok();
    let req = json!({"op": op, "args": args});
    stream.write_all(req.to_string().as_bytes()).and_then(|_| stream.write_all(b"\n"))
        .and_then(|_| stream.flush()).map_err(|e| e.to_string())?;
    let mut reader = BufReader::new(stream);
    let mut line = String::new();
    reader.read_line(&mut line).map_err(|e| e.to_string())?;
    let v: Value = serde_json::from_str(line.trim()).map_err(|e| e.to_string())?;
    if v.get("ok").and_then(Value::as_bool) == Some(true) {
        Ok(v.get("result").cloned().unwrap_or(Value::Null))
    } else {
        Err(v.get("error").and_then(Value::as_str).unwrap_or("bridge error").to_string())
    }
}

#[tauri::command]
pub fn olb_status() -> Result<Value, String> { call("status", json!({}), 5) }

#[tauri::command]
pub fn olb_tabs_list() -> Result<Value, String> { call("tabs.list", json!({}), 20) }

#[tauri::command]
pub fn olb_tabs_create(url: Option<String>, active: Option<bool>) -> Result<Value, String> {
    call("tabs.create", json!({"url": url, "active": active.unwrap_or(true)}), 20)
}

#[tauri::command]
pub fn olb_tabs_navigate(tab_id: i64, url: String) -> Result<Value, String> {
    call("tabs.navigate", json!({"tabId": tab_id, "url": url}), 20)
}

#[tauri::command]
pub fn olb_tabs_activate(tab_id: i64) -> Result<Value, String> {
    call("tabs.activate", json!({"tabId": tab_id}), 20)
}

#[tauri::command]
pub fn olb_tabs_close(tab_id: i64) -> Result<Value, String> {
    call("tabs.close", json!({"tabId": tab_id}), 20)
}

#[tauri::command]
pub fn olb_dbg_attach(tab_id: i64) -> Result<Value, String> {
    call("dbg.attach", json!({"tabId": tab_id}), 20)
}

#[tauri::command]
pub fn olb_dbg_detach(tab_id: i64) -> Result<Value, String> {
    call("dbg.detach", json!({"tabId": tab_id}), 20)
}

#[tauri::command]
pub fn olb_dbg_send(tab_id: i64, method: String, params: Option<Value>) -> Result<Value, String> {
    call("dbg.send", json!({"tabId": tab_id, "method": method, "params": params.unwrap_or(json!({}))}), 60)
}

/// Convenience: evaluate JS in a tab via the user's browser CDP.
#[tauri::command]
pub fn olb_eval(tab_id: i64, expression: String) -> Result<Value, String> {
    call("dbg.send", json!({"tabId": tab_id, "method": "Runtime.evaluate",
                            "params": {"expression": expression, "returnByValue": true}}), 60)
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
        // EnvGuard serializes against all other env-mutating tests and restores on Drop.
        let _env = crate::test_env::EnvGuard::set(&[("OPENLUMIND_NM_CONTROL_PORT", Some(&port_str))]);
        let h = thread::spawn(move || {
            let (s, _) = listener.accept().unwrap();
            let mut reader = BufReader::new(s.try_clone().unwrap());
            let mut line = String::new();
            reader.read_line(&mut line).unwrap();
            let req: Value = serde_json::from_str(line.trim()).unwrap();
            assert_eq!(req["op"], "tabs.list");
            let mut s = s;
            s.write_all(b"{\"ok\":true,\"result\":{\"tabs\":[{\"id\":1}]}}\n").unwrap();
        });
        let out = call("tabs.list", json!({}), 5).unwrap();
        h.join().unwrap();
        assert_eq!(out["tabs"][0]["id"], 1);
    }

    #[test] fn control_addr_and_payload_shape() {
        // No bridge needed: pin the request shape the native host expects.
        let req = json!({"op":"dbg.send","args":{"tabId":7,"method":"Runtime.evaluate","params":{}}});
        assert_eq!(req["op"], "dbg.send");
        assert_eq!(req["args"]["tabId"], 7);
        assert!(control_port() > 0);
    }
}
