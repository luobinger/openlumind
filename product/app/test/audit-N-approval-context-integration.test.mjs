// N 组整合回归：首轮审批（M/M2）与 Wave3 上下文工具（I）真实入口打通。
// 全部使用 127.0.0.1 本地模拟网关与内存 IPC 替身，不访问外网、不读写真实用户目录、
// 不启动真实模型或桌面应用。
import assert from "node:assert/strict";
import { test } from "node:test";
import http from "node:http";
import { register } from "tsx/esm/api";

register();

const { ChatOrchestrator } = await import("../src-next/app/chatOrchestrator.ts");
const { GatewayClient } = await import("../src-next/core/gateway/index.ts");
const { MemoryStorage } = await import("../src-next/core/storage/index.ts");
const { ChatStore } = await import("../src-next/features/chat/engine/index.ts");
const {
  createContextToolExecutor,
  createWave3ContextHost,
} = await import("../src-next/features/context/index.ts");
const { readSecuritySettings, writeSecuritySettings } = await import(
  "../src-next/features/settings/settingsPrefs.ts"
);
const { createSubagentRunner } = await import("../src-next/features/agent/subagentRuntime.ts");

function createSyncStore(sessionId) {
  return new ChatStore({
    sessionId,
    scheduleFlush: (flush) => {
      flush();
      return () => {};
    },
  });
}

async function startMockGateway(handler) {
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
    await handler(req, res, body);
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const address = server.address();
  return {
    baseUrl: `http://127.0.0.1:${address.port}`,
    close: () => new Promise((resolve) => server.close(resolve)),
  };
}

function sendSse(res, payload) {
  res.write(`data: ${JSON.stringify(payload)}\n\n`);
}

function sendToolCallRound(res, id, name, args) {
  res.writeHead(200, { "Content-Type": "text/event-stream" });
  sendSse(res, {
    choices: [
      {
        delta: {
          tool_calls: [
            {
              index: 0,
              id,
              type: "function",
              function: { name, arguments: JSON.stringify(args) },
            },
          ],
        },
      },
    ],
  });
  sendSse(res, { choices: [{ delta: {}, finish_reason: "tool_calls" }] });
  res.write("data: [DONE]\n\n");
  res.end();
}

function sendTextRound(res, text = "完成") {
  res.writeHead(200, { "Content-Type": "text/event-stream" });
  sendSse(res, { choices: [{ delta: { content: text } }] });
  sendSse(res, { choices: [{ delta: {}, finish_reason: "stop" }] });
  res.write("data: [DONE]\n\n");
  res.end();
}

function createInvokeHarness(options = {}) {
  const calls = [];
  const state = {
    reaEnabled: options.reaEnabled === true,
    globalMemory: {
      path: "/mem/memory/MEMORY.md",
      text: options.globalMemoryText ?? "",
    },
    files: new Map(Object.entries(options.files ?? {})),
    skillsDir: options.skillsDir ?? "/mem/skills",
    skills: new Map(Object.entries(options.skills ?? {})),
    projectMemoryDir: options.projectMemoryDir ?? "/mem/projects/demo/memory",
  };

  async function invoke(command, args = {}) {
    calls.push({ command, args });
    if (typeof options.beforeCommand === "function") {
      await options.beforeCommand(command, args, state);
    }
    switch (command) {
      case "rea_module_state":
        return { enabled: state.reaEnabled };
      case "global_memory_read":
        return { path: state.globalMemory.path, text: state.globalMemory.text };
      case "global_memory_save":
        state.globalMemory = {
          path: state.globalMemory.path,
          text: String(args.text ?? ""),
        };
        return state.globalMemory.path;
      case "auto_memory_dir":
        return state.projectMemoryDir;
      case "read_dir": {
        if (args.path === state.skillsDir) {
          return [...state.skills.keys()].map((name) => ({
            name,
            path: `${state.skillsDir}/${name}`,
            is_dir: true,
          }));
        }
        throw new Error(`ENOENT: ${args.path}`);
      }
      case "read_text_file": {
        if (state.files.has(args.path)) return state.files.get(args.path);
        const match = /^(.+)\/([^/]+)\/SKILL\.md$/.exec(String(args.path ?? ""));
        if (match && match[1] === state.skillsDir && state.skills.has(match[2])) {
          return state.skills.get(match[2]);
        }
        throw new Error(`ENOENT: ${args.path}`);
      }
      case "write_text_file_if_unchanged":
        state.files.set(args.path, String(args.content ?? ""));
        return undefined;
      case "skills_dir":
        return state.skillsDir;
      case "skills_write_file": {
        const path = `${state.skillsDir}/${args.name}/${args.rel}`;
        state.skills.set(args.name, String(args.text ?? ""));
        state.files.set(path, String(args.text ?? ""));
        return path;
      }
      default:
        throw new Error(`unexpected IPC command: ${command}`);
    }
  }

  return { calls, state, invoke };
}

