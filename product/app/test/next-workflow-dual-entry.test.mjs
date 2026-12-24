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

const { createWorkflowToolAuthorizer } = await import(
  "../src-next/app/workflowToolGuard.ts"
);
const { createWorkflowPanelRunPreparer } = await import(
  "../src-next/app/workflowPanelRunPreparation.ts"
);
const { prepareWorkflowApproval } = await import(
  "../src-next/app/workflowApproval.ts"
);
const {
  clearAllWorkflowRunApprovals,
  clearWorkflowRunApproval,
  getWorkflowRunApproval,
} = await import("../src-next/app/workflowApprovalRegistry.ts");
const { createWorkflowRunRegistry } = await import(
  "../src-next/app/workflowRunRegistry.ts"
);
const { createWorkflowRuntimeWiring } = await import(
  "../src-next/app/workflowRuntimeWiring.ts"
);
const { createWorkflowAgentToolHandler } = await import(
  "../src-next/app/workflowAgentTool.ts"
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
const { readPreparedWorkflowMetadata } = await import(
  "../src-next/core/security/internalCallMetadata.ts"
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
const {
  createEvidenceLedger,
  runToolLoop,
} = await import("../src-next/features/agent/index.ts");

const SCRIPT = JSON.stringify({
  name: "dual-entry-count",
  description: "读取样本、写入一次计数、读回并汇总",
  writeScope: ["count.txt"],
  steps: [
    { id: "read-seed", kind: "read", command: "sample.txt" },
    {
      id: "write-count",
      kind: "run",
      command: "cp payload.txt count.txt",
      needs: ["read-seed"],
    },
    {
      id: "read-count",
      kind: "read",
      command: "count.txt",
      needs: ["write-count"],
    },
    {
      id: "report",
      kind: "report",
      template: "样本、计数与读回结果",
      needs: ["read-count"],
    },
  ],
});

function createMemoryJournal() {
  let state;
  const port = createDurableWorkflowJournalPort({
    load: () => state,
    save: (next) => {
      state = structuredClone(next);
    },
  });
  return { port };
}

function shellResult({
  code,
  stdout,
  stderr,
  cancelled,
  timedOut,
}) {
  const combined = [stdout, stderr].filter(Boolean).join("");
  return {
    effectiveTimeoutSecs: 30,
    spoolPaths: [],
    code,
    stdout,
    stderr,
    combined,
    stdoutBytes: Buffer.byteLength(stdout),
    stderrBytes: Buffer.byteLength(stderr),
    truncated: false,
    timedOut,
    diagnostics: {
      exitCode: code,
      signal: null,
      timedOut,
      cancelled,
      waitingForInput: false,
      truncated: false,
      outputBytes: Buffer.byteLength(combined),
    },
    cancelled,
    sandbox: "workspace",
    sandboxDenied: false,
    sandboxBroken: false,
  };
}

function createTaskPort(commands) {
  const active = new Map();
  return {
    async taskRunCapture(args) {
      commands.push({
        command: args.command,
        cwd: args.cwd,
        sandbox: args.sandbox,
        noNetwork: args.noNetwork,
        writeScope: args.writeScope,
      });
      const controller = new AbortController();
      active.set(args.captureId, controller);
      return await new Promise((resolve) => {
        let stdout = "";
        let stderr = "";
        let settled = false;
        const child = spawn("/bin/sh", ["-c", args.command], {
          cwd: args.cwd,
          env: {
            PATH: "/usr/bin:/bin:/usr/sbin:/sbin",
            HOME: args.cwd,
            LANG: "C",
          },
          stdio: ["ignore", "pipe", "pipe"],
        });
        const timeout = setTimeout(() => {
          controller.abort("timeout");
          child.kill("SIGKILL");
        }, Math.max(1, Number(args.timeoutSecs ?? 30)) * 1000);
        const finish = (code, timedOut = false) => {
          if (settled) return;
          settled = true;
          clearTimeout(timeout);
          active.delete(args.captureId);
          resolve(
            shellResult({
              code: code ?? 1,
              stdout,
              stderr,
              cancelled: controller.signal.aborted,
              timedOut,
            }),
          );
        };
        child.stdout.setEncoding("utf8");
        child.stderr.setEncoding("utf8");
        child.stdout.on("data", (chunk) => {
          stdout += chunk;
        });
        child.stderr.on("data", (chunk) => {
          stderr += chunk;
        });
        child.on("error", (error) => {
          stderr += error.message;
          finish(127);
        });
        child.on("close", (code) => {
          finish(code, controller.signal.reason === "timeout");
        });
      });
    },
    async taskCancelCapture({ captureId }) {
      const controller = active.get(captureId);
      if (!controller) return false;
      controller.abort("cancel");
      return true;
    },
  };
}

function createFilePort() {
  const unexpected = async () => {
    throw new Error("dual-entry fixture: unexpected file operation");
  };
  return {
    async readTextFile({ path }) {
      return await readFile(path, "utf8");
    },
    writeTextFileIfUnchangedHashed: unexpected,
    editTextFile: unexpected,
    readDir: unexpected,
    listProjectFiles: unexpected,
    searchInProject: unexpected,
    findFilesScan: unexpected,
  };
}

function promptPart(decision, approvalContext) {
  return {
    decision: {
      action: decision.action,
      gate: decision.gate,
      reason: decision.reason,
      dangerous: decision.dangerous ?? false,
    },
    approvalContext: {
      workspaceRoot: approvalContext?.workspaceRoot
        ? "<fixture-workspace>"
        : approvalContext?.workspaceRoot,
      writeScope: [...(approvalContext?.writeScope ?? [])],
      writeScopeExplicit: approvalContext?.writeScopeExplicit,
      targets: [...(approvalContext?.targets ?? [])],
      urls: [...(approvalContext?.urls ?? [])],
      command: approvalContext?.command,
      commands: [...(approvalContext?.commands ?? [])],
      displayCommand: approvalContext?.displayCommand,
    },
  };
}

function stepOutputProjection(output) {
  if (
    output &&
    typeof output === "object" &&
    !Array.isArray(output) &&
    "output" in output
  ) {
    return output.output ?? null;
  }
  return output ?? null;
}

function receiptProjection(run) {
  return {
    ok: run.ok,
    cancelled: run.cancelled,
    resultUnknown: run.resultUnknown ?? false,
    receipts: run.receipts.map((receipt) => ({
      id: receipt.id,
      kind: receipt.kind,
      toolName: receipt.toolName ?? null,
      status: receipt.status,
      attempts: receipt.attempts,
      attempted: receipt.attempted ?? false,
      exitCode: receipt.exitCode ?? null,
      output: stepOutputProjection(receipt.output),
      code: receipt.code ?? null,
      resultUnknown: receipt.resultUnknown ?? false,
      mutated: receipt.mutated ?? null,
      denied: receipt.denied ?? false,
      blocked: receipt.blocked ?? false,
      cancelled: receipt.cancelled ?? false,
    })),
  };
}

function commandProjection(commands, root) {
  return commands.map((command) => ({
    ...command,
    cwd: command.cwd === root ? "<fixture-workspace>" : command.cwd,
  }));
}

async function createWorkspace(t, name) {
  const root = await mkdtemp(
    join(await realpath(tmpdir()), `openlumind-${name}-`),
  );
  await writeFile(join(root, "sample.txt"), "sample-7\n", "utf8");
  await writeFile(join(root, "payload.txt"), "1\n", "utf8");
  t.after(async () => {
    await rm(root, { recursive: true, force: true });
  });
  return root;
}

function createScenario(root, approvalMode, approve) {
  const context = {
    mode: "agent",
    sessionId: "session-dual",
    workspaceRoot: root,
  };
  const settings = {
    defaultApprovalMode: approvalMode,
    blockDangerousCommands: true,
  };
  const prompts = [];
  const commands = [];
  const registrations = [];
  const approvalAtDispatch = [];
  const panelContexts = [];
  const registry = createWorkflowRunRegistry();
  const recordRegistration = (registration) => {
    registrations.push(registration.runId);
    return registry.register(registration);
  };
  const runtimeWiring = createWorkflowRuntimeWiring({
    captureRunContext: () => authorizer.captureRunContext(),
    registry,
    invokeJournal: async () => {
      throw new Error("dual-entry fixture uses its durable memory journal");
    },
  });

  const authorizer = createWorkflowToolAuthorizer({
    getContext: () => context,
    getAgentTeamEnabled: () => true,
    readSecuritySettings: () => settings,
    async requestApproval(_call, decision, _signal, _correlation, approvalContext) {
      prompts.push(promptPart(decision, approvalContext));
      return approve;
    },
  });

  let desktopDispatch;
  const taskPort = createTaskPort(commands);
  const executor = createDesktopWorkflowExecutor({
    validateRun: () => {
      assert.equal(context.mode, "agent");
      return { allowed: true };
    },
    validateToolCall: (call) => checkToolCapability(call, { gatewayMode: "agent" }),
    async dispatchTool(call, signal, correlation, onDispatchStart, runContext) {
      const authorization = await authorizer(
        call,
        signal,
        correlation,
        undefined,
        runContext,
      );
      if (!authorization.allowed) return authorization.receipt;
      const verified = authorization.verifyDispatch?.() ?? authorization;
      if (!verified.allowed) return verified.receipt;
      onDispatchStart?.();
      const receipt = await desktopDispatch(
        call,
        signal,
        undefined,
        { workspaceRoot: root, sessionId: context.sessionId },
      );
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
          ? {
              code: String(receipt.failure.code),
              message: String(receipt.failure.message),
            }
          : undefined,
        correlation,
        raw: receipt,
      };
    },
  });

  const runWorkflowTool = createWorkflowAgentToolHandler({
    executor,
    createJournal: () => createMemoryJournal().port,
    onRunStart: recordRegistration,
  });

  desktopDispatch = createDesktopToolDispatch({
    getWorkspaceRoot: () => root,
    getSessionId: () => context.sessionId,
    runWorkflowTool,
    ipcPorts: {
      files: createFilePort(),
      tasks: taskPort,
      ai: {
        webSearch: async () => {
          throw new Error("dual-entry fixture: unexpected web search");
        },
        webFetch: async () => {
          throw new Error("dual-entry fixture: unexpected web fetch");
        },
      },
      machine: {
        probeCommand: async () => {
          throw new Error("dual-entry fixture: unexpected machine probe");
        },
      },
    },
  });

  const panelRuntime = {
    ...runtimeWiring.panelRuntime,
    createJournal: () => createMemoryJournal().port,
    registerRun: (registration) => recordRegistration(registration),
  };
  const preparePanel = createWorkflowPanelRunPreparer({
    freezeRunContext: runtimeWiring.freezeRunContext,
    authorize: (call, signal, approvalContext, runContext) =>
      authorizer(
        call,
        signal,
        undefined,
        approvalContext,
        runContext,
      ),
    getExecutor: () => executor,
  });

  async function runPanel(runId = "wf_dual_panel") {
    const controller = new AbortController();
    const captured = panelRuntime.captureRunContext();
    panelContexts.push(captured.runContext);
    let unregister = () => undefined;
    let approvalBeforeRun = "missing";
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
          approvalBeforeRun: getWorkflowRunApproval(
            runId,
            captured.runContext,
          ).status,
        };
      }
      approvalBeforeRun = getWorkflowRunApproval(
        runId,
        captured.runContext,
      ).status;
      unregister = panelRuntime.registerRun({
        runId,
        contextKey: captured.contextKey,
        abort: (reason) => controller.abort(reason),
      });
      const journal = panelRuntime.createJournal(captured.runContext);
      const run = await runWorkflowDefinition(
        parseWorkflowDefinition(SCRIPT),
        {
          runId,
          signal: controller.signal,
          runContext: captured.runContext,
          journal,
          executeStep: executor,
        },
      );
      return { preparation, run, approvalBeforeRun };
    } finally {
      unregister();
      clearWorkflowRunApproval(runId);
    }
  }

  async function runAgent() {
    let round = 0;
    const loopApproval = createLoopApproval({
      mode: "default",
      readSecuritySettings: () => settings,
    });
    const result = await runToolLoop("dual-entry-agent", {
      root,
      workspaceRoots: [root],
      ledger: createEvidenceLedger(root),
      mode: "default",
      securityGate: (request) => loopApproval.securityGate(request),
      capabilityGate: (call) =>
        checkToolCapability(call, { gatewayMode: "agent" }),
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
        });
      },
      async requestApproval(
        _call,
        decision,
        _signal,
        _correlation,
        approvalContext,
      ) {
        prompts.push(promptPart(decision, approvalContext));
        return approve;
      },
      model: async ({ round: current }) => {
        round = Math.max(round, current + 1);
        return current === 0
          ? {
              text: "",
              calls: [
                {
                  id: "dual-workflow-call",
                  name: "workflow",
                  args: { script: SCRIPT, args: {} },
                },
              ],
            }
          : { text: "done", calls: [] };
      },
      async dispatch(call, signal) {
        if (call.type === "workflow") {
          const runId = String(readPreparedWorkflowMetadata(call)?.runId ?? "");
          approvalAtDispatch.push(
            runId
              ? getWorkflowRunApproval(runId, authorizer.captureRunContext()).status
              : "missing",
          );
        }
        return await desktopDispatch(call, signal, undefined, {
          workspaceRoot: root,
          sessionId: context.sessionId,
        });
      },
    });
    const workflowReceipt = result.receipts.find(
      (receipt) => receipt.toolName === "workflow",
    );
    return {
      loop: result,
      receipt: workflowReceipt,
      dispatchReceipt: workflowReceipt?.raw ?? null,
      run: workflowReceipt?.raw?.raw ?? null,
      approvalAtDispatch,
      rounds: round,
    };
  }

  return {
    root,
    prompts,
    commands,
    registrations,
    panelContexts,
    approvalAtDispatch,
    runPanel,
    runAgent,
  };
}

