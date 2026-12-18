# 2026-12-17 Phase 1 表面层次优化与 Phase 2（2.1 窗口材质 / 2.2 双侧栏 / 2.3 设置页）收口与实装核验

> 分支：Phase 1 提交于 `feat/skills-delivery-bundle`（`8bb9d361`），Phase 2.1（`ec36f440`）、Phase 2.2（`7a009ec5`）与 Phase 2.3（`80e17aee`）于隔离 worktree `kettu/ui-phase2-transparency` 实施并通过全量门禁后，已无冲突快进合入 `feat/skills-delivery-bundle`，并自同源干净工作树完成正式包构建、覆盖安装与真实桌面窗口实测；未改动 `dev` / `main`，未 `git push`。

## 范围与已装包状态

- **当前已装应用（2026-12-17 20:30 覆盖安装）**：`~/Applications/OpenLumind.app`（`ai.openlumind` v`1.2.0`，签名 `Lumind Local Signing`），构建源对齐 `feat/skills-delivery-bundle` @ `80e17aeea22f7096aa94579c40008cfbbc1641a8`：
  - `lumind-ide` SHA-256：`538c3fde5423ed23bf4fb58f0d7622b4cdc9ad0291d37694c201a8ecc3065aa0`（`538c3fde…`）
  - `openlumind-brain` SHA-256：`b311021d391ba31d9132cc093454f115ebe365a9692178154a69c4ccd531acd9`（`b311021d…`）
  - `openlumind-browser-host` SHA-256：`6a023cf7ccf5881dd7bdf6a6f0cb1a7b5fc729f36315cf30f09525f1f1210017`（`6a023cf7…`）
  - `automation-server` SHA-256：`dfebe46287e38601b2d7aa63e5c701e8d3f5183ac972dbecb697026636ebc87c`（`dfebe462…`）
  - 回滚备份：`OpenLumind.app.bak-20261217-203031`（旧 `bak-20261217-124156` 已回收；工作树打包 `.app` 已清除；LaunchServices 仅登记 `/Users/luobinger/Applications/OpenLumind.app`）。
- **已合入并生效的阶段清单**：
  1. 图片成品验收误报修复（`239bd42c`，`agent_artifact_probe` 等）；
  2. **Phase 1（`8bb9d361`）**：表面层次与交互微调；
  3. **Phase 2.1（`ec36f440`）**：macOS 主窗口原生透明与 Sidebar 材质链路（详见 [ADR-008](../decisions/ADR-008_macos-native-window-material.md)）；
  4. **Phase 2.2（`7a009ec5`）**：Agent 智能体模式与 IDE 编辑模式双侧栏重构与时间分组增强；
  5. **Phase 2.3（`80e17aee`）**：设置页重构（左栏折叠导航、长页高级参数默认折叠、快速跳转条与搜索命中自动展开）。
- **并发工作区隔离**：主检出 `/Users/luobinger/projects/10.openlumind` 已无冲突快进同步到 `feat/skills-delivery-bundle` 尖端，同时完整保留其既有 `website/` 改版与本地未提交/未跟踪文件，未纳入提交。

## 改动清单（Phase 1 + Phase 2.1 / 2.2 / 2.3）

### 1. Phase 1：表面层次与侧栏阴影（`8bb9d361`）
- [`material.css`](../../product/release/frontend/ui/material.css) 与 [`workspace.css`](../../product/release/frontend/ui/workspace.css)：拉开明暗两套配色的相邻表面明度差，新增 `--ol-sidebar` 双层柔和阴影并应用于 Agent 侧栏与 IDE 资源管理器，补齐 hover/选中态 `6px` 圆角与内描边对比度。

