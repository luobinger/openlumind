# 2026-12-16 line 2：termtask not_started 误判、reconcile cancel 误报与阻塞态脚本旁路根因修复

## 范围与边界

- 隔离 worktree 分支：`kettu/2termtask-resultunknown-storeunavailable`；任务指定基线 `4e0161f5365e49d14307711beae5e8266bd8e7ef`（线 1 `kettu/openlumind-60s` 的最终状态提交，未改动线 1 已修复的压缩与超时逻辑）。
- 代码提交：`46bd333371c3f1fcd452e604190ea44816286217`（`fix(agent): 修复 termtask 启动等待误判与阻塞态旁路`）。
- 代码、测试与状态文档全部在隔离分支完成后，按用户当轮明确授权执行 `install_app.sh build` / `install` / `verify` 覆盖安装；未执行 `git push`，未触碰冻结的 `dev` / `main`。
- 已装应用已更新为 `~/Applications/OpenLumind.app`（`lumind-ide` SHA-256 `f97f8dadb673f32d48654ac79b721d948895342cc88c30c1615e51fb57d0f7a7`，`f97f8dad…`）；前一轮 `943e22fa8d0396b83ff7b3e617ccd3657f0af9be7157bdb526ed868be0c9d0fc` 成为历史已装基线。
- 红线文件 `reverse-engineering/`、`.zcode-site.json`、`website/tutorial/*`、`~/.mrdayone/`、`~/.lumind/`、`~/.openlumind/` 均未修改或提交。

## 根因

1. 正式包 `product/app/dist/assets/main-CGE5mEQB.js` 的 `termtask` `not_started` 分支（命令写入仍存活 PTY、等待回显约 18.5–20.9 秒）返回 `running:false, completed:false`，但正文明确说明“这不是命令失败……过一会儿用 terminal(action=read) 看”。`runtime.js` 的 `completed===false && !running` 失联判定把它当成执行失联并 `revoke('RESULT_UNKNOWN')`，会话锁入 `reconcile`。
2. `ol_context_wave3.js` 的 `prepare()` 无条件对旧运行调用 `cancel()`；旧运行处于 `reconcile`/`RESULT_UNKNOWN` 阻塞态时仍发送 `journal.cancel`，被 `journal.rs` 以 `STALE_GENERATION` 拒绝。`runtime.js` 的 `cancel()`、`intent/openOnce()` 与 `finally` 把任意拒绝一律 `revoke('STORE_UNAVAILABLE')`：既误报“无法保存运行记录，已暂停写入。”，又覆盖既有 `blocked='RESULT_UNKNOWN'`，并与 `open()` 的阻塞提示叠加；`revoke` 不幂等也会重复提示。
3. 阻塞保护只在 `tracked = journal && (write||command||workflow)` 下执行：没有日记或 `app(action="script"|type|click)` 等外部脚本工具未被归入写入/命令时，`RESULT_UNKNOWN` 阻塞后仍可修改文件；`ol_context_wave3.js` 的 `tool()` 在快照缺失时直接 `execute()`，跳过整个运行控制器。

## 修复

