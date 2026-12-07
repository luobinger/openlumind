---
status: active
verified_at: 2026-12-07
source_of_truth: product/app/src/main.js, product/app/test/e2e/tool_parity.mjs, product/recon/tool_parity/tool_call_results.json
---

# 工具逐个调用测试与补齐（2026-12-07）

## 目标

87 个工具目录（`server/prompts/tools_01431.json`）与参照侧同名同数，但“目录里有名字”不等于“执行层有分支”。这一轮建一个可重复的台子，把 87 个工具逐个送进真实执行器跑一次，按结果分三堆：真的走通、映射层就没有、外部依赖失败。然后逐个对照参照侧工具的真实语义，能本地落地的补真实分支，不适用的写清为什么。

## 台子怎么搭的

复用仓库已有的 e2e 基座（`test/e2e/{hooks,globals,deepstub,dom}.mjs`）：在 Node 里加载真实 `src/main.js`，把 Tauri 后端换成本地真实文件系统，网络 `fetch` 一律 reject。新增 `test/e2e/tool_parity.mjs`，从 87 目录逐项构造最小参数，走 `_mapToolCall` → `_executeToolStepInner`，每个调用 4 秒超时，结果写 `recon/tool_parity/tool_call_results.json`。

安全边界：全程在 `mkdtemp` 临时工作区；URL 指向 `127.0.0.1:1`；命令只用 `echo`；数据库用临时 sqlite。不碰用户真实项目，不发外部请求。

## 结果

`node test/e2e/tool_parity.mjs`：

| 结果 | 数量 | 含义 |
|---|---|---|
| `ok` | 47 | 真实执行并返回非错误结果（含主循环 4 个 + `test_flow` + `workflow`） |
| `desktop-only` | 31 | 进入真实执行分支并明确返回 `[不可用]`（非 Tauri 桌面能力门） |
| `map-empty` | 7 | 执行层还没有这个工具（`api_keys`/`devices`/`mobile`/`plugin`/`relay`/`smart_routing`/`teach`） |
| `interactive` | 2 | `ask_user` / `exit_ask_mode`，会停下来等用户 |
| `reported-failure` | 0 | 失败口径已收紧（识别 `[ERROR]`/`[失败]` 且非零退出），已全部清零 |

起点是旧口径 `ok=33 / map-empty=46`；收紧口径、修掉 `teach`/`suggest_skills`/`web_*`/`save_skill` 问题并落地 `test_flow`（阶段 1–5）与 `workflow`（阶段 1–6）后，80 个非空/非交互目录项（78 走通 + 2 交互）全部真实走通且 0 失败。

## 补了什么，怎么补的

第一批只做“映射到已有执行类型”，不新写执行分支：

| 工具 | 映射到 |
|---|---|
| `git` / `gh` / `lsp` | 已有 `git` / `gh` / `lsp`，按 `action` 转发 |
| `fs` | `delete` / `move` / `copy` / `mkdir` / `format` / `list` |
| `generate` | `genimage` |
| `repo` | 四种 `*_repo`，按 `platform` 分派 |
| `scaffold` | `web_scaffold` / `game_scaffold` / `createproject` |
| `live` | `liveenvironment` |
| `machine` | `system` |
| `capture` | 四个 `capture_*`，按 `action` 分派 |
| `design` | `designboard` / `figma` |
| `preview` | `browser` |
| `lookup` | `wiki_search` / `knowledge` |
| `enter_worktree` / `exit_worktree` | `worktree` 的 add / remove / list |

第二批写真实执行分支，因为参照侧这些工具不是“换个名字调用已有能力”，而是有自己的状态和行为：

