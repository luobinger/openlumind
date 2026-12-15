//! 浏览器扩展动作：console / network / emulate / init_script。
//! 与 browser.rs 共用同一持久化 headless 浏览器；页面内数据来自 browser_observer.js，
//! CDP 环境模拟与脚本注入走 headless_chrome 已生成的协议类型。
//! 拆成子模块是因为 browser.rs 已经过大，且这些动作只依赖 with_tab 与协议类型。

use std::collections::HashMap;
use std::sync::{LazyLock, Mutex};

use headless_chrome::protocol::cdp::Emulation::{
    MediaFeature, SetEmulatedMedia, SetGeolocationOverride, SetLocaleOverride, SetTimezoneOverride,
    SetUserAgentOverride,
};
use headless_chrome::protocol::cdp::Network::{ConnectionType, EmulateNetworkConditions};
use headless_chrome::protocol::cdp::Page::{AddScriptToEvaluateOnNewDocument, RemoveScriptToEvaluateOnNewDocument};
use serde::Serialize;
use serde_json::{json, Value};

use super::{with_tab, BrowserState};

#[derive(Clone)]
struct InitScript {
    id: String,
    label: String,
    source: String,
    world_name: Option<String>,
    cdp_identifier: String,
}

static INIT_SCRIPTS: LazyLock<Mutex<HashMap<u64, Vec<InitScript>>>> =
    LazyLock::new(|| Mutex::new(HashMap::new()));

fn json_string(value: &Value) -> String {
    value.as_str().map(|s| s.to_string()).unwrap_or_else(|| value.to_string())
}

/// 控制台：返回页面记录到的 console 输出与错误事件（控制台、脚本、资源加载失败）。
#[tauri::command]
pub async fn browser_console(errors_only: Option<bool>, on: Option<Value>) -> Result<BrowserState, String> {
    let errors_only = errors_only.unwrap_or(true);
    with_tab(on, move |tab, _scope| {
        let raw = super::eval_string(
            tab,
            "JSON.stringify({console:(window.__MCON__||[]),errors:(window.__MERR__||[])})",
        )
        .unwrap_or_else(|| "{}".into());
        let value: Value = serde_json::from_str(&raw).unwrap_or(Value::Null);
        let console = value.get("console").and_then(Value::as_array).cloned().unwrap_or_default();
        let errors = value.get("errors").and_then(Value::as_array).cloned().unwrap_or_default();
        let mut lines: Vec<String> = Vec::new();
        for entry in &console {
            let level = entry.get("level").and_then(Value::as_str).unwrap_or("log");
            if errors_only && !matches!(level, "error" | "warn") {
                continue;
            }
            let text = entry.get("text").and_then(Value::as_str).unwrap_or("");
            lines.push(format!("[{level}] {text}"));
        }
        if !errors_only || lines.is_empty() {
            for entry in &errors {
                let kind = entry.get("kind").and_then(Value::as_str).unwrap_or("error");
                if errors_only && !matches!(kind, "console" | "script" | "resource" | "rejection") {
                    continue;
                }
                let error = entry.get("error").and_then(Value::as_str).unwrap_or("Error");
                let message = entry.get("message").and_then(Value::as_str).unwrap_or("");
                if errors_only && kind == "console" && lines.iter().any(|l| l.contains(message)) {
                    continue;
                }
                lines.push(if message.is_empty() {
                    format!("[{kind}] {error}")
                } else {
                    format!("[{kind}] {error}: {message}")
                });
            }
        }
        if lines.is_empty() {
            Ok(Some(if errors_only {
                "控制台没有错误或警告。".to_string()
            } else {
                "控制台没有记录。".to_string()
            }))
        } else {
            Ok(Some(format!("控制台最近 {} 条：\n{}", lines.len(), lines.join("\n"))))
        }
    })
    .await
}

