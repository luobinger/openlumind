---
status: active
verified_at: 2026-12-20
source_of_truth: design/status/current.json
---

# 2026-12-20 第二批本地整合 AC 候选交接文档与机器状态复核

## 1. 范围、基线与红线

- **任务范围**：AD 组只做第二批本地整合候选（AC）的交接文档、机器状态与 `MANIFEST.md`；未修改产品代码、配置、测试、脚本、锁文件、权限规则、构建门禁或验收标记；未访问真实用户数据、凭据、Chrome、`~/.openlumind` 或 `~/.lumind`。
- **分支与基线**：本组在独立 worktree 从 `audit-AC-1797714276` @ `5a530d00cdfcc3c9a14c6cc260a3412497833f75` 检出本地分支 `audit-AD-1797714906`；未触碰主树、其他树、`feat` 基线、`dev`/`main`/远端，未推送。
- **版本身份（git 实测）**：
  - 原 feat 基线：`feat/frontend-pure-source` @ `2e35dbbd6558ebc17b1c72c92157a9852b54f5e7`（树 `47f2428d…`）。
  - 第一批候选 S：`audit-S-1797697120` @ `a03db25c7176d6ddd17cdeadddce49bc9e5cf658`（树 `daab614b22feb970831d70fa9e991f9f4677115f`）。
  - 第二批候选 Z：`audit-Z-1797707243` @ `8edf499bd6c78748f33535773677749a6072492e`（树 `8d2f8e6b32aba6b2cda94b5389323221a1a4f40f`）。
  - AC 整合候选：`audit-AC-1797714276` @ `5a530d00cdfcc3c9a14c6cc260a3412497833f75`（树 `5deaebc960063b21b51ded1941ed01aecf64902b`）；父提交 `e6ec31a4`（合入 AA63 `78c15c15`）与 `4ae11efb`（AB，基于 Z）。
  - 祖先关系：S → Z → AC（`git merge-base --is-ancestor` 复核）；三者为本地隔离分支。
- **未发生的高影响动作**：S/Z/AC 均未合回 `feat`/`dev`/`main`，未推送、未正式发布、未打包、未安装、未切流，不能上线；`product/scripts/next_acceptance.txt` 仍为 `pending`，正式门禁在任何副作用前拒绝（rc=6）。已装正式版继续沿用既有回滚记录（`lumind-ide` `83258131…`，完整 sha256 `8325813198a5f13af40cc05024e4cf5b9c4ec0e56d51bca19e25bcbcdaddee4f`，回滚点 `~/Applications/OpenLumind.app.bak-20261219-080104`，数据备份 `~/openlumind-backups/pre-cutover-20261219-075448`）；本轮未复查用户设备。
- **隔离方式**：临时 `HOME=/tmp/ol-ad-home-1797714906`；`product/app` 用 `pnpm --offline --frozen-lockfile --frozen-store --trust-lockfile --store-dir /Users/luobinger/Library/pnpm/store/v11` 从本机 store 安装（exit 0），锁文件未改；本组临时日志放在本树忽略目录 `product/app/node_modules/.ad-logs/`，未写系统共享目录。

## 2. 来源区分：历史基线 / 第一批 S / 第二批 Z / AC 候选 / AC 交付记录

