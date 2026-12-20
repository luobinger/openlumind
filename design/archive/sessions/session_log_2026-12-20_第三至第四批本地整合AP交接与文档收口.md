---
status: active
verified_at: 2026-12-20
source_of_truth: design/status/current.json
---

# 2026-12-20 第三至第四批本地整合 AP 候选交接文档与机器状态复核

## 1. 范围、基线与红线

- **任务范围**：AQ 组在本树完成两项固化测试（`product/app/test/audit-AM-knowledge-search.test.mjs` 新增 2 个 AQ 联合用例，保留原测试与边界）与第三至第四批交接文档、机器状态、索引及 `MANIFEST.md`；未修改产品实现、配置、脚本、锁文件、权限规则、构建门禁或验收标记；未访问真实用户数据、凭据、真实模型、用户 Chrome、`~/.openlumind` 或 `~/.lumind`；未推送、打包、安装、启动桌面或切流。
- **分支与版本链（git 实测）**：本组在独立 worktree 从 `audit-AP-5a603f9c` @ `686076223e3d4e00179810bca7570fa0a07f3266`（树 `07515ea31f53baeca6d8b4d61bc6aaf5f67e0998`）检出本地分支 `audit-AQ-68607622`。`git merge-base --is-ancestor` 核对链：AD `7ecc22c64faddcf89c22543869ae3de56e43fc4a`（树 `081d0fa56c96f60ab98ec6a570d14faa191803eb`）→ AH `5a603f9c3e4b7fd1f834ccfe836d28812bd16b43`（树 `dc0cb4c80adeb822ef592c4d7cbc68ef08ff3d47`）→ AO63 `c1a7dee2eba0ab8d080b3ff73c765bce146b63d8`（树 `d32ede334263bf37ecf5ee0bc580682e1d5c50a5`）→ AP `686076223e3d4e00179810bca7570fa0a07f3266`（树 `07515ea31f53baeca6d8b4d61bc6aaf5f67e0998`），祖先关系成立。
- **AP 候选身份**：`audit-AP-5a603f9c` @ `68607622`（父 `c9641822`；`c9641822` 父 `db18c092` 与 AM `e95ce593`；`db18c092` 父 AO63 `c1a7dee2` 与 AJ `7b729a69`）。AP 为本地隔离候选，**未合回 `feat/frontend-pure-source`（`2e35dbbd`）/`dev`（`b46392ec`）/`main`（`6dc2a70e`）、未推送、未打包、未安装、未切流**；正式门禁 `product/scripts/next_acceptance.txt` 仍为 `pending`，不能上线。
- **提交窗口**：AD→AH 4 个非合并提交（AE63 `7a442889`、AG63 `c1e1ec85`、AF `1ca464b8`、AI63/AH `5a603f9c`）+ 2 个合并（`8f6eb1b8`、`23082cec`），16 文件 +2134/-68；AH→AO63 3 个非合并（AK63 `8af5c02d`、AN63 `55942572`、AL `e435997c`）+ 1 个合并（`c1a7dee2`），39 文件 +4034/-242；AO63→AP 3 个非合并（AJ `7b729a69`、AM `e95ce593`、AP 计数测试 `68607622`）+ 2 个合并（`db18c092`、`c9641822`），24 文件 +2233/-57；AD→AP 合计 10 个非合并 + 5 个合并，61 文件 +8376/-342。`package.json`/`package-lock.json`/`pnpm-lock.yaml`/`Cargo.lock`/`product/scripts`/`product/recon`/`next_acceptance.txt` 差异 0；AD→AP 无 docs 改动（本组另增测试与交接文档，不将新测试或交接提交当作产品改动）。
- **未发生的高影响动作与实际安装**：已装 `~/Applications/OpenLumind.app` 保持 2026-12-19 回滚后的正式版 `lumind-ide` sha256 `8325813198a5f13af40cc05024e4cf5b9c4ec0e56d51bca19e25bcbcdaddee4f`（`83258131…`，回滚点 `~/Applications/OpenLumind.app.bak-20261219-080104`，数据备份 `~/openlumind-backups/pre-cutover-20261219-075448`），**实际安装未变**；本轮未复查用户设备、未打包、未重装、未切流。
- **隔离与离线依赖**：临时 `HOME` 隔离；`product/app` 用 `pnpm --offline --frozen-lockfile --frozen-store --trust-lockfile --store-dir <本机已有 store>` 安装，锁文件未改；Python 按 `product/local_brain_gateway/requirements.txt`（含 `keyring`）从本机离线缓存安装到本树 `product/local_brain_gateway/.venv`；`product/scripts/prompt_v3_oracle` 用本机 Rust 工具链 `cargo build --locked --release --offline` 构建到本树忽略目录作为离线门禁夹具。未联网、未调用外部模型、未使用假检索结果。

