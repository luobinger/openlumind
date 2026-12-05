//! OpenLumind ext7 — mdo 0.14.31 Agent-mode autonomous loop (official spec):
//! running/asleep/waiting/paused states, wake scheduling (1min..6h), Stop vs
//! Pause semantics, evidence-based progress. Pure state machine + tests.

use serde_json::{json, Value};

#[derive(Clone, Copy, PartialEq, Eq, Debug)]
pub enum AgentState { Running, Asleep, Waiting, Paused }
impl AgentState {
    pub fn as_str(&self) -> &'static str {
        match self { AgentState::Running => "running", AgentState::Asleep => "asleep",
                     AgentState::Waiting => "waiting", AgentState::Paused => "paused" }
    }
    pub fn parse(s: &str) -> Self {
        match s.trim().to_lowercase().as_str() {
            "running" => AgentState::Running, "waiting" => AgentState::Waiting,
            "paused" => AgentState::Paused, _ => AgentState::Asleep,
        }
    }
}

/// Clamp a proposed wake delay to the official [1min, 6h] window (seconds).
pub fn clamp_wake(seconds: i64) -> i64 { seconds.clamp(60, 6 * 3600) }

/// Backoff after repeated no-progress wake-ups: longer intervals, capped 6h.
pub fn no_progress_wake(streak: u32) -> i64 {
    let base = 60i64 * 2i64.saturating_pow(streak.min(6));
    clamp_wake(base)
}

/// Upstream error retries: 3 quick then 1/2/4/6 hours.
pub fn error_retry_delay(attempt: u32) -> i64 {
    match attempt {
        0..=2 => 60,
        3 => 3600,
        4 => 7200,
        5 => 14400,
        6 => 21600,
        _ => 21600,
    }
}

pub struct AgentLoop {
    pub state: AgentState,
    pub wake_at: Option<i64>,
    pub no_progress_streak: u32,
    pub progress: String,
    pub job: String,
    pub last_report: Option<i64>,
}

impl AgentLoop {
    pub fn new() -> Self { Self { state: AgentState::Asleep, wake_at: None,
        no_progress_streak: 0, progress: String::new(), job: String::new(), last_report: None } }

    pub fn turn_done(&mut self, now: i64, proposed: i64, progressed: bool) {
        self.no_progress_streak = if progressed { 0 } else { self.no_progress_streak.saturating_add(1) };
        let delay = if progressed { clamp_wake(proposed) } else { no_progress_wake(self.no_progress_streak) };
        self.wake_at = Some(now + delay);
        self.state = AgentState::Asleep;
    }

    /// Stop = only stop current turn; keep scheduled wake and tell when.
    pub fn stop(&mut self) -> Value {
        self.state = AgentState::Asleep;
        json!({"action":"stop","wake_at":self.wake_at,"note":"只停当前轮；真停用 Pause"})
    }

    /// Pause = stop for real; clear wake.
    pub fn pause(&mut self) -> Value {
        self.state = AgentState::Paused; self.wake_at = None;
        json!({"action":"pause","wake_at":null})
    }

    pub fn resume(&mut self, now: i64) {
        self.state = AgentState::Asleep; self.wake_at = Some(now + 60);
    }

    pub fn waiting_for_user(&mut self) { self.state = AgentState::Waiting; }

    /// Wake if scheduled and user is not typing/chatting.
    pub fn maybe_wake(&mut self, now: i64, user_busy: bool) -> bool {
        if user_busy || self.state != AgentState::Asleep { return false; }
        if self.wake_at.map(|t| now >= t).unwrap_or(false) {
            self.state = AgentState::Running; self.wake_at = None; true
        } else { false }
    }

    pub fn status(&self) -> Value {
        json!({"state":self.state.as_str(),"wake_at":self.wake_at,
               "no_progress_streak":self.no_progress_streak,"progress":self.progress,
               "job":self.job,"last_report":self.last_report})
    }
}


use std::sync::Mutex;
static AGENT: Mutex<Option<AgentLoop>> = Mutex::new(None);

