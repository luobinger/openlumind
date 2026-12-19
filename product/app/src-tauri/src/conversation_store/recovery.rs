//! 只在 SQLite 的 main 行仍能证明原版本时修复其损坏的 payload。
//! 不从前端回填后的快照、窗口快照、名册或单独的恢复文件重建数据库。
use super::*;
use crate::chat_mirror::{
    lock_recovery, read_recovery_part_in, recovery_dir_in, write_locked_part,
    RECOVERY_HEADER as HEADER,
};
use std::path::Path;

type Checked<T> = Result<T, &'static str>;
const INVALID: &str = "invalid snapshot";
const INCOMPLETE: &str = "incomplete or inconsistent mirror";
const DB: &str = "database check failed";

#[derive(Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
struct Version {
    revision: i64,
    saved_at: i64,
    checksum: String,
    bytes: i64,
}

impl Version {
    fn from_row(row: &sqlx::sqlite::SqliteRow) -> Checked<Self> {
        let version = Self {
            revision: row.try_get("revision").map_err(|_| DB)?,
            saved_at: row.try_get("updated_at").map_err(|_| DB)?,
            checksum: row.try_get("checksum").map_err(|_| DB)?,
            bytes: row.try_get("byte_len").map_err(|_| DB)?,
        };
        if version.revision <= 0 || version.saved_at <= 0 || version.bytes <= 0 {
            return Err(INVALID);
        }
        Ok(version)
    }

    fn matches(&self, plain: &str) -> bool {
        self.bytes == checked_i64(plain.len()) && self.checksum == checksum(plain)
    }
}

fn ids(items: &[Value]) -> Checked<Vec<String>> {
    items.iter().map(|item| session_id(item).map_err(|_| INVALID)).collect()
}

fn roster(snapshot: &Value, version: &Version) -> Checked<Value> {
    let open = snapshot["sessions"].as_array().ok_or(INVALID)?;
    let closed = match snapshot.get("closedSessions") {
        None => &[][..],
        Some(value) => value.as_array().ok_or(INVALID)?.as_slice(),
    };
    let idx = snapshot.get("activeIdx").map_or(Some(0), Value::as_u64).ok_or(INVALID)?;
    if snapshot["version"] != 3 || snapshot.get(HEADER).is_some()
        || open.is_empty() && closed.is_empty() || idx >= open.len().max(1) as u64 {
        return Err(INVALID);
    }
    Ok(json!({ (HEADER): version, "ids": ids(open)?, "closed": ids(closed)?, "activeIdx": idx }))
}

// 删除可只改 checksum 不改 revision。回填有上限，必须与同一事务内完整索引逐条核对。
async fn validate_index(tx: &mut Transaction<'_, Sqlite>, snapshot: &Value) -> Checked<()> {
    let deleted = deleted_session_set_tx(tx).await.map_err(|_| DB)?;
    let mut expected = HashMap::new();
    for (key, closed) in [("sessions", false), ("closedSessions", true)] {
        for item in snapshot[key].as_array().into_iter().flatten() {
            let (id, plain, _) = prepare_session_metadata_digest(item).map_err(|_| INVALID)?;
            if item["id"] != id || deleted.contains(&id) || expected.insert(id, (plain, closed)).is_some() {
                return Err(INVALID);
            }
        }
    }
    let rows = sqlx::query("SELECT session_id, session_json, is_closed FROM conversation_sessions")
        .fetch_all(&mut **tx).await.map_err(|_| DB)?;
    for row in rows {
        let id: String = row.try_get("session_id").map_err(|_| DB)?;
        let (plain, closed) = expected.remove(&id).ok_or(INVALID)?;
        let stored: String = row.try_get("session_json").map_err(|_| DB)?;
        if closed != row.try_get::<bool, _>("is_closed").map_err(|_| DB)?
            || open_field_checked(&stored, "sessions").map_err(|_| INVALID)? != plain {
            return Err(INVALID);
        }
    }
    if !expected.is_empty() {
        return Err(INVALID);
    }
    Ok(())
}

