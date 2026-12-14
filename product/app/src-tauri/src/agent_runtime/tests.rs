use super::*;
use std::{env,fs,path::PathBuf};

async fn fixture()->(PathBuf,SqlitePool){
    crate::local_crypto::ensure_test_key();
    let dir=env::temp_dir().join(format!("agent-{}",Uuid::new_v4()));
    let pool=conversation_store::open_pool_in_dir(&dir).await.unwrap();
    sqlx::query("INSERT INTO conversation_sessions VALUES('s',?,0,1)")
        .bind(crate::local_crypto::seal(&json!({"id":"s","project":dir}).to_string(),"sessions").unwrap())
        .execute(&pool).await.unwrap();
    (dir,pool)
}
fn request(root:&std::path::Path,h:&Value,op:&str,data:Value)->Value {
    json!({"sessionId":"s","root":root,"op":op,"origin":"interactive","runId":h["runId"],"generation":h["generation"],"expectedSeq":h["seq"],"data":data})
}

// 旧日记会把轮次耗尽和执行失败都存成 INCOMPLETE，重开后无法分辨停止原因。
#[tokio::test]
async fn finish_reasons_survive_reopen() {
    let (dir, mut pool) = fixture().await;
    let mut observed = Vec::new();
    let mut expected = Vec::new();
    for (outcome, reason, saved) in [
        ("incomplete", "ROUND_LIMIT", "ROUND_LIMIT"),
        ("incomplete", "TOOL_FAILED", "TOOL_FAILED"),
        ("incomplete", "REQUIRED_GROUP_MISSING", "REQUIRED_GROUP_MISSING"),
        ("incomplete", "JOB_PENDING", "JOB_PENDING"),
        ("incomplete", "STORE_UNAVAILABLE", "STORE_UNAVAILABLE"),
        ("incomplete", "persistent_write_not_authorized", "persistent_write_not_authorized"),
        ("incomplete", "rea_disabled", "rea_disabled"),
        ("incomplete", "CHECK_STALE", "CHECK_STALE"),
        ("failed", "tool output /private/project", "INCOMPLETE"),
        ("success", "", "COMPLETED"),
    ] {
        let h = dispatch(&pool, "main", request(&dir, &Value::Null, "begin", json!({}))).await.unwrap();
        let data = json!({"outcome":outcome,"reason":reason});
        dispatch(&pool, "main", request(&dir, &h, "finish", data)).await.unwrap();
        pool.close().await;
        pool = conversation_store::open_pool_in_dir(&dir).await.unwrap();
        let record = dispatch(&pool, "main", request(&dir, &Value::Null, "recover", json!({}))).await.unwrap();
        assert_eq!(record["outcome"], outcome);
        assert_eq!(record["pending"], false);
        let details: String = sqlx::query_scalar("SELECT details_json FROM agent_events WHERE run_id=? AND seq=?")
            .bind(h["runId"].as_str()).bind(record["seq"].as_i64()).fetch_one(&pool).await.unwrap();
        let event: Value = serde_json::from_str(&details).unwrap();
        assert_eq!(event["reason"], record["reason"]);
        assert!(!details.contains("/private/project"));
        observed.push(record["reason"].clone());
        expected.push(json!(saved));
    }
    pool.close().await;
    assert_eq!(observed, expected);
}

