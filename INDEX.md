# INDEX — OpenLumind 项目全貌索引（给接手的 agent / 工程师）

> **这份文件是什么**：整个仓库的「总地图 + 清单索引 + 交接说明」。目标是让新接手的 agent（codex、claude code 等）**只读这一份就能知道项目是什么、东西都在哪、怎么跑、从哪开工、哪些坑别踩**。逐文件的完整清单在同目录的 [MANIFEST.md](MANIFEST.md)（自动生成）。
> **维护**：结构或目录有大变动时更新本文件；文件增删后重跑 `python3 product/scripts/gen_manifest.py` 刷新 MANIFEST。

---

## 0. 30 秒速览

- **2026-12-02 会话恢复修复**：[整轮会话恢复取证与验收](design/status/session_log_2026-12-02_整轮会话恢复.md)。实际 dist 的 rendered put/load 在壳缺失，重开退化成逐段回复；已补持久化、旧事件恢复及构建守卫，安装包重启验收通过。此前“根因待定/已排除壳”记录由本条纠正。
- **2026-12-02 对话链接**：[补 browser_page + 改走默认浏览器](design/status/session_log_2026-12-02_对话链接与默认浏览器.md)。点本地链接原报「打不开：没拿到浏览器页面」，根因是壳缺 `browser_page`；已补齐并验证。内置面板显示是 browser_mirror 无底洞，已放弃、改由 bootstrap 拦截本机链接走 opener。网页层行为与守卫全过，正式包装机完成（sha256 `1f0e884e…`）；2026-12-02 18:14 用户真机点验通过——默认浏览器打开游戏、无报错。

- **项目**：OpenLumind。要看、要装的是 `~/Applications/OpenLumind.app`。开发改它这条线上的壳和网关，界面用现在这份 `product/app/dist`，不把 `product/app/src` 编进去。Mr. Day One 出大版本只用来挑值得借鉴的，写进这个包，不换它的安装包。1.0 范围以 [design/development/10_OpenLumind_1.0.md](design/development/10_OpenLumind_1.0.md) 为准。
- **形态**：Tauri v2 桌面客户端（`product/app`）+ 本地「大脑」网关（`product/local_brain_gateway`，FastAPI，复刻云端 `assemble_into`）+ 逆向重建物与守卫测试（`product/recon`）。
- **现状（覆盖度）**：125 个官方模块中 **V3=6 / V2=108 / V1=0 / CAP=11 / ???=0**，加权等价度 **85.8%**（矩阵由 `product/openlumind_core/recount.py` 从证据复算）。
- **测试**：本轮实测（2026-12-02 GitHub 凭据会话）Rust `cargo check` 无 error；新增守卫 `github-repo-credentials.test.mjs` 3/3 且变异验证会红；前端 `npm test` **3956 条 / 3955 pass / 1 fail**（唯一失败是与本轮无关的既有 `truthfulness.test.mjs`，规则已并入 truth_core 但测试仍读 no_flattery.txt）；离线子集 `run_offline.sh`（停网关可跑，CI 用）**92 文件 / 431 Python 断言 / 19 node = 450 ALL GREEN**（往轮快照，本轮未重跑）；`bash product/recon/run_all.sh` 上次全绿快照 **110 文件 / 488 断言 / 19 node = 507**（本轮未重跑）。当前 recon 目录有 **111 个 `test_*.py`**。本轮实测细节见 [design/status/session_log_2026-12-02_GitHub凭据与会话断点.md](design/status/session_log_2026-12-02_GitHub凭据与会话断点.md)。
- **运行**：要打开的客户端是 `~/Applications/OpenLumind.app`。它自带网关，占 `127.0.0.1:8787`。容器和 `run_local.sh` 是另外起的网关，不是这个窗口在用的。

