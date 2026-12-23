# 多 Agent 协同交接看板（HANDOFF）

> **致任何新接入工作区的 Agent**：请在本看板 + [`current.json`](current.json) 用 10 秒对齐当前真相，**先确认下方“源码 vs 隔离包 vs 正式包”与“红线”，再开始动手**。
>
> **完整历史快照已归档**（2026-12-23 瘦身）：[`HANDOFF_pre_slim_2026-12-23.md`](../archive/status_snapshots/HANDOFF_pre_slim_2026-12-23.md)、[`current_pre_slim_2026-12-23.json`](../archive/status_snapshots/current_pre_slim_2026-12-23.json)。日常接手无需阅读归档区。

## 当前真相（2026-12-23，`feat/frontend-pure-source`）

- **源码主线**　已完成纯源码 Next 构建链切换（`src-next` → `dist-next`）、UI U1–U5 与审核 P1–P3 修复、N04 聊天入口预登记、独立 Chromium 基线、U0 第一/二批对照及修复、会话自动恢复、启动默认会话首次命名防误关、`list_dir(".")` 修复、关闭输入框自动更正、门禁补测续跑分段（`7adcf740`）、状态文档归档瘦身（`8dd9f317`）、**`git(action="worktree")` 工具全链打通（`cc96f8f1`，`git` 升为 complete）**、独立性扫描三项 fail-closed 增强（`4c6353f3`）与 `build_next_app.sh` 接入（`304fee95`）、**`terminal.send` 的 `keys` 编码与 `browser` 18 项新增动作（`41b676a8`/`5598c6e0`/`2eac6307`，共接通 38 个目录动作）**、**`search` 的 `glob`/`context` Rust+IPC+前端全链打通与 `wave3-agent-receipts` 词法剥离器修复（`954a2ccb`）**、**`worktree`（complete）、`probe_env`（complete）、`download_file`（partial）三项高频工具接通（`0bab4b7e`，契约升至 `92 = 18/18/56`）**，以及 **`QuickOpenDialog` 补 `aria-modal="true"`（`4d58970c`）**。
- **最新验证**　Rust 隔离副本 `files::tests` **48/48**；定向 10 个契约/Schema/集成/Plan/安全/回环测试 **176/176**；`next-ui-phase5` **9/9** + Chromium 实测 `Meta+p` 返回 `{"role":"dialog","ariaModal":"true"}` + `Esc` 关闭；`wave3-agent-receipts` **16/16**；`typecheck:next` **0 错误**；`verify:ipc` **557/557**；`verify:arch` **365 文件 0 违规**；`build:next`（`1.06s`）+ `verify-next-build` OK；`automation-framework` Rust 单测 **95/0/13 ignored**；五大 LSP 真实 `initialize` 握手通过、`sqlite3` 只读查询通过；全量 `npm test` **5310 项 / 146 suites：5309 通过 / 0 失败 / 1 预期跳过（57.2s）**（`4d58970c` 前 `0bab4b7e` 基线）；离线 **`105 文件 / 1074 Python + 19 Node = 1093/1093 ALL GREEN`**；**U5/U6 自动化与隔离实机验收**：端口 `18787` 冲突原生弹窗+`OCCUPIER_RECEIVED=[]`、两次冷启动/重启与释放均通过、`dist-next` 16 组矩阵 **16/16 OK**、3 档视口 **6/6 OK**、`Meta+Shift+p` 命令面板与 `Meta+p` 快速打开均 `aria-modal="true"` + `Esc` 关闭 OK；正式门禁 **`rc=6`（`pending`）**。
- **静态覆盖口径**　静态业务 IPC **`242/557`（43.4%）**；工具契约 **`92 = 18 完整 / 18 部分 / 56 缺失`（`loadable=0`）**（较 `2eac6307` 的 `16/17/59`：新增 `probe_env`/`worktree` 为 `complete`，`download_file` 为 `partial`）。
- **最新隔离验证包（已含 `7adcf740`、`git.worktree`、`terminal.keys`、`browser` 18 项、`search.glob`/`context`、`worktree`/`probe_env`/`download_file` 与 `QuickOpenDialog` `aria-modal`，基于 `4d58970c` 重编）**　`/Users/luobinger/projects/10.openlumind/product/app/target-next/release/bundle/macos/OpenLumind Next.app`（`ai.openlumind.next`，`openlumind-next`，`1.2.0`，`Authority=Lumind Local Signing`，`codesign --verify --deep --strict` 通过）。
  - `lumind-ide` **`3203f9ddcb92ed92…`**（旧 `9e0988a6…` 备份于 `product/app/target-next/backups/pre-wpd-20261223/`，更早 `8b5bb837…` 备份于 `pre-bdom6-20261223/`、`1ac31dd8…` 备份于 `pre-search-glob-20261223/`、`bc127c50…` 备份于 `pre-5598c6e0-20261223/`、`215d7f7e…` 备份于 `pre-gitwt-20261223/`、`5858c1fb…` 备份于 `pre-7adcf740-20261223/`）；`openlumind-brain` `1388794e…`（`track=next`、`files=1458`、`tools=92`、`skills=116`、`chunks=510`）；`automation-server` `ee54e860…`；`openlumind-browser-host` `7d04b78d…`；Brotli 解压 `tauri-codegen-assets/d06fbd9f….js`（`2137417 B`）已确认含 `probe_env` / `download_file` / `git_worktree_remove` / `quick-open-dialog`+`aria-modal="true"` / `element_not_toggleable`。
  - **隔离冒烟 PASS**（临时 `TEST_HOME`，已清理）：poll 2（~1.0s）拉起托管网关（`/health` ok，`tools=92`、`chunks=510`、`managed=true`），未授权 `/api/models` 与 `/v1/models` 均 `401`，零真机污染，`SIGTERM` poll 1（~0.5s）优雅退出释放 `18787`。
  - **主仓口径复扫与 2 项 `lumind-ide` 阻断精确归因（零真实泄漏）**：`missingCoverage=0`、`partialCoverage=0`、`compressed-verified-asset=2`、`third-party-static-dict=2`、`guard-denylist=49`、`exact-exemption=6`、`dev-dependency=6`；阻断共 30 项 = **6 项主仓 `.DS_Store` + 22 项未传 `--trusted-runtime-manifest` 的既有 PyInstaller 运行时（11×2 份） + 2 项 `lumind-ide`**。经段边界与字节实查，该 2 项重叠命中（`brand-core-v2` + `legacy-path`）位于 `0x1afc68`（`1768552`，`__TEXT,__text` 段 `0x1380..0x15a1644`，`runLen=3`，前后字节 `8740f9 6d644f 94aa00`），系 AArch64 指令字节 3 字节偶然碰撞，未放宽 `rules-v3.json` 或扫描规则。*注：`/tmp` 副本中因 `cp -Rc` 克隆 pnpm `node_modules`，副本末尾复扫仍会报 `symlink-outside-deps` 及 6 条 `vite` 伪阻断。*
