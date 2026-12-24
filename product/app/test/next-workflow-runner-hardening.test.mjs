import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { test } from "node:test";
import { register } from "tsx/esm/api";

register();

const { parseWorkflowDefinition } = await import(
  "../src-next/features/workflow/workflowParser.ts"
);
const {
  WriteScopeViolationError,
  runWorkflowDefinition,
} = await import("../src-next/features/workflow/workflowRunner.ts");
const { createDesktopWorkflowExecutor } = await import(
  "../src-next/features/workflow/workflowExecutor.ts"
);
const {
  WorkflowJournalError,
  createAgentJournalWorkflowPort,
  createDurableWorkflowJournalPort,
} = await import("../src-next/features/workflow/workflowJournal.ts");
const { dispatchWorkflowToolCall } = await import(
  "../src-next/features/agent/workflowToolDispatch.ts"
);
const { extractWorkflowMutationEvidence } = await import(
  "../src-next/features/workflow/workflowReceiptEvidence.ts"
);

function parse(definition) {
  return parseWorkflowDefinition(JSON.stringify(definition));
}

function createMemoryJournal() {
  let state;
  const events = [];
  const port = createDurableWorkflowJournalPort({
    load: () => {
      events.push("load");
      return state;
    },
    save: (next) => {
      events.push("save");
      state = structuredClone(next);
    },
  });
  return {
    port,
    events,
    snapshot: () => structuredClone(state),
  };
}

function candidate(runId, stepId, attempt = 1) {
  return {
    runId,
    stepId,
    attempt,
    operationId: `${runId}:step:${encodeURIComponent(stepId)}:attempt:${attempt}`,
    effect: "command",
  };
}

test("runContext 在整次运行中固定，并作为第五参数原样透传到真实分发", async () => {
  const definition = parse({
    name: "opaque-run-context",
    steps: [
      { id: "one", kind: "run", command: "echo one" },
      { id: "two", kind: "run", command: "echo two", needs: ["one"] },
    ],
  });
  const frozenContext = Object.freeze({ sessionId: "s1", token: "opaque" });
  const received = [];
  const executor = createDesktopWorkflowExecutor({
    async dispatchTool(call, _signal, correlation, onDispatchStart, runContext) {
      onDispatchStart?.();
      received.push({ call, correlation, runContext, argumentCount: arguments.length });
      return {
        ok: true,
        toolName: call.type,
        attempted: true,
        mutated: true,
        changedFiles: 1,
        mutatedPaths: ["src/out.txt"],
        content: "ok",
        exitCode: 0,
        correlation,
      };
    },
  });
  const journal = createMemoryJournal();
  const result = await runWorkflowDefinition(definition, {
    executeStep: executor,
    journal: journal.port,
    runContext: frozenContext,
    maxParallel: 1,
  });

  assert.equal(result.ok, true);
  assert.equal(received.length, 2);
  assert.equal(received[0].runContext, frozenContext);
  assert.equal(received[1].runContext, frozenContext);
  assert.equal(received[0].argumentCount, 5);
  assert.equal(received[0].correlation.stepId, "one");
  assert.equal(received[1].correlation.stepId, "two");
});

test("真实分发后普通异常收敛为 RESULT_UNKNOWN，continueOnError 也不放行后续副作用", async () => {
  const definition = parse({
    name: "attempted-exception",
    steps: [
      {
        id: "first",
        kind: "run",
        command: "echo first",
        continueOnError: true,
      },
      { id: "second", kind: "run", command: "echo second" },
    ],
  });
  const calls = [];
  const result = await runWorkflowDefinition(definition, {
    executeStep: async ({ step, markAttempted }) => {
      calls.push(step.id);
      markAttempted();
      throw Object.assign(new Error("transport dropped"), {
        code: "IPC_LOST",
      });
    },
    journal: createMemoryJournal().port,
    maxParallel: 1,
  });

  assert.deepEqual(calls, ["first"]);
  assert.equal(result.ok, false);
  assert.equal(result.code, "RESULT_UNKNOWN");
  assert.equal(result.originalCode, "IPC_LOST");
  assert.equal(result.resultUnknown, true);
  assert.equal(result.recheckRequired, true);
  assert.equal(result.receipts[0].code, "RESULT_UNKNOWN");
  assert.equal(result.receipts[0].originalCode, "IPC_LOST");
  assert.equal(result.receipts[0].resultUnknown, true);
  assert.equal(result.receipts[1].status, "skipped");
  assert.equal(result.receipts[1].attempted, false);
});

