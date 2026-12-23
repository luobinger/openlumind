//! System-wide MITM HTTP/HTTPS capture (真·小黄鸟 / HttpCanary-style), built on mitmproxy.
//!
//! We do NOT hand-roll TLS interception — that is exactly the part that must be bulletproof, so we
//! drive `mitmdump` (the mitmproxy CLI) as a subprocess with a tiny bridge addon that streams every
//! request+response (headers + bodies) as one JSON line per flow, prefixed with a marker. The Rust
//! side spawns it, filters the marker lines out of mitmdump's own logging, and forwards each flow to
//! the frontend over a Tauri Channel. The frontend renders the inspector + replay UI.

use serde::Serialize;
use std::io::{BufRead, BufReader};
use std::process::{Child, Stdio};
use std::sync::{
    atomic::{AtomicU64, Ordering},
    Arc, Mutex, MutexGuard,
};
use tauri::ipc::Channel;

const FLOW_MARKER: &str = "__MFLOW__";

pub(crate) fn validate_outbound_proxy(raw: &str) -> Result<reqwest::Url, String> {
    let url = reqwest::Url::parse(raw).map_err(|_| "PROXY_INVALID: invalid proxy URL")?;
    if !matches!(url.scheme(), "http" | "https" | "socks5" | "socks5h")
        || url.host_str().is_none() || url.port_or_known_default().unwrap_or(0) == 0
        || url.path() != "/" && !url.path().is_empty() || url.query().is_some() || url.fragment().is_some()
    { return Err("PROXY_INVALID: expected http(s):// or socks5(h)://host:port".into()); }
    Ok(url)
}

fn proxy_readout(text: &str) -> Result<Option<String>, String> {
    let field = |key: &str| text.lines().find_map(|line| {
        line.trim().strip_prefix(key).and_then(|rest| rest.trim_start().strip_prefix(':')).map(str::trim)
    });
    if field("ProxyAutoConfigEnable") == Some("1") || field("ProxyAutoDiscoveryEnable") == Some("1") {
        return Err("PROXY_SYSTEM: PAC requires an explicit proxy URL".into());
    }
    for (enabled, host, port, scheme) in [
        ("SOCKSEnable", "SOCKSProxy", "SOCKSPort", "socks5h"),
        ("HTTPSEnable", "HTTPSProxy", "HTTPSPort", "http"),
        ("HTTPEnable", "HTTPProxy", "HTTPPort", "http"),
    ] {
        if field(enabled) == Some("1") {
            let raw = format!("{scheme}://{}:{}", field(host).ok_or("PROXY_INVALID: missing system host")?, field(port).ok_or("PROXY_INVALID: missing system port")?);
            return validate_outbound_proxy(&raw).map(|url| Some(url.to_string()));
        }
    }
    Ok(None)
}

pub(crate) fn outbound_proxy(explicit: Option<&str>, follow_system: bool) -> Result<Option<String>, String> {
    if let Some(raw) = explicit { return validate_outbound_proxy(raw).map(|url| Some(url.to_string())); }
    if !follow_system { return Ok(None); }
    for name in ["HTTPS_PROXY", "https_proxy", "ALL_PROXY", "all_proxy", "HTTP_PROXY", "http_proxy"] {
        if let Ok(raw) = std::env::var(name) {
            if !raw.is_empty() { return validate_outbound_proxy(&raw).map(|url| Some(url.to_string())); }
        }
    }
    #[cfg(target_os = "macos")]
    {
        let bytes = crate::shell_env::probe_shell("/bin/sh", "/usr/sbin/scutil --proxy", 1000)
            .ok_or("PROXY_SYSTEM: system proxy query failed")?;
        return proxy_readout(&String::from_utf8_lossy(&bytes));
    }
    #[cfg(target_os = "linux")]
    {
        let bytes = crate::shell_env::probe_shell("/bin/sh", "gsettings get org.gnome.system.proxy mode", 1000)
            .ok_or("PROXY_SYSTEM: cannot query desktop proxy")?;
        let mode = String::from_utf8_lossy(&bytes);
        if mode.trim() == "'none'" { return Ok(None); }
        if mode.trim() != "'manual'" { return Err("PROXY_SYSTEM: PAC requires an explicit proxy URL".into()); }
        for (kind, scheme) in [("socks", "socks5h"), ("https", "http"), ("http", "http")] {
            let script = format!("gsettings get org.gnome.system.proxy.{kind} host; gsettings get org.gnome.system.proxy.{kind} port");
            let bytes = crate::shell_env::probe_shell("/bin/sh", &script, 1000).ok_or("PROXY_SYSTEM: proxy query failed")?;
            let text = String::from_utf8_lossy(&bytes);
            let mut lines = text.lines();
            let host = lines.next().unwrap_or("").trim_matches('\'');
            let port = lines.next().unwrap_or("0");
            if !host.is_empty() && port != "0" {
                return validate_outbound_proxy(&format!("{scheme}://{host}:{port}")).map(|url| Some(url.to_string()));
            }
        }
        return Err("PROXY_SYSTEM: manual proxy is empty".into());
    }
    #[cfg(not(any(target_os = "linux", target_os = "macos")))]
    Ok(None)
}

