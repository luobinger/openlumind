//! 浏览器页面探针与页面签名函数调用。
//! 前端 browser_probe / browser_rpc 的命令名早已写死，壳里缺实现；这里用当前标签页的
//! 页面上下文实现探针（fetch/XHR 命中、触发条件、签名头检查）和函数调用。

use std::collections::HashMap;
use std::sync::{LazyLock, Mutex};

use serde_json::{json, Value};

use super::{with_tab, BrowserState};

static RPC_FUNCTIONS: LazyLock<Mutex<HashMap<String, String>>> =
    LazyLock::new(|| Mutex::new(HashMap::new()));

static PROBE_SEQ: std::sync::atomic::AtomicU64 = std::sync::atomic::AtomicU64::new(1);

fn opt_string(value: Option<String>) -> Option<String> {
    value.map(|s| s.trim().to_string()).filter(|s| !s.is_empty())
}

/// 页面探针：在页面里挂 fetch/XHR 钩子，按 urlPattern/xhrUrl 记录命中、调用栈、
/// 可选触发表达式与签名请求头；op=list 查看命中，op=clear/remove 清理。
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
    let op = op.unwrap_or_default().to_ascii_lowercase();
    with_tab(on, move |tab, _scope| {
        if matches!(op.as_str(), "clear" | "reset" | "stop") {
            let _ = tab.evaluate(
                "window.__MPROBE__={rules:[],hits:[],next:1}; 'ok'",
                false,
            );
            return Ok(Some("已清空页面探针与命中记录。".into()));
        }
        if op == "remove" {
            let target = opt_string(id.clone());
            let Some(target) = target else {
                return Err("probe remove 需要 id".into());
            };
            let escaped = serde_json::to_string(&target).map_err(|e| e.to_string())?;
            let _ = tab.evaluate(
                &format!(
                    "(()=>{{const P=window.__MPROBE__||{{rules:[],hits:[]}};P.rules=P.rules.filter(r=>r.id!=={escaped});P.hits=P.hits.filter(h=>h.probeId!=={escaped});window.__MPROBE__=P;return 'ok';}})()"
                ),
                false,
            );
            return Ok(Some(format!("已移除探针 {target}。")));
        }
        let has_rule = opt_string(url_pattern.clone()).is_some()
            || opt_string(xhr_url.clone()).is_some()
            || opt_string(sign_header.clone()).is_some()
            || opt_string(trigger_expr.clone()).is_some();
        if op == "list" || op == "hits" || !has_rule {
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
        let id = opt_string(id.clone()).unwrap_or_else(|| {
            format!("p{}", PROBE_SEQ.fetch_add(1, std::sync::atomic::Ordering::SeqCst))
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
            "search": opt_string(search.clone()),
            "exposeRpc": opt_string(expose_rpc.clone()),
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
    const matchRule = (url, rule) => {{
      const pattern = rule.urlPattern || rule.xhrUrl;
      if (!pattern) return true;
      if (pattern === '*') return true;
      try {{ if (new RegExp(pattern, 'i').test(String(url))) return true; }} catch (_) {{}}
      return String(url).includes(String(pattern));
    }};
    const record = (url, method, headers) => {{
      const full = String(url || '');
      P.rules.forEach(rule => {{
        if (rule.maxHits && rule.hits >= rule.maxHits) return;
        if (!matchRule(full, rule)) return;
        const hit = {{ probeId: rule.id, url: full.slice(0, 500), method: String(method || 'GET').toUpperCase(), at: Date.now() }};
        if (rule.line) hit.line = rule.line;
        if (rule.column) hit.column = rule.column;
        if (rule.signHeader) {{
          const name = String(rule.signHeader).toLowerCase();
          hit.signHeader = name;
          hit.signHeaderPresent = Object.prototype.hasOwnProperty.call(headers || {{}}, name);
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
      const send = Xhr.prototype.send;
      Xhr.prototype.open = function(method, url) {{
        meta.set(this, {{ method, url: String(url || '') }});
        return open.apply(this, arguments);
      }};
      Xhr.prototype.send = function() {{
        try {{
          const m = meta.get(this) || {{}};
          record(m.url || '', m.method || 'GET', {{}});
        }} catch (_) {{}}
        return send.apply(this, arguments);
      }};
    }}
  }}
  return 'armed:' + c.id;
}} catch (e) {{ return 'error:' + String(e); }}
}})()"#
        );
        let _ = tab.evaluate(&script, false);
        Ok(Some(format!("已添加页面探针 #{id}（等待匹配请求）。")))
    })
    .await
}

