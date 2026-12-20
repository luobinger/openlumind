// 两个工具单测都能过，组合时仍可能把不同目录的同名文件、分页游标或调用号串在一起。
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { session, translateFileRequests } from "./helpers/fileToolSession.mjs";

const { createIpcClient } = await import("../src-next/core/ipc/index.ts");
const { createDefaultDesktopToolIpcPorts, createDesktopToolDispatch } =
  await import("../src-next/features/agent/desktopToolDispatch.ts");
const { createEvidenceLedger } = await import("../src-next/features/agent/evidenceLedger.ts");
const { checkToolCapability } = await import("../src-next/features/agent/toolContract.ts");
const { runToolLoop, formatToolLoopMessages } = await import("../src-next/features/agent/toolLoop.ts");

const sources = ["甲一\r\n末行 A", "乙一\r\n\r\n\t乙末行 🚜  \r\n"];
const list = ["dir", "list_dir", { path: ".", depth: 2 }];
const tools = messages => messages.filter(m => m.role === "tool");
const files = listing => listing.content.split("\n").filter(s => s.startsWith("[file] ")).map(s => s.slice(7));
const canonical = path => realpathSync.native(path).replaceAll("\\", "/");

// npm 测试不依赖桌面二进制。通过生成的 SDK 调用，只在传输边界对隔离临时树做真实磁盘 IO。
function workspace(t, onInvoke) {
  const root = canonical(mkdtempSync(join(tmpdir(), "bd63-")));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const paths = sources.map((text, i) => {
    const dir = `${root}/${i}`;
    mkdirSync(dir);
    const path = `${dir}/泵.txt`;
    writeFileSync(path, text);
    return path;
  });
  const calls = [];
  const transport = {
    async invoke(command, args) {
      calls.push([command, args]);
      const { path } = args;
      assert.ok(path === root || path.startsWith(`${root}/`), "未批准的路径不能到达 IPC");
      onInvoke?.(command, args);
      if (command === "core_zone_realpath") return canonical(path);
      if (command === "read_text_file") return readFileSync(path, "utf8");
      assert.equal(command, "read_workspace_dir");
      const entries = readdirSync(path, { withFileTypes: true }).map(d => ({
        name: d.name, is_dir: d.isDirectory(), ignored: false, outside_workspace: false,
      }));
      return { entries: entries.slice(0, args.limit), truncated: entries.length >= args.limit };
    },
  };
  return { root, paths, calls, transport, ipcPorts: createIpcClient(transport) };
}

// 单独注入 files / coreZone 会掩盖默认桌面装配漏接。只替换最下层 invoke，检查真正发出的命令。
test("BD63 default desktop ports reach scoped enumeration and path-only text reads", async t => {
  const ws = workspace(t);
  const previous = Object.getOwnPropertyDescriptor(globalThis, "window");
  t.after(() => previous ? Object.defineProperty(globalThis, "window", previous) : delete globalThis.window);
  globalThis.window = { __TAURI_INTERNALS__: ws.transport };
  const dispatch = createDesktopToolDispatch({ getWorkspaceRoot: () => ws.root, ipcPorts: createDefaultDesktopToolIpcPorts() });
  const signal = new AbortController().signal;
  // 相对路径缺根、缺路径时，不能把默认目录当文件读，也不能先打 IPC。
  const detached = createDesktopToolDispatch({ getWorkspaceRoot: () => null, ipcPorts: createDefaultDesktopToolIpcPorts() });
  assert.equal((await detached({ type: "read_file", path: "泵.txt" }, signal)).failure.code, "NO_WORKSPACE");
  assert.equal((await dispatch({ type: "read_file", limit: 1 }, signal)).status, "invalid_arguments");
  assert.deepEqual(ws.calls, []);
  const dir = await dispatch({ type: "list_dir", path: ".", depth: 2 }, signal);
  assert.equal(dir.ok, true, dir.content);
  const path = files(dir)[1];
  const page = await dispatch({ type: "read_file", path, offset: 2, limit: 1 }, signal);
  assert.equal(page.content, "\r\n");
  assert.equal(page.readPage.nextOffset, 3);
  assert.equal(ws.calls.filter(([cmd]) => cmd === "core_zone_realpath").length, 4);
  assert.equal(ws.calls.filter(([cmd]) => cmd === "read_workspace_dir").length, 3);
  assert.deepEqual(ws.calls.at(-1), ["read_text_file", { path: ws.paths[1] }]);
});