pub(crate) fn outbound_client(proxy: Option<&str>) -> Result<reqwest::Client, String> {
    let mut builder = reqwest::Client::builder().no_proxy().redirect(reqwest::redirect::Policy::none())
        .connect_timeout(std::time::Duration::from_secs(10));
    if let Some(raw) = proxy {
        let url = validate_outbound_proxy(raw)?;
        builder = builder.proxy(reqwest::Proxy::all(url.as_str()).map_err(|_| "PROXY_INVALID: unsupported proxy")?);
    }
    builder.build().map_err(|_| "PROXY_CLIENT: transport initialization failed".into())
}

#[cfg(test)]
mod outbound_tests {
    use super::*;
    #[tokio::test]
    async fn socks_routes_and_guarded_domains_use_the_validated_ip() {
        for remote_dns in [false, true] {
            let listener = std::net::TcpListener::bind("127.0.0.1:0").unwrap();
            let port = listener.local_addr().unwrap().port();
            let server = std::thread::spawn(move || {
                use std::io::{Read, Write};
                let (mut socket, _) = listener.accept().unwrap();
                socket.set_read_timeout(Some(std::time::Duration::from_secs(3))).unwrap();
                let mut greeting = [0u8; 2];
                socket.read_exact(&mut greeting).unwrap();
                let mut methods = vec![0u8; greeting[1] as usize];
                socket.read_exact(&mut methods).unwrap();
                socket.write_all(&[5, 0]).unwrap();
                let mut request = [0u8; 4];
                socket.read_exact(&mut request).unwrap();
                let destination = match request[3] {
                    1 => { let mut ip = [0u8; 4]; socket.read_exact(&mut ip).unwrap(); std::net::Ipv4Addr::from(ip).to_string() },
                    3 => { let mut length = [0u8;1]; socket.read_exact(&mut length).unwrap(); let mut host = vec![0u8;length[0] as usize]; socket.read_exact(&mut host).unwrap(); String::from_utf8(host).unwrap() },
                    other => panic!("unexpected SOCKS address type {other}"),
                };
                let mut target_port = [0u8; 2]; socket.read_exact(&mut target_port).unwrap();
                socket.write_all(&[5,0,0,1,127,0,0,1,0,80]).unwrap();
                let mut http = [0u8; 4096]; socket.read(&mut http).unwrap();
                socket.write_all(b"HTTP/1.1 200 OK\r\nContent-Length: 2\r\nConnection: close\r\n\r\nok").unwrap();
                destination
            });
            let proxy = format!("socks5h://127.0.0.1:{port}");
            let client = if remote_dns { outbound_client(Some(&proxy)).unwrap() } else {
                let target = crate::net_guard::validate_with_resolver("http://pinned.invalid/", crate::net_guard::EgressPolicy::PublicOnly,
                    |_, port| Ok(vec![std::net::SocketAddr::new("93.184.216.34".parse().unwrap(), port)])).unwrap();
                crate::net_guard::build_proxy_pinned_client(&target, std::time::Duration::from_secs(3), Some(&proxy)).unwrap()
            };
            assert_eq!(client.get("http://pinned.invalid/").send().await.unwrap().text().await.unwrap(), "ok");
            assert_eq!(server.join().unwrap(), if remote_dns { "pinned.invalid" } else { "93.184.216.34" });
        }
    }
    #[test]
    fn validates_socks_and_system_settings_without_direct_fallback() {
        for url in ["socks5://127.0.0.1:1080", "socks5h://localhost:1080", "http://localhost:8080"] {
            assert!(outbound_client(Some(url)).is_ok());
        }
        for url in ["", "ftp://localhost:1", "socks5://localhost", "http://localhost:0", "http://localhost:1/?key=secret"] {
            assert!(outbound_client(Some(url)).is_err());
        }
        assert_eq!(proxy_readout("SOCKSEnable : 1\nSOCKSProxy : 127.0.0.1\nSOCKSPort : 1080").unwrap().unwrap(), "socks5h://127.0.0.1:1080");
    }
    #[tokio::test]
    async fn dead_proxy_fails_instead_of_reaching_destination() {
        let listener = std::net::TcpListener::bind("127.0.0.1:0").unwrap();
        listener.set_nonblocking(true).unwrap();
        let dead = std::net::TcpListener::bind("127.0.0.1:0").unwrap();
        let proxy = format!("socks5://{}", dead.local_addr().unwrap());
        drop(dead);
        assert!(outbound_client(Some(&proxy)).unwrap().get(format!("http://{}/", listener.local_addr().unwrap())).send().await.is_err());
        assert!(listener.accept().is_err());
    }
}

