# OpenLumind 开发索引

> 现行要求以 [PRODUCT.md](PRODUCT.md)、[1.0 产品合同](design/development/10_OpenLumind_1.0.md) 与单一状态事实源 [current.json](design/status/current.json) 为准。  
> 历史会话日志、旧版上游文档、早期方案与已解决的审计报告已统一归档至 [design/archive/](design/archive/README.md)，**日常开发与 AI Agent 请勿以归档文件作为当前架构或待办依据**。

## 核心入口

| 要找什么 | 权威入口 |
| :--- | :--- |
| AI Agent 全仓工作规范 | [`AGENTS.md`](AGENTS.md)（权威入口顺序、多 Agent 无缝衔接、归档禁读、测试与不擅自重装硬边界） |
| 多 Agent 实时交接看板 | [`design/status/HANDOFF.md`](design/status/HANDOFF.md)（源码 vs 已装包差集、分支同步状态、禁动目录） |
| 架构决策记录（ADR） | [`design/decisions/`](design/decisions/README.md)（`ADR-001`..`ADR-009` 记录关键技术取舍与 `Supersedes` 关系） |
| 桌面窗口与构建脚本 | [`product/scripts/install_app.sh`](product/scripts/install_app.sh)（正式安装路径 `~/Applications/OpenLumind.app`；无明确指令不重装） |
| 桌面壳（Rust / Tauri v2） | [`product/app/src-tauri`](product/app/src-tauri)（二进制 `lumind-ide`，含 `net_guard.rs`、`embedded_browser.rs`、`local_crypto.rs`） |
| 发布前端源码与桥接层 | [`product/app/src-next/`](product/app/src-next/)、`npm run build:next` -> `product/app/dist-next/`（旧补丁链已归档至 [`design/archive/legacy-frontend-patch/`](design/archive/legacy-frontend-patch/README.md)） |
| 本地大脑网关与运行语料 | [`product/local_brain_gateway`](product/local_brain_gateway)、[`product/server/prompts`](product/server/prompts)、[`product/server/knowledge`](product/server/knowledge) |
| 浏览器扩展与宿主 | [`product/openlumind_browser`](product/openlumind_browser) |
| DocAgent 文档流水线 | [`product/tools/doc_agent/`](product/tools/doc_agent/)、覆盖率基线 [`doc_coverage_baseline.md`](design/status/doc_coverage_baseline.md) |
| 官网（新版 OpenLumind） | [`website/`](website/)（`product/app/website/` 仅为历史测试夹具） |
| 回归测试与门禁 | [`product/recon/run_offline.sh`](product/recon/run_offline.sh)、`cd product/app && npm test`、`cd product/app && npm run verify:next`、`cd product/app/src-tauri && cargo test --locked --lib` |
| 状态单一事实源 | [`design/status/current.json`](design/status/current.json)、[`design/status/构建与运行状态.md`](design/status/构建与运行状态.md) |
| 开发文档集与运维清单 | [`design/README.md`](design/README.md)、[`design/development/README.md`](design/development/README.md)、[`design/ops/发布与回滚清单.md`](design/ops/发布与回滚清单.md) |
| 发布工作流 | [Apple Silicon 打包](.github/workflows/ide-package.yml)、[离线检查](.github/workflows/recon-offline.yml) |

## 当前基线与最新里程碑

