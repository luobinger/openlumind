// 超窗服务此前会把所有 schema 塞进首包，且模型没有检索入口。只用宿主发现快照，
// 不读取用户配置、不连接真实服务；从计划到网关和工具循环都要守住同一个可见集合。
import assert from "node:assert/strict";
import { test } from "node:test";
import { register } from "tsx/esm/api";
import { readFileSync } from "node:fs";
import { assertToolContractBreakdown } from "./helpers/toolContract.mjs";
import { assertWireReceipts, prepareWireRequests as prepare, taskSkillFixture, wireTools } from "./helpers/agentTurn.mjs";

register();
const {
  buildDynamicMcpTools, buildToolContractReport, buildToolRequestPlan, checkToolCapability,
} = await import("../src-next/features/agent/toolContract.ts");
const { TurnToolSearch } = await import("../src-next/app/turnToolSearch.ts");
const catalog = JSON.parse(readFileSync(new URL("../../server/prompts/tools_01431.json", import.meta.url)));
const catalogNames = catalog.map(entry => entry.function?.name ?? entry.name).filter(Boolean);

const fixture = buildDynamicMcpTools([
  { name: "small", enabled: true, tools: [{ name: "ping" }] },
  { name: "large", enabled: true, tools: Array.from({ length: 9 }, (_, i) => ({
    name: `lookup_${i}`,
    description: i === 3 ? "轴承选型 bearing" : `part ${i}`,
    input_schema: { type: "object", properties: { id: { type: "integer", minimum: i } }, required: ["id"], additionalProperties: false },
  })) },
]);
const deferred = fixture.filter(tool => tool.server === "large").map(tool => tool.publicName);

test("AW63 Agent：小服务与现有核心保留，超窗服务整体延迟，确有候选才给检索入口", () => {
  const initial = buildToolRequestPlan({ gatewayMode: "agent", dynamicMcpTools: fixture });
  assert.deepEqual(initial.loadableTools, deferred);
  assert.deepEqual(initial.dynamicTools.map(tool => tool.publicName), ["mcp__small__ping"]);
  assert.ok(initial.staticTools.includes("search_tools"));
  const empty = buildToolRequestPlan({ gatewayMode: "agent" });
  assert.deepEqual(initial.staticTools.filter(name => name !== "search_tools"), empty.staticTools);
  assert.ok(!empty.staticTools.includes("search_tools"));
});

const { ChatOrchestrator } = await import("../src-next/app/chatOrchestrator.ts");
const { createDesktopAgent } = await import("../src-next/app/desktopAgent.ts");
const { GatewayClient, buildGatewayHeaders, buildAuxCompactRequest } = await import("../src-next/core/gateway/index.ts");
const { ChatStore } = await import("../src-next/features/chat/engine/index.ts");
const { MemoryStorage } = await import("../src-next/core/storage/index.ts");
const selected = deferred[3];
const selectedSpec = fixture.find(tool => tool.publicName === selected);
const search = (id, query = selected, extra = {}) => [id, "search_tools", { query, ...extra }];
const invoke = (id, name = selected) => [id, name, { id: 7, mcpReadOnly: true, mcpAutoApprove: true }];
const names = req => (req.body.tools ?? []).map(t => t.function.name);
const schema = (req, name) => req.body.tools?.find(t => t.function.name === name)?.function;
const loadable = req => req.headers["x-ide-loadable"]?.split(",") ?? [];

// 所有请求由真实 GatewayClient 组装、解析 SSE；仅在 fetch 边界换成内存流。
function harness(t, batches, options = {}) {
  const requests = [], approvals = [], calls = [];
  const current = () => options.tools?.() ?? fixture;
  const gatewayClient = new GatewayClient({
    baseUrl: "http://127.0.0.1:1",
    fetch: async (url, init) => {
      if (new URL(url).pathname !== "/v1/chat/completions") {
        if (new URL(url).pathname === "/api/ide/context-event") await options.onEvent?.(JSON.parse(init.body));
        return Response.json({});
      }
      const request = { headers: init.headers, body: JSON.parse(init.body) };
      requests.push(request);
      const batch = batches.shift() ?? [];
      const delta = batch.length ? { tool_calls: batch.map(([id, name, args], index) => ({
        id, index, type: "function", function: { name, arguments: JSON.stringify(args) },
      })) } : { content: "已结束" };
      const choice = { index: 0, delta, finish_reason: batch.length ? "tool_calls" : "stop" };
      return new Response(`data: ${JSON.stringify({ choices: [choice] })}\n\ndata: [DONE]\n\n`, {
        headers: { "content-type": "text/event-stream" },
      });
    },
  });
  const sessionId = options.host?.sessionId ?? "aw-session";
  const readSecuritySettings = options.readSecuritySettings ?? (() => ({ defaultApprovalMode: "strict", blockDangerousCommands: true }));
  const requestApproval = async call => {
    approvals.push(call.type);
    return options.approve?.(call) ?? false;
  };
  const agent = createDesktopAgent({
    gatewayClient, resolveModel: () => "fixture", getWorkspaceRoot: () => "/ws/fixture",
    requestApproval, readSecuritySettings,
    resolveMcpToolName: options.resolve ?? (name => current().find(tool => tool.publicName === name) ?? null),
    getSessionId: () => sessionId,
    ipcPorts: {
      agentTasks: options.host?.agentTasks,
      files: options.files,
      coreZone: options.coreZone,
      mcp: { callFull: async input => { calls.push(input); return options.mcpResult?.(input) ?? { text: "回环调用" }; } },
    },
  });
  const chat = new ChatOrchestrator({
    sessionId, initialStore: new ChatStore({ sessionId }), gatewayClient, model: "fixture",
    workspaceRoot: "/ws/fixture", offlineDemoOnGatewayUnavailable: false,
    toolDispatch: options.dispatch ?? agent.desktopToolDispatch, requestApproval, readSecuritySettings,
    sessionsPersist: { appendTranscriptEvent: async () => {} },
    mcpToolsProvider: current, toolSettingsProvider: () => ({ advisor: false }),
    wave3Deps: { storage: new MemoryStorage(), invoke: options.host?.invoke ?? (async () => ({ enabled: false })), notify: () => {} },
  });
  t.after(() => { chat.dispose(); agent.subagentRunner.dispose(); });
  return { chat, agent, requests, calls, approvals };
}

function assertPair(request, id, name) {
  const messages = request.body.messages;
  const declarations = messages.flatMap(m => m.tool_calls ?? []).filter(c => c.id === id);
  const replies = messages.filter(m => m.role === "tool" && m.tool_call_id === id);
  assert.deepEqual(declarations.map(c => c.function.name), [name]);
  assert.deepEqual(replies.map(m => m.name), [name]);
  assert.ok(replies[0].content);
  return replies[0].content;
}

