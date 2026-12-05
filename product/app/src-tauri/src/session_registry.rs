//! Multi-window session registry persisted under `~/.openlumind/sessions/registry.json`.
//!
//! Tracks active chat sessions across windows/processes so the UI can show
//! live session presence (`live` / `here` / `mine`), heartbeat active tabs,
//! and coordinate focus/handoff without ever touching `~/.mrdayone`.

use std::collections::{BTreeMap, HashSet};
use std::path::{Path, PathBuf};
use std::sync::{LazyLock, Mutex};
use std::time::{SystemTime, UNIX_EPOCH};

use serde::{Deserialize, Serialize};
use serde_json::{Map, Value};
use tauri::{AppHandle, Manager};

static REGISTRY_LOCK: LazyLock<Mutex<()>> = LazyLock::new(|| Mutex::new(()));

/// A session whose last heartbeat is within this window (and whose owning
/// window/process is alive) is reported as `live: true`.
const LIVE_BEAT_TTL_MS: i64 = 2 * 60 * 1000;
/// Entries belonging to dead processes or silent longer than this are pruned.
const PRUNE_DEAD_TTL_MS: i64 = 24 * 60 * 60 * 1000;
const MAX_REGISTRY_ENTRIES: usize = 512;

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
struct RegistryEntry {
    session_id: String,
    window_label: String,
    pid: u32,
    updated_at: i64,
    last_beat_at: i64,
    record: Map<String, Value>,
}

#[derive(Debug, Default, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
struct RegistryState {
    #[serde(default)]
    awake_until: i64,
    #[serde(default)]
    entries: BTreeMap<String, RegistryEntry>,
}

fn now_millis() -> i64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .unwrap_or_default()
        .as_millis()
        .min(i64::MAX as u128) as i64
}

fn validate_session_id(raw: &str) -> Result<String, String> {
    let trimmed = raw.trim();
    if trimmed.is_empty() || trimmed.len() > 160 {
        return Err("session_registry sessionId is invalid".to_string());
    }
    if trimmed.chars().any(|c| c.is_control()) {
        return Err("session_registry sessionId contains control characters".to_string());
    }
    Ok(trimmed.to_string())
}

fn registry_path() -> Result<PathBuf, String> {
    Ok(crate::mcp::app_dir()?.join("sessions").join("registry.json"))
}

fn load_state(path: &Path) -> RegistryState {
    let Ok(bytes) = std::fs::read(path) else {
        return RegistryState::default();
    };
    serde_json::from_slice(&bytes).unwrap_or_default()
}

fn save_state(path: &Path, state: &RegistryState) -> Result<(), String> {
    let parent = path
        .parent()
        .ok_or_else(|| "session_registry path has no parent directory".to_string())?;
    std::fs::create_dir_all(parent)
        .map_err(|e| format!("cannot create session_registry directory: {e}"))?;
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        let _ = std::fs::set_permissions(parent, std::fs::Permissions::from_mode(0o700));
    }

    let payload = serde_json::to_vec_pretty(state)
        .map_err(|e| format!("session_registry serialize failed: {e}"))?;
    let tmp = parent.join(format!(
        ".registry.json.{}.{}.tmp",
        std::process::id(),
        now_millis()
    ));
    std::fs::write(&tmp, &payload)
        .map_err(|e| format!("session_registry temp write failed: {e}"))?;
    crate::data_permissions::secure_file(&tmp);
    std::fs::rename(&tmp, path).map_err(|e| {
        let _ = std::fs::remove_file(&tmp);
        format!("session_registry commit failed: {e}")
    })?;
    crate::data_permissions::secure_file(path);
    Ok(())
}

#[cfg(unix)]
fn pid_is_alive(pid: u32) -> bool {
    if pid == 0 {
        return false;
    }
    if pid == std::process::id() {
        return true;
    }
    // SAFETY: kill(pid, 0) checks process existence without delivering a signal.
    let rc = unsafe { libc::kill(pid as libc::pid_t, 0) };
    if rc == 0 {
        return true;
    }
    // EPERM means the process exists under another UID; ESRCH means it does not exist.
    std::io::Error::last_os_error().raw_os_error() == Some(libc::EPERM)
}

