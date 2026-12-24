use super::*;

const MAX_CHECKS_PER_SYNC: usize = 256;
const MAX_CHECKS_PER_RUN: i64 = 512;
const MAX_EVIDENCE_PER_SYNC: usize = 256;
const MAX_EVIDENCE_PER_RUN: i64 = 2048;
const MAX_JSON_BYTES: usize = 8192;

fn normalize_work_state(s: &str) -> Option<&'static str> {
    match s {
        "open" | "pending" => Some("open"),
        "verifying" | "in_progress" => Some("verifying"),
        "done" | "completed" => Some("done"),
        "blocked" => Some("blocked"),
        "cancelled" => Some("cancelled"),
        "reconcile" => Some("reconcile"),
        _ => None,
    }
}

fn normalize_task_verdict(s: &str, reason: Option<&str>) -> Option<&'static str> {
    match s {
        "pending" => Some("pending"),
        "pass" | "verified" | "not_required" => Some("pass"),
        "fail" | "failed" => Some("fail"),
        "stale" => Some("stale"),
        "unknown" => Some("unknown"),
        "unavailable" => Some("unavailable"),
        "unverified" => Some(if reason == Some("CHECK_UNAVAILABLE") {
            "unavailable"
        } else {
            "unknown"
        }),
        _ => None,
    }
}

fn normalize_evidence_verdict(s: &str) -> Option<&'static str> {
    match s {
        "pass" | "verified" => Some("pass"),
        "fail" | "failed" => Some("fail"),
        "stale" => Some("stale"),
        "unknown" | "unverified" => Some("unknown"),
        "unavailable" => Some("unavailable"),
        _ => None,
    }
}

fn sanitize_reason(v: Option<&Value>) -> Option<String> {
    let s = v?.as_str()?.trim();
    if s.is_empty() {
        return None;
    }
    if s.bytes().all(|b| b.is_ascii_alphanumeric() || b == b'_' || b == b'-') {
        Some(s.chars().take(64).collect())
    } else {
        None
    }
}

fn is_sensitive_key(k: &str) -> bool {
    matches!(
        k.to_ascii_lowercase().as_str(),
        "stdout"
            | "stderr"
            | "rawoutput"
            | "raw_output"
            | "prompt"
            | "token"
            | "secret"
            | "password"
            | "apikey"
            | "api_key"
            | "authorization"
            | "cookie"
            | "env"
    )
}

fn sanitize_json_value(v: &Value, depth: usize) -> Value {
    if depth >= 4 {
        return Value::Null;
    }
    match v {
        Value::String(s) => {
            if s.chars().count() > 256 {
                let mut truncated: String = s.chars().take(256).collect();
                truncated.push_str("...");
                Value::String(truncated)
            } else {
                Value::String(s.clone())
            }
        }
        Value::Array(items) => Value::Array(
            items
                .iter()
                .take(64)
                .map(|item| sanitize_json_value(item, depth + 1))
                .collect(),
        ),
        Value::Object(map) => {
            let mut out = serde_json::Map::new();
            for (k, val) in map.iter().take(64) {
                if is_sensitive_key(k) {
                    out.insert(k.clone(), json!("[REDACTED]"));
                } else {
                    out.insert(k.clone(), sanitize_json_value(val, depth + 1));
                }
            }
            Value::Object(out)
        }
        _ => v.clone(),
    }
}

fn bounded_facts_json(v: Option<&Value>) -> String {
    let Some(val) = v.filter(|x| !x.is_null()) else {
        return "{}".to_string();
    };
    let sanitized = sanitize_json_value(val, 0);
    let encoded = sanitized.to_string();
    if encoded.len() > MAX_JSON_BYTES {
        r#"{"truncated":true}"#.to_string()
    } else {
        encoded
    }
}

fn bounded_expected_json(v: Option<&Value>) -> Result<String, String> {
    let Some(val) = v.filter(|x| !x.is_null()) else {
        return Ok("{}".to_string());
    };
    let encoded = val.to_string();
    if encoded.len() > MAX_JSON_BYTES {
        return Err("PROTOCOL_MISMATCH".into());
    }
    Ok(encoded)
}

fn opt_non_empty_str(v: Option<&Value>, max_len: usize) -> Result<Option<String>, String> {
    match v {
        None | Some(Value::Null) => Ok(None),
        Some(Value::String(s)) if !s.is_empty() && s.len() <= max_len && !s.contains('\0') => {
            Ok(Some(s.clone()))
        }
        _ => Err("PROTOCOL_MISMATCH".into()),
    }
}

fn req_non_empty_str(v: Option<&Value>, max_len: usize) -> Result<String, String> {
    opt_non_empty_str(v, max_len)?.ok_or_else(|| "PROTOCOL_MISMATCH".into())
}

fn opt_str_allow_empty(v: Option<&Value>, max_len: usize) -> Result<String, String> {
    match v {
        None | Some(Value::Null) => Ok(String::new()),
        Some(Value::String(s)) if s.len() <= max_len && !s.contains('\0') => Ok(s.clone()),
        _ => Err("PROTOCOL_MISMATCH".into()),
    }
}

