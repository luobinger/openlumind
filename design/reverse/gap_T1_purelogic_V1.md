# T1 缺口「手写/纯逻辑」批量 V1（+ 纯逻辑重建）

> 证据：0.14.31 二进制模块路径 `src-tauri/src/<mod>.rs` 与命令名命中。级别：V1=静态（模块/命令/角色/关键常量可解释）。带 `product/recon/gap_t1/gap_t1.py` 者为**纯逻辑重建**（语义从角色推断，测试验证重建自身规格；非字节级等价，故标 V1 静态 + 重建，而非 V3）。

## 本批（含纯逻辑重建 + 测试）

| 模块 | 证据(命令/路径) | 行为（推断） | 重建物 | 验证目标 |
|---|---|---|---|---|
| image_region | `image_region` | 按矩形裁剪图片，请求矩形需**钳到图像边界、最小 1px** | `clamp_region` | V2：大图+越界区域→输出在界内且≥1；V3：与原图裁剪像素一致 |
| pixel_grid | `pixel_grid` | 生成网格线坐标/单元格数 | `grid_coords/grid_cells` | V2：给定长/步长得线序列与格数 |
| old_copies | `old_copies` | 识别旧副本（`copy`/`(n)`/`副本`/`_old`/`.bak`/`~`）以便清理 | `is_old_copy` | V2：各类旧副本命中、正常文件不误伤 |
| body_delta | `body_delta` | 两版 body 的**浅层 delta**（added/removed/changed） | `diff` | V2：增删改分别归类 |
| toolchains | `toolchains` | 从可用命令探测语言/工具链（node/python/cargo/go/java/ruby/php/dotnet…） | `toolchains` | V2：可用集→语言列表 |
| traffic_lights | `traffic_lights` | 状态→灯色：idle/done→green，running→amber，error→red，其它→grey | `light_for` | V2：状态映射 |
| doc_text | `doc_text` | 按扩展名选文档抽取器（pdf/docx/xlsx/pptx/odf/text/html/rtf/epub） | `extractor_for` | V2：扩展→抽取器，未知→None |

- 测试：`product/recon/gap_t1/test_gap_t1.py` **7/7 通过**。

## 已在前几轮完成的同批纯逻辑（参考）
- text_encoding ✅V2（BOM/UTF-8/GBK/binary）；image_fit、window_geometry 重建 V2；app_run 重建 V2；fd_limit ✅V2；crash_log ✅V2；disk_space ✅V2；machine_status/keep_awake ✅V2。

## 下一批（待做 V1）
`ui_diff`、`webview_snapshot`、`new_window`、`browser_pane`、`static_site`(已V2)、`setup_sync`、`lan_transfer`、`project_sync`、`model_records`——多为命令编排/OS 相关，V1 需从二进制补命令参数与错误串；纯逻辑部分再逐个重建。

## 第二批 T1（含纯逻辑重建 + 测试）

| 模块 | 证据(命令) | 行为（推断） | 重建物 | 验证目标 |
|---|---|---|---|---|
| project_sync | `project_sync_collect/describe/pull/push` | 收集工程清单(rel→sha256/size)、描述汇总、push/pull | `collect_manifest/describe` | V2：清单 hash/大小正确、describe 计数与总字节；V3：push/pull 内容一致 |
| lan_transfer | `lan_offer`,`lan_fetch` | 局域网配对码 + 分块传输 | `pairing_code/chunk_ranges` | V2：6 位码确定性、分块边界；V3：offer→fetch 实际传文件 |
| ui_diff | `ui_diff` | 两版 UI 节点浅层 diff（added/removed/changed） | `diff_nodes` | V2：增删改归类 |
| model_records | `model_records_export_plan/import/scan/status`(+apply/undo/peek/adopt/place_memories) | 扫描本地模型记录、导出计划 diff | `scan_records/plan_export` | V2：scan 读 id/model、plan 增删保 |
| setup_sync | `setup_bundle_import/export` | 配置包清单/校验 | `bundle_manifest` | V2：清单 sha256/size |
| webview_snapshot | `webview_snapshot` | 截当前 webview（OS/渲染） | —（V1 身份） | V2：调用得图（需运行环境） |
| new_window | `new_window` | 开新窗口（UI） | —（V1 身份） | V2：调用开窗 |
| browser_pane | `browser_pane/browser_pane_tab/browser_pane_tabs` | 浏览器面板/标签（依赖扩展+应用） | —（V1 身份） | V2：列/切标签 |

- 测试：`product/recon/gap_t1b/test_gap_t1b.py` **5/5 通过**。

## 第三批 T1（纯逻辑重建 + 测试）

| 模块 | 证据(命令) | 行为（推断） | 重建物 | 验证目标 |
|---|---|---|---|---|
| session_registry | `session_registry_list/put/beat/remove/awakeuntil`,`sessionIds` | 会话登记表：put/beat 续期 `awakeUntil`、list 排除过期、remove、prune；JSON `{sessionIds,awakeUntil}` | `SessionRegistry` | V2：TTL 过期/续期/序列化往返；V3：与 app 落盘一致 |
| term_tree | `term_open/flow/close/resize/write/attach/adopt/running_ids/revive_take` | 终端会话树：open/adopt/close、running_ids、descendants | `TermTree` | V2：父子/收养/关闭/存活集合；V3：与 PTY 注册一致 |
| app_icons | `app_icons` | 应用图标缓存：内容寻址 key/文件名 | `icon_key/icon_cache_filename` | V2：key 稳定/区分；V3：与 OS 图标抓取一致 |

- 测试：`product/recon/gap_t1c/test_gap_t1c.py` **3/3 通过**。
