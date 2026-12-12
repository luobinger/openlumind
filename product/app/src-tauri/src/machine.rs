//! `machine` tool — real read-only host introspection.
//!
//! The `machine` tool used to be advertised with six actions (overview / processes /
//! ports / devices / software / network) but the frontend mapped it to a `system` op
//! that only knew `frontmost`, so every one of those six silently ran `system_frontmost`
//! and returned the wrong thing. This module is the backing execution layer: each action
//! runs a bounded, read-only OS command and returns structured JSON. Nothing here writes,
//! launches, or changes state.
//!
//! Actions that MDO routes into heavy reverse-engineering / anti-tamper engines
//! (threat_hunt, triage, repo_guard, sig_*, micro_emulate, bindiff, …) are **not**
//! stock shell reads; they return `supported: false` with a reason instead of pretending
//! to work. They belong behind the REA module, not here.

use std::io::Read;
use std::process::Stdio;
use std::time::{Duration, Instant};

use serde_json::{json, Value};

const OUTPUT_CAP: usize = 24_000;
const DEFAULT_TIMEOUT_MS: u64 = 6_000;

/// Run a program with args, bounded by `timeout_ms`, returning trimmed stdout (or stderr
/// when stdout is empty). Reads the pipes on threads so a full buffer can never deadlock
/// the wait loop — the same failure the sysctl/tasks runners were written to avoid.
fn run_bounded(program: &str, args: &[&str], timeout_ms: u64) -> Result<String, String> {
    let mut child = crate::process_util::command(program)
        .args(args)
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .spawn()
        .map_err(|e| format!("{program} 启动失败: {e}"))?;

    let (tx_o, rx_o) = std::sync::mpsc::channel::<Vec<u8>>();
    let (tx_e, rx_e) = std::sync::mpsc::channel::<Vec<u8>>();
    if let Some(mut so) = child.stdout.take() {
        std::thread::spawn(move || {
            let mut b = Vec::new();
            let _ = so.read_to_end(&mut b);
            let _ = tx_o.send(b);
        });
    }
    if let Some(mut se) = child.stderr.take() {
        std::thread::spawn(move || {
            let mut b = Vec::new();
            let _ = se.read_to_end(&mut b);
            let _ = tx_e.send(b);
        });
    }
    let deadline = Instant::now() + Duration::from_millis(timeout_ms);
    loop {
        match child.try_wait() {
            Ok(Some(_)) => break,
            Ok(None) => {
                if Instant::now() > deadline {
                    let _ = child.kill();
                    let _ = child.wait();
                    return Err(format!("{program} 执行超时"));
                }
                std::thread::sleep(Duration::from_millis(20));
            }
            Err(e) => return Err(format!("{program} 等待失败: {e}")),
        }
    }
    let out = rx_o.recv_timeout(Duration::from_millis(500)).unwrap_or_default();
    let err = rx_e.recv_timeout(Duration::from_millis(500)).unwrap_or_default();
    let text = String::from_utf8_lossy(&out).trim().to_string();
    let err = String::from_utf8_lossy(&err).trim().to_string();
    if text.is_empty() && !err.is_empty() {
        Ok(err)
    } else {
        Ok(text)
    }
}

fn capped(mut s: String) -> String {
    if s.len() > OUTPUT_CAP {
        s.truncate(OUTPUT_CAP);
        s.push_str("\n…（输出已截断）");
    }
    s
}

fn head_lines(s: &str, n: usize) -> String {
    s.lines().take(n).collect::<Vec<_>>().join("\n")
}

