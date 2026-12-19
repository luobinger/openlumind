---
status: active
verified_at: 2026-12-20
source_of_truth: product/app/src-next/
---

# OpenLumind 纯源码前端新架构专区（`frontend-next`）

本专区是 OpenLumind 前端纯源码化重构（`product/app/src-next/`，分支 `feat/frontend-pure-source`）的独立权威文档集，配套决策记录见 [ADR-009](../decisions/ADR-009_pure-source-frontend-microkernel.md)。

> **物理隔离与旧链退役**：
> - 本专区**仅描述纯源码新轨**（`src-next/`、`vite.next.config.ts`、`tsconfig.next.json`、`dist-next/`）。
> - 旧补丁链（`prepare_dist.sh`、`frontend-baseline.zip`、归档 23 个 `patch_*.py` + 14 个 `ol_*.js`）与 `source-release/` 已迁入 [归档区](../archive/README.md) 并退役；`product/app/src/` 仅保留历史回归。
> - 已装包 SHA、回滚点等易变状态统一维护于 [current.json](../status/current.json)，本专区不重复手写。
> - **Phase 4 切流后已回滚**：初次切流包 `42dfeb99…` 因真实桌面端仍含演示桩，`~/Applications/OpenLumind.app` 已回滚至上一版可用正式版（见 [current.json](../status/current.json)）；**未经用户明确指令不得重新打包/重装或切流**。
> - **第二批本地整合候选（2026-12-20，本地隔离）**：基线 `feat/frontend-pure-source` @ `2e35dbbd` → 第一批 S `audit-S-1797697120` @ `a03db25c`（树 `daab614b…`）→ 第二批 Z `audit-Z-1797707243` @ `8edf499b`（树 `8d2f8e6b…`）→ AC 整合候选 `audit-AC-1797714276` @ `5a530d00`（树 `5deaebc9…`）；**未合回 `feat`/`dev`/`main`，未推送、未打包、未安装，正式门禁 `pending`，不能上线**。AD 本树独立复算：`verify:ipc` **556/556 是生成契约**、`verify:arch` **309 文件 0 违规**、静态业务 IPC **238/556（42.8%，剩余 318，2 unresolved 排除；较 S 234 +4：`session_registry_beat`/`session_registry_put`/`session_registry_remove`/`watchdog_beat`；较基线 231 累计 +7 另含 `git_stash*`；0 移除）**；工具契约 **92 = 完整 10 + 部分 17 + 缺失 65**，Agent/Plan/Ask 默认静态下发 **27/14/0**（Agent 含 17 部分、Plan 含 9 部分，`loadable=0`），与审核时 `tool-parity` **13/92 不是同一口径**；正式门禁 pending 拒绝 rc=6。AC 交付记录（注明来源，非 AD 实跑）：`verify:next` 通过（架构 309 文件零违规）；`npm test` **341 个测试文件、4915 项：4913 通过 / 0 失败 / 2 既有跳过**（`dist-src`、A-track 资源），五组专项 4+13+8+9+9=43 无跳过且已包含、不重复累加；离线无 dist 与旧 dist 两态逐项相同 **105 文件 / 1061 Python + 19 Node = 1080/1080 ALL GREEN**（`test_runtime` 7/7：next 1/1、historical-archive 5/5、legacy-runtime 1/1，历史子套件不计为 Next 能力）；Rust 沿用 Z **1014/0/27 ignored**（AC 未重跑）；Chromium 两同源页面交错/排队/取消/会话变化/缺 Web Locks 拒写保读（真实 WKWebView 跨进程锁与存储可见性待验，旧 macOS 私密窗口跨重启限制不能漏）；Web 390×800 与 1440×900 菜单间距 8px、完整设置居中、键盘恢复（浏览器回归，非真机/真实模型/E2E）；pnpm 冻结锁安装（两份锁文件 2.4.3 / 2.4.4 差异保留，未验证 `npm ci`）。已实现 U63/V 会话恢复与崩溃保护、X/AA63 跟踪任务、W/W2/AB 懒加载与菜单；**P0-3 等未达项不销账**（`task_create`/`task_update` 仍部分、工具契约 17 部分/65 缺失、`chat_mirror_*`/`session_registry_awake/list` 未从 Next 调用、真实桌面闭环未验收）。未验收与后续改进见 [parity-gap-audit.md](parity-gap-audit.md) 与 [当日日志](../status/session_log_2026-12-20_第二批本地整合AC交接与文档收口.md)。
> - **第一批本地整合候选（2026-12-20，本地隔离，历史快照）**：基线 `feat/frontend-pure-source` @ `2e35dbbd` → 候选 `audit-S-1797697120` @ `a03db25c`（树 `daab614b…`）；**未合回 `feat`/`dev`/`main`，未推送、未打包、未安装；正式门禁 `pending`**。复核结果：`verify:next` 通过（`tsc` 0 错误、`verify:ipc` 556/556、`verify:arch` 304 文件 0 违规、`verify-next-build` OK）；静态业务 IPC **234/556（42.1%）**（较基线 231 新增 `git_stash`/`git_stash_list`/`git_stash_pop`，0 移除）；工具契约 **92 = 完整 8 + 部分 15 + 缺失 69**（实际下发 Agent 23 / 关顾问 22、Plan 12、Ask 0，`loadable=0`），与审核时 `tool-parity` **13/92 不是同一口径**；`npm test` **4856 项：4854 通过 / 0 失败 / 2 跳过**，隔离浏览器 `ui7-interaction` **9/9**（1440×900、390×844）；离线门禁无 dist 与占位旧 dist 均 **105 文件 / 1061 Python + 19 Node = 1080/1080 ALL GREEN**（`test_runtime` 7/7：next 1/1、historical-archive 5/5、legacy-runtime 1/1，历史子套件不计为 Next 能力）；Rust 相对 O `27e2c19d` 未变，沿用 O **1005/0/27**（S/T 未重跑）；pnpm 冻结锁安装（两份锁文件解析有差异，未验证 `npm ci`）。未验收与后续改进见 [parity-gap-audit.md](parity-gap-audit.md) 与 [当日日志](../status/session_log_2026-12-20_第一批本地整合S交接与文档收口.md)。

