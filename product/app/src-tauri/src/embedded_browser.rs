//! Native embedded browser pane powered by a Tauri v2 child `WKWebView`.
//!
//! Why this exists:
//! - The shipped 0.14.31 UI drives its right-hand browser pane through
//!   `browser_page` -> `browser_pane_tab` -> `browser_pane_tabs` ->
//!   `browser_mirror_{start,input,stop}`.
//! - OpenLumind does not ship a background Chrome video-mirroring process, and
//!   an `<iframe>` fails on any site setting `X-Frame-Options` / `CSP frame-ancestors`.
//! - By backing the pane with a real child `WKWebView` attached to the `"main"`
//!   window (synchronized to `.lp__mirror` logical bounds), clicking any link in
//!   conversation opens the live page directly inside the IDE, while `Cmd+Click`
//!   or the toolbar's `[↗]` button opens the URL in the user's system browser.

use serde_json::{json, Value};
use std::net::IpAddr;
use std::sync::{LazyLock, Mutex};
use tauri::{
    webview::{PageLoadEvent, WebviewBuilder},
    AppHandle, LogicalPosition, LogicalSize, Manager, Url, WebviewUrl,
};

pub const CHILD_WEBVIEW_LABEL: &str = "ol-browser-pane";

#[derive(Debug, Clone, PartialEq)]
pub struct EmbeddedTab {
    pub id: String,
    pub url: String,
    pub title: String,
    pub history: Vec<String>,
    pub history_idx: usize,
    pub loading: bool,
}

impl EmbeddedTab {
    fn blank(id: String) -> Self {
        Self {
            id,
            url: String::new(),
            title: "新标签页".to_string(),
            history: Vec::new(),
            history_idx: 0,
            loading: false,
        }
    }

    fn with_url(id: String, url: String) -> Self {
        let title = derive_title(&url);
        Self {
            id,
            url: url.clone(),
            title,
            history: vec![url],
            history_idx: 0,
            loading: true,
        }
    }

    fn can_back(&self) -> bool {
        self.history_idx > 0
    }

    fn can_forward(&self) -> bool {
        !self.history.is_empty() && self.history_idx + 1 < self.history.len()
    }
}

#[derive(Debug, Clone, Copy, Default, PartialEq)]
pub struct EmbeddedBounds {
    pub x: f64,
    pub y: f64,
    pub width: f64,
    pub height: f64,
    pub visible: bool,
}

impl EmbeddedBounds {
    pub fn sanitized(x: f64, y: f64, width: f64, height: f64, visible: bool) -> Self {
        let finite = x.is_finite() && y.is_finite() && width.is_finite() && height.is_finite();
        if !finite || !visible || width < 20.0 || height < 20.0 || x < -4.0 || y < -4.0 {
            return Self {
                x: 0.0,
                y: 0.0,
                width: 0.0,
                height: 0.0,
                visible: false,
            };
        }
        Self {
            x: x.max(0.0),
            y: y.max(0.0),
            width,
            height,
            visible: true,
        }
    }
}

#[derive(Debug, Clone, PartialEq)]
pub enum WebviewAction {
    None,
    Navigate(String),
    Reload,
    Hide,
}

#[derive(Debug, Default)]
pub struct BrowserPaneStore {
    next_id: u64,
    tabs: Vec<EmbeddedTab>,
    current: String,
    bounds: EmbeddedBounds,
    loaded_url: String,
    mirror_active: bool,
}

impl BrowserPaneStore {
    fn alloc_id(&mut self) -> String {
        self.next_id += 1;
        format!("ol-tab-{}", self.next_id)
    }

    pub fn active_tab(&self) -> Option<&EmbeddedTab> {
        self.tabs.iter().find(|t| t.id == self.current)
    }

    fn active_tab_mut(&mut self) -> Option<&mut EmbeddedTab> {
        let cur = self.current.clone();
        self.tabs.iter_mut().find(|t| t.id == cur)
    }

    pub fn active_url(&self) -> Option<&str> {
        self.active_tab()
            .map(|t| t.url.as_str())
            .filter(|u| !u.is_empty())
    }