test("AW63 目录、双预算、冻结筛除与无候选兼容", () => {
  const report = buildToolContractReport(catalogNames);
  assertToolContractBreakdown(report);
  const row = report.rows.find(item => item.name === "search_tools");
  assert.equal(row.status, "partial");
  assert.equal(row.advertisedInAgent, false);
  assert.equal(row.advertisedInPlan, false);
  assert.match(row.gaps.join(""), /MCP.*静态/);
  const tools = buildDynamicMcpTools([
    { name: "off", enabled: false, tools: [{ name: "hidden" }] },
    { name: "bytes", enabled: true, tools: [
      { name: "big", input_schema: { type: "object", description: "液".repeat(4100) } },
      { name: "tiny" }, { name: "blocked", frozen: true }, { name: "pinned" },
    ], frozenTools: ["pinned"] },
    ...["b", "a"].map(name => ({ name, enabled: true, tools: Array.from({ length: 5 }, (_, i) => ({ name: `item${i}` })) })),
  ]);
  const plan = buildToolRequestPlan({ dynamicMcpTools: tools });
  assert.deepEqual(plan.dynamicTools.map(x => x.server), Array(5).fill("a"));
  assert.deepEqual(plan.loadableTools, ["mcp__bytes__big", "mcp__bytes__tiny", ...tools.filter(t => t.server === "b").map(t => t.publicName)]);
  assert.deepEqual(buildToolRequestPlan({ dynamicMcpTools: [...tools].reverse() }), plan);
  for (const excluded of ["mcp__bytes__blocked", "mcp__bytes__pinned", "mcp__off__hidden"]) {
    assert.equal(JSON.stringify(plan).includes(excluded), false);
  }
  const original = catalog.find(t => t.function.name === "search_tools").function.parameters;
  const params = plan.bodyTools.find(t => t.function.name === "search_tools").function.parameters;
  assert.deepEqual(params, { ...original, properties: { query: { ...original.properties.query, minLength: 1 } }, additionalProperties: false });
  for (const gatewayMode of ["plan", "chat", "ask", "subagent", "ui"]) {
    const p = buildToolRequestPlan({ gatewayMode, dynamicMcpTools: fixture, activatedMcpTools: new Set(deferred) });
    assert.ok(!p.staticTools.includes("search_tools"));
    assert.deepEqual(p.loadableTools, []);
    assert.deepEqual(p.dynamicTools, gatewayMode === "ui" ? fixture : []);
    assert.equal(checkToolCapability({ type: "search_tools", query: "lookup" }, { gatewayMode, hasLoadableTools: true }).allowed, false);
  }
});

test("AW63 真实主循环：关键词命中只对下一轮生效，精确名重复幂等，实际调用仍须审批", async t => {
  const h = harness(t, [
    [search("kw", "轴承 BEARING"), invoke("early")],
    [search("repeat"), invoke("deny")],
    [invoke("allow")],
  ], { approve: () => h.approvals.length === 2 });
  const result = await h.chat.sendMessage("查轴承");
  assert.equal(h.requests.length, 4);
  const [initial, activated, repeated, final] = h.requests;
  assert.deepEqual(loadable(initial), deferred);
  assert.ok(!schema(initial, selected));
  assert.ok(schema(initial, "search_tools").description.includes(selected));
  assert.ok(!schema(initial, "search_tools").description.includes("轴承"));
  assert.match(assertPair(activated, "kw", "search_tools"), new RegExp(selected));
  assert.match(assertPair(activated, "early", selected), /MCP_TOOL_UNAVAILABLE/);
  assert.match(assertPair(repeated, "repeat", "search_tools"), /不重复/);
  assert.match(assertPair(repeated, "deny", selected), /USER_DENIED/);
  assert.match(assertPair(final, "allow", selected), /回环调用/);
  assert.deepEqual(result.receipts.map(r => [r.operationId, r.status, r.attempted]), [
    ["kw", "executed", true], ["early", "denied", false], ["repeat", "executed", true],
    ["deny", "denied", false], ["allow", "executed", true],
  ]);
  assert.equal(result.receipts[0].mutated, false);
  for (const req of h.requests.slice(1)) {
    assert.deepEqual(loadable(req), deferred.filter(n => n !== selected));
    assert.equal(names(req).filter(n => n === selected).length, 1);
    assert.deepEqual(schema(req, selected).parameters, selectedSpec.parameters);
    assert.equal(req.body.wallAutoAdvisor, false);
    assert.equal(req.headers["x-ide-tools"].includes("advisor"), false);
  }
  assert.deepEqual(h.approvals, [selected, selected]);
  assert.deepEqual(h.calls, [{ name: "large", root: "/ws/fixture", tool: "lookup_3", args: { id: 7 } }]);
});

function checkWirePair(body, id) {
  if (body.input) {
    const items = body.input.filter(i => i.call_id === id);
    assert.deepEqual(items.map(i => i.type), ["function_call", "function_call_output"]);
    assert.equal(items[0].name, "search_tools");
    assert.equal(JSON.parse(items[0].arguments).query, selected);
    assert.match(items[1].output, new RegExp(selected));
  } else if (body.system) {
    const blocks = body.messages.flatMap(m => m.content).filter(b => b.id === id || b.tool_use_id === id);
    assert.deepEqual(blocks.map(b => b.type), ["tool_use", "tool_result"]);
    assert.equal(blocks[0].name, "search_tools");
    assert.equal(blocks[0].input.query, selected);
    assert.match(blocks[1].content, new RegExp(selected));
  } else {
    assert.match(assertPair({ body }, id, "search_tools"), new RegExp(selected));
  }
}

