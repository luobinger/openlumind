# 多 Agent 协同交接看板（HANDOFF）

> **致任何新接入工作区的 Agent**：请在本看板 + `current.json` 用 10 秒对齐当前真相，**先确认下方“源码 vs 已装包差集”与“红线”，再开始动手**。

## 1. 当前工作区即时状态（Snapshot）

| 维度 | 当前真相 | 说明 |
| :--- | :--- | :--- |
| **当前分支与远端同步** | `dev` 与 `origin/dev` 同步（已合入调研前置行为双层驱动与 `plan_tail` 隔离硬护栏）；`main` 仍对齐 `v1.1.0` 发布快照 | 无待推送提交 |
| **已装应用（`~/Applications/OpenLumind.app`）** | 版本 **`1.1.0`**，`lumind-ide` **`3fa90164…`**（回滚点 `OpenLumind.app.bak-20261205-212046`） | 2026-12-05 覆盖安装并完成启动与 `/health` 验证 |
| **源码 vs 已装包差集** | **源码领先已装包** | 源码已新增：调研前置行为（Research-before-Action）三问硬门控、三档深度与反模式、调研结论落盘门槛，以及网关 `plan_tail` `min_calls`/`not_called` 主线程连搜隔离硬护栏（`research_isolation`）；待用户明确指令后再重打包安装进 `openlumind-brain` |
| **工作区本地非提交目录/文件（勿删勿提交）** | `reverse-engineering/`（~252 MB）、`.zcode-site.json`、`website/tutorial/*` | 属于用户本地保留或其它并行通道产出，严禁纳入 `git commit` 或覆盖清理 |

## 2. 新 Agent 接手标准动作（3 步）

1. **读真相（30 秒）**：依次读 [AGENTS.md](../../AGENTS.md) → [current.json](current.json) → 本文件 → 目标源码模块（`src-tauri/` / `local_brain_gateway/` / `release/frontend/` / `tools/`）。**切勿从 `design/archive/` 或 `reverse-engineering/` 读取当前架构或待办**。
2. **明确要改哪一层**：
   - 改发行窗口 UI/链接/启动行为 → 改 `product/release/frontend/` + `product/app/src-tauri/`，跑 `bash product/scripts/prepare_dist.sh`。
   - 只改 `product/app/src/` 不会进入正式包（它仅服务 `npm test` 回归）。
   - `product/app/source-release/` 不进正式包。
3. **收尾与交接闭环**：
   - 运行与改动面匹配的验证：`npm test`、`cargo test --locked --lib`、`bash product/recon/run_offline.sh`。
   - 同步更新 `design/status/current.json`、本文件 `HANDOFF.md` 与最新里程碑日志（`status/` 最多保留最近 2 份 `session_log_*.md`，超限顺手 `git mv` 进 `design/archive/sessions/`）。
   - **只有用户当轮明确下达指令**，才可执行 `install_app.sh install`、`git push` 或修改 `~/.openlumind/`（`~/.lumind` 与 `~/.mrdayone/` 为只读禁区）。

## 3. 进展与待用户指令动作

- [x] **调研前置行为（Research-before-Action）双层驱动落地（2026-12-06）**：设计文档 [agent-research-before-action.md](../architecture/agent-research-before-action.md) 已校准现状、定案 4 个开放问题并转为 `active`，同步补充 [ADR-005](../decisions/ADR-005_research-before-action-and-tail-isolation.md)；代码侧已完成 `agent_core`/`research_core`/`memory`/`collaboration_dispatch` 更新及 `plan_tail` 的 `min_calls`/`not_called` 主线程连搜隔离硬护栏（`research_isolation`），全量回归与离线门禁（103 文件 / 456 项）全绿。
- [ ] **待用户指令**：是否重打包重装 `~/Applications/OpenLumind.app`，让随包网关 `openlumind-brain` 带入最新提示词图与 `plan_tail` 护栏（当前暂未打包）。
- [ ] 真窗口人工交互抽检（点击真实对话内公网链接在右侧子 `WKWebView` 内打开 + `⌘+Click` 跳系统默认 Chrome）。
- [ ] 全仓存量公开函数文档覆盖率提升（`doc_coverage_baseline.md` 当前基线 58.9%，随后续改到对应模块时按 DocAgent 流水线逐步提升）。