// 不仅校验结果编号，还要和上一轮声明的路径、偏移及调用号配对；同一工具在一批中可以出现多次。
function assertWirePairs(request, [chat, responses, anthropic], errors) {
  const { messages } = request.body;
  const declared = history => history.flatMap(m => m.tool_calls ?? []).map(c =>
    [c.id, c.function.name, JSON.parse(c.function.arguments)]);
  const calls = declared(messages);
  const outputs = history => tools(history).map(m => [m.tool_call_id, m.content]);
  const sent = outputs(messages);
  assert.deepEqual(calls.map(([id]) => id), sent.map(([id]) => id));
  assert.deepEqual(declared(chat.messages), calls);
  assert.deepEqual(outputs(chat.messages), sent);
  assert.deepEqual(responses.input.filter(m => m.type === "function_call").map(m =>
    [m.call_id, m.name, JSON.parse(m.arguments)]), calls);
  assert.deepEqual(responses.input.filter(m => m.type === "function_call_output").map(m => [m.call_id, m.output]), sent);
  const blocks = anthropic.messages.flatMap(m => m.content);
  assert.deepEqual(blocks.filter(b => b.type === "tool_use").map(b => [b.id, b.name, b.input]), calls);
  const results = blocks.filter(b => b.type === "tool_result");
  assert.deepEqual(results.map(b => [b.tool_use_id, b.content]), sent);
  assert.deepEqual(results.filter(b => b.is_error).map(b => b.tool_use_id), errors);
}

// 下一轮只使用实际回传的路径与 nextOffset；两份文件页长不同，逆序续读以暴露按下标配对的错误。
test("BD63 list_dir → read_file: same names, distinct cursors, exact CRLF and paired results on three wires", async t => {
  const batch = [];
  for (const mode of ["agent", "plan", "subagent"]) {
    const ws = workspace(t);
    const { chat, subagentRunner, requests, prompts } = session(t, [
      [list],
      messages => files(tools(messages)[0]).map((path, i) => [`first${i}`, "read_file", { path, limit: i + 1 }]),
      messages => {
        const [dir, ...first] = tools(messages);
        return files(dir).map((path, i) => [
          `last${i}`, "read_file", { path, offset: JSON.parse(first[i].content).nextOffset },
        ]).reverse();
      },
      [],
    ], null, ws);
    chat.setExecutionMode(mode === "subagent" ? "agent" : mode);
    const receipts = mode === "subagent" ? (await subagentRunner.spawn({ prompt: "分别续读" })).toolReceipts
      : (await chat.sendMessage("分别续读")).receipts;
    assert.equal(requests.length, 4, mode);
    assert.equal(requests[3].headers["x-ide-mode"], mode);
    assert.deepEqual(prompts, []);
    const ids = ["dir", "first0", "first1", "last1", "last0"];
    assert.deepEqual(receipts.map(r => r.operationId), ids);
    assert.ok(receipts.every(r => r.status === "executed" && r.ok && !r.mutated));
    assert.deepEqual(files(receipts[0]), ws.paths);
    assert.equal(receipts[0].readPage, undefined);
    assert.deepEqual(ws.calls.filter(([cmd]) => cmd === "read_workspace_dir").map(([, args]) => args),
      [ws.root, `${ws.root}/0`, `${ws.root}/1`].map((path, i) => ({ workspaceRoot: ws.root, path, limit: [500, 498, 497][i] })));
    assert.deepEqual(ws.calls.filter(([cmd]) => cmd === "read_text_file").map(([, args]) => args),
      [0, 1, 1, 0].map(i => ({ path: ws.paths[i] })));
    const results = tools(requests[3].body.messages);
    assert.deepEqual(results.map(m => m.tool_call_id), ids);
    assert.equal(results[0].content, receipts[0].content);
    for (const [i, text] of sources.entries()) {
      const first = receipts[1 + i], last = receipts[4 - i];
      assert.equal(first.readPage.nextOffset, 2 + i);
      assert.equal(last.readPage.startLine, first.readPage.nextOffset);
      assert.equal(last.readPage.nextOffset, null);
      assert.equal(last.readPage.complete, false);
      assert.equal(first.content + last.content, text);
      for (const j of [1 + i, 4 - i]) {
        assert.deepEqual(JSON.parse(results[j].content), { ...receipts[j].readPage, content: receipts[j].content });
      }
    }
    batch.push(requests[3]);
  }
  for (const [i, wires] of translateFileRequests(batch).entries()) {
    assertWirePairs(batch[i], wires, []);
    for (const wire of wires) {
      const names = wire.tools.map(t => (t.function ?? t).name);
      if (i !== 0) assert.ok(!names.includes("write_file"));
      for (const name of ["list_dir", "read_file"]) {
        const found = wire.tools.map(t => t.function ?? t).filter(t => t.name === name);
        assert.equal(found.length, 1);
        const schema = batch[0].body.tools.find(t => t.function.name === name).function.parameters;
        assert.deepEqual(found[0].parameters ?? found[0].input_schema, schema, `${name} ${batch[i].headers["x-ide-mode"]}`);
      }
    }
  }
});

