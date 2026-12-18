# 2026-12-18 记忆系统 M1/M2/M3/M4 修复、凭据扫描与覆盖安装收口

> 分支：记忆系统修复（[`e450e885`](../../)）与 M3 辅助请求修复（[`68650958`](../../)）已合入 `feat/skills-delivery-bundle`，并自 `68650958` 干净隔离状态完成构建、覆盖安装至 `~/Applications/OpenLumind.app` 与真机端到端验收；临时修复 worktree `kettu-worktreem2m1m4-abae81f1` 与分支 `kettu/worktreem2m1m4` 已清理；未改动 `dev` / `main`，未 `git push`。
> 对照分析归档参考：[OL与MDO记忆系统对照分析及整改建议_2026-12-18.md](evidence/OL与MDO记忆系统对照分析及整改建议_2026-12-18.md)。

## 范围与已装包状态

- **当前已装应用（2026-12-18 覆盖安装）**：`~/Applications/OpenLumind.app`（`ai.openlumind` v`1.2.0`，签名 `Lumind Local Signing`），构建源对齐 `feat/skills-delivery-bundle` @ `68650958b08c6759655302904afa08537c5b5f88`：
  - `lumind-ide` SHA-256：`3b22a8b64540338a8dd4ac84a827e9eb1eb0904b25f3c369c1b91a5023bd93b4`（`3b22a8b6…`）
  - `openlumind-brain` SHA-256：`1c2c18d3a3f37a77da60e5198e5bfbbbdca42110195f81125d278bd99206c15d`（`1c2c18d3…`）
  - `openlumind-browser-host` SHA-256：`e95f1984b466820b8a10d254169fc37e8592306cf52cf87c58251399fcddb2dd`（`e95f1984…`）
  - `automation-server` SHA-256：`c8ffe35c9b5c5a83092af1e3873a1bdfd5fe979e6339d860660f954846958306`（`c8ffe35c…`）
  - 随包资源版本：`70f1a1aa7eca222944c067c15a739a6c780b7b390b09a1f052a05e6a99e5728f`（`70f1a1aa…`，`1624` 文件 / `116` 技能 / `92` 工具 / `tools_legacy_v3: 144` / `tools_v2: 142` / `2046` 知识块）
  - 回滚备份：`OpenLumind.app.bak-20261218-120057`（旧产物已清理；临时修复 worktree `kettu-worktreem2m1m4-abae81f1` 与分支 `kettu/worktreem2m1m4` 已清理）。
- **用户数据保留与凭据脱敏**：`~/.openlumind` 用户数据完整保留；对历史遗留的 `image-gen-default-model.md`、`SKILL.md` 完成凭据脱敏并清理两份 `.bak` 残留文件。

## 修复清单

### 1. M1/M2/M4 记忆策略、批处理修复与凭据扫描/去重门槛（`e450e885`）
- **改动文件**：[`ol_context_wave3.js`](../../design/archive/legacy-frontend-patch/scripts/ol_context_wave3.js)、[`patch_context_wave3.py`](../../design/archive/legacy-frontend-patch/patches/patch_context_wave3.py)、[`mcp.rs`](../../product/app/src-tauri/src/mcp.rs)、[`wave3-context-host.test.mjs`](../../product/app/test/wave3-context-host.test.mjs)。
- **核心修复**：移植并加固 M1/M2/M4 记忆策略与批处理写入路径，补齐凭据扫描拦截与去重门槛守卫，覆盖前端上下文宿主与 Rust MCP 侧边界。

### 2. M3 辅助请求协议转换（`68650958`）
- **改动文件**：[`ai.rs`](../../product/app/src-tauri/src/ai.rs)、[`brain.py`](../../product/local_brain_gateway/brain.py)、[`test_openai_responses.py`](../../product/local_brain_gateway/test_openai_responses.py)。
- **核心修复**：桌面 `ai_complete` 按目标协议转换请求；网关对仅含 `messages` 的旧 Responses 辅助请求（`x-ide-aux`）补做 `messages` → `input` 转换，保留工具限制且已有 `input` 时不重复转换。

## 实跑测试证据与真机验收

- **TDD 反证**：40/4 通过
- **记忆专项**：52 passed / 0 failed / 1 skipped
- **commit-cancel**：42/2 通过
- **前端全量（`npm test`）**：4160 passed / 0 failed / 2 skipped
- **Python 回归**：12 套件通过
- **Rust 专项**：`mcp::tests` 62 passed / 0 failed / 2 ignored；`stream_timeout_tests` 55/55 passed
- **Responses 辅助请求**：`test_openai_responses.py` 28/28 passed
- **真实 `dist` 仿真**：A06/A07 仿真通过
- **真机冒烟与端到端验收**：覆盖安装后实机 `/health` 返回 HTTP 200，用户真机端到端验收确认正常运行；`dev` / `main` 仍保持冻结，未 `git push`。
