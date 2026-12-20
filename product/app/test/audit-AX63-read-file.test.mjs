// AX63：通过桌面分发入口钉住 read_file 不能忽略行范围，也不能拿非法范围回退成整读。
import assert from "node:assert/strict";
import { test } from "node:test";
import { execFileSync } from "node:child_process";
import { register } from "tsx/esm/api";

register();
const { createDesktopToolDispatch } = await import("../src-next/features/agent/desktopToolDispatch.ts");
const { checkToolCapability, WIRED_TOOL_CONTRACTS } = await import("../src-next/features/agent/toolContract.ts");
const { ChatOrchestrator } = await import("../src-next/app/chatOrchestrator.ts");
const { createDesktopAgent } = await import("../src-next/app/desktopAgent.ts");
const { GatewayClient } = await import("../src-next/core/gateway/index.ts");
const { MemoryStorage } = await import("../src-next/core/storage/index.ts");
const aliases = ["read_file", "read", "view_file", "read_text_file"];

function fixture(text = "首行\r\n第二行\r\n末行") {
  const reads = [];
  const dispatch = createDesktopToolDispatch({
    getWorkspaceRoot: () => "/ws/fixture",
    ipcPorts: { files: { readTextFile: async (args) => { reads.push(args); return text; } } },
  });
  const read = (args, signal = new AbortController().signal) =>
    dispatch({ type: "read_file", path: "a.txt", ...args }, signal);
  return { reads, read, dispatch };
}

test("AX63 1-based offset/limit return only the requested unmodified line", async () => {
  const { reads, read } = fixture();
  const receipt = await read({ offset: 2, limit: 1 });
  assert.deepEqual(reads, [{ path: "/ws/fixture/a.txt" }]);
  assert.equal(receipt.content, "第二行\r\n");
  assert.equal(receipt.raw.nextOffset, 3);
});

test("AX63 invalid ranges never touch read_text_file", async () => {
  const { reads, read } = fixture();
  const receipt = await read({ offset: 0 });
  assert.equal(reads.length, 0);
  assert.equal(receipt.attempted, false);
  assert.equal(receipt.ok, false);
});

test("AX63 past EOF fails explicitly only after the length is known", async () => {
  const { reads, read } = fixture();
  const receipt = await read({ offset: 4 });
  assert.equal(reads.length, 1);
  assert.equal(receipt.attempted, true);
  assert.equal(receipt.ok, false);
  assert.equal(receipt.failure.code, "READ_OFFSET_OUT_OF_RANGE");
  assert.match(receipt.content, /3 行/);
  assert.equal(receipt.raw.totalLines, 3);
  assert.equal(receipt.readPage, undefined);
});

// 末尾 LF 是本行的一部分，不是可继续读取的空行；空文件也不能变成“成功”占位符。
test("AX63 exact whole text, empty file, blank lines and true EOF", async () => {
  for (const [text, total] of [["", 0], ["\n", 1], ["\r\n", 1], ["中\n\n", 2], ["🚜\r\n  \t\n末", 3]]) {
    const { read } = fixture(text);
    const whole = await read();
    assert.equal(whole.content, text);
    assert.deepEqual(whole.readPage, {
      startLine: total ? 1 : 0, endLine: total, totalLines: total,
      complete: true, truncated: false, nextOffset: null,
    });
    assert.equal((await read({ offset: Math.max(1, total) + 1 })).failure.code, "READ_OFFSET_OUT_OF_RANGE");
  }
  const { read } = fixture("第一行\r\n\r\n\t 保留空格  \n尾行");
  assert.equal((await read({ limit: 1 })).content, "第一行\r\n");
  assert.equal((await read({ offset: 2, limit: 2 })).content, "\r\n\t 保留空格  \n");
  const tail = await read({ offset: 4, limit: 2500 });
  assert.equal(tail.content, "尾行");
  assert.deepEqual(tail.readPage, {
    startLine: 4, endLine: 4, totalLines: 4, complete: false, truncated: false, nextOffset: null,
  });
});

