//! 用独立名额和临时目录验证真实命令的排队、停止与回收。
use super::{run_capture_queued, task_cancel_capture, tests::temp_root, TaskRunResult};
use std::future::Future;
use std::path::Path;
use std::sync::Arc;
use tokio::sync::Semaphore;
#[cfg(unix)]
use tokio::time::sleep;
use tokio::time::{timeout, Duration};

/// 在返回前复制路径与命令，让测试可以自行选择轮询或并发运行。
fn run_test_capture(
    slots: &Arc<Semaphore>,
    root: &Path,
    command: &str,
    seconds: Option<u64>,
    id: Option<u64>,
) -> impl Future<Output = Result<TaskRunResult, String>> + Send + 'static {
    run_capture_queued(
        slots.clone(), root.to_string_lossy().into_owned(), command.to_owned(),
        seconds, false, id, None, Default::default(), Vec::new(),
    )
}

/// 只查询测试启动的子进程。系统明确报告进程不存在才算退出，权限错误不算。
#[cfg(unix)]
pub(super) async fn wait_for_pid_exit(pid: i32) -> bool {
    timeout(Duration::from_secs(2), async {
        loop {
            if unsafe { libc::kill(pid, 0) } == -1
                && std::io::Error::last_os_error().raw_os_error() == Some(libc::ESRCH)
            {
                break;
            }
            sleep(Duration::from_millis(20)).await;
        }
    }).await.is_ok()
}

/// 通过实际执行回执核对边界，避免只验证页面传入的参数。
#[cfg(unix)]
#[tokio::test]
async fn capture_deadline_limits_and_short_timeout() {
    let root = temp_root("capture-deadline");
    let slots = Arc::new(Semaphore::new(1));
    for (request, id, expected) in [
        (None, Some(9_001_384), 600),
        (Some(7200), None, 600),
        (Some(7200), Some(0), 600),
        (Some(7201), Some(9_001_384), 7200),
        (Some(60), Some(9_001_384), 60),
        (Some(0), Some(9_001_384), 1),
    ] {
        let result = run_test_capture(&slots, &root, "echo ready", request, id).await.unwrap();
        assert_eq!(result.code, 0);
        assert_eq!(result.effective_timeout_secs, expected);
    }
    let short = run_test_capture(
        &slots, &root, "echo before-timeout; (sleep 2; echo leaked > orphan) & wait",
        Some(1), Some(9_001_384),
    ).await.unwrap();
    assert!(short.timed_out && !short.cancelled && short.code != 0, "{short:?}");
    assert!(short.stdout.contains("before-timeout"));
    assert!(!task_cancel_capture(9_001_384));
    // 等过子进程原定的写入时间，避免漏掉迟到写入。
    sleep(Duration::from_millis(1250)).await;
    assert!(!root.join("orphan").exists());
    std::fs::remove_dir_all(root).unwrap();
}

#[tokio::test]
async fn queued_capture_cancel_never_starts_the_command() {
    let root = temp_root("cancel-queued");
    let slots = Arc::new(Semaphore::new(1));
    let occupied = slots.clone().acquire_owned().await.unwrap();
    let id = 9_001_381;
    let command = run_test_capture(&slots, &root, "echo ran > unexpected.txt", Some(5), Some(id));
    tokio::pin!(command);
    assert!(futures_util::poll!(&mut command).is_pending());
    let hit = task_cancel_capture(id);
    let result = timeout(Duration::from_secs(2), command)
        .await
        .expect("排队取消不能等其他命令先结束")
        .unwrap();
    drop(occupied);
    let started = root.join("unexpected.txt").exists();
    std::fs::remove_dir_all(root).unwrap();
    assert!(hit && result.cancelled && !started,
        "cancel hit={hit}, cancelled={}, marker={started}", result.cancelled);
    assert!(!result.timed_out);
    assert!(!task_cancel_capture(id));
    assert_eq!(slots.available_permits(), 1);
}

/// 取消先于 Rust 登记到达时，登记本身必须看到已取消，且不占用名额、不启动命令。
#[tokio::test]
async fn pre_registration_cancel_never_starts_the_command() {
    let root = temp_root("cancel-before-registration");
    let slots = Arc::new(Semaphore::new(1));
    let id = 9_001_386;
    let accepted = task_cancel_capture(id);
    let result = run_test_capture(
        &slots,
        &root,
        "echo ran > unexpected.txt",
        Some(5),
        Some(id),
    )
    .await
    .unwrap();
    let started = root.join("unexpected.txt").exists();
    std::fs::remove_dir_all(root).unwrap();
    assert!(
        accepted && result.cancelled && !result.timed_out && !started,
        "accepted={accepted}, result={result:?}, marker={started}"
    );
    assert!(!task_cancel_capture(id));
    assert_eq!(slots.available_permits(), 1);
}

