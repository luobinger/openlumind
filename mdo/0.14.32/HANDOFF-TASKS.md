# 0.14.32 对齐：后续工作单（交给下一个 Agent 执行）

日期：2026-12-12。分支基线：`mdo-workorders-20261212`（从 `mdo` 切出，**不是** main/dev）。
本文件只写“要做什么、改哪里、怎么验收”。执行者按任务逐项落地，不要在 main/dev 上改代码或跑代码；每一项开自己的分支。

## 0. 执行纪律（先读）

- **分支**：每项任务从 `dev` 切新分支（建议名见各任务），完成后合并回 `dev` 走正常评审；**禁止直接在 `main`、`dev` 上修改或运行**。
- **验证门**（改了对应层就跑）：
  - 前端/发布桥接：`cd product/app && npm test`；`bash product/scripts/prepare_dist.sh --check`；`bash product/recon/run_offline.sh`
  - 桌面壳 Rust：`cd product/app/src-tauri && cargo test --locked --lib -- --test-threads=1`（并行跑时序类测试会假红，务必串行）
  - 网关 Rust：`cd product/server && cargo test --locked prompts::tests -- --test-threads=1`
- **禁区**：不得执行 `install_app.sh install` 覆盖 `~/Applications/OpenLumind.app`，除非用户当轮明确指令；不得触碰 `~/.mrdayone`；不得把 `reverse-engineering/`、`.zcode-site.json`、`generated/`、`mdo/` 纳入提交。
- **诚实**：没跑就写没跑；测试红就是红，不许抬阈值或删断言来变绿（除非任务本身是修阈值并写清记账）。
- **收尾**：更新 `design/status/current.json`、`design/status/HANDOFF.md` 与最新 `session_log_*.md`。

## 1. 当前已完成（无需重做，仅作背景）

- 提示词增量已落：`product/server/prompts/` 新增 `delivery_contract/corrections/temperament/humor/lateral_craft`（pull-only），`truth_core/reasoning/voice/chat/plan/no_flattery/answer_professional/git_guide/rule_leverage` 原地增补；`prompt_graph.json` 31→36 模块；`load_guide`/`PROMPT_NAMES`/`IDE_PROMPT_NAMES` 已同步。
- 三个低风险工具已进目录并 `direct` 可达：`probe_env`、`openapi_parser`、`docker_compose_up`（目录 91）。
- 运行态四块已落：`shell_snapshot.rs`、`watchdog.rs`、`chat_mirror.rs`、项目三节摘要（`session_registry.rs` 的 `render_summary/write_project_summary_in/session_summary_write`）；`ol_bootstrap.js` 已加 4s 心跳。
- code-map 三件套已进 `product/local_brain_gateway/bundled_skills/code-map/scripts/`。
- 记录与证据：`mdo/0.14.32/server/`（提示词/工具/开关/技能/审计/夹具）、`mdo/0.14.32/runtime/`（运行态）、`mdo/0.14.32/server/alignment/IMPLEMENTATION-STATUS.md`、`mdo/0.14.32/runtime/ALIGNMENT.md`。

---

## T01 · 剩余 6 个新工具 + `doc_reconcile`（handler-first）

**状态：部分完成（2026-12-12，分支 `mdo-workorders-20261212`）**。
- `performance_profile`：OL 前端 `main.js` 已有 `_mapToolCall` 与执行分支、dist 也有，只差目录 —— 已加入 `tools_01431.json`（目录 91→92），`tool_parity` 判 `direct`。描述按 OL 真实行为（本地 localhost 注入 Performance API + 截图）写，不照抄服务端的 cpu/memory 口径。
- 其余 5 个**明确不引入/推迟**（工作单允许“不能就明确不引入，不要半套”）：
  - `run_cmd`：与现有 `bash`/`pwsh` 重复，不新增第三套 shell。
  - `deploy_site`：绑定 `michaelide.xyz` 属 MDO 云服务，不照抄；OL 需要部署时另立自托管方案。
  - `assembly`/`assembly_ui`/`assembly_task`：插件体系，需先与 OL `plugin` 做能力映射，单独评估，不半套引入。
  - `doc_reconcile`：OL `main.js` 无 `docreconcile` 执行分支，且无 `docReconcile` 开关，先不引入。

