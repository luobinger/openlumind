# 2026-12-05 会话记录：0.14.31 全量技术对齐与客户端 IPC 补齐

## 背景与范围

在完整核对 `reverse-engineering/` 中 0.14.31 技术架构（前端 309 条非插件 Tauri IPC、87 个合并工具目录、MSE1 `eph` ECDSA P-384 认证、核心区与 Lockdown OS 沙箱、记忆目录与写入白名单、`automation-server` 隐私遮罩与 `app.*` RPC）后，排除明确不复刻的商业/跨设备/自动更新/钱包/邮件/LAN 项（22 条 IPC），将其余全部客户端技术架构与运行时逻辑缺口一次性补齐。

## 关键变更

1. **记忆系统与核心区 / Lockdown 沙箱（8 条 IPC + 沙箱加固）**：
   - `product/app/src-tauri/src/mcp.rs`：新增 `personal_memory_dir`（`~/.openlumind/memory`，`0700`、拒软链）、`auto_memory_dir`（`~/.openlumind/projects/<slug>/memory`）、`model_records_place_memories`。
   - `product/app/src-tauri/src/files.rs`：新增 `path_mtimes`（Unix ms 或 `-1`）、`is_allowed_app_state_path`（解析符号链接后严格白名单 `~/.openlumind/{memory,projects/<slug>/memory,plans}/*.md`），并将 `create_project_dir` 迁至 `~/OpenLumind`。
   - `product/app/src-tauri/src/core_zone.rs`：新增 `line_fingerprint`（53-bit `egt($ht)` 精确对齐）、`core_zone_realpath`、`core_zone_sync`、`core_zone_absorb`。
   - `product/app/src-tauri/src/sandbox.rs` & `tasks.rs`：新增 `SandboxOptions { no_network, core_deny }`、macOS Seatbelt / Linux `bwrap` 断网与尾部 `core_deny` 规则、`sandbox_available`，并在要求隔离但不可用时 fail-closed 拒绝执行。
2. **全量客户端 IPC 补齐（91 条，总注册 474 条，309 条前端 IPC 中 287/287 范围内全部覆盖）**：
   - 终端与 Shell（9）：`term_adopt`、`term_attach`、`term_cwd`、`term_flow`、`term_foreground_ids`、`term_retag`、`term_revive_take`、`shell_capabilities`、`task_cancel_stale_captures`。
   - Git 与 Worktree（11）：`git_toplevel`、`git_stage_paths`、`git_commit_paths`、`git_fetch_incoming`、`git_archaeology`、`git_kept_worktrees`、`git_worktree_info`、`git_worktree_open`、`git_worktree_reopen`、`git_worktree_finish`、`git_worktree_stale`。
   - 文件/废纸篓/本地端口（7）：`trash_path`、`restore_trashed`、`find_files_scan`、`grant_read_path`（独立只读白名单）、`text_file_encoding`、`clipboard_file_paths`、`local_port_in_use`。
   - 加密/机密/LSP/深链/系统（13）：`local_crypto_key_lost`、`confidential_set_mode`、`confidential_set_company_hosts`、`confidential_verify`、`gateway_route`、`deep_link_focus`、`deep_link_take`、`open_privacy_settings`、`teach_self_pid`、`system_installed_apps`、`system_run_applescript`、`lsp_server_status`、`lsp_install`。
   - SSH / Login Vault / 浏览器桥接 / 媒体与工具（51）：新增 `ssh.rs`（7）、`login_vault.rs`（7，含纯 Rust RFC 6238 TOTP）、`browser_parity.rs`（16，含 `browser_set_blocked_sites` 与权限检查）、`media_tools.rs`（21，含 `skills_fetch_file`、`mdo_pack`/`mdo_unpack`、`transform_image`、`static_site_open`、`workflow_frame_*`、`run_ffmpeg` 等）。
   - 同步扩展 `product/release/frontend/test_ipc_command_parity.py` 守卫全部新增命令族。
3. **MSE1 `eph` ECDSA P-384 双向认证与本地网关 0.14.31 工具目录**：
   - `product/app/src-tauri/src/mse.rs` + `product/local_brain_gateway/mse_server.py`：实现 `"MSE-EPH-v1" || 0x00 || eph_spki || int64_be(exp)` ECDSA P-384 / SHA-384 签名签发与校验，支持 `eph` 临时密钥轮换与静态密钥双路径兼容。
   - `product/server/prompts/tools_01431.json` + `product/local_brain_gateway/brain.py`：在保持 `tools.json`（144）与 `/health` 契约不变的前提下，引入 87 工具合并目录作为查找回退，支持 `x-ide-loadable` 延迟加载提示与 0.14.31 变更工具模式门控。
4. **品牌与凭据隔离**：
   - `secret_vault.rs` 钥匙串服务名改为 `"OpenLumind 密钥库"` 并补齐 `hint` 字段；`tauri.conf.json` 替换掉遗留的外部 minisign 公钥为 OpenLumind 本地禁用更新专用占位公钥（`endpoints: []`）。
5. **`automation-server` 侧车升级**：
   - `product/app/automation-framework/src/privacy.rs` + `vision.rs` + `rpc.rs`：新增 `privacy.check`、敏感应用窗口自动截屏遮罩（1Password / Keychain / 微信 / Slack / 邮件 / 钱包等）、`app.{windows,capture,click,type,scroll,drag,find,menu,bring_to_current_space}` 及 `screen.{ocr(macOS Vision),pixels,template}`。

## 验证结果

- `cargo test --locked --lib`（`product/app/src-tauri`）：**715 passed, 0 failed, 19 ignored**
- `cargo test --locked --lib`（`product/app/automation-framework`）：**94 passed, 0 failed, 13 ignored**
- `npm test`（`product/app`）：**3,979 passed, 0 failed**
- `bash product/recon/run_offline.sh`：**99 files, 422 python assertions, node 19, combined 441 — ALL GREEN**
- `python3 product/release/frontend/test_ipc_command_parity.py`：**4/4 passed**
- `bash product/scripts/install_app.sh build && install && verify`：全部通过
  - 已装 `~/Applications/OpenLumind.app`（`ai.openlumind`，签名权威 `Lumind Local Signing`）
  - 主二进制 `lumind-ide` SHA-256：`89e1237ccbf36021049e33b108f8144515623595f298b116e20667b5619a233c`（`89e1237c…`）
  - `openlumind-brain --check-resources`：`{"bundled_skills": 89, "files": 1517, "knowledge_chunks": 2046, "tools": 144, "tools_v2": 142}`
  - 回滚点：`OpenLumind.app.bak-20261205-193308`
