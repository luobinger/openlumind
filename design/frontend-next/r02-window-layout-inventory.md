---
status: active
verified_at: 2026-12-23
source_of_truth: product/app/src-next/
---

# R02 窗口壳层与双布局对照清点表

本清单按 [原 APP 全界面复刻方案与执行交接](original-app-parity.md) 第 3、6 节执行，覆盖 `product/app/src-next/` 的窗口壳层、双布局几何尺寸、响应式断点、布局/会话持久化防串位机制与 S01–S03 场景验收记录。

> **基准与边界**：
> - 静态参照锁定本机 `main` `6dc2a70e`（`product/release/frontend/ol-theme.css`、`ol_agentbar.js`）。
> - 已决移除 Game 模式（`6adee3b7`），仅保留 `ide`（代码）与 `desktop`（对话）双布局。
> - 本机 `~/Applications/` 与 `/Applications/` 未检出日常正式版 `OpenLumind.app`（`83258131…`），缺失成对原版截图，因此**全部「外观」列统一标注「未执行」**，不得宣称像素级一致。
> - 本轮**不重编隔离包或安装包**；现有留存隔离包仍为 `ffa4e6e8`（源自 `eb64ae5e`）。

---

## 一、涉及源码清单

| 模块 | 落点 | 职责 |
| --- | --- | --- |
| 窗口顶栏与菜单 | `app/WindowFrame.tsx`、`app/menus.ts`、`app/useWindowMenuActions.ts` | 交通灯安全区、拖动区、模式过滤菜单、快捷工具按钮、通知弹层、快捷设置、模式切换 |
| 布局模式偏好 | `app/layoutPreference.ts` | `openlumind.ui-mode` 读写（仅允许 `ide`/`desktop`） |
| 工作台画布与尺寸 | `features/workbench/WorkbenchCanvas.tsx`、`paneSizes.ts`、`workbenchLayout.ts`、`desktopState.ts` | 双布局渲染、分隔线拖拽与键盘调节、宽度夹紧、布局记忆、`data-desk-*` 契约 |
| 会话侧栏 | `features/sidebar/Sidebar.tsx`、`sessionGroups.ts`、`timeGrouping.ts` | 时间/文件夹分组、排序、搜索、历史弹层（`aria-modal="true"`） |
| 顶栏/输入栏胶囊 | `features/agentbar/AgentBar.tsx`、`agentBarModel.ts` | 紧凑输入栏模型按钮 & 标准状态胶囊（网关状态灯、上下文窗口、徽章） |
| 会话恢复与标签清理 | `app/sessionResume.ts`、`features/editor/editorStore.ts`、`app/bootstrap.ts` | 冷启动恢复校验、跨工作区切换自动清理干净旧标签（保留脏标签） |
| 样式层 | `styles/workbench/{ide,sidebar,workspace}.css` | 顶栏分段底色、面板边框、分隔线、响应式断点与容器查询 |

---

## 二、窗口壳层与双布局几何尺寸表（源码静态值）

### 2.1 顶栏 `.titlebar.wb-frame`

| 元素 / 属性 | 源码静态值 | 模式差异 / 备注 | 外观 |
| --- | --- | --- | --- |
| 高度与内边距 | `height: 44px`；`padding: 0 12px 0 8px`（`≤720px` 改为 `4px`） | `data-ol-window-frame="true"`、`data-tauri-drag-region` | 未执行 |
| macOS 交通灯安全区 | `width: calc(84px / var(--ui-zoom, 1))`、`flexShrink: 0` | 仅 `isMacOs` 渲染，`data-ol-traffic-lights-safe-area="true"` | 未执行 |
| 拖动填充区 | `min-w-0 flex-1 self-stretch` + `data-tauri-drag-region` | 位于 `<nav>` 与 `.wb-tools` 之间 | 未执行 |
| 顶栏主菜单 | 按钮 `height: 26px`、`padding: 0 9px`、`font-size: 13px`、`border-radius: 6px`（`≤720px` padding `5px`） | 菜单按 `mode` 过滤（`app/menus.ts`）；方向键循环、Esc 归还焦点 | 未执行 |
| 右侧工具按钮 | `38×32px`、`border-radius: 10px`、`gap: 6px` | IDE 显示助手/调试/运行/数据库/终端/通知/设置；Desktop 仅保留通知/设置（侧栏收起时显示快捷设置） | 未执行 |
| 模式切换 `radiogroup` | `.uim-switch.wb-mode-switch`（`对话` = `desktop` / `代码` = `ide`） | `aria-checked` 唯一选中态，无 `game`；方向键/Home/End 切换 | 未执行 |
| Desktop 顶栏分段底色 | `--rail-edge: calc(288px / var(--ui-zoom, 1))`，渐变 `--ol-well` / `--ol-paper` | 侧栏折叠 `--rail-edge: 0px`；展开终端抽屉时整条 `--ol-well` | 未执行 |
| 快捷设置按钮显示条件 | `showQuickSettings = mode === "ide" \|\| !sidebarOpen` | Desktop 侧栏展开时入口收进侧栏底部 | 未执行 |