## 2. 来源区分：AP 交付回报 / 负责人抽验 / AQ 独立实跑 / 历史快照

| 类别 | 内容 | 口径 |
| :--- | :--- | :--- |
| **AD / AC 历史** | AD `7ecc22c6` 收口第二批 AC `5a530d00` 文档；第一批 S `a03db25c`、第二批 Z `8edf499b` | 保留在[第二批 AC 当日日志](../archive/sessions/session_log_2026-12-20_第二批本地整合AC交接与文档收口.md)（已归档）、[第一批 S 当日日志](../archive/sessions/session_log_2026-12-20_第一批本地整合S交接与文档收口.md)（已归档）与 `current.json` 历史快照；**不代表第三至第四批现状** |
| **AP 交付回报（任务输入）** | AP 组回报：前端 5020 项 5017 通过 / 0 失败 / 3 跳过（`dist-src`、隔离 HOME 的 eslint、需显式 A 轨 CLI 只读资源）；两态离线各 105 文件 / 1061 Python + 19 Node；Rust server 1173 通过 / 2 忽略；`src-tauri --lib` 1015 通过 / 27 忽略；`automation-framework` 95 通过 / 13 忽略；Web 预览通过；旧 AJ 三项在 AP 报告已通过 | **AP 交付回报，原 worktree 已回收，不宣称能查原日志**；与 AQ 独立实跑分列，不累计进 AQ 总数或旧总数 |
| **负责人独立抽验（AP 原树）** | 负责人抽验 AP 原树 AO63、AL、AM、project-lint 共 59 过，含真实 eslint | 负责人抽验记录，非 AQ 实跑；不重复累加 |
| **AQ 独立实跑（最终树）** | 见 §3：两项新测试与变异反证、`verify:next`、`npm test`、离线门禁、静态 IPC、工具契约、生成契约、架构、正式门禁与文档清单核对 | 本组实测；与 AP 报告、历史批次分开列 |
| **实际安装与候选** | 已装保持 `83258131…`（回滚点 `~/Applications/OpenLumind.app.bak-20261219-080104`）；AP 为本地隔离候选 | 未合回 `feat`/`dev`/`main`、未推送、未打包/安装、正式门禁 `pending`，不能上线 |

## 3. AQ 本树独立实跑（最终树）

### 3.1 两项固化测试与隔离变异反证

测试提交仅改 `product/app/test/audit-AM-knowledge-search.test.mjs`；未修改产品实现、提示词实现或依赖。继续使用现有真实本地 Python FastAPI 网关夹具、AO63 真实 `ChatOrchestrator` 与桌面分发器、受控 SSE 响应；不调用外部模型，不使用假检索结果。

