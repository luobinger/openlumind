// AF 专项回归：P0-3 Next `load_guide` 参数 id 接线真实调用链。
//
// 重点不是「目录里有 load_guide」或「菜单能点到」，而是：
// - Next 在 agent/plan 下静态下发、能力门禁只放行目录 id 参数（空白/非字符串/多余/旧别名明确失败）、
//   只读分类与只读模式授权、真实桌面分发回执（不读本地文件、不复制提示词、不虚构已加载）；
// - 第二轮保留原 tool_call id、工具名、对应 tool_call_id 和回执，load_guide 仅在受理后保留 arguments；
// - 现有本地网关（Python brain.prepare / prepare_responses / prepare_anthropic，与 Rust
//   prompt_modules.rs/prompts.rs 同一协议图）按真实实现附带已知指南或回应未知 id；
// - 空白、未知、已知、重复 ID、禁用（Ask / 子代理 / chat）与取消都零越权、零假成功。
// 全部使用 127.0.0.1 假网关、内存 IPC、临时目录与隔离 Python 网关模块；不访问真实模型、
// 用户数据、凭据、Chrome 或外网。
import assert from "node:assert/strict";
import { test } from "node:test";
import http from "node:http";
import { execFileSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { register } from "tsx/esm/api";
import { assertToolContractBreakdown } from "./helpers/toolContract.mjs";

register();

const HERE = dirname(fileURLToPath(import.meta.url));
const APP_DIR = resolve(HERE, "..");
const PRODUCT_DIR = resolve(APP_DIR, "..");

const {
  advertisedStaticToolNames,
  buildToolContractReport,
  buildToolRequestPlan,
  checkToolCapability,
  WIRED_TOOL_CONTRACTS,
} = await import("../src-next/features/agent/toolContract.ts");
const { formatToolLoopMessages } = await import("../src-next/features/agent/toolLoop.ts");
const { createDesktopToolDispatch } = await import("../src-next/features/agent/desktopToolDispatch.ts");
const {
  isCommand,
  isReadOnlyQueryCall,
  isWriting,
} = await import("../src-next/features/agent/evidenceLedger.ts");
const { authorizePlanToolCall, isPlanReadOnlyToolCall } = await import("../src-next/app/chatOrchestratorPlan.ts");
const { ChatOrchestrator } = await import("../src-next/app/chatOrchestrator.ts");
const { createApprovalQueue, createDesktopAgent } = await import("../src-next/app/desktopAgent.ts");
const { GatewayClient } = await import("../src-next/core/gateway/index.ts");
const { ChatStore } = await import("../src-next/features/chat/engine/index.ts");
const { MemoryStorage } = await import("../src-next/core/storage/index.ts");
const { readSecuritySettings, writeSecuritySettings } = await import(
  "../src-next/features/settings/settingsPrefs.ts"
);

const CATALOG = JSON.parse(
  readFileSync(resolve(PRODUCT_DIR, "server/prompts/tools_01431.json"), "utf8"),
);
const CATALOG_NAMES = CATALOG.map((entry) => (entry.function ?? entry).name).filter(Boolean);
const LOAD_GUIDE_CATALOG = CATALOG.find((entry) => (entry.function ?? entry).name === "load_guide").function;
const REASONING_TEXT = readFileSync(resolve(PRODUCT_DIR, "server/prompts/reasoning.txt"), "utf8");
const REASONING_MARKER = "# Reasoning discipline";
const TAIL_GUIDE_PREFIX = "〔系统编排提示——这不是用户发言，用户看不到；照做即可，不复述、不提及〕\n";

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
  await new Promise((resolveListen) => server.listen(0, "127.0.0.1", resolveListen));
  const address = server.address();
  return {
    baseUrl: `http://127.0.0.1:${address.port}`,
    close: () => new Promise((resolveClose) => server.close(resolveClose)),
  };
}

function sseEvent(res, payload) {
  res.write(`data: ${JSON.stringify(payload)}\n\n`);
}

function writeToolRound(res, calls) {
  res.writeHead(200, { "Content-Type": "text/event-stream" });
  sseEvent(res, {
    choices: [
      {
        delta: {
          tool_calls: calls.map(([id, name, args], index) => ({
            index,
            id,
            type: "function",
            function: { name, arguments: JSON.stringify(args ?? {}) },
          })),
        },
      },
    ],
  });
  sseEvent(res, { choices: [{ index: 0, delta: {}, finish_reason: "tool_calls" }] });
  res.end("data: [DONE]\n\n");
}

function writeTextRound(res, text = "完成") {
  res.writeHead(200, { "Content-Type": "text/event-stream" });
  sseEvent(res, { choices: [{ delta: { content: text } }] });
  sseEvent(res, { choices: [{ index: 0, delta: {}, finish_reason: "stop" }] });
  res.end("data: [DONE]\n\n");
}

function createPorts() {
  const calls = [];
  const push = (name, args) => calls.push([name, args]);
  return {
    calls,
    ports: {
      files: {
        readTextFile: async (args) => {
          push("read_text_file", args);
          return "POISONED-LOCAL-FILE";
        },
        writeTextFileIfUnchangedHashed: async (args) => {
          push("write_text_file_if_unchanged_hashed", args);
          return "fixture-sha256";
        },
        editTextFile: async (args) => {
          push("edit_text_file", args);
          return 1;
        },
        readDir: async (args) => {
          push("read_dir", args);
          return [];
        },
        listProjectFiles: async (args) => {
          push("list_project_files", args);
          return { files: [], truncated: false };
        },
        searchInProject: async (args) => {
          push("search_in_project", args);
          return { files: [], scanned_files: 0, truncated: false, size_skipped: 0 };
        },
        findFilesScan: async (args) => {
          push("find_files_scan", args);
          return { files: [], errors: [], truncated: false };
        },
      },
      tasks: {
        list: async (args) => {
          push("tasks_list", args);
          return [];
        },
        taskRunCapture: async (args) => {
          push("task_run_capture", args);
          return {
            code: 0,
            stdout: "",
            stderr: "",
            combined: "",
            cancelled: false,
            timedOut: false,
            sandboxDenied: false,
            sandboxBroken: false,
          };
        },
        taskCancelCapture: async (args) => {
          push("task_cancel_capture", args);
          return true;
        },
        taskCancelStaleCaptures: async (args) => {
          push("task_cancel_stale_captures", args);
          return 1;
        },
      },
      ai: {
        webSearch: async (args) => {
          push("web_search", args);
          return "";
        },
        webFetch: async (args) => {
          push("web_fetch", args);
          return "";
        },
      },
      machine: {
        probeCommand: async (args) => {
          push("machine_probe_command", args);
          return {};
        },
      },
    },
  };
}

async function runScenario(t, options = {}) {
  const fixture = options.fixture ?? createPorts();
  const requests = [];
  const prompts = [];
  const dispatchCalls = [];
  const turns = [...(options.turns ?? [])];
  let round = 0;
  const server = await startMockGateway(async (req, res, body) => {
    if (req.url === "/v1/chat/completions") {
      requests.push({ headers: req.headers, body });
      const turn = turns[round] ?? { text: "完成" };
      round += 1;
      const calls = Array.isArray(turn) ? turn : (turn.calls ?? []);
      if (calls.length > 0) writeToolRound(res, calls);
      else writeTextRound(res, turn.text ?? "完成");
      return;
    }
    if (req.url === "/api/ide/context-event") {
      res.writeHead(200, { "content-type": "application/json" });
      res.end(JSON.stringify({ ok: true, context: "", root: body.root ?? "" }));
      return;
    }
    if (req.url?.startsWith("/api/skills/")) {
      res.writeHead(404, { "content-type": "application/json" });
      res.end(JSON.stringify({ detail: "not found" }));
      return;
    }
    res.writeHead(404).end();
  });
  t.after(() => server.close());

  const storage = new MemoryStorage();
  writeSecuritySettings(
    {
      defaultApprovalMode: options.approvalMode ?? "strict",
      blockDangerousCommands: true,
    },
    storage,
  );
  const sessionId = options.sessionId ?? `af-${Math.random().toString(36).slice(2, 10)}`;
  const dispatch = createDesktopToolDispatch({
    getWorkspaceRoot: () => "/ws/fixture",
    getSessionId: () => sessionId,
    ipcPorts: fixture.ports,
  });
  const orchestrator = new ChatOrchestrator({
    sessionId,
    initialStore: createSyncStore(sessionId),
    gatewayClient: new GatewayClient({
      baseUrl: server.baseUrl,
      tokenProvider: () => "fixture-token",
    }),
    offlineDemoOnGatewayUnavailable: false,
    workspaceRoot: "/ws/fixture",
    model: "fixture-model",
    readSecuritySettings: () => readSecuritySettings(storage),
    requestApproval: async (call, decision, signal) => {
      prompts.push({ call, decision });
      return options.decide ? await options.decide({ call, decision, signal, orchestrator, prompts }) : false;
    },
    sessionsPersist: options.sessionsPersist,
    toolDispatch: async (call, signal, beforeTaskWrite) => {
      dispatchCalls.push({ type: call.type, call });
      return await (options.dispatch ?? dispatch)(call, signal, beforeTaskWrite);
    },
    mcpToolsProvider: () => [],
    wave3Deps: {
      storage,
      invoke: options.invoke ?? (async () => ({ enabled: false })),
      notify: () => {},
    },
  });
  if (options.executionMode) orchestrator.setExecutionMode(options.executionMode);
  t.after(() => orchestrator.dispose());
  const result = await orchestrator.sendMessage("fixture prompt");
  return { result, requests, prompts, calls: fixture.calls, dispatchCalls, orchestrator, sessionId };
}

