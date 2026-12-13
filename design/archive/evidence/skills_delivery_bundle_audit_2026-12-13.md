# feat/skills-delivery-bundle 审核报告（2026-12-13）

- 对象：分支 `feat/skills-delivery-bundle`，`HEAD` = `1ad9db0`，相对 `dev`（`f358702`）17 笔提交，282 个文件 +26,336 / −943。
- 约定：全程只读。没有改动任何受跟踪文件，没有安装、提交、推送、切换分支，没有触碰 `~/.mrdayone/`、`~/.lumind/`，没有改 `~/.openlumind/`。实验脚本和日志都在系统临时目录 `/tmp/ol-audit-20261213/`（重启后不保留）。
- 方法：先跑项目自带的默认门禁和严格运行时回归，再按 Rust、网关、发布前端、技能与工具四层静态审读，每条可疑点都在真实模块或真实网关应用上做不改工作区的对照实验。内容面（23 个技能、工具脚本、`mdo/`）由一个只读子代理先扫一遍，它的结论我逐条复核后才写入本报告，其中一组被推翻（见 §3.3 末尾）。
- 严重度按“单机日常使用会不会碰到、后果是什么”排，与 12-07 那份审核同一口径。

## 1. 结论

默认门禁全绿，严格运行时回归 27/27，候选包指纹与文档一致，随包资源数（116 技能 / 92 工具 / 2046 知识块）属实。工程主体是扎实的：运行日记先记意图再执行、回执未知即停、取消后不再发补救请求，补丁锚点精确且逐条幂等。

合并和推送之前各有一件事要先做，另有一件要在合并时逐项处理：

1. **合并前必须修：本分支引入了一个功能回归。** 走 `/v1/responses` 的多轮对话在知识检索命中时会被装配错位，助手的回答变成用户的话，工具输出被知识块替换。这条路径是 0.14.32 前端对 OpenAI 协议模型的默认第一跳，典型提问的知识命中率实测 14/18。
2. **推送或公开前必须先决定去留：仓库里进了三类不适合随仓库流转的东西。** 一个无校验下载并绕过 Gatekeeper 的第三方浏览器安装脚本；针对上游私有桶和付费接口的采集、同步工具及其踩点记录；以及 23 个逐字并入的上游技能。仓库自己的 `mdo/README.md` 第 5 条写明不复制提示词正文和工具描述。
3. **合并时逐项处理：与 `main` 的合并面有 16 个冲突文件**，其中包括 `gateway.py`、`ol_context_wave3.js` 和两份交接文件，而且本分支的交接文件里“已装包”的指纹是过期的。

另有四条中等问题：流完整性校验在三种协议上宽严不一；运行日记和验收证据只认一部分工具；必检项的识别有三个盲区；新的独立循环在正式包里没有入口。

| 级别 | 条数 | 内容 |
|---|---|---|
| 高 | 3 | F-01 Responses 多轮装配错位；F-02 第三方浏览器安装脚本；F-03 上游私有资源采集工具与上游内容入库 |
| 中 | 5 | F-04 流完整性三协议不对称；F-05 日记与证据的覆盖范围；F-06 必检项盲区；F-07 独立循环无入口；F-08 合并面 |
| 低 | 12 | §3.3 |

这些发现绝大多数只存在于本分支，与 `main` 共有的是少数几条低危项；逐条归属和两个版本的同源实验见 §4。

## 2. 实测结果

### 2.1 默认门禁（全部退出码 0，跑完工作区无变化）

| 检查 | 结果 |
|---|---|
| `cd product/app && npm test` | 4074 用例，4073 通过，0 失败，1 跳过，46 秒 |
| `cd product/app/src-tauri && cargo test --locked --lib` | 848 通过，0 失败，21 忽略，13.56 秒 |
| `cd product/app/automation-framework && cargo test --locked --lib` | 94 通过，0 失败，13 忽略 |
| `bash product/recon/run_offline.sh` | 120 文件，832/832 Python 断言 + 19 Node = 851/851，ALL GREEN（下限 115 / 722） |
| `bash product/scripts/prepare_dist.sh --check` | OK，3/3 |
| 网关单测（`test_brain`、`test_lc1`、`test_openai_responses`） | 143/143 |
| IPC 命令对等、补丁组合、`tools.json` 漂移 | 5/5、2/2、0 漂移 |
| `cargo check --locked` | 0 错误，66 警告 |

### 2.2 严格运行时回归与冒烟

