# 多 Agent 协同交接看板（HANDOFF）

> **致任何新接入工作区的 Agent**：请在本看板 + [`current.json`](current.json) 用 10 秒对齐当前真相，**先确认下方“源码 vs 隔离包 vs 正式包”与“红线”，再开始动手**。
>
> **完整历史快照已归档**（2026-12-23 瘦身）：[`HANDOFF_pre_slim_2026-12-23.md`](../archive/status_snapshots/HANDOFF_pre_slim_2026-12-23.md)、[`current_pre_slim_2026-12-23.json`](../archive/status_snapshots/current_pre_slim_2026-12-23.json)。日常接手无需阅读归档区。

## 当前真相（2026-12-23，`feat/frontend-pure-source`）

**本轮优先读 [原版复刻方案与执行交接](../frontend-next/original-app-parity.md)。** 先做 R00 原版清点和 R01 模型补差。基准为本机 main `6dc2a70e`，GitHub main 模型弹窗 blob 已核对。日常正式版同屏截图仍缺，整机 UI 未验收。

- **已完成**　模型管理与回归测试已本地提交为 `30c74251`，含新增 `ModelPages.tsx` 和 `customModels.css`。旧中文 ID、对话下空密钥拉取和新增、编辑器手填中文名称均已在签名桌面包实测。两种布局分别测 Ask、Plan、Agent，Agent 各自完成求和修复和根目录测试 1 通过、0 失败。公开搜索得到 10 条，1/5 来源返回。实例已退出。
- **未完成**　原版成对截图、全设置逐字段实效、我的中转整组编辑、官方订阅可见性与能力、网关七页及价格抽屉等。详见 M01–M09 和 S01–S18。
- **阻断**　本轮实测副本 `product/app/target-next/parity-20261223-73c4aaa6/OpenLumind Next.app` 本机签名通过，包内扫描 2 项阻断，均指向 ARM64 分支指令字节。保留门禁。详细复现见[里程碑第 13 节](session_log_2026-12-21_独立化收口_隔离包构建与扫描门禁全链对齐.md)。
- **回归**　`npm test` 5315 通过、0 失败、1 跳过。隔离副本 `verify:next` 与 `build:next` 通过，IPC 557/557，架构 368 文件 0 违规，静态业务 IPC 270/557。离线门禁 1093/1093 通过。旧工具与 Rust 数字仅供追溯。

### 此前快照（默认路径旧包，以下记录不包含本轮改动）