| 类别 | 内容 | 口径 |
| :--- | :--- | :--- |
| **原 feat 基线 `2e35dbbd`** | 2026-12-19 审核记录：静态 IPC 231/556、`tool-parity.mjs` 13/92（14.1%）、`verify:arch` 275 文件、`npm test` 4567 项、Rust 994/0/27 引用、离线 F 组三口径（104/1070、旧 dist 135/1093/1102 rc=1、模拟 104/1072） | 保留在 [current.json](current.json) 与 [接线审计](../frontend-next/parity-gap-audit.md) 历史段落；**不代表候选现状** |
| **第一批候选 S `a03db25c`** | T 组复核：静态业务 IPC 234/556、工具契约 8 完整 / 15 部分 / 69 缺失、`verify:arch` 304 文件、`npm test` 4854/0/2、隔离浏览器 9/9、离线 105 文件 / 1080、Rust 沿用 O 1005/0/27；正式门禁 pending | 保留在[第一批 S 当日日志](../archive/sessions/session_log_2026-12-20_第一批本地整合S交接与文档收口.md)、`current.json.p1_6_p2_9_first_batch_local_integration_s` 与 `previous_verified_measurements_first_batch_s`；**不代表第二批现状** |
| **第二批候选 Z `8edf499b`** | S → Z 含 7 个非合并提交 + 4 个合并（T 交接 `4028dca1`、U63 `2497bce9`、V `88a92d25`、测试修复与会话恢复合同 `cb24ec13`、W `28186bd6`、X `65346c83`、W2 `67889f3b`），74 文件 +5899/-383；Rust `cargo test --locked --lib` 按 Z 记录 **1014 passed / 0 failed / 27 ignored**（AC/AD 未重跑）；离线与前端全量记录见 AC 交付记录 | 本地隔离候选，未合回/未推送/未安装；Z 的 Rust 测试计数已包含 U63 新增恢复合同测试 |
| **AC 整合候选 `5a530d00`** | Z → AC 含 AA63 `78c15c15` 与 AB `4ae11efb` 2 个非合并提交 + 2 个合并（`e6ec31a4`、`5a530d00`），11 文件 +1477/-51；S → AC 合计 **9 非合并 + 6 合并、78 文件 +7355/-413**。AD 本树独立复算：静态业务 IPC **238/556（42.8%，剩余 318，2 个 unresolved 调用点不计）**、工具契约 **92 = 10 完整 + 17 部分 + 65 缺失**、Agent/Plan/Ask 默认静态下发 **27/14/0**（含部分支持边界）、`verify:ipc` 生成契约 556/556、`verify:arch` 309 文件 0 违规、正式门禁 pending rc=6 | AD 实测项见 §3；候选**未正式验收**，`verify:ipc 556/556` 不是 556 个业务调用 |
| **AC 交付记录（任务输入）** | `verify:next` 通过（架构 309 文件零违规）；npm 341 个测试文件、4915 项中 4913 通过 / 0 失败 / 2 既有跳过；五组专项 4+13+8+9+9=43 无跳过（已包含在总数中）；离线两态一致 105 文件 1061 Python + 19 Node = 1080；Chromium 双页面交错/排队/取消/会话变化/缺 Web Locks 拒写保读；Web 390×800 与 1440×900 菜单间距 8px、完整设置居中、键盘恢复 | **注明来源为 AC 交付记录，AD 未全量复跑**；不得写成 AD 实跑，也不得把浏览器回归写成真机、真实模型或端到端验收 |
| **未验收 / 未达项** | P0-3 跟踪任务仍为部分实现；工具契约 17 部分 / 65 缺失、`loadable=0`；真实桌面端闭环与 WKWebView 跨进程锁/存储可见性待验；旧 macOS 私密窗口跨重启限制；Phase 3 未真机验收；语言仅核心界面；历史离线子套件不计 Next 能力 | 见 §6；**禁止**宣称真实模型、桌面端、回滚、完整工具面、全部 P0/P1 通过或可上线 |

## 3. AD 在本树独立复算与轻量核对（2026-12-20）

