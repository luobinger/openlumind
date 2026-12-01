# OpenLumind 交付说明

> 要交付、要打开的是 `~/Applications/OpenLumind.app`。重打用 `product/scripts/install_app.sh`，不要用 `build_app.sh` 或 `build_source_frontend.sh`。下面是当时的组成说明，数字以 [`status/复刻进度总览.md`](../status/复刻进度总览.md) 后半为准。

当时的目标是脱离官方云、接自定义模型。不是把官方模块刷满，也不是把旧界面源码编成现在这个窗口。

## 组成
| 路径 | 作用 |
|---|---|
| `app/` | 客户端（Tauri+React，基座 **v0.14.7** 源码，含 53 Rust 模块含 local_crypto） |
| `product/local_brain_gateway/` | 本地"大脑"网关（复刻服务端 assemble_into：提示词/工具/知识/design/子代理/预算）+ 本地 `/api/*` 面（登录/会员/用量/技能…本地桩） |
| `product/openlumind_core/` | 能力覆盖注册表 + `CAPABILITY_MATRIX.md`（125 模块，全部 ≥V1） |
| `product/recon/` | 逆向重建物（V2/V3 + 纯逻辑批次）+ `run_all.sh`（67 测试文件/256 Python 断言/19 Node，合计 275 项全绿） |
| `product/scripts/` | `rebase_openlumind.py`、`seed_openlumind.py`、`docker_gateway.sh`、`modelctl.py` 等本地管理与运维脚本 |
| `design/` `design/casebook/` | 逆向报告/账本/假设/差分/数据字典 |

## 隔离（与 mdo 完全独立）
- Bundle id `ai.openlumind`（数据目录 `~/Library/Application Support/ai.openlumind`，自有 conversations/lck.bin/settings）；mdo 的 `ai.devin.ide` 零改动。
- 扩展 `fbeopeefklpncoppagkjephphmmjknfa` + native host `ai.openlumind.browser`；mdo 的 `nkikgple…` / `ai.mrdayone.browser` 零改动。
- 端口 handoff 48xxx；深链 `openlumind://`；更新端点本地；createUpdaterArtifacts=false；`Lumind Local Signing` 自签。
- 前端启动前 bootstrap 把官方 `code/cn/direct.mrday.one` fetch/WebSocket 改写到 `http://127.0.0.1:8787`。

## 云端剥离 + 自定义模型
- 客户端默认网关 `http://127.0.0.1:8787`；本地网关 `/api/*` 全本地应答（auth 自动登录、me 永久会员、usage=0、orders/invoices 空、heartbeat/event no-op）+ `/v1/{chat/completions,messages,responses}` 走本地 brain→自定义模型。
- 自定义模型：`product/scripts/seed_openlumind.py` 写入底层（settings + WKWebView localStorage：`michael_custom_models_v1` + `michael_token`），免登录即可用（默认 magpie `grok/grok-4.7@500k`）。
- 内置本地超级管理员：`openlumind-superadmin-local` / `local-superadmin`；`/api/auth/*`、`/api/me`、配置镜像与 UI 账号区统一为登录态。
- 模型注册表：`product/local_brain_gateway/models.py` + `/api/custom-models` + `product/scripts/modelctl.py`；`GET /v1/models` 与 `/models` 供设置面板探测。
- 本地技能：`/api/skills` 从 `custom-skills/**/SKILL.md` 读取，不依赖云端账号。
- Docker：`docker-compose.yml` 将网关映射到宿主机 `127.0.0.1:8787`，上游走 `host.docker.internal:3425/v1`，MSE key/技能挂卷 `runtime/local_brain`。

## 2026-11-30 终态：提示词与连接稳定性
- `/api/ide-prompts` 全量 26 prompts / 142 tools；`/api/ide/assemble` 返回完整 system 与原 `x_ide_k` 映射；`prompt_tokens≈52516`。
- MSE GET 从 `x-mse-q` 解封；SSE 逐帧发送；`/api/ide/assemble`、`/v1/models`、`/api/models` 前端 exempt；`/api/ide/assemble` 按 gzip magic 解码。两类 toast（`load failed`、`正在重连`）根因已闭环。
- 当前 app binary sha256 `b38055865e4f715c7bd140b3e3ebc00c240c189f09e6e3782831c22d61232714`；交接文档 `design/status/handoff_2026-11-30_OpenLumind.md`。

