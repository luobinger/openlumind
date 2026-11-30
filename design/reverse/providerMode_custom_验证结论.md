# providerMode=custom + customBaseUrl：走网关 还是 真直连？——验证结论

> 方法：读**决定这一映射的前端源码** `ide/src/main.js`（`_byoViaGateway` + 自定义模型分支）。这比抓包更硬（能看到全部分支与判据）；真机抓包需临时改实时 providerMode 并触发对话，未做。

## 判定取决于"端点地址类型"，不是简单的 custom/网关二分

### 分支一：公网 https 自定义端点 → 走网关代发（安全，同路径）
`main.js:30089-30109`（`_custom && _byoViaGateway(_custom)`）：
```js
config.baseUrl = MICHAEL_API;            // 请求发给【网关】
config.apiKey  = login token;
config.model   = _custom.name;
config.byoBase = _custom.baseUrl;        // 你的端点放进 byo 头
config.byoKey  = _custom.apiKey;
config.byoProto= _custom.protocol;
config.customModelId = _custom.id;
config.protocol = "openai";
```
注释原话："请求发给网关…网关照常装配完整系统提示词和工具描述…最后转发到 `x-ide-byo-base`…**拿回完整的智能体能力，而提示词和工具描述一次都没进过客户端**"。
→ **带 `x-ide-byo-*` + `x-ide-mode`；全量注入；不退化。**

### 分支二：本机/私网/http 端点 → 只能真直连（退化）
`_byoViaGateway` 对 `localhost / 127.0.0.1 / ::1 / .local / 私网IP / 非 https` 一律 `return false`。
`main.js:30110-30124`（`else if (_custom)`）：
```js
config.baseUrl = _custom.baseUrl;   // 【直连】你的端点
config.apiKey  = _custom.apiKey;
config.model   = _custom.name;
config.customModelId = _custom.id;  // 同时是"不发网关注入头"的判据
config.protocol= cmProtocol(...);
```
注释原话："本机端点…只能直连…**这条路上仍然拿不到完整提示词和工具描述**"；`customModelId` "同时也是**不发网关注入头**的判据——第三方端点确实不该指望网关注入"。
→ **不发注入头、系统提示词缺失、工具描述为空 → 真退化。**（本地 Ollama/LM Studio/vLLM 走这条）

### 分支三：老 `providerMode:"byok"`+第三方 baseUrl 直连配置
`main.js:14265` 注释：**运行时被 `_aiConfigForRuntime` 强制走网关**（历史直连被纠正，按地址判会被"一条既有测试当场否掉"）。

## 结论
| providerMode=custom 的 customBaseUrl | 走哪条 | 注入 | 是否退化 |
|---|---|---|---|
| 公网 **https** | 网关代发（byo 头） | 完整 | **否**（同官方） |
| 本机 `127.0.0.1`/localhost/私网/`http` | **真直连** | 无 | **是** |
| 老 `byok` 直连配置 | 被强制改走网关 | 完整 | 否 |

→ **"自定义模型会不会退化"= 你的端点是不是公网 https。公网安全；本机模型必退化。**

## 对本地注入网关的影响（已据此修正骨架）
本地网关若在 `127.0.0.1`，客户端会走"分支二：直连且不发注入头"。因此 `product/local_brain_gateway/gateway.py` 已改为：
- **无 `x-ide-mode` 时默认按 `agent` 注入**（不再依赖客户端头）；
- **`refill_tool_descriptions()`**：对 `body.tools` 里被剥离的空描述工具，按名字用 `tools.json` 回填完整 schema。
这样即便是"本机直连"路径，网关也能把"大脑"补回来。
（更省事的替代：在网络层把 `code.mrday.one` 劫持到本地网关——fake-ip/DNS+TLS，即你现有 magpie 模式——保持客户端"网关模式"，所有注入头都在。）

## 真机抓包（如仍需要）
可选、非必须。做法：临时把某模型 `customBaseUrl` 设为公网 https 探针 → 抓 egress，应看到连 `code.mrday.one` 且带 `x-ide-byo-base=<你的端点>`；若设为 `http://127.0.0.1:PORT` → 应看到直连该端口且**无** `x-ide-byo-*`。两种都验证上面结论。
