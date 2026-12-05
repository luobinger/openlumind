# GitHub 工具凭据与会话断点排查（2026-12-02）

> 后续更正（2026-12-02）：本文件保留当时排查记录。会话逐段操作栏的根因后来已确定为实际 dist 调用的整轮快照接口未在 Rust 壳实现/注册；已修复并通过安装包重启验收，见[整轮会话恢复](session_log_2026-12-02_整轮会话恢复.md)。下文“根因待定”不再代表当前状态。

## 目标

用户同时在用 Mr. Day One 助手和 OpenLumind 问同一个问题 `https://github.com/luobinger/PerkRadar.git，分析并解读一下这个项目`，两边结果差得很远：一边工具调用直接出错，另一边输入 token 烧到 26M。用户随后追加第二个现象：同一轮会话被切成四段各自带点赞栏的独立消息，思考过程全不见。要求详细排查、给解法，并且"对照一下你自己"。

## 结论

两类问题分开看，进度不同。

GitHub 那条定位到根因、修好、真机验过。不是提示词写错，也不是工具实现和我的不一样——`repo` 工具输出与 openlumind 的 `format_github_repo_overview` 逐字同源，0.14.7 基线的 `github_token()` 与当前源码一字不差。差别在运行时凭据可达性：这台机器用 `gh auth` 登录，token 在 gh 自己的凭据库里，既不在进程环境也不在 shell export；`github_token()` 原来只认 `GITHUB_TOKEN` 环境变量和登录 shell 探测。GUI 从 Dock 启动继承不到 shell 导出，于是 `github_repo` 发匿名请求，撞 GitHub 按出口 IP 的匿名配额：`403 API rate limit exceeded for 223.135.156.142`。报错是一整坨原始 JSON，模型据此判定"访问问题、换路子读不到更多"，转 deepwiki、转 git clone、派了两个后台任务，输入 token 堆到 26M、耗时 6m55s。

会话/思考那条的原假设被取证推翻，没有按它改代码。原以为"修复写在 `product/app/src`、跑的却是 `product/app/dist`，src/dist 错位"。逐项查下来 dist 主包 `main-DJf8tMan.js` 里 `reasoning_content` / `reasoning_details` / `reasoningBlocks` / `thinking_chars` / `answerStarted` 的消费逻辑都在，`prepare_dist.sh` 不打主包，前端与官方版同源；网关 `/v1/chat/completions` 对 OpenAI wire 走 `aiter_raw()` 原始字节透传，reasoning 字段不会被吃掉；`src-tauri/ai.rs` 的 reasoning 三条路与 0.14.7 基线一致。没有一个已查环节能解释现象。缺的是这一轮真实事件流的证据，不能在源码里继续猜。真机事件流取证要操作用户正在跑的实例、改它的 localStorage、发真实付费模型请求，须用户授权，没擅自做，步骤留在方案文件里。

## 改了什么

- `product/app/src-tauri/src/knowledge.rs`：`github_token()` 在环境变量、登录 shell 之后追加第三级 `gh auth token` 回退（新增 `gh_auth_token()`，用 `resolve_system_command("gh")` 找命令、独立线程 + `recv_timeout(4s)`、只读 stdout、失败安静返回 None、OnceLock 只探一次）；`github_error_text()` 的 403/429/401 分支覆盖 gh 与环境变量两条路并加"停止换路子 / 不要派后台任务 / 如实告诉用户"的止损指令；`github_get_json()` 改为自己发请求、把响应体交给 `github_error_text()`，不动共用的 `api_get_json`（GitLab/Gitee/Codeberg 保持原行为）。
- `.mrdayone/outputs/openlumind-snapshot/product/app/src-tauri/src/knowledge.rs`：同上三处按快照"自包含、逐项移植、不整文件覆盖"的做法搬过去，用快照自己的 `command()` / `resolve_system_command()` 实现，保持风格一致。
- `product/app/test/github-repo-credentials.test.mjs`（新增，3 条）：gh 回退存在且顺序正确、错误走 `github_error_text`、403/429 带止损指令。断言跑在剥注释源码上。
- `product/app/test/rust-agent-text.test.mjs`：`knowledge.rs` 的面向模型长文案基线 2 → 4，附事故说明。新增的两条 403/429 文案属于工具直接返回给模型的文本；挪到网关会晚一跳，记在基线里锁住不许再涨。
- `/Users/luobinger/.mrdayone/plans/plan-mx5kxl2518ll.md`：按取证结果修正会话/思考根因，删掉已被证伪的"src/dist 错位"结论，标注那条不可按旧假设实施。