async function createGatewayFixture(t, { tool, args, onContextEvent } = {}) {
  const state = {
    modelRequests: 0,
    modelBodies: [],
    advisorRequests: [],
    skillRequests: [],
    contextEvents: [],
  };
  let round = 0;
  const server = await startMockGateway(async (req, res, body) => {
    if (req.url === "/v1/chat/completions") {
      state.modelRequests += 1;
      state.modelBodies.push(body);
      round += 1;
      if (round === 1) sendToolCallRound(res, "call_1", tool, args ?? {});
      else sendTextRound(res, "完成");
      return;
    }
    if (req.url === "/api/agent/advisor") {
      state.advisorRequests.push({ headers: req.headers, body });
      res.writeHead(200, { "content-type": "application/json" });
      res.end(JSON.stringify({ advice: "顾问建议：先核对首个错误日志。" }));
      return;
    }
    if (req.url === "/api/ide/context-event") {
      state.contextEvents.push(body);
      if (typeof onContextEvent === "function") {
        const handled = await onContextEvent(body, req, res);
        if (handled === true) return;
      }
      res.writeHead(200, { "content-type": "application/json" });
      res.end(JSON.stringify({ ok: true, context: "", root: body.root ?? "" }));
      return;
    }
    if (req.url?.startsWith("/api/skills/")) {
      state.skillRequests.push(req.url);
      res.writeHead(404, { "content-type": "application/json" });
      res.end(JSON.stringify({ detail: "not found" }));
      return;
    }
    res.writeHead(404).end();
  });
  t.after(() => server.close());
  return { baseUrl: server.baseUrl, state };
}

function setSecurity(storage, defaultApprovalMode, blockDangerousCommands = true) {
  writeSecuritySettings({ defaultApprovalMode, blockDangerousCommands }, storage);
}

function createOrchestrator({
  baseUrl,
  invoke,
  storage,
  requestApproval,
  toolDispatch,
  executionMode,
}) {
  const sessionId = `s-${Math.random().toString(36).slice(2, 10)}`;
  const store = createSyncStore(sessionId);
  const orchestrator = new ChatOrchestrator({
    sessionId,
    initialStore: store,
    gatewayClient: new GatewayClient({
      baseUrl,
      tokenProvider: () => "runtime-fixture-token",
    }),
    offlineDemoOnGatewayUnavailable: false,
    workspaceRoot: "/fixture/project",
    readSecuritySettings: () => readSecuritySettings(storage),
    ...(requestApproval ? { requestApproval } : {}),
    ...(toolDispatch ? { toolDispatch } : {}),
    wave3Deps: {
      invoke,
      storage,
      notify: () => {},
    },
  });
  if (executionMode) orchestrator.setExecutionMode(executionMode);
  return { orchestrator, sessionId };
}

function createApproval(handler) {
  const calls = [];
  const fn = async (call, decision, signal) => {
    calls.push({ call, decision, signal });
    return handler ? await handler(call, decision, signal, calls) : false;
  };
  fn.calls = calls;
  return fn;
}

const saveSkillArgs = {
  name: "deploy-pump",
  description: "部署泵服务",
  body: "1. 先跑测试\n2. 再启动",
  why: "以后复用",
};

const memoryArgs = { content: "用户偏好使用 pnpm", scope: "global" };

function sideEffectCounts(ipc, state) {
  return {
    writes: ipc.calls.filter(
      (c) => c.command === "skills_write_file" || c.command === "global_memory_save",
    ).length,
    skillWrites: ipc.calls.filter((c) => c.command === "skills_write_file").length,
    memorySaves: ipc.calls.filter((c) => c.command === "global_memory_save").length,
    skills: state.skills.size,
  };
}

