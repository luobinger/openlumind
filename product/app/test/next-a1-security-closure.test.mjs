import assert from "node:assert/strict";
import { test } from "node:test";
import { register } from "tsx/esm/api";

register();

const { handleDesktopCommandTool } = await import(
  "../src-next/features/agent/desktopCommandTool.ts"
);
const { profileToolCall } = await import(
  "../src-next/features/agent/toolCallProfile.ts"
);
const { markNetworkApproved } = await import(
  "../src-next/core/security/internalCallMetadata.ts"
);
const {
  captureWorkflowRunContext,
  createWorkflowToolAuthorizer,
} = await import("../src-next/app/workflowToolGuard.ts");
const { clearWorkflowRunApproval } = await import(
  "../src-next/app/workflowApprovalRegistry.ts"
);
const { prepareWorkflowApproval } = await import(
  "../src-next/app/workflowApproval.ts"
);
const {
  validateWorkflowDefinitionPreflight,
} = await import("../src-next/app/workflowStepPreflight.ts");
const { parseWorkflowDefinition } = await import(
  "../src-next/features/workflow/workflowParser.ts"
);
const { createDesktopWorkflowExecutor } = await import(
  "../src-next/features/workflow/workflowExecutor.ts"
);
const { createDurableWorkflowJournalPort } = await import(
  "../src-next/features/workflow/workflowJournal.ts"
);
const { createWorkflowAgentToolHandler } = await import(
  "../src-next/app/workflowAgentTool.ts"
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

function taskResult() {
  return {
    effectiveTimeoutSecs: 30,
    spoolPaths: [],
    code: 0,
    stdout: "ok",
    stderr: "",
    combined: "ok",
    stdoutBytes: 2,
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
      outputBytes: 2,
      readError: null,
    },
    cancelled: false,
    sandbox: "seatbelt",
    sandboxDenied: false,
    sandboxBroken: false,
  };
}

test("命令内公网 URL 进入门禁，默认断网，明确网络许可后才放行，并保留 write_scope", async () => {
  const profile = profileToolCall({
    type: "task_run_capture",
    command: "curl https://example.com/a?q=1 && echo done",
  });
  assert.deepEqual(profile.urls, ["https://example.com/a?q=1"]);

  const calls = [];
  const tasks = {
    async taskRunCapture(args) {
      calls.push(args);
      return taskResult();
    },
  };
  const run = (call, raw = call) =>
    handleDesktopCommandTool({
      operationId: "op-command",
      toolName: "task_run_capture",
      call,
      raw,
      signal: new AbortController().signal,
      tasks,
      resolvePath: () => "/fixture",
    });

  const deniedNetwork = {
    type: "task_run_capture",
    command: "curl https://example.com/a",
    write_scope: ["docs"],
  };
  assert.equal((await run(deniedNetwork)).ok, true);
  assert.equal(calls[0].noNetwork, true);
  assert.deepEqual(calls[0].writeScope, ["docs"]);

  const approvedNetwork = {
    type: "task_run_capture",
    command: "curl https://example.com/a",
    writeScope: ["src"],
  };
  markNetworkApproved(approvedNetwork);
  assert.equal((await run(approvedNetwork)).ok, true);
  assert.equal(calls[1].noNetwork, false);
  assert.deepEqual(calls[1].writeScope, ["src"]);

  const conflicting = {
    type: "task_run_capture",
    command: "echo conflict",
    writeScope: ["src"],
    write_scope: ["docs"],
  };
  const conflictReceipt = await run(conflicting);
  assert.equal(conflictReceipt.ok, false);
  assert.equal(conflictReceipt.failure?.code, "TOOL_CALL_ARGUMENTS_INVALID");
  assert.equal(calls.length, 2);
});