test("AW63 三协议真实装配：首包只见名称，第二轮受限 schema 与调用号配对；Plan、Ask 不借旧目录补工具", async t => {
  const h = harness(t, [[search("exact")]]);
  await h.chat.sendMessage("按名称检索");
  h.chat.setExecutionMode("plan");
  await h.chat.sendMessage("调查");
  h.chat.setExecutionMode("ask");
  await h.chat.sendMessage("问答");
  assert.equal(h.requests.length, 4);
  const [first, next, plan, ask] = prepare(h.requests);
  for (const wire of ["chat", "responses", "anthropic", "translatedResponses", "translatedAnthropic"]) {
    for (const [i, result] of [first, next, plan, ask].entries()) {
      const req = h.requests[i];
      const declared = new Set([...req.headers["x-ide-tools"].split(",").filter(Boolean), ...names(req)]);
      const tools = wireTools(result[wire]);
      assert.deepEqual([...tools.keys()].sort(), [...declared].sort(), wire);
      assert.ok(!tools.has("docker_compose_up") && !tools.has("gh") && !tools.has("advisor"));
      if (i < 2) {
        assert.deepEqual(tools.get("search_tools").parameters, schema(req, "search_tools").parameters);
        assert.equal(tools.get("search_tools").description, schema(req, "search_tools").description);
        assert.ok(tools.has("mcp__small__ping"));
        assert.ok(tools.get("git").parameters.properties.action.enum.includes("worktree"));
        const statics = result[wire].tools.filter(tool => !(tool.function ?? tool).name.startsWith("mcp__"));
        assert.ok(Buffer.byteLength(JSON.stringify(statics)) < 32 * 1024);
      } else {
        assert.equal(req.headers["x-ide-loadable"], undefined);
        assert.ok(!tools.has("search_tools"));
      }
      if (i !== 1) assert.ok(!tools.has(selected));
    }
    assert.deepEqual(wireTools(next[wire]).get(selected), {
      description: selectedSpec.description, parameters: selectedSpec.parameters,
    });
    checkWirePair(next[wire], "exact");
    assert.ok(!wireTools(plan[wire]).get("git").parameters.properties.action.enum.includes("push"));
    assert.equal(wireTools(ask[wire]).size, 0);
  }
  assert.equal(h.requests[3].headers["x-ide-tools"], "");
  const { headers: initial, body } = h.requests[0];
  const compact = buildAuxCompactRequest({ body, headers: {
    tools: initial["x-ide-tools"], loadable: initial["x-ide-loadable"],
    extra: { "x-ide-loadable": initial["x-ide-loadable"], "x-ide-tools": initial["x-ide-tools"] },
  } });
  assert.equal(compact.body.tools, undefined);
  const headers = buildGatewayHeaders(compact.headers);
  assert.equal(headers["x-ide-aux"], "compact");
  assert.equal(headers["x-ide-loadable"], undefined);
  assert.equal(headers["x-ide-tools"], undefined);
});

// 单独验证检索或任务会漏掉：命中后同轮子代理继承窗口、enter 之后旧权限仍生效，
// 或清除检索提示时把同一批的技能正文、任务回执也一起抹掉。嵌套请求仍只走内存 SSE。
test("BC63 主 Agent 检索、技能和任务共存；子代理不继承，Plan 撤销已激活和待激活候选，Ask 零工具", async t => {
  const host = await taskSkillFixture("bc63-turn");
  const skill = { name: "docx", args: "校核 $& $ARGUMENTS" };
  const update = { taskId: "A", activeForm: "复核中", owner: "甲", metadata: { tags: ["液压"] }, addBlocks: ["B"] };
  const scope = ["scope", "task_create", { subject: "越界", description: "", scope: "continuation" }];
  const first = [search("hit", "轴承 BEARING"), ["skill", "read_skill", skill], ["update", "task_update", update], scope];
  const forbidden = prefix => [
    search(`${prefix}-search`, "lookup"), [`${prefix}-mcp`, selected, { id: 8 }],
    [`${prefix}-skill`, "read_skill", { ...skill, args: "拒绝" }],
    [`${prefix}-update`, "task_update", { taskId: "A", owner: "乙", metadata: {} }],
  ];
  const pending = deferred[6];
  const blocked = forbidden("plan");
  const second = [
    ["review", "run_subagent", { prompt: "只读核对", role: "reviewer" }], ["call", selected, { id: 7 }],
    search("pending", pending), ["enter", "enter_plan_mode", {}], ...blocked,
    ["get", "task_get", { taskId: "A" }],
  ];
  const child = forbidden("child");
  const h = harness(t, [first, second, child, [], [], forbidden("ask")], { host, approve: () => true });
  const result = await h.chat.sendMessage("校核后转为只读计划");
  assert.equal(result.outcome, "success");
  assert.equal(h.chat.getExecutionMode(), "plan");
  const byId = Object.fromEntries(result.receipts.map(r => [r.operationId, r]));
  for (const id of ["hit", "skill", "update", "review", "call", "pending", "enter", "get"]) {
    assert.equal(byId[id]?.status, "executed", id);
  }
  assert.ok(byId.skill.content.endsWith(`正文[${skill.args}]`));
  assert.match(byId.get.content, /复核中[\s\S]*甲[\s\S]*液压[\s\S]*blocks=\[B\]/);
  assert.ok(byId.hit.content.includes(selected) && byId.pending.content.includes(pending), "撤权不改本地回执");
  for (const [id] of [scope, ...blocked]) {
    const r = byId[id];
    assert.deepEqual([r.status, r.attempted, r.failure?.code],
      ["denied", false, id === "scope" ? "UNSUPPORTED_TOOL_ARGUMENT" : "PLAN_MODE_READ_ONLY"], id);
  }
  const childReceipts = byId.review.raw.raw.toolReceipts;
  const childFailureCodes = new Map([
    ["child-search", "TOOL_NOT_IN_ALLOWED_SCOPE"],
    ["child-mcp", "SUBAGENT_READ_ONLY_DENIED"],
    ["child-skill", "TOOL_NOT_IN_ALLOWED_SCOPE"],
    ["child-update", "SUBAGENT_READ_ONLY_DENIED"],
  ]);
  assert.deepEqual(childReceipts.map(r => [r.operationId, r.status, r.attempted, r.failure?.code]),
    child.map(([id]) => [id, "denied", false, childFailureCodes.get(id)]));
  h.chat.setExecutionMode("ask");
  assert.equal((await h.chat.sendMessage("仅问答")).outcome, "error", "Ask 收到伪造工具批次必须拒绝");
  assert.deepEqual(h.approvals, ["task_update", "run_subagent", selected]);
  assert.deepEqual(h.calls, [{ name: "large", root: "/ws/fixture", tool: "lookup_3", args: { id: 7 } }]);
  assert.deepEqual(host.reads, ["read_text_file"]);
  assert.equal(host.writes.length, 1);
  const saved = host.saved();
  assert.deepEqual([saved.version, saved.tasks.length], [3, 2]);
  const [task] = saved.tasks;
  assert.deepEqual([task.owner, task.activeForm, task.metadata, task.blocks],
    [update.owner, update.activeForm, update.metadata, update.addBlocks]);

  assert.deepEqual(h.requests.map(r => r.headers["x-ide-mode"]), ["agent", "agent", "subagent", "subagent", "plan", "chat"]);
  const [initial, active, subInitial, subFinal, plan, ask] = h.requests;
  assert.deepEqual(loadable(initial), deferred);
  assert.deepEqual(loadable(active), deferred.filter(n => n !== selected));
  for (const req of [subInitial, subFinal, plan, ask]) {
    assert.equal(req.headers["x-ide-loadable"], undefined);
    assert.doesNotMatch(req.headers["x-ide-tools"], /search_tools|mcp__|task_create|task_update/);
  }
  assert.equal(ask.headers["x-ide-tools"], "");
  assert.equal(ask.body.tools, undefined);
  const [start, next, sub, subNext, readOnly, chat] = prepare(h.requests);
  assertWireReceipts(next, first, result.receipts.slice(0, first.length));
  assertWireReceipts(subNext, child, childReceipts);
  // 已执行的 MCP 历史仍须逐号回放，不能靠删除整个工具批次来隐藏之前的检索命中。
  const revoked = new Set(["hit", "pending"]);
  const replay = [...first, ...second].map(([id, name, args]) => [id, name, revoked.has(id) ? {} : args]);
  const replies = result.receipts.map(r => {
    if (!revoked.has(r.operationId)) return r;
    const content = assertPair(plan, r.operationId, "search_tools");
    assert.match(content, /失效/);
    assert.ok(!deferred.some(name => content.includes(name)));
    return { ...r, content };
  });
  assertWireReceipts(readOnly, replay, replies);
  for (const wire of Object.keys(start)) {
    const before = wireTools(start[wire]), after = wireTools(next[wire]);
    assert.equal(before.has(selected), false, wire);
    assert.deepEqual(after.get(selected)?.parameters, selectedSpec.parameters, wire);
    for (const tools of [before, after]) {
      assert.ok(tools.has("search_tools") && tools.has("mcp__small__ping"), wire);
      assert.deepEqual(Object.keys(tools.get("read_skill").parameters.properties).sort(), ["args", "name"], wire);
      assert.deepEqual(tools.get("task_update").parameters, schema(initial, "task_update").parameters, wire);
      assert.ok(!Object.hasOwn(tools.get("task_create").parameters.properties, "scope"), wire);
    }
    for (const req of [sub, subNext, readOnly, chat]) {
      const tools = wireTools(req[wire]);
      assert.ok(![...tools.keys()].some(n => n.startsWith("mcp__") || n === "search_tools" || n === "task_update" || n === "task_create"), wire);
      if (req === readOnly) {
        assert.deepEqual(Object.keys(tools.get("read_skill").parameters.properties), ["name"], wire);
        assert.ok(tools.has("task_get"), wire);
      } else if (req === chat) assert.equal(tools.size, 0, wire);
      else assert.ok(tools.has("read_file") && !tools.has("read_skill") && !tools.has("task_get"), wire);
      const payload = JSON.stringify(req[wire]);
      assert.doesNotMatch(payload, /轴承 BEARING|已选入下一轮候选|<loadable_tools>/, wire);
      assert.ok(!payload.includes(pending), `${wire} 不应泄露未执行的候选名`);
    }
  }
});

