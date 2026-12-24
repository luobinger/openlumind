// R 组联测（Q + E2 + E63 合流）：
// 1. update_plan 会话归属只认宿主，模型自带 sessionId/session_id 不得跨会话写清单，用户手动勾选不被覆盖；
// 2. Next 真实 ChatOrchestrator 请求经离线网关三协议（Chat/Responses/Anthropic）最终声明与契约、能力门禁、
//    Plan 只读范围一致，覆盖 Ask 空工具、Plan 只读、advisor 关闭、动态 MCP、中文项目根与旧客户端；
// 3. 中文项目根下正常工具轮恰好派发一次，未完整终止的异常工具轮零派发。
// 全部使用 127.0.0.1 假网关、内存 IPC、os.tmpdir 临时目录与隔离 Python brain.prepare；不读真实用户数据/凭据、
// 不启动桌面应用、不外连。
import assert from "node:assert/strict";
import { test } from "node:test";
import http from "node:http";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { execFileSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { register } from "tsx/esm/api";

register();

const HERE = dirname(fileURLToPath(import.meta.url));
const APP_DIR = resolve(HERE, "..");
const PRODUCT_DIR = resolve(APP_DIR, "..");

const {
  advertisedStaticToolNames,
  buildDynamicMcpTools,
  buildToolRequestPlan,
  checkToolCapability,
  WIRED_TOOL_CONTRACTS,
} = await import("../src-next/features/agent/toolContract.ts");
const { createDesktopToolDispatch } = await import("../src-next/features/agent/desktopToolDispatch.ts");
const { ChatOrchestrator } = await import("../src-next/app/chatOrchestrator.ts");
const { bindHostSessionForUpdatePlan } = await import("../src-next/app/chatOrchestratorSession.ts");
const {
  authorizePlanToolCall,
  isPlanReadOnlyToolCall,
} = await import("../src-next/app/chatOrchestratorPlan.ts");
const { GatewayClient } = await import("../src-next/core/gateway/index.ts");
const { ChatStore } = await import("../src-next/features/chat/engine/index.ts");
const { MemoryStorage } = await import("../src-next/core/storage/index.ts");
const { readSecuritySettings, writeSecuritySettings } = await import(
  "../src-next/features/settings/settingsPrefs.ts"
);

const CATALOG = JSON.parse(
  readFileSync(resolve(PRODUCT_DIR, "server/prompts/tools_01431.json"), "utf8"),
).map((entry) => entry.function);
const CATALOG_MAP = Object.fromEntries(CATALOG.map((fn) => [fn.name, fn]));
const AGENT_READ_SKILL_SCHEMA = {
  type: "object",
  properties: { name: { type: "string" }, args: { type: "string" } },
  required: ["name"],
  additionalProperties: false,
};
const PLAN_READ_SKILL_SCHEMA = {
  type: "object",
  properties: { name: { type: "string" } },
  required: ["name"],
  additionalProperties: false,
};

function resolvePython() {
  const venv = resolve(PRODUCT_DIR, "local_brain_gateway/.venv/bin/python");
  return existsSync(venv) ? venv : (process.env.PYTHON ?? "python3");
}

function createSyncStore(sessionId) {
  return new ChatStore({
    sessionId,
    scheduleFlush: (flush) => {
      flush();
      return () => {};
    },
  });
}

function createSecurityStorage(mode = "auto") {
  const storage = new MemoryStorage();
  writeSecuritySettings({ defaultApprovalMode: mode, blockDangerousCommands: true }, storage);
  return storage;
}

const DYNAMIC_SERVERS = [
  {
    name: "fixture",
    enabled: true,
    tools: [
      {
        name: "ping",
        description: "ping fixture tool",
        input_schema: {
          type: "object",
          properties: { msg: { type: "string" } },
          required: ["msg"],
        },
      },
      { name: "frozen-tool", description: "frozen by tool flag", frozen: true },
      { name: "pinned-tool", description: "frozen by pin" },
    ],
    frozenTools: ["pinned-tool"],
  },
  {
    name: "disabled-svc",
    enabled: false,
    tools: [{ name: "hidden", description: "must not be advertised" }],
  },
];
const DYNAMIC_TOOLS = buildDynamicMcpTools(DYNAMIC_SERVERS);
assert.equal(DYNAMIC_TOOLS.length, 1, "动态 MCP 夹具只保留启用且未冻结的那个工具");
const DYNAMIC_NAME = DYNAMIC_TOOLS[0].publicName;
assert.equal(DYNAMIC_NAME, "mcp__fixture__ping");

// ---------------------------------------------------------------------------
// 1. update_plan 会话归属与用户修改保留
// ---------------------------------------------------------------------------

function createChecklistPort() {
  const calls = [];
  const state = new Map();
  return {
    calls,
    state,
    port: {
      read: async ({ sessionId }) => {
        calls.push(["read", { sessionId }]);
        return [...state.values()]
          .filter((step) => step.sessionId === sessionId)
          .map((step) => ({ ...step }));
      },
      write: async (args) => {
        calls.push(["write", args]);
        const key = `${args.sessionId}/${args.stepId}`;
        const prev = state.get(key);
        if (prev?.userOverride && !args.userOverride) {
          return { applied: false, reason: "user_override", step: prev };
        }
        const version = (prev?.version ?? 0) + 1;
        const step = {
          sessionId: args.sessionId,
          stepId: args.stepId,
          status: args.status,
          version,
          userOverride: Boolean(args.userOverride),
        };
        state.set(key, step);
        return { applied: true, reason: null, step };
      },
    },
  };
}

test("R update_plan: host session wins over model sessionId/session_id, and user overrides survive", async () => {
  // 纯函数：剥离模型的 sessionId/session_id，只写入宿主当前会话。
  const bound = bindHostSessionForUpdatePlan(
    { type: "update_plan", sessionId: "victim", session_id: "victim-2", steps: [] },
    "host-session",
  );
  assert.equal(bound.sessionId, "host-session");
  assert.equal("session_id" in bound, false);
  const untouched = { type: "read_file", path: "a.ts", sessionId: "keep" };
  assert.equal(bindHostSessionForUpdatePlan(untouched, "host-session"), untouched);

  const fixture = createChecklistPort();
  const dispatch = createDesktopToolDispatch({
    getWorkspaceRoot: () => "/ws/fixture",
    getSessionId: () => "host-session",
    ipcPorts: { checklist: fixture.port },
  });
  const signal = new AbortController().signal;
  const receipt = await dispatch(
    {
      type: "update_plan",
      sessionId: "victim-session",
      session_id: "victim-session-2",
      steps: [{ content: "检查清单写入", status: "in_progress" }],
    },
    signal,
  );
  assert.equal(receipt.ok, true);
  const writes = fixture.calls.filter(([kind]) => kind === "write").map(([, args]) => args);
  assert.deepEqual(
    writes.map((item) => [item.sessionId, item.stepId, item.status]),
    [["host-session", "plan-001", "in_progress"]],
    "模型传的 victim 会话不得收到写入",
  );
  assert.equal([...fixture.state.keys()].every((key) => key.startsWith("host-session/")), true);

  // 用户手动勾选优先于模型：即使模型同时伪造会话 ID，也按宿主会话判定 user_override 并保留原状态。
  const overrideFixture = createChecklistPort();
  overrideFixture.state.set("host-session/plan-001", {
    sessionId: "host-session",
    stepId: "plan-001",
    status: "completed",
    version: 1,
    userOverride: true,
  });
  const overrideDispatch = createDesktopToolDispatch({
    getWorkspaceRoot: () => "/ws/fixture",
    getSessionId: () => "host-session",
    ipcPorts: { checklist: overrideFixture.port },
  });
  const rejected = await overrideDispatch(
    {
      type: "update_plan",
      sessionId: "victim-session",
      steps: [{ content: "模型想覆盖", status: "pending" }],
    },
    signal,
  );
  assert.equal(rejected.ok, false);
  assert.equal(rejected.attempted, true);
  assert.equal(rejected.failure.code, "PLAN_WRITE_REJECTED");
  assert.match(rejected.content, /user_override/);
  assert.equal(overrideFixture.state.get("host-session/plan-001").status, "completed");
  assert.equal(overrideFixture.state.has("victim-session/plan-001"), false);

  // 无宿主会话、无注入会话时诚实失败。
  const noSession = createDesktopToolDispatch({
    getWorkspaceRoot: () => "/ws/fixture",
    ipcPorts: { checklist: createChecklistPort().port },
  });
  const missing = await noSession(
    { type: "update_plan", steps: [{ content: "无会话", status: "pending" }] },
    signal,
  );
  assert.equal(missing.ok, false);
  assert.equal(missing.failure.code, "NO_SESSION");

  // 真实 ChatOrchestrator 链路：模型每轮都塞 victim 会话；切换会话后也必须落到新的宿主会话。
  const modelReplies = [
    { calls: [{ id: "u1", name: "update_plan", args: {
      sessionId: "victim-session",
      session_id: "victim-session-2",
      steps: [{ content: "第一步", status: "in_progress" }],
    } }] },
    { text: "完成" },
    { calls: [{ id: "u2", name: "update_plan", args: {
      sessionId: "r-host-session",
      session_id: "r-host-session",
      steps: [{ content: "新会话第一步", status: "pending" }],
    } }] },
    { text: "完成" },
  ];
  let requestIndex = 0;
  const server = http.createServer(async (req, res) => {
    const chunks = [];
    for await (const chunk of req) chunks.push(chunk);
    const body = chunks.length ? JSON.parse(Buffer.concat(chunks).toString("utf8")) : {};
    if (req.url === "/v1/chat/completions") {
      const turn = modelReplies[Math.min(requestIndex, modelReplies.length - 1)];
      requestIndex += 1;
      res.writeHead(200, { "content-type": "text/event-stream" });
      if (turn.calls) {
        res.write(`data: ${JSON.stringify({ choices: [{ index: 0, delta: {
          tool_calls: turn.calls.map((call, index) => ({
            index,
            id: call.id,
            type: "function",
            function: { name: call.name, arguments: JSON.stringify(call.args) },
          })),
        }, finish_reason: null }] })}\n\n`);
        res.write(`data: ${JSON.stringify({ choices: [{ index: 0, delta: {}, finish_reason: "tool_calls" }] })}\n\n`);
      } else {
        res.write(`data: ${JSON.stringify({ choices: [{ index: 0, delta: { content: turn.text }, finish_reason: null }] })}\n\n`);
        res.write(`data: ${JSON.stringify({ choices: [{ index: 0, delta: {}, finish_reason: "stop" }] })}\n\n`);
      }
      res.end("data: [DONE]\n\n");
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
  const storage = createSecurityStorage("auto");
  const checklist = createChecklistPort();
  const localDispatch = createDesktopToolDispatch({
    getWorkspaceRoot: () => "/ws/fixture",
    // 故意不接 getSessionId：验证 ChatOrchestrator 分发入口自己完成宿主绑定。
    ipcPorts: { checklist: checklist.port },
  });
  const orchestrator = new ChatOrchestrator({
    sessionId: "r-host-session",
    initialStore: createSyncStore("r-host-session"),
    gatewayClient: new GatewayClient({ baseUrl: `http://127.0.0.1:${server.address().port}` }),
    offlineDemoOnGatewayUnavailable: false,
    workspaceRoot: "/ws/fixture",
    model: "fixture",
    readSecuritySettings: () => readSecuritySettings(storage),
    toolDispatch: async (call, callSignal) => localDispatch(call, callSignal),
    wave3Deps: { storage, invoke: async () => ({ enabled: false }), notify: () => {} },
  });
  try {
    const first = await orchestrator.sendMessage("先建清单");
    assert.equal(first.outcome, "success");
    assert.equal(first.receipts[0]?.status, "executed");
    await orchestrator.switchSession("r-second-session");
    const second = await orchestrator.sendMessage("换会话再建清单");
    assert.equal(second.outcome, "success");
    assert.equal(second.receipts[0]?.status, "executed");
    const writes = checklist.calls.filter(([kind]) => kind === "write").map(([, args]) => args);
    assert.deepEqual(
      writes.map((item) => [item.sessionId, item.stepId, item.status]),
      [
        ["r-host-session", "plan-001", "in_progress"],
        ["r-second-session", "plan-001", "pending"],
      ],
      "每轮都落到当时的宿主会话，模型伪造的 victim/旧会话 ID 无效",
    );
    assert.equal([...checklist.state.keys()].some((key) => key.includes("victim")), false);
    assert.equal(checklist.state.has("r-host-session/plan-001"), true);
    assert.equal(checklist.state.has("r-second-session/plan-001"), true);
  } finally {
    orchestrator.dispose();
    await new Promise((resolveClose) => server.close(resolveClose));
  }
});

// ---------------------------------------------------------------------------
// 2. Next 真实请求 → 离线网关三协议最终声明与契约/分发一致性
// ---------------------------------------------------------------------------

async function captureNextRequest(options = {}) {
  const requests = [];
  const sessionId = options.sessionId ?? `r-${Math.random().toString(36).slice(2, 10)}`;
  const gatewayClient = new GatewayClient({
    baseUrl: "http://127.0.0.1:1",
    fetch: async (url, init) => {
      if (new URL(url).pathname !== "/v1/chat/completions") return Response.json({});
      const parsed = JSON.parse(init.body);
      requests.push({
        headers: Object.fromEntries(
          Object.entries(init.headers ?? {}).map(([key, value]) => [key.toLowerCase(), String(value)]),
        ),
        body: parsed,
      });
      const stop = { choices: [{ index: 0, delta: { content: "fixture" }, finish_reason: "stop" }] };
      return new Response(`data: ${JSON.stringify(stop)}\n\ndata: [DONE]\n\n`, {
        headers: { "content-type": "text/event-stream" },
      });
    },
  });
  const orchestrator = new ChatOrchestrator({
    sessionId,
    initialStore: createSyncStore(sessionId),
    gatewayClient,
    model: "fixture",
    workspaceRoot: options.workspaceRoot ?? "/ws/fixture",
    offlineDemoOnGatewayUnavailable: false,
    toolDispatch: async () => ({ ok: true, content: "fixture" }),
    interactiveQuestionHost: options.interactiveQuestionHost === true,
    mcpToolsProvider: () => options.dynamic ?? [],
    toolSettingsProvider: () => options.settings ?? {},
    wave3Deps: {
      storage: new MemoryStorage(),
      invoke: async () => ({ enabled: false }),
      notify: () => {},
    },
  });
  try {
    orchestrator.setExecutionMode(options.mode ?? "agent");
    await orchestrator.sendMessage("review fixture");
    assert.equal(requests.length, 1, "一次文本轮只发一笔模型请求");
    return requests[0];
  } finally {
    orchestrator.dispose();
  }
}

const CHINESE_ROOT = "/tmp/openlumind-r-fixture/泵 项目";
const CAPTURED = {
  agentDefault: await captureNextRequest({ mode: "agent" }),
  agentOff: await captureNextRequest({ mode: "agent", settings: { advisor: false } }),
  agentWallOff: await captureNextRequest({ mode: "agent", settings: { wallAutoAdvisor: false } }),
  agentDynamic: await captureNextRequest({
    mode: "agent",
    settings: { advisor: false },
    dynamic: DYNAMIC_TOOLS,
  }),
  agentOnDynamic: await captureNextRequest({
    mode: "agent",
    settings: { advisor: true, wallAutoAdvisor: true },
    dynamic: DYNAMIC_TOOLS,
  }),
  plan: await captureNextRequest({ mode: "plan", settings: {}, dynamic: DYNAMIC_TOOLS }),
  // Plan 之后再发 Agent 请求：无宿主请求和有真实交互宿主时的请求都不得受 Plan 缓存污染。
  agentHost: await captureNextRequest({
    mode: "agent",
    settings: { advisor: false },
    interactiveQuestionHost: true,
  }),
  ask: await captureNextRequest({ mode: "ask", settings: {}, dynamic: DYNAMIC_TOOLS }),
  chineseRoot: await captureNextRequest({ mode: "agent", workspaceRoot: CHINESE_ROOT }),
};

const CUSTOM_GIT_TOOL = {
  type: "function",
  function: {
    name: "git",
    description: "Inspect status",
    parameters: {
      type: "object",
      properties: { action: { type: "string", enum: ["status"] } },
      required: ["action"],
    },
  },
};

function gatewayHeaders(headers) {
  const out = {};
  for (const key of ["x-ide-mode", "x-ide-tools", "x-ide-project-root"]) {
    if (key in headers) out[key] = headers[key];
  }
  return out;
}

const PY_CASES = Object.fromEntries(
  Object.entries(CAPTURED).map(([key, request]) => [
    key,
    {
      headers: gatewayHeaders(request.headers),
      wallAutoAdvisor: request.body.wallAutoAdvisor,
      tools: request.body.tools ?? [],
    },
  ]),
);
PY_CASES.custom = {
  headers: { "x-ide-mode": "agent", "x-ide-tools": "git" },
  tools: [CUSTOM_GIT_TOOL],
};
PY_CASES.other = {
  headers: { "x-ide-mode": "agent", "x-ide-tools": "git,fs" },
  tools: [],
};
PY_CASES.legacy = { headers: {}, tools: [] };

const GATEWAY_PY = String.raw`
import json, os, sys, tempfile
with tempfile.TemporaryDirectory() as tmp:
    os.environ.update(
        HOME=tmp,
        OPENLUMIND_DATA_DIR=tmp,
        OPENLUMIND_APPDATA=tmp,
        OPENLUMIND_SKILLS_DIR=tmp + "/skills",
        OPENLUMIND_BUNDLED_SKILLS_DIR=tmp + "/bundled",
        OPENLUMIND_MODELS_JSON=tmp + "/models.json",
        AUTO_KNOWLEDGE="0",
    )
    import brain
    history = []
    for i in range(2):
        history.extend([
            {"role": "assistant", "tool_calls": [{"id": str(i), "function": {"name": "read_file"}}]},
            {"role": "tool", "tool_call_id": str(i), "content": "Error: fixture"},
        ])
    cases = json.load(sys.stdin)
    out = {}
    for key, req in cases.items():
        out[key] = {}
        headers = req.get("headers") or {}
        for wire, prepare in [
            ("chat", brain.prepare),
            ("responses", brain.prepare_responses),
            ("anthropic", brain.prepare_anthropic),
        ]:
            body = {"model": "fixture", "messages": [{"role": "user", "content": "review fixture"}]}
            if "wallAutoAdvisor" in req and req["wallAutoAdvisor"] is not None:
                body["wallAutoAdvisor"] = req["wallAutoAdvisor"]
            if wire == "responses":
                body["input"] = body.pop("messages")
            tools = []
            for tool in req.get("tools", []):
                fn = tool["function"]
                if wire == "chat":
                    tools.append(tool)
                elif wire == "responses":
                    tools.append({"type": "function", **fn})
                else:
                    tools.append({
                        "name": fn["name"],
                        "description": fn["description"],
                        "input_schema": fn["parameters"],
                    })
            if tools:
                body["tools"] = tools
            prepared = prepare(body, headers)
            normalized = []
            for tool in prepared.get("tools", []) or []:
                fn = tool.get("function", tool)
                normalized.append({
                    "name": fn.get("name"),
                    "description": fn.get("description") or "",
                    "parameters": fn.get("input_schema") if wire == "anthropic" else fn.get("parameters"),
                })
            decision = {"messages": history, "wallAutoAdvisor": prepared.get("wallAutoAdvisor")}
            out[key][wire] = {
                "tools": normalized,
                "wallAutoAdvisor": prepared.get("wallAutoAdvisor"),
                "auto": bool(brain.advisor_needed(decision, headers)),
            }
    print(json.dumps(out))
`;

const GATEWAY_RESULT = JSON.parse(
  execFileSync(resolvePython(), ["-B", "-c", GATEWAY_PY], {
    cwd: resolve(PRODUCT_DIR, "local_brain_gateway"),
    input: JSON.stringify(PY_CASES),
    env: { PATH: process.env.PATH, TMPDIR: process.env.TMPDIR },
    encoding: "utf8",
    maxBuffer: 16 * 1024 * 1024,
    timeout: 60000,
  }),
);
const WIRES = ["chat", "responses", "anthropic"];

function toolMap(caseKey, wire) {
  const tools = GATEWAY_RESULT[caseKey][wire].tools;
  const map = Object.fromEntries(tools.map((tool) => [tool.name, tool]));
  assert.equal(Object.keys(map).length, tools.length, `${caseKey}/${wire} 工具名不得重复`);
  return map;
}

function sorted(values) {
  return [...values].sort();
}

const EXPECTED_AGENT = advertisedStaticToolNames({ gatewayMode: "agent" });
const EXPECTED_AGENT_NO_ADVISOR = advertisedStaticToolNames({
  gatewayMode: "agent",
  advisorEnabled: false,
});
const EXPECTED_AGENT_NO_ADVISOR_HOST = advertisedStaticToolNames({
  gatewayMode: "agent",
  advisorEnabled: false,
  interactiveQuestionHost: true,
});
const EXPECTED_PLAN = advertisedStaticToolNames({ gatewayMode: "plan" });

function nominalCall(name, action) {
  const call = { type: name, ...(action !== undefined ? { action } : {}) };
  if (name === "fs") Object.assign(call, { path: "fixture.ts", from: "a.ts", to: "b.ts" });
  if (name === "git") {
    Object.assign(call, {
      ...(action === "worktree" ? {} : { path: "a.ts" }),
      rev: "HEAD", message: "fixture", source: "src", target: "dst",
    });
  }
  if (name === "worktree") {
    if (action === "add") Object.assign(call, { name: "cand-a" });
    if (action === "remove") Object.assign(call, { path: "wt-a" });
  }
  if (name === "lsp") Object.assign(call, { path: "a.ts", line: 1 });
  if (name === "mcp_server") {
    Object.assign(call, { name: "fixture", why: "fixture", ...(action === "add" ? { command: "echo" } : {}) });
  }
  if (name === "terminal") Object.assign(call, { id: 7, text: "echo fixture", path: "logs/a.log" });
  if (name === "browser" && action === "upload") Object.assign(call, { selector: "input[type=file]", paths: ["a.ts"] });
  if (name === "browser" && (action === "hover" || action === "focus" || action === "clear" || action === "dblclick" || action === "rightclick" || action === "toggle" || action === "uncheck")) Object.assign(call, { selector: "#target" });
  if (name === "browser" && (action === "select" || action === "append")) Object.assign(call, { selector: "#sel", text: "opt1" });
  if (name === "browser" && action === "wheel") Object.assign(call, { amount: 120 });
  if (name === "browser" && (action === "find" || action === "assert")) Object.assign(call, { text: "ok" });
  if (name === "read_file" || name === "write_file") {
    Object.assign(call, { path: "a.ts", content: "fixture" });
  }
  if (name === "list_dir") call.path = "a.ts";
  if (name === "edit_file") Object.assign(call, { path: "a.ts", old_string: "a", new_string: "b" });
  if (name === "multi_edit") Object.assign(call, { path: "a.ts", edits: [{ old_string: "a", new_string: "b" }] });
  if (name === "find_files") call.pattern = "*.ts";
  if (name === "search" || name === "web_search" || name === "knowledge_search") call.query = "fixture";
  if (name === "web_fetch") call.url = "https://example.invalid/fixture";
  if (name === "download_file") Object.assign(call, { url: "https://example.invalid/a.bin", dest: "downloads/a.bin" });
  if (name === "package_search" || name === "developer_community_search") call.query = "fixture";
  if (name === "repo") Object.assign(call, action === "search" ? { query: "fixture" } : { owner: "org", repo: "app" });
  if (name === "lookup") Object.assign(call, { source: "cve", query: "CVE-2025-0001" });
  if (name === "create_project") call.name = "demo-app";
  if (name === "notebook_edit") Object.assign(call, { notebook_path: "a.ipynb", cell_index: 0, new_source: "print(1)", edit_mode: "replace" });
  if (name === "http_request") Object.assign(call, { method: "GET", url: "https://example.invalid/api" });
  if (name === "db_query") Object.assign(call, { driver: "sqlite", url: "sqlite://fixture.db", query: "SELECT 1" });
  if (name === "live") Object.assign(call, action === "environment" ? { kind: "earthquakes" } : { latitude: 39.9, longitude: 116.4 });
  if (name === "scaffold") Object.assign(call, { name: "demo-app", ...(action === "game" ? { engine: "godot" } : {}) });
  if (name === "openapi_parser") call.url = "./openapi.json";
  if (name === "push_notification") Object.assign(call, { title: "fixture", message: "done" });
  if (name === "run_subagent") call.prompt = "fixture";
  if (name === "read_skill") call.name = "fixture";
  if (name === "load_guide") call.id = "reasoning";
  if (name === "save_skill") {
    Object.assign(call, { name: "fixture", description: "fixture", body: "fixture", why: "fixture" });
  }
  if (name === "bash" || name === "pwsh") call.command = "echo fixture";
  if (name === "task_create") Object.assign(call, { subject: "fixture", description: "fixture" });
  if (name === "task_get") call.taskId = "fixture-task";
  if (name === "task_update") Object.assign(call, { taskId: "fixture-task", status: "completed" });
  if (name === "workflow") {
    call.script = JSON.stringify({ name: "fixture", steps: [{ id: "report", kind: "report" }] });
  }
  if (name === "test_flow") call.action = "list";
  return call;
}

test("R gateway declarations: Next real requests yield the same wired tool contracts on all three protocols", () => {
  // 真实请求的头部/body 本身必须与契约计划一致（Ask 显式空头、Plan 只读、advisor 开关、动态 MCP）。
  assert.equal(CAPTURED.agentDefault.headers["x-ide-mode"], "agent");
  assert.equal(CAPTURED.agentDefault.headers["x-ide-tools"], EXPECTED_AGENT.join(","));
  assert.deepEqual(CAPTURED.agentDefault.body.tools, buildToolRequestPlan({ gatewayMode: "agent" }).bodyTools);
  assert.equal(CAPTURED.agentOff.headers["x-ide-tools"], EXPECTED_AGENT_NO_ADVISOR.join(","));
  assert.equal(CAPTURED.agentOff.body.wallAutoAdvisor, false, "advisor 关闭必须同时关闭网关自动咨询");
  assert.equal(CAPTURED.agentWallOff.body.wallAutoAdvisor, false);
  assert.equal(CAPTURED.agentWallOff.headers["x-ide-tools"], EXPECTED_AGENT_NO_ADVISOR.join(","));
  assert.equal(CAPTURED.agentDynamic.headers["x-ide-tools"], EXPECTED_AGENT_NO_ADVISOR.join(","));
  // body.tools 只带受限静态 schema 与动态 MCP；完整接线且无模式差异的工具由网关按名补齐。
  assert.deepEqual(
    CAPTURED.agentDynamic.body.tools,
    buildToolRequestPlan({
      gatewayMode: "agent",
      advisorEnabled: false,
      dynamicMcpTools: DYNAMIC_TOOLS,
    }).bodyTools,
  );
  assert.equal(CAPTURED.plan.headers["x-ide-mode"], "plan");
  assert.equal(CAPTURED.plan.headers["x-ide-tools"], EXPECTED_PLAN.join(","));
  assert.deepEqual(
    CAPTURED.plan.body.tools.map((tool) => tool.function.name),
    buildToolRequestPlan({ gatewayMode: "plan" }).bodyTools.map((tool) => tool.function.name),
  );
  assert.equal(CAPTURED.ask.headers["x-ide-mode"], "chat");
  assert.equal(CAPTURED.ask.headers["x-ide-tools"], "", "Ask 必须显式发空工具头");
  assert.equal(CAPTURED.agentHost.headers["x-ide-mode"], "agent");
  assert.equal(CAPTURED.agentHost.headers["x-ide-tools"], EXPECTED_AGENT_NO_ADVISOR_HOST.join(","));
  assert.deepEqual(
    CAPTURED.agentHost.body.tools,
    buildToolRequestPlan({
      gatewayMode: "agent",
      advisorEnabled: false,
      interactiveQuestionHost: true,
    }).bodyTools,
  );
  assert.equal(CAPTURED.ask.body.tools, undefined, "Ask body 不得携带工具 schema");
  assert.equal(CAPTURED.chineseRoot.headers["x-ide-tools"], EXPECTED_AGENT.join(","));
  const encodedRoot = CAPTURED.chineseRoot.headers["x-ide-project-root"];
  assert.notEqual(encodedRoot, CHINESE_ROOT, "中文带空格项目根必须 URL 编码进头");
  assert.equal(decodeURIComponent(encodedRoot), CHINESE_ROOT);
  assert.match(encodedRoot, /%E6%B3%B5%20%E9%A1%B9%E7%9B%AE/);

  for (const wire of WIRES) {
    const agent = toolMap("agentDefault", wire);
    assert.deepEqual(sorted(Object.keys(agent)), sorted(EXPECTED_AGENT));
    assert.equal(Object.keys(agent).length, 47, "46 个静态工具 + 默认开启的 advisor");
    assert.ok(agent.advisor, "默认设置下发 advisor");
    assert.equal(GATEWAY_RESULT.agentDefault[wire].auto, true);

    for (const key of ["agentOff", "agentWallOff"]) {
      const tools = toolMap(key, wire);
      assert.deepEqual(sorted(Object.keys(tools)), sorted(EXPECTED_AGENT_NO_ADVISOR), key);
      assert.equal("advisor" in tools, false, key);
      assert.equal(GATEWAY_RESULT[key][wire].auto, false, `${key} 网关自动咨询必须关闭`);
      assert.equal(GATEWAY_RESULT[key][wire].wallAutoAdvisor, false, key);
    }

    const dynamic = toolMap("agentDynamic", wire);
    assert.deepEqual(sorted(Object.keys(dynamic)), sorted([...EXPECTED_AGENT_NO_ADVISOR, DYNAMIC_NAME]));
    assert.deepEqual(dynamic[DYNAMIC_NAME].parameters, DYNAMIC_TOOLS[0].parameters);
    assert.equal(GATEWAY_RESULT.agentDynamic[wire].auto, false);
    assert.equal("mcp__fixture__frozen-tool" in dynamic, false);
    assert.equal("mcp__fixture__pinned-tool" in dynamic, false);
    assert.equal("mcp__disabled-svc__hidden" in dynamic, false);

    const onDynamic = toolMap("agentOnDynamic", wire);
    assert.deepEqual(sorted(Object.keys(onDynamic)), sorted([...EXPECTED_AGENT, DYNAMIC_NAME]));
    assert.ok(onDynamic.advisor);
    assert.equal(GATEWAY_RESULT.agentOnDynamic[wire].auto, true);

    const plan = toolMap("plan", wire);
    assert.deepEqual(sorted(Object.keys(plan)), sorted(EXPECTED_PLAN));
    assert.equal(Object.keys(plan).length, 25);
    assert.equal("advisor" in plan, false);
    assert.equal(DYNAMIC_NAME in plan, false, "Plan 不下发动态 MCP");
    assert.equal(GATEWAY_RESULT.plan[wire].auto, false);

    const ask = toolMap("ask", wire);
    assert.equal(Object.keys(ask).length, 0, `${wire} Ask 最终工具声明必须为空`);

    const host = toolMap("agentHost", wire);
    assert.deepEqual(sorted(Object.keys(host)), sorted(EXPECTED_AGENT_NO_ADVISOR_HOST));
    assert.equal("advisor" in host, false);
    assert.equal("ask_user" in host, true, wire + " 有真实交互宿主时 Agent 下发 ask_user");
    assert.equal("ask_user" in agent, false, wire + " 无宿主 Agent 不下发 ask_user");
    assert.equal(GATEWAY_RESULT.agentHost[wire].auto, false);
    assert.deepEqual(host.read_skill.parameters, AGENT_READ_SKILL_SCHEMA,
      wire + " 有宿主 Agent read_skill 仍声明 name 与可选 args");

    const chinese = toolMap("chineseRoot", wire);
    assert.deepEqual(sorted(Object.keys(chinese)), sorted(EXPECTED_AGENT));
    assert.deepEqual(chinese.read_skill.parameters, AGENT_READ_SKILL_SCHEMA,
      wire + " Plan 之后的 Agent read_skill 仍含 args（无跨模式缓存污染）");

    // 三协议最终声明中，动作工具的动作枚举必须等于已接通动作；未接通动作与参数不得被目录补回。
    assert.deepEqual(sorted(agent.git.parameters.properties.action.enum),
      sorted(["status", "diff", "show", "log", "commit", "branch", "push", "pull", "blame", "stash", "stash_pop", "stash_list", "conflicts", "clone", "worktree"]));
    assert.deepEqual(sorted(agent.worktree.parameters.properties.action.enum),
      sorted(["add", "list", "remove"]));
    assert.deepEqual(plan.worktree.parameters.properties.action.enum, ["list"]);
    assert.deepEqual(agent.probe_env.parameters.properties, {});
    assert.deepEqual(plan.probe_env.parameters.properties, {});
    assert.deepEqual(sorted(agent.fs.parameters.properties.action.enum), sorted(["delete", "move", "copy", "mkdir"]));
    assert.deepEqual(sorted(agent.lsp.parameters.properties.action.enum),
      sorted(["diagnostics", "definition", "references", "hover", "symbols"]));
    assert.deepEqual(sorted(agent.mcp_server.parameters.properties.action.enum),
      sorted(["list", "add", "remove", "enable", "disable"]));
    assert.deepEqual(sorted(agent.terminal.parameters.properties.action.enum),
      sorted(["list", "running", "read", "send", "cancel", "stop", "logs"]));
    assert.deepEqual(sorted(agent.browser.parameters.properties.action.enum), sorted([
      "navigate", "attach", "observe", "click", "type", "press", "eval", "scroll", "wait",
      "screenshot", "cookies", "storage", "console", "network", "route", "downloads",
      "emulate", "tab", "upload", "back", "forward", "reload",
      "hover", "focus", "blur", "clear", "select",
      "dblclick", "rightclick", "append", "toggle", "uncheck", "wheel",
      "read", "find", "assert",
      "close", "check",
    ]));
    assert.deepEqual(sorted(plan.git.parameters.properties.action.enum),
      sorted(["status", "diff", "show", "log", "branch", "blame", "stash_list", "conflicts", "worktree"]));
    assert.deepEqual(sorted(plan.browser.parameters.properties.action.enum),
      sorted(["observe", "wait", "screenshot", "console", "network", "read", "find", "assert"]));
    assert.deepEqual(sorted(plan.lsp.parameters.properties.action.enum),
      sorted(["diagnostics", "definition", "references", "hover", "symbols"]));
    assert.deepEqual(sorted(plan.machine.parameters.properties.action.enum),
      sorted(["overview", "processes", "ports", "network", "devices", "software", "self_status", "self_capabilities"]));

    const agentProps = (name) => agent[name].parameters.properties;
    assert.equal(agentProps("list_dir").depth.type, "integer", wire);
    assert.equal(agentProps("list_dir").depth.minimum, 0, wire);
    assert.equal(agentProps("list_dir").depth.maximum, 10, wire);
    assert.deepEqual(plan.list_dir.parameters, agent.list_dir.parameters, wire);
    assert.deepEqual(sorted(Object.keys(agentProps("read_file"))), ["about", "limit", "offset", "path"], wire);
    assert.deepEqual(plan.read_file.parameters, agent.read_file.parameters, wire);
    for (const tools of [agent, plan]) {
      const search = tools.search.parameters.properties;
      assert.deepEqual(sorted(Object.keys(search)), ["about", "case_sensitive", "context", "glob", "head_limit", "mode", "offset", "output_mode", "path", "query"], wire);
      assert.deepEqual(search.mode.enum, ["literal", "regex"]);
      assert.deepEqual(search.output_mode.enum, CATALOG_MAP.search.parameters.properties.output_mode.enum);
      assert.equal(search.head_limit.minimum, 1);
      assert.equal(search.offset.minimum, 0);
      assert.equal(search.context.minimum, 0);
      assert.equal(search.context.maximum, 20);
    }
    assert.ok(!("prompt" in agentProps("web_fetch")), wire);
    for (const key of ["scope", "plan_mode"]) assert.ok(!(key in agentProps("update_plan")), wire);
    assert.deepEqual(sorted(Object.keys(agentProps("update_plan").steps.items.properties)), ["content", "status"]);
    assert.deepEqual(agentProps("update_plan").steps.items.required, ["content", "status"]);
    for (const key of ["name", "command", "purpose", "timeout_secs", "kind", "limit", "pattern"]) {
      assert.ok(!(key in agentProps("terminal")), wire + "." + key);
    }
    assert.equal(agentProps("terminal").keys.type, "array", wire + ".terminal.keys");
    assert.equal(agentProps("terminal").id.type, "integer");
    assert.ok(!("query" in agentProps("mcp_server")), wire);
    for (const key of ["wait", "to", "fork", "name"]) assert.ok(!(key in agentProps("run_subagent")), wire);
    assert.equal(agent.run_subagent.parameters.required.includes("description"), false);
    assert.ok(!("scope" in agentProps("task_create")), wire + " scope 无既有语义，不下发");
    assert.equal(agentProps("task_create").activeForm.type, "string", wire);
    assert.equal(agentProps("task_create").metadata.type, "object", wire);
    assert.equal(agentProps("task_update").activeForm.type, "string", wire);
    assert.equal(agentProps("task_update").owner.type, "string", wire);
    assert.equal(agentProps("task_update").metadata.type, "object", wire);
    assert.deepEqual(sorted(Object.keys(agentProps("task_create"))), ["activeForm", "description", "metadata", "subject"], wire);
    assert.deepEqual(sorted(Object.keys(agentProps("task_update"))), ["activeForm", "addBlockedBy", "addBlocks", "description", "metadata", "owner", "status", "subject", "taskId"], wire);
    assert.ok(plan.task_get && plan.task_list, wire + " plan 只读任务查询");
    assert.equal("task_create" in plan, false, wire);
    assert.equal("task_update" in plan, false, wire);
    for (const [label, tools] of [["agent", agent], ["plan", plan]]) {
      assert.deepEqual(tools.load_guide.parameters, CATALOG_MAP.load_guide.parameters,
        `${wire} ${label} load_guide 参数必须来自目录原件（仅 id）`);
      assert.equal(tools.load_guide.description, CATALOG_MAP.load_guide.description,
        `${wire} ${label} load_guide 描述必须来自目录原件（含全部可拉取 id）`);
    }
    for (const key of ["op", "args", "steps", "fields", "rpcArgs", "code"]) {
      assert.ok(!(key in agentProps("browser")), wire + "." + key);
    }
    assert.equal(agentProps("browser").paths.type, "array", wire + ".browser.paths");
    assert.ok(agentProps("browser").url && agentProps("browser").script, wire);
    assert.deepEqual(agentProps("browser").tabOp.enum, ["list", "new", "switch", "close"]);

    const planProps = (name) => plan[name].parameters.properties;
    for (const key of ["script", "url", "requestHeaders", "key", "tabOp", "paths"]) {
      assert.ok(!(key in planProps("browser")), wire + ".plan.browser." + key);
    }
    for (const key of ["paths", "name", "create", "message", "index", "source", "target"]) {
      assert.ok(!(key in planProps("git")), wire + ".plan.git." + key);
    }
    assert.deepEqual(agent.read_skill.parameters, AGENT_READ_SKILL_SCHEMA,
      wire + " agent read_skill 声明必填 name 与可选 args");
    assert.deepEqual(plan.read_skill.parameters, PLAN_READ_SKILL_SCHEMA,
      wire + " plan read_skill 仅声明 name");
    assert.deepEqual(sorted(Object.keys(agentProps("read_skill"))), ["args", "name"], wire);
    assert.deepEqual(sorted(Object.keys(planProps("read_skill"))), ["name"], wire);
    assert.equal("args" in planProps("read_skill"), false, wire);
    assert.ok(planProps("browser").selector && planProps("browser").ms && planProps("browser").pick, wire);
  }
});

test("R dispatch consistency: every gateway-declared action passes capability gate and Plan read-only scope", () => {
  for (const wire of WIRES) {
    const agent = toolMap("agentDefault", wire);
    for (const [name, tool] of Object.entries(agent)) {
      assert.ok(WIRED_TOOL_CONTRACTS[name], `${wire} 声明了契约外工具 ${name}`);
      const actions = tool.parameters.properties?.action?.enum ?? [undefined];
      for (const action of actions) {
        const call = nominalCall(name, action);
        const capability = checkToolCapability(call, { gatewayMode: "agent", dynamicMcpTools: [] });
        assert.equal(capability.allowed, true,
          `${wire} agent 声明 ${name}(${action ?? "-"}) 必须被能力门禁接受：${JSON.stringify(capability)}`);
      }
      if (tool.parameters.properties?.action?.enum) {
        assert.deepEqual(
          sorted(tool.parameters.properties.action.enum),
          sorted(WIRED_TOOL_CONTRACTS[name].actions ?? []),
          `${wire} ${name} 最终动作枚举必须等于已接通动作`,
        );
      }
    }

    const dynamic = toolMap("agentDynamic", wire);
    assert.equal(
      checkToolCapability({ type: DYNAMIC_NAME, msg: "x" }, {
        gatewayMode: "agent",
        dynamicMcpTools: DYNAMIC_TOOLS,
      }).allowed,
      true,
    );
    assert.equal(
      checkToolCapability({ type: DYNAMIC_NAME, msg: "x" }, {
        gatewayMode: "agent",
        dynamicMcpTools: [],
      }).allowed,
      false,
      "动态 MCP 未在宿主清单时必须拒绝",
    );
    assert.ok(dynamic[DYNAMIC_NAME]);

    const plan = toolMap("plan", wire);
    for (const [name, tool] of Object.entries(plan)) {
      assert.equal(WIRED_TOOL_CONTRACTS[name]?.planReadOnly, true, `${wire} Plan 不得声明非只读工具 ${name}`);
      const actions = tool.parameters.properties?.action?.enum ?? [undefined];
      for (const action of actions) {
        const call = nominalCall(name, action);
        const capability = checkToolCapability(call, { gatewayMode: "plan", dynamicMcpTools: DYNAMIC_TOOLS });
        assert.equal(capability.allowed, true,
          `${wire} Plan 声明 ${name}(${action ?? "-"}) 必须被能力门禁接受：${JSON.stringify(capability)}`);
        assert.equal(isPlanReadOnlyToolCall(call), true, `${wire} Plan 声明动作必须属于只读规划范围 ${name}(${action ?? "-"})`);
        assert.equal(authorizePlanToolCall(call), null);
      }
    }

    const deniedMutations = [
      { type: "write_file", path: "a.ts", content: "x" },
      { type: "edit_file", path: "a.ts", old_string: "a", new_string: "b" },
      { type: "fs", action: "delete", path: "a.ts" },
      { type: "terminal", action: "send", id: 7, text: "echo x" },
      { type: "git", action: "commit", message: "x" },
      { type: "git", action: "worktree", name: "wt" },
      { type: "git", action: "worktree", path: "wt" },
      { type: "browser", action: "click", selector: "body" },
      { type: "lsp", action: "rename", path: "a.ts", line: 1 },
      { type: "bash", command: "ls" },
      { type: "mcp_server", action: "add", name: "x", command: "echo", why: "w" },
      { type: "task_create", subject: "x", description: "y" },
      { type: "task_update", taskId: "t1", status: "completed" },
      { type: DYNAMIC_NAME, msg: "x" },
    ];
    for (const call of deniedMutations) {
      assert.equal(isPlanReadOnlyToolCall(call), false, `${wire} Plan 必须拒绝 ${call.type}`);
      assert.equal(authorizePlanToolCall(call)?.code, "PLAN_MODE_READ_ONLY");
    }
  }
});

test("R old clients and existing tool sets remain intact across three protocols", () => {
  for (const wire of WIRES) {
    // 旧客户端带窄 schema + 短描述：不得被网关目录回填成完整 git（含 push/worktree）。
    const custom = toolMap("custom", wire);
    assert.deepEqual(Object.keys(custom), ["git"]);
    assert.equal(custom.git.description, "Inspect status");
    assert.deepEqual(custom.git.parameters, CUSTOM_GIT_TOOL.function.parameters);

    // 只声明名字的旧请求按目录补齐完整 git/fs（这是旧客户端兼容路径）。
    const other = toolMap("other", wire);
    assert.deepEqual(sorted(Object.keys(other)), ["fs", "git"]);
    assert.deepEqual(other.git.parameters, CATALOG_MAP.git.parameters);
    assert.deepEqual(other.fs.parameters, CATALOG_MAP.fs.parameters);
    assert.ok(other.git.parameters.properties.action.enum.includes("push"));
    assert.ok(other.git.parameters.properties.action.enum.includes("worktree"));

    // 完全旧客户端不带 x-ide-*：仍按 92 目录缺省，不受 Next 显式清单影响。
    const legacy = GATEWAY_RESULT.legacy[wire].tools;
    assert.equal(legacy.length, 92);
    const legacyNames = new Set(legacy.map((tool) => tool.name));
    assert.ok(legacyNames.has("task_create"));
    assert.ok(legacyNames.has("advisor"));
    assert.ok(legacyNames.has("load_guide"));
    assert.equal(legacyNames.has(DYNAMIC_NAME), false);
    const legacyReadSkill = legacy.find((tool) => tool.name === "read_skill");
    assert.ok(legacyReadSkill, wire + " 旧客户端 read_skill 仍在目录");
    assert.deepEqual(legacyReadSkill.parameters, CATALOG_MAP.read_skill.parameters,
      wire + " 旧客户端 read_skill 参数保持目录原样（含 args）");
  }
});

// ---------------------------------------------------------------------------
// 3. 中文项目根：正常工具轮恰一次；异常工具轮零派发
// ---------------------------------------------------------------------------

function createNonAsciiProject(t) {
  const base = fs.mkdtempSync(path.join(os.tmpdir(), "openlumind-r-unicode-"));
  const dir = path.join(base, "泵 项目");
  fs.mkdirSync(dir);
  fs.writeFileSync(path.join(dir, "pump.js"), "export const ratedFlow = 42;\n");
  t.after(() => fs.rmSync(base, { recursive: true, force: true }));
  return dir;
}

function sendSse(res, payload) {
  res.write(`data: ${JSON.stringify(payload)}\n\n`);
}

async function startContextGateway(t, modelTurn) {
  const state = { modelRequests: [], contextEvents: [], violations: [] };
  const server = http.createServer(async (req, res) => {
    const chunks = [];
    for await (const chunk of req) chunks.push(chunk);
    const rawBody = Buffer.concat(chunks).toString("utf8");
    const body = rawBody ? JSON.parse(rawBody) : {};
    if (req.url === "/v1/chat/completions") {
      state.modelRequests.push({ headers: req.headers, body });
      const turn = modelTurn({ body, index: state.modelRequests.length - 1 });
      res.writeHead(200, { "content-type": "text/event-stream" });
      if (turn.calls?.length && !turn.missingFinishReason) {
        sendSse(res, {
          choices: [{
            index: 0,
            delta: {
              tool_calls: turn.calls.map((call, index) => ({
                index,
                id: call.id,
                type: "function",
                function: { name: call.name, arguments: JSON.stringify(call.args ?? {}) },
              })),
            },
          }],
        });
        sendSse(res, { choices: [{ index: 0, delta: {}, finish_reason: "tool_calls" }] });
      } else if (turn.calls?.length) {
        // 异常形状：完整 JSON 参数但缺 finish_reason=tool_calls，[DONE] 不能当执行许可。
        sendSse(res, {
          choices: [{
            index: 0,
            delta: {
              tool_calls: turn.calls.map((call, index) => ({
                index,
                id: call.id,
                type: "function",
                function: { name: call.name, arguments: JSON.stringify(call.args ?? {}) },
              })),
            },
            finish_reason: null,
          }],
        });
      } else {
        sendSse(res, { choices: [{ index: 0, delta: { content: turn.text ?? "完成" }, finish_reason: null }] });
        sendSse(res, { choices: [{ index: 0, delta: {}, finish_reason: "stop" }] });
      }
      res.end("data: [DONE]\n\n");
      return;
    }
    if (req.url === "/api/ide/context-event") {
      const decodedRoot = decodeURIComponent(String(req.headers["x-ide-project-root"] ?? ""));
      const violation =
        !fs.existsSync(body.root) ||
        !path.isAbsolute(body.root) ||
        decodedRoot !== body.root ||
        req.headers["x-ide-context-events"] !== "host-v1" ||
        req.headers["x-ide-session-id"] !== body.sessionId ||
        !["SessionStart", "UserPromptSubmit", "PreToolUse", "PostToolUse", "Stop"].includes(body.event);
      if (violation) {
        state.violations.push({ body, headers: req.headers });
        res.writeHead(403, { "content-type": "application/json" });
        res.end(JSON.stringify({ ok: false, status: "host-event-mismatch" }));
        return;
      }
      state.contextEvents.push(body);
      res.writeHead(200, { "content-type": "application/json" });
      res.end(JSON.stringify({ ok: true, context: "", root: fs.realpathSync(body.root) }));
      return;
    }
    res.writeHead(404, { "content-type": "application/json" });
    res.end(JSON.stringify({ detail: "not found" }));
  });
  await new Promise((resolveListen) => server.listen(0, "127.0.0.1", resolveListen));
  t.after(() => new Promise((resolveClose) => server.close(resolveClose)));
  return { baseUrl: `http://127.0.0.1:${server.address().port}`, state };
}

test("R Chinese project root: normal tool round dispatches once; malformed tool round dispatches zero", async (t) => {
  const project = createNonAsciiProject(t);
  assert.equal(path.basename(project), "泵 项目");

  // 正常轮：一次 read_file 工具调用 + 最终文本。
  const normalGateway = await startContextGateway(t, ({ body }) =>
    body.messages.at(-1)?.role === "tool"
      ? { text: "完成" }
      : { calls: [{ id: "call_read", name: "read_file", args: { path: "pump.js" } }] });
  const normalDispatched = [];
  const normalOrchestrator = new ChatOrchestrator({
    sessionId: "r-unicode-normal",
    initialStore: createSyncStore("r-unicode-normal"),
    gatewayClient: new GatewayClient({
      baseUrl: normalGateway.baseUrl,
      tokenProvider: () => "runtime-fixture-token",
    }),
    offlineDemoOnGatewayUnavailable: false,
    workspaceRoot: project,
    model: "fixture",
    readSecuritySettings: () => readSecuritySettings(createSecurityStorage("auto")),
    toolDispatch: async (call) => {
      normalDispatched.push(call);
      return { ok: true, content: "read pump.js", exitCode: 0 };
    },
    wave3Deps: { storage: new MemoryStorage(), invoke: async () => ({ enabled: false }), notify: () => {} },
  });
  try {
    const result = await normalOrchestrator.sendMessage("读取中文路径下的 pump.js");
    assert.equal(result.outcome, "success");
    assert.equal(normalDispatched.length, 1, "正常工具轮必须恰好派发一次");
    assert.equal(normalDispatched[0].type, "read_file");
    assert.equal(result.receipts.length, 1);
    assert.equal(result.receipts[0].status, "executed");
    assert.equal(normalGateway.state.modelRequests.length, 2);
    assert.deepEqual(normalGateway.state.violations, []);
    assert.deepEqual(
      normalGateway.state.contextEvents.map((event) => event.event),
      ["SessionStart", "UserPromptSubmit", "PreToolUse", "PostToolUse", "Stop"],
    );
    for (const event of normalGateway.state.contextEvents) {
      assert.equal(event.sessionId, "r-unicode-normal");
      assert.equal(fs.realpathSync(event.root), fs.realpathSync(project));
    }
    const header = normalGateway.state.modelRequests[0].headers["x-ide-project-root"];
    assert.equal(decodeURIComponent(header), project);
    assert.match(header, /%E6%B3%B5%20%E9%A1%B9%E7%9B%AE/);
  } finally {
    normalOrchestrator.dispose();
  }

  // 异常轮：缺 finish_reason=tool_calls 的工具调用必须整轮失败关闭，零派发零副作用。
  const abnormalGateway = await startContextGateway(t, () => ({
    missingFinishReason: true,
    calls: [{ id: "call_bad", name: "write_file", args: { path: "must-not-exist.txt", content: "bad" } }],
  }));
  const abnormalDispatched = [];
  const abnormalOrchestrator = new ChatOrchestrator({
    sessionId: "r-unicode-abnormal",
    initialStore: createSyncStore("r-unicode-abnormal"),
    gatewayClient: new GatewayClient({
      baseUrl: abnormalGateway.baseUrl,
      tokenProvider: () => "runtime-fixture-token",
    }),
    offlineDemoOnGatewayUnavailable: false,
    workspaceRoot: project,
    model: "fixture",
    readSecuritySettings: () => readSecuritySettings(createSecurityStorage("ask")),
    toolDispatch: async (call) => {
      abnormalDispatched.push(call);
      return { ok: true, mutated: true, content: "must not run" };
    },
    wave3Deps: { storage: new MemoryStorage(), invoke: async () => ({ enabled: false }), notify: () => {} },
  });
  try {
    const result = await abnormalOrchestrator.sendMessage("写入未完成工具轮");
    assert.equal(result.outcome, "error");
    assert.deepEqual(result.receipts, []);
    assert.equal(abnormalDispatched.length, 0, "异常工具轮必须零派发");
    assert.equal(abnormalGateway.state.modelRequests.length, 1, "不得自动重试或进入下一轮");
    assert.deepEqual(
      abnormalGateway.state.contextEvents.map(event => event.event),
      ["SessionStart", "UserPromptSubmit", "Stop"],
    );
    assert.equal(fs.existsSync(path.join(project, "must-not-exist.txt")), false);
  } finally {
    abnormalOrchestrator.dispose();
  }
});
