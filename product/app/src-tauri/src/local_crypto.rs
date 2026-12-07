//! 本地数据落盘加密（conversation at rest）。
//!
//! 对话记录是用户最敏感的数据——消息内容、推理过程、代码上下文全在里面。
//! 这一层保护 SQLite 数据库文件在磁盘上的存储形式。
//!
//! # 密钥管理
//!
//! - 首次运行自动生成 256 位随机密钥，存入 `{app_data_dir}/lck.bin`
//! - 密钥文件只有 32 字节原始二进制（不做 base64，减少暴露面）
//! - macOS 上文件权限设为 0600（仅当前用户可读）
//!
//! # 格式
//!
//! 加密后的字段内容：
//! ```text
//! lc1:<base64url(nonce ‖ ciphertext ‖ tag)>
//! ```
//! - AES-256-GCM，12 字节 nonce，128 位 tag
//! - AAD = 表名（如 `"events"` / `"chunks"` / `"sessions"` / `"state"`）

use aes_gcm::aead::{Aead, Payload};
use aes_gcm::{Aes256Gcm, KeyInit, Nonce};
use aes_gcm::aead::rand_core::{OsRng, RngCore};
use base64::engine::general_purpose::URL_SAFE_NO_PAD as B64U;
use base64::Engine;
use std::path::PathBuf;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Mutex, OnceLock};
use zeroize::Zeroizing;

const PREFIX: &str = "lc1:";
const NONCE_LEN: usize = 12;
const CONVERSATION_DB_FILENAMES: &[&str] = &["conversations.sqlite3", "conversations.db"];

static KEY: OnceLock<Zeroizing<[u8; 32]>> = OnceLock::new();
static KEY_LOST: AtomicBool = AtomicBool::new(false);
static INIT_ERROR: Mutex<Option<String>> = Mutex::new(None);

fn set_init_error(err: Option<String>) {
    if let Ok(mut guard) = INIT_ERROR.lock() {
        *guard = err;
    }
}

/// Return true if an existing conversation database file is present in `app_data_dir`.
/// Checks the current `conversations.sqlite3` (used by `conversation_store.rs`) as well
/// as the legacy `conversations.db` filename.
fn has_existing_conversation_db(app_data_dir: &std::path::Path) -> bool {
    CONVERSATION_DB_FILENAMES
        .iter()
        .any(|name| app_data_dir.join(name).exists())
}

pub fn init(app_data_dir: &std::path::Path) -> Result<(), String> {
    let key_path = app_data_dir.join("lck.bin");
    let key = if key_path.exists() {
        match load_key(&key_path) {
            Ok(k) => k,
            Err(e) => {
                set_init_error(Some(e.clone()));
                return Err(e);
            }
        }
    } else {
        // If an encrypted conversations DB already existed while lck.bin is missing,
        // flag key loss so the UI can warn the user instead of silently failing to decrypt.
        if has_existing_conversation_db(app_data_dir) {
            KEY_LOST.store(true, Ordering::Relaxed);
        }
        match generate_and_store_key(&key_path) {
            Ok(k) => k,
            Err(e) => {
                set_init_error(Some(e.clone()));
                return Err(e);
            }
        }
    };
    let _ = KEY.set(key);
    set_init_error(None);
    Ok(())
}

/// Report whether `lck.bin` was missing on startup despite an existing local database.
#[tauri::command]
pub fn local_crypto_key_lost() -> bool {
    KEY_LOST.load(Ordering::Relaxed)
}

/// Report startup initialization error if `local_crypto::init` failed.
#[tauri::command]
pub fn local_crypto_init_error() -> Option<String> {
    INIT_ERROR.lock().ok().and_then(|g| g.clone())
}

#[cfg(test)]
pub(crate) fn ensure_test_key() {
    let _ = KEY.set(Zeroizing::new([0x77u8; 32]));
}

pub fn enabled() -> bool {
    KEY.get().is_some()
}

fn get_key() -> Result<&'static Zeroizing<[u8; 32]>, String> {
    KEY.get().ok_or_else(|| "local_crypto: 密钥未初始化".to_string())
}

