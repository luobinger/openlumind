# MDO 0.14.32 → OpenLumind 对齐：交接总入口（2026-12-12 历史证据）

> **⚠️ 历史证据标识（2026-12-12 收口）**：本目录是 **2026-12-12 历史证据**，本轮对齐代码已合入 `origin/main`（docs-only 收口；代码树 `94fa313`；T10 状态提交 `6629b09`），T09 已重装 `lumind-ide` `c19db1d4…`；**当前真相请直接读 `origin/main` 的 `design/status/current.json` 与 `design/status/HANDOFF.md`**，勿将本目录未更新的旧待办当成现行任务。

日期：2026-12-12。本分支：`mdo-workorders-20261212`（`934b4ed`，本地历史分支，未 push）。细节历史文档在 `mdo/0.14.32/`。

## 一句话状态

0.14.32 对齐已完成并合入 `main`（`94fa313` / `6629b09`）；T09 真机重装已完成（`c19db1d4…`）；T02 `machine` 前端路由已完成（`827ece7`）；仍剩 `devices` 本机 4 项、`browser` +20、P1-2/P1-5/P2 等可选项。

## 已落地（已并入 `origin/main` `94fa313` / `6629b09`）

- 提示词：`product/server/prompts/` 新增 5 个 pull-only 模块 + 多处增补；`prompt_graph.json` 31→36；`load_guide`/`PROMPT_NAMES`/`IDE_PROMPT_NAMES` 同步；`5717a9d` 进一步精修 `agent_core.txt` 并清理 5 份内置技能（93 技能通过守卫）。
- 工具：`probe_env`/`openapi_parser`/`docker_compose_up`/`performance_profile` 进目录（92，均 direct）；`machine` 真实执行层 `src-tauri/src/machine.rs::machine_probe`（8 个只读/自述 action 已进目录 + `827ece7` 前端路由接线；14 个逆向/防篡改 action 明示 `supported:false`）。
- 运行态：`shell_snapshot.rs`、`watchdog.rs`（含 60s/3 次 WebView 崩溃风暴熔断 `246be6b`）、`chat_mirror.rs`、`session_registry.rs`（含 P1-3 4 项对齐 `c8c031c`）、P0-1 断流字节续传（`cf6b5f8`/`d6375e2`）、P0-3 回执三态与写字节口径（`240e0c8`）、P1-1 MCP 仅可疑冻结（`da7d9c9`）、Track 1/3（`2a71f06`/`4608500`）。
- 长会话：`brain.py::apply_idle_tool_clearing`（三 wire、默认关、可配置）。
- 前端：`ol_context_wave3.js` Stop 时汇总 changedFiles/did → `session_summary_write`；`patch_context_wave3.py` 注入 `summary` 依赖并修幂等哨兵；`patch_machine_probe.py`（`827ece7`）接线 `machine_probe_command`。
- code-map 与技能脚本：收口基线 `1620bd9` 已移除误放的 code-map 三件套（1,994 行死代码），现行保留 `cli.mjs` / `engine.mjs`（`ol_context_wave3.js → /api/ide/context-event → code_map_bridge.py → engine.mjs`）；`reverse-engineering` 两个脚本已进 `bundled_skills`。

## 文档索引（均在 `mdo/0.14.32/`）

- `LOG.md` — 逐步执行日志（只追加）。
- `HANDOFF-TASKS.md` — T01–T11 工作单与状态（含每项验收/边界/分支）。
- `TOOL-ACTION-REACH.md` — 工具 action 可达性审计（machine 已由 `827ece7` 接线/devices 缺/capture 已具备/remote N-A/browser +20 待核）。
- `SERVER-CONTENT.md` — 服务端抓取包总览。
- `server/alignment/IMPLEMENTATION-STATUS.md` — 本轮实施与验证结果。
- `server/alignment/OL-DELTA-MAP.md`、`BEHAVIOR-SPEC-0.14.32.md` — 落点表与行为规格。
- `runtime/ALIGNMENT.md` — 六类运行态产物的落点与状态。
- `server/audit/ANTI-DISTILLATION-AUDIT.md` — 反蒸馏/抓取边界与风险。

## 验证（以下为历史分支 `934b4ed` 当时实测，勿与最终 `origin/main` `94fa313` 混写）

- 历史分支 `934b4ed` 当时实测：
  - `product/app && npm test` → 4038 pass / 0 fail / 1 skip
  - `product/app/src-tauri && cargo test --locked --lib -- --test-threads=1` → 839 pass / 0 fail / 20 ignored
  - `product/server && cargo test --locked prompts::tests -- --test-threads=1` → 108 pass / 0 fail
  - `product/local_brain_gateway/.venv/bin/python test_brain.py` → 143/143
  - `product/recon/run_offline.sh` → ALL GREEN 732/732（116 文件）
- 最终 `origin/main`（`94fa313` / `6629b09`）最新状态与实测口径统一见 `design/status/current.json`（其中 `run_offline.sh` 764/764 ALL GREEN，117 文件）。

## 未完成 / 阻塞（2026-12-12 收口后现状）

- T02 `machine` 前端路由：**已完成**（`827ece7` 通过 `patch_machine_probe.py` 接线，并已随 T09 安装生效）。
- `devices` action 层（单机 4 项：`status`/`activity`/`inventory`/`copy_setup`）：**仍未做**，源码无 `case "devices"`，完全未接。
- `browser` +20 action：**仍未做**，目录仍为 49 action，需逐 action 核后端。
- `webcontent_terminated`：**已完成**（已随 P0-2 `246be6b` 接入 WebView 终止自动重载与 60s/3 次崩溃风暴熔断）。
- skill-runtime：已提供 `product/scripts/provision_skill_runtime.sh`，249MB venv 仍未安装（属实，按需执行）。
- T09 真机重建安装：**已完成**（`install_app.sh build` 7m05.36s / `install` / `verify` 均 exit 0；新装 `lumind-ide` sha256 `c19db1d41052c6e69f34ef40fba0568a69fe95d025a50096c83b21bd97a7be7b`，92 tools / 36 prompt modules / 93 skills / 2046 chunks，`POST /v1/stream/resume` 404，运行态 0600）。
- 其余可选扩展项（P1-2 `permissionMode`、`task_acceptance`、P1-5 `assembly*`/`doc_reconcile`、P2-1/P2-3）见 `origin/main` 的 `design/status/current.json`。

## 不入库的本地证据（gitignore，仅本机保留）

`mdo/0.14.32/` 下这些是 MDO 专有/大体积内容，故意排除在 git 之外，只在本机保留：`*.dmg`、`evidence/`（反混淆包/字符串表/抽取前端）、`server/raw/`（抓取的服务端原始响应）、`server/prompts/`（完整系统提示正文）、`server/skills/added|updated/`（技能源拷贝）、`server/tools/server-new-tools-0.14.32.json`、`server/alignment/SERVER-PROMPT-GAP.md`（逐段提示正文）、`runtime/code-map/*.mjs`、各 `MANIFEST.json`。需要原文时在本机按文档路径查；不要把上述内容发回 `code.mrday.one` 或公开仓库。

## 边界与 SSOT

- 本分支 `mdo-workorders-20261212` 为本地历史分支；代码已收口并合入 `origin/main`（`94fa313` / `6629b09`）。
- `design/status/current.json` 与 `design/status/HANDOFF.md` **已由 T10 `6629b09` 及本轮收口更新**，为全仓唯一状态事实源（SSOT）。
- 本机禁止擅自重装 `~/Applications/OpenLumind.app` 或触碰 `~/.mrdayone` / `~/.lumind`。