| 项目 | 命令 / 依据 | 结果与退出码 | 来源说明 |
| :--- | :--- | :--- | :--- |
| 基线与候选身份 | `git rev-parse` / `git show -s --format='%H %T %P'` / `git merge-base --is-ancestor` | 基线 `2e35dbbd`（树 `47f2428d…`）；S `a03db25c`（树 `daab614b…`）；Z `8edf499b`（树 `8d2f8e6b…`）；AC `5a530d00`（树 `5deaebc9…`，父 `e6ec31a4`、`4ae11efb`）；S→Z→AC 祖先关系成立 | AD 实测 |
| 提交窗口与范围 | `git log` / `git diff --shortstat` / `git diff --name-only` | S→Z 7 非合并 + 4 合并、74 文件 +5899/-383；Z→AC 2 非合并 + 2 合并、11 文件 +1477/-51；S→AC 9 非合并 + 6 合并、78 文件 +7355/-413；`package.json`/`package-lock.json`/`pnpm-lock.yaml`/`Cargo.lock`/`product/scripts`/`product/recon`/`next_acceptance.txt` 差异 0 | AD 实测 |
| 依赖安装 | `HOME=/tmp/ol-ad-home-1797714906 pnpm --dir product/app install --offline --frozen-lockfile --frozen-store --trust-lockfile --store-dir /Users/luobinger/Library/pnpm/store/v11` | exit 0；锁文件未改；`package-lock.json` 与 `pnpm-lock.yaml` 对 `@tauri-apps/plugin-store` 解析分别为 2.4.3 / 2.4.4（两份锁有差异），**未验证 `npm ci`** | AD 实测 |
| 静态业务 IPC 复算 | `node scripts/audit-next-ipc.mjs --json`；另跑 `--ref a03db25c --json` 与 `--ref 2e35dbbd --json` | exit 0；AC **238/556（42.8%）**，剩余 **318**，`unresolved` 2 处不计（`app/bootstrap.ts:472:13`、`features/context/defaultWave3Deps.ts:156:7`）；相对 S 的 234 **新增 `session_registry_beat` / `session_registry_put` / `session_registry_remove` / `watchdog_beat` 4 条、0 移除**；相对基线 231 新增 `git_stash` / `git_stash_list` / `git_stash_pop` 及上述 4 条共 7 条、0 移除；插件 6 包 18 方法 + 1 拖放事件 | AD 实测；**238 是静态业务调用点，不是 556 个业务调用；静态调用不等于运行时/真机覆盖** |
| 工具契约分级 | `node scripts/tool-contract-report.mjs --json` | exit 0；目录 92 = **完整 10 + 部分 17 + 缺失 65**（`duplicates=[]`、`declaredNotInCatalog=[]`）；实际静态下发 **Agent 27（10 完整 + 17 部分，含 `advisor`）/ Plan 14（5 完整 + 9 部分）/ Ask 0**，`loadable=0` | AD 实测；完整项：`advisor`、`edit_file`、`find_files`、`machine`、`multi_edit`、`save_skill`、`task_get`、`task_list`、`web_search`、`write_file`；与审核时 `tool-parity.mjs` 的 13/92 不是同口径 |
| 生成契约核对 | `node scripts/verify-ipc-contracts.mjs` | exit 0；**556/556 commands across 77 modules（556 domain wrappers, 0 cycles, 0 drift）** | AD 轻量复跑；**只证明注册与生成契约一致** |
| 架构边界核对 | `node scripts/verify-arch-boundaries.mjs` | exit 0；**309 files verified, 0 violations（maxLines=1200）** | AD 轻量复跑 |
| 正式门禁 | `bash product/scripts/next_acceptance_gate.sh ad-check` | exit **6**；`next_acceptance.txt` 为 `pending`，在任何副作用前拒绝 | AD 轻量复跑 |
| AC 起点文件与清单 | `git ls-files -z` 与解析 AC 自带 `MANIFEST.md` C 段 | AC 起点 **4481** 个跟踪文件；旧清单 **4466** 条，少 **15** 个新增路径（`sessionPresence.ts`、`watchdogHeartbeat.ts`、`agentTaskStore.ts`、`taskToolHandlers.ts`、`modelQuickMenuPosition.ts`、`recovery.rs` 及 9 个新增测试/夹具文件），**40** 项字节数变化，0 多余条目；MANIFEST 自身旧字节数一致 | AD 实测；本组文档与新日志落盘后按仓库方式重生成 |

**部分实现边界（不虚构能力）**：17 项部分支持包括 `bash`、`browser`、`fs`、`git`、`list_dir`、`lsp`、`mcp_server`、`pwsh`、`read_file`、`read_skill`、`run_subagent`、`search`、`task_create`、`task_update`、`terminal`、`update_plan`、`web_fetch`。其中 `task_create`/`task_update` 只接线 `subject`/`description`/`taskId`/`status`，`activeForm`/`metadata`/`scope`/`owner`/`addBlocks`/`addBlockedBy` 未接线并由能力门禁拒绝；`read_skill` 仅 `name`，`browser` 仅部分 action，`search_tools` 未接通（`loadable=0`）。Agent 的 27 个静态下发工具中 17 个仍是部分实现；Plan 的 14 个中 9 个部分实现；Ask 仍为 0 工具。**部分支持与缺失项不能销账。**

