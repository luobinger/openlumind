# Milestone Session Log — 安全审计第一批六项高优先级缺陷修复（2026-12-07）

- **日期**：2026-12-07
- **类型**：代码与安全边界加固
- **安装状态**：本轮修复已随 2026-12-07 11:33 的覆盖安装进入 `~/Applications/OpenLumind.app`（`lumind-ide` `31d46a95…`，回滚点 `OpenLumind.app.bak-20261207-113324`）。安装前的已装基线是 `34a2510c…`。细节见 [提示词补齐与覆盖安装日志](session_log_2026-12-07_提示词补齐与旧文件归档.md)。

## 1. 本轮落地的 6 项安全修复（对应审计报告 §2.1/2.2/2.3/2.4/2.6/2.7）

1. **2.1 只读路径拦截敏感 HOME 子目录**（[files.rs](../../product/app/src-tauri/src/files.rs)）：
   - 在 `require_inside_workspace` 中位于 `is_allowed_app_state_path` 之后、`has_safe_prefix` 与 `ALLOWED_ROOTS`（含 `HOME`）之前统一调用 `blocked_home_subpath(&resolved)`，对 `.ssh` / `.gnupg` / `.aws` / `.openlumind`（白名单外）/ `Library/LaunchAgents` / `Library/Application Support/ai.openlumind` 同时阻断读写。
   - 同步在 `list_project_files`、`find_files_scan`、`search_in_project` 递归遍历中剪枝 `blocked_home_subpath`，防止从 `~` 发起检索时扫入敏感目录；保留普通 `HOME` 只读与 `~/.openlumind/{memory,plans}/*.md` 读写白名单。
2. **2.2 网关拒绝公网明文 HTTP 上游**（[models.py](../../product/local_brain_gateway/models.py)、[gateway.py](../../product/local_brain_gateway/gateway.py)）：
   - `validate_upstream_base` 在 `https_only=False` 时仅允许 loopback、RFC1918 私网、CGNAT（`100.64/10`）、IPv6 ULA 及未解析时的 `.local`/单标签本地域名使用 `http://`；公网域名与公网 IP 字面量走明文 `http://` 一律拒绝。
   - `_resolve_route` 读取已持久化 `upstreamBase` 前补一次 `validate_upstream_base` 校验，拦截存量公网明文 HTTP 配置。
3. **2.3 内置浏览器 URL 校验改为 fail-closed**（[embedded_browser.rs](../../product/app/src-tauri/src/embedded_browser.rs)、[net_guard.rs](../../product/app/src-tauri/src/net_guard.rs)）：
   - 删除 `validate_embedded_url` 中与 `net_guard` 报错文案失配的中文子串白名单，任何解析失败或被拦 IP 一律返回 `Err`。
   - `net_guard` 新增 `validate_blocking_timeout`，`WebviewBuilder::on_navigation` 通过 `validate_embedded_navigation` 对域名做 1.5s 有界阻塞解析复核。
4. **2.4 会话加密失败不再静默回落明文**（[conversation_store.rs](../../product/app/src-tauri/src/conversation_store.rs)、[local_crypto.rs](../../product/app/src-tauri/src/local_crypto.rs)、[lib.rs](../../product/app/src-tauri/src/lib.rs)、[ol_bootstrap.js](../../product/release/frontend/ol_bootstrap.js)）：
   - `seal_field` 改为返回 `Result<String, String>` 并直接调用 `local_crypto::seal`（移除 `unwrap_or_else(|_| plaintext)` 与未初始化明文分支），传播到全部会话/事件/分块/快照写入点。
   - `local_crypto` 记录启动初始化失败 `local_crypto_init_error` 并在 `lib.rs` 发送 `local-crypto-init-failed` 事件；`ol_bootstrap.js` 启动时显式弹窗提示用户。
5. **2.6 Agent PTY 沙箱状态透传与告警**（[terminal.rs](../../product/app/src-tauri/src/terminal.rs)、[patch_security_gates.py](../../product/release/frontend/patch_security_gates.py)、[main.js](../../product/app/src/main.js)）：
   - `build_pty_command` 返回 `(CommandBuilder, &'static str)`；新增 `TermEvent::Sandbox { sandbox, requested, sandboxBroken }`，在 `term_open`、`term_attach` 及 reader 退出检测到 `is_sandbox_broken` 时向前端发送状态。
   - 发布包 `dist`（`patch_security_gates.py` 扩展至 14 条锚点）与 `src/main.js` 据实渲染页签 `[无沙箱]`/`[沙箱异常]` 标签、弹一次性 Toast，并在 `termtask` 结果前附加 `[SANDBOX_NONE]`/`[SANDBOX_BROKEN]`。
