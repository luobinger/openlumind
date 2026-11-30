# Session log — 2026-11-30（OpenLumind 本地化终态）

## 会话目标
把 OpenLumind 从“可运行复刻”推进到“完全本地、无需登录、自定义模型可用、提示词与工具完整、两类 toast 根因闭环”的状态，并沉淀给新对话窗口。

## 时间线（按证据节点）
1. **登录本地化**：主脚本前注入 `ol_bootstrap.js`；`/api/skills` 改读本地 `SKILL.md`；`/api/ide-prompts` 全量；无 `x-ide-tools` 时注入 142 工具。提交 `b0f8acd`。
2. **内置超级管理员**：新建 `local_admin.py`，token `openlumind-superadmin-local`；`/api/auth/*` 与 `/api/me` 统一 ADMIN；bootstrap/seed 同步。提交 `20ef314`。
3. **界面登录态补强**：`config-mirror.apiKey/gatewayApiKey` 写入；用户对象补 `first_name/language/plan_expires_at`；下拉显示本地 superadmin。提交 `9416543`。
4. **logo**：`logo/01_icon/openlumind-icon-light-*` 写入前端、Tauri、扩展图标；重编签名安装。提交 `f3625af`。
5. **Docker**：`docker-compose.yml` + Dockerfile + `docker_gateway.sh`，宿主 `127.0.0.1:8787`，上游 `host.docker.internal:3425/v1`，MSE/技能挂卷。提交 `bcb691a`。
6. **自定义模型设计**：`design/architecture/OpenLumind自定义模型模块设计.md` 基于 mdo 逆向确定“所有模型经本地网关装配”。提交 `ba0eb1c`。
7. **MSE GET / assemble 第一层**：`x-mse-q` 解封；`/api/ide/assemble` 返回 messages + `x_ide_k`；`models.py` + API + `modelctl.py`。提交 `d49891e`。
8. **toast 第二层**：`/v1/models`、`/models`；前端 bundle MSE exempt；gzip assemble；SSE 逐帧；重编安装。提交 `2e9b208`。
9. **gzip 500**：按 magic 解码，忽略伪 `Content-Encoding:gzip`；提交 `bfafb8f`、`59a13d2`。
10. **本轮沉淀**：本日志、交接文档、casebook hypotheses/symbols/notes、交付说明和运行手册更新。

## 关键命令与结果
- `bash product/recon/run_all.sh` → `67 files / 256 Python assertions / 19 Node / combined 275 / ALL GREEN`
- `python product/recon/mse/test_mse_gateway.py` → `2/2`
- `python product/recon/mse/test_mse_gateway_get.py` → sealed GET `/api/me`、sealed GET `/api/ide-prompts`、sealed POST `/api/ide/assemble`、false-gzip guard 全 PASS
- `lsof -nP -iTCP:8787 -sTCP:LISTEN` → PID 70053 单监听
- `curl -s http://127.0.0.1:8787/health` → 893 chunks / 142 tools / version ok
- `shasum -a 256 ~/Applications/OpenLumind.app/Contents/MacOS/michael-ide` → `b3805586…232714`

##  stderr / 异常处置
- 旧 job `bash-28b4533a...` 输出中 `/api/ide/assemble` 500：`gzip.BadGzipFile (b'{}')` → 已由 magic 判断修复。
- 多个旧网关 job 退出日志显示 SIGTERM/SIGKILL，均为重启/清理，不是新故障。
- `product/recon/clipboard/test_clipboard_files.py` 在全量测试中出现一次环境态失败，单独复验 2/2 后全量恢复 ALL GREEN。

## 新对话入口
`design/status/handoff_2026-11-30_OpenLumind.md` 是首选入口；`design/casebook/hypotheses.md` H-0011..H-0014 记录本轮已关闭假设；`design/casebook/notes/2026-11-30-openlumind-localization.md` 记录证据与解释。

---

# 续：85% 目标轮 + 浏览器 V3 + 源码版实验（2026-11-30 晚，同日第二会话）

## 会话目标
两条主线：① 把 0.14.31 全模块等价度推到 85%（goal round 1–19，已完成收口）；② 启用 product/app/src 源码版编译链（完成机械层后因基线过老回滚）。

