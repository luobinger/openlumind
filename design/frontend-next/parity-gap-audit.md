---
status: active
verified_at: 2026-12-21
source_of_truth: product/app/src-next/
---

# 纯源码前端真实接线审计与差距盘点（`parity-gap-audit`）

> **最新指引（2026-12-25 已暂时封存）**：封存总结与最新基线见 [ARCHIVE.md](../../ARCHIVE.md) 与 [current.json](../status/current.json)。本文正文保留 `81de02c1` / AV63 / AP / AC / S / `2e35dbbd` 各阶段历史审计快照，不再重复维护易变总数。截至 `feat/frontend-pure-source` @ `81de02c1` 的快照实测（`verify:ipc` **557/557**、静态业务 IPC **240/557 (43.1%)**、工具契约 **92 = 15 完整 + 18 部分 + 59 缺失**、`verify:arch` **325 文件 0 违规**、隔离包 `OpenLumind Next.app` 与独立性扫描现状）请以[2026-12-21 里程碑日志](../status/session_log_2026-12-21_独立化收口_隔离包构建与扫描门禁全链对齐.md)及 [current.json](../status/current.json) 为准。

**第五批本地整合候选复核（2026-12-20，历史快照，AV63 `b412d6ac`，树 `e1076ee4…`，父 `24534679` 与 `264ec501`，合并基 `91a91dbb`；经 AS63/AU `24534679`、AT `264ec501`，基线 `2e35dbbd`；本地隔离未合并/未推送/未安装/未打包，正式门禁 `pending`，不能上线；实际安装未变 `83258131…`）**　AZ 本树独立实跑：`verify:ipc` **556/556 是生成契约**（77 模块、556 wrappers、0 环、0 drift），**不是 556 个业务调用**；静态业务 IPC **238/556（42.8%）**，剩余 **318**（2 个 `unresolved` 调用点排除：`app/bootstrap.ts:478:13`、`features/context/defaultWave3Deps.ts:156:7`），相对 AP **0 新增/0 移除**；`tool-contract-report.mjs` 现行契约分级 **92 = 完整 15 + 部分 17 + 缺失 60**（`duplicates=[]`、`declaredNotInCatalog=[]`），静态下发：`interactiveQuestionHost=false` 时 **Agent 30（12 完整 + 18 部分，含 `advisor`）/ Plan 17（7 完整 + 10 部分）/ Ask 0**，`interactiveQuestionHost=true` 时 **Agent 31（增 `ask_user`）/ Plan 17 / Ask 0**，`loadable=0`；`read_skill`/`task_update` 升为完整，`task_create` 仍部分且唯一缺口 `scope`（需产品决策，**P0-3 未销账**）；正式门禁 pending 拒绝 rc=6。两态离线（干净无 dist / 本组临时占位 dist 后移除）均 **105 文件 / 1061 Python + 19 Node = 1080/1080 ALL GREEN**；定向回归 10 文件 **167/167**；`test_runtime.py` 7/7（next 1/1、historical-archive 5/5、legacy-runtime 1/1，历史子套件不计 Next）；`test_protocol_real.py` 真实上游跳过；本次未重跑全量 `npm test`/`verify:next`（前端产品未变）。AV63 外部回报（任务输入，与 AZ 实跑分列、不累计）：工单全量 **5050 中 5048 通过 / 0 失败 / 2 跳过**（缺 `dist-src`、A-track 资源）、并集 **219/219**、负责人独立最终导出 **十一文件含 task 206/206**（与并集重叠不得加总）；此前离线临时路径含 `.venv` 1078/1080，换路径后 1080/1080。第五批已交付 AS63/AU、AT、AV63；**未销账**：P0-3（`task_create.scope` 未接）、工具契约 17 部分/60 缺失、`search_tools` 未接、真实模型、WKWebView 跨进程/持久化/隔离与真机/桌面全链路。详见[第五批当日日志](../archive/sessions/session_log_2026-12-20_第五批本地整合AV63交接与文档收口.md)。以下 AP `68607622`、AC `5a530d00`、S `a03db25c` 与 `2e35dbbd` 段落均为历史快照。

**第三至第四批本地整合候选复核（2026-12-20，历史快照，`68607622`，基线 `2e35dbbd`，经 AD `7ecc22c6` → AH `5a603f9c` → AO63 `c1a7dee2`；本地隔离未合并/未推送/未安装，正式门禁 `pending`，不能上线）**　AP 候选 `audit-AP-5a603f9c` 树 `07515ea31f53baeca6d8b4d61bc6aaf5f67e0998`（父 `c9641822`，AD→AP 10 非合并 + 5 合并、61 文件 +8376/-342；锁文件/脚本/recon/验收标记 0 差异）。AQ 本树独立实跑：`verify:ipc` **556/556 是生成契约**（77 模块、556 wrappers、0 环、0 drift），**不是 556 个业务调用**；静态业务 IPC **238/556（42.8%）**，剩余 **318**（2 个 `unresolved` 调用点排除：`app/bootstrap.ts:478:13`、`features/context/defaultWave3Deps.ts:156:7`），相对 AD/AH/AO63 均 **0 新增/0 移除**；`tool-contract-report.mjs` 现行契约分级 **92 = 完整 13 + 部分 19 + 缺失 60**（`duplicates=[]`、`declaredNotInCatalog=[]`），静态下发：`interactiveQuestionHost=false` 时 **Agent 30（12 完整 + 18 部分，含 `advisor`）/ Plan 17（7 完整 + 10 部分）/ Ask 0**，`interactiveQuestionHost=true` 时 **Agent 31（增 `ask_user`）/ Plan 17 / Ask 0**，`loadable=0`；`verify:arch` **315 文件 0 违规**；正式门禁 pending 拒绝 rc=6。AQ 实跑：`verify:next` 通过；`npm test` **5022 项：5020 通过 / 0 失败 / 2 跳过**（AQ 新增 2 项 AM 联测计入；真实 eslint 已跑；跳过 `dist-src` 与显式只读 A-track CLI）；离线无 dist **105 文件 / 1061 Python + 19 Node = 1080/1080 ALL GREEN**；AM 整文件 23/23，隔离变异 A/B 分别转红后还原。**AP 交付回报（原 worktree 已回收，不宣称能查原日志，非 AQ 实跑，不累计）**：前端 5020 项 5017 通过 / 0 失败 / 3 跳过（`dist-src`、隔离 HOME eslint、需显式 A 轨 CLI 只读资源）；两态离线各 105 文件 / 1061 Python + 19 Node；Rust server 1173 通过 / 2 忽略；`src-tauri --lib` 1015 通过 / 27 忽略；`automation-framework` 95 通过 / 13 忽略；Web 预览通过；旧 AJ 三项已通过。负责人独立抽验 AP 原树 AO63、AL、AM、project-lint 共 59 过（含真实 eslint）。第三至第四批已实现任务依赖闭环、`load_guide` 同轮明确受理、Plan 同批收紧与回执前持久化、`ask_user` 受限标准问答（仅标准 questions + 真实交互宿主 Agent，watch/preview 拒绝）、本地 `knowledge_search` 受限检索（仅 `curated`/`official_docs`，无 `real_api`）、提示词去重；**未销账**：P0-3（`task_create`/`task_update` 仍部分，`activeForm`/`metadata`/`scope`/`owner` 未接线）、工具契约 19 部分/60 缺失、`search_tools` 未接、真实模型、WKWebView 跨进程/持久化/隔离与桌面全链路。详见[第三至第四批当日日志（已归档）](../archive/sessions/session_log_2026-12-20_第三至第四批本地整合AP交接与文档收口.md)。

