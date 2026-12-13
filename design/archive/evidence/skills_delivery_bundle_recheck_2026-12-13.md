# feat/skills-delivery-bundle 整改复核报告（2026-12-13）

> 复核对象：第二轮整改（2026-12-13 晚）对 `skills_delivery_bundle_fix_test_report_2026-12-13.md` 的执行结果。
> 复核方式：只读源码与 `dist`、跑项目自带门禁、用临时目录中的旧版本做变异对照。未改被复核的实现（唯一改动见 §4.1）。
> 结论：复核报告指出的五项都已落地并有回归；其中对 `notebook_edit` 的一条断言当时未能独立复现（第三方随后解出，见 §1 与 §3），不应按它删除代码。本轮新发现一处漏项，已补。
> 第三方复核反馈的处置见 §7；记日记与证据作废的拆分见 §8。

## 1. 结论摘要

| 复核项 | 复核报告的说法 | 本轮实测 | 判定 |
|---|---|---|---|
| F-06 目录从证据键里丢掉 | 换目录跑同名命令能冒充，cwd 写法对不上 | 新代码：`cd product/app` 与 cwd=`product/app` 都能对上；`cd /tmp/fake` 对不上。旧代码：后两项红 | 成立，已修 |
| F-05 类型名取自 `src/main.js` | preview / worktree / 下载的类型名与正式包不符 | `dist` 明文分片确认 `devpreview`、`sessionworktree`、`download_asset`；新名单已补。旧代码三条断言红 | 成立，已修 |
| `notebook_edit` 是 `write`，`notebook` 是死条目 | 建议删掉 `notebook` | 第三方解出映射器对 `notebook_edit` 返回 `type:"write"`，全包没有 `type:"notebook"` 的输出；我未能独立复现 | **成立（死条目）**，保留不删 |
| 五处修复没有回归测试 | 还原旧代码后门禁仍全绿 | 新增用例在 `1ad9db0` 的 `brain.py` 上红 3 条；上一轮 `agent_policy.py` 上 chat 夹 incomplete 判 200；上一轮 `evidence.js` 上红 6 项 | 成立，已补 |
| F-01 非 dict 条目崩溃 | 字符串变 413、整数/null 变 500 | 三种畸形条目原样保留在输出末尾，不再抛异常 | 成立，已修 |
| F-04 放行没限定协议 | chat 流夹 `response.incomplete` 被判 200 | 现在 chat 502、responses 纯文字 200、responses 带工具 502；旧版 chat 为 200 | 成立，已修 |
| 对抗脚本 HOME 未隔离 | `setdefault` 在 HOME 已存在时不生效 | 改为直接赋值；F-01 打桩知识并先断言注入 | 成立，已修 |
| 报告称 25 / 24 项 | 实际少于此数 | 本轮脚本实跑网关 19 项、前端 38 项（第三轮扩为 70 项，见 §8） | 原报告数字已修正 |

## 2. 逐项证据

### 2.1 F-06 证据键

`product/release/frontend/agent/evidence.js` 现在用 `splitCd` 拆出 `cd` 目标，`resolveDir` 按基准目录解析成绝对路径后进键；`cwd` 也走同一条归一。实测：

| 输入 | 用户要求 | 结果 |
|---|---|---|
| `cd product/app && npm test` | `cd product/app && npm test` | 对上 |
| cwd=`product/app`，`npm test` | 同上 | 对上 |
| `cd /tmp/fake && npm test` | 同上 | 对不上 |
| 根目录 `npm test` | 同上 | 对不上 |
| `cd a && cd b && npm test` | 任意 | 不记录为测试证据（保守） |

回归：`product/app/test/agent-runtime-evidence.test.mjs` 三条用例；换回上一轮 `evidence.js` 时“换目录不能冒充”“cwd 对不上”等六项转红。

### 2.2 F-05 正式包类型名

从 `product/app/dist/assets/msg-time-*.js`（明文分片）直接读到：

- `{type:'devpreview', ...}` —— `preview` 工具；
- `{type:'sessionworktree', action:'sync', ...}` —— `sync_with_base_branch`；
- `{type:'download_asset', ...}` —— `download_file` 带 `asset_type`；
- 主包写类型集合里有明文 `'notebook'`。

新名单覆盖 `devpreview`、`sessionworktree`（按 action）、`download_asset`、`saveskill`、`mcp`（按 `mcpReadOnly`）、`gh`（按 op）。`gh` 的写动词表含 `create / reply / merge / comment / close / reopen / edit / delete / rerun / cancel / review / approve`；`pr_review_comments`、`pr_view`、`pr_checks` 不算写。