test("工具回执证据无损失入步骤错误与 runner receipt，并保留首错码", async () => {
  const definition = parse({
    name: "ipc-error-evidence",
    steps: [
      {
        id: "write",
        kind: "run",
        command: "edit files",
        continueOnError: true,
      },
      { id: "after", kind: "run", command: "echo after" },
    ],
  });
  const calls = [];
  const executor = createDesktopWorkflowExecutor({
    async dispatchTool(call, _signal, correlation, onDispatchStart) {
      calls.push(call.command);
      onDispatchStart?.();
      return {
        ok: false,
        toolName: call.type,
        attempted: true,
        originalCode: "IPC_ERROR",
        correlation,
        content: "write transport failed",
        exitCode: null,
        failure: { code: "IPC_ERROR", message: "write transport failed" },
        mutated: true,
        changedFiles: 2,
        mutatedPaths: ["src/a.ts", "src/b.ts"],
        fileSummary: "2 files may have changed",
      };
    },
  });
  const journal = createMemoryJournal();
  const result = await runWorkflowDefinition(definition, {
    executeStep: executor,
    journal: journal.port,
    maxParallel: 1,
  });

  assert.deepEqual(calls, ["edit files"]);
  assert.equal(result.ok, false);
  assert.equal(result.code, "RESULT_UNKNOWN");
  assert.equal(result.originalCode, "IPC_ERROR");
  assert.equal(result.resultUnknown, true);
  assert.equal(result.mutated, true);
  assert.equal(result.changedFiles, 2);
  assert.deepEqual(result.mutatedPaths, ["src/a.ts", "src/b.ts"]);
  assert.equal(result.fileSummary, "2 files may have changed");
  const receipt = result.receipts[0];
  assert.equal(receipt.attempted, true);
  assert.equal(receipt.code, "RESULT_UNKNOWN");
  assert.equal(receipt.originalCode, "IPC_ERROR");
  assert.equal(receipt.mutated, true);
  assert.equal(receipt.changedFiles, 2);
  assert.deepEqual(receipt.mutatedPaths, ["src/a.ts", "src/b.ts"]);
  assert.equal(receipt.fileSummary, "2 files may have changed");
  assert.equal(result.receipts[1].status, "skipped");

  const stored = journal.snapshot();
  const entries = Object.values(stored.runs[result.runId]);
  assert.equal(entries.length, 1);
  assert.equal(entries[0].receipt.code, "RESULT_UNKNOWN");
  assert.equal(entries[0].receipt.originalCode, "IPC_ERROR");
  assert.equal(entries[0].receipt.mutated, true);
  assert.equal(entries[0].receipt.changedFiles, 2);
  assert.deepEqual(entries[0].receipt.mutatedPaths, ["src/a.ts", "src/b.ts"]);
  assert.equal(entries[0].receipt.fileSummary, "2 files may have changed");
});

