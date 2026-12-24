use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use sqlx::sqlite::{SqliteConnectOptions, SqliteJournalMode, SqlitePoolOptions, SqliteSynchronous};
use sqlx::{Row, Sqlite, SqlitePool, Transaction};
use std::collections::{HashMap, HashSet};
use std::sync::LazyLock;
use std::time::{Duration, Instant, SystemTime, UNIX_EPOCH};
use tauri::{AppHandle, Manager};
use tokio::sync::Mutex;

// Chat history is local-first. The snapshot is only compact prompt/session state;
// exact transcript records are append-only, per-session events grouped into small
// segments. This keeps a long chat from rewriting its entire lifetime on every turn.
mod recovery;

static POOL: LazyLock<Mutex<Option<SqlitePool>>> = LazyLock::new(|| Mutex::new(None));
static SNAPSHOT_SAVE_MUTEX: LazyLock<Mutex<()>> = LazyLock::new(|| Mutex::new(()));
const SNAPSHOT_SCOPE: &str = "main";
const HISTORY_REVISIONS: i64 = 3;
const ARCHIVE_ERRORS_FILE: &str = "archive-errors.jsonl";
const ARCHIVE_ERRORS_MAX_BYTES: u64 = 512 * 1024;
const WAL_JOURNAL_SIZE_LIMIT: &str = "16777216";
const WAL_AUTOCHECKPOINT_PAGES: &str = "1000";
const MAX_EVENTS_PER_SEGMENT: i64 = 256;
const MAX_SEGMENT_BYTES: i64 = 4 * 1024 * 1024;
// These are storage and rendering boundaries, not prompt-routing rules. They keep
// a single model response from becoming one giant SQLite cell or one giant DOM node.
const INLINE_EVENT_CONTENT_BYTES: usize = 192 * 1024;
const EVENT_CONTENT_CHUNK_BYTES: usize = 256 * 1024;
const EVENT_CONTENT_PREVIEW_BYTES: usize = 48 * 1024;
const TRANSCRIPT_WINDOW_MAX_EVENTS: i64 = 128;
const TRANSCRIPT_CONTENT_SLICE_MAX_BYTES: usize = 256 * 1024;
// 一整轮含工具卡的 DOM 比单条消息大；沿用 segment 的 4 MiB 边界，拒绝而非截断 HTML。
const RENDERED_PAYLOAD_MAX_BYTES: usize = MAX_SEGMENT_BYTES as usize;
// 前端 sessions search 的默认口径就是「最近 300 个会话，删掉的不算」。
const SEARCH_MAX_SESSIONS: i64 = 300;
const SEARCH_DEFAULT_LIMIT: i64 = 20;
const SEARCH_MAX_LIMIT: usize = 200;
const SEARCH_SNIPPET_CHARS: usize = 180;

