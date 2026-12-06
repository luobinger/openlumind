# Milestone Session Log — 核心安全门禁、沙箱边界与离线门禁整改闭环（2026-12-07）

- **日期**：2026-12-07
- **类型**：代码与门禁整改闭环 + 重打包覆盖安装与重启校验
- **当前已装包基线（已覆盖安装）**：`~/Applications/OpenLumind.app`（`lumind-ide` SHA256: `34a2510c53615aa929a1ac9a83740cd12c3837473b988a45c4cabac42f448067`，短摘要 `34a2510c…`，回滚备份 `OpenLumind.app.bak-20261207-070903`）

## 1. 已拍板并落地的核心整改

1. **发布前端真源与 `src/` 同步补齐五项前端门禁**（[patch_security_gates.py](../../product/release/frontend/patch_security_gates.py)、[prepare_dist.sh](../../product/scripts/prepare_dist.sh)、[main.js](../../product/app/src/main.js)）：
   - **I-1 外部数据标记 fail-closed**：`FZn`（发布包 `dist`）与 `_isExternalDataToolResult`（`src/main.js`）改为除显式本地确认白名单（复用 `tool-policy.js` 的 `fileMutationTypes()`）外默认打 `〔外部数据〕`，覆盖 `skill` / `recall` / `remote` / `schedule` / `office_read` / `learndesign` / `readscreen` / `figma` / `uiclick` / `system` 及未来未知类型。
   - **T-0 默认关闭静默沙箱逃逸**：发布包 `F0()` 与 `src/main.js` `_autoAllowSandboxEscape()` 改为仅显式 `'1'` 时自动放行，默认 `false`（遇写边界拒绝时弹一次确认窗并按归一化命令记账）。
   - **G-1 / G-2 `auto` 档高危单独开闸**：`auto` 模式下 `dangerous === true`（`rm -rf` / `DROP TABLE` / `FLUSHALL` 等）必须弹窗确认；显式 `full` 模式维持全放行；注释与实现对齐。
   - **T-2 / T-3 沙箱故障与失效可见**：禁止 `sandboxBroken` 走逃逸重跑，在结果内透传 `sandboxBroken` 并向模型输出 `[SANDBOX_BROKEN]`；在 `sandboxBroken` 或 `sandbox === 'none'` 时按会话弹一次提示。
   - **T-1 PTY 参数透传**：`termOpen` 透传 `label` 与 `sandbox` 参数，`_runTaskInNewTerminal` 默认启用沙箱。
2. **Rust 壳沙箱、PTY 与出站 SSRF 防护**（[sandbox.rs](../../product/app/src-tauri/src/sandbox.rs)、[tasks.rs](../../product/app/src-tauri/src/tasks.rs)、[terminal.rs](../../product/app/src-tauri/src/terminal.rs)、[net_guard.rs](../../product/app/src-tauri/src/net_guard.rs)、[marketplace.rs](../../product/app/src-tauri/src/marketplace.rs)、[mcp.rs](../../product/app/src-tauri/src/mcp.rs)）：
   - 抽取 `build_plan` 并新增 `sandbox::wrap_interactive`，`terminal::term_open` 在 `sandbox == Some(true)` 或 `label` 以 `▶` 开头（Agent 终端）时自动套用同一份写限域沙箱 profile。
   - 拆分 `is_sandbox_broken`（`sandbox_apply:` / `bwrap` 初始化失败）与 `is_policy_denial`（去掉裸 `"sandbox-exec"` 匹配），`TaskRunResult` 新增 `sandboxBroken` 字段；嵌套 Seatbelt 测试改为探测并显式输出 `SKIP:`。
   - `net_guard` 新增阻塞客户端构造与校验；`marketplace_install`（`PublicOnly` 逐跳重校验禁重定向）与 `mcp::spawn_http_session`（`AllowLoopback` + DNS pin + 禁重定向）接入 `net_guard`。
3. **测试与离线门禁加固**：
   - 新增发布门禁测试 [test_security_gates.py](../../product/release/frontend/test_security_gates.py)（含结构、变异与正式包运行时执行测试）与入口注入测试 [prompt-injection-e2e.test.mjs](../../product/app/test/prompt-injection-e2e.test.mjs)，在 [test_schema_and_redos.py](../../product/recon/runtime_auth/test_schema_and_redos.py) 补齐 `/api/ide/assemble` HTTP 边界集成测试。
   - 统一 10 个原先无裁决脚本输出 `N/M passed`；[run_offline.sh](../../product/recon/run_offline.sh) 强制校验分母与基线下限（`files >= 106`、`assertions >= 632`），无 `app/dist` 时默认报错（需显式 `OPENLUMIND_OFFLINE_ALLOW_SHRINK=1`）。

## 2. 本轮实测结果

- `bash product/scripts/prepare_dist.sh`：**OK**（含 `test_security_gates.py` 4/4 passed）
- `bash product/recon/run_offline.sh`：**106 files, 613/613 python assertions, node 19, combined 632/632 — ALL GREEN**
- `cd product/app && npm test`：**3983 passed, 0 failed**
- `cd product/app/src-tauri && cargo test --locked --lib`：**743 passed, 0 failed, 19 ignored**（另为 `sandbox.rs` / `tasks.rs` 读 `HOME` 的 7 条沙箱单测补齐 `EnvGuard::serial()`，消除并发 `HOME` 竞态）
- `cd product/app/automation-framework && cargo test --locked --lib`：**94 passed, 0 failed, 13 ignored**
- **真窗口实测（已装 `~/Applications/OpenLumind.app` `v1.2.0` `34a2510c…`，默认 `auto` 档）**：
  - **高危确认弹窗（G-1）**：触发 `_DANGEROUS_CMD_RE`（`find . -name 'ol_nonexistent_confirm_probe_20261207*' -delete`）后，界面立即弹出 `⚠️ 高风险命令，确认执行？`（仅含 `拒绝` / `允许`，无 `本会话总是允许`）；点击 `拒绝` 后正确回传 `⛔ 用户已拒绝`，智能体未重试或绕过。
  - **`run_in_terminal` PTY 沙箱（T-1）**：通过 `run_in_terminal`（`sandbox-probe`）实测越界写入 `touch ~/ol_pty_outside_probe_20261207` 被 Seatbelt 拦截（`Operation not permitted`，`OUT_RC=1`，磁盘核实未生成文件），工作区内写入 `touch .ol_pty_ws_probe_20261207` 正常通过（`IN_RC=0`）。
