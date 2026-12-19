import { test } from "node:test";
import assert from "node:assert/strict";
import { register } from "tsx/esm/api";
register();

const { ChatOrchestrator } = await import("../src-next/app/chatOrchestrator.ts");
const { ChatStore, resolveActivePlanOffer, PLAN_EXECUTION_PROMPT_PREFIX } =
  await import("../src-next/features/chat/engine/index.ts");
const { checkToolCapability, advertisedStaticToolNames } = await import("../src-next/features/agent/toolContract.ts");
const { isReadOnlyQueryCall } = await import("../src-next/features/agent/evidenceLedger.ts");
const enter = "enter_plan_mode";
const exit = "exit_plan_mode";
const write = ["write_file", { path: "unsafe.txt", content: "no" }];
const summary = "## 仅此方案\n\n1. 核对 README。";
const offer = chat => resolveActivePlanOffer(chat.store.getSnapshot().messages);

function fixture(t, turns, options = {}) {
  const requests = [], dispatched = [], approvals = [], events = [];
  const chat = new ChatOrchestrator({
    sessionId: "ak",
    offlineDemoOnGatewayUnavailable: false,
    wave3Deps: { invoke: async () => ({ enabled: false }) },
    gatewayClient: {
      async *streamChatCompletions(request) {
        requests.push(request);
        const { text = "", calls = [], finish = calls.length ? "tool_calls" : "stop", done = true, before } =
          turns.shift() ?? { text: "未预期的请求" };
        await before?.(chat);
        const delta = { content: text, tool_calls: calls.map(([name, args = {}, id], index) => ({
          index, id: id ?? "id-" + requests.length + "-" + index,
          function: { name, arguments: typeof args === "string" ? args : JSON.stringify(args) },
        })) };
        yield { data: JSON.stringify({ choices: [{ delta, finish_reason: finish }] }) };
        if (done) yield { isDone: true };
      },
    },
    toolDispatch: async call => { dispatched.push(call.type); return { ok: true, content: "ok" }; },
    requestApproval: async call => { approvals.push(call.type); return false; },
    sessionsPersist: { async appendTranscriptEvent(_, event) { events.push(event); } },
    ...options,
  });
  t.after(() => chat.dispose());
  return { chat, requests, dispatched, approvals, events };
}

// 单独测模式开关漏掉同批旧授权、下一轮旧头和调用回执的错配。
test("AK63 enter narrows the batch and next request, only the displayed exit plan can execute once", async t => {
  const { chat, requests, dispatched, approvals, events } = fixture(t, [
    { text: "先调查", calls: [[enter], write, ["read_file", { path: "README.md" }]] },
    { text: "草稿不能混入", calls: [[exit, { summary }], write] },
    { calls: [["read_file", { path: "README.md" }]] },
    { text: "完成" },
  ]);
  const result = await chat.sendMessage("规划");
  assert.equal(chat.getExecutionMode(), "plan");
  assert.equal(result.outcome, "success");
  assert.deepEqual(result.receipts.map(r => r.status), ["executed", "denied", "executed", "executed", "denied"]);
  assert.deepEqual(dispatched, ["read_file"]);
  assert.deepEqual(approvals, []);
  assert.deepEqual(requests.map(r => r.headers.mode), ["agent", "plan"]);
  assert.ok(requests[1].headers.tools.split(",").includes(exit));
  assert.ok(!requests[1].headers.tools.split(",").includes("write_file"));
  assert.match(requests[1].body.messages.find(m => m.role === "tool").content, /Plan/);
  const plan = offer(chat);
  assert.equal(plan?.content, summary);
  assert.equal(events.at(-1).content, summary);
  assert.equal(events.at(-1)._ideMeta.planOffer, true);
  assert.equal(await chat.executePlan(plan.id, "ak", "旧正文"), null);
  const execution = chat.executePlan(plan.id, "ak", summary);
  assert.equal(await chat.executePlan(plan.id, "ak", summary), null);
  assert.equal((await execution).outcome, "success");
  assert.equal(requests[2].headers.mode, "agent");
  assert.equal(requests[2].body.messages.at(-1).content, PLAN_EXECUTION_PROMPT_PREFIX + "\n\n" + summary);
  assert.deepEqual(dispatched, ["read_file", "read_file"]);
});

