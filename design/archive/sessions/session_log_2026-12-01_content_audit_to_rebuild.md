# 会话完整归档：云端内容对账 → 接入运行时 → 口径收口 → 冻结 App 重建（2026-12-01）

> 这是一次连续对话的**完整归档 + 沉淀**，覆盖从「熟悉项目」到「重建可交付 App」的全过程。分阶段细节日志另见 `session_log_2026-12-01_knowledge_wiring.md`（本文件是它的上位总览 + 对话线）。所有数字均为本轮实测。

## 0. 范围与起点

- 目标仓库：OpenLumind（Mr. Day One `ai.devin.ide` 0.14.31 的本地化重建）。
- 本轮主线：**把「云端已抓取、本地没接」的内容接进运行时**，并收口工具/技能/版本/口径，最后**重建可交付的自包含 App**。
- 红线：一度「先不要动文档」，后续获准；密钥/JWT 不入库；提交按用户口径「本地提交即完成」。
- 不涉及：模型推理本身、admin live 运营数据、mobile 真机。

## 1. 对话时间线（逐轮）

1. **熟悉项目**：读 README/INDEX/PRODUCT/进度总览/AGENTS + 关键源码，给出项目结构、运行链路、现状（125 模块 V3=6/V2=108/CAP=11，85.8%）。
2. **云端 vs 本地全量对账**（只读，不改文档）：用本机 `ai-config.apiKey`（JWT）对 `https://code.mrday.one` 只读探测，逐块比对提示词/知识/工具。
3. **要建议** → 给出 P0–P4 路线。
4. **从 P0 动手**：知识接入运行时。
5. **剩下的全部执行**：P0 尾巴（冻结包知识对齐）+ P1–P4。
6. **继续 2-3-4 后完善文档与日志**：技能/工具定性 + 口径勘误 + INDEX/进度/会话日志。
7. **开始重建**：`install_app.sh build` → `install` → 启动验 `/health`。
8. **继续**：重建后 e2e（`smoke_frozen`）+ 下载 32 个历史版本二进制。
9. **本轮**：形成本完整归档 + 对话沉淀。

## 2. 阶段一：云端 vs 本地对账（结论）

- **云端内容已抓全且与线上当前完全一致**（本轮再次实测确认）：`/api/ide-prompts` 只回 `version=69d70cd5f636f480` + 17 flags（prompts/tools 正文恒空）；知识域 26 / 193 主题（mrdayone=120）；工具目录 86；文档 8 页；changelog 123；模型 22。与 `design/casebook/cloud2|cloud3` 快照逐项一致，无版本漂移。
- **真正的缺口是「接线」不是「抓取」**：云端缺的 4 个知识域（mrdayone 120+office 3）以及 backend-api 的 delivery-red-lines，只在 `design/casebook/cloud_content` 当证据，**运行时从没加载**；运行时只挂了 0908 旧 65 篇。
- **口径散乱**：文档里 prompts「21」、tools「162」、knowledge「64/65」都是早期 `converged/server` 快照数；现权威 `product/server` 为 **59 / 144 / 69**。

## 3. 阶段二：P0 知识接入运行时

- `product/scripts/import_cloud_knowledge.py`：把 `cloud_content` 的 mrdayone(122 篇)/office 三域/delivery-red-lines 物化进 `product/server/knowledge`（幂等；provenance `_cloud_knowledge_manifest.json`）。`server/knowledge` 变 **195 篇 / 26 域**。
- `brain.py`：`_DEFAULT_KNOWLEDGE` 优先 `server/knowledge`（缺失回退 0908/legacy）。
- `Dockerfile`：`COPY server/knowledge /app/knowledge`；`.dockerignore` 放行 `server/knowledge/**`。
- `knowledge.py`：`exclude` 支持集合 + `GENERAL_EXCLUDE={michael-design,mrdayone,office-*}`（手册/模板不进通用自动注入）。
- `local_api.py`：`/api/knowledge/search` 由**空 GET 桩**改为 **POST(+GET 别名)接真 BM25**，返回 `{results:[{domain,topic,section,text,score,source}]}`（mrdayone→official_docs，余 curated）。
- 冻结包齐平：`build_brain.collect_resources` 的 knowledge 改取 `server/knowledge`（随包 26 域/2046）。
- 效果：docker `/health` `knowledge_chunks` **893 → 2046**；线上 POST 命中 backend-api/delivery-red-lines、mrdayone/agent-modes.zh、office-ppt。

