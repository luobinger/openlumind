# v0.4.14 → v0.14.31 版本时间线（二进制模块面）

## 版本曲线（每版模块数 / 新增模块）

| 版本 | 模块数 | 新增模块 |
|---|---|---|
| v0.4.14 | 38 | accessibility, ai, archive, auth, automation, browser, capture, conversation_store, db, debug, extensions, files, game, game_assets, git, handoff, image_location, knowledge, lib, local_discovery, location, lsp, marketplace, mcp, net, process_util, protocol, proxy, public_data, qr, repos, sysctl, tabular, tasks, terminal, ui_clone, watcher, web_scaffold |
| v0.14.6 | 37 | — |
| v0.14.7 | 47 | assembly_files, assembly_frame, browser_ext, browser_watch, firefox_bidi, local_crypto, mse, office_xlsx, safari, stream_draft, user_browser |
| v0.14.8 | 48 | tee |
| v0.14.9 | 48 | — |
| v0.14.10 | 51 | bundled_skills, deep_links, ui_language |
| v0.14.11 | 52 | model_records |
| v0.14.12 | 60 | browser_bridge, browser_relay, browser_user_cdp, bundled_mcp, mcp_oauth, mobile, mobile_ios, session_registry, term_tree, traffic_lights |
| v0.14.13 | 61 | gateway_route |
| v0.14.14 | 62 | chat_replay |
| v0.14.15 | 62 | — |
| v0.14.16 | 63 | photo_search |
| v0.14.17 | 66 | keep_awake, live_coalesce, lsp_install |
| v0.14.18 | 71 | chat_dialect, mid_system, ssh, upstream_shape, web_process |
| v0.14.19 | 76 | crash_log, deck_pdf, disk_space, git_remote, office_preview, sandbox |
| v0.14.20 | 76 | — |
| v0.14.21 | 80 | avatar_cache, body_delta, browser_human, office_addin_install |
| v0.14.22 | 81 | lint |
| v0.14.23 | 82 | music |
| v0.14.24 | 83 | chat_mirror |
| v0.14.25 | 86 | browser_mirror, static_site, webview_snapshot |
| v0.14.26 | 91 | browser_upload, login_codes, login_vault, mobile_album, vision_shrink |
| v0.14.27 | 96 | core_zone, image_fit, mac_quit, pixel_grid, secret_vault |
| v0.14.28 | 101 | app_run, image_region, proxy_windows, text_encoding, update_prepare |
| v0.14.29 | 109 | app_icons, doc_text, image_clipboard, media_tools, old_copies, store_heal, toolchains, window_geometry |
| v0.14.30 | 117 | clipboard_files, computer_lock, fd_limit, lan_transfer, machine_status, mobile_helper, project_sync, setup_sync |
| v0.14.31 | 125 | account_inventory, agent_github, agent_mail, agent_pay, agent_wallet, async_start, browser_pane, new_window, shell_snapshot |

## 关键模块首次出现版本

| 模块 | 首次出现 |
|---|---|
| local_crypto | 0.14.7 |
| gateway_route | 0.14.13 |
| secret_vault | 0.14.27 |
| agent_wallet | 0.14.31 |
| agent_mail | 0.14.31 |
| agent_pay | 0.14.31 |
| agent_github | 0.14.31 |
| browser_ext | 0.14.7 |
| browser_bridge | 0.14.12 |
| browser_user_cdp | 0.14.12 |
| session_registry | 0.14.12 |
| store_heal | 0.14.29 |
| web_process | 0.14.18 |
| mobile | 0.14.12 |
| bundled_skills | 0.14.10 |
| office_addin_install | 0.14.21 |
| mse | 0.14.7 |
| music | 0.14.23 |
| fd_limit | 0.14.30 |
| tee | 0.14.8 |
| login_vault | 0.14.26 |
| mcp_oauth | 0.14.12 |
| model_records | 0.14.11 |
| chat_mirror | 0.14.24 |
| project_sync | 0.14.30 |
| update_prepare | 0.14.28 |
| ui_language | 0.14.10 |
| deck_pdf | 0.14.19 |
| office_preview | 0.14.19 |
| vision_shrink | 0.14.26 |
| computer_lock | 0.14.30 |
| ui_clone | 0.4.14 |
| handoff | 0.4.14 |
| conversation_store | 0.4.14 |
| auth | 0.4.14 |
| marketplace | 0.4.14 |
## 关键拐点（读法）
- **v0.14.7**：`local_crypto`(落盘加密) + `browser_ext`(浏览器扩展) + `mse`(加密传输) —— 安全/接管/传输三件套同版出现。
- **v0.14.10**：`bundled_skills`(技能本地打包) + `ui_language`(i18n)。
- **v0.14.12**（+8，单步最大扩张之一）：`browser_bridge`/`browser_user_cdp`/`browser_relay`(接管用户真浏览器 CDP) + `session_registry` + `mobile`/`mobile_ios` + `mcp_oauth` + `bundled_mcp` + `term_tree` + `traffic_lights`。
- **v0.14.13**：`gateway_route`(本地网关/handoff 路由)。
- **v0.14.19~0.14.21**：Office 套件(`deck_pdf`/`office_preview`/`office_addin_install`)、`sandbox`、`browser_human`。
- **v0.14.26~0.14.27**：`login_vault`、`vision_shrink`、`secret_vault`(密钥库)。
- **v0.14.29~0.14.30**：`store_heal`、`computer_lock`/`machine_status`/`disk_space`、`project_sync`/`setup_sync`/`lan_transfer`、`fd_limit`、`clipboard_files`。
- **v0.14.31**（+9）：`agent_wallet`/`agent_mail`/`agent_pay`/`agent_github`(钱包/邮件/支付/GitHub) + `account_inventory` + `shell_snapshot` + `browser_pane`/`new_window`/`async_start` —— 金融与账号能力在最后一版才加。

## 度量口径说明
- 指标 = 发布二进制 `strings` 里 `src-tauri/src/*.rs` 路径（有 tracing span 才会留）。对 0.4.14 只测到 38（源码实有 50），故**绝对数偏低约 20-25%**；但"某模块在某版首次出现"是可靠的相对信号（出现即证明存在）。
- 未以路径字符串出现的 `cleanup/human_input/permissions/design_canvas` 等属度量缺口（0.4.14 源码里确有），非"不存在"。
- 每版二进制 SHA256(前16) 存于 `timeline.json` 的 curve[].sha，可作版本指纹。
