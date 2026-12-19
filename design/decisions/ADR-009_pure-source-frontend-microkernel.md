---
status: active
verified_at: 2026-12-19
source_of_truth: product/app/src-next/
---

# ADR-009：纯源码 React 19 + 微内核前端架构替代构建产物补丁链

> **现状注记（2026-12-19）**：旧构建链已退役归档：归档 23 个 `patch_*.py` + 14 个 `ol_*.js`（原 `prepare_dist.sh` 调用的第 24 个 `product/release/managed_bootstrap/patch_managed_models.py` 属 managed_bootstrap，未归档）；当前默认发布链为 `src-next/` -> `dist-next/`。Phase 4-B2 切流并覆盖安装后因演示桩已回滚至上一版正式版，未重新切流；`Game` 模式已移除，当前只有 `ide`/`desktop` 两个布局模式，对话框执行方式菜单为 Ask/Agent/Plan 三项。下表「24 项」等为决策时口径。

## 背景与冲突

1. **旧构建链的维护瓶颈**：历史正式包前端曾基于 `product/release/frontend-baseline.zip` 解包后的混淆产物，通过 [`prepare_dist.sh`](../../design/archive/legacy-frontend-patch/prepare_dist.sh) 依次施加补丁脚本（归档 23 个 `patch_*.py`，另 1 个 managed_bootstrap 补丁；含 `ol_context_wave3.js`、`cards.js`、`window-material.js` 等）生成 `product/app/dist/`。该模式虽在过渡期保障了功能快速上线，但存在三类结构性缺陷：
   - 补丁锚点强依赖压缩混淆后的变量名与字节片段，跨版本升级或新增功能时易发生锚点漂移与隐性冲突；
   - 无法获得 TypeScript 编译期类型检查、IDE 跳转与模块级单元测试覆盖；
   - 业务逻辑、UI 视图、Tauri IPC 调用与 `:8787` 网关通信高度耦合，难以独立演进与隔离故障。
2. **双轨平滑演进诉求**：在彻底退役 `frontend-baseline.zip` + 补丁链之前，正式安装包（`~/Applications/OpenLumind.app`）必须持续保持可用，不能因重构中断日常交付；同时需要保证用户既有的 `localStorage` 键、SQLite 会话历史与 `~/.openlumind/` 运行态数据 100% 兼容，并在任意阶段支持零风险回退。

## 方案对比

| 方案 | 优点 | 缺点 | 结论 |
| :--- | :--- | :--- | :--- |
| **继续扩充 `prepare_dist.sh` 补丁链** | 无需重写现有界面，短期改造成本低 | 锚点脆弱、无静态类型检查、无法拆包与自动化边界治理，技术债持续滚雪球 | 否决 |
| **原地覆写 `product/app/src/` 并立即替换正式包** | 单目录推进 | 破坏现有 `npm test` 历史回归基线，且在全功能就绪前会导致正式包不可用 | 否决 |
| **双轨隔离纯源码微内核（`src-next/` + 阶段切流）** | 新旧构建轨道物理隔离；React 19 + TS 6 + Vite 8 + 微内核注册表 + AST 自动化门禁从 Phase 0 起即受机器校验；Phase 4 前随时可零风险回退 | 需维护短期双轨（至 Phase 4 切换完结） | **采用** |

## 决策

在独立功能分支 `feat/frontend-pure-source` 上建立 `product/app/src-next/` 纯源码前端体系，核心架构决策如下：

1. **技术栈与双轨物理隔离**：
   - 采用 **React 19 + TypeScript 6 + Vite 8 + Tailwind CSS v4 + Radix UI**，独立配置 `vite.next.config.ts`、`tsconfig.next.json` 与 `dist-next/` 输出目录，通过 `OPENLUMIND_FRONTEND_TRACK=next` 开关与 `npm run verify:next` 门禁与旧轨（`src/`、`release/frontend/`、`dist/`）完全隔离。
   - **零风险回退（历史）**：Phase 4 前旧轨默认仍走 `prepare_dist.sh`；Phase 4-B2 已切换默认构建链至 `src-next/` -> `dist-next/` 并归档旧链，当前回退以应用备份 `.bak-*` 与已回滚的正式版为准。切流后已回滚，未重新切流。
2. **四层单向依赖与 AST 自动化架构门禁**：
   - 强制划分 `app -> features -> core -> shared` 四层单向依赖（`workers` 仅可依赖 `core` 与 `shared`），禁止跨 `features/*` 直接相互引用、禁止循环依赖、禁止在白名单外直接导入 `@tauri-apps/*`，单文件上限 1200 行（自动生成文件除外）。
   - 由 [`verify-arch-boundaries.mjs`](../../product/app/scripts/verify-arch-boundaries.mjs) 基于 TypeScript Compiler AST 在每次 `npm run verify:next` 中强制校验。
3. **五大微内核贡献点注册表（[`contributions.ts`](../../product/app/src-next/core/registry/contributions.ts)）**：
   - UI 壳层与业务模块通过 `ContributionRegistries` 声明式注册与消费：`modes`（`ide` / `desktop`；`game` 已于 `6adee3b7` 移除）、`panels`（左/右/底三区）、`settingsTabs`、`cardRenderers`（正文结构化信息卡片）、`toolPresentations`（工具调用摘要与视图）。
4. **核心业务脱离 React 与高频流式态隔离**：
   - 556 条 Rust Tauri IPC 契约（[`manifest.generated.ts`](../../product/app/src-next/core/ipc/manifest.generated.ts)）、8787 网关 8 模块客户端（[`core/gateway/`](../../product/app/src-next/core/gateway/)）、事件总线（[`core/events/`](../../product/app/src-next/core/events/)）与状态存储逻辑全部保持纯 TypeScript，不依赖 React 运行时。
   - 流式输出、Token 增量与高频遥测态与低频配置态隔离，避免整树重渲染。
5. **舱壁隔离与资源生命周期管理**：
   - 关键面板、模式入口与卡片渲染器外层统一包裹 [`ErrorBoundary.tsx`](../../product/app/src-next/shared/ErrorBoundary.tsx) 实现故障舱壁隔离（单卡片或单面板崩溃不拖垮整窗）；
   - 所有事件订阅、定时器、流式控制器与外部句柄统一实现 [`disposable.ts`](../../product/app/src-next/shared/disposable.ts) 的 `Disposable` / `DisposableStore` 生命周期契约，卸载即确定性回收。
6. **Phase 4 退役与旧补丁文档归档策略**：
   - Phase 0–3 期间，`design/frontend-next/` 作为纯源码新前端的权威专题专区独立演进，旧补丁文档与 `release/frontend/` 继续服务旧轨维护；
   - 待 Phase 4 完成纯源码全量替换、实包验收并切流正式包后，统一将 `frontend-baseline.zip`、归档的 23 个 `patch_*.py`、14 个 `ol_*.js` 及对应旧前端文档按四层生命周期规范（`git mv`）迁入 `design/archive/` 并标记 `status: superseded`（已归档；第 24 个 `managed_bootstrap/patch_managed_models.py` 未归档）。

## 守卫与参考

- 专题文档专区：[`design/frontend-next/README.md`](../frontend-next/README.md)
- 架构与边界规范：[`design/frontend-next/architecture.md`](../frontend-next/architecture.md)
- IPC 与网关契约：[`design/frontend-next/contracts.md`](../frontend-next/contracts.md)
- 视觉与设计系统：[`design/frontend-next/design-system.md`](../frontend-next/design-system.md)
- 阶段门禁清单：[`design/frontend-next/phase-checklists.md`](../frontend-next/phase-checklists.md)
