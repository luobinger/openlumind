//! Chat mirror: a small, external-readable copy of the open/closed session roster
//! under `<app data>/chat-mirror/tauri___localhost/{open,closed,roster}.json.gz`.
//!
//! Why: other local tools (scripts, a second window, an external dashboard) want to
//! know which sessions exist and their titles without decrypting the conversation
//! store or speaking its protocol. The local IDE writes this trio; OL previously had
//! no equivalent, so anything outside the app was blind to sessions.
//!
//! Boundaries:
//!   - this is a *mirror*, not a source of truth — it is rebuilt from a payload the
//!     caller hands us; we never invent session content;
//!   - files are written 0600 under a 0700 directory, atomically (tmp + rename);
//!   - `roster.json.gz` holds only ids/indexes, never message bodies.

use std::io::{ErrorKind, Write};
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicU64, Ordering};
use std::time::Instant;

use flate2::write::GzEncoder;
use flate2::Compression;
use serde_json::{json, Value};
use tauri::{AppHandle, Manager};

const CHAT_MIRROR_CRYPTO_TABLE: &str = "chat_mirror";
static TMP_SEQ: AtomicU64 = AtomicU64::new(0);

fn now_millis() -> i64 {
    std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .unwrap_or_default()
        .as_millis()
        .min(i64::MAX as u128) as i64
}

pub fn mirror_dir() -> Result<PathBuf, String> {
    Ok(crate::mcp::app_dir()?
        .join("chat-mirror")
        .join("tauri___localhost"))
}

/// The three files this module writes.
#[derive(serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct MirrorPaths {
    pub open: String,
    pub closed: String,
    pub roster: String,
    pub open_count: usize,
    pub closed_count: usize,
}

fn ids_of(list: &[Value]) -> Vec<String> {
    list.iter()
        .filter_map(|v| v.get("id").and_then(Value::as_str))
        .filter(|s| !s.is_empty())
        .map(str::to_string)
        .collect()
}

/// Split a caller-supplied payload into the three mirror shapes. Pure and tested:
/// `open`/`closed` pass through untouched (we do not rewrite session content);
/// `roster` is derived from their ids only.
pub fn split_mirror(payload: &Value, now: i64) -> (Value, Value, Value) {
    let open = payload
        .get("openSessions")
        .and_then(Value::as_array)
        .cloned()
        .unwrap_or_default();
    let closed = payload
        .get("closedSessions")
        .and_then(Value::as_array)
        .cloned()
        .unwrap_or_default();
    let active_idx = payload
        .get("activeIdx")
        .and_then(Value::as_i64)
        .unwrap_or(0)
        .max(0);

    let open_ids = ids_of(&open);
    let mut closed_ids = ids_of(&closed);
    // Never let a closed id shadow an open one.
    closed_ids.retain(|id| !open_ids.contains(id));
    // Guard against a non-integer active index.
    let active_idx = if (active_idx as usize) < open_ids.len() {
        active_idx
    } else {
        0
    };

    let open_doc = json!({
        "sessions": open,
        "closedSessions": [],
        "activeIdx": active_idx,
        "savedAt": now,
    });
    let closed_doc = json!({
        "closedSessions": closed,
        "savedAt": now,
    });
    let roster_doc = json!({
        "ids": open_ids,
        "activeIdx": active_idx,
        "closed": closed_ids,
        "savedAt": now,
    });
    (open_doc, closed_doc, roster_doc)
}

fn write_gz_bytes(path: &Path, raw: &[u8]) -> Result<(), String> {
    let parent = path
        .parent()
        .ok_or_else(|| "chat mirror path has no parent".to_string())?;
    std::fs::create_dir_all(parent)
        .map_err(|e| format!("cannot create chat-mirror directory: {e}"))?;
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        let _ = std::fs::set_permissions(parent, std::fs::Permissions::from_mode(0o700));
    }
    let mut encoder = GzEncoder::new(Vec::new(), Compression::default());
    encoder
        .write_all(raw)
        .map_err(|e| format!("chat mirror gzip failed: {e}"))?;
    let bytes = encoder
        .finish()
        .map_err(|e| format!("chat mirror gzip finish failed: {e}"))?;

    let seq = TMP_SEQ.fetch_add(1, Ordering::Relaxed);
    let tmp = parent.join(format!(
        ".{}.{}.{}.{}.tmp",
        path.file_name().and_then(|n| n.to_str()).unwrap_or("mirror"),
        std::process::id(),
        now_millis(),
        seq
    ));
    std::fs::write(&tmp, &bytes).map_err(|e| format!("chat mirror temp write failed: {e}"))?;
    crate::data_permissions::secure_file(&tmp);
    std::fs::rename(&tmp, path).map_err(|e| {
        let _ = std::fs::remove_file(&tmp);
        format!("chat mirror commit failed: {e}")
    })?;
    crate::data_permissions::secure_file(path);
    Ok(())
}