    pub fn active_title(&self) -> String {
        self.active_tab()
            .map(|t| t.title.clone())
            .unwrap_or_default()
    }

    pub fn current_id(&self) -> String {
        self.current.clone()
    }

    pub fn is_open(&self) -> bool {
        !self.tabs.is_empty()
    }

    pub fn bounds(&self) -> EmbeddedBounds {
        self.bounds
    }

    pub fn set_bounds(&mut self, bounds: EmbeddedBounds) {
        self.bounds = bounds;
    }

    pub fn set_mirror_active(&mut self, active: bool) {
        self.mirror_active = active;
        if !active {
            self.bounds.visible = false;
        }
    }

    pub fn set_loaded_url(&mut self, url: String) {
        self.loaded_url = url;
    }

    pub fn loaded_url(&self) -> &str {
        &self.loaded_url
    }

    pub fn should_show_webview(&self) -> bool {
        self.bounds.visible && self.active_url().is_some()
    }

    /// Snapshot matching the exact JSON shape expected by the 0.14.31 `amt()` controller.
    pub fn snapshot(&self) -> Value {
        if self.tabs.is_empty() {
            return json!({
                "open": false,
                "tabs": [],
                "current": "",
                "back": false,
                "forward": false,
                "loading": false,
            });
        }
        let active = self.active_tab();
        let tabs: Vec<Value> = self
            .tabs
            .iter()
            .map(|t| {
                json!({
                    "id": t.id,
                    "title": t.title,
                    "url": t.url,
                })
            })
            .collect();
        json!({
            "open": true,
            "tabs": tabs,
            "current": self.current,
            "back": active.map(|t| t.can_back()).unwrap_or(false),
            "forward": active.map(|t| t.can_forward()).unwrap_or(false),
            "loading": active.map(|t| t.loading).unwrap_or(false),
        })
    }

    /// Record a real navigation initiated inside the child webview (e.g. clicking a link on the page).
    pub fn on_webview_navigated(&mut self, url: &str) {
        let Some(tab) = self.active_tab_mut() else {
            return;
        };
        if tab.url == url {
            return;
        }
        if !tab.history.is_empty() && tab.history_idx + 1 < tab.history.len() {
            tab.history.truncate(tab.history_idx + 1);
        }
        tab.history.push(url.to_string());
        tab.history_idx = tab.history.len().saturating_sub(1);
        tab.url = url.to_string();
        tab.title = derive_title(url);
        self.loaded_url = url.to_string();
    }

    pub fn set_loading(&mut self, loading: bool, final_url: Option<&str>) {
        if let Some(u) = final_url {
            if !u.is_empty() && validate_embedded_url_sync(u).is_ok() {
                self.on_webview_navigated(u);
            }
        }
        if let Some(tab) = self.active_tab_mut() {
            tab.loading = loading;
        }
    }