/// 冷启动/跨进程恢复时，将已死亡旧进程遗留的在途 `intent` 标记为 `unknown`，
/// 若运行仍处于 `running` 则同步切入 `reconcile`，禁止同步骤被自动重放。
async fn promote_orphaned_intents(
    tx: &mut Tx,
    session_id: &str,
    root_key: &str,
    current_owner: &str,
    now: i64,
) -> Result<(), String> {
    let Some(run_row) = sqlx::query(
        "SELECT run_id, state, owner, root_key
         FROM agent_runs
         WHERE session_id=?
         ORDER BY generation DESC
         LIMIT 1",
    )
    .bind(session_id)
    .fetch_optional(&mut **tx)
    .await
    .map_err(db)?
    else {
        return Ok(());
    };
    let run_id: String = run_row.try_get("run_id").map_err(db)?;
    let run_state: String = run_row.try_get("state").map_err(db)?;
    let run_owner: String = run_row.try_get("owner").map_err(db)?;
    let run_root_key: String = run_row.try_get("root_key").map_err(db)?;
    if run_root_key != root_key || run_owner == current_owner {
        return Ok(());
    }
    let has_intent: i64 = sqlx::query_scalar(
        "SELECT COUNT(*) FROM agent_steps WHERE run_id=? AND state='intent'",
    )
    .bind(&run_id)
    .fetch_one(&mut **tx)
    .await
    .map_err(db)?;
    if has_intent > 0 {
        sqlx::query("UPDATE agent_steps SET state='unknown' WHERE run_id=? AND state='intent'")
            .bind(&run_id)
            .execute(&mut **tx)
            .await
            .map_err(db)?;
        if run_state == "running" {
            sqlx::query(
                "UPDATE agent_runs SET state='reconcile', reason='RESULT_UNKNOWN', updated_ms=? WHERE run_id=?",
            )
            .bind(now)
            .bind(&run_id)
            .execute(&mut **tx)
            .await
            .map_err(db)?;
        }
    }
    Ok(())
}

