import assert from "node:assert/strict";
import { test } from "node:test";
import { register } from "tsx/esm/api";

register();

const { checkToolCapability } = await import(
  "../src-next/features/agent/toolContract.ts"
);
const {
  createEvidenceLedger,
  runToolLoop,
} = await import("../src-next/features/agent/index.ts");
const { createLoopApproval } = await import(
  "../src-next/features/agent/approvalPolicy.ts"
);
const { createTestFlowService } = await import(
  "../src-next/features/workflow/testFlowService.ts"
);
const { createDesktopTestFlowHost } = await import(
  "../src-next/app/testFlowHost.ts"
);
const { prepareTestFlowApproval } = await import(
  "../src-next/app/testFlowApproval.ts"
);
const { readApprovedTestFlowExecution } = await import(
  "../src-next/features/workflow/testFlowApprovedExecution.ts"
);
const { createAuthorizedTestFlowPanelExecutor } = await import(
  "../src-next/app/testFlowPanelRunner.ts"
);
const { createWorkflowToolAuthorizer } = await import(
  "../src-next/app/workflowToolGuard.ts"
);

function createMemoryStorage() {
  const files = new Map();
  const dirs = new Set(["/"]);
  const ensureParents = (path) => {
    const parts = path.split("/").filter(Boolean);
    for (let index = 1; index < parts.length; index += 1) {
      dirs.add(`/${parts.slice(0, index).join("/")}`);
    }
  };
  return {
    files,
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
          if (!rest.includes("/")) {
            out.push({ name: rest, path: file, isDirectory: false });
          }
        }
        for (const dir of dirs) {
          if (!dir.startsWith(prefix)) continue;
          const rest = dir.slice(prefix.length);
          if (rest && !rest.includes("/")) {
            out.push({ name: rest, path: dir, isDirectory: true });
          }
        }
        return out;
      },
      async readText(path) {
        if (!files.has(path)) throw new Error(`ENOENT: ${path}`);
        return files.get(path);
      },
      async writeText(path, content) {
        const parent = path.slice(0, path.lastIndexOf("/"));
        ensureParents(parent);
        dirs.add(parent);
        files.set(path, content);
      },
      async trash(path) {
        if (!files.has(path)) return { gone: false };
        files.delete(path);
        return { gone: true, restoreFrom: `trash://${path}` };
      },
    },
  };
}

function serviceFixture() {
  const storage = createMemoryStorage();
  const root = "/projects/a";
  const service = createTestFlowService({
    projectRoot: root,
    storePort: storage.port,
    runtime: {
      async createTempDir(name) {
        return `/tmp/${name}`;
      },
      async cleanupTempDir() {},
      async executeStep() {
        throw new Error("prepare must not execute steps");
      },
      async captureBaseline() {
        throw new Error("prepare must not capture");
      },
      async compareBaseline() {
        throw new Error("prepare must not compare");
      },
    },
  });
  return { storage, service, root };
}

function approvalHostFixture(root = "/projects/a") {
  const files = new Map();
  const dirs = new Set(["/"]);
  const taskCalls = [];
  const automationCalls = [];
  const addDirectory = (path) => {
    const parts = path.split("/").filter(Boolean);
    for (let index = 1; index <= parts.length; index += 1) {
      dirs.add(`/${parts.slice(0, index).join("/")}`);
    }
  };
  const ipcPort = {
    async pathKinds(paths) {
      return paths.map((path) => (files.has(path) ? 1 : dirs.has(path) ? 2 : 0));
    },
    async createDir(path) {
      addDirectory(path);
    },
    async readDir(path) {
      const prefix = path.endsWith("/") ? path : `${path}/`;
      return [
        ...[...files.keys()]
          .filter((file) => file.startsWith(prefix))
          .map((file) => ({ name: file.slice(prefix.length), path: file, is_dir: false })),
        ...[...dirs]
          .filter((dir) => dir !== path && dir.startsWith(prefix))
          .map((dir) => ({ name: dir.slice(prefix.length), path: dir, is_dir: true })),
      ];
    },
    async readTextFile(path) {
      if (!files.has(path)) throw new Error(`ENOENT: ${path}`);
      return files.get(path);
    },
    async writeTextFile(path, content) {
      addDirectory(path.slice(0, path.lastIndexOf("/")));
      files.set(path, content);
    },
    async trashPath(path) {
      if (files.has(path)) {
        files.delete(path);
        return { gone: true, restoreFrom: `trash://${path}` };
      }
      if (dirs.has(path)) {
        dirs.delete(path);
        return { gone: true, restoreFrom: `trash://${path}` };
      }
      return { gone: false, restoreFrom: null };
    },
    async readFileBytes() {
      return "";
    },
    async deletePath(path) {
      files.delete(path);
      dirs.delete(path);
    },
    async automationCall(method, params) {
      automationCalls.push({ method, params });
      return { status: "ok" };
    },
    async captureScreen() {
      return { ok: false, error: "captureScreen 未在 shell 审批链测试中使用" };
    },
    async taskRunCapture(args) {
      taskCalls.push(args);
      return {
        code: 0,
        combined: "[exit 0] approved",
        stdout: "approved",
        stderr: "",
        cancelled: false,
        timedOut: false,
        sandboxDenied: false,
        sandboxBroken: false,
        sandbox: "seatbelt",
      };
    },
    async taskCancelCapture() {
      return true;
    },
    async uiDiff() {
      return {
        similarity: 100,
        exact_ratio: 100,
        width: 1,
        height: 1,
        candidate_width: 1,
        candidate_height: 1,
        worst_regions: [],
      };
    },
  };
  return {
    root,
    host: createDesktopTestFlowHost({ ipcPort }),
    taskCalls,
    automationCalls,
  };
}

