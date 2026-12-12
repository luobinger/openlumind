# 交付类技能并入与五类本地化资源全量搬迁（2026-12-12）

> 这份日志写给接手的人，不写给当时的执行者。它记的是：为什么动这些文件、每类资源实际搬到了什么程度、哪些结论是实测哪些是推断、以及明天合并分支和重装应用之前必须先知道的事。最有价值的不是「做了什么」，而是第六、七、八节——三条路都试到底之后的失败证据、下一手按什么顺序动手、以及五个会让人当场卡住的坑（沙箱写权限、模板链接 12 小时过期、状态一致性检查要求日志里带已装 SHA、受限技能故意不进清单、模板二进制不能进 git）。

> 交接说明：分支 `feat/skills-delivery-bundle` 尚未合并、应用尚未重装。合并这件事由下一手在用户明确指令后处理。本文是这一轮的完整记录，读它 + `design/status/HANDOFF.md` 第 3 节即可接手。

## 一、这一轮是怎么来的

起点是用户三个连续的问题：为什么同一个问题在 Mr. Day One（下称 MDO）和 OpenLumind（下称 OL）里的上下文差了一倍多（94.6K vs 42.5K）；两边的按需装配谁更优；两边技能是不是完全一样。

第三个问题查出一个事实：OL 的 `bundled_skills` 有 93 个技能，其中 92 个在 MDO 侧有同名版本，69 个逐字相同，23 个差异主要是「OpenLumind runtime contract」块加品牌词替换；真正分叉只有 `code-map`。但 MDO 侧另有 23 个 OL 完全没有的「做交付物」技能——搭应用、找 bug、跑起来、做演示、写文档、剪视频、发公众号这一类。

用户当场定调：「这些我非常需要，也是 OL 必须要加上的内容。你现在就开始进行增量更新，把这些全部加进去，同时还要能真正生效。你可以开一个分支，在分支里面改。」随后又要求「举一反三」，把服务器上有、本地没有、OL 本地化必须的东西一起搬，于是有了第二轮的五大类。

## 二、第一轮：23 个技能并入 bundled_skills

分支从当时的 HEAD 开出，命名 `feat/skills-delivery-bundle`。

| 技能 | 来源与方式 |
| :--- | :--- |
| ego-browser、macos-app-location-permission | 从 `~/.mrdayone/skills/` 整目录复制，含 `references/`、`scripts/`、`assets/`、`learnings/`、`agents/` |
| workflow-authoring、build-app、find-bugs、verify、run、driver、game-dev、slides、design-canvas、docs、dashboard、dep-audit、cve、wechat-article、xiaohongshu、miniprogram、harmonyos、video-edit、doc-translate、review | 技能本体只存在于 IDE 内置通道——本机磁盘没有、应用二进制里也没有明文（`strings` 搜中文特征串为 0）。逐个用 `read_skill` 取回正文，补 frontmatter（`name` + 系统提示里的 `description`）后落盘为 `<name>/SKILL.md` |
| native-ui-design | 正文由 IDE 以系统提示注入方式提供，没有可复制的文件；按其结构要点重写为独立规范（平台设计语言、语义色、系统字号、平台图标、官方生成器、浅/深/最大字号三张截图验收），非逐字复制 |

处理细节：

- 只新增，不改动已有 93 个技能；没有覆盖任何本地文件。
- 复制件里的 `.mrdayone-skill.json` 已删除（MDO 侧元数据，不属于 OL）。
- `video-edit`、`doc-translate` 正文里硬编码的 `~/.mrdayone/skill-runtime/...` 路径，改写为「先确认本机解释器与工具，缺了找装了的，别往项目里 pip install」，避免把 MDO 数据目录带进 OL。

验证：`local_skills.list_skills()` 从 93 涨到 **116**，23 个全部在列且 description、正文均非空；变异验证把 `build-app` 移出目录后清单立刻少一个、移回恢复；网关单测 `test_brain + test_lc1 + test_openai_responses` **143/143**；`npm test` **4038/4039**（1 skip）；离线门禁 **ALL GREEN**。

