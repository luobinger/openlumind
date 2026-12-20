import { test } from "node:test";
import assert from "node:assert/strict";
import { register } from "tsx/esm/api";
import { FIXTURE_QUESTIONS } from "./helpers/askUserGatewayFixture.mjs";

register();
const { ChatOrchestrator } = await import("../src-next/app/chatOrchestrator.ts");
const { createAskUserQueue } = await import("../src-next/app/askUserQueue.ts");
const { GatewayClient } = await import("../src-next/core/gateway/index.ts");
const { MemoryStorage } = await import("../src-next/core/storage/index.ts");
const { createDesktopToolDispatch } = await import("../src-next/features/agent/desktopToolDispatch.ts");
const { resolveActivePlanOffer } = await import("../src-next/features/chat/engine/index.ts");

const summary = "先校验版本，再迁移。";
const enter = ["enter_plan_mode", {}];
const exit = ["exit_plan_mode", { summary }];
const ask = ["ask_user", { questions: FIXTURE_QUESTIONS.slice(0, 1) }];
const write = ["write_file", { path: "blocked.txt", content: "blocked" }];
const selection = [["原地迁移"]];
const offer = chat => resolveActivePlanOffer(chat.store.getSnapshot().messages);

// 仅替换传输、存储和审批端口。用真实请求头、SSE 解析、权限判定和桌面问答队列。
function fixture(t, rounds, { load, save, beforeResponse, afterQuestion, invoke } = {}) {
  const queue = createAskUserQueue();
  const requests = [], events = [], dispatched = [], approvals = [];
  const gatewayClient = new GatewayClient({
    baseUrl: "http://127.0.0.1:1",
    fetch: async (url, init) => {
      assert.equal(new URL(url).pathname, "/v1/chat/completions");
      const headers = new Headers(init.headers);
      const body = JSON.parse(init.body);
      requests.push({
        mode: headers.get("x-ide-mode"),
        tools: headers.get("x-ide-tools")?.split(","),
        body,
      });
      beforeResponse?.(requests.length);
      const calls = rounds.shift();
      assert.ok(calls, "多余的模型请求");
      const delta = calls.length ? {
        tool_calls: calls.map(([name, args], index) => ({
          index, id: `call-${requests.length}-${index}`, type: "function",
          function: { name, arguments: JSON.stringify(args) },
        })),
      } : { content: "完成" };
      const choice = { index: 0, delta, finish_reason: calls.length ? "tool_calls" : "stop" };
      return new Response(`data: ${JSON.stringify({ choices: [choice] })}\n\ndata: [DONE]\n\n`,
        { headers: { "content-type": "text/event-stream" } });
    },
  });
  const dispatch = createDesktopToolDispatch({
    ipcPorts: {},
    getWorkspaceRoot: () => chat.getWorkspaceRoot(),
    getSessionId: () => chat.getState().sessionId,
    requestAskUser: async (request, signal) => {
      // 未预期的提问也应在失败时有界退出，不能让错误恢复挂住整组测试。
      const outcome = await queue.requestQuestions(request, AbortSignal.any([signal, AbortSignal.timeout(2000)]));
      await afterQuestion?.(outcome);
      return outcome;
    },
  });
  const chat = new ChatOrchestrator({
    sessionId: "a",
    gatewayClient,
    interactiveQuestionHost: true,
    toolDispatch: async (call, ...rest) => {
      dispatched.push(call.type);
      return dispatch(call, ...rest);
    },
    readSecuritySettings: () => ({ defaultApprovalMode: "strict", blockDangerousCommands: true }),
    requestApproval: async call => { approvals.push(call.type); return false; },
    wave3Deps: { storage: new MemoryStorage(), invoke: invoke ?? (async () => ({ enabled: false })) },
    transcriptLoader: load,
    sessionsPersist: {
      async appendTranscriptEvent(id, event, sequence) {
        await save?.(event);
        events.push(structuredClone({ id, event, sequence }));
      },
    },
  });
  t.after(() => {
    chat.dispose();
    queue.dispose();
  });
  return { chat, queue, requests, events, dispatched, approvals };
}

