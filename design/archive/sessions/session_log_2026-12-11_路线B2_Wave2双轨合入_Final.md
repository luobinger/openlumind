# 路线 B2 · Wave 2 双轨合入 Final

日期：2026-12-11。双轨合入与六门禁由上一会话 `544ad472…` 完成；本接管会话只核对现场、同步文档、定向复验并提交收尾，不重做合并、不重跑全量六门禁。

已装应用 SHA256 沿用状态源：`dec3f425bbca8a4d271508611d3e029fce4cfbb0f011e2a4739c880fb2d8cd09`。本轮未重新读取或替换安装包。源码领先已装包：B1 `mdo 0.14.32`、Wave 1 安全加固，以及本次 Wave 2 终端/代理/AI 传输与网关自愈/模型生态均尚未覆盖安装。

## 基线、来源与交接现场

- 唯一写入 worktree：`/Users/luobinger/projects/10.openlumind-worktrees/kettu-route-b-phase-b2wa-d93270c9`；分支 `kettu/route-b-phase-b2wave-2`。
- 基线 `a7e4070d8af04abdbe8f86fa9e0a7ee2d953c112`（Wave 1 Final）；先合入 Rust `20fe44178844bf186cbea61de01ca9d9a30f8a1d` → `c634dda7871a64b421deb386d0b8282292c1e35f`，再合入网关前端 `6253bf001b61b296d6054b8de95a152da04c3fbe` → `4ba9fcd2d0933905fce3f438d95b453d0d5f7910`。
- 开工 HEAD 为 `4ba9fcd`，其下 `c634dda`、`a7e4070`；本地远端引用 `origin/dev=20fe441`、`origin/main=da937d5`。`c634dda^{tree}` 与 `origin/dev^{tree}` 均为 `2681387da42c17f73b9ba980d06b724b31e485ff`，Rust 源轨与集成对应提交内容一致。仅检查已有引用，未 fetch、push 或改写历史。
- 交接未提交内容恰为 9 个文档/接线文件与 3 份已 staged 的纯重命名归档；`current.json` 尚为 Wave 1。逐文件核对与工单一致，未发现额外未提交内容。`node_modules` 与 `.venv` 是本 worktree 独立目录，不是临时外部符号链接，不纳入 Git。

## 跨轨接线补丁

1. `ol_model_discovery.js` 在桌面环境经 `local_models_discover` 调 Rust，并把 `id/service/baseUrl` 映射为表单可选模型；Web 保留有本地网关鉴权的发现入口。`ol_model_dialog.js` 的发现按钮实际调用该函数；Rust 命令在 `lib.rs` 已注册。空结果与 IPC 失败均有单测，不把失败隐藏成 HTTP 回退。
2. `test_ipc_command_parity.py` 把 `term_output_spool`、`local_models_discover` 纳入提取/注册守卫，显式检查 `shell_capabilities` 等命令；新增模型发现注册缺失的内存变异覆盖。
3. `wave2-health.test.mjs` 补桌面发现调用与模型映射；`test_agent_ecosystem.py` 补跨 SSE 分片的 `[REDACTED_TERM#1]` / `[REDACTED_PII#2]` 经网关完整性缓冲仍保持可用、仅请求一次的链路用例。
4. `run_offline.sh` 下限由 108 文件 / 667 断言提高为实测 109 文件 / 681 断言，未减少断言或放宽通过标准。
5. 上一会话 `mutation-ipc.log` 记录错 IPC 名称触发桌面发现单测失败；`mutation-redaction.log` 记录错误污染拦截触发 TERM/PII 链路失败。恢复后六门禁全绿；本轮保留原始证据，不重做变异。

## 上一会话六门禁实测（本轮只读核对）

原始证据保存在本 worktree 忽略目录 `product/app/target/wave2-integration/`：各门禁 `.exit` 均为 0，以下数字取自对应日志；耗时取 `.seconds`，不冒充本轮复跑。