- **正式已装包（严禁擅自重装）**　记录为 2026-12-19 回滚后的正式版 `lumind-ide` **`83258131…`**（`8325813198a5f13af40cc05024e4cf5b9c4ec0e56d51bca19e25bcbcdaddee4f`）；2026-12-23 本机 `~/Applications/` 下未检出。`product/scripts/next_acceptance.txt` 仍为 **`pending`**。

## 1. 当前工作区即时状态（Snapshot）

| 维度 | 当前真相 | 说明 |
| :--- | :--- | :--- |
| **分支与远端** | `feat/frontend-pure-source` = `origin/feat/frontend-pure-source`（`4d58970c`）；`dev` = `origin/dev` = `b46392ec`；`main` = `origin/main` = `6dc2a70e`（冻结） | 分支交付按 [07 分支提交与交付流程](../development/07_分支提交与交付流程.md) 执行 |
| **正式已装包** | 记录值 `83258131…`（2026-12-23 本机 `~/Applications/` 未检出） | 严禁未经用户明确指令执行 `install_app.sh install` |
| **隔离验证包** | `OpenLumind Next.app`（`lumind-ide` `3203f9ddcb92ed92…`，`Authority=Lumind Local Signing`） | 基于 `4d58970c` 重编并冒烟 PASS（含 `worktree`/`probe_env`/`download_file` 与 `QuickOpenDialog` 修复）；仅限临时 `TEST_HOME` |
| **验收门禁** | `product/scripts/next_acceptance.txt` = **`pending`**（正式入口拒绝 `rc=6`） | 真机 U5/U6 闭环与用户确认完成前严禁放行 |
| **本地保留文件** | `reverse-engineering/`、`.zcode-site.json`、`website/tutorial/*` 等保持原状 | 禁止纳入 git 提交、删除或覆盖 |

