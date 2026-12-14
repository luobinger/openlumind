# 会话日志：审核复核整改与周收尾（2026-12-13）

> 本文记录同一天的两段工作：晚间的第二轮整改、夜间的第三方复核处置与第三轮整改，末尾是本周收尾。第二轮各节保留当时的记录原文；之后的结论变化统一写在“更正记录”里，不改写原文。

已装应用指纹：`lumind-ide` `3957bec0280d69e6ba94ffb4292fffe1363e3f901abf7a9f4c91a1bfc20f18b3`（`3957bec0…`，本轮未重装，与 [current.json](current.json) 一致）。

分支 `feat/skills-delivery-bundle`，基线 `a7b974b`。第二、第三轮整改已提交为 `bcd53b4`（代码与回归）与 `f353d08`（文档与交接）；未合并、未推送、未安装。

## 线索

| 轮次 | 触发 | 记录位置 |
|---|---|---|
| 第一轮 | 审核报告指出 F-01 至 F-08 | [整改报告](../archive/evidence/skills_delivery_bundle_fix_test_report_2026-12-13.md) §1–§5；修复已提交为 `a7b974b` |
| 第二轮 | 复核指出五处问题 | 本文第一节；[整改报告](../archive/evidence/skills_delivery_bundle_fix_test_report_2026-12-13.md) §6 |
| 第三方复核 | 第二轮完成后收到的复核意见 | 本文第二节；[复核报告](../archive/evidence/skills_delivery_bundle_recheck_2026-12-13.md) §7 |
| 第三轮 | 用户指示对照复核、需要修复的全部修复 | 本文第三节；[复核报告](../archive/evidence/skills_delivery_bundle_recheck_2026-12-13.md) §8 |

## 一、第二轮（晚间）

### 目标

上一轮「skills 交付包修复」被复核指出五处问题：F-05 类型名取自不进正式包的 `src/main.js`、F-06 把 `cd` 目录从证据键里丢掉、五处修复没有回归测试、F-01 对非 dict 条目崩溃、F-04 放行没限定协议。本轮逐条整改，并把文档与对抗脚本对齐。

### 改了什么

| 文件 | 改动 |
|---|---|
| [evidence.js](../../product/release/frontend/agent/evidence.js) | `splitCd` + `resolveDir`：`cd` 目标解析成绝对路径进证据键，`cwd` 同样归一；`commands` 补 `devpreview`；`writes` 补 `download_asset`、`saveskill`；`isWriting` 补 `sessionworktree`（按 action）、`mcp`（按 `mcpReadOnly`）、`gh`（按 op）；问句不登记必检项 |
| [brain.py](../../product/local_brain_gateway/brain.py) | `_flush_native` 对非 dict 源条目原样放行，不再 `dict()` 强转 |
| [agent_policy.py](../../product/local_brain_gateway/agent_policy.py) | `response.incomplete` 放行分支限定 `self.protocol == 'responses'` |
| [test_brain.py](../../product/local_brain_gateway/test_brain.py) | 加多轮 + 打桩知识 + 工具回填 + 畸形条目用例 |
| [test_policy.py](../../product/recon/agent_policy/test_policy.py) | 加 `test_incomplete_event_only_ends_responses`（chat 502 / responses 纯文字 200 / 带工具 502） |
| [agent-runtime-evidence.test.mjs](../../product/app/test/agent-runtime-evidence.test.mjs) | 加目录键、问句、正式包类型名三条回归 |
| [install-macos.md](../../product/local_brain_gateway/bundled_skills/ego-browser/references/install-macos.md) | 改成与 `install.sh` 一致：保留 quarantine、不自动启动、打印位置 |
| [对抗脚本](../archive/evidence/fix_adversarial_2026-12-13.mjs)（`.py` 与 `.mjs`） | HOME 直接赋值；F-01 打桩知识并断言注入；前端脚本改用正式包类型名与目录键断言；项数修正为 19 / 32 |
| [整改报告](../archive/evidence/skills_delivery_bundle_fix_test_report_2026-12-13.md) | 断言数改为实际值，追加「§6 复核整改（第二轮）」 |

### 怎么验的