| 步骤 | 结果 |
|---|---|
| 严格入口 `recon/agent_runtime/test_runtime.py`（隔离 Chrome，随机端口） | 27/27，675 秒 |
| 三协议回放 `recon/agent_runtime/wire_ui.py` | 重跑 22/22。首跑在第 15 组失败，原因是夹具 `layout.py:36` 点击“智能体”选项时元素脱离 DOM，9 秒超时；不是产品断言失败 |
| 流式计时 `recon/agent_policy/stream_timing.py` | 三条路由均为 `strict-buffered`：上游首片约 50 毫秒，客户端首字约 1556–1560 毫秒（整段流结束后才可见），错误和提前断流都是 502 |
| 随包网关冒烟（r4 候选、新候选各一次） | 装配 OK；`knowledge_chunks` 2046；`tools` 92；无令牌 401；缺模型 400；父进程退出后端口释放、进程退出 |
| 首句与数据目录 `recon/agent_runtime/greeting.py` | 4 组符合预期：正常路径三段上下文事件都 200、模型调用 1 次、可见错误 0；数据目录是符号链接时停止发模型请求并显示 1 条错误 |

测试结束后：没有残留进程；8787 上没有监听者，应用进程不存在。测试代码只终止自己启动的子进程（`smoke_frozen.py:173-187`、`wire_ui.py:35`），没有按名字或按端口杀进程的代码。审核开始时 8787 的状态我没能还原，只能确认上面的代码事实。

### 2.3 指纹与资源声明

| 声明 | 实测 |
|---|---|
| r4 候选 `lumind-ide` `164bea59…`、网关 `85f9e234…` | 一致（12-13 08:42） |
| 测试候选 `lumind-ide` `3b49374b…`、网关 `a69b2ca6…` | 一致（12-13 17:29） |
| 116 技能、114 个默认在列 | 一致：116 个 `SKILL.md`，`local_skills.list_skills()` 返回 114 |
| 92 工具、2046 知识块 | 一致：`tools_01431.json` 92 项；两个随包网关的冒烟都报 2046 |
| 36 个办公模板 | 只在本机成立：`product/reference/office-templates/ppt/` 下 36 个 PPTX 共 608 MB，大小和 sha256 前 16 位与 `index.json` 全部吻合；全部被 `.gitignore:86` 挡住，仓库里 0 个，91 MB 的应用包里 0 个 |

## 3. 发现

### 3.1 高

**F-01　`/v1/responses` 多轮对话装配错位（本分支引入的功能回归）**

位置：`product/local_brain_gateway/brain.py:895-918`，由 `d01a864`（2026-12-13）新增；`dev` 和 `main` 上都没有这段代码。

根因：`prepare_responses` 先把原生 `input` 归一成 `messages` 交给 `prepare()`，装配完再把文本回填到原生条目上。回填逻辑假设 `prepare()` 新增的消息都在最前面，于是用 `prefix = len(converted) - len(original)` 切分后逐项对位。但知识块（`_inject_knowledge_tail`，`brain.py:584`，调用点 `brain.py:1199-1202`，自 `0edd49d0` 起）是插在最后一条用户消息之前的，上下文附加块（`brain.py:1157-1161`）也走同一个函数。只要会话有两轮以上用户消息，插入点就落在对话中间，回填从插入点开始整体错一位。

实验（`brain.prepare_responses` 直调，隔离 `HOME`，默认配置）：

| 输入形态 | 本分支输出 | 本分支之前的流水线（`prepare` + `translate_request`） |
|---|---|---|
| 两轮用户消息 + 一次工具调用 | 多出一条空的用户消息；工具输出被 4208 字的知识块替换 | 正确 |
| 三轮纯文字对话 | 助手的第 1、3 条回复变成了用户消息，助手轮位里装的是知识块 | 正确 |
| 单轮用户消息 + 工具调用 | 正确（插入点恰好落在前缀边界） | 正确 |
| 两轮对话，`AUTO_KNOWLEDGE=0` | 正确 | 正确 |

经真实网关应用（ASGI，假上游）端到端确认：客户端发原生 `/v1/responses`，上游收到 `system, user[问题1], user[助手回答], assistant[知识块], user[问题2]`。同一份对话改发 `/v1/chat/completions`（网关在链路上升级成 Responses，`gateway.py:887-894`）和纯 chat 链路，上游收到的都正确。

触发条件与范围：

