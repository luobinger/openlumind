// X 组专项回归（P0-3 第二批）：跟踪任务 task_create / task_get / task_list / task_update。
//
// 覆盖：
// 1. 真实 ChatOrchestrator → GatewayClient → DesktopToolDispatch → 持久化存储的闭环：
//    创建 → 查询/列表 → 部分更新 → 重建实例读取；旧 ol_tasks 不读不迁移；
// 2. 宿主会话作用域隔离（模型自带 sessionId/project/workspaceRoot 不生效，跨会话零读写，
//    运行时 profile 变化后键不同）；
// 3. 异常输入 / 未支持参数 / 缺失 ID / 读写失败 / 损坏数据 / 存储不可用；
// 4. 审批 ask/strict 拒绝、取消、Plan 只读、Ask 空、阻塞态零写、子代理不新增权限；
// 5. 三协议声明与分发一致（与 E63 / R 联测配合，此处校验契约与分类）。
//
// 全部使用 127.0.0.1 假网关、临时目录与内存存储替身；不访问真实用户数据/凭据、不启动
// 桌面应用、不外连。工具轮 SSE 在同一候选发 finish_reason=tool_calls 后再 [DONE]。
import assert from "node:assert/strict";
import { after, test } from "node:test";
import http from "node:http";
import { register } from "tsx/esm/api";

register();

const {
  AGENT_TASK_STATUSES,
  AGENT_TASK_STORAGE_PREFIX,
  agentTaskScopeKey,
  createAgentTaskRepository,
  createStorageAgentTaskPort,
  validateAgentTaskArgs,
} = await import("../src-next/features/agent/agentTaskStore.ts");
const {
  createDesktopToolDispatch,
} = await import("../src-next/features/agent/desktopToolDispatch.ts");
const {
  advertisedStaticToolNames,
  buildToolRequestPlan,
  checkToolCapability,
  WIRED_TOOL_CONTRACTS,
} = await import("../src-next/features/agent/toolContract.ts");
const {
  isWriting,
  isReadOnlyQueryCall,
} = await import("../src-next/features/agent/evidenceLedger.ts");
const {
  authorizePlanToolCall,
  isPlanReadOnlyToolCall,
} = await import("../src-next/app/chatOrchestratorPlan.ts");
const { bindHostSessionForTaskTools } = await import("../src-next/app/chatOrchestratorSession.ts");
const { createDesktopAgent } = await import("../src-next/app/desktopAgent.ts");
const { ChatOrchestrator } = await import("../src-next/app/chatOrchestrator.ts");
const { GatewayClient } = await import("../src-next/core/gateway/index.ts");
const { ChatStore } = await import("../src-next/features/chat/engine/index.ts");
const { MemoryStorage } = await import("../src-next/core/storage/index.ts");
const { readSecuritySettings, writeSecuritySettings } = await import(
  "../src-next/features/settings/settingsPrefs.ts"
);

// Node 20 没有原生 Web Locks。X 组只测独立进程里的同步内存端口与编排接线，
// 跨窗口互斥由 audit-AA63 在两个真实页面上验证，那里必须使用原生锁。
if (!globalThis.navigator?.locks) {
  const original = Object.getOwnPropertyDescriptor(globalThis, "navigator");
  Object.defineProperty(globalThis, "navigator", {
    configurable: true,
    value: { locks: { async request(name, options, run) {
      options.signal?.throwIfAborted();
      return run({ name, mode: options.mode });
    } } },
  });
  after(() => {
    if (original) Object.defineProperty(globalThis, "navigator", original);
    else delete globalThis.navigator;
  });
}

const SIGNAL = new AbortController().signal;

function createSyncStore(sessionId) {
  return new ChatStore({
    sessionId,
    scheduleFlush: (flush) => {
      flush();
      return () => {};
    },
  });
}

function sseEvent(res, payload) {
  res.write(`data: ${JSON.stringify(payload)}\n\n`);
}

function writeToolRound(res, calls) {
  res.writeHead(200, { "Content-Type": "text/event-stream" });
  sseEvent(res, {
    choices: [
      {
        delta: {
          tool_calls: calls.map(([id, name, args], index) => ({
            index,
            id,
            type: "function",
            function: { name, arguments: JSON.stringify(args ?? {}) },
          })),
        },
      },
    ],
  });
  sseEvent(res, { choices: [{ index: 0, delta: {}, finish_reason: "tool_calls" }] });
  res.end("data: [DONE]\n\n");
}

function writeTextRound(res, text = "完成") {
  res.writeHead(200, { "Content-Type": "text/event-stream" });
  sseEvent(res, { choices: [{ delta: { content: text } }] });
  sseEvent(res, { choices: [{ index: 0, delta: {}, finish_reason: "stop" }] });
  res.end("data: [DONE]\n\n");
}

async function startMockGateway(turns) {
  const requests = [];
  let round = 0;
  const server = http.createServer(async (req, res) => {
    const chunks = [];
    for await (const chunk of req) chunks.push(chunk);
    const rawBody = Buffer.concat(chunks).toString("utf8");
    let body = {};
    try {
      body = rawBody ? JSON.parse(rawBody) : {};
    } catch {
      body = {};
    }
    if (req.url === "/v1/chat/completions") {
      requests.push({ headers: req.headers, body });
      const turn = turns[Math.min(round, turns.length - 1)];
      round += 1;
      if (Array.isArray(turn)) writeToolRound(res, turn);
      else writeTextRound(res, typeof turn === "string" ? turn : "完成");
      return;
    }
    if (req.url === "/api/ide/context-event") {
      res.writeHead(200, { "content-type": "application/json" });
      res.end(JSON.stringify({ ok: true, context: "", root: body.root ?? "" }));
      return;
    }
    res.writeHead(404, { "content-type": "application/json" });
    res.end(JSON.stringify({ detail: "not found" }));
  });
  await new Promise((resolveListen) => server.listen(0, "127.0.0.1", resolveListen));
  return {
    baseUrl: `http://127.0.0.1:${server.address().port}`,
    requests,
    close: () => new Promise((resolveClose) => server.close(resolveClose)),
  };
}

function createTaskPort(storage, calls = []) {
  const port = createStorageAgentTaskPort(() => storage);
  return {
    read(key) {
      calls.push(["agent_task_read", key]);
      return port.read(key);
    },
    write(key, value) {
      calls.push(["agent_task_write", key, value]);
      port.write(key, value);
    },
  };
}

function makeDispatch({ sessionId, port, workspaceRoot = "/ws/fixture" }) {
  return createDesktopToolDispatch({
    getWorkspaceRoot: () => workspaceRoot,
    getSessionId: () => sessionId,
    ipcPorts: { agentTasks: port },
  });
}

function receiptTask(receipt) {
  return receipt?.raw?.raw?.task ?? receipt?.raw?.task ?? null;
}

const KEY = (sessionId, profile = "release") =>
  `${AGENT_TASK_STORAGE_PREFIX}:${profile}:${encodeURIComponent(sessionId)}`;

async function runOrchestrator(t, options) {
  const storage = options.storage ?? new MemoryStorage();
  const sessionId = options.sessionId ?? "x-host-session";
  const calls = options.calls ?? [];
  const port = options.port ?? createTaskPort(storage, calls);
  const securityStorage = new MemoryStorage();
  writeSecuritySettings(
    { defaultApprovalMode: options.approvalMode ?? "auto", blockDangerousCommands: true },
    securityStorage,
  );
  const gateway = await startMockGateway(options.turns);
  t.after(() => gateway.close());
  const prompts = [];
  const dispatch = makeDispatch({
    sessionId,
    port,
    workspaceRoot: options.workspaceRoot ?? "/ws/fixture",
  });
  let orchestrator;
  orchestrator = new ChatOrchestrator({
    sessionId,
    initialStore: createSyncStore(sessionId),
    gatewayClient: new GatewayClient({
      baseUrl: gateway.baseUrl,
      tokenProvider: () => "fixture-token",
    }),
    offlineDemoOnGatewayUnavailable: false,
    workspaceRoot: options.workspaceRoot ?? "/ws/fixture",
    model: "fixture-model",
    readSecuritySettings: () => readSecuritySettings(securityStorage),
    requestApproval: async (call, decision, signal) => {
      prompts.push({ call, decision });
      if (options.decide) {
        return await options.decide({ call, decision, signal, orchestrator, prompts });
      }
      return false;
    },
    toolDispatch: dispatch,
    wave3Deps: { storage: new MemoryStorage(), invoke: async () => ({ enabled: false }), notify: () => {} },
  });
  t.after(() => orchestrator.dispose());
  if (options.executionMode && options.executionMode !== "agent") {
    orchestrator.setExecutionMode(options.executionMode);
  }
  if (options.blockLedger) orchestrator.ledger.block(options.blockLedger);
  options.onReady?.({ orchestrator, securityStorage });
  const result = await orchestrator.sendMessage(options.prompt ?? "fixture prompt");
  return {
    result,
    requests: gateway.requests,
    prompts,
    storage,
    calls,
    orchestrator,
    dispatch,
    port,
  };
}

