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

    // 重新打开连接池，触发 v1 -> v2 -> v3 自动升级
    let upgraded = conversation_store::open_pool_in_dir(&dir).await.unwrap();
    let max_ver: i64 = sqlx::query_scalar("SELECT MAX(version) FROM agent_schema_migrations").fetch_one(&upgraded).await.unwrap();
    assert_eq!(max_ver, 3);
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

// 验证空库、v1 旧库、v2 旧库平滑升级到 v3 与重复迁移幂等性，且外键与既有数据完整无损。
#[tokio::test]
async fn migrate_v1_v2_to_v3_and_idempotency() {
    crate::local_crypto::ensure_test_key();

    // 1. 空库重复 migrate 幂等
    let empty_pool = sqlx::sqlite::SqlitePoolOptions::new()
        .max_connections(1)
        .connect("sqlite::memory:")
        .await
        .unwrap();
    conversation_store::setup_schema(&empty_pool).await.unwrap();
    for _ in 0..3 {
        migrate(&empty_pool).await.unwrap();
    }
    let ver_count: (i64, i64) = sqlx::query_as("SELECT COUNT(*), MAX(version) FROM agent_schema_migrations")
        .fetch_one(&empty_pool)
        .await
        .unwrap();
    assert_eq!(ver_count, (3, 3));
    assert!(sqlx::query("PRAGMA foreign_key_check").fetch_optional(&empty_pool).await.unwrap().is_none());
    empty_pool.close().await;

    // 2. v1 旧库含 agent_runs（无 goal_rev）与会话转录，升级到 v3
    let v1_pool = sqlx::sqlite::SqlitePoolOptions::new()
        .max_connections(1)
        .connect("sqlite::memory:")
        .await
        .unwrap();
    conversation_store::setup_schema(&v1_pool).await.unwrap();
    sqlx::query("CREATE TABLE IF NOT EXISTS agent_schema_migrations(version INTEGER PRIMARY KEY,applied_ms INTEGER NOT NULL,digest TEXT NOT NULL)")
        .execute(&v1_pool)
        .await
        .unwrap();
    sqlx::raw_sql(V1).execute(&v1_pool).await.unwrap();
    sqlx::query("INSERT INTO agent_schema_migrations VALUES(1,1,?)")
        .bind(hash(V1))
        .execute(&v1_pool)
        .await
        .unwrap();
    sqlx::query("INSERT INTO conversation_sessions VALUES('s-v1','{}',0,1)")
        .execute(&v1_pool)
        .await
        .unwrap();
    sqlx::query("INSERT INTO agent_runs(run_id,session_id,root_key,owner,window_key,origin,state,generation,last_seq,updated_ms) VALUES('r-v1','s-v1','k','o','w','interactive','terminal',1,1,100)")
        .execute(&v1_pool)
        .await
        .unwrap();
    sqlx::query("INSERT INTO agent_events VALUES('r-v1',1,'begin','d','begin',100,'{}')")
        .execute(&v1_pool)
        .await
        .unwrap();
    for _ in 0..2 {
        migrate(&v1_pool).await.unwrap();
    }
    let (max_v1_up, goal_rev): (i64, i64) = sqlx::query_as(
        "SELECT (SELECT MAX(version) FROM agent_schema_migrations), goal_rev FROM agent_runs WHERE run_id='r-v1'",
    )
    .fetch_one(&v1_pool)
    .await
    .unwrap();
    assert_eq!((max_v1_up, goal_rev), (3, 1));
    assert!(sqlx::query("PRAGMA foreign_key_check").fetch_optional(&v1_pool).await.unwrap().is_none());
    v1_pool.close().await;

    // 3. v2 旧库含 agent_progress 与 agent_runs，升级到 v3
    let v2_pool = sqlx::sqlite::SqlitePoolOptions::new()
        .max_connections(1)
        .connect("sqlite::memory:")
        .await
        .unwrap();
    conversation_store::setup_schema(&v2_pool).await.unwrap();
    sqlx::query("CREATE TABLE IF NOT EXISTS agent_schema_migrations(version INTEGER PRIMARY KEY,applied_ms INTEGER NOT NULL,digest TEXT NOT NULL)")
        .execute(&v2_pool)
        .await
        .unwrap();
    sqlx::raw_sql(V1).execute(&v2_pool).await.unwrap();
    sqlx::query("INSERT INTO agent_schema_migrations VALUES(1,1,?)")
        .bind(hash(V1))
        .execute(&v2_pool)
        .await
        .unwrap();
    sqlx::raw_sql(V2).execute(&v2_pool).await.unwrap();
    sqlx::query("INSERT INTO agent_schema_migrations VALUES(2,2,?)")
        .bind(hash(V2))
        .execute(&v2_pool)
        .await
        .unwrap();
    sqlx::query("INSERT INTO conversation_sessions VALUES('s-v2','{}',0,1)")
        .execute(&v2_pool)
        .await
        .unwrap();
    sqlx::query("INSERT INTO agent_runs(run_id,session_id,root_key,owner,window_key,origin,state,generation,last_seq,updated_ms) VALUES('r-v2','s-v2','k','o','w','interactive','terminal',1,1,200)")
        .execute(&v2_pool)
        .await
        .unwrap();
    sqlx::query("INSERT INTO agent_progress(progress_id,session_id,root_key,generation,kind,accepted,claimed,created_ms) VALUES('p-v2','s-v2','k',1,'progress',1,'done',200)")
        .execute(&v2_pool)
        .await
        .unwrap();
    for _ in 0..2 {
        migrate(&v2_pool).await.unwrap();
    }
    let (max_v2_up, prog_count, goal_rev_v2): (i64, i64, i64) = sqlx::query_as(
        "SELECT (SELECT MAX(version) FROM agent_schema_migrations), (SELECT COUNT(*) FROM agent_progress WHERE progress_id='p-v2'), goal_rev FROM agent_runs WHERE run_id='r-v2'",
    )
    .fetch_one(&v2_pool)
    .await
    .unwrap();
    assert_eq!((max_v2_up, prog_count, goal_rev_v2), (3, 1, 1));
    assert!(sqlx::query("PRAGMA foreign_key_check").fetch_optional(&v2_pool).await.unwrap().is_none());
    v2_pool.close().await;
}

