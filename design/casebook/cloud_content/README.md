# 云端内容资产拉取（知识库 / 语料库 / 提示词 / 技能）— 2026-12-01

> 目标：只拿**对本地复刻有用**的内容资产（知识库、语料、提示词、技能），不管运营/账单数据。
> 手段：以 `product/server/src` 全量路由 + `code.mrday.one` 只读实测。密钥一律脱敏，不入库。

## 结论速览

| 资产 | 云端是否有「直接导出」接口 | 我们拿到的情况 |
|---|---|---|
| 提示词 | **否**（`/api/ide-prompts` 仅 `role==admin && ?full=1` 才回正文；普通号 payload 恒空） | 正文已在本地源码 `product/server/prompts`（59 个 `.txt` 明文，含 `agent_core.txt` 等）；云端只能取到 `version=69d70cd5f636f480` + 17 个功能 flags（存 `cloud3/ide_prompts.json`） |
| 云端技能 | **否**（`/api/skills`=本人，恒 `[]`；`/api/admin/skills`=403） | 无「云端技能库」这种东西；技能是**用户自建**（存 `user_skills` 表）或客户端内嵌。本机 `~/Library/Application Support/ai.openlumind/.../SKILL.md` 仅 1 个 |
| 知识库 | **部分**（`/api/knowledge/domains` 列全 193 主题；`/api/knowledge/search` 只能按查询取，**20 条/次封顶**；无 bulk） | 21/26 域本地已有；缺的 124 主题 = `mrdayone` 手册 120 + 4 杂项。手册由文档站整包直取（下方），杂项用 search 补齐 |
| 代码语料库 | **否**（`/api/code-corpus/search` 按包/查询 20 条；`/stats`、`/seed` = 403 admin） | 它是**动态增长**的 DB（实测 295 万行：npm 76 万 / pypi 140 万 / crates 72 万 / 官方文档 7.6 万，按需抓 `.d.ts`/`.pyi` API 表面）。非静态可整包资产，未拉取（见下"策略"） |

## 一、提示词（prompts）

- 服务端逻辑（`src/prompts.rs::ide_prompts`）：`full = claims.role=="admin" && ?full=1`；非 admin 时 `prompts:{} tools:[]`，只回 `version` 哈希 + `flags`。实测 `/api/ide-prompts` 与 `?full=1` 都是 535 B、`prompts {}`、`tools []`。
- 因此**云端不向普通账号导出提示词正文**（这正是它"不再随客户端发版、改文件即热更"的设计）。
- 权威全量正文**已在本地源码**：`product/server/prompts/` 59 个 `.txt`（明文，`agent_core/agent/chat…` 均可读；`*@*.txt` 变体为服务端加密文件，逻辑在 `prompt_crypto::decrypt`）。另一份 `product/sources/Devin-Desktop-0908/server/prompts/` 40 个。两份可互校。
- 能额外从云拿到的只有 **版本 `69d70cd5f636f480` + flags**（`answer_check/auto_review/dashboard/design_canvas/doc_translate/docs/driver_skill/harmonyos/idle_tool_result_clearing/miniprogram/task_acceptance/tasks/turn_scope/video_edit/vuln_skills/wechat_article/xiaohongshu`），已存 `cloud3/ide_prompts.json`。

## 二、云端技能

- `/api/skills`（GET）= 当前账号自建技能数组，实测 `[]`；`PUT` 才是写。`/api/admin/skills`（全员技能）= 403。
- 结论：**没有"云端技能库"可导出**。技能要么是用户自建（DB `user_skills`），要么随客户端内嵌（本地）。要技能内容=自己去写/本地提取，不是拉云端。

## 三、知识库（本轮重点，已拉）

云端 `knowledge/domains` = 26 域 / 193 主题；与本地 `product/server/knowledge`(69)+`sources/...`(65) 对账：

- **21 个域本地已全有**（零缺失）：blockchain/data-ml/database/devops/ecommerce/education/finance/gaming/healthcare/iot-embedded/legal/marketing/michael-design/mobile/penetration-testing/reverse-engineering/saas/security/systems-programming/ui-ux/web-frontend。
- **缺 124 主题**：`mrdayone` 120（产品官方手册 `*.en`/`*.zh`）+ `backend-api/delivery-red-lines` + `office-{excel,ppt,word}` 模板清单 3 条。

### 3.1 手册（mrdayone）→ 文档站整包直取
`https://mrday.one` 是同一套手册的 SSR 文档站，`sitemap.xml` 可得全量。抓取器 `product/scripts/fetch_mrday_docs.py` 取 **en + zh-CN 各 61 页（122/122 成功，约 1.8 MiB）** → `design/casebook/cloud_content/docs/<lang>/<slug>.md`（HTML`<article>`→Markdown，保留标题/列表/代码块/链接/图片）；`docs/index.json` 为清单。

### 3.2 杂项 4 主题 → search 补齐
`POST /api/knowledge/search {corpus:false, domain, top_k}` 分主题捞块 → `design/casebook/cloud_content/knowledge_misc/chunks.json`（65 段：delivery-red-lines 6、office-excel 23、office-ppt 24、office-word 12）。这些是模板清单类，chunk 即为要点。

## 四、代码语料库（不拉，说明原因与用法）

`src/code_corpus.rs`：把 npm/pypi/crates 公开包的 **API 表面**（`.d.ts`/`.pyi`/官方文档）抽进 server 自己的 `code_corpus` 表，**按需生长**（谁问到一个没收录的包就现拉现抽）。实测生产库 295 万行。它不是"一份可下载语料文件"，而是第三方包 API 的实时索引：

- 整包导出不现实（且价值低——要的是"某个包某函数签名"，不是全量）。
- 对本地复刻的正确做法不是"拉全量"，而是**在我们自己的网关实现同款"按包名按需抓 `.d.ts` 抽取"**（本地 SQLite 存），谁用谁长，不依赖云。这条列入后续实现建议，不在本轮"拉取"范围。

## 五、文件索引

```
design/casebook/cloud_content/
├── docs/{en,zh-CN}/<slug>.md   # 产品手册 122 页（mrdayone 知识域全文，en+zh-CN）
├── docs/index.json             # 122 条 {lang,slug,url,http,md_bytes}
├── knowledge_misc/chunks.json  # 4 个非手册缺失主题的检索块
└── README.md                   # 本文
product/scripts/fetch_mrday_docs.py   # 可复现抓取器（--langs/--out）
```

## 六、复现

```bash
python3 product/scripts/fetch_mrday_docs.py --langs en,zh-CN   # 手册
# 杂项主题检索见 git 历史（search {corpus:false}）；token 来自
# ~/Library/Application Support/ai.devin.ide/settings.json 的 ai-config.apiKey（不入库）
```

红线：所有抓取只读；`/api/i18n/pack`、`/v1/*` 推理、`billing/checkout`、`redeem`、`referral/withdraw` 等会扣费/写库的一律不碰；密钥/JWT 脱敏。