| 检查 | 结果 |
|---|---|
| 网关单测 `test_brain.py` | 149/149 passed |
| `test_lc1.py` | 10/10 |
| `test_openai_responses.py` | 23/23 |
| 网关策略 `test_policy.py` | 11/11 |
| 前端全量 `npm test` | 4077 项，4076 通过，0 失败，1 跳过 |
| 离线全套 `run_offline.sh` | 120 文件，839 Python + 19 Node，858/858，ALL GREEN |
| dist 校验 `prepare_dist.sh --check` | 3/3 passed |
| 网关对抗脚本 | 19 项，0 失败 |
| 前端对抗脚本 | 38 项，0 失败（第三轮扩为 70 项） |

变异验证（换回旧代码确认守卫会红）：

- `brain.py` 换回 `1ad9db0`：F-01 三条断言红（知识块未注入、工具输出被替换、用户消息被清空）。
- `agent_policy.py` 换回上一轮：chat 流夹 `response.incomplete` 判 200（应为 502）。
- 前端换回 `a7b974b`：换目录冒充、cwd 对不上、问句登记、`sessionworktree` / `download_asset` / `devpreview` 六项红。

### 第二轮当时的未决项（原文，现有结论见第四节）

- F-03（上游采集/同步工具与逐字并入技能的去留）、F-07（独立循环入口）、F-08（与 `main` 的合并面）未动。
- `notebook_edit` 在正式包里的最终 type 仍未完全解出：主包明文里有 `'notebook'` 写类型，也有一处 `notebook_edit → write` 的分类映射；保留 `notebook` 条目，不按未证实的结论删除。
- 提交署名 `Co-authored-by: Mr. Day One` 由提交工具固定添加，未在本轮移除；要改需在提交规范层面处理。
- 未安装、未合并、未推送；分支仍为 `feat/skills-delivery-bundle`，改动留在工作区。

## 二、第三方复核处置（21:00）

第二轮之后收到一份第三方复核。逐条核实后的处置如下，证据见[复核报告 §7](../archive/evidence/skills_delivery_bundle_recheck_2026-12-13.md)。

| 复核意见 | 核实 | 处置 |
|---|---|---|
| `gh` 合并 PR 的真实 op 是 `pr_merge_auto`，按“动词在结尾”的正则匹配不到，合并 PR 不记日记 | 成立：dist 的 `desktop-mode-*.js` 与 `msg-time-*.js` 里都有该 op | 改成只读白名单反判，未知 op 按写；回归与对抗各补一条 |
| 礼貌问句（“能跑一下 `npm test` 吗？”）漏登记必检项 | 成立：旧判定登记数为 0 | 先看命令前有没有动作词，再判问句；“通过率是多少”“为什么没通过”仍不登记 |
| POSIX 上反斜杠被当成路径分隔符，`cd "product\app"` 与 `cd product/app` 的证据键相同 | 成立 | 只在 Windows 上把反斜杠当分隔符 |
| 记入写入会让已通过的检查失效 | 成立 | 当时留待用户拍板；第三轮落地，见第三节 |
| `notebook_edit → write`，`notebook` 是死条目 | 第三方解出映射器对 `notebook_edit` 返回 `type:"write"`，全包没有 `type:"notebook"` 的输出 | 采信。条目保留不删：它不产生误记，删了反而会在旧基线回退时漏掉 |
| 提交署名 | 仓库自己的 `git_guide.txt` 早已禁止工具署名 | 不是待规范明确；改动于 2026-12-13 提交（`bcd53b4`、`f353d08`），均未带工具署名 |
| 第二轮报的 `dist 3/3` 当时并不成立 | 成立：改了 `evidence.js` 之后没有重建 dist | 已重建并复验 3/3 |

另有一处自查发现：`gh pr_reply`（回复 PR 评论）在第一版的写动词表里漏了，已补进 `evidence.js`、回归和对抗脚本。

## 三、第三轮：记日记与证据作废拆开

### 起因

用户指示“对照一下，然后需要修复的内容全部修复”。第二节里唯一没落地的是“记入写入会让已通过的检查失效”。

### 复现

