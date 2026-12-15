//! 浏览器请求改写（fetch/XHR 规则）与下载列表。
//! 拆出 browser_ext.rs 是为了让控制台/网络/模拟/脚本一组与路由/下载互不膨胀；
//! 路由规则依赖页面观察器里的 window.__MROUTE__，下载列表依赖 Page.setDownloadBehavior。

use std::collections::HashMap;
use std::sync::{LazyLock, Mutex};

use headless_chrome::protocol::cdp::Network::SetBlockedURLs;
use headless_chrome::protocol::cdp::Page::{AddScriptToEvaluateOnNewDocument, RemoveScriptToEvaluateOnNewDocument};
use serde::Serialize;
use serde_json::Value;

use super::{with_tab, BrowserState};

fn json_string(value: &Value) -> String {
    value.as_str().map(|s| s.to_string()).unwrap_or_else(|| value.to_string())
}

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
struct RouteRule {
    id: String,
    url: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    status: Option<u16>,
    #[serde(skip_serializing_if = "Option::is_none")]
    body: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    content_type: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    headers: Option<Value>,
    block: bool,
}

#[derive(Default)]
struct RouteState {
    rules: Vec<RouteRule>,
    script_id: Option<String>,
}

static ROUTE_STATES: LazyLock<Mutex<HashMap<u64, RouteState>>> =
    LazyLock::new(|| Mutex::new(HashMap::new()));

/// 请求改写：规则只改页面 fetch / XHR 中匹配到的请求（可返回合成响应或阻断），
/// hits 记录命中次数，一次都没命中说明 pattern 没对上。持久化靠重新注入 init script。
#[tauri::command]
pub async fn browser_route(
    url: Option<String>,
    status: Option<u16>,
    body: Option<String>,
    body_path: Option<String>,
    request_headers: Option<Value>,
    content_type: Option<String>,
    block: Option<bool>,
    clear: Option<bool>,
    on: Option<Value>,
) -> Result<BrowserState, String> {
    let clear = clear.unwrap_or(false);
    with_tab(on, move |tab, scope| {
        let handle = scope.handle;
        if clear {
            let old_script = {
                let mut states = ROUTE_STATES.lock().map_err(|_| "route state lock poisoned")?;
                states.remove(&handle).and_then(|state| state.script_id)
            };
            if let Some(identifier) = old_script {
                let _ = tab.call_method(RemoveScriptToEvaluateOnNewDocument { identifier });
            }
            let _ = tab.evaluate("window.__MROUTE__ = []; 'ok'", false);
            let _ = tab.call_method(SetBlockedURLs { urls: Vec::new() });
            return Ok(Some("已清空请求改写规则与资源阻断。".into()));
        }

        let url = url.as_deref().map(str::trim).filter(|u| !u.is_empty()).map(str::to_string);
        if url.is_none() {
            let raw = super::eval_string(tab, "JSON.stringify(window.__MROUTE__||[])")
                .unwrap_or_else(|| "[]".into());
            let live: Vec<Value> = serde_json::from_str(&raw).unwrap_or_default();
            let rules = {
                let states = ROUTE_STATES.lock().map_err(|_| "route state lock poisoned")?;
                states.get(&handle).map(|state| state.rules.clone()).unwrap_or_default()
            };
            if rules.is_empty() && live.is_empty() {
                return Ok(Some("没有请求改写规则。".into()));
            }
            let mut lines = Vec::new();
            for (index, rule) in rules.iter().enumerate() {
                let hits = live.get(index).and_then(|v| v.get("hits")).and_then(Value::as_u64).unwrap_or(0);
                let action = if rule.block {
                    "block".to_string()
                } else if let Some(status) = rule.status {
                    format!("status={status}")
                } else {
                    "fulfill".to_string()
                };
                lines.push(format!("#{} {} -> {} (hits={hits})", rule.id, rule.url, action));
            }
            return Ok(Some(format!("请求改写规则 {} 条：\n{}", rules.len(), lines.join("\n"))));
        }

        let url = url.unwrap_or_default();
        let body = if let Some(b) = body.clone() {
            Some(b)
        } else if let Some(path) = body_path.as_deref().map(str::trim).filter(|p| !p.is_empty()) {
            let meta = std::fs::metadata(path).map_err(|e| format!("读取 bodyPath 失败: {e}"))?;
            if meta.len() > 2 * 1024 * 1024 {
                return Err("bodyPath 超过 2 MB 上限".into());
            }
            Some(std::fs::read_to_string(path).map_err(|e| format!("读取 bodyPath 失败: {e}"))?)
        } else {
            None
        };
        let status = status.map(|s| s.clamp(200, 599));
        let block = block.unwrap_or(false);
        let (rules_json, blocked_urls) = {
            let mut states = ROUTE_STATES.lock().map_err(|_| "route state lock poisoned")?;
            let state = states.entry(handle).or_default();
            if state.rules.len() >= 50 {
                return Err("请求改写规则最多 50 条，先 clear 再添加".into());
            }
            let id = format!("r{}", state.rules.len() + 1);
            state.rules.push(RouteRule {
                id: id.clone(),
                url: url.clone(),
                status,
                body,
                content_type: content_type.clone(),
                headers: request_headers.clone(),
                block,
            });
            let blocked: Vec<String> = state
                .rules
                .iter()
                .filter(|r| r.block && r.url != "*")
                .map(|r| {
                    if r.url.contains('*') { r.url.clone() } else { format!("*{}*", r.url) }
                })
                .collect();
            (serde_json::to_string(&state.rules).map_err(|e| e.to_string())?, blocked)
        };
        let source = format!("window.__MROUTE__ = {rules_json};");
        let old_script = {
            let mut states = ROUTE_STATES.lock().map_err(|_| "route state lock poisoned")?;
            states.get_mut(&handle).and_then(|state| state.script_id.take())
        };
        if let Some(identifier) = old_script {
            let _ = tab.call_method(RemoveScriptToEvaluateOnNewDocument { identifier });
        }
        let added = tab
            .call_method(AddScriptToEvaluateOnNewDocument {
                source: source.clone(),
                world_name: None,
                include_command_line_api: None,
                run_immediately: Some(true),
            })
            .map_err(|e| format!("注入请求改写脚本失败: {e}"))?;
        {
            let mut states = ROUTE_STATES.lock().map_err(|_| "route state lock poisoned")?;
            if let Some(state) = states.get_mut(&handle) {
                state.script_id = Some(added.identifier);
            }
        }
        let _ = tab.evaluate(&format!("window.__MROUTE__ = {rules_json}; 'ok'"), false);
        let _ = tab.call_method(SetBlockedURLs { urls: blocked_urls });
        let scope_note = if block {
            "（阻断同时覆盖图片/脚本/样式等资源；改写响应仍对 fetch/XHR 生效）"
        } else {
            "（后续 fetch/XHR 命中规则时改写生效）"
        };
        Ok(Some(format!("已添加请求改写规则 {url}{scope_note}。")))
    })
    .await
}

