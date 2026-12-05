# 会话日志：三项确认缺陷修复 + 浏览器控制桥鉴权收口（2026-12-01）

> 本轮目标：对已确认的深链 scheme 不一致、知识域白名单漂移、浏览器控制桥无鉴权三项缺陷做源码级修复，补回归守卫并做变异验证，最后更新日志/进度/INDEX。
> 口径：所有数字为本轮实测退出码结果；未提交、未推送、未重建/安装冻结 App、未做真实 Chrome UI 验收。

## 1. 修复范围与结论

| 项 | 旧缺陷形状 | 修复后连接 | 守卫 |
|---|---|---|---|
| 深链登录交接 | `tauri.conf.json` 注册 `openlumind`，Rust 回调只认 `mrday`，`gate.html` 跳 `mrday://signin` | 配置、回调、gate 三处统一 `openlumind://signin`；回调抽成 `signin_nonce`，只接受注册 scheme + `signin` host + 合法 hex nonce | Rust 单测 + `recon/deeplink2` 接线守卫 |
| 知识域白名单 | 开发源码 `_AI_KNOWLEDGE_DOMAINS` 22 域，权威 `product/server/knowledge` 26 域 | `main.js` 白名单、裁决 prompt 枚举、`tool-catalog.js` 与 `server/prompts/tools.json` 工具说明同步到 26 域 | `app/test/knowledge-routing.test.mjs` 既有域全集/说明一致性守卫 |
| 浏览器控制桥 | Rust → `127.0.0.1:48630` → `native_host.py` 的 loopback JSON-line 控制口无鉴权 | App 启动/调用时确保 `~/.mrdayone/browser-bridge.token`（legacy `~/.michael-ide/` 回退）0600/0700；Rust 请求带 token；native host 用 `hmac.compare_digest` 先鉴权再分发 op；诊断脚本读同一凭据 | Rust token 文件/请求守卫、`test_native_host.py` 未授权/错 token/授权往返、`recon/browser_v3/test_roundtrip.py` fake bridge 鉴权 |

顺带修复：`files.rs` 测试共享进程级 `ALLOWED_ROOTS`，清空根表的测试与注册根表的测试并发竞争，导致全量 Rust 套件偶发/稳定红。新增 `ROOTS_TEST_LOCK` 串行化 5 个共享根表测试；隔离单测与全量套件均绿。

## 2. 关键实现细节

### 2.1 深链

- `product/app/src-tauri/src/lib.rs`：新增 `signin_nonce(url::Url)`，fail-closed 校验 scheme/host/nonce；`deep_link().on_open_url` 只把合法 nonce emit 给主窗口。
- `product/app/gate/gate.html`：`location.href` 改为 `openlumind://signin`。
- `product/app/src-tauri/Cargo.toml`：注释口径同步 `openlumind://`。
- `product/recon/deeplink2/test_deeplink2.py`：新增接线守卫，读配置/Rust/gate 三处真实文本；剥注释时只剥行首 `//`，避免吃掉 URL 里的 `://`。

### 2.2 知识域

- `product/app/src/main.js`：`_AI_KNOWLEDGE_DOMAINS` 补 `mrdayone / office-excel / office-ppt / office-word`，22→26；裁决 prompt 域枚举同步。
- `product/app/src/agent/tool-catalog.js` 与 `product/server/prompts/tools.json`：`knowledge_search` 可选域说明同步补四域；两份说明保持逐字一致。
- 未改 `knowledge-routing.test.mjs`：既有守卫已经钉住「工具说明可选域 = 语料域全集」和「本地/云端说明逐字一致」，本轮修复让它从红转绿。

### 2.3 浏览器控制桥凭据

- 凭据路径：默认 `~/.mrdayone/browser-bridge.token`，legacy `~/.michael-ide/browser-bridge.token` 回退；测试可用 `OPENLUMIND_NM_TOKEN_FILE` 覆盖。
- Rust `openlumind_browser.rs`：`ensure_control_token()` 复用 `mcp::app_dir()` 与 `restrict_to_current_user()`；用 `hard_link` 原子落盘，避免两个 App 实例互相覆盖；`call()` 每次请求带 `token`。
- `lib.rs` setup：`files::bootstrap_home_root()` 后即 `ensure_control_token()`，诊断脚本不必等第一次浏览器工具调用。
- Python `native_host.py`：`ControlHandler.handle()` 在任何 op 前校验 token；缺失/非字符串/不匹配一律 `{"ok": false, "error": "unauthorized"}`。
- `scripts/browser_ctl.py`、`scripts/browser_v3_roundtrip.py`：读同一 token 文件并随命令发送；缺凭据时明确失败，不静默走无鉴权旧路。
- 安全边界：该凭据阻断未授权 loopback 调用者和其他用户读取；**不防御同用户恶意进程**——同用户进程若能读 0600 文件即可拿到 token。文档不把它夸大成进程间强隔离。