**新 agent 建议阅读顺序**：本文件 → [product/app/AGENTS.md](product/app/AGENTS.md)（"这个项目怎么写代码"的行为规矩）→ [PRODUCT.md](PRODUCT.md) → [design/status/复刻进度总览.md](design/status/复刻进度总览.md)（现状）→ [product/openlumind_core/CAPABILITY_MATRIX.md](product/openlumind_core/CAPABILITY_MATRIX.md)（模块账本）→ [design/casebook/hypotheses.md](design/casebook/hypotheses.md)（结论凭什么）。

---

## 1. 怎么快速开工（命令速查）

```bash
# 全量守卫测试（仓库根执行）
bash product/recon/run_all.sh
# 不依赖运行态的子集（CI 跑它；停网关也能过）
bash product/recon/run_offline.sh
# 覆盖度复算（矩阵由它生成，别手改）
python3 product/openlumind_core/recount.py            # 概要
python3 product/openlumind_core/recount.py --markdown # 重生 CAPABILITY_MATRIX.md

# 现在这个包自带网关。下面两条是另外起的，不是这个窗口在用的
docker compose up -d local-brain
bash product/local_brain_gateway/run_local.sh
# 让现在这份 app/dist 可构建（四补丁 + bootstrap + 校验，幂等）
bash product/scripts/prepare_dist.sh            # --check 只校验
# 打现在这个包。不要用 build_app.sh / build_source_frontend.sh，那两条编的是旧界面
bash product/scripts/install_app.sh build
# 要打开的是 ~/Applications/OpenLumind.app

# 单个模块测试示例
product/local_brain_gateway/.venv/bin/python product/recon/localapi2/test_local_api_shapes.py
# 刷新文件清单
python3 product/scripts/gen_manifest.py
```

顶层入口文件：`PRODUCT.md`（产品定义）、`README.md`（目录说明）、`build_app.sh` / `run_app.sh` / `openlumind.sh`（构建/跑客户端/跑网关）、`docker-compose.yml`（网关容器，唯一入口）。CI：`.github/workflows/recon-offline.yml`（离线测试）、`ide-package.yml`。

---

## 2. 目录总图（三区 + 体量）

判据（根 [README.md](README.md)）：**能跑/被加载 → `product/`；解释为什么、证据 → `design/`；别人的原件 → `reference/`。**

```
10.openlumind/                 (~12–13 GB 在盘，多为 gitignore 的构建产物)
├── INDEX.md                   ← 本文件（总索引）
├── MANIFEST.md                ← 全量文件清单（自动生成）
├── PRODUCT.md / README.md     ← 产品定义 / 目录说明
├── build_app.sh run_app.sh openlumind.sh docker-compose.yml
├── product/        项目内容（可运行）            ← 主体
├── design/         设计与证据（文档）            ~5.5 MB
├── reference/      样本参考（官方发行包，只读）  275 MB
└── .github/        CI
```

各顶层目录体量（在盘，含 gitignore 产物）：`product/app` 12G（`target/` 11G 构建缓存 + `node_modules` 688M + `dist` 53M）、`product/recon` 255M、`product/sources` 324M（原始源码基线，gitignore）、`product/local_brain_gateway` 67M（`.venv`）、`product/server` 15M、`product/logo` 8.6M、`reference/installers` 275M。

---

## 3. 代码清单 `product/`（可运行的内容）

