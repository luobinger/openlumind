# 对照报告：早期源码 v0.3.15 ↔ 已装二进制 v0.14.31

> 源码：`…/4.备份资料/01.lumind-desktop/Westack IDE/`（git `885aae0`，2026-07-27，`Westack IDE` v0.3.15，identifier `com.westack.ide`，crate `westack_ide_lib`，作者 `Michael`）
> 二进制：`/Applications/Mr. Day One.app`（`Mr. Day One` v0.14.31，identifier `ai.devin.ide`，crate `michael_ide_lib`，构建 2026-11-26）
> 间隔约 4 个月、11 个中版本。**同一代码血缘，产品名/包名改过。** 以下逐层对照。

## 0. 一句话结论

0.3.15 是"**本地优先、无账号、无计费、无云依赖**"的 Westack IDE；0.14.31（Mr. Day One）在保留 IDE 骨架的同时，**新增了云端 handoff 网关、落盘加密、浏览器扩展 CDP 接管、自动更新、以及 agent/钱包/邮件/密钥库/会话记忆等一整套代理能力**，crate 也由 `westack_ide_lib` 变回内部代号 `michael_ide_lib`。上一轮的静态推断，绝大多数被源码证实，少数细节被修正。

## 1. 身份对照

| 项 | 源码 v0.3.15 | 二进制 v0.14.31 |
|---|---|---|
| productName / bundle | `Westack IDE` / `com.westack.ide` | `Mr. Day One` / `ai.devin.ide` |
| Rust lib crate | `westack_ide_lib` | `michael_ide_lib` |
| 版本 | 0.3.15 | 0.14.31 |
| 作者/版权 | `Michael` | `weiligon`（构建机用户 `michael`） |
| 前端 | Monaco + 自研 `src/main.js`(4万+行) | 编译进 `__TEXT` 的 `assets/*.js` |
| 后端规模 | src-tauri 39 个 `.rs`，约 39,082 行 | 更大（含更多模块，见 §3） |
| 签名 | ad-hoc | `Mr Day One Local Signing`，未公证 |

## 2. 架构层对照（证实/推翻上一轮假设）