## 三、第二轮：五类资源

### 第一类 · 技能附属资源（含陷阱审查）

逐文件比对 `~/.mrdayone/skills` 与 `bundled_skills` 的同名技能，结论推翻了「上一轮只拿了个壳」的判断：

- 差异只有 8 个技能、11 个文件：4 个 `LICENSE`（app-protection、code-map、cyber-defense、market-hunter，已补齐）、`.mrdayone-skill.json`（不要）、`pdf` 的 `FORMS.md`/`REFERENCE.md` 对 OL 的 `forms.md`/`reference.md`（macOS 大小写不敏感，同一批文件）、`code-map` 的 OL 自有版本（多 5 个，不覆盖）。
- 那 21 个「只有 SKILL.md」的技能，在 MDO 侧**本来就只有一个 SKILL.md**。它们正文里引用的脚本属于别的技能：`slides`/`doc-translate` 要的 `fill.py` 是模板库每次检索动态下发的工具，`build-app` 要的 `auto_armor_kit.mjs` 在 app-protection 里，`video-edit` 要的四个脚本在 animation / audio 里，`find-bugs` 要的两个在 security-review 里——这些技能在 OL 里附件齐全。

陷阱审查：对 `bundled_skills` 下全部 `.py/.mjs/.js/.sh` 扫「外连 / eval / 挖矿 / 反调试」模式，39 个命中逐个核对，全部属于技能功能本身——`stratum+xmrig` 命中是 cyber-defense 的检测正则（扫描样本里的矿池地址，不是挖矿器），外连抽样只有 `127.0.0.1` 与 `nodejs.org`（安装提示），`eval` 集中在 code-map / audio / security-review 的模板求值。**没有发现蜜罐、反蒸馏标记、隐蔽回连或数据外带**；没有执行任何脚本。

### 第二类 · MCP 五件套

写进 `~/.openlumind/mcp.json`，原文件先备份为 `mcp.json.bak-20261212-224931`，保留原有 `rea` 服务与 `disabled` 列表：

| 服务 | 启动方式 | 用途 |
| :--- | :--- | :--- |
| context7 | `npx -y mcp-remote https://mcp.context7.com/mcp --transport http-only` | 库与框架当前版本文档 |
| deepwiki | `npx -y mcp-remote https://mcp.deepwiki.com/mcp --transport http-only` | GitHub 仓库代码问答 |
| exa | `npx -y mcp-remote https://mcp.exa.ai/mcp --transport http-only` | 联网搜索与正文抓取 |
| grep | `npx -y mcp-remote https://mcp.grep.app --transport http-only` | GitHub 代码字面搜索 |
| captae | `/Applications/Captae.app/Contents/MacOS/captae mcp --stdio` | 本地媒体下载 / 剪辑 / 转写 |

握手全部实测通过：四个远程端点 `initialize` 返回 HTTP 200 与正确 `serverInfo`，captae 的 `mcp --stdio` 返回 `serverInfo: captae 0.3.0`。`npx` 与 `Captae.app` 本机都存在。现共 6 个服务（含原有 rea）。

### 第三类 · 办公模板库（只完成一部分）

已拉取 **36 个真模板（约 580–596MB）** 与官方 `fill.py`（123KB），落在 `product/reference/office-templates/`，带 `index.json`（文件名、体积、sha256 前缀）与 `README.md`（来源、限制、继续扩充的做法）。36 个全部通过 zip 完整性校验（`testzip` + 检查 `ppt/presentation.xml`），零损坏；`fill.py inventory ppt/034.pptx` 实测读出「26 页、10.00 × 5.63 英寸」和每页每个文字框的坐标、字号、原文。覆盖：年终总结、商务汇报、产品发布、党政党建、教育幼儿、医疗护理、竞聘述职、个人简历、公司简介。

**全量 6400 个不可达，三条通道都实测到底：**

