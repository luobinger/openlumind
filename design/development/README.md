# OpenLumind 开发文档集（v1.0.0 基线）

> 当前产品是 `~/Applications/OpenLumind.app`，版本 `1.0.0`。正式前端已由 `product/app/source-release` 源码接管，固定快照退出发布链。01–09 是各主题的设计与沿革，历史描述与 [10](10_OpenLumind_1.0.md) 或实际脚本冲突时，以 10、实际脚本和 [构建与运行状态](../status/构建与运行状态.md) 为准。旧逆向证据仅作外部归档，不作为构建/运行/开发输入。

## 阅读顺序

1. [01_架构与职责边界](01_架构与职责边界.md)：客户端、网关、侧车各自职责。
2. [02_源码基线与构建运行](02_源码基线与构建运行.md)：当前发布链、源码前端来源、守卫。
3. [03_本地网关与模型控制面](03_本地网关与模型控制面.md)：网关职责与生命周期；注意当前正式窗口是客户端直连模型，网关代发是历史设计。
4. [04_提示词工具知识注入](04_提示词工具知识注入.md)：提示词、工具、知识的真源与注入规则。
5. [05_客户端执行面与浏览器桥](05_客户端执行面与浏览器桥.md)：Tauri/Rust 本地能力、浏览器控制链、深链。
6. [06_测试守卫与验收](06_测试守卫与验收.md)：测试分层、变异验证、运行态验收。
7. [07_分支提交与交付流程](07_分支提交与交付流程.md)：分支、提交、合并、冻结包交付。
8. [08_安全边界与凭据](08_安全边界与凭据.md)：MSE、lc1、密钥、脱敏与同用户边界。
9. [09_补丁迁移与开发路线](09_补丁迁移与开发路线.md)：历史补丁迁移路线，已完成，仅作沿革。
10. [10_OpenLumind_1.0](10_OpenLumind_1.0.md)：1.0 范围、基线与五步完成情况。
11. [11_开发期快速迭代（提案）](11_开发期快速迭代_提案.md)：网关源码直跑、静态预览与正式验收的区别。

## 总原则

- **当前包优先**：要打开的是 `~/Applications/OpenLumind.app`。新行为写进源码树（`source-release`、`src-tauri`、`local_brain_gateway`、`server`），不写进运行环境副本。
- **独立开发**：以 OpenLumind 功能合同和回归用例定取舍，不对照上游；发布不依赖旧源码快照或归档。
- **客户端直连模型**：模型地址、密钥、模型名由用户在窗口里填，客户端直连；密钥只存本机。搜索和网页访问由客户端出公网。
- **网关仍是本地服务**：提供知识、工具、模型注册表和本机能力；随包启动与回收，占 8787。
- **退出码就是结论**：没跑过的验证不能写成通过；守卫做变异验证；文档数字来自实测。
- **交付闭环**：源码绿 → 构建产物 → 安装态验证 → 运行态 smoke → 记录版本/哈希 → 可回滚。

## 当前关键事实

- 版本 `1.0.0`；标识 `ai.openlumind`；签名 `Lumind Local Signing`；安装路径 `~/Applications/OpenLumind.app`。
- 正式前端：`product/app/source-release` → Vite 编出 `product/app/dist-release-source` → `tauri.release-source.conf.json` 的 `frontendDist`；固定快照 `product/release/frontend-baseline.zip` 只作历史基线。
- 构建：`install_app.sh build` 从源码编前端、用 release-source 配置打包；`install`/`verify`/`rollback` 保留备份与验签闭环。
- 本地网关：`127.0.0.1:8787`，随包 `openlumind-brain`；`/health` 为 `managed:true`。桌面版不依赖 Docker。
- 用户级配置：`~/.openlumind`；模型、会话在 Tauri AppData（`~/Library/Application Support/ai.openlumind`）。
- 浏览器控制桥：`127.0.0.1:48630`，凭据 `~/.openlumind/browser-bridge.token`，native host `ai.openlumind.browser`。
- 测试口径：`npm test`、`bash product/recon/run_offline.sh`（离线）、`install_app.sh verify`（安装包）。

## 文档维护

- 架构/职责变化：更新 01、03、04、05。
- 构建/发布链变化：更新 02，并同步 `design/status/构建与运行状态.md`。
- 测试入口/守卫变化：更新 06。
- 分支/交付规则变化：更新 07。
- 安全边界变化：更新 08，不夸大防护能力。
- 1.0 范围、五步完成情况与当前基线：更新 10 和 `design/status/构建与运行状态.md`。
- 每轮收尾：写 `design/status/session_log_<日期>_<主题>.md`，更新 `INDEX.md` 与 `复刻进度总览.md` 入口，重跑 MANIFEST，按主题提交。
