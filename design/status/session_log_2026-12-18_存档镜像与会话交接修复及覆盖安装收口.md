# 2026-12-18 存档镜像契约与会话自动交接/窗口修复及覆盖安装收口

> 分支：两项修复均在隔离 worktree 完成并通过回归验证后快进合回 `feat/skills-delivery-bundle`（[`401ddf83`](../../) 存档镜像与诊断修复、[`e476272a`](../../) 默认关闭自动重开/按指令交接契约/自定义模型 `reportedContext` 窗口识别）；随后自 `e476272a` 干净隔离 worktree `kettu/featskillsdeliverybundle-openlumindapp` 构建、覆盖安装至 `~/Applications/OpenLumind.app` 并完成实包核验与真机冒烟；未改动 `dev` / `main`，未 `git push`。

## 安装后追加 · 优化提示词 400（已于 `68650958` 合入装包）

`feat/skills-delivery-bundle` 上的 `ai_complete` 现在按目标协议转换请求，网关为仅含 `messages` 的旧 Responses 辅助请求补做 `messages` 到 `input` 的转换（详见 [12-18 记忆系统 M1-M4 修复与覆盖安装收口日志](session_log_2026-12-18_记忆系统M1M2M3M4修复与覆盖安装收口.md)，已于 `68650958` 随覆盖安装进入 `~/Applications/OpenLumind.app`）。

## 范围与已装包状态

- **当前已装应用（2026-12-18 08:16 覆盖安装）**：`~/Applications/OpenLumind.app`（`ai.openlumind` v`1.2.0`，签名 `Lumind Local Signing`），构建源对齐 `feat/skills-delivery-bundle` @ `e476272a9b1fbdcdae2e3f8cf836b3e8fc54706d`：
  - `lumind-ide` SHA-256：`fe4bc98023fa52234470f29577a29b08f3baea26763ee5fb2f65114cb13d0d9a`（`fe4bc980…`）
  - `openlumind-brain` SHA-256：`61603b08d4117fd2a59c892293b732c255d194a3d8d33364f3676eed2a6f1b61`（`61603b08…`）
  - `openlumind-browser-host` SHA-256：`c086959640e65a7f613622ecf5ae322fb629a47187105040d7ca8e8052e487cc`（`c0869596…`）
  - `automation-server` SHA-256：`13ce8f1155c0630bf755f1075235f36f65353ea152151bb076e3cfe72498f126`（`13ce8f11…`）
  - 随包资源版本：`32f1ac312dabc4633562d5244548fc271e9c075d90ec796a15be20e6761f5943`（`1624` 文件 / `116` 技能 / `92` 工具 / `tools_legacy_v3: 144` / `tools_v2: 142` / `2046` 知识块）
  - 回滚备份：`OpenLumind.app.bak-20261218-081642`（旧 `bak-20261217-203031` 已由清理脚本回收；临时构建 worktree `kettu-featskillsdelivery-32a33d1a` 与分支 `kettu/featskillsdeliverybundle-openlumindapp` 已清理；主仓无 `.app` 残留；LaunchServices 仅登记 `/Users/luobinger/Applications/OpenLumind.app`）。

## 两个修复清单

### 1. 对话存档失败误报与恢复镜像契约修复（`401ddf83`）
- **Rust IPC 契约对齐与恢复镜像隔离**（[`chat_mirror.rs`](../../product/app/src-tauri/src/chat_mirror.rs)、[`conversation_store.rs`](../../product/app/src-tauri/src/conversation_store.rs)）：
  - 对齐 `chat_mirror_write(app, part, saved_at, body)` 与无参 `chat_mirror_read(app)` 返回 `{ open, closed, roster }`，匹配正式 `dist` 调用形状；
  - 将前端恢复镜像隔离至 `app_data_dir/chat-mirror-recovery`，与 `session_registry.rs` 的 `chat-mirror/tauri___localhost` 隔离；
  - `write_gz_bytes` 增加 `AtomicU64` 原子序号避免同毫秒 `.tmp` 并发重命名碰撞，目录收紧 `0700`、文件 `0600`，在 `local_crypto::enabled()` 时使用 `"chat_mirror"` 用途加密落盘；失败路径调用脱敏 `record_archive_error` 写入 `archive-errors.jsonl`（不落 `body` 正文）。
- **前端脱敏错误区分**（[`ol_bootstrap.js`](../../product/release/frontend/ol_bootstrap.js)、[`main.js`](../../product/app/src/main.js)）：补充按保存请求区分的脱敏诊断与 IPC 参数契约测试（[`test_ipc_command_parity.py`](../../product/release/frontend/test_ipc_command_parity.py)、[`test_bootstrap_redacted.mjs`](../../product/release/frontend/test_bootstrap_redacted.mjs)）。

