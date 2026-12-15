//! 浏览器页面探针与页面签名函数调用。
//! 前端 browser_probe / browser_rpc 的命令名早已写死，壳里缺实现；这里用当前标签页的
//! 页面上下文实现探针（fetch/XHR 命中、触发条件、签名头检查）和函数调用。

use std::collections::HashMap;
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::{LazyLock, Mutex};

use serde_json::{json, Value};

use super::{with_tab, BrowserState};

const MAX_RPC_FUNCTIONS: usize = 64;
const MAX_RPC_EXPR_BYTES: usize = 64 * 1024;

static RPC_FUNCTIONS: LazyLock<Mutex<HashMap<u64, HashMap<String, String>>>> =
    LazyLock::new(|| Mutex::new(HashMap::new()));
static RPC_SEQ: AtomicU64 = AtomicU64::new(1);
static PROBE_SEQ: AtomicU64 = AtomicU64::new(1);

pub(crate) fn cleanup_scope(handle: u64) {
    if let Ok(mut map) = RPC_FUNCTIONS.lock() {
        map.remove(&handle);
    }
}

fn opt_string(value: Option<String>) -> Option<String> {
    value.map(|s| s.trim().to_string()).filter(|s| !s.is_empty())
}

fn extract_ref_node(selector: &str) -> u64 {
    for prefix in ["data-mnode", "data-mref"] {
        if let Some(idx) = selector.find(prefix) {
            let rest = &selector[idx + prefix.len()..];
            let digits: String = rest
                .chars()
                .skip_while(|c| !c.is_ascii_digit())
                .take_while(|c| c.is_ascii_digit())
                .collect();
            if let Ok(n) = digits.parse::<u64>() {
                return n;
            }
        }
    }
    0
}

fn format_eval_error<E: std::fmt::Display>(
    tab_res: Result<headless_chrome::protocol::cdp::Runtime::RemoteObject, E>,
    action: &str,
) -> Result<Option<String>, String> {
    let obj = tab_res.map_err(|e| format!("{action}失败：{e}"))?;
    Ok(obj.value.and_then(|v| v.as_str().map(str::to_string)))
}

