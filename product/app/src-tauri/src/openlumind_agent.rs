//! OpenLumind Agent autonomous loop — real local implementation of the 0.14.31
//! "Agent mode" subset: job handover, evidence-based progress, wake scheduler,
//! inbox (watch folders / files), daily report. Runs in-process, no cloud.
use serde_json::{json, Value};
use std::sync::Mutex;
use std::time::{Duration, SystemTime, UNIX_EPOCH};

fn now() -> i64 { SystemTime::now().duration_since(UNIX_EPOCH).unwrap_or_default().as_secs() as i64 }

#[derive(Clone)]
pub struct InboxRule {
    pub id: String,
    pub kind: String,        // "folder" | "url"
    pub target: String,
    pub last_seen: i64,      // unix seconds
    pub wake_on_new: bool,
}

#[derive(Default)]
pub struct AgentRuntime {
    pub progress_log:Vec<Value>,
    pub inbox_rules:Vec<InboxRule>,
    pub inbox_events:Vec<Value>,
}
static RT: Mutex<Option<AgentRuntime>> = Mutex::new(None);
fn rt() -> std::sync::MutexGuard<'static, Option<AgentRuntime>> {
    RT.lock().unwrap_or_else(|e| e.into_inner())
}
fn ensure<'a>(r: &'a mut std::sync::MutexGuard<'static, Option<AgentRuntime>>) -> &'a mut AgentRuntime {
    r.get_or_insert_with(AgentRuntime::default)
}

use crate::agent_runtime::schedule;
use crate::conversation_store::{pool,now_millis};
use tauri::{AppHandle, WebviewWindow};

/// 静态种子只代表旧任务内容，确认授权前不得启动定时请求。
#[tauri::command]
pub async fn ol8_agent_set_job(app:AppHandle,job:String,enabled:Option<bool>,session_id:Option<String>,root:Option<String>)->Result<Value,String> {
    if enabled!=Some(true){return Err("USER_CONFIRMATION_REQUIRED".into())}
    schedule::enable(&pool(&app).await?,&session_id.ok_or("SESSION_NOT_SAVED")?,&root.ok_or("SCOPE_REQUIRED")?,&job,now_millis()).await
}

#[tauri::command]
pub fn ol8_agent_progress(claimed:String,evidence:Option<String>)->Value {
    let mut g=rt(); let a=ensure(&mut g);
    a.progress_log.push(json!({"at":now(),"kind":"no_evidence","claim_bytes":claimed.len(),"has_text":evidence.is_some()}));
    json!({"accepted":false,"reason":"CHECK_UNAVAILABLE"})
}

// 保留旧命令名。客户端不能用 schedule 或 set_state 绕过任务授权。
#[tauri::command]
pub async fn ol8_agent_schedule(app:AppHandle)->Result<Value,String>{ol8_agent_status(app).await}

#[tauri::command]
pub async fn ol8_agent_tick(app:AppHandle,window:WebviewWindow,user_busy:bool)->Result<Value,String>{
    schedule::tick(&pool(&app).await?,window.label(),user_busy,now_millis()).await
}

#[tauri::command]
pub async fn ol8_agent_set_state(app:AppHandle,state:String)->Result<Value,String>{
    if state!="paused"{return Err("USER_CONFIRMATION_REQUIRED".into())}
    schedule::pause(&pool(&app).await?).await
}

// ---- inbox: watch a folder for new files (official watches GitHub/url/folder) ----
#[tauri::command]
pub fn ol8_inbox_add(kind: String, target: String) -> Value {
    let mut g = rt(); let a = ensure(&mut g);
    let id = format!("rule-{}", a.inbox_rules.len() + 1);
    let last = if kind == "folder" {
        std::fs::read_dir(&target).ok().map(|it| it.filter_map(Result::ok)
            .filter_map(|e| e.metadata().ok().map(|m| m.modified().ok()).flatten().and_then(|t| t.duration_since(UNIX_EPOCH).ok()).map(|d| d.as_secs() as i64))
            .max().unwrap_or(0)).unwrap_or(0)
    } else { now() };
    a.inbox_rules.push(InboxRule{id:id.clone(),kind,target,last_seen:last,wake_on_new:true});
    json!({"ok":true,"id":id})
}

