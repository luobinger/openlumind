# OpenLumind 本轮交接（2026-11-30）

> 新对话先读本文，再读 `design/architecture/OpenLumind自定义模型模块设计.md`、`design/casebook/hypotheses.md`、`product/local_brain_gateway/gateway.py`、`product/recon/frontend_extract/ol_bootstrap.js`。

## 1. 一句话结论
OpenLumind 已在本机完成完全本地化运行链路：独立身份与 logo、内置超级管理员、官方域名改写、完整提示词/工具装配、本地技能、自定义模型注册表、MSE 真协议、SSE 逐帧转发、Docker 常驻配置均已落盘；当前宿主网关与 app 正在运行，全量测试 275 项全绿。

## 2. 本轮已坐实的事实
- **身份隔离**：bundle id `ai.openlumind`，安装路径 `~/Applications/OpenLumind.app`，扩展 ID `fbeopeefklpncoppagkjephphmmjknfa`，native host `ai.openlumind.browser`；mdo 的 `ai.devin.ide`、扩展 `nkikgple…` 与 `ai.mrdayone.browser` 未被改动。
- **本地登录**：`local_admin.py` 内置 `openlumind-superadmin-local` / `local-superadmin`。`/api/auth/*`、`/api/me`、`/api/me/profile` 统一走该对象。`ol_bootstrap.js` 在 0.14.31 主脚本前写入 `michael_api`、`michael_token`、`michael-ide.config-mirror.apiKey/gatewayApiKey` 与自定义模型，并把 `code/cn/direct.mrday.one` 的 fetch/WebSocket 改写到本地网关。
- **技能**：`/api/skills` 从 `~/Library/Application Support/ai.openlumind/custom-skills/**/SKILL.md` 读取；Docker 下从 `/data/skills` 读取。
- **logo**：`logo/01_icon/openlumind-icon-light-*` 已写入前端 logo、Tauri PNG/ICNS/ICO、扩展图标；app 重新签名并覆盖安装。
- **提示词装配**：`/api/ide-prompts` 全量返回 26 prompts / 142 tools；无 `x-ide-tools` 时 `brain.prepare` 默认注入完整工具目录；实测 `prompt_tokens=52516`。
- **自定义模型**：`models.py` 管理 mdo 兼容条目，`/api/custom-models` 做 list/upsert/active/delete，`/v1/models` 与 `/models` 供设置面板探测，`product/scripts/modelctl.py` 可 `list/add/use/active/remove`。所有条目 baseUrl 归一到 `http://127.0.0.1:8787`。
- **MSE**：GET 请求使用 `x-mse-q` 信封头，网关已支持；`/api/ide/assemble`、`/v1/models`、`/api/models` 在前端 MSE 层列为 exempt，避免本地装配被多余加解密；SSE 改为逐帧发送，不再缓存整轮。
- **Docker**：`docker-compose.yml` + `docker/local_brain/Dockerfile` + `product/scripts/docker_gateway.sh` 可把网关放入容器，宿主机只绑定 `127.0.0.1:8787`，上游用 `host.docker.internal:3425/v1`，MSE key 与技能挂 `runtime/local_brain`。当前 Docker daemon 在后续阶段不可用，实际运行的是宿主网关。

## 3. 本轮关键故障与根因
| 现象 | 根因 | 修复 |
| --- | --- | --- |
| 界面显示未登录 | `config-mirror` 的 `apiKey/gatewayApiKey` 为空，返回的 user 缺 name/language 等字段 | 内置 superadmin，bootstrap/seed 写全 apiKey，注入层强制账号下拉显示 |
| 顶部 `AGENT asleep` | 我们注入的可见状态条，多出 mdo 原生 UI | 删除可见 DOM，仅保留后台 agent tick/inbox |
| `本机模型…load failed` | `/api/me`、`/api/ide-prompts` 曾因 MSE `x-mse-q` 未解封返回 400；`/api/ide/assemble` 需返回 `x_ide_k` 映射；MSE 包装本地装配失败 | 支持 x-mse-q、实现 assemble 映射、前端 exempt 本地装配与模型发现 |
| 自定义模型连接失败提示 | 缺 OpenAI 兼容 `/v1/models`、`/models` | 新增模型发现端点，和 active model 联动 |
| `和模型的连接出了点问题，正在重连` | SSE 响应被整轮缓存，WKWebView 长时间等不到响应头 | MSE 中间件收到 `http.response.start` 立即发头，逐帧加密下发 |
| `/api/ide/assemble` 500 | MSE 内层带 `Content-Encoding: gzip`，body 实际为 `{}`；旧代码盲目 `gzip.decompress` | 按 gzip magic `1f 8b` 判断，忽略伪 gzip header |
| `load failed` 偶发残留 | 前端 fetch / Tauri http_request 双通道不一致 | bootstrap 对 `/api/ide-prompts` 双通道兜底；bundle 层对 assemble/model discovery 走明文 |

