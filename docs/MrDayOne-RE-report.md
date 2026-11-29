# Mr. Day One 逆向报告

> 目标：本机 `/Applications/Mr. Day One.app`（内部名 `Michael`/`michael_ide`，Bundle ID `ai.devin.ide`，版本 `0.14.31`）
> 方法：只读静态分析 + 运行时观测（进程/端口/落盘数据），不改动原始件。
> 结论等级：`已证实`＝有直接字节/运行时证据；`强推断`＝多源一致但未单点验证；`未决`＝见文末。

---

## 1. 身份

| 项 | 值 |
|---|---|
| 显示名 / Bundle ID | Mr. Day One / `ai.devin.ide` |
| 版本 | `0.14.31`（`CFBundleVersion` 同） |
| 版权 / 最低系统 | `Copyright (c) 2026 weiligon` / macOS 13.3 |
| 主可执行 | `Contents/MacOS/Mr. Day One` — Mach-O 64-bit **arm64**, PIE，61.8 MB |
| SHA-256（主） | `b5ebe7e31ec1b599342ea2161865c25962e6a1b28902e6af5da8756fc247a1d4` |
| 第二可执行 | `Contents/MacOS/automation-server` — Mach-O arm64，11.9 MB |
| SHA-256（automation-server） | `a45b247433f8d9c4687a7c9f26f0d8cdf84434af1ab3a634215e1510ddc305fd` |
| 框架/工具链 | **Tauri v2.11.5**（Rust crate `michael_ide_lib`）+ 系统 WebKit/AppKit（**非 Electron**） |
| Rust 构建痕迹 | `/Users/michael/.cargo/registry/...`、rustc `48a229ce…` — 作者构建机用户名为 `michael` |
| 签名 | `Authority=Mr Day One Local Signing`，`TeamIdentifier` 未设置，`flags=0x10000(runtime)` 硬运行时 |
| Gatekeeper | `spctl -a` → **rejected**（自签名、未公证） |
| 内嵌资源 | `Contents/Resources/`：`icon.icns`，`blender-mcp/{blender-1.0.3.mcpb, mcp-1.0.3.zip}` |

## 2. 架构

这是「**AI 代理式桌面 IDE**」三层结构：

```
┌─────────────────────────────────────────────────────────────┐
│ 前端 WebView (Tauri, WKWebView)  assets/*.js  ── invoke ──┐   │
├───────────────────────────────────────────────────────────┴─┤
│ 主进程 Mr. Day One  (Rust: michael_ide_lib, Tauri 2.11.5)    │
│  ai · gateway_route · local_crypto · conversation_store      │
│  session_registry · lsp · debug · terminal · watcher · proxy │
│  browser · web_process · mse · handoff · knowledge · tee     │
│  extensions(MCP) · office_addin_install · location · music   │
│  本地 HTTP 网关 127.0.0.1:47821 (Origin 白名单) + :55528     │
├─────────────────────────────────────────────────────────────┤
│ 子进程 / 外设                                                 │
│  • automation-server  (rust_automation_framework)            │
│      chromiumoxide 0.7.0 CDP + tungstenite WS + macOS AX     │
│  • Chrome 扩展 nkikgplegbaljbdemdickeadfioopmmb (MV3)        │
│      debugger + <all_urls> + nativeMessaging                 │
│  • MCP 服务器：@cloudbase/cloudbase-mcp、Captae.app mcp      │
│  • Blender MCP（内嵌 .mcpb）                                  │
└─────────────────────────────────────────────────────────────┘
```

要点：

- 主进程同时充当 Chrome 的 **Native Messaging Host**。清单 `~/Library/Application Support/Google/Chrome/NativeMessagingHosts/ai.mrdayone.browser.json` 指向该二进制，`allowed_origins` 仅 `chrome-extension://nkikgplegbaljbdemdickeadfioopmmb/`。实测另一个实例的启动参数正是该 `chrome-extension://…/`（由 Chrome 拉起，父进程=Chrome）。
- 运行时子进程可见 `npm exec @cloudbase/cloudbase-mcp@latest`（腾讯 CloudBase MCP）与 `Captae.app mcp --stdio`（截屏/录屏 MCP），说明它有「按需拉起 MCP 工具」的能力。
- `automation-server` 当前未常驻，按需启动；它内嵌大量 Chromium DevTools Protocol 类型定义与 `chromiumoxide-0.7.0`，并以 `automation server on http://…`、`Content-Type: application/json`、JSON-RPC（`jsonrpc/method/params/id`）通信——即一个**本地 JSON-RPC 自动化服务**。

## 3. 工具 / IPC 命令面（能力清单）

从前端 `invoke` 名称（`strings` 恢复，截取）可见这是权限极高的「桌面 + 浏览器 + 文件 + 支付 + 邮件」代理：

