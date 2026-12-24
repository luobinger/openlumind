//! 命名密钥库：值存 macOS Keychain，备注/元数据存 0600 JSON 索引。
//!
//! 前端（dist 构建产物）会调用下面五个命令：
//! `secret_vault_{list,set,note,delete,scrub}`。这些命令此前从未注册进 Tauri，
//! 于是用户点 "存进密钥库" 得到 `Command secret_vault_set not found`，而前端的错误映射又把
//! 它包装成 "系统钥匙串存取失败"。
//!
//! 设计约束：
//! - 值绝不回传前端：`list` 只给名字与备注；`scrub` 只给打码后的文本。
//! - 索引是清单的唯一来源，避免 `security dump-keychain` 全量枚举钥匙串。
//! - 索引原子替换 + 0600；失败不静默吞掉，按 `SECRET_VAULT_*` 错误码返回。
//! - `security add-generic-password -w <值>` 会把值短暂放进 argv（无 shell 参与，
//!   不会被解释），这与原版行为一致；唯一更安全的替代是引入 Security.framework
//!   FFI，代价是大量 unsafe，当前不做。
use serde_json::{json, Value};
use std::collections::BTreeMap;
use std::fs;
use std::path::{Path, PathBuf};

const SERVICE: &str = "OpenLumind 密钥库";
const INDEX_FILE: &str = "secret_vault_index.json";

#[derive(Clone, Default)]
pub(crate) struct RelayRedaction {
    replacements: Vec<(String, String)>,
}