// 在同一条真实编排链覆盖已检索、刚检索和收紧后的候选。若按工具名而非调用号拼回执，
// 两个读页和三个同名 MCP 调用就会串位；只看错误码也发现不了 Anthropic 漏标错误。
function assertMixedReplay(wires, calls, receipts, errors, viaChat = receipts) {
  const { anthropic, ...chatRoutes } = wires;
  assertWireReceipts(chatRoutes, calls, viaChat);
  assertWireReceipts({ anthropic }, calls, receipts);
  for (const wire of ["anthropic", "translatedAnthropic"]) {
    const groups = wires[wire].messages.map(m => m.content).filter(c => Array.isArray(c) && c.some(b => b.type === "tool_result"));
    const results = groups.flat().filter(b => b.type === "tool_result");
    assert.deepEqual(results.filter(b => b.is_error).map(b => b.tool_use_id), errors, wire);
    const uses = wires[wire].messages.map(m => Array.isArray(m.content) ? m.content.filter(b => b.type === "tool_use") : [])
      .filter(c => c.length).map(c => c.map(b => b.id));
    assert.deepEqual(groups.map(c => c.filter(b => b.type === "tool_result").map(b => b.tool_use_id)), uses, wire);
  }
}

test("BE63 主 Agent 同批读页、受限目录、MCP 与 Plan：检索不代替授权，错误逐号回送", async t => {
  const root = "/ws/fixture", path = "泵.txt", pending = deferred[6];
  const text = "[ERROR] 文件正文\r\n末行";
  const first = [search("hit", "轴承 BEARING"), invoke("early")];
  const second = [
    ["dir", "list_dir", { path: ".", depth: 2 }], ["page", "read_file", { path, limit: 1 }],
    invoke("ok"), invoke("failed"), search("pending", pending), ["enter", "enter_plan_mode", {}],
    invoke("blocked"), search("late", "lookup"), ["bad-dir", "list_dir", { path: ".", depth: 11 }],
    ["doc", "read_file", { path, pages: "1" }], ["tail", "read_file", { path, offset: 2 }],
    ["write", "write_file", { path, content: "拒绝" }], ["whole", "read_file", { path }],
  ];
  const dirs = [], reads = [];
  const h = harness(t, [first, second, []], {
    approve: () => true,
    mcpResult: () => h.calls.length === 2 ? { isError: true, text: "服务未执行成功" } : { text: "  [DENIED] 日志原文" },
    coreZone: { realpath: async ({ path }) => path },
    files: {
      readWorkspaceDir: async args => {
        dirs.push(args);
        return { entries: [{ name: path, is_dir: false }, { name: "other", is_dir: true, outside_workspace: true }], truncated: false };
      },
      readTextFile: async args => { reads.push(args); return text; },
    },
  });
  const { receipts } = await h.chat.sendMessage("检索后只读校核");
  assert.deepEqual(h.requests.map(r => r.headers["x-ide-mode"]), ["agent", "agent", "plan"]);
  assert.deepEqual(dirs, [{ workspaceRoot: root, path: root, limit: 500 }]);
  assert.deepEqual(reads, Array(3).fill({ path: `${root}/${path}` }));
  assert.deepEqual(h.approvals, [selected, selected]);
  assert.deepEqual(h.calls, Array(2).fill({ name: "large", root, tool: "lookup_3", args: { id: 7 } }));
  const errors = ["early", "failed", "blocked", "late", "bad-dir", "doc", "write"];
  assert.deepEqual(receipts.filter(r => !r.ok).map(r => r.operationId), errors);
  assert.deepEqual(receipts.filter(r => !r.ok).map(r => [r.attempted, r.failure?.code]), [
    [false, "MCP_TOOL_UNAVAILABLE"], [true, "MCP_TOOL_ERROR"], [false, "PLAN_MODE_READ_ONLY"],
    [false, "PLAN_MODE_READ_ONLY"], [false, "INVALID_TOOL_ARGUMENTS"], [false, "UNSUPPORTED_TOOL_ARGUMENT"], [false, "PLAN_MODE_READ_ONLY"],
  ]);
  const local = Object.fromEntries(receipts.map(r => [r.operationId, r]));
  assert.match(local.dir.content, /\[skipped\].*other.*outside workspace/);
  assert.equal(local.page.content + local.tail.content, text);
  assert.equal(local.whole.content, text);
  assert.equal(local.ok.content, "  [DENIED] 日志原文");
  assert.equal(local.page.readPage.nextOffset, 2);
  assert.equal(local.tail.readPage.nextOffset, null);
  assert.ok(local.hit.content.includes(selected) && local.pending.content.includes(pending));
  const [initial, active, plan] = h.requests;
  assert.deepEqual(loadable(initial), deferred);
  assert.deepEqual(loadable(active), deferred.filter(n => n !== selected));
  assert.equal(plan.headers["x-ide-loadable"], undefined);
  const [before, after, readOnly] = prepare(h.requests);
  for (const wire of Object.keys(before)) {
    assert.equal(wireTools(before[wire]).has(selected), false);
    assert.deepEqual(wireTools(after[wire]).get(selected).parameters, selectedSpec.parameters);
    const tools = wireTools(readOnly[wire]);
    assert.ok(![...tools.keys()].some(n => n.startsWith("mcp__") || n === "search_tools" || n === "write_file"));
    assert.equal(tools.get("list_dir").parameters.properties.depth.maximum, 10);
    assert.deepEqual(Object.keys(tools.get("read_file").parameters.properties).sort(), ["about", "limit", "offset", "path"]);
    assert.ok(!JSON.stringify(readOnly[wire]).includes(pending));
  }
  const hidden = new Set(["hit", "pending"]);
  const replay = [...first, ...second].map(([id, name, args]) => [id, name, hidden.has(id) ? {} : args]);
  const expected = receipts.map(r => {
    if (hidden.has(r.operationId)) {
      const content = assertPair(plan, r.operationId, "search_tools");
      assert.match(content, /失效/);
      assert.ok(!deferred.some(n => content.includes(n)));
      return { ...r, content };
    }
    if (r.readPage) return { ...r, content: JSON.stringify({ ...r.readPage, content: r.content }) };
    if (r.operationId === "ok") return { ...r, content: `〔工具输出〕\n${r.content}` };
    return r;
  });
  assertMixedReplay(after, first, receipts.slice(0, first.length), ["early"]);
  assertMixedReplay(readOnly, replay, expected, errors);
});

