# 路线 B2 · Wave 3 三轨合入 Final

日期：2026-12-11。A/B/C 三轨在本隔离 worktree 按序合入，共享构建与离线门禁正式接线，六门禁与跨轨专项全部实跑。worktree 阶段仅本地提交；随后经用户当轮授权，总集成 `d556087` 已在主仓库 `dev` 快进合入并完成覆盖安装与真机冒烟（见文末「覆盖安装与真机冒烟」）。未 push、未改动 `main`。

已装应用已由 `dec3f425bbca8a4d271508611d3e029fce4cfbb0f011e2a4739c880fb2d8cd09` 更新为 `2b4e59e4740e46d8386bcc279ca8a2cd6ae68969fa3279086dbbbb2d2a829f0f`（`2b4e59e4…`）；源码与已装包对齐。

## 基线、来源与合入

- 唯一写入 worktree：`/Users/luobinger/projects/10.openlumind-worktrees/kettu-route-b-phase-b2wa-469534b5`；分支 `kettu/route-b-phase-b2wave-3-final-claude-code`。
- 基线 `dev`：`1088a64eba31948da408f520448fe91869869491`。开工 HEAD 为 `f7a6e33`（main 发布快照），其 tree 与 `1088a64` 相同（均为 `060c5be4…`），确认工作区干净后 `git reset --keep 1088a64` 对齐。
- 三轨均直接以 `1088a64` 为父，按序 cherry-pick，无冲突、无丢弃：

| 轨 | 来源 | 集成提交 | 范围 |
| --- | --- | --- | --- |
| A Code Map 与代码检查 | `16de34d185e3533ddfe4a144eed483558d31c6ce` | `9321bdc` | 打包事件 CLI、写诊断 IPC、Code Map 引擎与守卫 |
| B 桌面宿主上下文、记忆与技能 | `db633ff4e0dfae5c0b95a98396c07c44ef92a64a` | `5bd5782` | 五事件宿主桥、记忆/技能门控、本机产品事实、技能快照 |
| C 浏览器会话隔离与扩展 | `02a2d54bee1fce1712df5826deb97585242300d4` | `ccca0c9` | 会话 scope、扩展 owner 隔离、受控下载、冻结执行器补丁 |

## 共享接线

1. `product/scripts/prepare_dist.sh` 在安全门禁之后正式接入两轨冻结补丁：
   - B：拷贝并 `node --input-type=module --check` `ol_context_wave3.js`，执行 `patch_context_wave3.py`；
   - C：执行 `patch_browser_wave3.py`；
   - verify 侧对两补丁执行 `--check`，并 `cmp` + 语法校验已落盘的 context 模块。单条 `prepare_dist.sh` 与 `--check` 均幂等，不再需要 `prepare_context_dist.sh` 手工补跑。
2. `product/recon/run_offline.sh` 下限由 109 文件 / 681 断言提高为本次实测 115 文件 / 722 断言，未降低标准。`wave3_context/`、`wave3_browser/` 的 Python 测试由现有 `recon/*/test_*.py` glob 自动纳入并真实执行。
3. 新增 `product/recon/wave3_integration/test_patch_composition.py`：从 `frontend-baseline.zip` 的真实 main bundle 出发，先打安全门禁，再按 B→C 与 C→B 双序应用，断言输出逐字节一致、双向幂等、关键锚点齐全且 `node --check` 通过；内含删除任一轨锚点的变异断言。
4. 跨轨核验：
   - A 轨真实打包 CLI 被 B 轨冻结宿主调用：`OPENLUMIND_WAVE3_A_RESOURCES` 下 15/15，含五事件顺序与缺组拒绝；
   - `test_ipc_command_parity.py` 5/5，三轨新增注册未漏、allowlist 无陈旧项；
   - `wave3_code_quality/verify_delivery.py` 从真实资源收集器取件执行 CLI：1/1；
   - `wave3_browser/run.py --check-dist --context-patch …` 全链路通过，B/C 双序组合检查通过。

## 集成层修复（保留三轨全部功能与测试）

1. `wave3-context-host.test.mjs` 原先假定 `product/app/target` 已由 cargo 构建创建；全新 worktree 先跑 `npm test` 时 `mkdtemp` 直接 ENOENT。改为测试自建父目录，消除门禁顺序敏感，测试内容与断言未减。
2. `skill_snapshot.json` 原含 `reverse-engineering/scripts/decompile_slice.py` 与 `native_rpc_bridge.py` 两条记录。这两个路径被 `.gitignore` 的 `reverse-engineering/` 规则屏蔽，干净 checkout 不存在；快照是 B 轨本机遗留文件生成的。按仓库“不得将 `reverse-engineering/` 纳入提交”的硬边界，删除这两条记录，使快照与可发布资源集一致。未放宽任何哈希断言（其余 411 条逐文件 SHA256 校验保留）。

## 六门禁实测（全部本会话实跑）

原始日志位于本 worktree 忽略目录 `product/app/target/wave3-final-*.log`，退出码均在命令中直接读取，不经管道转义。