## 4. 第二批已实现能力与边界（提交与代码复核）

- **U63 会话恢复 / 名册（`2497bce9`，含 `cb24ec13` 合同测试）**：Next `app/sessionPresence.ts` 在 Tauri 运行时接入 `bootstrap.ts`，以 `session_registry_put` / `session_registry_beat` / `session_registry_remove` 按宿主会话做窗口内续约、切换与释放（串行化 put/释放，失败不报成功）；Rust `session_registry.rs` 增加独立锁、按 PID/窗口判定归属、避免 `registry`/`closed` 等旧 ID 冲突；`conversation_store/recovery.rs` 仅在快照确认提交后发布加密恢复镜像，并在 SQLite 快照损坏时只按已提交的精确版本修复（拒绝残缺/混合/损坏/旧格式/未锚定/冲突镜像）；`chat_mirror.rs` 加锁防止旧 IPC 拆散已确认镜像三件套。`cb24ec13` 修复含空格路径夹具并补 Next 会话快照恢复合同测试。**边界**：`chat_mirror_*` 仍未从 Next 业务代码调用（恢复镜像由 Rust 内部维护）；`session_registry_awake`/`session_registry_list` 仍未接入；真实 WKWebView 多窗口与真机崩溃/重启恢复待验；旧 macOS 私密窗口跨重启限制保留（`lib.rs` 中 macOS 14+ 用具名数据存储，旧系统走非持久 incognito）。
- **V 崩溃保护 / UI 主线程心跳（`88a92d25`）**：新增 `app/watchdogHeartbeat.ts` 并在 `App.tsx` 挂载；仅 Tauri 桌面宿主，挂载即拍，按与 Rust `CHECK_INTERVAL_MS` 对齐的 2s 周期调用 `watchdog_beat`（阈值 8s 对齐 Rust），同窗口引用计数合并、上一拍未返回跳过、失败仅上报不阻塞、隐藏期间持续、恢复可见/pageshow/focus 补拍、dispose 清理、多窗口独立。绝不调用 `watchdog_footprint` / `watchdog_webcontent_terminated`，不用 Worker/后台线程代拍，不编造内存数；不改 Rust 阈值、原生熔断或休眠语义（系统休眠/平台挂起仍沿用墙上时钟语义，可能记一次 stall）。**边界**：仅补 UI 主线程心跳，使 Rust 能记录 `HOST MAIN THREAD STALLED`；WebView 终止记录与 60s/3 次崩溃风暴熔断仍由 Rust 原生负责；真实设备卡顿/休眠/崩溃未验证。
- **X + AA63 跟踪任务（`65346c83`、`78c15c15`）**：`task_create` / `task_get` / `task_list` / `task_update` 接入 `desktopToolDispatch` / `taskToolHandlers` / `agentTaskStore`；沿用 `core/storage` 应用存储层，新键 `openlumind.agentTasks.v1:<profile>:<host session>`，**不读旧 `ol_tasks`、不做迁移**；读错/损坏/存储不可用/写入失败（含回读不一致）显式失败，不回落内存、不覆盖损坏数据；宿主会话由 `ChatOrchestrator` 绑定，dispatch 只读宿主 `getSessionId()`；`task_get`/`task_list` 只读（Plan 可读），`task_create`/`task_update` 走写审批、取消、Plan、阻塞态零写，Ask 零工具，子代理白名单不新增权限。AA63 用 Web Locks 对 v1 键独占覆盖重读、部分更新与写后确认，等待后复核实时审批、模式、阻塞、取消与会话，无法协调时拒绝写入（读仍可用）；窄 schema 挡掉未支持参数。**边界**：`task_create`/`task_update` 仍为部分实现；跨窗口仅以 Chromium 同源双页面验证（交错、排队、取消、会话变化、Web Locks 缺失时拒写保读）；真实 WKWebView 跨进程锁与存储可见性待验，旧客户端/不同分区/独立 WebView 不保证协作，旧 macOS 私密窗口跨重启限制不能漏。**P0-3 等未达项未销账。**
- **W + W2 + AB 懒加载与菜单（`28186bd6`、`67889f3b`、`4ae11efb`）**：W 将 `ReaPanel` / `ModelDialog` / `WorkflowPanel` / `GitPanel` / `EmbeddedBrowserPanel` 与 13 个设置页签改为按需加载（`React.lazy` / `loadComponent`），移除 feature 桶静态重导出，ModelDialog 仅打开时挂载，卸载释放自建 fallback store、中止 WorkflowPanel 在途执行；`verify-next-build` 捕获构建输出，遇 `INEFFECTIVE_DYNAMIC_IMPORT` 或懒加载 chunk 缺失/被首屏预载即失败，并新增 `next-lazy-chunks` 回归。W2 修复 ModelDialog 外部/自建 store 生命周期与 StrictMode 重建（外部实例只切引用不释放，自建实例随 effect 创建/释放并标记 disposed，渲染只用存活实例），补真实浏览器组件回归（`next-component-lifecycle` 及生命周期夹具，含设置搜索定位、快速模型菜单、WorkflowPanel 取消/卸载隔离执行）。AB 为 `DialogContent` 增加可选 `centered`（默认行为不变），快速模型菜单改走单一定位规则（按锚点/视口/zoom 计算宽度、左右夹紧、上下翻转、限高滚动），rAF 跟随锚点移动/滚动/resize/CSS 缩放，关闭/卸载清理 rAF、ResizeObserver、监听与内联样式，切完整设置恢复居中；隔离 Web 回归覆盖 390×800 与 1440×900（菜单间距 8px、完整设置居中、键盘恢复）。**边界**：以上均为隔离浏览器/组件回归，不是真机、真实模型或端到端验收。

