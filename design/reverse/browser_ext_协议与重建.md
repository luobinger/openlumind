# browser_ext / browser_bridge 逆向与重建（0.14.7 引入，0.14.12 接管核心）

> 目标模块：`browser_ext`（扩展侧）、`browser_bridge`（应用侧 native-messaging host）、`browser_user_cdp`（用扩展的 chrome.debugger 借用户真实浏览器）。三者是同一条链：**IDE 核心 ↔ native messaging（stdio, 4字节长度+JSON）↔ Chrome 扩展 ↔ chrome.debugger/CDP ↔ 用户标签页**。

## 一、身份与证据（已固定）

| 项 | 值 |
|---|---|
| 扩展名称 / id | Mr. Day One / `nkikgplegbaljbdemdickeadfioopmmb` |
| 版本 | `1.0.0`，MV3，min Chrome 116 |
| 权限 | `debugger, tabs, tabGroups, nativeMessaging, alarms`；`host_permissions=<all_urls>` |
| native host 名 | `ai.mrdayone.browser` |
| host 可执行 | **就是应用本体** `/Applications/Mr. Day One.app/Contents/MacOS/Mr. Day One`（`type: stdio`） |
| allowed_origins | `chrome-extension://nkikgplegbaljbdemdickeadfioopmmb/` |
| 文件 sha256 | manifest `3034483b…51aa2` / background.js `d8608d95…39a10c` / popup.js `ef18b6bb…4422fe` / popup.html `c9c992e1…3a5f58` |

证据：`~/Library/Application Support/Google/Chrome/NativeMessagingHosts/ai.mrdayone.browser.json` + 扩展目录明文源码。
交叉验证：应用二进制内同时存在全部 OPS 字符串——`tabs.list(8) tabs.get(10) tabs.create(5) tabs.adopt(2) tabs.navigate(2) tabs.activate(2) tabs.close(2) dbg.attach(2) dbg.detach(2) dbg.send(2) focusedWindowId(5)` 以及 `ai.mrdayone.browser`、`[USER_BROWSER_GONE]`。⇒ 应用侧 `browser.rs/browser_bridge` 用的就是这套协议。

## 二、传输层（Chrome native messaging）

- stdio，二进制帧：`uint32 长度`（本机字节序，arm64/x86 为小端）+ UTF-8 JSON，单条 ≤1MB（Chrome 限制）。host 写 stdout、读 stdin。
- 扩展用 `chrome.runtime.connectNative("ai.mrdayone.browser")` 建立 `port`；`port.postMessage(obj)` / `port.onMessage`。
- 保活：`alarms` 每 0.5 分钟尝试 `connect()`；连接后 host 必须在 **10s 内先发一条消息（greeting）**，否则扩展断开并退避重连（2/4/8/16/30 分钟）。⇒ 应用侧 host 模式启动时必须尽快吐第一条消息。

## 三、消息协议（重建）

方向约定：`E→H` = 扩展发给 host(应用)，`H→E` = 应用发给扩展。

| 类型 | 方向 | 结构 | 语义 |
|---|---|---|---|
| hello | E→H | `{t:"hello", version, ua, brands[]}` | 连接后首帧；host 用它做问候/识别 |
| greeting | H→E | 任意首帧（推断为 `{t:"ide", up:true}`） | 10s 内必须到达，置 `greeted=1` |
| ide | H→E | `{t:"ide", up:bool}` | IDE 存活状态；`up:false`⇒扩展释放所有 debugger |
| req | H→E | `{t:"req", id:int, op:str, args:{}}` | 请求一个操作 |
| res | E→H | `{t:"res", id:int, ok:bool, result|error}` | 对应 req 的应答 |
| ev(cdp) | E→H | `{t:"ev", kind:"cdp", tabId, method, params}` | 被 attach 标签页的 CDP 事件原样转发 |
| ev(detached) | E→H | `{t:"ev", kind:"detached", tabId, reason}` | debugger 掉线 |
| ev(tab) | E→H | `{t:"ev", kind:"tab", op:"created|updated|removed", tab}` | 仅"AI 那组"标签页变化 |

### OPS（H→E 的 `op`，扩展 `OPS` 表；`args` → `result`）

| op | args | result | 说明 |
|---|---|---|---|
| `tabs.list` | — | `{focusedWindowId, tabs:[summary & {ours}]}` | 列全部标签页 |
| `tabs.get` | `{tabId}` | `summary & {ours}` | |
| `tabs.create` | `{url?, active?}` | summary | 在当前聚焦窗口建页，收进分组 |
| `tabs.adopt` | `{tabId}` | summary | 把已有页收进分组 |
| `tabs.navigate` | `{tabId, url}` | summary 或 `{id,timedOut:true}` | 等 URL 到达（≤10s）；浏览器自带页先离开再挂 |
| `tabs.activate` | `{tabId}` | summary | 激活页并聚焦窗口 |
| `tabs.close` | `{tabId}` | `{closed:tabId}` | |
| `dbg.attach` | `{tabId}` | `{attached:tabId, targetId}` | `chrome.debugger.attach(tab,"1.3")`，返回 page targetId |
| `dbg.detach` | `{tabId}` | `{detached:tabId}` | |
| `dbg.send` | `{tabId, method, params}` | CDP 返回值 | 原样 `chrome.debugger.sendCommand` |

`summary(tab) = {id, windowId, index, active, groupId, title, url|pendingUrl, status, discarded}`。