### 2.2 IDE 模式（`data-ui-mode="ide"`）

| 区域 | 尺寸与约束 | 交互与状态 | 外观 |
| --- | --- | --- | --- |
| 左栏 `.wb-explorer` | 默认 `250px`；范围 `[185, 460]` 且 `≤30%` 视口宽（保证中央区 `≥280px`）；页头 `45px` | 4 页签（文件/搜索/Git/调试）roving tabindex；`≤939px` 显示关闭按钮；`≤824px` 绝对浮层 `max-width: 85%` | 未执行 |
| 中央区 `.wb-center` | 弹性占满（保底 `280px`） | 空文档双态欢迎页（最多 6 条最近项目 + 快捷提示）；有文档显示编辑器 + 按需视图条（`36px`） | 未执行 |
| 底部终端 | 默认 `224px`；范围 `[120, Math.floor(height * 0.6)]` | 可拖拽/键盘调节 `.wb-sash-bottom`（`7px` 高），双击或 Enter 折叠 | 未执行 |
| 助手栏 `.wb-assistant` | 默认 `440px`；范围 `[320, 800]` 且 `≤52%` 视口宽；会话标签栏 `38px` | `rightPanelOpen` 时隐藏；`centerTab === "chat"` 时独享整宽（`.wb-solo`）；`≤720px` 全宽覆盖 | 未执行 |
| 右侧预览栏 `.wb-preview` | `320px`（`xl ≥1280px` 为 `384px`）；`≤939px` 上限 `70%` | 内嵌浏览器 / Workflow / REA 三页签，展开时隐藏助手栏 | 未执行 |
| 状态栏 `.wb-status` | `height: 26px`、`padding: 0 8px`、`font-size: 11px` | 左：命令面板、问题计数（带弹层）、Git 分支；右：行列/语言/EOL/UTF-8（`≤520px` 隐藏 UTF-8） | 未执行 |
| 分隔线 `.wb-sash` | 竖向 `5px`、底部 `7px` | 指针捕获并按 `scale` 校正缩放；方向键 `±10px`、`Home`/`End` 到极值、`Enter`/双击折叠 | 未执行 |

### 2.3 Desktop 模式（`data-ui-mode="desktop"`）

| 区域 / 契约 | 源码静态值 | 交互与备注 | 外观 |
| --- | --- | --- | --- |
| 根 DOM 属性 | `data-desk-panel="open\|closed"`、`data-desk-term="1\|0"`、`data-desk-files="0"`、`data-desk-browser="0"`、`data-desk-surface="code"`、`data-desk-side="open\|collapsed"` | 由 `syncDesktopDocument` 统一写入，切回 `ide` 时全部清除 | 未执行 |
| 左侧会话侧栏 | `288px` 基准（顶栏 `--rail-edge` 对齐） | 默认 `recent` 时间分组，可切文件夹分组/排序/搜索/历史弹层（`aria-modal="true"`） | 未执行 |
| 主对话区 `.panel.assistant` | 弹性占满剩余宽度 | 不渲染底部状态栏；空态显示问候与可选每日提醒卡 | 未执行 |
| 右侧终端抽屉 `.editorwrap` | 默认 `max(320, round(width * 0.46))`；范围 `[320, max(320, width - (sidebar ? 288 : 0) - 350)]` | `terminalOpen` 时挂载 `.wb-sash-terminal` 与 `has-terminal` 类 | 未执行 |

### 2.4 `AgentBar` 双形态与响应式断点

- **紧凑态（`compact`）**：渲染输入栏 `.wb-model` 胶囊按钮（`cpu` 图标 + 模型名 + `caret` + 工具/门禁合并徽章），点击聚焦触发点并打开模型选择/弹窗。
- **标准态**：渲染 `data-testid="agent-bar-capsule"`（网关在线/离线圆点 + 模型名 + 上下文档位 + 可选工具/门禁徽章 + 可选模式切换）。
- **断点汇总**：`≥1280px`（预览宽 `384px`）、`≤939px`（显示 `.wb-rail-toggle` 与左栏关闭按钮、预览上限 `70%`）、`≤824px`（左栏浮层）、`≤720px`（隐藏 `.wb-run`/`.wb-db`/`.wb-notifications`，助手/预览全宽并隐藏 sash）、`≤648px`（`App.tsx` 自动收起侧栏）、`≤520px`（紧凑状态栏并隐藏 UTF-8）；容器查询：欢迎页 `<330px` 按钮竖排、输入栏 `<305px` 隐藏语音按钮。

