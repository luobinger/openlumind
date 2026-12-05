# 会话日志 — 云端内容接入与口径收口（2026-12-01 第六、七会话）

> 起因：对账「MDO 云端 vs 本地」发现——云端内容已抓齐且与线上当前一致，但最大的知识域 mrdayone(120 主题)、office 三域、backend-api 缺主题只在 `design/casebook` 当证据，**运行时从没加载**；工具/技能/版本口径散乱。本会话把内容接进运行时，并把工具/技能/版本/口径全部收口、加守卫。

## 一、做了什么

### P0 知识接入运行时
- 新增 `product/scripts/import_cloud_knowledge.py`：从 `design/casebook/cloud_content` 把 mrdayone(122 篇)/office 三域/delivery-red-lines 物化进 `product/server/knowledge/`（幂等，provenance 写 `_cloud_knowledge_manifest.json`）。server/knowledge 现 **195 篇 / 26 域**。
- `brain.py`：`_DEFAULT_KNOWLEDGE` 优先 `server/knowledge`（缺失才回退 0908/legacy），修掉「容器 65 / 仓库 69 / 手册缺失」三套口径。
- `Dockerfile` 改 `COPY server/knowledge`；`.dockerignore` 放行 `server/knowledge/**`。
- `knowledge.py`：`exclude` 支持集合；`GENERAL_EXCLUDE={michael-design,mrdayone,office-*}`——手册/模板不进通用自动注入，只在显式 `domain` 检索时返回。
- `local_api.py`：`/api/knowledge/search` 原本是只回 `[]` 的 **GET 空桩**（真实客户端用 **POST**，等于该工具永远无结果）。改为 POST(+GET 别名)接真 BM25 索引，返回 `{results:[{domain,topic,section,text,score,source}]}`。
- 冻结包齐平：`build_brain.collect_resources` 的 knowledge 改取 `server/knowledge`（随包 26 域 / 2046 chunks）。

### P1 工具目录定性
- `recon/toolscatalog2/catalog_reconciliation.json`：86 云工具中 45 个对上本地 144 叶子 schema（含前缀/后缀族），41 个逐个定责（orchestration_replaced 23 / client_side 11 / family_alias 7，均带 disposition）。守卫 `test_catalog_coverage`。

### P2 技能核清
- 从真机 `/Applications/Mr. Day One.app` 二进制重抽：**222 frontmatter / 220 唯一技能名**，与 `skill_names.txt` 逐名一致、正文内嵌 → 220 真技能。产品接 71（策展），151 为已登记缺口（正文与 references/license 交织，不做低质批量导入）。产出 `scripts/audit_client_skills.py`、`recon/skills2/client_skill_manifest.json`、`SKILL_POLICY.md`、守卫 `test_skill_inventory`。

### P3 版本基线
- `scripts/probe_cloud_content.py`（只读探测 version/知识域/工具目录/文档/changelog）+ `cloud_content_baseline.json`（version `69d70cd5f636f480`/26 域/86 工具/8 文档/123 changelog）。离线守卫 `recon/cloudbaseline` 与 `cloud2/cloud3` 抓包逐项对齐。

### P4 度量诚实性 + 文档口径
- 基线知识域数 ↔ 运行时 `server/knowledge` 域目录数绑定（cloudbaseline 守卫第 6 段）。
- 三份 reverse 文档加「口径勘误」：`prompts 21→59`、`tools 162→144`、`knowledge 64/65→69`（+运行时 26 域/195 篇）、`migrations 22→104`。

### 顺带修
- `prompt_graph_v3.py` 4 处 `open().read()` 未关文件 → ResourceWarning 的 “traceback” 误伤 `run_all`，改 `with open`。

## 二、验证（实测）