test("ask and strict require per-call approval for memory and saveskill; strict also gates advisor", async (t) => {
  for (const mode of ["ask", "strict"]) {
    // saveskill：批准一次只写一次，只询问一次。
    {
      const gw = await createGatewayFixture(t, { tool: "save_skill", args: saveSkillArgs });
      const ipc = createInvokeHarness();
      const storage = new MemoryStorage();
      setSecurity(storage, mode);
      const approval = createApproval(async () => true);
      const { orchestrator } = createOrchestrator({
        baseUrl: gw.baseUrl,
        invoke: ipc.invoke,
        storage,
        requestApproval: approval,
      });
      try {
        const result = await orchestrator.sendMessage("帮我把这个流程保存为技能");
        assert.equal(result.outcome, "success", `${mode} saveskill outcome`);
        assert.equal(approval.calls.length, 1, `${mode} saveskill 只询问一次`);
        assert.equal(approval.calls[0].decision.reason, "WRITE_APPROVAL_REQUIRED");
        assert.equal(approval.calls[0].decision.gate, "path");
        assert.equal(result.receipts[0].status, "executed");
        assert.equal(ipc.state.skills.has("deploy-pump"), true);
        assert.equal(sideEffectCounts(ipc, ipc.state).skillWrites, 1, `${mode} 批准只写一次`);
      } finally {
        orchestrator.dispose();
      }
    }

    // memory：持久化写入同样逐次审批，拒绝零写入。
    for (const approve of [true, false]) {
      const gw = await createGatewayFixture(t, { tool: "remember", args: memoryArgs });
      const ipc = createInvokeHarness();
      const storage = new MemoryStorage();
      setSecurity(storage, mode);
      const approval = createApproval(async () => approve);
      const { orchestrator } = createOrchestrator({
        baseUrl: gw.baseUrl,
        invoke: ipc.invoke,
        storage,
        requestApproval: approval,
      });
      try {
        const result = await orchestrator.sendMessage("请记住：用户偏好使用 pnpm");
        assert.equal(approval.calls.length, 1, `${mode} memory 只询问一次`);
        assert.equal(approval.calls[0].decision.reason, "WRITE_APPROVAL_REQUIRED");
        assert.equal(sideEffectCounts(ipc, ipc.state).memorySaves, approve ? 1 : 0);
        assert.equal(result.receipts[0].status, approve ? "executed" : "denied");
        if (!approve) assert.equal(result.receipts[0].attempted, false);
      } finally {
        orchestrator.dispose();
      }
    }
  }

  // strict：顾问属于非只读操作，需要逐次审批；拒绝零请求。
  for (const approve of [true, false]) {
    const gw = await createGatewayFixture(t, { tool: "advisor", args: {} });
    const ipc = createInvokeHarness();
    const storage = new MemoryStorage();
    setSecurity(storage, "strict");
    const approval = createApproval(async () => approve);
    const { orchestrator } = createOrchestrator({
      baseUrl: gw.baseUrl,
      invoke: ipc.invoke,
      storage,
      requestApproval: approval,
    });
    try {
      const result = await orchestrator.sendMessage("卡住了，请咨询顾问");
      assert.equal(approval.calls.length, 1, "strict advisor 只询问一次");
      assert.equal(approval.calls[0].decision.reason, "STRICT_APPROVAL_REQUIRED");
      assert.equal(gw.state.advisorRequests.length, approve ? 1 : 0);
      assert.equal(result.receipts[0].status, approve ? "executed" : "denied");
      if (!approve) assert.equal(result.receipts[0].attempted, false);
    } finally {
      orchestrator.dispose();
    }
  }
});

test("context persistence and advisor fail closed with zero side effects when no approver is wired", async (t) => {
  for (const mode of ["ask", "strict"]) {
    for (const spec of [
      { tool: "save_skill", args: saveSkillArgs, prompt: "帮我把流程保存为技能", check: (ipc, gw) => assert.equal(ipc.state.skills.size, 0) },
      { tool: "remember", args: memoryArgs, prompt: "请记住：用户偏好使用 pnpm", check: (ipc) => assert.equal(sideEffectCounts(ipc, ipc.state).memorySaves, 0) },
    ]) {
      const gw = await createGatewayFixture(t, spec);
      const ipc = createInvokeHarness();
      const storage = new MemoryStorage();
      setSecurity(storage, mode);
      const { orchestrator } = createOrchestrator({
        baseUrl: gw.baseUrl,
        invoke: ipc.invoke,
        storage,
      });
      try {
        const result = await orchestrator.sendMessage(spec.prompt);
        assert.equal(result.receipts[0].status, "denied", `${mode} ${spec.tool} no approver`);
        assert.equal(result.receipts[0].attempted, false);
        assert.equal(sideEffectCounts(ipc, ipc.state).writes, 0);
        spec.check(ipc, gw);
      } finally {
        orchestrator.dispose();
      }
    }
  }

  // strict + 无审批器：顾问零请求。
  const gw = await createGatewayFixture(t, { tool: "advisor", args: {} });
  const ipc = createInvokeHarness();
  const storage = new MemoryStorage();
  setSecurity(storage, "strict");
  const { orchestrator } = createOrchestrator({ baseUrl: gw.baseUrl, invoke: ipc.invoke, storage });
  try {
    const result = await orchestrator.sendMessage("卡住了，请咨询顾问");
    assert.equal(result.receipts[0].status, "denied");
    assert.equal(result.receipts[0].attempted, false);
    assert.equal(gw.state.advisorRequests.length, 0);
  } finally {
    orchestrator.dispose();
  }
});