fn read(dir: &Path) -> Checked<Option<(Version, Value)>> {
    let part = |name| -> Checked<Option<Value>> {
        read_recovery_part_in(true, dir, dir.parent(), name)
            .map_err(|_| INCOMPLETE)?
            .map(|s| serde_json::from_str(&s).map_err(|_| INCOMPLETE)).transpose()
    };
    let parts = (part("open")?, part("closed")?, part("roster")?);
    let (mut open, mut closed, list) = match parts {
        (None, None, None) => return Ok(None),
        (Some(open), Some(closed), Some(list)) => (open, closed, list),
        _ => return Err(INCOMPLETE),
    };
    let header = open.as_object_mut().and_then(|o| o.remove(HEADER)).ok_or(INCOMPLETE)?;
    if closed[HEADER] != header || list[HEADER] != header { return Err(INCOMPLETE); }
    let version: Version = serde_json::from_value(header).map_err(|_| INCOMPLETE)?;
    if let Some(items) = closed.get_mut("closedSessions") {
        open["closedSessions"] = items.take();
    }
    if list != roster(&open, &version)? || !version.matches(&open.to_string()) {
        return Err(INCOMPLETE);
    }
    Ok(Some((version, open)))
}

const MAIN: &str = "SELECT revision, updated_at, checksum, byte_len, payload
                    FROM conversation_state WHERE scope = ?";

pub(super) async fn publish(pool: &SqlitePool, root: &Path, revision: i64) -> Checked<()> {
    if !crate::local_crypto::enabled() { return Err("encryption unavailable"); }
    let dir = recovery_dir_in(root);
    // 与其他进程的提交/删除互斥，防止迟到的镜像覆盖更新一代。最后发布 roster。
    let mut tx = pool.begin_with("BEGIN IMMEDIATE").await.map_err(|_| DB)?;
    let row = sqlx::query(MAIN).bind(SNAPSHOT_SCOPE).fetch_one(&mut *tx).await.map_err(|_| DB)?;
    let version = Version::from_row(&row)?;
    if version.revision != revision { return Err("superseded save"); }
    let stored: String = row.try_get("payload").map_err(|_| DB)?;
    let plain = open_field_checked(&stored, "state").map_err(|_| INVALID)?;
    if !version.matches(&plain) { return Err(INVALID); }
    let mut open: Value = serde_json::from_str(&plain).map_err(|_| INVALID)?;
    let list = roster(&open, &version)?;
    if open.to_string() != plain { return Err(INVALID); }
    validate_index(&mut tx, &open).await?;
    let _lock = lock_recovery(&dir)?;
    if let Some((old, _)) = read(&dir)? {
        if old.revision >= revision || old.saved_at > version.saved_at {
            return Err("mirror generation not older");
        }
    }
    let mut closed = json!({(HEADER): version});
    if let Some(items) = open.get_mut("closedSessions") {
        closed["closedSessions"] = std::mem::replace(items, json!([]));
    }
    open[HEADER] = json!(version);
    for (part, body) in [("open", open), ("closed", closed), ("roster", list)] {
        write_locked_part(&dir, Some(root), part, Some(version.saved_at), &body.to_string())
            .map_err(|_| "mirror write failed")?;
    }
    tx.commit().await.map_err(|_| DB)
}

