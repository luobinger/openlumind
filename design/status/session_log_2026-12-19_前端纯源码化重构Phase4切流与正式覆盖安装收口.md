---
status: active
verified_at: 2026-12-19
source_of_truth: design/status/current.json
---

# 2026-12-19 前端纯源码化重构 Phase 4 切流与正式覆盖安装收口

> **状态纠偏（2026-12-19 晚）**：初次切流包 `42dfeb99…` 因真实桌面端仍含演示桩，**`~/Applications/OpenLumind.app` 已回滚至上一版可用正式版（`8325813198a5f13af40cc05024e4cf5b9c4ec0e56d51bca19e25bcbcdaddee4f`）**。路线 A 后续已推进至 **`2e35dbbd`**（P5-4 + UI-4/UI-6/UI-7），静态 IPC 业务调用 **231/556**（新增 `office_addin_status`），Agent 工具面 **13/92（14.1%）** 另计；详见[接线审计](../frontend-next/parity-gap-audit.md)与下方「审核基线勘误」。工作台与原生开发分线记录如下。真机闭环验收和用户确认前不得重新切流；未经用户明确指令不得重新打包/重装。

## P2-4 后续原生开发验收

`0d452ea1` 后在隔离 Tauri 开发窗口复现并修复专用文档覆盖、WebKit 请求接收者、刷新误报及首条消息落盘后近期会话未刷新。三份文档冲突保留、权限恢复、偏好重启、普通文件保存与冲突、检索定位通过。回环网关 48787 验证归属与鉴权，模型扫描为空，真实回复与后续审批恢复仍缺条件。详见[接线审计](../frontend-next/parity-gap-audit.md)及[门禁结果](current.json)。不打包、不安装、不切流。

## 路线 A · P2-4 源码验收

- 规则、习惯和全局索引遇到读错时保留原件，首次缺失才独占创建。临时目录回归覆盖并发、无效编码、超限和权限失败。目录漏项后尝试新建同名记忆或项目规则，Rust 返回冲突，原始字节保留。
- Kettu 网页检查了设置入口和桌面能力提示。隔离组件中刷新失败后写入 0 次，恢复原文并编辑后写入 1 次。该阶段仅验收网页。
- `verify:next` 通过。前端定向 150/150，全量 4436 通过、3 跳过。桌面壳 Rust 库 993 通过、27 忽略，自动化框架 95 通过、13 忽略。离线门禁 104 文件、1070/1070，含三项卫生门禁。复核口径见[接线审计](../frontend-next/parity-gap-audit.md)。

## 工作台界面还原

`feat/p24-workbench-fidelity` 从 P2-4 `0d452ea1` 切出。1440 × 900 浅色空工作区采用 44 px 顶栏、250 / 750 / 440 px 三栏与 26 px 底栏。打开文档后才挂载 Monaco。设置 → 外观 → 界面模式沿用 `michael-ide.ui-mode` 的 `ide` 和 `desktop` 值，默认 IDE。菜单只定位设置项。输入框的 Ask 禁止桌面工具，Agent 沿用现有审批流程。

同尺寸对照了工作台、输入区、快捷菜单、外观页与暗色。Web 验证双向切换与刷新回读、草稿保留、助手收放、分栏拖动、快捷键、字号、主题、设置返回及 390 px 窄屏。网页打开文件夹显示能力限制。文件树和编辑器通过 Node 文件端口读取实际源码，原生目录选择器与真实会话由独立桌面验收覆盖。快捷菜单和设置导航按已接入能力组织，吉祥物使用静态矢量图。

以下为首次切流历史记录。

## 1. 覆盖安装与备份锚点（Phase 4-C）

- **安装目标**：`~/Applications/OpenLumind.app`（版本 `1.2.0`，Bundle ID `ai.openlumind`）
- **当前已安装回滚基线**：`lumind-ide` SHA256 `8325813198a5f13af40cc05024e4cf5b9c4ec0e56d51bca19e25bcbcdaddee4f`（`83258131…`）
- **此前初次切流 `lumind-ide` SHA256（已回滚）**：`42dfeb99ceb51be74892b11eb408f1d7461621a7bce0285beb0b3f6850707812`（`42dfeb99…`）
- **代码签名**：`Authority=Lumind Local Signing`
- **应用回滚点**：`~/Applications/OpenLumind.app.bak-20261219-080104`
- **用户数据安全备份**：`~/openlumind-backups/pre-cutover-20261219-075448`
- **构建源提交**：`8a793bd369740296f8fd03effe92f15a55fb9f0b`（Phase 4-B2 默认桌面构建链切流至 `src-next/` -> `dist-next/`，旧补丁链与 `source-release/` 归档至 `design/archive/`）

