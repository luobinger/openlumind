## 最新交接补充（2026-12-24，5b50fbbd 实机 A3 通过 + 658815bf 修复并重编启动）

- **5b50fbbd 实机结论**：
  - **A3 MCP 配置无损编辑实机真往返 ✅ PASS**：磁盘 `mcp.json`（0600）与 `.bak` 完整保留 `$schema`、`meta`（含嵌套数组）、`servers` 键名（未被改成 `mcpServers`）、`alpha` 的 `timeout`/`__openlumind`/`extra`、`bridged` 的原始 `stdio npx -y -- mcp-remote ...` + `vendorMeta`、`malformedKeep`，`disabled` 精准从 `["zeta","alpha"]` 变为 `["zeta"]`（证据归档于 `parity-20261224-a3a4-5b50fbbd/evidence/mcp-{before,after}-ui-toggle.json`）。
  - **检出并已在 `658815bf` 修复两处真实缺陷**：(1) `modelStore.ts` 用裸 `json.includes(rawSecret)` 导致短/同名本地占位密钥（如 `magpie`/`v1`）误报 `ADR-003 violation`，且先 `setState` 后持久化报错未回滚内存导致重试生成 `-2` 重复幽灵模型（改为结构禁键 + 非公开字段/高置信度密钥值检查，且先校验持久化再提交内存状态、失败回滚新建凭据）；(2) `McpSettingsView.tsx` 重复在顶部横幅和卡片内铺开同一段长堆栈（顶部去重，卡片内限高 `max-h-28` 可滚等宽保留原文）。
- **新签名隔离候选**：`product/app/target-next/parity-20261224-a3a4-658815bf/OpenLumind Next.app`（`lumind-ide` `cb1c14a8…`、`automation-server` `54c92703…`、`openlumind-brain` `a7253e17…`、`openlumind-browser-host` `88c9e5d3…`，`Authority=Lumind Local Signing`、`phase=bundle` **0 blocking / 87 non-blocking / 6 exempted**，Brotli 资产命中 `xoxb-=1` / `max-h-28=11` / `activeModelId=24`）。
- **当前已启动隔离窗口**：已验收完毕并干净停机释放 `18787`（`pid_alive=false`、`occupied_ports=[]`、`real_home_unchanged=true`）。
- **`658815bf` 全面实测结果（全部归档于 `parity-20261224-a3a4-658815bf/evidence/`，17 项 `SHA256SUMS.txt`）**：
  - **全量工程回归（串行）**：`npm test` **5616 通过 / 0 失败 / 1 跳过**（170 suites，61.5s）；`src-tauri` **1107 通过 / 0 失败 / 27 忽略**；`automation-framework` **95 通过 / 0 失败 / 13 忽略**；`run_offline.sh` **1093/1093 ALL GREEN**。
  - **实机回归**：短密钥 `magpie` 真实键盘输入保存无 `ADR-003` 误报、模型菜单唯一 `1.0M` 无重复；A3 `mcp.json`（0600）启用及冷重启后无损、`MODULE_NOT_FOUND` 在 AX 中仅出现 1 次。
  - **真实模型双布局全流程**：Desktop（`sum-desktop`）Ask/Plan 只读 `files_equal=true`、Agent 拒批 2 次熔断零写入、批准 3 次独立 `node --test` **3/0**；IDE（`sum-ide`）Ask/Plan 只读 `files_equal=true`、Agent 拒批 1 次零写入、批准 2 次独立 `node --test` **3/0**（两边测试文件与哨兵文件均未改动）。
  - **冷重启核验**：`restart-compare.json` 仅 `webkit_storage` 不同（业务 `sessions`/`transcripts`/`state`/`files_equal` 全一致），重启后 Ask `5` 且 `files_equal=true`，`mcp.json` 仍无损。
  - **非阻断微小观察**：关闭设置按钮 `AXHelp` 重复 `(Esc) (Esc)`；从 `sum-desktop` 切到 `sum-ide` 后右侧助手栏保留前项目会话直到新建会话；智能体首页像素小人与问候语间距略宽。
- **待验收**：真人 UI 体验与 P0-6 审批弹窗最终签收、A4 Replay 附件实机 UI 复验、Workflow/`test_flow` 同包复验（含 >5MB 基准回归）、以及 R08 其余深层面板对照。`product/scripts/next_acceptance.txt` 仍为 `pending`，未重装正式包。

## 前一轮交接补充（2026-12-24，5b50fbbd 提交 + 新签名隔离候选 parity-20261224-a3a4-5b50fbbd）

