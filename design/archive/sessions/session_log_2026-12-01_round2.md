# 会话日志 2026-12-01（第二轮）— 逆向收口 · 提示词 v3 · 内容资产 · 技能接入 · 部署

> 分支：`feat/local-client-runtime`。**另一分支（main）同步在办**；本目录内含其未提交 WIP（见 §6），本会话**只提交自己这条线的文件，未触碰对方 WIP**。
> 上一段：`session_log_2026-12-01_OpenLumind.md`（P0–P4）。本段覆盖 P5 之后到"暂停等另一分支"。

## 一句话结论
逆向主体收口（**85.8%**）；本轮把**提示词装配从 0.14.7(v2) 升级到 0.14.31(v3) 并与 Rust 逐字对拍一致**、**云端内容资产盘点 + 手册全量抓取**、**外部资产库补入**、**71 技能接入产品**都做完了；运行态从 docker 网关迁移到 **App 自带冻结网关**，并查清该冻结网关的打包缺口（留给另一分支跟进）。

## 1. 分阶段成果与提交（本会话 20 个提交）

**阶段 A｜端点契约与兜底审计（P5–P8）**
- `78c7ca2` `/api/devices` 契约由 bundle 串表证实 + 补 `/api/help/grants` 显式 handler（H-0036）
- `f4539db` 客户端 `/api/*` 表面盘点（171 路由对账收紧到本地 15）+ `recon/endpoints2` 兜底门禁（H-0037）
- `8faad0e` 部署态复验：重建镜像后 `/api/help/grants` 正确返回 + 新增 `smoke_gateway.py`（10 端点）
- `350c279` 度量诚实性：V2 必须被测试钉住，"文件存在即 V2"关死（H-0038）

**阶段 B｜云端内容资产盘点**
- `5b714d4` MDO 云 171 路由全对账 + `cloud3/` 只读补抓（usage/billing/referral/integrations/oauth/code-corpus/ide-key/rankings/ide_releases/云端路由分配）
- `af7c0c7` 产品手册 en+zh-CN 各 61 页（122 篇，`cloud_content/docs/`，mrdayone 知识域全文）
- `3ff117d` 缺失知识 4 主题（delivery-red-lines + office 模板）+ prompts/skills/语料完整判定
- `131f414` 根级 `INDEX.md`（项目全貌/交接）+ `MANIFEST.md`（全量文件清单，自动生成）

**阶段 C｜提示词装配升级（H-0039，S0–S10）**
- `eef7d4d` 记录 H-0039（素材齐、装配器旧）+ 升级方案（三路线 + S0–S10）
- `6c348de` `prompt_graph_v3.py`（1:1 移植 `prompt_modules.rs` head/tail/pullable/validate + `prompts.rs` family/变体/build/tail信封）+ brain opt-in（S2–S5）
- `81c0401` S8 逐字对拍：`prompt_v3_oracle` cargo bin `#[path]` 引真 `prompt_modules.rs`，与 Python 引擎 8 案例 system/blocks/tail 全一致
- `33a60ca` S6 工具对齐：v3 用 `server/prompts/tools.json`(144) + `allowed_static_tool_v3` 逐条对齐 prompts.rs
- `141ed1e` derived(`defect_classes_writing`) 移植 + 对拍扩 9 案例 + **默认翻 v3**（`=v2` 回退）+ 打包(Dockerfile+`.dockerignore`)

**阶段 D｜外部资产库补入（只补我们没有的）**
- `e83d04b` `design/casebook/external_assets/`：builtin-skills、agent-architecture、llm-gateway、michale(22 图标+8 图)、docs(9 规范)、tools(kb_search+eval)。刻意不导入 21 共有技术域/提示词(外部改名 lumind-design)/provenance/SOUL。

**阶段 E｜技能接入（P1）**
- `5ec77c1` `all-skills` 71 技能包迁入 `product/local_brain_gateway/bundled_skills/`；`local_skills.list_skills()` = 内置(bundled)+用户(custom) 合并；网关 `/api/skills`=**72**；`recon/skills2` 4/4
- `2ea9864` MANIFEST 刷新（纳入 bundled_skills + external_assets，跟踪 3922 文件）

**阶段 F｜部署与运行态交接（P2）**
- `ff97a08` `.dockerignore` 放行 `server/prompts` + 一次性镜像验证容器内 v3 图/59txt/71 技能
- `f6f2276` `deploy_gateway_head.sh`（HEAD worktree 干净构建、不烤 WIP）+ 容器重建实测 **v3 + 72 技能 + smoke 10/10**
- `e5f2e16` 8787 被 App 冻结网关接管（managed+auth），docker 容器转备用
- `b484c2b` 冻结网关打包缺口说明（build_brain 打 0908/v2、无 bundled_skills）

