---
status: active
verified_at: 2026-12-19
source_of_truth: product/app/src-next/
---

# 纯源码前端真实接线审计与差距盘点（`parity-gap-audit`）

> **审计结论（2026-12-19）**：此前 `42dfeb99…` 切流包虽已通过壳层渲染、分包与单测，但真实桌面端运行时仍有大量 `DEMO_*` / 内存桩阻断真实闭环；**`~/Applications/OpenLumind.app` 已回滚至上一版可用正式版（`8325813198a5f13af40cc05024e4cf5b9c4ec0e56d51bca19e25bcbcdaddee4f`）**。路线 A 已在 `feat/frontend-pure-source` 上完成 **P0-1 ~ P0-5** 与 **P1-1 ~ P1-5** 全量功能模块实现与总装配（实接去重 Rust IPC 提升至 **`142 / 556`**，25.5%），零假数据、零 `PlaceholderTab`。**仍须在隔离 `OpenLumind Next.app` 重新打包并完成真机闭环验收且经用户亲自试用点头后，才允许重新切流。**

## 1. 真实 Rust IPC 接线计数（去重，`core/ipc` 外部业务调用）

| 阶段 | 已实接去重 IPC 数 / 总数 | 覆盖率 | 变化说明 |
| :--- | :--- | :--- | :--- |
| 初始审计（`b46392ec` 之前口径） | **46 / 556** | 8.3% | 仅覆盖终端 PTY、基础 Git、部分 REA/MCP、LSP/DAP、浏览器导航与窗口材质 |
| P0-1 ~ P0-4 完成 | **78 / 556** | 14.0% | 新增 **+32** 条真实 Rust IPC（工作区文件树与 `fs_watch`、SQLite 会话与草稿持久化、0600 凭据库、真实 Agent 工具分发与 `machine_probe_command`） |
| **P1-1 ~ P1-5 完成并全量总装配（当前）** | **142 / 556** | **25.5%** | 新增 **+64** 条真实 Rust IPC（`103` 条直接 `ipc.*`/`invoke` + `39` 条经 `desktopToolDispatch`/`desktopToolExtraHandlers` 端口透传）：覆盖附件读取/截断重发/断流草稿恢复、全局搜索/替换/`Cmd+P` 快搜、浏览器全套动作/终端任务/MCP/压缩包/表格扩展工具分发、Git 全流程与 Worktree、终端 `defaultCwd`/历史/复活、MCP/Skills 管理与通用/安全/快捷键/扩展全真设置页 |

### P1-5 桌面端真实工具分发器（`desktopToolDispatch.ts` + `desktopToolExtraHandlers.ts`）已接通工具

- 文件读写与编辑：`read_text_file`、`write_text_file_if_unchanged_hashed`、`edit_text_file`、`replace_in_project`、`replace_in_file`
- 目录与检索：`read_dir`、`list_project_files`、`find_files_scan`、`search_in_project`
- 命令与终端任务：`task_run_capture`、`tasks_list`、`task_cancel_capture`、`task_cancel_stale_captures`、`term_history_page`、`term_list_commands`、`term_output_spool`、`term_running_ids`
- 联网检索与抓取：`web_search`、`web_fetch`
- 浏览器全套控制：`browser_attach`、`browser_check`、`browser_click`、`browser_close`、`browser_console`、`browser_cookies`、`browser_downloads`、`browser_emulate`、`browser_eval`、`browser_extract_ui`、`browser_navigate`、`browser_network`、`browser_pane_tabs`、`browser_peek`、`browser_press`、`browser_resolve_ref`、`browser_route`、`browser_screenshot`、`browser_scroll`、`browser_storage`、`browser_tab`、`browser_type`、`browser_user_tabs`、`browser_wait`
- MCP 工具调用：`mcp_call`、`mcp_call_full`、`mcp_get_prompt`、`mcp_read_resource`
- 压缩包与表格读取：`extract_archive`、`read_archive_entry`、`read_table_file`
- 本机只读探测：`machine_probe_command`
- 未实现工具：诚实返回 `status: "failed"`（`UNIMPLEMENTED_TOOL`，`attempted: false`），**零模拟执行**

### 分命名空间去重计数明细（总计 **142 / 556**）

- `browser` (23) + `browserParity` (1) + `embeddedBrowser` (1) = **25**
- `git` = **18**（含 `branches`、`checkout`、`pull`、`push`、`log`、`stage_all`、`unstage_all`、`file_head`、`worktree_add`）
- `files` = **18**（含 `search_in_project`、`replace_in_project`、`replace_in_file`、`read_file_data_url`）
- `mcp` = **15**（含 `skills_dir`、`skills_write_file`、`skills_delete`、`plugin_user_config_read`、`mcp_server_log`）
- `terminal` = **15**（含 `term_cwd`、`term_history_page`、`term_output_spool`、`term_revive_take`）
- `conversationStore` = **10**（含 `conversation_transcript_truncate`、`conversation_transcript_window`）
- `reaModule` = **6**
- `debug` = **4**、`streamDraft` = **4**、`tasks` = **4**
- `ai` = **2**、`proxy` = **2**、`lsp` = **2**、`platformB1` = **2**、`archive` = **2**、`watcher` = **2**
- `sessionRegistry` (1)、`secretVault` (3：`list`/`set`/`delete`)、`permissions` (1)、`sandbox` (1)、`shellEnv` (1)、`machine` (1)、`root` (1)、`windowMaterial` (1)、`tabular` (1)

