//! OpenLumind extensions batch 6 — remaining 0.14.31-only modules.
//! account_inventory / firefox_bidi (BiDi frames) / safari (AppleScript) /
//! computer_lock / agent_* (local stubs: cloud/financial/mail replaced locally).
use serde_json::{json, Value};

// ---- account_inventory: local capability inventory ----
pub fn account_inventory(extra: Option<Value>) -> Value {
    let mut v = json!({
        "plan":"local","premium":true,"tools":true,"knowledge":true,
        "browser":true,"subagents":true,"design":true,"localCrypto":true
    });
    if let (Some(e), Some(m)) = (extra, v.as_object_mut()) {
        if let Some(eo) = e.as_object() { for (k, val) in eo { m.insert(k.clone(), val.clone()); } }
    }
    v
}

// ---- firefox_bidi: WebDriver BiDi command frames ----
pub fn bidi_cmd(id: i64, method: &str, params: Value) -> Value { json!({"id": id, "method": method, "params": params}) }
pub fn bidi_session_new(id: i64) -> Value { bidi_cmd(id, "session.new", json!({"capabilities": {}})) }
pub fn bidi_navigate(id: i64, context: &str, url: &str) -> Value {
    bidi_cmd(id, "browsingContext.navigate", json!({"context": context, "url": url, "wait": "complete"}))
}
pub fn bidi_call_function(id: i64, context: &str, expr: &str) -> Value {
    bidi_cmd(id, "script.callFunction", json!({"functionDeclaration": expr, "target": {"context": context}, "awaitPromise": true, "resultOwnership": "none"}))
}
pub fn bidi_parse_response(msg: &Value) -> Value {
    if let Some(err) = msg.get("error") {
        json!({"id": msg.get("id"), "ok": false, "error": err})
    } else {
        json!({"id": msg.get("id"), "ok": true, "result": msg.get("result").cloned().unwrap_or(json!({}))})
    }
}

// ---- safari: safari_remote_automation AppleScript ----
fn escape_applescript(s: &str) -> String {
    s.replace('\\', "\\\\").replace('"', "\\\"")
}
pub fn safari_open(url: &str) -> String { format!("tell application \"Safari\"\n  activate\n  open location \"{}\"\nend tell", escape_applescript(url)) }
pub fn safari_get_url() -> String { "tell application \"Safari\" to return URL of front document".to_string() }
pub fn safari_run_js(js: &str) -> String { format!("tell application \"Safari\" to do JavaScript \"{}\" in front document", escape_applescript(js)) }

// ---- computer_lock ----
pub fn lock_command() -> Vec<String> { vec!["pmset".into(), "displaysleepnow".into()] }
pub fn should_lock(mode: &str) -> bool { matches!(mode.trim().to_lowercase().as_str(), "manual" | "on_idle" | "idle" | "auto") }

// ---- agent_* local stubs (cloud/financial/mail not replicated) ----
pub fn agent_status(agent: &str) -> Value {
    json!({"agent": agent, "local": true, "enabled": false, "cloud": true,
           "note": "cloud/financial/mail capability replaced locally; not replicated"})
}

#[tauri::command] pub fn ol6_account_inventory(extra: Option<Value>) -> Value { account_inventory(extra) }
#[tauri::command] pub fn ol6_bidi_session_new(id: i64) -> Value { bidi_session_new(id) }
#[tauri::command] pub fn ol6_bidi_navigate(id: i64, context: String, url: String) -> Value { bidi_navigate(id, &context, &url) }
#[tauri::command] pub fn ol6_bidi_call_function(id: i64, context: String, expr: String) -> Value { bidi_call_function(id, &context, &expr) }
#[tauri::command] pub fn ol6_bidi_parse_response(msg: Value) -> Value { bidi_parse_response(&msg) }
#[tauri::command] pub fn ol6_safari_open(url: String) -> String { safari_open(&url) }
#[tauri::command] pub fn ol6_safari_get_url() -> String { safari_get_url() }
#[tauri::command] pub fn ol6_safari_run_js(js: String) -> String { safari_run_js(&js) }
#[tauri::command] pub fn ol6_lock_command() -> Vec<String> { lock_command() }
#[tauri::command] pub fn ol6_should_lock(mode: String) -> bool { should_lock(&mode) }
#[tauri::command] pub fn ol6_agent_status(agent: String) -> Value { agent_status(&agent) }

#[cfg(test)]
mod tests {
    use super::*;
    #[test] fn inv() {
        let v = account_inventory(Some(json!({"x":1})));
        assert_eq!(v["plan"], "local"); assert_eq!(v["premium"], true); assert_eq!(v["x"], 1);
    }
    #[test] fn bidi() {
        assert_eq!(bidi_session_new(1), json!({"id":1,"method":"session.new","params":{"capabilities":{}}}));
        let n = bidi_navigate(2,"ctx","https://x");
        assert_eq!(n["method"], "browsingContext.navigate"); assert_eq!(n["params"]["url"], "https://x");
        assert_eq!(bidi_parse_response(&json!({"id":3,"error":{"code":"x"}}))["ok"], false);
    }
    #[test] fn safari() {
        assert!(safari_open("https://a/b").contains("open location \"https://a/b\""));
        assert!(safari_run_js("1+1").contains("do JavaScript"));
        // Backslash before quote must be escaped first so it cannot break out of AppleScript string.
        let open_escaped = safari_open(r#"https://a\" & do shell script "id""#);
        assert!(open_escaped.contains(r#"https://a\\\" & do shell script \"id\""#));
        let js_escaped = safari_run_js(r#"a\"b"#);
        assert!(js_escaped.contains(r#"a\\\"b"#));
    }
    #[test] fn lock() {
        assert_eq!(lock_command(), vec!["pmset".to_string(),"displaysleepnow".to_string()]);
        assert!(should_lock("idle")); assert!(!should_lock("never"));
    }
    #[test] fn agents() {
        let s = agent_status("pay");
        assert_eq!(s["enabled"], false); assert_eq!(s["local"], true);
    }
}