---

## 三、布局记忆、工作区与会话防串位矩阵

| 存储键 / 机制 | 写入模块 | 归一化与兜底 | 跨重启与防串位行为 |
| --- | --- | --- | --- |
| `openlumind.ui-mode` | `app/layoutPreference.ts` | 仅认 `"desktop"`，其余（含历史 `"game"`）回退 `"ide"` | 重启恢复原模式；`App.tsx` 同步 `data-ui-mode` 与 `agentBarModel` |
| `openlumind.workbench.layout.v1` | `features/workbench/workbenchLayout.ts` | 栏宽/高钳制到合法区间，页签枚举校验，损坏 JSON 回默认 | 拖拽 `120ms` 防抖落盘，模式切换保留左/中/右页签与栏宽 |
| `openlumind.desk-group` / `desk-sort` / `sidebar.timeCollapsed.v1` | `features/sidebar/` | 枚举与布尔集合校验 | 重启保持会话分组、排序与时间段折叠态 |
| `openlumind.last-session.v1` | `app/sessionResume.ts` | 仅记住索引中存在、未关闭、未删除且 `project === root` 的会话 | 启动异步校验 `saved.root === currentRoot` 且无现有消息时才恢复，绝不串项目 |
| **`editorStore.pruneWorkspaceTabs`**（本轮 R02 修复） | `features/editor/editorStore.ts` + `app/bootstrap.ts` | `normalizeEditorPath` + `isPathInsideRoot` 严格边界匹配（冷启动 `previousRoot === null` 不触发） | 切换工作区时关闭归属 `previousRoot` 且不在 `nextRoot` 下的**干净标签**并清理过期 `revealTarget`；**`dirty === true` 未保存标签与独立外部文件严格保留** |

---

## 四、S01–S03 场景验收记录表（按 `original-app-parity.md` 第 6 节口径）

| 场景 | 版本与检查方式 | 原版预期（静态参照） | Next 当前结果与证据 | 外观 | 交互 | 实效 | 余项 |
| --- | --- | --- | --- | --- | --- | --- | --- |
| S01 启动与欢迎页 | `d76c74d2` 后源码 + SSR 测试（`next-r02-layout-parity.test.mjs`）+ 前序 `ffa4e6e8` 冒烟 | 新资料启动、欢迎页双态、最近项目 ≤6 条、首屏不闪错布局 | 欢迎页空态/已开态均已实现，最近项目上限 6 条；`readLayout` 缺值稳落 `ide`；`ffa4e6e8` 冷启动恢复无重放 | 未执行 | 部分通过（Web/SSR） | 部分通过（前序 `ffa4e6e8` 冒烟） | 缺原版成对图与新集中包实测 |
| S02 编辑器与跨项目切换 | 本轮新增 `editorStore.pruneWorkspaceTabs` + `bootstrap.ts` 接线 + 单测与变异校验 | 切换工作区不残留上一项目干净标签，脏文件绝不丢弃 | 已修复 `ffa4e6e8` 真机发现的 `sum-desktop/sum.mjs` 标签残留；干净旧标签自动关闭、脏标签/外部文件/子目录标签保留，`activeTab` 正确回退 | 未执行 | 通过（单测+变异） | 通过（单测，待新包复验） | 待下次集中重编隔离包真机复验 |
| S03 对话布局与双模式切换 | `WindowFrame`/`WorkbenchCanvas` SSR + `ui7-interaction.test.mjs`（11/11）+ `desktop-terminal-toggle.test.mjs` | 双模式 `desktop`/`ide`、`data-desk-*` 六属性契约、390px 不溢出 | `WindowFrame` 仅渲染 `desktop`/`ide`（无 `game`），交通灯安全区按 `--ui-zoom` 换算，`syncDesktopDocument` 六属性切回 `ide` 时完整清除；390px 窄屏实测无截断 | 未执行 | 通过（Browser+SSR） | 通过（存储/DOM 契约） | 缺原版 1440/1180/880 同场景叠图 |

---

## 五、已记录待补项

1. **原版同场景叠图**：需取得日常正式版（`83258131…`）后按 1440×900 / 1180×760 / 880×560 采集 S01–S03 原图、Next 图、并排图与叠图。
2. **真机复验**：下次集中重编隔离包时一并复验 `cae72887`（带密钥模型保存）、R04（多窗口 `storage` / `voiceStyle` 4 档 / 跨窗口语言）与 R02（`sum-desktop` → `sum-ide` 编辑器标签清理）。
3. **跨窗口 `openlumind.ui-mode`**：`layoutPreference.ts` 当前仅在读写与重启时同步，未挂 `storage` 监听（后续如有双窗口联调需求再补）。