/// 页面探针：在页面里挂 fetch/XHR 钩子，按 urlPattern/xhrUrl 记录命中、调用栈、
/// 可选触发条件与签名请求头；op=list 查看命中，op=clear/remove 清理。
#[tauri::command]
#[allow(clippy::too_many_arguments)]
pub async fn browser_probe(
    op: Option<String>,
    url_pattern: Option<String>,
    xhr_url: Option<String>,
    line: Option<u32>,
    column: Option<u32>,
    condition: Option<String>,
    expressions: Option<Vec<String>>,
    max_hits: Option<u32>,
    id: Option<String>,
    sign_header: Option<String>,
    trigger_expr: Option<String>,
    search: Option<String>,
    expose_rpc: Option<String>,
    on: Option<Value>,
) -> Result<BrowserState, String> {
    let op = op.unwrap_or_default().trim().to_ascii_lowercase();
    if op == "webpack_hook" || opt_string(search.clone()).is_some() || opt_string(expose_rpc.clone()).is_some() {
        return Err(
            "PROBE_UNSUPPORTED: webpack_hook / search / exposeRpc 暂不支持；请使用 urlPattern / xhrUrl / condition / signHeader / triggerExpr / expressions".into(),
        );
    }
    if !op.is_empty() && !matches!(op.as_str(), "clear" | "reset" | "stop" | "remove" | "list" | "hits" | "arm" | "add" | "hook") {
        return Err(format!("probe 不支持 op={op}（可用 arm/list/hits/remove/clear）"));
    }
    if let Some(ref p) = opt_string(url_pattern.clone()) {
        super::route::validate_url_pattern(p)?;
    }
    if let Some(ref p) = opt_string(xhr_url.clone()) {
        super::route::validate_url_pattern(p)?;
    }

    with_tab(on, move |tab, _scope| {
        if matches!(op.as_str(), "clear" | "reset" | "stop") {
            format_eval_error(
                tab.evaluate("window.__MPROBE__={rules:[],hits:[],next:1}; 'ok'", false),
                "清空页面探针",
            )?;
            return Ok(Some("已清空页面探针与命中记录。".into()));
        }
        if op == "remove" {
            let target = opt_string(id.clone()).ok_or_else(|| "probe remove 需要 id".to_string())?;
            let escaped = serde_json::to_string(&target).map_err(|e| e.to_string())?;
            format_eval_error(
                tab.evaluate(
                    &format!(
                        "(()=>{{const P=window.__MPROBE__||{{rules:[],hits:[]}};P.rules=P.rules.filter(r=>r.id!=={escaped});P.hits=P.hits.filter(h=>h.probeId!=={escaped});window.__MPROBE__=P;return 'ok';}})()"
                    ),
                    false,
                ),
                "移除页面探针",
            )?;
            return Ok(Some(format!("已移除探针 {target}。")));
        }
        let has_rule = opt_string(url_pattern.clone()).is_some()
            || opt_string(xhr_url.clone()).is_some()
            || opt_string(sign_header.clone()).is_some()
            || opt_string(trigger_expr.clone()).is_some()
            || opt_string(condition.clone()).is_some();
        if op == "list" || op == "hits" || (op.is_empty() && !has_rule) {
            let raw = super::eval_string(tab, "JSON.stringify(window.__MPROBE__||{rules:[],hits:[]})")
                .unwrap_or_else(|| "{}".into());
            let value: Value = serde_json::from_str(&raw).unwrap_or(Value::Null);
            let rules = value.get("rules").and_then(Value::as_array).cloned().unwrap_or_default();
            let hits = value.get("hits").and_then(Value::as_array).cloned().unwrap_or_default();
            if rules.is_empty() && hits.is_empty() {
                return Ok(Some("还没有页面探针规则或命中。".into()));
            }
            let mut out = Vec::new();
            if !rules.is_empty() {
                let list: Vec<String> = rules
                    .iter()
                    .map(|r| {
                        let id = r.get("id").and_then(Value::as_str).unwrap_or("?");
                        let pattern = r
                            .get("urlPattern")
                            .and_then(Value::as_str)
                            .or_else(|| r.get("xhrUrl").and_then(Value::as_str))
                            .unwrap_or("*");
                        format!("#{id} {pattern}")
                    })
                    .collect();
                out.push(format!("规则 {} 条：{}", rules.len(), list.join("、")));
            }
            if !hits.is_empty() {
                let list: Vec<String> = hits
                    .iter()
                    .take(20)
                    .map(|h| {
                        format!(
                            "{} {} {}",
                            h.get("probeId").and_then(Value::as_str).unwrap_or("-"),
                            h.get("method").and_then(Value::as_str).unwrap_or("GET"),
                            h.get("url").and_then(Value::as_str).unwrap_or("")
                        )
                    })
                    .collect();
                out.push(format!(
                    "命中 {} 次：\n{}",
                    hits.len(),
                    list.join("\n")
                ));
            }
            return Ok(Some(out.join("\n")));
        }
        if !has_rule {
            return Err("probe arm 需要 urlPattern / xhrUrl / condition / signHeader / triggerExpr 之一".into());
        }
        let id = opt_string(id.clone()).unwrap_or_else(|| {
            format!("p{}", PROBE_SEQ.fetch_add(1, Ordering::SeqCst))
        });
        let cfg = json!({
            "id": id,
            "urlPattern": opt_string(url_pattern.clone()),
            "xhrUrl": opt_string(xhr_url.clone()),
            "line": line,
            "column": column,
            "condition": opt_string(condition.clone()),
            "expressions": expressions.clone(),
            "maxHits": max_hits.unwrap_or(200),
            "signHeader": opt_string(sign_header.clone()),
            "triggerExpr": opt_string(trigger_expr.clone()),
        });
        let cfg_literal = serde_json::to_string(&cfg).map_err(|e| e.to_string())?;
        let script = format!(
            r#"(()=>{{
window.__MPROBE__ = window.__MPROBE__ || {{rules:[],hits:[],next:1}};
const P = window.__MPROBE__;
try {{
  const c = {cfg_literal};
  c.hits = 0;
  P.rules.push(c);
  if (!P.hooked) {{
    P.hooked = true;
    const stackOf = () => String((new Error()).stack || '').split('\n').slice(1, 8).map(s => s.trim()).join(' | ');
    const headersObject = h => {{
      const out = {{}};
      try {{
        if (!h) return out;
        if (typeof h.forEach === 'function') h.forEach((v, k) => out[String(k).toLowerCase()] = String(v));
        else Object.entries(h).forEach(([k, v]) => out[String(k).toLowerCase()] = String(v));
      }} catch (_) {{}}
      return out;
    }};
    const matchGlob = (pattern, text) => {{
      const p = pattern.toLowerCase();
      const s = text.toLowerCase();
      let pi = 0, si = 0, star = -1, match = 0;
      while (si < s.length) {{
        if (pi < p.length && (p[pi] === '?' || p[pi] === s[si])) {{ pi++; si++; }}
        else if (pi < p.length && p[pi] === '*') {{ star = pi++; match = si; }}
        else if (star !== -1) {{ pi = star + 1; si = ++match; }}
        else return false;
      }}
      while (pi < p.length && p[pi] === '*') pi++;
      return pi === p.length;
    }};
    const matchRule = (url, rule) => {{
      const pattern = rule.urlPattern || rule.xhrUrl;
      if (!pattern || pattern === '*') return true;
      const pat = String(pattern);
      const s = String(url || '');
      if (pat.startsWith('re:')) {{
        try {{ return new RegExp(pat.slice(3), 'i').test(s); }} catch (_) {{ return false; }}
      }}
      if (pat.includes('*') || pat.includes('?')) {{
        const glob = /^https?:\/\//i.test(pat) || pat.startsWith('*') ? pat : '*' + pat;
        return matchGlob(glob, s);
      }}
      return s.toLowerCase().includes(pat.toLowerCase());
    }};
    const record = (rawUrl, rawMethod, reqHeaders) => {{
      const url = String(rawUrl || '');
      const method = String(rawMethod || 'GET').toUpperCase();
      const headers = reqHeaders || {{}};
      P.rules.forEach(rule => {{
        if (rule.maxHits && rule.hits >= rule.maxHits) return;
        if (!matchRule(url, rule)) return;
        if (rule.condition) {{
          try {{
            if (!eval(rule.condition)) return;
          }} catch (_) {{
            return;
          }}
        }}
        const hit = {{ probeId: rule.id, url: url.slice(0, 500), method, at: Date.now() }};
        if (rule.line) hit.line = rule.line;
        if (rule.column) hit.column = rule.column;
        if (rule.signHeader) {{
          const name = String(rule.signHeader).toLowerCase();
          hit.signHeader = name;
          hit.signHeaderPresent = Object.prototype.hasOwnProperty.call(headers, name);
        }}
        if (rule.triggerExpr) {{
          try {{ hit.trigger = String(eval(rule.triggerExpr)); }} catch (e) {{ hit.triggerError = String(e); }}
        }}
        if (rule.expressions && rule.expressions.length) {{
          hit.expressions = rule.expressions.map(expr => {{
            try {{ return {{ expr, value: String(eval(expr)) }}; }} catch (e) {{ return {{ expr, error: String(e) }}; }}
          }});
        }}
        hit.stack = stackOf();
        rule.hits += 1;
        P.hits.push(hit);
        if (P.hits.length > 300) P.hits.splice(0, P.hits.length - 300);
      }});
    }};
    window.__MPROBE_RECORD__ = record;
    const origFetch = window.fetch;
    if (origFetch) {{
      window.fetch = function(input, init) {{
        const url = typeof input === 'string' ? input : (input && input.url) || '';
        const method = (init && init.method) || (input && input.method) || 'GET';
        const headers = headersObject((init && init.headers) || (input && input.headers));
        try {{ record(url, method, headers); }} catch (_) {{}}
        return origFetch.apply(this, arguments);
      }};
    }}
    const Xhr = window.XMLHttpRequest;
    if (Xhr && Xhr.prototype) {{
      const meta = new WeakMap();
      const open = Xhr.prototype.open;
      const setRequestHeader = Xhr.prototype.setRequestHeader;
      const send = Xhr.prototype.send;
      Xhr.prototype.open = function(method, url) {{
        meta.set(this, {{ method, url: String(url || ''), headers: {{}} }});
        return open.apply(this, arguments);
      }};
      Xhr.prototype.setRequestHeader = function(name, value) {{
        const m = meta.get(this);
        if (m) m.headers[String(name).toLowerCase()] = String(value);
        return setRequestHeader.apply(this, arguments);
      }};
      Xhr.prototype.send = function() {{
        try {{
          const m = meta.get(this) || {{}};
          record(m.url || '', m.method || 'GET', m.headers || {{}});
        }} catch (_) {{}}
        return send.apply(this, arguments);
      }};
    }}
  }}
  return 'armed:' + c.id;
}} catch (e) {{ return 'error:' + String(e); }}
}})()"#
        );
        let outcome = format_eval_error(tab.evaluate(&script, false), "挂载页面探针")?;
        if let Some(msg) = outcome.as_deref().and_then(|s| s.strip_prefix("error:")) {
            return Err(format!("挂载页面探针失败：{msg}"));
        }
        Ok(Some(format!("已添加页面探针 #{id}（等待匹配请求）。")))
    })
    .await
}

