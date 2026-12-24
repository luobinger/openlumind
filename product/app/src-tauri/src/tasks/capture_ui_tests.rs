//! 与 command_stop_ui.py 联测。每个测试进程只运行一条固定命令，页面不提供脚本或目录。
use super::{command_slots, run_capture_queued, task_cancel_capture};
use std::io::{self, Write};
use std::time::Duration;
use tokio::time::{sleep, timeout};

/// 前台等待取消，后台在页面已停止后才获准落盘。退出前确认 Node 子进程已回收。
#[tokio::test]
#[ignore = "由 command_stop_ui.py --rust 在独立测试进程中驱动"]
async fn chat_capture() {
    let id: u64 = std::env::var("OL_TEST_CAPTURE_ID").unwrap().parse().unwrap();
    assert!(id > 0);
    let seconds: u64 = std::env::var("OL_TEST_CAPTURE_SECS").unwrap().parse().unwrap();
    assert!((1..=7200).contains(&seconds));
    let dir = std::env::temp_dir().join(format!("ol-capture-{}", uuid::Uuid::new_v4()));
    std::fs::create_dir(&dir).unwrap();
    std::fs::write(dir.join("sum.test.mjs"), r#"
import { test } from 'node:test';
import { writeFileSync, appendFileSync, existsSync } from 'node:fs';
import { setTimeout as delay } from 'node:timers/promises';
test('controlled completion', async () => {
  writeFileSync('child.pid', String(process.pid), {flag:'wx'});
  const deadline = Date.now() + 12000;
  while (!existsSync('release')) {
    if (Date.now() >= deadline) throw Error('missing release');
    await delay(20);
  }
  appendFileSync('result', 'ok\n');
  console.log('BACKGROUND_OK');
});
"#).unwrap();
    let job = tokio::spawn(run_capture_queued(
        command_slots(), dir.to_string_lossy().into_owned(), "node --test sum.test.mjs".into(),
        Some(seconds), false, Some(id), None, Default::default(), Vec::new(),
    ));
    let pid = timeout(Duration::from_secs(6), async {
        loop {
            if let Some(pid) = std::fs::read_to_string(dir.join("child.pid")).ok()
                .and_then(|s| s.parse::<i32>().ok()).filter(|&p| p > 1) {
                break pid;
            }
            assert!(!job.is_finished(), "Node 未启动");
            sleep(Duration::from_millis(20)).await;
        }
    }).await.expect("未收到子进程就绪信号");
    println!("OL_READY {id}");
    io::stdout().flush().unwrap();
    let mut action = String::new();
    io::stdin().read_line(&mut action).unwrap();
    let cancel = action.trim() == format!("cancel {id}");
    let release = action.trim() == format!("release {id}");
    if release {
        std::fs::write(dir.join("release"), b"ok").unwrap();
    } else {
        // 驱动提前关闭时也要回收进程树，不能让命令逃到下一例。
        assert!(task_cancel_capture(id));
    }
    let result = job.await.unwrap().unwrap();
    let gone = super::capture_control_tests::wait_for_pid_exit(pid).await;
    let output = std::fs::read_to_string(dir.join("result"));
    std::fs::remove_dir_all(dir).unwrap();
    assert!(cancel || release);
    assert!(gone && !task_cancel_capture(id) && !result.timed_out);
    assert_eq!(result.cancelled, cancel);
    if cancel {
        assert_eq!(output.unwrap_err().kind(), io::ErrorKind::NotFound);
        assert_ne!(result.code, 0);
    } else {
        assert_eq!(output.unwrap(), "ok\n");
        assert_eq!(result.code, 0);
        assert_eq!(result.combined.matches("BACKGROUND_OK").count(), 1);
    }
    println!("OL_RESULT {}", serde_json::to_string(&result).unwrap());
}