## 4. 阶段三：P1–P4 收口 + 守卫

- **P1 工具目录定性**：`/api/tools/catalog` 86 名 = **45** 对本地 144 叶子 schema（含前缀/后缀族）+ **41** 登记（orchestration_replaced 23 / client_side 11 / family_alias 7，均带 disposition）。守卫 `recon/toolscatalog2`（7）。
- **P2 技能核清**：客户端二进制 **220 真技能**（222 frontmatter/220 名，与 `skill_names.txt` 一致，正文内嵌）；产品接入 **71**（策展），**151 为已登记内容广度缺口**（正文与 references/LICENSE 交织，不做低质批量导入）。决策 `product/recon/skills2/SKILL_POLICY.md`，权威名册 `client_skill_manifest.json`，守卫 `recon/skills2/test_skill_inventory`（10）。
- **P3 版本基线**：`product/scripts/probe_cloud_content.py`（只读探测）+ `cloud_content_baseline.json`（version `69d70cd5f636f480`/26 域/86 工具/8 文档/123 changelog）；离线守卫 `recon/cloudbaseline`（9）与 `cloud2/cloud3` 抓包逐项对齐。
- **P4 度量/口径**：基线知识域数 ↔ 运行时 `server/knowledge` 域目录数绑定；三份 reverse 文档加「口径勘误」；INDEX/进度同步。
- **顺带修**：`prompt_graph_v3.py` 4 处 `open().read()` 未关文件（ResourceWarning 的 “traceback” 误伤 `run_all`）。

## 5. 阶段四：冻结 App 重建 + e2e

- **构建**：`install_app.sh build` = `prepare_dist.sh`（四补丁+bootstrap，幂等）→ `uv` venv + `build_brain.py`（PyInstaller，资源 `{files:1345, knowledge_chunks:2046, tools:142}`）→ `CI=true pnpm tauri build --bundles app`。签名 `Lumind Local Signing` / `ai.openlumind`。
- **安装**：备份 `~/Applications/OpenLumind.app.bak-20261201-145110` → 拷新包 → 验签 + `openlumind-brain --check-resources`（2046）。
- **运行验证**：新 App 启动后随包 `openlumind-brain` 占 `127.0.0.1:8787`（`managed:true`），`/health` `knowledge_chunks` **893 → 2046**；运行进程 `_MEIPASS/knowledge/mrdayone`=122 + office 三域在。
- **端到端**：`recon/runtime_bundle/smoke_frozen.py --scratch-root /tmp/ol_smoke` 对新侧车全过——`health_proof=matched` / `knowledge_chunks=2046` / `tools=142` / `assembly=ok` / 无 token 401·带 token 200 / 未配置模型 400 / **owner 崩溃后端口释放且 bootloader+server 退出**。
- 产物哈希：`michael-ide` `c966da5f…`；`openlumind-brain` `e6fa1ddd…`。

## 6. 阶段五：历史版本二进制 32 tag

- `builds_inventory.json` 的 32 个可下载版本（v0.3.89 → v0.14.31，**967 MB**）用公开端点 `/api/ide/update/download/v{V}/Mr.Day.One_{V}_aarch64.dmg` 全量下到 `reference/installers/history/`（gitignore，作版本时间线 diff 源）。逐个体积与 inventory **32/32 全匹配、零失败**。清单 `design/casebook/cloud2/builds_downloaded_2026-12-01.json`。v0.1.0/v0.1.1 云端 404。

## 7. 度量与测试（最终）