test("AK63 catalog modes, read-only classification and strict capability scope", () => {
  for (const gatewayMode of ["agent", "ui", "plan", "chat", "ask", "subagent", "explorer", "reviewer", ""]) {
    for (const [type, mode] of [[enter, "agent"], [exit, "plan"]]) {
      const call = type === enter ? { type } : { type, summary };
      assert.equal(advertisedStaticToolNames({ gatewayMode }).includes(type), gatewayMode === mode);
      assert.equal(checkToolCapability(call, { gatewayMode }).allowed, gatewayMode === mode);
      assert.equal(isReadOnlyQueryCall(call), true);
    }
  }
});

test("AK63 absent summary uses only the complete exit message", async t => {
  const { chat } = fixture(t, [{ text: "前言", calls: [[enter]] }, { text: summary, calls: [[exit]] }]);
  await chat.sendMessage("规划");
  assert.equal(offer(chat)?.content, summary);
});

// 被拒绝的 exit 不能借模型后续一句普通文本退回手动方案路径。
test("AK63 invalid exits, conflicting summaries and truncated streams never offer execution", async t => {
  for (const turn of [
    { calls: [[exit, { summary, approved: true }]] },
    { calls: [[exit, { summary, type: exit }]] },
    { calls: [[exit, { summary: " " }]] },
    { calls: [[exit, '{"summary":']], text: "残文" },
    { calls: [[exit, { summary }], [exit, { summary: "另一份" }]] },
    { calls: [[exit, { summary }]], finish: "length" },
    { calls: [[exit, { summary }]], finish: null, done: false },
  ]) {
    const { chat, dispatched } = fixture(t, [turn, { text: "兜底文案" }]);
    chat.setExecutionMode("plan");
    await chat.sendMessage("规划");
    assert.equal(offer(chat), null, JSON.stringify(turn));
    assert.equal(chat.getExecutionMode(), "plan");
    assert.deepEqual(dispatched, []);
  }
});

test("AK63 cancellation after enter, retry and session switch keep Plan scoped to its session", async t => {
  const { chat, requests, dispatched } = fixture(t, [
    { calls: [[enter]] }, { before: c => c.stop(), calls: [[exit, { summary }]] },
    { calls: [write, [exit, { summary }]] },
  ]);
  assert.equal((await chat.sendMessage("规划")).outcome, "cancelled");
  assert.equal(offer(chat), null);
  await chat.switchSession("b");
  assert.equal(chat.getExecutionMode(), "agent");
  await chat.switchSession("ak");
  assert.equal(chat.getExecutionMode(), "plan");
  await chat.regenerateMessage(chat.store.getSnapshot().messages.at(-1).id);
  assert.equal(requests.at(-1).headers.mode, "plan");
  assert.deepEqual(dispatched, []);
  const plan = offer(chat);
  assert.equal(plan.content, summary);
  chat.setExecutionMode("ask");
  assert.equal(await chat.executePlan(plan.id), null);
});

test("AK63 replayed snapshots cannot reuse a stale turn id for a different plan", async t => {
  const initialStore = new ChatStore({ sessionId: "ak", initialMessages: [
    { id: "assistant-turn-1", role: "assistant", content: "旧方案", settled: true, toolCalls: [], planOffer: true },
  ] });
  const { chat } = fixture(t, [{ calls: [[exit, { summary }]] }], { initialStore });
  await chat.sendMessage("重新规划");
  assert.notEqual(offer(chat)?.id, "assistant-turn-1");
  assert.equal(await chat.executePlan("assistant-turn-1"), null);
  assert.equal(offer(chat)?.content, summary);
});

