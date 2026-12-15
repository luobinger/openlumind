//! HTTP 请求扩展与本地并发探测：从 net.rs 拆出的 RPC 命令。
//! 前端 0.14.32 的 HTTP 执行器已发送 options / session_id 并读取 final_url / set_cookies；
//! 重定向必须逐跳重新过 net_guard 校验（防 302 SSRF），并发探测只允许回环地址。

use std::collections::{HashMap, HashSet};
use std::net::IpAddr;
use std::time::Duration;

use futures_util::StreamExt;
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use tokio_util::bytes::Bytes;

use crate::net::{b64_decode_limited, decode_body_text, header_value, redirect_target, response_bytes_limited, MAX_BODY};

#[derive(Serialize)]
pub struct HttpResponse {
    status: u16,
    ok: bool,
    status_text: String,
    headers: HashMap<String, String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    redirect_location: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    redirect_url: Option<String>,
    /// 实际拿到响应的地址（跟随重定向后）；前端会话槽用它在正确的源下保存 Cookie。
    final_url: String,
    /// 每个 Set-Cookie 头的原样值，供前端身份会话槽逐条入库（reqwest 的 HeaderMap
    /// 迭代会把同名头折进 HashMap，拿不到多条，所以单独收一份数组）。
    set_cookies: Vec<String>,
    body: String,
    truncated: bool,
    content_type: String,
    body_encoding: String,
}

/// 前端 `http_request` 的扩展选项（camelCase 为主，同时兼容 snake_case 别名）。
#[derive(Debug, Clone, Deserialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct HttpRequestOptions {
    #[serde(alias = "body_hex")]
    body_hex: Option<String>,
    #[serde(alias = "body_b64")]
    body_b64: Option<String>,
    #[serde(alias = "follow_redirects")]
    follow_redirects: Option<bool>,
    impersonate: Option<String>,
    #[allow(dead_code)]
    #[serde(alias = "dissect_binary")]
    dissect_binary: Option<bool>,
}

const MAX_REQUEST_BODY: usize = 10 * 1024 * 1024;
const MAX_CONCURRENCY_BODY: usize = 1024 * 1024;
const MAX_REDIRECT_HOPS: usize = 5;

fn decode_hex_body(raw: &str, limit: usize) -> Result<Vec<u8>, String> {
    let mut out = Vec::new();
    let mut hi: Option<u8> = None;
    for b in raw.bytes() {
        if b.is_ascii_whitespace() {
            continue;
        }
        if !b.is_ascii() {
            return Err("body_hex 含非 ASCII 字符".into());
        }
        let nibble = match b {
            b'0'..=b'9' => b - b'0',
            b'a'..=b'f' => b - b'a' + 10,
            b'A'..=b'F' => b - b'A' + 10,
            _ => return Err(format!("body_hex 非法字节: {}", b as char)),
        };
        if let Some(h) = hi.take() {
            if out.len() >= limit {
                return Err(format!("请求体超过 {limit} 字节上限"));
            }
            out.push((h << 4) | nibble);
        } else {
            hi = Some(nibble);
        }
    }
    if hi.is_some() {
        return Err("body_hex 长度必须为偶数（每字节两位十六进制）".into());
    }
    Ok(out)
}

fn url_origin(url: &reqwest::Url) -> (String, String, u16) {
    let scheme = url.scheme().to_ascii_lowercase();
    let host = url
        .host_str()
        .unwrap_or("")
        .trim_matches(['[', ']'])
        .to_ascii_lowercase();
    let port = url.port_or_known_default().unwrap_or(0);
    (scheme, host, port)
}

fn is_same_origin(a: &reqwest::Url, b: &reqwest::Url) -> bool {
    url_origin(a) == url_origin(b)
}

fn should_strip_credentials(prev: &reqwest::Url, next: &reqwest::Url) -> bool {
    !is_same_origin(prev, next)
        || (prev.scheme().eq_ignore_ascii_case("https")
            && next.scheme().eq_ignore_ascii_case("http"))
}

fn is_sensitive_auth_header(name: &str) -> bool {
    name.eq_ignore_ascii_case("authorization")
        || name.eq_ignore_ascii_case("proxy-authorization")
        || name.eq_ignore_ascii_case("cookie")
        || name.eq_ignore_ascii_case("x-auth-token")
        || name.eq_ignore_ascii_case("x-access-token")
        || name.eq_ignore_ascii_case("x-api-key")
}

fn next_redirect_policy(
    current: crate::net_guard::EgressPolicy,
    target: &crate::net_guard::ValidatedTarget,
) -> crate::net_guard::EgressPolicy {
    if current == crate::net_guard::EgressPolicy::PublicOnly
        || target.addrs.is_empty()
        || !target.addrs.iter().all(|a| a.ip().is_loopback())
    {
        crate::net_guard::EgressPolicy::PublicOnly
    } else {
        crate::net_guard::EgressPolicy::AllowLoopback
    }
}

fn ensure_all_loopback(target: &crate::net_guard::ValidatedTarget) -> Result<(), String> {
    if target.addrs.is_empty() || !target.addrs.iter().all(|a| a.ip().is_loopback()) {
        return Err(format!(
            "local_concurrency_qa 只允许本机回环地址（{} 解析结果包含非回环 IP）",
            target.host
        ));
    }
    Ok(())
}