fn load_key(path: &PathBuf) -> Result<Zeroizing<[u8; 32]>, String> {
    let bytes = std::fs::read(path).map_err(|e| format!("local_crypto: 读密钥文件失败: {e}"))?;
    if bytes.len() != 32 {
        return Err(format!(
            "local_crypto: 密钥文件大小是 {} 字节，应为 32",
            bytes.len()
        ));
    }
    let mut arr = Zeroizing::new([0u8; 32]);
    arr.copy_from_slice(&bytes);
    Ok(arr)
}

fn generate_and_store_key(path: &PathBuf) -> Result<Zeroizing<[u8; 32]>, String> {
    use std::io::Write;
    let mut key = Zeroizing::new([0u8; 32]);
    OsRng.fill_bytes(&mut *key);

    if let Some(parent) = path.parent() {
        std::fs::create_dir_all(parent)
            .map_err(|e| format!("local_crypto: 创建密钥目录失败: {e}"))?;
    }
    let mut opts = std::fs::OpenOptions::new();
    opts.write(true).create_new(true);
    #[cfg(unix)]
    {
        use std::os::unix::fs::OpenOptionsExt;
        opts.mode(0o600);
    }
    match opts.open(path) {
        Ok(mut file) => {
            file.write_all(&*key)
                .map_err(|e| format!("local_crypto: 写密钥文件失败: {e}"))?;
            Ok(key)
        }
        Err(e) if e.kind() == std::io::ErrorKind::AlreadyExists => load_key(path),
        Err(e) => Err(format!("local_crypto: 写密钥文件失败: {e}")),
    }
}

/// 加密一个字段值。`table` 用作 AAD 防止跨表搬运。
pub fn seal(plaintext: &str, table: &str) -> Result<String, String> {
    let key = get_key()?;
    let cipher =
        Aes256Gcm::new_from_slice(&**key).map_err(|e| format!("local_crypto: AES 初始化: {e}"))?;

    let mut nonce_bytes = [0u8; NONCE_LEN];
    OsRng.fill_bytes(&mut nonce_bytes);

    let ct = cipher
        .encrypt(
            Nonce::from_slice(&nonce_bytes),
            Payload {
                msg: plaintext.as_bytes(),
                aad: table.as_bytes(),
            },
        )
        .map_err(|e| format!("local_crypto: 加密失败: {e}"))?;

    let mut envelope = Vec::with_capacity(NONCE_LEN + ct.len());
    envelope.extend_from_slice(&nonce_bytes);
    envelope.extend_from_slice(&ct);
    Ok(format!("{PREFIX}{}", B64U.encode(envelope)))
}

/// 解密一个字段值。没有 `lc1:` 前缀的原样返回（兼容未加密的旧数据）。
pub fn open(stored: &str, table: &str) -> Result<String, String> {
    if !stored.starts_with(PREFIX) {
        return Ok(stored.to_string());
    }
    let key = get_key()?;
    let cipher =
        Aes256Gcm::new_from_slice(&**key).map_err(|e| format!("local_crypto: AES 初始化: {e}"))?;

    let raw = B64U
        .decode(&stored[PREFIX.len()..])
        .map_err(|_| "local_crypto: 密文 base64 不合法".to_string())?;
    if raw.len() < NONCE_LEN + 16 {
        return Err("local_crypto: 密文太短".to_string());
    }
    let (nonce, ct) = raw.split_at(NONCE_LEN);
    let plaintext = cipher
        .decrypt(
            Nonce::from_slice(nonce),
            Payload {
                msg: ct,
                aad: table.as_bytes(),
            },
        )
        .map_err(|_| "local_crypto: 解密失败——密钥不对或数据损坏".to_string())?;
    String::from_utf8(plaintext).map_err(|_| "local_crypto: 解密后不是有效 UTF-8".to_string())
}

#[cfg(test)]
mod tests {
    use super::*;

    static INIT_TEST_LOCK: Mutex<()> = Mutex::new(());

    fn set_test_key() {
        let _ = KEY.set(Zeroizing::new([0x77u8; 32]));
    }

