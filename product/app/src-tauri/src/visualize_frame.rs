//! Ephemeral loopback HTTP frame server for in-conversation HTML/visual previews.
//!
//! The 0.14.31 frontend (`user-wait-*.js`) renders inline HTML/SVG/visual cards
//! inside an `<iframe>` backed by three Tauri IPC commands:
//! - `visualize_frame_reset()`
//! - `visualize_frame_open({ html }) -> url`
//! - `visualize_frame_close({ url })`
//!
//! A single loopback server (`127.0.0.1:0`) is started lazily on first open and
//! serves frames strictly under `GET /frame/<64-hex-token>` with `no-store` and
//! `nosniff` headers. Frame size and total live frame count are bounded to guard
//! against memory exhaustion.

use once_cell::sync::Lazy;
use std::collections::{HashMap, VecDeque};
use std::io::{Read, Write};
use std::net::{Ipv4Addr, SocketAddrV4, TcpListener, TcpStream};
use std::sync::{Arc, Mutex};
use std::time::Duration;
use uuid::Uuid;

/// Maximum HTML payload accepted per frame (16 MiB).
pub const MAX_HTML_BYTES: usize = 16 * 1024 * 1024;

/// Maximum number of concurrent live frames kept in memory.
pub const MAX_FRAMES: usize = 64;

const MAX_REQUEST_HEADER_BYTES: usize = 8 * 1024;
const SOCKET_IO_TIMEOUT: Duration = Duration::from_secs(2);

struct FrameStore {
    max_frames: usize,
    order: VecDeque<String>,
    frames: HashMap<String, Vec<u8>>,
}

impl FrameStore {
    fn new(max_frames: usize) -> Self {
        Self {
            max_frames: max_frames.max(1),
            order: VecDeque::new(),
            frames: HashMap::new(),
        }
    }

    fn insert(&mut self, token: String, html: Vec<u8>) {
        while self.frames.len() >= self.max_frames {
            if let Some(oldest) = self.order.pop_front() {
                self.frames.remove(&oldest);
            } else {
                break;
            }
        }
        self.order.push_back(token.clone());
        self.frames.insert(token, html);
    }

    fn get(&self, token: &str) -> Option<Vec<u8>> {
        self.frames.get(token).cloned()
    }

    fn remove(&mut self, token: &str) -> bool {
        if self.frames.remove(token).is_some() {
            self.order.retain(|t| t != token);
            true
        } else {
            false
        }
    }

    fn clear(&mut self) {
        self.frames.clear();
        self.order.clear();
    }

    #[cfg(test)]
    fn len(&self) -> usize {
        self.frames.len()
    }
}

struct ServerHandle {
    port: u16,
    store: Arc<Mutex<FrameStore>>,
}

static SERVER: Lazy<Mutex<Option<ServerHandle>>> = Lazy::new(|| Mutex::new(None));

fn generate_token() -> String {
    // Two v4 UUIDs yield 32 bytes (64 lowercase hex chars) of CSPRNG entropy.
    format!("{}{}", Uuid::new_v4().simple(), Uuid::new_v4().simple())
}

fn is_valid_token(token: &str) -> bool {
    token.len() == 64 && token.bytes().all(|b| matches!(b, b'0'..=b'9' | b'a'..=b'f'))
}

fn extract_token_from_path(path: &str) -> Option<&str> {
    let clean = path.split(['?', '#']).next().unwrap_or("");
    let token = clean.strip_prefix("/frame/")?;
    if is_valid_token(token) {
        Some(token)
    } else {
        None
    }
}

fn extract_token_from_url(url: &str) -> Option<String> {
    let trimmed = url.trim();
    if let Ok(parsed) = url::Url::parse(trimmed) {
        return extract_token_from_path(parsed.path()).map(str::to_string);
    }
    extract_token_from_path(trimmed).map(str::to_string)
}

fn write_response(
    stream: &mut TcpStream,
    status: &str,
    content_type: &str,
    body: &[u8],
) {
    let header = format!(
        "HTTP/1.1 {status}\r\n\
         Content-Type: {content_type}\r\n\
         Cache-Control: no-store\r\n\
         X-Content-Type-Options: nosniff\r\n\
         Content-Length: {}\r\n\
         Connection: close\r\n\r\n",
        body.len()
    );
    let _ = stream.write_all(header.as_bytes());
    let _ = stream.write_all(body);
    let _ = stream.flush();
}

