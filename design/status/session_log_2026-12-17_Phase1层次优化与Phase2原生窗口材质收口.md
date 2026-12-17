# 2026-12-17 Phase 1 表面层次优化与 Phase 2.1 macOS 原生窗口材质收口

> 分支：已于 `kettu/ui-phase2-transparency` 完成 Phase 2.1（`ec36f440`）、Phase 2.2（`7a009ec5`）与 Phase 2.3（`80e17aee`）并无冲突快进合入 `feat/skills-delivery-bundle`，自干净隔离工作树（`80e17aee`）完成正式包构建、覆盖安装与真机桌面窗口验证；未改动 `dev` / `main`，未 `git push`。

## 范围与已装包状态

- **当前已装应用（2026-12-17 20:30 覆盖安装）**：`~/Applications/OpenLumind.app`（`ai.openlumind` v`1.2.0`，签名 `Lumind Local Signing`），已对齐 `feat/skills-delivery-bundle` @ `80e17aeea22f7096aa94579c40008cfbbc1641a8`：
  - `lumind-ide` SHA-256：`538c3fde5423ed23bf4fb58f0d7622b4cdc9ad0291d37694c201a8ecc3065aa0`（`538c3fde…`）
  - `openlumind-brain` SHA-256：`b311021d391ba31d9132cc093454f115ebe365a9692178154a69c4ccd531acd9`（`b311021d…`）
  - `openlumind-browser-host` SHA-256：`6a023cf7ccf5881dd7bdf6a6f0cb1a7b5fc729f36315cf30f09525f1f1210017`（`6a023cf7…`）
  - `automation-server` SHA-256：`dfebe46287e38601b2d7aa63e5c701e8d3f5183ac972dbecb697026636ebc87c`（`dfebe462…`）
  - 回滚备份：`OpenLumind.app.bak-20261217-203031`（旧 `bak-20261217-124156` 已回收；工作树构建目录 `.app` 已清除；LaunchServices 仅登记 `/Users/luobinger/Applications/OpenLumind.app`）。
- **已合入并生效的改动清单**：
  1. 图片成品验收误报修复（`239bd42c`，`agent_artifact_probe` 等）；
  2. **Phase 1（`8bb9d361`）**：[`material.css`](../../product/release/frontend/ui/material.css) 与 [`workspace.css`](../../product/release/frontend/ui/workspace.css) 拉开明暗两套配色的表面明度差，新增 `--ol-sidebar` 双层阴影并应用于 Agent 侧栏与 IDE 资源管理器，为hover/选中态补齐 `6px` 圆角与内描边；
  3. **Phase 2.1（`ec36f440`）**：macOS 主窗口原生透明与 Sidebar 材质链路（详见 [ADR-008](../decisions/ADR-008_macos-native-window-material.md)）；
  4. **Phase 2.2（`7a009ec5`）**：Agent 智能体模式与 IDE 编辑模式双侧栏重构与时间分组增强（[`sidebar.css`](../../product/release/frontend/ui/sidebar.css)、[`sidebar.js`](../../product/release/frontend/ui/sidebar.js)、[`test_sidebar_refactor.py`](../../product/release/frontend/test_sidebar_refactor.py)）；
  5. **Phase 2.3（`80e17aee`）**：设置页重构——左栏折叠导航、长页高级参数默认折叠、快速跳转条、搜索命中自动展开与控件精修（[`settings.css`](../../product/release/frontend/ui/settings.css)、[`settings.js`](../../product/release/frontend/ui/settings.js)、[`test_settings_refactor.py`](../../product/release/frontend/test_settings_refactor.py)）。
- **未触碰主检出并发工作区**：主检出 `/Users/luobinger/projects/10.openlumind` 已无冲突快进到 `feat/skills-delivery-bundle` 尖端，同时完整保留其既有 `website/` 改版及未提交/未跟踪文件未纳入提交。

## 本轮改动清单（Phase 2.1）

