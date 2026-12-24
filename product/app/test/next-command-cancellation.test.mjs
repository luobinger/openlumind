import assert from "node:assert/strict";
import { test } from "node:test";
import { register } from "tsx/esm/api";

register();

const { createDesktopToolDispatch } = await import(
  "../src-next/features/agent/desktopToolDispatch.ts"
);
const { createDesktopWorkflowExecutor } = await import(
  "../src-next/features/workflow/workflowExecutor.ts"
);
const { parseWorkflowDefinition } = await import(
  "../src-next/features/workflow/workflowParser.ts"
);
const { runWorkflowDefinition } = await import(
  "../src-next/features/workflow/workflowRunner.ts"
);
const { createDurableWorkflowJournalPort } = await import(
  "../src-next/features/workflow/workflowJournal.ts"
);

function memoryJournal() {
  let state;
  return createDurableWorkflowJournalPort({
    load: () => state,
    save: (next) => {
      state = structuredClone(next);
    },
  });
}

function taskResult(overrides = {}) {
  return {
    effectiveTimeoutSecs: 30,
    spoolPaths: [],
    code: 0,
    stdout: "",
    stderr: "",
    combined: "[exit 0] ok",
    stdoutBytes: 0,
    stderrBytes: 0,
    truncated: false,
    timedOut: false,
    diagnostics: {
      exitCode: 0,
      signal: null,
      timedOut: false,
      cancelled: false,
      waitingForInput: false,
      stdinProbeSecs: null,
      truncated: false,
      outputBytes: 0,
      readError: null,
    },
    cancelled: false,
    sandbox: "seatbelt",
    sandboxDenied: false,
    sandboxBroken: false,
    ...overrides,
  };
}

function dispatchWithTasks(tasks) {
  return createDesktopToolDispatch({
    getWorkspaceRoot: () => "/fixture",
    getSessionId: () => "session-a",
    ipcPorts: {
      files: {},
      tasks,
      ai: { webSearch: async () => "", webFetch: async () => "" },
      machine: { probeCommand: async () => ({ ok: true, text: "" }) },
    },
  });
}

test("Workflow shell 向真实命令传递数值 captureId 与 writeScope", async () => {
  const calls = [];
  const dispatch = dispatchWithTasks({
    async taskRunCapture(args) {
      calls.push(args);
      return taskResult();
    },
  });
  const executor = createDesktopWorkflowExecutor({
    dispatchTool: (call, signal, correlation, onDispatchStart) => {
      onDispatchStart?.();
      return dispatch(call, signal, correlation);
    },
  });
  const definition = parseWorkflowDefinition(
    JSON.stringify({
      name: "scoped-command",
      writeScope: ["docs"],
      steps: [{ id: "run", kind: "run", command: "touch docs/out.txt" }],
    }),
  );
  const result = await runWorkflowDefinition(definition, {
    executeStep: executor,
    journal: memoryJournal(),
  });
  assert.equal(result.ok, true);
  assert.equal(calls.length, 1);
  assert.equal(typeof calls[0].captureId, "number");
  assert.ok(Number.isSafeInteger(calls[0].captureId));
  assert.ok(calls[0].captureId > 0);
  assert.deepEqual(calls[0].writeScope, ["docs"]);
  assert.equal(calls[0].sandbox, true);
});

test("命令取消等待 taskCancelCapture 与最终 TaskRunResult，并标记待核查", async () => {
  const controller = new AbortController();
  let captureId;
  let cancelCalled;
  const cancelSignal = new Promise((resolve) => {
    cancelCalled = resolve;
  });
  const tasks = {
    async taskRunCapture(args) {
      captureId = args.captureId;
      await cancelSignal;
      return taskResult({
        code: -1,
        combined: "[interrupted] cancelled",
        cancelled: true,
        diagnostics: {
          exitCode: null,
          signal: "signal 15",
          timedOut: false,
          cancelled: true,
          waitingForInput: false,
          stdinProbeSecs: null,
          truncated: false,
          outputBytes: 0,
          readError: null,
        },
      });
    },
    async taskCancelCapture({ captureId: cancelledId }) {
      assert.equal(cancelledId, captureId);
      cancelCalled();
      return true;
    },
  };
  const dispatch = dispatchWithTasks(tasks);
  const pending = dispatch(
    { type: "task_run_capture", command: "sleep 30" },
    controller.signal,
  );
  while (captureId === undefined) {
    await new Promise((resolve) => setTimeout(resolve, 1));
  }
  controller.abort("user-cancelled");
  const receipt = await pending;

  assert.equal(receipt.status, "cancelled");
  assert.equal(receipt.attempted, true);
  assert.equal(receipt.recheckRequired, true);
  assert.equal(receipt.raw.cancelled, true);
});