- **代码提交**：已将 A3/A4 修复、回归测试与状态同步提交至本地 `feat/frontend-pure-source` 为 `5b50fbbd`（`fix(next): lossless MCP config patching (A3) and replay attachment/tool integrity (A4)`，未推送远端）。
- **新签名隔离候选（干净 worktree 全链重编）**：`product/app/target-next/parity-20261224-a3a4-5b50fbbd/OpenLumind Next.app`（`79M`、`ai.openlumind.next`、`1.2.0`、`Authority=Lumind Local Signing`、`codesign --verify --deep --strict` 通过；临时 worktree 已清理）。
  - 四 `arm64` 二进制 SHA-256：`lumind-ide` `6ae9b845…`、`automation-server` `9fc66b3a…`、`openlumind-brain` `ddb8ec5f…`、`openlumind-browser-host` `307dcbc2…`。
  - 资源核验：`track=next`、`resource_version=465f2e8f…`、`files=1458`、`tools=92`、`skills=116`、`chunks=510`；`browser-host --check-extension` 通过。
  - 独立性扫描：`phase=source` **PASS（0 blocking）**；`phase=bundle` **PASS（0 blocking、87 non-blocking、6 exempted、0 broken symlinks）**（规则 `44b661ec…` 未改，受信运行时清单 `4f0e8e86…`）。
  - Brotli 嵌入资产复核（333 个 JS）：`MCP_CONFIG_UNSUPPORTED_STRUCTURE`、`顶层不是 JSON 对象`、`disabled 字段不是数组` **3/3** 命中 `f542294499a3230b3a8572d1047183b7e020edff18375b840e4d490789284091.js`。
  - 隔离冷启动冒烟：**PASS**（独立 `HOME`，`poll=3 (~1.5s)` `/health` `ok` / `managed=true` / `tools=92` / `knowledge_chunks=510`，未授权 `/api/models`、`/v1/models`、`/api/knowledge/search` 均 `HTTP 401`，`SIGTERM` `poll=2 (~1.0s)` 退出释放 `18787`，真实 `HOME` 无变化）。
- **待同包实机复验与真人签收**：使用 `parity-20261224-a3a4-5b50fbbd` 完成真实模型双布局全流程、MCP/Replay 实机 UI 往返、Workflow/`test_flow`（含 >5MB 基准回归）、以及真人 UI / P0-6 审批签收。`product/scripts/next_acceptance.txt` 仍为 `pending`，未重装正式包。

## 前一轮交接补充（2026-12-24，版本同步 + A3 MCP 无损编辑 & A4 Replay 附件修复）

- **状态同步（01）**：`feat/frontend-pure-source` 当前 HEAD 为 `40279484`（领先本地 `origin/feat/frontend-pure-source` 21 笔，未推送），已包含 `c6d1f01f`、`eeedf57c`、`bcc151ab`、`43e4c999` 与 `40279484`（非商业 1:1 UI 复刻、演示工作区与网关凭据库）。对应隔离验证包 `product/app/target-next/parity-20261224-ui1to1-v4/OpenLumind Next.app`（`lumind-ide` `55635a00…`、`automation-server` `99567210…`、`openlumind-brain` `8552336a…`、`openlumind-browser-host` `6cf5640b…`，`codesign --verify --deep --strict` 通过，`evidence/SHA256SUMS.txt` 18/18 OK，不含本轮工作树 A3/A4 修复）。
- **A3 MCP 配置无损编辑（工作树未提交）**：
  - `product/app/src-tauri/src/mcp.rs`：`McpUserConfig` 新增 `document: Option<Value>`，由单次读快照解析产出 `document`/`servers`/`disabled`/`parse_error`（非对象合法 JSON 也透传供前端 fail-closed，损坏 JSON 保持 `document=None` + `parse_error`）；保护写入改用 `serde_json::to_string_pretty` 保留可读格式；`disabled_subtree`/`servers_subtree`/`config_parse_error` 标记 `#[cfg(test)]` 消除死代码告警。已重跑 `gen-ipc-contracts.mjs` 更新 `types.generated.ts`。
  - `product/app/src-next/features/mcp/mcpConfig.ts` 与 `mcpStoreConfig.ts`：新增 `cloneMcpBaseDocument`、`resolveMcpServersKey`、`readRawMcpDisabled`、`patchMcpServerEntry`、`serializeMcpDocument`；`upsert`/`remove`/`setServerEnabled` 改为基于原始文档局部无损 patch，保留顶层未知字段、`servers` vs `mcpServers` 键名、其他服务（含桥接型 `stdio npx mcp-remote` 与非对象异常项）、目标服务未知元数据及 `disabled` 其他条目原顺序；顶层非对象、服务表非对象或 `disabled` 非数组时（非 `force`）fail-closed 拒写。
  - `product/app/src-next/features/agent/priorityToolHandlers.ts`：`handleMcpServerConfigTool` 同样改为基于 `current.document` 无损 patch，覆写已有服务保留未知字段与 `__openlumind` 扩展子字段，切换 `command`/`url` 清理互斥字段，结构异常返回 `MCP_CONFIG_UNSUPPORTED_STRUCTURE` 且零写入。
- **A4 Replay 附件与工具调用完整性（工作树未提交）**：
  - `product/app/src-next/features/chat/engine/replayEngine.ts`：新增 `TranscriptEvent.attachments`、`ReplayedMessage.attachments`、`ReplayedToolCall.errors`；合并组内按事件顺序浅拷贝保留所有助手（及用户）附件（同名不同内容、同名同 `id` 均不去重），严格遵守 `isProtectedMessage`/`isHidden` 边界。
  - `product/app/src-next/app/sessionHistory.ts`：`replaySessionHistory` 改由 `item.attachments` 恢复组内全部附件；多条助手消息合并组不再被锚点空 `toolCalls: []` 覆盖，并保留工具失败状态（`failed`）与单次回执。