// sync_ledger 持久化多版本 checks 与幂等 evidence（不推高 last_seq），重开 SQLite 后 recover 精确还原完整 ledger。
#[tokio::test]
async fn sync_ledger_persists_checks_evidence_and_recovers_after_reopen() {
    let (dir, mut pool) = fixture().await;
    let mut h = dispatch(&pool, "main", request(&dir, &Value::Null, "begin", json!({}))).await.unwrap();
    assert_eq!(h["goalRev"], 1);
    assert_eq!(h["seq"], 1);

    let long_note = "x".repeat(400);
    let sync1 = dispatch(
        &pool,
        "main",
        request(
            &dir,
            &h,
            "sync_ledger",
            json!({
                "taskId": "root",
                "goalRev": 1,
                "baselineRev": 0,
                "workState": "open",
                "verdict": "pending",
                "reason": "CHECK_MISSING",
                "checks": [
                    {
                        "checkId": "unit-tests",
                        "goalRev": 1,
                        "kind": "test",
                        "subjectKey": "cargo:test",
                        "required": true,
                        "expected": {"minPassed": 1}
                    }
                ],
                "evidence": [
                    {
                        "evidenceId": "ev-1",
                        "checkId": "unit-tests",
                        "goalRev": 1,
                        "stepId": "s1",
                        "changeRev": 0,
                        "snapshotKey": "snap-0",
                        "verdict": "fail",
                        "facts": {
                            "failed": 1,
                            "token": "sk-secret",
                            "stdout": "raw /Users/alice/private",
                            "note": long_note
                        },
                        "capturedMs": 1001
                    }
                ]
            }),
        ),
    )
    .await
    .unwrap();
    assert_eq!(sync1["pending"], false);
    assert_eq!(sync1["seq"], 1);
    assert_eq!(sync1["goalRev"], 1);

    // sync_ledger 不推进 last_seq，后续 intent/receipt 仍沿用 seq=1 -> 2 -> 3。
    let intent_res = dispatch(&pool, "main", request(&dir, &h, "intent", json!({"stepId":"s1","effect":"write"}))).await.unwrap();
    assert_eq!(intent_res["seq"], 2);
    h["seq"] = intent_res["seq"].clone();
    let receipt_res = dispatch(
        &pool,
        "main",
        request(&dir, &h, "receipt", json!({"stepId":"s1","attempted":true,"mutated":true,"ok":true,"verification":"unverified"})),
    )
    .await
    .unwrap();
    assert_eq!(receipt_res["seq"], 3);
    assert_eq!(receipt_res["changeRev"], 1);
    h["seq"] = receipt_res["seq"].clone();

    // 错误 expectedSeq 拒绝；超大 expected_json 拒绝；缺失 check 引用的 evidence 拒绝。
    let mut bad_seq = request(&dir, &h, "sync_ledger", json!({"goalRev": 2}));
    bad_seq["expectedSeq"] = json!(1);
    assert_eq!(dispatch(&pool, "main", bad_seq).await.unwrap_err(), "STALE_SEQUENCE");
    assert_eq!(
        dispatch(
            &pool,
            "main",
            request(&dir, &h, "sync_ledger", json!({
                "goalRev": 2,
                "checks": [{"checkId":"big","kind":"test","expected":{"blob":"z".repeat(9000)}}]
            }))
        ).await.unwrap_err(),
        "PROTOCOL_MISMATCH"
    );
    assert_eq!(
        dispatch(
            &pool,
            "main",
            request(&dir, &h, "sync_ledger", json!({
                "goalRev": 2,
                "evidence": [{"evidenceId":"ev-orphan","checkId":"nonexistent","goalRev":2,"verdict":"pass"}]
            }))
        ).await.unwrap_err(),
        "PROTOCOL_MISMATCH"
    );

    // 第二轮同步：升级 goalRev=2、保留旧版本 check(goalRev=1) 并更新、追加 ev-2，且重复 ev-1 不覆盖/不报错。
    let sync2 = dispatch(
        &pool,
        "main",
        request(
            &dir,
            &h,
            "sync_ledger",
            json!({
                "goalRev": 2,
                "baselineRev": 0,
                "workState": "verifying",
                "verdict": "pass",
                "reason": "raw prose /Users/secret/path",
                "checks": [
                    {"checkId": "unit-tests", "goalRev": 1, "kind": "test", "subjectKey": "cargo:test", "required": true, "expected": {"minPassed": 2}},
                    {"checkId": "unit-tests", "goalRev": 2, "kind": "test", "subjectKey": "cargo:test", "required": true, "expected": {"minPassed": 3}},
                    {"checkId": "build", "goalRev": 2, "kind": "build", "subjectKey": "cargo:check", "required": true, "expected": {}}
                ],
                "evidence": [
                    {"evidenceId": "ev-1", "checkId": "unit-tests", "goalRev": 1, "verdict": "pass", "facts": {"tampered": true}, "capturedMs": 9999},
                    {"evidenceId": "ev-2", "checkId": "build", "goalRev": 2, "stepId": "s1", "changeRev": 1, "snapshotKey": "snap-1", "verdict": "pass", "facts": {"ok": true}, "capturedMs": 2002}
                ]
            }),
        ),
    )
    .await
    .unwrap();
    assert_eq!(sync2["goalRev"], 2);
    assert_eq!(sync2["seq"], 3);

    // goalRev 单调不降：迟到传入 goalRev=1 不能把已升到 2 的 goal_rev 降回去。
    let stale_goal = dispatch(
        &pool,
        "main",
        request(&dir, &h, "sync_ledger", json!({"goalRev": 1, "workState": "verifying", "verdict": "pass"})),
    )
    .await
    .unwrap();
    assert_eq!(stale_goal["goalRev"], 2);
    assert_eq!(stale_goal["ledger"]["goalRev"], 2);

    // 关闭并重开 SQLite 后 recover 精确还原 ledger（含脱敏后的 facts 与多版本 checks）。
    pool.close().await;
    pool = conversation_store::open_pool_in_dir(&dir).await.unwrap();
    let rec = dispatch(&pool, "main", request(&dir, &Value::Null, "recover", json!({}))).await.unwrap();
    assert_eq!(rec["goalRev"], 2);
    assert_eq!(rec["seq"], 3);
    assert_eq!(rec["changeRev"], 1);
    let ledger = &rec["ledger"];
    assert_eq!(ledger["taskId"], "root");
    assert_eq!(ledger["goalRev"], 2);
    assert_eq!(ledger["workState"], "verifying");
    assert_eq!(ledger["verdict"], "pass");
    assert_eq!(ledger["reason"], Value::Null);
    assert_eq!(ledger["checks"].as_array().unwrap().len(), 3);
    assert_eq!(ledger["evidence"].as_array().unwrap().len(), 2);
    // ev-1 保持首次记录（未被重复提交覆盖，且敏感字段已脱敏、超长字符串已截断）。
    let ev1 = &ledger["evidence"][0];
    assert_eq!(ev1["evidenceId"], "ev-1");
    assert_eq!(ev1["verdict"], "fail");
    assert_eq!(ev1["facts"]["token"], "[REDACTED]");
    assert_eq!(ev1["facts"]["stdout"], "[REDACTED]");
    assert!(ev1["facts"]["note"].as_str().unwrap().ends_with("..."));
    assert_eq!(ledger["evidence"][1]["evidenceId"], "ev-2");
    assert_eq!(ledger["evidence"][1]["stepId"], "s1");

    // finish 后 sync_ledger 返回 STALE_GENERATION；终态后 recover 仍可读取最近一次账本。
    dispatch(&pool, "main", request(&dir, &h, "finish", json!({"outcome": "incomplete", "reason": "ROUND_LIMIT"}))).await.unwrap();
    assert_eq!(
        dispatch(&pool, "main", request(&dir, &h, "sync_ledger", json!({"goalRev": 3}))).await.unwrap_err(),
        "STALE_GENERATION"
    );
    let rec_term = dispatch(&pool, "main", request(&dir, &Value::Null, "recover", json!({}))).await.unwrap();
    assert_eq!(rec_term["state"], "terminal");
    assert_eq!(rec_term["ledger"]["checks"].as_array().unwrap().len(), 3);
    pool.close().await;
}