## 5. AC 组交付记录（来源：任务输入；非 AD 实跑）

- `verify:next` 通过：`tsc` 0 错误、`verify:ipc` 556/556（生成契约）、`verify:arch` **309 文件 0 违规**、`verify-next-build` OK。
- `npm test`：**341 个测试文件、4915 项中 4913 通过 / 0 失败 / 2 既有跳过**（跳过项为 `dist-src` 与 A-track 资源）；**五组专项 4+13+8+9+9=43 无跳过**，属已包含的专项复跑，**不能重复累加**。
- 离线门禁两种 dist 状态逐项相同：**105 文件，1061 Python + 19 Node = 1080/1080 ALL GREEN**；正式门禁 `pending` 拒绝 rc=6。
- Rust 沿用 **Z `cargo test --locked --lib` 1014/0/27 ignored**，AC 未重跑。
- Chromium 回归：两个同源页面确定性交错、排队、取消、会话变化、Web Locks 缺失时拒写保读；**真实 WKWebView 跨进程锁和存储可见性待验，旧 macOS 私密窗口跨重启限制不能漏**。
- Web 回归：390×800 与 1440×900 菜单间距 8px、完整设置居中、键盘恢复；**不要把浏览器回归写成真机、真实模型或端到端验收**。
- 依赖：使用 pnpm 离线冻结锁；`package-lock.json` 与 `pnpm-lock.yaml` 对 `@tauri-apps/plugin-store` 的 2.4.3 / 2.4.4 版本差异与真实未决项保留，未验证 `npm ci`。

## 6. 明确未验收、未达项与后续改进（不得销账）

