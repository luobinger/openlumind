//! 会话删除和日记使用同一连接池。工具调用只发生在两个已提交的短事务之间。
use crate::conversation_store::{self, now_millis};
use serde_json::{json, Value};
use sha2::{Digest,Sha256};
use sqlx::{Row, SqlitePool, Sqlite, Transaction};
use tauri::{AppHandle, WebviewWindow};
use uuid::Uuid;

use std::path::{Component, Path, PathBuf};

pub(crate) mod artifacts;
mod journal;
pub(crate) mod schedule;
use journal::dispatch;
#[cfg(test)] mod tests;
const V1: &str = include_str!("v1.sql");
const V2: &str = include_str!("v2.sql");
const V3: &str = include_str!("v3.sql");
type Tx = Transaction<'static, Sqlite>;
type Reply = Result<Value,String>;
pub(crate) fn hash(s:&str)->String { format!("{:x}",Sha256::digest(s.as_bytes())) }
fn db(e:sqlx::Error)->String {
    match e.as_database_error().and_then(|err|err.code()).as_deref() {
        Some("5"|"6"|"517")=>"STORE_BUSY",
        Some("13")=>"STORE_FULL",
        _=>"STORE_UNAVAILABLE",
    }.into()
}

/// 迁移的 DDL 和版本戳必须同时提交。摘要异常时不接管更高版本或残缺的库。
pub(crate) async fn migrate(pool:&SqlitePool)->Result<(),String>{
    let mut tx=pool.begin_with("BEGIN IMMEDIATE").await.map_err(db)?;
    sqlx::query("CREATE TABLE IF NOT EXISTS agent_schema_migrations(version INTEGER PRIMARY KEY,applied_ms INTEGER NOT NULL,digest TEXT NOT NULL)").execute(&mut *tx).await.map_err(db)?;
    let existing_count:i64=sqlx::query_scalar("SELECT COUNT(*) FROM agent_schema_migrations").fetch_one(&mut *tx).await.map_err(db)?;
    if existing_count==0 {
        sqlx::raw_sql(V1).execute(&mut *tx).await.map_err(db)?;
        sqlx::query("INSERT INTO agent_schema_migrations VALUES(1,?,?)").bind(now_millis()).bind(hash(V1)).execute(&mut *tx).await.map_err(db)?;
    }
    let v1_ok:i64=sqlx::query_scalar("SELECT COUNT(*) FROM agent_schema_migrations WHERE version=1 AND digest=?").bind(hash(V1)).fetch_one(&mut *tx).await.map_err(db)?;
    if v1_ok!=1 {return Err("SCHEMA_MISMATCH".into())}
    let v2_exists:i64=sqlx::query_scalar("SELECT COUNT(*) FROM agent_schema_migrations WHERE version=2").fetch_one(&mut *tx).await.map_err(db)?;
    if v2_exists==0 {
        let max_ver:i64=sqlx::query_scalar("SELECT COALESCE(MAX(version),0) FROM agent_schema_migrations").fetch_one(&mut *tx).await.map_err(db)?;
        if max_ver!=1 {return Err("SCHEMA_MISMATCH".into())}
        sqlx::raw_sql(V2).execute(&mut *tx).await.map_err(db)?;
        sqlx::query("INSERT INTO agent_schema_migrations VALUES(2,?,?)").bind(now_millis()).bind(hash(V2)).execute(&mut *tx).await.map_err(db)?;
    }
    let v2_ok:i64=sqlx::query_scalar("SELECT COUNT(*) FROM agent_schema_migrations WHERE version=2 AND digest=?").bind(hash(V2)).fetch_one(&mut *tx).await.map_err(db)?;
    if v2_ok!=1 {return Err("SCHEMA_MISMATCH".into())}
    let v3_exists:i64=sqlx::query_scalar("SELECT COUNT(*) FROM agent_schema_migrations WHERE version=3").fetch_one(&mut *tx).await.map_err(db)?;
    if v3_exists==0 {
        let max_ver:i64=sqlx::query_scalar("SELECT COALESCE(MAX(version),0) FROM agent_schema_migrations").fetch_one(&mut *tx).await.map_err(db)?;
        if max_ver!=2 {return Err("SCHEMA_MISMATCH".into())}
        sqlx::raw_sql(V3).execute(&mut *tx).await.map_err(db)?;
        sqlx::query("INSERT INTO agent_schema_migrations VALUES(3,?,?)").bind(now_millis()).bind(hash(V3)).execute(&mut *tx).await.map_err(db)?;
    }
    check_schema(&mut tx).await?;
    if sqlx::query("PRAGMA foreign_key_check").fetch_optional(&mut *tx).await.map_err(db)?.is_some(){ return Err("STORE_CORRUPT".into()); }
    tx.commit().await.map_err(db)
}