// 同一回执重送不能增加版本，取消先等在途步骤回执，删会话后旧窗口不能回灌。
#[tokio::test]
async fn replay_and_cancel(){
    let (dir,pool)=fixture().await;
    let mut h=dispatch(&pool,"main",request(&dir,&Value::Null,"begin",json!({}))).await.unwrap();
    let intent=request(&dir,&h,"intent",json!({"stepId":"s1","effect":"write","targets":["private.txt"]}));
    assert_eq!(dispatch(&pool,"main",intent.clone()).await.unwrap()["seq"],2);
    assert_eq!(dispatch(&pool,"main",intent).await.unwrap()["duplicate"],true);
    assert_eq!(dispatch(&pool,"main",request(&dir,&h,"cancel",json!({}))).await.unwrap_err(),"STALE_SEQUENCE");
    h["seq"]=json!(2);
    let cancel=request(&dir,&h,"cancel",json!({}));
    assert_eq!(dispatch(&pool,"other",cancel.clone()).await.unwrap_err(),"STALE_GENERATION");
    assert_eq!(dispatch(&pool,"main",cancel).await.unwrap()["state"],"cancelling");
    h["seq"]=json!(3);
    let mut receipt=request(&dir,&h,"receipt",json!({"stepId":"s1","attempted":true,"mutated":true,"ok":true,"verification":"unverified"}));
    let saved=dispatch(&pool,"main",receipt.clone()).await.unwrap();
    assert_eq!(saved["state"],"cancelled");
    let replay=dispatch(&pool,"main",receipt.clone()).await.unwrap();
    assert_eq!((replay["seq"].as_i64(),replay["changeRev"].as_i64()),(Some(4),Some(1)));
    receipt["data"]["ok"]=json!(false);
    assert_eq!(dispatch(&pool,"main",receipt.clone()).await.unwrap_err(),"EVENT_CONFLICT");
    conversation_store::delete_session(&pool,"s").await.unwrap();
    assert_eq!(dispatch(&pool,"main",receipt).await.unwrap_err(),"SESSION_DELETED");
    assert_eq!(sqlx::query_scalar::<_,i64>("SELECT count(*) FROM agent_events").fetch_one(&pool).await.unwrap(),0);
    pool.close().await;
}

// 库忙时回执不能落半条事件；解除后删除会话，迟到的回执仍被拒，重开也不会复活。
// 这是 V10 缺的组合：桌面库写入受阻、删除与迟到回调同时出现时的旧数据与未知写入。
#[tokio::test]
async fn busy_receipt_then_delete_rejects_late_callback() {
    let (dir, pool) = fixture().await;
    crate::local_crypto::ensure_test_key();
    let options = sqlx::sqlite::SqliteConnectOptions::new()
        .filename(dir.join("conversations.sqlite3"))
        .create_if_missing(true)
        .journal_mode(sqlx::sqlite::SqliteJournalMode::Wal)
        .foreign_keys(true)
        .busy_timeout(std::time::Duration::from_millis(50));
    let db = sqlx::sqlite::SqlitePoolOptions::new().max_connections(2).connect_with(options).await.unwrap();
    migrate(&db).await.unwrap();
    let mut h = dispatch(&db, "main", request(&dir, &Value::Null, "begin", json!({}))).await.unwrap();
    let intent = request(&dir, &h, "intent", json!({"stepId":"s1","effect":"write"}));
    h["seq"] = dispatch(&db, "main", intent).await.unwrap()["seq"].clone();
    let receipt = request(&dir, &h, "receipt", json!({"stepId":"s1","attempted":true,"mutated":true,"ok":true,"verification":"unverified"}));
    // 第二个连接持写锁，回执必须整笔失败；忙时不能留下只有 intent 没有回执的半步事件。
    let mut blocker = db.acquire().await.unwrap();
    sqlx::query("BEGIN IMMEDIATE").execute(&mut *blocker).await.unwrap();
    assert_eq!(dispatch(&db, "main", receipt.clone()).await.unwrap_err(), "STORE_BUSY");
    sqlx::query("ROLLBACK").execute(&mut *blocker).await.unwrap();
    drop(blocker);
    assert_eq!(sqlx::query_scalar::<_, i64>("SELECT count(*) FROM agent_events").fetch_one(&db).await.unwrap(), 2);
    conversation_store::delete_session(&db, "s").await.unwrap();
    assert_eq!(dispatch(&db, "main", receipt).await.unwrap_err(), "SESSION_DELETED");
    assert_eq!(sqlx::query_scalar::<_, i64>("SELECT count(*) FROM agent_events").fetch_one(&db).await.unwrap(), 0);
    // 删除后重开也不能把旧运行认回来（否则界面会显示一个已被删除的会话在等确认）。
    assert_eq!(dispatch(&db, "main", request(&dir, &Value::Null, "recover", json!({}))).await.unwrap_err(), "SESSION_DELETED");
    db.close().await;
    pool.close().await;
}