| 门禁 | 实测结果 | 耗时 |
| --- | --- | --- |
| `bash product/scripts/prepare_dist.sh` | exit 0；Wave3 context/browser 补丁 apply 与 verify 通过 | 12s |
| `bash product/scripts/prepare_dist.sh --check` | exit 0 | 10s |
| `cd product/app && npm test` | 4039 条：4037 pass、0 fail、2 skip | 45.6s |
| src-tauri `cargo test --locked --lib`（单线程、Git 配置隔离） | 814 pass、0 fail、20 ignored；43 test warnings | 63.1s |
| automation-framework `cargo test --locked --lib` | 94 pass、0 fail、13 ignored | 2.3s |
| `cargo check --manifest-path product/app/src-tauri/Cargo.toml` | exit 0；62 library + 2 manifest warnings | 29.4s |
| `node --test product/openlumind_browser/test_extension.mjs` | 12/12 pass、0 fail | <1s |
| `python3 product/openlumind_browser/test_native_host.py` | 4/4 passed | <1s |
| `bash product/recon/run_offline.sh` | ALL GREEN；115 文件，703/703 Python + 19/19 Node = 722/722；下限 115/722 | 87s |

SSOT、活跃文档 0 断链、Frontmatter、仓库卫生与网关协议检查均随完整离线门禁通过。

## 变异验证

新接线守卫完成外部红/绿翻转：删除 `product/app/dist/assets/ol_context_wave3.js` 后，`prepare_dist.sh --check` 以 exit 1 失败（`dist context host module differs from release source`）；重新 `prepare_dist.sh` 后 `--check` exit 0。组合守卫另在测试内对 B/C 锚点各做一次删除变异，均按预期转红。

## 文档与归档

- `current.json`、`HANDOFF.md`、`构建与运行状态.md`、`复刻进度总览.md`、根 `INDEX.md` 与 `website/public/INDEX.md` 已同步；易变数字继续只由 `current.json` 承载。
- 活跃日志保留本 Final 与 [P0 记录](session_log_2026-12-11_P0_OpenAI兼容模型Responses-first修复与覆盖安装.md)；[Wave 2 Final](../archive/sessions/session_log_2026-12-11_路线B2_Wave2双轨合入_Final.md) 与 [Wave 1 Final](../archive/sessions/session_log_2026-12-11_路线B2_Wave1双轨合入_Final.md) 均按“最多 2 份活跃日志”规则 `git mv` 归档，全部引用链接同步更新。
- A/B/C 三轨交付日志已在各轨提交中直接进入 `design/archive/sessions/`。

## 浏览器冒烟与既有品牌残留

按平台要求在 Kettu 内嵌浏览器打开本次组装的发布 dist（`vite preview --outDir dist`，端口 5198）：`OpenLumind` 标题、主菜单、文件/Git 面板、会话输入区与发送按钮均正常渲染。未启动本机网关，因此不验证模型 IPC 或业务 E2E。冒烟中发现工具菜单标签 `Michael Premium — 数据库工具` 来自冻结基线的 7 个 i18n chunk；既有 `patch_brand.py` 未覆盖该串。这是本次合入前已存在的品牌残留，不属三轨范围，记录未改。

## 未验证边界

- WKWebView 真窗口连续性（会话 scope 在前台/后台切换、真实扩展宿主与真窗口断连恢复）未做；Rust 单测与 mock 宿主不能替代。
- 真实 Keychain/Linux/Windows 运行态、桌面真窗口五事件 E2E、真实公网模型/代理整链路、服务端全量均未验证；服务端计数沿用历史值。
- worktree 阶段未构建安装包；随后主仓库已完成覆盖安装与真机冒烟（见文末），全程未 push。
- worktree 阶段未修改主仓库；主仓库操作见文末。

## 覆盖安装与真机冒烟（2026-12-11，主仓库 `dev`）

- 主仓库 `/Users/luobinger/projects/10.openlumind` 在 `dev` 执行 `git merge --ff-only d556087`，HEAD 快进至 `d556087436d8566eae5b9b9ca007693cbb43b2cf`；未跟踪的 `generated/` 等本地目录保留未动。
- 清理旧应用进程后，`install_app.sh build`、`install`、`verify` 均 exit 0；签名 `Lumind Local Signing`，bundle id `ai.openlumind`。
- 已装 `lumind-ide` SHA256：`2b4e59e4740e46d8386bcc279ca8a2cd6ae68969fa3279086dbbbb2d2a829f0f`；回滚点 `OpenLumind.app.bak-20261211-214531`（内容为上一包 `dec3f425…`）。
- 随包资源校验：1567 文件 / 93 技能 / 88 工具 / 2046 知识块；resource version `1a3eba26…`；浏览器扩展注册与 stdio 协议 3/3 通过。
- 真机 `/health`：`status: ok`、`managed: true`、`runtime_protocol: 1`、`tools: 88`、`knowledge_chunks: 2046`；`/api/custom-models` 无 token 返回 HTTP 401 `local_runtime_unauthorized`；`custom-models.json` SHA256 与安装前一致（4 条，active 正常）。
- `bash product/recon/run_offline.sh` 复验全绿。
- 未 `git push`、未改 `main`；未触碰 `~/.lumind`、`~/.mrdayone/` 与用户 Chrome profile。
