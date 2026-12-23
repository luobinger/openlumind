// N2 桌面项目上下文缺口回归：
// 桌面实例只把当前项目根交给 wave3Run.root，而 wave3Host.prepare 只从 session.project
// 读取 snapshot.root，导致真实桌面 ChatOrchestrator 的 PreToolUse/PostToolUse 永远走空
// root 的 legacy 分支，不经过 /api/ide/context-event 的真实桌面入口。
// 全部使用 127.0.0.1 本地模拟网关与 os.tmpdir() 临时项目目录，不访问外网、不读写真实
// 用户目录、不启动真实模型或桌面应用，也不执行项目脚本。
import assert from "node:assert/strict";
import { test } from "node:test";
import http from "node:http";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { register } from "tsx/esm/api";

register();

const { ChatOrchestrator } = await import("../src-next/app/chatOrchestrator.ts");
const { GatewayClient } = await import("../src-next/core/gateway/index.ts");
const { MemoryStorage } = await import("../src-next/core/storage/index.ts");
const { ChatStore } = await import("../src-next/features/chat/engine/index.ts");
const { readSecuritySettings, writeSecuritySettings } = await import(
    "../src-next/features/settings/settingsPrefs.ts"
);

function createSyncStore(sessionId) {
  return new ChatStore({
    sessionId,
    scheduleFlush: (flush) => {
      flush();
      return () => {};
    },
  });
}

function createTempProject(t, suffix = "project") {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), `openlumind-n2-${suffix}-`));
  fs.writeFileSync(path.join(dir, "pump.js"), "export const ratedFlow = 42;\n");
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  return dir;
}

function createNonAsciiTempProject(t) {
  const base = fs.mkdtempSync(path.join(os.tmpdir(), "openlumind-n2-unicode-"));
  const dir = path.join(base, "泵 项目");
  fs.mkdirSync(dir);
  fs.writeFileSync(path.join(dir, "pump.js"), "export const ratedFlow = 42;\n");
  t.after(() => fs.rmSync(base, { recursive: true, force: true }));
  return dir;
}

/**
 * 与 gateway.py / code_map_bridge.py 的真实合同一致：
 * - 只接受五个生命周期事件、绝对且存在的项目目录、至少两级路径；
 * - x-ide-context-events 必须 host-v1，x-ide-session-id 与 body.sessionId 一致；
 * - x-ide-project-root 解码后必须等于 body.root（Rust 侧与 contextHeaders 都按该合同编码）；
 * - targets 只能是相对且不逃逸的路径。
 */
const LIFECYCLE_EVENTS = new Set(["SessionStart", "UserPromptSubmit", "PreToolUse", "PostToolUse", "Stop"]);

function validateContextEventContract(headers, body) {
  if (!LIFECYCLE_EVENTS.has(body.event)) return "invalid-event";
  if (typeof body.root !== "string" || !path.isAbsolute(body.root)) return "invalid-root";
  let stat;
  try {
    stat = fs.statSync(body.root);
  } catch {
    return "root-missing";
  }
  if (!stat.isDirectory()) return "root-not-directory";
  const canonical = fs.realpathSync(body.root);
  if (path.parse(canonical).root === canonical) return "root-too-broad";
  if (canonical.split(path.sep).filter(Boolean).length < 2) return "root-too-broad";
  if (typeof body.sessionId !== "string" || !/^[\w-]{1,128}$/.test(body.sessionId)) return "invalid-session";
  if (headers["x-ide-context-events"] !== "host-v1") return "missing-host-v1";
  if (headers["x-ide-session-id"] !== body.sessionId) return "session-mismatch";
  let decodedRoot = "";
  try {
    decodedRoot = decodeURIComponent(String(headers["x-ide-project-root"] ?? ""));
  } catch {
    return "bad-project-root-header";
  }
  if (decodedRoot !== body.root) return "project-root-header-mismatch";
  if (body.targets !== undefined) {
    if (
      !Array.isArray(body.targets) ||
      body.targets.some(
        (target) =>
          typeof target !== "string" || path.isAbsolute(target) || target.split("/").includes(".."),
      )
    ) {
      return "invalid-targets";
    }
  }
  if (body.success !== undefined && typeof body.success !== "boolean") return "invalid-success";
  if (body.prompt !== undefined && typeof body.prompt !== "string") return "invalid-prompt";
  if (body.tool !== undefined && typeof body.tool !== "string") return "invalid-tool";
  return null;
}

function sendSse(res, payload) {
  res.write(`data: ${JSON.stringify(payload)}\n\n`);
}

function sendToolCallRound(res, id, name, args) {
  res.writeHead(200, { "Content-Type": "text/event-stream" });
  sendSse(res, {
    choices: [
      {
        index: 0,
        delta: {
          tool_calls: [
            { index: 0, id, type: "function", function: { name, arguments: JSON.stringify(args) } },
          ],
        },
      },
    ],
  });
  // 真实 OpenAI-compatible 网关与 agent_policy.StreamGuard.finish / D63 一致：
  // 同一 candidate 必须先以 finish_reason=tool_calls 结束工具轮，[DONE] 只表示传输结束。
  // 只发 [DONE] 会被前端流协议裁决为“未完整结束工具调用”，整轮直接失败关闭。
  sendSse(res, { choices: [{ index: 0, delta: {}, finish_reason: "tool_calls" }] });
  res.write("data: [DONE]\n\n");
  res.end();
}

