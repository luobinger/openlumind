//! OpenLumind extensions batch 2 (0.14.31-parity pure helpers, Rust-native).
//! vision_shrink / compare_versions / traffic_light / extractor_for / is_old_copy.

// ---- vision_shrink: scale longest side down to max (no upscale) ----
pub fn vision_shrink(w: i64, h: i64, max_side: i64) -> (i64, i64) {
    if w <= 0 || h <= 0 || max_side <= 0 { return (0, 0); }
    let longest = w.max(h);
    if longest <= max_side { return (w, h); }
    let s = max_side as f64 / longest as f64;
    ((w as f64 * s).round().max(1.0) as i64, (h as f64 * s).round().max(1.0) as i64)
}

// ---- compare_versions: semantic-ish numeric compare -> -1/0/1 ----
fn version_nums(v: &str) -> Vec<u64> {
    let mut out = Vec::new();
    let mut cur = String::new();
    for c in v.chars() {
        if c.is_ascii_digit() { cur.push(c); }
        else if !cur.is_empty() { out.push(cur.parse().unwrap_or(0)); cur.clear(); }
    }
    if !cur.is_empty() { out.push(cur.parse().unwrap_or(0)); }
    out
}
pub fn compare_versions(a: &str, b: &str) -> i32 {
    let mut va = version_nums(a); let mut vb = version_nums(b);
    let n = va.len().max(vb.len());
    va.resize(n, 0); vb.resize(n, 0);
    for i in 0..n {
        if va[i] > vb[i] { return 1; }
        if va[i] < vb[i] { return -1; }
    }
    0
}

// ---- traffic_light: status -> colour ----
pub fn traffic_light(state: &str) -> &'static str {
    match state.trim().to_lowercase().as_str() {
        "" | "idle" | "done" | "complete" | "ready" | "ok" => "green",
        "running" | "busy" | "working" | "thinking" | "pending" => "amber",
        "error" | "failed" | "blocked" | "timeout" => "red",
        _ => "grey",
    }
}

// ---- extractor_for: document extension -> extractor ----
pub fn extractor_for(ext: &str) -> Option<&'static str> {
    let e = ext.trim().trim_start_matches('.').to_lowercase();
    Some(match e.as_str() {
        "pdf" => "pdf", "docx" => "docx", "doc" => "doc-legacy",
        "xlsx" => "xlsx", "xls" => "xls-legacy", "pptx" => "pptx", "ppt" => "ppt-legacy",
        "odt" | "ods" | "odp" => "odf", "txt" | "md" | "csv" | "tsv" | "json" => "text",
        "html" | "htm" => "html", "rtf" => "rtf", "epub" => "epub",
        _ => return None,
    })
}

// ---- is_old_copy: stale duplicate filename? ----
pub fn is_old_copy(name: &str) -> bool {
    let l = name.to_lowercase();
    if l.contains("copy") || l.contains("副本") || l.ends_with(".bak") || l.ends_with('~') { return true; }
    // "(N)" marker
    let b: Vec<char> = l.chars().collect();
    let mut i = 0;
    while i < b.len() {
        if b[i] == '(' {
            let mut j = i + 1; let mut digits = false;
            while j < b.len() && b[j].is_ascii_digit() { digits = true; j += 1; }
            if digits && j < b.len() && b[j] == ')' { return true; }
        }
        i += 1;
    }
    false
}

#[tauri::command]
pub fn ol2_vision_shrink(w: i64, h: i64, max_side: i64) -> (i64, i64) { vision_shrink(w, h, max_side) }
#[tauri::command]
pub fn ol2_compare_versions(a: String, b: String) -> i32 { compare_versions(&a, &b) }
#[tauri::command]
pub fn ol2_traffic_light(state: String) -> String { traffic_light(&state).to_string() }
#[tauri::command]
pub fn ol2_extractor_for(ext: String) -> Option<String> { extractor_for(&ext).map(|s| s.to_string()) }
#[tauri::command]
pub fn ol2_is_old_copy(name: String) -> bool { is_old_copy(&name) }

#[cfg(test)]
mod tests {
    use super::*;
    #[test] fn shrink() {
        assert_eq!(vision_shrink(4000, 2000, 1000), (1000, 500));
        assert_eq!(vision_shrink(100, 100, 1000), (100, 100));
        assert_eq!(vision_shrink(0, 10, 100), (0, 0));
    }
    #[test] fn vercmp() {
        assert_eq!(compare_versions("0.14.9", "0.14.31"), -1);
        assert_eq!(compare_versions("1.2.0", "1.2"), 0);
        assert_eq!(compare_versions("0.14.31", "0.14.7"), 1);
    }
    #[test] fn light() {
        assert_eq!(traffic_light("idle"), "green");
        assert_eq!(traffic_light("running"), "amber");
        assert_eq!(traffic_light("error"), "red");
        assert_eq!(traffic_light("weird"), "grey");
    }
    #[test] fn extractor() {
        assert_eq!(extractor_for("PDF"), Some("pdf"));
        assert_eq!(extractor_for(".docx"), Some("docx"));
        assert_eq!(extractor_for("exe"), None);
    }
    #[test] fn oldcopy() {
        for n in ["report copy.txt","a (1).txt","x 副本.docx","a.bak","y~"] { assert!(is_old_copy(n), "{n}"); }
        for n in ["report.txt","main.rs"] { assert!(!is_old_copy(n), "{n}"); }
    }
}
