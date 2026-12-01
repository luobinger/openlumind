# OpenLumind 开发文档集

> 目标：把项目从“老源码 + 官方 dist + 逆向补丁”的复刻混合态，推进到“源码基线可构建、控制面可验证、交付可回滚”的可开发状态。
> 本目录是开发真源文档；运行产物、逆向证据、进度状态分别仍在 `product/`、`design/reverse|casebook/`、`design/status/`。

## 阅读顺序

1. [01_架构与职责边界](01_架构与职责边界.md)：先定客户端、网关、逆向证据、官方样本各自负责什么。
2. [02_源码基线与构建运行](02_源码基线与构建运行.md)：当前两条构建轨道、源码构建入口、发布链限制。
3. [03_本地网关与模型控制面](03_本地网关与模型控制面.md)：为什么模型请求默认走网关，网关生命周期与契约。
4. [04_提示词工具知识注入](04_提示词工具知识注入.md)：提示词装配、工具可见性、知识 RAG 的真源与注入规则。
5. [05_客户端执行面与浏览器桥](05_客户端执行面与浏览器桥.md)：Tauri/Rust 本地能力、浏览器控制链、深链。
6. [06_测试守卫与验收](06_测试守卫与验收.md)：测试分层、变异验证、运行态 smoke、UI 验收缺口。
7. [07_分支提交与交付流程](07_分支提交与交付流程.md)：main/短分支/长期 feat 分支、提交、合并、冻结包交付。
8. [08_安全边界与凭据](08_安全边界与凭据.md)：MSE、lc1、浏览器 token、上游密钥、脱敏与同用户边界。
9. [09_补丁迁移与开发路线](09_补丁迁移与开发路线.md)：dist 补丁清单、源码迁移优先级、里程碑。
10. [10_OpenLumind_1.0](10_OpenLumind_1.0.md)：1.0 的范围、基线和顺序。和 09 的「先对齐再开发」冲突时以 10 为准。

## 总原则

- **源码真源优先**：后续功能开发应落在 `product/app/src`、`product/app/src-tauri/src`、`product/local_brain_gateway`、`product/server` 等可维护源码上。
- **官方 dist 是参照，不是长期真源**：0.14.31 官方前端用于行为对照和验收 oracle；补丁必须可解释、可校验、可迁移。
- **网关是模型控制面**：提示词、工具表、知识、协议适配、密钥处理默认集中在本地网关。
- **客户端是本地执行面**：文件、命令、窗口、浏览器、Keychain 等本地能力由 Tauri/Rust 执行。
- **退出码就是结论**：没跑过的验证不能写成通过；守卫要做变异验证；文档数字必须来自实测。
- **交付闭环**：源码绿 → 构建产物 → 安装态验证 → 运行态 smoke → 记录哈希/版本 → 可回滚。

## 当前关键事实

- 运行前端配置：`product/app/src-tauri/tauri.conf.json` 的 `frontendDist="../dist"`，`beforeBuildCommand=""`。
- 官方 dist 发布链：`product/scripts/prepare_dist.sh` + `product/scripts/install_app.sh build`。
- 源码前端交换：`product/scripts/build_source_frontend.sh`，会把官方 bundle 备份到 `app/dist-official-bundle`。
- 当前限制：`install_app.sh build` 会调用 `prepare_dist.sh`，而后者校验官方 dist 特有资产；源码构建产物尚未正式接入冻结发布链。
- 本地网关：`127.0.0.1:8787`；App 默认托管随包侧车 `openlumind-brain`，开发者可用 `OPENLUMIND_EXTERNAL_GATEWAY=1` 外部网关。
- 浏览器控制桥：`127.0.0.1:48630`，共享凭据 `~/.mrdayone/browser-bridge.token`，native host `ai.openlumind.browser`。
- 测试口径：Rust `cargo test --offline --lib`；前端 `npm test`；离线 recon `bash product/recon/run_offline.sh`；全量 recon `bash product/recon/run_all.sh` 依赖运行态环境。

## 文档维护

- 架构/职责变化：更新 01、03、04、05。
- 构建脚本变化：更新 02，并同步 `design/status/构建与运行状态.md`。
- 测试入口/守卫变化：更新 06。
- 分支/交付规则变化：更新 07。
- 安全边界变化：更新 08，不得夸大防护能力。
- 补丁迁移进度：更新 09，并在 `design/status/复刻进度总览.md` 留入口。
- 1.0 范围、基线提交号、五步完成情况：更新 10。基线提交落地后把提交号写进 10，不要改写成「当前工作区」。