/// Port of the currently-running capture proxy (if any). Read by browser.rs so the automation
/// browser routes THROUGH the capture proxy — that's what makes "抓包 + browser 走一遍" actually
/// work (otherwise the browser's traffic never reaches mitmproxy and capture_flows stays empty).
static CAPTURE_PROXY_PORT: once_cell::sync::Lazy<Mutex<Option<u16>>> =
    once_cell::sync::Lazy::new(|| Mutex::new(None));
pub fn active_proxy_port() -> Option<u16> {
    CAPTURE_PROXY_PORT.lock().ok().and_then(|g| *g)
}
fn set_active_port(p: Option<u16>) {
    if let Ok(mut g) = CAPTURE_PROXY_PORT.lock() {
        *g = p;
    }
}

// mitmproxy addon: dump each completed flow (or errored flow) as one marker-prefixed JSON line.
const BRIDGE_ADDON: &str = r#"
import json, sys

def _dump(flow):
    try:
        req = flow.request
        resp = getattr(flow, "response", None)
        def hdrs(h):
            try:
                return {k: v for k, v in h.items()}
            except Exception:
                return {}
        def text(m, cap):
            try:
                t = m.get_text(strict=False)
                return (t or "")[:cap]
            except Exception:
                return ""
        rec = {
            "id": flow.id,
            "method": req.method,
            "scheme": req.scheme,
            "host": req.pretty_host,
            "path": req.path,
            "url": req.pretty_url,
            "reqHeaders": hdrs(req.headers),
            "reqBody": text(req, 20000),
            "status": (resp.status_code if resp else 0),
            "respHeaders": (hdrs(resp.headers) if resp else {}),
            "ctype": (resp.headers.get("content-type", "") if resp else ""),
            "respBody": (text(resp, 200000) if resp else ""),
            "size": (len(resp.raw_content) if (resp and resp.raw_content) else 0),
            "ms": (int(((resp.timestamp_end or 0) - (req.timestamp_start or 0)) * 1000)
                   if (resp and resp.timestamp_end and req.timestamp_start) else 0),
            "error": (str(flow.error) if getattr(flow, "error", None) else ""),
        }
        sys.stdout.write("__MFLOW__" + json.dumps(rec, ensure_ascii=False) + "\n")
        sys.stdout.flush()
    except Exception as e:
        sys.stderr.write("mflow-bridge-err: %r\n" % (e,))

def response(flow):
    _dump(flow)

def error(flow):
    _dump(flow)
"#;

#[cfg(target_os = "macos")]
#[path = "proxy_backup.rs"]
mod proxy_backup;

#[cfg(target_os = "macos")]
fn restore_system_proxy() -> Result<bool, String> {
    proxy_backup::restore_system_proxy()
}

#[cfg(not(target_os = "macos"))]
fn restore_system_proxy() -> Result<bool, String> {
    Ok(false)
}

fn system_proxy_pending_restore() -> bool {
    #[cfg(target_os = "macos")]
    {
        return proxy_backup::pending_restore();
    }
    #[cfg(not(target_os = "macos"))]
    {
        false
    }
}

struct Running {
    child: Child,
    port: u16,
    generation: u64,
    // A process that lost the start race was never published as the active
    // proxy. Its cleanup must therefore only terminate the child: it must not
    // clear a newer port or restore a proxy owned by another lifecycle.
    owns_lifecycle: bool,
}

impl Drop for Running {
    fn drop(&mut self) {
        let _ = self.child.kill();
        let _ = self.child.wait();
        if self.owns_lifecycle {
            set_active_port(None); // capture stopped → browser stops routing through it
                                   // 代理进程没了，系统代理就必须跟着还原 —— 否则整机流量继续指向一个死端口。
                                   // 这里覆盖所有退出路径：正常停止、应用退出、以及 panic 时的栈展开。
            #[cfg(target_os = "macos")]
            let _ = proxy_backup::restore_system_proxy();
        }
    }
}

enum ProxySlot {
    Idle,
    Starting { generation: u64 },
    Stopping { generation: u64 },
    Running(Running),
}

impl ProxySlot {
    fn reserve_start(&mut self, generation: u64) -> bool {
        if matches!(self, Self::Idle) {
            *self = Self::Starting { generation };
            true
        } else {
            false
        }
    }

    fn accepts_start(&self, generation: u64) -> bool {
        matches!(self, Self::Starting { generation: current } if *current == generation)
    }

    fn finish_stop(&mut self, generation: u64) {
        if matches!(self, Self::Stopping { generation: current } if *current == generation) {
            *self = Self::Idle;
        }
    }

    /// Reserve teardown before returning a child. A start that is still doing
    /// blocking setup also becomes Stopping, so a new start cannot overlap it.
    fn stop(&mut self) -> Option<Running> {
        match std::mem::replace(self, Self::Idle) {
            Self::Running(running) => {
                *self = Self::Stopping {
                    generation: running.generation,
                };
                Some(running)
            }
            Self::Starting { generation } => {
                *self = Self::Stopping { generation };
                None
            }
            Self::Stopping { generation } => {
                *self = Self::Stopping { generation };
                None
            }
            Self::Idle => None,
        }
    }
}

