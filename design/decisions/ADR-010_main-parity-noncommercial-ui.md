---
status: active
verified_at: 2026-12-24
source_of_truth: product/app/src-next/
---

# ADR-010：以 main 实机为唯一基准 1:1 复刻非商业 UI（保留纯源码 React 架构）

## 背景

早期 Next 前端遵循 Phase 1-B 自定设计系统（青绿 `#0ac8a1` 主按钮、默认浅色外观、铺满工作区的折叠卡片设置页、青绿像素机器人 Logo 等）。用户在 2026-12-24 对比 `main` 与 Next 隔离包实机窗口后明确指出：

1. 当前 Next 整个软件的 UI 设计和原 App 差距较大，要求 **1:1 先完全复刻出原版 App 的所有 UI**（包括设置、按钮、操作界面等）。
2. 复刻基准为 `main`（本地锁定 `6dc2a70e8ca07cc82ccf044cbe9f8b25e1e6aa42`）构建出的实际运行界面。
3. 新 App **不是商业化软件**，不需要账号、官方订阅、账单、广告、用量、`Ultra` 会员等入口。

## 备选方案

| 方案 | 优点 | 缺点 | 结论 |
| :--- | :--- | :--- | :--- |
| 把 `main` 的 `frontend-baseline.zip` 或旧 `dist/` 混淆代码重新塞回构建链 | 首屏外观与旧版字面相同 | 违背 ADR-009 已退役补丁链与纯源码决策；锚点脆弱，无法维护审批/工作流/凭据安全修复 | 否决 |
| 继续在 Next 原有布局上加 CSS 微调 | 改动量小 | DOM 结构（设置铺满整页、顶部多行胶囊、卡片套卡片）与原版根本不同，无法达到 1:1 | 否决 |
| 在 `src-next` 纯源码 React 内按 `main` 实测几何与 DOM 语义重构视图层 | 保留全部类型检查、安全门禁、模型保险库与工作流逻辑；外观与交互可逐项测量对齐 | 需要同步更新一批锁定旧非原版样式的单元测试 | 采用 |

## 决策

1. **基准与边界**：
   - UI 基准固定为 `main@6dc2a70e` 的 `prepare_dist.sh` 产物在本机 1180×760 窗口下实机运行效果。
   - 只读取 `main` 的源码、CSS 尺寸与坐标作为参考，**禁止把旧 `dist`、压缩 JS、`prepare_dist.sh` 或补丁脚本接回 Next 构建链**。发布链仍为 `src-next/ -> dist-next/ -> Tauri`。
2. **排除商业内容**：
   - 账号头像/「我的」、官方订阅、账单、广告模式、用量页、`Ultra` 会员卡片、充值/余额/套餐/会员相关文案与开关一律不渲染。
   - 自定义模型弹窗移除「官方订阅」页与顶栏按钮，只保留「我的中转」「网关配置」和四页表单（接口 / 发送方式 / 模型 / 价格与上下文）。
   - 设置页左侧主导航仅保留非商业项：`设置`（常规、外观、编辑器、快捷键）、`AI`（智能体、隐私与安全、操作电脑、个性化、智能路由、模型管理）、`扩展`（插件、MCP、技能、Office）、`高级`（实验功能、关于）。其余内部工具页可通过深链接与实验页入口访问，不占用主导航。
3. **实测视觉令牌与结构**：
   - 暗色主背景为原版中性黑灰（窗口外框/左栏 `#0d0d0d`、编辑区 `#111113`、助手栏 `#171719`、设置卡片 `#111112`、选中项 `#29292b`），主按钮暗色 `#f2f2f4` 白底黑字、亮色 `#1c1c1e` 黑底白字；不再使用 `#0ac8a1` 青绿主色（取代 `design-system-tokens.test.mjs` 旧青绿契约）。
   - 首次启动默认深色主题，并显示原版首启「选择界面布局」弹窗（编辑器 / 智能体两张卡片与「开始使用」）。
   - IDE 布局：44px 顶栏（仅文件/编辑/视图/工具/帮助菜单与右侧图标工具组，隐藏非原版顶栏「对话/代码」胶囊；模式仍可通过顶栏键盘 radio、外观设置布局下拉切换）、249px 左栏（主行仅「文件」「Git」下划线页签，搜索/调试保留可访问 DOM 与快捷键入口）、衬线大字欢迎页（无 Logo 图标）、约 440px 右栏助手标签条、26px 底部状态栏。
   - 智能体布局：44px 图标顶栏（无「文件/编辑…」文字菜单），左侧约 286px 会话栏（顶部 `+ 新会话` 无框行、「全部会话」、文件夹分组；底部去 `Ultra` 改为快捷设置与齿轮），主区衬线问候语 `openlumind，接下来做什么？` 与红帽蓝身像素吉祥物、居中圆角输入卡片。
   - 设置弹窗：悬浮模态卡片（逻辑尺寸约 `1110×672`，圆角 16px，外部半透明遮罩，点遮罩或 Esc 关闭），左栏 200px 静态分组标题 + 搜索框，右侧 `761px` 平铺行列表（左标签与说明、右侧开关/下拉，行间细分割线，不套卡片盒），窄屏（≤640px）自动切为全屏及顶部横向页签。
