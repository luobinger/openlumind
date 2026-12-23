---
status: draft
verified_at: 2026-12-21
source_of_truth: design/frontend-next/next-requirements.md
---

# OpenLumind Next 下一轮开发计划

**第一批交付一份可复现的桌面任务记录。** 先核对实际测试的是哪个包，再用[需求中的求和项目](next-requirements.md)找出最早出现偏差的环节。有失败证据再改对应模块，已经通过的路径沿用现有实现。

本计划衔接现有 Phase 2–4。当前基线见[状态文件](../status/current.json)的 `frontend_pure_source_2026_12_21` 段和[交接看板](../status/HANDOFF.md)。执行时重新核对 Git、包与测试环境，旧批次数字只用于比较。

## 1. 批次和依赖

| 顺序 | 工作项 | 前置条件 | 交付与停止条件 |
|---|---|---|---|
| 第一批 | N01 候选身份与隔离，N02 求和任务基线 | N01 可先做磁盘核对，N02 桌面部分须先确认隔离 | 交付逐步记录、首个偏差及复现条件。若包来源不明，继续回环用例，桌面结果不归到当前源码。 |
| 第二批 | N03 流式与搜索，N04 授权与交付，N05 并发与恢复 | 继承 N02 样本，分别复现问题 | 每个偏差有前后对照、反例和同入口复验。数据越界、未授权写入或丢失已确认内容时停止该场景，保留隔离副本。 |
| 第三批 | N06 工作台和原生交互，N07 工具迁移 | 复用前两批已核对的环境和用例 | 交付通过与失败矩阵、实际受阻任务、需外部环境的项目。P0 未通过时仍可做独立模块测试。 |
| 评审 | N08 同一候选版本复验 | 汇总 N01–N07 和 D01 结论 | 按需求逐行判定，给出可扩大试用范围与阻塞项。保留正式发布门禁。 |

## 2. 第一批工单

### N01 · 确认测试对象和运行边界（R01）

1. 记录当前分支、提交、工作区差异。对已有隔离包读取标识、架构、签名、主程序和三个侧车摘要，对照构建记录及资源清单。缺少源码与包的对应证据时标为“版本待核”，不凭相同版本号推断同源。
2. 核对[构建脚本](../../product/scripts/build_next_app.sh)、[Tauri 配置](../../product/app/src-tauri/tauri.next.conf.json)和[扫描器](../../product/app/scripts/verify-next-independence.mjs)。脚本接受 `OPENLUMIND_NEXT_BIN_DIR`，Tauri 的 `externalBin` 仍写作 `binaries/…`，脚本末尾扫描未传 `--binaries-dir`。自定义目录时存在核验对象不一致的风险，尚不能据此断定现有包混入旧文件。
3. 在测试夹具中分别放入内容不同的默认侧车和隔离侧车，验证来源检查、打包输入、包内文件、扫描对象四者一致。覆盖默认路径、自定义路径、错配和缺件。重签差异按现有签名校验处理。若复现错配，再统一目录传递或在构建前拒绝不支持的组合。回归入口为 `product/scripts/test_build_next_app.py` 与 `product/app/test/verify-next-independence.test.mjs`。
4. 复核已有包时显式指定实际 `--target-dir`、`--bundle`、`--binaries-dir`、`--extension-dir`，使用受控规则及独立确认的摘要。新构建还须保留真实构建开始时间供新鲜度检查。区分扫描退出码、覆盖缺失和人工归因。已分析的误报仍保留在原报告，禁止扩大豁免来取得通过。
5. 仅对可安全隔离的测试包做运行验证。核对临时 `HOME` 下实际生效的 `.openlumind-next`、`ai.openlumind.next`、`openlumind-next`、托管网关 `18787`、浏览器桥配置 `18630`。分别测冷启动、隐藏、重新显示、退出和受控端口占用。端口冲突只用自有测试监听进程制造。检查点见 [runtime_profile.rs](../../product/app/src-tauri/src/runtime_profile.rs) 和 [local_brain.rs](../../product/app/src-tauri/src/local_brain.rs)。

**交付**　候选身份表、扫描结论、实际生效路径及自有进程退出记录。若环境未隔离或签名、来源异常，停止启动，保留静态核对结果。

### N02 · 记录首次完整任务（R02–R05）

沿用 [A16 的观测方法](../architecture/agent-runtime/tickets/A16.md)，入口改用隔离 Next 的正常聊天框。先运行[回环用例](../../product/app/test/p3-loopback-e2e.test.mjs)，再从候选窗口执行同一业务流程，两者分栏记录。回环用例提供已有机制的对照，求和项目须独立执行。

| 观察点 | 首查位置（相对 `product/app/src-next/`） | 要回答的问题 |
|---|---|---|
| 模式与请求 | `app/chatOrchestratorRequest.ts`、`app/chatOrchestratorPlan.ts` | 本次模型实际收到哪些工具？方案确认绑定了哪个会话和项目？ |
| 审批与写入 | `features/agent/toolLoop.ts`、`features/agent/desktopToolDispatch.ts` | 拒绝后是否零执行？批准后磁盘变化能否对应唯一一次调用？ |
| 首次收尾与复验 | `features/agent/evidenceLedger.ts`、`app/chatOrchestrator.ts`、`app/App.tsx` | 第一次请求结束时，最后一次写入对应的测试是否已通过？界面与裁决是否相符？ |
| 落盘与重开 | `app/sessionHistory.ts`、`features/sessions/sessionsStore.ts` | 新窗口显示的是哪个会话？回放有没有重新触发写入？ |