/// 网络面板：列出页面 fetch / XHR 请求；pick 传条目 id 时返回该条详情与响应预览。
#[tauri::command]
pub async fn browser_network(
    pick: Option<String>,
    problems_only: Option<bool>,
    on: Option<Value>,
) -> Result<BrowserState, String> {
    let problems_only = problems_only.unwrap_or(false);
    with_tab(on, move |tab, _scope| {
        let raw = super::eval_string(tab, "JSON.stringify(window.__MNETLOG__||window.__MNET__||[])").unwrap_or_else(|| "[]".into());
        let entries: Vec<Value> = serde_json::from_str(&raw).unwrap_or_default();
        if let Some(pick) = pick.as_deref().map(str::trim).filter(|p| !p.is_empty()) {
            let found = entries.iter().find(|entry| {
                entry.get("id").map(json_string).as_deref() == Some(pick)
            });
            return match found {
                Some(entry) => Ok(Some(format!(
                    "请求 #{} 详情：\n{}",
                    entry.get("id").map(json_string).unwrap_or_default(),
                    serde_json::to_string_pretty(entry).unwrap_or_default()
                ))),
                None => Ok(Some(format!(
                    "没有找到网络请求 id={pick}。先 browser(action=\"network\") 看条目清单。"
                ))),
            };
        }
        let visible: Vec<&Value> = entries
            .iter()
            .filter(|entry| {
                if !problems_only {
                    return true;
                }
                let status = entry.get("status").and_then(Value::as_u64).unwrap_or(0);
                status == 0 || status >= 400
            })
            .collect();
        if visible.is_empty() {
            return Ok(Some(if problems_only {
                "网络面板没有失败请求（状态 0 或 >=400）。".to_string()
            } else {
                "网络面板没有记录到 fetch / XHR 请求。".to_string()
            }));
        }
        let mut lines: Vec<String> = Vec::new();
        for entry in visible.iter().rev().take(60) {
            let id = entry.get("id").map(json_string).unwrap_or_else(|| "?".into());
            let method = entry.get("method").and_then(Value::as_str).unwrap_or("GET");
            let status = entry.get("status").and_then(Value::as_u64).unwrap_or(0);
            let path = entry
                .get("urlPath")
                .or_else(|| entry.get("path"))
                .and_then(Value::as_str)
                .unwrap_or("/");
            let kind = entry.get("responseType").and_then(Value::as_str).unwrap_or("other");
            let duration = entry.get("durationMs").and_then(Value::as_u64);
            let tail = duration.map(|ms| format!(" {ms}ms")).unwrap_or_default();
            lines.push(format!("#{id} {method} {status} {path} [{kind}]{tail}"));
        }
        let header = format!(
            "网络面板：共 {} 条记录{}，最近 {} 条（用 browser(action=\"network\", id=<id>) 看详情）：",
            entries.len(),
            if problems_only { "（仅失败请求）" } else { "" },
            visible.len().min(60)
        );
        Ok(Some(format!("{header}\n{}", lines.join("\n"))))
    })
    .await
}

