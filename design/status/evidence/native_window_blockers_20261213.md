# 原生窗口验收的隔离与端口阻断（2026-12-13 实测）

> **历史快照提示**：本文记录的是 2026-12-13 候选包阶段实测，不代表最新已装包状态；最新已装状态见 [current.json](../current.json) 与 [HANDOFF.md](../HANDOFF.md)。

> 这是阻断记录，不是通过证据。下列命令与输出均为本工作区当日实际执行结果。

## 结论

候选 r4 的原生窗口在本会话可以启动、也拿到过一次可读的无障碍树，但**无法在满足「不改 8787、不碰用户数据、可重复」的前提下完成原生验收**。原因是应用本身把网关端口和 WebKit 存储位置写死，而当前 shell 的系统沙箱又拦住了隔离副本需要的目录创建。V09 原生退出重开、V11 原生停止、V17 原生工具卡/计划/键盘/主题，以及首次存档告警的原生原因，本轮均未验。

## 1. 端口写死，隔离实例也要占 8787

- `product/app/src-tauri/src/ai.rs`：`const GATEWAY_BASE: &str = "http://127.0.0.1:8787";`，`MICHAEL_GATEWAY_HEALTH_URL` 同为 8787。
- `product/app/src-tauri/src/local_brain.rs`：`const BASE: &str = "http://127.0.0.1:8787";`，启动随包网关时 `.env("PORT", "8787")`。
- `product/release/frontend/ol_bootstrap.js`：`var LOCAL = managed ? runtime.baseUrl : 'http://127.0.0.1:8787';`
- 没有 `OPENLUMIND_GATEWAY_PORT` 之类的覆盖入口；`OPENLUMIND_EXTERNAL_GATEWAY=1` 只是不拉起随包网关，前端与 Rust 仍打 8787。

实测（隔离 HOME + `OPENLUMIND_EXTERNAL_GATEWAY=1`）：

```
$ HOME=<scratch>/home3 OPENLUMIND_EXTERNAL_GATEWAY=1 .../OpenLumind.app/Contents/MacOS/lumind-ide
INFO ... ai: MSE establish: MSE pubkey fetch: error sending request for url (http://127.0.0.1:8787/api/crypto/pubkey)
$ lsof -nP -iTCP:8787 -sTCP:LISTEN   # 空
```

不拉起网关时不绑 8787，但任何需要模型的验收（停止、审批、工具卡、真实上游接续）都必须让应用连 8787，与「使用随机端口」的硬约束冲突。

## 2. WebKit 存储不跟 HOME 走

使用原 bundle id（`ai.openlumind`）并设置 `HOME=<scratch>/home` 时，应用数据目录确实隔离在 `$HOME/Library/Application Support/ai.openlumind`，但 WebKit 存储仍写入真实用户目录：

```
$ find ~/Library/WebKit/ai.openlumind -newermt "2026-12-13 15:20"
.../WebsiteData/Default/.../LocalStorage/localstorage.sqlite3-wal
.../WebsiteData/Default/.../origin
.../WebsiteData/ResourceLoadStatistics/observations.db-wal
```

即隔离实例会读写用户真实的前端存储（会话标签、布局等）。测试前做了 7.2 MB / 20 个文件的快照，测试后整体换回并逐文件校验：

```
$ diff wk.sha wk.now && echo verified
restore verified: 20 files identical
```

## 3. 换 bundle id 的隔离副本拿不到可用窗口

复制 r4 为 `OpenLumind-nativetest.app`，`CFBundleIdentifier=ai.openlumind.nativetest`，ad-hoc 重签（`codesign --force --deep --sign -`）后：

- 不加处理时 WebKit 目录创建全被沙箱拒绝（11 条）：

```
could not create directory ".../Library/WebKit/ai.openlumind.nativetest/WebsiteData/Default" ... Code=513 ... Operation not permitted
```

- 预先用未沙箱重跑建好 `Default`、`LocalStorage`、`ResourceLoadStatistics` 等目录后，WebKit 文件写进了 `ai.openlumind.nativetest`；scratch 路径的副本只剩一条 `sandbox_extension_issue_file_to_process ... Operation not permitted`（应用包本身），复制到工作区内再签后这条也消失（0 条拒绝）。但三种情况下应用都始终没有窗口：

```
$ app windows "lumind-ide"  →  []
```

样例进程：pid 22047 / 23648 / 25860 / 27803，日志只有 4 行启动信息，没有窗口创建错误。同一天更早的一次启动（pid 99523，原包、`HOME=<scratch>/home`）曾拿到窗口 `43454`（标题 `workplace — OpenLumind`）和 63 个无障碍元素，说明这条路本来可行，但在当前 shell 沙箱里不可重复。

## 4. 首次存档告警的可能来源（代码推断，未在原生窗口观测到）