## 2. Phase 0–4 交付总览

- **Phase 0**：Vite 8 + TS 6、`src-next/` 构建轨道与 556 条 Rust IPC 强类型生成校验、8787 网关客户端、微内核注册表/事件总线与 AST 架构边界门禁（`5576c56b` → `3ecda32a`）。
- **Phase 1**：宿主壳层、V3 视觉体系、macOS 原生材质回执（ADR-008）、Solar 3D WebP 图标与 Radix UI 全窗口设置页及微内核装配（`1e33954f` → `cddb1956`）。**现状：主体完成，本地化仍是空桩**（见下方勘误）。
- **Phase 2**：对话主链（五层安全门禁、证据账本、`termtask` 状态机、Wave3 上下文/压缩/重放、`ChatStore`、8 类防闪烁卡片、`ChatStreamView` 与 `chatOrchestrator`）及网页实机验收修复（`096f7155` → `18af6688`）。**现状：部分完成**（Agent 工具面 13/92）。
- **Phase 3 + UI-1/2/3**：Monaco 按需分包、xterm 终端、Git/Worktree、ADR-002 内嵌浏览器、ADR-003 模型注册表与 `AgentBar`、REA/工作流、收敛 `IDE`/`Desktop` 双模式并完成对照原版 7 张基准图视觉对齐的网页预览实拍（`8578bf93` → `59e6f7eb`）。**现状：代码已合入，未真机验收**。
- **Phase 4**：UI 细节与离线探活收口（`3f952e9a`）、默认桌面构建链切流与旧补丁链归档（`8a793bd3`）、Phase 4-C 数据备份与覆盖安装（后已回滚）、以及当时 Phase 4-D 状态文档收口。

## 3. 分支与卫生门禁收口（Phase 4-D 当时记录）

- 状态一致性与仓库卫生门禁全绿：`test_status_consistency.py` 2/2、`test_doc_links.py` 3/3、`test_repo_hygiene.py` 3/3。
- 当时记录为 `feat/frontend-pure-source` 快进合入本地 `dev` 并推送至 `origin/dev` 与 `origin/feat/frontend-pure-source`；`main` / `origin/main` 冻结于 `6dc2a70e`。**按现有本地引用核对见下方勘误；未联网 `fetch`，不代表远端实时。**
- 临时 worktree 与已合入的临时 `kettu/*` 本地分支已清理。

## 4. 审核基线勘误（2026-12-19，`feat/frontend-pure-source` @ `2e35dbbd`）

