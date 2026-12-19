---
status: active
verified_at: 2026-12-05
supersedes: design/development/05_客户端执行面与浏览器桥.md#10
source_of_truth: product/app/src-tauri/src/embedded_browser.rs
---

# ADR-002：原生子 WKWebView 内置浏览 + ⌘点击系统浏览器双模方案

## 背景与冲突

- **旧方案 A（0.14.31 原版镜像）**：依赖后台 Chrome 窗口视频镜像流（`browser_mirror_start` 等），OpenLumind 无该镜像后台，`browser_pane_tab` 做成空 echo stub 后，用户点击上下文公网链接会在右侧面板提示“运行一个服务来预览你的应用”。
- **旧方案 B（纯系统浏览器外开 / `<iframe>`）**：若用 `<iframe>`，绝大多数公网站点因 `X-Frame-Options` / `CSP frame-ancestors` 拒载；若全部拦截跳系统 Chrome，右侧内置浏览器面板形同虚设，查看文档/预览必须频繁切出 IDE。

## 决策

采用 **Tauri v2 原生子 `WKWebView` 内嵌 + 修饰键系统浏览器外开** 双模方案：

1. **Rust 侧**（`Cargo.toml` 启用 `tauri` `"unstable"` feature，新增 `embedded_browser.rs`）：通过 `Window::add_child` 在主窗口 `"main"` 上挂载真实子 `WKWebView`（label: `ol-browser-pane`），承接 `browser_pane_tab`、`browser_pane_tabs` 与 `browser_mirror_{available,start,stop,input}`，并提供 `embedded_browser_sync_bounds` 按逻辑坐标同步大小与显隐。
2. **双层 URL 守卫**：仅允许 `http://` / `https://`，复用 `net_guard::ip_blocked(..., AllowLoopback)`，阻止 `file://`/`javascript:`/`data:`/`tauri:`、云元数据与私网横移。
3. **前端桥接**（`product/release/frontend/ol_local_link_opener.js`）：
   - 普通左键点击任意 `http(s)` 链接放行给内置浏览器面板加载真实网页；
   - `Cmd+Click` / `Ctrl+Click` / 鼠标中键（及工具栏 `[↗]` 按钮）走 `plugin:opener|open_url` 打开系统默认 Chrome（用于需要 Chrome 登录态/书签/插件的场景）；
   - 实时监测 `.lp__mirror` 几何并在模态弹窗/菜单遮挡或面板关闭时自动隐藏原生子 `WKWebView`。

## 守卫

- `cargo test --locked --lib -- embedded_browser`
- `node --test product/app/test/browser-page-wiring.test.mjs`
- 旧补丁链 `bash product/scripts/prepare_dist.sh`（内含 `test_local_link_opener.mjs` 3/3）已于 Phase 4-B2 退役归档至 [`design/archive/legacy-frontend-patch/prepare_dist.sh`](../../design/archive/legacy-frontend-patch/prepare_dist.sh)，不再可执行；当前纯源码对应实现见 `product/app/src-next/` 与 `npm run verify:next`。
