# OpenLumind 开发索引

现行要求见 [PRODUCT.md](PRODUCT.md) 和 [1.0 产品合同](design/development/10_OpenLumind_1.0.md)。正式开发、构建和验收使用 OpenLumind 自己的产品定义，不再对照旧参考、抓包记录或上游模块覆盖率。旧参考和逆向资料已迁出工作区；外部归档不属于构建输入。

| 负责人要找什么 | 入口 |
|---|---|
| 桌面窗口与安装 | [`product/scripts/install_app.sh`](product/scripts/install_app.sh)，正式安装路径 `~/Applications/OpenLumind.app` |
| 桌面命令、会话数据和子进程 | [`product/app/src-tauri`](product/app/src-tauri) |
| 客户端发布界面 | `product/scripts/prepare_dist.sh` 从固定快照 materialize 出 `product/app/dist`，由默认 `tauri.conf.json` + `tauri.browser-bridge.conf.json` 打进正式包 |
| 网关、模型配置和运行资源 | [`product/local_brain_gateway`](product/local_brain_gateway)、[`product/server/knowledge`](product/server/knowledge) |
| 浏览器扩展与宿主 | [`product/openlumind_browser`](product/openlumind_browser) |
| 官网（新版 OpenLumind） | [`website/`](website/)（`openlumind-website`；`product/app/website/` 为历史测试夹具，不对外发布） |
| 产品检查 | [`product/recon/run_offline.sh`](product/recon/run_offline.sh)、`product/app` 的 `npm test` |
| 状态单一事实源 | [`design/status/current.json`](design/status/current.json)、[`design/status/构建与运行状态.md`](design/status/构建与运行状态.md) |
| 发布工作流 | [Apple Silicon 打包](.github/workflows/ide-package.yml)、[离线检查](.github/workflows/recon-offline.yml) |

开发从现有安装包行为出发；v1.0.0 基线是完整对齐 0.14.31、复刻完成度约 90% 的版本。主桌面 crate / 二进制已更名为 `lumind-ide` 并已覆盖安装。`product/app/src` 是旧 UI，`product/app/source-release` 是极简候选实现，都不覆盖当前窗口；正式前端由 `prepare_dist.sh` 从 `product/release` 固定快照生成。打包前先验证受影响的运行路径；正式 `build` 只写构建目录，安装和回滚分开执行。

界面基线校正与发布链恢复见 [界面基线校正](design/status/session_log_2026-12-03_界面基线校正.md)：v1.0.0 是完整对齐 0.14.31、约 90% 复刻完成度的界面，极简 `source-release` 前端的接管已撤销。

最近一轮 [交接清单闭环：统一 SSRF 防护、严格 Schema/ReDoS、DocAgent 与丢钥检测修复](design/status/session_log_2026-12-05_交接清单SSRF与DocAgent补齐.md)：新增统一客户端出网守卫 `net_guard.rs`（`PublicOnly`/`AllowLoopback` 分级、DNS resolve-then-pin + 禁代理绕过，覆盖 `net.rs`/`ai.rs`/`media_tools.rs`/`browser_parity.rs` 与两阶段 DNS rebinding 实测）、网关严格 Schema 未知字段拒收与 ReDoS 防护、跨会话 `MEMORY.md` 真实注入测试与 materialized `dist` 直验、DocAgent 五智能体流水线与全仓覆盖率基线（[doc_coverage_baseline.md](design/status/doc_coverage_baseline.md)）、`local_crypto.rs` `conversations.sqlite3` 丢钥检测修复，以及内置浏览器原生子 `WKWebView`（`embedded_browser.rs` + 双模 `Cmd+Click`/内置面板桥接，按要求暂未重装）；`npm test` 3982/3982、`cargo test --locked --lib` 722/0/19、`automation-framework` 94/0/13、离线 102 文件 / 451 项全绿，当前已装 `lumind-ide` `704c60fe…`（上一包 `89e1237c…`）。

此前一轮 [修复删除对话失败](design/status/session_log_2026-12-05_修复删除对话失败.md)：点击删除对话失败并提示没删掉（「移除」正常），根因是 0.14.31 前端调用的 `conversation_session_delete` 与 `conversation_deleted_sessions` 在 Rust 后端未实现/未注册，而「移除」仅改 `localStorage`。在 `conversation_store.rs` 新增墓碑表与这两个 Tauri 命令（事务内级联删除 5 张会话表、清理快照与备份并修正 `activeIdx`、阻断并发写回与旧镜像复活），在 `lib.rs` 注册并补充单测；`npm test` 3979/3979、`cargo test --lib` 695/0/19、离线 97 文件 / 435 项全绿，`install_app.sh build/install/verify` 已装 `1bd05002…`。

