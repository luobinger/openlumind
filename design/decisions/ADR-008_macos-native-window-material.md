---
status: active
verified_at: 2026-12-17
source_of_truth: product/app/src-tauri/src/window_material.rs
---

# ADR-008：macOS 原生窗口透明与宿主回执门控（Phase 2.1）

> **现状注记（2026-12-19）**：本文所述 `prepare_dist.sh` 注入 `ol-window-material.js` 为旧补丁链历史接线，旧链已退役归档；当前纯源码对应实现位于 `product/app/src-next/`（窗口材质回执）与 `product/app/src-tauri/src/window_material.rs`，旧 `prepare_dist.sh` 不再可执行。

## 背景与冲突

1. OpenLumind 桌面端界面层在仅使用静态不透明背景色时，明暗两套皮肤的相邻表面（窗口底 / 侧栏 / 选中项）层次偏平，且单纯在 CSS 里编写 `backdrop-filter` 在不透明 `WKWebView` 上无法透出桌面材质。
2. 直接在 [`tauri.conf.json`](../../product/app/src-tauri/tauri.conf.json) 中为窗口开启 `"transparent": true` 与全局 `windowEffects`，会一并影响 Windows / Linux 等非 macOS 平台、额外窗口或浏览器预览态，容易造成未铺设材质时窗口透出空白底或破坏非 v2/壁纸/游戏皮肤。
3. 若在同步 macOS 材质明暗时直接对 `NSWindow` 调用 `setAppearance:`，AppKit 会连带覆盖 `WKWebView` 的 `prefers-color-scheme`，把应用的「跟随系统」主题模式锁死在切换瞬间那一侧。
4. 若前端在未确认宿主原生材质真正生效前就将侧栏、标题栏设为半透明，或把编辑器/对话卡片/整窗浮层底色一并设为半透明，会在非桌面预览、系统「降低透明度」开启或材质视图失效时出现白底透灰、双层半透明色差或卡片圆角穿透标题栏的视觉缺陷。

## 决策

采用 **「macOS 主窗口按代码开启 Sidebar 材质 + 材质视图独立调色 + 宿主回执门控透明外框」** 方案：

1. **宿主仅对 macOS 主窗口开启材质（[`window_material.rs`](../../product/app/src-tauri/src/window_material.rs) / [`lib.rs`](../../product/app/src-tauri/src/lib.rs)）**：
   - 保持 `tauri.conf.json` 中 `main` 窗口无 `transparent` / `windowEffects` 配置（仅保留 `macOSPrivateApi: true`），确保非 macOS 平台保持不透明窗口。
   - 在 `lib.rs` 创建 `"main"` 窗口前仅在 `#[cfg(target_os = "macos")]` 调用一次 `window_material::apply`，开启 `.transparent(true)` 与 `Effect::Sidebar`（`EffectState::FollowsWindowActiveState`）。
   - 新增 Tauri 命令 `window_material_sync(theme)`：
     - 按 `window-vibrancy` 0.6 锁定 tag `MATERIAL_VIEW_TAG = 91_376_254` 从 `contentView` 查找 `NSVisualEffectView` 并校验 `isKindOfClass:`，仅对该材质视图调用 `setAppearance:`（`NSAppearanceNameDarkAqua` / `NSAppearanceNameAqua`），**严禁对 `NSWindow` 调用 `setAppearance:`**；
     - 同步读取 `NSWorkspace.sharedWorkspace.accessibilityDisplayShouldReduceTransparency`；
     - 若视图缺失、类型不匹配或非 macOS 平台，如实返回 `material: false`。
2. **前端回执门控与并发防串台（[`window-material.js`](../../product/release/frontend/ui/window-material.js)）**：
   - 仅当检测到 `window.__TAURI_INTERNALS__.invoke` 时同步主题，浏览器预览态保持零调用、零属性。
   - 使用单调递增 `ticket` 防止异步回执乱序覆盖最新状态；仅当宿主返回 `{ material: true, reduceTransparency: false }` 时在 `<html>` 挂载 `data-ol-material="on"`，否则立即移除属性回退实底。
   - 通过 `MutationObserver` 监听 `data-theme` 与 `class` 变化，并在窗口 `focus` 时强制复核系统「降低透明度」状态。
3. **样式分层门控与实底内容区保护（[`workspace.css`](../../product/release/frontend/ui/workspace.css) / [`material.css`](../../product/release/frontend/ui/material.css)）**：
   - 全部材质规则严格锁定于当前模式 `v2` 皮肤 + `[data-ol-material="on"]` + `:not([data-skin="on"]):not([data-game="on"])`，壁纸皮肤、游戏模式与 `legacy` 布局保持不透明底图。
   - 仅在根元素铺设单层 `--ol-glaze`，外框表面（`.titlebar`、`.statusbar`、`.layout .panel.explorer`、`.panel.assistant > .desk-side`）保持 `background: transparent` 与半透明选中态；正文编辑器、终端、聊天卡片与文件窗格头保持实底；打开设置/MPM 整窗浮层时将 `--desk-page` 恢复为实底 `--ol-rail` 防止圆角透出。
   - `material.css` 将明色选中色 `--ol-selected` 收紧至 `#d9d8d8`（与 `--ol-rail: #e8e7e7` 的 OKLab 明度差 `ΔL ≈ 0.046`），保证透明与实底态下均具清晰辨识度。

## 守卫与验证证据

- 构建接线：[`prepare_dist.sh`](../../design/archive/legacy-frontend-patch/prepare_dist.sh) 注入 `ol-window-material.js` 并校验 `test_window_material.py`（9/9，含 `Cargo.lock` 锁定 `window-vibrancy` tag 一致性检查）。
- 隔离实包浏览器回归：系统 `python3 product/release/frontend/test_window_material.py`（10/10，Headless Chrome 驱动真实 `product/app/dist` 校验 IDE 明暗/legacy、Agent 展开/设置遮罩/折叠/重开、`none`/`reduce`/`throw`/壁纸/legacy 回退及无宿主预览，已隔离 `:8787` 实机网关与外网穿透）。
- 变异自检：10 项针对性破坏（脚本误挂标记/断监听、宿主漏注册/误改 `NSWindow` 外观/写错 tag、样式漏门控/误透编辑器/dist 透底与浮层穿透）全部转红并逐字节还原。
- 跨端测试：Rust `cargo test --locked --lib`、前端 `npm test` 与 `bash product/recon/run_offline.sh` 全绿。