- **源码主线**　已完成纯源码 Next 构建链切换（`src-next` → `dist-next`）、UI U1–U5 与审核 P1–P3 修复、N04 聊天入口预登记、独立 Chromium 基线、U0 第一/二批对照及修复、会话自动恢复、启动默认会话首次命名防误关、`list_dir(".")` 修复、关闭输入框自动更正、门禁补测续跑分段（`7adcf740`）、状态文档归档瘦身（`8dd9f317`）、**`git(action="worktree")` 工具全链打通（`cc96f8f1`）**、独立性扫描三项 fail-closed 增强（`4c6353f3`）与 `build_next_app.sh` 接入（`304fee95`）、**`terminal.send` 的 `keys` 编码与 `browser` 18 项新增动作（`41b676a8`/`5598c6e0`/`2eac6307`，共接通 38 个目录动作）**、**`search` 的 `glob`/`context` 全链打通（`954a2ccb`）**、**`worktree`/`probe_env`/`download_file` 接通（`0bab4b7e`）**、**`QuickOpenDialog` 与 `Sidebar` 历史弹窗补 `aria-modal="true"`（`4d58970c`/`811af5e0`）**、**`extraCatalogTools.ts` 批量接通 6 个高频工具（`dbeeb324`，`92 = 23/19/50`）**，以及 **`extraCatalogToolsPart2.ts` 第二批接通 6 个现成 Rust IPC 工具（`db_query`/`openapi_parser` 为 `complete`，`http_request`/`live`/`scaffold`/`push_notification` 为 `partial`；工具契约跃升至 `92 = 25/23/44`，已接通 48/92 = 52.2%，首次过半）**。
- **此前验证**　`typecheck:next` **0 错误**；`verify:ipc` **557/557**；`verify:arch` **367 文件 0 违规**（`desktopToolDispatch.ts` `1199/1200` 行）；`build:next`（`1.07s`）+ `verify-next-build` OK（`main-pRFJpl1b.js`）；`audit-E2`/`E63`/`AL`/`R`/`AF` 全绿；全量 `npm test` **5313 项：5310 通过 / 2 项旧断言（`audit-R-integration`，已修复并单文件复跑 25/25 通过）/ 1 预期跳过**；`src-tauri` 隔离副本 **1025/1025**（`1024/1/27 ignored` + 1 非 `/tmp` 复验 OK）；`automation-framework` Rust 单测 **95/0/13 ignored**；`verify-next-independence.test.mjs` **40/40**；正式门禁 **`rc=6`（`pending`）**。
- **静态覆盖口径**　静态业务 IPC **`242/557`（43.4%）**；工具契约 **`92 = 25 完整 / 23 部分 / 44 缺失`（`loadable=0`）**（较 `dbeeb324` 的 `23/19/50`：`complete` +2、`partial` +4、`missing` -6）。
- **此前隔离验证包（已含 `7adcf740`、`git.worktree`、`terminal.keys`、`browser` 18 项、`search.glob`/`context`、`worktree`/`probe_env`/`download_file`、`QuickOpenDialog`/`Sidebar` `aria-modal` 与两批共 12 项 `extraCatalogTools`，基于 `130ec439` 重编）**　`/Users/luobinger/projects/10.openlumind/product/app/target-next/release/bundle/macos/OpenLumind Next.app`（`ai.openlumind.next`，`openlumind-next`，`1.2.0`，`Authority=Lumind Local Signing`，`codesign --verify --deep --strict` 通过）。
  - `lumind-ide` **`b675219866b9c77e…`**（旧 `3203f9dd…` 备份于 `product/app/target-next/backups/pre-ec12-20261223/`，更早 `9e0988a6…` 备份于 `pre-wpd-20261223/`、`8b5bb837…` 备份于 `pre-bdom6-20261223/`、`1ac31dd8…` 备份于 `pre-search-glob-20261223/`、`bc127c50…` 备份于 `pre-5598c6e0-20261223/`、`215d7f7e…` 备份于 `pre-gitwt-20261223/`、`5858c1fb…` 备份于 `pre-7adcf740-20261223/`）；`openlumind-brain` `de58adc2…`（`track=next`、`files=1458`、`tools=92`、`skills=116`、`chunks=510`）；`automation-server` `b62d37fb…`；`openlumind-browser-host` `de162968…`；Brotli 解压 `tauri-codegen-assets/9eac1790….js`（`2078923 B`）已确认 **12/12** 命中 `package_search`/`developer_community_search`/`notebook_edit`/`create_project`/`http_request`/`db_query`/`openapi_parser`/`push_notification`/`session-dialog`/`aria-modal`/`scaffold_game`/`live_environment`。
  - **隔离冒烟 PASS**（临时 `TEST_HOME`，已清理）：poll 3（~1.5s）拉起托管网关（`/health` ok，`tools=92`、`chunks=510`、`managed=true`），未授权 `/api/models`、`/v1/models` 与 `/api/knowledge/search` 均 `401`，`SIGTERM` poll 2（~1.0s）优雅退出释放 `18787`。
  - **主仓口径复扫（`lumind-ide` 与 `automation-server` 均为 0 阻断）**：`missingCoverage=0`、`partialCoverage=20`、`compressed-verified-asset=2`、`third-party-static-dict=2`、`guard-denylist=49`、`exact-exemption=6`、`dev-dependency=6`；阻断共 98 项 = **6 项主仓 `.DS_Store` + 22 项既有 PyInstaller 运行时（11×2 份，未传 `--trusted-runtime-manifest`） + 70 项 `automation-framework/target/debug/` 构建中间产物**（不进安装包）。源码阶段 `--phase source` **0 阻断 PASS**；未放宽 `rules-v3.json` 或扫描规则。
- **正式已装包（严禁擅自重装）**　记录为 2026-12-19 回滚后的正式版 `lumind-ide` **`83258131…`**（`8325813198a5f13af40cc05024e4cf5b9c4ec0e56d51bca19e25bcbcdaddee4f`）；2026-12-23 本机 `~/Applications/` 下未检出。`product/scripts/next_acceptance.txt` 仍为 **`pending`**。

## 1. 当前工作区即时状态（Snapshot）

| 维度 | 当前真相 | 说明 |
| :--- | :--- | :--- |
| **分支与远端** | `feat/frontend-pure-source` 本地已提交源码 `30c74251` 与后续交接文档。本机跟踪引用仍为 `bb9be30c`，未推送 | 分支交付按 [07 分支提交与交付流程](../development/07_分支提交与交付流程.md) 执行 |
| **正式已装包** | 记录值 `83258131…`（2026-12-23 本机 `~/Applications/` 未检出） | 严禁未经用户明确指令执行 `install_app.sh install` |
| **隔离验证包** | 本轮实测 `73c4aaa6`，默认旧包 `b6752198` | 两个目录分开保留，本轮包扫描未通过，只用临时 HOME |
| **验收门禁** | `product/scripts/next_acceptance.txt` = **`pending`**（正式入口拒绝 `rc=6`） | 真机 U5/U6 闭环与用户确认完成前严禁放行 |
| **本地保留文件** | `reverse-engineering/`、`.zcode-site.json`、`website/tutorial/*` 等保持原状 | 禁止纳入 git 提交、删除或覆盖 |