- **产品基线**：**v1.2.0**（基于完整对齐的技术架构并合入调研前置行为双层驱动与主线程连搜隔离硬护栏，当前源码已完成路线 B1：`mdo 0.14.32` 前端基线换代与 Tier-1 IPC 收口，并叠加 B2 Wave 1–3：安全加固、终端/代理/AI 传输、网关自愈与模型生态、Code Map、桌面宿主上下文与浏览器会话隔离；二进制 `lumind-ide`，bundle id `ai.openlumind`）；实时已装包 SHA、回滚点、测试通过数与源码差集统一以单一事实源 [`design/status/current.json`](design/status/current.json) 与 [`design/status/HANDOFF.md`](design/status/HANDOFF.md) 为准。
- **最新里程碑**：
  - [第一批本地整合 S 候选交接文档与机器状态复核](design/status/session_log_2026-12-20_第一批本地整合S交接与文档收口.md)（本地隔离候选 `audit-S-1797697120` @ `a03db25c`，基线 `2e35dbbd`，树 `daab614b…`；**未合回 `feat`/`dev`/`main`、未推送、未打包/安装，正式门禁 `pending`**。复核：`verify:next` 通过（`verify:ipc` 556/556、`verify:arch` 304 文件 0 违规）、静态业务 IPC 234/556（较基线 231 新增 `git_stash`/`git_stash_list`/`git_stash_pop`，0 移除）、工具契约 8 完整/15 部分/69 缺失（Agent 23 / 关顾问 22 / Plan 12 / Ask 0；审核时 13/92 为不同口径）、`npm test` 4856 项 4854 通过/0 失败/2 跳过、隔离浏览器 9/9、离线无 dist 与占位旧 dist 均 105 文件 / 1080 断言、Rust 相对 O 未变沿用 1005/0/27；真实桌面闭环、完整工具面、语言覆盖、懒加载与 watchdog/会话镜像/名册接通仍未验收，详见 [`current.json`](design/status/current.json) 与 [`HANDOFF.md`](design/status/HANDOFF.md)）。
  - [前端纯源码化重构 Phase 4 切流与正式覆盖安装收口](design/status/session_log_2026-12-19_前端纯源码化重构Phase4切流与正式覆盖安装收口.md)（**历史审核基线，切流后已回滚**：初次切流包因真实桌面端仍含演示桩，`~/Applications/OpenLumind.app` 已回滚至上一版可用正式版，详见 [`current.json`](design/status/current.json)；Phase 4-B2 默认构建链切流 `src-next/` -> `dist-next/`，旧补丁链按现有审核计归档 23 个 `patch_*.py` + 14 个 `ol_*.js` 并退役；当时源码 `feat/frontend-pure-source` @ `2e35dbbd`，IPC 静态业务调用 231/556（新增 `office_addin_status`），Agent 工具面 13/92（14.1%）另计，不代表全产品覆盖；Phase 1 当时本地化空桩、Phase 2 部分完成、Phase 3 未真机验收；分支与授权事实见 [`current.json`](design/status/current.json) 与 [`HANDOFF.md`](design/status/HANDOFF.md)）。
  - [游戏链路对齐与统一装包收口](design/archive/sessions/session_log_2026-12-18_游戏链路对齐与V3配色及成品验收统一装包收口.md)（`10dc9af1` 清理 252 MB `runs/` 并加入 `.gitignore`，合入本地 CC0 资产目录、8 套游戏模板、Sprite Sheet 后端与 Blender/Godot 技能修复；`run_offline.sh` `135 files / 1206/1206 ALL GREEN`，统一重编覆盖安装 `~/Applications/OpenLumind.app` 并通过 `/health` 200 与 `_MEI` 实包核验；随后已快进合入 `dev` 并推送至 `origin/dev`（`390dee6e`），原 `feat/skills-delivery-bundle` 与临时 worktree/stash 已清理，`main` 仍冻结；指纹与回滚点见 [`current.json`](design/status/current.json)）。
  - [记忆系统 M1/M2/M3/M4 修复、凭据扫描与覆盖安装收口](design/archive/sessions/session_log_2026-12-18_记忆系统M1M2M3M4修复与覆盖安装收口.md)（`e450e885` 移植 M1/M2/M4 记忆策略与批处理修复及凭据扫描/去重门槛；`68650958` 修复 M3 辅助请求协议转换；TDD 反证 40/4、记忆专项 52/0/1、`npm test` 4160/0/2、Rust `mcp::tests` 62/0/2、`stream_timeout_tests` 55/55、`test_openai_responses.py` 28/28、真实 `dist` A06/A07 仿真通过；覆盖安装与真机 `/health` 200 及用户端到端验收通过，现已随 `dev` 同步至 `origin/dev`；指纹与回滚点见 [`current.json`](design/status/current.json)）。
  - [存档镜像契约与会话自动交接/窗口修复及覆盖安装收口](design/archive/sessions/session_log_2026-12-18_存档镜像与会话交接修复及覆盖安装收口.md)（`401ddf83` 对齐 `chat_mirror_write/read` IPC、隔离加密恢复镜像与脱敏错误诊断；`e476272a` 默认关闭自动重开、明确 `hand_off_to_session` 指令契约与尊重自定义模型 `reportedContext`；全量离线 `133` 文件 `1189/1189 ALL GREEN`、`npm test` `4154/0/2`、`test_brain` `383/383`，并自干净隔离 worktree 完成覆盖安装与真机冒烟；指纹与回滚点见 [`current.json`](design/status/current.json)，未 push、`dev`/`main` 冻结）。
  - [Phase 1 表面层次优化与 Phase 2（窗口材质 / 双侧栏 / 设置页）收口与实装核验](design/archive/sessions/session_log_2026-12-17_Phase1层次优化与Phase2原生窗口材质收口.md)（`8bb9d361` 表面层次/侧栏阴影；`ec36f440` macOS 主窗口 `Effect::Sidebar` 与回执门控，详见 [ADR-008](design/decisions/ADR-008_macos-native-window-material.md)；`7a009ec5` Agent/IDE 双模式侧栏重构与时间分组；`80e17aee` 设置页折叠导航/高级参数折叠/搜索自动展开；已合入 `feat/skills-delivery-bundle` 并完成构建覆盖安装与真机桌面窗口实测，全量门禁与离线 1185/1185 ALL GREEN；指纹与回滚点见 [`current.json`](design/status/current.json)，未 push、`dev`/`main` 冻结）。
  - [feat/skills-delivery-bundle 合入 12 个提交与图片成品验收修复收口](design/archive/sessions/session_log_2026-12-17_feat分支合入12提交与图片验收修复收口.md)（合入 `1aec5cd3` 的 12 个提交及图片成品验收误报修复、`agent_core.txt`/`truth_core.txt` 改动；全量门禁全绿；当前已装包仍为 `1aec5cd3`，新合入修复待后续按需重编安装；未 push、`dev`/`main` 冻结）。
  - [提示词硬契约修复、覆盖安装与实包逐字节核验](design/archive/sessions/session_log_2026-12-17_提示词硬契约修复覆盖安装与实包核验.md)（对齐 `2f7fa22` → `4488bdaf` → `ae7e9e8d`；`prepare_dist`、系统 Python 13/13、Rust `prompt_modules` 7/7 与 `agent_runtime` 14/14 全绿；覆盖安装、真机 `/health`、无令牌 401、崩溃日志与 4 份 `_MEI/prompts_v3` 逐字节核验通过；指纹与回滚点见 [`current.json`](design/status/current.json)，未 push、`dev`/`main` 冻结）。
  - [双轨集成、网页预览验收、全量门禁与覆盖安装收口](design/archive/sessions/session_log_2026-12-17_双轨集成覆盖安装与网页验收收口.md)（隔离 worktree `kettu/openlumindapp` 从 `ee84a84e` 依次合入 Track 1 `0f9c2385` 与 Track 2 `ae7e9e8d`；`reading.html` 与真实 `dist` 四档配色、明暗、卡片及溢出验收全绿；跨端单测与离线 1091/1091 ALL GREEN；覆盖安装、真机 `/health`、401、崩溃与资源实包冒烟通过；指纹与回滚点见 [`current.json`](design/status/current.json)，未 push、`dev`/`main` 冻结）。
  - [正文四色阅读配色、8 类信息卡片与旧字体开关移除收口](design/archive/sessions/session_log_2026-12-16_正文四色排版与8类信息卡片收口.md)（`feat/skills-delivery-bundle` `820110ac` / `c77cbb6b` / `2abf77ed` / `f01db95b` / `fc759314`：方案 A 移除正文正则猜词上色、三套四色与 `ol-reading-meta`、8 类信息卡片与 30 张 3D 图标、外观页旧字体开关移除；自 `fc759314` 干净独立 worktree 构建覆盖安装并通过真机 `/health`；指纹与回滚点见 [`current.json`](design/status/current.json)，未 push、`dev`/`main` 冻结）。
  - [ui-design 补全、多批次能力对齐与三轨根因修复全门禁收口](design/archive/sessions/session_log_2026-12-15_ui-design补全与设计规则对齐.md)（含 `ui-design` 与设计提示词对齐、技能 P0 修正、HTTP/browser/mobile/自动交接第一至八批、`c1080b24` 教学浮层 ACL 与提示词对齐、三轨根因修复 `2edbfc9e..f60ec628` 与提示词 P0/P1/P2 审计修复 `51767675`，七项联合门禁全绿；未重装、未动 `dev`/`main`）。
  - [e6c58be 合入与覆盖安装及真机冒烟](design/archive/sessions/session_log_2026-12-15_e6c58be合入与覆盖安装及真机冒烟.md)（`feat/skills-delivery-bundle` 快进至 `e6c58be` 并构建覆盖安装 `~/Applications/OpenLumind.app`，随包代码核查与真机 `/health` 冒烟通过，`dev`/`main` 仍冻结；指纹见 [`current.json`](design/status/current.json)）。
  - [CHECK_MISSING 误报根治与 self 分支归档](design/archive/sessions/session_log_2026-12-15_CHECK_MISSING误报根治与self分支归档.md)（`9dadbfa` 区分外部写入与工作区变更，根治 `CHECK_MISSING` 误报；`self-improve` 分支归档清理；未重装、未 push、`dev`/`main` 冻结）。
  - [feat/skills-delivery-bundle 交付包覆盖安装](design/archive/sessions/session_log_2026-12-15_feat分支交付包覆盖安装.md)（自 `dd1aa66` 构建覆盖安装，已装包含交付类技能 116、Agent runtime A11–A15 等；指纹见 [`current.json`](design/status/current.json)）。
  - [审核复核整改与周收尾](design/archive/sessions/session_log_2026-12-13_审核复核整改与周收尾.md)（隔离工作树以 `dd74a0f` 功能分支为一侧、`dev` `7a0caad` 为另一侧完成基线合并；候选含 116 个内置技能及 Agent runtime 文档与代码）。
  - [交付类技能并入与五类资源搬迁](design/archive/sessions/session_log_2026-12-12_交付类技能并入.md)（候选 116 个内置技能；后由 `feat/skills-delivery-bundle` 承接并安装）。
  - [插件页用户配置读取修复与应用内品牌图标](design/archive/sessions/session_log_2026-12-12_插件页用户配置与品牌图标修复.md)（`plugin_user_config_read` 接线与 OL 品牌图标随当前已装包发布，真机复测通过；指纹见 [`current.json`](design/status/current.json)）。
  - [Track 2 Rust 四断点补合（B01 / A02 / C01 / C02）](design/archive/sessions/session_log_2026-12-12_Track2_Rust四断点补合.md)（清单、终端、Office 预览与记忆导入 IPC 合入主线，门禁记录见归档日志）。
  - [0.14.32 全量对齐收官与 T09 真机重装闭环](design/archive/sessions/session_log_2026-12-12_01432_全量对齐与T09重装.md)（`5717a9d` `--no-ff` 合入 `main`；T09 重建、覆盖安装 `~/Applications/OpenLumind.app` 与真机冒烟通过，92 工具 / 36 提示词模块 / 93 技能随包就绪）。
  - [P0 · OpenAI 兼容模型 Responses-first 修复与覆盖安装](design/archive/sessions/session_log_2026-12-11_P0_OpenAI兼容模型Responses-first修复与覆盖安装.md)（网关 `/v1/responses` 放行 `P.OPENAI`，chat 路由补齐 400/422 不支持回退）。
  - [路线 B2 · Wave 3 三轨合入 Final](design/archive/sessions/session_log_2026-12-11_路线B2_Wave3三轨合入_Final.md)（Code Map → 桌面宿主上下文 → 浏览器会话隔离按序合入；`prepare_dist.sh` 正式接入双轨冻结补丁）。
  - [路线 B2 · Wave 2 双轨合入 Final](design/archive/sessions/session_log_2026-12-11_路线B2_Wave2双轨合入_Final.md)（Rust 终端/代理/AI 传输 → 网关自愈与模型生态；整轮脱敏校验延后首片段、自动顾问需独立规划模型）。
  - [路线 B2 · Wave 1 双轨合入 Final](design/archive/sessions/session_log_2026-12-11_路线B2_Wave1双轨合入_Final.md)（安全加固与前端审批、网关中和、打码、损坏保护及 MCP 冻结重批 UI）。
  - [路线 B · Phase B1：0.14.32 前端基线换代与 Tier-1 IPC 收口](design/archive/sessions/session_log_2026-12-11_路线B1_0.14.32前端基线换代.md)（纯净 `0.14.32` 基线冻结、15 个前端补丁全重锚、`Info.plist` 修复与 15 条 Tier-1 IPC 实现，全量 6 道门禁 0 失败）。
  - [提示词工单补齐、工具补齐与覆盖安装](design/archive/sessions/session_log_2026-12-07_提示词补齐与旧文件归档.md)（`rule_leverage`、纠错纪律、5 个旧提示词归档，并与审计修复、`test_flow` / `workflow` 一起覆盖安装）。
  - [安全审计第一批六项高优先级缺陷修复](design/archive/sessions/session_log_2026-12-07_安全审计第一批六项缺陷修复.md)（只读路径拦截敏感 HOME 子目录、网关拒绝公网明文 HTTP、内置浏览器 URL 校验 fail-closed、会话加密禁明文回落、PTY 沙箱状态透传与告警、旧密钥迁移清理明文 `.bak`）。
  - 历史里程碑（含 [2026-12-07 核心安全门禁与沙箱整改闭环](design/archive/sessions/session_log_2026-12-07_核心安全门禁与沙箱整改闭环.md)、[2026-12-06 自定义模型上下文/价格与提示词/技能注入三项闭环](design/archive/sessions/session_log_2026-12-06_自定义模型上下文与提示词技能注入修复.md)、[2026-12-06 兼容桩补实与 87 工具收敛](design/archive/sessions/session_log_2026-12-06_兼容桩补实与87工具收敛覆盖安装.md)、[2026-12-06 内置可选 REA 逆向取证模块落地与合入 dev](design/archive/sessions/session_log_2026-12-06_内置可选REA逆向取证模块落地与合入dev.md)、[2026-12-06 调研前置行为双层驱动与主线程连搜硬护栏](design/archive/sessions/session_log_2026-12-06_调研前置行为与主线程连搜硬护栏.md)、[2026-12-05 SSRF/DocAgent 与内置浏览器闭环](design/archive/sessions/session_log_2026-12-05_交接清单SSRF与DocAgent补齐.md)）已统一归档至 [design/archive/sessions/](design/archive/README.md)。
  - 更多运行详情与历史快照请见 [`design/status/构建与运行状态.md`](design/status/构建与运行状态.md)、[`design/status/复刻进度总览.md`](design/status/复刻进度总览.md) 与 [历史归档索引](design/archive/README.md)；工作区全量文件清单见 [MANIFEST.md](MANIFEST.md)。
