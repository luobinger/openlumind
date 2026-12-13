# 对《feat/skills-delivery-bundle 审核报告（2026-12-13）》的审核意见

> 本文是对原报告的二次审核，不是原报告的修订版。原报告已经被当作合并前的决策依据，所以这里只回答一个问题：它里面哪些结论可以直接信、哪些要打折扣、哪些判错了。读者应先读原报告，再看本文的“结论”和“需要订正的三处”，不必从头读一遍。

- 被审对象：`design/archive/evidence/skills_delivery_bundle_audit_2026-12-13.md`（下称“原报告”）
- 审核分支：`audit/report-review-2026-12-13`（从 `feat/skills-delivery-bundle` 的 `1ad9db0` 拉出，代码与之一致）
- 审核日期：2026-12-13
- 约定：全程只读，没有改动任何受跟踪文件，没有安装、提交、推送、合并。实验脚本沿用 `/tmp/ol-audit-20261213/`，隔离 `HOME`，不改工作区。
- 审核方法：对原报告的每一条“文件:行号”断言回盘核对；对四条可执行结论（F-01、F-04、F-05、F-13）用原报告自己的脚本复跑；对“门禁全绿”这一核心声明抽查三个门禁；退一步重算 F-08 的合并冲突面。

## 结论

原报告的主体结论站得住，可以直接拿来做合并前的决策依据。三处需要订正，其中一处是判错的结论：

1. **F-05 里 `terminal` 这一项判错了。** 原报告说 `terminal(action=start)` 不在日记名单里、经它起的测试不算证据。实际别名表把 `terminal` 归一成 `run_cmd`，再归一成 `cmd`，`cmd` 就在命令名单里。所以经 `terminal` 起的测试**会**被记录。其余工具（`git`、`worktree`、`notebook_edit`、`scaffold`、`create_project`、`generate`、`download_file`、`preview`、`docker_compose_up`）不在名单这一点成立。
2. **F-08 的冲突数偏小。** 原报告写 16 个冲突文件，实际是 **18 个**，漏了 `design/status/复刻进度总览.md` 和 `design/status/构建与运行状态.md`。
3. **§2.1 的“Rust 848 通过 0 失败”依赖运行环境。** 在能正常执行 `ps`、操作进程组的终端里是 848/0；在受限沙箱里是 **846 通过 2 失败**，两个失败点分别是 `ps 启动失败: Operation not permitted` 和进程组 `PermissionDenied`。原报告没有交代这个前提，“门禁全绿”应改为“在具备进程查看权限的终端里全绿”。

另有一处措辞要收：原报告 §3.4 写“两个失败在本机没有复现”。这两个失败在受限环境里能稳定复现，原因就是权限，不是随机的。正确的说法是它们依赖环境权限，而不是“没复现”。

## 已复现、与原报告一致的结论

