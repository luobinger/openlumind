//! 浏览器请求改写（fetch/XHR 规则）与下载列表。
//! 拆出 browser_ext.rs 是为了让控制台/网络/模拟/脚本一组与路由/下载互不膨胀；
//! 路由拦截脚本按需注入（不进入常驻 observer），下载列表依赖 Page.setDownloadBehavior。

use std::collections::HashMap;
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::{LazyLock, Mutex};

use headless_chrome::protocol::cdp::Network::SetBlockedURLs;
use headless_chrome::protocol::cdp::Page::{
    AddScriptToEvaluateOnNewDocument, RemoveScriptToEvaluateOnNewDocument,
};
use headless_chrome::Tab;
use serde::Serialize;
use serde_json::{json, Value};

use super::{with_tab, BrowserState};

const MAX_ROUTE_RULES: usize = 50;
const MAX_ROUTE_BYTES: usize = 256 * 1024;
const MAX_PATTERN_LEN: usize = 1024;
const MAX_REGEX_LEN: usize = 256;

const ROUTE_HOOK_SCRIPT: &str = r#"(() => {
  if (window.__MROUTE_HOOKED__) return;
  window.__MROUTE_HOOKED__ = true;
  const matchGlob = (pattern, text) => {
    const p = pattern.toLowerCase();
    const s = text.toLowerCase();
    let pi = 0, si = 0, star = -1, match = 0;
    while (si < s.length) {
      if (pi < p.length && (p[pi] === '?' || p[pi] === s[si])) {
        pi++; si++;
      } else if (pi < p.length && p[pi] === '*') {
        star = pi++; match = si;
      } else if (star !== -1) {
        pi = star + 1; si = ++match;
      } else {
        return false;
      }
    }
    while (pi < p.length && p[pi] === '*') pi++;
    return pi === p.length;
  };
  const matchRule = (rawUrl) => {
    if (!Array.isArray(window.__MROUTE__)) return null;
    let full = String(rawUrl || '');
    try { full = new URL(full, location.href).href; } catch (_) {}
    return window.__MROUTE__.find(rule => {
      if (!rule || !rule.url) return false;
      const pat = String(rule.url);
      if (pat === '*') return true;
      if (pat.startsWith('re:')) {
        try { return new RegExp(pat.slice(3), 'i').test(full); } catch (_) { return false; }
      }
      if (pat.includes('*') || pat.includes('?')) {
        const glob = /^https?:\/\//i.test(pat) || pat.startsWith('*') ? pat : '*' + pat;
        return matchGlob(glob, full);
      }
      return full.toLowerCase().includes(pat.toLowerCase());
    }) || null;
  };
  const recordNet = (rawUrl, method, status, contentType, extra) => {
    try {
      if (!Array.isArray(window.__MNET__)) return;
      const parsed = new URL(String(rawUrl || ''), location.href);
      if (!['http:', 'https:'].includes(parsed.protocol)) return;
      const words = ['api', 'v1', 'v2', 'v3', 'users', 'items', 'list', 'search', 'status', 'health', 'assets'];
      const parts = parsed.pathname.split('/').filter(Boolean).slice(0, 8);
      const m = String(method || 'GET').toUpperCase();
      const normMethod = ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'HEAD', 'OPTIONS'].includes(m) ? m : 'OTHER';
      const mime = String(contentType || '').split(';')[0].trim().toLowerCase();
      const responseType = ['application/json', 'text/html', 'text/plain', 'application/octet-stream'].includes(mime) ? mime : 'other';
      const prevMax = window.__MNET__.reduce((acc, item) => Math.max(acc, Number(item && item.id) || 0), 0);
      const entry = {
        id: prevMax + 1,
        origin: parsed.origin,
        path: '/' + parts.map(part => words.includes(part) ? part : ':segment').join('/'),
        urlPath: parsed.pathname.slice(0, 300),
        method: normMethod,
        status,
        responseType,
        ...(extra || {}),
      };
      if ((status === 0 || status >= 400) && !window.__MFIRST__) window.__MFIRST__ = { kind: 'network', ...entry };
      window.__MNET__.push(entry);
      if (window.__MNET__.length > 80) window.__MNET__.splice(0, window.__MNET__.length - 80);
    } catch (_) {}
  };
  if (window.fetch) {
    const origFetch = window.fetch;
    window.fetch = function (input, init) {
      const rawUrl = typeof input === 'string' || input instanceof URL ? String(input) : (input && input.url) || '';
      const method = (init && init.method) || (input && input.method) || 'GET';
      const matched = matchRule(rawUrl);
      if (matched) {
        matched.hits = (matched.hits || 0) + 1;
        if (matched.block) {
          recordNet(rawUrl, method, 0, '', { durationMs: 0, route: true, error: 'blocked by route' });
          return Promise.reject(new TypeError('Failed to fetch (blocked by route)'));
        }
        if (matched.fulfill) {
          const status = Number(matched.status) || 200;
          const isNullBody = status === 204 || status === 205 || status === 304;
          const body = isNullBody ? null : (matched.body == null ? '' : String(matched.body));
          const contentType = matched.contentType || 'application/json';
          const headers = Object.assign(
            isNullBody ? {} : { 'content-type': contentType },
            matched.responseHeaders && typeof matched.responseHeaders === 'object' ? matched.responseHeaders : {}
          );
          recordNet(rawUrl, method, status, isNullBody ? '' : contentType, { durationMs: 0, route: true });
          return Promise.resolve(new Response(body, { status, headers }));
        }
        if (matched.requestHeaders && typeof matched.requestHeaders === 'object') {
          const merged = new Headers((init && init.headers) || (input && input.headers) || undefined);
          for (const [k, v] of Object.entries(matched.requestHeaders)) {
            if (v != null) merged.set(k, String(v));
          }
          const nextInit = Object.assign({}, init || {}, { headers: merged });
          return origFetch.call(this, input, nextInit);
        }
      }
      return origFetch.apply(this, arguments);
    };
  }
  const Xhr = window.XMLHttpRequest;
  if (Xhr && Xhr.prototype) {
    const meta = new WeakMap();
    const origOpen = Xhr.prototype.open;
    const origSetHeader = Xhr.prototype.setRequestHeader;
    const origSend = Xhr.prototype.send;
    Xhr.prototype.open = function (method, url) {
      meta.set(this, { method, url: String(url || ''), sentHeaders: new Set() });
      return origOpen.apply(this, arguments);
    };
    Xhr.prototype.setRequestHeader = function (name, value) {
      const m = meta.get(this);
      if (m) m.sentHeaders.add(String(name).toLowerCase());
      return origSetHeader.apply(this, arguments);
    };
    Xhr.prototype.send = function () {
      const entry = meta.get(this);
      const matched = entry ? matchRule(entry.url) : null;
      if (matched) {
        matched.hits = (matched.hits || 0) + 1;
        if (matched.block || matched.fulfill) {
          const xhr = this;
          setTimeout(() => {
            if (matched.block) {
              recordNet(entry.url, entry.method, 0, '', { durationMs: 0, route: true, error: 'blocked by route' });
              Object.defineProperty(xhr, 'readyState', { value: 4, configurable: true });
              Object.defineProperty(xhr, 'status', { value: 0, configurable: true });
              Object.defineProperty(xhr, 'responseText', { value: '', configurable: true });
              xhr.dispatchEvent(new Event('readystatechange'));
              xhr.dispatchEvent(new Event('error'));
              xhr.dispatchEvent(new Event('loadend'));
              return;
            }
            const status = Number(matched.status) || 200;
            const isNullBody = status === 204 || status === 205 || status === 304;
            const body = isNullBody ? '' : (matched.body == null ? '' : String(matched.body));
            const contentType = matched.contentType || 'application/json';
            const headers = Object.assign(
              isNullBody ? {} : { 'content-type': contentType },
              matched.responseHeaders && typeof matched.responseHeaders === 'object' ? matched.responseHeaders : {}
            );
            recordNet(entry.url, entry.method, status, isNullBody ? '' : contentType, { durationMs: 0, route: true });
            Object.defineProperty(xhr, 'readyState', { value: 4, configurable: true });
            Object.defineProperty(xhr, 'status', { value: status, configurable: true });
            Object.defineProperty(xhr, 'statusText', { value: 'OK', configurable: true });
            Object.defineProperty(xhr, 'responseText', { value: body, configurable: true });
            let response = body;
            if (xhr.responseType === 'json') {
              try { response = JSON.parse(body); } catch (_) { response = null; }
            }
            Object.defineProperty(xhr, 'response', { value: response, configurable: true });
            xhr.getResponseHeader = name => {
              const key = String(name).toLowerCase();
              const found = Object.keys(headers).find(k => k.toLowerCase() === key);
              return found ? String(headers[found]) : null;
            };
            xhr.getAllResponseHeaders = () => Object.entries(headers).map(([k, v]) => `${k}: ${v}`).join('\r\n') + '\r\n';
            xhr.dispatchEvent(new Event('readystatechange'));
            xhr.dispatchEvent(new Event('load'));
            xhr.dispatchEvent(new Event('loadend'));
          }, 0);
          return;
        }
        if (matched.requestHeaders && typeof matched.requestHeaders === 'object') {
          for (const [k, v] of Object.entries(matched.requestHeaders)) {
            if (v != null && !entry.sentHeaders.has(k.toLowerCase())) {
              try { origSetHeader.call(this, k, String(v)); } catch (_) {}
            }
          }
        }
      }
      return origSend.apply(this, arguments);
    };
  }
})();"#;

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
struct RouteRule {
    id: String,
    url: String,
    fulfill: bool,
    #[serde(skip_serializing_if = "Option::is_none")]
    status: Option<u16>,
    #[serde(skip_serializing_if = "Option::is_none")]
    body: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    content_type: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    request_headers: Option<Value>,
    #[serde(skip_serializing_if = "Option::is_none")]
    response_headers: Option<Value>,
    block: bool,
}