## 2. 10 大模块真实接线状态

| # | 模块 | 当前状态 | 关键事实与边界 |
| :--- | :--- | :--- | :--- |
| 1 | 网关鉴权、`/api/me` 与模型同步 | **P0-1 / P1-5 已接线** | `createRuntimeGatewayClient()` 读取运行时 token；`modelStore` 直连 0600 凭据库（`secret_vault_list/set/delete`）；顶栏菜单「刷新模型列表」联动 `refreshAccountAndModels` |
| 2 | 工作区与全域联动 | **P0-2 / P1-5 已接线** | `workspaceStore.rootPath` 变更时同步驱动 `gitStore.setRoot` + 刷新状态/分支/提交/Worktree、`terminalStore.setDefaultCwd`、`searchStore.setWorkspaceRoot`、`mcpStore.setWorkspaceRoot`、`skillsStore.setWorkspaceRoot`、`chatOrchestrator.setWorkspaceRoot` 与 `WorkflowPanel` YAML 重载 |
| 3 | Monaco 编辑器与冲突/跳转 | **P1-3 / P1-5 已接线** | CAS 冲突检测、`revealLocation(path, line, col)` 联动搜索结果与 `Cmd+P` 快搜、LSP/DAP 客户端就绪；`⌘S` 保存与 `⌘W` 关闭标签已接入全局快捷键 |
| 4 | 全局搜索/替换与 `Cmd+P` 快搜 | **P1-2 / P1-5 已接线** | `WorkbenchCanvas` 左侧栏升级为 `文件` \| `搜索` \| `Git`；挂载 `<SearchPanel />` 与根部 `<QuickOpenDialog />`；`⌘⇧F` / `⌘P` 直达并跳转打开 |
| 5 | 对话增强、断流恢复与 `wave3Host` | **P1-1 / P1-5 已接线** | `ChatOrchestrator` 接入真实 `createDefaultSessionsPersist()`、`createDefaultWave3HostDeps()`、`onTitleSuggested` 自动命名、启动 `checkPendingDrafts()` 展示恢复/丢弃提示条；`ChatStreamView`/`ChatComposer` 接入附件/图片上传/粘贴/拖拽、编辑重发、重新生成与 `<ApprovalDialog />` |
| 6 | Git 全流程与 Worktree | **P1-3 / P1-5 已接线** | `GitStore`/`GitPanel` 接入分支切换/新建、拉取/推送、历史提交、丢弃改动（`file_head`/`trash_path`）与 Worktree 增删/过期检测 |
| 7 | 集成终端（xterm） | **P1-3 / P1-5 已接线** | `TerminalStore` 绑定 `defaultCwd` 跟随工作区、`term_revive_take` 复活 UX；`⌘J` 快捷键与菜单切换底部终端抽屉 |
| 8 | 内嵌浏览器与扩展工具 | **P1-2 / P1-5 已接线** | `EmbeddedBrowserPanel` 边界桥接 + `desktopToolExtraHandlers` 覆盖 23 条 `browser_*` 控制动作；弹窗/快搜/设置页均纳入 `overlayObscured` 防遮挡 |
| 9 | MCP / Skills / REA 与设置页全真视图 | **P1-4 / P1-5 已接线** | 设置页左栏全部为真实视图（**零 `PlaceholderTab`**）：外观、通用（语言/缩放/代理）、模型与网关、安全与门禁（透传真实工作区根目录 + 只读 `secret_vault_list`）、MCP 与技能（真实 `McpSettingsView` / `SkillsSettingsView`）、快捷键、关于；`REA` 默认关闭零轮询（ADR-006） |
| 10 | 声明式 Workflow / 顶栏菜单 / 快捷键 | **P1-2 / P1-4 / P1-5 已接线** | `WorkflowPanel` 接入 `createDefaultWorkflowFilePort()`（扫描 `.openlumind/workflows/*.yaml` 与 `workflows/*.yaml`）及 `createDesktopWorkflowExecutor`（透传 `desktopToolDispatch`）；`WindowFrame` 下拉菜单与 `installGlobalShortcuts` 全动作响应 |

## 3. P2 剩余清单（桌面生态与真机打包验收）

- **真机打包与闭环验收（切流前必做）**：在用户明确授权后构建隔离 `OpenLumind Next.app`，逐项完成真实网关、多模态附件、编辑重发/断流恢复、搜索/替换、`Cmd+P`、Workflow YAML 实跑、Git 推送/分支/Worktree、终端 `defaultCwd`/复活、MCP/Skills 管理与全设置页真机验收，经用户亲自试用点头后再切流正式包。
- **P2 长尾桌面生态 IPC 按需接入**：
  - 移动端模拟器（`mobile_*`）、桌面自动化/辅助功能（`automation_*` / `ui_*`）、图像生成与语音/音频长尾领域；
  - 自动更新检查通道（`help.checkUpdates` 当前诚实跳转关于页展示版本信息）；
  - 可选：`verify-next-build` 中其余由公共 `index.ts` 桶导出导致的 `[INEFFECTIVE_DYNAMIC_IMPORT]` 提示收敛（`runtimeWiring.ts` 引发的 `core/ipc/index.ts` 提示已在 P1-5 消除；Monaco/xterm/Three 保持首屏 0 字节泄漏）。