test("Workflow 顶层预检固定 runId 与上下文，运行级审批覆盖步骤且不重复确认", async () => {
  const live = {
    mode: "agent",
    sessionId: "session-a",
    workspaceRoot: "/fixture",
  };
  const policy = {
    defaultApprovalMode: "ask",
    blockDangerousCommands: true,
  };
  const readContext = () =>
    captureWorkflowRunContext({
      getContext: () => live,
      getAgentTeamEnabled: () => true,
      readSecuritySettings: () => policy,
    });
  const script = JSON.stringify({
    name: "top-level-once",
    writeScope: ["src"],
    steps: [
      {
        id: "one",
        kind: "run",
        command: "echo one",
        writeTargets: ["src/one.txt"],
      },
      {
        id: "two",
        kind: "run",
        command: "echo two",
        writeTargets: ["src/two.txt"],
      },
    ],
  });
  const call = { type: "workflow", script, args: {} };
  const preparation = await prepareWorkflowApproval({
    call,
    script,
    args: {},
    workspaceRoot: "/fixture",
    runContext: readContext(),
    getRunContext: readContext,
  });
  assert.equal(preparation.allowed, true);
  assert.match(preparation.runId, /^wf_/);
  assert.equal(preparation.approvalContext.command, "echo one\necho two");
  assert.deepEqual(preparation.approvalContext.writeScope, ["src"]);
  assert.equal(preparation.approvalContext.writeScopeExplicit, true);
  assert.ok(preparation.approvalContext.targets.includes("."));
  assert.ok(preparation.approvalContext.targets.includes("src/one.txt"));
  assert.match(preparation.approvalContext.displayCommand, /echo one/);
  assert.match(preparation.approvalContext.displayCommand, /echo two/);

  const dispatched = await preparation.beforeDispatch(
    new AbortController().signal,
    true,
  );
  assert.equal(dispatched.allowed, true);

  let prompts = 0;
  const authorizer = createWorkflowToolAuthorizer({
    getContext: () => live,
    getAgentTeamEnabled: () => true,
    readSecuritySettings: () => policy,
    runContext: readContext(),
    requestApproval: async () => {
      prompts += 1;
      return false;
    },
  });
  const correlation = (stepId) => ({
    runId: preparation.runId,
    stepId,
    stepOperationId: `${preparation.runId}:step:${stepId}:attempt:1`,
    attempt: 1,
  });
  const one = await authorizer(
    {
      type: "task_run_capture",
      command: "echo one",
      cwd: ".",
      writeScope: ["src"],
      writeTargets: ["src/one.txt"],
    },
    new AbortController().signal,
    correlation("one"),
  );
  const two = await authorizer(
    {
      type: "task_run_capture",
      command: "echo two",
      cwd: ".",
      writeScope: ["src"],
      writeTargets: ["src/two.txt"],
    },
    new AbortController().signal,
    correlation("two"),
  );
  assert.equal(one.allowed, true);
  assert.equal(two.allowed, true);
  assert.equal(prompts, 0);
  clearWorkflowRunApproval(preparation.runId);
});

test("自动放行未取得人工确认时不得登记运行级授权", async () => {
  const live = {
    mode: "agent",
    sessionId: "session-a",
    workspaceRoot: "/fixture",
  };
  const policy = {
    defaultApprovalMode: "auto",
    blockDangerousCommands: false,
  };
  const readContext = () =>
    captureWorkflowRunContext({
      getContext: () => live,
      getAgentTeamEnabled: () => true,
      readSecuritySettings: () => policy,
    });
  const script = JSON.stringify({
    name: "auto-without-human",
    steps: [
      {
        id: "one",
        kind: "run",
        command: "curl https://example.com/one",
      },
    ],
  });
  const call = { type: "workflow", script, args: {} };
  const preparation = await prepareWorkflowApproval({
    call,
    script,
    args: {},
    workspaceRoot: "/fixture",
    runContext: readContext(),
    getRunContext: readContext,
  });
  assert.equal(preparation.allowed, true);
  assert.equal(
    (await preparation.beforeDispatch(new AbortController().signal, false))
      .allowed,
    true,
  );

  let prompts = 0;
  const authorizer = createWorkflowToolAuthorizer({
    getContext: () => live,
    getAgentTeamEnabled: () => true,
    readSecuritySettings: () => policy,
    runContext: readContext(),
    requestApproval: async () => {
      prompts += 1;
      return false;
    },
  });
  const result = await authorizer(
    {
      type: "task_run_capture",
      command: "curl https://example.com/one",
      cwd: ".",
    },
    new AbortController().signal,
    {
      runId: preparation.runId,
      stepId: "one",
      stepOperationId: `${preparation.runId}:one:attempt:1`,
      attempt: 1,
    },
  );
  assert.equal(prompts, 1);
  assert.equal(result.allowed, false);
  assert.equal(result.receipt.failure?.code, "USER_DENIED");
  clearWorkflowRunApproval(preparation.runId);
});

