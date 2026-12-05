# OpenLumind 开发索引

> 现行要求以 [PRODUCT.md](PRODUCT.md)、[1.0 产品合同](design/development/10_OpenLumind_1.0.md) 与单一状态事实源 [current.json](design/status/current.json) 为准。  
> 历史会话日志、旧版上游文档、早期方案与已解决的审计报告已统一归档至 [design/archive/](design/archive/README.md)，**日常开发与 AI Agent 请勿以归档文件作为当前架构或待办依据**。

## 核心入口

| 要找什么 | 权威入口 |
| :--- | :--- |
| AI Agent 全仓工作规范 | [`AGENTS.md`](AGENTS.md)（权威入口顺序、多 Agent 无缝衔接、归档禁读、测试与不擅自重装硬边界） |
| 多 Agent 实时交接看板 | [`design/status/HANDOFF.md`](design/status/HANDOFF.md)（源码 vs 已装包差集、分支同步状态、禁动目录） |
| 架构决策记录（ADR） | [`design/decisions/`](design/decisions/README.md)（`ADR-001`..`ADR-004` 记录关键技术取舍与 `Supersedes` 关系） |
| 桌面窗口与构建脚本 | [`product/scripts/install_app.sh`](product/scripts/install_app.sh)（正式安装路径 `~/Applications/OpenLumind.app`；无明确指令不重装） |
| 桌面壳（Rust / Tauri v2） | [`product/app/src-tauri`](product/app/src-tauri)（二进制 `lumind-ide`，含 `net_guard.rs`、`embedded_browser.rs`、`local_crypto.rs`） |
| 发布前端打包与桥接层 | [`product/scripts/prepare_dist.sh`](product/scripts/prepare_dist.sh)、[`product/release/frontend/`](product/release/frontend/)（`product/app/src` 仅承载历史测试，`source-release` 不进正式包） |
| 本地大脑网关与运行语料 | [`product/local_brain_gateway`](product/local_brain_gateway)、[`product/server/prompts`](product/server/prompts)、[`product/server/knowledge`](product/server/knowledge) |
| 浏览器扩展与宿主 | [`product/openlumind_browser`](product/openlumind_browser) |
| DocAgent 文档流水线 | [`product/tools/doc_agent/`](product/tools/doc_agent/)、覆盖率基线 [`doc_coverage_baseline.md`](design/status/doc_coverage_baseline.md) |
| 官网（新版 OpenLumind） | [`website/`](website/)（`product/app/website/` 仅为历史测试夹具） |
| 回归测试与门禁 | [`product/recon/run_offline.sh`](product/recon/run_offline.sh)、`cd product/app && npm test`、`cd product/app/src-tauri && cargo test --locked --lib` |
| 状态单一事实源 | [`design/status/current.json`](design/status/current.json)、[`design/status/构建与运行状态.md`](design/status/构建与运行状态.md) |
| 开发文档集与运维清单 | [`design/README.md`](design/README.md)、[`design/development/README.md`](design/development/README.md)、[`design/ops/发布与回滚清单.md`](design/ops/发布与回滚清单.md) |
| 发布工作流 | [Apple Silicon 打包](.github/workflows/ide-package.yml)、[离线检查](.github/workflows/recon-offline.yml) |

## 当前基线与最新里程碑

- **产品基线**：v1.0.0（完整对齐 0.14.31 客户端技术架构，二进制 `lumind-ide`，bundle id `ai.openlumind`）；当前已装包 SHA-256 `704c60fe…`（上一包 `89e1237c…`）。
- **最新一轮** [交接清单闭环：统一 SSRF 防护、严格 Schema/ReDoS、DocAgent 与丢钥检测修复](design/status/session_log_2026-12-05_交接清单SSRF与DocAgent补齐.md)：新增统一客户端出网守卫 `net_guard.rs`（`PublicOnly`/`AllowLoopback` 分级、DNS resolve-then-pin + 禁代理绕过，覆盖 `net.rs`/`ai.rs`/`media_tools.rs`/`browser_parity.rs` 与两阶段 DNS rebinding 实测）、网关严格 Schema 未知字段拒收与 ReDoS 防护、跨会话 `MEMORY.md` 真实注入测试与 materialized `dist` 直验、DocAgent 五智能体流水线与全仓覆盖率基线（[doc_coverage_baseline.md](design/status/doc_coverage_baseline.md)）、`local_crypto.rs` `conversations.sqlite3` 丢钥检测修复，以及内置浏览器原生子 `WKWebView`（`embedded_browser.rs` + 双模 `Cmd+Click`/内置面板桥接，按要求暂未重装）；`npm test` 3982/3982、`cargo test --locked --lib` 722/0/19、`automation-framework` 94/0/13、离线 103 文件 / 454 项全绿。
- **前一里程碑** [0.14.31 全量技术对齐与客户端 IPC 补齐](design/status/session_log_2026-12-05_0.14.31全量技术对齐与IPC补齐.md)：完成记忆系统与核心区/Lockdown OS 沙箱、91 条 0.14.31 客户端技术 IPC 全量补齐（范围内 287/287，总注册 474+ 条）、MSE1 `eph` ECDSA P-384 双向认证、本地网关 87 工具合并目录与 `x-ide-loadable`、`automation-server` 隐私遮罩与 `app.*`/`screen.{ocr,pixels,template}` RPC 以及品牌/钥匙串隔离。

更早的阶段记录、历史会话日志与旧版上游文档请见 [历史归档索引](design/archive/README.md)；工作区全量文件清单见 [MANIFEST.md](MANIFEST.md)。