async function readState(root) {
  const sample = await readFile(join(root, "sample.txt"), "utf8");
  const payload = await readFile(join(root, "payload.txt"), "utf8");
  let count = null;
  try {
    count = await readFile(join(root, "count.txt"), "utf8");
  } catch (error) {
    assert.equal(error.code, "ENOENT");
  }
  return { sample, payload, count };
}

test("A1.1 同一写入工作流：面板与 Agent 人工审批语义、落盘与步骤证据一致", async (t) => {
  clearAllWorkflowRunApprovals();
  const panelRoot = await createWorkspace(t, "panel-approved");
  const agentRoot = await createWorkspace(t, "agent-approved");
  const panel = createScenario(panelRoot, "ask", true);
  const agent = createScenario(agentRoot, "ask", true);

  try {
    const panelEntry = await panel.runPanel("wf_dual_panel_ok");
    const agentEntry = await agent.runAgent();

    assert.equal(
      panelEntry.preparation.allowed,
      true,
      JSON.stringify(panelEntry.preparation),
    );
    assert.equal(
      panelEntry.run.ok,
      true,
      JSON.stringify(panelEntry.run, null, 2),
    );
    assert.equal(agentEntry.receipt?.status, "executed");
    assert.equal(agentEntry.receipt?.ok, true);
    assert.equal(agentEntry.run.ok, true);
    assert.deepEqual(
      receiptProjection(panelEntry.run),
      receiptProjection(agentEntry.run),
    );
    assert.deepEqual(
      panelEntry.run.receipts.map((receipt) => receipt.status),
      ["done", "done", "done", "done"],
    );
    assert.deepEqual(
      panelEntry.run.receipts.map((receipt) => receipt.id),
      ["read-seed", "write-count", "read-count", "report"],
    );
    assert.equal(panelEntry.run.receipts[1].attempted, true);
    assert.equal(panelEntry.run.receipts[1].exitCode, 0);

    assert.equal(
      panel.prompts.length,
      agent.prompts.length,
      `两入口审批次数必须一致：${JSON.stringify({ panel: panel.prompts, agent: agent.prompts })}`,
    );
    assert.ok(panel.prompts.length >= 1);
    assert.deepEqual(panel.prompts, agent.prompts);
    assert.deepEqual(
      panel.prompts.map((prompt) => [
        prompt.decision.gate,
        prompt.approvalContext.targets,
      ]),
      [
        ["command", ["."]],
        ["path", ["sample.txt"]],
        ["path", ["count.txt"]],
      ],
    );
    assert.deepEqual(panel.prompts[0].approvalContext.writeScope, [
      "count.txt",
    ]);
    assert.deepEqual(panel.prompts[0].approvalContext.targets, [
      ".",
    ]);
    assert.match(
      panel.prompts[0].approvalContext.displayCommand,
      /cp payload\.txt count\.txt/,
    );

    assert.equal(panelEntry.approvalBeforeRun, "valid");
    assert.deepEqual(agent.approvalAtDispatch, ["valid"]);
    assert.equal(panel.registrations.length, 1);
    assert.equal(agent.registrations.length, 1);
    assert.equal(panel.commands.length, 1);
    assert.equal(agent.commands.length, 1);
    assert.deepEqual(
      commandProjection(panel.commands, panelRoot),
      commandProjection(agent.commands, agentRoot),
    );
    assert.equal(panel.commands[0].cwd, panelRoot);
    assert.equal(agent.commands[0].cwd, agentRoot);
    assert.equal(panel.commands[0].sandbox, true);
    assert.equal(agent.commands[0].sandbox, true);
    assert.equal(panel.commands[0].noNetwork, true);
    assert.equal(agent.commands[0].noNetwork, true);
    assert.deepEqual(panel.commands[0].writeScope, ["count.txt"]);
    assert.deepEqual(agent.commands[0].writeScope, ["count.txt"]);

    const panelFiles = await readState(panelRoot);
    const agentFiles = await readState(agentRoot);
    assert.deepEqual(panelFiles, {
      sample: "sample-7\n",
      payload: "1\n",
      count: "1\n",
    });
    assert.deepEqual(agentFiles, panelFiles);
    assert.equal(
      getWorkflowRunApproval(
        "wf_dual_panel_ok",
        panel.panelContexts[0],
      ).status,
      "missing",
      "面板运行结束后必须清理运行级审批",
    );
  } finally {
    clearAllWorkflowRunApprovals();
  }
});

