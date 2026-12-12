# 2026-12-12 · Track 2 Rust 四断点补合（B01 / A02 / C01 / C02）

- **日期**：2026-12-12
- **主题分支**：`kettu/track-2-rust-main`（提交 `0efb0aa`，移植自 `kettu/track-2-rust-b01a02c01c02-2` `6a52634`）
- **主线合入提交（`main`）**：`f58dce13cc4ca4a24879aa43d9968c29f554bc99`（`f58dce1`，`--no-ff` 合入）
- **当前已装包（尚未重装）**：`~/Applications/OpenLumind.app`（`lumind-ide` sha256 `c19db1d41052c6e69f34ef40fba0568a69fe95d025a50096c83b21bd97a7be7b`，短码 `c19db1d4…`，对应 `94fa313`；**尚未包含本次 Track 2 Rust 补合**，等待下一步统一重装）

## 1. 移植范围与四段能力

仅移植 7 个 Rust 文件，未带入旧分支文档，未触碰插件/图标，未删除主线 `machine.rs` / `session_registry.rs` / `shell_snapshot.rs` / `watchdog.rs`：

1. **B01 终端长历史与命令诊断**（`output_spool.rs`、`terminal.rs`、`tasks.rs`、`lib.rs`）：
   - `OutputSpool::new_persistent` 从首字节写私有 spool 文件（1M 行裁剪窗口 + 1024 行稀疏检查点），保留 P0-3 `total_bytes()` 原始字节统计；新增 `term_history_page` IPC（字节/行分页，UTF-8 边界对齐，最大页 4 MiB）。
   - `TermEvent::Exit` 携带 `code` / `signal` / `reason` / `error`，未知退出码保持 `null`；`take_exit_status` 最长等待 2 秒回收子进程状态。
   - `tasks.rs` 新增 `TaskDiagnostics`（`exitCode`/`signal`/`timedOut`/`cancelled`/`waitingForInput`/`stdinProbeSecs`/`truncated`/`outputBytes`/`readError`）；8 秒 stdin 探测仅在 `needs_stdin && !output_seen` 时触发，不误杀有输出命令；管道读取异常写入 `diagnostics.readError` 而不丢退出码；`[STDIN_BLOCKED]` 提示精简为 32 汉字以遵守 `rust-agent-text.test.mjs` 棘轮。
2. **A02 会话清单持久化**（`conversation_store.rs`、`lib.rs`）：
   - 新增表 `conversation_checklist_steps` 与 IPC `conversation_checklist_read` / `conversation_checklist_write` / `conversation_checklist_confirm`，支持乐观锁（`stale_version`）、`user_override` 优先、`dispatched`/`unknown` 恢复标记 `needsVerification=true` / `safeToRetry=false`、`operationId` 匹配确认及 `delete_session` 级联删除。
3. **C01 `office_preview` 真解析**（`media_tools.rs`）：
   - 保留顶层 `ok/path/ext/size/kind`，新增 `preview{format,text,truncated,metadata,warnings}`；支持 `docx`、`xlsx`（共享字符串与行列）、`pptx`、`pdf`（`pdf-extract` 文本层与 `/Encrypt` 保护）与文本类（256 KiB 预览），强制 64 MiB 文件 / 8 MiB ZIP 单条目 / 32 MiB 总解压上限。
4. **C02 `model_records_place_memories` 迁移闭环**（`mcp.rs`）：
   - 去掉 `placed:0` 空桩，要求用户显式提供 `source`（无 `source` 返回 `requiresSource:true`）；硬拒绝 `~/.mrdayone` 与 `~/.lumind`；预览仅返敏感键名；按脱敏内容 SHA-256 去重落盘并记录 `imports/<batchId>.json`；`undo` 按 `fileHash` 保护用户编辑过的文件。

## 2. 主线冲突与语义合并要点

- `conversation_store.rs`、`media_tools.rs`：与 `origin/main` 无交集，完整合入。
- `mcp.rs`：保留主线 P1-1 可疑变更才冻结工具指纹逻辑，合入 `model_records_place_memories` 实现与单测。
- `lib.rs`：保留主线 `machine::machine_probe_command`、`watchdog::*`、`chat_mirror::*`、`shell_snapshot::*`、`session_registry::session_summary_write` 等全部注册，追加 `conversation_checklist_*`（3 条）与 `term_history_page`。
- `output_spool.rs`：在 Track 2 持久化与分页结构上保留 P0-3 `total_bytes()` 方法与 `total_bytes_counts_every_chunk_before_and_after_spooling` 单测。
- `terminal.rs`：在 `TermEvent::Exit`、`new_persistent()` 与 `term_history_page` 基础上保留 P0-3 `terminal_spool_note` 字节口径及其单测，`spool_pty_output` / `term_attach` 仅对非持久化 spool 刷出路径提示。
- `tasks.rs`：同时保留主线 `shell_snapshot::prefixed`、三态回执 `command_receipt_text` / `not_executed`、`stdout_bytes` / `stderr_bytes` 与 Track 2 `TaskDiagnostics` / `output_seen` 8 秒探测 / `read_error` 宽容读取。

## 3. 验证结果（合并前实测，全绿）

- `cargo test --locked --lib -- --test-threads=1`（独立 session 无控制终端隔离 `zsh -lic` 作业控制）：**880 passed / 0 failed / 20 ignored**（65.63s，总耗时 71.8s）。
- 定向 Rust 单测：`output_spool` **6/6**、`terminal` **8/8**、`tasks` **34/34**、`conversation_store` **30/30**、`media_tools` **6/6**、`model_records` **2/2**。
- `cd product/app && npm test`：**4056 pass / 0 fail / 2 skip（4058）**（包含 `rust-agent-text.test.mjs`）。
- `python3 -B product/release/frontend/test_ipc_command_parity.py`：**5/5 passed**。
- `bash product/scripts/prepare_dist.sh --check`：**exit 0**。
- `bash product/recon/run_offline.sh`：**117 文件，745 Python + 19 Node = 764/764 ALL GREEN**（含 `test_status_consistency.py` 2/2 与 `test_doc_links.py` 3/3）。

## 4. 边界声明

- 本轮未执行 `install_app.sh install`，未重装 `~/Applications/OpenLumind.app`（已装包仍为 `c19db1d4…`），未触碰 `~/.mrdayone` 或 `~/.lumind`。
- 活跃日志清理：将 `session_log_2026-12-11_P0_OpenAI兼容模型Responses-first修复与覆盖安装.md` `git mv` 归档至 `design/archive/sessions/`，保持 `design/status/` 仅有 2 份活跃日志。