| 条目 | 原报告断言 | 本次实测 | 结论 |
|---|---|---|---|
| F-01 | 知识检索命中时 `/v1/responses` 多轮装配错位，`brain.py:895-918`，由 `d01a864` 引入 | `exp_prepare_responses.py` 复跑：知识关闭正确；知识开启出现空 `user`、`function_call_output` 被 4208 字知识块替换，`VERDICT: MISALIGNED` | 成立 |
| F-02 | `ego-browser/scripts/install.sh` 无校验下载 DMG、去隔离、覆盖安装、自动启动 | 12 个行号全部命中（`:7-8` URL，`:72/:187/:227` xattr，`:161` curl，`:191-194` 删除并移入，`:207` installer，`:231` open）；`-rwxr-xr-x` 可执行位在 | 成立 |
| F-03 | 92 项工具表含 `probe_env`、`openapi_parser`、`docker_compose_up`；采集/同步工具与踩点记录入库 | `tools_01431.json` 解析为 92 项，三个工具在列（`function.name`）；`office_templates_sync.py`、`mrday_knowledge_harvest.py`、`reference/office-templates/README.md` 均在 | 成立（“逐字节与上游相同”未复算，见“未覆盖”） |
| F-04 | 流完整性校验在 responses 上把截断当错误，chat/anthropic 放行 | `exp_stream_guard.py` 复跑 11 组全过：responses `incomplete(max_output_tokens/content_filter)` → 502 `[OL_STREAM_INCOMPLETE]`；chat `finish=length` → 200；anthropic `max_tokens` → 200；chat 缺/重复 `[DONE]` → 502 | 成立 |
| F-06 | 否定词清空必检表、反引号命令须以测试器开头、证据键含 cwd | `evidence.js:21` 对整段 request 做否定匹配即清空；`:26-27` 要求 `subject(text)` 成立；`:68` 键为 `[cwd||root, command]` | 成立 |
| F-09 | 启动执行 `.zshrc`，`shell_snapshot.rs` 与 `main` 相同 | `git diff main -- shell_snapshot.rs` 无输出；`lib.rs:398` 启动时 `shell_snapshot::refresh()` | 成立 |
| F-11 | 本分支 `ol8_agent_progress` 恒返回 `accepted:false`，`progressed` 写死 0；`main` 按证据计数 | 本分支 `:45-49` 恒 `CHECK_UNAVAILABLE`、`:106` `progressed=json!(0)`；`main` 版本有 `has_evidence` 分支并累加 `no_progress_streak` | 成立 |
| F-12 | 上游错误信息被 `[\w .,!?，。！？]{1,96}` 放行正则抹平 | `gateway.py:948-950` 确为该 `fullmatch`，否则替换为“上游模型请求失败” | 成立 |
| F-13 | 整流缓冲使首字延后，实测约 1.56 秒 | `stream_timing.py` 复跑：三条路由 `strict-buffered`，`firstVisibleContent` 中位数 1550–1560 ms，上游首片 44–55 ms | 成立 |
| F-15 | `slides` 依赖的 `fill.py` 未入库 | `git cat-file -e HEAD:.../slides/scripts/fill.py` 失败（NOT IN REPO）；`SKILL.md:328-331` 依赖它 | 成立 |
| F-16 | code-map 承诺不写用户仓库，脚本却写 `.git/code-map/activity.jsonl` 与 `.claude/settings.json` | `code-map.mjs:808-818` 写 `.git/code-map/activity.jsonl`；`code-map-hook.mjs:2,22` 接线 `.claude/settings.json`；`SKILL.md` 写“不向用户仓库、`.git` 或 `AGENTS.md` 写入” | 成立 |
| F-17 | 三个技能描述超 400 字被截断 | `build-app` 424、`design-canvas` 425、`ego-browser` 610；阈值 `local_skills.py:88` `[:400]`、`brain.py:223` | 成立 |

门禁抽查（与原报告数字对照）：

| 门禁 | 原报告 | 本次实测 | 结论 |
|---|---|---|---|
| `npm test` | 4074 用例 / 4073 通过 / 0 失败 / 1 跳过 | 完全一致 | 一致 |
| `run_offline.sh` | 120 文件 / 832 Python + 19 Node = 851/851 / ALL GREEN | 完全一致 | 一致 |
| `cargo test --locked --lib` | 848 通过 / 0 失败 / 21 忽略 | 846 通过 / 2 失败 / 21 忽略（受限沙箱） | **环境相关，见订正 3** |

文档漂移表（§3.4）抽查全部命中：`design/status/` 下 3 份 `session_log_*.md`；`design/status/README.md:12` 仍写“最近两份”；ADR 实际 7 份；`design/README.md:10` 写到 `ADR-004`；`INDEX.md:12` 已到 `ADR-007`。

## 需要订正的三处

### 订正 1（实质错误）：F-05 的 `terminal` 一项判错

原报告把 `terminal(action=start)` 列为“不在日记/证据名单”，并据此给出“经 `terminal` 起的测试不算证据、运行多半以不完整收场”。复核结果为：

- `product/app/src/agent/tool-aliases.js:19`：`terminal: "run_cmd"`。
- `product/app/src/main.js` 的 `_mapToolCall`：`case "run_cmd" -> { type: "cmd" }`。
- `product/release/frontend/agent/evidence.js:3`：`commands = new Set(['cmd','bash','pwsh','run_cmd','termtask'])`，含 `cmd`。

即 `terminal` 会被归一化成 `cmd`，落在命令名单内；`subject('npm test')` 返回 `test`，会被当作证据。原报告 F-05 的探针 `tracking_probe2.mjs` 给 `terminal` 直接构造了 `type:'terminal'`（未归一化），所以 B/C 场景“无记录、收尾不完整”是探针输入不真实造成的，不是产品行为。

