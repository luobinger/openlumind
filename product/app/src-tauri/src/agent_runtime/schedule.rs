//! OL8 只有一个工作槽。持久化批准的工作，窗口只负责提供空闲信号。
use super::*;
const SLOT: &str = "ol8";
const MINUTE: i64 = 60_000;

pub(crate) struct TakenJob {
    pub job: String,
    pub root: String,
}

pub(crate) struct ProgressInput<'a> {
    pub claimed: &'a str,
    pub evidence: Option<&'a str>,
    pub session_id: Option<&'a str>,
    pub root: Option<&'a str>,
    pub kind_override: Option<&'a str>,
    pub reason_override: Option<&'a str>,
    pub context_summary: Option<&'a str>,
    pub duration_ms: i64,
}

pub(crate) fn sanitize_text(text: &str, max_chars: usize) -> String {
    let mut s = text.trim().to_string();
    for var in ["HOME", "USERPROFILE"] {
        if let Ok(home) = std::env::var(var) {
            let trimmed = home.trim();
            if trimmed.len() > 1 {
                s = s.replace(trimmed, "~");
            }
        }
    }
    if s.chars().count() > max_chars {
        s = s.chars().take(max_chars).collect();
    }
    s
}

/// 只有显式启用且与真实会话匹配时才安排第一轮。旧种子不能自动授予后台权限。
pub(crate) async fn enable(pool: &SqlitePool, id: &str, root: &str, job: &str, now: i64) -> Reply {
    if job.trim().is_empty() || job.len() > 16384 {
        return Err("JOB_REQUIRED".into());
    }
    let mut tx = pool.begin_with("BEGIN IMMEDIATE").await.map_err(db)?;
    check_schema(&mut tx).await?;
    let key = session(&mut tx, id, root).await?;
    let sealed = crate::local_crypto::seal(
        &json!({"job":job,"root":root,"sessionId":id}).to_string(),
        "agent_schedules",
    )
    .map_err(|_| "STORE_UNAVAILABLE")?;
    let due = now + MINUTE;
    let count = sqlx::query(
        "INSERT INTO agent_schedules(schedule_id,session_id,root_key,job_ref,generation,enabled,state,next_wake_ms) \
         VALUES(?,?,?,?,1,1,'asleep',?) \
         ON CONFLICT(schedule_id) DO UPDATE SET \
         session_id=excluded.session_id,root_key=excluded.root_key,job_ref=excluded.job_ref,\
         generation=generation+1,enabled=1,state='asleep',next_wake_ms=excluded.next_wake_ms,\
         owner=NULL,lease_until_ms=NULL,streak=0,errors=0,last_error=NULL \
         WHERE state NOT IN ('running','claimed')",
    )
    .bind(SLOT)
    .bind(id)
    .bind(key)
    .bind(sealed)
    .bind(due)
    .execute(&mut *tx)
    .await
    .map_err(db)?
    .rows_affected();
    if count != 1 {
        return Err("JOB_PENDING".into());
    }
    tx.commit().await.map_err(db)?;
    Ok(json!({"ok":true,"state":"asleep","wake_at":due/1000}))
}

/// 暂停和租约失效都要废弃旧票，避免旧窗口晚到的结果重排新任务。
pub(crate) async fn pause(pool: &SqlitePool) -> Reply {
    let mut tx = pool.begin_with("BEGIN IMMEDIATE").await.map_err(db)?;
    check_schema(&mut tx).await?;
    suspend(&mut tx, "paused", "USER_PAUSED").await?;
    tx.commit().await.map_err(db)?;
    status(pool).await
}