async fn check_schema(tx:&mut Tx)->Result<(),String>{
    let ok:i64=sqlx::query_scalar(
        "SELECT count(*)=3 AND max(version)=3 \
         AND (SELECT count(*) FROM agent_schema_migrations WHERE version=1 AND digest=?)=1 \
         AND (SELECT count(*) FROM agent_schema_migrations WHERE version=2 AND digest=?)=1 \
         AND (SELECT count(*) FROM agent_schema_migrations WHERE version=3 AND digest=?)=1 \
         AND (SELECT foreign_keys FROM pragma_foreign_keys)=1 \
         FROM agent_schema_migrations"
    ).bind(hash(V1)).bind(hash(V2)).bind(hash(V3)).fetch_one(&mut **tx).await.map_err(db)?;
    if ok!=1 {return Err("SCHEMA_MISMATCH".into())}
    Ok(())
}

const FORBIDDEN_HOME_DIRS: &[&str] = &[
    ".lumind",
    ".openlumind",
    ".ssh",
    ".gnupg",
    ".aws",
    "Library/LaunchAgents",
    "Library/Application Support/ai.openlumind",
];

fn same_unix_inode(a: &Path, b: &Path) -> bool {
    #[cfg(unix)]
    {
        use std::os::unix::fs::MetadataExt;
        if let (Ok(ma), Ok(mb)) = (std::fs::metadata(a), std::fs::metadata(b)) {
            return ma.dev() == mb.dev() && ma.ino() == mb.ino();
        }
    }
    a == b
}

fn is_forbidden_user_path(path: &Path) -> Option<&'static str> {
    for comp in path.components() {
        if let Component::Normal(s) = comp {
            if s == ".lumind" {
                return Some(".lumind");
            }
        }
    }
    let home_raw = std::env::var("HOME")
        .or_else(|_| std::env::var("USERPROFILE"))
        .ok()
        .filter(|s| !s.trim().is_empty())?;
    let home = std::fs::canonicalize(&home_raw).unwrap_or_else(|_| PathBuf::from(&home_raw));
    if path == home || same_unix_inode(path, &home) {
        return Some("HOME");
    }
    if let Ok(rel) = path.strip_prefix(&home) {
        if let Some(Component::Normal(first)) = rel.components().next() {
            if first.to_string_lossy().starts_with('.') {
                return Some("HOME_DOTDIR");
            }
        }
    }
    for rel in FORBIDDEN_HOME_DIRS {
        let candidate = home.join(rel);
        if path.starts_with(&candidate) {
            return Some(rel);
        }
        if let Ok(canon) = std::fs::canonicalize(&candidate) {
            if path.starts_with(&canon) {
                return Some(rel);
            }
        }
    }
    None
}

/// 严格校验后台任务的只读项目根路径：拒绝相对路径、父目录穿越、HOME 根目录、
/// `~/.lumind` / `~/.openlumind` 等隐藏敏感目录以及工作区外目标（含软链逃逸）。
pub(crate) fn validate_project_root(root: &str) -> Result<PathBuf, String> {
    if root.is_empty() || root.contains('\0') {
        return Err("SCOPE_REQUIRED: empty or invalid workspace path".into());
    }
    let raw = Path::new(root);
    if !raw.is_absolute() {
        return Err("SCOPE_REQUIRED: workspace path must be absolute".into());
    }
    if raw.components().any(|c| matches!(c, Component::ParentDir)) {
        return Err("SCOPE_REQUIRED: parent traversal is not allowed in workspace path".into());
    }
    if let Some(blocked) = is_forbidden_user_path(raw) {
        return Err(format!("FORBIDDEN_PATH: '{blocked}' is not permitted for background agent access"));
    }
    let checked = crate::files::require_inside_workspace(root, false)
        .map_err(|e| format!("SCOPE_REQUIRED: {e}"))?;
    if let Some(blocked) = is_forbidden_user_path(&checked) {
        return Err(format!("FORBIDDEN_PATH: '{blocked}' is not permitted for background agent access"));
    }
    if !checked.is_dir() {
        return Err("SCOPE_REQUIRED: workspace path must be an existing directory".into());
    }
    Ok(checked)
}