用正式宿主 [ol_context_wave3.js](../../product/release/frontend/ol_context_wave3.js) 走同一条路径：改文件 → 测试通过 → 执行一个回执不带 `mutated` 的写入 → 收尾。模型不重跑检查，连续收尾三次。

修复前，下面六种操作全部先判 `CHECK_STALE` 续跑，第三次收尾落到 `incomplete`：`git commit`、`git push`、`gh pr_merge_auto`、`gh pr_reply`、退出工作树（保留）、`save_skill`。

也就是说，“改完 → 测试通过 → 提交”每次都要多跑一轮；用户要求“测试 → 退出工作树”时，任务会被判未完成。这个问题从第一轮把 git 纳入日记判定时就存在，第二节把 `gh`、工作树、`save_skill` 纳入后范围变大。

### 根因

[runtime.js](../../product/release/frontend/agent/runtime.js) 用同一个 `isWriting` 回答两个不同的问题：

- 要不要记日记（先记意图、再收回执）；
- 回执没说 `mutated:false` 时，算不算改了被检查的内容。

正式包只有文件类执行器的回执带 `mutated`。主包里 65 处 `mutated:` 都在文件类执行器、生成类工具与运行摘要一侧；`desktop-mode-*.js` 与 `msg-time-*.js` 里没有这个字段。git、gh、工作树、存技能的回执因此一律被当成“改了”。

### dist 取证（只读）

| 来源 | 读到的事实 |
|---|---|
| `desktop-mode-*.js` 策略表 | git 只读 op 是 `status` / `diff` / `show` / `log` / `blame` / `stash_list` / `conflicts`，其余算改动；gh 只读 op 是 `pr_view` / `pr_checks` / `actions_log` / `pr_review_comments`。与现有 `isWriting` 一致 |
| 同上，git 命令的影响门 | `commit` 归 `local`，`push` 归 `remote`；gh 的 `pr_create` / `pr_reply` / `pr_merge_auto` 全归 `remote` |
| 同上，`sessionworktree` 策略 | 只有 `exit` 且 `mode:'remove'`、以及 `sync` 需要审批并在只读模式拦截 |
| 同上，退出执行器 | `action` 只认 `keep` / `remove`；`remove` 才删工作树和分支，`keep` 只切回原目录 |
| 主包映射器 | `exit_worktree` 映射为 `{type:'sessionworktree', action:'exit', mode, discardChanges, path}`；`save_skill` 的落点是 `~/<应用目录>/skills/<slug>/…` |

### 决定

[evidence.js](../../product/release/frontend/agent/evidence.js) 新增 `keepsEvidence`：副作用不落在被检查内容上的写入，只记日记、不作废证据。`runtime.js` 只在“算写入、且 `keepsEvidence` 为假”时才沿用“没说没改就是改了”的推定。决策补进了 [ADR-007](../decisions/ADR-007_agent-run-evidence.md)。

| 操作 | 记日记 | 让证据作废 |
|---|---|---|
| `git commit`、`git push` | 是 | 否 |
| `gh` 写操作（`pr_create`、`pr_reply`、`pr_merge_auto` 及未知 op） | 是 | 否 |
| 退出工作树且 `mode` 不是 `remove` | 是 | 否 |
| `save_skill` | 是 | 否 |
| 回执明说 `mutated:true`（如提交钩子改了文件） | 是 | 是 |
| `git pull` / `stash` / `clone` / 切换分支 | 是 | 是 |
| `sessionworktree` 的 `enter`、`sync`、`exit` + `remove` | 是 | 是 |

有两处和上一轮给用户看的建议不一样：

- **`save_skill` 一并归入只记不作废。** 建议里只列了 commit、push、gh、exit，但复核原文点名不带 `mutated` 的三类里就有它，而且它写的是用户目录下的技能库，不在工作区。这是本轮自行扩的范围，2026-12-13 经用户确认保留（要求写进文档）；撤回方式是从 `keepsEvidence` 去掉这一行并同步用例。
- **带 `mode:'remove'` 的退出仍然作废。** 建议里写的是“exit（保留）只记不作废”，没有区分删除。删除工作树会删文件，必须重验；上游自己的策略也是这么分的。

`enter` 保持作废：进入工作树后相对路径都落在另一份内容上，之前在主目录取得的证据不能替它背书。