### 2.3 网关两处

- `brain.py` 的 `_flush_native` 对非 dict 源条目原样放行。实测字符串、整数、null 三种 input 不再抛异常，条目保留在 `input` 末尾。
- `agent_policy.py` 的 `response.incomplete` 分支限定 `self.protocol == 'responses'`。实测 chat 流夹同名事件从 200 变 502，responses 纯文字仍 200、带未完成工具仍 502。

### 2.4 回归测试

| 文件 | 新增内容 | 结果 |
|---|---|---|
| `test_brain.py` | 多轮 + 打桩知识 + 工具回填 + 畸形条目 | 149/149 |
| `test_policy.py` | 三协议 `response.incomplete` | 11/11 |
| `agent-runtime-evidence.test.mjs` | 目录键、问句、正式包类型名、gh 写操作 | 26/26 |
| 对抗脚本 `.py` | 19 项 | 0 失败 |
| 对抗脚本 `.mjs` | 38 项（第三轮扩为 70 项，见 §8） | 0 失败 |

变异验证（在临时目录换回旧版本，不改工作区）：

- `brain.py` ← `1ad9db0`：F-01 三条断言红（知识块未注入、工具输出被替换、用户消息被清空）。
- `agent_policy.py` ← 上一轮：chat 夹 `response.incomplete` 判 200。
- `evidence.js` ← `a7b974b`：换目录、cwd、问句、`sessionworktree`、`download_asset`、`devpreview` 六项红。
- `gh pr_reply`：上一轮返回 false（不记写入），本轮返回 true。

### 2.5 文档与交接

- `install-macos.md` 已改成“保留 quarantine、不自动启动、打印位置”，与 `install.sh` 当前行为一致。
- `HANDOFF.md`、`current.json` 记录本轮整改；`source_base_commit` 改为 `a7b974b`；`tests` 更新为 npm 4076 通过 / 1 跳过、offline 858。
- `design/status/` 只保留两份日志（12-12、12-13），旧的 12-11 两份已 `git mv` 进 `design/archive/sessions/`；`INDEX.md`、`website/public/INDEX.md`、`复刻进度总览.md`、`构建与运行状态.md` 的链接同步。
- 离线门禁包含文档链接与状态一致性检查：120 文件、858/858，ALL GREEN；`prepare_dist --check` 3/3。

## 3. 未证实 / 保留

- **`notebook_edit` 的最终 type**。第三方复核解出映射器对 `notebook_edit` 返回 `type:"write"`，并确认全包没有 `type:"notebook"` 的输出；主包明文里的 `'notebook'` 是基线自己的旧写类型集合，不是当前产出。我未能独立复现这一步。结论按“成立（死条目）”记，但**不删** `notebook` 条目：它不产生误记，删了反而会在旧基线回退时漏掉。
- **F-19 署名**。仓库自己的提交规范已经禁止：`product/server/prompts/git_guide.txt:11` 写明提交信息不得带 `Co-Authored-By` 等工具署名，品牌守卫也把 `Co-authored-by: Mr. Day One` 列为禁止照抄的上游内容。之前说“要移除需在提交规范层面明确”不准确——规范已明确，是本轮改动还没提交，提交时避开即可。

## 7. 第三方复核反馈的处置（2026-12-13 21:00）

| 发现 | 核实 | 处置 |
|---|---|---|
| `gh` 合并 PR 的真实 op 是 `pr_merge_auto`，按动词结尾的正则匹配不到 | 成立：dist 三个分片里有该 op；旧判定返回 false | 改成只读白名单反判，未知 op 按写；回归与对抗各补一条 |
| 记入写入会让已通过的检查失效（`CHECK_STALE`） | 成立：`runtime.js:189` 对 write=true 且回执无 `mutated:false` 按有变更处理；git 33 个回执、worktree、`save_skill` 都不带 `mutated` | 用户指示全部修复后已在第三轮落地，见 §8：`commit`/`push`/`gh` 写操作/`exit`（保留）只记不作废，另含 `save_skill`；带 `remove` 的 `exit` 仍作废 |
| 问句启发式漏登记礼貌请求 | 成立：“能跑一下 `npm test` 吗？”旧判定为 0 | 先看动作词再判问句；补回归 |
| POSIX 上反斜杠被当路径分隔符 | 成立：`cd "product\app"` 与 `cd product/app` 键相同 | 仅 Windows 把反斜杠当分隔符；补回归 |
| `notebook_edit → write`，`notebook` 是死条目 | 第三方解出；我未能独立复现 | 采信，保留条目（无害），报告改为“死条目，不删” |
| 署名 | 仓库 `git_guide.txt:11` 已禁止工具署名 | 不是待规范明确；2026-12-13 的提交（`bcd53b4`）未带工具署名 |
| `dist 3/3` 当时不成立 | 成立：20:45 改 `evidence.js` 后未重建 dist | 本轮已重建并复验 3/3 |