function assertPlanRequest(request) {
  assert.equal(request.mode, "plan");
  assert.ok(request.tools.includes("exit_plan_mode"));
  const names = [...request.tools, ...request.body.tools.map(t => t.function.name)];
  for (const tool of ["ask_user", "write_file", "enter_plan_mode", "task_update"]) {
    assert.ok(!names.includes(tool), tool);
  }
}

async function question(queue) {
  for (let i = 0; i < 200; i++) {
    if (queue.getQueue().length === 1) return queue.getQueue()[0].id;
    await new Promise(resolve => setTimeout(resolve, 5));
  }
  assert.fail("未收到预期的问答卡");
}

// 旧 Agent 声明不得穿透同批收紧，重启只给持久化事件，不给界面状态。
test("AO63 enter blocks same-batch questions and writes, then restores from the committed marker", { timeout: 3000 }, async t => {
  let saved;
  const first = fixture(t, [[enter, ask, write], []], {
    beforeResponse(n) {
      if (n !== 2) return;
      saved = structuredClone(first.events);
      first.chat.stop();
    },
  });
  assert.equal((await first.chat.sendMessage("规划")).outcome, "cancelled");
  assert.ok(first.requests[0].tools.includes("ask_user"));
  assertPlanRequest(first.requests[1]);
  assert.deepEqual(first.requests[1].body.messages.filter(m => m.role === "tool").map(m => m.tool_call_id),
    ["call-1-0", "call-1-1", "call-1-2"]);
  assert.deepEqual([first.dispatched, first.approvals, first.queue.getQueue()], [[], [], []]);
  assert.deepEqual(saved.map(({ sequence, event }) => [sequence, event.role]), [[0, "user"], [1, "system"]]);
  assert.equal(saved[1].event._ideMeta.kind, "plan_read_only");
  const fresh = fixture(t, [[ask, write], []], { load: async () => saved.map(item => item.event) });
  const result = await fresh.chat.sendMessage("继续");
  assert.deepEqual(result.receipts.map(r => r.failure?.code), ["PLAN_MODE_READ_ONLY", "PLAN_MODE_READ_ONLY"]);
  assert.equal(fresh.requests.length, 2);
  fresh.requests.forEach(assertPlanRequest);
  assert.deepEqual([fresh.dispatched, fresh.approvals], [[], []]);
  assert.deepEqual(fresh.events.map(item => item.sequence), [2, 3]);
});

// 请求发出时为 Agent，但 enter 之后不能用旧权限读取带参数的技能，哪怕 args 为空或类型错误。
test("AR63 同批进入 Plan 后逐个拦截显式 args，不读技能，下一轮按原调用号配对", async t => {
  const reads = [];
  const skills = ["内容", "", "  ", null, {}, [], false, 0].map((args, index) =>
    [index % 2 ? "skill" : "read_skill", { id: "docx", args }]);
  const f = fixture(t, [[enter, ...skills], []], {
    invoke: async command => {
      if (["skills_dir", "read_dir", "read_text_file"].includes(command)) reads.push(command);
      return { enabled: false };
    },
  });
  const result = await f.chat.sendMessage("进入规划");
  assert.equal(f.requests[0].mode, "agent");
  assertPlanRequest(f.requests[1]);
  assert.equal(result.receipts[0].ok, true);
  const messages = f.requests[1].body.messages;
  const ids = [enter, ...skills].map((_, i) => `call-1-${i}`);
  const declarations = messages.find(m => m.tool_calls).tool_calls;
  assert.deepEqual(declarations.map(c => c.id), ids);
  const replies = messages.filter(m => m.role === "tool");
  assert.deepEqual(replies.map(m => m.tool_call_id), ids);
  // 不仅要按号拒绝，当轮与收紧后的下一轮都只能使用公开工具名。
  assert.deepEqual(declarations.slice(1).map(c => c.function.name), skills.map(() => "read_skill"));
  assert.deepEqual(replies.slice(1).map(m => m.name), skills.map(() => "read_skill"));
  const props = request => request.body.tools.find(t => t.function.name === "read_skill").function.parameters.properties;
  assert.deepEqual(Object.keys(props(f.requests[0])).sort(), ["args", "name"]);
  assert.deepEqual(Object.keys(props(f.requests[1])), ["name"]);
  assert.deepEqual(result.receipts.map(r => r.operationId), ids);
  for (const r of result.receipts.slice(1)) {
    assert.equal(r.failure?.code, "PLAN_MODE_READ_ONLY");
    assert.equal(r.attempted, false);
    assert.match(replies.find(m => m.tool_call_id === r.operationId).content, /PLAN_MODE_READ_ONLY/);
  }
  assert.deepEqual([reads, f.dispatched, f.approvals], [[], [], []]);
});

