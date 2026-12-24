# Workflow 执行引擎

本目录包含声明式 Workflow 的解析、执行、持久化恢复与桌面步骤适配。执行引擎保持纯 TypeScript，不依赖 React，也不直接依赖 `features/agent`。

## 主要模块

| 文件 | 职责 |
| --- | --- |
| `workflowRunner.ts` | 拓扑调度、取消与超时控制、步骤状态机、未知结果收敛 |
| `workflowRunnerTypes.ts` | runner、步骤回执、运行上下文与失败分类的公共类型 |
| `workflowRunnerPreparation.ts` | 运行前校验、步骤描述解析与未决日志恢复 |
| `workflowRunnerRuntime.ts` | 写范围校验、超时与取消等待、运行标识生成 |
| `workflowRunnerSupport.ts` | 失败元数据提取、journal receipt 投影与运行结果汇总 |
| `workflowExecutor.ts` | 声明式步骤到真实桌面工具调用的映射与回执归一化 |
| `workflowReceiptEvidence.ts` | 从工具回执提取 `mutated`、`changedFiles`、`mutatedPaths` 与文件摘要 |
| `workflowJournal.ts` | 可注入的持久化端口与 `agent_journal` IPC 适配器 |

## 执行约束

1. 任一真实分发入口被调用后，普通异常、IPC 失败或 `attempted: true` 回执统一收敛为 `RESULT_UNKNOWN`，同时保留首个 `originalCode`。即使步骤声明 `continueOnError`，后续步骤也不得启动。
2. 可信工具回执显式返回 `attempted: false` 时，可以撤销 `onDispatchStart` 的乐观记账。沙箱在进程启动前拒绝属于这一情形。
3. 每个副作用步骤在分发前写入 intent，终态写入 receipt。默认会话在 begin 事务中首次落盘。缺少 journal、已删除会话、项目不匹配或 intent 写入失败时，必须在真实分发前阻断。
4. 恢复发现未决 intent 或 `unknown` 步骤时只返回待核查信息，禁止自动重放。后续步骤保持跳过。
5. 写入步骤优先使用工具回执中的真实变更证据。声明了写入目标但工具未返回可核验证据时，禁止把授权目标计为实际变更，并标记 `recheckRequired`。
6. `runContext` 是宿主提供的冻结不透明上下文。runner 每次运行固定该引用，并作为 `dispatchTool` 的第五个参数原样转发。

## 持久化端口

`WorkflowJournalPort` 提供以下方法。

```ts
interface WorkflowJournalPort {
  finish?(outcome: "success" | "failed" | "cancelled"): Promise<void>;
  recoverPending(request: WorkflowJournalRecoveryRequest): Promise<readonly WorkflowJournalPendingAction[]>;
  recordIntent(intent: WorkflowJournalIntent): Promise<void>;
  recordReceipt(receipt: WorkflowJournalReceipt): Promise<void>;
}
```

`createDurableWorkflowJournalPort(storage)` 适合测试与非 IPC 宿主。该实现会串行化并发步骤的读写，避免并行步骤覆盖同一日志状态。

`createAgentJournalWorkflowPort(options)` 复用现有 `agent_journal` IPC 的 `recover`、`begin`、`intent`、`receipt` 与 `finish` 操作。适配器使用 SHA-256 将 runner 的 `operationId` 映射到 Rust 侧的哈希 `step_id`，并在协议字段缺失或序号未推进时 fail-closed。

面板和 Agent 使用同一个 `wf_*` 标识进入 SQLite。只有副作用步骤写 intent/receipt，正常结束、已知失败及确定取消均调用 finish。未确认结果留待核查。工作区打开时 `WorkflowRecovery` 调用 `recover_workspace`，按规范路径查找跨会话未决项。旧进程未交回执的步骤转为 unknown，在途步骤不可人工关闭。用户查证后需再次确认，按运行、代次、序号、步骤摘要提交 `reconcile_step`，全部核查完的中断运行记为 incomplete。

Unix 跟踪命令由管道监护，宿主退出后向原进程组发送 SIGKILL。writeTargets 仅比较声明的独立普通文件，每次最多 128 项，前后各 64 MiB。声明目标无差异不能证明整个工作区未变。未声明目标的命令不推断具体文件。路径与命令不写入明文事件。

## 恢复 UI 最小数据

显式核查界面需要以下信息。

- 宿主上下文中的 `sessionId` 与 `workspaceRoot`
- `WorkflowRunResult.runId` 与 `WorkflowStepReceipt.operationId`
- `WorkflowJournalPendingAction` 中的 `journalRunId`、`journalGeneration` 与 `journalExpectedSeq`
- `journalStepId` 或映射后的 `operationId`
- `stepId`、`attempt`、`effect`、`state`、`startRev` 与 `endRev`

这些字段足以在用户明确选择 `verified_applied`、`not_applied` 或 `needs_user` 后构造 `reconcile_step` 请求。自动重放没有入口。

## 生产接线

`bootstrap.ts` 需要按本次冻结的运行上下文创建 `WorkflowJournalPort`，并同时传给 Workflow 面板运行入口与 `createWorkflowAgentToolHandler`。桌面 `dispatchTool` 适配器还需要接收第五个 `runContext` 参数，并保留 `status`、`denied`、`blocked`、`cancelled`、`originalCode`、`mutated`、`changedFiles`、`mutatedPaths` 与 `fileSummary`。

## 定向验证

```sh
cd product/app
node --test test/next-workflow-runner-hardening.test.mjs \
  test/next-workflow-authorization.test.mjs \
  test/next-command-cancellation.test.mjs \
  test/search-workflow-tools.test.mjs \
  test/rea-workflow-game.test.mjs
npm run typecheck:next
npm run verify:arch
```