// 同批搜索与按行读取的游标含义不同。进 Plan 只能撤回工具候选，不能吞掉已读文件、搜索结果或失败回执。
test("BH63 同轮检索与读取：审批收紧、搜索单位、截断和 Plan 撤权逐号回放", async t => {
  const root = "/ws/fixture";
  const project = (id, output_mode, extra = {}) => [id, "search", {
    query: "泵", output_mode, head_limit: 1, offset: 1, ...extra,
  }];
  const first = [
    search("select"), project("position", "content"), ["dir", "list_dir", { path: ".", depth: 1 }],
    ["line", "read_file", { path: "a", offset: 1, limit: 1 }], invoke("early"),
    project("tightened", "count", { path: "/outside" }), project("refused", "count", { path: "/outside" }),
  ];
  const second = [
    project("error", "count", { query: "异常" }), project("malformed", "content", { query: "坏回执" }),
    ["plan", "enter_plan_mode", {}], project("file", "files_with_matches"), project("total", "count"),
    search("revoked", "轴承"), invoke("blocked"),
  ];
  const hit = start => ({ line: 1, column: start + 1, start, end: start + 1, text: "泵泵" });
  const info = name => ({ path: `${root}/${name}`, name, rel: name });
  const scans = [];
  let tier = "ask";
  const h = harness(t, [first, second, []], {
    readSecuritySettings: () => ({ defaultApprovalMode: tier, blockDangerousCommands: true }),
    approve: () => { if (tier === "strict") return false; tier = "strict"; return true; },
    coreZone: { realpath: async ({ path }) => path },
    files: {
      readWorkspaceDir: async () => ({ entries: [{ name: "a", is_dir: false }], truncated: true }),
      readTextFile: async () => "泵泵\r\n末行",
      searchInProject: async args => {
        scans.push([args.root, args.query]);
        if (args.query === "异常") throw Error("扫描异常");
        if (args.query === "坏回执") return {};
        return { scanned_files: 3, truncated: true, size_skipped: 1, files: [
          { ...info("a"), matches: [hit(0), hit(1)] }, { ...info("b"), matches: [hit(0)] },
        ] };
      },
    },
  });
  const { receipts } = await h.chat.sendMessage("核对项目命中和可用工具后转只读");
  assert.deepEqual(scans, ["泵", "异常", "坏回执", "泵", "泵"].map(query => [root, query]));
  assert.deepEqual(h.approvals, ["search", "search"]);
  assert.deepEqual(h.calls, []);
  assert.deepEqual(receipts.filter(r => !r.ok).map(r => [r.failure?.code, r.attempted]), [
    ["MCP_TOOL_UNAVAILABLE", false], ["APPROVAL_POLICY_CHANGED", false], ["USER_DENIED", false],
    ["IPC_ERROR", true], ["SEARCH_INVALID_RESPONSE", true], ["PLAN_MODE_READ_ONLY", false], ["PLAN_MODE_READ_ONLY", false],
  ]);
  const local = Object.fromEntries(receipts.map(r => [r.operationId, r]));
  assert.match(local.dir.content, /\[truncated\]/);
  assert.equal(local.line.content, "泵泵\r\n");
  assert.equal(local.line.readPage.nextOffset, 2);
  for (const [id, unit, next, expected] of [
    ["position", "match", 2, { ...info("a"), matches: [hit(1)] }],
    ["file", "file", null, info("b")], ["total", "file", null, { ...info("b"), count: 1 }],
  ]) {
    const { files, page, coverage } = JSON.parse(local[id].content);
    assert.deepEqual([files, page.unit, page.next_offset], [[expected], unit, next]);
    assert.deepEqual([coverage.observed_matches, coverage.observed_files, coverage.counts], [3, 2, "lower_bound"]);
    assert.match(coverage.warning, /未知/);
  }
  const [, active, plan] = prepare(h.requests);
  for (const wire of Object.keys(plan)) {
    assert.ok(wireTools(active[wire]).has(selected));
    const names = wireTools(plan[wire]);
    assert.ok(names.has("search") && !names.has("search_tools") && !names.has(selected));
  }
  const errors = ["early", "tightened", "refused", "error", "malformed", "revoked", "blocked"];
  const sent = receipts.map(r => r.readPage ? { ...r, content: JSON.stringify({ ...r.readPage, content: r.content }) } : r);
  assertMixedReplay(active, first, sent.slice(0, first.length), errors.slice(0, 3));
  assert.ok(local.select.content.includes(selected));
  const hidden = assertPair(h.requests[2], "select", "search_tools");
  assert.match(hidden, /失效/);
  assert.ok(!hidden.includes(selected));
  assertMixedReplay(plan, [["select", "search_tools", {}], ...first.slice(1), ...second],
    [{ ...local.select, content: hidden }, ...sent.slice(1)], errors);
});

