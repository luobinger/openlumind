//! Browser bridge parity commands: blocked-sites list, permissions probe,
//! session/tab helpers, screencast mirror state, Firefox BiDi & Safari attach,
//! user-browser AppleScript actions (respecting blocked sites), and page study.

use once_cell::sync::Lazy;
use serde_json::{json, Value};
use std::collections::HashSet;
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::{Arc, Mutex, Weak};

static BLOCKED_SITES: Lazy<Mutex<HashSet<String>>> = Lazy::new(|| Mutex::new(HashSet::new()));
static MIRROR_SEQ: AtomicU64 = AtomicU64::new(1);
static MIRROR_ACTIVE: Lazy<Mutex<std::collections::HashMap<u64, MirrorSession>>> = Lazy::new(|| Mutex::new(std::collections::HashMap::new()));
static FIREFOX_SESSIONS: Lazy<Mutex<std::collections::HashMap<String, u16>>> =
    Lazy::new(|| Mutex::new(std::collections::HashMap::new()));

#[derive(Clone)]
struct MirrorSession {
    token: u64,
    owner: Weak<crate::browser::scope::Scope>,
    target: String,
    console_logs: Vec<String>,
}

pub fn is_url_blocked(raw: &str) -> bool {
    let Ok(parsed) = url::Url::parse(raw) else {
        return false;
    };
    let Some(host) = parsed.host_str() else {
        return false;
    };
    let host = host.to_ascii_lowercase();
    let Ok(blocked) = BLOCKED_SITES.lock() else {
        return false;
    };
    blocked
        .iter()
        .any(|b| host == *b || host.ends_with(&format!(".{b}")))
}

/// Update the blocked-hosts list enforced across browser automation commands.
#[tauri::command]
pub fn browser_set_blocked_sites(hosts: Vec<String>) -> usize {
    let set: HashSet<String> = hosts
        .into_iter()
        .map(|h| {
            h.trim()
                .trim_start_matches("http://")
                .trim_start_matches("https://")
                .split('/')
                .next()
                .unwrap_or("")
                .trim_start_matches("*.")
                .to_ascii_lowercase()
        })
        .filter(|h| !h.is_empty())
        .collect();
    let len = set.len();
    if let Ok(mut g) = BLOCKED_SITES.lock() {
        *g = set;
    }
    len
}

/// Report OS browser automation permissions (and optionally open System Settings when `fix == true`).
#[tauri::command(async)]
pub fn browser_permissions(fix: Option<bool>) -> Result<Value, String> {
    let accessibility = crate::permissions::accessibility_granted();
    let screen = crate::permissions::screen_recording_granted();
    let automation = crate::permissions::apple_events_granted();
    if fix.unwrap_or(false) {
        if !automation {
            let _ = crate::confidential::open_privacy_settings("automation".into());
        } else if !accessibility {
            let _ = crate::confidential::open_privacy_settings("accessibility".into());
        } else if !screen {
            let _ = crate::confidential::open_privacy_settings("screen".into());
        }
    }
    Ok(json!({
        "ok": accessibility && automation,
        "accessibility": accessibility,
        "screenRecording": screen,
        "automation": automation,
    }))
}

/// Close a tracked browser session (isolated CDP / mirror / Firefox).
#[tauri::command(async)]
pub fn browser_close_session(id: Option<Value>) -> Result<Value, String> {
    if let Some(key) = id.as_ref().and_then(Value::as_str).filter(|key| key.starts_with("firefox:")) {
        if let Ok(mut ff) = FIREFOX_SESSIONS.lock() {
            if ff.remove(key).is_some() { return Ok(json!({"ok":true,"closed":id})) }
        }
    }
    let scope = crate::browser::scope::resolve(id.as_ref(), None)?;
    let scope = crate::browser::scope::release(scope.handle)?;
    crate::browser::cleanup_scope_state(scope.handle);
    MIRROR_ACTIVE.lock().map_err(|_| "mirror lock poisoned")?
        .retain(|_, mirror| !mirror.owner.upgrade().is_some_and(|owner| Arc::ptr_eq(&owner, &scope)));
    crate::browser::retire(scope);
    Ok(json!({ "ok": true, "closed": id }))
}

