import { test } from "node:test";
import assert from "node:assert/strict";
import { register } from "tsx/esm/api";

register();
const { GatewayClient } = await import("../src-next/core/gateway/index.ts");
const { ChatOrchestrator } = await import("../src-next/app/chatOrchestrator.ts");

const frame = (payload) => `data: ${JSON.stringify(payload)}\n\n`;
const done = "data: [DONE]\n\n";
const choice = (delta, finish_reason = null, index = 0) => frame({ choices: [{ index, delta, finish_reason }] });
const text = choice({ content: "已收到的文字" });
const tool = (args = '{"path":"README.md"}') => choice({
  tool_calls: [{ index: 0, id: "read", function: { name: "read_file", arguments: args } }],
});
const finish = choice({}, "tool_calls");
const incomplete = frame({ type: "response.incomplete", response: { status: "incomplete" } });
const completed = frame({ type: "response.completed", response: { status: "completed" } });
const stop = frame({ type: "message_stop" });
const failure = frame({ error: { message: "fixture" } });

function fixture(first, resume) {
  const requests = [];
  const client = new GatewayClient({
    baseUrl: "http://127.0.0.1:1",
    fetch: async (url, init) => {
      const path = new URL(url).pathname;
      requests.push({ path, body: JSON.parse(init.body) });
      const data = requests.length === 1 ? first :
        path === "/v1/stream/resume" ? resume : choice({ content: "完成" }, "stop") + done;
      return new Response(data, { headers: { "content-type": "text/event-stream" } });
    },
  });
  return { client, requests };
}

async function runChat(first, { mode = "agent", resume, preview = false } = {}) {
  const { client, requests } = fixture(first, resume);
  const calls = [];
  const chat = new ChatOrchestrator({
    sessionId: "terminal-fixture", workspaceRoot: "/fixture", gatewayClient: client,
    offlineDemoOnGatewayUnavailable: preview,
    toolDispatch: preview ? undefined : async (call) => {
      calls.push(call);
      return { ok: true, content: "fixture" };
    },
  });
  try {
    chat.setExecutionMode(mode);
    const result = await chat.sendMessage("读取文件");
    const assistant = chat.store.getSnapshot().messages.at(-1);
    return { result, assistant, calls, requests };
  } finally {
    chat.dispose();
  }
}

// 参数碰巧已是完整 JSON 并不代表模型同意执行。错误帧后补 [DONE] 也不能放行。
for (const [label, stream] of [
  ["foreign incomplete", tool() + incomplete],
  ["length", tool() + choice({}, "length") + done],
  ["upstream error", tool() + failure + done],
  ["missing finish", tool() + done],
  ["wrong choice", tool() + choice({}, "tool_calls", 1) + done],
  ["late tool", finish + tool() + done],
  ["repeated finish", tool() + choice({}, "length") + finish + done],
  ["malformed arguments", tool('{"path":') + finish + done],
  ["error after finish", tool() + finish + failure + done],
  ["foreign stop after finish", tool() + finish + stop],
]) {
  test(`Agent rejects ${label} before dispatch`, async () => {
    for (const prefix of ["", text]) {
      const { result, assistant, calls, requests } = await runChat(prefix + stream);
      assert.deepEqual([result.outcome, calls.length, requests.length, result.receipts.length], ["error", 0, 1, 0]);
      assert.ok(assistant.error);
      assert.equal(assistant.content, prefix ? "已收到的文字" : "");
      assert.equal(assistant.toolCalls?.length ?? 0, 0);
    }
  });
}

test("Agent dispatches one complete call and receives the second answer", async () => {
  const { result, calls, requests, assistant } = await runChat(tool() + finish + done);
  assert.deepEqual([result.outcome, calls.length, calls[0]?.type, requests.length], ["success", 1, "read_file", 2]);
  assert.equal(assistant.content, "完成");
});

// 网络在中文参数中间断开。续传只重放半帧，跨两次连接合成一次调用。
test("resume keeps the original tool finish state and exact byte offset", async () => {
  const prefix = text + tool('{"path":"');
  const suffix = choice({ tool_calls: [{ index: 0, function: { arguments: '说明.md"}' } }] });
  const { result, calls, requests } = await runChat(prefix + suffix.slice(0, -5), { resume: suffix + finish + done });
  assert.deepEqual([result.outcome, calls.length, calls[0]?.path], ["success", 1, "说明.md"]);
  assert.equal(requests[1].path, "/v1/stream/resume");
  assert.equal(requests[1].body.offset, Buffer.byteLength(prefix));
  const bad = await runChat(prefix, { resume: suffix + done });
  assert.deepEqual([bad.result.outcome, bad.calls.length], ["error", 0]);
});

