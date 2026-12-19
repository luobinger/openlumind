//! OpenLumind Agent autonomous loop — real local implementation of the 0.14.31
//! "Agent mode" subset: job handover, evidence-based progress, wake scheduler,
//! inbox (watch folders / files), daily report. Runs in-process, no cloud.
use serde_json::{json, Value};
use sha2::{Digest, Sha256};
use sqlx::SqlitePool;
use std::collections::VecDeque;
use std::path::{Path, PathBuf};
use std::sync::Mutex;
use std::time::{Duration, Instant, SystemTime, UNIX_EPOCH};

fn now() -> i64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .unwrap_or_default()
        .as_secs() as i64
}

#[derive(Clone)]
pub struct InboxRule {
    pub id: String,
    pub kind: String, // "folder" | "url"
    pub target: String,
    pub last_seen: i64, // unix seconds
    pub wake_on_new: bool,
}

#[derive(Default)]
pub struct AgentRuntime {
    pub inbox_rules: Vec<InboxRule>,
    pub inbox_events: Vec<Value>,
}
static RT: Mutex<Option<AgentRuntime>> = Mutex::new(None);
fn rt() -> std::sync::MutexGuard<'static, Option<AgentRuntime>> {
    RT.lock().unwrap_or_else(|e| e.into_inner())
}
fn ensure<'a>(
    r: &'a mut std::sync::MutexGuard<'static, Option<AgentRuntime>>,
) -> &'a mut AgentRuntime {
    r.get_or_insert_with(AgentRuntime::default)
}

use crate::agent_runtime::{self, schedule};
use crate::conversation_store::{now_millis, pool};
use tauri::{AppHandle, WebviewWindow};

/// 静态种子只代表旧任务内容，确认授权前不得启动定时请求。
#[tauri::command]
pub async fn ol8_agent_set_job(
    app: AppHandle,
    job: String,
    enabled: Option<bool>,
    session_id: Option<String>,
    root: Option<String>,
) -> Result<Value, String> {
    if enabled != Some(true) {
        return Err("USER_CONFIRMATION_REQUIRED".into());
    }
    schedule::enable(
        &pool(&app).await?,
        &session_id.ok_or("SESSION_NOT_SAVED")?,
        &root.ok_or("SCOPE_REQUIRED")?,
        &job,
        now_millis(),
    )
    .await
}

/// 校验必填参数与工作区边界后，将可核验进展真实落库到 SQLite。
#[tauri::command]
pub async fn ol8_agent_progress(
    app: AppHandle,
    claimed: String,
    evidence: Option<String>,
    session_id: Option<String>,
    root: Option<String>,
) -> Result<Value, String> {
    schedule::record_progress(
        &pool(&app).await?,
        schedule::ProgressInput {
            claimed: &claimed,
            evidence: evidence.as_deref(),
            session_id: session_id.as_deref(),
            root: root.as_deref(),
            kind_override: None,
            reason_override: None,
            context_summary: None,
            duration_ms: 0,
        },
        now_millis(),
    )
    .await
}

// 保留旧命令名。客户端不能用 schedule 或 set_state 绕过任务授权。
#[tauri::command]
pub async fn ol8_agent_schedule(app: AppHandle) -> Result<Value, String> {
    ol8_agent_status(app).await
}

#[tauri::command]
pub async fn ol8_agent_tick(
    app: AppHandle,
    window: WebviewWindow,
    user_busy: bool,
) -> Result<Value, String> {
    schedule::tick(&pool(&app).await?, window.label(), user_busy, now_millis()).await
}

#[tauri::command]
pub async fn ol8_agent_set_state(app: AppHandle, state: String) -> Result<Value, String> {
    if state != "paused" {
        return Err("USER_CONFIRMATION_REQUIRED".into());
    }
    schedule::pause(&pool(&app).await?).await
}

// ---- inbox: watch a workspace-confined folder for new files ----
#[tauri::command]
pub fn ol8_inbox_add(kind: String, target: String) -> Value {
    let normalized_kind = kind.trim().to_ascii_lowercase();
    if normalized_kind != "folder" && normalized_kind != "url" {
        return json!({"ok":false,"error":"INVALID_INBOX_KIND"});
    }
    let stored_target = if normalized_kind == "folder" {
        match agent_runtime::validate_project_root(&target) {
            Ok(checked) => checked.to_string_lossy().to_string(),
            Err(err) => return json!({"ok":false,"error":err}),
        }
    } else {
        let trimmed = target.trim();
        if trimmed.is_empty() || trimmed.len() > 2048 {
            return json!({"ok":false,"error":"INVALID_TARGET"});
        }
        trimmed.to_string()
    };

    let last = if normalized_kind == "folder" {
        std::fs::read_dir(&stored_target)
            .ok()
            .map(|it| {
                it.filter_map(Result::ok)
                    .filter_map(|e| {
                        e.metadata()
                            .ok()
                            .and_then(|m| m.modified().ok())
                            .and_then(|t| t.duration_since(UNIX_EPOCH).ok())
                            .map(|d| d.as_secs() as i64)
                    })
                    .max()
                    .unwrap_or(0)
            })
            .unwrap_or(0)
    } else {
        now()
    };

    let mut g = rt();
    let a = ensure(&mut g);
    let id = format!("rule-{}", a.inbox_rules.len() + 1);
    a.inbox_rules.push(InboxRule {
        id: id.clone(),
        kind: normalized_kind,
        target: stored_target,
        last_seen: last,
        wake_on_new: true,
    });
    json!({"ok":true,"id":id})
}

