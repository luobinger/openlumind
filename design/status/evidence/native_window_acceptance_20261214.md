# 36741aa 候选包原生窗口真机联合验收证据（2026-12-14）

> **历史快照提示**：本文记录的是 2026-12-14 候选包阶段实测，不代表最新已装包状态；最新已装状态见 [current.json](../current.json) 与 [HANDOFF.md](../HANDOFF.md)。

> 本文档忠实记录 `feat/skills-delivery-bundle` 合入 27/27 E2E 夹具提交 `65a7f1f` 后，基于 `36741aa` 候选包（`lumind-ide` sha256 `1229e8b3…`）在安全隔离条件下的原生窗口实测结果与受限边界。所有命令、输出与校验计数均为当日实测所得，未覆盖或受限项均如实标注。

## 1. 测试基线与红线核验

- **仓库与分支**：`/Users/luobinger/projects/10.openlumind`，分支 `feat/skills-delivery-bundle`，`HEAD = 65a7f1f2221d0e3e9a3645eaaadce96e27ccdfc4`（`git merge --ff-only 65a7f1f`，父提交 `36741aa`）。临时 worktree `kettu-chat-stopwrite-ope-aabdb656` 与临时分支 `kettu/chat-stopwrite-openlumindchate2e-2727` 已清理，`backup/skill-pre-dev-sync`（`dd74a0f`）保留。
- **候选包指纹**（仅构建，未覆盖安装至 `~/Applications/OpenLumind.app`）：
  - 路径：`product/app/target/release/bundle/macos/OpenLumind.app/Contents/MacOS/lumind-ide`
  - SHA-256：`1229e8b3a7c0b7bf4a15bd1091b6cfb6093e760022e9bd8e5341a27012521569`（`1229e8b3…`）
- **基线红线确认**：
  - `main`（`6dc2a70`）与 `dev`（`7a0caad`）均未改动；未执行 `git push` 或 `install_app.sh install`；
  - `~/.mrdayone` 与 `~/.lumind` 未触碰；`.pnpm-store/` 与 `generated/` 未触碰。
- **前序全绿基线索引**（源自前序门禁运行，本轮未重跑）：
  - `OPENLUMIND_CHAT_E2E=1 OPENLUMIND_RUST_E2E=1`（[test_runtime.py](../../../product/recon/agent_runtime/test_runtime.py)）：**27/27** 全绿（提交 `65a7f1f`）；
  - 离线总门禁（[run_offline.sh](../../../product/recon/run_offline.sh)）：**872/872** 全绿。

## 2. 安全隔离与环境观察

1. **WebKit 备份与符号链接隔离**：
   - 动手前确认 `~/Library/WebKit/ai.openlumind` 存在（共 `20` 个文件），完整备份至临时目录并生成逐文件 SHA-256 清单（样本如 `localstorage.sqlite3` = `6e33fb02…`），随后以符号链接指向临时隔离目录 `webkit/`，全程置于 Python `try/finally` 保护之下。
2. **受控测试工作区**：
   - 在临时目录下创建受控项目 `project/`，含 `sum.mjs`（`return a - b;`）与 `sum.test.mjs`（`assert.equal(sum(2, 3), 5)`）。
3. **macOS LaunchServices `LSEnvironment` 隔离观察**：
   - 仅修改副本 `Info.plist` 的 `LSEnvironment` 并做 `codesign --force --deep --sign -` 后直接执行 `open -n` 时，macOS LaunchServices 未使该 `LSEnvironment` 生效（`prompts` 仍解压于宿主默认 `$TMPDIR`，且于 `13:36` 触及默认应用支持目录）。
   - 随后在 `open -n` 显式追加 `--env HOME=<iso_home> --env PATH=/opt/homebrew/bin:/usr/local/bin:/usr/bin:/bin:/usr/sbin:/sbin --env SHELL=/bin/zsh --env TMPDIR=<iso_tmp>`，两轮连续冷启动（Launch 1 与 Launch 2）均 100% 隔离至 `<iso_home>` 与 `<iso_tmp>`（`/health` 返回的 `prompts` 路径落在隔离 `$TMPDIR/_MEI*/prompts`，宿主默认 `~/Library/Application Support/ai.openlumind` 时间戳停留在 `13:36` 未再变化）。

