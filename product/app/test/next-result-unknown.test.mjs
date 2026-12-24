import assert from "node:assert/strict";
import { test } from "node:test";
import { register } from "tsx/esm/api";

register();

const {
  classifyTermtaskResult,
  createDesktopToolDispatch,
  createEvidenceLedger,
  isExecutionUnknown,
  runToolLoop,
} = await import("../src-next/features/agent/index.ts");

const ROOT = "/workspace/result-unknown";

function writeCall(id = "write-1") {
  return {
    id,
    name: "write",
    args: { path: "src/out.ts", content: "export const value = 1;\n" },
  };
}

async function runWrite(dispatch, signal) {
  const ledger = createEvidenceLedger(ROOT);
  const result = await runToolLoop("write one file", {
    root: ROOT,
    ledger,
    mode: "auto",
    maxRounds: 2,
    ...(signal ? { signal } : {}),
    model: async ({ round }) =>
      round === 0
        ? { text: "writing", calls: [writeCall()] }
        : { text: "done", calls: [] },
    dispatch,
  });
  return { ledger, result };
}

function basePorts(files = {}) {
  return {
    files,
    tasks: {
      async taskRunCapture() {
        throw new Error("task port should not be called");
      },
    },
    ai: {
      async webSearch() {
        return "";
      },
      async webFetch() {
        return "";
      },
    },
    machine: {
      async probeCommand() {
        return { ok: true, text: "" };
      },
    },
  };
}

test("真实分发抛错后取消仍保留尝试证据并锁 RESULT_UNKNOWN", async () => {
  const controller = new AbortController();
  const { ledger, result } = await runWrite(async () => {
    controller.abort("USER_STOP");
    throw new Error("IPC transport closed after dispatch");
  }, controller.signal);

  assert.equal(result.outcome, "cancelled");
  const receipt = result.receipts[0];
  assert.equal(receipt?.status, "failed");
  assert.equal(receipt?.failure?.code, "RESULT_UNKNOWN");
  assert.equal(receipt?.attempted, true);
  assert.equal(receipt?.mutated, true);
  assert.equal(receipt?.recheckRequired, true);
  assert.match(receipt?.content ?? "", /IPC transport closed/);
  assert.equal(ledger.blockedReason(), "RESULT_UNKNOWN");
  assert.equal(result.gate.status, "RESULT_UNKNOWN");
});

test("recheckRequired 的真实副作用回执统一归并为 RESULT_UNKNOWN", async () => {
  const { ledger, result } = await runWrite(async () => ({
    status: "failed",
    ok: false,
    attempted: true,
    mutated: true,
    changedFiles: 3,
    mutatedPaths: ["src/a.ts", "src/b.ts", "src/c.ts"],
    recheckRequired: true,
    content: "command timed out after partial execution",
    failure: { attempted: true, code: "TIMEOUT", message: "timed out" },
  }));

  const receipt = result.receipts[0];
  assert.equal(receipt?.failure?.code, "RESULT_UNKNOWN");
  assert.equal(receipt?.recheckRequired, true);
  assert.equal(receipt?.attempted, true);
  assert.equal(receipt?.mutated, true);
  assert.equal(receipt?.changedFiles, 3);
  assert.deepEqual(receipt?.mutatedPaths, ["src/a.ts", "src/b.ts", "src/c.ts"]);
  assert.equal(receipt?.failure?.message, "timed out");
  assert.equal(receipt?.raw?.failure?.code, "TIMEOUT");
  assert.equal(ledger.blockedReason(), "RESULT_UNKNOWN");
  assert.equal(result.gate.status, "RESULT_UNKNOWN");

  const unknown = { completed: true, ok: true, recheckRequired: true };
  assert.equal(isExecutionUnknown(unknown), true);
  assert.equal(classifyTermtaskResult(unknown).checkReason, "RESULT_UNKNOWN");
});

test("矛盾 attempted=false 不掩盖 recheckRequired 并保留结构化测试报告", async () => {
  const { ledger, result } = await runWrite(async () => ({
    status: "failed",
    ok: false,
    attempted: false,
    recheckRequired: true,
    content: "flow reached an uncertain step",
    assertions: [{ ok: true }, { ok: false }],
    testReport: {
      discovered: 2,
      passed: 1,
      failed: 1,
      skipped: 0,
      reportComplete: false,
    },
  }));

  const receipt = result.receipts[0];
  assert.equal(receipt?.failure?.code, "RESULT_UNKNOWN");
  assert.equal(receipt?.attempted, true);
  assert.equal(receipt?.recheckRequired, true);
  assert.deepEqual(receipt?.assertions, [{ ok: true }, { ok: false }]);
  assert.deepEqual(receipt?.testReport, {
    discovered: 2,
    passed: 1,
    failed: 1,
    skipped: 0,
    reportComplete: false,
  });
  assert.equal(ledger.blockedReason(), "RESULT_UNKNOWN");
});