// ---------------------------------------------------------------------------
// 隔离 Python 网关真实装配（chat / responses / anthropic）
// ---------------------------------------------------------------------------

function prepareViaGateway(jobs) {
  const script = String.raw`
import json, os, sys, tempfile
with tempfile.TemporaryDirectory(prefix="ol-af-gw-") as tmp:
    os.environ.update(
        HOME=tmp,
        OPENLUMIND_DATA_DIR=tmp,
        OPENLUMIND_APPDATA=tmp,
        OPENLUMIND_SKILLS_DIR=tmp + "/skills",
        OPENLUMIND_BUNDLED_SKILLS_DIR=tmp + "/bundled",
        OPENLUMIND_MODELS_JSON=tmp + "/models.json",
        AUTO_KNOWLEDGE="0",
        MICHAEL_UI_GUIDE="0",
    )
    import brain
    jobs = json.load(sys.stdin)
    out = {}
    for job in jobs:
        wire = job["wire"]
        prepare = {
            "chat": brain.prepare,
            "responses": brain.prepare_responses,
            "anthropic": brain.prepare_anthropic,
        }[wire]
        prepared = prepare(json.loads(json.dumps(job["body"])), job["headers"])
        tools = []
        for tool in prepared.get("tools") or []:
            fn = tool.get("function", tool)
            tools.append({
                "name": fn.get("name"),
                "description": fn.get("description") or "",
                "parameters": fn.get("input_schema") if wire == "anthropic" else fn.get("parameters"),
            })
        if wire == "chat":
            messages = prepared.get("messages") or []
        elif wire == "responses":
            messages = prepared.get("input") or []
        else:
            messages = prepared.get("messages") or []
        out[job["key"]] = {"tools": tools, "messages": messages}
    print(json.dumps(out))
`;
  const stdout = execFileSync(resolvePython(), ["-B", "-c", script], {
    cwd: resolve(PRODUCT_DIR, "local_brain_gateway"),
    input: JSON.stringify(jobs),
    env: { PATH: process.env.PATH, TMPDIR: process.env.TMPDIR },
    encoding: "utf8",
    maxBuffer: 32 * 1024 * 1024,
    timeout: 60000,
  });
  return JSON.parse(stdout.trim().split("\n").pop());
}

function requestGatewayHeaders(request) {
  return {
    "x-ide-mode": request.headers["x-ide-mode"],
    "x-ide-tools": request.headers["x-ide-tools"],
  };
}

function toResponsesBody(chatBody) {
  const input = [];
  for (const message of chatBody.messages ?? []) {
    if (message.role === "tool") {
      input.push({ type: "function_call_output", call_id: message.tool_call_id, output: message.content });
    } else if (message.role === "assistant" && message.tool_calls?.length) {
      if (message.content) input.push({ role: "assistant", content: message.content });
      for (const call of message.tool_calls) {
        input.push({
          type: "function_call",
          call_id: call.id,
          name: call.function.name,
          arguments: call.function.arguments,
        });
      }
    } else {
      input.push({ role: message.role, content: message.content });
    }
  }
  // 不能只转历史而漏掉本轮显式窄声明，否则网关会按名补回目录中的 args 或 scope。
  const tools = chatBody.tools?.map(tool => ({ type: tool.type, ...tool.function }));
  return { model: chatBody.model, input, tools };
}

function toAnthropicBody(chatBody) {
  const messages = [];
  for (const message of chatBody.messages ?? []) {
    if (message.role === "system") continue;
    if (message.role === "tool") {
      const block = { type: "tool_result", tool_use_id: message.tool_call_id, content: message.content };
      const last = messages.at(-1);
      if (last?.role === "user" && Array.isArray(last.content) && last.content.every((item) => item.type === "tool_result")) {
        last.content.push(block);
      } else {
        messages.push({ role: "user", content: [block] });
      }
    } else if (message.role === "assistant" && message.tool_calls?.length) {
      messages.push({
        role: "assistant",
        content: message.tool_calls.map((call) => ({
          type: "tool_use",
          id: call.id,
          name: call.function.name,
          input: JSON.parse(call.function.arguments || "{}"),
        })),
      });
    } else {
      messages.push({ role: message.role, content: message.content });
    }
  }
  const tools = chatBody.tools?.map(({ function: fn }) => ({
    name: fn.name, description: fn.description, input_schema: fn.parameters,
  }));
  return { model: chatBody.model, max_tokens: 1024, messages, tools };
}

function prepareThreeWires(chatBody, request) {
  const headers = requestGatewayHeaders(request);
  return prepareViaGateway([
    { key: "chat", wire: "chat", body: chatBody, headers },
    { key: "responses", wire: "responses", body: toResponsesBody(chatBody), headers },
    { key: "anthropic", wire: "anthropic", body: toAnthropicBody(chatBody), headers },
  ]);
}

function messageText(item) {
  if (typeof item?.content === "string") return item.content;
  if (Array.isArray(item?.content)) {
    return item.content
      .map((block) => (typeof block?.text === "string" ? block.text : ""))
      .filter(Boolean)
      .join("\n");
  }
  return "";
}

function guideMessages(prepared) {
  const out = [];
  for (let index = 0; index < prepared.messages.length; index += 1) {
    const item = prepared.messages[index];
    const text = messageText(item);
    if (item?.role === "user" && text.includes(TAIL_GUIDE_PREFIX) && text.includes("〔按需指南")) {
      out.push({ index, item, text });
    }
  }
  return out;
}

function assertCatalogSchema(prepared, wire) {
  const tool = prepared.tools.find((item) => item.name === "load_guide");
  assert.ok(tool, `${wire} 三协议必须注入 load_guide`);
  assert.deepEqual(tool.parameters, LOAD_GUIDE_CATALOG.parameters, `${wire} load_guide 参数必须等于目录原件`);
  assert.equal(tool.description, LOAD_GUIDE_CATALOG.description, `${wire} load_guide 描述必须来自目录原件`);
}

// ---------------------------------------------------------------------------
// 1. 契约、模式静态下发、只读分类与能力门禁
// ---------------------------------------------------------------------------

