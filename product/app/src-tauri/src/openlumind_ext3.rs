//! OpenLumind extensions batch 3 (pure helpers, Rust-native).
//! text_encoding detection / live_coalesce / session_registry TTL.

use std::collections::BTreeMap;

// ---- text_encoding: detect encoding of raw bytes ----
pub fn text_encoding_detect(data: &[u8]) -> &'static str {
    if data.len() >= 3 && &data[0..3] == b"\xef\xbb\xbf" { return "UTF-8"; }
    if data.len() >= 2 && (&data[0..2] == b"\xff\xfe" || &data[0..2] == b"\xfe\xff") { return "UTF-16"; }
    if data.is_empty() { return "UTF-8"; }
    let head = &data[..data.len().min(4096)];
    if head.contains(&0u8) { return "binary"; }
    match std::str::from_utf8(data) {
        Ok(_) => "UTF-8",
        Err(_) => {
            if data.iter().any(|b| *b >= 0x80) { "GBK" } else { "UTF-8" }
        }
    }
}

// ---- live_coalesce: merge deltas separated by <= window ms ----
pub fn coalesce(items: &[(i64, String)], window: i64) -> Vec<(i64, i64, String)> {
    let mut out: Vec<(i64, i64, String)> = Vec::new();
    for (t, text) in items {
        if let Some(last) = out.last_mut() {
            if t - last.1 <= window {
                last.2.push_str(text);
                last.1 = *t;
                continue;
            }
        }
        out.push((*t, *t, text.clone()));
    }
    out
}

// ---- session_registry: active (non-expired) sessions ----
pub fn registry_active(awake_until: &BTreeMap<String, i64>, now: i64) -> Vec<String> {
    let mut v: Vec<String> = awake_until.iter().filter(|(_, exp)| **exp > now).map(|(k, _)| k.clone()).collect();
    v.sort();
    v
}

#[tauri::command]
pub fn ol3_text_encoding_detect(data: Vec<u8>) -> String { text_encoding_detect(&data).to_string() }
#[tauri::command]
pub fn ol3_coalesce(items: Vec<(i64, String)>, window: i64) -> Vec<(i64, i64, String)> { coalesce(&items, window) }
#[tauri::command]
pub fn ol3_registry_active(pairs: Vec<(String, i64)>, now: i64) -> Vec<String> {
    let m: BTreeMap<String, i64> = pairs.into_iter().collect();
    registry_active(&m, now)
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test] fn enc() {
        assert_eq!(text_encoding_detect("中文abc".as_bytes()), "UTF-8");
        assert_eq!(text_encoding_detect(&[0xff, 0xfe, b'h', 0]), "UTF-16");
        assert_eq!(text_encoding_detect(&[0, 1, 2, 3]), "binary");
        assert_eq!(text_encoding_detect(&[0xd6, 0xd0, 0xce, 0xc4]), "GBK");
    }
    #[test] fn coalesce_test() {
        let items = vec![(0i64, "a".to_string()), (5, "b".into()), (20, "c".into()), (25, "d".into())];
        let out = coalesce(&items, 10);
        assert_eq!(out.len(), 2);
        assert_eq!(out[0], (0, 5, "ab".to_string()));
        assert_eq!(out[1].2, "cd");
    }
    #[test] fn registry() {
        let mut m = BTreeMap::new();
        m.insert("a".to_string(), 15); m.insert("b".to_string(), 5);
        assert_eq!(registry_active(&m, 10), vec!["a".to_string()]);
    }
}