test("test_flow save 在能力门禁前深度校验步骤，未知类型与字段零审批", () => {
  const unknownType = checkToolCapability(
    {
      type: "test_flow",
      action: "save",
      name: "bad",
      steps: [{ type: "device_driver", command: "x" }],
    },
    { gatewayMode: "agent" },
  );
  assert.equal(unknownType.allowed, false);
  assert.equal(unknownType.code, "INVALID_TOOL_ARGUMENTS");
  assert.match(unknownType.message, /不支持 type/);

  const missingCommand = checkToolCapability(
    {
      type: "test_flow",
      action: "save",
      name: "bad",
      steps: [{ type: "shell" }],
    },
    { gatewayMode: "agent" },
  );
  assert.equal(missingCommand.allowed, false);
  assert.equal(missingCommand.code, "INVALID_TOOL_ARGUMENTS");

  const extraField = checkToolCapability(
    {
      type: "test_flow",
      action: "save",
      name: "bad",
      steps: [{ type: "shell", command: "echo x", app: "desktop" }],
    },
    { gatewayMode: "agent" },
  );
  assert.equal(extraField.allowed, false);
  assert.equal(extraField.code, "UNSUPPORTED_TOOL_ARGUMENT");
});

test("run 审批展示完整流程操作与 URL，执行前发现流程改写则旧确认失效", async () => {
  const { service, root } = serviceFixture();
  const saved = await service.execute({
    action: "save",
    name: "approval-demo",
    steps: [
      { type: "shell", command: "printf approved" },
      { type: "navigate", url: "https://example.com/check" },
      { type: "type", text: "hello world", interval_ms: 5 },
      { type: "assert_text", text: "Done" },
    ],
  });
  assert.equal(saved.ok, true);

  const preparation = await prepareTestFlowApproval({
    service,
    request: { action: "run", name: "approval-demo" },
    workspaceRoot: root,
  });
  assert.ok(preparation?.allowed);
  assert.equal(preparation.approvalContext.workspaceRoot, root);
  assert.equal(preparation.approvalContext.writeScopeExplicit, false);
  assert.deepEqual(preparation.approvalContext.writeScope, []);
  assert.deepEqual(preparation.approvalContext.urls, [
    "https://example.com/check",
  ]);
  assert.equal(preparation.approvalContext.command, "printf approved");
  assert.match(preparation.approvalContext.displayCommand, /printf approved/);
  assert.match(
    preparation.approvalContext.displayCommand,
    /https:\/\/example\.com\/check/,
  );
  assert.match(preparation.approvalContext.displayCommand, /"hello world"/);
  assert.ok(
    preparation.approvalContext.targets.includes(
      "/projects/a/.openlumind/flows/approval-demo.json",
    ),
  );
  assert.ok(
    preparation.approvalContext.targets.includes(
      "/projects/a/.openlumind/flows/.runs",
    ),
  );

  const rewritten = await service.execute({
    action: "save",
    name: "approval-demo",
    overwrite: true,
    steps: [{ type: "shell", command: "printf changed" }],
  });
  assert.equal(rewritten.ok, true);
  const recheck = await preparation.beforeDispatch(new AbortController().signal);
  assert.equal(recheck.allowed, false);
  assert.equal(recheck.code, "APPROVAL_CONTEXT_CHANGED");
  assert.match(recheck.message, /内容或目标状态已变化/);
});

