# 多 Agent 协同交接看板（HANDOFF）

> **致任何新接入工作区的 Agent**：请在本看板 + `current.json` 用 10 秒对齐当前真相，**先确认下方“源码 vs 已装包差集”与“红线”，再开始动手**。

## 1. 当前工作区即时状态（Snapshot）

| 维度 | 当前真相 | 说明 |
| :--- | :--- | :--- |
| **当前分支与远端同步** | `dev` 与 `origin/dev` 同步；`main` 与 `origin/main` 已按发布快照同步到同一树（`v1.1.0`） | 无待推送提交 |
| **已装应用（`~/Applications/OpenLumind.app`）** | 版本 **`1.1.0`**，`lumind-ide` **`3fa90164…`**（回滚点 `OpenLumind.app.bak-20261205-212046`） | 已重打包覆盖安装并完成启动与 `/health`（`tools: 144`, `knowledge_chunks: 2046`, `managed: true`）验证 |
| **源码 vs 已装包差集** | **无差集（已对齐）** | 已装包已完整包含：统一 SSRF `net_guard.rs`、网关严格 Schema/ReDoS、DocAgent、`conversations.sqlite3` 丢钥检测修复，以及原生子 `WKWebView` 内置浏览器与双模外开 |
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

## 3. 明日计划与待用户指令动作

- [ ] **明日核心开发任务 — 调研前置行为（Research-before-Action）落地**：设计草案已归位到 [design/architecture/agent-research-before-action.md](../architecture/agent-research-before-action.md)（`status: draft`）。动手前须与用户拍板第 6 节 4 个开放问题，同时第 4 节「实现现状」需对齐两项最新事实（`product/tools/doc_agent/` 独立流水线已落地、`MICHAEL_DESIGN_TRIGGER_DIAGNOSIS.md` 已归档至 `design/archive/upstream_michael_docs/`）；净新增为 3.2 调研三问门控、3.4.1 子代理成本隔离、3.5 反模式防御规则及行为验收测试，完成后将该文档转为 `active` 并补充 `ADR-005`。
- [ ] 真窗口人工交互抽检（点击真实对话内公网链接在右侧子 `WKWebView` 内打开 + `⌘+Click` 跳系统默认 Chrome）。
- [ ] 全仓存量公开函数文档覆盖率提升（`doc_coverage_baseline.md` 当前基线 58.9%，随后续改到对应模块时按 DocAgent 流水线逐步提升）。
