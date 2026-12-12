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

use std::collections::HashMap;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, AtomicI64, Ordering};
use std::sync::{Mutex, OnceLock};

/// A main thread that has not beaten for this long is considered stalled.
pub const STALL_THRESHOLD_MS: i64 = 8_000;
/// How often the watchdog thread checks.
pub const CHECK_INTERVAL_MS: u64 = 2_000;
/// Do not log the same kind of event more often than this.
pub const EVENT_MIN_GAP_MS: i64 = 60_000;
/// Sliding window for WebContent crash-storm detection per webview.
pub const WEBCONTENT_STORM_WINDOW_MS: i64 = 60_000;
/// Maximum auto-reloads allowed per webview inside `WEBCONTENT_STORM_WINDOW_MS`.
pub const WEBCONTENT_STORM_MAX_RELOADS: usize = 3;
/// Minimum interval between repeated storm-suppression log entries for the same webview.
pub const WEBCONTENT_STORM_LOG_GAP_MS: i64 = EVENT_MIN_GAP_MS;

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

/// Format a per-webview termination log line carrying the webview label and reload outcome.
pub fn format_terminated_event_line(
    label: &str,
    reloaded: bool,
    storm_suppressed: bool,
    reload_error: Option<&str>,
) -> String {
    if storm_suppressed {
        format!(
            "WEB CONTENT PROCESS TERMINATED → 已跳过重载（防崩溃风暴） (webview={label}, reload=suppressed)"
        )
    } else if reloaded {
        format!("WEB CONTENT PROCESS TERMINATED → 已重新载入 (webview={label}, reload=ok)")
    } else {
        let err = reload_error.unwrap_or("unknown");
        format!(
            "WEB CONTENT PROCESS TERMINATED → 已重新载入 (webview={label}, reload=failed: {err})"
        )
    }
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
    append_event(dir, now_millis(), human, kind, None)
}

