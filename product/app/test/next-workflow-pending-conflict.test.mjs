import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { mkdtemp, readFile, realpath, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { register } from "tsx/esm/api";

register({
  tsconfig: fileURLToPath(
    new URL("../tsconfig.next.json", import.meta.url),
  ),
});

const { IpcError } = await import("../src-next/core/ipc/transport.ts");
const {
  WorkflowJournalError,
  checkWorkflowWorkspacePending,
  createAgentJournalWorkflowPort,
  isWorkflowJournalStorageErrorCode,
  parseRecoverWorkspaceRuns,
  resolveWorkflowJournalRpcCode,
} = await import("../src-next/features/workflow/workflowJournal.ts");
const { parseWorkflowDefinition } = await import(
  "../src-next/features/workflow/workflowParser.ts"
);
const { runWorkflowDefinition } = await import(
  "../src-next/features/workflow/workflowRunner.ts"
);
const { createDesktopWorkflowExecutor } = await import(
  "../src-next/features/workflow/workflowExecutor.ts"
);
const { createWorkflowRuntimeWiring } = await import(
  "../src-next/app/workflowRuntimeWiring.ts"
);
const { createWorkflowPanelRunPreparer } = await import(
  "../src-next/app/workflowPanelRunPreparation.ts"
);
const { prepareWorkflowApproval } = await import(
  "../src-next/app/workflowApproval.ts"
);
const { createWorkflowToolAuthorizer } = await import(
  "../src-next/app/workflowToolGuard.ts"
);
const {
  clearAllWorkflowRunApprovals,
  clearWorkflowRunApproval,
  getWorkflowRunApproval,
} = await import("../src-next/app/workflowApprovalRegistry.ts");
const { createWorkflowRunRegistry } = await import(
  "../src-next/app/workflowRunRegistry.ts"
);
const { createWorkflowAgentToolHandler } = await import(
  "../src-next/app/workflowAgentTool.ts"
);
const { createDesktopToolDispatch } = await import(
  "../src-next/features/agent/desktopToolDispatch.ts"
);
const { checkToolCapability } = await import(
  "../src-next/features/agent/toolContract.ts"
);
const { createLoopApproval } = await import(
  "../src-next/features/agent/approvalPolicy.ts"
);
const { createEvidenceLedger, runToolLoop } = await import(
  "../src-next/features/agent/index.ts"
);

const SCRIPT = JSON.stringify({
  name: "pending-conflict-guard",
  writeScope: ["out.txt"],
  steps: [
    {
      id: "write",
      kind: "run",
      command: "printf applied > out.txt",
      writeTargets: ["out.txt"],
    },
  ],
});

function stripComments(source) {
  return source
    .replace(/\/\*[\s\S]*?\*\//g, "")
    .replace(/^\s*\/\/.*$/gm, "")
    .replace(/([^:])\/\/.*$/gm, "$1");
}

function createFakeJournalBackend() {
  const runs = new Map();
  const requests = [];
  let storageError = null;
  let forceConflictOnOp = null;

  const pendingForRoot = (root) =>
    [...runs.values()]
      .filter(
        (run) =>
          run.root === root &&
          ["running", "reconcile", "cancelling"].includes(run.state) &&
          run.steps.some(
            (step) => step.state === "intent" || step.state === "unknown",
          ),
      )
      .map((run) => ({
        sessionId: run.sessionId,
        runId: run.runId,
        generation: run.generation,
        seq: run.seq,
        sameWindow: run.sameWindow,
        steps: run.steps
          .filter((step) => step.state === "intent" || step.state === "unknown")
          .map((step) => ({
            stepId: step.stepId,
            effect: step.effect,
            state: step.state,
            ...(step.stepNumber !== undefined
              ? { stepNumber: step.stepNumber }
              : {}),
            ...(step.attempt !== undefined ? { attempt: step.attempt } : {}),
          })),
      }));

  const seedPending = ({
    root,
    sessionId,
    runId,
    stepId = "deadbeef01",
    state = "unknown",
    sameWindow = true,
  }) => {
    runs.set(runId, {
      root,
      sessionId,
      runId,
      generation: 1,
      seq: 2,
      state: state === "unknown" ? "reconcile" : "running",
      sameWindow,
      steps: [{ stepId, effect: "command", state, stepNumber: 1, attempt: 1 }],
    });
  };

  const invoke = async (request) => {
    requests.push(structuredClone(request));
    if (storageError) {
      throw storageError;
    }
    if (request.op === "recover_workspace") {
      return { runs: pendingForRoot(request.root) };
    }
    if (forceConflictOnOp && request.op === forceConflictOnOp) {
      throw new IpcError("agent_journal", "PENDING_CONFLICT");
    }
    if (request.op === "recover") {
      const own = [...runs.values()]
        .filter((run) => run.root === request.root && run.sessionId === request.sessionId)
        .at(-1);
      if (!own) return { pending: false, pendingSteps: [], ledger: null };
      const pendingSteps = own.steps.filter(
        (step) => step.state === "intent" || step.state === "unknown",
      );
      return {
        runId: own.runId,
        generation: own.generation,
        seq: own.seq,
        state: own.state,
        pending: pendingSteps.length > 0 || own.state === "reconcile" || own.state === "cancelling",
        pendingSteps,
        ledger: null,
      };
    }
    if (request.op === "begin") {
      if (pendingForRoot(request.root).some((run) => run.sessionId !== request.sessionId)) {
        throw new IpcError("agent_journal", "PENDING_CONFLICT");
      }
      const run = {
        root: request.root,
        sessionId: request.sessionId,
        runId: request.workflowRunId,
        generation: 1,
        seq: 1,
        state: "running",
        sameWindow: true,
        steps: [],
      };
      runs.set(run.runId, run);
      return { runId: run.runId, generation: 1, seq: 1, changeRev: 0, goalRev: 1, pending: false };
    }
    if (request.op === "intent") {
      if (pendingForRoot(request.root).some((run) => run.sessionId !== request.sessionId)) {
        throw new IpcError("agent_journal", "PENDING_CONFLICT");
      }
      const run = runs.get(request.runId);
      run.seq += 1;
      run.steps.push({
        stepId: request.data.stepId,
        effect: request.data.effect,
        state: "intent",
        stepNumber: request.data.stepNumber,
        attempt: request.data.attempt,
      });
      return { seq: run.seq, state: run.state, changeRev: 0, pending: false };
    }
    if (request.op === "receipt") {
      const run = runs.get(request.runId);
      run.seq += 1;
      const step = run.steps.find((item) => item.stepId === request.data.stepId);
      if (step) step.state = "received";
      return { seq: run.seq, state: run.state, changeRev: 1, pending: false };
    }
    if (request.op === "finish") {
      const run = runs.get(request.runId);
      run.seq += 1;
      run.state = "terminal";
      return { seq: run.seq, state: "terminal", changeRev: 1, pending: false };
    }
    if (request.op === "reconcile_step") {
      if (request.closeAfterReview === true && request.confirmed !== true) {
        throw new IpcError("agent_journal", "PROTOCOL_MISMATCH");
      }
      const run = runs.get(request.runId);
      if (!run) throw new IpcError("agent_journal", "STALE_GENERATION");
      if (request.data.resolution === "needs_user") {
        run.seq += 1;
        run.state = "reconcile";
        return { runId: run.runId, seq: run.seq, pending: true, state: "reconcile" };
      }
      const step = run.steps.find((item) => item.stepId === request.data.stepId);
      if (step) step.state = request.data.resolution === "verified_applied" ? "received" : "abandoned";
      run.seq += 1;
      run.state = "terminal";
      return { runId: run.runId, seq: run.seq, pending: false, state: "terminal" };
    }
    throw new Error(`unexpected op: ${request.op}`);
  };

  return {
    requests,
    seedPending,
    invoke,
    setStorageError(error) {
      storageError = error;
    },
    setForceConflictOnOp(op) {
      forceConflictOnOp = op;
    },
    clearAll() {
      runs.clear();
    },
    pendingForRoot,
  };
}

async function createWorkspace(t, label) {
  const root = await mkdtemp(join(await realpath(tmpdir()), `openlumind-p0-${label}-`));
  t.after(async () => {
    await rm(root, { recursive: true, force: true });
  });
  return root;
}

function createScenario({ root, sessionId, backend, onBeforeApproval }) {
  const context = {
    mode: "agent",
    sessionId,
    workspaceRoot: root,
  };
  const settings = {
    defaultApprovalMode: "ask",
    blockDangerousCommands: true,
  };
  const prompts = [];
  const commands = [];
  const registrations = [];
  const registry = createWorkflowRunRegistry();
  const recordRegistration = (registration) => {
    registrations.push(registration.runId);
    return registry.register(registration);
  };
  const authorizer = createWorkflowToolAuthorizer({
    getContext: () => context,
    getAgentTeamEnabled: () => true,
    readSecuritySettings: () => settings,
    async requestApproval(_call, decision, _signal, _correlation, approvalContext) {
      prompts.push({ decision, approvalContext });
      await onBeforeApproval?.();
      return true;
    },
  });
  const runtimeWiring = createWorkflowRuntimeWiring({
    captureRunContext: () => authorizer.captureRunContext(),
    registry,
    invokeJournal: backend.invoke,
  });

  let desktopDispatch;
  const executor = createDesktopWorkflowExecutor({
    validateRun: () => ({ allowed: true }),
    validateToolCall: (call) => checkToolCapability(call, { gatewayMode: "agent" }),
    async dispatchTool(call, signal, correlation, onDispatchStart, runContext) {
      const authorization = await authorizer(call, signal, correlation, undefined, runContext);
      if (!authorization.allowed) return authorization.receipt;
      const verified = authorization.verifyDispatch?.() ?? authorization;
      if (!verified.allowed) return verified.receipt;
      onDispatchStart?.();
      const receipt = await desktopDispatch(call, signal, undefined, {
        workspaceRoot: root,
        sessionId: context.sessionId,
      });
      return {
        ok: receipt.ok,
        toolName: receipt.toolName,
        status: receipt.status,
        operationId: receipt.operationId,
        attempted: receipt.attempted,
        denied: receipt.status === "denied",
        blocked: receipt.failure?.code === "APPROVAL_CONTEXT_CHANGED",
        cancelled: receipt.status === "cancelled",
        resultUnknown: receipt.recheckRequired === true,
        recheckRequired: receipt.recheckRequired === true,
        originalCode: receipt.failure?.code,
        mutated: receipt.mutated,
        changedFiles: receipt.changedFiles,
        mutatedPaths: receipt.mutatedPaths,
        fileSummary: receipt.fileSummary,
        content: receipt.content,
        exitCode: receipt.exitCode ?? null,
        firstError: receipt.firstError,
        failure: receipt.failure
          ? { code: String(receipt.failure.code), message: String(receipt.failure.message) }
          : undefined,
        correlation,
        raw: receipt,
      };
    },
  });

  const runWorkflowTool = createWorkflowAgentToolHandler({
    executor,
    createJournal: runtimeWiring.createJournal,
    onRunStart: recordRegistration,
  });

  desktopDispatch = createDesktopToolDispatch({
    getWorkspaceRoot: () => root,
    getSessionId: () => context.sessionId,
    runWorkflowTool,
    ipcPorts: {
      files: {},
      tasks: {
        async taskRunCapture(args) {
          commands.push(args.command);
          const targets = Array.isArray(args.writeTargets) ? args.writeTargets : [];
          const snapshot = async () =>
            new Map(
              await Promise.all(
                targets.map(async (rel) => {
                  try {
                    return [rel, await readFile(join(args.cwd, rel), "utf8")];
                  } catch {
                    return [rel, null];
                  }
                }),
              ),
            );
          const before = await snapshot();
          return await new Promise((resolve) => {
            const child = spawn("/bin/sh", ["-c", args.command], { cwd: args.cwd });
            child.on("close", async (code) => {
              const after = await snapshot();
              const targetChanges = targets.filter((rel) => before.get(rel) !== after.get(rel));
              resolve({
                effectiveTimeoutSecs: 30,
                spoolPaths: [],
                targetChanges,
                code: code ?? 1,
                stdout: "",
                stderr: "",
                combined: "",
                stdoutBytes: 0,
                stderrBytes: 0,
                truncated: false,
                timedOut: false,
                cancelled: false,
                diagnostics: {
                  exitCode: code ?? 1,
                  signal: null,
                  timedOut: false,
                  cancelled: false,
                  waitingForInput: false,
                  truncated: false,
                  outputBytes: 0,
                },
                sandbox: "workspace",
                sandboxDenied: false,
                sandboxBroken: false,
              });
            });
          });
        },
        async taskCancelCapture() {
          return false;
        },
      },
      ai: {
        webSearch: async () => { throw new Error("unexpected"); },
        webFetch: async () => { throw new Error("unexpected"); },
      },
      machine: {
        probeCommand: async () => { throw new Error("unexpected"); },
      },
    },
  });

  const preparePanel = createWorkflowPanelRunPreparer({
    freezeRunContext: runtimeWiring.freezeRunContext,
    checkPendingConflict: runtimeWiring.checkPendingConflict,
    authorize: (call, signal, approvalContext, runContext) =>
      authorizer(call, signal, undefined, approvalContext, runContext),
    getExecutor: () => executor,
  });

  async function runPanel(runId) {
    const controller = new AbortController();
    const captured = runtimeWiring.panelRuntime.captureRunContext();
    let unregister = () => undefined;
    try {
      const preparation = await preparePanel({
        runId,
        script: SCRIPT,
        args: {},
        runContext: captured.runContext,
        signal: controller.signal,
      });
      if (!preparation.allowed) {
        return {
          preparation,
          run: null,
          approvalStatus: getWorkflowRunApproval(runId, captured.runContext).status,
        };
      }
      unregister = recordRegistration({
        runId,
        contextKey: captured.contextKey,
        abort: (reason) => controller.abort(reason),
      });
      const journal = runtimeWiring.createJournal(captured.runContext);
      const run = await runWorkflowDefinition(parseWorkflowDefinition(SCRIPT), {
        runId,
        signal: controller.signal,
        runContext: captured.runContext,
        journal,
        executeStep: executor,
      });
      return { preparation, run, approvalStatus: "cleared-after" };
    } finally {
      unregister();
      clearWorkflowRunApproval(runId);
    }
  }

  async function runAgent() {
    const loopApproval = createLoopApproval({
      mode: "default",
      readSecuritySettings: () => settings,
    });
    const loop = await runToolLoop("p0-agent", {
      root,
      workspaceRoots: [root],
      ledger: createEvidenceLedger(root),
      mode: "default",
      securityGate: (request) => loopApproval.securityGate(request),
      capabilityGate: (call) => checkToolCapability(call, { gatewayMode: "agent" }),
      prepareApproval: async (call, signal) => {
        if (call.type !== "workflow") return null;
        const runContext = authorizer.captureRunContext();
        return prepareWorkflowApproval({
          call,
          script: typeof call.script === "string" ? call.script : "",
          args: {},
          workspaceRoot: root,
          executor,
          runContext,
          getRunContext: () => authorizer.captureRunContext(),
          checkPendingConflict: runtimeWiring.checkPendingConflict,
        });
      },
      async requestApproval(_call, decision, _signal, _correlation, approvalContext) {
        prompts.push({ decision, approvalContext });
        await onBeforeApproval?.();
        return true;
      },
      model: async ({ round }) =>
        round === 0
          ? {
              text: "",
              calls: [
                {
                  id: "call-wf",
                  name: "workflow",
                  args: { script: SCRIPT, args: {} },
                },
              ],
            }
          : { text: "done", calls: [] },
      dispatch: (call, signal) =>
        desktopDispatch(call, signal, undefined, {
          workspaceRoot: root,
          sessionId: context.sessionId,
        }),
    });
    return {
      loop,
      receipt: loop.receipts.find((item) => item.toolName === "workflow"),
    };
  }

  return { prompts, commands, registrations, runPanel, runAgent };
}

test("P0-1 错误码解析准确区分裸码、IPC 包装、存储故障与未知错误", () => {
  // 1) 裸码
  assert.equal(resolveWorkflowJournalRpcCode("PENDING_CONFLICT"), "WORKFLOW_JOURNAL_PENDING_CONFLICT");
  assert.equal(resolveWorkflowJournalRpcCode("SCHEMA_MISMATCH"), "WORKFLOW_JOURNAL_SCHEMA_MISMATCH");
  assert.equal(resolveWorkflowJournalRpcCode("FORBIDDEN_PATH"), "WORKFLOW_JOURNAL_FORBIDDEN_PATH");
  assert.equal(resolveWorkflowJournalRpcCode("WORKFLOW_JOURNAL_PENDING_CONFLICT"), "WORKFLOW_JOURNAL_PENDING_CONFLICT");

  // 2) IPC 包装
  assert.equal(
    resolveWorkflowJournalRpcCode(new IpcError("agent_journal", "PENDING_CONFLICT")),
    "WORKFLOW_JOURNAL_PENDING_CONFLICT",
  );
  assert.equal(
    resolveWorkflowJournalRpcCode("[IPC:agent_journal] PENDING_CONFLICT: active run"),
    "WORKFLOW_JOURNAL_PENDING_CONFLICT",
  );
  assert.equal(
    resolveWorkflowJournalRpcCode(new IpcError("agent_journal", "WORKFLOW_JOURNAL_PENDING_CONFLICT")),
    "WORKFLOW_JOURNAL_PENDING_CONFLICT",
  );

  // 3) 存储故障与冲突严格区分
  for (const raw of ["STORE_UNAVAILABLE", "STORE_BUSY", "STORE_FULL", "STORE_CORRUPT", "SCHEMA_MISMATCH"]) {
    const bareCode = resolveWorkflowJournalRpcCode(raw);
    const wrappedCode = resolveWorkflowJournalRpcCode(new IpcError("agent_journal", `${raw}: details`));
    assert.equal(bareCode, `WORKFLOW_JOURNAL_${raw}`);
    assert.equal(wrappedCode, `WORKFLOW_JOURNAL_${raw}`);
    assert.equal(isWorkflowJournalStorageErrorCode(bareCode), true);
  }
  assert.equal(isWorkflowJournalStorageErrorCode("WORKFLOW_JOURNAL_UNAVAILABLE"), true);
  assert.equal(isWorkflowJournalStorageErrorCode("WORKFLOW_JOURNAL_PENDING_CONFLICT"), false);

  // 4) 未知错误统一回退，不再伪造协议码
  for (const unknown of [
    new Error("socket hang up"),
    new IpcError("agent_journal", "unexpected panic"),
    new Error("ENOENT"),
    "CUSTOM_UNKNOWN_CODE",
  ]) {
    assert.equal(resolveWorkflowJournalRpcCode(unknown), "WORKFLOW_JOURNAL_UNAVAILABLE");
  }
});

test("P0-1 begin/intent 收到 IPC 包装 PENDING_CONFLICT 时反查原运行标识且不误报不可用", async () => {
  const backend = createFakeJournalBackend();
  backend.seedPending({
    root: "/proj/a",
    sessionId: "sess-old",
    runId: "wf_origin_run",
    state: "unknown",
  });
  backend.setForceConflictOnOp("begin");
  const port = createAgentJournalWorkflowPort({
    sessionId: "sess-new",
    workspaceRoot: "/proj/a",
    invoke: backend.invoke,
  });

  await assert.rejects(
    () =>
      port.recordIntent({
        runId: "wf_new_run",
        stepId: "s1",
        attempt: 1,
        operationId: "wf_new_run:step:s1:attempt:1",
        effect: "command",
        toolName: "task_run_capture",
        targets: ["out.txt"],
      }),
    (error) => {
      assert.equal(error instanceof WorkflowJournalError, true);
      assert.equal(error.code, "WORKFLOW_JOURNAL_PENDING_CONFLICT");
      assert.match(error.message, /wf_origin_run/);
      assert.match(error.message, /工作流核查/);
      assert.equal(error.conflictRuns?.[0]?.runId, "wf_origin_run");
      return true;
    },
  );

  // 反查自身失败仍保留 PENDING_CONFLICT 主码。
  const flakyPort = createAgentJournalWorkflowPort({
    sessionId: "sess-new",
    workspaceRoot: "/proj/a",
    invoke: async (req) => {
      if (req.op === "recover") return { pending: false, pendingSteps: [], ledger: null };
      if (req.op === "begin") throw new IpcError("agent_journal", "PENDING_CONFLICT");
      throw new Error("recover_workspace unavailable");
    },
  });
  await assert.rejects(
    () =>
      flakyPort.recordIntent({
        runId: "wf_new_run_2",
        stepId: "s1",
        attempt: 1,
        operationId: "wf_new_run_2:step:s1:attempt:1",
        effect: "command",
        toolName: "task_run_capture",
        targets: ["out.txt"],
      }),
    (error) => error.code === "WORKFLOW_JOURNAL_PENDING_CONFLICT",
  );

  // parseRecoverWorkspaceRuns 拒绝非法响应。
  assert.throws(() => parseRecoverWorkspaceRuns({}), /WORKFLOW_JOURNAL_PROTOCOL_ERROR|无效/);
  assert.throws(
    () => parseRecoverWorkspaceRuns({ runs: [{ runId: "wf_x" }] }),
    /无效/,
  );
  assert.throws(
    () =>
      parseRecoverWorkspaceRuns({
        runs: [
          {
            sessionId: "s",
            runId: "wf_x",
            generation: 1,
            seq: 2,
            sameWindow: true,
            steps: [{ stepId: "abc", effect: "command", state: "done" }],
          },
        ],
      }),
    /无效/,
  );

  // 零步骤进入真实分发且已有 WORKFLOW_JOURNAL_ 码时，finish 失败不得覆写为 RESULT_UNKNOWN。
  const runnerResult = await runWorkflowDefinition(parseWorkflowDefinition(SCRIPT), {
    runId: "wf_preserve_journal_code",
    journal: {
      recoverPending: async () => {
        throw new WorkflowJournalError(
          "WORKFLOW_JOURNAL_PENDING_CONFLICT",
          "原运行标识 wf_origin_run 冲突",
        );
      },
      recordIntent: async () => undefined,
      recordReceipt: async () => undefined,
      finish: async () => {
        throw new Error("finish should not overwrite");
      },
    },
    executeStep: async () => {
      throw new Error("must not execute");
    },
  });
  assert.equal(runnerResult.code, "WORKFLOW_JOURNAL_PENDING_CONFLICT");
  assert.equal(runnerResult.resultUnknown ?? false, false);
});

test("P0-2 双入口在同项目原会话/新会话冲突时零审批、零运行、零写入，且不同项目隔离放行", async (t) => {
  clearAllWorkflowRunApprovals();
  const rootA = await createWorkspace(t, "proj-a");
  const rootB = await createWorkspace(t, "proj-b");
  const backend = createFakeJournalBackend();
  backend.seedPending({
    root: rootA,
    sessionId: "sess-orig",
    runId: "wf_conflict_origin",
    state: "unknown",
  });

  const reviewEvents = [];
  const prevWindow = globalThis.window;
  globalThis.window = {
    dispatchEvent(event) {
      reviewEvents.push({ type: event.type, focus: event.detail?.focus });
      return true;
    },
  };
  t.after(() => {
    globalThis.window = prevWindow;
    clearAllWorkflowRunApprovals();
  });

  // 同项目原会话与新会话（面板与 Agent）
  for (const sessionId of ["sess-orig", "sess-new"]) {
    const panel = createScenario({ root: rootA, sessionId, backend });
    const panelRes = await panel.runPanel(`wf_panel_${sessionId}`);
    assert.equal(panelRes.preparation.allowed, false);
    assert.equal(panelRes.preparation.code, "WORKFLOW_JOURNAL_PENDING_CONFLICT");
    assert.match(panelRes.preparation.message, /wf_conflict_origin/);
    assert.equal(panelRes.preparation.pendingRuns?.[0]?.runId, "wf_conflict_origin");
    assert.equal(panel.prompts.length, 0, "冲突时面板不得弹出执行审批");
    assert.equal(panel.registrations.length, 0);
    assert.equal(panel.commands.length, 0);

    const agent = createScenario({ root: rootA, sessionId, backend });
    const agentRes = await agent.runAgent();
    assert.equal(agentRes.receipt?.status, "denied");
    assert.equal(agentRes.receipt?.failure?.code, "WORKFLOW_JOURNAL_PENDING_CONFLICT");
    assert.match(agentRes.receipt?.content ?? "", /wf_conflict_origin/);
    assert.equal(agent.prompts.length, 0, "冲突时 Agent 不得弹出执行审批");
    assert.equal(agent.registrations.length, 0);
    assert.equal(agent.commands.length, 0);
  }

  assert.equal(
    backend.requests.some((req) => req.op === "begin"),
    false,
    "冲突预检拦截后不得新增 begin",
  );
  assert.ok(reviewEvents.some((evt) => evt.type === "workflow-review" && evt.focus === false));
  await assert.rejects(() => readFile(join(rootA, "out.txt"), "utf8"), { code: "ENOENT" });

  // 不同项目 B 正常审批并执行
  const projectB = createScenario({ root: rootB, sessionId: "sess-b", backend });
  const resB = await projectB.runPanel("wf_proj_b_ok");
  assert.equal(resB.preparation.allowed, true);
  assert.equal(resB.run.ok, true, JSON.stringify(resB.run));
  assert.equal(projectB.prompts.length, 1);
  assert.equal(await readFile(join(rootB, "out.txt"), "utf8"), "applied");
});

test("P0-2 真实存储故障在审批前拦截，绝不误报为运行冲突", async (t) => {
  clearAllWorkflowRunApprovals();
  const root = await createWorkspace(t, "storage-err");
  const backend = createFakeJournalBackend();

  for (const rawErr of ["STORE_UNAVAILABLE: disk io", "STORE_CORRUPT: bad header"]) {
    backend.setStorageError(new IpcError("agent_journal", rawErr));
    const expectedCode = rawErr.startsWith("STORE_UNAVAILABLE")
      ? "WORKFLOW_JOURNAL_STORE_UNAVAILABLE"
      : "WORKFLOW_JOURNAL_STORE_CORRUPT";

    const panel = createScenario({ root, sessionId: "sess-s", backend });
    const panelRes = await panel.runPanel("wf_storage_panel");
    assert.equal(panelRes.preparation.allowed, false);
    assert.equal(panelRes.preparation.code, expectedCode);
    assert.match(panelRes.preparation.message, /持久化日志存储不可用/);
    assert.doesNotMatch(panelRes.preparation.message, /未决运行冲突/);
    assert.equal(panel.prompts.length, 0);
    assert.equal(panel.commands.length, 0);

    const agent = createScenario({ root, sessionId: "sess-s", backend });
    const agentRes = await agent.runAgent();
    assert.equal(agentRes.receipt?.failure?.code, expectedCode);
    assert.match(agentRes.receipt?.content ?? "", /持久化日志存储不可用/);
    assert.doesNotMatch(agentRes.receipt?.content ?? "", /未决运行冲突/);
    assert.equal(agent.prompts.length, 0);
    assert.equal(agent.commands.length, 0);
  }
  const direct = await checkWorkflowWorkspacePending({
    workspaceRoot: root,
    sessionId: "sess-s",
    invoke: undefined,
  });
  assert.equal(direct.blocked, true);
  assert.equal(direct.code, "WORKFLOW_JOURNAL_UNAVAILABLE");
});

test("P0-2 审批等待期间产生并发冲突或事务写锁碰撞均阻止派发", async (t) => {
  clearAllWorkflowRunApprovals();
  const root1 = await createWorkspace(t, "race-approval");
  const backend1 = createFakeJournalBackend();
  const racingPanel = createScenario({
    root: root1,
    sessionId: "sess-late",
    backend: backend1,
    onBeforeApproval: () => {
      backend1.seedPending({
        root: root1,
        sessionId: "sess-early",
        runId: "wf_race_winner",
        state: "intent",
      });
    },
  });
  const res1 = await racingPanel.runPanel("wf_race_loser");
  assert.equal(res1.preparation.allowed, false);
  assert.equal(res1.preparation.code, "WORKFLOW_JOURNAL_PENDING_CONFLICT");
  assert.match(res1.preparation.message, /wf_race_winner/);
  assert.equal(res1.approvalStatus, "missing", "并发冲突不得登记运行级授权");
  assert.equal(racingPanel.commands.length, 0);
  assert.equal(backend1.requests.some((req) => req.op === "begin"), false);

  // 预检与 beforeDispatch 通过后，在 begin 事务写锁内碰撞 PENDING_CONFLICT。
  const root2 = await createWorkspace(t, "race-lock");
  const backend2 = createFakeJournalBackend();
  backend2.setForceConflictOnOp("begin");
  const lockPanel = createScenario({ root: root2, sessionId: "sess-lock", backend: backend2 });
  const res2 = await lockPanel.runPanel("wf_lock_loser");
  assert.equal(res2.preparation.allowed, true);
  assert.equal(res2.run.ok, false);
  assert.equal(res2.run.code, "WORKFLOW_JOURNAL_PENDING_CONFLICT");
  assert.equal(lockPanel.commands.length, 0);
  await assert.rejects(() => readFile(join(root2, "out.txt"), "utf8"), { code: "ENOENT" });
});

test("P0-2 核查取消或第一次确认未完成时继续阻断，二次确认后恢复放行", async (t) => {
  clearAllWorkflowRunApprovals();
  const root = await createWorkspace(t, "review-gate");
  const backend = createFakeJournalBackend();
  backend.seedPending({
    root,
    sessionId: "sess-orig",
    runId: "wf_review_origin",
    stepId: "hash-step-1",
    state: "unknown",
  });

  // 1) 未完成确认（needs_user）仍阻断
  await backend.invoke({
    op: "reconcile_step",
    sessionId: "sess-orig",
    root,
    runId: "wf_review_origin",
    generation: 1,
    expectedSeq: 2,
    data: { stepId: "hash-step-1", resolution: "needs_user" },
  });
  const afterCancel = await createScenario({ root, sessionId: "sess-next", backend }).runPanel("wf_try_1");
  assert.equal(afterCancel.preparation.allowed, false);
  assert.equal(afterCancel.preparation.code, "WORKFLOW_JOURNAL_PENDING_CONFLICT");

  // 2) 仅第一次确认（缺 confirmed:true）被拒绝且仍阻断
  await assert.rejects(
    () =>
      backend.invoke({
        op: "reconcile_step",
        sessionId: "sess-orig",
        root,
        runId: "wf_review_origin",
        generation: 1,
        expectedSeq: 3,
        closeAfterReview: true,
        data: { stepId: "hash-step-1", resolution: "not_applied", mutated: false },
      }),
    /PROTOCOL_MISMATCH/,
  );
  const afterFirstClick = await createScenario({ root, sessionId: "sess-next", backend }).runPanel("wf_try_2");
  assert.equal(afterFirstClick.preparation.allowed, false);
  assert.equal(afterFirstClick.preparation.code, "WORKFLOW_JOURNAL_PENDING_CONFLICT");

  // 3) 完成二次确认后放行新运行
  await backend.invoke({
    op: "reconcile_step",
    sessionId: "sess-orig",
    root,
    runId: "wf_review_origin",
    generation: 1,
    expectedSeq: 3,
    confirmed: true,
    closeAfterReview: true,
    data: { stepId: "hash-step-1", resolution: "not_applied", mutated: false },
  });
  const afterReviewed = await createScenario({ root, sessionId: "sess-next", backend }).runPanel("wf_try_3");
  assert.equal(afterReviewed.preparation.allowed, true);
  assert.equal(afterReviewed.run.ok, true, JSON.stringify(afterReviewed.run));
  assert.equal(await readFile(join(root, "out.txt"), "utf8"), "applied");
});

test("生产接线连接守卫：双入口注入预检、面板核查入口与 Rust 二次确认守卫存在", async () => {
  const bootstrap = stripComments(
    await readFile(new URL("../src-next/app/bootstrap.ts", import.meta.url), "utf8"),
  );
  const occurrences =
    bootstrap.match(/checkPendingConflict:\s*workflowRuntime\.checkPendingConflict/g) ?? [];
  assert.equal(
    occurrences.length,
    2,
    "bootstrap.ts 必须在面板和 Agent 两个入口均接入 workflowRuntime.checkPendingConflict",
  );

  const panel = stripComments(
    await readFile(new URL("../src-next/features/workflow/WorkflowPanel.tsx", import.meta.url), "utf8"),
  );
  assert.match(panel, /WORKFLOW_JOURNAL_PENDING_CONFLICT/);
  assert.match(panel, /isWorkflowJournalStorageErrorCode/);
  assert.match(panel, /打开工作流核查/);
  assert.match(panel, /runtime\?\.openReview/);

  const recovery = stripComments(
    await readFile(new URL("../src-next/app/WorkflowRecovery.tsx", import.meta.url), "utf8"),
  );
  assert.match(recovery, /parseRecoverWorkspaceRuns/);
  assert.match(recovery, /resolveWorkflowJournalRpcCode/);
  assert.match(recovery, /detail\?\.focus === true/);

  const journalRs = await readFile(
    new URL("../src-tauri/src/agent_runtime/journal.rs", import.meta.url),
    "utf8",
  );
  assert.match(
    journalRs,
    /req\["closeAfterReview"\]\s*==\s*true\s*&&\s*req\["confirmed"\]\s*!=\s*true/,
  );
});