### 分组语义
- AI 操作的标签页收进标题为 **"Mr. Day One"**、颜色 blue 的 tabGroup；弹出窗口里无法分组的页面记进 `extra` 集合当作本组。
- 只把"本组"标签页的 created/updated/removed 作为 `ev(tab)` 上报；用户其它标签页不外发（隐私边界，源码注释明确）。
- `target=_blank`/`window.open` 从本组页打开的新页自动入组。

## 四、应用侧映射（待补/验证目标）

扩展 OPS 是"低层浏览器动作"；IDE 侧 Tauri 命令（strings 已见）是"高层工具"：
`browser_navigate, browser_type, browser_press, browser_switch, browser_upload, browser_watch, browser_relay, browser_bridge, browser_pane, browser_page, browser_instances, browser_mirror, browser_console, browser_human, browser_user_cdp, browser_user_act, headless-browser`。

假设映射（**待验证**）：高层命令由 `browser.rs` 编排成若干 `req`：如 `browser_navigate`→ `tabs.navigate`(+`dbg.attach`+`Page.enable`+`Page.navigate`)；`browser_type/press`→ `dbg.send("Input.dispatchKeyEvent")`/`Input.insertText`；`browser_user_cdp`→ `dbg.attach`+`dbg.send` 直通；`browser_instances`→ `tabs.list`。`browser_bridge`= host stdio 主循环；`:55528` 监听之一可能是 UI↔host 的内部桥（**待验证**）。

## 五、验证目标（browser_ext 判定"已重建"须全过）

1. **静态完整性**：扩展 4 文件 sha256 已记录；与应用二进制 OPS 字符串交叉命中（✅ 已过）。
2. **协议 schema 可复现**：按本文 `nm_client.py` 能对 host 正确编码/解码帧。
3. **动态握手**：以 `argv=chrome-extension://nkikgplegbaljbdemdickeadfioopmmb/` 启动 host，写入 `hello` 帧，**10s 内收到 greeting 帧**（需在应用未运行、或隔离 HOME 下做；运行中会因单实例转交 deep-link 而测不到）。→ `product/recon/browser_ext/nm_client.py --handshake`
4. **端到端**：加载扩展 + 应用运行，`tabs.list` 返回真实标签页、`dbg.attach` 后 `dbg.send("Page.navigate")` 生效。
5. **隐私边界**：非本组标签页不外发（源码已实现，端到端验证）。

## 六、未知 / 下一步
- greeting 首帧的确切 JSON（用握手实验抓）。
- 高层 `browser_*` 命令到 OPS 的确切编排（静态反汇编 `browser.rs` 或 hook IPC）。
- `:47821`(origin-gated gateway) 与 `:55528` 的角色划分；`automation-server`（chromiumoxide, 另一条 headless 路径）与扩展路径的边界。

## 七、V2 行为验证结果（2026-11-30）

`product/recon/browser_ext/mock_harness.mjs`：用 Node 起 mock `chrome.*`，**加载真实的扩展 `background.js`**，按协议驱动并断言。**12/12 通过**：
- `hello` 连接首帧；`ide up`；`tabs.list`（含 focusedWindowId）；`tabs.create`（并归入 "Mr. Day One" 分组）；`tabs.navigate`；`dbg.attach`（返回 targetId）；`dbg.send`（原样回传）；未知 op → `ok:false`；`tabs.close`；事件 `ev(tab)` 仅对被 attach/本组页上报，**对外部标签页不外发（隐私边界成立）**。
- 运行：`node product/recon/browser_ext/mock_harness.mjs`。⇒ browser_ext 由 V1 升到 **V2（行为判别）**。剩余到 V3 需真实 Chrome + 应用联调（`dbg.send("Page.navigate")` 生效）。

## 八、browser_bridge 应用侧握手（V2，2026-11-30）

用隔离 HOME 起一份 host 实例（不干扰正在运行的实例），按 native-messaging 帧写 `{t:"hello",...}`，成功在 10s 内收到**真实首帧**：

```
{"t": "ide", "up": false, "ext": "1.1.1"}
```

- 结论：①应用侧 host 的**帧编码 = 4 字节本机(小端)长度 + UTF-8 JSON**（我们按此写/读都通）；②greeting 首帧结构 = `{t:"ide", up:bool, ext:"<协议版本>"}`（`up:false` 表示 IDE 核心尚未接管；`ext:"1.1.1"` 是扩展协议版本，注意它 ≠ 扩展 manifest 的 `1.0.0`）；③host 会先于 hello 主动吐 greeting，满足扩展"10s 内必须先说话"的要求。
- 复现：`env HOME=/tmp/mdo_iso python product/recon/browser_ext/nm_client.py --handshake --force`。
- 静态一致性：应用二进制含全部 wire 字段 `tabId(78) windowId(17) groupId(12) discarded(6) pendingUrl(2) attached(56) targetId(2) focusedWindowId(5) ours(131) closed(128)` + `ai.mrdayone.browser` + `USER_BROWSER_GONE` + `browser_bridge/browser_ext`。⇒ browser_bridge 达 **V2**。

## 九、OPS 全覆盖（19/19，2026-11-30）

`mock_harness.mjs` 扩展到覆盖全部 10 个 OPS，**19/19 通过**：`tabs.list/get/create/adopt/navigate/activate/close`、`dbg.attach`（返回 `T<tabId>` targetId）、`dbg.send`、`dbg.detach`；并验证 `chrome.debugger.onEvent → ev(kind:"cdp")` 原样转发、**detach 后不再转发**、非本组/未 attach 页不外发。⇒ 扩展侧 `browser_user_cdp`/`browser_relay` 达 V2；到 V3 需接真实 Chrome 与应用端 CDP 直通。
