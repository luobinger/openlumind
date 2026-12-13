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

- **产品基线**：**v1.2.0**（基于完整对齐的技术架构并合入调研前置行为双层驱动与主线程连搜隔离硬护栏，当前源码已完成路线 B1：`mdo 0.14.32` 前端基线换代与 Tier-1 IPC 收口，并叠加 B2 Wave 1–3：安全加固、终端/代理/AI 传输、网关自愈与模型生态、Code Map、桌面宿主上下文与浏览器会话隔离；二进制 `lumind-ide`，bundle id `ai.openlumind`）；实时已装包 SHA、回滚点、测试通过数与源码差集统一以单一事实源 [`design/status/current.json`](design/status/current.json) 与 [`design/status/HANDOFF.md`](design/status/HANDOFF.md) 为准。
- **最新里程碑**：
  - [插件页用户配置读取修复与应用内品牌图标](design/status/session_log_2026-12-12_插件页用户配置与品牌图标修复.md)（`fbdc58ef8c9fc3e05abd4a76bc5ed10317f94281` `--no-ff` 合入 `main` `8006ca42283f2b3f9b872fb2560296fee0515ccb`；只读 `plugin_user_config_read` 接通插件页 settings/agents/cc plugins，用户文案迁到 `~/.openlumind`，`/logo.png` 与 `assets/logo--*.png` 换 OL 透明 mark，空态显示「还没有插件。」；Rust `883/0`、npm `4056/0/2`、离线 `765/765` 全绿，已覆盖安装并真机复测）。
  - [Track 2 Rust 四断点补合（B01 / A02 / C01 / C02）](design/status/session_log_2026-12-12_Track2_Rust四断点补合.md)（`0efb0aa` `--no-ff` 合入 `main` `f58dce1`；Rust `880/0`、npm `4056/0/2`、离线 `764/764` 全绿，待下一步统一重装）。
  - [0.14.32 全量对齐收官与 T09 真机重装闭环](design/archive/sessions/session_log_2026-12-12_01432_全量对齐与T09重装.md)（`5717a9d` `--no-ff` 合入 `main`；T09 重建、覆盖安装 `~/Applications/OpenLumind.app` 与真机冒烟通过，92 工具 / 36 提示词模块 / 93 技能随包就绪）。
  - [P0 · OpenAI 兼容模型 Responses-first 修复与覆盖安装](design/archive/sessions/session_log_2026-12-11_P0_OpenAI兼容模型Responses-first修复与覆盖安装.md)（网关 `/v1/responses` 放行 `P.OPENAI`，chat 路由补齐 400/422 不支持回退）。
  - [路线 B2 · Wave 3 三轨合入 Final](design/archive/sessions/session_log_2026-12-11_路线B2_Wave3三轨合入_Final.md)（Code Map → 桌面宿主上下文 → 浏览器会话隔离按序合入；`prepare_dist.sh` 正式接入双轨冻结补丁）。
  - [路线 B2 · Wave 2 双轨合入 Final](design/archive/sessions/session_log_2026-12-11_路线B2_Wave2双轨合入_Final.md)（Rust 终端/代理/AI 传输 → 网关自愈与模型生态；整轮脱敏校验延后首片段、自动顾问需独立规划模型）。
  - [路线 B2 · Wave 1 双轨合入 Final](design/archive/sessions/session_log_2026-12-11_路线B2_Wave1双轨合入_Final.md)（安全加固与前端审批、网关中和、打码、损坏保护及 MCP 冻结重批 UI）。
  - [路线 B · Phase B1：0.14.32 前端基线换代与 Tier-1 IPC 收口](design/archive/sessions/session_log_2026-12-11_路线B1_0.14.32前端基线换代.md)（纯净 `0.14.32` 基线冻结、15 个前端补丁全重锚、`Info.plist` 修复与 15 条 Tier-1 IPC 实现，全量 6 道门禁 0 失败）。
  - [提示词工单补齐、工具补齐与覆盖安装](design/archive/sessions/session_log_2026-12-07_提示词补齐与旧文件归档.md)（`rule_leverage`、纠错纪律、5 个旧提示词归档，并与审计修复、`test_flow` / `workflow` 一起覆盖安装）。
  - [安全审计第一批六项高优先级缺陷修复](design/archive/sessions/session_log_2026-12-07_安全审计第一批六项缺陷修复.md)（只读路径拦截敏感 HOME 子目录、网关拒绝公网明文 HTTP、内置浏览器 URL 校验 fail-closed、会话加密禁明文回落、PTY 沙箱状态透传与告警、旧密钥迁移清理明文 `.bak`）。
  - 历史里程碑（含 [2026-12-07 核心安全门禁与沙箱整改闭环](design/archive/sessions/session_log_2026-12-07_核心安全门禁与沙箱整改闭环.md)、[2026-12-06 自定义模型上下文/价格与提示词/技能注入三项闭环](design/archive/sessions/session_log_2026-12-06_自定义模型上下文与提示词技能注入修复.md)、[2026-12-06 兼容桩补实与 87 工具收敛](design/archive/sessions/session_log_2026-12-06_兼容桩补实与87工具收敛覆盖安装.md)、[2026-12-06 内置可选 REA 逆向取证模块落地与合入 dev](design/archive/sessions/session_log_2026-12-06_内置可选REA逆向取证模块落地与合入dev.md)、[2026-12-06 调研前置行为双层驱动与主线程连搜硬护栏](design/archive/sessions/session_log_2026-12-06_调研前置行为与主线程连搜硬护栏.md)、[2026-12-05 SSRF/DocAgent 与内置浏览器闭环](design/archive/sessions/session_log_2026-12-05_交接清单SSRF与DocAgent补齐.md)）已统一归档至 [design/archive/sessions/](design/archive/README.md)。
  - 更多运行详情与历史快照请见 [`design/status/构建与运行状态.md`](design/status/构建与运行状态.md)、[`design/status/复刻进度总览.md`](design/status/复刻进度总览.md) 与 [历史归档索引](design/archive/README.md)；工作区全量文件清单见 [MANIFEST.md](MANIFEST.md)。
