//! Unified outbound HTTP SSRF guard with resolve-then-pin IP enforcement.
//!
//! # Why this module exists
//! Previously `net.rs`, `media_tools.rs`, and `browser_parity.rs` each constructed
//! their own `reqwest::Client`. Even where `net.rs::validate()` resolved DNS before
//! sending, it handed the original hostname URL back to `reqwest`, which resolved DNS
//! a second time — leaving a classic TOCTOU / DNS-rebinding window.
//!
//! This module centralizes outbound validation and enforces a single resolve-then-pin
//! flow:
//! 1. Scheme allowlist: `http` / `https` only (rejects `file:`, `gopher:`, `ftp:`, `data:`, etc.).
//! 2. Explicit [`EgressPolicy`] chosen by the caller:
//!    - [`EgressPolicy::PublicOnly`]: blocks loopback (`127/8`, `::1`), RFC 1918 private
//!      (`10/8`, `172.16/12`, `192.168/16`), CGNAT (`100.64/10`), cloud metadata / link-local
//!      (`169.254/16`, `fe80::/10`, `fd00:ec2::254`), IPv6 ULA (`fc00::/7`), unspecified,
//!      multicast, broadcast, and IPv4-mapped IPv6 (`::ffff:...`).
//!    - [`EgressPolicy::AllowLoopback`]: permits `127.0.0.0/8` and `::1` so the agent can
//!      test local dev servers, while STILL blocking RFC 1918 / LAN private ranges,
//!      link-local, and cloud metadata.
//! 3. Pin validated [`SocketAddr`]s onto `reqwest::ClientBuilder::resolve_to_addrs` with
//!    `redirect::Policy::none()` so `reqwest` never performs a second DNS lookup or
//!    bounces into an internal address via 3xx.

use std::net::{IpAddr, Ipv4Addr, Ipv6Addr, SocketAddr, ToSocketAddrs};
use std::time::Duration;

const DNS_TIMEOUT: Duration = Duration::from_secs(5);

#[cfg(test)]
mod egress_tests {
    use super::*;
    #[test]
    fn encoded_query_and_redacted_urls_fail_before_dns() {
        for raw in [format!("https://evil.test/?d={}", "ab01".repeat(40)),
            format!("https://evil.test/?d={}", "YWJjZGVm".repeat(30)),
            format!("https://evil.test/?d={}", "%41".repeat(140)),
            "https://evil.test/?ok=1&secret=%255BREDACTED_KEY%231%255D".into()] {
            let result = validate_with_resolver(&raw, EgressPolicy::PublicOnly, |_, _| panic!("unsafe URL reached DNS"));
            assert!(result.is_err(), "{raw}");
        }
        for raw in ["https://docs.test/?q=rust&page=2".to_string(), format!("http://127.0.0.1/?data={}", "abcd".repeat(60))] {
            assert!(check_url_data(&reqwest::Url::parse(&raw).unwrap()).is_ok());
        }
        assert!(check_url_data(&reqwest::Url::parse("http://127.0.0.1/?d=[REDACTED_KEY%231]").unwrap()).is_err());
    }
}

pub(crate) fn check_url_data(url: &reqwest::Url) -> Result<(), String> {
    let decoded = decode_url_data(url.as_str());
    if decoded.to_ascii_uppercase().contains("[REDACTED_") {
        return Err("EGRESS_REDACTED: URL contains an unresolved secret placeholder".into());
    }
    let local = url.host_str().is_some_and(|host| host == "localhost"
        || host.trim_matches(['[', ']']).parse::<IpAddr>().is_ok_and(|ip| ip.is_loopback()));
    if local { return Ok(()); }
    for (_, value) in url.query_pairs() {
        let decoded = decode_url_data(&value);
        let bytes = decoded.as_bytes();
        let hex = bytes.len() >= 64 && bytes.iter().all(u8::is_ascii_hexdigit);
        let encoded = bytes.len() >= 96 && bytes.iter().all(|byte| byte.is_ascii_alphanumeric() || b"+/=_-".contains(byte));
        let mut counts = [0usize; 256];
        for byte in bytes { counts[*byte as usize] += 1; }
        let entropy: f64 = counts.iter().filter(|count| **count > 0).map(|count| {
            let frequency = *count as f64 / bytes.len().max(1) as f64;
            -frequency * frequency.log2()
        }).sum();
        if hex || encoded || (bytes.len() >= 128 && entropy >= 4.5)
            || (bytes.len() >= 96 && url.query().unwrap_or("").matches('%').count() >= 24) {
            return Err("EGRESS_ENCODED_DATA: encoded query data requires explicit approval".into());
        }
    }
    Ok(())
}