/// 不能单凭前端传来的 sessionId 把记录写到另一个项目。
async fn session(tx:&mut Tx,id:&str,root:&str)->Result<String,String>{
    if conversation_store::is_session_deleted_tx(tx,id).await.map_err(|_|"STORE_UNAVAILABLE")? {return Err("SESSION_DELETED".into())}
    let stored:String=sqlx::query_scalar("SELECT session_json FROM conversation_sessions WHERE session_id=?").bind(id).fetch_optional(&mut **tx).await.map_err(db)?.ok_or("SESSION_NOT_SAVED")?;
    let raw=crate::local_crypto::open(&stored,"sessions").map_err(|_|"STORE_UNAVAILABLE")?;
    let data:Value=serde_json::from_str(&raw).map_err(|_|"STORE_CORRUPT")?;
    if data["id"]!=id || !std::path::Path::new(root).is_absolute() {return Err("SCOPE_REQUIRED".into())}
    let project=data["project"].as_str().ok_or("SCOPE_REQUIRED")?;
    let checked=validate_project_root(root).map_err(|_|"SCOPE_REQUIRED")?;
    if !checked.is_dir() || (project.trim_end_matches('/')!=root && std::fs::canonicalize(project).ok().as_ref()!=Some(&checked)) {return Err("SCOPE_REQUIRED".into())}
    Ok(hash(checked.to_str().ok_or("SCOPE_REQUIRED")?))
}

fn field<'a>(v:&'a Value,key:&str)->Result<&'a str,String>{
    v[key].as_str().filter(|s| !s.is_empty() && s.len()<=4096).ok_or_else(||"PROTOCOL_MISMATCH".into())
}

#[tauri::command]
pub async fn agent_journal(app:AppHandle,window:WebviewWindow,request:Value)->Reply {
    let pool=conversation_store::pool(&app).await.map_err(|_|"STORE_UNAVAILABLE")?;
    dispatch(&pool,window.label(),request).await
}

/// pid 与 label 都能复用。冷启动后不允许旧句柄重新获得写权限。
fn owner(label:&str)->String {
    static PROCESS: std::sync::LazyLock<Uuid>=std::sync::LazyLock::new(Uuid::new_v4);
    hash(&format!("{}:{label}",*PROCESS))
}

/// 读取当前 run 的未决/未知步骤列表，供冷启动恢复和核查引擎展示。
async fn load_pending_steps(tx: &mut Tx, run_id: &str) -> Result<Vec<Value>, String> {
    let rows = sqlx::query(
        "SELECT step_id, effect, state, start_rev, end_rev
         FROM agent_steps
         WHERE run_id=? AND state IN ('intent','unknown')
         ORDER BY rowid ASC",
    )
    .bind(run_id)
    .fetch_all(&mut **tx)
    .await
    .map_err(db)?;
    let mut steps = Vec::with_capacity(rows.len());
    for row in rows {
        steps.push(json!({
            "stepId": row.try_get::<String, _>("step_id").map_err(db)?,
            "effect": row.try_get::<String, _>("effect").map_err(db)?,
            "state": row.try_get::<String, _>("state").map_err(db)?,
            "startRev": row.try_get::<i64, _>("start_rev").map_err(db)?,
            "endRev": row.try_get::<Option<i64>, _>("end_rev").map_err(db)?,
        }));
    }
    Ok(steps)
}