test("副作用分发前持久化 intent，终态持久化 receipt；已完成动作不再列为未决", async () => {
  const definition = parse({
    name: "journal-order",
    steps: [{ id: "write", kind: "run", command: "write result" }],
  });
  const runId = "wf_journal_order";
  const journal = createMemoryJournal();
  let sawIntentBeforeDispatch = false;
  const result = await runWorkflowDefinition(definition, {
    runId,
    journal: journal.port,
    executeStep: async () => {
      const state = journal.snapshot();
      const entry = Object.values(state.runs[runId])[0];
      sawIntentBeforeDispatch =
        entry?.intent.operationId ===
          `${runId}:step:write:attempt:1` &&
        entry?.receipt === undefined;
      return {
        attempted: true,
        mutated: true,
        changedFiles: 1,
        mutatedPaths: ["src/result.txt"],
        fileSummary: "wrote src/result.txt",
      };
    },
  });

  assert.equal(result.ok, true);
  assert.equal(sawIntentBeforeDispatch, true);
  const stored = journal.snapshot();
  const entry = stored.runs[runId][`${runId}:step:write:attempt:1`];
  assert.equal(entry.intent.effect, "command");
  assert.equal(entry.receipt.status, "done");
  assert.equal(entry.receipt.mutated, true);
  assert.equal(entry.receipt.verification, "verified");
  assert.deepEqual(
    await journal.port.recoverPending({
      runId,
      candidates: [candidate(runId, "write")],
    }),
    [],
  );
});

test("恢复未决 intent 时零分发、标记 RESULT_UNKNOWN 并跳过后续步骤", async () => {
  const runId = "wf_recovered_pending";
  const definition = parse({
    name: "recover-pending",
    steps: [
      { id: "write", kind: "run", command: "write result" },
      { id: "after", kind: "run", command: "echo after" },
    ],
  });
  const journal = createMemoryJournal();
  await journal.port.recordIntent({
    runId,
    stepId: "write",
    attempt: 1,
    operationId: `${runId}:step:write:attempt:1`,
    effect: "command",
    toolName: "task_run_capture",
    targets: [],
  });
  let dispatches = 0;
  const result = await runWorkflowDefinition(definition, {
    runId,
    journal: journal.port,
    maxParallel: 1,
    executeStep: async () => {
      dispatches += 1;
      return { attempted: true, mutated: false };
    },
  });

  assert.equal(dispatches, 0);
  assert.equal(result.ok, false);
  assert.equal(result.code, "RESULT_UNKNOWN");
  assert.equal(result.originalCode, "RECOVERED_INTENT");
  assert.equal(result.resultUnknown, true);
  assert.equal(result.recheckRequired, true);
  assert.equal(result.pendingJournalActions?.length, 1);
  assert.equal(result.pendingJournalActions?.[0].operationId, `${runId}:step:write:attempt:1`);
  assert.equal(result.receipts[0].status, "failed");
  assert.equal(result.receipts[0].attempted, true);
  assert.equal(result.receipts[0].code, "RESULT_UNKNOWN");
  assert.equal(result.receipts[0].originalCode, "RECOVERED_INTENT");
  assert.equal(result.receipts[0].mutated, null);
  assert.equal(result.receipts[1].status, "skipped");
  assert.equal(result.receipts[1].attempted, false);
});

test("缺少 journal 或 intent 持久化失败时在真实分发前 fail-closed", async () => {
  const definition = parse({
    name: "journal-fail-closed",
    steps: [{ id: "write", kind: "run", command: "touch out.txt" }],
  });
  let missingDispatch = 0;
  const missing = await runWorkflowDefinition(definition, {
    executeStep: async () => {
      missingDispatch += 1;
      return { attempted: true };
    },
  });
  assert.equal(missingDispatch, 0);
  assert.equal(missing.ok, false);
  assert.equal(missing.code, "WORKFLOW_JOURNAL_UNAVAILABLE");
  assert.equal(missing.receipts[0].blocked, true);
  assert.equal(missing.receipts[0].attempted, false);
  assert.equal(missing.receipts[0].mutated, false);

  let failingDispatch = 0;
  let receiptWrites = 0;
  const failing = await runWorkflowDefinition(definition, {
    executeStep: async () => {
      failingDispatch += 1;
      return { attempted: true };
    },
    journal: {
      async recoverPending() {
        return [];
      },
      async recordIntent() {
        throw new WorkflowJournalError(
          "WORKFLOW_JOURNAL_SESSION_NOT_SAVED",
          "session not saved",
        );
      },
      async recordReceipt() {
        receiptWrites += 1;
      },
    },
  });
  assert.equal(failingDispatch, 0);
  assert.equal(receiptWrites, 0);
  assert.equal(failing.ok, false);
  assert.equal(failing.code, "WORKFLOW_JOURNAL_SESSION_NOT_SAVED");
  assert.equal(failing.receipts[0].blocked, true);
  assert.equal(failing.receipts[0].attempted, false);
});

