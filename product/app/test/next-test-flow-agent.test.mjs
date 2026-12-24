import assert from "node:assert/strict";
import { test } from "node:test";
import { register } from "tsx/esm/api";

register();

const {
  advertisedStaticToolNames,
  checkToolCapability,
  WIRED_TOOL_CONTRACTS,
} = await import("../src-next/features/agent/toolContract.ts");
const {
  isReadOnlyQueryCall,
  isWriting,
} = await import("../src-next/features/agent/evidenceLedger.ts");
const {
  normalizeAgentToolCall,
  TEST_FLOW_ACTIONS,
} = await import("../src-next/features/agent/toolClassification.ts");
const { profileToolCall } = await import(
  "../src-next/features/agent/toolCallProfile.ts"
);
const { createLoopApproval } = await import(
  "../src-next/features/agent/approvalPolicy.ts"
);
const { dispatchTestFlowToolCall } = await import(
  "../src-next/features/agent/testFlowToolDispatch.ts"
);
const { createTestFlowAgentToolHandler } = await import(
  "../src-next/app/testFlowTool.ts"
);
const { createAuthorizedTestFlowPanelExecutor } = await import(
  "../src-next/app/testFlowPanelRunner.ts"
);
const { prepareTestFlowApproval } = await import(
  "../src-next/app/testFlowApproval.ts"
);
const {
  toTestFlowServiceRequest,
  toTestFlowToolHandlerResult,
} = await import("../src-next/app/testFlowResultAdapter.ts");
const { createTestFlowService } = await import(
  "../src-next/features/workflow/testFlowService.ts"
);
const { SUBAGENT_FORBIDDEN_TOOLS } = await import(
  "../src-next/features/agent/subagentRuntime.ts"
);

const validSave = {
  type: "test_flow",
  action: "save",
  name: "smoke",
  steps: [{ type: "wait", ms: 1 }],
};

test("test_flow 七动作进入部分支持，只向 Agent 下发，Plan/Ask 为零", () => {
  assert.deepEqual([...TEST_FLOW_ACTIONS], [
    "save", "list", "show", "run", "run_all", "baseline", "remove",
  ]);
  assert.equal(WIRED_TOOL_CONTRACTS.test_flow.status, "partial");
  assert.deepEqual(
    [...WIRED_TOOL_CONTRACTS.test_flow.actions],
    [...TEST_FLOW_ACTIONS],
  );
  assert.ok(WIRED_TOOL_CONTRACTS.test_flow.gaps.length >= 2);
  assert.equal(
    advertisedStaticToolNames({ gatewayMode: "agent" }).includes("test_flow"),
    true,
  );
  assert.equal(
    advertisedStaticToolNames({ gatewayMode: "plan" }).includes("test_flow"),
    false,
  );
  assert.deepEqual(
    advertisedStaticToolNames({ gatewayMode: "ask" }).filter((name) => name === "test_flow"),
    [],
  );
});

test("test_flow 能力门禁拒绝 Plan、Ask、子代理与未接字段，参数错误零执行", () => {
  const check = (call, gatewayMode = "agent") =>
    checkToolCapability(call, { gatewayMode });
  for (const gatewayMode of ["plan", "ask", "chat", "subagent"]) {
    assert.equal(check({ type: "test_flow", action: "list" }, gatewayMode).allowed, false);
  }
  for (const action of ["list", "show", "save", "run", "run_all", "baseline", "remove"]) {
    const call =
      action === "save"
        ? validSave
        : {
            type: "test_flow",
            action,
            ...(action === "list" || action === "run_all" ? {} : { name: "smoke" }),
            ...(action === "baseline" ? { step: 1 } : {}),
          };
    assert.equal(check(call).allowed, true, action);
    assert.equal(check({ ...call, action: action.toUpperCase() }).allowed, true, action + " case");
  }

  for (const key of ["app", "device", "dir", "gif"]) {
    const result = check({ type: "test_flow", action: "list", [key]: "x" });
    assert.equal(result.allowed, false);
    assert.equal(result.code, "UNSUPPORTED_TOOL_ARGUMENT");
  }
  for (const bad of [
    { type: "test_flow" },
    { type: "test_flow", action: "unknown" },
    { type: "test_flow", action: "list", name: "smoke" },
    { type: "test_flow", action: "run_all", name: "smoke" },
    { type: "test_flow", action: "save", name: "../escape", steps: [{ type: "wait" }] },
    { type: "test_flow", action: "save", name: "a".repeat(121), steps: [{ type: "wait" }] },
    { type: "test_flow", action: "save", name: "smoke", steps: [] },
    { type: "test_flow", action: "save", name: "smoke", steps: Array.from({ length: 201 }, () => ({ type: "wait" })) },
    { type: "test_flow", action: "save", name: "smoke", steps: ["not-object"] },
    { type: "test_flow", action: "baseline", name: "smoke" },
    { type: "test_flow", action: "baseline", name: "smoke", step: 0 },
    { type: "test_flow", action: "baseline", name: "smoke", step: 1.5 },
    { type: "test_flow", action: "baseline", name: "smoke", step: 1, overwrite: "yes" },
  ]) {
    const result = check(bad);
    assert.equal(result.allowed, false, JSON.stringify(bad));
  }
  assert.equal(
    check({
      type: "test_flow",
      action: "baseline",
      name: "smoke",
      step: 1,
      overwrite: true,
    }).allowed,
    true,
  );
});