| 子目录 | 角色 | 关键入口 / 规模 |
|---|---|---|
| `app/` | 客户端本体：Tauri v2 + React。`src/`=前端源码（0.14.7 基座，290 文件）；`src-tauri/src/`=Rust 后端 **64 个模块**（命令面/IPC/本地能力）；`dist/`=官方 0.14.31 前端产物+注入补丁（运行形态，gitignore）；`dist-src/`、`build/`、`target/`、`node_modules/` 为构建产物（gitignore）。**顶层大量 `*.md`（AGENT_*.md、MULTI_AGENT_*.md、*_DIAGNOSIS.md 等）是基线仓库自带的诊断文档，不是本项目的设计文档。** `AGENTS.md` 是本仓库的编码行为规矩（必读）。 | 入口 `src-tauri/src/lib.rs`、`main.rs`；`app/test/`（前端逻辑测试） |
| `local_brain_gateway/` | 本地「大脑」网关（FastAPI）。`gateway.py`=`/v1/*` 转发 + MSE 中间件 + 可选流量记录器；`local_api.py`=`/api/*` 本地面（登录/模型/心跳/遥测落盘/设备/知识）；`brain.py`=提示词装配 + 工具注入 + 知识 RAG + 设计蓝图/颜色契约 + 子代理人格 + 预算；`mse_server*.py`=MSE 通道（P-384 ECDH+HKDF-SHA384+AES-256-GCM）；`models.py`=自定义模型注册表（baseUrl 固定本地、上游 base/key redact）；`knowledge.py`=BM25 知识索引。依赖 `cryptography/fastapi/httpx/uvicorn`。 | `run_local.sh`；`gateway.py` |
| `recon/` | 逆向重建物 + 守卫测试（**一个模块一个批次目录**，101 个 `test_*.py`）。含 `mse/ protocol/`（加密/线协议）、`browser_ext/ browser_v3/ handoff/`（浏览器簇）、`desktop2/ media2/ sync2/ guard2/ remote2/ git2/ git3/`（批处理簇）、`localapi2/ capture2/ stringtab2/ endpoints2/`（真实客户端契约 + 串表解码 + 端点面门禁）、`appui/`（运行态 UI 证据）。 | `run_all.sh`、`run_offline.sh` |
| `openlumind_core/` | 能力覆盖注册表。`official_modules.txt`=125 官方模块名；`recount.py`=**从证据复算 V0–V3/CAP** 并生成矩阵；`CAPABILITY_MATRIX.md`=生成物（勿手改）；`capabilities.py`/`gen_matrix.py`=已 DEPRECATED。 | `recount.py` |
| `openlumind_browser/` | 浏览器桥：MV3 Chrome 扩展（`extension/`）+ native messaging 宿主（`native_host.py`）。 | `native_host.py` |
| `scripts/` | 构建/运维/取证工具（见 §3.1）。 | — |
| `docker/` | 网关镜像定义 `local_brain/Dockerfile`。 | — |
| `runtime/` | 网关运行态数据（gitignore）：`custom-models.json`、MSE 密钥 `mse/`+`mse_static_key.der`、`sink/`（worklog/netstats 遥测落盘）、`skills/`、`capture.jsonl`。 | — |
| `server/` | **云端服务端全量源码**（见 §4，干净真源）。 | — |
| `ide/website/` | 官网源码副本（对照用）。 | — |
| `sources/` | **原始源码基线快照**（gitignore，容器 prompts/knowledge 来源，见 §4）。 | — |
| `logo/` | 品牌资产（`01_icon`…`06_guidelines`、`_source`）。 | — |

### 3.1 `product/scripts/` 工具（挑常用的）
`gen_manifest.py`（生成本目录 MANIFEST）、`recount` 相关在 core；`prepare_dist.sh`（四补丁+bootstrap 幂等）、`install_app.sh`（装/验/回滚）、`point_app_to_local.py`、`isolate_identity.py`、`build_source_frontend.sh`、`modelctl.py`（模型注册表 CLI）、`client_state.py`（读 localStorage）、`smoke_gateway.py`（真实网关 HTTP 冒烟）、`decode_client_strings.py`（解 0.14.31 混淆串表）、`audit_client_endpoints.py`（客户端 `/api` 端点面审计）、`fetch_mrday_docs.py`（抓产品手册）、`browser_ctl.py`/`browser_v3_roundtrip.py`/`browser_v3_evidence.py`（浏览器 V3 取证）、`win_capture.swift`（窗口截图）、`fetch_build.sh`（拉历史构建）、`seed_openlumind.py`、`docker_gateway.sh`。*（`brain.spec`/`build_brain.py`/`brain-build-requirements.txt` 见 §11 在办。）*

---

## 4. 原始代码与样本（"别人的原件" 都交代在这）

