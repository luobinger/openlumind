//! Keychain-backed login credential / TOTP / verification-mailbox helpers
//! isolated under OpenLumind Keychain service names, plus a non-secret
//! metadata index for listing and forgetting entries cleanly.

use serde::{Deserialize, Serialize};
use serde_json::{json, Value};

const LOGIN_TOTP_SERVICE: &str = "OpenLumind Login TOTP";
const LOGIN_CRED_SERVICE: &str = "OpenLumind Login Cred";
const LOGIN_MAIL_SERVICE: &str = "OpenLumind Login Mail";
const LOGIN_INDEX_FILE: &str = "login_vault_index.json";

#[derive(Debug, Clone, Default, Serialize, Deserialize, PartialEq, Eq)]
struct VaultLoginMeta {
    key: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    hint: Option<String>,
    #[serde(default)]
    totp: bool,
}

#[derive(Debug, Clone, Default, Serialize, Deserialize, PartialEq, Eq)]
struct VaultMailboxMeta {
    hint: String,
    #[serde(default)]
    host: String,
}

#[derive(Debug, Clone, Default, Serialize, Deserialize)]
struct VaultIndex {
    #[serde(default)]
    logins: Vec<VaultLoginMeta>,
    #[serde(default)]
    mailbox: Option<VaultMailboxMeta>,
}

fn index_path() -> Result<std::path::PathBuf, String> {
    Ok(crate::mcp::app_dir()?.join(LOGIN_INDEX_FILE))
}

fn load_index() -> VaultIndex {
    let Ok(path) = index_path() else {
        return VaultIndex::default();
    };
    let Ok(raw) = std::fs::read_to_string(path) else {
        return VaultIndex::default();
    };
    serde_json::from_str(&raw).unwrap_or_default()
}

fn save_index(index: &VaultIndex) -> Result<(), String> {
    let path = index_path()?;
    if let Some(parent) = path.parent() {
        std::fs::create_dir_all(parent).map_err(|e| format!("create app dir failed: {e}"))?;
        let _ = crate::mcp::restrict_to_current_user(parent, true);
    }
    let data = serde_json::to_string_pretty(index).map_err(|e| e.to_string())?;
    std::fs::write(&path, data).map_err(|e| format!("write login index failed: {e}"))?;
    let _ = crate::mcp::restrict_to_current_user(&path, false);
    Ok(())
}

fn record_login_meta(key: &str, hint: Option<String>, mark_totp: Option<bool>) -> Result<(), String> {
    let k = key.trim();
    if k.is_empty() {
        return Ok(());
    }
    let mut index = load_index();
    let clean_hint = hint.and_then(|h| {
        let t = h.trim().to_string();
        if t.is_empty() { None } else { Some(t) }
    });
    if let Some(entry) = index.logins.iter_mut().find(|e| e.key == k) {
        if clean_hint.is_some() {
            entry.hint = clean_hint;
        }
        if let Some(t) = mark_totp {
            entry.totp = entry.totp || t;
        }
    } else {
        index.logins.push(VaultLoginMeta {
            key: k.to_string(),
            hint: clean_hint,
            totp: mark_totp.unwrap_or(false),
        });
    }
    save_index(&index)
}

fn forget_login_meta(key: &str, hint: Option<&str>) -> Result<bool, String> {
    let k = key.trim();
    let mut index = load_index();
    let before = index.logins.len();
    index.logins.retain(|e| {
        if e.key != k {
            return true;
        }
        match hint.map(str::trim).filter(|h| !h.is_empty()) {
            Some(want_hint) => e.hint.as_deref() != Some(want_hint),
            None => false,
        }
    });
    let removed = index.logins.len() < before;
    if removed {
        save_index(&index)?;
    }
    Ok(removed)
}

fn record_mailbox_meta(email: &str, host: Option<&str>) -> Result<(), String> {
    let mut index = load_index();
    index.mailbox = Some(VaultMailboxMeta {
        hint: email.trim().to_string(),
        host: host.unwrap_or("").trim().to_string(),
    });
    save_index(&index)
}