test("run 执行时状态已改写则只读快照复核拒绝，零步骤运行", async () => {
  const { service, storage, root } = serviceFixture();
  await service.execute({
    action: "save",
    name: "snapshot-race",
    steps: [{ type: "shell", command: "echo approved" }],
  });
  const call = {
    type: "test_flow",
    action: "run",
    name: "snapshot-race",
  };
  const preparation = await prepareTestFlowApproval({
    service,
    request: { action: "run", name: "snapshot-race" },
    workspaceRoot: root,
    call,
  });
  assert.equal(preparation?.allowed, true);
  const approvedExecution = readApprovedTestFlowExecution(call);
  assert.ok(approvedExecution);

  const path = "/projects/a/.openlumind/flows/snapshot-race.json";
  const changed = JSON.parse(storage.files.get(path));
  changed.steps = [{ type: "shell", command: "echo replaced" }];
  changed.updatedAt = "2026-12-23T00:00:01.000Z";
  storage.files.set(path, JSON.stringify(changed));

  const result = await service.execute(
    { action: "run", name: "snapshot-race" },
    { approvedExecution },
  );
  assert.equal(result.ok, false);
  assert.equal(result.code, "APPROVAL_CONTEXT_CHANGED");
  assert.equal(result.attempted, false);
  assert.equal(result.mutated, false);
});

test("run 实时复核后磁盘替换不会改写执行内容，后续复用旧快照被拒绝", async () => {
  const storage = createMemoryStorage();
  const executed = [];
  const service = createTestFlowService({
    projectRoot: "/projects/a",
    storePort: storage.port,
    runtime: {
      async createTempDir(name) {
        return `/tmp/${name}`;
      },
      async cleanupTempDir() {},
      async executeStep(step) {
        executed.push(step.command);
      },
      async captureBaseline() {
        throw new Error("not used");
      },
      async compareBaseline() {
        throw new Error("not used");
      },
    },
  });
  await service.execute({
    action: "save",
    name: "pin-gap",
    steps: [{ type: "shell", command: "echo approved" }],
  });
  const call = { type: "test_flow", action: "run", name: "pin-gap" };
  const preparation = await prepareTestFlowApproval({
    service,
    request: { action: "run", name: "pin-gap" },
    workspaceRoot: "/projects/a",
    call,
  });
  assert.equal(preparation?.allowed, true);
  const approvedExecution = readApprovedTestFlowExecution(call);
  assert.ok(approvedExecution);

  const path = "/projects/a/.openlumind/flows/pin-gap.json";
  const originalReadText = storage.port.readText;
  let replacedAfterRead = false;
  storage.port.readText = async (target) => {
    const text = await originalReadText(target);
    if (target === path && !replacedAfterRead) {
      replacedAfterRead = true;
      const changed = JSON.parse(text);
      changed.steps = [{ type: "shell", command: "echo replaced" }];
      changed.updatedAt = "2026-12-23T00:00:02.000Z";
      storage.files.set(path, JSON.stringify(changed));
    }
    return text;
  };

  const first = await service.execute(
    { action: "run", name: "pin-gap" },
    { approvedExecution },
  );
  assert.equal(first.ok, true);
  assert.equal(replacedAfterRead, true);
  assert.deepEqual(executed, ["echo approved"]);

  const second = await service.execute(
    { action: "run", name: "pin-gap" },
    { approvedExecution },
  );
  assert.equal(second.ok, false);
  assert.equal(second.code, "APPROVAL_CONTEXT_CHANGED");
  assert.deepEqual(executed, ["echo approved"]);
});

test("run_all 只接受审批时冻结的批量列表，新增流程不会混入本次执行", async () => {
  const storage = createMemoryStorage();
  const executed = [];
  const service = createTestFlowService({
    projectRoot: "/projects/a",
    storePort: storage.port,
    runtime: {
      async createTempDir(name) {
        return `/tmp/${name}`;
      },
      async cleanupTempDir() {},
      async executeStep(step) {
        executed.push(step.command);
      },
      async captureBaseline() {
        throw new Error("not used");
      },
      async compareBaseline() {
        throw new Error("not used");
      },
    },
  });
  await service.execute({
    action: "save",
    name: "suite-a",
    steps: [{ type: "shell", command: "echo a" }],
  });
  const call = { type: "test_flow", action: "run_all" };
  const preparation = await prepareTestFlowApproval({
    service,
    request: { action: "run_all" },
    workspaceRoot: "/projects/a",
    call,
  });
  assert.equal(preparation?.allowed, true);
  const approvedExecution = readApprovedTestFlowExecution(call);
  assert.ok(approvedExecution);

  await service.execute({
    action: "save",
    name: "suite-late",
    steps: [{ type: "shell", command: "echo late" }],
  });
  const result = await service.execute(
    { action: "run_all" },
    { approvedExecution },
  );
  assert.equal(result.ok, false);
  assert.equal(result.code, "APPROVAL_CONTEXT_CHANGED");
  assert.deepEqual(executed, []);
});