/// 浏览器环境模拟：配色方案、网络节流、时区、语言、地理位置、UA。reset=true 复原。
#[tauri::command]
pub async fn browser_emulate(
    scheme: Option<String>,
    network: Option<Value>,
    timezone: Option<String>,
    locale: Option<String>,
    latitude: Option<f64>,
    longitude: Option<f64>,
    user_agent: Option<String>,
    reset: Option<bool>,
    on: Option<Value>,
) -> Result<BrowserState, String> {
    let reset = reset.unwrap_or(false);
    with_tab(on, move |tab, _scope| {
        let mut applied: Vec<String> = Vec::new();
        if reset {
            tab.call_method(SetEmulatedMedia { media: Some(String::new()), features: Some(Vec::new()) })
                .map_err(|e| format!("重置配色方案失败: {e}"))?;
            tab.call_method(SetTimezoneOverride { timezone_id: String::new() })
                .map_err(|e| format!("重置时区失败: {e}"))?;
            tab.call_method(SetLocaleOverride { locale: Some(String::new()) })
                .map_err(|e| format!("重置语言失败: {e}"))?;
            tab.call_method(SetGeolocationOverride {
                latitude: None, longitude: None, accuracy: None, altitude: None,
                altitude_accuracy: None, heading: None, speed: None,
            })
            .map_err(|e| format!("重置地理位置失败: {e}"))?;
            tab.call_method(SetUserAgentOverride {
                user_agent: String::new(), accept_language: None, platform: None, user_agent_metadata: None,
            })
            .map_err(|e| format!("重置 UA 失败: {e}"))?;
            tab.call_method(EmulateNetworkConditions {
                offline: false, latency: 0.0, download_throughput: -1.0, upload_throughput: -1.0,
                connection_Type: None, packet_loss: None, packet_queue_length: None, packet_reordering: None,
            })
            .map_err(|e| format!("重置网络节流失败: {e}"))?;
            applied.push("已重置全部模拟项".to_string());
        } else {
            if let Some(scheme) = scheme.as_deref().map(str::trim).filter(|s| !s.is_empty()) {
                let media = match scheme.to_ascii_lowercase().as_str() {
                    "dark" | "light" | "no-preference" => scheme.to_ascii_lowercase(),
                    other => return Err(format!("scheme 只支持 dark / light / no-preference，收到 {other}")),
                };
                tab.call_method(SetEmulatedMedia {
                    media: Some("screen".into()),
                    features: Some(vec![MediaFeature { name: "prefers-color-scheme".into(), value: media.clone() }]),
                })
                .map_err(|e| format!("设置配色方案失败: {e}"))?;
                applied.push(format!("prefers-color-scheme={media}"));
            }
            if let Some(tz) = timezone.as_deref().map(str::trim).filter(|s| !s.is_empty()) {
                tab.call_method(SetTimezoneOverride { timezone_id: tz.to_string() })
                    .map_err(|e| format!("设置时区失败: {e}"))?;
                applied.push(format!("timezone={tz}"));
            }
            if let Some(loc) = locale.as_deref().map(str::trim).filter(|s| !s.is_empty()) {
                tab.call_method(SetLocaleOverride { locale: Some(loc.to_string()) })
                    .map_err(|e| format!("设置语言失败: {e}"))?;
                applied.push(format!("locale={loc}"));
            }
            if let (Some(lat), Some(lng)) = (latitude, longitude) {
                tab.call_method(SetGeolocationOverride {
                    latitude: Some(lat), longitude: Some(lng), accuracy: Some(10.0),
                    altitude: None, altitude_accuracy: None, heading: None, speed: None,
                })
                .map_err(|e| format!("设置地理位置失败: {e}"))?;
                applied.push(format!("geolocation={lat},{lng}"));
            }
            if let Some(ua) = user_agent.as_deref().map(str::trim).filter(|s| !s.is_empty()) {
                tab.call_method(SetUserAgentOverride {
                    user_agent: ua.to_string(), accept_language: None, platform: None, user_agent_metadata: None,
                })
                .map_err(|e| format!("设置 UA 失败: {e}"))?;
                applied.push("userAgent".to_string());
            }
            if let Some(net) = network.as_ref() {
                let (offline, latency, down, up, conn) = network_profile(net)?;
                tab.call_method(EmulateNetworkConditions {
                    offline, latency, download_throughput: down, upload_throughput: up,
                    connection_Type: conn, packet_loss: None, packet_queue_length: None, packet_reordering: None,
                })
                .map_err(|e| format!("设置网络节流失败: {e}"))?;
                applied.push(format!(
                    "network={} (latency {}ms, down {} B/s, up {} B/s{})",
                    if offline { "offline" } else if latency > 0.0 { "throttled" } else { "online" },
                    latency, down, up,
                    if offline { ", offline" } else { "" }
                ));
            }
        }
        if applied.is_empty() {
            Ok(Some("没有给出任何模拟项；可传 scheme/network/timezone/locale/latitude+longitude/userAgent 或 reset=true。".into()))
        } else {
            Ok(Some(format!("已更新浏览器模拟环境：\n{}", applied.join("\n"))))
        }
    })
    .await
}