test("text truncation keeps visible text and never offers an executable plan", async () => {
  for (const mode of ["ask", "agent", "plan"]) {
    const { result, assistant, calls } = await runChat(choice({ content: "残篇" }, "length") + done, { mode });
    assert.equal(assistant.content, "残篇");
    assert.equal(calls.length, 0);
    assert.ok(!assistant.planOffer);
    if (mode === "plan") assert.equal(result.outcome, "error");
    else assert.notEqual(result.outcome, "error");
  }
});

test("preview cannot replace a real stream error with a demo answer", async () => {
  const { result, assistant } = await runChat(text + failure + done, { mode: "ask", preview: true });
  assert.equal(result.outcome, "error");
  assert.equal(assistant.content, "已收到的文字");
});

const block = frame({ type: "content_block_start", index: 0, content_block: { type: "tool_use", id: "a" } });
const close = frame({ type: "content_block_stop", index: 0 });
const reason = (stop_reason) => frame({ type: "message_delta", delta: { stop_reason } });
const item = frame({ type: "response.output_item.added", item: { type: "function_call", call_id: "a" } });
const arg = frame({ type: "response.function_call_arguments.delta", delta: "{}" });
const responseText = frame({ type: "response.output_text.delta", delta: "文字" });

// 各端点只接受自己的终止帧。失败是确定结果，不能触发续传后被正常尾帧覆盖。
for (const [method, valid, invalid] of [
  ["streamChatCompletions", [text + done], [stop, completed, incomplete, "event: error\ndata: {}\n\n" + done]],
  ["streamMessages", [stop, reason("max_tokens") + stop, block + close + reason("tool_use") + stop],
    [done, completed, incomplete, block + stop, block + close + reason("max_tokens") + stop]],
  ["streamResponses", [completed, responseText + incomplete, item + arg + completed],
    [done, stop, item + arg + incomplete, frame({ type: "response.failed" }),
      frame({ type: "response.completed", response: { status: "incomplete" } }),
      frame({ type: "response.completed", response: { status: "completed", error: { message: "fixture" } } })]],
]) {
  test(`${method} accepts native terminals and text limits`, async () => {
    for (const stream of valid) {
      const { client, requests } = fixture(stream);
      const events = await Array.fromAsync(client[method]({ body: {} }));
      assert.equal(events.map((event) => `data: ${event.data}\n\n`).join(""), stream);
      assert.equal(requests.length, 1);
    }
  });
  for (const stream of [...invalid, frame({ type: "error" }), failure]) {
    test(`${method} rejects ${stream.replaceAll("\n", " ").trim()}`, async () => {
      const { client, requests } = fixture(stream);
      await assert.rejects(Array.fromAsync(client[method]({ body: {} })), { name: "GatewayStreamProtocolError" });
      assert.equal(requests.length, 1);
    });
  }
}

// 分开到达的候选可能复用同一工具槽，不能把候选 1 的调用串到候选 0。
test("Agent only consumes the selected candidate when chunks arrive separately", async () => {
  const alternate = choice({
    tool_calls: [{ index: 0, id: "other", function: { name: "read_file", arguments: '{"path":"other"}' } }],
  }, "tool_calls", 1);
  const { result, calls, assistant } = await runChat(alternate + text + done);
  assert.deepEqual([result.outcome, calls.length, assistant.content], ["success", 0, "已收到的文字"]);
});

// SSE event 名也能携带错误或跨协议终止，不能让后续的 [DONE] 覆盖它。
for (const label of ["message_stop", "response.incomplete", "response.failed"]) {
  test(`Agent rejects mismatched event: ${label} even with a valid tail`, async () => {
    const { result, calls } = await runChat(tool() + finish + `event: ${label}\ndata: {}\n\n` + done);
    assert.deepEqual([result.outcome, calls.length], ["error", 0]);
  });
}

test("a failed response during resume cannot authorize a previously finished tool", async () => {
  const { result, requests, calls } = await runChat(tool() + finish, { resume: failure + done });
  assert.deepEqual([result.outcome, requests.length, calls.length], ["error", 2, 0]);
});

// 消费者读到 [DONE] 就退出时，仍必须先验完工具轮，避免漏掉生成器 yield 之后的检查。
test("a consumer that breaks on DONE cannot accept truncated arguments", async () => {
  const { client } = fixture(tool() + choice({}, "length") + done);
  await assert.rejects(async () => {
    for await (const evt of client.streamChatCompletions({ body: {} })) {
      if (evt.isDone) break;
    }
  }, { name: "GatewayStreamProtocolError" });
});