// A12 中断核查引擎：写意图缺回执中断后，recover 标记 unknown/reconcile；
// needs_user 保持阻塞；verified_applied 收敛并仅递增 1 次 change_rev；not_applied 放弃且不递增。
#[tokio::test]
async fn crash_recover_and_reconcile_step_engine() {
    let (dir, mut pool) = fixture().await;
    let mut h = dispatch(&pool, "main", request(&dir, &Value::Null, "begin", json!({}))).await.unwrap();
    let intent = dispatch(&pool, "main", request(&dir, &h, "intent", json!({"stepId":"s-write","effect":"write"}))).await.unwrap();
    h["seq"] = intent["seq"].clone();

    // 同进程在途意图不能直接 reconcile_step（防止跳过工具执行）。
    assert_eq!(
        dispatch(&pool, "main", request(&dir, &h, "reconcile_step", json!({"stepId":"s-write","resolution":"not_applied"}))).await.unwrap_err(),
        "STALE_GENERATION"
    );

    // 模拟进程中断换新 owner 并重开库，recover 必须标记步骤 unknown 且运行切入 reconcile。
    sqlx::query("UPDATE agent_runs SET owner='dead-process-owner' WHERE run_id=?")
        .bind(h["runId"].as_str())
        .execute(&pool)
        .await
        .unwrap();
    pool.close().await;
    pool = conversation_store::open_pool_in_dir(&dir).await.unwrap();

    let rec = dispatch(&pool, "main", request(&dir, &Value::Null, "recover", json!({}))).await.unwrap();
    assert_eq!(rec["pending"], true);
    assert_eq!(rec["state"], "reconcile");
    assert_eq!(rec["reason"], "RESULT_UNKNOWN");
    assert_eq!(rec["canAbandon"], true);
    assert_eq!(rec["pendingSteps"].as_array().unwrap().len(), 1);
    assert_eq!(rec["pendingSteps"][0]["state"], "unknown");
    assert_eq!(dispatch(&pool, "main", request(&dir, &Value::Null, "begin", json!({}))).await.unwrap_err(), "RESULT_UNKNOWN");

    // 1. needs_user：保持 unknown 与 reconcile，不放行新 run。
    let needs = dispatch(
        &pool,
        "main",
        request(&dir, &rec, "reconcile_step", json!({"stepId":"s-write","resolution":"needs_user","reason":"USER_CONFIRM_NEEDED"})),
    )
    .await
    .unwrap();
    assert_eq!(needs["pending"], true);
    assert_eq!(needs["state"], "reconcile");
    assert_eq!(needs["changeRev"], 0);
    assert_eq!(needs["pendingSteps"][0]["state"], "unknown");
    assert_eq!(dispatch(&pool, "main", request(&dir, &Value::Null, "begin", json!({}))).await.unwrap_err(), "RESULT_UNKNOWN");

    // 重复 needs_user 返回 duplicate: true，不报错也不加 seq。
    let needs_dup = dispatch(
        &pool,
        "main",
        request(&dir, &rec, "reconcile_step", json!({"stepId":"s-write","resolution":"needs_user","reason":"USER_CONFIRM_NEEDED"})),
    )
    .await
    .unwrap();
    assert_eq!(needs_dup["duplicate"], true);
    assert_eq!(needs_dup["seq"], needs["seq"]);

    // 2. verified_applied(mutated=true)：收敛步骤为 received，退出 reconcile，change_rev 仅加 1。
    let applied_req = request(
        &dir,
        &needs,
        "reconcile_step",
        json!({"stepId":"s-write","resolution":"verified_applied","mutated":true,"reason":"HASH_MATCHED"}),
    );
    let applied = dispatch(&pool, "main", applied_req.clone()).await.unwrap();
    assert_eq!(applied["pending"], false);
    assert_eq!(applied["state"], "running");
    assert_eq!(applied["changeRev"], 1);
    assert_eq!(applied["pendingSteps"].as_array().unwrap().len(), 0);

    // 幂等重放 verified_applied：返回 duplicate: true，change_rev 仍为 1。
    let applied_dup = dispatch(&pool, "main", applied_req.clone()).await.unwrap();
    assert_eq!(applied_dup["duplicate"], true);
    assert_eq!(applied_dup["changeRev"], 1);
    assert_eq!(applied_dup["seq"], applied["seq"]);

    // 同 resolution 不同参数返回 EVENT_CONFLICT；已收敛步骤再提交 not_applied 返回 EVENT_CONFLICT。
    let mut conflict = applied_req;
    conflict["data"]["mutated"] = json!(false);
    assert_eq!(dispatch(&pool, "main", conflict).await.unwrap_err(), "EVENT_CONFLICT");
    assert_eq!(
        dispatch(&pool, "main", request(&dir, &applied, "reconcile_step", json!({"stepId":"s-write","resolution":"not_applied"}))).await.unwrap_err(),
        "EVENT_CONFLICT"
    );

    // 3. 新一代 run：not_applied 不递增 change_rev 且允许后续 finish。
    let mut h2 = dispatch(&pool, "main", request(&dir, &Value::Null, "begin", json!({}))).await.unwrap();
    assert_eq!(h2["generation"], 2);
    let i2 = dispatch(&pool, "main", request(&dir, &h2, "intent", json!({"stepId":"s-na","effect":"write"}))).await.unwrap();
    h2["seq"] = i2["seq"].clone();
    let r_unk = dispatch(
        &pool,
        "main",
        request(&dir, &h2, "receipt", json!({"stepId":"s-na","attempted":true,"mutated":null,"ok":false,"verification":"unverified","reason":"RESULT_UNKNOWN"})),
    )
    .await
    .unwrap();
    assert_eq!(r_unk["state"], "reconcile");
    h2["seq"] = r_unk["seq"].clone();
    let na_req = request(&dir, &h2, "reconcile_step", json!({"stepId":"s-na","resolution":"not_applied"}));
    let na = dispatch(&pool, "main", na_req.clone()).await.unwrap();
    assert_eq!(na["pending"], false);
    assert_eq!(na["state"], "running");
    assert_eq!(na["changeRev"], 0);
    let na_dup = dispatch(&pool, "main", na_req).await.unwrap();
    assert_eq!(na_dup["duplicate"], true);
    assert_eq!(na_dup["changeRev"], 0);

    h2["seq"] = na["seq"].clone();
    let fin = dispatch(&pool, "main", request(&dir, &h2, "finish", json!({"outcome":"success"}))).await.unwrap();
    assert_eq!(fin["state"], "terminal");
    pool.close().await;
}

