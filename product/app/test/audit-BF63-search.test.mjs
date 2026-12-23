import assert from "node:assert/strict";
import { test } from "node:test";
import { register } from "tsx/esm/api";
import { assertWireReceipts, prepareWireRequests, wireTools } from "./helpers/agentTurn.mjs";

register();
const { createDesktopToolDispatch } = await import("../src-next/features/agent/desktopToolDispatch.ts");
const { checkToolCapability, WIRED_TOOL_CONTRACTS } = await import("../src-next/features/agent/toolContract.ts");
const { createIpcClient } = await import("../src-next/core/ipc/index.ts");
const { ChatOrchestrator } = await import("../src-next/app/chatOrchestrator.ts");
const { createDesktopAgent } = await import("../src-next/app/desktopAgent.ts");
const { GatewayClient } = await import("../src-next/core/gateway/index.ts");
const { ChatStore } = await import("../src-next/features/chat/engine/index.ts");
const { MemoryStorage } = await import("../src-next/core/storage/index.ts");

const match = (column, line = 1) => ({ line, column, text: "hit hit", start: column - 1, end: column + 2 });
const info = name => ({ path: `/fixture/${name}`, name, rel: name });
const file = (name, matches) => ({ ...info(name), matches });
const response = {
  files: [file("b", [match(1), match(5)]), file("a", [match(1)])],
  scanned_files: 3, truncated: false, size_skipped: 0,
};
const call = { type: "search", query: "hit" };
const signal = new AbortController().signal;
function dispatchWith(searchInProject, root = "/fixture") {
  return createDesktopToolDispatch({ getWorkspaceRoot: () => root, ipcPorts: { files: { searchInProject } } });
}
async function read(args, res = response) {
  const r = await dispatchWith(async () => res)({ ...call, ...args }, signal);
  assert.deepEqual([r.status, r.ok, r.attempted, r.mutated], ["executed", true, true, false]);
  assert.deepEqual(JSON.parse(r.content), r.raw);
  return r.raw;
}

// 参数曾被静默吞掉：第二页只要每文件计数，却把第一页及全部匹配正文一并回放。
test("search count pages files without returning match content", async () => {
  const page = await read({ output_mode: "count", offset: 1, head_limit: 1 });
  assert.deepEqual(page.files, [{ path: "/fixture/a", name: "a", rel: "a", count: 1 }]);
  assert.deepEqual(page.page, { unit: "file", offset: 1, head_limit: 1, returned: 1, has_more: false, next_offset: null });
});

// 同一行两处命中不能合并，第二次翻页还在同一文件；跨文件切片不能按切完后的命中数重排。
test("content pages positions, file modes page ranked files; no hidden payload or duplicate hits", async () => {
  const res = { ...response, files: [...response.files, file("c", [match(5, 2)])] };
  const saved = structuredClone(res);
  const first = await read({ head_limit: 1 }, res);
  assert.equal(first.output_mode, "content");
  assert.deepEqual(first.files, [file("b", [match(1)])]);
  assert.deepEqual(first.page, { unit: "match", offset: 0, head_limit: 1, returned: 1, has_more: true, next_offset: 1 });
  const middle = await read({ output_mode: "content", offset: first.page.next_offset, head_limit: 2 }, res);
  assert.deepEqual(middle.files, [file("b", [match(5)]), file("a", [match(1)])]);
  assert.equal(middle.page.next_offset, 3);
  const last = await read({ offset: middle.page.next_offset }, res);
  assert.deepEqual(last.files, [file("c", [match(5, 2)])]);
  assert.equal(last.page.next_offset, null);
  for (const output_mode of ["files_with_matches", "count"]) {
    const f = await read({ output_mode, head_limit: 2 }, res);
    assert.deepEqual(f.files, output_mode === "count" ? [{ ...info("b"), count: 2 }, { ...info("a"), count: 1 }] : [info("b"), info("a")]);
    assert.deepEqual(f.page, { unit: "file", offset: 0, head_limit: 2, returned: 2, has_more: true, next_offset: 2 });
    const end = await read({ output_mode, offset: f.page.next_offset }, res);
    assert.deepEqual(end.files, [output_mode === "count" ? { ...info("c"), count: 1 } : info("c")]);
    assert.equal(end.page.next_offset, null);
    assert.doesNotMatch(JSON.stringify([f, end]), /hit hit|"matches":/);
  }
  assert.deepEqual(res, saved);
});