test("终态 receipt 持久化失败时保留真实分发事实并转为 RESULT_UNKNOWN", async () => {
  const definition = parse({
    name: "receipt-persist-failure",
    steps: [
      { id: "first", kind: "run", command: "echo first" },
      { id: "second", kind: "run", command: "echo second" },
    ],
  });
  const intents = [];
  let dispatches = 0;
  const result = await runWorkflowDefinition(definition, {
    maxParallel: 1,
    executeStep: async () => {
      dispatches += 1;
      return { attempted: true, mutated: false };
    },
    journal: {
      async recoverPending() {
        return [];
      },
      async recordIntent(intent) {
        intents.push(intent);
      },
      async recordReceipt() {
        throw new Error("disk full");
      },
    },
  });

  assert.equal(dispatches, 1);
  assert.equal(intents.length, 1);
  assert.equal(result.ok, false);
  assert.equal(result.code, "RESULT_UNKNOWN");
  assert.equal(result.originalCode, "WORKFLOW_JOURNAL_RECEIPT_FAILED");
  assert.equal(result.receipts[0].attempted, true);
  assert.equal(result.receipts[0].resultUnknown, true);
  assert.equal(result.receipts[0].mutated, false);
  assert.equal(result.receipts[1].status, "skipped");
});

test("agent_journal 端口在缺失依赖时 fail-closed，并按真实协议写 intent/receipt", async () => {
  const intent = {
    runId: "wf_agent_journal",
    stepId: "write",
    attempt: 1,
    operationId: "wf_agent_journal:step:write:attempt:1",
    effect: "command",
    toolName: "task_run_capture",
    targets: ["src/out.txt"],
  };
  const receipt = {
    runId: intent.runId,
    stepId: intent.stepId,
    attempt: 1,
    operationId: intent.operationId,
    effect: "command",
    toolOperationId: "tool_1",
    status: "failed",
    attempted: true,
    mutated: true,
    workspaceMutated: true,
    ok: false,
    code: "RESULT_UNKNOWN",
    originalCode: "IPC_ERROR",
    resultUnknown: true,
    recheckRequired: true,
    changedFiles: 1,
    mutatedPaths: ["src/out.txt"],
    fileSummary: "src/out.txt",
    verification: "unverified",
  };

  const noInvoke = createAgentJournalWorkflowPort({
    sessionId: "session-a",
    workspaceRoot: "/workspace",
  });
  await assert.rejects(
    () => noInvoke.recordIntent(intent),
    (error) =>
      error instanceof WorkflowJournalError &&
      error.code === "WORKFLOW_JOURNAL_UNAVAILABLE",
  );
  const noSession = createAgentJournalWorkflowPort({
    workspaceRoot: "/workspace",
    invoke: async () => ({}),
  });
  await assert.rejects(
    () => noSession.recordIntent(intent),
    (error) =>
      error instanceof WorkflowJournalError &&
      error.code === "WORKFLOW_JOURNAL_SESSION_NOT_SAVED",
  );
  const badRoot = createAgentJournalWorkflowPort({
    sessionId: "session-a",
    workspaceRoot: "relative/root",
    invoke: async () => ({}),
  });
  await assert.rejects(
    () => badRoot.recordIntent(intent),
    (error) =>
      error instanceof WorkflowJournalError &&
      error.code === "WORKFLOW_JOURNAL_WORKSPACE_UNAVAILABLE",
  );

  const requests = [];
  const replies = [
    { pending: false, pendingSteps: [], ledger: null },
    { pending: false, runId: intent.runId, generation: 3, seq: 1 },
    { seq: 2, pending: false, state: "running" },
    { seq: 3, pending: true, state: "reconcile" },
  ];
  const port = createAgentJournalWorkflowPort({
    sessionId: "session-a",
    workspaceRoot: "/workspace",
    origin: "interactive",
    invoke: async (request) => {
      requests.push(structuredClone(request));
      return replies.shift();
    },
  });
  assert.deepEqual(
    await port.recoverPending({
      runId: intent.runId,
      candidates: [candidate(intent.runId, "write")],
    }),
    [],
  );
  await port.recordIntent(intent);
  await port.recordReceipt(receipt);

  assert.deepEqual(requests.map((request) => request.op), [
    "recover",
    "begin",
    "intent",
    "receipt",
  ]);
  assert.deepEqual(requests[0], {
    sessionId: "session-a",
    root: "/workspace",
    op: "recover",
  });
  assert.deepEqual(requests[1], {
    sessionId: "session-a",
    root: "/workspace",
    op: "begin",
    workflowRunId: intent.runId,
    origin: "interactive",
  });
  assert.equal(requests[2].runId, intent.runId);
  assert.equal(requests[2].generation, 3);
  assert.equal(requests[2].expectedSeq, 1);
  assert.deepEqual(requests[2].data, {
    stepId: intent.operationId,
    effect: "command",
    type: "task_run_capture",
    targets: ["src/out.txt"],
  });
  assert.equal(requests[3].expectedSeq, 2);
  assert.equal(requests[3].data.stepId, intent.operationId);
  assert.equal(requests[3].data.attempted, true);
  assert.equal(requests[3].data.mutated, true);
  assert.equal(requests[3].data.reason, "RESULT_UNKNOWN");
  assert.equal(requests[3].data.verification, "unverified");
  assert.equal(requests[3].data.originalCode, "IPC_ERROR");
  assert.deepEqual(requests[3].data.mutatedPaths, ["src/out.txt"]);
});