fn handle_connection(mut stream: TcpStream, store: &Arc<Mutex<FrameStore>>) {
    let _ = stream.set_read_timeout(Some(SOCKET_IO_TIMEOUT));
    let _ = stream.set_write_timeout(Some(SOCKET_IO_TIMEOUT));

    let mut buf = Vec::with_capacity(1024);
    let mut chunk = [0u8; 1024];
    loop {
        match stream.read(&mut chunk) {
            Ok(0) => break,
            Ok(n) => {
                buf.extend_from_slice(&chunk[..n]);
                if buf.windows(4).any(|w| w == b"\r\n\r\n") || buf.len() >= MAX_REQUEST_HEADER_BYTES
                {
                    break;
                }
            }
            Err(_) => break,
        }
    }

    let req_text = String::from_utf8_lossy(&buf);
    let first_line = req_text.lines().next().unwrap_or("");
    let mut parts = first_line.split_whitespace();
    let method = parts.next().unwrap_or("");
    let target = parts.next().unwrap_or("");

    if method != "GET" {
        write_response(
            &mut stream,
            "405 Method Not Allowed",
            "text/plain; charset=utf-8",
            b"Method Not Allowed",
        );
        return;
    }

    let Some(token) = extract_token_from_path(target) else {
        write_response(
            &mut stream,
            "404 Not Found",
            "text/plain; charset=utf-8",
            b"Not Found",
        );
        return;
    };

    let body = store.lock().ok().and_then(|guard| guard.get(token));
    match body {
        Some(html) => write_response(&mut stream, "200 OK", "text/html; charset=utf-8", &html),
        None => write_response(
            &mut stream,
            "404 Not Found",
            "text/plain; charset=utf-8",
            b"Not Found",
        ),
    }
}

fn ensure_server() -> Result<(u16, Arc<Mutex<FrameStore>>), String> {
    let mut slot = SERVER
        .lock()
        .map_err(|_| "visualize_frame server lock poisoned".to_string())?;
    if let Some(handle) = slot.as_ref() {
        return Ok((handle.port, Arc::clone(&handle.store)));
    }

    let listener = TcpListener::bind(SocketAddrV4::new(Ipv4Addr::LOCALHOST, 0))
        .map_err(|e| format!("visualize_frame bind failed: {e}"))?;
    let port = listener
        .local_addr()
        .map_err(|e| format!("visualize_frame local_addr failed: {e}"))?
        .port();
    let store = Arc::new(Mutex::new(FrameStore::new(MAX_FRAMES)));
    let store_bg = Arc::clone(&store);

    std::thread::Builder::new()
        .name("visualize-frame-http".into())
        .spawn(move || {
            for incoming in listener.incoming() {
                match incoming {
                    Ok(stream) => {
                        let s = Arc::clone(&store_bg);
                        std::thread::spawn(move || handle_connection(stream, &s));
                    }
                    Err(e) if e.kind() == std::io::ErrorKind::Interrupted => continue,
                    Err(_) => break,
                }
            }
        })
        .map_err(|e| format!("visualize_frame thread spawn failed: {e}"))?;

    *slot = Some(ServerHandle {
        port,
        store: Arc::clone(&store),
    });
    Ok((port, store))
}

/// Register an HTML visualization frame and return its ephemeral loopback URL.
#[tauri::command]
pub fn visualize_frame_open(html: String) -> Result<String, String> {
    if html.len() > MAX_HTML_BYTES {
        return Err(format!(
            "visualize_frame HTML payload too large ({} bytes > limit {} bytes)",
            html.len(),
            MAX_HTML_BYTES
        ));
    }
    let (port, store) = ensure_server()?;
    let token = generate_token();
    store
        .lock()
        .map_err(|_| "visualize_frame store lock poisoned".to_string())?
        .insert(token.clone(), html.into_bytes());
    Ok(format!("http://127.0.0.1:{port}/frame/{token}"))
}

/// Remove a single visualization frame identified by its previously returned URL.
#[tauri::command]
pub fn visualize_frame_close(url: String) -> bool {
    let Some(token) = extract_token_from_url(&url) else {
        return false;
    };
    let Ok(slot) = SERVER.lock() else {
        return false;
    };
    let Some(handle) = slot.as_ref() else {
        return false;
    };
    handle
        .store
        .lock()
        .map(|mut guard| guard.remove(&token))
        .unwrap_or(false)
}

