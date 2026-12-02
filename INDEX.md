# OpenLumind 开发索引

现行要求见 [PRODUCT.md](PRODUCT.md) 和 [1.0 产品合同](design/development/10_OpenLumind_1.0.md)。正式开发、构建和验收使用 OpenLumind 自己的产品定义，不再对照旧参考、抓包记录或上游模块覆盖率。旧参考和逆向资料已迁出工作区；外部归档不属于构建输入。

| 负责人要找什么 | 入口 |
|---|---|
| 桌面窗口与安装 | [`product/scripts/install_app.sh`](product/scripts/install_app.sh)，正式安装路径 `~/Applications/OpenLumind.app` |
| 桌面命令、会话数据和子进程 | [`product/app/src-tauri`](product/app/src-tauri) |
| 客户端发布界面 | [`product/app/source-release`](product/app/source-release)，Vite 编出 `product/app/dist-release-source`，由 `tauri.release-source.conf.json` 打进正式包 |
| 网关、模型配置和运行资源 | [`product/local_brain_gateway`](product/local_brain_gateway)、[`product/server/knowledge`](product/server/knowledge) |
| 浏览器扩展与宿主 | [`product/openlumind_browser`](product/openlumind_browser) |
| 产品检查 | [`product/recon/run_offline.sh`](product/recon/run_offline.sh)、`product/app` 的 `npm test` |
| 发布工作流 | [Apple Silicon 打包](.github/workflows/ide-package.yml)、[离线检查](.github/workflows/recon-offline.yml) |

开发从现有安装包行为出发；`product/app/src` 是旧 UI，不能用它覆盖当前窗口。正式前端已由 `source-release` 源码接管；`product/release` 里的固定快照只作历史基线，不进发布链。实际迁移进展见[独立构建与归档](design/status/session_log_2026-12-02_独立构建与归档.md)和[源码接管正式发布](design/status/session_log_2026-12-03_源码接管正式发布.md)。打包前先验证受影响的运行路径；正式 `build` 只写构建目录，安装和回滚分开执行。

会话保留以前落盘的数据合同：[整轮恢复](design/status/session_log_2026-12-02_整轮会话恢复.md) 和 [对话本机链接](design/status/session_log_2026-12-02_对话链接与默认浏览器.md) 记录已装包验收。运行与架构资料入口见 [design/README.md](design/README.md)，工作区文件清单见 [MANIFEST.md](MANIFEST.md)。