    /// Apply a tab operation (`navigate`, `new`, `select`, `close`, `back`, `forward`,
    /// `reload`, `stop`, `clear`, `open`) and return the side-effect action for the child webview.
    pub fn apply_op(
        &mut self,
        op: &str,
        target: Option<&str>,
        validated_url: Option<String>,
    ) -> Result<WebviewAction, String> {
        match op {
            "navigate" | "open" => {
                let Some(url) = validated_url else {
                    if self.tabs.is_empty() {
                        let id = self.alloc_id();
                        self.tabs.push(EmbeddedTab::blank(id.clone()));
                        self.current = id;
                    }
                    return Ok(WebviewAction::Hide);
                };
                if let Some(tab) = self.active_tab_mut() {
                    if tab.url != url {
                        if !tab.history.is_empty() && tab.history_idx + 1 < tab.history.len() {
                            tab.history.truncate(tab.history_idx + 1);
                        }
                        tab.history.push(url.clone());
                        tab.history_idx = tab.history.len().saturating_sub(1);
                    }
                    tab.url = url.clone();
                    tab.title = derive_title(&url);
                    tab.loading = true;
                } else {
                    let id = self.alloc_id();
                    self.tabs.push(EmbeddedTab::with_url(id.clone(), url.clone()));
                    self.current = id;
                }
                Ok(WebviewAction::Navigate(url))
            }
            "new" => {
                let id = self.alloc_id();
                if let Some(url) = validated_url {
                    self.tabs.push(EmbeddedTab::with_url(id.clone(), url.clone()));
                    self.current = id;
                    Ok(WebviewAction::Navigate(url))
                } else {
                    self.tabs.push(EmbeddedTab::blank(id.clone()));
                    self.current = id;
                    Ok(WebviewAction::Hide)
                }
            }
            "select" => {
                let Some(tid) = target else {
                    return Ok(WebviewAction::None);
                };
                if self.tabs.iter().any(|t| t.id == tid) {
                    self.current = tid.to_string();
                    return match self.active_url().map(str::to_string) {
                        Some(u) => Ok(WebviewAction::Navigate(u)),
                        None => Ok(WebviewAction::Hide),
                    };
                }
                Ok(WebviewAction::None)
            }
            "close" => {
                let tid = target
                    .map(str::to_string)
                    .unwrap_or_else(|| self.current.clone());
                if let Some(idx) = self.tabs.iter().position(|t| t.id == tid) {
                    self.tabs.remove(idx);
                    if self.current == tid {
                        if self.tabs.is_empty() {
                            self.current.clear();
                            return Ok(WebviewAction::Hide);
                        }
                        let next_idx = idx.min(self.tabs.len() - 1);
                        self.current = self.tabs[next_idx].id.clone();
                        return match self.active_url().map(str::to_string) {
                            Some(u) => Ok(WebviewAction::Navigate(u)),
                            None => Ok(WebviewAction::Hide),
                        };
                    }
                }
                if self.tabs.is_empty() {
                    Ok(WebviewAction::Hide)
                } else {
                    Ok(WebviewAction::None)
                }
            }
            "back" => {
                if let Some(tab) = self.active_tab_mut() {
                    if tab.can_back() {
                        tab.history_idx -= 1;
                        let url = tab.history[tab.history_idx].clone();
                        tab.url = url.clone();
                        tab.title = derive_title(&url);
                        tab.loading = true;
                        return Ok(WebviewAction::Navigate(url));
                    }
                }
                Ok(WebviewAction::None)
            }
            "forward" => {
                if let Some(tab) = self.active_tab_mut() {
                    if tab.can_forward() {
                        tab.history_idx += 1;
                        let url = tab.history[tab.history_idx].clone();
                        tab.url = url.clone();
                        tab.title = derive_title(&url);
                        tab.loading = true;
                        return Ok(WebviewAction::Navigate(url));
                    }
                }
                Ok(WebviewAction::None)
            }
            "reload" => {
                if let Some(tab) = self.active_tab_mut() {
                    if !tab.url.is_empty() {
                        tab.loading = true;
                        return Ok(WebviewAction::Reload);
                    }
                }
                Ok(WebviewAction::None)
            }
            "stop" => {
                if let Some(tab) = self.active_tab_mut() {
                    tab.loading = false;
                }
                Ok(WebviewAction::None)
            }
            "clear" => {
                self.tabs.clear();
                self.current.clear();
                self.loaded_url.clear();
                Ok(WebviewAction::Hide)
            }
            _ => Ok(WebviewAction::None),
        }
    }
}

static STORE: LazyLock<Mutex<BrowserPaneStore>> =
    LazyLock::new(|| Mutex::new(BrowserPaneStore::default()));

/// Derive a clean human-readable tab title from a URL before the page finishes loading.
pub fn derive_title(raw: &str) -> String {
    match Url::parse(raw) {
        Ok(u) => {
            let host = u.host_str().unwrap_or(raw);
            let path = u.path().trim_matches('/');
            if path.is_empty() {
                host.to_string()
            } else {
                let first = path.split('/').next().unwrap_or("");
                if first.is_empty() {
                    host.to_string()
                } else {
                    format!("{host}/{first}")
                }
            }
        }
        Err(_) => raw.to_string(),
    }
}