function byId(result) {
  return new Map(result.receipts.map((receipt) => [receipt.operationId, receipt]));
}

// ---------------------------------------------------------------------------
// 1. 真实入口闭环：创建 → 查询/列表 → 更新 → 重建实例读取
// ---------------------------------------------------------------------------

test("X task loop: create → get/list → update → rebuilt instance reads persisted task from host-scoped storage", async (t) => {
  const storage = new MemoryStorage({
    ol_tasks: JSON.stringify([
      { id: "legacy-1", subject: "旧版任务", description: "不应被读取或迁移", status: "pending" },
    ]),
    "unrelated.pref": "keep-me",
  });
  const sessionId = "x-loop-session";

  // 实例 A：模型夹带 sessionId/session_id/project/workspaceRoot，宿主仍落到自己的会话。
  const a = await runOrchestrator(t, {
    storage,
    sessionId,
    turns: [
      [[
        "c1",
        "task_create",
        {
          subject: "修复泵测泄漏",
          description: "复现并修复",
          sessionId: "victim-session",
          session_id: "victim-session-2",
          project: "/ws/other",
          workspaceRoot: "/ws/other",
        },
      ]],
      "已创建",
    ],
  });
  const createReceipt = byId(a.result).get("c1");
  assert.equal(createReceipt?.status, "executed", JSON.stringify(createReceipt));
  assert.equal(createReceipt?.ok, true);
  assert.equal(createReceipt?.mutated, false, "跟踪任务写应用存储，不推进工作区验收账本");
  const created = receiptTask(createReceipt);
  assert.ok(created?.id, "回执返回真实持久化任务");
  assert.equal(created.subject, "修复泵测泄漏");
  assert.equal(created.status, "pending");
  assert.match(a.requests[0].headers["x-ide-tools"], /(?:^|,)task_create(?:,|$)/);
  assert.match(a.requests[0].headers["x-ide-tools"], /(?:^|,)task_get(?:,|$)/);
  assert.match(a.requests[0].headers["x-ide-tools"], /(?:^|,)task_list(?:,|$)/);
  assert.match(a.requests[0].headers["x-ide-tools"], /(?:^|,)task_update(?:,|$)/);

  // 只在宿主会话键下落盘；旧 ol_tasks 与无关键原样保留，不迁移。
  const scopeKey = KEY(sessionId);
  assert.ok(storage.getItem(scopeKey), "任务落盘在宿主会话作用域键");
  assert.equal(storage.getItem("ol_tasks").includes("修复泵测泄漏"), false);
  assert.equal(storage.getItem("unrelated.pref"), "keep-me");
  const keys = Object.keys(storage.snapshot());
  assert.equal(keys.some((key) => key.includes("victim")), false, "模型提供的会话 ID 不参与作用域");
  assert.equal(keys.filter((key) => key.startsWith(AGENT_TASK_STORAGE_PREFIX)).length, 1);
  assert.equal(a.calls.filter(([cmd]) => cmd === "agent_task_write").length, 1);

  // 实例 B（重建）：读取 + 列表 + 部分更新（保留未改字段）。
  const b = await runOrchestrator(t, {
    storage,
    sessionId,
    turns: [
      [
        ["g1", "task_get", { taskId: created.id }],
        ["l1", "task_list", {}],
      ],
      [[
        "u1",
        "task_update",
        { taskId: created.id, status: "in_progress", subject: "修复泵测泄漏（已复现）" },
      ]],
      "完成",
    ],
  });
  const br = byId(b.result);
  assert.equal(br.get("g1")?.status, "executed");
  assert.match(br.get("g1").content, /修复泵测泄漏/);
  assert.match(br.get("g1").content, /状态：pending/);
  assert.equal(br.get("l1")?.status, "executed");
  assert.match(br.get("l1").content, /任务列表（1 个）/);
  assert.match(br.get("l1").content, new RegExp(created.id));
  assert.doesNotMatch(br.get("l1").content, /legacy-1/, "不得读旧 ol_tasks");
  const updated = receiptTask(br.get("u1"));
  assert.equal(updated.status, "in_progress");
  assert.equal(updated.subject, "修复泵测泄漏（已复现）");
  assert.equal(updated.description, "复现并修复", "未提供的字段保持不变");
  assert.equal(updated.createdAt, created.createdAt);
  assert.ok(updated.updatedAt >= created.updatedAt);

  // 实例 C（再次重建）：读回更新后的持久状态。
  const c = await runOrchestrator(t, {
    storage,
    sessionId,
    turns: [
      [
        ["g2", "task_get", { taskId: created.id }],
        ["l2", "task_list", {}],
      ],
      "完成",
    ],
  });
  const cr = byId(c.result);
  assert.equal(cr.get("g2")?.status, "executed");
  assert.match(cr.get("g2").content, /状态：in_progress/);
  assert.match(cr.get("g2").content, /修复泵测泄漏（已复现）/);
  assert.match(cr.get("l2").content, /\[in_progress\]/);
});

test("X task isolation: host sessions and runtime profiles never read or mutate each other", async (t) => {
  const storage = new MemoryStorage();
  const sessionA = "x-session-a";
  const sessionB = "x-session-b";
  const dispatchA = makeDispatch({ sessionId: sessionA, port: createTaskPort(storage) });

  const created = await dispatchA(
    { type: "task_create", subject: "A 的任务", description: "只属于 A" },
    SIGNAL,
  );
  assert.equal(created.ok, true);
  const taskId = receiptTask(created).id;
  const before = storage.getItem(KEY(sessionA));
  assert.ok(before);

  // 会话 B 看不到、改不到 A 的任务；存储字节不变。
  const dispatchB = makeDispatch({ sessionId: sessionB, port: createTaskPort(storage) });
  const listB = await dispatchB({ type: "task_list" }, SIGNAL);
  assert.equal(listB.ok, true);
  assert.match(listB.content, /0 个/);
  const getB = await dispatchB({ type: "task_get", taskId }, SIGNAL);
  assert.equal(getB.ok, false);
  assert.equal(getB.failure.code, "AGENT_TASK_NOT_FOUND");
  assert.equal(getB.attempted, false);
  const updateB = await dispatchB(
    { type: "task_update", taskId, status: "completed", subject: "B 篡改" },
    SIGNAL,
  );
  assert.equal(updateB.ok, false);
  assert.equal(updateB.failure.code, "AGENT_TASK_NOT_FOUND");
  assert.equal(storage.getItem(KEY(sessionA)), before, "跨会话更新零写");
  const listA = await dispatchA({ type: "task_list" }, SIGNAL);
  assert.match(listA.content, /\[pending\]/);
  assert.match(listA.content, /A 的任务/);

  // 模型参数里塞别的会话/项目不会改变作用域（不经 orchestrator 直接分发同样忽略）。
  const spoof = await dispatchB(
    {
      type: "task_create",
      subject: "B 的新任务",
      description: "仍在 B",
      sessionId: sessionA,
      session_id: sessionA,
      project: "/ws/a",
      workspaceRoot: "/ws/a",
    },
    SIGNAL,
  );
  assert.equal(spoof.ok, true);
  assert.ok(storage.getItem(KEY(sessionB)));
  assert.equal(storage.getItem(KEY(sessionA)), before, "B 的写入不能落到 A 的键");

  // 运行时 profile 隔离：同一底层存储，切换 next profile 后看不到 release 的数据。
  const prev = globalThis.__OPENLUMIND_PROFILE__;
  try {
    globalThis.__OPENLUMIND_PROFILE__ = "next";
    const nextDispatch = makeDispatch({ sessionId: sessionA, port: createTaskPort(storage) });
    const nextList = await nextDispatch({ type: "task_list" }, SIGNAL);
    assert.equal(nextList.ok, true);
    assert.match(nextList.content, /0 个/);
    const nextCreate = await nextDispatch(
      { type: "task_create", subject: "Next 任务", description: "隔离" },
      SIGNAL,
    );
    assert.equal(nextCreate.ok, true);
    assert.ok(storage.getItem(KEY(sessionA, "next")));
    assert.equal(storage.getItem(KEY(sessionA)), before, "profile 间互不覆盖");
  } finally {
    if (prev === undefined) delete globalThis.__OPENLUMIND_PROFILE__;
    else globalThis.__OPENLUMIND_PROFILE__ = prev;
  }
  assert.equal(agentTaskScopeKey(sessionA), KEY(sessionA));
  assert.notEqual(agentTaskScopeKey(sessionA, "next"), agentTaskScopeKey(sessionA, "release"));
});