/// 请求头里用户显式给的值永远优先；impersonate 只补浏览器常见默认头并启用对应 UA。
///
/// 这层不做 TLS 指纹伪装（reqwest 的握手固定走 rustls），但足以通过只检查 UA / 头顺序的
/// 端点；需要一个真正浏览器指纹时仍应走 browser 工具。
fn impersonation_defaults(kind: &str) -> Option<(&'static str, Vec<(&'static str, &'static str)>)> {
    match kind.trim().to_ascii_lowercase().as_str() {
        "chrome" => Some((
            "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36",
            vec![
                ("Accept", "text/html,application/xhtml+xml,application/xml;q=0.9,image/avif,image/webp,*/*;q=0.8"),
                ("Accept-Language", "zh-CN,zh;q=0.9,en;q=0.8"),
                ("sec-ch-ua", "\"Chromium\";v=\"131\", \"Google Chrome\";v=\"131\", \"Not-A.Brand\";v=\"24\""),
                ("sec-ch-ua-mobile", "?0"),
                ("sec-ch-ua-platform", "\"macOS\""),
            ],
        )),
        "firefox" => Some((
            "Mozilla/5.0 (Macintosh; Intel Mac OS X 10.15; rv:133.0) Gecko/20100101 Firefox/133.0",
            vec![
                ("Accept", "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8"),
                ("Accept-Language", "zh-CN,zh;q=0.9,en;q=0.8"),
            ],
        )),
        "safari" => Some((
            "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.1 Safari/605.1.15",
            vec![
                ("Accept", "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8"),
                ("Accept-Language", "zh-CN,zh;q=0.9,en;q=0.8"),
            ],
        )),
        _ => None,
    }
}

fn header_present(headers: &HashMap<String, String>, name: &str) -> bool {
    headers.keys().any(|k| k.eq_ignore_ascii_case(name))
}