test("A1.2 同一工作流被人工拒绝时两条入口均零登记、零命令、零落盘", async (t) => {
  clearAllWorkflowRunApprovals();
  const panelRoot = await createWorkspace(t, "panel-denied");
  const agentRoot = await createWorkspace(t, "agent-denied");
  const panel = createScenario(panelRoot, "ask", false);
  const agent = createScenario(agentRoot, "ask", false);

  try {
    const panelEntry = await panel.runPanel("wf_dual_panel_denied");
    const agentEntry = await agent.runAgent();

    assert.equal(panelEntry.preparation.allowed, false);
    assert.equal(panelEntry.preparation.code, "USER_DENIED");
    assert.equal(panelEntry.run, null);
    assert.equal(agentEntry.receipt?.status, "denied");
    assert.equal(agentEntry.receipt?.failure?.code, "USER_DENIED");
    assert.equal(agentEntry.run, null);
    assert.equal(panel.prompts.length, 1);
    assert.equal(agent.prompts.length, 1);
    assert.deepEqual(panel.prompts, agent.prompts);
    assert.equal(panel.commands.length, 0);
    assert.equal(agent.commands.length, 0);
    assert.equal(panel.registrations.length, 0);
    assert.equal(agent.registrations.length, 0);
    assert.equal(panelEntry.approvalBeforeRun, "missing");
    assert.deepEqual(agent.approvalAtDispatch, []);
    assert.equal(agentEntry.receipt?.attempted, false);
    assert.deepEqual(await readState(panelRoot), {
      sample: "sample-7\n",
      payload: "1\n",
      count: null,
    });
    assert.deepEqual(await readState(agentRoot), {
      sample: "sample-7\n",
      payload: "1\n",
      count: null,
    });
  } finally {
    clearAllWorkflowRunApprovals();
  }
});

