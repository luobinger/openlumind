# 0.14.32 增量实施状态（2026-12-12）

## 已完成

**提示词层（`product/server/prompts/`）**

- 新增 pull-only 模块：`delivery_contract.txt`、`corrections.txt`、`temperament.txt`、`humor.txt`、`lateral_craft.txt`。
- 原地增补：`truth_core.txt`（空结果/真假来源）、`reasoning.txt`（换路、短追问、轮次中正文、代词、反表演文风）、`voice.txt`（按问题量级作答）、`chat.txt`（何时查、只读）、`plan.txt`（方案是文档）、`no_flattery.txt`（赞美是断言）、`answer_professional.txt`（结论先行）、`git_guide.txt`（新提交优先、PR 结构）、`rule_leverage.txt`（保留四步法）。
- 图接线：`prompt_graph.json` 从 31 个模块增到 36 个；5 个新模块均为 `pull`，不进默认前缀。
- `load_guide` 描述（`tools.json` / `tools_01431.json` / 前端 `tool-catalog.js`）与新模块 id 同步。
- `product/server/src/prompts.rs` 的 `PROMPT_NAMES` 与 `product/local_brain_gateway/brain.py` 的 `IDE_PROMPT_NAMES` 同步。
- `product/server/prompts/README.md` 更新预算与 91 工具目录说明。

**工具层（三个低风险工具）**

- `probe_env`、`openapi_parser`、`docker_compose_up` 已进 `product/server/prompts/tools_01431.json`，目录从 88 增至 **92**（+performance_profile）。
- 执行路径已核：`product/recon/tool_parity/audit_tool_parity.py` 对三者均判 `direct`；`probe_env` 走 Rust `env_probe::probe_env`，`openapi_parser` / `docker_compose_up` 走前端 `main.js` 的 `_mapToolCall` 与执行分支。
- 策略：`docker_compose_up` 在 plan/explorer/reviewer/chat 被拒；`probe_env` / `openapi_parser` 在 plan 放行、chat 不放行；`docker_compose_up` 在 agent/subagent 放行（devops 角色可用）。
- 计数断言同步：`test_tools_v3.py`、`test_agent_ecosystem.py`、`test_resource_resolution.py`、`test_resources.py`、Rust `prompts_never_name_a_tool_that_does_not_exist` 均改为 91。

**技能层**

- 补上 `product/local_brain_gateway/bundled_skills/reverse-engineering/scripts/decompile_slice.py` 与 `native_rpc_bridge.py`；后者本地 RPC 头改为 `X-OpenLumind-Token`。
- 4 个新技能保留 OL 本地改写版，没有用上游覆盖。
- `.gitignore` 的 `reverse-engineering/` 改为 `/reverse-engineering/`：原规则会连 `bundled_skills/reverse-engineering/` 一起忽略，新脚本会静默不进提交；现只忽略仓库根目录的本地逆向产物。

**预算处理**

- `agent` 默认前缀原本 `16,122 / 16,500`，`research` 只剩 `92` 字符余量，所以没有把服务端 7KB 新段落塞进 core；改为 pull-only 模块。当前 `agent` 默认 `16,146`，`research` `25,432`，仍在 `16,500 / 25,500` 内。

## 运行态产物（本轮新增）

- **code-map 三件套**：`code-map.mjs` / `code-map-init.mjs` / `code-map-hook.mjs` 已拷入 `product/local_brain_gateway/bundled_skills/code-map/scripts/`，`~/.mrdayone`→`~/.openlumind`、品牌替换；`node --check` 三个都通过。hook 事件映射到 OL 工具事件还没做。
- **会话名册**：`session_registry.rs` 新增 `write_roster`，在 put/remove/window 关闭时写 `~/.openlumind/sessions/INDEX.md` + `sessions/<id>.json`；4 个 session_registry 测试通过，完整 `cargo test --locked --lib` 815 passed / 0 failed / 20 ignored。
- **shell-snapshot**：`src-tauri/src/shell_snapshot.rs` 实现 `refresh()`（`probe_shell` 抓 `typeset -f`/`declare -f`，过滤 autoload 桩，写 0600 快照）、`prefix_for`（`source ... || true;`）、`prefixed`；`tasks.rs` 在 posix `-lc` 命令前 source；启动后台刷新；命令 `shell_snapshot_refresh`/`shell_snapshot_status`。5 个单测。
- **watchdog**：`src-tauri/src/watchdog.rs` 实现 `beat`/`stall_tick`/后台线程/`crash.log`+`crash-events.jsonl`，按 kind 限频 60s；命令 `watchdog_beat`/`watchdog_webcontent_terminated`/`watchdog_footprint`；`ol_bootstrap.js` 每 4s beat（前端心跳只能来自 UI 线程）。5 个单测。
- **chat-mirror**：`src-tauri/src/chat_mirror.rs` 实现 `split_mirror`/`write_mirror_to`/`read_mirror_from`，三份 gzip 0600 原子写；由 `session_registry::write_roster` 在每次 put/remove 时从 registry 重建（open=在册，closed=空，真实非伪造）；命令 `chat_mirror_write`/`chat_mirror_read`。4 个单测。
- **项目 markdown 三节摘要**：`session_registry::render_summary`/`write_project_summary_in`/`session_summary_write`，写 `projects/<slug>/sessions/<id>.md`，固定「停在哪 / 做过的事 / 改过的文件」，缺项写「未记录」；会话 remove 时用 registry 记录自动落一份。4 个单测。
- **skill-runtime**：依赖清单已提取，249 MB venv 未复制；provisioning 脚本未写（有意）。