    #[test]
    fn roundtrip() {
        set_test_key();
        let plain = r#"{"role":"assistant","content":"Hello world"}"#;
        let sealed = seal(plain, "events").unwrap();
        assert!(sealed.starts_with(PREFIX));
        assert!(!sealed.contains(plain));
        let opened = open(&sealed, "events").unwrap();
        assert_eq!(opened, plain);
    }

    #[test]
    fn plaintext_passthrough() {
        set_test_key();
        let plain = r#"{"role":"user","content":"hi"}"#;
        let result = open(plain, "events").unwrap();
        assert_eq!(result, plain);
    }

    #[test]
    fn wrong_table_fails() {
        set_test_key();
        let sealed = seal("secret", "events").unwrap();
        let result = open(&sealed, "chunks");
        assert!(result.is_err());
    }

    #[test]
    fn random_nonce_produces_different_ciphertext() {
        set_test_key();
        let plain = "same content";
        let a = seal(plain, "events").unwrap();
        let b = seal(plain, "events").unwrap();
        assert_ne!(a, b);
    }

    #[cfg(unix)]
    #[test]
    fn generated_key_file_is_created_with_0600_mode() {
        use std::os::unix::fs::PermissionsExt;
        let dir = std::env::temp_dir().join(format!("lck-perm-{}", uuid::Uuid::new_v4()));
        let key_path = dir.join("lck.bin");
        let k1 = generate_and_store_key(&key_path).unwrap();
        let mode = std::fs::metadata(&key_path).unwrap().permissions().mode() & 0o777;
        assert_eq!(mode, 0o600);
        let k2 = generate_and_store_key(&key_path).unwrap();
        assert_eq!(*k1, *k2);
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn key_loss_detection_matches_conversations_sqlite3_and_legacy_db() {
        let base = std::env::temp_dir().join(format!("lck-db-check-{}", uuid::Uuid::new_v4()));
        let empty_dir = base.join("empty");
        let sqlite3_dir = base.join("sqlite3");
        let legacy_dir = base.join("legacy");
        std::fs::create_dir_all(&empty_dir).unwrap();
        std::fs::create_dir_all(&sqlite3_dir).unwrap();
        std::fs::create_dir_all(&legacy_dir).unwrap();

        assert!(!has_existing_conversation_db(&empty_dir));

        std::fs::write(sqlite3_dir.join("conversations.sqlite3"), b"SQLite format 3\0").unwrap();
        assert!(has_existing_conversation_db(&sqlite3_dir));

        std::fs::write(legacy_dir.join("conversations.db"), b"SQLite format 3\0").unwrap();
        assert!(has_existing_conversation_db(&legacy_dir));

        // End-to-end check on init() with missing lck.bin + existing conversations.sqlite3
        let _guard = INIT_TEST_LOCK.lock().unwrap();
        KEY_LOST.store(false, Ordering::Relaxed);
        init(&sqlite3_dir).unwrap();
        assert!(local_crypto_key_lost(), "missing lck.bin alongside conversations.sqlite3 must set KEY_LOST");
        assert!(sqlite3_dir.join("lck.bin").exists());
        assert!(local_crypto_init_error().is_none());
        KEY_LOST.store(false, Ordering::Relaxed);

        let _ = std::fs::remove_dir_all(&base);
    }

    #[test]
    fn corrupt_key_file_records_init_error_and_valid_init_clears_it() {
        let _guard = INIT_TEST_LOCK.lock().unwrap();
        let dir = std::env::temp_dir().join(format!("lck-corrupt-{}", uuid::Uuid::new_v4()));
        std::fs::create_dir_all(&dir).unwrap();
        std::fs::write(dir.join("lck.bin"), b"bad").unwrap();

        let err = init(&dir).unwrap_err();
        assert!(err.contains("32"), "unexpected error: {err}");
        assert_eq!(local_crypto_init_error().as_deref(), Some(err.as_str()));

        // Recovering with a clean key dir clears the recorded init error.
        let ok_dir = dir.join("ok");
        std::fs::create_dir_all(&ok_dir).unwrap();
        init(&ok_dir).unwrap();
        assert!(local_crypto_init_error().is_none());

        let _ = std::fs::remove_dir_all(&dir);
    }
}