## 3. 原生窗口真机联合验收实测明细

### 3.1 真机启动、窗口创建与可见性限制

| 检查项 | 实测命令 / 途径 | 实测输出与结论 | 状态 |
| :--- | :--- | :--- | :--- |
| 进程拉起（Launch 1 / Launch 2） | `open -n --env ... .../ol-native-verify/OpenLumind.app` | Launch 1：`lumind-ide`（PID `69382`）、`openlumind-brain`（bootloader `69389` + 服务 `69390`）；Launch 2：`lumind-ide`（`69488`）、`openlumind-brain`（`69496`）；`handoff` 监听 `127.0.0.1:48821` | **通过** |
| WindowServer 窗口对象 | Swift `CGWindowListCopyWindowInfo([.optionAll], kCGNullWindowID)` | 两轮均真实创建主窗口 `OpenLumind`（`1180x760`，bounds `(370, 81)`，layer 0，号 `73493`/`73496`）、`小戴`（`300x390`，layer 5，号 `73495`/`73498`）及辅助窗口（`500x500`），但两轮 `onscreen` 均为 `false` | **部分通过（窗口存在但未上屏）** |
| Accessibility 控件读取 | `osascript` / `System Events` 查询 `bundle identifier = "ai.openlumind"`（含补发 `open` 与 `activate`） | 两轮均返回 `lumind-ide, false, 0,`（`frontmost = false`，`count of windows = 0`，`NO_WINDOW`） | **环境受限** |

> **受限说明**：当前 CLI/子会话执行环境下，macOS WindowServer 虽已创建 `1180x760` 主窗口及 `300x390` 辅助窗口，但窗口处于 `onscreen: false`、`frontmost: false` 状态，导致 `System Events` 无法遍历界面元素，故未能点击「开始使用」或向原生输入框写入 `NATIVE-DRAFT-36741aa` 草稿并从 UI 验证草稿/布局还原。

### 3.2 随包网关实测（`http://127.0.0.1:8787`）

1. **原生应用托管拉起的运行态网关（Launch 1 & Launch 2）**：
   - `GET http://127.0.0.1:8787/health` → HTTP `200`：
     `{"status": "ok", "gateway": "local-brain", "knowledge_chunks": 2046, "tools": 92, "tools_legacy_v3": 144, "version": "0dc6858f668a08c5", "managed": true, "runtime_protocol": 1}`，`prompts` 位于隔离 `$TMPDIR/ol-native-verify-*/tmp/_MEI*/prompts`。
   - 无令牌 `GET http://127.0.0.1:8787/api/skills` → HTTP `401` `{"error": "local_runtime_unauthorized"}`（`RuntimeAuth` 鉴权边界有效）。
2. **同副本随包 `openlumind-brain` 带令牌受控实测**（在关闭原生进程、确认 8787 空闲后，启动副本 `Contents/MacOS/openlumind-brain` 并传入 `OPENLUMIND_RUNTIME_TOKEN`、`OPENLUMIND_PARENT_PID`、隔离 `OPENLUMIND_APPDATA`、`PORT=8787`）：
   - `GET /health` → HTTP `200`（同上：`tools: 92`, `knowledge_chunks: 2046`, `managed: true`, `runtime_protocol: 1`）。
   - `GET /api/skills` → HTTP `200`，返回 **`114` 项可用技能**（`bundled_skills/` 目录共 117 项即 116 个技能目录 + `README.md`，`local_skills.skill_allowed` 在 REA 默认关闭时过滤 `cyber-defense` 与 `reverse-engineering` 2 项），确认包含 `slides`、`docs`、`doc-translate`。
   - `GET /api/skills/slides` → HTTP `200`，`name: "slides"`，返回正文长度 `59687` 字符（含技能描述与资源路径提示）。
   - `POST /api/ide/context-event`（`event: "SessionStart"`，`root` 指向临时受控项目目录，带 `x-ide-context-events: host-v1`）→ HTTP `200`：
     `ok: true`, `diagnostics: []`, `missing: []`, `budget: {"scannedFiles": 2, "visited": 2, "truncated": false, "git": "unavailable", "contextChars": 0, "maxContext": 6000}`，`mapDir` 与 `activityPath` 均生成于隔离 `$HOME/.openlumind/projects/...`，无首句阻断错误。

