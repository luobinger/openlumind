import assert from "node:assert/strict";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { register } from "tsx/esm/api";

register({
  tsconfig: fileURLToPath(
    new URL("../tsconfig.next.json", import.meta.url),
  ),
});

const { createWorkflowPanelRunPreparer } = await import(
  "../src-next/app/workflowPanelRunPreparation.ts"
);
const { createWorkflowRunRegistry } = await import(
  "../src-next/app/workflowRunRegistry.ts"
);
const { createWorkflowRuntimeWiring } = await import(
  "../src-next/app/workflowRuntimeWiring.ts"
);
const { createWorkflowRunContext } = await import(
  "../src-next/core/security/workflowRunContext.ts"
);
const {
  clearWorkflowRunApproval,
  getWorkflowRunApproval,
} = await import("../src-next/app/workflowApprovalRegistry.ts");

const snapshot = () =>
  createWorkflowRunContext({
    mode: "agent",
    sessionId: "session-a",
    workspaceRoot: "/fixture/project-a",
    agentTeamEnabled: true,
    securityPolicyFingerprint: '["ask",true]',
  });

const script = JSON.stringify({
  name: "panel-top-level",
  writeScope: ["src"],
  steps: [
    {
      id: "write",
      kind: "run",
      command: "echo one",
      writeTargets: ["src/result.txt"],
    },
  ],
});

const executor = async () => undefined;
const runtimeWiring = createWorkflowRuntimeWiring({
  captureRunContext: snapshot,
  registry: createWorkflowRunRegistry(),
  invokeJournal: async () => ({ pending: false, state: "idle" }),
});

function prepare(options = {}) {
  const runContext = snapshot();
  let authorizationCalls = 0;
  let lastApprovalContext;
  const preparer = createWorkflowPanelRunPreparer({
    freezeRunContext: runtimeWiring.freezeRunContext,
    authorize: async (_call, _signal, approvalContext, frozenContext) => {
      authorizationCalls += 1;
      lastApprovalContext = approvalContext;
      assert.deepEqual(frozenContext, runContext);
      return options.authorization ?? {
        allowed: true,
        approvedByHuman: true,
      };
    },
    getExecutor: () => executor,
  });
  return {
    runContext,
    preparer,
    counts: () => authorizationCalls,
    approvalContext: () => lastApprovalContext,
  };
}

test("面板顶层人工批准登记一次运行级授权，命令与 Agent 入口一致", async () => {
  const fixture = prepare();
  const runId = "wf_panel_human";
  const result = await fixture.preparer({
    runId,
    script,
    args: {},
    runContext: JSON.parse(JSON.stringify(fixture.runContext)),
    signal: new AbortController().signal,
  });
  assert.deepEqual(result, { allowed: true });
  assert.equal(fixture.counts(), 1);
  assert.equal(fixture.approvalContext().commands[0], "echo one");
  assert.deepEqual(fixture.approvalContext().writeScope, ["src"]);
  assert.ok(fixture.approvalContext().targets.includes("src/result.txt"));
  assert.equal(
    getWorkflowRunApproval(runId, fixture.runContext).status,
    "valid",
  );
  clearWorkflowRunApproval(runId);
});

test("面板自动放行不登记人工运行级授权，留给后续步骤逐项审批", async () => {
  const fixture = prepare({
    authorization: { allowed: true, approvedByHuman: false },
  });
  const runId = "wf_panel_auto";
  const result = await fixture.preparer({
    runId,
    script,
    args: {},
    runContext: fixture.runContext,
    signal: new AbortController().signal,
  });
  assert.deepEqual(result, { allowed: true });
  assert.equal(
    getWorkflowRunApproval(runId, fixture.runContext).status,
    "missing",
  );
  clearWorkflowRunApproval(runId);
});

test("面板审批拒绝、取消或上下文无效时均不登记运行级授权", async () => {
  const denied = prepare({
    authorization: {
      allowed: false,
      receipt: {
        ok: false,
        attempted: false,
        content: "[USER_DENIED] 用户拒绝",
        exitCode: null,
        failure: { code: "USER_DENIED", message: "用户拒绝" },
      },
    },
  });
  const deniedResult = await denied.preparer({
    runId: "wf_panel_denied",
    script,
    args: {},
    runContext: denied.runContext,
    signal: new AbortController().signal,
  });
  assert.equal(deniedResult.allowed, false);
  assert.equal(deniedResult.code, "USER_DENIED");
  assert.equal(
    getWorkflowRunApproval("wf_panel_denied", denied.runContext).status,
    "missing",
  );

  const cancelled = prepare();
  const controller = new AbortController();
  controller.abort("fixture");
  const cancelledResult = await cancelled.preparer({
    runId: "wf_panel_cancelled",
    script,
    args: {},
    runContext: cancelled.runContext,
    signal: controller.signal,
  });
  assert.equal(cancelledResult.allowed, false);
  assert.equal(cancelledResult.code, "CANCELLED");
  assert.equal(cancelled.counts(), 0);

  const invalid = await prepare().preparer({
    runId: "wf_panel_invalid",
    script,
    args: {},
    runContext: { version: 1, fingerprint: "forged" },
    signal: new AbortController().signal,
  });
  assert.equal(invalid.allowed, false);
  assert.equal(invalid.code, "APPROVAL_CONTEXT_CHANGED");
});

test("面板审批前未决冲突直接拒绝并透传 pendingRuns，不触发人工审批", async () => {
  const runContext = snapshot();
  let authCalls = 0;
  const pendingRuns = [
    {
      sessionId: "session-other",
      runId: "wf_existing_conflict",
      generation: 1,
      seq: 2,
      sameWindow: true,
      steps: [{ stepId: "step-hash", effect: "command", state: "unknown" }],
    },
  ];
  const preparer = createWorkflowPanelRunPreparer({
    freezeRunContext: runtimeWiring.freezeRunContext,
    checkPendingConflict: async () => ({
      blocked: true,
      code: "WORKFLOW_JOURNAL_PENDING_CONFLICT",
      message: "检测到工作区存在未决运行冲突（WORKFLOW_JOURNAL_PENDING_CONFLICT）：wf_existing_conflict",
      runs: pendingRuns,
    }),
    authorize: async () => {
      authCalls += 1;
      return { allowed: true, approvedByHuman: true };
    },
    getExecutor: () => executor,
  });
  const result = await preparer({
    runId: "wf_panel_blocked_before_auth",
    script,
    args: {},
    runContext,
    signal: new AbortController().signal,
  });
  assert.equal(result.allowed, false);
  assert.equal(result.code, "WORKFLOW_JOURNAL_PENDING_CONFLICT");
  assert.deepEqual(result.pendingRuns, pendingRuns);
  assert.equal(authCalls, 0);
});
