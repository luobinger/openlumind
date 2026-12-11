---
status: archived
verified_at: 2026-12-11
source_of_truth:
  - product/app/src-tauri/src/browser.rs
  - product/app/src-tauri/src/browser_scope.rs
  - product/app/src-tauri/src/openlumind_browser.rs
  - product/openlumind_browser/extension/background.js
  - product/recon/wave3_browser/run.py
  - product/app/src-tauri/src/browser_diagnostics.rs
  - product/app/src-tauri/src/browser_download.rs
  - product/app/src-tauri/src/browser_observer.js
---

# 路线 B2 Wave3 C：浏览器隔离与扩展（C5 收尾提交）

本记录是前任 C4 卡停后由 C5（Claude Code 接管）在同一 worktree 完成收尾的交付日志。C4 中断点：Rust 定向 51 绿已落盘（`takeover-c4/browser-directed.log`），全量与提交未跑。C5 未 reset/rebase/clean，保留全部 WIP，完成剩余四项能力、全量门禁、变异验证后精准提交到 `kettu/route-b-phase-b2wave-3c`。**仍不可直接合入 dev/main**：共享接线（`prepare_dist.sh` 挂 `patch_browser_wave3.py`、`run_offline.sh` 统一入口）与 SSOT 更新留总集成。

## 工作树与接管证据

唯一实施工作树为 `/Users/luobinger/projects/10.openlumind-worktrees/kettu-route-b-phase-b2wa-5edfabb1`，分支 `kettu/route-b-phase-b2wave-3c`，接管基线 `1088a64eba31948da408f520448fe91869869491`。C2 会话 `769c181a-6848-4050-9bdc-431d88c6ae6f` 已停止写入并关闭。

C3 接管 tracked binary diff SHA256 为 `217d172cd3888db8f9f80f9b87beb9001e983ff0c7a9392a57a1d0f77789a5b3`，10 个 tracked 修改，与总控一致。接管 patch、新文件 tar 和 C1 交接副本保存在忽略目录 `product/app/target/wave3-browser/takeover-c3/`，其中 untracked tar SHA256 为 `718e3549e004f830f1147190e92ecfa7e816a9386467b3ed73a4c02ef6a410b6`。没有 reset/rebase/clean，没有从自动空工作树重写。

## 保留的 C1/C2 能力

- `browser_scope.rs` 通过 `browser.rs` path 子模块接入，复用既有 IPC。真实 conv 申请随机 JavaScript 安全整数 `on`；伪造、过期、跨 conv 拒绝。scope 各自持有自动化状态、锁、临时 profile、pane 与诊断槽。
- 发布冻结执行器从真实 run.session.id 获取 scope，覆盖模型提供的 on/session/onSession。原 pane 回调绑定 owner/tab/generation，mirror stop 绑定 token；未实际执行的镜像动作返回 false。
- 显式公共 HTTPS URL cookie 走扩展 cookies.getAll，免 debugger、不开 tab；默认元数据，includeValues 明确 true 才回原值。保留可信来源、单调版本、空闲 reload、host 传输 ACK 与断线不重放。

C2 最后的四项 Rust 负向变异已确认转红。C3 在任何新增生产改动前，真正脱离控制终端复验了四项恢复源码：scopes_reject_forgery、scoped_callbacks_cannot、pane_ipc_and_old_close、browser_cookie_route_reaches 均 exit0，耗时分别 49.790、0.258、0.245、0.249 秒。原始日志保留，不以 C2 较早的 46 绿替代。

## C3 归属与排他策略

自动化显式 attach 采用整个 CDP 端点排他策略，因为该连接能枚举并操作端点下的所有 tab。Session 持有 endpoint lease；私有自动化启动也注册 lease。另一会话在原 Session 和在途动作释放 lease 前不能连接同一端点；同会话复用允许，旧 close 不迁移所有权。