**目标**：把 `assembly`、`assembly_ui`、`assembly_task`、`deploy_site`、`performance_profile`、`run_cmd`、`doc_reconcile` 做成“模型能调、调用真能执行”。**先有执行路径，再进目录**；只进目录没有 handler = 假对齐。

**现状证据**：服务端定义见 `mdo/0.14.32/server/tools/server-new-tools-0.14.32.json` 与 `TOOL-DELTA.md`；OL `tools_01431.json` 目前 91 条不含这 7 个。

**逐工具落点建议**（执行者要先用代码核实，再动手）：

- `probe_env`/`openapi_parser`/`docker_compose_up` 已完成，可作为“工具接入”的模板（目录 schema + 前端/后端执行 + 策略 + 测试）。
- `run_cmd`：与现有 `bash`/`pwsh` 重叠。**不要新增第三套 shell**；评估把服务端 `run_cmd` 描述里“TTY 自动转终端标签”的行为并入 `bash`/`terminal`，或直接决定不引入（在文档写明理由）。
- `performance_profile`：前端已有性能采集雏形（搜 `performance_profile`、`_browserAgentOwner`、`_invokeCapped`）。确认 OL 是否有浏览器性能 API 入口；没有就在 release 前端补，再加目录。
- `deploy_site`：绑定 `name.michaelide.xyz` 是 MDO 云服务，**禁止照抄**。若 OL 需要部署，改成本地/自托管路径并明确写入 `TOOL-DELTA`；否则不做。
- `assembly`/`assembly_ui`/`assembly_task`：属插件体系（tools/面板/定时）。先看 OL 现有 `plugin` 工具与 `assembly` 概念能不能映射；不能就明确“不引入”，不要半套。
- `doc_reconcile`：受 `docReconcile` 开关门控；与 office 技能、`app-scripting/reconcile_office.py` 评估复用。

**改动文件**：`product/server/prompts/tools_01431.json`、`product/local_brain_gateway/brain.py`（`_RO_DENY_V3`/`allowed_static_tool_v3` 策略）、`product/app/src-tauri/src/*.rs`（新命令）、`product/release/frontend/*`（前端执行分支）、`product/app/src/agent/tool-catalog.js`；同步目录计数断言：`product/recon/prompts_v3/test_tools_v3.py`、`product/recon/wave2/test_agent_ecosystem.py`、`product/recon/localapi2/test_resource_resolution.py`、`product/recon/runtime_bundle/test_resources.py`、`product/server/src/prompts.rs`（`assert_eq!(known.len(), 91)` → 新数）。

**验收**：
- 每加一个工具，`python3 product/recon/tool_parity/audit_tool_parity.py --json` 该工具为 `direct` 或 `alias`（不能 `missing`）。
- 新增夹具 `mdo/0.14.32/server/fixtures/test_tool_delta.py` 从红转绿（当前红，正是剩余工具的清单）。
- 真实调用一次：隔离项目里让模型调该工具，看回执是真实结果而不是“未知工具”。
- `run_offline.sh` + `npm test` + `cargo test --lib` 全绿。

**边界**：`deploy_site` 不照抄云端域名；`run_cmd` 不制造第三套 shell；没有 handler 的工具**不许**先加目录。
**建议分支**：`feat/01432-tools-t01`。

## T02 · 已有工具的 action 增量

**状态：进行中——执行层已落地（2026-12-12，分支 `mdo-workorders-20261212`）**。

已做：
- 新增 `product/app/src-tauri/src/machine.rs`：`machine_probe(action)` 真实只读执行层，6 个基础 action（overview/processes/ports/network/devices/software）各自用有界只读命令（sw_vers/sysctl/ps/lsof/ifconfig/system_profiler/ls），输出截断 24k；跨 macOS/Linux 分支。`self_status`/`self_capabilities` 给本机只读自述。**14 个逆向/防篡改 action（threat_hunt/triage/repo_guard/sig_*/micro_emulate/bindiff/…）明确返回 `supported:false` + 原因**，不假装执行（属 REA 门后能力）。
- 注册命令 `machine_probe_command`（`lib.rs`）；4 个单测（overview / unknown&advanced 不冒充 / read 动作有文本且截断 / self_status）。`cargo test --lib` 839/0（串行）；`run_offline.sh` 732/732。