test("baseline 采集期间流程改写时拒绝写入旧动作生成的基准", async () => {
  const storage = createMemoryStorage();
  const path = "/projects/a/.openlumind/flows/visual-race.json";
  let captures = 0;
  const service = createTestFlowService({
    projectRoot: "/projects/a",
    storePort: storage.port,
    runtime: {
      async createTempDir(name) {
        return `/tmp/${name}`;
      },
      async cleanupTempDir() {},
      async executeStep() {
        throw new Error("not used");
      },
      async captureBaseline() {
        captures += 1;
        const changed = JSON.parse(storage.files.get(path));
        changed.steps = [{ type: "wait", ms: 1 }];
        changed.updatedAt = "2026-12-23T00:00:03.000Z";
        storage.files.set(path, JSON.stringify(changed));
        return { screenshot: "approved-step" };
      },
      async compareBaseline() {
        throw new Error("not used");
      },
    },
  });
  await service.execute({
    action: "save",
    name: "visual-race",
    steps: [{ type: "assert_screenshot" }],
  });
  const call = {
    type: "test_flow",
    action: "baseline",
    name: "visual-race",
    step: 1,
  };
  const preparation = await prepareTestFlowApproval({
    service,
    request: { action: "baseline", name: "visual-race", step: 1 },
    workspaceRoot: "/projects/a",
    call,
  });
  assert.equal(preparation?.allowed, true);
  const approvedExecution = readApprovedTestFlowExecution(call);
  assert.ok(approvedExecution);

  const result = await service.execute(
    { action: "baseline", name: "visual-race", step: 1 },
    { approvedExecution },
  );
  assert.equal(result.ok, false);
  assert.equal(result.code, "APPROVAL_CONTEXT_CHANGED");
  assert.equal(result.attempted, true);
  assert.equal(result.mutated, false);
  assert.equal(captures, 1);
  const baselines = [...storage.files.keys()].filter((file) =>
    file.includes("/.baselines/"),
  );
  assert.deepEqual(baselines, []);
});

test("baseline 与 run_all 审批前校验目标，批量审批列出有效流程和损坏记录", async () => {
  const { service, storage, root } = serviceFixture();
  await service.execute({
    action: "save",
    name: "visual",
    steps: [{ type: "assert_screenshot", threshold: 0.01 }],
  });

  const baseline = await prepareTestFlowApproval({
    service,
    request: { action: "baseline", name: "visual", step: 1 },
    workspaceRoot: root,
  });
  assert.ok(baseline?.allowed);
  assert.equal(baseline.approvalContext.command, undefined);
  assert.match(baseline.approvalContext.displayCommand, /assert_screenshot/);
  assert.ok(
    baseline.approvalContext.targets.includes(
      "/projects/a/.openlumind/flows/.baselines/visual/step-1.json",
    ),
  );

  await service.execute({
    action: "save",
    name: "plain",
    steps: [{ type: "wait", ms: 1 }],
  });
  const wrongStep = await prepareTestFlowApproval({
    service,
    request: { action: "baseline", name: "plain", step: 1 },
    workspaceRoot: root,
  });
  assert.equal(wrongStep?.allowed, false);
  assert.equal(wrongStep?.code, "TEST_FLOW_INVALID_REQUEST");

  storage.files.set(
    "/projects/a/.openlumind/flows/broken.json",
    "{not-json",
  );
  await service.execute({
    action: "save",
    name: "suite-shell",
    steps: [{ type: "shell", command: "echo suite" }],
  });
  const suite = await prepareTestFlowApproval({
    service,
    request: { action: "run_all" },
    workspaceRoot: root,
  });
  assert.ok(suite?.allowed);
  assert.equal(suite.approvalContext.command, "echo suite");
  assert.match(suite.approvalContext.displayCommand, /echo suite/);
  assert.match(suite.approvalContext.displayCommand, /损坏流程「broken」/);
  assert.match(
    suite.approvalContext.displayCommand,
    /损坏流程「plain」|流程「plain」/,
  );
});