/// Normalize user-typed input from the address bar while strictly rejecting non-http(s) schemes.
pub fn normalize_user_url(raw: &str) -> Result<String, String> {
    let trimmed = raw.trim();
    if trimmed.is_empty() {
        return Err("URL 不能为空".into());
    }
    // Reject any explicit non-http(s) scheme up front (file:, javascript:, data:, tauri:, etc.)
    if let Some(colon) = trimmed.find(':') {
        let prefix = &trimmed[..colon];
        let looks_like_scheme = !prefix.is_empty()
            && prefix
                .chars()
                .all(|c| c.is_ascii_alphanumeric() || matches!(c, '+' | '-' | '.'));
        // Distinguish `localhost:3000` / `127.0.0.1:8080` from `javascript:...`
        let is_host_port = trimmed[colon + 1..]
            .chars()
            .next()
            .is_some_and(|c| c.is_ascii_digit());
        if looks_like_scheme && !is_host_port {
            let lower = prefix.to_ascii_lowercase();
            if lower != "http" && lower != "https" {
                return Err(format!("内置浏览器仅支持 http/https 协议，已拒绝 {lower}:"));
            }
            return Ok(trimmed.to_string());
        }
    }
    // Bare host or host:port entered into address bar
    let lower = trimmed.to_ascii_lowercase();
    if lower.starts_with("localhost")
        || lower.starts_with("127.0.0.1")
        || lower.starts_with("[::1]")
        || lower.starts_with("0.0.0.0")
    {
        Ok(format!("http://{trimmed}"))
    } else {
        Ok(format!("https://{trimmed}"))
    }
}

/// Synchronous URL validation (used inside `WebviewBuilder::on_navigation` and unit tests).
/// Enforces http(s) scheme and blocks cloud metadata / RFC1918 LAN / CGNAT / ULA / IPv4-mapped IPv6,
/// while allowing public hosts and loopback (`AllowLoopback`).
pub fn validate_embedded_url_sync(raw: &str) -> Result<Url, String> {
    let normalized = normalize_user_url(raw)?;
    let parsed = Url::parse(&normalized).map_err(|e| format!("无效 URL: {e}"))?;
    match parsed.scheme() {
        "http" | "https" => {}
        other => return Err(format!("内置浏览器仅支持 http/https，拒绝协议 {other}")),
    }
    let Some(host) = parsed.host_str() else {
        return Err("URL 缺少主机名".into());
    };
    let bare = host.trim_start_matches('[').trim_end_matches(']');
    if let Ok(ip) = bare.parse::<IpAddr>() {
        if crate::net_guard::ip_blocked(ip, crate::net_guard::EgressPolicy::AllowLoopback) {
            return Err(format!("内置浏览器拒绝访问受保护地址: {ip}"));
        }
    }
    // Block well-known cloud metadata hostnames even before DNS
    let lower_host = bare.to_ascii_lowercase();
    if matches!(
        lower_host.as_str(),
        "metadata.google.internal" | "metadata.goog" | "instance-data"
    ) {
        return Err(format!("内置浏览器拒绝访问云元数据主机: {lower_host}"));
    }
    Ok(parsed)
}

#[cfg(test)]
fn validate_embedded_host_with_resolver<F>(raw: &str, resolve: F) -> Result<Url, String>
where
    F: FnOnce(&str, u16) -> Result<Vec<std::net::SocketAddr>, String>,
{
    let parsed = validate_embedded_url_sync(raw)?;
    let host = parsed.host_str().unwrap_or("");
    let bare = host.trim_start_matches('[').trim_end_matches(']');
    if bare.parse::<IpAddr>().is_ok() || bare.eq_ignore_ascii_case("localhost") {
        return Ok(parsed);
    }
    crate::net_guard::validate_with_resolver(
        parsed.as_str(),
        crate::net_guard::EgressPolicy::AllowLoopback,
        resolve,
    )
    .map(|_| parsed)
}