1. **`AQ combined: same-batch enter_plan_mode keeps knowledge_search read-only and blocks ask_user/write_file with paired Plan request`**：同一 Agent 响应按顺序返回 `enter_plan_mode` → `knowledge_search` → `ask_user` → `write_file`（不同调用 id）；真实本地网关检索 `backend-api / backend delivery red lines` 命中真实 `curated` 语料并保留来源；`ask_user` 与 `write_file` 均被 `PLAN_MODE_READ_ONLY` 拒绝，零桌面分发、零审批、零问答卡、零文件/IPC 动作；后续请求头 `x-ide-mode: plan` 且工具集与 `buildToolRequestPlan({ gatewayMode: "plan" })` 一致，保留只读 `knowledge_search` 受限 schema（`query`/`domain`/`top_k`），不含 `ask_user`/`write_file`/`enter_plan_mode`；四个 `tool_call_id` 与回执精确配对。
2. **`AQ combined: duplicate load_guide calls in one batch stay accepted, attach full reasoning guide once, and keep knowledge receipt paired`**：同一批 `load_guide(reasoning)`、`knowledge_search`、`load_guide(reasoning)` 使用三个不同调用 id；两次 `load_guide` 均真实受理并保留原参数；第二轮请求在真实本地网关进程内经 Python `brain.prepare` 装配，完整 `reasoning.txt` 指南正文在装配结果中恰好出现一次（且只有一条指南消息，位于同批工具结果之后）；知识来源与正文仍留在 `knowledge_search` 原始回执及其对应的 tool 消息中，三个 `tool_call_id` 精确配对，互不串内容。
- **整文件复跑**：不使用 `--test-name-pattern` 代替整文件；`test/audit-AM-knowledge-search.test.mjs` **23/23 通过**（原 21 项 + 新 2 项，0 失败 / 0 跳过）；运行结束后核对本次临时本地网关进程与临时目录均已释放。
- **最小隔离变异反证（临时改生产文件，红后还原；最终树生产文件与提交前一致）**：
  - 变异 A：移除 `product/app/src-next/app/chatOrchestrator.ts` 中 `enter_plan_mode` 同批即时收紧 Plan 的 live 模式切换 → 整文件 **22 通过 / 1 失败**，失败断言为 `enter_plan_mode 后本会话保持只读 Plan 'agent' !== 'plan'`；还原后整文件 23/23。
  - 变异 B：移除 `product/local_brain_gateway/prompt_graph_v3.py` 的 `plan_tail` 对重复 `load_guide` 的去重保护 → 整文件 **22 通过 / 1 失败**，失败断言为 `指南正文必须是完整 reasoning 指南恰好一次 2 !== 1`（完整指南出现 2 次）；还原后整文件 23/23。
- 原测试与边界保留：Ask 零工具、非法参数拒绝、子代理白名单不增权、真实来源标签、宿主令牌校验、无外部服务。

### 3.2 最终树全量验证与静态复核（AQ 实测）