改后的门禁：`test_brain` 149/149、`test_policy` 11/11、前端证据 26/26、`npm test` 4076/4077（0 失败、1 跳过）、离线 858/858、dist 3/3；对抗脚本网关 19 项、前端 38 项。第三轮把对抗脚本扩到 70 项，门禁数字见 §8。

## 8. 第三轮处置：记日记与证据作废拆开（2026-12-13 夜）

用户指示对照第三方复核、需要修复的全部修复。§7 留待拍板的那一项在此落地。

**复现。** 用正式宿主走“改文件 → 测试通过 → 执行一个回执不带 `mutated` 的写入 → 收尾”，模型不重跑检查、连续收尾三次。修复前：`git commit`、`git push`、`gh pr_merge_auto`、`gh pr_reply`、退出工作树（保留）、`save_skill` 六种都先判 `CHECK_STALE` 续跑，最终 `incomplete`。

**根因。** `runtime.js` 用同一个 `isWriting` 既决定要不要记日记，又决定“回执没说 `mutated:false` 时算不算改了内容”。正式包只有文件类执行器的回执带 `mutated`：主包里 65 处 `mutated:` 都在文件类执行器、生成类工具与运行摘要一侧，`desktop-mode-*.js` 与 `msg-time-*.js` 里没有这个字段。

**dist 取证（只读）。**

| 来源 | 读到的事实 |
|---|---|
| `desktop-mode-*.js` 策略表 | git 只读 op 是 `status` / `diff` / `show` / `log` / `blame` / `stash_list` / `conflicts`，其余算改动；gh 只读 op 是 `pr_view` / `pr_checks` / `actions_log` / `pr_review_comments`。与现有 `isWriting` 一致，§7 的三处代码修复成立 |
| 同上，git 命令的影响门 | `commit` 归 `local`，`push` 归 `remote`；gh 的 `pr_create` / `pr_reply` / `pr_merge_auto` 全归 `remote` |
| 同上，`sessionworktree` 策略 | 只有 `exit` 且 `mode:'remove'`、以及 `sync` 需要审批并在只读模式拦截 |
| 同上，退出执行器 | `action` 只认 `keep` / `remove`；`remove` 才删工作树和分支，`keep` 只切回原目录 |
| 主包映射器 | `exit_worktree` 映射为 `{type:'sessionworktree', action:'exit', mode, discardChanges, path}`；`save_skill` 的落点是 `~/<应用目录>/skills/<slug>/…` |

**决定。** [evidence.js](../../../product/release/frontend/agent/evidence.js) 新增 `keepsEvidence`：副作用不落在被检查内容上的写入，只记日记、不作废证据。[runtime.js](../../../product/release/frontend/agent/runtime.js) 只在“算写入、且 `keepsEvidence` 为假”时才沿用“没说没改就是改了”的推定。决策补进了 [ADR-007](../../decisions/ADR-007_agent-run-evidence.md)。

| 操作 | 记日记 | 让证据作废 |
|---|---|---|
| `git commit`、`git push` | 是 | 否 |
| `gh` 写操作（`pr_create`、`pr_reply`、`pr_merge_auto` 及未知 op） | 是 | 否 |
| 退出工作树且 `mode` 不是 `remove` | 是 | 否 |
| `save_skill` | 是 | 否 |
| 回执明说 `mutated:true`（如提交钩子改了文件） | 是 | 是 |
| `git pull` / `stash` / `clone` / 切换分支 | 是 | 是 |
| `sessionworktree` 的 `enter`、`sync`、`exit` + `remove` | 是 | 是 |

两处和 §7 的建议不一样，说明如下：

- **`save_skill` 一并归入只记不作废。** §7 的建议只列了 commit、push、gh、exit，但复核原文点名不带 `mutated` 的三类里就有它，而且它写的是用户目录下的技能库，不在工作区。2026-12-13 经用户确认保留（要求写进文档）；撤回方式是从 `keepsEvidence` 去掉这一行并同步用例。
- **`exit` 带 `mode:'remove'` 仍然作废。** §7 写的是“exit（保留）只记不作废”，没有区分删除。删除工作树会删文件，必须重验；上游自己的策略也是这么分的。

`enter` 保持作废：进入工作树后相对路径都落在另一份内容上，之前在主目录取得的证据不能替它背书。

