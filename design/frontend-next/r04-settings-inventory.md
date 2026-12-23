---
status: active
verified_at: 2026-12-23
source_of_truth: product/app/src-next/
---

# R04 全设置逐字段清点与消费者矩阵

本清单按 [原 APP 全界面复刻方案与执行交接](original-app-parity.md) 第 3、5 节要求，对 `product/app/src-next/` 中全部 **20 个已注册设置页签**（含微内核插件 `rea-module`）与 **1 个快捷设置弹层（`QuickSettings.tsx`）** 完成源码级逐字段清点、真实消费者核查与同步行为验收。

> **基线与红线**：
> - 本轮**不重编隔离包或安装包**；现有留存隔离包仍为 `ffa4e6e8`（源自 `eb64ae5e`，不含 `cae72887` 与本轮 R04 同步修复）。
> - 本机 `~/Applications/` 与 `/Applications/` 未检出日常正式版 `OpenLumind.app`（`83258131…`），缺失原版实机成对截图，因此**全部「外观」列统一标注「未执行」**，不宣称像素级一致。
> - 会员边界核查：全部 20 个设置页及搜索索引中**零可见**会员、套餐、余额、充值、账单、订阅或广告模式入口。

---

## 一、20 个设置页签与快捷设置总览

| # | 分组 | 页签 ID | 标题 | 归属组件 | 索引机制与条目数 | 英文正文翻译 | 读写状态概览 | 外观对照 |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| 1 | 设置 | `general` | 常规 | `features/settings/GeneralTab.tsx` | 静态 `SETTINGS_SEARCH_INDEX`（10：7 可见 + 3 隐藏） | ✅ 已翻译 | 7 可见全接入 + 3 隐藏保留 | 未执行 |
| 2 | 设置 | `appearance` | 外观 | `features/settings/AppearanceTab.tsx` | 静态 `SETTINGS_SEARCH_INDEX`（17） | ✅ 已翻译 | 10 项已接入 + 7 项只读缺口（+ 阅读弹窗 8 字段） | 未执行 |
| 3 | 设置 | `editor` | 编辑器 | `features/settings/EditorTab.tsx` | 静态 `SETTINGS_SEARCH_INDEX`（17：15 可见 + 2 隐藏） | ✅ 已翻译 | 17 项全接入（15 可见 + 2 隐藏） | 未执行 |
| 4 | 设置 | `shortcuts` | 快捷键 | `features/settings/ShortcutsTab.tsx` | 按项 `SETTINGS_ITEM_INDEX`（33 动态动作 + 1 重置 = 34） | ✅ 已翻译 | 全部可改键与重置（`view.explorer` 默认隐藏） | 未执行 |
| 5 | AI | `agent` | 智能体 | `features/settings/AgentTab.tsx` | 静态 `SETTINGS_SEARCH_INDEX`（16：15 可见 + 1 隐藏） | ✅ 已翻译 | 15 可见全接入（含 2 动态列表）+ 1 隐藏保留 | 未执行 |
| 6 | AI | `security` | 隐私与安全 | `features/settings/SecurityTab.tsx` | 静态 `SETTINGS_SEARCH_INDEX`（21） | ✅ 已翻译 | 9 项真实读写/探测 + 12 项只读缺口 | 未执行 |
| 7 | AI | `computer` | 操作电脑 | `features/settings/ComputerTab.tsx` | 静态 `SETTINGS_SEARCH_INDEX`（14） | ❌ 诚实提示 | 4 项 TCC/调用层状态 + 10 项只读缺口 | 未执行 |
| 8 | AI | `memory` | 个性化 | `features/memory/MemoryRulesView.tsx` | 按项 `SETTINGS_ITEM_INDEX`（13） | ❌ 诚实提示 | 全接入真实文件与凭据拦截（自适应旋钮未接入） | 未执行 |
| 9 | AI | `routing` | 智能路由 | `features/settings/RoutingTab.tsx` | 静态 `SETTINGS_SEARCH_INDEX`（5） | ❌ 诚实提示 | 1 跳转按钮 + 5 项只读缺口 | 未执行 |
| 10 | AI | `models` | 模型管理 | `features/models/ModelDialog.tsx` + `ModelPages.tsx` | 按项 `SETTINGS_ITEM_INDEX`（19） | ❌ 诚实提示（组件内置 `en`） | 全接入网关与 0600 凭据库（见 R01） | 未执行 |
| 11 | 扩展 | `extensions` | 插件 | `features/extensions/ExtensionsMarketView.tsx` + `MarketplaceSection.tsx` | 按项 `SETTINGS_ITEM_INDEX`（8） | ❌ 诚实提示 | 全接入本地/内置/在线市场（固定源） | 未执行 |
| 12 | 扩展 | `mcp` | MCP | `features/mcp/McpSettingsView.tsx` | 按项 `SETTINGS_ITEM_INDEX`（13） | ❌ 诚实提示 | 全接入 `mcp.json` 与生命周期门控 | 未执行 |
| 13 | 扩展 | `skills` | 技能 | `features/skills/SkillsSettingsView.tsx` | 按项 `SETTINGS_ITEM_INDEX`（7） | ❌ 诚实提示 | 全接入用户可编辑/项目只读 `SKILL.md` | 未执行 |
| 14 | 扩展 | `office` | Office | `features/settings/OfficeTab.tsx` | 静态 `SETTINGS_SEARCH_INDEX`（8） | ✅ 已翻译 | 2 已接入 + 3 只读探测 + 3 只读缺口 | 未执行 |
| 15 | 扩展 | `rea-module` | REA 逆向取证 | `features/rea/ReaPanel.tsx`（`defaultReaPlugin.ts` 注册） | 按项 `SETTINGS_ITEM_INDEX`（11） | ❌ 诚实提示 | 全接入，默认关闭（ADR-006） | 未执行 |
| 16 | 高级 | `labs` | 实验功能 | `features/settings/LabsTab.tsx` | 静态 `SETTINGS_SEARCH_INDEX`（9） | ✅ 已翻译 | 6 项只读缺口 + 3 项常开/已接入运行态 | 未执行 |
| 17 | 高级 | `about` | 关于 | `features/settings/AboutTab.tsx` | 静态 `SETTINGS_SEARCH_INDEX`（8） | ✅ 已翻译 | 6 项元数据/更新状态机 + 2 项只读缺口 | 未执行 |
| 18 | 高级 | `ssh` | SSH 远程 | `features/ssh/SshPanel.tsx` | 按项 `SETTINGS_ITEM_INDEX`（15） | ❌ 诚实提示 | 全接入 `~/.ssh` 与系统钥匙串 | 未执行 |
| 19 | 高级 | `proxy` | 代理抓包 | `features/proxy/ProxyPanel.tsx` | 按项 `SETTINGS_ITEM_INDEX`（8） | ❌ 诚实提示 | 全接入真实 `mitmdump` 子进程 | 未执行 |
| 20 | 高级 | `diagnostics` | 系统诊断 | `features/diagnostics/DiagnosticsView.tsx` | 按项 `SETTINGS_ITEM_INDEX`（14） | ❌ 诚实提示 | 全接入健康/TCC/日志尾（`check_errors` 显式标注占位） | 未执行 |
| 21 | 入口 | QuickSettings | 快捷设置 | `app/QuickSettings.tsx` | 非设置页内搜索 | ✅ 已翻译 | 主题 3 档 + 字号步进 + 5 个跳转入口 | 未执行 |

> **别名映射（`SETTINGS_TAB_ALIASES`）**：`settings→general`、`layout→appearance`、`reading→appearance`、`privacy→security`、`personalization→memory`、`plugins→extensions`、`experiments/experimental→labs`、`computer-use→computer`、`model-management→models`、`smart-routing→routing`、`rea→rea-module`。

---

## 二、逐页、逐分区、逐字段清点矩阵

### 2.1 `general`（常规 · `GeneralTab.tsx`）