- 覆盖矩阵（recount，未变）：**V3=6 / V2=108 / V1=0 / CAP=11 / ???=0**，分母 114，加权 **85.8%**。
- 离线子集（CI 口径，停网关可跑）：**92 文件 / 429 断言 / 19 node = 448 ALL GREEN**。
- 全量 `run_all`：**110 文件 / 488 断言 / 19 node = 507**（最后一次在 docker 网关持有 8787 时全绿）。**注意**：当运行中的 App 冻结网关占 8787（`managed`）时，`recon/mse` 2 个活测会因鉴权失败——环境所致非代码；对 docker 网关实测 mse `2/2 + 4/4` 通过。CI 以 `run_offline` 为准。
- 新增守卫簇：`knowledge2`(16+9)、`toolscatalog2`(7)、`skills2`(10)、`cloudbaseline`(9)、`runtime_bundle`(6，含随包知识 parity 用例)。均做过变异验证。

## 8. 本轮提交清单（本地）

- `40cd939` feat(knowledge)：云端 26 域知识接入运行时 + P1–P4 守卫（144 文件）。
- `8e8a5a3` docs(knowledge)：口径勘误 + 进度/INDEX/会话日志 + 技能策略/工具定责 + MANIFEST。
- `7b1dac0` docs(status)：记录冻结 App 重建（893→2046，哈希、运行验证）。
- `c29a977` chore(assets)：下载 32 历史版本二进制 + 记录重建后 e2e + MANIFEST。
- 口径：「推送」= 本地提交即完成（无 remote 依赖）。

## 9. 关键决策与沉淀（durable）

1. **内容 vs 接线要分开看**：云端内容「已抓全且与线上一致」≠「运行时已用」。本轮最大价值是把 mrdayone/office 从证据接进产品，而不是再抓。
2. **提示词正文只能以源码为真源**：云端只回 version 哈希 + flags，正文永不下发；一致性靠源码推断，用基线钉 version 漂移即可，不做逐字在线校验。
3. **技能 71 是受支持集**：客户端 220 真技能、产品接 71、151 是登记缺口；二进制正文与 references/LICENSE 交织，不做低质批量导入（宁可漏报不要误报）。
4. **工具目录 86 = 45 schema + 41 定性**；41 里 23 是「本地 agent loop 替代」的编排层，不注入模型工具表。
5. **两份 8787 冲突是常态**：docker 网关（`managed:false`）与 App 随包冻结网关（`managed:true`）互斥占 8787；跑 `run_all` 的 mse 活测要在 docker 持有 8787 时；CI 看 `run_offline`。
6. **冻结包与 docker 知识必须同口径**：`build_brain.collect_resources` 与 `Dockerfile` 都取 `server/knowledge`，否则成品 App 会停在旧 65 篇/893 段。
7. **交付要打到运行镜像/真实二进制**：`smoke_gateway`（活 docker）与 `smoke_frozen`（真侧车）互补，TestClient 不能替代。

## 10. 仍留 / 下一步（非阻塞，judgment-held）

1. **151 技能正文导入**（质量敏感）：需「抽块→切掉 references/license→逐篇质量校验」的抽取器 + staging 抽检，再逐批并入 `bundled_skills`。当前仅策略定稿。
2. **23 编排工具本地实现**：先定哪几个产品真需要（task_* 对任务中心、sessions 对会话面板…），再逐个实现，不无脑补。
3. **admin live 运营数据**（83 端点 403）：需 admin 凭证，接口/算法已在源码还原。
4. **重建后 UI 全量窗口验收**（登录/模型/流式/搜索/菜单退出）：需真实模型配置 + GUI 自动化；本轮已用 `smoke_frozen` 覆盖网关侧，UI 侧待人工/授权。

## 11. 复现入口

```bash
# 知识物化 + 索引（幂等）
python3 product/scripts/import_cloud_knowledge.py
# 云端版本基线探测
python3 product/scripts/probe_cloud_content.py            # 0=一致 / 1=漂移 / 2=无法探测
# 守卫
bash product/recon/run_offline.sh                          # CI 口径，全绿
bash product/recon/run_all.sh                              # 需 docker 网关持有 8787
# 冻结 App：构建/安装/回滚
bash product/scripts/install_app.sh build
bash product/scripts/install_app.sh install
bash product/scripts/install_app.sh rollback
# 冻结网关 e2e
product/local_brain_gateway/.venv/bin/python product/recon/runtime_bundle/smoke_frozen.py --scratch-root /tmp/ol_smoke
# 历史二进制
bash /tmp/fetch_hist.sh
```
