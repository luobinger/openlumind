# 04 — 云端公开端点与 API 路径差异（0.14.31 → 0.14.32）

> 探测时间：2026-12-11 14:32（UTC 06:32）。全部探测均**不携带任何账号凭据/Cookie**，仅访问公开只读接口，原始响应头与响应体落盘于 [evidence/cloud-probe/](evidence/cloud-probe/)。

---

## 一、免鉴权公开端点对比 `[实测]`

| 端点 | 状态码 | 0.14.31 基线 | 0.14.32 实测变化 |
|---|---|---|---|
| `GET /api/ide/update` | `200` | `Mr. Day One v0.14.31`（10 平台） | 更新为 **`Mr. Day One v0.14.32`**（10 平台全部升至 `v0.14.32`，`darwin-aarch64` 下载地址 `.../v0.14.32/863723382`） |
| `GET /api/public/pricing` | **`401`** | `200`（免鉴权返回官方参考定价表） | **已收口为需要鉴权**（返回 `{"error":"Authentication required"}`），与 2026-12-10 网关日志完全一致 |
| `GET /api/models` | `200` | 16 模型，8 通道，中文含「福利」分组名 | 增至 **18 模型**（+? 含 `image_rows=1` 共 **19 模型**），**10 个上游 `conn_id`**；新增字段 `"admin_only"`；分组名全改为中性英文 |
| `GET /api/models?image_rows=1` | `200` | 17 模型（加 `gpt-image-2.6-sunburst`） | **19 模型**，生图模型分组名由 `GPT生图` 改为 `GPT Image` |
| `GET /api/prices` | `200` | 5 条（3 套餐 + 加油包） | 扩至 **8 条**：4 档套餐（`Day pass`/`Basic`/`Power`/`Ultra`）+ 4 档固定积分包（4k/10k/25k/50k，¥56/140/350/700 或 $8/20/50/100）；新增字段 `member_free_cents`、`weekly_cents`、`double_day_cap_cents`、`opens_api` |
| `GET /api/status` | `200` | 暴露每个模型节点及 60 位 `recent` 0/1 可用率串 | **全面重设计（数据大幅收敛）**：仅返回 5 个服务块（`ide_gateway`、`ai_inference`、`auth_accounts`、`billing_checkout`、`downloads_updates`）的状态、`latency_ms` 与 `refresh_secs: 30`，不再泄漏上游模型探活串 |
| `GET /api/public/data-tiers` | `200` | 标准/企业/机密 3 档描述 | **JSON 内容与 0.14.31 完全一致** |
| `GET /api/public/security-summary` | `200` | 7 天安全拦截统计聚合 | 结构相同（新增 `seen_kinds` 实时聚合计数） |
| `GET /api/crypto/pubkey` | `200` | MSE1-P384-HKDF-SHA384-AES256GCM | 协议、静态公钥、`kid`、`sealable` 11 字段与 `access-control-expose-headers`（`x-mse-v,x-mse-sid,x-mse-seq,x-mse-stream,x-mse-downgrade,x-mide-retry-elsewhere,x-request-id`）**与 0.14.31 一致**（仅 `eph` 临时公钥按窗口轮换） |
| `GET /sdk/latest.json` | `200` | `0.1.3` | 升至 **`@mrdayone/sdk` `0.2.0`**（发布时间 `2026-12-10T21:32:03Z`，Node ≥20） |

### 1.1 `/api/models` 模型与上游通道明细变化 `[实测]`
- **新增 7 个模型**：`claude-fable-5-2`、`glm-5.3-flash`、`gpt-6.1-sol`、`gpt-6.2-sol`、`hy4-flash`、`qwen4-35b-a3b`、`step-5`。
- **下线 5 个模型**：`deepseek-v4.1-flash`、`glm-5.4`、`kimi-k3.1-pro`、`kimi-k3.1-pro-highspeed`、`minimax-m4`（注：0.14.31 文档末尾曾记录 `kimi-k3.1-pro*` 持续 down 超百小时，本轮已彻底撤出列表）。
- **上游通道 `conn_id` 演变（9 → 10 个）**：保留 OpenAI (`3b47548c-...` / 生图 `7cbabe0b-...`)、Anthropic (`951890d0-...`)、Google (`8b49667d-...`)、xAI (`1504167e-...`)、DeepSeek (`52847d72-...`)；Zhipu 通道 UUID 更换为 `56c9a2dc-...`；新增 **HunYuan** (`2d22b675-...`)、**Qwen** (`37279128-...`)、**StepFun** (`db68f6c6-...`)；移除 Moonshot 与 Minimax。

---

## 二、客户端代码 `/api/` 路径差集与去噪筛查 `[实测]`

对 `evidence/main.deobf.js` 与 `desktop-mode-C-mlQODs.js` 全部 `/api/` 字符串提取并与 0.14.31 `main.deobf2.js` 对照（0.14.31 计 69 条，0.14.32 计 70 条；**已逐条核对调用上下文，剔除 obfuscator 控制流噪声**）：

### 2.1 真实新增端点（5 条，全部有明确 `fetch`/网关调用点）
| 路径 | 调用上下文与用途 |
|---|---|
| `POST /api/devices/push` | 客户端推送截图/状态通知到配对设备或 Telegram（带 `session_title` 与 Bearer token） |
| `GET/PUT /api/me/price-mode` | 价格模式读取与保存（`Stable first` / `Low cost first` / `Balanced`） |
| `/api/models?image_rows=1` | 模型目录拉取（去除了 0.14.31 末尾的 `&_=` 参数拼接形式） |
| `/api/open/relays/` | 第三方中转站快捷充值窗（`POST /api/open/relays/{appId}/topup-window`），替代旧版 `/api/open/payee/` |
| `/api/open/relays?_= ` | 获取开放中转站列表与 sub2api 分组倍率 |

### 2.2 移除或下线路径（4 条）
- `/api/mcp/registry/search?limit=`（0.14.31 仅出现在 obfuscator 不透明谓词噪声中，0.14.32 彻底消失）
- `/api/models?image_rows=1&_=`（整合为 `/api/models?image_rows=1`）
- `/api/open/payee`、`/api/open/payee/`（由 `/api/open/relays` 替代）

---

## 三、未登录不可见边界（需记录留白）

以下能力通过官方文档与客户端代码可确认存在，但接口完整请求/响应体**需要登录态或特定鉴权密钥**，本轮未做登录态抓取：
1. `/api/ide/assemble`：0.14.32 网关重写的统一 Agent 系统提示词（Claude/GPT/Gemini/GLM/Qwen 共用新版、DeepSeek 保留旧版）及云端下发的完整工具描述与裁剪矩阵。
2. `/v1/stream/resume`（SDK 0.2.0 与桌面端断线续传接口）及 `/api/me/price-mode` 完整可选列表 payload。
3. 桌面客户端发往上游/中转时的网关新透传头（已从 Mach-O 字符池证实存在 `x-ide-byo-base`/`key`/`proto`/`pool`/`price`、`x-ide-session-goal`、`x-ide-semantic-profile`、`x-ide-early-open`、`x-ide-image-sse`、`x-ide-response-deadline-ms`/`budget-ms`、`x-mide-snap`/`delta`/`endpoint`/`retry-elsewhere`、`x-mse-stream`）。