| 位置 | 是什么 | 来源/性质 | 是否进 git |
|---|---|---|---|
| `product/sources/Devin-Desktop-0.14.7/ide/` | **0.14.7 源码基线**（`multi-route-allocation` 分支），`app/` 由它整合而来 | 作者原始源码快照 | 否（gitignore） |
| `product/sources/Devin-Desktop-0908/` | **0908 全套源码**（`server/` + `ide/` + `src-tauri/` + `sources/` + `crates/`），容器构建的 prompts/knowledge 来源 | 作者原始源码快照 | 否（gitignore） |
| `product/server/` | **云端服务端全量源码**：`src/` **68 个 Rust 模块**（axum 路由 171 条）、`migrations/` **104 个 SQL**、`prompts/` **59**、`knowledge/` **22 技术域 69 篇（运行时并入云端 mrdayone/office 共 195 篇 / 26 域）**、`static/`+`account-ui/`+`admin-ui/`（设计/UI 资源）、`trellis_gen.py`（图→3D）、`music_gen.py`（MusicGen）、`nginx/`、`systemd/`、`testdata/`。**这是"云端"内容的干净真源**（比对线上 API 的权威依据）。 | 作者服务端源码 | 是（15M） |
| `product/app/opt/michael-ide-deploy/server`、`app/server-*.patch`、`app/remote-agent`、`app/automation-framework` | 客户端仓库里自带的另一份 deploy server / 补丁 / 自动化框架（automation-server sidecar 源码） | 基线仓库自带 | 是（部分） |
| `reference/installers/` | 官方 **0.14.31 五平台发行包**：`.dmg / .exe / AppImage / .deb / .rpm`（~275 MB），只读样本、差分来源 | 官方发行 | `.dmg` 被 ignore，其余在盘 |
| `design/casebook/cloud/ cloud2/ cloud3/ cloud_content/` | **云端抓取资产**（见 §6.4） | 只读实测捕获 | 是 |

> 关键区分：**`product/server` 是"云端逻辑/内容"的真源**（能离线重建 prompt/知识/路由）；**`product/sources` 是"客户端"的旧源码基线**；**`product/app` 是整合后的客户端本体**（旧源码 + 官方 0.14.31 前端产物）。三者别混。

---

## 5. 设计文档清单 `design/`（为什么这样做 + 证据）

`design/README.md` 是索引。五类：

**architecture/（10 篇，方案）**：`大脑本地化解决方案`、`本地化客户端构建方案`、`OpenLumind自定义模型模块设计`、`知识检索注入+子代理提示词_实现方案`、`能做到多像_一致性边界`（等价/封顶边界）、`更新应对与增量追踪`、`官方模式定义_0.14.31`、`OpenLumind浏览器桥`、`提示词装配升级_0.14.7到0.14.31v3`（**下一步路线**，H-0039）、`OpenLumind客户端本地化与联网搜索执行方案`（**在办方案**，见 §11）。

**development/（12 篇，开发文档集）**：[development/README.md](design/development/README.md) 入口；架构边界、源码基线/构建运行、网关控制面、提示词/工具/知识注入、客户端执行面/浏览器桥、测试验收、分支交付、安全凭据、补丁迁移路线、[10_OpenLumind_1.0](design/development/10_OpenLumind_1.0.md)（**1.0 范围以这篇为准**）、[11_开发期快速迭代](design/development/11_开发期快速迭代_提案.md)（[本机验证记录](design/status/session_log_2026-12-02_快速迭代.md)）。**后续开发先读这套**，再看 reverse 证据。

**reverse/（29 篇，逆向结论与证据）**：总报告 `MrDayOne-RE-report`、`0.14.31_模块清单与0.14.7差分`（125 模块 backlog 硬底数）、`0.14.31复刻可行性评估`、`复刻作战地图`（版本有序 backlog）、`lc1_逆向结论与local_crypto替换`、`gateway_route_逆向`、`browser_ext_协议与重建`、`运行态契约_真实客户端抓包`、`运行时数据字典_实测`、`云端资产缺口_全路由对账`（171 路由对账）、`远端可拉取资产盘点`、`端点面_客户端调用清单与兜底审计`、`加密强度评估_军规级` 等。