fn append_event(
    dir: &Path,
    ts_ms: i64,
    human: &str,
    kind: &str,
    extra_fields: Option<serde_json::Map<String, serde_json::Value>>,
) -> Result<(), String> {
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
        let mut obj = serde_json::Map::new();
        obj.insert("ts".to_string(), serde_json::json!(ts_ms));
        obj.insert("kind".to_string(), serde_json::json!(kind));
        obj.insert("message".to_string(), serde_json::json!(human));
        if let Some(extra) = extra_fields {
            for (k, v) in extra {
                obj.insert(k, v);
            }
        }
        let event = serde_json::Value::Object(obj);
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

/// Write a WebContent process termination event for a specific webview to `crash.log`
/// and `crash-events.jsonl`. Rate-limiting is enforced by `WebcontentTerminationGuard`
/// per webview label so independent windows never silence each other.
pub fn log_webcontent_terminated_event(
    dir: &Path,
    ts_ms: i64,
    label: &str,
    reloaded: bool,
    storm_suppressed: bool,
    reload_error: Option<&str>,
) -> Result<(), String> {
    let human = format_terminated_event_line(label, reloaded, storm_suppressed, reload_error);
    let mut extra = serde_json::Map::new();
    extra.insert("webview".to_string(), serde_json::json!(label));
    extra.insert("reloaded".to_string(), serde_json::json!(reloaded));
    extra.insert(
        "storm_suppressed".to_string(),
        serde_json::json!(storm_suppressed),
    );
    if let Some(err) = reload_error {
        extra.insert("error".to_string(), serde_json::json!(err));
    }
    append_event(dir, ts_ms, &human, "webcontent_terminated", Some(extra))
}

/// Minimal abstraction over a Tauri `Webview` so termination recovery can be unit-tested
/// without spawning a native WKWebView.
pub trait TerminatedWebview {
    fn label(&self) -> &str;
    fn reload(&self) -> Result<(), String>;
}

impl<R: tauri::Runtime> TerminatedWebview for tauri::Webview<R> {
    fn label(&self) -> &str {
        tauri::Webview::label(self)
    }

    fn reload(&self) -> Result<(), String> {
        tauri::Webview::reload(self).map_err(|e| e.to_string())
    }
}

#[derive(Debug, Clone, Default)]
pub struct WebcontentCrashHistory {
    reload_timestamps: Vec<i64>,
    last_storm_log_at: Option<i64>,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum WebcontentTerminationDecision {
    Reload,
    SuppressStorm { should_log: bool },
}

/// Pure per-webview crash-storm decision: allows up to `max_reloads` within `window_ms`;
/// once exceeded, suppresses reload to break infinite crash/reload loops and rate-limits
/// suppression logs to at most once per `storm_log_gap_ms`.
pub fn evaluate_webcontent_termination(
    history: &mut WebcontentCrashHistory,
    now: i64,
    window_ms: i64,
    max_reloads: usize,
    storm_log_gap_ms: i64,
) -> WebcontentTerminationDecision {
    history
        .reload_timestamps
        .retain(|&ts| now.saturating_sub(ts) < window_ms);

    if history.reload_timestamps.len() < max_reloads {
        history.reload_timestamps.push(now);
        history.last_storm_log_at = None;
        WebcontentTerminationDecision::Reload
    } else {
        let should_log = history
            .last_storm_log_at
            .is_none_or(|last| now.saturating_sub(last) >= storm_log_gap_ms);
        if should_log {
            history.last_storm_log_at = Some(now);
        }
        WebcontentTerminationDecision::SuppressStorm { should_log }
    }
}

/// Per-webview isolation map: a crash storm in one window does not block recovery in another.
#[derive(Debug)]
pub struct WebcontentTerminationGuard {
    per_webview: HashMap<String, WebcontentCrashHistory>,
    window_ms: i64,
    max_reloads: usize,
    storm_log_gap_ms: i64,
}

impl WebcontentTerminationGuard {
    pub fn new(window_ms: i64, max_reloads: usize, storm_log_gap_ms: i64) -> Self {
        Self {
            per_webview: HashMap::new(),
            window_ms,
            max_reloads,
            storm_log_gap_ms,
        }
    }

    pub fn evaluate(&mut self, label: &str, now: i64) -> WebcontentTerminationDecision {
        let history = self.per_webview.entry(label.to_string()).or_default();
        evaluate_webcontent_termination(
            history,
            now,
            self.window_ms,
            self.max_reloads,
            self.storm_log_gap_ms,
        )
    }
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct WebcontentTerminationOutcome {
    pub label: String,
    pub reload_attempted: bool,
    pub reloaded: bool,
    pub storm_suppressed: bool,
    pub logged: bool,
    pub reload_error: Option<String>,
}

static WEBCONTENT_GUARD: OnceLock<Mutex<WebcontentTerminationGuard>> = OnceLock::new();

fn global_webcontent_guard() -> &'static Mutex<WebcontentTerminationGuard> {
    WEBCONTENT_GUARD.get_or_init(|| {
        Mutex::new(WebcontentTerminationGuard::new(
            WEBCONTENT_STORM_WINDOW_MS,
            WEBCONTENT_STORM_MAX_RELOADS,
            WEBCONTENT_STORM_LOG_GAP_MS,
        ))
    })
}

/// Core testable handler for `on_web_content_process_terminate`:
/// evaluates per-webview storm protection, reloads only the crashed `webview`,
/// and records the outcome to `crash.log` / `crash-events.jsonl` when `dir` is `Some`.
pub fn handle_webview_terminated_with<W: TerminatedWebview + ?Sized>(
    webview: &W,
    guard: &Mutex<WebcontentTerminationGuard>,
    dir: Option<&Path>,
    now: i64,
) -> WebcontentTerminationOutcome {
    let label = webview.label().to_string();
    let decision = {
        let mut locked = guard.lock().unwrap_or_else(|e| e.into_inner());
        locked.evaluate(&label, now)
    };

    match decision {
        WebcontentTerminationDecision::Reload => {
            let (reloaded, reload_error) = match webview.reload() {
                Ok(()) => (true, None),
                Err(err) => (false, Some(err)),
            };
            let logged = match dir {
                Some(d) => match log_webcontent_terminated_event(
                    d,
                    now,
                    &label,
                    reloaded,
                    false,
                    reload_error.as_deref(),
                ) {
                    Ok(()) => true,
                    Err(e) => {
                        elog!("[watchdog] failed to log webcontent termination: {e}");
                        false
                    }
                },
                None => false,
            };
            WebcontentTerminationOutcome {
                label,
                reload_attempted: true,
                reloaded,
                storm_suppressed: false,
                logged,
                reload_error,
            }
        }
        WebcontentTerminationDecision::SuppressStorm { should_log } => {
            let logged = if should_log {
                match dir {
                    Some(d) => {
                        match log_webcontent_terminated_event(d, now, &label, false, true, None) {
                            Ok(()) => true,
                            Err(e) => {
                                elog!("[watchdog] failed to log webcontent storm suppression: {e}");
                                false
                            }
                        }
                    }
                    None => false,
                }
            } else {
                false
            };
            WebcontentTerminationOutcome {
                label,
                reload_attempted: false,
                reloaded: false,
                storm_suppressed: true,
                logged,
                reload_error: None,
            }
        }
    }
}

/// Entry point invoked from Tauri's `on_web_content_process_terminate` callback.
#[cfg_attr(not(any(target_os = "macos", target_os = "ios")), allow(dead_code))]
pub fn handle_webview_terminated<R: tauri::Runtime>(webview: &tauri::Webview<R>) {
    let dir = crash_dir().ok();
    let outcome = handle_webview_terminated_with(
        webview,
        global_webcontent_guard(),
        dir.as_deref(),
        now_millis(),
    );
    if let Some(ref err) = outcome.reload_error {
        elog!("[watchdog] webview '{}' reload failed: {err}", outcome.label);
    } else if outcome.storm_suppressed {
        elog!(
            "[watchdog] webview '{}' hit crash storm protection; reload suppressed",
            outcome.label
        );
    }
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

    struct FakeWebview {
        label: String,
        reloads: std::sync::atomic::AtomicUsize,
        fail_with: Option<String>,
    }

    impl FakeWebview {
        fn new(label: &str) -> Self {
            Self {
                label: label.to_string(),
                reloads: std::sync::atomic::AtomicUsize::new(0),
                fail_with: None,
            }
        }

        fn failing(label: &str, err: &str) -> Self {
            Self {
                label: label.to_string(),
                reloads: std::sync::atomic::AtomicUsize::new(0),
                fail_with: Some(err.to_string()),
            }
        }

        fn reload_count(&self) -> usize {
            self.reloads.load(Ordering::SeqCst)
        }
    }

    impl TerminatedWebview for FakeWebview {
        fn label(&self) -> &str {
            &self.label
        }

        fn reload(&self) -> Result<(), String> {
            self.reloads.fetch_add(1, Ordering::SeqCst);
            if let Some(ref err) = self.fail_with {
                Err(err.clone())
            } else {
                Ok(())
            }
        }
    }

    #[test]
    fn lib_rs_wires_on_web_content_process_terminate_to_watchdog() {
        let lib_code: String = include_str!("lib.rs")
            .lines()
            .map(|line| line.split("//").next().unwrap_or(""))
            .collect::<Vec<_>>()
            .join("\n");
        let compact: String = lib_code.chars().filter(|c| !c.is_whitespace()).collect();
        assert!(
            compact.contains("#[cfg(any(target_os=\"macos\",target_os=\"ios\"))]"),
            "lib.rs 必须在 macOS/iOS cfg 下注册 on_web_content_process_terminate"
        );
        assert!(
            compact.contains(".on_web_content_process_terminate(|webview|watchdog::handle_webview_terminated(webview))")
                || compact.contains(".on_web_content_process_terminate(|webview|{watchdog::handle_webview_terminated(webview);})"),
            "lib.rs 必须把 on_web_content_process_terminate 接入 watchdog::handle_webview_terminated"
        );
    }

    #[test]
    fn webcontent_termination_reloads_only_crashed_webview_and_logs() {
        let dir = temp_dir("wc-single");
        let guard = std::sync::Mutex::new(WebcontentTerminationGuard::new(60_000, 3, 60_000));
        let main = FakeWebview::new("main");
        let preview = FakeWebview::new("preview");

        let outcome = handle_webview_terminated_with(&main, &guard, Some(&dir), 1_000);
        assert_eq!(outcome.label, "main");
        assert!(outcome.reload_attempted);
        assert!(outcome.reloaded);
        assert!(!outcome.storm_suppressed);
        assert!(outcome.logged);
        assert_eq!(outcome.reload_error, None);
        assert_eq!(main.reload_count(), 1);
        assert_eq!(preview.reload_count(), 0);

        let log = std::fs::read_to_string(dir.join("crash.log")).unwrap();
        assert!(
            log.contains("WEB CONTENT PROCESS TERMINATED → 已重新载入"),
            "{log}"
        );
        assert!(log.contains("webview=main"), "{log}");
        assert!(log.contains("reload=ok"), "{log}");

        let jsonl = std::fs::read_to_string(dir.join("crash-events.jsonl")).unwrap();
        let val: serde_json::Value = serde_json::from_str(jsonl.trim()).unwrap();
        assert_eq!(val["kind"], "webcontent_terminated");
        assert_eq!(val["webview"], "main");
        assert_eq!(val["reloaded"], true);
        assert_eq!(val["storm_suppressed"], false);
        assert!(val["message"]
            .as_str()
            .unwrap()
            .contains("WEB CONTENT PROCESS TERMINATED → 已重新载入"));

        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            let mode = std::fs::metadata(dir.join("crash-events.jsonl"))
                .unwrap()
                .permissions()
                .mode()
                & 0o777;
            assert_eq!(mode, 0o600);
        }

        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn webcontent_termination_logs_reload_failure_without_panicking() {
        let dir = temp_dir("wc-fail");
        let guard = std::sync::Mutex::new(WebcontentTerminationGuard::new(60_000, 3, 60_000));
        let secondary = FakeWebview::failing("secondary", "ipc closed");

        let outcome = handle_webview_terminated_with(&secondary, &guard, Some(&dir), 2_000);
        assert!(outcome.reload_attempted);
        assert!(!outcome.reloaded);
        assert!(!outcome.storm_suppressed);
        assert!(outcome.logged);
        assert_eq!(outcome.reload_error.as_deref(), Some("ipc closed"));
        assert_eq!(secondary.reload_count(), 1);

        let log = std::fs::read_to_string(dir.join("crash.log")).unwrap();
        assert!(
            log.contains("WEB CONTENT PROCESS TERMINATED → 已重新载入"),
            "{log}"
        );
        assert!(log.contains("webview=secondary"), "{log}");
        assert!(log.contains("reload=failed"), "{log}");
        assert!(log.contains("ipc closed"), "{log}");

        let jsonl = std::fs::read_to_string(dir.join("crash-events.jsonl")).unwrap();
        let val: serde_json::Value = serde_json::from_str(jsonl.trim()).unwrap();
        assert_eq!(val["webview"], "secondary");
        assert_eq!(val["reloaded"], false);
        assert_eq!(val["storm_suppressed"], false);
        assert_eq!(val["error"], "ipc closed");

        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn webcontent_storm_guard_breaks_infinite_reload_loop_and_recovers() {
        let dir = temp_dir("wc-storm");
        let guard = std::sync::Mutex::new(WebcontentTerminationGuard::new(60_000, 3, 60_000));
        let main = FakeWebview::new("main");

        for ts in [1_000, 2_000, 3_000] {
            let o = handle_webview_terminated_with(&main, &guard, Some(&dir), ts);
            assert!(o.reloaded, "crash at {ts} should reload");
            assert!(!o.storm_suppressed);
        }
        assert_eq!(main.reload_count(), 3);

        // 4th crash within 60s trips the breaker: no reload, logged once.
        let o4 = handle_webview_terminated_with(&main, &guard, Some(&dir), 4_000);
        assert!(!o4.reload_attempted);
        assert!(!o4.reloaded);
        assert!(o4.storm_suppressed);
        assert!(o4.logged);
        assert_eq!(main.reload_count(), 3);

        // 5th crash immediately after: still suppressed, storm log rate-limited.
        let o5 = handle_webview_terminated_with(&main, &guard, Some(&dir), 5_000);
        assert!(!o5.reload_attempted);
        assert!(!o5.reloaded);
        assert!(o5.storm_suppressed);
        assert!(!o5.logged);
        assert_eq!(main.reload_count(), 3);

        // Once the 60s window expires, recovery reload is allowed again.
        let o6 = handle_webview_terminated_with(&main, &guard, Some(&dir), 65_000);
        assert!(o6.reload_attempted);
        assert!(o6.reloaded);
        assert!(!o6.storm_suppressed);
        assert!(o6.logged);
        assert_eq!(main.reload_count(), 4);

        let jsonl = std::fs::read_to_string(dir.join("crash-events.jsonl")).unwrap();
        let lines: Vec<serde_json::Value> = jsonl
            .lines()
            .map(|l| serde_json::from_str(l).unwrap())
            .collect();
        // 3 reloads + 1 storm-suppressed log + 1 post-window reload = 5 log entries
        assert_eq!(lines.len(), 5, "{jsonl}");
        assert_eq!(lines[3]["storm_suppressed"], true);
        assert_eq!(lines[3]["reloaded"], false);
        assert_eq!(lines[3]["webview"], "main");

        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn webcontent_storm_guard_isolates_multiple_windows() {
        let dir = temp_dir("wc-multi");
        let guard = std::sync::Mutex::new(WebcontentTerminationGuard::new(60_000, 3, 60_000));
        let main = FakeWebview::new("main");
        let preview = FakeWebview::new("preview");

        for ts in [1_000, 2_000, 3_000] {
            assert!(handle_webview_terminated_with(&main, &guard, Some(&dir), ts).reloaded);
        }
        let main_suppressed = handle_webview_terminated_with(&main, &guard, Some(&dir), 4_000);
        assert!(main_suppressed.storm_suppressed);
        assert_eq!(main.reload_count(), 3);

        // Another window crashing must still recover independently.
        let preview_ok = handle_webview_terminated_with(&preview, &guard, Some(&dir), 4_500);
        assert!(preview_ok.reloaded);
        assert!(!preview_ok.storm_suppressed);
        assert_eq!(preview.reload_count(), 1);
        assert_eq!(main.reload_count(), 3);

        let _ = std::fs::remove_dir_all(&dir);
    }
}