test("runToolLoop 在弹窗前拒绝缺失流程，并把真实审批上下文传给请求", async () => {
  const { service, root } = serviceFixture();
  await service.execute({
    action: "save",
    name: "tool-loop",
    steps: [{ type: "shell", command: "echo loop" }],
  });

  const denied = await driveToolLoop(
    service,
    root,
    { type: "test_flow", action: "run", name: "missing" },
    { approve: true },
  );
  assert.equal(denied.prompts.length, 0);
  assert.equal(denied.dispatched.length, 0);
  assert.equal(denied.result.receipts[0].status, "denied");
  assert.equal(denied.result.receipts[0].failure?.code, "TEST_FLOW_NOT_FOUND");

  const approved = await driveToolLoop(
    service,
    root,
    { type: "test_flow", action: "run", name: "tool-loop" },
    { approve: true },
  );
  assert.equal(approved.prompts.length, 1);
  assert.equal(approved.preparations, 1);
  assert.equal(approved.prompts[0].approvalContext.command, "echo loop");
  assert.match(approved.prompts[0].approvalContext.command, /echo loop/);
  assert.equal(approved.dispatched.length, 1);
  assert.equal(approved.result.receipts[0].status, "executed");
});

test("auto 模式保存危险流程在安全门禁拒绝，零审批、零分发", async () => {
  const { service, root } = serviceFixture();
  const outcome = await driveToolLoop(
    service,
    root,
    {
      type: "test_flow",
      action: "save",
      name: "dangerous-save",
      steps: [{ type: "shell", command: "rm -rf /" }],
    },
    {
      approve: true,
      securitySettings: {
        defaultApprovalMode: "auto",
        blockDangerousCommands: true,
      },
    },
  );
  assert.equal(outcome.preparations, 1);
  assert.equal(outcome.gateRequests.length, 1);
  assert.equal(outcome.gateRequests[0].command, "rm -rf /");
  assert.equal(outcome.prompts.length, 0);
  assert.equal(outcome.dispatched.length, 0);
  assert.equal(outcome.result.receipts[0].status, "denied");
  assert.equal(
    outcome.result.receipts[0].failure?.code,
    "DANGEROUS_COMMAND_BLOCKED",
  );
  const listed = await service.execute({ action: "list" });
  assert.equal(listed.ok, true);
  assert.equal(listed.flows.some((flow) => flow.name === "dangerous-save"), false);
});

test("auto 模式运行已有危险流程仍被硬拦截，零审批、零分发", async () => {
  const { service, root } = serviceFixture();
  await service.execute({
    action: "save",
    name: "dangerous-run",
    steps: [{ type: "shell", command: "rm -rf /" }],
  });
  const outcome = await driveToolLoop(
    service,
    root,
    { type: "test_flow", action: "run", name: "dangerous-run" },
    {
      approve: true,
      securitySettings: {
        defaultApprovalMode: "auto",
        blockDangerousCommands: true,
      },
    },
  );
  assert.equal(outcome.preparations, 1);
  assert.equal(outcome.gateRequests[0].command, "rm -rf /");
  assert.equal(outcome.prompts.length, 0);
  assert.equal(outcome.dispatched.length, 0);
  assert.equal(outcome.result.receipts[0].status, "denied");
  assert.equal(
    outcome.result.receipts[0].failure?.code,
    "DANGEROUS_COMMAND_BLOCKED",
  );
});

test("auto 模式流程内公网 URL 进入出网审批且展示完整步骤", async () => {
  const { service, root } = serviceFixture();
  await service.execute({
    action: "save",
    name: "public-url",
    steps: [
      { type: "shell", command: "echo safe" },
      { type: "navigate", url: "https://example.com/review" },
    ],
  });
  const outcome = await driveToolLoop(
    service,
    root,
    { type: "test_flow", action: "run", name: "public-url" },
    {
      approve: false,
      securitySettings: {
        defaultApprovalMode: "auto",
        blockDangerousCommands: true,
      },
    },
  );
  assert.equal(outcome.preparations, 1);
  assert.equal(outcome.gateRequests[0].command, "echo safe");
  assert.deepEqual(outcome.gateRequests[0].urls, [
    "https://example.com/review",
  ]);
  assert.equal(outcome.prompts.length, 1);
  assert.equal(outcome.prompts[0].decision.gate, "egress");
  assert.match(
    outcome.prompts[0].approvalContext.displayCommand,
    /https:\/\/example\.com\/review/,
  );
  assert.equal(outcome.dispatched.length, 0);
  assert.equal(outcome.result.receipts[0].status, "denied");
});