| 组件 | 源码 0.3.15 | 二进制 0.14.31 | 判定 |
|---|---|---|---|
| 框架 | Tauri 2 + Rust | Tauri 2.11.5 + Rust | **证实 H-0001**（源码即证） |
| 自动化服务 | `automation-framework` = `rust-automation-framework`：`rpc.rs` + `http_server.rs`(axum 127.0.0.1) + `browser.rs`(CDP `webSocketDebuggerUrl`) + `system.rs` | `automation-server` = `rust_automation_framework`：browser/system/**privacy** + chromiumoxide 0.7 + JSON-RPC | **证实 H-0004/H-0005**，并显示 `privacy.rs` 为新增 |
| 浏览器接管 | 启动受管 Chromium，走 CDP（无扩展） | **Chrome 扩展 `nkikgple…` + nativeMessaging + chrome.debugger** | **重大新增**（0.3.15 无扩展） |
| 落盘加密 | **无**（`grep encrypt/decrypt` 零命中） | `lc1:` / `local_crypto.rs` | **新增**（证实 H-0003 是新功能） |
| 云 handoff 网关 | **无**；只有 `local_bridge.rs`：回环+**40 字符 bearer token**+单目录 | `gateway_route.rs`+`handoff.rs`：`:47821` **Origin 白名单**（信任 `code.mrday.one`）+`x-mrday-handoff` 头 | **新增且机制被替换**（token-bridge → origin-handoff） |
| 自动更新 | `createUpdaterArtifacts:false`，README「无自动更新器」 | `tauri_plugin_updater` + `code.mrday.one/api/ide/update` | **新增** |
| 会话/记忆存储 | **无** `conversation_store`/sqlite/`session_registry`/`memory-episodes` | 均有（45MB sqlite、记忆图、request-ledger） | **新增** |
| 密钥/钱包/邮件 | 仅 `local_profiles.rs` 把模型密钥写 `model-profile-secrets.json`(0600) | `secret_vault_*`、`agent_wallet_*`、`agent_mail_*` | **新增/升级** |
| 技能库 | `resources` 仅 1 个 `SKILL.md`(testing-ide) + 162 tools prompts | 内嵌 **434 个 SKILL.md** | **大幅扩张** |
| MCP | `mcp.rs`：`mcp_connect/call/disconnect/status` | 增 `mcp_connect_full/take_changes/pending_auth/pending_elicitation/elicit_respond` | **MCP 规范升级**（elicitation） |
| AI 网关 | `ai.rs` OpenAI 兼容 + `reqwest` | 同源 `ai.rs` + `gateway_route` 路由 model | 延续 |

## 3. 命令面：源码已有 vs 二进制新增

源码 `#[tauri::command]` 约 **200 个**，覆盖面极广，样本：
`browser_navigate/type/press/click/scroll/screenshot/eval/cookies/storage/set_viewport`、`git_*`（30+，含 `git_worktree_add`）、`term_*`、`lsp_*`、`proxy_*`、`mcp_*`、`tasks_list/task_run_capture`、`read/write_text_file`、`search_*`（arxiv/pubmed/github/gitlab/gitee/npm/pypi/… 40+ 引擎）、`generate_3d/texture/music/voice/sound/motion`、`live_flights/markets`、`track_shipment`、`shop_catalog`、`db_query`、`qr`、`westack_*`（bridge/knowledge/profile/model）。

**二进制里出现、而 0.3.15 源码没有的（新能力）**：
- 浏览器：`browser_user_cdp`、`browser_human*`、`browser_relay`、`browser_mirror*`、`browser_watch`、`headless-browser`
- 密钥/金钱/邮件：`secret_vault_set/note`、`login_fill_code`、`agent_wallet_pay/balance`、`agent_mail_fetch/check`
- 会话/记忆：`conversation_session_fork/delete`、`session_memory_read/write`、`session_registry_beat/put`、`model_records_export`
- 平台：`webview_snapshot/hide/show`、`mobile_screencapture`、`static_site_open`、`crash_log_append`、`ui_language_save`、`chat_mirror_read`、`stream_draft_clear`、`upstream_sources`、`live_environment`
- 工程：`project_lint_run`、`git_commit_paths`（源码为 `git_commit`）、`web_memory_level`、`core_zone_absorb`

> 注：源码里的 40+ 搜索/生成/行情类命令，本轮未在二进制上逐条核对，标注为**未验证**（很可能仍在，只是我没做全量字符串比对）。

## 4. 源码附带的直接价值

- **automation RPC 方法词汇表（0.3.15 `rpc.rs`）**：`browser.start/goto/click/type/wait/eval/screenshot/content/close`、`system.init`、`mouse.move/click/double_click/drag/scroll`、`keyboard.type/press/combo`、`sleep`、`recorder.save/list/replay`；HTTP（axum）路由 `/health`、`/api/mouse/*`、`/api/keyboard/type`、`/api/task/*`。→ 这是对 0.14.31 `automation-server` 做 JSON-RPC method 枚举的**现成起点**（同源，方法名大概率小幅演进）。
- **鉴权机制演进**：`local_bridge` 用 `bridge_core::generate_token(40)` 出 40 位 bearer token、单目录、只回环、启动返回一次 → 说明作者一贯思路是"回环+令牌"；0.14.31 的 `:47821` 把令牌换成了 `x-mrday-handoff` 头 + Origin 白名单。逆向该令牌时先查 `code.mrday.one` 前端如何注入即可。
- **加密是纯新增**：0.3.15 源码无任何加密，`lc1:` 只能在 0.14.31 二进制里动态 hook，指望在旧源码里找算法是走不通的。

## 5. 安全观察（源码侧）

- `converged/server/bt.txt` 是上游自带的 **SSH 授权后门脚本**（配合 `deploy_key.pub`，会把第三方公钥写进 `~/.ssh/authorized_keys`）。源码 map 本身已标注"永不执行"。已确认它在备份里，勿运行。
- `automation-framework` 的 HTTP 无鉴权（0.3.15 仅绑 `127.0.0.1`，靠回环默认安全）——到 0.14.31 靠 Origin 白名单，若白名单可伪造则是本地风险点（承接上一轮 H-0002/安全评估线）。

## 6. 时间线与产品走向

`michael-ide`(内部代号，见 `devin/1781382190-integrate-michael-ide` 分支) → `Westack IDE` 0.3.15（2026-07，纯本地、无账号/计费/云/更新器）→ `Mr. Day One` 0.14.31（2026-11，加云 handoff、加密、扩展接管、钱包/邮件/密钥库、会话记忆、自动更新）。方向：**从"离线本地 IDE"升级为"接云的代理式桌面助手"**，攻击面与能力同步大幅扩张。

## 7. 未决

1. 二分定位：0.3.15→0.14.31 之间 `lc1:`、扩展、handoff 各自在哪个版本引入（`devin/*` 73 分支里有对应时间戳提交可查）。
2. 二进制 434 技能的来源聚合（`local-assets/catalog/skills` + 各 `update-skills-*` 分支 + anthropics/openai 上游）。
3. 0.14.31 是否保留 0.3.15 的 40+ 搜索/生成命令（需全量命令名提取）。
4. `x-mrday-handoff` 令牌的生成与可重放性（承接本地网关安全线）。