/// 锁仅覆盖状态检查和日志提交。重复的意图只确认旧记录，前端不能再次执行。
pub(super) async fn dispatch(pool:&SqlitePool,label:&str,req:Value)->Reply {
    let op=field(&req,"op")?;

    let root=field(&req,"root")?;
    let owner=owner(label);
    let mut tx=pool.begin_with("BEGIN IMMEDIATE").await.map_err(db)?;
    check_schema(&mut tx).await?;
    if op=="recover_workspace" {
        let checked=validate_project_root(root)?;
        let key=hash(checked.to_str().ok_or("SCOPE_REQUIRED")?);
        let sessions:Vec<String>=sqlx::query_scalar(
            "SELECT session_id FROM agent_runs WHERE root_key=? AND state IN ('running','reconcile','cancelling')
             AND EXISTS (SELECT 1 FROM agent_steps WHERE run_id=agent_runs.run_id AND state IN ('intent','unknown'))
             ORDER BY updated_ms"
        ).bind(&key).fetch_all(&mut *tx).await.map_err(db)?;
        let mut runs=Vec::new();
        for id in sessions {
            session(&mut tx,&id,root).await?;
            let same_window:bool=sqlx::query_scalar(
                "SELECT window_key=? FROM agent_runs WHERE session_id=? ORDER BY generation DESC LIMIT 1"
            ).bind(hash(label)).bind(&id).fetch_one(&mut *tx).await.map_err(db)?;
            if same_window {
                promote_orphaned_intents(&mut tx,&id,&key,&owner,now_millis()).await?;
            }
            let mut s=snapshot(&mut tx,&id,&key).await?;
            if let Some(steps)=s["pendingSteps"].as_array_mut() {
                for step in steps {
                    let detail:String=sqlx::query_scalar(
                        "SELECT details_json FROM agent_events WHERE run_id=(SELECT run_id FROM agent_runs WHERE session_id=? ORDER BY generation DESC LIMIT 1) AND event_id=?"
                    ).bind(&id).bind(format!("intent:{}",field(step,"stepId")?)).fetch_one(&mut *tx).await.map_err(db)?;
                    let detail:Value=serde_json::from_str(&detail).map_err(|_|"STORE_CORRUPT")?;
                    step["stepNumber"]=detail["stepNumber"].clone();
                    step["attempt"]=detail["attempt"].clone();
                }
            }
            runs.push(json!({"sessionId":id,"runId":s["runId"],"generation":s["generation"],
                "seq":s["seq"],"steps":s["pendingSteps"],"sameWindow":same_window}));
        }
        tx.commit().await.map_err(db)?;
        return Ok(json!({"runs":runs}))
    }
    let id=field(&req,"sessionId")?;
    let workflow=op=="begin" && req.get("workflowRunId").is_some();
    let key=match session(&mut tx,id,root).await {
        Err(e) if op=="recover" && e=="SESSION_NOT_SAVED"=>return Ok(json!({"pending":false,"pendingSteps":[],"ledger":null})),
        Err(e) if workflow && e=="SESSION_NOT_SAVED"=>{
            // BEGIN IMMEDIATE 内只补空缺会话，绝不覆盖历史或复活已删除的会话。
            validate_project_root(root)?;
            let now=now_millis();
            let fresh=json!({"id":id,"project":root,"name":"新对话","mode":"chat","created":now,"updatedAt":now,
                "memory":{"totalTurns":0,"recent":[],"transcriptCheckpoint":0}});
            conversation_store::upsert_session_tx(&mut tx,&fresh,false,now).await.map_err(|_|"STORE_UNAVAILABLE")?;
            session(&mut tx,id,root).await?
        },
        other=>other?,
    };
    let now=now_millis();
    // begin 与 intent 均在写锁内复查，挡住两次 begin 先后成功、随后交叉分发的竞态。
    if workflow || (op=="intent" && req["runId"].as_str().is_some_and(|r| r.starts_with("wf_"))) {
        let conflict:bool=sqlx::query_scalar(
            "SELECT EXISTS(SELECT 1 FROM agent_runs r JOIN agent_steps s ON s.run_id=r.run_id
              WHERE r.root_key=? AND r.session_id<>? AND s.state IN ('intent','unknown'))"
        ).bind(&key).bind(id).fetch_one(&mut *tx).await.map_err(db)?;
        if conflict { return Err("PENDING_CONFLICT".into()) }
    }
    let response=match op {
        "recover"|"abandon"=>{
            if op=="recover" {
                promote_orphaned_intents(&mut tx, id, &key, &owner, now).await?;
            }
            let mut s=snapshot(&mut tx,id,&key).await?;
            // 取消后进程中断，旧持有者再也交不出回执。原窗口冷启动可手动放弃，
            // 同一进程仍必须等在途动作退出，不能凭一次 WebView 重载解除阻塞。
            let allowed = s["pending"] == true && sqlx::query_scalar::<_, i64>(
                "SELECT count(*) FROM agent_runs WHERE run_id=? AND window_key=? AND (
                    owner<>? OR (state='reconcile' AND NOT EXISTS (
                        SELECT 1 FROM agent_steps WHERE run_id=agent_runs.run_id AND state='intent'
                    ))
                )",
            )
            .bind(s["runId"].as_str())
            .bind(hash(label))
            .bind(&owner)
            .fetch_one(&mut *tx)
            .await
            .map_err(db)? == 1;
            s["canAbandon"]=json!(allowed);
            if op=="recover" { s } else {
                if !allowed || req["confirmed"]!=true || req["runId"]!=s["runId"] || req["generation"]!=s["generation"] || req["expectedSeq"]!=s["seq"] {return Err("STALE_GENERATION".into())}
                let run=field(&req,"runId")?;
                let seq=s["seq"].as_i64().ok_or("STORE_CORRUPT")?+1;
                sqlx::query("UPDATE agent_steps SET state='abandoned' WHERE run_id=? AND state IN ('intent','unknown')").bind(run).execute(&mut *tx).await.map_err(db)?;
                sqlx::query("UPDATE agent_runs SET state='terminal',outcome='incomplete',reason='USER_ABANDONED',updated_ms=?,last_seq=? WHERE run_id=?").bind(now).bind(seq).bind(run).execute(&mut *tx).await.map_err(db)?;
                sqlx::query("INSERT INTO agent_events VALUES(?,?,'abandon',?,'abandon',?,'{}')").bind(run).bind(seq).bind(hash("abandon")).bind(now).execute(&mut *tx).await.map_err(db)?;
                snapshot(&mut tx,id,&key).await?
            }
        },
        "begin"=>{
            let origin=field(&req,"origin")?;
            if !matches!(origin,"interactive"|"schedule"|"scheduled"|"routine"|"unattended"|"automation"|"autonomy"){return Err("PROTOCOL_MISMATCH".into())}
            let old=snapshot(&mut tx,id,&key).await?;
            if old["pending"]==true {return Err("RESULT_UNKNOWN".into())}
            let run=if workflow {
                let run=field(&req,"workflowRunId")?;
                if !run.starts_with("wf_") || run.len()>80 || !run.bytes().all(|c| c.is_ascii_alphanumeric() || matches!(c,b'_'|b'-')) {
                    return Err("PROTOCOL_MISMATCH".into())
                }
                run.to_owned()
            } else { Uuid::new_v4().to_string() };
            let generation:i64=sqlx::query_scalar("SELECT COALESCE(max(generation),0)+1 FROM agent_runs WHERE session_id=?").bind(id).fetch_one(&mut *tx).await.map_err(db)?;
            // 无未决动作的旧句柄可失效，晚到的下一步由代次检查挡住。
            sqlx::query("UPDATE agent_runs SET state='terminal',outcome='incomplete',reason='SUPERSEDED' WHERE session_id=? AND state='running'").bind(id).execute(&mut *tx).await.map_err(db)?;
            sqlx::query("INSERT INTO agent_runs(run_id,session_id,root_key,owner,window_key,origin,state,generation,goal_rev,last_seq,updated_ms) VALUES(?,?,?,?,?,?,'running',?,1,1,?)").bind(&run).bind(id).bind(&key).bind(&owner).bind(hash(label)).bind(origin).bind(generation).bind(now).execute(&mut *tx).await.map_err(db)?;
            sqlx::query("INSERT INTO agent_events VALUES(?,1,'begin',?,'begin',?,'{}')").bind(&run).bind(hash(origin)).bind(now).execute(&mut *tx).await.map_err(db)?;
            json!({"runId":run,"generation":generation,"seq":1,"changeRev":0,"goalRev":1,"pending":false})
        },
        "intent"|"receipt"|"finish"|"cancel"=>append(&mut tx,&req,&owner,&key,now).await?,
        "sync_ledger"=>sync_ledger(&mut tx,&req,&owner,&key,now).await?,
        "reconcile_step"=>reconcile_step(&mut tx,&req,&owner,&key,label,now).await?,
        _=>return Err("PROTOCOL_MISMATCH".into()),
    };
    tx.commit().await.map_err(db)?;
    Ok(response)
}