- 入口是客户端直接发 `/v1/responses`（`gateway.py:973-979`）。`models.prefer_responses()` 对 `protocol=openai` 的模型默认为真（`models.py:65-66`），注释写明这是 0.14.32 前端的第一跳（`gateway.py:985-986`）。正式包自己的协议说明也是这么写的（`dist/assets/wire-protocol-*.js` 里 `openai` 一项的提示）：“地址填到 /v1 为止，自动拼成 /v1/responses，这个地址没有 /responses 时退回 /v1/chat/completions；OpenAI、Gemini、DeepSeek、Kimi、GLM、Qwen、OpenRouter、one-api 全家、Azure v1、本地 Ollama / LM Studio 都走这条”。
- 知识检索默认开启（`brain.py:1168`），命中下限 `MIN_SCORE = 3.0`（`knowledge.py:21`）。用 18 条典型开发提问实测命中 14 条。
- 不受影响的情况：单轮会话；没有任何注入；模型协议不是 openai；上游不支持 Responses 而回退到 chat。

为什么现有测试没拦住：`test_brain.py:209-232` 对 `prepare_responses` 只覆盖了单轮或关闭知识的输入；策略测试夹具在导入时就把 `AUTO_KNOWLEDGE` 设成了 0（`test_policy.py:18`）。12-11 的真机冒烟用的是单条提示。

`main` 上没有这个问题：`main` 的 `prepare_responses`（`brain.py:817-887`）是同一个函数去掉回填那一段，直接采用 `translate_request` 的翻译结果。把 `main` 的源码导出到临时目录，用同一组输入实测，两种多轮形态都装配正确（见 §4）。

修复方向（未改动任何代码）：不要按位置对位。可以在 `_responses_input_to_messages` 里给每条转换出的消息带上原条目的下标，装配后按标记回挂；或者把注入挪到回填之后。

**F-02　随技能入库的第三方浏览器安装脚本**

`product/local_brain_gateway/bundled_skills/ego-browser/scripts/install.sh`（可执行位已设）：

- `:7-8`、`:161`　从 `https://cdn.ego.app/setup/macos/{arm64,x64}/egolite-fHoqgZ74bOEM.dmg` 用 `curl -fL` 下载，没有哈希、签名或公证校验。
- `:72`、`:187`、`:227`　`xattr -dr com.apple.quarantine`，绕过 Gatekeeper 首次启动检查。
- `:191-194`　删除已有的 `/Applications/ego lite.app` 再移入新版本；`:207`　失败时回退 `sudo installer -pkg … -target /`。
- `:231`　安装完自动启动。

`ego-browser/SKILL.md:3` 的描述是“需要浏览器时默认读这个技能，优先于内置浏览器和其他网页工具”，`:12` 起指示模型找不到 `ego-browser` 命令时去读安装文档。也就是说，模型在普通的浏览任务里就会被引导到这条安装路径。这个技能在 114 个默认在列的技能里。

另外，`design/status/session_log_2026-12-12_交付类技能并入.md:153` 记录“外连抽样只有 `127.0.0.1` 与 `nodejs.org`”，而同一批提交里加入了 `cdn.ego.app`。DMG 的签名和公证状态我没有验证（没有联网）。

**F-03　上游私有资源的采集、同步工具，以及上游所有的内容入库**

- `product/tools/mrday_knowledge_harvest.py`　按主题枚举 `https://code.mrday.one/api/knowledge/search`，抽取 12 小时有效的签名下载链接批量下载（`:3-8`、`:45`）；凭据取自 Keychain 的“Mr. Day One 密钥库”或 `MRDAY_API_KEY`（`:93-107`）；`:111-124` 的注释写明 urllib 指纹会被 Cloudflare 以 403/1010 拦下，所以改用带浏览器 `User-Agent` 的 curl。
- `product/tools/office_templates_sync.py`　上游私有桶 `mrdayone-ppt`（`mrdayone-ppt.s3.cn-east-1.qiniucs.com`，`:56-57`）的全量同步器，凭据同样取自上游密钥库（`:181-205`）。`product/tools/sync_all.sh` 在检查密钥库后调用它。
- `product/reference/office-templates/README.md:22-23` 记录了对私有桶和上游接口的踩点结果，包括本机密钥库里 10 个 key 全部 401；`:62` 写着“全量同步工具（拿到 SecretKey 后用）”。
- 23 个新技能是逐字并入的，仓库自己的记录写得很清楚：`session_log_2026-12-12_交付类技能并入.md:132-133`（20 个经 `read_skill` 原样取回，2 个从 `~/.mrdayone/skills/` 整体复制），`mdo/0.14.32/runtime/code-map/README.md:3`（code-map 三件套原样提取）。`tools_01431.json` 里 `probe_env`、`openapi_parser`、`docker_compose_up` 三个工具定义与本地抓取的上游内容逐字节相同。
- 这与 `mdo/README.md:21` 第 5 条“不复制提示词正文、工具描述、凭据或私人会话”相抵触。`mdo/` 目录本身守住了这条，越线的是 `product/` 下的技能和工具表。