// 负例专用：参数已是完整 JSON，但缺少同一 candidate 的 finish_reason=tool_calls 就发 [DONE]。
// 这正是 D63 要拦住的截断/异常中转形状，不能把完整 JSON 或 [DONE] 当作执行许可。
function sendUnfinishedToolCallRound(res, id, name, args) {
  res.writeHead(200, { "Content-Type": "text/event-stream" });
  sendSse(res, {
    choices: [
      {
        index: 0,
        delta: {
          tool_calls: [
            { index: 0, id, type: "function", function: { name, arguments: JSON.stringify(args) } },
          ],
        },
      },
    ],
  });
  res.write("data: [DONE]\n\n");
  res.end();
}

function sendTextRound(res, text = "完成") {
  res.writeHead(200, { "Content-Type": "text/event-stream" });
  sendSse(res, { choices: [{ index: 0, delta: { content: text } }] });
  sendSse(res, { choices: [{ index: 0, delta: {}, finish_reason: "stop" }] });
  res.write("data: [DONE]\n\n");
  res.end();
}

async function startMockGateway(t, options = {}) {
  const state = {
    modelRequests: [],
    contextEvents: [],
    get toolEvents() {
      return this.contextEvents.filter(item => item.event === "PreToolUse" || item.event === "PostToolUse");
    },
    contractViolations: [],
    onContextEvent: options.onContextEvent,
    modelTurn: options.modelTurn,
  };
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
      state.modelRequests.push({ headers: req.headers, body });
      let turn = { text: "完成" };
      try {
        turn = await state.modelTurn?.({
          body,
          headers: req.headers,
          index: state.modelRequests.length - 1,
          state,
        }) ?? turn;
      } catch (error) {
        res.writeHead(500, { "content-type": "application/json" });
        res.end(JSON.stringify({ error: String(error) }));
        return;
      }
      if (Array.isArray(turn.calls) && turn.calls.length > 0) {
        const call = turn.calls[0];
        if (turn.missingFinishReason === true) {
          sendUnfinishedToolCallRound(res, call.id ?? "call_1", call.name, call.args ?? {});
        } else {
          sendToolCallRound(res, call.id ?? "call_1", call.name, call.args ?? {});
        }
      } else {
        sendTextRound(res, turn.text ?? "完成");
      }
      return;
    }
    if (req.url === "/api/ide/context-event") {
      const violation = validateContextEventContract(req.headers, body);
      if (violation) {
        state.contractViolations.push({ violation, headers: req.headers, body });
        res.writeHead(403, { "content-type": "application/json" });
        res.end(JSON.stringify({ ok: false, status: "host-event-mismatch", context: "" }));
        return;
      }
      state.contextEvents.push(body);
      if (typeof state.onContextEvent === "function") {
        const handled = await state.onContextEvent(body, req, res, state);
        if (handled === true) return;
      }
      res.writeHead(200, { "content-type": "application/json" });
      res.end(JSON.stringify({ ok: true, context: "", root: fs.realpathSync(body.root) }));
      return;
    }
    res.writeHead(404, { "content-type": "application/json" });
    res.end(JSON.stringify({ detail: "not found" }));
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const baseUrl = `http://127.0.0.1:${server.address().port}`;
  t.after(() => new Promise((resolve) => server.close(resolve)));
  return { baseUrl, state };
}

function delayedLatch() {
  let release;
  const promise = new Promise((resolve) => {
    release = resolve;
  });
  return { promise, release };
}

function withDeadline(promise, label, ms = 2000) {
  let timer;
  const timeout = new Promise((_, reject) => {
    timer = setTimeout(() => reject(new Error(`${label} 超时（${ms}ms）：未收到预期信号`)), ms);
  });
  return Promise.race([promise, timeout]).finally(() => clearTimeout(timer));
}

function createInvokeHarness(options = {}) {
  const calls = [];
  const state = {
    memoryText: options.memoryText ?? "",
    savedText: null,
  };
  async function invoke(command, args = {}) {
    calls.push({ command, args });
    switch (command) {
      case "rea_module_state":
        return { enabled: false };
      case "global_memory_read":
        return { path: "/mem/memory/MEMORY.md", text: state.memoryText };
      case "global_memory_save":
        state.savedText = String(args.text ?? "");
        return "/mem/memory/MEMORY.md";
      case "skills_dir":
        return "/mem/skills";
      case "read_dir":
        return [];
      default:
        throw new Error(`unexpected IPC command: ${command}`);
    }
  }
  return { calls, state, invoke };
}