// 墓碑安全：删除会话级联清除 v3 账本三表，迟到的 sync_ledger / reconcile_step / recover 均被拒绝且不复活。
#[tokio::test]
async fn delete_session_cascades_ledger_and_rejects_late_sync_or_reconcile() {
    let (dir, pool) = fixture().await;
    let mut h = dispatch(&pool, "main", request(&dir, &Value::Null, "begin", json!({}))).await.unwrap();
    let i = dispatch(&pool, "main", request(&dir, &h, "intent", json!({"stepId":"s-del","effect":"write"}))).await.unwrap();
    h["seq"] = i["seq"].clone();
    let r = dispatch(
        &pool,
        "main",
        request(&dir, &h, "receipt", json!({"stepId":"s-del","attempted":true,"mutated":null,"ok":false,"verification":"unverified","reason":"RESULT_UNKNOWN"})),
    )
    .await
    .unwrap();
    h["seq"] = r["seq"].clone();
    dispatch(
        &pool,
        "main",
        request(&dir, &h, "sync_ledger", json!({
            "goalRev": 1,
            "workState": "reconcile",
            "verdict": "unknown",
            "checks": [{"checkId":"c-del","goalRev":1,"kind":"test","subjectKey":"cargo:test","required":true}],
            "evidence": [{"evidenceId":"e-del","checkId":"c-del","goalRev":1,"verdict":"unknown"}]
        })),
    )
    .await
    .unwrap();

    conversation_store::delete_session(&pool, "s").await.unwrap();
    for (table, sql) in [
        ("agent_runs", "SELECT COUNT(*) FROM agent_runs"),
        ("agent_steps", "SELECT COUNT(*) FROM agent_steps"),
        ("agent_events", "SELECT COUNT(*) FROM agent_events"),
        ("agent_tasks", "SELECT COUNT(*) FROM agent_tasks"),
        ("agent_checks", "SELECT COUNT(*) FROM agent_checks"),
        ("agent_evidence", "SELECT COUNT(*) FROM agent_evidence"),
    ] {
        let count: i64 = sqlx::query_scalar(sql)
            .fetch_one(&pool)
            .await
            .unwrap();
        assert_eq!(count, 0, "table {table} must be empty after delete_session");
    }

    assert_eq!(
        dispatch(&pool, "main", request(&dir, &h, "sync_ledger", json!({"goalRev": 2}))).await.unwrap_err(),
        "SESSION_DELETED"
    );
    assert_eq!(
        dispatch(&pool, "main", request(&dir, &h, "reconcile_step", json!({"stepId":"s-del","resolution":"verified_applied","mutated":true}))).await.unwrap_err(),
        "SESSION_DELETED"
    );
    assert_eq!(
        dispatch(&pool, "main", request(&dir, &Value::Null, "recover", json!({}))).await.unwrap_err(),
        "SESSION_DELETED"
    );
    assert_eq!(sqlx::query_scalar::<_, i64>("SELECT COUNT(*) FROM agent_runs").fetch_one(&pool).await.unwrap(), 0);
    assert_eq!(sqlx::query_scalar::<_, i64>("SELECT COUNT(*) FROM agent_tasks").fetch_one(&pool).await.unwrap(), 0);
    pool.close().await;
}

