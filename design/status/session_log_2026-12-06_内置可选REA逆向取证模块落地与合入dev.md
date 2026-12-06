# 2026-12-06 里程碑日志：内置可选 REA 逆向取证模块落地、真窗口验收与合入 dev

## 一、背景与决策

围绕是否将开源项目 `morluto/rea`（`rea-agents@7.0.0`，MIT）集成进 OpenLumind，经架构评审与阶段 0 全项实测（P0-1 ~ P0-9）后，定稿并落地**方案 B（默认关闭的内置可选模块 + 外置固定版本本地托管 + 全能力 `hot-cold` + 三道安全护栏）**，完整架构取舍沉淀为 [ADR-006](../decisions/ADR-006_optional-rea-mcp-module.md)。

- **不内置 Node.js**：零安装包膨胀，复用宿主机 Node.js（`^22.23.4 || ^24.22.1 || >=26.12.1`），将固定版本 `rea-agents` 独立托管在 `~/.openlumind/tools/rea/`，并支持指定自定义本地仓库/脚本路径。
- **阶段 0 实测关键发现**（[rea-module-phase0-checklist.md](../architecture/rea-module-phase0-checklist.md)）：
  - `initialize` 在客户端声明 `2025-06-18` 时于 `0.35s` 干净向下协商返回 `2025-06-18`（P0-1 PASS）；
  - `FULL + outputSchema=off` 返回 **274 个工具**，直接超过 `mcp.rs` 的 `MAX_TOOLS_PER_SESSION = 256` 上限，证明 `REA_MCP_TOOL_CATALOG_PROFILE=hot-cold`（初始 5 工具、`8.5 KB`）为硬性刚需（P0-2 PASS）；
  - 全库 274 工具中仅 9 个标 `readOnlyHint: true`（静态分析因写会话缓存普遍标 `readOnlyHint: false, destructiveHint: false`），而 `destructiveHint: true` 共 42 个精准命中 Frida/ADB 写操作/浏览器与进程抓取/调试器命令/二进制句柄变更等高危工具（P0-4）；
  - JS worker 虽开独立 PGID，但对主进程单发 `SIGKILL` 后 2s 内 0 残留进程（P0-8 PASS）；
  - `rea doctor --json` 在未配可选引擎（如 Ghidra）时返回 `rc=1` 但 stdout 为合法 JSON（P0-7）。

---

## 二、核心落地改动（已以 `--no-ff` 合入 `dev`）

1. **Rust 后端**
   - 新增 [`product/app/src-tauri/src/rea_module.rs`](../../product/app/src-tauri/src/rea_module.rs)：实现 `~/.openlumind/rea-module.json`（`0600` 原子写）、宿主机 `node` semver 校验、托管目录安装（版本号白名单防注入）与防符号链接逃逸卸载、自定义入口校验、`rea doctor --json` 只读解析（兼容 `rc=1` 合法 JSON），以及启动崩溃自愈 `reconcile_on_startup()` 与退出自动关闭 `teardown_on_exit()`。
   - 更新 [`product/app/src-tauri/src/lib.rs`](../../product/app/src-tauri/src/lib.rs)：注册 6 个 `rea_*` Tauri 命令（同步纳入 [`test_ipc_command_parity.py`](../../product/release/frontend/test_ipc_command_parity.py)），在 `setup` 与 `RunEvent::ExitRequested` 挂接自动关闭自愈钩子。

2. **发行前端、样式与 5 条精确唯一锚点补丁**
   - 新增 [`product/release/frontend/ol_rea_module.js`](../../product/release/frontend/ol_rea_module.js) 与 [`product/release/frontend/ol-theme.css`](../../product/release/frontend/ol-theme.css)（`.ol-rea-*` 命名空间）：在「设置 → MCP 服务」`.ext-head` 正下方挂载默认关闭的 REA 卡片（首次开启合规确认弹窗、两道安全勾选、托管安装/自定义本地路径、只读外部引擎体检）、开启态右下角 `REA 已开启` 徽章一键关闭、条件化 Skill 动态写/删，以及**启动态零 `node -v` 懒加载**（`boot()` 仅读纯本地 JSON，进入 MCP 设置页才执行 `rea_probe_env`）。
   - 新增 [`product/release/frontend/patch_rea_mcp_hooks.py`](../../product/release/frontend/patch_rea_mcp_hooks.py) 与变异守卫 [`product/release/frontend/test_rea_mcp_hooks.py`](../../product/release/frontend/test_rea_mcp_hooks.py)：对固定快照 `main-DJf8tMan.js` 施加 5 条全局唯一补丁：
     1. `annotation-gated-approve`（`d2` 按工具注解分级计算 `autoApprove`）；
     2. `rea-force-must-ask`（在默认 `auto` 全局权限模式下对高危 REA 工具强制置 `mustAsk = true` 必弹原生确认框）；
     3. `kqn-bypass-floor`（`Kqn` 放行 10s 冷却地板）；
     4. `discover-tools-sync`（`discover_tools` 返回后立即触发 `Kqn` 重发现）；
     5. `run-sync-rea-tools`（下一跳 LLM 调用前将新解锁的 `mcp__rea__*` 同步写入当前 `run.mcpToolMap` / `run._toolRegistry` / `toolSchemas`）。
   - 更新 [`product/scripts/prepare_dist.sh`](../../product/scripts/prepare_dist.sh)：接线 `ol_rea_module.js`、`patch_rea_mcp_hooks.py` 与 `--check` / `test_rea_module.mjs` / `test_rea_mcp_hooks.py` 校验。