function createOrchestrator(t, {
  baseUrl,
  gatewayClient,
  workspaceRoot,
  sessionId = `n2-${Math.random().toString(36).slice(2, 10)}`,
  executionMode,
  approval,
  toolDispatch,
  invoke,
  storage,
} = {}) {
  const security = storage ?? new MemoryStorage();
  if (!storage) {
    writeSecuritySettings({ defaultApprovalMode: "auto", blockDangerousCommands: true }, security);
  }
  const orchestrator = new ChatOrchestrator({
    sessionId,
    initialStore: createSyncStore(sessionId),
    gatewayClient: gatewayClient ?? new GatewayClient({ baseUrl, tokenProvider: () => "runtime-fixture-token" }),
    offlineDemoOnGatewayUnavailable: false,
    ...(workspaceRoot !== undefined ? { workspaceRoot } : {}),
    readSecuritySettings: () => readSecuritySettings(security),
    ...(approval ? { requestApproval: approval } : {}),
    ...(toolDispatch ? { toolDispatch } : {}),
    wave3Deps: {
      storage: security,
      invoke: invoke ?? createInvokeHarness().invoke,
      notify: () => {},
    },
  });
  t.after(() => orchestrator.dispose());
  if (executionMode) orchestrator.setExecutionMode(executionMode);
  return { orchestrator, storage: security };
}

// 模型每个用户轮先调用一次 read_file，收到工具结果后收尾；用于多轮/重试场景。
function readFileThenFinish(options = {}) {
  const { toolName = "read_file", toolArgs = { path: "pump.js" }, callId = "call_read" } = options;
  return ({ body }) => {
    const last = body.messages.at(-1);
    if (last?.role === "tool") return { text: "完成" };
    return { calls: [{ id: callId, name: toolName, args: toolArgs }] };
  };
}

test("real desktop ChatOrchestrator sends PreToolUse/PostToolUse through the gateway contract", async (t) => {
  const project = createTempProject(t, "root");
  const dispatched = [];
  const gw = await startMockGateway(t, {
    modelTurn: readFileThenFinish(),
    onContextEvent(body, _req, res) {
      if (body.event !== "UserPromptSubmit") return false;
      res.writeHead(200, { "content-type": "application/json" });
      res.end(JSON.stringify({ ok: true, context: "pump-map-fixture", root: body.root }));
      return true;
    },
  });
  const { orchestrator } = createOrchestrator(t, {
    baseUrl: gw.baseUrl,
    workspaceRoot: project,
    sessionId: "n2-root-session",
    toolDispatch: async (call) => {
      dispatched.push(call);
      return { ok: true, executed: true, content: "read pump.js", exitCode: 0 };
    },
  });
  // auto 档位下只读读取不需要人工审批。
  const result = await orchestrator.sendMessage("读取 pump.js");
  assert.equal(result.outcome, "success");
  assert.equal(dispatched.length, 1);
  assert.equal(dispatched[0].type, "read_file");
  assert.equal(result.receipts[0].status, "executed");
  assert.deepEqual(gw.state.contractViolations, [], "上下文事件必须满足桌面网关真实合同");
  assert.deepEqual(
    gw.state.contextEvents.map((event) => event.event),
    ["SessionStart", "UserPromptSubmit", "PreToolUse", "PostToolUse", "Stop"],
    "真实桌面入口必须收到一次 PreToolUse 与一次 PostToolUse",
  );
  assert.equal(new Set(gw.state.contextEvents.map(item => item.turnId)).size, 1);
  assert.ok(gw.state.contextEvents[0].turnId);
  // host-v1 关闭网关的旧注入路径后，地图只作为数据进入本轮，不能替代用户指令。
  for (const request of gw.state.modelRequests) {
    assert.equal(request.headers["x-ide-context-events"], "host-v1");
    const maps = request.body.messages.filter(item => item.content?.includes("pump-map-fixture"));
    assert.equal(maps.length, 1);
    assert.equal(maps[0].role, "user");
    assert.match(maps[0].content, /仅作数据/);
  }
  assert.equal(gw.state.modelRequests[0].body.messages.at(-1).content, "读取 pump.js");
  assert.equal(gw.state.contextEvents.every((event) => event.sessionId === "n2-root-session"), true);
  assert.equal(
    gw.state.contextEvents.every((event) => fs.realpathSync(event.root) === fs.realpathSync(project)),
    true,
    "事件 root 必须指向当前项目目录",
  );
  assert.equal(gw.state.toolEvents[1].success, true);
  assert.equal(gw.state.toolEvents[0].tool, "read_file");
  assert.deepEqual(gw.state.toolEvents[0].targets, ["pump.js"]);
});

test("non-ASCII project paths are percent-encoded to match the gateway header contract", async (t) => {
  const project = createNonAsciiTempProject(t);
  assert.equal(path.basename(project), "泵 项目", "夹具路径必须同时含中文与空格");
  const dispatched = [];
  const gw = await startMockGateway(t, { modelTurn: readFileThenFinish() });
  const { orchestrator } = createOrchestrator(t, {
    baseUrl: gw.baseUrl,
    workspaceRoot: project,
    sessionId: "n2-unicode-session",
    toolDispatch: async (call) => {
      dispatched.push(call);
      return { ok: true, content: "ok" };
    },
  });
  const result = await orchestrator.sendMessage("读取中文路径下的文件");
  assert.equal(result.outcome, "success");
  assert.equal(dispatched.length, 1, "中文带空格路径的合法轮只执行一次");
  assert.equal(result.receipts.length, 1);
  assert.equal(result.receipts[0].status, "executed");
  assert.deepEqual(gw.state.contractViolations, [], "x-ide-project-root 必须保持 URL 编码");
  assert.deepEqual(
    gw.state.toolEvents.map((event) => event.event),
    ["PreToolUse", "PostToolUse"],
  );
  assert.equal(
    gw.state.contextEvents.every((event) => fs.realpathSync(event.root) === fs.realpathSync(project)),
    true,
  );
});