/// 下载列表：Chrome 下载落到当前会话专属目录，按修改时间倒序列出；未下完的 .crdownload 标记 partial。
#[tauri::command]
pub async fn browser_downloads(wait_ms: Option<u64>, on: Option<Value>) -> Result<BrowserState, String> {
    let wait_ms = wait_ms.unwrap_or(0).min(5_000);
    with_tab(on, move |tab, scope| {
        let dir = scope.profile_path().join("downloads");
        let _ = std::fs::create_dir_all(&dir);
        let _ = super::configure_download_behavior(tab, &dir);
        if wait_ms > 0 {
            std::thread::sleep(std::time::Duration::from_millis(wait_ms));
        }
        let mut files: Vec<(std::time::SystemTime, u64, std::path::PathBuf, bool)> = Vec::new();
        if let Ok(entries) = std::fs::read_dir(&dir) {
            for entry in entries.flatten() {
                let path = entry.path();
                let Ok(meta) = entry.metadata() else { continue };
                if !meta.is_file() { continue; }
                let name = entry.file_name().to_string_lossy().to_string();
                let partial = name.ends_with(".crdownload") || name.ends_with(".part");
                let modified = meta.modified().unwrap_or(std::time::UNIX_EPOCH);
                files.push((modified, meta.len(), path, partial));
            }
        }
        files.sort_by(|a, b| b.0.cmp(&a.0));
        if files.is_empty() {
            return Ok(Some("没有下载记录。".into()));
        }
        let mut lines = Vec::new();
        for (modified, bytes, path, partial) in files.iter().take(50) {
            let age = modified
                .duration_since(std::time::UNIX_EPOCH)
                .map(|d| d.as_secs())
                .unwrap_or(0);
            lines.push(format!(
                "{}{}\t{} bytes\t{}",
                path.display(),
                if *partial { " (partial)" } else { "" },
                bytes,
                age
            ));
        }
        Ok(Some(format!(
            "下载目录 {}：最近 {} 个文件（新的在前）：\n{}",
            dir.display(),
            files.len().min(50),
            lines.join("\n")
        )))
    })
    .await
}
