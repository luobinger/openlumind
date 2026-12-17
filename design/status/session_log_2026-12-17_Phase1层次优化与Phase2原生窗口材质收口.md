# 2026-12-17 Phase 1 表面层次优化与 Phase 2.1 macOS 原生窗口材质收口

> 分支：Phase 1 提交于 `feat/skills-delivery-bundle`（`8bb9d361`），Phase 2.1 提交于隔离 worktree `kettu/ui-phase2-transparency`（代码提交 `ec36f440`）；未改动 `dev` / `main`，未 `git push`，未重装 `~/Applications/OpenLumind.app`。

## 范围与已装包差集

- **当前已装应用（未重装）**：`~/Applications/OpenLumind.app` 仍为 `1aec5cd3`（构建源 `2f7fa22`，`lumind-ide` SHA-256 `a89af6316349f94ba6b15a5522269413e5554a040e390972663b581bf6a2318a`，回滚点 `OpenLumind.app.bak-20261217-124156`）。
- **相对已装包的源码领先部分**：
  1. 图片成品验收误报修复（`239bd42c`，`agent_artifact_probe` 等）；
  2. **Phase 1（`8bb9d361`）**：[`material.css`](../../product/release/frontend/ui/material.css) 与 [`workspace.css`](../../product/release/frontend/ui/workspace.css) 拉开明暗两套配色的表面明度差，新增 `--ol-sidebar` 双层阴影并应用于 Agent 侧栏与 IDE 资源管理器，为hover/选中态补齐 `6px` 圆角与内描边；
  3. **Phase 2.1（`ec36f440`）**：macOS 主窗口原生透明与 Sidebar 材质链路（详见 [ADR-008](../decisions/ADR-008_macos-native-window-material.md)）。
- **未触碰主检出并发工作区**：主检出 `/Users/luobinger/projects/10.openlumind` 内的 `website/` 改版与既有未提交文件保持原状未触碰。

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
- **尚未包含在本轮提交的后续工作**：
  - Phase 2.2（Agent/IDE 侧栏时间分组、可折叠重构）与 Phase 2.3（设置页左右分栏与高级参数折叠）尚未开始；
  - 尚未重编安装 `~/Applications/OpenLumind.app` 进行真机桌面壁纸实窗目视验收。
