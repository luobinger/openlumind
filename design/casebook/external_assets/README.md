# external_assets — 从「本地核心资产库」补入的外部独有内容（2026-12-01）

> 来源：`/Users/luobinger/Documents/本地核心资产库/local-assets`（一个给 Codex/Hermes/Claude/Ekko 共享的通用 Agent 知识+技能库，14M）。
> 经逐文件对照，该库与本仓库**同源**（Mr. Day One server 0.14.31 的 knowledge/prompts），但被改造成通用库并**把 `michael-design` 改名为 `lumind-design`**。
> 本目录**只补入我们没有的部分**，不覆盖、不重复已有的 21 个技术知识域与提示词。密钥扫描：干净。

## 一、补入的内容（外部有、我们没有）

> 更新（技能接入）：`all-skills` 已迁到 `product/local_brain_gateway/bundled_skills/`，成为**产品内置技能**，由网关 `/api/skills` 列出（71 个），不再放在 design 侧。

| 路径 | 内容 | 规模 |
|---|---|---|
| ~~`knowledge/all-skills/`~~ → **`product/local_brain_gateway/bundled_skills/`** | Mr. Day One 71 个技能包（**已迁入 product 侧内置技能目录，经网关 `/api/skills` 提供给客户端**；本目录不再保留副本） | 71 个 `<skill>/SKILL.md`（+references） |
| `knowledge/builtin-skills/` | 内置技能规范：ui-design / native-ui-design / engineering-and-quality / workflow-authoring | 5 md |
| `knowledge/agent-architecture/` | agent-design-antipatterns（agent 设计反模式） | 1 md |
| `knowledge/llm-gateway/` | protocol-translation-and-prompt-caching（协议翻译与提示词缓存） | 1 md |
| `knowledge/michale/` | **设计素材**：22 个 Lucide 24px SVG 图标 + 8 张真实图片（人物/场景） | 800 KB |
| `docs/` | 9 篇工程规范：反幻觉协议+提交计划、可维护性、字体、扩展、growth-system、keyboard-shortcuts、capabilities.example.json、parked/executors.contract.mjs | 120 KB |
| `tools/kb_search.py` + `tools/eval/` | 零依赖 BM25 检索工具（照搬 server/src/knowledge.rs 判据）+ 回归评测集（knowledge_eval.jsonl + run_eval.py + README） | 300 KB |
| `knowledge/_zh_terms.json` | kb_search 的中英桥接表（仅随检索工具附带） | — |

## 二、刻意**没有**补入（以及原因）

- **21 个技术知识域**（backend-api/blockchain/data-ml/database/devops/ecommerce/education/finance/gaming/healthcare/iot-embedded/legal/marketing/mobile/penetration-testing/reverse-engineering/saas/security/systems-programming/ui-ux/web-frontend）：我们 `product/server/knowledge` 已有，48/49 篇逐字一致、1 篇仅品牌改名 —— 不重复导入。
- **prompts（59）**：我们 `product/server/prompts` 已有同名文件；外部版把 `michael-design`→`lumind-design` 改名，且 `tools.json`/`prompt_graph.json` 也带品牌差异 —— **不覆盖**我们的版本。
- **`provenance/`**：那是外部库自身的治理/迁移记录（引用其私有路径与快照），对本仓库无内容价值。
- **`prompts/SOUL.md`**：Ekko/Hermes「个人知识管家」人格，属外部那套 agent 的身份，不是本项目（OpenLumind）的内容。

## 三、注意

- 外部用 `lumind-design` 命名；**我们坚持 `michael-design`**，不要用外部的品牌串替换我们的语料/提示词。
- 这些是**内容资产**（多为第三方开源技能的文档），仅供本地检索/参考；不进产品运行链路。
- `tools/kb_search.py` 用法（在本目录下可独立跑）：`python3 tools/kb_search.py "连接池" -k 5 --full`；默认检索 `knowledge/` 下本目录已导入的子集。