test("agent_journal 恢复按 SHA-256 映射待核查步骤，并暴露显式核查所需最小句柄", async () => {
  const runId = "wf_hash_recovery";
  const operationId = `${runId}:step:write:attempt:1`;
  const hashedStepId = createHash("sha256").update(operationId).digest("hex");
  const definition = parse({
    name: "hash-recovery",
    steps: [
      { id: "write", kind: "run", command: "write" },
      { id: "after", kind: "run", command: "after" },
    ],
  });
  const requests = [];
  const port = createAgentJournalWorkflowPort({
    sessionId: "session-a",
    workspaceRoot: "/workspace",
    invoke: async (request) => {
      requests.push(structuredClone(request));
      return {
        pending: true,
        runId: "journal-run",
        generation: 4,
        seq: 9,
        state: "reconcile",
        pendingSteps: [
          {
            stepId: hashedStepId,
            effect: "command",
            state: "unknown",
            startRev: 2,
            endRev: null,
          },
        ],
      };
    },
  });
  let dispatches = 0;
  const result = await runWorkflowDefinition(definition, {
    runId,
    journal: port,
    executeStep: async () => {
      dispatches += 1;
      return { attempted: true };
    },
  });

  assert.equal(dispatches, 0);
  assert.equal(requests.length, 1);
  assert.equal(result.code, "RESULT_UNKNOWN");
  assert.equal(result.pendingJournalActions?.length, 1);
  assert.deepEqual(result.pendingJournalActions?.[0], {
    runId,
    stepId: "write",
    attempt: 1,
    operationId,
    effect: "command",
    state: "unknown",
    startRev: 2,
    endRev: null,
    journalStepId: hashedStepId,
    journalRunId: "journal-run",
    journalGeneration: 4,
    journalExpectedSeq: 9,
  });
  assert.equal(result.receipts[0].originalCode, "RECOVERED_INTENT");
  assert.equal(result.receipts[1].status, "skipped");
});

