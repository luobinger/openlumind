//! Watchdog + crash log writer.
//!
//! MDO's `crash.log` records the three failures an IDE actually dies of:
//!
//! ```text
//! HOST MAIN THREAD STALLED waited 8s
//! WEB CONTENT PROCESS TERMINATED → 已重新载入
//! footprint 828 MB
//! ```
//!
//! OL could *read* `crash.log` (`platform_b1::crash_log_since`) but nothing wrote
//! those events, so a user's freeze left no trace we could ask about. This module
//! writes them:
//!
//!   - the UI calls `watchdog_beat` on a timer; a background thread compares the
//!     wall clock to the last beat and, past a threshold, records a main-thread
//!     stall. When beats resume the flag clears, so one freeze logs once.
//!   - the UI reports a dead web content process via `watchdog_webcontent_terminated`.
//!   - the UI reports memory pressure via `watchdog_footprint`.
//!
//! Boundaries: every event is rate-limited (a repeating symptom is not spammed),
//! and both a human line (`crash.log`) and a structured line (`crash-events.jsonl`)
//! are appended atomically with 0600.

use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, AtomicI64, Ordering};

/// A main thread that has not beaten for this long is considered stalled.
pub const STALL_THRESHOLD_MS: i64 = 8_000;
/// How often the watchdog thread checks.
pub const CHECK_INTERVAL_MS: u64 = 2_000;
/// Do not log the same kind of event more often than this.
pub const EVENT_MIN_GAP_MS: i64 = 60_000;

static LAST_BEAT_MS: AtomicI64 = AtomicI64::new(0);
static STALL_REPORTED: AtomicBool = AtomicBool::new(false);
static LAST_STALL_LOG: AtomicI64 = AtomicI64::new(0);
static LAST_TERMINATED_LOG: AtomicI64 = AtomicI64::new(0);
static LAST_FOOTPRINT_LOG: AtomicI64 = AtomicI64::new(0);

fn now_millis() -> i64 {
    std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .unwrap_or_default()
        .as_millis()
        .min(i64::MAX as u128) as i64
}

pub fn beat() {
    LAST_BEAT_MS.store(now_millis(), Ordering::SeqCst);
    STALL_REPORTED.store(false, Ordering::SeqCst);
}

/// Pure stall decision: returns the waited seconds when a new stall should be logged.
/// `last_beat == 0` means "no heartbeats yet" — we stay silent rather than report a
/// stall during startup.
pub fn stall_tick(now: i64, last_beat: i64, already_reported: bool, threshold_ms: i64) -> Option<i64> {
    if last_beat <= 0 || already_reported {
        return None;
    }
    let waited = now - last_beat;
    if waited >= threshold_ms {
        Some(waited / 1000)
    } else {
        None
    }
}

pub fn format_stall_line(waited_secs: i64) -> String {
    format!("HOST MAIN THREAD STALLED waited {}s", waited_secs.max(1))
}

pub fn format_terminated_line() -> String {
    "WEB CONTENT PROCESS TERMINATED → 已重新载入".to_string()
}

pub fn format_footprint_line(bytes: u64) -> String {
    let mb = bytes / (1024 * 1024);
    format!("footprint {} MB", mb)
}

/// Rate-limit decision: a kind may be logged at most once per `gap_ms`.
pub fn should_log(now: i64, last_logged_at: i64, gap_ms: i64) -> bool {
    last_logged_at == 0 || now - last_logged_at >= gap_ms
}

fn append_line(dir: &Path, human: &str, kind: &str) -> Result<(), String> {
    std::fs::create_dir_all(dir).map_err(|e| format!("cannot create crash log dir: {e}"))?;
    let log_path = dir.join("crash.log");
    let jsonl_path = dir.join("crash-events.jsonl");

    // Human-readable log: append one line, never rewrite history.
    {
        use std::io::Write;
        let mut file = std::fs::OpenOptions::new()
            .create(true)
            .append(true)
            .open(&log_path)
            .map_err(|e| format!("crash.log open failed: {e}"))?;
        writeln!(file, "{human}").map_err(|e| format!("crash.log write failed: {e}"))?;
    }
    crate::data_permissions::secure_file(&log_path);

    // Structured log for machine consumption.
    {
        use std::io::Write;
        let event = serde_json::json!({
            "ts": now_millis(),
            "kind": kind,
            "message": human,
        });
        let mut file = std::fs::OpenOptions::new()
            .create(true)
            .append(true)
            .open(&jsonl_path)
            .map_err(|e| format!("crash-events.jsonl open failed: {e}"))?;
        writeln!(file, "{}", event).map_err(|e| format!("crash-events.jsonl write failed: {e}"))?;
    }
    crate::data_permissions::secure_file(&jsonl_path);
    Ok(())
}