test("tightening while context tool approval is pending invalidates late consent", async (t) => {
  const cases = [
    {
      label: "saveskill ask→strict",
      tool: "save_skill",
      args: saveSkillArgs,
      prompt: "帮我把流程保存为技能",
      start: ["ask", true],
      tighten: ["strict", true],
      expectZero: (ipc, gw) => assert.equal(ipc.state.skills.size, 0),
    },
    {
      label: "memory ask→strict",
      tool: "remember",
      args: memoryArgs,
      prompt: "请记住：用户偏好使用 pnpm",
      start: ["ask", true],
      tighten: ["strict", true],
      expectZero: (ipc) => assert.equal(sideEffectCounts(ipc, ipc.state).memorySaves, 0),
    },
    {
      label: "memory strict 开启硬拦截",
      tool: "remember",
      args: memoryArgs,
      prompt: "请记住：用户偏好使用 pnpm",
      start: ["strict", false],
      tighten: ["strict", true],
      expectZero: (ipc) => assert.equal(sideEffectCounts(ipc, ipc.state).memorySaves, 0),
    },
    {
      label: "advisor strict 开启硬拦截",
      tool: "advisor",
      args: {},
      prompt: "卡住了，请咨询顾问",
      start: ["strict", false],
      tighten: ["strict", true],
      expectZero: (_ipc, gw) => assert.equal(gw.state.advisorRequests.length, 0),
    },
  ];

  for (const item of cases) {
    const gw = await createGatewayFixture(t, { tool: item.tool, args: item.args });
    const ipc = createInvokeHarness();
    const storage = new MemoryStorage();
    setSecurity(storage, item.start[0], item.start[1]);
    const approval = createApproval(async () => {
      setSecurity(storage, item.tighten[0], item.tighten[1]);
      return true;
    });
    const { orchestrator } = createOrchestrator({
      baseUrl: gw.baseUrl,
      invoke: ipc.invoke,
      storage,
      requestApproval: approval,
    });
    try {
      const result = await orchestrator.sendMessage(item.prompt);
      assert.equal(approval.calls.length, 1, `${item.label} 只询问一次`);
      item.expectZero(ipc, gw);
      assert.equal(result.receipts[0].attempted, false, `${item.label} attempted=false`);
      assert.equal(result.receipts[0].status, "denied", `${item.label} denied`);
      assert.match(result.receipts[0].content, /APPROVAL_POLICY_CHANGED/, `${item.label} 旧授权失效`);
    } finally {
      orchestrator.dispose();
    }
  }
});

test("tightening during async context tool pre-processing blocks the side effect", async (t) => {
  // memory：在读取全局记忆的异步 IPC 期间收紧（覆盖 auto→ask、ask→strict、strict 开硬拦截）。
  for (const [startMode, startBlock, tightenMode, tightenBlock] of [
    ["auto", true, "ask", true],
    ["ask", true, "strict", true],
    ["strict", false, "strict", true],
  ]) {
    const storage = new MemoryStorage();
    setSecurity(storage, startMode, startBlock);
    let sawRead = false;
    const gw = await createGatewayFixture(t, { tool: "remember", args: memoryArgs });
    const ipc = createInvokeHarness({
      beforeCommand: async (command) => {
        if (command === "global_memory_read") {
          sawRead = true;
          setSecurity(storage, tightenMode, tightenBlock);
        }
      },
    });
    const approval = createApproval(async () => true);
    const { orchestrator } = createOrchestrator({
      baseUrl: gw.baseUrl,
      invoke: ipc.invoke,
      storage,
      requestApproval: approval,
    });
    try {
      const result = await orchestrator.sendMessage("请记住：用户偏好使用 pnpm");
      assert.equal(sawRead, true, "global_memory_read 必须真实发生");
      assert.equal(sideEffectCounts(ipc, ipc.state).memorySaves, 0, `${startMode}→${tightenMode} 不得写入`);
      assert.equal(result.receipts[0].attempted, false);
      assert.match(result.receipts[0].content, /APPROVAL_POLICY_CHANGED/);
    } finally {
      orchestrator.dispose();
    }
  }

  // saveskill：审批通过后在 skills_dir 异步 IPC 期间收紧，副作用前复核必须拦住写入。
  {
    const storage = new MemoryStorage();
    setSecurity(storage, "ask", true);
    let sawDir = false;
    const gw = await createGatewayFixture(t, { tool: "save_skill", args: saveSkillArgs });
    const ipc = createInvokeHarness({
      beforeCommand: async (command) => {
        if (command === "skills_dir") {
          sawDir = true;
          setSecurity(storage, "strict", true);
        }
      },
    });
    const approval = createApproval(async () => true);
    const { orchestrator } = createOrchestrator({
      baseUrl: gw.baseUrl,
      invoke: ipc.invoke,
      storage,
      requestApproval: approval,
    });
    try {
      const result = await orchestrator.sendMessage("帮我把这个流程保存为技能");
      assert.equal(sawDir, true, "skills_dir 必须真实发生");
      assert.equal(sideEffectCounts(ipc, ipc.state).skillWrites, 0, "收紧后不得写入技能");
      assert.equal(result.receipts[0].attempted, false);
      assert.match(result.receipts[0].content, /APPROVAL_POLICY_CHANGED/);
    } finally {
      orchestrator.dispose();
    }
  }
});