- **N5 深链静态复核**：确认 `confidential::deep_link_take` 在 `src-next` 中仅声明于 `core/ipc/domains/ai.ts`，尚无业务消费点（待按产品范围决定是否接入）。
- **本轮实测验证**：
  - `next-a3-a4-mcp-replay-integrity.test.mjs` **8/8** 通过；定向回归（含 R06 MCP、Replay、`audit-E2`、`plan-mode` 等）除新文件首次缺 `tsx` 注册外全部通过，修复后 `next-a3-a4` **8/8**、**3/3** 变异验证捕获并字节还原。
  - Rust：`cargo test --locked --lib mcp::` **103 passed / 0 failed / 3 ignored**。
  - 门禁：`typecheck:next` 0 错误、`verify:ipc` **559/559**、`verify:arch` **422 文件 0 违规**、`build:next`（`main-DEXJn08Z.js`）+ `verify-next-build` OK、`audit-next-ipc` **276/559（49.4%）**、`tool-contract-report` **92 = 25/25/42**、`git diff --check` 通过。
  - 全量 `npm test`（与 `run_offline.sh` 并行）：**5612 通过 / 1 失败 / 1 跳过**（`ui7-interaction.test.mjs:203` 390px 4s 超时，单独复跑 **11/11** 通过）；`run_offline.sh` **105 文件 / 1093/1093 ALL GREEN**。
- **待继续推进**：`ui1to1-v4` 真人体验验收（及 P0-6 签收）、提交本轮 A3/A4 修复后重编下一隔离候选，在同一候选上复验真实模型双布局全流程、Workflow/`test_flow`（含 >5MB 基准回归）、MCP/Replay 实机及原生窗口/多窗口异常恢复（N1–N7）。`product/scripts/next_acceptance.txt` 仍为 `pending`，未重装正式包。

## 前一轮交接补充（2026-12-24，UI 1:1 复刻与第一阶段收尾）

- **第一阶段已完成**：截图基准 >5 MiB 读取改走工作区内二进制读取（Retina 13.9 MB 实机基准保存与覆盖实测成功，不回读失败）；`build_next_app.sh` 修复 `pwd -P` 与增量 `tauri-codegen-assets` 传递，通过包扫描 0 阻断；Linux 独立虚拟机实测 bwrap 沙箱（允许写/越界拦截/断网/不可信启动器/缺失启动器/强杀重启恢复），检出并修复**跨根硬链接越界写入**（启动前检查项目可写范围硬链接别名，修复前后同一 VM 证据保留）。
- **代码提交**：`c6d1f01f`（运行时/沙箱/journal 证据）、`eeedf57c`（构建脚本）、`bcc151ab`（工作流/测试流/审批前端与测试）已提交至本地 `feat/frontend-pure-source`（未推送）。UI 复刻改动待本轮实机对照后提交。
- **最新 UI 方向（ADR-010）**：用户拍板以 `main@6dc2a70e` 实机构建窗口为唯一基准 **1:1 复刻所有非商业 UI**（含首启布局选择、双布局、顶栏/左栏/文件树/编辑器标签、16 个非商业设置页悬浮卡片、自定义模型四页弹窗与品牌 SVG、选择模型下拉、智能体会话侧栏与衬线问候输入区、审批弹窗中性外观）；**账号、官方订阅、账单、广告、用量、Ultra 会员一律不要**。早期青绿 `#0ac8a1` 设计不再作为 UI 准绳，主色改为实测中性黑白灰。
- **演示工作区与自定义模型修复（2026-12-24）**：
  - 首启卡片改用原版真实界面 WebP 截图（替换早期灰色线条占位）。
  - 桌面「载入演示项目看看效果」改为写入 `openlumind.demoWorkspaceMode.v1` 并重载进纯内存工作区/编辑器端口（`demoStorage.ts` 隔离最近工作区与上次会话记忆），「退出演示模式」清除标记与历史 `/preview/*` 残留记录后重载回真实空态，彻底消除 `/preview/aurora-site` 只读磁盘报错；演示对话补齐「任务计划」折叠卡并禁用磁盘 `WorkflowRecovery` 误报。
  - 自定义模型报错根因是 Next `ModelStore` 在网关已成功写入 0600 文件凭据库（`FileVault`）后，又额外调用 `secret_vault_set` 写系统钥匙串触发 ACL 授权拒绝。已改为 Tauri 下 `useGatewayCredentialVault: true`，上游密钥统一由网关 0600 文件库保存/回收，前端缓存只存脱敏快照（ADR-010 补充节）。
- **回归**：前端 `npm test` **5602 项（5601 通过 / 0 失败 / 1 跳过）**；`typecheck:next`、`verify:ipc` 559/559、`verify:arch` 418 文件 0 违规、`build:next` 与 `verify-next-build` 均通过（ModelDialog 与 ModelManagementSettingsPage 独立懒加载 chunk）；`run_offline.sh` **1093/1093 ALL GREEN**。`next_acceptance.txt` 仍为 `pending`，未安装正式包。
- **待 lumind 亲自验收**：原生隔离候选打开后的首屏、IDE、设置、模型弹窗和审批弹窗体验（P0-6 真人签收可一并完成），以及 R08 剩余深层面板（Git/调试/终端右键菜单与设置滚动下方字段）像素对照。

---

# 多 Agent 协同交接看板（HANDOFF）

> **致任何新接入工作区的 Agent**：请在本看板 + [`current.json`](current.json) 用 10 秒对齐当前真相，**先确认下方“源码 vs 隔离包 vs 正式包”与“红线”，再开始动手**。
>
> **完整历史快照已归档**（2026-12-23 瘦身）：[`HANDOFF_pre_slim_2026-12-23.md`](../archive/status_snapshots/HANDOFF_pre_slim_2026-12-23.md)、[`current_pre_slim_2026-12-23.json`](../archive/status_snapshots/current_pre_slim_2026-12-23.json)。日常接手无需阅读归档区。

## 当前工作树补充（2026-12-24，代码未提交）