| 分区（默认折叠） | 行序 / 控件 | 文案与提示 | 类型与选项顺序 | 默认值与范围 | 可见 / 禁用条件 | 搜索词 / 锚点 | 读取与保存位置 | 真实消费者 | 取消 / 重置行为 | 重启与多窗口同步 | 外观 |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| 语言（展开） | 1 · `SettingsSelect` | 软件语言；英语覆盖核心页与框架 | 枚举：`zh-CN`（简体中文）、`en-US`（English） | `zh-CN`；仅两档 | 常显 | `软件语言`（静态） | `openlumind.locale` + `openlumind.general.v1.language` + 宿主 `ui_language_save`（不进桌面 mirror） | `shared/i18n/store.ts`（`<html lang>`）、`app/firstFrame.ts`、`chatOrchestratorRequest.ts`、`chatPreferencePrompt.ts` | 「恢复默认设置」重置为 `zh-CN` | 重启由 `firstFrame.initLocale` 恢复；Monaco 自带菜单需重载；跨窗口 `openlumind.locale` 已由 `subscribeLocaleStorage` 实时同步（零回写） | 未执行 |
| 语言（展开） | 2 · `SettingsSelect` | 国家/地区；默认按系统时区自动识别 | 枚举：`auto`、`CN`、`US`、`GB`、`JP`、`KR`、`DE`、`ES`、`PT`、`BR`、`RU`、`CA`、`AU`、`SG` | `auto`；14 项白名单（回退读取 `lumind-ide-country`） | 常显 | `国家/地区`（静态） | `openlumind.general.v1.country` + 桌面 mirror；探测 `ui_geo_country` | `chatOrchestrator.ts`、`chatOrchestratorRequest.ts`（`x-ide-region`）、`chatPreferencePrompt.ts` | 「恢复默认设置」重置为 `auto` | 本轮已补 `generalPreferences.ts` 跨窗口 `storage` 同步，不回写 | 未执行 |
| 对话（展开） | 1 · `Switch` | 显示对话时间线；智能体模式右侧时间线 | `boolean` | `false` | 常显（仅 `desktop` 模式显示 UI） | `显示对话时间线`（静态） | `openlumind.general.v1.showTimeline` + 桌面 mirror | `app/App.tsx:1020`、`features/chat/ui/ChatStreamView.tsx:312` | 「恢复默认设置」重置为 `false`（`general.reset.detail` 已明列） | 本轮已补跨窗口 `storage` 同步 | 未执行 |
| 对话（展开） | 2 · `Switch` | 显示发送时间；用户消息下方时间 | `boolean` | `false` | 常显 | `显示发送时间`（静态） | `openlumind.general.v1.showSendTime` + 桌面 mirror | `app/App.tsx:1021`、`ChatStreamView.tsx`、`MessageBubble.tsx:255` | 「恢复默认设置」重置为 `false`（`general.reset.detail` 已明列） | 本轮已补跨窗口 `storage` 同步 | 未执行 |
| 对话（展开） | 3 · `Switch` | 自动恢复未完成任务（带「了解详情」） | `boolean` | `true` | 常显 | `自动恢复未完成任务`（静态） | `openlumind.general.v1.autoRecoverOnCrash` + 桌面 mirror | `app/App.tsx:247` → `useDraftAutoResume` | 「恢复默认设置」重置为 `true`（`general.reset.detail` 已明列） | 本轮已补跨窗口 `storage` 同步 | 未执行 |
| 窗口（**隐藏**） | 1 · `Switch` | 后台系统通知；失焦 >10s 或审批时通知 | `boolean` | `true` | `SHOW_NEXT_ONLY_GENERAL_SECTIONS=false` 隐藏 | `hidden: true` | `openlumind.general.v1.notificationsEnabled` + 桌面 mirror | `app/bootstrap.ts:262` → `notificationController.setEnabled` | 重置不改动 | 隐藏保留，已随 `generalPreferences` 同步 | 未执行 |
| 窗口（**隐藏**） | 2 · `SettingsReadOnlyValue` | 关闭窗口时隐藏到后台；运行时固定开启 | 只读 | `true` | `SHOW_NEXT_ONLY_GENERAL_SECTIONS=false` 隐藏 | `hidden: true` | `openlumind.general.v1.closeToBackground` + 桌面 mirror | **仅只读展示**；桌面壳固定隐藏后台（`windowLifecycle.ts`） | 无 | 固定开启 | 未执行 |
| 团队（**默认折叠**） | 1 · `Switch` | 智能体团队（带「了解详情」） | `boolean` | `true` | 常显 | `智能体团队`（静态） | `openlumind.general.v1.agentTeam` + 桌面 mirror | `bootstrap.ts:448`、`chatOrchestrator.ts:646`、`chatOrchestratorRequest.ts:75`、`chatPreferencePrompt.ts:120`、`toolContract.ts` | 「恢复默认设置」**保留不重置** | 本轮已补跨窗口 `storage` 同步 | 未执行 |
| 无标题尾区（不可折叠，**隐藏**） | 1 · `Button` + `<input type=file>` | 导入本机偏好（最多 512 KiB，仅缺项写入） | 文件选择 `.json` | — | `SHOW_NEXT_ONLY_GENERAL_SECTIONS=false` 隐藏 | `hidden: true` | `preferenceImport.ts`（只读导入选中文件，绝不枚举存储） | `importPreferenceCopy` | 仅插入缺失键，不覆盖已有值 | 提示重启后全部生效 | 未执行 |
| 无标题尾区（不可折叠） | 2 · `Button` | 恢复默认 / 恢复默认设置（带「了解详情」） | 操作按钮 | — | 常显 | `恢复默认`（静态） | 调用 `handleLanguageChange("zh-CN")`、`updateState(...)`、`onSetThemeMode("light")`、`onLayout("ide")`、`onReset()` | 见左 | 重置语言/地区/缩放/对话 3 项/编辑器 17 项/主题(`light`)/布局(`ide`)/阅读 7 项；保留 `agentTeam`、智能体/安全/电脑开关、模型与快捷键 | 立即写入并同步 | 未执行 |

### 2.2 `appearance`（外观 · `AppearanceTab.tsx` + 阅读设置 `<dialog>`）

| 分区（默认折叠） | 行序 / 控件 | 文案与提示 | 类型与选项顺序 | 默认值与范围 | 可见 / 禁用条件 | 搜索词 / 锚点 | 读取与保存位置 | 真实消费者 | 取消 / 重置行为 | 重启与多窗口同步 | 外观 |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| 顶部卡片区 | 1–2 · 卡片按钮 | 浅色 / 深色缩略图卡 | 枚举：`light`、`dark` | 默认 `themeMode="system"`，按系统解析 | 常显 | `浅色`、`深色`（静态） | `openlumind.ui-theme` + `openlumind.followSystem="0"` | `preferencesStore.ts` + `domSync.ts`（`data-theme`、`.dark`）+ `windowMaterialSync.ts` | 「恢复默认设置」设为 `light` | `preferencesStore.ts` 已监听 `storage` 实时同步 | 未执行 |
| 正文阅读（展开） | 1 · `StepControl` | 正文字号；14–20 px | 整数：`[14,15,16,17,18,19,20]` | `16` | 边界禁用 −/+ | `正文字号`（静态） | `openlumind.reading.v1.size` | `domSync.ts`（`--ol-size`） | 阅读弹窗「恢复默认」/「恢复默认设置」→ `16` | `preferencesStore` 已监听 `storage` | 未执行 |
| 正文阅读（展开） | 2 · 链接按钮 | 阅读设置（打开 `<dialog>`） | 弹窗触发器 | — | 常显 | `阅读设置`（静态） | 弹窗 8 字段见下表 | `appearancePort.onUpdate` | 弹窗内「恢复默认」只重置阅读 7 项，不动主题 | 同上 | 未执行 |
| 界面模式（展开） | 1 · `SettingsSelect` | 布局；编辑器/智能体 | 枚举：`ide`、`desktop` | `ide` | 常显 | `布局`（静态） | `openlumind.ui-mode`（`layoutPreference.ts`） | `App.tsx` + `syncDesktopDocument` + `agentBarModel` | 「恢复默认设置」重置为 `ide` | 重启恢复；未挂跨窗口 `storage` 监听 | 未执行 |
| 界面模式（展开） | 2 · `Badge` | 新外观；暂不支持切换旧版 | 只读 | 新版工作台 | 常显 | `新外观`（静态） | 无 | **未接通（只读说明）** | 无 | — | 未执行 |
| 界面模式（展开） | 3 · `SettingsSelect` | 界面缩放；50%–200% | 14 档：`0.5,0.6,0.7,0.75,0.8,0.9,1,1.1,1.2,1.25,1.3,1.5,1.75,2` | `1`（范围 `[0.5,2]`） | 常显 | `界面缩放`（静态） | `openlumind.ui-zoom` + `openlumind.general.v1.uiZoom` + 桌面 mirror | `applyUiZoomToDocument`（`style.zoom` / `--ui-zoom`）+ `firstFrame.ts` + `boundsSync.ts` | 「恢复默认设置」重置为 `1` | 本轮已补 `generalPreferences.ts` 监听 `UI_ZOOM_KEY` 与 `GENERAL_SETTINGS_KEY` 跨窗口同步 | 未执行 |
| 界面模式（展开） | 4–5 · `SettingsGapList` | 开场动画 / 重看开场 | 只读缺口 | 未接入 | 常显 | 静态索引同名 | 无 | **未接通（只读缺口）** | 无 | — | 未执行 |
| 桌面伙伴（**默认折叠**） | 1–4 · `SettingsGapList` | 显示桌面伙伴 / 桌面伙伴工坊 / 天气 / 提醒 | 只读缺口 | 未接入 | 常显 | 静态索引同名 | 无 | **未接通（只读缺口）** | 无 | — | 未执行 |
| 应用图标（**默认折叠**） | 1 · 只读 Logo | 软件图标 | 只读 | OpenLumind 固定图标 | 常显 | `软件图标`（静态） | 无 | **未接通（不可自定义）** | 无 | — | 未执行 |
| 软件皮肤（**默认折叠**） | 1 · `SettingsGapList` | 自定义软件皮肤 | 只读缺口 | 未接入 | 常显 | `自定义软件皮肤`（静态） | 无 | **未接通（只读缺口）** | 无 | — | 未执行 |
| 无标题尾区（不可折叠） | 1 · `Switch` | 跟随系统 | `boolean` | `true`（`themeMode==="system"`） | 常显 | `跟随系统`（静态） | `openlumind.followSystem` + `openlumind.ui-theme` | `preferencesStore.ts`（含 `matchMedia` 监听）+ `domSync.ts` | 「恢复默认设置」切到 `light`（`followSystem=0`） | 已监听 `storage` 与系统配色变化 | 未执行 |
| 无标题尾区（不可折叠） | 2 · `Badge` | 窗口材质；原生透明材质 / 实底模式 | 只读运行态 | 依平台与降透开关 | 常显 | `窗口材质`（静态） | IPC `window_material_sync`（不写 storage） | `windowMaterialSync.ts`（`data-ol-material="on"`） | 无 | 窗口 focus 与主题切换时重同步 | 未执行 |