#[derive(Clone)]
struct ProxyLifecycle {
    inner: Arc<Mutex<ProxySlot>>,
    transaction: Arc<Mutex<()>>,
}

impl Default for ProxyLifecycle {
    fn default() -> Self {
        Self {
            inner: Arc::new(Mutex::new(ProxySlot::Idle)),
            transaction: Arc::new(Mutex::new(())),
        }
    }
}

impl ProxyLifecycle {
    fn lock_transaction(&self) -> Result<MutexGuard<'_, ()>, String> {
        self.transaction
            .lock()
            .map_err(|error| format!("抓包代理事务锁失效：{error}"))
    }

    fn require_running_generation(&self, port: u16, generation: u64) -> Result<(), String> {
        let slot = self
            .inner
            .lock()
            .map_err(|error| format!("读取抓包代理状态失败：{error}"))?;
        match &*slot {
            ProxySlot::Running(running)
                if running.port == port && running.generation == generation =>
            {
                Ok(())
            }
            ProxySlot::Running(_) => Err(
                "PROXY_STALE_GENERATION: 抓包代理已停止或重启，系统代理未修改；请刷新状态后重试"
                    .into(),
            ),
            ProxySlot::Idle | ProxySlot::Starting { .. } | ProxySlot::Stopping { .. } => Err(
                "PROXY_NOT_RUNNING: 抓包代理未运行，系统代理未修改；请先启动抓包代理".into(),
            ),
        }
    }

    /// System-proxy writes and teardown share one transaction gate. This
    /// guarantees that a delayed enable can never re-install a dead capture
    /// port after stop has begun, and a stop always restores a backup written
    /// by an earlier completed enable.
    fn set_system_proxy_with<F>(
        &self,
        enable: bool,
        port: u16,
        generation: u64,
        apply: F,
    ) -> Result<(), String>
    where
        F: FnOnce(bool, u16) -> Result<(), String>,
    {
        let _transaction = self.lock_transaction()?;
        if enable {
            if generation == 0 {
                return Err(
                    "PROXY_STALE_GENERATION: 缺少当前抓包代理代次，请刷新状态后重试".into(),
                );
            }
            self.require_running_generation(port, generation)?;
        }
        apply(enable, port)
    }

    fn stop_runtime_with<F>(&self, restore: F) -> Result<(), String>
    where
        F: FnOnce() -> Result<bool, String>,
    {
        let _transaction = self.lock_transaction()?;
        let running = {
            let mut slot = self
                .inner
                .lock()
                .map_err(|error| format!("读取抓包代理状态失败：{error}"))?;
            slot.stop()
        };
        if let Some(running) = running {
            let generation = running.generation;
            drop(running);
            let mut slot = self
                .inner
                .lock()
                .map_err(|error| format!("更新抓包代理状态失败：{error}"))?;
            slot.finish_stop(generation);
        }
        // Running::drop 已尝试恢复；这里再调用一次，既覆盖 Idle / 取消启动，
        // 也把第一次恢复的真实错误返回给前端并保留备份供重试。
        restore().map(|_| ())
    }
}

pub struct ProxyState {
    lifecycle: ProxyLifecycle,
    next_generation: AtomicU64,
}

