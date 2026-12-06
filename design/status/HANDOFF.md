# 多 Agent 协同交接看板（HANDOFF）

> **致任何新接入工作区的 Agent**：请在本看板 + `current.json` 用 10 秒对齐当前真相，**先确认下方“源码 vs 已装包差集”与“红线”，再开始动手**。

## 1. 当前工作区即时状态（Snapshot）

| 维度 | 当前真相 | 说明 |
| :--- | :--- | :--- |
| **当前分支与远端同步** | `dev` 与 `origin/dev` 同步；`main` 与 `origin/main` 已按发布快照同步到同一树（`v1.2.0` 核心安全门禁、PTY/沙箱整改闭环与真窗口实测） | 无待推送提交 |
| **已装应用（`~/Applications/OpenLumind.app`）** | 版本 **`1.2.0`**，`lumind-ide` **`34a2510c…`**（回滚点 `OpenLumind.app.bak-20261207-070903`） | 已重打包覆盖安装并完成验签与启动 `/health`（`tools: 87`, `tools_legacy_v3: 144`, `knowledge_chunks: 2046`, `managed: true`, `pid: 39058`）验证 |
| **源码 vs 已装包差集** | **已对齐（已覆盖安装）** | 2026-12-07 核心安全门禁、PTY/沙箱与离线门禁整改（G-1/T-0/T-1/T-2/T-3/T-4/I-1/D-2/D-3/D-5/D-6）均已打入当前已装 `~/Applications/OpenLumind.app` |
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

