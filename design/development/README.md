# OpenLumind 开发文档集（v1.2.0 基线）

> **项目状态：已暂时封存（2026-12-25）**。封存总览与经验沉淀见 [ARCHIVE.md](../../ARCHIVE.md)。
>
> 当前产品是 `~/Applications/OpenLumind.app`，基线版本 `1.2.0`（在完整对齐 0.14.31 的 v1.1.0 基础上合入调研前置行为双层驱动与可选 REA 取证模块；实时已装包 SHA 与工具/测试计数见 [current.json](../status/current.json) 与 [HANDOFF.md](../status/HANDOFF.md)，当前随包网关下发聚合工具 `tools: 92`，`tools_legacy_v3: 144`、`tools_v2: 142`）。正式前端为 `product/app/src-next/` 纯源码（`npm run build:next` 输出 `product/app/dist-next/`）；旧补丁链（`prepare_dist.sh`、`frontend-baseline.zip`、`patch_*.py`、`ol_*.js`）与极简 `source-release/` 已归档退役，不再参与构建。01–09 是各主题的设计与沿革，其中旧补丁链相关描述与命令为历史沿革；历史描述与 [10](10_OpenLumind_1.0.md)、[15 号文档的现状纠偏](15_前端纯源码化重构架构与开发指南.md) 或实际脚本冲突时，以 `current.json`、实际脚本和 [构建与运行状态](../status/构建与运行状态.md) 为准。旧逆向证据仅作外部归档，不作为构建/运行/开发输入。

## 阅读顺序

0. [架构决策记录 (ADR)](../decisions/README.md)：为什么选当前方案与边界取舍（新决策 `Supersedes` 旧决策）。
1. [01_架构与职责边界](01_架构与职责边界.md)：客户端、网关、侧车各自职责。
2. [02_源码基线与构建运行](02_源码基线与构建运行.md)：当前纯源码发布链（`src-next/` -> `dist-next/`）、旧补丁链归档说明与守卫。
3. [03_本地网关与模型控制面](03_本地网关与模型控制面.md)：网关职责与生命周期；正式完整前端的模型走网关代发。
4. [04_提示词工具知识注入](04_提示词工具知识注入.md)：提示词、工具、知识的真源与注入规则。
5. [05_客户端执行面与浏览器桥](05_客户端执行面与浏览器桥.md)：Tauri/Rust 本地能力、浏览器控制链、深链。
6. [06_测试守卫与验收](06_测试守卫与验收.md)：测试分层、变异验证、运行态验收。
7. [07_分支提交与交付流程](07_分支提交与交付流程.md)：分支、提交、合并、冻结包交付。
8. [08_安全边界与凭据](08_安全边界与凭据.md)：MSE、lc1、密钥、脱敏与同用户边界。
9. [09_补丁迁移与开发路线](09_补丁迁移与开发路线.md)：历史补丁迁移路线，已完成，仅作沿革。
10. [10_OpenLumind_1.0](10_OpenLumind_1.0.md)：1.0 范围、基线与五步完成情况。
11. [11_与MrDayOne的差距与对齐清单](11_与MrDayOne的差距与对齐清单.md)：按模块的差距盘点、状态分类与排序。
12. [12_工具逐个调用结果与test_flow_workflow搭建方案](12_工具逐个调用结果与test_flow_workflow搭建方案.md)：87 工具实测分布、剩余项结论，以及 `test_flow` / `workflow` 的完整搭建方案。
13. [13_提示词结构对照与完善清单](13_提示词结构对照与完善清单.md)：提示词图的结构级对照、缺口与本次补齐的四块（读人、图像、记忆类型、表扬边界）。
14. [14_交给执行Agent的完整工单](14_交给执行Agent的完整工单.md)：自包含的执行说明书，汇总工具与提示词的已完成项、未完成工单、验收命令和交接格式。
15. [15_前端纯源码化重构架构与开发指南](15_前端纯源码化重构架构与开发指南.md)：纯源码前端架构规范与阶段迁移指南（顶部含 2026-12-20 现状纠偏：第五批 AV63 本地隔离候选 b412d6ac（经 AS63/AU 24534679、AT 264ec501，合并基 91a91dbb）复核，历史 AP 68607622、AC/S 快照保留；旧链退役、切流回滚、阶段完成度与双模式口径）。

> 历史早期提案（含原 `11_开发期快速迭代_提案.md`）、旧架构草稿与过时会话日志均已迁至 [design/archive/](../archive/README.md)，不再作为现行开发输入。

## 总原则