/// Clear all currently registered visualization frames.
#[tauri::command]
pub fn visualize_frame_reset() {
    if let Ok(slot) = SERVER.lock() {
        if let Some(handle) = slot.as_ref() {
            if let Ok(mut guard) = handle.store.lock() {
                guard.clear();
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::io::{Read, Write};
    use std::net::TcpStream;

    static TEST_LOCK: Lazy<Mutex<()>> = Lazy::new(|| Mutex::new(()));

    fn http_request(method: &str, url: &str) -> (String, String) {
        let parsed = url::Url::parse(url).expect("valid url");
        let host = parsed.host_str().unwrap_or("127.0.0.1");
        let port = parsed.port().expect("explicit port");
        let mut path = parsed.path().to_string();
        if let Some(q) = parsed.query() {
            path.push('?');
            path.push_str(q);
        }
        let mut stream = TcpStream::connect((host, port)).expect("connect loopback");
        stream.set_read_timeout(Some(Duration::from_secs(2))).ok();
        let req = format!("{method} {path} HTTP/1.1\r\nHost: {host}:{port}\r\nConnection: close\r\n\r\n");
        stream.write_all(req.as_bytes()).expect("write request");
        let mut resp = String::new();
        stream.read_to_string(&mut resp).expect("read response");
        let (headers, body) = resp
            .split_once("\r\n\r\n")
            .expect("valid HTTP response with header/body separator");
        (headers.to_string(), body.to_string())
    }

    #[test]
    fn open_serves_html_with_security_headers_and_close_returns_404() {
        let _guard = TEST_LOCK.lock().unwrap_or_else(|e| e.into_inner());
        let html = "<!doctype html><html><body><h1>可视化预览 OK</h1></body></html>";
        let url = visualize_frame_open(html.to_string()).expect("open should succeed");
        assert!(url.starts_with("http://127.0.0.1:"));
        assert!(url.contains("/frame/"));

        let (headers, body) = http_request("GET", &url);
        assert!(headers.starts_with("HTTP/1.1 200 OK"), "headers={headers}");
        assert!(
            headers.contains("Content-Type: text/html; charset=utf-8"),
            "missing Content-Type in {headers}"
        );
        assert!(
            headers.contains("Cache-Control: no-store"),
            "missing Cache-Control in {headers}"
        );
        assert!(
            headers.contains("X-Content-Type-Options: nosniff"),
            "missing X-Content-Type-Options in {headers}"
        );
        assert_eq!(body, html);

        assert!(visualize_frame_close(url.clone()));
        assert!(!visualize_frame_close(url.clone()));

        let (headers_after, _) = http_request("GET", &url);
        assert!(
            headers_after.starts_with("HTTP/1.1 404 Not Found"),
            "expected 404 after close, got {headers_after}"
        );
    }

    #[test]
    fn reset_clears_all_live_frames() {
        let _guard = TEST_LOCK.lock().unwrap_or_else(|e| e.into_inner());
        let u1 = visualize_frame_open("<p>frame-1</p>".into()).expect("open 1");
        let u2 = visualize_frame_open("<p>frame-2</p>".into()).expect("open 2");

        let (h1, b1) = http_request("GET", &u1);
        assert!(h1.starts_with("HTTP/1.1 200 OK"));
        assert_eq!(b1, "<p>frame-1</p>");

        visualize_frame_reset();

        let (h1_after, _) = http_request("GET", &u1);
        let (h2_after, _) = http_request("GET", &u2);
        assert!(h1_after.starts_with("HTTP/1.1 404 Not Found"));
        assert!(h2_after.starts_with("HTTP/1.1 404 Not Found"));
    }

    #[test]
    fn rejects_oversized_html_payload() {
        let oversized = "a".repeat(MAX_HTML_BYTES + 1);
        let err = visualize_frame_open(oversized).expect_err("oversized HTML must be rejected");
        assert!(err.contains("too large"), "unexpected err={err}");
    }

    #[test]
    fn evicts_oldest_frame_when_capacity_exceeded() {
        let mut store = FrameStore::new(3);
        store.insert("t1".into(), b"1".to_vec());
        store.insert("t2".into(), b"2".to_vec());
        store.insert("t3".into(), b"3".to_vec());
        assert_eq!(store.len(), 3);

        store.insert("t4".into(), b"4".to_vec());
        assert_eq!(store.len(), 3);
        assert!(store.get("t1").is_none(), "oldest frame t1 must be evicted");
        assert_eq!(store.get("t2").as_deref(), Some(&b"2"[..]));
        assert_eq!(store.get("t3").as_deref(), Some(&b"3"[..]));
        assert_eq!(store.get("t4").as_deref(), Some(&b"4"[..]));
    }

    #[test]
    fn rejects_non_get_and_unknown_or_invalid_paths() {
        let _guard = TEST_LOCK.lock().unwrap_or_else(|e| e.into_inner());
        let url = visualize_frame_open("<div>ok</div>".into()).expect("open");
        let parsed = url::Url::parse(&url).unwrap();
        let port = parsed.port().unwrap();

        let (h_post, _) = http_request("POST", &url);
        assert!(h_post.starts_with("HTTP/1.1 405 Method Not Allowed"));

        let bad_url = format!("http://127.0.0.1:{port}/frame/not-a-valid-token");
        let (h_bad, _) = http_request("GET", &bad_url);
        assert!(h_bad.starts_with("HTTP/1.1 404 Not Found"));

        let root_url = format!("http://127.0.0.1:{port}/");
        let (h_root, _) = http_request("GET", &root_url);
        assert!(h_root.starts_with("HTTP/1.1 404 Not Found"));

        let _ = visualize_frame_close(url);
    }
}
