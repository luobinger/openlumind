---
status: active
verified_at: 2026-12-19
source_of_truth: product/app/src-next/
---

# 纯源码前端真实接线审计与差距盘点（`parity-gap-audit`）

> **审计结论（2026-12-19）**：此前 `42dfeb99…` 切流包虽已通过壳层渲染、分包与单测，但真实桌面端运行时仍有大量 `DEMO_*` / 内存桩阻断真实闭环；**`~/Applications/OpenLumind.app` 已回滚至上一版可用正式版（`8325813198a5f13af40cc05024e4cf5b9c4ec0e56d51bca19e25bcbcdaddee4f`）**。路线 A 正在 `feat/frontend-pure-source` 上按 **P0-1 → P0-4 → P0-5** 推进真实桌面端闭环接线；**须在 P0-5 隔离 `OpenLumind Next.app` 真机闭环验收通过并经用户亲自试用点头后，才允许重新切流。**

## 1. 真实 Rust IPC 接线计数（去重，`core/ipc` 外部业务调用）

| 阶段 | 已实接去重 IPC 数 / 总数 | 覆盖率 | 变化说明 |
| :--- | :--- | :--- | :--- |
| 初始审计（`b46392ec` 之前口径） | **46 / 556** | 8.3% | 仅覆盖终端 PTY、基础 Git、部分 REA/MCP、LSP/DAP、浏览器导航与窗口材质 |
| **P0-1 ~ P0-4 完成（当前 `kettu/a-p04`）** | **78 / 556** | **14.0%** | 新增 **+32** 条真实 Rust IPC（工作区文件树与 `fs_watch`、SQLite 会话与草稿持久化、0600 凭据库、真实 Agent 工具分发与 `machine_probe_command`） |

### P0-4 桌面端真实工具分发器（`desktopToolDispatch.ts`）已接通工具

- 文件读写与编辑：`read_text_file`、`write_text_file_if_unchanged_hashed`、`edit_text_file`
- 目录与检索：`read_dir`、`list_project_files`、`find_files_scan`、`search_in_project`
- 命令执行：`task_run_capture`（支持 `sandbox` / `timeoutSecs` / `sandboxDenied` / `cancelled` 回执）
- 联网检索与抓取：`web_search`、`web_fetch`
- 本机只读探测：`machine_probe_command`
- 未实现工具：诚实返回 `status: "failed"`（`UNIMPLEMENTED_TOOL`，`attempted: false`），**零模拟执行**

## 2. 10 大模块真实接线状态

| # | 模块 | 当前状态 | 关键事实与边界 |
| :--- | :--- | :--- | :--- |
| 1 | 网关鉴权、`/api/me` 与模型同步 | **P0-1 已接线** | `createRuntimeGatewayClient()` 读取 `window.__OPENLUMIND_RUNTIME__.token`；`modelStore` 桌面端直连 `createIpcModelVaultPort(ipc)`（0600 凭据库）；启动异步调 `syncModelsFromGateway` + `fetchAccountMe`，已拔除 `DEMO_MODELS` |
| 2 | 工作区与真实文件树 | **P0-2/P0-4 已接线** | `workspaceStore` 恢复上次工作区（`ol_last_workspace_v1`）；`<FileTreePanel />` 接入 `WorkbenchCanvas.fileTreeSlot`；支持 `ensure_and_register_workspace_root`、`fs_watch`、新建/重命名/移入回收站 |
| 3 | Monaco 编辑器读写 | **P0-4 已接线** | `editorStore` 直连 `createDesktopEditorFilePort()`（`read_text_file` / `write_text_file_if_unchanged_hashed`）；已彻底拔除 `memoryFiles` 与 `DEMO_EDITOR_FILES` |
| 4 | SQLite 会话持久化与侧栏 | **P0-3/P0-4 已接线** | `sessionsStore` 启动调用 `loadSessions()` 读 `conversations.sqlite3`；`<Sidebar />` 绑定新建/切换/重命名/删除/分叉/搜索/重试与真实账号名；已彻底拔除 `createDemoSessions()` 与 `"demo-reading-v3"` |
| 5 | 对话编排与安全审批 | **P0-4 已接线** | `chatOrchestrator` 注入真实 `gatewayClient`、动态 `modelProvider`、`workspaceRoot`、`toolDispatch`、`machineProbe`、`requestApproval`、`transcriptLoader` 与 SQLite `appendTranscriptEvent` / `stream_draft_*`；桌面端禁用 `runOfflinePreviewFallback`；根部挂载 Radix `<ApprovalDialog />`（Esc 拒绝） |
| 6 | Git 与 Worktree 面板 | **P0-4 已接线** | `gitStore` 初始根置空，随 `workspaceStore.rootPath` 动态 `setRoot` 并刷新；已拔除写死 `"openlumind"` |
| 7 | 集成终端（xterm） | **P0-4 去假态** | 已拔除写死 `"zsh · preview"` 与 `"~/openlumind"` 默认会话；待 P0-5/P1 联调真实工作区默认 `cwd` 与一键新建终端体验 |
| 8 | 内嵌浏览器 | **基础已接线** | 已接 `browser_navigate` / `browser_cookies` / `browser_pane_tabs` / `embedded_browser_sync_bounds`；高级扩展动作（抓包/路由/下载）列为 P1 |
| 9 | REA 与 MCP / Skills | **基础已接线** | 已接 `rea_*`（6）、`mcp_*`（4）、`skills_write_file` / `skills_delete`；默认关闭零轮询（ADR-006） |
| 10 | Workflow / 设置页 / 高级工具 | **部分接线（P1/P2）** | 外观、主题与窗口材质同步（ADR-008）已接线；声明式 Workflow 运行时后端、多模态附件、移动端/自动化/游戏等高级工具仍待后续排期 |

## 3. P1 / P2 剩余清单

- **P0-5（下一步，门禁前必做）**：构建并启动隔离 `OpenLumind Next.app`，完成真实网关、真实模型对话、文件读写、命令审批、SQLite 跨重启持久化与 Git/终端真机闭环验收，并经用户亲自试用确认。
- **P1**：
  - 终端面板「打开/新建终端」默认跟随 `workspaceStore.rootPath` 作为 `cwd` 与标签；
  - 浏览器高级动作（`browser_route`、`browser_downloads`、`browser_console`/`network`、`browser_emulate`）与 Agent 扩展工具分发；
  - Settings 其余 Tab（通用、快捷键、代理、隐私、MCP 管理、技能中心）直连真实 Rust IPC；
  - `chatOrchestrator` 会话标题自动摘要更新与 `stream_draft_read_all` 启动恢复提示。
- **P2**：
  - 声明式 Workflow 全流程后端联调；
  - 移动端模拟器（`mobile_*`）、文档/表格/压缩包工具（`archive` / `tabular`）、图像生成与语音交互等长尾 IPC 领域按需接入；
  - `verify-next-build` 中的 `[INEFFECTIVE_DYNAMIC_IMPORT]` 提示优化（`runtimeWiring.ts` / `App.tsx` 静态与动态导入收敛）。
