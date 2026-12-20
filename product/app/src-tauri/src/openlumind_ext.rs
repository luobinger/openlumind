//! OpenLumind extensions: 0.14.31-parity helpers ported into the app (Rust).
//! Pure logic (assembly_frame / gateway_route / deep_links / ui_language) with
//! unit tests; image_clipboard is a macOS command. These lift capabilities that
//! existed only in the reverse-engineering recon into the client itself.

use serde_json::{json, Value};

// ---- assembly_frame: 4-byte little-endian length prefix ----
pub fn frame(payload: &[u8]) -> Vec<u8> {
    let mut out = Vec::with_capacity(4 + payload.len());
    out.extend_from_slice(&(payload.len() as u32).to_le_bytes());
    out.extend_from_slice(payload);
    out
}

pub fn unframe(buf: &[u8]) -> Vec<Vec<u8>> {
    let mut out = Vec::new();
    let mut i = 0usize;
    while i + 4 <= buf.len() {
        let n = u32::from_le_bytes([buf[i], buf[i + 1], buf[i + 2], buf[i + 3]]) as usize;
        if i + 4 + n > buf.len() { break; }
        out.push(buf[i + 4..i + 4 + n].to_vec());
        i += 4 + n;
    }
    out
}

// ---- gateway_route: local gateway look/run/pubkey routing ----
pub fn gateway_route(path: &str) -> Option<&'static str> {
    let p = path.split('?').next().unwrap_or("");
    match p {
        "/look" => Some("look"),
        "/run" => Some("run"),
        "/api/crypto/pubkey" => Some("mse_pubkey"),
        _ => None,
    }
}

// ---- deep_links: parse/validate openlumind:// (or openlumind-next://) ----
pub fn parse_deep_link(url: &str) -> Option<Value> {
    let u = url.trim();
    let (scheme, rest) = u.split_once("://")?;
    let scheme = scheme.to_lowercase();
    if scheme != "openlumind" && scheme != "openlumind-next" { return None; }
    let (authority, after) = match rest.split_once('/') { Some((a, p)) => (a, p), None => (rest, "") };
    let (path, query) = match after.split_once('?') { Some((p, q)) => (p, q), None => (after, "") };
    let mut map = serde_json::Map::new();
    for kv in query.split('&').filter(|s| !s.is_empty()) {
        let (k, v) = match kv.split_once('=') { Some((k, v)) => (k, v), None => (kv, "") };
        map.insert(k.to_string(), Value::String(v.to_string()));
    }
    Some(json!({"scheme": scheme, "host": authority.to_lowercase(), "path": path, "query": Value::Object(map)}))
}

// ---- ui_language: normalize BCP-47 / pick best available ----
pub fn normalize_lang(tag: &str) -> String {
    let norm = tag.trim().replace('_', "-");
    let parts: Vec<&str> = norm.split('-').collect();
    if parts.is_empty() || parts[0].is_empty() { return "en".into(); }
    let mut out = vec![parts[0].to_lowercase()];
    for p in &parts[1..] {
        out.push(if p.chars().count() == 2 { p.to_uppercase() } else { p.to_string() });
    }
    out.join("-")
}

pub fn pick_language(available: &[String], preferred: &str) -> String {
    let pref = normalize_lang(preferred);
    if let Some(hit) = available.iter().find(|a| normalize_lang(a) == pref) { return hit.clone(); }
    let base = pref.split('-').next().unwrap_or("");
    if let Some(hit) = available.iter().find(|a| normalize_lang(a).split('-').next().unwrap_or("") == base) {
        return hit.clone();
    }
    available.first().cloned().unwrap_or_else(|| "en".into())
}

// ---- tauri commands ----
#[tauri::command]
pub fn ol_frame(payload: Vec<u8>) -> Vec<u8> { frame(&payload) }

#[tauri::command]
pub fn ol_unframe(buf: Vec<u8>) -> Vec<Vec<u8>> { unframe(&buf) }

#[tauri::command]
pub fn ol_gateway_route(path: String) -> Option<String> { gateway_route(&path).map(|s| s.to_string()) }

#[tauri::command]
pub fn ol_parse_deep_link(url: String) -> Option<Value> { parse_deep_link(&url) }

#[tauri::command]
pub fn ol_normalize_lang(tag: String) -> String { normalize_lang(&tag) }

#[tauri::command]
pub fn ol_pick_language(available: Vec<String>, preferred: String) -> String { pick_language(&available, &preferred) }

#[tauri::command]
pub fn ol_copy_image(path: String) -> Result<bool, String> {
    let resolved = crate::files::require_inside_workspace(&path, false)?;
    if !resolved.exists() { return Ok(false); }
    const SCRIPT: &str = "on run argv\n  set the clipboard to (read (POSIX file (item 1 of argv)) as «class PNGf»)\nend run";
    std::process::Command::new("osascript")
        .arg("-e")
        .arg(SCRIPT)
        .arg("--")
        .arg(&resolved)
        .status()
        .map(|s| s.success())
        .map_err(|e| e.to_string())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn frame_roundtrip() {
        let a = b"hello".to_vec();
        let b = b"{\"x\":1}".to_vec();
        let mut buf = frame(&a); buf.extend_from_slice(&frame(&b));
        assert_eq!(unframe(&buf), vec![a, b]);
        let mut partial = frame(&b"hi".to_vec()); partial.extend_from_slice(&[2, 0]);
        assert_eq!(unframe(&partial).len(), 1);
    }

    #[test]
    fn route_table() {
        assert_eq!(gateway_route("/look"), Some("look"));
        assert_eq!(gateway_route("/run?x=1"), Some("run"));
        assert_eq!(gateway_route("/api/crypto/pubkey"), Some("mse_pubkey"));
        assert_eq!(gateway_route("/nope"), None);
    }

    #[test]
    fn deep_link_parse() {
        let v = parse_deep_link("openlumind://auth/callback?token=abc&state=1").unwrap();
        assert_eq!(v["scheme"], "openlumind");
        assert_eq!(v["host"], "auth");
        assert_eq!(v["path"], "callback");
        assert_eq!(v["query"]["token"], "abc");
        assert!(parse_deep_link("https://evil/x").is_none());
        assert_eq!(parse_deep_link("openlumind-next://open/x").unwrap()["scheme"], "openlumind-next");
        assert!(parse_deep_link("legacy-scheme://open/x").is_none());
    }

    #[test]
    fn lang_norm_pick() {
        assert_eq!(normalize_lang("ZH_cn"), "zh-CN");
        assert_eq!(pick_language(&["en-US".into(), "zh-CN".into()], "zh"), "zh-CN");
        assert_eq!(pick_language(&["en-US".into(), "ja-JP".into()], "fr"), "en-US");
    }

    #[test]
    fn copy_image_rejects_paths_outside_workspace() {
        let _roots_guard = crate::files::roots_serial();
        assert!(ol_copy_image("/etc/passwd".into()).is_err());
    }
}