- **浏览器**：`browser_navigate/type/press/switch/upload/watch/relay/mirror/pane/page/console/instances`、`browser_human*`、`browser_user_cdp`、`headless-browser`。实现双通道：① 通过扩展 `chrome.debugger.attach` + `sendCommand` 直接对**用户真实标签页**发 CDP；② 通过 `automation-server` 启动受管 Chromium。
- **桌面（非浏览器）**：`automation-server` 的 `system.rs` 使用 macOS **Accessibility API**（`AXPress/AXOpen/AXChildren/AXRole`…）+ 完整键码映射做点击/键入；运行时字符串明确提示需在「系统设置 › 隐私与安全 › 辅助功能」授权，否则合成事件被系统丢弃。
- **机密/账号**：`secret_vault_set`、`secret_vault_note`、`login_fill_code`。
- **支付/邮件**：`agent_wallet_pay`、`agent_wallet_balance`、`agent_mail_fetch/check`。
- **MCP**：`mcp_connect_full`、`mcp_take_changes`、`mcp_pending_auth`、`mcp_pending_elicitation`、`mcp_elicit_respond`。
- **会话/记忆**：`conversation_session_fork/delete`、`session_memory_read/write`、`session_registry_beat/put`、`model_records_export`。
- **开发**：`project_lint_run`、`git_commit_paths`、`git_worktree_add`、`write_file_bytes`、`read_document`、`static_site_open`。
- **其它**：`mobile_screencapture`、`task_run_capture`、`webview_snapshot`、`upstream_sources`、`skills_write/delete`。

## 4. 内嵌技能库

主二进制 `__TEXT`（vmsize ≈ 60 MB）内编译进约 **434 个 `SKILL.md`** 及参考包，来源包括 `anthropics/skills`、`openai/skills`、`anthropics/knowledge-work-plugins`，覆盖 Godot/Blender/Unity、Android/iOS、以及 **`penetration-testing`、`evidence-gate`、`consolidate-memory`、`playwright-best-practices`** 等。因此二进制里出现的大量 `TARGET`/`attacker.com`/`169.254.169.254`/AES/DPAPI 等字符串属于**随包文档模板**，不是应用自身逻辑，勿误判为恶意代码。

## 5. 落盘数据模型

目录 `~/Library/Application Support/ai.devin.ide/`（当前约 48 MB）：

- `conversations.sqlite3`（45 MB）：`conversation_sessions`(16)、`conversation_transcript_events`(1787)、`conversation_state`(1, 已加密 ~46 MB)、`conversation_transcript_segments`、`conversation_rendered_runs_z`(67) 等；事件表带 `checksum`+`byte_len` 分片校验。
- **加密**：`conversation_state.payload`、`session_json`、事件 `payload` 均以 `lc1:` 前缀存储 → 由 `local_crypto.rs` 加密（初化失败会「明文存储」并记日志）；密钥来源指向系统钥匙串（存在 `local_crypto_key_lost` 恢复分支）。
- `settings.json`（1.1 MB）：键 `editor-prefs / custom-skills / trustedWorkspaces / ai-config / custom-models / approvedWorkspaceExecConfigs`；`ai-config` 含 `baseUrl/apiKey/gatewayApiKey/customBaseUrl/customApiKey/providerMode/model/gatewayRouteId`（**敏感**，本报告不转录取值）。
- `request-ledger.json`（400 条 LLM 请求审计：`t/path/model/host/msgs/in/out/ms/ok/err…`，**含对话内容，敏感**）。
- `memory-episodes.json` / `memory-kg.json`（按工作区记忆）、`session.json`、`editor-session.json`、`turn-signals.json`、`lck.bin`（32B 随机锁/盐）。
- 偏好：`~/Library/Preferences/ai.devin.ide.plist`；缓存：`~/Library/Caches/ai.devin.ide`。

## 6. 网络与信任面

- 本地：`127.0.0.1:47821`（HTTP 网关，**Origin 白名单**，非法来源返回 `403 origin not allowed`，`Cache-Control: no-store`，`Vary: Origin`）；`127.0.0.1:55528`（仅监听，GET 无 HTTP 应答，疑为扩展桥/WS——见未决）。
- 远端：更新/后端 `https://code.mrday.one/api/ide/update`、`https://cn.mrday.one/api/`；`ai-config.baseUrl` 指向用户自配或内置网关。分发为**自签名 + 未公证**，更新信任链需进一步验证。
- 扩展权限极高：`debugger`（=完整 CDP，可读页面/网络/存储、注入脚本）+ `tabs/tabGroups` + `<all_urls>` + `nativeMessaging`——等于可接管用户所有浏览会话。

## 7. 未决与下一步（可作为二次会话起点）

1. `lc1:` 的具体算法、KDF 与密钥位置（钥匙串条目名）——需动态 hook `local_crypto.rs` 的加解密入口并比对 test vector。
2. `:55528` 的协议与鉴权（是否 WS、如何与扩展 native messaging 协同）——抓 `chrome.debugger` 与本地端口的流量。
3. `gateway_route` 的完整状态机与 Origin 允许清单生成规则。
4. 更新包签名验证：`code.mrday.one` 返回体的签名/`root_cert`（二进制出现 `root_cert was provided, but feature rustls-tls-webpki-roots is not enabled`）。
5. `secret_vault_*` 与 `agent_wallet_pay` 的后端契约。

证据账本、符号表、假设表见 `.reverse/mrdayone/`（`case.json`、`symbols.md`、`hypotheses.md`）。
