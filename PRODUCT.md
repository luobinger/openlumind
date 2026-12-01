# OpenLumind

要看、要装的是 `~/Applications/OpenLumind.app`。开发改它这条线上的壳和网关，界面用现在这份 `product/app/dist`，不把 `product/app/src` 编进去。Mr. Day One 出大版本只用来挑值得借鉴的，写进我们自己的包，不换它的安装包。

1.0 的范围在 [`design/development/10_OpenLumind_1.0.md`](design/development/10_OpenLumind_1.0.md)：打开、填模型、对话、搜索、退出。这五步在现在这个包里做，不在旧界面源码里做。

## 目录（项目根 = 本目录）

工作目录按内容性质分三区：**项目内容 / 设计内容 / 样本参考**。完整说明见 [`README.md`](README.md)。

| 目录 | 角色 |
|---|---|
| [`product/`](product/README.md) | **项目内容**：可运行产品与重建代码 |
| [`product/app/`](product/app) | 客户端。`dist/` 是现在这份界面；`src/` 是旧界面，不进默认打包；`src-tauri/src` 是现在这份壳 |
| [`product/local_brain_gateway/`](product/local_brain_gateway) | 本地「大脑」服务（复刻 `assemble_into`：提示词/工具/知识/design/子代理/预算） |
| [`product/recon/`](product/recon) | 逆向重建物与守卫测试，`run_all.sh` 一键跑 |
| [`product/openlumind_core/`](product/openlumind_core) | 能力覆盖注册表 + `CAPABILITY_MATRIX.md`（125 模块 V0–V3 主索引） |
| [`product/openlumind_browser/`](product/openlumind_browser) | 浏览器扩展 + native messaging 宿主 |
| [`product/scripts/`](product/scripts) | 构建/运维/取证工具 |
| [`product/docker/`](product/docker) | 网关镜像定义 |
| [`product/sources/`](product/sources) | 旧源码基线（gitignore；`app/` 已从此整合） |
| [`design/`](design/README.md) | **设计内容**：架构方案、逆向结论、运行手册、进度与交接、案例本 |
| [`design/casebook/`](design/casebook) | 逆向案例本：证据/假设/符号/时间线/云端资产 |
| `reference/installers/` | **样本参考**：官方 0.14.31 五个发行包（只读） |

## 构建与运行

- 要打开的包：`~/Applications/OpenLumind.app`。重打这一包用 `bash product/scripts/install_app.sh build`，它走现在这份 `product/app/dist`，不编 `product/app/src`。
- `bash build_app.sh` 和 `product/scripts/build_source_frontend.sh` 编的是旧界面。不要用来打要打开的包，也不要打开它们的产物。
- 现在这个包自带网关，占 `127.0.0.1:8787`。容器 `docker compose up -d local-brain` 和 `run_local.sh` 是另外起的网关，不是这个窗口在用的。

## 进度

见 [`product/openlumind_core/CAPABILITY_MATRIX.md`](product/openlumind_core/CAPABILITY_MATRIX.md) 与 [`design/status/复刻进度总览.md`](design/status/复刻进度总览.md)；逆向与验证见 [`design/status/模块缺口_状态与验证.md`](design/status/模块缺口_状态与验证.md)。