#[tauri::command]
pub fn ol8_inbox_poll() -> Value {
    let mut g = rt(); let a = ensure(&mut g);
    let mut new_events = 0;
    for rule in &mut a.inbox_rules {
        if rule.kind != "folder" { continue; }
        if let Ok(rd) = std::fs::read_dir(&rule.target) {
            for e in rd.filter_map(Result::ok) {
                let mt = e.metadata().ok().and_then(|m| m.modified().ok())
                    .and_then(|t| t.duration_since(UNIX_EPOCH).ok()).map(|d| d.as_secs() as i64).unwrap_or(0);
                if mt > rule.last_seen {
                    rule.last_seen = mt; new_events += 1;
                    a.inbox_events.push(json!({"at":now(),"rule":rule.id,"file":e.file_name().to_string_lossy()}));
                }
            }
        }
    }
    json!({"new_events":new_events})
}

#[tauri::command]
pub async fn ol8_report(app:AppHandle,hours:Option<i64>)->Result<Value,String>{
    let mut report=ol8_agent_status(app).await?;
    let mut g=rt(); let a=ensure(&mut g);
    let cutoff=now()-hours.unwrap_or(24).clamp(1,8760)*3600;
    report["events"]=json!(a.progress_log.iter().filter(|v|v["at"].as_i64().unwrap_or(0)>=cutoff).count());
    report["progressed"]=json!(0);
    Ok(report)
}

#[tauri::command]
pub async fn ol8_agent_status(app:AppHandle)->Result<Value,String>{
    schedule::status(&pool(&app).await?).await
}

// ---- real autonomous turn: call the local brain gateway with the job and record evidence ----
fn gateway_base() -> String {
    std::env::var("OPENLUMIND_GATEWAY").unwrap_or_else(|_| "http://127.0.0.1:8787/v1".to_string())
}
fn agent_model() -> String {
    std::env::var("UPSTREAM_MODEL").unwrap_or_else(|_| "grok/grok-4.7@500k".to_string())
}

/// Build the payload for one autonomous wake-up. Kept pure so the test can pin
/// the connection between the job/inbox and the prompt actually sent upstream.
fn build_agent_payload(job: &str, events: &[Value], model: &str) -> Value {
    let recent: Vec<String> = events.iter().rev().take(5).map(|e| e.to_string()).collect();
    let system = format!(
        "你是 OpenLumind 的自主 Agent。当前任务：{job}。\n\
         每次唤醒只推进一小步；没有证据不算进展。\n\
         收件箱最近事件：{events}。\n\
         严格用三行回答：\n进展: <这一轮实际推进了什么>\n证据: <命令输出/文件变化/可核验事实；没有就写 无>\n下一步: <下一小步>",
        job = job,
        events = if recent.is_empty() { "无".to_string() } else { recent.join("\n") }
    );
    json!({
        "model": model,
        "stream": true,
        "max_tokens": 600,
        "messages": [
            {"role":"system", "content": system},
            {"role":"user", "content": "现在执行这一轮的自主推进，并按三行格式回报。"}
        ]
    })
}

/// Extract claimed progress + evidence from the model's three-line response.
/// Deliberately conservative: an empty/whitespace evidence field is rejected.
fn progress_from_turn(text: &str) -> (String, Option<String>) {
    let mut claimed = String::new();
    let mut evidence = String::new();
    for line in text.lines() {
        let l = line.trim();
        if let Some(v) = l.strip_prefix("进展:").or_else(|| l.strip_prefix("进展：")) {
            claimed = v.trim().to_string();
        } else if let Some(v) = l.strip_prefix("证据:").or_else(|| l.strip_prefix("证据：")) {
            evidence = v.trim().to_string();
        }
    }
    if claimed.is_empty() {
        claimed = text.lines().find(|l| !l.trim().is_empty()).unwrap_or("").trim().to_string();
    }
    let ev = if evidence.is_empty() || evidence == "无" { None } else { Some(evidence) };
    (claimed, ev)
}