## 专题导航

| 文档 | 核心内容 |
| :--- | :--- |
| [architecture.md](architecture.md) | 四层单向依赖、5 条 AST 边界红线、五大微内核注册表、事件总线、舱壁隔离与 `Disposable` 生命周期 |
| [contracts.md](contracts.md) | 556 条 Rust IPC 强类型生成与校验链、AC 候选 238/556 静态业务调用（第一批 S 234/556、审核基线 231/556 历史快照）、工具契约 10 完整/17 部分/65 缺失（Agent/Plan/Ask 27/14/0；审核时 13/92 为不同口径）、8787 网关 8 模块客户端、`localStorage` 与 SQLite 1:1 兼容契约 |
| [design-system.md](design-system.md) | 青绿/暖橘双色 Token 契约、V3 四套静奢阅读配色、macOS 原生材质回执门控（ADR-008）、首帧 `--ui-zoom`、8 类信息卡片与预览矩阵（2 × 4 × 2） |
| [phase-checklists.md](phase-checklists.md) | Phase 0–4 硬门禁、变异验证要求、`~/.openlumind/` 联调副本隔离规程、阶段备份与无损回退检查单（含现状边界） |
| [parity-gap-audit.md](parity-gap-audit.md) | 按版本复算的 Rust 调用点、Agent 工具面对照、UI-4/UI-7 合并与点测边界、离线门禁数字口径、真机验收清单 |
| [cutover-plan.md](cutover-plan.md) | Phase 4 切流与旧轨退役方案、归档实数、回滚与分支事实纠偏 |