没有放宽的部分：丢了回执的提交、推送仍然让运行进入 `reconcile`，等人工核对；日记里意图仍按 `write` 登记，回执如实记 `mutated:false`。两项都有用例。

### 改了什么

| 文件 | 改动 |
|---|---|
| [evidence.js](../../product/release/frontend/agent/evidence.js) | 新增并导出 `keepsEvidence` |
| [runtime.js](../../product/release/frontend/agent/runtime.js) | 引入 `keepsEvidence`；`mutated` 的默认推定从“算写入”改成“算写入且会改内容”，其余逻辑不动 |
| [agent-runtime-evidence.test.mjs](../../product/app/test/agent-runtime-evidence.test.mjs) | 加四条回归：按副作用落点划分、六种操作只记不作废、五种操作仍作废、丢了回执仍暂停写入 |
| [对抗脚本](../archive/evidence/fix_adversarial_2026-12-13.mjs) | 新增一段 32 项：17 项纯函数判定、12 项走真实运行控制器的端到端（其中 1 项是回执明说改了文件）、3 项日记记录；另把“`gh pr_merge` 记为写入”的标签改成“未知 op 按写处理”，因为正式包没有 `pr_merge` 这个 op |
| [ADR-007](../decisions/ADR-007_agent-run-evidence.md)、[决策目录](../decisions/README.md) | 决策 2 补“记入日记不等于计入修订”及其边界 |

Rust 侧没有改：日记收到的是如实的 `mutated:false`，[journal.rs](../../product/app/src-tauri/src/agent_runtime/journal.rs) 对它本来就不给修订号加一，与前端账本保持一致。

### 验证

对抗脚本第一次跑时，“提交仍留痕”两条报失败。排查后确认是脚本自己的问题：按数组下标取最后两条记录，而宿主收尾后会再追加一条 `finish`，把下标顶掉了。日记记录本身完整（`intent(write)` → `receipt(mutated:false, verified)` → `finish`）。改成按 op 取，并把整条事件序列也钉住。

变异验证在临时目录里还原，不动工作区：

| 还原方式 | 结果 |
|---|---|
| `runtime.js` 改回按 `write` 推定（修复前行为） | 回归红 2 条；对抗脚本红 7 条 |
| `keepsEvidence`：git 读写全放行 | 回归红 2 条 |
| `keepsEvidence`：`exit` 不看 `mode` | 回归红 2 条；对抗脚本红 2 条 |
| `keepsEvidence`：`exit` 全作废 | 回归红 2 条 |
| `keepsEvidence`：漏 `push` | 回归红 2 条 |
| `keepsEvidence`：漏 `commit` | 回归红 3 条 |
| `keepsEvidence`：漏 `saveskill` | 回归红 2 条；对抗脚本红 2 条 |
| 全部还原 | 回归 30/30；对抗脚本 70/0 |

### 门禁（本轮实测）

| 检查 | 结果 |
|---|---|
| 前端证据 `node --test test/agent-runtime-evidence.test.mjs` | 30/30（第二轮 26/26） |
| 前端全量 `npm test` | 4081 项，4080 通过，0 失败，1 跳过（跳过项需显式 A 轨资源） |
| 严格运行时 `test_runtime.py` | 不开浏览器 7/7；`OPENLUMIND_CHAT_E2E=1`（隔离 Chrome，IDE 与智能体两种布局）24/24，退出 0 |
| 网关 `test_brain.py` / `test_lc1.py` / `test_openai_responses.py` | 149/149、10/10、23/23 |
| 网关策略 `test_policy.py` | 11/11 |
| 桌面壳 `cargo test --locked --lib` | 848 通过，0 失败，21 忽略，退出 0。此前记录的两项权限失败（`machine.rs:237`、`shell_env.rs:114`）这次都通过，应是当时运行环境的 `ps` 权限所致 |
| 自动化框架 `cargo test --locked --lib` | 94 通过，0 失败，13 忽略，退出 0 |
| 离线全套 `run_offline.sh` | 120 文件，839 Python + 19 Node，858/858，ALL GREEN |
| dist `prepare_dist.sh` | apply 3/3、`--check` 3/3；`dist/assets/agent/` 与 release 源码一致 |
| 对抗脚本 | 网关 19 项、前端 70 项，0 失败 |