impl Default for ProxyState {
    fn default() -> Self {
        Self {
            lifecycle: ProxyLifecycle::default(),
            next_generation: AtomicU64::new(0),
        }
    }
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ProxyStatus {
    pub running: bool,
    pub port: u16,
    pub mitmdump: Option<String>,
    pub ca_path: Option<String>,
    pub system_proxy_enabled: bool,
    pub generation: u64,
}

fn ca_cert_path() -> Option<String> {
    // 只读 HOME 的话，Windows 上这里恒为 None——而 mitmproxy 在 Windows 上确实
    // 把证书放在 %USERPROFILE%\.mitmproxy\ 下。拿不到具体路径，抓 HTTPS 时
    // 就没法告诉用户"去装哪个文件"，只能给一句泛泛的"要装证书"。
    let home = std::env::var("HOME")
        .or_else(|_| std::env::var("USERPROFILE"))
        .ok()?;
    let mut p = std::path::PathBuf::from(home);
    p.push(".mitmproxy");
    p.push("mitmproxy-ca-cert.pem");
    Some(p.to_string_lossy().into_owned())
}

/// Is mitmdump installed / resolvable?
#[tauri::command]
pub fn proxy_available() -> bool {
    #[cfg(not(windows))]
    {
        let resolved = crate::process_util::resolve_command("mitmdump", None);
        std::path::Path::new(&resolved).exists() || resolved.contains('/')
    }
    #[cfg(windows)]
    {
        true
    }
}

#[tauri::command]
pub fn proxy_status(state: tauri::State<ProxyState>) -> ProxyStatus {
    let (running, port, generation) = match &*state.lifecycle.inner.lock().unwrap() {
        ProxySlot::Running(running) => (true, running.port, running.generation),
        ProxySlot::Idle | ProxySlot::Starting { .. } | ProxySlot::Stopping { .. } => {
            (false, 0, 0)
        }
    };
    let mitm = {
        let r = crate::process_util::resolve_command("mitmdump", None);
        if std::path::Path::new(&r).exists() {
            Some(r)
        } else {
            None
        }
    };
    let ca = ca_cert_path().filter(|p| std::path::Path::new(p).exists());
    ProxyStatus {
        running,
        port,
        mitmdump: mitm,
        ca_path: ca,
        system_proxy_enabled: system_proxy_pending_restore(),
        generation,
    }
}

fn start_proxy_process(
    port: u16,
    generation: u64,
    on_flow: Channel<serde_json::Value>,
) -> Result<Running, String> {
    // Write the bridge addon to a stable temp path.
    let script = std::env::temp_dir().join("openlumind_mitm_bridge.py");
    std::fs::write(&script, BRIDGE_ADDON).map_err(|e| format!("写入桥接脚本失败: {e}"))?;

    /*
     * 两个平台都走真正的解析。
     *
     * 原来 Windows 分支把 `resolved` 写死成字面量 "mitmdump"，而下面那道守卫是照
     * **POSIX 的返回形态**写的：解析到了就是绝对路径、必然含 '/'。Windows 上 cwd 里
     * 不会有一个无扩展名的同名文件，字符串里也没有 '/'（那边是 '\'）——于是
     * `!exists() && !contains('/')` 恒为真，**装没装 mitmproxy 都返回「未找到」**。
     *
     * 而 proxy_status 走的是真解析（按 PATHEXT 找得到 mitmdump.exe），于是面板显示
     * 「✅ 已装」、一点启动就说「没装」；模型也会照着这句让用户再装一遍，装几次都一样。
     * 下游的 capture_flows / capture_replay 和整条取证链跟着一起废。
     *
     * 判据换成 which_command 那一套：解析结果 ≠ 原名，或它本身就是个文件。
     * 这和 mcp.rs 之前修过的是同一个形状。
     */
    let resolved = crate::process_util::which_command("mitmdump".into(), None);
    if resolved.is_empty() {
        return Err("未找到 mitmdump（请先安装 mitmproxy）".into());
    }

    let mut cmd = crate::process_util::command(&resolved);
    cmd.args([
        "--listen-host",
        "127.0.0.1",
        "--listen-port",
        &port.to_string(),
        "-q", // quiet mitmproxy's own logging; only our __MFLOW__ lines matter
        "-s",
        &script.to_string_lossy(),
    ])
    .stdin(Stdio::null())
    .stdout(Stdio::piped())
    .stderr(Stdio::null());
    // Windows 也要加宽 PATH：GUI 启动的进程拿到的是一份很窄的 PATH，mitmdump 自己
    // 找不到它依赖的 Python 运行时。augmented_path 两个平台都有实现。
    cmd.env("PATH", crate::process_util::augmented_path(None));

    let mut child = cmd
        .spawn()
        .map_err(|e| format!("启动 mitmdump 失败: {e}"))?;

    let stdout = child.stdout.take().ok_or("no stdout")?;
    let sink = on_flow.clone();
    std::thread::spawn(move || {
        let reader = BufReader::new(stdout);
        for line in reader.lines().map_while(Result::ok) {
            if let Some(rest) = line.strip_prefix(FLOW_MARKER) {
                if let Ok(v) = serde_json::from_str::<serde_json::Value>(rest) {
                    let _ = sink.send(v);
                }
            }
        }
    });

    Ok(Running {
        child,
        port,
        generation,
        owns_lifecycle: false,
    })
}

/// Start capturing: spawn mitmdump with the bridge addon and stream each flow to `on_flow`.
#[tauri::command]
pub async fn proxy_start(
    state: tauri::State<'_, ProxyState>,
    port: u16,
    on_flow: Channel<serde_json::Value>,
) -> Result<u64, String> {
    let generation = state
        .next_generation
        .fetch_add(1, Ordering::Relaxed)
        .wrapping_add(1);
    {
        let _transaction = state.lifecycle.lock_transaction()?;
        if system_proxy_pending_restore() {
            return Err(
                "系统代理仍处于待恢复状态，请先关闭系统代理或重试恢复，再启动抓包。".into(),
            );
        }
        let mut slot = state
            .lifecycle
            .inner
            .lock()
            .map_err(|e| e.to_string())?;
        if !slot.reserve_start(generation) {
            return Err("抓包代理已在运行".into());
        }
    }

    let inner = Arc::clone(&state.lifecycle.inner);
    tauri::async_runtime::spawn_blocking(move || {
        let running = match start_proxy_process(port, generation, on_flow) {
            Ok(running) => running,
            Err(error) => {
                if let Ok(mut slot) = inner.lock() {
                    // A cancelled start is represented as Stopping until this
                    // worker has actually finished its blocking setup path.
                    slot.finish_stop(generation);
                    if slot.accepts_start(generation) {
                        *slot = ProxySlot::Idle;
                    }
                }
                return Err(error);
            }
        };

        let stale = {
            let mut slot = inner.lock().map_err(|e| e.to_string())?;
            if slot.accepts_start(generation) {
                let mut running = running;
                running.owns_lifecycle = true;
                *slot = ProxySlot::Running(running);
                set_active_port(Some(port));
                None
            } else {
                Some(running)
            }
        };
        if let Some(running) = stale {
            drop(running);
            if let Ok(mut slot) = inner.lock() {
                slot.finish_stop(generation);
            }
            Err("抓包代理启动已取消".into())
        } else {
            Ok(generation)
        }
    })
    .await
    .map_err(|e| format!("抓包代理启动任务失败: {e}"))?
}

fn stop_proxy_runtime_with<F>(lifecycle: &ProxyLifecycle, restore: F) -> Result<(), String>
where
    F: FnOnce() -> Result<bool, String>,
{
    lifecycle.stop_runtime_with(restore)
}

#[tauri::command]
pub async fn proxy_stop(state: tauri::State<'_, ProxyState>) -> Result<(), String> {
    let lifecycle = state.lifecycle.clone();
    tauri::async_runtime::spawn_blocking(move || {
        stop_proxy_runtime_with(&lifecycle, restore_system_proxy)
    })
    .await
    .map_err(|e| format!("抓包代理停止任务失败: {e}"))?
}

/// Return the mitmproxy CA cert PEM path (created by mitmproxy on its first run) so the UI can help
/// the user trust it.
#[tauri::command]
pub fn proxy_ca_path() -> Option<String> {
    ca_cert_path().filter(|p| std::path::Path::new(p).exists())
}

/// macOS: point the active network service's HTTP+HTTPS proxy at 127.0.0.1:<port> (or turn it off),
/// so ALL apps route through the capture proxy — the "真·小黄鸟" whole-system capture.
#[tauri::command]
pub async fn proxy_set_system_proxy(
    state: tauri::State<'_, ProxyState>,
    enable: bool,
    port: u16,
    generation: Option<u64>,
) -> Result<(), String> {
    // `generation` is optional on the IPC boundary so older callers can still
    // disable capture and retry restoring a pending backup. Enabling without a
    // current generation is rejected by `set_system_proxy_with`.
    let generation = generation.unwrap_or(0);
    #[cfg(target_os = "macos")]
    {
        if enable && port == 0 {
            return Err("系统代理端口必须在 1–65535 之间".into());
        }
        let lifecycle = state.lifecycle.clone();
        tauri::async_runtime::spawn_blocking(move || {
            lifecycle.set_system_proxy_with(enable, port, generation, |enable, port| {
                proxy_backup::set_system_proxy(enable, port)
            })
        })
        .await
        .map_err(|e| format!("系统代理设置任务失败: {e}"))?
    }
    #[cfg(not(target_os = "macos"))]
    {
        let _ = (state, enable, port, generation);
        Err("系统代理自动配置目前仅支持 macOS；请手动把系统/浏览器代理设为 127.0.0.1:<port>".into())
    }
}

pub fn stop_all(state: &ProxyState) {
    // Shutdown shares the same transaction gate as system-proxy writes, so a
    // late networksetup write cannot land after the final restore.
    let _ = stop_proxy_runtime_with(&state.lifecycle, restore_system_proxy);
}

#[cfg(test)]
mod proxy_lifecycle_tests {
    use super::*;

