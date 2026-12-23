# 多 Agent 协同交接看板（HANDOFF）

> **致任何新接入工作区的 Agent**：请在本看板 + [`current.json`](current.json) 用 10 秒对齐当前真相，**先确认下方“源码 vs 隔离包 vs 正式包”与“红线”，再开始动手**。
>
> **完整历史快照已归档**（2026-12-23 瘦身）：[`HANDOFF_pre_slim_2026-12-23.md`](../archive/status_snapshots/HANDOFF_pre_slim_2026-12-23.md)、[`current_pre_slim_2026-12-23.json`](../archive/status_snapshots/current_pre_slim_2026-12-23.json)。日常接手无需阅读归档区。

## 当前真相（2026-12-23，`feat/frontend-pure-source` @ `7adcf740`）

- **源码主线**　`feat/frontend-pure-source` @ **`7adcf740`**（领先 `origin/feat/frontend-pure-source` @ `b804f34e` 共 **19 笔**，未推送、未合入）。已完成纯源码 Next 构建链切换（`src-next` → `dist-next`）、UI U1–U5 与审核 P1–P3 修复、N04 聊天入口预登记、独立 Chromium 基线、U0 第一/二批对照及修复、会话自动恢复、启动默认会话首次命名防误关、`list_dir(".")` Code Map 锚点修复、关闭输入框 `autoCorrect`/`spellCheck` 以及门禁补测续跑分段（`formatTurnContinuationSeparator`）。
- **本回合最新验证（`7adcf740`）**　定向 4 文件 **49/49**；串行全量 `npm test` **5301 项 / 146 suites：5300 通过 / 0 失败 / 1 预期跳过（55.1s）**；`typecheck:next` **0 错误**；`verify:ipc` **557/557**；`verify:arch` **364 文件 0 违规**；`build:next`（`1.97s`，3801 modules）+ `verify-next-build` OK；离线 **`105 文件 / 1074 Python + 19 Node = 1093/1093 ALL GREEN`**；正式门禁 `next_acceptance_gate.sh` **`rc=6`（`pending`）**。
- **静态覆盖口径**　静态业务 IPC **`242/557`（43.4%）**；工具契约 **`92 = 15 完整 / 18 部分 / 59 缺失`（`loadable=0`）**。`verify:ipc` 557/557 仅表示生成契约一致，不代表全产品完成度。
- **隔离验证包**　`/Users/luobinger/projects/10.openlumind/product/app/target-next/release/bundle/macos/OpenLumind Next.app`（`ai.openlumind.next`，`openlumind-next`，`1.2.0`，`78M`，`2026-12-23 12:24` 构建，`Authority=Lumind Local Signing`，`codesign --verify --deep --strict` 通过）。
  - `lumind-ide` **`5858c1fb…`**（旧 `d123d679` `d5b229fc…` 备份于 `product/app/target-next/backups/d123d679-20261223/`）；`openlumind-brain` `f49c28ac…`（侧车原件 `target-next/next-sidecars/` `0657a23b…`）；`automation-server` `bbfe55e5…`；`openlumind-browser-host` `f61a00c8…`。
  - **注意**：该隔离包**尚未编入** `7adcf740` 新增的“补测续跑分隔”前端修复。
  - **独立性扫描**（`rules-v3.json` `44b661ec…` + `--binaries-dir target-next/next-sidecars`）：`missingCoverage=0`、`partialCoverage=0`，阻断 32 项（主仓 `.DS_Store` 6 项 + 包内 **26 项**）；**26 项已全部归因**（`lumind-ide` 4 项全假阳性：2 项逐字节位于 RFC 7932 `kBrotliDictionary` `0x173221d..0x17501bd` 内、2 项在 4KB 熵 `7.949`/`7.953` 高熵密文内、`src-tauri/src` 113 文件 0 命中；`openlumind-brain` 16 项与 `openlumind-browser-host` 6 项均为 `libpython3.12`/`PYZ.pyz`/`certifi`/`frozen_entry_next`；`automation-server` 0 项）。
- **上轮 Codex 真实模型验收记录（任务输入，未在当前回合重跑）**　无密钥调用、公开搜索 `https://www.python.org/`（10 条）、首次对话保留开放、Plan 三文件未变、两次拒写三文件未变、批准仅改 `sum.mjs` 且 1 过 0 败、`other/` 同名测试与先测后改双反例均触发补测、两次重启后 8/12 条转录与三文件一致。详见[里程碑日志第 10 节](session_log_2026-12-21_独立化收口_隔离包构建与扫描门禁全链对齐.md)。
- **正式已装包（严禁擅自重装）**　记录为 2026-12-19 回滚后的正式版 `lumind-ide` **`83258131…`**（`8325813198a5f13af40cc05024e4cf5b9c4ec0e56d51bca19e25bcbcdaddee4f`，回滚点 `~/Applications/OpenLumind.app.bak-20261219-080104`）；2026-12-23 本机现场核查 `~/Applications/` 下未见 `OpenLumind.app` 或 `.bak`、`~/openlumind-backups/` 亦不存在。`product/scripts/next_acceptance.txt` 仍为 **`pending`**。

## 1. 当前工作区即时状态（Snapshot）