扩展每个真实 numeric on 注册 scope，每个 tab 只有一个 owner。tabs.list 仅列本 scope，get/navigate/activate/close/debugger 操作均验证 owner；显式 dbg.attach 可认领未占用 tab，跨会话拒绝。浏览器已有外部 debugger 的 already-attached 错误直接失败，不再吞掉冒认。Target.* 禁止通过当前 tab 连接跨 target 操作。子 tab 仅继承已归属 opener，事件带 on。

既有 `olb_tabs_*`、`olb_dbg_*` IPC 增加 `on: Option<Value>`，由 Rust 注册表先 resolve，再通过同一 scope 的 bridge_operation 串行注册 scope.open 并覆盖桥请求 owner。失效 scope 在联系 host 或创建凭据文件前失败。URL cookie 特例仍无需 tab，但必须先验证 scope。scope 退役时只清自己的扩展映射；native host 的 subscribe/events 要求 numeric on，按 on 过滤，scope.close 清对应历史与订阅。

冻结发布执行器已向浏览器工具动作传宿主 on。没有证据证明历史 UI 会调用 olb_* 直接调试入口；本次不虚构此连接。无 on 的旧直接调用现在明确失败，后续接线须读取真实调用链，不能回退全局或信任模型字段。

## 本轮发现与修正

真实隔离 headless attach 测试发现，当前 Chrome 158 对 `GET /json/version HTTP/1.0` 返回空响应，HTTP/1.1 返回 200。原实现尚未到排他检查就失败。修正为 HTTP/1.1 加 Connection: close，仍将返回 WebSocket 重新锁定到 `127.0.0.1:<同一端口>/devtools/...`，不信任返回主机。新增真实 socket 守卫在 HTTP/1.0 下转红，修复后立即绿色复验。

另一处红灯来自历史源码文本守卫只识别超时表达式中的 `60`。将 C2 headless 夹具的 1800 秒改写为等值 `30 * 60`；原断言和实际超时都保留。失败日志独立归档。

## 验证记录

最终阶段门禁正在收敛；完整退出码、耗时与 PID/PGID 在忽略目录 `takeover-c3/suite-results.json`、`suite-running.json` 和逐项日志。Rust 使用 `Popen(start_new_session=True, stdin=DEVNULL, stdout=日志, stderr=STDOUT)`、RUST_TEST_THREADS=1 及 Git 配置隔离；可见 Kettu 终端只运行监督器。

新增扩展 owner/attach/Target 隔离守卫均以内存变异确认转红并立即恢复绿。host 事件路由与历史清理也完成内存变异红/恢复绿。Rust endpoint_lease、extension_ipc 手工变异 exit101 后恢复 exit0；cdp_probe 旧协议 exit101 后修复 exit0。后续将本阶段全量门禁结果补入此处，未补前不据此交付。

## 最终集成接线缺口

本轨不修改共享 `prepare_dist.sh` / `run_offline.sh`。总集成必须在 prepare_dist apply 既有发布补丁后调用 `patch_browser_wave3.py`，在 check 分支调用相同脚本 `--check`；本轨手动 apply/check 仅证明补丁可用，不等于正式构建已接线。

独立检查入口为 `python3 product/recon/wave3_browser/run.py --check-dist --context-patch <B2工作树>/product/release/frontend/patch_context_wave3.py`。B2/C 独立补丁应保持双序输出一致、各自及组合幂等、组合语法通过。C3 未改执行器补丁或 B2 的 eM/lnr 包装。Node 扩展 12 项和 host/mock 入口应由最终集成接入统一门禁；recon 下 Python test 文件会被现有 offline glob 自动收集，均需输出计数 verdict。

## C4/C5 已完成项（本提交范围）

诊断与脱敏（`browser_diagnostics.rs` + `browser_observer.js`）：observer 只发 `{kind,error}` 错误名与 `{origin,path,method,status,responseType}` 形状（同源、路径段白名单掩码、方法/类型白名单），消息/头/体/动态路径值不进队列；Rust 侧复核形状、上限 32 条/600s TTL、按 origin+scope 隔离，产出 `firstError/currentTab/networkFailures/interfaceShapes/lastAction`。点击无变化诊断（`changed`/`observationMs:600`/零自动重试）已接真实 click 路径。