**第二批本地整合候选复核（2026-12-20，历史快照，`5a530d00`，基线 `2e35dbbd`，经第一批 S `a03db25c`、第二批 Z `8edf499b`；本地隔离未合并/未推送/未安装，正式门禁 `pending`，不能上线）**　AC 候选 `audit-AC-1797714276` 树 `5deaebc960063b21b51ded1941ed01aecf64902b`（父 `e6ec31a4` 合入 AA63 `78c15c15`、`4ae11efb` AB）。AD 本树独立复算：`verify:ipc` **556/556 是生成契约**（77 模块、556 wrappers、0 环、0 drift），**不是 556 个业务调用**；静态业务 IPC **238/556（42.8%）**，剩余 **318**（2 个 `unresolved` 调用点排除），相对第一批 S `a03db25c` 的 234 **+4**（`session_registry_beat`/`session_registry_put`/`session_registry_remove`/`watchdog_beat`，0 移除），相对基线 `2e35dbbd` 的 231 **+7**（另含 `git_stash`/`git_stash_list`/`git_stash_pop`，0 移除）；`tool-contract-report.mjs` 现行契约分级 **92 = 完整 10 + 部分 17 + 缺失 65**（`duplicates=[]`、`declaredNotInCatalog=[]`），默认静态下发 **Agent 27（10 完整 + 17 部分，含 `advisor`）/ Plan 14（5 完整 + 9 部分）/ Ask 0**，`loadable=0`；`verify:arch` **309 文件 0 违规**；正式门禁 pending 拒绝 rc=6。AC 交付记录（注明来源、非 AD 实跑）：`verify:next` 通过；`npm test` **341 个测试文件、4915 项：4913 通过 / 0 失败 / 2 既有跳过**（`dist-src`、A-track 资源；五组专项 4+13+8+9+9=43 无跳过且已包含、不重复累加）；离线无 dist 与旧 dist 两态逐项相同 **105 文件 / 1061 Python + 19 Node = 1080/1080 ALL GREEN**（`test_runtime` 7/7：next 1/1、historical-archive 5/5、legacy-runtime 1/1，**历史子套件不计为 Next 能力**）；Rust 沿用 Z **`cargo test --locked --lib` 1014/0/27 ignored**（AC 未重跑）；Chromium 同源双页面交错/排队/取消/会话变化/缺 Web Locks 拒写保读；Web 390×800 与 1440×900 菜单间距 8px、完整设置居中、键盘恢复（浏览器回归，非真机/真实模型/E2E）；pnpm 冻结锁，两份锁文件 2.4.3 / 2.4.4 差异保留、未验证 `npm ci`。**已实现（范围与边界见 §2/§4）**：U63/V 会话恢复与崩溃保护（`session_registry_put/beat/remove`、`watchdog_beat`、窗口隔离名册、仅凭已提交版本修复损坏快照、UI 主线程心跳）、X/AA63 跟踪任务（四项工具、宿主作用域存储、Web Locks 跨窗口串行化）、W/W2/AB 懒加载拆分、ModelDialog 生命周期与快速菜单定位。**未达项不销账**：P0-3 跟踪任务 `task_create`/`task_update` 仍部分实现；`chat_mirror_*`、`session_registry_awake/list` 仍未从 Next 业务代码调用；真实 WKWebView 跨进程锁与存储可见性待验、旧 macOS 私密窗口跨重启限制不能漏；工具契约 17 部分/65 缺失、`search_tools` 未接（`loadable=0`）；真实桌面端闭环、真实模型、语言仅核心界面等未验收；不得宣称回滚、完整工具面或全部 P0/P1 通过。**审核时 `tool-parity.mjs` 的 13/92（14.1%）完整实现是不同口径**，历史数字保留在下方；证据与命令见[第二批当日日志](../archive/sessions/session_log_2026-12-20_第二批本地整合AC交接与文档收口.md)。

**第一批本地整合候选复核（2026-12-20，历史快照，`a03db25c`，基线 `2e35dbbd`，本地隔离未合并/未推送/未安装）**　候选树 `daab614b…`（`audit-S-1797697120`）。T 组复核：`verify:next` 通过（`tsc` 0 错误、`verify:ipc` 556/556、`verify:arch` **304 文件 0 违规**、`verify-next-build` OK）；静态业务 IPC **234/556（42.1%）**，较基线 231 新增 `git_stash`/`git_stash_list`/`git_stash_pop` 3 条、0 移除、剩余 **322**（原生插件仍 6 包 18 方法 + 1 拖放事件，`unresolved` 2 处）；`tool-contract-report.mjs` 现行契约分级 **92 = 完整 8 + 部分 15 + 缺失 69**（`duplicates=[]`、`declaredNotInCatalog=[]`），实际下发 **Agent 23（关顾问 22）/ Plan 12 / Ask 0**，`loadable=0`；`npm test` **4856 项：4854 通过 / 0 失败 / 2 跳过**（`dist-src`、A-track 资源），隔离浏览器 `ui7-interaction` **9/9**（1440×900、390×844）；离线门禁无 dist 与占位旧 dist 均 **105 文件 / 1061 Python + 19 Node = 1080/1080 ALL GREEN**（`test_runtime` 7/7：next 1/1、historical-archive 5/5、legacy-runtime 1/1，**历史子套件不计为 Next 能力**）；Rust 相对 O `27e2c19d` 未变，沿用 O **1005/0/27**（S/T 未重跑）；正式门禁 `pending`。**未验收/剩余缺口（第一批时点）**：234/556 不等于运行时或真机覆盖；隔离目录/端口真实桌面端闭环未验收；工具契约仍有 15 部分/69 缺失（`read_skill` 仅 `name` 接线并降为部分支持、`browser` 仅部分 action）；`search_tools` 懒加载未接通（`loadableTools=0`）；语言仅核心界面 zh-CN/en-US，其他设置页与部分面板仍为中文并如实标注；`watchdog_*`/`chat_mirror_*`/`session_registry_*` 仅存在绑定/包装、未从 Next 业务代码调用；不得宣称真实模型、桌面端、回滚、完整工具面或全部 P0/P1 通过。**审核时 `tool-parity.mjs` 的 13/92（14.1%）完整实现是不同口径**，历史数字保留在下方；证据与命令见 [第一批当日日志](../archive/sessions/session_log_2026-12-20_第一批本地整合S交接与文档收口.md)。

**历史审核基线（2026-12-19，`2e35dbbd`）**　P5-4 与 **UI-4/UI-6/UI-7** 已合入 `feat/frontend-pure-source`（`4a04d9ae..HEAD` 共 **23 提交 / 7 合并**；`4fe64790..HEAD` 共 **15 提交 / 7 合并**）。静态业务 IPC 调用复算 **231/556（41.5%）**：在 P5-4 的 230 基础上新增 1 条 `office_addin_status`（UI-7A `2dbf8638` 接入，`core/ipc/domains/system.ts`），0 移除、剩余 **325** 条；原生插件维持 6 包 18 方法，另有 1 个拖放事件。**Agent 可调用工具面另计：13/92（14.1%）完整实现**（`browser` 58 action 缺 38，78 个工具未实现），与 IPC 231/556 分列，**不代表全产品覆盖**。**正式包保持回滚 `83258131…dee4f`，暂不打包/重装**；Phase 4 切流包 `42dfeb99…` 因演示桩已回滚。UI-7 仅做有限 Web 预览点测（执行方式菜单与「语气与压缩」弹层），UI-7B（9 文件）与 UI-7C（14 文件）未新增测试、缺交互证据；设置页、顶栏菜单、快捷键改键、Plan 执行按钮与工作台面板未逐个点测，Plan 需真实网关。仍需真机补验：真实付费/本地模型效果、系统文件选择器（含 `.zip` / `.sqlite` 筛选）、系统原生拖放、失焦通知权限、真实 LSP 二进制安装与启动、OAuth 授权、TCC 权限跳转、SSH 真实主机/钥匙串、mitmproxy 抓包与在线扩展市场网络请求。

## 1. Rust 命令与原生插件覆盖

