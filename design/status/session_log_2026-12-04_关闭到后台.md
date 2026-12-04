# 2026-12-04 关闭主窗口隐藏到后台

## 结论

macOS 上点主窗口红绿灯不再退出 App，只隐藏窗口；窗口、WebView、终端、LSP 和
MCP 子进程继续活着。点 Dock 图标恢复主窗口；Cmd+Q、菜单「退出 OpenLumind」和
Dock 右键退出才真正结束进程。副窗口仍按原有语义销毁并回收自己的 MCP 子进程。

第一版装包后点关闭会弹
`Unhandled: Command plugin:window|hide not allowed by ACL`：Rust 侧的 `hide()` 成功，
前端补丁走的 IPC 被 ACL 拒了。补上 `core:window:allow-hide` 后重打包，已覆盖安装到
`~/Applications/OpenLumind.app`。

- 代码：`a2e7e6f`（关闭语义）→ 合并 `311c575`；`9e7ed7f`（ACL）→ 合并 `5b7365d`。
- 已装 `michael-ide` sha256 `8721a64ec6d3636fd4ca881c14002fe87ef7f93e9ffa1c7d75a369b3ca3effa1`。
- 代码与文档已于 2026-12-04 合入 `main`：代码尖端 `5b7365d`，本地 `main` 与 `origin/main` 另含文档同步提交，尖端以 `git log` 为准。

## 现象与根因

改之前点关闭直接退出，是两层逻辑叠加：

1. Tauri 默认在最后一个窗口销毁后发 `RunEvent::ExitRequested`（`tauri-runtime-wry 2.11.4`
   的 `TaoWindowEvent::Destroyed` 分支）。`lib.rs` 里原来的处理器只是 `prevent_exit()`
   后给前端 3 秒落盘，然后 `process::exit(0)`，所以“优雅退出”仍然是退出。
2. 正式前端快照自己注册了 `onCloseRequested`：`preventDefault()` → 落盘 →
   `win.destroy()`。即使 Rust 拦住默认关闭，前端也会主动销毁窗口。

另外，原壳没有处理 `WindowEvent::CloseRequested`，也没有处理 macOS 的
`RunEvent::Reopen`，没有托盘。单纯隐藏窗口会留下“无法从 Dock 恢复”的死角。

第一版修复只补了 Rust 的 `CloseRequested → hide` 和前端补丁的 `destroy → hide`，
但 `capabilities/default.json` 只放开了 `allow-close` / `allow-destroy` /
`allow-minimize` 等，没有 `core:window:allow-hide`。前端 `hide()` 走
`plugin:window|hide` IPC，被 ACL 拒绝并抛出未处理 rejection；Rust 自己的
`window.hide()` 不经过 ACL，所以窗口确实隐藏了，错误提示留在仍存活的 WebView 里，
重新打开时还能看到。

## 行为合同

| 操作 | 结果 |
|---|---|
| 红绿灯关闭 / Cmd+W | 主窗口隐藏；进程、网关、终端、LSP、MCP 子进程继续运行 |
| 点 Dock 图标 | `RunEvent::Reopen` → `handle.show()`、`unminimize()`、`show()`、`set_focus()` |
| Cmd+Q / 菜单「退出 OpenLumind」 / Dock 右键退出 | `ExitRequested` → 前端落盘 → 3 秒后 `process::exit(0)` |
| 关闭副窗口（`?w=sub`） | 仍然 `destroy()`，`Destroyed` 分支按窗口回收 MCP 子进程 |
| Windows / Linux 关闭主窗口 | 仍按原逻辑销毁退出：没有托盘时隐藏会让应用失联 |

## 实现

### 1. Rust 壳

`product/app/src-tauri/src/lib.rs`

- `on_window_event` 增加 macOS 主窗口的
  `CloseRequested { api, .. } if window.label() == "main"`：`api.prevent_close()` +
  `window.hide()`。
- `run` 增加 `RunEvent::Reopen`（仅 macOS）：恢复主窗口并聚焦。
- `Destroyed → mcp::stop_window()` 保留；副窗口仍走这里。

### 2. 正式前端快照补丁

`product/release/frontend/patch_close_to_background.py`

固定快照的关闭回调末尾是 `await win.destroy()`。补丁把它改成：