#[derive(Default)]
struct RouteState {
    rules: Vec<RouteRule>,
    script_id: Option<String>,
}

static ROUTE_STATES: LazyLock<Mutex<HashMap<u64, RouteState>>> =
    LazyLock::new(|| Mutex::new(HashMap::new()));
static ROUTE_SEQ: AtomicU64 = AtomicU64::new(1);

pub(crate) fn cleanup_scope(handle: u64) {
    if let Ok(mut states) = ROUTE_STATES.lock() {
        states.remove(&handle);
    }
}

pub(crate) fn validate_url_pattern(pattern: &str) -> Result<(), String> {
    let trimmed = pattern.trim();
    if trimmed.is_empty() {
        return Err("url pattern 不能为空".into());
    }
    if trimmed.len() > MAX_PATTERN_LEN {
        return Err(format!("url pattern 超过 {MAX_PATTERN_LEN} 字符上限"));
    }
    if let Some(re_body) = trimmed.strip_prefix("re:") {
        if re_body.is_empty() || re_body.len() > MAX_REGEX_LEN {
            return Err(format!("re: 正则长度必须在 1..={MAX_REGEX_LEN} 之间"));
        }
        // 拒绝嵌套量词，防止页面侧 JS RegExp 发生 ReDoS。
        let nested_quantifier = regex::Regex::new(r"(\([^)]*[+*?][^)]*\)|[+*?\}])[+*?]|\{[^}]*\}[+*?\{]")
            .expect("static regex");
        if nested_quantifier.is_match(re_body) {
            return Err("re: 正则包含嵌套量词，已拒绝以防 ReDoS".into());
        }
        regex::Regex::new(re_body).map_err(|e| format!("re: 正则语法无效: {e}"))?;
    }
    Ok(())
}