| 里程碑 | 当期手工统计 | 同一脚本复算 | 占 556 项比例 |
| :--- | :--- | :--- | ---: |
| 初始基线 `b46392ec` | 46/556 | 50/556 | 9.0% |
| P0 `0cce7e43` | 78/556 | 80/556 | 14.4% |
| P1 `359afd05` | 142/556 | 143/556 | 25.7% |
| P2-1 至 P2-3 `fc83ffde` | — | 152/556 | 27.3% |
| **P2-4 总装配** | — | **156/556** | **28.1%** |
| **P3-1 / P3-2 收口（P3-3）** | — | **156/556** | **28.1%** |
| **P4-1/2/3/4 总装配** | — | **215/556** | **38.7%** |
| **P5-1/2/3/4 总装配** | — | **230/556** | **41.4%** |
| **UI-4/UI-6/UI-7 合入（`2e35dbbd`，历史审核基线）** | — | **231/556** | **41.5%** |
| **第一批本地整合候选 `a03db25c`**（基线 `2e35dbbd`，历史快照） | — | **234/556** | **42.1%** |
| **第二批 AC 候选 `5a530d00`**（经 S `a03db25c`、Z `8edf499b`，基线 `2e35dbbd`；剩余 318） | — | **238/556** | **42.8%** |
| **第三至第四批 AP 候选 `68607622`**（历史快照；经 AD `7ecc22c6` → AH `5a603f9c` → AO63 `c1a7dee2`，基线 `2e35dbbd`；剩余 318；较 AD/AH/AO63 0 变化） | — | **238/556** | **42.8%** |
| **第五批 AV63 候选 `b412d6ac`**（经 AS63/AU `24534679`、AT `264ec501`，合并基 `91a91dbb`，基线 `2e35dbbd`；剩余 318；相对 AP 0 变化） | — | **238/556** | **42.8%** |

在 `product/app` 下运行 `node scripts/audit-next-ipc.mjs --ref 02de3b69 --json`（历史审核 `2e35dbbd` 实测 231/556；第一批候选 `a03db25c` 实测 **234/556**（历史快照）；第二批 AC 候选 `5a530d00` 实测 **238/556**，较 S 新增 `session_registry_beat`/`session_registry_put`/`session_registry_remove`/`watchdog_beat`、0 移除，较基线累计新增 `git_stash`/`git_stash_list`/`git_stash_pop` 及上述 4 条、0 移除、剩余 **318**，2 个 `unresolved` 调用点排除；第三至第四批 AP 候选 `68607622` 实测仍 **238/556**，相对 AD/AH/AO63 0 新增/0 移除，作为历史快照；第五批 AV63 候选 `b412d6ac` 由 AZ 在 AV63 最终代码独立实跑仍 **238/556**，相对 AP 0 新增/0 移除，剩余 **318**，2 个 `unresolved` 调用点排除）。换用表中其他提交即可复核各基线。脚本读取该版本 Rust 注册表，使用 TypeScript 类型检查器从 `src-next/` 业务调用点反查 SDK 方法声明和端口类型，含别名、可选链及可解析的字面量 invoke。按 Rust 命令名去重，排除 `core/ipc/` 本身、声明、注释和仅引用未调用的方法。两处动态转发无法静态确定命令（`app/bootstrap.ts`、`features/context/defaultWave3Deps.ts`），列入 `unresolved`，不猜测目标。完整的调用位置、增减集和其余命令可查 JSON；**静态调用点不等于运行时或真机覆盖；`verify:ipc` 556/556 只证明注册与生成契约一致，不是 556 个业务调用**。

- **新增 1 条**：`office_addin_status`（UI-7A `2dbf8638` 接入，`core/ipc/domains/system.ts:77`，归 `platformB1` 分组）。

- P1 复算补计了 `modelDiscovery.ts` 条件分支里的 `local_models_discover`。从 P1 到 P2-4 **净增 13 项，无移除**。SDK 的 `verify:ipc` 556/556 只证明注册与生成契约一致。静态调用可能在条件分支或适配器内，例如 `session_memory_*`，不能推断有独立界面入口或已在真机执行。
- 记忆与规则新增 `auto_memory_dir`、`personal_memory_dir`、`global_memory_read`、`global_memory_save`、`session_memory_read`、`session_memory_write`、`session_memory_delete`、`user_rules_read`、`user_rules_save`。
- 文件及会话新增 `path_kinds`、`grant_read_path`、`write_text_file_if_unchanged`、`conversation_transcript_content_slice`。

### Tauri 插件单独计数

P1 的 dialog、opener 共 2 个插件、2 种方法。当前 **6 个插件、18 种方法**，增量为 **4 个插件、16 种方法**。另有核心 Webview 事件 `onDragDropEvent` 1 项。三者均不叠加到业务命令中（历史基线 231、第一批候选 234、AC 候选 238、AP 候选 238 与第五批 AV63 候选 238 均按此单列）。

| 新增插件 | 静态调用的方法 | 原生权限 |
| :--- | :--- | :--- |
| notification | isPermissionGranted、requestPermission、sendNotification | `notification:default` |
| store | load、get、set、has、delete、keys、clear、save、close | `store:default` |
| updater | check、downloadAndInstall、close | `updater:default` |
| process | relaunch | `process:allow-restart` |

已对照 `src-tauri/src/lib.rs` 插件注册（updater 仅桌面）、`capabilities/default.json` 主窗口与多窗口授权及 `tauri.conf.json`。当前无更新端点。适配器支持的存储操作、下载和重启均按调用点统计，尚未实机验证系统授权、落盘或更新。

### P1-5 桌面端真实工具分发器（`desktopToolDispatch.ts` + `desktopToolExtraHandlers.ts`）已接通工具

> **口径说明**：以下列出的是分发器内部已覆盖的 IPC/处理项，**不等于模型侧 92 工具目录的可用数**。按 `tools_01431.json` 92 个工具逐个以合法参数调用分发器的审核实测（`tool-parity.mjs`，内存桩）：**完整实现 13/92（14.1%）**（`bash` `edit_file` `find_files` `list_dir` `machine` `multi_edit` `pwsh` `read_file` `run_subagent` `search` `web_fetch` `web_search` `write_file`）；`browser` 部分实现（58 action 缺 38）；**78 个未实现**（含名称错位 `terminal`、`mcp_server`/`mcp:*`、`fs` 等，调用返回 `UNIMPLEMENTED_TOOL`）。因此 231/556 的 IPC 静态调用比例不能当作产品/Agent 能力完成度。

- 文件读写与编辑：`read_text_file`、`write_text_file_if_unchanged_hashed`、`edit_text_file`、`replace_in_project`、`replace_in_file`
- 目录与检索：`read_dir`、`list_project_files`、`find_files_scan`、`search_in_project`
- 命令与终端任务：`task_run_capture`、`tasks_list`、`task_cancel_capture`、`task_cancel_stale_captures`、`term_history_page`、`term_list_commands`、`term_output_spool`、`term_running_ids`
- 联网检索与抓取：`web_search`、`web_fetch`
- 浏览器全套控制：`browser_attach`、`browser_check`、`browser_click`、`browser_close`、`browser_console`、`browser_cookies`、`browser_downloads`、`browser_emulate`、`browser_eval`、`browser_extract_ui`、`browser_navigate`、`browser_network`、`browser_pane_tabs`、`browser_peek`、`browser_press`、`browser_resolve_ref`、`browser_route`、`browser_screenshot`、`browser_scroll`、`browser_storage`、`browser_tab`、`browser_type`、`browser_user_tabs`、`browser_wait`
- MCP 工具调用：`mcp_call`、`mcp_call_full`、`mcp_get_prompt`、`mcp_read_resource`
- 压缩包与表格读取：`extract_archive`、`read_archive_entry`、`read_table_file`
- 本机只读探测：`machine_probe_command`
- 未实现工具：诚实返回 `status: "failed"`（`UNIMPLEMENTED_TOOL`，`attempted: false`），**零模拟执行**

### 分命名空间去重计数明细（总计 **231 / 556**，较 `02de3b69` 净增 **+16**；其中 P5-4 +15、UI-7A +1 `office_addin_status`）