这一条不是代码缺陷，是要不要让这些东西随仓库走的问题。上游仓库是否公开、这些凭据的使用是否有授权，我都没有核实。只要仓库不推到公开位置，风险是可控的；一旦要推，这三样需要先决定去留。

### 3.2 中

**F-04　流完整性校验在三种协议上宽严不一**

`agent_policy.py:141-142` 把 `error`、`response.failed`、`response.incomplete` 一律当作上游错误；chat 流必须以 `[DONE]` 结束（`:115`、`:203`）。命中后网关返回 502 `[OL_STREAM_INCOMPLETE]`，前端补丁 `patch_context_wave3.py:99-105` 见到这个标记就 `break`，不重试、不换线。

用仓库自己的策略测试夹具探了 10 种结束方式（假上游，随机端口）：

| 结束方式 | chat/completions | responses | anthropic |
|---|---|---|---|
| 正常结束 | 200 | 200 | 200 |
| 纯文字被输出上限截断 | 200，文字到达客户端 | 502，文字不到客户端 | 200 |
| 内容过滤 | 200 | 502 | — |
| 缺 `[DONE]` | 502 | — | — |
| 重复 `[DONE]` | 502 | — | — |

结果是同一个模型换一种协议，被截断的回答一边能用、一边变成一句“模型回复中断或格式错误，无法续传，未释放本次工具调用”，而这句话对“输出达到上限”来说是误导。Responses-first 是默认第一跳，所以用户先遇到的会是报错。缺 `[DONE]` 和重复 `[DONE]` 是有意设计，`test_policy.py:243` 有断言，但对会省略或重复 `[DONE]` 的中转服务意味着流式请求完全不可用。`response.incomplete` 没有任何测试覆盖。

这不是 `main` 原有的行为，是本分支新加的整流校验带来的：`main` 源码网关对上述每一种情况都返回 200（§4 的对照表）。这道校验同时堵住了 `main` 上的两个洞，所以改法应当是收窄而不是撤掉（见 §4 末尾）。

**F-05　运行日记和验收证据只认一部分工具**

`agent/evidence.js:4-6` 用两张名单判断一个调用是不是写入或命令。基线在执行前会先把目录里的工具名归一化成执行器类型（历史源码 `product/app/src/main.js:37450` 的 `_mapToolCall`：`fs` + `action=delete` 变成 `type:"delete"`，`write_file` 变成 `type:"write"`），名单按归一化后的类型覆盖了文件编辑、`fs` 的五种变更、`bash`/`pwsh` 命令和工作流。

不在名单里的变更类和命令类工具（按 `_mapToolCall` 的归一化结果）：

- 仓库与工作树：`git`（含 push、pull、stash；`sync_with_base_branch` 也归到它）、`worktree`、`enter_worktree`、`exit_worktree`
- 文件：`notebook_edit`、`scaffold`（含 deploy）、`create_project`、`generate`、`download_file`
- 命令：`terminal`（`action=start`，工具描述还明确引导用它起 dev server）、`preview`、`docker_compose_up`

用真实的 `agent/runtime.js` 加假日记复现（归一化类型）：

| 场景 | 日记事件 | 收尾裁决 |
|---|---|---|
| `fs delete` + `git commit` + `download_file` | 只有 `delete` 有意图和回执；后两步一条都没有 | 检查缺失，重试后不完整 |
| 写文件后经 `terminal` 起测试，测试失败 | 测试步骤无记录 | 检查缺失（失败没被看见） |
| 写文件后经 `terminal` 起测试，测试通过 | 同上 | 检查缺失，永远满足不了，最终不完整 |
| `bash "cd product/app && npm test"` 通过 | 记为命令 | 不计为证据，最终不完整 |
| 对照：写文件 + `bash "npm test"` 通过 | 完整 | 成功 |

后果分两面。日记这一面是确定的：ADR-007 要解决的正是“写入后进程在回执落盘前退出，记录说不清文件有没有变”，而这些工具执行前后不留意图，中断后不会进入待核对状态，下一次运行照常开始。`02_目标架构.md:46-47` 把“命令、终端与调试”和“源码管理 git.rs”都列为运行时范围。验收这一面是保守的：经 `terminal` 起的测试通过与否都不算证据，运行多半以“不完整”结束，不会误判成功。

置信度说明：归一化映射取自历史源码发行版的映射器，加上两张名单同时含有新旧两套名字这一事实；我没有在 0.14.32 的正式包里逐个运行这些工具来确认，现有端到端夹具也没有覆盖 `fs`、`git`、`terminal`。