#[tauri::command]
pub fn ol8_inbox_poll() -> Value {
    let mut g = rt();
    let a = ensure(&mut g);
    let mut new_events = 0;
    let mut skipped = 0;
    for rule in &mut a.inbox_rules {
        if rule.kind != "folder" || !rule.wake_on_new {
            continue;
        }
        let Ok(validated_dir) = agent_runtime::validate_project_root(&rule.target) else {
            skipped += 1;
            continue;
        };
        if let Ok(rd) = std::fs::read_dir(&validated_dir) {
            for e in rd.filter_map(Result::ok) {
                let mt = e
                    .metadata()
                    .ok()
                    .and_then(|m| m.modified().ok())
                    .and_then(|t| t.duration_since(UNIX_EPOCH).ok())
                    .map(|d| d.as_secs() as i64)
                    .unwrap_or(0);
                if mt > rule.last_seen {
                    rule.last_seen = mt;
                    new_events += 1;
                    a.inbox_events.push(json!({
                        "at": now(),
                        "rule": rule.id,
                        "file": e.file_name().to_string_lossy()
                    }));
                }
            }
        }
    }
    json!({"new_events":new_events,"skipped":skipped})
}

#[tauri::command]
pub async fn ol8_report(app: AppHandle, hours: Option<i64>) -> Result<Value, String> {
    schedule::report(&pool(&app).await?, hours, now_millis()).await
}

#[tauri::command]
pub async fn ol8_agent_status(app: AppHandle) -> Result<Value, String> {
    schedule::status(&pool(&app).await?).await
}

// ---- workspace read-only situational awareness (strictly confined) ----

#[allow(dead_code)]
#[derive(Debug, Clone)]
pub(crate) struct WorkspaceFacts {
    pub root_name: String,
    pub is_git_repo: bool,
    pub branch: Option<String>,
    pub head: Option<String>,
    pub dirty_count: usize,
    pub staged_count: usize,
    pub untracked_count: usize,
    pub changed_sample: Vec<String>,
    pub dirs_sampled: usize,
    pub files_sampled: usize,
    pub top_entries: Vec<String>,
    pub latest_mtime_sec: i64,
    pub fingerprint: String,
    pub summary: String,
}

const SKIP_DIRS: &[&str] = &[
    ".git",
    "node_modules",
    "target",
    "dist",
    "build",
    "out",
    "vendor",
    "__pycache__",
    ".venv",
    ".next",
    ".nuxt",
    ".turbo",
    ".cache",
    ".DS_Store",
    ".mrdayone",
    ".lumind",
    ".openlumind",
];

fn is_sensitive_filename(name: &str) -> bool {
    let lower = name.to_ascii_lowercase();
    lower == ".env"
        || lower.starts_with(".env.")
        || lower.ends_with(".pem")
        || lower.ends_with(".key")
        || lower.starts_with("secrets")
        || lower.starts_with("id_rsa")
        || lower.starts_with("id_ed25519")
}

fn run_readonly_git(root: &Path, args: &[&str]) -> Option<std::process::Output> {
    let git = crate::process_util::resolve_system_command("git");
    let mut cmd = crate::process_util::command(&git);
    cmd.arg("--no-optional-locks")
        .arg("-C")
        .arg(root)
        .args(args)
        .env("GIT_TERMINAL_PROMPT", "0")
        .env("LC_ALL", "C");
    cmd.output().ok()
}

