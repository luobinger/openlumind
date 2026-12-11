# P0 · OpenAI 兼容模型 Responses-first 修复与覆盖安装

日期：2026-12-11。用户真窗口实测已装 `2b4e59e4…` 发现所有 OpenAI 兼容自定义模型（聊天 + 测试调用）全部不可用，聊天报 `400 Bad Request: 请求协议与模型配置不一致，请检查模型协议设置`，测试调用 3/3 失败。本轮在隔离 worktree 修复并在主仓库 `dev` 快进合入、覆盖安装与真机冒烟；交付决定（2026-12-11，用户）：推送 `dev` 并生成对齐本提交的 `main` 发布快照。

已装应用由 `2b4e59e4740e46d8386bcc279ca8a2cd6ae68969fa3279086dbbbb2d2a829f0f` 更新为 `3957bec0280d69e6ba94ffb4292fffe1363e3f901abf7a9f4c91a1bfc20f18b3`（`3957bec0…`）；源码与已装包对齐。

## 根因

0.14.32 前端把 `protocol=openai` 的请求策略改为 Responses-first：聊天与设置页「测试调用」都先发网关 `POST /v1/responses`，只有上游明确没有该端点（404/405/501）时才退回 `POST /v1/chat/completions`。

`product/local_brain_gateway/gateway.py` 的 `/v1/responses` 仍沿用旧校验：

```python
expected = P.XAI if request.url.path.endswith("/responses") else P.ANTHROPIC
if wire != expected:
    raise HTTPException(400, "请求协议与模型配置不一致，请检查模型协议设置")
```

`protocol=openai` 解析出的 `wire == P.OPENAI`，与 `P.XAI` 不等，第一跳直接 400；而 400 不在客户端回退状态集合里，聊天和测试调用都不会再尝试 `/v1/chat/completions`。实际受影响的是注册表中 3 条 `workbuddy/*` 模型（上游 `http://127.0.0.1:3425/v1`，2026-12-11 21:48 配置，早于本次安装）。

## 修复

改动文件：

- [gateway.py](../../product/local_brain_gateway/gateway.py)
  - `/v1/responses` 放行 `wire in (P.XAI, P.OPENAI)`；仅 `anthopic` 仍按协议错位 400，且在上游请求前拦截。
  - 两种 wire 的请求体都已是 Responses 形状：OPENAI 兼容上游同样走 `/responses`；上游 404/405/501 由 `_relay_native` 原样透传，客户端据此回退 `/v1/chat/completions`。
  - `/v1/chat/completions` 的 responses-first 回退条件在 404/405/501 之外补齐 400/422：正文必须同时出现 `responses` 与 `unsupported` / `not supported` / `unknown endpoint` / `not implemented` 之一，与 Rust `ai.rs post_negotiated` 对齐；无关 400 不回退，避免把参数错误误判成端点缺失。非流式与流式两条分支同步修改。
- [test_openai_responses.py](../../product/local_brain_gateway/test_openai_responses.py)（新增，纳入离线门禁）
- [run_offline.sh](../../product/recon/run_offline.sh)：把新测试文件加入离线清单。
- [test_model_discovery.mjs](../../product/release/frontend/test_model_discovery.mjs)：新增 Responses-first 测试调用路径用例，钉住 `/responses` 原样探测与 `/chat/completions` 回退逐次映射。

关键判据：`/v1/responses` 的上游错误状态必须原样到达客户端；只有明确的端点缺失才允许触发回退，且回退只发生在网关内部 chat 路由，不与客户端回退冲突。

## 测试与变异验证

新增 `test_openai_responses.py` 23 条断言，覆盖：

- `protocol=openai` 打 `/v1/responses` 放行并转发 Responses 形状；
- 上游 404 原样透传，客户端可回退；
- 测试调用占位符（BYO `x-ide-byo-proto: openai` + `****` 密钥）打 `/v1/responses` 放行；
- `protocol=anthropic` 打 `/v1/responses` 仍 400 且不发上游；
- `/v1/chat/completions` 在上游 400「responses 不支持」时回退 chat，非流式与流式各一条；
- 无关 400（如 temperature 不支持）不回退；
- openai 流式 `/v1/responses` 正常中继；
- `xai_responses` 原路径不回归。

