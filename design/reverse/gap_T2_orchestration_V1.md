# T2 编排类缺口 V1（静态命令/参数清单）

> 证据：0.14.31 二进制命令名命中（`grep -aoc`+变体扫描）。级别 V1=静态（模块/命令面/角色可解释）。这些模块多为 OS/网络/设备编排，离线无纯核心，V2/V3 需运行态联调（验证目标已列）。

| 模块 | 命令/证据（命中） | 角色 | 验证目标 |
|---|---|---|---|
| ssh | `ssh_open`,`ssh_config_read`,`ssh_key_files`,`ssh_public_keys`,`ssh_probe`,`ssh_secret_set/delete`,`ssh_secret_types` | 远程 SSH：连接/密钥/机密/探测 | V2：连接回显、密钥注入、secret 增删 |
| web_process | `web_process` | 管理 web/CDP 子进程 | V2：起/停 web 进程与端口 |
| mid_system | `mid_system` | 中间系统提示装配（格式塑造，依赖内部协议） | V1 身份；V2 需对照 prompt |
| chat_dialect | `chat_dialect` | 对话方言/消息形态转换 | V2：方言往返 |
| upstream_shape | `upstream_shape` | 上游响应形态归一 | V2：多上游形态→统一 |
| mcp（含 bundled_mcp/mcp_oauth） | `mcp_connect_full`,`mcp_pending_auth`,`mcp_take_changes`,`mcp_pending_elicitation`,`mcp_elicit_respond`,`mcp_server`,`mcp_server_log`,`mcp_rediscover`,`mcp_cancel`,`mcp_disconnect`,`mcp_status`,`mcp_get_prompt`,`mcp_read_resource`,`mcp_call_full`,`mcp_save_user_config`,`mcp_oauth` | MCP 插件：连接/OAuth/工具调用/资源 | V2：连一个 MCP server、列/调工具 |
| mobile / mobile_ios | `mobile_adb`,`mobile_screencapture`,`mobile_album`,`mobile_helper`,`mobile_helper_push`,`mobile_emulator_start`,`mobile_emulator_status`,`mobile_sdk`,`mobile_xcode`,`mobile_sim_screenshot`,`mobile_simctl`,`mobile_sim_crashes`,`mobile_ios` | 移动设备：ADB/simctl/截图/相册/推送 | V2：列设备、截图、装/推 |
| office_addin_install / office_preview / deck_pdf | `office_addin_install`,`office_preview`,`read_document`,`deck_snapshot_png`,`deck_print_pdf` | Office 加载项/预览、幻灯片导 PDF/PNG | V2：安装加载项、预览 docx、导 deck |
| git_remote | `git_remote_access`,`git_clone`,`git_fetch_incoming` | 远程仓库访问/克隆/取回 | V2：clone/fetch 往返 |
| login_vault / login_codes | `login_fill_code`,`login_codes`,`LOGIN_KEYCHAIN:` | 登录码/登录库 | V2：填充登录码→Keychain |
| bundled_skills | `skills_write`,`skills_delete`,`skills_write_file` | 内置/用户技能读写 | V2：写/删技能→落盘 |
| browser_mirror / browser_watch / browser_upload | `browser_mirror`,`browser_mirror_input`,`browser_mirror_console`,`browser_mirror_available`,`browser_watch`,`browser_upload_file` | 浏览器镜像/观测/上传 | V2：镜像 tab、注入输入、上传 |
| lsp_install | `lsp_install`,`lsp_list`,`lsp_stop`,`lsp_send`,`lsp_available` | LSP 安装/管理 | V2：装一个 LSP、发请求 |
| music | `music_now` | 正在播放观察(Now Playing) | V2：读当前曲目 |

- 说明：`ssh_secret_*` 与 `login_vault` 涉及 Keychain（secret_vault 已 V2 提供同族能力，可复用）；`mcp` 命令面最广（连接/鉴权/工具/资源/日志）。
- 下一步（①运行态）：优先做 **protocol V3 的本地 mock 上游端到端**（离线可控）、machine_status 全字段（osascript 需权限）、browser 真实 Chrome 联调；以上模块的 V2 需设备/服务。