## 2. 新 Agent 接手标准动作（3 步）

1. **对齐真相（10 秒）**：依次读 [`AGENTS.md`](../../AGENTS.md) → [`current.json`](current.json) → 本文件 → 目标源码模块。
2. **明确修改层**：发行窗口 UI/链接/启动行为只改 `product/app/src-next/` 与 `product/app/src-tauri/`；`product/app/src/` 仅承载历史回归测试。
3. **收尾闭环**：按改动面跑 `npm test`、`cargo test --locked --lib`、`bash product/recon/run_offline.sh`，同步更新 `current.json`、本文件与最新里程碑日志。未经明确授权禁止 `install_app.sh install` 或改动 `~/.openlumind/` / `~/.lumind` / `~/.mrdayone/`。

## 3. 未销账与待用户决策项（严禁虚报已完成）

1. **人工/外部环境原生桌面 U5/U6 验收**：系统原生文件选择器点击、OS 拖放、通知中心授权弹窗、TCC 系统设置跳转、SSH 真实主机/钥匙串、OAuth 浏览器回调、在线扩展市场、mitmproxy（本机未装）、gopls（本机未装）、子 WKWebView 真机视觉遮挡与 WKWebView 跨进程锁；以及 `src-tauri` `cargo test --locked --lib`（主仓旧正式侧车新鲜度守卫拦截，需隔离副本跑）。
2. **工具契约与 P0-3 产品决策**：仍有 **23 部分 / 44 缺失**（`loadable=0`；下一批候选需注意 `openlumind_compat.rs` 里的 `capture_*` 为 stub 严禁接入，可评估 `find_symbol`、`package_source`、`view_image`、`sessions`、`visualize`、`app`）；`task_create.scope` 待产品语义拍板（当前 fail-closed 拒绝）。
3. **Trusted Runtime Manifest 持久化（可选）**：三项 fail-closed 扫描增强（`4c6353f3`）与 `build_next_app.sh` 接入（`304fee95`）已完成并达成包内 0 阻断（规范见 [`independence-bundle-audit-enhancement.md`](../frontend-next/independence-bundle-audit-enhancement.md)）；如需常规 `build_next_app.sh` 直接产出 `--phase bundle` `rc=0`，可将 5 个 PyInstaller 成员 SHA-256 清单及 `.sha256` sidecar 落到受控非源码路径并通过 `OPENLUMIND_TRUSTED_RUNTIME_MANIFEST` 传入。
4. **干净副本 `rc=0` 打包细节（可选）**：含 `git.worktree` 的隔离包 `bc127c50` 已完成重编与冒烟；后续如需在 `/tmp` 副本里让 `build_next_app.sh` 自身直接 `rc=0`，需改用离线 `pnpm install`（避免 `cp -Rc` 软链触发 `symlink-outside-deps`）。
5. **待拍板与历史可选项**：`P1-2 permissionMode` 四档、`task_acceptance` 开关、`devices` 单机 4 项、`P1-5 assembly*/doc_reconcile`、`P2-1`、`P2-3`、记忆 M5/M6、[`doc_coverage_baseline.md`](doc_coverage_baseline.md)。

## 4. 活跃状态文档与历史归档入口

- **活跃状态**：[`current.json`](current.json)、[`构建与运行状态.md`](构建与运行状态.md)、[`复刻进度总览.md`](复刻进度总览.md)、[`session_log_2026-12-21_独立化收口_隔离包构建与扫描门禁全链对齐.md`](session_log_2026-12-21_独立化收口_隔离包构建与扫描门禁全链对齐.md)
- **审计与增强规范**：[`parity-gap-audit.md`](../frontend-next/parity-gap-audit.md)、[`independence-bundle-audit-enhancement.md`](../frontend-next/independence-bundle-audit-enhancement.md)
- **瘦身归档（2026-12-23）**：[`HANDOFF_pre_slim_2026-12-23.md`](../archive/status_snapshots/HANDOFF_pre_slim_2026-12-23.md)、[`current_pre_slim_2026-12-23.json`](../archive/status_snapshots/current_pre_slim_2026-12-23.json)