- [x] **核心安全门禁、沙箱边界与离线门禁整改闭环（2026-12-07）**：详见 [里程碑日志](session_log_2026-12-07_核心安全门禁与沙箱整改闭环.md)；已按用户拍板方案落地：① `product/release/frontend/patch_security_gates.py` + `src/main.js` 同步实现 `〔外部数据〕` fail-closed 打标、默认关闭 `_autoAllowSandboxEscape()`（T-0）、`auto` 档高危独立开闸（G-1）、`sandboxBroken` 透传与显式告警（T-2/T-3）；② Rust 侧新增 `sandbox::wrap_interactive` 为 `run_in_terminal`（`▶` / `sandbox: true`）PTY 套用写限域沙箱（T-1），拆分 `is_sandbox_broken` 与 `is_policy_denial`（T-2），并将 `marketplace_install` 与 `mcp::spawn_http_session` 接入 `net_guard`（T-4）；③ 补齐入口注入与 `/api/ide/assemble` HTTP 边界集成测试（D-6），消除全部 10 个 `(no verdict)` 统计黑洞并锁定 `run_offline.sh` 下限基线（106 文件 / 632 断言，D-2/D-3）；已完成 `install_app.sh build/install/verify`（`34a2510c…`，回滚点 `OpenLumind.app.bak-20261207-070903`）与启动 `/health` 冒烟。
- [x] **核心逻辑自审与复核（提示词注入 / 工具调用 / 门禁，2026-12-06 / 12-07 复核修订）**：审计报告 [harness_core_audit_2026-12-06.md](../archive/evidence/harness_core_audit_2026-12-06.md)（归档区，仅供追溯）。已核实的真实待修项：① **真源边界**：正式包前端 `product/app/dist/`（由 `product/release/frontend/` 组装）已与 `src/main.js` 分叉，后续安全整改必须落 `product/release/frontend/` 并同步 `src/` 回归；② **外部数据标记漏项（I-1）**：`src` 漏 `recall`/`remote`/`schedule`/`office_read`/`learndesign`，正式包 `dist` 还额外漏 `skill`/`readscreen`/`figma`/`uiclick`/`system`；③ **沙箱逃逸与 PTY 缺口（T-0/T-1/T-2/T-3/T-4）**：`_autoAllowSandboxEscape()` 默认恒 `true` 导致 `run_cmd` 遇写拦截后静默 `sandbox: false` 重跑（需拍板默认策略）；PTY 全程无沙箱；`looks_like_denial` 混淆 apply 失败与策略拒绝；`marketplace_install` 与 `mcp::spawn_http_session` 未走 `net_guard`；④ **门禁与前端提醒（G-1/G-2/第6节）**：默认 `auto` 档高危不问（需拍板）且两处注释与实现相反；后端 `local_crypto_key_lost` 已修好并有单测，但前端无调用点；⑤ **离线门禁统计（D-2/D-3）**：`run_offline.sh` 无基线下限断言，且包括 `test_brain.py`（实测 123 条）在内的 **10 个**文件显示 `(no verdict; rc=0)` 计为 0。以上均未改动产品代码。
- [x] **自定义模型上下文/价格修复、提示词与技能注入三项闭环与覆盖安装（2026-12-06）**：详见 [里程碑日志](session_log_2026-12-06_自定义模型上下文与提示词技能注入修复.md)；`ol_model_discovery.js` 补齐上下文提取、`models.py` 取消伪造 `reportedContext: 200000` 并持久化 `context`/`price`、`ol_model_store.js` 透传与清空支持、`ai.rs` 补传 `x-ide-loadable`、`prompt_graph_v3.py`/`prompt_modules.rs`/`prompt_graph.json` 对齐 0.14.31 聚合工具尾部触发器、`brain.py` 对齐 `read_skill` 技能清单门控；已完成 `install_app.sh build/install/verify`（`dfbc015f…`，回滚点 `OpenLumind.app.bak-20261206-200838`）与启动 `/health` 冒烟。
- [x] **4 条高频兼容桩补实、0.14.31 87 工具收敛、顶栏 REA 胶囊视觉对齐（方案 A）与覆盖安装（2026-12-06）**：详见 [归档日志](../archive/sessions/session_log_2026-12-06_兼容桩补实与87工具收敛覆盖安装.md)；`conversation_search`/`browser_pdf`/`app_icons`/`browser_user_status` 补实、`tools_01431.json` 87 工具收敛（-29.8% 线上传输体积）、顶栏 REA 胶囊视觉对齐 `.team-btn`（`rea-icon.png` + `逆向` + `12px` 间距），已完成 `install_app.sh build/install/verify`（`a6fc1b92…`）与启动 `/health` 冒烟。
- [x] **内置可选 REA 逆向取证模块落地、真窗口闭环验收、合入 `dev` 与正式包覆盖安装（2026-12-06）**：详见 [归档日志](../archive/sessions/session_log_2026-12-06_内置可选REA逆向取证模块落地与合入dev.md) 与 [ADR-006](../decisions/ADR-006_optional-rea-mcp-module.md)；已完成 `install_app.sh build/install/verify`（`ab70e1d0…`）与正式包启动 `/health` 冒烟，并同步远端 `origin/dev` 与 `origin/main` 发布快照。
- [x] **调研前置行为（Research-before-Action）双层驱动落地、Live 回放验证与 v1.2.0 发布安装（2026-12-06）**：设计文档 [agent-research-before-action.md](../architecture/agent-research-before-action.md) 已转 `active`，新增 [ADR-005](../decisions/ADR-005_research-before-action-and-tail-isolation.md) 与 [eval_research_before_action.py](../../product/tools/eval_research_before_action.py)（GLM 8/8、DeepSeek 7/8，反向门控 6/6、硬护栏 4/4）；并完成关于弹窗版本号自动同步 `1.2.0`、开发者 `luobinger`、会员 `Ultra` 修正；`OpenLumind.app` `v1.2.0`（`f658e624…`）已重打包覆盖安装并通过启动 `/health` 冒烟。
- [ ] 真窗口人工交互抽检（点击真实对话内公网链接在右侧子 `WKWebView` 内打开 + `⌘+Click` 跳系统默认 Chrome）。
- [ ] 全仓存量公开函数文档覆盖率提升（`doc_coverage_baseline.md` 当前基线 58.9%，随后续改到对应模块时按 DocAgent 流水线逐步提升）。
