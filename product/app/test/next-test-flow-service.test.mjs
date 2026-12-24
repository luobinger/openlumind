import assert from "node:assert/strict";
import { test } from "node:test";
import { register } from "tsx/esm/api";

register();

const {
  createTestFlowService,
} = await import("../src-next/features/workflow/testFlowService.ts");
const {
  runTestFlow,
} = await import("../src-next/features/workflow/testFlowRunner.ts");

function createMemoryStorage() {
  const files = new Map();
  const dirs = new Set(["/"]);
  const trash = new Map();
  const parents = (path) => {
    const parts = path.split("/").filter(Boolean);
    for (let index = 1; index < parts.length; index += 1) {
      dirs.add(`/${parts.slice(0, index).join("/")}`);
    }
  };
  return {
    files,
    trash,
    port: {
      async inspect(path) {
        if (files.has(path)) return { exists: true, isDirectory: false };
        if (dirs.has(path)) return { exists: true, isDirectory: true };
        return { exists: false };
      },
      async listDir(path) {
        const prefix = path.endsWith("/") ? path : `${path}/`;
        const out = [];
        for (const file of files.keys()) {
          if (!file.startsWith(prefix)) continue;
          const rest = file.slice(prefix.length);
          if (!rest.includes("/")) out.push({ name: rest, path: file, isDirectory: false });
        }
        for (const dir of dirs) {
          if (!dir.startsWith(prefix)) continue;
          const rest = dir.slice(prefix.length);
          if (rest && !rest.includes("/")) out.push({ name: rest, path: dir, isDirectory: true });
        }
        return out;
      },
      async readText(path) {
        if (!files.has(path)) throw new Error(`ENOENT: ${path}`);
        return files.get(path);
      },
      async writeText(path, content) {
        const parent = path.slice(0, path.lastIndexOf("/"));
        parents(parent);
        dirs.add(parent);
        files.set(path, content);
      },
      async trash(path) {
        if (!files.has(path)) return { gone: false };
        trash.set(path, files.get(path));
        files.delete(path);
        return { gone: true, restoreFrom: `trash://${path}` };
      },
    },
  };
}

function createRuntime(options = {}) {
  let sequence = 0;
  let currentSnapshot = options.snapshot ?? "screen-v1";
  const cleaned = [];
  const executed = [];
  const captured = [];
  const compared = [];
  const runtime = {
    async createTempDir(name) {
      if (options.createTempDir) return options.createTempDir(name);
      sequence += 1;
      return `/tmp/testflow/${name}-${sequence}`;
    },
    async cleanupTempDir(path) {
      cleaned.push(path);
      if (options.cleanupError) throw new Error(options.cleanupError);
    },
    async executeStep(step, ctx) {
      executed.push({ step, ctx });
      if (options.onExecute) await options.onExecute(step, ctx);
      if (step.id === "skip") return { status: "skipped", detail: "显式跳过" };
      if (step.command === "fail") throw new Error("fixture step failed");
      return `${step.type} ok`;
    },
    async captureBaseline(step, ctx) {
      captured.push({ step, ctx, snapshot: currentSnapshot });
      return currentSnapshot;
    },
    async compareBaseline(expected, actual, ctx) {
      compared.push({ expected, actual, ctx });
      return expected === actual
        ? { equal: true, diff: "差异 0%" }
        : { equal: false, diff: `expected=${expected}, actual=${actual}` };
    },
    ...(options.setupHook ? { setupHook: options.setupHook } : {}),
    ...(options.assertHook ? { assertHook: options.assertHook } : {}),
  };
  return {
    runtime,
    cleaned,
    executed,
    captured,
    compared,
    setSnapshot(next) {
      currentSnapshot = next;
    },
  };
}

function serviceFixture(options = {}) {
  const storage = createMemoryStorage();
  const runtime = createRuntime(options.runtime);
  const root = options.root ?? "/projects/a";
  const service = createTestFlowService({
    projectRoot: root,
    storePort: storage.port,
    runtime: runtime.runtime,
    now: options.now,
  });
  return { storage, runtime, root, service };
}