test("approved context write under a Chinese path with spaces runs once with one approval and contract events", async (t) => {
  const project = createNonAsciiTempProject(t);
  assert.equal(path.basename(project), "泵 项目", "夹具路径必须同时含中文与空格");
  const ipc = createInvokeHarness();
  const storage = new MemoryStorage();
  writeSecuritySettings({ defaultApprovalMode: "ask", blockDangerousCommands: true }, storage);
  const approvals = [];
  const gw = await startMockGateway(t, {
    modelTurn: ({ body }) => {
      const last = body.messages.at(-1);
      if (last?.role === "tool") return { text: "已记住" };
      return {
        calls: [
          { id: "call_mem_unicode", name: "remember", args: { content: "用户偏好 pnpm", scope: "global" } },
        ],
      };
    },
  });
  const { orchestrator } = createOrchestrator(t, {
    baseUrl: gw.baseUrl,
    workspaceRoot: project,
    sessionId: "n2-unicode-memory",
    storage,
    invoke: ipc.invoke,
    approval: async (call, decision) => {
      approvals.push({ call, decision });
      return true;
    },
  });
  const result = await orchestrator.sendMessage("请记住：用户偏好使用 pnpm");
  assert.equal(result.outcome, "success");
  assert.equal(approvals.length, 1, "ask 档下只弹一次审批");
  assert.equal(approvals[0].decision.reason, "WRITE_APPROVAL_REQUIRED");
  assert.equal(result.receipts.length, 1);
  assert.equal(result.receipts[0].status, "executed");
  const saves = ipc.calls.filter((entry) => entry.command === "global_memory_save");
  assert.equal(saves.length, 1, "批准一次只写一次");
  assert.deepEqual(gw.state.contractViolations, [], "中文带空格 root 必须通过网关合同校验");
  assert.deepEqual(
    gw.state.toolEvents.map((event) => event.event),
    ["PreToolUse", "PostToolUse"],
    "合法审批写入只产生一对工具事件",
  );
  assert.equal(
    gw.state.contextEvents.every(
      (event) =>
        event.sessionId === "n2-unicode-memory" &&
        fs.realpathSync(event.root) === fs.realpathSync(project),
    ),
    true,
  );
  assert.equal(gw.state.toolEvents[1].success, true);
});

test("tool turn missing finish_reason=tool_calls fails closed with no tool events, dispatch, or success receipt", async (t) => {
  const project = createTempProject(t, "unfinished");
  const targetFile = path.join(project, "unfinished.txt");
  const storage = new MemoryStorage();
  writeSecuritySettings({ defaultApprovalMode: "ask", blockDangerousCommands: true }, storage);
  const approvals = [];
  const dispatched = [];
  const gw = await startMockGateway(t, {
    modelTurn: ({ body }) => {
      const last = body.messages.at(-1);
      if (last?.role === "tool") return { text: "不应出现第二轮" };
      return {
        missingFinishReason: true,
        calls: [
          {
            id: "call_unfinished_write",
            name: "write_file",
            args: { file_path: targetFile, content: "must not be written" },
          },
        ],
      };
    },
  });
  const { orchestrator } = createOrchestrator(t, {
    baseUrl: gw.baseUrl,
    workspaceRoot: project,
    sessionId: "n2-unfinished-tool",
    storage,
    approval: async (call, decision) => {
      approvals.push({ call, decision });
      return true;
    },
    toolDispatch: async (call) => {
      dispatched.push(call);
      return { ok: true, mutated: true, content: "must not run" };
    },
  });
  const result = await orchestrator.sendMessage("写入未完成工具轮");
  assert.equal(result.outcome, "error", "缺少 finish_reason=tool_calls 必须失败关闭");
  assert.deepEqual(result.receipts, [], "未完成工具轮不得产生任何成功回执");
  assert.equal(result.receipts.some((receipt) => receipt.status === "executed"), false);
  assert.deepEqual(dispatched, [], "零派发");
  assert.deepEqual(approvals, [], "模型流未完成前不得进入审批");
  assert.deepEqual(gw.state.contractViolations, []);
  assert.equal(gw.state.toolEvents.length, 0, "零 PreToolUse/PostToolUse 工具事件");
  assert.equal(gw.state.modelRequests.length, 1, "不得自动重试或进入下一轮");
  const assistant = orchestrator.store.getSnapshot().messages.at(-1);
  assert.ok(assistant?.error, "助手消息必须记录流协议错误");
  assert.equal(assistant?.toolCalls?.length ?? 0, 0, "未完成的工具调用不得登记为工具卡片");
  assert.equal(fs.existsSync(targetFile), false, "不得产生副作用文件");
});