**ops/（3 篇，怎么装怎么跑）**：`OpenLumind本地化运行手册`、`交付说明_OpenLumind`、`发布与回滚清单`。

**status/（+ evidence/，进度与交接）**：`复刻进度总览.md`（**现状主索引**）、`模块缺口_状态与验证.md`（逐模块验证）、`session_log_2026-12-01_1.0五步验收.md`（**本轮：1.0 五步在同一个已装包上验收，含窗口反复重建的现场、拉回机制的三次改法与搁置决定**）、`session_log_2026-12-01_媒体与内存闸.md`（更早一轮：长任务里图片变占位框、回复被打断 —— 大图进 DOM 前压成 JPEG）、`session_log_2026-12-01_keychain_prompt_fix.md`（更早一轮：新会话必弹钥匙串授权，密钥改落 0600 文件）、`session_log_2026-12-01_model_provisioning_and_mse_errors.md`（更早一轮：填模型落地 + MSE 错误路径修复）、`session_log_2026-12-01_defect_fixes.md`（再早一轮缺陷修复）、`session_log_2026-12-01_content_audit_to_rebuild.md`（上一轮完整归档+沉淀，上位总览）、`session_log_2026-12-01_knowledge_wiring.md`（分阶段细节日志）、`session_log_2026-11-30/12-01`（历史会话日志）、`handoff_*`（交接）、`构建与运行状态`、`运行态V3验证`、`UI验收_20261201`；`status/evidence/` 存截图与解码原始证据（`app_ui_20261201.png`、`browser_v3_*`、`decode_devices_*`、`deployed_gateway_smoke_*`、`skill_decision_compare_2026-12-02.md`=技能调用与提示词注入两侧逐轮对比）。

---

## 6. 内容资产（知识库 / 提示词 / 素材 / 语料 / 云端抓取）

判据：**别的地方拿不到、对复刻有用的"内容"在哪。** 这些是逆向工作直接产出/依赖的素材。

### 6.1 知识库（curated knowledge，BM25 RAG 的语料）
- **本地**：`product/server/knowledge/` **195 篇 `.md` / 26 域**（22 技术域 69 篇 + 云端抓回的 mrdayone 122 篇 + office-excel/ppt/word 3 篇）+ `product/sources/Devin-Desktop-0908/server/knowledge/` **65 篇**。域含 michael-design(设计系统)、security、reverse-engineering、web-frontend、data-ml、mrdayone(产品手册)、office-*… 索引靠 `local_brain_gateway/knowledge.py`（纯 BM25，无 embedding/网络）；运行时默认 `KNOWLEDGE_DIR=product/server/knowledge`（`/health` 的 `knowledge_chunks`=2046）。
- **云端对账**：云端 26 域/193 主题；本地已覆盖 21 域；缺的 124 = `mrdayone` 手册 120 + 4 杂项。
- **已补齐**：`design/casebook/cloud_content/docs/`（**产品手册 en+zh-CN 各 61 页，122 篇 Markdown，~1.8 MB**，即 mrdayone 知识域全文）+ `cloud_content/knowledge_misc/chunks.json`（4 杂项 65 段）。

### 6.2 提示词（prompts）
- 云端**无用户导出接口**（`/api/ide-prompts` 仅 admin `?full=1` 回正文）。**权威正文在本地**：`product/server/prompts/` **59 个 `.txt`**（`agent_core.txt`/`agent.txt`/`chat.txt`/`design_*`(15)/`answer_*` 等，明文；`*@*.txt` 变体服务端加密）+ `product/sources/Devin-Desktop-0908/server/prompts/` **37 个**。云端只能取 `version=69d70cd5f636f480` + 17 个功能 flags（`design/casebook/cloud3/ide_prompts.json`）。