fn write_gz(path: &Path, value: &Value) -> Result<(), String> {
    let pretty =
        serde_json::to_vec(value).map_err(|e| format!("chat mirror serialize failed: {e}"))?;
    write_gz_bytes(path, &pretty)
}

pub fn write_mirror_to(dir: &Path, payload: &Value) -> Result<MirrorPaths, String> {
    let (open_doc, closed_doc, roster_doc) = split_mirror(payload, now_millis());
    let open_path = dir.join("open.json.gz");
    let closed_path = dir.join("closed.json.gz");
    let roster_path = dir.join("roster.json.gz");
    write_gz(&open_path, &open_doc)?;
    write_gz(&closed_path, &closed_doc)?;
    write_gz(&roster_path, &roster_doc)?;
    Ok(MirrorPaths {
        open: open_path.to_string_lossy().to_string(),
        closed: closed_path.to_string_lossy().to_string(),
        roster: roster_path.to_string_lossy().to_string(),
        open_count: open_doc["sessions"].as_array().map(Vec::len).unwrap_or(0),
        closed_count: closed_doc["closedSessions"]
            .as_array()
            .map(Vec::len)
            .unwrap_or(0),
    })
}

pub fn read_mirror_from(dir: &Path, which: &str) -> Result<Value, String> {
    let name = match which {
        "open" => "open.json.gz",
        "closed" => "closed.json.gz",
        "roster" => "roster.json.gz",
        other => return Err(format!("unknown chat-mirror file: {other}")),
    };
    let file = std::fs::File::open(dir.join(name))
        .map_err(|e| format!("chat mirror {name} not readable: {e}"))?;
    let mut decoder = flate2::read::GzDecoder::new(file);
    let mut text = String::new();
    std::io::Read::read_to_string(&mut decoder, &mut text)
        .map_err(|e| format!("chat mirror {name} not valid gzip: {e}"))?;
    serde_json::from_str(&text).map_err(|e| format!("chat mirror {name} not valid JSON: {e}"))
}

/// Recovery mirror payload returned to the frontend (`open`, `closed`, `roster` JSON strings).
#[derive(Debug, Clone, PartialEq, Eq, serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ChatMirrorReadPayload {
    pub open: Option<String>,
    pub closed: Option<String>,
    pub roster: Option<String>,
}

fn recovery_file_name(part: &str) -> Result<&'static str, String> {
    match part {
        "open" => Ok("open.json.gz"),
        "closed" => Ok("closed.json.gz"),
        "roster" => Ok("roster.json.gz"),
        other => Err(format!("invalid chat-mirror part: {other}")),
    }
}

pub fn recovery_mirror_dir(app: &AppHandle) -> Result<PathBuf, String> {
    let app_data = app
        .path()
        .app_data_dir()
        .map_err(|e| format!("app data dir unavailable: {e}"))?;
    Ok(recovery_dir_in(&app_data))
}

pub(crate) fn recovery_dir_in(root: &Path) -> PathBuf {
    root.join("chat-mirror-recovery")
}

pub(crate) const RECOVERY_HEADER: &str = "_openlumindRecovery";

// 旧 IPC 仍可维护自己的无版本存档，但不能拆散 SQLite 已确认的三件套。
pub(crate) fn lock_recovery(dir: &Path) -> Result<std::fs::File, &'static str> {
    std::fs::create_dir_all(dir).map_err(|_| "mirror directory unavailable")?;
    let file = std::fs::OpenOptions::new()
        .create(true)
        .truncate(false)
        .read(true)
        .write(true)
        .open(dir.join(".writer.lock"))
        .map_err(|_| "mirror lock unavailable")?;
    file.lock().map_err(|_| "mirror lock failed")?;
    Ok(file)
}

