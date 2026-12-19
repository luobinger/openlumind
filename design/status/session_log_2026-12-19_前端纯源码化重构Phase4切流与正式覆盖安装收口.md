---
status: active
verified_at: 2026-12-19
source_of_truth: design/status/current.json
---

# 2026-12-19 前端纯源码化重构 Phase 4 切流与正式覆盖安装收口

> **状态纠偏（2026-12-19 晚）**：初次切流包 `42dfeb99…` 因真实桌面端仍含演示桩，**`~/Applications/OpenLumind.app` 已回滚至上一版可用正式版（`8325813198a5f13af40cc05024e4cf5b9c4ec0e56d51bca19e25bcbcdaddee4f`）**。路线 A 已装配至 P2-4。按同一脚本统计，P1 的 143/556 条业务静态调用增至 156/556。另增 4 个插件、16 种方法及 1 个核心拖放事件，详见 [接线审计](../frontend-next/parity-gap-audit.md)。工作台与原生开发分线记录如下。真机闭环验收和用户确认前不得重新切流。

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
- **Phase 1**：宿主壳层、V3 视觉体系、macOS 原生材质回执（ADR-008）、Solar 3D WebP 图标与 Radix UI 全窗口设置页及微内核装配（`1e33954f` → `cddb1956`）。
- **Phase 2**：对话主链（五层安全门禁、证据账本、`termtask` 状态机、Wave3 上下文/压缩/重放、`ChatStore`、8 类防闪烁卡片、`ChatStreamView` 与 `chatOrchestrator`）及网页实机验收修复（`096f7155` → `18af6688`）。
- **Phase 3 + UI-1/2/3**：Monaco 按需分包、xterm 终端、Git/Worktree、ADR-002 内嵌浏览器、ADR-003 模型注册表与 `AgentBar`、REA/工作流、收敛 `IDE`/`Desktop` 双模式并完成对照原版 7 张基准图 1:1 视觉对齐与实拍验收（`8578bf93` → `59e6f7eb`）。
- **Phase 4**：UI 细节与离线探活收口（`3f952e9a`）、默认桌面构建链切流与旧补丁链归档（`8a793bd3`）、Phase 4-C 数据备份与正式覆盖安装、以及本轮 Phase 4-D 状态文档收口、`dev` 快进合并与远端推送备份。

## 3. 分支与卫生门禁收口（Phase 4-D）

- 状态一致性与仓库卫生门禁全绿：`test_status_consistency.py` 2/2、`test_doc_links.py` 3/3、`test_repo_hygiene.py` 3/3。
- `feat/frontend-pure-source` 已无冲突快进合入本地 `dev`，并已推送至 `origin/dev` 与 `origin/feat/frontend-pure-source`；`main` / `origin/main` 继续冻结于 `6dc2a70e`。
- 临时 worktree 与已合入的临时 `kettu/*` 本地分支已全数清理，仅保留主仓 `/Users/luobinger/projects/10.openlumind`。