**阅读设置弹窗（`<dialog class="ol-reading-dialog">`，独立 8 项，无搜索锚点）**：

| 序号 / 控件 | 字段 | 选项顺序与范围 | 默认值 | 存储键 | 真实消费者 | 重置 |
| --- | --- | --- | --- | --- | --- | --- |
| 1 · `<select>` | 正文字体 `font` | `系统黑体`、`宋体`、`楷体` | `系统黑体` | `openlumind.reading.v1.font` | `domSync.ts`（`data-ol-font`） | 弹窗「恢复默认」/ 全局重置 |
| 2 · `<select>` | 正文字号 `size` | `14,15,16,17,18,19,20` px | `16` | `openlumind.reading.v1.size` | `domSync.ts`（`--ol-size`） | 同上 |
| 3 · `<select>` | 阅读密度 `density`（派生） | `紧凑`(1.6/10)、`标准`(1.7/12)、`舒适`(2/18)、`自定义`(disabled) | `标准` | 派生自 `leading`+`gap` | `preferencesStore.setDensity` | 同上 |
| 4 · `<select>` | 阅读宽度 `width` | `34,38,42,48,56` em | `42` | `openlumind.reading.v1.width` | `domSync.ts`（`--ol-width`） | 同上 |
| 5 · `<select>` | 行距 `leading` | `1.5,1.6,1.7,1.8,1.9,2` 倍 | `1.7` | `openlumind.reading.v1.leading` | `domSync.ts`（`--ol-leading`） | 同上 |
| 6 · `<select>` | 段间距 `gap` | `8,10,12,14,16,18,20,24` px | `12` | `openlumind.reading.v1.gap` | `domSync.ts`（`--ol-gap`） | 同上 |
| 7 · `<select>` | 正文配色 `palette` | `松烟玫瑰`、`千里青绿`、`羊绒焦糖`、`单色` | `松烟玫瑰` | `openlumind.reading.v1.palette` | `domSync.ts`（`data-ol-palette`） | 同上 |
| 8 · `<select>` | 代码块主题 `code` | `跟随界面`、`瓷白`、`石墨` | `跟随界面` | `openlumind.reading.v1.code` | `domSync.ts`（`data-ol-code`） | 同上 |

### 2.3 `editor`（编辑器 · `EditorTab.tsx`，全 17 项存 `openlumind.general.v1.editor` + 桌面 mirror）

| 分区（默认折叠） | 行序 / 控件 | 文案与提示 | 类型与选项顺序 | 默认值与范围 | 可见 / 禁用条件 | 搜索词 | 真实消费者 | 重置 | 重启与多窗口同步 | 外观 |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| 字体（展开） | 1 · `SettingsSelect` | 字体 | 枚举：`default`、`SF Mono`、`Menlo`、`Monaco`、`System Monospace` | `default` | 常显 | `字体` | `monacoOptions` → `EditorPanel.tsx` | 「恢复默认设置」回默认 | 本轮已随 `generalPreferences` 跨窗口同步 | 未执行 |
| 字体（展开） | 2 · `StepControl` | 编辑器字号（px） | 整数 `8..48` | `13` | 边界禁用 −/+ | `编辑器字号` | `monacoOptions` → `EditorPanel.tsx` | 同上 | 同上 | 未执行 |
| 字体（展开） | 3 · `StepControl` | 行高（`0 = 自动`） | 整数 `0..60` | `0` | 边界禁用 −/+ | `行高` | `monacoOptions` → `EditorPanel.tsx` | 同上 | 同上 | 未执行 |
| 显示（展开） | 1 · `SettingsSelect` | 自动换行 | 枚举：`off`、`on`、`wordWrapColumn`、`bounded` | `off` | 常显 | `自动换行` | `monacoOptions` → `EditorPanel.tsx`、`EditorFallback.tsx:49` | 同上 | 同上 | 未执行 |
| 显示（展开） | 2 · `StepControl` | Tab 宽度 | 整数 `1..8` | `4` | 边界禁用 −/+ | `Tab 宽度` | `monacoOptions` + `model.updateOptions`（`EditorPanel.tsx:682,750`）+ `EditorFallback.tsx:64` | 同上 | 同上 | 未执行 |
| 显示（展开） | 3 · `SettingsSelect` | 显示空白字符 | 枚举：`none`、`boundary`、`selection`、`trailing`、`all` | `selection` | 常显 | `显示空白字符` | `monacoOptions` → `EditorPanel.tsx` | 同上 | 同上 | 未执行 |
| 显示（展开） | 4 · `SettingsSelect` | 光标动画 | 枚举：`blink`、`smooth`、`phase`、`expand`、`solid` | `smooth` | 常显 | `光标动画` | `monacoOptions` → `EditorPanel.tsx` | 同上 | 同上 | 未执行 |
| 显示（展开） | 5 · `Switch` | 代码缩略图 | `boolean` | `true` | 容器宽 `<760` 且非 `0` 时 `EditorPanel` 临时关闭 | `代码缩略图` | `monacoOptions` + `EditorPanel.tsx:392,627,681` | 同上 | 同上 | 未执行 |
| 显示（展开） | 6 · `Switch` | 粘性滚动 | `boolean` | `true` | 常显 | `粘性滚动` | `monacoOptions` → `EditorPanel.tsx` | 同上 | 同上 | 未执行 |
| 显示（展开） | 7 · `Switch` | 括号配对着色 | `boolean` | `true` | 常显 | `括号配对着色` | `monacoOptions` → `EditorPanel.tsx` | 同上 | 同上 | 未执行 |
| 自动处理（**默认折叠**） | 1 · `Switch` | 自动保存 | `boolean` | `true` | 仅桌面端实际触发（`EditorPanel.tsx:695`） | `自动保存` | `EditorPanel.tsx:695-722` | 同上 | 同上 | 未执行 |
| 自动处理（**默认折叠**） | 2 · `Switch` | 自动改写标识符拼写（带详情） | `boolean` | `false` | 常显 | `自动改写标识符拼写` | `EditorPanel.tsx:521-526` | 同上 | 同上 | 未执行 |
| 自动处理（**默认折叠**） | 3 · `Switch` | AI 自动翻译中文标识符（带详情） | `boolean` | `false` | 常显 | `AI 自动翻译中文标识符` | `EditorPanel.tsx:467,550` → `editorAiPort.translateIdentifiers` | 同上 | 同上 | 未执行 |
| 自动处理（**默认折叠**） | 4 · `Switch` | 编辑器灰字补全 | `boolean` | `true` | 常显 | `编辑器灰字补全` | `EditorPanel.tsx:563` → `editorAiPort.completeInline` | 同上 | 同上 | 未执行 |
| 终端（**默认折叠**） | 1 · `StepControl`（**隐藏**） | 终端字号（px） | 整数 `8..48` | `13` | `SHOW_NEXT_ONLY_TERMINAL_ROWS=false` 隐藏 | `hidden: true` | `TerminalPanel.tsx:173,207,270`（**仍在消费**） | 同上 | 同上 | 未执行 |
| 终端（**默认折叠**） | 2 · `StepControl`（**隐藏**） | 终端行高 | 枚举：`1,1.2,1.4,1.6,1.8,2` | `1.4` | `SHOW_NEXT_ONLY_TERMINAL_ROWS=false` 隐藏 | `hidden: true` | `TerminalPanel.tsx:173,211,270`（**仍在消费**） | 同上 | 同上 | 未执行 |
| 终端（**默认折叠**） | 3 · `SettingsSelect` | 回滚行数 | 枚举：`1000,5000,10000,30000,100000,500000,1000000` | `100000` | 常显 | `回滚行数` | `TerminalPanel.tsx:173,217,270` | 同上 | 同上 | 未执行 |

### 2.4 `shortcuts`（快捷键 · `ShortcutsTab.tsx`）

| 区域 | 行序 / 控件 | 文案与提示 | 类型与选项 | 默认值与范围 | 可见 / 禁用条件 | 锚点 | 读写位置 | 真实消费者 | 取消 / 重置 | 重启与同步 | 外观 |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| 键位表（单列） | 1–33（`explorerEnabled` 时 34）· 键帽 + 「修改」按钮 | 33 个可见应用级命令（含 `file.*`、`view.*`、`tools.*`、`help.*`、`ui.escape`；`view.explorer` 仅 `explorerEnabled` 时显示） | 键盘录制（IME 保护；`Esc` 取消录制不关设置页；跨平台 `mod`/`ctrl` 归一 + 冲突抢占） | 见 `core/shortcuts/keybindings.ts` `SHORTCUT_DEFINITIONS`（默认绑键 14 项，无默认 20 项） | 未 hydrate 且无错误、或正在保存/重置时禁用 | `shortcuts:action:<actionId>` | `openlumind-shortcuts.json`（桌面 Tauri Store）+ `openlumind.keybindings.v1`（浏览器）；兼容旧名 `terminal.toggle` 等反向映射 | `app/shortcuts.ts` 全局分发器 | 录制时 `Esc` 取消；不随「恢复默认设置」清空 | 跨重启保留；无跨窗口 `storage` 监听 | 未执行 |
| 底栏动作 | 1 · `Button` | 全部恢复默认 | 操作按钮 | — | 未 hydrate 且无错误、或忙时禁用 | `shortcuts:reset` | `shortcutStore.resetAll()` | 全局分发器立即恢复默认键位 | 清空全部自定义改键 | 跨重启保留 | 未执行 |