### 6.3 素材 / 语料
- **设计知识**：`product/server/knowledge/michael-design/` **20 篇**（调色板库 Curated Palette Library、排版配对、区块蓝图、动效、组件原语）+ 15 个 `design_*.txt` + `brain.py` 的 design 蓝图/颜色契约。
- **文档模板目录**：云端 office 三大域 = **12,874 个模板的结构描述**（Excel 5,853 / PPT 6,420 / Word 601，含文件名/体积/结构/示例文字/主题色）；**只有描述、无原件、无下载端点**；已抽样 65 条（`cloud_content/knowledge_misc`）。
- **代码语料库**：云端 `code_corpus` = 动态 DB（295 万行 npm/pypi/crates API 表面，按包按需生长），非静态可导。
- **UI/字体/图标/图片**：客户端 `app/dist/assets/`（24 个 woff2 字体 KaTeX/AnthropicIcons/FusionPixel + 图标/图片）；`product/logo/`（品牌）；`product/server/{static,account-ui,admin-ui}/`（服务端 UI 资源）。

### 6.4 云端抓取资产（只读实测，存 `design/casebook/`）
- `cloud/`（早期：models/me/ide-prompts/knowledge_domains/search）
- `cloud2/`（31 文件：logo/tools_catalog/changelog/docs/models/prices/ide_update/ide_downloads/crypto_pubkey/knowledge_search/builds_inventory…）
- `cloud3/`（27 文件：usage/billing_catalog/referral_*/integrations/oauth_providers/code-corpus search/ide_key(脱敏)/rankings/ide_releases/云端路由分配）
- `cloud_content/`（docs 手册 + knowledge_misc，见 §6.1）
- `external_assets/`（从外部「本地核心资产库」**补入的我们没有的内容**：builtin-skills + agent-architecture + llm-gateway + `michale` 图标/图片素材 + `docs/` 工程规范 + `tools/kb_search`+eval；详见 `design/casebook/external_assets/README.md`）。**71 个技能包 `all-skills` 已作为产品内置技能迁到 `product/local_brain_gateway/bundled_skills/`，由网关 `/api/skills` 列出（现共 72 条含用户技能）；守卫 `recon/skills2`. **
- 结论与来源：`design/reverse/云端资产缺口_全路由对账.md`、`design/casebook/cloud_content/README.md`。**密钥/JWT 一律脱敏，不入库。**

---

## 7. 逆向案例本 `design/casebook/`

`case.json`（目标/证据哈希/工作假设）、`hypotheses.md`（**H-0001 … H-0038** 结论账本，每条含 Test/Status/Result）、`symbols.md`（符号表）、`timeline/`（27 个版本时间线 + `snap-v*.json` 模块快照 + `run_timeline.py`）、`notes/`、`triage/`、`cloud/`+`cloud2/`+`cloud3/`+`cloud_content/`（云端资产，见 §6.4）、`dumps/`、`extracted/`。要追"某个结论凭什么"，去 `hypotheses.md` 找 H 编号。

---

## 8. 测试与覆盖（怎么判断"做对没做对"）

- **守卫测试**：`product/recon/*/test_*.py`（每个批次一个模块的"缺陷形状"钉子）+ `local_brain_gateway/test_lc1.py` + `recon/browser_ext/mock_harness.mjs`（node）。`run_all.sh` 汇总；上次全绿快照 **110 文件/488 断言/19 node=507**（本轮未重跑）。本轮离线实测 **92 文件/431 Python 断言/19 node=450**，Rust **666 passed / 0 failed**、npm **3949/3949**；深链/知识域/浏览器凭据守卫均做过变异验证。上一轮新增 `recon/knowledge2`、`recon/toolscatalog2`、`recon/cloudbaseline`、`recon/skills2/test_skill_inventory` 四个守卫簇。
- **离线子集** `run_offline.sh`：停网关照跑（CI 用），dist 缺失自动跳过相关批次。
- **覆盖矩阵**：`product/openlumind_core/CAPABILITY_MATRIX.md`（125 模块 V0–V3/CAP，逐条证据路径）+ `recount.py --markdown` 重生 + `recon/recount2` 守卫（矩阵必须新鲜、CAP 需理由、V2 必须被测试钉住）。
- **纪律**：改代码先让测试红、再让全量绿；变异验证前先断言目标文本存在（见 `product/app/AGENTS.md`、`product/README.md` 的两条硬约定）。