    #[test]
    fn stopping_an_idle_proxy_still_runs_system_proxy_restore() {
        let restored = std::sync::Arc::new(std::sync::atomic::AtomicBool::new(false));
        let flag = restored.clone();
        let state = ProxyState::default();
        stop_proxy_runtime_with(&state.lifecycle, || {
            flag.store(true, Ordering::SeqCst);
            Ok(false)
        })
        .expect("idle stop should succeed");
        assert!(
            restored.load(Ordering::SeqCst),
            "proxy_stop 在 Idle 路径也必须调用系统代理恢复，否则重载/取消启动后会留下死端口"
        );
    }

    #[test]
    fn cancelled_start_blocks_a_new_generation_until_its_worker_finishes() {
        let mut slot = ProxySlot::Idle;
        assert!(slot.reserve_start(1));
        assert!(slot.accepts_start(1));

        // Stop can arrive while mitmdump resolution/spawn is still blocking.
        // It invalidates that start, but reserves cleanup before another start
        // is admitted, so the stale worker cannot affect a new generation.
        assert!(slot.stop().is_none());
        assert!(matches!(slot, ProxySlot::Stopping { generation: 1 }));
        assert!(!slot.accepts_start(1));
        assert!(!slot.reserve_start(2));

        // This models the old worker finishing after cancellation. Only then
        // can the next generation become the current owner.
        slot.finish_stop(1);
        assert!(matches!(slot, ProxySlot::Idle));
        assert!(slot.reserve_start(2));
        assert!(slot.accepts_start(2));
        assert!(!slot.accepts_start(1));
    }