/// Call any HTTP API. `method` = GET/POST/PUT/PATCH/DELETE/HEAD. Optional headers
/// and request body. Returns status + headers + body (text, truncated to 5 MB).
///
/// 前端 0.14.32 的 HTTP 执行器会传 `options`（二进制 body / 重定向 / UA 伪装）与
/// `session_id`，并把响应里的 `set_cookies` + `final_url` 用于身份会话槽同步。
/// 重定向跟随必须先重新走 net_guard 校验再发下一跳，不能交给 reqwest 自动跟随，
/// 否则一个 302 就能把本机回环请求弹到内网或云元数据地址（SSRF）。
#[tauri::command]
pub async fn http_request(
    method: String,
    url: String,
    headers: Option<HashMap<String, String>>,
    body: Option<String>,
    timeout_secs: Option<u64>,
    proxy_url: Option<String>,
    follow_system_proxy: Option<bool>,
    proxy: Option<String>,
    session_id: Option<String>,
    options: Option<HttpRequestOptions>,
) -> Result<HttpResponse, String> {
    let _ = session_id;
    let m = method.trim().to_uppercase();
    let mut method = reqwest::Method::from_bytes(m.as_bytes())
        .map_err(|_| format!("不支持的 HTTP 方法: {m}"))?;
    let to = timeout_secs.unwrap_or(30).clamp(1, 120);

    let opts = options.unwrap_or_default();
    let follow_redirects = opts.follow_redirects.unwrap_or(false);
    let raw_body = body.map(|b| {
        if b.len() > MAX_REQUEST_BODY {
            Err(format!("请求体超过 {MAX_REQUEST_BODY} 字节上限"))
        } else {
            Ok(b.into_bytes())
        }
    }).transpose()?;
    let mut request_body: Option<Vec<u8>> = if let Some(hex) = opts.body_hex.as_deref().filter(|s| !s.is_empty()) {
        Some(decode_hex_body(hex, MAX_REQUEST_BODY)?)
    } else if let Some(b64) = opts.body_b64.as_deref().filter(|s| !s.is_empty()) {
        Some(b64_decode_limited(b64, MAX_REQUEST_BODY)?)
    } else {
        raw_body
    };

    let mut user_headers = headers.unwrap_or_default();
    let mut defaults: Vec<(&'static str, &'static str)> = Vec::new();
    let mut default_ua = "OpenLumind-Agent/1.0";
    if let Some(kind) = opts.impersonate.as_deref() {
        if let Some((ua, extra)) = impersonation_defaults(kind) {
            default_ua = ua;
            defaults.extend(extra);
        }
    }
    if !header_present(&user_headers, "user-agent") {
        user_headers.insert("User-Agent".into(), default_ua.into());
    }
    for (k, v) in defaults {
        if !header_present(&user_headers, k) {
            user_headers.insert(k.to_string(), v.to_string());
        }
    }

    let proxy = crate::proxy::outbound_proxy(
        proxy.or(proxy_url).as_deref(),
        follow_system_proxy.unwrap_or(false),
    )?;
    let mut current_url = url;
    let mut hops = 0usize;
    let mut redirect_cookies: Vec<String> = Vec::new();
    let mut visited: HashSet<String> = HashSet::new();
    let mut egress_policy = crate::net_guard::EgressPolicy::AllowLoopback;
    let total_budget = Duration::from_secs(to);
    let deadline = tokio::time::Instant::now() + total_budget;

    loop {
        let remaining = deadline.saturating_duration_since(tokio::time::Instant::now());
        if remaining.is_zero() {
            return Err(format!("HTTP 请求超时（总预算 {to} 秒已耗尽）"));
        }
        let target = tokio::time::timeout(
            remaining,
            crate::net_guard::resolve_and_validate(&current_url, egress_policy),
        )
        .await
        .map_err(|_| format!("HTTP 请求超时（总预算 {to} 秒已耗尽）"))??;
        if !visited.insert(target.url.as_str().to_string()) {
            return Err(format!("检测到重定向环路: {}", target.url));
        }
        egress_policy = next_redirect_policy(egress_policy, &target);

        let remaining = deadline.saturating_duration_since(tokio::time::Instant::now());
        if remaining.is_zero() {
            return Err(format!("HTTP 请求超时（总预算 {to} 秒已耗尽）"));
        }
        let client = crate::net_guard::build_proxy_pinned_client(
            &target,
            remaining,
            proxy.as_deref(),
        )?;
        let mut req = client.request(method.clone(), target.url.clone());
        for (k, v) in &user_headers {
            if k.eq_ignore_ascii_case("host") || k.eq_ignore_ascii_case("content-length") {
                continue;
            }
            req = req.header(k.as_str(), v.as_str());
        }
        if let Some(bytes) = &request_body {
            req = req.body(bytes.clone());
        }

        let resp = tokio::time::timeout(remaining, req.send())
            .await
            .map_err(|_| format!("HTTP 请求超时（总预算 {to} 秒已耗尽）"))?
            .map_err(|e| {
                if e.is_timeout() {
                    format!("HTTP 请求超时（总预算 {to} 秒已耗尽）: {e}")
                } else {
                    e.to_string()
                }
            })?;
        let status = resp.status();
        let redirect_location = header_value(resp.headers(), reqwest::header::LOCATION);
        let next_url = redirect_target(&target.url, redirect_location.as_deref());
        if follow_redirects && status.is_redirection() && next_url.is_some() && hops < MAX_REDIRECT_HOPS {
            let next = next_url.clone().unwrap();
            if let Ok(parsed) = reqwest::Url::parse(&next) {
                if matches!(parsed.scheme(), "http" | "https") {
                    if visited.contains(parsed.as_str()) {
                        return Err(format!("检测到重定向环路: {parsed}"));
                    }
                    let downgraded_to_get = (matches!(status.as_u16(), 301 | 302 | 303)
                        && method != reqwest::Method::GET
                        && method != reqwest::Method::HEAD)
                        || (status.as_u16() == 303 && method != reqwest::Method::GET);
                    if downgraded_to_get {
                        method = reqwest::Method::GET;
                        request_body = None;
                        user_headers.retain(|k, _| {
                            !k.eq_ignore_ascii_case("content-type")
                                && !k.eq_ignore_ascii_case("content-encoding")
                        });
                    }
                    if should_strip_credentials(&target.url, &parsed) {
                        user_headers.retain(|k, _| !is_sensitive_auth_header(k));
                    }
                    if is_same_origin(&target.url, &parsed) {
                        for value in resp.headers().get_all(reqwest::header::SET_COOKIE).iter() {
                            if let Ok(s) = value.to_str() {
                                redirect_cookies.push(s.to_string());
                            }
                        }
                    } else {
                        redirect_cookies.clear();
                    }
                    current_url = next;
                    hops += 1;
                    continue;
                }
            }
        }

        let content_type = resp
            .headers()
            .get(reqwest::header::CONTENT_TYPE)
            .and_then(|v| v.to_str().ok())
            .unwrap_or("")
            .to_string();
        let redirect_url = redirect_target(&target.url, redirect_location.as_deref());
        let final_url = target.url.to_string();
        let mut set_cookies = redirect_cookies;
        for value in resp.headers().get_all(reqwest::header::SET_COOKIE).iter() {
            if let Ok(s) = value.to_str() {
                set_cookies.push(s.to_string());
            }
        }
        let mut hmap = HashMap::new();
        for (k, v) in resp.headers().iter() {
            if let Ok(s) = v.to_str() {
                hmap.entry(k.as_str().to_string())
                    .and_modify(|old: &mut String| {
                        old.push('\n');
                        old.push_str(s);
                    })
                    .or_insert_with(|| s.to_string());
            }
        }

        let mut buf: Vec<u8> = Vec::new();
        let mut truncated = false;
        let mut stream = resp.bytes_stream();
        loop {
            let remaining = deadline.saturating_duration_since(tokio::time::Instant::now());
            if remaining.is_zero() {
                return Err(format!("HTTP 请求超时（总预算 {to} 秒已耗尽）"));
            }
            let next_chunk = tokio::time::timeout(remaining, stream.next())
                .await
                .map_err(|_| format!("HTTP 请求超时（总预算 {to} 秒已耗尽）"))?;
            let Some(chunk) = next_chunk else {
                break;
            };
            let chunk = chunk.map_err(|e| e.to_string())?;
            if buf.len() + chunk.len() > MAX_BODY {
                let take = MAX_BODY.saturating_sub(buf.len());
                buf.extend_from_slice(&chunk[..take]);
                truncated = true;
                break;
            }
            buf.extend_from_slice(&chunk);
        }
        let (body_text, body_encoding) = decode_body_text(buf, &content_type);

        return Ok(HttpResponse {
            status: status.as_u16(),
            ok: status.is_success(),
            status_text: status.canonical_reason().unwrap_or("").to_string(),
            headers: hmap,
            redirect_location,
            redirect_url,
            final_url,
            set_cookies,
            body: body_text,
            truncated,
            content_type,
            body_encoding,
        });
    }
}