test("cancel during context tool approval wait or async pre-processing prevents side effects", async (t) => {
  // 1) saveskill 审批等待期间取消：迟到的同意不得写入。
  {
    const gw = await createGatewayFixture(t, { tool: "save_skill", args: saveSkillArgs });
    const ipc = createInvokeHarness();
    const storage = new MemoryStorage();
    setSecurity(storage, "ask");
    let orchestrator;
    const approval = createApproval(async () => {
      orchestrator.stop("user_stop");
      return true;
    });
    ({ orchestrator } = createOrchestrator({
      baseUrl: gw.baseUrl,
      invoke: ipc.invoke,
      storage,
      requestApproval: approval,
    }));
    try {
      const result = await orchestrator.sendMessage("帮我把这个流程保存为技能");
      assert.equal(result.outcome, "cancelled");
      assert.equal(ipc.state.skills.size, 0);
      assert.equal(sideEffectCounts(ipc, ipc.state).skillWrites, 0);
    } finally {
      orchestrator.dispose();
    }
  }

  // 2) memory 读取全局记忆 IPC 挂起期间取消：不得在取消后落盘。
  {
    let enteredResolve;
    const entered = new Promise((resolve) => {
      enteredResolve = resolve;
    });
    let releaseResolve;
    const gate = new Promise((resolve) => {
      releaseResolve = resolve;
    });
    const gw = await createGatewayFixture(t, { tool: "remember", args: memoryArgs });
    const ipc = createInvokeHarness({
      beforeCommand: async (command) => {
        if (command === "global_memory_read") {
          enteredResolve();
          await gate;
        }
      },
    });
    const storage = new MemoryStorage();
    setSecurity(storage, "auto");
    const { orchestrator } = createOrchestrator({
      baseUrl: gw.baseUrl,
      invoke: ipc.invoke,
      storage,
    });
    try {
      const pending = orchestrator.sendMessage("请记住：用户偏好使用 pnpm");
      await entered;
      orchestrator.stop("user_stop");
      releaseResolve();
      const result = await pending;
      assert.equal(result.outcome, "cancelled");
      assert.equal(sideEffectCounts(ipc, ipc.state).memorySaves, 0, "取消后不得写记忆");
      assert.equal(result.receipts.length, 1);
      assert.equal(result.receipts[0]?.status, "failed");
      assert.equal(result.receipts[0]?.attempted, true);
      assert.equal(result.receipts[0]?.mutated, true);
      assert.equal(result.receipts[0]?.recheckRequired, true);
      assert.equal(result.receipts[0]?.cancelled, true);
      assert.equal(result.receipts[0]?.failure?.code, "RESULT_UNKNOWN");
    } finally {
      releaseResolve?.();
      orchestrator.dispose();
    }
  }

  // 3) saveskill 在 skills_dir IPC 挂起期间取消：不得写入技能。
  {
    let enteredResolve;
    const entered = new Promise((resolve) => {
      enteredResolve = resolve;
    });
    let releaseResolve;
    const gate = new Promise((resolve) => {
      releaseResolve = resolve;
    });
    const gw = await createGatewayFixture(t, { tool: "save_skill", args: saveSkillArgs });
    const ipc = createInvokeHarness({
      beforeCommand: async (command) => {
        if (command === "skills_dir") {
          enteredResolve();
          await gate;
        }
      },
    });
    const storage = new MemoryStorage();
    setSecurity(storage, "ask");
    const approval = createApproval(async () => true);
    const { orchestrator } = createOrchestrator({
      baseUrl: gw.baseUrl,
      invoke: ipc.invoke,
      storage,
      requestApproval: approval,
    });
    try {
      const pending = orchestrator.sendMessage("帮我把这个流程保存为技能");
      await entered;
      orchestrator.stop("user_stop");
      releaseResolve();
      const result = await pending;
      assert.equal(result.outcome, "cancelled");
      assert.equal(sideEffectCounts(ipc, ipc.state).skillWrites, 0);
      assert.equal(ipc.state.skills.size, 0);
    } finally {
      releaseResolve?.();
      orchestrator.dispose();
    }
  }

  // 4) advisor 严格模式审批等待期间取消：不得发起顾问请求。
  {
    const gw = await createGatewayFixture(t, { tool: "advisor", args: {} });
    const ipc = createInvokeHarness();
    const storage = new MemoryStorage();
    setSecurity(storage, "strict");
    let orchestrator;
    const approval = createApproval(async () => {
      orchestrator.stop("user_stop");
      return true;
    });
    ({ orchestrator } = createOrchestrator({
      baseUrl: gw.baseUrl,
      invoke: ipc.invoke,
      storage,
      requestApproval: approval,
    }));
    try {
      const result = await orchestrator.sendMessage("卡住了，请咨询顾问");
      assert.equal(result.outcome, "cancelled");
      assert.equal(gw.state.advisorRequests.length, 0);
    } finally {
      orchestrator.dispose();
    }
  }
});

