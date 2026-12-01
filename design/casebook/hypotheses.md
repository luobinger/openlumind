# Hypothesis ledger — Mr. Day One

## H-0001 main binary is a Tauri v2 app, not Electron
- Test: linked frameworks + `tauri-2.11.5/src/*` paths + `__TAURI_INTERNALS__`
- Result: CONFIRMED. Links WebKit/AppKit; embeds tauri 2.11.5, tauri_plugin_{store,updater,deep-link,clipboard-manager,notification,opener,dialog,tray}.

## H-0002 the two local listeners belong to the running main process
- Test: `lsof -p <pid> -iTCP`, curl each port
- Result: CONFIRMED. 127.0.0.1:47821 answers HTTP with `403 {"error":"origin not allowed"}` + `Vary: Origin` (CORS-gated local gateway). :55528 accepts TCP but no HTTP reply on GET (bridge/WS or native-messaging-adjacent).
- Open sub-question: is :55528 the browser bridge WebSocket? Discriminating test: `curl -i -H "Upgrade: websocket" http://127.0.0.1:55528/` from an allowed Origin, or capture the extension<->app traffic.

## H-0003 conversations are encrypted at rest with "lc1:" envelope
- Test: sample payload prefixes in conversation_state / conversation_sessions / transcript_events
- Result: CONFIRMED all `lc1:`. Matches `local_crypto.rs` and log string "local_crypto init failed (conversations will be stored unencrypted)". Algorithm unknown (likely AEAD; needs key source). Key source presumably OS keychain (`local_crypto_key_lost` recovery path exists).
- **Refined (2026-11-29, deep pass):**
  - Envelope nailed: `lc1:` + base64url(**no pad**) of `nonce(12) || ciphertext || tag(16)`. Every record is exactly **plaintext_len + 28** bytes; verified on all ~1800 ciphertexts across state/history/sessions/events.
  - Plaintext is UTF-8 JSON (binary string `local_crypto: 解密后不是有效 UTF-8`; `密文太短`; `密钥未初始化`; `密钥不对或数据损坏`).
  - Decrypt code located in the stripped main binary: wrapper `__text` VA `0x100ab8dd8` → inner `0x100aba160`. Wrapper passes `in_ptr+0xc` and `len-0xc` → **nonce = first 12 bytes**. Key is read from a lazily-initialised global around VA `0x103a9e950`.
  - Key-file loader at `__text` VA `0x101178f38`: joins `<dir>/lck.bin` (string VA `0x102c7404a`), reads it, **requires exactly 0x20 (32) bytes**, copies the 32 bytes verbatim (no visible KDF).
  - Crate inventory (registry paths in binary): `aes`, `ring`, `aws-lc-rs`, `keyring`, `subtle`, `curve25519-dalek`; compression `flate2/miniz_oxide/brotli-decompressor/ruzstd`. **No `hkdf`/`pbkdf2`/`sha2` crates** → no KDF; the 32-byte file value should be the key.
  - Keychain: only service `Mr. Day One 密钥库` (accounts API_KEY..5/PASSWORD/TOKEN) — none is a 32-byte AEAD key. Only 32-byte random file on disk is `.../ai.devin.ide/lck.bin`.
  - **Contradiction / open:** raw `lck.bin` (+sha256/blake3/hkdf/pbkdf2 variants, machine-id combos) fails **AES-256-GCM, AES-256-GCM-SIV, CCM, EAX, OCB, AES-SIV, ChaCha20-Poly1305** under every nonce/tag layout & AAD, on all ciphertexts. ⇒ Strong hypothesis: this `conversations.sqlite3` was migrated from an earlier install and is encrypted under a **previous key**, not the current `lck.bin`. Discriminating test: obtain the pre-migration key, or dump the in-memory 32-byte key from the global at `0x103a9e950` under a debug build.
  - Tooling ready: `product/local_brain_gateway/lc1.py` (codec, both AEADs, RFC-8452 validated) + `lc1tool.py` (DB → JSON exporter) + `test_lc1.py` (8/8).