| 工具 | 实现 |
|---|---|
| `task_create` / `task_get` / `task_list` / `task_update` | 本地任务表，localStorage + 内存镜像，create/get/list/update 四个 op |
| `enter_plan_mode` / `exit_plan_mode` | 切 `_currentAiMode` 和当前会话的 `mode`，调 `_updateModeUI()` |
| `sessions` / `session_view` / `start_session` / `send_message` / `list_agents` / `hand_off_to_session` | 基于已有的 `_chatSessions`、`_switchChatSession`、`_newChatSession`、`addMessage`；`list_agents` 读 `run._subAgentJobs` |
| `notebook_edit` | 读 `.ipynb`，按 `edit_mode` 做 replace / insert / delete，写回磁盘 |
| `suggest_skills` | 先查 `_skillsHomeRoot()` / `_skillDiscoveryBases()`（`~/.openlumind/skills`），并同时匹配 `_loadSkillsLocal()` 与 `_fileSkills` |
| `propose_goal` | 本地目标表，记完成条件 |
| `visualize` / `send_user_file` / `report_findings` / `wrap_up` / `mark_chapter` | 在工具卡片的 `vp` 里画对应结构；`mark_chapter` 往会话里插入章节 |
| `push_notification` | 桌面通知，Tauri 命令不可用时退回 Web Notification，再不行明确报“没发出去” |
| `sync_with_base_branch` | Rust 侧新增 `git_merge_branch` / `git_merge_abort` 两个命令，前端在已有 git 执行分支里加 merge / merge_abort 两个 op；`_GIT_MUTATING_OPS` 同步加进去，审批门照常问 |
| `agent_config` | 读写 `~/.openlumind/settings.json` 的 `roles` 和 `disabled`：list 列自定义工程师，add/remove 增删，enable/disable 启停工具；写回后清缓存并重读，`_userRoleMap()` 下一轮就能选中 |
| `test_flow`（阶段 1–5） | 源码轨（`src/agent/test-flow.js`、`src/agent/test-flow-image.js`、`main.js`、`files.rs`）实现 10 种 step、`assert_text`/`assert_screenshot`/`baseline`/`run_all`/`gif` 与白名单放行；发布包轨新增 `product/release/frontend/ol_test_flow.js` 与 `patch_test_flow.py` 接入 `prepare_dist.sh`（同步复用同一份 `test-flow*.js`，清理 `main-*.js` 残留 `.mrdayone/tests` 与品牌），新增 `test_test_flow.py` + `test_test_flow.mjs` 在 `app/dist` 复跑阶段 1–4 全绿（`prepare_dist.sh --check`、`dist2/test_prepare.py` 10/10、`run_offline.sh` 107 文件 650/650） |
| `workflow`（阶段 1–6） | 源码轨新增 `src/agent/workflow-parser.js` + `src/agent/workflow-engine.js`（声明式 JSON/YAML、运行前变量/依赖校验、阶段串行、`parallel` 并发上限 4、`depends_on`、`fail-fast`/`continue_on_error`、`run`+`check`+`report`、禁止任意 JS），接入 `main.js`（含 `_runAgenticLoop` `_panelConfig`/`_panelBody`、`.wf-progress` 卡片、`type: "worker"` 单检查点路由）、`tool-policy.js`（只读放行、需审批）、`approval-label.js`（列出子代理角色与命令）、`tool-icons.js` 与 `_STRICT_MUTATING_TOOL_NAMES`；发布包轨新增 `ol_workflow.js` + `patch_workflow.py` 接入 `prepare_dist.sh`（回落原生 `export const meta` JS），新增 `test_workflow.py` + `test_workflow.mjs`、`test/workflow-engine.test.mjs`（8/8）、`test/e2e/workflow.mjs` 全绿，`run_offline.sh` 108 文件 653/653 通过 |

配套改动：`tool-icons.js` 补了 `system`、`task`、`testflow`、`workflow` 和 11 种新卡片类型的图标与配色；`tool-policy.js` 登记了 `task`、`notebook`、`agentcfg`、`testflow`、`workflow` 的只读/审批策略；`approval-label.js` 补了 `notebook`、`testflow` 与 `workflow` 的审批文案。

## 剩下 7 个：逐个对照结论

这七个都不是“漏写 case”。按参照侧的工具语义和 OpenLumind 单机自用的定位逐个看：

**不适用（4 个）**

- `api_keys`：参照侧是联网账号的 API key 管理（创建、限额、吊销）。OpenLumind 单机没有账号体系，也没有计费。
- `relay`：中转服务接入与收款。只在联网运营时需要。
- `devices`：多设备协同（另一台机器上跑任务、同步项目）。单机自用没有第二个设备。
- `mobile`：Android / iOS 手机自动化。需要手机后端和模拟器桥，OpenLumind 没有。

**缺子系统（3 个）**

- `plugin`：参照侧有插件系统（manifest、界面块、定时器、生命周期）。OpenLumind 没有插件目录和加载器。
- `smart_routing`：参照侧按场景/错误在模型间切换。OpenLumind 是手动选模型，没有路由引擎。
- `teach`：参照侧的交互式步骤演示工具（`steps[{explanation, actions}]`）。此前因编辑距离 2 被 `_canonicalToolName` 误路由到 `search`，已阻断该劫持并归为待搭子系统。

硬把这七个映射到别的类型，就会变成“能返回一句话、但什么都没做”的壳子——比没实现更糟，因为模型会以为能力存在。所以它们留空，写在这里。

## 一个必须先说清的分叉

`src/main.js`（本轮改的）与 `dist`（正式包装载的）是两套前端。`prepare_dist.sh` 用 `frontend-baseline.zip` + `product/release/frontend/` 生成 dist，不重新构建 `src`。dist 里能看到 `task_create`、`session_view`、`report_findings` 等执行分支，而 `src` 没有——所以“源码轨补齐”不等于“发布包补齐”。

本轮只改源码轨，发布包同步是单独一步：要么把这些映射做进 `product/release/frontend/` 的补丁，要么重新生成 baseline。没有做这一步之前，`~/Applications/OpenLumind.app` 里的行为不会变。

## 下一步

继续按需要推进 `plugin` / `smart_routing` / `teach`（若立项），每块补完都跑 `tool_parity.mjs` 和 `npm test`，以“真实走通”而不是“映射存在”为完成标准；用户明确指令后再重装 `OpenLumind.app`。