async fn suspend(tx: &mut Tx, state: &str, reason: &str) -> Result<(), String> {
    sqlx::query("UPDATE agent_wakes SET state='unknown' WHERE schedule_id=? AND state IN ('running','claimed')")
        .bind(SLOT)
        .execute(&mut **tx)
        .await
        .map_err(db)?;
    sqlx::query(
        "UPDATE agent_schedules SET enabled=0,state=?,last_error=?,owner=NULL,lease_until_ms=NULL,next_wake_ms=NULL WHERE schedule_id=?",
    )
    .bind(state)
    .bind(reason)
    .bind(SLOT)
    .execute(&mut **tx)
    .await
    .map_err(db)?;
    Ok(())
}

/// 空闲才可领取。过期的已发出请求有重复计费风险，只转待核查。
pub(crate) async fn tick(pool: &SqlitePool, label: &str, busy: bool, now: i64) -> Reply {
    if busy {
        return Ok(json!({"woke":false}));
    }
    let mut tx = pool.begin_with("BEGIN IMMEDIATE").await.map_err(db)?;
    check_schema(&mut tx).await?;
    let row = sqlx::query(
        "SELECT state,generation,next_wake_ms FROM agent_schedules \
         WHERE schedule_id=? AND enabled=1 AND ((state='asleep' AND next_wake_ms<=?) OR lease_until_ms<=?)",
    )
    .bind(SLOT)
    .bind(now)
    .bind(now)
    .fetch_optional(&mut *tx)
    .await
    .map_err(db)?;
    let Some(row) = row else {
        return Ok(json!({"woke":false}));
    };
    if row.try_get::<String, _>("state").map_err(db)? != "asleep" {
        suspend(&mut tx, "waiting_user", "RESULT_UNKNOWN").await?;
        tx.commit().await.map_err(db)?;
        return Ok(json!({"woke":false,"state":"waiting_user"}));
    }
    let generation: i64 = row.try_get("generation").map_err(db)?;
    let due: i64 = row.try_get("next_wake_ms").map_err(db)?;
    let ticket = Uuid::new_v4().to_string();
    sqlx::query("INSERT INTO agent_wakes VALUES(?,?,?,'claimed')")
        .bind(SLOT)
        .bind(generation)
        .bind(due)
        .execute(&mut *tx)
        .await
        .map_err(db)?;
    sqlx::query("UPDATE agent_schedules SET state='claimed',owner=?,lease_until_ms=? WHERE schedule_id=?")
        .bind(owner(&format!("{label}:{ticket}")))
        .bind(now + MINUTE)
        .bind(SLOT)
        .execute(&mut *tx)
        .await
        .map_err(db)?;
    tx.commit().await.map_err(db)?;
    Ok(json!({"woke":true,"ticket":ticket}))
}

/// 校验一次性领取票，再次核对授权才可将 job 与受限上下文交给执行器。
pub(crate) async fn take_context(
    pool: &SqlitePool,
    label: &str,
    ticket: &str,
    now: i64,
) -> Result<TakenJob, String> {
    let mut tx = pool.begin_with("BEGIN IMMEDIATE").await.map_err(db)?;
    check_schema(&mut tx).await?;
    let row = sqlx::query(
        "SELECT session_id,root_key,job_ref,generation,next_wake_ms \
         FROM agent_schedules WHERE schedule_id=? AND state='claimed' AND owner=? AND lease_until_ms>?",
    )
    .bind(SLOT)
    .bind(owner(&format!("{label}:{ticket}")))
    .bind(now)
    .fetch_optional(&mut *tx)
    .await
    .map_err(db)?
    .ok_or("STALE_GENERATION")?;
    let raw: String = row.try_get("job_ref").map_err(db)?;
    let id: String = row.try_get("session_id").map_err(db)?;
    let key: String = row.try_get("root_key").map_err(db)?;
    let task: Value = serde_json::from_str(
        &crate::local_crypto::open(&raw, "agent_schedules").map_err(|_| "STORE_UNAVAILABLE")?,
    )
    .map_err(|_| "STORE_CORRUPT")?;
    let root_str = field(&task, "root")?.to_owned();
    if !raw.starts_with("lc1:")
        || task["sessionId"] != id
        || session(&mut tx, &id, &root_str).await.as_deref() != Ok(key.as_str())
        || snapshot(&mut tx, &id, &key).await?["pending"] == true
    {
        suspend(&mut tx, "waiting_user", "SCOPE_REQUIRED").await?;
        tx.commit().await.map_err(db)?;
        return Err("SCOPE_REQUIRED".into());
    }
    let job = task["job"].as_str().ok_or("JOB_REQUIRED")?.to_owned();
    sqlx::query("UPDATE agent_wakes SET state='running' WHERE schedule_id=? AND state='claimed'")
        .bind(SLOT)
        .execute(&mut *tx)
        .await
        .map_err(db)?;
    sqlx::query("UPDATE agent_schedules SET state='running',lease_until_ms=? WHERE schedule_id=?")
        .bind(now + 3 * MINUTE)
        .bind(SLOT)
        .execute(&mut *tx)
        .await
        .map_err(db)?;
    tx.commit().await.map_err(db)?;
    Ok(TakenJob {
        job,
        root: root_str,
    })
}