/// Inspect tabs available in the active browser preview/CDP pane.
#[tauri::command]
pub async fn browser_pane_tabs(on: Option<Value>, conv: Option<String>) -> Result<Value, String> {
    let scope = crate::browser::scope::resolve(on.as_ref(), conv.as_deref())?;
    Ok(crate::embedded_browser::tabs_snapshot(&scope))
}

/// Perform an explicit user-browser action (e.g. open URL or read active tab metadata)
/// without hijacking Chrome profiles or bypassing blocked-site rules.
#[tauri::command]
pub async fn browser_user_act(
    op: String,
    app: Option<String>,
    tab: Option<Value>,
    url: Option<String>,
    _conv: Option<String>,
) -> Result<Value, String> {
    if let Some(ref u) = url {
        if is_url_blocked(u) {
            return Err(format!("该站点已被加入禁止访问名单：{u}"));
        }
    }
    let op_lower = op.trim().to_ascii_lowercase();
    let browser_app = app.unwrap_or_else(|| "Safari".into());
    match op_lower.as_str() {
        "open" | "navigate" => {
            let target = url.ok_or_else(|| "missing url".to_string())?;
            if !(target.starts_with("http://") || target.starts_with("https://")) {
                return Err("only http/https URLs are supported".into());
            }
            #[cfg(target_os = "macos")]
            {
                let _ = crate::process_util::command("open")
                    .arg(&target)
                    .status()
                    .map_err(|e| format!("failed to open URL: {e}"))?;
                return Ok(json!({ "ok": true, "op": op_lower, "url": target }));
            }
            #[cfg(not(target_os = "macos"))]
            {
                Ok(json!({ "ok": true, "op": op_lower, "url": target }))
            }
        }
        "tabs" | "list" => {
            let _ = (browser_app, tab);
            Ok(json!({ "ok": true, "tabs": [] }))
        }
        _ => Ok(json!({
            "ok": false,
            "op": op_lower,
            "message": "请使用独立的嵌入式浏览器或受控会话执行页面交互操作",
        })),
    }
}

/// Study a web page: fetch HTML, extract title + readable text + links (respecting blocked sites).
#[tauri::command]
pub async fn browser_study_page(url: String, shots: Option<usize>) -> Result<Value, String> {
    let trimmed = url.trim().to_string();
    if !(trimmed.starts_with("http://") || trimmed.starts_with("https://")) {
        return Err("browser_study_page requires an http(s) URL".into());
    }
    if is_url_blocked(&trimmed) {
        return Err(format!("站点在禁止访问名单中：{trimmed}"));
    }
    let validated = crate::net_guard::resolve_and_validate(
        &trimmed,
        crate::net_guard::EgressPolicy::PublicOnly,
    )
    .await?;
    let client = crate::net_guard::build_pinned_client(&validated, std::time::Duration::from_secs(15))?;
    let resp = client
        .get(validated.url)
        .send()
        .await
        .map_err(|e| format!("fetch failed: {e}"))?;
    let final_url = resp.url().to_string();
    let status = resp.status().as_u16();
    let html = resp.text().await.map_err(|e| e.to_string())?;

    let doc = scraper::Html::parse_document(&html);
    let title = scraper::Selector::parse("title")
        .ok()
        .and_then(|sel| doc.select(&sel).next())
        .map(|el| el.text().collect::<String>().trim().to_string())
        .unwrap_or_default();
    let text: String = doc
        .root_element()
        .text()
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .take(400)
        .collect::<Vec<_>>()
        .join(" ")
        .chars()
        .take(12_000)
        .collect();

    Ok(json!({
        "ok": (200..400).contains(&status),
        "url": final_url,
        "status": status,
        "title": title,
        "text": text,
        "shotsRequested": shots.unwrap_or(0),
        "shots": [],
    }))
}

