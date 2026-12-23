---
status: active
verified_at: 2026-12-23
source_of_truth: product/app/src-next/
---

# R05 编辑与工具面板清点与验收表

本清单按 [原 APP 全界面复刻方案与执行交接](original-app-parity.md) 第 3、6 节执行，覆盖 `product/app/src-next/` 中 `workspace`、`editor`、`search`、`git`、`terminal`、`debug`、`database`、`browser` 八大模块的核心能力、本轮修复项及 S02 / S06 / S09 / S10 / S11 / S12 验收状态。

> **基准与边界**：
> - 本机 `~/Applications/` 与 `/Applications/` 未检出日常正式版 `OpenLumind.app`（`83258131…`），缺失成对原版截图，因此**全部「外观」列统一标注「未执行」**，不得宣称像素级一致。
> - 本轮**不重编隔离包或安装包**；现有留存隔离包仍为 `ffa4e6e8`（源自 `eb64ae5e`）。

---

## 一、R05 八大模块源码清点矩阵

| 模块 | 核心源码落点 | 已具备能力 | 本轮核查 / 已知边界 | 外观 |
| --- | --- | --- | --- | --- |
| `workspace` 工作区与文件树 | `features/workspace/{FileTreePanel.tsx,workspaceStore.ts,types.ts}` | 白名单登记、懒加载目录树、右键菜单（文件/目录/空白）、新建/重命名/移入回收站确认、剪贴板回退、`fs-change` 刷新、零硬编码 hex | **本轮补齐 `onPathRenamed`/`onPathDeleted` 回调联动 `editorStore` 与新建/重命名 IME 保护** | 未执行 |
| `editor` 多标签代码编辑器 | `features/editor/{EditorPanel.tsx,EditorTabBar.tsx,EditorClosePrompt.tsx,EditorFallback.tsx,editorStore.ts,lspClient.ts,lspSession.ts,monacoLspBridge.ts,dapClient.ts,editorAutomation.ts}` | Monaco 懒加载分包、Fallback `<textarea>`、外部冲突检测（重载/强制覆盖/忽略）、未保存关闭三选一弹窗、LSP 状态探测与安装、AI 灰字补全与中文标识符翻译、R02 跨工作区干净标签清理 | **本轮拆出 `EditorTabBar.tsx`（`EditorPanel.tsx` 降至 1200 行内），补齐 HTML5 拖拽重排、`Alt+Shift+←/→` 键盘重排、中键关闭（脏文件仍弹窗），新增 `reorderTab`/`syncPathRenamed`/`syncPathDeleted`/`reloadCleanTabs`** | 未执行 |
| `search` 全局搜索/替换与快搜 | `features/search/{SearchPanel.tsx,QuickOpenDialog.tsx,searchStore.ts,types.ts}` | 纯文本/整词/正则、区分大小写、include/exclude Glob、替换预览、二次确认批量替换、`Cmd+P` 模糊快搜（`aria-modal="true"` + IME 保护） | **本轮补齐 `onFilesReplaced` 回调，批量替换后自动重载干净打开标签并严格保护未保存脏标签**；正则/整词批量替换诚实标禁用 | 未执行 |
| `git` Git 与 Worktree | `features/git/{GitPanel.tsx,GitAdvancedSections.tsx,gitStore.ts,gitParsers.ts}` | 分支切换/创建、Pull/Push、ahead/behind、Staged/Unstaged/Untracked 分组、安全丢弃确认、Diff 预览与跳转编辑器、Worktree 创建管理、提交历史、冲突/Blame/Clone 折叠区 | **本轮补齐新建分支与新建 Worktree 输入框 `isImeComposing` 保护** | 未执行 |
| `terminal` 交互终端 | `features/terminal/{TerminalPanel.tsx,terminalStore.ts,ansiBuffer.ts,termtaskStatus.ts}` | `@xterm/*` 懒加载拆包、WebGL/DOM 降级、多标签新建/切换/关闭/重命名、Revive/Adopt 恢复横幅、终端字号/行高/回滚行数偏好消费、快捷键 `Cmd+T/W/K`/`F2`/`Cmd+Shift+[/]` | **本轮盘活 `#termSplitBtn`（左右双栏分屏，无第 2 会话时自动新建 PTY，关闭一侧退回单栏，不销毁后台会话）与 `#termMaxBtn`（最大化/还原面板），补齐标签重命名 `isImeComposing` 保护**；不劫持终端 `Escape`（防误伤 Vim/CLI） | 未执行 |
| `debug` 调试面板 | `features/debug/{DebugPanel.tsx,debugStore.ts}` | 真实 DAP 适配器列表刷新、启动/停止调试会话、自定义命令/参数、快捷 `initialize`/`launch`/`disconnect`、原始 DAP JSON 请求与日志区、非桌面端诚实提示 | **诚实边界登记**：当前为协议级 DAP 调试控制台，**无独立编辑器行号槽图形断点 UI**；后续如需图形断点须单独立项 | 未执行 |
| `database` 数据库抽屉 | `features/database/{DatabasePanel.tsx,dbStore.ts}`、`app/DatabaseDrawer.tsx` | 只读/编辑抽屉、文件选择器错误条、Esc 关闭并归还焦点、`isImeComposing` 保护 | 已完成基础契约，待新包真机样本 `.sqlite` 实测 | 未执行 |
| `browser` 内嵌预览浏览器 | `features/browser/{EmbeddedBrowserPanel.tsx,boundsSync.ts,browserExecutor.ts,previewBridge.ts}` | 原生子 WKWebView 锚点与 `ResizeObserver` 物理坐标同步、宿主 `overlayObscured` 遮挡自动隐藏（含弹窗/设置/快搜/审批/提问卡）、本地预览 iframe 桥与控制台日志 | 真实子 WKWebView 层级遮挡需签名包真机人工验收 | 未执行 |