告警文案只有一个：`无法保存运行记录，已暂停写入。`，出自 `product/release/frontend/agent/runtime.js:48`；`recover`/`begin` 抛出任何非 `RESULT_UNKNOWN` 的错误都会触发它（`runtime.js:46-53`）。按现有实现，能走到这里的只有三种：

1. `STORE_BUSY`：日记事务要求 `BEGIN IMMEDIATE`，连接池 `busy_timeout` 是 10 秒（`conversation_store.rs:346`），写锁超过 10 秒才失败。
2. `SCHEMA_MISMATCH` / `STORE_UNAVAILABLE`：日记表版本或摘要不一致、库不可用（`agent_runtime/mod.rs` 的 `check_schema`/`db`）。
3. 新会话首次转录超过重试窗口仍未落盘：`journal.begin` 只对 `SESSION_NOT_SAVED` 重试 5 次，合计约 1.78 秒（`agent/journal.js:14-25`）；`recover` 对同一错误直接返回 `pending:false`（`agent_runtime/journal.rs:12`），所以卡点在 `begin`。

这三种哪一种是现场原因，需要原生窗口复现时抓 `agent_journal` 的错误码，本轮没有拿到，仍记为未定。

## 4b. 后续：原生窗口已打通（2026-12-13 16:20 前后实测）

用户关闭了正在使用的应用并授权继续测试后，用下面这套隔离方式拿到了可操作的原生窗口：

1. 复制候选 r4 到工作区（`product/app/target/ol-native`，测完删除），在副本 `Info.plist` 的 `LSEnvironment` 写入隔离 `HOME`、含 node 的 `PATH` 和 `SHELL`，ad-hoc 重签。
2. 把 `~/Library/WebKit/ai.openlumind` 备份后替换为指向临时目录的符号链接（备份 20 个文件，测后原样还原并逐文件校验一致）。
3. 用 `open -n <副本>` 经 LaunchServices 启动。应用数据落在隔离 HOME，自带网关在 8787，应用本身仍用原 bundle id。

得到的结果：

- **真实上游模型在原生窗口完成一轮**：发送“你好，这是一次原生窗口受控测试”→ 回复“你好，lumind。我在，工作区就绪…”，随后又完成一轮带工具的执行。不是夹具。
- **同一 HOME 退出重开**：杀掉实例后重开，会话标签和消息都还在；隔离库里有 1 个会话、3 条事件。未验布局切换和草稿跨重启。
- **原生工具卡**：同一次运行里看到“写入 rain.md +3”和 python 命令执行卡，模式菜单（Ask / Agent / Plan）也在原生窗口出现。
- **首次存档告警已抓到原文**：长回合结束时出现 `chat.archiveUnsaved` 文案“对话存档没能写到这台电脑上，可能是磁盘满了。下次保存时会再试；存上之前先别退出，不然重开后最近的对话或标签可能不在。”这是存档写入失败提示，不是“无法保存运行记录”的日记告警。隔离目录的 `chat-mirror`（open/closed/roster.json.gz）和 SQLite WAL 都在正常增长，磁盘也不是满的，所以具体失败点还没定位；需要在出现时抓 `conversation_save` 的返回错误。
- **停止未确认**：在一轮进行中点了一次停止按钮，之后 3 秒和 7 秒的两张截图内容不再增长；但运行日记记录的是 `finish … incomplete / INCOMPLETE`，没有 cancel 事件，所以不能算停止已验。
- **隔离前提**：隔离 HOME 里没有登录 shell 的 PATH，code-map 第一次报“未找到 Node.js 或随包脚本”。补上 `PATH=/opt/homebrew/bin:…` 后该报错消失。这是隔离环境造成的，不是产品缺陷。
- **窗口前台依赖**：窗口在前台时可用；切到别的应用后多次出现 `NO_WINDOW`，再用 `open` 能唤回。原因未查明，记录为观察。

## 4c. 第二轮：停止缺陷定位与修复、存档告警的观察（2026-12-13 16:54–17:2x）

### 停止：原生窗口复现出缺陷并修掉

在原生窗口发“运行 sleep 120，命令结束后告诉我”，等到命令卡跑起来（1 分 04 秒）后点停止按钮。结果：命令被杀死（卡片变成 `exit -1`），正文不再增长，界面回到空闲。但运行日记里是：

```
begin → intent(command) → receipt → finish{outcome:incomplete, reason:INCOMPLETE}
```

没有 `cancel`。也就是说停止只作用在旧循环的执行上，没有走到宿主接的 `cancel()`，日记把它记成一次普通未完成，重开时分不清“用户停止”还是“失败”。

原因：补丁只把 `n$` 和 `Z$` 的开头接上 `__olContextHost().cancel()`，而原生停止按钮走的是旧循环自己的停止路径，不经过这两处；宿主的 `cancel()` 里才有 `runtime.cancel()` → `journal.cancel(handle)`。

