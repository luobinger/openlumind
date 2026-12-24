import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { access, mkdir, mkdtemp, readdir, readFile, realpath, rm, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import React, { createElement as h } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { parse } from "node-html-parser";
import { register } from "tsx/esm/api";

register({
  tsconfig: fileURLToPath(
    new URL("../tsconfig.next.json", import.meta.url),
  ),
});
globalThis.React = React;

const { createTestFlowService } = await import(
  "../src-next/features/workflow/testFlowService.ts"
);
const { runTestFlow } = await import(
  "../src-next/features/workflow/testFlowRunner.ts"
);
const { TestFlowPanelSection, TestFlowResultDetails } = await import(
  "../src-next/features/workflow/TestFlowPanelSection.tsx"
);
const { toTestFlowToolHandlerResult } = await import(
  "../src-next/app/testFlowResultAdapter.ts"
);
const { createAuthorizedTestFlowPanelExecutor } = await import(
  "../src-next/app/testFlowPanelRunner.ts"
);
const { createDesktopTestFlowHost } = await import(
  "../src-next/app/testFlowHost.ts"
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
const { createApprovalQueue } = await import(
  "../src-next/app/desktopAgent.ts"
);
const { createWorkflowToolAuthorizer } = await import(
  "../src-next/app/workflowToolGuard.ts"
);
const { createWorkflowRunContext } = await import(
  "../src-next/core/security/workflowRunContext.ts"
);
const { checkWorkflowWorkspacePending, createDurableWorkflowJournalPort } = await import(
  "../src-next/features/workflow/workflowJournal.ts"
);
const { parseWorkflowDefinition } = await import(
  "../src-next/features/workflow/workflowParser.ts"
);
const { runWorkflowDefinition } = await import(
  "../src-next/features/workflow/workflowRunner.ts"
);
const { buildRuntimeAlert } = await import(
  "../src-next/features/workflow/WorkflowPanel.tsx"
);

async function exists(path) {
  try {
    await access(path);
    return true;
  } catch {
    return false;
  }
}

async function createRealWorkspace(t, label) {
  const root = await mkdtemp(join(await realpath(tmpdir()), `openlumind-p0b2-${label}-`));
  t.after(async () => {
    await rm(root, { recursive: true, force: true });
  });
  return root;
}

function createDiskTestFlowStorage(trashRoot) {
  return {
    async inspect(path) {
      try {
        const info = await stat(path);
        return { exists: true, isDirectory: info.isDirectory() };
      } catch {
        return { exists: false };
      }
    },
    async listDir(path) {
      const entries = await readdir(path, { withFileTypes: true });
      return entries.map((entry) => ({
        name: entry.name,
        path: join(path, entry.name),
        isDirectory: entry.isDirectory(),
      }));
    },
    async readText(path) {
      return readFile(path, "utf8");
    },
    async writeText(path, content) {
      await mkdir(dirname(path), { recursive: true });
      await writeFile(path, content, "utf8");
    },
    async trash(path) {
      if (!(await exists(path))) return { gone: false };
      const dest = join(trashRoot, path.replace(/[^A-Za-z0-9_.-]/g, "_"));
      await mkdir(trashRoot, { recursive: true });
      const content = await readFile(path, "utf8");
      await writeFile(dest, content, "utf8");
      await rm(path);
      return { gone: true, restoreFrom: dest };
    },
  };
}

function createDiskRuntime(projectRoot, options = {}) {
  let seq = 0;
  return {
    async createTempDir(name) {
      seq += 1;
      const dir = join(projectRoot, ".openlumind", "flows", ".runs", `${name}-${seq}`);
      await mkdir(dir, { recursive: true });
      if (options.onTempDirCreated) await options.onTempDirCreated(dir, name);
      return dir;
    },
    async cleanupTempDir(dir) {
      if (options.shouldFailCleanup?.(dir)) {
        throw new Error(`busy-temp-dir:${dir}`);
      }
      await rm(dir, { recursive: true, force: true });
    },
    async executeStep(step, ctx) {
      if (options.executeStep) return options.executeStep(step, ctx);
      if (step.type === "wait") return "waited";
      if (step.command === "skip") return { status: "skipped", detail: "主动跳过" };
      if (step.command === "fail") throw new Error("step boom");
      return `${step.type}:ok`;
    },
    async captureBaseline() {
      return options.screenshot ?? "png-v1";
    },
    async compareBaseline(expected, actual) {
      return { equal: expected === actual, ...(expected === actual ? {} : { diff: "diff" }) };
    },
  };
}

function createMemoryJournal() {
  let state;
  return {
    port: createDurableWorkflowJournalPort({
      load: () => state,
      save: (next) => {
        state = structuredClone(next);
      },
    }),
    snapshot: () => (state ? structuredClone(state) : undefined),
    restore: (saved) => {
      state = saved ? structuredClone(saved) : undefined;
    },
  };
}

test("P0-4: 七动作真实磁盘矩阵（跨项目隔离、重名覆盖、空/全跳过/混合批次、清理失败与残留展示）", async (t) => {
  const rootA = await createRealWorkspace(t, "projA");
  const rootB = await createRealWorkspace(t, "projB");
  const trashRoot = await createRealWorkspace(t, "trash");
  const storage = createDiskTestFlowStorage(trashRoot);

  const serviceA = createTestFlowService({
    projectRoot: rootA,
    storePort: storage,
    runtime: createDiskRuntime(rootA, {
      shouldFailCleanup: (dir) => dir.includes("dirty-"),
    }),
  });
  const serviceB = createTestFlowService({
    projectRoot: rootB,
    storePort: storage,
    runtime: createDiskRuntime(rootB),
  });

  // 空批次不能报通过
  const emptySuite = await serviceA.execute({ action: "run_all" });
  assert.equal(emptySuite.ok, false);
  assert.equal(emptySuite.code, "TEST_FLOW_NO_FLOWS");

  // 全跳过批次不能报通过
  await serviceA.execute({
    action: "save",
    name: "only-skip",
    steps: [{ type: "shell", command: "skip" }],
  });
  const allSkipSuite = await serviceA.execute({ action: "run_all" });
  assert.equal(allSkipSuite.ok, false);
  assert.equal(allSkipSuite.code, "TEST_FLOW_ALL_SKIPPED");
  assert.equal(allSkipSuite.suite.skipped, 1);

  // save 重名拒绝与显式 overwrite 覆盖
  const dup = await serviceA.execute({
    action: "save",
    name: "only-skip",
    steps: [{ type: "wait", ms: 5 }],
  });
  assert.equal(dup.ok, false);
  assert.equal(dup.code, "TEST_FLOW_ALREADY_EXISTS");

  const overwritten = await serviceA.execute({
    action: "save",
    name: "only-skip",
    steps: [{ type: "wait", ms: 5 }],
    overwrite: true,
  });
  assert.equal(overwritten.ok, true);

  // 跨项目隔离：B 看不到 A 的流程
  const listB = await serviceB.execute({ action: "list" });
  assert.equal(listB.ok, true);
  assert.equal(listB.flows.length, 0);

  // show 回读
  const shown = await serviceA.execute({ action: "show", name: "only-skip" });
  assert.equal(shown.ok, true);
  assert.equal(shown.flow.steps[0].type, "wait");

  // baseline 新建、重名拒绝与 overwrite 替换
  await serviceA.execute({
    action: "save",
    name: "visual",
    steps: [{ type: "assert_screenshot", threshold: 0.99 }],
  });
  const base1 = await serviceA.execute({ action: "baseline", name: "visual", step: 1 });
  assert.equal(base1.ok, true);
  assert.equal(await exists(base1.baseline.path), true);
  const baseDup = await serviceA.execute({ action: "baseline", name: "visual", step: 1 });
  assert.equal(baseDup.ok, false);
  assert.equal(baseDup.code, "TEST_FLOW_ALREADY_EXISTS");
  const base2 = await serviceA.execute({
    action: "baseline",
    name: "visual",
    step: 1,
    overwrite: true,
  });
  assert.equal(base2.ok, true);
  assert.equal(base2.baseline.overwritten, true);

  // 混合批次：pass + dirty(清理失败但步骤通过) + fail + corrupt
  await serviceA.execute({
    action: "save",
    name: "dirty",
    steps: [{ type: "wait", ms: 1 }],
  });
  await serviceA.execute({
    action: "save",
    name: "boom",
    steps: [{ type: "shell", command: "fail" }, { type: "wait", ms: 1 }],
  });
  await writeFile(join(rootA, ".openlumind", "flows", "corrupt.json"), "{broken", "utf8");

  const mixed = await serviceA.execute({ action: "run_all" });
  assert.equal(mixed.ok, false);
  assert.equal(mixed.code, "TEST_FLOW_RUN_FAILED");
  assert.equal(mixed.suite.total, 5);
  assert.equal(mixed.suite.passed, 2); // only-skip + visual
  assert.equal(mixed.suite.failed, 3); // dirty(cleanupError) + boom + corrupt

  const dirtyFlow = mixed.suite.flows.find((f) => f.name === "dirty");
  assert.ok(dirtyFlow.run.cleanupError);
  assert.ok(dirtyFlow.run.cleanupResidualPath);
  assert.equal(await exists(dirtyFlow.run.cleanupResidualPath), true);

  const boomFlow = mixed.suite.flows.find((f) => f.name === "boom");
  assert.equal(boomFlow.run.firstFailure.phase, "run");
  assert.equal(boomFlow.run.firstFailure.stepIndex, 1);

  // Agent 文本摘要与 reportComplete 均必须体现清理失败与首个失败
  assert.match(mixed.content, /清理失败（未清理）：.*dirty/);
  assert.ok(mixed.content.includes(dirtyFlow.run.cleanupResidualPath));
  assert.match(mixed.content, /首个失败：.*boom/);
  const adapted = toTestFlowToolHandlerResult(mixed);
  assert.equal(adapted.testReport.reportComplete, false);

  // 面板 run_all 子流程渲染必须显示清理失败、残留路径与首个失败，不能报已清理
  const html = renderToStaticMarkup(h(TestFlowResultDetails, { result: mixed }));
  const doc = parse(html);
  assert.match(doc.text, /临时目录清理失败/);
  assert.ok(doc.text.includes(dirtyFlow.run.cleanupResidualPath));
  assert.match(doc.text, /首个失败：run 第 1 步 \(shell\)/);
  assert.match(doc.text, /step boom/);

  // remove 移入回收站并保留恢复路径
  const removed = await serviceA.execute({ action: "remove", name: "only-skip" });
  assert.equal(removed.ok, true);
  assert.equal(await exists(join(rootA, ".openlumind", "flows", "only-skip.json")), false);
  assert.equal(await exists(removed.removed.restoreFrom), true);
});

test("P0-5 时机 1：Workflow 与 test_flow 面板等待审批时切会话取消，队列清零且零执行", async (t) => {
  const root = await createRealWorkspace(t, "cancel-approval");
  const trashRoot = await createRealWorkspace(t, "cancel-trash");
  const storage = createDiskTestFlowStorage(trashRoot);
  const service = createTestFlowService({
    projectRoot: root,
    storePort: storage,
    runtime: createDiskRuntime(root),
  });
  await service.execute({
    action: "save",
    name: "pending-run",
    steps: [{ type: "shell", command: "echo should-not-run" }],
  });

  const registry = createWorkflowRunRegistry();
  const queue = createApprovalQueue();
  let executeCalls = 0;
  let journalIntents = 0;
  let policy = '["ask",true]';
  const makeContext = () =>
    createWorkflowRunContext({
      mode: "agent",
      sessionId: "sess-1",
      workspaceRoot: root,
      agentTeamEnabled: true,
      securityPolicyFingerprint: policy,
    });
  const runtimeWiring = createWorkflowRuntimeWiring({
    captureRunContext: makeContext,
    registry,
    invokeJournal: async () => {
      journalIntents += 1;
      return { pending: false, state: "idle" };
    },
  });
  const authorizer = createWorkflowToolAuthorizer({
    getContext: () => ({ mode: "agent", sessionId: "sess-1", workspaceRoot: root, agentTeamEnabled: true }),
    readSecuritySettings: () => ({ defaultApprovalMode: "ask", blockDangerousCommands: true }),
    requestApproval: (call, decision, signal, correlation, approvalContext) =>
      queue.requestApproval(call, decision, signal, correlation, approvalContext),
  });

  const panelExec = createAuthorizedTestFlowPanelExecutor({
    getContext: () => ({ mode: "agent", sessionId: "sess-1", workspaceRoot: root }),
    getRunContext: runtimeWiring.captureRunContext,
    trackPendingAbort: runtimeWiring.trackPendingAbort,
    resolveService: () => ({
      store: service.store,
      execute: async (...args) => {
        executeCalls += 1;
        return service.execute(...args);
      },
    }),
    authorize: (call, signal, approvalContext, frozen) =>
      authorizer(call, signal, undefined, approvalContext, frozen),
  });

  const tfPromise = panelExec.execute({ action: "run", name: "pending-run" });
  await new Promise((r) => setTimeout(r, 20));
  assert.equal(queue.getQueue().length, 1);
  registry.cancelAll("session_changed");
  const tfRes = await tfPromise;
  assert.equal(tfRes.ok, false);
  assert.equal(tfRes.code, "TEST_FLOW_CANCELLED");
  assert.equal(queue.getQueue().length, 0);
  assert.equal(executeCalls, 0);
  assert.equal(journalIntents, 0);

  // Workflow 面板等待审批时取消
  const wfPreparer = createWorkflowPanelRunPreparer({
    freezeRunContext: runtimeWiring.freezeRunContext,
    getRunContext: runtimeWiring.captureRunContext,
    trackPendingAbort: runtimeWiring.trackPendingAbort,
    authorize: (call, signal, approvalContext, frozen) =>
      authorizer(call, signal, undefined, approvalContext, frozen),
    getExecutor: () => async () => {
      executeCalls += 1;
      return undefined;
    },
  });
  const wfPromise = wfPreparer({
    runId: "wf_cancel_wait",
    script: JSON.stringify({
      name: "cancel-wait",
      steps: [{ id: "s1", kind: "run", command: "echo never" }],
    }),
    args: {},
    runContext: makeContext(),
    signal: new AbortController().signal,
  });
  await new Promise((r) => setTimeout(r, 20));
  assert.equal(queue.getQueue().length, 1);
  registry.cancelAll("session_changed");
  const wfRes = await wfPromise;
  assert.equal(wfRes.allowed, false);
  assert.equal(wfRes.code, "CANCELLED");
  assert.equal(queue.getQueue().length, 0);
  assert.equal(executeCalls, 0);
  queue.dispose();
});

test("P0-5 时机 2：test_flow 创建临时目录后立即取消，自动清理真实目录", async (t) => {
  const root = await createRealWorkspace(t, "cancel-tempdir");
  const controller = new AbortController();
  let createdDir = "";
  const result = await runTestFlow(
    { name: "cancel-after-tempdir", steps: [{ type: "shell", command: "echo never" }] },
    {
      ...createDiskRuntime(root, {
        onTempDirCreated: async (dir) => {
          createdDir = dir;
          controller.abort("user-cancelled");
        },
      }),
      signal: controller.signal,
    },
  );
  assert.equal(result.ok, false);
  assert.equal(result.cancelled, true);
  assert.equal(result.cleanupExecuted, true);
  assert.equal(createdDir.length > 0, true);
  assert.equal(await exists(createdDir), false);
});

test("P0-5 时机 3：命令运行中取消（含 testFlowHost.abortAll），无迟写且后续步骤未运行", async (t) => {
  const root = await createRealWorkspace(t, "cancel-mid-cmd");
  const lateFile = join(root, "late-write.txt");
  const controller = new AbortController();
  let started = false;
  let step2Ran = false;

  const runPromise = runTestFlow(
    {
      name: "cancel-mid-cmd",
      steps: [
        { type: "shell", command: "sleep-and-late-write" },
        { type: "wait", ms: 5 },
      ],
    },
    {
      signal: controller.signal,
      createTempDir: async () => {
        const dir = join(root, "tmp-mid");
        await mkdir(dir, { recursive: true });
        return dir;
      },
      cleanupTempDir: async (dir) => {
        await rm(dir, { recursive: true, force: true });
      },
      executeStep: async (step, { signal }) => {
        if (step.type === "wait") {
          step2Ran = true;
          return "ok";
        }
        return new Promise((resolve, reject) => {
          const child = spawn(
            process.execPath,
            ["-e", `setTimeout(() => require("node:fs").writeFileSync(${JSON.stringify(lateFile)}, "late"), 200)`],
            { detached: true, stdio: "ignore" },
          );
          started = true;
          const killGroup = () => {
            try {
              process.kill(-child.pid, "SIGKILL");
            } catch {
              try {
                child.kill("SIGKILL");
              } catch {}
            }
          };
          const onAbort = () => {
            killGroup();
            reject(new Error("killed-by-cancel"));
          };
          signal?.addEventListener("abort", onAbort, { once: true });
          child.once("exit", () => {
            signal?.removeEventListener("abort", onAbort);
            resolve("done");
          });
        });
      },
    },
  );

  for (let i = 0; i < 40 && !started; i += 1) {
    await new Promise((r) => setTimeout(r, 10));
  }
  assert.equal(started, true);
  controller.abort("user-cancelled");
  const result = await runPromise;
  await new Promise((r) => setTimeout(r, 300));

  assert.equal(result.cancelled, true);
  assert.equal(result.cleanupExecuted, true);
  assert.equal(step2Ran, false);
  assert.equal(result.notRun, 1);
  assert.equal(await exists(lateFile), false);

  // 验证 testFlowHost.abortAll 会真正中止活跃项目运行（切会话/销毁场景）
  let hostCancelSeen = false;
  let hostRunStarted;
  let finishCapture;
  const hostReady = new Promise((resolve) => {
    hostRunStarted = resolve;
  });
  const hostTrashRoot = await createRealWorkspace(t, "host-trash");
  const hostStorage = createDiskTestFlowStorage(hostTrashRoot);
  const host = createDesktopTestFlowHost({
    ipcPort: {
      pathKinds: async (paths) =>
        Promise.all(
          paths.map(async (p) => {
            try {
              const info = await stat(p);
              return info.isDirectory() ? 2 : 1;
            } catch {
              return 0;
            }
          }),
        ),
      createDir: async (path) => {
        await mkdir(path, { recursive: true });
      },
      readDir: async (path) => {
        const entries = await readdir(path, { withFileTypes: true });
        return entries.map((entry) => ({
          name: entry.name,
          path: join(path, entry.name),
          is_dir: entry.isDirectory(),
        }));
      },
      readTextFile: (path) => hostStorage.readText(path),
      writeTextFile: (path, content) => hostStorage.writeText(path, content),
      trashPath: (path) => hostStorage.trash(path),
      readFileBytes: async (path) => (await readFile(path)).toString("base64"),
      deletePath: async (path) => {
        await rm(path, { recursive: true, force: true });
      },
      automationCall: async () => ({ ok: true }),
      captureScreen: async () => ({ ok: true }),
      taskRunCapture: async () => {
        hostRunStarted();
        await new Promise((resolve) => {
          finishCapture = resolve;
          setTimeout(resolve, 1000);
        });
        return {
          code: -1,
          cancelled: hostCancelSeen,
          stdout: "",
          stderr: "",
          combined: "",
          sandbox: "seatbelt",
          sandboxDenied: false,
          sandboxBroken: false,
        };
      },
      taskCancelCapture: async () => {
        hostCancelSeen = true;
        finishCapture?.();
        return true;
      },
      uiDiff: async () => ({ equal: true, diffPixels: 0, totalPixels: 1, diffRatio: 0 }),
    },
  });
  const hostService = host.resolveService(root);
  assert.ok(hostService);
  await hostService.execute({
    action: "save",
    name: "host-abort-flow",
    steps: [{ type: "shell", command: "sleep 10" }],
  });
  const hostExecPromise = hostService.execute({
    action: "run",
    name: "host-abort-flow",
  });
  await Promise.race([hostReady, new Promise((r) => setTimeout(r, 300))]);
  host.abortAll();
  const hostExecResult = await hostExecPromise;
  assert.equal(hostExecResult.ok, false);
  assert.equal(hostExecResult.code, "TEST_FLOW_CANCELLED");
  assert.equal(hostCancelSeen, true);
  host.dispose();
});

test("P0-5 时机 4：已写入未收到回执时取消 -> RESULT_UNKNOWN -> 模拟重启核查前阻断且迟到 promise 不抛错", async (t) => {
  const root = await createRealWorkspace(t, "cancel-noreceipt");
  const targetFile = join(root, "written.txt");
  const journal = createMemoryJournal();
  const definition = parseWorkflowDefinition(
    JSON.stringify({
      name: "cancel-after-write-no-receipt",
      writeScope: ["written.txt"],
      steps: [
        {
          id: "write",
          kind: "run",
          command: "printf applied > written.txt",
          writeTargets: ["written.txt"],
        },
        {
          id: "after",
          kind: "run",
          needs: ["write"],
          command: "echo should-never-run",
        },
      ],
    }),
  );

  const controller = new AbortController();
  let resolveLateStep;
  let step2Count = 0;
  let unhandled = null;
  const onUnhandled = (err) => {
    unhandled = err;
  };
  process.on("unhandledRejection", onUnhandled);
  t.after(() => {
    process.off("unhandledRejection", onUnhandled);
  });

  const runPromise = runWorkflowDefinition(definition, {
    runId: "wf_cancel_unknown",
    signal: controller.signal,
    cancellationGraceMs: 25,
    journal: journal.port,
    executeStep: async ({ step, markAttempted }) => {
      if (step.id === "after") {
        step2Count += 1;
        return "after";
      }
      markAttempted();
      await writeFile(targetFile, "applied", "utf8");
      // 模拟已写入磁盘但取消回执未在等待上限内返回
      return new Promise((resolve) => {
        resolveLateStep = resolve;
        controller.abort("user-cancelled");
      });
    },
  });

  const result = await runPromise;
  assert.equal(result.ok, false);
  assert.equal(result.code, "RESULT_UNKNOWN");
  assert.equal(result.resultUnknown, true);
  assert.equal(result.recheckRequired, true);
  assert.equal(step2Count, 0);
  assert.equal(await exists(targetFile), true);

  // WorkflowPanel 核查提醒构建必须含 RESULT_UNKNOWN、runId 与 review 类别
  const alert = buildRuntimeAlert(
    result.code,
    `运行 ${result.runId} 结果未知`,
    [result.runId],
  );
  assert.equal(alert.kind, "review");
  assert.equal(alert.code, "RESULT_UNKNOWN");
  assert.deepEqual(alert.runIds, ["wf_cancel_unknown"]);

  // 模拟迟到 promise 之后才完成，不能产生未捕获异常或覆盖 journal 未决态
  resolveLateStep({ ok: true, mutated: true, changedFiles: 1, mutatedPaths: ["written.txt"] });
  await new Promise((r) => setTimeout(r, 30));
  assert.equal(unhandled, null);

  // 模拟冷启动重启：从持久化快照恢复 journal，同 runId 重启必被 RESULT_UNKNOWN 阻断且零自动重放
  const persisted = journal.snapshot();
  assert.ok(persisted);
  const coldJournal = createMemoryJournal();
  coldJournal.restore(persisted);
  let replayCount = 0;
  const blockedRun = await runWorkflowDefinition(definition, {
    runId: "wf_cancel_unknown",
    journal: coldJournal.port,
    executeStep: async () => {
      replayCount += 1;
      return "should-not-replay";
    },
  });
  assert.equal(blockedRun.ok, false);
  assert.equal(blockedRun.code, "RESULT_UNKNOWN");
  assert.equal(replayCount, 0);
  assert.ok(
    blockedRun.pendingJournalActions?.some((item) => item.journalRunId === "wf_cancel_unknown"),
  );

  // 同时验证跨会话冷启动预检通过 recover_workspace 返回 WORKFLOW_JOURNAL_PENDING_CONFLICT
  const pendingPrecheck = await checkWorkflowWorkspacePending({
    workspaceRoot: root,
    sessionId: "sess-other",
    invoke: async () => ({
      runs: [
        {
          runId: "wf_cancel_unknown",
          sessionId: "sess-orig",
          generation: 1,
          seq: 2,
          sameWindow: true,
          steps: [
            {
              stepId: "write-hash",
              stepNumber: 1,
              attempt: 1,
              effect: "command",
              state: "unknown",
            },
          ],
        },
      ],
    }),
  });
  assert.equal(pendingPrecheck.blocked, true);
  assert.equal(pendingPrecheck.code, "WORKFLOW_JOURNAL_PENDING_CONFLICT");
  assert.equal(pendingPrecheck.runs?.[0]?.runId, "wf_cancel_unknown");
});

test("P0-5: TestFlowPanelSection 切项目/上下文变化后旧轮晚返回不覆盖新上下文状态", async () => {
  const states = [];
  const refs = [];
  const effects = [];
  let sIdx = 0;
  let rIdx = 0;
  let eIdx = 0;
  const internals = React.__CLIENT_INTERNALS_DO_NOT_USE_OR_WARN_USERS_THEY_CANNOT_UPGRADE;

  function render(fn) {
    sIdx = 0;
    rIdx = 0;
    eIdx = 0;
    const prev = internals.H;
    internals.H = {
      useState(init) {
        const idx = sIdx++;
        if (!(idx in states)) states[idx] = typeof init === "function" ? init() : init;
        return [
          states[idx],
          (next) => {
            states[idx] = typeof next === "function" ? next(states[idx]) : next;
          },
        ];
      },
      useRef(init) {
        const idx = rIdx++;
        if (!(idx in refs)) refs[idx] = { current: init };
        return refs[idx];
      },
      useEffect(fnEffect, deps) {
        const idx = eIdx++;
        const prior = effects[idx];
        const changed =
          !prior ||
          !deps ||
          !prior.deps ||
          deps.length !== prior.deps.length ||
          deps.some((v, i) => !Object.is(v, prior.deps[i]));
        if (changed) effects[idx] = { fn: fnEffect, deps, pending: true, cleanup: prior?.cleanup };
      },
      useCallback(cb) {
        return cb;
      },
      useMemo(factory) {
        return factory();
      },
    };
    try {
      return fn();
    } finally {
      internals.H = prev;
    }
  }
  function flushEffects() {
    for (const entry of effects) {
      if (entry?.pending) {
        entry.pending = false;
        entry.cleanup?.();
        entry.cleanup = entry.fn();
      }
    }
  }
  function findButtonByText(node, text) {
    if (!node || typeof node !== "object") return null;
    if (Array.isArray(node)) {
      for (const child of node) {
        const hit = findButtonByText(child, text);
        if (hit) return hit;
      }
      return null;
    }
    if (typeof node.props?.onClick === "function" && String(node.props?.children ?? "").trim() === text) {
      return node;
    }
    return findButtonByText(node.props?.children, text);
  }

  let resolveOldRun;
  let capturedSignal;
  const port = {
    execute(_req, opts) {
      capturedSignal = opts?.signal;
      return new Promise((resolve) => {
        resolveOldRun = resolve;
      });
    },
  };

  let tree = render(() =>
    TestFlowPanelSection({
      workspaceRoot: "/fixture/proj-old",
      sessionId: "sess-old",
      port,
    }),
  );
  flushEffects();
  const refreshBtn = findButtonByText(tree, "刷新列表");
  assert.ok(refreshBtn);
  refreshBtn.props.onClick();
  assert.equal(capturedSignal.aborted, false);

  // 切换到新项目上下文
  render(() =>
    TestFlowPanelSection({
      workspaceRoot: "/fixture/proj-new",
      sessionId: "sess-new",
      port,
    }),
  );
  flushEffects();
  assert.equal(capturedSignal.aborted, true);

  // 旧轮 promise 晚返回后不能把旧结果写入新上下文
  resolveOldRun({
    ok: true,
    action: "list",
    content: "stale-old-project-data",
    attempted: false,
    mutated: false,
    flows: [],
  });
  await new Promise((r) => setTimeout(r, 10));
  tree = render(() =>
    TestFlowPanelSection({
      workspaceRoot: "/fixture/proj-new",
      sessionId: "sess-new",
      port,
    }),
  );
  const serialized = JSON.stringify(tree);
  assert.doesNotMatch(serialized, /stale-old-project-data/);
});