- **文档已提交**：R07–R08 开发验收书与索引提交为 `999de6d4`（`docs(next): add R07-R08 development and acceptance plan`）。最新代码基线仍是 R06 的 `e9c255c1`。
- **A1 可信工作流实现**：面板与 Agent `workflow` 已共用生产执行链；冻结并复核 mode、sessionId、workspaceRoot、agentTeam 与 securityPolicy；命令、URL、路径、委派权限、出网和审批统一裁决。声明式 `workflow(script, args)` 已接真实步骤分发与回执，字段白名单及非法 `scope/isolation` fail-closed，审批快照在分发前复核，旧批准失效。真实分发后的异常或取消收敛为 `RESULT_UNKNOWN`，持久化 intent/receipt，恢复时不自动重放。子代理在权限边界检查前即拒绝 `workflow`/`test_flow`，被新轮替代的旧轮不污染当前轮账本。
- **A2 测试流与隔离修复**：`test_flow` 七动作 `save/list/show/run/run_all/baseline/remove` 已接入；人工审批前冻结流程、基准、批量列表和 URL，执行前复核漂移并只执行冻结快照；审批等待中取消或卸载无 journal、无登记、无步骤执行；清理失败不再显示为已清理。Linux `bwrap` 启动器补安全解析、权限校验、`OnceLock` 和按策略断网。
- **实机复验**　旧候选 620b4294 为 6 通过、9 失败、1 阻塞。签名隔离候选 `parity-20261224-p0-00f4ef2d` 为本轮 P0-1–P0-6 修改前构建产物（含此前未提交改动）。macOS 原生桌面已通过默认会话落盘、双入口文件证据、运行 ID 与 journal 终态对账、强杀回收与冷启动核查四项专项；本轮新增 P0-1–P0-6 源码修复尚未重编隔离包复验。新旧结果分开统计。详见[四项 P0 复验与下一阶段计划](../frontend-next/r07-p0-followup.md)。
- **P0-1 / P0-2 / P0-3 源码修复（未提交，待新隔离候选实机复验）**：
  - **P0-1 错误码解析与反查**：`workflowJournal.ts` 新增已知 Rust `agent_runtime` 错误码白名单（含 `PENDING_CONFLICT`、`SCHEMA_MISMATCH`、`FORBIDDEN_PATH`），`resolveWorkflowJournalRpcCode` 精准识别裸码、IPC 包装（`[IPC:agent_journal] ...` / `IpcError`）并移除任意大写裸码拼接（未知报错统一回退 `WORKFLOW_JOURNAL_UNAVAILABLE`）；区分 `isWorkflowJournalStorageErrorCode` 存储故障与未决运行冲突；`begin`/`intent` 碰撞 `PENDING_CONFLICT` 时尽力反查 `recover_workspace` 附带原运行标识 `wf_*` 与核查引导；`workflowRunner.ts` 在零步骤 attempted 且已有 `WORKFLOW_JOURNAL_` 错误码时不把 `finish` 失败覆写为 `RESULT_UNKNOWN`。
  - **P0-2 审批前检查与并发/二次确认守卫**：新增只读预检 `checkWorkflowWorkspacePending` 经 `workflowRuntimeWiring.checkPendingConflict` 接入面板 `createWorkflowPanelRunPreparer` 与 Agent `prepareWorkflowApproval`，在顶层审批前与 `beforeDispatch` 分发前（登记运行级授权前）拦截冲突及真实存储故障；`journal.rs` 的 `reconcile_step` 增加 `closeAfterReview == true && confirmed != true` fail-closed 拒绝（`PROTOCOL_MISMATCH`）；`WorkflowPanel.tsx` 与 `WorkflowRecovery.tsx` 分别展示冲突原运行标识、「打开工作流核查」聚焦入口与真实存储故障码，常规窗口聚焦不抢焦点。
  - **P0-3 过期审批与磁盘 YAML 变更作废（已按用户确认语义落地）**：磁盘 YAML 修改或删除即作废旧确认与内存快照并提示重新加载；`workflowLoader.ts` 新增 `verifyWorkflowSourceFile`，`workflowApproval.ts` 在审批前与 `beforeDispatch` 双点校验磁盘 YAML 与内存脚本；`workflowRunRegistry.ts` 新增 `trackPreparation` 随 `cancelAll` 立即中止等待审批弹窗（不计入 `size()`）；`workflowPanelRunPreparation.ts` 透传 `getRunContext`、`sourceFile`、`getCurrentScript` 并经局部 `prepController` 监听宿主取消；`WorkflowPanel.tsx` 展示 `WORKFLOW_SOURCE_CHANGED` 与「重新加载」按钮并用 `runGenerationRef` 隔离旧轮回调。