// 即使网关违规返回技能调用，Ask 也不能走未经过通用分发器的 Wave3 私有读取链。
test("AS63 Ask 显式空工具头且不读取技能、不读写跟踪任务", async t => {
  const reads = [];
  const f = fixture(t, [[
    ["read_skill", { name: "docx" }], ["skill", { name: "docx", args: "x" }],
    ["task_create", { subject: "X", description: "", activeForm: "校核中", metadata: {} }],
    ["task_update", { taskId: "A", owner: "甲" }], ["task_get", { taskId: "A" }], ["task_list", {}],
  ]], {
    invoke: async command => {
      if (["skills_dir", "read_dir", "read_text_file"].includes(command)) reads.push(command);
      return { enabled: false };
    },
  });
  f.chat.setExecutionMode("ask");
  const result = await f.chat.sendMessage("读取技能");
  assert.equal(result.outcome, "error");
  assert.equal(f.requests.length, 1);
  assert.equal(f.requests[0].mode, "chat");
  assert.deepEqual(f.requests[0].tools, [""]);
  assert.equal(f.requests[0].body.tools, undefined);
  assert.deepEqual([reads, f.dispatched, f.approvals, result.receipts], [[], [], [], []]);
});

// 问答先成功，接下来同批 enter 必须仍能生效，不能把答案当成待执行方案的授权。
test("AO63 an answer grants neither plan confirmation nor write approval", { timeout: 3000 }, async t => {
  const f = fixture(t, [[ask, enter, write], [exit], [write], []]);
  const turn = f.chat.sendMessage("选择后规划");
  const id = await question(f.queue);
  assert.equal(f.queue.resolve(id, selection), true);
  const result = await turn;
  assert.deepEqual(result.receipts.map(r => r.status), ["executed", "executed", "denied", "executed"]);
  assert.deepEqual(f.dispatched, ["ask_user"]);
  assert.deepEqual(f.approvals, []);
  assert.equal(f.requests.length, 2);
  assertPlanRequest(f.requests[1]);
  assert.equal(f.chat.getExecutionMode(), "plan");
  const plan = offer(f.chat);
  assert.equal(plan.content, summary);
  assert.equal(f.queue.resolve(id, selection), false);
  assert.equal(await f.chat.executePlan(id, "a", summary), null);
  const executed = await f.chat.executePlan(plan.id, "a", summary);
  assert.equal(executed.receipts[0].failure.code, "USER_DENIED");
  assert.deepEqual(f.approvals, ["write_file"]);
  assert.deepEqual(f.dispatched, ["ask_user"]);
  assert.equal(f.requests[2].mode, "agent");
  assert.ok(f.requests[2].tools.includes("ask_user"));
});

