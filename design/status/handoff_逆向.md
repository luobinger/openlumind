# handoff 逆向（V2，桌面→浏览器会话交接）

## 源码事实（v0.14.7 `handoff.rs`，0.14.31 仍在）
- 本机 **loopback HTTP**，端口候选 **[47821, 47822, 47823]**（低于临时端口段），取第一个可绑定的。
- 白名单 **唯一 origin `https://code.mrday.one`**（release；debug 才加 localhost:5273）。
- 安全三件套：①只绑 127.0.0.1；②每个真实请求必须带非安全列表头 **`X-MrDay-Handoff`**（逼浏览器发预检）；③Rust 侧逐请求校验 `Origin`（不只回显 CORS）。
- 路由：`GET /session` → `{app:"mr-day-one",version,signedIn,email}`（**永不含 token**）；`POST /handoff` → `{token,app}` 或 `409 {no desktop session}`；`OPTIONS` → CORS 预检（含 `Access-Control-Allow-Private-Network: true`）；其它 404；origin 不符 **403 且无任何 CORS 头**。
- 响应头：`Connection: close`、`Cache-Control: no-store`、`Vary: Origin`、`Content-Type: application/json`。

## 重建物与验证
- 端口：`product/recon/handoff/handoff.py`（socketserver 复刻 handle/respond）。
- 验证：`product/recon/handoff/test_handoff.py` 用真实 socket 回放 handoff.rs 的行为测试（签名态/半会话/白名单/无 Origin/缺头 400/预检/404/登出撤销/端口范围）——**1/1 suite 通过（含全部断言）**。→ handoff **V2**。

## 重要修正
- 会话开始时观测到的 **`:47821` 返 `403 {"error":"origin not allowed"}` + `Vary: Origin`** = **handoff**，不是 `gateway_route`。旧账本把 47821 归给 gateway_route 是误判，已更正。`gateway_route`（本地网关路由）需另行定位其端口/入口。
