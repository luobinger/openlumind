# OpenLumind 架构专题目录（L2）

> 本目录存放**生效中与在研的专题架构设计**。历史逆向方案、早期迁移提案与已被取代的旧文档均已迁至 [`../archive/architecture_legacy/`](../archive/architecture_legacy/)。

## 生效中（`status: active`）

- [OpenLumind自定义模型模块设计.md](OpenLumind自定义模型模块设计.md)：自定义模型配置、本机 `0600` 凭据库（[ADR-003](../decisions/ADR-003_local-credential-vault-over-keychain.md)）与网关多协议转发架构。
- [OpenLumind浏览器桥.md](OpenLumind浏览器桥.md)：浏览器 MV3 扩展、`native_host.py` 与本地控制端口（`48630`）连接设计（应用内链接内置浏览见 [ADR-002](../decisions/ADR-002_native-wkwebview-embedded-browser.md)）。

## 在研草案（`status: draft`，待拍板落地）

- [agent-research-before-action.md](agent-research-before-action.md)：调研前置行为（Research-before-Action）v0.2 设计草案（顺序契约、调研三问门控、场景映射、子代理隔离与反模式防御，含第 6 节 4 项待拍板问题）。
- **内置可选模块：REA 逆向取证（方案 B，默认关闭 · 全能力 `hot-cold` · 三道安全护栏）**：
  - [rea-module-prd.md](rea-module-prd.md)：产品需求文档（PRD，含开关交互状态机、三大安全护栏、运行来源与验收标准）。
  - [rea-module-dev-guide.md](rea-module-dev-guide.md)：开发者架构与实现文档（`rea_module.rs` IPC 契约、`ol_rea_module.js` 与 `patch_rea_mcp_hooks.py`、崩溃/退出自愈与测试门禁）。
  - [rea-module-phase0-checklist.md](rea-module-phase0-checklist.md)：阶段 0 兼容性验证清单（P0-1 ~ P0-9 高风险协议、进程回收与混淆锚点验证项及实测记录表）。