- **SOLVED (2026-11-29 ~23:10):** Key = raw 32 bytes of `lck.bin` (the value the user supplied, `467f8a82…54b8`). Cipher = **AES-256-GCM**; **nonce = first 12 bytes**; **ciphertext = body[12:-16]**; **tag = last 16 bytes**. The tag is computed with a non-empty **AAD** not yet identified, so strict `AESGCM.decrypt` rejects it — but the **GCM counter-mode keystream (J0=nonce||1, data blocks from counter 2)** yields the plaintext directly. Result: **1807/1807** lc1 payloads (state 1, history 3, sessions 16, events 1787) decoded to valid JSON, 100%. `conversation_rendered_runs_z.html` sealed blobs use the same CTR over `nonce||ct`, plaintext is **gzip-compressed HTML** (gunzip → HTML).  **AAD found (same session):** the GCM AAD is a per-table context string — `b"events"` (transcript_events), `b"state"` (state/state_history), `b"sessions"` (sessions), `b"rendered"` (rendered_runs_z html). With these, **all records verify with the real GCM tag** (not CTR fallback): 1970/1970. This mirrors the server's `field_crypto.rs`/`mse.rs` (same author, `Payload{aad=context}`). ⇒ `lc1` is fully reconstructed incl. write-interop; local_crypto → **V3 (read+write)**. Tests 10/10; `lc1.CONTEXTS`, `seal_record/open_record`.

## H-0004 browser control = Chrome extension (chrome.debugger/CDP) + optional chromiumoxide automation-server
- Test: extension manifest perms (`debugger`,`<all_urls>`), background.js uses chrome.debugger.attach/sendCommand; automation-server embeds chromiumoxide 0.7.0
- Result: CONFIRMED. Two complementary paths: attach to the user's real browser tab via extension CDP, or launch a managed headless/Chromium via automation-server (JSON-RPC over HTTP; `automation server on http://…`, `Content-Type: application/json`).
- **browser_ext fully recovered (2026-11-29):** extension `nkikgplegbaljbdemdickeadfioopmmb@1.0.0` (MV3; perms debugger/tabs/tabGroups/nativeMessaging/alarms). Native host `ai.mrdayone.browser` → **path = the app binary itself**, `type: stdio`. Transport = Chrome native messaging (uint32 length + UTF-8 JSON). Message ops: `tabs.{list,get,create,adopt,navigate,activate,close}`, `dbg.{attach,detach,send}`; frames `hello`/`ide`/`req`/`res`/`ev(cdp|detached|tab)`. Greeting must arrive ≤10s else extension backs off 2/4/8/16/30 min. AI tabs grouped under tabGroup title "Mr. Day One" (blue); only that group's tab events leave the browser (privacy boundary). All 10 op strings + `ai.mrdayone.browser` + `focusedWindowId` + `[USER_BROWSER_GONE]` present in the app binary (counts>0) ⇒ app-side bridge implements the same protocol. Extension file sha256 recorded; verifier `product/recon/browser_ext/nm_client.py --verify-extension` passes. Spec: `design/reverse/browser_ext_协议与重建.md`.

## H-0005 desktop (non-browser) automation is macOS Accessibility + synthetic input
- Test: automation-server system.rs AXPress/AXChildren/AXRole/keycode tables; runtime string "Accessibility permission is missing: synthetic mouse/keyboard events are discarded by macOS"
- Result: STRONG. Requires TCC Accessibility grant. Not yet exercised on this host.

## H-0006 update channel = code.mrday.one / cn.mrday.one
- Test: strings `https://code.mrday.one/api/ide/update`, `https://cn.mrday.one/api/`
- Result: CONFIRMED present. Signed/self-signed updater; transport trust unverified.

## H-0007 distribution is self-signed & un-notarized
- Test: `codesign -dvvv` (Authority "Mr Day One Local Signing", TeamIdentifier unset), `spctl -a` -> rejected
- Result: CONFIRMED. Gatekeeper rejects; app relies on user override to run.

## H-0008 authoritative source branch located (2026-11-30)
- Test: `git ls-remote --heads` + shallow-fetch each candidate + `git ls-tree ... | grep local_crypto`
- Result: CONFIRMED. Repo `vt9cvt656j-ai/Devin-Desktop-0908` branch **`multi-route-allocation` = v0.14.7** is the newest and the ONLY one with `ide/src-tauri/src/local_crypto.rs` (main/gao-dev/Liux-Backend=0.4.14, trunk/codex=0.3.15). Extracted 53 src-tauri modules to `product/sources/Devin-Desktop-0.14.7/`. `local_crypto.rs` matches our reconstruction exactly (base64url nonce12‖ct‖tag16, AES-256-GCM, key from lck.bin 32B@0600, **AAD = table name** e.g. events/chunks/sessions/state, passthrough when no `lc1:` prefix, 0600 perms, damaged=非32字节报错). Use this as the authoritative reference baseline; remaining pure-binary RE is 0.14.8→0.14.31 deltas.