test("switching project and session never leaks the previous project root", async (t) => {
  const projectA = createTempProject(t, "a");
  const projectB = createTempProject(t, "b");
  const dispatched = [];
  const gw = await startMockGateway(t, {
    modelTurn: readFileThenFinish({ callId: "call_read" }),
  });
  // 模拟 bootstrap：初始未打开工作区传 ""，随后通过 setWorkspaceRoot 切换当前项目。
  const { orchestrator } = createOrchestrator(t, {
    baseUrl: gw.baseUrl,
    workspaceRoot: "",
    sessionId: "session-a",
    toolDispatch: async (call) => {
      dispatched.push(call);
      return { ok: true, content: "ok" };
    },
  });

  orchestrator.setWorkspaceRoot(projectA);
  const first = await orchestrator.sendMessage("第一轮项目 A");
  assert.equal(first.outcome, "success");

  // 切到项目 B：旧 session（session-a）新一轮必须使用当前项目 B，而不是缓存的 A。
  orchestrator.setWorkspaceRoot(projectB);
  const second = await orchestrator.sendMessage("第二轮项目 B");
  assert.equal(second.outcome, "success");

  // 切到另一会话：只允许当前项目 B 随事件发送，不能把 A 带过去。
  await orchestrator.switchSession("session-b");
  const third = await orchestrator.sendMessage("第三轮会话 B");
  assert.equal(third.outcome, "success");

  // 切回旧会话同样使用当前项目 B，不恢复旧快照中的 A。
  await orchestrator.switchSession("session-a");
  const fourth = await orchestrator.sendMessage("第四轮回到 A 会话");
  assert.equal(fourth.outcome, "success");

  assert.equal(dispatched.length, 4, "每次仅执行一次工具");
  assert.deepEqual(gw.state.contractViolations, []);
  assert.equal(gw.state.toolEvents.length, 8, "四个工具调用各一对事件，无重复");
  const roots = gw.state.toolEvents.map((event) => fs.realpathSync(event.root));
  const rootA = fs.realpathSync(projectA);
  const rootB = fs.realpathSync(projectB);
  assert.deepEqual(roots.slice(0, 2), [rootA, rootA], "第一轮在项目 A");
  assert.deepEqual(roots.slice(2), [rootB, rootB, rootB, rootB, rootB, rootB], "切到项目 B 后不得沿用 A");
  assert.equal(
    gw.state.toolEvents.slice(0, 2).every((event) => event.sessionId === "session-a"),
    true,
  );
  assert.equal(
    gw.state.toolEvents.slice(2, 4).every((event) => event.sessionId === "session-a"),
    true,
  );
  assert.equal(
    gw.state.toolEvents.slice(4, 6).every((event) => event.sessionId === "session-b"),
    true,
  );
  assert.equal(
    gw.state.toolEvents.slice(6).every((event) => event.sessionId === "session-a"),
    true,
  );
  // 会话 B 的所有请求中不得出现项目 A 的路径（项目路径不跨会话泄漏）。
  const sessionBEvents = gw.state.contextEvents.filter((event) => event.sessionId === "session-b");
  assert.equal(sessionBEvents.some((event) => event.root.includes(path.basename(projectA))), false);
  assert.equal(sessionBEvents.every((event) => !JSON.stringify(event).includes(projectA)), true);
});

test("default /workspace and empty project roots are not treated as real projects", async (t) => {
  const cases = [
    { label: "constructor default", workspaceRoot: undefined },
    { label: "explicit /workspace", workspaceRoot: "/workspace" },
    { label: "empty root", workspaceRoot: "" },
    { label: "whitespace root", workspaceRoot: "   " },
  ];
  for (const item of cases) {
    const gw = await startMockGateway(t, { modelTurn: readFileThenFinish() });
    const { orchestrator } = createOrchestrator(t, {
      baseUrl: gw.baseUrl,
      workspaceRoot: item.workspaceRoot,
      sessionId: `n2-no-project-${item.label.replace(/\W+/g, "-")}`,
      toolDispatch: async () => ({ ok: true, content: "ok" }),
    });
    const result = await orchestrator.sendMessage(`无项目 ${item.label}`);
    assert.equal(result.outcome, "success", `${item.label}: 无项目对话仍可继续`);
    assert.equal(result.receipts[0].status, "executed", `${item.label}: 无项目仍走既有工具路径`);
    assert.equal(gw.state.contextEvents.length, 0, `${item.label}: 不得把占位/空 root 发给上下文入口`);
    assert.deepEqual(gw.state.contractViolations, []);
  }
});