// 跨层契约对齐：验证前端枚举（pending/in_progress/completed、verified/not_required/failed/unverified）、
// 超 256 字节 checkId/evidenceId、以及 reconcile_step 的 expectedSeq 顺序校验与递增行为。
#[tokio::test]
async fn frontend_contract_enums_long_ids_and_reconcile_expected_seq() {
    let (dir, pool) = fixture().await;
    let mut h = dispatch(&pool, "main", request(&dir, &Value::Null, "begin", json!({}))).await.unwrap();
    let long_check_id = format!("[\"/Users/dev/{}/project\",\"node --test sum.test.mjs\"]", "sub/".repeat(65));
    let long_evidence_id = format!("ev:1:g1:r0:{long_check_id}");
    assert!(long_check_id.len() > 256);
    assert!(long_evidence_id.len() > 256);

    for (idx, (work_state, verdict, reason, ev_verdict, expected_ws, expected_v, expected_ev)) in [
        ("pending", "not_required", Value::Null, "verified", "open", "pass", "pass"),
        ("in_progress", "unverified", json!("CHECK_MISSING"), "unverified", "verifying", "unknown", "unknown"),
        ("in_progress", "unverified", json!("CHECK_UNAVAILABLE"), "unverified", "verifying", "unavailable", "unknown"),
        ("in_progress", "failed", json!("TEST_FAILED"), "failed", "verifying", "fail", "fail"),
        ("completed", "verified", Value::Null, "verified", "done", "pass", "pass"),
    ].into_iter().enumerate() {
        let ev_id = format!("{long_evidence_id}:{work_state}:{verdict}");
        let synced = dispatch(
            &pool,
            "main",
            request(
                &dir,
                &h,
                "sync_ledger",
                json!({
                    "taskId": "root",
                    "goalRev": 1,
                    "baselineRev": 0,
                    "workState": work_state,
                    "verdict": verdict,
                    "reason": reason,
                    "checks": [{
                        "checkId": long_check_id,
                        "goalRev": 1,
                        "kind": "test",
                        "subjectKey": long_check_id,
                        "required": true,
                        "expected": {"command": "node --test sum.test.mjs"}
                    }],
                    "evidence": [{
                        "evidenceId": ev_id,
                        "checkId": long_check_id,
                        "goalRev": 1,
                        "stepId": "1",
                        "changeRev": 0,
                        "snapshotKey": "rev:0:goal:0",
                        "verdict": ev_verdict,
                        "facts": {"reason": reason},
                        "capturedMs": 1234 + idx as i64
                    }]
                }),
            ),
        )
        .await
        .unwrap();
        assert_eq!(synced["ledger"]["workState"], expected_ws);
        assert_eq!(synced["ledger"]["verdict"], expected_v);
        assert_eq!(synced["ledger"]["evidence"].as_array().unwrap().last().unwrap()["verdict"], expected_ev);
    }

    // 未知 step 进入 reconcile 后，reconcile_step 校验 expectedSeq 并推进 seq。
    let i = dispatch(&pool, "main", request(&dir, &h, "intent", json!({"stepId":"1","effect":"write"}))).await.unwrap();
    h["seq"] = i["seq"].clone();
    let r = dispatch(
        &pool,
        "main",
        request(&dir, &h, "receipt", json!({"stepId":"1","attempted":true,"mutated":null,"ok":false,"verification":"unverified","reason":"RESULT_UNKNOWN"})),
    )
    .await
    .unwrap();
    assert_eq!(r["pending"], true);
    h["seq"] = r["seq"].clone();

    let mut bad_seq = request(&dir, &h, "reconcile_step", json!({"stepId":"1","resolution":"needs_user"}));
    bad_seq["expectedSeq"] = json!(1);
    assert_eq!(dispatch(&pool, "main", bad_seq).await.unwrap_err(), "STALE_SEQUENCE");

    let needs = dispatch(&pool, "main", request(&dir, &h, "reconcile_step", json!({"stepId":"1","resolution":"needs_user"}))).await.unwrap();
    assert_eq!(needs["seq"], r["seq"].as_i64().unwrap() + 1);
    assert_eq!(needs["pending"], true);

    let applied = dispatch(&pool, "main", request(&dir, &needs, "reconcile_step", json!({"stepId":"1","resolution":"verified_applied","mutated":true}))).await.unwrap();
    assert_eq!(applied["seq"], needs["seq"].as_i64().unwrap() + 1);
    assert_eq!(applied["pending"], false);
    assert_eq!(applied["changeRev"], 1);
    pool.close().await;
}