- **当前包优先**：要打开的是 `~/Applications/OpenLumind.app`。新行为写进源码树（`product/app/src-next/`、`product/app/src-tauri/`、`product/local_brain_gateway/`、`product/server/`），不写进运行环境副本；旧补丁链与极简 `source-release/` 候选已归档，不进正式包。
- **独立开发**：以 OpenLumind 功能合同和回归用例定取舍，不对照上游；日常开发不读归档，正式前端来自 `product/app/src-next/` 纯源码构建的 `dist-next/`。
- **模型走网关注册表**：正式前端的模型由网关代发（原 workbuddy 模型，密钥存 0600 文件保险库）；极简 `source-release/` 的「窗口内填地址直连」不适用于正式包。搜索和网页访问由客户端出公网。
- **网关仍是本地服务**：提供知识、工具、模型注册表和本机能力；随包启动与回收，占 8787。
- **退出码就是结论**：没跑过的验证不能写成通过；守卫做变异验证；文档数字来自实测。
- **交付闭环**：源码绿 → 构建产物 → 安装态验证 → 运行态 smoke → 记录版本/哈希 → 可回滚。

## 当前关键事实

- 版本 `1.2.0`（实时 SHA/测试数见 [current.json](../status/current.json)）；标识 `ai.openlumind`；签名 `Lumind Local Signing`；安装路径 `~/Applications/OpenLumind.app`。
- 正式前端：`product/app/src-next/` 纯源码 → `npm run verify:next && npm run build:next` 生成 `product/app/dist-next/` → 默认 `tauri.conf.json`（`frontendDist: ../dist-next`）+ `tauri.browser-bridge.conf.json` 打包；旧补丁链（`prepare_dist.sh`、`frontend-baseline.zip`、23 个归档 `patch_*.py`、14 个归档 `ol_*.js`）与 `source-release/` 已归档至 `design/archive/` 退役，不再参与构建。
- 构建：`install_app.sh build` 调 `npm run verify:next` 与 `npm run build:next` 生成 `dist-next/`，再用默认配置 + 浏览器桥配置打包；`install`/`verify`/`rollback` 保留备份与验签闭环。正式 `build`/`install`、`build:signed`、`build-signed.sh` 与默认 Tauri `beforeBuildCommand` 共用 `product/scripts/next_acceptance_gate.sh`，`next_acceptance.txt` 当前为 `pending`，未验收前在任何副作用前拒绝；隔离 Next 配置检查用 `bash product/scripts/build_next_app.sh --dry-run`，静态预览端口 `127.0.0.1:5176`。**未经用户明确指令不得执行 `install` 重装**；当前已装包处于切流后回滚状态，以 `current.json` 为准。
- 本地网关：`127.0.0.1:8787`，随包 `openlumind-brain`；`/health` 为 `managed:true`。桌面版不依赖 Docker。
- 用户级配置：`~/.openlumind`；模型、会话在 Tauri AppData（`~/Library/Application Support/ai.openlumind`）。
- 浏览器控制桥：正式版 `127.0.0.1:48630`，凭据 `~/.openlumind/browser-bridge.token`，native host `ai.openlumind.browser`；隔离 Next 使用独立配置 `127.0.0.1:18630`、`~/.openlumind-next/.openlumind/browser-bridge.token`、`ai.openlumind.next.browser`（扩展副本 `product/openlumind_browser/extension-next/`，见 [05](05_客户端执行面与浏览器桥.md)）。
- 测试口径：`npm test`、`bash product/recon/run_offline.sh`（离线）、`install_app.sh verify`（安装包）。

## 文档维护

- 架构/职责变化：更新 01、03、04、05；涉及重大取舍或推翻既有方案时，在 [decisions/](../decisions/README.md) 新增/更新 `ADR-*.md` 并标明 `Supersedes`。
- 构建/发布链变化：更新 02，并同步 `design/status/构建与运行状态.md`。
- 测试入口/守卫变化：更新 06；安全边界变化更新 08（不夸大防护能力）；分支/交付规则更新 07。
- **状态单一事实源（SSOT）与每轮收尾**：
  - 所有易变状态（版本、已装包 SHA、回滚点、最新测试数）只在 [current.json](../status/current.json)、[HANDOFF.md](../status/HANDOFF.md)、[构建与运行状态.md](../status/构建与运行状态.md) 与当轮 `session_log_<日期>_<主题>.md` 中维护；`INDEX.md`、`design/README.md`、`复刻进度总览.md` 与 `10_OpenLumind_1.0.md` 统一指向单一事实源，**不重复手写易变短哈希**。
  - **防 `status/` 膨胀硬规则**：`design/status/` 最多保留最近 **2** 份主里程碑 `session_log_*.md`；写入新里程碑时必须把更早日志 `git mv` 进 `design/archive/sessions/`，并同步刷新 `HANDOFF.md` 与 `MANIFEST.md`。