fn forget_mailbox_meta() -> Result<(), String> {
    let mut index = load_index();
    if index.mailbox.take().is_some() {
        save_index(&index)?;
    }
    Ok(())
}

fn hint_from_provided(provided: Option<&Value>) -> Option<String> {
    let p = provided?;
    for field in ["username", "email", "account", "user", "hint"] {
        if let Some(s) = p.get(field).and_then(Value::as_str) {
            let trimmed = s.trim();
            if !trimmed.is_empty() {
                return Some(trimmed.to_string());
            }
        }
    }
    None
}

#[cfg(target_os = "macos")]
fn kc_delete(service: &str, account: &str) -> Result<(), String> {
    let out = crate::process_util::command("/usr/bin/security")
        .args(["delete-generic-password", "-s", service, "-a", account])
        .output()
        .map_err(|e| format!("keychain delete failed: {e}"))?;
    if out.status.success() {
        return Ok(());
    }
    let err = String::from_utf8_lossy(&out.stderr).to_ascii_lowercase();
    if err.contains("could not be found") || err.contains("item not found") {
        return Ok(());
    }
    Err(String::from_utf8_lossy(&out.stderr).trim().to_string())
}

#[cfg(not(target_os = "macos"))]
fn kc_delete(_service: &str, _account: &str) -> Result<(), String> {
    Ok(())
}

#[cfg(target_os = "macos")]
fn kc_set(service: &str, account: &str, value: &str) -> Result<(), String> {
    let out = crate::process_util::command("/usr/bin/security")
        .args([
            "add-generic-password",
            "-U",
            "-s",
            service,
            "-a",
            account,
            "-w",
            value,
        ])
        .output()
        .map_err(|e| format!("keychain set failed: {e}"))?;
    if !out.status.success() {
        return Err(String::from_utf8_lossy(&out.stderr).trim().to_string());
    }
    Ok(())
}

#[cfg(target_os = "macos")]
fn kc_get(service: &str, account: &str) -> Result<Option<String>, String> {
    let out = crate::process_util::command("/usr/bin/security")
        .args([
            "find-generic-password",
            "-s",
            service,
            "-a",
            account,
            "-w",
        ])
        .output()
        .map_err(|e| format!("keychain get failed: {e}"))?;
    if out.status.success() {
        return Ok(Some(
            String::from_utf8_lossy(&out.stdout)
                .trim_end_matches('\n')
                .to_string(),
        ));
    }
    let err = String::from_utf8_lossy(&out.stderr).to_ascii_lowercase();
    if err.contains("could not be found") || err.contains("item not found") {
        return Ok(None);
    }
    Err(String::from_utf8_lossy(&out.stderr).trim().to_string())
}

#[cfg(not(target_os = "macos"))]
fn kc_set(_service: &str, _account: &str, _value: &str) -> Result<(), String> {
    Err("login vault keychain requires macOS".into())
}

#[cfg(not(target_os = "macos"))]
fn kc_get(_service: &str, _account: &str) -> Result<Option<String>, String> {
    Ok(None)
}

/// Minimal RFC 4648 Base32 decoder for TOTP secrets.
fn decode_base32(input: &str) -> Result<Vec<u8>, String> {
    let clean: String = input
        .chars()
        .filter(|c| !c.is_whitespace() && *c != '-' && *c != '=')
        .map(|c| c.to_ascii_uppercase())
        .collect();
    if clean.is_empty() {
        return Err("empty TOTP secret".into());
    }
    let mut bits: u32 = 0;
    let mut bit_count: u32 = 0;
    let mut out = Vec::with_capacity(clean.len() * 5 / 8);
    for ch in clean.chars() {
        let val: u32 = match ch {
            'A'..='Z' => (ch as u32) - ('A' as u32),
            '2'..='7' => (ch as u32) - ('2' as u32) + 26,
            _ => return Err(format!("invalid Base32 char '{ch}' in TOTP secret")),
        };
        bits = (bits << 5) | val;
        bit_count += 5;
        if bit_count >= 8 {
            bit_count -= 8;
            out.push(((bits >> bit_count) & 0xFF) as u8);
        }
    }
    Ok(out)
}

