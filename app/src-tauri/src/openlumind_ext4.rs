//! OpenLumind extensions batch 4 (pure helpers, Rust-native).
//! image_region clamp / split_args / normalize_root / stale_copies.

pub fn clamp_region(x: i64, y: i64, w: i64, h: i64, img_w: i64, img_h: i64) -> (i64, i64, i64, i64) {
    let x = x.clamp(0, img_w.max(0));
    let y = y.clamp(0, img_h.max(0));
    let w = if img_w > x { w.clamp(1, img_w - x) } else { 1 };
    let h = if img_h > y { h.clamp(1, img_h - y) } else { 1 };
    (x, y, w, h)
}

pub fn split_args(s: &str) -> Vec<String> {
    let mut out = Vec::new();
    let mut cur = String::new();
    let mut quote: Option<char> = None;
    for ch in s.chars() {
        match quote {
            Some(qc) => { if ch == qc { quote = None; } else { cur.push(ch); } }
            None => {
                if ch == '"' || ch == '\'' { quote = Some(ch); }
                else if ch.is_whitespace() { if !cur.is_empty() { out.push(std::mem::take(&mut cur)); } }
                else { cur.push(ch); }
            }
        }
    }
    if !cur.is_empty() { out.push(cur); }
    out
}

pub fn normalize_root(path: &str) -> String {
    let p = path.trim().replace('\\', "/");
    let collapsed = {
        let mut s = String::with_capacity(p.len());
        let mut prev_slash = false;
        for c in p.chars() {
            if c == '/' { if !prev_slash { s.push(c); } prev_slash = true; }
            else { s.push(c); prev_slash = false; }
        }
        s
    };
    let trimmed = collapsed.trim_end_matches('/');
    if trimmed.is_empty() { "/".to_string() } else { trimmed.to_string() }
}

pub fn stale_copies(names: &[String]) -> Vec<String> {
    names.iter().filter(|n| crate::openlumind_ext2::is_old_copy(n)).cloned().collect()
}

#[tauri::command]
pub fn ol4_clamp_region(x: i64, y: i64, w: i64, h: i64, img_w: i64, img_h: i64) -> (i64, i64, i64, i64) {
    clamp_region(x, y, w, h, img_w, img_h)
}
#[tauri::command]
pub fn ol4_split_args(s: String) -> Vec<String> { split_args(&s) }
#[tauri::command]
pub fn ol4_normalize_root(path: String) -> String { normalize_root(&path) }
#[tauri::command]
pub fn ol4_stale_copies(names: Vec<String>) -> Vec<String> { stale_copies(&names) }

#[cfg(test)]
mod tests {
    use super::*;
    #[test] fn clamp() {
        assert_eq!(clamp_region(-10, -5, 100, 50, 200, 120), (0, 0, 100, 50));
        assert_eq!(clamp_region(180, 100, 100, 100, 200, 120), (180, 100, 20, 20));
        assert_eq!(clamp_region(0, 0, 0, 0, 100, 100), (0, 0, 1, 1));
    }
    #[test] fn split() {
        assert_eq!(split_args("GET key"), vec!["GET", "key"]);
        assert_eq!(split_args("SET k \"hello world\""), vec!["SET", "k", "hello world"]);
    }
    #[test] fn root() {
        assert_eq!(normalize_root("/tmp//a/"), "/tmp/a");
        assert_eq!(normalize_root("\\\\server\\share\\"), "/server/share");
    }
    #[test] fn stale() {
        let names = vec!["report.txt".to_string(), "report copy.txt".to_string(), "a (1).txt".to_string(), "a.bak".to_string()];
        assert_eq!(stale_copies(&names), vec!["report copy.txt".to_string(), "a (1).txt".to_string(), "a.bak".to_string()]);
    }
}