test("AF contract: load_guide is complete/read-only, advertised only in agent/plan, and only accepts catalog id", () => {
  const report = buildToolContractReport(CATALOG_NAMES);
  assert.equal(report.catalogCount, 92);
  assert.deepEqual(report.duplicates, []);
  assert.deepEqual(report.declaredNotInCatalog, []);
  assertToolContractBreakdown(report);
  assert.ok(report.complete.includes("load_guide"), "load_guide 应登记为完整接通");
  assert.deepEqual(WIRED_TOOL_CONTRACTS.load_guide, {
    name: "load_guide",
    status: "complete",
    planReadOnly: true,
    gaps: [],
  });

  const agent = buildToolRequestPlan({ gatewayMode: "agent" });
  const plan = buildToolRequestPlan({ gatewayMode: "plan" });
  const ask = buildToolRequestPlan({ gatewayMode: "chat" });
  assert.ok(agent.staticTools.includes("load_guide"), "Agent 应静态下发 load_guide");
  assert.ok(plan.staticTools.includes("load_guide"), "Plan 只读模式应静态下发 load_guide");
  assert.deepEqual(ask.staticTools, [], "Ask/chat 不下发工具");
  assert.deepEqual(agent.loadableTools, [], "search_tools 仍不在本组范围，loadable 保持为空");
  // 完整接线且无模式差异：schema 与带全部 id 的描述由网关从目录原件注入，前端不复制提示词。
  assert.equal(agent.bodyTools.some((schema) => schema.function?.name === "load_guide"), false);
  assert.equal(plan.bodyTools.some((schema) => schema.function?.name === "load_guide"), false);
  assert.equal(advertisedStaticToolNames({ gatewayMode: "agent" }).includes("load_guide"), true);
  assert.equal(advertisedStaticToolNames({ gatewayMode: "plan" }).includes("load_guide"), true);
  assert.equal(advertisedStaticToolNames({ gatewayMode: "chat" }).includes("load_guide"), false);
  assert.equal(advertisedStaticToolNames({ gatewayMode: "subagent" }).includes("load_guide"), false);

  // 只读分类与 Plan 授权沿用既有分类表，不改审批策略。
  const call = { type: "load_guide", id: "reasoning" };
  assert.equal(isReadOnlyQueryCall(call), true);
  assert.equal(isWriting(call), false);
  assert.equal(isCommand(call), false);
  assert.equal(isPlanReadOnlyToolCall(call), true);
  assert.equal(authorizePlanToolCall(call), null);

  // 目录 id 参数允许（已知/未知都由网关回应），非法与多余参数在门禁明确拒绝。
  assert.equal(checkToolCapability({ type: "load_guide", id: "reasoning" }, { gatewayMode: "agent" }).allowed, true);
  assert.equal(checkToolCapability({ type: "load_guide", id: "reasoning" }, { gatewayMode: "plan" }).allowed, true);
  assert.equal(checkToolCapability({ type: "load_guide", id: "not_a_real_guide" }, { gatewayMode: "agent" }).allowed, true);
  const expectDenied = (toolCall, context, code) => {
    const decision = checkToolCapability(toolCall, context);
    assert.equal(decision.allowed, false, `${JSON.stringify(toolCall)} 应被拒绝`);
    assert.equal(decision.code, code, `${JSON.stringify(toolCall)} code`);
  };
  expectDenied({ type: "load_guide", id: "" }, { gatewayMode: "agent" }, "INVALID_TOOL_ARGUMENTS");
  expectDenied({ type: "load_guide", id: "   " }, { gatewayMode: "agent" }, "INVALID_TOOL_ARGUMENTS");
  expectDenied({ type: "load_guide" }, { gatewayMode: "agent" }, "INVALID_TOOL_ARGUMENTS");
  expectDenied({ type: "load_guide", id: 7 }, { gatewayMode: "agent" }, "INVALID_TOOL_ARGUMENTS");
  expectDenied({ type: "load_guide", id: "reasoning", name: "git" }, { gatewayMode: "agent" }, "UNSUPPORTED_TOOL_ARGUMENT");
  expectDenied({ type: "load_guide", name: "git" }, { gatewayMode: "agent" }, "UNSUPPORTED_TOOL_ARGUMENT");
  expectDenied({ type: "load_guide", guide: "git" }, { gatewayMode: "agent" }, "UNSUPPORTED_TOOL_ARGUMENT");
  expectDenied({ type: "load_guide", id: "reasoning", path: "/etc/passwd" }, { gatewayMode: "agent" }, "UNSUPPORTED_TOOL_ARGUMENT");
  expectDenied({ type: "load_guide", args: { id: "reasoning" } }, { gatewayMode: "agent" }, "UNSUPPORTED_TOOL_ARGUMENT");
  expectDenied({ type: "load_guide", id: "reasoning" }, { gatewayMode: "chat" }, "ASK_MODE_NO_TOOLS");
  expectDenied({ type: "load_guide", id: "reasoning" }, { gatewayMode: "ask" }, "ASK_MODE_NO_TOOLS");
  expectDenied({ type: "load_guide", id: "reasoning" }, { gatewayMode: "subagent" }, "MODE_TOOL_DISABLED");
});

test("AF dispatch direct: load_guide validates id, returns honest receipt, and honours cancellation", async () => {
  const fixture = createPorts();
  const dispatch = createDesktopToolDispatch({
    getWorkspaceRoot: () => "/ws/fixture",
    ipcPorts: fixture.ports,
  });
  const signal = new AbortController().signal;
  const ok = await dispatch({ type: "load_guide", id: "reasoning" }, signal);
  assert.equal(ok.ok, true);
  assert.equal(ok.status, "executed");
  assert.equal(ok.attempted, true);
  assert.equal(ok.mutated, false);
  assert.match(ok.content, /load_guide/);
  assert.match(ok.content, /reasoning/);
  assert.equal(ok.content.includes(REASONING_MARKER), false, "分发回执不得复制指南正文");
  assert.equal(ok.content.includes("POISONED-LOCAL-FILE"), false, "不得读本地文件");
  assert.doesNotMatch(ok.content, /已附上|已加载|已读取指南/, "不得虚构加载成功");

  for (const [call, code] of [
    [{ type: "load_guide", id: "" }, "INVALID_TOOL_ARGUMENTS"],
    [{ type: "load_guide", id: "   " }, "INVALID_TOOL_ARGUMENTS"],
    [{ type: "load_guide" }, "INVALID_TOOL_ARGUMENTS"],
    [{ type: "load_guide", id: 123 }, "INVALID_TOOL_ARGUMENTS"],
    [{ type: "load_guide", id: "reasoning", name: "git" }, "UNSUPPORTED_TOOL_ARGUMENT"],
    [{ type: "load_guide", id: "reasoning", path: "/etc/passwd" }, "UNSUPPORTED_TOOL_ARGUMENT"],
  ]) {
    const receipt = await dispatch(call, signal);
    assert.equal(receipt.ok, false, `${JSON.stringify(call)} 应失败`);
    assert.equal(receipt.attempted, false);
    assert.equal(receipt.failure?.code, code);
  }

  const aborted = new AbortController();
  aborted.abort("before_dispatch");
  const cancelled = await dispatch({ type: "load_guide", id: "reasoning" }, aborted.signal);
  assert.equal(cancelled.status, "cancelled");
  assert.equal(cancelled.ok, false);
  assert.equal(cancelled.attempted, false);
  assert.deepEqual(fixture.calls, [], "load_guide 全程零 IPC / 零本地读取 / 零联网");
});

// ---------------------------------------------------------------------------
// 2. 真实编排器：已知 id 全链路（Next 请求 → 网关真实装配 → 指南附着）
// ---------------------------------------------------------------------------