**F-06　必检项的识别与匹配有三个盲区**

`agent/evidence.js:17-27` 的 `requiredChecks` 和 `:68` 的证据键，用探针实测：

| 用户原话 | 登记的必检项 | 说明 |
|---|---|---|
| “请修复后运行 `npm test`” | 有 | 正常 |
| “别运行 dev server，只要跑 `npm test`” | 无 | “别 / 不要 / 不用 / 请勿 / 禁止 + 执行 / 运行 / 跑”出现在任何位置都会整条清空 |
| “在 `cd product/app && npm test` 通过前不要停” | 无 | 反引号里的命令必须以测试器开头 |
| “跑一下 `cargo test --locked --lib`” | 有 | 但证据键是「工作目录 + 命令原文」；模型在 `product/app/src-tauri` 下执行同一条命令，键就对不上，必检项永远满足不了 |

前两种情况验收会比用户要求的松：必检项没登记，只要有别的检查通过就能判成功。第三种情况反过来，测试明明通过了却只能以不完整收场。在这个必须进子目录跑测试的仓库里，第三种很常见。

**F-07　独立循环在正式包里没有入口**

`agent/runtime.js` 的 `drive()`（独立循环）只在宿主拿到 `roundDriver` 时才会被调用（`ol_context_wave3.js:95`、`:247`、`:250`）。正式包的宿主配置里没有这一项，只有两个测试夹具会注入它（`recon/agent_runtime/steering_ui.py:22`、`batch_ui.py:154`）。`current.json` 记的 `default_loop: legacy`、`independent_loop_verified: false` 与此一致。

真正接进正式旧循环的是两处补丁（`patch_context_wave3.py:162-163`）：任务完成前多一道 `checkedAcceptance`，停止时多一道 `settleStop`。后者的效果是旧循环在证据不足时会被自动续跑，同一个原因最多 2 次、整轮最多 8 次（`decision.js:88`），续跑时往对话里插入一条 `[原因]` 开头的用户消息。这是正式包里实际生效的新行为，而 552 行独立循环代码目前只被隔离页面测试覆盖。

**F-08　与 `main` 的合并面**

以 git 的真实合并基点 `2564b73` 做逐文件三方合并试验（`/tmp` 下，不动工作区）：两边都改过的文件 61 个，其中 32 个内容相同、13 个可干净合并、**16 个冲突**。

| 冲突块 | 文件 |
|---|---|
| 11 | `product/app/src-tauri/src/session_registry.rs` |
| 10 | `product/local_brain_gateway/gateway.py` |
| 9 | `product/release/frontend/ol_context_wave3.js` |
| 7 | `product/app/src-tauri/src/watchdog.rs` |
| 6 | `product/release/frontend/ol_model_dialog.js` |
| 4 | `product/app/src-tauri/src/tasks.rs`、`design/status/current.json` |
| 3 | `design/status/HANDOFF.md` |
| 2 | `product/tools/eval_agent_behavior/run_eval.py` |
| 1 | `patch_context_wave3.py`、`code_map_bridge.py`、`agent_health.py`、`conversation_store.rs`、`design/status/README.md`、`INDEX.md`、`website/public/INDEX.md` |

`gateway.py` 两边改的是同一段：`main` 上有 12-12 的流续传与回执修复，本分支重写了 `_guarded_send` 并加入整流缓冲。文本冲突解决之后还会有语义冲突，合并后必须重跑 §2.1 和 §2.2。本分支缺少 `main` 的 28 笔独有提交，其中包括 code-map 的 PATH 注入修复 `2a71f06`。

### 3.3 低