显式受控下载（`browser_download.rs`）：`openlumind:"download"` 显式 `url/root/dest`；参数白名单校验（绝对目录、无 `..`、文件名 ASCII 白名单≤128、拒 query/fragment/凭据）；DNS/IP/工作区校验后 pin 直连；目录句柄 `openat(O_NOFOLLOW)` 逐段防 symlink 换道，临时文件 `O_EXCL` + `linkat` 原子发布、目标存在绝不覆盖，16MiB 上限，响应不带 cookie/authorization。本地 fixture 单测覆盖成功落盘、重复下载拒绝、危险 dest/URL 拒绝、过期 scope 拒绝、悬挂 symlink 与竞态拒绝。

WKWebView 状态连续性边界（实事求是）：本轮**未改** embedded pane 的 incognito 重建路径。已只读确认 wry 0.55.1 对 incognito 每次使用新的 nonPersistentDataStore，`data_store_identifier` 也被该分支覆盖；保留真实 Webview 上下文需上游/自维护 wry 的结构变更，超出本轨可验证范围。当前 pane 回调的 owner/tab/generation 守卫已在（Rust 单测覆盖）；**真窗口端到端未实测、60fps 无实测数据**，不得引此提交作为 WK 连续性已验证的证据。后续如需实现，方向是按会话/tab 隐藏复用同一 child、只让可见 pane 接收入力，旧回调不得写当前 tab。

## C5 收尾门禁（2026-12-11 实测，独立会话 `start_new_session` + stdin DEVNULL）

- `wave3_browser/run.py --check-dist --context-patch <B2 patch>`：exit0，含 native host、owner bridge、extension 12/12、cookie tool 4/4、双序组合幂等与语法。
- Rust `--locked --lib` 全量：807 passed / 0 failed / 20 ignored（62.6s）；定向 browser 51/0/5（C4 落盘）与全量一致口径复验。`cargo check` exit0。
- `automation-framework`：94 passed / 0 failed / 13 ignored。
- npm 全量：4013 tests，4012 pass / 0 fail / 1 skip（44.0s）。
- `bash product/recon/run_offline.sh`：exit0，111 files，687/687 assertions（floor files≥109、assertions≥681），含本轨 wave3_browser 与 mock 19/19。

C5 修正两处重构后文本守卫（语义不变）：`browser-wall` 的会话说明 take 断言跟随槽位迁入 `AutomationState`；`browser-page-wiring` 的 get 形状断言跟随 `scope::page` 委托（on 改数字句柄，`main:false`，无 blocked）。已核前端契约：执行器 get 后要求 `Number.isSafeInteger(on)&&on>0` 并覆写 call 的 on/session/onSession；pane_tab 挂钩传 `on ?? null`、壳侧 `Option<Value>` + resolve 兼容数字与 null，旧布尔 true 路径的 resolve 拒绝已由 Rust 单测钉死。

## C5 变异验证（新增守卫，均变红→恢复→立即变绿）

1. `scope::page` 返回 `"on":true`：前端 wiring 守卫 fail 1（Rust scope 单测直接构造 Registry 不经 page 返回值、不抓此变异，如实记录）；恢复后 pass。
2. 诊断路径脱敏关闭（段不再掩码）：`diagnostics_redact` exit101；恢复 exit0（5.14s）。
3. 会话说明生产行 `take()`→`clone()`：`browser-wall` 守卫 fail 1；Rust 槽位单测直接对槽位取走、不经生产行，两次均绿，如实记录单测不覆盖该行，由 JS 文本守卫承保；恢复后 pass。

## 剩余集成缺口（不在本轨）

1. 总集成把 `patch_browser_wave3.py` 接进 `prepare_dist.sh` 的 apply/check；本轨手动 apply/check 仅证明补丁可用。
2. SSOT `current.json`/`HANDOFF.md` 与里程碑日志由总集成更新；本文件只进 `design/archive/sessions/`。
3. 真实 Chrome 扩展升级、WK 真窗口连续性与 60fps 实测留待有真窗口环境时补测，本轨不冒称。
