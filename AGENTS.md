# OpenLumind — 仓库级 Agent 工作指南

> 本文件面向所有进入本仓库的 AI Agent 与开发者。子目录 `product/app/AGENTS.md` 中的编码与测试铁律继续有效，本文件补充全仓级的权威入口、文档生命周期规则与交付硬边界。

## 一、权威入口顺序（读真相，不读旧历史）

遇到“当前架构 / 状态 / 数值 / 待办是什么”时，按以下优先级核实：

1. **源码与测试**（最高真相）：`product/app/src-tauri/`、`product/local_brain_gateway/`、`product/release/frontend/`、`product/tools/`
2. **状态单一事实源（SSOT）**：[`design/status/current.json`](design/status/current.json)、[`design/status/构建与运行状态.md`](design/status/构建与运行状态.md)
3. **总入口与产品合同**：[`INDEX.md`](INDEX.md)、[`PRODUCT.md`](PRODUCT.md)、[`design/development/10_OpenLumind_1.0.md`](design/development/10_OpenLumind_1.0.md)
4. **现行开发契约与运维手册**：[`design/development/README.md`](design/development/README.md)（01–10）、[`design/ops/`](design/ops/发布与回滚清单.md)

## 二、文档生命周期与禁读区规则

本仓库遵循**四层生命周期文档架构**：

- **L1 入口与事实源**：`README.md`、`AGENTS.md`、`INDEX.md`、`PRODUCT.md`、`design/status/current.json`（只放入口与机器可校验状态，不堆过程流水账）。
- **L2 现行规范**：`design/development/01..10`、`design/architecture/`（现行专题）与未来新增的 `design/decisions/ADR-*.md`（记录重大取舍，新决策 `Supersedes` 旧决策）。
- **L3 可执行手册**：`design/ops/`（构建、发布、回滚命令均可直接执行）。
- **L4 物理归档区（`design/archive/`）**：
  - **默认检索与分析必须跳过 `design/archive/`**，禁止把其中的旧架构、旧品牌（`michael-ide` / `code.mrday.one`）、旧数字或历史审计/缺口报告当作当前状态或待办。
  - 仅在用户明确要求追溯历史事故或演进背景时，才显式查阅归档区。
  - 一次性产出（审计报告、排查诊断、交接单、已完成提案）与旧 `session_log_*.md` 在任务收尾后应及时 `git mv` 进 `design/archive/`，**禁止堆放在代码目录根目录**。

## 三、构建、测试与交付硬边界

- **禁止未经用户明确指令自动重装应用**：不得擅自执行 `bash product/scripts/install_app.sh install` 覆盖 `~/Applications/OpenLumind.app`。
- **正式包前端真源**：正式安装包使用的是 `bash product/scripts/prepare_dist.sh` 从 `product/release/frontend-baseline.zip` + `product/release/frontend/` 生成的 `product/app/dist/`；修改发布前端行为时必须改 `product/release/frontend/` 与 `src-tauri/`，不能只改 `product/app/src/`（后者仅承载历史前端回归测试，`source-release/` 不进正式包）。
- **标准回归命令**：
  - 前端回归：`cd product/app && npm test`
  - 桌面壳 Rust 测试：`cd product/app/src-tauri && cargo test --locked --lib`
  - 自动化框架测试：`cd product/app/automation-framework && cargo test --locked --lib`
  - 离线全套门禁（含文档一致性、活跃文档 0 断链、仓库卫生、网关协议与 Schema 校验）：`bash product/recon/run_offline.sh`
  - 生成/校验 dist（不重装）：`bash product/scripts/prepare_dist.sh`
- **提交边界**：不得将本地保留的 `reverse-engineering/`、`.zcode-site.json`、临时产物或未授权目录纳入 git 提交；不得触碰用户 `~/.mrdayone/` 或 `~/.lumind`。
