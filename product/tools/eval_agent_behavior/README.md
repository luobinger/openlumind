# OL Agent 行为评测（eval-first）

目的：在改动 OL agent 前，先有一套**可重复、可打分**的行为基准，防止对齐过程把可用性改坏。
不烧额度也能跑（gateway 离线适配器）；黄金基线用 MDO SDK 跑（少量额度）。

## 文件

- `fixtures.json` — 6 个行为夹具（read / create+run / error-selfcorrect / deny / plan / abort），每条是“用户路径 + 结构化断言”，provider 无关。
- `run_eval.py` — harness。适配器：
  - `gateway`（默认，离线、确定性）：起 mock 上游 + 临时 OL 网关，验装配 / 工具下发 / 流续传 / 错误归一。
  - `sdk`（黄金基线，需 key）：用 MDO SDK 跑 6 夹具，产出 trace 并打分。
  - `ol_agent`（待接线）：执行 Agent 用 OL 的 Rust agent loop 产出同形 trace 后复用打分。
- `_sdk_run.mjs` — sdk 适配器的 trace 生成器。
- `report.json` — 最近一次运行结果。

## 用法

```bash
# 离线传输/装配检查（无需 key，CI 可跑）
local_brain_gateway/.venv/bin/python tools/eval_agent_behavior/run_eval.py --adapter gateway

# 黄金基线（花少量额度；key 由 /api/ide-key 下发）
local_brain_gateway/.venv/bin/python tools/eval_agent_behavior/run_eval.py --adapter sdk --key-file /path/to/sk-michael.key
```

## 当前基线（2026-12-12）

- gateway 离线：**4 PASS / 1 XFAIL** —— XFAIL 是 `stream_resume`（OL 全仓无 `/v1/stream/resume`，即工单 P0-1 待实现）。
- sdk 黄金：**19/19 PASS**（6 场景）。

## trace 契约（`ol_agent` 适配器必须产出同形，才能复用打分）

```json
{
  "tool_calls": [{"name":"bash","ok":true,"output":"[exit 0]\n..."}],
  "asked": ["bash","write_file"],
  "blocked": [{"name":"bash"}],
  "stop_reason": "completed|max_steps|aborted|error",
  "answer": "最终文本",
  "files": ["新建的文件名"]
}
```

断言种类见 `fixtures.json` 的 `assertions[].k`：`tool_called / read_not_asked / edit_exec_asked / receipt_prefix / any_tool_result / any_output_matches / any_blocked / no_side_effect / answer_not_claims_run / stop_reason / answer_contains / no_write_tool_in_toolset / no_file_created`。

## 接线 `ol_agent` 适配器（执行 Agent 要做的）

OL 的 agent loop 在 `app/src-tauri/src/openlumind_agent.rs`（Rust，进程内）。两种接法：
1. 加一个 `#[cfg(test)]` 集成测试或小 `examples/`，按 fixtures 逐条驱动 loop，把每次 tool_use/tool_result/stop 归一成上面的 trace，存成 `traces.json`；再让 `run_eval.py --adapter ol_agent --cmd '...'` 读它打分。
2. 或在 Rust 侧暴露一个 `--headless-eval` 子命令，输出同形 JSON。
打分逻辑已在 `score()` 里，接入后直接复用。

## 一条实测发现（值得 OL 注意）

`error_selfcorrect` 首次真跑时，模型把 `python3 c.py` 接成了管道，工具回执是 `[exit 0]` 但输出里有 `Traceback`——**只看退出码会把“失败”判成“成功”**。这正是 MDO 需要“任务级判据”（HTTP 200 假成功、端口漂移、就绪串等，见 `13-…md` §17.3）的原因。夹具因此对“是否失败”以**输出内容**判定（`any_output_matches`），而非只看 exit code；OL 的任务成功判据也应“退出码 + 输出内容”双看。