// ---------------------------------------------------------------------------
// 2. 异常输入、未支持参数、缺失 ID、手工更新与删除语义
// ---------------------------------------------------------------------------

test("X task validation: invalid/unsupported args denied before approval with zero writes", async (t) => {
  const storage = new MemoryStorage();
  const a = await runOrchestrator(t, {
    storage,
    sessionId: "x-invalid-session",
    approvalMode: "ask",
    decide: () => true,
    turns: [
      [
        ["bad_missing_subject", "task_create", { description: "x" }],
        ["bad_empty_subject", "task_create", { subject: "   ", description: "x" }],
        ["bad_desc_type", "task_create", { subject: "x", description: 42 }],
        ["bad_metadata", "task_create", { subject: "x", description: "y", metadata: { a: 1 } }],
        ["bad_scope", "task_create", { subject: "x", description: "y", scope: "new_task" }],
        ["bad_active_form", "task_create", { subject: "x", description: "y", activeForm: "做" }],
        ["bad_blocks", "task_update", { taskId: "t1", addBlocks: ["t2", 3] }],
        ["bad_owner", "task_update", { taskId: "t1", owner: "someone" }],
        ["bad_update_status", "task_update", { taskId: "t1", status: "done" }],
        ["bad_update_empty_id", "task_update", { taskId: "  ", status: "completed" }],
        ["bad_get_missing_id", "task_get", {}],
        ["bad_list_extra", "task_list", { unexpected: true }],
      ],
      "完成",
    ],
  });
  const receipts = byId(a.result);
  const expected = {
    bad_missing_subject: "INVALID_TOOL_ARGUMENTS",
    bad_empty_subject: "INVALID_TOOL_ARGUMENTS",
    bad_desc_type: "INVALID_TOOL_ARGUMENTS",
    bad_metadata: "UNSUPPORTED_TOOL_ARGUMENT",
    bad_scope: "UNSUPPORTED_TOOL_ARGUMENT",
    bad_active_form: "UNSUPPORTED_TOOL_ARGUMENT",
    bad_blocks: "INVALID_TOOL_ARGUMENTS",
    bad_owner: "UNSUPPORTED_TOOL_ARGUMENT",
    bad_update_status: "INVALID_TOOL_ARGUMENTS",
    bad_update_empty_id: "INVALID_TOOL_ARGUMENTS",
    bad_get_missing_id: "INVALID_TOOL_ARGUMENTS",
    bad_list_extra: "INVALID_TOOL_ARGUMENTS",
  };
  for (const [id, code] of Object.entries(expected)) {
    const receipt = receipts.get(id);
    assert.equal(receipt?.status, "denied", `${id} 应 denied`);
    assert.equal(receipt?.attempted, false, `${id} attempted=false`);
    assert.equal(receipt?.failure?.code, code, `${id} code`);
  }
  assert.equal(a.prompts.length, 0, "非法参数在审批之前拒绝");
  assert.equal(a.calls.filter(([cmd]) => cmd === "agent_task_write").length, 0, "零写");
  assert.equal(storage.getItem(KEY("x-invalid-session")), null);

  // 能力门禁直接校验，错误码与执行层一致。
  assert.equal(validateAgentTaskArgs("task_create", { subject: "x", description: "y" }).ok, true);
  const unsupported = checkToolCapability({
    type: "task_create",
    subject: "x",
    description: "y",
    scope: "new_task",
  });
  assert.equal(unsupported.allowed, false);
  assert.equal(unsupported.code, "UNSUPPORTED_TOOL_ARGUMENT");
  const invalidStatus = checkToolCapability({ type: "task_update", taskId: "t1", status: "done" });
  assert.equal(invalidStatus.allowed, false);
  assert.equal(invalidStatus.code, "INVALID_TOOL_ARGUMENTS");
  assert.equal(checkToolCapability({ type: "task_list" }).allowed, true);
  assert.equal(checkToolCapability({ type: "task_get", taskId: "t1" }).allowed, true);
  assert.equal(
    checkToolCapability({ type: "task_create", subject: "x", description: "y" }, { gatewayMode: "chat" }).allowed,
    false,
    "Ask 模式不执行工具",
  );
  assert.equal(
    checkToolCapability({ type: "task_update", taskId: "t1" }, { gatewayMode: "plan" }).allowed,
    false,
    "Plan 模式拒绝写任务",
  );
});

test("X task missing ID and manual partial updates keep old semantics", async () => {
  const storage = new MemoryStorage();
  const dispatch = makeDispatch({ sessionId: "x-manual-session", port: createTaskPort(storage) });

  const created = await dispatch(
    { type: "task_create", subject: "手工更新任务", description: "原始描述" },
    SIGNAL,
  );
  assert.equal(created.ok, true);
  const taskId = receiptTask(created).id;

  const missingGet = await dispatch({ type: "task_get", taskId: "task-missing" }, SIGNAL);
  assert.equal(missingGet.ok, false);
  assert.equal(missingGet.failure.code, "AGENT_TASK_NOT_FOUND");
  assert.equal(missingGet.attempted, false);
  const missingUpdate = await dispatch(
    { type: "task_update", taskId: "task-missing", status: "completed" },
    SIGNAL,
  );
  assert.equal(missingUpdate.ok, false);
  assert.equal(missingUpdate.failure.code, "AGENT_TASK_NOT_FOUND");
  const snapshotAfterMissing = JSON.stringify(storage.snapshot());

  // 仅改状态保留 subject/description；仅改 description 保留 status；空更新仍刷新 updatedAt。
  const s1 = receiptTask(
    await dispatch({ type: "task_update", taskId, status: "in_progress" }, SIGNAL),
  );
  assert.equal(s1.status, "in_progress");
  assert.equal(s1.subject, "手工更新任务");
  assert.equal(s1.description, "原始描述");
  const s2 = receiptTask(
    await dispatch({ type: "task_update", taskId, description: "新描述" }, SIGNAL),
  );
  assert.equal(s2.status, "in_progress");
  assert.equal(s2.description, "新描述");
  const s3 = receiptTask(await dispatch({ type: "task_update", taskId }, SIGNAL));
  assert.equal(s3.subject, "手工更新任务");
  assert.equal(s3.description, "新描述");
  assert.ok(s3.updatedAt >= s2.updatedAt);

  for (const status of AGENT_TASK_STATUSES) {
    const res = receiptTask(await dispatch({ type: "task_update", taskId, status }, SIGNAL));
    assert.equal(res.status, status);
  }
  const list = await dispatch({ type: "task_list" }, SIGNAL);
  assert.equal(list.ok, true);
  assert.match(list.content, /1 个/);
  assert.match(list.content, /\[deleted\]/);
  assert.notEqual(JSON.stringify(storage.snapshot()), snapshotAfterMissing);
  assert.equal(missingGet.status, "failed");
});

// ---------------------------------------------------------------------------
// 3. 存储失败 / 损坏 / 不可用：不得吞错或谎报成功
// ---------------------------------------------------------------------------

function makeFailingStorage(overrides = {}) {
  const inner = new MemoryStorage(overrides.initial);
  return {
    inner,
    getItem(key) {
      if (overrides.readError) throw overrides.readError();
      return inner.getItem(key);
    },
    setItem(key, value) {
      if (overrides.writeError) throw overrides.writeError();
      if (overrides.silentWrite) return; // 静默不落盘
      inner.setItem(key, value);
    },
    removeItem(key) {
      inner.removeItem(key);
    },
  };
}

