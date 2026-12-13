# feat/skills-delivery-bundle 修复与对抗性测试报告（2026-12-13）

> 这是修复轮的验收记录：修了哪几处、每处怎么验的、哪些没修以及为什么。它不是审核报告（原报告是 `skills_delivery_bundle_audit_2026-12-13.md`，二次审核是 `..._review.md`），也不是变更日志。要判断“能不能合、凭什么合”读这一份；要判断“原分支有哪些问题”读审核报告。两者合起来的重点是：只有 F-01 是硬性代码问题，F-02/F-04/F-05/F-06 是可修的加固，F-06 里有一条建议被有意不采纳（见 §1）。

- 起点：审核报告 `skills_delivery_bundle_audit_2026-12-13.md` 与二次审核 `skills_delivery_bundle_audit_2026-12-13_review.md`。
- 工作分支：`audit/report-review-2026-12-13`（从 `feat/skills-delivery-bundle` 的 `1ad9db0` 拉出），修复完成后合回 `feat/skills-delivery-bundle`。
- 约定：只改代码与测试，没有安装、没有推送、没有触碰 `dev` / `main`。

## 1. 修复清单

| 编号 | 位置 | 改了什么 | 为什么 |
|---|---|---|---|
| F-01 | `product/local_brain_gateway/brain.py` | `_responses_input_to_messages` 增加 `with_index`，给每条消息带源下标 `_ol_src`；`prepare_responses` 的回填改为按标记回挂，不再用 `len(converted)-len(original)` 当前缀；reasoning 等未进视图的原生条目按源顺序补回 | 知识块插在最后一条 user 前，只要有两轮，旧实现的前缀假设就让回填从插入点起整体错一位：助手回答被当成用户消息、工具输出被知识块替换 |
| F-02 | `product/local_brain_gateway/bundled_skills/ego-browser/scripts/install.sh` | 删除两处 `xattr -dr com.apple.quarantine`，`strip_quarantine_attributes` 改为只记录不剥离；安装后不再 `exec open` 自动启动，改为打印位置 | 无哈希/签名校验的下载加上去隔离，等于绕过 Gatekeeper 首次启动检查；自动启动放大风险 |
| F-04 | `product/local_brain_gateway/agent_policy.py` | `response.incomplete` 不再一律当上游错误：无工具调用时标记终止、放行已收到的文字；有未完成工具调用才报错 | 与 chat 的 `finish=length`、anthropic 的 `max_tokens` 对齐，避免同一模型换一种协议就把可用回答变成不可重试的 502 |
| F-05 | `product/release/frontend/agent/evidence.js` | 命令集合补 `docker_compose_up`、`browser`、`devpreview`；写入集合补 `notebook`、`createproject`、`genimage`、`download`、`download_asset`、`saveskill`、`game_scaffold`、`web_scaffold`；`git` / `worktree` 按 `op` / `action` 区分读写；正式包独有的 `sessionworktree`、`mcp`（按 `mcpReadOnly`）、`gh`（按 op）也纳入 | 这些工具执行前后不留日记，中断后不进待核对状态；一刀切又会把 `git status` 误记成变更。名字以正式包 dist 为准，`src/main.js` 不进正式包，两者已分叉 |
| F-06 | `product/release/frontend/agent/evidence.js` | 必检项按分句处理否定；命令前的“运行/测试”或命令后的“通过/确认/确保”都算要求，但问句不算；“带 cd 前缀”的命令把目标目录解析成绝对路径留在证据键里，不再只剥前缀 | 旧实现整段出现“别运行 X”会清空整张必检表；带 `cd` 的命令永远识别不到；只剥前缀会让换目录跑同名命令冒充原检查 |

未修（保留或需另议）：

- F-03（上游采集/同步工具与逐字并入的技能去留）、F-07（独立循环入口）、F-08（与 main 的合并面）本轮未动。

## 2. 对抗性测试

两个只读脚本，隔离 `HOME`、用产品自己的模块与夹具，不改工作区：

- `design/archive/evidence/fix_adversarial_2026-12-13.py`（网关侧，F-01 / F-04）
- `design/archive/evidence/fix_adversarial_2026-12-13.mjs`（前端侧，F-05 / F-06）