test("分发前复核拒绝上下文与策略漂移，空值 agentTeam 设置硬拒绝委派", async () => {
  let live = {
    mode: "agent",
    sessionId: "session-a",
    workspaceRoot: "/fixture",
  };
  let policy = {
    defaultApprovalMode: "auto",
    blockDangerousCommands: false,
  };
  const readContext = () =>
    captureWorkflowRunContext({
      getContext: () => live,
      getAgentTeamEnabled: () => true,
      readSecuritySettings: () => policy,
    });
  const authorizer = createWorkflowToolAuthorizer({
    getContext: () => live,
    getAgentTeamEnabled: () => true,
    readSecuritySettings: () => policy,
    runContext: readContext(),
    requestApproval: async () => false,
  });
  const allowed = await authorizer(
    { type: "task_run_capture", command: "echo safe", cwd: "." },
    new AbortController().signal,
    {
      runId: "wf_dispatch_context",
      stepId: "run",
      stepOperationId: "wf_dispatch_context:step:run:attempt:1",
      attempt: 1,
    },
  );
  assert.equal(allowed.allowed, true);
  live = { ...live, sessionId: "session-b" };
  const changed = allowed.verifyDispatch();
  assert.equal(changed.allowed, false);
  assert.equal(changed.receipt.failure?.code, "APPROVAL_CONTEXT_CHANGED");

  live = { ...live, sessionId: "session-a" };
  policy = { defaultApprovalMode: "auto", blockDangerousCommands: false };
  const policyContext = readContext();
  const policyAuthorizer = createWorkflowToolAuthorizer({
    getContext: () => live,
    getAgentTeamEnabled: () => true,
    readSecuritySettings: () => policy,
    runContext: policyContext,
    requestApproval: async () => false,
  });
  const beforePolicy = await policyAuthorizer(
    { type: "task_run_capture", command: "echo safe", cwd: "." },
    new AbortController().signal,
    {
      runId: "wf_dispatch_policy",
      stepId: "run",
      stepOperationId: "wf_dispatch_policy:step:run:attempt:1",
      attempt: 1,
    },
  );
  assert.equal(beforePolicy.allowed, true);
  policy = { defaultApprovalMode: "strict", blockDangerousCommands: true };
  const policyChanged = beforePolicy.verifyDispatch();
  assert.equal(policyChanged.allowed, false);
  assert.equal(
    policyChanged.receipt.failure?.code,
    "APPROVAL_POLICY_CHANGED",
  );

  let prompts = 0;
  const unavailableTeam = createWorkflowToolAuthorizer({
    getContext: () => live,
    getAgentTeamEnabled: () => null,
    requestApproval: async () => {
      prompts += 1;
      return true;
    },
  });
  const delegation = await unavailableTeam(
    { type: "subagent", prompt: "检查项目", role: "research", scope: ["src"] },
    new AbortController().signal,
    {
      runId: "wf_team_null",
      stepId: "delegate",
      stepOperationId: "wf_team_null:step:delegate:attempt:1",
      attempt: 1,
    },
  );
  assert.equal(delegation.allowed, false);
  assert.equal(delegation.receipt.failure?.code, "AGENT_TEAM_DISABLED");
  assert.equal(prompts, 0);
});

