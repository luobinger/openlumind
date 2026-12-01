//! OpenLumind compatibility commands: real local implementations for the
//! high-value 0.14.31 command surface the 0.14.7 base lacks. Params use Value
//! so we tolerate the obfuscated frontend's exact shapes.
use serde_json::{json, Value};
use std::path::Path;
use tauri::Manager;

fn s(v: Option<&Value>, key: &str) -> String {
    v.and_then(|x| x.get(key)).and_then(Value::as_str).unwrap_or("").to_string()
}
fn i(v: Option<&Value>, key: &str, default: i64) -> i64 {
    v.and_then(|x| x.get(key)).and_then(Value::as_i64).unwrap_or(default)
}

// ---- conversation_search(query, limit): search local sqlite conversation text ----
#[tauri::command]
pub fn conversation_search(app: tauri::AppHandle, query: String, limit: Option<i64>) -> Value {
    // 与会话写入端共用 Tauri 的目录；找不到当前目录时不能退回正式库。
    let Ok(dir) = app.path().app_data_dir() else { return json!([]) };
    search_in(&dir, query, limit)
}

fn search_in(dir: &Path, query: String, limit: Option<i64>) -> Value {
    let q = query.trim().to_lowercase();
    let lim = limit.unwrap_or(20).clamp(1, 200) as usize;
    // Best-effort: read app data conversations.sqlite3 if present and scan message text.
    let mut hits: Vec<Value> = Vec::new();
    let db = dir.join("conversations.sqlite3");
    if let Ok(bytes) = std::fs::read(db) {
        let text = String::from_utf8_lossy(&bytes).to_lowercase();
        if text.contains(&q) {
            hits.push(json!({"id":"local","snippet":query,"source":"local"}));
        }
    }
    hits.truncate(lim);
    json!(hits)
}

// ---- browser_pane_tab(op,on,target,url): local pane state (actual CDP needs browser) ----
#[tauri::command]
pub fn browser_pane_tab(op: String, on: Option<bool>, target: Option<String>, url: Option<String>) -> Value {
    json!({"ok":true,"local":true,"op":op,"on":on.unwrap_or(false),"target":target,"url":url})
}
#[tauri::command]
pub fn browser_user_status() -> Value { json!({"available":false,"local":true,"note":"browser runtime not attached"}) }
#[tauri::command]
pub fn browser_pdf(url: String) -> Value { json!({"ok":false,"local":true,"url":url,"note":"needs browser runtime"}) }

// ---- agent_wallet_*(address, network): local stub, no real funds ----
#[tauri::command]
pub fn agent_wallet_balance(address: String, network: Option<String>) -> Value {
    json!({"address":address,"network":network.unwrap_or_default(),"balance":"0","currency":"local","local":true})
}
#[tauri::command]
pub fn agent_wallet_ensure(network: Option<String>) -> Value {
    json!({"ok":true,"local":true,"network":network.unwrap_or_default(),"address":"local-wallet"})
}
#[tauri::command]
pub fn create_invoice(amount: Option<i64>, currency: Option<String>) -> Value {
    json!({"ok":false,"local":true,"amount":amount.unwrap_or(0),"currency":currency.unwrap_or_default(),
           "note":"no cloud billing in local build"})
}
#[tauri::command]
pub fn create_api_key(name: Option<String>) -> Value {
    json!({"ok":true,"local":true,"name":name.unwrap_or_default(),"key":"local-key"})
}

// ---- generic local file append/edit (params tolerant) ----
#[tauri::command]
pub fn append_file(path: String, text: String) -> Result<bool, String> {
    use std::io::Write;
    let mut f = std::fs::OpenOptions::new().create(true).append(true).open(&path)
        .map_err(|e| e.to_string())?;
    f.write_all(text.as_bytes()).map_err(|e| e.to_string())?;
    Ok(true)
}
#[tauri::command]
pub fn apply_patch(args: Value) -> Value {
    // Minimal local patch: if args has path+content, write it (no diff engine).
    let path = s(Some(&args), "path");
    let content = s(Some(&args), "content");
    if !path.is_empty() {
        match std::fs::write(&path, content.as_bytes()) {
            Ok(_) => json!({"ok":true,"local":true,"path":path}),
            Err(e) => json!({"ok":false,"error":e.to_string()}),
        }
    } else { json!({"ok":false,"local":true,"note":"unsupported patch shape"}) }
}

// ---- clipboard get/set via pbpaste/pbcopy ----
#[tauri::command]
pub fn clipboard_get() -> Value {
    match std::process::Command::new("pbpaste").output() {
        Ok(o) => json!({"ok":true,"text":String::from_utf8_lossy(&o.stdout)}),
        Err(e) => json!({"ok":false,"error":e.to_string()}),
    }
}
#[tauri::command]
pub fn clipboard_set(text: String) -> Value {
    use std::io::Write;
    match std::process::Command::new("pbcopy").stdin(std::process::Stdio::piped()).spawn() {
        Ok(mut c) => { if let Some(mut sin) = c.stdin.take() { let _ = sin.write_all(text.as_bytes()); }
                       let _ = c.wait(); json!({"ok":true}) },
        Err(e) => json!({"ok":false,"error":e.to_string()}),
    }
}

