# 多 Agent 协同交接看板（HANDOFF）

> **致任何新接入工作区的 Agent**：请在本看板 + `current.json` 用 10 秒对齐当前真相，**先确认下方“源码 vs 已装包差集”与“红线”，再开始动手**。

## 1. 当前工作区即时状态（Snapshot）

| 维度 | 当前真相 | 说明 |
| :--- | :--- | :--- |
| **当前分支与远端同步** | `dev` 与 `origin/dev` 同步；`main` 与 `origin/main` 已按发布快照同步到同一树（`v1.2.0` 自定义模型上下文/价格 + 提示词/技能注入闭环） | 无待推送提交 |
| **已装应用（`~/Applications/OpenLumind.app`）** | 版本 **`1.2.0`**，`lumind-ide` **`dfbc015f…`**（回滚点 `OpenLumind.app.bak-20261206-200838`） | 已重打包覆盖安装并完成验签与启动 `/health`（`tools: 87`, `tools_legacy_v3: 144`, `knowledge_chunks: 2046`, `managed: true`, `files: 1518`）验证 |
| **源码 vs 已装包差集** | **已对齐（已覆盖安装）** | 自定义模型上下文滑块与价格持久化修复、`ai.rs` 补传 `x-ide-loadable`、v3 尾部触发器对齐 0.14.31 聚合工具名与 `read_skill` 技能清单门控均已打入当前已装 `~/Applications/OpenLumind.app` |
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

- [x] **自定义模型上下文/价格修复、提示词与技能注入三项闭环与覆盖安装（2026-12-06）**：详见 [里程碑日志](session_log_2026-12-06_自定义模型上下文与提示词技能注入修复.md)；`ol_model_discovery.js` 补齐上下文提取、`models.py` 取消伪造 `reportedContext: 200000` 并持久化 `context`/`price`、`ol_model_store.js` 透传与清空支持、`ai.rs` 补传 `x-ide-loadable`、`prompt_graph_v3.py`/`prompt_modules.rs`/`prompt_graph.json` 对齐 0.14.31 聚合工具尾部触发器、`brain.py` 对齐 `read_skill` 技能清单门控；已完成 `install_app.sh build/install/verify`（`dfbc015f…`，回滚点 `OpenLumind.app.bak-20261206-200838`）与启动 `/health` 冒烟。
- [x] **4 条高频兼容桩补实、0.14.31 87 工具收敛、顶栏 REA 胶囊视觉对齐（方案 A）与覆盖安装（2026-12-06）**：详见 [里程碑日志](session_log_2026-12-06_兼容桩补实与87工具收敛覆盖安装.md)；`conversation_search`/`browser_pdf`/`app_icons`/`browser_user_status` 补实、`tools_01431.json` 87 工具收敛（-29.8% 线上传输体积）、顶栏 REA 胶囊视觉对齐 `.team-btn`（`rea-icon.png` + `逆向` + `12px` 间距），已完成 `install_app.sh build/install/verify`（`a6fc1b92…`）与启动 `/health` 冒烟。
- [x] **内置可选 REA 逆向取证模块落地、真窗口闭环验收、合入 `dev` 与正式包覆盖安装（2026-12-06）**：详见 [归档日志](../archive/sessions/session_log_2026-12-06_内置可选REA逆向取证模块落地与合入dev.md) 与 [ADR-006](../decisions/ADR-006_optional-rea-mcp-module.md)；已完成 `install_app.sh build/install/verify`（`ab70e1d0…`）与正式包启动 `/health` 冒烟，并同步远端 `origin/dev` 与 `origin/main` 发布快照。
- [x] **调研前置行为（Research-before-Action）双层驱动落地、Live 回放验证与 v1.2.0 发布安装（2026-12-06）**：设计文档 [agent-research-before-action.md](../architecture/agent-research-before-action.md) 已转 `active`，新增 [ADR-005](../decisions/ADR-005_research-before-action-and-tail-isolation.md) 与 [eval_research_before_action.py](../../product/tools/eval_research_before_action.py)（GLM 8/8、DeepSeek 7/8，反向门控 6/6、硬护栏 4/4）；并完成关于弹窗版本号自动同步 `1.2.0`、开发者 `luobinger`、会员 `Ultra` 修正；`OpenLumind.app` `v1.2.0`（`f658e624…`）已重打包覆盖安装并通过启动 `/health` 冒烟。
- [ ] 真窗口人工交互抽检（点击真实对话内公网链接在右侧子 `WKWebView` 内打开 + `⌘+Click` 跳系统默认 Chrome）。
- [ ] 全仓存量公开函数文档覆盖率提升（`doc_coverage_baseline.md` 当前基线 58.9%，随后续改到对应模块时按 DocAgent 流水线逐步提升）。