test("list/show 只读，save/baseline/remove/run/run_all 按写操作进入审批", () => {
  const approval = createLoopApproval({
    mode: "default",
    readSecuritySettings: () => ({
      defaultApprovalMode: "ask",
      blockDangerousCommands: true,
    }),
  });
  const calls = [
    ["list", { type: "test_flow", action: "list" }],
    ["show", { type: "test_flow", action: "show", name: "smoke" }],
    ["save", validSave],
    ["baseline", { type: "test_flow", action: "baseline", name: "smoke", step: 1 }],
    ["remove", { type: "test_flow", action: "remove", name: "smoke" }],
    ["run", { type: "test_flow", action: "run", name: "smoke" }],
    ["run_all", { type: "test_flow", action: "run_all" }],
  ];
  for (const [action, call] of calls) {
    const normalized = normalizeAgentToolCall(call);
    const profile = profileToolCall(normalized);
    const readonly = action === "list" || action === "show";
    assert.equal(isWriting(normalized), !readonly, action + " isWriting");
    assert.equal(isReadOnlyQueryCall(normalized), readonly, action + " isReadOnly");
    assert.equal(profile.isWrite, !readonly, action + " profile.isWrite");
    assert.equal(profile.isReadOnly, readonly, action + " profile.isReadOnly");
    const decision = approval.securityGate({
      toolType: "test_flow",
      targets: [],
      workspaceRoots: ["/fixture"],
      mode: approval.mode,
      isWrite: profile.isWrite,
      isReadOnly: profile.isReadOnly,
      blockedReason: null,
      requireEgressApproval: true,
    });
    assert.equal(decision.action === "require_approval", !readonly, action + " approval");
  }
});