// 旧任务没有许可，启动后不应自动排期。到期后即使两个窗口同时空闲也只发一张票。
#[tokio::test]
async fn first_wake_and_backoff(){
    let (dir,pool)=fixture().await;
    assert_eq!(schedule::tick(&pool,"A",false,90000).await.unwrap()["woke"],false);
    let enabled=schedule::enable(&pool,"s",dir.to_str().unwrap(),"demo",0).await.unwrap();
    assert_eq!(enabled["wake_at"],60);
    pool.close().await;
    let pool=conversation_store::open_pool_in_dir(&dir).await.unwrap();
    assert_eq!(schedule::tick(&pool,"A",false,59999).await.unwrap()["woke"],false);
    assert_eq!(schedule::tick(&pool,"A",true,60000).await.unwrap()["woke"],false);
    let mut now=90000;
    for (ok,delay) in [(true,120000),(false,240000),(false,480000),(false,0)] {
        let (left,right)=tokio::join!(schedule::tick(&pool,"A",false,now),schedule::tick(&pool,"B",false,now));
        let (left,right)=(left.unwrap(),right.unwrap());
        assert_ne!(left["woke"],right["woke"]);
        let (label,other,v)=if left["woke"]==true{("A","B",left)}else{("B","A",right)};
        let ticket=v["ticket"].as_str().unwrap();
        assert!(schedule::take(&pool,other,ticket,now).await.is_err());
        assert_eq!(schedule::take(&pool,label,ticket,now).await.unwrap(),"demo");
        assert!(schedule::take(&pool,label,ticket,now).await.is_err());
        let result=schedule::complete(&pool,label,ticket,ok,now).await.unwrap();
        now+=delay;
        if delay==0{assert_eq!(result["state"],"paused");}else{assert_eq!(result["wake_at"],now/1000);}
    }
    assert_eq!(sqlx::query_scalar::<_,i64>("SELECT count(*) FROM agent_wakes").fetch_one(&pool).await.unwrap(),4);
    assert_eq!(schedule::tick(&pool,"A",false,now+999999).await.unwrap()["woke"],false);
    pool.close().await;
}

// 同一测试二进制仅在父进程提供隔离路径时进入子分支。通过 stdout 精确同步落盘边界。
#[tokio::test]
async fn crash_before_receipt(){
    use std::io::Write;
    if let Some(root)=env::var_os("OL_TEST_JOURNAL_CHILD") {
        crate::local_crypto::ensure_test_key();
        let dir=PathBuf::from(root);
        assert!(dir.starts_with(env::temp_dir()) && dir.file_name().unwrap().to_string_lossy().starts_with("agent-"));
        let pool=conversation_store::open_pool_in_dir(&dir).await.unwrap();
        let mut h=dispatch(&pool,"main",request(&dir,&Value::Null,"begin",json!({}))).await.unwrap();
        let intent=dispatch(&pool,"main",request(&dir,&h,"intent",json!({"stepId":"s2","effect":"write"}))).await.unwrap();
        h["seq"]=intent["seq"].clone();
        { let mut out=fs::OpenOptions::new().append(true).open(dir.join("out")).unwrap();
          writeln!(out,"r1:s2").unwrap(); out.sync_all().unwrap(); }
        if env::var_os("OL_TEST_CANCEL_AFTER_WRITE").is_some() {
            let cancel=dispatch(&pool,"main",request(&dir,&h,"cancel",json!({}))).await.unwrap();
            assert_eq!(cancel["state"],"cancelling");
            let live=dispatch(&pool,"main",request(&dir,&h,"recover",json!({}))).await.unwrap();
            assert_eq!(live["canAbandon"],false);
            let mut abandon=request(&dir,&live,"abandon",json!({}));
            abandon["confirmed"]=json!(true);
            assert!(dispatch(&pool,"main",abandon).await.is_err());
        }
        println!("READY_AFTER_WRITE");std::io::stdout().flush().unwrap();
        let mut line=String::new(); std::io::stdin().read_line(&mut line).unwrap();
        return;
    }
    for cancelled in [false,true] {
        replay_interruption(cancelled).await;
    }
}