/// Full async validation including DNS resolution against `net_guard::EgressPolicy::AllowLoopback`.
/// Fails closed: any scheme violation, blocked IP, or DNS failure refuses navigation.
pub async fn validate_embedded_url(raw: &str) -> Result<Url, String> {
    let parsed = validate_embedded_url_sync(raw)?;
    // If host is an IP literal or localhost, sync validation already verified it.
    let host = parsed.host_str().unwrap_or("");
    let bare = host.trim_start_matches('[').trim_end_matches(']');
    if bare.parse::<IpAddr>().is_ok() || bare.eq_ignore_ascii_case("localhost") {
        return Ok(parsed);
    }
    // Resolve via unified net_guard to catch hostnames pointing to 169.254/16 or private LAN.
    crate::net_guard::resolve_and_validate(
        parsed.as_str(),
        crate::net_guard::EgressPolicy::AllowLoopback,
    )
    .await
    .map(|_| parsed)
}

fn validate_embedded_navigation(raw: &str) -> Result<Url, String> {
    let parsed = validate_embedded_url_sync(raw)?;
    let host = parsed.host_str().unwrap_or("");
    let bare = host.trim_start_matches('[').trim_end_matches(']');
    if bare.parse::<IpAddr>().is_ok() || bare.eq_ignore_ascii_case("localhost") {
        return Ok(parsed);
    }
    crate::net_guard::validate_blocking_timeout(
        parsed.as_str(),
        crate::net_guard::EgressPolicy::AllowLoopback,
        std::time::Duration::from_millis(1500),
    )
    .map(|_| parsed)
}

fn apply_webview_state(app: &AppHandle, action: WebviewAction) -> Result<(), String> {
    let (bounds, active_url, loaded_url) = {
        let store = STORE.lock().map_err(|_| "embedded browser lock poisoned")?;
        (
            store.bounds(),
            store.active_url().map(str::to_string),
            store.loaded_url().to_string(),
        )
    };

    if matches!(action, WebviewAction::Hide) || !bounds.visible || active_url.is_none() {
        if let Some(wv) = app.get_webview(CHILD_WEBVIEW_LABEL) {
            let _ = wv.hide();
        }
        return Ok(());
    }

    let target_url_str = match &action {
        WebviewAction::Navigate(u) => u.clone(),
        _ => active_url.unwrap_or_default(),
    };
    if target_url_str.is_empty() {
        if let Some(wv) = app.get_webview(CHILD_WEBVIEW_LABEL) {
            let _ = wv.hide();
        }
        return Ok(());
    }
    let parsed = validate_embedded_url_sync(&target_url_str)?;

    if let Some(wv) = app.get_webview(CHILD_WEBVIEW_LABEL) {
        let _ = wv.set_position(LogicalPosition::new(bounds.x, bounds.y));
        let _ = wv.set_size(LogicalSize::new(bounds.width, bounds.height));
        match action {
            WebviewAction::Reload => {
                let _ = wv.reload();
            }
            WebviewAction::Navigate(_) => {
                let _ = wv.navigate(parsed.clone());
                if let Ok(mut store) = STORE.lock() {
                    store.set_loaded_url(parsed.to_string());
                }
            }
            _ => {
                if loaded_url != parsed.as_str() {
                    let _ = wv.navigate(parsed.clone());
                    if let Ok(mut store) = STORE.lock() {
                        store.set_loaded_url(parsed.to_string());
                    }
                }
            }
        }
        let _ = wv.show();
        return Ok(());
    }

    // Create child webview attached to main window
    let Some(main_win) = app.get_window("main") else {
        return Err("未找到主窗口 main，无法挂载内置浏览器".into());
    };

    let builder = WebviewBuilder::new(CHILD_WEBVIEW_LABEL, WebviewUrl::External(parsed.clone()))
        .on_navigation(|nav_url| {
            let ok = validate_embedded_navigation(nav_url.as_str()).is_ok();
            if ok {
                if let Ok(mut store) = STORE.lock() {
                    store.on_webview_navigated(nav_url.as_str());
                }
            }
            ok
        })
        .on_page_load(|_wv, payload| {
            let url_str = payload.url().as_str();
            if let Ok(mut store) = STORE.lock() {
                match payload.event() {
                    PageLoadEvent::Started => store.set_loading(true, Some(url_str)),
                    PageLoadEvent::Finished => store.set_loading(false, Some(url_str)),
                }
            }
        });

    main_win
        .add_child(
            builder,
            LogicalPosition::new(bounds.x, bounds.y),
            LogicalSize::new(bounds.width, bounds.height),
        )
        .map_err(|e| format!("创建内置浏览器子视图失败: {e}"))?;

    if let Ok(mut store) = STORE.lock() {
        store.set_loaded_url(parsed.to_string());
    }
    Ok(())
}