```js
await (CH || !/Mac/.test(navigator.platform)
  ? win.destroy()
  : win.hide());
```

`CH` 是前端自己的 `?w=sub` 判断。副窗口和非 macOS 保持 `destroy()`；主窗口在 macOS
上 `hide()`。锚点精确到关闭回调的收尾，快照改名或结构变化时构建直接失败，不静默
退回“点关闭就退出”。

### 3. ACL 权限

`product/app/src-tauri/capabilities/default.json` 增加：

```json
"core:window:allow-hide"
```

能力组覆盖 `main`、`win-*`、`glow-overlay`。`main` 的关闭路径现在有两个 hide：
Rust 的 `window.hide()` 和前端 `plugin:window|hide`，后者必须有这条权限。

### 4. 打包接线与守卫

`product/scripts/prepare_dist.sh` 在快照 materialize 后执行补丁，`--check` 阶段校验
补丁存在且只有一处。

`product/release/frontend/test_close_to_background.py` 钉三件事：

- 前端补丁：主窗口走 `hide()`，副窗口/非 macOS 仍保留唯一一次 `destroy()`；
- Rust 壳：`CloseRequested` 拦截、`prevent_close()`、`window.hide()`、`Reopen` 恢复；
- ACL：`main` 在能力窗口列表里，且 `core:window:allow-hide` 存在。

三处都做了变异：拿掉 `hide` 分支、拿掉 Rust 关闭/reopen、拿掉 ACL 项或 `main` 覆盖，
对应守卫必须变红。

## 验证

- `cargo check --manifest-path product/app/src-tauri/Cargo.toml`：通过。
- `product/scripts/prepare_dist.sh`：应用与 `--check` 均通过；补丁后的
  `main-*.js` 通过 `node --check`。
- `npm test`（`product/app`）：3973 通过 / 1 跳过 / 0 失败。
- 编译产出的 `gen/schemas/capabilities.json` 已包含 `core:window:allow-hide`，
  窗口列表包含 `main`。
- 正式包构建日志包含 `main-DJf8tMan.js: main window close now hides to background`
  与 `close-to-background patch present`。
- `install_app.sh verify`：标识 `ai.openlumind`，签名 `Lumind Local Signing`，
  `codesign --verify --deep --strict` 通过；随包资源 1516 文件 / 2046 知识块 / 142 工具；
  Chrome / Chromium native messaging host 已重新注册。
- 已装 `michael-ide` sha256 `8721a64ec6d3636fd4ca881c14002fe87ef7f93e9ffa1c7d75a369b3ca3effa1`。

本轮没有做自动化 GUI 点击关闭的真窗口复验；ACL 只做到了编译产物与生成 ACL 的静态
确认。关闭后是否还弹提示，以重新启动后的实际窗口为准。

## 安装与清理

- 2026-12-04 08:42 第一次构建安装（无 ACL 权限），用户实测弹出 ACL 提示。
- 2026-12-04 08:51 补 ACL 后重建安装，覆盖到 `~/Applications/OpenLumind.app`，并重新启动。
- 按用户要求删除全部旧安装包备份：
  `OpenLumind.app.bak-20261203-222336`、`OpenLumind.app.bak-20261204-084301`、
  `OpenLumind.app.bak-20261204-085108`。当前没有保留回滚点；下一次 `install` 会重新生成一份。

## 真窗口验收步骤

1. 从 `~/Applications/OpenLumind.app` 启动，点红绿灯：窗口消失，进程仍在，不出现 ACL 提示。
2. 点 Dock 图标：主窗口回来，原会话和界面状态还在。
3. Cmd+Q：前端落盘后进程结束，`lsof -iTCP:8787` 放开。
4. 打开副项目窗口再关闭：窗口销毁，`pgrep` 中该窗口拉起的 MCP 子进程被回收。

## 失效边界

- 只在 macOS 生效。Windows/Linux 没有托盘，当前关闭仍等于退出；要做后台常驻需要先加托盘。
- 隐藏不是零成本：WebView、终端、LSP、本地大脑和 MCP 子进程都继续占资源。
- Cmd+Q 仍是 3 秒后硬退出；前端落盘超过 3 秒的极端情况没有在本轮改变。
- 如果关闭后仍看到 ACL 提示，先确认跑的是不是旧进程；旧进程不会自动换成新包。