- **F-09　启动时执行用户的 `.zshrc`。** `shell_snapshot::refresh()` 用 `<shell> -lic` 探测函数（8 秒超时），每次启动应用都会执行；花括号配对是简单计数。给命令加前缀的 `prefixed()` 在 `cfg(test)` 下是空操作，前缀路径没有测试。与 `main` 已装版本相同，不是本分支引入。
- **F-10　`capture_id = Some(0)` 会被登记**，并发的零号命令会被当成重复而拒绝（`capture_control.rs`）。
- **F-11　后台报告不再记录进展（本分支把 `main` 上能用的实现换成了占位）。** `main` 的 `ol8_agent_progress(claimed, evidence)` 在带证据时接受进展、写入 `progress_log` 并清零连续无进展计数，`ol8_report.progressed` 按进展事件计数。本分支 `d01a864` 把同一个命令改成不看参数、恒返回 `{"accepted":false,"reason":"CHECK_UNAVAILABLE"}`，`progressed` 写死为 0（`openlumind_agent.rs:45-49`、`:106`）。这是“模型自述不能算进展”的保守处理，但后台报告的进展账目从此是死的。全局只有一个调度槽。
- **F-12　上游错误信息几乎都被抹成“上游模型请求失败”。** `gateway.py:948` 的放行正则只接受 96 字以内的字母、数字和少量标点，真实的错误文本基本都过不了。
- **F-13　整流缓冲让首字延后。** 上游首片约 50 毫秒，客户端要等整段流结束（实测中位数约 1.56 秒）。`07_网关与模型.md:41` 已把增量解析列为后续工作。
- **F-14　技能里的残留与缺失。** `find-bugs/SKILL.md:6` 写死 `~/.mrdayone/skills/security-review/scripts/…`（文件在包里的 `security-review/scripts/` 下，这台机器碰巧有旧路径）；`driver`、`run`、`verify`、`find-bugs` 沿用 `.mrdayone/` 目录约定；`docs`、`slides`、`native-ui-design` 的模型可见文本里还有上游品牌名。
- **F-15　交付类技能的依赖不在仓库里。** `slides/SKILL.md:328-342` 依赖的 `fill.py` 没有入库，只有一个被忽略的本地副本；`slides/SKILL.md:312` 告诉模型模板库有约 6,400 / 5,800 / 600 份，仓库和应用包里是 0 份。`.slides.html`、`.doc.md`、`.wechat.html`、`.dash.html` 这些产物在 OL 自己维护的代码里没有引用，只在技能和冻结的基线包里出现（基线主包字面命中：`.slides.html` 1、`.doc.md` 1、`.dash.html` 0、`.wechat.html` 0）。交付类技能的端到端流程没有测过。
- **F-16　code-map 技能自相矛盾。** `SKILL.md:10` 承诺“不向用户仓库、`.git` 或 `AGENTS.md` 写入”，`scripts/code-map.mjs:808-811` 会写用户仓库的 `.git/code-map/activity.jsonl`，`code-map-init.mjs` 会往 `.claude/settings.json` 写钩子。
- **F-17　技能描述被截断。** `build-app`、`design-canvas`、`ego-browser` 的描述超过网关保留的 400 字，被从中间截断。
- **F-18　`provision_skill_runtime.sh:78-97`** 在没有 `package.json` 时写出一个，随后执行需要锁文件的 `npm ci`（读代码推断，未执行）。
- **F-19　提交署名。** 17 笔提交里 11 笔带 `Co-authored-by: Mr. Day One <noreply@mrday.one>`，仓库自己的品牌守卫（`mdo/0.14.32/server/fixtures/test_branding_guard.py`）和 `git_guide.txt` 都拒绝这种署名。
- **F-20　新工具的默认输出没有被忽略**：`harvest.json`、`product/reference/office-templates/_generated/`、分类子目录、`sync-manifest.json`。
- 子代理报告里有一组结论被我推翻：它说 `send_user_file`、`task_create`、`preview` 在运行时不存在。这三个在 92 工具目录里，基线主包里也有字面命中（3、4 处），执行逻辑在冻结的基线里而不是 OL 维护的源码里。“OL 自己的代码零引用”成立，“功能不存在”不成立。

### 3.4 文档与声明一致性

| 项目 | 文档记录 | 实测 |
|---|---|---|
| 已装 `lumind-ide` | `3957bec0…`，2026-12-11，回滚点 `OpenLumind.app.bak-20261211-221247` | `7a31f4ec…`，12-12 22:02；`~/Applications` 下只有 `bak-20261212-220308`。`main` 的 `current.json` 记的是对的 |
| 分支基线 | `da1e129`，“运行时改动在工作区” | `HEAD` 是 `1ad9db0`，其后 5 笔提交，工作区干净 |
| 严格回归 | 26/26 | 27/27 |
| Rust 单测 | 846 通过，2 失败（`machine.rs:237`、`shell_env.rs:114` 权限拒绝） | 848 通过，0 失败，21 忽略；两个失败在本机没有复现 |
| `current.json` 的 `rust_ai.passed` | 95 | 自动化框架实测 94 通过，13 忽略；同一文件里 `before_wire.rust_ai` 记的是 94/94 |
| npm、离线全套、三协议回放 | 4073/4074、851/851、各 9/9 + 4/4 | 一致 |
| 验收矩阵 | 18 组，完全验收 0，`release_ready: false` | 一致 |
| `design/status/` 日志份数 | 三处规定最多 2 份（`design/development/README.md:51`、`07_分支提交与交付流程.md:80`、`HANDOFF.md:25`） | 现有 3 份；`design/status/README.md:12` 仍写“最近两份” |
| ADR 索引 | `design/README.md:10` 写到 `ADR-004` | 实际 7 份，`INDEX.md:12` 已是 `ADR-007` |