/// 在严格工作区边界内只读采集项目态势（目录概览、最新修改时间、只读 Git 状态）。
/// 绝不越界读取 `~/.mrdayone`、`~/.lumind`、软链逃逸目标或敏感私钥文件内容。
pub(crate) fn collect_workspace_facts(root: &Path) -> Result<WorkspaceFacts, String> {
    let raw = root.to_string_lossy();
    let canonical_root = agent_runtime::validate_project_root(&raw)?;
    let root_name = canonical_root
        .file_name()
        .map(|n| n.to_string_lossy().to_string())
        .filter(|s| !s.is_empty())
        .unwrap_or_else(|| "workspace".to_string());

    let mut dirs_sampled: usize = 0;
    let mut files_sampled: usize = 0;
    let mut latest_mtime_sec: i64 = 0;
    let mut top_entries: Vec<String> = Vec::new();
    let mut queue: VecDeque<(PathBuf, usize)> = VecDeque::new();
    queue.push_back((canonical_root.clone(), 0));

    const MAX_DEPTH: usize = 2;
    const MAX_ENTRIES: usize = 500;
    let mut visited: usize = 0;

    while let Some((dir, depth)) = queue.pop_front() {
        let Ok(rd) = std::fs::read_dir(&dir) else {
            continue;
        };
        let mut entries: Vec<std::fs::DirEntry> = rd.filter_map(Result::ok).collect();
        entries.sort_by_key(|e| e.file_name());
        for entry in entries {
            if visited >= MAX_ENTRIES {
                break;
            }
            let name = entry.file_name().to_string_lossy().to_string();
            if SKIP_DIRS.contains(&name.as_str()) {
                continue;
            }
            let Ok(ft) = entry.file_type() else {
                continue;
            };
            let entry_path = entry.path();
            if ft.is_symlink() {
                let Ok(target) = std::fs::canonicalize(&entry_path) else {
                    continue;
                };
                if !target.starts_with(&canonical_root) {
                    continue;
                }
                // 即使软链仍在工作区内，也不递归展开，防止环状或深层放大。
            }
            visited += 1;
            if let Ok(meta) = std::fs::symlink_metadata(&entry_path) {
                if let Ok(mt) = meta.modified() {
                    if let Ok(d) = mt.duration_since(UNIX_EPOCH) {
                        latest_mtime_sec = latest_mtime_sec.max(d.as_secs() as i64);
                    }
                }
            }
            if depth == 0 && top_entries.len() < 12 && !is_sensitive_filename(&name) {
                top_entries.push(if ft.is_dir() {
                    format!("{name}/")
                } else {
                    name
                });
            }
            if ft.is_dir() {
                dirs_sampled += 1;
                if depth < MAX_DEPTH {
                    queue.push_back((entry_path, depth + 1));
                }
            } else if ft.is_file() {
                files_sampled += 1;
            }
        }
    }

    let mut is_git_repo = false;
    let mut branch: Option<String> = None;
    let mut head: Option<String> = None;
    let mut dirty_count: usize = 0;
    let mut staged_count: usize = 0;
    let mut untracked_count: usize = 0;
    let mut changed_sample: Vec<String> = Vec::new();

    if canonical_root.join(".git").exists() {
        if let Some(inside) = run_readonly_git(&canonical_root, &["rev-parse", "--is-inside-work-tree"]) {
            if inside.status.success()
                && String::from_utf8_lossy(&inside.stdout).trim() == "true"
            {
                is_git_repo = true;
                if let Some(sym) =
                    run_readonly_git(&canonical_root, &["symbolic-ref", "--quiet", "--short", "HEAD"])
                {
                    if sym.status.success() {
                        let b = String::from_utf8_lossy(&sym.stdout).trim().to_string();
                        if !b.is_empty() {
                            branch = Some(b);
                        }
                    }
                }
                if let Some(h) =
                    run_readonly_git(&canonical_root, &["rev-parse", "--verify", "--short", "HEAD"])
                {
                    if h.status.success() {
                        let c = String::from_utf8_lossy(&h.stdout).trim().to_string();
                        if !c.is_empty() {
                            if branch.is_none() {
                                branch = Some(format!("detached@{c}"));
                            }
                            head = Some(c);
                        }
                    }
                }
                if let Some(st) = run_readonly_git(
                    &canonical_root,
                    &["-c", "core.quotepath=false", "status", "--porcelain=v1", "--", "."],
                ) {
                    if st.status.success() {
                        for line in String::from_utf8_lossy(&st.stdout).lines() {
                            if line.len() < 4 {
                                continue;
                            }
                            let code = &line[..2];
                            let rel = line[3..].trim();
                            dirty_count += 1;
                            let bytes = code.as_bytes();
                            if code == "??" {
                                untracked_count += 1;
                            } else if bytes[0] != b' ' && bytes[0] != b'?' {
                                staged_count += 1;
                            }
                            if changed_sample.len() < 8 {
                                changed_sample.push(format!("{code}:{rel}"));
                            }
                        }
                    }
                }
            }
        }
    }

    let fp_seed = format!(
        "{root_name}|git={is_git_repo}|br={}|hd={}|dirty={dirty_count}|dirs={dirs_sampled}|files={files_sampled}|mtime={latest_mtime_sec}|top={}",
        branch.as_deref().unwrap_or("-"),
        head.as_deref().unwrap_or("-"),
        top_entries.join(",")
    );
    let fp_full = format!("{:x}", Sha256::digest(fp_seed.as_bytes()));
    let fingerprint = fp_full.chars().take(12).collect::<String>();

    let summary = if is_git_repo {
        let mut s = format!(
            "project={root_name} git(branch={}, head={}, dirty={dirty_count}, staged={staged_count}, untracked={untracked_count}",
            branch.as_deref().unwrap_or("unborn"),
            head.as_deref().unwrap_or("none"),
        );
        if !changed_sample.is_empty() {
            s.push_str(&format!(", changed=[{}]", changed_sample.join(", ")));
        }
        s.push_str(&format!(
            ") fs(dirs={dirs_sampled}, files={files_sampled}, top=[{}], mtime={latest_mtime_sec}, fp={fingerprint})",
            top_entries.join(", ")
        ));
        schedule::sanitize_text(&s, 1024)
    } else {
        let s = format!(
            "project={root_name} non_git fs(dirs={dirs_sampled}, files={files_sampled}, top=[{}], mtime={latest_mtime_sec}, fp={fingerprint})",
            top_entries.join(", ")
        );
        schedule::sanitize_text(&s, 1024)
    };

    Ok(WorkspaceFacts {
        root_name,
        is_git_repo,
        branch,
        head,
        dirty_count,
        staged_count,
        untracked_count,
        changed_sample,
        dirs_sampled,
        files_sampled,
        top_entries,
        latest_mtime_sec,
        fingerprint,
        summary,
    })
}

