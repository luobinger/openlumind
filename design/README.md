# OpenLumind 设计与交付

当前产品范围见 [1.0 合同](development/10_OpenLumind_1.0.md)，开发与发布入口见 [仓库索引](../INDEX.md)，单一状态事实源见 [current.json](status/current.json)，即时交接看板与已装包/源码差集见 [HANDOFF.md](status/HANDOFF.md)，详细构建与运行基线见 [构建与运行状态](status/构建与运行状态.md)。

> 已装包 SHA、回滚点与最新测试数统一维护在 [current.json](status/current.json) 与 `status/` 下，本入口页不重复手写易变数值。截至 `2026-12-21` 的纯源码重构最新收口（`feat/frontend-pure-source` @ `81de02c1`、隔离 `OpenLumind Next.app` 验证包与独立性扫描门禁）请先看 [HANDOFF.md](status/HANDOFF.md)、[2026-12-21 里程碑日志](status/session_log_2026-12-21_独立化收口_隔离包构建与扫描门禁全链对齐.md) 与 [frontend-next/README.md](frontend-next/README.md)。

## 现行专题与开发手册

- [开发文档集](development/README.md)：01–15 完整开发契约（含统一 Frontmatter 状态标记）。
- [纯源码前端新架构专区](frontend-next/README.md)：`src-next/` 纯源码重构（React 19 + TS 6 + Vite 8 + 微内核）架构、契约、设计系统与阶段门禁。
- [Next 界面重构与验收计划（草案）](frontend-next/ui-refactor-plan.md)按旧 OL 对照安排双模式主窗口、会话、工作台、设置和原生交互的逐项验收。
- [架构决策记录 (ADR)](decisions/README.md)：`ADR-001`..`ADR-009` 记录关键取舍（SSRF 分级、原生子 WKWebView、本机凭据库、DocAgent 解耦、调研前置、可选 REA、运行证据、macOS 原生窗口透明、纯源码微内核前端）。
- [多 Agent 交接看板](status/HANDOFF.md)：当前分支 vs 已装包差集、本地禁动文件与接手三步检查。
- [自定义模型模块](architecture/OpenLumind自定义模型模块设计.md)：模型配置、本机 `0600` 凭据库与网关代发流程。
- [浏览器桥](architecture/OpenLumind浏览器桥.md)：扩展、native host 与桌面应用的连接。
- [内置浏览器与对话链接](development/05_客户端执行面与浏览器桥.md)：原生子 `WKWebView` 内置浏览与 `Cmd+Click`/`[↗]` 系统浏览器双模机制。
- [发布与回滚清单](ops/发布与回滚清单.md)：构建、安装、核对与回滚操作（以当前 `install_app.sh` 为准）。
- [文档覆盖率基线](status/doc_coverage_baseline.md)：DocAgent 全仓公开函数文档覆盖率扫描结果。

## 历史归档（不参与日常开发）

- [design/archive/](archive/README.md)：集中存放已过时的旧上游文档、历史会话日志、早期架构提案与验收取证，日常开发与 AI Agent 请勿将其当作当前状态。