/// Append a main-thread stall event, respecting the rate limit.
pub fn log_stall(dir: &Path, waited_secs: i64) -> Result<bool, String> {
    let now = now_millis();
    if !should_log(now, LAST_STALL_LOG.load(Ordering::SeqCst), EVENT_MIN_GAP_MS) {
        return Ok(false);
    }
    append_line(dir, &format_stall_line(waited_secs), "main_thread_stalled")?;
    LAST_STALL_LOG.store(now, Ordering::SeqCst);
    Ok(true)
}

pub fn log_webcontent_terminated(dir: &Path) -> Result<bool, String> {
    let now = now_millis();
    if !should_log(
        now,
        LAST_TERMINATED_LOG.load(Ordering::SeqCst),
        EVENT_MIN_GAP_MS,
    ) {
        return Ok(false);
    }
    append_line(dir, &format_terminated_line(), "webcontent_terminated")?;
    LAST_TERMINATED_LOG.store(now, Ordering::SeqCst);
    Ok(true)
}

pub fn log_footprint(dir: &Path, bytes: u64) -> Result<bool, String> {
    let now = now_millis();
    if !should_log(
        now,
        LAST_FOOTPRINT_LOG.load(Ordering::SeqCst),
        EVENT_MIN_GAP_MS,
    ) {
        return Ok(false);
    }
    append_line(dir, &format_footprint_line(bytes), "footprint")?;
    LAST_FOOTPRINT_LOG.store(now, Ordering::SeqCst);
    Ok(true)
}

fn crash_dir() -> Result<PathBuf, String> {
    crate::mcp::app_dir()
}

/// Peak resident set size of this process, in bytes. Used for the `footprint N MB`
/// line. `getrusage` is portable on unix (macOS reports bytes, Linux kilobytes) and
/// covers every platform the app runs on, unlike the Chromium-only `performance.memory`.
pub fn resident_bytes() -> u64 {
    #[cfg(unix)]
    {
        // SAFETY: getrusage only writes into the provided struct.
        let mut usage: libc::rusage = unsafe { std::mem::zeroed() };
        if unsafe { libc::getrusage(libc::RUSAGE_SELF, &mut usage) } == 0 {
            let raw = usage.ru_maxrss as u64;
            #[cfg(target_os = "macos")]
            {
                return raw; // macOS: bytes
            }
            #[cfg(not(target_os = "macos"))]
            {
                return raw.saturating_mul(1024); // Linux/BSD: KB
            }
        }
        0
    }
    #[cfg(not(unix))]
    {
        0
    }
}

/// Background loop: check the heartbeat and record a stall once per freeze; also
/// sample the process footprint periodically so memory pressure leaves a trace.
pub fn spawn_watchdog() {
    let Ok(dir) = crash_dir() else {
        return;
    };
    std::thread::spawn(move || {
        let mut ticks: u64 = 0;
        loop {
            std::thread::sleep(std::time::Duration::from_millis(CHECK_INTERVAL_MS));
            ticks = ticks.wrapping_add(1);
            let now = now_millis();
            let last = LAST_BEAT_MS.load(Ordering::SeqCst);
            let reported = STALL_REPORTED.load(Ordering::SeqCst);
            if let Some(waited) = stall_tick(now, last, reported, STALL_THRESHOLD_MS) {
                // Set the flag before writing so a slow disk can't cause a double log.
                STALL_REPORTED.store(true, Ordering::SeqCst);
                let _ = log_stall(&dir, waited);
            }
            // Roughly every 5 minutes (150 * 2s) sample the footprint.
            if ticks % 150 == 0 {
                let bytes = resident_bytes();
                if bytes > 0 {
                    let _ = log_footprint(&dir, bytes);
                }
            }
        }
    });
}