test("auto 模式安全 shell 预检后自动执行且只预检一次", async () => {
  const { service, root } = serviceFixture();
  await service.execute({
    action: "save",
    name: "safe-shell",
    steps: [{ type: "shell", command: "echo safe" }],
  });
  const outcome = await driveToolLoop(
    service,
    root,
    { type: "test_flow", action: "run", name: "safe-shell" },
    {
      approve: false,
      securitySettings: {
        defaultApprovalMode: "auto",
        blockDangerousCommands: true,
      },
    },
  );
  assert.equal(outcome.preparations, 1);
  assert.equal(outcome.gateRequests.length, 1);
  assert.equal(outcome.gateRequests[0].command, "echo safe");
  assert.equal(outcome.prompts.length, 0);
  assert.equal(outcome.dispatched.length, 1);
  assert.equal(outcome.result.receipts[0].status, "executed");
});

test("真实审批链经 TestFlowHost 透传 networkApproved，shell 获 noNetwork=false", async () => {
  const fixture = approvalHostFixture();
  try {
    const service = fixture.host.resolveService(fixture.root);
    assert.ok(service);
    const saved = await service.execute({
      action: "save",
      name: "network-approved",
      steps: [
        { type: "shell", command: "printf approved" },
        {
          type: "shell",
          command: "printf https://example.com/approved",
        },
        { type: "navigate", url: "https://example.com/approved" },
      ],
    });
    assert.equal(saved.ok, true);

    const harness = panelHarness(
      service,
      fixture.root,
      {
        defaultApprovalMode: "ask",
        blockDangerousCommands: true,
      },
      { approved: true },
    );
    const result = await harness.executor.execute({
      action: "run",
      name: "network-approved",
    });
    assert.equal(result.ok, true, JSON.stringify(result));
    assert.equal(harness.prompts.length, 1);
    assert.deepEqual(harness.prompts[0].approvalContext.urls, [
      "https://example.com/approved",
    ]);
    assert.equal(fixture.taskCalls.length, 2);
    assert.equal(fixture.taskCalls[0].command, "printf approved");
    assert.equal(fixture.taskCalls[0].sandbox, true);
    assert.equal(fixture.taskCalls[0].noNetwork, true);
    assert.equal(
      fixture.taskCalls[1].command,
      "printf https://example.com/approved",
    );
    assert.equal(fixture.taskCalls[1].sandbox, true);
    assert.equal(fixture.taskCalls[1].noNetwork, false);
    assert.deepEqual(fixture.automationCalls, [
      {
        method: "browser.goto",
        params: { url: "https://example.com/approved" },
      },
    ]);
  } finally {
    fixture.host.dispose();
  }
});

test("auto 模式预检失败不进入安全门禁、审批或分发", async () => {
  const { service, root } = serviceFixture();
  const outcome = await driveToolLoop(
    service,
    root,
    { type: "test_flow", action: "run", name: "missing-auto" },
    {
      approve: true,
      securitySettings: {
        defaultApprovalMode: "auto",
        blockDangerousCommands: true,
      },
    },
  );
  assert.equal(outcome.preparations, 1);
  assert.equal(outcome.gateRequests.length, 0);
  assert.equal(outcome.prompts.length, 0);
  assert.equal(outcome.dispatched.length, 0);
  assert.equal(outcome.result.receipts[0].status, "denied");
  assert.equal(outcome.result.receipts[0].failure?.code, "TEST_FLOW_NOT_FOUND");
});

test("auto 模式预检后流程被改写时，分发前复核拒绝且不执行新内容", async () => {
  const { service, root } = serviceFixture();
  await service.execute({
    action: "save",
    name: "auto-race",
    steps: [{ type: "shell", command: "echo safe" }],
  });
  const outcome = await driveToolLoop(
    service,
    root,
    { type: "test_flow", action: "run", name: "auto-race" },
    {
      approve: false,
      securitySettings: {
        defaultApprovalMode: "auto",
        blockDangerousCommands: true,
      },
      async onPrepared() {
        await service.execute({
          action: "save",
          name: "auto-race",
          overwrite: true,
          steps: [{ type: "shell", command: "rm -rf /" }],
        });
      },
    },
  );
  assert.equal(outcome.preparations, 1);
  assert.equal(outcome.gateRequests[0].command, "echo safe");
  assert.equal(outcome.prompts.length, 0);
  assert.equal(outcome.dispatched.length, 0);
  assert.equal(outcome.result.receipts[0].status, "denied");
  assert.equal(
    outcome.result.receipts[0].failure?.code,
    "APPROVAL_CONTEXT_CHANGED",
  );
});