// 不把默认页长强加给无新增参数的原调用；Rust 可以返回零宽正则、长行省略号之外的坐标。
test("legacy aliases and IPC arguments survive; page bounds and original coordinates are exact", async () => {
  const hits = Array.from({ length: 50 }, (_, i) => match(1, i + 1));
  const res = { ...response, scanned_files: 4, files: ["a", "b", "c", "d"].map(n => file(n, hits)) };
  const calls = [];
  const dispatch = dispatchWith(async args => { calls.push(args); return res; });
  for (const args of [call, { type: "grep_search", pattern: "x", root: "./src", caseSensitive: true, mode: "regex" },
    { type: "search_in_project", text: " y ", search_path: "/fixture/a", case_sensitive: false, mode: "literal" }]) {
    const receipt = await dispatch(args, signal);
    assert.equal(receipt.content, JSON.stringify(res, null, 2));
    assert.deepEqual(receipt.raw, res);
  }
  assert.deepEqual(calls, [
    { root: "/fixture", query: "hit", caseSensitive: false, mode: null },
    { root: "/fixture/src", query: "x", caseSensitive: true, mode: "regex" },
    { root: "/fixture/a", query: " y ", caseSensitive: false, mode: "literal" },
  ]);
  const first = await read({ output_mode: "content" }, res);
  assert.deepEqual(first.page, { unit: "match", offset: 0, head_limit: 150, returned: 150, has_more: true, next_offset: 150 });
  assert.deepEqual((await read({ offset: 150, head_limit: 2000 }, res)).files, [file("d", hits)]);
  const late = { line: 7, column: 556, start: 555, end: 555, text: "阀".repeat(500) + "…" };
  const long = { ...response, files: [file("a", [late])] };
  assert.deepEqual((await read({ mode: "regex", query: "$", offset: 0 }, long)).files, long.files);
  for (const offset of [200, 201, Number.MAX_SAFE_INTEGER]) {
    const end = await read({ offset }, res);
    assert.deepEqual([end.files, end.page.returned, end.page.next_offset, end.page.has_more], [[], 0, null, false]);
    assert.equal(end.coverage.observed_matches, 200);
  }
});

// 窗口末端不表示后端搜完；空页也不表示整个项目零命中。
test("backend caps, size skips and scanned empty results stay distinct from paging", async () => {
  for (const output_mode of ["content", "count", "files_with_matches"]) {
    for (const [truncated, size_skipped] of [[true, 0], [false, 4], [true, 1], [false, 0]]) {
      const res = { ...response, truncated, size_skipped };
      const partial = truncated || size_skipped > 0;
      for (const files of [res.files, []]) {
        const p = await read({ output_mode, head_limit: 1, offset: 0 }, { ...res, files });
        assert.deepEqual([p.truncated, p.size_skipped, p.scanned_files], [truncated, size_skipped, 3]);
        assert.deepEqual([p.coverage.scope, p.coverage.partial, p.coverage.counts],
          ["scanned_files", partial, partial ? "lower_bound" : "scanned_only"]);
        assert.equal(p.coverage.observed_files, files.length);
        assert.equal(p.coverage.observed_matches, files.length ? 3 : 0);
        assert.equal(p.page.has_more, !!files.length);
        if (partial) assert.match(p.coverage.warning, /未知/);
      }
      const end = await read({ output_mode, offset: 99 }, res);
      assert.equal(end.page.next_offset, null);
      assert.equal(end.coverage.partial, partial);
      assert.equal(end.coverage.observed_matches, 3);
    }
  }
});