// ---- real autonomous turn: call the local brain gateway with project context and record evidence ----
fn gateway_base() -> String {
    let local = format!("{}/v1", crate::runtime_profile::base());
    if crate::runtime_profile::is_next() {
        return local;
    }
    std::env::var("OPENLUMIND_GATEWAY").unwrap_or(local)
}
fn agent_model() -> String {
    std::env::var("UPSTREAM_MODEL").unwrap_or_else(|_| "grok/grok-4.7@500k".to_string())
}

/// Build the payload for one autonomous wake-up. Kept pure so the test can pin
/// the connection between the job/inbox and the prompt actually sent upstream.
#[cfg_attr(not(test), allow(dead_code))]
fn build_agent_payload(job: &str, events: &[Value], model: &str) -> Value {
    build_agent_payload_with_context(job, events, model, None)
}

fn build_agent_payload_with_context(
    job: &str,
    events: &[Value],
    model: &str,
    project_context: Option<&str>,
) -> Value {
    let recent: Vec<String> = events.iter().rev().take(5).map(|e| e.to_string()).collect();
    let ctx_line = match project_context.map(str::trim).filter(|s| !s.is_empty()) {
        Some(ctx) => format!("工作区只读态势：{ctx}。\n"),
        None => String::new(),
    };
    let system = format!(
        "你是 OpenLumind 的自主 Agent。当前任务：{job}。\n\
         {ctx_line}\
         每次唤醒只推进一小步；没有证据不算进展。\n\
         收件箱最近事件：{events}。\n\
         严格用三行回答：\n进展: <这一轮实际推进了什么>\n证据: <命令输出/文件变化/可核验事实；没有就写 无>\n下一步: <下一小步>",
        job = job,
        ctx_line = ctx_line,
        events = if recent.is_empty() {
            "无".to_string()
        } else {
            recent.join("\n")
        }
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
        if let Some(v) = l
            .strip_prefix("进展:")
            .or_else(|| l.strip_prefix("进展："))
        {
            claimed = v.trim().to_string();
        } else if let Some(v) = l
            .strip_prefix("证据:")
            .or_else(|| l.strip_prefix("证据："))
        {
            evidence = v.trim().to_string();
        }
    }
    if claimed.is_empty() {
        claimed = text
            .lines()
            .find(|l| !l.trim().is_empty())
            .unwrap_or("")
            .trim()
            .to_string();
    }
    let ev = if evidence.is_empty() || evidence == "无" {
        None
    } else {
        Some(evidence)
    };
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
        let Some(data) = l.strip_prefix("data:") else {
            continue;
        };
        let data = data.trim();
        if data.is_empty() || data == "[DONE]" {
            continue;
        }
        let Ok(v) = serde_json::from_str::<Value>(data) else {
            continue;
        };
        if v.get("usage").is_some() {
            usage = v.get("usage").cloned();
        }
        if let Some(delta) = v
            .get("choices")
            .and_then(Value::as_array)
            .and_then(|c| c.first())
            .and_then(|m| m.get("delta"))
        {
            if let Some(content) = delta.get("content").and_then(Value::as_str) {
                answer.push_str(content);
            }
        }
    }
    (answer, usage)
}

#[tauri::command]
pub async fn ol8_agent_run_turn(
    app: AppHandle,
    window: WebviewWindow,
    ticket: String,
) -> Result<Value, String> {
    let pool = pool(&app).await?;
    let label = window.label();
    run_scheduled_turn(&pool, label, &ticket, &gateway_base(), &agent_model()).await
}