pub(crate) async fn take(pool: &SqlitePool, label: &str, ticket: &str, now: i64) -> Result<String, String> {
    take_context(pool, label, ticket, now).await.map(|t| t.job)
}

/// 后台单轮结束后原子收口排期与真实进展记录；仅有可核验证据时才重置退避。
#[allow(clippy::too_many_arguments)]
pub(crate) async fn complete_with_progress(
    pool: &SqlitePool,
    label: &str,
    ticket: &str,
    ok: bool,
    claimed: &str,
    evidence: Option<&str>,
    kind: &str,
    reason: Option<&str>,
    context_summary: Option<&str>,
    duration_ms: i64,
    now: i64,
) -> Reply {
    let mut tx = pool.begin_with("BEGIN IMMEDIATE").await.map_err(db)?;
    check_schema(&mut tx).await?;
    let row = sqlx::query(
        "SELECT session_id,root_key,generation,streak,errors \
         FROM agent_schedules WHERE schedule_id=? AND state='running' AND owner=? AND lease_until_ms>?",
    )
    .bind(SLOT)
    .bind(owner(&format!("{label}:{ticket}")))
    .bind(now)
    .fetch_optional(&mut *tx)
    .await
    .map_err(db)?
    .ok_or("STALE_GENERATION")?;
    let session_id: String = row.try_get("session_id").map_err(db)?;
    let root_key: String = row.try_get("root_key").map_err(db)?;
    let generation: i64 = row.try_get("generation").map_err(db)?;
    let prev_streak: i64 = row.try_get("streak").map_err(db)?;
    let prev_errors: i64 = row.try_get("errors").map_err(db)?;

    let claimed_clean = {
        let s = sanitize_text(claimed, 4096);
        if s.is_empty() {
            if ok {
                "后台唤醒已完成".to_string()
            } else {
                "后台唤醒执行失败".to_string()
            }
        } else {
            s
        }
    };
    let ev_clean = evidence
        .map(str::trim)
        .filter(|s| !s.is_empty() && *s != "无")
        .map(|s| sanitize_text(s, 4096));
    let accepted = ok && kind == "progress" && ev_clean.is_some();
    let stored_kind = if accepted {
        "progress"
    } else if kind == "error" || !ok {
        "error"
    } else {
        "no_evidence"
    };
    let final_reason = if accepted {
        None
    } else {
        Some(
            reason
                .map(|r| sanitize_text(r, 256))
                .filter(|r| !r.is_empty())
                .unwrap_or_else(|| {
                    if ok {
                        "EVIDENCE_REQUIRED".to_string()
                    } else {
                        "UPSTREAM_ERROR".to_string()
                    }
                }),
        )
    };
    let ctx_clean = context_summary
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(|s| sanitize_text(s, 2048));
    let duration_clean = duration_ms.max(0);
    let created_ms = now.max(0);

    let streak = if accepted { 0 } else { prev_streak + 1 };
    let errors = if ok { 0 } else { prev_errors + 1 };
    let due = if errors < 3 {
        let delay = if accepted {
            MINUTE
        } else {
            (MINUTE << streak.min(9)).min(360 * MINUTE)
        };
        Some(now + delay)
    } else {
        None
    };

    let progress_id = Uuid::new_v4().to_string();
    sqlx::query(
        "INSERT INTO agent_progress(\
         progress_id,schedule_id,session_id,root_key,generation,kind,accepted,claimed,evidence,reason,context_summary,duration_ms,created_ms\
         ) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?)",
    )
    .bind(&progress_id)
    .bind(SLOT)
    .bind(&session_id)
    .bind(&root_key)
    .bind(generation)
    .bind(stored_kind)
    .bind(if accepted { 1_i64 } else { 0_i64 })
    .bind(&claimed_clean)
    .bind(&ev_clean)
    .bind(&final_reason)
    .bind(&ctx_clean)
    .bind(duration_clean)
    .bind(created_ms)
    .execute(&mut *tx)
    .await
    .map_err(db)?;

    sqlx::query("UPDATE agent_wakes SET state=? WHERE schedule_id=? AND state='running'")
        .bind(if ok { "reported" } else { "failed" })
        .bind(SLOT)
        .execute(&mut *tx)
        .await
        .map_err(db)?;
    sqlx::query(
        "UPDATE agent_schedules SET owner=NULL,lease_until_ms=NULL,state=?,enabled=?,next_wake_ms=?,streak=?,errors=?,last_error=? WHERE schedule_id=?",
    )
    .bind(if due.is_some() { "asleep" } else { "paused" })
    .bind(due.is_some())
    .bind(due)
    .bind(streak)
    .bind(errors)
    .bind(&final_reason)
    .bind(SLOT)
    .execute(&mut *tx)
    .await
    .map_err(db)?;
    tx.commit().await.map_err(db)?;

    let sched_status = status(pool).await?;
    Ok(json!({
        "schedule": sched_status,
        "progress": {
            "accepted": accepted,
            "id": progress_id,
            "kind": stored_kind,
            "at": created_ms / 1000,
            "created_ms": created_ms,
            "claimed": claimed_clean,
            "evidence": ev_clean,
            "reason": final_reason,
            "context_summary": ctx_clean,
            "duration_ms": duration_clean,
            "no_progress_streak": streak,
        }
    }))
}

