# Symbol / module map — Mr. Day One (ai.devin.ide 0.14.31)

All names come from `strings` of the main binary (`b5ebe7e3…`), which embeds Rust source paths
(`src-tauri/src/<module>.rs`). These are source-file anchors, not runtime addresses. Confidence
"high" where a module name and its `event src-tauri/src/<f>.rs:<line>` traces both appear.

| Module (crate michael_ide_lib) | Source file | Role (hypothesis) | Confidence |
| --- | --- | --- | --- |
| ai | src-tauri/src/ai.rs | LLM turn driver / streaming | high |
| gateway_route | src-tauri/src/gateway_route.rs | Local gateway HTTP route (origin-gated, port 47821) | high |
| local_crypto | src-tauri/src/local_crypto.rs | At-rest envelope crypto for conversation/settings ("lc1:") | high |
| conversation_store | (conversation_storesrc) | SQLite conversation persistence | high |
| session_registry | src-tauri/src/session_registry.rs | Session heartbeat/registry (session_registry_beat) | high |
| browser | src-tauri/src/browser.rs | Browser tool bridge to extension/automation-server | high |
| web_process | src-tauri/src/web_process.rs | Managed web/CDP child processes | high |
| extensions | src-tauri/src/extensions.rs | Extension / MCP plugin management | high |
| mse | src-tauri/src/mse.rs | (media/stream engine) recording.michael-automation | medium |
| lsp | src-tauri/src/lsp.rs | Language server manager | high |
| debug | (debugsrc) | Debug session manager | high |
| handoff | src-tauri/src/handoff.rs | Cross-window/app handoff | high |
| knowledge | src-tauri/src/knowledge.rs | Knowledge drop / memory ingestion | high |
| store_heal | src-tauri/src/store_heal.rs | SQLite store integrity/repair | high |
| tee | src-tauri/src/tee.rs | Tee/split stream (transcript mirror) | medium |
| fd_limit | src-tauri/src/fd_limit.rs | Raise file-descriptor limits | high |
| office_addin_install::mac | src-tauri/src/office_addin_install.rs | MS Office add-in install (mac) | high |
| location::macos | (location) | CoreLocation delegate | high |
| music::mac | (music) | Now-playing observer | high |
| watcher | (watchersrc) | Filesystem watcher | high |
| terminal | (terminal) | PTY/terminal state | high |
| proxy | (proxy) | Network proxy state | medium |
| app_run | (app_run) | App launch/exit guard | high |

## automation-server (rust_automation_framework)
| Module | Evidence | Role | Confidence |
| --- | --- | --- | --- |
| browser | src/browser.rs:281..790 | chromiumoxide CDP browser control | high |
| system | src/system.rs:303..714 | macOS Accessibility (AXPress/AXChildren/keycodes) UI automation | high |
| privacy | automation-framework/src/privacy.rs | privacy/permission gating | medium |

## Embedded command/tool surface (Tauri invoke names, from strings)
browser_navigate, browser_type, browser_press, browser_switch, browser_upload, browser_watch,
browser_relay, browser_bridge, browser_pane, browser_pane_tab, browser_page, browser_instances,
browser_mirror, browser_mirror_input, browser_mirror_console, browser_console, browser_human,
browser_human_steps, browser_user_cdp, browser_user_act, headless-browser;
secret_vault_set, secret_vault_note, login_fill_code;
agent_mail_fetch, agent_mail_check, agent_wallet_pay, agent_wallet_balance;
mcp_connect_full, mcp_take_changes, mcp_pending_auth, mcp_pending_elicitation, mcp_elicit_respond, mcp_user;
conversation_session_fork, conversation_session_delete, session_memory_read, session_memory_write,
session_registry_beat, session_registry_put, model_records_export;
term_running_ids, term_revive_take, git_commit_paths, git_worktree_add, project_lint_run,
write_file_bytes, read_document, web_memory_level, webview_snapshot, webview_hide, webview_show,
static_site_open, upstream_sources, mobile_screencapture, task_run_capture, test_report_open,
ui_language_save, crash_log_append, chat_mirror_read, stream_draft_clear, draft_run_mark,
skills_write, skills_delete, live_environment, core_zone_absorb.

## OpenLumind extracted frontend / local gateway (2026-11-30)
| Anchor | Module | Name / role | Confidence | Evidence |
| --- | --- | --- | --- | --- |
| `product/app/dist/assets/main-DJf8tMan.js` string table raw index 16099 | extracted 0.14.31 main | `localAssemble.fellBack` toast key | high | decoder dump from obfuscator string array |
| `main-DJf8tMan.js` `function mve` | extracted 0.14.31 main | local assemble wrapper; calls `/api/ide/assemble` via `gatewayFetch` | high | static snippet + decoded constants |
| `main-DJf8tMan.js` `function lve` | extracted 0.14.31 main | assembles response parser; validates `messages` and `x_ide_k` | high | static snippet + decoded constants |
| `i18n-Zx_10Oc8.js` `function De(e)` | extracted 0.14.31 MSE wrapper | exemption decision; patched for `/api/ide/assemble`, `/v1/models`, `/api/models` | high | static snippet + runtime patch check |
| `product/local_brain_gateway/gateway.py` `_MSEMiddleware` | local server | unseals MSE requests, seals responses/SSE; streams SSE frames immediately | high | MSE e2e + runtime logs |
| `product/local_brain_gateway/mse_server.py` `unseal_request` | local server | reads `x-mse-q` envelope for GET/HEAD; body for POST | high | sealed GET e2e |
| `product/local_brain_gateway/models.py` | local server | custom-model registry / active model | high | CI test + API response |
| `product/recon/frontend_extract/ol_bootstrap.js` | injected pre-main script | local API/token/config/official-domain rewrite/prompt fallback | high | embedded asset check + local auth guards |
