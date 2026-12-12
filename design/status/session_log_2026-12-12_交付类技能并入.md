# 交付类技能与本地化资源全量搬迁（2026-12-12）

分两轮：先并入 23 个 OL 没有的「做交付物」技能，再按用户要求把五类本地化资源全量搬到本地。

## 第一轮：23 个技能并入 bundled_skills

用户当轮明确要求「全部加进去，同时要能真正生效」，分支 `feat/skills-delivery-bundle`。

| 技能 | 来源 |
| :--- | :--- |
| ego-browser、macos-app-location-permission | `~/.mrdayone/skills/` 整目录复制（含 references/scripts/assets/learnings/agents） |
| workflow-authoring、build-app、find-bugs、verify、run、driver、game-dev、slides、design-canvas、docs、dashboard、dep-audit、cve、wechat-article、xiaohongshu、miniprogram、harmonyos、video-edit、doc-translate、review | 经 `read_skill` 取正文、补 frontmatter 落盘（本体只在 IDE 内置通道，本机无文件、二进制也无明文） |
| native-ui-design | 正文由 IDE 注入系统提示，按其结构要点重写为独立规范 |

统一处理：只新增不改动已有 93 个技能；两处硬编码 `~/.mrdayone/skill-runtime` 路径改写为「先探测本机解释器/工具」；复制件的 `.mrdayone-skill.json` 已删。

验证：`local_skills.list_skills()` 93 → **116**，23 个全部在列且正文非空；变异验证（移走 build-app → 清单消失，移回恢复）；网关单测 `test_brain + test_lc1 + test_openai_responses` **143/143**；`npm test` **4038/4039**（1 skip）；离线门禁 **ALL GREEN**（116 文件、python 732/732、combined 751/751）。

## 第二轮：五类资源全量搬迁

### 第一类 · 技能附属资源（含陷阱审查）

逐文件对比 agent 侧 `~/.mrdayone/skills` 与 OL `bundled_skills` 的同名技能：

- 差异仅 8 个技能、11 个文件：`LICENSE`（app-protection、code-map、cyber-defense、market-hunter）、`.mrdayone-skill.json`（MDO 元数据，不要）、`pdf` 的 `FORMS.md`/`REFERENCE.md` 与 OL 的 `forms.md`/`reference.md`（macOS 大小写不敏感，实为同一文件）、`code-map` 的 OL 自有版本（多 5 个，不覆盖）。
- 已补 4 个 `LICENSE`（只新增，未覆盖任何文件）。
- 结论：所谓「只拿了个壳」不成立——那 21 个技能在 agent 侧本来就只有一个 `SKILL.md`，正文引用的脚本属于别的技能（app-protection、animation、audio、security-review、blender、pptx），这些技能在 OL 里附件齐全；`slides`/`doc-translate` 引用的 `fill.py` 是模板库每次检索动态下发的工具，不是技能附件。

陷阱审查（对 `bundled_skills` 下全部 .py/.mjs/.js/.sh）：

- 39 个文件命中「外连 / eval / 挖矿 / 反调试」模式，逐个核对后全部属于技能功能本身：`stratum+xmrig` 命中是 cyber-defense 的检测正则（扫描样本里的矿池地址，不是挖矿器）；外连抽样只有 `127.0.0.1` 与 `nodejs.org`（安装提示）；`eval` 命中集中在 code-map / audio / security-review 的模板求值。
- 没有发现蜜罐、反蒸馏标记、隐蔽回连或数据外带。未执行任何脚本。

### 第二类 · MCP 五件套

写入 `~/.openlumind/mcp.json`（先备份 `mcp.json.bak-20261212-224931`）：

| 服务 | 启动方式 | 用途 |
| :--- | :--- | :--- |
| context7 | `npx -y mcp-remote https://mcp.context7.com/mcp --transport http-only` | 库与框架当前版本文档 |
| deepwiki | `npx -y mcp-remote https://mcp.deepwiki.com/mcp --transport http-only` | GitHub 仓库代码问答 |
| exa | `npx -y mcp-remote https://mcp.exa.ai/mcp --transport http-only` | 联网搜索与正文抓取 |
| grep | `npx -y mcp-remote https://mcp.grep.app --transport http-only` | GitHub 代码字面搜索 |
| captae | `/Applications/Captae.app/Contents/MacOS/captae mcp --stdio` | 本地媒体下载/剪辑/转写 |

