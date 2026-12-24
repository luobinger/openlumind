// stdin 管道写端只留在桌面进程。SIGKILL 也会使读端收到 EOF。
// 监护进程在沙箱外，仅执行固定脚本；用户命令仍由原沙箱通过独立 argv 启动。
pub(super) fn guarded(program: &std::ffi::OsStr) -> std::process::Command {
    let mut cmd = crate::process_util::command("/bin/sh");
    cmd.env_remove("BASH_ENV").env_remove("ENV").args(["-c", r#"
exec 3<&0
( IFS= read -r line <&3 || kill -KILL "-$$" ) >/dev/null 2>&1 &
exec "$@" </dev/null 3<&-
"#, "capture-guard"]).arg(program);
    cmd
}

#[test]
fn eof_kills_grandchildren_before_delayed_write() {
    use std::{os::unix::process::CommandExt, process::Stdio, thread::sleep, time::Duration};
    let dir=std::env::temp_dir().join(uuid::Uuid::new_v4().to_string());
    std::fs::create_dir(&dir).unwrap();
    let mut child=guarded("/bin/sh".as_ref()).current_dir(&dir).process_group(0)
        .stdin(Stdio::piped()).args(["-c","(sleep 1; touch late) & touch ready; wait"]).spawn().unwrap();
    for _ in 0..100 {
        if dir.join("ready").exists() { break; }
        sleep(Duration::from_millis(10));
    }
    assert!(dir.join("ready").exists());
    drop(child.stdin.take());
    assert!(!child.wait().unwrap().success());
    sleep(Duration::from_millis(1100));
    assert!(!dir.join("late").exists());
}

// 用独立测试进程模拟桌面宿主，SIGKILL 不会执行任何 Rust 析构或清理代码。
#[test]
fn host_sigkill_stops_tracked_capture() {
    use std::{thread::sleep, time::Duration};
    const KEY: &str = "OL_CAPTURE_TEST_HOST";
    if let Ok(root) = std::env::var(KEY) {
        super::task_run_capture_inner(root, "(sleep 2; touch late) & touch ready; wait".into(),
            Some(10), false, Some(768432), None).unwrap();
        return;
    }
    let root = std::env::temp_dir().join(uuid::Uuid::new_v4().to_string());
    std::fs::create_dir(&root).unwrap();
    let mut host = std::process::Command::new(std::env::current_exe().unwrap())
        .env(KEY, &root)
        .args(["--exact", "tasks::parent_guard::host_sigkill_stops_tracked_capture"])
        .spawn().unwrap();
    for _ in 0..500 {
        if root.join("ready").exists() || host.try_wait().unwrap().is_some() { break; }
        sleep(Duration::from_millis(10));
    }
    host.kill().unwrap();
    host.wait().unwrap();
    assert!(root.join("ready").exists());
    sleep(Duration::from_millis(2200));
    assert!(!root.join("late").exists());
}