// 不能先搜出前 2000 处再过滤 glob，或者把错误类型当作未提供的参数。
test("unsupported and invalid options never reach IPC through any alias", async () => {
  assert.equal(WIRED_TOOL_CONTRACTS.search.status, "partial");
  let calls = 0;
  const dispatch = dispatchWith(async () => { calls++; return response; });
  const unsupported = [{ mode: "semantic" }, { limit: 2 }, { unknown: false }];
  const malformed = [{ output_mode: "bad" }, { output_mode: null }, { case_sensitive: "false" }, { query: " " },
    { query: 2 }, { about: 3 }, { mode: "other" }, { path: " " }, { path: false }, { path: "src", root: "alt" },
    { glob: " " }, { glob: "../escape" }, { glob: 123 }, { context: -1 }, { context: 21 }, { context: 1.5 }, { context: "1" },
    { text: "other" }, { caseSensitive: true, case_sensitive: false }, { head_limit: 0 }, { head_limit: 2001 },
    ...[-1, 1.5, NaN, Infinity, "1", null, true, Number.MAX_SAFE_INTEGER + 1].flatMap(v => [{ head_limit: v }, { offset: v }])];
  for (const type of ["search", "search_in_project", "grep_search"]) {
    for (const args of [...unsupported, ...malformed]) {
      const input = { ...call, type, ...args };
      const r = await dispatch(input, signal);
      assert.deepEqual([r.status, r.attempted, r.ok], [unsupported.includes(args) ? "denied" : "invalid_arguments", false, false]);
      for (const gatewayMode of ["agent", "ui", "plan"]) {
        assert.equal(checkToolCapability(input, { gatewayMode }).code, unsupported.includes(args) ? "UNSUPPORTED_TOOL_ARGUMENT" : "INVALID_TOOL_ARGUMENTS");
      }
    }
    for (const gatewayMode of ["ask", "chat", "reviewer"]) assert.equal(checkToolCapability({ ...call, type }, { gatewayMode }).allowed, false);
  }
  assert.equal(calls, 0);
});

// 错误或坏记录不能包装成空结果，连未选中的下一页也必须校验。
test("invalid IPC envelopes, empty scope and transport failures are not zero matches", async () => {
  const invalid = [null, {}, [], { ...response, scanned_files: 0, files: [] }, { ...response, scanned_files: 1 },
    { ...response, truncated: undefined }, { ...response, size_skipped: -1 }, { ...response, files: {} },
    ...[null, {}, file("a", []), file("a", [null]), file("a", [{ ...match(1), text: null }]),
      file("a", [{ ...match(1), line: 0 }]), file("a", [{ ...match(5), end: 2 }]), file("a", [{ ...match(1), column: 0 }])]
      .map(f => ({ ...response, files: [response.files[0], f] }))];
  for (const res of invalid) {
    const r = await dispatchWith(async () => res)({ ...call, output_mode: "count", head_limit: 1 }, signal);
    assert.deepEqual([r.status, r.attempted, r.ok, r.failure?.code], ["failed", true, false, "SEARCH_INVALID_RESPONSE"]);
  }
  for (const code of ["NO_SEARCHABLE_FILES", "INVALID_SEARCH_PATTERN", "INVALID_SEARCH_SCOPE"]) {
    const r = await dispatchWith(async () => { throw Error(`[${code}] fixture`); })(call, signal);
    assert.deepEqual([r.status, r.attempted, r.ok], ["failed", true, false]);
    assert.ok(r.content.includes(code));
  }
  for (const [dispatch, code] of [[dispatchWith(undefined), "SEARCH_UNAVAILABLE"], [dispatchWith(undefined, null), "NO_WORKSPACE"]]) {
    const r = await dispatch(call, signal);
    assert.deepEqual([r.status, r.attempted, r.failure.code], ["failed", false, code]);
  }
  // glob 筛后 0 文件属于合法空结果；无 glob 时仍拒收 scanned_files=0；context 字段坏类型必拒。
  const emptyGlob = await dispatchWith(async () => ({ files: [], scanned_files: 0, truncated: false, size_skipped: 0 }))(
    { ...call, glob: "*.go" },
    signal,
  );
  assert.equal(emptyGlob.ok, true);
  assert.equal(emptyGlob.attempted, true);
  const badCtx = await dispatchWith(async () => ({
    ...response,
    files: [file("a", [{ ...match(1), before_context: [123] }])],
  }))({ ...call, context: 1 }, signal);
  assert.deepEqual([badCtx.ok, badCtx.failure?.code], [false, "SEARCH_INVALID_RESPONSE"]);
});