#[derive(Serialize)]
struct ConcurrencySample {
    status: u16,
    #[serde(rename = "bodyPreview")]
    body_preview: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    error: Option<String>,
    #[serde(rename = "sentAtUs")]
    sent_at_us: u64,
}

fn json_business_success(body: &str) -> bool {
    match serde_json::from_str::<Value>(body) {
        Ok(Value::Object(map)) => !matches!(map.get("ok"), Some(Value::Bool(false)))
            && !matches!(map.get("success"), Some(Value::Bool(false))),
        _ => true,
    }
}

/// 本地回环并发一致性 QA：同时发出 count 个请求，统计 2xx / 业务成功 / 软拒绝与响应差异。
/// 只接受 loopback，避免被当成对任意主机的并发压测工具。
#[tauri::command]
pub async fn local_concurrency_qa(
    method: String,
    url: String,
    headers: Option<HashMap<String, String>>,
    body: Option<String>,
    count: Option<u32>,
    timeout_secs: Option<u64>,
    last_byte_sync: Option<bool>,
) -> Result<Value, String> {
    let parsed = reqwest::Url::parse(&url).map_err(|e| format!("无效的 URL: {e}"))?;
    let host = parsed.host_str().ok_or_else(|| "URL 缺少主机名".to_string())?;
    let is_loopback = host.eq_ignore_ascii_case("localhost")
        || host
            .trim_matches(['[', ']'])
            .parse::<IpAddr>()
            .map(|ip| ip.is_loopback())
            .unwrap_or(false);
    if !is_loopback {
        return Err("local_concurrency_qa 只允许本机回环地址（127.0.0.1 / localhost / ::1）".into());
    }
    let total = count.unwrap_or(10).clamp(2, 32) as usize;
    let m = method.trim().to_uppercase();
    let method = reqwest::Method::from_bytes(m.as_bytes())
        .map_err(|_| format!("不支持的 HTTP 方法: {m}"))?;
    let shared_body: Option<Bytes> = match body {
        Some(b) => {
            if b.len() > MAX_CONCURRENCY_BODY {
                return Err(format!(
                    "并发探测请求体超过 {MAX_CONCURRENCY_BODY} 字节上限"
                ));
            }
            Some(Bytes::from(b))
        }
        None => None,
    };
    let target = crate::net_guard::resolve_and_validate(
        &url,
        crate::net_guard::EgressPolicy::AllowLoopback,
    )
    .await?;
    ensure_all_loopback(&target)?;
    let timeout = Duration::from_secs(timeout_secs.unwrap_or(30).clamp(1, 120));
    let client = crate::net_guard::build_pinned_client(&target, timeout)?;
    let filtered_headers: Vec<(String, String)> = headers
        .unwrap_or_default()
        .into_iter()
        .filter(|(k, _)| {
            !k.eq_ignore_ascii_case("host") && !k.eq_ignore_ascii_case("content-length")
        })
        .collect();
    let headers = std::sync::Arc::new(filtered_headers);
    let barrier = std::sync::Arc::new(tokio::sync::Barrier::new(total + 1));
    let origin = std::time::Instant::now();

    let mut tasks = Vec::with_capacity(total);
    for _ in 0..total {
        let client = client.clone();
        let target_url = target.url.clone();
        let method = method.clone();
        let headers = headers.clone();
        let body = shared_body.clone();
        let barrier = barrier.clone();
        tasks.push(tokio::spawn(async move {
            barrier.wait().await;
            let sent_at_us = origin.elapsed().as_micros() as u64;
            let mut req = client.request(method, target_url);
            for (k, v) in headers.iter() {
                req = req.header(k.as_str(), v.as_str());
            }
            if let Some(b) = body {
                req = req.body(b);
            }
            match req.send().await {
                Ok(resp) => {
                    let status = resp.status().as_u16();
                    let content_type = resp.headers().get(reqwest::header::CONTENT_TYPE)
                        .and_then(|v| v.to_str().ok()).unwrap_or("").to_string();
                    let bytes = response_bytes_limited(resp, 64 * 1024, "并发探测")
                        .await
                        .unwrap_or_default();
                    let (text, _) = decode_body_text(bytes, &content_type);
                    let body_preview: String = text.chars().take(4096).collect();
                    ConcurrencySample { status, body_preview, error: None, sent_at_us }
                }
                Err(e) => ConcurrencySample {
                    status: 0,
                    body_preview: String::new(),
                    error: Some(e.to_string()),
                    sent_at_us,
                },
            }
        }));
    }
    barrier.wait().await;
    let mut samples = Vec::with_capacity(total);
    for task in tasks {
        samples.push(task.await.map_err(|e| format!("并发任务失败: {e}"))?);
    }

    let mut status_counts: std::collections::BTreeMap<String, usize> = std::collections::BTreeMap::new();
    let mut http2xx = 0usize;
    let mut business_success = 0usize;
    let mut distinct_bodies = std::collections::HashSet::new();
    let mut min_sent = u64::MAX;
    let mut max_sent = 0u64;
    for sample in &samples {
        *status_counts.entry(sample.status.to_string()).or_insert(0) += 1;
        min_sent = min_sent.min(sample.sent_at_us);
        max_sent = max_sent.max(sample.sent_at_us);
        distinct_bodies.insert(sample.body_preview.clone());
        if (200..300).contains(&sample.status) {
            http2xx += 1;
            if json_business_success(&sample.body_preview) {
                business_success += 1;
            }
        }
    }
    let dispatch_window = if samples.is_empty() { 0 } else { max_sent - min_sent };
    let soft_deny = http2xx.saturating_sub(business_success);
    let sync_mode = if last_byte_sync.unwrap_or(false) {
        "barrier_burst_no_tcp_last_byte"
    } else {
        "barrier_burst"
    };
    Ok(json!({
        "ok": true,
        "count": samples.len(),
        "syncMode": sync_mode,
        "lastByteSyncSupported": false,
        "dispatchWindowUs": dispatch_window,
        "statusCounts": status_counts,
        "http2xxCount": http2xx,
        "businessSuccessCount": business_success,
        "softDenyCount": soft_deny,
        "distinctBodyCount": distinct_bodies.len(),
        "samples": samples,
    }))
}

