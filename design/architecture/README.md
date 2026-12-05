# OpenLumind 架构专题目录（L2）

> 本目录存放**生效中与在研的专题架构设计**。历史逆向方案、早期迁移提案与已被取代的旧文档均已迁至 [`../archive/architecture_legacy/`](../archive/architecture_legacy/)。

## 生效中（`status: active`）

- [OpenLumind自定义模型模块设计.md](OpenLumind自定义模型模块设计.md)：自定义模型配置、本机 `0600` 凭据库（[ADR-003](../decisions/ADR-003_local-credential-vault-over-keychain.md)）与网关多协议转发架构。
- [OpenLumind浏览器桥.md](OpenLumind浏览器桥.md)：浏览器 MV3 扩展、`native_host.py` 与本地控制端口（`48630`）连接设计（应用内链接内置浏览见 [ADR-002](../decisions/ADR-002_native-wkwebview-embedded-browser.md)）。

## 在研草案（`status: draft`，待拍板落地）

- [agent-research-before-action.md](agent-research-before-action.md)：调研前置行为（Research-before-Action）v0.2 设计草案（顺序契约、调研三问门控、场景映射、子代理隔离与反模式防御，含第 6 节 4 项待拍板问题）。
