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
| F-05 | `product/release/frontend/agent/evidence.js` | 命令集合补 `docker_compose_up`、`browser`；写入集合补 `notebook`、`createproject`、`genimage`、`download`、`game_scaffold`、`web_scaffold`；`git` / `worktree` 按 `op` / `action` 区分读写 | 这些工具执行前后不留日记，中断后不进待核对状态；一刀切又会把 `git status` 误记成变更 |
| F-06 | `product/release/frontend/agent/evidence.js` | 必检项按分句处理否定；命令前的“运行/测试”或命令后的“通过/确认/确保”都算要求；“带 cd 前缀”的命令剥掉前缀后参与匹配与组合命令判断 | 旧实现整段出现“别运行 X”会清空整张必检表；带 `cd` 的命令永远识别不到；`cd x && npm test` 因含 `&&` 被判不可用 |

未修（保留或需另议）：

- **F-06 的“换目录执行”一项不采纳**：产品有意要求“回退后必须在原目录重跑原检查”，把 cwd 抹平会让别的目录里同名命令冒充原检查（`test/agent-runtime-evidence.test.mjs` 正钉这条）。因此证据键仍保留 cwd 区分，只对显式 `cd <目录> &&` 的命令归一化。
- F-03（上游采集/同步工具与逐字并入的技能去留）、F-07（独立循环入口）、F-08（与 main 的合并面）本轮未动。

## 2. 对抗性测试

两个只读脚本，隔离 `HOME`、用产品自己的模块与夹具，不改工作区：

- `design/archive/evidence/fix_adversarial_2026-12-13.py`（网关侧，F-01 / F-04）
- `design/archive/evidence/fix_adversarial_2026-12-13.mjs`（前端侧，F-05 / F-06）

### 2.1 网关侧（Python）：**25 项断言，0 失败**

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

### 2.2 前端侧（Node）：**24 项断言，0 失败**

F-05（`evidence.js` 纯函数）：

- `git commit` / `git push` 记为写入；`git status` 不记为写入、计为只读命令；`worktree add` 记为写入、`worktree list` 不记；`notebook` / `createproject` / `genimage` / `download` / `scaffold` 记为写入；`docker_compose_up` / `browser`（preview）记为命令；`terminal` 归一化的 `cmd` 仍记命令。全部 PASS。

F-06：

- “别运行 dev server，只要跑 `npm test`” 只登记 `npm test`；“只解释 `npm test` 命令，请勿执行” 不登记；“在 `cd product/app && npm test` 通过前不要停” 登记；“跑一下 `cargo test --locked --lib`” 登记。
- 证据键：原目录执行能对上必检项；带 `cd` 的命令能对上；`cd x && cargo test` 剥前缀后不再因 `&&` 判不可用；别的目录（`other` / `elsewhere`）仍区分；真正的组合命令（`cargo test && rm -rf x`）仍判 `CHECK_UNAVAILABLE`。全部 PASS。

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

四处修复都经过对抗性用例与真实门禁验证：F-01 的装配错位消失且不丢 reasoning/工具输出；F-04 的三种协议截断行为对齐；F-05 的日记覆盖补齐且 git 读写区分；F-06 的否定词、带 cd、证据键盲区修好，且没有破坏“原目录重跑”的安全设计。前端全量、网关单测、离线全套、dist 校验全部通过，可以合回 `feat/skills-delivery-bundle`。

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