- `mcp` = **33**（P4-2 +9：`mcp_cancel`、`mcp_connect`、`mcp_elicit_respond`、`mcp_environment_manifest`、`mcp_pending_auth`、`mcp_pending_elicitation`、`mcp_take_changes`、`mcp_tool_pin_approve`、`mcp_tool_pin_review`）
- `git` = **31**（P4-1 +13：`git_archaeology`、`git_blame`、`git_clone`、`git_commit_paths`、`git_conflicts`、`git_file_at`、`git_file_log`、`git_kept_worktrees`、`git_merge_versions`、`git_resolve_conflict`、`git_show`、`git_stage_paths`、`git_toplevel`）
- `files` = **26**（P4-3 +5：`create_project_dir`、`local_port_in_use`、`read_document`、`read_file_bytes`、`read_log_tail`）
- `browser` (23) + `browserParity` (1) + `embeddedBrowser` (1) = **25**
- `conversationStore` = **19**（P4-3 +8：`conversation_checklist_confirm`、`conversation_checklist_read`、`conversation_checklist_write`、`conversation_deleted_sessions`、`conversation_rendered_load`、`conversation_rendered_put`、`conversation_transcript_append_batch`、`conversation_transcript_load`）
- `terminal` = **15**（含 `term_cwd`、`term_history_page`、`term_output_spool`、`term_revive_take`）
- `lsp` = **12**（P4-1 +10，已 **12/12 全量覆盖**：`lsp_check_available`、`lsp_detect_python`、`lsp_go_env_symbols`、`lsp_lang_env_symbols`、`lsp_list`、`lsp_node_env_symbols`、`lsp_python_env_symbols`、`lsp_send`、`lsp_start`、`lsp_stop`）
- `extensions` = **7**（P4-2 +7：`ext_available_builtin`、`ext_install_builtin`、`ext_install_from_path`、`ext_list_installed`、`ext_read_asset`、`ext_set_enabled`、`ext_uninstall`）
- `ssh` = **7**（P5-2 +7，已 **7/7 全量覆盖**：`ssh_config_read`、`ssh_key_files`、`ssh_open`、`ssh_probe`、`ssh_secret_delete`、`ssh_secret_set`、`ssh_secret_type`）
- `proxy` = **6**（P5-2 +4：`proxy_available`、`proxy_ca_path`、`proxy_start`、`proxy_stop`；连同既有的 `proxy_set_system_proxy`、`proxy_status`）
- `reaModule` = **6**
- `debug` = **4**、`openlumindCompat` = **4**（P4-3 +4：`check_command_status`、`check_errors`、`check_permissions`、`create_directory`）、`streamDraft` = **4**、`tasks` = **4**
- `marketplace` = **3**（P5-3 +3，已 **3/3 全量覆盖**：`marketplace_install`、`marketplace_list`、`marketplace_search`）、`secretVault` = **3**
- `ai` = **2**、`archive` = **2**、`localCrypto` = **2**（P4-3 +2：`local_crypto_init_error`、`local_crypto_key_lost`）、`platformB1` = **3**（含 UI-7A `office_addin_status`、`ui_language_read`、`ui_language_save`）、`watcher` = **2**
- `agentRuntime` = **1**（P4-3 +1：`agent_artifact_probe`）、`db` = **1**（P5-1 +1：`db_query`）、`localDiscovery` (1)、`machine` (1)、`permissions` (1)、`root` (1)、`sandbox` (1)、`sessionRegistry` (1)、`shellEnv` (1)、`tabular` (1)、`windowMaterial` (1)
- **第二批 AC 候选（`5a530d00`）相对基线的增量**：总计 **238/556**（剩余 318；较基线 +7、0 移除；较第一批 S 234 +4）。新增命令归属：`git_stash`/`git_stash_list`/`git_stash_pop`（`git` 31→34）、`session_registry_beat`/`session_registry_put`/`session_registry_remove`（`sessionRegistry` 1→4，连同既有 `session_summary_write`）、`watchdog_beat`（`watchdog` 0→1）；其余分组计数与 231 基线一致。2 个 `unresolved` 动态转发点（`app/bootstrap.ts:472:13`、`features/context/defaultWave3Deps.ts:156:7`）不计入。

## 2. 10 大模块真实接线状态

| # | 模块 | 当前状态 | 关键事实与边界 |
| :--- | :--- | :--- | :--- |
| 1 | 网关鉴权、`/api/me` 与模型同步 | **P0-1 / P1-5 已接线** | `createRuntimeGatewayClient()` 读取运行时 token；`modelStore` 直连 0600 凭据库（`secret_vault_list/set/delete`）；顶栏菜单「刷新模型列表」联动 `refreshAccountAndModels` |
| 2 | 工作区与全域联动 | **P0-2 / P1-5 已接线** | `workspaceStore.rootPath` 变更时同步驱动 `gitStore.setRoot` + 刷新状态/分支/提交/Worktree、`terminalStore.setDefaultCwd`、`searchStore.setWorkspaceRoot`、`mcpStore.setWorkspaceRoot`、`skillsStore.setWorkspaceRoot`、`chatOrchestrator.setWorkspaceRoot` 与 `WorkflowPanel` YAML 重载 |
| 3 | Monaco 编辑器与冲突/跳转 | **P1-3 / P1-5 已接线** | CAS 冲突检测、`revealLocation(path, line, col)` 联动搜索结果与 `Cmd+P` 快搜、LSP/DAP 客户端就绪；`⌘S` 保存与 `⌘W` 关闭标签已接入全局快捷键 |
| 4 | 全局搜索/替换与 `Cmd+P` 快搜 | **P1-2 / P1-5 已接线** | `WorkbenchCanvas` 左侧栏升级为 `文件` \| `搜索` \| `Git`；挂载 `<SearchPanel />` 与根部 `<QuickOpenDialog />`；`⌘⇧F` / `⌘P` 直达并跳转打开 |
| 5 | 对话增强、断流恢复与 `wave3Host` | **P1-1 / P1-5 已接线** | `ChatOrchestrator` 接入真实 `createDefaultSessionsPersist()`、`createDefaultWave3HostDeps()`、`onTitleSuggested` 自动命名、启动 `checkPendingDrafts()` 展示恢复/丢弃提示条；`ChatStreamView`/`ChatComposer` 接入附件/图片上传/粘贴/拖拽、编辑重发、重新生成与 `<ApprovalDialog />` |
| 6 | Git 全流程与 Worktree | **P1-3 / P1-5 已接线** | `GitStore`/`GitPanel` 接入分支切换/新建、拉取/推送、历史提交、丢弃改动（`file_head`/`trash_path`）与 Worktree 增删/过期检测 |
| 7 | 集成终端（xterm） | **P1-3 / P1-5 已接线** | `TerminalStore` 绑定 `defaultCwd` 跟随工作区、`term_revive_take` 复活 UX；`⌘J` 快捷键与菜单切换底部终端抽屉 |
| 8 | 内嵌浏览器与扩展工具 | **P1-2 / P1-5 已接线** | `EmbeddedBrowserPanel` 边界桥接 + `desktopToolExtraHandlers` 覆盖 23 条 `browser_*` 控制动作；弹窗/快搜/设置页均纳入 `overlayObscured` 防遮挡 |
| 9 | MCP / Skills / REA 与设置页全真视图 | **P1-4 / P1-5 已接线** | 设置页左栏全部为真实视图（**零 `PlaceholderTab`**）：外观、通用（语言/缩放/代理）、模型与网关、安全与门禁（透传真实工作区根目录 + 只读 `secret_vault_list`）、MCP 与技能（真实 `McpSettingsView` / `SkillsSettingsView`）、快捷键、关于；`REA` 默认关闭零轮询（ADR-006） |
| 10 | 声明式 Workflow / 顶栏菜单 / 快捷键 | **P1-2 / P1-4 / P1-5 已接线** | `WorkflowPanel` 接入 `createDefaultWorkflowFilePort()`（扫描 `.openlumind/workflows/*.yaml` 与 `workflows/*.yaml`）及 `createDesktopWorkflowExecutor`（透传 `desktopToolDispatch`）；`WindowFrame` 下拉菜单与 `installGlobalShortcuts` 全动作响应 |

