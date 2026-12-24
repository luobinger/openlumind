import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { mkdtemp, readFile, realpath, rm, unlink, writeFile } from "node:fs/promises";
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

const { ChatOrchestrator } = await import(
  "../src-next/app/chatOrchestrator.ts"
);
const { createApprovalQueue } = await import(
  "../src-next/app/desktopAgent.ts"
);
const { createWorkflowRunRegistry } = await import(
  "../src-next/app/workflowRunRegistry.ts"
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
  registerWorkflowRunApproval,
} = await import("../src-next/app/workflowApprovalRegistry.ts");
const { createWorkflowAgentToolHandler } = await import(
  "../src-next/app/workflowAgentTool.ts"
);
const { createDesktopWorkflowExecutor } = await import(
  "../src-next/features/workflow/workflowExecutor.ts"
);
const { createDurableWorkflowJournalPort } = await import(
  "../src-next/features/workflow/workflowJournal.ts"
);
const { parseWorkflowDefinition } = await import(
  "../src-next/features/workflow/workflowParser.ts"
);
const { runWorkflowDefinition } = await import(
  "../src-next/features/workflow/workflowRunner.ts"
);
const { createDesktopToolDispatch } = await import(
  "../src-next/features/agent/desktopToolDispatch.ts"
);
const { checkToolCapability } = await import(
  "../src-next/features/agent/toolContract.ts"
);