// 同一批拒绝与成功混排。目录被拒不能改用 read_dir；文档选页不能回落整读；批准只对本次路径有效。
test("BD63 denials, document pages and failed reads stay errors between successful file calls", async t => {
  const ws = workspace(t);
  const { chat, prompts, requests } = session(t, [[list,
    ["depth", "list_dir", { path: ".", depth: 11 }],
    ["doc", "read_file", { path: "manual.pdf", pages: "1-2" }],
    ["outside", "read_file", { path: `${ws.root}-other/泵.txt` }],
    ["absent", "read_file", { path: "missing.txt", limit: 2 }],
    ["text", "read_file", { path: ws.paths[0], limit: 1 }],
  ], []], null, ws);
  const { receipts } = await chat.sendMessage("核对拒绝的回执");
  assert.deepEqual(prompts.map(c => c.path), [`${ws.root}-other/泵.txt`]);
  assert.deepEqual(receipts.map(r => [r.operationId, r.ok, r.attempted, r.failure?.code]), [
    ["dir", true, true, undefined], ["depth", false, false, "INVALID_TOOL_ARGUMENTS"],
    ["doc", false, false, "UNSUPPORTED_TOOL_ARGUMENT"], ["outside", false, false, "USER_DENIED"],
    ["absent", false, true, "IPC_ERROR"], ["text", true, true, undefined],
  ]);
  assert.deepEqual(ws.calls.filter(([c]) => c === "read_text_file").map(([, a]) => a.path), [`${ws.root}/missing.txt`, ws.paths[0]]);
  assert.equal(ws.calls.filter(([c]) => c === "read_workspace_dir").length, 3);
  assert.ok(receipts.slice(1, 5).every(r => !r.readPage));
  const sent = tools(requests[1].body.messages);
  assert.deepEqual(sent.map(m => m.tool_call_id), receipts.map(r => r.operationId));
  assert.match(sent[2].content, /pages/);
  assertWirePairs(requests[1], translateFileRequests([requests[1]])[0], ["depth", "doc", "outside", "absent"]);
});

