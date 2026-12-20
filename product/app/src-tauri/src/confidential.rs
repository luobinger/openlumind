//! Confidential / Lockdown runtime state, gateway routing, deep-link queue,
//! macOS Privacy Settings opener, installed app inventory, and AppleScript runner.

use once_cell::sync::Lazy;
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use std::collections::VecDeque;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::Mutex;
use tauri::Manager;

static CONFIDENTIAL_MODE: AtomicBool = AtomicBool::new(false);
static COMPANY_HOSTS: Lazy<Mutex<Vec<String>>> = Lazy::new(|| Mutex::new(Vec::new()));
static DEEP_LINK_QUEUE: Lazy<Mutex<VecDeque<DeepLinkItem>>> =
    Lazy::new(|| Mutex::new(VecDeque::new()));

#[derive(Serialize, Deserialize, Clone, Debug)]
pub struct DeepLinkItem {
    pub action: String,
    pub params: Value,
    pub raw: String,
}

pub fn is_confidential_mode() -> bool {
    CONFIDENTIAL_MODE.load(Ordering::Relaxed)
}

pub(crate) fn require_public_file(path: &std::path::Path) -> Result<(), String> {
    let resolved = crate::files::resolve_path_with_dangling_symlinks(path, 0)?;
    let home = std::env::var("HOME")
        .or_else(|_| std::env::var("USERPROFILE"))
        .ok()
        .filter(|s| !s.trim().is_empty())
        .map(std::path::PathBuf::from)
        .map(|h| std::fs::canonicalize(&h).unwrap_or(h));
    for candidate in [path, resolved.as_path()] {
        if let Some(ref h) = home {
            if let Ok(rel) = candidate.strip_prefix(h) {
                if let Some(std::path::Component::Normal(first)) = rel.components().next() {
                    if first.to_string_lossy().starts_with('.') {
                        return Err("protected confidential file cannot be previewed or captured".into());
                    }
                }
            }
        }
        if candidate.components().any(|part| {
            let name = part.as_os_str().to_string_lossy().to_ascii_lowercase();
            name == ".env" || name.starts_with(".env.")
                || matches!(name.as_str(), ".ssh" | ".aws" | ".gnupg" | ".lumind" | ".openlumind" | "id_rsa" | "id_ed25519")
                || name.ends_with(".pem") || name.ends_with(".key")
        }) {
            return Err("protected confidential file cannot be previewed or captured".into());
        }
    }
    Ok(())
}

#[allow(dead_code)]
pub fn company_hosts() -> Vec<String> {
    COMPANY_HOSTS
        .lock()
        .map(|g| g.clone())
        .unwrap_or_default()
}

/// Enqueue a parsed deep-link URL (e.g. `openlumind://auth?code=...&state=...`).
pub fn enqueue_deep_link(raw: &str) {
    let Ok(parsed) = url::Url::parse(raw) else {
        return;
    };
    let action = parsed
        .host_str()
        .map(str::to_string)
        .filter(|s| !s.is_empty())
        .unwrap_or_else(|| parsed.path().trim_start_matches('/').to_string());
    let mut map = serde_json::Map::new();
    for (k, v) in parsed.query_pairs() {
        map.insert(k.into_owned(), Value::String(v.into_owned()));
    }
    if let Ok(mut q) = DEEP_LINK_QUEUE.lock() {
        if q.len() >= 32 {
            q.pop_front();
        }
        q.push_back(DeepLinkItem {
            action,
            params: Value::Object(map),
            raw: raw.to_string(),
        });
    }
}

/// Toggle confidential/lockdown mode in the Rust backend.
#[tauri::command]
pub fn confidential_set_mode(enabled: bool) -> bool {
    CONFIDENTIAL_MODE.store(enabled, Ordering::Relaxed);
    enabled
}

/// Configure allowed enterprise/company hosts for confidential mode.
#[tauri::command]
pub fn confidential_set_company_hosts(hosts: Vec<String>) -> usize {
    let cleaned: Vec<String> = hosts
        .into_iter()
        .map(|h| h.trim().to_ascii_lowercase())
        .filter(|h| !h.is_empty())
        .collect();
    let len = cleaned.len();
    if let Ok(mut g) = COMPANY_HOSTS.lock() {
        *g = cleaned;
    }
    len
}