    #[test]
    fn stale_cleanup_cannot_finish_a_newer_lifecycle() {
        let mut slot = ProxySlot::Stopping { generation: 7 };
        slot.finish_stop(6);
        assert!(matches!(slot, ProxySlot::Stopping { generation: 7 }));

        slot.finish_stop(7);
        assert!(matches!(slot, ProxySlot::Idle));
    }

    #[cfg(not(windows))]
    #[test]
    fn unpublished_old_teardown_cannot_clear_a_new_active_port() {
        // This is the side effect that used to make a newly started proxy
        // disappear from browser routing: an old, cancelled start dropped its
        // child after the new owner had published its port.
        let child = crate::process_util::command("sh")
            .args(["-c", "sleep 30"])
            .spawn()
            .expect("start disposable child");
        set_active_port(Some(18443)); // generation 2 is already active
        drop(Running {
            child,
            port: 18442,
            generation: 1,
            owns_lifecycle: false,
        });
        assert_eq!(active_proxy_port(), Some(18443));
        set_active_port(None);
    }

    fn publish_running_for_test(state: &ProxyState, generation: u64, port: u16) {
        let child = crate::process_util::command("sh")
            .args(["-c", "sleep 30"])
            .spawn()
            .expect("start disposable child");
        *state.lifecycle.inner.lock().unwrap() = ProxySlot::Running(Running {
            child,
            port,
            generation,
            owns_lifecycle: false,
        });
    }

    #[test]
    fn system_proxy_enable_is_bound_to_the_running_generation() {
        let state = ProxyState::default();
        publish_running_for_test(&state, 7, 8899);

        let mut applied = 0;
        state
            .lifecycle
            .set_system_proxy_with(true, 8899, 7, |_, _| {
                applied += 1;
                Ok(())
            })
            .unwrap();
        assert_eq!(applied, 1);

        assert!(
            state
                .lifecycle
                .set_system_proxy_with(true, 8899, 0, |_, _| {
                    applied += 1;
                    Ok(())
                })
                .unwrap_err()
                .contains("PROXY_STALE_GENERATION"),
            "旧调用缺少运行代次时不得修改系统代理"
        );
        assert!(
            state
                .lifecycle
                .set_system_proxy_with(true, 8899, 6, |_, _| {
                    applied += 1;
                    Ok(())
                })
                .unwrap_err()
                .contains("PROXY_STALE_GENERATION")
        );
        assert!(
            state
                .lifecycle
                .set_system_proxy_with(true, 9000, 7, |_, _| {
                    applied += 1;
                    Ok(())
                })
                .unwrap_err()
                .contains("PROXY_STALE_GENERATION")
        );
        assert_eq!(applied, 1, "stale generations must never call networksetup");

        stop_proxy_runtime_with(&state.lifecycle, || Ok(false)).unwrap();
        publish_running_for_test(&state, 8, 8899);
        assert!(
            state
                .lifecycle
                .set_system_proxy_with(true, 8899, 7, |_, _| {
                    applied += 1;
                    Ok(())
                })
                .unwrap_err()
                .contains("PROXY_STALE_GENERATION"),
            "same port on a new generation must not accept a stale enable"
        );
        state
            .lifecycle
            .set_system_proxy_with(true, 8899, 8, |_, _| {
                applied += 1;
                Ok(())
            })
            .unwrap();
        assert_eq!(applied, 2);
        stop_proxy_runtime_with(&state.lifecycle, || Ok(false)).unwrap();
    }

    #[test]
    fn system_proxy_disable_remains_recoverable_without_a_running_generation() {
        let state = ProxyState::default();
        let mut applied = 0;
        state
            .lifecycle
            .set_system_proxy_with(false, 0, 0, |enable, port| {
                assert!(!enable);
                assert_eq!(port, 0);
                applied += 1;
                Ok(())
            })
            .unwrap();
        assert_eq!(
            applied, 1,
            "即使代理已停止或旧调用未携带代次，也必须允许关闭并重试恢复系统代理"
        );
    }

