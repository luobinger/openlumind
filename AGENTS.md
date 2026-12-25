# OpenLumind — 仓库级 Agent 工作指南

> **项目状态：已暂时封存（2026-12-25）**。不再继续开发、验收、安装或发布；任何 Agent 接手时请先读 [ARCHIVE.md](ARCHIVE.md) 与 [HANDOFF.md](design/status/HANDOFF.md)，未获用户明确指令不得复工改动代码、安装或推送。

> 本文件面向所有进入本仓库的 AI Agent 与开发者（工作区由多个 Agent 协同接力维护）。子目录 [`product/app/AGENTS.md`](product/app/AGENTS.md) 中的编码与测试铁律继续有效，本文件补充全仓权威入口、四层文档生命周期、多 Agent 无缝交接协议与交付硬边界。

## 一、接手工作区的 10 秒对齐顺序（多 Agent 无缝衔接）

任意 Agent 新进入或接手本工作区时，按以下固定顺序读取真相，避免重复踩坑或覆盖他人工作：

1. **源码与测试**（最高真相）：`product/app/src-next/`、`product/app/src-tauri/`、`product/local_brain_gateway/`、`product/recon/`、`product/tools/`（旧补丁链与 `source-release/` 已归档，见 L4）
2. **机器校验状态与即时交接看板**：[`design/status/current.json`](design/status/current.json) 与 [`design/status/HANDOFF.md`](design/status/HANDOFF.md)（第一时间核对**已装包 vs 源码差集**、当前分支、本地禁动/未提交目录、待用户拍板动作）
3. **总入口与产品合同**：[`INDEX.md`](INDEX.md)、[`PRODUCT.md`](PRODUCT.md)、[`design/development/10_OpenLumind_1.0.md`](design/development/10_OpenLumind_1.0.md)
4. **现行规范与架构决策**：[`design/development/README.md`](design/development/README.md)（01–15）、[`design/architecture/README.md`](design/architecture/README.md)、[`design/decisions/README.md`](design/decisions/README.md)（`ADR-*` 记录 WHY 与 `Supersedes` 关系）、[`design/ops/README.md`](design/ops/README.md)

## 二、文档生命周期与禁读区规则（四层架构）

- **L1 入口与事实源**：根级 `README.md`、`AGENTS.md`、`INDEX.md`、`PRODUCT.md` + `design/status/{current.json,HANDOFF.md,构建与运行状态.md}`（只放入口、机器可校验状态与交接看板，不堆过程流水账）。
- **L2 现行规范与决策**：`design/development/01..15`、`design/architecture/` 与 `design/decisions/ADR-*.md`（均带统一 YAML Frontmatter：`status` / `verified_at` / `source_of_truth`；若见 `status: superseded`，改读 `superseded_by`）。
- **L3 可执行手册**：`design/ops/`（构建、安装、校验、回滚命令均可直接复制执行）。
- **L4 物理归档区（`design/archive/`）**：
  - 根级 [`.rgignore`](.rgignore) 已默认屏蔽 `design/archive/` 与 `reverse-engineering/`；**默认检索与分析必须跳过归档区**，禁止将其中的旧架构、旧品牌（`michael-ide` / `code.mrday.one`）、旧计数或历史审计/缺口报告当作当前状态或待办。
  - 仅在用户明确要求追溯历史事故或演进背景时，才显式查阅 `design/archive/`。
  - 一次性产出（审计报告、排查诊断、交接单、已完成提案）与旧 `session_log_*.md` 在任务收尾后必须立即 `git mv` 进 `design/archive/`，**禁止堆放在代码目录根目录**。

## 三、多 Agent 协同与交接硬规则

- **动手前检查现场**：先看 `git status -s` 与 [`design/status/HANDOFF.md`](design/status/HANDOFF.md)；对工作区中既有未提交的本地保留或并行产物（如 `reverse-engineering/`、`.zcode-site.json`、`website/tutorial/*`），**禁止擅自删除、修改或纳入提交**。
- **分支交付**按 [07 分支、提交与交付流程](design/development/07_分支提交与交付流程.md) 执行。每份克隆运行一次 `python3 tools/git-hooks/install.py`，所有关联工作树共用门禁。短分支从 `dev` 拉出并合回 `dev`，获准后先单独推送 `dev`。`main` 仅接收另行授权、与目标远端当前 `dev` 整树一致的单笔发布快照。
- **严禁破坏性操作**：禁止未经确认执行 `git reset --hard`、`git checkout --` 丢弃他人未提交改动；不在未明确授权时删除分支或重写远端历史。
- **收尾必做交接更新**：完成重要功能、修复或归档后，必须同步更新 [`design/status/current.json`](design/status/current.json)、[`design/status/HANDOFF.md`](design/status/HANDOFF.md) 及最新里程碑日志（若修改了架构边界需新增/更新 `design/decisions/ADR-*.md`），跑通离线与相关单测后再结束回合。

## 四、构建、测试与交付硬边界

- **禁止未经用户明确指令自动重装应用**：不得擅自执行 `bash product/scripts/install_app.sh install` 覆盖 `~/Applications/OpenLumind.app`。
- **正式包前端真源**：正式安装包使用 `product/app/src-next/` 纯源码，经 `npm run verify:next` 与 `npm run build:next` 生成 `product/app/dist-next/`，由 `product/app/src-tauri/tauri.conf.json`（`frontendDist: ../dist-next`）与 `install_app.sh build` 打包；修改发布前端行为必须改 `product/app/src-next/` 与 `src-tauri/`，不能只改 `product/app/src/`（后者仅承载历史前端回归测试）。正式入口共用 `product/scripts/next_acceptance_gate.sh`：`product/scripts/next_acceptance.txt` 当前为 `pending`，`install_app.sh build/install`、`build:signed`、`build-signed.sh` 与默认 Tauri `beforeBuildCommand` 在任何副作用前拒绝；`verify`/`rollback` 可用，隔离 Next 配置检查用 `bash product/scripts/build_next_app.sh --dry-run`，静态预览端口 5176。旧补丁链（`prepare_dist.sh`、`frontend-baseline.zip`、`patch_*.py`、`ol_*.js`）与 `source-release/` 已退役并归档至 `design/archive/`，归档路径不参与构建。
- **标准回归命令**：
  - 前端回归：`cd product/app && npm test`
  - 纯源码前端门禁与构建：`cd product/app && npm run verify:next && npm run build:next`（输出 `dist-next/`，不重装）
  - 桌面壳 Rust 测试：`cd product/app/src-tauri && cargo test --locked --lib`
  - 自动化框架测试：`cd product/app/automation-framework && cargo test --locked --lib`
  - 离线全套门禁（含 SSOT 一致性、活跃文档 0 断链、Frontmatter 规范、仓库卫生、网关协议与 Schema 校验）：`bash product/recon/run_offline.sh`（旧 `product/app/dist` 已静态忽略，有无残留均选中同一纯源码批次；整合后下限 105 文件 / 1080 断言，历史基线见 `design/development/06_测试守卫与验收.md`）
- **提交与用户目录边界**：不得将 `reverse-engineering/`、`.zcode-site.json`、临时产物纳入 git 提交；不得触碰用户 `~/.mrdayone/` 或 `~/.lumind`。