## 构建与运行
```
# 依赖：Rust(rustup) + Xcode CLT + pnpm
./build_app.sh                      # 前端 pnpm build + cargo build
cd app && APPLE_SIGNING_IDENTITY=- pnpm tauri build --bundles app   # 出 .app
# 或 dmg：pnpm tauri build --bundles dmg  → app/target/release/bundle/dmg/OpenLumind_0.14.7_aarch64.dmg
./openlumind.sh                     # 起本地大脑(8787)，接自定义模型
# 首次启动 OpenLumind.app 生成数据目录后：
python3 product/scripts/seed_openlumind.py  # 免登录预置自定义模型
open app/target/release/bundle/macos/OpenLumind.app
```

## 验证（实机）
- 客户端 → 本地网关 → 自定义模型：网关日志 `POST /v1/chat/completions 200`；`/api/me`、`/api/models`、`/health`、CORS 预检全 200。

## 覆盖与限制
- 125 模块全部 **≥V1**（V3=3, V2=62, V1=60, V0=0），矩阵见 `product/openlumind_core/CAPABILITY_MATRIX.md`。
- 深度待提升：V1 多为静态/重建，需逐个升 V2（运行态/设备）并**移植进 app Rust**；agent_pay/wallet/mail 等云端/金融/邮件建议本地桩或替换，不硬复刻。
- 0.14.31 无源码，仅二进制；以 v0.14.7 源码 + 逆向逼近"最新等价"。

## 安装验证（dmg → ~/Applications）
- `OpenLumind_0.14.7_aarch64.dmg` 挂载→复制到 `~/Applications/OpenLumind.app`→去 quarantine→启动成功（id ai.openlumind）。
- 网关日志证据：安装版启动后 `HEAD /health`、`GET /api/ide-prompts`、`GET /api/models`、`GET /api/me`(本地用户/会员)、`POST /api/desktop/heartbeat` 全部 200 —— 安装版独立运行、连本地网关、免登录。

## Rust 原生移植（重编版）
- 新增 `product/app/src-tauri/src/openlumind_ext.rs` + `openlumind_ext2.rs`，注册 12 个 Tauri 命令（ol_frame/ol_unframe/ol_gateway_route/ol_parse_deep_link/ol_normalize_lang/ol_pick_language/ol_copy_image；ol2_vision_shrink/ol2_compare_versions/ol2_traffic_light/ol2_extractor_for/ol2_is_old_copy）。
- cargo test 两批共 9/9 通过；已重编 `OpenLumind.app`（0.14.7）并安装到 `~/Applications`，二进制确认含上述命令。

## 全部移植完成（ext 1-6）
客户端 Rust 原生化累计 **6 个模块、34 个 Tauri 命令、24 项 Rust 单测全绿**：
- ext: assembly_frame/gateway_route/deep_links/ui_language/image_clipboard
- ext2: vision_shrink/compare_versions/traffic_light/extractor_for/is_old_copy
- ext3: text_encoding/coalesce/registry_active
- ext4: clamp_region/split_args/normalize_root/stale_copies
- ext5: diff_nodes/toolchains/normalize_code/is_code
- ext6: account_inventory/firefox_bidi(BiDi帧)/safari(AppleScript)/computer_lock/agent_*(本地桩)
- 0.14.31 相较 0.14.7 独有的 13 个模块均已 Rust 化（纯逻辑实现或本地桩），`OpenLumind.app` 已重编包含上述全部命令。

## 0.14.31 真实前端接入（界面与 mdo 一致）
- 从 mdo 0.14.31 dmg 的二进制中**成功解包前端**：Tauri phf + brotli + chained fixups，`dyld_info -fixups` 拿到 (ptr,len) slot，key→value 配对解压。`product/recon/frontend_extract/`（脚本+README），产出 278 文件/53MB，含真实 `index.html`（title "Mr. Day One"）+ 全部 JS/CSS/woff2。
- `product/app/dist` 已替换为 0.14.31 真实前端（旧的 0.14.7 dist 备份为 `product/app/dist.0.14.7-bak`，已忽略）。重编 `OpenLumind.app` 并启动，网关日志 `/api/ide-prompts`、`/api/models`、`/api/me` 全 200 —— 前端 JS 正常执行。
- **限制**：0.14.31 前端调用的 Rust 命令面比 0.14.7 后端多（提取到 ~407 个候选差异，含误报），部分新按钮可能报“命令不存在”；界面外观与 mdo 一致，但功能不等价。GUI 视觉因辅助访问/screencapture 权限未能截图核对。