“已装包”这一行在合并时会变成实际问题：本分支和 `main` 都改了 `current.json` 与 `HANDOFF.md`（冲突块 4 和 3），本分支这两份文件里的已装指纹是过期的，合并时应取 `main` 的值。

## 4. 与 `main` 的对照

前文的发现是不是 `main` 原本就有的，逐条查过。做法：先用 `git cat-file -e main:<路径>` 看涉及的文件在不在 `main` 上，再把 `main` 和本分支的网关源码各自用 `git archive` 导出到临时目录，用同一个脚本跑同样的实验（`exp_main_compare.py`，隔离 `HOME`，假上游，随机端口）。

**Responses 多轮装配（知识检索命中）**

| 输入形态 | `main` | 本分支 |
|---|---|---|
| 两轮用户消息 + 一次工具调用 | `user[问题1] tool_output[原输出] user[知识块] user[问题2]` | `user[问题1] user[空] tool_output[被知识块替换] user[问题2]` |
| 三轮纯文字对话 | 角色正确交替 | 助手的回答被回填成用户消息 |

**流的结束方式**

| 结束方式 | `main` | 本分支 |
|---|---|---|
| chat 正常结束 / 被输出上限截断 | 200 / 200 | 200 / 200 |
| chat 缺 `[DONE]` | 200 | 502 |
| chat 重复 `[DONE]` | 200 | 502 |
| chat 文字流中途断开（无结束原因） | 200，已收到的文字放出 | 502 |
| chat 工具调用完整但缺 `[DONE]` | 200，**工具调用放出** | 502 |
| responses 工具调用在 `response.completed` 之前断开 | 200，**工具调用放出** | 502 |
| responses 正常结束 / `response.incomplete` | 200 / 200，文字放出 | 200 / 502 |
| anthropic 正常结束 / `max_tokens` | 200 / 200 | 200 / 200 |

后两张表里加粗的两行是 `main` 上的洞：终止帧没到，工具调用照样交给了客户端。这正是本分支那道校验要堵的情况。所以 F-04 的改法是收窄校验的范围（纯文字的截断和 `response.incomplete` 放行），不是把校验撤掉。`main` 的前端拿到这种流之后怎么处理，我没有查。

**逐条归属**

| 发现 | `main` 上 | 依据 |
|---|---|---|
| F-01 Responses 多轮装配错位 | 没有 | 上表第一组实测；回填段由 `d01a864` 新增 |
| F-02 第三方浏览器安装脚本 | 没有 | 该技能不在 `main`（`main` 是 93 个技能） |
| F-03 采集与同步工具、踩点记录、23 个逐字并入的技能 | 没有 | 文件都不在 `main` |
| F-03 中三个与上游逐字节相同的工具定义 | 有 | `main` 的 `tools_01431.json` 同样 92 项，含这三个 |
| F-04 流完整性宽严不一 | 没有 | 上表第二组；校验代码 `agent_policy.py` 不在 `main` |
| F-05 日记与证据覆盖范围 | 没有该功能 | `agent_runtime/`、`agent/` 不在 `main` |
| F-06 必检项盲区 | 没有该功能 | 同上 |
| F-07 独立循环无入口 | 没有该功能 | 同上 |
| F-09 启动时执行 `.zshrc`、`prefixed()` 无测试 | 有 | `shell_snapshot.rs` 与 `main` 完全相同；`main` 同样在启动时 `refresh()`、`tasks.rs` 调 `prefixed()`、`cfg(test)` 下为空操作 |
| F-10 `capture_id = Some(0)` 被登记 | 没有 | `capture_control.rs` 不在 `main` |
| F-11 后台报告不记录进展 | 没有，是本分支改出来的 | `main` 按证据接受进展并计数 |
| F-12 上游错误信息被抹平 | 没有对应代码 | 这段是本分支重写的；`main` 怎么处理上游错误原文没有测 |
| F-13 整段流缓冲导致首字延后 | 有 | `main` 的 `_guarded_send` 同样先收完整段再返回 |
| F-14 至 F-16 技能残留、`fill.py`、code-map 自相矛盾 | 没有 | 这些技能不在 `main` |
| F-17 技能描述截断 | 规则有，超长的那三个没有 | `[:400]` 在 `main` 上一样 |
| F-18 `provision_skill_runtime.sh` 的 `npm ci` | 有 | 与 `main` 完全相同 |
| F-19 提交署名、F-20 默认输出未忽略 | 没有 | 都来自本分支的提交和工具 |
| §3.4 文档漂移 | 大部分没有 | `main` 的已装指纹是对的，`design/status/` 下是 2 份日志 |