| 门禁 | 上一会话结果 | 耗时 |
| --- | --- | --- |
| `prepare_dist.sh` + `--check` | apply exit 0 / check exit 0 | 13s + 10s |
| `npm test` | 4012 pass、0 fail、1 skip（总数 4013） | 46s |
| src-tauri `cargo test --locked --lib` | 797 pass、0 fail、19 ignored | 15s（测试 14.05s） |
| automation-framework `cargo test --locked --lib` | 94 pass、0 fail、13 ignored | 4s（测试 2.16s） |
| src-tauri `cargo check` | exit 0；57 library / 2 manifest warnings | 31s |
| `run_offline.sh` | ALL GREEN；109 文件，662/662 Python + 19/19 Node = 681/681；下限 109/681 | 82s |

Rust 单测日志为 39 warnings。服务端计数仅保留 `current.json` 中历史值，本轮未执行服务端全量。

## 本轮文档后复验

本轮原始日志位于 `product/app/target/wave2-finalization/`，全部退出码为 0：

| 复验 | 本轮结果 | 耗时 |
| --- | --- | --- |
| `bash product/scripts/prepare_dist.sh --check` | 发布 dist 校验通过，无需重新 apply | 9s |
| `node --test product/app/test/wave2-health.test.mjs` | 8/8 pass、0 fail、0 skip | <1s |
| `test_ipc_command_parity.py` | 5/5；含内存注册变异守卫 | 1s |
| `test_agent_ecosystem.py` | 13/13；含跨分片 TERM/PII 网关完整性缓冲用例 | <1s |
| 完整 `bash product/recon/run_offline.sh` | ALL GREEN；109 文件，662/662 Python + 19/19 Node = 681/681；SSOT、活跃文档链接与卫生守卫通过 | 83s |

本轮不执行 npm/Rust/automation/cargo check 全量六门禁，也不构建安装包。实测结果写回后再完整执行一次离线门禁；最后一次结果见忽略目录 `offline-final.log/.exit/.seconds`，不再改动文档数字。

按平台要求以隔离 Kettu 内嵌浏览器打开本 worktree 发布 dist（Vite preview 显式 `--outDir dist`，端口 5197），已看到 OpenLumind 标题、菜单、会话区域和 bootstrap 模块。控制台错误为未启动的本机网关 `127.0.0.1:8787` 连接拒绝与 `favicon.ico` 404；这只证明发布页面可渲染，不代表模型发现的真实桌面 IPC 或业务 E2E。未占用用户 Chrome；临时预览服务验收后关闭。

## 日志归档与文档同步

本轮补齐 `current.json`、`HANDOFF.md` 与本 Final，进度总览同步当前范围并继续把易变数字委托给 SSOT；根 INDEX 与网站 public INDEX 的 B1 归档链接保持一致。

三份日志在上一会话已 staged 为 100% 内容不变的归档重命名，本轮核对后保留：

- [B1 前端基线换代](../archive/sessions/session_log_2026-12-11_路线B1_0.14.32前端基线换代.md)
- [Wave 2 Rust 终端与 AI 传输](../archive/sessions/session_log_2026-12-11_路线B2_Wave2_Rust终端与AI传输.md)
- [Wave 2 网关自愈与模型生态](../archive/sessions/session_log_2026-12-11_路线B2_Wave2_网关自愈与模型生态.md)

`design/status/` 保留 [Wave 1 Final](../archive/sessions/session_log_2026-12-11_路线B2_Wave1双轨合入_Final.md) 与本 Final 共两份活跃里程碑；B1 历史条目链接已改为归档路径。Wave 3 Final 合入后，Wave 1 按“最多 2 份活跃日志”规则归档，本链接同步更新。

## 未验证项与交付边界

- 远程直连脱敏在释放事件前验证整轮响应，缓冲上限 16 MiB，首片段延后到整轮验证完成；网关污染检查同样有 16 MiB 缓冲与首片段延后。未知/残缺占位符及无效工具 JSON 显式失败，不释放未还原工具事件。
- 自动顾问必须配置与工作模型独立的规划模型（`advisor=true`）；未配置时明确不可用，不伪造二意见。已有 mock 场景不代表真实模型服务验收。
- 真实 Keychain、Linux/Windows 运行态、桌面真窗口 E2E、真实公网模型/代理整链路及服务端全量未验证。上一会话浏览器记录只作 Web 冒烟，不替代桌面 IPC E2E。
- 仅在指定 worktree 本地收尾提交，未 push、未安装；未操作主仓库 `/Users/luobinger/projects/10.openlumind`、未写受保护用户目录，未改写两笔集成提交。原始日志与依赖/构建产物留在忽略目录，不提交。