### 还没覆盖

- 提交钩子（如 lint-staged）改写的文件不在回执里。这和“测试命令自己改文件”是同一个限制，本轮没有处理。
- 原生窗口：本轮在宿主与运行控制器层验证，没有启动 `~/Applications/OpenLumind.app`。
- F-03、F-07、F-08 未动。

## 四、更正记录

| 文档 | 原说法 | 现结论 |
|---|---|---|
| 本文第一节、[整改报告](../archive/evidence/skills_delivery_bundle_fix_test_report_2026-12-13.md) §6 | `notebook_edit` 的最终 type “仍未完全解出” | 第三方解出：映射器对 `notebook_edit` 返回 `type:"write"`，全包没有 `type:"notebook"` 的输出。`notebook` 是死条目，保留不删 |
| 同上 | 提交署名“要改需在提交规范层面处理” | 不准确。[git_guide.txt](../../product/server/prompts/git_guide.txt) 的 “No tool/model attribution in commit or PR text” 早已禁止 `Co-Authored-By` 尾注。整改报告 §6 末已加更正 |
| 第二轮报告 | `dist 3/3` | 当时并不成立（改了 `evidence.js` 后没重建 dist）；之后已重建并复验 |
| [status/README.md](README.md) | 活跃日志写的是 12-11 的两份 | 那两份已归档。改成不随日期失效的写法，清单以 `current.json` 与 HANDOFF 为准 |
| 本文文件名 | “复核整改第二轮” | 续写第三轮与周收尾后改名为现名；原文件此前尚未提交，改名没有历史链接需要迁移 |
| 本文第一节末尾、复核报告 §5 | “改动留在工作区 / 未提交” | 第二轮当时确实未提交；2026-12-13 已提交为 `bcd53b4` 与 `f353d08`，未合并、未推送、未安装 |

没有新增第三份日志，也没有归档 12-12 那份：它被矩阵、交接看板、运行状态等 5 份文档引用，自身还有 45 条相对链接。为腾位置去搬它，代价和风险都大于收益。`status/` 仍是两份，符合看板约定。

## 五、周收尾（2026-12-07 至 12-13）

### 本周完成

只列结论与入口，数字以各记录为准。

| 日期 | 完成 | 入口 |
|---|---|---|
| 12-07（周一） | 提示词工单补齐、工具补齐与覆盖安装；安全审计第一批六项高优先级缺陷修复；核心安全门禁、沙箱边界与离线门禁整改闭环 | [INDEX.md](../../INDEX.md) 最新里程碑、[HANDOFF](HANDOFF.md) 历史节点 |
| 12-10（周四） | 自定义模型 5 项修复、对话可视化预览与 macOS 全屏关闭黑屏修复，覆盖安装 `dec3f425…` | 同上 |
| 12-11（周五） | 路线 B1（0.14.32 前端基线换代）；路线 B2 Wave 1–3 合入并覆盖安装 `2b4e59e4…`；P0 OpenAI 兼容 Responses-first 修复并覆盖安装，即当前已装包；`dev` 推送、`main` 发布快照对齐 | 同上 |
| 12-12（周六） | 交付类技能并入（93→116）、5 个 MCP 接入、36 个模板落地；开始智能体运行时验收 | [验收续记](session_log_2026-12-12_交付类技能并入.md) |
| 12-13（周日） | 智能体运行时（运行日记、独立循环、宿主停止与验收，`d01a864`）；原生窗口停止漏记 cancel 修复；审核、复核与三轮整改（第一轮为 `a7b974b`） | [HANDOFF](HANDOFF.md)、[矩阵](../architecture/agent-runtime/矩阵.md)、本文 |

### 当前状态

