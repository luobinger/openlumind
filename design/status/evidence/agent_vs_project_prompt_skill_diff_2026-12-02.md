# 当前 agent 与 OpenLumind 的技能/提示词差异（2026-12-02）

这份只列可核对的结构差异，不逐字复述任何一方的系统提示词或工具描述正文。数据来源：`~/.mrdayone/skills`（当前 agent 实际加载的技能目录）与 `product/local_brain_gateway/bundled_skills`（正式包冻结的 71 技能）。对比方式是逐文件 SHA-256、名称集合与章节标题。

## 一、总量

| 项 | 当前 agent | OpenLumind 正式包 |
|---|---|---|
| 技能总数 | 88 | 71 |
| 提示词 txt | 由 IDE 运行时注入，正文不可导出核对 | `product/server/prompts` 59 个；冻结 v3 图 |
| 工具 schema | IDE 运行时注入 | 144（v3 `tools.json`） |
| 技能清单注入 | 系统提示常驻 `name: description` | `skills_catalog_block()` 每轮注入 `name: description` |
| 技能调用工具 | `read_skill(name)` | `read_skill(name, why)` |

## 二、技能集合差集

同名 70 个，其中 65 个逐字节一致，5 个同名但内容不同。

当前 agent 独有 18 个（IDE 自身能力与更细分工）：

```
algorithmic-art, animation, app-scripting, audio, captae, consolidate-memory,
evidence-gate, explain-usage, fewer-permission-prompts, hooks, init,
lesson-capture, penetration-testing, remotion-best-practices,
reverse-engineering, security-review, simplify, slack-gif-creator
```

OpenLumind 正式包独有 1 个：

```
ui-design
```

`ui-design` 来自 Mr. Day One 的网页设计规范，2254 字符，当前 agent 的 `~/.mrdayone/skills` 里没有这个目录。它正是上一轮 10 轮对比中 T10（落地页）在 OpenLumind 侧不触发的那个技能——项目有技能、这侧没有对应版本，模型更倾向走知识库通道。

## 三、5 个同名不同内容

| 技能 | 当前 agent | 正式包 | 差异形状 |
|---|---|---|---|
| blender | 9499 字符 / 59 行 | 5141 字符 / 43 行 | agent 多 `Building a model`、`Animating`、`In the user's Blender` 三节；包里多 `Modelling in code`、`Blender's own tools (optional)` 两节 |
| docx | 7975 字符 / 94 行 | 6868 字符 / 91 行 | 章节标题相同，正文细节不同（同一技能的不同版本） |
| pptx | 28678 字符 / 271 行 | 20647 字符 / 238 行 | agent 多 `Deck content and flow` 一节 |
| threejs-game | 1731 字符 / 16 行 | 1667 字符 / 16 行 | 章节相同，正文措辞不同 |
| unreal | 4161 字符 / 31 行 | 4138 字符 / 31 行 | 章节相同，正文差异很小 |

这 5 个都是同源不同版本，不是一方缺失。技能正文属于各自的资料文件，这里只报大小和章节差，不摘录内容。

## 四、提示词与工具层的差异（只说形态，不复述正文）

| 维度 | 当前 agent | OpenLumind 正式包 | 是否一致 |
|---|---|---|---|
| 提示词来源 | IDE 运行时注入 | 项目源码 `product/server/prompts` + v3 prompt graph | 来源不同，本来就不是同一份文件 |
| 技能清单形态 | 常驻 system prompt，`name: description` | `skills_catalog_block()` 每轮注入，`name: description` | 形态一致 |
| 技能描述长度 | 单行摘要 | 源文件上限 400 字符（已修，此前误截到 160） | 已对齐触发条件 |
| 触发约束 | 命中技能先读再答 | 清单头部 MUST 先 `read_skill` 再答（已补） | 已对齐 |
| 技能调用参数 | `read_skill(name)` | `read_skill(name, why)` | 包侧多一个 why，用于给用户看调用理由 |
| 工具执行位置 | IDE 内 | 客户端 Rust，网关只转发 | 架构不同，行为等价 |
| 知识检索 | 由 IDE 工具链提供 | `knowledge_search` 走本地 BM25 + 设计通道 | 实现不同 |

工具数量与技能数量差是两套产品的定位差异：IDE 助手要操作本机、管理插件和记忆，所以多 18 个技能；OpenLumind 是发布给桌面应用用的，只冻结通用能力，多一个自己的 `ui-design`。

## 五、增量对齐（2026-12-02 执行）

按"只加不改不删"把 agent 侧技能版本并入项目包，逐项清单在 `skill_increment_manifest.json`。

新增 18 个技能整包（共 1317562 字节）：algorithmic-art 5 文件/59KB、animation 7/109KB、app-scripting 11/82KB、audio 5/41KB、captae 1/8KB、consolidate-memory 3/3KB、evidence-gate 3/2KB、explain-usage 3/2KB、fewer-permission-prompts 3/3KB、hooks 3/8KB、init 3/3KB、lesson-capture 3/3KB、penetration-testing 13/552KB、remotion-best-practices 90/341KB、reverse-engineering 3/12KB、security-review 3/4KB、simplify 3/3KB、slack-gif-creator 8/43KB。项目独有的 ui-design 保留未动。

5 个同名技能只在文末追加"项目侧没有的行"，原文一字不动；追加后逐字核对，原文前缀 SHA-256 与追加前一致。追加量：blender +35 行/8011 字符、docx +3/1954、pptx +37/10405、threejs-game +1/277、unreal +1/254。

矛盾检查做了三层：追加块内重复行 0、IDE 专属工具调用 0；18 个新增技能引用的工具都在项目 144 工具表里（slack-gif-creator 的 `interpolate()` 是缓动函数，不是工具调用）。发现并修正一处真矛盾：blender/docx/pptx 的增量行里各有 1 行 frontmatter `description:`，追加后文件会有两个 description；已只删除增量块内这 3 行，原文 frontmatter 未动。

用户随后明确"有矛盾或过期内容以 agent 侧为准"。5 个同名技能的增量块已写入优先级声明：冲突或过时处以追加的 agent 行为准，项目侧原文仅为追溯保留，不作为当前版本。这样既不覆盖删除原文，又消除了两版并存的歧义。

对齐后 bundled_skills 共 89 个技能，`skills_catalog_block()` 注入 89 条、23615 字符，tools 仍 144。

提示词正文没有逐字搬运：这侧系统提示词正文受保护不能导出，能对齐的机制（MUST 先读技能、描述保留到 400 字符）在上一轮已进正式包。

## 六、结论

不是完全一致，也不该追求完全一致。同源部分重合度很高：70 个同名技能里 65 个逐字节相同，剩下 5 个是同技能不同版本；注入机制与触发约束在上一轮已对齐，技能版本本轮已做增量对齐。差异只剩用途定位（IDE 特有技能的边界）和系统提示词正文本身的来源不同，没有发现实现缺陷。