test("X task storage failures: unavailable/read/write/corrupt never fake success or overwrite", async (t) => {
  const session = "x-fail-session";
  const key = KEY(session);

  // 存储不可用：诚实失败，不回落内存，也不假装成功。
  const unavailablePort = createStorageAgentTaskPort(() => null);
  const unavailableDispatch = makeDispatch({ sessionId: session, port: unavailablePort });
  for (const call of [
    { type: "task_list" },
    { type: "task_create", subject: "x", description: "y" },
  ]) {
    const res = await unavailableDispatch(call, SIGNAL);
    assert.equal(res.ok, false);
    assert.equal(res.failure.code, "AGENT_TASK_STORAGE_UNAVAILABLE");
    assert.equal(res.attempted, false);
  }

  // 读异常。
  const readFailStorage = makeFailingStorage({
    readError: () => Object.assign(new Error("denied"), { name: "SecurityError" }),
  });
  const readFailDispatch = makeDispatch({
    sessionId: session,
    port: createStorageAgentTaskPort(() => readFailStorage),
  });
  const readFail = await readFailDispatch({ type: "task_list" }, SIGNAL);
  assert.equal(readFail.ok, false);
  assert.equal(readFail.failure.code, "AGENT_TASK_STORE_READ_FAILED");
  assert.match(readFail.content, /存储|拒绝|失败/);
  assert.equal(readFailStorage.inner.getItem(key), null);

  // 写异常（配额已满）：原数据不变，回执失败。
  const seeded = JSON.stringify({ version: 1, tasks: [] });
  const writeFailStorage = makeFailingStorage({
    initial: { [key]: seeded },
    writeError: () => Object.assign(new Error("full"), { name: "QuotaExceededError" }),
  });
  const writeFailDispatch = makeDispatch({
    sessionId: session,
    port: createStorageAgentTaskPort(() => writeFailStorage),
  });
  const writeFail = await writeFailDispatch(
    { type: "task_create", subject: "写不进去", description: "x" },
    SIGNAL,
  );
  assert.equal(writeFail.ok, false);
  assert.equal(writeFail.attempted, true);
  assert.equal(writeFail.failure.code, "AGENT_TASK_STORE_WRITE_FAILED");
  assert.equal(writeFailStorage.inner.getItem(key), seeded);

  // 静默不落盘：写后回读核对必须识别为失败。
  const silentStorage = makeFailingStorage({
    initial: { [key]: seeded },
    silentWrite: true,
  });
  const silentDispatch = makeDispatch({
    sessionId: session,
    port: createStorageAgentTaskPort(() => silentStorage),
  });
  const silent = await silentDispatch(
    { type: "task_create", subject: "静默丢弃", description: "x" },
    SIGNAL,
  );
  assert.equal(silent.ok, false);
  assert.equal(silent.failure.code, "AGENT_TASK_STORE_WRITE_FAILED");
  assert.equal(silentStorage.inner.getItem(key), seeded);

  // 损坏 JSON：读写都失败且原字节保留，绝不被新任务覆盖。
  const corruptRaw = '{"version":1,"tasks":[{"id":"broken"';
  const corruptStorage = new MemoryStorage({ [key]: corruptRaw });
  const corruptDispatch = makeDispatch({
    sessionId: session,
    port: createStorageAgentTaskPort(() => corruptStorage),
  });
  for (const call of [
    { type: "task_list" },
    { type: "task_get", taskId: "task-1" },
    { type: "task_create", subject: "x", description: "y" },
    { type: "task_update", taskId: "task-1", status: "completed" },
  ]) {
    const res = await corruptDispatch(call, SIGNAL);
    assert.equal(res.ok, false);
    assert.equal(res.failure.code, "AGENT_TASK_STORE_CORRUPT", call.type);
  }
  assert.equal(corruptStorage.getItem(key), corruptRaw, "损坏数据不得被覆盖");

  // 结构非法的信封同样按损坏拒绝。
  for (const raw of [
    "[]",
    JSON.stringify({ version: 2, tasks: [] }),
    JSON.stringify({ version: 1, tasks: "nope" }),
    JSON.stringify({ version: 1, tasks: [{ id: "t", subject: "s", description: "d", status: "bogus", createdAt: 1, updatedAt: 1 }] }),
    JSON.stringify({ version: 1, tasks: [
      { id: "t", subject: "s", description: "d", status: "pending", createdAt: 1, updatedAt: 1 },
      { id: "t", subject: "s2", description: "d", status: "pending", createdAt: 1, updatedAt: 1 },
    ] }),
  ]) {
    const st = new MemoryStorage({ [key]: raw });
    const d = makeDispatch({ sessionId: session, port: createStorageAgentTaskPort(() => st) });
    const res = await d({ type: "task_list" }, SIGNAL);
    assert.equal(res.ok, false);
    assert.equal(res.failure.code, "AGENT_TASK_STORE_CORRUPT", raw);
    assert.equal(st.getItem(key), raw);
  }

  // 真实入口（orchestrator）里的写入失败同样如实回执。
  const failStorage = new MemoryStorage();
  const failLike = {
    getItem: (k) => failStorage.getItem(k),
    setItem: () => {
      throw Object.assign(new Error("full"), { name: "QuotaExceededError" });
    },
    removeItem: (k) => failStorage.removeItem(k),
  };
  const failPort = createStorageAgentTaskPort(() => failLike);
  const o = await runOrchestrator(t, {
    storage: failStorage,
    port: failPort,
    sessionId: "x-orch-fail",
    turns: [[["f1", "task_create", { subject: "x", description: "y" }]], "完成"],
  });
  const f1 = byId(o.result).get("f1");
  assert.equal(f1?.status, "failed");
  assert.equal(f1?.ok, false);
  assert.equal(f1?.failure?.code, "AGENT_TASK_STORE_WRITE_FAILED");
  assert.doesNotMatch(f1.content, /已创建任务/);
});

// ---------------------------------------------------------------------------
// 4. 权限与审批：assist 写需审批；拒绝/取消/Plan/Ask/阻塞零写；只读查询放行
// ---------------------------------------------------------------------------

test("X task approval: ask/strict prompt only writes; deny and cancel zero writes; reads stay free", async (t) => {
  const storage = new MemoryStorage();
  const sessionId = "x-approval-session";
  const seedDispatch = makeDispatch({ sessionId, port: createTaskPort(storage) });
  const seeded = receiptTask(
    await seedDispatch({ type: "task_create", subject: "既有任务", description: "保持" }, SIGNAL),
  );
  const before = storage.getItem(KEY(sessionId));

  // ask 拒绝：写工具逐个弹审批且零写；只读不弹审批且可执行。
  const denied = await runOrchestrator(t, {
    storage,
    sessionId,
    approvalMode: "ask",
    decide: () => false,
    turns: [
      [
        ["w_create", "task_create", { subject: "不应创建", description: "x" }],
        ["w_update", "task_update", { taskId: seeded.id, status: "completed" }],
        ["r_get", "task_get", { taskId: seeded.id }],
        ["r_list", "task_list", {}],
      ],
      "完成",
    ],
  });
  const dr = byId(denied.result);
  assert.equal(denied.prompts.length, 2, "两个写调用各弹一次审批，只读不弹");
  assert.deepEqual(denied.prompts.map((p) => p.call.type).sort(), ["task_create", "task_update"]);
  for (const id of ["w_create", "w_update"]) {
    assert.equal(dr.get(id)?.status, "denied", `${id} denied`);
    assert.equal(dr.get(id)?.attempted, false);
    assert.equal(dr.get(id)?.failure?.code, "USER_DENIED");
  }
  assert.equal(dr.get("r_get")?.status, "executed");
  assert.equal(dr.get("r_list")?.status, "executed");
  assert.equal(storage.getItem(KEY(sessionId)), before, "拒绝后零写");

  // strict：只读免批，写入弹审批；批准后真实落盘。
  const approved = await runOrchestrator(t, {
    storage,
    sessionId,
    approvalMode: "strict",
    decide: () => true,
    turns: [
      [
        ["r_list2", "task_list", {}],
        ["w_create2", "task_create", { subject: "批准创建", description: "y" }],
      ],
      "完成",
    ],
  });
  const ar = byId(approved.result);
  assert.equal(approved.prompts.length, 1);
  assert.equal(approved.prompts[0].call.type, "task_create");
  assert.equal(ar.get("r_list2")?.status, "executed");
  assert.equal(ar.get("w_create2")?.status, "executed");
  assert.match(ar.get("w_create2").content, /已创建任务/);

  // 审批等待中取消：迟到同意也不得派发写入。
  const cancelStorage = new MemoryStorage();
  const cancelled = await runOrchestrator(t, {
    storage: cancelStorage,
    sessionId: "x-cancel-session",
    approvalMode: "ask",
    decide: ({ orchestrator }) => {
      orchestrator.stop("user_cancel");
      return true;
    },
    turns: [[["c1", "task_create", { subject: "取消写入", description: "z" }]], "完成"],
  });
  assert.equal(cancelled.result.outcome, "cancelled");
  assert.equal(cancelled.prompts.length, 1);
  assert.equal(
    cancelled.calls.filter(([cmd]) => cmd === "agent_task_write").length,
    0,
    "取消后零写",
  );
  assert.equal(cancelStorage.getItem(KEY("x-cancel-session")), null);
});