/// 仅存可枚举的事实，命令、文件名、任意错误文本都不进明文事件。
async fn append(tx:&mut Tx,req:&Value,owner:&str,key:&str,now:i64)->Reply {
    let op=field(req,"op")?;
    let run=field(req,"runId")?;
    let id=field(req,"sessionId")?;
    let data=&req["data"];
    let row=sqlx::query("SELECT last_seq,state,change_rev FROM agent_runs WHERE run_id=? AND generation=? AND session_id=? AND owner=? AND root_key=? AND generation=(SELECT max(generation) FROM agent_runs WHERE session_id=?)")
        .bind(run).bind(req["generation"].as_i64()).bind(id).bind(owner).bind(key).bind(id).fetch_optional(&mut **tx).await.map_err(db)?.ok_or("STALE_GENERATION")?;
    let seq:i64=row.try_get("last_seq").map_err(db)?;
    let mut state:String=row.try_get("state").map_err(db)?;
    let mut rev:i64=row.try_get("change_rev").map_err(db)?;
    let step=if matches!(op,"intent"|"receipt"){hash(field(data,"stepId")?)}else{String::new()};
    let event=format!("{op}:{step}");
    let digest=hash(&data.to_string());
    if let Some(prior)=sqlx::query_scalar::<_,String>("SELECT digest FROM agent_events WHERE run_id=? AND event_id=?").bind(run).bind(&event).fetch_optional(&mut **tx).await.map_err(db)? {
        if prior!=digest{return Err("EVENT_CONFLICT".into())}
        let mut s=snapshot(tx,id,key).await?;
        s["duplicate"]=json!(true);
        return Ok(s)
    }
    if req["expectedSeq"]!=seq{return Err("STALE_SEQUENCE".into())}
    if state!="running" && !(op=="receipt" && matches!(state.as_str(),"cancelling"|"reconcile")){return Err("STALE_GENERATION".into())}
    let mut outcome=None;
    let mut reason=match data["reason"].as_str(){
        Some(r @ ("TEST_FAILED"|"CHECK_STALE"|"CHECK_MISSING"|"CHECK_UNAVAILABLE"|"EMPTY_SUITE"|"RESULT_UNKNOWN"|"USER_DENIED"|"BUILD_FAILED"|"ARTIFACT_MISMATCH"|"CANCEL_PENDING"|"UPSTREAM_ERROR"))=>Some(r),
        // 工具可返回任意错误文本。仅保留宿主约定的终态原因，避免重开后只剩 INCOMPLETE。
        Some(r @ ("ROUND_LIMIT" | "TOOL_FAILED" | "REQUIRED_GROUP_MISSING" | "JOB_PENDING"
            | "STORE_UNAVAILABLE" | "persistent_write_not_authorized" | "rea_disabled"))
            if op == "finish" && matches!(data["outcome"].as_str(), Some("incomplete" | "failed")) => Some(r),
        _=>None,
    };
    let mut details=json!({"v":1,"step":step,"reason":reason});
    let next=seq+1;
    sqlx::query("INSERT INTO agent_events VALUES(?,?,?,?,?,?,'{}')").bind(run).bind(next).bind(event).bind(digest).bind(op).bind(now).execute(&mut **tx).await.map_err(db)?;
    let mut pending=snapshot_count(tx,run).await?;
    match op {
        "intent"=> {
            let effect=field(data,"effect")?;
            if !matches!(effect,"read"|"write"|"command"){return Err("PROTOCOL_MISMATCH".into())}
            sqlx::query("INSERT INTO agent_steps(run_id,step_id,effect,state,start_rev) VALUES(?,?,?,'intent',?)").bind(run).bind(&step).bind(effect).bind(rev).execute(&mut **tx).await.map_err(db)?;
            details["effect"]=json!(effect);
            for key in ["stepNumber","attempt"] {
                if let Some(n)=data[key].as_u64() { details[key]=json!(n); }
            }
        }
        "receipt"=>{
            let attempted=data["attempted"].as_bool().ok_or("PROTOCOL_MISMATCH")?;
            let mutated=data["mutated"].as_bool();
            let workspace_mutated=match data.get("workspaceMutated") {
                None | Some(Value::Null) => mutated,
                Some(value) => Some(value.as_bool().ok_or("PROTOCOL_MISMATCH")?),
            };
            let ok=data["ok"].as_bool().ok_or("PROTOCOL_MISMATCH")?;
            let verification=field(data,"verification")?;
            if !matches!(verification,"not_required"|"unverified"|"verified"|"failed"|"stale") || (!attempted && mutated==Some(true)) || (workspace_mutated==Some(true) && mutated!=Some(true)){return Err("PROTOCOL_MISMATCH".into())}
            let unknown=attempted && (mutated.is_none() || reason==Some("RESULT_UNKNOWN"));
            // 只有工作区受验证内容变更才推进 change_rev；外部写入的 mutated 仍如实入账。
            if workspace_mutated==Some(true){rev+=1;}
            let n=sqlx::query("UPDATE agent_steps SET state=?,end_rev=?,receipt_ref=? WHERE run_id=? AND step_id=? AND state='intent'")
                .bind(if unknown{"unknown"}else{"received"}).bind(rev).bind(next).bind(run).bind(&step).execute(&mut **tx).await.map_err(db)?.rows_affected();
            if n!=1 {return Err("STEP_NOT_FOUND".into())}
            if !unknown {pending-=1;}
            if unknown {state="reconcile".into();reason=Some("RESULT_UNKNOWN");}
            if state=="cancelling" && pending==0 {state="cancelled".into();outcome=Some("cancelled");reason=Some("CANCELLED");}
            details=json!({"v":1,"step":step,"attempted":attempted,"mutated":mutated,"workspaceMutated":workspace_mutated,"ok":ok,"verification":verification,"changeRev":rev,"reason":reason});
            if let Some(n)=data["changedFiles"].as_u64() { details["changedFiles"]=json!(n); }
        }
        "finish"|"cancel"=>{
            if op=="cancel" || data["outcome"]=="cancelled" {
                if pending>0 {state="cancelling".into();reason=Some("CANCEL_PENDING");}
                else {state="cancelled".into();outcome=Some("cancelled");reason=Some("CANCELLED");}
            } else {
                if pending>0 {return Err("RESULT_UNKNOWN".into())}
                let result=field(data,"outcome")?;
                if !matches!(result,"success"|"failed"|"incomplete"){return Err("PROTOCOL_MISMATCH".into())}
                state="terminal".into();outcome=Some(result);
                reason=reason.or(Some(if result=="success"{"COMPLETED"}else{"INCOMPLETE"}));
            }
            details=json!({"v":1,"outcome":outcome,"reason":reason});
        }
        _=>return Err("PROTOCOL_MISMATCH".into()),
    }
    sqlx::query("UPDATE agent_events SET details_json=? WHERE run_id=? AND seq=?").bind(details.to_string()).bind(run).bind(next).execute(&mut **tx).await.map_err(db)?;
    sqlx::query("UPDATE agent_runs SET state=?,outcome=?,reason=?,change_rev=?,last_seq=?,updated_ms=? WHERE run_id=?").bind(&state).bind(outcome).bind(reason).bind(rev).bind(next).bind(now).bind(run).execute(&mut **tx).await.map_err(db)?;
    Ok(json!({"seq":next,"state":state,"changeRev":rev,"pending":matches!(state.as_str(),"cancelling"|"reconcile")}))
}