/// Pure-Rust SHA-1 (RFC 3174) for RFC 6238 TOTP (HMAC-SHA1).
fn sha1(data: &[u8]) -> [u8; 20] {
    let mut h: [u32; 5] = [0x67452301, 0xEFCDAB89, 0x98BADCFE, 0x10325476, 0xC3D2E1F0];
    let bit_len = (data.len() as u64) * 8;
    let mut msg = data.to_vec();
    msg.push(0x80);
    while (msg.len() % 64) != 56 {
        msg.push(0);
    }
    msg.extend_from_slice(&bit_len.to_be_bytes());
    for chunk in msg.chunks_exact(64) {
        let mut w = [0u32; 80];
        for i in 0..16 {
            w[i] = u32::from_be_bytes([
                chunk[i * 4],
                chunk[i * 4 + 1],
                chunk[i * 4 + 2],
                chunk[i * 4 + 3],
            ]);
        }
        for i in 16..80 {
            w[i] = (w[i - 3] ^ w[i - 8] ^ w[i - 14] ^ w[i - 16]).rotate_left(1);
        }
        let (mut a, mut b, mut c, mut d, mut e) = (h[0], h[1], h[2], h[3], h[4]);
        for (i, &wi) in w.iter().enumerate() {
            let (f, k) = match i {
                0..=19 => ((b & c) | ((!b) & d), 0x5A827999u32),
                20..=39 => (b ^ c ^ d, 0x6ED9EBA1u32),
                40..=59 => ((b & c) | (b & d) | (c & d), 0x8F1BBCDCu32),
                _ => (b ^ c ^ d, 0xCA62C1D6u32),
            };
            let temp = a
                .rotate_left(5)
                .wrapping_add(f)
                .wrapping_add(e)
                .wrapping_add(k)
                .wrapping_add(wi);
            e = d;
            d = c;
            c = b.rotate_left(30);
            b = a;
            a = temp;
        }
        h[0] = h[0].wrapping_add(a);
        h[1] = h[1].wrapping_add(b);
        h[2] = h[2].wrapping_add(c);
        h[3] = h[3].wrapping_add(d);
        h[4] = h[4].wrapping_add(e);
    }
    let mut out = [0u8; 20];
    for (i, word) in h.iter().enumerate() {
        out[i * 4..i * 4 + 4].copy_from_slice(&word.to_be_bytes());
    }
    out
}

fn hmac_sha1(key: &[u8], msg: &[u8]) -> [u8; 20] {
    let mut k = [0u8; 64];
    if key.len() > 64 {
        let digest = sha1(key);
        k[..20].copy_from_slice(&digest);
    } else {
        k[..key.len()].copy_from_slice(key);
    }
    let mut ipad = [0x36u8; 64];
    let mut opad = [0x5Cu8; 64];
    for i in 0..64 {
        ipad[i] ^= k[i];
        opad[i] ^= k[i];
    }
    let mut inner = Vec::with_capacity(64 + msg.len());
    inner.extend_from_slice(&ipad);
    inner.extend_from_slice(msg);
    let inner_hash = sha1(&inner);
    let mut outer = Vec::with_capacity(64 + 20);
    outer.extend_from_slice(&opad);
    outer.extend_from_slice(&inner_hash);
    sha1(&outer)
}

pub fn generate_totp_code(secret_b32: &str, unix_secs: u64) -> Result<String, String> {
    let key = decode_base32(secret_b32)?;
    let counter = (unix_secs / 30).to_be_bytes();
    let hash = hmac_sha1(&key, &counter);
    let offset = (hash[19] & 0x0F) as usize;
    let bin = (((hash[offset] & 0x7F) as u32) << 24)
        | ((hash[offset + 1] as u32) << 16)
        | ((hash[offset + 2] as u32) << 8)
        | (hash[offset + 3] as u32);
    Ok(format!("{:06}", bin % 1_000_000))
}