#[cfg(target_os = "macos")]
fn overview() -> Value {
    let os = run_bounded("sw_vers", &["-productVersion"], 3_000).unwrap_or_default();
    let name = run_bounded("sw_vers", &["-productName"], 3_000).unwrap_or_default();
    let arch = run_bounded("uname", &["-m"], 3_000).unwrap_or_default();
    let ncpu = run_bounded("sysctl", &["-n", "hw.ncpu"], 3_000).unwrap_or_default();
    let mem = run_bounded("sysctl", &["-n", "hw.memsize"], 3_000).unwrap_or_default();
    let up = run_bounded("uptime", &[], 3_000).unwrap_or_default();
    json!({
        "os": if name.is_empty() { "macOS".to_string() } else { format!("{} {}", name, os) },
        "arch": arch,
        "cpus": ncpu.trim().parse::<u64>().ok(),
        "memBytes": mem.trim().parse::<u64>().ok(),
        "uptime": up,
    })
}

#[cfg(target_os = "linux")]
fn overview() -> Value {
    let kernel = run_bounded("uname", &["-r"], 3_000).unwrap_or_default();
    let arch = run_bounded("uname", &["-m"], 3_000).unwrap_or_default();
    let ncpu = std::thread::available_parallelism().map(|n| n.get() as u64).ok();
    let up = run_bounded("uptime", &[], 3_000).unwrap_or_default();
    json!({ "os": format!("Linux {}", kernel), "arch": arch, "cpus": ncpu, "uptime": up })
}

#[cfg(not(any(target_os = "macos", target_os = "linux")))]
fn overview() -> Value {
    let arch = run_bounded("uname", &["-a"], 3_000).unwrap_or_default();
    json!({ "os": std::env::consts::OS, "arch": arch })
}

/// Map of action -> real implementation. Unknown actions fall through to `supported:false`.
pub fn machine_probe(action: Option<String>) -> Result<Value, String> {
    let action = action.unwrap_or_else(|| "overview".to_string()).trim().to_lowercase();
    let action = if action == "status" || action == "list" { "overview".to_string() } else { action };

    let advanced = [
        "threat_hunt", "triage", "repo_guard", "self_integrity", "artifact_audit",
        "shield_license", "product_armor", "sig_scan", "sig_gen", "micro_emulate",
        "bindiff", "self_updates",
    ];
    if advanced.contains(&action.as_str()) {
        return Ok(json!({
            "ok": false,
            "supported": false,
            "action": action,
            "reason": "该动作属于逆向/防篡改引擎，需 REA 模块开启，未在本机只读执行层实现",
        }));
    }

    let payload = match action.as_str() {
        "overview" => json!({ "ok": true, "action": "overview", "data": overview() }),
        "processes" => {
            #[cfg(target_os = "macos")]
            let out = run_bounded("ps", &["-Ao", "pid,pcpu,pmem,comm", "-r"], DEFAULT_TIMEOUT_MS)?;
            #[cfg(target_os = "linux")]
            let out = run_bounded("ps", &["-eo", "pid,pcpu,pmem,comm", "--sort=-pcpu"], DEFAULT_TIMEOUT_MS)?;
            #[cfg(not(any(target_os = "macos", target_os = "linux")))]
            let out = run_bounded("ps", &[], DEFAULT_TIMEOUT_MS)?;
            json!({ "ok": true, "action": "processes", "text": capped(head_lines(&out, 40)) })
        }
        "ports" => {
            #[cfg(target_os = "macos")]
            let out = run_bounded("lsof", &["-nP", "-iTCP", "-sTCP:LISTEN"], DEFAULT_TIMEOUT_MS)?;
            #[cfg(target_os = "linux")]
            let out = run_bounded("sh", &["-c", "ss -ltnp 2>/dev/null || netstat -ltnp 2>/dev/null"], DEFAULT_TIMEOUT_MS)?;
            #[cfg(not(any(target_os = "macos", target_os = "linux")))]
            let out = run_bounded("netstat", &["-an"], DEFAULT_TIMEOUT_MS)?;
            json!({ "ok": true, "action": "ports", "text": capped(head_lines(&out, 60)) })
        }
        "network" => {
            #[cfg(target_os = "macos")]
            let out = run_bounded("sh", &["-c", "ifconfig 2>/dev/null | head -80; echo '--- routes ---'; netstat -rn 2>/dev/null | head -30"], DEFAULT_TIMEOUT_MS)?;
            #[cfg(target_os = "linux")]
            let out = run_bounded("sh", &["-c", "ip -brief addr 2>/dev/null; echo '--- routes ---'; ip route 2>/dev/null | head -30"], DEFAULT_TIMEOUT_MS)?;
            #[cfg(not(any(target_os = "macos", target_os = "linux")))]
            let out = run_bounded("ipconfig", &["/all"], DEFAULT_TIMEOUT_MS)?;
            json!({ "ok": true, "action": "network", "text": capped(head_lines(&out, 90)) })
        }
        "devices" => {
            #[cfg(target_os = "macos")]
            let out = run_bounded("system_profiler", &["SPUSBDataType", "-detailLevel", "mini"], 8_000)?;
            #[cfg(target_os = "linux")]
            let out = run_bounded("sh", &["-c", "lsusb 2>/dev/null || lspci 2>/dev/null"], DEFAULT_TIMEOUT_MS)?;
            #[cfg(not(any(target_os = "macos", target_os = "linux")))]
            let out = String::new();
            json!({ "ok": true, "action": "devices", "text": capped(head_lines(&out, 60)) })
        }
        "software" => {
            #[cfg(target_os = "macos")]
            let out = run_bounded("sh", &["-c", "ls -1 /Applications 2>/dev/null | head -80"], DEFAULT_TIMEOUT_MS)?;
            #[cfg(target_os = "linux")]
            let out = run_bounded("sh", &["-c", "ls -1 /usr/share/applications 2>/dev/null | head -80"], DEFAULT_TIMEOUT_MS)?;
            #[cfg(not(any(target_os = "macos", target_os = "linux")))]
            let out = String::new();
            json!({ "ok": true, "action": "software", "text": capped(head_lines(&out, 80)) })
        }
        "self_status" | "self_capabilities" => json!({
            "ok": true,
            "action": action,
            "data": {
                "version": env!("CARGO_PKG_VERSION"),
                "os": std::env::consts::OS,
                "arch": std::env::consts::ARCH,
                "note": "本机只读自述；配额/模型/MCP 状态由上层另行提供",
            }
        }),
        other => json!({
            "ok": false,
            "supported": false,
            "action": other,
            "reason": "未知的 machine 动作",
        }),
    };
    Ok(payload)
}