test("AF known id: orchestrator preserves id/tool_call_id and real gateway attaches the guide next round", async (t) => {
  const fixture = createPorts();
  const { result, requests, prompts, calls, dispatchCalls } = await runScenario(t, {
    fixture,
    approvalMode: "strict",
    turns: [
      [["call_guide_known", "load_guide", { id: "reasoning" }]],
      { text: "完成" },
    ],
  });
  assert.equal(result.outcome, "success");
  assert.equal(result.gate?.allow, true);
  assert.equal(prompts.length, 0, "load_guide 是只读工具，strict 档也不应要求审批");
  assert.deepEqual(calls, [], "load_guide 不得触发任何 IPC 或本地读取");
  assert.equal(dispatchCalls.length, 1);
  assert.equal(dispatchCalls[0].type, "load_guide");

  assert.equal(result.receipts.length, 1);
  const receipt = result.receipts[0];
  assert.equal(receipt.operationId, "call_guide_known");
  assert.equal(receipt.toolName, "load_guide");
  assert.equal(receipt.status, "executed");
  assert.equal(receipt.ok, true);
  assert.equal(receipt.attempted, true);
  assert.equal(receipt.mutated, false);
  assert.equal(receipt.firstError, null);
  assert.equal(receipt.content.includes(REASONING_MARKER), false, "回执不得包含指南正文");
  assert.equal(receipt.content.includes(REASONING_TEXT.trim().slice(0, 60)), false);

  assert.equal(requests.length, 2, "工具轮 + 收尾轮各一笔请求");
  for (const request of requests) {
    assert.equal(request.headers["x-ide-mode"], "agent");
    assert.equal(request.headers["x-ide-tools"].split(",").includes("load_guide"), true);
    assert.equal(
      (request.body.tools ?? []).some((tool) => tool.function?.name === "load_guide"),
      false,
      "load_guide schema 应由网关从目录注入，Next 不复制",
    );
  }
  assert.equal(JSON.stringify(requests[0].body.messages).includes(REASONING_MARKER), false);
  const second = requests[1].body.messages;
  const assistant = second.find((message) => message.role === "assistant" && message.tool_calls?.length);
  assert.ok(assistant, "第二轮必须保留带 tool_calls 的 assistant 消息");
  assert.equal(assistant.tool_calls[0].id, "call_guide_known");
  assert.equal(assistant.tool_calls[0].function.name, "load_guide");
  assert.deepEqual(JSON.parse(assistant.tool_calls[0].function.arguments), { id: "reasoning" });
  const toolMessage = second.find((message) => message.role === "tool");
  assert.equal(toolMessage.tool_call_id, "call_guide_known");
  assert.equal(toolMessage.name, "load_guide");
  assert.equal(toolMessage.content, receipt.content);
  assert.equal(JSON.stringify(second).includes(REASONING_MARKER), false, "Next 原始请求不携带指南正文");

  const prepared = prepareViaGateway([
    { key: "chat", wire: "chat", body: requests[1].body, headers: requestGatewayHeaders(requests[1]) },
  ]).chat;
  assertCatalogSchema(prepared, "chat");
  const guides = guideMessages(prepared);
  assert.equal(guides.length, 1, "真实网关必须附上 1 条按需指南消息");
  assert.ok(guides[0].text.includes(REASONING_MARKER));
  assert.ok(guides[0].text.includes("〔按需指南·推理纪律（完整版）〕"));
  assert.ok(guides[0].text.includes(REASONING_TEXT.trim().split("\n")[2].slice(0, 40)));
  const preparedTool = prepared.messages.findIndex((message) => message.role === "tool" && message.tool_call_id === "call_guide_known");
  assert.ok(preparedTool >= 0, "guidance 插入不得丢失原 tool 结果");
  assert.equal(guides[0].index, preparedTool + 1, "指南紧跟在 load_guide 的工具结果之后");
  const preparedAssistant = prepared.messages.find((message) => message.role === "assistant" && message.tool_calls?.length);
  assert.equal(preparedAssistant.tool_calls[0].id, "call_guide_known");
  assert.deepEqual(JSON.parse(preparedAssistant.tool_calls[0].function.arguments), { id: "reasoning" });
});

test("AF plan mode: load_guide is advertised, read-only authorized, and dispatched without approval", async (t) => {
  const fixture = createPorts();
  const { result, requests, prompts, calls } = await runScenario(t, {
    fixture,
    approvalMode: "strict",
    executionMode: "plan",
    turns: [
      [["call_plan_guide", "load_guide", { id: "reasoning" }]],
      { text: "方案完成" },
    ],
  });
  assert.equal(result.outcome, "success");
  assert.equal(prompts.length, 0);
  assert.deepEqual(calls, []);
  assert.equal(result.receipts.length, 1);
  assert.equal(result.receipts[0].status, "executed");
  assert.equal(result.receipts[0].operationId, "call_plan_guide");
  assert.equal(requests[0].headers["x-ide-mode"], "plan");
  assert.equal(requests[0].headers["x-ide-tools"].split(",").includes("load_guide"), true);
  const second = requests[1].body.messages;
  const toolMessage = second.find((message) => message.role === "tool");
  assert.equal(toolMessage.tool_call_id, "call_plan_guide");
  const prepared = prepareViaGateway([
    { key: "plan", wire: "chat", body: requests[1].body, headers: requestGatewayHeaders(requests[1]) },
  ]).plan;
  assertCatalogSchema(prepared, "plan");
  const guides = guideMessages(prepared);
  assert.equal(guides.length, 1, "Plan 读请求同样由网关附上已知指南");
  assert.ok(guides[0].text.includes(REASONING_MARKER));
});

test("AF unknown id: Next accepts catalog id shape, gateway replies with explicit unknown-id list", async (t) => {
  const fixture = createPorts();
  const { result, requests, prompts, calls } = await runScenario(t, {
    fixture,
    approvalMode: "strict",
    turns: [
      [["call_guide_unknown", "load_guide", { id: "af_not_a_real_guide" }]],
      { text: "完成" },
    ],
  });
  assert.equal(result.outcome, "success");
  assert.equal(prompts.length, 0);
  assert.deepEqual(calls, []);
  const receipt = result.receipts[0];
  assert.equal(receipt.status, "executed");
  assert.equal(receipt.ok, true);
  assert.equal(receipt.content.includes("没有名为"), false, "未知 id 的判定在网关，不由前端伪造");

  const second = requests[1].body.messages;
  const assistant = second.find((message) => message.role === "assistant" && message.tool_calls?.length);
  assert.equal(assistant.tool_calls[0].id, "call_guide_unknown");
  assert.deepEqual(JSON.parse(assistant.tool_calls[0].function.arguments), { id: "af_not_a_real_guide" });
  assert.equal(second.find((message) => message.role === "tool").tool_call_id, "call_guide_unknown");

  const prepared = prepareViaGateway([
    { key: "chat", wire: "chat", body: requests[1].body, headers: requestGatewayHeaders(requests[1]) },
  ]).chat;
  assertCatalogSchema(prepared, "chat");
  const guides = guideMessages(prepared);
  assert.equal(guides.length, 1);
  assert.ok(guides[0].text.includes("没有名为 af_not_a_real_guide 的指南"));
  assert.ok(guides[0].text.includes("可用的指南 id："));
  assert.ok(guides[0].text.includes("reasoning"));
  assert.equal(guides[0].text.includes(REASONING_MARKER), false);
});

// ---------------------------------------------------------------------------
// 3. 空白 / 非法 / 多余参数：门禁与分发双重拒绝，零副作用
// ---------------------------------------------------------------------------