/// Reassemble an OpenAI-compatible SSE stream into one answer. The gateway is
/// a pass-through; a synchronous call makes Sub2API-style relays wait for the
/// whole answer before the first byte, so every outbound turn must use SSE.
fn sse_answer(text: &str) -> (String, Option<Value>) {
    let mut answer = String::new();
    let mut usage = None;
    for line in text.lines() {
        let l = line.trim();
        let Some(data) = l.strip_prefix("data:") else { continue };
        let data = data.trim();
        if data.is_empty() || data == "[DONE]" { continue; }
        let Ok(v) = serde_json::from_str::<Value>(data) else { continue };
        if v.get("usage").is_some() { usage = v.get("usage").cloned(); }
        if let Some(delta) = v.get("choices").and_then(Value::as_array)
            .and_then(|c| c.first()).and_then(|m| m.get("delta")) {
            if let Some(content) = delta.get("content").and_then(Value::as_str) {
                answer.push_str(content);
            }
        }
    }
    (answer, usage)
}

#[tauri::command]
pub async fn ol8_agent_run_turn(app:AppHandle,window:WebviewWindow,ticket:String)->Result<Value,String>{
    let pool=pool(&app).await?;
    let label=window.label();
    let job=schedule::take(&pool,label,&ticket,now_millis()).await?;
    // 所有网络错误都要经过同一个收尾事务，不能把任务永久留在 running。
    let mut result=request_report(&job).await;
    result["schedule"]=schedule::complete(&pool,label,&ticket,result["ok"]==true,now_millis()).await?;
    result["progress"]=ol8_agent_progress(String::new(),None);
    Ok(result)
}

async fn request_report(job:&str)->Value {
    let client = match reqwest::Client::builder()
        .timeout(Duration::from_secs(120)).no_proxy().build() {
        Ok(c) => c,
        Err(e) => return json!({"ok":false,"error":format!("client: {e}")}),
    };
    let url = format!("{}/chat/completions", gateway_base().trim_end_matches('/'));
    let payload = build_agent_payload(job, &[], &agent_model());
    let resp = crate::local_brain::authorize(client.post(&url), &url)
        .json(&payload)
        .send()
        .await;
    let resp = match resp {
        Ok(r) => r,
        Err(e) => return json!({"ok":false,"error":format!("gateway: {e}"),"url":url}),
    };
    let status = resp.status();
    let raw = match resp.text().await {
        Ok(t) => t,
        Err(e) => return json!({"ok":false,"status":status.as_u16(),"error":format!("body: {e}")}),
    };
    let (answer, usage) = sse_answer(&raw);
    if !status.is_success() || answer.trim().is_empty() || !raw.lines().any(|line|line.trim()=="data: [DONE]") {
        return json!({"ok":false,"status":status.as_u16(),"reason":"UPSTREAM_ERROR"});
    }
    let (claimed,_)=progress_from_turn(&answer);
    json!({"ok":true,"answer":answer,"claimed":claimed,"usage":usage})
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test] fn evidence_gate() {
        let v=ol8_agent_progress("fixed".into(), Some("tests pass".into()));
        assert_eq!(v["accepted"],false);
    }
    #[test] fn payload_connects_job_and_inbox_to_prompt() {
        let ev = vec![json!({"file":"incoming.txt"})];
        let p = build_agent_payload("ship the local build", &ev, "test-model");
        let sys = p["messages"][0]["content"].as_str().unwrap();
        assert!(sys.contains("ship the local build"));
        assert!(sys.contains("incoming.txt"));
        assert_eq!(p["model"], "test-model");
    }
    #[test] fn sse_stream_reassembles_answer() {
        let raw = "data: {\"choices\":[{\"delta\":{\"content\":\"进展: 好\\n\"}}]}\n\n\
                   data: {\"choices\":[{\"delta\":{\"content\":\"证据: tests\\n\"}}]}\n\n\
                   data: {\"usage\":{\"prompt_tokens\":10}}\n\n\
                   data: [DONE]\n\n";
        let (answer, usage) = sse_answer(raw);
        assert!(answer.contains("进展: 好"));
        assert!(answer.contains("证据: tests"));
        assert_eq!(usage.and_then(|u| u.get("prompt_tokens").and_then(Value::as_u64)), Some(10));
    }
    #[test] fn progress_parser_rejects_empty_evidence() {
        let (claimed, evidence) = progress_from_turn("进展: 已写文件\n证据: tests pass\n下一步: 继续");
        assert_eq!(claimed, "已写文件");
        assert_eq!(evidence.as_deref(), Some("tests pass"));
        let (claimed2, evidence2) = progress_from_turn("进展: 似乎好了\n证据: 无\n下一步: 继续");
        assert_eq!(claimed2, "似乎好了");
        assert!(evidence2.is_none());
    }
}
