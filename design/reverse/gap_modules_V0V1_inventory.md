# 缺口模块 V0/V1 批量清单（0.14.31 二进制命令面）

> 证据：0.14.31 二进制 `strings` 中的 `src-tauri/src/<mod>.rs` 路径 + Tauri 命令名（各命令在字符串表命中）。级别：V0 身份（模块/命令存在）。下一步各自做 V1（字段/语义）与 V2（判别实验）。

| 缺口模块 | 命令/证据（命中） | 角色（推断） | 下一步验证目标 |
|---|---|---|---|
| disk_space | `disk_free` | 磁盘空间查询 | 调 disk_free 返回各卷 total/avail/removable(见字段 total_bytes/avail_bytes/removable) |
| crash_log | `crash_log_since`,`crash_log_append` | 崩溃/错误日志追加与读取 | 追加一条→since 读回 |
| machine_status | `machine_status`,`probe_env` | 机器状态(CPU/内存/电池/热/磁盘/网络字段) | 调 machine_status 核对字段族 |
| ui_diff | `ui_diff` | UI 差异(候选/rev) | 输入前后快照比对 |
| term_tree | `term_flow`,`term_close`,`term_resize`,`term_write`,`term_attach`,`term_adopt`,`term_open`,`term_running_ids`,`term_revive_take` | 终端 PTY 树/会话管理 | open→write→resize→close；revive_take 恢复 |
| avatar_cache | `avatar_cache_fetch` | 头像缓存抓取 | fetch 一个 URL→落盘 |
| static_site | `static_site_open` | 静态站点预览 | open 本地目录起预览 |
| webview_snapshot | `webview_snapshot` | webview 快照 | 截当前 webview |
| computer_lock | `computer_lock` | 电脑锁定/隐私 | 锁/解锁状态切换 |
| setup_sync | `setup_bundle_import`,`setup_bundle_export` | 初始化配置打包/导入导出 | export→import 往返 |
| lan_transfer | `lan_fetch`,`lan_offer` | 局域网传输 | offer→fetch 传文件 |
| project_sync | `project_sync_collect`,`_describe`,`_pull`,`_push` | 工程同步(collect/pull/push) | collect 清单→push/pull |
| model_records | `model_records_export_plan`,`_import`,`_scan`,`_status`,`_export_apply`,`_undo_plan`,`_peek`,`_adopt`,`_place_memories` | 自定义模型记录导入/导出/迁移 | scan→export_plan→export_apply |
| new_window | `new_window` | 开新窗口 | 调用开窗 |
| browser_pane | `browser_pane`,`browser_pane_tab`,`browser_pane_tabs` | 浏览器面板/标签 | pane_tab 列/切 |
| session_registry | `session_registry_list/_put/_beat/_remove/_awakeuntil`,`sessionIds` | 会话登记+心跳(awakeUntil) | put→beat→list；过期清 |
| secret_vault | `secret_vault_set/_note/_delete` | 命名机密(Keychain) | 已 V2 |
| fd_limit | `fd_limit` | 启动抬升 fd 上限 | 观察 RLIMIT_NOFILE |
| keep_awake | `keep_awake` | 系统保活(防睡眠) | 调用前后 sleep 抑制状态 |
| traffic_lights | `traffic_lights` | 状态灯(忙/闲) | UI 状态同步 |
| window_geometry | `window_geometry` | 窗口几何保存/恢复 | 存→重启恢复 |
| app_icons | `app_icons` | 应用图标抓取 | 列 running_apps 图标 |
| old_copies | `old_copies` | 旧副本清理 | 枚举/删旧副本 |
| toolchains | `toolchains` | 工具链探测(brew/npm/java/python…) | 探到/缺报法 |
| clipboard_files | `clipboard_files` | 剪贴板文件复制 | 复制文件路径到剪贴板 |
| text_encoding | `text_encoding` | 文本编码探测/转换 | 检测 GBK/UTF-8 |
| image_fit | `image_fit` | 图片适配尺寸 | 给定 box 算尺寸 |
| pixel_grid | `pixel_grid` | 像素网格渲染 | 网格尺寸 |
| image_region | `image_region` | 图片区域裁剪 | 区域坐标裁剪 |
| doc_text | `doc_text` | 文档取文本 | 读 doc/pdf 文本 |
| media_tools | `media_tools` | 媒体工具(ffmpeg 等) | 探测/转码 |
| photo_search | `photo_search` | 图像检索 | 查询返回候选 |
| vision_shrink | `vision_shrink` | 视觉降采样(省 token) | 大图缩小 |
| store_heal | `store_heal` | SQLite 存储自愈 | 损坏库修复 |
| deck_pdf | `deck_print_pdf`(deck_snapshot_png) | 幻灯片导 PDF/PNG | 导出一份 |
| office_preview | `office_preview`,`read_document` | Office 预览 | 预览 docx/xlsx |

> 合计：上表 **约 35 个缺口模块**已获 V0 身份（模块存在 + 命令面），并把角色与下一步判别实验列明。V1 需逐个从二进制/运行时补字段与语义，V2 需判别实验。