test("test_flow 缺宿主与非法参数均不调用 handler，成功/拒绝/取消映射真实回执", async () => {
  const signal = new AbortController().signal;
  const call = { type: "test_flow", action: "list" };
  const missing = await dispatchTestFlowToolCall({
    operationId: "op-missing",
    toolName: "test_flow",
    call,
    raw: call,
    workspaceRoot: "/fixture",
    sessionId: "session-a",
    signal,
  });
  assert.equal(missing.ok, false);
  assert.equal(missing.attempted, false);
  assert.equal(missing.failure.code, "TEST_FLOW_UNAVAILABLE");

  let called = 0;
  const invalid = await dispatchTestFlowToolCall({
    operationId: "op-invalid",
    toolName: "test_flow",
    call: { ...call, app: "desktop" },
    raw: { ...call, app: "desktop" },
    workspaceRoot: "/fixture",
    sessionId: "session-a",
    signal,
    handler: async () => {
      called += 1;
      return { ok: true, content: "must-not-run" };
    },
  });
  assert.equal(called, 0);
  assert.equal(invalid.attempted, false);
  assert.equal(invalid.failure.code, "UNSUPPORTED_TOOL_ARGUMENT");

  const success = await dispatchTestFlowToolCall({
    operationId: "op-success",
    toolName: "test_flow",
    call: validSave,
    raw: validSave,
    workspaceRoot: "/fixture",
    sessionId: "session-a",
    signal,
    handler: async () => ({
      ok: true,
      content: "saved",
      mutated: true,
      testReport: { discovered: 1, passed: 1, failed: 0, reportComplete: true },
      raw: { saved: true },
    }),
  });
  assert.equal(success.ok, true);
  assert.equal(success.mutated, true);
  assert.equal(success.testReport.passed, 1);
  assert.deepEqual(success.raw, { saved: true });

  const failedState = await dispatchTestFlowToolCall({
    operationId: "op-failed-state",
    toolName: "test_flow",
    call: { type: "test_flow", action: "run_all" },
    raw: { type: "test_flow", action: "run_all" },
    workspaceRoot: "/fixture",
    sessionId: "session-a",
    signal,
    handler: async () => ({
      ok: false,
      code: "TEST_FLOW_RUN_FAILED",
      content: "one flow failed after execution",
      attempted: true,
      mutated: true,
      exitCode: 7,
      recheckRequired: true,
      raw: { attemptedSteps: 2 },
    }),
  });
  assert.equal(failedState.ok, false);
  assert.equal(failedState.attempted, true);
  assert.equal(failedState.mutated, true);
  assert.equal(failedState.exitCode, 7);
  assert.equal(failedState.recheckRequired, true);
  assert.deepEqual(failedState.raw, { attemptedSteps: 2 });

  const cancelled = await dispatchTestFlowToolCall({
    operationId: "op-cancelled",
    toolName: "test_flow",
    call: { type: "test_flow", action: "run", name: "smoke" },
    raw: { type: "test_flow", action: "run", name: "smoke" },
    workspaceRoot: "/fixture",
    sessionId: "session-a",
    signal,
    handler: async () => ({
      ok: false,
      cancelled: true,
      attempted: true,
      mutated: true,
      content: "cancelled after one step",
      raw: { cancelledAt: 1 },
    }),
  });
  assert.equal(cancelled.status, "cancelled");
  assert.equal(cancelled.attempted, true);
  assert.equal(cancelled.mutated, true);
  assert.deepEqual(cancelled.raw, { cancelledAt: 1 });

  const denied = await dispatchTestFlowToolCall({
    operationId: "op-denied",
    toolName: "test_flow",
    call: { type: "test_flow", action: "run", name: "smoke" },
    raw: { type: "test_flow", action: "run", name: "smoke" },
    workspaceRoot: "/fixture",
    sessionId: "session-a",
    signal,
    handler: async () => ({ ok: false, denied: true, code: "USER_DENIED", content: "denied" }),
  });
  assert.equal(denied.status, "denied");
  assert.equal(denied.attempted, false);
});

test("Agent 适配层只使用宿主上下文，缺工作区不执行，子代理运行时硬拒绝", async () => {
  assert.equal(SUBAGENT_FORBIDDEN_TOOLS.has("test_flow"), true);
  const seen = [];
  const handler = createTestFlowAgentToolHandler({
    getWorkspaceRoot: () => "/fixture/project",
    getSessionId: () => "session-a",
    execute: async (request) => {
      seen.push(request);
      return { ok: true, content: "ok", raw: { action: request.action } };
    },
  });
  const result = await handler({
    operationId: "op-handler",
    toolName: "test_flow",
    call: { type: "test_flow", action: "list" },
    raw: { type: "test_flow", action: "list" },
    signal: new AbortController().signal,
  });
  assert.equal(result.ok, true);
  assert.equal(seen.length, 1);
  assert.equal(seen[0].operationId, "op-handler");
  assert.equal(seen[0].workspaceRoot, "/fixture/project");
  assert.equal(seen[0].sessionId, "session-a");

  const missingWorkspace = createTestFlowAgentToolHandler({
    getWorkspaceRoot: () => null,
    execute: async () => {
      throw new Error("must not run");
    },
  });
  const rejected = await missingWorkspace({
    operationId: "op-no-workspace",
    toolName: "test_flow",
    call: { type: "test_flow", action: "list" },
    raw: { type: "test_flow", action: "list" },
    signal: new AbortController().signal,
  });
  assert.equal(rejected.ok, false);
  assert.equal(rejected.attempted, false);
  assert.equal(rejected.code, "TEST_FLOW_WORKSPACE_REQUIRED");
});