/// 同步持久化验收账本投影与检查/证据明细；不推进 `agent_events` 序号，不干扰 `intent`/`receipt` 顺序链。
async fn sync_ledger(tx: &mut Tx, req: &Value, owner: &str, key: &str, now: i64) -> Reply {
    let run = field(req, "runId")?;
    let id = field(req, "sessionId")?;
    let generation = req["generation"].as_i64().ok_or("STALE_GENERATION")?;
    let row = sqlx::query(
        "SELECT last_seq, state, goal_rev
         FROM agent_runs
         WHERE run_id=? AND generation=? AND session_id=? AND owner=? AND root_key=?
           AND generation=(SELECT max(generation) FROM agent_runs WHERE session_id=?)",
    )
    .bind(run)
    .bind(generation)
    .bind(id)
    .bind(owner)
    .bind(key)
    .bind(id)
    .fetch_optional(&mut **tx)
    .await
    .map_err(db)?
    .ok_or("STALE_GENERATION")?;
    let last_seq: i64 = row.try_get("last_seq").map_err(db)?;
    let state: String = row.try_get("state").map_err(db)?;
    let run_goal_rev: i64 = row.try_get("goal_rev").map_err(db)?;
    if !matches!(state.as_str(), "running" | "cancelling" | "reconcile") {
        return Err("STALE_GENERATION".into());
    }
    if !req["expectedSeq"].is_null() && req["expectedSeq"].as_i64() != Some(last_seq) {
        return Err("STALE_SEQUENCE".into());
    }
    let data = req.get("data").and_then(Value::as_object).ok_or("PROTOCOL_MISMATCH")?;
    let task_id = opt_non_empty_str(data.get("taskId"), 256)?.unwrap_or_else(|| "root".to_string());
    let req_goal_rev = match data.get("goalRev") {
        None | Some(Value::Null) => run_goal_rev.max(1),
        Some(v) => v.as_i64().filter(|&g| g >= 1).ok_or("PROTOCOL_MISMATCH")?,
    };
    let existing_task_goal_rev: Option<i64> = sqlx::query_scalar(
        "SELECT goal_rev FROM agent_tasks WHERE run_id=? AND task_id=?",
    )
    .bind(run)
    .bind(&task_id)
    .fetch_optional(&mut **tx)
    .await
    .map_err(db)?;
    let effective_goal_rev = req_goal_rev
        .max(run_goal_rev)
        .max(existing_task_goal_rev.unwrap_or(1));
    let baseline_rev = match data.get("baselineRev") {
        None | Some(Value::Null) => 0,
        Some(v) => v.as_i64().filter(|&r| r >= 0).ok_or("PROTOCOL_MISMATCH")?,
    };
    let work_state = match data.get("workState") {
        None | Some(Value::Null) => "open",
        Some(v) => v
            .as_str()
            .and_then(normalize_work_state)
            .ok_or("PROTOCOL_MISMATCH")?,
    };
    let reason = sanitize_reason(data.get("reason"));
    let verdict = match data.get("verdict") {
        None | Some(Value::Null) => "pending",
        Some(v) => v
            .as_str()
            .and_then(|s| normalize_task_verdict(s, reason.as_deref()))
            .ok_or("PROTOCOL_MISMATCH")?,
    };

    sqlx::query("UPDATE agent_runs SET goal_rev=MAX(goal_rev,?), updated_ms=? WHERE run_id=?")
        .bind(effective_goal_rev)
        .bind(now)
        .bind(run)
        .execute(&mut **tx)
        .await
        .map_err(db)?;

    sqlx::query(
        "INSERT INTO agent_tasks(run_id,task_id,goal_rev,baseline_rev,work_state,verdict,reason,updated_ms)
         VALUES(?,?,?,?,?,?,?,?)
         ON CONFLICT(run_id,task_id) DO UPDATE SET
           goal_rev=MAX(agent_tasks.goal_rev, excluded.goal_rev),
           baseline_rev=excluded.baseline_rev,
           work_state=excluded.work_state,
           verdict=excluded.verdict,
           reason=excluded.reason,
           updated_ms=excluded.updated_ms",
    )
    .bind(run)
    .bind(&task_id)
    .bind(effective_goal_rev)
    .bind(baseline_rev)
    .bind(work_state)
    .bind(verdict)
    .bind(&reason)
    .bind(now)
    .execute(&mut **tx)
    .await
    .map_err(db)?;

    if let Some(checks_val) = data.get("checks").filter(|v| !v.is_null()) {
        let checks = checks_val.as_array().ok_or("PROTOCOL_MISMATCH")?;
        if checks.len() > MAX_CHECKS_PER_SYNC {
            return Err("PROTOCOL_MISMATCH".into());
        }
        for item in checks {
            let obj = item.as_object().ok_or("PROTOCOL_MISMATCH")?;
            let check_id = req_non_empty_str(obj.get("checkId"), 1024)?;
            let check_goal_rev = match obj.get("goalRev") {
                None | Some(Value::Null) => effective_goal_rev,
                Some(v) => v.as_i64().filter(|&g| g >= 1).ok_or("PROTOCOL_MISMATCH")?,
            };
            let kind = req_non_empty_str(obj.get("kind"), 128)?;
            let subject_key = opt_str_allow_empty(obj.get("subjectKey"), 1024)?;
            let required = match obj.get("required") {
                None | Some(Value::Null) => 1_i64,
                Some(v) => i64::from(v.as_bool().ok_or("PROTOCOL_MISMATCH")?),
            };
            let expected_json = bounded_expected_json(obj.get("expected"))?;
            // 用 ON CONFLICT DO UPDATE 避免 SQLite INSERT OR REPLACE 触发外键级联误删已有证据。
            sqlx::query(
                "INSERT INTO agent_checks(run_id,task_id,goal_rev,check_id,kind,subject_key,required,expected_json,updated_ms)
                 VALUES(?,?,?,?,?,?,?,?,?)
                 ON CONFLICT(run_id,task_id,goal_rev,check_id) DO UPDATE SET
                   kind=excluded.kind,
                   subject_key=excluded.subject_key,
                   required=excluded.required,
                   expected_json=excluded.expected_json,
                   updated_ms=excluded.updated_ms",
            )
            .bind(run)
            .bind(&task_id)
            .bind(check_goal_rev)
            .bind(&check_id)
            .bind(&kind)
            .bind(&subject_key)
            .bind(required)
            .bind(&expected_json)
            .bind(now)
            .execute(&mut **tx)
            .await
            .map_err(db)?;
        }
        let total_checks: i64 = sqlx::query_scalar(
            "SELECT COUNT(*) FROM agent_checks WHERE run_id=?",
        )
        .bind(run)
        .fetch_one(&mut **tx)
        .await
        .map_err(db)?;
        if total_checks > MAX_CHECKS_PER_RUN {
            return Err("PROTOCOL_MISMATCH".into());
        }
    }

    if let Some(evidence_val) = data.get("evidence").filter(|v| !v.is_null()) {
        let items = evidence_val.as_array().ok_or("PROTOCOL_MISMATCH")?;
        if items.len() > MAX_EVIDENCE_PER_SYNC {
            return Err("PROTOCOL_MISMATCH".into());
        }
        for item in items {
            let obj = item.as_object().ok_or("PROTOCOL_MISMATCH")?;
            let evidence_id = req_non_empty_str(obj.get("evidenceId"), 1024)?;
            let check_id = req_non_empty_str(obj.get("checkId"), 1024)?;
            let ev_goal_rev = match obj.get("goalRev") {
                None | Some(Value::Null) => effective_goal_rev,
                Some(v) => v.as_i64().filter(|&g| g >= 1).ok_or("PROTOCOL_MISMATCH")?,
            };
            let step_id = opt_non_empty_str(obj.get("stepId"), 256)?;
            let change_rev = match obj.get("changeRev") {
                None | Some(Value::Null) => 0,
                Some(v) => v.as_i64().filter(|&r| r >= 0).ok_or("PROTOCOL_MISMATCH")?,
            };
            let snapshot_key = opt_str_allow_empty(obj.get("snapshotKey"), 256)?;
            let ev_verdict = obj
                .get("verdict")
                .and_then(Value::as_str)
                .and_then(normalize_evidence_verdict)
                .ok_or("PROTOCOL_MISMATCH")?;
            let facts_json = bounded_facts_json(obj.get("facts"));
            let captured_ms = match obj.get("capturedMs") {
                None | Some(Value::Null) => now,
                Some(v) => v.as_i64().filter(|&m| m >= 0).ok_or("PROTOCOL_MISMATCH")?,
            };
            let check_exists: i64 = sqlx::query_scalar(
                "SELECT COUNT(*) FROM agent_checks WHERE run_id=? AND task_id=? AND goal_rev=? AND check_id=?",
            )
            .bind(run)
            .bind(&task_id)
            .bind(ev_goal_rev)
            .bind(&check_id)
            .fetch_one(&mut **tx)
            .await
            .map_err(db)?;
            if check_exists != 1 {
                return Err("PROTOCOL_MISMATCH".into());
            }
            sqlx::query(
                "INSERT OR IGNORE INTO agent_evidence(run_id,evidence_id,task_id,goal_rev,check_id,step_id,change_rev,snapshot_key,verdict,facts_json,captured_ms)
                 VALUES(?,?,?,?,?,?,?,?,?,?,?)",
            )
            .bind(run)
            .bind(&evidence_id)
            .bind(&task_id)
            .bind(ev_goal_rev)
            .bind(&check_id)
            .bind(&step_id)
            .bind(change_rev)
            .bind(&snapshot_key)
            .bind(ev_verdict)
            .bind(&facts_json)
            .bind(captured_ms)
            .execute(&mut **tx)
            .await
            .map_err(db)?;
        }
        let total_evidence: i64 = sqlx::query_scalar(
            "SELECT COUNT(*) FROM agent_evidence WHERE run_id=?",
        )
        .bind(run)
        .fetch_one(&mut **tx)
        .await
        .map_err(db)?;
        if total_evidence > MAX_EVIDENCE_PER_RUN {
            return Err("PROTOCOL_MISMATCH".into());
        }
    }

    snapshot(tx, id, key).await
}

