//! 排队前登记，直到执行线程结束才归还编号和并发名额。
use super::{task_run_capture_inner_with_opts, CaptureLive, TaskDiagnostics, TaskRunResult, TASK_TIMEOUT_SECS};
use std::collections::HashMap;
use std::sync::{Arc, LazyLock, Mutex};
use std::time::{Duration, Instant};
use tokio::sync::Semaphore;
use tokio_util::sync::CancellationToken;

/// 正式聊天页传入前台等待及转后台的总时限，主动后台最长两小时。
pub(super) const AGENT_CAPTURE_MAX_SECS: u64 = 7200;
/// 取消可能先于 `task_run_capture` 在 Rust 侧登记到达。待取消标记只需覆盖 IPC 排序窗口，
/// 过期后清理，避免未真正发起的取消长期占用内存或误伤很久以后复用的编号。
const PENDING_CANCEL_TTL: Duration = Duration::from_secs(60);
/// 已结束编号保留一小段时间，用来区分“取消先到”与“任务已经结束后的迟到取消”。
const ENDED_CAPTURE_TTL: Duration = Duration::from_secs(600);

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

enum CaptureState {
    Active(CaptureEntry),
    /// 取消先于登记到达；下一次 `CaptureRegistration::new` 必须原子消费并取消该命令。
    PendingCancel(Instant),
    /// 任务已退出。迟到取消必须返回 false，不能留下会污染同号新任务的待取消标记。
    Ended(Instant),
}

#[derive(Default)]
struct CaptureRegistry {
    entries: HashMap<u64, CaptureState>,
}

impl CaptureRegistry {
    fn prune(&mut self, now: Instant) {
        self.entries.retain(|_, state| match state {
            CaptureState::Active(_) => true,
            CaptureState::PendingCancel(created) => {
                now.saturating_duration_since(*created) < PENDING_CANCEL_TTL
            }
            CaptureState::Ended(ended) => {
                now.saturating_duration_since(*ended) < ENDED_CAPTURE_TTL
            }
        });
    }
}

static CAPTURES: LazyLock<Mutex<CaptureRegistry>> =
    LazyLock::new(|| Mutex::new(CaptureRegistry::default()));

/// 每次成功登记独占一个活跃状态；退出（含排队取消和启动失败）时原子转为已结束。
pub(super) struct CaptureRegistration {
    id: Option<u64>,
    token: CancellationToken,
}

impl CaptureRegistration {
    /// 在同一把锁内判重、消费待取消标记并登记，避免同号请求抢走原命令的停止信号。
    pub(super) fn new(id: Option<u64>) -> Result<Self, String> {
        let token = CancellationToken::new();
        if let Some(id) = id {
            let now = Instant::now();
            let mut registrations = CAPTURES.lock()
                .map_err(|_| "CAPTURE_REGISTRY_UNAVAILABLE: 无法登记命令，未执行")?;
            registrations.prune(now);
            if matches!(
                registrations.entries.get(&id),
                Some(CaptureState::Active(_))
            ) {
                return Err("CAPTURE_ID_IN_USE: 同编号命令仍在排队或执行，已拒绝重复请求".into());
            }
            if matches!(
                registrations.entries.get(&id),
                Some(CaptureState::PendingCancel(_))
            ) {
                token.cancel();
            }
            let started_ms = std::time::SystemTime::now()
                .duration_since(std::time::UNIX_EPOCH)
                .map(|d| d.as_millis() as u64)
                .unwrap_or(0);
            registrations.entries.insert(
                id,
                CaptureState::Active(CaptureEntry {
                    token: token.clone(),
                    started_ms,
                }),
            );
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
                let now = Instant::now();
                registrations.prune(now);
                if matches!(
                    registrations.entries.get(&id),
                    Some(CaptureState::Active(_))
                ) {
                    registrations.entries.insert(id, CaptureState::Ended(now));
                }
            }
        }
    }
}

/// 接受取消请求：命中活跃命令时立即置位；尚未登记时留下待取消标记，由下一次同号登记原子消费。
/// 任务已经结束时返回 false，且不得留下待取消标记污染后续同号复用。
/// 进程回收与输出收集仍由执行线程负责。
pub(super) fn cancel(id: u64) -> bool {
    let now = Instant::now();
    let Ok(mut registrations) = CAPTURES.lock() else { return false };
    registrations.prune(now);
    if let Some(state) = registrations.entries.get_mut(&id) {
        return match state {
            CaptureState::Active(entry) => {
                entry.token.cancel();
                true
            }
            CaptureState::PendingCancel(_) => true,
            CaptureState::Ended(_) => false,
        };
    }
    registrations
        .entries
        .insert(id, CaptureState::PendingCancel(now));
    true
}

/// 页面重载时兼容按登记时间和时间戳编号两种截止条件。
pub(super) fn cancel_stale(through: u64) -> usize {
    let now = Instant::now();
    let Ok(mut registrations) = CAPTURES.lock() else { return 0 };
    registrations.prune(now);
    let mut cancelled = 0;
    for (&id, state) in registrations.entries.iter_mut() {
        if let CaptureState::Active(entry) = state {
            if entry.started_ms <= through || id <= through {
                entry.token.cancel();
                cancelled += 1;
            }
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
    write_targets: Vec<String>,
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
        task_run_capture_inner_with_opts(cwd, command, timeout_secs, sandbox, registration, live, opts, &write_targets)
    })
    .await
    .map_err(|e| format!("task thread join failed: {e}"))?
}

/// 未创建进程，不能把停止伪装成正常退出、超时或沙箱失败。
pub(super) fn cancelled_before_spawn() -> TaskRunResult {
    TaskRunResult {
        #[cfg(test)]
        effective_timeout_secs: 0,
        target_changes: None,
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
