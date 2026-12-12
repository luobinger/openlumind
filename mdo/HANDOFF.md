# MDO 0.14.32 → OpenLumind 对齐：交接总入口

日期：2026-12-12。分支：`mdo-workorders-20261212`（从 `mdo` 切出，未 push）。本文件是这轮工作的唯一交接入口；细节文档在 `mdo/0.14.32/`。

## 一句话状态

提示词增量、运行态四块、idle 旧工具结果清理、`machine` 执行层已落地并有测试；**全部未重装应用**（T09 等授权）。T02 的前端路由受 0.14.32 混淆基线所限，需要 release 补丁+构建+安装才能真正接线。

## 已落地（代码在 product/，随本分支提交）

- 提示词：`product/server/prompts/` 新增 5 个 pull-only 模块 + 多处增补；`prompt_graph.json` 31→36；`load_guide`/`PROMPT_NAMES`/`IDE_PROMPT_NAMES` 同步。
- 工具：`probe_env`/`openapi_parser`/`docker_compose_up`/`performance_profile` 进目录（92，均 direct）；`machine` 真实执行层 `src-tauri/src/machine.rs::machine_probe`（6 基础 action + 14 高级 action 明示 unsupported）。
- 运行态：`shell_snapshot.rs`、`watchdog.rs`(卡顿+getrusage footprint)、`chat_mirror.rs`(open/closed)、`session_registry.rs` 会话名册 + 项目三节摘要。
- 长会话：`brain.py::apply_idle_tool_clearing`（三 wire、默认关、可配置）。
- 前端：`ol_context_wave3.js` Stop 时汇总 changedFiles/did → `session_summary_write`；`patch_context_wave3.py` 注入 `summary` 依赖并修幂等哨兵（避免 HOST 变更后重复声明 `__olContextHost`）。
- code-map 三件套 + reverse-engineering 两个脚本进 `bundled_skills`。

## 文档索引（均在 `mdo/0.14.32/`）

- `LOG.md` — 逐步执行日志（只追加）。
- `HANDOFF-TASKS.md` — T01–T11 工作单与状态（含每项验收/边界/分支）。
- `TOOL-ACTION-REACH.md` — 工具 action 可达性审计（machine 坏/devices 缺/capture 已具备/remote N-A/browser 部分）。
- `SERVER-CONTENT.md` — 服务端抓取包总览。
- `server/alignment/IMPLEMENTATION-STATUS.md` — 本轮实施与验证结果。
- `server/alignment/OL-DELTA-MAP.md`、`BEHAVIOR-SPEC-0.14.32.md` — 落点表与行为规格。
- `runtime/ALIGNMENT.md` — 六类运行态产物的落点与状态。
- `server/audit/ANTI-DISTILLATION-AUDIT.md` — 反蒸馏/抓取边界与风险。

## 验证（本分支已跑，全绿）

- `product/app && npm test` → 4038 pass / 0 fail / 1 skip
- `product/app/src-tauri && cargo test --locked --lib -- --test-threads=1` → 839 pass / 0 fail / 20 ignored
- `product/server && cargo test --locked prompts::tests -- --test-threads=1` → 108 pass / 0 fail
- `product/local_brain_gateway/.venv/bin/python test_brain.py` → 143/143
- `product/recon/run_offline.sh` → ALL GREEN 732/732（116 文件）

## 未完成 / 阻塞（不要假装完成）

- T02 前端路由：0.14.32 基线 `dist` 是混淆包，工具名/`"system"` 走字符表解码，`case"machine"` 非字面量，无法按字面锚定打补丁。需 release 前端补丁（基于解码字符串索引）或换基线，并**构建+安装**验证。卡在 T09 授权。
- `devices` action 层：源码无 `case "devices"`，完全未接。
- `webcontent_terminated`：Tauri/WKWebView 无可靠信号，未接（不假接）。
- skill-runtime：只写了 `product/scripts/provision_skill_runtime.sh`，249MB venv 未安装。
- T09 真机重建安装：需用户明确授权。

## 不入库的本地证据（gitignore，仅本机保留）

`mdo/0.14.32/` 下这些是 MDO 专有/大体积内容，故意排除在 git 之外，只在本机保留：`*.dmg`、`evidence/`（反混淆包/字符串表/抽取前端）、`server/raw/`（抓取的服务端原始响应）、`server/prompts/`（完整系统提示正文）、`server/skills/added|updated/`（技能源拷贝）、`server/tools/server-new-tools-0.14.32.json`、`server/alignment/SERVER-PROMPT-GAP.md`（逐段提示正文）、`runtime/code-map/*.mjs`、各 `MANIFEST.json`。需要原文时在本机按文档路径查；不要把上述内容发回 `code.mrday.one` 或公开仓库。

## 边界

- 未 push；未重装 `~/Applications/OpenLumind.app`；未动 `~/.mrdayone`。
- `design/status/current.json` 保持旧值（未重装，字段本就该是旧值）；合并进 `dev` 的收尾提交再按实际安装结果更新。
