# 多 Agent 协同交接看板（HANDOFF）

> **致任何新接入工作区的 Agent**：请在本看板 + [`current.json`](current.json) 用 10 秒对齐当前真相，**先确认下方“源码 vs 隔离包 vs 正式包”与“红线”，再开始动手**。
>
> **完整历史快照已归档**（2026-12-23 瘦身）：[`HANDOFF_pre_slim_2026-12-23.md`](../archive/status_snapshots/HANDOFF_pre_slim_2026-12-23.md)、[`current_pre_slim_2026-12-23.json`](../archive/status_snapshots/current_pre_slim_2026-12-23.json)。日常接手无需阅读归档区。

## 当前真相（2026-12-23，`feat/frontend-pure-source`）

**本轮优先读 [原版复刻方案与执行交接](../frontend-next/original-app-parity.md)、[R00 静态基准与入口清点表](../frontend-next/r00-baseline-inventory.md)、[R02 窗口壳层与双布局对照清点表](../frontend-next/r02-window-layout-inventory.md)、[R03 对话与智能体清点与验收表](../frontend-next/r03-chat-agent-inventory.md)、[R04 全设置逐字段清点与消费者矩阵](../frontend-next/r04-settings-inventory.md) 与 [R05 编辑与工具面板清点与验收表](../frontend-next/r05-editor-tools-inventory.md)。** 基准为本机 main `6dc2a70e`（14 份 `ol_*` / `ol-theme.css` Blob SHA 已核对）。日常正式版（`83258131…`）在本机 `~/Applications/` 与 `/Applications/` 未检出，成对截图仍缺，整机 UI 未验收。