| 维度 | 当前真相 | 说明 |
| :--- | :--- | :--- |
| **分支与远端** | `feat/frontend-pure-source` @ `7adcf740`（领先 `origin` @ `b804f34e` 共 **19 笔**，未推送）；`dev` = `origin/dev` = `b46392ec`；`main` = `origin/main` = `6dc2a70e`（冻结） | 分支交付按 [07 分支提交与交付流程](../development/07_分支提交与交付流程.md) 执行 |
| **正式已装包** | 记录值 `83258131…`（2026-12-23 本机 `~/Applications/` 未检出） | 严禁未经用户明确指令执行 `install_app.sh install` |
| **隔离验证包** | `product/app/target-next/release/bundle/macos/OpenLumind Next.app`（`lumind-ide` `5858c1fb…`，`Authority=Lumind Local Signing`） | 仅限临时 `TEST_HOME` 隔离试驾；不含 `7adcf740` 补测续跑分隔修复 |
| **验收门禁** | `product/scripts/next_acceptance.txt` = **`pending`**（正式入口拒绝 `rc=6`） | 真机 U5/U6 闭环与用户确认完成前严禁放行 |
| **本地保留文件** | 工作区 `reverse-engineering/`、`.zcode-site.json`、`website/tutorial/*` 等保持原状 | 禁止纳入 git 提交、删除或覆盖 |
| **官网** | `website/` 采用「纸页成风」A 版（`website/src/App.tsx`） | 快速上手为源码构建，尚未接入公开安装包 |

## 2. 新 Agent 接手标准动作（3 步）

1. **对齐真相（10 秒）**：依次读 [`AGENTS.md`](../../AGENTS.md) → [`current.json`](current.json) → 本文件 → 目标源码模块（`src-next/` / `src-tauri/` / `local_brain_gateway/`）。
2. **明确修改层**：发行窗口 UI/链接/启动行为只改 `product/app/src-next/` 与 `product/app/src-tauri/`，跑 `cd product/app && npm run verify:next && npm run build:next`；`product/app/src/` 仅承载历史回归测试，不会进入正式包。
3. **收尾闭环**：按改动面跑 `npm test`、`cargo test --locked --lib`、`bash product/recon/run_offline.sh`，同步更新 `current.json`、本文件与最新里程碑日志（`design/status/` 最多保留最近 2 份 `session_log_*.md`）。未经明确授权禁止 `install_app.sh install`、`git push` 或改动 `~/.openlumind/` / `~/.lumind` / `~/.mrdayone/`。

## 3. 未销账与待用户决策项（严禁虚报已完成）

1. **重编隔离验证包纳入补测续跑分隔修复**：当前 `5858c1fb…` 尚未包含 `7adcf740` 的 `formatTurnContinuationSeparator` 改动，后续真机验收前需按需重编隔离包。
2. **原生桌面 U5/U6 验收未完成**：拖放、系统通知权限、TCC/钥匙串、系统 `.zip`/`.sqlite` 文件选择器、真实 LSP、OAuth、SSH 真实主机、mitmproxy 抓包、在线扩展市场、更新端点、真实 WKWebView 跨进程锁与 macOS 原生材质/子 WKWebView 遮挡。
3. **工具契约与 P0-3 产品决策**：工具契约仍有 **18 部分 / 59 缺失**（`loadable=0`），`task_create.scope` 仍待产品语义拍板（当前能力门禁 fail-closed 拒绝），`search_tools` 仍为部分支持、`browser` 仅部分 action。
4. **独立性扫描收口（可选增强）**：26 项包内阻断均已完成归因（零源码泄漏）；如需 `--phase bundle` 达成 `rc=0`，可单开审计增强单（Brotli 资产解压扫描 + RFC 7932 静态词典 SHA-256 识别 + `certifi`/CPython 白名单分类），无需改业务代码。
5. **待拍板与历史可选项**：`P1-2 permissionMode` 四档、`task_acceptance` 开关、`devices` 单机 4 项、`P1-5 assembly*/doc_reconcile`、`P2-1 ask_tools/deny_tools`、`P2-3` 多智能体字段、记忆 M5/M6、存量公开函数文档覆盖率（[`doc_coverage_baseline.md`](doc_coverage_baseline.md)）。
6. **远端与分支**：`feat/frontend-pure-source` 领先 `origin` 19 笔尚未推送；`main` 保持冻结 `6dc2a70e`。

## 4. 活跃状态文档与历史归档入口

- **活跃状态**：[`current.json`](current.json)、[`构建与运行状态.md`](构建与运行状态.md)、[`复刻进度总览.md`](复刻进度总览.md)、[`session_log_2026-12-21_独立化收口_隔离包构建与扫描门禁全链对齐.md`](session_log_2026-12-21_独立化收口_隔离包构建与扫描门禁全链对齐.md)、[`session_log_2026-12-20_第五批本地整合AV63交接与文档收口.md`](session_log_2026-12-20_第五批本地整合AV63交接与文档收口.md)
- **接线审计**：[`design/frontend-next/parity-gap-audit.md`](../frontend-next/parity-gap-audit.md)
- **瘦身归档（2026-12-23，完整只读快照）**：[`HANDOFF_pre_slim_2026-12-23.md`](../archive/status_snapshots/HANDOFF_pre_slim_2026-12-23.md)、[`current_pre_slim_2026-12-23.json`](../archive/status_snapshots/current_pre_slim_2026-12-23.json)