/// Handle `browser_pane_tab` command from the frontend.
pub async fn handle_tab_op(
    app: &AppHandle,
    op: &str,
    on: Option<bool>,
    target: Option<String>,
    url: Option<String>,
) -> Result<Value, String> {
    let validated_url = match url.as_deref().map(str::trim).filter(|s| !s.is_empty()) {
        Some(raw) if matches!(op, "navigate" | "new" | "open") => {
            Some(validate_embedded_url(raw).await?.to_string())
        }
        _ => None,
    };

    let (action, snap) = {
        let mut store = STORE.lock().map_err(|_| "embedded browser lock poisoned")?;
        let action = store.apply_op(op, target.as_deref(), validated_url)?;
        (action, store.snapshot())
    };

    apply_webview_state(app, action)?;
    Ok(json!({
        "ok": true,
        "local": true,
        "embedded": true,
        "op": op,
        "on": on.unwrap_or(true),
        "target": target,
        "url": url,
        "state": snap,
    }))
}

/// Return current embedded pane tabs snapshot for `browser_pane_tabs`.
pub fn tabs_snapshot() -> Value {
    STORE
        .lock()
        .map(|s| s.snapshot())
        .unwrap_or_else(|_| json!({ "open": false, "tabs": [] }))
}

/// Called by `browser_mirror_start` so the 0.14.31 UI mounts `.lp__mirror` cleanly.
pub fn on_mirror_start(app: &AppHandle, token: u64) -> Result<Value, String> {
    let (target, url, title) = {
        let mut store = STORE.lock().map_err(|_| "embedded browser lock poisoned")?;
        store.set_mirror_active(true);
        (
            store.current_id(),
            store.active_url().unwrap_or("").to_string(),
            store.active_title(),
        )
    };
    let _ = apply_webview_state(app, WebviewAction::None);
    Ok(json!({
        "token": token,
        "target": if target.is_empty() { "default" } else { target.as_str() },
        "url": url,
        "title": title,
        "windowed": false,
        "active": true,
        "mode": "embedded_webview",
    }))
}

/// Called by `browser_mirror_stop` when the browser pane closes or becomes blank.
pub fn on_mirror_stop(app: &AppHandle) {
    if let Ok(mut store) = STORE.lock() {
        store.set_mirror_active(false);
    }
    let _ = apply_webview_state(app, WebviewAction::Hide);
}

/// Handle toolbar navigation input (`back`, `forward`, `reload`, `stop`) routed via `browser_mirror_input`.
pub fn on_mirror_nav(app: &AppHandle, action_name: &str) -> Result<bool, String> {
    let action = {
        let mut store = STORE.lock().map_err(|_| "embedded browser lock poisoned")?;
        store.apply_op(action_name, None, None)?
    };
    apply_webview_state(app, action)?;
    Ok(true)
}