// 不能把长文件降成整读；也不能多算尾部换行让 2500 行文件提前分页。
test("AX63 catalog thresholds, explicit slices and consecutive pages reassemble the exact source", async () => {
  const lines = Array.from({ length: 4601 }, (_, i) => `泵 ${i + 1}${i % 2 ? "\r\n" : "\n"}`);
  const ordinary = lines.slice(0, 2500).join("");
  assert.equal((await fixture(ordinary).read()).content, ordinary);
  const large = fixture(lines.slice(0, 2501).join(""));
  assert.equal((await large.read()).content, lines.slice(0, 1800).join(""));
  assert.equal((await large.read({ offset: 1, limit: 2500 })).content, ordinary);
  assert.equal((await large.read({ offset: 2 })).readPage.endLine, 1801);
  const { read, reads } = fixture(lines.join(""));
  let assembled = "", offset = 1;
  for (const end of [1800, 3600, 4601]) {
    const r = await read(offset === 1 ? {} : { offset });
    assert.equal(r.readPage.startLine, offset);
    assert.equal(r.readPage.endLine, end);
    assert.equal(r.readPage.totalLines, 4601);
    assert.equal(r.readPage.complete, false);
    assert.equal(r.truncated, end !== 4601);
    assert.equal(r.readPage.nextOffset, r.truncated ? end + 1 : null);
    offset = r.readPage.nextOffset;
    assembled += r.content;
  }
  assert.equal(assembled, lines.join(""));
  assert.deepEqual(reads, Array(3).fill({ path: "/ws/fixture/a.txt" }), "每页重新走原有整读 IPC");
});

// 若按字符截断后再跳到下一行，超长中文行会被永久截掉；按完整行推进且至少返回一行。
test("AX63 page character budget never splits a line or stalls", async () => {
  const huge = "机🚜".repeat(20000) + "\r\n";
  const source = "短\n" + huge + "尾\n".repeat(2500);
  const { read } = fixture(source);
  const a = await read();
  assert.equal(a.content, "短\n");
  assert.equal(a.readPage.nextOffset, 2);
  const b = await read({ offset: a.readPage.nextOffset });
  assert.equal(b.content, huge);
  assert.equal(b.readPage.nextOffset, 3);
  const c = await read({ offset: b.readPage.nextOffset, limit: 2500 });
  assert.equal(c.truncated, false);
  assert.equal(a.content + b.content + c.content, source);
});

// 所有既有别名必须同样检查数值上限、类型和未接的 pages。不能把 JSON null 当作省略。
test("AX63 aliases keep their path resolution and reject malformed or oversized arguments before IPC", async () => {
  const { dispatch, reads } = fixture();
  const signal = new AbortController().signal;
  const bad = [0, -1, 1.5, Number.NaN, Infinity, Number.MAX_SAFE_INTEGER + 1, "2", "", null, undefined, true, [], {}];
  for (const [index, type] of aliases.entries()) {
    const key = ["path", "file_path", "filePath", "target_file"][index];
    const call = { type, [key]: "./泵.txt", about: "定位原文", offset: 2, limit: 1 };
    assert.equal(checkToolCapability(call).allowed, true);
    const valid = await dispatch(call, signal);
    assert.equal(valid.content, "第二行\r\n");
    assert.deepEqual(reads.at(-1), { path: "/ws/fixture/泵.txt" });
    for (const [field, max] of [["offset", 5 * 1024 * 1024], ["limit", 2500]]) {
      for (const value of [...bad, max + 1]) {
        const invalid = { ...call, [field]: value };
        assert.equal(checkToolCapability(invalid).code, "INVALID_TOOL_ARGUMENTS");
        const r = await dispatch(invalid, signal);
        assert.equal(r.status, "invalid_arguments");
        assert.equal(r.attempted, false);
        assert.match(r.content, new RegExp(field));
      }
    }
    for (const pages of ["1-2", "", null, 1, undefined]) {
      const doc = { ...call, [key]: "spec.pdf", pages };
      assert.equal(checkToolCapability(doc).code, "UNSUPPORTED_TOOL_ARGUMENT");
      const denied = await dispatch(doc, signal);
      assert.equal(denied.failure.code, "UNSUPPORTED_TOOL_ARGUMENT");
      assert.equal(denied.attempted, false);
      assert.match(denied.content, /pages/);
    }
    assert.equal(reads.length, index + 1);
  }
  assert.equal(WIRED_TOOL_CONTRACTS.read_file.status, "partial");
  assert.match(WIRED_TOOL_CONTRACTS.read_file.gaps.join(""), /整读.*pages/);
  const lastPossible = await dispatch({ type: "read_file", path: "a.txt", offset: 5 * 1024 * 1024 }, signal);
  assert.equal(lastPossible.failure.code, "READ_OFFSET_OUT_OF_RANGE");
  assert.equal(lastPossible.attempted, true);
});