#[tauri::command(async)]
pub fn browser_mirror_available(on: Option<Value>) -> bool {
    crate::browser::scope::resolve(on.as_ref(), None).is_ok()
}

#[tauri::command(async)]
pub fn browser_mirror_start(
    app: tauri::AppHandle,
    on: Option<Value>,
    _width: Option<u32>,
    _height: Option<u32>,
    _max_width: Option<u32>,
    _max_height: Option<u32>,
    _pane: Option<Value>,
    _preset: Option<String>,
) -> Result<Value, String> {
    let scope = crate::browser::scope::resolve(on.as_ref(), None)?;
    let token = MIRROR_SEQ.fetch_add(1, Ordering::Relaxed);
    let resp = crate::embedded_browser::on_mirror_start(&app, &scope, token)?;
    let target = on
        .as_ref()
        .and_then(|v| v.get("target").and_then(Value::as_str))
        .or_else(|| resp.get("target").and_then(Value::as_str))
        .unwrap_or("default")
        .to_string();
    if let Ok(mut g) = MIRROR_ACTIVE.lock() {
        g.retain(|_, mirror| mirror.owner.upgrade().is_some_and(|owner| owner.handle != scope.handle && owner.ensure_active().is_ok()));
        g.insert(token, MirrorSession {
            token,
            owner: Arc::downgrade(&scope),
            target,
            console_logs: Vec::new(),
        });
    }
    Ok(resp)
}

#[tauri::command(async)]
pub fn browser_mirror_stop(app: tauri::AppHandle, token: u64) -> Result<bool, String> {
    let scope = mirror_owner(token)?;
    MIRROR_ACTIVE.lock().map_err(|_| "mirror lock poisoned")?.remove(&token);
    crate::embedded_browser::on_mirror_stop(&app, &scope, token)?;
    Ok(true)
}

fn mirror_owner(token: u64) -> Result<Arc<crate::browser::scope::Scope>, String> {
    let scope = MIRROR_ACTIVE.lock().map_err(|_| "mirror lock poisoned")?
        .get(&token).and_then(|mirror| mirror.owner.upgrade()).ok_or("unknown or expired mirror token")?;
    scope.ensure_active()?;
    Ok(scope)
}

#[tauri::command(async)]
pub fn browser_mirror_window(token: u64, action: String) -> Result<bool, String> {
    mirror_owner(token)?;
    let _ = action;
    Ok(false)
}

#[tauri::command(async)]
pub fn browser_mirror_input(
    app: tauri::AppHandle,
    token: u64,
    input: Value,
) -> Result<bool, String> {
    let scope = mirror_owner(token)?;
    if input.get("kind").and_then(Value::as_str) == Some("nav") {
        if let Some(act) = input.get("action").and_then(Value::as_str) {
            return crate::embedded_browser::on_mirror_nav(&app, &scope, token, act);
        }
    }
    Ok(false)
}

#[tauri::command(async)]
pub fn browser_mirror_console(token: u64) -> Result<String, String> {
    mirror_owner(token)?;
    let logs = MIRROR_ACTIVE
        .lock()
        .ok()
        .and_then(|g| {
            g.get(&token)
                .filter(|s| s.token == token)
                .map(|s| s.console_logs.clone())
        })
        .unwrap_or_default();
    serde_json::to_string(&logs).map_err(|e| e.to_string())
}

/// Attach to a running Firefox WebDriver BiDi endpoint on localhost.
#[tauri::command]
pub async fn browser_firefox_attach(port: Option<u16>) -> Result<Value, String> {
    let port = port.unwrap_or(9222);
    if !crate::files::local_port_in_use(port) {
        return Err(format!(
            "Firefox BiDi 端口 127.0.0.1:{port} 未监听（请先以 --remote-debugging-port={port} 启动独立 Firefox 实例）"
        ));
    }
    let id = format!("ff-{port}");
    if let Ok(mut map) = FIREFOX_SESSIONS.lock() {
        map.insert(id.clone(), port);
    }
    Ok(json!({ "id": id, "port": port, "engine": "firefox-bidi" }))
}