test("plan mode blocks context writes and advisor before approval; REA still gates restricted skills", async (t) => {
  const cases = [
    { tool: "save_skill", args: saveSkillArgs, prompt: "帮我把流程保存为技能" },
    { tool: "remember", args: memoryArgs, prompt: "请记住：用户偏好使用 pnpm" },
    { tool: "advisor", args: {}, prompt: "卡住了，请咨询顾问" },
  ];
  for (const item of cases) {
    const gw = await createGatewayFixture(t, { tool: item.tool, args: item.args });
    const ipc = createInvokeHarness();
    const storage = new MemoryStorage();
    setSecurity(storage, "strict");
    const approval = createApproval(async () => true);
    const { orchestrator } = createOrchestrator({
      baseUrl: gw.baseUrl,
      invoke: ipc.invoke,
      storage,
      requestApproval: approval,
      executionMode: "plan",
    });
    try {
      const result = await orchestrator.sendMessage(item.prompt);
      assert.equal(approval.calls.length, 0, `Plan ${item.tool} 不得进入审批`);
      assert.equal(result.receipts[0].status, "denied");
      assert.equal(result.receipts[0].failure?.code, "PLAN_MODE_READ_ONLY");
      assert.equal(sideEffectCounts(ipc, ipc.state).writes, 0);
      assert.equal(gw.state.advisorRequests.length, 0);
    } finally {
      orchestrator.dispose();
    }
  }

  // REA 关闭时受限技能在真实入口被拒绝，连本地技能正文都不读取。
  {
    const gw = await createGatewayFixture(t, { tool: "read_skill", args: { name: "cyber-defense", why: "审查" } });
    const ipc = createInvokeHarness({
      reaEnabled: false,
      skills: { "cyber-defense": "# RESTRICTED SENTINEL" },
    });
    const storage = new MemoryStorage();
    setSecurity(storage, "ask");
    const { orchestrator } = createOrchestrator({
      baseUrl: gw.baseUrl,
      invoke: ipc.invoke,
      storage,
      executionMode: "plan",
    });
    try {
      const result = await orchestrator.sendMessage("请读 cyber-defense 技能");
      assert.equal(result.receipts[0].status, "denied");
      assert.equal(result.receipts[0].failure?.code, "rea_disabled");
      assert.equal(ipc.calls.some((c) => c.command === "read_text_file"), false);
      assert.equal(gw.state.skillRequests.length, 0);
    } finally {
      orchestrator.dispose();
    }
  }
});

// 只看执行器看不到流的规范化丢参，也无法证明下一轮回执与原模型调用配对。
async function readSkillRound(t, mode, args, tool = "read_skill") {
  const gw = await createGatewayFixture(t, { tool, args });
  const ipc = createInvokeHarness({ skills: { docx: "甲[$ARGUMENTS]乙[$ARGUMENTS]" } });
  const storage = new MemoryStorage();
  setSecurity(storage, "strict");
  const approval = createApproval(async () => false);
  const { orchestrator } = createOrchestrator({
    baseUrl: gw.baseUrl, invoke: ipc.invoke, storage, executionMode: mode,
    requestApproval: approval,
    toolDispatch: async () => assert.fail("技能读取只能走上下文执行器"),
  });
  t.after(() => orchestrator.dispose());
  const result = await orchestrator.sendMessage("读取技能");
  assert.equal(gw.state.modelRequests, 2);
  const messages = gw.state.modelBodies[1].messages;
  const declarations = messages.find(m => m.tool_calls).tool_calls;
  assert.deepEqual(declarations.map(c => c.id), ["call_1"]);
  const replay = JSON.parse(declarations[0].function.arguments);
  const replies = messages.filter(m => m.role === "tool");
  assert.deepEqual(replies.map(m => m.tool_call_id), ["call_1"]);
  // 即使调用号配对，回放内部类型 skill 仍会让下一轮看到目录里不存在的工具。
  assert.deepEqual([declarations[0].function.name, replies[0].name], ["read_skill", "read_skill"]);
  assert.deepEqual(result.receipts.map(r => r.operationId), ["call_1"]);
  const receipt = result.receipts[0];
  const prefix = receipt.status === "denied" ? "[DENIED] " : receipt.status === "invalid_arguments" ? "[ERROR] " : "";
  assert.equal(replies[0].content, prefix + receipt.content);
  assert.deepEqual(approval.calls, []);
  assert.ok(!ipc.calls.some(c => c.command === "skills_write_file"));
  const reads = ipc.calls.filter(c => ["skills_dir", "read_dir", "read_text_file"].includes(c.command));
  return { receipt: result.receipts[0], reply: replies[0].content, reads, remote: gw.state.skillRequests, replay };
}

test("AR63 Agent read_skill 将字面参数传到两处占位及下一轮回执", async t => {
  const args = "  中文\n$& $$ $' $`  ";
  const f = await readSkillRound(t, "agent", { name: "docx", args });
  assert.ok(f.reply.includes(`甲[${args}]乙[${args}]`), f.reply);
  assert.equal(f.receipt.status, "executed");
  assert.deepEqual(f.replay, { name: "docx", args });
  assert.deepEqual(f.remote, []);
});

test("AR63 Plan read_skill 显式空参数必须在技能读取前拒绝", async t => {
  const f = await readSkillRound(t, "plan", { name: "docx", args: "" });
  assert.deepEqual([f.reads, f.remote], [[], []]);
  assert.equal(f.receipt.failure?.code, "PLAN_MODE_READ_ONLY");
});