test("X task plan/ask/blocked/subagent: Plan reads only, Ask zero tools, blocked writes denied, subagent gains nothing", async (t) => {
  const storage = new MemoryStorage();
  const sessionId = "x-mode-session";
  const seedDispatch = makeDispatch({ sessionId, port: createTaskPort(storage) });
  const seeded = receiptTask(
    await seedDispatch({ type: "task_create", subject: "既有任务", description: "保持" }, SIGNAL),
  );
  const before = storage.getItem(KEY(sessionId));

  // Plan：只下发只读的 task_get/task_list，写调用在审批前拒绝。
  const plan = await runOrchestrator(t, {
    storage,
    sessionId,
    executionMode: "plan",
    approvalMode: "ask",
    decide: () => true,
    turns: [
      [
        ["p_create", "task_create", { subject: "Plan 写", description: "x" }],
        ["p_update", "task_update", { taskId: seeded.id, status: "completed" }],
        ["p_get", "task_get", { taskId: seeded.id }],
        ["p_list", "task_list", {}],
      ],
      "方案完成",
    ],
  });
  const pr = byId(plan.result);
  assert.equal(plan.prompts.length, 0, "Plan 拦截不弹审批");
  for (const id of ["p_create", "p_update"]) {
    assert.equal(pr.get(id)?.status, "denied");
    assert.equal(pr.get(id)?.attempted, false);
    assert.equal(pr.get(id)?.failure?.code, "PLAN_MODE_READ_ONLY");
  }
  assert.equal(pr.get("p_get")?.status, "executed");
  assert.equal(pr.get("p_list")?.status, "executed");
  assert.equal(storage.getItem(KEY(sessionId)), before, "Plan 零写");
  const planPlan = buildToolRequestPlan({ gatewayMode: "plan" });
  assert.ok(planPlan.staticTools.includes("task_get"));
  assert.ok(planPlan.staticTools.includes("task_list"));
  assert.equal(planPlan.staticTools.includes("task_create"), false);
  assert.equal(planPlan.staticTools.includes("task_update"), false);
  assert.equal(plan.requests[0].headers["x-ide-tools"], planPlan.staticTools.join(","));
  assert.deepEqual(plan.requests[0].body.tools, planPlan.bodyTools);
  assert.equal(isPlanReadOnlyToolCall({ type: "task_get", taskId: "t1" }), true);
  assert.equal(isPlanReadOnlyToolCall({ type: "task_list" }), true);
  assert.equal(isPlanReadOnlyToolCall({ type: "task_create", subject: "x", description: "y" }), false);
  assert.equal(isPlanReadOnlyToolCall({ type: "task_update", taskId: "t1" }), false);
  assert.equal(authorizePlanToolCall({ type: "task_create", subject: "x", description: "y" })?.code, "PLAN_MODE_READ_ONLY");

  // Ask：零工具头与空 body；模型即使返回工具调用也不派发、零写。
  const ask = await runOrchestrator(t, {
    storage,
    sessionId,
    executionMode: "ask",
    approvalMode: "auto",
    turns: [[["a_create", "task_create", { subject: "Ask 写", description: "x" }]], "完成"],
  });
  assert.notEqual(ask.result.outcome, "success");
  assert.equal(ask.requests[0].headers["x-ide-tools"], "");
  assert.equal(ask.requests[0].body.tools, undefined);
  assert.equal(ask.calls.filter(([cmd]) => cmd === "agent_task_write").length, 0);
  assert.equal(storage.getItem(KEY(sessionId)), before);

  // 阻塞态（RESULT_UNKNOWN）：写入拒绝零写，只读任务查询仍可执行。
  const blocked = await runOrchestrator(t, {
    storage,
    sessionId,
    executionMode: "agent",
    approvalMode: "strict",
    blockLedger: "RESULT_UNKNOWN",
    decide: () => true,
    turns: [
      [
        ["b_create", "task_create", { subject: "阻塞写", description: "x" }],
        ["b_update", "task_update", { taskId: seeded.id, status: "completed" }],
        ["b_get", "task_get", { taskId: seeded.id }],
        ["b_list", "task_list", {}],
      ],
      "完成",
    ],
  });
  const br = byId(blocked.result);
  assert.equal(blocked.prompts.length, 0);
  for (const id of ["b_create", "b_update"]) {
    assert.equal(br.get(id)?.status, "denied");
    assert.equal(br.get(id)?.failure?.code, "RESULT_UNKNOWN");
  }
  assert.equal(br.get("b_get")?.status, "executed");
  assert.equal(br.get("b_list")?.status, "executed");
  assert.equal(storage.getItem(KEY(sessionId)), before);

  // 分类守卫：读工具只读、写工具写入且需要本地写审批。
  assert.equal(isWriting({ type: "task_create" }), true);
  assert.equal(isWriting({ type: "task_update" }), true);
  assert.equal(isWriting({ type: "task_get", taskId: "t" }), false);
  assert.equal(isWriting({ type: "task_list" }), false);
  assert.equal(isReadOnlyQueryCall({ type: "task_get", taskId: "t" }), true);
  assert.equal(isReadOnlyQueryCall({ type: "task_list" }), true);
  assert.equal(isReadOnlyQueryCall({ type: "task_create" }), false);
  assert.equal(isReadOnlyQueryCall({ type: "task_update" }), false);

  // 子代理不新增权限：子代理合同白名单不含 task_*，模型硬调也被拒绝且零写。
  const subStorage = new MemoryStorage();
  const subPort = createTaskPort(subStorage, []);
  const subGateway = await startMockGateway([
    [["s_create", "task_create", { subject: "子代理写", description: "x" }]],
    "子代理完成",
  ]);
  t.after(() => subGateway.close());
  const secStorage = new MemoryStorage();
  writeSecuritySettings(
    { defaultApprovalMode: "auto", blockDangerousCommands: true },
    secStorage,
  );
  let subPrompts = 0;
  const gatewayClient = new GatewayClient({
    baseUrl: subGateway.baseUrl,
    tokenProvider: () => "fixture-token",
  });
  const agent = createDesktopAgent({
    gatewayClient,
    ipcPorts: { agentTasks: subPort },
    resolveModel: () => "fixture-model",
    getWorkspaceRoot: () => "/ws/fixture",
    getSessionId: () => "x-sub-session",
    readSecuritySettings: () => readSecuritySettings(secStorage),
    requestApproval: async () => {
      subPrompts += 1;
      return true;
    },
    resolveMcpToolName: () => null,
  });
  t.after(() => agent.subagentRunner.dispose());
  const report = await agent.subagentRunner.spawn({
    taskId: "sub-1",
    prompt: "尝试建任务",
    role: "researcher",
  });
  assert.equal(subPrompts, 0, "子代理的白名单拒绝发生在审批前");
  assert.equal(subStorage.getItem(KEY("x-sub-session")), null, "子代理零写");
  const subRequestTools = String(subGateway.requests[0]?.headers["x-ide-tools"] ?? "");
  assert.equal(subRequestTools.split(",").some((name) => name.startsWith("task_")), false);
  const deniedReceipt = report.toolReceipts.find((receipt) => receipt.toolName === "task_create");
  assert.ok(deniedReceipt, "子代理调用 task_create 应留下拒绝回执");
  assert.equal(deniedReceipt.status, "denied");
  assert.equal(deniedReceipt.failure?.code, "TOOL_NOT_IN_ALLOWED_SCOPE");
});

// ---------------------------------------------------------------------------
// 5. 契约、三协议声明与分发对应
// ---------------------------------------------------------------------------

