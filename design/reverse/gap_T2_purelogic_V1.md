# T2 缺口「手写/纯逻辑」批量 V1（+ 纯逻辑重建）

> 证据：模块在 0.14.31 模块清单命中（`src-tauri/src/<mod>.rs`）+ 已知命令名。级别 V1=静态可解释。带 recon 者为**推断语义的纯逻辑重建**（测试验证重建自身规格，非字节级等价）。

## 第四批（8 个）

| 模块 | 证据 | 行为（推断） | 重建物 | 验证目标 |
|---|---|---|---|---|
| tee | `tee` | 一份流扇出到多个 sink（镜像） | `Tee` | V2：多 sink 同收 |
| live_coalesce | `live_coalesce` | 窗口内相邻 delta 合并 | `coalesce(items,window)` | V2：合并边界 |
| chat_replay | `chat_replay` | 按序列号窗口切片回放 | `slice_events` | V2：区间切片 |
| chat_mirror | `chat_mirror_read` | 会话镜像 roster（ids/closed/activeIdx/savedAt） | `MirrorState` | V2：roster JSON 往返 |
| vision_shrink | `vision_shrink`/`shrink_image_for_vision` | 最长边缩到上限（不放大） | `shrink_dims` | V2：尺寸比例 |
| update_prepare | `update_prepare` | 版本比较 / 是否需要更新 | `compare_versions/needs_update` | V2：语义版本序 |
| login_codes | `login_codes` | 一次性登录码归一/校验 | `normalize_code/is_code` | V2：归一与合法性 |
| core_zone | `core_zone_absorb` | 根路径归一 | `normalize_root` | V2：normpath/expanduser |

测试：`product/recon/gap_t2/test_gap_t2.py` **8/8**。

## 第五批（5 个）

| 模块 | 证据 | 行为（推断） | 重建物 | 验证目标 |
|---|---|---|---|---|
| async_start | `async_start` | N 个启动按间隔错峰 | `stagger` | V2：调度序列 |
| shell_snapshot | `shell_snapshot` | 生成可移植 env 快照(export 行) | `build_env_snapshot` | V2：转义/筛选 |
| proxy_windows | `proxy_windows` | 本地代理的 PROXY 环境变量 | `proxy_env` | V2：变量集/NO_PROXY |
| mac_quit | `mac_quit` | 退出顺序计划（有活跃任务且非强制→阻止） | `quit_plan` | V2：阻塞/步骤顺序 |
| photo_search | `photo_search` | 构造检索查询 | `build_query` | V2：字段规整 |

测试：`product/recon/gap_t2b/test_gap_t2b.py` **5/5**。

## 完成度声明
- T1 与 T2 里**手写、纯逻辑**部分已批量重建到 V1（+测试）：批1(7)+批2(5)+批3(3)+批4(8)+批5(5) = **28 个纯逻辑模块/函数组**带测试。
- 其余 T1/T2 为 **OS/UI/网络重**（锁屏、开窗、webview、browser 面板、SSH、MCP、mobile、music、agent_* 等）——无离线纯核心，只能 V1 身份或需运行态联调；T3（crypto 已做、gateway 替代、wallet/pay/mail 建议替换）不在"纯逻辑 V1"范围。