// 文件不存在、目录、超大文件等仍由原有 IPC 裁决，不能伪装成空页；取消后不得返回原文。
test("AX63 cancelled reads never publish late data, IPC refusals remain failures", async () => {
  const abort = new AbortController();
  const { read, reads } = fixture();
  abort.abort();
  assert.equal((await read({ limit: 1 }, abort.signal)).status, "cancelled");
  assert.equal(reads.length, 0);
  const later = new AbortController();
  const pending = read({ limit: 1 }, later.signal);
  later.abort();
  const receipt = await pending;
  assert.equal(receipt.attempted, true);
  assert.equal(receipt.status, "cancelled");
  assert.doesNotMatch(receipt.content, /首行/);
  assert.equal(receipt.readPage, undefined);
  const dispatch = createDesktopToolDispatch({ getWorkspaceRoot: () => "/ws", ipcPorts: { files: {
    async readTextFile() { throw new Error("is a directory"); },
  } } });
  const refused = await dispatch({ type: "read_file", path: ".", offset: 2 }, new AbortController().signal);
  assert.deepEqual([refused.status, refused.attempted, refused.failure.code], ["failed", true, "IPC_ERROR"]);
  assert.match(refused.content, /is a directory/);
});

// 使用真实的 GatewayClient 序列化与 SSE 解析、编排器、安全门禁、桌面分发和子代理；
// 只在 fetch 与文件 IPC 边界截断，不读真实工作区，也不发模型请求。
function session(t, turns, text, options = {}) {
  const requests = [], reads = [], writes = [], prompts = [];
  const gatewayClient = new GatewayClient({
    baseUrl: "http://127.0.0.1:1",
    fetch: async (url, init) => {
      if (new URL(url).pathname !== "/v1/chat/completions") return Response.json({});
      const body = JSON.parse(init.body);
      requests.push({ body, headers: init.headers });
      const next = turns.shift();
      const calls = typeof next === "function" ? next(body.messages) : next;
      const delta = calls?.length ? { tool_calls: calls.map(([id, name, args], index) => ({
        index, id, type: "function", function: { name, arguments: JSON.stringify(args) },
      })) } : { content: "完成" };
      const event = { choices: [{ index: 0, delta, finish_reason: calls?.length ? "tool_calls" : "stop" }] };
      return new Response(`data: ${JSON.stringify(event)}\n\ndata: [DONE]\n\n`, {
        headers: { "Content-Type": "text/event-stream" },
      });
    },
  });
  const shared = {
    gatewayClient,
    readSecuritySettings: () => ({ defaultApprovalMode: "strict", blockDangerousCommands: true }),
    requestApproval: async (call) => { prompts.push(call); return options.approve?.(chat) ?? false; },
  };
  const { desktopToolDispatch, subagentRunner } = createDesktopAgent({
    ...shared, getWorkspaceRoot: () => "/ws/fixture", resolveModel: () => "fixture",
    ipcPorts: { files: {
      async readTextFile(args) { reads.push(args); return typeof text === "function" ? text(chat, args) : text; },
      async editTextFile(args) { writes.push(args); return 1; },
      async writeTextFileIfUnchangedHashed(args) { writes.push(args); return "fixture"; },
    } },
  });
  const chat = new ChatOrchestrator({
    ...shared, model: "fixture", sessionId: "ax63", workspaceRoot: "/ws/fixture",
    offlineDemoOnGatewayUnavailable: false, toolDispatch: desktopToolDispatch,
    wave3Deps: { storage: new MemoryStorage(), invoke: async () => ({ enabled: false }) },
  });
  t.after(() => { chat.dispose(); subagentRunner.dispose(); });
  return { chat, requests, reads, prompts, writes, subagentRunner };
}

