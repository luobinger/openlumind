# 路线 B2 · Wave 1 Rust：P0 安全防线与底座加固

日期：2026-12-11。范围：接管已有实现，完成新增测试、六项门禁、变异验证和本地提交。

## 现场与交付边界

- worktree：`/Users/luobinger/projects/10.openlumind-worktrees/kettu-route-b-phase-b2wa-f198cc43`。
- 分支：`kettu/route-b-phase-b2wave-1-codex-01432-p0`；基线：`b92406b99dd9d3ccb068a5e877503bd12300ac91`。
- 接管时复核为 13 个已跟踪文件 +711/-52、3 个新增 Rust 模块和 2 个临时依赖符号链接；三组待验证测试已在源码内，无需重复编写。本轮未发现需重写实现的缺陷。
- 已装应用信息沿用 [current.json](../../status/current.json)：SHA256 `dec3f425bbca8a4d271508611d3e029fce4cfbb0f011e2a4739c880fb2d8cd09`，本轮未重新读取或覆盖安装。
- 六类 Claude Code 独占文件没有修改。未操作主仓库、用户受保护目录，未推送。

## 实现与单测证据

| 目标 | 已接管实现 | 实际通过的负向/往返用例 |
| --- | --- | --- |
| H1 | [git.rs](../../../product/app/src-tauri/src/git.rs) 对被动操作关闭 fsmonitor、hooks、filter、外部 diff/textconv 等执行入口；[cyber_defense.rs](../../../product/app/src-tauri/src/cyber_defense.rs) 静态扫描 Git/子模块、folderOpen、解释器覆盖、构建生命周期与双向 Unicode，注册扫描和 hunt IPC | `hostile_git_configuration_never_executes_during_status_or_diff`；`malicious_repo_is_detected_without_execution`；`static_scanner_covers_binary_hijack_lifecycle_build_hooks_and_bidi_variants` |
| H2 | [mcp.rs](../../../product/app/src-tauri/src/mcp.rs) 持久化工具名称/描述/schema 指纹，变化冻结真实调用、指纹审批解冻；环境清空后注入白名单与显式配置；[keychain_store.rs](../../../product/app/src-tauri/src/keychain_store.rs) 把敏感配置转引用、执行时解引用，macOS 原生 Keychain，其他平台加密存储 | `changed_tool_freezes_real_call_until_explicit_fingerprint_approval` 验证冻结时请求序号不增加、错误指纹拒绝、明确批准后调用成功；`environment_manifest_never_contains_values_or_ambient_sensitive_keys`；`config_only_persists_references_and_mock_roundtrips` |
| H3 | [sandbox.rs](../../../product/app/src-tauri/src/sandbox.rs) 扩展工具链与凭据只读洞，Linux bwrap 使用 `--unshare-net` 并在可写 bind 后覆盖只读路径 | `toolchains_and_credentials_remain_readonly_after_workspace_writes`；全量既有 sandbox 用例 |
| H5 | [files.rs](../../../product/app/src-tauri/src/files.rs) 的规范化预览边界接入 [media_tools.rs](../../../product/app/src-tauri/src/media_tools.rs) 静态服务根和每次请求、[capture.rs](../../../product/app/src-tauri/src/capture.rs) 两个截图入口；[confidential.rs](../../../product/app/src-tauri/src/confidential.rs) 检查原路径和真实路径的敏感文件 | `preview_and_import_reject_protected_and_dangling_symlinks` 验证正常 HTML、伪装为 HTML 的 `.env` 链接、悬空链接和导入边界；未进行真实浏览器截图/静态服务 HTTP 集成验收 |
| H6-Rust | [net_guard.rs](../../../product/app/src-tauri/src/net_guard.rs) 在 DNS 前检查多重编码占位符、长 hex/base64/高熵查询串，截图复用检查 | `encoded_query_and_redacted_urls_fail_before_dns`，恶意输入到达 resolver 即 panic，正常查询与本机数据正例通过 |
| H7 | [archive.rs](../../../product/app/src-tauri/src/archive.rs) ZIP/7z/tar/单流提取限制实际写入、单文件/总体积/压缩比，XZ 使用限额 writer；拒绝链接和越界路径 | `streaming_budget_stops_before_writing_excess_bytes`；`lying_zip_size_does_not_bypass_the_streaming_limit`（256 KiB payload、头部谎报 1 byte、8 KiB 输出限额）；`zip_links_existing_symlink_ancestors_and_absolute_paths_are_refused` |
| I1-Rust | [conversation_store.rs](../../../product/app/src-tauri/src/conversation_store.rs) 隔离损坏快照、恢复健康历史，无备份时拒绝覆盖；[config_io.rs](../../../product/app/src-tauri/src/config_io.rs) 区分缺文件与读取失败，隔离 JSON 损坏并恢复健康备份，原子写入 | `corrupt_snapshot_is_preserved_and_healthy_history_is_restored`；`transient_sqlite_writer_lock_does_not_replace_the_snapshot`（真实 WAL 数据库、第二连接 BEGIN IMMEDIATE、失败后旧密文逐字节保持）；`truncated_json_is_quarantined_and_healthy_backup_restored`；`io_failure_never_becomes_empty_configuration` |
| B5 | [files.rs](../../../product/app/src-tauri/src/files.rs) 保护工作区/HOME/磁盘根，导入前检查链接，精确路径文本编辑拒绝歧义并保留混合换行，注册 edit IPC | `destructive_roots_are_refused_and_exact_edits_preserve_mixed_newlines`；上述链接导入用例 |

