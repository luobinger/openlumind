---
status: active
verified_at: 2026-12-19
source_of_truth: product/app/src-next/
---

# OpenLumind 纯源码前端新架构专区（`frontend-next`）

本专区是 OpenLumind 前端纯源码化重构（`product/app/src-next/`，分支 `feat/frontend-pure-source`）的独立权威文档集，配套决策记录见 [ADR-009](../decisions/ADR-009_pure-source-frontend-microkernel.md)。

> **物理隔离约定**：
> - 本专区**仅描述纯源码新轨**（`src-next/`、`vite.next.config.ts`、`tsconfig.next.json`、`dist-next/`）。
> - 旧轨产物（`product/release/frontend-baseline.zip`、`product/release/frontend/` 补丁链、`product/app/src/` 历史回归）在 Phase 4 切流完成前继续按既有文档维护，两者互不混写；待 Phase 4 验收切流后，旧补丁文档将统一迁入 [design/archive/](../archive/README.md)。
> - 已装包 SHA、回滚点等易变状态统一维护于 [current.json](../status/current.json)，本专区不重复手写。

## 专题导航

| 文档 | 核心内容 |
| :--- | :--- |
| [architecture.md](architecture.md) | 四层单向依赖、5 条 AST 边界红线、五大微内核注册表、事件总线、舱壁隔离与 `Disposable` 生命周期 |
| [contracts.md](contracts.md) | 556 条 Rust IPC 强类型生成与校验链、8787 网关 8 模块客户端（MSE / 断流续传 / `x-ide-aux`）、`localStorage` 与 SQLite 1:1 兼容契约 |
| [design-system.md](design-system.md) | 青绿/暖橘双色 Token 契约、V3 四套静奢阅读配色、macOS 原生材质回执门控（ADR-008）、首帧 `--ui-zoom`、8 类信息卡片与预览矩阵 |
| [phase-checklists.md](phase-checklists.md) | Phase 0–4 硬门禁、变异验证要求、`~/.openlumind/` 联调副本隔离规程、阶段异地备份与无损回退检查单 |
| [parity-gap-audit.md](parity-gap-audit.md) | 2026-12-19 真实桌面端接线审计：去重实接 IPC（46/556 → 78/556 → 142/556）、10 大模块状态与 P2 剩余清单 |

## 阶段状态（Phase 0–4）

| 阶段 | 目标范围 | 当前状态 | 关键基线 / 说明 |
| :--- | :--- | :--- | :--- |
| **Phase 0** | 骨架、工具链与自动化门禁（Vite 8 + TS 6、556 条 IPC 强类型、8787 网关客户端、微内核注册表/事件总线/AST 边界门禁） | **已完成** | `feat/frontend-pure-source` @ `a0678b20`；`npm run verify:next` 全绿 |
| **Phase 1** | 宿主壳层、V3 视觉体系、macOS 材质回执（ADR-008）、Solar 8 类卡片与 Radix UI 设置体系 | **已完成** | `feat/frontend-pure-source` @ `cddb1956`（`1e33954f` → `cddb1956`）；完成 macOS 壳层、3 模式工作台、V3 四套配色、3D WebP 图标、Radix 全窗口设置页与微内核装配；网页预览实测通过（亮/暗双主题、V3 四套配色、IDE/Desktop/Game 三模式、3D WebP 图标、全窗口设置页搜索/折叠/动态版本、既有 `localStorage` 键回读、0 控制台报错、0 横向溢出） |
| **Phase 2** | 对话主链、流式渲染、上下文压缩、记忆与工具呈现迁移 | **已完成** | `feat/frontend-pure-source` @ `18af6688`（`096f7155` → `18af6688`）：完成五层安全门禁、证据账本、`termtask` 状态机、Wave3 上下文/压缩/自动续写/重放、`ChatStore`、8 类防闪烁卡片、流式 `ChatStreamView`、`chatOrchestrator` 及 Kettu 网页实机流式验收与 5 处细节修复；123 文件 AST 架构校验 0 违规（556/556 IPC 契约）、5 大保命矩阵 21/21 全绿、本机 `~/.openlumind/` 只读副本零改动兼容验证（13 样本 / 0 报错） |
| **Phase 3** | 编辑器（Monaco 按需分包）、终端（xterm）、内置浏览器与 Desktop 模式迁入（已按 2026-12-19 产品决策收敛为 `IDE` / `Desktop` 双模式，移除 `Game` 模式） | **已完成** | `feat/frontend-pure-source` @ `59e6f7eb`（`8578bf93` → `59e6f7eb`）：完成 Monaco 按需分包、xterm 终端与 `termtask` 状态、Git/Worktree 面板、ADR-002 内嵌浏览器边界桥、ADR-003 模型注册表/弹窗与 `AgentBar`、REA 与声明式工作流运行器、IDE/Desktop 双模式收敛（移除 Game 模式）、P3-FIX 4 个 Bug 清零（`064dacf5`：预览崩溃、Tab 重叠、ModelDialog 触发、REA 浏览器回退），并对照原版 7 张基准图完成 UI-1/2/3（`edb1f14a`、`46b37b0f`、`59e6f7eb`）主壳层、44px 顶栏、3/2 列布局与侧栏、Monaco 主题、对话空态与圆角悬浮输入卡、设置 4 分组与亮/暗双缩略图预览卡及可折叠分组 1:1 视觉对齐并实拍验收 |
| **Phase 4** | 全量端到端验收、切流正式包 `install_app.sh`、旧补丁链与文档归档 | **整改中（P0-1~P0-5 与 P1-1~P1-5 已完成装配，待隔离真机重验）** | `~/Applications/OpenLumind.app` 已回滚至上一版可用正式版（`83258131…dee4f`）；路线 A 已在 `feat/frontend-pure-source` 上完成 P0 与 P1 全量功能模块总装配（实接去重 IPC `46/556` → `78/556` → **`142/556`**，零 `PlaceholderTab`，详见 [parity-gap-audit.md](parity-gap-audit.md)），待授权打包隔离 `OpenLumind Next.app` 完成真机闭环验收并经用户亲自试用点头后才允许重新切流 |