| 项目 | 命令 / 依据 | 结果与退出码 | 说明 |
| :--- | :--- | :--- | :--- |
| 纯源码门禁 | `cd product/app && npm run verify:next` | exit 0：`tsc` 0 错误；`verify:ipc` **556/556**（77 模块、556 domain wrappers、0 环、0 drift）；`verify:arch` **315 文件 0 违规**（maxLines=1200）；`verify-next-build` OK | 与 `npm test` 串行，先 `verify:next` 后 `npm test` |
| 全量前端测试 | `cd product/app && npm test`（临时 HOME；显式 `OPENLUMIND_PLAYWRIGHT_CORE`、`OPENLUMIND_TEST_CHROMIUM`；`npm_config_prefix` 指向本机已有 eslint 前缀，不联网下载；未伪造 `dist-src` 或用户数据，未为清跳过打包） | exit 0：**5022 项，5020 通过 / 0 失败 / 2 跳过**；跳过项为需 `dist-src` 的 Vite 源码构建散文守卫、需显式只读 A-track 资源的实包 CLI 守卫；真实 eslint 测试执行并通过 | AQ 新增 2 项已包含在 5022 内；AP 交付回报与专项/复跑不累加进此数 |
| 离线全套门禁 | `bash product/recon/run_offline.sh`（无 `product/app/dist`；本树忽略目录已离线构建 `v3oracle` 夹具） | exit 0：**105 文件，Python 1061/1061 + Node 19/19 = 1080/1080 ALL GREEN**（下限 105/1080；`test_runtime.py` 7/7：next 1/1、historical-archive 5/5、legacy-runtime 1/1，历史子套件不计为 Next 能力） | AQ 实测无 dist 状态；AP 交付回报两态数字单列于 §2 |
| 静态业务 IPC | `cd product/app && node scripts/audit-next-ipc.mjs --json`；并 `--ref 7ecc22c6`/`5a603f9c`/`c1a7dee2` | exit 0：**238/556（42.8%）**，剩余 **318**；`unresolved` 2 处（`app/bootstrap.ts:478:13`、`features/context/defaultWave3Deps.ts:156:7`）不计；相对 AD/AH/AO63 均 **0 新增 / 0 移除**；插件 6 包 18 方法 + 原生事件单列 | 静态调用点不是运行时/真机覆盖 |
| 工具契约分级 | `cd product/app && node scripts/tool-contract-report.mjs --json` | exit 0：目录 92 = **完整 13 + 部分 19 + 缺失 60**；`duplicates=[]`、`declaredNotInCatalog=[]`；`interactiveQuestionHost=false`：Agent **30**（12 完整 + 18 部分，含 `advisor`）/ Plan **17**（7 完整 + 10 部分）/ Ask **0**；`interactiveQuestionHost=true`：Agent **31**（12 完整 + 19 部分，增 `ask_user`）/ Plan 17 / Ask 0；`loadable=0` | 与审核时 `tool-parity` 13/92 不是同口径；完整项：`advisor`、`edit_file`、`enter_plan_mode`、`exit_plan_mode`、`find_files`、`load_guide`、`machine`、`multi_edit`、`save_skill`、`task_get`、`task_list`、`web_search`、`write_file` |
| 生成契约与架构 | `node scripts/verify-ipc-contracts.mjs`；`node scripts/verify-arch-boundaries.mjs` | exit 0：**556/556 commands across 77 modules**；exit 0：**315 files verified, 0 violations** | `verify:ipc` 只证明注册与生成一致 |
| 正式门禁 | `bash product/scripts/next_acceptance_gate.sh aq-check` | exit **6**：`next_acceptance.txt` 为 `pending`，在任何副作用前拒绝 | 正式 build/install 仍被拒 |
| 文档与清单 | 见 §6 | Status consistency、doc links、repo hygiene、INDEX 副本、MANIFEST 稳定性、JSON 重复键与敏感内容扫描 | 文档提交仅改文档与清单 |

### 3.3 受限知识来源与问答能力（实际口径）

- **`knowledge_search`（partial，只读）**：只调用宿主本地网关 `POST /api/knowledge/search`（真实 Python BM25 语料），实际可用的来源只有 **`curated`（手写/经验语料）** 与 **`official_docs`（mrdayone 手册）**；目录声明的 **`real_api` 代码语料腿在本地宿主不存在**，不下发也不承诺；未接 `corpus` 参数；`top_k` 1..20（默认 6）；拒绝模型指定网关地址、身份、附加头；Agent/Plan 只读可用，Ask 零工具，子代理白名单不增权；区分空结果、不可用、HTTP 错误、错误结构、超时与取消，并保留真实来源标签。
- **`ask_user`（partial，结构化问答）**：只接通标准 `questions`（1–4 题、每题 2–4 个带 `label`/`description` 的选项、单选/多选），且只在真实交互宿主存在且为 Agent 模式时下发/执行；Plan 只读约定不放开、Ask 零工具、子代理无交互权限；目录中的 `watch`（命令/监听等后台等待）与选项 `preview` 等未实现字段明确拒绝，不执行后台操作；问题卡与队列绑定原会话/原调用，取消、关闭、切换会话/工作区、切 Ask/Plan、停止、卸载或重复提交均不伪造答案、不遗留挂起请求；不改变审批与方案确认通道。

## 4. 第三至第四批已实现能力与边界（提交与代码复核）