4. **安全与交互红线不降级**：
   - 安全审批弹窗的发起来源区分（面板 / 测试流 / Agent）、初始焦点落「拒绝 (Esc)」、Esc 零写入拒绝、完整命令折叠/展开、一次性授权与取消恢复逻辑全部保留。
   - 单文件 `<=1200` 行、四层单向依赖、禁止 TSX 静态 `import "./x.css"`（统一由 `src-next/styles/index.css` 末尾引入，保证 `tsx/esm` Node 测试可直接加载组件）保持不变。

## 验证与遗留边界

- 前端 `npm test` 全量通过（含新增 `next-main-parity-settings/models/ide-shell/sidebar` 守卫测试与模型管理页真实生命周期测试），`verify:ipc`、`verify:arch`、离线门禁 `run_offline.sh` 全绿。
- 新版隔离签名候选仅用于对照验收；正式 `next_acceptance.txt` 仍为 `pending`，未获用户放行前不执行正式 `install`。
- 本次对齐覆盖窗口壳层、首启、双布局、左侧栏、文件树/编辑器标签、16 个非商业设置页、模型菜单与自定义模型弹窗、输入区与审批弹窗外壳；更深层次的文件树右键菜单、Git 面板、调试面板、终端面板和全部设置页滚动下方字段的像素级终验仍需在下一轮 R08 同场景对照中逐项签收。

## 补充（2026-12-24，演示工作区与自定义模型凭据）

1. **首启真实截图与演示工作区**：
   - 首启「选择界面布局」两张卡片使用原版真实界面 WebP 截图（`assets/layout-preview/ide-*.webp` / `desktop-*.webp`，仅静态图片资源，不引入任何旧 JS 代码），按当前明暗主题切换。
   - 参考原版演示页（`?demo=desktop`）的内存示例项目与任务计划卡，提供纯内存演示工作区（`previewWorkspaceDemo.ts` / `seedPreviewWorkspaceDemo.ts` / `demoStorage.ts`）。
   - 桌面端「载入演示项目看看效果」通过 `openlumind.demoWorkspaceMode.v1` 标记重载进入内存文件端口；演示期间的最近工作区与上次会话只写入内存 `MemoryStorage`，不写入真实 `localStorage` 的 `ol_last_workspace_v1` / `ol_recent_workspaces_v1` / `openlumind.last-session.v1`。退出演示模式时清除标记并清理历史残留的 `/preview/*` 记录后重载，杜绝真实磁盘 IPC 尝试创建 `/preview/aurora-site`（`Read-only file system`）的报错。
   - 演示模式下不渲染针对磁盘 `agent_journal` 的 `WorkflowRecovery` 阻断卡；对话流加入原版样式的「任务计划 N/M 完成」折叠卡（`TodoPlanCard.tsx`）。
2. **自定义模型密钥不再写系统钥匙串**：
   - 根因：本机网关（`local_brain_gateway/models.py` + `credentials.py`）已使用 0600 本地 JSON 文件库（`FileVault`）存模型上游密钥，目的是避免 PyInstaller 临时路径导致的钥匙串 ACL 弹窗；但 Next 的 `ModelStore.saveCustomModel` 在调用网关 `/api/custom-models` 成功后又调用了一次 `secret_vault_set` 写 macOS 钥匙串，触发了「找不到钥匙串 / The authorization was canceled by the user」并回滚整个保存。
   - 决策：Tauri 运行时 `ModelStore` 设置 `useGatewayCredentialVault: true`，自定义模型的新增、修改、清空与删除上游密钥统一由本机网关 `/api/custom-models` 的 `FileVault` 持久化与回收；前端 `localStorage` 只保存脱敏快照（`credentialRef` / `hasSecret`，不含明文密钥）。独立浏览器预览或不接网关的离线 `ModelStore` 单测保留注入 `vaultPort` 的能力。