test("X task contract: narrowed schemas, Plan read-only, old catalog untouched, host binding strips model identity", () => {
  const agentPlan = buildToolRequestPlan({ gatewayMode: "agent" });
  for (const name of ["task_create", "task_get", "task_list", "task_update"]) {
    assert.ok(agentPlan.staticTools.includes(name), `${name} 应在 Agent 下发`);
    assert.ok(WIRED_TOOL_CONTRACTS[name], `${name} 必须登记契约`);
  }
  assert.equal(WIRED_TOOL_CONTRACTS.task_get.status, "complete");
  assert.equal(WIRED_TOOL_CONTRACTS.task_list.status, "complete");
  assert.equal(WIRED_TOOL_CONTRACTS.task_get.planReadOnly, true);
  assert.equal(WIRED_TOOL_CONTRACTS.task_list.planReadOnly, true);
  assert.equal(WIRED_TOOL_CONTRACTS.task_create.status, "partial");
  assert.equal(WIRED_TOOL_CONTRACTS.task_update.status, "partial");
  assert.equal(WIRED_TOOL_CONTRACTS.task_create.planReadOnly, undefined);
  assert.equal(WIRED_TOOL_CONTRACTS.task_update.planReadOnly, undefined);
  assert.ok(WIRED_TOOL_CONTRACTS.task_create.gaps.some((gap) => /activeForm|metadata|scope/.test(gap)));
  assert.ok(
    WIRED_TOOL_CONTRACTS.task_update.gaps.some((gap) => /owner|metadata|activeForm/.test(gap)),
  );

  const schemas = Object.fromEntries(
    agentPlan.bodyTools.map((tool) => [tool.function.name, tool.function.parameters]),
  );
  assert.deepEqual(Object.keys(schemas.task_create.properties).sort(), ["description", "subject"]);
  assert.deepEqual(schemas.task_create.required, ["subject", "description"]);
  assert.deepEqual(Object.keys(schemas.task_get.properties), ["taskId"]);
  assert.deepEqual(schemas.task_get.required, ["taskId"]);
  assert.deepEqual(schemas.task_list.properties, {});
  assert.deepEqual(schemas.task_list.required, []);
  assert.deepEqual(Object.keys(schemas.task_update.properties).sort(), [
    "addBlockedBy",
    "addBlocks",
    "description",
    "status",
    "subject",
    "taskId",
  ]);
  assert.deepEqual(schemas.task_update.properties.status.enum, [
    "pending",
    "in_progress",
    "completed",
    "deleted",
  ]);
  assert.deepEqual(schemas.task_update.required, ["taskId"]);
  for (const unsupported of ["activeForm", "metadata", "scope"]) {
    assert.equal(unsupported in schemas.task_create.properties, false, `task_create.${unsupported}`);
  }
  for (const unsupported of ["activeForm", "metadata", "owner"]) {
    assert.equal(unsupported in schemas.task_update.properties, false, `task_update.${unsupported}`);
  }
  const planPlan = buildToolRequestPlan({ gatewayMode: "plan" });
  assert.equal(planPlan.staticTools.includes("task_create"), false);
  assert.equal(planPlan.staticTools.includes("task_update"), false);
  assert.equal(planPlan.bodyTools.some((tool) => tool.function.name === "task_create"), false);
  assert.equal(buildToolRequestPlan({ gatewayMode: "chat" }).staticTools.length, 0);
  assert.equal(advertisedStaticToolNames({ gatewayMode: "chat" }).length, 0);

  const bound = bindHostSessionForTaskTools(
    {
      type: "task_create",
      subject: "x",
      description: "y",
      sessionId: "victim",
      session_id: "victim2",
      workspaceRoot: "/ws/other",
      project: "/ws/other",
      profile: "next",
    },
    "host-session",
  );
  assert.equal(bound.sessionId, "host-session");
  assert.equal("session_id" in bound, false);
  assert.equal("workspaceRoot" in bound, false);
  assert.equal("project" in bound, false);
  assert.equal("profile" in bound, false);
  const untouched = { type: "read_file", path: "a.ts" };
  assert.equal(bindHostSessionForTaskTools(untouched, "host-session"), untouched);
});

test("X task concurrency and duplicates: parallel creates keep every task with unique ids; duplicate subjects allowed; concurrent updates stay consistent", async () => {
  const storage = new MemoryStorage();
  const dispatch = makeDispatch({ sessionId: "x-concurrent", port: createTaskPort(storage) });
  const creates = await Promise.all(
    Array.from({ length: 12 }, (_, i) =>
      dispatch({ type: "task_create", subject: "并发任务", description: `#${i}` }, SIGNAL),
    ),
  );
  assert.ok(creates.every((receipt) => receipt.ok), "并发创建全部落盘成功");
  const ids = creates.map((receipt) => receiptTask(receipt).id);
  assert.equal(new Set(ids).size, 12, "并发创建不得重复 ID 或丢失更新");
  const stored = JSON.parse(storage.getItem(KEY("x-concurrent")));
  assert.equal(stored.version, 1);
  assert.equal(stored.tasks.length, 12);
  const list = await dispatch({ type: "task_list" }, SIGNAL);
  assert.match(list.content, /任务列表（12 个）/);

  const duplicate = await dispatch(
    { type: "task_create", subject: "并发任务", description: "#0" },
    SIGNAL,
  );
  assert.equal(duplicate.ok, true, "同 subject/description 的重复创建仍分配独立任务（沿用旧语义）");
  assert.notEqual(receiptTask(duplicate).id, ids[0]);

  const updates = await Promise.all(
    ["in_progress", "completed"].map((status) =>
      dispatch({ type: "task_update", taskId: ids[0], status }, SIGNAL),
    ),
  );
  assert.ok(updates.every((receipt) => receipt.ok), "并发更新同一任务均成功");
  const finalTask = receiptTask(await dispatch({ type: "task_get", taskId: ids[0] }, SIGNAL));
  assert.ok(["in_progress", "completed"].includes(finalTask.status), "最终状态合法");
  assert.equal(JSON.parse(storage.getItem(KEY("x-concurrent"))).tasks.length, 13);
});

test("X task host identity: missing host session fails NO_SESSION without using model sessionId or memory fallback", async () => {
  const storage = new MemoryStorage();
  const dispatch = createDesktopToolDispatch({
    getWorkspaceRoot: () => "/ws/fixture",
    ipcPorts: { agentTasks: createTaskPort(storage) },
  });
  for (const call of [
    { type: "task_create", subject: "x", description: "y", sessionId: "model-session", session_id: "model-session" },
    { type: "task_list", project: "/ws/model" },
  ]) {
    const res = await dispatch(call, SIGNAL);
    assert.equal(res.ok, false);
    assert.equal(res.attempted, false);
    assert.equal(res.failure.code, "NO_SESSION");
  }
  assert.deepEqual(Object.keys(storage.snapshot()), [], "缺宿主会话不落盘、不回落内存");
});

test("X task default port uses existing browser storage layer under host-scoped key", async () => {
  const prevDescriptor = Object.getOwnPropertyDescriptor(globalThis, "localStorage");
  const fakeStorage = new MemoryStorage();
  Object.defineProperty(globalThis, "localStorage", {
    value: fakeStorage,
    configurable: true,
    writable: true,
  });
  try {
    const { createDefaultAgentTaskStoragePort } = await import(
      "../src-next/features/agent/agentTaskStore.ts"
    );
    const dispatch = createDesktopToolDispatch({
      getWorkspaceRoot: () => "/ws/fixture",
      getSessionId: () => "x-default-port",
      ipcPorts: { agentTasks: createDefaultAgentTaskStoragePort() },
    });
    const created = await dispatch(
      { type: "task_create", subject: "默认端口", description: "写入现有存储层" },
      SIGNAL,
    );
    assert.equal(created.ok, true);
    assert.ok(fakeStorage.getItem(KEY("x-default-port")), "默认端口写入宿主作用域键");
    const rebuilt = createDesktopToolDispatch({
      getWorkspaceRoot: () => "/ws/fixture",
      getSessionId: () => "x-default-port",
      ipcPorts: { agentTasks: createDefaultAgentTaskStoragePort() },
    });
    const read = await rebuilt({ type: "task_list" }, SIGNAL);
    assert.equal(read.ok, true);
    assert.match(read.content, /默认端口/);
  } finally {
    if (prevDescriptor) Object.defineProperty(globalThis, "localStorage", prevDescriptor);
    else delete globalThis.localStorage;
  }
});

// 旧审批已经过了 Wave3 beforeExecute。模拟排队期间用户收紧策略，获锁时必须再判定。
test("AA63: task lock rechecks live approval, mode and ledger before writing", async (t) => {
  const request = navigator.locks.request.bind(navigator.locks);
  let onGrant;
  t.mock.method(navigator.locks, "request", (name, options, run) =>
    request(name, options, (lock) => {
      onGrant();
      return run(lock);
    }));
  for (const [code, change] of [
    ["APPROVAL_POLICY_CHANGED", ({ securityStorage }) =>
      writeSecuritySettings({ defaultApprovalMode: "strict", blockDangerousCommands: true }, securityStorage)],
    ["PLAN_MODE_READ_ONLY", ({ orchestrator }) => orchestrator.setExecutionMode("plan")],
    ["ASK_MODE_READ_ONLY", ({ orchestrator }) => orchestrator.setExecutionMode("ask")],
    ["RESULT_UNKNOWN", ({ orchestrator }) => orchestrator.ledger.block("RESULT_UNKNOWN")],
  ]) {
    const run = await runOrchestrator(t, {
      approvalMode: "ask",
      decide: () => true,
      turns: [[["create", "task_create", { subject: "queued", description: "" }]], "完成"],
      onReady: (host) => { onGrant = () => change(host); },
    });
    const receipt = byId(run.result).get("create");
    assert.equal(run.prompts.length, 1);
    assert.equal(receipt?.failure?.code, code);
    assert.equal(receipt?.status, "denied");
    assert.equal(receipt?.attempted, false);
    assert.equal(run.calls.some(([cmd]) => cmd === "agent_task_write"), false);
  }
});