/// Synchronize the child `WKWebView` geometry & visibility with the frontend `.lp__mirror` stage.
#[tauri::command]
pub fn embedded_browser_sync_bounds(
    app: AppHandle,
    x: f64,
    y: f64,
    width: f64,
    height: f64,
    visible: bool,
) -> Result<Value, String> {
    let sanitized = EmbeddedBounds::sanitized(x, y, width, height, visible);
    let should_show = {
        let mut store = STORE.lock().map_err(|_| "embedded browser lock poisoned")?;
        store.set_bounds(sanitized);
        store.should_show_webview()
    };
    let action = if should_show {
        WebviewAction::None
    } else {
        WebviewAction::Hide
    };
    apply_webview_state(&app, action)?;
    Ok(json!({
        "ok": true,
        "visible": should_show,
        "x": sanitized.x,
        "y": sanitized.y,
        "width": sanitized.width,
        "height": sanitized.height,
    }))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn url_validation_allows_public_and_loopback_and_blocks_ssrf_and_bad_schemes() {
        for ok in [
            "https://theaireceipts.com/leaderboard/",
            "http://127.0.0.1:5173/app",
            "http://localhost:3000",
            "http://[::1]:8080/test",
            "localhost:5173",
            "theaireceipts.com/leaderboard",
        ] {
            let parsed = validate_embedded_url_sync(ok);
            assert!(parsed.is_ok(), "expected {ok} to be allowed, got {parsed:?}");
        }

        for bad in [
            "",
            "file:///etc/passwd",
            "javascript:alert(1)",
            "data:text/html,<script>alert(1)</script>",
            "tauri://localhost/index.html",
            "gopher://127.0.0.1:6379/_INFO",
            "ftp://example.com/file",
            "http://169.254.169.254/latest/meta-data/",
            "http://[::ffff:169.254.169.254]/latest/meta-data/",
            "http://[fd00:ec2::254]/latest/meta-data/",
            "http://[fe80::1]/",
            "http://10.0.0.1/admin",
            "http://172.16.0.1/",
            "http://192.168.1.1/",
            "http://metadata.google.internal/computeMetadata/v1/",
        ] {
            let res = validate_embedded_url_sync(bad);
            assert!(res.is_err(), "expected {bad} to be blocked, got {res:?}");
        }
    }

    #[test]
    fn tab_store_lifecycle_supports_multi_tab_history_and_close() {
        let mut store = BrowserPaneStore::default();
        assert!(!store.is_open());
        assert_eq!(store.snapshot()["open"], false);

        // 1. Navigate from empty creates first tab
        let act = store
            .apply_op(
                "navigate",
                None,
                Some("https://theaireceipts.com/leaderboard/".into()),
            )
            .unwrap();
        assert_eq!(
            act,
            WebviewAction::Navigate("https://theaireceipts.com/leaderboard/".into())
        );
        let s1 = store.snapshot();
        assert_eq!(s1["open"], true);
        assert_eq!(s1["tabs"].as_array().unwrap().len(), 1);
        assert_eq!(s1["back"], false);
        let tab1 = s1["current"].as_str().unwrap().to_string();

        // 2. Navigate in-tab builds history and enables back
        store
            .apply_op("navigate", None, Some("https://example.org/docs".into()))
            .unwrap();
        let s2 = store.snapshot();
        assert_eq!(s2["back"], true);
        assert_eq!(s2["forward"], false);

        // 3. Back / forward navigate accurately
        let back_act = store.apply_op("back", None, None).unwrap();
        assert_eq!(
            back_act,
            WebviewAction::Navigate("https://theaireceipts.com/leaderboard/".into())
        );
        assert_eq!(store.snapshot()["forward"], true);
        let fwd_act = store.apply_op("forward", None, None).unwrap();
        assert_eq!(fwd_act, WebviewAction::Navigate("https://example.org/docs".into()));

        // 4. Open second tab via `new`
        let new_act = store
            .apply_op("new", None, Some("http://127.0.0.1:5173/".into()))
            .unwrap();
        assert_eq!(new_act, WebviewAction::Navigate("http://127.0.0.1:5173/".into()));
        assert_eq!(store.snapshot()["tabs"].as_array().unwrap().len(), 2);
        let tab2 = store.current_id();
        assert_ne!(tab1, tab2);

        // 5. In-webview navigation syncs active tab URL & history
        store.on_webview_navigated("http://127.0.0.1:5173/dashboard");
        assert_eq!(store.active_url(), Some("http://127.0.0.1:5173/dashboard"));
        assert_eq!(store.snapshot()["back"], true);

        // 6. Select tab1 switches active URL
        let sel_act = store.apply_op("select", Some(&tab1), None).unwrap();
        assert_eq!(sel_act, WebviewAction::Navigate("https://example.org/docs".into()));

        // 7. Closing tab1 falls back to tab2; closing tab2 closes pane & hides webview
        let close1 = store.apply_op("close", Some(&tab1), None).unwrap();
        assert_eq!(
            close1,
            WebviewAction::Navigate("http://127.0.0.1:5173/dashboard".into())
        );
        let close2 = store.apply_op("close", Some(&tab2), None).unwrap();
        assert_eq!(close2, WebviewAction::Hide);
        assert_eq!(store.snapshot()["open"], false);
    }

    #[test]
    fn bounds_sanitization_rejects_degenerate_and_hidden_rects() {
        assert!(!EmbeddedBounds::sanitized(f64::NAN, 0.0, 500.0, 500.0, true).visible);
        assert!(!EmbeddedBounds::sanitized(100.0, 40.0, 10.0, 400.0, true).visible);
        assert!(!EmbeddedBounds::sanitized(100.0, 40.0, 500.0, 400.0, false).visible);
        let ok = EmbeddedBounds::sanitized(620.0, 72.0, 580.0, 760.0, true);
        assert!(ok.visible);
        assert_eq!(ok.x, 620.0);
        assert_eq!(ok.width, 580.0);
    }

    #[tokio::test]
    async fn validation_fails_closed_on_dns_error_and_private_or_metadata_ips() {
        use std::net::{Ipv4Addr, SocketAddr};

        // 1. DNS failure must fail closed rather than falling back to Ok(parsed).
        let dns_err = validate_embedded_host_with_resolver(
            "http://offline-fail.example/probe",
            |_, _| Err("DNS 解析失败: offline".to_string()),
        );
        assert!(
            dns_err.is_err(),
            "validate_embedded_host_with_resolver must fail closed on DNS error, got {dns_err:?}"
        );

        // 2. Hostnames resolving to RFC1918 / link-local / cloud metadata must be rejected.
        for blocked_ip in [
            IpAddr::V4(Ipv4Addr::new(192, 168, 1, 10)),
            IpAddr::V4(Ipv4Addr::new(10, 0, 0, 5)),
            IpAddr::V4(Ipv4Addr::new(169, 254, 169, 254)),
            "fd00:ec2::254".parse().unwrap(),
        ] {
            let res = validate_embedded_host_with_resolver(
                "http://rebind-target.example/",
                |_, port| Ok(vec![SocketAddr::new(blocked_ip, port)]),
            );
            assert!(
                res.is_err(),
                "must reject domain resolving to blocked IP {blocked_ip}, got {res:?}"
            );
        }

        // 3. Public IP resolution succeeds.
        let public_ok = validate_embedded_host_with_resolver(
            "https://example.org/docs",
            |_, port| Ok(vec![SocketAddr::new(IpAddr::V4(Ipv4Addr::new(93, 184, 216, 34)), port)]),
        );
        assert!(public_ok.is_ok(), "public IP resolution should succeed: {public_ok:?}");

        // 4. Direct navigation guard rejects private IP literals, metadata hosts, and bad schemes.
        for blocked in [
            "http://192.168.1.10/admin",
            "http://169.254.169.254/latest/meta-data/",
            "http://metadata.google.internal/",
            "file:///etc/passwd",
        ] {
            assert!(
                validate_embedded_navigation(blocked).is_err(),
                "validate_embedded_navigation must reject {blocked}"
            );
        }

        // 5. Loopback remains allowed for local dev servers.
        assert!(validate_embedded_navigation("http://127.0.0.1:5173/").is_ok());
        assert!(validate_embedded_url("http://localhost:3000/").await.is_ok());
    }
}