test("真实 service 的 TEST_FLOW_CANCELLED 经 adapter、handler 与 dispatch 保留 cancelled 状态", async () => {
  const files = new Map();
  const storePort = {
    async inspect(path) {
      return { exists: files.has(path), isDirectory: false };
    },
    async listDir() {
      return [];
    },
    async readText(path) {
      if (!files.has(path)) throw new Error(`ENOENT: ${path}`);
      return files.get(path);
    },
    async writeText(path, content) {
      files.set(path, content);
    },
    async trash(path) {
      if (!files.has(path)) return { gone: false };
      files.delete(path);
      return { gone: true, restoreFrom: `/trash/${path}` };
    },
  };
  const controller = new AbortController();
  const service = createTestFlowService({
    projectRoot: "/projects/a",
    storePort,
    runtime: {
      async createTempDir(name) {
        return `/tmp/${name}-cancelled`;
      },
      async cleanupTempDir() {},
      async executeStep() {
        controller.abort("fixture-cancel");
        throw new Error("aborted during step");
      },
      async captureBaseline() {
        throw new Error("not used");
      },
      async compareBaseline() {
        throw new Error("not used");
      },
    },
  });
  const saved = await service.execute({
    action: "save",
    name: "cancel-me",
    steps: [{ type: "wait", ms: 1000 }],
  });
  assert.equal(saved.ok, true);

  const handler = createTestFlowAgentToolHandler({
    getWorkspaceRoot: () => "/projects/a",
    getSessionId: () => "session-cancel",
    async execute(execution) {
      const result = await service.execute(
        toTestFlowServiceRequest(execution),
        {
          signal: execution.signal,
          ...(execution.approvedExecution
            ? { approvedExecution: execution.approvedExecution }
            : {}),
        },
      );
      return toTestFlowToolHandlerResult(result);
    },
  });
  const call = { type: "test_flow", action: "run", name: "cancel-me" };
  const preparation = await prepareTestFlowApproval({
    service,
    request: { action: "run", name: "cancel-me" },
    workspaceRoot: "/projects/a",
    call,
  });
  assert.equal(preparation?.allowed, true);
  const receipt = await dispatchTestFlowToolCall({
    operationId: "op-real-cancel",
    toolName: "test_flow",
    call,
    raw: call,
    workspaceRoot: "/projects/a",
    sessionId: "session-cancel",
    signal: controller.signal,
    handler,
  });

  assert.equal(receipt.status, "cancelled");
  assert.equal(receipt.ok, false);
  assert.equal(receipt.attempted, true);
  assert.equal(receipt.mutated, true);
  assert.equal(receipt.recheckRequired, true);
  assert.equal(receipt.failure?.code, "CANCELLED");
  assert.equal(receipt.testReport?.discovered, 1);
  assert.equal(receipt.testReport?.failed, 1);
  assert.equal(receipt.testReport?.reportComplete, false);
  assert.equal(receipt.raw?.code, "TEST_FLOW_CANCELLED");
  assert.equal(receipt.raw?.run?.cancelled, true);
  assert.equal(receipt.raw?.run?.stepResults?.[0]?.status, "cancelled");
});

test("test_flow 面板发起上下文与实时宿主不一致时零授权零执行", async () => {
  let authorizations = 0;
  const executor = createAuthorizedTestFlowPanelExecutor({
    getContext: () => ({
      mode: "agent",
      sessionId: "session-a",
      workspaceRoot: "/project-a",
    }),
    resolveService: () => null,
    authorize: async () => {
      authorizations += 1;
      throw new Error("上下文错位时不应进入授权");
    },
  });

  const result = await executor.execute(
    { action: "list" },
    {
      context: {
        workspaceRoot: "/project-b",
        sessionId: "session-b",
      },
    },
  );

  assert.equal(result.ok, false);
  assert.equal(result.code, "APPROVAL_CONTEXT_CHANGED");
  assert.equal(result.attempted, false);
  assert.equal(authorizations, 0);
});