fn rpc_expose_for_scope(handle: u64, name: Option<String>, expression: String) -> Result<(String, bool), String> {
    if expression.len() > MAX_RPC_EXPR_BYTES {
        return Err(format!("rpc expression 超过 {} KiB 上限", MAX_RPC_EXPR_BYTES / 1024));
    }
    let mut all = RPC_FUNCTIONS.lock().map_err(|_| "rpc state lock poisoned".to_string())?;
    let map = all.entry(handle).or_default();
    let name = name.unwrap_or_else(|| format!("fn{}", RPC_SEQ.fetch_add(1, Ordering::Relaxed)));
    if !map.contains_key(&name) && map.len() >= MAX_RPC_FUNCTIONS {
        return Err(format!("单会话暴露的页面函数最多 {MAX_RPC_FUNCTIONS} 个，请先 clear"));
    }
    let is_new = !map.contains_key(&name);
    map.insert(name.clone(), expression);
    Ok((name, is_new))
}

fn rpc_list_for_scope(handle: u64) -> Result<Vec<String>, String> {
    let all = RPC_FUNCTIONS.lock().map_err(|_| "rpc state lock poisoned".to_string())?;
    let mut names: Vec<String> = all
        .get(&handle)
        .map(|m| m.keys().cloned().collect())
        .unwrap_or_default();
    names.sort();
    Ok(names)
}

