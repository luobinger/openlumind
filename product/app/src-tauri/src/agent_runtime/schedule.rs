//! OL8 只有一个工作槽。持久化批准的工作，窗口只负责提供空闲信号。
use super::*;
const SLOT:&str="ol8";
const MINUTE:i64=60_000;

/// 只有显式启用且与真实会话匹配时才安排第一轮。旧种子不能自动授予后台权限。
pub(crate) async fn enable(pool:&SqlitePool,id:&str,root:&str,job:&str,now:i64)->Reply {
    if job.trim().is_empty()||job.len()>16384 {return Err("JOB_REQUIRED".into())}
    let mut tx=pool.begin_with("BEGIN IMMEDIATE").await.map_err(db)?;
    check_schema(&mut tx).await?;
    let key=session(&mut tx,id,root).await?;
    let sealed=crate::local_crypto::seal(&json!({"job":job,"root":root,"sessionId":id}).to_string(),"agent_schedules").map_err(|_|"STORE_UNAVAILABLE")?;
    let due=now+MINUTE;
    let count=sqlx::query("INSERT INTO agent_schedules(schedule_id,session_id,root_key,job_ref,generation,enabled,state,next_wake_ms) VALUES(?,?,?,?,1,1,'asleep',?) ON CONFLICT(schedule_id) DO UPDATE SET session_id=excluded.session_id,root_key=excluded.root_key,job_ref=excluded.job_ref,generation=generation+1,enabled=1,state='asleep',next_wake_ms=excluded.next_wake_ms,owner=NULL,lease_until_ms=NULL,streak=0,errors=0,last_error=NULL WHERE state NOT IN ('running','claimed')")
        .bind(SLOT).bind(id).bind(key).bind(sealed).bind(due).execute(&mut *tx).await.map_err(db)?.rows_affected();
    if count!=1{return Err("JOB_PENDING".into())}
    tx.commit().await.map_err(db)?;
    Ok(json!({"ok":true,"state":"asleep","wake_at":due/1000}))
}

/// 暂停和租约失效都要废弃旧票，避免旧窗口晚到的结果重排新任务。
pub(crate) async fn pause(pool:&SqlitePool)->Reply {
    let mut tx=pool.begin_with("BEGIN IMMEDIATE").await.map_err(db)?;
    check_schema(&mut tx).await?;
    suspend(&mut tx,"paused","USER_PAUSED").await?;
    tx.commit().await.map_err(db)?;
    status(pool).await
}
async fn suspend(tx:&mut Tx,state:&str,reason:&str)->Result<(),String>{
    sqlx::query("UPDATE agent_wakes SET state='unknown' WHERE schedule_id=? AND state IN ('running','claimed')").bind(SLOT).execute(&mut **tx).await.map_err(db)?;
    sqlx::query("UPDATE agent_schedules SET enabled=0,state=?,last_error=?,owner=NULL,lease_until_ms=NULL,next_wake_ms=NULL WHERE schedule_id=?").bind(state).bind(reason).bind(SLOT).execute(&mut **tx).await.map_err(db)?;
    Ok(())
}

/// 空闲才可领取。过期的已发出请求有重复计费风险，只转待核查。
pub(crate) async fn tick(pool:&SqlitePool,label:&str,busy:bool,now:i64)->Reply {
    if busy{return Ok(json!({"woke":false}))}
    let mut tx=pool.begin_with("BEGIN IMMEDIATE").await.map_err(db)?;
    check_schema(&mut tx).await?;
    let row=sqlx::query("SELECT state,generation,next_wake_ms FROM agent_schedules WHERE schedule_id=? AND enabled=1 AND ((state='asleep' AND next_wake_ms<=?) OR lease_until_ms<=?)").bind(SLOT).bind(now).bind(now).fetch_optional(&mut *tx).await.map_err(db)?;
    let Some(row)=row else{return Ok(json!({"woke":false}))};
    if row.try_get::<String,_>("state").map_err(db)?!="asleep" {
        suspend(&mut tx,"waiting_user","RESULT_UNKNOWN").await?;
        tx.commit().await.map_err(db)?;
        return Ok(json!({"woke":false,"state":"waiting_user"}))
    }
    let generation:i64=row.try_get("generation").map_err(db)?;
    let due:i64=row.try_get("next_wake_ms").map_err(db)?;
    let ticket=Uuid::new_v4().to_string();
    sqlx::query("INSERT INTO agent_wakes VALUES(?,?,?,'claimed')").bind(SLOT).bind(generation).bind(due).execute(&mut *tx).await.map_err(db)?;
    sqlx::query("UPDATE agent_schedules SET state='claimed',owner=?,lease_until_ms=? WHERE schedule_id=?").bind(owner(&format!("{label}:{ticket}"))).bind(now+MINUTE).bind(SLOT).execute(&mut *tx).await.map_err(db)?;
    tx.commit().await.map_err(db)?;
    Ok(json!({"woke":true,"ticket":ticket}))
}