### 2. 关闭擅自自动重开对话、补全按指令交接契约与自定义模型窗口修复（`e476272a`）
- **默认彻底关闭自动重开与切换**（[`ol_context_wave3.js`](../../product/release/frontend/ol_context_wave3.js)、[`patch_context_wave3.py`](../../product/release/frontend/patch_context_wave3.py)）：
  - `canAutoHandoff()` 新增显式开关门控（`options?.config?.autoHandoffEnabled === true` 或 `deps.autoHandoffEnabled?.() === true`），默认返回 `false`；`patch_context_wave3.py` 在 `HOST.autoHandoffEnabled` 与 `autoHandoff` 回调同步校验 `B3('autoHandoffEnabled') === true`；会话内自动压缩保持独立不受影响。
- **按指令交接契约对齐**（[`agent_core.txt`](../../product/server/prompts/agent_core.txt)、[`tools_01431.json`](../../product/server/prompts/tools_01431.json)）：
  - 明确禁止因长对话、压缩或大改动擅自重开会话；仅用户明确要求新开对话并继承上下文时调用 `hand_off_to_session`，并在 `remaining_plan` 中结构化携带原始目标、约束偏好、关键结论/决策、相关文件路径与下一步。
- **自定义模型 `reportedContext` 窗口识别**（[`ol_model_store.js`](../../product/release/frontend/ol_model_store.js)、[`patch_compact_runtime.py`](../../product/release/frontend/patch_compact_runtime.py)）：
  - 透传 `context` / `reportedContext` 并在正式 `dist` 包装 `oZ` / `E$` 与 `__olRequestContextWindow`，按 `id` / `name` / `upstreamModel` 尊重自定义模型 `reportedContext`（如 `workbuddy/hy4flash-free` 的 `960000`），不再误回退成 `128000`。
- **护栏回归更新**：[`test_auto_handoff.py`](../../product/release/frontend/test_auto_handoff.py)、[`wave3-context-host.test.mjs`](../../product/app/test/wave3-context-host.test.mjs)、[`test_compact_runtime.py`](../../product/release/frontend/test_compact_runtime.py)、[`test_prompt_graph_v3.py`](../../product/recon/prompts_v3/test_prompt_graph_v3.py)。

## 验证与真机冒烟结果

- **源码与 `dist` 门禁**（于 `e476272a` 复验通过）：
  - `bash product/scripts/prepare_dist.sh --check`：exit 0（注：系统 `python3` 无 Playwright 时 UI 浏览器子项按 `SKIP` 跳过）
  - `python3 product/release/frontend/test_auto_handoff.py`：`2/2 passed`
  - `python3 product/release/frontend/test_compact_runtime.py`：`8/8 passed`
  - `python3 product/release/frontend/test_dist_wiring.py`：`3/3 passed`
  - `python3 product/recon/prompts_v3/test_prompt_graph_v3.py`：`26/26 passed`
  - `product/local_brain_gateway/.venv/bin/python -m unittest test_brain.py`：`383/383 passed`
  - `cargo test --manifest-path product/server/Cargo.toml --locked prompt_modules`：`7 passed; 0 failed`
  - `npm test --prefix product/app`：`4154 passed, 0 failed, 2 skipped`（共 `4156`）
  - `bash product/recon/run_offline.sh`：`133 files, 1170/1170 Python + 19/19 Node = 1189/1189 ALL GREEN`（`test_protocol_real.py` 按离线模式跳过）
  - 注：`401ddf83` 合入时亦已专项通过 `cargo test --lib chat_mirror` `7/7` 与 `conversation_store` `35/35`。
- **安装包验证与真机冒烟**（于 `~/Applications/OpenLumind.app`）：
  - `install_app.sh verify` exit 0；`openlumind-brain --check-resources` 与 `openlumind-browser-host --check-extension` 通过；`lumind-ide` 内可直接检出 `chat-mirror-recovery` 标记。
  - 拉起真机应用 `/health` 返回 HTTP 200（`status: ok`、`managed: true`、`runtime_protocol: 1`、`version: 7d60bfba6ecc87c7`、`tools: 92`、`knowledge_chunks: 2046`）；无令牌 `/api/custom-models` 返回 HTTP `401`；`crash.log` 增量 `0`；AppleScript 优雅退出后无残留进程；`~/.openlumind` 与 `~/Library/Application Support/ai.openlumind` 完整保留。
