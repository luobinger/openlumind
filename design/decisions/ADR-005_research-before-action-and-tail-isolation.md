---
status: active
verified_at: 2026-12-06
source_of_truth: product/local_brain_gateway/prompt_graph_v3.py
---

# ADR-005：调研前置行为（Research-before-Action）双层驱动与主线程连搜硬护栏

## 背景与取舍

1. 单靠提示词约束模型「先调研、不闷头干活，且多轮外查切只读子代理」在长任务里容易漂移——主线程连续调用 `web_search` / `web_fetch` 会把数万字符网页原文滚雪球式带进后续每轮请求，直到撞上 150K 预算线。
2. 但把调研门控做成关键词硬路由或强制禁写同样脆弱（历史上 `looks_like_ui_task()` 已验证关键词门在变体措辞上漏触发、在小改文案上误拦）。
3. v3 提示图要求 `core` 5 模块精简稳定且 `plan_tail` 严格遵守**前缀缓存不变性**（同一份历史前缀每次算出相同锚点与正文），同时 `product/server/prompts/subagent_system.txt` 属于被 `RETIRED_SHA` 锁死的客户端死副本，不可直接改动。

## 决策

采用 **「软判定契约 + `plan_tail` 执行期硬护栏」双层驱动**：

1. **软判定层（不扩 `core` 模块数，零常驻膨胀）**：
   - `product/server/prompts/agent_core.txt` 第 4 条嵌入精简版三问硬门控（含全熟低风险反向跳过）、证据价序（手边证据 < 本机实验 < 外部检索）、固定顺序契约与只读子代理派发阈值（≥ 2 轮外部检索/抓取或 ≥ 3 个大网页/未知文件）。
   - `product/server/prompts/research_core.txt` 按赌注量化为 `Low`（0 外部调研）/ `Medium`（1 路一手源）/ `High`（≥ 2 路独立一手源 + 关键数字回源复核）三档，补齐场景映射与 4 条反模式防御。
   - `product/server/prompts/memory.txt` 明确外部调研结论落盘门槛：必须同时满足「跨会话可复用」且「附一手来源与抓取日期」。
   - 子代理精简回传格式通过主线程派发 brief 契约约束（`research_core.txt`、`research_isolation.txt`、`collaboration_dispatch.txt`），不触碰死副本 `subagent_system.txt`。
2. **Harness 执行期硬护栏（1:1 同步 Python 与 Rust）**：
   - 在 `product/local_brain_gateway/prompt_graph_v3.py` 与 `product/server/src/prompt_modules.rs` 为 `TailCond` 扩展可选字段 `min_calls`（正整数，默认 1，`validate()` 拒绝 `< 1`）与 `not_called`（按截至当前锚点为止的 `seen_tools` 判定，严格保持前缀缓存逐字节稳定）。
   - 在 `product/server/prompts/prompt_graph.json` 新增纯 `tail` 执行期模块 `research_isolation`（`research_isolation.txt`，不进 `pullable_ids`）：主线程 `agent` 模式下外部检索工具累计调满 2 次且尚未调用 `run_subagent` / `run_worker` 时，网关自动在 `tool_result` 后硬插入一次隐藏编排提示，拉住主线程立刻停搜落计划或切只读子代理；`subagent` / `plan` / `explorer` / `reviewer` 模式不触发。

## 守卫

- `product/local_brain_gateway/.venv/bin/python product/recon/prompts_v3/test_prompt_graph_v3.py`（14/14）
- `product/local_brain_gateway/.venv/bin/python product/local_brain_gateway/test_brain.py`（117/117）
- `product/server/src/prompt_modules.rs` 镜像单测 `tail_min_calls_and_not_called_guard_preserves_prefix_cache`
- `cd product/app && npm test`（含 `prompt-coverage.test.mjs`、`prompt-conflicts.test.mjs`、`semantic-profile.test.mjs`）
