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

pub struct AgentRuntime {
    pub job: String,
    pub state: String,        // running/asleep/waiting/paused
    pub wake_at: Option<i64>,
    pub progress_log: Vec<Value>,
    pub no_progress_streak: u32,
    pub inbox_rules: Vec<InboxRule>,
    pub inbox_events: Vec<Value>,
    pub last_report: Option<i64>,
    pub reports: Vec<Value>,
    pub questions: Vec<String>,
    pub turn_history: Vec<Value>,
}
impl AgentRuntime {
    fn new() -> Self { Self { job:String::new(), state:"asleep".into(), wake_at:None,
        progress_log:vec![], no_progress_streak:0, inbox_rules:vec![], inbox_events:vec![],
        last_report:None, reports:vec![], questions:vec![], turn_history:vec![] } }
}
static RT: Mutex<Option<AgentRuntime>> = Mutex::new(None);
fn rt() -> std::sync::MutexGuard<'static, Option<AgentRuntime>> {
    RT.lock().unwrap_or_else(|e| e.into_inner())
}
fn ensure<'a>(r: &'a mut std::sync::MutexGuard<'static, Option<AgentRuntime>>) -> &'a mut AgentRuntime {
    r.get_or_insert_with(AgentRuntime::new)
}

// ---- job handover (official: one-line job + up to 5 questions + first-week plan) ----
#[tauri::command]
pub fn ol8_agent_set_job(job: String, questions: Option<Vec<String>>, plan: Option<String>) -> Value {
    let mut g = rt(); let a = ensure(&mut g);
    a.job = job.clone();
    a.questions = questions.unwrap_or_default().into_iter().take(5).collect();
    a.progress_log.push(json!({"at":now(),"kind":"handover","job":job,"plan":plan,"questions":a.questions.len()}));
    json!({"ok":true,"job":job,"questions":a.questions.len(),"state":a.state})
}

// ---- evidence-based progress: every wake must report measurable progress ----
#[tauri::command]
pub fn ol8_agent_progress(claimed: String, evidence: Option<String>) -> Value {
    let mut g = rt(); let a = ensure(&mut g);
    let has_evidence = evidence.as_deref().map(|s| !s.trim().is_empty()).unwrap_or(false);
    if has_evidence {
        a.no_progress_streak = 0;
        a.progress_log.push(json!({"at":now(),"kind":"progress","claimed":claimed,"evidence":evidence}));
    } else {
        a.no_progress_streak += 1;
        a.progress_log.push(json!({"at":now(),"kind":"no_evidence","claimed":claimed}));
    }
    json!({"accepted":has_evidence,"no_progress_streak":a.no_progress_streak,
           "note":if has_evidence {"progress accepted"} else {"progress needs evidence"}})
}

// ---- wake scheduler: official 1min..6h window, backoff on no-progress ----
#[tauri::command]
pub fn ol8_agent_schedule(proposed_sec: Option<i64>) -> Value {
    let mut g = rt(); let a = ensure(&mut g);
    let base = proposed_sec.unwrap_or(60).clamp(60, 21600);
    let delay = if a.no_progress_streak > 0 {
        (base * 2i64.pow(a.no_progress_streak.min(6))).min(21600)
    } else { base };
    a.wake_at = Some(now() + delay);
    a.state = "asleep".into();
    json!({"state":"asleep","wake_at":a.wake_at,"delay":delay,"streak":a.no_progress_streak})
}

#[tauri::command]
pub fn ol8_agent_tick(user_busy: bool) -> Value {
    let mut g = rt(); let a = ensure(&mut g);
    if user_busy || a.state != "asleep" { return json!({"woke":false,"state":a.state}); }
    let due = a.wake_at.map(|t| now() >= t).unwrap_or(false);
    if due { a.state = "running".into(); a.wake_at = None; }
    json!({"woke":due,"state":a.state,"wake_at":a.wake_at})
}

#[tauri::command]
pub fn ol8_agent_set_state(state: String) -> Value {
    let mut g = rt(); let a = ensure(&mut g);
    let s = match state.trim().to_lowercase().as_str() {
        "running"|"asleep"|"waiting"|"paused" => state.trim().to_lowercase(),
        _ => "asleep".into(),
    };
    a.state = s.clone();
    if s == "paused" { a.wake_at = None; }
    json!({"state":s,"wake_at":a.wake_at})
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
    if new_events > 0 { a.state = "asleep".into(); a.wake_at = Some(now() + 60); }
    json!({"new_events":new_events,"wake_at":a.wake_at})
}