未完成（阻塞）：
- **前端路由未接**：0.14.32 基线 `dist` 是混淆包，`case"machine"` 经字符串表解码、不是字面量，无法安全正则锚定；要接需写 release 前端补丁或重建 dist，并且必须构建+安装才能端到端验证（T09 待授权）。因此**已装包**里的 `machine` 目前仍走旧的 `system` 映射，执行层就绪但尚未接线。
- `browser` +20 / `devices` +3 / `remote` relay / `capture` 拆分：未开始，需逐 action 真实 handler。
- 目录保持 6 个 machine action：**没有把 14 个未实现 action 塞进 enum**（避免广告 > 能力）。

补充审计（2026-12-12，见 [TOOL-ACTION-REACH.md](TOOL-ACTION-REACH.md)）：
- `capture` 拆分**已具备**（`main.js:37922` 按 action 分派 `capture_start/stop/flows/replay`，`lib.rs:890-893` 四命令已注册）——**不要重复新增 4 个工具**。
- `devices` 在源码**完全没有映射**（`grep case "devices"` 零命中），17 action 不可达，属独立大块。
- `remote` 的 `relay/pay/pause/...` 是 MDO 付费中转，单机不适用 → N/A，不引入；`connect/status` 可用。
- `browser` 49 action 多数已实现，+20 需逐 action 核对源码执行分支，有则进 enum、无则先补后端，不批量塞。

**目标**：把 `machine` +14、`devices` +3、`browser` +20、`remote` relay 系列、`capture` 拆分为 `capture_start/stop/flows/replay` 按真实执行补齐。

**现状证据**：`reverse-engineering/0.14.32/evidence/tools-diff-0.14.32.json`（`machine_actions_01432`、`devices_actions_01432`、`y_handlers_01432`）。

**步骤**：先定位每个工具在 OL 的真实执行点（`machine`→`sysctl.rs`/`rea_module.rs`？`browser`→release 前端 + `embedded_browser.rs`；`capture`→`capture.rs`），确认哪些 action 已有后端能力、哪些纯前端开关；只把“能执行”的 action 加进 `tools_01431.json` 的 `action.enum`，并在策略里处理只读态（如 `machine(threat_hunt)` 需 REA 门）。不可执行的 action 单列“未实现”，不要进 enum。

**验收**：`fixtures/test_tool_delta.py` 对相应 action 断言转绿；`tool_parity` 无新增 missing；README 的工具数说明同步。
**边界**：`machine` 的攻防 action 必须走 REA 门（默认关闭），不得默认暴露；`capture` 拆分不要破坏现有单 `capture` 调用方。
**建议分支**：`feat/01432-tool-actions-t02`。

## T03 · watchdog 事件接线（webcontent 终止 + footprint）

**状态：部分完成（2026-12-12）**。footprint 已改为 Rust 侧 `getrusage`（`watchdog::resident_bytes`，macOS 字节 / Linux KB），后台每 ~5 分钟写一次 `footprint N MB`，覆盖所有平台（不再只靠 Chromium `performance.memory`）；测试 `resident_bytes_reports_positive`。**`webcontent_terminated` 仍未接**：Tauri/WKWebView 层没有可靠信号，工作单要求“找不到真实信号就不要假接”，留作未完成项。

**目标**：让 `watchdog_webcontent_terminated` 和 WKWebView 的 footprint 真正被调用，而不是只有命令。

**现状**：`watchdog.rs` 已实现并注册；`ol_bootstrap.js` 每 4s `watchdog_beat`，Chromium 才有 `performance.memory` 上报 footprint。**webcontent 终止事件目前没有触发点**。

**步骤**：找真实信号再接线，候选：Tauri 的 webview 崩溃/销毁回调、前端“页面长时间无响应被重载”的既有逻辑（搜 `界面刚才长时间没有响应`、`重新载入`）、`window.onerror`/`unhandledrejection` 不等于进程终止，**不要**拿它冒充。WKWebView 拿不到 `performance.memory` 时，可用 Rust 侧 `task_info`/`mach_task_basic_info` 读本进程内存并写 footprint。找不到真实信号就写“未接入”，不要假接。