pub(super) async fn repair(pool: &SqlitePool, root: &Path) -> Checked<()> {
    let dir = recovery_dir_in(root);
    if !dir.try_exists().map_err(|_| INCOMPLETE)? { return Ok(()); }
    let mut tx = pool.begin().await.map_err(|_| DB)?;
    let row = sqlx::query(MAIN).bind(SNAPSHOT_SCOPE).fetch_optional(&mut *tx).await.map_err(|_| DB)?
        .ok_or("no authoritative version")?;
    let version = Version::from_row(&row)?;
    let stored: String = row.try_get("payload").map_err(|_| DB)?;
    if let Ok(plain) = open_field_checked(&stored, "state") {
        if checksum(&plain) == version.checksum { return Ok(()); }
        // 内容仍可读时不能确定是正文还是校验列过期。保留两者，不能用旧镜像裁决。
        if serde_json::from_str::<serde::de::IgnoredAny>(&plain).is_ok() {
            return Err("primary checksum conflict");
        }
    }
    let (generation, snapshot) = read(&dir)?.ok_or(INCOMPLETE)?;
    if version != generation { return Err("mirror generation mismatch"); }
    validate_index(&mut tx, &snapshot).await?;
    let sealed = seal_field(&snapshot.to_string(), "state").map_err(|_| "encryption unavailable")?;
    let quarantined = if stored.starts_with("lc1:") {
        stored.clone()
    } else {
        seal_field(&stored, "state").map_err(|_| "encryption unavailable")?
    };
    sqlx::query("INSERT OR IGNORE INTO conversation_state_corrupt (scope,revision,payload,checksum,quarantined_at) VALUES (?,?,?,?,?)")
        .bind(SNAPSHOT_SCOPE).bind(version.revision).bind(quarantined).bind(&version.checksum).bind(now_millis())
        .execute(&mut *tx).await.map_err(|_| DB)?;
    let result = sqlx::query("UPDATE conversation_state SET payload = ? WHERE scope = ? AND revision = ? AND checksum = ? AND payload = ?")
        .bind(sealed).bind(SNAPSHOT_SCOPE).bind(version.revision).bind(version.checksum).bind(stored)
        .execute(&mut *tx).await.map_err(|_| DB)?;
    if result.rows_affected() != 1 { return Err("snapshot changed"); }
    tx.commit().await.map_err(|_| DB)?;
    tracing::warn!("repaired damaged main snapshot from matching encrypted mirror");
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::chat_mirror::write_recovery_part_in;

    async fn fixture() -> (std::path::PathBuf, SqlitePool) {
        crate::local_crypto::ensure_test_key();
        let root = std::env::temp_dir().join(uuid::Uuid::new_v4().to_string());
        let pool = open_pool_in_dir(&root).await.unwrap();
        (root, pool)
    }

    async fn save(pool: &SqlitePool, root: &Path, scope: &str, snap: Value) -> i64 {
        save_snapshot_for_scope_with_diag(pool, scope, snap, Some(root), "conversation_snapshot_save")
            .await.unwrap().revision
    }

    #[tokio::test]
    async fn empty_partial_window_and_late_saves_cannot_replace_complete_generation() {
        let (root, pool) = fixture().await;
        let dir = recovery_dir_in(&root);
        save(&pool, &root, SNAPSHOT_SCOPE, json!({"sessions":[]})).await;
        assert!(!dir.exists());
        let mut all = json!({"sessions":[{"id":"a"},{"id":"b"}]});
        let rev = save(&pool, &root, SNAPSHOT_SCOPE, all.clone()).await;
        all["sessions"][0]["name"] = json!("new");
        let latest = save(&pool, &root, SNAPSHOT_SCOPE, all.clone()).await;
        assert!(publish(&pool, &root, rev).await.is_err());
        assert!(write_recovery_part_in(&dir, None, "open", Some(1), "{}").is_err());
        let before = read(&dir).unwrap().unwrap();
        assert_eq!(before.0.revision, latest);
        assert_eq!(before.1["sessions"][0]["name"], "new");
        save(&pool, &root, "window:two", all).await;
        save(&pool, &root, SNAPSHOT_SCOPE, json!({"sessions":[{"id":"b"}]})).await;
        save(&pool, &root, SNAPSHOT_SCOPE, json!({"sessions":[]})).await;
        let after = read(&dir).unwrap().unwrap();
        assert_eq!(after.0.revision, latest);
        assert_eq!(after.1, before.1);
        assert!(repair(&pool, &root).await.is_ok());
        let actual = load_raw_snapshot_for_scope(&pool, SNAPSHOT_SCOPE).await.unwrap().unwrap();
        assert_eq!(actual.1["sessions"], json!([]));
    }

    #[tokio::test]
    async fn rejects_mixed_missing_corrupt_legacy_and_unanchored_recovery() {
        let (root, pool) = fixture().await;
        let dir = recovery_dir_in(&root);
        let snap = json!({"sessions":[{"id":"a","name":"first"}]});
        save(&pool, &root, SNAPSHOT_SCOPE, snap).await;
        let path = dir.join("roster.json.gz");
        let old = std::fs::read(&path).unwrap();
        save(&pool, &root, SNAPSHOT_SCOPE, json!({"sessions":[{"id":"a","name":"second"}]})).await;
        let valid = std::fs::read(&path).unwrap();
        let damaged = "lc1:damaged";
        sqlx::query("UPDATE conversation_state SET payload = ?").bind(damaged).execute(&pool).await.unwrap();
        for broken in [old, b"invalid gzip".to_vec()] {
            std::fs::write(&path, broken).unwrap();
            assert!(repair(&pool, &root).await.is_err());
        }
        std::fs::rename(&path, dir.join("bad.gz")).unwrap();
        assert!(repair(&pool, &root).await.is_err());
        write_locked_part(&dir, None, "roster", None, "{}").unwrap();
        assert!(repair(&pool, &root).await.is_err());
        assert_eq!(sqlx::query_scalar::<_,String>("SELECT payload FROM conversation_state")
            .fetch_one(&pool).await.unwrap(), damaged);
        std::fs::write(&path, valid).unwrap();
        sqlx::query("DELETE FROM conversation_state").execute(&pool).await.unwrap();
        assert!(repair(&pool, &root).await.is_err());
        assert_eq!(sqlx::query_scalar::<_,i64>("SELECT count(*) FROM conversation_state")
            .fetch_one(&pool).await.unwrap(), 0);
    }

    #[tokio::test]
    async fn valid_but_conflicting_primary_or_changed_index_blocks_repair() {
        let (root, pool) = fixture().await;
        save(&pool, &root, SNAPSHOT_SCOPE, json!({"sessions":[{"id":"a"}]})).await;
        let newer = seal_field(r#"{"version":3,"sessions":[]}"#, "state").unwrap();
        sqlx::query("UPDATE conversation_state SET payload = ?").bind(&newer).execute(&pool).await.unwrap();
        assert!(repair(&pool, &root).await.is_err());
        assert_eq!(sqlx::query_scalar::<_,String>("SELECT payload FROM conversation_state")
            .fetch_one(&pool).await.unwrap(), newer);
        sqlx::query("UPDATE conversation_state SET payload = 'broken'").execute(&pool).await.unwrap();
        sqlx::query("UPDATE conversation_state SET revision = revision + 1").execute(&pool).await.unwrap();
        assert!(repair(&pool, &root).await.is_err());
        sqlx::query("UPDATE conversation_state SET revision = revision - 1").execute(&pool).await.unwrap();
        sqlx::query("UPDATE conversation_sessions SET is_closed = 1").execute(&pool).await.unwrap();
        assert!(repair(&pool, &root).await.is_err());
    }

    /// 真实 Next `SessionsStore` 新建会话的第一次快照不带 version/closedSessions/activeIdx，
    /// 重命名时则带 hydrate 后的 version:3 与 closedSessions。这里嵌入的两份 payload 与
    /// `product/app/test/sessions-store.test.mjs` 对真实 store 钉住的输出逐字段一致，
    /// 用来证明生产端格式能通过 Rust 校验、权威发布到加密恢复镜像，并在重开连接池
    /// （重启）后读回同一格式与改名结果。
    #[tokio::test]
    async fn next_sessions_store_create_and_rename_publish_and_survive_restart() {
        let (root, pool) = fixture().await;
        let dir = recovery_dir_in(&root);
        let created = json!({
            "sessions": [{
                "id": "sess_contract-create-1",
                "name": "新会话",
                "project": "",
                "mode": "chat",
                "created": 1_700_000_000_000_i64,
                "updatedAt": 1_700_000_000_000_i64,
                "memory": {
                    "totalTurns": 0,
                    "recent": [],
                    "transcript": [],
                    "transcriptCheckpoint": 0
                }
            }]
        });
        let first = save_snapshot_for_scope_with_diag(
            &pool,
            SNAPSHOT_SCOPE,
            created,
            Some(&root),
            "conversation_snapshot_save",
        )
        .await
        .unwrap();
        assert!(!first.unchanged && !first.deferred);
        for part in ["open.json.gz", "closed.json.gz", "roster.json.gz"] {
            assert!(dir.join(part).is_file(), "authoritative publish must write {part}");
        }
        let (published, open) = read(&dir).unwrap().expect("main snapshot published");
        assert_eq!(published.revision, first.revision);
        assert_eq!(open["version"], 3);
        assert_eq!(open["sessions"][0]["name"], "新会话");

        pool.close().await;
        let pool = open_pool_in_dir(&root).await.unwrap();
        let (revision, raw, recovered, _) =
            load_raw_snapshot_for_scope(&pool, SNAPSHOT_SCOPE).await.unwrap().unwrap();
        assert_eq!(revision, first.revision);
        assert!(!recovered);
        assert_eq!(raw["version"], 3);
        assert_eq!(raw["sessions"][0]["name"], "新会话");
        let row = sqlx::query(
            "SELECT session_id, session_json, is_closed, updated_at FROM conversation_sessions WHERE session_id = ?",
        )
        .bind("sess_contract-create-1")
        .fetch_one(&pool)
        .await
        .unwrap();
        let index = index_row_from_json(
            row.get("session_id"),
            &open_field_checked(&row.get::<String, _>("session_json"), "sessions").unwrap(),
            row.get::<i64, _>("is_closed") != 0,
            row.get("updated_at"),
        );
        assert_eq!(index.name, "新会话");
        assert_eq!(index.total_turns, 0);

        let renamed = json!({
            "version": 3,
            "sessions": [{
                "id": "sess_contract-create-1",
                "name": "已重命名对话",
                "project": "",
                "mode": "chat",
                "created": 1_700_000_000_000_i64,
                "updatedAt": 1_700_000_000_001_i64,
                "memory": {
                    "totalTurns": 0,
                    "recent": [],
                    "transcript": [],
                    "transcriptCheckpoint": 0
                }
            }],
            "closedSessions": []
        });
        let second = save_snapshot_for_scope_with_diag(
            &pool,
            SNAPSHOT_SCOPE,
            renamed,
            Some(&root),
            "conversation_snapshot_save",
        )
        .await
        .unwrap();
        assert!(!second.unchanged && !second.deferred);
        assert!(second.revision > first.revision);
        let (published2, open2) = read(&dir).unwrap().unwrap();
        assert_eq!(published2.revision, second.revision);
        assert_eq!(open2["sessions"][0]["name"], "已重命名对话");

        pool.close().await;
        let pool = open_pool_in_dir(&root).await.unwrap();
        let (rev2, raw2, _, _) =
            load_raw_snapshot_for_scope(&pool, SNAPSHOT_SCOPE).await.unwrap().unwrap();
        assert_eq!(rev2, second.revision);
        assert_eq!(raw2["sessions"][0]["name"], "已重命名对话");
        let row = sqlx::query(
            "SELECT session_id, session_json, is_closed, updated_at FROM conversation_sessions WHERE session_id = ?",
        )
        .bind("sess_contract-create-1")
        .fetch_one(&pool)
        .await
        .unwrap();
        let index2 = index_row_from_json(
            row.get("session_id"),
            &open_field_checked(&row.get::<String, _>("session_json"), "sessions").unwrap(),
            row.get::<i64, _>("is_closed") != 0,
            row.get("updated_at"),
        );
        assert_eq!(index2.name, "已重命名对话");

        // 恢复界限：只能修复与已提交主版本完全一致的那一代。主载荷损坏后重开连接池
        // 从加密镜像恢复改名结果；但索引一变（如删除）旧镜像就会被拒绝（见上方测试）。
        sqlx::query("UPDATE conversation_state SET payload = 'broken' WHERE scope = ?")
            .bind(SNAPSHOT_SCOPE)
            .execute(&pool)
            .await
            .unwrap();
        pool.close().await;
        let pool = open_pool_in_dir(&root).await.unwrap();
        let (rev3, raw3, _, _) =
            load_raw_snapshot_for_scope(&pool, SNAPSHOT_SCOPE).await.unwrap().unwrap();
        assert_eq!(rev3, second.revision);
        assert_eq!(raw3["sessions"][0]["name"], "已重命名对话");
    }
}