fn read_route_body_file(path: &str) -> Result<String, String> {
    let safe = crate::files::require_inside_workspace(path, false)?;
    let meta = std::fs::metadata(&safe).map_err(|e| format!("读取 bodyPath 失败: {e}"))?;
    if !meta.is_file() {
        return Err("bodyPath 必须是普通文件".into());
    }
    if meta.len() > 2 * 1024 * 1024 {
        return Err("bodyPath 超过 2 MB 上限".into());
    }
    std::fs::read_to_string(&safe).map_err(|e| format!("读取 bodyPath 失败: {e}"))
}

fn blocked_urls_for(rules: &[RouteRule]) -> Vec<String> {
    rules
        .iter()
        .filter(|r| r.block && r.url != "*" && !r.url.starts_with("re:"))
        .map(|r| {
            if r.url.contains('*') || r.url.contains('?') {
                if r.url.starts_with("http://") || r.url.starts_with("https://") || r.url.starts_with('*') {
                    r.url.clone()
                } else {
                    format!("*{}", r.url)
                }
            } else {
                format!("*{}*", r.url)
            }
        })
        .collect()
}

fn build_route_document_script(rules_json: &str) -> String {
    format!("{ROUTE_HOOK_SCRIPT}\nwindow.__MROUTE__ = {rules_json};")
}