pub(crate) async fn run_scheduled_turn(
    pool: &SqlitePool,
    label: &str,
    ticket: &str,
    gateway_url: &str,
    model: &str,
) -> Result<Value, String> {
    let started = Instant::now();
    let taken = schedule::take_context(pool, label, ticket, now_millis()).await?;

    let facts = match collect_workspace_facts(Path::new(&taken.root)) {
        Ok(f) => f,
        Err(err) => {
            let duration_ms = started.elapsed().as_millis().min(i64::MAX as u128) as i64;
            let claimed = format!(
                "后台项目态势感知被安全边界拒绝（耗时 {} ms）：{}",
                duration_ms,
                schedule::sanitize_text(&err, 240)
            );
            let finalized = schedule::complete_with_progress(
                pool,
                label,
                ticket,
                false,
                &claimed,
                None,
                "error",
                Some("SCOPE_REQUIRED"),
                None,
                duration_ms,
                now_millis(),
            )
            .await?;
            return Ok(json!({
                "ok": false,
                "reason": "SCOPE_REQUIRED",
                "error": err,
                "duration_ms": duration_ms,
                "schedule": finalized["schedule"],
                "progress": finalized["progress"],
            }));
        }
    };

    let inbox_events = {
        let mut g = rt();
        ensure(&mut g).inbox_events.clone()
    };

    // 所有网络错误都要经过同一个收尾事务，不能把任务永久留在 running。
    let mut result =
        request_report_with(&taken.job, &inbox_events, &facts.summary, gateway_url, model).await;
    let duration_ms = started.elapsed().as_millis().min(i64::MAX as u128) as i64;

    let ok = result["ok"] == true;
    let (claimed, evidence, kind, reason) = if ok {
        let answer = result["answer"].as_str().unwrap_or("");
        let (raw_claimed, model_evidence) = progress_from_turn(answer);
        let claimed = if raw_claimed.trim().is_empty() {
            format!(
                "完成一轮后台项目巡检（{}，耗时 {} ms）",
                facts.root_name, duration_ms
            )
        } else {
            raw_claimed
        };
        if let Some(ev) = model_evidence {
            (claimed, Some(ev), "progress", None)
        } else {
            (
                claimed,
                None,
                "no_evidence",
                Some("EVIDENCE_REQUIRED".to_string()),
            )
        }
    } else {
        let err_reason = result["reason"]
            .as_str()
            .unwrap_or("UPSTREAM_ERROR")
            .to_string();
        let err_detail = result["error"]
            .as_str()
            .or_else(|| result["note"].as_str())
            .unwrap_or(&err_reason);
        let claimed = format!(
            "后台唤醒执行失败（{}，耗时 {} ms）：{}",
            err_reason,
            duration_ms,
            schedule::sanitize_text(err_detail, 240)
        );
        (claimed, None, "error", Some(err_reason))
    };

    let finalized = schedule::complete_with_progress(
        pool,
        label,
        ticket,
        ok,
        &claimed,
        evidence.as_deref(),
        kind,
        reason.as_deref(),
        Some(&facts.summary),
        duration_ms,
        now_millis(),
    )
    .await?;

    result["duration_ms"] = json!(duration_ms);
    result["context"] = json!(facts.summary);
    result["schedule"] = finalized["schedule"].clone();
    result["progress"] = finalized["progress"].clone();
    Ok(result)
}