- **P0-4 / P0-5 / P0-6 源码补齐与缺陷修复（未提交，待新隔离候选实机复验与真人签收）**：
  - **P0-4（A2 `test_flow` 七动作）**：`TestFlowPanelSection.tsx` 在 `run_all` 子项补齐清理状态徽标、`cancelledSteps`、`firstFailure`、`cleanupError` 与残留路径、`cleanupGuidance`，导出 `TestFlowResultDetails` 并补 `runGenerationRef` 旧轮隔离；`testFlowService.ts` 的 `run_all` `content` 保留前缀并追加清理失败（未清理+残留路径）与首个失败；`testFlowResultAdapter.ts` 的 `reportFromSuite` 要求零取消、零未运行且子项无清理失败/取消；`testFlowPanelRunner.ts` 接入 `getRunContext`、`trackPendingAbort`、`authorize` 第 4 参 `runContext` 与局部 `prepController`，传入 `initiator: "test-flow-panel"`。
  - **P0-5（取消与异常恢复）**：`bootstrap.ts` 接通 `testFlowPanelExecutor` 的 `getRunContext`/`trackPendingAbort`/`runContext` 并在 `session:selected` 与 `onDispose` 补充 `testFlowHost?.abortAll()`（净减 9 行至 **1,186 / 1,200**，`App.tsx` 1,199 行未动）；`WorkflowPanel.tsx` 新增 `review` 告警（`RESULT_UNKNOWN` + 原运行 ID + 「打开工作流核查」按钮）并导出 `buildRuntimeAlert`；修复 `workflowJournal.ts` 的 `createDurableWorkflowJournalPort.recoverPending()` 忽略未决 `resultUnknown`/`recheckRequired`/未知 `mutated` 收据的真实缺陷（改为按 `state: "unknown"` 返回并带 `journalRunId`，防止重启同 `runId` 自动重放）。
  - **P0-6（人工审批体验）**：`approvalContext.ts` 扩展 `ApprovalInitiator` 与可选 `readTargets`、`authorizationScope`、`sandboxSummary`、`networkSummary`、`consequenceSummary`；`workflowApproval.ts`、`workflowPanelRunPreparation.ts`、`workflowToolGuard.ts`、`testFlowApproval.ts` 与 `bootstrap.ts` 全链路标记真实发起方（面板顶层与无 `parentOperationId` 的二次步骤弹窗绝不误标 Agent）；`ApprovalDialog.tsx` 动态渲染来源徽标与描述文案、读写分离、权限与后果说明、长命令折叠/展开（默认保留 `max-h-48 overflow-auto`），默认聚焦「拒绝 (Esc)」并在关闭/Esc/外部取消时归还焦点至触发元素（`features/chat/ui/index.ts` 补齐导出）。
- **当前验证**：完整 `npm test` 为 **395 文件 / 5,587 项 / 167 suites**（5,586 通过、0 失败、1 跳过、0 取消）；新增 `next-p0-batch2-approval-ux.test.mjs`（5 项）与 `next-p0-batch2-testflow-and-cancel.test.mjs`（6 项）及日志加固/冲突测试 **33/33** 绿灯，前序既有 9 文件 **95/95** 绿灯，**3/3** 定向变异验证（`reportFromSuite`、`recoverPending` 忽略未决收据、`ApprovalDialog` 硬编码 Agent）全部捕获并还原；`typecheck:next`、`verify:ipc` 559/559、`verify:arch` 413 文件 0 违规（`bootstrap.ts` 1,186 行、`App.tsx` 1,199 行）、`build:next`（`main-BOiQINGE.js`）+ `verify-next-build`、`run_offline.sh` 1,093/1,093、`git diff --check` 均通过。Rust 本批未改动源码，实跑 `cargo test --locked --lib tasks::` **50 通过 / 0 失败 / 1 忽略**（全量沿用桌面 Rust 1,105 / automation 95）。本轮未设置 `OPENLUMIND_INDEPENDENCE_RULES`，未重跑 `verify:independence`。
- **独立性扫描标准口径（此前轮次基线，本轮未重跑）**：规则 `rules-v3.json` SHA-256 `44b661ec…` 未改；标准命令此前返回 `rc=1`，扫描 8,477 文件 / 1,343,106,313 字节，70 阻断、57 非阻断、2 豁免。70 项阻断全部位于既有 `product/app/automation-framework/target/debug` 构建产物，活跃业务源码区域 0 阻断。不得用跳过 Cargo 目标目录的宽口径写成标准扫描全绿。
- **新签名隔离候选 `parity-20261224-p0b2-188709eb` 实机复验（2026-12-24，含 P0-1–P0-6 源码）**：已归档至 `product/app/target-next/parity-20261224-p0b2-188709eb/OpenLumind Next.app`（`tree_files=4825`、`tree_sha256=188709eb…`、`diff_sha256=65912881…`、`Authority=Lumind Local Signing`、`codesign --verify --deep --strict` 通过；`phase=source`/`phase=bundle` 扫描 0 blocking，其中 `phase=bundle` 显式传入复用 `dd9d03252a2fb245/out/tauri-codegen-assets`；510 份证据 `evidence_manifest.py --verify` 通过，`manifest_sha256=04b8b6c1…`；停机后端口释放且真实 HOME 已备份移出 `ai.openlumind.next.plist` 恢复洁净）。
  - **实测结论**：原四项 P0 专项回归 **PASS**；P0-1 **PASS**（三入口全精准返回 `WORKFLOW_JOURNAL_PENDING_CONFLICT`，无 `UNAVAILABLE`）；P0-2 **PASS**（三入口全 `approval_shown=false`、冲突期 `runs 4→4` 零写入，二次确认 `verified_applied`/`change_rev=1`、`not_applied`/`change_rev=0` 与显式重跑/冷重启零重放通过）；P0-3 **PASS**（改写 A→B 与删 YAML 均拦截 `WORKFLOW_SOURCE_CHANGED` 且零写入，点重新加载不自动执行；切会话被模态弹窗隔离无绕过）；P0-4 **🟡 部分通过（发现 1 项真实缺陷：`baseline` 在 Retina 10 MB 截屏下已落盘却撞上 `read_text_file` 5 MB 硬上限报 `TEST_FLOW_STORAGE_ERROR`）**（其余 6 动作与跨项目隔离全通过）；P0-5 **PASS**（Workflow 与 `test_flow` 审批拒绝及执行中取消均 `alive_counts=[0,0,0,0]`、无迟写、临时目录全清理）；P0-6 **🟡 客观取证完成，真人签收待 lumind 亲自确认**（四类发起方 AX 准确区分、初始焦点落「拒绝 (Esc)」、长命令折叠/展开切换「收起」、真实 Esc 关闭零写入）。
  - **附带观察**：`build_next_app.sh` 中 `ROOT` 的 `pwd` 缺 `-P` 且增量复用 `tauri-codegen-assets` 时 `newest >= BUILD_START_MS` 漏传 `--codegen-assets-dir`；冷启动打开项目或切会话后 `WorkflowPanel` 需点一次「刷新」才加载列表；`01-initial-collapsed.png` 目标路径下方多出一行 `-` 占位符。