## 时间线（按证据节点）
1. **自定义模型弹窗修复**：`fetch(/api/me)` 走 gatewayFetch(MSE) 而非 window.fetch，豁免列表缺失 → `MseError downgrade`；`/api/me` 进 MSE 豁免 + bootstrap 明文兜底（fetch+Tauri 双通道）。第一轮只做明文兜底反而触发 downgrade 的教训已入 H-0016。
2. **注册表接通转发链**：`_resolve_route` 四元组（BYO 头 > 按显示名匹配 > active > env）；`upstreamModel` 显示名/上游名分离；`/api/custom-models` redact 防中转密钥泄漏。
3. **Docker 修复并接管**：Dockerfile 补拷 product/recon/protocol 六模块、.dockerignore 放行、脚本只杀 python 监听者（原逻辑误杀 Docker Desktop 端口代理 = 此前 daemon 两度中途死亡的真因）。容器成为唯一常驻网关。
4. **UI 同步 + 自环守卫**：bootstrap 3s diff 同步 UI 列表 → `/api/custom-models`（跳过指向网关自身的条目，seenUi 限定删除范围）；网关自环守卫。
5. **seed 清理**：三层同步删（localStorage/Tauri 磁盘镜像/网关注册表）——H-0020 Av.restore 时间戳合并陷阱实测复现。
6. **85% 九批次**：desktop2/media2/sync2/guard2/remote2/git2/mirror2/deeplink2/assist2/misc2/final2/store2 共 40+ 模块升 V2，全部「二进制证据→实现→守卫测试→变异验证」流程。
7. **真实三线 e2e**：magpie 上游同说三线（/v1/chat/completions、/v1/messages、/v1/responses）；anthropic 非流+流、xai 非流全通；`MDO_REAL_E2E=1` 门控测试。
8. **浏览器簇 V3（两轮真实 Chrome 联调）**：Chrome 158 移除 `--load-extension`；改走 CDP `Extensions.loadUnpacked`（CDP 实证 ID=fbeopeef… 与推导算法逐字吻合）；**重大发现：自定义 --user-data-dir 时 NM 清单随 profile 走**（经典目录被忽略报 host not found 而静态检查全绿）；全 OPS 真实往返两轮（attach/evaluate/create/navigate/事件流/upload/mirror/human/screenshot）。OPS 事件与响应交错的 rpc 修复（跳过 t:"ev"）。
9. **handoff V3**：对运行中 app 三探针（session 在位/PNA 预检/外部 origin 403）。
10. **store2 磁盘数据模型**：editor-session/turn-signals/memory-episodes/request-ledger 四 store schema 运行态实测确认。
11. **源码版实验与回滚**：双构建（base=./ for tauri）+ bootstrap 注入 + 官方 bundle 并存回滚——机械层全通、网关全 200，但 product/app/src 是 0.14.7 基线，用户实测为功能倒退，回滚到官方 bundle。结论：官方 bundle+patch 继续为产品形态；源码链保留待基线升级。

## 提交链
`bea4ed6`(弹窗) → `614d1c3`(注册表) → `fc5ac51`(UI同步+Docker) → `e712dd1`(seed清理) → `7623a06`(desktop2) → `d5941c7`(media2) → `133983b`(sync2) → `01fe99c`(真实三线e2e) → `37334fa`(deeplink2) → `ce50243`(mirror2) → `24c77a9`+`6b11c5d`(guard2+锁定语义修正) → `5fa938e`(remote2修复) → `d1c6745`(git2) → `ad57df6`(misc2) → `ea0e6bf`(browser_v3预检) → `5393eb2`(assist2) → `207b85b`(store2) → `c463c13`+`9d0009b`(浏览器V3两轮) → `75bb1a1`(85%收口) → `f83cfa6`(源码链) → `0b6419d`(回滚) → `7cfc174`/`f1359..`(handoff/docs)。

## 流程纪律（本轮三次事故固化）
- 「链断静默跳过」两次（guard2/remote2）：`&&` 链在测试失败时跳过还原步骤，未验证状态进提交——修复后每步独立核对退出码。
- 「假变异」一次（misc2）：缩进不匹配使替换落空、变异体等同原版 exit 0——此后变异前先断言 target 在文件中存在。
- 「测试没绿就提交」一次（guard2/login_codes）：锁定语义与文档矛盾且首跑未绿即提交——修正为 standalone 绿→全量绿→才落提交。