- 容器 `/health`：`knowledge_chunks` **893 → 2046**，`tools`=142(v2 口径，v3 装配用 144)。
- 线上 `POST /api/knowledge/search`：`backend-api/delivery-red-lines`(curated)、`mrdayone/agent-modes.zh`(official_docs)、`office-ppt` 均命中。
- 冻结资源：`collect_resources(None)` = 195 知识文件 / 26 域 / 2046 chunks，`validate_inputs` OK。
- 新守卫（含变异验证）：knowledge2 16+9、toolscatalog2 7、skills2 inventory 10、cloudbaseline 9、runtime_bundle 6（含随包知识 parity 用例）。
- 全量 `run_all.sh`：**110 文件 / 488 断言 / 19 node = 507 ALL GREEN**；离线 `run_offline.sh`：**92 / 427 / 19 = 446 ALL GREEN**。
- `smoke_gateway.py`（活网关）10/10。

## 三、提交

- `40cd939` feat(knowledge): 云端26域知识接入运行时 + P1-P4 守卫（144 文件）。
- 本会话随后追加：技能策略件/工具定责 disposition/文档口径勘误/INDEX/进度/本日志/MANIFEST（见下一次提交）。

## 四、仍留（未做，非阻塞）

1. 冻结 `.app` 字节包未实际重建（需 PyInstaller/Rust 工具链、动安装态）；资源管线已验证，重建+窗口验收是下一步。
2. 151 个技能正文未导入（`SKILL_POLICY.md` 有决策与复现路径）。
3. 23 个编排工具定性为「本地 agent loop 替代」，未本地实现。
4. 历史版本二进制 32 tag 未下。

## 五、冻结 App 重建（第七会话末）

`install_app.sh build` → `install` 成功，把随包冻结网关重建为带 26 域知识的新版并装入 `~/Applications/OpenLumind.app`：

- 构建链：`prepare_dist.sh`（OK）→ `uv` venv + `build_brain.py`（PyInstaller，资源 `{files:1345, knowledge_chunks:2046, tools:142}`）→ `CI=true pnpm tauri build --bundles app`。签名 `Lumind Local Signing` / `ai.openlumind`。
- 安装：备份 `~/Applications/OpenLumind.app.bak-20261201-145110` → 拷新包 → 验签 + `openlumind-brain --check-resources`（2046）。
- 运行验证：新 App 启动后 `127.0.0.1:8787` 由随包 `openlumind-brain` 持有（`managed:true`），`/health` `knowledge_chunks` **893 → 2046**；运行进程 `_MEIPASS/knowledge/mrdayone`=122 篇 + office-excel/ppt/word 全在。
- 产物哈希：`michael-ide` sha256 `c966da5f2eeb9c2bcb409c0c0429e892b6a9b3f73e5563d742d5c08c26b9a984`；`openlumind-brain` sha256 `e6fa1ddd142b8afe0c2df99bcbd646a319980003b0153b8c439edaa4e67ece5a`。
- 注意：App 现占 8787（managed），`run_all` 的 2 个 `recon/mse` 活测会因鉴权失败（环境所致，非代码）；对 docker 网关实测 2/2+4/4 通过。CI 口径看 `run_offline`。docker 容器保持 Exited 备用。

## 六、历史版本二进制下载（32 tag）

- `builds_inventory.json` 里 32 个可下载历史版本（v0.3.89 → v0.14.31，共 967 MB）用公开端点 `/api/ide/update/download/v{V}/Mr.Day.One_{V}_aarch64.dmg` 全量下载到 `reference/installers/history/`（gitignore，只作版本时间线 diff 来源）。
- 逐个体积与 inventory 期望值比对：**32/32 全匹配，零失败**。清单 `design/casebook/cloud2/builds_downloaded_2026-12-01.json`。`unavailable` 的 v0.1.0/v0.1.1 仍 404（云端没有）。
- 复现：`bash /tmp/fetch_hist.sh`（逻辑=按 inventory 逐 tag curl -fL + stat 校验）。

## 七、重建后冻结网关 e2e（smoke_frozen）

- `recon/runtime_bundle/smoke_frozen.py --scratch-root /tmp/ol_smoke` 对**新构建的侧车二进制**做整链验证：`health_proof=matched`（managed 身份证明）、`knowledge_chunks=2046`、`tools=142`、`/api/ide/assemble` ok、无 token 401 / 配 token 200、未配置模型 400、**owner 崩溃后端口释放且 bootloader+server 进程退出**。即「可交付的冻结网关」端到端可用，不只是资源在位。