async fn request_report_with(
    job: &str,
    events: &[Value],
    project_context: &str,
    gateway_url: &str,
    model: &str,
) -> Value {
    let client = match reqwest::Client::builder()
        .timeout(Duration::from_secs(120))
        .no_proxy()
        .build()
    {
        Ok(c) => c,
        Err(e) => return json!({"ok":false,"reason":"CLIENT_ERROR","error":format!("client: {e}")}),
    };
    let url = format!("{}/chat/completions", gateway_url.trim_end_matches('/'));
    let payload = build_agent_payload_with_context(job, events, model, Some(project_context));
    let resp = crate::local_brain::authorize(client.post(&url), &url)
        .json(&payload)
        .send()
        .await;
    let resp = match resp {
        Ok(r) => r,
        Err(e) => {
            return json!({"ok":false,"reason":"GATEWAY_UNREACHABLE","error":format!("gateway: {e}"),"url":url})
        }
    };
    let status = resp.status();
    let raw = match resp.text().await {
        Ok(t) => t,
        Err(e) => {
            return json!({"ok":false,"status":status.as_u16(),"reason":"UPSTREAM_BODY_ERROR","error":format!("body: {e}")})
        }
    };
    let (answer, usage) = sse_answer(&raw);
    if !status.is_success()
        || answer.trim().is_empty()
        || !raw.lines().any(|line| line.trim() == "data: [DONE]")
    {
        return json!({"ok":false,"status":status.as_u16(),"reason":"UPSTREAM_ERROR"});
    }
    let (claimed, _) = progress_from_turn(&answer);
    json!({"ok":true,"answer":answer,"claimed":claimed,"usage":usage})
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::conversation_store;
    use crate::test_env::EnvGuard;
    use std::fs;
    use std::process::Command;
    use tokio::io::{AsyncReadExt, AsyncWriteExt};
    use tokio::net::TcpListener;
    use uuid::Uuid;

    async fn test_fixture() -> (PathBuf, SqlitePool) {
        crate::local_crypto::ensure_test_key();
        let dir = std::env::temp_dir().join(format!("ol8-agent-{}", Uuid::new_v4()));
        let pool = conversation_store::open_pool_in_dir(&dir).await.unwrap();
        sqlx::query("INSERT INTO conversation_sessions VALUES('s',?,0,1)")
            .bind(
                crate::local_crypto::seal(&json!({"id":"s","project":dir}).to_string(), "sessions")
                    .unwrap(),
            )
            .execute(&pool)
            .await
            .unwrap();
        (dir, pool)
    }

    async fn mock_sse_gateway(sse_body: &'static str) -> (String, tokio::task::JoinHandle<String>) {
        let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
        let addr = listener.local_addr().unwrap();
        let handle = tokio::spawn(async move {
            let (mut stream, _) = listener.accept().await.unwrap();
            let mut buf = vec![0_u8; 8192];
            let n = stream.read(&mut buf).await.unwrap_or(0);
            let req = String::from_utf8_lossy(&buf[..n]).to_string();
            let resp = format!(
                "HTTP/1.1 200 OK\r\nContent-Type: text/event-stream\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{}",
                sse_body.len(),
                sse_body
            );
            stream.write_all(resp.as_bytes()).await.unwrap();
            let _ = stream.shutdown().await;
            req
        });
        (format!("http://{addr}/v1"), handle)
    }

    #[tokio::test]
    async fn progress_persists_across_reopen_and_report_counts_it() {
        let (dir, pool) = test_fixture().await;
        let t0 = now_millis();

        // 空 claimed 必须被拒
        let err_empty = schedule::record_progress(
            &pool,
            schedule::ProgressInput {
                claimed: "   ",
                evidence: Some("cargo test ok"),
                session_id: Some("s"),
                root: dir.to_str(),
                kind_override: None,
                reason_override: None,
                context_summary: None,
                duration_ms: 12,
            },
            t0,
        )
        .await
        .unwrap_err();
        assert!(err_empty.contains("CLAIMED_REQUIRED"));

        // 无有效证据时拒绝 accepted，但仍落库 no_evidence
        let rejected = schedule::record_progress(
            &pool,
            schedule::ProgressInput {
                claimed: "尝试检查代码",
                evidence: None,
                session_id: Some("s"),
                root: dir.to_str(),
                kind_override: None,
                reason_override: None,
                context_summary: None,
                duration_ms: 5,
            },
            t0 + 100,
        )
        .await
        .unwrap();
        assert_eq!(rejected["accepted"], false);
        assert_eq!(rejected["reason"], "EVIDENCE_REQUIRED");
        assert!(rejected["id"].as_str().is_some_and(|s| !s.is_empty()));

        // 带真实证据落库：必须返回 accepted=true 与记录 ID/时间戳
        let saved = schedule::record_progress(
            &pool,
            schedule::ProgressInput {
                claimed: "补齐后台进展持久化与报告统计",
                evidence: Some("cargo test --lib 12/12 passed"),
                session_id: Some("s"),
                root: dir.to_str(),
                kind_override: None,
                reason_override: Some("SHOULD_BE_CLEARED"),
                context_summary: Some("project=demo files=4"),
                duration_ms: 42,
            },
            t0 + 200,
        )
        .await
        .unwrap();
        assert_eq!(saved["accepted"], true);
        let saved_id = saved["id"].as_str().unwrap().to_string();
        assert!(saved["at"].as_i64().unwrap() > 0);
        assert_eq!(saved["no_progress_streak"], 0);

        // 关闭并重新打开 SQLite，确认跨重启持久可读，且 ol8_report 返回真实非零计数
        pool.close().await;
        let reopened = conversation_store::open_pool_in_dir(&dir).await.unwrap();
        let rep = schedule::report(&reopened, Some(24), t0 + 500).await.unwrap();
        assert_eq!(rep["events"], 2);
        assert_eq!(rep["progressed"], 1);
        assert_eq!(rep["no_evidence_count"], 1);
        assert_eq!(rep["latest_summary"], "补齐后台进展持久化与报告统计");
        let recent = rep["recent_progress"].as_array().unwrap();
        assert_eq!(recent.len(), 2);
        assert_eq!(recent[0]["id"], saved_id);
        assert_eq!(recent[0]["accepted"], true);
        assert_eq!(recent[0]["evidence"], "cargo test --lib 12/12 passed");
        reopened.close().await;
    }

    #[tokio::test]
    async fn scheduled_turn_collects_workspace_facts_and_persists_progress() {
        let (dir, pool) = test_fixture().await;
        fs::write(dir.join(".gitignore"), "conversations.sqlite3*\n").unwrap();
        fs::create_dir_all(dir.join("src")).unwrap();
        fs::write(dir.join("src/lib.rs"), "pub fn ok() -> bool { true }\n").unwrap();
        // 初始化本地 git 仓库用于只读态势感知验证
        assert!(Command::new("git")
            .args(["-C", dir.to_str().unwrap(), "init", "-q"])
            .status()
            .unwrap()
            .success());
        assert!(Command::new("git")
            .args(["-C", dir.to_str().unwrap(), "config", "user.email", "test@example.com"])
            .status()
            .unwrap()
            .success());
        assert!(Command::new("git")
            .args(["-C", dir.to_str().unwrap(), "config", "user.name", "Test"])
            .status()
            .unwrap()
            .success());
        assert!(Command::new("git")
            .args(["-C", dir.to_str().unwrap(), "add", "."])
            .status()
            .unwrap()
            .success());
        assert!(Command::new("git")
            .args(["-C", dir.to_str().unwrap(), "commit", "-q", "-m", "init"])
            .status()
            .unwrap()
            .success());
        // 制造一个未跟踪变更，验证只读 git 状态能感知到但不写入任何内容
        fs::write(dir.join("src/new_file.rs"), "pub fn v() -> i32 { 1 }\n").unwrap();

        let facts = collect_workspace_facts(&dir).unwrap();
        assert!(facts.is_git_repo);
        assert_eq!(facts.dirty_count, 1);
        assert_eq!(facts.untracked_count, 1);
        assert!(facts.summary.contains("src/new_file.rs"));

        let t0 = now_millis();
        schedule::enable(&pool, "s", dir.to_str().unwrap(), "巡检工作区变化", t0)
            .await
            .unwrap();
        let tick = schedule::tick(&pool, "main", false, t0 + 60_000)
            .await
            .unwrap();
        assert_eq!(tick["woke"], true);
        let ticket = tick["ticket"].as_str().unwrap().to_string();

        const SSE: &str = "data: {\"choices\":[{\"delta\":{\"content\":\"进展: 检测到 src/new_file.rs 新增文件\\n证据: git dirty=1 (src/new_file.rs)\\n下一步: 等待测试\"}}]}\n\n\
                           data: {\"usage\":{\"prompt_tokens\":12}}\n\n\
                           data: [DONE]\n\n";
        let (gw_url, server) = mock_sse_gateway(SSE).await;
        let turn = run_scheduled_turn(&pool, "main", &ticket, &gw_url, "test-model")
            .await
            .unwrap();
        let raw_req = server.await.unwrap();

        // 验证发送给网关的 prompt 中确实带有只读项目态势，而非纯文本空转
        assert!(raw_req.contains("src/new_file.rs"), "gateway request missing workspace facts");
        assert_eq!(turn["ok"], true);
        assert_eq!(turn["progress"]["accepted"], true);
        assert_eq!(
            turn["progress"]["claimed"],
            "检测到 src/new_file.rs 新增文件"
        );
        assert!(turn["progress"]["context_summary"]
            .as_str()
            .unwrap()
            .contains("dirty=1"));
        assert_eq!(turn["schedule"]["no_progress_streak"], 0);

        let rep = schedule::report(&pool, Some(24), now_millis()).await.unwrap();
        assert_eq!(rep["events"], 1);
        assert_eq!(rep["progressed"], 1);
        assert_eq!(rep["schedule_stats"]["wakes_total"], 1);
        assert_eq!(rep["schedule_stats"]["wakes_reported"], 1);
        assert_eq!(rep["job"], "巡检工作区变化");
        pool.close().await;
    }

    #[tokio::test]
    async fn scheduled_turn_failure_records_nonempty_error_progress() {
        let (dir, pool) = test_fixture().await;
        fs::write(dir.join("README.md"), "hello\n").unwrap();
        let t0 = now_millis();
        schedule::enable(&pool, "s", dir.to_str().unwrap(), "检查状态", t0)
            .await
            .unwrap();
        let tick = schedule::tick(&pool, "main", false, t0 + 60_000)
            .await
            .unwrap();
        let ticket = tick["ticket"].as_str().unwrap().to_string();

        // 指向不可达的本地端口（快速拒绝），验证失败分支不会留空进展且不留在 running
        let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
        let dead_port = listener.local_addr().unwrap().port();
        drop(listener);
        let dead_gw = format!("http://127.0.0.1:{dead_port}/v1");

        let turn = run_scheduled_turn(&pool, "main", &ticket, &dead_gw, "test-model")
            .await
            .unwrap();
        assert_eq!(turn["ok"], false);
        assert_eq!(turn["progress"]["accepted"], false);
        assert_eq!(turn["progress"]["kind"], "error");
        let claimed = turn["progress"]["claimed"].as_str().unwrap();
        assert!(!claimed.trim().is_empty());
        assert!(claimed.contains("GATEWAY_UNREACHABLE"));
        assert!(turn["progress"]["context_summary"]
            .as_str()
            .unwrap()
            .contains("README.md"));
        assert_eq!(turn["schedule"]["state"], "asleep");
        assert_eq!(turn["schedule"]["errors"], 1);

        let rep = schedule::report(&pool, Some(24), now_millis()).await.unwrap();
        assert_eq!(rep["events"], 1);
        assert_eq!(rep["progressed"], 0);
        assert_eq!(rep["error_count"], 1);
        assert_eq!(rep["schedule_stats"]["wakes_failed"], 1);
        pool.close().await;
    }

    #[tokio::test]
    async fn illegal_or_out_of_bounds_paths_are_rejected_everywhere() {
        let tmp_home = std::env::temp_dir().join(format!("ol8-home-{}", Uuid::new_v4()));
        let mrdayone_dir = tmp_home.join(".mrdayone");
        let lumind_dir = tmp_home.join(".lumind");
        let openlumind_dir = tmp_home.join(".openlumind");
        let valid_proj = tmp_home.join("workspace/proj");
        fs::create_dir_all(&mrdayone_dir).unwrap();
        fs::create_dir_all(&lumind_dir).unwrap();
        fs::create_dir_all(&openlumind_dir).unwrap();
        fs::create_dir_all(&valid_proj).unwrap();

        let mut env = EnvGuard::set(&[("HOME", Some(tmp_home.to_str().unwrap()))]);
        env.put("USERPROFILE", Some(tmp_home.to_str().unwrap()));

        // 1. 禁止读取 HOME 本身及 ~/.mrdayone / ~/.lumind / ~/.openlumind / 相对路径 / /etc
        for bad in [
            tmp_home.to_string_lossy().to_string(),
            mrdayone_dir.to_string_lossy().to_string(),
            lumind_dir.to_string_lossy().to_string(),
            openlumind_dir.to_string_lossy().to_string(),
            "relative/path".to_string(),
            format!("{}/../.lumind", valid_proj.display()),
            "/etc".to_string(),
        ] {
            assert!(
                collect_workspace_facts(Path::new(&bad)).is_err(),
                "expected rejection for {bad}"
            );
            let inbox_res = ol8_inbox_add("folder".into(), bad.clone());
            assert_eq!(inbox_res["ok"], false, "expected inbox rejection for {bad}");
        }

        // 2. 禁止工作区内软链逃逸到 ~/.lumind
        #[cfg(unix)]
        {
            let escape_link = valid_proj.join("escape_lumind");
            std::os::unix::fs::symlink(&lumind_dir, &escape_link).unwrap();
            assert!(collect_workspace_facts(&escape_link).is_err());

            // 软链作为子条目时也不得被扫描或泄漏
            let facts = collect_workspace_facts(&valid_proj).unwrap();
            assert_eq!(facts.dirs_sampled, 0);
        }

        // 3. ol8_agent_progress（record_progress）必须拒绝越界路径且不落库
        let (_db_dir, pool) = test_fixture().await;
        let err = schedule::record_progress(
            &pool,
            schedule::ProgressInput {
                claimed: "越界写入尝试",
                evidence: Some("fake"),
                session_id: None,
                root: Some(lumind_dir.to_str().unwrap()),
                kind_override: None,
                reason_override: None,
                context_summary: None,
                duration_ms: 0,
            },
            now_millis(),
        )
        .await
        .unwrap_err();
        assert!(err.contains("FORBIDDEN_PATH") || err.contains("SCOPE_REQUIRED"));
        let count: i64 = sqlx::query_scalar("SELECT COUNT(*) FROM agent_progress")
            .fetch_one(&pool)
            .await
            .unwrap();
        assert_eq!(count, 0);
        pool.close().await;
    }

    #[test]
    fn payload_connects_job_and_inbox_to_prompt() {
        let ev = vec![json!({"file":"incoming.txt"})];
        let p = build_agent_payload("ship the local build", &ev, "test-model");
        let sys = p["messages"][0]["content"].as_str().unwrap();
        assert!(sys.contains("ship the local build"));
        assert!(sys.contains("incoming.txt"));
        assert_eq!(p["model"], "test-model");

        let p2 = build_agent_payload_with_context(
            "ship the local build",
            &ev,
            "test-model",
            Some("project=demo git(branch=main, dirty=1)"),
        );
        let sys2 = p2["messages"][0]["content"].as_str().unwrap();
        assert!(sys2.contains("project=demo git(branch=main, dirty=1)"));
    }

    #[test]
    fn sse_stream_reassembles_answer() {
        let raw = "data: {\"choices\":[{\"delta\":{\"content\":\"进展: 好\\n\"}}]}\n\n\
                   data: {\"choices\":[{\"delta\":{\"content\":\"证据: tests\\n\"}}]}\n\n\
                   data: {\"usage\":{\"prompt_tokens\":10}}\n\n\
                   data: [DONE]\n\n";
        let (answer, usage) = sse_answer(raw);
        assert!(answer.contains("进展: 好"));
        assert!(answer.contains("证据: tests"));
        assert_eq!(
            usage.and_then(|u| u.get("prompt_tokens").and_then(Value::as_u64)),
            Some(10)
        );
    }

    #[test]
    fn progress_parser_rejects_empty_evidence() {
        let (claimed, evidence) =
            progress_from_turn("进展: 已写文件\n证据: tests pass\n下一步: 继续");
        assert_eq!(claimed, "已写文件");
        assert_eq!(evidence.as_deref(), Some("tests pass"));
        let (claimed2, evidence2) =
            progress_from_turn("进展: 似乎好了\n证据: 无\n下一步: 继续");
        assert_eq!(claimed2, "似乎好了");
        assert!(evidence2.is_none());
    }
}
