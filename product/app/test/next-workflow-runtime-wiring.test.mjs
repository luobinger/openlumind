import assert from "node:assert/strict";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { register } from "tsx/esm/api";

register({
  tsconfig: fileURLToPath(
    new URL("../tsconfig.next.json", import.meta.url),
  ),
});

const { createWorkflowRuntimeWiring } = await import(
  "../src-next/app/workflowRuntimeWiring.ts"
);
const { createWorkflowRunRegistry } = await import(
  "../src-next/app/workflowRunRegistry.ts"
);
const { createWorkflowRunContext } = await import(
  "../src-next/core/security/workflowRunContext.ts"
);

function snapshot(overrides = {}) {
  return createWorkflowRunContext({
    mode: "agent",
    sessionId: "session-a",
    workspaceRoot: "/fixture/project-a",
    agentTeamEnabled: true,
    securityPolicyFingerprint: '["ask",true]',
    ...overrides,
  });
}

function journalIntent(runContext) {
  return {
    runId: `run-${runContext.sessionId}`,
    stepId: "write",
    attempt: 1,
    operationId: `run-${runContext.sessionId}:write:attempt:1`,
    effect: "write",
    toolName: "file_write",
    targets: ["src/result.txt"],
  };
}

test("Workflow 运行快照只接受指纹完整匹配的冻结上下文", () => {
  const wiring = createWorkflowRuntimeWiring({
    captureRunContext: () => snapshot(),
    registry: createWorkflowRunRegistry(),
    invokeJournal: async () => ({ pending: false, state: "idle" }),
  });
  const valid = snapshot();

  const frozen = wiring.freezeRunContext(JSON.parse(JSON.stringify(valid)));
  assert.deepEqual(frozen, valid);
  assert.equal(Object.isFrozen(frozen), true);
  assert.notEqual(frozen, valid, "应返回重新构造的冻结副本");

  for (const invalid of [
    null,
    undefined,
    [],
    "session-a",
    { ...valid, version: 2 },
    { ...valid, fingerprint: "forged" },
    { ...valid, mode: "plan" },
    { ...valid, sessionId: "session-b" },
    { ...valid, workspaceRoot: "/fixture/project-b" },
    { ...valid, securityPolicyFingerprint: '["strict",true]' },
  ]) {
    assert.throws(
      () => wiring.freezeRunContext(invalid),
      /Workflow 运行上下文/,
      `应拒绝伪造或无效快照：${JSON.stringify(invalid)}`,
    );
  }

  const sanitized = wiring.freezeRunContext({
    ...valid,
    credential: "must-not-escape",
  });
  assert.equal("credential" in sanitized, false);
});

test("Workflow journal 固定绑定创建时快照的会话与工作区", async () => {
  const requests = [];
  const bound = snapshot();
  const live = snapshot({
    sessionId: "session-live",
    workspaceRoot: "/fixture/project-live",
  });
  const wiring = createWorkflowRuntimeWiring({
    captureRunContext: () => live,
    registry: createWorkflowRunRegistry(),
    invokeJournal: async (request) => {
      requests.push(request);
      if (request.op === "recover") {
        return { pending: false, state: "idle" };
      }
      if (request.op === "begin") {
        return { runId: request.workflowRunId, generation: 1, seq: 10 };
      }
      if (request.op === "intent") {
        return { seq: 11, pending: false };
      }
      throw new Error(`unexpected op: ${request.op}`);
    },
  });

  const journal = wiring.createJournal(JSON.parse(JSON.stringify(bound)));
  await journal.recordIntent(journalIntent(bound));

  assert.deepEqual(
    requests.map((request) => request.op),
    ["recover", "begin", "intent"],
  );
  for (const request of requests) {
    assert.equal(request.sessionId, bound.sessionId);
    assert.equal(request.root, bound.workspaceRoot);
    assert.notEqual(request.sessionId, live.sessionId);
    assert.notEqual(request.root, live.workspaceRoot);
  }

  const before = requests.length;
  assert.throws(
    () => wiring.createJournal({ ...bound, fingerprint: "forged" }),
    /Workflow 运行上下文快照无效/,
  );
  assert.equal(requests.length, before, "无效快照不得触发 journal IPC");
});