// 外部写入（如 /var/folders scratch）必须如实记 mutated，但不能推进工作区 change_rev；
// 只有 workspaceMutated=true 才递增修订，旧客户端省略该字段时保持原行为。
#[tokio::test]
async fn receipt_splits_actual_write_from_workspace_change() {
    let (dir, pool) = fixture().await;
    let mut h = dispatch(&pool, "main", request(&dir, &Value::Null, "begin", json!({}))).await.unwrap();
    let i1 = dispatch(&pool, "main", request(&dir, &h, "intent", json!({"stepId":"s1","effect":"write"}))).await.unwrap();
    h["seq"] = i1["seq"].clone();
    let external = dispatch(
        &pool,
        "main",
        request(&dir, &h, "receipt", json!({
            "stepId":"s1","attempted":true,"mutated":true,"workspaceMutated":false,
            "ok":true,"verification":"not_required"
        })),
    )
    .await
    .unwrap();
    assert_eq!(external["changeRev"], 0, "external write must not advance change_rev");
    assert_eq!(external["seq"], 3);
    let details: String = sqlx::query_scalar("SELECT details_json FROM agent_events WHERE run_id=? AND seq=?")
        .bind(h["runId"].as_str())
        .bind(external["seq"].as_i64())
        .fetch_one(&pool)
        .await
        .unwrap();
    let event: Value = serde_json::from_str(&details).unwrap();
    assert_eq!(event["mutated"], json!(true));
    assert_eq!(event["workspaceMutated"], json!(false));

    h["seq"] = external["seq"].clone();
    let i2 = dispatch(&pool, "main", request(&dir, &h, "intent", json!({"stepId":"s2","effect":"write"}))).await.unwrap();
    h["seq"] = i2["seq"].clone();
    let workspace = dispatch(
        &pool,
        "main",
        request(&dir, &h, "receipt", json!({
            "stepId":"s2","attempted":true,"mutated":true,"workspaceMutated":true,
            "ok":true,"verification":"unverified"
        })),
    )
    .await
    .unwrap();
    assert_eq!(workspace["changeRev"], 1, "workspace write advances change_rev");

    h["seq"] = workspace["seq"].clone();
    let i3 = dispatch(&pool, "main", request(&dir, &h, "intent", json!({"stepId":"s3","effect":"write"}))).await.unwrap();
    h["seq"] = i3["seq"].clone();
    assert_eq!(
        dispatch(
            &pool,
            "main",
            request(&dir, &h, "receipt", json!({
                "stepId":"s3","attempted":true,"mutated":false,"workspaceMutated":true,
                "ok":true,"verification":"unverified"
            })),
        )
        .await
        .unwrap_err(),
        "PROTOCOL_MISMATCH"
    );
    pool.close().await;
}