## H-0009 browser native-host greetings + framing (2026-11-30)
- Test: isolated-HOME launch of app binary with argv chrome-extension://...; write 4-byte-framed hello; read frame.
- Result: CONFIRMED. First frame = `{"t":"ide","up":false,"ext":"1.1.1"}` in <=10s. Framing = 4-byte native(little)-endian length + UTF-8 JSON. `up:false` until IDE attaches; `ext` = extension protocol version (1.1.1, differs from manifest 1.0.0). App binary contains all wire field names (tabId/windowId/groupId/discarded/pendingUrl/attached/targetId/focusedWindowId/ours/closed) + USER_BROWSER_GONE + ai.mrdayone.browser ⇒ app-side browser_bridge implements the extension protocol.

## H-0010 :47821 is the handoff listener (corrects H-0002), 2026-11-30
- Test: ported handoff.rs to Python and replayed its behavioural suite over a real socket (product/recon/handoff/).
- Result: CONFIRMED. handoff binds PORTS=[47821,47822,47823], Origin allowlist = ["https://code.mrday.one"], requires X-MrDay-Handoff header, GET /session (never token), POST /handoff (token|409), 403 no-CORS for other origins, OPTIONS preflight with Access-Control-Allow-Private-Network. This exactly matches the earlier runtime probe of :47821 (`403 {"error":"origin not allowed"}` + `Vary: Origin`). ⇒ :47821 = **handoff**, NOT gateway_route (earlier attribution wrong). Suite 1/1 (all assertions) passes.

## H-0011 OpenLumind local UI login gate is config-field based, not cloud-auth based (2026-11-30)
- Test: set `michael_token`, `michael_api`, `michael-ide.config-mirror.apiKey/gatewayApiKey` before main bundle; return full `/api/me` user object.
- Status: CONFIRMED.
- Discriminating evidence: UI showed `未登录` while token existed but config-mirror keys were empty and user lacked first_name/language; after writing keys and admin profile fields, account dropdown showed local superadmin.
- Result: built-in admin `openlumind-superadmin-local` replaces login entirely.

## H-0012 local-model prompt toast is a protocol/response-shape failure, not missing prompt text (2026-11-30)
- Test: inspect gateway request log + decode frontend string table + replay sealed GET/POST.
- Status: CONFIRMED.
- Discriminating evidence: `x-mse-q` GET produced `envelope too short` 400; `/api/ide/assemble` needed `messages` with original `x_ide_k`; false gzip header caused 500; SSE full-response buffering produced reconnect toast.
- Result: x-mse-q decode, assemble mapping, gzip-magic decode, SSE streaming, and frontend MSE exemptions all implemented; 275 tests green.

## H-0013 custom-model discovery uses OpenAI-compatible endpoints (2026-11-30)
- Test: call `/v1/models` and `/models` after adding registry; click custom-model settings path.
- Status: CONFIRMED.
- Discriminating evidence: before routes existed, settings reported connection failure; after routes returned `{object:"list",data:[...]}`, discovery succeeded.
- Result: `models.py` registry, `/api/custom-models` CRUD, `product/scripts/modelctl.py`; baseUrl normalized to local gateway.

## H-0014 official-domain isolation must be enforced before main bundle evaluation (2026-11-30)
- Test: inject `ol_bootstrap.js` before main module and grep embedded bundle for official domains.
- Status: CONFIRMED.
- Discriminating evidence: extracted 0.14.31 bundle still contains `code/cn/direct.mrday.one`; bootstrap fetch/WebSocket patch rewrites runtime requests to `127.0.0.1:8787`.
- Result: no official account needed; official request targets replaced in runtime.

## H-0015 运行产物=官方bundle+注入patch,product/app/src源码版编译链未启用 (2026-11-30)
- Test: sha256(product/app/dist/assets/main-DJf8tMan.js) vs sha256(从官方dmg提取的out2同名bundle); grep product/app/dist for michael_custom_models_v1字面量(串表混淆)。
- Status: CONFIRMED。
- Discriminating evidence: 两个bundle sha256完全相同(24ead774…); seed字符串只出现在明文ol_bootstrap.js; product/app/src/main.js那套实现没进运行产物。
- Result: 运行=官方bundle+bootstrap/patch注入。源码版编译链是独立工作面。