test("browser_check 不再按只读分类，缺少 journal 时必须在分发前阻断", async () => {
  const definition = parse({
    name: "browser-check-journal",
    steps: [{ id: "browser", kind: "browser_check", command: "return true" }],
  });
  let dispatches = 0;
  const result = await runWorkflowDefinition(definition, {
    executeStep: async () => {
      dispatches += 1;
      return { attempted: true, mutated: false };
    },
  });
  assert.equal(dispatches, 0);
  assert.equal(result.ok, false);
  assert.equal(result.code, "WORKFLOW_JOURNAL_UNAVAILABLE");
  assert.equal(result.receipts[0].status, "blocked");
});

test("真实变更证据优先于 kind，且通用 files 列表不会被误判为文件变更", async () => {
  assert.deepEqual(
    extractWorkflowMutationEvidence({
      raw: { files: ["src/a.ts", "src/b.ts"], path: "src/a.ts" },
    }),
    {},
  );

  const readDefinition = parse({
    name: "read-receipt-mutation",
    steps: [{ id: "read", kind: "read", command: "src/a.ts" }],
  });
  const readResult = await runWorkflowDefinition(readDefinition, {
    executeStep: async () => ({
      attempted: true,
      mutated: true,
      changedFiles: 1,
      mutatedPaths: ["src/a.ts"],
      fileSummary: "read tool unexpectedly reported a write",
    }),
  });
  assert.equal(readResult.ok, true);
  assert.equal(readResult.mutated, true);
  assert.equal(readResult.changedFiles, 1);
  assert.deepEqual(readResult.mutatedPaths, ["src/a.ts"]);
  assert.equal(readResult.receipts[0].mutated, true);

  const commandDefinition = parse({
    name: "command-receipt-no-mutation",
    steps: [{ id: "run", kind: "run", command: "echo read-only" }],
  });
  const commandResult = await runWorkflowDefinition(commandDefinition, {
    journal: createMemoryJournal().port,
    executeStep: async () => ({
      attempted: true,
      mutated: false,
      changedFiles: 0,
      fileSummary: "no files changed",
    }),
  });
  assert.equal(commandResult.ok, true);
  assert.equal(commandResult.mutated, false);
  assert.equal(commandResult.changedFiles, 0);
  assert.equal(commandResult.receipts[0].recheckRequired, undefined);
});

test("声明写入目标但工具未回传变更证据时保留目标摘要并标记待核查", async () => {
  const definition = parse({
    name: "declared-target-needs-evidence",
    writeScope: ["src"],
    steps: [
      {
        id: "write",
        kind: "run",
        command: "touch src/out.txt",
        writeTargets: ["src/out.txt"],
      },
    ],
  });
  const executor = createDesktopWorkflowExecutor({
    async dispatchTool(call, _signal, correlation) {
      return {
        ok: true,
        toolName: call.type,
        attempted: true,
        correlation,
        content: "ok",
        exitCode: 0,
      };
    },
  });
  const result = await runWorkflowDefinition(definition, {
    executeStep: executor,
    journal: createMemoryJournal().port,
  });

  assert.equal(result.ok, false);
  assert.equal(result.code, "RESULT_UNKNOWN");
  assert.equal(result.originalCode, "WRITE_RESULT_UNVERIFIED");
  assert.equal(result.resultUnknown, true);
  assert.equal(result.recheckRequired, true);
  assert.deepEqual(result.receipts[0].mutatedPaths, [], "已批准目标不代表真实变更");
  assert.equal(result.receipts[0].attempted, true);
  assert.equal(result.receipts[0].resultUnknown, true);

  const explicitNoChange = createDesktopWorkflowExecutor({
    async dispatchTool(call, _signal, correlation) {
      return {
        ok: true,
        toolName: call.type,
        attempted: true,
        mutated: false,
        changedFiles: 0,
        correlation,
        content: "already up to date",
        exitCode: 0,
      };
    },
  });
  const noChangeResult = await runWorkflowDefinition(definition, {
    executeStep: explicitNoChange,
    journal: createMemoryJournal().port,
  });
  assert.equal(noChangeResult.ok, true);
  assert.equal(noChangeResult.mutated, false);
  assert.equal(noChangeResult.changedFiles, 0);
});

