# 复刻能力覆盖矩阵（由 recount.py 从证据生成，勿手改）

> 级别：V3 端到端有证据 / V2 有守卫测试或同名重建文件 / V1 仅有源码或名称命中 / CAP 永久封顶（单列，不计入分母）/ ??? 无证据。

| 覆盖 | 数量 |
|---|---|
| V3 | 6 |
| V2 | 108 |
| V1 | 0 |
| CAP | 11 |
| ??? | 0 |

- 模块总数：**125**
- 计入分母：**114**（排除 CAP）
- 加权等价度：**85.8%**（V3=1.0 / V2=0.85 / V1=0.5）

| 模块 | 级别 | 证据 |
|---|---|---|
| conversation_store | V3 | `recon/store2/store2.py` |
| gateway_route | V3 | `recon/localapi2/test_local_api_shapes.py` |
| handoff | V3 | `recon/handoff/handoff.py` |
| local_crypto | V3 | `local_brain_gateway/test_lc1.py` |
| mse | V3 | `recon/mse/test_mse_gateway_get.py` |
| protocol | V3 | `recon/protocol/test_protocol_real.py` |
| accessibility | V2 | `recon/desktop2/test_desktop2.py` |
| account_inventory | V2 | `recon/sync2/test_sync2.py` |
| agent_github | V2 | `recon/gap_v2batch/test_custom_models.py` |
| ai | V2 | `recon/final2/test_final2.py` |
| app_icons | V2 | `recon/desktop2/test_desktop2.py` |
| app_run | V2 | `recon/app_run/test_app_run.py` |
| archive | V2 | `recon/archive/archive_pathsafe.py` |
| assembly_frame | V2 | `recon/final2/test_final2.py` |
| async_start | V2 | `recon/guard2/test_guard2.py` |
| automation | V2 | `recon/desktop2/test_desktop2.py` |
| avatar_cache | V2 | `recon/avatar_cache/test_avatar_cache.py` |
| body_delta | V2 | `recon/desktop2/test_desktop2.py` |
| browser | V2 | `recon/browser_ext/test_openlumind_native_host.py` |
| browser_bridge | V2 | `recon/browser_ext/test_openlumind_native_host.py` |
| browser_ext | V2 | `recon/browser_ext/test_openlumind_native_host.py` |
| browser_human | V2 | `recon/browser_ext/test_openlumind_native_host.py` |
| browser_mirror | V2 | `recon/browser_ext/test_openlumind_native_host.py` |
| browser_pane | V2 | `recon/browser_ext/test_openlumind_native_host.py` |
| browser_relay | V2 | `recon/browser_ext/test_openlumind_native_host.py` |
| browser_upload | V2 | `recon/browser_ext/test_openlumind_native_host.py` |
| browser_user_cdp | V2 | `recon/browser_ext/test_openlumind_native_host.py` |
| browser_watch | V2 | `recon/browser_ext/test_openlumind_native_host.py` |
| bundled_mcp | V2 | `recon/assist2/test_assist2.py` |
| bundled_skills | V2 | `recon/assist2/test_assist2.py` |
| capture | V2 | `recon/capture/test_capture_util.py` |
| chat_mirror | V2 | `recon/mirror2/test_mirror2.py` |
| chat_replay | V2 | `recon/mirror2/test_mirror2.py` |
| clipboard_files | V2 | `recon/clipboard/test_clipboard_files.py` |
| computer_lock | V2 | `recon/computer_lock2/computer_lock.py` |
| core_zone | V2 | `recon/guard2/test_guard2.py` |
| crash_log | V2 | `recon/crash_log/test_crash_log.py` |
| db | V2 | `recon/db/db_sql.py` |
| debug | V2 | `recon/misc2/test_misc2.py` |
| deck_pdf | V2 | `recon/media2/test_media2.py` |
| deep_links | V2 | `recon/deeplink2/test_deeplink2.py` |
| disk_space | V2 | `recon/sysinfo/test_disk_space.py` |
| doc_text | V2 | `recon/media2/test_media2.py` |
| extensions | V2 | `recon/assist2/test_assist2.py` |
| fd_limit | V2 | `recon/sysinfo/test_disk_space.py` |
| files | V2 | `recon/misc2/test_misc2.py` |
| firefox_bidi | V2 | `recon/remote2/test_remote2.py` |
| game | V2 | `recon/misc2/test_misc2.py` |
| game_assets | V2 | `recon/misc2/test_misc2.py` |
| git | V2 | `recon/git/test_git_log.py` |
| git_remote | V2 | `recon/git3/test_git3.py` |
| image_clipboard | V2 | `recon/assist2/test_assist2.py` |
| image_fit | V2 | `recon/geometry/test_geometry.py` |
| image_location | V2 | `recon/media2/test_media2.py` |
| image_region | V2 | `recon/media2/test_media2.py` |
| keep_awake | V2 | `recon/sysinfo/test_disk_space.py` |
| knowledge | V2 | `recon/final2/test_final2.py` |
| lan_transfer | V2 | `recon/sync2/test_sync2.py` |
| lib | V2 | `recon/misc2/test_misc2.py` |
| lint | V2 | `recon/misc2/test_misc2.py` |
| live_coalesce | V2 | `recon/gap_t2/test_gap_t2.py` |
| local_discovery | V2 | `recon/remote2/test_remote2.py` |
| location | V2 | `recon/misc2/test_misc2.py` |
| login_codes | V2 | `recon/guard2/test_guard2.py` |
| login_vault | V2 | `recon/guard2/test_guard2.py` |
| lsp | V2 | `recon/assist2/test_assist2.py` |
| lsp_install | V2 | `recon/assist2/test_assist2.py` |
| mac_quit | V2 | `recon/misc2/test_misc2.py` |
| machine_status | V2 | `recon/sysinfo/test_disk_space.py` |
| mcp | V2 | `recon/assist2/test_assist2.py` |
| mcp_oauth | V2 | `recon/assist2/test_assist2.py` |
| media_tools | V2 | `recon/media2/test_media2.py` |
| model_records | V2 | `recon/sync2/test_sync2.py` |
| music | V2 | `recon/media2/test_media2.py` |
| net | V2 | `recon/net/net_misc.py` |
| new_window | V2 | `recon/desktop2/test_desktop2.py` |
| office_addin_install | V2 | `recon/media2/test_media2.py` |
| office_preview | V2 | `recon/media2/test_media2.py` |
| old_copies | V2 | `recon/desktop2/test_desktop2.py` |
| photo_search | V2 | `recon/media2/test_media2.py` |
| pixel_grid | V2 | `recon/media2/test_media2.py` |
| process_util | V2 | `recon/desktop2/test_desktop2.py` |
| project_sync | V2 | `recon/sync2/test_sync2.py` |
| proxy | V2 | `recon/proxy/test_proxy_util.py` |
| proxy_windows | V2 | `recon/proxy/test_proxy_util.py` |
| public_data | V2 | `recon/misc2/test_misc2.py` |
| repos | V2 | `recon/repos/test_repos.py` |
| safari | V2 | `recon/remote2/test_remote2.py` |
| sandbox | V2 | `recon/desktop2/test_desktop2.py` |
| secret_vault | V2 | `recon/secret_vault/secret_vault.py` |
| session_registry | V2 | `recon/store2/test_store2.py` |
| setup_sync | V2 | `recon/sync2/test_sync2.py` |
| shell_snapshot | V2 | `recon/sysinfo/test_disk_space.py` |
| ssh | V2 | `recon/remote2/test_remote2.py` |
| static_site | V2 | `recon/static_site/static_site.py` |
| store_heal | V2 | `recon/store_heal/test_store_heal.py` |
| stream_draft | V2 | `recon/stream_draft/stream_draft.py` |
| sysctl | V2 | `recon/sysinfo/test_disk_space.py` |
| tabular | V2 | `recon/tabular/tabular.py` |
| tasks | V2 | `recon/desktop2/test_desktop2.py` |
| term_tree | V2 | `recon/desktop2/test_desktop2.py` |
| terminal | V2 | `recon/desktop2/test_desktop2.py` |
| text_encoding | V2 | `recon/text_encoding/text_encoding.py` |
| toolchains | V2 | `recon/desktop2/test_desktop2.py` |
| traffic_lights | V2 | `recon/desktop2/test_desktop2.py` |
| ui_clone | V2 | `recon/ui_clone2/ui_clone.py` |
| ui_language | V2 | `recon/deeplink2/test_deeplink2.py` |
| update_prepare | V2 | `recon/sync2/test_sync2.py` |
| vision_shrink | V2 | `recon/media2/test_media2.py` |
| watcher | V2 | `recon/misc2/test_misc2.py` |
| web_process | V2 | `recon/misc2/test_misc2.py` |
| web_scaffold | V2 | `recon/web_scaffold2/web_scaffold.py` |
| webview_snapshot | V2 | `recon/desktop2/test_desktop2.py` |
| window_geometry | V2 | `recon/geometry/test_geometry.py` |
| agent_mail | CAP | `cloud：邮件通道在服务端；本机以桩替代` |
| agent_pay | CAP | `cloud：支付语义在 mrday.one 服务端；本机以桩替代，按口径单列` |
| agent_wallet | CAP | `cloud：钱包/余额语义在服务端；本机以桩替代` |
| chat_dialect | CAP | `cloud：对话方言/模型侧行为由云端决定` |
| mid_system | CAP | `cloud：中转站市场语义在服务端` |
| mobile | CAP | `environment：本机无 Xcode/模拟器，按指示暂缓` |
| mobile_album | CAP | `environment：iOS 相册` |
| mobile_helper | CAP | `environment：iOS 助手进程` |
| mobile_ios | CAP | `environment：iOS 真机路径` |
| tee | CAP | `hardware：依赖 SGX/TEE（0.14.7 源码里没有实现可移植）` |
| upstream_shape | CAP | `cloud：上游响应形状由云端模型决定` |