## H-0016 弹窗无法连接服务器=MSE downgrade,非网关宕机 (2026-11-30)
- Test: gatewayFetch真实bundle代码对/api/me(MSE封装)复现→MseError downgrade; Node假fetch兜底明文→同错。豁免后200。
- Status: CONFIRMED。
- Discriminating evidence: 修复前抛MseError downgrade("对一个加密请求回了明文"); 修复后连续3次200+role=superadmin。bootstrap明文兜底反而触发downgrade是第一轮修复无效的原因。
- Result: /api/me进MSE豁免列表+bootstrap明文兜底双保险; 守卫测试钉住。

## H-0017 注册表与转发链断裂=空壳模块 (2026-11-30)
- Test: /api/custom-models返回内存默认值,磁盘store不存在; gateway._upstream只读env/头; 前端0次调用注册表API。
- Status: CONFIRMED (并修复)。_resolve_route四元组(BYO头>按显示名匹配>active>env)+upstreamModel显示名/上游名分离+容器OPENLUMIND_HOST_ALIAS loopback重写; mock anthropic与真实magpie三线e2e全通。

## H-0018 容器daemon中途死亡=脚本误杀Docker端口代理 (2026-11-30)
- Test: lsof 8787监听者为com.docker.backend时执行旧版kill逻辑→backend崩,socket消失(两次复现)。
- Status: CONFIRMED (修复)。docker_gateway.sh只杀python监听者; 此前"Docker daemon不可用"的根因即此。

## H-0019 UI自定义模型直连本机http端点时注册表不同步→错路由 (2026-11-30)
- Test: bootstrap轮询同步(3s diff,跳过指向网关自身条目,seenUi限定删除)+网关自环守卫(upstreamBase==自身→env回退); 变异验证。
- Status: CONFIRMED。

## H-0020 Av.restore时间戳合并使seed复活 (2026-11-30)
- Test: 只改localStorage不清Tauri磁盘镜像→重启后5条旧列表整体写回(localAt==diskAt时磁盘赢); 磁盘镜像同步删+saved_at拨当前→不复活。
- Status: CONFIRMED。正解=三层(local/磁盘/网关注册表)同步清理。

## H-0021 Chrome 158 用户级 NM 清单随 --user-data-dir 走 (2026-11-30 浏览器V3联调)
- Test: 自定义 user-data-dir 启动 Chrome，SW 报 "Specified native messaging host not found." 而经典目录(~/Library/Application Support/Google/Chrome/NativeMessagingHosts)的 manifest 与 ID 配对全部静态验证通过；把 manifest 复制进 <profile>/NativeMessagingHosts/ 后 connect() 立即 port=True greeted=True 桥建立。
- Status: CONFIRMED。附带: Chrome 158 已移除 --load-extension（实测 flag 被忽略），改走 CDP Extensions.loadUnpacked（返回 ID 与推导算法逐字吻合=配对关系的 CDP 级实证）。
- Result: 带 profile 的联调必须把 NM 清单放进 <profile>/NativeMessagingHosts/；静态预检抓不到这种环境差异，只有真实联调能抓到。已写入 product/recon/browser_v3/ready.py。

## H-0022 OPS 通道上 CDP 事件与 op 响应交错 (2026-11-30 浏览器V3联调)
- Test: dbg.send(DOM.querySelector) 的响应被先到的 DOM.setChildNodes 事件(t:"ev")顶掉——rpc 读第一条消息拿到的是事件。
- Status: CONFIRMED (修复)。rpc 跳过 t:"ev" 直到非事件消息；假桥测试同步更新。

## H-0023 源码版(0.14.7基线)换装=功能倒退 (2026-11-30)
- Test: 双构建+bootstrap注入+换装，网关全 200（机械层全通）；用户实测界面功能明显倒退（0.14.7 基线 vs 官方 0.14.31 bundle 差 85 模块）。
- Status: CONFIRMED (回滚)。官方 bundle+patch 继续为产品形态；源码链保留待基线升级后重评。附带发现: unpack_final.py 槽位配对按官方二进制布局调，对新二进制提取错配（工具限制，以磁盘真身+行为为准）。