/// 页面签名函数调用：expose 保存表达式，call 用给定参数在页面里求值，
/// list 列出已保存函数，clear/stop 清空。
#[tauri::command]
pub async fn browser_rpc(
    op: Option<String>,
    name: Option<String>,
    expression: Option<String>,
    args: Option<Vec<Value>>,
    port: Option<u16>,
    on: Option<Value>,
) -> Result<BrowserState, String> {
    let op = op.unwrap_or_default().to_ascii_lowercase();
    let _ = port;
    if matches!(op.as_str(), "clear" | "reset" | "stop") || matches!(op.as_str(), "list") && name.is_none() && expression.is_none() {
        if matches!(op.as_str(), "clear" | "reset" | "stop") {
            {
                let mut map = RPC_FUNCTIONS.lock().map_err(|_| "rpc state lock poisoned".to_string())?;
                map.clear();
            }
            return with_tab(on, move |tab, _scope| {
                let _ = tab.evaluate("window.__MRPC__ = {}; 'ok'", false);
                Ok(Some("已清空页面函数注册表。".into()))
            })
            .await;
        }
    }
    if op == "list" || op == "list_functions" {
        let names: Vec<String> = {
            let map = RPC_FUNCTIONS.lock().map_err(|_| "rpc state lock poisoned".to_string())?;
            let mut names: Vec<String> = map.keys().cloned().collect();
            names.sort();
            names
        };
        let message = if names.is_empty() {
            "还没有暴露的页面函数。".to_string()
        } else {
            format!("已暴露的页面函数 {} 个：{}", names.len(), names.join("、"))
        };
        return with_tab(on, move |_tab, _scope| Ok(Some(message.clone()))).await;
    }
    let expression = opt_string(expression);
    let name = opt_string(name);
    let call_like = matches!(op.as_str(), "call" | "invoke" | "run") || (expression.is_none() && name.is_some() && args.is_some());
    if call_like {
        let Some(target) = name else {
            return Err("rpc call 需要 name".into());
        };
        let expr = {
            let map = RPC_FUNCTIONS.lock().map_err(|_| "rpc state lock poisoned".to_string())?;
            map.get(&target).cloned()
        };
        let Some(expr) = expr else {
            return Err(format!("没有名为 {target} 的页面函数，先用 expose 暴露"));
        };
        let args_literal = serde_json::to_string(&args.unwrap_or_default()).map_err(|e| e.to_string())?;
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
        let raw = with_tab(on, move |tab, _scope| {
            let value = tab.evaluate(&script, true).ok().and_then(|v| v.value);
            let text = match value {
                Some(Value::String(s)) => s,
                Some(Value::Object(o)) => serde_json::to_string(&Value::Object(o)).unwrap_or_default(),
                Some(other) => other.to_string(),
                None => "{\"ok\":false,\"error\":\"页面没有返回结果\"}".to_string(),
            };
            Ok(Some(text))
        })
        .await?;
        return Ok(raw);
    }
    // 默认 treat as expose
    let Some(expression) = expression else {
        return with_tab(on, move |_tab, _scope| Ok(Some("rpc 需要 expression（expose）或 name+args（call）".into()))).await;
    };
    let (name, is_new) = {
        let mut map = RPC_FUNCTIONS.lock().map_err(|_| "rpc state lock poisoned".to_string())?;
        let name = name.unwrap_or_else(|| format!("fn{}", map.len() + 1));
        let is_new = !map.contains_key(&name);
        map.insert(name.clone(), expression);
        (name, is_new)
    };
    with_tab(on, move |_tab, _scope| {
        Ok(Some(format!(
            "已{}页面函数 {name}；可用 rpc(op=\"call\", name=\"{name}\", args=[...]) 调用。",
            if is_new { "暴露" } else { "更新" }
        )))
    })
    .await
}