test("save/list/show 按项目隔离，覆盖显式且保留 createdAt", async () => {
  const a = serviceFixture({ now: () => "2026-12-24T01:00:00.000Z" });
  const b = serviceFixture({ root: "/projects/b" });

  const saved = await a.service.execute({
    action: "save",
    type: "test_flow",
    name: "login-smoke",
    description: "登录冒烟",
    steps: [{ type: "wait", ms: 10 }, { type: "shell", command: "echo ok" }],
  });
  assert.equal(saved.ok, true);
  assert.equal(saved.flow.createdAt, "2026-12-24T01:00:00.000Z");
  assert.equal(saved.mutated, true);

  const conflict = await a.service.execute({
    action: "save",
    name: "login-smoke",
    steps: [{ type: "wait", ms: 1 }],
  });
  assert.equal(conflict.ok, false);
  assert.equal(conflict.code, "TEST_FLOW_ALREADY_EXISTS");

  const replacement = createTestFlowService({
    projectRoot: "/projects/a",
    storePort: a.storage.port,
    runtime: a.runtime.runtime,
    now: () => "2026-12-24T02:00:00.000Z",
  });
  const overwritten = await replacement.execute({
    action: "save",
    name: "login-smoke",
    overwrite: true,
    steps: [{ type: "wait", ms: 20 }],
  });
  assert.equal(overwritten.ok, true);
  assert.equal(overwritten.flow.createdAt, "2026-12-24T01:00:00.000Z");
  assert.equal(overwritten.flow.updatedAt, "2026-12-24T02:00:00.000Z");

  const shownStep = await replacement.execute({ action: "show", name: "login-smoke", step: 1 });
  assert.equal(shownStep.ok, true);
  assert.equal(shownStep.step.index, 1);
  assert.equal(shownStep.step.step.type, "wait");

  const listedA = await replacement.execute({ action: "list" });
  const listedB = await b.service.execute({ action: "list" });
  assert.equal(listedA.flows.length, 1);
  assert.equal(listedB.flows.length, 0, "另一项目不能看到 A 项目的流程");
});