## H-0024 真实客户端的遥测 POST 只带 x-mse-sid、不带 x-mse-q，响应被 MSE 封装 (2026-11-30)
- Test: 网关加 MSE 内侧记录器（`_CaptureMiddleware`），重启 app 后抓 31 个请求。
- Status: CONFIRMED。四条遥测（devices/heartbeat、desktop/heartbeat、desktop/worklog、desktop/netstats）均带 `x-mse-sid` + 密文 body，无 `x-mse-q`；GET /api/me、/api/models 属 MSE 豁免族（明文 + Authorization）。
- Result: 形状固定——worklog `{client:{version,os,engine,locale,level}, events:[…]}`（89–90 KB/356 事件）；netstats `{version,samples:[{at,kind,outcome,total}],…}`（19.7 KB）；devices/heartbeat `{device,name,card:{level},control}`；desktop/heartbeat `{version}`。`client.level` 与 bundle `La(e)` 的 `retain!==false→full` 门控逐字吻合。

## H-0025 兜底路由用 200 + 泛型对象会吞掉形状不匹配 (2026-11-30)
- Test: 把真实 app 调用过的 11 个 (method,path) 做成结构性守卫：必须命中显式路由且排在 `/api/{path:path}` 之前；变异（worklog 路由改名）→ exit 1，还原 → exit 0。
- Status: CONFIRMED（已落地守卫 `product/recon/localapi2/test_local_api_shapes.py`）。修复前 `/api/devices/heartbeat`、`/api/desktop/worklog`、`/api/desktop/netstats`、`/api/model-windows`、`/api/office-link/wanted` 全走兜底，客户端拿到的 `{"ok":true,"local":true}` 与真实契约无关。

## H-0026 流量记录器的 receive 不委托会饿死事件循环 (2026-11-30)
- Test: 首版 replay 在请求体之后一直返回空 `http.request`；跑 `product/recon/mse/*` 时网关整体卡死。`docker stats` 实测 CPU 100.01%，`/health` 超时，`curl` status=000。
- Status: CONFIRMED（修复）。Starlette `StreamingResponse` 并行跑 `listen_for_disconnect`，它循环 `await receive()` 直到 `http.disconnect`；永不挂起的 receive 让该循环成为无让渡死转。修法=首次给记录体、之后 `await` 真实 receive；守卫 `test_receive_delegates_after_body`；重建后 CPU 0.74%，sealed GET/POST/SSE 全部通过。

## H-0027 docker 日志计数不能定责调用者 (2026-11-30，证伪前一轮的判断)
- Test: 前一轮据 `POST /api/ide/assemble` 的 25 对 200/400（间隔 4 ms、不同源端口）判为「客户端成对调用/缺陷」。抓包后看 user-agent 与 body：400 全部是 `python-httpx/0.29.0` + 2 字节 `{}`（sha256 `44136fa3…`），来自本地负向用例 `test_assemble_ignores_false_gzip_header`；真实客户端 assemble 是 83–123 KB gzip 明文、全部 200。
- Status: CONFIRMED（撤回）。教训：日志 census 只证明「有请求」，定责必须靠 capture 的 user-agent/body/sha。

## H-0028 注入的 bootstrap 曾整段不执行（语法错误）而产品"看起来没事" (2026-11-30)
- Test: `node --check product/recon/frontend_extract/ol_bootstrap.js` → 第 161 行 `})();` 报 Unexpected token ';'；把 `michael_api` 改成死端口 `http://127.0.0.1:9999` 后重启 app，值**没有**被改回 → 脚本确实没跑。
- Status: CONFIRMED（修复）。根因：`bea4ed6` 加 `/api/me` 兜底时吞掉了 `function fetchLocalPrompts() {` 这一行函数头，留下孤儿语句 + 多余的 `}`。整个 IIFE 因此解析失败，bootstrap 从那时起（17:38 之后）就没执行过；产品仍能用是因为 localStorage 里留着上一次成功运行写的 token/api/config-mirror。当前构建已回滚该缺陷：补回函数头 + `node --check` 通过。
- Result: 守卫 `recon/bootstrap2/test_bootstrap.py`：解析检查、源码与内嵌副本一致、index.html 注入与本地标题、以及**带 stub webview 的行为 harness**（标题改写、michael_api/token 写入、HTTP 结果补 ok）。