/// 页面体检：执行前端给的检测脚本，并合并页面观察器里的控制台/网络异常，
/// 由后端统一给出健康结论（前后端两个 healthy 会互相打架）。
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
            "JSON.stringify({console:(window.__MCON__||[]),errors:(window.__MERR__||[]),network:(window.__MNETLOG__||[])})",
        )
        .unwrap_or_else(|| "{}".into());
        let signal: Value = serde_json::from_str(&signal_raw).unwrap_or(Value::Null);
        let mut console_lines = Vec::new();
        for entry in signal.get("console").and_then(Value::as_array).into_iter().flatten() {
            let level = entry.get("level").and_then(Value::as_str).unwrap_or("");
            if matches!(level, "error" | "warn") {
                console_lines.push(format!("[{level}] {}", entry.get("text").and_then(Value::as_str).unwrap_or("")));
            }
        }
        for entry in signal.get("errors").and_then(Value::as_array).into_iter().flatten() {
            let kind = entry.get("kind").and_then(Value::as_str).unwrap_or("error");
            let message = entry.get("message").and_then(Value::as_str).unwrap_or("");
            if !message.is_empty() && !console_lines.iter().any(|l| l.contains(message)) {
                console_lines.push(format!("[{kind}] {message}"));
            }
        }
        let mut network_lines = Vec::new();
        for entry in signal.get("network").and_then(Value::as_array).into_iter().flatten() {
            let status = entry.get("status").and_then(Value::as_u64).unwrap_or(0);
            if status == 0 || status >= 400 {
                network_lines.push(format!(
                    "{} {} -> {}",
                    entry.get("method").and_then(Value::as_str).unwrap_or("GET"),
                    entry.get("urlPath").and_then(Value::as_str).unwrap_or(""),
                    status
                ));
            }
        }
        let defects = page
            .get("visualDefects")
            .and_then(Value::as_array)
            .map(|v| v.len())
            .unwrap_or(0);
        let blank = page.get("blank").and_then(Value::as_bool).unwrap_or(false);
        let problems = defects + console_lines.len() + network_lines.len() + usize::from(blank);
        let mut out = vec![format!(
            "页面检查：{}",
            if problems == 0 { "通过".to_string() } else { format!("发现 {problems} 个问题") }
        )];
        if let Some(url) = page.get("url").and_then(Value::as_str) {
            out.push(format!("页面：{}", url));
        }
        if blank {
            out.push("页面为空白（about:blank 或无可见内容）。".into());
        }
        if defects > 0 {
            out.push(format!("视觉缺陷 {} 项：{}", defects, page.get("visualDefects").cloned().unwrap_or(Value::Null)));
        }
        if !network_lines.is_empty() {
            out.push(format!("网络异常 {} 条：\n{}", network_lines.len(), network_lines.join("\n")));
        }
        if !console_lines.is_empty() {
            out.push(format!("控制台错误/警告 {} 条：\n{}", console_lines.len(), console_lines.join("\n")));
        }
        if problems == 0 {
            out.push("没有发现视觉缺陷、网络错误或控制台错误。".into());
        }
        Ok(Some(out.join("\n")))
    })
    .await
}

/// computer use 的页面窥探：在自动化浏览器标签页里执行脚本并返回原始结果。
#[tauri::command]
pub async fn browser_peek(script: Option<String>, on: Option<Value>) -> Result<BrowserState, String> {
    let script = script.unwrap_or_else(|| "document.title".into());
    with_tab(on, move |tab, _scope| {
        let value = tab
            .evaluate(&script, true)
            .map_err(|e| format!("browser_peek 求值失败：{e}"))?;
        let text = match value.value {
            Some(Value::String(s)) => s,
            Some(other) => other.to_string(),
            None => String::new(),
        };
        Ok(Some(text))
    })
    .await
}

/// 把前端传来的 `[data-mnode="n"]` / `[data-mref="n"]` 引用解析到当前页面元素；
/// 元素已消失时返回 refused + stale_ref，让上层提示「重新截图/查找」而不是点到别处。
#[tauri::command]
pub async fn browser_resolve_ref(selector: String, on: Option<Value>) -> Result<Value, String> {
    let selector = selector.trim().to_string();
    if selector.is_empty() {
        return Ok(json!({"selector": selector, "refused": false}));
    }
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
let el = null;
try {{ el = document.querySelector(sel); }} catch (e) {{ return JSON.stringify({{selector:sel, refused:true, stale_ref:{{node:0, why:'bad_selector', was:sel, detail:String(e)}}}}); }}
if (!el) return JSON.stringify({{selector:sel, refused:true, stale_ref:{{node:0, why:'element_gone', was:sel}}}});
const r = el.getBoundingClientRect();
if (r.width <= 0 && r.height <= 0) return JSON.stringify({{selector:sel, refused:true, stale_ref:{{node:0, why:'not_visible', was:sel}}}});
return JSON.stringify({{selector:sel, refused:false, found:true, text:String(el.innerText||el.textContent||'').slice(0,200), rect:{{x:r.x,y:r.y,width:r.width,height:r.height}}}});
}})()"#
        );
        let raw = super::eval_string(&tab, &js).unwrap_or_else(|| "{}".into());
        Ok(serde_json::from_str(&raw).unwrap_or_else(|_| json!({"selector": selector, "refused": false})))
    })
    .await
    .map_err(|e| e.to_string())?
}
