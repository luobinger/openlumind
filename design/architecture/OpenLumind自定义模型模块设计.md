# OpenLumind 自定义模型功能模块（基于 mdo 逆向）

## 1. 目标
让任何 OpenAI / Anthropic / xAI / 本地端点在 OpenLumind 中都像官方模型一样工作：完整系统提示词、完整工具 schema、任务计划、子智能体、知识/设计注入都保留；账号/会员不参与能力判定；官方云端零访问。

## 2. 逆向结论（决定架构）
- `assemble_into(headers, body)` 只看 headers/body，不看用户/套餐。提示词强弱不由会员决定。
- 决定注入路径的是：`x-ide-mode`、`x-ide-tools`、`x-ide-semantic-profile`、是否经过网关、是否子智能体。
- mdo 的 BYOK 有两条：
  - 公网 https 自定义端点：经网关代发，带 `x-ide-byo-base/key/model`，完整注入；
  - 本机/私网 http 端点：客户端直连、不发注入头，原版会退化为简化提示词。
- OpenLumind 采用第三条：**所有端点都经过本地网关** `http://127.0.0.1:8787`，本地网关注入完整大脑后再转发；本机模型不会退化。

## 3. 模块边界
| 模块 | 位置 | 职责 |
|---|---|---|
| 模型目录 | `product/local_brain_gateway/models.py`（待建） | 管理自定义模型条目：id/group/name/baseUrl/apiKey/protocol/context/reportedContext；支持 OpenAI/Anthropic/xAI |
| 本地身份 | `product/local_brain_gateway/local_admin.py` | 内置超级管理员，所有能力默认授权 |
| 提示词/工具装配 | `brain.py` | `prompt_graph.json` + `tools.json`，按 mode/semantic 拼 system，回填 142 工具 schema |
| 模型代理 | `gateway.py` `/v1/chat/completions`、`/v1/messages`、`/v1/responses` | 统一入口；SSE 流式转发；上游协议转换 |
| 自定义模型种子 | `product/scripts/seed_openlumind.py`、`ol_bootstrap.js` | 底层写入 localStorage/settings，默认登录 + 默认模型 |
| 前端保真 | `ol_bootstrap.js` | 官方域名改写本地、默认 token/API base、提示词加载失败兜底 |
| 审计 | `/api/ide-prompts`、`/api/models`、`test_protocol_real.py` | 验证 26 prompts/142 tools、真实上游非流式+流式 |

## 4. 数据模型（对齐 mdo 0.14.31 `custom-models.items[]`）
```json
{
  "id": "custom:magpie-local",
  "group": "magpie",
  "name": "grok/grok-4.7@500k",
  "baseUrl": "http://127.0.0.1:8787",
  "apiKey": "magpie",
  "protocol": "openai",
  "reportedContext": 400000
}
```
- `baseUrl` 固定指向本地网关，不指向第三方；真实上游由网关 env/请求头决定。
- `apiKey` 是客户端到网关的本地凭证；真实上游 key 由 `UPSTREAM_KEY` 或 `x-ide-byo-key` 提供。
- `protocol` 决定 `/v1/chat/completions` → 上游 `/chat/completions`、`/messages`、`/responses` 的翻译。

## 5. 请求流
1. 客户端选中 `custom:magpie-local`，请求发到 `baseUrl=http://127.0.0.1:8787/v1/chat/completions`。
2. 前端带 `Authorization: Bearer openlumind-superadmin-local` 与 `x-ide-*`。
3. 网关确认本地管理员；`brain.prepare` 按 mode/semantic 拼 full system，回填 142 工具。
4. 网关按 protocol/上游配置翻译请求，转发到真实模型。
5. SSE 增量原样回传；MSE 开启时按 `aad_sse` 逐帧封装。

## 6. 必须满足的不变量
- `providerMode` 对用户不可见地固定为 gateway 语义：所有模型都经本地网关，不允许绕过注入。
- `/api/ide-prompts` 无论是否 full 都返回全部提示词/工具；`load failed` 由 bootstrap 双通道兜底。
- `/api/me` 永远是内置 superadmin；账号不参与提示词加工。
- 官方域名 `code/cn/direct.mrday.one` 在前端 bootstrap 层被改写为本地网关。
- 未知 `/api/*` 返回本地桩，禁止 404 导致登录/技能/用量探测失败。
- 上游协议失配时退回 OpenAI 兼容路径，并保留完整 system/tools。

## 7. 验证目标
- `GET /api/models` 返回当前模型；`GET /api/ide-prompts` 返回 26 prompts/142 tools。
- 无 `x-ide-tools` 的 `/v1/chat/completions` 仍为完整 prompt（实测 prompt_tokens≈52516）。
- 真实上游 `test_protocol_real.py` 非流式+流式全通。
- `test_local_auth.py` 守卫：bootstrap 在 main 前、token/apiKey 落地、官方域名改写、无空技能桩。
- 断网后本地网关仍可访问本地模型；官方域名无请求。

## 8. 当前实现状态
已实现：种子写入、默认管理员、提示词/工具全量、SSE 流式、MSE 服务端、协议三路径、真实上游测试、官方域名前端改写与 prompt-load 兜底。
已落地：`product/local_brain_gateway/models.py` 提供 mdo 兼容模型注册表；`/api/custom-models` 提供 list/upsert/active/delete；`product/scripts/modelctl.py` 提供 `list/add/use/active/remove`。所有条目 baseUrl 被强制归一到 `http://127.0.0.1:8787`，保持本地大脑注入。`/api/models` 与 `/v1/chat/completions` 已按 active model 映射显示名/上游模型。

### 8.1 注册表接入转发链（2026-11-30 第二轮）
此前注册表是空壳：CRUD 端点写 JSON，但转发链只读 env/`x-ide-byo-*` 头。本轮接通：
- `gateway._resolve_route(model, headers)`：BYO 头 > 注册表按显示名精确匹配（`models.find_by_name`）> active 条目 > env 回退。条目新增 `upstreamBase/upstreamKey`（仅存服务端，`models.redact()` 保证 `/api/custom-models` 永不回传中转密钥，仅回 `hasUpstream` 布尔）。
- 协议翻译：wire≠openai 时请求经 `protocol_wire.translate_request` 翻译（anthropic system 为 block 数组），响应流式走既有 Decoder，非流式新增 `product/recon/protocol/protocol_nonstream.py`（anthropic message / xai responses → OpenAI 形状，6 测试）。`xai` 别名在注册表写入时归一为 `xai_responses`。
- `modelctl add` 增 `--upstream-base/--upstream-key`。
- 端到端实测：mock anthropic 上游（校验 system>500 字符）→ 网关翻译 → 解回 OpenAI 形状（content+reasoning_content+usage）全通；openai/magpie 路径回归不变。全量 289 ALL GREEN。

## 9. 2026-11-30 终态补录
- OpenAI 兼容发现端点：`GET /v1/models`、`GET /models` 返回 `{object:"list", data:[active model]}`，设置面板探测不再走空端点。
- `/api/ide/assemble`：返回完整 system + 原消息，`x_ide_k` 原样保留；支持 gzip magic 解包，前端 MSE 层对该路径 exempt。
- MSE 协议层：GET 信封从 `x-mse-q` 解封；SSE 收到响应头即发送并逐帧回封，避免长等待触发重连提示。
- 验证：sealed GET `/api/me`、`/api/ide-prompts`、sealed POST `/api/ide/assemble`、false-gzip header 守卫全部 PASS；全量 275 项 ALL GREEN。