### 2. Phase 2.1：macOS 原生窗口透明与宿主回执门控（`ec36f440`）
- **宿主原生材质（Rust / Tauri v2）**：新增 [`window_material.rs`](../../product/app/src-tauri/src/window_material.rs)，在 [`lib.rs`](../../product/app/src-tauri/src/lib.rs) 仅对 `#[cfg(target_os = "macos")]` 主窗口 `"main"` 调用一次 `window_material::apply` 开启 `.transparent(true)` 与 `Effect::Sidebar`（`FollowsWindowActiveState`），保持 [`tauri.conf.json`](../../product/app/src-tauri/tauri.conf.json) 不含跨平台透明配置；注册 `window_material_sync(theme)` 按 `window-vibrancy` 0.6 锁定 tag（`91_376_254`）定位 `NSVisualEffectView` 并校验类属后仅调材质视图 `setAppearance:`（不锁定 `NSWindow.appearance`），同时回传 `accessibilityDisplayShouldReduceTransparency`。
- **前端回执门控与样式隔离**：新增 [`window-material.js`](../../product/release/frontend/ui/window-material.js) 以单调 `ticket` 防乱序并发、回执确认后才挂 `data-ol-material="on"` 并监听 `data-theme`/`class`/`focus` 复核；[`workspace.css`](../../product/release/frontend/ui/workspace.css) 将 `--ol-glaze` 与外框透空严格门控在原生材质 + 当前模式 `v2` + 非壁纸/游戏态，编辑器/卡片/终端/浮层保持实底；[`material.css`](../../product/release/frontend/ui/material.css) 收紧亮色 `--ol-selected` 为 `#d9d8d8`。
- **守卫**：[`prepare_dist.sh`](../../product/scripts/prepare_dist.sh) 注入并校验 `ol-window-material.js` 与 [`test_window_material.py`](../../product/release/frontend/test_window_material.py)（含隔离 `:8787` 实机网关与 10 项变异转红自检）。

### 3. Phase 2.2：Agent 与 IDE 双模式侧栏重构（`7a009ec5`）
- **统一样式精修（[`sidebar.css`](../../product/release/frontend/ui/sidebar.css)）**：严格禁用 `data-ol-material` / `--ol-glaze`、不覆盖透明外框并避让 `data-game="on"`。Agent 模式拉开 `.desk-side-head` 主次动作层级（`+ 新会话` 提升卡片 vs `全部会话` 轻量行 + inset 分割线）、统一 `.desk-folder__head` / `.desk-sess` 垂直韵律与左侧 `.is-active::after` 指示条并精修 `.desk-foot` / `.desk-account`；IDE 模式将 `#sideTabs.seg` 升级为现代分段胶囊切换条（放开 `.explorer > .panel__head` 固定高度并清掉 `#chatTabBar .chat-tab.is-active` 旧底线），调整 `.explorer__bar`、`#tree .row` `24px` 行高与缩进引导线、`.git-timeline__row` 与空状态。
- **近期对话时间分组（[`sidebar.js`](../../product/release/frontend/ui/sidebar.js)）**：在 `data-group="chat"` 下无损监听 `.desk-folders` / `.desk-chats`，按 `.desk-sess__age` 归入「今天 / 昨天 / 本周 / 更早」可折叠 `.ol-time-group` 并持久化至 `localStorage`（`ol_sidebar_time_collapsed_v1`）；在 `.ol-time-group__head` 的 `pointerdown` 阻断冒泡防止 `desktop-mode` 捕获态单次拦截吞掉折叠点击；游戏模式自动拆组还原。
- **接线与守卫**：[`prepare_dist.sh`](../../product/scripts/prepare_dist.sh) 注入 `/assets/ol-sidebar.js` 并在 `--check` 中执行 [`test_sidebar_refactor.py`](../../product/release/frontend/test_sidebar_refactor.py)（含 2 项变异转红自检）。

### 4. Phase 2.3：设置页重构（`80e17aee`）
- **左栏导航、卡片层次与控件精修（[`settings.css`](../../product/release/frontend/ui/settings.css)）**：收紧 `.feature-tab` 并增设左侧 3px 青绿指示条、`.feature-tab__group` 分割线与折叠箭头、搜索清空按钮 `.ol-settings-search-clear`；正文精修 `.tool-head` 底线、`.appearance-theme-card` 青绿高亮环、`.settings-group__title` 卡片底线与条数角标、`.mnum` 竖线分隔及 `.mselect__btn` / `.settings-dropdown` 样式，新增顶部快速跳转芯片栏与一键切换按钮 `.ol-settings-toolbar`（禁用 `data-ol-material` / `--ol-glaze` 且避让 `data-game="on"`）。
- **高级参数默认折叠与搜索直达（[`settings.js`](../../product/release/frontend/ui/settings.js)）**：将长页次级/高级参数组默认折叠（外观 `小戴/应用图标/软件皮肤`、编辑器 `自动处理/终端`、智能体 `工作流/工作树`、隐私与安全 `工作与数据/密钥库/AI 的网络/我的设备/运行日志`、操作电脑 `截图`、实验功能 `性能`），保留首选核心组与 `正文阅读` 默认展开并持久化至 `localStorage`（`ol_settings_groups_v1` / `ol_settings_nav_collapsed_v1`）；监听 `.is-flash` 自动展开所属折叠组并平滑居中。
- **接线与守卫**：[`prepare_dist.sh`](../../product/scripts/prepare_dist.sh) 注入 `/assets/ol-settings.js` 并接入 [`test_settings_refactor.py`](../../product/release/frontend/test_settings_refactor.py)（含 3 项变异转红自检）。