- **提交窗口（git 实测）**：`4a04d9ae..HEAD` **23 提交 / 7 合并**；`4fe64790..HEAD` **15 提交 / 7 合并**（UI-7A/B/C/D/E/F 六分支 + 总合并 + `d03ff244`、`1bcb1e16` 两处修复），`4a04d9ae..4fe64790` 8 提交为 UI-4A/B/C 与终端/Desktop 视觉修正。UI-4/UI-6/UI-7 此前无交接记录，已补入 [HANDOFF.md](HANDOFF.md)。
- **模式与菜单**：应用布局模式 **2 个**（`ide`/`desktop`，`michael-ide.ui-mode`；`Game` 已于 `6adee3b7` 移除）；对话框内执行方式菜单 **3 项**（`Ask`/`Agent`/`Plan`），不是布局模式；顶栏菜单按布局模式过滤（Desktop 隐藏 IDE 专用项，另增「连接远程机器…」「打开 Git」，侧栏切换文案不同）。
- **阶段完成度**：Phase 0 完成；**Phase 1 主体完成但 `app/firstFrame.ts` 的 `initLocale()`/`loadMonacoNls()` 是空函数，无 i18n 运行时与 Monaco 本地化，语言开关只持久化偏好（P1-7）**；**Phase 2 部分完成**：Agent 工具面 **13/92（14.1%）** 完整实现（`browser` 58 action 缺 38，78 工具未实现，`terminal`/`mcp`/`fs` 等存在名称错位）；**Phase 3 代码已合入但未真机验收**（全部证据为 Web 预览/隔离测试）；Phase 4 切流后已回滚，**禁止未经用户明确指令重新打包/重装/切流**，旧链已退役。
- **IPC 与 Agent 分列**：静态业务调用 `audit-next-ipc.mjs --json` 实测 **231/556（41.5%）**，较 P5-4 新增 1 条 `office_addin_status`（UI-7A `2dbf8638`），剩余 325；原生插件 6 包 18 方法 + 1 拖放事件。**Agent 工具面 13/92（14.1%）是独立口径，不得把 231/556 说成全产品覆盖。**
- **旧链归档实数**：`design/archive/legacy-frontend-patch/patches/` 实有 **23 个** `patch_*.py`、`scripts/` 实有 **14 个** `ol_*.js`；原 `prepare_dist.sh` 第 24 个补丁 `product/release/managed_bootstrap/patch_managed_models.py` 属 managed_bootstrap，未归档。`source-release/` 已归档。
- **UI-7 验证边界**：相关 4 个测试文件直跑 **39/39**（源码文本断言为主；审核与本组均实测）；**UI-7B（9 文件）与 UI-7C（14 文件）未新增测试文件、缺交互证据**；审核仅在 Web 预览对输入框执行方式菜单与「语气与压缩」弹层做有限点测，设置页/顶栏菜单/快捷键改键/Plan 执行按钮/工作台面板未逐个点测，Plan 执行需真实网关。**不得写成真机/全量交互验收通过。**
- **测试基线（实测/引用分开）**：`verify:next` 本组实测通过（`tsc` 0 错误、`verify:ipc` 556/556、`verify:arch` 275 文件 0 违规、`verify-next-build` OK）；`npm test` 4567 项、0 失败，审核在主仓（有 `dist-src`）为 4566 通过 / 1 跳过，本组无 `dist-src` 干净 worktree 实测 4565 通过 / 2 跳过（额外跳过需 `dist-src` 的 Vite 源码构建散文守卫）；`cargo test --locked --lib` 994/0/27 为审核引用（本组未重跑）。
- **离线门禁数字（实测与模拟分开）**：
  - 真实无旧 `product/app/dist` 的 `2e35dbbd` 工作树（本组隔离 worktree 实测）：**rc=0，104 文件，Python 1051/1051 + Node 19 = 1070/1070**；`recon/agent_runtime/test_runtime.py` **5/5**。
  - 物理残留旧 `product/app/dist` 环境（审核/隔离副本实测）：**rc=1，135 文件，Python 1074/1083 + Node 19 = 1093/1102，25 个唯一失败文件**（证据 `/tmp/ol-c-1797687511/baseline/run-with-old-dist.log`）。
  - 脚本模拟走无 dist 分支（物理仍有旧 dist）：**104 文件，Python 1053/1053 + Node 19 = 1072/1072**；差异 2 来自 `test_runtime.py` 因 `app/dist` 仍存在而跑 **7/7**（多 `rollback.mjs`、`rounds.mjs` 两组）。**原审计 1072/1072 是脚本模拟，真实无 dist 实测是 1070/1070。**
- **分支与授权**：`current.json` 的 `branch_freeze.approved_by` 记录 2026-12-18 用户明确授权解冻 `dev`、快进合入 `feat/skills-delivery-bundle` 并推送 `origin/dev`（main 仍冻结）；**当次授权不延续**。现有本地引用观测（未联网 `fetch`，不代表远端实时）：本地 `dev` 与本地跟踪 `origin/dev` 同为 `b46392ec`，已含 Phase 4 切流提交 `8a793bd3`、`3f952e9a`，但不含 `2e35dbbd`（HEAD 领先 `dev` 52 提交）；本地跟踪 `origin/feat/frontend-pure-source` 为 `901acaec`（HEAD 领先 31 提交）；`main` = 跟踪 `origin/main` = `6dc2a70e`。不宣称违规或远端实时；本轮未合并、未推送。
- **不预填并行修复**：以上仅记录 `2e35dbbd` 基线事实与审核引用；其他组未交付的修复不写入本文。本组只改文档，不改代码/测试/门禁阈值，未触碰用户数据、旧 dist 或远端。