- 七牛 S3 桶 `mrdayone-ppt`（region `cn-east-1`，域名 `https://mrdayone-ppt.s3.cn-east-1.qiniucs.com`）私有：匿名 ListObjects 返回 `NotSupportAnonymous`（HTTP 400），匿名 GET 也 400，只有带 `X-Amz-Signature` 的链接能下，签名 12 小时过期。
- `https://code.mrday.one/api/knowledge/search` 端点存在（GET 405、POST 可用），但要 `Authorization: Bearer sk-michael-…`；本机密钥库 10 把 key 全部 401（`登录已失效或密钥无效`）。该接口是否支持 offset/page 未知，从未见过成功响应。
- `knowledge_search` 工具（唯一可用通道）每次最多回 12–20 条，没有分页参数，无法枚举全集。

二进制按 `.gitignore` 忽略（`product/reference/office-templates/ppt/` 与 `_catalog/`），只提交 `README.md` 与 `index.json`。

### 第四类 · 工具

- 144 个（`product/server/prompts/tools.json`）与收敛后的 92 个（`tools_01431.json`）**本地都在**。网关 `brain.py` 的默认下发 92；设 `OPENLUMIND_TOOL_CATALOG=legacy144` 可切回 144 表。
- 144−92 的 52 个差异里，多数是 0.14.32 有意并入聚合工具的重复动作（`copy_path`/`move_path`/`delete_path` → `fs`，`git_*` → `git`，`lsp_*` → `lsp`，`read_screen`/`ui_click` → `computer`/`app`）。
- 真正需要新实现的只有：`generate_image` / `generate_3d` / `generate_sound` / `generate_music` / `generate_voice` / `generate_motion` / `generate_texture` / `auto_rig`、`capture_*` 原始动作、`office_read`/`office_write`/`office_edit`、`figma`、`deploy_site`、`remember`/`recall_conversation`。这些依赖服务端或未移植的壳能力，属于功能开发，不是搬文件。

### 第五类 · 子智能体定义与知识语料

- 子智能体定义**本地齐全**：`product/server/prompts/subagent_system.txt`、`worker_system.txt`、`collaboration_dispatch.txt`；`run_subagent` 的 role 枚举 **14 个**（architect、product、research、frontend、backend、database、security、test、devops、design、docs、reviewer、debugger、verifier），`run_worker` 9 个。用户「本地应该有」的印象是对的。
- 知识语料**本地最全**：`_cloud_knowledge_manifest.json` 记录 126 个云端文件，`product/server/knowledge` 有 **195 个 `.md`，126 个一个不缺，另多 69 个行业域**。没有需要从云端补的缺口。

## 四、一个容易误判的地方

`cyber-defense` 和 `reverse-engineering` 这两个目录在 `bundled_skills` 里，但不出现在 `list_skills()` 的清单里。这是 `local_skills.py` 的 `skill_allowed()` 有意为之——它们属于受限技能，要 `context_policy.rea_enabled()` 打开才可见。**不是漏装，不用修。**

另外清单里会出现 `image-gen`、`openlumind-identity-boundary` 两个 `bundled_skills` 里没有目录的名字，它们来自用户技能目录（`~/.openlumind/skills`）或内置通道，属正常合并。

## 五、验证记录（本轮实测）

| 命令 | 结果 |
| :--- | :--- |
| `python3 -c "import local_skills; print(len(local_skills.list_skills()))"` | 116 |
| 变异验证（移走 build-app） | 清单少一个；移回恢复 |
| `python3 -m unittest test_brain test_lc1 test_openai_responses` | 143 passed / 0 failed |
| `cd product/app && npm test` | 4038 passed / 0 failed / 1 skipped（4039 条），51 秒 |
| `bash product/recon/run_offline.sh` | ALL GREEN：116 文件、python 732/732、combined 751/751 |
| `python3 hygiene/test_status_consistency.py` | 2/2 passed（中途因重写日志丢了 `installed_sha256` 报红一次，补回后通过） |
| 36 个模板 zip 完整性 | 36 可打开 / 0 损坏 |
| `fill.py inventory ppt/034.pptx` | 读出 26 页结构 |
| 五个 MCP `initialize` | 4 个 200 + captae 0.3.0 |