// 同一请求的 enter 不会追溯授权 Agent 从未收到声明的 exit，下一轮重新下发后才能提交。
test("AK63 undeclared exit, missing body and premature confirmation stay read-only", async t => {
  const { chat, requests, dispatched } = fixture(t, [
    { calls: [[enter], [exit, { summary }], write] },
    { calls: [[exit]] },
    { text: "不得视为用户已确认" },
    { calls: [[exit, { summary }]] },
  ]);
  const result = await chat.sendMessage("规划");
  assert.deepEqual(result.receipts.map(r => r.status), ["executed", "denied", "denied", "denied"]);
  assert.deepEqual(requests.map(r => r.headers.mode), ["agent", "plan", "plan"]);
  assert.equal(offer(chat), null);
  await chat.sendMessage("重新提交");
  assert.equal(offer(chat).content, summary);
  assert.deepEqual(dispatched, []);
});

test("AK63 approved plan still requires strict write approval", async t => {
  const { chat, approvals, dispatched } = fixture(t, [
    { calls: [[enter]] }, { calls: [[exit, { summary }]] }, { calls: [write] }, { text: "已拒绝" },
  ], { readSecuritySettings: () => ({ defaultApprovalMode: "strict", blockDangerousCommands: true }) });
  await chat.sendMessage("规划");
  assert.deepEqual(approvals, []);
  const result = await chat.executePlan(offer(chat).id);
  assert.equal(result.receipts[0].failure.code, "USER_DENIED");
  assert.deepEqual(approvals, ["write_file"]);
  assert.deepEqual(dispatched, []);
});

test("AK63 Ask and illegal mode calls cannot submit plans or change permissions", async t => {
  for (const [mode, calls] of [
    ["ask", [[enter], [exit, { summary }]]], ["agent", [[exit, { summary }]]],
    ["agent", [[enter, { approved: true }]]], ["plan", [[enter]]],
  ]) {
    const { chat, requests, dispatched } = fixture(t, [{ calls }, { text: "未执行" }]);
    chat.setExecutionMode(mode);
    const result = await chat.sendMessage("检查");
    if (mode === "ask") {
      assert.equal(requests[0].headers.tools, "");
      assert.equal(result.outcome, "error");
    } else {
      assert.equal(result.receipts[0].status, "denied");
      assert.equal(result.receipts[0].attempted, false);
    }
    assert.equal(chat.getExecutionMode(), mode);
    assert.equal(offer(chat), null);
    assert.deepEqual(dispatched, []);
  }
});

// 连接中断时先后两段工具参数只能执行一次。即使已有 finish_reason，失败的续传也不得生成方案卡。
test("AK63 GatewayClient resumes Plan at the recorded byte, never reuses Agent permissions", async t => {
  const { GatewayClient } = await import("../src-next/core/gateway/index.ts");
  const frame = (delta, finish_reason = null) =>
    "data: " + JSON.stringify({ choices: [{ delta, finish_reason }] }) + "\n\n";
  const done = "data: [DONE]\n\n";
  const call = (id, name, args, index = 0) => ({ id, index, function: { name, arguments: JSON.stringify(args) } });
  for (const success of [true, false]) {
    const paths = [], modes = [];
    const prefix = frame({ tool_calls: [call("exit", exit, { summary }), call("late", ...write, 1)] }, "tool_calls");
    const gatewayClient = new GatewayClient({
      baseUrl: "http://127.0.0.1:1",
      fetch: async (url, init) => {
        const path = new URL(url).pathname;
        paths.push(path);
        let data;
        if (path === "/v1/stream/resume") {
          assert.equal(JSON.parse(init.body).offset, Buffer.byteLength(prefix));
          data = success ? done : 'data: {"error":{"message":"fixture"}}\n\n' + done;
        } else {
          modes.push(new Headers(init.headers).get("x-ide-mode"));
          data = modes.length === 1 ? frame({ tool_calls: [call("enter", enter, {})] }, "tool_calls") + done :
            modes.length === 2 ? prefix : frame({ content: "异常请求" }, "stop") + done;
        }
        return new Response(data, { headers: { "content-type": "text/event-stream" } });
      },
    });
    const { chat, dispatched } = fixture(t, [], { gatewayClient });
    const result = await chat.sendMessage("规划");
    assert.deepEqual(modes, ["agent", "plan"]);
    assert.equal(paths.at(-1), "/v1/stream/resume");
    assert.equal(result.outcome, success ? "success" : "error");
    assert.equal(offer(chat)?.content, success ? summary : undefined);
    assert.equal(chat.getExecutionMode(), "plan");
    assert.deepEqual(dispatched, []);
  }
});