结论：20 条发现里，与 `main` 共有的是 F-09、F-13、F-18、F-17 的截断规则和 F-03 里的工具定义这一部分。其余都是本分支带进来的，其中 F-01、F-04、F-11 三处是 `main` 原本没有问题、本分支改动之后才出现的。反过来，本分支也堵住了 `main` 上的两个洞，并且缺少 `main` 12-12 的 28 笔独有提交（断流字节续传、工具回执三态、MCP 工具指纹、会话名册、machine_probe、插件用户配置等）。

## 5. 未验证

- F-01 是在网关应用层用假上游证明的，没有用真实供应商跑过多轮对话；真实模型对错位输入的反应没有观察。正式前端第一跳打 `/v1/responses` 有正式包的协议说明为证；请求体是原生 `input` 这一点取自网关处理函数的注释（`gateway.py:985-989`）和策略测试夹具的请求形状，我没有抓真实前端的请求体。
- 没有启动原生应用窗口。§2.2 全部是隔离 Chrome 加受控模型。
- 没有联网：ego lite DMG 的签名与公证、上游仓库是否公开、上游接口的现状都不知道。
- F-05 里未跟踪工具的真实回执是否自带 `mutated` 标记没有确认。它只影响这些工具会不会让修订号递增，不影响“日记没有记录”这一结论。
- 子代理对提示词相似度的测量（新增 150 句里 18 句与上游逐字相同、34 句相似度不低于 0.90）我没有重算，只复核了三个工具定义逐字节相同这一条。
- `current.json` 里的资源文件数 1627 没有核对。
- 受控界面的各子套件（batch 18、tool_stop 6 等）只通过 27/27 的总数确认，没有逐项重跑。

## 6. 建议的处理顺序

1. 修 F-01，并补一条“多轮 + 知识命中”的 `prepare_responses` 回归测试。这是合并前唯一的硬性代码问题。
2. 决定 F-02、F-03 三样东西的去留：安装脚本至少要去掉自动去隔离和自动启动；采集与同步工具及其踩点记录建议移出仓库。
3. F-04、F-05、F-06 各补一条测试再改：`response.incomplete` 的文字流、`git` 与 `terminal` 的日记覆盖、带 `cd` 的必检命令。F-07 需要明确独立循环是留作实验还是接入正式包。
4. 合并 `main` 时按 §3.2 F-08 的清单逐个处理，`gateway.py` 两边的改动都要保留；交接文件取 `main` 的已装指纹。合并后重跑 §2.1 和 §2.2。
5. 顺手处理 §3.4 的文档漂移和 §3.3 的低危项。

## 附：复现脚本

都在 `/tmp/ol-audit-20261213/`，只读，不改工作区。网关脚本在 `product/local_brain_gateway` 下用 `.venv/bin/python -B` 运行，并给 `HOME` 指一个临时目录；Node 脚本直接 `node` 运行。

| 脚本 | 对应 | 看什么 |
|---|---|---|
| `run_gates.sh <输出目录>` | §2.1 | `summary.tsv` 的退出码，各步日志 |
| `run_e2e.sh <输出目录>` | §2.2 | `e01` 到 `e06` 的日志 |
| `exp_prepare_responses.py`、`exp_prepare_responses2.py` | F-01 | `MISALIGNED`；三种输入形态下“本分支 / 本分支之前”两列对照 |
| `exp_responses_e2e.py` | F-01 | `PROBE` 行里上游实际收到的角色序列 |
| `exp_stream_guard.py` | F-04 | 10 种结束方式的状态码和 `text_reached_client` |
| `exp/acceptance_probe.mjs` | F-06 | A 组必检项登记结果，B 组键是否匹配 |
| `exp/tracking_probe2.mjs` | F-05 | 每个场景的日记事件和收尾裁决 |
| `exp_main_compare.py <导出目录>` | §4 | `EXP1` 行是装配结果，`EXP2` 行是各种结束方式的状态码。导出目录用 `git archive <版本> product/local_brain_gateway product/recon/protocol product/recon/mse product/server` 生成，`main` 和本分支各一份 |

三协议回放单独重跑：`python3 -B product/recon/agent_runtime/wire_ui.py`，全部通过时最后一行是 `PASS wire UI ide agent`。