- **AE63 `7a442889` + AG63 `c1e1ec85` 任务依赖闭环**：`agentTaskDependencies.ts` 在同一把会话锁内校验并保存任务依赖，防止反向引用漂移与并发成环；守护旧版本覆盖任务依赖，写入拒绝后释放同键锁；schema 支持新增依赖。工具契约仍将 `task_create`/`task_update` 列为部分实现：`task_create` 的 `activeForm`/`metadata`/`scope` 与 `task_update` 的 `activeForm`/`owner`/`metadata` 未接线并被门禁拒绝；**P0-3 不销账**。
- **AF `1ca464b8` + AI63 `5a603f9c` `load_guide`**：Next 仅接通目录 `id` 参数（完整/只读，Agent/Plan 静态下发，schema 来自网关目录原件）；仅同轮明确受理的调用触发指南，未受理调用在原历史保留调用与配对回执、发往网关的请求副本参数置空；Python `prompt_graph_v3.py` 与 Rust `prompt_modules.rs` 跳过空参数，避免拒绝触发正文或未知提示；保留旧 `name`/`guide` 别名与自动指南；重复同一 id 只附带一次完整指南。
- **AK63 `8af5c02d`**：进入 Plan 即时收紧同轮权限，按 Agent/Plan 分别下发 `enter_plan_mode`/`exit_plan_mode`；按批次复核调用与回执，完成门禁通过后才展示最终方案，确认时核对会话、工作区与正文；保留独立写入审批。
- **AN63 `55942572`**：在工具回执前持久化 Plan 只读状态；原始会话事件流保留隐藏标记；重试截断与保留标记共用 SQLite 事务（Rust `conversation_store.rs` + `sessionHistory.ts`）；撤回确认同步收紧权限；覆盖冷启动、草稿、同序号冲突、落盘失败与确认后重放。
- **AL `e435997c` + AO63 `c1a7dee2` `ask_user`**：接通 Next Agent 结构化问答交互（范围与边界见 §3.3）；AO63 合并 AL 与 Plan 收紧/持久化，防止旧答案越过 Plan 收紧与会话切换。
- **AJ `7b729a69`**：去重常驻提示词（`agent_core`/`answer_core`/`git_guide`/`memory`/`model_notes@openai`/`reader_state`/`truth_core`）并同步 Rust `prompts.rs` 过期措辞断言；AP 报告称旧 AJ 三项已通过（AQ 未重复计入）。
- **AM `e95ce593` + AP `c9641822`/`68607622` `knowledge_search`**：接通 Next 本地知识检索（范围与边界见 §3.3）；AP 合并解决与 AO63 在 `toolContract.ts`/`toolSchemas.ts` 及旧计数守卫上的交叠，复算契约 13/19/60、三协议静态下发 Agent 30（关 advisor 29）/有宿主 31、Plan 17、Ask 0，并更新 AL 三协议计数。

## 5. 明确未验收、未达项与后续改进（不得销账）