// 不能只在 raw 放一个标志：下一轮要凭模型实际拿到的 nextOffset 读到尾页，编辑只能拿到原文。
test("AX63 real tool rounds carry page continuation, exact edit evidence and paired IDs", async t => {
  const first = "液压\n".repeat(1800), tail = "  缸🚜 \r\n".repeat(700) + "尾行";
  const { chat, requests, reads, prompts, writes } = session(t, [
    [["a", "read_file", { path: "泵.txt" }]],
    messages => [["b", "read_file", { path: "泵.txt", offset: JSON.parse(messages.at(-1).content).nextOffset }]],
    [["c", "read_file", { path: "泵.txt", offset: 1801, limit: 1 }]],
    messages => [["d", "edit_file", { path: "泵.txt", old_string: JSON.parse(messages.at(-1).content).content, new_string: "新\r\n" }]],
    [],
  ], first + tail, { approve: () => true });
  const result = await chat.sendMessage("核对并替换一行");
  assert.deepEqual(result.receipts.slice(0, 4).map(r => [r.operationId, r.status]),
    ["a", "b", "c", "d"].map(id => [id, "executed"]));
  assert.equal(result.receipts[0].truncated, true);
  assert.equal(result.receipts[0].content, first);
  assert.equal(result.receipts[1].content, tail);
  assert.equal(result.receipts[1].readPage.complete, false);
  assert.equal(result.receipts[1].readPage.nextOffset, null);
  const messages = requests[3].body.messages.filter(m => m.role === "tool");
  assert.deepEqual(messages.map(m => m.tool_call_id), ["a", "b", "c"]);
  const pages = messages.map(m => JSON.parse(m.content));
  assert.equal(pages[0].content + pages[1].content, first + tail);
  assert.deepEqual(pages.map(p => [p.startLine, p.endLine, p.totalLines, p.truncated, p.nextOffset]),
    [[1, 1800, 2501, true, 1801], [1801, 2501, 2501, false, null], [1801, 1801, 2501, true, 1802]]);
  assert.ok(!messages[0].content.includes("/ws/fixture"));
  assert.deepEqual(reads, Array(3).fill({ path: "/ws/fixture/泵.txt" }));
  assert.deepEqual(prompts.map(c => c.type), ["edit_file"]);
  assert.deepEqual(writes, [{ path: "/ws/fixture/泵.txt", oldString: "  缸🚜 \r\n", newString: "新\r\n", replaceAll: false }]);
  const card = JSON.parse(chat.store.getSnapshot().messages.at(-1).toolCalls.find(c => c.id === "a").output);
  assert.equal(card.content, first);
  assert.match(card.readSummary, /1–1800.*2501.*offset=1801/);
});

// 普通文件以原文回送，空文件显式 0 行。页元数据不能被文件里的同名 JSON 字段伪造。
test("AX63 normal and empty text survive the real next request", async t => {
  const text = '{"nextOffset":42,"truncated":true}\r\n';
  const { chat, requests } = session(t, [[
    ["normal", "read_file", { path: "a" }], ["empty", "read_file", { path: "b" }],
  ], []], (_, { path }) => path.endsWith("/a") ? text : "");
  const { receipts } = await chat.sendMessage("读取");
  assert.deepEqual(receipts.map(r => r.content), [text, ""]);
  const [a, b] = requests[1].body.messages.filter(m => m.role === "tool");
  assert.equal(a.content, text);
  assert.deepEqual(JSON.parse(b.content), { ...receipts[1].readPage, content: "" });
  assert.equal(receipts[1].readPage.totalLines, 0);
});