fn rpc_get_for_scope(handle: u64, name: &str) -> Result<Option<String>, String> {
    let all = RPC_FUNCTIONS.lock().map_err(|_| "rpc state lock poisoned".to_string())?;
    Ok(all.get(&handle).and_then(|m| m.get(name).cloned()))
}

/// 页面签名函数调用：expose 保存表达式，call 用给定参数在页面里求值，
/// list 列出已保存函数，clear/stop 清空。所有状态按 scope.handle 隔离。
#[tauri::command]
pub async fn browser_rpc(
    op: Option<String>,
    name: Option<String>,
    expression: Option<String>,
    args: Option<Vec<Value>>,
    port: Option<u16>,
    on: Option<Value>,
) -> Result<BrowserState, String> {
    let op = op.unwrap_or_default().trim().to_ascii_lowercase();
    let _ = port;
    if matches!(op.as_str(), "clear" | "reset" | "stop") {
        return with_tab(on, move |tab, scope| {
            cleanup_scope(scope.handle);
            let _ = tab.evaluate("window.__MRPC__ = {}; 'ok'", false);
            Ok(Some("已清空页面函数注册表。".into()))
        })
        .await;
    }
    if op == "list" || op == "list_functions" {
        return with_tab(on, move |_tab, scope| {
            let names = rpc_list_for_scope(scope.handle)?;
            if names.is_empty() {
                Ok(Some("还没有暴露的页面函数。".to_string()))
            } else {
                Ok(Some(format!("已暴露的页面函数 {} 个：{}", names.len(), names.join("、"))))
            }
        })
        .await;
    }
    let expression = opt_string(expression);
    let name = opt_string(name);
    let call_like = matches!(op.as_str(), "call" | "invoke" | "run")
        || (expression.is_none() && name.is_some() && args.is_some());
    if call_like {
        let Some(target) = name else {
            return Err("rpc call 需要 name".into());
        };
        let args_json = args.unwrap_or_default();
        return with_tab(on, move |tab, scope| {
            let Some(expr) = rpc_get_for_scope(scope.handle, &target)? else {
                return Err(format!("没有名为 {target} 的页面函数，先用 expose 暴露"));
            };
            let args_literal = serde_json::to_string(&args_json).map_err(|e| e.to_string())?;
            let expr_literal = serde_json::to_string(&expr).map_err(|e| e.to_string())?;
            let script = format!(
                r#"(()=>{{
const args = {args_literal};
const source = {expr_literal};
try {{
  const fn = eval('(' + source + ')');
  if (typeof fn !== 'function') return JSON.stringify({{ok:false,error:'暴露的表达式不是函数'}});
  const result = fn.apply(null, args);
  if (result && typeof result.then === 'function') return Promise.resolve(result).then(v => JSON.stringify({{ok:true,result:v}})).catch(e => JSON.stringify({{ok:false,error:String(e)}}));
  return JSON.stringify({{ok:true,result}});
}} catch (e) {{ return JSON.stringify({{ok:false,error:String(e)}}); }}
}})()"#
            );
            let evaluated = tab.evaluate(&script, true).map_err(|e| format!("rpc call 执行失败: {e}"))?;
            let text = match evaluated.value {
                Some(Value::String(s)) => s,
                Some(Value::Object(o)) => serde_json::to_string(&Value::Object(o)).unwrap_or_default(),
                Some(other) => other.to_string(),
                None => "{\"ok\":false,\"error\":\"页面没有返回结果\"}".to_string(),
            };
            Ok(Some(text))
        })
        .await;
    }
    let Some(expression) = expression else {
        return with_tab(on, move |_tab, _scope| {
            Ok(Some("rpc 需要 expression（expose）或 name+args（call）".into()))
        })
        .await;
    };
    if expression.len() > MAX_RPC_EXPR_BYTES {
        return Err(format!("rpc expression 超过 {} KiB 上限", MAX_RPC_EXPR_BYTES / 1024));
    }
    with_tab(on, move |_tab, scope| {
        let (fn_name, is_new) = rpc_expose_for_scope(scope.handle, name.clone(), expression.clone())?;
        Ok(Some(format!(
            "已{}页面函数 {fn_name}；可用 rpc(op=\"call\", name=\"{fn_name}\", args=[...]) 调用。",
            if is_new { "暴露" } else { "更新" }
        )))
    })
    .await
}

