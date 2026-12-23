# OpenLumind 架构专题目录（L2）

> 本目录存放**生效中与在研的专题架构设计**。历史逆向方案、早期迁移提案与已被取代的旧文档均已迁至 [`../archive/architecture_legacy/`](../archive/architecture_legacy/)。

## 生效中（`status: active`）

- [OpenLumind自定义模型模块设计.md](OpenLumind自定义模型模块设计.md)：自定义模型配置、本机 `0600` 凭据库（[ADR-003](../decisions/ADR-003_local-credential-vault-over-keychain.md)）与网关多协议转发架构。
- [OpenLumind浏览器桥.md](OpenLumind浏览器桥.md)：浏览器 MV3 扩展、`native_host.py` 与本地控制端口（`48630`）连接设计（应用内链接内置浏览见 [ADR-002](../decisions/ADR-002_native-wkwebview-embedded-browser.md)）。
- [agent-research-before-action.md](agent-research-before-action.md)：调研前置行为（Research-before-Action）双层驱动设计（已落地，见 [ADR-005](../decisions/ADR-005_research-before-action-and-tail-isolation.md)）。
- **内置可选模块：REA 逆向取证（已合入 `dev` 并完成真窗口验收，见 [ADR-006](../decisions/ADR-006_optional-rea-mcp-module.md)）**：
  - [rea-module-prd.md](rea-module-prd.md)：产品需求文档（PRD，含默认关闭开关、三大安全护栏、运行来源与验收标准）。
  - [rea-module-dev-guide.md](rea-module-dev-guide.md)：开发者架构与实现文档（`rea_module.rs` IPC 契约、`ol_rea_module.js` 与 `patch_rea_mcp_hooks.py` 5 条唯一锚点、崩溃/退出自愈与测试门禁）。
  - [rea-module-phase0-checklist.md](rea-module-phase0-checklist.md)：阶段 0 兼容性验证清单（P0-1 ~ P0-9 全部实测 PASS 证据记录）。

## 在研草案（`status: draft`，待拍板落地）

- [Vetta 与 OpenLumind 智能能力对照](vetta-capability-comparison.md)和[融合方案](vetta-integration-plan.md)记录两端的能力差异、插件实验、验证标准和宿主切换条件。
- [OpenLumind 智能体开发手册](agent-runtime/README.md)：门控、协作、恢复与迁移的设计规格。按工单接手，先从正式聊天的行为基线开始。