### 2.5 `agent`（智能体 · `AgentTab.tsx`）

| 分区（默认折叠） | 行序 / 控件 | 文案与提示 | 类型与选项顺序 | 默认值与范围 | 可见 / 禁用条件 | 搜索词 | 读取与保存位置 | 真实消费者 | 重置 | 重启与多窗口同步 | 外观 |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| 说话时（展开） | 1 · `SettingsSelect` | 说话风格 | 枚举：`default`（标准）、`professional`（专业）、`natural`（自然）、`playful`（活泼） | `default` | 常显 | `说话风格`（含「专业」/ `professional`） | `openlumind.general.v1.voiceStyle` + 桌面 mirror | `App.tsx`、`chatOrchestrator.ts`、`chatOrchestratorRequest.ts:98`、`chatPreferencePrompt.ts:152`、`voiceStylePrompt.ts`、`ChatComposer.tsx:487`（两处已统一 4 档） | 全局重置保留 | 本轮已补跨窗口 `storage` 同步 | 未执行 |
| 干活时（展开） | 1 · `Switch` | 改动前审批（带详情） | `boolean`（开 = `strict` 保持或 `ask`，关 = `auto`） | 开（`defaultApprovalMode="ask"`） | 常显 | `改动前审批` | `openlumind.security.v1.defaultApprovalMode` | `bootstrap.ts` → `features/agent/approvalPolicy.ts` | 全局重置保留 | 本轮已补同窗口 `subscribeSecuritySettings` + `securityPort?.onChange` + 跨窗口 `storage` 同步 | 未执行 |
| 干活时（展开） | 2 · `Switch` | 直接改时先判风险 | `boolean` | `false` | 常显 | `直接改时先判风险` | `openlumind.general.v1.riskReview` + 桌面 mirror | `chatOrchestrator.ts:402,692`、`features/agent/toolLoop.ts:884` | 全局重置保留 | 本轮已补跨窗口 `storage` 同步 | 未执行 |
| 干活时（展开） | 3 · `Switch` | 实时跟随 | `boolean` | `true` | 常显 | `实时跟随` | `openlumind.general.v1.liveFollow` + 桌面 mirror | `app/App.tsx:578` | 全局重置保留 | 同上 | 未执行 |
| 干活时（展开） | 4 · `SettingsSelect`（**隐藏**） | 新任务 | 枚举：`ask`、`here`、`new-session` | `ask` | `SHOW_UNWIRED_NEW_TASK_POLICY=false` 隐藏 | `hidden: true` | `openlumind.general.v1.newTaskPolicy` + 桌面 mirror | **未接通**（无意图分类器） | 全局重置保留 | 隐藏保留 | 未执行 |
| 干活时（展开） | 5 · `SettingsSelect` | 主动性 | 枚举：`default`（中）、`high`（高） | `default` | 常显 | `主动性` | `openlumind.general.v1.proactivity` + 桌面 mirror | `chatPreferencePrompt.ts:101` | 全局重置保留 | 本轮已补跨窗口 `storage` 同步 | 未执行 |
| 干活时（展开） | 6 · `SettingsSelect` | Git | 枚举：`every-step`、`before-push`、`never` | `never` | 常显 | `Git` | `openlumind.general.v1.gitApproval` + 桌面 mirror | `app/agentPolicyGates.ts:104,112` | 全局重置保留 | 同上 | 未执行 |
| 干活时（展开） | 7 · `Switch` | 提交署名 | `boolean` | `true` | 常显 | `提交署名` | `openlumind.general.v1.commitAttribution` + 桌面 mirror | `bootstrap.ts:405` → `desktopToolDispatch.ts:469` → `priorityToolHandlers.ts:412` | 全局重置保留 | 同上 | 未执行 |
| 它能用的连接（展开） | 动态行 · `SettingsSelect` / 跳转按钮 | 无连接时显示「无」+ `MCP` 按钮；连接后逐服务选权限 | 枚举：`read`、`ask`、`act` | 缺省 `ask` | 仅 `enabled && connected` 可改，否则只读「已禁用」 | `它能用的连接` | `openlumind.general.v1.mcpPolicies` + 桌面 mirror | `app/agentPolicyGates.ts:37`、`app/agentSettingsPort.ts:49` | 全局重置保留 | 同上 | 未执行 |
| 工作流（**默认折叠**） | 1 · `Switch` | 动态工作流（带详情） | `boolean` | `true` | 常显 | `动态工作流` | `openlumind.general.v1.dynamicWorkflows` + 桌面 mirror | `chatPreferencePrompt.ts:119,141` | 全局重置保留 | 同上 | 未执行 |
| 工作流（**默认折叠**） | 2 · `Switch` | ultracode 关键词 | `boolean` | `true` | `dynamicWorkflows===false` 时禁用并显示关闭 | `ultracode 关键词` | `openlumind.general.v1.ultracodeKeyword` + 桌面 mirror | `chatPreferencePrompt.ts:141` | 全局重置保留 | 同上 | 未执行 |
| 工作流（**默认折叠**） | 3 · `SettingsSelect` | 工作流规模（带详情） | 枚举：`unrestricted`、`small`、`medium`、`large` | `medium` | 常显 | `工作流规模` | `openlumind.general.v1.workflowScale` + 桌面 mirror | `chatPreferencePrompt.ts:131` | 全局重置保留 | 同上 | 未执行 |
| 留下来的工作树（**默认折叠**） | 动态行 · 删除/确认/取消 | 展示 `gitStore.keptWorktrees`（名称/类型/分支/未提交/领先） | 二步删除确认 | — | `locked` 或无回调时禁用 | `留下来的工作树` | 实时 Git IPC（`loadSettingsWorktrees`） | `agentSettingsPort.ts` → `gitStore` | 确认前可取消 | 每次进入页签自动刷新 | 未执行 |
| 替你盯着的（展开） | 1 · `Switch` | 每天一张提醒卡（带详情） | `boolean` | `false` | 常显 | `每天一张提醒卡` | `openlumind.general.v1.dailyBrief` + 桌面 mirror | `App.tsx:213,269,1047` → `ChatStreamView.tsx:453` | 全局重置保留 | 本轮已补跨窗口 `storage` 同步 | 未执行 |
| 替你盯着的（展开） | 2 · 列表 + 「恢复」按钮 | 停在半路的活 | 只读列表 + 恢复按钮 | 浏览器预览为不可用 | 仅桌面端有断流草稿时显示「恢复」 | `停在半路的活` | 内存/会话草稿存储 | `agentSettingsPort.ts` → `chatOrchestrator` | 仅还原文本，不自动跑工具 | 实时来自 `chatMeta.pendingDrafts` | 未执行 |
| 替你盯着的（展开） | 3 · `SettingsReadOnlyValue` | 定时任务 | 只读运行态 | 桌面端读取 `ol8_agent_schedule` | 不可用/读取失败诚实展示 | `定时任务` | IPC `ol8_agent_schedule` | `App.tsx:218` → `agentSettingsPort` | 无 | 打开设置页或启用 `dailyBrief` 时拉取 | 未执行 |

### 2.6 `security`（隐私与安全 · `SecurityTab.tsx`）

