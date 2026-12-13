# 0.14.32 增量实施状态（历史快照：2026-12-12 上午，`934b4ed` 分支）

> **⚠️ 历史快照标识**：本文件记录的是 2026-12-12 上午历史分支 `mdo-workorders-20261212`（`934b4ed`）当时的进度与计数快照，**不是 `origin/main` 最终状态**。截至 2026-12-12 晚间，代码已合入 `origin/main` `6629b09`（代码树 `94fa313`）并完成 T09 安装（`c19db1d4…`）；当前真相请以 `origin/main` 的 `design/status/current.json` 与 `design/status/HANDOFF.md` 为准。

## 已完成

**提示词层（`product/server/prompts/`）**

- 新增 pull-only 模块：`delivery_contract.txt`、`corrections.txt`、`temperament.txt`、`humor.txt`、`lateral_craft.txt`。
- 原地增补：`truth_core.txt`（空结果/真假来源）、`reasoning.txt`（换路、短追问、轮次中正文、代词、反表演文风）、`voice.txt`（按问题量级作答）、`chat.txt`（何时查、只读）、`plan.txt`（方案是文档）、`no_flattery.txt`（赞美是断言）、`answer_professional.txt`（结论先行）、`git_guide.txt`（新提交优先、PR 结构）、`rule_leverage.txt`（保留四步法）。
- 图接线：`prompt_graph.json` 从 31 个模块增到 36 个；5 个新模块均为 `pull`，不进默认前缀。
- `load_guide` 描述（`tools.json` / `tools_01431.json` / 前端 `tool-catalog.js`）与新模块 id 同步。
- `product/server/src/prompts.rs` 的 `PROMPT_NAMES` 与 `product/local_brain_gateway/brain.py` 的 `IDE_PROMPT_NAMES` 同步。
- `product/server/prompts/README.md` 更新预算与当时 91 工具目录说明（最终 `main` 目录已为 92 工具）。

**工具层（三个低风险工具）**

- `probe_env`、`openapi_parser`、`docker_compose_up` 已进 `product/server/prompts/tools_01431.json`，目录从 88 增至 **92**（+performance_profile）。
- 执行路径已核：`product/recon/tool_parity/audit_tool_parity.py` 对三者均判 `direct`；`probe_env` 走 Rust `env_probe::probe_env`，`openapi_parser` / `docker_compose_up` 走前端 `main.js` 的 `_mapToolCall` 与执行分支。
- 策略：`docker_compose_up` 在 plan/explorer/reviewer/chat 被拒；`probe_env` / `openapi_parser` 在 plan 放行、chat 不放行；`docker_compose_up` 在 agent/subagent 放行（devops 角色可用）。
- 计数断言同步（当时快照 91，最终 `main` 为 92）：`test_tools_v3.py`、`test_agent_ecosystem.py`、`test_resource_resolution.py`、`test_resources.py`、Rust `prompts_never_name_a_tool_that_does_not_exist`。

**技能层**

- 补上 `product/local_brain_gateway/bundled_skills/reverse-engineering/scripts/decompile_slice.py` 与 `native_rpc_bridge.py`；后者本地 RPC 头改为 `X-OpenLumind-Token`。
- 4 个新技能保留 OL 本地改写版，没有用上游覆盖。
- `.gitignore` 的 `reverse-engineering/` 改为 `/reverse-engineering/`：原规则会连 `bundled_skills/reverse-engineering/` 一起忽略，新脚本会静默不进提交；现只忽略仓库根目录的本地逆向产物。

**预算处理**

- `agent` 默认前缀原本 `16,122 / 16,500`，`research` 只剩 `92` 字符余量，所以没有把服务端 7KB 新段落塞进 core；改为 pull-only 模块。当前 `agent` 默认 `16,146`，`research` `25,432`，仍在 `16,500 / 25,500` 内。

## 运行态产物（本轮新增）