fn build_route_live_script(rules_json: &str) -> String {
    format!(
        "{ROUTE_HOOK_SCRIPT}\n(()=>{{const prev=Array.isArray(window.__MROUTE__)?window.__MROUTE__:[];const hits=new Map(prev.map(r=>[r&&r.id,Number(r&&r.hits)||0]));const next={rules_json};next.forEach(r=>{{r.hits=hits.get(r.id)||0;}});window.__MROUTE__=next;return 'ok';}})()"
    )
}

pub(crate) fn replay_routes(handle: u64, tab: &Tab) -> Result<(), String> {
    let (rules, rules_json) = {
        let states = ROUTE_STATES.lock().map_err(|_| "route state lock poisoned")?;
        let Some(state) = states.get(&handle) else {
            return Ok(());
        };
        if state.rules.is_empty() {
            return Ok(());
        }
        let json = serde_json::to_string(&state.rules).map_err(|e| e.to_string())?;
        (state.rules.clone(), json)
    };
    let added = tab
        .call_method(AddScriptToEvaluateOnNewDocument {
            source: build_route_document_script(&rules_json),
            world_name: None,
            include_command_line_api: None,
            run_immediately: Some(true),
        })
        .map_err(|e| format!("重放请求改写脚本失败: {e}"))?;
    {
        let mut states = ROUTE_STATES.lock().map_err(|_| "route state lock poisoned")?;
        if let Some(state) = states.get_mut(&handle) {
            state.script_id = Some(added.identifier);
        }
    }
    let blocked = blocked_urls_for(&rules);
    if !blocked.is_empty() {
        let _ = tab.call_method(SetBlockedURLs { urls: blocked });
    }
    Ok(())
}