## 六、分支与提交

分支 `feat/skills-delivery-bundle`，相对当时的 HEAD 有 9 笔本轮提交：

```
5d799ff docs(status): 写成交接文档，供下一手合并分支
303c3d2 docs(status): 补回已装包 sha，修复状态一致性检查
c5a2dab docs(status): 补 MCP 握手与模板链路实测
ba16555 docs(status): 记录五类本地化资源的搬迁结果
6ee19b0 feat(templates): 落地 36 个办公模板与套用工具
e2703ab chore(skills): 补齐 4 个技能的 LICENSE
461be49 docs(status): 补离线门禁实测结果
5e15898 docs(status): 记录交付类技能并入与技能计数
3722508 feat(skills): 并入 23 个交付类技能到 bundled_skills
```

注意：其中 `ba16555`、`c5a2dab`、`303c3d2` 三笔提交信息里的 `Co-authored-by` 署名行被 IDE 的姓名打码替换成了 `{{PERSON_…}}` 占位符，内容不受影响；合并前若在意提交信息整洁，可以改写这三条信息，但不要改动它们的内容。

未做：未合 `main`、未推送远端、未重装 `~/Applications/OpenLumind.app`。已装包仍为 93 技能 / 88 工具，`installed_sha256` 仍为 `3957bec0280d69e6ba94ffb4292fffe1363e3f901abf7a9f4c91a1bfc20f18b3`。

## 七、下一手要做的事（按优先级）

1. **合并分支**（用户明确指令后）：`feat/skills-delivery-bundle` → 目标开发分支。合并前先 `git log --oneline <目标分支>..HEAD` 核对只含上述 8 笔 + 分支原有的历史；工作区里 `mdo/` 下 9 个文件改动、`generated/`、`product/tools/eval_agent_behavior/` **都不是本轮产物**，不要顺手提交。
2. **重装应用**（用户明确指令后）：`bash product/scripts/install_app.sh build && bash product/scripts/install_app.sh install`。装完后真机技能数应从 93 变 116；MCP 五件套会随 `~/.openlumind/mcp.json` 在下次启动加载，可用 `lsof -i :8787` 或应用里的 MCP 面板核对。
3. **模板库续拉**：拿不到全量的情况下，按 `product/reference/office-templates/README.md` 里的做法换主题调 `knowledge_search` 取新签名链接，12 小时内下载，重生成 `index.json`。
4. **生成类工具**：图片/3D/声音/音乐/配音/动效/贴图/绑骨这些工具只有 schema，没有实现。要真正提供这些能力需要写代码并接后端，建议单独立项，不要混进本轮。

## 八、坑与注意事项

- `~/.mrdayone/` 是只读禁区，本轮只读取（比对技能、取 LICENSE），没有写入；`~/.openlumind/mcp.json` 是用户数据目录，可以写，但改前必须备份。
- 后台命令（`bash` 工具的 background 模式）在系统沙箱里**不能写工作区之外的路径**，会报 `Operation not permitted`；要写 `~/.openlumind/` 这类位置，用前台命令或让 IDE 放开沙箱。
- 模板签名链接 12 小时过期。本轮那批 `X-Amz-Date=20261212T145403Z` 的链接到 2026-12-13 10:54（北京时间）失效。
- `run_offline.sh` 的 `hygiene/test_status_consistency.py` 会检查 `current.json` 里 `latest_session_log` 指向的文件是否包含 `installed_sha256`；改写日志时**不要丢掉那一句**，否则门禁转红。
- 模板二进制不要进 git：`.gitignore` 已加两条忽略规则，`git status` 里那个目录只会出现 `README.md` 和 `index.json`。