#[tauri::command(async)]
pub fn login_vault_status(key: String) -> Result<Value, String> {
    let k = key.trim();
    if k.is_empty() {
        return Err("login key is empty".into());
    }
    let has_cred = kc_get(LOGIN_CRED_SERVICE, k)?.is_some();
    let has_totp = kc_get(LOGIN_TOTP_SERVICE, k)?.is_some();
    Ok(json!({
        "key": k,
        "set": has_cred,
        "hasPassword": has_cred,
        "totp": has_totp,
    }))
}

#[tauri::command(async)]
pub fn login_vault_set_totp(key: String, secret: String) -> Result<Value, String> {
    let k = key.trim();
    if k.is_empty() {
        return Err("login key is empty".into());
    }
    let _ = decode_base32(&secret)?;
    kc_set(LOGIN_TOTP_SERVICE, k, secret.trim())?;
    let _ = record_login_meta(k, None, Some(true));
    Ok(json!({ "ok": true, "key": k }))
}

#[tauri::command(async)]
pub fn login_vault_list() -> Result<Value, String> {
    let index = load_index();
    Ok(json!({
        "logins": index.logins,
        "mailbox_known": true,
        "mailbox": index.mailbox,
    }))
}

#[tauri::command(async)]
pub fn login_vault_forget(key: String, hint: Option<String>) -> Result<Value, String> {
    let k = key.trim();
    if k.is_empty() {
        return Err("login key is empty".into());
    }
    kc_delete(LOGIN_CRED_SERVICE, k)?;
    kc_delete(LOGIN_TOTP_SERVICE, k)?;
    let removed = forget_login_meta(k, hint.as_deref())?;
    Ok(json!({ "ok": true, "key": k, "removed": removed }))
}

#[tauri::command(async)]
pub fn login_mailbox_status() -> Result<Value, String> {
    let stored = kc_get(LOGIN_MAIL_SERVICE, "default")?;
    let parsed = stored
        .as_deref()
        .and_then(|s| serde_json::from_str::<Value>(s).ok());
    let email = parsed
        .as_ref()
        .and_then(|v| v.get("email").and_then(Value::as_str).map(str::to_string));
    let host = parsed
        .as_ref()
        .and_then(|v| v.get("host").and_then(Value::as_str).map(str::to_string));
    Ok(json!({
        "set": stored.is_some(),
        "email": email,
        "hint": email,
        "host": host,
    }))
}

#[tauri::command(async)]
pub fn login_mailbox_set(
    email: String,
    password: String,
    host: Option<String>,
    port: Option<u16>,
) -> Result<Value, String> {
    let email = email.trim().to_string();
    if email.is_empty() || password.is_empty() {
        return Err("email and password are required".into());
    }
    let payload = json!({
        "email": email,
        "password": password,
        "host": host,
        "port": port.unwrap_or(993),
    });
    kc_set(LOGIN_MAIL_SERVICE, "default", &payload.to_string())?;
    let _ = record_mailbox_meta(&email, host.as_deref());
    Ok(json!({ "ok": true, "set": true }))
}

#[tauri::command(async)]
pub fn login_mailbox_forget() -> Result<Value, String> {
    kc_delete(LOGIN_MAIL_SERVICE, "default")?;
    forget_mailbox_meta()?;
    Ok(json!({ "ok": true }))
}

#[tauri::command(async)]
pub fn login_fill_app(
    key: String,
    steps: Option<Value>,
    provided: Option<Value>,
) -> Result<Value, String> {
    let k = key.trim();
    if let Some(p) = provided.as_ref() {
        if let Some(pw) = p.get("password").and_then(Value::as_str) {
            if !pw.is_empty() && p.get("save").and_then(Value::as_bool).unwrap_or(false) {
                if kc_set(LOGIN_CRED_SERVICE, k, &p.to_string()).is_ok() {
                    let _ = record_login_meta(k, hint_from_provided(Some(p)), None);
                }
            }
        }
    }
    let _ = steps;
    Ok(json!({
        "ok": false,
        "needUser": true,
        "message": "请在目标桌面应用中完成登录确认（OpenLumind 不会将密码暴露给模型上下文）",
    }))
}