// 即使点击已经结算队列，在异步分发恢复前改变作用域仍必须丢弃旧答案。
for (const [label, change] of [
  ["plan", chat => chat.setExecutionMode("plan")],
  ["ask", chat => chat.setExecutionMode("ask")],
  ["session", chat => chat.switchSession("b")],
  ["workspace", chat => chat.setWorkspaceRoot("/changed")],
  ["stop", chat => chat.stop()],
]) {
  test(`AO63 same-tick answer invalidated by ${label} cannot reach the next request`, { timeout: 3000 }, async t => {
    const f = fixture(t, [[ask, enter, write], []]);
    const turn = f.chat.sendMessage("问答");
    const id = await question(f.queue);
    assert.equal(f.queue.resolve(id, selection), true);
    await change(f.chat);
    assert.equal((await turn).outcome, "cancelled");
    assert.equal(f.queue.resolve(id, selection), false);
    assert.equal(f.requests.length, 1);
    assert.deepEqual(f.events.map(item => item.event.role), ["user"]);
    assert.deepEqual(f.approvals, []);
    assert.equal(offer(f.chat), null);
    await f.chat.sendMessage("新问题");
    assert.equal(f.requests.length, 2);
    assert.doesNotMatch(JSON.stringify(f.requests[1].body.messages), /原地迁移/);
  });
}

// 旧轮取消后的异步清理可能晚于同会话的新提问，不能释放新问题的取消句柄。
test("AO63 late cleanup cannot detach a newer question in the same session", { timeout: 3000 }, async t => {
  const delayed = Promise.withResolvers();
  const f = fixture(t, [[ask], [ask]], {
    afterQuestion: outcome => outcome.status === "answered" ? delayed.promise : undefined,
  });
  const first = f.chat.sendMessage("第一个问题");
  const oldId = await question(f.queue);
  assert.equal(f.queue.resolve(oldId, selection), true);
  const second = f.chat.sendMessage("第二个问题");
  const newId = await question(f.queue);
  assert.notEqual(newId, oldId);
  delayed.resolve();
  assert.equal((await first).outcome, "cancelled");
  f.chat.setExecutionMode("plan");
  assert.equal(f.queue.resolve(newId, selection), false);
  assert.equal((await second).outcome, "cancelled");
  assert.equal(f.requests.length, 2);
  assert.doesNotMatch(JSON.stringify(f.requests[1].body.messages), /原地迁移/);
});

// 只在 switchSession 入口取消会遗漏等待历史加载时新打开的旧会话问题。
test("AO63 a question opened during a pending session load expires at selection", { timeout: 3000 }, async t => {
  const pending = Promise.withResolvers();
  const f = fixture(t, [[ask]], { load: async id => id === "b" ? pending.promise : [] });
  await f.chat.switchSession("a");
  const switching = f.chat.switchSession("b");
  const turn = f.chat.sendMessage("旧会话");
  const id = await question(f.queue);
  pending.resolve([]);
  await switching;
  assert.equal(f.chat.getState().sessionId, "b");
  assert.equal(f.queue.resolve(id, selection), false);
  assert.equal((await turn).outcome, "cancelled");
  assert.equal(f.requests.length, 1);
});

// 工具异常可能被循环当成可继续的失败回执，必须在写入失败时停止整轮。
test("AO63 failed Plan persistence stops before questions, approvals or follow-up requests", { timeout: 3000 }, async t => {
  const f = fixture(t, [[enter, ask, write], [exit]], {
    save(event) { if (event.role === "system") throw new Error("fixture write failed"); },
  });
  const result = await f.chat.sendMessage("规划");
  assert.equal(result.outcome, "error");
  assert.equal(result.receipts.some(r => r.ok), false);
  assert.match(f.chat.store.getSnapshot().error, /未保存/);
  assert.equal(offer(f.chat), null);
  assert.deepEqual([f.dispatched, f.approvals, f.queue.getQueue()], [[], [], []]);
  assert.equal(f.requests.length, 1);
});