此前一轮 [密钥库与模型拉取修复](design/status/session_log_2026-12-04_密钥库与模型拉取修复.md)：存密钥报「Command secret_vault_set not found」是前端调用了从未注册的 5 个 Tauri 命令，被 `hc()` 错误映射成钥匙串故障；新增 `secret_vault.rs` 补齐命令（Keychain 存值 + 0600 索引存备注 + 打码输出）。编辑已有自定义模型后拉取报「密钥不对」是密钥框回填了 `••••••••（已保存）` 占位符被当 Bearer 发出去；打包源 `ol_model_discovery.js` 改为占位符走网关 `/v1/models`、由 `_probe_key` 回注册表取真 key 代发。全量验证后打包装包，见日志。

此前一轮 [全面审核修复与提示词去重](design/status/session_log_2026-12-04_全面审核修复与提示词去重.md)：完成桌面壳安全/生命周期加固（`openlumind_compat` 工作区校验、`ol_copy_image` 防注入、`files.rs` 悬空软链与敏感根目录黑名单、`assetProtocol` 移除 `$APPDATA/**`、`SqliteConnectOptions`、异步 IPC、原子 `0600` 主密钥）、本地大脑网关加固（CORS 白名单、`_probe_key`/SSRF/自环/MSE 先验签、`enforce_context_budget` 4 处修补、`build_brain` 校验 v3/技能并统一 `tools: 144`）、浏览器桥与发布脚本/CI 加固，以及跨模式提示词与技能去重（Agent/Plan/Subagent 按名去重、Chat 禁注 89 技能、IDE 辅助调用透传、`agent_core` 去重）；`npm test` 3974/3974、`cargo test` 688/0/19、离线 97 文件 / 435 项全绿，`install_app.sh build/install/verify` 已装 `170d0067…` 并清理旧备份与缓存。
此前一轮 [关闭主窗口隐藏到后台](design/status/session_log_2026-12-04_关闭到后台.md)：macOS 主窗口关闭改为 `prevent_close + hide`，Dock 点击恢复，Cmd+Q / 菜单退出才真正结束；副窗口仍销毁并回收 MCP 子进程。第一版漏了 `core:window:allow-hide`，关闭时弹 ACL 错误，已补权限并重打包；`npm test` 3973 通过 / 1 跳过，已装 `8721a64e…`。代码已合入 `main`（代码尖端 `5b7365d`；文档尖端以 `git log` 为准）。
此前一轮 [审核修复](design/status/session_log_2026-12-03_审核修复.md)：修掉 F-01 清理保护误判、F-03 两条消息绕过上下文预算、F-04 xAI Responses 形状错误、F-02 技能正文不进产物、F-05 Anthropic 与 v3 分叉、F-06 AppData 权限、F-07 外部 authorized_keys 脚本、F-08 网关 URL 子串误判，并把 Node / Rust 测试纳入 CI 与打包门禁；`npm test` 3966 通过 / 1 跳过，离线 432、Rust 681 全绿。
更早的 [全方位自审与修复](design/status/session_log_2026-12-03_全方位自审与修复.md)：`/health` 改报实际下发的工具表（144/142 双路实测）、上下文预算补齐 Responses 与 Anthropic 计量并加 413 硬线、技能库读写目录对齐（`local_skills` + `frozen_entry`）、`tool-catalog.js` 三处旧目录名、`writing.txt` 补回丢失的注释下限。
再早的 [提示词对齐与记忆补全](design/status/session_log_2026-12-03_提示词对齐与记忆补全.md)：提示层补上 writing / memory 与交付纪律，修复语义路由和下发工具表，说话风格统一到本地大脑一处。

再往前是 [装包验收](design/status/session_log_2026-12-03_装包验收.md)：重建的完整基线包已覆盖安装到 `~/Applications/OpenLumind.app`，五步回归在第 2 步错误文案修复（读 `detail || error`）后重打包的 `c55c84b4…` 上全过；模型菜单 `undefined` 空行改为在启动脚本里纠正网关 `/api/models` 的字段，重打包到 `387a0182…` 后真窗口确认只剩 4 条。

会话保留以前落盘的数据合同：[整轮恢复](design/status/session_log_2026-12-02_整轮会话恢复.md) 和 [对话本机链接](design/status/session_log_2026-12-02_对话链接与默认浏览器.md) 记录已装包验收。运行与架构资料入口见 [design/README.md](design/README.md)，工作区文件清单见 [MANIFEST.md](MANIFEST.md)。
