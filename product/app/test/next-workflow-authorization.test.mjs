import assert from "node:assert/strict";
import { test } from "node:test";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { register } from "tsx/esm/api";

globalThis.React = React;
register();

const { createWorkflowToolAuthorizer } = await import(
  "../src-next/app/workflowToolGuard.ts"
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
const { createWorkflowAgentToolHandler } = await import(
  "../src-next/app/workflowAgentTool.ts"
);
const { createDesktopToolDispatch } = await import(
  "../src-next/features/agent/desktopToolDispatch.ts"
);
const { createSubagentRunner } = await import(
  "../src-next/features/agent/subagentRuntime.ts"
);
const { createApprovalQueue } = await import(
  "../src-next/app/desktopAgent.ts"
);
const { ApprovalRequestDetails } = await import(
  "../src-next/features/chat/ui/ApprovalDialog.tsx"
);
const { parseSubagentRequests } = await import(
  "../src-next/features/agent/subagentRequests.ts"
);

const commandFlowSource = JSON.stringify({
  name: "guarded-command",
  steps: [{ id: "run", kind: "run", command: "echo fixture" }],
});
const commandFlow = parseWorkflowDefinition(commandFlowSource);

function memoryJournal() {
  let state;
  return createDurableWorkflowJournalPort({
    load: () => state,
    save: (next) => {
      state = structuredClone(next);
    },
  });
}

function runWithJournal(definition, deps = {}) {
  return runWorkflowDefinition(definition, {
    journal: memoryJournal(),
    ...deps,
  });
}

function harness(options = {}) {
  let context = {
    mode: options.mode ?? "agent",
    sessionId: "session-a",
    workspaceRoot: "/fixture",
  };
  let policy = {
    defaultApprovalMode: options.policy ?? "ask",
    blockDangerousCommands: true,
  };
  const setContext = (next) => {
    context = { ...context, ...next };
  };
  const setPolicy = (next) => {
    policy = { ...policy, ...next };
  };
  const dispatched = [];
  const prompts = [];
  const approvalCorrelations = [];
  const dispatchCorrelations = [];
  const authorizer = createWorkflowToolAuthorizer({
    getContext: () => context,
    readSecuritySettings: () => policy,
    async requestApproval(call, decision, _signal, correlation) {
      prompts.push({ call, decision });
      approvalCorrelations.push(correlation);
      if (options.onApproval) options.onApproval({ setContext, setPolicy });
      return options.approved ?? true;
    },
  });
  const executor = createDesktopWorkflowExecutor({
    async dispatchTool(call, signal, correlation) {
      const authorization = await authorizer(call, signal, correlation);
      if (!authorization.allowed) return authorization.receipt;
      dispatched.push(call);
      dispatchCorrelations.push(correlation);
      return {
        ok: true,
        toolName: call.type,
        operationId: "tool-fixture-op",
        content: "fixture-ok",
        exitCode: 0,
        correlation,
      };
    },
  });
  return {
    dispatched,
    dispatchCorrelations,
    prompts,
    approvalCorrelations,
    run: (overrides = {}) =>
      runWithJournal(commandFlow, { executeStep: executor, ...overrides }),
    setContext,
    setPolicy,
  };
}

test("Workflow 面板在 Ask/Plan 模式下不进入桌面分发器", async () => {
  for (const [mode, message] of [
    ["ask", /Ask 模式不执行工具/],
    ["plan", /Plan 不允许执行 Workflow/],
  ]) {
    const h = harness({ mode });
    const result = await h.run();
    assert.equal(result.ok, false);
    assert.equal(h.dispatched.length, 0);
    assert.equal(h.prompts.length, 0);
    assert.match(result.receipts[0].error, message);
  }
});

test("Workflow 命令拒绝后零执行，批准后才进入桌面分发器", async () => {
  const rejected = harness({ approved: false });
  const rejectedResult = await rejected.run();
  assert.equal(rejectedResult.ok, false);
  assert.equal(rejected.prompts.length, 1);
  assert.equal(rejected.prompts[0].decision.gate, "command");
  assert.equal(rejected.dispatched.length, 0);
  assert.match(rejectedResult.receipts[0].error, /拒绝或审批已失效/);

  const approved = harness({ approved: true });
  const approvedResult = await approved.run();
  assert.equal(approvedResult.ok, true);
  assert.equal(approved.prompts.length, 1);
  assert.equal(approved.dispatched.length, 1);
  assert.equal(approved.dispatched[0].command, "echo fixture");
});

test("后续步骤预检失败时，前面的合法写步骤也不会先执行", async () => {
  const dispatched = [];
  const executor = createDesktopWorkflowExecutor({
    async dispatchTool(call) {
      dispatched.push(call);
      return { ok: true, toolName: call.type, content: "ok", exitCode: 0 };
    },
  });
  const definition = parseWorkflowDefinition(
    JSON.stringify({
      name: "preflight-before-actions",
      steps: [
        { id: "first", kind: "run", command: "touch should-not-exist" },
        { id: "invalid", kind: "unknown-without-command" },
      ],
    }),
  );
  const result = await runWithJournal(definition, { executeStep: executor });
  assert.equal(result.ok, false);
  assert.equal(dispatched.length, 0);
  assert.equal(result.receipts[0].status, "skipped");
  assert.equal(result.receipts[1].status, "blocked");
  assert.match(result.receipts[1].error, /不支持的工作流步骤类型/);
});

test("未知 kind 即使带 command 也不能回退成任意工具", async () => {
  const dispatched = [];
  const executor = createDesktopWorkflowExecutor({
    async dispatchTool(call) {
      dispatched.push(call);
      return { ok: true, toolName: call.type, content: "ok", exitCode: 0 };
    },
  });
  const definition = parseWorkflowDefinition(
    JSON.stringify({
      name: "no-command-kind-fallback",
      steps: [
        { id: "first", kind: "run", command: "touch should-not-exist" },
        { id: "bad", kind: "unknown_tool", command: "x" },
      ],
    }),
  );
  const result = await runWithJournal(definition, {
    executeStep: executor,
  });
  assert.equal(result.ok, false);
  assert.equal(dispatched.length, 0);
  assert.equal(result.receipts[0].status, "skipped");
  assert.equal(result.receipts[1].status, "blocked");
});

test("预检复用运行时能力校验，后续非法步骤阻止前面的写操作", async () => {
  const dispatched = [];
  const executor = createDesktopWorkflowExecutor({
    validateToolCall(call) {
      return call.action === "unsupported"
        ? {
            allowed: false,
            code: "UNSUPPORTED_TOOL_ACTION",
            message: "unsupported action",
          }
        : { allowed: true };
    },
    async dispatchTool(call) {
      dispatched.push(call);
      return { ok: true, toolName: call.type, content: "ok", exitCode: 0 };
    },
  });
  const definition = parseWorkflowDefinition(
    JSON.stringify({
      name: "runtime-validator-before-write",
      steps: [
        { id: "write", kind: "run", command: "touch should-not-exist" },
        { id: "probe", kind: "machine", command: "unsupported" },
      ],
    }),
  );
  const result = await runWithJournal(definition, {
    executeStep: executor,
  });
  assert.equal(result.ok, false);
  assert.equal(dispatched.length, 0);
  assert.equal(result.receipts[0].status, "skipped");
  assert.equal(result.receipts[1].status, "blocked");
  assert.match(result.receipts[1].error, /unsupported action/);
});

test("整次运行门禁在 report 与全跳过步骤前生效", async () => {
  for (const steps of [
    [{ id: "summary", kind: "report", template: "hello" }],
    [
      {
        id: "skipped",
        kind: "run",
        command: "touch should-not-exist",
        when: "false",
      },
    ],
  ]) {
    let dispatches = 0;
    const executor = createDesktopWorkflowExecutor({
      validateRun: () => ({
        allowed: false,
        code: "PLAN_MODE_READ_ONLY",
        message: "Plan 不允许执行 Workflow，即使步骤看起来只读也不能启动流程。",
      }),
      async dispatchTool() {
        dispatches += 1;
        return { ok: true, toolName: "task_run_capture", content: "no" };
      },
    });
    const definition = parseWorkflowDefinition(
      JSON.stringify({ name: "blocked-at-run-entry", steps }),
    );
    const result = await runWithJournal(definition, {
      executeStep: executor,
    });
    assert.equal(result.ok, false);
    assert.equal(dispatches, 0);
    assert.equal(result.receipts[0].status, "blocked");
    assert.match(result.receipts[0].error, /Plan 不允许执行 Workflow/);
  }
});

test("超时只启动一次，等待取消回执后以结果未知收敛并停止后续步骤", async () => {
  const definition = parseWorkflowDefinition(
    JSON.stringify({
      name: "timeout-no-replay",
      steps: [
        {
          id: "slow",
          kind: "run",
          command: "sleep 10",
          timeoutMs: 5,
          retries: 2,
        },
        {
          id: "after",
          kind: "run",
          command: "touch should-not-exist",
          needs: ["slow"],
        },
      ],
    }),
  );
  let starts = 0;
  let cancellations = 0;
  const result = await runWithJournal(definition, {
    cancellationGraceMs: 200,
    executeStep: async ({ step, signal, markAttempted }) => {
      if (step.id === "after") throw new Error("后续步骤不应启动");
      starts += 1;
      markAttempted();
      await new Promise((resolve) => {
        signal.addEventListener(
          "abort",
          () => {
            cancellations += 1;
            setTimeout(resolve, 10);
          },
          { once: true },
        );
      });
      return {
        attempted: true,
        toolOperationId: "tool-timeout-cancelled",
        exitCode: null,
      };
    },
  });

  assert.equal(starts, 1);
  assert.equal(cancellations, 1);
  assert.equal(result.ok, false);
  assert.equal(result.receipts[0].status, "failed");
  assert.equal(result.receipts[0].attempts, 1);
  assert.equal(result.receipts[0].attempted, true);
  assert.equal(result.receipts[0].resultUnknown, true);
  assert.equal(result.receipts[0].toolOperationId, "tool-timeout-cancelled");
  assert.match(result.receipts[0].error, /RESULT_UNKNOWN/);
  assert.equal(result.receipts[1].status, "skipped");
});

test("执行期取消等待真实取消回执，保留已尝试事实且不启动后续步骤", async () => {
  const definition = parseWorkflowDefinition(
    JSON.stringify({
      name: "cancel-waits",
      steps: [
        { id: "active", kind: "run", command: "sleep 10" },
        {
          id: "after",
          kind: "run",
          command: "touch should-not-exist",
          needs: ["active"],
        },
      ],
    }),
  );
  const controller = new AbortController();
  let markStarted;
  const started = new Promise((resolve) => {
    markStarted = resolve;
  });
  let cancellationFinished = false;
  let afterStarted = false;
  const pending = runWithJournal(definition, {
    signal: controller.signal,
    cancellationGraceMs: 200,
    executeStep: async ({ step, signal, markAttempted }) => {
      if (step.id === "after") {
        afterStarted = true;
        return { attempted: true };
      }
      markAttempted();
      markStarted();
      await new Promise((resolve) => {
        signal.addEventListener(
          "abort",
          () => setTimeout(() => {
            cancellationFinished = true;
            resolve();
          }, 15),
          { once: true },
        );
      });
      return { attempted: true, exitCode: null };
    },
  });
  await started;
  controller.abort("user-cancelled");
  const result = await pending;

  assert.equal(cancellationFinished, true);
  assert.equal(afterStarted, false);
  assert.equal(result.ok, false);
  assert.equal(result.cancelled, true);
  assert.equal(result.receipts[0].status, "cancelled");
  assert.equal(result.receipts[0].attempted, true);
  assert.equal(result.receipts[0].resultUnknown, true);
  assert.match(result.receipts[0].error, /RESULT_UNKNOWN/);
  assert.equal(result.receipts[1].status, "cancelled");
});

test("预分发前取消保持零执行", async () => {
  const controller = new AbortController();
  controller.abort("cancelled-before-run");
  let starts = 0;
  const result = await runWithJournal(commandFlow, {
    signal: controller.signal,
    executeStep: async () => {
      starts += 1;
      return { attempted: true };
    },
  });
  assert.equal(starts, 0);
  assert.equal(result.receipts[0].status, "cancelled");
  assert.equal(result.receipts[0].attempted, false);
  assert.equal(result.receipts[0].resultUnknown, undefined);
});

test("等待审批时切换模式、会话或策略，旧确认不能触发 Workflow 工具", async () => {
  for (const [change, message] of [
    [({ setContext }) => setContext({ mode: "plan" }), /会话、项目或执行模式已变化/],
    [({ setContext }) => setContext({ sessionId: "session-b" }), /会话、项目或执行模式已变化/],
    [({ setContext }) => setContext({ workspaceRoot: "/other" }), /会话、项目或执行模式已变化/],
    [({ setPolicy }) => setPolicy({ defaultApprovalMode: "strict" }), /安全策略已变化/],
  ]) {
    const h = harness({
      approved: true,
      onApproval: change,
    });
    const result = await h.run();
    assert.equal(result.ok, false);
    assert.equal(h.prompts.length, 1);
    assert.equal(h.dispatched.length, 0);
    assert.match(result.receipts[0].error, message);
  }
});

test("Agent workflow 工具与面板共用门禁，并按真实回执返回结果", async () => {
  const ranCommands = [];
  const context = {
    mode: "agent",
    sessionId: "session-a",
    workspaceRoot: "/fixture",
  };
  const authorizer = createWorkflowToolAuthorizer({
    getContext: () => context,
    readSecuritySettings: () => ({
      defaultApprovalMode: "ask",
      blockDangerousCommands: true,
    }),
    requestApproval: async () => true,
  });
  let dispatch;
  const executor = createDesktopWorkflowExecutor({
    async dispatchTool(call, signal) {
      const authorization = await authorizer(call, signal);
      if (!authorization.allowed) return authorization.receipt;
      return dispatch(call, signal);
    },
  });
  const runWorkflowTool = createWorkflowAgentToolHandler({
    executor,
    journal: memoryJournal(),
  });
  dispatch = createDesktopToolDispatch({
    getWorkspaceRoot: () => "/fixture",
    runWorkflowTool,
    ipcPorts: {
      files: {
        readTextFile: async () => "",
        writeTextFileIfUnchangedHashed: async () => "",
        editTextFile: async () => 0,
        readDir: async () => [],
        listProjectFiles: async () => ({ files: [], truncated: false }),
        searchInProject: async () => ({ files: [], scanned_files: 0, truncated: false, size_skipped: 0 }),
        findFilesScan: async () => ({ files: [], errors: [], truncated: false }),
      },
      tasks: {
        async taskRunCapture({ command }) {
          ranCommands.push(command);
          return {
            effectiveTimeoutSecs: 30,
            spoolPaths: [],
            code: 0,
            stdout: `ran:${command}`,
            stderr: "",
            combined: `ran:${command}`,
            stdoutBytes: 4,
            stderrBytes: 0,
            truncated: false,
            timedOut: false,
            diagnostics: {},
            cancelled: false,
            sandbox: "workspace",
            sandboxDenied: false,
            sandboxBroken: false,
          };
        },
      },
      ai: { webSearch: async () => "", webFetch: async () => "" },
      machine: { probeCommand: async () => ({ ok: true, text: "fixture" }) },
    },
  });

  const script = JSON.stringify({
    name: "agent-workflow",
    steps: [{ id: "run", kind: "run", command: "echo agent" }],
  });
  const ok = await dispatch({ type: "workflow", script, args: {} }, new AbortController().signal);
  assert.equal(ok.ok, true);
  assert.equal(ok.status, "executed");
  assert.deepEqual(ranCommands, ["echo agent"]);
  assert.equal(ok.raw.receipts[0].status, "done");
  assert.match(ok.raw.runId, /^wf_/);
  assert.equal(ok.raw.parentOperationId, ok.operationId);
  assert.equal(ok.raw.receipts[0].runId, ok.raw.runId);
  assert.equal(ok.raw.receipts[0].parentOperationId, ok.operationId);
  assert.match(ok.raw.receipts[0].operationId, new RegExp(`^${ok.raw.runId}:step:run:attempt:1$`));
  assert.equal(typeof ok.raw.receipts[0].toolOperationId, "string");

  const unsupported = await dispatch(
    { type: "workflow", script: "export const meta = {};" },
    new AbortController().signal,
  );
  assert.equal(unsupported.ok, false);
  assert.equal(unsupported.status, "failed");
  assert.equal(unsupported.failure.code, "NATIVE_JS_REJECTED");
  assert.equal(ranCommands.length, 1);
});

test("Workflow 运行标识贯穿审批、步骤与真实工具回执", async () => {
  const h = harness({ approved: true });
  const result = await h.run({
    runId: "wf_correlation_fixture",
    parentOperationId: "call_parent_fixture",
  });

  assert.equal(result.ok, true);
  assert.equal(result.runId, "wf_correlation_fixture");
  assert.equal(result.parentOperationId, "call_parent_fixture");
  assert.equal(result.receipts[0].runId, "wf_correlation_fixture");
  assert.equal(result.receipts[0].parentOperationId, "call_parent_fixture");
  assert.equal(
    result.receipts[0].operationId,
    "wf_correlation_fixture:step:run:attempt:1",
  );
  assert.equal(result.receipts[0].toolOperationId, "tool-fixture-op");
  assert.deepEqual(h.dispatchCorrelations[0], {
    runId: "wf_correlation_fixture",
    parentOperationId: "call_parent_fixture",
    stepId: "run",
    stepOperationId: "wf_correlation_fixture:step:run:attempt:1",
    attempt: 1,
  });
  const { approvalContext, ...approvalCorrelation } = h.approvalCorrelations[0];
  assert.deepEqual(approvalCorrelation, h.dispatchCorrelations[0]);
  assert.equal(approvalContext.workspaceRoot, "/fixture");
  assert.equal(approvalContext.command, "echo fixture");
});

test("未显式指定时每次 Workflow 运行生成独立标识", async () => {
  const first = await harness({ approved: true }).run();
  const second = await harness({ approved: true }).run();
  assert.match(first.runId, /^wf_/);
  assert.match(second.runId, /^wf_/);
  assert.notEqual(first.runId, second.runId);
  assert.equal(first.receipts[0].runId, first.runId);
  assert.equal(second.receipts[0].runId, second.runId);
});

test("失败与预取消回执保留真实关联且不伪造工具回执", async () => {
  const failed = await runWithJournal(commandFlow, {
    runId: "wf_failed_fixture",
    parentOperationId: "call_failed_parent",
    executeStep: async () => {
      throw new Error("fixture failure");
    },
  });
  assert.equal(failed.ok, false);
  assert.equal(failed.receipts[0].status, "failed");
  assert.equal(failed.receipts[0].runId, "wf_failed_fixture");
  assert.equal(failed.receipts[0].parentOperationId, "call_failed_parent");
  assert.equal(
    failed.receipts[0].operationId,
    "wf_failed_fixture:step:run:attempt:1",
  );
  assert.equal(failed.receipts[0].toolOperationId, undefined);

  const controller = new AbortController();
  controller.abort("fixture-cancelled");
  const cancelled = await runWithJournal(commandFlow, {
    runId: "wf_cancelled_fixture",
    signal: controller.signal,
    executeStep: async () => {
      throw new Error("不应执行");
    },
  });
  assert.equal(cancelled.ok, false);
  assert.equal(cancelled.cancelled, true);
  assert.equal(cancelled.receipts[0].status, "cancelled");
  assert.equal(cancelled.receipts[0].runId, "wf_cancelled_fixture");
  assert.equal(cancelled.receipts[0].operationId, undefined);
  assert.equal(cancelled.receipts[0].toolOperationId, undefined);
});

test("真实分发后的失败禁止自动重试，避免重放非幂等副作用", async () => {
  const retryingFlow = parseWorkflowDefinition(
    JSON.stringify({
      name: "retry-correlation",
      steps: [{ id: "run", kind: "run", command: "echo fixture", retries: 1 }],
    }),
  );
  let attemptCount = 0;
  const failed = await runWithJournal(retryingFlow, {
    runId: "wf_retry_fixture",
    executeStep: async ({ attempt }) => {
      attemptCount = attempt;
      throw Object.assign(new Error("first attempt failed"), {
        attempted: true,
        retryable: true,
        toolOperationId: "tool-first-attempt",
        exitCode: 7,
        output: { stdout: "first-attempt-only" },
      });
    },
  });

  assert.equal(attemptCount, 1);
  assert.equal(failed.receipts[0].status, "failed");
  assert.equal(failed.receipts[0].attempts, 1);
  assert.equal(
    failed.receipts[0].operationId,
    "wf_retry_fixture:step:run:attempt:1",
  );
  assert.equal(failed.receipts[0].attempted, true);
  assert.equal(failed.receipts[0].toolOperationId, "tool-first-attempt");
  assert.equal(failed.receipts[0].exitCode, 7);
  assert.deepEqual(failed.receipts[0].output, {
    stdout: "first-attempt-only",
  });
});

test("只有明确发生在分发前且显式可重试的错误才允许重试", async () => {
  const retryingFlow = parseWorkflowDefinition(
    JSON.stringify({
      name: "retry-before-dispatch",
      steps: [{ id: "run", kind: "run", command: "echo fixture", retries: 2 }],
    }),
  );
  let attempts = 0;
  const failed = await runWithJournal(retryingFlow, {
    executeStep: async ({ attempt }) => {
      attempts = attempt;
      if (attempt === 1) {
        throw Object.assign(new Error("busy before dispatch"), {
          attempted: false,
          retryable: true,
          toolOperationId: "must-not-leak",
        });
      }
      throw Object.assign(new Error("deterministic pre-dispatch failure"), {
        attempted: false,
        retryable: false,
      });
    },
  });
  assert.equal(attempts, 2);
  assert.equal(failed.receipts[0].attempts, 2);
  assert.equal(failed.receipts[0].attempted, false);
  assert.equal(failed.receipts[0].toolOperationId, undefined);
});

test("用户拒绝审批不按 retries 重复催批，且保持零分发", async () => {
  const definition = parseWorkflowDefinition(
    JSON.stringify({
      name: "deny-no-retry",
      steps: [
        {
          id: "run",
          kind: "run",
          command: "echo denied",
          retries: 2,
        },
      ],
    }),
  );
  let prompts = 0;
  let dispatches = 0;
  const authorizer = createWorkflowToolAuthorizer({
    getContext: () => ({
      mode: "agent",
      sessionId: "session-a",
      workspaceRoot: "/fixture",
    }),
    readSecuritySettings: () => ({
      defaultApprovalMode: "ask",
      blockDangerousCommands: true,
    }),
    async requestApproval() {
      prompts += 1;
      return false;
    },
  });
  const executor = createDesktopWorkflowExecutor({
    async dispatchTool(call, signal, correlation) {
      const authorization = await authorizer(call, signal, correlation);
      if (!authorization.allowed) return authorization.receipt;
      dispatches += 1;
      return { ok: true, toolName: "task_run_capture", content: "no" };
    },
  });
  const result = await runWithJournal(definition, {
    executeStep: executor,
  });
  assert.equal(prompts, 1);
  assert.equal(dispatches, 0);
  assert.equal(result.receipts[0].attempts, 1);
  assert.equal(result.receipts[0].attempted, false);
});

test("拒绝回执保留 Workflow 关联且不冒充真实工具 operationId", async () => {
  const correlation = {
    runId: "wf_denied_fixture",
    parentOperationId: "call_denied_parent",
    stepId: "run",
    stepOperationId: "wf_denied_fixture:step:run:attempt:1",
    attempt: 1,
  };
  const authorizer = createWorkflowToolAuthorizer({
    getContext: () => ({ mode: "ask", sessionId: "s", workspaceRoot: "/fixture" }),
    requestApproval: async () => true,
  });
  const decision = await authorizer(
    { type: "task_run_capture", command: "echo denied" },
    new AbortController().signal,
    correlation,
  );

  assert.equal(decision.allowed, false);
  assert.equal(decision.receipt.operationId, undefined);
  assert.deepEqual(decision.receipt.correlation, correlation);
  assert.deepEqual(decision.receipt.raw.correlation, correlation);
});

test("Workflow 外层 attempted 只跟随真实分发，不把审批拒绝或重试次数当成执行", async () => {
  const deniedAuthorizer = createWorkflowToolAuthorizer({
    getContext: () => ({ mode: "ask", sessionId: "s", workspaceRoot: "/fixture" }),
    requestApproval: async () => true,
  });
  const deniedExecutor = createDesktopWorkflowExecutor({
    async dispatchTool(call, signal, correlation) {
      const authorization = await deniedAuthorizer(call, signal, correlation);
      if (!authorization.allowed) return authorization.receipt;
      assert.fail("Ask 模式不应进入桌面分发");
    },
  });
  const denied = await createWorkflowAgentToolHandler({
    executor: deniedExecutor,
    journal: memoryJournal(),
  })({
    operationId: "call_denied_outer",
    toolName: "workflow",
    call: { type: "workflow" },
    raw: { script: commandFlowSource, args: {} },
    signal: new AbortController().signal,
  });
  assert.equal(denied.ok, false);
  assert.equal(denied.attempted, false);
  assert.equal(denied.raw.receipts[0].attempts, 1);
  assert.equal(denied.raw.receipts[0].attempted, false);

  const failedExecutor = createDesktopWorkflowExecutor({
    async dispatchTool(_call, _signal, correlation) {
      return {
        ok: false,
        toolName: "task_run_capture",
        attempted: true,
        operationId: "tool_failed_outer",
        correlation,
        content: "fixture failed",
        exitCode: 7,
        failure: { code: "NON_ZERO_EXIT", message: "fixture failed" },
      };
    },
  });
  const failed = await createWorkflowAgentToolHandler({
    executor: failedExecutor,
    journal: memoryJournal(),
  })({
    operationId: "call_failed_outer",
    toolName: "workflow",
    call: { type: "workflow" },
    raw: { script: commandFlowSource, args: {} },
    signal: new AbortController().signal,
  });
  assert.equal(failed.ok, false);
  assert.equal(failed.attempted, true);
  assert.equal(failed.raw.receipts[0].attempted, true);
  assert.equal(failed.raw.receipts[0].toolOperationId, "tool_failed_outer");
});

test("纯 report 与全跳过 Workflow 成功时外层 attempted 保持 false", async () => {
  for (const steps of [
    [{ id: "report", kind: "report", template: "只汇总，不调用工具" }],
    [
      {
        id: "skip",
        kind: "run",
        command: "touch should-not-exist",
        when: "false",
      },
    ],
  ]) {
    let dispatches = 0;
    const executor = createDesktopWorkflowExecutor({
      async dispatchTool() {
        dispatches += 1;
        return { ok: true, toolName: "task_run_capture", content: "no" };
      },
    });
    const runWorkflowTool = createWorkflowAgentToolHandler({
      executor,
      journal: memoryJournal(),
    });
    const dispatch = createDesktopToolDispatch({
      getWorkspaceRoot: () => "/fixture",
      runWorkflowTool,
      ipcPorts: {
        files: {},
        tasks: { taskRunCapture: async () => { throw new Error("unused"); } },
        ai: { webSearch: async () => "", webFetch: async () => "" },
        machine: { probeCommand: async () => ({ ok: true, text: "" }) },
      },
    });
    const receipt = await dispatch(
      {
        type: "workflow",
        script: JSON.stringify({ name: "no-side-effect", steps }),
      },
      new AbortController().signal,
    );
    assert.equal(receipt.ok, true);
    assert.equal(receipt.status, "executed");
    assert.equal(receipt.attempted, false);
    assert.equal(dispatches, 0);
  }
});

test("Workflow 审批视图可回查运行、父调用与步骤", async () => {
  const queue = createApprovalQueue();
  const correlation = {
    runId: "wf_queue_fixture",
    parentOperationId: "call_queue_parent",
    stepId: "write",
    stepOperationId: "wf_queue_fixture:step:write:attempt:1",
    attempt: 1,
  };
  const pending = queue.requestApproval(
    { type: "write_file", path: "tmp.txt" },
    {
      action: "require_approval",
      gate: "path",
      reason: "WRITE_APPROVAL_REQUIRED",
    },
    new AbortController().signal,
    correlation,
  );
  const view = queue.getQueue()[0];
  assert.deepEqual(view.correlation, correlation);
  queue.resolveApproval(view.id, false);
  assert.equal(await pending, false);
  queue.dispose();
});

test("子代理伪造 workflow 或 test_flow 工具名时硬拒绝且零分发", async () => {
  for (const toolName of ["workflow", "test_flow", " Workflow ", "TEST_FLOW"]) {
    let dispatched = 0;
    const runner = createSubagentRunner({
      defaultModel: "fixture-model",
      workspaceRoot: "/fixture",
      modelProvider: async ({ round }) =>
        round === 0
          ? {
              text: "",
              calls: [{ id: `forged-${toolName}`, name: toolName, args: {} }],
            }
          : { text: "已完成", calls: [] },
      toolDispatch: async () => {
        dispatched += 1;
        return { ok: true, content: "不应执行", attempted: true };
      },
    });
    const result = await runner.spawn({ prompt: `尝试调用 ${toolName}` });

    assert.equal(dispatched, 0);
    assert.equal(result.toolReceipts.length, 1);
    assert.equal(result.toolReceipts[0].status, "denied");
    assert.equal(result.toolReceipts[0].attempted, false);
    assert.equal(result.toolReceipts[0].failure?.code, "SUBAGENT_WORKFLOW_DENIED");
    runner.dispose();
  }
});

test("delegate/subagent 保留只读元数据，并在 parser 与 runtime 双层拒绝 writable/isolation", async () => {
  assert.throws(
    () =>
      parseWorkflowDefinition(
        JSON.stringify({
          name: "writable-delegate-rejected",
          steps: [
            {
              id: "impl",
              kind: "delegate",
              role: "backend",
              scope: ["src/auth.ts"],
              write: true,
              prompt: "实现认证",
            },
          ],
        }),
      ),
    (err) => err?.code === "DELEGATE_WRITABLE_UNSUPPORTED",
  );
  assert.throws(
    () =>
      parseWorkflowDefinition(
        JSON.stringify({
          name: "readonly-role-escalation-rejected",
          steps: [
            {
              id: "audit",
              kind: "subagent",
              role: "research",
              writable: true,
              prompt: "核对文档",
            },
          ],
        }),
      ),
    (err) => err?.code === "DELEGATE_READ_ONLY_ROLE",
  );
  assert.throws(
    () =>
      parseWorkflowDefinition(
        JSON.stringify({
          name: "isolated-delegate-rejected",
          steps: [
            {
              id: "audit",
              kind: "subagent",
              role: "research",
              write: false,
              isolation: "worktree",
              prompt: "核对文档",
            },
          ],
        }),
      ),
    (err) => err?.code === "DELEGATE_ISOLATION_UNSUPPORTED",
  );

  const definition = parseWorkflowDefinition(
    JSON.stringify({
      name: "delegation-metadata",
      steps: [
        {
          id: "audit",
          kind: "subagent",
          role: "research",
          scope: ["docs/review.md"],
          prompt: "核对文档",
        },
        {
          id: "readonly",
          kind: "delegate",
          role: "backend",
          scope: ["src/auth.ts"],
          write: false,
          prompt: "只读检查",
        },
      ],
    }),
  );
  assert.equal(definition.steps[0].role, "research");
  assert.deepEqual(definition.steps[0].scope, ["docs/review.md"]);
  assert.equal(definition.steps[0].writable, false);
  assert.equal(definition.steps[1].role, "backend");
  assert.deepEqual(definition.steps[1].scope, ["src/auth.ts"]);
  assert.equal(definition.steps[1].writable, false);
  assert.equal(definition.writeScopeExplicit, false);
  assert.equal(definition.steps[0].writeScopeExplicit, false);

  const globalEmpty = parseWorkflowDefinition(
    JSON.stringify({
      name: "explicit-empty-global-scope",
      writeScope: [],
      steps: [{ id: "run", kind: "run", command: "echo ok" }],
    }),
  );
  assert.equal(globalEmpty.writeScopeExplicit, true);
  assert.equal(globalEmpty.steps[0].writeScopeExplicit, true);
  assert.deepEqual(globalEmpty.steps[0].writeScope, []);

  const stepEmpty = parseWorkflowDefinition(
    JSON.stringify({
      name: "explicit-empty-step-scope",
      writeScope: ["src"],
      steps: [{ id: "run", kind: "run", command: "echo ok", writeScope: [] }],
    }),
  );
  assert.equal(stepEmpty.steps[0].writeScopeExplicit, true);
  assert.deepEqual(stepEmpty.steps[0].writeScope, []);

  const requests = parseSubagentRequests({
    type: "subagent",
    prompt: "实现认证",
    role: "backend",
    scope: ["src/auth.ts"],
    writable: true,
    workspace: "/fixture",
    isolation: "worktree",
  });
  assert.equal(Array.isArray(requests), true);
  assert.equal(requests[0].role, "backend");
  assert.deepEqual(requests[0].scope, ["src/auth.ts"]);
  assert.equal(requests[0].writable, true);
  assert.equal(requests[0].workspace, "/fixture");
  assert.equal(requests[0].isolation, "worktree");

  const multi = parseSubagentRequests({
    tasks: [
      { task: "只读核对", role: "research", scope: ["docs"], write: false },
      { task: "实现功能", role: "backend", scope: ["src"], writable: true },
    ],
  });
  assert.equal(Array.isArray(multi), true);
  assert.deepEqual(multi.map((item) => item.scope), [["docs"], ["src"]]);
  assert.deepEqual(multi.map((item) => item.writable), [false, true]);

  const providerInputs = [];
  const runner = createSubagentRunner({
    defaultModel: "fixture-model",
    workspaceRoot: "/fixture",
    modelProvider: async (input) => {
      providerInputs.push(input);
      return { text: "已完成", calls: [] };
    },
  });
  const writableResult = await runner.asSpawnHandler()(
    requests[0],
    new AbortController().signal,
  );
  assert.equal(writableResult.ok, false);
  assert.match(writableResult.content, /SUBAGENT_WRITABLE_UNSUPPORTED/);
  assert.equal(providerInputs.length, 0);

  const readonlyRequests = parseSubagentRequests({
    prompt: "只读核对",
    role: "backend",
    scope: ["./src/auth.ts/"],
    writable: false,
    workspace: "/fixture",
  });
  assert.equal(Array.isArray(readonlyRequests), true);
  const readonlyResult = await runner.asSpawnHandler()(
    readonlyRequests[0],
    new AbortController().signal,
  );
  assert.equal(readonlyResult.ok, true);
  assert.equal(providerInputs.length, 1);
  assert.equal(providerInputs[0].role, "backend");
  assert.deepEqual(providerInputs[0].scope, ["src/auth.ts"]);
  assert.equal(providerInputs[0].writable, false);
  assert.equal(providerInputs[0].isolation, undefined);
  runner.dispose();
});

test("副作用步骤缺少有效 sessionId 或绝对 workspaceRoot 时零审批零执行", async () => {
  const calls = [
    { type: "task_run_capture", command: "echo side-effect" },
    { type: "write_file", path: "out.txt", content: "x" },
    { type: "web_fetch", url: "https://example.com/data" },
    {
      type: "subagent",
      prompt: "检查项目",
      role: "research",
      scope: ["src"],
      writable: false,
    },
  ];
  const invalidContexts = [
    { sessionId: null, workspaceRoot: "/fixture" },
    { sessionId: "   ", workspaceRoot: "/fixture" },
    { sessionId: "session-a", workspaceRoot: null },
    { sessionId: "session-a", workspaceRoot: "relative/root" },
    { sessionId: "session-a", workspaceRoot: "/fixture\nother" },
  ];
  const correlation = {
    runId: "wf_missing_context",
    stepId: "side-effect",
    stepOperationId: "wf_missing_context:step:side-effect:attempt:1",
    attempt: 1,
  };

  for (const context of invalidContexts) {
    let approvalPrompts = 0;
    const authorizer = createWorkflowToolAuthorizer({
      getContext: () => ({ mode: "agent", ...context }),
      getAgentTeamEnabled: () => true,
      readSecuritySettings: () => ({
        defaultApprovalMode: "ask",
        blockDangerousCommands: true,
      }),
      requestApproval: async () => {
        approvalPrompts += 1;
        return true;
      },
    });
    for (const call of calls) {
      const decision = await authorizer(
        call,
        new AbortController().signal,
        correlation,
      );
      assert.equal(decision.allowed, false);
      assert.equal(decision.receipt.attempted, false);
      assert.equal(decision.receipt.failure?.code, "WORKFLOW_CONTEXT_UNAVAILABLE");
      assert.match(decision.receipt.content, /上下文无效/);
      assert.deepEqual(decision.receipt.correlation, correlation);
    }
    assert.equal(approvalPrompts, 0);
  }

  const readOnlyAuthorizer = createWorkflowToolAuthorizer({
    getContext: () => ({ mode: "agent", sessionId: null, workspaceRoot: null }),
    readSecuritySettings: () => ({
      defaultApprovalMode: "ask",
      blockDangerousCommands: true,
    }),
    requestApproval: async () => {
      throw new Error("只读步骤不应请求审批");
    },
  });
  const readOnly = await readOnlyAuthorizer(
    { type: "read_file", path: "README.md" },
    new AbortController().signal,
    correlation,
  );
  assert.equal(readOnly.allowed, true);
});

test("agentTeamEnabled=false 硬拒绝 delegate/subagent，审批期间关闭会使旧确认失效", async () => {
  const context = {
    mode: "agent",
    sessionId: "session-a",
    workspaceRoot: "/fixture",
  };
  const correlation = {
    runId: "wf_agent_team",
    stepId: "delegate",
    stepOperationId: "wf_agent_team:step:delegate:attempt:1",
    attempt: 1,
  };

  for (const toolName of ["subagent", "run_subagent", " Subagent "]) {
    let prompts = 0;
    const authorizer = createWorkflowToolAuthorizer({
      getContext: () => context,
      getAgentTeamEnabled: () => false,
      requestApproval: async () => {
        prompts += 1;
        return true;
      },
    });
    const decision = await authorizer(
      { type: toolName, prompt: "检查项目" },
      new AbortController().signal,
      correlation,
    );
    assert.equal(decision.allowed, false);
    assert.equal(decision.receipt.attempted, false);
    assert.equal(decision.receipt.failure?.code, "AGENT_TEAM_DISABLED");
    assert.equal(prompts, 0);
  }

  const contextDisabled = createWorkflowToolAuthorizer({
    getContext: () => ({ ...context, agentTeamEnabled: false }),
    requestApproval: async () => true,
  });
  const contextDecision = await contextDisabled(
    { type: "subagent", prompt: "检查项目" },
    new AbortController().signal,
    correlation,
  );
  assert.equal(contextDecision.receipt.failure?.code, "AGENT_TEAM_DISABLED");

  const unavailable = createWorkflowToolAuthorizer({
    getContext: () => context,
    getAgentTeamEnabled: () => {
      throw new Error("settings unavailable");
    },
    requestApproval: async () => true,
  });
  const unavailableDecision = await unavailable(
    { type: "subagent", prompt: "检查项目" },
    new AbortController().signal,
    correlation,
  );
  assert.equal(unavailableDecision.receipt.failure?.code, "AGENT_TEAM_DISABLED");

  let enabled = true;
  let togglePrompts = 0;
  const toggled = createWorkflowToolAuthorizer({
    getContext: () => context,
    getAgentTeamEnabled: () => enabled,
    readSecuritySettings: () => ({
      defaultApprovalMode: "ask",
      blockDangerousCommands: true,
    }),
    requestApproval: async () => {
      togglePrompts += 1;
      enabled = false;
      return true;
    },
  });
  const toggledDecision = await toggled(
    { type: "subagent", prompt: "检查项目" },
    new AbortController().signal,
    correlation,
  );
  assert.equal(togglePrompts, 1);
  assert.equal(toggledDecision.allowed, false);
  assert.equal(toggledDecision.receipt.failure?.code, "AGENT_TEAM_DISABLED");
});

test("Workflow 审批携带实际工作区、writeScope、目标路径和可滚动完整命令", async () => {
  const command = `echo ${"segment-0123456789-".repeat(45)}TAIL`;
  assert.ok(command.length > 600);
  const call = {
    type: "task_run_capture",
    command,
    writeScope: ["src/generated", "tests/generated"],
    writeTargets: [
      "src/generated/out.txt",
      "tests/generated/report.txt",
    ],
  };
  const correlation = {
    runId: "wf_context_command",
    parentOperationId: "call_context_command",
    stepId: "write",
    stepOperationId: "wf_context_command:step:write:attempt:1",
    attempt: 1,
  };
  let capturedCorrelation;
  const authorizer = createWorkflowToolAuthorizer({
    getContext: () => ({
      mode: "agent",
      sessionId: "session-context",
      workspaceRoot: "/fixture",
    }),
    getAgentTeamEnabled: () => true,
    readSecuritySettings: () => ({
      defaultApprovalMode: "ask",
      blockDangerousCommands: true,
    }),
    requestApproval: async (_call, _decision, _signal, nextCorrelation) => {
      capturedCorrelation = nextCorrelation;
      return false;
    },
  });
  const decision = await authorizer(
    call,
    new AbortController().signal,
    correlation,
  );
  assert.equal(decision.allowed, false);
  assert.equal(capturedCorrelation.approvalContext.workspaceRoot, "/fixture");
  assert.deepEqual(capturedCorrelation.approvalContext.writeScope, [
    "src/generated",
    "tests/generated",
  ]);
  assert.equal(capturedCorrelation.approvalContext.writeScopeExplicit, true);
  assert.deepEqual(capturedCorrelation.approvalContext.targets, [
    "src/generated/out.txt",
    "tests/generated/report.txt",
  ]);
  assert.equal(capturedCorrelation.approvalContext.command, command);

  const queue = createApprovalQueue();
  const pending = queue.requestApproval(
    call,
    {
      action: "require_approval",
      gate: "command",
      reason: "COMMAND_APPROVAL_REQUIRED",
    },
    new AbortController().signal,
    capturedCorrelation,
  );
  const view = queue.getQueue()[0];
  assert.deepEqual(view.correlation, correlation);
  assert.deepEqual(view.approvalContext, capturedCorrelation.approvalContext);
  const html = renderToStaticMarkup(
    React.createElement(ApprovalRequestDetails, { request: view }),
  );
  assert.match(html, /Workflow 执行上下文/);
  assert.match(html, /\/fixture/);
  assert.match(html, /src\/generated/);
  assert.match(html, /tests\/generated\/report\.txt/);
  assert.match(html, /data-testid="approval-full-command"/);
  assert.match(html, /max-h-48 overflow-auto/);
  assert.ok(html.includes(command));
  const explicitEmptyHtml = renderToStaticMarkup(
    React.createElement(ApprovalRequestDetails, {
      request: {
        ...view,
        approvalContext: {
          ...view.approvalContext,
          writeScope: [],
          writeScopeExplicit: true,
        },
      },
    }),
  );
  assert.match(explicitEmptyHtml, /显式空（工作区内零可写目录）/);
  const omittedScopeHtml = renderToStaticMarkup(
    React.createElement(ApprovalRequestDetails, {
      request: {
        ...view,
        approvalContext: {
          ...view.approvalContext,
          writeScope: [],
          writeScopeExplicit: false,
        },
      },
    }),
  );
  assert.match(omittedScopeHtml, /未声明（按整工作区可写）/);
  queue.resolveApproval(view.id, false);
  assert.equal(await pending, false);
  queue.dispose();
});

test("Workflow 审批上下文保留外网 URL 并在弹窗详情中展示", async () => {
  const url = "https://example.com/docs?q=1";
  const correlation = {
    runId: "wf_context_egress",
    stepId: "fetch",
    stepOperationId: "wf_context_egress:step:fetch:attempt:1",
    attempt: 1,
  };
  let capturedCorrelation;
  const authorizer = createWorkflowToolAuthorizer({
    getContext: () => ({
      mode: "agent",
      sessionId: "session-egress",
      workspaceRoot: "/fixture",
    }),
    readSecuritySettings: () => ({
      defaultApprovalMode: "ask",
      blockDangerousCommands: true,
    }),
    requestApproval: async (_call, _decision, _signal, nextCorrelation) => {
      capturedCorrelation = nextCorrelation;
      return false;
    },
  });
  const decision = await authorizer(
    { type: "web_fetch", url },
    new AbortController().signal,
    correlation,
  );
  assert.equal(decision.allowed, false);
  assert.equal(capturedCorrelation.approvalContext.workspaceRoot, "/fixture");
  assert.deepEqual(capturedCorrelation.approvalContext.urls, [url]);

  const queue = createApprovalQueue();
  const pending = queue.requestApproval(
    { type: "web_fetch", url },
    {
      action: "require_approval",
      gate: "egress",
      reason: "NON_LOCAL_EGRESS_REQUIRES_APPROVAL",
    },
    new AbortController().signal,
    capturedCorrelation,
  );
  const view = queue.getQueue()[0];
  const html = renderToStaticMarkup(
    React.createElement(ApprovalRequestDetails, { request: view }),
  );
  assert.match(html, /外部 URL/);
  assert.ok(html.includes(url));
  queue.resolveApproval(view.id, false);
  assert.equal(await pending, false);
  queue.dispose();
});

test("Workflow 委派审批携带并展示 role、scope、可写属性、工作区与隔离方式", async () => {
  const call = {
    type: "subagent",
    prompt: "实现认证",
    role: "backend",
    scope: ["src/auth.ts", "tests/auth.test.ts"],
    writable: true,
    workspace: "/fixture",
    isolation: "worktree",
  };
  const correlation = {
    runId: "wf_context_delegate",
    stepId: "delegate",
    stepOperationId: "wf_context_delegate:step:delegate:attempt:1",
    attempt: 1,
  };
  let capturedCorrelation;
  const authorizer = createWorkflowToolAuthorizer({
    getContext: () => ({
      mode: "agent",
      sessionId: "session-delegate",
      workspaceRoot: "/fixture",
    }),
    getAgentTeamEnabled: () => true,
    readSecuritySettings: () => ({
      defaultApprovalMode: "ask",
      blockDangerousCommands: true,
    }),
    requestApproval: async (_call, _decision, _signal, nextCorrelation) => {
      capturedCorrelation = nextCorrelation;
      return false;
    },
  });
  const decision = await authorizer(
    call,
    new AbortController().signal,
    correlation,
  );
  assert.equal(decision.allowed, false);
  assert.deepEqual(capturedCorrelation.approvalContext.delegation, {
    role: "backend",
    scope: ["src/auth.ts", "tests/auth.test.ts"],
    writable: true,
    workspace: "/fixture",
    isolation: "worktree",
  });

  const queue = createApprovalQueue();
  const pending = queue.requestApproval(
    call,
    {
      action: "require_approval",
      gate: "path",
      reason: "WRITE_APPROVAL_REQUIRED",
    },
    new AbortController().signal,
    capturedCorrelation,
  );
  const view = queue.getQueue()[0];
  assert.deepEqual(view.correlation, correlation);
  const html = renderToStaticMarkup(
    React.createElement(ApprovalRequestDetails, { request: view }),
  );
  assert.match(html, /委派角色/);
  assert.match(html, /backend/);
  assert.match(html, /src\/auth\.ts/);
  assert.match(html, /tests\/auth\.test\.ts/);
  assert.match(html, /是（声明可写）/);
  assert.match(html, /worktree/);
  queue.resolveApproval(view.id, false);
  assert.equal(await pending, false);
  queue.dispose();
});

test("Workflow 执行映射保留显式空 writeScope、writeTargets 与只读委派约束", async () => {
  const emptyScopeDefinition = parseWorkflowDefinition(
    JSON.stringify({
      name: "mapping-preserves-authorization-context",
      writeScope: ["src"],
      steps: [
        {
          id: "command",
          kind: "run",
          command: "echo mapped",
          writeScope: [],
          writeTargets: ["src/out.txt"],
        },
      ],
    }),
  );
  const calls = [];
  const executor = createDesktopWorkflowExecutor({
    async dispatchTool(call, _signal, correlation) {
      calls.push(call);
      return {
        ok: true,
        toolName: call.type,
        content: "mapped",
        attempted: true,
        correlation,
        ...(call.type === "task_run_capture" &&
        Array.isArray(call.writeTargets)
          ? {
              mutated: true,
              changedFiles: call.writeTargets.length,
              mutatedPaths: call.writeTargets,
            }
          : {}),
      };
    },
  });
  const result = await runWithJournal(emptyScopeDefinition, {
    executeStep: executor,
    maxParallel: 1,
  });

  assert.equal(result.ok, false);
  assert.equal(result.receipts[0].status, "blocked");
  assert.equal(result.receipts[0].attempted, false);
  assert.equal(calls.length, 0);

  const dispatchable = parseWorkflowDefinition(
    JSON.stringify({
      name: "mapping-dispatchable",
      writeScope: ["src"],
      steps: [
        {
          id: "command",
          kind: "run",
          command: "echo mapped",
          writeScope: [],
        },
        {
          id: "write",
          kind: "run",
          command: "echo scoped",
          needs: ["command"],
          writeTargets: ["src/out.txt"],
        },
        {
          id: "delegate",
          kind: "delegate",
          prompt: "核对认证",
          role: "backend",
          scope: ["src/auth.ts"],
          write: false,
          needs: ["write"],
        },
      ],
    }),
  );
  const mapped = await runWithJournal(dispatchable, {
    executeStep: executor,
    maxParallel: 1,
  });
  assert.equal(mapped.ok, true);
  assert.equal(calls.length, 3);
  assert.deepEqual(calls[0].writeScope, []);
  assert.equal(Object.hasOwn(calls[0], "writeScope"), true);
  assert.equal(Object.hasOwn(calls[0], "writeTargets"), false);
  assert.deepEqual(calls[1].writeScope, ["src"]);
  assert.deepEqual(calls[1].writeTargets, ["src/out.txt"]);
  assert.equal(calls[2].type, "subagent");
  assert.equal(calls[2].role, "backend");
  assert.deepEqual(calls[2].scope, ["src/auth.ts"]);
  assert.equal(calls[2].writable, false);
  assert.equal(Object.hasOwn(calls[2], "isolation"), false);
  assert.equal(Object.hasOwn(calls[2], "writeTargets"), false);
});

test("沙箱在 spawn 前拒绝时回滚 Workflow attempted 记账", async () => {
  const executor = createDesktopWorkflowExecutor({
    async dispatchTool(_call, _signal, correlation, onDispatchStart) {
      onDispatchStart?.();
      return {
        ok: false,
        toolName: "task_run_capture",
        attempted: false,
        correlation,
        content: "[BLOCKED] 没执行：沙箱不可用",
        failure: {
          code: "SANDBOX_BLOCKED",
          message: "没执行：沙箱不可用",
        },
      };
    },
  });
  const result = await runWithJournal(commandFlow, {
    executeStep: executor,
  });
  assert.equal(result.ok, false);
  assert.equal(result.receipts[0].status, "failed");
  assert.equal(result.receipts[0].attempted, false);
  assert.equal(result.receipts[0].resultUnknown, undefined);
  assert.doesNotMatch(result.receipts[0].error, /RESULT_UNKNOWN/);

  const outer = await createWorkflowAgentToolHandler({
    executor,
    journal: memoryJournal(),
  })({
    operationId: "call_blocked_zero_spawn",
    toolName: "workflow",
    call: { type: "workflow" },
    raw: { script: commandFlowSource, args: {} },
    signal: new AbortController().signal,
  });
  assert.equal(outer.ok, false);
  assert.equal(outer.attempted, false);
  assert.equal(outer.mutated, false);
  assert.equal(outer.recheckRequired, undefined);
});

test("工具回执结果未知时保留 RESULT_UNKNOWN 且 continueOnError 也不启动后续步骤", async () => {
  const definitionSource = JSON.stringify({
    name: "receipt-unknown-stops",
    steps: [
      {
        id: "unknown",
        kind: "run",
        command: "sleep 2",
        continueOnError: true,
      },
      {
        id: "after",
        kind: "run",
        command: "echo after",
      },
    ],
  });
  const definition = parseWorkflowDefinition(definitionSource);
  const calls = [];
  const executor = createDesktopWorkflowExecutor({
    async dispatchTool(call, _signal, correlation, onDispatchStart) {
      calls.push(call.command);
      onDispatchStart?.();
      return {
        ok: false,
        toolName: call.type,
        attempted: true,
        resultUnknown: true,
        recheckRequired: true,
        mutated: true,
        correlation,
        content: "TIMEOUT",
        exitCode: null,
        failure: { code: "TIMEOUT", message: "命令超时，结果未知" },
      };
    },
  });
  const result = await runWithJournal(definition, {
    executeStep: executor,
    maxParallel: 1,
  });
  assert.deepEqual(calls, ["sleep 2"]);
  assert.equal(result.ok, false);
  assert.equal(result.receipts[0].status, "failed");
  assert.equal(result.receipts[0].attempted, true);
  assert.equal(result.receipts[0].resultUnknown, true);
  assert.match(result.receipts[0].error, /RESULT_UNKNOWN/);
  assert.equal(result.receipts[1].status, "skipped");

  const outer = await createWorkflowAgentToolHandler({
    executor,
    journal: memoryJournal(),
  })({
    operationId: "call_unknown_outer",
    toolName: "workflow",
    call: { type: "workflow" },
    raw: { script: definitionSource, args: {} },
    signal: new AbortController().signal,
  });
  assert.equal(outer.ok, false);
  assert.equal(outer.mutated, true);
  assert.equal(outer.recheckRequired, true);
});