- 正式包幂等补丁：新增 `product/release/frontend/patch_termtask_not_started.py`，在 `not_started`/`shell_exited` 分支返回对象上补充 `termtaskStarting`（仅 `not_started` 为 true）、`shellExited`（仅 `shell_exited` 为 true）与 `ok:false`，保留原可读文案；接入 `prepare_dist.sh` 的 apply 与 `--check`（含单测）。
- `decision.js` / `evidence.js` / `runtime.js`：新增 `isTermtaskStarting` 与 `isExecutionUnknown`，明确区分启动等待与 `result == null` / `shell_exited` / 非 `not_started` 的 `completed===false && !running`；`not_started` 不再触发 `RESULT_UNKNOWN`，`ok=false`、不记 `mutated`，`inspectReceipt` 永不将其当作有效验证证据（测试命令为 `CHECK_UNAVAILABLE`，不是已通过也不是 `CHECK_MISSING`），并在账本内仅本轮 `pendingStart` 阻止“已完成”；真正失联仍判 `RESULT_UNKNOWN`。
- 状态机冲突与存储故障分离：`runtime.js` 识别 `STALE_GENERATION`/`RESULT_UNKNOWN`/`CANCEL_PENDING`/`CANCELLED` 等状态冲突，不再误报 `STORE_UNAVAILABLE`；`revoke` 首个阻塞原因即锁定且幂等（不覆盖既有 `RESULT_UNKNOWN`、不重复告警）；已阻塞（`RESULT_UNKNOWN`/`reconcile`）或已收尾无句柄的旧运行在 `cancel()` 中不再发 `journal.cancel`。
- 阻塞旁路封堵：`execute()` 的阻塞拦截不依赖日记是否可用，外部脚本/桌面副作用工具（`app` 的 `script`/`type`/`click` 等，以及 `system`/`automation`/`uiclick` 非只读动作）按写入归类；`app` 只读查询（`apps`/`windows` 等）保持可用；`ol_context_wave3.js` 在快照缺失或运行控制器未就绪时对写入/命令/工作流/脚本 fail-closed（`attempted:false`，`RESULT_UNKNOWN`），纯只读查询仍放行。
- 测试：`product/release/frontend/test_termtask_not_started.py`（4 项，含 apply/check、幂等、5 组变异转红自检与 node 契约）接入 `prepare_dist.sh --check` 与 `run_offline.sh` 自动发现；`product/app/test/wave3-context-host.test.mjs` 新增连续两轮会话回归（第 1 轮 `RESULT_UNKNOWN`，第 2 轮 `prepare()+run()` 经应用内核查恢复，确认无“无法保存运行记录”、无重复阻塞提示、无无效 `cancel`、阻塞期 `app(script)`/写入被拦、只读查询可用）；`product/app/test/agent-runtime-evidence.test.mjs` 新增工具归类、`not_started`/`shell_exited` 与独立驱动回归。

## 验证

- `bash product/scripts/prepare_dist.sh`：exit 0（30.90s）
- `bash product/scripts/prepare_dist.sh --check`：exit 0（26.96s）
- `cd product/app && npm test`：4142 tests / 4140 passed / 0 failed / 2 skipped（46.59s）
- `cd product/app/src-tauri && cargo test --locked --lib`：973 passed / 0 failed / 22 ignored（995，14.39s test time）
- `product/local_brain_gateway/.venv/bin/python product/local_brain_gateway/test_brain.py`：291/291 passed（10.10s）
- `bash product/recon/run_offline.sh`：130 files / 1050 Python + 19 Node = 1069/1069 ALL GREEN（222.13s；含 `release/frontend/test_termtask_not_started.py` 4/4）
- 定向：`test_termtask_not_started.py` 4/4；`node --test test/wave3-context-host.test.mjs test/agent-runtime-evidence.test.mjs` 95 pass / 0 fail / 1 skipped；`rounds.mjs` 13/13。

变异自测：`test_termtask_not_started.py` 对删除 `termtaskStarting`、翻转 `not_started`/`shell_exited`、删除 `ok:false`、删除标记五组变异均使 `--check` 转红，还原后转绿。


## 覆盖安装与实包核验（2026-12-16 22:21，用户明确授权）

