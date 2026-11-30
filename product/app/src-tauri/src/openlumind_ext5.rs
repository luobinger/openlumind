//! OpenLumind extensions batch 5 (pure helpers, Rust-native).
//! diff_nodes (shallow JSON diff) / toolchains / normalize_code / is_code.
use serde_json::{json, Map, Value};

pub fn diff_nodes(a: &Value, b: &Value) -> Value {
    let ao = a.as_object().cloned().unwrap_or_default();
    let bo = b.as_object().cloned().unwrap_or_default();
    let mut added = Map::new();
    let mut removed = Map::new();
    let mut changed = Map::new();
    for (k, v) in bo.iter() {
        if !ao.contains_key(k) { added.insert(k.clone(), v.clone()); }
    }
    for (k, v) in ao.iter() {
        if !bo.contains_key(k) { removed.insert(k.clone(), v.clone()); }
        else if bo.get(k) != Some(v) {
            changed.insert(k.clone(), json!({"from": v, "to": bo.get(k).unwrap()}));
        }
    }
    json!({"added": Value::Object(added), "removed": Value::Object(removed), "changed": Value::Object(changed)})
}

const TOOLCHAIN: &[(&str, &str)] = &[
    ("node","javascript"),("npm","javascript"),("pnpm","javascript"),("yarn","javascript"),
    ("python3","python"),("python","python"),("pip3","python"),("poetry","python"),("uv","python"),
    ("cargo","rust"),("rustc","rust"),("go","go"),("java","java"),("mvn","java"),("gradle","java"),
    ("ruby","ruby"),("gem","ruby"),("composer","php"),("php","php"),("dotnet","dotnet"),
];
pub fn toolchains(available: &[String]) -> Vec<String> {
    let set: std::collections::HashSet<&str> = available.iter().map(|s| s.as_str()).collect();
    let mut out: Vec<String> = Vec::new();
    for (cmd, lang) in TOOLCHAIN {
        if set.contains(*cmd) && !out.iter().any(|l| l == lang) { out.push((*lang).to_string()); }
    }
    out
}

pub fn normalize_code(s: &str) -> String {
    s.chars().filter(|c| !c.is_whitespace() && *c != '-').map(|c| c.to_ascii_uppercase()).collect()
}
pub fn is_code(s: &str) -> bool {
    let n = normalize_code(s);
    let len = n.chars().count();
    len >= 4 && len <= 12 && n.chars().all(|c| c.is_ascii_alphanumeric())
}

#[tauri::command]
pub fn ol5_diff_nodes(a: Value, b: Value) -> Value { diff_nodes(&a, &b) }
#[tauri::command]
pub fn ol5_toolchains(available: Vec<String>) -> Vec<String> { toolchains(&available) }
#[tauri::command]
pub fn ol5_normalize_code(s: String) -> String { normalize_code(&s) }
#[tauri::command]
pub fn ol5_is_code(s: String) -> bool { is_code(&s) }

#[cfg(test)]
mod tests {
    use super::*;
    #[test] fn diff() {
        let a = json!({"a":1,"b":2}); let b = json!({"b":3,"c":4});
        let d = diff_nodes(&a,&b);
        assert_eq!(d["added"], json!({"c":4}));
        assert_eq!(d["removed"], json!({"a":1}));
        assert_eq!(d["changed"], json!({"b":{"from":2,"to":3}}));
    }
    #[test] fn chains() {
        let v = vec!["node".to_string(),"cargo".to_string(),"python3".to_string()];
        assert_eq!(toolchains(&v), vec!["javascript","python","rust"]);
    }
    #[test] fn codes() {
        assert_eq!(normalize_code(" ab-12 34 "), "AB1234");
        assert!(is_code("ab-12 34"));
        assert!(!is_code("!!"));
    }
}