## 六项门禁

| 门禁 | 实际结果 |
| --- | --- |
| `bash product/scripts/prepare_dist.sh` 与 `--check` | 两者 exit 0；apply 25.32s、check 11.73s |
| `cd product/app && npm test` | exit 0；4000 tests，3999 pass、0 fail、1 skip；最终整套 59.18s |
| `cd product/app/src-tauri && cargo test --locked --lib` | exit 0；779 pass、0 fail、19 ignored；变异还原后再次全量一致，测试执行 14.10s；lib test 39 warnings |
| `cd product/app/automation-framework && cargo test --locked --lib` | exit 0；94 pass、0 fail、13 ignored；9.01s（含 Cargo 启动） |
| `cargo check --manifest-path product/app/src-tauri/Cargo.toml` | exit 0；0 errors、57 library warnings、2 manifest warnings；46.25s |
| `bash product/recon/run_offline.sh` | exit 0、ALL GREEN；108 文件、644/644 Python + 19/19 Node = 663/663；执行时显式设置下限 108/663 |

首次并行门禁 wall time 154.80s，包含下述失败；通过结论仅取修复前置依赖后的完整重跑。Rust target 显式设为本 worktree 的 `product/app/target`。

前置与重试实况：

1. 两个原依赖符号链接指向主仓库，执行门禁前 unlink，仅移除链接本体；在本 worktree 安装独立 node_modules 与 venv，未提交依赖产物。
2. 基线 package.json 与 package-lock.json 的工具版本不一致，`npm ci` 拒绝安装；无锁文件改动的安装选到 Acorn 8.19.1 后，测试拼接源码解析报错。独立依赖改用锁文件工具版本 Acorn 8.15.0 / eslint-scope 8.4.0 / node-html-parser 6.1.13，源码与锁文件均未改。
3. npm 第二次全量只有并行探测计时用例失败（151ms，原断言阈值约 78ms）；构建结束后原命令全量重跑 3999 通过。曾尝试 `NODE_OPTIONS=--test-concurrency=2`，Node 拒绝该选项并退出 9，未将其计为测试执行。未改断言、未跳过失败测试。
4. 首轮离线缺少必需 `v3oracle`，只有 662/662，且 663 下限正确报红。在本 worktree 执行 `cargo build --locked --release --manifest-path product/scripts/prompt_v3_oracle/Cargo.toml` 后全套重跑达到 663/663。现有 sidecar 通过构建检查，无需补建或替换。

## 变异验证

先完成正常全量绿灯，再临时引入下列回归；实际运行测试，不以文本匹配替代。第一批共 12 条预期失败、767 通过、19 ignored，exit 101；SQLite 单独变异 1 条预期失败，exit 101。随后全部还原，Rust 全量恢复 779/0/19。无变异保留在提交中。

| 临时回归 | 实测红灯 |
| --- | --- |
| 跳过被动 Git 配置抑制 | 恶意 fsmonitor/filter 参与 status，hostile Git 用例失败 |
| 移除 scanner 的解释器覆盖检测 | 扫描特征测试报 `missed .vscode/settings.json` |
| 跳过真实 MCP tools/call 前钉扎检查 | frozen 工具实际返回成功，`unwrap_err` 失败 |
| 跳过配置敏感字段引用化 | mock 往返用例检测到明文仍在配置 |
| 移除 `.rustup/toolchains` 只读洞 | profile 用例报缺少保护 |
| 跳过预览敏感路径检查 | `.env` 伪装链接预览被放行，用例失败 |
| 跳过 DNS 前 URL 数据检查 | `unsafe URL reached DNS` |
| 移除流式实际写入限额 | 原始流预算与 ZIP 谎报大小两条都红；ZIP payload 实际写入超过 8 KiB，被输出大小断言抓住 |
| 跳过保存前损坏校验 | 无健康备份的损坏状态被覆盖，损坏保护用例失败 |
| 配置读取错误返回 None | 读取目录失败被转为空默认，I/O 用例失败 |
| 跳过根目录破坏保护 | 临时工作区根被删除，根保护用例失败 |
| 保存函数将写锁错误包装为成功 | SQLite 写锁用例的错误传播断言失败；还原后旧密文不变且返回错误 |

原始日志保留于本 worktree `product/app/target/wave1-closeout/`（gitignored），核心文件为 `new-tests.log`、`gates.json`、`npm-final.log`、`offline-retry.log`、`mutation-red.log`、`mutation-lock-red.log`、`mutation-green.log`，另含前置失败记录。

## 未验证与后续边界

- Keychain 单测使用 mock；未触碰真实用户 Keychain，非 macOS 加密凭据实现未进行平台实跑。
- H3 的 macOS profile 与本机 Rust 用例已验证；Linux bwrap 网络隔离/只读挂载与 Windows 未实跑。
- 未启动已装应用或做真窗口/截图/静态服务端到端验收，未覆盖安装。没有宣称新能力已进入已装包。
- Claude Code 并行轨、服务端全量不在本轨验证范围；current.json 中 server 计数保留历史值并明确标注。
- 扫描属于有预算的静态特征检查，不等同完整恶意代码证明；现有测试也未穷举所有配置变体。前端审批 UI、跨轨接线需在集成时验证。
- 文档归档仅保留最近两份 session_log；更新旧日志引用后重新跑离线卫生门禁。交付止于隔离 worktree 本地 commit，由总控决定后续集成。
