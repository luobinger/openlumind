use super::*;

/// 锁仅覆盖状态检查和日志提交。重复的意图只确认旧记录，前端不能再次执行。
pub(super) async fn dispatch(pool:&SqlitePool,label:&str,req:Value)->Reply {
    let op=field(&req,"op")?;
    let id=field(&req,"sessionId")?;
    let root=field(&req,"root")?;
    let owner=owner(label);
    let mut tx=pool.begin_with("BEGIN IMMEDIATE").await.map_err(db)?;
    check_schema(&mut tx).await?;
    let key=match session(&mut tx,id,root).await {
        Err(e) if op=="recover" && e=="SESSION_NOT_SAVED"=>return Ok(json!({"pending":false})),
        other=>other?,
    };
    let now=now_millis();
    let response=match op {
        "recover"|"abandon"=>{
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
            let run=Uuid::new_v4().to_string();
            let generation:i64=sqlx::query_scalar("SELECT COALESCE(max(generation),0)+1 FROM agent_runs WHERE session_id=?").bind(id).fetch_one(&mut *tx).await.map_err(db)?;
            // 无未决动作的旧句柄可失效，晚到的下一步由代次检查挡住。
            sqlx::query("UPDATE agent_runs SET state='terminal',outcome='incomplete',reason='SUPERSEDED' WHERE session_id=? AND state='running'").bind(id).execute(&mut *tx).await.map_err(db)?;
            sqlx::query("INSERT INTO agent_runs(run_id,session_id,root_key,owner,window_key,origin,state,generation,last_seq,updated_ms) VALUES(?,?,?,?,?,?,'running',?,1,?)").bind(&run).bind(id).bind(&key).bind(&owner).bind(hash(label)).bind(origin).bind(generation).bind(now).execute(&mut *tx).await.map_err(db)?;
            sqlx::query("INSERT INTO agent_events VALUES(?,1,'begin',?,'begin',?,'{}')").bind(&run).bind(hash(origin)).bind(now).execute(&mut *tx).await.map_err(db)?;
            json!({"runId":run,"generation":generation,"seq":1,"changeRev":0,"pending":false})
        },
        "intent"|"receipt"|"finish"|"cancel"=>append(&mut tx,&req,&owner,&key,now).await?,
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
        }
        "receipt"=>{
            let attempted=data["attempted"].as_bool().ok_or("PROTOCOL_MISMATCH")?;
            let mutated=data["mutated"].as_bool();
            let ok=data["ok"].as_bool().ok_or("PROTOCOL_MISMATCH")?;
            let verification=field(data,"verification")?;
            if !matches!(verification,"not_required"|"unverified"|"verified"|"failed"|"stale") || (!attempted && mutated==Some(true)){return Err("PROTOCOL_MISMATCH".into())}
            let unknown=attempted && (mutated.is_none() || reason==Some("RESULT_UNKNOWN"));
            if mutated==Some(true){rev+=1;}
            let n=sqlx::query("UPDATE agent_steps SET state=?,end_rev=?,receipt_ref=? WHERE run_id=? AND step_id=? AND state='intent'")
                .bind(if unknown{"unknown"}else{"received"}).bind(rev).bind(next).bind(run).bind(&step).execute(&mut **tx).await.map_err(db)?.rows_affected();
            if n!=1 {return Err("STEP_NOT_FOUND".into())}
            if !unknown {pending-=1;}
            if unknown {state="reconcile".into();reason=Some("RESULT_UNKNOWN");}
            if state=="cancelling" && pending==0 {state="cancelled".into();outcome=Some("cancelled");reason=Some("CANCELLED");}
            details=json!({"v":1,"step":step,"attempted":attempted,"mutated":mutated,"ok":ok,"verification":verification,"changeRev":rev,"reason":reason});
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

async fn snapshot_count(tx:&mut Tx,run:&str)->Result<i64,String>{
    sqlx::query_scalar("SELECT COUNT(*) FROM agent_steps WHERE run_id=? AND state!='received'").bind(run).fetch_one(&mut **tx).await.map_err(db)
}