**没有放宽的部分。** 丢了回执的提交、推送仍进入 `reconcile`，等人工核对；日记里意图仍按 `write` 登记，回执如实记 `mutated:false`。两项都有用例钉住。

**验证。**

- 回归：[agent-runtime-evidence.test.mjs](../../../product/app/test/agent-runtime-evidence.test.mjs) 26 → 30。
- 对抗脚本 `.mjs` 38 → 70，新增一段走真实运行控制器的端到端用例。第一次跑时“提交仍留痕”两条报失败，原因是脚本按数组下标取最后两条记录，而宿主收尾后会再追加一条 `finish`；改为按 op 取之后通过。日记记录本身没有问题。
- 变异（在临时目录还原，不动工作区）：`runtime.js` 还原为按 `write` 推定，红 2 条；`keepsEvidence` 分别改成 git 读写全放行、`exit` 不看 `mode`、`exit` 全作废、漏 `push`、漏 `commit`、漏 `saveskill`，各红 2–3 条；全部还原后 30/30。对抗脚本对三种还原分别红 7、2、2 项，还原后 70/0。
- dist 已重建（只生成、不安装），apply 与 `--check` 均 3/3，`dist/assets/agent/` 与 release 源码一致。

**门禁（本轮实测）。**

| 检查 | 结果 |
|---|---|
| 网关 `test_brain` / `test_lc1` / `test_openai_responses` | 149/149、10/10、23/23 |
| 网关策略 `test_policy` | 11/11 |
| 前端证据 | 30/30 |
| 前端全量 `npm test` | 4081 项，4080 通过，0 失败，1 跳过 |
| 严格运行时 `test_runtime.py` | 不开浏览器 7/7；`OPENLUMIND_CHAT_E2E=1` 时 24/24（隔离 Chrome，IDE 与智能体两种布局，未指定签名网关） |
| 对抗脚本 | 网关 19 项、前端 70 项，0 失败 |
| dist `prepare_dist.sh` | apply 3/3、check 3/3 |
| 桌面壳 `cargo test --locked --lib` | 848 通过，0 失败，21 忽略 |
| 自动化框架 `cargo test --locked --lib` | 94 通过，0 失败，13 忽略 |
| 离线全套 `run_offline.sh` | 120 文件，839 Python + 19 Node，858/858，ALL GREEN |

**仍未覆盖。**

- 提交钩子（如 lint-staged）改写的文件不在回执里，和“测试命令自己改文件”是同一个限制，本轮没有处理。
- 原生窗口：本轮在宿主与运行控制器层验证，没有启动 `~/Applications/OpenLumind.app`。
- 已提交为 `bcd53b4` 与 `f353d08`；未合并、未推送、未安装。

## 4. 新发现

### 4.1 `gh pr_reply` 漏记（已修）

上一轮的 `gh` 写动词表没有 `reply`，回复 PR 评论不会记成写入。只读模式的提示文本把 `pr_create` 与 `pr_reply` 并列为写操作，说明它是真实写路径。已补进 `evidence.js`、前端回归和对抗脚本，并对旧版做了变异确认（旧版 false，新版 true）。

### 4.2 其余两处边界，保留不改

- `mcp` 缺 `mcpReadOnly` 时按会写处理。映射层正常会给标记；缺失时多记一次，比漏记安全。
- `cd a && cd b && npm test` 这类嵌套 cd 不被当成测试证据（`subject` 只认单条命令）。保守，真实使用很少见。

## 5. 未覆盖

- 真实供应商多轮对话：F-01 仍用假上游，没有用真实 OpenAI 兼容服务跑。
- 原生窗口：未启动 `~/Applications/OpenLumind.app`，本轮验证都在网关与前端模块层。
- F-03、F-07、F-08：原样未动。
- 第二轮完成时未提交；2026-12-13 已随复核整改一并提交（`bcd53b4` 与 `f353d08`）。

## 6. 复现命令

```bash
cd product/local_brain_gateway && .venv/bin/python -B test_brain.py
cd product/local_brain_gateway && .venv/bin/python -B test_lc1.py
cd product/local_brain_gateway && .venv/bin/python -B test_openai_responses.py
cd product/recon/agent_policy && ../../local_brain_gateway/.venv/bin/python -B test_policy.py
cd product/app && node --test test/agent-runtime-evidence.test.mjs
cd product/app && npm test
bash product/recon/run_offline.sh
bash product/scripts/prepare_dist.sh --check
cd product/local_brain_gateway && .venv/bin/python -B ../../design/archive/evidence/fix_adversarial_2026-12-13.py
node design/archive/evidence/fix_adversarial_2026-12-13.mjs
```
