# OpenLumind — Mr. Day One 的完整复刻与本地化替代

OpenLumind 是以**旧源码为基座**、通过**逆向 mdo(0.14.31)** 补齐能力，在本目录构建的**完整本地化软件**：可脱离官方云端/客户端独立运行，使用自定义模型。

## 目录（项目根 = 本目录）
| 目录 | 角色 |
|---|---|
| `app/` | 客户端（Tauri + React，源自旧源码 `ide/`；`src`=前端、`src-tauri/src`=Rust 后端、`website/src`=官网/静态站） |
| `local_brain_gateway/` | 本地"大脑"服务（复刻服务端 `assemble_into`：提示词/工具/知识/design/子代理/预算）；客户端或替代 UI 指向它 |
| `openlumind_core/` | 能力覆盖注册表 + `CAPABILITY_MATRIX.md`（125 官方模块 V0–V3 进度主索引） |
| `recon/` | 逆向重建物（各模块 V2/V3 实现 + 测试，`recon/run_all.sh` 一键跑） |
| `docs/` `.reverse/` | 逆向报告、账本、假设、差分、数据字典 |
| `sources/` | 旧源码基线（gitignore；`app/` 已从此整合） |
| `scripts/` | 工具脚本（如 `point_app_to_local.py` 把客户端自定义模型指向本地网关） |

## 构建与运行
- 前端：`cd app && pnpm install && pnpm build:web`（产出 `website/public/app`）。
- 后端(Rust/Tauri)：需 Rust 工具链（`rustup`）；`cargo build --manifest-path app/src-tauri/Cargo.toml`（`tauri build` 需 `@tauri-apps/cli` 及 `src-tauri/binaries` 侧车）。
- 本地大脑：`./openlumind.sh` 或 `local_brain_gateway/run_local.sh`（默认 127.0.0.1:8787，接自定义模型）。
- 客户端接本地：`python3 scripts/point_app_to_local.py --apply`。

## 进度
见 `openlumind_core/CAPABILITY_MATRIX.md` 与 `docs/复刻进度总览.md`；逆向/验证见 `docs/模块缺口_状态与验证.md`。