- **已完成（R00 清点 + R01 源码/实测/`cae72887` + R04 + R02 + R03 + R05 编辑与工具面板修复，未重编隔离包）**
  - **R05 编辑与工具面板清点与 4 项修复（本轮，`5e9fdb57`）**：
    - 产出 [`r05-editor-tools-inventory.md`](../frontend-next/r05-editor-tools-inventory.md)（覆盖 `workspace`/`editor`/`search`/`git`/`terminal`/`debug`/`database`/`browser` 八大模块与 S02/S06/S09/S10/S11/S12；诚实登记 `DebugPanel` 无图形行号槽断点、外观列统一标「未执行」）。
    - **编辑器标签与路径联动**：拆出 `features/editor/EditorTabBar.tsx`（`EditorPanel.tsx` 降至 1141 行，`App.tsx` 1198 行未变动），补齐 HTML5 拖拽重排、`Alt+Shift+←/→` 键盘重排与中键关闭（脏文件仍弹窗）；`editorStore.ts` 新增 `reorderTab`、`syncPathRenamed`（保脏/防覆盖）、`syncPathDeleted`（仅关干净标签、严格保脏）与 `reloadCleanTabs`，经 `WorkspaceStore`/`SearchStore` 可选回调在 `bootstrap.ts` 接入。
    - **盘活终端死按钮与 IME 保护**：`TerminalPanel.tsx` 抽内部 `TerminalViewport`，盘活 `#termSplitBtn`（左右双栏分屏，单会话自动新建 PTY，关闭一侧退单栏不毁后台会话）与 `#termMaxBtn`（最大化/还原面板）；不劫持终端 `Escape`；统一在 `FileTreePanel.tsx`、`TerminalPanel.tsx`、`GitPanel.tsx`、`WorkbenchCanvas.tsx` 补齐 `isImeComposing` 守卫。
    - **测试与变异**：新增 `product/app/test/next-r05-editor-tools-parity.test.mjs`（8 项），15 文件定向 **127/127** 通过，隔离副本 **3/3** 变异捕获转红；**遵照用户要求未重编隔离包**（留存包仍为 `ffa4e6e8`）。
  - **R03 对话与智能体清点与 4 项修复（`b4835c05` / `1e9bdf10`）**：
    - 产出 [`r03-chat-agent-inventory.md`](../frontend-next/r03-chat-agent-inventory.md)（对照 `ol_chat_storage.js`/`ol_chat_media.js`/`ol_context_wave3.js`，S04/S05/S08 与双布局六格外观列统一标「未执行」）。
    - **根治拒绝写审批后重试 4 次弹窗缺陷**：拆出 `features/agent/toolCallProfile.ts`（`toolLoop.ts` 降至 864 行，保留 `toAgentToolCall` 与 `delete sanitized.mcpReadOnly`），新建 `features/agent/approvalDenialGuard.ts` 并接入 `toolLoop.ts` / `toolLoopTypes.ts`（带真实路径目标的被拒写操作与被拒命令不再重复弹窗，按跨轮连续拒绝轮数 `maxUserDenialsPerTurn` 默认 2 轮封顶，连续 2 轮全自动拒绝即熔断 `break`；不缓存批准、不拦截只读、同批不同目标逐次询问兼容 `E2` 7/7、不锁定无路径动态 MCP 工具兼容 `AW63` 复批）。
    - **3 处低风险对齐修复**：`attachments.ts` 在两处 `ctx.drawImage` 前补 `#ffffff` 白底填充（防透明 PNG 转 JPEG 变黑，对齐 `ol_chat_media.js`）；`ComposerOptions.tsx` 补齐 `!isImeComposing(event)` Esc 保护；`ToolCallCard.tsx` 区分「用户已拒绝审批：」与真实「安全门禁拦截：」，`ApprovalDialog.tsx` 新增 `formatApprovalGateReason` 展示中文原因（不修改原 `gateReason` 字段）。
    - **测试与变异**：新增 `product/app/test/next-r03-chat-agent-parity.test.mjs`（8 项），11 文件定向 **165/165** 通过，隔离副本 **3/3** 变异捕获转红；**遵照用户要求未重编隔离包**（留存包仍为 `ffa4e6e8`）。
  - **R04 细节收口与 R02 窗口双布局清点及跨工作区防串位修复（`2311a802` / `c5be491c`）**：
    - **R04 细节收口**：`AgentTab.tsx`/`chatOrchestrator.ts`/`settingsModel.ts` 与中英文词条统一 `voiceStyle` 为 4 档（含 `professional`）；`general.reset.detail` 中英文补齐「对话显示与自动恢复」3 项；`shared/i18n/store.ts` 新增并导出 `subscribeLocaleStorage` 并合入 `App.tsx` 既有卸载清理 `useEffect`（保持 `<=1200` 行上限，零回写）。
    - **R02 推进**：产出 [`r02-window-layout-inventory.md`](../frontend-next/r02-window-layout-inventory.md)（S01–S03 外观列标「未执行」）；`editorStore.ts` 新增 `isPathInsideRoot` 与 `pruneWorkspaceTabs` 并接入 `bootstrap.ts` 工作区切换订阅，解决 `ffa4e6e8` 实测发现的 `sum-desktop`→`sum-ide` 编辑器残留旧项目标签问题（只关闭旧工作区干净标签，严格保留脏标签/外部文件/子目录标签）。
    - **测试与变异**：扩充 `product/app/test/next-r04-settings-parity.test.mjs`（13 项）并新增 `product/app/test/next-r02-layout-parity.test.mjs`（8 项），联合 **21/21** 通过，隔离副本 **3/3** 变异捕获转红；**遵照用户要求未重编隔离包**（现有留存包仍为 `ffa4e6e8`）。
  - **R04 全设置逐字段清点与多窗口同步修复（`8fefcd29` / `d76c74d2`）**：已产出 [`r04-settings-inventory.md`](../frontend-next/r04-settings-inventory.md)，完整清点全部 **20 个已注册设置页签** + `QuickSettings.tsx`（含 46 处诚实只读缺口、6 项隐藏保留项、3 项历史遗留未消费代理字段，全页零可见会员入口）。修复两处真实同步缺陷：`generalPreferences.ts` 补齐 `openlumind.general.v1`/`openlumind.ui-zoom` 跨窗口 `storage` 监听（零回写、`dispose()` 解绑）；`settingsPrefs.ts` 新增 `subscribeSecuritySettings` 并接入 `AgentTab.tsx`/`SecurityTab.tsx` 实现同窗口与跨窗口同步且 `AgentTab` 补齐 `securityPort?.onChange?.(next)`。前轮定向 7 文件 **68/68** 通过，隔离副本 3/3 变异捕获转红。
  - **R00 静态清单**：已产出 [`r00-baseline-inventory.md`](../frontend-next/r00-baseline-inventory.md)（14 份参照文件 Blob SHA、44 条菜单动作、20 个设置入口与 M01–M09 实测状态）。
  - **R01 隔离包 `ffa4e6e8`（由 `eb64ae5e` 构建，留存于 `product/app/target-next/parity-20261223-ffa4e6e8/OpenLumind Next.app`）**：`Authority=Lumind Local Signing` 严格验签通过，Brotli 资产 5/5 命中 R01 标记；隔离 `TEST_HOME` 实测通过冒烟（`managed=true`、`tools=92`、`chunks=510`、未授权 `401`）、顶栏显隐/返回/「还没添加」徽章、独立版直连提示、空密钥拉取与真实「测试调用」通过、整家倍率 `1.5` 写入与清空、网关 400 拒绝零幽灵、整组删除内联确认与激活模型自动回退、Desktop 三格（Ask/Plan 只读 + Agent 拒绝零副作用后批准修复，独立 `node --test` **3/3**）、IDE 三格（独立中文名 `custom:model-4ac11017`，Ask/Plan 只读 + Agent 批准修复，独立 `node --test` **3/3**）、冷重启恢复无重放且已删分组未复活。
  - **真机捕获缺陷并源码修复（`cae72887`，遵照用户要求未二次重编）**：`ffa4e6e8` 实测带虚拟密钥保存时触发 `[IPC:secret_vault_set] SECRET_VAULT_BAD_NAME: ol_model_custom:model-ab8ce220`（`buildCredentialRef` 允许 `:`, `.`, `-` 且未限长 64 字节）。`cae72887` 已对齐 Rust `secret_vault.rs:155-170` 新增 `isValidVaultSecretName` 与 `ol_model_<cleaned>_<8hex>`、`deleteSecret` 非法旧名跳过与 `SECRET_VAULT_UNKNOWN` 幂等、编辑旧非法名自动迁移、新建模型凭据库失败回滚网关；定向 5 文件 **58/58** 与 2 项隔离变异 **2/2** 捕获转红。