test("非命令步骤的 writeScope/writeTargets 预检拒绝，未声明与显式空范围保持区分", () => {
  const browser = parseWorkflowDefinition(
    JSON.stringify({
      name: "browser-scope",
      writeScope: ["src"],
      steps: [
        {
          id: "open",
          kind: "browser_navigate",
          command: "https://example.com",
        },
      ],
    }),
  );
  assert.equal(validateWorkflowDefinitionPreflight(browser).allowed, false);
  assert.equal(
    validateWorkflowDefinitionPreflight(browser).code,
    "UNSUPPORTED_WRITE_SCOPE",
  );

  const delegate = parseWorkflowDefinition(
    JSON.stringify({
      name: "delegate-scope",
      steps: [
        {
          id: "review",
          kind: "delegate",
          role: "research",
          prompt: "核对",
          writeScope: ["src"],
        },
      ],
    }),
  );
  assert.equal(validateWorkflowDefinitionPreflight(delegate).allowed, false);
  assert.equal(
    validateWorkflowDefinitionPreflight(delegate).code,
    "UNSUPPORTED_WRITE_SCOPE",
  );

  const readTarget = parseWorkflowDefinition(
    JSON.stringify({
      name: "read-target",
      steps: [
        {
          id: "read",
          kind: "read",
          command: "README.md",
          writeTargets: ["README.md"],
        },
      ],
    }),
  );
  assert.equal(validateWorkflowDefinitionPreflight(readTarget).allowed, false);
  assert.equal(
    validateWorkflowDefinitionPreflight(readTarget).code,
    "UNSUPPORTED_WRITE_TARGETS",
  );

  const omitted = parseWorkflowDefinition(
    JSON.stringify({
      name: "omitted-scope",
      steps: [{ id: "run", kind: "run", command: "echo ok" }],
    }),
  );
  const explicitEmpty = parseWorkflowDefinition(
    JSON.stringify({
      name: "empty-scope",
      writeScope: [],
      steps: [{ id: "run", kind: "run", command: "echo ok" }],
    }),
  );
  assert.equal(omitted.writeScopeExplicit, false);
  assert.equal(explicitEmpty.writeScopeExplicit, true);
  assert.deepEqual(omitted.steps[0].writeScope, []);
  assert.deepEqual(explicitEmpty.steps[0].writeScope, []);
  assert.equal(validateWorkflowDefinitionPreflight(omitted).allowed, true);
  assert.equal(validateWorkflowDefinitionPreflight(explicitEmpty).allowed, true);
});

test("在途 Workflow 可由运行登记取消，外层保留原始错误码与真实尝试状态", async () => {
  let abortRun;
  let unregistered = false;
  let markStarted;
  const started = new Promise((resolve) => {
    markStarted = resolve;
  });
  const executor = createDesktopWorkflowExecutor({
    dispatchTool(call, signal, correlation, onDispatchStart) {
      onDispatchStart?.();
      markStarted();
      return new Promise((resolve) => {
        signal.addEventListener(
          "abort",
          () =>
            resolve({
              ok: false,
              toolName: call.type,
              operationId: "tool-cancelled",
              attempted: true,
              cancelled: true,
              correlation,
              content: "cancelled",
              failure: {
                code: "COMMAND_CANCELLED",
                message: "cancelled",
              },
            }),
          { once: true },
        );
      });
    },
  });
  const script = JSON.stringify({
    name: "cancel-live",
    steps: [{ id: "run", kind: "run", command: "sleep 30" }],
  });
  const handler = createWorkflowAgentToolHandler({
    executor,
    journal: memoryJournal(),
    getContextKey: () => "session-a|/fixture",
    onRunStart(registration) {
      assert.equal(registration.contextKey, "session-a|/fixture");
      abortRun = registration.abort;
      return () => {
        unregistered = true;
      };
    },
  });
  const pending = handler({
    operationId: "call_cancel_live",
    toolName: "workflow",
    call: { type: "workflow" },
    raw: { script, args: {} },
    signal: new AbortController().signal,
  });
  await started;
  abortRun("workspace_changed");
  const cancelled = await pending;
  assert.equal(cancelled.ok, false);
  assert.equal(cancelled.cancelled, true);
  assert.equal(cancelled.attempted, true);
  assert.equal(cancelled.originalCode, "COMMAND_CANCELLED");
  assert.equal(cancelled.resultUnknown, true);
  assert.equal(cancelled.recheckRequired, true);
  assert.equal(unregistered, true);

  const failedExecutor = createDesktopWorkflowExecutor({
    async dispatchTool(_call, _signal, correlation) {
      return {
        ok: false,
        toolName: "task_run_capture",
        operationId: "tool-failed",
        attempted: true,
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
    operationId: "call_failed_original_code",
    toolName: "workflow",
    call: { type: "workflow" },
    raw: {
      script: JSON.stringify({
        name: "preserve-original-code",
        steps: [{ id: "run", kind: "run", command: "exit 7" }],
      }),
      args: {},
    },
    signal: new AbortController().signal,
  });
  assert.equal(failed.ok, false);
  assert.equal(failed.attempted, true);
  assert.equal(failed.originalCode, "NON_ZERO_EXIT");
  assert.equal(failed.resultUnknown, true);
  assert.equal(failed.recheckRequired, true);
});