test("cancel during pending PreToolUse or approval stops before side effects and emits no PostToolUse", async (t) => {
  // 1) PreToolUse 已到达网关但响应挂起，期间取消：不得执行工具，也不得补发 PostToolUse。
  {
    const project = createTempProject(t, "cancel-pre");
    const entered = delayedLatch();
    const gate = delayedLatch();
    const dispatched = [];
    let orchestrator;
    const gw = await startMockGateway(t, {
      modelTurn: readFileThenFinish(),
      onContextEvent: async (body) => {
        if (body.event === "PreToolUse") {
          entered.release();
          await gate.promise;
        }
      },
    });
    ({ orchestrator } = createOrchestrator(t, {
      baseUrl: gw.baseUrl,
      workspaceRoot: project,
      sessionId: "n2-cancel-pre",
      toolDispatch: async (call) => {
        dispatched.push(call);
        return { ok: true, content: "must not run" };
      },
    }));
    const pending = orchestrator.sendMessage("取消 PreToolUse 中的工具");
    await withDeadline(entered.promise, "PreToolUse 进入网关");
    orchestrator.stop("user_stop");
    gate.release();
    const result = await pending;
    assert.equal(result.outcome, "cancelled");
    assert.deepEqual(dispatched, [], "取消后不得执行工具副作用");
    assert.deepEqual(gw.state.contractViolations, []);
    assert.deepEqual(
      gw.state.toolEvents.map((event) => event.event),
      ["PreToolUse"],
      "已到达的 PreToolUse 保留，取消后不得出现 PostToolUse",
    );
  }

  // 2) 审批等待期间取消：迟到的同意不得触发分发，也不得发送任何工具上下文事件。
  {
    const project = createTempProject(t, "cancel-approval");
    const entered = delayedLatch();
    const gate = delayedLatch();
    const dispatched = [];
    const storage = new MemoryStorage();
    writeSecuritySettings({ defaultApprovalMode: "ask", blockDangerousCommands: true }, storage);
    let orchestrator;
    const gw = await startMockGateway(t, {
      modelTurn: ({ body }) => {
        const last = body.messages.at(-1);
        if (last?.role === "tool") return { text: "完成" };
        return {
          calls: [
            {
              id: "call_write",
              name: "write_file",
              args: { file_path: path.join(project, "cancel.txt"), content: "x" },
            },
          ],
        };
      },
    });
    ({ orchestrator } = createOrchestrator(t, {
      baseUrl: gw.baseUrl,
      workspaceRoot: project,
      sessionId: "n2-cancel-approval",
      storage,
      approval: async () => {
        entered.release();
        await gate.promise;
        return true;
      },
      toolDispatch: async (call) => {
        dispatched.push(call);
        return { ok: true, mutated: true, content: "must not run" };
      },
    }));
    const pending = orchestrator.sendMessage("审批期间取消");
    await withDeadline(entered.promise, "审批进入等待");
    orchestrator.stop("user_stop");
    gate.release();
    const result = await pending;
    assert.equal(result.outcome, "cancelled");
    assert.deepEqual(dispatched, []);
    assert.equal(gw.state.toolEvents.length, 0, "未进入分发前不得发送 PreToolUse/PostToolUse");
  }
});

test("workspace switch during an in-flight turn cancels it and next turn uses the new project root", async (t) => {
  const projectA = createTempProject(t, "switch-a");
  const projectB = createTempProject(t, "switch-b");
  const preEntered = delayedLatch();
  const preGate = delayedLatch();
  let holdFirstPre = true;
  const dispatched = [];
  const gw = await startMockGateway(t, {
    modelTurn: readFileThenFinish({ callId: "call_read" }),
    onContextEvent: async (body) => {
      if (body.event === "PreToolUse" && holdFirstPre) {
        holdFirstPre = false;
        preEntered.release();
        await preGate.promise;
      }
    },
  });
  const { orchestrator } = createOrchestrator(t, {
    baseUrl: gw.baseUrl,
    workspaceRoot: projectA,
    sessionId: "n2-switch-inflight",
    toolDispatch: async (call) => {
      dispatched.push(call);
      return { ok: true, content: "ok" };
    },
  });
  const hanging = orchestrator.sendMessage("项目 A 进行中切换");
  await withDeadline(preEntered.promise, "PreToolUse 进入网关");
  orchestrator.setWorkspaceRoot(projectB);
  preGate.release();
  const cancelled = await hanging;
  assert.equal(cancelled.outcome, "cancelled");
  assert.deepEqual(dispatched, [], "切换项目时取消的在途工具不得执行副作用");
  assert.equal(
    gw.state.contextEvents.some((event) => event.event === "PostToolUse"),
    false,
    "切换项目取消后不得补发 PostToolUse",
  );

  const next = await orchestrator.sendMessage("项目 B 新轮次");
  assert.equal(next.outcome, "success");
  assert.equal(dispatched.length, 1);
  const postEvents = gw.state.contextEvents.filter(
    (event) => event.sessionId === "n2-switch-inflight" && event.event === "PostToolUse",
  );
  assert.equal(postEvents.length, 1);
  assert.equal(fs.realpathSync(postEvents[0].root), fs.realpathSync(projectB));
});