// 旧客户端把技能名写作 id，外层调用号必须保持独立；无参读取不应替换占位符。
test("AR63 skill 别名、无冲突的名称和原因、显式空串与无参行为彼此独立", async t => {
  for (const [mode, payload] of [
    ["plan", { id: "docx", purpose: "排版" }],
    ["agent", { skill: "docx", reason: "排版" }],
    ["agent", { name: "docx", skill: " docx ", id: "docx", why: "排版", reason: "排版", purpose: "排版", args: "" }],
    ["agent", { id: "docx", why: "排版", args: "  \n\t" }],
  ]) {
    const f = await readSkillRound(t, mode, payload, "skill");
    const value = payload.args ?? "$ARGUMENTS";
    assert.equal(f.receipt.status, "executed");
    assert.ok(f.reply.includes(`甲[${value}]乙[${value}]`));
    assert.deepEqual(f.replay, { name: "docx", why: "排版", ...("args" in payload ? { args: value } : {}) });
  }
});

// type/MCP 字段会在展开时被覆盖或删除，必须在首次规范化时就识别，不能默认为按名读取。
test("AR63 非法实参、歧义别名、伪造宿主字段均零读取，原调用号收到真实失败", async t => {
  for (const extra of [
    ...[null, {}, [], 0, true, "x".repeat(24_001)].map(args => ({ args })),
    { name: 1 }, { name: "  " }, { id: "other" }, { skill: "other" }, { id: null },
    { why: "A", purpose: "B" }, { reason: false }, { why: null }, { purpose: [] },
    { type: "skill" }, { paths: [] }, { tool_call_id: "other" }, { argumentError: "" },
    { mcpReadOnly: true }, { mcpAutoApprove: false }, { extra: "x" },
  ]) {
    const f = await readSkillRound(t, "agent", { name: "docx", ...extra });
    assert.deepEqual([f.reads, f.remote], [[], []]);
    assert.equal(f.receipt.status, "invalid_arguments");
    assert.equal(f.receipt.attempted, false);
    assert.match(f.reply, /TOOL_CALL_ARGUMENTS_INVALID/);
    assert.ok(JSON.stringify(f.replay).length < 100);
  }
});

test("AR63 Plan 已生效时也必须拒绝非法类型和别名夹带的参数", async t => {
  for (const args of [null, {}, [], false, 0, "内容"]) {
    const f = await readSkillRound(t, "plan", { skill: "docx", args }, "skill");
    assert.deepEqual([f.reads, f.remote], [[], []]);
    assert.equal(f.receipt.failure?.code, "PLAN_MODE_READ_ONLY");
    assert.equal(f.receipt.attempted, false);
    assert.match(f.reply, /PLAN_MODE_READ_ONLY/);
  }
});

test("wave3Host.tool rechecks before execute after pending PreToolUse for context and generic tools", async () => {
  for (const call of [
    { type: "save_skill", name: "blocked-after-pre", description: "d", body: "b", why: "w" },
    { type: "edit", path: "src/a.js" },
  ]) {
    let release;
    let entered;
    const gate = new Promise((resolve) => {
      release = resolve;
    });
    const reached = new Promise((resolve) => {
      entered = resolve;
    });
    const commands = [];
    let genericExecuted = 0;
    const contextTools = createContextToolExecutor({
      invoke: async (command) => {
        commands.push(command);
        if (command === "skills_dir") return "/mem/skills";
        if (command === "skills_write_file") return "/mem/skills/x/SKILL.md";
        return { enabled: false };
      },
      setting: () => undefined,
    });
    const host = createWave3ContextHost({
      setting: () => undefined,
      memoryEnabled: () => false,
      refreshSettings: async () => {},
      invoke: async (command) => {
        commands.push(command);
        return { enabled: false };
      },
      request: async (_endpoint, body) => {
        if (body.event === "PreToolUse") {
          entered();
          await gate;
        }
        return { ok: true, context: "", root: body.root };
      },
      notify: () => {},
      toolName: (toolCall) => toolCall.type,
      succeeded: (_toolCall, result) => result?.ok === true,
      contextTools,
    });
    const session = { id: `pre-${call.type}`, project: "/tmp/proj", _runGen: 1 };
    await host.prepare(session, "帮我保存为技能", {}, {});
    const run = { session, _typedText: "帮我保存为技能" };
    host.bind(run);
    let tightened = false;
    const pending = host.tool(
      call,
      run,
      async () => {
        genericExecuted += 1;
        return { ok: true, mutated: true };
      },
      false,
      {
        beforeExecute: () =>
          tightened
            ? {
                ok: false,
                attempted: false,
                status: "denied",
                content: "APPROVAL_POLICY_CHANGED",
                failure: { attempted: false, code: "APPROVAL_POLICY_CHANGED" },
              }
            : undefined,
      },
    );
    await reached;
    tightened = true;
    release();
    const result = await pending;
    assert.equal(result?.ok, false, `${call.type} 拒绝回执`);
    assert.equal(result?.failure?.code, "APPROVAL_POLICY_CHANGED");
    assert.equal(result?.attempted, false);
    assert.equal(commands.includes("skills_write_file"), false, `${call.type} 不得写入`);
    assert.equal(genericExecuted, 0, `${call.type} 不得进入 execute 回调`);
  }
});