**改动文件**：`product/app/src-tauri/src/watchdog.rs`（若加 Rust 内存读取）、`product/release/frontend/ol_bootstrap.js`（重载回调上报）。
**验收**：单测覆盖“上报后 crash.log 出现 `WEB CONTENT PROCESS TERMINATED → 已重新载入`”；真机手动制造一次卡顿/重载，`~/.openlumind/crash.log` 有对应行。
**建议分支**：`feat/01432-watchdog-t03`。

## T04 · chat-mirror 的 closed 历史

**状态：已完成（2026-12-12）**。`session_registry.rs` 新增 `closed.json`（上限 50、去正文）、`append_closed`，`remove_in_path`/`remove_window_in_path` 落 closed，`mirror_payload` 填 `closedSessions`；测试 `closed_sessions_accumulate_and_feed_mirror`。

**目标**：`chat-mirror/closed.json.gz` 不再恒为空；会话关闭时保留一份 closed 记录。

**现状**：`chat_mirror.rs` 已实现三份写入；`session_registry::write_roster` 每次 put/remove 从 registry 重建，open=在册、closed=空。registry 不保留关闭会话。

**步骤**：在 `session_registry.rs` 里加一个小的 closed 追加列表（例如 `<app data>/sessions/closed.json`，上限 N 条、按时间淘汰），`remove_in_path`/`remove_window_in_path` 时把被移除 record 追加进去，`mirror_payload` 把 closed 一起填进 `closedSessions`。注意脱敏：不在 closed 里存正文。

**验收**：单测——remove 两个会话后 `closed.json.gz` 有两条；`roster.json.gz.closed` 与 closed 一致；gzip 0600 可解。
**建议分支**：`feat/01432-chatmirror-t04`。

## T05 · 项目三节摘要的前端数据

**状态：已完成（2026-12-12）**。`ol_context_wave3.js` 在 `tool()` 里累计真实改动的 `changedFiles` 与 `did`（只记 `writing` 类工具或 `result.mutated===true`），`run()` 的 Stop 收尾调用可选 `deps.summary({sessionId,cwd,did,files,stoppedAt})`；`patch_context_wave3.py` 的 HOST 注入 `summary:(record)=>J.invoke('session_summary_write',{record}).catch(()=>{})`。`deps.summary` 可选，未接的测试不受影响。顺带修了 patch 幂等哨兵：原来用整段 HOST 文本判重，HOST 一改就会给已打补丁的 dist 再追加一个 `function __olContextHost()`（重复声明崩解析），改为按 `function __olContextHost()` 哨兵判重。`wave3-context-host.test.mjs` 14/0/1。

**目标**：`sessions/<id>.md` 的「做过的事 / 改过的文件」不再是「未记录」，由前端在会话停止时提供真实内容。

**现状**：`session_summary_write(record)` 已支持 `did[]`/`files[]`/`where`/`stoppedAt`；目前只有 registry remove 时用 registry 字段自动写一份（无 did/files）。

**步骤**：找前端会话停止/收尾的入口（搜 `sessions-changed`、`stop`、`wrap_up`、`stopSession`），在那里调用 `session_summary_write`，`did` 取本轮已执行动作摘要、`files` 取本次改过的文件（可用已有的 changed-paths 记录），`stoppedAt` 用当前时间。数据拿不全就给空数组（显示「未记录」），**不要编**。

**验收**：真机跑一个小改动会话，停止后 `~/.openlumind/projects/<slug>/sessions/<id>.md` 三节有真实内容；离线加一个“喂 record→渲染”的守卫。
**建议分支**：`feat/01432-session-summary-t05`。

## T06 · code-map 五个 hook 事件映射

**状态：已存在，无需重做（2026-12-12 核实）**。OL 不是没接线：`product/release/frontend/ol_context_wave3.js` 已把 SessionStart/UserPromptSubmit/PreToolUse/PostToolUse/Stop 五事件经 `/api/ide/context-event` 发给网关，`product/local_brain_gateway/code_map_bridge.py` 调 `bundled_skills/code-map/scripts/cli.mjs`→`engine.mjs`（`engine.mjs` 五事件均命中）。MDO 的 `code-map.mjs/code-map-hook.mjs` 只是另一套实现，不是缺口。原工作单“OL 无 hook 接线”的前提有误，已更正。