// ---- daily report: local summary of progress log (official 8am summary) ----
#[tauri::command]
pub fn ol8_report(hours: Option<i64>) -> Value {
    let mut g = rt(); let a = ensure(&mut g);
    let h = hours.unwrap_or(24);
    let cutoff = now() - h * 3600;
    let recent: Vec<&Value> = a.progress_log.iter().filter(|v| v.get("at").and_then(Value::as_i64).unwrap_or(0) >= cutoff).collect();
    let progressed = recent.iter().filter(|v| v.get("kind").and_then(Value::as_str) == Some("progress")).count();
    let report = json!({"at":now(),"window_hours":h,"events":recent.len(),"progressed":progressed,
                        "no_progress_streak":a.no_progress_streak,"job":a.job});
    a.reports.push(report.clone()); a.last_report = Some(now());
    report
}

#[tauri::command]
pub fn ol8_agent_status() -> Value {
    let mut g = rt(); let a = ensure(&mut g);
    json!({"state":a.state,"wake_at":a.wake_at,"job":a.job,"questions":a.questions,
           "no_progress_streak":a.no_progress_streak,"progress_count":a.progress_log.len(),
           "inbox_events":a.inbox_events.len(),"last_report":a.last_report})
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
pub async fn ol8_agent_run_turn() -> Value {
    let snapshot = {
        let mut g = rt();
        let a = ensure(&mut g);
        if a.state != "running" {
            return json!({"ok":false,"state":a.state,"note":"agent is not running; call tick first"});
        }
        (a.job.clone(), a.inbox_events.clone())
    };
    if snapshot.0.trim().is_empty() {
        return json!({"ok":false,"state":"running","note":"no job set; refusing to change code without a job"});
    }
    let client = match reqwest::Client::builder()
        .timeout(Duration::from_secs(120)).no_proxy().build() {
        Ok(c) => c,
        Err(e) => return json!({"ok":false,"error":format!("client: {e}")}),
    };
    let url = format!("{}/chat/completions", gateway_base().trim_end_matches('/'));
    let payload = build_agent_payload(&snapshot.0, &snapshot.1, &agent_model());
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
    if answer.trim().is_empty() {
        let raw_head: String = raw.chars().take(200).collect();
        return json!({"ok":false,"status":status.as_u16(),"note":"empty model answer","raw_head":raw_head});
    }
    let (claimed, evidence) = progress_from_turn(&answer);
    let progress = ol8_agent_progress(claimed, evidence);
    let schedule = ol8_agent_schedule(Some(120));
    {
        let mut g = rt();
        let a = ensure(&mut g);
        a.turn_history.push(json!({"at":now(),"answer":answer,"usage":usage.clone(),
                                   "progress":progress,"schedule":schedule}));
    }
    json!({"ok":true,"status":status.as_u16(),"answer":answer,"usage":usage,
           "progress":progress,"schedule":schedule})
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test] fn job_and_questions() {
        let v = ol8_agent_set_job("fix tests".into(), Some(vec!["a".into(),"b".into(),"c".into(),"d".into(),"e".into(),"f".into()]), Some("week1".into()));
        assert_eq!(v["questions"], 5);
    }
    #[test] fn evidence_gate() {
        let ok = ol8_agent_progress("fixed".into(), Some("tests pass".into()));
        assert_eq!(ok["accepted"], true);
        let no = ol8_agent_progress("did stuff".into(), None);
        assert_eq!(no["accepted"], false);
    }
    #[test] fn scheduler_backoff() {
        let _ = ol8_agent_set_job("j".into(), None, None);
        let _ = ol8_agent_progress("x".into(), None);
        let v = ol8_agent_schedule(Some(60));
        assert!(v["delay"].as_i64().unwrap() > 60);
        assert_eq!(v["state"], "asleep");
    }
    #[test] fn state_and_tick() {
        let _ = ol8_agent_set_state("paused".into());
        let v = ol8_agent_tick(false);
        assert_eq!(v["state"], "paused"); assert_eq!(v["woke"], false);
    }
    #[test] fn report() {
        let _ = ol8_agent_progress("p".into(), Some("e".into()));
        let v = ol8_report(Some(24));
        assert!(v["events"].as_i64().unwrap() >= 1);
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