| 分区（默认折叠） | 行序 / 控件 | 文案与提示 | 类型与选项顺序 | 默认值与范围 | 可见 / 禁用条件 | 搜索词 | 读取与保存位置 | 真实消费者 | 重置 | 重启与多窗口同步 | 外观 |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| 页头操作 | `Button` | 刷新 | 操作按钮 | — | 常显 | — | 重查 `secret_vault_list`、`permission_status`、`sandbox_available` | 本页状态 | 无 | 手动触发 | 未执行 |
| 公司资料保护（展开） | 1 · 只读缺口 | 保护公司资料 | 只读 | 未接入 | 常显 | `保护公司资料` | 无 | **未接通（只读缺口）** | 无 | — | 未执行 |
| 工作与数据（**默认折叠**） | 1 · `Badge`（动态） | 工作区可写根目录 | 只读（无工作区显示 `0 个`） | 实时 `workspaceRoots` | 常显 | `工作区可写根目录` | `workspaceStore` | 路径门禁 fail-closed | 无 | 随工作区切换更新 | 未执行 |
| 工作与数据（**默认折叠**） | 2 · `Badge` | 五项安全门禁 | 只读常开 | 生效中 | 常显 | `五项安全门禁` | 无 | `core/security/gates.ts` | 不可关 | 始终生效 | 未执行 |
| 工作与数据（**默认折叠**） | 3 · 三档卡片按钮 | 改动前审批 | 枚举：`auto`、`ask`、`strict` | `ask` | 常显 | `改动前审批` | `openlumind.security.v1.defaultApprovalMode` | `features/agent/approvalPolicy.ts` | 全局重置保留 | 本轮已补同窗口 `subscribeSecuritySettings` + 跨窗口 `storage` 同步 | 未执行 |
| 工作与数据（**默认折叠**） | 4 · `Switch` | 高危命令拦截 | `boolean` | `true` | 常显 | `高危命令拦截` | `openlumind.security.v1.blockDangerousCommands` | `features/agent/approvalPolicy.ts` | 全局重置保留 | 同上 | 未执行 |
| 工作与数据（**默认折叠**） | 5 · `Badge` | 本地沙箱 | 只读探测 | 依宿主 | 常显 | `本地沙箱` | IPC `sandbox_available` | 宿主沙箱状态 | 无 | 点击刷新重探 | 未执行 |
| 发给模型之前（展开） | 1–4 · 只读缺口 | 发出前替换的敏感词 / 把这台电脑的状况告诉 AI / 向 AI 说明第三方服务授权情况 / 对话里的内容不打码 | 只读 | 未接入 | 常显 | 静态索引同名 | 无 | **未接通（4 项只读缺口）** | 无 | — | 未执行 |
| 密钥库（**默认折叠**） | 1 + 动态行 · 只读 | 存着的密钥（仅引用名/备注/尾缀提示，零明文） | 只读列表 | 0 项 | 常显 | `存着的密钥` | IPC `secret_vault_list` → `maskSecretVaultItems` | 仅元数据展示，明文字段全丢弃 | 无 | 点击刷新重探 | 未执行 |
| AI 的网络（**默认折叠**） | 1–3 · 只读缺口 | 允许 AI 发送到的地址 / AI 不许打开的网站 / 锁定模式：AI 的命令不许联网 | 只读 | 未接入 | 常显 | 静态索引同名 | 无 | **未接通（3 项只读缺口）** | 无 | — | 未执行 |
| 我的设备（**默认折叠**） | 1–3 · 只读缺口 | 这台电脑叫什么 / 允许我的其他设备操作这台电脑 / 帮别人 | 只读 | 未接入 | 常显 | 静态索引同名 | 无 | **未接通（3 项只读缺口）** | 无 | — | 未执行 |
| 运行日志（**默认折叠**） | 1 · 只读缺口 | 发送运行日志 | 只读 | 未接入 | 常显 | `发送运行日志` | 无 | **未接通（只读缺口）** | 无 | — | 未执行 |
| 桌面权限与沙箱（不可折叠） | 1–3 · `Badge` | 辅助功能 / 屏幕录制 / 自动化（Apple Events） | 只读 TCC 状态 | 预览显示「未检测」 | 常显 | 静态索引同名 | IPC `permission_status` | macOS TCC 状态展示（含 `identity_pinned_to_build` 徽标） | 无 | 点击刷新重探 | 未执行 |

### 2.7 `computer`（操作电脑 · `ComputerTab.tsx`）

| 分区（默认折叠） | 行序 / 控件 | 文案与说明 | 类型 / 状态 | 搜索词 | 读写 / 消费者 | 外观 |
| --- | --- | --- | --- | --- | --- | --- |
| 页头操作 | `Button` | 刷新权限状态 | 网页预览禁用 | — | IPC `permission_status` | 未执行 |
| 系统权限（不可折叠） | 1–4（+ 条件行 5 权限建议） | 辅助功能 / 屏幕录制 / 自动化（Apple Events） / 本机自动化服务（`已接入调用层`） / 可选「权限建议」 | 只读 TCC 与调用层状态 | 静态索引同名 | `permission_status`；`automation_call` 后端存在 | 未执行 |
| 能做什么（展开） | 1–3 · 只读缺口 | 允许在终端和 IDE 里打字 / 允许按系统快捷键 / 浏览器与电脑自动化 | 未接入 | 静态索引同名 | **未接通（3 项只读缺口）** | 未执行 |
| 截图（**默认折叠**） | 1–6 · 只读缺口 | 密码管理器 / 聊天 / 邮件 / 系统通知横幅 / 支付和银行（只管手机） / 另外遮住的应用 | 未接入 | 静态索引同名 | **未接通（6 项只读缺口）** | 未执行 |
| 一直允许的（不可折叠） | 1 · 只读缺口 | 一直允许的应用和手机设备 | 未接入 | 静态索引同名 | **未接通（1 项只读缺口）** | 未执行 |

### 2.8 `memory`（个性化 · `MemoryRulesView.tsx`，13 个固定锚点）

| 区域 | 控件与文案 | 类型与选项 | 可见 / 禁用条件 | 锚点 | 读取与保存位置 | 真实消费者 | 重置 / 取消 | 外观 |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| 页头操作 | 刷新 / 新建记忆 | 按钮 | `loading/saving` 或无 `personalMemoryDir` 禁用新建 | `memory:refresh`、`memory:new` | `MemoryStore` 经宿主 IPC 读写 `~/.openlumind/memory` 与项目规则 | 对话记忆与规则文件（注：自适应旋钮尚未接入） | 展开表单可取消 | 未执行 |
| 视图切换与筛选 | 记忆条目 / 规则文件、作用域（全部 / 全局 / 项目）、筛选输入框 | Tab / 分组按钮 / `search` | 常显 | `memory:tab:memories`、`memory:tab:rules`、`memory:scope:{all,global,project}`、`memory:filter` | 内存筛选状态 | 列表过滤 | — | 未执行 |
| 新建记忆表单 | 作用域（全局/项目）、文件名（自动补 `.md`）、内容（保存前扫明文密钥）、创建并保存、取消 | `select` / `text` / `textarea` / 按钮 | 展开 `creatingMemory` 后显示；无工作区时禁用 `project` | `memory:create:{scope,filename,content,submit,cancel}` | 文件系统 + `credentialGuard.ts` 明文密钥硬拦截 | 长期记忆文件 | 取消关闭不落盘 | 未执行 |
| 列表与编辑器（动态） | 记忆/规则列表项、快速创建项目规则（AGENTS.md 等）、正文编辑器、保存、两步删除（索引文件不可删） | 列表 / `textarea` / 按钮 | 脏改动且未命中凭据拦截才可保存；大小超限高亮提示 | 动态隐私数据**不进搜索索引** | 真实文件读写 | `MemoryStore` | 删除需二次确认 | 未执行 |

### 2.9 `routing`（智能路由 · `RoutingTab.tsx`）

| 分区 | 控件 / 文案 | 类型 / 状态 | 搜索词 | 读写 / 消费者 | 外观 |
| --- | --- | --- | --- | --- | --- |
| 页头操作 | 前往模型管理 | `Button` → `onOpenTab("models")` | — | 跳转至 `models` 页签 | 未执行 |
| 我的策略（不可折叠） | `SettingsInlineNotice` 说明无本机策略存储 | 只读说明 | — | 无 | 未执行 |
| 尚未接入的策略能力（不可折叠） | 1 规则式模型切换 / 2 故障切换链 / 3 子智能体模型指定 / 4 策略模板与我的策略 / 5 模型菜单入口 | 5 项只读缺口 | 静态索引同名 | **未接通（5 项只读缺口）** | 未执行 |

### 2.10 `models`（模型管理 · `ModelDialog.tsx` + `ModelPages.tsx`，19 个固定锚点，详测见 R01）