#[cfg(test)]
mod http_extension_tests {
    use super::*;
    use tokio::io::{AsyncReadExt, AsyncWriteExt};

    fn hex_encode(bytes: &[u8]) -> String {
        bytes.iter().map(|b| format!("{b:02x}")).collect()
    }

    fn header_from_head(head: &str, name: &str) -> Option<String> {
        head.lines().find_map(|line| {
            let (k, v) = line.split_once(':')?;
            k.trim().eq_ignore_ascii_case(name).then(|| v.trim().to_string())
        })
    }

    /// 最小本地回环 HTTP 服务：按路径回固定响应，足够验证重定向、二进制请求体和并发统计。
    async fn spawn_loopback_server(expected: usize) -> (String, tokio::task::JoinHandle<()>) {
        let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        let addr = listener.local_addr().unwrap();
        let handle = tokio::spawn(async move {
            for _ in 0..expected {
                let Ok((mut socket, _)) = listener.accept().await else { break };
                let mut data = Vec::new();
                let mut buf = [0u8; 8192];
                let mut body_len = 0usize;
                let mut header_end = None;
                loop {
                    let n = socket.read(&mut buf).await.unwrap_or(0);
                    if n == 0 { break; }
                    data.extend_from_slice(&buf[..n]);
                    if header_end.is_none() {
                        if let Some(pos) = data.windows(4).position(|w| w == b"\r\n\r\n") {
                            let head = String::from_utf8_lossy(&data[..pos]);
                            body_len = header_from_head(&head, "content-length")
                                .and_then(|v| v.parse().ok()).unwrap_or(0);
                            header_end = Some(pos + 4);
                        }
                    }
                    if let Some(start) = header_end {
                        if data.len() >= start + body_len { break; }
                    }
                }
                let Some(start) = header_end else { continue };
                let head = String::from_utf8_lossy(&data[..start]);
                let path = head.lines().next().unwrap_or("").split_whitespace().nth(1).unwrap_or("/");
                let request_body = &data[start..data.len().min(start + body_len)];
                let response = match path {
                    "/echo" => {
                        let ua = header_from_head(&head, "user-agent").unwrap_or_default();
                        let payload = json!({"bodyHex": hex_encode(request_body), "userAgent": ua}).to_string();
                        format!("HTTP/1.1 200 OK\r\nContent-Type: application/json\r\nSet-Cookie: a=1; Path=/\r\nSet-Cookie: b=2; Path=/\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{}", payload.len(), payload)
                    }
                    "/redirect" => "HTTP/1.1 302 Found\r\nLocation: /final\r\nSet-Cookie: hop=1; Path=/\r\nContent-Length: 0\r\nConnection: close\r\n\r\n".to_string(),
                    "/final" => {
                        let body = "final";
                        format!("HTTP/1.1 200 OK\r\nContent-Type: text/plain\r\nSet-Cookie: end=1; Path=/\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{}", body.len(), body)
                    }
                    "/deny" => {
                        let body = "{\"ok\":false}";
                        format!("HTTP/1.1 200 OK\r\nContent-Type: application/json\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{}", body.len(), body)
                    }
                    _ => {
                        let body = "{\"ok\":true}";
                        format!("HTTP/1.1 200 OK\r\nContent-Type: application/json\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{}", body.len(), body)
                    }
                };
                let _ = socket.write_all(response.as_bytes()).await;
                let _ = socket.shutdown().await;
            }
        });
        (format!("http://{addr}"), handle)
    }

    #[test]
    fn decode_hex_body_parses_bytes_and_rejects_bad_input() {
        assert_eq!(decode_hex_body("00 01 ff", 3).unwrap(), vec![0u8, 1u8, 255u8]);
        assert!(decode_hex_body("abc", 10).is_err());
        assert!(decode_hex_body("zz", 10).is_err());
        assert!(decode_hex_body("0001", 1).is_err());
    }

