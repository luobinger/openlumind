# 会话日志：2026-12-06 调研前置行为双层驱动与主线程连搜硬护栏

> 基线版本：`v1.1.0`；当前已装 `~/Applications/OpenLumind.app`（`lumind-ide` sha256 `3fa90164d0694170a40c92bf7d7a2cadcf42186750603752210644163298661c`，`3fa90164…`，回滚点 `OpenLumind.app.bak-20261205-212046`）。本轮未重装应用（严格遵守「无用户明确指令不覆盖已装包」红线），源码领先已装包。

## 1. 架构拍板（4 个开放问题定案）

设计文档 [agent-research-before-action.md](../architecture/agent-research-before-action.md) 由 `draft` 转为 `active`，决策记录归档于 [ADR-005](../decisions/ADR-005_research-before-action-and-tail-isolation.md)：

1. **门控三问**：定为**硬规则（含反向门控）**——不熟 / 选型未定 / 商业或高风险触发任意一条才外部调研；三问全否直接动手；修 bug 的本机复现归为本机实验永不跳过。
2. **子代理派发阈值**：预估 **≥ 2 轮外部检索/抓取，或需读 ≥ 3 个大网页/未知文件**时派只读 `run_subagent`，同时配执行期 `plan_tail` 硬护栏兜底。
3. **结论落盘门槛**：在「代码可读不记、未验证不记」基础上新增两条必要条件——**跨会话可复用** 且 **附带一手来源与抓取日期（时效标记）**。
4. **深度 ∝ 赌注量化档位**：`Low`（0 外部调研，直接读源码或本机复现）/ `Medium`（1 路权威一手源或真实抓包）/ `High`（≥ 2 路独立一手源交叉核验 + 关键数字回源复核）。

## 2. 核心改动清单

- **常驻微调（不改动 `core` 5 模块清单）**：
  - `product/server/prompts/agent_core.txt`：第 4 条嵌入证据价序（手边证据 < 本机实验 < 外部检索）、三问硬门控（含反向跳过）、固定顺序契约与只读子代理派发阈值；保留原有 `search_tools fetches an exact name` 等全部既有守卫措辞。
  - `product/server/prompts/memory.txt`：补齐外部调研结论落盘门槛（跨会话可复用 + 一手来源与抓取日期）。
- **按需调研规则与协作派发（零常驻税，不触碰 `RETIRED_SHA` 死副本 `subagent_system.txt`）**：
  - `product/server/prompts/research_core.txt`：升级为 `Low`/`Medium`/`High` 三档深度标准、全场景映射（含文档依赖拓扑读源码+独立核验）、4 条反模式（锚定+license/版本漂移、拖延测试、确认偏误、深度与赌注失配）与子代理隔离规范。
  - `product/server/prompts/collaboration_dispatch.txt`：在 `staged_roles` 的 research role 中对齐带来源、抓取日期与未核实边界的精简简报回传契约。
- **Harness 执行期硬护栏（Python / Rust 1:1 同步，保前缀缓存逐字节稳定）**：
  - `product/local_brain_gateway/prompt_graph_v3.py` & `product/server/src/prompt_modules.rs`：为 `TailCond` 扩展可选字段 `min_calls`（`validate()` 拒绝 `< 1`）与 `not_called`（按截至当前锚点为止的 `seen_tools` 判定，保证前缀缓存不断）。
  - `product/server/prompts/research_isolation.txt` & `product/server/prompts/prompt_graph.json`：新增纯 `tail` 执行期护栏模块 `research_isolation`（不进 `pullable_ids`），主线程 `agent` 模式累计第 2 次外部检索且尚未派发 `run_subagent`/`run_worker` 时自动硬插隔离与停机纠偏提示。
- **回归测试**：
  - `product/recon/prompts_v3/test_prompt_graph_v3.py`（14/14）、`product/local_brain_gateway/test_brain.py`（117/117）及 `product/server/src/prompt_modules.rs` 镜像单测覆盖门控契约、三档深度、反模式、`min_calls`/`not_called` 触发边界与前缀缓存不变性。

## 3. 全量验证结果

- `product/local_brain_gateway/.venv/bin/python product/recon/prompts_v3/test_prompt_graph_v3.py`：14/14 passed
- `product/local_brain_gateway/.venv/bin/python product/local_brain_gateway/test_brain.py`：117 passed, 0 failed
- `cd product/app && npm test`：3982 passed, 0 failed（含 `prompt-coverage`、`prompt-conflicts`、`semantic-profile` 全部守卫）
- `cd product/app/src-tauri && cargo test --locked --lib`：722 passed, 0 failed, 19 ignored
- `cd product/app/automation-framework && cargo test --locked --lib`：94 passed, 0 failed, 13 ignored
- `bash product/recon/run_offline.sh`：103 files, 456 assertions（437 python + 19 node），ALL GREEN