- **code-map 三件套（已作废，收口时移除）**：当时快照曾拷入 `code-map.mjs` / `code-map-init.mjs` / `code-map-hook.mjs`；**`1620bd9` 收口基线已将其作为 1,994 行死代码删除**，现行 `bundled_skills/code-map/scripts/` 只有 `cli.mjs` / `engine.mjs`，且 hook 事件链路（`ol_context_wave3.js → /api/ide/context-event → code_map_bridge.py → engine.mjs`）已通。
- **会话名册**：`session_registry.rs` 新增 `write_roster`（当时快照 Rust 815/0，后续在 `c8c031c` 完成 P1-3 4 项对齐）。
- **shell-snapshot**：`src-tauri/src/shell_snapshot.rs` 实现 `refresh()`（`probe_shell` 抓 `typeset -f`/`declare -f`，过滤 autoload 桩，写 0600 快照）、`prefix_for`（`source ... || true;`）、`prefixed`；`tasks.rs` 在 posix `-lc` 命令前 source；启动后台刷新；命令 `shell_snapshot_refresh`/`shell_snapshot_status`。5 个单测。
- **watchdog**：`src-tauri/src/watchdog.rs` 实现 `beat`/`stall_tick`/后台线程/`crash.log`+`crash-events.jsonl`，按 kind 限频 60s；命令 `watchdog_beat`/`watchdog_webcontent_terminated`/`watchdog_footprint`；`ol_bootstrap.js` 每 4s beat（前端心跳只能来自 UI 线程）。5 个单测。
- **chat-mirror**：`src-tauri/src/chat_mirror.rs` 实现 `split_mirror`/`write_mirror_to`/`read_mirror_from`，三份 gzip 0600 原子写；由 `session_registry::write_roster` 在每次 put/remove 时从 registry 重建（open=在册，closed=空，真实非伪造）；命令 `chat_mirror_write`/`chat_mirror_read`。4 个单测。
- **项目 markdown 三节摘要**：`session_registry::render_summary`/`write_project_summary_in`/`session_summary_write`，写 `projects/<slug>/sessions/<id>.md`，固定「停在哪 / 做过的事 / 改过的文件」，缺项写「未记录」；会话 remove 时用 registry 记录自动落一份。4 个单测。
- **skill-runtime**：依赖清单已提取，249 MB venv 未复制；provisioning 脚本未写（有意）。

## 本轮补充

- 恢复 `truth_core.txt` 被 node 测试钉住的两处措辞：`distinguish verified fact` 与 `claim only work you actually completed and verified`；压缩版其余条目不变，预算仍在 16_500 / 25_500 内。
- 运行态四块已落地（见上），`ol_bootstrap.js` 增加 4s 看门狗心跳。

## 未完成（2026-12-12 晚间收口修正）

> 以下条目按 2026-12-12 晚间 `origin/main`（`6629b09` / 代码树 `94fa313` + T09 `c19db1d4…`）修正后状态：
> - **`performance_profile`**：已进目录（92）且 `tool_parity` 为 `direct`；
> - **`machine`**：8 个只读/自述 action 已进目录（`5717a9d`）且前端路由已由 `827ece7` 接线并随 T09 安装；14 个逆向/防篡改 action 明确 `supported:false`（N/A）；
> - **`webcontent_terminated`**：已随 P0-2 `246be6b` 完成自动重载与 60s/3 次崩溃风暴熔断；
> - **T09 真机重建安装**：已完成（`c19db1d4…`）。
> - **仍未做（可选）**：`browser` +20 action、`devices` 单机 4 项、P1-2 `permissionMode`、`task_acceptance` 开关、P1-5（`assembly*` / `doc_reconcile` 映射决策）、P2-1 / P2-3。

**当时快照未完成记录（历史保留，勿与最终状态混写）**

