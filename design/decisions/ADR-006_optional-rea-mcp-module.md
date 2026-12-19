---
status: active
verified_at: 2026-12-06
source_of_truth: product/app/src-tauri/src/rea_module.rs
---

# ADR-006：内置可选 REA 逆向取证模块（外置 MCP 编排 + 三道安全护栏 + 同轮动态工具同步）

> **现状注记（2026-12-19）**：本文所述 `ol_rea_module.js` / `patch_rea_mcp_hooks.py` / `prepare_dist.sh` 为旧补丁链历史实现，旧链已退役归档；当前纯源码实现位于 `product/app/src-next/features/rea/` 与 `product/app/src-tauri/src/rea_module.rs`，旧 `prepare_dist.sh` 不再可执行。

## 背景与取舍

1. OpenLumind 需要面向无源码成品（原生 Mach-O/ELF/PE 二进制、Electron/JS 打包产物、抓包/Trace、固件与模型文件）的结构化取证能力。开源项目 `morluto/rea`（`rea-agents@7.0.0`，MIT）具备 19 个分析家族与 Canonical Evidence 证据账本，但强依赖宿主机 Node.js（`^22.23.4 || ^24.22.1 || >=26.12.1`）及 44 个 npm 依赖（含原生插件）。
2. 将 Node.js 与 `rea-agents` 打进 `OpenLumind.app` 会造成 100 MB+ 包体膨胀、签名复杂度上升与持续追上游负担，且绝大多数通用开发场景并不需要逆向工具；但完全放任用户手配 `npx` 又会撞上 3 个真实工程坑（阶段 0 实测坐实）：
   - `rea-agents@7.0.0` 默认 `FULL` 模式返回 **274 个工具**，直接撞穿 [`mcp.rs`](../../product/app/src-tauri/src/mcp.rs#L55) 的 `MAX_TOOLS_PER_SESSION = 256` 安全上限；
   - 全库 274 工具中仅 9 个标 `readOnlyHint: true`（静态分析类因写会话证据缓存标 `readOnlyHint: false, destructiveHint: false`），而 `destructiveHint: true` 共 42 个精准覆盖 Frida/ADB/进程/浏览器抓取等高危工具；
   - 发行前端默认全局权限模式为 `auto`（非 `approve`），且单轮 `run` 在开局快照 `run.mcpToolMap` 与 `toolSchemas`，仅刷新全局 MCP 缓存不足以让模型在同轮直调刚由 `discover_tools` 解锁的冷工具。

## 决策

采用 **「默认关闭的内置可选模块 + 外置固定版本本地托管 + 强制 `hot-cold` 全能力 + 三道轻护栏」**（方案 B）：

1. **薄壳后端编排（不内置 Node、不自动安装第三方引擎）**：
   - 新增 [`product/app/src-tauri/src/rea_module.rs`](../../product/app/src-tauri/src/rea_module.rs) 并在 [`lib.rs`](../../product/app/src-tauri/src/lib.rs) 注册 6 个 `rea_*` Tauri 命令（同步纳入 [`test_ipc_command_parity.py`](../../product/release/frontend/test_ipc_command_parity.py)）：负责 `~/.openlumind/rea-module.json`（`0600` 原子落盘）、宿主机 Node 版本校验、`~/.openlumind/tools/rea/` 独立 npm 前缀安装/防符号链接逃逸卸载、自定义本地路径校验、`rea doctor --json` 只读解析（兼容缺可选引擎时的 `rc=1` 合法 JSON）。
   - 全程复用既有 [`mcp.rs`](../../product/app/src-tauri/src/mcp.rs) stdio 客户端与 `~/.openlumind/mcp.json`，不另起通信链路。
2. **默认关闭、开启即全能力 `hot-cold` 与条件化 Skill**：
   - 在 [`ol_rea_module.js`](../../design/archive/legacy-frontend-patch/scripts/ol_rea_module.js)（挂载于设置页 `MCP 服务` `.ext-head` 下方）提供默认关闭的总开关、首次开启合规与风险确认弹窗、托管/自定义路径切换与只读引擎体检；启动 `boot()` 仅读纯本地 JSON，将 `rea_probe_env`（`node -v`）延迟到进入 MCP 设置页时懒加载，做到关闭态彻底零外部子进程。
   - 强制写入 `REA_MCP_TOOL_CATALOG_PROFILE=hot-cold`（初始仅 5 入口工具、`8.5 KB`）与 `REA_MCP_OUTPUT_SCHEMA_PROFILE=off`，开启时经 `skills_write_file` 动态写入 `~/.openlumind/skills/rea-reverse-engineering/SKILL.md`，关闭时经 `skills_delete` 清除（关闭态零进程、零 Skill、零 Token）。
3. **三道安全护栏**：
   - **分级审批（护栏一）**：写入 `__michael.approve = "annotation-gated"`，按 `destructiveHint === true` 或 `idempotentHint === false && openWorldHint === true` 或缺失注解（fail-closed）置 `autoApprove = false`，并在冻结前端补丁中强制置 `mustAsk = true`，使高危 REA 工具在默认 `auto` 全局权限模式下依然必弹原生确认框，同时保持静态分析免弹窗。
   - **防忘关与崩溃自愈（护栏二）**：默认开启「退出应用后自动关闭」+ 开启态右下角 `REA 已开启` 徽章一键关闭；`lib.rs` 的 `setup`（`reconcile_on_startup`）与 `RunEvent::ExitRequested`（`teardown_on_exit`）通过 `active_session_dirty` 脏标记确保正常退出或强杀重启均自动回滚为禁用态。
   - **干净退场与秒级重开（护栏三）**：关闭时立即 `mcp_disconnect`、`mcp.json` 写回 `disabled`、移除动态 Skill，保留 `~/.openlumind/tools/rea/` 本地运行时供下次秒开。
4. **冻结发行前端 5 条精确唯一锚点补丁（[`patch_rea_mcp_hooks.py`](../../design/archive/legacy-frontend-patch/patches/patch_rea_mcp_hooks.py)）**：
   - 接入 `annotation-gated` 分级计算（`d2`）、`rea-force-must-ask` 强制审批门、`Kqn` 绕过 10s 冷却地板、`discover_tools` 返回后立即触发 `Kqn` 重发现，以及下一跳 LLM 调用前把新解锁的 `mcp__rea__*` 同步进当前 `run.mcpToolMap` / `run._toolRegistry` / `toolSchemas`（`UE(...)`）。
   - 查证 0.14.31 发行包 `main-DJf8tMan.js` 已自带等价 `structuredContent` 去重，故不加冗余去重补丁。

## 守卫与验证证据

- Rust 单测：`cd product/app/src-tauri && cargo test --locked --lib`（728 passed, 0 failed，含 `rea_module` 6/6）
- 前端单测与变异守卫：[`prepare_dist.sh`](../../design/archive/legacy-frontend-patch/prepare_dist.sh) 自动运行 `test_rea_module.mjs`（6/6，含启动零 `rea_probe_env` 懒加载守卫）、`test_rea_mcp_hooks.py`（2/2，对全部 5 条补丁逐条做回退变异验证）与 `test_ipc_command_parity.py`（4/4）
- 离线全套门禁：`bash product/recon/run_offline.sh`（104 files, 456 assertions — ALL GREEN）
- 真窗口验收（`OpenLumind Dev.app`）：已实测通过默认关闭、托管安装、合规弹窗、高危 `rea/open_binary` 在默认 `auto` 模式下弹出原生确认框、`discover_tools` → 同轮免弹窗直调 `rea · inspect_artifact` 出带 `evidence_id` 结果、以及 `Cmd+Q` 退出自动关闭。