## 怎么验的

| 检查 | 本轮实测 |
|---|---|
| `cargo check`（开发版） | `Finished dev profile`，无 error（仅既有 warning） |
| 新增守卫 `github-repo-credentials.test.mjs` | 3 pass / 0 fail |
| 变异验证：撤掉"停止换路子" | 2 pass / 1 fail，还原后 3 pass / 0 fail |
| `bash product/scripts/prepare_dist.sh --check` | OK — dist buildable |
| `npm test` 全量 | 3956 条 / 3955 pass / 1 fail；唯一失败是本轮无关的既有问题，见下 |
| `install_app.sh build` | release 编译 3m30s，签名完成，产出 `target/release/bundle/macos/OpenLumind.app` |
| `install_app.sh install` | 装到 `~/Applications/OpenLumind.app`，bundle id `ai.openlumind`，authority `Lumind Local Signing`，michael-ide sha256 `8a921523b521a7ce93a0f6f276c03d348c5f0d50d263b4fa1b14d0e2b5d13c8e`，内置 files 1515 / knowledge_chunks 2046 / tools 142 |
| Dock 启动方式 | 用 LaunchServices 启动（和 Dock 点击同一条路径，进程继承 launchd 环境、拿不到 shell 导出），进程从 `~/Applications/OpenLumind.app/Contents/MacOS/michael-ide` 起来，pid 85985 |
| 真机发原问题 | 十几条 `github_repo` 读取（tree / readme / file）全部 `search_status: success`，**无一条 403** |
| 真机资源栏 | `上下文 136.6k / 960.0k，14%`，最近一次请求 `输入 135.4k（缓存 66.2k · 未缓存 69.1k）· 输出 1.2k`；原来的 26M 和"2 个后台任务在跑"都没出现 |
| 会话/思考（同一轮观察） | DOM 结构里思考文本在流里，最后是一条合并好的解读，没有裂成四段各自带点赞栏的独立消息 |

真机这一轮已经证明：Dock 启动路径下 gh 回退生效，403 和 token 失控都消失。资源栏数字（136.6k、输入 135.4k）是本轮实测，不是估算。

## 一个既有的全量测试失败

`test/truthfulness.test.mjs` 的第 42 行读 `product/server/prompts/no_flattery.txt` 找 `Bad news goes first` 这个精确短语，但最近一次提交 `3451efa`（诚实规则合并到 truth_core 单一真源）把那条规则挪进了 `truth_core.txt`，句子变成 `Bad news goes first, undiluted:`。测试与提示词不同步，不是本轮引入。本轮没有改提示词或测试去掩盖它。这条既有失败已单独记进项目记忆。

## 还没解决

- 会话截断 / 思考消失：原假设证伪，根因待定。这一轮真机没复现症状，但只跑一轮、没改那部分代码，不能说根治；要在有思考卡的那个模型上多跑几轮、必要时抓一次真实事件流（reasoning 事件到没到前端、`answerStarted` 后有没有被掐断、工具叙述是否各自落库）。取证要用户授权动运行中的实例和真实付费请求。
- 反向验证（临时让 `gh auth token` 失败、清空 `GITHUB_TOKEN` 看新错误文本）：要改本机 gh 登录态和环境变量，风险大于收益，本轮没做。
- 快照完整 `cargo check`：被缺构建期 sidecar（`binaries/automation-server-aarch64-apple-darwin`）挡住，那是 `build-desktop.sh` 要求外部传入的前置条件，与改动无关。已用模块 preflight（62 个 mod 缺 0）、三处改动标志与开发版逐项对照（全部一致）、rustc 编译改动函数形状替代验证。

## 安装位置

本轮从 Dock 路径启动的是 `~/Applications/OpenLumind.app`（pid 85985）。`/Applications` 下的旧副本不看。