- **未完成**　日常正式版成对截图、全设置逐字段实效、`/api/byo/price-table` 价目表与抽屉、官方订阅与网关七页决策、将 **`cae72887` + R04 + R02（`2311a802`）+ R03（`b4835c05`）+ R05（`5e9fdb57`）** 共 5 批源码修复纳入下次集中打包后统一真机复验（带密钥保存/跨源清密钥、多窗口同步、跨工作区标签清理、拒绝写审批防骚扰、标签拖拽/路径联动、终端分屏与最大化）；此前 `ffa4e6e8` 观察到的两项体验问题（「切换工作区后编辑器保留上一项目标签」与「Desktop 拒绝写审批后模型继续尝试 4 次审批才停」）均已在源码层修复并待新包真机复验。
- **阻断**　`ffa4e6e8`（与此前 `73c4aaa6`）本机签名通过，`--phase source` 此前 0 阻断 PASS，`--phase bundle` 退出 1（24 阻断 = 22 项既有 PyInstaller 运行时 + 2 项 `lumind-ide` `@0x1afc68` ARM64 `bl 944f646d` 小端 `6d644f` 误报碰撞）；R03 轮次在主仓跑 `--phase source` 报 76 blocking（70 项既有 `automation-framework/target/debug/` 构建产物 + 6 项 `active`，本次未改规则文件、未逐条展开 `--json`）。另 `ffa4e6e8` 不含 `cae72887`、R04、R02、R03 与 R05 修复。保留门禁，详见[里程碑第 14–18 节](session_log_2026-12-21_独立化收口_隔离包构建与扫描门禁全链对齐.md)。
- **回归（本轮 `5e9fdb57` 实跑）**　15 文件定向回归（含 `next-r05-editor-tools-parity` 8、`editor-lsp-dap`、`workspace-store`、`search-workflow-tools`、`terminal-runtime`、`desktop-terminal-toggle`、`git-browser-bridge`、`db-workbench-*`、`p5-database`、`p4-lsp-git`、`ui-p2-fixes`、`next-ui-phase3`、`next-lazy-chunks`、`ui7d-workbench`）**127/127 通过**；隔离变异 **3/3 捕获转红**（前轮 R03 165/165 与 3/3 变异、R04+R02 21/21 与 3/3 变异、R01+`secret_vault` 58/58 与 5/5 变异）；`typecheck:next` **0 错误**、`verify:ipc` **557/557**、`verify:arch` **371 文件 0 违规**、`build:next`（`1.09s`，`main-DmZF8B4d.js`、`EditorPanel-CMbYPpOd.js`、`TerminalPanel-C2x7GBq7.js`、`GitPanel-Cb67LvQm.js`、`ModelDialog-C8z0Nnbl.js`）+ `verify-next-build` **OK**；全量 `npm test` **375 文件 / 5365 项 / 163 suites：5364 通过 / 0 失败 / 1 预期跳过（55.9s）**；离线门禁 **105 文件 / 1074 Python + 19 Node = 1093/1093 ALL GREEN**；`test_doc_links` **3/3**、`test_status_consistency` **2/2**、`test_repo_hygiene` **3/3**；`build_next_app.sh --dry-run` 通过；`next_acceptance.txt` 仍为 `pending`。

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
| **分支与远端** | `feat/frontend-pure-source` 本地已提交源码 `eb64ae5e`、`cae72887`、`8fefcd29`、`d76c74d2`、`2311a802`、`c5be491c`、`b4835c05`、`1e9bdf10` 及本轮 `5e9fdb57` 与交接文档；跟踪引用仍为 `bb9be30c`，未推送 | 分支交付按 [07 分支提交与交付流程](../development/07_分支提交与交付流程.md) 执行 |
| **正式已装包** | 记录值 `83258131…`（2026-12-23 本机 `~/Applications/` 未检出） | 严禁未经用户明确指令执行 `install_app.sh install` |
| **隔离验证包** | 本轮未重编；留存 `ffa4e6e8`（源自 `eb64ae5e`），此前 `73c4aaa6`，默认旧包 `b6752198` | 分开保留；`ffa4e6e8` 不含 `cae72887`、R04、R02、R03 与 R05 修复，包扫描未通过，仅用临时 HOME |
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
