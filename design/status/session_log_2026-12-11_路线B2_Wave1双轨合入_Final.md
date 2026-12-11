# 路线 B2 · Wave 1 双轨合入 Final

日期：2026-12-11。当前状态：Final，六项集成门禁均通过；仅隔离 worktree 本地提交。

已装应用 SHA256 沿用状态源：`dec3f425bbca8a4d271508611d3e029fce4cfbb0f011e2a4739c880fb2d8cd09`；本轮未重新读取或替换安装包。

## 基线与合入顺序

- 隔离 worktree：`kettu-route-b-phase-b2wa-0e7c38ce`，分支 `kettu/route-b-phase-b2wave-1`。
- 起始 HEAD `4e2670a46a198adaeee59292d0224ca062b84af5` 与 `origin/dev` `b92406b99dd9d3ccb068a5e877503bd12300ac91` tree 均为 `ea5662993689730b89ba53761e90c77dd6c754a3`；工作区干净后按授权 `reset --soft origin/dev`，无文件改写。
- 先 cherry-pick Rust `3a67071b57e2904d253763e5c0da00fc0a12a23c` → `3d2c65d`；再 cherry-pick 前端 `25b536762318eab8e3ee46d30ed9738657844cef` → `c4f41ae`。
- 仅 HANDOFF/current.json 发生文本冲突，保留两个轨道的历史验证事实并新增集成记录；共同归档的 12-10 日志只保留一个副本。原轨日志归档：[Rust](../archive/sessions/session_log_2026-12-11_路线B2_Wave1_P0安全防线与底座加固.md)、[前端](../archive/sessions/session_log_2026-12-11_路线B2场景1_前端审批网关H8I1.md)。活跃日志保留 B1 与本 Final 共两份。

## conversation_store.rs 逐 hunk 对齐结论

该文件自动合并无冲突，人工核对合入前后 diff，Rust +73 与前端 +29 均保留，未整文件覆盖。

- Rust：`conversation_state_corrupt` 隔离表；保存前 `load_raw_snapshot_for_scope` 校验；损坏原文留存、健康历史恢复、无备份拒绝覆盖；缺钥保持原数据；SQLite 写锁错误传播。独立 `config_io.rs` 与调用接线保持不变。
- 前端轨在该文件的实际改动是 `open_field_checked`、快照解密/校验失败显式诊断，以及 `conversation_session_load` 解密错误传播；与 Rust 恢复路径组合后，解密失败进入备份判定，读写错误仍向上传播。
- SQLite 写回前的残缺守卫实际位于 `product/app/src/main.js::_persistChatHistoryOnce`，`_chatArchiveIncomplete` 返回点在 `conversation_save_window_snapshot` IPC 之前；两者共同防止残缺内存快照覆盖健康存档。
- `lib.rs` 已注册 `mcp_tool_pin_review` 与 `mcp_tool_pin_approve`，集成 npm IPC 钉子结果见下表。

## 六项门禁

执行日志：本 worktree `product/app/target/wave1-integration/`，不入 Git。所有结果以本轮执行退出码为准。

| 门禁 | 集成结果 | 耗时 |
| --- | --- | --- |
| `prepare_dist.sh` + `--check` | exit 0 / exit 0 | 12.55s + 10.21s |
| `npm test` | 4005 tests；4004 pass、0 fail、1 skip；IPC 注册钉子通过 | 46.38s |
| src-tauri `cargo test --locked --lib` | 780 pass、0 fail、19 ignored | 34.20s（执行 14.35s） |
| automation-framework `cargo test --locked --lib` | 94 pass、0 fail、13 ignored | 2.71s |
| src-tauri `cargo check --locked` | exit 0；57 library / 2 manifest warnings | 28.46s |
| `run_offline.sh`（显式下限 108 文件 / 663 断言） | exit 0、ALL GREEN；108 文件，648/648 Python + 19/19 Node = 667/667 | 77.48s |

Rust 测试 39 warnings。未增加新守卫或修改上游断言；原轨 13 项变异证据保留在 Rust 归档记录，本轮未重做变异。

最终通过的六门禁耗时合计约 212 秒（Rust 与 automation 有并行，非总 wall time）；首次 sidecar/文档前置失败保留独立日志。Final 文档字段写回后另跑文档链接、SSOT 与仓库卫生检查。

## 前置修复与浏览器检查

- node_modules 与 Cargo target 使用 Rust 轨缓存的 APFS 独立副本；Python venv 在本 worktree 新建。未创建指向主仓库的依赖链接，未写主仓库或其它 worktree。
- 首轮 Rust 构建被 sidecar 源码时效检查拒绝（旧二进制早于当前 checkout 源码时间）；在本 worktree 执行 `cargo build --locked --release --target aarch64-apple-darwin --bin automation-server` 后复制本地新产物，再执行门禁；保留首次失败日志，不降低守卫。
- `v3oracle` 在本 worktree `cargo build --locked --release`，未借用其它 worktree 的可执行路径。
- 首次离线 108 文件、664/667，失败仅文档链接与 SSOT：冲突合并留下重复 12-10 历史记录的旧链接，且门禁读取了编辑中的 Final/状态文件。已移除重复行（归档引用与全部原事实保留），补全 Final 已装 SHA，完成文档后完整重跑；未减少断言或降低通过标准。
- 本地 Vite 服务打开生成的正式 dist，页面标题 OpenLumind、主菜单/会话区域已渲染；控制台错误为未启动的 `127.0.0.1:8787` 网关连接拒绝。浏览器展示的是演示工作区，不等同桌面 IPC 或真实业务 E2E 验收。
- 验收 Vite 进程已停止，浏览器产物移入忽略日志目录。递归检查指向外部项目的符号链接为 0（保留正常依赖内部链接及系统 Python 链接），活跃日志为 2 份；独立依赖、dist、Cargo 产物均未提交。

## 未验证与边界

真实 Keychain（单测使用 mock）、Linux bwrap 与 Windows 运行态、桌面真窗口审批/冻结重批/恢复交互 E2E、服务端全量均未在本轮验证。server 计数保留历史值。环境清单展示 UI 仍为前端原轨已声明的范围外项。

未 push、未安装、未操作主仓库工作区、未触碰受保护用户目录，未 apply/pop 前端 stash。独立忽略产物与原始门禁日志留在本 worktree，不纳入提交。