/// 校验一次性领取票，再次核对授权才可将 job 交给请求器。
pub(crate) async fn take(pool:&SqlitePool,label:&str,ticket:&str,now:i64)->Result<String,String>{
    let mut tx=pool.begin_with("BEGIN IMMEDIATE").await.map_err(db)?;
    check_schema(&mut tx).await?;
    let row=sqlx::query("SELECT session_id,root_key,job_ref FROM agent_schedules WHERE schedule_id=? AND state='claimed' AND owner=? AND lease_until_ms>?").bind(SLOT).bind(owner(&format!("{label}:{ticket}"))).bind(now).fetch_optional(&mut *tx).await.map_err(db)?.ok_or("STALE_GENERATION")?;
    let raw:String=row.try_get("job_ref").map_err(db)?;
    let id:String=row.try_get("session_id").map_err(db)?;
    let key:String=row.try_get("root_key").map_err(db)?;
    let task:Value=serde_json::from_str(&crate::local_crypto::open(&raw,"agent_schedules").map_err(|_|"STORE_UNAVAILABLE")?).map_err(|_|"STORE_CORRUPT")?;
    if !raw.starts_with("lc1:") || task["sessionId"]!=id || session(&mut tx,&id,field(&task,"root")?).await.as_deref()!=Ok(key.as_str()) || snapshot(&mut tx,&id,&key).await?["pending"]==true {
        suspend(&mut tx,"waiting_user","SCOPE_REQUIRED").await?;
        tx.commit().await.map_err(db)?;
        return Err("SCOPE_REQUIRED".into())
    }
    let job=task["job"].as_str().ok_or("JOB_REQUIRED")?.to_owned();
    sqlx::query("UPDATE agent_wakes SET state='running' WHERE schedule_id=? AND state='claimed'").bind(SLOT).execute(&mut *tx).await.map_err(db)?;
    sqlx::query("UPDATE agent_schedules SET state='running',lease_until_ms=? WHERE schedule_id=?").bind(now+3*MINUTE).bind(SLOT).execute(&mut *tx).await.map_err(db)?;
    tx.commit().await.map_err(db)?;
    Ok(job)
}

/// OL8 只有模型文字，没有可核验证据，收到正常响应也不能重置无进展退避。
pub(crate) async fn complete(pool:&SqlitePool,label:&str,ticket:&str,ok:bool,now:i64)->Reply {
    let mut tx=pool.begin_with("BEGIN IMMEDIATE").await.map_err(db)?;
    check_schema(&mut tx).await?;
    let row=sqlx::query("SELECT streak,errors FROM agent_schedules WHERE schedule_id=? AND state='running' AND owner=? AND lease_until_ms>?").bind(SLOT).bind(owner(&format!("{label}:{ticket}"))).bind(now).fetch_optional(&mut *tx).await.map_err(db)?.ok_or("STALE_GENERATION")?;
    let streak=row.try_get::<i64,_>("streak").map_err(db)?+1;
    let errors=if ok{0}else{row.try_get::<i64,_>("errors").map_err(db)?+1};
    let due=(errors<3).then_some(now+(MINUTE<<streak.min(9)).min(360*MINUTE));
    sqlx::query("UPDATE agent_wakes SET state=? WHERE schedule_id=? AND state='running'").bind(if ok{"reported"}else{"failed"}).bind(SLOT).execute(&mut *tx).await.map_err(db)?;
    sqlx::query("UPDATE agent_schedules SET owner=NULL,lease_until_ms=NULL,state=?,enabled=?,next_wake_ms=?,streak=?,errors=?,last_error=? WHERE schedule_id=?").bind(if due.is_some(){"asleep"}else{"paused"}).bind(due.is_some()).bind(due).bind(streak).bind(errors).bind(if ok{"CHECK_UNAVAILABLE"}else{"UPSTREAM_ERROR"}).bind(SLOT).execute(&mut *tx).await.map_err(db)?;
    tx.commit().await.map_err(db)?;
    status(pool).await
}

pub(crate) async fn status(pool:&SqlitePool)->Reply {
    let row=sqlx::query("SELECT state,next_wake_ms,streak,last_error FROM agent_schedules WHERE schedule_id=?").bind(SLOT).fetch_optional(pool).await.map_err(db)?;
    let Some(row)=row else{return Ok(json!({"state":"paused","wake_at":null}))};
    Ok(json!({"state":row.try_get::<String,_>("state").map_err(db)?,"wake_at":row.try_get::<Option<i64>,_>("next_wake_ms").map_err(db)?.map(|n|n/1000),"no_progress_streak":row.try_get::<i64,_>("streak").map_err(db)?,"reason":row.try_get::<Option<String>,_>("last_error").map_err(db)?}))
}