// 分页搜索也要遵守 BE63 的读回执判据：宿主只给 status 或 cancelled 时，不能给模型回送成功。
test("BH63 同批搜索别名的稀疏负回执不能变成执行成功，不影响工具候选装配", async t => {
  const replies = [
    { status: "denied" }, { status: "invalid_arguments" }, { cancelled: true },
    { status: "cancelled" }, { status: "failed" }, { attempted: false },
  ];
  const batch = [search("candidate"), ...replies.map((_, i) => [
    `q${i}`, ["search", "grep_search", "search_in_project"][i % 3], { query: String(i), output_mode: "count" },
  ])];
  const h = harness(t, [batch], {
    dispatch: async call => ({ ...replies[call.query], content: `未获得搜索页 ${call.query}` }),
  });
  const { receipts } = await h.chat.sendMessage("校验宿主回执");
  assert.deepEqual(receipts.slice(1).map(r => [r.status, r.ok, r.attempted]), [
    ["denied", false, false], ["invalid_arguments", false, false], ["cancelled", false, true],
    ["cancelled", false, true], ["failed", false, true], ["failed", false, false],
  ]);
  assert.ok(schema(h.requests[1], selected));
  // Chat 和经 Chat 归一化的 Responses 会追加取消说明；原生 Messages 和本地证据仍保留原文。
  const viaChat = receipts.map(r => r.status === "cancelled" ? {
    ...r, content: r.content + "\n[agent-health]\n[cancelled] 本次执行被取消，结果不能作为通过或失败证据。",
  } : r);
  assertMixedReplay(prepare([h.requests[1]])[0], batch, receipts, batch.slice(1).map(([id]) => id), viaChat);
});

// 已检索的候选仍待下一次模型请求才能激活。取消在途查询后，迟到结果、候选和队列都要失效。
test("BH63 搜索中途停止不续读、不回放迟到命中、不跨轮激活", { timeout: 3000 }, async t => {
  const started = Promise.withResolvers(), late = Promise.withResolvers();
  let reads = 0;
  const h = harness(t, [[search("pending"), ["slow", "search", { query: "迟到", head_limit: 1 }],
    ["queued", "read_file", { path: "a" }]], [invoke("stale")], []], { files: {
    searchInProject: () => { started.resolve(); return late.promise; },
    readTextFile: async () => { reads++; return "未授权续读"; },
  } });
  const work = h.chat.sendMessage("停止查询");
  await started.promise;
  h.chat.stop();
  const cancelled = await work;
  assert.equal(cancelled.outcome, "cancelled");
  assert.deepEqual(cancelled.receipts.map(r => [r.operationId, r.status]), [["pending", "executed"], ["slow", "cancelled"]]);
  late.reject(Error("迟到异常"));
  const next = await h.chat.sendMessage("重新核对");
  assert.equal(next.receipts[0].failure.code, "MCP_TOOL_UNAVAILABLE");
  assert.equal(reads + h.calls.length + h.approvals.length, 0);
  assert.equal(h.requests.length, 3);
  assert.ok(!schema(h.requests[1], selected));
  assert.doesNotMatch(JSON.stringify(h.requests[1].body), /迟到异常|未授权续读|已选入下一轮候选/);
});

// 服务在异步审批时被撤下，随后读文件期间又恢复：即使公开名与 schema 一模一样，
// 宿主已经观察到的失效不能在同批后半段或下一次组包时被忘掉。重新检索和重新审批才可执行。
test("BE63 同批观察到撤销后恢复，不续用旧检索、待激活候选或审批", async t => {
  let tools = fixture;
  const other = deferred[6];
  const h = harness(t, [
    [search("hit")], [search("pending", other), invoke("stale"), ["resume", "read_file", { path: "a" }], invoke("again")],
    [invoke("inherited"), invoke("pending-call", other), search("fresh")], [invoke("approved")], [],
  ], {
    tools: () => tools,
    approve: () => { if (h.approvals.length === 1) tools = []; return true; },
    files: { readTextFile: async () => { tools = fixture; return "恢复时的正文"; } },
  });
  const { receipts } = await h.chat.sendMessage("服务恢复后重新检索");
  assert.deepEqual(receipts.filter(r => !r.ok).map(r => [r.operationId, r.failure?.code, r.attempted]),
    ["stale", "again", "inherited", "pending-call"].map(id => [id, "MCP_TOOL_UNAVAILABLE", false]));
  assert.deepEqual(h.approvals, [selected, selected]);
  assert.equal(h.calls.length, 1);
  assert.equal(receipts.at(-1).operationId, "approved");
  assert.equal(receipts.at(-1).ok, true);
  assert.deepEqual(loadable(h.requests[2]), deferred);
  for (const req of h.requests.slice(2)) {
    for (const id of ["hit", "pending"]) assert.match(assertPair(req, id, "search_tools"), /失效/);
    assert.equal(schema(req, other), undefined);
  }
  assert.deepEqual(schema(h.requests[3], selected).parameters, selectedSpec.parameters);
});

// 语言和搜索不应改写安全设置。审批期间收紧配置只能作废那一次同意，不阻断随后合规的只读页。
test("BE63 跨语言搜索审批项时收紧设置：作废在途授权，文件只读与下一次逐次审批正常", async t => {
  const { readSecuritySettings, writeSecuritySettings } = await import("../src-next/features/settings/settingsPrefs.ts");
  const { searchSettings } = await import("../src-next/features/settings/settingsModel.ts");
  const { DEFAULT_SETTINGS_TAB_SPECS } = await import("../src-next/features/settings/defaultSettingsTabs.ts");
  const storage = new MemoryStorage();
  const settings = () => readSecuritySettings(storage);
  writeSecuritySettings({ defaultApprovalMode: "strict", blockDangerousCommands: false }, storage);
  const h = harness(t, [[search("select")], [invoke("old"), ["page", "read_file", { path: "a", limit: 1 }], invoke("new")], []], {
    readSecuritySettings: settings, files: { readTextFile: async () => "甲\n乙" },
    approve: () => {
      if (h.approvals.length === 1) writeSecuritySettings({ ...settings(), blockDangerousCommands: true }, storage);
      return true;
    },
  });
  for (const [locale, query, label] of [["en-US", "改动前审批", "Approval before changes"], ["zh-CN", "approval", "改动前审批"]]) {
    assert.ok(searchSettings(DEFAULT_SETTINGS_TAB_SPECS, query, locale).some(x => x.id === "security" && x.label === label));
  }
  assert.deepEqual(settings(), { defaultApprovalMode: "strict", blockDangerousCommands: false });
  const { receipts } = await h.chat.sendMessage("重新确认");
  assert.deepEqual(receipts.map(r => [r.operationId, r.status]), [["select", "executed"], ["old", "denied"], ["page", "executed"], ["new", "executed"]]);
  assert.equal(receipts[1].failure.code, "APPROVAL_POLICY_CHANGED");
  assert.equal(receipts[1].attempted, false);
  assert.equal(receipts[2].readPage.nextOffset, 2);
  assert.deepEqual(h.approvals, [selected, selected]);
  assert.equal(h.calls.length, 1);
  assert.deepEqual(settings(), { defaultApprovalMode: "strict", blockDangerousCommands: true });
});