test("runToolLoop 审批等待期间流程被改写时不执行已批准动作", async () => {
  const { service, root } = serviceFixture();
  await service.execute({
    action: "save",
    name: "race",
    steps: [{ type: "shell", command: "echo before" }],
  });

  const raced = await driveToolLoop(
    service,
    root,
    { type: "test_flow", action: "run", name: "race" },
    {
      approve: true,
      onApproval: async () => {
        await service.execute({
          action: "save",
          name: "race",
          overwrite: true,
          steps: [{ type: "shell", command: "echo after" }],
        });
      },
    },
  );
  assert.equal(raced.prompts.length, 1);
  assert.equal(raced.dispatched.length, 0);
  assert.equal(raced.result.receipts[0].status, "denied");
  assert.equal(
    raced.result.receipts[0].failure?.code,
    "APPROVAL_CONTEXT_CHANGED",
  );
});

test("面板执行器先预检并把真实 test_flow 审批上下文交给共享授权器", async () => {
  const { service, root } = serviceFixture();
  await service.execute({
    action: "save",
    name: "panel-flow",
    steps: [{ type: "shell", command: "echo panel" }],
  });
  const calls = [];
  const executor = createAuthorizedTestFlowPanelExecutor({
    getContext: () => ({
      mode: "agent",
      sessionId: "session-panel",
      workspaceRoot: root,
    }),
    resolveService: () => service,
    authorize: async (call, _signal, approvalContext) => {
      calls.push({ call, approvalContext });
      return { allowed: true };
    },
  });

  const removed = await executor.execute({
    action: "remove",
    name: "panel-flow",
  });
  assert.equal(removed.ok, true, JSON.stringify(removed));
  assert.equal(calls.length, 1);
  assert.equal(calls[0].call.action, "remove");
  assert.equal(calls[0].approvalContext.workspaceRoot, root);
  assert.deepEqual(calls[0].approvalContext.writeScope, [
    ".openlumind/flows",
  ]);
  assert.equal(calls[0].approvalContext.writeScopeExplicit, true);
  assert.deepEqual(calls[0].approvalContext.targets, [
    "/projects/a/.openlumind/flows/panel-flow.json",
  ]);

  const missing = await executor.execute({
    action: "run",
    name: "missing-flow",
  });
  assert.equal(missing.ok, false);
  assert.equal(missing.code, "TEST_FLOW_NOT_FOUND");
  assert.equal(calls.length, 1, "缺失流程必须在审批前拒绝，不能再次请求确认");
});

test("面板真实授权器在 auto 模式执行与 Agent 相同的危险命令、出网和安全命令裁决", async () => {
  const dangerous = serviceFixture();
  await dangerous.service.execute({
    action: "save",
    name: "panel-danger",
    steps: [{ type: "shell", command: "rm -rf /" }],
  });
  const deniedDanger = panelHarness(dangerous.service, dangerous.root, {
    defaultApprovalMode: "auto",
    blockDangerousCommands: true,
  });
  const dangerResult = await deniedDanger.executor.execute({
    action: "run",
    name: "panel-danger",
  });
  assert.equal(dangerResult.ok, false);
  assert.equal(dangerResult.code, "DANGEROUS_COMMAND_BLOCKED");
  assert.equal(deniedDanger.prompts.length, 0);
  assert.equal(deniedDanger.dispatched, 0);

  const publicUrl = serviceFixture();
  await publicUrl.service.execute({
    action: "save",
    name: "panel-url",
    steps: [{ type: "navigate", url: "https://example.com/panel" }],
  });
  const rejectedUrl = panelHarness(
    publicUrl.service,
    publicUrl.root,
    {
      defaultApprovalMode: "auto",
      blockDangerousCommands: true,
    },
    { approved: false },
  );
  const urlResult = await rejectedUrl.executor.execute({
    action: "run",
    name: "panel-url",
  });
  assert.equal(urlResult.ok, false);
  assert.equal(urlResult.code, "USER_DENIED");
  assert.equal(rejectedUrl.prompts.length, 1);
  assert.equal(rejectedUrl.prompts[0].decision.gate, "egress");
  assert.equal(rejectedUrl.dispatched, 0);

  const safe = serviceFixture();
  await safe.service.execute({
    action: "save",
    name: "panel-safe",
    steps: [{ type: "shell", command: "echo safe" }],
  });
  const allowedSafe = panelHarness(safe.service, safe.root, {
    defaultApprovalMode: "auto",
    blockDangerousCommands: true,
  });
  await allowedSafe.executor.execute({
    action: "run",
    name: "panel-safe",
  });
  assert.equal(allowedSafe.prompts.length, 0);
  assert.equal(allowedSafe.dispatched, 1);
});