---

## 9. 运行态与产物

- **客户端**：`~/Applications/OpenLumind.app`（bundle `ai.openlumind`，0.14.7 基座 + 0.14.31 前端产物，签名 `Lumind Local Signing`，窗口标题 `temp — OpenLumind`）。
- **网关**：容器 `openlumind-local-brain` @ `127.0.0.1:8787`（`/health` 返回 prompts/knowledge_chunks/tools/version）。宿主直跑见 `run_local.sh`。
- **运行数据**：`product/runtime/local_brain/`（模型注册表、MSE 密钥、遥测 sink、skills；gitignore）。
- **冒烟**：`python3 product/scripts/smoke_gateway.py`（真实 HTTP 断言 10 关键端点）。

---

## 10. 约定与红线（接手必看）

- **三区判据**：能跑→`product`，为什么/证据→`design`，原件→`reference`（根 README）。
- **编码行为规矩**：`product/app/AGENTS.md`（源码>配置>文档；没做的不许报做了；退出码就是结论；别只看清单下结论）。
- **相对定位**：脚本按 `dirname $0` 找根，不写死绝对路径；挪整个 `product/` 也能跑。
- **大目录是产物不是源码**：`product/app/{target,node_modules,dist,dist-src,build}`、`product/local_brain_gateway/.venv`、`*.dmg/*.app`、`product/sources/`、`runtime/`、`recon/frontend_extract/out*/` 均 gitignore；`target/` 就占 ~11G，别当代码去读。
- **机密**：云端 JWT / `sk-*` key / 抓到的凭据一律脱敏，不入库（`.gitignore` 挡 `*.key/*.pem/secrets*`）。
- **提交纪律**：跑测试→exit 0→全量绿→再提交；不建 git commit/push 除非明确要求（仓库当前**无 remote**，"推送=本地提交"）。

---

## 11. 在办 / 未决（交接须知）