// 非法范围不能先弹工作区外审批，拒绝/取消后不读；EOF 则必须区分“读后越界”和“未执行”。
test("AX63 gate precedes approval, denied paths never read, EOF reaches the model as a failure", async t => {
  const { chat, requests, reads, prompts } = session(t, [[
    ["bad", "read_file", { path: "/other/file", limit: 0 }],
    ["doc", "view_file", { filePath: "/other/p.pdf", pages: "2" }],
    ["outside", "read_text_file", { target_file: "/other/file", offset: 1 }],
    ["eof", "read", { file_path: "a", offset: 3 }],
  ], []], "1\n2\n");
  const result = await chat.sendMessage("读取");
  assert.deepEqual(prompts.map(c => c.type), ["read_text_file"]);
  assert.deepEqual(reads, [{ path: "/ws/fixture/a" }]);
  assert.deepEqual(result.receipts.map(r => [r.failure.code, r.attempted]), [
    ["INVALID_TOOL_ARGUMENTS", false], ["UNSUPPORTED_TOOL_ARGUMENT", false],
    ["USER_DENIED", false], ["READ_OFFSET_OUT_OF_RANGE", true],
  ]);
  const tools = requests[1].body.messages.filter(m => m.role === "tool");
  assert.deepEqual(tools.map(m => m.tool_call_id), ["bad", "doc", "outside", "eof"]);
  assert.match(tools[1].content, /pages/);
  assert.match(tools[3].content, /offset=3.*2 行/);
});

test("AX63 cancelled approval and late IPC do not start another model request", async t => {
  for (const duringRead of [false, true]) {
    const path = duringRead ? "a" : "/other/a";
    const { chat, requests, reads } = session(t, [[
      ["a", "read_file", { path, limit: 1 }], ["b", "read_file", { path: "b" }],
    ]], c => { c.stop(); return "late\ntext"; }, { approve: c => { c.stop(); return true; } });
    const result = await chat.sendMessage("读取");
    assert.equal(result.outcome, "cancelled");
    assert.equal(reads.length, Number(duringRead));
    assert.equal(requests.length, 1);
    assert.ok(!JSON.stringify(result.receipts).includes("late"));
  }
});