## 模式口径与菜单区别（2026-12-19）

- **应用布局模式 2 个**：`ide` / `desktop`（`app/layoutPreference.ts`，存储键 `michael-ide.ui-mode`）。`Game` 模式已于 `6adee3b7` 移除；设置 → 外观 →「界面模式」选项为「编辑器」（`ide`）/「智能体」（`desktop`），顶栏切换按钮文案为「代码」/「对话」。
- **对话框内执行方式菜单 3 项**：`Ask` / `Agent` / `Plan`（`features/chat/engine/executionMode.ts`、`ExecutionModeOptions`），控制工具调用与只读方案确认，**不是**布局模式。Plan 只允许只读调查与规划，需显式确认后才可交给 Agent 执行。
- **顶栏菜单随布局模式过滤**：`app/menus.ts` 的菜单项按 `modes` 过滤。IDE 模式显示新建文件、保存、撤销/重做、查找/替换、文件管理器、全局搜索、实时预览、切换 AI 助手、快搜、运行当前文件等；Desktop 模式隐藏这些 IDE 专用项，文件菜单显示「连接远程机器…」，「工具」菜单额外提供「打开 Git」，`view.toggleSidebar` 文案区分为「文件管理器」与「会话列表」。

## 阶段状态（Phase 0–4，历史审核基线截至 `2e35dbbd`；第二批 AC `5a530d00` 与第一批 S `a03db25c` 复核见上）