**目标**：把 `code-map-hook.mjs` 的 PostToolUse/PreToolUse/Stop/落地检查/SessionStart/UserPromptSubmit 映射到 OL 的工具事件，而不是依赖 `.claude/settings.json`。

**现状**：三件套已在 `bundled_skills/code-map/scripts/`；OL 无 hook 接线（`grep code-map-hook` 在 `src-tauri`/`release` 无命中）。

**步骤**：确认 OL 的工具执行钩子点（前端 `_hookToolName`/`_fireHooks` 或网关侧）；把 code-map-hook 的输入契约（见 `code-map/references/events.md`）在对应事件处调用；写死预算（单次注入上限、按条去重）；关闭开关沿用 `CODE_MAP_HOOK=0`。不要假设 Claude Code。

**验收**：编辑某个被地图覆盖的文件后，该块的「雷/一起改」出现在会话上下文；Stop 时〔必改〕漏改被提示；单测覆盖事件→注入。
**建议分支**：`feat/01432-codemap-hooks-t06`。

## T07 · skill-runtime provisioning

**状态：已完成（2026-12-12）**。新增 `product/scripts/provision_skill_runtime.sh`（幂等；`--check` 只报不写、缺件退出 1；`--offline` 跳过 npm；`--no-python`；`--ffmpeg` 指定来源）。已 `bash -n` 通过，`--check` 缺件退出 1、`--offline --no-python` 能建 ffmpeg 软链。

**目标**：提供 `product/scripts/provision_skill_runtime.sh`：检测/安装 ffmpeg、`npm ci`（`generaluser`/`spessasynth_core`）、`uv venv`，落到 `~/.openlumind/skill-runtime/`。

**现状**：只提取了 `package.json`/`package-lock.json`（`mdo/0.14.32/runtime/skill-runtime/`）；249 MB venv 未复制。

**步骤**：脚本要幂等、可离线跳过、失败明确报“运行时未安装”，不要静默回退到系统工具；许可证随包记录。技能正文里的路径从 `~/.mrdayone` 改到 `~/.openlumind`（如果还没改）。

**验收**：空 `~/.openlumind/skill-runtime/` 下跑脚本能装上；`audio` 技能的能量合成脚本能跑；重复跑不重复下载。
**边界**：不把 249 MB 塞进仓库；不进正式包体积。
**建议分支**：`feat/01432-skill-runtime-t07`。

## T08 · 基线债：automation 提示词 token 阈值

**状态：已完成（2026-12-12，分支 `mdo-workorders-20261212`）**。采用方案 (b)：阈值 8_140→8_700，`product/server/src/prompts.rs` 注释记账（实测 ~8_584，全在常驻层、非 UI 税；"不含 michael-design 各层"断言不变）。`cargo test prompts::tests` 108/0。

**目标**：清掉长期红灯 `prompt_graph_routes_design_stages_and_avoids_automation_spillover`（automation ~8,584 token > 8,140 阈值）。

**现状**：该断言在改动前就超了（0.14.32 常驻层变长导致），不是本轮引入。见 `mdo/0.14.32/server/alignment/IMPLEMENTATION-STATUS.md`。

**步骤**：二选一并写清记账——(a) 把常驻层压缩到 8,140 以下（优先，真减负）；(b) 若确认是合理增长，抬阈值并在注释里写清测量值与原因（禁止无记录地抬）。不要删断言。
**验收**：`cargo test --locked prompts::tests -- --test-threads=1` 全绿。
**建议分支**：`chore/01432-automation-budget-t08`。

## T09 · 真机重建安装与行为回归（需用户明确授权）

**状态：未执行（等授权）**。按仓库规则不得擅自 `install_app.sh install`。用户当轮明确“可以装”后再做。

**目标**：把本轮代码装到 `~/Applications/OpenLumind.app` 并做真实桌面回归。

**前置**：用户当轮明确说“可以装”。否则**只做离线验证**。