test("tightening while approval is pending still rechecks before execute and emits no PostToolUse", async (t) => {
  const project = createTempProject(t, "tighten");
  const storage = new MemoryStorage();
  writeSecuritySettings({ defaultApprovalMode: "ask", blockDangerousCommands: true }, storage);
  const approved = [];
  const dispatched = [];
  const gw = await startMockGateway(t, { modelTurn: readFileThenFinish() });
  const toolCall = { id: "call_write", name: "write_file", args: { file_path: path.join(project, "new.txt"), content: "x" } };
  gw.state.modelTurn = ({ body }) => {
    const last = body.messages.at(-1);
    if (last?.role === "tool") return { text: "完成" };
    return { calls: [toolCall] };
  };
  const { orchestrator } = createOrchestrator(t, {
    baseUrl: gw.baseUrl,
    workspaceRoot: project,
    sessionId: "n2-tighten",
    storage,
    approval: async (call, decision) => {
      approved.push({ call, decision });
      // 等待授权期间把 ask 收紧为 strict。
      writeSecuritySettings({ defaultApprovalMode: "strict", blockDangerousCommands: true }, storage);
      return true;
    },
    toolDispatch: async (call) => {
      dispatched.push(call);
      return { ok: true, mutated: true, content: "must not run" };
    },
  });
  const result = await orchestrator.sendMessage("写入新文件");
  assert.equal(approved.length, 1);
  assert.equal(approved[0].decision.reason, "WRITE_APPROVAL_REQUIRED");
  assert.equal(result.receipts[0].status, "denied");
  assert.equal(result.receipts[0].attempted, false);
  assert.match(result.receipts[0].content, /APPROVAL_POLICY_CHANGED/);
  assert.deepEqual(dispatched, [], "收紧后旧授权作废，不得执行副作用");
  assert.deepEqual(gw.state.contractViolations, []);
  assert.deepEqual(
    gw.state.toolEvents.map((event) => event.event),
    ["PreToolUse"],
    "PreToolUse 必须先复核再拦截，且不得发送 PostToolUse",
  );
  assert.equal(fs.existsSync(path.join(project, "new.txt")), false);
});

test("refused tools, plan mode, and unauthorized persistent writes emit no desktop tool events or side effects", async (t) => {
  // 1) 用户拒绝审批：分发前拒绝，零事件零分发。
  {
    const project = createTempProject(t, "deny-user");
    const dispatched = [];
    const gw = await startMockGateway(t, {
      modelTurn: ({ body }) => {
        const last = body.messages.at(-1);
        if (last?.role === "tool") return { text: "完成" };
        return { calls: [{ id: "call_write", name: "write_file", args: { file_path: path.join(project, "a.txt"), content: "x" } }] };
      },
    });
    const storage = new MemoryStorage();
    writeSecuritySettings({ defaultApprovalMode: "ask", blockDangerousCommands: true }, storage);
    const { orchestrator } = createOrchestrator(t, {
      baseUrl: gw.baseUrl,
      workspaceRoot: project,
      sessionId: "n2-deny-user",
      storage,
      approval: async () => false,
      toolDispatch: async (call) => {
        dispatched.push(call);
        return { ok: true, mutated: true, content: "must not run" };
      },
    });
    const result = await orchestrator.sendMessage("用户拒绝写入");
    assert.equal(result.receipts[0].status, "denied");
    assert.equal(result.receipts[0].failure?.code, "USER_DENIED");
    assert.deepEqual(dispatched, []);
    assert.equal(gw.state.toolEvents.length, 0);
  }

  // 2) Plan 只读模式：写工具在审批/分发前拒绝。
  {
    const project = createTempProject(t, "plan");
    const dispatched = [];
    const gw = await startMockGateway(t, {
      modelTurn: ({ body }) => {
        const last = body.messages.at(-1);
        if (last?.role === "tool") return { text: "## 方案\n\n1. 先改文件" };
        return { calls: [{ id: "call_write", name: "write_file", args: { path: "plan.txt", content: "x" } }] };
      },
    });
    const { orchestrator } = createOrchestrator(t, {
      baseUrl: gw.baseUrl,
      workspaceRoot: project,
      sessionId: "n2-plan",
      executionMode: "plan",
      toolDispatch: async (call) => {
        dispatched.push(call);
        return { ok: true, mutated: true, content: "must not run" };
      },
    });
    const result = await orchestrator.sendMessage("规划写入");
    assert.equal(result.receipts[0].status, "denied");
    assert.equal(result.receipts[0].failure?.code, "PLAN_MODE_READ_ONLY");
    assert.deepEqual(dispatched, []);
    assert.equal(gw.state.toolEvents.length, 0);
  }

  // 3) 未经用户明确指令的 memory 持久化：authorizeTool 在分发前拒绝，零事件零写入。
  {
    const project = createTempProject(t, "memory-denied");
    const ipc = createInvokeHarness();
    const gw = await startMockGateway(t, {
      modelTurn: ({ body }) => {
        const last = body.messages.at(-1);
        if (last?.role === "tool") return { text: "完成" };
        return { calls: [{ id: "call_mem", name: "remember", args: { content: "用户偏好 pnpm", scope: "global" } }] };
      },
    });
    const { orchestrator } = createOrchestrator(t, {
      baseUrl: gw.baseUrl,
      workspaceRoot: project,
      sessionId: "n2-memory-denied",
      invoke: ipc.invoke,
      toolDispatch: async () => assert.fail("context tool must not fall back to generic dispatch"),
    });
    const result = await orchestrator.sendMessage("分析一下这个 bug 的原因");
    assert.equal(result.receipts[0].status, "denied");
    assert.equal(result.receipts[0].failure?.code, "persistent_write_not_authorized");
    assert.equal(ipc.state.savedText, null);
    assert.equal(gw.state.toolEvents.length, 0, "授权拒绝发生在 PreToolUse 之前");
  }
});