- **下一步**　待 lumind 完成 P0-6 真人审批签收与体验反馈后，合并修复 P0-4 `test_flow.baseline` > 5 MB 回读上限（改走无 5 MB 限制读取或独立二进制基准存储）、`build_next_app.sh` 两处小瑕疵及非阻塞 UX 细节，重编下一候选复验并推进 Linux 实机（P0-7）、跨根硬链接及 R08 同包全量验收。正式门禁 `pending`，未安装、未提交本轮改动。 缺步骤证据仍按 RESULT_UNKNOWN 处理，分发异常保守记 mutated=true。

## 已提交代码与隔离包真相（2026-12-24，`feat/frontend-pure-source`）

> 以下 R06 隔离包与实测是已提交代码基线；当前工作树的 A1/A2 进度以上方补充和 `current.json` 为准。

**本轮优先读 [原版复刻方案与执行交接](../frontend-next/original-app-parity.md)、[R07–R08 开发与验收书](../frontend-next/r07-r08-development-and-acceptance.md)、[R00 静态基准与入口清点表](../frontend-next/r00-baseline-inventory.md)、[R02 窗口壳层与双布局对照清点表](../frontend-next/r02-window-layout-inventory.md)、[R03 对话与智能体清点与验收表](../frontend-next/r03-chat-agent-inventory.md)、[R04 全设置逐字段清点与消费者矩阵](../frontend-next/r04-settings-inventory.md)、[R05 编辑与工具面板清点与验收表](../frontend-next/r05-editor-tools-inventory.md)、[R06 扩展、自动化与远程集成清点与验收表](../frontend-next/r06-runtime-integrations-inventory.md) 与 [Workflow 实现边界](../../product/app/src-next/features/workflow/README.md)。** 基准为本机 main `6dc2a70e`（14 份 `ol_*` / `ol-theme.css` Blob SHA 已核对）。日常正式版（`83258131…`）在本机 `~/Applications/` 与 `/Applications/` 未检出，成对截图仍缺，整机 UI 未验收。