> **第五批本地整合 AV63 候选 `b412d6ac` 的增量接线（2026-12-20，含 AS63/AU、AT；当前已交付边界）**：AS63/AU `24534679` 对齐 `read_skill` 契约、权限与工具回放；AT `264ec501` 接通跟踪任务 `activeForm`/`owner`/`metadata`；AV63 `b412d6ac` 合入两条支线并保留技能与模式边界。AZ 本树独立实跑（与 AV63 工单外部回报分列、不累计）：两态离线（干净无 dist / 本组临时占位 dist 后移除）均 105 文件 / 1061 Python + 19 Node = 1080/1080 ALL GREEN；定向回归 10 文件 167/167；`test_runtime.py` 7/7（`next 1/1`、`historical-archive 5/5`、`legacy-runtime 1/1`，历史/旧运行时子套件不计 Next）；`test_protocol_real.py` 真实上游跳过；正式门禁 `pending` rc=6；静态业务 IPC 238/556（剩余 318，2 unresolved 排除，相对 AP 0 变化）；工具契约 92 = 15 完整 / 17 部分 / 60 缺失（无宿主 Agent 30 / 有宿主 31、Plan 17、Ask 0，`loadable=0`），`read_skill`/`task_update` 升为完整，`task_create` 仅缺 `scope`（**P0-3 未销账**）。AV63 外部回报（任务输入，与 AZ 实跑分列）：工单全量 5050 中 5048 通过 / 0 失败 / 2 跳过（缺 `dist-src`、A-track 资源）、并集 219/219、负责人独立最终导出十一文件含 task 206/206（与并集重叠不得加总）；此前离线临时路径含 `.venv` 1078/1080，换路径后 1080/1080。**边界**：真实模型、WKWebView 跨进程/持久化/隔离与真机/桌面全链路未验收；详见[第五批当日日志](../archive/sessions/session_log_2026-12-20_第五批本地整合AV63交接与文档收口.md)。

> **第三至第四批 AP 候选 `68607622` 的增量接线（2026-12-20，历史快照，含第三/第四批；非产品实现变更之外的文档/测试说明）**：任务依赖闭环（`agentTaskDependencies` 同会话锁校验/保存与旧版覆盖/同键锁释放）、`load_guide` 同轮明确受理（未受理调用请求副本参数置空，Python/Rust 跳过空参数）、Plan 同批收紧（AK63）与回执前持久化（AN63，Rust `conversation_store.rs` + `sessionHistory.ts`）、`ask_user` 受限标准问答（AL/AO63，仅标准 questions + 真实交互宿主 Agent）、本地 `knowledge_search`（AM/AP 叠加，仅本地 `/api/knowledge/search` 的 `curated`/`official_docs`，无 `real_api`，受限 schema，拒绝模型指定地址/身份/头）与提示词去重（AJ）。静态业务 IPC 相对 AD/AH/AO63 **0 新增/0 移除**（仍 238/556）；工具契约复算 13 完整/19 部分/60 缺失，三协议静态下发 Agent 30（无宿主）/31（有宿主）、Plan 17、Ask 0，`loadable=0`。**边界**：`ask_user`/`knowledge_search` 仍为部分支持，`task_create`/`task_update` 仍部分，P0-3 不销账；真实模型、WKWebView 跨进程/持久化/隔离/桌面全链路未验收；详见[第三至第四批当日日志（已归档）](../archive/sessions/session_log_2026-12-20_第三至第四批本地整合AP交接与文档收口.md)。
> **第二批 AC 候选 `5a530d00` 的增量接线（2026-12-20，历史快照，包含于下表之外的新增项）**：App 层新增 Tauri 会话名册心跳/切换/释放（`app/sessionPresence.ts` → `session_registry_put/beat/remove`）与 UI 主线程心跳（`app/watchdogHeartbeat.ts` → `watchdog_beat`，仅 Tauri，2s 周期，不调用 `watchdog_footprint`/`watchdog_webcontent_terminated`）；桌面分发器新增 `task_create`/`task_get`/`task_list`/`task_update`（`agentTaskStore`/`taskToolHandlers`，宿主作用域键 + Web Locks 跨窗口串行化）；W/W2 拆分懒加载面板与设置页签、修 ModelDialog 生命周期；AB 修快速模型菜单定位与锚点跟随。**边界**：这些均为静态调用/单测/隔离浏览器与组件回归，不等于运行时或真机覆盖；详见 §4 与[第二批当日日志](../archive/sessions/session_log_2026-12-20_第二批本地整合AC交接与文档收口.md)。

## 3. P2 接线与验证边界

| 阶段 | 入口与行为 |
| :--- | :--- |
| P2-1 · `2e3c9a82` | 系统通知、窗口拖放、plugin-store 偏好与更新状态机。Web 无原生桥接时按能力禁用。 |
| P2-2 · `d1aeeb8f` | 记忆与规则管理、子代理运行器和全文检索跳转目标。 |
| P2-3 · `fc83ffde` | 窄栏搜索排版、文件树和会话右键菜单、Bash 3.2 空参数数组兼容。 |
| P2-4 · 入口装配 | 启动和销毁统一管理原生控制器、偏好与运行器。设置、工作区、工具分发、会话持久化和消息渲染接到同一应用实例。 |

- **桌面**。窗口失焦、通知开关开启且获准时，审批等待和耗时至少 10 秒的非取消回复触发通知。通用页将窗口、显示和通知偏好串行同步到 `openlumind-prefs.json`，沿用本地兼容键，排除代理地址。恢复期间已改过的字段以新输入为准。目录交给工作区，源码切到 IDE 打开，图片和附件交给对话。帮助菜单可重复发起更新检查并打开关于页，区分未配置、检查中、最新、可用和错误。
- **记忆与规则**。设置 → AI → 记忆与规则，由 App 注入视图。切换项目重置快照并丢弃迟到的读写结果，包括 A → B → A。项目文件按预期内容条件写入，冲突时保留原件。规则、习惯和全局索引按保存上限 64 KiB 限长读取。仅缺失时独占创建，同名竞争后重新读回。遇到非普通文件、无效 UTF-8、超限或权限错误时报告失败并撤下对应条目，刷新可重试。全局索引的大小写别名不进入普通扫描和新建。普通记忆和项目规则使用 `write_text_file_if_unchanged`，新建传 `expectedContent: null`，即使现有文件未列出也会由 Rust 原子拒绝覆盖。
- **子代理**。`run_subagent` 和 `subagent` 进入网关流式调用、只读工具白名单和审批队列。深度上限 2，每次最多 8 轮，并发上限 3。嵌套调用复用父槽位。取消、切换项目或销毁时终止子任务和待批请求。已提交给原生端的读请求可能继续执行，迟到结果作废。当前支持同步等待，未覆盖后台续跑。
- **会话定位**。侧栏命中切换会话，按 128 条一页载入历史，对截断正文按字节补取，用消息序号核对片段后滚动并短暂高亮，失败给出提示并清理目标。旧搜索取消后释放等待者。仍需评估超长会话整段重放的内存成本和多窗口并发写入冲突。

本地 Kettu Web 预览检查了设置入口、偏好刷新读回、未配置更新端点提示和 Web 能力边界。隔离交互用例检查了右键菜单、重复片段精确定位、高亮消退及失效目标提示。子代理、审批、跨页读取、工作区隔离和偏好竞态有端口回归测试，未连接真实账户或用户数据。

### 本地复核（2026-12-19，P2-4 阶段历史记录）

使用 `OPENLUMIND_FRONTEND_TRACK=next` 与隔离的测试主目录、临时目录。下表的前端命令在 `product/app` 运行。

| 入口 | 实测 |
| :--- | :--- |
| `npm run verify:next` | 类型检查通过，IPC 556/556，架构 218 文件、0 违规，构建分块通过 |
| `node --test test/memory-subagent.test.mjs` | 22/22，通过默认 IPC 适配器核验普通记忆与项目规则新建命令和参数 |
| 14 个前端定向测试文件 | 150/150 |
| `npm test` | 4436 通过、0 失败、3 跳过。跳过项需要 dist-src、ESLint 或实包 CLI |
| `src-tauri` 内 `cargo test --locked --lib editable_docs` | 5/5，包含临时磁盘上的读错后同名新建冲突和字节比对 |
| `src-tauri` 内 `cargo test --locked --lib` | 993 通过、0 失败、27 忽略 |
| `automation-framework` 内 `cargo test --locked --lib` | 95 通过、0 失败、13 忽略 |
| 仓库根 `bash product/recon/run_offline.sh` | 105 文件，Python 1061/1061，Node 19/19（整合分支实测；旧 `product/app/dist` 静态忽略，有无残留两态逐项一致，下限 105/1080） |