1. **P0-3 未销账**：`task_create`/`task_update` 仍为部分实现，`activeForm`/`metadata`/`scope`/`owner` 等参数未接线并被能力门禁拒绝；不读旧 `ol_tasks`、无迁移；新增依赖校验/锁修复不等于 P0-3 完成。
2. **工具契约未闭环**：**19 部分 / 60 缺失**，`search_tools` 未接通（`loadable=0`），`read_skill` 仅 `name`，`browser` 仅部分 action；`ask_user`、`knowledge_search` 仅为受限期部分支持（见 §3.3），不得写成完整支持。
3. **真实模型与外部服务未验收**：本组未调用真实模型、外部网络或模型代理；AP 交付回报的 Web 预览、旧 AJ 三项与负责人抽验夹具均不等于真实模型/真实网关/真实桌面端端到端验收；真实付费/本地模型效果与公网模型/代理 E2E 待验。
4. **真实 WKWebView 跨进程、持久化、隔离与桌面全链路未验收**：Plan 只读持久化只在单元/编排器/SQLite 夹具验证，不等于真实桌面重启恢复；真实 WKWebView 跨进程锁与存储可见性待验，旧 macOS 私密窗口跨重启限制不能漏；`chat_mirror_*` 与 `session_registry_awake/list` 仍未从 Next 业务代码调用，`watchdog_footprint`/`watchdog_webcontent_terminated` 保持 Rust 原生，Rust 阈值/原生熔断/休眠语义未改；隔离目录与隔离端口的真实桌面端闭环未完成（真实模型、WebView、系统文件选择器、原生拖放、通知、TCC/Keychain、真实 LSP、MCP OAuth、SSH 真实主机/钥匙串、mitmproxy、在线市场、更新端点、UI-7 全页面与 Plan 真实执行、Phase 3 真机验收等）；真实设备崩溃/休眠/多窗口/重启持久化待验。
5. **发布与安装边界**：AP 为本地隔离候选，未合回 `feat`/`dev`/`main`、未推送、未打包、未安装、未切流；正式门禁 `pending` 拒绝 rc=6，不能上线；实际安装未变（`83258131…`）；未验证 `npm ci`（使用 pnpm 离线冻结锁；两份锁文件对 `@tauri-apps/plugin-store` 2.4.3 / 2.4.4 差异保留）。
6. **语言与离线口径边界**：语言仅核心界面 zh-CN/en-US，其他设置页与部分面板仍为中文并如实标注；离线 `test_runtime` 的 `historical-archive 5/5` 与 `legacy-runtime 1/1` 属于历史/旧运行时回归，不计为 Next 能力。
7. **来源与计数边界**：AP 交付回报（原 worktree 已回收，不宣称能查原日志）、负责人独立抽验与 AQ 独立实跑分列；不将 AP 的 5020 项、AQ 的 5022 项、负责人抽验 59 项、专项与复跑累计相加；不改写历史记录及原始审核，不把新测试或交接提交当作产品改动。

## 6. 文档与清单复核

- **改动面**：测试提交仅改 `product/app/test/audit-AM-knowledge-search.test.mjs`（新增 2 个 AQ 用例与复用夹具辅助，未改产品实现）；交接提交仅改 `design/status/`、`design/frontend-next/`、`design/development/`、`INDEX.md`、`website/public/INDEX.md`、`product/app/AGENTS.md`、`product/app/README.md`、`MANIFEST.md` 与本日志/归档旧日志；未修改产品代码、配置、脚本、锁文件、权限规则、构建门禁或验收标记。
- **JSON**：`python3 -m json.tool design/status/current.json` exit 0；重复键扫描 0；新快照与 §2/§3 实测一致。
- **状态一致性**：`product/local_brain_gateway/.venv/bin/python product/recon/hygiene/test_status_consistency.py` **2/2 passed**，exit 0。
- **活跃文档断链 / Frontmatter**：`test_doc_links.py` **3/3 passed**，exit 0；`design/frontend-next/*.md` 额外检查 0 断链、0 问题，exit 0；`design/status/` 仅保留最近 2 份 `session_log_*.md`（第二批 AC 与本次），2026-12-20 第一批 S 日志已 `git mv` 至 `design/archive/sessions/` 并同步活跃文档链接。
- **仓库卫生**：`test_repo_hygiene.py` **3/3 passed**，exit 0。
- **索引副本**：`cmp -s INDEX.md website/public/INDEX.md` exit 0（逐字节一致）。
- **MANIFEST**：先暂存本组全部文档（含新日志与归档路径），`python3 product/scripts/gen_manifest.py` 连续重生成至去除首行生成时间后逐字节稳定；固定 `tracked=4498`、`untracked=0`（实际以最终生成输出为准）；C 段每个路径与字节数（含 `MANIFEST.md` 自身）核对一致。
- **提交前检查**：两次提交分别执行 `git diff --cached --check` exit 0；变更敏感内容扫描只统计命中数（不打印原文）为 **0**；未修改锁文件；两个本地提交分开（测试、交接文档与清单）。
- 本组自身提交哈希不预填于文档，见 Git 历史。