结论：F-05 的其余工具仍成立，`terminal` 一项应删去或改为“会被 `cmd` 覆盖”。F-05 的严重度建议从“中”下调，或收窄表述为“部分变更/命令类工具不被记录”。

### 订正 2：F-08 的冲突文件数

用 `git merge-tree --write-tree HEAD main`（merge-base `2564b73`）重算：两边都改过 61 个文件，实际冲突 **18 个**。原报告列了 16 个，漏掉：

- `design/status/复刻进度总览.md`
- `design/status/构建与运行状态.md`

这两份也是 `design/status/` 下的状态文档，与本分支和 `main` 的“已装包/进度”口径直接相关，合并时必须一并处理。原报告的冲突块数（11/10/9/7/6/4/3/2/1）我未逐个重算，仅核对了文件集合。

### 订正 3：§2.1 的 Rust 数字与运行环境

原报告 §2.1 记 `cargo test --locked --lib` 为 848 通过 0 失败。本次在受限沙箱里为 **846 通过 2 失败**：

- `machine::tests::read_actions_return_ok_and_text`：`machine.rs:237`，`ps 启动失败: Operation not permitted (os error 1)`。
- `shell_env::wave2_shell_tests::zshrc_timeout_reaps_its_background_process_group`：`shell_env.rs:114`，`PermissionDenied`。

两项都是“执行外部进程/操作进程组”被沙箱拒绝，不是代码逻辑失败。原报告应在 §2.1 注明该数字需要“能正常执行 `ps` 与进程组操作的终端”，并把 §3.4 的“两个失败在本机没有复现”改成“依赖运行环境权限，受限环境可稳定复现”。这不改变“代码本身没有回归”的判断，但影响别人复现时的预期。

## 未覆盖 / 保留原报告说法

以下条目本次没有独立复算，维持原报告结论，读者按“未复核”对待：

- **F-03 的“三个工具定义与上游逐字节相同”**：本机未找到对应的上游抓取原文，无法逐字节比对；只能确认三个工具在 92 项表内。
- **F-07 的独立循环入口**：只核对了“正式包无 `roundDriver` 注入”这一方向，没有跑隔离页面之外的入口验证。
- **F-08 的冲突块数**：只重算了冲突文件集合，没有逐文件重算块数。
- **F-10、F-14、F-18、F-19、F-20**：未逐项复核。
- **F-19 的“11 笔提交带 `Co-authored-by`”**：未逐笔统计。
- **原报告 §4 的 `main` 对照实验**：本次没有重跑 `exp_main_compare.py`，沿用原报告结论。

## 总体评价

- 方法可靠：先跑门禁、再静态审读、每条可疑点做对照实验，且明确列出“未验证”与“置信度”，符合本仓库“没做的事不许报成做了”的要求。
- 20 条发现中，13 条在本次抽查里原样复现，文档漂移表全部命中；三处需订正的，一处（F-05 `terminal`）是实质误判，两处是数字/前置条件问题。
- 订正后，原报告“合并前必须修 F-01”的排序不变，F-01 仍是唯一的硬性代码问题。

## 附：本次审核用到的命令（只读）

```bash
# 复跑 F-01 装配
cd product/local_brain_gateway && HOME=$(mktemp -d) AUTO_KNOWLEDGE=1 .venv/bin/python -B /tmp/ol-audit-20261213/exp_prepare_responses.py
# 复跑 F-04 流结束方式
cd product/local_brain_gateway && HOME=$(mktemp -d) .venv/bin/python -B /tmp/ol-audit-20261213/exp_stream_guard.py
# 复跑 F-13 首字计时
cd product/local_brain_gateway && HOME=$(mktemp -d) .venv/bin/python -B ../recon/agent_policy/stream_timing.py
# 复跑 F-05 探针（注意：探针给 terminal 的 type 未归一化，结论需按订正 1 解读）
node /tmp/ol-audit-20261213/exp/tracking_probe2.mjs
# 门禁
cd product/app && npm test
cd product/app/src-tauri && cargo test --locked --lib
bash product/recon/run_offline.sh
# 合并面
git merge-tree --write-tree HEAD main
```