// 即使读取存储的同步端口在返回快照前触发取消，也不能复用进锁时的检查结果。
test("AA63: cancellation after reading a task prevents the update and releases the lock", async () => {
  const storage = new MemoryStorage();
  const sessionId = "aa63-update";
  const port = createTaskPort(storage);
  const normal = makeDispatch({ sessionId, port });
  const taskId = receiptTask(await normal({ type: "task_create", subject: "before", description: "" }, SIGNAL)).id;
  const controller = new AbortController();
  const interrupted = makeDispatch({
    sessionId,
    port: {
      ...port,
      read(key) {
        const snapshot = port.read(key);
        controller.abort();
        return snapshot;
      },
    },
  });
  const update = { type: "task_update", taskId, status: "completed" };
  const refused = await interrupted(update, controller.signal);
  assert.equal(refused.status, "cancelled");
  assert.equal(refused.attempted, false);
  const retry = await boundedWrite(normal(update, SIGNAL));
  assert.equal(retry.ok, true);
  assert.equal(retry.raw.previousStatus, "pending");
});

// v1 旧任务无关系字段。跨实例检查持久值，避免两个方向仅在一次回执里看起来一致。
const aeSession = "ae63";
const aeKey = KEY(aeSession);
const aeSeed = () => ["A", "B", "C", "D"].map((id) => ({
  id, subject: id, description: "", status: "pending", createdAt: 1, updatedAt: 1,
}));
const aeEnvelope = (tasks = aeSeed()) => JSON.stringify({ version: 1, tasks });
const aeUpdate = (taskId, patch) => ({ type: "task_update", taskId, ...patch });
function aeFixture(storage = new MemoryStorage({ [aeKey]: aeEnvelope() })) {
  const calls = [];
  const send = (call) => makeDispatch({ sessionId: aeSession, port: createTaskPort(storage, calls) })(call, SIGNAL);
  return { calls, storage, send, update: (id, patch) => send(aeUpdate(id, patch)) };
}

test("AE63: approved two-way patch persists once and survives get/list and symmetric re-add", async (t) => {
  const { calls, storage, send, update } = aeFixture();
  const old = await send({ type: "task_get", taskId: "A" });
  assert.deepEqual(old.raw.task.blocks, []);
  assert.deepEqual(old.raw.task.blockedBy, []);
  assert.equal(storage.getItem(aeKey), aeEnvelope());
  const run = await runOrchestrator(t, {
    sessionId: aeSession, storage, calls, approvalMode: "ask", decide: () => true,
    turns: [[["link", "task_update", {
      taskId: "B", addBlocks: ["C", "C"], addBlockedBy: ["A", "A"], subject: "edited", sessionId: "other",
    }]], "完成"],
  });
  assert.equal(run.prompts.length, 1);
  const receipt = byId(run.result).get("link");
  assert.equal(receipt.ok, true, receipt.content);
  assert.equal(calls.filter(([cmd]) => cmd === "agent_task_write").length, 1);
  assert.ok(calls.every(([, key]) => key === aeKey));
  const stored = JSON.parse(storage.getItem(aeKey));
  assert.equal(stored.version, 2);
  assert.equal(stored.format, "agent-tasks/blocks");
  assert.deepEqual(stored.tasks.map(task => task.blocks ?? []), [["B"], ["C"], [], []]);
  assert.ok(stored.tasks.every(task => !("blockedBy" in task)));
  assert.deepEqual(stored.tasks[3], aeSeed()[3]);
  const get = await send({ type: "task_get", taskId: "B" });
  const list = await send({ type: "task_list" });
  for (const result of [receipt, get, list]) {
    assert.match(result.content, /blocks=\[C\]/);
    assert.match(result.content, /blockedBy=\[A\]/);
  }
  assert.deepEqual(receiptTask(receipt), get.raw.task);
  assert.deepEqual(list.raw.tasks[1], get.raw.task);
  assert.equal(get.raw.task.subject, "edited");
  assert.deepEqual((await update("A", { addBlocks: ["B"] })).raw.task.blocks, ["B"]);
  assert.deepEqual((await update("C", { addBlockedBy: ["B"] })).raw.task.blockedBy, ["B"]);
  assert.equal((await update("B", { status: "completed" })).ok, true);
  const current = (await send({ type: "task_list" })).raw.tasks;
  assert.deepEqual(current.map(t => [t.blocks, t.blockedBy, t.status]), [
    [["B"], [], "pending"], [["C"], ["A"], "completed"], [[], ["B"], "pending"], [[], [], "pending"],
  ]);
});

test("AE63: reject whole patch on bad arguments, foreign IDs, self, direct and composite cycles", async () => {
  const { calls, storage, update } = aeFixture();
  storage.setItem(KEY("other"), aeEnvelope([{ ...aeSeed()[0], id: "foreign" }]));
  assert.equal((await update("B", { addBlockedBy: ["A"], addBlocks: ["C"] })).ok, true);
  const snapshot = storage.snapshot();
  calls.length = 0;
  for (const field of ["addBlocks", "addBlockedBy"]) {
    for (const value of [null, "A", {}, ["D", ""], ["D", "  "], ["D", 1], [{ id: "A" }], ["B"]]) {
      const call = aeUpdate("B", { [field]: value });
      assert.equal(checkToolCapability(call).allowed, false);
      assert.equal((await update("B", { [field]: value })).failure.code, "INVALID_TOOL_ARGUMENTS");
    }
  }
  for (const field of ["owner", "activeForm", "metadata"]) {
    assert.equal((await update("B", { addBlocks: ["D"], [field]: "x" })).failure.code, "UNSUPPORTED_TOOL_ARGUMENT");
  }
  assert.equal(calls.length, 0);
  for (const [id, patch] of [
    ["B", { addBlocks: ["D", "unknown"] }], ["B", { addBlocks: ["D"], addBlockedBy: ["foreign"], sessionId: "other" }],
    ["B", { addBlocks: ["A"] }], ["C", { addBlocks: ["A"] }],
    ["D", { addBlockedBy: ["C"], addBlocks: ["A"] }], ["D", { addBlocks: ["A"], addBlockedBy: ["A"] }],
    ["B", { status: "deleted", addBlocks: ["D"] }],
  ]) {
    const result = await update(id, { subject: "must not persist", ...patch });
    assert.equal(result.ok, false, JSON.stringify(patch));
    assert.equal(result.failure.code, patch.status === "deleted"
      ? "INVALID_TOOL_ARGUMENTS" : "AGENT_TASK_INVALID_DEPENDENCY");
    assert.deepEqual(storage.snapshot(), snapshot);
  }
  assert.ok(calls.every(([cmd, key]) => cmd === "agent_task_read" && key === aeKey));
});

test("AE63: deleting a middle task detaches both sides without deleting other links or reviving stale ones", async () => {
  const { calls, send, update, storage } = aeFixture();
  assert.equal((await update("A", { addBlocks: ["B", "D"] })).ok, true);
  assert.equal((await update("B", { addBlocks: ["C"] })).ok, true);
  calls.length = 0;
  const removed = await update("B", { status: "deleted" });
  assert.equal(removed.ok, true, removed.content);
  assert.equal(removed.raw.task.status, "deleted");
  assert.deepEqual([removed.raw.task.blocks, removed.raw.task.blockedBy], [[], []]);
  assert.equal(calls.filter(([cmd]) => cmd === "agent_task_write").length, 1);
  const before = storage.getItem(aeKey);
  for (const [id, patch] of [["C", { addBlockedBy: ["B"] }], ["A", { addBlocks: ["B"] }], ["B", { addBlocks: ["D"] }],
    ["B", { status: "pending", addBlockedBy: ["C"] }]]) {
    assert.equal((await update(id, patch)).ok, false);
  }
  assert.equal(storage.getItem(aeKey), before);
  assert.equal((await update("B", { status: "pending" })).ok, true);
  const tasks = (await send({ type: "task_list" })).raw.tasks;
  assert.deepEqual(tasks.map(t => [t.blocks, t.blockedBy]), [
    [["D"], []], [[], []], [[], []], [[], ["A"]],
  ]);
});

test("AE63: corrupt graph cannot be silently overwritten and failed commits never acknowledge links", async () => {
  for (const patch of [{ blockedBy: ["D"] }, { blocks: "B" }, { blocks: ["missing"] }, { blocks: ["A"] }, { blocks: ["B", "B"] },
    { blocks: ["B"], status: "deleted" }, { blocks: ["B"] }]) {
    const tasks = aeSeed();
    Object.assign(tasks[0], patch);
    tasks[1].blocks = ["A"];
    const raw = aeEnvelope(tasks);
    const { storage, send, update } = aeFixture(new MemoryStorage({ [aeKey]: raw }));
    assert.equal((await send({ type: "task_list" })).failure?.code, "AGENT_TASK_STORE_CORRUPT");
    assert.equal((await update("D", { subject: "overwrite" })).failure.code, "AGENT_TASK_STORE_CORRUPT");
    assert.equal(storage.getItem(aeKey), raw);
  }
  for (const failure of [{ silentWrite: true }, { writeError: () => new Error("quota") }]) {
    const store = makeFailingStorage({ initial: { [aeKey]: aeEnvelope() }, ...failure });
    const { update } = aeFixture(store);
    const result = await update("B", { addBlocks: ["C"], addBlockedBy: ["A"] });
    assert.equal(result.ok, false);
    assert.equal(result.failure.code, "AGENT_TASK_STORE_WRITE_FAILED");
    assert.equal(store.inner.getItem(aeKey), aeEnvelope());
  }
});