- 构建源：隔离 worktree `kettu/2termtask-resultunknown-storeunavailable` @ `7212b8b6`（product 代码 `46bd333`）；执行前分支与工作区干净，无运行中的 `OpenLumind` / `lumind-ide` / `openlumind-brain` 进程。
- 构建/安装/校验：`bash product/scripts/install_app.sh build` exit 0（452.96s）；`install` exit 0（2.98s）；`verify` exit 0。新安装路径 `~/Applications/OpenLumind.app`，bundle id `ai.openlumind`，版本 `1.2.0`。
- 已装二进制：`lumind-ide` SHA-256 `f97f8dadb673f32d48654ac79b721d948895342cc88c30c1615e51fb57d0f7a7`（与构建产物 `product/app/target/release/bundle/macos/OpenLumind.app/Contents/MacOS/lumind-ide` 哈希一致）；`openlumind-brain` `b25bcb47ee32d32e876d78ecea7101754b324c212df497624818a83a12fd5b5c`；`openlumind-browser-host` `72e190adc88efe237042d95d6f8be0675da5a2cd96adb72a8837bad8deba6766`。
- 签名：`Authority=Lumind Local Signing`，`Identifier=ai.openlumind`，arm64 thin；`codesign --verify --deep --strict ~/Applications/OpenLumind.app` 通过；designated requirement 使用稳定证书叶 `H"49d2b75b3acc127477f568c156288126a2b81198"`。
- 随包资源与扩展：`openlumind-brain --check-resources` 输出 `{bundled_skills:116, files:1624, knowledge_chunks:2046, resource_version:"e230904f83bf23bea19d3af2c23c84afaff4083ab7f56a8c1dccb96ea53358a1", tools:92, tools_legacy_v3:144, tools_v2:142}`；`openlumind-browser-host --check-extension` 输出 `chrome-extension://fbeopeefklpncoppagkjephphmmjknfa/`。
- 回滚备份与残留：本次 `install` 生成 `OpenLumind.app.bak-20261216-222105`；`clean_build_artifacts.sh --yes` 保留最新一份并清理旧备份 `OpenLumind.app.bak-20261216-162404`。`~/Applications/` 仅有 `OpenLumind.app` 与 `OpenLumind.app.bak-20261216-222105`，无 `.new` 或更旧 `.app`；`/Applications/` 无 OpenLumind；LaunchServices 仅注册 `~/Applications/OpenLumind.app`。构建工作树内 `product/app/target/release/bundle/macos/OpenLumind.app` 为脚本约定的保留构建产物。
- 补丁实包标记：构建生成的 `product/app/dist/assets/main-CGE5mEQB.js`（mtime 22:13:31，先于 tauri 构建 22:20:57）含线 1 `/*openlumind-compact-window-v2*/`、`/*openlumind-compact-runtime-v4*/` 与 `wide` 真值分支 `_0x274cac===!(-0x1bde+-0x1f31+0x1*0x3b0f)`（求值为 `=== true`），以及线 2 `/*openlumind-termtask-start-v1*/` 与 `'termtaskStarting':_0xdd9d56`、`'shellExited':!_0xdd9d56`、`'ok':false`；`dist/assets/agent/decision.js` 与 `runtime.js` 含 `isTermtaskStarting` / `isExecutionUnknown` / `pendingStart`。Tauri 包将前端压缩嵌入 `lumind-ide`，已装二进制与构建包哈希一致。
- 用户数据只读核验（未写入、未清理）：`~/Library/Application Support/ai.openlumind/conversations.sqlite3` 332,316,672 B（mtime Dec 16 20:41:26）、`conversations.sqlite3-shm` 32768 B、`conversations.sqlite3-wal` 0 B（mtime Dec 16 21:24:31）、`custom-models.json` 1774 B（mtime Dec 15 12:29:46）、`session.json` 2,336,835 B（mtime Dec 16 21:26:07）、`memory-episodes.json` 526,063 B（mtime Dec 16 21:26:07）均在且安装前后一致；《星海誓约》保留现场文件 `~/.openlumind/memory/sessions/af8a49df92dcf5cb/mxpvfjhe28h5.md`（4393 B，mtime 20:33:58）、`~/.openlumind/projects/af8a49df92dcf5cbd1298d26/activity.jsonl`（35427 B，mtime 20:33:59）与 `.../sessions/e9c3c369...json`（912 B，mtime 20:33:59）均保留；`~/.openlumind`、`~/.lumind`、`mcp.json`、`crash.log` mtime 未变。
- 状态文档门禁：`python3 product/recon/hygiene/test_status_consistency.py` 2/2 passed；`python3 product/recon/hygiene/test_doc_links.py` 3/3 passed（活跃日志 2 份、无断链）。

## 未覆盖项与残余风险

- 已完成官方覆盖安装、签名/资源/扩展/补丁标记与只读用户数据核验；覆盖安装后未启动桌面应用做真实交互或 `/health` 真机冒烟（用户本轮要求仅构建安装与核验）。
- `termtask not_started` 在正式桌面宿主中的 Windows 慢启动真实 20 秒场景未实测；契约由补丁字段、dist 标记与宿主模块单测覆盖。
- 其余外部副作用工具若未列入 `evidence.js` 归类，冻结前端仍按既有行为处理，后续如发现新旁路需沿用同一 fail-closed 口径补齐。