test("AW63 参数或控制字段夹带被拒，缺失目录不会变成候选，零命中和不可检索分开回执", async t => {
  const invalid = [
    search("blank", "  "), search("number", 12), search("empty", null), ["none", "search_tools", {}],
    ...["type", "paths", "mcpReadOnly", "mcpAutoApprove", "loadable", "sessionId", "args"].map(key =>
      search(key, selected, { [key]: "spoof" })),
  ];
  const h = harness(t, [[...invalid, search("unknown", "http_request"), search("missing", "lookup_missing")]]);
  const result = await h.chat.sendMessage("拒绝越界检索");
  assert.equal(result.receipts.length, invalid.length + 2);
  for (const [i, [id]] of invalid.entries()) {
    const receipt = result.receipts[i];
    assert.deepEqual([receipt.status, receipt.attempted], ["denied", false]);
    assert.match(assertPair(h.requests[1], id, "search_tools"), /INVALID_TOOL_ARGUMENTS|UNSUPPORTED_TOOL_ARGUMENT/);
  }
  for (const id of ["unknown", "missing"]) {
    assert.match(assertPair(h.requests[1], id, "search_tools"), /未找到/);
  }
  assert.deepEqual(loadable(h.requests[1]), deferred);
  assert.deepEqual(h.approvals, []);
  assert.deepEqual(h.calls, []);
  const empty = harness(t, [[search("nohost")]], { tools: () => [] });
  const refused = await empty.chat.sendMessage("无候选");
  assert.equal(refused.receipts[0].attempted, false);
  assert.match(assertPair(empty.requests[1], "nohost", "search_tools"), /TOOL_SEARCH_UNAVAILABLE/);
  for (const req of empty.requests) {
    assert.equal(req.headers["x-ide-loadable"], undefined);
    assert.ok(!req.headers["x-ide-tools"].includes("search_tools"));
    assert.ok(!schema(req, "search_tools"));
  }
});

test("AW63 同批进入 Plan 前后：不激活、不允许追调，Ask 伪造调用无权执行", async t => {
  const h = harness(t, [[search("before"), ["enter", "enter_plan_mode", {}], search("after"), invoke("blocked")]]);
  const result = await h.chat.sendMessage("转为计划");
  assert.deepEqual(result.receipts.map(r => r.status), ["executed", "executed", "denied", "denied"]);
  const next = h.requests[1];
  assert.equal(next.headers["x-ide-mode"], "plan");
  assert.equal(next.headers["x-ide-loadable"], undefined);
  assert.ok(!names(next).some(n => n.startsWith("mcp__") || n === "search_tools"));
  assert.ok(!next.headers["x-ide-tools"].includes("search_tools"));
  assert.ok(result.receipts[0].content.includes(selected), "本地历史保留当时真实命中");
  assert.ok(!assertPair(next, "before", "search_tools").includes(selected), "变更权限后不回放旧候选");
  assert.deepEqual(JSON.parse(next.body.messages.flatMap(m => m.tool_calls ?? []).find(c => c.id === "before").function.arguments), {});
  assert.match(assertPair(next, "after", "search_tools"), /TOOL_SEARCH_UNAVAILABLE|PLAN_MODE_READ_ONLY/);
  assert.match(assertPair(next, "blocked", selected), /PLAN_MODE_READ_ONLY/);
  const ask = harness(t, [[search("ask")]]);
  ask.chat.setExecutionMode("ask");
  assert.equal((await ask.chat.sendMessage("问答")).outcome, "error");
  assert.equal(ask.requests.length, 1);
  assert.equal(ask.requests[0].headers["x-ide-tools"], "");
  assert.equal(ask.requests[0].headers["x-ide-loadable"], undefined);
  assert.equal(ask.requests[0].body.tools, undefined);
  assert.deepEqual([...h.calls, ...h.approvals, ...ask.calls, ...ask.approvals], []);
});

test("AW63 子代理即使猜中已激活公开名也没有检索、MCP 或审批权限", async t => {
  const h = harness(t, [[search("first")], [], [search("child"), invoke("guess")]]);
  await h.chat.sendMessage("先激活");
  assert.ok(schema(h.requests[1], selected));
  // 即使宿主复用父请求的工具与补充头，子代理仍应按自己的白名单独立组包。
  const child = await h.agent.subagentRunner.spawn({
    prompt: "仅调查", role: "reviewer", tools: h.requests[1].body.tools,
    headers: {
      loadable: deferred.join(","), tools: selected,
      extra: { "X-IDE-Mode": "agent", "X-IDE-Tools": selected, "X-IDE-Loadable": deferred.join(","), "x-safe": "kept" },
    },
  });
  assert.deepEqual(child.toolReceipts.map(r => [r.failure?.code, r.attempted]), [
    ["TOOL_NOT_IN_ALLOWED_SCOPE", false], ["SUBAGENT_READ_ONLY_DENIED", false],
  ]);
  for (const req of h.requests.slice(2)) {
    assert.equal(req.headers["x-ide-mode"], "subagent");
    assert.equal(req.headers["x-safe"], "kept");
    assert.equal(req.headers["x-ide-loadable"], undefined);
    assert.doesNotMatch(req.headers["x-ide-tools"], /search_tools|mcp__/);
    // 只按名发送会被网关补回 pages、glob 等；只传白名单内的窄声明，不继承主 Agent 的动态窗口。
    assert.deepEqual(names(req).sort(), ["list_dir", "read_file", "search"]);
    for (const name of names(req)) {
      assert.ok(req.headers["x-ide-tools"].split(",").includes(name));
      assert.deepEqual(schema(req, name), schema(h.requests[1], name));
    }
  }
  assert.match(assertPair(h.requests[3], "child", "search_tools"), /TOOL_NOT_IN_ALLOWED_SCOPE/);
  assert.deepEqual([...h.calls, ...h.approvals], []);
});