/// 兼容旧调用点：必须仍写入非空摘要，无可核验证据时不重置退避。
pub(crate) async fn complete(pool: &SqlitePool, label: &str, ticket: &str, ok: bool, now: i64) -> Reply {
    let summary = if ok {
        "后台唤醒已完成（无工具证据）"
    } else {
        "后台唤醒执行失败"
    };
    let kind = if ok { "no_evidence" } else { "error" };
    let reason = if ok { "CHECK_UNAVAILABLE" } else { "UPSTREAM_ERROR" };
    let res = complete_with_progress(
        pool,
        label,
        ticket,
        ok,
        summary,
        None,
        kind,
        Some(reason),
        None,
        0,
        now,
    )
    .await?;
    Ok(res["schedule"].clone())
}

/// 校验必填参数与工作区边界后，将真实进展写入 `agent_progress`。
pub(crate) async fn record_progress(
    pool: &SqlitePool,
    input: ProgressInput<'_>,
    now: i64,
) -> Reply {
    let claimed_trimmed = input.claimed.trim();
    if claimed_trimmed.is_empty() {
        return Err("CLAIMED_REQUIRED: progress description must not be empty".into());
    }
    if claimed_trimmed.chars().count() > 4096 {
        return Err("CLAIMED_TOO_LONG: progress description exceeds 4096 chars".into());
    }
    if let Some(ev) = input.evidence {
        if ev.trim().chars().count() > 4096 {
            return Err("EVIDENCE_TOO_LONG: evidence exceeds 4096 chars".into());
        }
    }
    let claimed_clean = sanitize_text(claimed_trimmed, 4096);
    let ev_clean = input
        .evidence
        .map(str::trim)
        .filter(|s| !s.is_empty() && *s != "无")
        .map(|s| sanitize_text(s, 4096));
    let ctx_clean = input
        .context_summary
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(|s| sanitize_text(s, 2048));

    let mut tx = pool.begin_with("BEGIN IMMEDIATE").await.map_err(db)?;
    check_schema(&mut tx).await?;

    let active_sched = sqlx::query(
        "SELECT session_id,root_key,job_ref,generation FROM agent_schedules WHERE schedule_id=?",
    )
    .bind(SLOT)
    .fetch_optional(&mut *tx)
    .await
    .map_err(db)?;

    let (schedule_id, resolved_session_id, root_key, generation): (
        Option<&str>,
        Option<String>,
        String,
        i64,
    ) = match (input.session_id, input.root) {
        (Some(sid), Some(r)) => {
            let checked = validate_project_root(r)?;
            let checked_str = checked.to_str().ok_or("SCOPE_REQUIRED")?;
            let key = session(&mut tx, sid, checked_str).await?;
            if let Some(ref srow) = active_sched {
                let s_sid: String = srow.try_get("session_id").map_err(db)?;
                let s_key: String = srow.try_get("root_key").map_err(db)?;
                let s_gen: i64 = srow.try_get("generation").map_err(db)?;
                if s_sid == sid && s_key == key {
                    (Some(SLOT), Some(sid.to_string()), key, s_gen)
                } else {
                    (None, Some(sid.to_string()), key, 0)
                }
            } else {
                (None, Some(sid.to_string()), key, 0)
            }
        }
        (None, Some(r)) => {
            let checked = validate_project_root(r)?;
            let key = hash(checked.to_str().ok_or("SCOPE_REQUIRED")?);
            if let Some(ref srow) = active_sched {
                let s_sid: String = srow.try_get("session_id").map_err(db)?;
                let s_key: String = srow.try_get("root_key").map_err(db)?;
                let s_gen: i64 = srow.try_get("generation").map_err(db)?;
                if s_key == key {
                    let s_raw: String = srow.try_get("job_ref").map_err(db)?;
                    let task: Value = serde_json::from_str(
                        &crate::local_crypto::open(&s_raw, "agent_schedules")
                            .map_err(|_| "STORE_UNAVAILABLE")?,
                    )
                    .map_err(|_| "STORE_CORRUPT")?;
                    let s_root = field(&task, "root")?;
                    let _ = session(&mut tx, &s_sid, s_root).await?;
                    (Some(SLOT), Some(s_sid), key, s_gen)
                } else {
                    return Err("SCOPE_REQUIRED: root does not match active schedule".into());
                }
            } else {
                (None, None, key, 0)
            }
        }
        (Some(sid), None) => {
            if conversation_store::is_session_deleted_tx(&mut tx, sid)
                .await
                .map_err(|_| "STORE_UNAVAILABLE")?
            {
                return Err("SESSION_DELETED".into());
            }
            let stored: String =
                sqlx::query_scalar("SELECT session_json FROM conversation_sessions WHERE session_id=?")
                    .bind(sid)
                    .fetch_optional(&mut *tx)
                    .await
                    .map_err(db)?
                    .ok_or("SESSION_NOT_SAVED")?;
            let raw = crate::local_crypto::open(&stored, "sessions")
                .map_err(|_| "STORE_UNAVAILABLE")?;
            let data: Value = serde_json::from_str(&raw).map_err(|_| "STORE_CORRUPT")?;
            let proj = data["project"].as_str().ok_or("SCOPE_REQUIRED")?;
            let checked = validate_project_root(proj)?;
            let key = session(&mut tx, sid, checked.to_str().ok_or("SCOPE_REQUIRED")?).await?;
            if let Some(ref srow) = active_sched {
                let s_sid: String = srow.try_get("session_id").map_err(db)?;
                let s_key: String = srow.try_get("root_key").map_err(db)?;
                let s_gen: i64 = srow.try_get("generation").map_err(db)?;
                if s_sid == sid && s_key == key {
                    (Some(SLOT), Some(sid.to_string()), key, s_gen)
                } else {
                    (None, Some(sid.to_string()), key, 0)
                }
            } else {
                (None, Some(sid.to_string()), key, 0)
            }
        }
        (None, None) => {
            let Some(ref srow) = active_sched else {
                return Err(
                    "SCOPE_REQUIRED: session_id or workspace root is required when no schedule is active"
                        .into(),
                );
            };
            let s_sid: String = srow.try_get("session_id").map_err(db)?;
            let s_key: String = srow.try_get("root_key").map_err(db)?;
            let s_raw: String = srow.try_get("job_ref").map_err(db)?;
            let s_gen: i64 = srow.try_get("generation").map_err(db)?;
            let task: Value = serde_json::from_str(
                &crate::local_crypto::open(&s_raw, "agent_schedules")
                    .map_err(|_| "STORE_UNAVAILABLE")?,
            )
            .map_err(|_| "STORE_CORRUPT")?;
            let s_root = field(&task, "root")?;
            let _ = validate_project_root(s_root)?;
            let verified_key = session(&mut tx, &s_sid, s_root).await?;
            if verified_key != s_key {
                return Err("SCOPE_REQUIRED".into());
            }
            (Some(SLOT), Some(s_sid), s_key, s_gen)
        }
    };

    let (kind, accepted, reason): (&str, bool, Option<String>) =
        if input.kind_override == Some("error") {
            (
                "error",
                false,
                Some(
                    input
                        .reason_override
                        .map(|r| sanitize_text(r, 256))
                        .filter(|r| !r.is_empty())
                        .unwrap_or_else(|| "EXECUTION_FAILED".to_string()),
                ),
            )
        } else if ev_clean.is_some() {
            let k = match input.kind_override {
                Some("handover") => "handover",
                _ => "progress",
            };
            (k, true, None)
        } else {
            (
                "no_evidence",
                false,
                Some(
                    input
                        .reason_override
                        .map(|r| sanitize_text(r, 256))
                        .filter(|r| !r.is_empty())
                        .unwrap_or_else(|| "EVIDENCE_REQUIRED".to_string()),
                ),
            )
        };

    let progress_id = Uuid::new_v4().to_string();
    let created_ms = now.max(0);
    let duration_clean = input.duration_ms.max(0);
    sqlx::query(
        "INSERT INTO agent_progress(\
         progress_id,schedule_id,session_id,root_key,generation,kind,accepted,claimed,evidence,reason,context_summary,duration_ms,created_ms\
         ) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?)",
    )
    .bind(&progress_id)
    .bind(schedule_id)
    .bind(&resolved_session_id)
    .bind(&root_key)
    .bind(generation)
    .bind(kind)
    .bind(if accepted { 1_i64 } else { 0_i64 })
    .bind(&claimed_clean)
    .bind(&ev_clean)
    .bind(&reason)
    .bind(&ctx_clean)
    .bind(duration_clean)
    .bind(created_ms)
    .execute(&mut *tx)
    .await
    .map_err(db)?;

    let streak: i64 = if schedule_id.is_some() {
        if accepted {
            sqlx::query("UPDATE agent_schedules SET streak=0,last_error=NULL WHERE schedule_id=?")
                .bind(SLOT)
                .execute(&mut *tx)
                .await
                .map_err(db)?;
            0
        } else {
            sqlx::query(
                "UPDATE agent_schedules SET streak=streak+1,last_error=? WHERE schedule_id=?",
            )
            .bind(&reason)
            .bind(SLOT)
            .execute(&mut *tx)
            .await
            .map_err(db)?;
            sqlx::query_scalar("SELECT streak FROM agent_schedules WHERE schedule_id=?")
                .bind(SLOT)
                .fetch_one(&mut *tx)
                .await
                .map_err(db)?
        }
    } else if accepted {
        0
    } else {
        1
    };

    tx.commit().await.map_err(db)?;
    Ok(json!({
        "accepted": accepted,
        "id": progress_id,
        "kind": kind,
        "at": created_ms / 1000,
        "created_ms": created_ms,
        "claimed": claimed_clean,
        "evidence": ev_clean,
        "reason": reason,
        "context_summary": ctx_clean,
        "duration_ms": duration_clean,
        "no_progress_streak": streak,
        "note": if accepted { "progress accepted" } else { "progress needs verifiable evidence" }
    }))
}

