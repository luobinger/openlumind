# OpenLumind 完全本地化运行手册（本地大脑 + 自定义模型）

> 现在要打开的 `~/Applications/OpenLumind.app` 自带网关，不按下面去改官方客户端，也不把 `run_local.sh` 当成这个窗口在用的大脑。联网搜索仍由客户端自己出公网，不能收成只准连模型地址。本文是当时把请求指到本机网关的手册。

当时的目标：对话走本机网关，后端接自定义模型，去掉对官方云的依赖。

## 架构
```
mdo 客户端  ──(base_url=http://127.0.0.1:8787/v1, x-ide-* 头)──▶  local_brain_gateway
                                                               （本地提示词装配/工具注入/知识RAG/design/子代理）
                                                               ──(UPSTREAM_BASE)──▶ 自定义模型（默认本地 magpie）
```
- 本地大脑 = `local_brain_gateway`（`brain.py` 复刻服务端 `assemble_into`）：装配 system 提示（约 6k token，视语义）、注入 142 工具、RAG 893 知识块、design 蓝图/颜色契约、子代理人格、context-only、工具预算。
- 自定义模型 = 任意 OpenAI 兼容端点（默认 `http://127.0.0.1:3425/v1`，model `grok/grok-4.7@500k`，key `magpie`）。

## 启动本地大脑
```bash
cd product/local_brain_gateway
./run_local.sh           # 默认 127.0.0.1:8787，已设 GATEWAY_TRUST_ENV=0（本地直连，忽略宿主代理）
```
可用环境变量覆盖：
- `PROMPTS_DIR` / `KNOWLEDGE_DIR`（默认指向 `product/sources/Devin-Desktop-0908/server/{prompts,knowledge}`，v0.14.7 基线）
- `UPSTREAM_BASE` / `UPSTREAM_KEY` / `UPSTREAM_MODEL`（自定义模型）
- `PORT`（默认 8787）

## 客户端接入（mdo）
在 mdo 的「自定义模型」里新增一条：
- Base URL：`http://127.0.0.1:8787/v1`
- API Key：任意非空（本地网关不校验；上游密钥由网关 env 提供）
- Model：`grok/grok-4.7@500k`（或你上游的模型名）

> 也可直接改 `~/Library/Application Support/ai.devin.ide/settings.json` 的 `custom-models.items[]`（**先备份**）：`baseUrl` 指向本地网关、`apiKey` 任意、`model` 用上游名。改错可从 `.good`/备份回滚。

## 网关端点（mdo 需要的都在）
| 端点 | 作用 |
|---|---|
| `GET /health` | 健康+装配规模(prompts/tools/knowledge/version) |
| `GET /api/models` | 模型列表（返回上游模型，供客户端选） |
| `GET /api/ide-prompts` | 提示词/工具清单（`?full=1` 全量） |
| `GET /api/me` | 本地身份（premium_unlocked） |
| `POST /v1/chat/completions` | OpenAI 线路（含流式；BYO `x-ide-byo-base/key/model` 可透传） |
| `POST /v1/messages` | Anthropic 线路 |
| `POST /v1/responses` | Responses 线路 |

## 验证
- 非流式冒烟：`GATEWAY_TRUST_ENV=0 python smoke_local.py` → `SMOKE OK: ...`
- 流式：`curl -N -X POST http://127.0.0.1:8787/v1/chat/completions -H 'Content-Type: application/json' -d '{"model":"grok/grok-4.7@500k","stream":true,"messages":[{"role":"user","content":"数到3"}]}'`
- 已实测：非流式返回中文回答；流式 SSE 增量（reasoning_content/content）正常。

## 数据与备份
- 读旧对话库：`python lc1tool.py --key <lck.bin的64hex> --out ./export`（`lc1` 已 V3 可解可写）。
- 改 `settings.json` 前务必备份；网关密钥只走 env，不落库。

## 边界
- 真实浏览器/CDP 的 V3、mse 真实服务端联调需 GUI/服务在跑；离线部分已用 mock/loopback 覆盖（见 `模块缺口_状态与验证.md`）。

## 实机验证记录（2026-11-30）
- `product/scripts/point_app_to_local.py --apply` 写入 settings.json（备份 `settings.json.bak-localbrain-1795993767`），5 条自定义模型 baseUrl=`http://127.0.0.1:8787/v1`。
- 本地网关 `product/local_brain_gateway/run_local.sh` 在 127.0.0.1:8787 常驻；`/health` ok（142 工具/893 知识块）。
- 重启 mdo 后，在客户端的自定义模型 `grok/grok-4.7@500k` 发消息：网关日志连续两条 `POST /v1/chat/completions 200 OK`（端口 56017/56027）——**真实 mdo 客户端 → 本地大脑 → 自定义模型** 端到端命中。

## Docker 常驻模式（推荐）
- `docker-compose.yml` 构建并常驻 `openlumind-local-brain`，重启策略 `unless-stopped`。
- 宿主机只绑定 `127.0.0.1:8787 -> 容器 8787`；容器内监听 `0.0.0.0`，外部不可直接访问。
- 容器内 `127.0.0.1` 指向容器自身；默认上游为 `http://host.docker.internal:3425/v1`，key/model 可用 `UPSTREAM_KEY` / `UPSTREAM_MODEL` 覆盖。
- MSE 静态密钥与本地技能挂卷：`./runtime/local_brain:/data`，容器内 `OPENLUMIND_APPDATA=/data`、`OPENLUMIND_SKILLS_DIR=/data/skills`。
- 命令：
  - `./scripts/docker_gateway.sh start` 构建并启动，自动停掉占用 8787 的旧的宿主网关。
  - `./scripts/docker_gateway.sh stop|restart|logs|status`。
- 实测：容器 `/health` ok，26 prompts / 142 tools，聊天 `prompt_tokens=52516`，MSE 2/2，本地技能可读。

## 2026-11-30 终态补丁与验证
- 前端 bundle 补丁：`python product/recon/frontend_extract/patch_mse_exempt.py` 让 `/api/ide/assemble`、`/v1/models`、`/api/models` 绕过 MSE 客户端封装；升级前端后需要重跑。
- bootstrap：`product/recon/frontend_extract/ol_bootstrap.js` 在主脚本前写入本地 API/base/token/config-mirror，并改写官方域名；`ol_agentbar.js` 不再渲染可见 Agent 状态条，只保留后台循环与登录 UI 修正。
- 自定义模型管理：`python product/scripts/modelctl.py list|active|add --id X --name Y --protocol openai --key K|use custom:X|remove custom:X`。
- 网关关键端点：`GET /api/ide-prompts`、`POST /api/ide/assemble`、`GET /api/models`、`GET /v1/models`、`GET /api/custom-models`、`/v1/chat/completions` 流式。
- 一键自检：`bash product/recon/run_all.sh`（275 ALL GREEN）、`python product/recon/mse/test_mse_gateway_get.py`（sealed GET/assemble/false-gzip）。