| 阶段 | 目标范围 | 当前状态 | 关键基线 / 边界 |
| :--- | :--- | :--- | :--- |
| **Phase 0** | 骨架、工具链与自动化门禁（Vite 8 + TS 6、556 条 IPC 强类型、8787 网关客户端、微内核注册表/事件总线/AST 边界门禁） | **已完成** | `feat/frontend-pure-source` @ `a0678b20`；`npm run verify:next` 全绿 |
| **Phase 1** | 宿主壳层、V3 视觉体系、macOS 材质回执（ADR-008）、Solar 8 类卡片与 Radix UI 设置体系 | **部分完成（主体完成，本地化空桩）** | `feat/frontend-pure-source` @ `cddb1956`（`1e33954f` → `cddb1956`）；当时网页预览为亮/暗双主题、V3 四套配色、3 模式（Game 后已移除）、3D WebP 图标、全窗口设置页搜索/折叠/动态版本、旧 `localStorage` 回读、0 控制台报错、0 横向溢出。**缺口**：`app/firstFrame.ts` 的 `initLocale()` 与 `loadMonacoNls()` 是空函数，无 i18n 运行时与 Monaco 本地化；语言设置只持久化宿主偏好，不驱动界面语言（P1-7） |
| **Phase 2** | 对话主链、流式渲染、上下文压缩、记忆与工具呈现迁移 | **部分完成** | `feat/frontend-pure-source` @ `18af6688`（`096f7155` → `18af6688`）：五层安全门禁、证据账本、`termtask` 状态机、Wave3 上下文/压缩/自动续写/重放、`ChatStore`、8 类防闪烁卡片、流式 `ChatStreamView`、`chatOrchestrator` 及网页实机流式验收 5 处修复；123 文件 AST 0 违规、5 大保命矩阵 21/21、只读兼容 13 样本。**当前候选现状（AC `5a530d00`）**：工具契约 **92 = 10 完整 / 17 部分 / 65 缺失**（Agent/Plan/Ask 默认静态下发 27/14/0，`loadable=0`；`search_tools` 未接，`read_skill` 仅 `name`，`task_create`/`task_update` 仍部分）；静态 IPC 业务调用 **238/556**（剩余 318，与工具面分列，不代表全产品覆盖）。历史审核基线 `2e35dbbd`：`tool-parity` 13/92（14.1%）、静态 IPC 231/556（含 `office_addin_status`）保留为不同口径的历史快照 |
| **Phase 3** | 编辑器（Monaco 按需分包）、终端（xterm）、内置浏览器与 Desktop 模式迁入（收敛为 `IDE` / `Desktop` 双模式，移除 `Game` 模式） | **代码已合入，未真机验收** | `feat/frontend-pure-source` @ `59e6f7eb`（`8578bf93` → `59e6f7eb`）：Monaco 按需分包、xterm 终端与 `termtask`、Git/Worktree、ADR-002 内嵌浏览器边界桥、ADR-003 模型注册表/弹窗与 `AgentBar`、REA 与声明式工作流、双模式收敛（`6adee3b7`）、P3-FIX 4 项清零（`064dacf5`）、对照原版 7 张基准图 UI-1/2/3 网页实拍（`edb1f14a`、`46b37b0f`、`59e6f7eb`）。**第二批 AC 候选**：W 拆分懒加载面板/设置页签、W2 修 ModelDialog 生命周期、AB 修快速模型菜单定位（390×800/1440×900 间距 8px、完整设置居中、键盘恢复），均为隔离浏览器/组件回归；**边界**：全部为 Web 预览/隔离测试，真实桌面闭环（毛玻璃、关闭隐藏、原生文件选择器/拖放/通知/TCC/快捷键、真实模型流式、真实 WKWebView 跨进程锁/存储可见性）未验证；UI-7 仅有限点测，7B/7C 缺交互证据 |
| **Phase 4** | 端到端验收、切流与旧补丁归档 | **切流后已回滚；旧链已退役；未重新切流** | Phase 4-B2（`8a793bd3`）完成 `src-next/` -> `dist-next/` 默认链切流与旧链归档（23 个 `patch_*.py`、14 个 `ol_*.js` 归档；`managed_bootstrap/patch_managed_models.py` 未归档），Phase 4-C 覆盖安装 `42dfeb99…` 后**因演示桩回滚**至上一版正式版（见 current.json）；未重新打包安装。历史审核基线 `feat/frontend-pure-source` @ `2e35dbbd`：`4a04d9ae..HEAD` 23 提交（7 合并）、`4fe64790..HEAD` 15 提交（7 合并），含 UI-4/UI-6 与 UI-7 六项对齐；IPC 静态调用 231/556（+`office_addin_status`），Agent 工具面 13/92（14.1%）另计。第一批 S `a03db25c`、第二批 Z `8edf499b` 与 AC `5a530d00` 为本地隔离分支，未合回/未推送/未安装，正式门禁 `pending`，不能上线。详见 [接线审计](parity-gap-audit.md) 与 [cutover-plan](cutover-plan.md) |

> **第二批 AC 候选 `5a530d00` 相对第一批 S 的更新**：U63/V 会话恢复与崩溃保护（Next 接通 `session_registry_put/beat/remove` 与 `watchdog_beat`；Rust 按窗口隔离名册、只凭已提交版本修复损坏快照、UI 主线程心跳；`chat_mirror_*`/`session_registry_awake/list` 仍未从 Next 调用）；X/AA63 跟踪任务（四项工具、宿主作用域存储、Web Locks 跨窗口串行化；`task_create`/`task_update` 仍部分，**P0-3 等未达项不销账**）；W/W2/AB 懒加载拆分、ModelDialog 生命周期与快速菜单定位；工具契约 92 = 10 完整 / 17 部分 / 65 缺失（Agent/Plan/Ask 27/14/0，`loadable=0`；`tool-parity` 13/92 为审核时不同口径）；静态业务 IPC **238/556**（较 S 234 +4、较基线 231 +7，剩余 318，2 unresolved 排除），`verify:ipc` 556/556 仅为生成契约。仍未真机验收、未完整覆盖、未正式验收，不能上线。第一批 S `a03db25c` 记录（`initLocale`/`loadMonacoNls` 已实现但仅核心界面、工具契约 8/15/69、IPC 234/556、隔离浏览器 9/9、`npm test` 4854/0/2）保留为历史快照。
