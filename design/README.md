# OpenLumind 设计与交付

当前产品范围见 [1.0 合同](development/10_OpenLumind_1.0.md)，开发与发布入口见 [仓库索引](../INDEX.md)，单一状态事实源见 [current.json](status/current.json)，当前构建与运行状态见 [构建与运行状态](status/构建与运行状态.md)，最近一轮见 [交接清单闭环：统一 SSRF 防护、严格 Schema/ReDoS、DocAgent 与丢钥检测修复](status/session_log_2026-12-05_交接清单SSRF与DocAgent补齐.md)（已装 `lumind-ide` `704c60fe…`）。旧版本对照、抓包和取证仅归档，日常开发不读取。

- [模型模块](architecture/OpenLumind自定义模型模块设计.md)：模型配置、凭据与网关转发（正式完整前端走网关代发的模型注册表）。
- [本地网关](development/03_本地网关与模型控制面.md)：桌面壳和随包网关的职责。
- [浏览器桥](architecture/OpenLumind浏览器桥.md)：扩展、native host 和应用的连接。
- [会话恢复](status/session_log_2026-12-02_整轮会话恢复.md)：快照存取合同和已装包重启验收。
- [对话链接](status/session_log_2026-12-02_对话链接与默认浏览器.md)：本机网页由默认浏览器打开的合同。
- [发布与回滚](ops/发布与回滚清单.md)：安装、核对和回退。文档里较早的构建描述以当前 `install_app.sh` 为准。