// 不启动桌面或真实模型：只替换网络和 Tauri 传输，保留实际编排、审批、SSE、SDK 与工具回放。
function harness(t, batches, search = async () => response) {
  const requests = [], calls = [], approvals = [];
  const gatewayClient = new GatewayClient({ baseUrl: "http://127.0.0.1:1", fetch: async (url, init) => {
    if (new URL(url).pathname !== "/v1/chat/completions") return Response.json({});
    requests.push({ headers: init.headers, body: JSON.parse(init.body) });
    const batch = batches.shift() ?? [];
    const delta = batch.length ? { tool_calls: batch.map(([id, name, args], index) => ({
      index, id, type: "function", function: { name, arguments: JSON.stringify(args) },
    })) } : { content: "只读核查结束" };
    const choices = [{ index: 0, delta, finish_reason: batch.length ? "tool_calls" : "stop" }];
    return new Response(`data: ${JSON.stringify({ choices })}\n\ndata: [DONE]\n\n`, { headers: { "content-type": "text/event-stream" } });
  } });
  const ipcPorts = createIpcClient({ async invoke(command, args) { calls.push([command, args]); return search(args); } });
  const shared = {
    gatewayClient, requestApproval: async (call, decision) => { approvals.push([call.type, decision.gate]); return false; },
    readSecuritySettings: () => ({ defaultApprovalMode: "strict", blockDangerousCommands: true }),
  };
  const sessionId = "bf63-local";
  const agent = createDesktopAgent({ ...shared, ipcPorts, resolveModel: () => "fixture", getWorkspaceRoot: () => "/fixture", getSessionId: () => sessionId });
  const chat = new ChatOrchestrator({
    ...shared, sessionId, initialStore: new ChatStore({ sessionId }), model: "fixture", workspaceRoot: "/fixture",
    offlineDemoOnGatewayUnavailable: false, toolDispatch: agent.desktopToolDispatch,
    sessionsPersist: { appendTranscriptEvent: async () => {} }, toolSettingsProvider: () => ({ advisor: false }),
    wave3Deps: { storage: new MemoryStorage(), invoke: async () => ({ enabled: false }), notify: () => {} },
  });
  t.after(() => { chat.dispose(); agent.subagentRunner.dispose(); });
  return { chat, agent, requests, approvals, calls };
}
const search = (id, args = {}, name = "search") => [id, name, { query: "hit", ...args }];