1. **宿主原生材质（Rust / Tauri v2）**：
   - 新增 [`window_material.rs`](../../product/app/src-tauri/src/window_material.rs)，并在 [`lib.rs`](../../product/app/src-tauri/src/lib.rs) 仅对 `#[cfg(target_os = "macos")]` 主窗口 `"main"` 调用一次 `window_material::apply` 开启 `.transparent(true)` 与 `Effect::Sidebar`（`FollowsWindowActiveState`），保持 [`tauri.conf.json`](../../product/app/src-tauri/tauri.conf.json) 不含跨平台透明配置。
   - 注册 `window_material_sync(theme)` 命令：按 `window-vibrancy` 0.6 锁定视图 tag（`91_376_254`）定位 `NSVisualEffectView` 并校验类属后仅对材质视图执行 `setAppearance:`（不修改 `NSWindow.appearance`，避免锁死 `WKWebView` 的 `prefers-color-scheme`），并回传系统 `accessibilityDisplayShouldReduceTransparency` 状态；非 macOS 或视图失效时安全回报 `material: false`。
2. **前端回执门控与样式适配**：
   - 新增 [`window-material.js`](../../product/release/frontend/ui/window-material.js)：仅在宿主环境存在时调用 `window_material_sync`，以单调 `ticket` 防止并发乱序，拿到 `material === true && reduceTransparency !== true` 后才挂 `data-ol-material="on"`，并监听 `data-theme`、`class` 与 `focus` 同步复核。
   - [`workspace.css`](../../product/release/frontend/ui/workspace.css)：将半透明外框（`--ol-glaze`、透空标题栏/状态栏/资源管理器/Agent 侧栏）严格门控在 `[data-ol-material="on"]` 与当前模式 `v2` 皮肤且非壁纸/游戏模式下；编辑器、聊天卡片、终端与文件窗格头保持实底，整窗设置/MPM 浮层打开时恢复 `--desk-page: var(--ol-rail)` 防卡片圆角透出。
   - [`material.css`](../../product/release/frontend/ui/material.css)：将亮色 `--ol-selected` 收紧为 `#d9d8d8`（与 `--ol-rail: #e8e7e7` 的 OKLab `ΔL ≈ 0.046`），确保透空与实底选中态对比度。
3. **构建接线、守卫与测试隔离修复**：
   - [`prepare_dist.sh`](../../product/scripts/prepare_dist.sh) 注入并校验 `ol-window-material.js` 与 [`test_window_material.py`](../../product/release/frontend/test_window_material.py)。
   - 新增 `test_window_material.py`：覆盖 Rust 接线与合约、`Cargo.lock` 锁定 `window-vibrancy` tag 一致性、CSS 门控与对比度、Node VM 状态机、`dist` 接线，以及 Headless Chrome 实包回归（IDE 明暗/legacy、Agent 展开/设置遮罩/折叠/重开、`none`/`reduce`/`throw`/壁纸/legacy 回退与无宿主预览），并在测试夹具中显式拦截非测试源请求，避免宿主机实机运行 `:8787` 网关时拖死 `networkidle`。

## 门禁、变异自检与遗留边界

- **变异自检**：10 项破坏注入（脚本误挂标记/断监听、宿主漏注册/误设 `NSWindow` 外观/写错 tag、CSS 漏壁纸门控/误透编辑器、实包浏览器破坏等）全部转红，逐字节还原后 `10/10 passed`。
- **全量回归**（均在代码提交与收口后实跑通过）：
  - `bash product/scripts/prepare_dist.sh --check`：exit 0（含 `test_window_material.py` 9/9、`test_reading_settings_row.py` 13/13）
  - 系统 `python3 product/release/frontend/test_window_material.py`：**10/10 passed**（9.06s，真实 `dist` + Headless Chrome 全矩阵）
  - 系统 `python3 product/release/frontend/test_reading_settings_row.py`：**13/13 passed**（1.75s，真实 `dist` + Headless Chrome）
  - `cd product/app && npm test`：**4154 passed / 0 failed / 2 skipped**（共 4156 项，44.56s）
  - `cd product/app/src-tauri && cargo test --locked --lib`（脱离交互 PTY 的 `setsid` 会话）：**975 passed / 0 failed / 23 ignored**（14.21s，含 `window_material::tests::theme_accepts_only_light_and_dark`；另记录在交互 PTY 中直接运行会因既有 `probe_shell` 使用 `.process_group(0)` 触发 `SIGTTOU` 导致 `lsp`/`shell_env` 2 条既有计时敏感用例超时，非本次改动引入）
  - `bash product/recon/run_offline.sh`：**131 files, 1162/1162 Python + 19/19 Node = 1181/1181 ALL GREEN**（含文档一致性 `2/2`、活跃文档 0 断链 `3/3`、仓库卫生 `3/3`）