/// 请求改写：规则只改页面 fetch / XHR 中匹配到的请求（可返回合成响应、改写请求头或阻断），
/// hits 记录命中次数，一次都没命中说明 pattern 没对上。持久化靠重新注入 init script。
#[tauri::command]
#[allow(clippy::too_many_arguments)]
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
    response_headers: Option<Value>,
) -> Result<BrowserState, String> {
    let clear = clear.unwrap_or(false);
    let preloaded_body = if let Some(b) = body {
        Some(b)
    } else if let Some(path) = body_path.as_deref().map(str::trim).filter(|p| !p.is_empty()) {
        Some(read_route_body_file(path)?)
    } else {
        None
    };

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
            let mut hits_by_id: HashMap<String, u64> = HashMap::new();
            for item in &live {
                if let (Some(id), Some(hits)) = (item.get("id").and_then(Value::as_str), item.get("hits").and_then(Value::as_u64)) {
                    hits_by_id.insert(id.to_string(), hits);
                }
            }
            let mut lines = Vec::new();
            for (index, rule) in rules.iter().enumerate() {
                let hits = hits_by_id
                    .get(&rule.id)
                    .copied()
                    .or_else(|| live.get(index).and_then(|v| v.get("hits")).and_then(Value::as_u64))
                    .unwrap_or(0);
                let action = if rule.block {
                    "block".to_string()
                } else if rule.fulfill {
                    format!("status={}", rule.status.unwrap_or(200))
                } else {
                    "requestHeaders".to_string()
                };
                lines.push(format!("#{} {} -> {} (hits={hits})", rule.id, rule.url, action));
            }
            return Ok(Some(format!("请求改写规则 {} 条：\n{}", rules.len(), lines.join("\n"))));
        }

        let url = url.unwrap_or_default();
        validate_url_pattern(&url)?;
        let block = block.unwrap_or(false);
        let has_fulfill = !block
            && (status.is_some()
                || preloaded_body.is_some()
                || content_type.is_some()
                || response_headers.is_some());
        if !block && !has_fulfill && request_headers.is_none() {
            return Err(
                "browser_route 需要至少指定 block、status/body/bodyPath/contentType/responseHeaders 或 requestHeaders".into(),
            );
        }
        let status = if has_fulfill {
            Some(status.unwrap_or(200).clamp(200, 599))
        } else {
            None
        };
        let rule_id = format!("r{}", ROUTE_SEQ.fetch_add(1, Ordering::Relaxed));
        let new_rule = RouteRule {
            id: rule_id,
            url: url.clone(),
            fulfill: has_fulfill,
            status,
            body: preloaded_body.clone(),
            content_type: content_type.clone(),
            request_headers: request_headers.clone(),
            response_headers: response_headers.clone(),
            block,
        };

        // 先在快照副本上校验条数与 256 KiB 总字节上限，CDP 成功后再提交到 ROUTE_STATES。
        let (candidate_rules, rules_json, blocked_urls) = {
            let states = ROUTE_STATES.lock().map_err(|_| "route state lock poisoned")?;
            let mut rules = states.get(&handle).map(|s| s.rules.clone()).unwrap_or_default();
            if rules.len() >= MAX_ROUTE_RULES {
                return Err(format!("请求改写规则最多 {MAX_ROUTE_RULES} 条，先 clear 再添加"));
            }
            rules.push(new_rule);
            let json = serde_json::to_string(&rules).map_err(|e| e.to_string())?;
            if json.len() > MAX_ROUTE_BYTES {
                return Err(format!("请求改写规则总大小超过 {} KiB 上限，先 clear 再添加", MAX_ROUTE_BYTES / 1024));
            }
            let blocked = blocked_urls_for(&rules);
            (rules, json, blocked)
        };

        let added = tab
            .call_method(AddScriptToEvaluateOnNewDocument {
                source: build_route_document_script(&rules_json),
                world_name: None,
                include_command_line_api: None,
                run_immediately: Some(true),
            })
            .map_err(|e| format!("注入请求改写脚本失败: {e}"))?;

        let old_script = {
            let mut states = ROUTE_STATES.lock().map_err(|_| "route state lock poisoned")?;
            let state = states.entry(handle).or_default();
            state.rules = candidate_rules;
            state.script_id.replace(added.identifier)
        };
        if let Some(identifier) = old_script {
            let _ = tab.call_method(RemoveScriptToEvaluateOnNewDocument { identifier });
        }
        tab.evaluate(&build_route_live_script(&rules_json), false)
            .map_err(|e| format!("更新当前页路由规则失败: {e}"))?;
        tab.call_method(SetBlockedURLs { urls: blocked_urls })
            .map_err(|e| format!("设置资源阻断规则失败: {e}"))?;

        let scope_note = if block {
            "（阻断同时覆盖图片/脚本/样式等资源；改写响应仍对 fetch/XHR 生效）"
        } else if has_fulfill {
            "（后续 fetch/XHR 命中规则时返回合成响应）"
        } else {
            "（后续 fetch/XHR 命中规则时附加请求头并透传真实网络）"
        };
        Ok(Some(format!("已添加请求改写规则 {url}{scope_note}。")))
    })
    .await
}