控制终端内重现了基线已有的 Python 探测与 zsh 进程组两项超时，现场看到后台 zsh 处于停止状态。无控制终端下使用项目虚拟环境和 `RUST_TEST_THREADS=4`，两项单跑与完整库测试均通过，未改测试超时或过滤全量用例。

修复前 Rust 与前端新增用例各失败 2 项。在隔离副本中恢复截断创建、读错转空和无条件写入，相关保护用例均失败。Kettu 内嵌浏览器检查 Web 能力提示，并在内存端口挂载实际组件。带旧草稿刷新失败后编辑器撤下、写入 0 次，刷新读回原文后保存按钮禁用，重新编辑并保存后写入 1 次。后续原生验收结果见下文。

### P2-4 后续原生开发验收与 P2 联合验收收尾

从 `0d452ea1` 接续，使用 `OPENLUMIND_FRONTEND_TRACK=next`、Vite 与 Cargo debug。Kettu 未枚举裸进程，获准在私有开发副本的真实 WebView 操作控件。开发副本限定 Vite 来源并隔离标识、用户目录、WebKit 数据、端口及进程锁。默认 8787 已占用，未连接。以下仅覆盖开发配置，正式启动策略未改。

- 受管网关通过父子归属与挑战验证，匿名模型请求返回 401。原生 WebKit 要求默认 fetch 绑定 Window，已修复客户端及失败刷新误报。模型列表与扫描均为空，发送时给出配置提示。
- 基线三条专用保存均会覆盖打开后发生的外部修改。新版传入原文，Rust 在同一进程串行核对后替换，空串也参与比较。规则、习惯、全局索引均保留冲突原文及草稿，刷新合并后可保存。读权限失败撤下编辑器，恢复权限和重启读回通过。旧 IPC 省略原文仍沿用覆盖语义。外部程序不参与进程内锁，最终比较与替换之间仍存在竞争窗口。
- 缩放 110% 跨重启读回。隔离工作区经最近目录恢复，Monaco 打开、修改与保存通过，再次保存拦住外部冲突。无模型时用户输入仍写入 SQLite，首条写入后更新近期列表，跨会话检索、定位和高亮消退通过。
- **P2 联合验收（`feat/p2-joint-2f99d411`：`0ed0ec0d` 合并 `f19182c8` 工作台三栏 + `1de714d0` 原生修复，已合入 `feat/frontend-pure-source`）**：隔离原生窗口（网关动态端口 `48965`）复测通过——`/health`、`/api/models`、`/api/custom-models`、`/api/me`、`/api/custom-models/discover-local` 全 200，`IDE 编辑模式` / `Agent 智能模式` 切换保留草稿，`rules.md` / `habits.md` / `MEMORY.md` 外部改写拦截、保留原文与草稿、刷新合并后重存全部通过（`joint-*-external-merged`）。前次测试抓到顶栏 `AgentBar`（及设置占位文案）硬编码 `"8787"` 导致非 8787 网关误显示 `"8787 已连接"`，本轮已改为读取真实运行时 `baseUrl` 端口/主机名（无地址时显示 `"本地网关"`）并补单测覆盖。前次 `0ed0ec0d` 联合验证：定向 80/80、`gen-ipc-contracts --check` 通过、`verify:next` 通过、`build:next` 通过、`prompt_v3_oracle` 构建通过、`editable_docs` 6/6、`src-tauri` 994/0/27、`automation-framework` 95/0/13、`npm test` 4441/0/3。本轮修复 `"8787"` 文案后复核 `verify:next`（`tsc`、`verify:ipc` 556/556、`verify:arch` 221 文件 0 违规、`verify-next-build`）与 7 份定向单测 93/93 全绿；Kettu 预览零控制台错误并实测双模式切换。**暂不打包，正式包保持回滚 `83258131…dee4f`。**
- **待真实模型环境补验（绝不虚报通过）**：因本机无可用本地模型，真实模型回复、审批取消、断流恢复、附件、编辑重发仍待有模型环境补充验收。

### P3-1 / P3-2 合入与验证（P3-3，2026-12-19）

- **P3-1（回环 SSE 端到端闭环与根因修复，`f63482b1` → `2b82e6be`）**：新增 `product/app/test/p3-loopback-e2e.test.mjs`（**7/7** 零外发回环全链路实测：流式 thinking/鉴权头与 401 诚实拒绝、门禁与审批拒绝不落盘并回传 `attempted=false`、审批后真实写读改与 `task_run_capture` 证据清除收尾门、子代理回环 SSE 与深度/并发/取消隔离、真实 TCP 断流触发 `/v1/stream/resume` 精确 UTF-8 字节续传与 `stream_draft` 跨重启恢复/丢弃、多模态图片附件与编辑重发/重新生成/首轮自动标题、Ask 模式只读隔离）。实测抓出并根因修复 **2 个真生产 Bug**：
  1. `features/agent/evidenceLedger.ts` 漏同步工具别名（补齐 `run_command`/`shell`/`exec_command`/`task_run_capture`、`write_to_file`/`write_text_file`/`edit_text_file`/`replace_file_content`/`replace_in_file`/`replace_in_project`、`read_text_file`/`read_dir`/`list_project_files`/`find_files`/`find_files_scan`/`search_in_project` 及 `mutationTargets` 的 `file_path`/`filePath`/`target_file`）；
  2. `core/gateway/sse.ts` 与 `core/gateway/streamResume.ts` 在半帧断流与多字节 UTF-8 中文跨 chunk 场景下按 chunk 递增 `byteOffset` 并过早解码导致丢字节/边界偏移，已改为按字节切片行缓冲并在完整 SSE 帧边界推进续传偏移。
- **P3-2（DAP 调试面板与运行当前文件，`7dab99d4` → `948be3f7`）**：新增 `features/debug/DebugPanel.tsx`、`debugStore.ts`、`index.ts` 与 `app/runFile.ts`（按扩展名映射并严格 POSIX 单引号转义送入终端），在 `WindowFrame.tsx` / `App.tsx` / `WorkbenchCanvas.tsx` / `bootstrap.ts` / `ide.css` 激活顶栏「调试面板」与「运行当前文件」按钮；新增 `product/app/test/debug-runfile.test.mjs`（**10/10**）。**数据库工具（`wb-db`）与语音输入仍诚实禁用。**
- **P3-3 复算与门禁**：`node scripts/audit-next-ipc.mjs --json` 复算去重 IPC 仍为 **156/556**（`diff: {}`，剩余 400；`dap_list`/`dap_start`/`dap_send`/`dap_stop` 已在 `debug` 分组统计，`runFile.ts` 复用既有终端能力）；`npm run verify:next` 通过（`typecheck:next` 0 错误、`verify:ipc` 556/556、`verify:arch` 225 文件 0 违规、`verify-next-build` OK）；`npm test` **300 文件 / 4461 项：4459 通过、0 失败、2 跳过**（跳过项需 `dist-src` 与实包 A 轨资源路径）。**正式包保持回滚 `83258131…dee4f`，暂不打包**，待用户确认后打隔离 `OpenLumind Next.app` 真机试驾。

### P4-1 / P4-2 / P4-3 合入与总装配（P4-4，2026-12-19）