    #[tokio::test]
    async fn http_request_sends_hex_body_and_returns_session_cookie_metadata() {
        let (base, server) = spawn_loopback_server(1).await;
        let mut headers = HashMap::new();
        headers.insert("X-Trace".into(), "t1".into());
        let options = HttpRequestOptions {
            body_hex: Some("0001ff".into()),
            impersonate: Some("chrome".into()),
            ..Default::default()
        };
        let resp = http_request(
            "POST".into(), format!("{base}/echo"), Some(headers), Some("ignored".into()),
            Some(5), None, None, None, Some("slot:user_a".into()), Some(options),
        ).await.unwrap();
        server.await.unwrap();
        assert_eq!(resp.status, 200);
        assert_eq!(resp.final_url, format!("{base}/echo"));
        assert_eq!(resp.set_cookies.len(), 2);
        assert!(resp.set_cookies.iter().any(|c| c.starts_with("a=1")));
        let parsed: Value = serde_json::from_str(&resp.body).unwrap();
        assert_eq!(parsed["bodyHex"], "0001ff");
        assert!(parsed["userAgent"].as_str().unwrap().contains("Chrome/"));
    }

    #[tokio::test]
    async fn http_request_follows_redirects_with_revalidation_and_collects_cookies() {
        let (base, server) = spawn_loopback_server(2).await;
        let options = HttpRequestOptions { follow_redirects: Some(true), ..Default::default() };
        let resp = http_request(
            "GET".into(), format!("{base}/redirect"), None, None,
            Some(5), None, None, None, None, Some(options),
        ).await.unwrap();
        server.await.unwrap();
        assert_eq!(resp.status, 200);
        assert_eq!(resp.body, "final");
        assert_eq!(resp.final_url, format!("{base}/final"));
        assert!(resp.set_cookies.iter().any(|c| c.starts_with("hop=1")));
        assert!(resp.set_cookies.iter().any(|c| c.starts_with("end=1")));
    }

    #[tokio::test]
    async fn http_request_without_follow_returns_redirect_location() {
        let (base, server) = spawn_loopback_server(1).await;
        let resp = http_request(
            "GET".into(), format!("{base}/redirect"), None, None,
            Some(5), None, None, None, None, None,
        ).await.unwrap();
        server.await.unwrap();
        assert_eq!(resp.status, 302);
        assert_eq!(resp.redirect_location.as_deref(), Some("/final"));
        assert_eq!(resp.redirect_url, Some(format!("{base}/final")));
    }

    #[tokio::test]
    async fn local_concurrency_qa_counts_business_success_and_rejects_remote_hosts() {
        assert!(local_concurrency_qa(
            "GET".into(), "http://example.com/".into(), None, None, Some(2), Some(1), None,
        ).await.is_err());
        let (base, server) = spawn_loopback_server(4).await;
        let result = local_concurrency_qa(
            "GET".into(), format!("{base}/ok"), None, None, Some(4), Some(5), Some(true),
        ).await.unwrap();
        server.await.unwrap();
        assert_eq!(result["count"], 4);
        assert_eq!(result["http2xxCount"], 4);
        assert_eq!(result["businessSuccessCount"], 4);
        assert_eq!(result["softDenyCount"], 0);
        assert_eq!(result["samples"].as_array().unwrap().len(), 4);

        let (base, server) = spawn_loopback_server(2).await;
        let denied = local_concurrency_qa(
            "POST".into(), format!("{base}/deny"), None, Some("x".into()), Some(2), Some(5), None,
        ).await.unwrap();
        server.await.unwrap();
        assert_eq!(denied["http2xxCount"], 2);
        assert_eq!(denied["businessSuccessCount"], 0);
        assert_eq!(denied["softDenyCount"], 2);
        assert_eq!(denied["lastByteSyncSupported"], false);
        assert_eq!(denied["syncMode"], "barrier_burst");
    }

    #[test]
    fn http_request_options_accepts_snake_case_aliases() {
        let opts: HttpRequestOptions = serde_json::from_str(
            r#"{"body_b64":"AAEC","body_hex":"0102","follow_redirects":true,"dissect_binary":true}"#,
        )
        .unwrap();
        assert_eq!(opts.body_b64.as_deref(), Some("AAEC"));
        assert_eq!(opts.body_hex.as_deref(), Some("0102"));
        assert_eq!(opts.follow_redirects, Some(true));
        assert_eq!(opts.dissect_binary, Some(true));
    }