变异验证（手动放回缺陷，确认转红后还原）：

| 变异 | 结果 |
| --- | --- |
| `/v1/responses` 校验改回 `wire != P.XAI` | 6 条断言 FAIL（openai 三组用例返回 400） |
| chat 回退条件改回仅 `404/405/501` | 5 条断言 FAIL（非流式与流式 400 用例） |
| 两次均还原 | 23/23 passed |

模型发现 Node 用例 7/7 通过（含新增 Responses-first 探测路径）。

## 门禁

- `bash product/scripts/prepare_dist.sh --check`：exit 0（apply 与 check 均通过）。
- `npm test`（`product/app`）：4037 pass / 0 fail / 2 skip（共 4039）。
- `cargo test --locked --lib -- --test-threads=1`：814 pass / 0 fail / 20 ignored。
- `bash product/recon/run_offline.sh`：exit 0 ALL GREEN；116 文件，726 Python + 19 Node = 745/745（floor 115/722）。

## 合入、覆盖安装与真机冒烟

主仓库 `dev` 由 `a90db43` 快进至 `24970ca824931a9fab9b64c99073592b436157a6`（修复提交），随后执行 `install_app.sh build/install/verify`，三步均 exit 0：

- 已装 `lumind-ide` sha256 `3957bec0280d69e6ba94ffb4292fffe1363e3f901abf7a9f4c91a1bfc20f18b3`（`3957bec0…`），签名 `Lumind Local Signing`，bundle id `ai.openlumind`。
- 回滚点 `OpenLumind.app.bak-20261211-221247`，内容为上一包 `2b4e59e4…`。
- 随包资源：1567 文件 / 93 技能 / 88 工具 / 2046 知识块，resource version `1a3eba26e58859923a76787295d352006b859e5f35e814978973f44e34056ea8`；浏览器扩展 `fbeopeefklpncoppagkjephphmmjknfa` 已注册。
- 真机 `/health`：`status: ok`、`managed: true`、`runtime_protocol: 1`、`tools: 88`、`knowledge_chunks: 2046`、`version: 0dc6858f668a08c5`；`/api/custom-models` 无 token 返回 401。
- 带 token 冒烟（令牌从本机网关进程环境读取，未落盘、未输出；模型 `workbuddy/deepseek-v4.1-flash`）：
  - `POST /v1/responses` 非流式：HTTP 200，`object=response`、`status=completed`、`output` 存在，无协议错位文案；
  - `POST /v1/chat/completions` 非流式：HTTP 200，`choices` 存在，`content=OK`；
  - 测试调用占位符（BYO `x-ide-byo-proto: openai`、`x-ide-byo-key: ****`）打 `/v1/responses`：HTTP 200，`object=response`；
  - `POST /v1/responses` 流式：HTTP 200，SSE delta 正常（2810 字节）；
  - `protocol=anthropic` 打 `/v1/responses`：HTTP 400 `请求协议与模型配置不一致`（预期拒绝，守卫未放宽）。
- `custom-models.json` 未被安装改写：sha256 `f5ad1c8285132af80afff2bc514da40f5762cf046c5d6fa1f575014aafa45f65`，3 条，active 正常；mtime `2026-12-11 21:48:48` 早于本次安装（22:12）。

## 边界与未验证

- 交付决定（2026-12-11，用户）：合入 `main`，推送 `dev` 并生成对齐本提交的 `main` 发布快照；未触碰用户本地保留目录（`reverse-engineering/`、`.zcode-site.json`、`website/tutorial/*`）。
- 真机冒烟使用本机 `workbuddy` 上游（`127.0.0.1:3425`），未对其他公网中转站逐一实测；其 Responses 不支持形态由单测的 404 与 400/422 用例覆盖。
- 未做真实 WKWebView 手工聊天截图；协议链路以网关 HTTP 冒烟与前端包装层单测为准。