fn merge_check_report(page: Value, signal: &Value) -> Result<String, String> {
    let mut obj = match page {
        Value::Object(map) => map,
        other => {
            let mut map = serde_json::Map::new();
            map.insert("raw".into(), other);
            map
        }
    };
    let mut console_errors: Vec<String> = Vec::new();
    for entry in signal.get("console").and_then(Value::as_array).into_iter().flatten() {
        let level = entry.get("level").and_then(Value::as_str).unwrap_or("");
        if matches!(level, "error" | "warn") {
            console_errors.push(format!(
                "[{level}] {}",
                entry.get("text").and_then(Value::as_str).unwrap_or("")
            ));
        }
    }
    for entry in signal.get("errors").and_then(Value::as_array).into_iter().flatten() {
        let kind = entry.get("kind").and_then(Value::as_str).unwrap_or("error");
        let message = entry.get("message").and_then(Value::as_str).unwrap_or("");
        let error = entry.get("error").and_then(Value::as_str).unwrap_or("Error");
        if kind == "console"
            && !message.is_empty()
            && console_errors.iter().any(|l| l.contains(message))
        {
            continue;
        }
        let line = if message.is_empty() {
            format!("[{kind}] {error}")
        } else {
            format!("[{kind}] {error}: {message}")
        };
        console_errors.push(line);
    }
    let mut network_failures: Vec<String> = Vec::new();
    for entry in signal.get("network").and_then(Value::as_array).into_iter().flatten() {
        let status = entry.get("status").and_then(Value::as_u64).unwrap_or(0);
        if status == 0 || status >= 400 {
            network_failures.push(format!(
                "{} {} -> {}",
                entry.get("method").and_then(Value::as_str).unwrap_or("GET"),
                entry
                    .get("urlPath")
                    .or_else(|| entry.get("path"))
                    .and_then(Value::as_str)
                    .unwrap_or(""),
                status
            ));
        }
    }
    let visual_defects = obj
        .get("visualDefects")
        .and_then(Value::as_array)
        .map(|v| v.len())
        .unwrap_or(0);
    let style_failures = obj
        .get("styleFailures")
        .and_then(Value::as_array)
        .map(|v| v.len())
        .unwrap_or(0);
    let blank = obj.get("blank").and_then(Value::as_bool).unwrap_or(false);
    let problems = visual_defects
        + style_failures
        + console_errors.len()
        + network_failures.len()
        + usize::from(blank);
    let healthy = problems == 0;
    let verdict = if healthy { "pass" } else { "fail" };
    let summary = format!(
        "页面检查：{}",
        if healthy {
            "通过".to_string()
        } else {
            format!("发现 {problems} 个问题")
        }
    );
    obj.insert("consoleErrors".into(), Value::Array(console_errors.into_iter().map(Value::String).collect()));
    obj.insert("networkFailures".into(), Value::Array(network_failures.into_iter().map(Value::String).collect()));
    obj.insert("healthy".into(), Value::Bool(healthy));
    obj.insert("verdict".into(), Value::String(verdict.into()));
    obj.insert("summary".into(), Value::String(summary));
    serde_json::to_string(&Value::Object(obj)).map_err(|e| e.to_string())
}