| 子页 / 区域 | 控件与文案 | 类型与选项 / 范围 | 可见 / 禁用条件 | 锚点 | 读取与保存位置 | 真实消费者 | 取消 / 重置 / 同步 | 外观 |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| 顶栏 | 返回（`mine`/`gateway` 时）、我的中转（带数量）、网关配置 | 按钮 | `mine`/`gateway` 隐藏 `.cm-form-tools`；`busy` 禁用 | `models:tab:registry` | 内存 pane 状态 | 切换子页 | — | 未执行 |
| 我的中转（`mine`） | 模型列表（设为当前 / 编辑 / 删除+确认取消）、刷新列表、新增自定义模型 | 列表 + 按钮 | 托管模型不显示编辑/删除 | `models:tab:registry`、`models:refresh`、`models:new` | `ModelStore` + 网关 `syncModelsFromGateway` | `agentBarModel`、`chatOrchestrator` | 刷新拉网关；删除支持回退激活 | 未执行 |
| 网关配置（`gateway`） | 网关 URL 与连接状态 + 同步模型 | 只读 + 按钮 | `busy` / `loading` 禁用 | — | `gatewayClient.baseUrl` | 网关同步 | — | 未执行 |
| 侧栏 | 新增自定义模型标题 + 「还没添加」徽章（仅新建） + 四页导航（接口/发送方式/模型/价格与上下文） | 导航 | 仅非 `mine`/`gateway` 可见 | `models:tab:editor` | 表单状态 | 切换 4 个表单分步页 | — | 未执行 |
| 接口（`api`） | 发现本机模型 + 本机列表；模型分组名称（`maxLength=40`）；接口协议（`openai`/`anthropic`/`xai_responses` + 协议限制折叠）；对接地址（`maxLength=300`）；对接密钥（`maxLength=500`）+ 显示/隐藏 + 清空/撤销清空（跨源时禁复用旧密钥并提示） | 按钮 / `text` / `radio` / `password` | 编辑跨源显示 `role=status`；清空时禁输入和显隐 | `models:tab:discover`、`models:discover:local`、`models:field:{group,protocol,baseUrl,apiKey,apiKeyReveal}` | 网关优先保存 + 本机 0600 凭据库（`cae72887` 已修复 `ol_model_<cleaned>_<8hex>` 合法名；**未重编进 `ffa4e6e8`**） | `modelStore`、`modelApiSync`、网关请求 | 取消编辑/改地址丢弃过期拉取与测试回执（`requestGenRef`） | 未执行 |
| 发送方式（`via`） | OpenRouter 偏好（允许回退、禁止数据收集、独立规划顾问、优先供应商、sub2api 分组倍率 `0.01–100`）；连接方式（服务器转发禁用 / 从这台电脑直连只读提示）；代理（选填 `maxLength=200`） | `checkbox` / `text` / `number` / `radio` | 服务器转发恒禁用 | `models:field:proxy` | 网关模型选项（`groupRatio: null` 显式清空） | 上游请求路由 | — | 未执行 |
| 模型（`models`） | 搜模型、已选计数、拉取模型、测试调用（`data-status="ok"|"err"`）、全选与多选表（模型/输入/输出/上下文/测试）、自己填模型名（`maxLength=600`）+ 加入 | `search` / 按钮 / `checkbox` / `text` | 无已选模型禁用测试调用 | `models:fetchRemote`、`models:test`、`models:field:displayName` | 远端 `/v1/models`（空密钥或凭据库代理） | `ModelStore` 与模型下拉菜单 | — | 未执行 |
| 价格与上下文（`extra`） | 逐模型折叠覆盖（输入/M、输出/M `0–10000`、上下文 `1024–20000000`）；整家倍率（`0.01–100`）；模型 ID（编辑态禁用）；上游模型 ID；上下文窗口 | `number` / `text` | 编辑态禁用 `id` | `models:field:{id,upstreamModel,context}` | 网关模型配置（注：未接 `/api/byo/price-table` 实时价目表） | 上下文窗口计算与展示 | — | 未执行 |
| 底栏 | 整组删除确认条（`.cm-delgroup` 内联 `alertdialog`）与保存/添加按钮 | 按钮 + 内联确认 | 仅编辑且组内 ≥1 模型显示整组删除 | `models:save`（在 `ModelDialog.tsx`） | `modelStore` + 网关 + 凭据库（`cae72887` 含新建回滚） | 同上 | 确认删整组自动回退激活模型 | 未执行 |

### 2.11 `extensions`（插件 · `ExtensionsMarketView.tsx` + `MarketplaceSection.tsx`，8 个固定锚点）

| 区域 / 子页 | 控件与文案 | 类型与选项 | 可见 / 禁用条件 | 锚点 | 读取与保存位置 | 真实消费者 | 取消 / 重置 | 外观 |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| 页头操作 | 刷新 / 从本地 `.zip` 安装（无原生选择器时展开路径输入框） | 按钮（+ 条件 `text`） | `loading` / `installingPath` 禁用 | `extensions:refresh`、`extensions:installZip` | `ExtensionsStore` IPC（`ext_install_from_path` 等） | 已安装扩展列表与启停状态 | 路径表单可取消 | 未执行 |
| 子页签 | 已安装 / 内置扩展 / 在线市场 | `TabsTrigger` | 常显 | `extensions:tab:{installed,builtin,marketplace}` | 组件状态 | 切换视图 | — | 未执行 |
| 已安装（动态） | 启停 `Switch`、查看/收起资源摘要、卸载（两步确认） | 动态卡片 | 未启用禁看摘要 | 动态项不进索引 | `ExtensionsStore` | 扩展注册表与启用态 | 卸载需二次确认 | 未执行 |
| 内置扩展（动态） | 安装 / 重新安装 | 动态卡片 | `busyId` 禁用 | 动态项不进索引 | `ExtensionsStore` | 本地扩展目录 | — | 未执行 |
| 在线市场 | 刷新市场、搜索框、搜索按钮、清空筛选、标签筛选、安装/卸载（两步确认） | `search` / 按钮 / 标签 | `marketplaceStore` 未传时诚实提示未接入；固定内置注册表，不支持自定义源；公网 HTTPS + 64MB 上限 | `extensions:market:{refresh,search,submit}` | `MarketplaceStore` IPC（`marketplace_*`） | 扩展安装与目录展示 | 离线/错误诚实展示，零占位卡片 | 未执行 |

### 2.12 `mcp`（MCP · `McpSettingsView.tsx`，13 个固定锚点）

| 区域 | 控件与文案 | 类型与选项 | 可见 / 禁用条件 | 锚点 | 读取与保存位置 | 真实消费者 | 取消 / 重置 | 外观 |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| 页头操作 | 检查待办 / 刷新 / 新增服务 | 按钮 | `refreshingPending` / `loading` 禁用 | `mcp:checkPending`、`mcp:refresh`、`mcp:add` | `McpStore` ↔ `~/.openlumind/mcp.json` | `bootstrap.ts` 动态 MCP 工具与 `AgentTab` 连接策略 | 解析失败阻止静默覆盖 | 未执行 |
| 生命周期横幅 | OAuth 待授权 Banner、Elicitation 卡片、冻结工具指纹审批栏、环境清单 | 动态提示/审批 | 有对应事件时显示 | 动态项不进索引 | `McpStore` IPC | 工具注册与审批门控 | 可取消待办/审批指纹 | 未执行 |
| 新增/编辑表单 | 服务名称、传输协议（`stdio`/`sse`/`http`）；`stdio`：启动命令、参数（每行一个）、环境变量（`KEY=VALUE`）、工作目录；`sse`/`http`：远程 URL、请求头（`Header: Value`）；取消 / 保存配置 / 强制覆盖保存（仅 parseError 时） | `text`/`url`/`textarea`/按钮 | 随 `transport` 条件切换字段 | `mcp:form:{name,transport,command,args,env,cwd,url,headers,cancel,save}` | `~/.openlumind/mcp.json` | `McpStore` 与动态 MCP 工具 | 取消关闭表单 | 未执行 |
| 服务卡片（动态） | 启停 `Switch`、连接/重连、取消、重新发现、断开、查看工具、编辑、删除（两步确认） | 动态卡片 | 无工作区或禁用时禁连 | 动态项不进索引 | `McpStore` IPC | 动态工具面与 `AgentTab` | 删除需二次确认 | 未执行 |

### 2.13 `skills`（技能 · `SkillsSettingsView.tsx`，7 个固定锚点）

| 区域 | 控件与文案 | 类型与选项 | 可见 / 禁用条件 | 锚点 | 读取与保存位置 | 真实消费者 | 取消 / 重置 | 外观 |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| 页头操作 | 重新扫描 / 新建 Skill | 按钮 | `scanning` 禁扫 | `skills:rescan`、`skills:new` | `SkillsStore` 扫描 `~/.openlumind/skills`、`.openlumind/skills`、`.agents/skills` | `read_skill` 与技能目录 | — | 未执行 |
| 新建表单 | 目录名、简短描述、初始 `SKILL.md` 内容（留空生成模板）、取消、创建并保存 | `text` / `textarea` / 按钮 | 展开 `creating` 显示；`saving` 禁用 | `skills:form:{name,description,content,cancel,create}` | 用户 `~/.openlumind/skills/<name>/SKILL.md` | `SkillsStore` | 取消关闭表单 | 未执行 |
| 列表与编辑器（动态） | 技能列表（用户可编辑 / 项目只读）、`SKILL.md` 编辑器、保存、两步删除 | `listbox` / `textarea` / 按钮 | 项目技能只读且无删/保存按钮 | 动态项不进索引 | 文件系统 IPC | `SkillsStore` | 删除需二次确认 | 未执行 |

### 2.14 `office`（Office · `OfficeTab.tsx`）

| 分区 | 行序 / 控件 | 文案与状态 | 类型 | 搜索词 | 读写 / 消费者 | 外观 |
| --- | --- | --- | --- | --- | --- | --- |
| 页头操作 | `Button` | 刷新（网页预览禁用） | 按钮 | — | IPC `office_addin_status` | 未执行 |
| 文档能力（不可折叠） | 1–2 · `Badge` | 文档读取与预览 / 表格文件生成（均标「已接入」） | 只读运行态 | 静态索引同名 | `office_preview`、`office_xlsx_write` 工具链 | 未执行 |
| Office 加载项（不可折叠） | 1–3 · 只读 | Word / Excel / PowerPoint | 只读探测 | 静态索引同名 | `office_addin_status`（未读取时不伪造 `false`） | 未执行 |
| 尚未接入的安装能力（不可折叠） | 1–3 · 只读缺口 | 安装到 Word / Excel / PowerPoint、加载项连接状态与更新、Office 商店与诊断 | 未接入 | 静态索引同名 | **未接通（3 项只读缺口）** | 未执行 |

### 2.15 `labs`（实验功能 · `LabsTab.tsx`，全页只读）