test("桌面分发器不把已分发的写异常伪装成 mutated=false 的确定失败", async () => {
  let calls = 0;
  const dispatch = createDesktopToolDispatch({
    getWorkspaceRoot: () => ROOT,
    ipcPorts: basePorts({
      async writeTextFileIfUnchangedHashed() {
        calls += 1;
        throw new Error("IPC response lost while writing");
      },
    }),
  });

  const direct = await dispatch(
    { type: "write", path: "src/out.ts", content: "x" },
    new AbortController().signal,
  );
  assert.equal(calls, 1);
  assert.equal(direct.status, "failed");
  assert.equal(direct.attempted, true);
  assert.equal(direct.mutated, true);
  assert.equal(direct.recheckRequired, true);
  assert.equal(direct.failure?.code, "IPC_ERROR");

  const { ledger, result } = await runWrite(dispatch);
  assert.equal(calls, 2);
  assert.equal(result.outcome, "incomplete");
  assert.equal(result.receipts[0]?.failure?.code, "RESULT_UNKNOWN");
  assert.equal(result.receipts[0]?.mutated, true);
  assert.equal(result.receipts[0]?.recheckRequired, true);
  assert.equal(ledger.blockedReason(), "RESULT_UNKNOWN");
  assert.equal(result.gate.status, "RESULT_UNKNOWN");
});

test("桌面命令 IPC 异常不伪装确定失败，真实分发后取消保留可能变更", async () => {
  const failingCommand = createDesktopToolDispatch({
    getWorkspaceRoot: () => ROOT,
    ipcPorts: {
      ...basePorts(),
      tasks: {
        async taskRunCapture() {
          throw new Error("command IPC response lost");
        },
      },
    },
  });
  const commandReceipt = await failingCommand(
    { type: "task_run_capture", command: "touch out.txt" },
    new AbortController().signal,
  );
  assert.equal(commandReceipt.status, "failed");
  assert.equal(commandReceipt.attempted, true);
  assert.equal(commandReceipt.mutated, true);
  assert.equal(commandReceipt.recheckRequired, true);
  assert.equal(commandReceipt.failure?.code, "IPC_ERROR");

  const controller = new AbortController();
  let notifyStarted;
  const started = new Promise((resolve) => {
    notifyStarted = resolve;
  });
  const cancellingWrite = createDesktopToolDispatch({
    getWorkspaceRoot: () => ROOT,
    ipcPorts: basePorts({
      async writeTextFileIfUnchangedHashed() {
        notifyStarted();
        await new Promise((_, reject) => {
          controller.signal.addEventListener(
            "abort",
            () => reject(new Error("write cancelled in flight")),
            { once: true },
          );
        });
      },
    }),
  });
  const pending = cancellingWrite(
    { type: "write", path: "src/out.ts", content: "x" },
    controller.signal,
  );
  await started;
  controller.abort("USER_STOP");
  const cancelled = await pending;
  assert.equal(cancelled.status, "cancelled");
  assert.equal(cancelled.attempted, true);
  assert.equal(cancelled.mutated, true);
  assert.equal(cancelled.recheckRequired, true);
});

test("分发前中止与显式 attempted=false 保持零执行且不锁账本", async () => {
  let calls = 0;
  const dispatch = createDesktopToolDispatch({
    getWorkspaceRoot: () => ROOT,
    ipcPorts: basePorts({
      async writeTextFileIfUnchangedHashed() {
        calls += 1;
        return "unexpected";
      },
    }),
  });
  const aborted = new AbortController();
  aborted.abort("STOP_BEFORE_DISPATCH");
  const preDispatch = await dispatch(
    { type: "write", path: "src/out.ts", content: "x" },
    aborted.signal,
  );
  assert.equal(calls, 0);
  assert.equal(preDispatch.status, "cancelled");
  assert.equal(preDispatch.attempted, false);
  assert.equal(preDispatch.mutated, false);
  assert.equal(preDispatch.recheckRequired, undefined);

  const controller = new AbortController();
  const zeroExecution = await runWrite(async () => {
    controller.abort("STOP_ZERO_EXECUTION");
    return {
      status: "cancelled",
      ok: false,
      attempted: false,
      mutated: false,
      content: "rejected before side effect",
      failure: { attempted: false, code: "CANCELLED", message: "not executed" },
    };
  }, controller.signal);
  assert.equal(zeroExecution.result.outcome, "cancelled");
  assert.equal(zeroExecution.result.receipts[0]?.status, "cancelled");
  assert.equal(zeroExecution.result.receipts[0]?.attempted, false);
  assert.equal(zeroExecution.result.receipts[0]?.mutated, false);
  assert.equal(zeroExecution.result.receipts[0]?.recheckRequired, undefined);
  assert.equal(zeroExecution.ledger.rev(), 0);
  assert.equal(zeroExecution.ledger.blockedReason(), null);
});

test("只读调用异常保持普通失败，不升级为 RESULT_UNKNOWN", async () => {
  const dispatch = createDesktopToolDispatch({
    getWorkspaceRoot: () => ROOT,
    ipcPorts: basePorts({
      async readTextFile() {
        throw new Error("read transport failed");
      },
    }),
  });
  const receipt = await dispatch(
    { type: "read_file", path: "src/out.ts" },
    new AbortController().signal,
  );
  assert.equal(receipt.status, "failed");
  assert.equal(receipt.attempted, true);
  assert.equal(receipt.mutated, false);
  assert.equal(receipt.recheckRequired, undefined);
  assert.equal(receipt.failure?.code, "IPC_ERROR");
});