| 项 | 状态 |
|---|---|
| 分支 | `feat/skills-delivery-bundle`，基线 `a7b974b`；第二、第三轮整改已提交（`bcd53b4` 代码与回归、`f353d08` 文档与交接） |
| 已装包 | `1.2.0`，`3957bec0…`，自 `dev` `24970ca`；93 技能、88 工具 |
| 候选包 | r4 `164bea59…` 与测试候选 `3b49374b…` 都不含 12-13 的复核整改；r5 已中止、不可用 |
| 正式 dist | 工作区 `product/app/dist` 已按第三轮源码重建，只生成、未打包 |
| 源码资源 | 116 技能、92 工具 |
| 发布 | `release_ready` 为 false；[矩阵](../architecture/agent-runtime/矩阵.md) 18 组里 0 组完整通过 |
| 工作区里不要提交的本地内容 | `reverse-engineering/`、`.zcode-site.json`、`website/tutorial/*`、`generated/`、`.pnpm-store/`（1.3 GB，12-13 17:23 生成，来源未查明，仓库脚本不引用） |

### 交接与需要用户决定的事

1. **提交（已完成）。** 代码与回归 `bcd53b4`，文档与交接 `f353d08`。按 [07 分支提交与交付流程](../development/07_分支提交与交付流程.md)：只暂存本轮相关文件、不带工具署名、未纳入上面那行列出的本地内容；`MANIFEST.md` 已重生成。未合并、未推送、未安装。
2. **`save_skill` 的归类（2026-12-13 用户确认）。** 归入“只记日记、不作废证据”，已写进 [ADR-007](../decisions/ADR-007_agent-run-evidence.md)、复核报告 §8 与整改报告 §7。撤回方式是删 `keepsEvidence` 里一行并同步用例。
3. **合并与推送。** 按看板约定由用户另行安排。
4. **打包与安装。** 12-13 用户要求暂停打包。现有候选都不含本轮修复；需要装包时先 `build`，确认后再 `install`。
5. **F-03、F-07、F-08 的去留。** 三轮都没动。
6. **既有未决。** 真窗口人工交互抽检、全仓公开函数文档覆盖率、桌面壳两项因进程权限失败的测试（见第三节门禁）。

### 下一位接手顺序

1. 读 [current.json](current.json)、[HANDOFF](HANDOFF.md)，确认分支是 `feat/skills-delivery-bundle`。
2. 读本文第三节与 [ADR-007](../decisions/ADR-007_agent-run-evidence.md)，了解“记日记”与“证据作废”现在是两个判定。
3. 改验收或日记逻辑前，先在正式包 dist 里核对真实的工具 type 与 op，不要用 `product/app/src/main.js` 的映射。

## 复现命令

```bash
cd product/app && node --test test/agent-runtime-evidence.test.mjs
cd product/app && npm test
cd product && python3 recon/agent_runtime/test_runtime.py                     # 不开浏览器 7/7
cd product && OPENLUMIND_CHAT_E2E=1 python3 recon/agent_runtime/test_runtime.py  # 隔离 Chrome 24/24
cd product/local_brain_gateway && .venv/bin/python -B test_brain.py
cd product/local_brain_gateway && .venv/bin/python -B test_lc1.py
cd product/local_brain_gateway && .venv/bin/python -B test_openai_responses.py
cd product/recon/agent_policy && ../../local_brain_gateway/.venv/bin/python -B test_policy.py
cd product/local_brain_gateway && .venv/bin/python -B ../../design/archive/evidence/fix_adversarial_2026-12-13.py
node design/archive/evidence/fix_adversarial_2026-12-13.mjs
bash product/scripts/prepare_dist.sh && bash product/scripts/prepare_dist.sh --check
bash product/recon/run_offline.sh
```

## 六、合入 dev 基线对齐记录（2026-12-14）

在隔离工作树 `kettu/skill-dev-7a0caad` 将功能分支 `feat/skills-delivery-bundle`（`dd74a0f18696c807a92a47576a20a0df04548310`）与 `dev`（`7a0caad1a15cc2b5944a3b7bdd89344faa2c9da9`）完成语义合并，并清除历史遗留目录 `mdo/` 与 `code-map` 3 份旧脚本。本轮未重新打包或覆盖安装本机应用；当前已装应用继续对应 [current.json](current.json) 所载 `7a31f4ec34d43618a06ec0868737e8011453b85ba62eed76ec20f3e0d575fcf8`（`7a31f4ec…`，`main` `8006ca4`）。
