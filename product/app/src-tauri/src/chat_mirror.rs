//! Chat mirror: a small, external-readable copy of the open/closed session roster
//! under `<app data>/chat-mirror/tauri___localhost/{open,closed,roster}.json.gz`.
//!
//! Why: other local tools (scripts, a second window, an external dashboard) want to
//! know which sessions exist and their titles without decrypting the conversation
//! store or speaking its protocol. MDO writes exactly this trio; OL previously had
//! no equivalent, so anything outside the app was blind to sessions.
//!
//! Boundaries:
//!   - this is a *mirror*, not a source of truth — it is rebuilt from a payload the
//!     caller hands us; we never invent session content;
//!   - files are written 0600 under a 0700 directory, atomically (tmp + rename);
//!   - `roster.json.gz` holds only ids/indexes, never message bodies.

use std::io::Write;
use std::path::{Path, PathBuf};

use flate2::write::GzEncoder;
use flate2::Compression;
use serde_json::{json, Value};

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

fn write_gz(path: &Path, value: &Value) -> Result<(), String> {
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
    let pretty = serde_json::to_vec(value).map_err(|e| format!("chat mirror serialize failed: {e}"))?;
    let mut encoder = GzEncoder::new(Vec::new(), Compression::default());
    encoder
        .write_all(&pretty)
        .map_err(|e| format!("chat mirror gzip failed: {e}"))?;
    let bytes = encoder
        .finish()
        .map_err(|e| format!("chat mirror gzip finish failed: {e}"))?;

    let tmp = parent.join(format!(
        ".{}.{}.{}.tmp",
        path.file_name().and_then(|n| n.to_str()).unwrap_or("mirror"),
        std::process::id(),
        now_millis()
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

#[tauri::command]
pub fn chat_mirror_write(payload: Value) -> Result<MirrorPaths, String> {
    let dir = mirror_dir()?;
    write_mirror_to(&dir, &payload)
}

#[tauri::command]
pub fn chat_mirror_read(which: String) -> Result<Value, String> {
    let dir = mirror_dir()?;
    read_mirror_from(&dir, &which)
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
}