impl RelayRedaction {
    pub(crate) fn redact(&mut self, value: &mut Value, terms: &[String]) -> Result<(), String> {
        match value {
            Value::String(text) => {
                if text.contains("[REDACTED") { return Err("RELAY_REDACTION: unresolved input placeholder".into()); }
                let mut matches: Vec<(String, &'static str)> = terms.iter().filter(|term| !term.is_empty())
                    .map(|term| (term.clone(), "TERM")).collect();
                if let Ok(home) = std::env::var("HOME") { if home.len() > 1 { matches.push((home, "TERM")); } }
                let paths = regex::Regex::new(r#"[A-Za-z]:\\[^\s\"'<>;,{}\[\]]*|(?:\$HOME|~|/(?:Users|home|Volumes|private|tmp|workspace|workspaces|opt|srv|var|mnt|media))(?:[/\\][^\s\"'<>;,{}\[\]]*)?"#).unwrap();
                matches.extend(paths.find_iter(text).map(|found| (found.as_str().to_string(), "TERM")));
                let emails = regex::Regex::new(r"[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}").unwrap();
                matches.extend(emails.find_iter(text).map(|found| (found.as_str().to_string(), "PII")));
                let ips = regex::Regex::new(r"(?:\d{1,3}\.){3}\d{1,3}|\[?[fF][cCdDeE][0-9a-fA-F:]+\]?").unwrap();
                matches.extend(ips.find_iter(text).filter_map(|found| {
                    let raw = found.as_str();
                    let ip = raw.trim_matches(['[', ']']).parse::<std::net::IpAddr>().ok()?;
                    let sensitive = match ip {
                        std::net::IpAddr::V4(ip) => ip.is_private() || ip.is_loopback() || ip.is_link_local() || (ip.octets()[0] == 100 && ip.octets()[1] & 0xc0 == 64),
                        std::net::IpAddr::V6(ip) => ip.is_unique_local() || ip.is_unicast_link_local(),
                    };
                    sensitive.then(|| (raw.to_string(), "PII"))
                }));
                matches.sort_by(|left, right| right.0.len().cmp(&left.0.len()));
                matches.dedup();
                let original = text.clone();
                let mut output = String::new();
                let mut offset = 0;
                while offset < original.len() {
                    if let Some((raw, kind)) = matches.iter().find(|(raw, _)| original[offset..].starts_with(raw)) {
                        let marker = if let Some((marker, _)) = self.replacements.iter().find(|(_, prior)| prior == raw) {
                            marker.clone()
                        } else {
                            let marker = format!("[REDACTED_{kind}#{}]", self.replacements.len() + 1);
                            self.replacements.push((marker.clone(), raw.clone()));
                            marker
                        };
                        output.push_str(&marker);
                        offset += raw.len();
                    } else {
                        let next = original[offset..].chars().next().unwrap();
                        output.push(next);
                        offset += next.len_utf8();
                    }
                }
                *text = output;
            }
            Value::Array(items) => for item in items { self.redact(item, terms)?; },
            Value::Object(fields) => {
                let mut scrubbed = serde_json::Map::new();
                for (key, mut item) in std::mem::take(fields) {
                    let mut key = Value::String(key);
                    self.redact(&mut key, terms)?;
                    self.redact(&mut item, terms)?;
                    if scrubbed.insert(key.as_str().unwrap().to_string(), item).is_some() { return Err("RELAY_REDACTION: duplicate key".into()); }
                }
                *fields = scrubbed;
            },
            _ => {}
        }
        Ok(())
    }

    pub(crate) fn restore(&self, text: &str) -> Result<String, String> {
        let mut output = String::new();
        let mut rest = text;
        while let Some(start) = rest.find("[REDACTED") {
            output.push_str(&rest[..start]);
            let marked = &rest[start..];
            let end = marked.find(']').ok_or("RELAY_RESTORE: incomplete placeholder; write refused")?;
            let marker = &marked[..=end];
            let (_, raw) = self.replacements.iter().find(|(known, _)| known == marker)
                .ok_or("RELAY_RESTORE: unknown placeholder; write refused")?;
            output.push_str(raw);
            rest = &marked[end + 1..];
        }
        output.push_str(rest);
        Ok(output)
    }

    pub(crate) fn restore_value(&self, value: &mut Value) -> Result<(), String> {
        match value {
            Value::String(text) => *text = self.restore(text)?,
            Value::Array(items) => for item in items { self.restore_value(item)?; },
            Value::Object(fields) => {
                let mut restored = serde_json::Map::new();
                for (key, mut item) in std::mem::take(fields) {
                    self.restore_value(&mut item)?;
                    if restored.insert(self.restore(&key)?, item).is_some() { return Err("RELAY_RESTORE: duplicate key; write refused".into()); }
                }
                *fields = restored;
            },
            _ => {}
        }
        Ok(())
    }
}

#[cfg(test)]
mod relay_tests {
    use super::*;
    #[test]
    fn private_terms_paths_and_pii_round_trip_without_partial_leaks() {
        let original = json!({"content": "$HOME /Users/alice/private/project 192.168.12.34 /Volumes/drive/conda 秘密项目"});
        let mut value = original.clone();
        let mut redaction = RelayRedaction::default();
        redaction.redact(&mut value, &["秘密项目".into()]).unwrap();
        let wire = value.to_string();
        for raw in ["$HOME", "alice", "private/project", "192.168.12.34", "drive/conda", "秘密项目"] { assert!(!wire.contains(raw)); }
        assert!(wire.contains("[REDACTED_TERM#"));
        assert!(wire.contains("[REDACTED_PII#"));
        redaction.restore_value(&mut value).unwrap();
        assert_eq!(value, original);
        for marker in ["[REDACTED_TERM#999]", "[REDACTED_PII#", "[REDACTED]"] { assert!(redaction.restore(marker).is_err()); }
    }
}

/// 系统变量不能当密钥名：前端会把名字注入命令环境，覆盖它们会破坏 shell。
const SYSTEM_VARS: &[&str] = &[
    "PATH", "HOME", "SHELL", "USER", "PWD", "OLDPWD", "TMPDIR", "LANG", "LC_ALL", "TERM",
    "HOSTNAME", "EDITOR", "VISUAL", "CDPATH", "IFS", "PS1", "PS2", "BASH_ENV", "ENV",
];

fn err(code: &str, detail: &str) -> String {
    // 前端 hc() 按 "SECRET_VAULT_<CODE>:" 前缀分类，冒号后是展示给用户的说明。
    format!("{code}: {detail}")
}

fn valid_name(name: &str) -> bool {
    let bytes = name.as_bytes();
    if bytes.is_empty() || bytes.len() > 64 {
        return false;
    }
    if !bytes[0].is_ascii_alphabetic() && bytes[0] != b'_' {
        return false;
    }
    if !bytes[1..]
        .iter()
        .all(|b| b.is_ascii_alphanumeric() || *b == b'_')
    {
        return false;
    }
    let upper = name.to_ascii_uppercase();
    !SYSTEM_VARS.contains(&upper.as_str())
}

fn index_path(app: &tauri::AppHandle) -> Result<PathBuf, String> {
    use tauri::Manager;
    app.path()
        .app_data_dir()
        .map(|dir| dir.join(INDEX_FILE))
        .map_err(|e| err("SECRET_VAULT_INDEX", &format!("应用目录不可用: {e}")))
}

fn load_index(path: &Path) -> Result<BTreeMap<String, Value>, String> {
    let raw = match fs::read_to_string(path) {
        Ok(raw) => raw,
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => return Ok(BTreeMap::new()),
        Err(e) => return Err(err("SECRET_VAULT_INDEX", &format!("读索引失败: {e}"))),
    };
    match serde_json::from_str::<BTreeMap<String, Value>>(&raw) {
        Ok(map) => Ok(map),
        Err(e) => Err(err("SECRET_VAULT_INDEX", &format!("索引格式损坏: {e}"))),
    }
}

fn save_index(path: &Path, index: &BTreeMap<String, Value>) -> Result<(), String> {
    if let Some(parent) = path.parent() {
        fs::create_dir_all(parent)
            .map_err(|e| err("SECRET_VAULT_INDEX", &format!("建索引目录失败: {e}")))?;
    }
    let tmp = path.with_extension("json.tmp");
    let raw = serde_json::to_vec_pretty(index)
        .map_err(|e| err("SECRET_VAULT_INDEX", &format!("索引序列化失败: {e}")))?;
    {
        use std::io::Write;
        let mut options = fs::OpenOptions::new();
        options.write(true).create(true).truncate(true);
        #[cfg(unix)]
        {
            use std::os::unix::fs::OpenOptionsExt;
            options.mode(0o600);
        }
        let mut file = options
            .open(&tmp)
            .map_err(|e| err("SECRET_VAULT_INDEX", &format!("写临时索引失败: {e}")))?;
        file.write_all(&raw)
            .and_then(|_| file.sync_all())
            .map_err(|e| err("SECRET_VAULT_INDEX", &format!("落盘索引失败: {e}")))?;
    }
    fs::rename(&tmp, path)
        .map_err(|e| err("SECRET_VAULT_INDEX", &format!("替换索引失败: {e}")))
}

fn sec(args: &[&str]) -> Result<(std::process::ExitStatus, String, String), String> {
    let output = std::process::Command::new("security")
        .args(args)
        .output()
        .map_err(|e| err("SECRET_VAULT_KEYCHAIN", &format!("无法执行 security: {e}")))?;
    Ok((
        output.status,
        String::from_utf8_lossy(&output.stdout).into_owned(),
        String::from_utf8_lossy(&output.stderr).into_owned(),
    ))
}

fn first_line(text: &str) -> String {
    text.lines()
        .next()
        .unwrap_or("")
        .trim()
        .chars()
        .take(120)
        .collect()
}

fn keychain_set_with_data(name: &str, value: &str) -> Result<(), String> {
    let mut child = std::process::Command::new("security")
        .args(["add-generic-password", "-U", "-s", SERVICE, "-a", name, "-w"])
        .stdin(std::process::Stdio::piped())
        .stdout(std::process::Stdio::null())
        .stderr(std::process::Stdio::piped())
        .spawn()
        .map_err(|e| err("SECRET_VAULT_KEYCHAIN", &format!("无法执行 security: {e}")))?;
    if let Some(mut stdin) = child.stdin.take() {
        use std::io::Write;
        stdin
            .write_all(value.as_bytes())
            .and_then(|_| stdin.flush())
            .map_err(|e| err("SECRET_VAULT_KEYCHAIN", &format!("写入密钥失败: {e}")))?;
    }
    let output = child
        .wait_with_output()
        .map_err(|e| err("SECRET_VAULT_KEYCHAIN", &format!("等待 security 失败: {e}")))?;
    if !output.status.success() {
        return Err(err(
            "SECRET_VAULT_KEYCHAIN",
            &first_line(&String::from_utf8_lossy(&output.stderr)),
        ));
    }
    Ok(())
}

/// 读一个值。`None` 只表示"钥匙串里没这一条"，其它失败都必须冒泡。
fn keychain_get(name: &str) -> Result<Option<String>, String> {
    let (status, stdout, stderr) =
        sec(&["find-generic-password", "-s", SERVICE, "-a", name, "-w"])?;
    if status.success() {
        return Ok(Some(stdout.trim_end_matches('\n').to_string()));
    }
    let low = stderr.to_ascii_lowercase();
    if low.contains("could not be found") || low.contains("item not found") {
        return Ok(None);
    }
    Err(err("SECRET_VAULT_KEYCHAIN", &first_line(&stderr)))
}

/// Resolve named secrets from the vault for direct child-process environment injection
/// (values never traverse the frontend or LLM context).
pub(crate) fn resolve_for_spawn(names: &[String]) -> Result<Vec<(String, String)>, String> {
    let mut out = Vec::new();
    for name in names {
        if !valid_name(name) {
            continue;
        }
        if let Ok(Some(val)) = keychain_get(name) {
            out.push((name.clone(), val));
        }
    }
    Ok(out)
}

fn keychain_delete(name: &str) -> Result<bool, String> {
    let (status, _, stderr) =
        sec(&["delete-generic-password", "-s", SERVICE, "-a", name])?;
    if status.success() {
        return Ok(true);
    }
    let low = stderr.to_ascii_lowercase();
    if low.contains("could not be found") || low.contains("item not found") {
        return Ok(false);
    }
    Err(err("SECRET_VAULT_KEYCHAIN", &first_line(&stderr)))
}

fn note_of(entry: Option<&Value>) -> String {
    entry
        .and_then(|v| v.get("note"))
        .and_then(Value::as_str)
        .unwrap_or("")
        .to_string()
}

fn hint_of_value(value: &str) -> String {
    // H8: 提示只给长度形态，绝不带原文字符——head/tail 泄漏等于在索引里
    // 存了一份可供猜测/比对的密钥指纹，且 list 接口会把它发回前端。
    let _ = value;
    "••••".to_string()
}

fn hint_of(entry: Option<&Value>) -> String {
    entry
        .and_then(|v| v.get("hint"))
        .and_then(Value::as_str)
        .unwrap_or("")
        .to_string()
}

#[tauri::command]
pub fn secret_vault_list(app: tauri::AppHandle) -> Result<Value, String> {
    let path = index_path(&app)?;
    let index = load_index(&path)?;
    let items: Vec<Value> = index
        .iter()
        .map(|(name, entry)| {
            json!({
                "name": name,
                "note": note_of(Some(entry)),
                "hint": hint_of(Some(entry)),
            })
        })
        .collect();
    Ok(json!({"items": items, "armed": !items.is_empty()}))
}

#[tauri::command]
pub fn secret_vault_set(
    app: tauri::AppHandle,
    name: String,
    value: String,
    note: Option<String>,
) -> Result<Value, String> {
    if !valid_name(&name) {
        return Err(err("SECRET_VAULT_BAD_NAME", &name));
    }
    if value.chars().count() < 4 {
        return Err(err("SECRET_VAULT_TOO_SHORT", "至少 4 个字符"));
    }
    let note = note.unwrap_or_default();
    // 备注每次都会发给模型；把密钥本身写进去等于绕过打码。
    if !note.is_empty() && note.contains(&value) {
        return Err(err("SECRET_VAULT_NOTE_HAS_VALUE", &name));
    }

    let path = index_path(&app)?;
    let mut index = load_index(&path)?;
    let previous = index.clone();

    let mut entry = index.remove(&name).unwrap_or_else(|| json!({}));
    let obj = entry.as_object_mut().ok_or_else(|| {
        err("SECRET_VAULT_INDEX", &format!("{name} 的索引条目格式异常"))
    })?;
    if note.is_empty() {
        obj.remove("note");
    } else {
        obj.insert("note".into(), json!(note));
    }
    obj.insert("hint".into(), json!(hint_of_value(&value)));
    index.insert(name.clone(), entry);

    // 先提交索引再写钥匙串：钥匙串失败时可以用快照回滚，不会留下无索引的孤儿条目。
    if let Err(e) = save_index(&path, &index) {
        return Err(e);
    }
    if let Err(e) = keychain_set_with_data(&name, &value) {
        let _ = save_index(&path, &previous);
        return Err(e);
    }
    Ok(json!({"ok": true, "name": name}))
}

#[tauri::command]
pub fn secret_vault_note(
    app: tauri::AppHandle,
    name: String,
    note: String,
) -> Result<Value, String> {
    if !valid_name(&name) {
        return Err(err("SECRET_VAULT_BAD_NAME", &name));
    }
    // 已存值的名字不允许再加备注：值没回传，无法验证备注里是否藏了密钥。
    if keychain_get(&name)?.is_some() {
        return Err(err("SECRET_VAULT_NOTE_HAS_VALUE", &name));
    }
    let path = index_path(&app)?;
    let mut index = load_index(&path)?;
    let entry = index.get_mut(&name).ok_or_else(|| {
        err("SECRET_VAULT_UNKNOWN", &name)
    })?;
    let obj = entry.as_object_mut().ok_or_else(|| {
        err("SECRET_VAULT_INDEX", &format!("{name} 的索引条目格式异常"))
    })?;
    if note.is_empty() {
        obj.remove("note");
    } else {
        obj.insert("note".into(), json!(note));
    }
    save_index(&path, &index)?;
    Ok(json!({"ok": true, "name": name}))
}

#[tauri::command]
pub fn secret_vault_delete(app: tauri::AppHandle, name: String) -> Result<Value, String> {
    if !valid_name(&name) {
        return Err(err("SECRET_VAULT_BAD_NAME", &name));
    }
    let path = index_path(&app)?;
    let mut index = load_index(&path)?;
    let had_keychain_entry = keychain_delete(&name)?;
    let had_index_entry = index.remove(&name).is_some();
    if !had_keychain_entry && !had_index_entry {
        return Err(err("SECRET_VAULT_UNKNOWN", &name));
    }
    save_index(&path, &index)?;
    Ok(json!({"ok": true, "name": name}))
}

/// 把已知密钥值替换成 `[VAULT:NAME]`。长值先替换，避免短值把长值切碎。
fn scrub_with(secrets: &[(String, String)], text: &str) -> String {
    let mut pairs: Vec<&(String, String)> = secrets
        .iter()
        .filter(|(_, value)| value.chars().count() >= 4)
        .collect();
    pairs.sort_by(|a, b| b.1.len().cmp(&a.1.len()));
    let mut out = text.to_string();
    for (name, value) in pairs {
        if out.contains(value) {
            out = out.replace(value, &format!("[VAULT:{name}]"));
        }
    }
    out
}

#[tauri::command]
pub fn secret_vault_scrub(app: tauri::AppHandle, text: String) -> Result<String, String> {
    let path = index_path(&app)?;
    let index = load_index(&path)?;
    let mut secrets = Vec::new();
    for name in index.keys() {
        if let Some(value) = keychain_get(name)? {
            secrets.push((name.clone(), value));
        }
    }
    Ok(scrub_with(&secrets, &text))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn name_rules() {
        assert!(valid_name("API_KEY"));
        assert!(valid_name("_private"));
        assert!(!valid_name("1key"));
        assert!(!valid_name("has-dash"));
        assert!(!valid_name(""));
        assert!(!valid_name("PATH"));
        assert!(!valid_name("home"));
        assert!(!valid_name(&"a".repeat(65)));
    }

    #[test]
    fn scrub_replaces_longest_first() {
        let secrets = vec![
            ("SHORT".into(), "abcd".into()),
            ("LONG".into(), "abcdefgh".into()),
        ];
        assert_eq!(
            scrub_with(&secrets, "x abcdefgh y abcd z"),
            "x [VAULT:LONG] y [VAULT:SHORT] z"
        );
    }

    #[test]
    fn scrub_ignores_too_short_values() {
        let secrets = vec![("TINY".into(), "abc".into())];
        assert_eq!(scrub_with(&secrets, "abc"), "abc");
    }

    #[test]
    fn error_codes_are_frontend_parseable() {
        let e = err("SECRET_VAULT_KEYCHAIN", "boom");
        assert_eq!(e, "SECRET_VAULT_KEYCHAIN: boom");
        assert!(e.starts_with("SECRET_VAULT_KEYCHAIN"));
    }

    #[test]
    fn load_index_corrupt_never_overwrites_original() {
        // I1: 索引损坏必须报错且原文件一字不动——返回空 map 再 save 会把整份
        // 密钥清单盖成空，钥匙串里的值从此找不到入口。
        let dir = std::env::temp_dir().join(format!("sv-corrupt-{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        let path = dir.join("secret_vault_index.json");
        std::fs::write(&path, "{broken json").unwrap();
        let before = std::fs::read_to_string(&path).unwrap();
        let err = load_index(&path).unwrap_err();
        assert!(err.starts_with("SECRET_VAULT_INDEX"), "unexpected: {err}");
        assert_eq!(std::fs::read_to_string(&path).unwrap(), before, "损坏索引原文件被改动了");
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn keychain_service_is_isolated_from_upstream_brand_and_hints_are_safe() {
        assert_eq!(SERVICE, "OpenLumind 密钥库");
        assert!(!SERVICE.to_lowercase().contains("day one"));
        assert_eq!(hint_of_value("short"), "••••");
        assert_eq!(hint_of_value("sk-1234567890ab"), "••••");
    }
}