/// 页面体检：执行前端给的检测脚本，并在 page JSON 上原地合并 consoleErrors / networkFailures /
/// healthy / verdict，完整保留 interactiveNodes / bodyTextChars / styleFailures 等字段。
#[tauri::command]
pub async fn browser_check(script: Option<String>, on: Option<Value>) -> Result<BrowserState, String> {
    let script = script.unwrap_or_else(|| {
        "JSON.stringify({url:location.href,title:document.title||'',blank:!document.body,visualDefects:[]})".into()
    });
    with_tab(on, move |tab, _scope| {
        let raw = super::eval_string(tab, &script).unwrap_or_else(|| "{}".into());
        let page: Value = serde_json::from_str(&raw).unwrap_or_else(|_| json!({"raw": raw}));
        let signal_raw = super::eval_string(
            tab,
            "JSON.stringify({console:(window.__MCON__||[]),errors:(window.__MERR__||[]),network:(window.__MNET__||[])})",
        )
        .unwrap_or_else(|| "{}".into());
        let signal: Value = serde_json::from_str(&signal_raw).unwrap_or(Value::Null);
        let merged = merge_check_report(page, &signal)?;
        Ok(Some(merged))
    })
    .await
}

/// computer use 的页面窥探：轻量执行脚本并返回原始 JSON 字符串；标签页/会话不存在时返回 [PEEK_GONE]。
#[tauri::command]
pub async fn browser_peek(script: Option<String>, on: Option<Value>) -> Result<String, String> {
    let script = script.unwrap_or_else(|| "document.title".into());
    let scope = super::scope::resolve(on.as_ref(), None)
        .map_err(|e| format!("[PEEK_GONE] {e}"))?;
    tauri::async_runtime::spawn_blocking(move || -> Result<String, String> {
        let _operation = scope
            .automation
            .operation
            .lock()
            .map_err(|_| "browser operation state poisoned")?;
        let tab = {
            let state = scope
                .automation
                .browser
                .lock()
                .map_err(|_| "browser state poisoned")?;
            state
                .session
                .as_ref()
                .map(|s| s.tab.clone())
                .ok_or_else(|| "[PEEK_GONE] 浏览器会话已关闭或未启动".to_string())?
        };
        let value = tab.evaluate(&script, true).map_err(|e| {
            let msg = e.to_string();
            if super::is_dead_browser(&msg) {
                format!("[PEEK_GONE] {msg}")
            } else {
                format!("browser_peek 求值失败：{msg}")
            }
        })?;
        match value.value {
            Some(Value::String(s)) => Ok(s),
            Some(other) => Ok(other.to_string()),
            None => Err("[PEEK_GONE] 页面未返回结果".into()),
        }
    })
    .await
    .map_err(|e| e.to_string())?
}