test("沙箱启动前 fail-closed 返回未执行，不冒充普通命令失败", async () => {
  const dispatch = dispatchWithTasks({
    async taskRunCapture() {
      throw new Error(
        "[BLOCKED] 没执行：当前环境无法启用沙箱，已拒绝运行命令。",
      );
    },
  });
  const receipt = await dispatch(
    { type: "task_run_capture", command: "touch x" },
    new AbortController().signal,
  );
  assert.equal(receipt.ok, false);
  assert.equal(receipt.status, "failed");
  assert.equal(receipt.attempted, false);
  assert.equal(receipt.failure.code, "SANDBOX_BLOCKED");
});

test("运行期 sandboxBroken 不得作为成功回执", async () => {
  const dispatch = dispatchWithTasks({
    async taskRunCapture() {
      return taskResult({
        code: 1,
        stderr: "sandbox_apply: Operation not permitted",
        combined: "[ERROR] sandbox_apply: Operation not permitted",
        sandboxBroken: true,
      });
    },
  });
  const receipt = await dispatch(
    { type: "task_run_capture", command: "touch x" },
    new AbortController().signal,
  );
  assert.equal(receipt.ok, false);
  assert.equal(receipt.status, "failed");
  assert.equal(receipt.attempted, true);
  assert.equal(receipt.recheckRequired, true);
  assert.equal(receipt.failure.code, "SANDBOX_BROKEN");
});

test("命令回执缺少真实沙箱或声明 none 时不得判为成功", async () => {
  for (const sandbox of ["none", ""]) {
    const dispatch = dispatchWithTasks({
      async taskRunCapture() {
        return taskResult({ code: 0, sandbox });
      },
    });
    const receipt = await dispatch(
      { type: "task_run_capture", command: "touch x" },
      new AbortController().signal,
    );
    assert.equal(receipt.ok, false);
    assert.equal(receipt.status, "failed");
    assert.equal(receipt.attempted, true);
    assert.equal(receipt.recheckRequired, true);
    assert.equal(receipt.failure.code, "SANDBOX_BROKEN");
  }
});

test("writeTargets 只把 Rust 取证的实际变化带入步骤回执，缺证据时阻断", async () => {
  const targets = ["docs/out.txt", "docs/same.txt"];
  const definition = parseWorkflowDefinition(JSON.stringify({
    name: "target-proof", writeScope: ["docs"],
    steps: [{id:"write", kind:"run", command:"touch docs/out.txt", writeTargets:targets},
      {id:"after", kind:"report", needs:["write"]}],
  }));
  for (const changes of [[targets[0]], [], null]) {
    let sent;
    const dispatch = dispatchWithTasks({ async taskRunCapture(args) {
      sent = args.writeTargets;
      return taskResult({targetChanges:changes});
    }});
    const result = await runWorkflowDefinition(definition, {
      executeStep: createDesktopWorkflowExecutor({ dispatchTool: dispatch }), journal: memoryJournal(),
    });
    assert.deepEqual(sent, targets);
    assert.equal(result.ok, changes !== null);
    assert.deepEqual(result.receipts[0].mutatedPaths, changes ?? []);
    assert.equal(result.receipts[1].status, changes === null ? "skipped" : "done");
    if (changes) assert.equal(result.receipts[0].changedFiles, changes.length);
    else assert.equal(result.code, "RESULT_UNKNOWN");
  }
});