test("A1.3 自动模式安全步骤两条入口均不伪造人工运行级授权", async (t) => {
  clearAllWorkflowRunApprovals();
  const panelRoot = await createWorkspace(t, "panel-auto");
  const agentRoot = await createWorkspace(t, "agent-auto");
  const panel = createScenario(panelRoot, "auto", true);
  const agent = createScenario(agentRoot, "auto", true);

  try {
    const panelEntry = await panel.runPanel("wf_dual_panel_auto");
    const agentEntry = await agent.runAgent();

    assert.equal(
      panelEntry.preparation.allowed,
      true,
      JSON.stringify(panelEntry.preparation),
    );
    assert.equal(
      panelEntry.run.ok,
      true,
      JSON.stringify(panelEntry.run, null, 2),
    );
    assert.equal(agentEntry.run.ok, true);
    assert.equal(panel.prompts.length, 0);
    assert.equal(agent.prompts.length, 0);
    assert.equal(panelEntry.approvalBeforeRun, "missing");
    assert.deepEqual(agent.approvalAtDispatch, ["missing"]);
    assert.equal(panel.commands.length, 1);
    assert.equal(agent.commands.length, 1);
    assert.equal(panel.registrations.length, 1);
    assert.equal(agent.registrations.length, 1);
    assert.equal((await readState(panelRoot)).count, "1\n");
    assert.equal((await readState(agentRoot)).count, "1\n");
  } finally {
    clearAllWorkflowRunApprovals();
  }
});