// 首跑、换会话绕过、冷启动和显式核查必须使用同一个 SQLite 事务协议。
#[tokio::test]
async fn workflow_session_recovery_and_run_identity() {
    let (dir, pool) = fixture().await;
    let begin = |id: &str, run: &str| json!({"sessionId":id,"root":dir,"op":"begin","origin":"interactive","workflowRunId":run});
    let mut h = dispatch(&pool,"main",begin("fresh","wf_first")).await.unwrap();
    assert_eq!(h["runId"],"wf_first");
    let mut finish = request(&dir,&h,"finish",json!({"outcome":"success"}));
    finish["sessionId"]=json!("fresh");
    assert_eq!(dispatch(&pool,"main",finish).await.unwrap()["state"],"terminal");
    h=dispatch(&pool,"main",begin("fresh","wf_second")).await.unwrap();
    assert_eq!(h["generation"],2);
    assert_eq!(h["runId"],"wf_second");
    let other=dispatch(&pool,"main",begin("s","wf_other")).await.unwrap();
    let mut intent=request(&dir,&h,"intent",json!({"stepId":"write","effect":"command","stepNumber":2,"attempt":1}));
    intent["sessionId"]=json!("fresh");
    dispatch(&pool,"main",intent).await.unwrap();
    let conflict=request(&dir,&other,"intent",json!({"stepId":"again","effect":"command"}));
    assert_eq!(dispatch(&pool,"main",conflict).await.unwrap_err(),"PENDING_CONFLICT");
    assert!(conversation_store::delete_session(&pool,"fresh").await.is_err());
    let scan=json!({"op":"recover_workspace","root":dir});
    let live=dispatch(&pool,"main",scan.clone()).await.unwrap();
    assert_eq!(live["runs"][0]["steps"][0]["state"],"intent");
    sqlx::query("UPDATE agent_runs SET owner='previous-process' WHERE run_id='wf_second'").execute(&pool).await.unwrap();
    pool.close().await;
    let pool=conversation_store::open_pool_in_dir(&dir).await.unwrap();
    let found=dispatch(&pool,"main",scan.clone()).await.unwrap();
    let run=&found["runs"][0];
    assert_eq!(run["steps"][0]["state"],"unknown");
    assert_eq!(run["steps"][0]["stepNumber"],2);
    assert_eq!(run["steps"][0]["attempt"],1);
    assert_eq!(dispatch(&pool,"main",begin("third","wf_retry")).await.unwrap_err(),"PENDING_CONFLICT");
    let mut review=request(&dir,run,"reconcile_step",json!({"stepId":run["steps"][0]["stepId"],"resolution":"verified_applied","mutated":true}));
    review["sessionId"]=run["sessionId"].clone();
    review["confirmed"]=json!(true);
    review["closeAfterReview"]=json!(true);
    let mut stale=review.clone();
    stale["expectedSeq"]=json!(0);
    assert_eq!(dispatch(&pool,"main",stale).await.unwrap_err(),"STALE_SEQUENCE");
    assert_eq!(dispatch(&pool,"main",review).await.unwrap()["state"],"terminal");
    assert_eq!(dispatch(&pool,"main",scan).await.unwrap()["runs"],json!([]));
    dispatch(&pool,"main",begin("third","wf_retry")).await.unwrap();
    pool.close().await;
}