### 2.1 网关侧（Python）：**19 项断言，0 失败**

F-01 的第一组强制打桩注入一个知识块，并先断言块确实出现——用占位串命不中知识库时走的是无注入路径，修复前的代码在那条路径上本来就正确，用例会假绿。

F-01（直接调用 `brain.prepare_responses`）：

| 用例 | 断言 | 结果 |
|---|---|---|
| 两轮 + 工具 + 知识命中 | U1、U2 都保留；工具输出未被知识块替换；角色序列未错位；输出仍是 `function_call_output` | PASS |
| 三轮纯文字（user/assistant/user/assistant/user） | 助手回答仍是 assistant，没被回填成 user | PASS |
| 含 reasoning 条目 | `type=reasoning` 的原生条目保留 | PASS |
| 两条工具调用 + 输出 | 两个输出各自对应 call_id，没有串位 | PASS |
| 空 input | 明确抛 `ValueError`，不静默生成空请求 | PASS |
| 字符串 input | 不崩，内容保留 | PASS |
| 知识关闭 | 角色仍正确（回归保护） | PASS |

F-04（ASGI 假上游，随机端口）：

| 结束方式 | 期望 | 实测 | 结果 |
|---|---|---|---|
| chat `finish=length` | 200，文字到达 | 200 / 到达 | PASS |
| chat 缺 `[DONE]` | 502（传输不完整，设计保留） | 502 / 不到达 | PASS |
| responses `incomplete(max_output_tokens)` | 200，文字到达 | 200 / 到达 | PASS |
| responses `incomplete(content_filter)` | 200，文字到达 | 200 / 到达 | PASS |
| responses 有未完成工具调用时截断 | 502 | 502 / 不到达 | PASS |
| anthropic `stop_reason=max_tokens` | 200，文字到达 | 200 / 到达 | PASS |

### 2.2 前端侧（Node）：**70 项断言，0 失败**（第二轮为 38 项，第三轮新增 32 项）

F-05（`evidence.js` 纯函数）：

- `git commit` / `git push` 记为写入；`git status` 不记为写入、计为只读命令；`worktree add` 记为写入、`worktree list` 不记；`sessionworktree sync` 记为写入、`list` 不记；`notebook` / `createproject` / `genimage` / `download` / `download_asset` / `saveskill` / `scaffold` 记为写入；`mcp` 缺只读标记按会写处理、`mcpReadOnly` 为真不记；`gh pr_merge_auto`（正式包真实 op）记写入、`gh pr_view` 不记；`docker_compose_up` / `devpreview` 记为命令；`terminal` 归一化的 `cmd` 仍记命令。全部 PASS。

F-06：

- “别运行 dev server，只要跑 `npm test`” 只登记 `npm test`；“只解释 `npm test` 命令，请勿执行” 不登记；问句“`npm test` 通过率是多少？”不登记；“在 `cd product/app && npm test` 通过前不要停” 登记；“跑一下 `cargo test --locked --lib`” 登记。
- 证据键：带 `cd` 的命令能对上必检项；cwd 设到同一目录也能对上；`cd /tmp/fake` 或根目录同名命令不能冒充；真正的组合命令（`cargo test && rm -rf x`）仍判 `CHECK_UNAVAILABLE`。全部 PASS。
- 记日记 ≠ 证据作废（第三轮新增，走真实运行控制器）：提交、推送、`pr_merge_auto`、`pr_reply`、退出并保留工作树、存技能都记为写入且不作废证据，“测试通过 → 该操作 → 收尾”判成功；`pull`、`stash`、进入工作树、合并基础分支、退出并删除工作树仍要求重验；提交进日记且意图按写入、回执记未改动；回执明说 `mutated:true` 时提交仍作废。全部 PASS。

## 3. 回归门禁