## H-0029 worklog / netstats 队列永不提交：两层根因，其中一层是我们自己补的"修复" (2026-11-30 立，2026-12-01 定案)
- Test: 四轮真机 A/B（每轮重启 app 读 localStorage 队列）：200 密封 / 200 明文 / 400 / 密封+属性探针。
- Status: CONFIRMED（定案）。第一层是 **CORS**：`_MSEMiddleware` 在 CORSMiddleware 之外自写响应头，密封与明文两条分支都缺 `Access-Control-Allow-Origin`，`tauri://localhost` 下 WKWebView 直接 reject（服务端 200 也没用）。补 `MSE_CORS_HEADERS` 后请求成功。
- 第二层是**调试过程中自己引入的**：为了让 ack 好读，加过 `ACK_PLAINTEXT_PATHS`（worklog/netstats 回明文）。属性探针显示 fetch 层拿到的是 `Response{ok:true,status:200}`，可队列仍不提交——因为客户端的 MSE 包装对"明文响应"走的是另一条分支，交回调用方的值不是 Response，`.ok` 永远拿不到。**撤掉这个明文特例、恢复密封 ack 后，客户端原生提交，队列 7 → 1**。
- Result: 网关不再有 `ACK_PLAINTEXT_PATHS`；worklog 提交条件补丁与 bootstrap 队列清道夫都已删除（不再需要补偿层）。守卫：`recon/localapi2` 的契约测试 + `recon/dist2` 的 dist 校验。

## H-0030 `/api/model-windows` 的真实契约是 `{w:{model:[tokens]}, e:{model:[levels]}}` (2026-11-30)
- Test: 先从 0.14.31 bundle 解出串表（obfuscator 数组 + `_0x190a` 解码器，24k→35k 条），定位 `/api/model-windows`（idx 0x27c1）与调用点，再顺着 import 找到 `package-CZlKYKMF.js` 里**未混淆**的实现：`Wt()` 是缓存器、`Ut/Lt` 解析 `json.w`、`Rt` 解析 `json.e`、`Ht` 读缓存键 `michael_model_windows_v1`（maxAge 6 h）。
- Status: CONFIRMED。`Lt` 只保留 1024..2e7 的整数（排序去重），`Rt` 只保留非空字符串；客户端把表用于上下文环与"推理档位"。
- Result: 网关按注册表 `reportedContext` 生成 `w`，按条目 `efforts` 生成 `e`。旧 stub 返回 `{windows,list,data}` 让上下文环退化成 128k 猜测。守卫：`recon/localapi2` 用客户端解析语义（`_client_table_parse`）验收响应。

## H-0031 `/api/office-link/wanted` 的 `wanted` 是 JS 真值门，`[]` 会被当成"有请求" (2026-11-30)
- Test: 调用点 `q9e()`：`r.ok && !!(await r.json()).wanted`；同族 `Y9e()` 往 `/api/office-link/result` 回结果。旧 stub 返回 `{"wanted": []}`，而 `!![]` 为 true。
- Status: CONFIRMED（修复为 `false`）。本机没有云、没有 Office add-in，"没有待办链接"才是真话。
- Result: 守卫 `test_office_link_wanted_is_js_falsy` 直接用 node 求 `!!json.wanted`，钉住跨语言真值语义。

## H-0032 窗口标题的品牌串住在混淆串表里（自定义 base64 字母表）(2026-11-30)
- Test: 依次排除 index.html `<title>`、i18n `titlebar.title`（735 处整批替换）、`document.title` 观察者、IPC `set_title`（探针 0 条调用）——窗口标题仍为 `temp — Mr. Day One`。最后在 `main-C4r2zwBm.js` 的 obfuscator 数组里找到解码结果正好是 `Mr. Day One` 的条目。
- Status: CONFIRMED（已改写）。该表用 **自定义 base64 字母表** `a-zA-Z0-9+/` + percent-decode；标准 `atob` 解出来是乱码，所以文本替换碰不到。`recon/frontend_extract/patch_brand_table.py` 按同一编码改写为 `OpenLumind`；`patch_brand.py` 覆盖 index.html 与全部 dist html。
- Result: 守卫 `recon/brand2`（`--check` 审计 + 幂等）与 `recon/bootstrap2`（document.title/IPC 双兜底）一起进全量套件。