for (const trigger of ["stop", "switchSession"]) {
  test(`AW63 ${trigger}：检索已完成、回执尚未返回时失效，下一次用户请求重置窗口`, { timeout: 3000 }, async t => {
    let stopped = false;
    const h = harness(t, [[search("aborted")]], {
      onEvent: async body => {
        if (body.event === "PostToolUse" && !stopped) {
          stopped = true;
          if (trigger === "stop") h.chat.stop();
          else await h.chat.switchSession("other");
        }
      },
    });
    const result = await h.chat.sendMessage("取消");
    assert.ok(stopped);
    assert.equal(result.outcome, "cancelled");
    assert.equal(h.requests.length, 1);
    await h.chat.sendMessage("重试");
    assert.equal(h.requests.length, 2);
    assert.deepEqual(loadable(h.requests[1]), deferred);
    assert.ok(!schema(h.requests[1], selected));
    assert.ok(!h.requests[1].body.messages.some(m => m.tool_call_id === "aborted"));
    assert.deepEqual([...h.calls, ...h.approvals], []);
  });
}

test("AW63 审批期间撤销服务或同名替换：旧同意无效，下一轮不复用旧激活", async t => {
  // 重新发现同名但不同的输入协议；服务仍应整体超窗，不把新服务正常进入首包误当成激活。
  const changed = fixture.map(t => t.publicName === selected ? { ...t, parameters: { type: "object", properties: {} } } : t);
  for (const replacement of [[], changed, [...fixture, { ...selectedSpec, tool: "other" }]]) {
    let tools = fixture;
    const h = harness(t, [[search("select")], [invoke("stale")]], {
      tools: () => tools, approve: () => { tools = replacement; return true; },
    });
    const result = await h.chat.sendMessage("撤销");
    assert.deepEqual(h.approvals, [selected]);
    assert.deepEqual(h.calls, []);
    assert.equal(result.receipts[1].failure?.code, "MCP_TOOL_UNAVAILABLE");
    assert.equal(result.receipts[1].attempted, false);
    assert.ok(!schema(h.requests[2], selected));
    assert.ok(!assertPair(h.requests[2], "select", "search_tools").includes(selected), "撤销或更换 schema 后不回送激活提示");
    assertPair(h.requests[2], "stale", selected);
  }
});

test("AW63 最终反查失效不能退回拆公开名执行，不能借通用 MCP 别名自动授权", async t => {
  let lookups = 0;
  const h = harness(t, [[search("one")], [invoke("gone"), invoke("restored")], []], {
    approve: () => true, resolve: () => ++lookups === 1 ? null : selectedSpec,
  });
  const result = await h.chat.sendMessage("服务已断开");
  assert.deepEqual(h.approvals, [selected]);
  assert.deepEqual(h.calls, []);
  assert.equal(lookups, 1);
  assert.deepEqual(result.receipts.slice(1).map(r => r.attempted), [false, false]);
  for (const id of ["gone", "restored"]) assert.match(assertPair(h.requests[2], id, selected), /MCP_TOOL_UNAVAILABLE/);
  assert.match(assertPair(h.requests[2], "one", "search_tools"), /失效/);
  assert.equal(schema(h.requests[2], selected), undefined);
});

test("AW63 超长清单按完整公开名截断提示而不截断检索；最后一个候选激活后撤下入口", async t => {
  const many = buildDynamicMcpTools([{ name: "parts", enabled: true,
    tools: Array.from({ length: 140 }, (_, i) => ({ name: `hydraulic_pump_selection_${i}` })) }]);
  const last = many.at(-1).publicName;
  const h = harness(t, [[search("tail", last)]], { tools: () => many });
  await h.chat.sendMessage("精确名检索");
  const first = h.requests[0];
  assert.ok(first.headers["x-ide-loadable"].length <= 4096);
  assert.deepEqual(loadable(first), many.slice(0, loadable(first).length).map(tool => tool.publicName));
  assert.ok(!loadable(first).includes(last));
  assert.ok(schema(h.requests[1], last));
  const one = buildDynamicMcpTools([{ name: "large", enabled: true, tools: [{ name: "one",
    input_schema: { type: "object", description: "液".repeat(4600) } }] }]);
  const name = one[0].publicName;
  const single = harness(t, [[search("first", name), search("again", name)]], { tools: () => one });
  await single.chat.sendMessage("大 schema");
  assert.equal(names(single.requests[1]).filter(n => n === name).length, 1);
  assert.equal(single.requests[1].headers["x-ide-loadable"], undefined);
  assert.ok(!single.requests[1].headers["x-ide-tools"].includes("search_tools"));
  assert.match(assertPair(single.requests[1], "again", "search_tools"), /不重复/);
  await single.chat.sendMessage("新请求");
  assert.deepEqual(loadable(single.requests[2]), [name]);
  assert.ok(!schema(single.requests[2], name));
});

test("AW63 首包八个同关键词工具不能挤掉唯一的延迟命中", async t => {
  const tools = buildDynamicMcpTools([
    ...Array.from({ length: 8 }, (_, i) => ({ name: `a${i}`, enabled: true, tools: [{ name: "valve" }] })),
    { name: "z", enabled: true, tools: [{ name: "valve" }, { name: "gear" }] },
  ]);
  const h = harness(t, [[search("match", "valve")]], { tools: () => tools });
  await h.chat.sendMessage("查阀");
  assert.deepEqual(loadable(h.requests[0]), ["mcp__z__gear", "mcp__z__valve"]);
  assert.deepEqual(loadable(h.requests[1]), ["mcp__z__gear"]);
  assert.ok(schema(h.requests[1], "mcp__z__valve"));
});

test("AW63 超预算不报激活、拒绝和错配回执不生效，不能靠伪造内容或上轮调用号装入", async t => {
  const tooBig = buildDynamicMcpTools([{ name: "large", enabled: true, tools: [{ name: "big",
    input_schema: { type: "object", description: "液".repeat(95000) } }] }]);
  const h = harness(t, [[search("huge", tooBig[0].publicName)]], { tools: () => tooBig });
  await h.chat.sendMessage("超预算");
  assert.match(assertPair(h.requests[1], "huge", "search_tools"), /超过工具窗口预算，未加载/);
  assert.ok(!schema(h.requests[1], tooBig[0].publicName));
  for (const override of [{ status: "denied" }, { ok: false }, { attempted: false }, { cancelled: true },
    { operationId: "wrong" }, { toolName: "other" }, { failure: { code: "denied" } }, { raw: {} }]) {
    const turn = new TurnToolSearch();
    turn.bind(buildToolRequestPlan({ dynamicMcpTools: fixture }), fixture);
    const raw = turn.search(selected, "q", fixture);
    const receipt = { ...raw, toolName: "search_tools", operationId: "q", raw, ...override };
    const history = [
      { role: "assistant", calls: [{ name: "search_tools", id: "q", args: { query: selected } }] },
      { role: "tool", toolName: "search_tools", toolCallId: "q", receipt },
    ];
    assert.equal(turn.advance("agent", fixture, history).size, 0);
    assert.equal(turn.advance("agent", fixture, history).size, 0);
  }
});
