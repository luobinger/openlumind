# 会话日志：填模型落地 + MSE 错误路径修复（2026-12-01 下午）

> 本轮从「填模型」这一步做到能在自己的窗口里发一条中文并拿到完整回答，收尾时修掉一条会
> 把「欠费」显示成「编码错误」的网关缺陷。数字都是本轮实测的退出码和响应体，不是推断。
> 前一段（口径统一、1.0 合同、文档整理）见 `handoff_2026-12-01_local-client-runtime.md`
> 的对应章节；那份文档记的是 11:19 的状态，之后的变化以本文为准。

## 1. 这一轮做到什么

| 事情 | 状态 | 证据 |
|---|---|---|
| 模型列表能由网关代问上游 | 完成 | `catalog_models_payload()`；源码网关上真钥 `GET /v1/models` → 200、23 个模型 |
| 界面里那一组模型的密钥怎么回找 | 完成 | 按 `upstreamBase` 精确匹配注册表取真钥；界面回显仍是 `••••••••（已保存）` |
| 自己的窗口里发中文、流式出正文 | 完成 | 新会话发「用一句话说明什么是齿轮」→ 2.1 s 出完整中文，输入 79.7k |
| 对话报 `invalid UTF-8 SSE data` | 修复 | 根因是 MSE 把 402 封装成 200，见 §2；改后同类错误回明文 402 |
| 模型缺密钥时报 500 | 修复 | 原 `httpx.LocalProtocolError: Illegal header value b'Bearer '` → 现 400 明文 |
| 重新打包安装 | 完成 | `install_app.sh build` + `install`，`binary sha256: 0b95fb2c48cf8f713413f6d6f2101fb2985d8389c8918c75c716f7fc7d36aa2f` |

## 2. `invalid UTF-8 SSE data` 的真实原因

用户截图里的报错：

```text
AI stream contains invalid UTF-8 SSE data: invalid utf-8 sequence of 1 bytes from index 4
```

它不是编码问题，是**把错误响应当成功响应解**：

1. `product/local_brain_gateway/mse_server.py` 的 `seal_response()` 固定
   `return 200, "application/mse-sealed", env, ...`，真实状态藏在密文的 `s` 字段里。
2. 客户端 `product/app/src-tauri/src/ai.rs` 在成功路径上解 `s`；但错误路径走
   `read_ai_error_body()`，那里只做 `String::from_utf8_lossy`，**不解密**。
3. 于是 402 的密文被当成 200 的 SSE 流逐行 `from_utf8`，第 5 个字节就炸 —— index 4。

实测那条线路的真实响应（源码网关 8898，MSE 通道）：

```text
status 402 ct application/json  mse-stream None
{"error":{"code":null,"message":"Grok: Grok Build usage balance exhausted (HTTP 402)","param":null,"type":"api_error"}}
```

也就是说 `workbuddy/deepseek-v4.1-flash` 这个条目背后是 Grok 通道，余额耗尽。
用户看到的是编码错误，完全看不出是欠费。

## 3. 改了什么

`product/local_brain_gateway/gateway.py`：

- `_MSEMiddleware` 非 SSE 分支新增 `status >= 400` 早退：原状态码 + 明文 body +
  原始 content-type + `cache-control: no-store`，不再经过 `seal_response()`。
  注释里写清了事故形状，避免以后有人为了「统一加密」改回去。
- `chat()` 在拼 `Authorization` 之前拦空密钥：`400 模型「x」没有可用的密钥：先在「模型」里给它填一个 API Key`。
- 删掉本轮用于取证的临时调试（`_probe_trace` 中间件、`_relay_model_list` 里的
  `/tmp/ol-probe.log` 探活日志）。

`design/development/03_本地网关与模型控制面.md`：新增 §6.1「MSE 封装下的错误响应契约」，
把上面这条写进设计文档，而不是只留在代码注释里。

## 4. 怎么验的

写了一个走真 MSE 握手的客户端（复用 `product/recon/mse/mse_establish.py` 与
`mse_envelope`，没用假数据）：

| 场景 | 修复前 | 修复后 |
|---|---|---|
| 上游 402（Grok 余额耗尽） | 200 + 密文 → 客户端报 UTF-8 | 402 + 明文 `{"error":{... "message":"Grok: Grok Build usage balance exhausted (HTTP 402)"}}` |
| 上游 401（错误密钥） | 同上 | 401 + 明文 `{"code":"AUTH-ERR-5","msg":"AUTH-ERR-5"}` |
| 网关自身 400（模型缺密钥） | 500 `Internal Server Error` | 400 + 明文 `{"detail":"模型「gpt-4o-mini」没有可用的密钥…"}` |
| 2xx SSE | 逐帧封装 | 未改动；`x-mse-stream: 1` 与帧解密路径保持原样 |

装好的应用（8787）上也跑过同一条 MSE 请求，错误同样是真状态码 + 明文。

## 5. 还没解决的

- **那条线路本身没钱了**。修复只是让它老实说「余额耗尽」；要用起来得换 opencsg 那组
  或在界面里填一条有额度的线路。这是上游状态，不是客户端缺陷。
- 客户端在成功路径之外仍然不会读 `application/mse-sealed` 的 4xx 密文。网关现在不再
  制造这种响应，但壳侧（`ai.rs`）没有对应的显式分支 —— 如果以后有别的服务端这样回，
  同一条报错会复现。要么让壳认得封装，要么把这条契约写死在网关侧（当前选择）。
- 同一次测试里发现：请求未知模型时 `_resolve_route` 会回落成当前激活模型，
  错误文案里出现的是「gpt-4o-mini」而不是用户请求的名字。语义上不够诚实，本轮没改。