test("名称、步骤边界、损坏记录和未支持参数均 fail-closed", async () => {
  const f = serviceFixture();
  for (const request of [
    { action: "save", name: "../evil", steps: [{ type: "wait", ms: 1 }] },
    { action: "save", name: "empty", steps: [] },
    { action: "save", name: "too-many", steps: Array.from({ length: 201 }, () => ({ type: "wait", ms: 1 })) },
    { action: "save", name: "unknown", steps: [{ type: "eval_js", code: "1" }] },
    { action: "save", name: "extra-field", steps: [{ type: "wait", ms: 1, code: "ignored?" }] },
  ]) {
    const result = await f.service.execute(request);
    assert.equal(result.ok, false);
    assert.equal(result.attempted, false);
  }

  for (const request of [
    { action: "run_all", app: "OpenLumind" },
    { action: "run_all", app: null },
    { action: "run_all", device: "remote" },
    { action: "run_all", dir: "/outside/project" },
    { action: "run_all", dir: "" },
    { action: "run_all", gif: true },
  ]) {
    const result = await f.service.execute(request);
    assert.equal(result.ok, false);
    assert.equal(result.code, "TEST_FLOW_UNSUPPORTED_ARGUMENT");
  }

  const invalidRequest = await f.service.execute(null);
  assert.equal(invalidRequest.ok, false);
  assert.equal(invalidRequest.code, "TEST_FLOW_INVALID_REQUEST");

  const whitespace = await f.service.execute({
    action: "save",
    name: "typing",
    steps: [{ type: "type", text: "  padded  " }],
  });
  assert.equal(whitespace.ok, true);
  assert.equal(whitespace.flow.steps[0].text, "  padded  ");

  const maxSteps = await f.service.execute({
    action: "save",
    name: "max-steps",
    steps: Array.from({ length: 200 }, () => ({ type: "wait", ms: 1 })),
  });
  assert.equal(maxSteps.ok, true);
  assert.equal(maxSteps.flow.steps.length, 200);

  const corruptPath = "/projects/a/.openlumind/flows/broken.json";
  await f.storage.port.writeText(corruptPath, "{broken");
  const listed = await f.service.execute({ action: "list" });
  const brokenEntry = listed.flows.find((entry) => entry.name === "broken");
  assert.equal(brokenEntry.valid, false);
  assert.equal(listed.flows.filter((entry) => !entry.valid).length, 1);
  assert.match(listed.content, /1 条损坏/);

  const overwriteCorrupt = await f.service.execute({
    action: "save",
    name: "broken",
    overwrite: true,
    steps: [{ type: "wait", ms: 1 }],
  });
  assert.equal(overwriteCorrupt.ok, false);
  assert.equal(overwriteCorrupt.code, "TEST_FLOW_CORRUPT");
  assert.equal(f.storage.files.get(corruptPath), "{broken", "损坏原件不得被 overwrite 静默替换");

  const removed = await f.service.execute({ action: "remove", name: "broken" });
  assert.equal(removed.ok, true);
  assert.match(removed.removed.restoreFrom, /^trash:\/\//);
  assert.equal(f.storage.files.has(corruptPath), false);

  const directoryPath = "/projects/a/.openlumind/flows/dir-target.json";
  await f.storage.port.writeText(`${directoryPath}/nested`, "do not trash directory");
  const directoryRemove = await f.service.execute({ action: "remove", name: "dir-target" });
  assert.equal(directoryRemove.ok, false);
  assert.equal(directoryRemove.code, "TEST_FLOW_CORRUPT");
  assert.equal(await f.storage.port.inspect(directoryPath).then((info) => info.isDirectory), true);
});

test("runner 区分失败、主动跳过、未运行、取消与清理失败", async () => {
  const spec = {
    name: "counts",
    steps: [
      { type: "wait", ms: 1 },
      { type: "shell", command: "fail" },
      { type: "wait", ms: 1 },
    ],
  };
  const failed = await runTestFlow(spec, {
    async createTempDir() { return "/tmp/counts"; },
    async cleanupTempDir() {},
    async executeStep(step) {
      if (step.command === "fail") throw new Error("boom");
      return "ok";
    },
  });
  assert.equal(failed.ok, false);
  assert.deepEqual(
    failed.stepResults.map((item) => item.status),
    ["passed", "failed", "not-run"],
  );
  assert.equal(failed.passed + failed.failed + failed.skipped + failed.notRun + failed.cancelledSteps, failed.total);
  assert.equal(failed.cleanupExecuted, true);
  assert.deepEqual(failed.firstFailure, {
    phase: "run",
    stepIndex: 2,
    type: "shell",
    error: "第 2 步失败：boom",
  });

  const skipped = await runTestFlow(
    { name: "skipped", steps: [{ type: "wait", ms: 1 }] },
    {
      async createTempDir() { return "/tmp/skipped"; },
      async cleanupTempDir() {},
      async executeStep() { return { status: "skipped", detail: "not applicable" }; },
    },
  );
  assert.equal(skipped.ok, false);
  assert.equal(skipped.skipped, 1);
  assert.match(skipped.error, /未形成验证证据/);

  for (const invalidValue of [{}, { status: "passed", detail: 7 }, 42, null]) {
    const invalid = await runTestFlow(
      { name: "invalid-result", steps: [{ type: "wait", ms: 1 }] },
      {
        async createTempDir() { return "/tmp/invalid-result"; },
        async cleanupTempDir() {},
        async executeStep() { return invalidValue; },
      },
    );
    assert.equal(invalid.ok, false);
    assert.equal(invalid.failed, 1);
    assert.equal(invalid.passed, 0);
    assert.equal(invalid.cleanupExecuted, true);
  }

  const controller = new AbortController();
  const cancelled = await runTestFlow(
    { name: "cancelled", steps: [{ type: "wait", ms: 1 }, { type: "wait", ms: 1 }] },
    {
      signal: controller.signal,
      async createTempDir() { return "/tmp/cancelled"; },
      async cleanupTempDir() {},
      async executeStep() {
        controller.abort("fixture");
        throw new Error("aborted");
      },
    },
  );
  assert.equal(cancelled.ok, false);
  assert.equal(cancelled.cancelled, true);
  assert.equal(cancelled.cancelledSteps, 1);
  assert.equal(cancelled.notRun, 1);
  assert.equal(cancelled.cleanupExecuted, true);

  const cleanupFailed = await runTestFlow(
    { name: "cleanup-fail", steps: [{ type: "wait", ms: 1 }] },
    {
      async createTempDir() { return "/tmp/residual"; },
      async cleanupTempDir() { throw new Error("permission denied"); },
      async executeStep() { return "ok"; },
    },
  );
  assert.equal(cleanupFailed.ok, false);
  assert.equal(cleanupFailed.cleanupExecuted, false);
  assert.equal(cleanupFailed.cleanupResidualPath, "/tmp/residual");
  assert.match(cleanupFailed.cleanupGuidance, /核对残留目录/);
  assert.equal(cleanupFailed.firstFailure.phase, "cleanup");

  const cleanupController = new AbortController();
  const cancelledDuringCleanup = await runTestFlow(
    { name: "cleanup-cancel", steps: [{ type: "wait", ms: 1 }] },
    {
      signal: cleanupController.signal,
      async createTempDir() { return "/tmp/cleanup-cancel"; },
      async cleanupTempDir() { cleanupController.abort("fixture-cleanup"); },
      async executeStep() { return "ok"; },
    },
  );
  assert.equal(cancelledDuringCleanup.ok, false);
  assert.equal(cancelledDuringCleanup.cancelled, true);
  assert.equal(cancelledDuringCleanup.cleanupExecuted, true);
  assert.equal(cancelledDuringCleanup.firstFailure.phase, "cleanup");

  let observerStillCleaned = false;
  const observerFailure = await runTestFlow(
    { name: "observer-failure", steps: [{ type: "wait", ms: 1 }] },
    {
      async createTempDir() { return "/tmp/observer-failure"; },
      async cleanupTempDir() { observerStillCleaned = true; },
      async executeStep() { return "ok"; },
      onPhaseChange(phase) {
        if (phase === "cleanup") throw new Error("observer failed");
      },
    },
  );
  assert.equal(observerFailure.ok, true);
  assert.equal(observerStillCleaned, true);
});

test("baseline 按 name+step 定位，缺基准拒绝，替换需 overwrite", async () => {
  const f = serviceFixture({ runtime: { snapshot: "screen-v1" } });
  const saved = await f.service.execute({
    action: "save",
    name: "visual",
    steps: [
      { type: "wait", ms: 1 },
      { type: "assert_screenshot", threshold: 0.01 },
    ],
  });
  assert.equal(saved.ok, true);

  const missingBaseline = await f.service.execute({ action: "run", name: "visual" });
  assert.equal(missingBaseline.ok, false);
  assert.match(missingBaseline.run.stepResults[1].error, /缺少基准/);

  const beforeInvalidBaseline = f.runtime.executed.length;
  const missingStep = await f.service.execute({ action: "baseline", name: "visual" });
  assert.equal(missingStep.ok, false);
  assert.equal(f.runtime.executed.length, beforeInvalidBaseline, "参数错误不得先跑流程");

  const wrongStep = await f.service.execute({ action: "baseline", name: "visual", step: 1 });
  assert.equal(wrongStep.ok, false);
  assert.match(wrongStep.content, /只有 assert_screenshot/);

  const cleanupBeforeBaseline = f.runtime.cleaned.length;
  const created = await f.service.execute({ action: "baseline", name: "visual", step: 2 });
  assert.equal(created.ok, true);
  assert.equal(created.baseline.record.step, 2);
  assert.equal(created.attempted, true);
  assert.equal(created.mutated, true);
  assert.equal(f.runtime.cleaned.length, cleanupBeforeBaseline + 1);

  const before = f.runtime.executed.length;
  const conflict = await f.service.execute({ action: "baseline", name: "visual", step: 2 });
  assert.equal(conflict.ok, false);
  assert.equal(conflict.code, "TEST_FLOW_ALREADY_EXISTS");
  assert.equal(f.runtime.executed.length, before, "已有基准且未 overwrite 时不得先执行流程");

  f.runtime.setSnapshot("screen-v2");
  const replaced = await f.service.execute({
    action: "baseline",
    name: "visual",
    step: 2,
    overwrite: true,
  });
  assert.equal(replaced.ok, true);
  assert.equal(replaced.baseline.overwritten, true);

  f.runtime.setSnapshot("screen-v3");
  const mismatch = await f.service.execute({ action: "run", name: "visual" });
  assert.equal(mismatch.ok, false);
  assert.match(mismatch.run.stepResults[1].error, /基准不一致/);

  f.runtime.setSnapshot("screen-v2");
  const pass = await f.service.execute({ action: "run", name: "visual" });
  assert.equal(pass.ok, true);
  assert.equal(f.runtime.compared.at(-1).ctx.step.threshold, 0.01);

  const baselinePath = "/projects/a/.openlumind/flows/.baselines/visual/step-2.json";
  const persistedBeforeCancel = f.storage.files.get(baselinePath);
  const originalCapture = f.runtime.runtime.captureBaseline;
  const controller = new AbortController();
  f.runtime.runtime.captureBaseline = async (...args) => {
    const snapshot = await originalCapture(...args);
    controller.abort("fixture-cancel-baseline");
    return snapshot;
  };
  f.runtime.setSnapshot("screen-v4");
  const cancelled = await f.service.execute(
    { action: "baseline", name: "visual", step: 2, overwrite: true },
    { signal: controller.signal },
  );
  assert.equal(cancelled.ok, false);
  assert.equal(cancelled.code, "TEST_FLOW_CANCELLED");
  assert.equal(cancelled.attempted, true);
  assert.equal(cancelled.mutated, false);
  assert.equal(f.storage.files.get(baselinePath), persistedBeforeCancel);

  const createFailure = serviceFixture({
    runtime: {
      async createTempDir() {
        throw new Error("mkdir denied");
      },
    },
  });
  await createFailure.service.execute({
    action: "save",
    name: "baseline-mkdir-fails",
    steps: [{ type: "assert_screenshot" }],
  });
  const failedBaseline = await createFailure.service.execute({
    action: "baseline",
    name: "baseline-mkdir-fails",
    step: 1,
  });
  assert.equal(failedBaseline.ok, false);
  assert.equal(failedBaseline.code, "TEST_FLOW_RUN_FAILED");
  assert.equal(failedBaseline.attempted, false);
  assert.equal(failedBaseline.mutated, false);
  assert.equal(failedBaseline.run.tempDir, null);
  assert.equal(createFailure.runtime.cleaned.length, 0);
});

test("run_all 汇总成功、失败、跳过、未运行和取消且可加总", async () => {
  const f = serviceFixture();
  for (const [name, steps] of [
    ["pass", [{ type: "wait", ms: 1 }]],
    ["fail", [{ type: "shell", command: "fail" }, { type: "wait", ms: 1 }]],
    ["skip", [{ type: "wait", id: "skip", ms: 1 }]],
  ]) {
    const saved = await f.service.execute({ action: "save", name, steps });
    assert.equal(saved.ok, true);
  }

  const suite = await f.service.execute({ action: "run_all" });
  assert.equal(suite.ok, false);
  assert.equal(suite.suite.total, 3);
  assert.equal(suite.suite.passed, 1);
  assert.equal(suite.suite.failed, 1);
  assert.equal(suite.suite.skipped, 1);
  assert.equal(suite.suite.notRun, 0);
  assert.equal(suite.suite.cancelled, 0);
  assert.equal(
    suite.suite.passed +
      suite.suite.failed +
      suite.suite.skipped +
      suite.suite.notRun +
      suite.suite.cancelled,
    suite.suite.total,
  );
  assert.equal(suite.suite.stepTotals.notRun, 1, "失败后的剩余步骤计入未运行");

  for (const name of ["fail", "skip"]) {
    assert.equal((await f.service.execute({ action: "remove", name })).ok, true);
  }
  const allPass = await f.service.execute({ action: "run_all" });
  assert.equal(allPass.ok, true);
  assert.equal(allPass.suite.passed, 1);

  await f.service.execute({ action: "remove", name: "pass" });
  const empty = await f.service.execute({ action: "run_all" });
  assert.equal(empty.ok, false);
  assert.equal(empty.code, "TEST_FLOW_NO_FLOWS");
  assert.equal(empty.suite.total, 0);

  await f.service.execute({
    action: "save",
    name: "skip-only",
    steps: [{ type: "wait", id: "skip", ms: 1 }],
  });
  const allSkipped = await f.service.execute({ action: "run_all" });
  assert.equal(allSkipped.ok, false);
  assert.equal(allSkipped.code, "TEST_FLOW_ALL_SKIPPED");
  assert.equal(allSkipped.suite.skipped, 1);
  assert.equal(allSkipped.attempted, true);
  assert.equal(allSkipped.mutated, true);

  await f.service.execute({
    action: "save",
    name: "second",
    steps: [{ type: "wait", ms: 1 }],
  });
  const controller = new AbortController();
  controller.abort("before-suite");
  const cancelled = await f.service.execute(
    { action: "run_all" },
    { signal: controller.signal },
  );
  assert.equal(cancelled.ok, false);
  assert.equal(cancelled.code, "TEST_FLOW_CANCELLED");
  assert.equal(cancelled.suite.notRun, 2);
  assert.equal(cancelled.suite.total, 2);
  assert.equal(cancelled.attempted, false);
  assert.equal(cancelled.mutated, false);
});

test("run 与 run_all 按真实临时目录创建和步骤进入计算 attempted/mutated", async () => {
  const mkdirFailure = serviceFixture({
    runtime: {
      async createTempDir() {
        throw new Error("mkdir denied");
      },
    },
  });
  await mkdirFailure.service.execute({
    action: "save",
    name: "mkdir-fails",
    steps: [{ type: "wait", ms: 1 }],
  });
  const failed = await mkdirFailure.service.execute({ action: "run", name: "mkdir-fails" });
  assert.equal(failed.ok, false);
  assert.equal(failed.code, "TEST_FLOW_RUN_FAILED");
  assert.equal(failed.attempted, false);
  assert.equal(failed.mutated, false);
  assert.equal(failed.run.tempDir, null);
  assert.equal(failed.run.cleanupExecuted, false);
  assert.equal(mkdirFailure.runtime.cleaned.length, 0);
  assert.equal(mkdirFailure.runtime.executed.length, 0);

  const failedSuite = await mkdirFailure.service.execute({ action: "run_all" });
  assert.equal(failedSuite.ok, false);
  assert.equal(failedSuite.suite.failed, 1);
  assert.equal(failedSuite.attempted, false);
  assert.equal(failedSuite.mutated, false);

  const readCancelled = serviceFixture();
  await readCancelled.service.execute({
    action: "save",
    name: "read-cancel",
    steps: [{ type: "wait", ms: 1 }],
  });
  const controller = new AbortController();
  const originalReadText = readCancelled.storage.port.readText;
  readCancelled.storage.port.readText = async (path) => {
    const text = await originalReadText(path);
    if (path.endsWith("/read-cancel.json")) {
      controller.abort("after-flow-read");
    }
    return text;
  };
  const cancelled = await readCancelled.service.execute(
    { action: "run", name: "read-cancel" },
    { signal: controller.signal },
  );
  assert.equal(cancelled.ok, false);
  assert.equal(cancelled.code, "TEST_FLOW_CANCELLED");
  assert.equal(cancelled.attempted, false);
  assert.equal(cancelled.mutated, false);
  assert.equal(cancelled.run.tempDir, null);
  assert.equal(readCancelled.runtime.cleaned.length, 0);
  assert.equal(readCancelled.runtime.executed.length, 0);

  const enteredStep = serviceFixture();
  await enteredStep.service.execute({
    action: "save",
    name: "step-fails",
    steps: [{ type: "shell", command: "fail" }],
  });
  const stepFailed = await enteredStep.service.execute({ action: "run", name: "step-fails" });
  assert.equal(stepFailed.ok, false);
  assert.equal(stepFailed.code, "TEST_FLOW_RUN_FAILED");
  assert.equal(stepFailed.attempted, true);
  assert.equal(stepFailed.mutated, true);
  assert.equal(stepFailed.run.stepResults[0].status, "failed");
});

test("remove 检查取消信号，区分预取消与已进入不可中断 trash 后完成", async () => {
  const preCancelled = serviceFixture();
  await preCancelled.service.execute({
    action: "save",
    name: "pre-cancel",
    steps: [{ type: "wait", ms: 1 }],
  });
  const prePath = "/projects/a/.openlumind/flows/pre-cancel.json";
  const preController = new AbortController();
  preController.abort("before-remove");
  const preResult = await preCancelled.service.execute(
    { action: "remove", name: "pre-cancel" },
    { signal: preController.signal },
  );
  assert.equal(preResult.ok, false);
  assert.equal(preResult.code, "TEST_FLOW_CANCELLED");
  assert.equal(preResult.attempted, false);
  assert.equal(preResult.mutated, false);
  assert.equal(preCancelled.storage.files.has(prePath), true);
  assert.equal(preCancelled.storage.trash.has(prePath), false);

  const inspectCancelled = serviceFixture();
  await inspectCancelled.service.execute({
    action: "save",
    name: "inspect-cancel",
    steps: [{ type: "wait", ms: 1 }],
  });
  const inspectPath = "/projects/a/.openlumind/flows/inspect-cancel.json";
  const inspectController = new AbortController();
  const originalInspect = inspectCancelled.storage.port.inspect;
  inspectCancelled.storage.port.inspect = async (path) => {
    const info = await originalInspect(path);
    if (path === inspectPath) {
      inspectController.abort("during-inspect");
    }
    return info;
  };
  let trashCalls = 0;
  const originalTrash = inspectCancelled.storage.port.trash;
  inspectCancelled.storage.port.trash = async (path) => {
    trashCalls += 1;
    return originalTrash(path);
  };
  const inspectResult = await inspectCancelled.service.execute(
    { action: "remove", name: "inspect-cancel" },
    { signal: inspectController.signal },
  );
  assert.equal(inspectResult.ok, false);
  assert.equal(inspectResult.code, "TEST_FLOW_CANCELLED");
  assert.equal(inspectResult.attempted, false);
  assert.equal(inspectResult.mutated, false);
  assert.equal(trashCalls, 0);
  assert.equal(inspectCancelled.storage.files.has(inspectPath), true);

  const trashCancelled = serviceFixture();
  await trashCancelled.service.execute({
    action: "save",
    name: "trash-cancel",
    steps: [{ type: "wait", ms: 1 }],
  });
  const trashPath = "/projects/a/.openlumind/flows/trash-cancel.json";
  const trashController = new AbortController();
  let markTrashStarted;
  let releaseTrash;
  const trashStarted = new Promise((resolve) => {
    markTrashStarted = resolve;
  });
  const trashRelease = new Promise((resolve) => {
    releaseTrash = resolve;
  });
  trashCancelled.storage.port.trash = async (path) => {
    markTrashStarted();
    await trashRelease;
    if (!trashCancelled.storage.files.has(path)) return { gone: false };
    trashCancelled.storage.trash.set(path, trashCancelled.storage.files.get(path));
    trashCancelled.storage.files.delete(path);
    return { gone: true, restoreFrom: `trash://${path}` };
  };
  const pendingRemoval = trashCancelled.service.execute(
    { action: "remove", name: "trash-cancel" },
    { signal: trashController.signal },
  );
  await trashStarted;
  trashController.abort("during-trash");
  releaseTrash();
  const completedAfterCancel = await pendingRemoval;
  assert.equal(completedAfterCancel.ok, false);
  assert.equal(completedAfterCancel.code, "TEST_FLOW_CANCELLED");
  assert.equal(completedAfterCancel.attempted, true);
  assert.equal(completedAfterCancel.mutated, true);
  assert.equal(completedAfterCancel.removed.path, trashPath);
  assert.equal(completedAfterCancel.removed.restoreFrom, `trash://${trashPath}`);
  assert.match(completedAfterCancel.content, /已进入回收站并完成，无法中途撤销/);
  assert.equal(trashCancelled.storage.files.has(trashPath), false);
  assert.equal(trashCancelled.storage.trash.has(trashPath), true);
});

test("assertHook 失败时保留已通过步骤、清理回执与 assert 阶段首错", async () => {
  let observedResults = [];
  let observedTempDir = null;
  const f = serviceFixture({
    runtime: {
      async assertHook(results, tempDir) {
        observedResults = results;
        observedTempDir = tempDir;
        throw new Error("fixture assert rejected");
      },
    },
  });
  await f.service.execute({
    action: "save",
    name: "assert-fails",
    steps: [
      { type: "wait", ms: 1 },
      { type: "wait", ms: 2 },
    ],
  });
  const result = await f.service.execute({ action: "run", name: "assert-fails" });
  assert.equal(result.ok, false);
  assert.equal(result.code, "TEST_FLOW_RUN_FAILED");
  assert.equal(result.attempted, true);
  assert.equal(result.mutated, true);
  assert.match(result.content, /assert 失败：fixture assert rejected/);
  assert.equal(result.run.ok, false);
  assert.equal(result.run.firstFailure.phase, "assert");
  assert.equal(result.run.firstFailure.error, "assert 失败：fixture assert rejected");
  assert.deepEqual(
    result.run.stepResults.map((step) => step.status),
    ["passed", "passed"],
  );
  assert.equal(observedResults.length, 2);
  assert.equal(observedTempDir, result.run.tempDir);
  assert.equal(result.run.cleanupExecuted, true);
  assert.equal(f.runtime.cleaned.length, 1);
});

test("保存、基准写入和移入回收站抛错时保留调用级 attempted/mutated", async () => {
  const f = serviceFixture();
  const saved = await f.service.execute({
    action: "save",
    name: "visual",
    steps: [
      { type: "wait", ms: 1 },
      { type: "assert_screenshot", threshold: 0.01 },
    ],
  });
  assert.equal(saved.ok, true);
  await f.service.execute({
    action: "save",
    name: "remove-me",
    steps: [{ type: "wait", ms: 1 }],
  });

  const originalWrite = f.storage.port.writeText;
  f.storage.port.writeText = async (path, content) => {
    if (path.includes("/.baselines/")) {
      throw new Error("disk full");
    }
    if (path.endsWith("/save-fails.json")) {
      throw new Error("permission denied");
    }
    return originalWrite(path, content);
  };

  const baseline = await f.service.execute({
    action: "baseline",
    name: "visual",
    step: 2,
  });
  assert.equal(baseline.ok, false);
  assert.equal(baseline.code, "TEST_FLOW_STORAGE_ERROR");
  assert.equal(baseline.attempted, true);
  assert.equal(baseline.mutated, true);
  assert.match(baseline.content, /disk full/);

  const saveFailed = await f.service.execute({
    action: "save",
    name: "save-fails",
    steps: [{ type: "wait", ms: 1 }],
  });
  assert.equal(saveFailed.ok, false);
  assert.equal(saveFailed.code, "TEST_FLOW_STORAGE_ERROR");
  assert.equal(saveFailed.attempted, true);
  assert.equal(saveFailed.mutated, true);
  assert.match(saveFailed.content, /permission denied/);

  f.storage.port.trash = async () => {
    throw new Error("trash unavailable");
  };
  const removeFailed = await f.service.execute({
    action: "remove",
    name: "remove-me",
  });
  assert.equal(removeFailed.ok, false);
  assert.equal(removeFailed.code, "TEST_FLOW_STORAGE_ERROR");
  assert.equal(removeFailed.attempted, true);
  assert.equal(removeFailed.mutated, true);
  assert.match(removeFailed.content, /trash unavailable/);
});

test("setup 已创建临时目录但步骤全未运行时，run 与 run_all 仍标记 attempted", async () => {
  const setupTemps = [];
  const f = serviceFixture({
    runtime: {
      async setupHook(tempDir) {
        setupTemps.push(tempDir);
        throw new Error("setup fixture failed");
      },
    },
  });
  const saved = await f.service.execute({
    action: "save",
    name: "setup-fails",
    steps: [
      { type: "wait", ms: 1 },
      { type: "shell", command: "echo never" },
    ],
  });
  assert.equal(saved.ok, true);

  const run = await f.service.execute({ action: "run", name: "setup-fails" });
  assert.equal(run.ok, false);
  assert.equal(run.code, "TEST_FLOW_RUN_FAILED");
  assert.equal(run.attempted, true);
  assert.equal(run.mutated, true);
  assert.equal(run.run.tempDir, setupTemps[0]);
  assert.equal(run.run.passed + run.run.failed + run.run.skipped + run.run.cancelledSteps, 0);
  assert.equal(run.run.notRun, 2);
  assert.equal(run.run.cleanupExecuted, true);

  const suite = await f.service.execute({ action: "run_all" });
  assert.equal(suite.ok, false);
  assert.equal(suite.attempted, true);
  assert.equal(suite.mutated, true);
  assert.equal(suite.suite.failed, 1);
  assert.equal(suite.suite.stepTotals.notRun, 2);
  assert.equal(setupTemps.length, 2);
});
