# watchdog / crash.log（MDO 运行态）

`~/.mrdayone/crash.log` 记录主线程卡顿与 WebContent 终止，例如：

```
HOST MAIN THREAD STALLED waited 8s
WEB CONTENT PROCESS TERMINATED → 已重新载入
footprint 828 MB
```

OL 已有 `platform_b1::crash_log_since` 读取 `crash.log`/`crash-events.jsonl`，但没有主动 watchdog 写这些事件。

## OL 落点

- `product/app/src-tauri/src/lib.rs` 增加 watchdog 线程：主线程心跳超过阈值写 `HOST MAIN THREAD STALLED waited Ns`；WebContent 终止写 `WEB CONTENT PROCESS TERMINATED`；定期写 footprint。
- 事件走 JSONL（`crash-events.jsonl`）+ 人类可读 `crash.log`；限频、原子追加、脱敏路径。
- 测试：模拟心跳停止 → 写出 stalled 事件；模拟子进程退出 → 写出 terminated 事件；高频事件被限频。