/// Verify confidential/local gateway connectivity and configuration.
#[tauri::command]
pub async fn confidential_verify(
    model: Option<String>,
    bearer: Option<String>,
    gateway: Option<String>,
) -> Result<Value, String> {
    let target = gateway
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .unwrap_or(&crate::runtime_profile::base())
        .trim_end_matches('/')
        .to_string();

    let health_url = format!("{target}/health");
    let client = reqwest::Client::builder()
        .timeout(std::time::Duration::from_secs(6))
        .build()
        .map_err(|e| e.to_string())?;
    let mut req = client.get(&health_url);
    if let Some(tok) = bearer.as_deref().map(str::trim).filter(|s| !s.is_empty()) {
        req = req.bearer_auth(tok);
    }
    match req.send().await {
        Ok(resp) => {
            let status = resp.status().as_u16();
            let ok = resp.status().is_success();
            let body = resp.text().await.unwrap_or_default();
            Ok(json!({
                "ok": ok,
                "status": status,
                "gateway": target,
                "model": model.unwrap_or_default(),
                "confidential": is_confidential_mode(),
                "detail": body.chars().take(400).collect::<String>(),
            }))
        }
        Err(e) => Ok(json!({
            "ok": false,
            "status": 0,
            "gateway": target,
            "model": model.unwrap_or_default(),
            "confidential": is_confidential_mode(),
            "error": e.to_string(),
        })),
    }
}

/// Report the active gateway route to the frontend status bar.
#[tauri::command(async)]
pub fn gateway_route() -> Value {
    let local_up = std::net::TcpStream::connect_timeout(
        &std::net::SocketAddr::from(([127, 0, 0, 1], crate::runtime_profile::port())),
        std::time::Duration::from_millis(80),
    )
    .is_ok();
    json!({
        "route": if local_up { "local" } else { "offline" },
        "host": "127.0.0.1",
        "port": crate::runtime_profile::port(),
        "url": crate::runtime_profile::base(),
        "direct": true,
        "confidential": is_confidential_mode(),
    })
}

/// Bring the main desktop window to the foreground after a deep link handoff.
#[tauri::command]
pub fn deep_link_focus(app: tauri::AppHandle) -> Result<(), String> {
    if let Some(win) = app.get_webview_window("main") {
        let _ = win.unminimize();
        let _ = win.show();
        let _ = win.set_focus();
    }
    Ok(())
}

/// Drain and return any queued deep-link payloads.
#[tauri::command]
pub fn deep_link_take() -> Vec<DeepLinkItem> {
    DEEP_LINK_QUEUE
        .lock()
        .map(|mut q| q.drain(..).collect())
        .unwrap_or_default()
}

/// Open a specific macOS System Settings -> Privacy & Security pane.
#[tauri::command(async)]
pub fn open_privacy_settings(pane: String) -> Result<(), String> {
    #[cfg(target_os = "macos")]
    {
        let anchor = match pane.trim().to_ascii_lowercase().as_str() {
            "accessibility" | "privacy_accessibility" => "Privacy_Accessibility",
            "screen" | "screen_recording" | "screenrecording" | "privacy_screencapture" => {
                "Privacy_ScreenCapture"
            }
            "automation" | "apple_events" | "privacy_automation" => "Privacy_Automation",
            "camera" | "privacy_camera" => "Privacy_Camera",
            "microphone" | "privacy_microphone" => "Privacy_Microphone",
            "location" | "privacy_locationservices" => "Privacy_LocationServices",
            "full_disk" | "fulldisk" | "privacy_allfiles" => "Privacy_AllFiles",
            "photos" | "privacy_photos" => "Privacy_Photos",
            "contacts" | "privacy_contacts" => "Privacy_Contacts",
            "calendars" | "privacy_calendars" => "Privacy_Calendars",
            "reminders" | "privacy_reminders" => "Privacy_Reminders",
            other if other.starts_with("privacy_") => pane.trim(),
            _ => "Privacy",
        };
        let url = format!("x-apple.systempreferences:com.apple.preference.security?{anchor}");
        let status = crate::process_util::command("open")
            .arg(&url)
            .status()
            .map_err(|e| format!("failed to open Privacy Settings: {e}"))?;
        if !status.success() {
            return Err("open System Settings failed".into());
        }
        Ok(())
    }
    #[cfg(not(target_os = "macos"))]
    {
        let _ = pane;
        Ok(())
    }
}