- **本轮未收口（2026-12-01 20:00–21:25，1.0 五步验收 + 两处缺陷修复，未提交）**：打开、填模型、对话、搜索四步在同一份已装包 `3dd46b45…` 上验过；菜单退出后三个进程全清、8787 放开。窗口拉回：`lib.rs:239` 原来那处兜底在建窗时读不到负值（`-1140,300` 与 `-500,78` 两次重启都落在 `370,78`），改成 `on_page_load` 里复核会让窗口整扇消失（页面照样 `app_start`，`count windows` 一直是 0），最终换成 `on_window_event` 的 `Focused(true)` 分支、只对 `main`；在 `6553c3e4…` 上验到 `-500,78` → `60,40`（可见），但用 `Physical` 换算成点少了一半，源码已改 `Logical(120.0,80.0)` 还没打包。**用户随后说「放弃坐标改动这个问题」，`Focused` 分支已从源码整段撤掉、`lib.rs` 不再碰窗口位置，合同第 5 步的拉回半句一并去掉**；包换回不含坐标分支的 `c5d5c5e6…`，`pkill -9` 清干净后启动，窗口在 `370,79`、`/health` 正常。另查到一条：窗口彻底不出现多半是残留进程——只按主进程名 `pkill -TERM` 时 `openlumind-brain` 与 WebKit 子进程仍在，新进程页面不加载；`pkill -9 -f 'OpenLumind.app/Contents/MacOS'` 清干净即恢复。模型表单吞错误文案已修并打进包（`Request()` 现在读 `detail`），未在界面点过。第五步不全过，`package.json` 仍 `0.14.7`，未合 `main`。详见 `design/status/session_log_2026-12-01_1.0五步验收.md`。
- **上一轮已收口（2026-12-01 晚，已提交 `b888cb5`/`3575e7e`）**：新会话发请求必弹「openlumind-brain 想要访问钥匙串」——根因是 onefile 网关每次启动解包到新的 `_MEIxxxx` 副本，钥匙串 ACL 记不住这个临时身份；`credentials.py` 改为 0600 本地文件 `model-credentials.json`，`read` 只在缺失时尝试迁移一次旧条目。守卫 `DefaultBackendTests` 变异验证过；装好的 8787 端到端对话 200、无弹窗；重装包 `michael-ide 15056b33…` / `openlumind-brain c0e589ed…`，离线 450 ALL GREEN。详见 `design/status/session_log_2026-12-01_keychain_prompt_fix.md`。
- **上一轮已收口（2026-12-01 下午，已提交 `20c89f9`/`1330efe`）**：网关在 MSE 通道下对 4xx/5xx 回明文真状态码（上游 402 不再被包成 200 密文、不再显示成 `invalid UTF-8 SSE data`）；模型缺密钥回 400 人话；填模型到窗口里出中文的链路打通，重装包 `0b95fb2c…`。详见 `design/status/session_log_2026-12-01_model_provisioning_and_mse_errors.md`。
- **更早一轮已收口（缺陷修复，未提交/未重建冻结包）**：深链 `openlumind://signin` 配置/回调/gate 三处一致；知识域白名单与工具说明同步 26 域；浏览器 loopback 控制桥加 0600 共享文件凭据鉴权（不防同用户恶意进程读文件）；`files.rs` 测试根表竞争隔离。Rust 666 / npm 3949 / 离线 recon 449 全绿，守卫均变异验证。详见 `design/status/session_log_2026-12-01_defect_fixes.md`。
- **上一轮已收口（云端内容接入 + P0–P4，commit `40cd939`）**：云端 26 域知识已接入运行时（docker `/health` `knowledge_chunks`=2046，冻结包同口径）；工具目录 86=45 schema + 41 定性；技能核清「客户端 220 真技能 / 产品接 71 / 151 已登记缺口」；云端版本基线 + 三条离线守卫。详见 `design/status/session_log_2026-12-01_knowledge_wiring.md`。
- **仍留（未做，非阻塞）**：① 冻结 `.app` 已重建并安装（第七会话末），端到端 `smoke_frozen` 通过（managed/knowledge_chunks 2046/assembly/清理）；② 151 个技能正文未导入（见 `product/recon/skills2/SKILL_POLICY.md`）；③ 23 个编排工具定性为「本地 agent loop 替代」，未本地实现。历史版本二进制 32 tag 已下载（见下）。
- **CAP（永久封顶，11 项，单列不计分母）**：`agent_pay/agent_wallet/agent_mail/mid_system/chat_dialect/upstream_shape`（云语义）、`tee`（SGX/TEE）、`mobile*`（环境，暂缓）。理由见 `CAPABILITY_MATRIX.md`。
- **云端未取**：admin 运营 live 数据（83 端点 403，接口/算法已在 `product/server/src` 还原，缺的是生产库实时行）；推理/生成（17 端点，非资产）；历史版本二进制 **32 tag 已全量下载**（`reference/installers/history/`，967 MB，清单 `design/casebook/cloud2/builds_downloaded_2026-12-01.json`；v0.1.0/v0.1.1 云端 404）。
- **已明确的下一步**：`design/status/复刻进度总览.md` 尾部"下一步" + `design/reverse/云端资产缺口_全路由对账.md`。

---

## 12. 完整文件清单

逐文件、带字节数的**全量清单**见 [MANIFEST.md](MANIFEST.md)（git 跟踪 4,125 文件 + 未跟踪/在办 6 项，按目录分组 + 扩展名统计 + 逐路径）。树变了就重跑 `python3 product/scripts/gen_manifest.py`。