- **已完成（R00–R06 源码清点/修复；R06 新隔离包与真实模型双布局 E2E 均已完成）**
  - **R06 扩展、自动化与远程集成源码、隔离包及真实模型 E2E 收口（本轮，`e9c255c1`）**：
    - 产出 [`r06-runtime-integrations-inventory.md`](../frontend-next/r06-runtime-integrations-inventory.md)，覆盖 MCP、Skills、Extensions、Workflow、REA、Replay、`test_flow`、SSH、Proxy、Diagnostics 与 Memory；外观列统一保持「未执行（缺日常正式版对照）」。
    - **MCP 配置完整性**：`mcp_user_config()` 以单次字节快照生成投影与 SHA-256 revision；`expectedRevision` 在密钥保护与写入前校验，冲突零文件/零钥匙串副作用，`force` 不能绕过显式 CAS；面板、REA 与 Agent `mcp_server` 工具冲突后有限重读重放；0600 UUID 临时文件、`sync_all`、失败清理；primary 与 `.bak` 恢复分别尝试并汇总错误；大小写重名与既有冲突精确隔离。
    - **REA 事务完整性**：新增 `rea_module_set_enabled`、`rea_module_update_settings`，`rea_module_save_state` 禁止直接改 `enabled`；锁序统一为 `REA state → MCP config → REA Skill`；MCP primary/`.bak`、Skill 原目录和状态文件逆序补偿回滚；启动 reconcile 与退出 teardown 走同一事务路径；损坏 `mcp.json` 不覆盖并保留 dirty 重试。
    - **SSH / Proxy**：SSH 结构化字段与兼容 `args` 全走严格 argv 白名单；Proxy 绑定运行代次、停止 IPC 报错后回读后端状态、macOS 主服务解析 fail-closed（退出码、空输出、精确唯一接口、停用/歧义/非法名称）、删除 `Wi-Fi` 静默回退、保留 5 秒超时与事务锁。
    - **模型与 IPC**：R01 分组倍率兼容中继/网关/本地发现数组与映射及小数倍率；新增 REA 事务命令后 IPC 从 557 更新为 **559**。
    - **最终源码门禁**：`typecheck:next` 通过；`verify:ipc` **559/559**；`verify:arch` **373 files / 0 violations**；完整 `npm test` **5408 项（5407 passed / 0 failed / 1 skipped）**；`build:next` 通过（`main-0QhEJTtn.js`）；源码独立性扫描 **0 blocking**；`src-tauri` **1087/0/27 ignored**；automation **95/0/13 ignored**；`run_offline.sh` **1093/1093 ALL GREEN**。stable toolchain 缺 `rustfmt`，未运行 `cargo fmt --check`。
    - **新隔离包**：从 `e9c255c1` 干净副本全量重编至 `product/app/target-next/parity-20261223-e9c255c1/OpenLumind Next.app`；`ai.openlumind.next`、`openlumind-next`、`1.2.0`、`79M`、`Authority=Lumind Local Signing`，deep strict 验签与四 arm64 可执行文件检查通过；包级独立性扫描 **PASS / 0 blocking**（87 non-blocking、6 exempted；规则 `44b661ec…` 未改，受控清单 5 个精确成员重新核对全部匹配）。旧包 `73c4aaa6` 与 `ffa4e6e8` 保留。
    - **真实模型双布局 E2E**：2026-12-24 使用 `auto/deepseek-v4.1-flash` 在隔离目录 `ROOT=/private/tmp/openlumind-next-r06-e2e-zzRxLX` 与临时工具目录 `/private/tmp/openlumind-next-r06-e2e-tools` 完成。Desktop / IDE 各自以空密钥拉取、勾选、测试、保存并分别激活 `Desktop真实验收` / `IDE真实验收`；两布局 Ask 均得 `5 / -1`，Plan 只读，Agent 拒绝零副作用、批准后仅将 `sum.mjs` 改为 `a + b`，`sum.test.mjs` 与 `unrelated.txt` 的 SHA-256/mtime 不变，独立 `node --test` 均为 **3 pass / 0 fail**。Desktop 执行一次公开 `web_search`，持久化回执 `status=executed`、`__olReceipt=true`、含 `python.org` 来源，`call_409dd648ad4f4ab08b666230`，回执 SHA-256 `09004740d01046f196df3298404223af662d2b5374aa12cb5851d3db84728c5f`。冷重启 `compare.json` 为 `equal=true`、`files_equal=true`、`different_sections=[]`，重启前 9 会话与 state 一致，UI 恢复 `IDE`、`sum-ide`、两模型与 9 个旧会话，重启后 Ask 仅新增 `sess_0a34a660-8d5f-4499-8cf3-9b03a49d0fae` 并得 `5 / -1`；`decrypted-state-evidence.json` **21/21** 断言为真、`overall_ok=true`（SHA-256 `79a53cd28f25a22ca331509538f1a5cbbadfab3418e4f808fb36aefe77b96234`），`compare.json` SHA-256 `64e73f386c434e207d92cdaf7e8301cd368830b057152ee756345bcaa07beb8d`。最终 `stop` / `check-clean` 通过、端口为空、`real_home_unchanged=true`；首次停止时 macOS 原生文件面板创建的 `~/Library/Preferences/ai.openlumind.next.plist` 仅含 `NSNavPanel` / `NSWindow` / `WebPrivacy` 偏好，无业务数据，已归档到 `ROOT/evidence/real-home-native-panel-pref.plist` 并恢复真实 HOME 无该 plist（`real-home-restoration.json` SHA-256 `54e524ba2262cf39336086e555ca0d24374525a48d47dd9974fb2bc7c178da10`）。`ROOT/evidence/evidence-manifest.sha256` 覆盖 89 个常规证据文件及归档 plist，SHA-256 `c78a48a7ff8cd206f4d8ab97d8cb4fd0432de9f5e1824f6b0c00746c2d9c6e3f`。临时工具曾遇 AX 定位与原生面板参数问题，均在工具侧解决，未发现源码缺陷；详见 [R06 验收表](../frontend-next/r06-runtime-integrations-inventory.md) 第 5.1 节。
  - **R05 编辑与工具面板清点与 4 项修复（前轮，`5e9fdb57`）**：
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
- **`e9c255c1` 时点未完成**　日常正式版成对截图、全设置逐字段实效、`/api/byo/price-table` 价目表与抽屉、官方订阅与网关七页决策，以及 MCP 无损往返/打开重置、Skills 运行语义、Extensions Worker、Workflow/`test_flow`、Replay 附件等 R06 剩余缺口仍未完成；其中 Workflow 与 `test_flow` 的生产入口已在当前工作树推进到 A1/A2 实现，但仍未正式验收。
- **阻断**　新包 `e9c255c1` 的签名、资源、包级独立性扫描和真实模型双布局 E2E 均已通过，当前阻断为日常正式版外观对照缺失、`next_acceptance.txt=pending` 与 R06 剩余功能缺口。旧包 `ffa4e6e8` 的 24 项扫描阻断、`73c4aaa6` 的 2 项阻断只属于历史包，不归到新包。真实 MCP/扩展进程、SSH 主机与系统代理恢复也尚未验收。
- **回归（本轮 `e9c255c1` 实跑）**　`typecheck:next` **0 错误**；`verify:ipc` **559/559**；`verify:arch` **373 文件 0 违规**；`build:next` **通过**（`main-0QhEJTtn.js`）；完整 `npm test` **376 文件 / 5408 项 / 167 suites：5407 通过 / 0 失败 / 1 预期跳过**；`src-tauri` **1087 passed / 0 failed / 27 ignored**；automation **95 passed / 0 failed / 13 ignored**；离线门禁 **105 文件 / 1074 Python + 19 Node = 1093/1093 ALL GREEN**；源码独立性扫描 **PASS / 0 blocking**；包级独立性扫描 **PASS / 0 blocking**；`next_acceptance.txt` 仍为 `pending`。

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
| **分支与远端** | `feat/frontend-pure-source` @ `999de6d4b9ff8e487d24ea22e1f6293cec3d6c1e`，本地领先远端且未推送；R07–R08 文档已提交，下一阶段首批代码与测试留在工作树 | 分支交付按 [07 分支提交与交付流程](../development/07_分支提交与交付流程.md) 执行 |
| **正式已装包** | 记录值 `83258131…`（2026-12-23 本机 `~/Applications/` 未检出） | 严禁未经用户明确指令执行 `install_app.sh install` |
| **隔离验证包** | 新包 `product/app/target-next/parity-20261223-e9c255c1/OpenLumind Next.app`（源自 `e9c255c1`，`79M`，deep strict 验签与包级扫描 0 阻断）；旧包 `73c4aaa6`、`ffa4e6e8` 保留 | 2026-12-24 真实模型双布局 E2E 已通过；证据位于 `ROOT=/private/tmp/openlumind-next-r06-e2e-zzRxLX`，清单 SHA-256 `c78a48a7…`；所有试驾继续使用临时 HOME |
| **验收门禁** | `product/scripts/next_acceptance.txt` = **`pending`**（正式入口拒绝 `rc=6`） | 全量外观、剩余 R06 外部/功能验收与用户确认完成前严禁放行 |
| **本地保留文件** | `reverse-engineering/`、`.zcode-site.json`、`website/tutorial/*` 等保持原状 | 禁止纳入 git 提交、删除或覆盖 |