- **P4-1（`298f6fc4`，cherry-pick 至 `1d99ac9b`）**：Monaco 真实 LSP JSON-RPC 桥接（`lspSession.ts` / `monacoLspBridge.ts` / `lspClient.ts`，**12/12** 全量覆盖）与 Git 进阶工作流（`GitAdvancedSections.tsx` / `gitParsers.ts` / `gitStore.ts`，**+13 条**含 `git_clone` / 冲突三方合并 / `blame` / `archaeology` / `file_log` / `file_at` / `kept_worktrees`）。
- **P4-2（`bee8a285`，cherry-pick 至 `a47a805d`）**：MCP 完整运行时生命周期（`mcpLifecycle.ts` / `McpLifecyclePanels.tsx` / `mcpConfig.ts` / `mcpStore.ts`，**+9 条**含 `connect`/`cancel`/OAuth `pending_auth`（后端仅返回布尔态，由 `mcp-remote` 直接拉起系统浏览器）/Elicitation 卡片/工具钉扎审查审批/环境清单）与扩展插件市场（`extensionsStore.ts` / `ExtensionsMarketView.tsx`，**`ext_*` 7/7**）。
- **P4-3（`d3ab2060`，cherry-pick 至 `fd140fe7`）**：会话任务清单/防删复活墓碑/渲染缓存/批量追加（`sessionsStore.ts`，**+8 条**）、系统与运行诊断中心（`diagnosticsStore.ts` / `DiagnosticsView.tsx`，**+8 条**含 `local_crypto_*`、`local_port_in_use`、`read_log_tail`、真实 TCC 与如实标注 `local: true` 的 compat 占位）、产物/文档工具（`desktopToolDispatch.ts` / `desktopToolExtraHandlers.ts`，**+5 条**活跃可达：`agent_artifact_probe`、`read_document`、`read_file_bytes`、`read_log_tail`、`create_directory`/`create_project_dir`）。
- **P4-4 全量总装配**：
  1. `core/ipc/transport.ts` 新增原生 `openFileDialog`（支持 `filters`）；`ExtensionsMarketView` 明确按钮与说明为含 `extension.json` 的 **`.zip` 归档包**安装（`onPickZip`）；`bootstrap.ts` 托管 `extensionsStore`（纳入 `DisposableStore`）；`ExtensionsTab.tsx` 新增「扩展插件」子页签并由 `App.tsx` 注入 `extensionsSlot`。
  2. `bootstrap.ts` 托管 `diagnosticsStore`（纳入 `DisposableStore`）；`defaultSettingsTabs.ts` 的 `高级` 分组新增「系统诊断」（`id: "diagnostics"`，`order: 58`），由 `App.tsx` 通过 `customTabRenderers` 注入 `<DiagnosticsView store={kernel.diagnosticsStore} />`。
  3. `App.tsx` 向 `<LazyEditorPanel />` 透传 `workspace` 与 `enableLspBridge={kernel.isTauriRuntime && Boolean(workspaceSnapshot.rootPath)}`。
  4. `App.tsx` 向 `<GitPanel />` 透传 `onCloned`，克隆成功后自动切换工作区并展开文件树。
  5. `runtimeWiring.ts` 补齐 `createRuntimeExtensionsIpcPort` / `createRuntimeDiagnosticsIpcPort` 非 Tauri 降级端口；`McpSettingsView` 已挂载全部新生命周期面板；`sessionsStore` 已启用 `deletedSessions` 墓碑过滤。
- **P4-4 复算与门禁**：`node scripts/audit-next-ipc.mjs --ref 901acaec --json` 复算去重 IPC 从 **156/556 (28.1%)** → **215/556 (38.7%)**（**+59**，0 移除，剩余 **341**）；`npm run verify:next` 通过（`typecheck:next` 0 错误、`verify:ipc` 556/556、`verify:arch` 238 文件 0 违规、`verify-next-build` OK）；P4 定向测试 **23/23**（8 suites）；`npm test` **303 文件 / 4484 项：4482 通过、0 失败、2 跳过**（45.36s）。**正式包保持回滚 `83258131…dee4f`，暂不打包**。

### P5-4、UI-4/UI-6 与 UI-7 合入（`4a04d9ae..2e35dbbd`，2026-12-19）

- **提交窗口核数（git 实测）**：`4a04d9ae..HEAD` 共 **23 提交 / 7 合并**；其中 `4fe64790..HEAD` 共 **15 提交 / 7 合并**（UI-7A/B/C/D/E/F 六分支提交与 6 个 merge + 总合并 `2e35dbbd` + 合并后修复 `d03ff244`、`1bcb1e16`），`4a04d9ae..4fe64790` 8 提交为 UI-4A/B/C 3 提交 + UI-6 终端/Desktop 视觉修正 5 提交。
- **UI-7 合并内容**：`2dbf8638` UI-7A 设置页（16 项设置页与搜索/弹窗/保存链路，新增 `office_addin_status` 调用）；`8b804adb` UI-7B 顶栏模式、菜单与会话侧栏（9 文件）；`aa56d1be` UI-7C 双模式对话正文、输入区、能力与模型弹层及阅读设置（14 文件）；`07c01108` UI-7D 工作台与工具面板；`b46c6941` UI-7E 快捷键页与真实改键；`246d8668` UI-7F Plan 只读方案与显式确认执行；以及 `d03ff244`（接入 UI-7B 新增菜单动作并保持快捷键页无空行）、`1bcb1e16`（改键录入时 Esc 只取消录入不关闭设置页）。
- **UI-7 测试与点测边界**：审核直跑 UI-7 相关 4 个测试文件（`settings-page.test.mjs`、`shortcuts-tab.test.mjs`、`ui7d-workbench.test.mjs`、`plan-mode-next.test.mjs`）**39/39 通过**，以源码文本断言为主；**UI-7B（9 文件）与 UI-7C（14 文件）没有新增任何测试文件**。审核在 Web 预览只点测了输入框执行方式菜单（Ask/Agent/Plan 鼠标、方向键、回车、Esc、390 窄屏、0 报错）与「语气与压缩」弹层；涉及 79 个文件的设置页、顶栏菜单、快捷键改键、Plan 执行按钮与工作台面板**未逐个点测**，Plan「只读方案 → 显式确认执行」需真实网关未实测。**不能把 UI-7 记为真机或全量交互验收通过。**
- **2e35dbbd 基线实测与引用（审核 2026-12-19 + 本组复核）**：`npm test` **4567 项 / 0 失败**（审核在主仓有 `dist-src`：4566 通过 / 1 跳过；本组在无 `dist-src` 的干净 worktree 实测：4565 通过 / 2 跳过，额外跳过项为需 `dist-src` 的 Vite 源码构建散文守卫）；`npm run verify:next`：`tsc` 0 错误、`verify:ipc` 556/556、`verify:arch` **275 文件 0 违规**、`verify-next-build` OK（本组实测）；`cargo test --locked --lib` **994 通过 / 0 失败 / 27 忽略**（审核引用，本组未重跑）；`audit-next-ipc.mjs --json` **231/556（41.5%）**（本组实测，新增 `office_addin_status`）；工具目录逐个探针 **13/92（14.1%）** 完整实现、`browser` 部分 20/58（缺 38）、78 未实现（本组实测，内存桩）。
- **离线门禁三组数字（必须区分实测/模拟与环境）**：
  - 物理残留旧 `product/app/dist` 环境：**rc=1，135 文件，Python 1074/1083 + Node 19 = 1093/1102，25 个唯一失败文件**（审核/隔离副本实测，`/tmp/ol-c-1797687511/baseline/run-with-old-dist.log`）；
  - 无 `product/app/dist` 的真实干净树（`2e35dbbd`）：**rc=0，104 文件，Python 1051/1051 + Node 19 = 1070/1070**，`test_runtime.py` **5/5**（本组在隔离 worktree 实测；审核 `/tmp/ol-c-1797687511/baseline/run-no-dist.log` 同口径）；
  - 脚本模拟走无 dist 分支（物理上仍保留旧 dist）：**104 文件，Python 1053/1053 + Node 19 = 1072/1072**；差异 2 来自 `test_runtime.py` 因 `app/dist` 仍存在而跑 **7/7**（多跑 `rollback.mjs`、`rounds.mjs` 两组）。**模拟值不可写成真实无 dist 实测。**