/// 同号请求不得执行第二次，也不能在返回时注销第一条仍在运行的命令。
#[cfg(unix)]
#[tokio::test]
async fn duplicate_capture_preserves_original_and_allows_reuse_after_exit() {
    let root = temp_root("duplicate-capture");
    let slots = Arc::new(Semaphore::new(2));
    let id = 9_001_385;
    let run = |line: &str| run_test_capture(&slots, &root, line, Some(8), Some(id));
    let first = tokio::spawn(run(
        "echo ready > started; while [ ! -f release ]; do sleep 0.05; done; echo ran > late"
    ));
    timeout(Duration::from_secs(4), async {
        while !root.join("started").exists() {
            assert!(!first.is_finished(), "原命令未启动");
            sleep(Duration::from_millis(20)).await;
        }
    }).await.expect("未等到原命令启动");
    let duplicate = run("echo duplicate > duplicate").await;
    let hit = task_cancel_capture(id);
    // 旧实现丢失登记时也要让第一条命令正常退出，再检查两条命令的落盘结果。
    if !hit { std::fs::write(root.join("release"), b"ok").unwrap(); }
    let stopped = first.await.unwrap().unwrap();
    let duplicate_write = root.join("duplicate").exists();
    let late = root.join("late").exists();
    let cleaned = !task_cancel_capture(id);
    let reused = run("echo reused").await.unwrap();
    std::fs::remove_dir_all(root).unwrap();
    assert!(matches!(&duplicate, Err(reason) if reason.starts_with("CAPTURE_ID_IN_USE"))
        && !duplicate_write && hit && stopped.cancelled && !stopped.timed_out && !late,
        "duplicate={duplicate:?}, duplicate_write={duplicate_write}, hit={hit}, cancelled={}, late={late}", stopped.cancelled);
    assert!(cleaned && reused.code == 0 && reused.stdout.contains("reused"));
    assert!(!task_cancel_capture(id));
    assert_eq!(slots.available_permits(), 2);
}

/// 两条命令都启动后只停第一条。子进程和另一条命令各有自己的落盘信号。
#[cfg(unix)]
#[tokio::test]
async fn capture_cancel_stops_child_and_preserves_peer() {
    let root = temp_root("cancel-peer");
    let slots = Arc::new(Semaphore::new(2));
    let launch = |id, line: &str| tokio::spawn(run_test_capture(&slots, &root, line, Some(10), Some(id)));
    let first = launch(9_001_382, concat!(
        "echo before-cancel; ",
        "sh -c 'echo $$ > child.pid; while [ ! -f release ]; do sleep 0.05; done; echo leaked > orphan' & wait"
    ));
    let peer = launch(9_001_383, "echo ready > peer; while [ ! -f release ]; do sleep 0.05; done; echo peer-finished");
    let child = timeout(Duration::from_secs(5), async {
        loop {
            let pid = std::fs::read_to_string(root.join("child.pid")).ok()
                .and_then(|s| s.trim().parse::<i32>().ok()).filter(|&pid| pid > 1);
            if let Some(pid) = pid.filter(|_| root.join("peer").exists()) { break pid; }
            sleep(Duration::from_millis(20)).await;
        }
    }).await.expect("两条命令均应进入执行阶段");
    let hit = task_cancel_capture(9_001_382);
    let stopped = first.await.unwrap().unwrap();
    std::fs::write(root.join("release"), b"ok").unwrap();
    let other = peer.await.unwrap().unwrap();
    let gone = wait_for_pid_exit(child).await;
    let orphan = root.join("orphan").exists();
    std::fs::remove_dir_all(root).unwrap();
    assert!(hit && stopped.cancelled && !stopped.timed_out, "{stopped:?}");
    assert!(stopped.stdout.contains("before-cancel"));
    assert!(gone && !orphan, "child gone={gone}, orphan write={orphan}");
    assert!(!other.cancelled && other.code == 0 && other.stdout.contains("peer-finished"));
    assert!(!task_cancel_capture(9_001_382) && !task_cancel_capture(9_001_383));
    assert_eq!(slots.available_permits(), 2);
}

#[cfg(target_os = "macos")]
#[tokio::test]
async fn seatbelt_capture_reports_changed_targets() {
    if super::tests::skip_if_nested_seatbelt_blocks_sandbox() { return; }
    let dir = temp_root("seatbelt-targets");
    std::fs::create_dir_all(dir.join("docs")).unwrap();
    std::fs::write(dir.join("docs/same"), "same").unwrap();
    let result = run_capture_queued(
        Arc::new(Semaphore::new(1)), dir.to_string_lossy().into_owned(),
        "printf ok > docs/out".into(), Some(10), true, Some(19987011), None,
        crate::sandbox::SandboxOptions { write_scope: Some(vec!["docs".into()]), ..Default::default() },
        vec!["docs/out".into(), "docs/same".into()],
    ).await.unwrap();
    assert_eq!(result.code, 0, "{}", result.stderr);
    assert_eq!(result.sandbox, "seatbelt");
    assert_eq!(result.target_changes.unwrap(), ["docs/out"]);
}