function stripComments(source) {
  return source
    .replace(/\/\*[\s\S]*?\*\//g, "")
    .replace(/^\s*\/\/.*$/gm, "")
    .replace(/([^:])\/\/.*$/gm, "$1");
}

function makeScript(marker) {
  return [
    `name: expired-approval-${marker}`,
    "writeScope:",
    "  - out.txt",
    "steps:",
    "  - id: write",
    "    name: write",
    "    kind: run",
    `    command: "printf ${marker} > out.txt"`,
    "    writeTargets:",
    "      - out.txt",
  ].join("\n");
}

const DELEGATE_SCRIPT = JSON.stringify({
  name: "delegate-check",
  steps: [
    {
      id: "review",
      name: "review",
      kind: "delegate",
      role: "research",
      prompt: "检查状态",
      scope: ["src"],
      writable: false,
    },
  ],
});

async function createWorkspace(t, label) {
  const root = await mkdtemp(join(await realpath(tmpdir()), `openlumind-p03-${label}-`));
  t.after(async () => {
    await rm(root, { recursive: true, force: true });
  });
  return root;
}

function createMemoryJournal() {
  let state;
  return createDurableWorkflowJournalPort({
    load: () => state,
    save: (next) => {
      state = structuredClone(next);
    },
  });
}

function createTaskPort(commands) {
  return {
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
  };
}

function createFixture({ root, sessionId = "sess-a" }) {
  const live = {
    mode: "agent",
    sessionId,
    workspaceRoot: root,
  };
  let security = {
    defaultApprovalMode: "ask",
    blockDangerousCommands: true,
  };
  let agentTeamEnabled = true;
  const commands = [];
  const registrations = [];
  const approvalQueue = createApprovalQueue();
  const registry = createWorkflowRunRegistry();

  const authorizer = createWorkflowToolAuthorizer({
    getContext: () => live,
    getAgentTeamEnabled: () => agentTeamEnabled,
    readSecuritySettings: () => security,
    requestApproval: approvalQueue.requestApproval,
  });

  const runtimeWiring = createWorkflowRuntimeWiring({
    captureRunContext: () => authorizer.captureRunContext(),
    registry,
    invokeJournal: async () => ({ runs: [] }),
  });

  let desktopDispatch;
  const executor = createDesktopWorkflowExecutor({
    validateRun: () => ({ allowed: true }),
    validateToolCall: (call) => checkToolCapability(call, { gatewayMode: "agent", agentTeamEnabled }),
    async dispatchTool(call, signal, correlation, onDispatchStart, runContext) {
      const authorization = await authorizer(call, signal, correlation, undefined, runContext);
      if (!authorization.allowed) return authorization.receipt;
      const verified = authorization.verifyDispatch?.() ?? authorization;
      if (!verified.allowed) return verified.receipt;
      onDispatchStart?.();
      const receipt = await desktopDispatch(call, signal, undefined, {
        workspaceRoot: live.workspaceRoot,
        sessionId: live.sessionId,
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
    createJournal: () => createMemoryJournal(),
    onRunStart: (reg) => {
      registrations.push(reg.runId);
      return registry.register(reg);
    },
  });

  desktopDispatch = createDesktopToolDispatch({
    getWorkspaceRoot: () => live.workspaceRoot,
    getSessionId: () => live.sessionId,
    runWorkflowTool,
    onSpawnSubagent: async () => ({
      ok: true,
      content: "delegated",
      attempted: true,
    }),
    ipcPorts: {
      files: {},
      tasks: createTaskPort(commands),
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
    getRunContext: runtimeWiring.captureRunContext,
    trackPendingAbort: runtimeWiring.trackPendingAbort,
    checkPendingConflict: runtimeWiring.checkPendingConflict,
    authorize: (call, signal, approvalContext, runContext) =>
      authorizer(call, signal, undefined, approvalContext, runContext),
    getExecutor: () => executor,
  });

  async function startPanelRun({ runId, script, sourceFile, getCurrentScript, controller = new AbortController() }) {
    const captured = runtimeWiring.panelRuntime.captureRunContext();
    let unregister = () => undefined;
    try {
      const preparation = await preparePanel({
        runId,
        script,
        args: {},
        runContext: captured.runContext,
        signal: controller.signal,
        sourceFile,
        getCurrentScript,
      });
      if (!preparation.allowed) {
        return {
          preparation,
          run: null,
          approvalStatus: getWorkflowRunApproval(runId, captured.runContext).status,
        };
      }
      unregister = registry.register({
        runId,
        contextKey: captured.contextKey,
        abort: (reason) => controller.abort(reason),
      });
      registrations.push(runId);
      const run = await runWorkflowDefinition(parseWorkflowDefinition(script), {
        runId,
        signal: controller.signal,
        runContext: captured.runContext,
        journal: createMemoryJournal(),
        executeStep: executor,
      });
      return {
        preparation,
        run,
        approvalStatus: getWorkflowRunApproval(runId, captured.runContext).status,
      };
    } finally {
      unregister();
      clearWorkflowRunApproval(runId);
    }
  }

  return {
    live,
    commands,
    registrations,
    approvalQueue,
    registry,
    authorizer,
    executor,
    desktopDispatch,
    startPanelRun,
    setSecurity(next) {
      security = next;
    },
    setAgentTeam(next) {
      agentTeamEnabled = next;
    },
    waitForApproval() {
      const existing = approvalQueue.getQueue()[0];
      if (existing) return Promise.resolve(existing);
      return new Promise((resolve) => {
        const unsub = approvalQueue.subscribe(() => {
          const item = approvalQueue.getQueue()[0];
          if (item) {
            unsub();
            resolve(item);
          }
        });
      });
    },
  };
}

test("P0-3 磁盘 YAML 修改或删除即作废旧确认与内存快照，重新加载且重新批准后才按新内容执行", async (t) => {
  clearAllWorkflowRunApprovals();
  t.after(() => clearAllWorkflowRunApprovals());
  const root = await createWorkspace(t, "yaml-stale");
  const yamlPath = join(root, "workflow.yaml");
  const v1 = makeScript("v1");
  const v2 = makeScript("v2");
  await writeFile(yamlPath, v1, "utf8");
  const sourceFile = {
    path: yamlPath,
    rel: "workflow.yaml",
    expectedContent: v1,
    readCurrentContent: () => readFile(yamlPath, "utf8"),
  };
  const fixture = createFixture({ root });

  // 1) 加载后、点击运行前磁盘 YAML 已修改：零弹窗、零登记、零执行
  await writeFile(yamlPath, v2, "utf8");
  const preBlocked = await fixture.startPanelRun({
    runId: "wf_pre_stale",
    script: v1,
    sourceFile,
  });
  assert.equal(preBlocked.preparation.allowed, false);
  assert.equal(preBlocked.preparation.code, "WORKFLOW_SOURCE_CHANGED");
  assert.match(preBlocked.preparation.message, /重新加载/);
  assert.equal(fixture.approvalQueue.getQueue().length, 0);
  assert.equal(fixture.registrations.length, 0);
  assert.equal(fixture.commands.length, 0);

  // 2) 等待审批期间修改磁盘 YAML：用户点旧「批准」，旧确认作废、零令牌、零执行
  await writeFile(yamlPath, v1, "utf8");
  const modifiedRunPromise = fixture.startPanelRun({
    runId: "wf_wait_modified",
    script: v1,
    sourceFile,
  });
  const pendingModified = await fixture.waitForApproval();
  await writeFile(yamlPath, v2, "utf8");
  fixture.approvalQueue.resolveApproval(pendingModified.id, true);
  const modifiedRes = await modifiedRunPromise;
  assert.equal(modifiedRes.preparation.allowed, false);
  assert.equal(modifiedRes.preparation.code, "WORKFLOW_SOURCE_CHANGED");
  assert.equal(modifiedRes.approvalStatus, "missing");
  assert.equal(fixture.registrations.length, 0);
  assert.equal(fixture.commands.length, 0);
  await assert.rejects(() => readFile(join(root, "out.txt"), "utf8"), { code: "ENOENT" });

  // 3) 等待审批期间删除磁盘 YAML：旧确认作废、零写入
  await writeFile(yamlPath, v1, "utf8");
  const deletedRunPromise = fixture.startPanelRun({
    runId: "wf_wait_deleted",
    script: v1,
    sourceFile,
  });
  const pendingDeleted = await fixture.waitForApproval();
  await unlink(yamlPath);
  fixture.approvalQueue.resolveApproval(pendingDeleted.id, true);
  const deletedRes = await deletedRunPromise;
  assert.equal(deletedRes.preparation.allowed, false);
  assert.equal(deletedRes.preparation.code, "WORKFLOW_SOURCE_CHANGED");
  assert.equal(fixture.commands.length, 0);

  // 4) 重新加载新磁盘 YAML 并重新批准后才按新内容 v2 执行
  await writeFile(yamlPath, v2, "utf8");
  const reloadedSource = {
    path: yamlPath,
    rel: "workflow.yaml",
    expectedContent: v2,
    readCurrentContent: () => readFile(yamlPath, "utf8"),
  };
  const v2Promise = fixture.startPanelRun({
    runId: "wf_reloaded_v2",
    script: v2,
    sourceFile: reloadedSource,
  });
  const pendingV2 = await fixture.waitForApproval();
  assert.equal(fixture.commands.length, 0, "重新加载后未重新批准前不得执行");
  fixture.approvalQueue.resolveApproval(pendingV2.id, true);
  const v2Res = await v2Promise;
  assert.equal(v2Res.preparation.allowed, true);
  assert.equal(v2Res.run.ok, true);
  assert.equal(await readFile(join(root, "out.txt"), "utf8"), "v2");

  // 5) 等待审批期间内存草稿变更或 Agent call.script 变更均拦截
  let draft = v1;
  const draftPromise = fixture.startPanelRun({
    runId: "wf_draft_changed",
    script: v1,
    getCurrentScript: () => draft,
  });
  const pendingDraft = await fixture.waitForApproval();
  draft = v2;
  fixture.approvalQueue.resolveApproval(pendingDraft.id, true);
  const draftRes = await draftPromise;
  assert.equal(draftRes.preparation.allowed, false);
  assert.equal(draftRes.preparation.code, "APPROVAL_CONTEXT_CHANGED");

  const agentCall = { type: "workflow", script: v1, args: {} };
  const agentPrep = await prepareWorkflowApproval({
    call: agentCall,
    script: v1,
    args: {},
    workspaceRoot: root,
    executor: fixture.executor,
    runContext: fixture.authorizer.captureRunContext(),
    getRunContext: () => fixture.authorizer.captureRunContext(),
  });
  assert.equal(agentPrep.allowed, true);
  agentCall.script = v2;
  const agentRecheck = await agentPrep.beforeDispatch(new AbortController().signal, true);
  assert.equal(agentRecheck.allowed, false);
  assert.equal(agentRecheck.code, "APPROVAL_CONTEXT_CHANGED");
});

test("P0-3 等待审批时切换项目/会话会自动中止弹窗，Agent 同步取消且不污染新上下文", async (t) => {
  clearAllWorkflowRunApprovals();
  t.after(() => clearAllWorkflowRunApprovals());
  const rootA = await createWorkspace(t, "proj-a");
  const rootB = await createWorkspace(t, "proj-b");
  const script = makeScript("switch");

  // 面板：切项目自动中止等待审批，且竞态批准不登记运行级授权
  const panelFixture = createFixture({ root: rootA, sessionId: "sess-a" });
  const wsPromise = panelFixture.startPanelRun({ runId: "wf_ws_switch", script });
  const pendingWs = await panelFixture.waitForApproval();
  panelFixture.live.workspaceRoot = rootB;
  panelFixture.registry.cancelAll("workspace_changed");
  assert.equal(panelFixture.approvalQueue.getQueue().length, 0, "切项目后必须立即自动关闭等待中的审批弹窗");
  panelFixture.approvalQueue.resolveApproval(pendingWs.id, true);
  const wsRes = await wsPromise;
  assert.equal(wsRes.preparation.allowed, false);
  assert.ok(["CANCELLED", "APPROVAL_CONTEXT_CHANGED"].includes(wsRes.preparation.code));
  assert.equal(wsRes.approvalStatus, "missing");
  assert.equal(panelFixture.commands.length, 0);

  // 面板：切会话自动中止等待审批
  panelFixture.live.workspaceRoot = rootA;
  const sessPromise = panelFixture.startPanelRun({ runId: "wf_sess_switch", script });
  const pendingSess = await panelFixture.waitForApproval();
  panelFixture.live.sessionId = "sess-b";
  panelFixture.registry.cancelAll("session_changed");
  assert.equal(panelFixture.approvalQueue.getQueue().length, 0, "切会话后必须立即自动关闭等待中的审批弹窗");
  panelFixture.approvalQueue.resolveApproval(pendingSess.id, true);
  const sessRes = await sessPromise;
  assert.equal(sessRes.preparation.allowed, false);
  assert.ok(["CANCELLED", "APPROVAL_CONTEXT_CHANGED"].includes(sessRes.preparation.code));
  assert.equal(panelFixture.commands.length, 0);

  // Agent：通过真实 ChatOrchestrator.setWorkspaceRoot 与 switchSession 中止等待审批弹窗
  const makeOrchestrator = (root) => {
    const queue = createApprovalQueue();
    const callsMade = [];
    const gatewayClient = {
      baseUrl: "http://127.0.0.1:18787",
      async *streamChatCompletions() {
        callsMade.push("turn");
        if (callsMade.length === 1) {
          yield {
            event: "message",
            data: JSON.stringify({
              choices: [
                {
                  index: 0,
                  delta: {
                    tool_calls: [
                      {
                        index: 0,
                        id: "call-wf-1",
                        type: "function",
                        function: {
                          name: "workflow",
                          arguments: JSON.stringify({ script, args: {} }),
                        },
                      },
                    ],
                  },
                },
              ],
            }),
            isDone: false,
          };
          yield {
            event: "message",
            data: JSON.stringify({
              choices: [{ index: 0, delta: {}, finish_reason: "tool_calls" }],
            }),
            isDone: false,
          };
          yield { event: "message", data: "[DONE]", isDone: true };
        }
      },
    };
    const orch = new ChatOrchestrator({
      sessionId: "sess-a",
      workspaceRoot: root,
      gatewayClient,
      model: "fixture-model",
      readSecuritySettings: () => ({
        defaultApprovalMode: "ask",
        blockDangerousCommands: true,
      }),
      prepareApproval: async (call) => {
        if (call.type !== "workflow") return null;
        const liveRoot = orch.getWorkspaceRoot();
        return prepareWorkflowApproval({
          call,
          script: typeof call.script === "string" ? call.script : "",
          args: {},
          workspaceRoot: liveRoot,
          getRunContext: () => ({
            mode: orch.getExecutionMode(),
            sessionId: orch.getState().sessionId,
            workspaceRoot: orch.getWorkspaceRoot(),
            agentTeamEnabled: true,
            agentTeamUnavailable: false,
            securityPolicyFingerprint: JSON.stringify(["ask", true]),
          }),
        });
      },
      requestApproval: queue.requestApproval,
      toolDispatch: async () => {
        throw new Error("审批被中止后不得分发工具");
      },
    });
    const waitApproval = (turnPromise) => {
      if (queue.getQueue()[0]) return Promise.resolve(queue.getQueue()[0]);
      return Promise.race([
        new Promise((resolve) => {
          const unsub = queue.subscribe(() => {
            if (queue.getQueue()[0]) {
              unsub();
              resolve(queue.getQueue()[0]);
            }
          });
        }),
        turnPromise.then((res) => {
          throw new Error(`turn settled before approval prompt: ${JSON.stringify(res)}`);
        }),
      ]);
    };
    return { orch, queue, waitApproval };
  };

  const agentWs = makeOrchestrator(rootA);
  t.after(() => agentWs.orch.dispose());
  const turnWs = agentWs.orch.sendMessage("运行 workflow");
  const pendingAgentWs = await agentWs.waitApproval(turnWs);
  agentWs.orch.setWorkspaceRoot(rootB);
  agentWs.queue.resolveApproval(pendingAgentWs.id, true);
  const wsTurnRes = await turnWs;
  assert.equal(wsTurnRes.outcome, "cancelled");
  assert.equal(agentWs.queue.getQueue().length, 0);
  await assert.rejects(() => readFile(join(rootA, "out.txt"), "utf8"), { code: "ENOENT" });
  await assert.rejects(() => readFile(join(rootB, "out.txt"), "utf8"), { code: "ENOENT" });

  const agentSess = makeOrchestrator(rootA);
  t.after(() => agentSess.orch.dispose());
  const turnSess = agentSess.orch.sendMessage("运行 workflow");
  const pendingAgentSess = await agentSess.waitApproval(turnSess);
  await agentSess.orch.switchSession("sess-b");
  agentSess.queue.resolveApproval(pendingAgentSess.id, true);
  const sessTurnRes = await turnSess;
  assert.equal(sessTurnRes.outcome, "cancelled");
  assert.equal(agentSess.orch.getState().sessionId, "sess-b");
  assert.equal(agentSess.orch.store.getSnapshot().messages.length, 0, "旧轮不得污染新会话");
});

test("P0-3 等待审批时收紧模式、策略或关闭 agentTeam 及 TTL 过期均使旧确认失效", async (t) => {
  clearAllWorkflowRunApprovals();
  t.after(() => clearAllWorkflowRunApprovals());
  const root = await createWorkspace(t, "tighten");
  const script = makeScript("tighten");

  // 1) agent -> plan / ask
  for (const mode of ["plan", "ask"]) {
    const fixture = createFixture({ root });
    const runPromise = fixture.startPanelRun({ runId: `wf_mode_${mode}`, script });
    const pending = await fixture.waitForApproval();
    fixture.live.mode = mode;
    fixture.approvalQueue.resolveApproval(pending.id, true);
    const res = await runPromise;
    assert.equal(res.preparation.allowed, false);
    assert.equal(res.preparation.code, "APPROVAL_CONTEXT_CHANGED");
    assert.equal(res.approvalStatus, "missing");
    assert.equal(fixture.commands.length, 0);
  }

  // 2) ask -> strict
  const strictFixture = createFixture({ root });
  const strictPromise = strictFixture.startPanelRun({ runId: "wf_strict", script });
  const pendingStrict = await strictFixture.waitForApproval();
  strictFixture.setSecurity({ defaultApprovalMode: "strict", blockDangerousCommands: true });
  strictFixture.approvalQueue.resolveApproval(pendingStrict.id, true);
  const strictRes = await strictPromise;
  assert.equal(strictRes.preparation.allowed, false);
  assert.equal(strictRes.preparation.code, "APPROVAL_POLICY_CHANGED");
  assert.equal(strictFixture.commands.length, 0);

  // 3) blockDangerousCommands: false -> true
  const blockFixture = createFixture({ root });
  blockFixture.setSecurity({ defaultApprovalMode: "ask", blockDangerousCommands: false });
  const blockPromise = blockFixture.startPanelRun({ runId: "wf_block", script });
  const pendingBlock = await blockFixture.waitForApproval();
  blockFixture.setSecurity({ defaultApprovalMode: "ask", blockDangerousCommands: true });
  blockFixture.approvalQueue.resolveApproval(pendingBlock.id, true);
  const blockRes = await blockPromise;
  assert.equal(blockRes.preparation.allowed, false);
  assert.equal(blockRes.preparation.code, "APPROVAL_POLICY_CHANGED");
  assert.equal(blockFixture.commands.length, 0);

  // 4) 关闭 agentTeam（委派步骤）
  const teamFixture = createFixture({ root });
  teamFixture.setSecurity({ defaultApprovalMode: "strict", blockDangerousCommands: true });
  const teamPromise = teamFixture.startPanelRun({
    runId: "wf_team_off",
    script: DELEGATE_SCRIPT,
  });
  const pendingTeam = await teamFixture.waitForApproval();
  teamFixture.setAgentTeam(false);
  teamFixture.approvalQueue.resolveApproval(pendingTeam.id, true);
  const teamRes = await teamPromise;
  assert.equal(teamRes.preparation.allowed, false);
  assert.ok(["AGENT_TEAM_DISABLED", "APPROVAL_CONTEXT_CHANGED"].includes(teamRes.preparation.code));

  // 5) TTL 过期与跨运行不可复用
  const ttlFixture = createFixture({ root });
  const ctx = ttlFixture.authorizer.captureRunContext();
  registerWorkflowRunApproval({
    runId: "wf_ttl",
    approvalContext: {
      workspaceRoot: root,
      writeScope: ["out.txt"],
      writeScopeExplicit: true,
      targets: ["out.txt"],
      urls: [],
      command: "echo ttl",
      commands: ["echo ttl"],
    },
    runContext: ctx,
    now: 1000,
    ttlMs: 500,
  });
  assert.equal(getWorkflowRunApproval("wf_ttl", ctx, 1600).status, "expired");
  assert.equal(getWorkflowRunApproval("wf_other_run", ctx, 1100).status, "missing");

  // 6) authorize 返回后、beforeDispatch 之前发生策略漂移仍必须由 getRunContext 拦截
  const gapLive = { mode: "agent", sessionId: "sess-a", workspaceRoot: root };
  let gapPolicy = { defaultApprovalMode: "ask", blockDangerousCommands: true };
  const gapAuthorizer = createWorkflowToolAuthorizer({
    getContext: () => gapLive,
    getAgentTeamEnabled: () => true,
    readSecuritySettings: () => gapPolicy,
    requestApproval: async () => true,
  });
  const gapRuntime = createWorkflowRuntimeWiring({
    captureRunContext: () => gapAuthorizer.captureRunContext(),
    registry: createWorkflowRunRegistry(),
    invokeJournal: async () => ({ runs: [] }),
  });
  const gapSnapshot = gapAuthorizer.captureRunContext();
  const gapPreparer = createWorkflowPanelRunPreparer({
    freezeRunContext: gapRuntime.freezeRunContext,
    getRunContext: gapRuntime.captureRunContext,
    trackPendingAbort: gapRuntime.trackPendingAbort,
    authorize: async () => {
      gapPolicy = { defaultApprovalMode: "strict", blockDangerousCommands: true };
      return { allowed: true, approvedByHuman: true };
    },
    getExecutor: () => async () => undefined,
  });
  const gapRes = await gapPreparer({
    runId: "wf_gap_policy",
    script,
    args: {},
    runContext: gapSnapshot,
    signal: new AbortController().signal,
  });
  assert.equal(gapRes.allowed, false);
  assert.equal(gapRes.code, "APPROVAL_POLICY_CHANGED");
  assert.equal(getWorkflowRunApproval("wf_gap_policy", gapSnapshot).status, "missing");
});

test("P0-3 等待审批时取消、重复点击批准仅执行一次且无重复写入", async (t) => {
  clearAllWorkflowRunApprovals();
  t.after(() => clearAllWorkflowRunApprovals());
  const root = await createWorkspace(t, "cancel-dedupe");
  const script = makeScript("once");
  const fixture = createFixture({ root });

  // 1) 取消后迟到批准无效
  const controller = new AbortController();
  const cancelledPromise = fixture.startPanelRun({
    runId: "wf_cancelled_late",
    script,
    controller,
  });
  const pendingCancel = await fixture.waitForApproval();
  controller.abort("user-cancelled");
  fixture.approvalQueue.resolveApproval(pendingCancel.id, true);
  const cancelledRes = await cancelledPromise;
  assert.equal(cancelledRes.preparation.allowed, false);
  assert.equal(cancelledRes.preparation.code, "CANCELLED");
  assert.equal(fixture.commands.length, 0);

  // 2) 同一审批 ID 连续两次批准仅执行一次
  const okPromise = fixture.startPanelRun({ runId: "wf_double_approve", script });
  const pendingOk = await fixture.waitForApproval();
  fixture.approvalQueue.resolveApproval(pendingOk.id, true);
  fixture.approvalQueue.resolveApproval(pendingOk.id, true);
  const okRes = await okPromise;
  assert.equal(okRes.preparation.allowed, true);
  assert.equal(okRes.run.ok, true);
  assert.equal(fixture.commands.length, 1);
  assert.equal(await readFile(join(root, "out.txt"), "utf8"), "once");
});

test("P0-3 生产接线连接守卫：bootstrap、WorkflowPanel 与 workflowApproval 全部接通", async () => {
  const bootstrap = stripComments(
    await readFile(new URL("../src-next/app/bootstrap.ts", import.meta.url), "utf8"),
  );
  assert.match(bootstrap, /getRunContext:\s*workflowRuntime\.captureRunContext/);
  assert.match(bootstrap, /trackPendingAbort:\s*workflowRuntime\.trackPendingAbort/);

  const panel = stripComments(
    await readFile(new URL("../src-next/features/workflow/WorkflowPanel.tsx", import.meta.url), "utf8"),
  );
  assert.match(panel, /WORKFLOW_SOURCE_CHANGED/);
  assert.match(panel, /重新加载/);
  assert.match(panel, /sourceFile/);
  assert.match(panel, /getCurrentScript:\s*\(\)\s*=>\s*latestSourceRef\.current/);
  assert.match(panel, /runGenerationRef/);
  assert.match(panel, /abortRef\.current\)/);

  const approval = stripComments(
    await readFile(new URL("../src-next/app/workflowApproval.ts", import.meta.url), "utf8"),
  );
  const calls = approval.match(/verifySourceUnchanged\(/g) ?? [];
  assert.ok(calls.length >= 2, "审批前和 beforeDispatch 必须均调用 verifySourceUnchanged");
  assert.match(approval, /verifyWorkflowSourceFile/);
});