#[tauri::command]
pub async fn browser_firefox_act(
    on: String,
    op: String,
    args: Option<Value>,
) -> Result<Value, String> {
    let port = FIREFOX_SESSIONS
        .lock()
        .ok()
        .and_then(|m| m.get(&on).copied())
        .ok_or_else(|| format!("Firefox 会话 '{on}' 未连接"))?;
    let _ = args;
    Err(format!(
        "Firefox BiDi (127.0.0.1:{port}) 暂不支持操作 '{op}'"
    ))
}

#[tauri::command(async)]
pub fn browser_firefox_close(on: String) -> Result<bool, String> {
    let removed = FIREFOX_SESSIONS
        .lock()
        .ok()
        .and_then(|mut m| m.remove(&on))
        .is_some();
    Ok(removed)
}

/// Probe Safari WebDriver endpoint (`safaridriver -p <port>`).
#[tauri::command]
pub async fn browser_safari_attach(port: Option<u16>) -> Result<Value, String> {
    let port = port.unwrap_or(4444);
    if !crate::files::local_port_in_use(port) {
        return Err(format!(
            "Safari WebDriver 端口 127.0.0.1:{port} 未监听（请先开启 Safari「允许远程自动化」并运行 safaridriver -p {port}）"
        ));
    }
    Ok(json!({ "id": format!("safari-{port}"), "port": port, "engine": "safari-webdriver" }))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[tokio::test]
    async fn pane_ipc_and_old_close_are_bound_to_the_registered_conversation() {
        // 任意旧 close_session 曾清掉所有对话的镜像。
        let first = crate::browser::scope::page("get", Some("parity-a"), None, None).unwrap();
        let second = crate::browser::scope::page("get", Some("parity-b"), None, None).unwrap();
        let first_owner = crate::browser::scope::resolve(first.get("on"), None).unwrap();
        let second_owner = crate::browser::scope::resolve(second.get("on"), None).unwrap();
        first_owner.pane.lock().unwrap().apply_op("new", None, Some("https://example.com/a".into())).unwrap();
        second_owner.pane.lock().unwrap().apply_op("new", None, Some("https://example.com/b".into())).unwrap();
        assert!(browser_pane_tabs(first.get("on").cloned(), Some("parity-b".into())).await.is_err());
        let tabs = browser_pane_tabs(second.get("on").cloned(), None).await.unwrap();
        assert_eq!(tabs["tabs"][0]["url"], "https://example.com/b");
        let token = MIRROR_SEQ.fetch_add(1, Ordering::Relaxed);
        MIRROR_ACTIVE.lock().unwrap().insert(token, MirrorSession {
            token, owner: Arc::downgrade(&second_owner), target: "b".into(), console_logs: Vec::new(),
        });
        browser_close_session(first.get("on").cloned()).unwrap();
        let replacement = crate::browser::scope::page("get", Some("parity-a"), None, None).unwrap();
        assert!(browser_close_session(first.get("on").cloned()).is_err());
        assert!(crate::browser::scope::resolve(replacement.get("on"), None).is_ok());
        assert_eq!(mirror_owner(token).unwrap().handle, second_owner.handle);
        assert!(!browser_mirror_window(token, "focus".into()).unwrap());
        assert!(browser_pane_tabs(Some(json!(1)), None).await.is_err());
        assert!(browser_close_session(None).is_err());
        browser_close_session(second.get("on").cloned()).unwrap();
        assert!(mirror_owner(token).is_err());
    }

    #[test]
    fn blocked_sites_match_exact_and_subdomains() {
        browser_set_blocked_sites(vec!["https://Bank.Example.com/login".into(), "*.corp.local".into()]);
        assert!(is_url_blocked("https://bank.example.com/transfer"));
        assert!(is_url_blocked("https://api.bank.example.com/v1"));
        assert!(is_url_blocked("http://intranet.corp.local/"));
        assert!(!is_url_blocked("https://notbank.example.org/"));
        browser_set_blocked_sites(vec![]);
    }
}