    #[test]
    fn stop_blocks_a_late_system_proxy_enable_until_restore_finishes() {
        use std::sync::atomic::AtomicBool;
        use std::sync::mpsc;
        use std::time::Duration;

        let state = ProxyState::default();
        publish_running_for_test(&state, 11, 8899);
        let (stop_entered_tx, stop_entered_rx) = mpsc::channel();
        let (release_tx, release_rx) = mpsc::channel();
        let lifecycle = state.lifecycle.clone();
        let stop = std::thread::spawn(move || {
            stop_proxy_runtime_with(&lifecycle, || {
                stop_entered_tx.send(()).unwrap();
                release_rx.recv_timeout(Duration::from_secs(3)).unwrap();
                Ok(true)
            })
        });
        stop_entered_rx
            .recv_timeout(Duration::from_secs(3))
            .unwrap();

        let applied = std::sync::Arc::new(AtomicBool::new(false));
        let applied_thread = applied.clone();
        let (enable_done_tx, enable_done_rx) = mpsc::channel();
        let lifecycle = state.lifecycle.clone();
        let enable = std::thread::spawn(move || {
            let result = lifecycle.set_system_proxy_with(true, 8899, 11, |_, _| {
                applied_thread.store(true, Ordering::SeqCst);
                Ok(())
            });
            enable_done_tx.send(result).unwrap();
        });

        assert!(
            enable_done_rx
                .recv_timeout(Duration::from_millis(150))
                .is_err(),
            "system-proxy enable must wait for the stop transaction"
        );
        release_tx.send(()).unwrap();
        stop.join().unwrap().unwrap();
        let result = enable_done_rx
            .recv_timeout(Duration::from_secs(3))
            .unwrap();
        enable.join().unwrap();
        assert!(result.unwrap_err().contains("PROXY_NOT_RUNNING"));
        assert!(
            !applied.load(Ordering::SeqCst),
            "a request that arrives during stop must never write the dead port"
        );
    }

    #[test]
    fn stop_waits_for_an_already_started_system_proxy_enable_before_restoring() {
        use std::sync::atomic::AtomicBool;
        use std::sync::mpsc;
        use std::time::Duration;

        let state = ProxyState::default();
        publish_running_for_test(&state, 12, 8899);
        let (apply_entered_tx, apply_entered_rx) = mpsc::channel();
        let (release_tx, release_rx) = mpsc::channel();
        let lifecycle = state.lifecycle.clone();
        let enable = std::thread::spawn(move || {
            lifecycle.set_system_proxy_with(true, 8899, 12, |_, _| {
                apply_entered_tx.send(()).unwrap();
                release_rx.recv_timeout(Duration::from_secs(3)).unwrap();
                Ok(())
            })
        });
        apply_entered_rx
            .recv_timeout(Duration::from_secs(3))
            .unwrap();

        let restore_called = std::sync::Arc::new(AtomicBool::new(false));
        let restore_thread = restore_called.clone();
        let (stop_done_tx, stop_done_rx) = mpsc::channel();
        let lifecycle = state.lifecycle.clone();
        let stop = std::thread::spawn(move || {
            let result = stop_proxy_runtime_with(&lifecycle, || {
                restore_thread.store(true, Ordering::SeqCst);
                Ok(true)
            });
            stop_done_tx.send(result).unwrap();
        });

        assert!(
            stop_done_rx
                .recv_timeout(Duration::from_millis(150))
                .is_err(),
            "stop must wait for the in-flight enable to finish before restoring"
        );
        assert!(!restore_called.load(Ordering::SeqCst));
        release_tx.send(()).unwrap();
        enable.join().unwrap().unwrap();
        stop_done_rx
            .recv_timeout(Duration::from_secs(3))
            .unwrap()
            .unwrap();
        stop.join().unwrap();
        assert!(restore_called.load(Ordering::SeqCst));
    }
}

#[cfg(test)]
mod tests {
    /// 启动抓包时的「找得到 mitmdump 吗」判据，两个平台必须是同一套。
    ///
    /// 2026-08-26：Windows 分支原来把 resolved 写死成字面量 "mitmdump"，而守卫是照
    /// POSIX 的返回形态写的（找到→绝对路径→含 '/'）。Windows 上那两个条件都不成立，
    /// 于是**装没装都返回「未找到」**——而 proxy_status 走的是真解析、面板显示「已装」。
    /// 用户看到「已装」却启动不了，模型还会照着报错让他再装一遍。
    #[test]
    fn mitmdump_lookup_is_not_platform_forked() {
        // **必须切掉 #[cfg(test)] 那一段再断言**：下面几条的 needle 就写在这个测试自己的
        // 源码里，include_str! 会把它们一起读进来，于是「不包含」恒假、断言恒红。
        // 本仓库为同一个形状栽过（注释把源码断言喂饱）。
        let full = include_str!("proxy.rs");
        let src = &full[..full.find("#[cfg(test)]\nmod tests").unwrap_or(full.len())];
        assert!(
            !src.contains(r#"let resolved = "mitmdump".to_string()"#),
            "Windows 分支又把 mitmdump 写死成字面量了 —— 下面那道守卫会恒真，装了也说没装"
        );
        assert!(
            !src.contains("!resolved.contains('/')"),
            "又用 '/' 当「解析成功」的判据了 —— Windows 的分隔符是 '\\'，这条在那边恒假"
        );
        assert!(
            src.contains(r#"which_command("mitmdump".into(), None)"#),
            "没走 which_command —— 那是本仓唯一一处「解析不到就还原名」判据正确的入口"
        );
        // PATH 加宽不能只给 POSIX：GUI 启动的进程 PATH 很窄，mitmdump 找不到自己的依赖。
        assert!(
            !src.contains("#[cfg(not(windows))]\n    cmd.env(\"PATH\""),
            "PATH 加宽又变成只给非 Windows 了"
        );
    }
}