// 取消已提交但未收到退出回执时，重开后只能核对，不能再次执行或自动宣告取消成功。
async fn replay_interruption(cancelled:bool) {
    use std::io::{BufRead,BufReader};
    use std::process::{Command,Stdio};
    let (dir,pool)=fixture().await;
    let out=dir.join("out"); fs::write(&out,"").unwrap();
    let mut cmd=Command::new(env::current_exe().unwrap());
    if cancelled { cmd.env("OL_TEST_CANCEL_AFTER_WRITE","1"); }
    let mut child=cmd.args(["--exact","agent_runtime::tests::crash_before_receipt","--nocapture"]).env("OL_TEST_JOURNAL_CHILD",&dir).stdin(Stdio::piped()).stdout(Stdio::piped()).spawn().unwrap();
    let ready=BufReader::new(child.stdout.take().unwrap()).lines().any(|l| l.unwrap().contains("READY_AFTER_WRITE"));
    assert!(ready);
    assert_eq!(fs::read_to_string(&out).unwrap(),"r1:s2\n");
    assert_eq!(sqlx::query_scalar::<_,i64>("SELECT count(*) FROM agent_steps WHERE state='intent' AND receipt_ref IS NULL").fetch_one(&pool).await.unwrap(),1);
    child.kill().unwrap(); child.wait().unwrap(); pool.close().await;
    for edited in [false,true] {
        if edited {fs::write(&out,"r1:s2\nexternal\n").unwrap();}
        let pool=conversation_store::open_pool_in_dir(&dir).await.unwrap();
        let s=dispatch(&pool,"main",request(&dir,&Value::Null,"recover",json!({}))).await.unwrap();
        assert_eq!(s["pending"],true);
        if cancelled {assert_eq!(s["reason"],"CANCEL_PENDING");}
        assert_eq!(s["canAbandon"],true,"cancelled={cancelled}, state={}",s["state"]);
        assert_eq!(dispatch(&pool,"main",request(&dir,&Value::Null,"begin",json!({}))).await.unwrap_err(),"RESULT_UNKNOWN");
        let mut abandon=request(&dir,&s,"abandon",json!({}));
        assert!(dispatch(&pool,"main",abandon.clone()).await.is_err());
        abandon["confirmed"]=json!(true);
        assert!(dispatch(&pool,"other",abandon.clone()).await.is_err());
        let mut stale = abandon.clone();
        stale["expectedSeq"] = json!(1);
        assert!(dispatch(&pool, "main", stale).await.is_err());
        if edited {
            let ended = dispatch(&pool, "main", abandon.clone()).await.unwrap();
            assert_eq!(ended["outcome"], "incomplete");
            assert_eq!(ended["pending"], false);
            assert_eq!(ended["reason"], "USER_ABANDONED");
            assert!(dispatch(&pool, "main", abandon).await.is_err());
            let reopened = dispatch(&pool, "main", request(&dir, &Value::Null, "begin", json!({}))).await.unwrap();
            assert_eq!(reopened["generation"], 2);
        }
        assert_eq!(fs::read_to_string(&out).unwrap(),if edited{"r1:s2\nexternal\n"}else{"r1:s2\n"});
        pool.close().await;
    }
}