#[tauri::command]
pub fn ol7_agent_status() -> Value {
    let g = AGENT.lock().unwrap_or_else(|e| e.into_inner());
    g.as_ref().map(|l| l.status()).unwrap_or_else(|| json!({"state":"asleep","wake_at":null,"no_progress_streak":0,"progress":"","job":"","last_report":null}))
}
#[tauri::command]
pub fn ol7_set_state(state: String) -> Value {
    let mut g = AGENT.lock().unwrap_or_else(|e| e.into_inner());
    let l = g.get_or_insert_with(AgentLoop::new);
    let st = AgentState::parse(&state);
    l.state = st;
    if st == AgentState::Paused { l.wake_at = None; }
    l.status()
}


/// ol7_tick: called by the front-end injection every few seconds. When the
/// scheduled wake time has passed and the user is not busy (chatting / typing),
/// transition Asleep -> Running and report it.
#[tauri::command]
pub fn ol7_tick(now_ms: i64, user_busy: bool) -> Value {
    let now_s = now_ms / 1000;
    let mut g = AGENT.lock().unwrap_or_else(|e| e.into_inner());
    let l = g.get_or_insert_with(AgentLoop::new);
    let woke = l.maybe_wake(now_s, user_busy);
    json!({"woke": woke, "state": l.state.as_str(), "wake_at": l.wake_at})
}

/// ol7_schedule: finish a turn, decide the next wake time.
#[tauri::command]
pub fn ol7_schedule(now_ms: i64, proposed_sec: i64, progressed: bool) -> Value {
    let now_s = now_ms / 1000;
    let mut g = AGENT.lock().unwrap_or_else(|e| e.into_inner());
    let l = g.get_or_insert_with(AgentLoop::new);
    l.turn_done(now_s, proposed_sec, progressed);
    l.status()
}

#[tauri::command]
pub fn ol7_set_job(job: String) -> Value {
    let mut g = AGENT.lock().unwrap_or_else(|e| e.into_inner());
    let l = g.get_or_insert_with(AgentLoop::new);
    l.job = job;
    l.status()
}

#[tauri::command] pub fn ol7_clamp_wake(s: i64) -> i64 { clamp_wake(s) }
#[tauri::command] pub fn ol7_no_progress_wake(streak: u32) -> i64 { no_progress_wake(streak) }
#[tauri::command] pub fn ol7_error_retry_delay(attempt: u32) -> i64 { error_retry_delay(attempt) }

#[cfg(test)]
mod tests {
    use super::*;
    #[test] fn state_parse() {
        assert_eq!(AgentState::parse("Running"), AgentState::Running);
        assert_eq!(AgentState::parse("weird"), AgentState::Asleep);
        assert_eq!(AgentState::Running.as_str(), "running");
    }
    #[test] fn wake_window() {
        assert_eq!(clamp_wake(10), 60);
        assert_eq!(clamp_wake(999999), 21600);
        assert_eq!(no_progress_wake(0), 60);
        assert_eq!(error_retry_delay(0), 60);
        assert_eq!(error_retry_delay(5), 14400);
        assert_eq!(error_retry_delay(6), 21600);
    }
    #[test] fn loop_lifecycle() {
        let mut l = AgentLoop::new();
        l.turn_done(1000, 120, true);
        assert_eq!(l.state, AgentState::Asleep); assert_eq!(l.wake_at, Some(1120));
        assert!(!l.maybe_wake(1100, false));
        assert!(l.maybe_wake(1120, false));  // user idle -> wakes
        assert_eq!(l.state, AgentState::Running);
        l.waiting_for_user();
        assert_eq!(l.status()["state"], "waiting");
        let s = l.stop(); assert_eq!(s["action"], "stop");
        let p = l.pause(); assert_eq!(p["action"], "pause"); assert_eq!(l.wake_at, None);
    }
    #[test] fn no_progress_backoff() {
        let mut l = AgentLoop::new();
        l.turn_done(0, 60, false);
        assert_eq!(l.no_progress_streak, 1);
        assert_eq!(l.wake_at, Some(120));
        l.turn_done(200, 60, true);
        assert_eq!(l.no_progress_streak, 0);
    }
}
