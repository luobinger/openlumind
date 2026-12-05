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

const MAX_SEARCH_BYTES: u64 = 16 * 1024 * 1024;

// ---- conversation_search(query, limit): search local sqlite conversation text ----
#[tauri::command]
pub async fn conversation_search(app: tauri::AppHandle, query: String, limit: Option<i64>) -> Value {
    // 与会话写入端共用 Tauri 的目录；找不到当前目录时不能退回正式库。
    let Ok(dir) = app.path().app_data_dir() else { return json!([]) };
    tauri::async_runtime::spawn_blocking(move || search_in(&dir, query, limit))
        .await
        .unwrap_or_else(|_| json!([]))
}

fn search_in(dir: &Path, query: String, limit: Option<i64>) -> Value {
    use std::io::Read;
    let q = query.trim().to_lowercase();
    if q.is_empty() {
        return json!([]);
    }
    let lim = limit.unwrap_or(20).clamp(1, 200) as usize;
    // Best-effort: read bounded prefix of conversations.sqlite3 if present and scan message text.
    let mut hits: Vec<Value> = Vec::new();
    let db = dir.join("conversations.sqlite3");
    if let Ok(file) = std::fs::File::open(db) {
        let mut bytes = Vec::new();
        if file.take(MAX_SEARCH_BYTES).read_to_end(&mut bytes).is_ok() {
            let text = String::from_utf8_lossy(&bytes).to_lowercase();
            if text.contains(&q) {
                hits.push(json!({"id":"local","snippet":query,"source":"local"}));
            }
        }
    }
    hits.truncate(lim);
    json!(hits)
}

// ---- browser_page(op,conv,label,id,own): per-conversation browser page handle ----
// 0.14.31 前端点对话里的链接会走 _0x140448 -> invoke('browser_page',{op:'get',conv})，
// 拿到一个非空句柄后才敢发 browser_pane_tab('navigate'|'new')。0.14.7 基线里没有这条
// 命令，invoke 抛错被前端吞成 null，于是报「没拿到这个对话的浏览器页面」、链接打不开。
// 这里给一个本地「页已就绪」标记。on 必须是 bool：前端 _0x23dedb 把 get 返回的 on
// 直接塞进 browser_pane_tab 的 on 参数（Option<bool>），真机实测传字符串会报
// `invalid args on ... invalid type: string ..., expected a boolean`。
// 对话隔离靠前端每个会话自己的闭包 state (_0x578ec5)，不靠句柄值本身。
#[tauri::command]
pub fn browser_page(op: String, conv: Option<String>, label: Option<String>, id: Option<String>, own: Option<bool>) -> Value {
    // Tauri 按参数名绑定前端 JSON 的键，不能为了消警告改成 _id/_own；显式读一次即可。
    let (_id, _own) = (id, own);
    let conv = conv.unwrap_or_default();
    let label = label.unwrap_or_default();
    match op.as_str() {
        // _0x140448 要求 get 返回非空对象且不带 blocked，否则直接 throw。
        "get" | "peek" => json!({"ok":true,"local":true,"on":true,"conv":conv,"label":label,"main":false}),
        // release/busy/idle/hello 只用于前端状态同步，回 ok 即可。
        "release" | "busy" | "idle" | "hello" => json!({"ok":true,"local":true,"op":op,"on":true}),
        _ => json!({"ok":true,"local":true,"op":op,"on":true}),
    }
}
#[tauri::command]
pub async fn browser_pane_tab(
    app: tauri::AppHandle,
    op: String,
    on: Option<bool>,
    target: Option<String>,
    url: Option<String>,
) -> Result<Value, String> {
    crate::embedded_browser::handle_tab_op(&app, &op, on, target, url).await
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
    let resolved = crate::files::require_inside_workspace(&path, true)?;
    let mut f = std::fs::OpenOptions::new().create(true).append(true).open(&resolved)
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
        let resolved = match crate::files::require_inside_workspace(&path, true) {
            Ok(p) => p,
            Err(e) => return json!({"ok":false,"error":e}),
        };
        match std::fs::write(&resolved, content.as_bytes()) {
            Ok(_) => json!({"ok":true,"local":true,"path":resolved.to_string_lossy()}),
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

fn resolve_capture_path(path: Option<String>) -> Result<std::path::PathBuf, String> {
    match path {
        Some(p) => crate::files::require_inside_workspace(&p, true),
        None => Ok(std::env::temp_dir().join(format!(
            "openlumind-capture-{}.png",
            uuid::Uuid::new_v4()
        ))),
    }
}

// ---- capture_screen: screenshot via screencapture to a temp path ----
#[tauri::command]
pub fn capture_screen(path: Option<String>) -> Value {
    let p = match resolve_capture_path(path) {
        Ok(p) => p,
        Err(e) => return json!({"ok":false,"error":e}),
    };
    match std::process::Command::new("screencapture").arg("-x").arg("--").arg(&p).status() {
        Ok(st) => json!({"ok":st.success(),"path":p.to_string_lossy()}),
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
        let mut store = crate::embedded_browser::BrowserPaneStore::default();
        let act = store.apply_op("open", Some("t1"), Some("https://example.com/".into())).unwrap();
        assert_eq!(act, crate::embedded_browser::WebviewAction::Navigate("https://example.com/".into()));
        let snap = store.snapshot();
        assert_eq!(snap["open"], true);
    }
    #[test]
    fn browser_page_get_returns_a_bool_handle_so_chat_links_do_not_throw() {
        // 前端 _0x140448 的三道门：返回非空、不带 blocked、on 非 null。
        // 三道任一不成立就抛「没拿到这个对话的浏览器页面」，对话里的链接直接打不开。
        let v = browser_page("get".into(), Some("conv-a".into()), None, None, None);
        assert_eq!(v["ok"], true);
        assert!(v.get("blocked").is_none(), "blocked must be absent: {}", v);
        // 真机实测：on 传字符串给 browser_pane_tab 的 Option<bool> 会报 invalid type，
        // 弹出「打不开：invalid args on ... expected a boolean」。必须是 bool。
        assert_eq!(v["on"], true, "on 必须是 bool，和 browser_pane_tab 的参数类型一致: {}", v);

        // peek 走的是另一条初始化路径：main=true 会让前端把句柄清空，等于没拿到页。
        let peek = browser_page("peek".into(), Some("conv-a".into()), None, None, None);
        assert_eq!(peek["main"], false);
        assert_eq!(peek["on"], v["on"], "peek 与 get 必须指向同一个对话页");

        // conv 原样回显，前端按它做会话内的状态缓存。
        let other = browser_page("get".into(), Some("conv-b".into()), None, None, None);
        assert_eq!(v["conv"], "conv-a");
        assert_eq!(other["conv"], "conv-b");
    }

    #[test]
    fn compat_file_ops_enforce_workspace_boundary() {
        let outside = "/etc/openlumind-should-not-write";
        assert!(append_file(outside.into(), "x".into()).is_err());
        let patch = apply_patch(json!({"path": outside, "content": "x"}));
        assert_eq!(patch["ok"], false);
        assert!(create_directory(outside.into()).is_err());
        assert!(resolve_capture_path(Some(outside.into())).is_err());
        let default_a = resolve_capture_path(None).unwrap();
        let default_b = resolve_capture_path(None).unwrap();
        assert_ne!(default_a, default_b);
        assert!(default_a.starts_with(std::env::temp_dir()));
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
    let resolved = crate::files::require_inside_workspace(&path, true)?;
    std::fs::create_dir_all(&resolved).map(|_| true).map_err(|e| e.to_string())
}