test("生产执行器调用 assertWriteAllowed，并拒绝对越界 writeTargets 发起分发", async () => {
  const definition = parse({
    name: "write-target-check",
    writeScope: ["src"],
    steps: [
      {
        id: "write",
        kind: "run",
        command: "touch src/out.txt",
        writeTargets: ["src/out.txt"],
      },
    ],
  });
  const step = definition.steps[0];
  let dispatches = 0;
  const executor = createDesktopWorkflowExecutor({
    async dispatchTool() {
      dispatches += 1;
      return { ok: true, content: "should not run", attempted: true };
    },
  });
  const checked = [];
  await assert.rejects(
    () =>
      executor({
        step,
        signal: new AbortController().signal,
        results: {},
        runId: "wf_write_target",
        attempt: 1,
        operationId: "wf_write_target:step:write:attempt:1",
        assertWriteAllowed(target) {
          checked.push(target);
          throw new WriteScopeViolationError(target, ["src"], "outside scope");
        },
        markAttempted() {},
      }),
    (error) =>
      error instanceof Error && error.code === "WRITE_SCOPE_VIOLATION",
  );
  assert.deepEqual(checked, ["src/out.txt"]);
  assert.equal(dispatches, 0);
});

test("workflowToolDispatch 无损保留 denied/blocked/cancelled/resultUnknown 与首错码", async () => {
  const call = { type: "workflow", script: "{}" };
  const request = {
    operationId: "outer_1",
    toolName: "workflow",
    call,
    raw: {},
    signal: new AbortController().signal,
  };

  const denied = await dispatchWorkflowToolCall({
    ...request,
    handler: async () => ({
      ok: false,
      denied: true,
      code: "USER_DENIED",
      content: "denied",
    }),
  });
  assert.equal(denied.status, "denied");
  assert.equal(denied.denied, true);
  assert.equal(denied.attempted, false);
  assert.equal(denied.failure?.code, "USER_DENIED");
  assert.equal(denied.failure?.originalCode, "USER_DENIED");
  assert.equal(denied.resultUnknown, undefined);

  const blocked = await dispatchWorkflowToolCall({
    ...request,
    handler: async () => ({
      ok: false,
      blocked: true,
      attempted: false,
      code: "PREFLIGHT_BLOCKED",
      content: "blocked",
    }),
  });
  assert.equal(blocked.status, "failed");
  assert.equal(blocked.blocked, true);
  assert.equal(blocked.attempted, false);
  assert.equal(blocked.failure?.code, "PREFLIGHT_BLOCKED");
  assert.equal(blocked.failure?.originalCode, "PREFLIGHT_BLOCKED");
  assert.equal(blocked.resultUnknown, undefined);

  const cancelledBeforeStart = await dispatchWorkflowToolCall({
    ...request,
    handler: async () => ({
      ok: false,
      cancelled: true,
      attempted: false,
      code: "USER_CANCELLED",
      content: "cancelled",
    }),
  });
  assert.equal(cancelledBeforeStart.status, "cancelled");
  assert.equal(cancelledBeforeStart.cancelled, true);
  assert.equal(cancelledBeforeStart.attempted, false);
  assert.equal(cancelledBeforeStart.failure?.code, "USER_CANCELLED");
  assert.equal(cancelledBeforeStart.failure?.originalCode, "USER_CANCELLED");
  assert.equal(cancelledBeforeStart.resultUnknown, undefined);

  const cancelledAfterStart = await dispatchWorkflowToolCall({
    ...request,
    handler: async () => ({
      ok: false,
      cancelled: true,
      attempted: true,
      code: "CANCEL_PENDING",
      content: "cancel pending",
      changedFiles: 1,
      mutatedPaths: ["src/a.ts"],
    }),
  });
  assert.equal(cancelledAfterStart.status, "cancelled");
  assert.equal(cancelledAfterStart.cancelled, true);
  assert.equal(cancelledAfterStart.attempted, true);
  assert.equal(cancelledAfterStart.resultUnknown, true);
  assert.equal(cancelledAfterStart.failure?.code, "RESULT_UNKNOWN");
  assert.equal(cancelledAfterStart.failure?.originalCode, "CANCEL_PENDING");
  assert.equal(cancelledAfterStart.changedFiles, 1);
  assert.deepEqual(cancelledAfterStart.mutatedPaths, ["src/a.ts"]);

  const ipcFailure = await dispatchWorkflowToolCall({
    ...request,
    handler: async () => ({
      ok: false,
      attempted: true,
      code: "IPC_ERROR",
      content: "ipc lost",
      mutated: true,
      changedFiles: 2,
      mutatedPaths: ["src/a.ts", "src/b.ts"],
      fileSummary: "2 files may have changed",
    }),
  });
  assert.equal(ipcFailure.status, "failed");
  assert.equal(ipcFailure.ok, false);
  assert.equal(ipcFailure.attempted, true);
  assert.equal(ipcFailure.resultUnknown, true);
  assert.equal(ipcFailure.recheckRequired, true);
  assert.equal(ipcFailure.failure?.code, "RESULT_UNKNOWN");
  assert.equal(ipcFailure.failure?.originalCode, "IPC_ERROR");
  assert.equal(ipcFailure.mutated, true);
  assert.equal(ipcFailure.changedFiles, 2);
  assert.deepEqual(ipcFailure.mutatedPaths, ["src/a.ts", "src/b.ts"]);
  assert.equal(ipcFailure.fileSummary, "2 files may have changed");

  const unverifiedSuccess = await dispatchWorkflowToolCall({
    ...request,
    handler: async () => ({
      ok: true,
      attempted: true,
      recheckRequired: true,
      code: "WRITE_RESULT_UNVERIFIED",
      content: "write returned without evidence",
    }),
  });
  assert.equal(unverifiedSuccess.ok, false);
  assert.equal(unverifiedSuccess.status, "failed");
  assert.equal(unverifiedSuccess.resultUnknown, true);
  assert.equal(unverifiedSuccess.failure?.code, "RESULT_UNKNOWN");
  assert.equal(unverifiedSuccess.failure?.originalCode, "WRITE_RESULT_UNVERIFIED");
});