| 检查 | 结果 |
|---|---|
| 网关单测 `test_brain` + `test_lc1` + `test_openai_responses` | **143/143 passed, 0 failed** |
| 前端全量 `cd product/app && npm test` | **4074 用例，4073 通过，0 失败，1 跳过**（与修复前一致） |
| 离线全套 `bash product/recon/run_offline.sh` | **120 文件，832/832 Python + 19 Node = 851/851，ALL GREEN** |
| dist 一致性 `bash product/scripts/prepare_dist.sh --check` | **3/3 passed，OK** |
| 修复前实验（`exp_prepare_responses.py`） | 知识开启：`items preserved`（修复前 `MISALIGNED`） |
| 修复前实验（`exp_stream_guard.py`） | responses 截断由 502 变 200 |

说明：`npm test` 跑完 IDE 报 `product/app/website/public/tools.json` 有改动，`git status` 与 `git diff` 显示该文件未变（测试副作用是 mtime，不是内容）。

## 4. 未覆盖 / 保留

- **F-06 换目录执行**：不修，理由见 §1（与“原目录重跑”的安全设计冲突）。这是有意的取舍，不是漏修。
- **F-02 只做了安装脚本的加固**：没有校验 DMG 的签名/公证（需要联网与该文件的哈希来源），也没有改 `SKILL.md` 的描述措辞。技能仍会把模型引向安装路径，但安装不再自动绕过 Gatekeeper 或自动启动。
- **F-03 / F-07 / F-08**：去留、独立循环入口、与 main 的合并面都不是本轮“修复代码”的范围。
- **原生窗口**：没有启动 `~/Applications/OpenLumind.app`（无明确指令不重装/不改用户目录），本轮验证都在网关层与前端模块层。
- **真实供应商**：F-01 用假上游验证，没有用真实 OpenAI 兼容服务跑多轮对话。

## 5. 结论

四处修复都经过对抗性用例与真实门禁验证：F-01 的装配错位消失且不丢 reasoning/工具输出；F-04 的三种协议截断行为对齐；F-05 的日记覆盖补齐且 git 读写区分；F-06 的否定词、带 cd 修好，证据键保留真实目录。前端全量、网关单测、离线全套、dist 校验全部通过，可以合回 `feat/skills-delivery-bundle`。

## 6. 复核整改（第二轮，2026-12-13 晚）

第一轮报告被复核指出五处问题，本轮逐条处理：

| 复核项 | 处理 | 验证 |
|---|---|---|
| F-06 只剥 `cd` 前缀，目录从证据键里丢掉 | `splitCd` + `resolveDir`：目标目录解析成绝对路径进键；`cwd` 也按绝对路径归一 | 用户要求 `cd product/app && npm test` 时，`cd /tmp/fake && npm test` 对不上；cwd 设到 `product/app` 直接跑能对上；旧版代码下这组断言红 |
| F-05 类型名取自不进正式包的 `src/main.js` | 按 dist 明文分片补 `devpreview`、`sessionworktree`（按 action）、`download_asset`、`saveskill`、`mcp`（按 `mcpReadOnly`）、`gh`（按 op） | 旧版代码下 `sessionworktree` / `download_asset` / `devpreview` 三条断言红 |
| F-06 问句被登记成必检项 | `是否` / `有没有` / 句末 `吗/呢/多少/如何/怎么` 判为问句，不登记 | “`npm test` 通过率是多少？”登记数为 0；旧版为 1 |
| F-01 引入非 dict 条目崩溃 | `_flush_native` 对非 dict 源条目原样放行 | 字符串 / 整数 / null 三种 input 不再抛异常，条目保留在输出末尾；修复前会抛 `ValueError` / `TypeError` |
| F-04 放行没限定协议 | `response.incomplete` 分支加 `self.protocol == 'responses'` | chat 流夹同名事件从 200 变 502；responses 纯文字仍 200、带工具仍 502；旧版 chat 为 200 |
| 五处修复没有回归测试 | `test_brain.py` 加多轮 + 打桩知识 + 工具回填；`test_policy.py` 加三协议 incomplete；`agent-runtime-evidence.test.mjs` 加目录键、问句、真实类型名 | 变异验证：把 `brain.py` 换回 `1ad9db0`，F-01 三条断言红；换回上一轮 `agent_policy.py`，chat 夹 incomplete 判 200 |
| F-02 文档没同步 | `install-macos.md` 改成“保留 quarantine、不自动启动、打印位置” | 与 `install.sh` 当前行为逐条对齐 |
| 对抗脚本 HOME 未隔离 | `os.environ['HOME']` 直接赋值；F-01 用例打桩知识块并先断言注入 | 脚本 19 项全过，第一组不再走无注入假绿路径 |