- **实包构建、安装与真实桌面窗口实测**：
  - `install_app.sh build` exit 0（447s / 7m27s）/ `install` exit 0 / `verify` exit 0；随包 `--check-resources`：`1624` 文件 / `116` 技能 / `92` 工具（`tools_legacy_v3: 144`、`tools_v2: 142`）/ `2046` 知识块 / `resource_version` `3b8ed20ce3f7c13b564645b59de1303202587f4a8d25c1063a3bd8198da101ba`；`test_bundled_host` 3/3 passed；实包 `lumind-ide` 确认内嵌 `window_material_sync`、`/assets/ol-window-material.js`、`/assets/ol-sidebar.js`、`/assets/ol-settings.js` 与 `/assets/ol-workbench.css`。
  - 启动 `~/Applications/OpenLumind.app` 后第 3 次轮询 `/health` 返回 HTTP 200（`status=ok`、`managed=true`、`runtime_protocol=1`、`tools=92`、`tools_legacy_v3=144`、`knowledge_chunks=2046`、`version=7d60bfba6ecc87c7`）；无令牌 `GET /api/custom-models` 返回 HTTP 401 `{"error": "local_runtime_unauthorized"}`。
  - **真实桌面窗口目视截图验证（`screencapture -l 4812`）**：主窗口左栏原生 `NSVisualEffectView` Sidebar 透出柔和桌面壁纸光泽，右栏内容卡片圆角浮起且底色实净，侧栏主/次动作层级、`文件夹` / 选中指示条 / 嵌套子会话引导线、以及通过 `Cmd+,` 呼出的设置浮窗（完整实底无接缝标题栏、左栏折叠导航与 3px 指示条、快速跳转芯片栏、折叠中的 `团队 1 项 >` 高级组）均渲染正常。
  - `crash.log`（490 行 / 10441 B）与 `crash-events.jsonl`（412 行 / 29391 B）零新增；AppleScript 优雅退出 1.0s 后进程清零、`:8787` 释放。
- **尚未包含在本轮收口内的动作**：未改动、合并或推送冻结中的 `dev` / `main` 分支。

## 本轮改动清单（Phase 2.2 双模式侧栏重构）

1. **统一样式精修（[`sidebar.css`](../../product/release/frontend/ui/sidebar.css)）**：
   - 严格不使用 `data-ol-material` / `--ol-glaze` 且不覆盖 `.desk-side` / `.layout .panel.explorer` 透明外框背景，与 Phase 2.1 macOS 原生材质完全兼容并全项避让 `data-game="on"`。
   - **Agent 智能体模式**：拉开 `.desk-side-head` 主/次动作层级（`+ 新会话` 提升卡片 vs `全部会话` 轻量行 + 底部 inset 细分割线）、收紧 `.desk-sec` 标题与工具按钮、统一 `.desk-folder__head` / `.desk-sess` 垂直韵律与左侧 `.is-active::after` 状态指示条、悬停揭示关闭按钮并隐去时间防抖动、精修 `.ol-time-group` 分组头与 `.desk-foot` / `.desk-account` 底栏。
   - **IDE 编辑模式**：将 `#sideTabs.seg` 由旧式 `2px` 底部灰线升级为现代分段胶囊切换器（同步去掉 `.explorer > .panel__head` 固定 `34px` 截断并清掉 IDE 右侧 `#chatTabBar .chat-tab.is-active` 的底部灰线），同步精修 `.explorer__bar`、`.explorer__root`、`#tree .row`（`24px` 行高与柔和 `.children::after` 缩进引导线）、`.git-timeline__row` 与 `.explorer .empty`。
2. **近期对话按时间段可折叠分组（[`sidebar.js`](../../product/release/frontend/ui/sidebar.js)）**：
   - 在 `data-group="chat"` 下无损监听 `.desk-folders` / `.desk-chats` 变更，将 `.desk-sess` 按 `.desk-sess__age` 自动归入「今天 / 昨天 / 本周 / 更早」可折叠 `.ol-time-group`（保留原始 `.desk-sess` 节点、`data-key`、右键菜单与拖拽，`localStorage` 持久化 `ol_sidebar_time_collapsed_v1`）。
   - 修复实测暴露的交互细节：`.ol-time-group__head` 在 `pointerdown` 阻断冒泡，防止 `desktop-mode` 对 `.desk-folders` 的全局捕获态单次 click 拦截吞掉紧随其后的折叠点击；`data-game="on"` 或非 `desktop` 模式自动拆组还原。