## 门禁、变异自检与实机桌面窗口验证

- **全量回归与变异自检**（代码提交后全跑通过）：
  - `bash product/scripts/prepare_dist.sh --check`：`exit 0`（含 `test_window_material.py` 9/9、`test_sidebar_refactor.py` 2/2、`test_settings_refactor.py` 2/2、`test_reading_settings_row.py` 13/13）
  - 系统 `python3`（真实 `dist` + Headless Chrome）：
    - `test_window_material.py`：**10/10 passed**（10 项变异转红全绿）
    - `test_sidebar_refactor.py`：**3/3 passed**（2 项变异转红全绿）
    - `test_settings_refactor.py`：**3/3 passed**（3 项变异转红全绿）
    - `test_reading_settings_row.py`：**13/13 passed**
  - `cd product/app && npm test`：**4154 passed / 0 failed / 2 skipped**（共 4156 项）
  - `cd product/app/src-tauri && cargo test --locked --lib`（脱离交互 PTY 的 `setsid` 会话）：**975 passed / 0 failed / 23 ignored**（注：交互 PTY 直接运行会因既有 `probe_shell` 使用 `.process_group(0)` 触发 `SIGTTOU` 导致 2 条既有计时用例超时，非本次改动引入）
  - `bash product/recon/run_offline.sh`（收口与文档更新后最终运行）：**133 files, 1166/1166 Python + 19/19 Node = 1185/1185 ALL GREEN**（含 `test_status_consistency.py` 2/2、`test_doc_links.py` 3/3、`test_repo_hygiene.py` 3/3）
- **实包构建、安装与真机桌面窗口实测**：
  - `install_app.sh build` `exit 0`（447s / 7m27s）/ `install` `exit 0` / `verify` `exit 0`；随包 `--check-resources`：`1624` 文件 / `116` 技能 / `92` 工具（`tools_legacy_v3: 144`、`tools_v2: 142`）/ `2046` 知识块 / `resource_version` `3b8ed20ce3f7c13b564645b59de1303202587f4a8d25c1063a3bd8198da101ba`；`test_bundled_host` `3/3 passed`；实包 `lumind-ide` 确认嵌入 `window_material_sync` 及 `/assets/{ol-window-material,ol-sidebar,ol-settings}.js` + `ol-workbench.css`。
  - 启动 `~/Applications/OpenLumind.app` 后第 3 次轮询 `/health` 返回 HTTP 200（`status=ok`、`managed=true`、`runtime_protocol=1`、`tools=92`、`tools_legacy_v3=144`、`knowledge_chunks=2046`、`version=7d60bfba6ecc87c7`）；无令牌 `GET /api/custom-models` 返回 HTTP 401 `{"error": "local_runtime_unauthorized"}`。
  - **真机桌面窗口截图核验（`screencapture -l 4812`）**：主窗口左栏 macOS 原生 `NSVisualEffectView` Sidebar 透出柔和桌面壁纸光泽，右栏内容卡片圆角浮起且底色实净，侧栏主/次动作层级、`文件夹` / 选中指示条 / 嵌套子会话引导线、以及 `Cmd+,` 呼出的设置浮窗（完整实底无接缝标题栏、左栏折叠导航与 3px 指示条、快速跳转芯片栏、默认折叠的 `团队 1 项 >` 次级组）均渲染完整。
  - `crash.log`（490 行 / 10441 B）与 `crash-events.jsonl`（412 行 / 29391 B）零新增；AppleScript 优雅退出 1.0s 后进程清零、`:8787` 释放；复测拉起后 `/health` HTTP 200 就绪。
- **边界**：冻结中的 `dev` / `main` 分支未修改、未合并、未 `git push`。