修复：在 `product/release/frontend/ol_context_wave3.js` 的收尾 `finally` 里，`runtime.finish` 之前补一条——本轮 `session._stopRequested` 为真且尚未标记取消时，先 `snapshot.cancelled = true` 并 `runtime.cancel()`；`finish` 随后因已取消而跳过，日记以 `cancel` 结束。新增回归在 `product/app/test/wave3-context-host.test.mjs`：旧循环（无 roundDriver）里执行一次受跟踪写入、置 `_stopRequested`，断言日记有 `intent` 和 `cancel`、没有 `finish`。把修复临时拿掉时该用例变红（`fail 1`），恢复后转绿（`pass 1`），变异验证成立。

验证：宿主测试文件 21 项、20 过 2 跳过 0 失败；`prepare_dist.sh` 重建 OK；离线 851/851 ALL GREEN；`npm test` 4074 项、4073 过、1 跳过、0 失败。原生复验（同日）：`install_app.sh build` 只构建、不安装，得到新候选（`lumind-ide` sha256 `3b49374b…`，已装包仍是 `3957bec0…`）。用同样的隔离方式启动新候选，发 `sleep 120`，在命令卡运行到 89 秒时点停止：命令被杀（`exit -1`），正文停住，回到空闲。运行日记为：

```
state=cancelled, outcome=cancelled, reason=CANCELLED
begin → intent(command) → cancel{CANCEL_PENDING} → receipt
```

只有一条 `cancel`，没有 `finish`，也没有迟到正文。停止这条在原生窗口闭合。

同一轮还验了同一 HOME 的草稿与布局：输入“草稿DRAFT-2 不发送”不发送，终止进程后重开，草稿仍在输入框，布局仍是首次选择的智能体布局，会话与消息也在。

端口归属：没有把 8787 改成可覆盖，也没有为测试改产品源码。做法是用户关闭自己的应用后，确认 8787 空闲，再让隔离实例用默认端口启动；WebKit 存储用备份 + 符号链接隔离，HOME 由副本 `Info.plist` 的 `LSEnvironment` 指定。这些都属于测试手法，不是产品能力。

### 原生交互验收卡在哪里

这轮试过继续做审批停止、Plan→Agent、主题和隐藏/显示，没做成，原因都在工具边界上：

- 窗口失去焦点就消失（多次 `NO_WINDOW`，`open` 能唤回）。给 `app` 工具下指令要求窗口在前台，而窗口在前台时保护门以“用户正在用这个应用”拒绝后台点击/按键；两个条件互相排斥。
- 用真鼠标坐标点击时，如果 IDE 窗口和它重叠，保护门把坐标判成点在了 Mr. Day One 自己的窗口上，直接拒绝；这次就发生在布局选择页的“开始使用”按钮上。
- 隔离 HOME 里没有 MCP 配置，也没有打开审批；审批中/Worker/MCP 的场景缺少前置条件，不能用改产品的方式补。

另外记一条观察：用全新 WebKit 存储启动会重新进入“选择界面布局”，说明布局选择存在 WebKit 的 localStorage 里，换存储就要重选一次；草稿和会话在应用数据目录，换 WebKit 后仍在。

### 存档告警：反复出现，但重试那次是成功的

同一窗口在长回合结束时反复弹出这条。现场核对（17:00:03）：

- 存档镜像 `open.json.gz`、`closed.json.gz`、`roster.json.gz` 三个文件都在同一秒更新；
- 会话库 `conversations.sqlite3-wal` 同期在增长，磁盘充足；
- 隔离 WebKit 的 `localstorage.sqlite3` 只有 **0.01 MiB**（46 项，最大一项 2.6 KB），远低于 5 MiB 配额，排除 localStorage 配额；
- 应用自己的 `crash-events.jsonl` 只有内存 footprint，没有存档错误。

所以这是“第一次写失败、随后重试成功”的提示；失败的那一步在发布包里看不到异常文本（前端 toast 不带错误码，release 包没有 devtools）。本轮能确定的是：**出现一次长回合、重试后数据完整**；不能确定具体失败的系统调用。

抓取方法（下次复现时）：用 debug 构建（带 devtools）打开控制台看 `conversation_save` / 镜像写入的 rejection；或在宿主里临时把错误对象 `console.error` 一次，复现后从 Web Inspector 读；两条都需要重编包。

## 5. 结论与下一步

- 原生窗口已经可以用「隔离 HOME + 备份/还原 WebKit + 副本经 LaunchServices 启动」这套方式跑起来，真实上游模型、同一 HOME 重开、工具卡都有实测结果；用户 WebKit 目录每次测后都逐文件校验还原。
- 仍缺：布局与草稿跨重启、停止/审批/MCP/Worker 的实际停止与句柄确认、`chat.archiveUnsaved` 的具体失败点、键盘与主题。停止那次只有截图不再增长，日记没有 cancel，不能算通过。
- 每次动工前确认用户应用没在跑、8787 没被占用；测完按本节步骤还原 WebKit 备份并删除副本。