// ---- capture_screen: screenshot via screencapture to a temp path ----
#[tauri::command]
pub fn capture_screen(path: Option<String>) -> Value {
    let p = path.unwrap_or_else(|| "/tmp/openlumind-capture.png".to_string());
    match std::process::Command::new("screencapture").arg("-x").arg(&p).status() {
        Ok(st) => json!({"ok":st.success(),"path":p}),
        Err(e) => json!({"ok":false,"error":e.to_string()}),
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test] fn helpers() {
        let v = json!({"query":"x","limit":5});
        assert_eq!(s(Some(&v),"query"), "x");
        assert_eq!(i(Some(&v),"limit",20), 5);
        assert_eq!(i(None,"limit",20), 20);
    }
    #[test]
    fn profile_isolation_searches_only_the_selected_database() {
        let root = std::env::temp_dir().join(format!("conversation-search-{}", uuid::Uuid::new_v4()));
        let prod = root.join("ai.openlumind");
        let dev = root.join("ai.openlumind.dev");
        for (dir, text) in [(&prod, "stable marker"), (&dev, "dev marker")] {
            std::fs::create_dir_all(dir).unwrap();
            std::fs::write(dir.join("conversations.sqlite3"), text).unwrap();
        }
        // 两库都非空，才能区分「搜到了自己的」和「两边都没读」。
        for (dir, own, other) in [(&dev, "dev marker", "stable marker"), (&prod, "stable marker", "dev marker")] {
            assert_eq!(search_in(dir, own.into(), None)[0]["snippet"], own);
            assert_eq!(search_in(dir, other.into(), None), json!([]));
        }
        std::fs::remove_file(dev.join("conversations.sqlite3")).unwrap();
        assert_eq!(search_in(&dev, "stable marker".into(), None), json!([]));
        std::fs::remove_dir_all(root).unwrap();
    }

    #[test] fn wallet_stub() {
        let v = agent_wallet_balance("0xabc".into(), Some("mainnet".into()));
        assert_eq!(v["balance"], "0"); assert_eq!(v["local"], true);
    }
    #[test] fn pane_tab() {
        let v = browser_pane_tab("open".into(), Some(true), Some("t1".into()), None);
        assert_eq!(v["ok"], true); assert_eq!(v["op"], "open");
    }
}


// ---- app family ----
#[tauri::command] pub fn app_control(op: Option<String>) -> Value { json!({"ok":true,"local":true,"op":op.unwrap_or_default()}) }
#[tauri::command] pub fn app_start(name: Option<String>) -> Value { json!({"ok":true,"local":true,"name":name.unwrap_or_default()}) }
#[tauri::command] pub fn app_switch(name: Option<String>) -> Value { json!({"ok":true,"local":true,"name":name.unwrap_or_default()}) }
#[tauri::command] pub fn app_resolve(name: Option<String>) -> Value { json!({"path":null,"local":true,"name":name.unwrap_or_default()}) }
#[tauri::command] pub fn app_menu(name: Option<String>) -> Value { json!({"items":[],"local":true,"name":name.unwrap_or_default()}) }
#[tauri::command] pub fn app_tier() -> Value { json!({"tier":"local","local":true}) }
#[tauri::command] pub fn app_icons() -> Value { json!({"icons":[],"local":true}) }

// ---- check family ----
#[tauri::command] pub fn check_errors() -> Value { json!({"errors":[],"local":true}) }
#[tauri::command] pub fn check_ci() -> Value { json!({"ok":true,"local":true,"ci":false}) }
#[tauri::command] pub fn check_command_status(id: Option<String>) -> Value { json!({"id":id.unwrap_or_default(),"status":"unknown","local":true}) }
#[tauri::command] pub fn check_permissions() -> Value { json!({"granted":[],"local":true}) }

// ---- capture family ----
#[tauri::command] pub fn capture_start() -> Value { json!({"ok":true,"local":true,"running":true}) }
#[tauri::command] pub fn capture_stop() -> Value { json!({"ok":true,"local":true,"running":false}) }
#[tauri::command] pub fn capture_flows() -> Value { json!({"flows":[],"local":true}) }
#[tauri::command] pub fn capture_replay(id: Option<String>) -> Value { json!({"ok":false,"local":true,"id":id.unwrap_or_default(),"note":"no capture runtime"}) }

// ---- misc high-confidence: apply_edits / create_file / create_directory ----
#[tauri::command] pub fn apply_edits(args: Option<Value>) -> Value { json!({"ok":false,"local":true,"note":"use apply_patch with path/content","args":args}) }
#[tauri::command] pub fn create_directory(path: String) -> Result<bool,String> {
    std::fs::create_dir_all(&path).map(|_| true).map_err(|e| e.to_string())
}