// 仅看主请求的 schema 会漏掉子代理按名回填全部目录、或三协议下一轮丢失拒绝回执。
test("Agent → Plan, desktop child and Ask keep a narrow contract and paired three-wire results", async t => {
  const first = [search("pos", { path: "src", mode: "regex", case_sensitive: true, head_limit: 1 }),
    search("glob", { glob: "*.rs" }), search("ctx", { context: 0 }), search("unsupported", { mode: "semantic" }),
    search("bad", { offset: -1 }), search("control", { type: "read_file" }), search("fake", { mcpReadOnly: true })];
  const second = [["enter", "enter_plan_mode", {}], search("files", { output_mode: "files_with_matches", offset: 1 }),
    search("counts", { output_mode: "count" }), ["write", "write_file", { path: "blocked", content: "never" }]];
  const child = [search("child", { output_mode: "count", head_limit: 1 }), search("denied", { context: 21 }),
    search("alias", {}, "grep_search"), search("legacy", {}, "search_in_project")];
  const h = harness(t, [first, second, [], child, [], [search("ask")]], async () => ({ ...response, truncated: true, size_skipped: 2 }));
  const result = await h.chat.sendMessage("搜索后进入规划");
  assert.equal(result.outcome, "success");
  assert.equal(h.chat.getExecutionMode(), "plan");
  const byId = Object.fromEntries(result.receipts.map(r => [r.operationId, r]));
  assert.deepEqual(JSON.parse(byId.pos.content).files, [file("b", [match(1)])]);
  assert.deepEqual(JSON.parse(byId.files.content).files, [info("a")]);
  assert.equal(JSON.parse(byId.counts.content).files[0].count, 2);
  assert.equal(JSON.parse(byId.counts.content).coverage.counts, "lower_bound");
  assert.equal(byId.glob.status, "executed");
  assert.equal(byId.ctx.status, "executed");
  for (const id of ["unsupported", "bad", "control", "fake", "write"]) {
    assert.deepEqual([byId[id].status, byId[id].attempted], ["denied", false], id);
  }
  assert.equal(byId.write.failure.code, "PLAN_MODE_READ_ONLY");
  const sub = await h.agent.subagentRunner.spawn({ prompt: "只读核查", role: "reviewer" });
  assert.deepEqual(sub.toolReceipts.map(r => r.failure?.code ?? r.status),
    ["executed", "INVALID_TOOL_ARGUMENTS", "TOOL_NOT_IN_ALLOWED_SCOPE", "TOOL_NOT_IN_ALLOWED_SCOPE"]);
  assert.deepEqual(JSON.parse(sub.toolReceipts[0].content).files, [{ ...info("b"), count: 2 }]);
  h.chat.setExecutionMode("ask");
  assert.equal((await h.chat.sendMessage("问答")).outcome, "error");
  assert.deepEqual(h.requests.map(r => r.headers["x-ide-mode"]), ["agent", "agent", "plan", "subagent", "subagent", "chat"]);
  assert.deepEqual(h.calls, [
    ["search_in_project", { root: "/fixture/src", query: "hit", mode: "regex", caseSensitive: true }],
    ["search_in_project", { root: "/fixture", query: "hit", mode: null, caseSensitive: false, glob: "*.rs" }],
    ["search_in_project", { root: "/fixture", query: "hit", mode: null, caseSensitive: false, context: 0 }],
    ...Array(3).fill(["search_in_project", { root: "/fixture", query: "hit", mode: null, caseSensitive: false }]),
  ]);
  assert.deepEqual(h.approvals, []);
  const [initial, again, plan, subInit, subNext, ask] = prepareWireRequests(h.requests);
  assertWireReceipts(again, first, result.receipts.slice(0, first.length));
  assertWireReceipts(plan, [...first, ...second], result.receipts);
  assertWireReceipts(subNext, child, sub.toolReceipts);
  for (const wire of Object.keys(initial)) {
    for (const prepared of [initial, again, plan, subInit, subNext]) {
      const schema = wireTools(prepared[wire]).get("search").parameters;
      assert.deepEqual(Object.keys(schema.properties).sort(), ["about", "case_sensitive", "context", "glob", "head_limit", "mode", "offset", "output_mode", "path", "query"], wire);
      assert.deepEqual(schema.properties.mode.enum, ["literal", "regex"]);
      assert.deepEqual(schema.properties.output_mode.enum, ["files_with_matches", "content", "count"]);
      assert.equal(schema.additionalProperties, false);
    }
    assert.equal(wireTools(ask[wire]).size, 0);
  }
});