仍未修：F-03（上游采集工具与逐字并入技能的去留）、F-07（独立循环入口）、F-08（与 `main` 的合并面）。

更正（第三轮）：上面关于提交署名的旧说法（“由提交工具按固定规则添加，要移除需在提交规范层面明确”）不准确。仓库规范早已明确：`product/server/prompts/git_guide.txt` 的 “No tool/model attribution in commit or PR text” 禁止 `Co-Authored-By` 尾注和 “Generated with …” 行。第二轮的改动当时没有提交，提交时不带工具署名即可。

## 7. 复核整改（第三轮，2026-12-13 夜）

第二轮完成后又收到一份第三方复核。用户指示对照复核、需要修复的全部修复。逐条处置如下，证据与门禁数字见[复核报告 §7、§8](skills_delivery_bundle_recheck_2026-12-13.md)。

| 复核项 | 处理 | 验证 |
|---|---|---|
| `gh` 合并 PR 的真实 op 是 `pr_merge_auto`，旧判定算成只读 | 改成只读白名单反判，未知 op 按写 | 回归与对抗各补一条；旧判定返回 false，新判定 true |
| 礼貌问句（“能跑一下 `npm test` 吗？”）漏登记 | 先看命令前有没有动作词，再判问句 | “能跑一下 `npm test` 吗？”登记数为 1；“通过率是多少”“为什么没通过”仍为 0 |
| POSIX 上反斜杠被当成路径分隔符 | 只在 Windows 上把反斜杠当分隔符 | `cd "product\app"` 与 `cd product/app` 的证据键不同 |
| 记入写入会让已通过的检查失效（`CHECK_STALE`） | 新增 `keepsEvidence`，把“记日记”和“证据作废”拆开：提交、推送、`gh` 写操作、保留工作树的退出、存技能只记日记；回执明说改了文件、拉取/暂存/切换分支、进入/删除工作树、合并基础分支照旧作废；丢了回执仍进 `reconcile` | 回归 26 → 30，对抗脚本 38 → 70；七种还原各自转红。决策补进 ADR-007 |
| `notebook_edit → write`，`notebook` 是死条目 | 采信，保留条目 | 不产生误记；删了反而会在旧基线回退时漏掉 |
| 署名 | 仓库规范已禁止，不是待明确 | 见 §6 末尾的更正 |
| 第二轮报的 `dist 3/3` 当时并不成立 | 成立：改了 `evidence.js` 后没重建 dist | 第二轮末已重建；第三轮再次重建并复验 3/3 |

两处范围说明：

- `save_skill` 归入“只记不作废”是本轮在上一轮建议之外加的：复核原文点名的不带 `mutated` 的三类里就有它，而且它写的是用户目录下的技能库（dist 映射器里的落点是 `~/<应用目录>/skills/<slug>/…`），不在工作区。2026-12-13 经用户确认保留（要求写进文档）；撤回方式是从 `keepsEvidence` 去掉这一行并同步用例。
- `exit_worktree` 带 `mode:'remove'` 仍然让证据作废。上一轮建议写的是“exit（保留）只记不作废”，没有区分删除；删除工作树会删文件。

F-03、F-07、F-08 仍未动。改动已提交为 `bcd53b4` 与 `f353d08`；未合并、未推送、未安装。

## 附：复现命令

```bash
# 网关侧对抗（F-01/F-04）
cd product/local_brain_gateway && .venv/bin/python -B ../../design/archive/evidence/fix_adversarial_2026-12-13.py
# 前端侧对抗（F-05/F-06）
node design/archive/evidence/fix_adversarial_2026-12-13.mjs
# 回归
cd product/app && npm test
cd product/app/src-tauri && cargo test --locked --lib
bash product/recon/run_offline.sh
bash product/scripts/prepare_dist.sh --check
```