#[cfg(not(unix))]
fn pid_is_alive(pid: u32) -> bool {
    pid != 0
}

fn prune_state(state: &mut RegistryState, now: i64, current_pid: u32) -> bool {
    let before = state.entries.len();
    state.entries.retain(|_, entry| {
        let age = now.saturating_sub(entry.last_beat_at);
        if age > PRUNE_DEAD_TTL_MS {
            return false;
        }
        if entry.pid != current_pid && !pid_is_alive(entry.pid) && age > LIVE_BEAT_TTL_MS {
            return false;
        }
        true
    });
    if state.entries.len() > MAX_REGISTRY_ENTRIES {
        let mut by_recency: Vec<(String, i64)> = state
            .entries
            .iter()
            .map(|(k, v)| (k.clone(), v.updated_at))
            .collect();
        by_recency.sort_by(|a, b| b.1.cmp(&a.1));
        let keep: HashSet<String> = by_recency
            .into_iter()
            .take(MAX_REGISTRY_ENTRIES)
            .map(|(k, _)| k)
            .collect();
        state.entries.retain(|k, _| keep.contains(k));
    }
    state.entries.len() != before
}

fn put_in_path(
    path: &Path,
    record: Value,
    window_label: &str,
    pid: u32,
    now: i64,
) -> Result<(), String> {
    let mut obj = match record {
        Value::Object(map) => map,
        _ => return Err("session_registry_put record must be a JSON object".to_string()),
    };
    let raw_id = obj
        .get("sessionId")
        .and_then(Value::as_str)
        .ok_or_else(|| "session_registry_put record is missing sessionId".to_string())?;
    let session_id = validate_session_id(raw_id)?;
    obj.insert("sessionId".to_string(), Value::String(session_id.clone()));

    let mut state = load_state(path);
    prune_state(&mut state, now, pid);
    state.entries.insert(
        session_id.clone(),
        RegistryEntry {
            session_id,
            window_label: window_label.to_string(),
            pid,
            updated_at: now,
            last_beat_at: now,
            record: obj,
        },
    );
    save_state(path, &state)
}

fn beat_in_path(
    path: &Path,
    session_ids: &[String],
    window_label: &str,
    pid: u32,
    now: i64,
) -> Result<Vec<String>, String> {
    let mut state = load_state(path);
    let mut changed = prune_state(&mut state, now, pid);
    let mut missing = Vec::new();
    let mut seen = HashSet::new();

    for raw in session_ids {
        let trimmed = raw.trim();
        if trimmed.is_empty() || !seen.insert(trimmed.to_string()) {
            continue;
        }
        match state.entries.get_mut(trimmed) {
            Some(entry) if entry.pid == pid => {
                entry.last_beat_at = now;
                entry.updated_at = now;
                if !window_label.is_empty() {
                    entry.window_label = window_label.to_string();
                }
                changed = true;
            }
            _ => {
                missing.push(trimmed.to_string());
            }
        }
    }

    if changed {
        save_state(path, &state)?;
    }
    Ok(missing)
}

fn remove_in_path(path: &Path, session_id: &str) -> Result<(), String> {
    let id = validate_session_id(session_id)?;
    let mut state = load_state(path);
    if state.entries.remove(&id).is_some() {
        save_state(path, &state)?;
    }
    Ok(())
}

fn remove_window_in_path(path: &Path, window_label: &str, pid: u32) -> Result<(), String> {
    let mut state = load_state(path);
    let before = state.entries.len();
    state
        .entries
        .retain(|_, entry| !(entry.pid == pid && entry.window_label == window_label));
    if state.entries.len() != before {
        save_state(path, &state)?;
    }
    Ok(())
}