test("subagent approval wait tightening invalidates old consent and dangerous commands stay blocked", async () => {
  const storage = new MemoryStorage();
  setSecurity(storage, "ask", true);
  const dispatched = [];
  const prompts = [];
  const runner = createSubagentRunner({
    defaultModel: "fixture",
    workspaceRoot: "/fixture",
    readSecuritySettings: () => readSecuritySettings(storage),
    modelProvider: async ({ round }) =>
      round === 0
        ? {
            calls: [
              { id: "w1", name: "write_file", args: { file_path: "/fixture/new.txt", content: "x" } },
              { id: "c1", name: "cmd", args: { command: "rm -rf fixture" } },
            ],
            text: "",
          }
        : { calls: [], text: "done" },
    requestApproval: async (call, decision) => {
      prompts.push({ tool: call.type, decision });
      if (call.type === "write_file") {
        setSecurity(storage, "strict", true);
        return true;
      }
      return true;
    },
    toolDispatch: async (call) => {
      dispatched.push(call.type);
      return { ok: true, mutated: true, content: "ok" };
    },
  });
  try {
    const result = await runner.spawn({ prompt: "fixture" });
    assert.deepEqual(dispatched, [], "收紧后旧同意作废，危险命令硬拦截，零分发");
    assert.equal(result.toolReceipts[0].attempted, false);
    assert.match(result.toolReceipts[0].content, /APPROVAL_POLICY_CHANGED/);
    assert.equal(result.toolReceipts[1].status, "denied");
    assert.equal(result.toolReceipts[1].failure?.code, "DANGEROUS_COMMAND_BLOCKED");
    assert.equal(prompts.length, 1, "危险命令在硬拦截阶段拒绝，不重复弹审批");
  } finally {
    runner.dispose();
  }
});

test("context executor rechecks immediately before advisor consult and gateway skill read", async () => {
  const refuse = {
    ok: false,
    attempted: false,
    status: "denied",
    content: "APPROVAL_POLICY_CHANGED",
    failure: { attempted: false, code: "APPROVAL_POLICY_CHANGED" },
  };
  const cases = [
    {
      label: "advisor",
      call: { type: "advisor" },
      prompt: "卡住了，请咨询顾问",
      run: { session: { id: "advisor-last-check", mode: "agent" }, mode: "agent", task: "t", messages: [{ role: "user", content: "e" }] },
    },
    {
      label: "skill",
      call: { type: "skill", name: "bundled-skill" },
      prompt: "请读 bundled-skill 技能",
      run: { session: { id: "skill-last-check", mode: "agent" }, mode: "agent", task: "t" },
    },
  ];
  for (const item of cases) {
    const gatewayCalls = [];
    const contextTools = createContextToolExecutor({
      invoke: async (command) => {
        if (command === "skills_dir") return "/mem/skills";
        if (command === "read_dir") return [];
        if (command === "rea_module_state") return { enabled: false };
        throw new Error(`unexpected IPC: ${command}`);
      },
      gatewayClient: {
        async consultAdvisor() {
          gatewayCalls.push("advisor");
          return { advice: "x" };
        },
        async getSkill() {
          gatewayCalls.push("skill");
          return { name: "bundled-skill", body: "# body", path: "/bundled/SKILL.md", description: "" };
        },
      },
      setting: () => undefined,
    });
    const host = createWave3ContextHost({
      setting: () => undefined,
      memoryEnabled: () => false,
      refreshSettings: async () => {},
      invoke: async () => ({ enabled: false }),
      request: async () => ({ ok: true, context: "", root: "" }),
      notify: () => {},
      toolName: (toolCall) => toolCall.type,
      succeeded: (_toolCall, result) => result?.ok === true,
      contextTools,
    });
    const session = { id: item.run.session.id, project: "", mode: "agent" };
    await host.prepare(session, item.prompt, {}, {});
    const run = { ...item.run, session };
    host.bind(run);
    let checks = 0;
    const result = await host.tool(item.call, run, async () => assert.fail("must stay in context executor"), false, {
      beforeExecute: () => {
        checks += 1;
        // 第一次（宿主派发前）放行，第二次（执行器实际网关调用前）策略已收紧。
        return checks === 1 ? undefined : refuse;
      },
    });
    assert.equal(checks, 2, `${item.label} 派发前与副作用前都复核`);
    assert.equal(result?.status, "denied", `${item.label} denied`);
    assert.equal(result?.failure?.code, "APPROVAL_POLICY_CHANGED", `${item.label} 旧授权失效`);
    assert.equal(result?.attempted, false);
    assert.deepEqual(gatewayCalls, [], `${item.label} 不得发起网关调用`);
  }
});