pub fn write_recovery_part_in(
    dir: &Path,
    diag_dir: Option<&Path>,
    part: &str,
    saved_at: Option<i64>,
    body: &str,
) -> Result<Value, String> {
    let _lock = lock_recovery(dir)?;
    if read_recovery_part_in(false, dir, diag_dir, "open")?
        .and_then(|s| serde_json::from_str::<Value>(&s).ok())
        .is_some_and(|doc| doc.get(RECOVERY_HEADER).is_some())
    {
        return Err("chat mirror is managed by the conversation store".into());
    }
    write_locked_part(dir, diag_dir, part, saved_at, body)
}

pub(crate) fn write_locked_part(
    dir: &Path,
    diag_dir: Option<&Path>,
    part: &str,
    saved_at: Option<i64>,
    body: &str,
) -> Result<Value, String> {
    let started = Instant::now();
    let payload_bytes = body.len();
    let file_name = match recovery_file_name(part) {
        Ok(name) => name,
        Err(err) => {
            crate::conversation_store::record_archive_error(
                diag_dir,
                "chat_mirror_write",
                part,
                "validate_part",
                &err,
                payload_bytes,
                0,
                started.elapsed().as_millis() as u64,
            );
            return Err(err);
        }
    };

    let stored = if crate::local_crypto::enabled() {
        match crate::local_crypto::seal(body, CHAT_MIRROR_CRYPTO_TABLE) {
            Ok(sealed) => sealed,
            Err(err) => {
                crate::conversation_store::record_archive_error(
                    diag_dir,
                    "chat_mirror_write",
                    part,
                    "encrypt",
                    &err,
                    payload_bytes,
                    0,
                    started.elapsed().as_millis() as u64,
                );
                return Err(err);
            }
        }
    } else {
        body.to_string()
    };

    let target = dir.join(file_name);
    if let Err(err) = write_gz_bytes(&target, stored.as_bytes()) {
        crate::conversation_store::record_archive_error(
            diag_dir,
            "chat_mirror_write",
            part,
            "write",
            &err,
            payload_bytes,
            0,
            started.elapsed().as_millis() as u64,
        );
        return Err(err);
    }

    Ok(json!({
        "ok": true,
        "part": part,
        "savedAt": saved_at.unwrap_or(0),
    }))
}

pub(crate) fn read_recovery_part_in(
    require_encrypted: bool,
    dir: &Path,
    diag_dir: Option<&Path>,
    part: &str,
) -> Result<Option<String>, String> {
    let started = Instant::now();
    let file_name = recovery_file_name(part)?;
    let path = dir.join(file_name);
    let file = match std::fs::File::open(&path) {
        Ok(f) => f,
        Err(e) if e.kind() == ErrorKind::NotFound => return Ok(None),
        Err(e) => {
            let err = format!("chat mirror recovery {file_name} not readable: {e}");
            crate::conversation_store::record_archive_error(
                diag_dir,
                "chat_mirror_read",
                part,
                "read",
                &err,
                0,
                0,
                started.elapsed().as_millis() as u64,
            );
            return Err(err);
        }
    };

    let mut decoder = flate2::read::GzDecoder::new(file);
    let mut stored = String::new();
    if let Err(e) = std::io::Read::read_to_string(&mut decoder, &mut stored) {
        let err = format!("chat mirror recovery {file_name} not valid gzip: {e}");
        crate::conversation_store::record_archive_error(
            diag_dir,
            "chat_mirror_read",
            part,
            "decompress",
            &err,
            0,
            0,
            started.elapsed().as_millis() as u64,
        );
        return Err(err);
    }

    if stored.starts_with("lc1:") {
        match crate::local_crypto::open(&stored, CHAT_MIRROR_CRYPTO_TABLE) {
            Ok(plain) => Ok(Some(plain)),
            Err(err) => {
                crate::conversation_store::record_archive_error(
                    diag_dir,
                    "chat_mirror_read",
                    part,
                    "decrypt",
                    &err,
                    stored.len(),
                    0,
                    started.elapsed().as_millis() as u64,
                );
                Err(err)
            }
        }
    } else {
        if require_encrypted {
            return Err("recovery part is not encrypted".into());
        }
        Ok(Some(stored))
    }
}

pub fn read_recovery_in(
    dir: &Path,
    diag_dir: Option<&Path>,
) -> Result<ChatMirrorReadPayload, String> {
    Ok(ChatMirrorReadPayload {
        open: read_recovery_part_in(false, dir, diag_dir, "open")?,
        closed: read_recovery_part_in(false, dir, diag_dir, "closed")?,
        roster: read_recovery_part_in(false, dir, diag_dir, "roster")?,
    })
}