fn list_in_path<F>(
    path: &Path,
    current_window_label: &str,
    current_pid: u32,
    now: i64,
    window_exists: F,
) -> Result<Vec<Value>, String>
where
    F: Fn(&str) -> bool,
{
    let mut state = load_state(path);
    if prune_state(&mut state, now, current_pid) {
        let _ = save_state(path, &state);
    }

    let mut items: Vec<(i64, Value)> = state
        .entries
        .values()
        .map(|entry| {
            let mine = entry.pid == current_pid;
            let here = mine && entry.window_label == current_window_label;
            let fresh = now.saturating_sub(entry.last_beat_at) <= LIVE_BEAT_TTL_MS;
            let live = if mine {
                fresh && window_exists(&entry.window_label)
            } else {
                fresh && pid_is_alive(entry.pid)
            };

            let mut out = entry.record.clone();
            out.insert(
                "sessionId".to_string(),
                Value::String(entry.session_id.clone()),
            );
            out.insert(
                "windowLabel".to_string(),
                Value::String(entry.window_label.clone()),
            );
            out.insert("pid".to_string(), Value::from(entry.pid));
            out.insert("updatedAt".to_string(), Value::from(entry.updated_at));
            out.insert("lastBeatAt".to_string(), Value::from(entry.last_beat_at));
            out.insert("live".to_string(), Value::Bool(live));
            out.insert("here".to_string(), Value::Bool(here));
            out.insert("mine".to_string(), Value::Bool(mine));

            let sort_key = out
                .get("activeAt")
                .and_then(Value::as_i64)
                .unwrap_or(entry.updated_at);
            (sort_key, Value::Object(out))
        })
        .collect();

    items.sort_by(|a, b| b.0.cmp(&a.0));
    Ok(items.into_iter().map(|(_, v)| v).collect())
}

fn awake_in_path(path: &Path, until: i64) -> Result<(), String> {
    let mut state = load_state(path);
    state.awake_until = until.max(0);
    save_state(path, &state)
}

/// Drop registry entries belonging to a destroyed window in this process.
pub fn remove_window(window_label: &str) {
    let Ok(_guard) = REGISTRY_LOCK.lock() else {
        return;
    };
    let Ok(path) = registry_path() else {
        return;
    };
    let _ = remove_window_in_path(&path, window_label, std::process::id());
}

#[tauri::command]
pub fn session_registry_put(window: tauri::WebviewWindow, record: Value) -> Result<(), String> {
    let _guard = REGISTRY_LOCK
        .lock()
        .map_err(|_| "session_registry lock poisoned".to_string())?;
    let path = registry_path()?;
    put_in_path(
        &path,
        record,
        window.label(),
        std::process::id(),
        now_millis(),
    )
}

#[tauri::command]
pub fn session_registry_beat(
    window: tauri::WebviewWindow,
    session_ids: Vec<String>,
) -> Result<Vec<String>, String> {
    let _guard = REGISTRY_LOCK
        .lock()
        .map_err(|_| "session_registry lock poisoned".to_string())?;
    let path = registry_path()?;
    beat_in_path(
        &path,
        &session_ids,
        window.label(),
        std::process::id(),
        now_millis(),
    )
}

#[tauri::command]
pub fn session_registry_remove(session_id: String) -> Result<(), String> {
    let _guard = REGISTRY_LOCK
        .lock()
        .map_err(|_| "session_registry lock poisoned".to_string())?;
    let path = registry_path()?;
    remove_in_path(&path, &session_id)
}

#[tauri::command]
pub fn session_registry_list(
    app: AppHandle,
    window: tauri::WebviewWindow,
) -> Result<Vec<Value>, String> {
    let _guard = REGISTRY_LOCK
        .lock()
        .map_err(|_| "session_registry lock poisoned".to_string())?;
    let path = registry_path()?;
    list_in_path(
        &path,
        window.label(),
        std::process::id(),
        now_millis(),
        |label| app.get_webview_window(label).is_some(),
    )
}