test("面板审批等待期间流程被改写时，真实共享授权链在分发前拒绝", async () => {
  const { service, root } = serviceFixture();
  await service.execute({
    action: "save",
    name: "panel-race",
    steps: [{ type: "shell", command: "echo before" }],
  });
  const harness = panelHarness(
    service,
    root,
    {
      defaultApprovalMode: "ask",
      blockDangerousCommands: true,
    },
    {
      approved: true,
      async onApproval() {
        await service.execute({
          action: "save",
          name: "panel-race",
          overwrite: true,
          steps: [{ type: "shell", command: "echo after" }],
        });
      },
    },
  );
  const result = await harness.executor.execute({
    action: "run",
    name: "panel-race",
  });
  assert.equal(result.ok, false);
  assert.equal(result.code, "APPROVAL_CONTEXT_CHANGED");
  assert.equal(harness.prompts.length, 1);
  assert.equal(harness.dispatched, 0);
});

function panelHarness(
  service,
  root,
  securitySettings,
  options = {},
) {
  const prompts = [];
  let dispatched = 0;
  const context = () => ({
    mode: "agent",
    sessionId: "session-panel",
    workspaceRoot: root,
  });
  const authorize = createWorkflowToolAuthorizer({
    getContext: context,
    getAgentTeamEnabled: () => true,
    readSecuritySettings: () => securitySettings,
    async requestApproval(call, decision, _signal, correlation, approvalContext) {
      prompts.push({ call, decision, correlation, approvalContext });
      await options.onApproval?.();
      return options.approved ?? true;
    },
  });
  const countedService = {
    store: service.store,
    async execute(request, runOptions) {
      dispatched += 1;
      return service.execute(request, runOptions);
    },
  };
  const executor = createAuthorizedTestFlowPanelExecutor({
    getContext: context,
    resolveService: () => countedService,
    authorize: (call, signal, approvalContext) =>
      authorize(call, signal, undefined, approvalContext),
  });
  return {
    executor,
    prompts,
    get dispatched() {
      return dispatched;
    },
  };
}

async function driveToolLoop(service, root, call, options = {}) {
  const prompts = [];
  const dispatched = [];
  const gateRequests = [];
  let preparations = 0;
  let round = 0;
  const approval = createLoopApproval({
    mode: "default",
    readSecuritySettings: () =>
      options.securitySettings ?? {
        defaultApprovalMode: "ask",
        blockDangerousCommands: true,
      },
  });
  const result = await runToolLoop("fixture", {
    root,
    ledger: createEvidenceLedger(root),
    capabilityGate: (toolCall) =>
      checkToolCapability(toolCall, { gatewayMode: "agent" }),
    securityGate: (request) => {
      gateRequests.push(request);
      return approval.securityGate(request);
    },
    prepareApproval: async (toolCall, signal) => {
      if (toolCall.type !== "test_flow") return null;
      preparations += 1;
      const preparation = await prepareTestFlowApproval({
        service,
        request: { ...toolCall },
        workspaceRoot: root,
      });
      await options.onPrepared?.(preparation);
      return preparation;
    },
    requestApproval: async (
      requestCall,
      decision,
      signal,
      correlation,
      approvalContext,
    ) => {
      prompts.push({
        call: requestCall,
        decision,
        signal,
        correlation,
        approvalContext,
      });
      await options.onApproval?.();
      return options.approve === true;
    },
    model: async ({ round: current }) => {
      round = current + 1;
      return current === 0
        ? {
            text: "",
            calls: [{ id: "call-test-flow", name: "test_flow", args: call }],
          }
        : { text: "done", calls: [] };
    },
    dispatch: async (toolCall, signal, operationId) => {
      dispatched.push({ call: toolCall, signal, operationId });
      return {
        ok: true,
        status: "executed",
        attempted: true,
        mutated: true,
        content: "dispatched fixture",
      };
    },
  });
  return {
    result,
    prompts,
    dispatched,
    gateRequests,
    preparations,
    round,
  };
}