## H-0033 localStorage 配额压力=遥测重复副本，不是用户数据 (2026-11-30)
- Test: `client_state.py --queue` 实测 4,030,408 B / 5,242,880 B（76.9%），其中 chat-sessions.closed 3.19 MB、chat-sessions 577 KB、work-log.queue 156 KB、net-samples 69 KB。
- Status: CONFIRMED（收口）。队列清道夫生效后 77.1% → 70.5%（4.03 MB → 3.70 MB），队列 382 → 5 条；剩余为用户聊天历史，不清理。
- Result: bootstrap 配额护栏只在 ≥80% 且整批已存放 10 分钟以上时清两个遥测键，用户数据永不触碰，并写 `ol_quota_guard` 审计记录；守卫覆盖"清旧不清新""无回执不动手"两个方向。

## H-0034 `/api/devices` 也在走兜底（形状被掩盖的第二例）(2026-12-01)
- Test: 网关真实流量 10 分钟里 `/api/devices` 被轮询 10 次、全 200，但命中的是 `/api/{path}` 兜底（`{"ok":true,"local":true}`）。客户端读的字段（`devices`?）因此从未被验证。
- Status: CONFIRMED（字段名已由 bundle 证据钉死，见 H-0036）。本地单用户没有其它设备，`devices: []` 是诚实答案；客户端做 `Array.isArray(resp.devices) ? resp.devices : null`，空数组被正确接受。
- Result: `recon/localapi2` 的显式路由守卫加入该路径，兜底不得再接管；`recon/stringtab2` 从 bundle 串表断言该调用点仍读 `devices`。

## H-0035 CAP 清单必须按源码复核——computer_lock 本来是可达的 (2026-12-01)
- Test: 对 12 个 CAP 项逐个查 `app/src-tauri/src/`：`agent_pay/agent_wallet/agent_mail/mid_system/chat_dialect/upstream_shape/tee/mobile*` 都没有同名源码；但 `computer_lock` 的功能写在 `openlumind_ext6.rs` 里（`should_lock` + `lock_command`，十行）。
- Status: CONFIRMED（computer_lock 从 CAP 摘出并移植为 V2）。教训与 H-0025 同型：**"封顶"是个断言，不是分类筐**——放进去之前要能指出源码/硬件/环境三者中的哪一条真的挡住了。
- Result: CAP 缩到 11 项且每项带类别前缀（cloud / hardware / environment）；`recon/recount2` 新增两条守卫：CAP 必须有类别与理由、CAP 模块不得存在同名可移植源码。

## H-0036 `/api/devices` 与 `/api/help/grants` 的真实契约从串表解出（离线，无需 probe）(2026-12-01)
- Test: `scripts/decode_client_strings.py` 抽出 bundle 里 javascript-obfuscator 的串表数组（`_0x2a6e`）、解码器（`_0x190a`，自定义 base64 字母表 `a-zA-Z0-9+/` + percent-decode）与**加载期数组旋转 IIFE**，在 Node 里跑一遍旋转后按索引取值；`--around /api/devices` 直接给出解混淆窗口。
- 解出事实：`dl()` 调 `GET /api/devices` 后做 `Array.isArray(resp.devices) ? resp.devices : null`（0x42ce=`devices`、0x1cc2=`isArray`）；列表为真时再 `GET /api/help/grants` 读 `resp.grants`（0x1ec4=端点、0x369b=`grants`），每条 grant 映射成伪设备 `{id:"help:"+g.grant, name:(g.device_name||"别人的电脑")+"（帮忙）", online:!!g.online, remote_ready:!!g.online, card:{level:"help"}, help:{until:Number(g.expires_ms)||0}}`（0x4313/0x3131/0x3158/0x838d/0x31cf/0x1443/0x1039）。
- Status: CONFIRMED（离线证据）。`/api/help/grants` 此前未显式处理、落 `/api/{path}` 兜底（形状被掩盖的第三例），已补显式 handler 返回 `{grants: []}`；`/api/devices` 注释从"假设"改为"已证"。
- Result: 新工具 `product/scripts/decode_client_strings.py`（可复用，支持 `--index/--around/--self-check/--json`）；守卫 `recon/stringtab2`（bundle 缺失时优雅跳过）+ `recon/localapi2` 增 `/api/help/grants` 显式路由与 `grants` 数组断言；证据 `design/status/evidence/decode_devices_window.json`、`decode_devices_tokens.txt`。