test("Workflow 面板运行端口返回真实上下文指纹并原样委托运行登记", () => {
  const captured = snapshot();
  const registration = {
    runId: "wf_panel",
    contextKey: captured.fingerprint,
    abort: () => undefined,
  };
  const unregister = () => undefined;
  let captureCalls = 0;
  let receivedRegistration;
  let registryReceiver;
  const registry = {
    register(value) {
      registryReceiver = this;
      receivedRegistration = value;
      return unregister;
    },
    cancelWhere: () => 0,
    cancelAll: () => 0,
    size: () => 1,
  };
  const wiring = createWorkflowRuntimeWiring({
    captureRunContext: () => {
      captureCalls += 1;
      return captured;
    },
    registry,
    invokeJournal: async () => ({ pending: false, state: "idle" }),
  });

  const panelContext = wiring.panelRuntime.captureRunContext();
  assert.equal(captureCalls, 1);
  assert.equal(panelContext.runContext, captured);
  assert.equal(panelContext.contextKey, captured.fingerprint);
  assert.equal(
    panelContext.contextKey,
    createWorkflowRunContext(captured).fingerprint,
  );

  const actualUnregister =
    wiring.panelRuntime.registerRun(registration);
  assert.equal(registryReceiver, registry);
  assert.equal(receivedRegistration, registration);
  assert.equal(actualUnregister, unregister);
});

test("Workflow 运行接线缺少必要持久化条件时在分发前拒绝", async () => {
  const valid = snapshot();
  const intent = journalIntent(valid);

  const noInvoke = createWorkflowRuntimeWiring({
    captureRunContext: () => valid,
    registry: createWorkflowRunRegistry(),
    invokeJournal: undefined,
  });
  await assert.rejects(
    noInvoke.createJournal(valid).recordIntent(intent),
    (error) =>
      error?.code === "WORKFLOW_JOURNAL_UNAVAILABLE" &&
      /已停止真实分发/.test(error.message),
  );

  let invoked = 0;
  const invokeJournal = async () => {
    invoked += 1;
    return { pending: false, state: "idle" };
  };
  const wiring = createWorkflowRuntimeWiring({
    captureRunContext: () => valid,
    registry: createWorkflowRunRegistry(),
    invokeJournal,
  });

  const unsaved = snapshot({ sessionId: null });
  await assert.rejects(
    wiring.createJournal(unsaved).recordIntent(journalIntent(unsaved)),
    (error) =>
      error?.code === "WORKFLOW_JOURNAL_SESSION_NOT_SAVED" &&
      /已停止真实分发/.test(error.message),
  );

  const relativeRoot = snapshot({ workspaceRoot: "relative/project" });
  await assert.rejects(
    wiring
      .createJournal(relativeRoot)
      .recordIntent(journalIntent(relativeRoot)),
    (error) =>
      error?.code === "WORKFLOW_JOURNAL_WORKSPACE_UNAVAILABLE" &&
      /已停止真实分发/.test(error.message),
  );
  assert.equal(invoked, 0, "缺少有效绑定条件时不得调用 journal IPC");
});

test("Workflow 运行接线 checkPendingConflict 与 openReview 触发核查事件", async (t) => {
  const valid = snapshot();
  const events = [];
  const prevWindow = globalThis.window;
  globalThis.window = {
    dispatchEvent(event) {
      events.push({ type: event.type, focus: event.detail?.focus });
      return true;
    },
  };
  t.after(() => {
    globalThis.window = prevWindow;
  });

  const wiring = createWorkflowRuntimeWiring({
    captureRunContext: () => valid,
    registry: createWorkflowRunRegistry(),
    invokeJournal: async (req) => {
      assert.equal(req.op, "recover_workspace");
      assert.equal(req.root, valid.workspaceRoot);
      return {
        runs: [
          {
            sessionId: "sess-prev",
            runId: "wf_prev",
            generation: 1,
            seq: 2,
            sameWindow: true,
            steps: [{ stepId: "hash1", effect: "command", state: "unknown" }],
          },
        ],
      };
    },
  });

  const checked = await wiring.checkPendingConflict(valid);
  assert.equal(checked.blocked, true);
  assert.equal(checked.code, "WORKFLOW_JOURNAL_PENDING_CONFLICT");
  assert.match(checked.message, /wf_prev/);
  assert.deepEqual(events[0], { type: "workflow-review", focus: false });

  wiring.panelRuntime.openReview();
  assert.deepEqual(events[1], { type: "workflow-review", focus: true });
});