#[tauri::command]
pub fn chat_mirror_write(
    app: AppHandle,
    part: String,
    saved_at: Option<i64>,
    body: String,
) -> Result<Value, String> {
    let diag_dir = app.path().app_data_dir().ok();
    let dir = match recovery_mirror_dir(&app) {
        Ok(d) => d,
        Err(err) => {
            crate::conversation_store::record_archive_error(
                diag_dir.as_deref(),
                "chat_mirror_write",
                &part,
                "dir",
                &err,
                body.len(),
                0,
                0,
            );
            return Err(err);
        }
    };
    write_recovery_part_in(&dir, diag_dir.as_deref(), &part, saved_at, &body)
}

#[tauri::command]
pub fn chat_mirror_read(app: AppHandle) -> Result<ChatMirrorReadPayload, String> {
    let diag_dir = app.path().app_data_dir().ok();
    let dir = match recovery_mirror_dir(&app) {
        Ok(d) => d,
        Err(err) => {
            crate::conversation_store::record_archive_error(
                diag_dir.as_deref(),
                "chat_mirror_read",
                "other",
                "dir",
                &err,
                0,
                0,
                0,
            );
            return Err(err);
        }
    };
    read_recovery_in(&dir, diag_dir.as_deref())
}

#[cfg(test)]
mod tests {
    use super::*;

    fn payload() -> Value {
        json!({
            "openSessions": [
                {"id": "s1", "name": "One", "mode": "agent"},
                {"id": "s2", "name": "Two", "mode": "chat"}
            ],
            "closedSessions": [
                {"id": "s3", "name": "Three"},
                {"id": "s1", "name": "dupe-of-open"}
            ],
            "activeIdx": 1
        })
    }

    #[test]
    fn split_mirror_derives_roster_ids_only() {
        let (open, closed, roster) = split_mirror(&payload(), 1_700_000_000_000);
        assert_eq!(open["sessions"].as_array().unwrap().len(), 2);
        assert_eq!(open["closedSessions"].as_array().unwrap().len(), 0);
        assert_eq!(open["activeIdx"], 1);
        assert_eq!(roster["ids"], json!(["s1", "s2"]));
        // closed roster must not repeat an id that is also open
        assert_eq!(roster["closed"], json!(["s3"]));
        assert_eq!(closed["closedSessions"].as_array().unwrap().len(), 2);
        // roster carries no message bodies
        assert!(roster.get("sessions").is_none());
        assert!(roster.to_string().len() < 400, "{roster}");
    }

    #[test]
    fn active_idx_clamped_when_out_of_range() {
        let (open, _, roster) = split_mirror(
            &json!({"openSessions": [{"id": "a"}], "activeIdx": 9}),
            0,
        );
        assert_eq!(open["activeIdx"], 0);
        assert_eq!(roster["activeIdx"], 0);
    }