| 分区（默认折叠） | 行序 / 控件 | 文案与状态 | 搜索词 | 读写 / 消费者 | 外观 |
| --- | --- | --- | --- | --- | --- |
| 无标题顶区（不可折叠） | 1–3 · 只读缺口 | 压缩后把最近的文件读回来 / 改完马上报出新冒出来的错误 / 给内置文档技能装好要用的东西 | 静态索引同名 | **未接通（3 项只读缺口）** | 未执行 |
| 性能（**默认折叠**） | 1–3 · 只读缺口 | 省 CPU / 离开时释放界面内存 / 收起没在看的会话 | 静态索引同名 | **未接通（3 项只读缺口）** | 未执行 |
| 当前运行态（不可折叠） | 1–3 · `Badge` | 上下文压缩（已接入）/ 五项安全门禁（常开）/ Workflow / test_flow（已接入） | 静态索引同名 | `chat/engine`、`core/security/gates.ts`、工作流运行器 | 未执行 |

### 2.16 `about`（关于 · `AboutTab.tsx`）

| 分区 | 行序 / 控件 | 文案与状态 | 类型 | 搜索词 | 读写 / 消费者 | 外观 |
| --- | --- | --- | --- | --- | --- | --- |
| 顶区 Hero | 标志、品牌名、版本与轨道 | `OpenLumind` + 动态版本/轨道 | 只读 | — | `getAppMetadata()`（禁止硬编码版本） | 未执行 |
| 版本与更新（不可折叠） | 1 · 只读 | 应用版本 | 只读文本 | `应用版本` | `appMetadata.version` | 未执行 |
| 版本与更新（不可折叠） | 2 · `Badge` + `Button` | 检查更新（依 `updaterState.status`：检查/下载安装/重启） | 真实状态机 | `检查更新` | `kernel.updater`（`checking`/`downloading` 禁用） | 未执行 |
| 版本与更新（不可折叠） | 3 · 只读 | 文档 | 只读说明 | `文档` | 仅说明（无外链端口） | 未执行 |
| 运行架构（不可折叠） | 1–3 · 只读 | 前端运行轨道 / 开发与维护 / 运行宿主 | 只读文本 | 静态索引同名 | `appMetadata` | 未执行 |
| 尚未接入（不可折叠） | 1–2 · 只读缺口 | 在线文档入口 / 清理旧版残留 | 未接入 | 静态索引同名 | **未接通（2 项只读缺口）** | 未执行 |

### 2.17 `ssh`（SSH 远程 · `SshPanel.tsx`，15 个固定锚点）

| 分区 | 控件与文案 | 类型与范围 | 可见 / 禁用条件 | 锚点 | 读取与保存位置 | 真实消费者 | 安全 / 重置 | 外观 |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| 顶栏 | 刷新配置 | 按钮 | 非桌面或加载中禁用 | `ssh:refresh` | `~/.ssh/config` 与 `~/.ssh/` 私钥头扫描 | `SshStore` | 预览模式明确提示不可读 | 未执行 |
| SSH 配置主机 | 主机列表（探测 / 连接） | 动态列表 + 按钮 | 非桌面或探测中禁用 | `ssh:section:hosts` | 只读 `~/.ssh/config` | `SshStore` 探测与打开会话 | 动态主机不进索引 | 未执行 |
| 本机密钥文件 | 私钥路径列表（填入 / 复制路径） | 只读路径 | 绝不读取或展示私钥正文 | `ssh:section:keys` | `~/.ssh/` 仅枚举路径 | 填入快速连接 `identityFile` | 零正文泄漏 | 未执行 |
| 连接与凭据管理 | 主机名/IP、用户名、端口（`1–65535`，默认 `22`）、私钥路径、探测连通性、打开 SSH 会话 | `text`/`number`/按钮 | 非桌面或 host 为空禁用 | `ssh:section:credentials`、`ssh:connect:{host,user,port,identity,probe,open}` | 表单仅内存，提交走 IPC | `SshStore.probeHost` / `openSession` | 不落 `localStorage` | 未执行 |
| 系统钥匙串凭据托管 | 凭据别名、密码或私钥口令（`password`）、保存至钥匙串、删除凭据（+ 会话激活时注入当前会话） | `text`/`password`/按钮 | 提交前**立即清空**明文 `secretDraft` | `ssh:section:keychain`、`ssh:secret:{alias,value,save,delete}` | OS 钥匙串（macOS Keychain） | `SshStore.saveSecret/deleteSecret/typeSecret` | 零明文缓存与零回显 | 未执行 |
| 活动会话（动态） | 会话卡片、输出尾、注入凭据 | 动态区域 | 仅打开会话后显示 | 动态不进索引 | 内存会话 | `SshStore` | 退出/错误展示真实 exitCode | 未执行 |

### 2.18 `proxy`（代理抓包 · `ProxyPanel.tsx`，8 个固定锚点）

| 分区 | 控件与文案 | 类型与范围 | 可见 / 禁用条件 | 锚点 | 读取与保存位置 | 真实消费者 | 安全 / 重置 | 外观 |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| 顶栏 | 检测环境 | 按钮 | 非桌面或检测中禁用 | `proxy:check` | IPC 检测 `mitmdump` 与 CA 路径 | `ProxyStore` | 未装 `mitmproxy` 诚实引导 | 未执行 |
| 代理监听与控制 | 监听地址（`127.0.0.1` 只读）、监听端口（`1–65535`）、启动/停止代理、系统代理联动（macOS）`Switch` | `text`只读 / `number` / 按钮 / `Switch` | 运行/过渡态禁用改端口；非桌面禁用操作 | `proxy:{listenHost,listenPort,toggle,systemProxy}` | 真实 `mitmdump` 子进程与 macOS 系统代理（退出自动还原） | `ProxyStore` + `bootstrap.ts` 退出清理 | 零模拟流量 | 未执行 |
| CA 证书路径 | 证书路径 + 复制路径 | 只读 + 按钮 | 未生成显示说明 | `proxy:section:ca` | `~/.mitmproxy/mitmproxy-ca-cert.pem` 探测 | 复制剪贴板 | — | 未执行 |
| 实时抓包流 | 清空按钮 + 动态流列表与请求/响应详情 | 按钮 + 动态列表 | 无记录禁用清空 | `proxy:section:flows`、`proxy:clear` | 内存流缓冲区 | 仅面板内查看 | 动态 URL 不进搜索索引 | 未执行 |

### 2.19 `diagnostics`（系统诊断 · `DiagnosticsView.tsx`，14 个固定锚点）

| 分区 | 控件与文案 | 类型与选项 | 可见 / 禁用条件 | 锚点 | 读取与保存位置 | 真实消费者 | 诚实性 / 边界 | 外观 |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| 顶栏 | 探测端口列表（逗号分隔 `1–65535`）、一键运行综合体检 | `text` / 按钮 | `running` 禁用 | `diagnostics:{portsInput,runAll}` | `DiagnosticsStore` | 综合体检流程 | — | 未执行 |
| 运行健康与加密钥匙 | 本地加密钥匙状态（`local_crypto_key_lost`）、本地端口占用探测（`local_port_in_use`）、项目错误检查（`check_errors`）、命令状态查询（输入 ID + 查询） | 只读卡 + `text` + 按钮 | 常显 | `diagnostics:section:health`、`diagnostics:card:{crypto,ports,errors,command}`、`diagnostics:{commandInput,commandQuery}` | 宿主 IPC | 故障排查 | `check_errors` 返回 `local:true` 时显式提示本地占位 | 未执行 |
| 系统权限体检 | 辅助功能 / 屏幕录制 / 自动化 (Apple Events) | 只读徽标 | 常显 | `diagnostics:section:permissions` | macOS TCC + `check_permissions` | 授权排查 | 占位返回时显式提示 | 未执行 |
| 日志尾查看器 | 日志文件路径、日志行数（`50/200/500/1000/2000`）、刷新日志 | `text` / `select` / 按钮 | `loading` 禁用刷新 | `diagnostics:section:logs`、`diagnostics:{logPath,logLines,logRefresh}` | 工作区内日志文件尾读取 IPC | 本面板 `<pre>` | 动态日志内容不进索引 | 未执行 |

### 2.20 `rea-module`（REA 逆向取证 · `ReaPanel.tsx`，11 个固定锚点）

| 区域 | 控件与文案 | 类型与选项 | 可见 / 禁用条件 | 锚点 | 读取与保存位置 | 真实消费者 | 安全 / 默认 | 外观 |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| 概览与总开关 | 启用 REA 逆向取证模块（`Switch`）+ 合法授权合规勾选框 | `Switch` + `checkbox` | 默认关闭；未接受合规版本时显示勾选框；`toggling` 禁用 | `rea-module:section:overview`、`rea-module:toggle` | `ReaStore` IPC | `defaultReaPlugin.ts` + `reaMcpBridge.ts` | ADR-006：默认关闭零轮询零上下文占用 | 未执行 |
| 来源与策略 | 本地托管版 / 自定义本地路径（展开路径输入框+保存）、高危确认、退出自动关闭 | 按钮（+ 条件 `text`） | `custom` 模式才显路径框 | `rea-module:{source:managed,source:custom,confirmPolicy,autoDisable}` | `ReaStore` 状态持久化 | 审批门控与退出行为 | — | 未执行 |
| 操作栏 | 环境探测 / 托管安装 / 一键体检 | 按钮 | 对应任务进行中禁用 | `rea-module:{probe,install,doctor}` | `ReaStore` IPC | 探测与引擎管理 | — | 未执行 |
| 结果卡片 | 宿主机环境探测 / MCP 分级审批门控与引擎体检 | 只读卡 | 未执行时诚实提示 | `rea-module:card:{probe,doctor}` | 探测/体检内存结果 | 仅本页展示 | — | 未执行 |