// 复用网关的实际 Chat → 上游翻译器，不在测试里重新实现它。只转发隔离夹具的两个工具头。
// 如果只改了前端 schema，目录补全会把 pages 再塞回来，或翻译时丢掉下一页偏移和调用号。
test("AX63 gateway translates the real follow-up for all three wires, including child reads", async t => {
  const batch = [];
  for (const mode of ["agent", "plan", "subagent"]) {
    const { chat, subagentRunner, requests } = session(t, [[
      ["page", "read_file", { path: "fixture.txt", offset: 2, limit: 1 }],
      ["eof", "read_file", { path: "fixture.txt", offset: 4 }],
    ], []], "首行\n第二行\r\n末行");
    if (mode === "subagent") await subagentRunner.spawn({ prompt: "核对分页" });
    else { chat.setExecutionMode(mode); await chat.sendMessage("核对分页"); }
    const { body, headers } = requests[1];
    assert.equal(headers["x-ide-mode"], mode);
    batch.push({ body, headers: { "x-ide-mode": mode, "x-ide-tools": headers["x-ide-tools"] } });
  }
  const script = String.raw`
import json, os, sys, tempfile
with tempfile.TemporaryDirectory() as tmp:
    os.environ.update(HOME=tmp, OPENLUMIND_DATA_DIR=tmp, OPENLUMIND_APPDATA=tmp,
                      OPENLUMIND_SKILLS_DIR=tmp+"/skills", OPENLUMIND_BUNDLED_SKILLS_DIR=tmp+"/bundled",
                      OPENLUMIND_MODELS_JSON=tmp+"/models.json", AUTO_KNOWLEDGE="0")
    sys.path.insert(0, os.path.abspath("../recon/protocol"))
    import brain, protocol_wire as P
    cases = []
    for req in json.load(sys.stdin):
        prepared = brain.prepare(req["body"], req["headers"])
        cases.append([P.translate_request(w, prepared) for w in (P.OPENAI, P.XAI, P.ANTHROPIC)])
    print(json.dumps(cases))`;
  const cases = JSON.parse(execFileSync(process.env.PYTHON ?? "python3", ["-B", "-c", script], {
    cwd: new URL("../../local_brain_gateway/", import.meta.url), input: JSON.stringify(batch),
    env: { PATH: process.env.PATH, TMPDIR: process.env.TMPDIR }, encoding: "utf8", timeout: 30000,
    maxBuffer: 4 * 1024 * 1024,
  }));
  assert.equal(cases.length, 3);
  for (const [idx, [chat, responses, anthropic]] of cases.entries()) {
    const schema = batch[idx].body.tools.find(t => t.function.name === "read_file").function.parameters;
    for (const request of [chat, responses, anthropic]) {
      const tools = request.tools.map(t => t.function ?? t);
      const reads = tools.filter(t => t.name === "read_file");
      assert.equal(reads.length, 1);
      assert.deepEqual(reads[0].parameters ?? reads[0].input_schema, schema);
      assert.ok(!("pages" in schema.properties));
      if (idx !== 0) assert.ok(!tools.some(t => t.name === "write_file"));
    }
    const blocks = anthropic.messages.flatMap(m => m.content).filter(b => b.type === "tool_result");
    assert.equal(blocks[1].is_error, true);
    const expected = batch[idx].body.messages.filter(m => m.role === "tool").map(m => [m.tool_call_id, m.content]);
    assert.deepEqual(chat.messages.filter(m => m.role === "tool").map(m => [m.tool_call_id, m.content]), expected);
    assert.deepEqual(responses.input.filter(m => m.type === "function_call_output").map(m => [m.call_id, m.output]), expected);
    assert.deepEqual(blocks.map(b => [b.tool_use_id, b.content]), expected);
    const page = JSON.parse(expected[0][1]);
    assert.deepEqual([page.content, page.nextOffset], ["第二行\r\n", 3]);
  }
});

// 分页不是扩权：Ask 空工具，Plan 可读不可写，桌面子代理不回填 pages、不获得主代理写权限。
test("AX63 Ask sends no tools; Plan and child reads stay read-only", async t => {
  const read = ["read", "read_file", { path: "a", offset: 2, limit: 1 }];
  const write = ["write", "write_file", { path: "b", content: "deny" }];
  const ask = session(t, [[read]], "a\nb\nc");
  ask.chat.setExecutionMode("ask");
  assert.notEqual((await ask.chat.sendMessage("读取")).outcome, "success");
  assert.equal(ask.requests[0].headers["x-ide-tools"], "");
  assert.equal(ask.requests[0].body.tools, undefined);
  assert.equal(ask.reads.length, 0);
  for (const child of [false, true]) {
    const { chat, subagentRunner, requests, prompts, reads, writes } = session(t, [[read, write], []], "a\nb\nc");
    chat.setExecutionMode("plan");
    const receipts = child ? (await subagentRunner.spawn({ prompt: "读取" })).toolReceipts
      : (await chat.sendMessage("读取")).receipts;
    assert.deepEqual(receipts.map(r => r.status), ["executed", "denied"]);
    assert.equal(receipts[1].attempted, false);
    assert.equal(reads.length, 1);
    assert.deepEqual([...prompts, ...writes], []);
    for (const { headers, body } of requests) {
      assert.equal(headers["x-ide-mode"], child ? "subagent" : "plan");
      const names = headers["x-ide-tools"].split(",");
      assert.ok(names.includes("read_file") && !names.includes("write_file"));
      const schema = body.tools.find(t => t.function.name === "read_file").function.parameters;
      assert.deepEqual(Object.keys(schema.properties).sort(), ["about", "limit", "offset", "path"]);
    }
    const msg = requests[1].body.messages.find(m => m.tool_call_id === "read");
    assert.deepEqual(JSON.parse(msg.content), { ...receipts[0].readPage, content: "b\n" });
  }
});