pub(crate) async fn status(pool: &SqlitePool) -> Reply {
    let row = sqlx::query(
        "SELECT state,next_wake_ms,streak,last_error,errors,generation,enabled \
         FROM agent_schedules WHERE schedule_id=?",
    )
    .bind(SLOT)
    .fetch_optional(pool)
    .await
    .map_err(db)?;
    let (progress_count, progressed_count, last_progress_ms): (i64, i64, Option<i64>) =
        sqlx::query_as(
            "SELECT COUNT(*), COALESCE(SUM(CASE WHEN accepted=1 THEN 1 ELSE 0 END), 0), MAX(created_ms) \
             FROM agent_progress",
        )
        .fetch_one(pool)
        .await
        .unwrap_or((0, 0, None));
    let wakes_total: i64 = sqlx::query_scalar("SELECT COUNT(*) FROM agent_wakes")
        .fetch_one(pool)
        .await
        .unwrap_or(0);

    let Some(row) = row else {
        return Ok(json!({
            "state": "paused",
            "wake_at": null,
            "no_progress_streak": 0,
            "reason": null,
            "errors": 0,
            "generation": 0,
            "enabled": false,
            "progress_count": progress_count,
            "progressed_count": progressed_count,
            "last_progress_at": last_progress_ms.map(|n| n / 1000),
            "wakes_total": wakes_total,
        }));
    };
    Ok(json!({
        "state": row.try_get::<String, _>("state").map_err(db)?,
        "wake_at": row.try_get::<Option<i64>, _>("next_wake_ms").map_err(db)?.map(|n| n / 1000),
        "no_progress_streak": row.try_get::<i64, _>("streak").map_err(db)?,
        "reason": row.try_get::<Option<String>, _>("last_error").map_err(db)?,
        "errors": row.try_get::<i64, _>("errors").map_err(db)?,
        "generation": row.try_get::<i64, _>("generation").map_err(db)?,
        "enabled": row.try_get::<i64, _>("enabled").map_err(db)? == 1,
        "progress_count": progress_count,
        "progressed_count": progressed_count,
        "last_progress_at": last_progress_ms.map(|n| n / 1000),
        "wakes_total": wakes_total,
    }))
}