    #[tokio::test]
    async fn http_request_sends_snake_case_body_b64_and_explicit_empty_body() {
        let (base, server) = spawn_loopback_server(2).await;
        let opts: HttpRequestOptions =
            serde_json::from_str(r#"{"body_b64":"AAEC"}"#).unwrap();
        let resp = http_request(
            "POST".into(),
            format!("{base}/echo"),
            None,
            None,
            Some(5),
            None,
            None,
            None,
            None,
            Some(opts),
        )
        .await
        .unwrap();
        let parsed: Value = serde_json::from_str(&resp.body).unwrap();
        assert_eq!(parsed["bodyHex"], "000102");

        let empty_resp = http_request(
            "POST".into(),
            format!("{base}/echo"),
            None,
            Some(String::new()),
            Some(5),
            None,
            None,
            None,
            None,
            None,
        )
        .await
        .unwrap();
        server.await.unwrap();
        let parsed_empty: Value = serde_json::from_str(&empty_resp.body).unwrap();
        assert_eq!(parsed_empty["bodyHex"], "");
    }

    #[test]
    fn public_initial_hop_downgrades_redirect_policy_and_blocks_loopback_bounce() {
        let public_target = crate::net_guard::validate_with_resolver(
            "https://public.example.test/start",
            crate::net_guard::EgressPolicy::AllowLoopback,
            |_, port| Ok(vec![std::net::SocketAddr::new("93.184.216.34".parse().unwrap(), port)]),
        )
        .unwrap();
        let policy = next_redirect_policy(
            crate::net_guard::EgressPolicy::AllowLoopback,
            &public_target,
        );
        assert_eq!(policy, crate::net_guard::EgressPolicy::PublicOnly);

        let bounce_v4 = crate::net_guard::validate_with_resolver(
            "http://127.0.0.1:8080/admin",
            policy,
            |_, port| Ok(vec![std::net::SocketAddr::new("127.0.0.1".parse().unwrap(), port)]),
        );
        assert!(bounce_v4.is_err());
        let bounce_v6 = crate::net_guard::validate_with_resolver(
            "http://[::1]:8080/admin",
            policy,
            |_, port| Ok(vec![std::net::SocketAddr::new("::1".parse().unwrap(), port)]),
        );
        assert!(bounce_v6.is_err());
    }

    #[test]
    fn https_to_http_downgrade_triggers_credential_stripping() {
        let https_url = reqwest::Url::parse("https://api.example.test/a").unwrap();
        let http_url = reqwest::Url::parse("http://api.example.test/b").unwrap();
        let same_https = reqwest::Url::parse("https://api.example.test/b").unwrap();
        assert!(should_strip_credentials(&https_url, &http_url));
        assert!(!should_strip_credentials(&https_url, &same_https));
    }

    #[tokio::test]
    async fn cross_origin_redirect_strips_sensitive_headers_downgrades_post_and_isolates_cookies() {
        let listener_b = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        let addr_b = listener_b.local_addr().unwrap();
        let listener_a = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        let addr_a = listener_a.local_addr().unwrap();

        let captured_b = std::sync::Arc::new(std::sync::Mutex::new(String::new()));
        let captured_b_srv = captured_b.clone();

        let srv_a = tokio::spawn(async move {
            let (mut socket, _) = listener_a.accept().await.unwrap();
            let mut buf = [0u8; 4096];
            let _ = socket.read(&mut buf).await;
            let resp = format!(
                "HTTP/1.1 302 Found\r\nLocation: http://{addr_b}/landing\r\nSet-Cookie: origin_a_secret=leak; Path=/\r\nContent-Length: 0\r\nConnection: close\r\n\r\n"
            );
            let _ = socket.write_all(resp.as_bytes()).await;
            let _ = socket.shutdown().await;
        });

        let srv_b = tokio::spawn(async move {
            let (mut socket, _) = listener_b.accept().await.unwrap();
            let mut buf = [0u8; 4096];
            let n = socket.read(&mut buf).await.unwrap_or(0);
            *captured_b_srv.lock().unwrap() = String::from_utf8_lossy(&buf[..n]).to_string();
            let body = "arrived";
            let resp = format!(
                "HTTP/1.1 200 OK\r\nContent-Type: text/plain\r\nSet-Cookie: origin_b=ok; Path=/\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{}",
                body.len(),
                body
            );
            let _ = socket.write_all(resp.as_bytes()).await;
            let _ = socket.shutdown().await;
        });

        let mut headers = HashMap::new();
        headers.insert("Authorization".into(), "Bearer super-secret".into());
        headers.insert("Proxy-Authorization".into(), "Basic proxy-secret".into());
        headers.insert("Cookie".into(), "session=secret".into());
        headers.insert("X-Auth-Token".into(), "auth-secret".into());
        headers.insert("X-Access-Token".into(), "access-secret".into());
        headers.insert("X-Api-Key".into(), "key-secret".into());
        headers.insert("Content-Type".into(), "application/json".into());
        headers.insert("Content-Encoding".into(), "gzip".into());
        headers.insert("X-Trace".into(), "keep-me".into());

        let resp = http_request(
            "POST".into(),
            format!("http://{addr_a}/start"),
            Some(headers),
            Some(r#"{"x":1}"#.into()),
            Some(5),
            None,
            None,
            None,
            None,
            Some(HttpRequestOptions {
                follow_redirects: Some(true),
                ..Default::default()
            }),
        )
        .await
        .unwrap();
        srv_a.await.unwrap();
        srv_b.await.unwrap();

        assert_eq!(resp.status, 200);
        assert_eq!(resp.body, "arrived");
        assert_eq!(resp.final_url, format!("http://{addr_b}/landing"));
        assert_eq!(resp.set_cookies, vec!["origin_b=ok; Path=/".to_string()]);

        let req_b = captured_b.lock().unwrap().clone();
        assert!(req_b.starts_with("GET /landing "), "{req_b}");
        let req_b_lower = req_b.to_ascii_lowercase();
        for stripped in [
            "authorization:",
            "proxy-authorization:",
            "cookie:",
            "x-auth-token:",
            "x-access-token:",
            "x-api-key:",
            "content-type:",
            "content-encoding:",
        ] {
            assert!(!req_b_lower.contains(stripped), "header {stripped} leaked cross-origin: {req_b}");
        }
        assert!(req_b_lower.contains("x-trace: keep-me"), "{req_b}");
    }

    #[tokio::test]
    async fn redirect_loop_and_total_budget_timeout_fail_closed() {
        let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        let addr = listener.local_addr().unwrap();
        let srv = tokio::spawn(async move {
            for _ in 0..2 {
                let Ok((mut socket, _)) = listener.accept().await else { break };
                let mut buf = [0u8; 2048];
                let n = socket.read(&mut buf).await.unwrap_or(0);
                let head = String::from_utf8_lossy(&buf[..n]);
                let path = head.lines().next().unwrap_or("").split_whitespace().nth(1).unwrap_or("/");
                let next = if path == "/a" { "/b" } else { "/a" };
                let resp = format!(
                    "HTTP/1.1 302 Found\r\nLocation: {next}\r\nContent-Length: 0\r\nConnection: close\r\n\r\n"
                );
                let _ = socket.write_all(resp.as_bytes()).await;
                let _ = socket.shutdown().await;
            }
        });
        let err = http_request(
            "GET".into(),
            format!("http://{addr}/a"),
            None,
            None,
            Some(5),
            None,
            None,
            None,
            None,
            Some(HttpRequestOptions {
                follow_redirects: Some(true),
                ..Default::default()
            }),
        )
        .await
        .err()
        .expect("redirect loop should fail");
        srv.await.unwrap();
        assert!(err.contains("环路"), "{err}");

        // Total timeout budget across 2 hops (timeout = 1s, each hop sleeps 650ms)
        let listener2 = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        let addr2 = listener2.local_addr().unwrap();
        let srv2 = tokio::spawn(async move {
            for i in 0..2 {
                let Ok((mut socket, _)) = listener2.accept().await else { break };
                let mut buf = [0u8; 2048];
                let _ = socket.read(&mut buf).await;
                tokio::time::sleep(Duration::from_millis(650)).await;
                let resp = if i == 0 {
                    "HTTP/1.1 302 Found\r\nLocation: /slow2\r\nContent-Length: 0\r\nConnection: close\r\n\r\n"
                } else {
                    "HTTP/1.1 200 OK\r\nContent-Length: 2\r\nConnection: close\r\n\r\nok"
                };
                let _ = socket.write_all(resp.as_bytes()).await;
                let _ = socket.shutdown().await;
            }
        });
        let timeout_err = http_request(
            "GET".into(),
            format!("http://{addr2}/slow1"),
            None,
            None,
            Some(1),
            None,
            None,
            None,
            None,
            Some(HttpRequestOptions {
                follow_redirects: Some(true),
                ..Default::default()
            }),
        )
        .await
        .err()
        .expect("redirect chain exceeding total budget should time out");
        let _ = srv2.await;
        assert!(timeout_err.contains("超时"), "{timeout_err}");
    }

    #[tokio::test]
    async fn local_concurrency_qa_enforces_resolved_loopback_body_cap_and_filters_headers() {
        let spoofed_localhost = crate::net_guard::validate_with_resolver(
            "http://localhost:8080/test",
            crate::net_guard::EgressPolicy::AllowLoopback,
            |_, port| Ok(vec![std::net::SocketAddr::new("93.184.216.34".parse().unwrap(), port)]),
        )
        .unwrap();
        assert!(ensure_all_loopback(&spoofed_localhost).is_err());

        let too_big = "a".repeat(MAX_CONCURRENCY_BODY + 1);
        let err = local_concurrency_qa(
            "POST".into(),
            "http://127.0.0.1:9/test".into(),
            None,
            Some(too_big),
            Some(2),
            Some(1),
            Some(true),
        )
        .await
        .unwrap_err();
        assert!(err.contains("上限"), "{err}");

        let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        let addr = listener.local_addr().unwrap();
        let seen_heads = std::sync::Arc::new(std::sync::Mutex::new(Vec::new()));
        let seen_srv = seen_heads.clone();
        let srv = tokio::spawn(async move {
            for _ in 0..2 {
                let Ok((mut socket, _)) = listener.accept().await else { break };
                let mut buf = [0u8; 4096];
                let n = socket.read(&mut buf).await.unwrap_or(0);
                seen_srv.lock().unwrap().push(String::from_utf8_lossy(&buf[..n]).to_string());
                let _ = socket.write_all(b"HTTP/1.1 200 OK\r\nContent-Length: 11\r\nConnection: close\r\n\r\n{\"ok\":true}").await;
                let _ = socket.shutdown().await;
            }
        });
        let mut h = HashMap::new();
        h.insert("Host".into(), "evil.example.com".into());
        h.insert("Content-Length".into(), "9999".into());
        h.insert("X-Probe".into(), "ok".into());
        let res = local_concurrency_qa(
            "POST".into(),
            format!("http://{addr}/test"),
            Some(h),
            Some("abc".into()),
            Some(2),
            Some(5),
            Some(true),
        )
        .await
        .unwrap();
        srv.await.unwrap();
        assert_eq!(res["syncMode"], "barrier_burst_no_tcp_last_byte");
        assert_eq!(res["lastByteSyncSupported"], false);
        for head in seen_heads.lock().unwrap().iter() {
            let lower = head.to_ascii_lowercase();
            assert!(!lower.contains("host: evil.example.com"), "{head}");
            assert!(!lower.contains("content-length: 9999"), "{head}");
            assert!(lower.contains("x-probe: ok"), "{head}");
        }
    }
}
