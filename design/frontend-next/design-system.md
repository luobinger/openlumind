---
status: active
verified_at: 2026-12-23
source_of_truth: product/app/src-next/styles/tokens.css
---

# 纯源码设计系统与视觉验收矩阵

## 1. 核心色板与 Token 契约

[`tokens.css`](../../product/app/src-next/styles/tokens.css) 固化双色视觉契约，严禁在业务组件内硬编码偏离主题的随机主色：

| Token | 亮色值 | 暗色值 | 语义约束 |
| :--- | :--- | :--- | :--- |
| `--accent` | `#0ac8a1` | `#0ac8a1` | 青绿主强调色 |
| `--accent-solid` | `#007460` | `#0ac8a1` | 主按钮、聚焦环与高对比实底强调色 |
| `--accent-2` | `#d97757` | `#d97757` | 暖橘辅助提示色（**仅用于次级提示/徽标，禁止替代主按钮或聚焦环**） |
| `--ui-zoom` | `1`（范围 `[0.5, 2]`） | `1`（范围 `[0.5, 2]`） | 首帧缩放变量，驱动 macOS 红绿灯安全区间距计算 |

## 2. V3 四套静奢阅读配色与正文层次

正文阅读体系继承并纯源码化 V3 四套静奢阅读配色（**松烟玫瑰 / 千里青绿 / 羊绒焦糖 / 单色**，定义于 [`preferences.css`](../../product/app/src-next/styles/workbench/preferences.css) 与 [`types.ts`](../../product/app/src-next/features/preferences/types.ts)）：

- **结构化四色层次**：保持正文标题、正文体、引述/代码块与元信息（`ol-reading-meta`）的清晰对比；禁止使用正则猜词给正文随机上色。
- **字号与字体栈**：界面系统字体锁定原生无衬线栈，阅读字号与字体调节统一收口于阅读设置入口（`localStorage["openlumind.reading.v1"]`）。

## 3. macOS 原生窗口材质与首帧 `--ui-zoom`

- **macOS `NSVisualEffectView` 回执门控（[ADR-008](../decisions/ADR-008_macos-native-window-material.md)）**：
  - 仅在检测到宿主 `window.__TAURI_INTERNALS__.invoke` 时调用 `window_material_sync(theme)`；
  - 仅当宿主返回 `{ material: true, reduceTransparency: false }` 时挂载 `data-ol-material="on"` 开启外框半透明材质；非 macOS、浏览器预览态或系统开启「降低透明度」时自动回退实底；正文编辑器、终端、对话卡片与整窗设置浮层始终保持实底。
- **首帧 `--ui-zoom` 同步（[`firstFrame.ts`](../../product/app/src-next/app/firstFrame.ts)）**：
  - 在 React 首次提交前同步执行 `syncInitialUiZoom`，从 `localStorage["openlumind.ui-zoom"]`（见 [`preferenceKeys.ts`](../../product/app/src-next/core/storage/preferenceKeys.ts)）读取并夹紧至 `[0.5, 2]` 后写入 `rootElement.style.zoom` 与 `--ui-zoom`，消除 macOS 交通灯间距（`calc(84px / var(--ui-zoom))`）的首帧跳变。

## 4. 八类正文信息卡片（Solar）

依托微内核 `cardRenderers` 注册表实现 8 类结构化信息卡片渲染，保持与既有 `answer_core` 契约一致：

- `summary`（摘要卡）、`kpi`（指标卡）、`cards`（多卡片网格）、`spec`（规格参数卡）、`compare`（对比卡）、`steps`（步骤流）、`check`（核验清单）以及 Callout 提示块。
- 必须保留流式防抖渲染、畸形 JSON/YAML 原文回退、XSS 安全拦截与外层 `ErrorBoundary` 舱壁隔离。

## 5. 网页预览验收矩阵

所有 UI 阶段改动在打包前必须先通过 `npm run dev:next` 拉起网页预览，并在隔离浏览器完成 **2 × 4 × 2** 矩阵巡检（0 控制台错误、0 水平溢出、实底/透明层次正确）：

| 维度 | 取值 |
| :--- | :--- |
| **明暗主题（2）** | `light` / `dark` |
| **静奢阅读配色（4）** | 松烟玫瑰 / 千里青绿 / 羊绒焦糖 / 单色 |
| **应用模式（2）** | `ide` / `desktop`（已按 2026-12-19 产品决策收敛为 `IDE` / `Desktop` 双模式，移除 `Game` 模式） |

> **模式与菜单口径**：上述「应用模式（2）」是布局模式（`openlumind.ui-mode`），顶栏切换文案为「代码」/「对话」；对话框内的执行方式菜单有 **3 项**（`Ask` / `Agent` / `Plan`），与布局模式不同。顶栏菜单项按布局模式过滤：IDE 专用项（新建文件/保存/撤销/查找/文件管理器/实时预览等）在 Desktop 隐藏，Desktop 另有「连接远程机器…」并在工具菜单增加「打开 Git」，侧栏切换文案也按模式区分。
>
> **验证边界（2026-12-19 @ `2e35dbbd` 历史审核；2026-12-20 第一批 S `a03db25c`、第二批 AC `5a530d00`、第三至第四批 AP `68607622` 与第五批 AV63 `b412d6ac` 补充）**：UI-7 合并后只对输入框执行方式菜单与「语气与压缩」弹层做过有限 Web 预览点测；UI-7B（9 文件）与 UI-7C（14 文件）未新增测试文件、缺交互证据；设置页、顶栏菜单、快捷键改键、Plan 执行按钮与工作台面板未逐个点测，Plan「只读方案 → 显式确认执行」需真实网关，未实测。第一批 S `a03db25c` 已合入 H2 顶栏与输入区交互修复并新增 `ui7-interaction.test.mjs` **9/9**（隔离 Chromium，1440×900 与 390×844，覆盖顶栏菜单/焦点、执行方式菜单、语气与压缩弹层、深色 `color-scheme`、侧栏/助手标签、窄屏输入区）；第二批 AC `5a530d00` 的 W/W2 拆分懒加载面板/设置页签并修 ModelDialog 生命周期，AB 修快速模型菜单定位与锚点跟随（AC 交付记录：隔离 Web 390×800 与 1440×900 菜单间距 8px、完整设置居中、键盘恢复）；第三至第四批 AP `68607622` 的 `ask_user` 仅接通标准 questions 问题卡队列（真实交互宿主 + Agent；Plan 只读、Ask 零工具、子代理无权；取消/切换/停止/卸载不伪造答案）与本地 `knowledge_search`（受限 schema、仅 `curated`/`official_docs`）、Plan 同批收紧/持久化与 `load_guide` 指南链路，均有本地隔离夹具/浏览器回归；第五批 AV63 `b412d6ac` 的 AZ 本树实跑仅覆盖两态离线各 105 文件 / 1080 断言与定向回归 167/167（前端产品未变，未重跑全量），AV63 外部回报（工单 5050 中 5048/0/2、并集 219/219、负责人导出十一文件含 task 206/206，与并集重叠不累计）与 AZ 实跑分列；**仍为隔离浏览器/Web 与组件回归，不是真机、真实模型或端到端验收，不能替代真机 Tauri 验收**，正式门禁 `pending`，P0-3（`task_create.scope` 未接）、工具契约 17 部分/60 缺失、真实模型/WKWebView/真机桌面未验收，候选未合回/未推送/未安装，不能上线；实际安装未变（`83258131…`）。Phase 3/UI-1/2/3 的网页实拍同样不能替代真机验收。