## 2. 关键结论（假设）
- **H-0036** `/api/devices`→`{devices[]}`、列表为真时再 `/api/help/grants`→`{grants[]}`（bundle 串表证实，非 probe）。
- **H-0037** 客户端 `/api/*` 表面盘点：本地关键面全显式，其余可选云功能优雅降级；`endpoints2` 门禁防"形状被兜底掩盖"。
- **H-0038** V2 覆盖无"仅文件存在"膨胀（108/108 有真实守卫）。
- **H-0039** 提示词"素材齐全（两代都在本地）"但网关曾停在 0.14.7(v2)；**已升级**到 0.14.31 v3 并与 Rust 逐字对拍（9 案例）。

## 3. 内容资产现状（本地）
- 知识库：`product/server/knowledge` 69 篇 + `cloud_content/docs` 手册 122 页 + `knowledge_misc`
- 提示词：`product/server/prompts` 59 文件（v3：49 具名 +5 `@`变体 +5 辅助；`tools.json` 144；`prompt_graph.json` v3 28 模块）
- 技能：`product/local_brain_gateway/bundled_skills` **71 个技能包**（`/api/skills`=72）
- 素材：`external_assets/knowledge/michale` 22 SVG 图标 + 8 图片；`external_assets/docs` 9 规范；`tools/kb_search`+eval
- 云端抓取：`design/casebook/{cloud,cloud2,cloud3,cloud_content}`（密钥已脱敏）

## 4. 测试与覆盖
- 覆盖度（`recount.py`）：**V3=6 / V2=108 / V1=0 / CAP=11 / ???=0**，分母 114，加权 **85.8%**。
- 本轮新增批次全绿：`prompts_v3`（engine 11 + tools 6 + parity 1）、`skills2` 4/4。
- 上次全量快照 96 文件 / 398 断言 / 19 node = 417（P8）；此后只加测试/内容，未引入回归（recon 现 105 个 `test_*.py`）。

## 5. 运行态与环境交接（重要）
- 8787 现由 `~/Applications/OpenLumind.app/Contents/MacOS/openlumind-brain`（**冻结 PyInstaller 网关**）持有：`/health` = `managed:true, runtime_protocol:1`，`/api/skills`→401 `local_runtime_unauthorized`（运行时鉴权）。
- docker 容器 `openlumind-local-brain` 因端口被占 **Exited(0)**，作**备用**；镜像 `:latest` 已从 HEAD 重建，`prev-1796089123` 可回滚；`deploy_gateway_head.sh` 可一键回退到 docker 形态。
- **冻结网关缺口（待另一分支）**：`build_brain.py` 默认 `resource_root=sources/Devin-Desktop-0908/server`（**v2**），只收 `prompts`+`knowledge`，**未收 `server/prompts`(v3) 与 `bundled_skills`(71)** → App 自带网关是 v2 + 无内置技能。修法见 [冻结论_自包含网关需打包v3提示词与71技能](../architecture/冻结论_自包含网关需打包v3提示词与71技能.md)。

## 6. 另一分支并行（本会话未触碰）
本目录内未提交 WIP（属 `feat/local-client-runtime` 上的本地化线）：`product/local_brain_gateway/{credentials,frozen_entry,runtime}.py`、`product/app/src-tauri/src/local_brain.rs`、`product/scripts/{build_brain.py,brain.spec,brain-build-requirements.txt}`、`product/recon/{managed_bootstrap,model_credentials,runtime_auth,runtime_bundle}/`、以及对 `gateway.py/models.py/local_admin.py/local_api.py/requirements.txt`、`app/src-tauri/{lib.rs,ai.rs,tauri.conf.json}`、`ol_bootstrap.js`、`install_app.sh/prepare_dist.sh` 的改动。**lead 全程只提交自己的独立文件。**

## 7. 未决 / 下一步（暂停等另一分支）
1. **合流后**：另一分支把 `server/prompts`(v3)+`bundled_skills` 纳入 `build_brain` 冻结打包 → App 自带网关达 **v3 + 72 技能**（或授权 lead 改并重建 `openlumind-brain`）。
2. 生产网关重建（docker `:latest` 已就绪；或随 App 冻结重建）。
3. P4 可选：32 个历史版本二进制做版本 diff；UI 点击类验收（需系统"辅助功能"授权）；`app/src` 源码链（月计、需点头）。
4. 低优先：`/health` 上报仍显 v2 全局值（`tools=142`、`prompts=/app/prompts`），可改为反映 v3。

## 8. 本会话提交清单（20）
```
78c7ca2 f4539db 8faad0e 350c279 5b714d4 af7c0c7 3ff117d 131f414 eef7d4d 6c348de
81c0401 33a60ca 141ed1e e83d04b 5ec77c1 2ea9864 ff97a08 f6f2276 e5f2e16 b484c2b
```