/// A12 显式核查未决/未知写入步骤：绝不自动重放写操作，按真实核查结果收敛步骤与 `change_rev`。
async fn reconcile_step(
    tx: &mut Tx,
    req: &Value,
    owner: &str,
    key: &str,
    label: &str,
    now: i64,
) -> Reply {
    let run = field(req, "runId")?;
    let id = field(req, "sessionId")?;
    let generation = req["generation"].as_i64().ok_or("STALE_GENERATION")?;
    let row = sqlx::query(
        "SELECT last_seq, state, change_rev, owner, window_key
         FROM agent_runs
         WHERE run_id=? AND generation=? AND session_id=? AND root_key=?
           AND generation=(SELECT max(generation) FROM agent_runs WHERE session_id=?)",
    )
    .bind(run)
    .bind(generation)
    .bind(id)
    .bind(key)
    .bind(id)
    .fetch_optional(&mut **tx)
    .await
    .map_err(db)?
    .ok_or("STALE_GENERATION")?;
    let seq: i64 = row.try_get("last_seq").map_err(db)?;
    let mut state: String = row.try_get("state").map_err(db)?;
    let mut rev: i64 = row.try_get("change_rev").map_err(db)?;
    let run_owner: String = row.try_get("owner").map_err(db)?;
    let window_key: String = row.try_get("window_key").map_err(db)?;
    if window_key != hash(label) {
        return Err("STALE_GENERATION".into());
    }

    let data = &req["data"];
    let raw_step_id = field(data, "stepId")?;
    let resolution = field(data, "resolution")?;
    if !matches!(resolution, "verified_applied" | "not_applied" | "needs_user") {
        return Err("PROTOCOL_MISMATCH".into());
    }
    let mutated = match data.get("mutated") {
        None | Some(Value::Null) => None,
        Some(v) => Some(v.as_bool().ok_or("PROTOCOL_MISMATCH")?),
    };
    if resolution == "not_applied" && mutated == Some(true) {
        return Err("PROTOCOL_MISMATCH".into());
    }
    if req["closeAfterReview"] == true && req["confirmed"] != true {
        return Err("PROTOCOL_MISMATCH".into());
    }
    let mutated_flag = mutated.unwrap_or(false);
    let reason = sanitize_reason(data.get("reason"));

    let hashed_step = hash(raw_step_id);
    let step_row = sqlx::query(
        "SELECT step_id, state,
            (SELECT details_json FROM agent_events WHERE run_id=agent_steps.run_id AND event_id='receipt:' || agent_steps.step_id) AS receipt
         FROM agent_steps
         WHERE run_id=? AND (step_id=? OR step_id=?)
         LIMIT 1",
    )
    .bind(run)
    .bind(raw_step_id)
    .bind(&hashed_step)
    .fetch_optional(&mut **tx)
    .await
    .map_err(db)?
    .ok_or("STEP_NOT_FOUND")?;
    let canonical_step_id: String = step_row.try_get("step_id").map_err(db)?;
    // 并发步骤可能推进全局版本，不能由 start_rev/end_rev 推断本步骤曾否计数。
    let already_counted = match step_row.try_get::<Option<String>, _>("receipt").map_err(db)? {
        Some(raw) => serde_json::from_str::<Value>(&raw).map_err(|_| "STORE_CORRUPT")?["workspaceMutated"] == true,
        None => false,
    };
    let step_state: String = step_row.try_get("state").map_err(db)?;

    let event_id = format!("reconcile:{canonical_step_id}:{resolution}");
    let digest = hash(
        &json!({
            "step": canonical_step_id,
            "resolution": resolution,
            "mutated": mutated_flag,
            "reason": reason,
        })
        .to_string(),
    );
    if let Some(prior) = sqlx::query_scalar::<_, String>(
        "SELECT digest FROM agent_events WHERE run_id=? AND event_id=?",
    )
    .bind(run)
    .bind(&event_id)
    .fetch_optional(&mut **tx)
    .await
    .map_err(db)?
    {
        if prior != digest {
            return Err("EVENT_CONFLICT".into());
        }
        let mut s = snapshot(tx, id, key).await?;
        s["duplicate"] = json!(true);
        return Ok(s);
    }

    if !req["expectedSeq"].is_null() && req["expectedSeq"].as_i64() != Some(seq) {
        return Err("STALE_SEQUENCE".into());
    }
    if !matches!(state.as_str(), "reconcile" | "cancelling" | "running") {
        return Err("STALE_GENERATION".into());
    }
    if matches!(step_state.as_str(), "received" | "abandoned") {
        return Err("EVENT_CONFLICT".into());
    }
    if step_state == "intent" && run_owner == owner {
        return Err("STALE_GENERATION".into());
    }

    let next = seq + 1;
    let event_type = if resolution == "not_applied" {
        "abandon"
    } else {
        "receipt"
    };
    sqlx::query("INSERT INTO agent_events VALUES(?,?,?,?,?,?,'{}')")
        .bind(run)
        .bind(next)
        .bind(&event_id)
        .bind(&digest)
        .bind(event_type)
        .bind(now)
        .execute(&mut **tx)
        .await
        .map_err(db)?;

    let mut outcome: Option<&'static str> = None;
    let mut reason_out = reason.clone();
    match resolution {
        "verified_applied" => {
            if mutated_flag && !already_counted {
                rev += 1;
            }
            let affected = sqlx::query(
                "UPDATE agent_steps SET state='received', end_rev=?, receipt_ref=?
                 WHERE run_id=? AND step_id=? AND state IN ('unknown','intent')",
            )
            .bind(rev)
            .bind(next)
            .bind(run)
            .bind(&canonical_step_id)
            .execute(&mut **tx)
            .await
            .map_err(db)?
            .rows_affected();
            if affected != 1 {
                return Err("STEP_NOT_FOUND".into());
            }
        }
        "not_applied" => {
            let affected = sqlx::query(
                "UPDATE agent_steps SET state='abandoned', end_rev=?, receipt_ref=?
                 WHERE run_id=? AND step_id=? AND state IN ('unknown','intent')",
            )
            .bind(rev)
            .bind(next)
            .bind(run)
            .bind(&canonical_step_id)
            .execute(&mut **tx)
            .await
            .map_err(db)?
            .rows_affected();
            if affected != 1 {
                return Err("STEP_NOT_FOUND".into());
            }
        }
        "needs_user" => {
            let affected = sqlx::query(
                "UPDATE agent_steps SET state='unknown', receipt_ref=?
                 WHERE run_id=? AND step_id=? AND state IN ('unknown','intent')",
            )
            .bind(next)
            .bind(run)
            .bind(&canonical_step_id)
            .execute(&mut **tx)
            .await
            .map_err(db)?
            .rows_affected();
            if affected != 1 {
                return Err("STEP_NOT_FOUND".into());
            }
            state = "reconcile".into();
            reason_out = reason_out.or_else(|| Some("RESULT_UNKNOWN".to_string()));
        }
        _ => return Err("PROTOCOL_MISMATCH".into()),
    }

    if resolution != "needs_user" {
        let remaining = snapshot_count(tx, run).await?;
        if remaining == 0 {
            if state == "cancelling" {
                state = "cancelled".into();
                outcome = Some("cancelled");
                reason_out = Some("CANCELLED".to_string());
            } else if req["closeAfterReview"] == true && req["confirmed"] == true {
                state = "terminal".into();
                outcome = Some("incomplete");
                reason_out = Some("USER_REVIEWED".to_string());
            } else if state == "reconcile" {
                state = "running".into();
            }
        } else if state == "running" && run_owner != owner {
            state = "reconcile".into();
            reason_out = reason_out.or_else(|| Some("RESULT_UNKNOWN".to_string()));
        } else if state == "reconcile" {
            reason_out = reason_out.or_else(|| Some("RESULT_UNKNOWN".to_string()));
        }
    }

    let details = json!({
        "v": 1,
        "op": "reconcile_step",
        "step": canonical_step_id,
        "resolution": resolution,
        "mutated": mutated_flag,
        "changeRev": rev,
        "reason": reason_out,
    });
    sqlx::query("UPDATE agent_events SET details_json=? WHERE run_id=? AND seq=?")
        .bind(details.to_string())
        .bind(run)
        .bind(next)
        .execute(&mut **tx)
        .await
        .map_err(db)?;
    sqlx::query(
        "UPDATE agent_runs SET state=?, outcome=?, reason=?, change_rev=?, last_seq=?, updated_ms=? WHERE run_id=?",
    )
    .bind(&state)
    .bind(outcome)
    .bind(&reason_out)
    .bind(rev)
    .bind(next)
    .bind(now)
    .bind(run)
    .execute(&mut **tx)
    .await
    .map_err(db)?;

    snapshot(tx, id, key).await
}

async fn snapshot_count(tx:&mut Tx,run:&str)->Result<i64,String>{
    sqlx::query_scalar("SELECT COUNT(*) FROM agent_steps WHERE run_id=? AND state IN ('intent','unknown')").bind(run).fetch_one(&mut **tx).await.map_err(db)
}