## 2. 新 Agent 接手标准动作（3 步）

1. **对齐真相（10 秒）**：依次读 [`AGENTS.md`](../../AGENTS.md) → [`current.json`](current.json) → 本文件 → 目标源码模块。
2. **明确修改层**：发行窗口 UI/链接/启动行为只改 `product/app/src-next/` 与 `product/app/src-tauri/`；`product/app/src/` 仅承载历史回归测试。
3. **收尾闭环**：按改动面跑 `npm test`、`cargo test --locked --lib`、`bash product/recon/run_offline.sh`，同步更新 `current.json`、本文件与最新里程碑日志。未经明确授权禁止 `install_app.sh install` 或改动 `~/.openlumind/` / `~/.lumind` / `~/.mrdayone/`。

## 3. 未销账与待用户决策项（严禁虚报已完成）

1. **人工/外部环境原生桌面 U5/U6 验收**：系统原生文件选择器点击、OS 拖放、通知中心授权弹窗、TCC 系统设置跳转、SSH 真实主机/钥匙串、OAuth 浏览器回调、在线扩展市场、mitmproxy（本机未装）、gopls（本机未装）、子 WKWebView 真机视觉遮挡与 WKWebView 跨进程锁；以及 `src-tauri` `cargo test --locked --lib`（主仓旧正式侧车新鲜度守卫拦截，需隔离副本跑）。
2. **工具契约与 P0-3 产品决策**：仍有 **18 部分 / 56 缺失**（`loadable=0`）；`Sidebar.tsx:913` 历史弹窗（`.session-dialog`）可按需补 `aria-modal="true"`；`task_create.scope` 待产品语义拍板（当前 fail-closed 拒绝）。
3. **Trusted Runtime Manifest 持久化（可选）**：三项 fail-closed 扫描增强（`4c6353f3`）与 `build_next_app.sh` 接入（`304fee95`）已完成并达成包内 0 阻断（规范见 [`independence-bundle-audit-enhancement.md`](../frontend-next/independence-bundle-audit-enhancement.md)）；如需常规 `build_next_app.sh` 直接产出 `--phase bundle` `rc=0`，可将 5 个 PyInstaller 成员 SHA-256 清单及 `.sha256` sidecar 落到受控非源码路径并通过 `OPENLUMIND_TRUSTED_RUNTIME_MANIFEST` 传入。
4. **干净副本 `rc=0` 打包细节（可选）**：含 `git.worktree` 的隔离包 `bc127c50` 已完成重编与冒烟；后续如需在 `/tmp` 副本里让 `build_next_app.sh` 自身直接 `rc=0`，需改用离线 `pnpm install`（避免 `cp -Rc` 软链触发 `symlink-outside-deps`）。
5. **待拍板与历史可选项**：`P1-2 permissionMode` 四档、`task_acceptance` 开关、`devices` 单机 4 项、`P1-5 assembly*/doc_reconcile`、`P2-1`、`P2-3`、记忆 M5/M6、[`doc_coverage_baseline.md`](doc_coverage_baseline.md)。

## 4. 活跃状态文档与历史归档入口

- **活跃状态**：[`current.json`](current.json)、[`构建与运行状态.md`](构建与运行状态.md)、[`复刻进度总览.md`](复刻进度总览.md)、[`session_log_2026-12-21_独立化收口_隔离包构建与扫描门禁全链对齐.md`](session_log_2026-12-21_独立化收口_隔离包构建与扫描门禁全链对齐.md)
- **审计与增强规范**：[`parity-gap-audit.md`](../frontend-next/parity-gap-audit.md)、[`independence-bundle-audit-enhancement.md`](../frontend-next/independence-bundle-audit-enhancement.md)
- **瘦身归档（2026-12-23）**：[`HANDOFF_pre_slim_2026-12-23.md`](../archive/status_snapshots/HANDOFF_pre_slim_2026-12-23.md)、[`current_pre_slim_2026-12-23.json`](../archive/status_snapshots/current_pre_slim_2026-12-23.json)