fn finalize_resolve_ref(selector: &str, node: u64, raw: Option<String>) -> Value {
    let parsed = raw
        .as_deref()
        .and_then(|text| serde_json::from_str::<Value>(text).ok())
        .filter(|v| v.get("refused").and_then(Value::as_bool).is_some());
    match parsed {
        Some(val) => val,
        None => json!({
            "selector": selector,
            "refused": true,
            "stale_ref": { "node": node, "why": "eval_failed", "was": selector }
        }),
    }
}

/// 把前端传来的 `[data-mnode="n"]` / `[data-mref="n"]` 引用解析到当前页面元素；
/// 元素已消失或页面求值异常时 fail-closed 返回 refused: true + stale_ref。
#[tauri::command]
pub async fn browser_resolve_ref(selector: String, on: Option<Value>) -> Result<Value, String> {
    let selector = selector.trim().to_string();
    if selector.is_empty() {
        return Ok(json!({
            "selector": selector,
            "refused": true,
            "stale_ref": { "node": 0, "why": "empty_selector", "was": "" }
        }));
    }
    let node = extract_ref_node(&selector);
    let scope = super::scope::resolve(on.as_ref(), None)?;
    tauri::async_runtime::spawn_blocking(move || -> Result<Value, String> {
        let _operation = scope
            .automation
            .operation
            .lock()
            .map_err(|_| "browser operation state poisoned")?;
        let tab = super::current_or_launch_tab(&scope)?;
        let sel_literal = serde_json::to_string(&selector).map_err(|e| e.to_string())?;
        let js = format!(
            r#"(()=>{{
const sel = {sel_literal};
const nodeNum = {node};
let el = null;
try {{ el = document.querySelector(sel); }} catch (e) {{ return JSON.stringify({{selector:sel, refused:true, stale_ref:{{node:nodeNum, why:'bad_selector', was:sel, detail:String(e)}}}}); }}
if (!el) return JSON.stringify({{selector:sel, refused:true, stale_ref:{{node:nodeNum, why:'element_gone', was:sel}}}});
const r = el.getBoundingClientRect();
if (r.width <= 0 && r.height <= 0) return JSON.stringify({{selector:sel, refused:true, stale_ref:{{node:nodeNum, why:'not_visible', was:sel}}}});
return JSON.stringify({{selector:sel, refused:false, found:true, text:String(el.innerText||el.textContent||'').slice(0,200), rect:{{x:r.x,y:r.y,width:r.width,height:r.height}}}});
}})()"#
        );
        let raw = super::eval_string(&tab, &js);
        Ok(finalize_resolve_ref(&selector, node, raw))
    })
    .await
    .map_err(|e| e.to_string())?
}

#[cfg(test)]
mod tests {
    use super::*;