// 合法但越界走原审批；未接通的参数在审批前拒绝。错误回执不挤掉同批工具的调用号。
test("approval denial, path escape, failed IPC and valid alias share one real turn", async t => {
  const batch = [search("outside", { path: "/outside" }), search("bad", { path: "/outside", mode: "semantic" }),
    search("escape", { search_path: "../other" }, "grep_search"), search("broken", { query: "broken" }),
    search("valid", { output_mode: "count", root: "src" }, "search_in_project")];
  const h = harness(t, [batch], async args => args.query === "broken" ? {} : response);
  const result = await h.chat.sendMessage("验证只读范围");
  assert.deepEqual(h.approvals, [["search", "path"]]);
  assert.deepEqual(result.receipts.map(r => [r.failure?.code ?? r.status, r.attempted]), [
    ["USER_DENIED", false], ["UNSUPPORTED_TOOL_ARGUMENT", false], ["PATH_ESCAPE_OUTSIDE_WORKSPACE", false],
    ["SEARCH_INVALID_RESPONSE", true], ["executed", true],
  ]);
  assert.deepEqual(h.calls.map(([name, args]) => [name, args.root]), [["search_in_project", "/fixture"], ["search_in_project", "/fixture/src"]]);
  assertWireReceipts(prepareWireRequests(h.requests)[1], batch, result.receipts);
});

// 模式收紧与手动停止不是同一件事：已发出的只读 IPC 可以结束，未执行的同批搜索必须被拒绝。
test("switching to Ask while reading blocks the next search in the same batch", { timeout: 3000 }, async t => {
  const batch = [search("running", { output_mode: "count" }), search("blocked")];
  const started = Promise.withResolvers(), ipc = Promise.withResolvers();
  const h = harness(t, [batch], () => { started.resolve(); return ipc.promise; });
  const work = h.chat.sendMessage("查询时收紧模式");
  await started.promise;
  h.chat.setExecutionMode("ask");
  ipc.resolve(response);
  const result = await work;
  assert.deepEqual(result.receipts.map(r => [r.operationId, r.status, r.attempted]),
    [["running", "executed", true], ["blocked", "denied", false]]);
  assert.equal(result.receipts[1].failure.code, "ASK_MODE_NO_TOOLS");
  assert.equal(h.calls.length, 1);
  assert.equal(h.requests[1].headers["x-ide-tools"], "");
  assert.equal(h.requests[1].body.tools, undefined);
});

// 前置取消不读盘，在途取消不等不可中断的 IPC；迟到结果不得回放给之后的请求。
test("cancellation before dispatch, during IPC and on workspace change drops late replies", { timeout: 3000 }, async t => {
  let reads = 0;
  const late = Promise.withResolvers();
  const dispatch = dispatchWith(() => { reads++; return late.promise; });
  const ctrl = new AbortController();
  const pending = dispatch(call, ctrl.signal);
  ctrl.abort();
  const cancelled = await pending;
  const before = await dispatch(call, ctrl.signal);
  assert.deepEqual([cancelled.status, cancelled.attempted, before.status, before.attempted, reads], ["cancelled", true, "cancelled", false, 1]);
  late.reject(new Error("late failure"));
  for (const stop of [h => h.chat.stop(), h => h.chat.setWorkspaceRoot("/other-fixture")]) {
    const started = Promise.withResolvers(), ipc = Promise.withResolvers();
    const h = harness(t, [[search("slow"), search("later")], []], () => { started.resolve(); return ipc.promise; });
    const work = h.chat.sendMessage("只读查询");
    await started.promise;
    stop(h);
    assert.equal((await work).outcome, "cancelled");
    ipc.resolve(response);
    await h.chat.sendMessage("下一轮");
    assert.equal(h.calls.length, 1);
    assert.equal(h.requests.length, 2);
    assert.doesNotMatch(JSON.stringify(h.requests[1].body), /hit hit|\/fixture\/a/);
  }
});