test("两轮共用会话各有独立运行标识和 finish，终态写入失败不能报成功", async () => {
  const definition = parse({name:"finish",steps:[{id:"one",kind:"run",command:"echo done"}]});
  for (const runId of ["wf_first", "wf_second", "wf_lost"]) {
    const calls = [];
    const journal = createAgentJournalWorkflowPort({
      sessionId:"s",workspaceRoot:"/fixture",
      async invoke(req) {
        calls.push(req);
        if (req.op === "recover") return {pending:false,state:"running",runId:"prior",generation:1,seq:2};
        if (req.op === "begin") return {runId:req.workflowRunId,generation:2,seq:1};
        if (req.op === "finish" && runId === "wf_lost") throw new Error("STORE_BUSY");
        return {seq:req.expectedSeq+1,pending:false,state:req.op === "finish" ? "terminal" : "running"};
      },
    });
    const result = await runWorkflowDefinition(definition, {
      runId, journal, executeStep:async () => ({attempted:true,mutated:false,ok:true}),
    });
    assert.deepEqual(calls.map(c=>c.op),["recover","begin","intent","receipt","finish"]);
    assert.equal(calls[1].workflowRunId,runId);
    assert.ok(calls.slice(2).every(c=>c.runId===runId));
    assert.equal(calls[4].expectedSeq,3);
    assert.equal(calls[4].data.outcome,"success");
    assert.equal(result.ok,runId !== "wf_lost");
    if (!result.ok) assert.equal(result.code,"RESULT_UNKNOWN");
  }
});