## 4. 当前运行状态
- App PID：`66669`，路径 `~/Applications/OpenLumind.app/Contents/MacOS/michael-ide`。
- Gateway PID：`70053`，监听 `127.0.0.1:8787`。
- 当前 app binary sha256：`b38055865e4f715c7bd140b3e3ebc00c240c189f09e6e3782831c22d61232714`。
- `/health`：893 knowledge chunks / 142 tools。
- 全量测试：`bash product/recon/run_all.sh` → 67 files, 256 Python assertions, 19 Node, combined 275, ALL GREEN。
- MSE：`product/recon/mse/test_mse_gateway.py` 2/2；`product/recon/mse/test_mse_gateway_get.py` 含 sealed GET / sealed assemble / false-gzip guard，全部 PASS。

## 5. 关键提交
- `b0f8acd` 本地 bootstrap + 本地技能 API。
- `20ef314` 内置超级管理员。
- `f3625af` logo 写入并重编安装。
- `9416543` 登录 UI 与账号资料补全。
- `bcb691a` Docker 常驻配置与守卫。
- `d49891e` 自定义模型注册表 + MSE q/assemble 映射。
- `2e9b208` MSE exempt + `/v1/models` + gzip assemble + SSE 逐帧。
- `bfafb8f` / `59a13d2` gzip magic 修复与测试顺序修复。

## 6. 新对话第一条验证链
1. `bash product/recon/run_all.sh`，期望 275 ALL GREEN。
2. `lsof -nP -iTCP:8787 -sTCP:LISTEN`，期望单一 PID 监听；`curl -s http://127.0.0.1:8787/health`。
3. 打开 app，发一条短消息；观察没有 `load failed`、没有 `正在重连` 提示。
4. 若仍见提示，立即抓网关日志中 `400/500` 与对应路径；若日志全 200，则问题在前端 bundle patch 是否进入当前 app（`unpack_final.py` 后 grep `e===\`/api/ide/assemble\``）。
5. 自定义模型设置里点拉取/测试，检查 `/v1/models`、`/models` 是否 200。

## 7. 仍在工作面内的事项
- Docker daemon 当前不可用；容器配置已验证构建和一次运行，恢复 daemon 后可直接切回。
- mdo 的金融、邮件、支付类模块仍是本地桩，按项目口径保留。
- 浏览器桥 CDP 已有协议与独立扩展，应用侧工具接线尚未逐项完成 V3。
- 官方版本升级会带来新前端 bundle；需要重跑 `unpack_final.py`、`patch_mse_exempt.py`、复制 bootstrap/agentbar、重新签名安装。

## 8. 五线交接摘要
- **已建立**：本地身份、完整提示词、工具、技能、自定义模型、MSE/SSE、logo、Docker 配置与全绿测试。
- **待观察**：GUI 连续对话中两类 toast 是否长期消失；Docker daemon 恢复后切容器常驻。
- **下一个判别实验**：新对话发一轮消息，抓网关日志确认零 400/500，再反解 app 确认 bundle patch 仍在。
- **先读文件**：本文、`design/architecture/OpenLumind自定义模型模块设计.md`、`design/casebook/hypotheses.md`、`product/local_brain_gateway/gateway.py`。
- **样本哈希**：mdo main `b5ebe7e3…247a1d4`；OpenLumind installed `b3805586…232714`。