- 当时快照（上午）：`assembly`、`assembly_ui`、`assembly_task`、`deploy_site`、`performance_profile`、`run_cmd`、`doc_reconcile` 尚未进目录；`machine` +14、`devices` +3、`browser` +20、`remote` relay 系列、`capture` 拆分未进目录。

## 当时快照验证结果（2026-12-12 上午，非最终 `origin/main` 数字）

| 门 | 当时快照结果（旧计数勿混用） |
|---|---|
| `bash product/recon/run_offline.sh` | **当时快照**：116 文件 / 727 Python 断言 / node 19 / 合计 746/746（最终 `94fa313` 为 117 文件 / 764/764） |
| `python3 product/recon/prompts_v3/test_prompt_graph_v3.py` | **17/17 passed**（当时快照） |
| `python3 product/recon/prompts_v3/test_tools_v3.py` | **9/9 passed**（当时快照） |
| `python3 product/recon/tool_parity/audit_tool_parity.py --json` | 92 工具 / 4 alias / 8 missing（当时快照） |
| `node --test test/logic.test.mjs test/tool-policy.test.mjs test/tool-reach.test.mjs` | **1333/1333 passed**（当时快照） |
| `cargo test --locked prompts:: -- --test-threads=1` | **当时快照**：132 passed, 1 failed（`8_140` 阈值问题已在同日下午 T08 解决） |
| `fixtures/test_prompt_delta.py` | **PASS**（当时快照） |
| `fixtures/test_skill_delta.py` | **PASS**（当时快照） |
| `fixtures/test_branding_guard.py` | **PASS**（当时快照） |
| `fixtures/test_low_risk_tools.py` | **PASS**（当时快照） |
| `fixtures/test_tool_delta.py` | **FAIL**（当时快照预期红） |
| `node --check` 三个 code-map 脚本 | **PASS**（当时快照；该三件套已于 `1620bd9` 移除） |
| `python3 product/recon/skills2/test_bundled_skills.py` | **4/4 passed**（当时快照） |
| `cargo test --locked --lib session_registry::tests` | **4/4 passed**（当时快照） |
| `cargo test --locked --lib`（桌面壳全量，串行） | **当时快照**：833 passed / 0 failed / 20 ignored（`d6375e2` 为 863/0/20；`94fa313` 未复跑） |
| `bash product/recon/run_offline.sh`（含前端心跳） | **当时快照**：116 文件 / 727 断言 / 合计 746/746 |
| `cd product/app && npm test` | **当时快照**：4038 passed / 0 failed / 1 skipped（`5717a9d` 为 4056/0/2；`94fa313` 未复跑） |
| `cargo test --locked prompts::tests`（网关侧，串行） | **当时快照**：107 passed / 1 failed（T08 后当时 `934b4ed` 为 108/0；`94fa313` 未复跑） |

### 剩余 Rust 失败的性质

`prompt_graph_routes_design_stages_and_avoids_automation_spillover`：automation 提示 ~8,580 token，阈值 8,140。本次对 agent 常驻层的净增只有 `truth_core` 约 33 字符；阈值在改动前已被 0.14.32 基线推过。没有为了让测试变绿而抬阈值。

## 下一步

1. **剩余工具**：先做 `performance_profile`（浏览器性能采集入口已存在）与 `run_cmd` 的目录/去重评估；`assembly*` 先做 plugin 映射；`deploy_site` 换成 OL 自己的部署路径或不做。
2. **action 增量**：`machine` 新 action 放 REA 门后；`browser`/`devices`/`remote` 按真实 handler 逐个进目录。
3. **真实任务回归**：在隔离项目里验证“问题→讨论→改动”三分法、空搜索结果不说不存在、轮次结束不空转、`probe_env` 在命令缺失时被调用、`openapi_parser` 对本地/公网 spec 都能出清单、`docker_compose_up` 在容器 Exited 时不报成功。
4. **基线清理**：单独一轮修 automation token 阈值；不要混在 0.14.32 功能增量里。