/// 下载列表：Chrome 下载落到当前会话专属目录，按修改时间倒序列出；未下完的 .crdownload 标记 partial。
#[tauri::command]
pub async fn browser_downloads(wait_ms: Option<u64>, on: Option<Value>) -> Result<BrowserState, String> {
    let wait_ms = wait_ms.unwrap_or(0).min(5_000);
    if wait_ms > 0 {
        tokio::time::sleep(std::time::Duration::from_millis(wait_ms)).await;
    }
    with_tab(on, move |tab, scope| {
        let dir = scope.profile_path().join("downloads");
        std::fs::create_dir_all(&dir).map_err(|e| format!("创建下载目录失败: {e}"))?;
        super::configure_download_behavior(tab, &dir)?;
        let entries = std::fs::read_dir(&dir).map_err(|e| format!("读取下载目录失败: {e}"))?;
        let mut files: Vec<(u64, u64, String, bool)> = Vec::new();
        for entry in entries {
            let entry = entry.map_err(|e| format!("遍历下载目录失败: {e}"))?;
            let path = entry.path();
            let Ok(meta) = entry.metadata() else { continue };
            if !meta.is_file() {
                continue;
            }
            let name = entry.file_name().to_string_lossy().to_string();
            let partial = name.ends_with(".crdownload") || name.ends_with(".part");
            let modified = meta
                .modified()
                .ok()
                .and_then(|t| t.duration_since(std::time::UNIX_EPOCH).ok())
                .map(|d| d.as_secs())
                .unwrap_or(0);
            files.push((modified, meta.len(), path.display().to_string(), partial));
        }
        files.sort_by(|a, b| b.0.cmp(&a.0));
        let payload_files: Vec<Value> = files
            .iter()
            .take(50)
            .map(|(modified, bytes, path, partial)| {
                json!({
                    "path": path,
                    "bytes": bytes,
                    "modified": modified,
                    "partial": partial,
                })
            })
            .collect();
        let out = json!({
            "dir": dir.display().to_string(),
            "files": payload_files,
        });
        Ok(Some(serde_json::to_string(&out).map_err(|e| e.to_string())?))
    })
    .await
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn body_path_rejects_outside_workspace_and_sensitive_dirs() {
        let home = std::env::var("HOME").unwrap_or_else(|_| "/Users/test".into());
        let ssh_key = format!("{home}/.ssh/id_rsa");
        let err = read_route_body_file(&ssh_key).expect_err("must reject ~/.ssh");
        assert!(
            err.contains("access denied") || err.contains("sensitive"),
            "unexpected err: {err}"
        );

        let openlumind_cfg = format!("{home}/.openlumind/secret.json");
        assert!(read_route_body_file(&openlumind_cfg).is_err());

        // Directory (not a regular file) in temp dir must also be rejected.
        let dir = std::env::temp_dir().join(format!("ol-route-dir-{}", uuid::Uuid::new_v4()));
        std::fs::create_dir_all(&dir).unwrap();
        let dir_err = read_route_body_file(dir.to_str().unwrap()).expect_err("directory must fail");
        assert!(dir_err.contains("普通文件"), "unexpected dir err: {dir_err}");
        let _ = std::fs::remove_dir_all(&dir);

        // Regular file in temp dir succeeds.
        let file = std::env::temp_dir().join(format!("ol-route-ok-{}.json", uuid::Uuid::new_v4()));
        std::fs::write(&file, r#"{"ok":true}"#).unwrap();
        let content = read_route_body_file(file.to_str().unwrap()).unwrap();
        assert_eq!(content, r#"{"ok":true}"#);
        let _ = std::fs::remove_file(&file);
    }

    #[test]
    fn route_pattern_validation_blocks_redos_and_keeps_glob_vs_regex_separate() {
        assert!(validate_url_pattern("/api/users/*.json").is_ok());
        assert!(validate_url_pattern("re:^https://example\\.com/api/\\d+$").is_ok());
        assert!(validate_url_pattern("re:(a+)+$").is_err());
        assert!(validate_url_pattern("re:[unclosed").is_err());
        let blocked = blocked_urls_for(&[
            RouteRule {
                id: "r1".into(),
                url: "/api/*.json".into(),
                fulfill: false,
                status: None,
                body: None,
                content_type: None,
                request_headers: None,
                response_headers: None,
                block: true,
            },
            RouteRule {
                id: "r2".into(),
                url: "re:^https://a\\.com/.*$".into(),
                fulfill: false,
                status: None,
                body: None,
                content_type: None,
                request_headers: None,
                response_headers: None,
                block: true,
            },
        ]);
        assert_eq!(blocked, vec!["*/api/*.json".to_string()]);
    }
}