fn network_profile(value: &Value) -> Result<(bool, f64, f64, f64, Option<ConnectionType>), String> {
    if let Some(name) = value.as_str() {
        return match name.trim().to_ascii_lowercase().as_str() {
            "offline" => Ok((true, 0.0, 0.0, 0.0, Some(ConnectionType::None))),
            "slow3g" | "slow-3g" => Ok((false, 400.0, 50_000.0, 50_000.0, Some(ConnectionType::Cellular3G))),
            "fast3g" | "fast-3g" => Ok((false, 150.0, 180_000.0, 90_000.0, Some(ConnectionType::Cellular3G))),
            "4g" => Ok((false, 60.0, 1_500_000.0, 750_000.0, Some(ConnectionType::Cellular4G))),
            "online" | "none" | "reset" => Ok((false, 0.0, -1.0, -1.0, None)),
            other => Err(format!("未知网络预设 {other}（可用 offline/slow3g/fast3g/4g/none，或对象 {{latency,downloadThroughput,uploadThroughput,offline}}）")),
        };
    }
    let object = value.as_object().ok_or_else(|| "network 需要字符串预设或对象".to_string())?;
    let number = |key: &str, default: f64| object.get(key).and_then(Value::as_f64).unwrap_or(default);
    Ok((
        object.get("offline").and_then(Value::as_bool).unwrap_or(false),
        number("latency", 0.0),
        number("downloadThroughput", -1.0),
        number("uploadThroughput", -1.0),
        None,
    ))
}