    #[test]
    fn write_then_read_roundtrip_and_gzip_valid() {
        let dir = std::env::temp_dir().join(format!("ol-chat-mirror-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        let paths = write_mirror_to(&dir, &payload()).unwrap();
        assert_eq!(paths.open_count, 2);
        assert_eq!(paths.closed_count, 2);

        let open = read_mirror_from(&dir, "open").unwrap();
        assert_eq!(open["sessions"][0]["id"], "s1");
        let roster = read_mirror_from(&dir, "roster").unwrap();
        assert_eq!(roster["ids"], json!(["s1", "s2"]));
        assert!(read_mirror_from(&dir, "bogus").is_err());

        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            let mode = std::fs::metadata(&paths.open).unwrap().permissions().mode() & 0o777;
            assert_eq!(mode, 0o600, "mirror must be 0600, got {mode:o}");
        }
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn missing_payload_fields_are_tolerated() {
        let dir = std::env::temp_dir().join(format!("ol-chat-mirror-empty-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        let paths = write_mirror_to(&dir, &json!({})).unwrap();
        assert_eq!(paths.open_count, 0);
        assert_eq!(paths.closed_count, 0);
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn recovery_roundtrip_encrypts_at_rest_and_isolates_from_roster_mirror() {
        crate::local_crypto::ensure_test_key();
        let root = std::env::temp_dir().join(format!("ol-chat-recovery-{}", std::process::id()));
        let recovery_dir = root.join("chat-mirror-recovery");
        let roster_dir = root.join("chat-mirror").join("tauri___localhost");
        let _ = std::fs::remove_dir_all(&root);

        // Roster mirror in chat-mirror/tauri___localhost must never leak into recovery read.
        write_mirror_to(&roster_dir, &payload()).unwrap();
        let empty = read_recovery_in(&recovery_dir, Some(&root)).unwrap();
        assert_eq!(
            empty,
            ChatMirrorReadPayload {
                open: None,
                closed: None,
                roster: None,
            }
        );

        let secret_body = r#"{"sessions":[{"id":"s-normal","memory":{"turns":[{"user":"confidential-user-text"}]}}],"savedAt":1700000001}"#;
        let res = write_recovery_part_in(
            &recovery_dir,
            Some(&root),
            "open",
            Some(1_700_000_001),
            secret_body,
        )
        .unwrap();
        assert_eq!(res["ok"], true);
        assert_eq!(res["part"], "open");
        assert_eq!(res["savedAt"], 1_700_000_001);

        // Verify disk file is gzipped ciphertext ("lc1:...") with zero plaintext leakage.
        let file = std::fs::File::open(recovery_dir.join("open.json.gz")).unwrap();
        let mut decoder = flate2::read::GzDecoder::new(file);
        let mut on_disk = String::new();
        std::io::Read::read_to_string(&mut decoder, &mut on_disk).unwrap();
        assert!(on_disk.starts_with("lc1:"), "expected lc1: ciphertext, got {on_disk}");
        assert!(!on_disk.contains("confidential-user-text"));

        let read_back = read_recovery_in(&recovery_dir, Some(&root)).unwrap();
        assert_eq!(read_back.open.as_deref(), Some(secret_body));
        assert_eq!(read_back.closed, None);
        assert_eq!(read_back.roster, None);

        let _ = std::fs::remove_dir_all(&root);
    }

    #[test]
    fn recovery_rejects_invalid_part_and_records_redacted_archive_error() {
        let root = std::env::temp_dir().join(format!("ol-chat-recovery-err-{}", std::process::id()));
        let recovery_dir = root.join("chat-mirror-recovery");
        let _ = std::fs::remove_dir_all(&root);

        let err = write_recovery_part_in(
            &recovery_dir,
            Some(&root),
            "../evil",
            Some(123),
            r#"{"secret":"should-never-be-logged"}"#,
        )
        .unwrap_err();
        assert!(err.contains("invalid chat-mirror part"), "{err}");

        let log = std::fs::read_to_string(root.join("archive-errors.jsonl")).unwrap();
        assert!(log.contains("\"command\":\"chat_mirror_write\""));
        assert!(log.contains("\"stage\":\"validate_part\""));
        assert!(log.contains("\"scope\":\"other\""));
        assert!(!log.contains("should-never-be-logged"));

        // Corrupt gzip in recovery dir should also record archive error on read.
        std::fs::create_dir_all(&recovery_dir).unwrap();
        std::fs::write(recovery_dir.join("closed.json.gz"), b"not-gzip").unwrap();
        assert!(read_recovery_in(&recovery_dir, Some(&root)).is_err());
        let log2 = std::fs::read_to_string(root.join("archive-errors.jsonl")).unwrap();
        assert!(log2.contains("\"command\":\"chat_mirror_read\""));
        assert!(log2.contains("\"scope\":\"closed\""));

        let _ = std::fs::remove_dir_all(&root);
    }

    #[test]
    fn concurrent_recovery_writes_do_not_collide_on_tmp_names() {
        crate::local_crypto::ensure_test_key();
        let root = std::env::temp_dir().join(format!("ol-chat-recovery-conc-{}", std::process::id()));
        let recovery_dir = root.join("chat-mirror-recovery");
        let _ = std::fs::remove_dir_all(&root);

        let mut handles = Vec::new();
        for i in 0..12 {
            let d = recovery_dir.clone();
            let diag = root.clone();
            handles.push(std::thread::spawn(move || {
                let body = format!(r#"{{"sessions":[{{"id":"s-{i}"}}],"savedAt":{i}}}"#);
                write_recovery_part_in(&d, Some(&diag), "open", Some(i), &body)
            }));
        }
        for h in handles {
            assert!(h.join().unwrap().is_ok());
        }
        let read_back = read_recovery_in(&recovery_dir, Some(&root)).unwrap();
        assert!(read_back.open.is_some());
        let _ = std::fs::remove_dir_all(&root);
    }
}