---

## 二、本轮 R05 已修复缺陷表

| 编号 | 缺陷 | 修复落点与约束 | 验证 |
| --- | --- | --- | --- |
| R05-FIX-1 | 编辑器标签栏不支持拖拽重排、键盘重排和中键关闭，且 `EditorPanel.tsx` 接近 1200 行红线 | 拆出 `features/editor/EditorTabBar.tsx`（HTML5 拖拽、`Alt+Shift+←/→`、`onAuxClick` 中键关闭复用 `requestCloseTab`），`editorStore.ts` 新增 `reorderTab`，`ide.css` 补纯语义变量拖拽提示 | 单测 + SSR + 变异校验通过 |
| R05-FIX-2 | 文件树重命名/删除与全局搜索批量替换后，编辑器已打开标签路径过期、残留或展示旧磁盘内容 | `editorStore.ts` 新增 `syncPathRenamed`（保脏状态、防覆盖冲突）、`syncPathDeleted`（仅关干净标签、严格保脏）、`reloadCleanTabs`（单文件失败不中断）；经 `WorkspaceStore`/`SearchStore` 可选回调在 `bootstrap.ts` 接入（零触动 `App.tsx`） | 单测 + 2 项隔离变异转红 |
| R05-FIX-3 | `TerminalPanel.tsx` 中 `#termSplitBtn` 与 `#termMaxBtn` 为未绑定点击事件的死按钮 | 抽内部组件 `TerminalViewport`，实现左右双栏分屏（`data-ol-terminal-split` + 自动配对/新建/退出不毁 PTY）与面板最大化（`data-ol-terminal-maximized` + 可选受控 props + 隐藏自动还原），`workspace.css` 补纯语义样式 | 源码/SSR + 既有 `terminal-runtime` 校验通过 |
| R05-FIX-4 | R05 面板存在 4 处缺失 `isImeComposing` 守卫的键盘监听 | `FileTreePanel.tsx`（重命名/新建输入）、`TerminalPanel.tsx`（标签重命名输入）、`GitPanel.tsx`（新建分支/Worktree 输入）、`WorkbenchCanvas.tsx`（问题弹层 `Escape`）统一接入 `isImeComposing` | 源码静态断言通过 |

---

## 三、S02 / S06 / S09 / S10 / S11 / S12 场景验收记录表

> 判定枚举仅使用「通过、失败、环境阻塞、未执行」。**缺日常正式版原图，全部「外观」列保持「未执行」。**

| 场景 | 检查范围与证据 | 外观 | 交互 | 实效 | 余项 |
| --- | --- | --- | --- | --- | --- |
| S02 编辑器 | `EditorTabBar` 拖拽/中键/键盘重排、脏关闭三选一、外部冲突、跨项目 `pruneWorkspaceTabs`（`next-r05-editor-tools-parity.test.mjs` + `editor-lsp-dap.test.mjs`） | 未执行 | 通过（单测/SSR） | 通过（单测，待新包复验） | 缺原版成对图与新包真机拖标签录屏 |
| S06 终端 | `#termSplitBtn` 左右分屏、`#termMaxBtn` 最大化、新建/切换/重命名/关闭与桌面侧栏抽屉（`terminal-runtime.test.mjs` + `desktop-terminal-toggle.test.mjs`） | 未执行 | 通过（单测/SSR） | 通过（单测，待新包复验） | 待新包真机实点分屏/最大化及双 PTY 输入隔离 |
| S09 文件与检索 | 文件树重命名/删除与批量替换联动 `editorStore`、`QuickOpenDialog` 模糊快搜与 `aria-modal`（`workspace-store` + `search-workflow-tools` + `ui-p2-fixes` + `next-r05`） | 未执行 | 通过（单测+变异） | 通过（单测，待新包复验） | 待新包实点文件树右键与真实替换 |
| S10 Git | 分支/提交/Diff/Worktree/冲突/历史折叠与 IME 保护（`git-browser-bridge` + `p4-lsp-git` + `next-ui-phase3`） | 未执行 | 通过（单测） | 通过（单测） | 缺原版成对图与临时仓真机全流程 |
| S11 调试与诊断 | 真实 DAP 调试面板、LSP 状态与安装提示（`editor-lsp-dap` + `dap-client`）；无图形行号槽断点 | 未执行 | 部分通过（无图形断点 UI） | 通过（单测） | 真实语言服务器/debugpy 环境阻塞时单列 |
| S12 预览和数据 | `EmbeddedBrowserPanel` `overlayObscured` 自动隐藏与 `DatabaseDrawer` Esc 焦点归还（`git-browser-bridge` + `db-workbench-*` + `p5-database`） | 未执行 | 通过（单测） | 环境阻塞（子 WKWebView 遮挡需真机目测） | 待签名包用只读 `.sqlite` 与本地预览真机复验 |
