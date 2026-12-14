//! 排队前登记，直到执行线程结束才归还编号和并发名额。
use super::{task_run_capture_inner_with_opts, CaptureLive, TaskDiagnostics, TaskRunResult, TASK_TIMEOUT_SECS};
use std::collections::{hash_map::Entry, HashMap};
use std::sync::{Arc, LazyLock, Mutex};
use tokio::sync::Semaphore;
use tokio_util::sync::CancellationToken;

/// 正式聊天页传入前台等待及转后台的总时限，主动后台最长两小时。
pub(super) const AGENT_CAPTURE_MAX_SECS: u64 = 7200;

/// 交互输入通过独立探测窗口检测，不缩短用户明确请求的命令总时限。
pub(super) fn capture_timeout_secs(requested: Option<u64>, tracked: bool, _needs_stdin: bool) -> u64 {
    let limit = if tracked {
        AGENT_CAPTURE_MAX_SECS
    } else {
        TASK_TIMEOUT_SECS
    };
    requested.unwrap_or(TASK_TIMEOUT_SECS).clamp(1, limit)
}

struct CaptureEntry {
    token: CancellationToken,
    started_ms: u64,
}

static CAPTURES: LazyLock<Mutex<HashMap<u64, CaptureEntry>>> =
    LazyLock::new(|| Mutex::new(HashMap::new()));

/// 只有成功登记的调用能在退出时注销编号，包括排队取消和启动失败。
pub(super) struct CaptureRegistration {
    id: Option<u64>,
    token: CancellationToken,
}

impl CaptureRegistration {
    /// 在同一把锁内判重并登记，避免同号请求抢走原命令的停止信号。
    pub(super) fn new(id: Option<u64>) -> Result<Self, String> {
        let token = CancellationToken::new();
        if let Some(id) = id {
            let mut registrations = CAPTURES.lock()
                .map_err(|_| "CAPTURE_REGISTRY_UNAVAILABLE: 无法登记命令，未执行")?;
            let Entry::Vacant(slot) = registrations.entry(id) else {
                return Err("CAPTURE_ID_IN_USE: 同编号命令仍在排队或执行，已拒绝重复请求".into());
            };
            let started_ms = std::time::SystemTime::now()
                .duration_since(std::time::UNIX_EPOCH)
                .map(|d| d.as_millis() as u64)
                .unwrap_or(0);
            slot.insert(CaptureEntry { token: token.clone(), started_ms });
        }
        Ok(Self { id, token })
    }

    /// 零号可以登记和取消，但不享受后台命令的延长时限。
    pub(super) fn tracked(&self) -> bool {
        self.id.is_some_and(|id| id != 0)
    }

    pub(super) fn cancelled(&self) -> bool {
        self.token.is_cancelled()
    }
}

impl Drop for CaptureRegistration {
    fn drop(&mut self) {
        if let Some(id) = self.id {
            if let Ok(mut registrations) = CAPTURES.lock() {
                registrations.remove(&id);
            }
        }
    }
}

/// 只通知持有该编号的命令，进程回收与输出收集仍由执行线程负责。
pub(super) fn cancel(id: u64) -> bool {
    let Ok(registrations) = CAPTURES.lock() else { return false };
    let Some(entry) = registrations.get(&id) else { return false };
    entry.token.cancel();
    true
}

/// 页面重载时兼容按登记时间和时间戳编号两种截止条件。
pub(super) fn cancel_stale(through: u64) -> usize {
    let Ok(registrations) = CAPTURES.lock() else { return 0 };
    let mut cancelled = 0;
    for (&id, entry) in registrations.iter() {
        if entry.started_ms <= through || id <= through {
            entry.token.cancel();
            cancelled += 1;
        }
    }
    cancelled
}

pub(super) fn command_slots() -> Arc<Semaphore> {
    static SLOTS: LazyLock<Arc<Semaphore>> = LazyLock::new(|| Arc::new(Semaphore::new(6)));
    SLOTS.clone()
}

/// 排队和执行共用一份登记。测试可占用独立的信号量来控制排队顺序。
pub(super) async fn run_capture_queued(
    slots: Arc<Semaphore>,
    cwd: String,
    command: String,
    timeout_secs: Option<u64>,
    sandbox: bool,
    capture_id: Option<u64>,
    live: Option<CaptureLive>,
    opts: crate::sandbox::SandboxOptions,
) -> Result<TaskRunResult, String> {
    let registration = CaptureRegistration::new(capture_id)?;
    let permit = slots.acquire_owned();
    let slot = if capture_id.is_some() {
        tokio::select! {
            biased;
            _ = registration.token.cancelled() => return Ok(cancelled_before_spawn()),
            slot = permit => slot,
        }
    } else {
        permit.await
    }.map_err(|_| "command slots closed")?;

    // 调用方提前结束等待时，阻塞线程仍须持有名额，直至进程树回收完毕。
    tauri::async_runtime::spawn_blocking(move || {
        let _slot = slot;
        task_run_capture_inner_with_opts(cwd, command, timeout_secs, sandbox, registration, live, opts)
    })
    .await
    .map_err(|e| format!("task thread join failed: {e}"))?
}

/// 未创建进程，不能把停止伪装成正常退出、超时或沙箱失败。
pub(super) fn cancelled_before_spawn() -> TaskRunResult {
    TaskRunResult {
        #[cfg(test)]
        effective_timeout_secs: 0,
        spool_paths: Vec::new(),
        code: -1,
        stdout: String::new(),
        stderr: String::new(),
        combined: String::new(),
        stdout_bytes: 0,
        stderr_bytes: 0,
        truncated: false,
        timed_out: false,
        diagnostics: TaskDiagnostics {
            exit_code: None,
            signal: None,
            timed_out: false,
            cancelled: true,
            waiting_for_input: false,
            stdin_probe_secs: None,
            truncated: false,
            output_bytes: 0,
            read_error: None,
        },
        cancelled: true,
        sandbox: "none".into(),
        sandbox_denied: false,
        sandbox_broken: false,
    }
}