### 3.3 真机 SQLite v1 + v2 + v3 实盘验证（V10 核心）

在隔离 `$HOME/Library/Application Support/ai.openlumind/` 下真实生成 `conversations.sqlite3`（同目录亦生成 `-wal`/`-shm`、`mse_static_key.der`、`settings.json`、`lck.bin`、`extensions/`、`stream-drafts/`），证明原生 WebView 已加载并触发桌面壳会话库初始化与迁移。Launch 1、UI 查询后及冷重启 Launch 2 三次 `sqlite3` 实查结果完全一致：

- **`agent_schema_migrations`**：共 3 条记录（最高版本 **`3`**）：
  - `version = 1`, `digest = b7f15917851928dd350d51ddae3d95aaf12c7393b9822561421f210e0968ea53`
  - `version = 2`, `digest = 893f2b91ea2763981a3a9dc78c5ad7d5a976884af4944fce01b068a9759e4c12`
  - `version = 3`, `digest = b7293bf4d671b238012522dc1fcee96ccec48ac6d61a8a9dfc72f5682493245d`
- **全部必需表存在性**（共 20 张表，全部 11 张核心表均为 `true`）：
  `agent_schema_migrations`、`agent_runs`、`agent_events`、`agent_steps`、`agent_tasks`、`agent_checks`、`agent_evidence`、`agent_progress`、`agent_schedules`、`agent_wakes`、`conversation_checklist_steps`。
- **`agent_runs` 列校验**：包含 14 列（`run_id`, `session_id`, `root_key`, `owner`, `window_key`, `origin`, `state`, `outcome`, `reason`, `generation`, `change_rev`, `last_seq`, `updated_ms`, `goal_rev`），确认存在 **`goal_rev`**。
- **外键完整性**：`PRAGMA foreign_key_check;` 返回 **`0` 条违规**（`[]`）。
- **基础行数**：`conversation_sessions` = `1`，`agent_runs` = `0`（因受控测试未在原生窗口内发送上游对话）。

### 3.4 清理与 100% 还原校验

1. **进程与端口清理**：终止 Launch 1、Launch 2 及受控 `openlumind-brain` 后，均确认 `lsof -nP -iTCP:8787 -sTCP:LISTEN` 为空，`pgrep -fl "lumind-ide|openlumind-brain"` 为空。
2. **临时目录清理**：`product/app/target/ol-native-verify` 与临时隔离 `HOME` 已彻底删除（`final_verify_dir_exists = false`）。
3. **WebKit 100% 还原校验**：解除符号链接并自备份恢复 `~/Library/WebKit/ai.openlumind` 后逐文件比对 SHA-256：
   - `files_before = 20`，`files_after = 20`，`exact_match = true`（20/20 文件路径与摘要 100% 一致）。

## 4. 对照 V01–V18 覆盖与剩余缺口

> 依据 [10_行为验收.md](../../architecture/agent-runtime/10_行为验收.md) 与 [矩阵.md](../../architecture/agent-runtime/矩阵.md)，结合前序 `27/27` E2E + `872/872` 离线门禁与本轮 `36741aa` 候选包原生实测，逐项标明实证边界：