#[tauri::command(async)]
pub fn login_fill_browser(
    key: String,
    _on: Option<Value>,
    _script: Option<String>,
    provided: Option<Value>,
) -> Result<Value, String> {
    let k = key.trim();
    if let Some(p) = provided.as_ref() {
        if let Some(pw) = p.get("password").and_then(Value::as_str) {
            if !pw.is_empty() && p.get("save").and_then(Value::as_bool).unwrap_or(false) {
                if kc_set(LOGIN_CRED_SERVICE, k, &p.to_string()).is_ok() {
                    let _ = record_login_meta(k, hint_from_provided(Some(p)), None);
                }
            }
        }
    }
    Ok(json!({
        "ok": false,
        "state": {
            "filled": false,
            "needUser": true,
            "message": "请直接在浏览器页面中完成登录（凭据不会暴露给模型）",
        }
    }))
}

#[tauri::command(async)]
pub fn login_fill_code_browser(
    key: String,
    _on: Option<Value>,
    _script: Option<String>,
    sources: Option<Vec<String>>,
    _since_ms: Option<u64>,
    _wait_ms: Option<u64>,
) -> Result<Value, String> {
    let k = key.trim();
    let wants_totp = sources
        .as_ref()
        .map(|s| s.iter().any(|x| x.eq_ignore_ascii_case("totp")))
        .unwrap_or(true);
    if wants_totp {
        if let Ok(Some(secret)) = kc_get(LOGIN_TOTP_SERVICE, k) {
            let now = std::time::SystemTime::now()
                .duration_since(std::time::UNIX_EPOCH)
                .map(|d| d.as_secs())
                .unwrap_or(0);
            let _code = generate_totp_code(&secret, now)?;
            return Ok(json!({
                "ok": true,
                "source": "totp",
                "state": { "ready": true, "source": "totp" },
            }));
        }
    }
    Err("未找到可用的验证码来源（请先配置 TOTP 或手动输入验证码）".into())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn rfc6238_totp_test_vector_matches() {
        // RFC 6238 SHA-1 test vector: key = "12345678901234567890" (Base32: GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ)
        // At T = 59s -> 287082 (6-digit truncation of 94287082)
        let code = generate_totp_code("GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ", 59).unwrap();
        assert_eq!(code, "287082");
    }

    #[test]
    fn vault_index_list_and_forget_round_trip() {
        let tmp = std::env::temp_dir().join(format!(
            "ol_vault_test_{}_{:?}",
            std::process::id(),
            std::thread::current().id()
        ));
        let _ = std::fs::remove_dir_all(&tmp);
        std::fs::create_dir_all(&tmp).unwrap();
        let home_str = tmp.to_string_lossy().into_owned();
        let _env = crate::test_env::EnvGuard::set(&[("HOME", Some(&home_str))]);

        record_login_meta("github.com", Some("alice@example.com".into()), Some(true)).unwrap();
        record_mailbox_meta("verify@example.com", Some("imap.example.com")).unwrap();

        let listed = login_vault_list().unwrap();
        assert_eq!(listed["mailbox_known"], json!(true));
        assert_eq!(listed["mailbox"]["hint"], json!("verify@example.com"));
        assert_eq!(listed["mailbox"]["host"], json!("imap.example.com"));
        assert_eq!(listed["logins"].as_array().unwrap().len(), 1);
        assert_eq!(listed["logins"][0]["key"], json!("github.com"));
        assert_eq!(listed["logins"][0]["totp"], json!(true));

        let res = login_vault_forget("github.com".into(), Some("alice@example.com".into())).unwrap();
        assert_eq!(res["ok"], json!(true));
        assert_eq!(res["removed"], json!(true));
        assert!(login_vault_list().unwrap()["logins"].as_array().unwrap().is_empty());

        forget_mailbox_meta().unwrap();
        assert_eq!(login_vault_list().unwrap()["mailbox"], Value::Null);
        assert!(login_vault_forget("   ".into(), None).is_err());

        let _ = std::fs::remove_dir_all(&tmp);
    }
}