#[tauri::command]
pub fn session_registry_awake(until: i64) -> Result<(), String> {
    let _guard = REGISTRY_LOCK
        .lock()
        .map_err(|_| "session_registry lock poisoned".to_string())?;
    let path = registry_path()?;
    awake_in_path(&path, until)
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    fn temp_registry_path(tag: &str) -> (PathBuf, PathBuf) {
        let dir = std::env::temp_dir().join(format!(
            "openlumind-session-registry-test-{tag}-{}-{}",
            std::process::id(),
            now_millis()
        ));
        let _ = std::fs::remove_dir_all(&dir);
        let path = dir.join("sessions").join("registry.json");
        (dir, path)
    }

    #[test]
    fn put_list_beat_remove_and_awake_roundtrip() {
        let (dir, path) = temp_registry_path("roundtrip");
        let pid = std::process::id();
        let now = 1_700_000_000_000_i64;

        put_in_path(
            &path,
            json!({
                "sessionId": "s-main",
                "name": "Main Chat",
                "status": "idle",
                "cwd": "/tmp/demo",
                "activeAt": now
            }),
            "main",
            pid,
            now,
        )
        .unwrap();

        put_in_path(
            &path,
            json!({
                "sessionId": "s-other-win",
                "name": "Second Window",
                "status": "running",
                "activeAt": now + 10
            }),
            "win-2",
            pid,
            now,
        )
        .unwrap();

        // List from "main" window: both are mine & live; only s-main is here.
        let list = list_in_path(&path, "main", pid, now + 1000, |_| true).unwrap();
        assert_eq!(list.len(), 2);
        assert_eq!(list[0]["sessionId"], "s-other-win");
        assert_eq!(list[0]["live"], true);
        assert_eq!(list[0]["mine"], true);
        assert_eq!(list[0]["here"], false);

        assert_eq!(list[1]["sessionId"], "s-main");
        assert_eq!(list[1]["live"], true);
        assert_eq!(list[1]["mine"], true);
        assert_eq!(list[1]["here"], true);
        assert_eq!(list[1]["name"], "Main Chat");

        // Beat returns only missing IDs and refreshes known ones.
        let missing = beat_in_path(
            &path,
            &["s-main".to_string(), "s-missing".to_string()],
            "main",
            pid,
            now + 5000,
        )
        .unwrap();
        assert_eq!(missing, vec!["s-missing"]);

        // If win-2 is closed (window_exists returns false), s-other-win is no longer live.
        let list2 =
            list_in_path(&path, "main", pid, now + 6000, |label| label == "main").unwrap();
        let other = list2
            .iter()
            .find(|v| v["sessionId"] == "s-other-win")
            .unwrap();
        assert_eq!(other["live"], false);

        // Awake records timestamp.
        awake_in_path(&path, now + 60_000).unwrap();
        assert_eq!(load_state(&path).awake_until, now + 60_000);
        awake_in_path(&path, -42).unwrap();
        assert_eq!(load_state(&path).awake_until, 0);

        // Remove window cleans only that window's entries.
        remove_window_in_path(&path, "win-2", pid).unwrap();
        let after_win = list_in_path(&path, "main", pid, now + 7000, |_| true).unwrap();
        assert_eq!(after_win.len(), 1);
        assert_eq!(after_win[0]["sessionId"], "s-main");

        // Remove single session is idempotent.
        remove_in_path(&path, "s-main").unwrap();
        remove_in_path(&path, "s-main").unwrap();
        assert!(list_in_path(&path, "main", pid, now + 8000, |_| true)
            .unwrap()
            .is_empty());

        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn rejects_invalid_records_and_prunes_stale_entries() {
        let (dir, path) = temp_registry_path("validation");
        let pid = std::process::id();
        let now = 1_700_000_000_000_i64;

        assert!(put_in_path(&path, json!("not-an-object"), "main", pid, now).is_err());
        assert!(put_in_path(&path, json!({}), "main", pid, now).is_err());
        assert!(put_in_path(&path, json!({"sessionId": "   "}), "main", pid, now).is_err());
        assert!(put_in_path(&path, json!({"sessionId": "bad\nid"}), "main", pid, now).is_err());
        assert!(remove_in_path(&path, "").is_err());

        put_in_path(&path, json!({"sessionId": "old-one"}), "main", pid, now).unwrap();
        let later = now + PRUNE_DEAD_TTL_MS + 1;
        let listed = list_in_path(&path, "main", pid, later, |_| true).unwrap();
        assert!(listed.is_empty(), "stale entries past TTL must be pruned");

        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn registry_path_stays_isolated_under_openlumind_home() {
        let _guard = crate::test_env::EnvGuard::serial();
        let path = registry_path().unwrap();
        let s = path.to_string_lossy();
        assert!(
            s.contains(".openlumind"),
            "registry must live under ~/.openlumind, got {s}"
        );
        assert!(
            !s.contains(".mrdayone"),
            "registry must never touch ~/.mrdayone, got {s}"
        );
    }
}