**交付**　按发生顺序列出事件编号、运行与调用标识、前后文件摘要、测试目录与命令、发现和通过数、收尾裁决、用户看到的结果。真模型没有触发提前收尾时，另用受控回放制造该反例。若看不见某事件，明确证据断点，优先补最小测试观测，保留原始行为。

## 3. 后续开发与回归

下表测试文件相对 `product/app/test/`，均为现有入口。每张工单先检查测试实际覆盖，再补缺失的行为断言。新增守卫在隔离副本重引相应缺陷，确认转红后还原并复验。

| 工单与需求 | 开发重点 | 现有测试及需补证据 |
|---|---|---|
| N03 · R02、R06 | 沿 `features/models`、`core/gateway`、网关 `models.py` 和 `gateway.py` 追踪配置、流式错误和续传。搜索另查桌面分发与 Rust `ai.rs`。 | `models-runtime-sync.test.mjs`、`p3-loopback-e2e.test.mjs`。补真实模型重开后首轮对话、断流无重复工具、直接搜索成功和断网失败。三种协议的回环结果与已实测的真实模型协议分列。 |
| N04 · R03、R04 | 按 N02 首个偏差修复。重点核对同批转 Plan、审批失效、停止、迟到回执、测试和文件修订关联。 | `audit-AK63-plan-tools.test.mjs`、`agent-approval-policy.test.mjs`、`agent-security-evidence.test.mjs`。补从 Plan 按钮到审批、真实测试再到最终展示的窗口记录。 |
| N05 · R05 | 分开验证 `agentTaskStore.ts` 的 Web Locks 与浏览器存储、Rust `conversation_store.rs` 的转录、`stream_draft.rs` 的草稿。 | `audit-AA63-task-windows.test.mjs`、`session-presence.test.mjs`。在原生窗口核对进程身份、写后互读、锁等待取消、重启和旧系统私密存储。仅有同进程结果时保留跨进程未验。 |
| N06 · R07、R08 | 检查 `App.tsx`、`runtimeWiring.ts`、`features/workbench`、`core/desktop` 与原生浏览器边界。核对演示入口无法替代真实桌面动作。 | `ui7d-workbench.test.mjs`、`audit-BH63-settings.test.mjs`、`next-component-lifecycle.test.mjs`。补原生选择、取消、拖放、通知拒绝、内嵌页面点击和切换后资源释放。 |
| N07 · R09、D01 | 从 `bootstrap.ts` 已连接的 MCP 清单，经 `toolSearch.ts`、`turnToolSearch.ts` 到桌面分发，核对模型声明与执行权限。 | `audit-AW63-search-tools.test.mjs`、`audit-X-task-tools.test.mjs`。用空目录、小服务、单服务 9 个工具和超字节预算四组输入，核对同批拒绝、下一轮可见、冻结撤销与实际调用次数。 |

**工具取舍**　[静态报告](../../product/app/scripts/tool-contract-report.mjs)未注入动态 MCP，默认 `loadable=0`。其目录来自 `product/server/prompts`，验收时还要对照 Next 实际装载目录和请求。优先记录“哪个用户动作失败、缺哪个参数或执行器、替代路径是否安全”。例如模型无法按页读文档时，先验证文件类型和页码语义，再决定是否扩展 `read_file`。不按未调用 IPC 数量批量开放工具。

**D01 分支**　决策前只验证省略 `scope` 可创建、传入时明确拒绝且无写入。若批准新语义，单独安排兼容性工单，覆盖旧记录、跨会话隔离、依赖关系和重启回读。不得以当前拒绝行为将 P0-3 标为完成。

## 4. N08 · 同一候选版本复验

在仓库根执行各组检查，逐项记录退出码。按[项目测试规范](../development/06_测试守卫与验收.md)准备隔离环境和浏览器测试依赖。`verify:next` 需要外部受控规则 `OPENLUMIND_INDEPENDENCE_RULES` 和已批准的摘要或对应校验文件，包含源码独立性检查。实包扫描另计。

```bash
(cd product/app && node scripts/audit-next-ipc.mjs --json)
(cd product/app && node scripts/tool-contract-report.mjs --json)
(cd product/app && npm run verify:next)
(cd product/app && npm test)
(cd product/app/src-tauri && cargo test --locked --lib)
(cd product/app/automation-framework && cargo test --locked --lib)
bash product/recon/run_offline.sh
bash product/scripts/build_next_app.sh --dry-run
```

配置预检只能证明配置可读。若候选代码变更，重新核对包与代码的对应关系，再复验受影响的用户路径。测试汇总分开列出历史前端、Next、跳过与未运行内容。

每个场景留一行记录，正向与反例分开，证据只保留脱敏摘要和项目内相对位置。

| 需求 / 场景 | 提交与包摘要 | 系统 / 模型 / 环境 | 操作和预期 | 实际结果与证据 | 判定 / 首个偏差 / 复验 |
|---|---|---|---|---|---|
| R04 · 补测后再改（模板） | 待填 | 待填 | 旧结果失效 | 待填 | 未执行 |

判定使用通过、失败、环境阻塞、未执行四种状态。评审列明尚缺的真实环境、P0-3、实包扫描退出码、数据兼容和回退证据。现有正式标记保持 [pending](../../product/scripts/next_acceptance.txt)。本计划不授权付费调用、正式打包、重装、切流、合并或推送。