// 未决冲突按工作区隔离；预检后的并发 intent 碰撞在写锁内拦截；
// closeAfterReview=true 若缺少 confirmed=true 必须拒绝且不得解除阻断。
#[tokio::test]
async fn workflow_pending_conflict_workspace_isolation_and_review_guards() {
    let (dir_a, pool) = fixture().await;
    let dir_b = std::env::temp_dir().join(format!("ol-agent-runtime-b-{}", Uuid::new_v4()));
    std::fs::create_dir_all(&dir_b).unwrap();
    let dir_b = std::fs::canonicalize(&dir_b).unwrap();
    let begin_in = |root: &std::path::Path, id: &str, run: &str| {
        json!({"sessionId": id, "root": root, "op": "begin", "origin": "interactive", "workflowRunId": run})
    };

    // 预检通过后两个会话同时 begin，A 先写 intent，B 再写 intent 必须返回 PENDING_CONFLICT。
    let a = dispatch(&pool, "main", begin_in(&dir_a, "sess-a", "wf_a1")).await.unwrap();
    let b = dispatch(&pool, "main", begin_in(&dir_a, "sess-b", "wf_b1")).await.unwrap();
    let mut intent_a = request(&dir_a, &a, "intent", json!({"stepId": "write-a", "effect": "command", "stepNumber": 1, "attempt": 1}));
    intent_a["sessionId"] = json!("sess-a");
    dispatch(&pool, "main", intent_a).await.unwrap();

    let mut intent_b = request(&dir_a, &b, "intent", json!({"stepId": "write-b", "effect": "command", "stepNumber": 1, "attempt": 1}));
    intent_b["sessionId"] = json!("sess-b");
    assert_eq!(dispatch(&pool, "main", intent_b).await.unwrap_err(), "PENDING_CONFLICT");
    let b_steps: i64 = sqlx::query_scalar("SELECT COUNT(*) FROM agent_steps WHERE run_id='wf_b1'")
        .fetch_one(&pool)
        .await
        .unwrap();
    assert_eq!(b_steps, 0, "冲突的并发会话不得写入 agent_steps");

    // 新会话 C 在项目 A 调 begin 也返回 PENDING_CONFLICT，且无新增运行。
    assert_eq!(
        dispatch(&pool, "main", begin_in(&dir_a, "sess-c", "wf_c1")).await.unwrap_err(),
        "PENDING_CONFLICT"
    );
    let c_runs: i64 = sqlx::query_scalar("SELECT COUNT(*) FROM agent_runs WHERE run_id='wf_c1'")
        .fetch_one(&pool)
        .await
        .unwrap();
    assert_eq!(c_runs, 0, "冲突的新会话不得创建 agent_runs");

    // 同项目 recover_workspace 返回原 runId/sessionId/steps。
    let scan_a = dispatch(&pool, "main", json!({"op": "recover_workspace", "root": &dir_a})).await.unwrap();
    assert_eq!(scan_a["runs"].as_array().unwrap().len(), 1);
    assert_eq!(scan_a["runs"][0]["runId"], "wf_a1");
    assert_eq!(scan_a["runs"][0]["sessionId"], "sess-a");
    assert_eq!(scan_a["runs"][0]["steps"].as_array().unwrap().len(), 1);

    // 不同项目 B 不受项目 A 未决状态影响，recover_workspace 返回空，begin/intent/receipt/finish 均成功。
    let scan_b = dispatch(&pool, "main", json!({"op": "recover_workspace", "root": &dir_b})).await.unwrap();
    assert_eq!(scan_b["runs"], json!([]));
    let mut hb = dispatch(&pool, "main", begin_in(&dir_b, "sess-other-proj", "wf_proj_b")).await.unwrap();
    let mut ib = request(&dir_b, &hb, "intent", json!({"stepId": "b-step", "effect": "write"}));
    ib["sessionId"] = json!("sess-other-proj");
    let ib_reply = dispatch(&pool, "main", ib).await.unwrap();
    hb["seq"] = ib_reply["seq"].clone();
    let mut rb = request(&dir_b, &hb, "receipt", json!({
        "stepId": "b-step", "attempted": true, "mutated": true, "workspaceMutated": true,
        "ok": true, "verification": "verified"
    }));
    rb["sessionId"] = json!("sess-other-proj");
    let rb_reply = dispatch(&pool, "main", rb).await.unwrap();
    hb["seq"] = rb_reply["seq"].clone();
    let mut fb = request(&dir_b, &hb, "finish", json!({"outcome": "success"}));
    fb["sessionId"] = json!("sess-other-proj");
    assert_eq!(dispatch(&pool, "main", fb).await.unwrap()["state"], "terminal");

    // 模拟旧进程退出，触发冷启动 unknown 升级后验证核查二次确认守卫。
    sqlx::query("UPDATE agent_runs SET owner='dead-owner' WHERE run_id='wf_a1'")
        .execute(&pool)
        .await
        .unwrap();
    let cold_a = dispatch(&pool, "main", json!({"op": "recover_workspace", "root": &dir_a})).await.unwrap();
    let run_a = &cold_a["runs"][0];
    let step_id = run_a["steps"][0]["stepId"].clone();
    assert_eq!(run_a["steps"][0]["state"], "unknown");

    // needs_user 后继续阻断。
    let mut needs = request(&dir_a, run_a, "reconcile_step", json!({"stepId": step_id, "resolution": "needs_user"}));
    needs["sessionId"] = run_a["sessionId"].clone();
    let after_needs = dispatch(&pool, "main", needs).await.unwrap();
    assert_eq!(after_needs["pending"], true);
    assert_eq!(
        dispatch(&pool, "main", begin_in(&dir_a, "sess-c", "wf_c2")).await.unwrap_err(),
        "PENDING_CONFLICT"
    );

    // closeAfterReview=true 缺少 confirmed=true 或 confirmed=false 均返回 PROTOCOL_MISMATCH 且保持阻断。
    let mut missing_confirm = request(&dir_a, &after_needs, "reconcile_step", json!({"stepId": step_id, "resolution": "not_applied", "mutated": false}));
    missing_confirm["sessionId"] = run_a["sessionId"].clone();
    missing_confirm["closeAfterReview"] = json!(true);
    assert_eq!(dispatch(&pool, "main", missing_confirm).await.unwrap_err(), "PROTOCOL_MISMATCH");

    let mut false_confirm = request(&dir_a, &after_needs, "reconcile_step", json!({"stepId": step_id, "resolution": "not_applied", "mutated": false}));
    false_confirm["sessionId"] = run_a["sessionId"].clone();
    false_confirm["closeAfterReview"] = json!(true);
    false_confirm["confirmed"] = json!(false);
    assert_eq!(dispatch(&pool, "main", false_confirm).await.unwrap_err(), "PROTOCOL_MISMATCH");

    assert_eq!(
        dispatch(&pool, "main", json!({"op": "recover_workspace", "root": &dir_a})).await.unwrap()["runs"].as_array().unwrap().len(),
        1
    );
    assert_eq!(
        dispatch(&pool, "main", begin_in(&dir_a, "sess-c", "wf_c3")).await.unwrap_err(),
        "PENDING_CONFLICT"
    );

    // 二次确认通过后，未决清零且新运行恢复放行。
    let mut confirmed_review = request(&dir_a, &after_needs, "reconcile_step", json!({"stepId": step_id, "resolution": "not_applied", "mutated": false}));
    confirmed_review["sessionId"] = run_a["sessionId"].clone();
    confirmed_review["closeAfterReview"] = json!(true);
    confirmed_review["confirmed"] = json!(true);
    let closed = dispatch(&pool, "main", confirmed_review).await.unwrap();
    assert_eq!(closed["state"], "terminal");
    assert_eq!(closed["reason"], "USER_REVIEWED");
    assert_eq!(
        dispatch(&pool, "main", json!({"op": "recover_workspace", "root": &dir_a})).await.unwrap()["runs"],
        json!([])
    );
    dispatch(&pool, "main", begin_in(&dir_a, "sess-c", "wf_c4")).await.unwrap();

    pool.close().await;
    let _ = std::fs::remove_dir_all(&dir_b);
}