/// 页面初始化脚本：在每次新文档创建前注入；支持 add/list/remove/clear。
#[tauri::command]
pub async fn browser_init_script(
    op: Option<String>,
    source: Option<String>,
    label: Option<String>,
    id: Option<String>,
    world_name: Option<String>,
    on: Option<Value>,
) -> Result<BrowserState, String> {
    let op = op.unwrap_or_else(|| if source.is_some() { "add".into() } else { "list".into() });
    with_tab(on, move |tab, scope| {
        let handle = scope.handle;
        let op = op.trim().to_ascii_lowercase();
        match op.as_str() {
            "add" => {
                let source = source
                    .as_deref()
                    .map(str::trim)
                    .filter(|s| !s.is_empty())
                    .map(str::to_string)
                    .ok_or_else(|| "init_script add 需要 script/source".to_string())?;
                if source.len() > 256 * 1024 {
                    return Err("初始化脚本超过 256 KB 上限".into());
                }
                let cdp = tab
                    .call_method(AddScriptToEvaluateOnNewDocument {
                        source: source.clone(),
                        world_name: world_name.clone(),
                        include_command_line_api: None,
                        run_immediately: Some(true),
                    })
                    .map_err(|e| format!("注入初始化脚本失败: {e}"))?;
                let mut scripts = INIT_SCRIPTS.lock().map_err(|_| "init script lock poisoned")?;
                let list = scripts.entry(handle).or_default();
                let entry_id = id.clone().unwrap_or_else(|| format!("s{}", list.len() + 1));
                let entry = InitScript {
                    id: entry_id.clone(),
                    label: label.clone().unwrap_or_else(|| entry_id.clone()),
                    source,
                    world_name: world_name.clone(),
                    cdp_identifier: cdp.identifier,
                };
                let bytes = entry.source.len();
                let entry_label = entry.label.clone();
                list.push(entry);
                Ok(Some(format!("已添加初始化脚本 id={entry_id} label={entry_label}（{bytes} 字节），下次文档创建前注入。")))
            }
            "list" => {
                let scripts = INIT_SCRIPTS.lock().map_err(|_| "init script lock poisoned")?;
                let list = scripts.get(&handle).cloned().unwrap_or_default();
                if list.is_empty() {
                    Ok(Some("当前没有初始化脚本。".into()))
                } else {
                    let lines: Vec<String> = list.iter().map(|s| format!(
                        "- id={} label={} {} bytes{}",
                        s.id, s.label, s.source.len(),
                        s.world_name.as_ref().map(|w| format!(" world={w}")).unwrap_or_default()
                    )).collect();
                    Ok(Some(format!("初始化脚本 {} 个：\n{}", list.len(), lines.join("\n"))))
                }
            }
            "remove" | "delete" => {
                let target = id.clone().or_else(|| label.clone())
                    .ok_or_else(|| "init_script remove 需要 id 或 label".to_string())?;
                let mut scripts = INIT_SCRIPTS.lock().map_err(|_| "init script lock poisoned")?;
                let list = scripts.entry(handle).or_default();
                let Some(pos) = list.iter().position(|s| s.id == target || s.label == target) else {
                    return Ok(Some(format!("没有找到初始化脚本 id/label={target}")));
                };
                let removed = list.remove(pos);
                let _ = tab.call_method(RemoveScriptToEvaluateOnNewDocument {
                    identifier: removed.cdp_identifier,
                });
                Ok(Some(format!("已移除初始化脚本 id={} label={}", removed.id, removed.label)))
            }
            "clear" | "reset" => {
                let mut scripts = INIT_SCRIPTS.lock().map_err(|_| "init script lock poisoned")?;
                let list = scripts.remove(&handle).unwrap_or_default();
                let mut removed = 0usize;
                for script in list {
                    if tab.call_method(RemoveScriptToEvaluateOnNewDocument {
                        identifier: script.cdp_identifier,
                    }).is_ok() {
                        removed += 1;
                    }
                }
                Ok(Some(format!("已清空初始化脚本（移除 {removed} 个）。")))
            }
            other => Err(format!("init_script 不支持 op={other}（可用 add/list/remove/clear）")),
        }
    })
    .await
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
            return Ok(Some("已清空请求改写规则。".into()));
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
        let rules_json = {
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
            serde_json::to_string(&state.rules).map_err(|e| e.to_string())?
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
        Ok(Some(format!("已添加请求改写规则 {url}（后续 fetch 命中规则时生效）。")))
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

/// 诊断用：供单元测试检查网络预设映射。
pub(crate) fn network_profile_for_test(value: &Value) -> Result<(bool, f64, f64, f64, Option<ConnectionType>), String> {
    network_profile(value)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn network_profiles_map_presets_and_objects() {
        let (offline, latency, down, up, _) = network_profile_for_test(&json!("offline")).unwrap();
        assert!(offline);
        assert_eq!(latency, 0.0);
        assert!(down == 0.0 && up == 0.0);

        let (offline, latency, down, up, _) = network_profile_for_test(&json!("slow3g")).unwrap();
        assert!(!offline);
        assert_eq!(latency, 400.0);
        assert!(down > 0.0 && up > 0.0);

        let (_, latency, down, up, _) = network_profile_for_test(&json!({"latency": 120, "downloadThroughput": 9000, "uploadThroughput": 3000})).unwrap();
        assert_eq!(latency, 120.0);
        assert_eq!(down, 9000.0);
        assert_eq!(up, 3000.0);

        assert!(network_profile_for_test(&json!("bogus")).is_err());
        assert!(network_profile_for_test(&json!(42)).is_err());
    }

    #[test]
    #[ignore = "launches a real headless Chromium"]
    fn real_chrome_console_network_emulate_and_init_script() {
        use headless_chrome::{Browser, LaunchOptionsBuilder};
        use std::io::{Read, Write};
        use std::sync::atomic::{AtomicBool, Ordering};
        use std::sync::Arc;
        use std::time::Duration;

        let page = super::super::scope::page("get", Some("browser-ext-real-test"), None, None).unwrap();
        let on = page.get("on").cloned();
        let owner = super::super::scope::resolve(on.as_ref(), None).unwrap();

        let listener = std::net::TcpListener::bind("127.0.0.1:0").unwrap();
        listener.set_nonblocking(true).unwrap();
        let address = listener.local_addr().unwrap();
        let stop = Arc::new(AtomicBool::new(false));
        let stop_server = stop.clone();
        let server = std::thread::spawn(move || {
            while !stop_server.load(Ordering::SeqCst) {
                match listener.accept() {
                    Ok((mut socket, _)) => {
                        socket.set_read_timeout(Some(Duration::from_secs(2))).ok();
                        let mut buf = [0u8; 4096];
                        let n = socket.read(&mut buf).unwrap_or(0);
                        let req = String::from_utf8_lossy(&buf[..n]);
                        let path = req.split_whitespace().nth(1).unwrap_or("/");
                        let (ctype, body, extra) = if path.starts_with("/api/thing") {
                            ("application/json", r#"{"ok":true,"value":42}"#.to_string(), "")
                        } else if path.starts_with("/second") {
                            ("text/html", "<!doctype html><title>second</title><p>second page</p>".to_string(), "")
                        } else if path.starts_with("/file") {
                            ("application/octet-stream", "DOWNLOAD-BYTES".to_string(), "Content-Disposition: attachment; filename=\"fixture.txt\"\r\n")
                        } else {
                            ("text/html", "<!doctype html><title>ext</title><script>console.log('hello-log');console.error('boom-error');setTimeout(()=>fetch('/api/thing').then(r=>r.json()).then(()=>console.log('fetched')),30);</script><p>hi</p>".to_string(), "")
                        };
                        let response = format!(
                            "HTTP/1.1 200 OK\r\nContent-Type: {ctype}\r\n{extra}Content-Length: {}\r\nConnection: close\r\n\r\n{body}",
                            body.len()
                        );
                        let _ = socket.write_all(response.as_bytes());
                    }
                    Err(e) if e.kind() == std::io::ErrorKind::WouldBlock => std::thread::sleep(Duration::from_millis(10)),
                    Err(_) => break,
                }
            }
        });

        let path = crate::capture::find_headless_browser().expect("Chromium required for real browser-ext test");
        let dir = std::env::temp_dir().join(format!("mrday-browser-ext-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(&dir).unwrap();
        let browser = Browser::new(LaunchOptionsBuilder::default()
            .path(Some(std::path::PathBuf::from(&path)))
            .headless(true)
            .sandbox(false)
            .user_data_dir(Some(dir.join("profile")))
            .window_size(Some((1280, 900)))
            .idle_browser_timeout(Duration::from_secs(60 * 30))
            .build()
            .unwrap())
        .expect("起不来无头 Chrome");
        let tab = browser.new_tab().unwrap();
        super::super::configure_new_tab(&owner, &tab).unwrap();
        {
            let mut state = owner.automation.browser.lock().unwrap();
            state.session = Some(super::super::Session::owned(browser, tab, &owner).unwrap());
        }

        tauri::async_runtime::block_on(async {
            let url = format!("http://{address}/");
            super::super::browser_navigate(url, on.clone()).await.unwrap();
            std::thread::sleep(Duration::from_millis(700));

            let console = browser_console(None, on.clone()).await.unwrap().result.unwrap_or_default();
            assert!(console.contains("boom-error"), "console={console}");
            assert!(console.contains("hello-log") == false, "errorsOnly 默认应过滤普通日志: {console}");

            let network = browser_network(None, None, on.clone()).await.unwrap().result.unwrap_or_default();
            assert!(network.contains("/api/thing"), "network={network}");
            let pick_id = network
                .lines()
                .find_map(|line| line.strip_prefix('#').and_then(|rest| rest.split_whitespace().next()).map(str::to_string))
                .expect("network 列表应带 id");
            let detail = browser_network(Some(pick_id), None, on.clone()).await.unwrap().result.unwrap_or_default();
            assert!(detail.contains("bodyPreview") || detail.contains("\"ok\":true"), "detail={detail}");

            let emulated = browser_emulate(
                Some("dark".into()),
                Some(json!("none")),
                Some("Asia/Shanghai".into()),
                Some("zh-CN".into()),
                None, None, None, None,
                on.clone(),
            ).await.unwrap().result.unwrap_or_default();
            assert!(emulated.contains("pending") == false);
            let probe = super::super::browser_eval(
                "JSON.stringify([matchMedia('(prefers-color-scheme: dark)').matches, Intl.DateTimeFormat().resolvedOptions().timeZone, navigator.language])".into(),
                on.clone(),
            ).await.unwrap().result.unwrap_or_default();
            assert!(probe.contains("true"), "probe={probe}");
            assert!(probe.contains("Asia/Shanghai"), "probe={probe}");
            assert!(probe.contains("zh-CN"), "probe={probe}");

            let added = browser_init_script(Some("add".into()), Some("window.__INIT_TEST__=42;".into()), Some("test-script".into()), Some("t1".into()), None, on.clone()).await.unwrap().result.unwrap_or_default();
            assert!(added.contains("t1"), "added={added}");
            let listed = browser_init_script(Some("list".into()), None, None, None, None, on.clone()).await.unwrap().result.unwrap_or_default();
            assert!(listed.contains("test-script"), "listed={listed}");
            super::super::browser_navigate(format!("http://{address}/second"), on.clone()).await.unwrap();
            std::thread::sleep(Duration::from_millis(200));
            let value = super::super::browser_eval("String(window.__INIT_TEST__ ?? '')".into(), on.clone()).await.unwrap().result.unwrap_or_default();
            assert!(value.contains("42"), "init script did not run: {value}");
            let cleared = browser_init_script(Some("clear".into()), None, None, None, None, on.clone()).await.unwrap().result.unwrap_or_default();
            assert!(cleared.contains("清空"), "cleared={cleared}");

            let routed = browser_route(
                Some("/api/thing".into()),
                Some(503),
                Some(r#"{"ok":false,"error":"forced"}"#.into()),
                None,
                None,
                Some("application/json".into()),
                Some(false),
                Some(false),
                on.clone(),
            ).await.unwrap().result.unwrap_or_default();
            assert!(routed.contains("/api/thing"), "route add={routed}");
            let forced = super::super::browser_eval(
                "fetch('/api/thing').then(r=>r.text().then(t=>JSON.stringify({status:r.status,body:t})))".into(),
                on.clone(),
            ).await.unwrap().result.unwrap_or_default();
            assert!(forced.contains("503") && forced.contains("forced"), "route fetch={forced}");
            let xhr_forced = super::super::browser_eval(
                "new Promise(resolve=>{const x=new XMLHttpRequest();x.open('GET','/api/thing');x.onloadend=()=>resolve(JSON.stringify({status:x.status,text:x.responseText}));x.send();})".into(),
                on.clone(),
            ).await.unwrap().result.unwrap_or_default();
            assert!(xhr_forced.contains("503") && xhr_forced.contains("forced"), "route xhr={xhr_forced}");
            let route_list = browser_route(None, None, None, None, None, None, None, None, on.clone()).await.unwrap().result.unwrap_or_default();
            assert!(route_list.contains("hits=2"), "route list={route_list}");
            browser_route(None, None, None, None, None, None, None, Some(true), on.clone()).await.unwrap();

            super::super::browser_eval(
                "(()=>{const a=document.createElement('a');a.href='/file';a.download='fixture.txt';document.body.appendChild(a);a.click();a.remove();return 'clicked';})()".into(),
                on.clone(),
            ).await.unwrap();
            std::thread::sleep(Duration::from_millis(600));
            let downloads = browser_downloads(Some(500), on.clone()).await.unwrap().result.unwrap_or_default();
            assert!(downloads.contains("fixture.txt"), "downloads={downloads}");

            let _ = browser_emulate(None, None, None, None, None, None, None, Some(true), on.clone()).await;
            super::super::browser_close(on.clone()).await.unwrap();
        });

        stop.store(true, Ordering::SeqCst);
        let _ = server.join();
        let _ = std::fs::remove_dir_all(&dir);
        let _ = super::super::scope::release(owner.handle);
    }
}