/// 从 v3 持久化表组装指定 run 的验收账本投影；若尚未同步任务记录则返回 Null。
async fn load_ledger(tx: &mut Tx, run_id: &str) -> Result<Value, String> {
    let task_row = sqlx::query(
        "SELECT task_id, goal_rev, baseline_rev, work_state, verdict, reason
         FROM agent_tasks
         WHERE run_id=?
         ORDER BY (task_id='root') DESC, updated_ms DESC
         LIMIT 1",
    )
    .bind(run_id)
    .fetch_optional(&mut **tx)
    .await
    .map_err(db)?;
    let Some(task) = task_row else {
        return Ok(Value::Null);
    };
    let task_id: String = task.try_get("task_id").map_err(db)?;
    let check_rows = sqlx::query(
        "SELECT check_id, goal_rev, kind, subject_key, required, expected_json
         FROM agent_checks
         WHERE run_id=? AND task_id=?
         ORDER BY goal_rev ASC, updated_ms ASC, check_id ASC",
    )
    .bind(run_id)
    .bind(&task_id)
    .fetch_all(&mut **tx)
    .await
    .map_err(db)?;
    let mut checks = Vec::with_capacity(check_rows.len());
    for row in check_rows {
        let expected_raw: String = row.try_get("expected_json").map_err(db)?;
        let expected = serde_json::from_str::<Value>(&expected_raw).unwrap_or_else(|_| json!({}));
        checks.push(json!({
            "checkId": row.try_get::<String, _>("check_id").map_err(db)?,
            "goalRev": row.try_get::<i64, _>("goal_rev").map_err(db)?,
            "kind": row.try_get::<String, _>("kind").map_err(db)?,
            "subjectKey": row.try_get::<String, _>("subject_key").map_err(db)?,
            "required": row.try_get::<i64, _>("required").map_err(db)? != 0,
            "expected": expected,
        }));
    }
    let evidence_rows = sqlx::query(
        "SELECT evidence_id, check_id, goal_rev, step_id, change_rev, snapshot_key, verdict, facts_json, captured_ms
         FROM agent_evidence
         WHERE run_id=? AND task_id=?
         ORDER BY captured_ms ASC, evidence_id ASC",
    )
    .bind(run_id)
    .bind(&task_id)
    .fetch_all(&mut **tx)
    .await
    .map_err(db)?;
    let mut evidence = Vec::with_capacity(evidence_rows.len());
    for row in evidence_rows {
        let facts_raw: String = row.try_get("facts_json").map_err(db)?;
        let facts = serde_json::from_str::<Value>(&facts_raw).unwrap_or_else(|_| json!({}));
        evidence.push(json!({
            "evidenceId": row.try_get::<String, _>("evidence_id").map_err(db)?,
            "checkId": row.try_get::<String, _>("check_id").map_err(db)?,
            "goalRev": row.try_get::<i64, _>("goal_rev").map_err(db)?,
            "stepId": row.try_get::<Option<String>, _>("step_id").map_err(db)?,
            "changeRev": row.try_get::<i64, _>("change_rev").map_err(db)?,
            "snapshotKey": row.try_get::<String, _>("snapshot_key").map_err(db)?,
            "verdict": row.try_get::<String, _>("verdict").map_err(db)?,
            "facts": facts,
            "capturedMs": row.try_get::<i64, _>("captured_ms").map_err(db)?,
        }));
    }
    Ok(json!({
        "taskId": task_id,
        "goalRev": task.try_get::<i64, _>("goal_rev").map_err(db)?,
        "baselineRev": task.try_get::<i64, _>("baseline_rev").map_err(db)?,
        "workState": task.try_get::<String, _>("work_state").map_err(db)?,
        "verdict": task.try_get::<String, _>("verdict").map_err(db)?,
        "reason": task.try_get::<Option<String>, _>("reason").map_err(db)?,
        "checks": checks,
        "evidence": evidence,
    }))
}

/// 重开时仅返回快照。若上一步已提交回执，不能因 UI 未刷新再派一次工具。
async fn snapshot(tx:&mut Tx,id:&str,key:&str)->Reply {
    let row=sqlx::query("SELECT state,last_seq,change_rev,goal_rev,outcome,reason,root_key,run_id,generation,
        (SELECT count(*) FROM agent_steps s WHERE s.run_id=r.run_id AND state IN ('intent','unknown')) AS outstanding,
        (SELECT count(*) FROM agent_events e WHERE e.run_id=r.run_id) AS events
        FROM agent_runs r WHERE session_id=? ORDER BY generation DESC LIMIT 1").bind(id).fetch_optional(&mut **tx).await.map_err(db)?;
    let Some(row)=row else {return Ok(json!({"pending":false,"pendingSteps":[],"ledger":null}))};
    let seq:i64=row.try_get("last_seq").map_err(db)?;
    if seq!=row.try_get::<i64,_>("events").map_err(db)? {return Err("STORE_CORRUPT".into())}
    let state:String=row.try_get("state").map_err(db)?;
    let outstanding:i64=row.try_get("outstanding").map_err(db)?;
    let reason=match state.as_str(){
        "cancelling"=>Some("CANCEL_PENDING".to_string()),
        _ if outstanding>0=>Some("RESULT_UNKNOWN".to_string()),
        "running"=>Some("RUN_ACTIVE".to_string()),
        _=>row.try_get::<Option<String>,_>("reason").map_err(db)?,
    };
    if key!=row.try_get::<String,_>("root_key").map_err(db)? {return Err("SCOPE_REQUIRED".into())}
    let run_id:String=row.try_get("run_id").map_err(db)?;
    let pending_steps=load_pending_steps(tx,&run_id).await?;
    let ledger=load_ledger(tx,&run_id).await?;
    Ok(json!({
        "runId":run_id,
        "generation":row.try_get::<i64,_>("generation").map_err(db)?,
        "pending":outstanding>0||matches!(state.as_str(),"cancelling"|"reconcile"),
        "state":state,
        "seq":seq,
        "outstanding":outstanding,
        "reason":reason,
        "changeRev":row.try_get::<i64,_>("change_rev").map_err(db)?,
        "goalRev":row.try_get::<i64,_>("goal_rev").map_err(db)?,
        "outcome":row.try_get::<Option<String>,_>("outcome").map_err(db)?,
        "pendingSteps":pending_steps,
        "ledger":ledger,
    }))
}