// 已获审批的依赖补丁也须在锁内读取后再次确认，避免关联任务绕过收紧的策略。
test("AE63: approval tightened during read cancels the entire multi-task patch", async (t) => {
  const { storage, calls } = aeFixture();
  const port = createTaskPort(storage, calls);
  let tighten;
  const run = await runOrchestrator(t, {
    sessionId: aeSession, storage, calls, approvalMode: "ask", decide: () => true,
    onReady: ({ securityStorage }) => {
      tighten = () => writeSecuritySettings({ defaultApprovalMode: "strict", blockDangerousCommands: true }, securityStorage);
    },
    port: { ...port, read(key) {
      const raw = port.read(key);
      tighten();
      return raw;
    } },
    turns: [[["edge", "task_update", { taskId: "B", addBlocks: ["C"], addBlockedBy: ["A"] }]], "完成"],
  });
  assert.equal(run.prompts.length, 1);
  const receipt = byId(run.result).get("edge");
  assert.equal(receipt.failure?.code, "APPROVAL_POLICY_CHANGED");
  assert.equal(receipt.ok, false);
  assert.deepEqual(calls, [["agent_task_read", aeKey]]);
  assert.equal(storage.getItem(aeKey), aeEnvelope());
  const retry = await boundedWrite(aeFixture(storage).update("C", { subject: "retry" }));
  assert.equal(retry.ok, true);
  assert.deepEqual(retry.raw.task.blockedBy, []);
});

// setItem 后回读抛错时不能确认成功，也不能二次覆盖可能已完整落地的信封。
test("AE63: unavailable readback leaves one complete unacknowledged envelope", async () => {
  const inner = new MemoryStorage({ [aeKey]: aeEnvelope() });
  let writes = 0;
  const { update } = aeFixture({
    getItem(key) {
      if (writes) throw new Error("readback unavailable");
      return inner.getItem(key);
    },
    setItem(key, value) {
      writes++;
      inner.setItem(key, value);
    },
  });
  const result = await update("B", { addBlockedBy: ["A"], addBlocks: ["C"], subject: "changed" });
  assert.equal(result.ok, false);
  assert.equal(result.failure.code, "AGENT_TASK_STORE_WRITE_FAILED");
  assert.equal(writes, 1);
  const { tasks } = JSON.parse(inner.getItem(aeKey));
  assert.equal(tasks[1].subject, "changed");
  assert.deepEqual(tasks.map(task => task.blocks ?? []), [["B"], ["C"], [], []]);
});

// AD 接受所有 version=1 的 tasks 并只写回已知字段，连创建无关任务都会抹掉整张图。
// 直接约束持久化协议，普通回归不需要检出旧代码。
test("AG63: only a real edge closes the v1 write path and deleting the last edge cannot reopen it", async () => {
  const { storage, send, update } = aeFixture();
  const stored = () => JSON.parse(storage.getItem(aeKey));
  assert.equal((await update("A", { addBlocks: [], subject: "edited" })).ok, true);
  assert.equal(stored().version, 1);
  assert.ok(stored().tasks.every(task => !("blocks" in task)));
  assert.equal((await update("B", { addBlockedBy: ["A"] })).ok, true);
  assert.equal(stored().version, 2);
  assert.equal((await update("B", { status: "deleted" })).ok, true);
  assert.ok(stored().tasks.every(task => !("blocks" in task)));
  assert.equal(stored().version, 2);
  assert.equal((await send({ type: "task_create", subject: "E", description: "" })).ok, true);
  assert.equal(stored().version, 2);
  assert.equal((await update("B", { status: "pending" })).ok, true);
  assert.equal(stored().version, 2);
  assert.deepEqual((await send({ type: "task_get", taskId: "B" })).raw.task.blockedBy, []);
});

// AE63 曾以 v1 写入 blocks。查询不得改字节或触发迁移，显式保存才保护整份信封。
test("AG63: read transitional v1 verbatim, protect on the next authorized write", async () => {
  for (const call of [
    { type: "task_create", subject: "E", description: "" },
    aeUpdate("C", { description: "other" }),
    aeUpdate("B", { status: "deleted" }),
  ]) {
    const tasks = aeSeed();
    tasks[0].blocks = ["B"];
    const raw = aeEnvelope(tasks);
    const { storage, calls, send } = aeFixture(new MemoryStorage({ [aeKey]: raw }));
    assert.deepEqual((await send({ type: "task_get", taskId: "A" })).raw.task.blocks, ["B"]);
    assert.deepEqual((await send({ type: "task_list" })).raw.tasks[1].blockedBy, ["A"]);
    assert.equal(storage.getItem(aeKey), raw);
    assert.ok(calls.every(([cmd]) => cmd === "agent_task_read"));
    assert.equal((await send(call)).ok, true);
    assert.deepEqual(calls.filter(([cmd]) => cmd === "agent_task_write").map(([, key]) => key), [aeKey]);
    assert.equal(JSON.parse(storage.getItem(aeKey)).version, 2);
    const list = (await send({ type: "task_list" })).raw.tasks;
    assert.deepEqual(list[0].blocks, call.status ? [] : ["B"]);
    assert.deepEqual(list[1].blockedBy, call.status ? [] : ["A"]);
  }
});

// 不能把以前已判损坏的任意 version=2 当成可覆盖的空表，也不能猜测未知格式。
test("AG63: invalid version or format denies reads, creates and updates without overwriting", async () => {
  for (const header of [
    { version: 2 }, { version: 2, format: "unknown" }, { version: 3, format: "agent-tasks/blocks" },
    { version: 1, format: "agent-tasks/blocks" },
  ]) {
    const raw = JSON.stringify({ ...header, tasks: aeSeed() });
    const { storage, calls, send } = aeFixture(new MemoryStorage({ [aeKey]: raw }));
    for (const call of [{ type: "task_list" }, { type: "task_create", subject: "E", description: "" },
      aeUpdate("C", { subject: "overwrite" })]) {
      assert.equal((await boundedWrite(send(call))).failure?.code, "AGENT_TASK_STORE_CORRUPT");
    }
    assert.ok(calls.every(([cmd]) => cmd === "agent_task_read"));
    assert.equal(storage.getItem(aeKey), raw);
  }
});

// Node 26.13 的原生 Web Locks 回调同步抛错时，后续同键写入可能永久排队。
// 留一个有界计时器，避免进程只报未决 Promise，无法定位哪次重试被锁住。
async function boundedWrite(operation) {
  let timer;
  try {
    return await Promise.race([operation, new Promise((_, reject) => {
      timer = setTimeout(() => reject(new Error("同键任务写入超时")), 2000);
    })]);
  } finally {
    clearTimeout(timer);
  }
}

for (const failure of ["cycle", "quota"]) {
  test(`AG63: same-key write succeeds immediately after ${failure} rejection`, async () => {
    const sessionId = "ag63-" + failure;
    const key = KEY(sessionId);
    const tasks = aeSeed();
    tasks[0].blocks = ["B"];
    const raw = aeEnvelope(tasks);
    const storage = new MemoryStorage({ [key]: raw });
    let full = failure === "quota";
    const port = createTaskPort({
      getItem: k => storage.getItem(k),
      setItem(k, value) {
        if (full) throw new Error("quota");
        storage.setItem(k, value);
      },
    });
    // 不传可选 guard。Node 26.13 携带 signal 的分发器路径无法稳定重现此缺陷。
    const repo = createAgentTaskRepository(port, key);
    await assert.rejects(boundedWrite(repo.update("B", failure === "cycle"
      ? { addBlocks: ["A"] } : { subject: "lost" })), {
      code: failure === "cycle" ? "AGENT_TASK_INVALID_DEPENDENCY" : "AGENT_TASK_STORE_WRITE_FAILED",
    });
    assert.equal(storage.getItem(key), raw);
    full = false;
    const retry = await boundedWrite(repo.update("B", { subject: "retry" }));
    assert.equal(retry.task.subject, "retry");
    assert.deepEqual(repo.get("B").blockedBy, ["A"]);
  });
}