6. **2.7 迁移完成后清理明文 `.bak`**（[models.py](../../product/local_brain_gateway/models.py)）：
   - `_backup()` 返回备份文件路径，`_migrate()` 在 `_save(migrated)` 成功后立即 `os.unlink(backup)`；若保存失败仍保留备份与回滚凭据。

## 2. 本轮实测结果（第一批 + 第二批收口）

- `bash product/scripts/prepare_dist.sh && bash product/scripts/prepare_dist.sh --check`：**OK**（`test_security_gates.py` 5/5 passed，含 `.openlumind-extracted` 基线快照校验）
- `bash product/recon/run_offline.sh`：**106 files, 628/628 python assertions, node 19, combined 647/647 — ALL GREEN**（含 `test_brain.py` 135/135、`test_model_credentials.py` 20/20、`test_bootstrap.py` 7/7、`test_prepare.py` 10/10）
- `cd product/app && node --test test/prompt-injection-e2e.test.mjs`：**1/1 passed**（整套 `npm test` 首轮 3983/3983 通过；第二批期间并行会话向 `src/main.js` `_mapToolCall` 与 `tool-icons.js` 合入 `tool_parity` 改动导致 `strict-list-reconcile` / `tool-icons-coverage` 暂报 4 项待对方收口）
- `cd product/app/src-tauri && cargo test --locked --lib`：**748 passed, 0 failed, 19 ignored**（含 `tasks.rs` 4 条 `capture_*` 与 `files.rs` 1 条 HOME 写测试的嵌套沙箱探测跳过）
- `cd product/app/automation-framework && cargo test --locked --lib`：**94 passed, 0 failed, 13 ignored**

## 3. 第二批补强内容（2.5 + 3.1~3.5 + §4 + §5）

- **2.5 / 3.3 / 3.4 / 3.5 门禁去假绿**：[test_schema_and_redos.py](../../product/recon/runtime_auth/test_schema_and_redos.py) 缺依赖必红；[test_decode.py](../../product/recon/stringtab2/test_decode.py)、[test_audit.py](../../product/recon/endpoints2/test_audit.py)、[test_cross_layer_contracts.py](../../product/recon/contracts/test_cross_layer_contracts.py) 与 [decode_client_strings.py](../../product/scripts/decode_client_strings.py)、[audit_client_endpoints.py](../../product/scripts/audit_client_endpoints.py) 支持 `OPENLUMIND_DIST` 且缺 `dist` 时默认报错（仅显式 `OPENLUMIND_OFFLINE_ALLOW_SHRINK=1` 时跳过且不计入 `passed`）；[run_offline.sh](../../product/recon/run_offline.sh) `--list` 与实跑共用 `list_offline_files`；[frontend_snapshot.py](../../product/release/frontend_snapshot.py) 新增 `verify` 并在 [prepare_dist.sh](../../product/scripts/prepare_dist.sh) `--check` 校验 `.openlumind-extracted`。
- **3.1 / 3.2 测试修复**：[tasks.rs](../../product/app/src-tauri/src/tasks.rs) 抽取 `seatbelt_apply_works` 复用给 4 条 `capture_*` 用例，[files.rs](../../product/app/src-tauri/src/files.rs) `creating_a_project_binds_it_as_a_workspace_root` 在 HOME 不可写时 `SKIP`；[prompt-injection-e2e.test.mjs](../../product/app/test/prompt-injection-e2e.test.mjs) 接入 `_l0MessagesWithSkills` 真实出站消息装配验证。
- **§4 文档对齐**：更新根 [README.md](../../README.md)、[design/development/README.md](../development/README.md)、[发布与回滚清单.md](../ops/发布与回滚清单.md)、[交付说明_OpenLumind.md](../ops/交付说明_OpenLumind.md)、[07_分支提交与交付流程.md](../development/07_分支提交与交付流程.md)、[08_安全边界与凭据.md](../development/08_安全边界与凭据.md) 与 [构建与运行状态.md](构建与运行状态.md)。
- **§5 未确认项核查与加固**：确认 `ol_model_store.js` 在 `main-*.js` 模块顶层即完成 `wrap()`（`attached=true`）且 `xAn` 全量写回；确认 `mcp.rs` 的仓库 `.mcp.json` 受工作区信任 + 逐条确认拦截；[gateway.py](../../product/local_brain_gateway/gateway.py) 对对话 `httpx.AsyncClient` 显式加 `follow_redirects=False`；[ol_bootstrap.js](../../product/release/frontend/ol_bootstrap.js) 拦截非本机 `fetch` / `http_request` 正文夹带运行时令牌。