1. **指标口径纠正**：`verify:ipc` **556/556 是生成契约**（注册与生成清单一致），不是 556 个业务调用；静态业务调用为 **238/556**（剩余 **318**，2 个 unresolved 调用点排除），且静态调用点不等于运行时可达、Tauri 授权或真机执行。相对 S 增量仅 4 条（`session_registry_beat/put/remove`、`watchdog_beat`）；相对基线 `2e35dbbd` 累计 +7（另含 `git_stash/git_stash_list/git_stash_pop`）。
2. **工具契约未闭环**：92 = 10 完整 + 17 部分 + 65 缺失；Agent 默认静态下发 27（17 个部分）、Plan 14（9 个部分）、Ask 0、`loadable=0`。`search_tools` 未接通（无工具懒加载），`read_skill` 仅 `name`，`browser` 仅部分 action；审核时 `tool-parity.mjs` 的 13/92 为不同口径，不可混用。
3. **P0-3 等未达项不能销账**：X/AA63 虽接通跟踪任务四项工具与跨窗口串行化，但 `task_create`/`task_update` 仍为部分实现（`activeForm`/`metadata`/`scope`/`owner`/`addBlocks`/`addBlockedBy` 未接线并被门禁拒绝），不读旧 `ol_tasks`、无迁移；跨窗口互斥仅在 Chromium 同源页面验证，WKWebView 真实跨进程锁与存储可见性未验证，旧 macOS 私密窗口跨重启限制仍在。
4. **U63/V 仅覆盖部分会话恢复与崩溃保护**：Next 只接 `session_registry_put/beat/remove` 与 `watchdog_beat`；`chat_mirror_*`、`session_registry_awake/list` 仍未从 Next 业务代码调用；`watchdog_footprint`/`watchdog_webcontent_terminated` 保持 Rust 原生、不从前端重复调用；Rust 阈值/原生熔断/休眠语义未改；真实设备崩溃、休眠与多窗口行为待验。
5. **真实桌面端闭环未验收**：隔离目录与隔离端口的真实桌面端验收未完成；真实付费/本地模型效果、真实 WebView、系统文件选择器（含 `.zip`/`.sqlite`）、系统原生拖放、失焦通知权限、真实 LSP、MCP OAuth、macOS TCC、SSH 真实主机/钥匙串、mitmproxy 抓包、在线扩展市场网络请求、更新通道（尚无端点）、UI-7 各页面交互与 Plan 执行（需真实网关）均待真机补验；Phase 3 代码已合入但未真机验收，浏览器回归不能替代真机。
6. **语言与离线口径边界**：语言仅核心界面 zh-CN/en-US，其他设置页与部分面板仍为中文并如实标注，不宣称全界面双语；离线 105 文件 / 1080 断言是仓库回归总数，其中 `test_runtime` 的 `historical-archive 5/5` 与 `legacy-runtime 1/1` 属历史/旧运行时回归，Next 现行仅 `next 1/1`。
7. **发布与验收边界**：S/Z/AC 均未合回 `feat`/`dev`/`main`、未推送、未安装/打包，正式门禁 `pending`，不能上线；已装正式包保持回滚版本；不得宣称真实模型、桌面端、回滚、完整工具面或全部 P0/P1 通过；双锁文件版本差异保留，不宣称 `npm ci` 通过。

## 7. 文档与清单复核

- **改动面**：仅文档与 `MANIFEST.md`（`design/status/`、`design/frontend-next/`、`design/development/`、`INDEX.md`、`website/public/INDEX.md`、`product/app/AGENTS.md`、`product/app/README.md`、归档旧日志与 `MANIFEST.md`）；未修改产品代码、配置、测试、脚本、锁文件、权限规则、构建门禁或验收标记。
- **JSON**：`python3 -m json.tool design/status/current.json` exit 0；重复键扫描 0；当前指标与 §3 实测一致。
- **状态一致性**：`test_status_consistency.py` 2/2 passed，exit 0。
- **活跃文档断链 / Frontmatter**：`test_doc_links.py` 3/3 passed，exit 0；`design/frontend-next/*.md` 额外检查 0 断链、0 问题，exit 0。
- **仓库卫生**：`test_repo_hygiene.py` 3/3 passed，exit 0。
- **索引副本**：`cmp -s INDEX.md website/public/INDEX.md` exit 0（逐字节一致）。
- **MANIFEST**：先暂存本组全部文档（含新日志），`python3 product/scripts/gen_manifest.py` 连续重生成直到去除首行生成时间后逐字节稳定；固定 tracked=**4482**、untracked=0；C 段每个路径与字节数（含 `MANIFEST.md` 自身）核对一致，生成器未修改。
- **提交前检查**：`git diff --check` exit 0；变更敏感内容扫描只统计命中数（不打印原文）为 **0**；锁文件未改。
- **四层规范**：`design/status/` 仅保留最近 2 份 `session_log_*.md`（第一批 S 日志与本次 AD 日志）；2026-12-19 Phase 4 日志已 `git mv` 至 `design/archive/sessions/` 并同步活跃文档链接；有日期的历史快照与回滚记录保留。
- 本组自身提交哈希不预填于文档，见 Git 历史。