### 2.21 `QuickSettings.tsx`（快捷设置弹层，非注册页签）

| 区域 | 控件与文案 | 类型与选项 | 读写与共享端口 | 真实消费者 | 外观 |
| --- | --- | --- | --- | --- | --- |
| 快捷外观 | 主题三档（`system` / `light` / `dark`） | `aria-pressed` 按钮组 | 与 `AppearanceTab` 共用 `appearancePort.onSetThemeMode` | `preferencesStore` + `domSync` | 未执行 |
| 快捷字号 | 对话字号步进器（`−` / `output` / `+`） | 共享 `SETTINGS_READING_SIZES` `[14..20]` | 与 `AppearanceTab` 共用 `appearancePort.onUpdate({ size })` | `domSync`（`--ol-size`） | 未执行 |
| 跳转菜单 | 阅读设置（`reading`→`appearance`弹窗）、记忆与规则（`memory`）、模型管理（`models`）、设置（`appearance`→`App.tsx:692` 映射回 `general`）、布局（`layout`→`appearance` 定位界面模式） | 5 个 `data-dismiss` 按钮 | `open(id)` → `handleOpenSettingsTab` | `SettingsPage` | 未执行 |

---

## 三、专项归类汇总

### 3.1 未接通 / 只读缺口清单（共计 46 项，均诚实标为只读「未接入」，零假开关）

- **`appearance`（7 项）**：新外观（仅展示新版）、开场动画、重看开场、显示桌面伙伴、桌面伙伴工坊、天气、提醒、软件图标不可自定义、自定义软件皮肤。（注：若单计 `SettingsGapList` 条目为 7 项；含「新外观」「软件图标」固定只读行共 9 项说明。）
- **`security`（12 项）**：保护公司资料（1）、发出前替换的敏感词 / 电脑状况告知 AI / 第三方服务授权说明 / 对话内容不打码（4）、允许 AI 发送到的地址 / 不许打开的网站 / 锁定模式（3）、电脑名称 / 允许其他设备操作 / 帮别人（3）、发送运行日志（1）。
- **`computer`（10 项）**：允许在终端和 IDE 里打字 / 允许按系统快捷键 / 浏览器与电脑自动化（3）、密码管理器 / 聊天 / 邮件 / 系统通知横幅 / 支付和银行 / 另外遮住的应用（6）、一直允许的应用和手机设备（1）。
- **`routing`（5 项）**：规则式模型切换、故障切换链、子智能体模型指定、策略模板与我的策略、模型菜单入口。
- **`office`（3 项）**：安装到 Word / Excel / PowerPoint、加载项连接状态与更新、Office 商店与诊断。
- **`labs`（6 项）**：压缩后重读文件、改完报新错误、自动装文档技能依赖、省 CPU、离开时释放界面内存、收起未看会话。
- **`about`（2 项）**：在线文档入口、清理旧版残留。
- **`memory`（1 项说明）**：自适应旋钮未接入（副标题如实提示，记忆与规则文件 CRUD 均已接通）。

> 上述合计 `7（GapList）+ 12 + 10 + 5 + 3 + 6 + 2 = 45` 项 `SettingsGapList`/缺口行 + `memory` 副标题说明 1 项 = **46 处**（另 `appearance` 有 2 项固定说明行「新外观」「软件图标」）。全部均为诚实只读呈现，未伪造可写开关或无效状态。

### 3.2 隐藏保留字段清单（按第一阶段复刻约束屏蔽渲染，不物理删除）

| 字段 | 所在页 / 开关常量 | 存储位置 | 消费状态 |
| --- | --- | --- | --- |
| `notificationsEnabled` | `general` / `SHOW_NEXT_ONLY_GENERAL_SECTIONS=false` | `openlumind.general.v1` + 桌面 mirror | **仍在消费**（`bootstrap.ts:262` → `notificationController.setEnabled`） |
| `closeToBackground` | `general` / `SHOW_NEXT_ONLY_GENERAL_SECTIONS=false` | `openlumind.general.v1` + 桌面 mirror | 只读保留；桌面生命周期固定隐藏后台 |
| `导入本机偏好`（无状态字段） | `general` / `SHOW_NEXT_ONLY_GENERAL_SECTIONS=false` | 显式选择 `.json` 文件 | `preferenceImport.ts` 保留 |
| `newTaskPolicy` | `agent` / `SHOW_UNWIRED_NEW_TASK_POLICY=false` | `openlumind.general.v1` + 桌面 mirror | **未接通**（无意图分类器） |
| `editor.terminalFontSize` | `editor` / `SHOW_NEXT_ONLY_TERMINAL_ROWS=false` | `openlumind.general.v1.editor` + 桌面 mirror | **仍在消费**（`TerminalPanel.tsx:173,207,270`） |
| `editor.terminalLineHeight` | `editor` / `SHOW_NEXT_ONLY_TERMINAL_ROWS=false` | `openlumind.general.v1.editor` + 桌面 mirror | **仍在消费**（`TerminalPanel.tsx:173,211,270`） |

### 3.3 历史遗留未消费字段

| 字段 | 位置 | 现状与处理说明 |
| --- | --- | --- |
| `proxyEnabled` | `openlumind.general.v1`（`settingsPrefs.ts:48`） | 在 `settings/` 之外**零消费者**；不写入桌面 mirror（避免与真实抓包代理 `features/proxy/ProxyPanel.tsx` 混淆）。保留读写归一化以兼容既有 `settings-mcp-skills.test.mjs`。 |
| `proxyUrl` | `openlumind.general.v1`（`settingsPrefs.ts:49`） | 在 `settings/` 之外**零消费者**；**明确排除出桌面 mirror**（防止 URL 含凭据落入桌面偏好文件）。 |
| `proxyPort` | `openlumind.general.v1`（`settingsPrefs.ts:50`） | 在 `settings/` 之外**零消费者**；不写入桌面 mirror。 |

### 3.4 本轮 R04 已修复的同步、一致性与文案缺陷

| 缺陷 | 根因 | 修复文件与行为 |
| --- | --- | --- |
| `general.v1` / `ui-zoom` 缺少跨窗口 `storage` 同步 | `preferencesStore.ts` 已监听 `window` 的 `storage` 事件，但 `createGeneralPreferences` 未监听 | `generalPreferences.ts` 新增 `windowTarget` 可选注入与 `storage` 监听（命中 `GENERAL_SETTINGS_KEY` / `UI_ZOOM_KEY` / `null` 时重读状态、仅更新内存与 DOM 缩放、绝不回写 `storage` 或 `desktop.set`，并在 `dispose()` 时解绑）。 |
| `AgentTab` 与 `SecurityTab` 共用 `openlumind.security.v1` 却各自本地 `useState` 互不同步，且 `AgentTab` 写入未通知 `securityPort?.onChange` | 两页各自读写 `localStorage`，缺乏同窗口发布订阅与跨窗口 `storage` 监听 | `settingsPrefs.ts` 新增 `subscribeSecuritySettings` 并由 `writeSecuritySettings` 通知同 storage 同窗口订阅者；`AgentTab.tsx` 与 `SecurityTab.tsx` 均接入订阅并在 `AgentTab.updateSecurity` 中调用 `securityPort?.onChange?.(next)`。 |
| `voiceStyle` 选项分裂（`AgentTab` 3 档 vs `ChatComposer` 4 档）且 `chatOrchestrator.ts` 跳过 `professional` | `AgentTab.tsx` 将 `professional` 回退显示为 `default`，`chatOrchestrator.ts` 对 `professional` 退回内存 `this.voiceStyle` | 统一 `AgentTab.tsx` 为 4 档（含 `agent.style.professional`）；`chatOrchestrator.ts` 简化为 `general?.voiceStyle ?? this.voiceStyle`；搜索索引与中英文词条补充「专业」/`professional`。 |
| `general.reset.detail` 文案遗漏对话分区 3 项 | `GeneralTab` 重置 `showTimeline`/`showSendTime`/`autoRecoverOnCrash`，但中英文详情文案未明列 | `messages.zh-CN.ts` 与 `messages.en-US.ts` 补齐「对话显示与自动恢复」/ `conversation display and auto-resume`。 |
| `openlumind.locale` 缺少跨窗口 `storage` 监听 | `shared/i18n/store.ts` 未监听其他窗口写入 `openlumind.locale` | 新增并导出 `subscribeLocaleStorage`（零回写 `storage`，支持测试注入 `windowTarget`），在 `App.tsx` `KernelApp` 中挂载并在卸载时解绑。 |

### 3.5 待补证据项

1. **原版实机截图缺失**：全部 20 页 + `QuickSettings` 的外观像素核对列仍为「未执行」。
2. **冷启动默认主题与重置按钮差异（待原图核对）**：冷启动默认 `themeMode="system"`，而「恢复默认设置」显式切为 `"light"`（`followSystem="0"`）；待取得原版实机行为后确认是否维持 `"light"` 或改为 `"system"`。
3. **Monaco 自带菜单语言**：切换语言后仍需下次重载生效（受限于 Monaco 模块求值时加载 NLS 包）。