保留原有 `rea` 与 `disabled` 列表；`npx`、`Captae.app` 均已确认存在。握手实测：四个远程端点 `initialize` 都返回 HTTP 200 与正确 `serverInfo`，captae 的 `mcp --stdio` 返回 `serverInfo: captae 0.3.0`。

### 第三类 · 办公模板库

已拉取 **36 个真模板（580MB）** + 官方 `fill.py`（123KB），落在 `product/reference/office-templates/`，带 `index.json`（文件名、体积、sha256 前缀）与 `README.md`。覆盖年终总结、商务汇报、产品发布、党政党建、教育幼儿、医疗护理、竞聘述职、个人简历、公司简介。链路实测：`fill.py inventory ppt/034.pptx` 读出「26 页、10.00 × 5.63 英寸」和每页每个文字框的坐标、字号与原文。

**全量 6400 个不可达，三条通道都已验证：**

- 七牛 S3 桶 `mrdayone-ppt` 私有：匿名 ListObjects → `NotSupportAnonymous`，匿名 GET → 400，只有签名链接可下（12 小时过期）。
- `https://code.mrday.one/api/knowledge/search`：端点存在（GET 405 / POST 可用），需 `Authorization: Bearer sk-michael-…`；本机密钥库 10 个 key 全部 401。
- `knowledge_search` 工具：每次最多 12–20 条，**无 offset / page 参数**，无法枚举全集。

二进制不做进 git（`.gitignore` 已忽略 `ppt/` 与 `_catalog/`），索引与说明可提交；后续按 `README.md` 里的模式换主题继续补。

### 第四类 · 工具

- 144 个工具 schema（`tools.json`）与收敛后的 92 个（`tools_01431.json`）**本地都在**，网关注释明确：默认下发 92，设 `OPENLUMIND_TOOL_CATALOG=legacy144` 可切回 144 表。
- 144−92 的 52 个差异里，多数是 0.14.32 有意并入聚合工具的重复动作（`copy_path`/`move_path`/`delete_path` → `fs`，`git_*` → `git`，`lsp_*` → `lsp`，`read_screen`/`ui_click` → `computer`/`app`）。
- 真正需要新实现的只有生成类与少量协议工具：`generate_image` / `generate_3d` / `generate_sound` / `generate_music` / `generate_voice` / `generate_motion` / `generate_texture` / `auto_rig`、`capture_*` 原始动作、`office_read`/`office_write`/`office_edit`、`figma`、`deploy_site`、`remember`/`recall_conversation`。这些依赖服务端或未移植的壳能力，属于功能开发，不是文件搬运。

### 第五类 · 子智能体定义与知识语料

- 子智能体定义**本地齐全**：`product/server/prompts/{subagent_system.txt, worker_system.txt, collaboration_dispatch.txt}`；`run_subagent` 的 role 枚举 **14 个**（architect、product、research、frontend、backend、database、security、test、devops、design、docs、reviewer、debugger、verifier），`run_worker` 的 role 枚举 9 个。用户的印象是对的。
- 知识语料**本地最全**：`_cloud_knowledge_manifest.json` 记录 126 个云端文件，本地 `product/server/knowledge` 有 **195 个 .md，manifest 里的 126 个一个不缺，另多 69 个**（各行业域）。没有需要从云端补的缺口。

## 还没解决

- 模板库只能按主题检索增量补，不能一次镜像全库（原因见上）；要真正全量，需要服务端提供枚举接口或一枚可用的 API key。
- 生成类工具（图片/3D/音频/视频）与 `deploy_site`、`figma`、`capture_*` 原始动作仍无本地实现。
- 已装包仍为 93 技能、88 工具，`installed_sha256` 仍为 `3957bec0280d69e6ba94ffb4292fffe1363e3f901abf7a9f4c91a1bfc20f18b3`；本轮未重装（按红线需用户明确指令）。
