//! Multi-window session registry persisted under `~/.openlumind/sessions/registry.json`.
//!
//! Tracks active chat sessions across windows/processes so the UI can show
//! live session presence (`live` / `here` / `mine`), heartbeat active tabs,
//! and coordinate focus/handoff without ever touching external app directories.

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

// registry.json 每次原子替换，锁它本身会在 rename 后失效。独立锁覆盖跨进程读改写。
fn load_locked(path: &Path) -> Result<(std::fs::File, RegistryState), String> {
    let dir = path.parent().ok_or("session_registry missing directory")?;
    std::fs::create_dir_all(dir).map_err(|_| "session_registry directory unavailable")?;
    let lock = std::fs::OpenOptions::new()
        .create(true)
        .truncate(false)
        .read(true)
        .write(true)
        .open(dir.join(".registry.lock"))
        .map_err(|_| "session_registry lock unavailable")?;
    lock.lock().map_err(|_| "session_registry lock failed")?;
    let state = match std::fs::read(path) {
        Ok(bytes) => serde_json::from_slice(&bytes).map_err(|_| "session_registry corrupt")?,
        Err(err) if err.kind() == std::io::ErrorKind::NotFound => RegistryState::default(),
        Err(_) => return Err("session_registry read failed".into()),
    };
    Ok((lock, state))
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

/// Sanitize a session ID into a cross-platform filename stem without path traversal.
fn safe_session_id(raw: &str) -> String {
    let mut out = String::with_capacity(raw.len());
    for ch in raw.chars() {
        if ch.is_ascii_alphanumeric() || ch == '-' || ch == '_' || ch == '.' {
            out.push(ch);
        } else {
            out.push('_');
        }
    }
    while out.contains("..") {
        out = out.replace("..", "_");
    }
    let trimmed = out.trim_matches('.').to_string();
    if trimmed.is_empty() {
        "session".to_string()
    } else if trimmed.eq_ignore_ascii_case("registry") || trimmed.eq_ignore_ascii_case("closed") {
        // 旧会话 ID 未必有 sess_ 前缀；同目录还存有 registry.json 和 closed.json。
        format!(".session-{trimmed}")
    } else {
        trimmed
    }
}

fn localize_mode(raw: &str) -> String {
    let trimmed = raw.trim();
    if trimmed.is_empty() {
        return String::new();
    }
    match trimmed.to_ascii_lowercase().as_str() {
        "agent" => "智能体".to_string(),
        "chat" | "ask" => "对话".to_string(),
        "plan" => "规划".to_string(),
        "auto" => "自动".to_string(),
        "code" => "编码".to_string(),
        "review" => "评审".to_string(),
        _ => trimmed.to_string(),
    }
}

fn localize_status(raw: &str) -> String {
    let trimmed = raw.trim();
    if trimmed.is_empty() {
        return String::new();
    }
    match trimmed.to_ascii_lowercase().as_str() {
        "idle" | "ready" => "空闲".to_string(),
        "running" | "busy" | "working" | "active" => "运行中".to_string(),
        "waiting" | "pending" | "queued" | "paused" => "等待中".to_string(),
        "waiting_approval" | "approval" => "等待确认".to_string(),
        "stopped" => "已停止".to_string(),
        "closed" => "已关闭".to_string(),
        "done" | "completed" => "已完成".to_string(),
        "error" | "failed" => "出错".to_string(),
        "aborted" | "cancelled" | "canceled" => "已取消".to_string(),
        _ => trimmed.to_string(),
    }
}

fn entry_recency(entry: &RegistryEntry) -> i64 {
    let active_at = entry
        .record
        .get("activeAt")
        .and_then(Value::as_i64)
        .unwrap_or(entry.updated_at);
    entry.updated_at.max(active_at)
}

fn normalize_cwd_key(raw: &str) -> String {
    let trimmed = raw.trim();
    let stripped = trimmed.trim_end_matches(|c| c == '/' || c == '\\');
    if stripped.is_empty() && !trimmed.is_empty() {
        "/".to_string()
    } else {
        stripped.to_string()
    }
}

/// The human-readable roster next to the machine registry:
///
/// - `sessions/<id>.json` — one record per live session with schema metadata.
/// - `sessions/INDEX.md` — sessions grouped by project directory, newest first.
///
/// Best-effort: a roster write failure must never make the registry fail.
fn write_roster(path: &Path, state: &RegistryState) -> Result<(), String> {
    use chrono::{Local, TimeZone};

    let dir = path
        .parent()
        .ok_or_else(|| "session_registry path has no parent directory".to_string())?;
    std::fs::create_dir_all(dir)
        .map_err(|e| format!("cannot create session roster directory: {e}"))?;

    let write_atomic = |target: &Path, bytes: &[u8]| -> Result<(), String> {
        let tmp = dir.join(format!(
            ".{}.{}.{}.tmp",
            target
                .file_name()
                .and_then(|n| n.to_str())
                .unwrap_or("roster"),
            std::process::id(),
            now_millis()
        ));
        std::fs::write(&tmp, bytes)
            .map_err(|e| format!("session roster temp write failed: {e}"))?;
        crate::data_permissions::secure_file(&tmp);
        std::fs::rename(&tmp, target).map_err(|e| {
            let _ = std::fs::remove_file(&tmp);
            format!("session roster commit failed: {e}")
        })?;
        crate::data_permissions::secure_file(target);
        Ok(())
    };

    let ensure_str = |map: &mut Map<String, Value>, key: &str, default_val: String| {
        let has_non_empty = map
            .get(key)
            .and_then(Value::as_str)
            .is_some_and(|s| !s.trim().is_empty());
        if !has_non_empty {
            map.insert(key.to_string(), Value::String(default_val));
        }
    };

    for entry in state.entries.values() {
        let sid = safe_session_id(&entry.session_id);
        let cwd = entry
            .record
            .get("cwd")
            .and_then(Value::as_str)
            .map(normalize_cwd_key)
            .unwrap_or_default();
        let slug = project_slug(&cwd);
        let memory_file = dir
            .parent()
            .map(|app_dir| {
                app_dir
                    .join("projects")
                    .join(&slug)
                    .join("sessions")
                    .join(format!("{sid}.md"))
            })
            .unwrap_or_else(|| PathBuf::from(format!("../projects/{slug}/sessions/{sid}.md")));

        let mut obj = entry.record.clone();
        if obj.get("version").is_none_or(Value::is_null) {
            obj.insert("version".to_string(), Value::from(1));
        }
        ensure_str(&mut obj, "kind", "desktop".to_string());
        ensure_str(&mut obj, "entrypoint", "desktop".to_string());
        ensure_str(&mut obj, "instance", format!("openlumind-{}", entry.pid));
        ensure_str(
            &mut obj,
            "memoryFile",
            memory_file.to_string_lossy().to_string(),
        );
        obj.insert(
            "sessionId".to_string(),
            Value::String(entry.session_id.clone()),
        );
        obj.insert(
            "window".to_string(),
            Value::String(entry.window_label.clone()),
        );
        obj.insert(
            "windowLabel".to_string(),
            Value::String(entry.window_label.clone()),
        );
        obj.insert("pid".to_string(), Value::from(entry.pid));
        obj.insert("updatedAt".to_string(), Value::from(entry.updated_at));
        obj.insert("heartbeatAt".to_string(), Value::from(entry.last_beat_at));
        let payload = serde_json::to_vec_pretty(&obj)
            .map_err(|e| format!("session roster serialize failed: {e}"))?;
        write_atomic(&dir.join(format!("{sid}.json")), &payload)?;
    }

    let mut groups: BTreeMap<String, Vec<&RegistryEntry>> = BTreeMap::new();
    for entry in state.entries.values() {
        let cwd = entry
            .record
            .get("cwd")
            .and_then(Value::as_str)
            .map(normalize_cwd_key)
            .unwrap_or_default();
        groups.entry(cwd).or_default().push(entry);
    }

    let mut ordered_groups: Vec<(i64, String, Vec<&RegistryEntry>)> = groups
        .into_iter()
        .map(|(cwd, mut entries)| {
            entries.sort_by(|a, b| {
                entry_recency(b)
                    .cmp(&entry_recency(a))
                    .then_with(|| b.updated_at.cmp(&a.updated_at))
                    .then_with(|| a.session_id.cmp(&b.session_id))
            });
            let group_recency = entries.first().map(|e| entry_recency(e)).unwrap_or(0);
            (group_recency, cwd, entries)
        })
        .collect();
    ordered_groups.sort_by(|a, b| b.0.cmp(&a.0).then_with(|| a.1.cmp(&b.1)));

    let one_line = |raw: &str, cap: usize| -> String {
        let text = raw.replace(['\n', '\r', '\t'], " ");
        let text = text.split_whitespace().collect::<Vec<_>>().join(" ");
        if text.chars().count() > cap {
            let mut out: String = text.chars().take(cap.saturating_sub(1)).collect();
            out.push('…');
            out
        } else {
            text
        }
    };

    let mut index = String::from(
        "# 开着的会话\n\n<!-- OpenLumind 会话名册：开着的会话按项目分组，点名字看它的记录与心跳。 -->\n",
    );
    for (_group_recency, cwd, entries) in ordered_groups {
        let label = cwd
            .split(['/', '\\'])
            .rfind(|s| !s.is_empty())
            .unwrap_or(if cwd.is_empty() { "(no project)" } else { &cwd });
        index.push_str(&format!(
            "\n## {} — {}\n\n",
            label,
            if cwd.is_empty() { "(no project)" } else { &cwd }
        ));
        for entry in entries {
            let sid = safe_session_id(&entry.session_id);
            let link = if cwd.is_empty() {
                format!("{sid}.json")
            } else {
                format!("../projects/{}/sessions/{sid}.md", project_slug(&cwd))
            };
            let name = entry
                .record
                .get("name")
                .and_then(Value::as_str)
                .filter(|s| !s.trim().is_empty())
                .unwrap_or(&entry.session_id);
            let mode = entry
                .record
                .get("mode")
                .and_then(Value::as_str)
                .unwrap_or("");
            let status = entry
                .record
                .get("status")
                .and_then(Value::as_str)
                .unwrap_or("");
            let task = entry
                .record
                .get("task")
                .and_then(Value::as_str)
                .unwrap_or("");
            let started = entry
                .record
                .get("startedAt")
                .and_then(Value::as_i64)
                .unwrap_or(entry.updated_at);
            let started_text = Local
                .timestamp_millis_opt(started)
                .single()
                .map(|t| t.format("%m-%d %H:%M").to_string())
                .unwrap_or_else(|| "-".to_string());
            index.push_str(&format!(
                "- [{}](<{}>) · {} · {} · 最近的要求「{}」 · {} 开始\n",
                one_line(name, 60),
                link,
                one_line(&localize_mode(mode), 24),
                one_line(&localize_status(status), 24),
                one_line(task, 240),
                started_text,
            ));
        }
    }
    write_atomic(&dir.join("INDEX.md"), index.as_bytes())?;
    // Keep the external-readable chat mirror in step with the registry: this is the
    // one place that already runs on every put/remove, so we rebuild the mirror here
    // rather than requiring a second, fragile frontend hook. A mirror failure must
    // not fail the registry write.
    // `dir` here is `<app data>/sessions`; its parent is the app data dir.
    if let Some(app_dir) = dir.parent() {
        let closed = load_closed(dir);
        let payload = mirror_payload(state, &closed);
        let mirror_dir = app_dir.join("chat-mirror").join("tauri___localhost");
        let _ = crate::chat_mirror::write_mirror_to(&mirror_dir, &payload);
    }
    Ok(())
}

/// Shape live registry entries and persisted `closed.json` records into the chat-mirror payload.
fn mirror_payload(state: &RegistryState, closed: &[Value]) -> Value {
    let mut open = Vec::new();
    for entry in state.entries.values() {
        let rec = &entry.record;
        let mut item = Map::new();
        item.insert("id".into(), Value::String(entry.session_id.clone()));
        for key in ["name", "mode", "model", "task", "status"] {
            if let Some(v) = rec.get(key) {
                item.insert(key.to_string(), v.clone());
            }
        }
        if let Some(cwd) = rec.get("cwd").and_then(Value::as_str) {
            item.insert("project".into(), Value::String(cwd.to_string()));
        }
        item.insert("updatedAt".into(), Value::from(entry.updated_at));
        item.insert("lastBeatAt".into(), Value::from(entry.last_beat_at));
        open.push(Value::Object(item));
    }
    let closed_items: Vec<Value> = closed
        .iter()
        .map(|rec| {
            let mut item = Map::new();
            for key in ["id", "name", "mode", "model", "task", "status", "project", "closedAt"] {
                if let Some(v) = rec.get(key) {
                    item.insert(key.to_string(), v.clone());
                }
            }
            Value::Object(item)
        })
        .collect();
    serde_json::json!({"openSessions": open, "closedSessions": closed_items, "activeIdx": 0})
}

/// Cap on how many closed-session records we keep for the mirror.
const MAX_CLOSED_SESSIONS: usize = 50;

fn closed_path(sessions_dir: &Path) -> PathBuf {
    sessions_dir.join("closed.json")
}

fn load_closed(sessions_dir: &Path) -> Vec<Value> {
    std::fs::read(closed_path(sessions_dir))
        .ok()
        .and_then(|b| serde_json::from_slice::<Vec<Value>>(&b).ok())
        .unwrap_or_default()
}

/// Append closed records (newest kept, capped). Best-effort; never fails the caller.
fn append_closed(sessions_dir: &Path, records: Vec<Value>) {
    if records.is_empty() {
        return;
    }
    let mut closed = load_closed(sessions_dir);
    let now = now_millis();
    for mut rec in records {
        if let Value::Object(ref mut m) = rec {
            m.insert("id".into(), m.get("sessionId").cloned().unwrap_or(Value::Null));
            m.entry("closedAt".to_string()).or_insert(Value::from(now));
            // Do not keep message bodies in the external mirror.
            m.remove("memory");
            m.remove("recent");
            m.remove("transcript");
        }
        closed.push(rec);
    }
    // Keep the most recent N (append order is chronological).
    if closed.len() > MAX_CLOSED_SESSIONS {
        let drop_n = closed.len() - MAX_CLOSED_SESSIONS;
        closed.drain(0..drop_n);
    }
    let Ok(bytes) = serde_json::to_vec_pretty(&closed) else {
        return;
    };
    let target = closed_path(sessions_dir);
    let tmp = sessions_dir.join(format!(".closed.json.{}.tmp", std::process::id()));
    if std::fs::write(&tmp, &bytes).is_ok() {
        crate::data_permissions::secure_file(&tmp);
        let _ = std::fs::rename(&tmp, &target);
        crate::data_permissions::secure_file(&target);
    }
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

    let (_lock, mut state) = load_locked(path)?;
    prune_state(&mut state, now, pid);
    if let Some(owner) = state.entries.get(&session_id) {
        if (owner.pid != pid || owner.window_label != window_label)
            && now.saturating_sub(owner.last_beat_at) <= LIVE_BEAT_TTL_MS
            && (owner.pid == pid || pid_is_alive(owner.pid))
        {
            return Err("session_registry already owned by another window".into());
        }
    }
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
    save_state(path, &state)?;
    let _ = write_roster(path, &state);
    Ok(())
}

fn beat_in_path(
    path: &Path,
    session_ids: &[String],
    window_label: &str,
    pid: u32,
    now: i64,
) -> Result<Vec<String>, String> {
    let (_lock, mut state) = load_locked(path)?;
    let mut changed = prune_state(&mut state, now, pid);
    let mut missing = Vec::new();
    let mut seen = HashSet::new();

    for raw in session_ids {
        let trimmed = raw.trim();
        if trimmed.is_empty() || !seen.insert(trimmed.to_string()) {
            continue;
        }
        match state.entries.get_mut(trimmed) {
            Some(entry) if entry.pid == pid && entry.window_label == window_label => {
                entry.last_beat_at = now;
                entry.updated_at = now;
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

fn remove_in_path(path: &Path, session_id: &str, window_label: &str, pid: u32) -> Result<(), String> {
    let id = validate_session_id(session_id)?;
    let (_lock, mut state) = load_locked(path)?;
    if state.entries.get(&id).is_some_and(|entry| {
        entry.pid != pid || entry.window_label != window_label
    }) {
        return Ok(());
    }
    if let Some(entry) = state.entries.remove(&id) {
        save_state(path, &state)?;
        if let Some(dir) = path.parent() {
            append_closed(dir, vec![Value::Object(entry.record.clone())]);
        }
        let _ = write_roster(path, &state);
        // Leave a three-section resume summary for the session that just closed, built
        // from the record the registry already holds (no transcript needed).
        // Next 只报 sessionId，不能用空摘要覆盖已有交接记录。
        if entry.record.len() == 1 {
            return Ok(());
        }
        if let Some(app_dir) = path.parent().and_then(|p| p.parent()) {
            let _ = write_project_summary_in(app_dir, &Value::Object(entry.record));
        }
    }
    Ok(())
}

fn remove_window_in_path(path: &Path, window_label: &str, pid: u32) -> Result<(), String> {
    let (_lock, mut state) = load_locked(path)?;
    let before = state.entries.len();
    let removed: Vec<Value> = state
        .entries
        .values()
        .filter(|entry| entry.pid == pid && entry.window_label == window_label)
        .map(|entry| Value::Object(entry.record.clone()))
        .collect();
    state
        .entries
        .retain(|_, entry| !(entry.pid == pid && entry.window_label == window_label));
    if state.entries.len() != before {
        save_state(path, &state)?;
        if let Some(dir) = path.parent() {
            append_closed(dir, removed);
        }
        let _ = write_roster(path, &state);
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
    let (_lock, mut state) = load_locked(path)?;
    if prune_state(&mut state, now, current_pid) {
        save_state(path, &state)?;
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
                "window".to_string(),
                Value::String(entry.window_label.clone()),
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
    let (_lock, mut state) = load_locked(path)?;
    state.awake_until = until.max(0);
    save_state(path, &state)
}

// ---- project markdown summary (the three-section "resume" record) --------------
//
// Keep, per session, a small markdown file whose three sections are exactly
// what a person (or the next session) needs to resume: 停在哪 / 做过的事 / 改过的文件.
// It is deliberately *not* the SQLite step ledger — it is a human-readable handoff.
// The caller (frontend, which owns the transcript) supplies the content; we only
// render it into the fixed shape and write it 0600. Missing fields become 未记录
// rather than invented text.

const MAX_SLUG_PREFIX_LEN: usize = 48;

fn sanitize_slug_segment(seg: &str) -> String {
    let mut out = String::new();
    for ch in seg.chars() {
        if ch.is_ascii_alphanumeric() || ch == '_' {
            out.push(ch);
        } else if !out.is_empty() && !out.ends_with('-') {
            out.push('-');
        }
    }
    let mut trimmed = out.trim_matches(|c| c == '-' || c == '_').to_string();
    if trimmed.len() > MAX_SLUG_PREFIX_LEN {
        trimmed.truncate(MAX_SLUG_PREFIX_LEN);
        trimmed = trimmed
            .trim_end_matches(|c| c == '-' || c == '_')
            .to_string();
    }
    trimmed
}

/// Deterministic, cross-platform filesystem-safe project slug:
/// `<readable-tail-segment>-<8 hex>` (length-bounded, traversal-proof).
pub fn project_slug(cwd: &str) -> String {
    use sha2::{Digest, Sha256};
    let canonical_input = normalize_cwd_key(cwd);
    let mut hasher = Sha256::new();
    hasher.update(canonical_input.as_bytes());
    let digest = format!("{:x}", hasher.finalize());
    let prefix = canonical_input
        .split(['/', '\\'])
        .map(str::trim)
        .filter(|seg| !seg.is_empty() && *seg != "." && *seg != "..")
        .next_back()
        .map(sanitize_slug_segment)
        .filter(|s| !s.is_empty())
        .unwrap_or_else(|| "project".to_string());
    format!("{}-{}", prefix, &digest[..8])
}

fn string_list(value: Option<&Value>) -> Vec<String> {
    match value {
        Some(Value::Array(items)) => items
            .iter()
            .filter_map(|v| match v {
                Value::String(s) if !s.trim().is_empty() => Some(s.trim().to_string()),
                Value::Object(map) => {
                    let path = map.get("path").and_then(Value::as_str).unwrap_or("");
                    if path.is_empty() {
                        return None;
                    }
                    let note = map.get("note").and_then(Value::as_str).unwrap_or("");
                    Some(if note.trim().is_empty() {
                        path.to_string()
                    } else {
                        format!("{} — {}", path, note.trim())
                    })
                }
                _ => None,
            })
            .collect(),
        _ => Vec::new(),
    }
}

/// Render the three-section summary. Pure and unit-tested.
pub fn render_summary(record: &Value) -> String {
    let name = record
        .get("name")
        .and_then(Value::as_str)
        .filter(|s| !s.trim().is_empty())
        .or_else(|| record.get("sessionId").and_then(Value::as_str))
        .unwrap_or("session");
    let meta = {
        let mut parts = Vec::new();
        for key in ["mode", "model", "status"] {
            if let Some(v) = record.get(key).and_then(Value::as_str) {
                if !v.trim().is_empty() {
                    parts.push(v.trim().to_string());
                }
            }
        }
        parts.join(" · ")
    };
    let did = string_list(record.get("did"));
    let files = string_list(record.get("files"));
    let where_now = record
        .get("where")
        .and_then(Value::as_str)
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(str::to_string)
        .or_else(|| did.last().cloned());
    let updated = record
        .get("stoppedAt")
        .and_then(Value::as_i64)
        .and_then(|ms| {
            use chrono::TimeZone;
            chrono::Local
                .timestamp_millis_opt(ms)
                .single()
                .map(|t| t.format("%Y-%m-%d %H:%M").to_string())
        });

    let mut out = String::new();
    out.push_str(&format!("# {}\n\n", name));
    let mut meta_line = meta;
    if let Some(updated) = updated {
        if !meta_line.is_empty() {
            meta_line.push_str(" · ");
        }
        meta_line.push_str(&format!("更新于 {updated}"));
    }
    if !meta_line.is_empty() {
        out.push_str(&format!("_{meta_line}_\n\n"));
    }

    out.push_str("## 停在哪\n");
    match where_now {
        Some(w) => out.push_str(&format!("- {}\n", w.replace('\n', " "))),
        None => out.push_str("- 未记录\n"),
    }
    out.push('\n');
    out.push_str("## 做过的事\n");
    if did.is_empty() {
        out.push_str("- 未记录\n");
    } else {
        for item in did {
            out.push_str(&format!("- {}\n", item.replace('\n', " ")));
        }
    }
    out.push('\n');
    out.push_str("## 改过的文件\n");
    if files.is_empty() {
        out.push_str("- 未记录\n");
    } else {
        for item in files {
            out.push_str(&format!("- {}\n", item.replace('\n', " ")));
        }
    }
    out
}

/// Write the summary under `<app_dir>/projects/<slug>/sessions/<id>.md`.
pub fn write_project_summary_in(app_dir: &Path, record: &Value) -> Result<String, String> {
    let session_id = record
        .get("sessionId")
        .and_then(Value::as_str)
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .ok_or_else(|| "session summary record is missing sessionId".to_string())?;
    let cwd = record.get("cwd").and_then(Value::as_str).unwrap_or("");
    let slug = project_slug(cwd);
    let dir = app_dir.join("projects").join(&slug).join("sessions");
    std::fs::create_dir_all(&dir)
        .map_err(|e| format!("cannot create session summary directory: {e}"))?;
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        let _ = std::fs::set_permissions(&dir, std::fs::Permissions::from_mode(0o700));
    }

    let safe_id = safe_session_id(session_id);
    let target = dir.join(format!("{safe_id}.md"));
    let body = render_summary(record);
    let tmp = dir.join(format!(
        ".{}.{}.{}.tmp",
        target.file_name().and_then(|n| n.to_str()).unwrap_or("summary.md"),
        std::process::id(),
        now_millis()
    ));
    std::fs::write(&tmp, body.as_bytes())
        .map_err(|e| format!("session summary temp write failed: {e}"))?;
    crate::data_permissions::secure_file(&tmp);
    std::fs::rename(&tmp, &target).map_err(|e| {
        let _ = std::fs::remove_file(&tmp);
        format!("session summary commit failed: {e}")
    })?;
    crate::data_permissions::secure_file(&target);
    Ok(target.to_string_lossy().to_string())
}

#[tauri::command]
pub fn session_summary_write(record: Value) -> Result<String, String> {
    let dir = crate::mcp::app_dir()?;
    write_project_summary_in(&dir, &record)
}

/// Drop registry entries belonging to a destroyed window in this process.
pub fn remove_window(window_label: &str) {
    let Ok(_guard) = REGISTRY_LOCK.lock() else {
        return;
    };
    let Ok(path) = registry_path() else {
        return;
    };
    if remove_window_in_path(&path, window_label, std::process::id()).is_err() {
        tracing::warn!("session_registry window cleanup failed");
    }
}

#[tauri::command]
pub fn session_registry_put(window: tauri::WebviewWindow, record: Value) -> Result<(), String> {
    let _guard = REGISTRY_LOCK
        .lock()
        .map_err(|_| "session_registry lock poisoned".to_string())?;
    let path = registry_path()?;
    if window.get_webview_window(window.label()).is_none() {
        return Err("session_registry window closed".into());
    }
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
pub fn session_registry_remove(window: tauri::WebviewWindow, session_id: String) -> Result<(), String> {
    let _guard = REGISTRY_LOCK
        .lock()
        .map_err(|_| "session_registry lock poisoned".to_string())?;
    let path = registry_path()?;
    remove_in_path(&path, &session_id, window.label(), std::process::id())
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
    fn other_window_cannot_steal_or_refresh_before_expiry() {
        let (_dir, path) = temp_registry_path("owner");
        let pid = std::process::id();
        let put = |label: &str, now| put_in_path(&path, json!({"sessionId":"shared"}), label, pid, now);
        put("one", 1).unwrap();
        let ids = vec!["shared".to_string()];
        assert_eq!(beat_in_path(&path, &ids, "two", pid, 2).unwrap(), ids);
        assert!(put("two", LIVE_BEAT_TTL_MS + 1).is_err());
        put("two", LIVE_BEAT_TTL_MS + 2).unwrap();
        remove_in_path(&path, "shared", "one", pid).unwrap();
        remove_in_path(&path, "shared", "two", pid + 1).unwrap();
        remove_window_in_path(&path, "one", pid).unwrap();
        let listed = list_in_path(&path, "two", pid, LIVE_BEAT_TTL_MS + 3, |_| true).unwrap();
        assert_eq!(listed[0]["here"], true);
    }

    #[test]
    fn restart_reclaims_dead_owner_and_ignores_old_cleanup() {
        let (_, path) = temp_registry_path("restart");
        let pid = std::process::id();
        let record = json!({"sessionId":"orphan"});
        put_in_path(&path, record.clone(), "main", 0, 100).unwrap();
        put_in_path(&path, record, "main", pid, 101).unwrap();
        remove_window_in_path(&path, "main", 0).unwrap();
        let rows = list_in_path(&path, "main", pid, 102, |_| true).unwrap();
        assert_eq!(rows[0]["here"], true);
        assert_eq!(rows[0]["live"], true);
    }

    #[test]
    fn reserved_roster_names_do_not_clobber_registry_or_closed_history() {
        let (_, path) = temp_registry_path("reserved");
        let pid = std::process::id();
        for id in ["closed", "registry"] {
            put_in_path(&path, json!({"sessionId":id}), "one", pid, 100).unwrap();
        }
        let listed = list_in_path(&path, "one", pid, 101, |_| true).unwrap();
        assert_eq!(listed.len(), 2);
        assert!(!path.with_file_name("closed.json").exists());
    }

    #[test]
    fn corrupt_registry_is_not_an_empty_registry() {
        let (_, path) = temp_registry_path("broken");
        std::fs::create_dir_all(path.parent().unwrap()).unwrap();
        std::fs::write(&path, "{broken").unwrap();
        assert!(put_in_path(&path, json!({"sessionId":"s"}), "main", 1, 100).is_err());
        assert_eq!(std::fs::read_to_string(path).unwrap(), "{broken");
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
        assert_eq!(load_locked(&path).unwrap().1.awake_until, now + 60_000);
        awake_in_path(&path, -42).unwrap();
        assert_eq!(load_locked(&path).unwrap().1.awake_until, 0);

        // Remove window cleans only that window's entries.
        remove_window_in_path(&path, "win-2", pid).unwrap();
        let after_win = list_in_path(&path, "main", pid, now + 7000, |_| true).unwrap();
        assert_eq!(after_win.len(), 1);
        assert_eq!(after_win[0]["sessionId"], "s-main");

        // Remove single session is idempotent.
        remove_in_path(&path, "s-main", "main", pid).unwrap();
        remove_in_path(&path, "s-main", "main", pid).unwrap();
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
        assert!(remove_in_path(&path, "", "main", pid).is_err());

        put_in_path(&path, json!({"sessionId": "old-one"}), "main", pid, now).unwrap();
        let later = now + PRUNE_DEAD_TTL_MS + 1;
        let listed = list_in_path(&path, "main", pid, later, |_| true).unwrap();
        assert!(listed.is_empty(), "stale entries past TTL must be pruned");

        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn roster_writes_index_and_per_session_json() {
        let (dir, path) = temp_registry_path("roster");
        let pid = std::process::id();
        let now = 1_700_000_000_000_i64;

        put_in_path(
            &path,
            json!({
                "sessionId": "s-alpha",
                "name": "Alpha Chat",
                "status": "idle",
                "mode": "agent",
                "model": "gpt-test",
                "task": "first task",
                "cwd": "/tmp/alpha",
                "startedAt": now,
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
                "sessionId": "s-beta",
                "name": "Beta Chat",
                "status": "running",
                "mode": "agent",
                "model": "gpt-test",
                "task": "second task",
                "cwd": "/tmp/beta",
                "startedAt": now + 10,
                "activeAt": now + 10
            }),
            "main",
            pid,
            now + 10,
        )
        .unwrap();

        let sessions = path.parent().unwrap();
        let index = std::fs::read_to_string(sessions.join("INDEX.md")).unwrap();
        assert!(index.contains("## alpha — /tmp/alpha"), "{index}");
        assert!(index.contains("## beta — /tmp/beta"), "{index}");
        assert!(index.contains("Alpha Chat"), "{index}");
        assert!(index.contains("Beta Chat"), "{index}");
        assert!(index.contains("最近的要求「first task」"), "{index}");

        let alpha: Value =
            serde_json::from_slice(&std::fs::read(sessions.join("s-alpha.json")).unwrap()).unwrap();
        assert_eq!(alpha["sessionId"], "s-alpha");
        assert_eq!(alpha["name"], "Alpha Chat");
        assert_eq!(alpha["cwd"], "/tmp/alpha");
        assert_eq!(alpha["pid"], pid);

        remove_in_path(&path, "s-alpha", "main", pid).unwrap();
        let index = std::fs::read_to_string(sessions.join("INDEX.md")).unwrap();
        assert!(!index.contains("Alpha Chat"), "{index}");
        assert!(index.contains("Beta Chat"), "{index}");

        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn summary_has_the_three_fixed_sections() {
        let text = render_summary(&json!({
            "sessionId": "s1",
            "name": "Ship it",
            "mode": "agent",
            "model": "gpt-test",
            "status": "idle",
            "cwd": "/work/proj",
            "did": ["read the schema", "wrote the migration"],
            "files": [{"path": "db/001.sql", "note": "new table"}]
        }));
        assert!(text.starts_with("# Ship it\n"), "{text}");
        assert!(text.contains("## 停在哪"), "{text}");
        assert!(text.contains("## 做过的事"), "{text}");
        assert!(text.contains("## 改过的文件"), "{text}");
        // 停在哪 defaults to the last "did" item when no explicit where
        assert!(text.contains("- wrote the migration"), "{text}");
        assert!(text.contains("- db/001.sql — new table"), "{text}");
    }

    #[test]
    fn summary_writes_未记录_when_empty_not_fabricated() {
        let text = render_summary(&json!({"sessionId": "s2"}));
        assert_eq!(text.matches("未记录").count(), 3, "{text}");
        // Every section must fall back to 未记录, never to an invented bullet.
        for section in ["## 停在哪", "## 做过的事", "## 改过的文件"] {
            let after = text.split(section).nth(1).unwrap_or("");
            let first_bullet = after.lines().find(|l| l.trim_start().starts_with("- "));
            assert_eq!(first_bullet.map(str::trim), Some("- 未记录"), "{section}: {text}");
        }
    }

    #[test]
    fn summary_writes_under_project_sessions_dir() {
        let dir = std::env::temp_dir().join(format!("ol-summary-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        let path = write_project_summary_in(
            &dir,
            &json!({
                "sessionId": "sess-9",
                "name": "Demo",
                "cwd": "/repo/demo",
                "did": ["built it"],
                "files": ["src/main.rs"]
            }),
        )
        .unwrap();
        assert!(path.contains("/projects/"), "{path}");
        assert!(path.ends_with("/sessions/sess-9.md"), "{path}");
        let text = std::fs::read_to_string(&path).unwrap();
        assert!(text.contains("## 停在哪"), "{text}");
        assert!(text.contains("- built it"), "{text}");
        assert!(text.contains("- src/main.rs"), "{text}");
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn closed_sessions_accumulate_and_feed_mirror() {
        let (dir, path) = temp_registry_path("closed");
        let pid = std::process::id();
        let now = 1_700_000_000_000_i64;
        put_in_path(&path, json!({"sessionId":"c1","name":"One","cwd":"/tmp/x","activeAt":now}), "main", pid, now).unwrap();
        put_in_path(&path, json!({"sessionId":"c2","name":"Two","cwd":"/tmp/x","activeAt":now+1}), "main", pid, now+1).unwrap();
        remove_in_path(&path, "c1", "main", pid).unwrap();

        let sessions = path.parent().unwrap();
        let closed: Value =
            serde_json::from_slice(&std::fs::read(sessions.join("closed.json")).unwrap()).unwrap();
        assert!(closed.as_array().unwrap().iter().any(|v| v["id"] == "c1"), "{closed}");

        let mirror_dir = dir.join("chat-mirror").join("tauri___localhost");
        let mirror_closed = crate::chat_mirror::read_mirror_from(&mirror_dir, "closed").unwrap();
        assert!(
            mirror_closed["closedSessions"].as_array().unwrap().iter().any(|v| v["id"] == "c1"),
            "{mirror_closed}"
        );
        // open mirror must no longer contain the closed session
        let mirror_open = crate::chat_mirror::read_mirror_from(&mirror_dir, "open").unwrap();
        assert!(!mirror_open["sessions"].as_array().unwrap().iter().any(|v| v["id"] == "c1"));
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn project_slug_is_deterministic_and_safe() {
        let a = project_slug("/Users/me/My Project");
        let b = project_slug("/Users/me/My Project");
        assert_eq!(a, b);
        assert!(a.chars().all(|c| c.is_ascii_alphanumeric() || c == '-' || c == '_' || c == '.'));
        assert!(a.ends_with(|c: char| c.is_ascii_hexdigit()) || a.contains('-'));
        assert_ne!(project_slug("/a"), project_slug("/b"));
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
            !s.contains(".other-app"),
            "registry must stay inside ~/.openlumind, got {s}"
        );
    }

    #[test]
    fn index_links_point_to_project_md_and_fallback_without_cwd() {
        let (dir, path) = temp_registry_path("index-links");
        let pid = std::process::id();
        let now = 1_700_000_000_000_i64;

        put_in_path(
            &path,
            json!({
                "sessionId": "s-with-cwd",
                "name": "Project Session",
                "status": "idle",
                "mode": "agent",
                "cwd": "/work/demo-app",
                "activeAt": now + 10
            }),
            "main",
            pid,
            now + 10,
        )
        .unwrap();

        put_in_path(
            &path,
            json!({
                "sessionId": "s-no-cwd",
                "name": "Scratch Session",
                "status": "running",
                "mode": "chat",
                "activeAt": now
            }),
            "main",
            pid,
            now,
        )
        .unwrap();

        let sessions = path.parent().unwrap();
        let index = std::fs::read_to_string(sessions.join("INDEX.md")).unwrap();
        let slug = project_slug("/work/demo-app");
        let expected_md = format!("(<../projects/{slug}/sessions/s-with-cwd.md>)");
        assert!(
            index.contains(&expected_md),
            "INDEX.md must link project session to {expected_md}, got:\n{index}"
        );
        assert!(
            !index.contains("(<s-with-cwd.json>)"),
            "project session must not link to <id>.json:\n{index}"
        );
        assert!(
            index.contains("(<s-no-cwd.json>)"),
            "session without cwd must gracefully fall back to <id>.json:\n{index}"
        );

        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn project_slug_readable_bounded_and_traversal_safe() {
        let slug = project_slug("/Users/me/My Project");
        assert!(
            slug.starts_with("My-Project-"),
            "expected readable tail prefix 'My-Project-<hash8>', got {slug}"
        );
        assert_eq!(slug.len(), "My-Project-".len() + 8, "expected 8-hex hash suffix in {slug}");
        assert_eq!(slug, project_slug("/Users/me/My Project/"));

        let win_slug = project_slug(r"C:\Users\me\My Project\");
        assert_eq!(win_slug, project_slug(r"C:\Users\me\My Project"));
        assert!(win_slug.starts_with("My-Project-"), "{win_slug}");

        let cjk_mix = project_slug("/Users/me/中文项目/测试:v1!");
        assert!(
            cjk_mix.chars().all(|c| c.is_ascii_alphanumeric() || c == '-' || c == '_'),
            "slug must be cross-platform ASCII safe: {cjk_mix}"
        );
        assert!(cjk_mix.starts_with("v1-"), "expected sanitized tail 'v1-', got {cjk_mix}");

        let pure_cjk = project_slug("/中文/项目");
        assert!(pure_cjk.starts_with("project-"), "expected fallback prefix, got {pure_cjk}");
        assert_ne!(pure_cjk, project_slug("/其它/项目"));

        for traversal in ["..", "/..", "/a/../b", "/.hidden", "../../etc/passwd", ""] {
            let s = project_slug(traversal);
            assert!(!s.is_empty() && s.len() <= 128, "bad len for {traversal:?}: {s}");
            assert!(!s.starts_with('.'), "leading dot for {traversal:?}: {s}");
            assert!(!s.contains(".."), "dotdot for {traversal:?}: {s}");
            assert!(
                s.bytes().all(|b| b.is_ascii_alphanumeric() || matches!(b, b'-' | b'_')),
                "unsafe chars for {traversal:?}: {s}"
            );
        }

        let very_long = format!("{}/{}", "/deep".repeat(40), "segment-name-".repeat(12));
        let long_slug = project_slug(&very_long);
        assert!(
            long_slug.len() <= 80,
            "slug length must be bounded for long paths, got {} ({long_slug})",
            long_slug.len()
        );
        assert!(long_slug.starts_with("segment-name-"), "{long_slug}");
    }

    #[test]
    fn session_json_contains_aligned_metadata_and_compat_window() {
        let (dir, path) = temp_registry_path("json-fields");
        let pid = std::process::id();
        let now = 1_700_000_000_000_i64;

        put_in_path(
            &path,
            json!({
                "sessionId": "s-meta",
                "name": "Meta Session",
                "cwd": "/tmp/proj-json",
                "activeAt": now
            }),
            "win-alpha",
            pid,
            now,
        )
        .unwrap();

        let sessions = path.parent().unwrap();
        let meta: Value =
            serde_json::from_slice(&std::fs::read(sessions.join("s-meta.json")).unwrap()).unwrap();
        assert_eq!(meta["version"], 1, "{meta}");
        assert!(
            meta["kind"].as_str().map(|s| !s.is_empty()).unwrap_or(false),
            "kind must be populated: {meta}"
        );
        assert!(
            meta["entrypoint"].as_str().map(|s| !s.is_empty()).unwrap_or(false),
            "entrypoint must be populated: {meta}"
        );
        assert!(
            meta["instance"].as_str().map(|s| !s.is_empty()).unwrap_or(false),
            "instance must be populated: {meta}"
        );
        let slug = project_slug("/tmp/proj-json");
        let mem_file = meta["memoryFile"].as_str().unwrap_or("");
        assert!(
            mem_file.ends_with(&format!("/projects/{slug}/sessions/s-meta.md"))
                || mem_file.ends_with(&format!("\\projects\\{slug}\\sessions\\s-meta.md")),
            "memoryFile must point to project session .md, got {mem_file}"
        );
        assert_eq!(meta["window"], "win-alpha", "{meta}");
        assert_eq!(meta["windowLabel"], "win-alpha", "{meta}");

        // Caller-supplied overrides must be preserved rather than clobbered.
        put_in_path(
            &path,
            json!({
                "sessionId": "s-custom",
                "cwd": "/tmp/proj-json",
                "kind": "subagent",
                "entrypoint": "cli",
                "instance": "inst-99"
            }),
            "win-beta",
            pid,
            now + 1,
        )
        .unwrap();
        let custom: Value =
            serde_json::from_slice(&std::fs::read(sessions.join("s-custom.json")).unwrap()).unwrap();
        assert_eq!(custom["kind"], "subagent");
        assert_eq!(custom["entrypoint"], "cli");
        assert_eq!(custom["instance"], "inst-99");
        assert_eq!(custom["window"], "win-beta");
        assert_eq!(custom["windowLabel"], "win-beta");

        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn index_localizes_mode_status_truncates_task_at_240_and_sorts_desc() {
        let (dir, path) = temp_registry_path("index-format");
        let pid = std::process::id();
        let now = 1_700_000_000_000_i64;
        let task_exact_240 = "a".repeat(240);
        let task_over_240 = "b".repeat(241);

        put_in_path(
            &path,
            json!({
                "sessionId": "s-alpha-old",
                "name": "Alpha Old",
                "mode": "agent",
                "status": "idle",
                "task": task_exact_240,
                "cwd": "/tmp/alpha",
                "startedAt": now,
                "activeAt": now + 10
            }),
            "main",
            pid,
            now + 10,
        )
        .unwrap();

        put_in_path(
            &path,
            json!({
                "sessionId": "s-alpha-new",
                "name": "Alpha New",
                "mode": "chat",
                "status": "running",
                "task": task_over_240,
                "cwd": "/tmp/alpha",
                "startedAt": now,
                "activeAt": now + 20
            }),
            "main",
            pid,
            now + 20,
        )
        .unwrap();

        put_in_path(
            &path,
            json!({
                "sessionId": "s-zeta-newest",
                "name": "Zeta Newest",
                "mode": "unknown-mode-x",
                "status": "unknown-status-y",
                "task": "latest project task",
                "cwd": "/tmp/zeta",
                "startedAt": now,
                "activeAt": now + 100
            }),
            "main",
            pid,
            now + 100,
        )
        .unwrap();

        let sessions = path.parent().unwrap();
        let index = std::fs::read_to_string(sessions.join("INDEX.md")).unwrap();

        // Localization + unknown fallback
        assert!(index.contains(" · 智能体 · 空闲 · "), "{index}");
        assert!(index.contains(" · 对话 · 运行中 · "), "{index}");
        assert!(index.contains(" · unknown-mode-x · unknown-status-y · "), "{index}");

        // 240-char task truncation boundary
        assert!(
            index.contains(&format!("最近的要求「{}」", "a".repeat(240))),
            "240-char task must not be truncated:\n{index}"
        );
        assert!(
            index.contains(&format!("最近的要求「{}…」", "b".repeat(239))),
            "241-char task must truncate to 239 + ellipsis:\n{index}"
        );

        // Project group descending: /tmp/zeta (now+100) before /tmp/alpha (now+20)
        let pos_zeta = index.find("## zeta — /tmp/zeta").expect("zeta header");
        let pos_alpha = index.find("## alpha — /tmp/alpha").expect("alpha header");
        assert!(
            pos_zeta < pos_alpha,
            "newer project group zeta must appear before older alpha:\n{index}"
        );

        // Within /tmp/alpha, newer session before older session
        let pos_alpha_new = index.find("Alpha New").expect("Alpha New");
        let pos_alpha_old = index.find("Alpha Old").expect("Alpha Old");
        assert!(
            pos_alpha_new < pos_alpha_old,
            "newer session must appear before older session:\n{index}"
        );

        let _ = std::fs::remove_dir_all(&dir);
    }
}