## H-0037 客户端 `/api/*` 表面盘点：本地关键面全显式，其余可选云功能优雅降级（2026-12-01）
- Test: `scripts/audit_client_endpoints.py` 从 bundle 枚举全部 `/api/*` 字面量，按调用助手分「本地网关」（`ll`/`gw`/`RH`/`_0x29850c`）与「外部」（skills.sh、上游 new-api、市场）两档，再与网关显式路由比对。
- Status: CONFIRMED（盘点完成 + 加门禁）。本地端点 15：显式 5（devices/usage/me/me\/profile/handoff）+ allowlist 10（远端控制 devices|help call/poll/claim、广告 ads、集成 integrations、relay open/relays、data-tiers、byo/price-table），每条都能指出客户端"非数组/失败即 return"的优雅降级点。外部 16 不在本地职责内。
- 注记：静态扫描有误判（变量/映射拼路径导致 `/api/ide/assemble` 被漏判为外部，实际已处理），所以硬门禁只用于"本地分类且明确 GAP"，最终裁决以 `recon/localapi2` 的运行时抓包集为准。
- Result: `recon/endpoints2` 三条守卫（本地无未登记 GAP / allowlist 不陈旧 / 运行时关键端点仍显式），把"形状被兜底掩盖"钉成结构性问题；文档 `design/reverse/端点面_客户端调用清单与兜底审计.md`。

## H-0038 V2 覆盖没有"仅文件存在"的膨胀（2026-12-01）
- Test: 对 108 个 V2 逐个查证据：97 个证据本身是 `test_*.py`；11 个证据列指向同名重建 `.py`，逐一到同目录找 `test_*.py` 是否引用其主名——11/11 命中（初次用模块名词边界查 archive/db 误报，因 `archive_pathsafe` 里 archive 后接 `_`；改用"同目录测试引用重建主名"判定后全过）。
- Status: CONFIRMED（无膨胀）。"V2 = 有守卫测试或同名重建文件"里的后半句存在"只跑不钉"的隐患，但实际所有重建文件都有配套测试。
- Result: `recon/recount2` 增 `test_every_v2_is_pinned_by_a_test`：证据为重建文件时必须有同目录测试引用其主名，把"仅存在即 V2"结构性关死。

## H-0039 提示词"素材齐全"但本地网关装配器仍停在 0.14.7（v2），未消费 0.14.31 的 v3 prompt_graph（2026-12-01）
- Test: 对账两套提示词系统。①服务端真源 `product/server/prompts/`（=当前云端 0.14.31）：`PROMPT_NAMES` 49 个具名模块**逐一 diff 0 缺失**；5 个 `@` 模型变体（model_notes@deepseek/glm/grok/openai/qwen）；`prompt_graph.json`=**v3**（core/modes/modules，28 个 ModuleSpec，各自 head/tail/pull）；`tools.json`=**144 工具/162KiB**；另 5 个不在 NAMES 的辅助 txt（agent/agent_lite/design_system/ui_design_flow/ui_design_guide），合计 59 文件。②本地运行态 `local_brain_gateway/brain.py`：复刻的是 **0.14.7 的 assemble_into（v2 graph：modes/agent/design）**，`PROMPT_NAMES` 仅 **26** 个模块，读 `product/sources/Devin-Desktop-0908/server/prompts`（**37 文件 / 142 工具**），`modules_for()` 只认 `g["modes"]/g["agent"]/g["design"]`，不认识 v3 的 `modules[].head/tail/pull`。
- Status: CONFIRMED（素材齐、装配器旧）。两代提示词**正文都在本地**；差的是"配方"——v3 的通用循环（head 条件挂载 / tail 按首次工具调用插入 / pull=load_guide / model_notes@家族 / tools 144）没在网关实现。
- 云端在线只能取 `version=69d70cd5f636f480` + 17 flags（正文需 `role==admin && ?full=1`），**无法在线逐字校验** `product/server/prompts` 是否等于当前部署版；但它是服务端源码真源，理应一致。本地网关 `/health` 的 version 由 0908 的 PROMPT_NAMES 拼算，天然与云端不同。
- Result: 升级路线与步骤见 `design/architecture/提示词装配升级_0.14.7到0.14.31v3.md`（推荐"数据驱动的通用循环"移植，保留 brain 已有的知识RAG/design/subagent/budget 行为层）。技能不是缺口：技能是用户自建（`/api/skills`，云端空、本地 1 个）或按 SKILL.md 从市场安装（`app/src/agent/skill-pack.js` 等），无"固定云端技能库"。