test("AK63 replay requires an actual offer, invalidates confirmation after changing workspace", async t => {
  const events = [
    { role: "user", content: "规划" },
    { role: "assistant", content: summary, _ideMeta: { planOffer: true },
      toolCalls: [{ id: "exit", name: exit, argumentsText: "{}", status: "completed" }] },
  ];
  const { chat } = fixture(t, [], { transcriptLoader: async () => events });
  await chat.switchSession("old");
  const id = offer(chat).id;
  chat.setWorkspaceRoot("/other/fixture");
  assert.equal(await chat.executePlan(id, "old", summary), null);
  await chat.switchSession("other");
  events[1].interrupted = true;
  await chat.switchSession("interrupted");
  assert.equal(offer(chat), null);
  assert.equal(chat.getExecutionMode(), "plan");
});

test("AK63 exit cannot leak through a failed transcript write", async t => {
  const { chat } = fixture(t, [{ calls: [[enter]] }, { calls: [[exit, { summary }]] }], {
    sessionsPersist: { async appendTranscriptEvent(_, entry) {
      if (entry.role === "assistant") throw new Error("fixture");
    } },
  });
  const result = await chat.sendMessage("规划");
  assert.equal(result.outcome, "error");
  assert.equal(offer(chat), null);
  assert.equal(chat.getExecutionMode(), "plan");
});

// 用户在 Agent 返回中途切成 Plan，不能把未走 Plan 流校验的普通答复当作方案。
test("AK63 changing the selector during an Agent stream cannot turn truncated text into a plan", async t => {
  const { chat } = fixture(t, [
    { text: "截断", finish: "length", before: c => c.setExecutionMode("plan") },
  ]);
  await chat.sendMessage("核对");
  assert.equal(offer(chat), null);
  assert.equal(chat.getExecutionMode(), "plan");
});

test("AK63 desktop subagent cannot request or invoke either plan control", async t => {
  const { createDesktopAgent, createApprovalQueue } = await import("../src-next/app/desktopAgent.ts");
  const requests = [];
  const queue = createApprovalQueue();
  const agent = createDesktopAgent({
    getWorkspaceRoot: () => "/fixture",
    resolveModel: () => "fixture",
    requestApproval: queue.requestApproval,
    ipcPorts: {},
    gatewayClient: {
      async *streamChatCompletions(request) {
        requests.push(request);
        const first = requests.length === 1;
        const delta = first ? { tool_calls: [enter, exit].map((name, index) => ({
          id: "sub-" + index, index, function: { name, arguments: index ? JSON.stringify({ summary }) : "{}" },
        })) } : { content: "已拒绝" };
        yield { data: JSON.stringify({ choices: [{ delta, finish_reason: first ? "tool_calls" : "stop" }] }) };
        yield { isDone: true, data: "[DONE]" };
      },
    },
  });
  t.after(() => { agent.subagentRunner.dispose(); queue.dispose(); });
  const result = await agent.subagentRunner.spawn({ prompt: "检查", role: "reviewer" });
  assert.deepEqual(result.toolReceipts.map(r => r.toolName), [enter, exit]);
  for (const receipt of result.toolReceipts) {
    assert.equal(receipt.failure?.code, "TOOL_NOT_IN_ALLOWED_SCOPE");
    assert.equal(receipt.attempted, false);
  }
  for (const request of requests) {
    assert.equal(request.headers.mode, "subagent");
    assert.doesNotMatch(request.headers.tools, /enter_plan_mode|exit_plan_mode/);
  }
});