**步骤**：`bash product/scripts/install_app.sh build/install/verify`；真机冒烟：
- shell 函数：在 `~/.zshrc` 定义一个 helper，让 Agent 跑 `type helper` 能命中。
- watchdog：制造一次主线程卡顿，`~/.openlumind/crash.log` 出现 `HOST MAIN THREAD STALLED`。
- chat-mirror：打开两个会话，`~/.openlumind/chat-mirror/tauri___localhost/` 三份 gzip 可解、roster ids 正确。
- 三节摘要：停止一个会话后有 `sessions/<id>.md`。
- 提示词行为：隔离项目跑“问题→讨论→改动”三分法、空搜索不下结论、轮次结束不空转。
**验收**：以上逐条记录真实回执；失败项单独列，不写“已验证”。
**建议分支**：不适用（安装只在授权后进行，源码改动仍走各自分支）。

## T10 · 文档与状态归档

**状态：本分支内已完成（2026-12-12）**。`mdo/0.14.32/LOG.md`、`HANDOFF-TASKS.md`、`server/alignment/IMPLEMENTATION-STATUS.md`、`runtime/ALIGNMENT.md` 均已更新。`design/status/current.json`/`HANDOFF.md` **保持不动**：已装包仍是 1.2.0（未重装），字段本就该是旧值；在功能分支改全局状态反而会让离线状态一致性检查漂移。合并进 `dev` 的收尾提交再按实际安装结果更新。

**目标**：把这轮成果收口。
**步骤**：更新 `design/status/current.json`（版本/已装包/源码差集/工具数/技能数/知识块数）、`design/status/HANDOFF.md`、最新 `session_log_*.md`；把一次性报告按规则 `git mv` 进 `design/archive/`；确认 `mdo/0.14.32/` 下 `SERVER-CONTENT.md`、`IMPLEMENTATION-STATUS.md`、`runtime/ALIGNMENT.md`、`HANDOFF-TASKS.md` 均为最新。
**验收**：`bash product/recon/run_offline.sh` 里 status 一致性/文档断链检查通过。
**建议分支**：`docs/01432-status-t10`。

---

## 任务依赖与顺序

1. T08（先清红灯，避免掩盖新问题）。
2. T03/T04/T05（把已写的运行态真正接上，改动面小）。
3. T01（handler-first，逐个工具；每加一个就更新计数与夹具）。
4. T02（action 增量，依赖 T01 建立的策略模式）。
5. T06 / T07（hook 与运行时，独立）。
6. T09（用户授权后）。
7. T10（收尾）。

## 交付时每个任务必须写清的信息

- 改了哪些文件、每个文件为什么改（引真实代码/事故形状）。
- 跑了哪些命令、真实输出/退出码；没跑的写明没跑。
- 新增/修改的守卫，以及**变异验证**（把 bug 放回去确认变红）。
- 分支名、合并目标、回滚点。

## T11 · 空闲旧工具结果清理（已完成，对照 0.14.31 未重复）

**背景**：0.14.31 已有反应式 `enforce_context_budget`（>150k 才从最老消息截断），但没有 MDO 的**主动** `idle_tool_result_clearing`（长会话里旧工具结果长期占上下文）。

**状态：已完成（2026-12-12）**。`product/local_brain_gateway/brain.py` 新增 `apply_idle_tool_clearing(body, wire, headers)`：保留最近 `keep_tool_uses=5` 条工具结果，把更早的整段替换为占位符；仅当可清条数 `>=min_clearable=20` 且可省 `>=clear_at_least_tokens=20000` 才动手；三种 wire（openai `role=tool` / anthropic `tool_result` / responses `function_call_output`）都处理。默认关闭，`settings.json` 的 `idleToolResultClearing` 或环境变量 `OPENLUMIND_IDLE_TOOL_CLEARING=1` 开启，关闭时零改动。`gateway.py` 的 openai/responses/anthropic 三个入口在 `enforce_context_budget` 之前接上。测试：`test_brain.py` 新增 5 条，143/143。

**不重复说明**：responses↔chat 回退、动态工具窗口（x-ide-tools/loadable/semantic-profile）、反应式预算折叠均已在 0.14.31 落地，本次未重做。