// 验证增量迁移不改原有会话、消息和墓碑。损坏的版本摘要不能被启动时覆盖。
#[tokio::test]
async fn upgrade_legacy_twice(){
    let pool=sqlx::sqlite::SqlitePoolOptions::new().max_connections(1).connect("sqlite::memory:").await.unwrap();
    conversation_store::setup_schema(&pool).await.unwrap();
    sqlx::raw_sql("INSERT INTO conversation_sessions VALUES('old','{}',0,1);
    INSERT INTO conversation_deleted_sessions VALUES('deleted',1);
    INSERT INTO conversation_transcript_events(session_id,sequence,segment_no,payload,checksum,byte_len,created_at) VALUES('old',0,0,'old message','old checksum',11,1);").execute(&pool).await.unwrap();
    for _ in 0..2 {
        migrate(&pool).await.unwrap();
        let count:i64=sqlx::query_scalar("SELECT count(*) FROM conversation_sessions s JOIN conversation_transcript_events t USING(session_id) JOIN conversation_deleted_sessions d ON d.session_id='deleted' JOIN agent_schema_migrations m ON m.version=1 WHERE s.session_id='old' AND t.payload='old message' AND t.checksum='old checksum'").fetch_one(&pool).await.unwrap();
        assert_eq!(count,1);
    }
    sqlx::query("UPDATE agent_schema_migrations SET digest='bad'").execute(&pool).await.unwrap();
    assert_eq!(migrate(&pool).await.unwrap_err(),"SCHEMA_MISMATCH");
    assert_eq!(sqlx::query_scalar::<_,String>("SELECT payload FROM conversation_transcript_events").fetch_one(&pool).await.unwrap(),"old message");
}

// 兼容已有 v1 库升级到 v2：保留原有排期记录，并激活 agent_progress 真实落库与汇报。
#[tokio::test]
async fn upgrade_v1_to_v2_preserves_schedule_and_enables_progress() {
    crate::local_crypto::ensure_test_key();
    let dir = env::temp_dir().join(format!("agent-v1-{}", Uuid::new_v4()));
    fs::create_dir_all(&dir).unwrap();
    let canon_dir = fs::canonicalize(&dir).unwrap();
    let db_path = dir.join("conversations.sqlite3");
    let opts = sqlx::sqlite::SqliteConnectOptions::new()
        .filename(&db_path)
        .create_if_missing(true)
        .journal_mode(sqlx::sqlite::SqliteJournalMode::Wal)
        .foreign_keys(true);
    let pool = sqlx::sqlite::SqlitePoolOptions::new().max_connections(1).connect_with(opts).await.unwrap();
    conversation_store::setup_schema(&pool).await.unwrap();
    sqlx::query("CREATE TABLE IF NOT EXISTS agent_schema_migrations(version INTEGER PRIMARY KEY,applied_ms INTEGER NOT NULL,digest TEXT NOT NULL)").execute(&pool).await.unwrap();
    sqlx::raw_sql(V1).execute(&pool).await.unwrap();
    sqlx::query("INSERT INTO agent_schema_migrations VALUES(1,?,?)").bind(1_i64).bind(hash(V1)).execute(&pool).await.unwrap();
    sqlx::query("INSERT INTO conversation_sessions VALUES('s',?,0,1)")
        .bind(crate::local_crypto::seal(&json!({"id":"s","project":dir}).to_string(), "sessions").unwrap())
        .execute(&pool).await.unwrap();
    let sealed_job = crate::local_crypto::seal(&json!({"job":"existing v1 job","root":dir,"sessionId":"s"}).to_string(), "agent_schedules").unwrap();
    sqlx::query("INSERT INTO agent_schedules(schedule_id,session_id,root_key,job_ref,generation,enabled,state,next_wake_ms) VALUES('ol8','s',?,?,1,1,'asleep',60000)")
        .bind(hash(canon_dir.to_str().unwrap()))
        .bind(sealed_job)
        .execute(&pool).await.unwrap();
    pool.close().await;

    // 重新打开连接池，触发 v1 -> v2 自动升级
    let upgraded = conversation_store::open_pool_in_dir(&dir).await.unwrap();
    let max_ver: i64 = sqlx::query_scalar("SELECT MAX(version) FROM agent_schema_migrations").fetch_one(&upgraded).await.unwrap();
    assert_eq!(max_ver, 2);
    let st = schedule::status(&upgraded).await.unwrap();
    assert_eq!(st["state"], "asleep");
    assert_eq!(st["generation"], 1);

    // 绑定现有排期写进展并验证 ol8_report 非零
    let saved = schedule::record_progress(
        &upgraded,
        schedule::ProgressInput {
            claimed: "v1 升级后写入真实进展",
            evidence: Some("cargo test passed"),
            session_id: None,
            root: None,
            kind_override: None,
            reason_override: None,
            context_summary: Some("upgraded from v1"),
            duration_ms: 15,
        },
        now_millis(),
    ).await.unwrap();
    assert_eq!(saved["accepted"], true);
    let rep = schedule::report(&upgraded, Some(24), now_millis()).await.unwrap();
    assert_eq!(rep["events"], 1);
    assert_eq!(rep["progressed"], 1);
    assert_eq!(rep["job"], "existing v1 job");

    // 删除会话后，迟到进展写入必须被拒绝且级联清理
    conversation_store::delete_session(&upgraded, "s").await.unwrap();
    assert_eq!(
        schedule::record_progress(
            &upgraded,
            schedule::ProgressInput {
                claimed: "deleted session write",
                evidence: Some("ev"),
                session_id: Some("s"),
                root: dir.to_str(),
                kind_override: None,
                reason_override: None,
                context_summary: None,
                duration_ms: 0,
            },
            now_millis(),
        ).await.unwrap_err(),
        "SESSION_DELETED"
    );
    assert_eq!(sqlx::query_scalar::<_, i64>("SELECT COUNT(*) FROM agent_progress").fetch_one(&upgraded).await.unwrap(), 0);
    upgraded.close().await;
}

// 后台排期收口：有可核验证据重置退避，无证据保留退避。
#[tokio::test]
async fn complete_with_progress_resets_streak_only_with_evidence() {
    let (dir, pool) = fixture().await;
    let mut now = 10_000;
    schedule::enable(&pool, "s", dir.to_str().unwrap(), "check build", now).await.unwrap();
    now += 60_000;

    // 第一轮无证据：streak -> 1，退避 120s
    let t1 = schedule::tick(&pool, "main", false, now).await.unwrap()["ticket"].as_str().unwrap().to_string();
    let _ = schedule::take_context(&pool, "main", &t1, now).await.unwrap();
    let r1 = schedule::complete_with_progress(
        &pool, "main", &t1, true, "巡检完成但无工具输出", None, "no_evidence", Some("EVIDENCE_REQUIRED"), Some("ctx1"), 25, now
    ).await.unwrap();
    assert_eq!(r1["progress"]["accepted"], false);
    assert_eq!(r1["schedule"]["no_progress_streak"], 1);
    assert_eq!(r1["schedule"]["wake_at"], (now + 120_000) / 1000);

    // 第二轮带可核验证据：streak 归零，恢复 60s 周期
    now += 120_000;
    let t2 = schedule::tick(&pool, "main", false, now).await.unwrap()["ticket"].as_str().unwrap().to_string();
    let _ = schedule::take_context(&pool, "main", &t2, now).await.unwrap();
    let r2 = schedule::complete_with_progress(
        &pool, "main", &t2, true, "修复并通过单测", Some("cargo test 10/10 passed"), "progress", None, Some("ctx2"), 88, now
    ).await.unwrap();
    assert_eq!(r2["progress"]["accepted"], true);
    assert_eq!(r2["schedule"]["no_progress_streak"], 0);
    assert_eq!(r2["schedule"]["wake_at"], (now + 60_000) / 1000);
    pool.close().await;
}
