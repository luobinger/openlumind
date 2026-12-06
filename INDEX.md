# OpenLumind 开发索引

> 现行要求以 [PRODUCT.md](PRODUCT.md)、[1.0 产品合同](design/development/10_OpenLumind_1.0.md) 与单一状态事实源 [current.json](design/status/current.json) 为准。  
> 历史会话日志、旧版上游文档、早期方案与已解决的审计报告已统一归档至 [design/archive/](design/archive/README.md)，**日常开发与 AI Agent 请勿以归档文件作为当前架构或待办依据**。

## 核心入口

| 要找什么 | 权威入口 |
| :--- | :--- |
| AI Agent 全仓工作规范 | [`AGENTS.md`](AGENTS.md)（权威入口顺序、多 Agent 无缝衔接、归档禁读、测试与不擅自重装硬边界） |
| 多 Agent 实时交接看板 | [`design/status/HANDOFF.md`](design/status/HANDOFF.md)（源码 vs 已装包差集、分支同步状态、禁动目录） |
| 架构决策记录（ADR） | [`design/decisions/`](design/decisions/README.md)（`ADR-001`..`ADR-006` 记录关键技术取舍与 `Supersedes` 关系） |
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

- **产品基线**：**v1.2.0**（基于完整对齐 0.14.31 的 v1.1.0 基线并合入调研前置行为双层驱动与主线程连搜隔离硬护栏，二进制 `lumind-ide`，bundle id `ai.openlumind`）；实时已装包 SHA、回滚点、测试通过数与源码差集统一以单一事实源 [`design/status/current.json`](design/status/current.json) 与 [`design/status/HANDOFF.md`](design/status/HANDOFF.md) 为准。
- **最新里程碑**：
  - [核心安全门禁、沙箱边界与离线门禁整改闭环](design/status/session_log_2026-12-07_核心安全门禁与沙箱整改闭环.md)（`dist` 与 `src` 同步实现外部数据 fail-closed、默认关闭静默沙箱逃逸、`auto` 档高危确认弹窗、`run_in_terminal` PTY 写限域沙箱、`net_guard` 补口及离线门禁下限锁定，完成真窗口实测）。
  - [自定义模型上下文/价格修复与提示词/技能注入三项闭环](design/status/session_log_2026-12-06_自定义模型上下文与提示词技能注入修复.md)（修复远程拉取丢失 `contexts`、取消网关伪造 `reportedContext: 200000` 并持久化用户 `context`/`price`；补齐 Rust `x-ide-loadable` 透传、v3 尾部触发器对齐 0.14.31 聚合工具名与 `read_skill` 技能清单门控）。
  - [兼容桩补实、0.14.31 87 工具收敛与覆盖安装](design/archive/sessions/session_log_2026-12-06_兼容桩补实与87工具收敛覆盖安装.md)（`conversation_search`/`browser_pdf`/`app_icons`/`browser_user_status` 迁出兼容桩补实；本地网关默认工具目录收敛至 0.14.31 87 聚合工具、线上传输体积降 29.8%、顶栏 REA 胶囊方案 A 对齐）。
  - 历史里程碑（含 [2026-12-06 内置可选 REA 逆向取证模块落地与合入 dev](design/archive/sessions/session_log_2026-12-06_内置可选REA逆向取证模块落地与合入dev.md)、[2026-12-06 调研前置行为双层驱动与主线程连搜硬护栏](design/archive/sessions/session_log_2026-12-06_调研前置行为与主线程连搜硬护栏.md)、[2026-12-05 SSRF/DocAgent 与内置浏览器闭环](design/archive/sessions/session_log_2026-12-05_交接清单SSRF与DocAgent补齐.md)）已统一归档至 [design/archive/sessions/](design/archive/README.md)。
  - 更多运行详情与历史快照请见 [`design/status/构建与运行状态.md`](design/status/构建与运行状态.md)、[`design/status/复刻进度总览.md`](design/status/复刻进度总览.md) 与 [历史归档索引](design/archive/README.md)；工作区全量文件清单见 [MANIFEST.md](MANIFEST.md)。