pub(crate) async fn report(pool: &SqlitePool, hours: Option<i64>, now: i64) -> Reply {
    let h = hours.unwrap_or(24).clamp(1, 8760);
    let cutoff_ms = now.saturating_sub(h * 3_600_000);
    let mut report = status(pool).await?;

    let job_preview: Option<String> = if let Ok(Some(raw)) =
        sqlx::query_scalar::<_, String>("SELECT job_ref FROM agent_schedules WHERE schedule_id=?")
            .bind(SLOT)
            .fetch_optional(pool)
            .await
    {
        crate::local_crypto::open(&raw, "agent_schedules")
            .ok()
            .and_then(|s| serde_json::from_str::<Value>(&s).ok())
            .and_then(|v| v["job"].as_str().map(|j| sanitize_text(j, 240)))
    } else {
        None
    };

    let (events, progressed, no_evidence_count, error_count): (i64, i64, i64, i64) =
        sqlx::query_as(
            "SELECT \
             COUNT(*), \
             COALESCE(SUM(CASE WHEN accepted=1 THEN 1 ELSE 0 END), 0), \
             COALESCE(SUM(CASE WHEN kind='no_evidence' THEN 1 ELSE 0 END), 0), \
             COALESCE(SUM(CASE WHEN kind='error' THEN 1 ELSE 0 END), 0) \
             FROM agent_progress WHERE created_ms>=?",
        )
        .bind(cutoff_ms)
        .fetch_one(pool)
        .await
        .map_err(db)?;

    let recent_rows = sqlx::query(
        "SELECT progress_id,kind,accepted,claimed,evidence,reason,context_summary,duration_ms,created_ms \
         FROM agent_progress WHERE created_ms>=? ORDER BY created_ms DESC, rowid DESC LIMIT 10",
    )
    .bind(cutoff_ms)
    .fetch_all(pool)
    .await
    .map_err(db)?;

    let mut recent_progress = Vec::with_capacity(recent_rows.len());
    for row in recent_rows {
        let created_ms: i64 = row.try_get("created_ms").map_err(db)?;
        recent_progress.push(json!({
            "id": row.try_get::<String, _>("progress_id").map_err(db)?,
            "kind": row.try_get::<String, _>("kind").map_err(db)?,
            "accepted": row.try_get::<i64, _>("accepted").map_err(db)? == 1,
            "claimed": row.try_get::<String, _>("claimed").map_err(db)?,
            "evidence": row.try_get::<Option<String>, _>("evidence").map_err(db)?,
            "reason": row.try_get::<Option<String>, _>("reason").map_err(db)?,
            "context_summary": row.try_get::<Option<String>, _>("context_summary").map_err(db)?,
            "duration_ms": row.try_get::<i64, _>("duration_ms").map_err(db)?,
            "at": created_ms / 1000,
            "created_ms": created_ms,
        }));
    }

    let (wakes_total, wakes_in_window, wakes_reported, wakes_failed, wakes_unknown): (
        i64,
        i64,
        i64,
        i64,
        i64,
    ) = sqlx::query_as(
        "SELECT \
         COUNT(*), \
         COALESCE(SUM(CASE WHEN due_ms>=? THEN 1 ELSE 0 END), 0), \
         COALESCE(SUM(CASE WHEN state='reported' THEN 1 ELSE 0 END), 0), \
         COALESCE(SUM(CASE WHEN state='failed' THEN 1 ELSE 0 END), 0), \
         COALESCE(SUM(CASE WHEN state='unknown' THEN 1 ELSE 0 END), 0) \
         FROM agent_wakes",
    )
    .bind(cutoff_ms)
    .fetch_one(pool)
    .await
    .map_err(db)?;

    let latest_summary = recent_progress
        .first()
        .and_then(|item| item["claimed"].as_str().map(str::to_string));

    report["at"] = json!(now / 1000);
    report["at_ms"] = json!(now);
    report["window_hours"] = json!(h);
    report["cutoff_ms"] = json!(cutoff_ms);
    report["job"] = json!(job_preview);
    report["events"] = json!(events);
    report["progressed"] = json!(progressed);
    report["no_evidence_count"] = json!(no_evidence_count);
    report["error_count"] = json!(error_count);
    report["latest_summary"] = json!(latest_summary);
    report["recent_progress"] = json!(recent_progress);
    report["schedule_stats"] = json!({
        "state": report["state"],
        "enabled": report["enabled"],
        "wake_at": report["wake_at"],
        "generation": report["generation"],
        "errors": report["errors"],
        "no_progress_streak": report["no_progress_streak"],
        "wakes_total": wakes_total,
        "wakes_in_window": wakes_in_window,
        "wakes_reported": wakes_reported,
        "wakes_failed": wakes_failed,
        "wakes_unknown": wakes_unknown,
    });
    Ok(report)
}