## 3. 变异验证（把 bug 放回去，守卫必须红）

| 变异 | 预期红 | 实测 |
|---|---|---|
| 深链回调 scheme 改回 `mrday` | Rust 深链单测红 | FAILED，已还原 |
| native host 鉴权分支改成 `if False:` | native host 未授权用例红 | 测试超时/失败，已还原 |
| Rust `call()` 请求去掉 `token` 字段 | fake server 收不到匹配 token | FAILED，已还原 |
| 知识域白名单删掉 `office-word` | knowledge-routing 域全集守卫红 | FAILED，已还原 |

还原后最终全量验证见 §4。

## 4. 最终验证（本轮实测）

| 命令 | 结果 |
|---|---|
| `cargo check --offline`（`product/app/src-tauri`） | 通过；仅既有 deprecated/unused 警告 |
| `cargo test --offline --lib` | **666 passed / 0 failed / 19 ignored** |
| `npm test`（`product/app`） | **254 个测试文件，3949 tests，3949 pass / 0 fail** |
| `bash product/recon/run_offline.sh` | **92 files，430 Python assertions，19 node，combined 449，ALL GREEN** |
| `python3 product/openlumind_browser/test_native_host.py` | **PASS** native host greeting/hello/control/ops roundtrip |

未重跑：`product/recon/run_all.sh`（依赖运行态网关/环境，本轮以 CI 离线口径 + Rust/npm 全量为准）。上一轮 `run_all` 全绿快照仍为 110 文件 / 488 断言 / 19 node = 507，不在本轮冒领。

## 5. 变更文件（源码/测试，不含文档）

- `product/app/gate/gate.html`
- `product/app/src-tauri/Cargo.toml`
- `product/app/src-tauri/src/files.rs`
- `product/app/src-tauri/src/lib.rs`
- `product/app/src-tauri/src/mcp.rs`
- `product/app/src-tauri/src/openlumind_browser.rs`
- `product/app/src/agent/tool-catalog.js`
- `product/app/src/main.js`
- `product/openlumind_browser/native_host.py`
- `product/openlumind_browser/test_native_host.py`
- `product/recon/browser_v3/test_roundtrip.py`
- `product/recon/deeplink2/test_deeplink2.py`
- `product/scripts/browser_ctl.py`
- `product/scripts/browser_v3_roundtrip.py`
- `product/server/prompts/tools.json`

## 6. 仍留 / 边界

1. **冻结 App 未重建**：本轮修的是源码与测试；`~/Applications/OpenLumind.app` 仍是上一轮重建包（`michael-ide` `c966da5f…` / `openlumind-brain` `e6fa1ddd…`）。要让深链/浏览器凭据修复进入安装态，需后续 `install_app.sh build && install` 并重新运行验证。
2. **真实浏览器 V3 联调未做**：离线 preflight 与 fake/native host 往返已绿；真实 Chrome + MV3 扩展 + CDP attach 的 UI/运行态验收仍待授权环境。
3. **同用户进程边界**：browser-bridge token 是共享文件凭据，不是沙箱；同用户恶意进程可读文件则仍可调用控制桥。
4. **未提交/未推送**：本轮只改工作区与文档；是否提交由用户后续明确。
5. **未触碰用户未跟踪文件**：`.mrdayone/`、`design/architecture/OpenLumind客户端本地化与联网搜索执行方案.md`、`design/status/handoff_2026-12-01_local-client-runtime.md`、`reference/open-vetta/` 保持原样。

## 7. 复现入口

```bash
# Rust
cd product/app/src-tauri
cargo check --offline
cargo test --offline --lib

# 前端
cd product/app
npm test

# 离线 recon + native host
bash product/recon/run_offline.sh
python3 product/openlumind_browser/test_native_host.py

# 浏览器 V3 离线预检（运行态链路只报告，不门禁）
python3 product/recon/browser_v3/test_browser_v3.py
```