    #[tokio::test]
    async fn browser_peek_returns_peek_gone_when_scope_missing_or_unlaunched() {
        let missing = browser_peek(None, Some(json!(999999))).await.unwrap_err();
        assert!(missing.starts_with("[PEEK_GONE]"), "missing={missing}");

        let page = super::super::scope::page("get", Some("peek-gone-test"), None, None).unwrap();
        let on = page.get("on").cloned();
        let err = browser_peek(Some("JSON.stringify({u:location.href})".into()), on.clone())
            .await
            .unwrap_err();
        assert!(err.starts_with("[PEEK_GONE]"), "unlaunched={err}");
        let _ = super::super::scope::page("release", Some("peek-gone-test"), on.as_ref(), None);
    }

    #[test]
    fn browser_check_merges_fields_in_place_and_preserves_metrics() {
        let page = json!({
            "url": "http://localhost:5173/",
            "interactiveNodes": 12,
            "bodyTextChars": 450,
            "styleFailures": ["overflow-x"],
            "visualDefects": []
        });
        let signal = json!({
            "console": [{"level": "error", "text": "ReferenceError: x"}],
            "errors": [],
            "network": [{"method": "GET", "urlPath": "/api/me", "status": 500}]
        });
        let merged_str = merge_check_report(page, &signal).unwrap();
        let merged: Value = serde_json::from_str(&merged_str).unwrap();
        assert_eq!(merged["interactiveNodes"], 12);
        assert_eq!(merged["bodyTextChars"], 450);
        assert_eq!(merged["styleFailures"][0], "overflow-x");
        assert_eq!(merged["healthy"], false);
        assert_eq!(merged["verdict"], "fail");
        assert_eq!(merged["consoleErrors"].as_array().unwrap().len(), 1);
        assert_eq!(merged["networkFailures"].as_array().unwrap().len(), 1);
    }

    #[test]
    fn browser_rpc_isolates_functions_by_scope_and_enforces_limits() {
        let h1 = 10001;
        let h2 = 10002;
        cleanup_scope(h1);
        cleanup_scope(h2);
        let (n1, is_new) = rpc_expose_for_scope(h1, Some("sign".into()), "x => x + 1".into()).unwrap();
        assert_eq!(n1, "sign");
        assert!(is_new);
        assert!(rpc_get_for_scope(h1, "sign").unwrap().is_some());
        assert!(rpc_get_for_scope(h2, "sign").unwrap().is_none());

        let oversized = "x".repeat(MAX_RPC_EXPR_BYTES + 1);
        assert!(rpc_expose_for_scope(h1, Some("big".into()), oversized).is_err());

        cleanup_scope(h1);
        assert!(rpc_list_for_scope(h1).unwrap().is_empty());
    }

    #[test]
    fn resolve_ref_extracts_real_node_and_fails_closed_on_eval_failure() {
        assert_eq!(extract_ref_node(r#"[data-mnode="42"]"#), 42);
        assert_eq!(extract_ref_node(r#"[data-mref="17"]"#), 17);
        let failed = finalize_resolve_ref(r#"[data-mnode="42"]"#, 42, None);
        assert_eq!(failed["refused"], true);
        assert_eq!(failed["stale_ref"]["node"], 42);
        assert_eq!(failed["stale_ref"]["why"], "eval_failed");

        let missing_refused = finalize_resolve_ref(r#"[data-mnode="9"]"#, 9, Some(r#"{"found":true}"#.into()));
        assert_eq!(missing_refused["refused"], true);
        assert_eq!(missing_refused["stale_ref"]["node"], 9);
    }

    #[tokio::test]
    async fn browser_probe_rejects_webpack_hook_and_search_instead_of_listing() {
        let err = browser_probe(
            Some("webpack_hook".into()),
            None, None, None, None, None, None, None, None, None, None,
            Some("sign".into()),
            None,
            None,
        )
        .await
        .err()
        .expect("webpack_hook must fail");
        assert!(err.contains("PROBE_UNSUPPORTED"), "err={err}");
    }
}