// Ask 即使收到模型强塞的两种工具也不能触发 IO；同批进入 Plan 后，两者可读但都不能代写。
test("BD63 Ask rejects both reads; entering Plan mid-batch permits the page but not a write", async t => {
  const ws = workspace(t);
  const page = ["page", "read_file", { path: ws.paths[1], offset: 2, limit: 1 }];
  const ask = session(t, [[list, page]], null, ws);
  ask.chat.setExecutionMode("ask");
  const refused = await ask.chat.sendMessage("只问答");
  assert.notEqual(refused.outcome, "success");
  assert.equal(ask.requests.length, 1);
  assert.equal(ask.requests[0].headers["x-ide-tools"], "");
  assert.equal(ask.requests[0].body.tools, undefined);
  assert.deepEqual([...refused.receipts, ...ws.calls, ...ask.prompts], []);

  const events = [];
  const sessionsPersist = { async appendTranscriptEvent(_, event) { events.push(event); } };
  const { chat, requests, prompts } = session(t, [[list, ["plan", "enter_plan_mode", {}], page,
    ["write", "write_file", { path: ws.paths[0], content: "禁止" }]], []], null, { ...ws, sessionsPersist });
  const { receipts } = await chat.sendMessage("在规划中继续读");
  assert.deepEqual(requests.map(r => r.headers["x-ide-mode"]), ["agent", "plan"]);
  assert.ok(events.some(e => e.role === "system" && e._ideMeta?.kind === "plan_read_only"));
  assert.deepEqual(receipts.map(r => [r.operationId, r.status]), [
    ["dir", "executed"], ["plan", "executed"], ["page", "executed"], ["write", "denied"],
  ]);
  assert.equal(receipts[2].content, "\r\n");
  assert.equal(receipts[3].failure.code, "PLAN_MODE_READ_ONLY");
  assert.equal(receipts[3].attempted, false);
  assert.ok(!ws.calls.some(([cmd]) => cmd.startsWith("write")));
  assert.deepEqual(prompts, []);
  for (const gatewayMode of ["ask", "chat", "unknown"]) {
    for (const type of ["list_dir", "read_file", "read_text_file", "view_file", "read"]) {
      const gate = checkToolCapability({ type, path: "." }, { gatewayMode });
      assert.equal(gate.code, gatewayMode === "unknown" ? "MODE_TOOL_DISABLED" : "ASK_MODE_NO_TOOLS", `${type}/${gatewayMode}`);
    }
  }
});

// 不完整的宿主回执不能因为少了 ok 或 failure 就覆盖显式拒绝/取消，更不能透出可续读页。
test("BD63 explicit negative statuses never become executed or carry a cursor", async () => {
  const root = "/ws";
  const replies = [
    { status: "denied", attempted: false }, { status: "cancelled", attempted: true },
    { cancelled: true }, { status: "invalid_arguments" }, { status: "failed" },
  ];
  const result = await runToolLoop("读取", {
    root, ledger: createEvidenceLedger(root),
    model: async ({ round }) => ({ text: "", calls: round ? [] : replies.map((_, i) => ({
      id: String(i), name: i % 2 ? "list_dir" : "read_file", args: { path: "a" },
    })) }),
    dispatch: async (_, __, id) => ({ ...replies[id], readPage: { nextOffset: 9 }, content: "unavailable" }),
  });
  assert.deepEqual(result.receipts.map(r => r.status), ["denied", "cancelled", "cancelled", "invalid_arguments", "failed"]);
  assert.ok(result.receipts.every(r => !r.ok && !r.readPage));
  assert.deepEqual(result.receipts.map(r => r.attempted), [false, true, true, false, true]);
  const sent = tools(formatToolLoopMessages(result.history));
  assert.ok(sent.every(m => !m.content.includes("nextOffset")));
  assert.deepEqual(sent.map(m => m.content.split(" ")[0]), ["[DENIED]", "[interrupted]", "[interrupted]", "[ERROR]", "[ERROR]"]);
});

// 撤销时即使传输层已经读到内容也要作废当前结果和排队的同名文件，不能再发模型请求。
test("BD63 cancellation during the next page discards late text and stops the queue", async t => {
  let reads = 0;
  const ws = workspace(t, command => { if (command === "read_text_file" && ++reads === 2) chat.stop(); });
  const { chat, requests } = session(t, [
    [list],
    messages => [["first", "read_file", { path: files(tools(messages)[0])[0], limit: 1 }]],
    messages => [["next", "read_file", { path: ws.paths[0], offset: JSON.parse(messages.at(-1).content).nextOffset }],
      ["queued", "read_file", { path: ws.paths[1] }]],
  ], null, ws);
  const result = await chat.sendMessage("读取后取消");
  assert.equal(result.outcome, "cancelled");
  assert.equal(reads, 2);
  assert.equal(requests.length, 3);
  assert.doesNotMatch(JSON.stringify(result.receipts), /末行 A|乙一|queued/);
  assert.ok(!result.receipts.some(r => r.operationId === "next" && r.ok));
});