#[tauri::command]
pub fn watchdog_beat() {
    beat();
}

#[tauri::command]
pub fn watchdog_webcontent_terminated() -> Result<bool, String> {
    let dir = crash_dir()?;
    log_webcontent_terminated(&dir)
}

#[tauri::command]
pub fn watchdog_footprint(bytes: u64) -> Result<bool, String> {
    let dir = crash_dir()?;
    log_footprint(&dir, bytes)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn temp_dir(tag: &str) -> PathBuf {
        let dir = std::env::temp_dir().join(format!(
            "ol-watchdog-{tag}-{}-{}",
            std::process::id(),
            now_millis()
        ));
        let _ = std::fs::remove_dir_all(&dir);
        dir
    }

    #[test]
    fn stall_tick_only_fires_after_threshold_and_once() {
        assert_eq!(stall_tick(10_000, 0, false, 8_000), None); // no heartbeat yet
        assert_eq!(stall_tick(10_000, 5_000, false, 8_000), None); // 5s < 8s
        assert_eq!(stall_tick(13_500, 5_000, false, 8_000), Some(8)); // 8.5s → 8
        assert_eq!(stall_tick(13_500, 5_000, true, 8_000), None); // already reported
    }

    #[test]
    fn formats_match_the_observed_mdo_lines() {
        assert_eq!(format_stall_line(8), "HOST MAIN THREAD STALLED waited 8s");
        assert_eq!(format_stall_line(0), "HOST MAIN THREAD STALLED waited 1s");
        assert_eq!(
            format_terminated_line(),
            "WEB CONTENT PROCESS TERMINATED → 已重新载入"
        );
        assert_eq!(format_footprint_line(828 * 1024 * 1024), "footprint 828 MB");
    }

    #[test]
    fn should_log_rate_limits_identical_events() {
        assert!(should_log(1_000, 0, 60_000));
        assert!(!should_log(1_000, 500, 60_000));
        assert!(should_log(70_000, 500, 60_000));
    }

    #[test]
    fn append_writes_both_human_and_jsonl() {
        let dir = temp_dir("append");
        append_line(&dir, "footprint 828 MB", "footprint").unwrap();
        let log = std::fs::read_to_string(dir.join("crash.log")).unwrap();
        assert!(log.contains("footprint 828 MB"));
        let jsonl = std::fs::read_to_string(dir.join("crash-events.jsonl")).unwrap();
        assert!(jsonl.contains("\"kind\":\"footprint\""), "{jsonl}");
        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            let mode = std::fs::metadata(dir.join("crash.log"))
                .unwrap()
                .permissions()
                .mode()
                & 0o777;
            assert_eq!(mode, 0o600, "crash.log must be 0600, got {mode:o}");
        }
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    #[cfg(unix)]
    fn resident_bytes_reports_positive() {
        assert!(resident_bytes() > 0, "getrusage should report a positive RSS");
    }

    #[test]
    fn log_events_write_and_rate_limit() {
        // Each test run is its own process slot; reset the per-kind clocks so the
        // first call logs and the immediate second call is dropped.
        LAST_STALL_LOG.store(0, Ordering::SeqCst);
        LAST_TERMINATED_LOG.store(0, Ordering::SeqCst);
        LAST_FOOTPRINT_LOG.store(0, Ordering::SeqCst);

        let dir = temp_dir("events");
        assert!(log_stall(&dir, 8).unwrap());
        assert!(!log_stall(&dir, 9).unwrap(), "second stall within gap must drop");
        assert!(log_webcontent_terminated(&dir).unwrap());
        assert!(log_footprint(&dir, 100 * 1024 * 1024).unwrap());

        let log = std::fs::read_to_string(dir.join("crash.log")).unwrap();
        assert!(log.contains("HOST MAIN THREAD STALLED waited 8s"), "{log}");
        assert!(log.contains("WEB CONTENT PROCESS TERMINATED"), "{log}");
        assert!(log.contains("footprint 100 MB"), "{log}");
        let _ = std::fs::remove_dir_all(&dir);
    }
}