#[tauri::command]
pub fn machine_probe_command(action: Option<String>) -> Result<Value, String> {
    machine_probe(action)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn overview_reports_os_and_arch() {
        let v = machine_probe(Some("overview".into())).unwrap();
        assert_eq!(v["ok"], true);
        assert!(v["data"]["os"].as_str().map(|s| !s.is_empty()).unwrap_or(false));
        assert!(v["data"]["arch"].as_str().is_some());
    }

    #[test]
    fn unknown_and_advanced_actions_do_not_pretend_to_work() {
        let adv = machine_probe(Some("threat_hunt".into())).unwrap();
        assert_eq!(adv["ok"], false);
        assert_eq!(adv["supported"], false);
        let unknown = machine_probe(Some("does_not_exist".into())).unwrap();
        assert_eq!(unknown["supported"], false);
    }

    #[test]
    fn read_actions_return_ok_and_text() {
        for action in ["processes", "ports", "network"] {
            let v = machine_probe(Some(action.into())).unwrap();
            assert_eq!(v["ok"], true, "{action}: {v}");
            assert!(v["text"].is_string(), "{action}: {v}");
            assert!(v["text"].as_str().unwrap().len() <= OUTPUT_CAP + 32);
        }
    }

    #[test]
    fn self_status_is_honest() {
        let v = machine_probe(Some("self_status".into())).unwrap();
        assert_eq!(v["ok"], true);
        assert!(v["data"]["version"].is_string());
    }
}