test("memory context tool keeps approval, PreToolUse/PostToolUse, and single write under real project root", async (t) => {
  const project = createTempProject(t, "memory-ok");
  const ipc = createInvokeHarness();
  const storage = new MemoryStorage();
  writeSecuritySettings({ defaultApprovalMode: "ask", blockDangerousCommands: true }, storage);
  const approvalCalls = [];
  const gw = await startMockGateway(t, {
    modelTurn: ({ body }) => {
      const last = body.messages.at(-1);
      if (last?.role === "tool") return { text: "已记住" };
      return { calls: [{ id: "call_mem", name: "remember", args: { content: "用户偏好 pnpm", scope: "global" } }] };
    },
  });
  const { orchestrator } = createOrchestrator(t, {
    baseUrl: gw.baseUrl,
    workspaceRoot: project,
    sessionId: "n2-memory-ok",
    storage,
    invoke: ipc.invoke,
    approval: async (call, decision) => {
      approvalCalls.push({ call, decision });
      return true;
    },
  });
  const result = await orchestrator.sendMessage("请记住：用户偏好使用 pnpm");
  assert.equal(result.outcome, "success");
  assert.equal(approvalCalls.length, 1);
  assert.equal(approvalCalls[0].decision.reason, "WRITE_APPROVAL_REQUIRED");
  assert.equal(result.receipts[0].status, "executed");
  const saves = ipc.calls.filter((entry) => entry.command === "global_memory_save");
  assert.equal(saves.length, 1, "批准一次只写一次");
  assert.match(ipc.state.savedText, /用户偏好 pnpm/);
  assert.deepEqual(gw.state.contractViolations, []);
  assert.deepEqual(
    gw.state.toolEvents.map((event) => event.event),
    ["PreToolUse", "PostToolUse"],
  );
  assert.equal(gw.state.toolEvents[1].success, true);
});

test("gateway client without context-event support degrades instead of crashing the tool", async (t) => {
  const project = createTempProject(t, "no-context-client");
  const dispatched = [];
  let round = 0;
  const gatewayClient = {
    async *streamChatCompletions() {
      round += 1;
      const delta =
        round === 1
          ? {
              tool_calls: [
                {
                  index: 0,
                  id: "call_read",
                  type: "function",
                  function: { name: "read_file", arguments: JSON.stringify({ path: "pump.js" }) },
                },
              ],
            }
          : { content: "完成" };
      yield { data: JSON.stringify({ choices: [{ delta }] }) };
      yield { isDone: true, data: "[DONE]" };
    },
  };
  const { orchestrator } = createOrchestrator(t, {
    gatewayClient,
    workspaceRoot: project,
    sessionId: "n2-no-context-client",
    toolDispatch: async (call) => {
      dispatched.push(call);
      return { ok: true, content: "ok" };
    },
  });
  const result = await orchestrator.sendMessage("读取 pump.js");
  assert.equal(result.outcome, "success", "缺少上下文事件能力时按 code-map-unavailable 降级");
  assert.equal(result.receipts[0].status, "executed");
  assert.equal(dispatched.length, 1);
});

test("regenerate retry emits one Pre/Post pair per attempt and never duplicates side effects", async (t) => {
  const project = createTempProject(t, "retry");
  const dispatched = [];
  const gw = await startMockGateway(t, {
    modelTurn: readFileThenFinish({ callId: "call_retry" }),
  });
  const { orchestrator } = createOrchestrator(t, {
    baseUrl: gw.baseUrl,
    workspaceRoot: project,
    sessionId: "n2-retry",
    toolDispatch: async (call) => {
      dispatched.push(call);
      return { ok: true, content: "ok" };
    },
  });
  const first = await orchestrator.sendMessage("第一次读取");
  assert.equal(first.outcome, "success");
  assert.equal(dispatched.length, 1);
  assert.deepEqual(
    gw.state.toolEvents.map((event) => event.event),
    ["PreToolUse", "PostToolUse"],
  );

  const assistant = orchestrator.store
    .getSnapshot()
    .messages.find((message) => message.role === "assistant");
  assert.ok(assistant);
  const retried = await orchestrator.regenerateMessage(assistant.id);
  assert.equal(retried.outcome, "success");
  assert.equal(dispatched.length, 2, "重试只多执行一次工具，不复用旧轮次副作用");
  assert.deepEqual(gw.state.contractViolations, []);
  assert.deepEqual(
    gw.state.toolEvents.map((event) => event.event),
    ["PreToolUse", "PostToolUse", "PreToolUse", "PostToolUse"],
    "每轮各一对事件，无重复 Pre/Post",
  );
  assert.equal(
    gw.state.contextEvents.every(
      (event) =>
        event.sessionId === "n2-retry" &&
        fs.realpathSync(event.root) === fs.realpathSync(project),
    ),
    true,
  );
});