#[derive(Debug, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ConversationRenderedRun {
    pub first_sequence: i64,
    pub last_sequence: i64,
    pub html: String,
    pub probe: String,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ConversationSnapshot {
    pub revision: i64,
    pub snapshot: Value,
    pub recovered_from_backup: bool,
    /// 这份快照是什么时候写下的（unix 毫秒）。
    ///
    /// 表里一直有 `updated_at`，只是从没返回给前端。而前端恢复时是「SQLite → session.json
    /// → localStorage 依次尝试，谁先有内容用谁」，**不比新旧**。退出路径里只有
    /// `onCloseRequested` 会 await 快照写完；`beforeunload` / `pagehide`（Tauri 直接
    /// destroy webview、强杀、更新重启走的就是这几条）跑不了异步，只来得及同步写
    /// localStorage。于是「旧快照 + 新镜像」时旧的赢，用户看到的就是「没关的会话不见了」。
    /// 把时间戳带出去，前端才有判据去比。
    pub updated_at: i64,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ConversationSnapshotSave {
    pub revision: i64,
    pub unchanged: bool,
    pub bytes: usize,
    pub deferred: bool,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ConversationTranscriptAppend {
    pub session_id: String,
    pub sequence: i64,
    pub segment: i64,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ConversationTranscriptEventInput {
    pub message: Value,
    pub sequence: i64,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ConversationTranscriptAppendBatch {
    pub session_id: String,
    pub appended: usize,
    pub last_sequence: i64,
    pub segment: i64,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ConversationSessionFork {
    pub source_id: String,
    pub session_id: String,
    pub copied_events: i64,
    pub copied_rendered: i64,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ConversationTranscriptLoad {
    pub session_id: String,
    pub length: i64,
    pub messages: Vec<Value>,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ConversationTranscriptWindow {
    pub session_id: String,
    pub start: i64,
    pub end: i64,
    pub total: i64,
    pub messages: Vec<Value>,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ConversationTranscriptContentSlice {
    pub session_id: String,
    pub sequence: i64,
    pub offset: i64,
    pub next_offset: i64,
    pub total_bytes: i64,
    pub complete: bool,
    pub content: String,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ConversationTranscriptTruncate {
    pub session_id: String,
    pub length: i64,
    pub removed: u64,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ConversationSessionDelete {
    pub session_id: String,
    pub deleted: bool,
}

#[derive(Debug, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct ConversationSearchHit {
    pub session_id: String,
    pub name: String,
    pub project: String,
    pub updated_at: i64,
    pub closed: bool,
    pub role: String,
    pub snippet: String,
    pub index: i64,
}

#[derive(Debug, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct ConversationSearchResult {
    pub hits: Vec<ConversationSearchHit>,
    pub searched: usize,
    pub unreadable: usize,
    pub missing: usize,
}

/// 清单里的一步。`version` 是乐观锁：模型拿旧版本写入会被拒绝；`userOverride`
/// 一旦为真，后续模型写入一律不生效，只有用户自己的写入能改。
#[derive(Debug, Clone, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct ChecklistStep {
    pub session_id: String,
    pub step_id: String,
    pub status: String,
    pub version: i64,
    pub user_override: bool,
    pub last_operation_id: Option<String>,
    pub operation_state: String,
    /// 恢复时必须先核对的操作：已派发但结果未知。禁止直接重放。
    pub needs_verification: bool,
    /// 恢复后可以直接放回待办（未派发或结果已确认）。
    pub safe_to_retry: bool,
    pub updated_at: i64,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ChecklistWrite {
    pub applied: bool,
    /// `user_override` / `stale_version` / `missing_step` / `operation_mismatch`。
    pub reason: Option<String>,
    pub step: ChecklistStep,
}

fn validate_checklist_step_id(step_id: &str) -> Result<&str, String> {
    let id = step_id.trim();
    if id.is_empty() || id.len() > 200 || id.chars().any(|ch| ch.is_control()) {
        return Err("checklist step id is invalid".to_string());
    }
    Ok(id)
}

fn validate_checklist_status(status: &str) -> Result<String, String> {
    let status = status.trim().to_ascii_lowercase();
    if status.is_empty()
        || status.len() > 40
        || !status
            .chars()
            .all(|ch| ch.is_ascii_alphanumeric() || matches!(ch, '_' | '-' | '.'))
    {
        return Err("checklist status is invalid".to_string());
    }
    Ok(status)
}

fn validate_operation_state(state: &str) -> Result<String, String> {
    let state = state.trim().to_ascii_lowercase();
    match state.as_str() {
        "none" | "dispatched" | "confirmed" | "failed" | "unknown" => Ok(state),
        _ => Err("checklist operation state is invalid".to_string()),
    }
}

fn checklist_step_from_row(row: &sqlx::sqlite::SqliteRow) -> ChecklistStep {
    let status: String = row.get("status");
    let operation_state: String = row.get("operation_state");
    let normalized = status.to_ascii_lowercase();
    let active = matches!(normalized.as_str(), "active" | "in_progress" | "running" | "pending");
    // `dispatched` = 还没收到回执；`unknown` = 收到了回执但结果仍无法确认。两者都不能
    // 当成可安全重放的待办，必须先核对再决定。
    let needs_verification = active && matches!(operation_state.as_str(), "dispatched" | "unknown");
    let terminal = matches!(
        normalized.as_str(),
        "done" | "completed" | "cancelled" | "canceled" | "failed"
    );
    ChecklistStep {
        session_id: row.get("session_id"),
        step_id: row.get("step_id"),
        status,
        version: row.get("version"),
        user_override: row.get::<i64, _>("user_override") != 0,
        last_operation_id: row.get("last_operation_id"),
        operation_state,
        needs_verification,
        safe_to_retry: !needs_verification && !terminal,
        updated_at: row.get("updated_at"),
    }
}

async fn checklist_read(pool: &SqlitePool, id: &str) -> Result<Vec<ChecklistStep>, String> {
    let rows = sqlx::query(
        "SELECT session_id, step_id, status, version, user_override, last_operation_id, operation_state, updated_at FROM conversation_checklist_steps WHERE session_id = ? ORDER BY updated_at ASC, step_id ASC",
    )
    .bind(id)
    .fetch_all(pool)
    .await
    .map_err(|error| format!("conversation checklist load failed: {error}"))?;
    Ok(rows.iter().map(checklist_step_from_row).collect())
}

async fn checklist_fetch(pool: &SqlitePool, id: &str, step_id: &str) -> Result<Option<ChecklistStep>, String> {
    let row = sqlx::query(
        "SELECT session_id, step_id, status, version, user_override, last_operation_id, operation_state, updated_at FROM conversation_checklist_steps WHERE session_id = ? AND step_id = ?",
    )
    .bind(id)
    .bind(step_id)
    .fetch_optional(pool)
    .await
    .map_err(|error| format!("conversation checklist load failed: {error}"))?;
    Ok(row.as_ref().map(checklist_step_from_row))
}

#[allow(clippy::too_many_arguments)]
async fn checklist_write(
    pool: &SqlitePool,
    id: &str,
    step_id: &str,
    status: String,
    base_version: i64,
    user_override: bool,
    last_operation_id: Option<String>,
    operation_state: Option<String>,
) -> Result<ChecklistWrite, String> {
    let now = now_millis();
    if let Some(current) = checklist_fetch(pool, id, step_id).await? {
        // 用户的手动勾选优先于模型：模型拿任何版本都不能覆盖 userOverride 行。
        if current.user_override && !user_override {
            return Ok(ChecklistWrite {
                applied: false,
                reason: Some("user_override".to_string()),
                step: current,
            });
        }
        // 模型拿旧版本写入：拒绝并返回当前行，调用方可以刷新后重试。用户自己的写入
        // 是权威操作，不因为界面上的版本号暂时落后就被挡住。
        if !user_override && base_version < current.version {
            return Ok(ChecklistWrite {
                applied: false,
                reason: Some("stale_version".to_string()),
                step: current,
            });
        }
        let version = current.version + 1;
        let operation_changed = last_operation_id
            .as_deref()
            .map(|operation| Some(operation) != current.last_operation_id.as_deref())
            .unwrap_or(false);
        let state = match operation_state {
            Some(state) => state,
            // 用户亲手标记完成时，把状态视为已确认；模型写入仍保留 dispatched，
            // 恢复时必须先核对，不能盲重放。
            None if user_override => "confirmed".to_string(),
            None if operation_changed => "dispatched".to_string(),
            None => current.operation_state.clone(),
        };
        let last_operation = if operation_changed {
            last_operation_id
        } else {
            current.last_operation_id.clone()
        };
        sqlx::query(
            "UPDATE conversation_checklist_steps SET status = ?, version = ?, user_override = ?, last_operation_id = ?, operation_state = ?, updated_at = ? WHERE session_id = ? AND step_id = ?",
        )
        .bind(&status)
        .bind(version)
        .bind(if user_override || current.user_override { 1 } else { 0 })
        .bind(&last_operation)
        .bind(&state)
        .bind(now)
        .bind(id)
        .bind(step_id)
        .execute(pool)
        .await
        .map_err(|error| format!("conversation checklist write failed: {error}"))?;
        let step = checklist_fetch(pool, id, step_id)
            .await?
            .ok_or_else(|| "conversation checklist step disappeared".to_string())?;
        return Ok(ChecklistWrite { applied: true, reason: None, step });
    }
    if base_version > 0 {
        // 调用方以为这一步已存在（通常是被别的窗口删了）；不要用旧快照把它复活。
        return Err("conversation checklist step does not exist".to_string());
    }
    let operation_changed = last_operation_id.is_some();
    let state = operation_state.unwrap_or_else(|| {
        if user_override {
            "confirmed".to_string()
        } else if operation_changed {
            "dispatched".to_string()
        } else {
            "none".to_string()
        }
    });
    sqlx::query(
        "INSERT INTO conversation_checklist_steps (session_id, step_id, status, version, user_override, last_operation_id, operation_state, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)",
    )
    .bind(id)
    .bind(step_id)
    .bind(&status)
    .bind(1_i64)
    .bind(if user_override { 1 } else { 0 })
    .bind(&last_operation_id)
    .bind(&state)
    .bind(now)
    .execute(pool)
    .await
    .map_err(|error| format!("conversation checklist write failed: {error}"))?;
    let step = checklist_fetch(pool, id, step_id)
        .await?
        .ok_or_else(|| "conversation checklist step disappeared".to_string())?;
    Ok(ChecklistWrite { applied: true, reason: None, step })
}

async fn checklist_confirm(
    pool: &SqlitePool,
    id: &str,
    step_id: &str,
    operation_id: &str,
    outcome: &str,
    status: Option<String>,
) -> Result<ChecklistWrite, String> {
    let Some(current) = checklist_fetch(pool, id, step_id).await? else {
        return Err("conversation checklist step does not exist".to_string());
    };
    if current.last_operation_id.as_deref() != Some(operation_id) {
        return Ok(ChecklistWrite {
            applied: false,
            reason: Some("operation_mismatch".to_string()),
            step: current,
        });
    }
    let version = current.version + 1;
    let status = status.unwrap_or(current.status.clone());
    sqlx::query(
        "UPDATE conversation_checklist_steps SET status = ?, version = ?, operation_state = ?, updated_at = ? WHERE session_id = ? AND step_id = ?",
    )
    .bind(&status)
    .bind(version)
    .bind(outcome)
    .bind(now_millis())
    .bind(id)
    .bind(step_id)
    .execute(pool)
    .await
    .map_err(|error| format!("conversation checklist confirm failed: {error}"))?;
    let step = checklist_fetch(pool, id, step_id)
        .await?
        .ok_or_else(|| "conversation checklist step disappeared".to_string())?;
    Ok(ChecklistWrite { applied: true, reason: None, step })
}

/// 读取会话清单。已经派发但结果未知的步骤带 `needsVerification`，重开后调用方
/// 必须先核对文件/进程/命令状态，不能直接重放。
#[tauri::command]
pub async fn conversation_checklist_read(
    app: AppHandle,
    session_id: String,
) -> Result<Vec<ChecklistStep>, String> {
    let pool = pool(&app).await?;
    checklist_read(&pool, validate_session_id(&session_id)?).await
}

/// 写入一步的状态。`version` 是调用方看到的版本（新步骤传 0）；用户写入传
/// `user_override: true`，此后模型写入一律返回 `applied: false, reason: user_override`。
#[tauri::command]
#[allow(clippy::too_many_arguments)]
pub async fn conversation_checklist_write(
    app: AppHandle,
    session_id: String,
    step_id: String,
    status: String,
    version: Option<i64>,
    user_override: Option<bool>,
    last_operation_id: Option<String>,
    operation_state: Option<String>,
) -> Result<ChecklistWrite, String> {
    let pool = pool(&app).await?;
    let id = validate_session_id(&session_id)?;
    let step_id = validate_checklist_step_id(&step_id)?;
    let status = validate_checklist_status(&status)?;
    let operation_state = operation_state.map(|state| validate_operation_state(&state)).transpose()?;
    let last_operation_id = last_operation_id
        .map(|operation| {
            let operation = operation.trim();
            if operation.is_empty() || operation.len() > 200 {
                return Err("checklist operation id is invalid".to_string());
            }
            Ok(operation.to_string())
        })
        .transpose()?;
    checklist_write(
        &pool,
        id,
        step_id,
        status,
        version.unwrap_or(0).max(0),
        user_override.unwrap_or(false),
        last_operation_id,
        operation_state,
    )
    .await
}

/// 核对一次已派发的操作的真实结果：只有 operationId 对得上才落盘，避免迟到的
/// 旧回执改掉当前步骤。`outcome` 只接受 confirmed / failed / unknown。
#[tauri::command]
pub async fn conversation_checklist_confirm(
    app: AppHandle,
    session_id: String,
    step_id: String,
    operation_id: String,
    outcome: String,
    status: Option<String>,
) -> Result<ChecklistWrite, String> {
    let pool = pool(&app).await?;
    let id = validate_session_id(&session_id)?;
    let step_id = validate_checklist_step_id(&step_id)?;
    let operation_id = operation_id.trim();
    if operation_id.is_empty() || operation_id.len() > 200 {
        return Err("checklist operation id is invalid".to_string());
    }
    let outcome = validate_operation_state(&outcome)?;
    if outcome == "none" || outcome == "dispatched" {
        return Err("checklist confirm outcome must be confirmed, failed or unknown".to_string());
    }
    let status = status.map(|status| validate_checklist_status(&status)).transpose()?;
    checklist_confirm(&pool, id, step_id, operation_id, &outcome, status).await
}

pub(crate) fn now_millis() -> i64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .unwrap_or_default()
        .as_millis()
        .min(i64::MAX as u128) as i64
}

// FNV-1a is a compact corruption check, not a security primitive.
fn checksum(payload: &str) -> String {
    let mut hash = 0xcbf29ce484222325_u64;
    for byte in payload.bytes() {
        hash ^= u64::from(byte);
        hash = hash.wrapping_mul(0x100000001b3);
    }
    format!("{hash:016x}")
}

fn checked_i64(value: usize) -> i64 {
    i64::try_from(value).unwrap_or(i64::MAX)
}

fn utf8_boundary_before(value: &str, offset: usize) -> usize {
    let mut index = offset.min(value.len());
    while index > 0 && !value.is_char_boundary(index) {
        index -= 1;
    }
    index
}

fn utf8_boundary_after(value: &str, offset: usize) -> usize {
    let mut index = offset.min(value.len());
    while index < value.len() && !value.is_char_boundary(index) {
        index += 1;
    }
    index
}

fn utf8_chunks(value: &str, chunk_bytes: usize) -> Vec<String> {
    if value.is_empty() {
        return Vec::new();
    }
    let mut chunks = Vec::new();
    let mut start = 0;
    while start < value.len() {
        let end = utf8_boundary_before(value, start.saturating_add(chunk_bytes));
        let end = if end <= start {
            utf8_boundary_after(value, start.saturating_add(1))
        } else {
            end
        };
        chunks.push(value[start..end].to_string());
        start = end;
    }
    chunks
}

fn content_preview(value: &str) -> String {
    if value.len() <= EVENT_CONTENT_PREVIEW_BYTES {
        return value.to_string();
    }
    let head_bytes = EVENT_CONTENT_PREVIEW_BYTES / 2;
    let tail_bytes = EVENT_CONTENT_PREVIEW_BYTES - head_bytes;
    let head_end = utf8_boundary_before(value, head_bytes);
    let tail_start = utf8_boundary_after(value, value.len().saturating_sub(tail_bytes));
    format!(
        "{}\n\n[... full local content is chunked; {} UTF-8 bytes total ...]\n\n{}",
        &value[..head_end],
        value.len(),
        &value[tail_start..]
    )
}

struct StoredEvent {
    payload: String,
    checksum: String,
    byte_len: i64,
    large_content: bool,
    content_len: i64,
    content_chunks: Vec<String>,
}

fn seal_field(plaintext: &str, table: &str) -> Result<String, String> {
    crate::local_crypto::seal(plaintext, table)
}

fn open_field(stored: &str, table: &str) -> String {
    crate::local_crypto::open(stored, table).unwrap_or_else(|_| stored.to_string())
}

/// H8/I1：显式解密。密文（lc1: 前缀）解不开必须报错，不许把密文当明文继续解析——
/// 那会让损坏/错钥的情况变成一串看不懂的 JSON 错误，且无法与「文件不存在」区分。
/// 非 lc1: 的旧明文在 local_crypto::open 内已原样放行（Ok），不进错误路径。
fn open_field_checked(stored: &str, table: &str) -> Result<String, String> {
    crate::local_crypto::open(stored, table)
}

fn stored_event(message: &Value) -> Result<StoredEvent, String> {
    let original = serde_json::to_string(message)
        .map_err(|error| format!("conversation event serialization failed: {error}"))?;
    let byte_len = checked_i64(original.len());
    let checksum = checksum(&original);
    let Some(content) = message.get("content").and_then(Value::as_str) else {
        return Ok(StoredEvent {
            payload: original,
            checksum,
            byte_len,
            large_content: false,
            content_len: 0,
            content_chunks: Vec::new(),
        });
    };
    if content.len() <= INLINE_EVENT_CONTENT_BYTES {
        return Ok(StoredEvent {
            payload: original,
            checksum,
            byte_len,
            large_content: false,
            content_len: 0,
            content_chunks: Vec::new(),
        });
    }
    let mut compact = message.clone();
    compact["content"] = Value::String(content_preview(content));
    let payload = serde_json::to_string(&compact)
        .map_err(|error| format!("conversation event preview serialization failed: {error}"))?;
    Ok(StoredEvent {
        payload,
        checksum,
        byte_len,
        large_content: true,
        content_len: checked_i64(content.len()),
        content_chunks: utf8_chunks(content, EVENT_CONTENT_CHUNK_BYTES),
    })
}

fn session_id(session: &Value) -> Result<String, String> {
    let id = session
        .get("id")
        .and_then(Value::as_str)
        .map(str::trim)
        .filter(|value| !value.is_empty() && value.len() <= 160)
        .ok_or_else(|| "conversation session is missing a valid id".to_string())?;
    Ok(id.to_string())
}

fn memory_mut(session: &mut Value) -> Result<&mut serde_json::Map<String, Value>, String> {
    let object = session
        .as_object_mut()
        .ok_or_else(|| "conversation session must be an object".to_string())?;
    let memory = object
        .entry("memory")
        .or_insert_with(|| Value::Object(serde_json::Map::new()));
    memory
        .as_object_mut()
        .ok_or_else(|| "conversation memory must be an object".to_string())
}

fn transcript(session: &Value) -> Vec<Value> {
    session
        .get("memory")
        .and_then(|memory| memory.get("transcript"))
        .and_then(Value::as_array)
        .cloned()
        .unwrap_or_default()
}

pub(crate) async fn open_pool_in_dir(dir: &std::path::Path) -> Result<SqlitePool, String> {
    std::fs::create_dir_all(dir)
        .map_err(|error| format!("cannot create conversation storage directory: {error}"))?;
    let database = dir.join("conversations.sqlite3");
    let opts = SqliteConnectOptions::new()
        .filename(&database)
        .create_if_missing(true)
        .journal_mode(SqliteJournalMode::Wal)
        .synchronous(SqliteSynchronous::Full)
        .foreign_keys(true)
        .pragma("journal_size_limit", WAL_JOURNAL_SIZE_LIMIT)
        .pragma("wal_autocheckpoint", WAL_AUTOCHECKPOINT_PAGES)
        .busy_timeout(Duration::from_secs(10));
    let pool = SqlitePoolOptions::new()
        .max_connections(1)
        .connect_with(opts)
        .await
        .map_err(|error| format!("conversation database open failed: {error}"))?;

    setup_schema(&pool).await?;
    // 日记升级失败仍允许打开聊天记录。日记命令会单独检查版本和摘要。
    if let Err(code) = crate::agent_runtime::migrate(&pool).await {
        eprintln!("agent journal migration failed: {code}");
    }
    // WAL 模式会在连接时新建 -wal/-shm；umask 022 下它们是 0644。
    // 数据根已经 0700，这里再把库文件本身收紧，备份/拷贝出去时也不带走可读历史。
    crate::data_permissions::secure_file(&database);
    crate::data_permissions::secure_file(&dir.join("conversations.sqlite3-wal"));
    crate::data_permissions::secure_file(&dir.join("conversations.sqlite3-shm"));
    if let Err(reason) = recovery::repair(&pool, dir).await {
        tracing::warn!(reason, "conversation mirror recovery skipped");
    }
    Ok(pool)
}

pub(crate) async fn pool(app: &AppHandle) -> Result<SqlitePool, String> {
    let mut guard = POOL.lock().await;
    if let Some(pool) = guard.as_ref() {
        return Ok(pool.clone());
    }
    let dir = app
        .path()
        .app_data_dir()
        .map_err(|error| format!("conversation storage directory unavailable: {error}"))?;
    let pool = open_pool_in_dir(&dir).await?;
    *guard = Some(pool.clone());
    Ok(pool)
}

pub(crate) async fn setup_schema(pool: &SqlitePool) -> Result<(), String> {
    for statement in [
        "CREATE TABLE IF NOT EXISTS conversation_state (scope TEXT PRIMARY KEY, revision INTEGER NOT NULL, payload TEXT NOT NULL, checksum TEXT NOT NULL, byte_len INTEGER NOT NULL, updated_at INTEGER NOT NULL)",
        "CREATE TABLE IF NOT EXISTS conversation_state_history (scope TEXT NOT NULL, revision INTEGER NOT NULL, payload TEXT NOT NULL, checksum TEXT NOT NULL, byte_len INTEGER NOT NULL, saved_at INTEGER NOT NULL, PRIMARY KEY (scope, revision))",
        "CREATE TABLE IF NOT EXISTS conversation_state_corrupt (scope TEXT NOT NULL, revision INTEGER NOT NULL, payload TEXT NOT NULL, checksum TEXT NOT NULL, quarantined_at INTEGER NOT NULL, PRIMARY KEY (scope, revision, checksum))",
        "CREATE TABLE IF NOT EXISTS conversation_sessions (session_id TEXT PRIMARY KEY, session_json TEXT NOT NULL, is_closed INTEGER NOT NULL DEFAULT 0, updated_at INTEGER NOT NULL)",
        "CREATE TABLE IF NOT EXISTS conversation_session_digests (session_id TEXT PRIMARY KEY, is_closed INTEGER NOT NULL DEFAULT 0, metadata_checksum TEXT NOT NULL DEFAULT '', FOREIGN KEY(session_id) REFERENCES conversation_sessions(session_id) ON DELETE CASCADE)",
        "CREATE TABLE IF NOT EXISTS conversation_deleted_sessions (session_id TEXT PRIMARY KEY, deleted_at INTEGER NOT NULL)",
        "CREATE TABLE IF NOT EXISTS conversation_transcript_segments (session_id TEXT NOT NULL, segment_no INTEGER NOT NULL, start_sequence INTEGER NOT NULL, end_sequence INTEGER NOT NULL, event_count INTEGER NOT NULL, byte_len INTEGER NOT NULL, sealed INTEGER NOT NULL DEFAULT 0, checksum TEXT NOT NULL DEFAULT '', created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL, PRIMARY KEY (session_id, segment_no), FOREIGN KEY(session_id) REFERENCES conversation_sessions(session_id) ON DELETE CASCADE)",
        "CREATE TABLE IF NOT EXISTS conversation_transcript_events (session_id TEXT NOT NULL, sequence INTEGER NOT NULL, segment_no INTEGER NOT NULL, payload TEXT NOT NULL, checksum TEXT NOT NULL, byte_len INTEGER NOT NULL, large_content INTEGER NOT NULL DEFAULT 0, content_len INTEGER NOT NULL DEFAULT 0, created_at INTEGER NOT NULL, PRIMARY KEY (session_id, sequence), FOREIGN KEY(session_id) REFERENCES conversation_sessions(session_id) ON DELETE CASCADE)",
        "CREATE TABLE IF NOT EXISTS conversation_transcript_content_chunks (session_id TEXT NOT NULL, sequence INTEGER NOT NULL, chunk_no INTEGER NOT NULL, content TEXT NOT NULL, checksum TEXT NOT NULL, byte_len INTEGER NOT NULL, PRIMARY KEY (session_id, sequence, chunk_no), FOREIGN KEY(session_id, sequence) REFERENCES conversation_transcript_events(session_id, sequence) ON DELETE CASCADE)",
        "CREATE INDEX IF NOT EXISTS conversation_transcript_events_segment_idx ON conversation_transcript_events(session_id, segment_no, sequence)",
        "CREATE TABLE IF NOT EXISTS conversation_rendered (session_id TEXT NOT NULL, first_sequence INTEGER NOT NULL CHECK(first_sequence >= 0), last_sequence INTEGER NOT NULL CHECK(last_sequence >= first_sequence), payload TEXT NOT NULL, checksum TEXT NOT NULL, byte_len INTEGER NOT NULL, updated_at INTEGER NOT NULL, PRIMARY KEY(session_id, first_sequence), FOREIGN KEY(session_id) REFERENCES conversation_sessions(session_id) ON DELETE CASCADE)",
        // 任务清单的持久化事实：用户勾选（user_override）优先于模型写入；已经派发但结果
        // 未知的操作（operation_state = dispatched）恢复时进入 needsVerification，而不是
        // 当成待办盲重放。不挂 conversation_sessions 外键：清单可能在首条转录落库前写入，
        // 删除会话时由 delete_session 显式清理。
        "CREATE TABLE IF NOT EXISTS conversation_checklist_steps (session_id TEXT NOT NULL, step_id TEXT NOT NULL, status TEXT NOT NULL, version INTEGER NOT NULL, user_override INTEGER NOT NULL DEFAULT 0, last_operation_id TEXT, operation_state TEXT NOT NULL DEFAULT 'none', updated_at INTEGER NOT NULL, PRIMARY KEY(session_id, step_id))",
        "CREATE INDEX IF NOT EXISTS conversation_checklist_steps_session_idx ON conversation_checklist_steps(session_id, updated_at)",
    ] {
        sqlx::query(statement)
            .execute(pool)
            .await
            .map_err(|error| format!("conversation database setup failed: {error}"))?;
    }
    ensure_event_column(pool, "large_content").await?;
    ensure_event_column(pool, "content_len").await?;
    Ok(())
}

async fn ensure_event_column(pool: &SqlitePool, name: &str) -> Result<(), String> {
    let columns = sqlx::query("PRAGMA table_info(conversation_transcript_events)")
        .fetch_all(pool)
        .await
        .map_err(|error| format!("conversation event schema inspection failed: {error}"))?;
    if columns
        .iter()
        .any(|row| row.get::<String, _>("name") == name)
    {
        return Ok(());
    }
    let statement = match name {
        "large_content" => "ALTER TABLE conversation_transcript_events ADD COLUMN large_content INTEGER NOT NULL DEFAULT 0",
        "content_len" => "ALTER TABLE conversation_transcript_events ADD COLUMN content_len INTEGER NOT NULL DEFAULT 0",
        _ => return Err("conversation event schema migration is unsupported".to_string()),
    };
    sqlx::query(statement)
        .execute(pool)
        .await
        .map_err(|error| format!("conversation event schema migration failed: {error}"))?;
    Ok(())
}

/// 整轮快照的区间两端都包含；一次事务替换相交旧区间，避免同一轮恢复两遍。
async fn rendered_put(
    pool: &SqlitePool,
    id: &str,
    run: ConversationRenderedRun,
) -> Result<(), String> {
    if id.is_empty() || id.len() > 160 || run.first_sequence < 0 || run.last_sequence < run.first_sequence {
        return Err("conversation rendered put arguments are invalid".to_string());
    }
    let payload = serde_json::to_string(&run)
        .map_err(|error| format!("conversation rendered serialization failed: {error}"))?;
    if payload.len() > RENDERED_PAYLOAD_MAX_BYTES {
        return Err("conversation rendered payload exceeds 4 MiB".to_string());
    }
    // 新表没有明文兼容包袱：密钥失败时必须报错，不能套用旧字段的明文兜底。
    let sealed = crate::local_crypto::seal(&payload, "rendered")?;
    let mut tx = pool.begin().await
        .map_err(|error| format!("conversation rendered transaction start failed: {error}"))?;
    sqlx::query("DELETE FROM conversation_rendered WHERE session_id = ? AND first_sequence <= ? AND last_sequence >= ?")
        .bind(id).bind(run.last_sequence).bind(run.first_sequence)
        .execute(&mut *tx).await
        .map_err(|error| format!("conversation rendered overlap cleanup failed: {error}"))?;
    sqlx::query("INSERT INTO conversation_rendered (session_id, first_sequence, last_sequence, payload, checksum, byte_len, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?)")
        .bind(id).bind(run.first_sequence).bind(run.last_sequence)
        .bind(sealed).bind(checksum(&payload)).bind(checked_i64(payload.len())).bind(now_millis())
        .execute(&mut *tx).await
        .map_err(|error| format!("conversation rendered write failed: {error}"))?;
    tx.commit().await
        .map_err(|error| format!("conversation rendered transaction commit failed: {error}"))
}

/// 窗口是 [from, to)，快照可能跨过窗口两端，不能只匹配首条序号在窗口内的轮次。
async fn rendered_load(
    pool: &SqlitePool,
    id: &str,
    from: i64,
    to: i64,
) -> Result<Vec<ConversationRenderedRun>, String> {
    if id.is_empty() || id.len() > 160 || from < 0 || to < from {
        return Err("conversation rendered load arguments are invalid".to_string());
    }
    if from == to {
        return Ok(Vec::new());
    }
    let rows = sqlx::query("SELECT first_sequence, last_sequence, payload, checksum, byte_len FROM conversation_rendered WHERE session_id = ? AND first_sequence < ? AND last_sequence >= ? ORDER BY first_sequence")
        .bind(id).bind(to).bind(from).fetch_all(pool).await
        .map_err(|error| format!("conversation rendered load failed: {error}"))?;
    rows.into_iter().map(|row| {
        let stored: String = row.get("payload");
        if !stored.starts_with("lc1:") {
            return Err("conversation rendered payload is not encrypted".to_string());
        }
        let plain = crate::local_crypto::open(&stored, "rendered")?;
        if checksum(&plain) != row.get::<String, _>("checksum")
            || checked_i64(plain.len()) != row.get::<i64, _>("byte_len") {
            return Err("conversation rendered integrity check failed".to_string());
        }
        let run: ConversationRenderedRun = serde_json::from_str(&plain)
            .map_err(|error| format!("conversation rendered decode failed: {error}"))?;
        if run.first_sequence != row.get::<i64, _>("first_sequence")
            || run.last_sequence != row.get::<i64, _>("last_sequence") {
            return Err("conversation rendered sequence integrity check failed".to_string());
        }
        Ok(run)
    }).collect()
}

#[tauri::command]
pub async fn conversation_rendered_put(
    app: AppHandle,
    session_id: String,
    first_sequence: i64,
    last_sequence: i64,
    html: String,
    probe: Option<String>,
) -> Result<(), String> {
    let pool = pool(&app).await?;
    rendered_put(&pool, session_id.trim(), ConversationRenderedRun {
        first_sequence, last_sequence, html, probe: probe.unwrap_or_default(),
    }).await
}

#[tauri::command]
pub async fn conversation_rendered_load(
    app: AppHandle,
    session_id: String,
    from_sequence: i64,
    to_sequence: i64,
) -> Result<Vec<ConversationRenderedRun>, String> {
    let pool = pool(&app).await?;
    rendered_load(&pool, session_id.trim(), from_sequence, to_sequence).await
}

/// 编辑/截断 transcript 后，跨过截断点的整轮 DOM 不能继续代表保留的历史。
async fn invalidate_rendered_tx(
    tx: &mut Transaction<'_, Sqlite>,
    id: &str,
    from: i64,
) -> Result<(), String> {
    sqlx::query("DELETE FROM conversation_rendered WHERE session_id = ? AND last_sequence >= ?")
        .bind(id).bind(from).execute(&mut **tx).await
        .map_err(|error| format!("conversation rendered invalidation failed: {error}"))?;
    Ok(())
}

fn decode_snapshot(payload: String, expected_checksum: String) -> Option<Value> {
    // H8/I1：解密失败（含错钥/密文损坏）直接判不可解，走备份恢复路径并留警告，
    // 绝不拿密文原文去比 checksum——比对失败也只会得到同一个 None，但那条路
    // 把「密钥丢了」伪装成了「快照损坏」，运维时无从下手。
    let plain = match open_field_checked(&payload, "state") {
        Ok(v) => v,
        Err(e) => {
            eprintln!("[conversation_store] 快照解密失败，将尝试备份恢复: {e}");
            return None;
        }
    };
    if checksum(&plain) != expected_checksum {
        eprintln!("[conversation_store] 快照校验和不一致，将尝试备份恢复");
        return None;
    }
    serde_json::from_str(&plain).ok()
}

pub(crate) async fn upsert_session_tx(
    tx: &mut Transaction<'_, Sqlite>,
    session: &Value,
    is_closed: bool,
    now: i64,
) -> Result<(), String> {
    let id = session_id(session)?;
    let mut metadata = session.clone();
    if let Ok(memory) = memory_mut(&mut metadata) {
        memory.remove("transcript");
    }
    let payload = serde_json::to_string(&metadata)
        .map_err(|error| format!("conversation session metadata serialization failed: {error}"))?;
    let meta_checksum = checksum(&payload);
    let existing = sqlx::query(
        "SELECT s.is_closed, CASE WHEN d.is_closed = s.is_closed THEN COALESCE(d.metadata_checksum, '') ELSE '' END AS metadata_checksum FROM conversation_sessions AS s LEFT JOIN conversation_session_digests AS d ON d.session_id = s.session_id WHERE s.session_id = ?",
    )
    .bind(&id)
    .fetch_optional(&mut **tx)
    .await
    .map_err(|error| format!("conversation session metadata lookup failed: {error}"))?;
    let closed_flag = if is_closed { 1_i64 } else { 0_i64 };
    if let Some(row) = existing {
        let prev_closed: i64 = row.get("is_closed");
        let prev_checksum: String = row.get("metadata_checksum");
        if prev_closed == closed_flag && !prev_checksum.is_empty() && prev_checksum == meta_checksum {
            return Ok(());
        }
    }
    sqlx::query(
        "INSERT INTO conversation_sessions (session_id, session_json, is_closed, updated_at) VALUES (?, ?, ?, ?) ON CONFLICT(session_id) DO UPDATE SET session_json = excluded.session_json, is_closed = excluded.is_closed, updated_at = excluded.updated_at",
    )
    .bind(&id)
    .bind(seal_field(&payload, "sessions")?)
    .bind(closed_flag)
    .bind(now)
    .execute(&mut **tx)
    .await
    .map_err(|error| format!("conversation session metadata write failed: {error}"))?;
    sqlx::query(
        "INSERT INTO conversation_session_digests (session_id, is_closed, metadata_checksum) VALUES (?, ?, ?) ON CONFLICT(session_id) DO UPDATE SET is_closed = excluded.is_closed, metadata_checksum = excluded.metadata_checksum",
    )
    .bind(id)
    .bind(closed_flag)
    .bind(meta_checksum)
    .execute(&mut **tx)
    .await
    .map_err(|error| format!("conversation session digest write failed: {error}"))?;
    Ok(())
}

async fn seal_segment_tx(
    tx: &mut Transaction<'_, Sqlite>,
    session_id: &str,
    segment_no: i64,
    now: i64,
) -> Result<(), String> {
    let rows = sqlx::query(
        "SELECT checksum FROM conversation_transcript_events WHERE session_id = ? AND segment_no = ? ORDER BY sequence",
    )
    .bind(session_id)
    .bind(segment_no)
    .fetch_all(&mut **tx)
    .await
    .map_err(|error| format!("conversation segment checksum read failed: {error}"))?;
    let digest = checksum(
        &rows
            .iter()
            .map(|row| row.get::<String, _>("checksum"))
            .collect::<Vec<_>>()
            .join(":"),
    );
    sqlx::query(
        "UPDATE conversation_transcript_segments SET sealed = 1, checksum = ?, updated_at = ? WHERE session_id = ? AND segment_no = ?",
    )
    .bind(digest)
    .bind(now)
    .bind(session_id)
    .bind(segment_no)
    .execute(&mut **tx)
    .await
    .map_err(|error| format!("conversation segment seal failed: {error}"))?;
    Ok(())
}

async fn active_segment_tx(
    tx: &mut Transaction<'_, Sqlite>,
    session_id: &str,
    sequence: i64,
    incoming_bytes: i64,
    now: i64,
) -> Result<(i64, i64, i64), String> {
    let active = sqlx::query(
        "SELECT segment_no, event_count, byte_len FROM conversation_transcript_segments WHERE session_id = ? AND sealed = 0 ORDER BY segment_no DESC LIMIT 1",
    )
    .bind(session_id)
    .fetch_optional(&mut **tx)
    .await
    .map_err(|error| format!("conversation active segment read failed: {error}"))?;
    if let Some(row) = active {
        let segment = row.get::<i64, _>("segment_no");
        let count = row.get::<i64, _>("event_count");
        let bytes = row.get::<i64, _>("byte_len");
        if count > 0
            && (count >= MAX_EVENTS_PER_SEGMENT
                || bytes.saturating_add(incoming_bytes) > MAX_SEGMENT_BYTES)
        {
            seal_segment_tx(tx, session_id, segment, now).await?;
        } else {
            return Ok((segment, count, bytes));
        }
    }
    let next = sqlx::query_scalar::<_, i64>(
        "SELECT COALESCE(MAX(segment_no) + 1, 0) FROM conversation_transcript_segments WHERE session_id = ?",
    )
    .bind(session_id)
    .fetch_one(&mut **tx)
    .await
    .map_err(|error| format!("conversation next segment read failed: {error}"))?;
    sqlx::query(
        "INSERT INTO conversation_transcript_segments (session_id, segment_no, start_sequence, end_sequence, event_count, byte_len, sealed, checksum, created_at, updated_at) VALUES (?, ?, ?, ?, 0, 0, 0, '', ?, ?)",
    )
    .bind(session_id)
    .bind(next)
    .bind(sequence)
    .bind(sequence.saturating_sub(1))
    .bind(now)
    .bind(now)
    .execute(&mut **tx)
    .await
    .map_err(|error| format!("conversation segment create failed: {error}"))?;
    Ok((next, 0, 0))
}

async fn insert_event_tx(
    tx: &mut Transaction<'_, Sqlite>,
    session_id: &str,
    sequence: i64,
    message: &Value,
    now: i64,
) -> Result<i64, String> {
    let stored = stored_event(message)?;
    if let Some(row) = sqlx::query(
        "SELECT event.segment_no, event.checksum, event.byte_len, segment.sealed FROM conversation_transcript_events AS event JOIN conversation_transcript_segments AS segment ON segment.session_id = event.session_id AND segment.segment_no = event.segment_no WHERE event.session_id = ? AND event.sequence = ?",
    )
    .bind(session_id)
    .bind(sequence)
    .fetch_optional(&mut **tx)
    .await
    .map_err(|error| format!("conversation event lookup failed: {error}"))? {
        let segment = row.get::<i64, _>("segment_no");
        let was_sealed = row.get::<i64, _>("sealed") != 0;
        if row.get::<String, _>("checksum") == stored.checksum {
            return Ok(segment);
        }
        // 同序号被重写时 probe 未必能发现工具消息变化，整轮快照必须失效。
        sqlx::query("DELETE FROM conversation_rendered WHERE session_id = ? AND first_sequence <= ? AND last_sequence >= ?")
            .bind(session_id).bind(sequence).bind(sequence).execute(&mut **tx).await
            .map_err(|error| format!("conversation rendered event invalidation failed: {error}"))?;
        let prior_bytes = row.get::<i64, _>("byte_len");
        sqlx::query(
            "UPDATE conversation_transcript_events SET payload = ?, checksum = ?, byte_len = ?, large_content = ?, content_len = ?, created_at = ? WHERE session_id = ? AND sequence = ?",
        )
        .bind(seal_field(&stored.payload, "events")?)
        .bind(&stored.checksum)
        .bind(stored.byte_len)
        .bind(if stored.large_content { 1_i64 } else { 0_i64 })
        .bind(stored.content_len)
        .bind(now)
        .bind(session_id)
        .bind(sequence)
        .execute(&mut **tx)
        .await
        .map_err(|error| format!("conversation event update failed: {error}"))?;
        replace_event_content_chunks_tx(tx, session_id, sequence, &stored.content_chunks).await?;
        sqlx::query(
            "UPDATE conversation_transcript_segments SET byte_len = MAX(0, byte_len + ?), checksum = '', updated_at = ? WHERE session_id = ? AND segment_no = ?",
        )
        .bind(stored.byte_len.saturating_sub(prior_bytes))
        .bind(now)
        .bind(session_id)
        .bind(segment)
        .execute(&mut **tx)
        .await
        .map_err(|error| format!("conversation segment update failed: {error}"))?;
        if was_sealed {
            seal_segment_tx(tx, session_id, segment, now).await?;
        }
        return Ok(segment);
    }

    let (segment, count, segment_bytes) =
        active_segment_tx(tx, session_id, sequence, stored.byte_len, now).await?;
    sqlx::query(
        "INSERT INTO conversation_transcript_events (session_id, sequence, segment_no, payload, checksum, byte_len, large_content, content_len, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)",
    )
    .bind(session_id)
    .bind(sequence)
    .bind(segment)
    .bind(seal_field(&stored.payload, "events")?)
    .bind(&stored.checksum)
    .bind(stored.byte_len)
    .bind(if stored.large_content { 1_i64 } else { 0_i64 })
    .bind(stored.content_len)
    .bind(now)
    .execute(&mut **tx)
    .await
    .map_err(|error| format!("conversation event append failed: {error}"))?;
    replace_event_content_chunks_tx(tx, session_id, sequence, &stored.content_chunks).await?;
    sqlx::query(
        "UPDATE conversation_transcript_segments SET end_sequence = MAX(end_sequence, ?), event_count = event_count + 1, byte_len = byte_len + ?, checksum = '', updated_at = ? WHERE session_id = ? AND segment_no = ?",
    )
    .bind(sequence)
    .bind(stored.byte_len)
    .bind(now)
    .bind(session_id)
    .bind(segment)
    .execute(&mut **tx)
    .await
    .map_err(|error| format!("conversation segment append update failed: {error}"))?;
    if count + 1 >= MAX_EVENTS_PER_SEGMENT
        || segment_bytes.saturating_add(stored.byte_len) >= MAX_SEGMENT_BYTES
    {
        seal_segment_tx(tx, session_id, segment, now).await?;
    }
    Ok(segment)
}

async fn replace_event_content_chunks_tx(
    tx: &mut Transaction<'_, Sqlite>,
    session_id: &str,
    sequence: i64,
    chunks: &[String],
) -> Result<(), String> {
    sqlx::query(
        "DELETE FROM conversation_transcript_content_chunks WHERE session_id = ? AND sequence = ?",
    )
    .bind(session_id)
    .bind(sequence)
    .execute(&mut **tx)
    .await
    .map_err(|error| format!("conversation content chunk cleanup failed: {error}"))?;
    for (chunk_no, content) in chunks.iter().enumerate() {
        let sealed = seal_field(content, "chunks")?;
        sqlx::query(
            "INSERT INTO conversation_transcript_content_chunks (session_id, sequence, chunk_no, content, checksum, byte_len) VALUES (?, ?, ?, ?, ?, ?)",
        )
        .bind(session_id)
        .bind(sequence)
        .bind(checked_i64(chunk_no))
        .bind(&sealed)
        .bind(checksum(content))
        .bind(checked_i64(content.len()))
        .execute(&mut **tx)
        .await
        .map_err(|error| format!("conversation content chunk append failed: {error}"))?;
    }
    Ok(())
}

async fn replace_transcript_tx(
    tx: &mut Transaction<'_, Sqlite>,
    session_id: &str,
    messages: &[Value],
    now: i64,
) -> Result<(), String> {
    invalidate_rendered_tx(tx, session_id, 0).await?;
    sqlx::query("DELETE FROM conversation_transcript_content_chunks WHERE session_id = ?")
        .bind(session_id)
        .execute(&mut **tx)
        .await
        .map_err(|error| format!("conversation content chunk replace cleanup failed: {error}"))?;
    sqlx::query("DELETE FROM conversation_transcript_events WHERE session_id = ?")
        .bind(session_id)
        .execute(&mut **tx)
        .await
        .map_err(|error| format!("conversation transcript replace cleanup failed: {error}"))?;
    sqlx::query("DELETE FROM conversation_transcript_segments WHERE session_id = ?")
        .bind(session_id)
        .execute(&mut **tx)
        .await
        .map_err(|error| format!("conversation segment replace cleanup failed: {error}"))?;
    for (index, message) in messages.iter().enumerate() {
        insert_event_tx(tx, session_id, checked_i64(index), message, now).await?;
    }
    Ok(())
}

async fn refresh_segments_after_truncate_tx(
    tx: &mut Transaction<'_, Sqlite>,
    session_id: &str,
    now: i64,
) -> Result<(), String> {
    sqlx::query(
        "DELETE FROM conversation_transcript_segments WHERE session_id = ? AND NOT EXISTS (SELECT 1 FROM conversation_transcript_events WHERE conversation_transcript_events.session_id = conversation_transcript_segments.session_id AND conversation_transcript_events.segment_no = conversation_transcript_segments.segment_no)",
    )
    .bind(session_id)
    .execute(&mut **tx)
    .await
    .map_err(|error| format!("conversation empty segment cleanup failed: {error}"))?;
    let segments = sqlx::query(
        "SELECT segment_no FROM conversation_transcript_segments WHERE session_id = ? ORDER BY segment_no",
    )
    .bind(session_id)
    .fetch_all(&mut **tx)
    .await
    .map_err(|error| format!("conversation segment refresh read failed: {error}"))?;
    let last = segments.last().map(|row| row.get::<i64, _>("segment_no"));
    for row in segments {
        let segment = row.get::<i64, _>("segment_no");
        let totals = sqlx::query(
            "SELECT MIN(sequence) AS start_sequence, MAX(sequence) AS end_sequence, COUNT(*) AS event_count, COALESCE(SUM(byte_len), 0) AS byte_len FROM conversation_transcript_events WHERE session_id = ? AND segment_no = ?",
        )
        .bind(session_id)
        .bind(segment)
        .fetch_one(&mut **tx)
        .await
        .map_err(|error| format!("conversation segment refresh totals failed: {error}"))?;
        sqlx::query(
            "UPDATE conversation_transcript_segments SET start_sequence = ?, end_sequence = ?, event_count = ?, byte_len = ?, sealed = 0, checksum = '', updated_at = ? WHERE session_id = ? AND segment_no = ?",
        )
        .bind(totals.get::<i64, _>("start_sequence"))
        .bind(totals.get::<i64, _>("end_sequence"))
        .bind(totals.get::<i64, _>("event_count"))
        .bind(totals.get::<i64, _>("byte_len"))
        .bind(now)
        .bind(session_id)
        .bind(segment)
        .execute(&mut **tx)
        .await
        .map_err(|error| format!("conversation segment refresh update failed: {error}"))?;
        if Some(segment) != last {
            seal_segment_tx(tx, session_id, segment, now).await?;
        }
    }
    Ok(())
}

fn sanitize_archive_error_code(stage: &str, raw_error: &str) -> String {
    let lower = raw_error.to_ascii_lowercase();
    if lower.contains("encryption key unavailable") {
        "key_unavailable".to_string()
    } else if lower.contains("corrupt and no healthy backup") {
        "state_corrupt_no_backup".to_string()
    } else if lower.contains("local_crypto") {
        "crypto_error".to_string()
    } else if lower.contains("behind its checkpoint") {
        "checkpoint_behind".to_string()
    } else if lower.contains("database is locked")
        || lower.contains("sqlite_busy")
        || lower.contains("busy")
    {
        "sqlite_busy".to_string()
    } else if lower.contains("disk full")
        || lower.contains("sqlite_full")
        || lower.contains("no space")
    {
        "disk_full".to_string()
    } else if lower.contains("readonly") || lower.contains("read-only") {
        "sqlite_readonly".to_string()
    } else if lower.contains("serialization failed") {
        "serialize_failed".to_string()
    } else if lower.contains("transaction start failed") {
        "tx_begin_failed".to_string()
    } else if lower.contains("transaction commit failed") {
        "tx_commit_failed".to_string()
    } else if lower.contains("storage directory unavailable") || lower.contains("open failed") {
        "pool_unavailable".to_string()
    } else {
        format!("{stage}_failed")
    }
}

fn sanitize_archive_scope(scope: &str) -> String {
    if scope == SNAPSHOT_SCOPE
        || matches!(scope, "open" | "closed" | "roster" | "journal")
    {
        return scope.to_string();
    }
    if let Some(label) = scope.strip_prefix("window:") {
        let clean: String = label
            .chars()
            .filter(|c| c.is_ascii_alphanumeric() || matches!(c, '.' | '_' | '-' | ':'))
            .take(64)
            .collect();
        return if clean.is_empty() {
            "window".to_string()
        } else {
            format!("window:{clean}")
        };
    }
    "other".to_string()
}

fn snapshot_session_count(snapshot: &Value) -> usize {
    let open = snapshot
        .get("sessions")
        .and_then(Value::as_array)
        .map_or(0, Vec::len);
    let closed = snapshot
        .get("closedSessions")
        .and_then(Value::as_array)
        .map_or(0, Vec::len);
    open + closed
}

pub(crate) fn record_archive_error(
    diag_dir: Option<&std::path::Path>,
    command: &str,
    scope: &str,
    stage: &str,
    raw_error: &str,
    payload_bytes: usize,
    session_count: usize,
    duration_ms: u64,
) {
    let error_code = sanitize_archive_error_code(stage, raw_error);
    let clean_scope = sanitize_archive_scope(scope);
    tracing::warn!(
        command,
        scope = %clean_scope,
        stage,
        error_code = %error_code,
        payload_bytes,
        session_count,
        duration_ms,
        "conversation snapshot save failed"
    );
    eprintln!(
        "[conversation_store] {command} failed scope={clean_scope} stage={stage} code={error_code} payload_bytes={payload_bytes} sessions={session_count} ms={duration_ms}"
    );
    let Some(dir) = diag_dir else {
        return;
    };
    if std::fs::create_dir_all(dir).is_err() {
        return;
    }
    let path = dir.join(ARCHIVE_ERRORS_FILE);
    if let Ok(meta) = std::fs::metadata(&path) {
        if meta.len() >= ARCHIVE_ERRORS_MAX_BYTES {
            let rotated = dir.join(format!("{ARCHIVE_ERRORS_FILE}.1"));
            let _ = std::fs::rename(&path, &rotated);
            crate::data_permissions::secure_file(&rotated);
        }
    }
    let line = json!({
        "ts": now_millis(),
        "command": command,
        "scope": clean_scope,
        "stage": stage,
        "errorCode": error_code,
        "payloadBytes": payload_bytes,
        "sessionCount": session_count,
        "durationMs": duration_ms,
    });
    let Ok(serialized) = serde_json::to_string(&line) else {
        return;
    };
    let mut opts = std::fs::OpenOptions::new();
    opts.create(true).append(true);
    #[cfg(unix)]
    {
        use std::os::unix::fs::OpenOptionsExt;
        opts.mode(0o600);
    }
    if let Ok(mut file) = opts.open(&path) {
        use std::io::Write;
        let _ = writeln!(file, "{serialized}");
        crate::data_permissions::secure_file(&path);
    }
}

fn truncate_utf8_field(value: &mut Value, max_bytes: usize) {
    let Some(text) = value.as_str() else {
        return;
    };
    if text.len() <= max_bytes {
        return;
    }
    let end = utf8_boundary_before(text, max_bytes);
    *value = Value::String(format!("{}…", &text[..end]));
}

fn trim_array_tail(arr: &mut Vec<Value>, max_len: usize) {
    if arr.len() > max_len {
        let drop = arr.len() - max_len;
        arr.drain(0..drop);
    }
}

fn compact_message_for_snapshot(msg: &mut Value, max_text_bytes: usize, strip_ide_meta: bool) {
    let Some(obj) = msg.as_object_mut() else {
        return;
    };
    if strip_ide_meta {
        obj.remove("_ideMeta");
    }
    if let Some(content) = obj.get_mut("content") {
        if let Some(s) = content.as_str() {
            if s.contains("data:image/") && s.len() > 16 * 1024 {
                *content = Value::String("[image omitted from snapshot]".to_string());
            } else if s.len() > max_text_bytes {
                truncate_utf8_field(content, max_text_bytes);
            }
        }
    }
    if let Some(reasoning) = obj.get_mut("reasoning") {
        if reasoning.as_str().is_some_and(|s| s.len() > max_text_bytes) {
            truncate_utf8_field(reasoning, max_text_bytes);
        }
    }
}

fn compact_archive_entries(arr: &mut Vec<Value>, max_entries: usize, max_text_bytes: usize) {
    trim_array_tail(arr, max_entries);
    for item in arr.iter_mut() {
        if let Some(obj) = item.as_object_mut() {
            if let Some(text) = obj.get_mut("text") {
                truncate_utf8_field(text, max_text_bytes);
            }
        }
    }
}

fn compact_file_history(session_obj: &mut serde_json::Map<String, Value>, max_entries: usize, max_files: usize, max_total_bytes: usize) {
    let Some(Value::Array(entries)) = session_obj.get_mut("fileHistory") else {
        return;
    };
    trim_array_tail(entries, max_entries);
    for entry in entries.iter_mut() {
        if let Some(obj) = entry.as_object_mut() {
            if let Some(Value::Array(files)) = obj.get_mut("files") {
                if files.len() > max_files {
                    files.truncate(max_files);
                }
            }
        }
    }
    let current_len = serde_json::to_string(entries).map_or(0, |s| s.len());
    if current_len <= max_total_bytes {
        return;
    }
    for entry in entries.iter_mut() {
        if let Some(obj) = entry.as_object_mut() {
            if let Some(Value::Array(files)) = obj.get_mut("files") {
                for f in files.iter_mut() {
                    if let Some(fobj) = f.as_object_mut() {
                        if fobj.get("backup").and_then(Value::as_str).is_some_and(|s| s.len() > 2048) {
                            fobj.remove("backup");
                            fobj.insert("big".to_string(), Value::from(1));
                        }
                        if fobj.get("last").and_then(Value::as_str).is_some_and(|s| s.len() > 2048) {
                            fobj.remove("last");
                        }
                    }
                }
            }
        }
    }
    while entries.len() > 1 && serde_json::to_string(entries).map_or(0, |s| s.len()) > max_total_bytes {
        entries.remove(0);
    }
    if entries.len() == 1 && serde_json::to_string(entries).map_or(0, |s| s.len()) > max_total_bytes {
        if let Some(obj) = entries[0].as_object_mut() {
            if let Some(Value::Array(files)) = obj.get_mut("files") {
                let keep = (max_files / 4).max(8).min(files.len());
                files.truncate(keep);
            }
        }
    }
}

fn compact_closed_session(session: &mut Value) {
    let Some(obj) = session.as_object_mut() else {
        return;
    };
    for key in ["html", "recoveredMsgHtml", "fileHistory", "ctxFloor", "lastRun"] {
        obj.remove(key);
    }
    let Some(Value::Object(memory)) = obj.get_mut("memory") else {
        return;
    };
    for key in ["archive", "summaryHistory", "invokedSkills", "deadThinking"] {
        memory.remove(key);
    }
    let has_checkpoint = memory.get("transcriptCheckpoint").and_then(Value::as_i64).is_some();
    if has_checkpoint {
        if let Some(Value::Array(recent)) = memory.get_mut("recent") {
            trim_array_tail(recent, 2);
            for msg in recent.iter_mut() {
                compact_message_for_snapshot(msg, 2048, true);
            }
        }
    }
    if let Some(Value::Array(summaries)) = memory.get_mut("summaries") {
        trim_array_tail(summaries, 2);
        for item in summaries.iter_mut() {
            if let Some(sobj) = item.as_object_mut() {
                if let Some(text) = sobj.get_mut("text") {
                    truncate_utf8_field(text, 4096);
                }
            }
        }
    }
    if let Some(Value::Array(arr)) = memory.get_mut("fileEvidence") {
        trim_array_tail(arr, 8);
    }
    if let Some(Value::Array(arr)) = memory.get_mut("userLedger") {
        trim_array_tail(arr, 8);
    }
    if let Some(Value::Array(arr)) = memory.get_mut("corrections") {
        trim_array_tail(arr, 16);
    }
}

fn compact_open_session(session: &mut Value, is_active: bool, total_open: usize) {
    let Some(obj) = session.as_object_mut() else {
        return;
    };
    obj.remove("html");
    obj.remove("recoveredMsgHtml");
    if is_active {
        compact_file_history(obj, 8, 64, 64 * 1024);
        if let Some(Value::Object(floor)) = obj.get_mut("ctxFloor") {
            if let Some(Value::Object(cycle)) = floor.get_mut("cycle") {
                if let Some(Value::Array(reqs)) = cycle.get_mut("requests") {
                    trim_array_tail(reqs, 8);
                }
            }
        }
        if let Some(Value::Object(memory)) = obj.get_mut("memory") {
            if let Some(Value::Array(recent)) = memory.get_mut("recent") {
                for msg in recent.iter_mut() {
                    compact_message_for_snapshot(msg, 48 * 1024, false);
                }
            }
            if let Some(Value::Array(archive)) = memory.get_mut("archive") {
                compact_archive_entries(archive, 80, 800);
            }
            if let Some(Value::Array(hist)) = memory.get_mut("summaryHistory") {
                trim_array_tail(hist, 2);
            }
            if let Some(Value::Array(summaries)) = memory.get_mut("summaries") {
                trim_array_tail(summaries, 4);
            }
            if let Some(Value::Array(skills)) = memory.get_mut("invokedSkills") {
                trim_array_tail(skills, 12);
            }
        }
        return;
    }

    // Non-active open tabs: keep small namespaces untouched (<= 4 tabs), and slim dormant tabs
    // aggressively when many tabs are open so snapshot size stays O(1-2 MB) instead of 15 MB.
    if total_open <= 4 {
        compact_file_history(obj, 8, 64, 64 * 1024);
        return;
    }

    compact_file_history(obj, 2, 16, 8 * 1024);
    if let Some(Value::Object(floor)) = obj.get_mut("ctxFloor") {
        floor.remove("cycle");
    }
    if let Some(Value::Object(last_run)) = obj.get_mut("lastRun") {
        if let Some(res) = last_run.get_mut("result") {
            truncate_utf8_field(res, 512);
        }
    }
    let Some(Value::Object(memory)) = obj.get_mut("memory") else {
        return;
    };
    let has_checkpoint = memory.get("transcriptCheckpoint").and_then(Value::as_i64).is_some();
    if has_checkpoint {
        if let Some(Value::Array(recent)) = memory.get_mut("recent") {
            trim_array_tail(recent, 20);
            for msg in recent.iter_mut() {
                compact_message_for_snapshot(msg, 4096, true);
            }
        }
    }
    if total_open > 16 {
        memory.remove("archive");
    } else if let Some(Value::Array(archive)) = memory.get_mut("archive") {
        compact_archive_entries(archive, 20, 400);
    }
    memory.remove("summaryHistory");
    memory.remove("invokedSkills");
    memory.remove("deadThinking");
    if let Some(Value::Array(summaries)) = memory.get_mut("summaries") {
        trim_array_tail(summaries, 2);
    }
}

fn compact_snapshot_for_storage(snapshot: &mut Value) {
    let active_idx = snapshot
        .get("activeIdx")
        .and_then(Value::as_u64)
        .and_then(|v| usize::try_from(v).ok())
        .unwrap_or(0);
    if let Some(Value::Array(sessions)) = snapshot.get_mut("sessions") {
        let total_open = sessions.len();
        for (idx, session) in sessions.iter_mut().enumerate() {
            compact_open_session(session, idx == active_idx, total_open);
        }
    }
    if let Some(Value::Array(closed)) = snapshot.get_mut("closedSessions") {
        for session in closed.iter_mut() {
            compact_closed_session(session);
        }
    }
}

async fn migrate_legacy_transcripts(pool: &SqlitePool, snapshot: &Value) -> Result<(), String> {
    let deleted: HashSet<String> = deleted_session_ids(pool).await?.into_iter().collect();
    let mut migrations = Vec::new();
    for (key, is_closed) in [("sessions", false), ("closedSessions", true)] {
        for session in snapshot
            .get(key)
            .and_then(Value::as_array)
            .into_iter()
            .flatten()
        {
            if let Ok(id) = session_id(session) {
                if deleted.contains(&id) {
                    continue;
                }
            }
            let has_checkpoint = session
                .get("memory")
                .and_then(|memory| memory.get("transcriptCheckpoint"))
                .is_some();
            let messages = transcript(session);
            if !has_checkpoint && !messages.is_empty() {
                migrations.push((session.clone(), is_closed, messages));
            }
        }
    }
    if migrations.is_empty() {
        return Ok(());
    }
    let now = now_millis();
    let mut tx = pool
        .begin()
        .await
        .map_err(|error| format!("legacy transcript migration start failed: {error}"))?;
    for (session, is_closed, messages) in migrations {
        let id = session_id(&session)?;
        upsert_session_tx(&mut tx, &session, is_closed, now).await?;
        // A new event can land after a legacy snapshot but before its first
        // checkpoint. Merge by sequence so migration never drops that turn.
        let rows = sqlx::query(
            "SELECT sequence, payload, checksum, large_content, content_len FROM conversation_transcript_events WHERE session_id = ? ORDER BY sequence",
        )
        .bind(&id)
        .fetch_all(&mut *tx)
        .await
        .map_err(|error| format!("legacy transcript event merge read failed: {error}"))?;
        let mut merged = messages;
        for row in rows {
            let payload: String = open_field(&row.get::<String, _>("payload"), "events");
            let expected: String = row.get("checksum");
            let sequence = row.get::<i64, _>("sequence");
            let index = usize::try_from(sequence)
                .map_err(|_| "legacy transcript event sequence is invalid".to_string())?;
            let mut message: Value = serde_json::from_str(&payload)
                .map_err(|error| format!("legacy transcript event decode failed: {error}"))?;
            if row.get::<i64, _>("large_content") != 0 {
                let chunks = sqlx::query(
                    "SELECT chunk_no, content, checksum, byte_len FROM conversation_transcript_content_chunks WHERE session_id = ? AND sequence = ? ORDER BY chunk_no",
                )
                .bind(&id)
                .bind(sequence)
                .fetch_all(&mut *tx)
                .await
                .map_err(|error| format!("legacy transcript content merge read failed: {error}"))?;
                let mut content = String::new();
                for (expected_chunk, chunk_row) in chunks.into_iter().enumerate() {
                    let chunk: String = open_field(&chunk_row.get::<String, _>("content"), "chunks");
                    if chunk_row.get::<i64, _>("chunk_no") != checked_i64(expected_chunk)
                        || chunk_row.get::<i64, _>("byte_len") != checked_i64(chunk.len())
                        || chunk_row.get::<String, _>("checksum") != checksum(&chunk)
                    {
                        return Err(
                            "legacy transcript migration found a corrupt content chunk".to_string()
                        );
                    }
                    content.push_str(&chunk);
                }
                if checked_i64(content.len()) != row.get::<i64, _>("content_len") {
                    return Err(
                        "legacy transcript migration found a content size mismatch".to_string()
                    );
                }
                message["content"] = Value::String(content);
                let canonical = serde_json::to_string(&message).map_err(|error| {
                    format!("legacy transcript event reconstruction failed: {error}")
                })?;
                if checksum(&canonical) != expected {
                    return Err("legacy transcript migration found a corrupt event".to_string());
                }
            } else if checksum(&payload) != expected {
                return Err("legacy transcript migration found a corrupt event".to_string());
            }
            if index < merged.len() {
                merged[index] = message;
            } else if index == merged.len() {
                merged.push(message);
            }
        }
        replace_transcript_tx(&mut tx, &id, &merged, now).await?;
    }
    tx.commit()
        .await
        .map_err(|error| format!("legacy transcript migration commit failed: {error}"))
}

async fn transcript_lengths(pool: &SqlitePool) -> Result<HashMap<String, i64>, String> {
    let rows = sqlx::query(
        "SELECT session_id, COUNT(*) AS event_count FROM conversation_transcript_events GROUP BY session_id",
    )
    .fetch_all(pool)
    .await
    .map_err(|error| format!("conversation transcript length load failed: {error}"))?;
    Ok(rows
        .into_iter()
        .map(|row| (row.get("session_id"), row.get::<i64, _>("event_count")))
        .collect())
}

async fn event_content(
    pool: &SqlitePool,
    session_id: &str,
    sequence: i64,
) -> Result<String, String> {
    let rows = sqlx::query(
        "SELECT chunk_no, content, checksum, byte_len FROM conversation_transcript_content_chunks WHERE session_id = ? AND sequence = ? ORDER BY chunk_no",
    )
    .bind(session_id)
    .bind(sequence)
    .fetch_all(pool)
    .await
    .map_err(|error| format!("conversation content chunk load failed: {error}"))?;
    let mut content = String::new();
    for (expected_chunk, row) in rows.into_iter().enumerate() {
        if row.get::<i64, _>("chunk_no") != checked_i64(expected_chunk) {
            return Err(format!(
                "conversation content chunk gap in session {session_id}"
            ));
        }
        let chunk: String = open_field(&row.get::<String, _>("content"), "chunks");
        if row.get::<i64, _>("byte_len") != checked_i64(chunk.len())
            || row.get::<String, _>("checksum") != checksum(&chunk)
        {
            return Err(format!(
                "conversation content chunk checksum mismatch in session {session_id}"
            ));
        }
        content.push_str(&chunk);
    }
    Ok(content)
}

// Read only the chunk rows which overlap one visible content page. A previous
// implementation rebuilt the whole message before slicing it, which made a
// single multi-megabyte response defeat transcript paging.
async fn event_content_slice(
    pool: &SqlitePool,
    session_id: &str,
    sequence: i64,
    offset: usize,
    limit: usize,
    expected_total: usize,
) -> Result<(usize, usize, String), String> {
    let metadata = sqlx::query(
        "SELECT COUNT(*) AS count, MIN(chunk_no) AS first_chunk, MAX(chunk_no) AS last_chunk, COALESCE(SUM(byte_len), 0) AS byte_len FROM conversation_transcript_content_chunks WHERE session_id = ? AND sequence = ?",
    )
    .bind(session_id)
    .bind(sequence)
    .fetch_one(pool)
    .await
    .map_err(|error| format!("conversation content chunk metadata failed: {error}"))?;
    let count = metadata.get::<i64, _>("count");
    let first = metadata.get::<Option<i64>, _>("first_chunk");
    let last = metadata.get::<Option<i64>, _>("last_chunk");
    let actual_total = usize::try_from(metadata.get::<i64, _>("byte_len").max(0))
        .map_err(|_| "conversation content is too large to page".to_string())?;
    if count <= 0
        || first != Some(0)
        || last != Some(count.saturating_sub(1))
        || actual_total != expected_total
    {
        return Err(format!(
            "conversation content chunk layout mismatch in session {session_id}"
        ));
    }

    let requested_start = offset.min(expected_total);
    if requested_start >= expected_total {
        return Ok((expected_total, expected_total, String::new()));
    }
    // UTF-8 can move a requested boundary forward by at most three bytes. Query
    // that small extra range so the returned page can still contain its final
    // character without fetching any unrelated large chunks.
    let requested_end = requested_start
        .saturating_add(limit)
        .saturating_add(4)
        .min(expected_total);
    let rows = sqlx::query(
        "WITH ordered AS (\
             SELECT chunk_no, content, checksum, byte_len, \
                    COALESCE(SUM(byte_len) OVER (ORDER BY chunk_no ROWS BETWEEN UNBOUNDED PRECEDING AND 1 PRECEDING), 0) AS start_offset \
             FROM conversation_transcript_content_chunks \
             WHERE session_id = ? AND sequence = ?\
         ) \
         SELECT chunk_no, content, checksum, byte_len, start_offset \
         FROM ordered \
         WHERE start_offset < ? AND start_offset + byte_len > ? \
         ORDER BY chunk_no",
    )
    .bind(session_id)
    .bind(sequence)
    .bind(checked_i64(requested_end))
    .bind(checked_i64(requested_start))
    .fetch_all(pool)
    .await
    .map_err(|error| format!("conversation content page load failed: {error}"))?;
    if rows.is_empty() {
        return Err(format!(
            "conversation content page is missing in session {session_id}"
        ));
    }

    let mut content = String::new();
    let mut actual_start = None;
    let mut end = requested_start;
    let mut expected_chunk = None;
    for row in rows {
        let chunk_no = row.get::<i64, _>("chunk_no");
        if let Some(previous) = expected_chunk {
            if chunk_no != previous + 1 {
                return Err(format!(
                    "conversation content chunk gap in session {session_id}"
                ));
            }
        }
        expected_chunk = Some(chunk_no);
        let chunk: String = open_field(&row.get::<String, _>("content"), "chunks");
        if row.get::<i64, _>("byte_len") != checked_i64(chunk.len())
            || row.get::<String, _>("checksum") != checksum(&chunk)
        {
            return Err(format!(
                "conversation content chunk checksum mismatch in session {session_id}"
            ));
        }
        let chunk_start = usize::try_from(row.get::<i64, _>("start_offset").max(0))
            .map_err(|_| "conversation content offset is invalid".to_string())?;
        let chunk_end = chunk_start.saturating_add(chunk.len());
        let start = actual_start.get_or_insert_with(|| {
            let local = requested_start.saturating_sub(chunk_start).min(chunk.len());
            chunk_start.saturating_add(utf8_boundary_after(&chunk, local))
        });
        let target_end = (*start).saturating_add(limit).min(expected_total);
        if chunk_end <= *start || chunk_start >= target_end {
            continue;
        }
        let local_start = if *start > chunk_start {
            utf8_boundary_after(&chunk, *start - chunk_start)
        } else {
            0
        };
        let local_end = utf8_boundary_before(
            &chunk,
            target_end.saturating_sub(chunk_start).min(chunk.len()),
        );
        if local_end > local_start {
            content.push_str(&chunk[local_start..local_end]);
            end = chunk_start.saturating_add(local_end);
        }
    }
    let actual_start = actual_start.unwrap_or(requested_start);
    if content.is_empty() && actual_start < expected_total {
        // A page shorter than the next multi-byte character must still make
        // progress. The first selected chunk always contains that character.
        let row = sqlx::query(
            "WITH ordered AS (\
                 SELECT content, COALESCE(SUM(byte_len) OVER (ORDER BY chunk_no ROWS BETWEEN UNBOUNDED PRECEDING AND 1 PRECEDING), 0) AS start_offset \
                 FROM conversation_transcript_content_chunks \
                 WHERE session_id = ? AND sequence = ?\
             ) SELECT content, start_offset FROM ordered WHERE start_offset <= ? ORDER BY start_offset DESC LIMIT 1",
        )
        .bind(session_id)
        .bind(sequence)
        .bind(checked_i64(actual_start))
        .fetch_one(pool)
        .await
        .map_err(|error| format!("conversation content progress page failed: {error}"))?;
        let chunk: String = open_field(&row.get::<String, _>("content"), "chunks");
        let chunk_start = usize::try_from(row.get::<i64, _>("start_offset").max(0))
            .map_err(|_| "conversation content offset is invalid".to_string())?;
        let local_start = actual_start.saturating_sub(chunk_start).min(chunk.len());
        let local_end = utf8_boundary_after(&chunk, local_start.saturating_add(1));
        if local_end > local_start {
            content.push_str(&chunk[local_start..local_end]);
            end = chunk_start.saturating_add(local_end);
        }
    }
    Ok((actual_start, end.min(expected_total), content))
}

async fn event_message(
    pool: &SqlitePool,
    session_id: &str,
    sequence: i64,
    raw_payload: String,
    expected_checksum: String,
    large_content: bool,
    content_len: i64,
    preview_only: bool,
) -> Result<Value, String> {
    let payload = open_field(&raw_payload, "events");
    let mut message: Value = serde_json::from_str(&payload)
        .map_err(|error| format!("conversation event decode failed: {error}"))?;
    if !large_content {
        if checksum(&payload) != expected_checksum {
            return Err(format!(
                "conversation event checksum mismatch in session {session_id}"
            ));
        }
        return Ok(message);
    }
    if preview_only {
        if let Some(object) = message.as_object_mut() {
            object.insert(
                "_openlumindTranscript".to_string(),
                json!({"sequence": sequence, "contentBytes": content_len, "chunked": true}),
            );
        }
        return Ok(message);
    }
    let content = event_content(pool, session_id, sequence).await?;
    if checked_i64(content.len()) != content_len {
        return Err(format!(
            "conversation content size mismatch in session {session_id}"
        ));
    }
    message["content"] = Value::String(content);
    let canonical = serde_json::to_string(&message)
        .map_err(|error| format!("conversation event reconstruction failed: {error}"))?;
    if checksum(&canonical) != expected_checksum {
        return Err(format!(
            "conversation event checksum mismatch in session {session_id}"
        ));
    }
    Ok(message)
}

async fn session_transcript(pool: &SqlitePool, session_id: &str) -> Result<Vec<Value>, String> {
    let rows = sqlx::query(
        "SELECT sequence, payload, checksum, large_content, content_len FROM conversation_transcript_events WHERE session_id = ? ORDER BY sequence",
    )
    .bind(session_id)
    .fetch_all(pool)
    .await
    .map_err(|error| format!("conversation transcript load failed: {error}"))?;
    let mut messages = Vec::with_capacity(rows.len());
    for (expected_sequence, row) in rows.into_iter().enumerate() {
        let sequence = row.get::<i64, _>("sequence");
        if sequence != checked_i64(expected_sequence) {
            return Err(format!(
                "conversation event sequence gap in session {session_id}"
            ));
        }
        messages.push(
            event_message(
                pool,
                session_id,
                sequence,
                row.get("payload"),
                row.get("checksum"),
                row.get::<i64, _>("large_content") != 0,
                row.get("content_len"),
                false,
            )
            .await?,
        );
    }
    Ok(messages)
}

async fn transcript_window(
    pool: &SqlitePool,
    session_id: &str,
    start: i64,
    limit: i64,
) -> Result<ConversationTranscriptWindow, String> {
    let total = sqlx::query_scalar::<_, i64>(
        "SELECT COUNT(*) FROM conversation_transcript_events WHERE session_id = ?",
    )
    .bind(session_id)
    .fetch_one(pool)
    .await
    .map_err(|error| format!("conversation transcript window count failed: {error}"))?;
    let start = start.clamp(0, total);
    let limit = limit.clamp(1, TRANSCRIPT_WINDOW_MAX_EVENTS);
    let rows = sqlx::query(
        "SELECT sequence, payload, checksum, large_content, content_len FROM conversation_transcript_events WHERE session_id = ? AND sequence >= ? ORDER BY sequence LIMIT ?",
    )
    .bind(session_id)
    .bind(start)
    .bind(limit)
    .fetch_all(pool)
    .await
    .map_err(|error| format!("conversation transcript window load failed: {error}"))?;
    let mut messages = Vec::with_capacity(rows.len());
    for (offset, row) in rows.into_iter().enumerate() {
        let sequence = row.get::<i64, _>("sequence");
        if sequence != start.saturating_add(checked_i64(offset)) {
            return Err(format!(
                "conversation event sequence gap in session {session_id}"
            ));
        }
        messages.push(
            event_message(
                pool,
                session_id,
                sequence,
                row.get("payload"),
                row.get("checksum"),
                row.get::<i64, _>("large_content") != 0,
                row.get("content_len"),
                true,
            )
            .await?,
        );
    }
    let end = start.saturating_add(checked_i64(messages.len()));
    Ok(ConversationTranscriptWindow {
        session_id: session_id.to_string(),
        start,
        end,
        total,
        messages,
    })
}

fn content_slice(value: &str, offset: usize, limit: usize) -> (usize, usize, String) {
    let start = utf8_boundary_after(value, offset);
    let target_end = start.saturating_add(limit).min(value.len());
    let end = utf8_boundary_before(value, target_end);
    (start, end, value[start..end].to_string())
}

async fn transcript_content_slice(
    pool: &SqlitePool,
    session_id: &str,
    sequence: i64,
    offset: i64,
    limit: i64,
) -> Result<ConversationTranscriptContentSlice, String> {
    let row = sqlx::query(
        "SELECT payload, large_content, content_len FROM conversation_transcript_events WHERE session_id = ? AND sequence = ?",
    )
    .bind(session_id)
    .bind(sequence)
    .fetch_optional(pool)
    .await
    .map_err(|error| format!("conversation content slice lookup failed: {error}"))?
    .ok_or_else(|| "conversation event does not exist".to_string())?;
    let payload: String = open_field(&row.get::<String, _>("payload"), "events");
    let large_content = row.get::<i64, _>("large_content") != 0;
    let total_bytes = if large_content {
        row.get::<i64, _>("content_len").max(0)
    } else {
        serde_json::from_str::<Value>(&payload)
            .ok()
            .and_then(|message| {
                message
                    .get("content")
                    .and_then(Value::as_str)
                    .map(|content| checked_i64(content.len()))
            })
            .unwrap_or(0)
    };
    let offset = offset.clamp(0, total_bytes);
    let limit = usize::try_from(limit.max(1))
        .unwrap_or(TRANSCRIPT_CONTENT_SLICE_MAX_BYTES)
        .min(TRANSCRIPT_CONTENT_SLICE_MAX_BYTES);
    let (actual_offset, end, content) = if large_content {
        event_content_slice(
            pool,
            session_id,
            sequence,
            usize::try_from(offset).unwrap_or(0),
            limit,
            usize::try_from(total_bytes).unwrap_or(0),
        )
        .await?
    } else {
        let content = serde_json::from_str::<Value>(&payload)
            .map_err(|error| format!("conversation event decode failed: {error}"))?
            .get("content")
            .and_then(Value::as_str)
            .unwrap_or_default()
            .to_string();
        content_slice(&content, usize::try_from(offset).unwrap_or(0), limit)
    };
    Ok(ConversationTranscriptContentSlice {
        session_id: session_id.to_string(),
        sequence,
        offset: checked_i64(actual_offset),
        next_offset: checked_i64(end),
        total_bytes,
        complete: checked_i64(end) >= total_bytes,
        content,
    })
}

fn externalize_transcript_metadata(
    session: &mut Value,
    lengths: &HashMap<String, i64>,
) -> Result<(), String> {
    let id = session_id(session)?;
    let memory = memory_mut(session)?;
    memory.insert("transcript".to_string(), Value::Array(Vec::new()));
    memory.insert(
        "transcriptCheckpoint".to_string(),
        Value::from(*lengths.get(&id).unwrap_or(&0)),
    );
    Ok(())
}

// Startup restores only compact session state. Exact messages are read lazily for
// the active tab (or when a tab is opened), so one huge archived chat cannot make
// every IDE launch decode every other conversation as well.
async fn hydrate_snapshot(pool: &SqlitePool, snapshot: &mut Value) -> Result<(), String> {
    let deleted: HashSet<String> = deleted_session_ids(pool).await?.into_iter().collect();
    scrub_deleted_sessions_from_snapshot(snapshot, &deleted);
    let lengths = transcript_lengths(pool).await?;
    let mut present = HashSet::new();
    for key in ["sessions", "closedSessions"] {
        if let Some(entries) = snapshot.get_mut(key).and_then(Value::as_array_mut) {
            for session in entries {
                let id = session_id(session)?;
                externalize_transcript_metadata(session, &lengths)?;
                present.insert(id);
            }
        }
    }
    // DESC: this backfill is a recovery backstop, and if it must be capped (it must — see
    // BACKFILL_APPEND_CAP below) the rows worth keeping are the most recently touched ones.
    // Ascending order meant a cap would have preserved the oldest conversations in the table.
    let rows = sqlx::query(
        "SELECT session_id, session_json, is_closed FROM conversation_sessions ORDER BY updated_at DESC",
    )
    .fetch_all(pool)
    .await
    .map_err(|error| format!("conversation session registry load failed: {error}"))?;
    let object = snapshot
        .as_object_mut()
        .ok_or_else(|| "conversation snapshot must be an object".to_string())?;
    object
        .entry("sessions")
        .or_insert_with(|| Value::Array(Vec::new()));
    object
        .entry("closedSessions")
        .or_insert_with(|| Value::Array(Vec::new()));
    // Nothing ever deletes from `conversation_sessions` (see the note below), so this backfill
    // was unbounded: every conversation ever created was decoded, re-serialized, sent across
    // IPC and re-parsed by the webview on EVERY launch — while the frontend keeps only the
    // newest 80 recoverable closed sessions (src/main.js `_closedChatSessions ... .slice(0, 80)`)
    // and throws the rest away. Bound the APPENDS rather than the SELECT: a LIMIT on the query
    // would be spent on rows that are already in the snapshot and get skipped below.
    // The cap is well above the webview's 80 because it filters these again on arrival
    // (_sessionHasRecoverableMemory), so a tight 80 here could starve it.
    const BACKFILL_APPEND_CAP: usize = 200;
    let mut appended = 0usize;
    for row in rows {
        if appended >= BACKFILL_APPEND_CAP {
            break;
        }
        let id: String = row.get("session_id");
        if present.contains(&id) || deleted.contains(&id) {
            continue;
        }
        let mut session: Value = serde_json::from_str(&open_field(&row.get::<String, _>("session_json"), "sessions"))
            .map_err(|error| format!("conversation session registry decode failed: {error}"))?;
        {
            let memory = memory_mut(&mut session)?;
            memory
                .entry("recent".to_string())
                .or_insert_with(|| Value::Array(Vec::new()));
            memory
                .entry("summaries".to_string())
                .or_insert_with(|| Value::Array(Vec::new()));
        }
        externalize_transcript_metadata(&mut session, &lengths)?;
        // A row missing from the snapshot is restored as CLOSED, never as an open tab.
        //
        // This registry is a durability backstop: it exists so a conversation is never lost,
        // not so it is reopened. Which sessions are OPEN is the snapshot's call, and this row
        // is by definition absent from it. Resurrecting into "sessions" made absence mean
        // "the snapshot must be incomplete" when it usually means "the user closed this".
        //
        // `is_closed` cannot be trusted to tell those apart. Nothing ever deletes from this
        // table, and the flag is only set when a save happens to carry the session inside
        // `closedSessions` — and that array is produced by a *budgeted* serializer that drops
        // entries under quota pressure. So a closed session that got trimmed from one save
        // keeps is_closed = 0 forever and came back as an open tab on every single launch.
        //
        // Restoring it closed keeps the conversation fully recoverable from history while
        // never reopening a tab the user deliberately shut.
        let key = "closedSessions";
        object
            .get_mut(key)
            .and_then(Value::as_array_mut)
            .expect("session arrays are initialized")
            .push(session);
        appended += 1;
    }
    Ok(())
}

// sessionLoad 和写入之间另一个窗口可能已追加 Plan 事件。Next 的顺序写不能
// 落到 insert_event_tx 的旧版同序号覆盖分支，也不能把已删除会话的空操作当作成功。
async fn require_transcript_tail(
    tx: &mut Transaction<'_, Sqlite>,
    id: &str,
    expected: i64,
) -> Result<(), String> {
    let row = sqlx::query(
        "SELECT COUNT(*) AS n, COALESCE(MAX(sequence), -1) AS tail FROM conversation_transcript_events WHERE session_id = ?",
    )
    .bind(id)
    .fetch_one(&mut **tx)
    .await
    .map_err(|error| format!("conversation tail check failed: {error}"))?;
    if expected < 0
        || row.get::<i64, _>("n") != expected
        || row.get::<i64, _>("tail") != expected - 1
        || is_session_deleted_tx(tx, id).await?
    {
        return Err("会话历史已变更，请重新加载后再发送。".to_string());
    }
    Ok(())
}

#[tauri::command]
pub async fn conversation_transcript_append(
    app: AppHandle,
    session: Value,
    message: Value,
    sequence: i64,
    append_only: Option<bool>,
) -> Result<ConversationTranscriptAppend, String> {
    if sequence < 0 {
        return Err("conversation event sequence must be non-negative".to_string());
    }
    let pool = pool(&app).await?;
    append_transcript_event(&pool, session, message, sequence, append_only.unwrap_or(false)).await
}

async fn append_transcript_event(
    pool: &SqlitePool,
    session: Value,
    message: Value,
    sequence: i64,
    append_only: bool,
) -> Result<ConversationTranscriptAppend, String> {
    let id = session_id(&session)?;
    let now = now_millis();
    let mut tx = pool
        .begin()
        .await
        .map_err(|error| format!("conversation event transaction start failed: {error}"))?;
    if append_only {
        require_transcript_tail(&mut tx, &id, sequence).await?;
    } else if is_session_deleted_tx(&mut tx, &id).await? {
        tx.commit()
            .await
            .map_err(|error| format!("conversation event transaction commit failed: {error}"))?;
        return Ok(ConversationTranscriptAppend {
            session_id: id,
            sequence,
            segment: 0,
        });
    }
    upsert_session_tx(&mut tx, &session, session.get("closedAt").is_some(), now).await?;
    let segment = insert_event_tx(&mut tx, &id, sequence, &message, now).await?;
    tx.commit()
        .await
        .map_err(|error| format!("conversation event transaction commit failed: {error}"))?;
    Ok(ConversationTranscriptAppend {
        session_id: id,
        sequence,
        segment,
    })
}

async fn append_transcript_batch(
    pool: &SqlitePool,
    session: &Value,
    events: &[ConversationTranscriptEventInput],
) -> Result<ConversationTranscriptAppendBatch, String> {
    let id = session_id(session)?;
    for event in events {
        if event.sequence < 0 {
            return Err("conversation event sequence must be non-negative".to_string());
        }
    }
    if events.is_empty() {
        return Ok(ConversationTranscriptAppendBatch {
            session_id: id,
            appended: 0,
            last_sequence: -1,
            segment: 0,
        });
    }
    let now = now_millis();
    let mut tx = pool
        .begin()
        .await
        .map_err(|error| format!("conversation batch event transaction start failed: {error}"))?;
    if is_session_deleted_tx(&mut tx, &id).await? {
        tx.commit()
            .await
            .map_err(|error| format!("conversation batch event transaction commit failed: {error}"))?;
        return Ok(ConversationTranscriptAppendBatch {
            session_id: id,
            appended: 0,
            last_sequence: -1,
            segment: 0,
        });
    }
    upsert_session_tx(&mut tx, session, session.get("closedAt").is_some(), now).await?;
    let mut last_sequence = -1_i64;
    let mut last_segment = 0_i64;
    for event in events {
        last_segment = insert_event_tx(&mut tx, &id, event.sequence, &event.message, now).await?;
        last_sequence = event.sequence;
    }
    tx.commit()
        .await
        .map_err(|error| format!("conversation batch event transaction commit failed: {error}"))?;
    Ok(ConversationTranscriptAppendBatch {
        session_id: id,
        appended: events.len(),
        last_sequence,
        segment: last_segment,
    })
}

#[tauri::command]
pub async fn conversation_transcript_append_batch(
    app: AppHandle,
    session: Value,
    events: Vec<ConversationTranscriptEventInput>,
) -> Result<ConversationTranscriptAppendBatch, String> {
    let started = Instant::now();
    let diag_dir = app.path().app_data_dir().ok();
    let payload_bytes: usize = events
        .iter()
        .map(|ev| serde_json::to_vec(&ev.message).map_or(0, |b| b.len()))
        .sum();
    let pool = match pool(&app).await {
        Ok(p) => p,
        Err(err) => {
            record_archive_error(
                diag_dir.as_deref(),
                "conversation_transcript_append_batch",
                "journal",
                "pool_open",
                &err,
                payload_bytes,
                1,
                started.elapsed().as_millis() as u64,
            );
            return Err(err);
        }
    };
    match append_transcript_batch(&pool, &session, &events).await {
        Ok(res) => Ok(res),
        Err(err) => {
            record_archive_error(
                diag_dir.as_deref(),
                "conversation_transcript_append_batch",
                "journal",
                "journal_append",
                &err,
                payload_bytes,
                1,
                started.elapsed().as_millis() as u64,
            );
            Err(err)
        }
    }
}

async fn fork_session(
    pool: &SqlitePool,
    source_id: &str,
    session: &Value,
) -> Result<ConversationSessionFork, String> {
    let src = validate_session_id(source_id)?.to_string();
    let dst = session_id(session)?;
    if src == dst {
        return Err("conversation fork target must differ from source".to_string());
    }
    let now = now_millis();
    let mut tx = pool
        .begin()
        .await
        .map_err(|error| format!("conversation fork transaction start failed: {error}"))?;
    if is_session_deleted_tx(&mut tx, &dst).await? {
        return Err(format!("conversation fork target {dst} is deleted"));
    }
    let is_closed = session.get("closedAt").is_some();
    upsert_session_tx(&mut tx, session, is_closed, now).await?;

    // Clear any prior rows on dst so retries stay idempotent.
    sqlx::query("DELETE FROM conversation_rendered WHERE session_id = ?")
        .bind(&dst)
        .execute(&mut *tx)
        .await
        .map_err(|error| format!("conversation fork rendered cleanup failed: {error}"))?;
    sqlx::query("DELETE FROM conversation_transcript_content_chunks WHERE session_id = ?")
        .bind(&dst)
        .execute(&mut *tx)
        .await
        .map_err(|error| format!("conversation fork chunk cleanup failed: {error}"))?;
    sqlx::query("DELETE FROM conversation_transcript_events WHERE session_id = ?")
        .bind(&dst)
        .execute(&mut *tx)
        .await
        .map_err(|error| format!("conversation fork event cleanup failed: {error}"))?;
    sqlx::query("DELETE FROM conversation_transcript_segments WHERE session_id = ?")
        .bind(&dst)
        .execute(&mut *tx)
        .await
        .map_err(|error| format!("conversation fork segment cleanup failed: {error}"))?;

    let source_count = sqlx::query_scalar::<_, i64>(
        "SELECT COUNT(*) FROM conversation_transcript_events WHERE session_id = ?",
    )
    .bind(&src)
    .fetch_one(&mut *tx)
    .await
    .map_err(|error| format!("conversation fork source count failed: {error}"))?;

    let requested_checkpoint = session
        .get("memory")
        .and_then(|memory| memory.get("transcriptCheckpoint"))
        .and_then(Value::as_i64);
    let cutoff = requested_checkpoint.filter(|&cp| cp > 0 && cp < source_count);

    sqlx::query(
        "INSERT INTO conversation_transcript_segments (session_id, segment_no, start_sequence, end_sequence, event_count, byte_len, sealed, checksum, created_at, updated_at) \
         SELECT ?, segment_no, start_sequence, end_sequence, event_count, byte_len, sealed, checksum, ?, ? \
         FROM conversation_transcript_segments WHERE session_id = ?",
    )
    .bind(&dst)
    .bind(now)
    .bind(now)
    .bind(&src)
    .execute(&mut *tx)
    .await
    .map_err(|error| format!("conversation fork segment copy failed: {error}"))?;

    let copied_events = if let Some(limit) = cutoff {
        let affected = sqlx::query(
            "INSERT INTO conversation_transcript_events (session_id, sequence, segment_no, payload, checksum, byte_len, large_content, content_len, created_at) \
             SELECT ?, sequence, segment_no, payload, checksum, byte_len, large_content, content_len, created_at \
             FROM conversation_transcript_events WHERE session_id = ? AND sequence < ?",
        )
        .bind(&dst)
        .bind(&src)
        .bind(limit)
        .execute(&mut *tx)
        .await
        .map_err(|error| format!("conversation fork event copy failed: {error}"))?
        .rows_affected();
        sqlx::query(
            "INSERT INTO conversation_transcript_content_chunks (session_id, sequence, chunk_no, content, checksum, byte_len) \
             SELECT ?, sequence, chunk_no, content, checksum, byte_len \
             FROM conversation_transcript_content_chunks WHERE session_id = ? AND sequence < ?",
        )
        .bind(&dst)
        .bind(&src)
        .bind(limit)
        .execute(&mut *tx)
        .await
        .map_err(|error| format!("conversation fork chunk copy failed: {error}"))?;
        affected
    } else {
        let affected = sqlx::query(
            "INSERT INTO conversation_transcript_events (session_id, sequence, segment_no, payload, checksum, byte_len, large_content, content_len, created_at) \
             SELECT ?, sequence, segment_no, payload, checksum, byte_len, large_content, content_len, created_at \
             FROM conversation_transcript_events WHERE session_id = ?",
        )
        .bind(&dst)
        .bind(&src)
        .execute(&mut *tx)
        .await
        .map_err(|error| format!("conversation fork event copy failed: {error}"))?
        .rows_affected();
        sqlx::query(
            "INSERT INTO conversation_transcript_content_chunks (session_id, sequence, chunk_no, content, checksum, byte_len) \
             SELECT ?, sequence, chunk_no, content, checksum, byte_len \
             FROM conversation_transcript_content_chunks WHERE session_id = ?",
        )
        .bind(&dst)
        .bind(&src)
        .execute(&mut *tx)
        .await
        .map_err(|error| format!("conversation fork chunk copy failed: {error}"))?;
        affected
    };

    let copied_rendered = if let Some(limit) = cutoff {
        sqlx::query(
            "INSERT INTO conversation_rendered (session_id, first_sequence, last_sequence, payload, checksum, byte_len, updated_at) \
             SELECT ?, first_sequence, last_sequence, payload, checksum, byte_len, ? \
             FROM conversation_rendered WHERE session_id = ? AND last_sequence < ?",
        )
        .bind(&dst)
        .bind(now)
        .bind(&src)
        .bind(limit)
        .execute(&mut *tx)
        .await
        .map_err(|error| format!("conversation fork rendered copy failed: {error}"))?
        .rows_affected()
    } else {
        sqlx::query(
            "INSERT INTO conversation_rendered (session_id, first_sequence, last_sequence, payload, checksum, byte_len, updated_at) \
             SELECT ?, first_sequence, last_sequence, payload, checksum, byte_len, ? \
             FROM conversation_rendered WHERE session_id = ?",
        )
        .bind(&dst)
        .bind(now)
        .bind(&src)
        .execute(&mut *tx)
        .await
        .map_err(|error| format!("conversation fork rendered copy failed: {error}"))?
        .rows_affected()
    };

    if cutoff.is_some() || copied_events == 0 {
        refresh_segments_after_truncate_tx(&mut tx, &dst, now).await?;
    }

    let copied_events_i64 = i64::try_from(copied_events).unwrap_or(i64::MAX);
    let copied_rendered_i64 = i64::try_from(copied_rendered).unwrap_or(i64::MAX);
    let mut updated_session = session.clone();
    if let Ok(memory) = memory_mut(&mut updated_session) {
        memory.insert("transcript".to_string(), Value::Array(Vec::new()));
        memory.insert(
            "transcriptCheckpoint".to_string(),
            Value::from(copied_events_i64),
        );
    }
    upsert_session_tx(&mut tx, &updated_session, is_closed, now).await?;

    tx.commit()
        .await
        .map_err(|error| format!("conversation fork transaction commit failed: {error}"))?;

    Ok(ConversationSessionFork {
        source_id: src,
        session_id: dst,
        copied_events: copied_events_i64,
        copied_rendered: copied_rendered_i64,
    })
}

#[tauri::command]
pub async fn conversation_session_fork(
    app: AppHandle,
    source_id: String,
    session: Value,
) -> Result<ConversationSessionFork, String> {
    let pool = pool(&app).await?;
    fork_session(&pool, &source_id, &session).await
}

#[tauri::command]
pub async fn conversation_transcript_load(
    app: AppHandle,
    session_id: String,
) -> Result<ConversationTranscriptLoad, String> {
    let id = session_id.trim();
    if id.is_empty() || id.len() > 160 {
        return Err("conversation transcript load arguments are invalid".to_string());
    }
    let pool = pool(&app).await?;
    let messages = session_transcript(&pool, id).await?;
    Ok(ConversationTranscriptLoad {
        session_id: id.to_string(),
        length: checked_i64(messages.len()),
        messages,
    })
}

#[tauri::command]
pub async fn conversation_transcript_window(
    app: AppHandle,
    session_id: String,
    start: i64,
    limit: i64,
) -> Result<ConversationTranscriptWindow, String> {
    let id = session_id.trim();
    if id.is_empty() || id.len() > 160 || start < 0 {
        return Err("conversation transcript window arguments are invalid".to_string());
    }
    let pool = pool(&app).await?;
    transcript_window(&pool, id, start, limit).await
}

#[tauri::command]
pub async fn conversation_transcript_content_slice(
    app: AppHandle,
    session_id: String,
    sequence: i64,
    offset: i64,
    limit: i64,
) -> Result<ConversationTranscriptContentSlice, String> {
    let id = session_id.trim();
    if id.is_empty() || id.len() > 160 || sequence < 0 || offset < 0 {
        return Err("conversation transcript content slice arguments are invalid".to_string());
    }
    let pool = pool(&app).await?;
    transcript_content_slice(&pool, id, sequence, offset, limit).await
}

#[tauri::command]
pub async fn conversation_transcript_truncate(
    app: AppHandle,
    session_id: String,
    length: i64,
    expected_length: Option<i64>,
    preserve_plan: Option<bool>,
) -> Result<ConversationTranscriptTruncate, String> {
    let id = session_id.trim();
    if id.is_empty() || id.len() > 160 || length < 0 {
        return Err("conversation transcript truncate arguments are invalid".to_string());
    }
    let pool = pool(&app).await?;
    truncate_transcript(&pool, id, length, expected_length, preserve_plan.unwrap_or(false)).await
}

async fn truncate_transcript(
    pool: &SqlitePool,
    id: &str,
    length: i64,
    expected_length: Option<i64>,
    preserve_plan: bool,
) -> Result<ConversationTranscriptTruncate, String> {
    let now = now_millis();
    let mut tx = pool
        .begin()
        .await
        .map_err(|error| format!("conversation truncate transaction start failed: {error}"))?;
    if let Some(expected) = expected_length {
        if length > expected {
            return Err("conversation truncate past tail".to_string());
        }
        require_transcript_tail(&mut tx, id, expected).await?;
    } else if preserve_plan {
        return Err("missing conversation checkpoint".to_string());
    }
    invalidate_rendered_tx(&mut tx, id, length).await?;
    sqlx::query(
        "DELETE FROM conversation_transcript_content_chunks WHERE session_id = ? AND sequence >= ?",
    )
    .bind(id)
    .bind(length)
    .execute(&mut *tx)
    .await
    .map_err(|error| format!("conversation transcript content truncate failed: {error}"))?;
    let deleted = sqlx::query(
        "DELETE FROM conversation_transcript_events WHERE session_id = ? AND sequence >= ?",
    )
    .bind(id)
    .bind(length)
    .execute(&mut *tx)
    .await
    .map_err(|error| format!("conversation transcript truncate failed: {error}"))?
    .rows_affected();
    refresh_segments_after_truncate_tx(&mut tx, id, now).await?;
    // 重试可能截掉唯一的只读证据。必须与截断一起提交，崩溃也不能留下可写的半截历史。
    let length = if preserve_plan {
        let marker = json!({"role":"system","content":"","_ideMeta":{"kind":"plan_read_only"}});
        insert_event_tx(&mut tx, id, length, &marker, now).await?;
        length + 1
    } else {
        length
    };
    tx.commit()
        .await
        .map_err(|error| format!("conversation truncate transaction commit failed: {error}"))?;
    Ok(ConversationTranscriptTruncate {
        session_id: id.to_string(),
        length,
        removed: deleted,
    })
}

/// 会话清单里的一行。**故意只带列表要用的那点东西**，不带 recent/transcript。
///
/// 存在的理由：`conversation_sessions` 表永不删除，每个开过的会话都在里面；但快照里的
/// `closedSessions` 数组在 Rust 侧封顶 200、到了前端又被 `.slice(0, 80)` 砍一刀，
/// 于是「关掉的会话过一阵就从 /sessions 里消失了」——数据还在，只是清单看不见。
///
/// 把清单和负载分开：一行索引几十字节，全量返回也不贵；真要恢复某个会话时再按 id
/// 去取它的完整 JSON（conversation_session_load）。
#[derive(serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ConversationIndexRow {
    pub session_id: String,
    pub name: String,
    pub project: String,
    pub mode: String,
    pub created: i64,
    pub closed_at: i64,
    pub updated_at: i64,
    pub is_closed: bool,
    pub total_turns: i64,
    /// 最后一条消息的开头，够在列表里认出是哪段对话就行。
    pub preview: String,
}

/// 从 session_json 里抠出清单需要的字段。抠不到就给空值——**绝不因为某一条解析不出来
/// 就让整个清单少一行**，那正是现在这个 bug 的形状。
fn index_row_from_json(session_id: String, raw: &str, is_closed: bool, updated_at: i64) -> ConversationIndexRow {
    let v: Value = serde_json::from_str(raw).unwrap_or(Value::Null);
    let get_str = |k: &str| v.get(k).and_then(|x| x.as_str()).unwrap_or("").to_string();
    let get_i64 = |k: &str| v.get(k).and_then(|x| x.as_i64()).unwrap_or(0);
    let memory = v.get("memory");
    let total_turns = memory
        .and_then(|m| m.get("totalTurns"))
        .and_then(|x| x.as_i64())
        .unwrap_or_else(|| {
            memory
                .and_then(|m| m.get("transcript"))
                .and_then(|x| x.as_array())
                .map(|a| a.len() as i64)
                .unwrap_or(0)
        });
    // 预览取 recent 的最后一条；content 可能是字符串，也可能是分块数组。
    let preview = memory
        .and_then(|m| m.get("recent"))
        .and_then(|x| x.as_array())
        .and_then(|a| a.last())
        .map(|msg| {
            let c = msg.get("content");
            let text = match c {
                Some(Value::String(s)) => s.clone(),
                Some(Value::Array(parts)) => parts
                    .iter()
                    .filter_map(|p| p.get("text").and_then(|t| t.as_str()))
                    .collect::<Vec<_>>()
                    .join(" "),
                _ => String::new(),
            };
            text.chars().take(160).collect::<String>()
        })
        .unwrap_or_default();
    ConversationIndexRow {
        session_id,
        name: get_str("name"),
        project: get_str("project"),
        mode: get_str("mode"),
        created: get_i64("created"),
        closed_at: get_i64("closedAt"),
        updated_at,
        is_closed,
        total_turns,
        preview,
    }
}

/// 全部会话的轻量清单，最近更新的排前面。
///
/// 不设上限：一行只有几十到两百字节，一万条也就一两 MB，而且只在打开 /sessions 时取一次。
/// 真正贵的是转录，那个留在 conversation_transcript_events 里按需取。
#[tauri::command]
pub async fn conversation_sessions_index(
    app: AppHandle,
) -> Result<Vec<ConversationIndexRow>, String> {
    let pool = pool(&app).await?;
    let rows = sqlx::query(
        "SELECT session_id, session_json, is_closed, updated_at FROM conversation_sessions ORDER BY updated_at DESC",
    )
    .fetch_all(&pool)
    .await
    .map_err(|error| format!("conversation session index load failed: {error}"))?;
    Ok(rows
        .into_iter()
        .map(|row| {
            let id: String = row.get("session_id");
            let raw: String = open_field(&row.get::<String, _>("session_json"), "sessions");
            let closed: i64 = row.get("is_closed");
            let updated: i64 = row.get("updated_at");
            index_row_from_json(id, &raw, closed != 0, updated)
        })
        .collect())
}

/// 按 id 取回一个会话的完整 JSON（清单里点进去要恢复时才调）。
#[tauri::command]
pub async fn conversation_session_load(
    app: AppHandle,
    session_id: String,
) -> Result<Option<Value>, String> {
    let pool = pool(&app).await?;
    let row = sqlx::query("SELECT session_json FROM conversation_sessions WHERE session_id = ?")
        .bind(&session_id)
        .fetch_optional(&pool)
        .await
        .map_err(|error| format!("conversation session load failed: {error}"))?;
    let Some(row) = row else { return Ok(None) };
    let raw: String = open_field_checked(&row.get::<String, _>("session_json"), "sessions")
        .map_err(|error| format!("conversation session decrypt failed: {error}"))?;
    let mut value: Value = serde_json::from_str(&raw)
        .map_err(|error| format!("conversation session decode failed: {error}"))?;
    // 和快照回填走同一套：把转录长度信息补上，前端才知道要不要按需拉取。
    let lengths = transcript_lengths(&pool).await?;
    externalize_transcript_metadata(&mut value, &lengths)?;
    Ok(Some(value))
}

fn extract_message_text(message: &Value) -> String {
    match message.get("content") {
        Some(Value::String(s)) => s.clone(),
        Some(Value::Array(parts)) => parts
            .iter()
            .filter_map(|part| {
                part.get("text")
                    .and_then(Value::as_str)
                    .or_else(|| part.get("content").and_then(Value::as_str))
            })
            .collect::<Vec<_>>()
            .join(" "),
        _ => String::new(),
    }
}

fn build_search_snippet(text: &str, terms: &[String], max_chars: usize) -> String {
    let collapsed = text.split_whitespace().collect::<Vec<_>>().join(" ");
    let chars: Vec<char> = collapsed.chars().collect();
    if chars.is_empty() {
        return String::new();
    }
    let mut lower = String::with_capacity(collapsed.len());
    let mut byte_to_char: Vec<usize> = Vec::with_capacity(collapsed.len());
    for (ci, ch) in chars.iter().enumerate() {
        for lc in ch.to_lowercase() {
            let mut buf = [0u8; 4];
            let encoded = lc.encode_utf8(&mut buf);
            lower.push_str(encoded);
            byte_to_char.extend(std::iter::repeat(ci).take(encoded.len()));
        }
    }
    let first_char = terms
        .iter()
        .filter_map(|term| lower.find(term.as_str()))
        .min()
        .and_then(|byte_pos| byte_to_char.get(byte_pos).copied())
        .unwrap_or(0);
    if chars.len() <= max_chars {
        return collapsed;
    }
    let half = max_chars / 3;
    let start = first_char.saturating_sub(half);
    let end = (start + max_chars).min(chars.len());
    let start = end.saturating_sub(max_chars);
    let body: String = chars[start..end].iter().collect();
    match (start > 0, end < chars.len()) {
        (true, true) => format!("…{body}…"),
        (true, false) => format!("…{body}"),
        (false, true) => format!("{body}…"),
        (false, false) => body,
    }
}

fn message_matches_terms(message: &Value, terms: &[String]) -> Option<(String, String)> {
    let role = message.get("role").and_then(Value::as_str).unwrap_or("");
    // 前端 sessions search 格式化器只按 assistant/user 展示「智能体说/用户说」，
    // 跳过 tool/system 避免把工具原始输出误标成用户发言。
    if !matches!(role, "user" | "assistant") {
        return None;
    }
    let text = extract_message_text(message);
    if text.trim().is_empty() {
        return None;
    }
    let lower = text.to_lowercase();
    if terms.iter().all(|term| lower.contains(term.as_str())) {
        let snippet = build_search_snippet(&text, terms, SEARCH_SNIPPET_CHARS);
        Some((role.to_string(), snippet))
    } else {
        None
    }
}

/// 在已打开的会话库中按多词 AND 语义检索最近 300 个未删除会话的 user/assistant 消息。
///
/// 以前 `openlumind_compat::conversation_search` 直接读裸 SQLite 文件前 16 MiB 做字节匹配，
/// 一方面读不了 `local_crypto` 加密字段，另一方面只返回一条缺 `sessionId`/`index`/`name` 的假命中，
/// 导致前端 `sessions search` 拼出 `undefined`。这里直接走 `conversation_store` 解密并精确返回
/// 前端消费的完整结构，同时区分「没找到」与「会话不可读/消息缺失」。
async fn search_conversations(
    pool: &SqlitePool,
    query: &str,
    limit: usize,
) -> Result<ConversationSearchResult, String> {
    let terms: Vec<String> = query
        .split_whitespace()
        .map(|term| term.to_lowercase())
        .filter(|term| !term.is_empty())
        .collect();
    if terms.is_empty() {
        return Ok(ConversationSearchResult {
            hits: Vec::new(),
            searched: 0,
            unreadable: 0,
            missing: 0,
        });
    }
    let cap = limit.clamp(1, SEARCH_MAX_LIMIT);
    let session_rows = sqlx::query(
        "SELECT s.session_id, s.session_json, s.is_closed, s.updated_at \
         FROM conversation_sessions s \
         LEFT JOIN conversation_deleted_sessions d ON d.session_id = s.session_id \
         WHERE d.session_id IS NULL \
         ORDER BY s.updated_at DESC \
         LIMIT ?",
    )
    .bind(SEARCH_MAX_SESSIONS)
    .fetch_all(pool)
    .await
    .map_err(|error| format!("conversation search session scan failed: {error}"))?;

    let mut hits = Vec::new();
    let mut searched = 0usize;
    let mut unreadable = 0usize;
    let mut missing = 0usize;

    for row in session_rows {
        if hits.len() >= cap {
            break;
        }
        let session_id: String = row.get("session_id");
        let raw_json: String = open_field(&row.get::<String, _>("session_json"), "sessions");
        let Ok(session_val) = serde_json::from_str::<Value>(&raw_json) else {
            unreadable += 1;
            continue;
        };
        let closed = row.get::<i64, _>("is_closed") != 0;
        let updated_at = row.get::<i64, _>("updated_at");
        let name = session_val
            .get("name")
            .and_then(Value::as_str)
            .unwrap_or("")
            .to_string();
        let project = session_val
            .get("project")
            .and_then(Value::as_str)
            .unwrap_or("")
            .to_string();
        searched += 1;

        let event_rows = sqlx::query(
            "SELECT sequence, payload, checksum, large_content, content_len \
             FROM conversation_transcript_events \
             WHERE session_id = ? \
             ORDER BY sequence DESC",
        )
        .bind(&session_id)
        .fetch_all(pool)
        .await
        .map_err(|error| format!("conversation search transcript scan failed: {error}"))?;

        if event_rows.is_empty() {
            // 兼容尚未迁移到事件表的旧内联 transcript 会话。
            let inline = transcript(&session_val);
            for (seq, message) in inline.iter().enumerate().rev() {
                if hits.len() >= cap {
                    break;
                }
                if let Some((role, snippet)) = message_matches_terms(message, &terms) {
                    hits.push(ConversationSearchHit {
                        session_id: session_id.clone(),
                        name: name.clone(),
                        project: project.clone(),
                        updated_at,
                        closed,
                        role,
                        snippet,
                        index: checked_i64(seq),
                    });
                }
            }
            continue;
        }

        for event in event_rows {
            if hits.len() >= cap {
                break;
            }
            let sequence = event.get::<i64, _>("sequence");
            let message = match event_message(
                pool,
                &session_id,
                sequence,
                event.get("payload"),
                event.get("checksum"),
                event.get::<i64, _>("large_content") != 0,
                event.get("content_len"),
                false,
            )
            .await
            {
                Ok(msg) => msg,
                Err(_) => {
                    missing += 1;
                    continue;
                }
            };
            if let Some((role, snippet)) = message_matches_terms(&message, &terms) {
                hits.push(ConversationSearchHit {
                    session_id: session_id.clone(),
                    name: name.clone(),
                    project: project.clone(),
                    updated_at,
                    closed,
                    role,
                    snippet,
                    index: sequence,
                });
            }
        }
    }

    Ok(ConversationSearchResult {
        hits,
        searched,
        unreadable,
        missing,
    })
}

/// 在指定数据目录下搜索（不存在库文件时直接返回空，不建库、不回退到别的 profile）。
#[cfg(test)]
async fn search_conversations_in_dir(
    dir: &std::path::Path,
    query: &str,
    limit: usize,
) -> Result<ConversationSearchResult, String> {
    let database = dir.join("conversations.sqlite3");
    if !database.exists() {
        return Ok(ConversationSearchResult {
            hits: Vec::new(),
            searched: 0,
            unreadable: 0,
            missing: 0,
        });
    }
    let pool = open_pool_in_dir(dir).await?;
    let res = search_conversations(&pool, query, limit).await;
    pool.close().await;
    res
}

/// 跨历史会话全文搜索（供前端 `sessions search` 调用）。
#[tauri::command]
pub async fn conversation_search(
    app: AppHandle,
    query: String,
    limit: Option<i64>,
) -> Result<ConversationSearchResult, String> {
    let pool = pool(&app).await?;
    let cap = usize::try_from(limit.unwrap_or(SEARCH_DEFAULT_LIMIT).clamp(1, SEARCH_MAX_LIMIT as i64))
        .unwrap_or(SEARCH_DEFAULT_LIMIT as usize);
    search_conversations(&pool, &query, cap).await
}

fn validate_session_id(session_id: &str) -> Result<&str, String> {
    let id = session_id.trim();
    if id.is_empty() || id.len() > 160 {
        return Err("conversation session id is invalid".to_string());
    }
    Ok(id)
}

async fn deleted_session_ids(pool: &SqlitePool) -> Result<Vec<String>, String> {
    let rows = sqlx::query(
        "SELECT session_id FROM conversation_deleted_sessions ORDER BY deleted_at DESC, session_id ASC",
    )
    .fetch_all(pool)
    .await
    .map_err(|error| format!("conversation deleted sessions load failed: {error}"))?;
    Ok(rows
        .into_iter()
        .map(|row| row.get::<String, _>("session_id"))
        .collect())
}

async fn deleted_session_set_tx(
    tx: &mut Transaction<'_, Sqlite>,
) -> Result<HashSet<String>, String> {
    let rows = sqlx::query("SELECT session_id FROM conversation_deleted_sessions")
        .fetch_all(&mut **tx)
        .await
        .map_err(|error| format!("conversation deleted sessions read failed: {error}"))?;
    Ok(rows
        .into_iter()
        .map(|row| row.get::<String, _>("session_id"))
        .collect())
}

pub(crate) async fn is_session_deleted_tx(
    tx: &mut Transaction<'_, Sqlite>,
    id: &str,
) -> Result<bool, String> {
    let exists = sqlx::query_scalar::<_, i64>(
        "SELECT 1 FROM conversation_deleted_sessions WHERE session_id = ? LIMIT 1",
    )
    .bind(id)
    .fetch_optional(&mut **tx)
    .await
    .map_err(|error| format!("conversation deleted session check failed: {error}"))?
    .is_some();
    Ok(exists)
}

fn scrub_deleted_sessions_from_snapshot(snapshot: &mut Value, deleted: &HashSet<String>) -> bool {
    if deleted.is_empty() {
        return false;
    }
    let Some(object) = snapshot.as_object_mut() else {
        return false;
    };
    let is_deleted_entry = |entry: &Value| {
        entry
            .get("id")
            .and_then(Value::as_str)
            .map(str::trim)
            .is_some_and(|id| deleted.contains(id))
    };
    let mut changed = false;
    let active_idx = object
        .get("activeIdx")
        .and_then(Value::as_i64)
        .unwrap_or(0);
    if let Some(sessions) = object.get_mut("sessions").and_then(Value::as_array_mut) {
        let before = sessions.len();
        let active_usize = usize::try_from(active_idx.max(0)).unwrap_or(0).min(before);
        let removed_before_active = sessions[..active_usize]
            .iter()
            .filter(|entry| is_deleted_entry(entry))
            .count();
        sessions.retain(|entry| !is_deleted_entry(entry));
        if sessions.len() != before {
            changed = true;
            let new_len = sessions.len();
            let adjusted = if new_len == 0 {
                0_i64
            } else {
                let shifted = active_idx.saturating_sub(checked_i64(removed_before_active));
                shifted.clamp(0, checked_i64(new_len - 1))
            };
            object.insert("activeIdx".to_string(), Value::from(adjusted));
        }
    }
    if let Some(closed) = object.get_mut("closedSessions").and_then(Value::as_array_mut) {
        let before = closed.len();
        closed.retain(|entry| !is_deleted_entry(entry));
        if closed.len() != before {
            changed = true;
        }
    }
    changed
}

async fn scrub_deleted_session_from_snapshots_tx(
    tx: &mut Transaction<'_, Sqlite>,
    id: &str,
) -> Result<(), String> {
    let mut target = HashSet::with_capacity(1);
    target.insert(id.to_string());

    let states = sqlx::query("SELECT scope, payload, checksum FROM conversation_state")
        .fetch_all(&mut **tx)
        .await
        .map_err(|error| format!("conversation state scrub read failed: {error}"))?;
    for row in states {
        let scope: String = row.get("scope");
        let Some(mut snapshot) = decode_snapshot(row.get("payload"), row.get("checksum")) else {
            continue;
        };
        if !scrub_deleted_sessions_from_snapshot(&mut snapshot, &target) {
            continue;
        }
        let plain = serde_json::to_string(&snapshot)
            .map_err(|error| format!("conversation state scrub serialization failed: {error}"))?;
        let digest = checksum(&plain);
        let bytes = checked_i64(plain.len());
        let sealed = seal_field(&plain, "state")?;
        sqlx::query(
            "UPDATE conversation_state SET payload = ?, checksum = ?, byte_len = ? WHERE scope = ?",
        )
        .bind(&sealed)
        .bind(&digest)
        .bind(bytes)
        .bind(&scope)
        .execute(&mut **tx)
        .await
        .map_err(|error| format!("conversation state scrub write failed: {error}"))?;
    }

    let backups =
        sqlx::query("SELECT scope, revision, payload, checksum FROM conversation_state_history")
            .fetch_all(&mut **tx)
            .await
            .map_err(|error| format!("conversation backup scrub read failed: {error}"))?;
    for row in backups {
        let scope: String = row.get("scope");
        let revision: i64 = row.get("revision");
        let Some(mut snapshot) = decode_snapshot(row.get("payload"), row.get("checksum")) else {
            continue;
        };
        if !scrub_deleted_sessions_from_snapshot(&mut snapshot, &target) {
            continue;
        }
        let plain = serde_json::to_string(&snapshot)
            .map_err(|error| format!("conversation backup scrub serialization failed: {error}"))?;
        let digest = checksum(&plain);
        let bytes = checked_i64(plain.len());
        let sealed = seal_field(&plain, "state")?;
        sqlx::query(
            "UPDATE conversation_state_history SET payload = ?, checksum = ?, byte_len = ? WHERE scope = ? AND revision = ?",
        )
        .bind(&sealed)
        .bind(&digest)
        .bind(bytes)
        .bind(&scope)
        .bind(revision)
        .execute(&mut **tx)
        .await
        .map_err(|error| format!("conversation backup scrub write failed: {error}"))?;
    }
    Ok(())
}

pub(crate) async fn delete_session(
    pool: &SqlitePool,
    session_id: &str,
) -> Result<ConversationSessionDelete, String> {
    let id = validate_session_id(session_id)?;
    let now = now_millis();
    let mut tx = pool
        .begin()
        .await
        .map_err(|error| format!("conversation delete transaction start failed: {error}"))?;
    sqlx::query(
        "INSERT INTO conversation_deleted_sessions (session_id, deleted_at) VALUES (?, ?) ON CONFLICT(session_id) DO UPDATE SET deleted_at = excluded.deleted_at",
    )
    .bind(id)
    .bind(now)
    .execute(&mut *tx)
    .await
    .map_err(|error| format!("conversation delete tombstone write failed: {error}"))?;
    // 级联删除会抹去尚未核查的副作用，换会话即可重复执行。
    let has_runs: bool = sqlx::query_scalar(
        "SELECT EXISTS(SELECT 1 FROM sqlite_master WHERE type='table' AND name='agent_runs')"
    ).fetch_one(&mut *tx).await.map_err(|e| e.to_string())?;
    if has_runs {
        let pending: i64 = sqlx::query_scalar(
            "SELECT EXISTS(SELECT 1 FROM agent_runs r JOIN agent_steps s ON s.run_id=r.run_id
              WHERE r.session_id=? AND substr(r.run_id,1,3)='wf_' AND s.state IN ('intent','unknown'))"
        ).bind(id).fetch_one(&mut *tx).await.map_err(|e| e.to_string())?;
        if pending != 0 { return Err("RESULT_UNKNOWN: 请先核查未决操作".into()); }
    }
    // 清单表没有外键（它可能先于首条转录写入），删除会话时显式级联。
    sqlx::query("DELETE FROM conversation_checklist_steps WHERE session_id = ?")
        .bind(id)
        .execute(&mut *tx)
        .await
        .map_err(|error| format!("conversation checklist delete failed: {error}"))?;
    let removed = sqlx::query("DELETE FROM conversation_sessions WHERE session_id = ?")
        .bind(id)
        .execute(&mut *tx)
        .await
        .map_err(|error| format!("conversation session delete failed: {error}"))?
        .rows_affected()
        > 0;
    scrub_deleted_session_from_snapshots_tx(&mut tx, id).await?;
    tx.commit()
        .await
        .map_err(|error| format!("conversation delete transaction commit failed: {error}"))?;
    Ok(ConversationSessionDelete {
        session_id: id.to_string(),
        deleted: removed,
    })
}

/// 永久删除单个会话：级联删除转录/分段/大块/渲染快照，写入墓碑并清理持久化快照中的残留。
#[tauri::command]
pub async fn conversation_session_delete(
    app: AppHandle,
    session_id: String,
) -> Result<ConversationSessionDelete, String> {
    let pool = pool(&app).await?;
    let result = delete_session(&pool, &session_id).await?;
    let _ = crate::stream_draft::stream_draft_clear(app, result.session_id.clone());
    Ok(result)
}

/// 返回已删除会话的墓碑 ID 列表，供前端启动恢复时过滤旧镜像，避免已删对话复活。
#[tauri::command]
pub async fn conversation_deleted_sessions(app: AppHandle) -> Result<Vec<String>, String> {
    let pool = pool(&app).await?;
    deleted_session_ids(&pool).await
}

fn window_scope(label: &str) -> Result<String, String> {
    let trimmed = label.trim();
    if trimmed.is_empty()
        || trimmed.len() > 120
        || !trimmed
            .chars()
            .all(|c| c.is_ascii_alphanumeric() || matches!(c, '.' | '_' | '-' | ':'))
    {
        return Err("conversation window label is invalid".to_string());
    }
    Ok(format!("window:{trimmed}"))
}

async fn hydrate_window_snapshot(pool: &SqlitePool, snapshot: &mut Value) -> Result<(), String> {
    let deleted: HashSet<String> = deleted_session_ids(pool).await?.into_iter().collect();
    scrub_deleted_sessions_from_snapshot(snapshot, &deleted);
    let lengths = transcript_lengths(pool).await?;
    for key in ["sessions", "closedSessions"] {
        if let Some(entries) = snapshot.get_mut(key).and_then(Value::as_array_mut) {
            for session in entries {
                externalize_transcript_metadata(session, &lengths)?;
            }
        }
    }
    let object = snapshot
        .as_object_mut()
        .ok_or_else(|| "conversation snapshot must be an object".to_string())?;
    object
        .entry("sessions")
        .or_insert_with(|| Value::Array(Vec::new()));
    object
        .entry("closedSessions")
        .or_insert_with(|| Value::Array(Vec::new()));
    Ok(())
}

struct PreparedSessionUpsert {
    session_id: String,
    sealed_json: String,
    is_closed: bool,
    metadata_checksum: String,
}

struct InlineTranscriptWrite {
    session_id: String,
    messages: Vec<Value>,
}

struct BehindCheckpointCheck {
    array_key: &'static str,
    index: usize,
    session_id: String,
    is_closed: bool,
    checkpoint: i64,
    offset: i64,
    messages: Vec<Value>,
}

struct PreparedSnapshotSave {
    snapshot: Value,
    payload_plain: String,
    digest: String,
    bytes: usize,
    sealed_payload: Option<String>,
    upserts: Vec<PreparedSessionUpsert>,
    inline_transcripts: Vec<InlineTranscriptWrite>,
    behind_checks: Vec<BehindCheckpointCheck>,
    unchanged_fast_path: Option<i64>,
}

fn seal_session_metadata(session: &Value, is_closed: bool) -> Result<(String, String, String), String> {
    let id = session_id(session)?;
    let mut metadata = session.clone();
    if let Ok(memory) = memory_mut(&mut metadata) {
        memory.remove("transcript");
    }
    let payload = serde_json::to_string(&metadata)
        .map_err(|error| format!("conversation session metadata serialization failed: {error}"))?;
    let meta_checksum = checksum(&payload);
    let sealed = seal_field(&payload, "sessions")?;
    let _ = is_closed;
    Ok((id, meta_checksum, sealed))
}

fn prepare_session_metadata_digest(session: &Value) -> Result<(String, String, String), String> {
    let id = session_id(session)?;
    let mut metadata = session.clone();
    if let Ok(memory) = memory_mut(&mut metadata) {
        memory.remove("transcript");
    }
    let payload = serde_json::to_string(&metadata)
        .map_err(|error| format!("conversation session metadata serialization failed: {error}"))?;
    let meta_checksum = checksum(&payload);
    Ok((id, payload, meta_checksum))
}

fn prepare_snapshot_cpu(
    mut snapshot: Value,
    deleted: &HashSet<String>,
    existing_sessions: &HashMap<String, (bool, String)>,
    lengths: &HashMap<String, i64>,
    current_state: Option<(i64, String)>,
) -> Result<PreparedSnapshotSave, String> {
    scrub_deleted_sessions_from_snapshot(&mut snapshot, deleted);
    compact_snapshot_for_storage(&mut snapshot);

    let mut upserts = Vec::new();
    let mut inline_transcripts = Vec::new();
    let mut behind_checks = Vec::new();

    for (key, is_closed) in [("sessions", false), ("closedSessions", true)] {
        let Some(entries) = snapshot.get_mut(key).and_then(Value::as_array_mut) else {
            continue;
        };
        for (idx, session) in entries.iter_mut().enumerate() {
            let id = session_id(session)?;
            let checkpoint = session
                .get("memory")
                .and_then(|memory| memory.get("transcriptCheckpoint"))
                .and_then(Value::as_i64);
            let offset = session
                .get("memory")
                .and_then(|memory| memory.get("transcriptOffset"))
                .and_then(Value::as_i64)
                .unwrap_or(0)
                .max(0);
            let externalized = checkpoint.is_some();
            let messages = transcript(session);

            if !externalized {
                inline_transcripts.push(InlineTranscriptWrite {
                    session_id: id.clone(),
                    messages: messages.clone(),
                });
            } else {
                let cp = checkpoint.unwrap_or(0).max(0);
                let stored = *lengths.get(&id).unwrap_or(&0);
                if stored < cp {
                    behind_checks.push(BehindCheckpointCheck {
                        array_key: key,
                        index: idx,
                        session_id: id.clone(),
                        is_closed,
                        checkpoint: cp,
                        offset,
                        messages: messages.clone(),
                    });
                }
            }

            let final_cp = checkpoint
                .map(|c| c.max(0))
                .unwrap_or_else(|| checked_i64(messages.len()));
            {
                let memory = memory_mut(session)?;
                memory.insert("transcript".to_string(), Value::Array(Vec::new()));
                memory.insert("transcriptCheckpoint".to_string(), Value::from(final_cp));
            }

            let (_, meta_plain, meta_checksum) = prepare_session_metadata_digest(session)?;
            let unchanged_meta = existing_sessions
                .get(&id)
                .is_some_and(|(prev_closed, prev_sum)| {
                    *prev_closed == is_closed && !prev_sum.is_empty() && *prev_sum == meta_checksum
                });
            if !unchanged_meta {
                let sealed_json = seal_field(&meta_plain, "sessions")?;
                upserts.push(PreparedSessionUpsert {
                    session_id: id,
                    sealed_json,
                    is_closed,
                    metadata_checksum: meta_checksum,
                });
            }
        }
    }

    snapshot
        .as_object_mut()
        .ok_or_else(|| "conversation snapshot must be an object".to_string())?
        .insert("version".to_string(), Value::from(3));
    let payload_plain = serde_json::to_string(&snapshot)
        .map_err(|error| format!("conversation snapshot serialization failed: {error}"))?;
    let digest = checksum(&payload_plain);
    let bytes = payload_plain.len();

    if let Some((revision, current_checksum)) = current_state.as_ref() {
        if *current_checksum == digest {
            if inline_transcripts.is_empty() && behind_checks.is_empty() && upserts.is_empty() {
                return Ok(PreparedSnapshotSave {
                    snapshot,
                    payload_plain,
                    digest,
                    bytes,
                    sealed_payload: None,
                    upserts,
                    inline_transcripts,
                    behind_checks,
                    unchanged_fast_path: Some(*revision),
                });
            }
            return Ok(PreparedSnapshotSave {
                snapshot,
                payload_plain,
                digest,
                bytes,
                sealed_payload: None,
                upserts,
                inline_transcripts,
                behind_checks,
                unchanged_fast_path: None,
            });
        }
    }

    let sealed_payload = seal_field(&payload_plain, "state")?;
    Ok(PreparedSnapshotSave {
        snapshot,
        payload_plain,
        digest,
        bytes,
        sealed_payload: Some(sealed_payload),
        upserts,
        inline_transcripts,
        behind_checks,
        unchanged_fast_path: None,
    })
}

async fn ensure_snapshot_scope_healthy_for_save(
    pool: &SqlitePool,
    scope: &str,
) -> Result<Option<(i64, String)>, String> {
    let primary = sqlx::query(
        "SELECT revision, payload, checksum FROM conversation_state WHERE scope = ?",
    )
    .bind(scope)
    .fetch_optional(pool)
    .await
    .map_err(|error| format!("conversation snapshot load failed: {error}"))?;

    let Some(row) = primary else {
        return Ok(None);
    };
    let revision: i64 = row.get("revision");
    let stored: String = row.get("payload");
    let expected_checksum: String = row.get("checksum");

    // 仅流式校验解密 + 校验和 + JSON 语法，不构建 15 MB serde_json::Value DOM 树。
    let healthy = tokio::task::spawn_blocking(move || {
        let Ok(plain) = open_field_checked(&stored, "state") else {
            return false;
        };
        if checksum(&plain) != expected_checksum {
            return false;
        }
        serde_json::from_str::<serde::de::IgnoredAny>(&plain).is_ok()
    })
    .await
    .map_err(|error| format!("conversation snapshot health check task failed: {error}"))?;

    if healthy {
        let refreshed_checksum: String = row.get("checksum");
        return Ok(Some((revision, refreshed_checksum)));
    }

    // 损坏或密钥缺失时完整走既有 I1 隔离与健康历史恢复路径（必要时拒绝覆盖）。
    load_raw_snapshot_for_scope(pool, scope).await?;
    let recovered = sqlx::query(
        "SELECT revision, checksum FROM conversation_state WHERE scope = ?",
    )
    .bind(scope)
    .fetch_optional(pool)
    .await
    .map_err(|error| format!("conversation snapshot load failed: {error}"))?;
    Ok(recovered.map(|r| (r.get("revision"), r.get("checksum"))))
}

async fn load_session_metadata_index(
    pool: &SqlitePool,
) -> Result<HashMap<String, (bool, String)>, String> {
    let rows = sqlx::query(
        "SELECT s.session_id, s.is_closed, CASE WHEN d.is_closed = s.is_closed THEN COALESCE(d.metadata_checksum, '') ELSE '' END AS metadata_checksum FROM conversation_sessions AS s LEFT JOIN conversation_session_digests AS d ON d.session_id = s.session_id",
    )
    .fetch_all(pool)
    .await
    .map_err(|error| format!("conversation session metadata index load failed: {error}"))?;
    Ok(rows
        .into_iter()
        .map(|row| {
            let id: String = row.get("session_id");
            let is_closed = row.get::<i64, _>("is_closed") != 0;
            let sum: String = row.get("metadata_checksum");
            (id, (is_closed, sum))
        })
        .collect())
}

async fn save_snapshot_for_scope_with_diag(
    pool: &SqlitePool,
    scope: &str,
    snapshot: Value,
    diag_dir: Option<&std::path::Path>,
    command: &str,
) -> Result<ConversationSnapshotSave, String> {
    let started = Instant::now();
    let initial_sessions = snapshot_session_count(&snapshot);
    let _save_guard = SNAPSHOT_SAVE_MUTEX.lock().await;

    let current_state = match ensure_snapshot_scope_healthy_for_save(pool, scope).await {
        Ok(state) => state,
        Err(err) => {
            record_archive_error(
                diag_dir,
                command,
                scope,
                "health_check",
                &err,
                0,
                initial_sessions,
                started.elapsed().as_millis() as u64,
            );
            return Err(err);
        }
    };

    let deleted: HashSet<String> = match deleted_session_ids(pool).await {
        Ok(ids) => ids.into_iter().collect(),
        Err(err) => {
            record_archive_error(
                diag_dir,
                command,
                scope,
                "pre_read",
                &err,
                0,
                initial_sessions,
                started.elapsed().as_millis() as u64,
            );
            return Err(err);
        }
    };
    let existing_sessions = match load_session_metadata_index(pool).await {
        Ok(idx) => idx,
        Err(err) => {
            record_archive_error(
                diag_dir,
                command,
                scope,
                "pre_read",
                &err,
                0,
                initial_sessions,
                started.elapsed().as_millis() as u64,
            );
            return Err(err);
        }
    };
    let lengths = match transcript_lengths(pool).await {
        Ok(lens) => lens,
        Err(err) => {
            record_archive_error(
                diag_dir,
                command,
                scope,
                "pre_read",
                &err,
                0,
                initial_sessions,
                started.elapsed().as_millis() as u64,
            );
            return Err(err);
        }
    };

    let mut prepared = match tokio::task::spawn_blocking(move || {
        prepare_snapshot_cpu(
            snapshot,
            &deleted,
            &existing_sessions,
            &lengths,
            current_state,
        )
    })
    .await
    {
        Ok(Ok(prep)) => prep,
        Ok(Err(err)) => {
            let stage = if err.contains("local_crypto") {
                "encrypt"
            } else {
                "prepare"
            };
            record_archive_error(
                diag_dir,
                command,
                scope,
                stage,
                &err,
                0,
                initial_sessions,
                started.elapsed().as_millis() as u64,
            );
            return Err(err);
        }
        Err(join_err) => {
            let err = format!("conversation snapshot prepare task failed: {join_err}");
            record_archive_error(
                diag_dir,
                command,
                scope,
                "prepare",
                &err,
                0,
                initial_sessions,
                started.elapsed().as_millis() as u64,
            );
            return Err(err);
        }
    };

    if let Some(revision) = prepared.unchanged_fast_path {
        return Ok(ConversationSnapshotSave {
            revision,
            unchanged: true,
            bytes: prepared.bytes,
            deferred: false,
        });
    }

    let prepared_bytes = prepared.bytes;
    let prepared_sessions = snapshot_session_count(&prepared.snapshot);
    let res: Result<ConversationSnapshotSave, (&'static str, String)> = async {
        let now = now_millis();
        let mut tx = pool
            .begin()
            .await
            .map_err(|error| ("tx_begin", format!("conversation transaction start failed: {error}")))?;

        let deleted_tx = deleted_session_set_tx(&mut tx)
            .await
            .map_err(|e| ("reconcile", e))?;
        let mut snapshot_dirty = scrub_deleted_sessions_from_snapshot(&mut prepared.snapshot, &deleted_tx);
        if snapshot_dirty {
            prepared.upserts.retain(|u| !deleted_tx.contains(&u.session_id));
            prepared
                .inline_transcripts
                .retain(|w| !deleted_tx.contains(&w.session_id));
            prepared
                .behind_checks
                .retain(|b| !deleted_tx.contains(&b.session_id));
        }

        for upsert in &prepared.upserts {
            let closed_flag = if upsert.is_closed { 1_i64 } else { 0_i64 };
            sqlx::query(
                "INSERT INTO conversation_sessions (session_id, session_json, is_closed, updated_at) VALUES (?, ?, ?, ?) ON CONFLICT(session_id) DO UPDATE SET session_json = excluded.session_json, is_closed = excluded.is_closed, updated_at = excluded.updated_at",
            )
            .bind(&upsert.session_id)
            .bind(&upsert.sealed_json)
            .bind(closed_flag)
            .bind(now)
            .execute(&mut *tx)
            .await
            .map_err(|error| ("write", format!("conversation session metadata write failed: {error}")))?;
            sqlx::query(
                "INSERT INTO conversation_session_digests (session_id, is_closed, metadata_checksum) VALUES (?, ?, ?) ON CONFLICT(session_id) DO UPDATE SET is_closed = excluded.is_closed, metadata_checksum = excluded.metadata_checksum",
            )
            .bind(&upsert.session_id)
            .bind(closed_flag)
            .bind(&upsert.metadata_checksum)
            .execute(&mut *tx)
            .await
            .map_err(|error| ("write", format!("conversation session digest write failed: {error}")))?;
        }

        for inline in &prepared.inline_transcripts {
            replace_transcript_tx(&mut tx, &inline.session_id, &inline.messages, now)
                .await
                .map_err(|e| ("reconcile", e))?;
        }

        let mut aligned_upserts: Vec<PreparedSessionUpsert> = Vec::new();
        for check in &prepared.behind_checks {
            let mut stored = sqlx::query_scalar::<_, i64>(
                "SELECT COUNT(*) FROM conversation_transcript_events WHERE session_id = ?",
            )
            .bind(&check.session_id)
            .fetch_one(&mut **tx_mut(&mut tx))
            .await
            .map_err(|error| {
                (
                    "reconcile",
                    format!("conversation transcript checkpoint validation failed: {error}"),
                )
            })?;

            if stored < check.checkpoint && !check.messages.is_empty() {
                for (msg_idx, msg) in check.messages.iter().enumerate() {
                    let seq = check.offset.saturating_add(checked_i64(msg_idx));
                    if seq >= stored && seq < check.checkpoint {
                        insert_event_tx(&mut tx, &check.session_id, seq, msg, now)
                            .await
                            .map_err(|e| ("reconcile", e))?;
                    }
                }
                stored = sqlx::query_scalar::<_, i64>(
                    "SELECT COUNT(*) FROM conversation_transcript_events WHERE session_id = ?",
                )
                .bind(&check.session_id)
                .fetch_one(&mut **tx_mut(&mut tx))
                .await
                .map_err(|error| {
                    (
                        "reconcile",
                        format!("conversation transcript checkpoint validation failed: {error}"),
                    )
                })?;
            }

            if stored < check.checkpoint {
                tracing::warn!(
                    session_id = %check.session_id,
                    stored,
                    checkpoint = check.checkpoint,
                    "transcript journal behind checkpoint; aligning checkpoint to stored count"
                );
                if let Some(arr) = prepared
                    .snapshot
                    .get_mut(check.array_key)
                    .and_then(Value::as_array_mut)
                {
                    if let Some(session_val) = arr.get_mut(check.index) {
                        if let Ok(mem) = memory_mut(session_val) {
                            mem.insert("transcriptCheckpoint".to_string(), Value::from(stored));
                        }
                        let (id, meta_checksum, sealed_json) =
                            seal_session_metadata(session_val, check.is_closed)
                                .map_err(|e| ("encrypt", e))?;
                        aligned_upserts.push(PreparedSessionUpsert {
                            session_id: id,
                            sealed_json,
                            is_closed: check.is_closed,
                            metadata_checksum: meta_checksum,
                        });
                        snapshot_dirty = true;
                    }
                }
            }
        }

        if snapshot_dirty {
            prepared.payload_plain = serde_json::to_string(&prepared.snapshot).map_err(|error| {
                (
                    "serialize",
                    format!("conversation snapshot serialization failed: {error}"),
                )
            })?;
            prepared.digest = checksum(&prepared.payload_plain);
            prepared.bytes = prepared.payload_plain.len();
            prepared.sealed_payload =
                Some(seal_field(&prepared.payload_plain, "state").map_err(|e| ("encrypt", e))?);
        }

        for upsert in &aligned_upserts {
            let closed_flag = if upsert.is_closed { 1_i64 } else { 0_i64 };
            sqlx::query(
                "INSERT INTO conversation_sessions (session_id, session_json, is_closed, updated_at) VALUES (?, ?, ?, ?) ON CONFLICT(session_id) DO UPDATE SET session_json = excluded.session_json, is_closed = excluded.is_closed, updated_at = excluded.updated_at",
            )
            .bind(&upsert.session_id)
            .bind(&upsert.sealed_json)
            .bind(closed_flag)
            .bind(now)
            .execute(&mut *tx)
            .await
            .map_err(|error| ("write", format!("conversation session metadata write failed: {error}")))?;
            sqlx::query(
                "INSERT INTO conversation_session_digests (session_id, is_closed, metadata_checksum) VALUES (?, ?, ?) ON CONFLICT(session_id) DO UPDATE SET is_closed = excluded.is_closed, metadata_checksum = excluded.metadata_checksum",
            )
            .bind(&upsert.session_id)
            .bind(closed_flag)
            .bind(&upsert.metadata_checksum)
            .execute(&mut *tx)
            .await
            .map_err(|error| ("write", format!("conversation session digest write failed: {error}")))?;
        }

        let current = sqlx::query(
            "SELECT revision, payload, checksum, byte_len FROM conversation_state WHERE scope = ?",
        )
        .bind(scope)
        .fetch_optional(&mut *tx)
        .await
        .map_err(|error| ("write", format!("conversation snapshot read failed: {error}")))?;

        if let Some(row) = current.as_ref() {
            let revision: i64 = row.get("revision");
            if row.get::<String, _>("checksum") == prepared.digest {
                tx.commit().await.map_err(|error| {
                    (
                        "tx_commit",
                        format!("conversation transaction commit failed: {error}"),
                    )
                })?;
                return Ok(ConversationSnapshotSave {
                    revision,
                    unchanged: true,
                    bytes: prepared.bytes,
                    deferred: false,
                });
            }
        }

        let payload = match prepared.sealed_payload {
            Some(sealed) => sealed,
            None => seal_field(&prepared.payload_plain, "state").map_err(|e| ("encrypt", e))?,
        };

        let previous = current.map(|row| {
            (
                row.get::<i64, _>("revision"),
                row.get::<String, _>("payload"),
                row.get::<String, _>("checksum"),
                row.get::<i64, _>("byte_len"),
            )
        });
        let revision = previous.as_ref().map(|entry| entry.0 + 1).unwrap_or(1);
        if let Some((old_revision, old_payload, old_checksum, old_bytes)) = previous {
            sqlx::query("INSERT INTO conversation_state_history (scope, revision, payload, checksum, byte_len, saved_at) VALUES (?, ?, ?, ?, ?, ?) ON CONFLICT (scope, revision) DO NOTHING")
                .bind(scope).bind(old_revision).bind(old_payload).bind(old_checksum).bind(old_bytes).bind(now)
                .execute(&mut *tx).await
                .map_err(|error| ("write", format!("conversation backup write failed: {error}")))?;
        }
        sqlx::query("INSERT INTO conversation_state (scope, revision, payload, checksum, byte_len, updated_at) VALUES (?, ?, ?, ?, ?, ?) ON CONFLICT(scope) DO UPDATE SET revision = excluded.revision, payload = excluded.payload, checksum = excluded.checksum, byte_len = excluded.byte_len, updated_at = excluded.updated_at")
            .bind(scope).bind(revision).bind(&payload).bind(&prepared.digest).bind(checked_i64(prepared.bytes)).bind(now)
            .execute(&mut *tx).await
            .map_err(|error| ("write", format!("conversation snapshot write failed: {error}")))?;
        sqlx::query("DELETE FROM conversation_state_history WHERE scope = ? AND revision NOT IN (SELECT revision FROM conversation_state_history WHERE scope = ? ORDER BY revision DESC LIMIT ?)")
            .bind(scope).bind(scope).bind(HISTORY_REVISIONS)
            .execute(&mut *tx).await
            .map_err(|error| ("write", format!("conversation backup cleanup failed: {error}")))?;
        tx.commit().await.map_err(|error| {
            (
                "tx_commit",
                format!("conversation transaction commit failed: {error}"),
            )
        })?;
        Ok(ConversationSnapshotSave {
            revision,
            unchanged: false,
            bytes: prepared.bytes,
            deferred: false,
        })
    }
    .await;

    match res {
        Ok(save) => {
            // 只镜像确认提交的全局版本。失败不能把一次成功的 SQLite 写入报告为失败。
            if scope == SNAPSHOT_SCOPE && !save.unchanged && !save.deferred {
                if let Some(dir) = diag_dir {
                    if let Err(reason) = recovery::publish(pool, dir, save.revision).await {
                        tracing::warn!(reason, "conversation mirror not updated");
                    }
                } else {
                    tracing::warn!("conversation mirror directory unavailable");
                }
            }
            Ok(save)
        }
        Err((stage, err)) => {
            record_archive_error(
                diag_dir,
                command,
                scope,
                stage,
                &err,
                prepared_bytes,
                prepared_sessions,
                started.elapsed().as_millis() as u64,
            );
            Err(err)
        }
    }
}

fn tx_mut<'a, 'b>(tx: &'a mut Transaction<'b, Sqlite>) -> &'a mut Transaction<'b, Sqlite> {
    tx
}

#[allow(dead_code)]
async fn save_snapshot_for_scope(
    pool: &SqlitePool,
    scope: &str,
    snapshot: Value,
) -> Result<ConversationSnapshotSave, String> {
    save_snapshot_for_scope_with_diag(pool, scope, snapshot, None, "conversation_snapshot_save").await
}

async fn load_raw_snapshot_for_scope(
    pool: &SqlitePool,
    scope: &str,
) -> Result<Option<(i64, Value, bool, i64)>, String> {
    let primary = sqlx::query(
        "SELECT revision, payload, checksum, updated_at FROM conversation_state WHERE scope = ?",
    )
    .bind(scope)
    .fetch_optional(pool)
    .await
    .map_err(|error| format!("conversation snapshot load failed: {error}"))?;
    let had_primary = primary.is_some();
    let mut selected = primary.as_ref().and_then(|row| {
        let revision: i64 = row.get("revision");
        let updated_at: i64 = row.get("updated_at");
        decode_snapshot(row.get("payload"), row.get("checksum"))
            .map(|snapshot| (revision, snapshot, false, updated_at))
    });
    if selected.is_none() {
        let backups = sqlx::query("SELECT revision, payload, checksum, saved_at FROM conversation_state_history WHERE scope = ? ORDER BY revision DESC")
            .bind(scope)
            .fetch_all(pool)
            .await
            .map_err(|error| format!("conversation backup load failed: {error}"))?;
        selected = backups.into_iter().find_map(|row| {
            let revision: i64 = row.get("revision");
            let saved_at: i64 = row.get("saved_at");
            decode_snapshot(row.get("payload"), row.get("checksum"))
                .map(|snapshot| (revision, snapshot, true, saved_at))
        });
    }
    if had_primary && selected.as_ref().is_none_or(|entry| entry.2) {
        let row = primary.as_ref().unwrap();
        let stored: String = row.get("payload");
        if stored.starts_with("lc1:") && !crate::local_crypto::enabled() {
            return Err("conversation encryption key unavailable; original state preserved".into());
        }
        let mut tx = pool.begin().await.map_err(|error| error.to_string())?;
        sqlx::query("INSERT OR IGNORE INTO conversation_state_corrupt (scope, revision, payload, checksum, quarantined_at) VALUES (?, ?, ?, ?, ?)")
            .bind(scope).bind(row.get::<i64, _>("revision")).bind(&stored)
            .bind(row.get::<String, _>("checksum")).bind(now_millis())
            .execute(&mut *tx).await.map_err(|error| error.to_string())?;
        if let Some((revision, snapshot, _, _)) = &selected {
            let plain = serde_json::to_string(snapshot).map_err(|error| error.to_string())?;
            sqlx::query("UPDATE conversation_state SET revision = ?, payload = ?, checksum = ?, byte_len = ? WHERE scope = ? AND payload = ?")
                .bind(revision).bind(seal_field(&plain, "state")?).bind(checksum(&plain))
                .bind(checked_i64(plain.len())).bind(scope).bind(&stored)
                .execute(&mut *tx).await.map_err(|error| error.to_string())?;
        }
        tx.commit().await.map_err(|error| error.to_string())?;
        tracing::warn!(scope, "corrupt conversation state quarantined; healthy backup recovery attempted");
        if selected.is_none() {
            return Err("conversation state corrupt and no healthy backup; refusing empty defaults or overwrite".into());
        }
    }
    Ok(selected)
}

async fn load_window_snapshot_for_scope(
    pool: &SqlitePool,
    scope: &str,
) -> Result<Option<ConversationSnapshot>, String> {
    let Some((revision, mut snapshot, recovered_from_backup, updated_at)) =
        load_raw_snapshot_for_scope(pool, scope).await?
    else {
        return Ok(None);
    };
    migrate_legacy_transcripts(pool, &snapshot).await?;
    hydrate_window_snapshot(pool, &mut snapshot).await?;
    let has_chats = snapshot
        .get("sessions")
        .and_then(Value::as_array)
        .is_some_and(|items| !items.is_empty())
        || snapshot
            .get("closedSessions")
            .and_then(Value::as_array)
            .is_some_and(|items| !items.is_empty());
    if !has_chats {
        return Ok(None);
    }
    Ok(Some(ConversationSnapshot {
        revision,
        snapshot,
        recovered_from_backup,
        updated_at,
    }))
}

async fn delete_scope_snapshots(pool: &SqlitePool, scope: &str) -> Result<(), String> {
    let mut tx = pool
        .begin()
        .await
        .map_err(|error| format!("conversation window forget transaction start failed: {error}"))?;
    sqlx::query("DELETE FROM conversation_state WHERE scope = ?")
        .bind(scope)
        .execute(&mut *tx)
        .await
        .map_err(|error| format!("conversation window snapshot delete failed: {error}"))?;
    sqlx::query("DELETE FROM conversation_state_history WHERE scope = ?")
        .bind(scope)
        .execute(&mut *tx)
        .await
        .map_err(|error| format!("conversation window backup delete failed: {error}"))?;
    tx.commit()
        .await
        .map_err(|error| format!("conversation window forget transaction commit failed: {error}"))?;
    Ok(())
}

#[tauri::command]
pub async fn conversation_snapshot_save(
    app: AppHandle,
    snapshot: Value,
    #[allow(unused_variables)] immediate: Option<bool>,
) -> Result<ConversationSnapshotSave, String> {
    let started = Instant::now();
    let diag_dir = app.path().app_data_dir().ok();
    let pool = match pool(&app).await {
        Ok(pool) => pool,
        Err(err) => {
            record_archive_error(
                diag_dir.as_deref(),
                "conversation_snapshot_save",
                SNAPSHOT_SCOPE,
                "pool",
                &err,
                0,
                snapshot_session_count(&snapshot),
                started.elapsed().as_millis() as u64,
            );
            return Err(err);
        }
    };
    save_snapshot_for_scope_with_diag(
        &pool,
        SNAPSHOT_SCOPE,
        snapshot,
        diag_dir.as_deref(),
        "conversation_snapshot_save",
    )
    .await
}

#[tauri::command]
pub async fn conversation_snapshot_load(
    app: AppHandle,
) -> Result<Option<ConversationSnapshot>, String> {
    let pool = pool(&app).await?;
    let selected = load_raw_snapshot_for_scope(&pool, SNAPSHOT_SCOPE).await?;
    let (revision, mut snapshot, recovered_from_backup, updated_at) = selected.unwrap_or((
        0,
        json!({"version": 3, "sessions": [], "closedSessions": [], "activeIdx": 0}),
        false,
        0,
    ));
    migrate_legacy_transcripts(&pool, &snapshot).await?;
    hydrate_snapshot(&pool, &mut snapshot).await?;
    let has_chats = snapshot
        .get("sessions")
        .and_then(Value::as_array)
        .is_some_and(|items| !items.is_empty())
        || snapshot
            .get("closedSessions")
            .and_then(Value::as_array)
            .is_some_and(|items| !items.is_empty());
    if !has_chats {
        return Ok(None);
    }
    Ok(Some(ConversationSnapshot {
        revision,
        snapshot,
        recovered_from_backup,
        updated_at,
    }))
}

#[tauri::command]
pub async fn conversation_window_snapshot_save(
    app: AppHandle,
    window: tauri::WebviewWindow,
    snapshot: Value,
    #[allow(unused_variables)] immediate: Option<bool>,
) -> Result<ConversationSnapshotSave, String> {
    let started = Instant::now();
    let diag_dir = app.path().app_data_dir().ok();
    let scope = match window_scope(window.label()) {
        Ok(scope) => scope,
        Err(err) => {
            record_archive_error(
                diag_dir.as_deref(),
                "conversation_window_snapshot_save",
                "window",
                "scope",
                &err,
                0,
                snapshot_session_count(&snapshot),
                started.elapsed().as_millis() as u64,
            );
            return Err(err);
        }
    };
    let pool = match pool(&app).await {
        Ok(pool) => pool,
        Err(err) => {
            record_archive_error(
                diag_dir.as_deref(),
                "conversation_window_snapshot_save",
                &scope,
                "pool",
                &err,
                0,
                snapshot_session_count(&snapshot),
                started.elapsed().as_millis() as u64,
            );
            return Err(err);
        }
    };
    save_snapshot_for_scope_with_diag(
        &pool,
        &scope,
        snapshot,
        diag_dir.as_deref(),
        "conversation_window_snapshot_save",
    )
    .await
}

#[tauri::command]
pub async fn conversation_window_snapshot_load(
    app: AppHandle,
    window: tauri::WebviewWindow,
) -> Result<Option<ConversationSnapshot>, String> {
    let scope = window_scope(window.label())?;
    let pool = pool(&app).await?;
    load_window_snapshot_for_scope(&pool, &scope).await
}

#[tauri::command]
pub async fn conversation_window_forget(
    app: AppHandle,
    window: tauri::WebviewWindow,
) -> Result<(), String> {
    let scope = window_scope(window.label())?;
    let pool = pool(&app).await?;
    delete_scope_snapshots(&pool, &scope).await
}

#[tauri::command]
pub async fn conversation_windows_release(
    app: AppHandle,
    labels: Vec<String>,
) -> Result<Vec<String>, String> {
    let pool = pool(&app).await?;
    let mut released = Vec::new();
    let mut seen = HashSet::new();
    for raw in labels {
        let label = raw.trim();
        if label.is_empty() || !seen.insert(label.to_string()) {
            continue;
        }
        let Ok(scope) = window_scope(label) else {
            continue;
        };
        if app.get_webview_window(label).is_some() {
            continue;
        }
        delete_scope_snapshots(&pool, &scope).await?;
        released.push(label.to_string());
    }
    Ok(released)
}

#[cfg(test)]
mod session_index_tests {
    use super::*;

    async fn pool_with(rows: &[(&str, i64, i64, &str)]) -> SqlitePool {
        let pool = SqlitePoolOptions::new()
            .max_connections(1)
            .connect("sqlite::memory:")
            .await
            .unwrap();
        sqlx::query("CREATE TABLE conversation_sessions (session_id TEXT PRIMARY KEY, session_json TEXT NOT NULL, is_closed INTEGER NOT NULL DEFAULT 0, updated_at INTEGER NOT NULL)")
            .execute(&pool).await.unwrap();
        for (id, closed, updated, json) in rows {
            sqlx::query("INSERT INTO conversation_sessions (session_id, session_json, is_closed, updated_at) VALUES (?, ?, ?, ?)")
                .bind(id).bind(json).bind(closed).bind(updated)
                .execute(&pool).await.unwrap();
        }
        pool
    }

    /// 清单不设上限——这正是 bug 的形状：快照封顶 200、前端再 slice(0,80)，
    /// 于是超出的历史会话"消失"了，而表里一直都在。
    #[tokio::test]
    async fn the_index_returns_every_session_not_just_the_newest_eighty() {
        let json: Vec<String> = (0..300)
            .map(|i| format!(r#"{{"id":"s{i}","name":"会话{i}","project":"/w/p","mode":"agent","created":1,"memory":{{"totalTurns":{},"recent":[{{"role":"user","content":"第 {i} 段对话"}}]}}}}"#, i + 1))
            .collect();
        let rows: Vec<(&str, i64, i64, &str)> = (0..300)
            .map(|i| (Box::leak(format!("s{i}").into_boxed_str()) as &str, 1i64, i as i64, json[i].as_str()))
            .collect();
        let pool = pool_with(&rows).await;

        let fetched = sqlx::query(
            "SELECT session_id, session_json, is_closed, updated_at FROM conversation_sessions ORDER BY updated_at DESC",
        ).fetch_all(&pool).await.unwrap();
        let out: Vec<ConversationIndexRow> = fetched
            .into_iter()
            .map(|row| {
                let id: String = row.get("session_id");
                let raw: String = row.get("session_json");
                let closed: i64 = row.get("is_closed");
                let updated: i64 = row.get("updated_at");
                index_row_from_json(id, &raw, closed != 0, updated)
            })
            .collect();

        assert_eq!(out.len(), 300, "300 个会话必须一个不少地出现在清单里");
        assert_eq!(out[0].session_id, "s299", "最近更新的排最前");
        assert_eq!(out[0].total_turns, 300);
        assert!(out[0].preview.contains("第 299 段对话"));
        assert!(out.iter().all(|r| r.is_closed));
    }

    /// 单条解析失败不能连累整张清单——那就是把这个 bug 换了个形状再犯一次。
    #[tokio::test]
    async fn a_row_that_cannot_be_parsed_still_takes_its_place_in_the_list() {
        let bad = index_row_from_json("broken".into(), "{ this is not json", false, 7);
        assert_eq!(bad.session_id, "broken");
        assert_eq!(bad.total_turns, 0);
        assert_eq!(bad.name, "");
        assert_eq!(bad.updated_at, 7);
    }

    /// content 有两种形状（字符串 / 分块数组），预览两种都要认。
    #[tokio::test]
    async fn preview_reads_both_content_shapes_and_falls_back_to_transcript_length() {
        let blocks = r#"{"name":"n","memory":{"recent":[{"role":"user","content":[{"type":"text","text":"分块内容"}]}],"transcript":[1,2,3,4]}}"#;
        let r = index_row_from_json("a".into(), blocks, true, 1);
        assert!(r.preview.contains("分块内容"), "{:?}", r.preview);
        assert_eq!(r.total_turns, 4, "没有 totalTurns 时用 transcript 长度兜底");

        let plain = r#"{"name":"n","memory":{"totalTurns":9,"recent":[{"role":"user","content":"纯字符串"}]}}"#;
        let r2 = index_row_from_json("b".into(), plain, true, 1);
        assert_eq!(r2.preview, "纯字符串");
        assert_eq!(r2.total_turns, 9);
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[tokio::test]
    async fn committed_snapshot_recovers_exact_generation_only() {
        let dir = rendered_test_dir();
        let pool = open_pool_in_dir(&dir).await.unwrap();
        let snap = json!({"sessions":[{"id":"one","name":"fixture"}],
            "closedSessions":[{"id":"two"}],"activeIdx":0,"custom":true});
        let save = save_snapshot_for_scope_with_diag(&pool, SNAPSHOT_SCOPE, snap,
            Some(&dir), "conversation_snapshot_save").await.unwrap();
        let mirror = dir.join("chat-mirror-recovery");
        let parts = crate::chat_mirror::read_recovery_in(&mirror, None).unwrap();
        assert!(parts.open.is_some() && parts.closed.is_some() && parts.roster.is_some());
        let before = load_raw_snapshot_for_scope(&pool, SNAPSHOT_SCOPE).await.unwrap().unwrap();
        assert_eq!(before.0, save.revision);
        sqlx::query("UPDATE conversation_state SET payload = 'broken'").execute(&pool).await.unwrap();
        pool.close().await;
        let pool = open_pool_in_dir(&dir).await.unwrap();
        let after = load_raw_snapshot_for_scope(&pool, SNAPSHOT_SCOPE).await.unwrap().unwrap();
        assert_eq!(after, before);
        delete_session(&pool, "two").await.unwrap();
        sqlx::query("UPDATE conversation_state SET payload = 'broken'").execute(&pool).await.unwrap();
        pool.close().await;
        let pool = open_pool_in_dir(&dir).await.unwrap();
        assert!(load_raw_snapshot_for_scope(&pool, SNAPSHOT_SCOPE).await.is_err());
    }

    #[tokio::test]
    async fn corrupt_snapshot_is_preserved_and_healthy_history_is_restored() {
        let pool = test_pool().await;
        let first = json!({"sessions":[],"closedSessions":[],"setting":"original"});
        let second = json!({"sessions":[],"closedSessions":[],"setting":"later"});
        save_snapshot_for_scope(&pool, "wave1", first.clone()).await.unwrap();
        save_snapshot_for_scope(&pool, "wave1", second).await.unwrap();
        sqlx::query("UPDATE conversation_state SET payload = '{truncated' WHERE scope = 'wave1'").execute(&pool).await.unwrap();
        let recovered = load_raw_snapshot_for_scope(&pool, "wave1").await.unwrap().unwrap();
        assert!(recovered.2);
        assert_eq!(recovered.1["setting"], first["setting"]);
        let quarantined: String = sqlx::query_scalar("SELECT payload FROM conversation_state_corrupt WHERE scope = 'wave1'").fetch_one(&pool).await.unwrap();
        assert_eq!(quarantined, "{truncated");
        let restored = load_raw_snapshot_for_scope(&pool, "wave1").await.unwrap().unwrap();
        assert!(!restored.2);
        sqlx::query("DELETE FROM conversation_state_history WHERE scope = 'wave1'").execute(&pool).await.unwrap();
        sqlx::query("UPDATE conversation_state SET payload = '{broken-again' WHERE scope = 'wave1'").execute(&pool).await.unwrap();
        assert!(save_snapshot_for_scope(&pool, "wave1", json!({"sessions":[]})).await.is_err());
        let original: String = sqlx::query_scalar("SELECT payload FROM conversation_state WHERE scope = 'wave1'").fetch_one(&pool).await.unwrap();
        assert_eq!(original, "{broken-again");
    }

    #[tokio::test]
    async fn transient_sqlite_writer_lock_does_not_replace_the_snapshot() {
        crate::local_crypto::ensure_test_key();
        let directory = std::env::temp_dir().join(format!("wave1-lock-{}", uuid::Uuid::new_v4()));
        std::fs::create_dir(&directory).unwrap();
        let options = SqliteConnectOptions::new().filename(directory.join("state.sqlite"))
            .create_if_missing(true).journal_mode(SqliteJournalMode::Wal).busy_timeout(Duration::from_millis(50));
        let pool = SqlitePoolOptions::new().max_connections(2).connect_with(options).await.unwrap();
        setup_schema(&pool).await.unwrap();
        save_snapshot_for_scope(&pool, "locked", json!({"sessions":[],"closedSessions":[],"key":"keep"})).await.unwrap();
        let original: String = sqlx::query_scalar("SELECT payload FROM conversation_state WHERE scope = 'locked'").fetch_one(&pool).await.unwrap();
        let mut blocker = pool.acquire().await.unwrap();
        sqlx::query("BEGIN IMMEDIATE").execute(&mut *blocker).await.unwrap();
        assert!(save_snapshot_for_scope(&pool, "locked", json!({"sessions":[]})).await.is_err());
        sqlx::query("ROLLBACK").execute(&mut *blocker).await.unwrap();
        drop(blocker);
        let after: String = sqlx::query_scalar("SELECT payload FROM conversation_state WHERE scope = 'locked'").fetch_one(&pool).await.unwrap();
        assert_eq!(original, after);
        pool.close().await;
        std::fs::remove_dir_all(directory).unwrap();
    }

    async fn test_pool() -> SqlitePool {
        crate::local_crypto::ensure_test_key();
        let opts = SqliteConnectOptions::new()
            .in_memory(true)
            .foreign_keys(true)
            .busy_timeout(Duration::from_secs(10));
        let pool = SqlitePoolOptions::new()
            .max_connections(1)
            .connect_with(opts)
            .await
            .unwrap();
        setup_schema(&pool).await.unwrap();
        pool
    }

    fn rendered_fixture(first: i64, last: i64) -> ConversationRenderedRun {
        ConversationRenderedRun {
            first_sequence: first,
            last_sequence: last,
            html: "<div class=\"agent-seg\">分析<details>工具输出</details></div>".into(),
            probe: "最终答复".into(),
        }
    }

    fn rendered_test_dir() -> std::path::PathBuf {
        let dir = std::env::temp_dir().join(format!("openlumind-rendered-{}", uuid::Uuid::new_v4()));
        crate::local_crypto::init(&dir).unwrap();
        dir
    }

    async fn seed_rendered_session(pool: &SqlitePool, id: &str) {
        let mut tx = pool.begin().await.unwrap();
        upsert_session_tx(&mut tx, &json!({"id": id, "memory": {}}), false, 1).await.unwrap();
        for sequence in 0..12 {
            insert_event_tx(&mut tx, id, sequence, &json!({"role": "assistant", "content": format!("message-{sequence}")}), 1).await.unwrap();
        }
        tx.commit().await.unwrap();
    }

    // 缺的正是 invoke 注册：函数即使写好，不注册仍会被正式前端 catch 成空快照。
    #[test]
    fn rendered_commands_are_registered_in_the_app_handler() {
        let source = include_str!("lib.rs");
        let comments = regex::Regex::new(r"(?s)/\*.*?\*/|//[^\n]*").unwrap();
        let code = comments.replace_all(source, "");
        let handler = code.split("tauri::generate_handler![").nth(1).unwrap()
            .split("];").next().unwrap();
        for command in ["conversation_rendered_put", "conversation_rendered_load"] {
            assert!(handler.contains(&format!("conversation_store::{command},")), "missing command: {command}");
        }
    }

    // 真实文件库重开后仍须恢复一整轮（含工具 HTML），窗口不能截掉横跨两端的快照。
    #[tokio::test]
    async fn rendered_roundtrip_reopens_database_and_obeys_overlap_windows() {
        let dir = rendered_test_dir();
        let url = format!("sqlite://{}?mode=rwc", dir.join("conversations.sqlite3").display());
        let pool = SqlitePoolOptions::new().max_connections(1).connect(&url).await.unwrap();
        setup_schema(&pool).await.unwrap();
        seed_rendered_session(&pool, "roundtrip").await;
        rendered_put(&pool, "roundtrip", rendered_fixture(1, 7)).await.unwrap();
        rendered_put(&pool, "roundtrip", rendered_fixture(9, 10)).await.unwrap();
        let stored: String = sqlx::query_scalar("SELECT payload FROM conversation_rendered LIMIT 1")
            .fetch_one(&pool).await.unwrap();
        assert!(stored.starts_with("lc1:"));
        assert!(!stored.contains("工具输出"));
        pool.close().await;
        let pool = SqlitePoolOptions::new().max_connections(1).connect(&url).await.unwrap();
        setup_schema(&pool).await.unwrap();
        let runs = rendered_load(&pool, "roundtrip", 3, 5).await.unwrap();
        assert_eq!(runs.len(), 1);
        assert_eq!(serde_json::to_value(&runs[0]).unwrap(), serde_json::to_value(rendered_fixture(1, 7)).unwrap());
        assert_eq!(rendered_load(&pool, "roundtrip", 7, 9).await.unwrap().len(), 1);
        assert!(rendered_load(&pool, "roundtrip", 8, 9).await.unwrap().is_empty());
        assert!(rendered_load(&pool, "roundtrip", 3, 3).await.unwrap().is_empty());
        assert!(rendered_load(&pool, "other-session", 0, 12).await.unwrap().is_empty());
        rendered_put(&pool, "roundtrip", rendered_fixture(1, 7)).await.unwrap();
        assert_eq!(rendered_load(&pool, "roundtrip", 0, 12).await.unwrap().len(), 2);
        rendered_put(&pool, "roundtrip", rendered_fixture(4, 9)).await.unwrap();
        let repaired = rendered_load(&pool, "roundtrip", 0, 12).await.unwrap();
        assert_eq!(repaired.len(), 1);
        assert_eq!((repaired[0].first_sequence, repaired[0].last_sequence), (4, 9));
        pool.close().await;
    }

    // 关闭/重开保留快照；截断、重写消息、整段替换和删除会话必须清掉相应旧 DOM。
    #[tokio::test]
    async fn rendered_lifecycle_invalidates_only_stale_runs() {
        rendered_test_dir();
        let pool = test_pool().await;
        seed_rendered_session(&pool, "lifecycle").await;
        for (first, last) in [(0, 3), (4, 7), (8, 11)] {
            rendered_put(&pool, "lifecycle", rendered_fixture(first, last)).await.unwrap();
        }
        let mut tx = pool.begin().await.unwrap();
        upsert_session_tx(&mut tx, &json!({"id": "lifecycle", "memory": {}}), true, 2).await.unwrap();
        tx.commit().await.unwrap();
        assert_eq!(rendered_load(&pool, "lifecycle", 0, 12).await.unwrap().len(), 3);
        let result = truncate_transcript(&pool, "lifecycle", 6, None, false).await.unwrap();
        assert_eq!(result.removed, 6);
        let runs = rendered_load(&pool, "lifecycle", 0, 12).await.unwrap();
        assert_eq!(runs.len(), 1);
        assert_eq!(runs[0].last_sequence, 3);
        let mut tx = pool.begin().await.unwrap();
        insert_event_tx(&mut tx, "lifecycle", 2, &json!({"role": "tool", "content": "changed"}), 3).await.unwrap();
        tx.commit().await.unwrap();
        assert!(rendered_load(&pool, "lifecycle", 0, 12).await.unwrap().is_empty());
        rendered_put(&pool, "lifecycle", rendered_fixture(0, 3)).await.unwrap();
        let mut tx = pool.begin().await.unwrap();
        replace_transcript_tx(&mut tx, "lifecycle", &[json!({"role": "user", "content": "new"})], 4).await.unwrap();
        tx.commit().await.unwrap();
        assert!(rendered_load(&pool, "lifecycle", 0, 12).await.unwrap().is_empty());
        rendered_put(&pool, "lifecycle", rendered_fixture(0, 0)).await.unwrap();
        sqlx::query("DELETE FROM conversation_sessions WHERE session_id = 'lifecycle'")
            .execute(&pool).await.unwrap();
        assert!(rendered_load(&pool, "lifecycle", 0, 12).await.unwrap().is_empty());
    }

    // 损坏不能作为 HTML 回传；写入失败也不能先删掉可用快照。
    #[tokio::test]
    async fn rendered_rejects_invalid_input_and_corruption_without_plaintext_fallback() {
        rendered_test_dir();
        let pool = test_pool().await;
        seed_rendered_session(&pool, "validation").await;
        rendered_put(&pool, "validation", rendered_fixture(0, 3)).await.unwrap();
        for (id, first, last) in [("", 0, 3), ("validation", -1, 3), ("validation", 3, 2), ("missing", 0, 3)] {
            assert!(rendered_put(&pool, id, rendered_fixture(first, last)).await.is_err());
        }
        let mut huge = rendered_fixture(0, 3);
        huge.html = "x".repeat(RENDERED_PAYLOAD_MAX_BYTES);
        assert!(rendered_put(&pool, "validation", huge).await.unwrap_err().contains("4 MiB"));
        assert_eq!(rendered_load(&pool, "validation", 0, 4).await.unwrap().len(), 1);
        assert!(rendered_load(&pool, "validation", -1, 3).await.is_err());
        assert!(rendered_load(&pool, "validation", 4, 3).await.is_err());
        // 同一事务中重叠清理后 INSERT 失败，旧快照仍然保留。
        sqlx::query("CREATE TRIGGER reject_rendered_insert BEFORE INSERT ON conversation_rendered BEGIN SELECT RAISE(ABORT, 'test write failure'); END")
            .execute(&pool).await.unwrap();
        assert!(rendered_put(&pool, "validation", rendered_fixture(1, 2)).await.is_err());
        assert_eq!(rendered_load(&pool, "validation", 0, 4).await.unwrap().len(), 1);
        sqlx::query("DROP TRIGGER reject_rendered_insert").execute(&pool).await.unwrap();
        for (statement, expected_error) in [
            ("UPDATE conversation_rendered SET payload = '<div>plaintext</div>'", "not encrypted"),
            ("UPDATE conversation_rendered SET payload = 'lc1:broken'", "local_crypto"),
            ("UPDATE conversation_rendered SET checksum = 'corrupt'", "integrity"),
            ("UPDATE conversation_rendered SET byte_len = 0", "integrity"),
            ("UPDATE conversation_rendered SET last_sequence = 4", "sequence integrity"),
        ] {
            rendered_put(&pool, "validation", rendered_fixture(0, 3)).await.unwrap();
            sqlx::query(statement).execute(&pool).await.unwrap();
            let error = rendered_load(&pool, "validation", 0, 5).await.unwrap_err();
            assert!(error.contains(expected_error), "{statement}: {error}");
        }
        rendered_put(&pool, "validation", rendered_fixture(0, 3)).await.unwrap();
        let wrong_aad = crate::local_crypto::seal("other table content", "events").unwrap();
        sqlx::query("UPDATE conversation_rendered SET payload = ?").bind(wrong_aad).execute(&pool).await.unwrap();
        assert!(rendered_load(&pool, "validation", 0, 5).await.unwrap_err().contains("local_crypto"));
    }

    #[test]
    fn checksum_is_stable_and_detects_a_changed_snapshot() {
        assert_eq!(checksum("{\"sessions\":[]}"), checksum("{\"sessions\":[]}"));
        assert_ne!(
            checksum("{\"sessions\":[]}"),
            checksum("{\"sessions\":[1]}")
        );
    }

    #[test]
    fn segment_limits_are_positive_and_bound_one_hot_write_batch() {
        assert!(MAX_EVENTS_PER_SEGMENT >= 64);
        assert!(MAX_SEGMENT_BYTES >= 1024 * 1024);
    }

    #[tokio::test]
    async fn segment_rollover_and_truncate_preserve_the_retained_prefix() {
        let pool = test_pool().await;
        let session = json!({"id": "large-session", "memory": {}});
        let mut tx = pool.begin().await.unwrap();
        upsert_session_tx(&mut tx, &session, false, 1)
            .await
            .unwrap();
        for sequence in 0..=MAX_EVENTS_PER_SEGMENT {
            insert_event_tx(
                &mut tx,
                "large-session",
                sequence,
                &json!({"role": "user", "content": format!("turn-{sequence}")}),
                1,
            )
            .await
            .unwrap();
        }
        tx.commit().await.unwrap();

        let segments = sqlx::query(
            "SELECT segment_no, event_count, sealed FROM conversation_transcript_segments WHERE session_id = ? ORDER BY segment_no",
        )
        .bind("large-session")
        .fetch_all(&pool)
        .await
        .unwrap();
        assert_eq!(segments.len(), 2);
        assert_eq!(
            segments[0].get::<i64, _>("event_count"),
            MAX_EVENTS_PER_SEGMENT
        );
        assert_eq!(segments[0].get::<i64, _>("sealed"), 1);
        assert_eq!(segments[1].get::<i64, _>("event_count"), 1);

        let mut tx = pool.begin().await.unwrap();
        sqlx::query(
            "DELETE FROM conversation_transcript_events WHERE session_id = ? AND sequence >= ?",
        )
        .bind("large-session")
        .bind(128_i64)
        .execute(&mut *tx)
        .await
        .unwrap();
        refresh_segments_after_truncate_tx(&mut tx, "large-session", 2)
            .await
            .unwrap();
        tx.commit().await.unwrap();

        let messages = session_transcript(&pool, "large-session").await.unwrap();
        assert_eq!(messages.len(), 128);
        assert_eq!(messages[0]["content"], "turn-0");
        assert_eq!(messages[127]["content"], "turn-127");
    }

    #[tokio::test]
    async fn plan_marker_survives_window_and_atomic_retry() {
        let pool = test_pool().await;
        let id = "plan-recovery";
        let session = json!({"id": id, "memory": {}});
        let user = json!({"role":"user","content":"规划"});
        let marker = json!({"role":"system","content":"","_ideMeta":{"kind":"plan_read_only"}});
        for (seq, event) in [(0, user.clone()), (1, marker.clone())] {
            append_transcript_event(&pool, session.clone(), event, seq, true).await.unwrap();
        }
        // 旧窗口同号写入或截断不能抹去刚提交的限制。
        assert!(append_transcript_event(&pool, session, user.clone(), 1, true).await.is_err());
        assert!(truncate_transcript(&pool, id, 0, Some(1), true).await.is_err());
        let window = transcript_window(&pool, id, 0, 128).await.unwrap();
        assert_eq!(window.messages, vec![user, marker.clone()]);
        // 模拟删除已执行、重写标记失败，事务必须回滚到两条完整记录。
        sqlx::query("CREATE TRIGGER reject_marker BEFORE INSERT ON conversation_transcript_events
                     BEGIN SELECT RAISE(ABORT, 'fixture failure'); END")
            .execute(&pool).await.unwrap();
        assert!(truncate_transcript(&pool, id, 0, Some(2), true).await.is_err());
        assert_eq!(transcript_window(&pool, id, 0, 128).await.unwrap().messages, window.messages);
        sqlx::query("DROP TRIGGER reject_marker").execute(&pool).await.unwrap();
        let result = truncate_transcript(&pool, id, 0, Some(2), true).await.unwrap();
        assert_eq!(result.length, 1);
        assert_eq!(transcript_window(&pool, id, 0, 128).await.unwrap().messages, vec![marker]);
    }

    #[tokio::test]
    async fn giant_message_content_is_chunked_previewed_and_reassembled_exactly() {
        let pool = test_pool().await;
        let session = json!({"id": "giant-session", "memory": {}});
        let content = "x".repeat(INLINE_EVENT_CONTENT_BYTES + EVENT_CONTENT_CHUNK_BYTES + 1024);
        let mut tx = pool.begin().await.unwrap();
        upsert_session_tx(&mut tx, &session, false, 1)
            .await
            .unwrap();
        insert_event_tx(
            &mut tx,
            "giant-session",
            0,
            &json!({"role": "assistant", "content": content.clone()}),
            1,
        )
        .await
        .unwrap();
        tx.commit().await.unwrap();

        let row = sqlx::query(
            "SELECT payload, large_content, content_len FROM conversation_transcript_events WHERE session_id = ? AND sequence = 0",
        )
        .bind("giant-session")
        .fetch_one(&pool)
        .await
        .unwrap();
        assert_eq!(row.get::<i64, _>("large_content"), 1);
        assert!(row.get::<String, _>("payload").len() < EVENT_CONTENT_PREVIEW_BYTES * 2);
        assert_eq!(row.get::<i64, _>("content_len"), checked_i64(content.len()));
        let chunk_count = sqlx::query_scalar::<_, i64>(
            "SELECT COUNT(*) FROM conversation_transcript_content_chunks WHERE session_id = ? AND sequence = 0",
        )
        .bind("giant-session")
        .fetch_one(&pool)
        .await
        .unwrap();
        assert!(chunk_count >= 2);

        let window = transcript_window(&pool, "giant-session", 0, 1)
            .await
            .unwrap();
        assert_eq!(window.total, 1);
        assert_eq!(window.messages[0]["_openlumindTranscript"]["chunked"], true);
        assert!(window.messages[0]["content"]
            .as_str()
            .unwrap()
            .contains("full local content is chunked"));
        let full = session_transcript(&pool, "giant-session").await.unwrap();
        assert_eq!(full[0]["content"].as_str().unwrap(), content);
        let slice = transcript_content_slice(&pool, "giant-session", 0, 0, 4096)
            .await
            .unwrap();
        assert_eq!(slice.content, "x".repeat(4096));
        assert!(!slice.complete);
    }

    #[tokio::test]
    async fn giant_utf8_content_pages_forward_without_skipping_characters() {
        let pool = test_pool().await;
        let session = json!({"id": "utf8-session", "memory": {}});
        let content = "界".repeat(400_000);
        let mut tx = pool.begin().await.unwrap();
        upsert_session_tx(&mut tx, &session, false, 1)
            .await
            .unwrap();
        insert_event_tx(
            &mut tx,
            "utf8-session",
            0,
            &json!({"role": "assistant", "content": content.clone()}),
            1,
        )
        .await
        .unwrap();
        tx.commit().await.unwrap();

        let mut offset = 0_i64;
        let mut assembled = String::new();
        loop {
            let page = transcript_content_slice(&pool, "utf8-session", 0, offset, 64 * 1024)
                .await
                .unwrap();
            assert!(
                page.next_offset > offset,
                "content paging must always progress"
            );
            assert_eq!(
                page.content.len(),
                (page.next_offset - page.offset) as usize
            );
            assembled.push_str(&page.content);
            offset = page.next_offset;
            if page.complete {
                break;
            }
        }
        assert_eq!(assembled, content);
    }

    /// A session the user CLOSED must not come back as an open tab.
    ///
    /// Nothing ever deletes from `conversation_sessions`, and `is_closed` only flips to 1 when
    /// a save happens to carry that session inside `closedSessions` — an array built by a
    /// budgeted serializer that drops entries under quota pressure. So a closed session whose
    /// row still reads `is_closed = 0` is the NORMAL case, not an edge case, and hydration used
    /// to push exactly those rows back into `"sessions"` on every single launch.
    #[tokio::test]
    async fn hydration_never_reopens_a_session_the_snapshot_left_out() {
        let pool = test_pool().await;
        for id in ["kept_open", "user_closed_it"] {
            sqlx::query("INSERT INTO conversation_sessions (session_id, session_json, is_closed, updated_at) VALUES (?, ?, 0, 1)")
                .bind(id)
                .bind(format!(r#"{{"id":"{id}","memory":{{}}}}"#))
                .execute(&pool)
                .await
                .unwrap();
        }

        // The frontend still lists one session as open; the other it dropped, because the user
        // closed it. Both rows say is_closed = 0.
        let mut snapshot = json!({
            "sessions": [{"id": "kept_open", "memory": {}}],
            "closedSessions": [],
            "activeIdx": 0,
        });
        hydrate_snapshot(&pool, &mut snapshot).await.unwrap();

        let open: Vec<&str> = snapshot["sessions"]
            .as_array()
            .unwrap()
            .iter()
            .map(|s| s["id"].as_str().unwrap())
            .collect();
        assert_eq!(
            open,
            ["kept_open"],
            "hydration must not add tabs the snapshot omitted"
        );

        // ...but the conversation itself is preserved, just closed — never silently dropped.
        let closed: Vec<&str> = snapshot["closedSessions"]
            .as_array()
            .unwrap()
            .iter()
            .map(|s| s["id"].as_str().unwrap())
            .collect();
        assert_eq!(
            closed,
            ["user_closed_it"],
            "the omitted session must survive as closed"
        );
    }

    #[tokio::test]
    async fn snapshot_hydration_is_metadata_only_and_checks_each_transcript_on_demand() {
        let pool = test_pool().await;
        for id in ["active", "dormant"] {
            sqlx::query("INSERT INTO conversation_sessions (session_id, session_json, is_closed, updated_at) VALUES (?, ?, 0, 1)")
                .bind(id)
                .bind(format!(r#"{{"id":"{id}","memory":{{}}}}"#))
                .execute(&pool)
                .await
                .unwrap();
        }
        let active_payload = r#"{"role":"user","content":"keep"}"#;
        sqlx::query("INSERT INTO conversation_transcript_events (session_id, sequence, segment_no, payload, checksum, byte_len, created_at) VALUES (?, 0, 0, ?, ?, ?, 1)")
            .bind("active")
            .bind(active_payload)
            .bind(checksum(active_payload))
            .bind(checked_i64(active_payload.len()))
            .execute(&pool)
            .await
            .unwrap();
        sqlx::query("INSERT INTO conversation_transcript_events (session_id, sequence, segment_no, payload, checksum, byte_len, created_at) VALUES (?, 0, 0, ?, 'bad', ?, 1)")
            .bind("dormant")
            .bind(active_payload)
            .bind(checked_i64(active_payload.len()))
            .execute(&pool)
            .await
            .unwrap();

        let mut snapshot = json!({
            "sessions": [{"id": "active", "memory": {"transcript": [{"stale": true}]}}],
            "closedSessions": [],
            "activeIdx": 0,
        });
        hydrate_snapshot(&pool, &mut snapshot).await.unwrap();
        let memory = &snapshot["sessions"][0]["memory"];
        assert_eq!(memory["transcript"], json!([]));
        assert_eq!(memory["transcriptCheckpoint"], 1);
        assert_eq!(
            session_transcript(&pool, "active").await.unwrap()[0]["content"],
            "keep"
        );
        assert!(session_transcript(&pool, "dormant").await.is_err());
    }

    #[test]
    fn delete_commands_are_registered_in_the_app_handler() {
        let source = include_str!("lib.rs");
        let comments = regex::Regex::new(r"(?s)/\*.*?\*/|//[^\n]*").unwrap();
        let code = comments.replace_all(source, "");
        let handler = code
            .split("tauri::generate_handler![")
            .nth(1)
            .unwrap()
            .split("];")
            .next()
            .unwrap();
        for command in ["conversation_session_delete", "conversation_deleted_sessions"] {
            assert!(
                handler.contains(&format!("conversation_store::{command},")),
                "missing command: {command}"
            );
        }
    }

    #[tokio::test]
    async fn delete_session_cascades_scrubs_snapshots_and_prevents_resurrection() {
        rendered_test_dir();
        let pool = test_pool().await;

        // 1. Seed two sessions: one with large chunked content + rendered cache, one survivor.
        let giant_content = "x".repeat(INLINE_EVENT_CONTENT_BYTES + 1024);
        let mut tx = pool.begin().await.unwrap();
        upsert_session_tx(
            &mut tx,
            &json!({"id": "victim", "name": "to-delete", "memory": {}}),
            false,
            10,
        )
        .await
        .unwrap();
        upsert_session_tx(
            &mut tx,
            &json!({"id": "survivor", "name": "keep-me", "memory": {}}),
            false,
            20,
        )
        .await
        .unwrap();
        insert_event_tx(
            &mut tx,
            "victim",
            0,
            &json!({"role": "user", "content": giant_content}),
            10,
        )
        .await
        .unwrap();
        insert_event_tx(
            &mut tx,
            "survivor",
            0,
            &json!({"role": "user", "content": "still here"}),
            20,
        )
        .await
        .unwrap();
        tx.commit().await.unwrap();
        rendered_put(&pool, "victim", rendered_fixture(0, 0)).await.unwrap();
        rendered_put(&pool, "survivor", rendered_fixture(0, 0)).await.unwrap();

        // Write both current snapshot and backup history containing the victim session.
        let snap = json!({
            "version": 3,
            "activeIdx": 1,
            "sessions": [
                {"id": "victim", "name": "to-delete", "memory": {}},
                {"id": "survivor", "name": "keep-me", "memory": {}}
            ],
            "closedSessions": [
                {"id": "victim", "name": "to-delete", "memory": {}}
            ]
        });
        let plain = serde_json::to_string(&snap).unwrap();
        let digest = checksum(&plain);
        let sealed = seal_field(&plain, "state").unwrap();
        sqlx::query(
            "INSERT INTO conversation_state (scope, revision, payload, checksum, byte_len, updated_at) VALUES ('main', 2, ?, ?, ?, 20)",
        )
        .bind(&sealed)
        .bind(&digest)
        .bind(checked_i64(plain.len()))
        .execute(&pool)
        .await
        .unwrap();
        sqlx::query(
            "INSERT INTO conversation_state_history (scope, revision, payload, checksum, byte_len, saved_at) VALUES ('main', 1, ?, ?, ?, 10)",
        )
        .bind(&sealed)
        .bind(&digest)
        .bind(checked_i64(plain.len()))
        .execute(&pool)
        .await
        .unwrap();

        // 2. Reject invalid ids.
        assert!(delete_session(&pool, "").await.is_err());
        assert!(delete_session(&pool, "   ").await.is_err());

        // 3. Delete victim and verify cascade + tombstone + snapshot scrubbing.
        let res = delete_session(&pool, "victim").await.unwrap();
        assert_eq!(res.session_id, "victim");
        assert!(res.deleted);

        // Idempotent second delete succeeds with deleted = false.
        let res2 = delete_session(&pool, "victim").await.unwrap();
        assert!(!res2.deleted);

        assert_eq!(deleted_session_ids(&pool).await.unwrap(), vec!["victim"]);

        for (table, sql) in [
            ("conversation_sessions", "SELECT COUNT(*) FROM conversation_sessions WHERE session_id = 'victim'"),
            ("conversation_transcript_segments", "SELECT COUNT(*) FROM conversation_transcript_segments WHERE session_id = 'victim'"),
            ("conversation_transcript_events", "SELECT COUNT(*) FROM conversation_transcript_events WHERE session_id = 'victim'"),
            ("conversation_transcript_content_chunks", "SELECT COUNT(*) FROM conversation_transcript_content_chunks WHERE session_id = 'victim'"),
            ("conversation_rendered", "SELECT COUNT(*) FROM conversation_rendered WHERE session_id = 'victim'"),
        ] {
            let victim_count: i64 = sqlx::query_scalar(sql)
                .fetch_one(&pool)
                .await
                .unwrap();
            assert_eq!(victim_count, 0, "{table} must be cleared for deleted session");
        }
        let survivor_events: i64 = sqlx::query_scalar(
            "SELECT COUNT(*) FROM conversation_transcript_events WHERE session_id = 'survivor'",
        )
        .fetch_one(&pool)
        .await
        .unwrap();
        assert_eq!(survivor_events, 1, "survivor session must remain intact");

        // Snapshot & backup history must both be scrubbed and activeIdx shifted from 1 -> 0.
        let state_row = sqlx::query("SELECT payload, checksum FROM conversation_state WHERE scope = 'main'")
            .fetch_one(&pool)
            .await
            .unwrap();
        let scrubbed = decode_snapshot(state_row.get("payload"), state_row.get("checksum")).unwrap();
        assert_eq!(scrubbed["activeIdx"], 0);
        assert_eq!(scrubbed["sessions"].as_array().unwrap().len(), 1);
        assert_eq!(scrubbed["sessions"][0]["id"], "survivor");
        assert!(scrubbed["closedSessions"].as_array().unwrap().is_empty());

        let hist_row = sqlx::query(
            "SELECT payload, checksum FROM conversation_state_history WHERE scope = 'main' AND revision = 1",
        )
        .fetch_one(&pool)
        .await
        .unwrap();
        let scrubbed_hist =
            decode_snapshot(hist_row.get("payload"), hist_row.get("checksum")).unwrap();
        assert_eq!(scrubbed_hist["sessions"].as_array().unwrap().len(), 1);
        assert_eq!(scrubbed_hist["sessions"][0]["id"], "survivor");
        assert!(scrubbed_hist["closedSessions"].as_array().unwrap().is_empty());

        // 4. Stale snapshot hydration must strip tombstoned sessions instead of resurrecting them.
        let mut stale = json!({
            "activeIdx": 1,
            "sessions": [
                {"id": "victim", "memory": {}},
                {"id": "survivor", "memory": {}}
            ],
            "closedSessions": [{"id": "victim", "memory": {}}]
        });
        hydrate_snapshot(&pool, &mut stale).await.unwrap();
        assert_eq!(stale["activeIdx"], 0);
        assert_eq!(stale["sessions"].as_array().unwrap().len(), 1);
        assert_eq!(stale["sessions"][0]["id"], "survivor");
        assert!(stale["closedSessions"].as_array().unwrap().is_empty());
    }

    #[tokio::test]
    async fn append_transcript_batch_appends_atomically_and_skips_deleted_sessions() {
        let pool = test_pool().await;
        let session = json!({"id": "batch-1", "name": "Batch", "memory": {}});

        let empty = append_transcript_batch(&pool, &session, &[]).await.unwrap();
        assert_eq!(empty.appended, 0);
        assert_eq!(empty.last_sequence, -1);

        let neg_err = append_transcript_batch(
            &pool,
            &session,
            &[ConversationTranscriptEventInput {
                message: json!({"role": "user", "content": "bad"}),
                sequence: -1,
            }],
        )
        .await;
        assert!(neg_err.is_err());

        let big = "a".repeat(INLINE_EVENT_CONTENT_BYTES + 1024);
        let res = append_transcript_batch(
            &pool,
            &session,
            &[
                ConversationTranscriptEventInput {
                    message: json!({"role": "user", "content": "hello"}),
                    sequence: 0,
                },
                ConversationTranscriptEventInput {
                    message: json!({"role": "assistant", "content": big}),
                    sequence: 1,
                },
            ],
        )
        .await
        .unwrap();
        assert_eq!(res.session_id, "batch-1");
        assert_eq!(res.appended, 2);
        assert_eq!(res.last_sequence, 1);

        let loaded = session_transcript(&pool, "batch-1").await.unwrap();
        assert_eq!(loaded.len(), 2);
        assert_eq!(loaded[0]["content"], "hello");
        assert_eq!(
            loaded[1]["content"].as_str().unwrap().len(),
            INLINE_EVENT_CONTENT_BYTES + 1024
        );

        // Tombstoned session must silently skip batch append without resurrecting rows.
        delete_session(&pool, "batch-1").await.unwrap();
        let skipped = append_transcript_batch(
            &pool,
            &session,
            &[ConversationTranscriptEventInput {
                message: json!({"role": "user", "content": "ghost"}),
                sequence: 0,
            }],
        )
        .await
        .unwrap();
        assert_eq!(skipped.appended, 0);
        assert!(session_transcript(&pool, "batch-1").await.unwrap().is_empty());
    }

    #[tokio::test]
    async fn fork_session_copies_full_and_checkpoint_bounded_history_with_chunks_and_rendered() {
        let pool = test_pool().await;
        let src_session = json!({"id": "src-1", "name": "Source", "memory": {}});
        let big = "x".repeat(INLINE_EVENT_CONTENT_BYTES + 2048);

        append_transcript_batch(
            &pool,
            &src_session,
            &[
                ConversationTranscriptEventInput {
                    message: json!({"role": "user", "content": "turn 0"}),
                    sequence: 0,
                },
                ConversationTranscriptEventInput {
                    message: json!({"role": "assistant", "content": big}),
                    sequence: 1,
                },
                ConversationTranscriptEventInput {
                    message: json!({"role": "user", "content": "turn 2"}),
                    sequence: 2,
                },
                ConversationTranscriptEventInput {
                    message: json!({"role": "assistant", "content": "turn 3"}),
                    sequence: 3,
                },
            ],
        )
        .await
        .unwrap();

        // Insert rendered snapshots directly (without requiring keychain in headless tests).
        for (first, last, html) in [(0_i64, 1_i64, "<p>r0</p>"), (2_i64, 3_i64, "<p>r1</p>")] {
            sqlx::query(
                "INSERT INTO conversation_rendered (session_id, first_sequence, last_sequence, payload, checksum, byte_len, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?)",
            )
            .bind("src-1")
            .bind(first)
            .bind(last)
            .bind(html)
            .bind(checksum(html))
            .bind(checked_i64(html.len()))
            .bind(now_millis())
            .execute(&pool)
            .await
            .unwrap();
        }

        // Self-fork is rejected.
        assert!(fork_session(&pool, "src-1", &src_session).await.is_err());

        // 1. Full fork (no checkpoint cap).
        let full_target = json!({"id": "fork-full", "name": "Fork Full", "memory": {}});
        let full_res = fork_session(&pool, "src-1", &full_target).await.unwrap();
        assert_eq!(full_res.source_id, "src-1");
        assert_eq!(full_res.session_id, "fork-full");
        assert_eq!(full_res.copied_events, 4);
        assert_eq!(full_res.copied_rendered, 2);

        let forked_msgs = session_transcript(&pool, "fork-full").await.unwrap();
        assert_eq!(forked_msgs.len(), 4);
        assert_eq!(
            forked_msgs[1]["content"].as_str().unwrap().len(),
            INLINE_EVENT_CONTENT_BYTES + 2048
        );
        assert_eq!(forked_msgs[3]["content"], "turn 3");

        // Appending to fork does not mutate source.
        append_transcript_batch(
            &pool,
            &full_target,
            &[ConversationTranscriptEventInput {
                message: json!({"role": "user", "content": "diverged"}),
                sequence: 4,
            }],
        )
        .await
        .unwrap();
        assert_eq!(session_transcript(&pool, "src-1").await.unwrap().len(), 4);
        assert_eq!(session_transcript(&pool, "fork-full").await.unwrap().len(), 5);

        // 2. Checkpoint-bounded fork (first 2 events only).
        let partial_target = json!({
            "id": "fork-part",
            "name": "Fork Partial",
            "memory": {"transcriptCheckpoint": 2}
        });
        let part_res = fork_session(&pool, "src-1", &partial_target).await.unwrap();
        assert_eq!(part_res.copied_events, 2);
        assert_eq!(part_res.copied_rendered, 1);

        let partial_msgs = session_transcript(&pool, "fork-part").await.unwrap();
        assert_eq!(partial_msgs.len(), 2);
        assert_eq!(partial_msgs[0]["content"], "turn 0");
        assert_eq!(
            partial_msgs[1]["content"].as_str().unwrap().len(),
            INLINE_EVENT_CONTENT_BYTES + 2048
        );

        // 3. Deleted target is rejected.
        delete_session(&pool, "deleted-dst").await.unwrap();
        let del_target = json!({"id": "deleted-dst", "name": "Dead", "memory": {}});
        assert!(fork_session(&pool, "src-1", &del_target).await.is_err());
    }

    #[tokio::test]
    async fn window_scoped_snapshots_isolate_secondary_windows_from_main() {
        let pool = test_pool().await;
        assert!(window_scope("").is_err());
        assert!(window_scope("../bad").is_err());
        assert_eq!(window_scope("win-2").unwrap(), "window:win-2");

        let main_snap = json!({
            "activeIdx": 0,
            "sessions": [{"id": "main-chat", "name": "Main", "memory": {"transcript": [{"role": "user", "content": "m0"}]}}],
            "closedSessions": [{"id": "global-closed", "name": "Closed", "closedAt": 100, "memory": {}}]
        });
        let main_save = save_snapshot_for_scope(&pool, SNAPSHOT_SCOPE, main_snap)
            .await
            .unwrap();
        assert_eq!(main_save.revision, 1);
        assert!(!main_save.deferred);
        assert!(!main_save.unchanged);

        let win_scope = window_scope("win-2").unwrap();
        assert!(load_window_snapshot_for_scope(&pool, &win_scope)
            .await
            .unwrap()
            .is_none());

        let win_snap = json!({
            "activeIdx": 0,
            "sessions": [{"id": "win-chat", "name": "Secondary", "memory": {"transcript": [{"role": "user", "content": "w0"}]}}],
            "closedSessions": []
        });
        let win_save = save_snapshot_for_scope(&pool, &win_scope, win_snap.clone())
            .await
            .unwrap();
        assert_eq!(win_save.revision, 1);
        assert!(!win_save.deferred);

        // Unchanged save bumps nothing.
        let win_same = save_snapshot_for_scope(&pool, &win_scope, win_snap)
            .await
            .unwrap();
        assert!(win_same.unchanged);
        assert_eq!(win_same.revision, 1);

        // Secondary window load restores ONLY its own tabs (does not backfill global closed sessions).
        let loaded = load_window_snapshot_for_scope(&pool, &win_scope)
            .await
            .unwrap()
            .expect("secondary window snapshot exists");
        assert_eq!(loaded.snapshot["sessions"].as_array().unwrap().len(), 1);
        assert_eq!(loaded.snapshot["sessions"][0]["id"], "win-chat");
        assert_eq!(
            loaded.snapshot["sessions"][0]["memory"]["transcriptCheckpoint"],
            1
        );
        assert!(loaded.snapshot["closedSessions"]
            .as_array()
            .unwrap()
            .is_empty());

        // Forgetting secondary window deletes its scope without touching main or session history.
        delete_scope_snapshots(&pool, &win_scope).await.unwrap();
        assert!(load_window_snapshot_for_scope(&pool, &win_scope)
            .await
            .unwrap()
            .is_none());
        assert!(load_raw_snapshot_for_scope(&pool, SNAPSHOT_SCOPE)
            .await
            .unwrap()
            .is_some());
        let win_history = session_transcript(&pool, "win-chat").await.unwrap();
        assert_eq!(win_history.len(), 1);
    }

    #[tokio::test]
    async fn conversation_search_matches_multiterm_large_chunks_and_excludes_deleted() {
        let pool = test_pool().await;

        // 1. Older open session with inline + multi-block + tool messages.
        let older_snap = json!({
            "activeIdx": 0,
            "sessions": [{
                "id": "sess-older",
                "name": "旧架构讨论",
                "project": "/work/alpha",
                "memory": {
                    "transcript": [
                        {"role": "user", "content": "请检查 hydraulic valve 压力曲线"},
                        {"role": "tool", "content": "hydraulic valve raw tool dump should not match"},
                        {"role": "assistant", "content": [{"type": "text", "text": "已定位 hydraulic valve 泄压口阻尼问题"}]}
                    ]
                }
            }],
            "closedSessions": [{
                "id": "sess-closed",
                "name": "已关闭会话",
                "project": "/work/beta",
                "closedAt": 200,
                "memory": {
                    "transcript": [
                        {"role": "user", "content": "只提到了 hydraulic 没提另一个词"},
                        {"role": "assistant", "content": format!("{} hydraulic valve 在分块正文末尾命中 {}", "a".repeat(INLINE_EVENT_CONTENT_BYTES + 128), "中文验证")}
                    ]
                }
            }]
        });
        save_snapshot_for_scope(&pool, SNAPSHOT_SCOPE, older_snap)
            .await
            .unwrap();
        // 确保 sess-closed 的 updated_at 更新，排在前面。
        sqlx::query("UPDATE conversation_sessions SET updated_at = 1000 WHERE session_id = 'sess-older'")
            .execute(&pool)
            .await
            .unwrap();
        sqlx::query("UPDATE conversation_sessions SET updated_at = 2000 WHERE session_id = 'sess-closed'")
            .execute(&pool)
            .await
            .unwrap();

        // 2. Deleted session must never appear in search results.
        let deleted_snap = json!({
            "activeIdx": 0,
            "sessions": [{
                "id": "sess-deleted",
                "name": "已删会话",
                "project": "/work/deleted",
                "memory": {"transcript": [{"role": "user", "content": "hydraulic valve deleted"}]}
            }],
            "closedSessions": []
        });
        save_snapshot_for_scope(&pool, "window:tmp", deleted_snap)
            .await
            .unwrap();
        delete_session(&pool, "sess-deleted").await.unwrap();

        // Multi-term case-insensitive AND search.
        let res = search_conversations(&pool, "HYDRAULIC   valve", 10)
            .await
            .unwrap();
        assert_eq!(res.searched, 2);
        assert_eq!(res.unreadable, 0);
        assert_eq!(res.missing, 0);
        assert_eq!(res.hits.len(), 3, "tool row and single-term row must be excluded: {:?}", res.hits);

        // Newest session (sess-closed, chunked large content at sequence 1) comes first.
        assert_eq!(res.hits[0].session_id, "sess-closed");
        assert_eq!(res.hits[0].name, "已关闭会话");
        assert_eq!(res.hits[0].project, "/work/beta");
        assert!(res.hits[0].closed);
        assert_eq!(res.hits[0].role, "assistant");
        assert_eq!(res.hits[0].index, 1);
        assert!(res.hits[0].snippet.contains("hydraulic valve"));
        assert!(res.hits[0].snippet.contains("中文验证"));

        // Older session: sequence 2 (array content) before sequence 0.
        assert_eq!(res.hits[1].session_id, "sess-older");
        assert!(!res.hits[1].closed);
        assert_eq!(res.hits[1].role, "assistant");
        assert_eq!(res.hits[1].index, 2);
        assert_eq!(res.hits[2].session_id, "sess-older");
        assert_eq!(res.hits[2].role, "user");
        assert_eq!(res.hits[2].index, 0);

        // Verify exact camelCase JSON keys consumed by 0.14.31 frontend KWt().
        let wire = serde_json::to_value(&res).unwrap();
        let first = &wire["hits"][0];
        for key in ["sessionId", "name", "project", "updatedAt", "closed", "role", "snippet", "index"] {
            assert!(first.get(key).is_some(), "missing expected camelCase key `{key}` in {first}");
        }

        // Limit cap & empty query.
        let limited = search_conversations(&pool, "hydraulic valve", 1).await.unwrap();
        assert_eq!(limited.hits.len(), 1);
        let empty = search_conversations(&pool, "   ", 10).await.unwrap();
        assert!(empty.hits.is_empty());
        assert_eq!(empty.searched, 0);
    }

    #[tokio::test]
    async fn conversation_search_reports_unreadable_sessions_and_missing_events_honestly() {
        let pool = test_pool().await;
        // 1. Unreadable session JSON.
        sqlx::query(
            "INSERT INTO conversation_sessions (session_id, session_json, is_closed, updated_at) VALUES (?, ?, 0, 3000)",
        )
        .bind("sess-corrupt")
        .bind("not-valid-json{{{")
        .execute(&pool)
        .await
        .unwrap();

        // 2. Readable session with one corrupt event checksum + one valid event.
        let snap = json!({
            "activeIdx": 0,
            "sessions": [{
                "id": "sess-partial",
                "name": "部分损坏",
                "memory": {
                    "transcript": [
                        {"role": "user", "content": "needle broken"},
                        {"role": "assistant", "content": "needle intact"}
                    ]
                }
            }],
            "closedSessions": []
        });
        save_snapshot_for_scope(&pool, SNAPSHOT_SCOPE, snap)
            .await
            .unwrap();
        sqlx::query(
            "UPDATE conversation_transcript_events SET checksum = 'deadbeef' WHERE session_id = 'sess-partial' AND sequence = 0",
        )
        .execute(&pool)
        .await
        .unwrap();

        let res = search_conversations(&pool, "needle", 10).await.unwrap();
        assert_eq!(res.unreadable, 1);
        assert_eq!(res.missing, 1);
        assert_eq!(res.searched, 1);
        assert_eq!(res.hits.len(), 1);
        assert_eq!(res.hits[0].index, 1);
    }

    #[tokio::test]
    async fn conversation_search_profile_isolation_reads_only_selected_dir() {
        let root = std::env::temp_dir().join(format!("conversation-search-{}", uuid::Uuid::new_v4()));
        let prod = root.join("ai.openlumind");
        let dev = root.join("ai.openlumind.dev");

        for (dir, id, text) in [
            (&prod, "s-prod", "stable marker alpha"),
            (&dev, "s-dev", "dev marker beta"),
        ] {
            let p = open_pool_in_dir(dir).await.unwrap();
            let snap = json!({
                "activeIdx": 0,
                "sessions": [{
                    "id": id,
                    "name": id,
                    "memory": {"transcript": [{"role": "user", "content": text}]}
                }],
                "closedSessions": []
            });
            save_snapshot_for_scope(&p, SNAPSHOT_SCOPE, snap).await.unwrap();
            p.close().await;
        }

        let dev_own = search_conversations_in_dir(&dev, "dev marker", 10).await.unwrap();
        assert_eq!(dev_own.hits.len(), 1);
        assert_eq!(dev_own.hits[0].session_id, "s-dev");
        let dev_other = search_conversations_in_dir(&dev, "stable marker", 10).await.unwrap();
        assert!(dev_other.hits.is_empty());

        let prod_own = search_conversations_in_dir(&prod, "stable marker", 10).await.unwrap();
        assert_eq!(prod_own.hits.len(), 1);
        assert_eq!(prod_own.hits[0].session_id, "s-prod");

        // Removing dev DB must return empty without creating a DB or falling back to prod.
        std::fs::remove_file(dev.join("conversations.sqlite3")).unwrap();
        let after_rm = search_conversations_in_dir(&dev, "stable marker", 10).await.unwrap();
        assert!(after_rm.hits.is_empty());
        assert_eq!(after_rm.searched, 0);
        assert!(!dev.join("conversations.sqlite3").exists());
        let _ = std::fs::remove_dir_all(&root);
    }

    #[test]
    fn conversation_search_is_wired_to_conversation_store_not_compat_stub() {
        let lib_code: String = include_str!("lib.rs")
            .lines()
            .map(|line| line.split("//").next().unwrap_or(""))
            .collect::<Vec<_>>()
            .join("\n");
        let real_reg = format!("conversation_store::{},", "conversation_search");
        let old_reg = format!("openlumind_compat::{},", "conversation_search");
        assert!(lib_code.contains(&real_reg), "lib.rs 未注册 {real_reg}");
        assert!(!lib_code.contains(&old_reg), "lib.rs 仍指向旧桩 {old_reg}");
    }

    #[tokio::test]
    async fn stored_sessions_events_chunks_and_snapshots_are_encrypted_at_rest() {
        let pool = test_pool().await;
        let secret_marker = "TOP_SECRET_CONVERSATION_TOKEN_98765";
        let big_secret = format!("{secret_marker}-{}", "z".repeat(INLINE_EVENT_CONTENT_BYTES + 2048));
        let snap = json!({
            "version": 3,
            "activeIdx": 0,
            "sessions": [{
                "id": "enc-s1",
                "name": format!("Name-{secret_marker}"),
                "memory": {
                    "transcript": [{"role": "user", "content": big_secret}]
                }
            }],
            "closedSessions": []
        });
        let mut tx = pool.begin().await.unwrap();
        upsert_session_tx(&mut tx, &snap["sessions"][0], false, 1).await.unwrap();
        insert_event_tx(&mut tx, "enc-s1", 0, &snap["sessions"][0]["memory"]["transcript"][0], 1)
            .await
            .unwrap();
        tx.commit().await.unwrap();

        let sess_raw: String = sqlx::query_scalar("SELECT session_json FROM conversation_sessions WHERE session_id = 'enc-s1'")
            .fetch_one(&pool).await.unwrap();
        let evt_raw: String = sqlx::query_scalar("SELECT payload FROM conversation_transcript_events WHERE session_id = 'enc-s1'")
            .fetch_one(&pool).await.unwrap();
        let chunk_raw: String = sqlx::query_scalar("SELECT content FROM conversation_transcript_content_chunks WHERE session_id = 'enc-s1' LIMIT 1")
            .fetch_one(&pool).await.unwrap();

        for raw in [&sess_raw, &evt_raw, &chunk_raw] {
            assert!(raw.starts_with("lc1:"), "stored field must be lc1-encrypted, got {}", &raw[..raw.len().min(32)]);
            assert!(!raw.contains(secret_marker), "plaintext leaked into stored DB column");
        }
    }

    fn checklist_test_dir() -> std::path::PathBuf {
        let dir = std::env::temp_dir().join(format!("openlumind-checklist-{}", uuid::Uuid::new_v4()));
        std::fs::create_dir_all(&dir).unwrap();
        dir
    }

    /// 用户勾选优先于模型；旧版本写入被拒绝；文件库重开后清单仍在。
    #[tokio::test]
    async fn checklist_user_override_beats_model_writes_and_survives_reopen() {
        let dir = checklist_test_dir();
        let url = format!("sqlite://{}?mode=rwc", dir.join("conversations.sqlite3").display());
        let pool = SqlitePoolOptions::new().max_connections(1).connect(&url).await.unwrap();
        setup_schema(&pool).await.unwrap();

        let created = checklist_write(&pool, "s1", "step-1", "pending".into(), 0, false, None, None)
            .await
            .unwrap();
        assert!(created.applied);
        assert_eq!(created.step.version, 1);
        assert!(!created.step.user_override);
        assert!(created.step.safe_to_retry);

        // 模型派发写入：operationId 变化 → dispatched，恢复时要求先核对。
        let dispatched = checklist_write(
            &pool, "s1", "step-1", "active".into(), created.step.version, false, Some("op-1".into()), None,
        )
        .await
        .unwrap();
        assert!(dispatched.applied);
        assert_eq!(dispatched.step.operation_state, "dispatched");
        assert!(dispatched.step.needs_verification);
        assert!(!dispatched.step.safe_to_retry);

        // 用户手动改状态：userOverride 落盘，未显式给状态时视为已确认。
        let user = checklist_write(
            &pool, "s1", "step-1", "done".into(), dispatched.step.version, true, None, None,
        )
        .await
        .unwrap();
        assert!(user.applied);
        assert!(user.step.user_override);
        assert_eq!(user.step.operation_state, "confirmed");

        // 模型拿任何版本都不能覆盖 userOverride 行。
        let model = checklist_write(
            &pool, "s1", "step-1", "active".into(), user.step.version, false, Some("op-2".into()), None,
        )
        .await
        .unwrap();
        assert!(!model.applied);
        assert_eq!(model.reason.as_deref(), Some("user_override"));
        assert_eq!(model.step.status, "done");

        // 用户自己的写入即使带着界面上的旧版本号也必须生效（用户是权威操作）。
        let user_stale = checklist_write(
            &pool, "s1", "step-1", "active".into(), 0, true, None, None,
        )
        .await
        .unwrap();
        assert!(user_stale.applied, "用户写入不能被旧版本挡住");
        assert_eq!(user_stale.step.status, "active");
        assert!(user_stale.step.user_override);
        // 复原成 done，后面的断言按用户最终状态检查。
        let user_done = checklist_write(
            &pool, "s1", "step-1", "done".into(), user_stale.step.version, true, None, None,
        )
        .await
        .unwrap();
        assert!(user_done.applied);

        // 非 userOverride 行的旧版本写入被拒绝（CAS）。
        checklist_write(&pool, "s1", "step-2", "pending".into(), 0, false, None, None).await.unwrap();
        let bumped = checklist_write(&pool, "s1", "step-2", "active".into(), 1, false, None, None).await.unwrap();
        assert!(bumped.applied);
        let stale = checklist_write(&pool, "s1", "step-2", "done".into(), 1, false, None, None).await.unwrap();
        assert!(!stale.applied);
        assert_eq!(stale.reason.as_deref(), Some("stale_version"));

        pool.close().await;
        let pool = SqlitePoolOptions::new().max_connections(1).connect(&url).await.unwrap();
        setup_schema(&pool).await.unwrap();
        let steps = checklist_read(&pool, "s1").await.unwrap();
        assert_eq!(steps.len(), 2, "重开后清单必须还在");
        let step = steps.iter().find(|step| step.step_id == "step-1").unwrap();
        assert_eq!(step.status, "done");
        assert!(step.user_override);
        assert!(!step.needs_verification);
        let other = steps.iter().find(|step| step.step_id == "step-2").unwrap();
        assert_eq!(other.status, "active");
        assert_eq!(other.version, 2);
        pool.close().await;
        let _ = std::fs::remove_dir_all(&dir);
    }

    /// 已派发但结果未知的步骤恢复时不能当成功，也不能直接重放；迟到的旧回执
    /// 不能改当前步骤。
    #[tokio::test]
    async fn checklist_recovers_unknown_operations_for_verification_not_replay() {
        let pool = test_pool().await;
        checklist_write(&pool, "s2", "build", "active".into(), 0, false, Some("op-live".into()), None)
            .await
            .unwrap();
        let recovered = checklist_read(&pool, "s2").await.unwrap();
        assert_eq!(recovered.len(), 1);
        assert!(recovered[0].needs_verification);
        assert!(!recovered[0].safe_to_retry);
        assert_eq!(recovered[0].last_operation_id.as_deref(), Some("op-live"));

        let late = checklist_confirm(&pool, "s2", "build", "op-old", "confirmed", Some("done".into()))
            .await
            .unwrap();
        assert!(!late.applied);
        assert_eq!(late.reason.as_deref(), Some("operation_mismatch"));
        assert!(late.step.needs_verification, "旧回执不能清掉未核对状态");

        let confirmed = checklist_confirm(&pool, "s2", "build", "op-live", "confirmed", Some("done".into()))
            .await
            .unwrap();
        assert!(confirmed.applied);
        assert_eq!(confirmed.step.operation_state, "confirmed");
        assert!(!confirmed.step.needs_verification);
        assert!(!confirmed.step.safe_to_retry);

        // 回执到达但结果仍是 unknown：依旧必须核对，不能放回可重放待办。
        checklist_write(&pool, "s2", "deploy", "active".into(), 0, false, Some("op-deploy".into()), None)
            .await
            .unwrap();
        let unknown = checklist_confirm(&pool, "s2", "deploy", "op-deploy", "unknown", None)
            .await
            .unwrap();
        assert!(unknown.applied);
        assert_eq!(unknown.step.operation_state, "unknown");
        assert!(unknown.step.needs_verification);
        assert!(!unknown.step.safe_to_retry);
    }

    #[tokio::test]
    async fn deleting_a_session_removes_its_checklist_rows() {
        let pool = test_pool().await;
        let mut tx = pool.begin().await.unwrap();
        upsert_session_tx(&mut tx, &json!({"id": "victim", "memory": {}}), false, 1).await.unwrap();
        tx.commit().await.unwrap();
        checklist_write(&pool, "victim", "step", "pending".into(), 0, false, None, None).await.unwrap();
        assert_eq!(checklist_read(&pool, "victim").await.unwrap().len(), 1);
        delete_session(&pool, "victim").await.unwrap();
        assert!(checklist_read(&pool, "victim").await.unwrap().is_empty());
    }

    #[test]
    fn checklist_commands_are_registered_in_the_app_handler() {
        let source = include_str!("lib.rs");
        let comments = regex::Regex::new(r"(?s)/\*.*?\*/|//[^\n]*").unwrap();
        let code = comments.replace_all(source, "");
        let handler = code.split("tauri::generate_handler![").nth(1).unwrap()
            .split("];").next().unwrap();
        for command in [
            "conversation_checklist_read",
            "conversation_checklist_write",
            "conversation_checklist_confirm",
        ] {
            assert!(
                handler.contains(&format!("conversation_store::{command},")),
                "missing command: {command}"
            );
        }
    }

    #[tokio::test]
    async fn archive_error_log_writes_sanitized_jsonl_with_0600_mode_and_rotation() {
        crate::local_crypto::ensure_test_key();
        let dir = std::env::temp_dir().join(format!("openlumind-arch-err-{}", uuid::Uuid::new_v4()));
        std::fs::create_dir_all(&dir).unwrap();
        let pool = open_pool_in_dir(&dir).await.unwrap();

        // Seed corrupt primary state with no backup to trigger real save failure + error log.
        sqlx::query(
            "INSERT INTO conversation_state (scope, revision, payload, checksum, byte_len, updated_at) VALUES ('main', 1, 'lc1:corrupt', 'bad', 10, 1)",
        )
        .execute(&pool)
        .await
        .unwrap();

        let snap = json!({
            "activeIdx": 0,
            "sessions": [{
                "id": "secret-session-id",
                "name": "SECRET_USER_TITLE_SHOULD_NOT_LEAK",
                "memory": {"transcript": [{"role": "user", "content": "SECRET_CHAT_BODY_DO_NOT_LOG"}]}
            }],
            "closedSessions": []
        });
        let err = save_snapshot_for_scope_with_diag(
            &pool,
            SNAPSHOT_SCOPE,
            snap,
            Some(&dir),
            "conversation_snapshot_save",
        )
        .await
        .unwrap_err();
        assert!(err.contains("corrupt"), "{err}");

        let log_path = dir.join(ARCHIVE_ERRORS_FILE);
        let raw = std::fs::read_to_string(&log_path).unwrap();
        assert!(!raw.contains("SECRET_CHAT_BODY_DO_NOT_LOG"));
        assert!(!raw.contains("SECRET_USER_TITLE_SHOULD_NOT_LEAK"));
        assert!(!raw.contains("secret-session-id"));
        let entry: Value = serde_json::from_str(raw.trim()).unwrap();
        assert_eq!(entry["command"], "conversation_snapshot_save");
        assert_eq!(entry["scope"], "main");
        assert_eq!(entry["stage"], "health_check");
        assert_eq!(entry["errorCode"], "state_corrupt_no_backup");
        assert_eq!(entry["sessionCount"], 1);
        assert!(entry["ts"].as_i64().unwrap() > 0);

        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            let mode = std::fs::metadata(&log_path).unwrap().permissions().mode() & 0o777;
            assert_eq!(mode, 0o600, "archive-errors.jsonl must be 0600");
        }

        // Verify size-based rotation when log >= ARCHIVE_ERRORS_MAX_BYTES.
        std::fs::write(&log_path, vec![b'x'; ARCHIVE_ERRORS_MAX_BYTES as usize]).unwrap();
        record_archive_error(
            Some(&dir),
            "conversation_window_snapshot_save",
            "window:sub-1",
            "tx_commit",
            "database is locked /Users/alice/secret",
            1234,
            3,
            42,
        );
        let rotated = dir.join(format!("{ARCHIVE_ERRORS_FILE}.1"));
        assert!(rotated.exists(), "oversized archive-errors.jsonl must rotate");
        let rotated_content = std::fs::read_to_string(&log_path).unwrap();
        let entry2: Value = serde_json::from_str(rotated_content.trim()).unwrap();
        assert_eq!(entry2["errorCode"], "sqlite_busy");
        assert_eq!(entry2["scope"], "window:sub-1");
        assert_eq!(entry2["payloadBytes"], 1234);

        pool.close().await;
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[tokio::test]
    async fn concurrent_snapshot_saves_and_transcript_appends_never_fail_with_lock_contention() {
        crate::local_crypto::ensure_test_key();
        let dir = std::env::temp_dir().join(format!("openlumind-conc-{}", uuid::Uuid::new_v4()));
        let pool = open_pool_in_dir(&dir).await.unwrap();

        let limit: i64 = sqlx::query_scalar("PRAGMA journal_size_limit")
            .fetch_one(&pool)
            .await
            .unwrap();
        assert_eq!(limit, 16_777_216);
        let autockpt: i64 = sqlx::query_scalar("PRAGMA wal_autocheckpoint")
            .fetch_one(&pool)
            .await
            .unwrap();
        assert_eq!(autockpt, 1000);

        // Seed 20 sessions with initial event 0.
        let mut sessions = Vec::new();
        for i in 0..20 {
            let sid = format!("conc-s-{i}");
            let sess = json!({
                "id": sid,
                "name": format!("Session {i}"),
                "memory": {
                    "transcript": [{"role": "user", "content": format!("init-{i}")}]
                }
            });
            sessions.push(sess);
        }
        save_snapshot_for_scope(
            &pool,
            SNAPSHOT_SCOPE,
            json!({"activeIdx": 0, "sessions": sessions, "closedSessions": []}),
        )
        .await
        .unwrap();

        // Concurrently append transcript events to session 0 while saving snapshots across 8 tasks.
        let mut handles = Vec::new();
        for seq in 1..=8_i64 {
            let p = pool.clone();
            handles.push(tokio::spawn(async move {
                append_transcript_batch(
                    &p,
                    &json!({"id": "conc-s-0", "name": "Session 0", "memory": {}}),
                    &[ConversationTranscriptEventInput {
                        sequence: seq,
                        message: json!({"role": "assistant", "content": format!("reply-{seq}")}),
                    }],
                )
                .await
                .map(|_| ())
            }));
        }
        for round in 0..6_i64 {
            let p = pool.clone();
            let d = dir.clone();
            handles.push(tokio::spawn(async move {
                let mut arr = Vec::new();
                for i in 0..20 {
                    let ckpt = if i == 0 { 1 } else { 1 };
                    arr.push(json!({
                        "id": format!("conc-s-{i}"),
                        "name": if i == 1 { format!("Updated-{round}") } else { format!("Session {i}") },
                        "memory": {
                            "transcript": [],
                            "transcriptCheckpoint": ckpt,
                            "recent": [{"role": "user", "content": format!("init-{i}")}]
                        }
                    }));
                }
                save_snapshot_for_scope_with_diag(
                    &p,
                    SNAPSHOT_SCOPE,
                    json!({"activeIdx": 0, "sessions": arr, "closedSessions": []}),
                    Some(&d),
                    "conversation_snapshot_save",
                )
                .await
                .map(|_| ())
            }));
        }

        for h in handles {
            h.await.unwrap().expect("concurrent save/append must not hit SQLite busy/lock failure");
        }
        assert!(!dir.join(ARCHIVE_ERRORS_FILE).exists());
        let events = session_transcript(&pool, "conc-s-0").await.unwrap();
        assert_eq!(events.len(), 9, "all 8 concurrent appends + initial event must survive");
        pool.close().await;
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[tokio::test]
    async fn checkpoint_behind_journal_race_aligns_or_backfills_without_losing_events() {
        let pool = test_pool().await;
        let sess_meta = json!({"id": "race-1", "name": "Race 1", "memory": {}});
        append_transcript_batch(
            &pool,
            &sess_meta,
            &[
                ConversationTranscriptEventInput { sequence: 0, message: json!({"role": "user", "content": "m0"}) },
                ConversationTranscriptEventInput { sequence: 1, message: json!({"role": "assistant", "content": "m1"}) },
                ConversationTranscriptEventInput { sequence: 2, message: json!({"role": "user", "content": "m2"}) },
            ],
        )
        .await
        .unwrap();

        // Case A: externalized snapshot arrives with checkpoint=5 while SQLite only has 3 events (race/lag).
        let lagged_snap = json!({
            "activeIdx": 0,
            "sessions": [{
                "id": "race-1",
                "name": "Race 1",
                "memory": {
                    "transcript": [],
                    "transcriptCheckpoint": 5,
                    "recent": [{"role": "user", "content": "m2"}, {"role": "assistant", "content": "m3-pending"}]
                }
            }],
            "closedSessions": []
        });
        let saved = save_snapshot_for_scope(&pool, SNAPSHOT_SCOPE, lagged_snap)
            .await
            .expect("checkpoint lag race must align instead of failing entire snapshot");
        assert_eq!(saved.revision, 1);

        // Stored checkpoint in snapshot was safely aligned to 3.
        let raw_loaded = load_raw_snapshot_for_scope(&pool, SNAPSHOT_SCOPE).await.unwrap().unwrap();
        assert_eq!(raw_loaded.1["sessions"][0]["memory"]["transcriptCheckpoint"], 3);

        // Delayed transcript appends arrive right after -> all 5 events present & hydrated checkpoint == 5.
        append_transcript_batch(
            &pool,
            &sess_meta,
            &[
                ConversationTranscriptEventInput { sequence: 3, message: json!({"role": "assistant", "content": "m3"}) },
                ConversationTranscriptEventInput { sequence: 4, message: json!({"role": "user", "content": "m4"}) },
            ],
        )
        .await
        .unwrap();
        let mut hydrated = raw_loaded.1;
        hydrate_snapshot(&pool, &mut hydrated).await.unwrap();
        assert_eq!(hydrated["sessions"][0]["memory"]["transcriptCheckpoint"], 5);
        assert_eq!(session_transcript(&pool, "race-1").await.unwrap().len(), 5);

        // Case B: snapshot carries inline un-flushed tail alongside checkpoint -> Rust backfills events.
        let backfill_snap = json!({
            "activeIdx": 0,
            "sessions": [{
                "id": "race-1",
                "name": "Race 1",
                "memory": {
                    "transcriptOffset": 5,
                    "transcript": [
                        {"role": "assistant", "content": "m5"},
                        {"role": "user", "content": "m6"}
                    ],
                    "transcriptCheckpoint": 7,
                    "recent": [{"role": "user", "content": "m6"}]
                }
            }],
            "closedSessions": []
        });
        save_snapshot_for_scope(&pool, SNAPSHOT_SCOPE, backfill_snap).await.unwrap();
        let all_events = session_transcript(&pool, "race-1").await.unwrap();
        assert_eq!(all_events.len(), 7);
        assert_eq!(all_events[5]["content"], "m5");
        assert_eq!(all_events[6]["content"], "m6");
    }

    #[tokio::test]
    async fn unchanged_sessions_skip_reencryption_and_giant_snapshot_slims_safely() {
        let pool = test_pool().await;
        let big_msg = json!({
            "role": "assistant",
            "content": "C".repeat(20_000),
            "reasoning": "R".repeat(6_000),
            "_ideMeta": {"trace": "T".repeat(1_000)}
        });
        let big_fh = (0..12)
            .map(|i| json!({
                "seq": i,
                "at": 1000 + i,
                "files": (0..60).map(|j| json!({"path": format!("/tmp/f-{j}.txt"), "existed": true, "backup": "B".repeat(3000)})).collect::<Vec<_>>()
            }))
            .collect::<Vec<_>>();
        let make_bloated = |id: &str, name: &str| {
            json!({
                "id": id,
                "name": name,
                "fileHistory": big_fh,
                "ctxFloor": {"total": 1000, "cycle": {"requests": (0..20).map(|k| json!({"id": k, "tokens": 10})).collect::<Vec<_>>()}},
                "lastRun": {"outcome": "ok", "result": "Z".repeat(2500)},
                "html": "<div>stale-html</div>",
                "memory": {
                    "totalTurns": 40,
                    "transcriptCheckpoint": 0,
                    "transcript": [],
                    "recent": vec![big_msg.clone(); 30],
                    "archive": (0..200).map(|t| json!({"turn": t, "role": "user", "text": "A".repeat(900)})).collect::<Vec<_>>(),
                    "summaryHistory": [{"text": "S".repeat(4000)}, {"text": "S2".repeat(4000)}, {"text": "S3".repeat(4000)}],
                    "summaries": [{"range": "0-10", "text": "sum"}],
                    "invokedSkills": [{"name": "sk1"}]
                }
            })
        };

        let open: Vec<Value> = (0..24)
            .map(|i| make_bloated(&format!("s-{i}"), &format!("Name-{i}")))
            .collect();
        let closed: Vec<Value> = (0..8)
            .map(|i| make_bloated(&format!("c-{i}"), &format!("Closed-{i}")))
            .collect();
        let raw_snap = json!({"activeIdx": 0, "sessions": open, "closedSessions": closed});
        let raw_bytes = serde_json::to_string(&raw_snap).unwrap().len();

        let save1 = save_snapshot_for_scope(&pool, SNAPSHOT_SCOPE, raw_snap.clone())
            .await
            .unwrap();
        assert!(!save1.unchanged);
        assert!(save1.bytes * 5 < raw_bytes, "expected >5x slimming: raw={raw_bytes}, saved={}", save1.bytes);

        let loaded = load_raw_snapshot_for_scope(&pool, SNAPSHOT_SCOPE).await.unwrap().unwrap().1;
        assert!(loaded["closedSessions"][0].get("fileHistory").is_none());
        assert!(loaded["closedSessions"][0].get("ctxFloor").is_none());
        assert!(loaded["closedSessions"][0]["memory"].get("archive").is_none());
        assert_eq!(loaded["closedSessions"][0]["memory"]["recent"].as_array().unwrap().len(), 2);
        assert!(loaded["sessions"][5]["memory"].get("archive").is_none());
        assert!(loaded["sessions"][5]["ctxFloor"].get("cycle").is_none());

        // Capture encrypted ciphertext for all sessions before modifying only s-0.
        let before_cipher: HashMap<String, String> = sqlx::query("SELECT session_id, session_json FROM conversation_sessions")
            .fetch_all(&pool)
            .await
            .unwrap()
            .into_iter()
            .map(|r| (r.get("session_id"), r.get("session_json")))
            .collect();

        let mut modified_snap = raw_snap.clone();
        modified_snap["sessions"][0]["name"] = json!("Name-0-Updated");
        let save2 = save_snapshot_for_scope(&pool, SNAPSHOT_SCOPE, modified_snap.clone())
            .await
            .unwrap();
        assert_eq!(save2.revision, 2);

        let after_cipher: HashMap<String, String> = sqlx::query("SELECT session_id, session_json FROM conversation_sessions")
            .fetch_all(&pool)
            .await
            .unwrap()
            .into_iter()
            .map(|r| (r.get("session_id"), r.get("session_json")))
            .collect();

        assert_ne!(before_cipher["s-0"], after_cipher["s-0"], "changed session must be updated");
        for (sid, prev) in &before_cipher {
            if sid != "s-0" {
                assert_eq!(prev, &after_cipher[sid], "unchanged session {sid} must skip re-encryption/write");
            }
        }

        // Identical save hits fast unchanged path without bumping revision.
        let save3 = save_snapshot_for_scope(&pool, SNAPSHOT_SCOPE, modified_snap)
            .await
            .unwrap();
        assert!(save3.unchanged);
        assert_eq!(save3.revision, 2);
    }

    #[tokio::test]
    async fn corrupt_or_missing_key_snapshot_still_refuses_overwrite_i1() {
        let dir = std::env::temp_dir().join(format!("openlumind-i1-{}", uuid::Uuid::new_v4()));
        std::fs::create_dir_all(&dir).unwrap();
        let pool = open_pool_in_dir(&dir).await.unwrap();
        crate::local_crypto::ensure_test_key();

        save_snapshot_for_scope(
            &pool,
            SNAPSHOT_SCOPE,
            json!({"activeIdx": 0, "sessions": [{"id": "s1", "memory": {}}], "closedSessions": []}),
        )
        .await
        .unwrap();

        // Corrupt primary without backup -> must refuse overwrite (I1) and record archive-errors.jsonl.
        sqlx::query("DELETE FROM conversation_state_history WHERE scope = 'main'")
            .execute(&pool)
            .await
            .unwrap();
        sqlx::query("UPDATE conversation_state SET checksum = 'tampered' WHERE scope = 'main'")
            .execute(&pool)
            .await
            .unwrap();

        let err = save_snapshot_for_scope_with_diag(
            &pool,
            SNAPSHOT_SCOPE,
            json!({"activeIdx": 0, "sessions": [], "closedSessions": []}),
            Some(&dir),
            "conversation_snapshot_save",
        )
        .await
        .unwrap_err();
        assert!(err.contains("corrupt and no healthy backup"), "{err}");

        let quarantined_count: i64 = sqlx::query_scalar("SELECT COUNT(*) FROM conversation_state_corrupt WHERE scope = 'main'")
            .fetch_one(&pool)
            .await
            .unwrap();
        assert_eq!(quarantined_count, 1);

        let err_log = std::fs::read_to_string(dir.join(ARCHIVE_ERRORS_FILE)).unwrap();
        assert!(err_log.contains("state_corrupt_no_backup"));

        pool.close().await;
        let _ = std::fs::remove_dir_all(&dir);
    }
}