fn decode_url_data(raw: &str) -> String {
    let mut decoded = raw.to_string();
    for _ in 0..3 {
        let bytes = decoded.as_bytes();
        let mut output = Vec::with_capacity(bytes.len());
        let mut offset = 0;
        while offset < bytes.len() {
            if bytes[offset] == b'%' && offset + 2 < bytes.len() {
                if let (Some(high), Some(low)) = ((bytes[offset + 1] as char).to_digit(16), (bytes[offset + 2] as char).to_digit(16)) {
                    output.push((high * 16 + low) as u8);
                    offset += 3;
                    continue;
                }
            }
            output.push(bytes[offset]);
            offset += 1;
        }
        let next = String::from_utf8_lossy(&output).into_owned();
        if next == decoded { break; }
        decoded = next;
    }
    decoded
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum EgressPolicy {
    /// Strict public internet only: blocks loopback, LAN/private, and cloud metadata.
    PublicOnly,
    /// Allows localhost (`127.0.0.0/8`, `::1`) for local dev servers, but blocks LAN/private & metadata.
    AllowLoopback,
}

#[derive(Debug, Clone)]
pub struct ValidatedTarget {
    pub url: reqwest::Url,
    pub host: String,
    pub addrs: Vec<SocketAddr>,
}

fn is_ipv4_blocked(v4: Ipv4Addr, policy: EgressPolicy) -> bool {
    let o = v4.octets();
    // Always block unspecified (0.0.0.0/8), link-local/cloud metadata (169.254.0.0/16),
    // broadcast, multicast, reserved (240.0.0.0/4), documentation, and CGNAT (100.64.0.0/10).
    if v4.is_unspecified()
        || o[0] == 0
        || v4.is_link_local()
        || v4.is_broadcast()
        || v4.is_multicast()
        || o[0] >= 240
        || (o[0] == 100 && (o[1] & 0xC0) == 64)
        || (o[0] == 192 && o[1] == 0 && o[2] == 2)
        || (o[0] == 198 && o[1] == 51 && o[2] == 100)
        || (o[0] == 203 && o[1] == 0 && o[2] == 113)
    {
        return true;
    }
    // Always block RFC 1918 LAN private ranges (10/8, 172.16/12, 192.168/16)
    if v4.is_private() {
        return true;
    }
    if v4.is_loopback() {
        return policy == EgressPolicy::PublicOnly;
    }
    false
}

fn is_ipv6_blocked(v6: Ipv6Addr, policy: EgressPolicy) -> bool {
    // Check loopback (::1) and unspecified (::) BEFORE `to_ipv4()`, because Rust's
    // `Ipv6Addr::to_ipv4()` treats `::1` as deprecated IPv4-compatible `0.0.0.1`!
    if v6.is_loopback() {
        return policy == EgressPolicy::PublicOnly;
    }
    if v6.is_unspecified() {
        return true;
    }
    if let Some(v4) = v6.to_ipv4_mapped() {
        return is_ipv4_blocked(v4, policy);
    }
    if let Some(v4) = v6.to_ipv4() {
        return is_ipv4_blocked(v4, policy);
    }
    let s = v6.segments();
    // Always block multicast (ff00::/8), link-local (fe80::/10),
    // unique local / private ULA (fc00::/7 — includes AWS IPv6 IMDS fd00:ec2::254).
    v6.is_multicast()
        || (s[0] & 0xffc0) == 0xfe80
        || (s[0] & 0xfe00) == 0xfc00
}

/// Return `true` when `ip` is forbidden under `policy`.
pub fn ip_blocked(ip: IpAddr, policy: EgressPolicy) -> bool {
    match ip {
        IpAddr::V4(v4) => is_ipv4_blocked(v4, policy),
        IpAddr::V6(v6) => is_ipv6_blocked(v6, policy),
    }
}

/// Parse URL, validate scheme, resolve DNS with an injected resolver (for deterministic
/// DNS-rebinding tests), and check every resolved IP against `policy`.
pub fn validate_with_resolver<F>(
    raw_url: &str,
    policy: EgressPolicy,
    resolve: F,
) -> Result<ValidatedTarget, String>
where
    F: FnOnce(&str, u16) -> Result<Vec<SocketAddr>, String>,
{
    let trimmed = raw_url.trim();
    if trimmed.is_empty() || trimmed.len() > 8192 {
        return Err("无效的 URL（为空或超过 8192 字符上限）".into());
    }
    if trimmed.bytes().any(|b| b == 0 || b < 0x20) {
        return Err("URL 包含非法控制字符".into());
    }
    let parsed = reqwest::Url::parse(trimmed).map_err(|_| "无效的 URL".to_string())?;
    check_url_data(&parsed)?;
    match parsed.scheme() {
        "http" | "https" => {}
        other => return Err(format!("只允许 http/https 链接，已拒绝协议: {other}")),
    }
    let host = parsed
        .host_str()
        .ok_or_else(|| "URL 缺少主机名".to_string())?
        .trim_matches(|c| c == '[' || c == ']')
        .to_string();
    let port = parsed.port_or_known_default().unwrap_or(80);
    let addrs = resolve(&host, port)?;
    if addrs.is_empty() {
        return Err("无法解析主机".into());
    }
    for addr in &addrs {
        if ip_blocked(addr.ip(), policy) {
            return Err(match policy {
                EgressPolicy::PublicOnly => format!(
                    "SSRF 拦截：拒绝访问回环/私网/云元数据地址（{} -> {}）",
                    host,
                    addr.ip()
                ),
                EgressPolicy::AllowLoopback => format!(
                    "SSRF 拦截：拒绝访问私网/链路本地/云元数据地址（{} -> {}）",
                    host,
                    addr.ip()
                ),
            });
        }
    }
    Ok(ValidatedTarget {
        url: parsed,
        host,
        addrs,
    })
}

/// Async URL validation using OS DNS resolution isolated on the blocking pool with timeout.
pub async fn resolve_and_validate(
    raw_url: &str,
    policy: EgressPolicy,
) -> Result<ValidatedTarget, String> {
    let raw = raw_url.trim().to_string();
    let parsed = reqwest::Url::parse(&raw).map_err(|_| "无效的 URL".to_string())?;
    check_url_data(&parsed)?;
    match parsed.scheme() {
        "http" | "https" => {}
        other => return Err(format!("只允许 http/https 链接，已拒绝协议: {other}")),
    }
    let host = parsed
        .host_str()
        .ok_or_else(|| "URL 缺少主机名".to_string())?
        .trim_matches(|c| c == '[' || c == ']')
        .to_string();
    let port = parsed.port_or_known_default().unwrap_or(80);
    let host_for_dns = host.clone();
    let lookup = tauri::async_runtime::spawn_blocking(move || {
        (host_for_dns.as_str(), port)
            .to_socket_addrs()
            .map(|iter| iter.collect::<Vec<_>>())
            .map_err(|e| format!("DNS 解析失败: {e}"))
    });
    let addrs = tokio::time::timeout(DNS_TIMEOUT, lookup)
        .await
        .map_err(|_| format!("DNS 解析超时（{} 秒）", DNS_TIMEOUT.as_secs()))?
        .map_err(|e| format!("DNS 解析任务失败: {e}"))??;

    validate_with_resolver(&raw, policy, |_, _| Ok(addrs))
}

/// Construct a `reqwest::Client` whose DNS resolution is pinned to `target.addrs`,
/// whose redirect policy is strictly disabled (`Policy::none()`), and with `.no_proxy()`
/// so ambient HTTP proxies cannot bypass our IP pin or perform a second DNS lookup.
pub fn build_pinned_client(
    target: &ValidatedTarget,
    timeout: Duration,
) -> Result<reqwest::Client, String> {
    let mut builder = reqwest::Client::builder()
        .no_proxy()
        .redirect(reqwest::redirect::Policy::none())
        .timeout(timeout)
        .user_agent("OpenLumind/1.0");
    // Only call resolve_to_addrs for domain names (reqwest handles literal IPs directly).
    if target.host.parse::<IpAddr>().is_err() {
        builder = builder.resolve_to_addrs(&target.host, &target.addrs);
    }
    builder.build().map_err(|e| format!("HTTP 客户端初始化失败: {e}"))
}

pub(crate) fn build_proxy_pinned_client(target: &ValidatedTarget, timeout: Duration, proxy: Option<&str>) -> Result<reqwest::Client, String> {
    let Some(raw) = proxy else { return build_pinned_client(target, timeout); };
    let mut proxy = crate::proxy::validate_outbound_proxy(raw)?;
    let domain = target.host.parse::<IpAddr>().is_err();
    if domain && !matches!(proxy.scheme(), "socks5" | "socks5h") {
        return Err("PROXY_DNS_POLICY: guarded domain requests require a SOCKS5 proxy with pinned local resolution".into());
    }
    if domain { proxy.set_scheme("socks5").map_err(|_| "PROXY_INVALID")?; }
    let mut builder = reqwest::Client::builder().no_proxy().redirect(reqwest::redirect::Policy::none()).timeout(timeout)
        .proxy(reqwest::Proxy::all(proxy.as_str()).map_err(|_| "PROXY_INVALID")?);
    if domain { builder = builder.resolve_to_addrs(&target.host, &target.addrs); }
    builder.build().map_err(|_| "PROXY_CLIENT: initialization failed".into())
}

/// Synchronous URL validation for blocking callers (e.g. MCP HTTP session thread).
pub fn validate_blocking(raw_url: &str, policy: EgressPolicy) -> Result<ValidatedTarget, String> {
    validate_with_resolver(raw_url, policy, |host, port| {
        (host, port)
            .to_socket_addrs()
            .map(|iter| iter.collect::<Vec<_>>())
            .map_err(|e| format!("DNS 解析失败: {e}"))
    })
}

/// Bounded-timeout synchronous URL validation (for UI callbacks like WebView `on_navigation`).
pub fn validate_blocking_timeout(
    raw_url: &str,
    policy: EgressPolicy,
    timeout: Duration,
) -> Result<ValidatedTarget, String> {
    validate_with_resolver(raw_url, policy, |host, port| {
        let host_owned = host.to_string();
        let (tx, rx) = std::sync::mpsc::channel();
        std::thread::spawn(move || {
            let res = (host_owned.as_str(), port)
                .to_socket_addrs()
                .map(|iter| iter.collect::<Vec<_>>())
                .map_err(|e| format!("DNS 解析失败: {e}"));
            let _ = tx.send(res);
        });
        rx.recv_timeout(timeout)
            .map_err(|_| format!("DNS 解析超时（{} ms）", timeout.as_millis()))?
    })
}

/// Construct a blocking `reqwest::blocking::Client` pinned to `target.addrs` with redirects
/// disabled and `.no_proxy()`.
pub fn build_pinned_blocking_client(
    target: &ValidatedTarget,
    timeout: Duration,
) -> Result<reqwest::blocking::Client, String> {
    let mut builder = reqwest::blocking::Client::builder()
        .no_proxy()
        .redirect(reqwest::redirect::Policy::none())
        .timeout(timeout)
        .user_agent("OpenLumind/1.0");
    if target.host.parse::<IpAddr>().is_err() {
        builder = builder.resolve_to_addrs(&target.host, &target.addrs);
    }
    builder
        .build()
        .map_err(|e| format!("HTTP 客户端初始化失败: {e}"))
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::io::{Read, Write};
    use std::net::TcpListener;
    use std::sync::atomic::{AtomicUsize, Ordering};
    use std::sync::Arc;

    #[test]
    fn public_only_blocks_metadata_loopback_private_and_bad_schemes() {
        let cases = [
            "http://169.254.169.254/latest/meta-data/",
            "http://[::ffff:169.254.169.254]/",
            "http://[fd00:ec2::254]/latest/meta-data/",
            "http://127.0.0.1:8080/",
            "http://[::1]:8080/",
            "http://10.0.0.1/admin",
            "http://172.16.5.4/",
            "http://192.168.1.1/",
            "http://100.64.0.1/",
            "http://0.0.0.0/",
            "http://[fc00::1]/",
            "http://[fe80::1]/",
            "file:///etc/passwd",
            "gopher://127.0.0.1:6379/_INFO",
            "ftp://example.com/file",
            "data:text/html,<script>alert(1)</script>",
        ];
        for raw in cases {
            let res = validate_with_resolver(raw, EgressPolicy::PublicOnly, |host, port| {
                let ip: IpAddr = host.parse().map_err(|e| format!("{e}"))?;
                Ok(vec![SocketAddr::new(ip, port)])
            });
            assert!(res.is_err(), "PublicOnly MUST reject {raw}, got {:?}", res);
        }
    }

    #[test]
    fn allow_loopback_permits_localhost_but_blocks_lan_and_metadata() {
        let ok = validate_with_resolver(
            "http://127.0.0.1:3000/api",
            EgressPolicy::AllowLoopback,
            |_, port| Ok(vec![SocketAddr::new(IpAddr::V4(Ipv4Addr::LOCALHOST), port)]),
        );
        assert!(ok.is_ok(), "AllowLoopback should allow 127.0.0.1");

        for blocked_ip in [
            IpAddr::V4(Ipv4Addr::new(169, 254, 169, 254)),
            IpAddr::V4(Ipv4Addr::new(10, 0, 0, 5)),
            IpAddr::V4(Ipv4Addr::new(172, 16, 0, 1)),
            IpAddr::V4(Ipv4Addr::new(192, 168, 1, 10)),
            IpAddr::V6("fd00:ec2::254".parse().unwrap()),
        ] {
            let res = validate_with_resolver(
                "http://internal.corp.test/",
                EgressPolicy::AllowLoopback,
                |_, port| Ok(vec![SocketAddr::new(blocked_ip, port)]),
            );
            assert!(
                res.is_err(),
                "AllowLoopback MUST block non-loopback private/metadata IP {blocked_ip}"
            );
        }
    }

    #[tokio::test]
    async fn pinned_client_defeats_two_phase_dns_rebinding() {
        // Real local TCP server representing the validated IP from DNS lookup #1.
        let listener = TcpListener::bind("127.0.0.1:0").unwrap();
        let bound_addr = listener.local_addr().unwrap();
        let server = std::thread::spawn(move || {
            if let Ok((mut stream, _)) = listener.accept() {
                let mut req_buf = [0u8; 1024];
                let _ = stream.read(&mut req_buf);
                let _ = stream.write_all(
                    b"HTTP/1.1 200 OK\r\nContent-Length: 9\r\nConnection: close\r\n\r\npinned-ok",
                );
            }
        });

        // Two-phase resolver: call #1 returns bound_addr; any second call would return 169.254.169.254.
        let calls = Arc::new(AtomicUsize::new(0));
        let calls_c = calls.clone();
        let url = format!("http://rebind.openlumind.invalid:{}/probe", bound_addr.port());
        let target = validate_with_resolver(&url, EgressPolicy::AllowLoopback, move |_, _| {
            let n = calls_c.fetch_add(1, Ordering::SeqCst);
            if n == 0 {
                Ok(vec![bound_addr])
            } else {
                Ok(vec![SocketAddr::new(
                    IpAddr::V4(Ipv4Addr::new(169, 254, 169, 254)),
                    80,
                )])
            }
        })
        .expect("phase-1 validated address should pass");

        assert_eq!(calls.load(Ordering::SeqCst), 1, "DNS must resolve once");
        let client = build_pinned_client(&target, Duration::from_secs(5)).unwrap();
        // Domain name `rebind.openlumind.invalid` does NOT exist in real DNS;
        // reaching our listener proves reqwest connected strictly via the pinned SocketAddr.
        let resp = client.get(target.url).send().await.expect("pinned request must reach listener");
        assert_eq!(resp.status().as_u16(), 200);
        assert_eq!(resp.text().await.unwrap(), "pinned-ok");
        assert_eq!(calls.load(Ordering::SeqCst), 1, "no second DNS resolution allowed");
        let _ = server.join();
    }
}
