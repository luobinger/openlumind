# OpenLumind — Mr. Day One 的完整复刻与本地化替代

OpenLumind 是以**旧源码为基座**、通过**逆向 mdo(0.14.31)** 补齐能力，在本目录构建的**完整本地化软件**：可脱离官方云端/客户端独立运行，使用自定义模型。

## 目录（项目根 = 本目录）

工作目录按内容性质分三区：**项目内容 / 设计内容 / 样本参考**。完整说明见 [`README.md`](README.md)。

| 目录 | 角色 |
|---|---|
| [`product/`](product/README.md) | **项目内容**：可运行产品与重建代码 |
| [`product/app/`](product/app) | 客户端（Tauri + React，源自旧源码；`src`=前端、`src-tauri/src`=Rust 后端） |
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

- 前端：`cd product/app && pnpm install && pnpm build:web`。
- 后端(Rust/Tauri)：`bash build_app.sh`（需 Rust 工具链；`tauri build` 需 `@tauri-apps/cli` 与 `src-tauri/binaries` 侧车）。
- 本地大脑：`docker compose up -d local-brain`（推荐）或 `bash product/local_brain_gateway/run_local.sh`（127.0.0.1:8787）。
- 客户端接本地：`python3 product/scripts/point_app_to_local.py --apply`。

## 进度

见 [`product/openlumind_core/CAPABILITY_MATRIX.md`](product/openlumind_core/CAPABILITY_MATRIX.md) 与 [`design/status/复刻进度总览.md`](design/status/复刻进度总览.md)；逆向与验证见 [`design/status/模块缺口_状态与验证.md`](design/status/模块缺口_状态与验证.md)。
