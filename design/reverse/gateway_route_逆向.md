# gateway_route 逆向（V1，新建于 0.14.13）

## 二进制证据（0.14.31）
- 模块：`src-tauri/src/gateway_route.rs`（panic 位置 `:238` / `:310`；符号 `michael_ide_lib::gateway_route`）。
- 本地端点：`http://127.0.0.1:47621/look`、`http://127.0.0.1:47621/run`（**注意端口 47621，区别于 handoff 的 47821/47822/47823**）。
- 一族 `x-ide-*` 请求头（客户端→网关/装配服务）：
  `x-ide-route, x-ide-mode, x-ide-aux, x-ide-tools, x-ide-loadable, x-ide-region, x-ide-timezone, x-ide-utc-offset-minutes, x-ide-avoid-endpoint, x-ide-stream-resume, x-ide-session-goal, x-ide-session-id, x-ide-step-index, x-ide-step-kind, x-ide-semantic-profile, x-ide-prompt-shape, x-ide-request-id, x-ide-run-id, x-ide-power-route, x-ide-native-computer, x-ide-attribution, x-ide-response-deadline-ms, x-ide-image-sse, x-ide-byo-base, x-ide-byo-key, x-ide-byo-proto, x-ide-byo-price, x-ide-byo-pool, x-ide-confidential, x-ide-early-open`。

## 重建推断
- **客户端侧网关路由**：把当前回合的上下文（mode/工具/语义 profile/会话目标/step/区域/BYO 线路/预算）编码进 `x-ide-*` 头，POST 到本地 `127.0.0.1:47621/run`（`/look` 可能是能力/探测）。服务端做**提示词装配 + 模型路由 + 上游转发**。
- 这与本项目 `local_brain_gateway`（复刻服务端 `assemble_into`：`/api/ide-prompts`、`/api/models`、`/api/me`、`/v1/{chat/completions,messages,responses}`）正好是**两端**：`gateway_route`=客户端发请求方，`local_brain_gateway`=我们要顶替的服务端。`x-ide-mode/x-ide-tools/x-ide-semantic-profile` 正是 `brain.py` 消费的旗标。

## 验证目标
- **V1（当前）**：模块身份、本地端点(47621 /look/run)、`x-ide-*` 头面已从二进制还原。
- **V2**：抓一次 `gateway_route`→`127.0.0.1:47621/run` 的真实请求（起本地服务监听 47621 或 hook），核对 headers/body 与 `local_brain_gateway` 的入参契约一致。
- **V3**：把客户端指向 `local_brain_gateway`，端到端跑通一轮自定义模型回答。
- 备注：47621 的**服务端进程**归属待定（本地 sidecar / 装配服务 / 内嵌 server），下一步 lsof 或监听抓包确认。

## 与已知端口对照
- **47621** = gateway_route（/look、/run，待确认服务端）。
- **47821/47822/47823** = handoff（H-0010，origin 白名单 code.mrday.one）。
- **55528** = 待定（早前观测的 bridge/WS 候选）。