## 最终状态
- 全量测试 **353 ALL GREEN**（85 文件 / 334 断言 / 19 node）。
- 模块等价度 **85% 达成**（行为级覆盖 ≈94%，加权 ≈84–85%；程序化核算 124 对齐模块 109 直接实现覆盖）。
- 运行产品：官方 0.14.31 bundle + 全部注入修复；容器网关常驻；源码链保留待基线升级。
- 移动端暂缓（用户指示）；mid_system/upstream_shape/chat_dialect 语义封顶；agent_pay/wallet/mail 按口径替换。

---

# 续二：真实客户端流量契约 + UI 实证（2026-11-30 晚，第三会话）

## 会话目标
85% 收口之后补最后一块缺证：**真实客户端发来的请求形状**与 **app 侧 UI 状态**。此前只有二进制证据与重建测试。

## 时间线（按证据节点）
1. **运行态探测（零改动）**：容器 `openlumind-local-brain` Up、`magpie:3425` Up、app PID 53757（20:23 重启）；网关日志显示 app 每分钟在打 `/api/*` 与 `/v1/chat/completions`。
2. **首次全量**：`product/recon/run_all.sh` → 85 文件/332 断言/19 node=351，**clipboard 一条失败**；单跑 2/2 通过 → 判定为全局粘贴板争用（与并行 osascript 探测同时发生）。
3. **定位 app 侧证据源**：`~/Library/WebKit/ai.openlumind/WebsiteData/Default/*/*/LocalStorage/localstorage.sqlite3`（UTF-16LE blob）——含 `michael-ide.work-log.queue`（143 KB/341 条，客户端自己的诊断日志）、`michael-ide.net-samples`、`michael_token`、`michael-ide.config-mirror` 等 63 键。
4. **加 MSE 内侧记录器**：`_CaptureMiddleware`（env 开关、脱敏、精确重放）；首版 replay 不委托真实 receive → `product/recon/mse/*` 卡死、CPU 100%（H-0026），修复后 0.74%。
5. **抓包取证**：重启 app → 12 秒内 31 个请求全 200，拿到 worklog 89 KB/356 事件、netstats 19.7 KB、两组 heartbeat 的真实 body；四条遥测只带 `x-mse-sid` 不带 `x-mse-q`（H-0024）。
6. **服务端契约落地**：worklog/netstats 落盘 `sink/*.jsonl`（真实批次已落盘 90 KB/19.7 KB）、heartbeat 如实答、`model-windows`/`office-link/wanted` 空世界、`POST /api/i18n/pack` 回显。
7. **显式路由守卫**：真实调用过的 11 个 (method,path) 必须命中显式路由且排在兜底之前；变异（worklog 改名）exit 1 → 还原 exit 0（H-0025）。
8. **UI 实证**：`product/scripts/win_capture.swift`（dlsym 调 CGWindowListCreateImage，逐窗口、不抢焦点）抓到窗口 → `product/recon/appui/2026-11-30_app_ui_window.png`：本地超管 `.local`、`grok/grok-4.7@500k` + High Thinking、`Agent` 模式、真实对话带 token 脚注。
9. **撤回误判**：复核 assemble 的 200/400 → 400 全部来自本地负向用例（`python-httpx`、body `{}`）；真实客户端 assemble 83–123 KB gzip、全 200（H-0027）。
10. **clipboard 抖动修复**：AppleScript 争用重试（3 次、250 ms）+ `last_error()` 诊断；新增两条测试（瞬时失败重试成功、持续失败仍失败）。

## 提交链
`capture2` → `localapi2` → `clipboard` → `docs`（详见本轮 commit）。

## 最终状态
- 全量 **87 文件 / 345 断言 / 19 node / combined 364 ALL GREEN**。
- 网关：记录器默认关闭；开启时 CPU 0.74%，sealed GET/POST/SSE 全通过。
- 真实客户端：启动 31 请求全 200，遥测批次实测落盘；UI 截图实证登录态/模型/模式。
- 未证遗留：worklog 队列为何仍增长（`e.ok` 之外还有一层）、model-windows/office-link 响应字段名、窗口标题品牌串（`temp — Mr. Day One`）、localStorage 配额压力。