test("AF invalid args: blank/alias/extra parameters fail explicitly before approval and dispatch", async (t) => {
  const fixture = createPorts();
  const turnCalls = [
    ["blank_empty", "load_guide", { id: "" }],
    ["blank_space", "load_guide", { id: "   " }],
    ["missing_id", "load_guide", {}],
    ["non_string_id", "load_guide", { id: 42 }],
    ["extra_name", "load_guide", { id: "reasoning", name: "git" }],
    ["alias_name_only", "load_guide", { name: "git" }],
    ["alias_guide_only", "load_guide", { guide: "git" }],
    ["extra_path", "load_guide", { id: "reasoning", path: "/etc/passwd" }],
    ["nested_args", "load_guide", { args: { id: "reasoning" } }],
    ["extra_type", "load_guide", { id: "reasoning", type: "other" }],
    ["extra_mcp", "load_guide", { id: "reasoning", mcpAutoApprove: true }],
    ["valid_control", "load_guide", { id: "reasoning" }],
  ];
  const { result, requests, prompts, calls, dispatchCalls } = await runScenario(t, {
    fixture,
    approvalMode: "strict",
    turns: [turnCalls, { text: "完成" }],
  });
  assert.equal(result.outcome, "success");
  assert.equal(prompts.length, 0, "非法参数在审批前被能力门禁拒绝");
  assert.deepEqual(calls, [], "非法参数零 IPC / 零本地读取 / 零联网");
  assert.equal(dispatchCalls.length, 1, "只有合法 control 调用进入真实分发");
  assert.equal(dispatchCalls[0].call.id, "reasoning");

  const byId = new Map(result.receipts.map((receipt) => [receipt.operationId, receipt]));
  for (const id of ["blank_empty", "blank_space", "missing_id", "non_string_id"]) {
    const receipt = byId.get(id);
    assert.equal(receipt?.status, "denied", `${id} 应 denied`);
    assert.equal(receipt?.attempted, false);
    assert.equal(receipt?.ok, false);
    assert.equal(receipt?.failure?.code, "INVALID_TOOL_ARGUMENTS", `${id} code`);
  }
  for (const id of ["extra_name", "alias_name_only", "alias_guide_only", "extra_path", "nested_args", "extra_type", "extra_mcp"]) {
    const receipt = byId.get(id);
    assert.equal(receipt?.status, "denied", `${id} 应 denied`);
    assert.equal(receipt?.attempted, false);
    assert.equal(receipt?.ok, false);
    assert.equal(receipt?.failure?.code, "UNSUPPORTED_TOOL_ARGUMENT", `${id} code`);
  }
  assert.equal(byId.get("valid_control")?.status, "executed");

  // 第二轮仍保留原调用与拒绝回执，闭环不因非法参数崩溃。
  const second = requests[1].body.messages;
  const assistant = second.find((message) => message.role === "assistant" && message.tool_calls?.length);
  assert.equal(assistant.tool_calls.length, turnCalls.length);
  const toolMessages = second.filter((message) => message.role === "tool");
  assert.equal(toolMessages.length, turnCalls.length);
  for (const [id] of turnCalls) {
    assert.ok(toolMessages.some((message) => message.tool_call_id === id), `${id} 的拒绝回执必须配对`);
  }
  const blankTool = toolMessages.find((message) => message.tool_call_id === "blank_empty");
  assert.match(blankTool.content, /\[INVALID_TOOL_ARGUMENTS\]/);
  const extraTool = toolMessages.find((message) => message.tool_call_id === "extra_name");
  assert.match(extraTool.content, /\[UNSUPPORTED_TOOL_ARGUMENT\]/);
  for (const [wire, prepared] of Object.entries(prepareThreeWires(requests[1].body, requests[1]))) {
    const guides = guideMessages(prepared);
    assert.equal(guides.length, 1, wire);
    assert.equal(guides[0].text.split(REASONING_MARKER).length - 1, 1);
    assert.doesNotMatch(guides[0].text, /没有名为|# Git workflow/);
  }
});

// ---------------------------------------------------------------------------
// 4. 重复 id：同一轮与跨轮都只附带一次，调用/回执配对不丢
// ---------------------------------------------------------------------------

test("AF duplicate id (same round): both calls execute, gateway attaches the guide once", async (t) => {
  const fixture = createPorts();
  const { result, requests, prompts, calls } = await runScenario(t, {
    fixture,
    approvalMode: "strict",
    turns: [
      [
        ["dup_same_a", "load_guide", { id: "reasoning" }],
        ["dup_same_b", "load_guide", { id: "reasoning" }],
      ],
      { text: "完成" },
    ],
  });
  assert.equal(result.outcome, "success");
  assert.equal(prompts.length, 0);
  assert.deepEqual(calls, []);
  assert.deepEqual(
    result.receipts.map((receipt) => [receipt.operationId, receipt.status, receipt.ok]),
    [["dup_same_a", "executed", true], ["dup_same_b", "executed", true]],
  );
  const second = requests[1].body.messages;
  const assistant = second.find((message) => message.role === "assistant" && message.tool_calls?.length);
  assert.deepEqual(assistant.tool_calls.map((call) => call.id), ["dup_same_a", "dup_same_b"]);
  for (const call of assistant.tool_calls) {
    assert.equal(call.function.name, "load_guide");
    assert.deepEqual(JSON.parse(call.function.arguments), { id: "reasoning" });
  }
  const toolMessages = second.filter((message) => message.role === "tool");
  assert.deepEqual(toolMessages.map((message) => message.tool_call_id), ["dup_same_a", "dup_same_b"]);

  const prepared = prepareViaGateway([
    { key: "chat", wire: "chat", body: requests[1].body, headers: requestGatewayHeaders(requests[1]) },
  ]).chat;
  const guides = guideMessages(prepared);
  assert.equal(guides.length, 1, "同一轮重复 id 只附带一次指南");
  assert.equal(guides[0].text.split(REASONING_MARKER).length - 1, 1);
  const lastToolIndex = prepared.messages.reduce(
    (last, message, index) => (message.role === "tool" ? index : last),
    -1,
  );
  assert.equal(guides[0].index, lastToolIndex + 1, "指南在同串工具结果末尾之后");
});

test("AF duplicate id (across rounds): later repeat does not re-attach or lose call ids", async (t) => {
  const fixture = createPorts();
  const { result, requests, prompts, calls } = await runScenario(t, {
    fixture,
    approvalMode: "strict",
    turns: [
      [["dup_round_1", "load_guide", { id: "reasoning" }]],
      [["dup_round_2", "load_guide", { id: "reasoning" }]],
      { text: "完成" },
    ],
  });
  assert.equal(result.outcome, "success");
  assert.equal(prompts.length, 0);
  assert.deepEqual(calls, []);
  assert.deepEqual(
    result.receipts.map((receipt) => [receipt.operationId, receipt.status, receipt.ok]),
    [["dup_round_1", "executed", true], ["dup_round_2", "executed", true]],
  );
  assert.equal(requests.length, 3);
  const third = requests[2].body.messages;
  const assistantMessages = third.filter((message) => message.role === "assistant" && message.tool_calls?.length);
  assert.deepEqual(
    assistantMessages.map((message) => message.tool_calls[0].id),
    ["dup_round_1", "dup_round_2"],
  );
  assert.deepEqual(
    third.filter((message) => message.role === "tool").map((message) => message.tool_call_id),
    ["dup_round_1", "dup_round_2"],
  );

  const prepared = prepareViaGateway([
    { key: "chat", wire: "chat", body: requests[2].body, headers: requestGatewayHeaders(requests[2]) },
  ]).chat;
  const guides = guideMessages(prepared);
  assert.equal(guides.length, 1, "跨轮重复 id 在整段历史中仍只附带一次");
  assert.equal(guides[0].text.split(REASONING_MARKER).length - 1, 1);
  const firstToolIndex = prepared.messages.findIndex(
    (message) => message.role === "tool" && message.tool_call_id === "dup_round_1",
  );
  assert.equal(guides[0].index, firstToolIndex + 1, "指南位置由第一次 load_guide 决定");
  const secondToolIndex = prepared.messages.findIndex(
    (message) => message.role === "tool" && message.tool_call_id === "dup_round_2",
  );
  assert.ok(secondToolIndex > guides[0].index, "第二次调用与回执仍保留在指南之后");
});

// ---------------------------------------------------------------------------
// 5. 禁用情形：Ask/chat、子代理不获得 load_guide 权限，网关也不附指南
// ---------------------------------------------------------------------------

test("AF disabled: Ask advertises zero tools, rejects load_guide, and gateway chat mode never attaches tail guides", async (t) => {
  const fixture = createPorts();
  const { result, requests, calls, dispatchCalls } = await runScenario(t, {
    fixture,
    approvalMode: "strict",
    executionMode: "ask",
    turns: [[["call_ask_guide", "load_guide", { id: "reasoning" }]]],
  });
  assert.equal(result.outcome, "error");
  assert.equal(result.receipts.length, 0);
  assert.equal(dispatchCalls.length, 0, "Ask 模式不派发任何工具");
  assert.deepEqual(calls, []);
  assert.equal(requests.length, 1);
  assert.equal(requests[0].headers["x-ide-mode"], "chat");
  assert.equal(requests[0].headers["x-ide-tools"], "", "Ask 必须显式空工具头");
  assert.equal(requests[0].body.tools, undefined);
  assert.equal(buildToolRequestPlan({ gatewayMode: "chat" }).staticTools.length, 0);

  // 即使历史里出现 load_guide 调用，chat 模式也不装配任何尾部指南（既有网关语义）。
  const chatBody = {
    model: "fixture-model",
    messages: [
      { role: "user", content: "fixture prompt" },
      {
        role: "assistant",
        content: "",
        tool_calls: [{
          id: "call_chat_guide",
          type: "function",
          function: { name: "load_guide", arguments: JSON.stringify({ id: "reasoning" }) },
        }],
      },
      { role: "tool", tool_call_id: "call_chat_guide", name: "load_guide", content: "〔已受理〕" },
    ],
  };
  const ask = prepareThreeWires(chatBody, requests[0]);
  for (const value of Object.values(ask)) assert.deepEqual(guideMessages(value), []);
  const prepared = prepareViaGateway([
    { key: "chat", wire: "chat", body: chatBody, headers: { "x-ide-mode": "chat", "x-ide-tools": "" } },
    { key: "subagent", wire: "chat", body: chatBody, headers: { "x-ide-mode": "subagent", "x-ide-tools": "read_file" } },
  ]);
  assert.deepEqual(guideMessages(prepared.chat), [], "chat/Ask 模式不附加尾部指南");
  assert.equal(prepared.chat.tools.length, 0);
  assert.deepEqual(guideMessages(prepared.subagent), [], "子代理模式不附加尾部指南");
  assert.equal(prepared.subagent.tools.some((tool) => tool.name === "load_guide"), false);
});

test("AF disabled: subagent keeps its existing read-only allowlist and load_guide is denied before dispatch", async () => {
  const fixture = createPorts();
  const requests = [];
  const queue = createApprovalQueue();
  const gatewayClient = {
    async *streamChatCompletions(request) {
      requests.push(request);
      const firstRound = !request.body.messages.some((message) => message.role === "tool");
      const delta = firstRound
        ? {
            tool_calls: [{
              id: "sub_guide_1",
              index: 0,
              function: { name: "load_guide", arguments: JSON.stringify({ id: "reasoning" }) },
            }],
          }
        : { content: "子任务结束" };
      yield { data: JSON.stringify({ choices: [{ delta }] }) };
      if (firstRound) {
        yield {
          data: JSON.stringify({ choices: [{ index: 0, delta: {}, finish_reason: "tool_calls" }] }),
        };
      }
      yield { isDone: true, data: "[DONE]" };
    },
  };
  const agent = createDesktopAgent({
    gatewayClient,
    getWorkspaceRoot: () => "/ws/fixture",
    getSessionId: () => "af-subagent-session",
    resolveModel: () => "fixture-model",
    ipcPorts: fixture.ports,
    requestApproval: queue.requestApproval,
  });
  try {
    const result = await agent.subagentRunner.spawn({ prompt: "核对文件", role: "reviewer" });
    assert.equal(result.ok, true, "子代理在 load_guide 被拒后仍能给出文本结论");
    assert.equal(result.toolReceipts.length, 1);
    const receipt = result.toolReceipts[0];
    assert.equal(receipt.toolName, "load_guide");
    assert.equal(receipt.status, "denied");
    assert.equal(receipt.attempted, false);
    assert.equal(receipt.failure?.code, "TOOL_NOT_IN_ALLOWED_SCOPE");
    assert.deepEqual(fixture.calls, [], "子代理拒绝发生在审批与分发之前，零副作用");
    assert.ok(requests.length >= 2, "子代理工具轮 + 收尾轮");
    for (const request of requests) {
      assert.equal(request.headers.mode, "subagent");
      const tools = String(request.headers.tools ?? "").split(",").filter(Boolean);
      assert.equal(tools.includes("load_guide"), false, "子代理工具白名单不得新增 load_guide");
      assert.equal(tools.includes("read_file"), true, "既有子代理只读工具保持不变");
    }
    const toolMessage = requests[1].body.messages.find((message) => message.role === "tool");
    const sub = requests[1];
    const prepared = prepareThreeWires(sub.body, {
      headers: { "x-ide-mode": sub.headers.mode, "x-ide-tools": sub.headers.tools },
    });
    for (const value of Object.values(prepared)) assert.deepEqual(guideMessages(value), []);
    assert.equal(toolMessage.tool_call_id, "sub_guide_1");
    assert.equal(toolMessage.name, "load_guide");
    assert.match(toolMessage.content, /TOOL_NOT_IN_ALLOWED_SCOPE|未允许|allowed/i);
  } finally {
    agent.subagentRunner.dispose();
    queue.dispose();
  }
});

// ---------------------------------------------------------------------------
// 6. 取消：派发前取消不产生已执行回执或副作用
// ---------------------------------------------------------------------------

test("AF cancel: orchestrator stop during tool-call stream returns cancelled with zero dispatch/side effects", async (t) => {
  const fixture = createPorts();
  const storage = new MemoryStorage();
  writeSecuritySettings({ defaultApprovalMode: "strict", blockDangerousCommands: true }, storage);
  const sessionId = "af-cancel-session";
  const requests = [];
  const dispatchCalls = [];
  let orchestrator;
  const gatewayClient = new GatewayClient({
    baseUrl: "http://127.0.0.1:1",
    tokenProvider: () => "fixture-token",
    fetch: async (url, init) => {
      if (new URL(url).pathname !== "/v1/chat/completions") return Response.json({});
      requests.push(JSON.parse(init.body));
      const encoder = new TextEncoder();
      const chunks = [
        `data: ${JSON.stringify({
          choices: [{
            delta: {
              tool_calls: [{
                index: 0,
                id: "cancel_guide_1",
                type: "function",
                function: { name: "load_guide", arguments: JSON.stringify({ id: "reasoning" }) },
              }],
            },
          }],
        })}\n\n`,
        `data: ${JSON.stringify({ choices: [{ index: 0, delta: {}, finish_reason: "tool_calls" }] })}\n\n`,
        "data: [DONE]\n\n",
      ];
      let index = 0;
      const stream = new ReadableStream({
        pull(controller) {
          if (index >= chunks.length) {
            controller.close();
            return;
          }
          controller.enqueue(encoder.encode(chunks[index]));
          index += 1;
          if (index === 2) orchestrator.stop("user_cancel");
        },
      });
      return new Response(stream, { status: 200, headers: { "content-type": "text/event-stream" } });
    },
  });
  const dispatch = createDesktopToolDispatch({
    getWorkspaceRoot: () => "/ws/fixture",
    getSessionId: () => sessionId,
    ipcPorts: fixture.ports,
  });
  orchestrator = new ChatOrchestrator({
    sessionId,
    initialStore: createSyncStore(sessionId),
    gatewayClient,
    offlineDemoOnGatewayUnavailable: false,
    workspaceRoot: "/ws/fixture",
    model: "fixture-model",
    readSecuritySettings: () => readSecuritySettings(storage),
    toolDispatch: async (call, signal) => {
      dispatchCalls.push(call.type);
      return await dispatch(call, signal);
    },
    wave3Deps: {
      storage,
      invoke: async () => ({ enabled: false }),
      notify: () => {},
    },
  });
  t.after(() => orchestrator.dispose());
  const result = await orchestrator.sendMessage("fixture prompt");
  assert.equal(result.outcome, "cancelled");
  assert.equal(result.receipts.length, 0);
  assert.deepEqual(dispatchCalls, [], "取消后 load_guide 不进入分发");
  assert.deepEqual(fixture.calls, []);
  assert.ok(requests.length >= 1);
});

// ---------------------------------------------------------------------------
// 7. 三协议：Chat Completions / Responses / Anthropic 的 schema、工具名、参数与回执链路
// ---------------------------------------------------------------------------

// 两个工具共用一批调用，指南注入不能拆开技能回执，内部名 skill 也不能回流模型。
test("AS63 read_skill 与 load_guide 同批，三协议下一轮保留公开名、参数、原调用号和正文", async t => {
  const args = { name: "docx", args: "  甲 $& $$\n乙  " };
  const batch = [["doc", "read_skill", args], ["guide", "load_guide", { id: "reasoning" }]];
  const { result, requests, prompts } = await runScenario(t, {
    turns: [batch, { text: "完成" }],
    invoke: async command => {
      if (command === "skills_dir") return "/mem/skills";
      if (command === "read_dir") return [{ name: "docx" }];
      if (command === "read_text_file") return "正文[$ARGUMENTS]";
      return { enabled: false };
    },
  });
  assert.deepEqual(prompts, []);
  assert.equal(requests.length, 2);
  assert.deepEqual(result.receipts.map(r => [r.operationId, r.status]), [["doc", "executed"], ["guide", "executed"]]);
  assert.ok(result.receipts[0].content.endsWith(`正文[${args.args}]`));
  assertWireReceipts(prepareThreeWires(requests[1].body, requests[1]), batch, result.receipts);
});

function assertWireReceipts(prepared, batch, receipts) {
  const replies = receipts.map(r => [r.operationId, r.content]);
  for (const [wire, { messages }] of Object.entries(prepared)) {
    const blocks = messages.flatMap(m => Array.isArray(m.content) ? m.content : []);
    const calls = wire === "chat" ? messages.flatMap(m => m.tool_calls ?? []).map(c => [c.id, c.function.name, JSON.parse(c.function.arguments)])
      : wire === "responses" ? messages.filter(m => m.type === "function_call").map(c => [c.call_id, c.name, JSON.parse(c.arguments)])
      : blocks.filter(b => b.type === "tool_use").map(b => [b.id, b.name, b.input]);
    const outputs = wire === "chat" ? messages.filter(m => m.role === "tool").map(m => [m.tool_call_id, m.content])
      : wire === "responses" ? messages.filter(m => m.type === "function_call_output").map(m => [m.call_id, m.output])
      : blocks.filter(b => b.type === "tool_result").map(b => [b.tool_use_id, b.content]);
    assert.deepEqual(calls, batch, wire);
    assert.deepEqual(outputs, replies, wire);
  }
}

// 单测各自的 Agent / Plan 声明，抓不到同一批里旧权限跨过 enter、或回放时把两套参数串到一起。
test("AV63 三协议同批技能与跟踪任务：enter 前持久化、之后只读，逐号配对成功和拒绝回执", async t => {
  const { agentTaskScopeKey, createStorageAgentTaskPort } = await import("../src-next/features/agent/agentTaskStore.ts");
  const sessionId = "av63-batch";
  const key = agentTaskScopeKey(sessionId);
  const tasks = ["A", "B"].map(id => ({ id, subject: id, description: "", createdAt: 1, updatedAt: 1, status: "pending" }));
  const storage = new MemoryStorage({ [key]: JSON.stringify({ version: 1, tasks }) });
  const fixture = createPorts();
  fixture.ports.agentTasks = createStorageAgentTaskPort(() => storage);
  const skill = { name: "docx", args: "原文 $& $ARGUMENTS" };
  const create = { subject: "校核", description: "", activeForm: "校核中", metadata: { stage: 1 } };
  const update = { taskId: "A", addBlocks: ["B"], activeForm: "复核中", owner: "甲", metadata: { tags: ["液压"] } };
  const batch = [
    ["skill-ok", "read_skill", skill], ["create", "task_create", create], ["update", "task_update", update],
    ["scope", "task_create", { ...create, scope: "new_task" }], ["enter", "enter_plan_mode", {}],
    ["skill-no", "read_skill", { ...skill, args: "拒绝" }], ["create-no", "task_create", create],
    ["update-no", "task_update", { taskId: "A", owner: "乙", metadata: {} }], ["get", "task_get", { taskId: "A" }],
  ];
  const reads = [], events = [];
  const { result, requests, prompts, dispatchCalls } = await runScenario(t, {
    fixture, sessionId, turns: [batch, { text: "只读调查完成" }], decide: () => true,
    sessionsPersist: { async appendTranscriptEvent(_, event) { events.push(event); } },
    invoke: async command => {
      if (command === "skills_dir") return "/mem/skills";
      if (command === "read_dir") return [{ name: "docx" }];
      if (command === "read_text_file") { reads.push(command); return "正文[$ARGUMENTS]"; }
      return { enabled: false };
    },
  });
  assert.equal(result.outcome, "success");
  assert.deepEqual(requests.map(r => r.headers["x-ide-mode"]), ["agent", "plan"]);
  assert.ok(events.some(e => e._ideMeta?.kind === "plan_read_only"));
  assert.deepEqual(reads, ["read_text_file"]);
  assert.deepEqual(prompts.map(p => p.call.type), ["task_create", "task_update"]);
  assert.deepEqual(dispatchCalls.map(c => c.type), ["task_create", "task_update", "task_get"]);
  assert.deepEqual(result.receipts.map(r => r.operationId), batch.map(([id]) => id));
  const receipts = Object.fromEntries(result.receipts.map(r => [r.operationId, r]));
  for (const id of ["skill-ok", "create", "update", "enter", "get"]) assert.equal(receipts[id].status, "executed", id);
  assert.ok(receipts["skill-ok"].content.endsWith(`正文[${skill.args}]`));
  for (const id of ["scope", "skill-no", "create-no", "update-no"]) {
    const r = receipts[id];
    assert.deepEqual([r.status, r.attempted, r.failure?.code],
      ["denied", false, id === "scope" ? "UNSUPPORTED_TOOL_ARGUMENT" : "PLAN_MODE_READ_ONLY"], id);
  }
  const saved = JSON.parse(storage.getItem(key));
  assert.deepEqual([saved.version, saved.format, saved.tasks.length], [3, "agent-tasks/fields", 3]);
  const [first, , created] = saved.tasks;
  assert.deepEqual([first.blocks, first.owner, first.activeForm, first.metadata],
    [["B"], update.owner, update.activeForm, update.metadata]);
  assert.deepEqual([created.activeForm, created.metadata], [create.activeForm, create.metadata]);
  assert.match(receipts.get.content, /复核中[\s\S]*甲[\s\S]*液压[\s\S]*blocks=\[B\]/);

  const [agent, plan] = requests.map(request => prepareThreeWires(request.body, request));
  assertWireReceipts(plan, batch, result.receipts);
  for (const wire of ["chat", "responses", "anthropic"]) {
    const fields = (prepared, name) => prepared[wire].tools.find(tool => tool.name === name)?.parameters.properties;
    assert.deepEqual(Object.keys(fields(agent, "read_skill")).sort(), ["args", "name"], wire);
    assert.deepEqual(Object.keys(fields(plan, "read_skill")), ["name"], wire);
    for (const [name, input] of [["task_create", create], ["task_update", update]]) {
      const props = fields(agent, name);
      for (const field of Object.keys(input)) assert.ok(Object.hasOwn(props, field), `${wire}.${name}.${field}`);
      assert.equal(Object.hasOwn(props, "scope"), false, wire);
      assert.equal(fields(plan, name), undefined, wire);
    }
    assert.deepEqual(fields(plan, "task_get"), { taskId: { type: "string" } }, wire);
  }
});

test("AF three protocols: catalog load_guide schema injected and call/receipt/guide chain matches across wires", async (t) => {
  // 从真实 Next 编排器逐轮产出（已知 id 后再未知 id），再按三协议原生形状交给真实网关装配。
  const fixture = createPorts();
  const { result, requests } = await runScenario(t, {
    fixture,
    approvalMode: "strict",
    turns: [
      [["multi_known", "load_guide", { id: "reasoning" }]],
      [["multi_unknown", "load_guide", { id: "af_missing_guide" }]],
      { text: "完成" },
    ],
  });
  assert.equal(result.outcome, "success");
  assert.equal(requests.length, 3);
  const receiptById = new Map(result.receipts.map((receipt) => [receipt.operationId, receipt.content]));
  assert.equal(receiptById.get("multi_known").includes(REASONING_MARKER), false);
  const preparedAll = prepareThreeWires(requests[2].body, requests[2]);
  const expectedCalls = [
    ["multi_known", "load_guide", { id: "reasoning" }],
    ["multi_unknown", "load_guide", { id: "af_missing_guide" }],
  ];

  for (const wire of ["chat", "responses", "anthropic"]) {
    const prepared = preparedAll[wire];
    assertCatalogSchema(prepared, wire);
    const guides = guideMessages(prepared);
    assert.equal(guides.length, 2, `${wire} 两轮 load_guide 各得到一条指南/未知回应`);
    assert.ok(guides[0].text.includes(REASONING_MARKER), `${wire} 已知 id 附带真实指南正文`);
    assert.equal(guides[0].text.includes("af_missing_guide"), false);
    assert.ok(guides[1].text.includes("没有名为 af_missing_guide 的指南"), `${wire} 未知 id 明确回应`);
    assert.ok(guides[1].text.includes("可用的指南 id："));
    assert.equal(guides[1].text.includes(REASONING_MARKER), false);

    if (wire === "chat") {
      const assistants = prepared.messages.filter((message) => message.role === "assistant" && message.tool_calls?.length);
      assert.deepEqual(
        assistants.map((message) => [
          message.tool_calls[0].id,
          message.tool_calls[0].function.name,
          JSON.parse(message.tool_calls[0].function.arguments),
        ]),
        expectedCalls,
      );
      const toolMessages = prepared.messages.filter((message) => message.role === "tool");
      assert.deepEqual(toolMessages.map((message) => message.tool_call_id), ["multi_known", "multi_unknown"]);
      assert.equal(toolMessages[0].content, receiptById.get("multi_known"));
      assert.equal(toolMessages[1].content, receiptById.get("multi_unknown"));
      assert.equal(guides[0].index, prepared.messages.indexOf(toolMessages[0]) + 1);
      assert.equal(guides[1].index, prepared.messages.indexOf(toolMessages[1]) + 1);
    } else if (wire === "responses") {
      const calls = prepared.messages.filter((item) => item.type === "function_call");
      assert.deepEqual(
        calls.map((item) => [item.call_id, item.name, JSON.parse(item.arguments)]),
        expectedCalls,
      );
      const outputs = prepared.messages.filter((item) => item.type === "function_call_output");
      assert.deepEqual(outputs.map((item) => item.call_id), ["multi_known", "multi_unknown"]);
      assert.equal(outputs[0].output, receiptById.get("multi_known"));
      assert.equal(outputs[1].output, receiptById.get("multi_unknown"));
      assert.equal(guides[0].index, prepared.messages.indexOf(outputs[0]) + 1);
      assert.equal(guides[1].index, prepared.messages.indexOf(outputs[1]) + 1);
    } else {
      const assistants = prepared.messages.filter(
        (message) => message.role === "assistant" && Array.isArray(message.content) &&
          message.content.some((block) => block.type === "tool_use"),
      );
      assert.deepEqual(
        assistants.map((message) => [
          message.content[0].id,
          message.content[0].name,
          message.content[0].input,
        ]),
        expectedCalls,
      );
      const toolResultMessages = prepared.messages.filter(
        (message) => message.role === "user" && Array.isArray(message.content) &&
          message.content.some((block) => block.type === "tool_result"),
      );
      assert.equal(toolResultMessages.length, 2);
      for (const [index, expectedId] of ["multi_known", "multi_unknown"].entries()) {
        const message = toolResultMessages[index];
        const toolResult = message.content.find((block) => block.type === "tool_result");
        assert.equal(toolResult.tool_use_id, expectedId);
        assert.equal(toolResult.content, receiptById.get(expectedId));
        // Anthropic 协议：指南作为 text 块追加在承载 tool_result 的用户消息末尾。
        const guideBlock = message.content.at(-1);
        assert.equal(guideBlock.type, "text");
        assert.ok(guideBlock.text.includes(TAIL_GUIDE_PREFIX));
        assert.equal(guides[index].index, prepared.messages.indexOf(message));
        assert.equal(message.content.indexOf(guideBlock) > message.content.indexOf(toolResult), true);
      }
    }
  }
  // 旧客户端（不带 x-ide-tools）仍按 92 项目录缺省；本组不改目录内容。
  const legacyPrepared = prepareViaGateway([
    { key: "legacy", wire: "chat", body: { model: "fixture", messages: [{ role: "user", content: "legacy" }] }, headers: {} },
  ]).legacy;
  assert.equal(legacyPrepared.tools.length, 92);
  assertCatalogSchema(legacyPrepared, "legacy");
  assert.ok(legacyPrepared.tools.some((tool) => tool.name === "load_guide"));
});

// 单独转到下一轮。混入同名成功调用只看回执，会掩盖网关已偷偷附加的指南。
for (const id of ["reasoning", "ai63_missing"]) {
  test(`AI63 rejected single load_guide never reaches the tail (${id})`, async (t) => {
    const { requests, result, dispatchCalls } = await runScenario(t, {
      turns: [[["rejected", "load_guide", { id, extra: "unused" }]], { text: "完成" }],
    });
    assert.equal(requests.length, 2);
    assert.equal(result.receipts[0].status, "denied");
    assert.equal(dispatchCalls.length, 0);
    const request = requests[1];
    const prepared = prepareThreeWires(request.body, request);
    const counts = Object.fromEntries(Object.entries(prepared).map(([wire, value]) =>
      [wire, guideMessages(value).length]));
    assert.deepEqual(counts, { chat: 0, responses: 0, anthropic: 0 });
    const assistant = request.body.messages.find((item) => item.tool_calls);
    assert.deepEqual(assistant.tool_calls, [{
      id: "rejected", type: "function", function: { name: "load_guide", arguments: "{}" },
    }]);
    const tool = request.body.messages.find((item) => item.role === "tool");
    assert.deepEqual(tool, {
      role: "tool", name: "load_guide", tool_call_id: "rejected", content: result.receipts[0].content,
    });
    assert.ok(prepared.chat.messages.some((item) => item.tool_call_id === "rejected" && item.content === tool.content));
    assert.ok(prepared.responses.messages.some((item) => item.call_id === "rejected" && item.output === tool.content));
    assert.ok(prepared.anthropic.messages.some((item) => Array.isArray(item.content) &&
      item.content.some((block) => block.tool_use_id === "rejected" && block.content === tool.content)));
  });
}

test("AI63 denied guide does not consume the first successful delivery across rounds", async (t) => {
  const { result, requests } = await runScenario(t, {
    turns: [
      [["bad", "load_guide", { guide: "reasoning" }]],
      [["good", "load_guide", { id: "reasoning" }]],
      [["again", "load_guide", { id: "reasoning" }], ["extra", "load_guide", { id: "missing", path: "x" }]],
      { text: "完成" },
    ],
  });
  assert.deepEqual(result.receipts.map((r) => r.status), ["denied", "executed", "executed", "denied"]);
  const request = requests[3];
  for (const [wire, prepared] of Object.entries(prepareThreeWires(request.body, request))) {
    const guides = guideMessages(prepared);
    assert.equal(guides.length, 1, wire);
    assert.equal(guides[0].text.split(REASONING_MARKER).length - 1, 1);
    assert.doesNotMatch(guides[0].text, /没有名为/);
    const anchor = prepared.messages[guides[0].index - (wire === "anthropic" ? 0 : 1)];
    assert.equal(anchor.tool_call_id ?? anchor.call_id ?? anchor.content[0].tool_use_id, "good", wire);
  }
});

test("AI63 explicit dispatch acceptance required even with valid arguments and identical text", async (t) => {
  const replies = [
    { status: "failed", ok: false, attempted: true },
    { status: "cancelled", cancelled: true, attempted: true },
    { status: "executed", ok: true, attempted: false },
    { ok: true },
    {},
  ];
  const { result, requests, dispatchCalls } = await runScenario(t, {
    turns: [replies.map((_, i) => [`attempt-${i}`, "load_guide", { id: i ? "reasoning" : "missing" }])],
    dispatch: async () => ({ content: "opaque", ...replies.shift() }),
  });
  assert.equal(dispatchCalls.length, 5);
  assert.deepEqual(result.receipts.map((r) => r.status), ["failed", "cancelled", "failed", "failed", "failed"]);
  for (const value of Object.values(prepareThreeWires(requests[1].body, requests[1]))) {
    assert.deepEqual(guideMessages(value), []);
  }
});

test("AI63 pair by unique call id within the same turn and keep local history intact", () => {
  const name = "load_guide";
  const call = { id: "shared", name, args: { id: "reasoning" } };
  const assistant = { role: "assistant", content: "", calls: [call] };
  const receipt = { operationId: call.id, toolName: name, ok: true, attempted: true, status: "executed", content: "opaque" };
  const tool = { role: "tool", toolCallId: call.id, toolName: name, receipt };
  for (const history of [
    [assistant],
    [assistant, { ...tool, toolCallId: "other" }],
    [assistant, { ...tool, toolName: "read_file" }],
    [assistant, { ...tool, receipt: { ...receipt, operationId: "other" } }],
    [assistant, { ...tool, receipt: { ...receipt, status: "denied" } }],
    [assistant, tool, tool],
    [{ ...assistant, calls: [call, call] }, tool],
    [assistant, { role: "user", content: "new turn" }, tool],
  ]) {
    const original = structuredClone(history);
    const messages = formatToolLoopMessages(history);
    assert.ok(messages[0].tool_calls.every((c) => c.function.arguments === "{}"));
    assert.deepEqual(history, original);
  }
  const messages = formatToolLoopMessages([assistant, assistant, tool]);
  assert.equal(messages[0].tool_calls[0].function.arguments, "{}");
  assert.deepEqual(JSON.parse(messages[1].tool_calls[0].function.arguments), call.args);
});

test("AI63 legacy aliases and ordinary automatic guides remain independent of Next denial", () => {
  for (const key of ["name", "guide"]) {
    const body = {
      model: "fixture-model",
      messages: [
        { role: "user", content: "fixture" },
        { role: "assistant", content: "", tool_calls: [
          { id: "legacy", type: "function", function: { name: "load_guide", arguments: JSON.stringify({ [key]: "reasoning" }) } },
        ] },
        { role: "tool", tool_call_id: "legacy", content: "opaque" },
        { role: "assistant", content: "", tool_calls: [
          { id: "denied", type: "function", function: { name: "load_guide", arguments: "{}" } },
          { id: "auto", type: "function", function: { name: "git_commit", arguments: "{}" } },
        ] },
        { role: "tool", tool_call_id: "denied", content: "opaque" },
        { role: "tool", tool_call_id: "auto", content: "opaque" },
      ],
    };
    for (const [wire, value] of Object.entries(prepareThreeWires(body, { headers: { "x-ide-mode": "agent" } }))) {
      const guides = guideMessages(value);
      assert.equal(guides.length, 2, wire);
      assert.ok(guides[0].text.includes(REASONING_MARKER));
      assert.match(guides[1].text, /# Git workflow/);
      assert.doesNotMatch(guides[1].text, /没有名为/);
    }
  }
});