3. **文档与决策沉淀**
   - 新增并转 `active`：[rea-module-prd.md](../architecture/rea-module-prd.md)、[rea-module-dev-guide.md](../architecture/rea-module-dev-guide.md)、[rea-module-phase0-checklist.md](../architecture/rea-module-phase0-checklist.md) 与 [ADR-006](../decisions/ADR-006_optional-rea-mcp-module.md)；
   - 依 2 份上限规则，将 `session_log_2026-12-05_交接清单SSRF与DocAgent补齐.md` 归档至 `design/archive/sessions/` 并同步修正全部引用链接。

---

## 三、真窗口验收与回归验证

- **真窗口端到端闭环（`OpenLumind Dev.app`，不覆盖正式包）**：
  - 默认关闭零侵入、托管安装 `rea-agents@7.0.0`、`rea doctor` 外部引擎体检、首次合规弹窗、右下角 `REA 已开启` 徽章全部通过；
  - 默认 `auto` 权限模式下调用 `rea/open_binary` 正确弹出原生审批确认框；
  - 新对话内连续调用 `rea · discover_tools` → 同轮免弹窗直调 `rea · inspect_artifact /opt/homebrew/bin/node` 成功输出 Mach-O arm64 静态清单与 `ev_75bb201c61084868fec2085744d47fc8a75f70e1f28b578b48a29af6b675478c`；
  - `Cmd+Q` 退出应用后自动关闭生效（`rea-module.json` 复位、`mcp.json` 写回 `disabled`、动态 Skill 清理）。
- **自动化回归（合入 `dev` 后全量复跑）**：
  - `bash product/scripts/prepare_dist.sh && bash product/scripts/prepare_dist.sh --check`：通过（含 `test_rea_module.mjs` 6/6、`test_rea_mcp_hooks.py` 2/2 变异守卫、`test_ipc_command_parity.py` 4/4）；
  - `cd product/app/src-tauri && cargo test --locked --lib`：`728 passed, 0 failed, 19 ignored`（含 `rea_module` 6/6，warnings 保持 38 零新增）；
  - `cd product/app && npm test`：`3982 passed, 0 failed`；
  - `bash product/recon/run_offline.sh`：`104 files, 437 python assertions, node 19, combined 456 — ALL GREEN`。

---

## 四、正式包构建、覆盖安装与冒烟验证

- **构建与安装**：已执行 `bash product/scripts/install_app.sh build`、`install` 与 `verify`，签名身份 `Lumind Local Signing`（`ai.openlumind`），随包大脑 `1518 files / 2046 knowledge_chunks / 89 bundled_skills / 144 tools`，浏览器原生宿主 3/3 通过。
- **已装正式应用**：`~/Applications/OpenLumind.app`，二进制 `lumind-ide`，完整 SHA-256 为 `ab70e1d0ead9246aef55e70309395e574a7f464520ec436b3e8bb71f51745e8d`（`ab70e1d0…`），回滚备份 `OpenLumind.app.bak-20261206-152643`（上一包 `f658e624…`）。
- **启动冒烟**：启动 `~/Applications/OpenLumind.app` 后，`/health` 返回 `status: ok`, `managed: true`, `tools: 144`, `knowledge_chunks: 2046`, `runtime_protocol: 1`；关闭态零 `rea.mjs` 进程，源码与已装包完全对齐，并同步推送远端 `origin/dev` 与 `origin/main` 发布快照。
