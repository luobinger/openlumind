# 技能/工具到底在本地还是云端？——二进制实证

> **口径勘误（2026-12-01）**：下文「tools.json 162 / prompts 21 / knowledge 65」为早期 `converged/server` 备份口径；现权威 `product/server` 为 **tools.json 144 / prompts 59 个 .txt / knowledge 69 篇·22 域**。技能「220 个」属实（客户端二进制 220 真技能、正文内嵌），但产品当前仅接入 **71** 个（策展集），其余 151 个为已登记的内容广度缺口——详见 `product/recon/skills2/SKILL_POLICY.md` 与 `client_skill_manifest.json`。

> 方法：直接扫 `Mr. Day One` 0.14.31 二进制与其内嵌命令表；对照 `converged/server` 真源。所有数字均为本轮实测。

## 结论（一句话）
**你猜的"很多技能在云端"对 0.14.31 这版恰好不成立：技能是本地内嵌的（220 个，全文可抠）；真正在云端的是"大脑"——系统提示词、知识库、意图/工具编排（prompt graph）、以及模型推理。**

## 分组件实测

| 组件 | 位置 | 证据 | 能否本地化 |
|---|---|---|---|
| **技能 SKILL.md（playbook）** | **本地内嵌** | 扫到 **222 个 frontmatter 块 / 220 个唯一技能名**，正文连续可抠；模块 `bundled_skills.rs` | **可直接提取**（已存 `design/casebook/extracted/skill_names.txt`） |
| **工具实现（125 模块）** | 本地代码 | 125 个 `src-tauri/src/*.rs`；内嵌命令表（`browser_* mcp_* git_* term_* session_* …`） | 逆向/移植（0.3.90 有 72% 旧命令） |
| **工具注册表/命令名** | 本地内嵌 | 二进制内一整块命令名字符串；0.3.90 的 136 命令中 **98 个(72%)** 在 0.14.31 仍出现 | 可提取 |
| **工具 schema（162）+ 系统提示词（agent/chat/design_system）** | **云端/网关注入** | `design_system.txt`/`agent.txt`/`chat.txt` 首句在二进制 **0 命中**；`/responses`(13) `/v1/responses`(2) `/api/me`(7) 在；`/api/ide-prompts` 0 | **服务端源码里有**（`converged/server/prompts/` 21 文件 + `tools.json` 162 工具）→ 可搬本地 |
| **知识库（65 域）** | **云端** | 抽 56 个知识文件首句，二进制仅 **3/56** 命中；`/api/knowledge/*` 0 命中 | 服务端 `knowledge/` 源码在 → 可搬本地 |
| **意图分类 / prompt-graph / 模型路由** | **云端** | 0.3.90 注释：gateway 注入真 prompt+schemas+prompt graph | 需在本地网关重写（逻辑可从 server 源码+交互 diff 还原） |
| **模型推理** | 云端 | `AiConfig.base_url` 指网关 | 换你的自定义 API |

## 版本演化（为什么会有"在云端"的错觉）
- **0.3.15**：`local_knowledge.rs`/`local_skills.rs`/`local_prompt.rs` + 打包 `resources/upstream-server` → **几乎全本地**。
- **0.3.90**：去资源、改薄客户端，prompt/工具 schema 由网关注入 → **看起来"都在云"**。
- **0.14.31**：**技能重新 bundle 到本地**（`bundled_skills.rs`，220 个），但**提示词/知识/编排仍留云端** → **混合**：技能本地、大脑在云。

## 对"本地化客户端"的含义
- **技能（你最看重的之一）**：完全可本地自给——直接从二进制提取那 220 个；配合 `skills_fetch_file` 的落地机制即可用。
- **工具调用**：实现是本地代码（源码骨架 + 可逆），schema 文本在 `tools.json`，都可搬到本地。
- **"大脑"（prompt/知识/编排）**：不是黑箱——`converged/server` 里有 prompts(21)、knowledge(65)、tools(162) 三份真源，可在你的本地网关里重建。
- **唯一真正的"云依赖"**：模型推理本身（用你的自定义 API 替代即可）。

**所以：整条价值链——技能、工具、prompt、知识——都能本地化；云上没有不可替代的私有资产，只有"模型算力"和"编排的胶水"。**