## 2. 新 Agent 接手标准动作（3 步）

1. **对齐真相（10 秒）**：依次读 [`AGENTS.md`](../../AGENTS.md) → [`current.json`](current.json) → 本文件 → 目标源码模块。
2. **明确修改层**：发行窗口 UI/链接/启动行为只改 `product/app/src-next/` 与 `product/app/src-tauri/`；`product/app/src/` 仅承载历史回归测试。
3. **收尾闭环**：按改动面跑 `npm test`、`cargo test --locked --lib`、`bash product/recon/run_offline.sh`，同步更新 `current.json`、本文件与最新里程碑日志。未经明确授权禁止 `install_app.sh install` 或改动 `~/.openlumind/` / `~/.lumind` / `~/.mrdayone/`。

## 3. 未销账与待用户决策项（严禁虚报已完成）

1. **R07–R08 A1/A2 正式验收**　[下一阶段任务与验收标准](../frontend-next/r07-p0-followup.md)已记录双入口和冷启动专项。先修冲突提示与审批顺序，补齐过期审批、取消/卸载、A2、真人审批与 Linux 实机，再用同一候选复跑完整矩阵。
2. **人工/外部环境原生桌面 U5/U6 验收**：系统原生文件选择器点击、OS 拖放、通知中心授权弹窗、TCC 系统设置跳转、SSH 真实主机/钥匙串、OAuth 浏览器回调、在线扩展市场、mitmproxy（本机未装）、gopls（本机未装）、子 WKWebView 真机视觉遮挡与 WKWebView 跨进程锁。`src-tauri` 与 automation Cargo 单测本轮已通过，真实模型双布局 E2E 也已完成，但上述真实外部链路仍未验收。
3. **工具契约与 P0-3 产品决策**：当前工作树为 **25 完整 / 25 部分 / 42 缺失**（Agent 静态下发无交互宿主 47、有交互宿主 48，Plan 25，Ask 0，`loadable=0`；静态业务 IPC 276/559，2 个未解析调用排除）。下一批候选需注意 `openlumind_compat.rs` 里的 `capture_*` 为 stub 严禁接入，可评估 `find_symbol`、`package_source`、`view_image`、`sessions`、`visualize`、`app`；`task_create.scope` 待产品语义拍板（当前 fail-closed 拒绝）。
4. **Trusted Runtime Manifest 持久化（可选）**：新包构建已通过既有受控清单 `/private/tmp/lumind-trusted-runtime-manifest-130ec439.json`（SHA-256 `4f0e8e86…`）实现包级 0 阻断，5 个精确成员从新 sidecar 重新核对全部匹配；未修改规则文件或放宽扫描。后续可将清单与 `.sha256` sidecar 固化到受控非源码路径。
5. **干净副本 `rc=0` 打包细节（可选）**：含 `git.worktree` 的隔离包 `bc127c50` 已完成重编与冒烟；后续如需在 `/tmp` 副本里让 `build_next_app.sh` 自身直接 `rc=0`，需改用离线 `pnpm install`（避免 `cp -Rc` 软链触发 `symlink-outside-deps`）。
6. **待拍板与历史可选项**：`P1-2 permissionMode` 四档、`task_acceptance` 开关、`devices` 单机 4 项、`P1-5 assembly*/doc_reconcile`、`P2-1`、`P2-3`、记忆 M5/M6、[`doc_coverage_baseline.md`](doc_coverage_baseline.md)。

## 4. 活跃状态文档与历史归档入口

- **活跃状态**：[`current.json`](current.json)、[`构建与运行状态.md`](构建与运行状态.md)、[`复刻进度总览.md`](复刻进度总览.md)、[`session_log_2026-12-21_独立化收口_隔离包构建与扫描门禁全链对齐.md`](session_log_2026-12-21_独立化收口_隔离包构建与扫描门禁全链对齐.md)
- **审计与增强规范**：[`parity-gap-audit.md`](../frontend-next/parity-gap-audit.md)、[`independence-bundle-audit-enhancement.md`](../frontend-next/independence-bundle-audit-enhancement.md)
- **瘦身归档（2026-12-23）**：[`HANDOFF_pre_slim_2026-12-23.md`](../archive/status_snapshots/HANDOFF_pre_slim_2026-12-23.md)、[`current_pre_slim_2026-12-23.json`](../archive/status_snapshots/current_pre_slim_2026-12-23.json)
