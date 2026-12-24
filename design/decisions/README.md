# 架构决策记录（ADR — Architecture Decision Records）

本目录记录 OpenLumind 关键架构取舍的背景、方案对比、最终决策与边界约束，避免后续开发者或 AI Agent 重复踩坑或推翻既有权衡。

> 规则：
> - 新决策沿用 `ADR-NNN_<kebab-case>.md` 命名，并在 Frontmatter 中注明 `status: active` 与 `source_of_truth`。
> - 若未来新决策推翻旧决策，**不直接删旧历史**，而是新建 ADR 并标注 `Supersedes: ADR-NNN`，同时将旧 ADR 头部改为 `status: superseded` 或迁入 `design/archive/`。

## 现行决策目录

| 编号 | 决策主题 | 状态 | 核心结论 |
| :--- | :--- | :--- | :--- |
| [ADR-001](ADR-001_ssrf-tiered-egress-policy.md) | 客户端分级出网 SSRF 与 IP Pinning | active | `PublicOnly` 严封回环/私网/元数据；`AllowLoopback` 仅放行 `127/8` 与 `::1` 给本地服务，全链路先解析后 pin IP 并禁代理绕过 |
| [ADR-002](ADR-002_native-wkwebview-embedded-browser.md) | 原生子 WKWebView 内置浏览 + 双模外开 | active | 右侧面板挂载 `Window::add_child` 原生子 `WKWebView` 渲染，左键面板打开，`⌘+Click`/中键/`[↗]` 跳默认 Chrome（`Supersedes` 原镜像与纯外开单模方案） |
| [ADR-003](ADR-003_local-credential-vault-over-keychain.md) | 本机 0600 凭据库替代系统钥匙串 | active | PyInstaller onefile 每次解包进临时 `_MEIxxxx/` 导致钥匙串 ACL 失效；上游密钥统一存 `0600` 原子文件 `model-credentials.json` |
| [ADR-004](ADR-004_decoupled-doc-agent-and-lifecycle.md) | DocAgent 解耦流水线与四层文档生命周期 | active | 保持 `reviewer.txt` 低噪声（只报正确性/安全/性能），将 5 阶段 DocAgent 与文档同步门禁独立于 `product/tools/doc_agent/` |
| [ADR-005](ADR-005_research-before-action-and-tail-isolation.md) | 调研前置行为双层驱动与主线程连搜硬护栏 | active | `agent_core`/`research_core`/`memory` 落地三问硬门控、三档深度、反模式与落盘门槛；`plan_tail` 扩展 `min_calls`/`not_called`（保前缀缓存），主线程连搜 2 次自动硬插 `research_isolation` |
| [ADR-006](ADR-006_optional-rea-mcp-module.md) | 内置可选 REA 逆向取证模块 | active | 不内置 Node；默认关闭、开启即全能力 `hot-cold`（避开 256 工具上限）；`rea_module.rs` 托管安装/体检/退出+崩溃自愈；冻结前端 5 条唯一锚点补丁实现分级强制审批与同轮动态工具同步 |
| [ADR-007](ADR-007_agent-run-evidence.md) | Agent 运行证据、取消与中断恢复 | active | 候选分支按修订验收，回退后在原目录重跑原检查。提交、推送、PR 操作、保留工作树的退出、存技能只记日记，不作废证据。取消后核对在途操作，副作用未知时暂停写入、不自动重放。旧循环仍驱动模型轮次 |
| [ADR-008](ADR-008_macos-native-window-material.md) | macOS 原生窗口透明与宿主回执门控 | active | 仅 macOS 主窗口代码开启 `transparent` + `Effect::Sidebar`，只改 `NSVisualEffectView` 外观不碰 `NSWindow`，前端获正回执且未降透才开启透明外框，内容区/浮层/预览/壁纸/旧版保持实底 |
| [ADR-009](ADR-009_pure-source-frontend-microkernel.md) | 纯源码 React 19 + 微内核前端替代补丁链 | active | 在 `product/app/src-next/` 建立 React 19 + TS 6 + Vite 8 微内核纯源码双轨，强制四层单向依赖、5 大注册表、AST 边界门禁与 556 条 IPC 强类型契约，Phase 4 切流后归档旧补丁链 |
| [ADR-010](ADR-010_main-parity-noncommercial-ui.md) | 以 main 实机 1:1 复刻非商业 UI | active | 锁定 `main@6dc2a70e` 实机窗口为唯一外观基准，纯源码 React 重构壳层/设置/模型/对话并排除全部账号与商业入口，保留审批与凭据安全红线 |