## 本轮补充

- 恢复 `truth_core.txt` 被 node 测试钉住的两处措辞：`distinguish verified fact` 与 `claim only work you actually completed and verified`；压缩版其余条目不变，预算仍在 16_500 / 25_500 内。
- 运行态四块已落地（见上），`ol_bootstrap.js` 增加 4s 看门狗心跳。

## 未完成（有意）

**剩余 6 个服务端新工具**

- `assembly`、`assembly_ui`、`assembly_task`、`deploy_site`、`performance_profile`、`run_cmd`（以及受 `docReconcile` 门控的 `doc_reconcile`）尚未进目录。
- 原因：`assembly*` 需要先映射到 OL 的 `plugin` 体系；`deploy_site` 绑定 `michaelide.xyz`，属于 MDO 云服务，不应照抄；`run_cmd` 与 `bash`/`pwsh` 去重；`performance_profile` 需要浏览器性能采集入口。先加目录没有执行路径就是假对齐。

**其他工具 action 增量**

- `machine` +14、`devices` +3、`browser` +20、`remote` relay 系列、`capture` 拆分仍未进目录；同样等 Rust/RPC handler。

## 验证结果

| 门 | 结果 |
|---|---|
| `bash product/recon/run_offline.sh` | **ALL GREEN**，116 文件 / 727 Python 断言 / node 19 / 合计 746/746 |
| `python3 product/recon/prompts_v3/test_prompt_graph_v3.py` | **17/17 passed** |
| `python3 product/recon/prompts_v3/test_tools_v3.py` | **9/9 passed**（含三个低风险工具与策略断言） |
| `python3 product/recon/tool_parity/audit_tool_parity.py --json` | 92 工具 / 4 alias / 8 missing；三个新工具均 **direct** |
| `node --test test/logic.test.mjs test/tool-policy.test.mjs test/tool-reach.test.mjs` | **1333/1333 passed** |
| `cargo test --locked prompts:: -- --test-threads=1` | **132 passed, 1 failed**；失败是 automation token 阈值，改动前已超，见下 |
| `fixtures/test_prompt_delta.py` | **PASS** |
| `fixtures/test_skill_delta.py` | **PASS** |
| `fixtures/test_branding_guard.py` | **PASS** |
| `fixtures/test_low_risk_tools.py` | **PASS** |
| `fixtures/test_tool_delta.py` | **FAIL**（完整 9 工具增量未完成，预期红） |
| `node --check` 三个 code-map 脚本 | **PASS** |
| `python3 product/recon/skills2/test_bundled_skills.py` | **4/4 passed** |
| `cargo test --locked --lib session_registry::tests` | **4/4 passed** |
| `cargo test --locked --lib`（桌面壳全量，串行） | **833 passed / 0 failed / 20 ignored** |
| `bash product/recon/run_offline.sh`（含前端心跳） | **ALL GREEN**，116 文件 / 727 断言 / 合计 746/746 |
| `cd product/app && npm test` | **4038 passed / 0 failed / 1 skipped**（4039） |
| `cargo test --locked prompts::tests`（网关侧，串行） | **107 passed / 1 failed**；唯一失败是改动前就有的 automation token 阈值 |

### 剩余 Rust 失败的性质

`prompt_graph_routes_design_stages_and_avoids_automation_spillover`：automation 提示 ~8,580 token，阈值 8,140。本次对 agent 常驻层的净增只有 `truth_core` 约 33 字符；阈值在改动前已被 0.14.32 基线推过。没有为了让测试变绿而抬阈值。

## 下一步

1. **剩余工具**：先做 `performance_profile`（浏览器性能采集入口已存在）与 `run_cmd` 的目录/去重评估；`assembly*` 先做 plugin 映射；`deploy_site` 换成 OL 自己的部署路径或不做。
2. **action 增量**：`machine` 新 action 放 REA 门后；`browser`/`devices`/`remote` 按真实 handler 逐个进目录。
3. **真实任务回归**：在隔离项目里验证“问题→讨论→改动”三分法、空搜索结果不说不存在、轮次结束不空转、`probe_env` 在命令缺失时被调用、`openapi_parser` 对本地/公网 spec 都能出清单、`docker_compose_up` 在容器 Exited 时不报成功。
4. **基线清理**：单独一轮修 automation token 阈值；不要混在 0.14.32 功能增量里。
