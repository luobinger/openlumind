---
status: active
verified_at: 2026-12-19
source_of_truth: product/app/scripts/verify-arch-boundaries.mjs
---

# 纯源码微内核架构与边界规范

## 1. 四层单向依赖规则

`product/app/src-next/` 严格划分为四个核心层级与一个重型依赖隔离区（`workers/`），只允许自上而下单向引用：

```mermaid
flowchart LR
  app["app/ (应用装配与首帧)"] --> features["features/ (独立业务特性)"]
  app --> core["core/ (微内核与通信)"]
  app --> shared["shared/ (纯基础原语)"]
  app --> workers["workers/ (重型模块懒加载)"]
  features --> core
  features --> shared
  core --> shared
  workers --> core
  workers --> shared
```

| 层级 | 允许依赖的目标层 | 职责边界 |
| :--- | :--- | :--- |
| `app/` | `app`, `features`, `core`, `shared`, `workers` | 首帧启动（[`firstFrame.ts`](../../product/app/src-next/app/firstFrame.ts)）、窗口生命周期（[`windowLifecycle.ts`](../../product/app/src-next/app/windowLifecycle.ts)）、根组件装配（[`App.tsx`](../../product/app/src-next/app/App.tsx)） |
| `features/` | `features`（仅同 feature 内部）, `core`, `shared` | 独立业务域 UI 与状态，**严禁跨 feature 直接导入** |
| `core/` | `core`, `shared` | 微内核注册表、事件总线、556 条 Rust IPC SDK、8787 网关客户端、安全与存储兼容层（核心业务脱离 React） |
| `shared/` | `shared` | 无业务语义的通用原语：[`ErrorBoundary.tsx`](../../product/app/src-next/shared/ErrorBoundary.tsx)、[`disposable.ts`](../../product/app/src-next/shared/disposable.ts) |
| `workers/` | `workers`, `core`, `shared` | Monaco / xterm / Three / Office 等重型模块动态导入与 Worker 装配，不污染首屏 chunk |

## 2. 五条 AST 边界红线

[`verify-arch-boundaries.mjs`](../../product/app/scripts/verify-arch-boundaries.mjs) 基于 TypeScript Compiler AST 对 `src-next/` 全部源码执行静态扫描（`npm run verify:arch`），命中以下任一规则即阻断构建：

1. **`LAYER_DIRECTION`（逆向依赖禁止）**：如 `core/` 导入 `features/`、`shared/` 导入 `core/` 或 `workers/` 导入 `app/`，立即失败。
2. **`NO_CROSS_FEATURE_IMPORT`（跨 feature 直接导入禁止）**：`features/<A>/*` 禁止导入 `features/<B>/*`（`A !== B`）；跨模块协作必须通过 `core/events/` 事件总线或 `core/registry/` 贡献点中转。
3. **`CIRCULAR_DEPENDENCY`（零循环依赖）**：对模块依赖有向图执行 DFS 环检测，任何 `A -> ... -> A` 环路均判失败。
4. **`TAURI_IMPORT_BOUNDARY`（Tauri 原生导入白名单）**：仅允许以下 3 个文件直接导入 `@tauri-apps/*`，其余模块一律通过 `core/ipc/` 强类型通道调用：
   - `core/ipc/transport.ts`
   - `core/ipc/invoke.ts`
   - `app/windowLifecycle.ts`
5. **`MAX_FILE_LINES`（单文件行数上限）**：非 `*.generated.ts` 源码单文件不得超过 **1200 行**，倒逼按职责拆分子模块。

## 3. 五大微内核贡献点注册表

[`contributions.ts`](../../product/app/src-next/core/registry/contributions.ts) 与 [`registry.ts`](../../product/app/src-next/core/registry/registry.ts) 定义 `ContributionRegistries` 五大注册表，实现壳层与功能解耦：

| 注册表键 | 契约接口 | 典型用途 |
| :--- | :--- | :--- |
| `modes` | `ModeContribution` | 应用主模式（`ide` / `desktop`，已按 2026-12-19 产品决策收敛为双模式，移除 `Game` 模式）的布局槽位（`left`/`right`/`bottom`/`main`）与懒加载入口 |
| `panels` | `PanelContribution` | 左/右/底侧栏面板、显隐条件 `when()` 与懒加载组件 |
| `settingsTabs` | `SettingsTabContribution` | 设置页分组、搜索关键词索引与动态标签页 |
| `cardRenderers` | `CardRendererContribution` | 正文结构化信息卡片渲染器（按 `fenceType` 与 `priority` 匹配） |
| `toolPresentations` | `ToolPresentationContribution` | 工具调用卡片的摘要提取 `extractSummary` 与可选富视图 `renderView` |

> **布局模式 vs 执行方式菜单**：`modes` 注册表只注册 2 个布局模式（`ide` / `desktop`，`Game` 已移除）；对话框内的执行方式菜单另有 3 项（`Ask` / `Agent` / `Plan`，`features/chat/engine/executionMode.ts`）。`app/menus.ts` 的顶栏菜单项按当前布局模式的 `modes` 过滤，Desktop 会隐藏 IDE 专用项并增加「连接远程机器…」「打开 Git」等差异项。

## 4. 事件总线、舱壁隔离与资源回收

- **事件总线（[`eventBus.ts`](../../product/app/src-next/core/events/eventBus.ts)）**：提供类型化发布/订阅与高频流式态隔离通道；高频增量状态（Token 流、遥测进度）不写入全局低频配置上下文，避免 React 整树重渲染。
- **舱壁隔离（[`ErrorBoundary.tsx`](../../product/app/src-next/shared/ErrorBoundary.tsx)）**：模式入口、侧栏面板与单张正文信息卡片各自包裹独立 `ErrorBoundary`，局部异常时原地降级展示诊断信息并支持重试，不拖垮主窗口。
- **生命周期回收（[`disposable.ts`](../../product/app/src-next/shared/disposable.ts)）**：事件监听、IPC 订阅、定时器与流式 `AbortController` 统一接入 `Disposable` / `DisposableStore`，组件或模式卸载时确定性释放资源，杜绝泄漏与幽灵回调。