| 场景组 | 本轮 / 前序已获实证范围 | 剩余缺口 / 外部或架构阻塞 |
| :--- | :--- | :--- |
| **V01** 配置与完成 | 前序 `27/27` E2E（含 `chat.py` / `test_flags.cjs`）已验隔离模型与配置三路径拒绝未验证完成 | 候选包原生窗口内真实上游三路径对照与 `sum.mjs` 实改流转待人工交互验证 |
| **V02** 证据有效期 | 前序 `27/27` E2E 已验 `0/1` / `1/1` / `CHECK_STALE` 判定 | 原生窗口内零用例、全跳过、截断报告与验证中修改对照待实测 |
| **V03** 收尾漏改 | 本轮实测候选随包网关 `POST /api/ide/context-event` `SessionStart` `200 ok:true`（`scannedFiles:2`）；前序 `27/27` 已验漏改拦截 | 候选包原生窗口内触发 `Stop` 漏改拦截、补改与重验待真实上游实测 |
| **V04** 模式与授权 | 前序目录/策略测试与 `27/27` E2E 已覆盖 Ask/Plan/Agent 边界 | 原生窗口内跨模式实际工具阻断计数、拒绝不重试、R08 凭据交互待实测 |
| **V05** 三协议与顾问 | 前序网关策略与 `advisor_ui.py` 双布局已测 | 原生窗口内真实公网三协议与自动/手动顾问计数对照待实测 |
| **V06** 最佳版本回退 | 前序 `rollback.mjs` 4/4 与 Rust 存储单测已验 | 原生窗口桌面 IPC 回退与跨工作树冲突清单待实测 |
| **V07** 委派范围 | 前序工作流与 `side_session_ui.py` 夹具已验 | 原生窗口真实子执行器越界零写、超时停写与重复回传消费待实测 |
| **V08** 后台唤醒 | 本轮实盘确认 `agent_schedules` / `agent_wakes` / `agent_progress` 表就绪；前序 Rust 存储测试已验 | 原生多窗口争抢、插话及后台唤醒恢复待真实运行与 A14 迁出后验证 |
| **V09** 恢复 | 本轮实测同一隔离 `HOME` 两次冷重启后 `conversations.sqlite3` 完好保留且 `/health` 200；前序 `draft.py`/`archive_ui.py` 已验 | 本轮受 `onscreen:false` / `NO_WINDOW` 限制未能经 Accessibility 写入 `NATIVE-DRAFT-36741aa` 复验 UI 草稿与布局恢复；原生隐藏/重载及 `chat.archiveUnsaved` 定位仍缺 |
| **V10** 日记一致性 | **本轮真机实盘通过核心落盘**：候选包原生启动真实生成隔离 `conversations.sqlite3`，`agent_schema_migrations` 达 v3（v1/v2/v3 摘要全齐），11 张核心表及 `agent_runs.goal_rev` 全存在，`PRAGMA foreign_key_check` 0 违规；冷重启后完整性保持 | 原生窗口内制造库忙（`STORE_BUSY`）、删除会话拒收迟到回执的 UI 提示对照待验证 |
| **V11** 停止 | 前序 `27/27` E2E（含 `stop_ui.py` / `command_stop_ui.py` / `session_stop_ui.py` / `stop_tools_ui.py`）已验 | 原生窗口内审批中、Worker、MCP 实际停止与句柄确认待真实上游/服务实测 |
| **V12** 页面与工具分片 | 前序 `batch_ui.py` / `wire_ui.py` 双布局 9/9 已验 | 原生窗口异端口/异页及真实上游分片断流联测待补 |
| **V13** 流式时序 | 前序 `stream_ui.py` / `stream_timing.py` 已验 | 原生窗口桌面端首字、终止与取消计时待真实上游实测 |
| **V14** 上下文预算 | 本轮托管网关实测 `knowledge_chunks: 2046`、`tools: 92`；前序预算回归已验 | 原生窗口实发字节审计与预算提示核对待真实上游实测 |
| **V15** 资源执行 | 本轮实测随包网关 `/api/skills` 返回 `114` 项（含 `slides`/`docs`/`doc-translate`，REA 2 项按默认策略禁用）、`/api/skills/slides` `200`（`59687` 字符） | 23 项技能逐项调用、角色即时增删及 R04 五项外部 MCP 服务受外部配置阻塞 |
| **V16** 交付产物 | 候选随包已内置 `slides`/`docs`/`doc-translate` 技能正文与资源索引 | 原生窗口内实际生成 `.pptx`/`.docx` 并独立打开校验全集仍待实测 |
| **V17** 驱动切换 | 前序 `27/27` E2E 含 `rounds.mjs` / `chat.py --compare` 全部通过 | 默认仍保留旧循环，依赖 **A14 主循环控制权迁出**后才能在原生窗口完成新控制器端到端闭环（含计划/审批/键盘/主题） |
| **V18** 候选交付 | 本轮确认 `36741aa` 候选包（`lumind-ide` `1229e8b3…`）二进制/随包网关/资源摘要/冷重启与 WebKit 隔离恢复完整 | `onscreen:false` 窗口前台交互、真实公网模型主流程终态、签名公证与装机回退演练尚未完成，候选包尚未授权安装 |