/// Return current process PID (used by the Teach/Record overlay to ignore self-clicks).
#[tauri::command]
pub fn teach_self_pid() -> u32 {
    std::process::id()
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct InstalledApp {
    pub name: String,
    pub path: String,
    pub bundle_id: Option<String>,
}

/// List installed desktop applications (macOS `.app` bundles).
#[tauri::command(async)]
pub fn system_installed_apps() -> Vec<InstalledApp> {
    let mut apps = Vec::new();
    #[cfg(target_os = "macos")]
    {
        let mut dirs = vec![
            std::path::PathBuf::from("/Applications"),
            std::path::PathBuf::from("/System/Applications"),
        ];
        if let Ok(home) = std::env::var("HOME") {
            dirs.push(std::path::PathBuf::from(home).join("Applications"));
        }
        let mut seen = std::collections::HashSet::new();
        for dir in dirs {
            let Ok(rd) = std::fs::read_dir(&dir) else {
                continue;
            };
            for entry in rd.flatten() {
                let p = entry.path();
                if p.extension().and_then(|e| e.to_str()) != Some("app") {
                    continue;
                }
                let name = p
                    .file_stem()
                    .map(|s| s.to_string_lossy().into_owned())
                    .unwrap_or_default();
                if name.is_empty() || !seen.insert(name.to_ascii_lowercase()) {
                    continue;
                }
                apps.push(InstalledApp {
                    name,
                    path: p.to_string_lossy().into_owned(),
                    bundle_id: None,
                });
            }
        }
        apps.sort_by(|a, b| a.name.to_ascii_lowercase().cmp(&b.name.to_ascii_lowercase()));
    }
    apps
}

/// Run an AppleScript snippet on macOS (used by desktop automation / app bridges).
#[tauri::command]
pub async fn system_run_applescript(
    app: Option<String>,
    script: String,
) -> Result<String, String> {
    if script.trim().is_empty() {
        return Err("empty AppleScript".into());
    }
    #[cfg(target_os = "macos")]
    {
        let wrapped = if let Some(target_app) = app
            .as_deref()
            .map(str::trim)
            .filter(|s| !s.is_empty() && !script.to_ascii_lowercase().contains("tell application"))
        {
            let escaped = target_app.replace('\\', "\\\\").replace('"', "\\\"");
            format!("tell application \"{escaped}\"\n{script}\nend tell")
        } else {
            script
        };
        tauri::async_runtime::spawn_blocking(move || {
            let out = crate::process_util::command("osascript")
                .args(["-e", &wrapped])
                .output()
                .map_err(|e| format!("failed to run osascript: {e}"))?;
            if out.status.success() {
                Ok(String::from_utf8_lossy(&out.stdout).trim().to_string())
            } else {
                let err = String::from_utf8_lossy(&out.stderr).trim().to_string();
                Err(if err.is_empty() {
                    "osascript failed".into()
                } else {
                    err
                })
            }
        })
        .await
        .map_err(|e| format!("osascript task error: {e}"))?
    }
    #[cfg(not(target_os = "macos"))]
    {
        let _ = app;
        Err("AppleScript is only supported on macOS".into())
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn confidential_mode_and_deep_link_queue_work() {
        confidential_set_mode(true);
        assert!(is_confidential_mode());
        confidential_set_mode(false);
        assert!(!is_confidential_mode());

        assert_eq!(confidential_set_company_hosts(vec![" Example.COM ".into(), "".into()]), 1);
        assert_eq!(company_hosts(), vec!["example.com"]);

        enqueue_deep_link("openlumind://auth?code=abc&state=xyz");
        let drained = deep_link_take();
        assert!(drained.iter().any(|d| d.action == "auth" && d.params["code"] == "abc"));
        assert!(deep_link_take().is_empty());
    }
}