- **整合分支实测（`audit-O-*`，基线 `2e35dbbd` 合入 F/B/L2/C3；共享状态与 MANIFEST 由总整合另行刷新）**：旧 `product/app/dist` 已被 `run_offline.sh` 静态忽略，无 dist 与残留旧 dist 两种隔离副本逐项一致：**rc=0，105 文件，Python 1061/1061 + Node 19 = 1080/1080，下限 105/1080 ALL GREEN**；`test_runtime.py` 固定 7/7 并分组标示：`next 1/1`（`rollback.mjs`，Next 账本/工具循环契约）、`historical-archive 5/5`（仍执行归档脚本的历史回归，强制阻断但不计为 Next 通过）、`legacy-runtime 1/1`（`rounds.mjs`，旧 `release/frontend/agent` 运行时）。上方三组数字为 F 组 `2e35dbbd` 单组基线记录，保留作历史基线，不代表整合后现状。
- **旧轨归档实数**：`design/archive/legacy-frontend-patch/patches/` 实有 **23 个** `patch_*.py`、`scripts/` 实有 **14 个** `ol_*.js`；原 `prepare_dist.sh` 第 24 个补丁 `product/release/managed_bootstrap/patch_managed_models.py` 属 managed_bootstrap，未归档。旧补丁链与 `source-release/` 已退役。
- **分支与授权事实**：`current.json` 的 `branch_freeze.approved_by` 记录 2026-12-18 用户授权解冻 `dev`、快进合入 `feat/skills-delivery-bundle` 并推送 `origin/dev`（当次授权，不延续）；本地 `dev` 与本地跟踪引用 `origin/dev` 同为 `b46392ec`（含切流提交 `8a793bd3`、`3f952e9a`，不含 `2e35dbbd`，`HEAD` 领先 `dev` 52 提交）；本地跟踪 `origin/feat/frontend-pure-source` 为 `901acaec`（`HEAD` 领先 31 提交）；未联网 `fetch`，不代表远端实时；`main`/`origin/main` 冻结于 `6dc2a70e`。不把本地跟踪引用写成违规或远端实时状态。

## 4. 剩余工作与试驾门槛

1. **已验证（AV63 候选 `b412d6ac` 口径，承接 AS63/AU、AT、AP/AD/AH/AO63 与第二批；不等于完整桌面闭环）**：回环零外发环境下 7 大 SSE 全链路、DAP/LSP/Git/MCP/扩展/会话/诊断/产物/文档冲突保护/双模式切换等既有回归保持；第三至第四批任务依赖闭环、`load_guide` 同轮明确受理、Plan 同批收紧与回执前持久化、`ask_user` 受限标准问答、本地 `knowledge_search`（仅 `curated`/`official_docs`）与提示词去重保持；第五批 AS63/AU 对齐 `read_skill` 契约、权限与工具回放，AT 接通跟踪任务 `activeForm`/`owner`/`metadata`，AV63 合入两条支线并保留技能与模式边界。AZ 本树独立实跑：两态离线（干净无 dist / 本组临时占位 dist 后移除）均 105 文件 / 1061 Python + 19 Node = 1080/1080 ALL GREEN；定向回归 10 文件 167/167（0 失败/0 跳过）；`test_runtime.py` 7/7（`next 1/1`、`historical-archive 5/5`、`legacy-runtime 1/1`，历史/旧运行时子套件不计 Next）；`test_protocol_real.py` 真实上游跳过；正式门禁 `pending` rc=6。AV63 外部回报（任务输入，与 AZ 实跑分列、不累计）：工单全量 5050 中 5048 通过 / 0 失败 / 2 跳过（缺 `dist-src`、A-track 资源）、并集 219/219、负责人独立最终导出十一文件含 task 206/206（与并集重叠不得加总）；此前离线临时路径含 `.venv` 1078/1080，换路径后 1080/1080。**均非真机、真实模型或桌面端到端验收**；本次未重跑全量 `npm test`/`verify:next`（前端产品未变）。
2. **仍未接通的主要高频领域（AV63 `b412d6ac`：静态业务 IPC 238/556，剩余 318，2 unresolved 排除；工具契约 15 完整 / 17 部分 / 60 缺失）**：`verify:ipc` 556/556 仅为生成契约，不是 556 个业务调用；静态业务调用相对 AP 0 新增/0 移除（较 S 234 +4、较基线 231 +7 的 AC 历史增量保留；2 unresolved 为 `app/bootstrap.ts:478:13`、`features/context/defaultWave3Deps.ts:156:7`）。17 项部分支持（`ask_user`、`bash`、`browser`、`fs`、`git`、`knowledge_search`、`list_dir`、`lsp`、`mcp_server`、`pwsh`、`read_file`、`run_subagent`、`search`、`task_create`、`terminal`、`update_plan`、`web_fetch`）；`search_tools` 懒加载未接通（`loadable=0`）；`ask_user` 仅标准 questions + 真实交互宿主 Agent，`watch`/`preview` 拒绝；`knowledge_search` 仅本地 `curated`/`official_docs`，无 `real_api` 代码语料腿；`task_create` 仅缺 `scope`（无既有业务语义，需产品决策；带 `scope` 被能力门禁拒绝），**P0-3 未销账**。完整 15 个为 `advisor`、`edit_file`、`enter_plan_mode`、`exit_plan_mode`、`find_files`、`load_guide`、`machine`、`multi_edit`、`read_skill`、`save_skill`、`task_get`、`task_list`、`task_update`、`web_search`、`write_file`。相对 AP，`read_skill`、`task_update` 升为完整；历史 AP 13/19/60、`tool-parity` 13/92 与 S 8/15/69、AC 10/17/65 为历史快照/不同口径。
3. **阶段完成度边界**：AV63 候选 `b412d6ac` 承接 S/AC 的 `initLocale()`/`loadMonacoNls()` 与 Monaco 中文包（仅 zh-CN/en-US 通用设置、设置页框架与工作台核心；其他设置页与部分面板仍中文并如实标注）；Phase 2 部分完成（工具契约 15 完整/17 部分/60 缺失；`read_skill`/`task_update` 完整，`task_create` 仅缺 `scope`）；Phase 3 代码已合入但**未真机验收**（W/W2/AB 仅隔离浏览器/组件回归）；Phase 4 切流后已回滚，旧链退役，**禁止未经用户明确指令重新打包/重装/切流**；正式门禁 `pending`，S/Z/AC/AD/AH/AO63/AP/AS63/AU/AT/AV63 均未合回/未推送/未安装，不能上线。双锁文件版本差异（`package-lock.json` / `pnpm-lock.yaml` 对 `@tauri-apps/plugin-store` 2.4.3 / 2.4.4）保留，不宣称 `npm ci` 通过。
4. **仍需真机补验（绝不虚报通过）**：真实付费/本地模型效果、系统文件选择器（含 `.zip`/`.sqlite` 筛选）、系统原生拖放、失焦通知权限、真实 LSP 服务安装与诊断红线、MCP OAuth 浏览器授权与 Elicitation、Git Clone 真实仓库切换、macOS TCC 权限跳转、SSH 真实主机/钥匙串、mitmproxy 抓包与在线扩展市场网络请求；真实 WKWebView 跨进程锁与存储可见性、旧 macOS 私密窗口跨重启限制、真实设备主线程卡顿/休眠/崩溃与多窗口会话恢复；Plan 只读持久化目前仅单元/编排器/SQLite 夹具，不等于真实桌面重启恢复；隔离目录/端口与真实桌面端全链路（含 `chat_mirror_*`/`session_registry_awake/list` 仍未从 Next 调用、`watchdog_footprint`/`watchdog_webcontent_terminated` 仍 Rust 原生）待验；另需真机验证搜索替换、快搜、Git 与 Worktree、终端复活、Workflow、Skills、UI-7 各页面交互与 Plan 执行。确认初步可用后再评估打包，切流须用户亲自试用确认。
5. 更新通道缺发布端点，仍需验证签名、升级及重启。W 已消除 P2-6 的 `INEFFECTIVE_DYNAMIC_IMPORT` 根因并在 `verify-next-build` 中拦截懒加载 chunk 缺失/首屏预载（AC 交付记录 `verify-next-build` OK）；构建与浏览器回归不得据此声称真机或端到端验收通过。