3. **接线与回归守卫**：
   - [`prepare_dist.sh`](../../product/scripts/prepare_dist.sh) 将 `sidebar.css` 编入 `ol-workbench.css`，写入并校验 `/assets/ol-sidebar.js` 顺序，并在 `--check` 中执行 [`test_sidebar_refactor.py`](../../product/release/frontend/test_sidebar_refactor.py)。
   - 新增 `test_sidebar_refactor.py`：包含接线与材质隔离校验、Node VM 轻量 DOM 时间分组/折叠/游戏旁路单测、以及 Headless Chrome 真实 `dist` 双模式明暗与窄屏实测（并完成 2 项变异转红自检后还原全绿）：`test_sidebar_refactor.py` 3/3、`test_window_material.py` 10/10、`test_reading_settings_row.py` 13/13、`npm test` 4154 passed / 0 failed / 2 skipped、`cargo test --locked --lib`（`setsid`）975 passed / 0 failed / 23 ignored。

## 本轮改动清单（Phase 2.3 设置页重构）

1. **左栏导航、卡片层次与控件精修（[`settings.css`](../../product/release/frontend/ui/settings.css)）**：
   - 保持禁用 `data-ol-material` / `--ol-glaze` 且全项门控 `:not([data-game="on"])`，IDE 与 Agent 双模式统一生效。
   - **左栏导航**：收紧 `.feature-tab` 纵深并增加左侧 3px 活动指示条；为 `.feature-tab__group` 加细分割线与折叠箭头；搜索框新增清空按钮（`.ol-settings-search-clear`）。
   - **正文与高级项折叠**：精修 `.tool-head` 底部分割线、主题预览卡 `.appearance-theme-card` 青绿聚焦高亮、`.settings-group__title` 卡片标题底线与条目数角标（`.ol-group-meta` + `.ol-group-chev`）、`.mnum` 步进器竖向分割线、`.mselect__btn` 与 `.settings-dropdown` 弹窗质感，并提供顶部快速跳转芯片栏与一键切换按钮（`.ol-settings-toolbar`）。
2. **默认折叠次级参数与搜索直达保护（[`settings.js`](../../product/release/frontend/ui/settings.js)）**：
   - 将长页次级/高级参数分组（如外观 `小戴/应用图标/软件皮肤`、编辑器 `自动处理/终端`、智能体 `工作流/工作树`、隐私与安全 `工作与数据/密钥库/AI 的网络/我的设备/运行日志`、操作电脑 `截图`、实验功能 `性能`）默认折叠，`核心首选分组` 与 `正文阅读` 默认展开，偏好按页持久化至 `localStorage`（`ol_settings_groups_v1` / `ol_settings_nav_collapsed_v1`）。
   - 监听设置搜索命中后的 `.is-flash` 类变化并自动展开所在折叠组、平滑滚动定位居中；切入 `data-game="on"` 时自动撤除增强标记还原原貌。
3. **接线与回归验证**：
   - [`prepare_dist.sh`](../../product/scripts/prepare_dist.sh) 注入并校验 `/assets/ol-settings.js`（跟随 `/assets/ol-sidebar.js` 之后）并在 `--check` 中执行 [`test_settings_refactor.py`](../../product/release/frontend/test_settings_refactor.py)。
   - 新增 `test_settings_refactor.py` 并完成 3 项变异转红自检后还原全绿：`test_settings_refactor.py` 3/3（含 IDE/Agent 双模式、`隐私与安全` 高度收敛至 1400px 内、搜索命中 `动态工作流` 自动展开 `工作流` 组与 800px 窄屏无溢出）、`test_sidebar_refactor.py` 3/3、`test_window_material.py` 10/10、`test_reading_settings_row.py` 13/13、`npm test` 4154 passed / 0 failed / 2 skipped、`cargo test --locked --lib`（`setsid`）975 passed / 0 failed / 23 ignored。
