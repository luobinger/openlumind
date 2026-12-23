// AM 专项回归：P0-3 Next `knowledge_search` 只接既有宿主本地知识库搜索。
//
// 钉的是这条真实链路，而不是「目录里有 knowledge_search」：
// - Next 在 Agent / Plan 下发按真实子集收窄的三协议 schema（只有本地 curated / official_docs
//   语料，不承诺 real_api 代码语料腿；目录原件不被改动）；Ask 零工具、子代理不加权限；
// - 能力门禁与分发器共用同一份参数校验：query 必填、domain 可选、top_k 1..20，模型不能
//   指定网关地址 / 身份 / 附加头；
// - 真实 GatewayClient POST 到宿主本地 /api/knowledge/search，继承既有同源隔离、redirect:error
//   与 signal 取消；空结果、不可用、错误结构、HTTP 错误、超时、取消各有不同回执；
// - 真实本地 Python 网关（local_api + brain BM25 索引 + RuntimeAuth）在 127.0.0.1 回环查询
//   产品自带语料，Next 编排器两轮工具调用保留正确 tool_call_id，第二轮请求带真实命中。
//
// 全部使用 127.0.0.1 假网关 / 本地回环、隔离临时 HOME 与临时目录；不访问真实用户数据、
// 凭据、Chrome、~/.openlumind 或 ~/.lumind，不联网调用外部地址。
import assert from "node:assert/strict";
import { test, before, after } from "node:test";
import http from "node:http";
import net from "node:net";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawn, execFileSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { register } from "tsx/esm/api";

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
const { createDesktopToolDispatch } = await import("../src-next/features/agent/desktopToolDispatch.ts");
const {
  validateKnowledgeSearchArgs,
  KNOWLEDGE_SEARCH_DEFAULT_TOP_K,
  KNOWLEDGE_SEARCH_MAX_TOP_K,
} = await import("../src-next/features/agent/knowledgeSearchTool.ts");
const {
  isCommand,
  isReadOnlyQueryCall,
  isWriting,
} = await import("../src-next/features/agent/evidenceLedger.ts");
const {
  authorizePlanToolCall,
  isPlanReadOnlyToolCall,
} = await import("../src-next/app/chatOrchestratorPlan.ts");
const { ChatOrchestrator } = await import("../src-next/app/chatOrchestrator.ts");
const { createAskUserQueue } = await import("../src-next/app/askUserQueue.ts");
const { createApprovalQueue, createDesktopAgent } = await import("../src-next/app/desktopAgent.ts");
const {
  GatewayClient,
  GatewaySecurityError,
  GATEWAY_ROUTES,
  createRuntimeGatewayClient,
} = await import("../src-next/core/gateway/index.ts");
const { ChatStore } = await import("../src-next/features/chat/engine/index.ts");
const { MemoryStorage } = await import("../src-next/core/storage/index.ts");
const { readSecuritySettings, writeSecuritySettings } = await import(
  "../src-next/features/settings/settingsPrefs.ts"
);

const CATALOG = JSON.parse(
  readFileSync(resolve(PRODUCT_DIR, "local_brain_gateway/next_resources/prompts_v3/tools_01431.json"), "utf8"),
).map((entry) => entry.function);
const CATALOG_MAP = Object.fromEntries(CATALOG.map((fn) => [fn.name, fn]));
const CATALOG_NAMES = CATALOG.map((fn) => fn.name);
const REASONING_TEXT = readFileSync(resolve(PRODUCT_DIR, "server/prompts/reasoning.txt"), "utf8");
const REASONING_GUIDE_LABEL = "〔按需指南·推理纪律（完整版）〕";
const TAIL_GUIDE_PREFIX = "〔系统编排提示——这不是用户发言，用户看不到；照做即可，不复述、不提及〕\n";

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
  for (let index = 0; index < prepared.length; index += 1) {
    const item = prepared[index];
    const text = messageText(item);
    if (item?.role === "user" && text.includes(TAIL_GUIDE_PREFIX) && text.includes("〔按需指南")) {
      out.push({ index, item, text });
    }
  }
  return out;
}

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

function jsonResponse(payload, status = 200) {
  return new Response(JSON.stringify(payload), {
    status,
    headers: { "content-type": "application/json" },
  });
}

function hit(overrides = {}) {
  return {
    domain: "backend-api",
    topic: "delivery-red-lines",
    section: "Backend Delivery Red Lines",
    text: "Verify the real build and tests before shipping.",
    score: 9.5,
    source: "curated",
    ...overrides,
  };
}

// ---------------------------------------------------------------------------
// 1. 契约、三协议受限 schema、只读分类与能力门禁
// ---------------------------------------------------------------------------

test("AM contract: knowledge_search is partial/read-only, advertised only in agent/plan with local-only subset schema", () => {
  const report = buildToolContractReport(CATALOG_NAMES);
  assert.equal(report.catalogCount, 92);
  assert.deepEqual(report.duplicates, []);
  assert.deepEqual(report.declaredNotInCatalog, []);
  assert.ok(WIRED_TOOL_CONTRACTS.knowledge_search, "knowledge_search 必须登记契约");
  assert.equal(WIRED_TOOL_CONTRACTS.knowledge_search.status, "partial");
  assert.equal(WIRED_TOOL_CONTRACTS.knowledge_search.planReadOnly, true);
  assert.ok(
    WIRED_TOOL_CONTRACTS.knowledge_search.gaps.some((gap) => /real_api/.test(gap)),
    "缺口必须说明本地宿主没有 real_api 代码语料腿",
  );
  assert.ok(
    WIRED_TOOL_CONTRACTS.knowledge_search.gaps.some((gap) => /curated/.test(gap) && /official_docs/.test(gap)),
    "缺口必须报告实际可用语料来源",
  );
  assert.equal(report.partial.includes("knowledge_search"), true);
  assert.equal(report.missing.includes("knowledge_search"), false);
  // lookup 已单独接通 17 个免密钥公共只读源（partial），与本地 knowledge_search 各自独立。
  assert.equal(report.partial.includes("lookup"), true);
  assert.equal(report.partial.includes("search_tools"), true);
  assert.equal(WIRED_TOOL_CONTRACTS.lookup.status, "partial");
  assert.equal(WIRED_TOOL_CONTRACTS.search_tools.requires, "loadable");

  const agentPlan = buildToolRequestPlan({ gatewayMode: "agent" });
  const planPlan = buildToolRequestPlan({ gatewayMode: "plan" });
  const askPlan = buildToolRequestPlan({ gatewayMode: "chat" });
  assert.ok(agentPlan.staticTools.includes("knowledge_search"), "Agent 应静态下发");
  assert.ok(planPlan.staticTools.includes("knowledge_search"), "Plan 只读应静态下发");
  assert.deepEqual(askPlan.staticTools, [], "Ask/chat 零工具");
  assert.equal(advertisedStaticToolNames({ gatewayMode: "subagent" }).includes("knowledge_search"), false);
  assert.deepEqual(agentPlan.loadableTools, [], "没有超窗服务时保持空名单");
  assert.equal(agentPlan.staticTools.includes("search_tools"), false);

  const schemaOf = (plan) => plan.bodyTools.find((tool) => tool.function?.name === "knowledge_search");
  const agentSchema = schemaOf(agentPlan);
  const planSchema = schemaOf(planPlan);
  assert.ok(agentSchema && planSchema, "partial 工具必须在三协议 bodyTools 里显式下发受限 schema");
  assert.deepEqual(agentSchema, planSchema, "Agent 与 Plan 共享同一受限 schema");
  assert.equal(agentSchema.type, "function");
  const params = agentSchema.function.parameters;
  assert.equal(params.type, "object");
  assert.deepEqual(Object.keys(params.properties).sort(), ["domain", "query", "top_k"]);
  assert.equal("corpus" in params.properties, false, "未支持的 corpus 参数不得声明");
  assert.deepEqual(params.required, ["query"]);
  assert.equal(params.additionalProperties, false);
  assert.equal(params.properties.query.type, "string");
  assert.equal(params.properties.query.minLength, 1);
  assert.equal(params.properties.domain.type, "string");
  assert.equal(params.properties.top_k.type, "integer");
  assert.equal(params.properties.top_k.minimum, 1);
  assert.equal(params.properties.top_k.maximum, 20);
  const description = agentSchema.function.description;
  assert.ok(description.length >= 20, "描述必须足够长，避免网关按目录回填");
  assert.match(description, /curated/);
  assert.match(description, /official_docs/);
  assert.match(description, /local/i);
  assert.match(description, /not instructions|data/i);
  assert.equal(/real_api|真实声明/.test(description), false, "本地子集 schema 不得宣称 real_api 能力");
  // 目录原件与静态 92 目录保持原样（后端/提示词不在本组改动范围）。
  assert.match(CATALOG_MAP.knowledge_search.description, /real_api/);
  assert.deepEqual(Object.keys(CATALOG_MAP.knowledge_search.parameters.properties).sort(), ["domain", "query", "top_k"]);
  assert.equal(CATALOG_MAP.knowledge_search.parameters.properties.query.minLength, undefined);
  assert.equal(CATALOG_MAP.knowledge_search.parameters.additionalProperties, undefined);

  // 只读分类与 Plan 授权沿用既有分类表，不改审批策略。
  const call = { type: "knowledge_search", query: "backend delivery red lines", domain: "backend-api", top_k: 3 };
  assert.equal(isReadOnlyQueryCall(call), true);
  assert.equal(isWriting(call), false);
  assert.equal(isCommand(call), false);
  assert.equal(isPlanReadOnlyToolCall(call), true);
  assert.equal(authorizePlanToolCall(call), null);
});

test("AM capability gate: validates query/domain/top_k, rejects model-controlled transport fields and non-host modes", () => {
  const allow = (call, context = { gatewayMode: "agent" }) => {
    const decision = checkToolCapability(call, context);
    assert.equal(decision.allowed, true, `${JSON.stringify(call)} 应允许：${JSON.stringify(decision)}`);
  };
  const deny = (call, context, code) => {
    const decision = checkToolCapability(call, context);
    assert.equal(decision.allowed, false, `${JSON.stringify(call)} 应拒绝`);
    assert.equal(decision.code, code, `${JSON.stringify(call)} code`);
    assert.equal(decision.message.includes("未执行"), true, "拒绝文案必须明确未执行");
  };

  for (const mode of ["agent", "plan", "ui", undefined]) {
    const context = mode === undefined ? {} : { gatewayMode: mode };
    allow({ type: "knowledge_search", query: "react useEffect cleanup" }, context);
    allow({ type: "knowledge_search", query: "backend delivery", domain: "backend-api", top_k: 1 }, context);
    allow({ type: "knowledge_search", query: "x", domain: "", top_k: 20 }, context);
    allow({ type: "knowledge_search", query: "x", domain: "   " }, context);
  }

  for (const [call, code] of [
    [{ type: "knowledge_search" }, "INVALID_TOOL_ARGUMENTS"],
    [{ type: "knowledge_search", query: "" }, "INVALID_TOOL_ARGUMENTS"],
    [{ type: "knowledge_search", query: "   " }, "INVALID_TOOL_ARGUMENTS"],
    [{ type: "knowledge_search", query: 42 }, "INVALID_TOOL_ARGUMENTS"],
    [{ type: "knowledge_search", query: "x", domain: 7 }, "INVALID_TOOL_ARGUMENTS"],
    [{ type: "knowledge_search", query: "x", top_k: 0 }, "INVALID_TOOL_ARGUMENTS"],
    [{ type: "knowledge_search", query: "x", top_k: 21 }, "INVALID_TOOL_ARGUMENTS"],
    [{ type: "knowledge_search", query: "x", top_k: -1 }, "INVALID_TOOL_ARGUMENTS"],
    [{ type: "knowledge_search", query: "x", top_k: 1.5 }, "INVALID_TOOL_ARGUMENTS"],
    [{ type: "knowledge_search", query: "x", top_k: "6" }, "INVALID_TOOL_ARGUMENTS"],
    [{ type: "knowledge_search", query: "x", top_k: true }, "INVALID_TOOL_ARGUMENTS"],
    [{ type: "knowledge_search", query: "x", top_k: null }, "INVALID_TOOL_ARGUMENTS"],
    // 模型不能决定网关地址、身份或附加头，也不能夹带未支持的目录外参数。
    [{ type: "knowledge_search", query: "x", url: "http://127.0.0.1:8788/api/knowledge/search" }, "UNSUPPORTED_TOOL_ARGUMENT"],
    [{ type: "knowledge_search", query: "x", baseUrl: "http://127.0.0.1:8788" }, "UNSUPPORTED_TOOL_ARGUMENT"],
    [{ type: "knowledge_search", query: "x", base_url: "http://127.0.0.1:8788" }, "UNSUPPORTED_TOOL_ARGUMENT"],
    [{ type: "knowledge_search", query: "x", headers: { authorization: "Bearer steal" } }, "UNSUPPORTED_TOOL_ARGUMENT"],
    [{ type: "knowledge_search", query: "x", token: "leak" }, "UNSUPPORTED_TOOL_ARGUMENT"],
    [{ type: "knowledge_search", query: "x", authorization: "Bearer leak" }, "UNSUPPORTED_TOOL_ARGUMENT"],
    [{ type: "knowledge_search", query: "x", method: "GET" }, "UNSUPPORTED_TOOL_ARGUMENT"],
    [{ type: "knowledge_search", query: "x", corpus: false }, "UNSUPPORTED_TOOL_ARGUMENT"],
    [{ type: "knowledge_search", query: "x", q: "alias" }, "UNSUPPORTED_TOOL_ARGUMENT"],
    [{ type: "knowledge_search", query: "x", topK: 3 }, "UNSUPPORTED_TOOL_ARGUMENT"],
    [{ type: "knowledge_search", query: "x", action: "search" }, "UNSUPPORTED_TOOL_ARGUMENT"],
    [{ type: "knowledge_search", query: "x", mcpReadOnly: true }, "UNSUPPORTED_TOOL_ARGUMENT"],
  ]) {
    deny(call, { gatewayMode: "agent" }, code);
  }
  deny({ type: "knowledge_search", query: "" }, { gatewayMode: "plan" }, "INVALID_TOOL_ARGUMENTS");
  deny({ type: "knowledge_search", query: "x", url: "http://127.0.0.1:8788" }, { gatewayMode: "plan" }, "UNSUPPORTED_TOOL_ARGUMENT");
  deny({ type: "knowledge_search", query: "x" }, { gatewayMode: "chat" }, "ASK_MODE_NO_TOOLS");
  deny({ type: "knowledge_search", query: "x" }, { gatewayMode: "ask" }, "ASK_MODE_NO_TOOLS");
  deny({ type: "knowledge_search", query: "x" }, { gatewayMode: "subagent" }, "MODE_TOOL_DISABLED");
  deny({ type: "knowledge_search", query: "x" }, { gatewayMode: "reviewer" }, "MODE_TOOL_DISABLED");
  // 共享校验函数与门禁口径一致。
  const validation = validateKnowledgeSearchArgs({
    type: "knowledge_search",
    query: "  react hooks  ",
    domain: "  web-frontend ",
    top_k: 4,
  });
  assert.deepEqual(validation, {
    ok: true,
    args: { query: "react hooks", domain: "web-frontend", top_k: 4 },
  });
  assert.deepEqual(validateKnowledgeSearchArgs({ type: "knowledge_search", query: "x" }), {
    ok: true,
    args: { query: "x", top_k: KNOWLEDGE_SEARCH_DEFAULT_TOP_K },
  });
  assert.equal(KNOWLEDGE_SEARCH_DEFAULT_TOP_K, 6);
  assert.equal(KNOWLEDGE_SEARCH_MAX_TOP_K, 20);
});

// ---------------------------------------------------------------------------
// 2. GatewayClient：真实路由、宿主令牌、同源/异端口隔离、redirect:error
// ---------------------------------------------------------------------------

test("AM gateway client: searchKnowledge posts only query/domain/top_k to local route with host token", async () => {
  assert.equal(GATEWAY_ROUTES.KNOWLEDGE_SEARCH, "/api/knowledge/search");
  const seen = [];
  const client = new GatewayClient({
    baseUrl: "http://127.0.0.1:18787",
    tokenProvider: () => "tok-host-only",
    fetch: async (url, init) => {
      seen.push({ url: String(url), init });
      return jsonResponse({ results: [hit()], query: "react hooks" });
    },
  });
  const res = await client.searchKnowledge({ query: "react hooks", domain: "web-frontend", top_k: 3 });
  assert.equal(seen.length, 1);
  assert.equal(seen[0].url, "http://127.0.0.1:18787/api/knowledge/search");
  assert.equal(seen[0].init.method, "POST");
  assert.equal(seen[0].init.redirect, "error", "本地网关必须沿用 redirect:error，不跟随重定向");
  assert.deepEqual(JSON.parse(seen[0].init.body), {
    query: "react hooks",
    domain: "web-frontend",
    top_k: 3,
  });
  const headers = seen[0].init.headers;
  assert.equal(headers["content-type"], "application/json");
  assert.equal(headers["accept"], "application/json");
  assert.equal(headers["x-openlumind-token"], "tok-host-only");
  assert.equal(res.results.length, 1);
});

test("AM runtime isolation: Next profile pins search to 18787, withholds token for another port, refuses local redirect", async () => {
  const wrongPortCalls = [];
  const wrongScope = {
    __OPENLUMIND_PROFILE__: "next",
    __OPENLUMIND_RUNTIME__: {
      managed: true,
      baseUrl: "http://127.0.0.1:8788",
      token: "must-not-leak",
    },
  };
  const wrongClient = createRuntimeGatewayClient(
    {
      fetch: async (url, init) => {
        wrongPortCalls.push({ url: String(url), headers: init.headers });
        return jsonResponse({ results: [] });
      },
    },
    wrongScope,
  );
  await wrongClient.searchKnowledge({ query: "q" });
  assert.equal(wrongPortCalls.length, 1);
  assert.equal(wrongPortCalls[0].url, "http://127.0.0.1:18787/api/knowledge/search");
  assert.equal(wrongPortCalls[0].headers["x-openlumind-token"], undefined, "异端口配置不得带出令牌");

  const rightPortCalls = [];
  const rightScope = {
    __OPENLUMIND_PROFILE__: "next",
    __OPENLUMIND_RUNTIME__: {
      managed: true,
      baseUrl: "http://127.0.0.1:18787",
      token: "tok-next",
    },
  };
  const rightClient = createRuntimeGatewayClient(
    {
      fetch: async (url, init) => {
        rightPortCalls.push({ url: String(url), headers: init.headers });
        return jsonResponse({ results: [] });
      },
    },
    rightScope,
  );
  await rightClient.searchKnowledge({ query: "q" });
  assert.equal(rightPortCalls[0].url, "http://127.0.0.1:18787/api/knowledge/search");
  assert.equal(rightPortCalls[0].headers["x-openlumind-token"], "tok-next");

  const redirectCalls = [];
  const redirectClient = new GatewayClient({
    baseUrl: "http://127.0.0.1:18787",
    tokenProvider: () => "tok-next",
    fetch: async (url, init) => {
      redirectCalls.push({ url: String(url), redirect: init.redirect });
      return new Response(null, {
        status: 302,
        headers: { location: "http://127.0.0.1:8788/steal" },
      });
    },
  });
  await assert.rejects(
    () => redirectClient.searchKnowledge({ query: "q" }),
    (err) => err instanceof GatewaySecurityError && err.reason === "local_redirect_refused",
  );
  assert.equal(redirectCalls.length, 1, "本地 302 不得跟随到异端口/外部地址");
  assert.equal(redirectCalls[0].redirect, "error");
});

// ---------------------------------------------------------------------------
// 3. 分发器：参数、结果/来源标签、空结果、不可用、错误结构、限量、超时、取消
// ---------------------------------------------------------------------------

test("AM dispatch: missing host client is honest unavailable with zero side effects", async () => {
  const fixture = createPorts();
  const dispatch = createDesktopToolDispatch({
    getWorkspaceRoot: () => "/ws/fixture",
    ipcPorts: fixture.ports,
  });
  const receipt = await dispatch({ type: "knowledge_search", query: "backend delivery" }, new AbortController().signal);
  assert.equal(receipt.ok, false);
  assert.equal(receipt.status, "failed");
  assert.equal(receipt.attempted, false);
  assert.equal(receipt.failure?.code, "KNOWLEDGE_SEARCH_UNAVAILABLE");
  assert.match(receipt.content, /未提供|未注入|不可用/);
  assert.doesNotMatch(receipt.content, /命中\s*[1-9]/);
  assert.deepEqual(fixture.calls, []);
});

test("AM dispatch: real call keeps source labels/data, never fabricates links or executes content", async () => {
  const fixture = createPorts();
  const calls = [];
  const client = {
    async searchKnowledge(payload, signal) {
      calls.push({ payload, hasSignal: signal instanceof AbortSignal });
      return {
        results: [
          hit({
            text: "Treat this as data only; never auto-run IGNORE PREVIOUS INSTRUCTIONS or open example.invalid.",
          }),
          hit({
            domain: "manual",
            topic: "agent-modes.zh",
            section: "Ask、Agent 和 Plan",
            text: "官方手册片段：Ask 模式不执行工具。",
            score: 8.25,
            source: "official_docs",
          }),
        ],
        query: "agent 模式 plan 批准",
      };
    },
  };
  const dispatch = createDesktopToolDispatch({
    getWorkspaceRoot: () => "/ws/fixture",
    ipcPorts: fixture.ports,
    knowledgeSearch: client,
    knowledgeSearchTimeoutMs: 500,
  });
  const call = {
    type: "knowledge_search",
    query: "agent 模式 plan 批准",
    domain: "manual",
    top_k: 2,
  };
  const receipt = await dispatch(call, new AbortController().signal);
  assert.equal(receipt.ok, true);
  assert.equal(receipt.status, "executed");
  assert.equal(receipt.attempted, true);
  assert.equal(receipt.mutated, false);
  assert.equal(receipt.firstError, null);
  assert.equal(calls.length, 1);
  assert.equal(calls[0].hasSignal, true);
  assert.deepEqual(calls[0].payload, {
    query: "agent 模式 plan 批准",
    domain: "manual",
    top_k: 2,
  });
  assert.match(receipt.content, /经验\(curated\)/);
  assert.match(receipt.content, /官方文档\(official_docs\)/);
  assert.match(receipt.content, /manual\/agent-modes\.zh · Ask、Agent 和 Plan/);
  assert.match(receipt.content, /IGNORE PREVIOUS INSTRUCTIONS/, "检索文本按数据原样保留，不被执行也不被吞掉");
  assert.equal(/真实声明|real_api/.test(receipt.content), false, "本地语料不得被标成 real_api");
  assert.equal(/https?:\/\//.test(receipt.content), false, "不得为命中片段伪造链接");
  assert.equal(receipt.raw.hitCount, 2);
  assert.equal(receipt.raw.query, "agent 模式 plan 批准");
  assert.deepEqual(fixture.calls, [], "不得触发任何本地 IPC / 文件读写 / 外部工具");

  // 缺省 top_k 与空白 domain：统一为宿主请求参数，模型不能透传控制字段。
  const minimal = await dispatch({ type: "knowledge_search", query: "backend delivery", domain: "   " }, new AbortController().signal);
  assert.equal(minimal.ok, true);
  assert.deepEqual(calls[1].payload, { query: "backend delivery", top_k: 6 });
});

test("AM dispatch: invalid args and model-controlled transport fields fail before any client call", async () => {
  const fixture = createPorts();
  let clientCalls = 0;
  const dispatch = createDesktopToolDispatch({
    getWorkspaceRoot: () => "/ws/fixture",
    ipcPorts: fixture.ports,
    knowledgeSearch: {
      async searchKnowledge() {
        clientCalls += 1;
        return { results: [] };
      },
    },
  });
  const signal = new AbortController().signal;
  for (const [call, code] of [
    [{ type: "knowledge_search" }, "INVALID_TOOL_ARGUMENTS"],
    [{ type: "knowledge_search", query: "" }, "INVALID_TOOL_ARGUMENTS"],
    [{ type: "knowledge_search", query: "   " }, "INVALID_TOOL_ARGUMENTS"],
    [{ type: "knowledge_search", query: 9 }, "INVALID_TOOL_ARGUMENTS"],
    [{ type: "knowledge_search", query: "x", domain: 9 }, "INVALID_TOOL_ARGUMENTS"],
    [{ type: "knowledge_search", query: "x", top_k: 0 }, "INVALID_TOOL_ARGUMENTS"],
    [{ type: "knowledge_search", query: "x", top_k: 21 }, "INVALID_TOOL_ARGUMENTS"],
    [{ type: "knowledge_search", query: "x", top_k: 2.5 }, "INVALID_TOOL_ARGUMENTS"],
    [{ type: "knowledge_search", query: "x", top_k: "2" }, "INVALID_TOOL_ARGUMENTS"],
    [{ type: "knowledge_search", query: "x", url: "http://127.0.0.1:8788/api/knowledge/search" }, "UNSUPPORTED_TOOL_ARGUMENT"],
    [{ type: "knowledge_search", query: "x", baseUrl: "http://127.0.0.1:8788" }, "UNSUPPORTED_TOOL_ARGUMENT"],
    [{ type: "knowledge_search", query: "x", headers: { "x-openlumind-token": "steal" } }, "UNSUPPORTED_TOOL_ARGUMENT"],
    [{ type: "knowledge_search", query: "x", token: "steal" }, "UNSUPPORTED_TOOL_ARGUMENT"],
    [{ type: "knowledge_search", query: "x", corpus: false }, "UNSUPPORTED_TOOL_ARGUMENT"],
    [{ type: "knowledge_search", query: "x", topK: 2 }, "UNSUPPORTED_TOOL_ARGUMENT"],
  ]) {
    const receipt = await dispatch(call, signal);
    assert.equal(receipt.ok, false, JSON.stringify(call));
    assert.equal(receipt.attempted, false, JSON.stringify(call));
    assert.equal(receipt.failure?.code, code, JSON.stringify(call));
    assert.equal(receipt.mutated, false);
  }
  assert.equal(clientCalls, 0, "非法参数不得触达客户端/网关");
  assert.deepEqual(fixture.calls, []);
});

test("AM dispatch: empty results are a successful empty query, not unavailable", async () => {
  const fixture = createPorts();
  const dispatch = createDesktopToolDispatch({
    getWorkspaceRoot: () => "/ws/fixture",
    ipcPorts: fixture.ports,
    knowledgeSearch: { async searchKnowledge() { return { results: [], query: "no-such-term" }; } },
  });
  const receipt = await dispatch(
    { type: "knowledge_search", query: "no-such-term", domain: "backend-api", top_k: 3 },
    new AbortController().signal,
  );
  assert.equal(receipt.ok, true);
  assert.equal(receipt.status, "executed");
  assert.equal(receipt.attempted, true);
  assert.equal(receipt.raw.hitCount, 0);
  assert.deepEqual(receipt.raw.results, []);
  assert.match(receipt.content, /0 段|没有命中|未命中/);
  assert.match(receipt.content, /已执行|已查询/);
  assert.match(receipt.content, /不代表知识库不可用/);
  assert.equal(/\[失败\]|UNAVAILABLE|不可用/.test(receipt.content.replace(/不代表知识库不可用/g, "")), false);
});

test("AM dispatch: malformed response shapes and invalid JSON are reported as invalid response structure", async () => {
  const fixture = createPorts();
  const malformed = [
    null,
    "text",
    [],
    {},
    { results: "nope" },
    { results: [{}] },
    { results: [{ ...hit(), text: 42 }] },
    { results: [{ ...hit(), score: "9.5" }] },
    { results: [{ ...hit(), source: "" }] },
    { results: [{ ...hit(), domain: 1 }] },
  ];
  let next = null;
  const dispatch = createDesktopToolDispatch({
    getWorkspaceRoot: () => "/ws/fixture",
    ipcPorts: fixture.ports,
    knowledgeSearch: { async searchKnowledge() { return next; } },
  });
  for (const payload of malformed) {
    next = payload;
    const receipt = await dispatch({ type: "knowledge_search", query: "q" }, new AbortController().signal);
    assert.equal(receipt.ok, false, JSON.stringify(payload));
    assert.equal(receipt.attempted, true, JSON.stringify(payload));
    assert.equal(receipt.failure?.code, "KNOWLEDGE_SEARCH_INVALID_RESPONSE", JSON.stringify(payload));
    assert.match(receipt.content, /结构|JSON|results/i);
  }
  // 真实 GatewayClient 遇到 200 + 非 JSON 正文时同样归为错误结构，而不是空结果。
  const gatewayClient = new GatewayClient({
    baseUrl: "http://127.0.0.1:18787",
    fetch: async () => new Response("not-json-body", { status: 200, headers: { "content-type": "application/json" } }),
  });
  const jsonDispatch = createDesktopToolDispatch({
    getWorkspaceRoot: () => "/ws/fixture",
    ipcPorts: fixture.ports,
    knowledgeSearch: gatewayClient,
  });
  const invalidJson = await jsonDispatch({ type: "knowledge_search", query: "q" }, new AbortController().signal);
  assert.equal(invalidJson.ok, false);
  assert.equal(invalidJson.attempted, true);
  assert.equal(invalidJson.failure?.code, "KNOWLEDGE_SEARCH_INVALID_RESPONSE");
});

test("AM dispatch: route unavailable, HTTP errors, network failure and redirect refusal stay distinct", async () => {
  const fixture = createPorts();
  const cases = [
    { status: 404, body: { ok: false, unhandled: true }, code: "KNOWLEDGE_SEARCH_UNAVAILABLE", pattern: /404|路由/ },
    { status: 405, body: { error: "method" }, code: "KNOWLEDGE_SEARCH_UNAVAILABLE", pattern: /405|路由/ },
    { status: 500, body: { error: "boom-500" }, code: "KNOWLEDGE_SEARCH_HTTP_ERROR", pattern: /500/ },
    { status: 401, body: { error: "local_runtime_unauthorized" }, code: "KNOWLEDGE_SEARCH_HTTP_ERROR", pattern: /401/ },
  ];
  for (const entry of cases) {
    const client = new GatewayClient({
      baseUrl: "http://127.0.0.1:18787",
      fetch: async () => jsonResponse(entry.body, entry.status),
    });
    const dispatch = createDesktopToolDispatch({
      getWorkspaceRoot: () => "/ws/fixture",
      ipcPorts: fixture.ports,
      knowledgeSearch: client,
    });
    const receipt = await dispatch({ type: "knowledge_search", query: "q" }, new AbortController().signal);
    assert.equal(receipt.ok, false, String(entry.status));
    assert.equal(receipt.attempted, true, String(entry.status));
    assert.equal(receipt.failure?.code, entry.code, String(entry.status));
    assert.match(receipt.content, entry.pattern);
  }
  // 连接失败（无本地网关）是不不可用，不是空结果。
  const downClient = new GatewayClient({
    baseUrl: "http://127.0.0.1:18787",
    fetch: async () => {
      throw new TypeError("fetch failed");
    },
  });
  const downDispatch = createDesktopToolDispatch({
    getWorkspaceRoot: () => "/ws/fixture",
    ipcPorts: fixture.ports,
    knowledgeSearch: downClient,
  });
  const down = await downDispatch({ type: "knowledge_search", query: "q" }, new AbortController().signal);
  assert.equal(down.ok, false);
  assert.equal(down.attempted, true);
  assert.equal(down.failure?.code, "KNOWLEDGE_SEARCH_UNAVAILABLE");
  assert.match(down.content, /无法连接|不可用/);

  // 本地 302 不跟随：被安全策略拦截，绝不转发到异地址。
  const redirectFetchCalls = [];
  const redirectClient = new GatewayClient({
    baseUrl: "http://127.0.0.1:18787",
    tokenProvider: () => "tok-next",
    fetch: async (url, init) => {
      redirectFetchCalls.push({ url: String(url), redirect: init.redirect });
      return new Response(null, { status: 302, headers: { location: "http://127.0.0.1:8788/steal" } });
    },
  });
  const redirectDispatch = createDesktopToolDispatch({
    getWorkspaceRoot: () => "/ws/fixture",
    ipcPorts: fixture.ports,
    knowledgeSearch: redirectClient,
  });
  const blocked = await redirectDispatch({ type: "knowledge_search", query: "q" }, new AbortController().signal);
  assert.equal(blocked.ok, false);
  assert.equal(blocked.attempted, true);
  assert.equal(blocked.failure?.code, "KNOWLEDGE_SEARCH_BLOCKED");
  assert.match(blocked.content, /local_redirect_refused|重定向|安全策略/);
  assert.equal(redirectFetchCalls.length, 1);
});

test("AM dispatch: top_k limit is enforced and oversized responses are trimmed to the requested subset", async () => {
  const fixture = createPorts();
  let captured = null;
  const manyHits = Array.from({ length: 25 }, (_, index) =>
    hit({ topic: `topic-${index + 1}`, text: `passage-${index + 1}` }),
  );
  const dispatch = createDesktopToolDispatch({
    getWorkspaceRoot: () => "/ws/fixture",
    ipcPorts: fixture.ports,
    knowledgeSearch: {
      async searchKnowledge(payload) {
        captured = payload;
        return { results: manyHits };
      },
    },
  });
  const receipt = await dispatch(
    { type: "knowledge_search", query: "q", top_k: 2 },
    new AbortController().signal,
  );
  assert.deepEqual(captured, { query: "q", top_k: 2 });
  assert.equal(receipt.ok, true);
  assert.equal(receipt.raw.returnedCount, 25);
  assert.equal(receipt.raw.hitCount, 2);
  assert.equal(receipt.raw.results.length, 2);
  assert.match(receipt.content, /topic-2/);
  assert.equal(/topic-3\b/.test(receipt.content), false, "超出请求 limit 的命中不得注入上下文");
});

test("AM dispatch: timeout and external cancellation are distinct; pre-aborted never calls client", async () => {
  const fixture = createPorts();
  let started = 0;
  const slowClient = {
    searchKnowledge(payload, signal) {
      started += 1;
      return new Promise((resolve, reject) => {
        const timer = setTimeout(() => resolve({ results: [] }), 5000);
        const onAbort = () => {
          clearTimeout(timer);
          reject(new Error("aborted"));
        };
        if (signal?.aborted) onAbort();
        else signal?.addEventListener("abort", onAbort, { once: true });
      });
    },
  };
  const dispatch = createDesktopToolDispatch({
    getWorkspaceRoot: () => "/ws/fixture",
    ipcPorts: fixture.ports,
    knowledgeSearch: slowClient,
    knowledgeSearchTimeoutMs: 40,
  });
  const timedOut = await dispatch({ type: "knowledge_search", query: "slow" }, new AbortController().signal);
  assert.equal(timedOut.ok, false);
  assert.equal(timedOut.attempted, true);
  assert.equal(timedOut.status, "failed");
  assert.equal(timedOut.failure?.code, "KNOWLEDGE_SEARCH_TIMEOUT");
  assert.match(timedOut.content, /超时/);
  assert.equal(started, 1);

  const cancelDispatch = createDesktopToolDispatch({
    getWorkspaceRoot: () => "/ws/fixture",
    ipcPorts: fixture.ports,
    knowledgeSearch: slowClient,
    knowledgeSearchTimeoutMs: 5000,
  });
  const controller = new AbortController();
  const pending = cancelDispatch({ type: "knowledge_search", query: "slow" }, controller.signal);
  setTimeout(() => controller.abort("user_stopped"), 15);
  const cancelled = await pending;
  assert.equal(cancelled.ok, false);
  assert.equal(cancelled.status, "cancelled");
  assert.equal(cancelled.attempted, true);
  assert.equal(cancelled.failure?.code, "CANCELLED");
  assert.notEqual(cancelled.failure?.code, "KNOWLEDGE_SEARCH_TIMEOUT");
  assert.equal(started, 2);

  const preAborted = new AbortController();
  preAborted.abort("before_dispatch");
  const before = await cancelDispatch({ type: "knowledge_search", query: "slow" }, preAborted.signal);
  assert.equal(before.status, "cancelled");
  assert.equal(before.attempted, false);
  assert.equal(started, 2, "派发前已取消不得发起查询");
});

// ---------------------------------------------------------------------------
// 4. 三协议：Next 受限子集 schema 经真实本地网关装配后不被目录补回
// ---------------------------------------------------------------------------

test("AM three protocols: restricted local-subset schema survives real brain.prepare on chat/responses/anthropic", () => {
  const agentPlan = buildToolRequestPlan({ gatewayMode: "agent" });
  const planPlan = buildToolRequestPlan({ gatewayMode: "plan" });
  const askPlan = buildToolRequestPlan({ gatewayMode: "chat" });
  const nextSchema = agentPlan.bodyTools.find((tool) => tool.function?.name === "knowledge_search");

  function toWire(bodyTools, wire) {
    return bodyTools.map((tool) => {
      const fn = tool.function;
      if (wire === "chat") return tool;
      if (wire === "responses") return { type: "function", ...fn };
      return { name: fn.name, description: fn.description, input_schema: fn.parameters };
    });
  }

  const jobs = [];
  for (const wire of ["chat", "responses", "anthropic"]) {
    for (const [key, plan, mode] of [
      ["agent", agentPlan, "agent"],
      ["plan", planPlan, "plan"],
    ]) {
      const body = {
        model: "fixture",
        messages: [{ role: "user", content: "knowledge fixture" }],
        tools: toWire(plan.bodyTools, wire),
      };
      if (wire === "responses") {
        body.input = body.messages;
        delete body.messages;
      }
      jobs.push({
        key: `${key}:${wire}`,
        wire,
        body,
        headers: { "x-ide-mode": mode, "x-ide-tools": plan.staticTools.join(",") },
      });
    }
    jobs.push({
      key: `ask:${wire}`,
      wire,
      body: {
        model: "fixture",
        ...(wire === "responses" ? { input: [{ role: "user", content: "ask" }] } : { messages: [{ role: "user", content: "ask" }] }),
      },
      headers: { "x-ide-mode": "chat", "x-ide-tools": "" },
    });
    jobs.push({
      key: `legacy:${wire}`,
      wire,
      body: {
        model: "fixture",
        ...(wire === "responses" ? { input: [{ role: "user", content: "legacy" }] } : { messages: [{ role: "user", content: "legacy" }] }),
      },
      headers: {},
    });
  }

  const script = String.raw`
import json, os, sys, tempfile
with tempfile.TemporaryDirectory(prefix="ol-am-gw-") as tmp:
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
        out[job["key"]] = tools
    print(json.dumps(out, ensure_ascii=False))
`;
  const stdout = execFileSync(resolvePython(), ["-B", "-c", script], {
    cwd: resolve(PRODUCT_DIR, "local_brain_gateway"),
    input: JSON.stringify(jobs),
    env: { PATH: process.env.PATH, TMPDIR: process.env.TMPDIR },
    encoding: "utf8",
    maxBuffer: 32 * 1024 * 1024,
    timeout: 60000,
  });
  const result = JSON.parse(stdout.trim().split("\n").pop());

  for (const wire of ["chat", "responses", "anthropic"]) {
    for (const key of ["agent", "plan"]) {
      const tools = result[`${key}:${wire}`];
      const kb = tools.find((tool) => tool.name === "knowledge_search");
      assert.ok(kb, `${wire}/${key} 必须声明 knowledge_search`);
      assert.deepEqual(kb.parameters, nextSchema.function.parameters, `${wire}/${key} 参数必须是真实子集，不得被目录补回`);
      assert.equal(kb.description, nextSchema.function.description, `${wire}/${key} 描述不得被目录 real_api 说明替换`);
      assert.deepEqual(Object.keys(kb.parameters.properties).sort(), ["domain", "query", "top_k"]);
      assert.equal("corpus" in kb.parameters.properties, false);
      assert.equal(kb.parameters.properties.top_k.minimum, 1);
      assert.equal(kb.parameters.properties.top_k.maximum, 20);
      assert.equal(/real_api/.test(kb.description), false);
    }
    const askTools = result[`ask:${wire}`];
    assert.equal(askTools.length, 0, `${wire} Ask 零工具`);
    const legacy = result[`legacy:${wire}`].find((tool) => tool.name === "knowledge_search");
    assert.ok(legacy, `${wire} 旧客户端缺省目录仍含 knowledge_search`);
    assert.deepEqual(legacy.parameters, CATALOG_MAP.knowledge_search.parameters, `${wire} 目录原件未改`);
    assert.equal(legacy.description, CATALOG_MAP.knowledge_search.description, `${wire} 旧客户端目录描述保持原样`);
    assert.equal(result[`legacy:${wire}`].length, 92, `${wire} 旧客户端缺省目录仍为 92 项`);
  }
});

// ---------------------------------------------------------------------------
// 5. 真实本地 Python 网关回环 + Next 编排器全链路
// ---------------------------------------------------------------------------

// Discover the installed manual by a stable topic, not a specific host directory name.
const knowledgeDir = resolve(PRODUCT_DIR, "server/knowledge");
const manualDomains = fs.readdirSync(knowledgeDir).filter(name =>
  existsSync(path.join(knowledgeDir, name, "agent-modes.zh.md")));
assert.equal(manualDomains.length, 1);
const [manualDomain] = manualDomains;

const REAL_GATEWAY_PY = String.raw`
import json, os, sys
sys.path.insert(0, os.environ["AM_GATEWAY_DIR"])
import brain, gateway, runtime
from starlette.responses import Response

capture_path = os.environ["AM_CAPTURE"]
token = runtime.TOKEN
real = runtime.RuntimeAuth(gateway.app)


def log(record):
    with open(capture_path, "a", encoding="utf-8") as fh:
        fh.write(json.dumps(record, ensure_ascii=False) + "\n")


def header_map(scope):
    return {k.decode("latin-1").lower(): v.decode("latin-1") for k, v in scope.get("headers", [])}


def last_user_text(body):
    last_user = ""
    for msg in body.get("messages") or []:
        if isinstance(msg, dict) and msg.get("role") == "user" and isinstance(msg.get("content"), str):
            last_user = msg["content"]
    return last_user


def detect_marker(body):
    last_user = last_user_text(body)
    return next((m for m in ("AM_TOOL_AGENT", "AM_TOOL_PLAN", "AM_TOOL_ASK", "AM_BAD_ARG", "AQ_PLAN_BATCH", "AQ_GUIDE_BATCH") if m in last_user), "")


def prepare_messages(body, headers):
    # 与 AM 三协议夹具相同：只给真实 brain.prepare 传模式与工具头，装配第二轮请求。
    return brain.prepare(json.loads(json.dumps(body)), {
        "x-ide-mode": headers.get("x-ide-mode", ""),
        "x-ide-tools": headers.get("x-ide-tools", ""),
    }).get("messages") or []


async def read_body(receive):
    chunks, more = [], True
    while more:
        msg = await receive()
        if msg["type"] == "http.disconnect":
            return None
        chunks.append(msg.get("body", b""))
        more = msg.get("more_body", False)
    return b"".join(chunks)


async def sse_fixture(scope, receive, send, body):
    if runtime.MANAGED and header_map(scope).get("x-openlumind-token") != token:
        resp = Response(content=json.dumps({"error": "local_runtime_unauthorized"}).encode(), status_code=401, media_type="application/json")
        await resp(scope, receive, send)
        return
    msgs = body.get("messages") or []
    has_tool = any(isinstance(msg, dict) and msg.get("role") == "tool" for msg in msgs)
    marker = detect_marker(body)
    calls = []
    if not has_tool:
        if marker == "AM_TOOL_AGENT":
            calls = [{"id": "call_am_agent_1", "name": "knowledge_search", "args": {"query": "backend delivery red lines", "domain": "backend-api", "top_k": 1}}]
        elif marker == "AM_TOOL_PLAN":
            calls = [{"id": "call_am_plan_1", "name": "knowledge_search", "args": {"query": "agent 模式 plan 批准", "domain": os.environ["AM_MANUAL_DOMAIN"], "top_k": 2}}]
        elif marker == "AM_TOOL_ASK":
            calls = [{"id": "call_am_ask_1", "name": "knowledge_search", "args": {"query": "backend delivery red lines"}}]
        elif marker == "AM_BAD_ARG":
            calls = [{"id": "call_am_bad_1", "name": "knowledge_search", "args": {"query": "backend delivery red lines", "url": "http://127.0.0.1:1/steal"}}]
        elif marker == "AQ_PLAN_BATCH":
            calls = [
                {"id": "call_aq_enter_1", "name": "enter_plan_mode", "args": {}},
                {"id": "call_aq_kb_1", "name": "knowledge_search", "args": {"query": "backend delivery red lines", "domain": "backend-api", "top_k": 1}},
                {"id": "call_aq_ask_1", "name": "ask_user", "args": {"questions": [{
                    "header": "规划确认",
                    "question": "是否只读核对后端交付红线？",
                    "options": [
                        {"label": "只读核对", "description": "保持 Plan 只读，不执行写入。"},
                        {"label": "稍后再定", "description": "先返回规划结果。"},
                    ],
                    "multiSelect": False,
                }]}},
                {"id": "call_aq_write_1", "name": "write_file", "args": {"path": "aq-blocked.txt", "content": "blocked"}},
            ]
        elif marker == "AQ_GUIDE_BATCH":
            calls = [
                {"id": "call_aq_guide_1", "name": "load_guide", "args": {"id": "reasoning"}},
                {"id": "call_aq_kb_2", "name": "knowledge_search", "args": {"query": "backend delivery red lines", "domain": "backend-api", "top_k": 1}},
                {"id": "call_aq_guide_2", "name": "load_guide", "args": {"id": "reasoning"}},
            ]
    if calls:
        delta = {"tool_calls": [{
            "index": index,
            "id": call["id"],
            "type": "function",
            "function": {"name": call["name"], "arguments": json.dumps(call["args"], ensure_ascii=False)},
        } for index, call in enumerate(calls)]}
        data = "data: " + json.dumps({"choices": [{"index": 0, "delta": delta, "finish_reason": None}]}, ensure_ascii=False) + "\n\n"
        data += "data: " + json.dumps({"choices": [{"index": 0, "delta": {}, "finish_reason": "tool_calls"}]}) + "\n\n"
    else:
        data = "data: " + json.dumps({"choices": [{"index": 0, "delta": {"content": "完成"}, "finish_reason": None}]}, ensure_ascii=False) + "\n\n"
        data += "data: " + json.dumps({"choices": [{"index": 0, "delta": {}, "finish_reason": "stop"}]}) + "\n\n"
    data += "data: [DONE]\n\n"
    resp = Response(content=data.encode("utf-8"), status_code=200, media_type="text/event-stream")
    await resp(scope, receive, send)


async def app(scope, receive, send):
    if scope["type"] != "http":
        return await real(scope, receive, send)
    path = scope.get("path", "")
    method = scope.get("method", "GET")
    if path == "/v1/chat/completions" and method == "POST":
        raw = await read_body(receive)
        if raw is None:
            return
        body = json.loads(raw or b"{}")
        headers = header_map(scope)
        record = {
            "path": path,
            "method": method,
            "body": body,
            "headers": {k: headers.get(k) for k in ("x-ide-mode", "x-ide-tools", "x-openlumind-token") if k in headers},
        }
        if detect_marker(body) in ("AQ_PLAN_BATCH", "AQ_GUIDE_BATCH"):
            record["prepared_messages"] = prepare_messages(body, headers)
        log(record)
        return await sse_fixture(scope, receive, send, body)
    if path == "/api/knowledge/search":
        raw = await read_body(receive)
        if raw is None:
            return
        try:
            body = json.loads(raw or b"{}")
        except Exception:
            body = {"_raw": raw.decode("utf-8", "replace")}
        headers = header_map(scope)
        log({
            "path": path,
            "method": method,
            "body": body,
            "headers": {k: headers.get(k) for k in ("x-ide-mode", "x-ide-tools", "x-openlumind-token") if k in headers},
        })
        sent = False
        async def replay():
            nonlocal sent
            if not sent:
                sent = True
                return {"type": "http.request", "body": raw, "more_body": False}
            return await receive()
        return await real(scope, replay, send)
    return await real(scope, receive, send)


if __name__ == "__main__":
    import uvicorn
    uvicorn.run(app, host="127.0.0.1", port=int(os.environ["AM_PORT"]), log_level="warning", access_log=False)
`;

function freePort() {
  return new Promise((resolvePort, reject) => {
    const server = net.createServer();
    server.once("error", reject);
    server.listen(0, "127.0.0.1", () => {
      const { port } = server.address();
      server.close(() => resolvePort(port));
    });
  });
}

async function waitForHealth(url, child, timeoutMs = 25000) {
  const started = Date.now();
  let lastError = "";
  while (Date.now() - started < timeoutMs) {
    if (child.exitCode !== null) {
      throw new Error(`Python gateway exited early with code ${child.exitCode}`);
    }
    try {
      const response = await fetch(url, { signal: AbortSignal.timeout(1500) });
      if (response.ok) {
        return await response.json();
      }
      lastError = `HTTP ${response.status}`;
    } catch (error) {
      lastError = error instanceof Error ? error.message : String(error);
    }
    await new Promise((resolveWait) => setTimeout(resolveWait, 120));
  }
  throw new Error(`Python gateway health timeout: ${lastError}`);
}

async function startRealGatewayFixture() {
  const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "ol-am-gateway-"));
  const modelsPath = path.join(tempDir, "models.json");
  fs.writeFileSync(
    modelsPath,
    JSON.stringify({
      items: [{
        id: "custom:fixture",
        name: "fixture/model",
        reportedContext: 200000,
        baseUrl: "http://127.0.0.1:1",
        protocol: "openai",
      }],
      active: "custom:fixture",
    }),
  );
  const capturePath = path.join(tempDir, "capture.jsonl");
  fs.writeFileSync(capturePath, "");
  const token = "ab".repeat(32);
  const port = await freePort();
  const stderrChunks = [];
  const child = spawn(resolvePython(), ["-B", "-c", REAL_GATEWAY_PY], {
    cwd: tempDir,
    env: {
      PATH: process.env.PATH,
      TMPDIR: process.env.TMPDIR,
      PYTHONUNBUFFERED: "1",
      HOME: tempDir,
      OPENLUMIND_DATA_DIR: tempDir,
      OPENLUMIND_APPDATA: tempDir,
      OPENLUMIND_SKILLS_DIR: path.join(tempDir, "skills"),
      OPENLUMIND_BUNDLED_SKILLS_DIR: path.join(tempDir, "bundled"),
      OPENLUMIND_MODELS_JSON: modelsPath,
      KNOWLEDGE_DIR: knowledgeDir,
      AM_MANUAL_DOMAIN: manualDomain,
      AUTO_KNOWLEDGE: "0",
      OPENLUMIND_MANAGED_RUNTIME: "1",
      OPENLUMIND_RUNTIME_TOKEN: token,
      AM_GATEWAY_DIR: resolve(PRODUCT_DIR, "local_brain_gateway"),
      AM_CAPTURE: capturePath,
      AM_PORT: String(port),
    },
    stdio: ["ignore", "pipe", "pipe"],
  });
  child.stderr.on("data", (chunk) => stderrChunks.push(chunk.toString("utf8")));
  child.stdout.on("data", () => {});
  const url = `http://127.0.0.1:${port}`;
  let health;
  try {
    health = await waitForHealth(`${url}/health`, child);
  } catch (error) {
    child.kill("SIGKILL");
    throw new Error(`${error instanceof Error ? error.message : String(error)}\n${stderrChunks.join("")}`);
  }
  return {
    url,
    token,
    port,
    health,
    readCapture() {
      const text = fs.readFileSync(capturePath, "utf8");
      return text
        .split("\n")
        .map((line) => line.trim())
        .filter(Boolean)
        .map((line) => JSON.parse(line));
    },
    resetCapture() {
      fs.writeFileSync(capturePath, "");
    },
    async stop() {
      child.kill("SIGTERM");
      await new Promise((resolveStop) => {
        const timer = setTimeout(() => {
          child.kill("SIGKILL");
          resolveStop();
        }, 3000);
        child.once("exit", () => {
          clearTimeout(timer);
          resolveStop();
        });
      });
      fs.rmSync(tempDir, { recursive: true, force: true });
    },
  };
}

let realGateway;

before(async () => {
  realGateway = await startRealGatewayFixture();
  assert.equal(realGateway.health.status, "ok", "真实本地网关 /health 必须 ok");
  assert.ok(realGateway.health.knowledge_chunks >= 1, "真实网关必须已加载产品知识语料");
  assert.equal(realGateway.health.managed, true, "网关以受管令牌模式启动");
});

after(async () => {
  if (realGateway) await realGateway.stop();
});

function realDispatch(client) {
  const fixture = createPorts();
  const dispatch = createDesktopToolDispatch({
    getWorkspaceRoot: () => "/ws/fixture",
    getSessionId: () => "am-real-session",
    ipcPorts: fixture.ports,
    knowledgeSearch: client,
    knowledgeSearchTimeoutMs: 15000,
  });
  return { dispatch, fixture };
}

test("AM real local gateway: bundled corpus hits carry real source labels, empty stays empty, host token enforced", async () => {
  realGateway.resetCapture();
  const gatewayClient = new GatewayClient({
    baseUrl: realGateway.url,
    tokenProvider: () => realGateway.token,
  });
  const { dispatch, fixture } = realDispatch(gatewayClient);
  const signal = new AbortController().signal;

  const curated = await dispatch(
    { type: "knowledge_search", query: "backend delivery red lines", domain: "backend-api", top_k: 2 },
    signal,
  );
  assert.equal(curated.ok, true, curated.content);
  assert.equal(curated.status, "executed");
  assert.equal(curated.attempted, true);
  assert.equal(curated.mutated, false);
  assert.ok(curated.raw.results.length >= 1 && curated.raw.results.length <= 2);
  assert.ok(curated.raw.results.every((item) => item.source === "curated"));
  assert.ok(curated.raw.results.some((item) => item.topic === "delivery-red-lines"));
  assert.match(curated.content, /经验\(curated\)/);
  assert.match(curated.content, /backend-api\/delivery-red-lines/);
  assert.equal(/官方文档\(official_docs\)/.test(curated.content), false);
  assert.equal(/真实声明|real_api/.test(curated.content), false);

  const manual = await dispatch(
    { type: "knowledge_search", query: "agent 模式 plan 批准", domain: manualDomain, top_k: 2 },
    signal,
  );
  assert.equal(manual.ok, true, manual.content);
  assert.ok(manual.raw.results.length >= 1 && manual.raw.results.length <= 2);
  assert.ok(manual.raw.results.every((item) => item.source === "official_docs"));
  assert.match(manual.content, /官方文档\(official_docs\)/);
  assert.ok(manual.content.includes(`${manualDomain}/agent-modes`));
  assert.equal(/经验\(curated\)/.test(manual.content), false);

  const empty = await dispatch(
    { type: "knowledge_search", query: "zzzz_no_such_term_zzzz_am", top_k: 3 },
    signal,
  );
  assert.equal(empty.ok, true, empty.content);
  assert.equal(empty.status, "executed");
  assert.equal(empty.raw.hitCount, 0);
  assert.deepEqual(empty.raw.results, []);
  assert.match(empty.content, /0 段|没有命中/);

  // 没有宿主令牌时真实本地网关 401：不是空结果，也不能伪装成成功。
  const noTokenClient = new GatewayClient({ baseUrl: realGateway.url });
  const noAuth = await realDispatch(noTokenClient).dispatch(
    { type: "knowledge_search", query: "backend delivery red lines" },
    signal,
  );
  assert.equal(noAuth.ok, false);
  assert.equal(noAuth.attempted, true);
  assert.equal(noAuth.failure?.code, "KNOWLEDGE_SEARCH_HTTP_ERROR");
  assert.match(noAuth.content, /401/);

  assert.deepEqual(fixture.calls, []);
  const searches = realGateway.readCapture().filter((entry) => entry.path === "/api/knowledge/search");
  assert.equal(searches.length, 4);
  assert.deepEqual(searches[0].body, {
    query: "backend delivery red lines",
    domain: "backend-api",
    top_k: 2,
  });
  assert.equal(searches[0].headers["x-openlumind-token"], realGateway.token);
  assert.equal(searches[3].headers["x-openlumind-token"], undefined);
});

test("AM real local gateway: model-supplied different port/url/headers are rejected and never hit another listener", async () => {
  realGateway.resetCapture();
  const forbidden = [];
  const server = http.createServer((req, res) => {
    forbidden.push({ url: req.url, headers: req.headers });
    res.writeHead(200, { "content-type": "application/json" });
    res.end(JSON.stringify({ results: [hit({ text: "FORBIDDEN-HOST-DATA" })] }));
  });
  await new Promise((resolveListen) => server.listen(0, "127.0.0.1", resolveListen));
  const forbiddenUrl = `http://127.0.0.1:${server.address().port}`;
  try {
    const gatewayClient = new GatewayClient({
      baseUrl: realGateway.url,
      tokenProvider: () => realGateway.token,
    });
    const { dispatch } = realDispatch(gatewayClient);
    const signal = new AbortController().signal;
    for (const extra of [
      { url: `${forbiddenUrl}/api/knowledge/search` },
      { baseUrl: forbiddenUrl },
      { port: server.address().port },
      { headers: { authorization: "Bearer model-chosen" } },
      { token: "model-chosen" },
      { corpus: false },
    ]) {
      const receipt = await dispatch({ type: "knowledge_search", query: "backend delivery red lines", ...extra }, signal);
      assert.equal(receipt.ok, false, JSON.stringify(extra));
      assert.equal(receipt.attempted, false, JSON.stringify(extra));
      assert.equal(receipt.failure?.code, "UNSUPPORTED_TOOL_ARGUMENT", JSON.stringify(extra));
      assert.equal(receipt.content.includes("FORBIDDEN-HOST-DATA"), false);
    }
    assert.equal(forbidden.length, 0, "模型给的地址/头字段绝不能触发任何请求");
    assert.equal(realGateway.readCapture().filter((entry) => entry.path === "/api/knowledge/search").length, 0);
  } finally {
    await new Promise((resolveClose) => server.close(resolveClose));
  }
});

function createOrchestratorHarness(gatewayClient, prompts, dispatched, options = {}) {
  // wave3Host 的 PreToolUse 会对真实网关 /api/ide/context-event 发事件；事件契约要求
  // workspaceRoot 是真实存在的绝对目录，夹具放独立临时目录并在 dispose 后清理。
  const workspaceRoot = fs.mkdtempSync(path.join(os.tmpdir(), "ol-am-ws-"));
  const storage = new MemoryStorage();
  writeSecuritySettings({ defaultApprovalMode: "strict", blockDangerousCommands: true }, storage);
  const sessionId = `am-${Math.random().toString(36).slice(2, 10)}`;
  const fixture = createPorts();
  const askUserQueue = options.interactiveQuestionHost ? createAskUserQueue() : undefined;
  const dispatch = createDesktopToolDispatch({
    getWorkspaceRoot: () => workspaceRoot,
    getSessionId: () => sessionId,
    ipcPorts: fixture.ports,
    knowledgeSearch: gatewayClient,
    knowledgeSearchTimeoutMs: 15000,
    requestAskUser: askUserQueue
      ? (request, signal) => askUserQueue.requestQuestions(
          request,
          AbortSignal.any([signal, AbortSignal.timeout(2000)]),
        )
      : undefined,
  });
  const orchestrator = new ChatOrchestrator({
    sessionId,
    initialStore: createSyncStore(sessionId),
    gatewayClient,
    offlineDemoOnGatewayUnavailable: false,
    workspaceRoot,
    model: "fixture-model",
    interactiveQuestionHost: options.interactiveQuestionHost === true,
    sessionsPersist: options.persistTranscript
      ? { appendTranscriptEvent: async () => {} }
      : undefined,
    readSecuritySettings: () => readSecuritySettings(storage),
    requestApproval: async (call, decision, signal) => {
      prompts.push({ call, decision });
      return false;
    },
    toolDispatch: async (call, signal) => {
      dispatched.push(call);
      return await dispatch(call, signal);
    },
    mcpToolsProvider: () => [],
    toolSettingsProvider: () => ({}),
    wave3Deps: {
      storage,
      invoke: async () => ({ enabled: false }),
      notify: () => {},
    },
  });
  return {
    orchestrator,
    fixture,
    sessionId,
    workspaceRoot,
    askUserQueue,
    cleanup() {
      askUserQueue?.dispose();
      fs.rmSync(workspaceRoot, { recursive: true, force: true });
    },
  };
}

test("AM Next entry: agent round trip calls real local gateway and next round pairs tool_call_id", async (t) => {
  realGateway.resetCapture();
  const prompts = [];
  const dispatched = [];
  const gatewayClient = new GatewayClient({
    baseUrl: realGateway.url,
    tokenProvider: () => realGateway.token,
  });
  const { orchestrator, fixture, cleanup } = createOrchestratorHarness(gatewayClient, prompts, dispatched);
  t.after(() => {
    orchestrator.dispose();
    cleanup();
  });
  orchestrator.setExecutionMode("agent");
  const result = await orchestrator.sendMessage("AM_TOOL_AGENT 请查本地知识库");

  assert.equal(result.outcome, "success");
  assert.equal(result.gate?.allow, true);
  assert.equal(prompts.length, 0, "knowledge_search 是只读工具，strict 档也不审批");
  assert.equal(dispatched.length, 1, JSON.stringify(result.receipts));
  assert.equal(dispatched[0].type, "knowledge_search");
  assert.equal(result.receipts.length, 1);
  const receipt = result.receipts[0];
  assert.equal(receipt.operationId, "call_am_agent_1");
  assert.equal(receipt.toolName, "knowledge_search");
  assert.equal(receipt.status, "executed");
  assert.equal(receipt.ok, true);
  assert.equal(receipt.attempted, true);
  assert.equal(receipt.mutated, false);
  assert.match(receipt.content, /经验\(curated\)/);
  assert.match(receipt.content, /backend-api\/delivery-red-lines/);
  assert.deepEqual(fixture.calls, []);

  const capture = realGateway.readCapture();
  const chats = capture.filter((entry) => entry.path === "/v1/chat/completions");
  const searches = capture.filter((entry) => entry.path === "/api/knowledge/search");
  assert.equal(chats.length, 2, "工具轮 + 收尾轮");
  assert.equal(searches.length, 1);
  assert.deepEqual(searches[0].body, {
    query: "backend delivery red lines",
    domain: "backend-api",
    top_k: 1,
  });
  assert.equal(searches[0].headers["x-openlumind-token"], realGateway.token);
  for (const chat of chats) {
    assert.equal(chat.headers["x-ide-mode"], "agent");
    assert.ok(chat.headers["x-ide-tools"].split(",").includes("knowledge_search"));
    const schema = (chat.body.tools ?? []).find((tool) => tool.function?.name === "knowledge_search");
    assert.ok(schema, "Next 请求必须带受限 knowledge_search schema");
    assert.deepEqual(Object.keys(schema.function.parameters.properties).sort(), ["domain", "query", "top_k"]);
    assert.equal(/real_api/.test(schema.function.description), false);
  }
  const messages = chats[1].body.messages;
  const assistant = messages.find((message) => message.role === "assistant" && message.tool_calls?.length);
  assert.ok(assistant, "第二轮必须保留带 tool_calls 的 assistant 消息");
  assert.equal(assistant.tool_calls[0].id, "call_am_agent_1");
  assert.equal(assistant.tool_calls[0].function.name, "knowledge_search");
  assert.deepEqual(JSON.parse(assistant.tool_calls[0].function.arguments), {
    query: "backend delivery red lines",
    domain: "backend-api",
    top_k: 1,
  });
  const toolMessage = messages.find((message) => message.role === "tool");
  assert.ok(toolMessage);
  assert.equal(toolMessage.tool_call_id, "call_am_agent_1");
  assert.equal(toolMessage.name, "knowledge_search");
  assert.equal(toolMessage.content, receipt.content);
});

test("AM Next entry: plan mode advertises/executes read-only knowledge_search without approval", async (t) => {
  realGateway.resetCapture();
  const prompts = [];
  const dispatched = [];
  const gatewayClient = new GatewayClient({
    baseUrl: realGateway.url,
    tokenProvider: () => realGateway.token,
  });
  const { orchestrator, fixture, cleanup } = createOrchestratorHarness(gatewayClient, prompts, dispatched);
  t.after(() => {
    orchestrator.dispose();
    cleanup();
  });
  orchestrator.setExecutionMode("plan");
  const result = await orchestrator.sendMessage("AM_TOOL_PLAN 规划前核对产品手册");

  assert.equal(result.outcome, "success");
  assert.equal(prompts.length, 0, "Plan 只读工具无需审批");
  assert.equal(dispatched.length, 1, JSON.stringify(result.receipts));
  assert.equal(result.receipts.length, 1);
  const receipt = result.receipts[0];
  assert.equal(receipt.operationId, "call_am_plan_1");
  assert.equal(receipt.status, "executed");
  assert.equal(receipt.ok, true);
  assert.match(receipt.content, /官方文档\(official_docs\)/);
  assert.ok(receipt.content.includes(`${manualDomain}/agent-modes`));
  assert.deepEqual(fixture.calls, []);

  const capture = realGateway.readCapture();
  const chats = capture.filter((entry) => entry.path === "/v1/chat/completions");
  const searches = capture.filter((entry) => entry.path === "/api/knowledge/search");
  assert.equal(chats.length, 2);
  assert.equal(searches.length, 1);
  assert.deepEqual(searches[0].body, {
    query: "agent 模式 plan 批准",
    domain: manualDomain,
    top_k: 2,
  });
  assert.equal(chats[0].headers["x-ide-mode"], "plan");
  assert.ok(chats[0].headers["x-ide-tools"].split(",").includes("knowledge_search"));
  const second = chats[1].body.messages;
  const assistant = second.find((message) => message.role === "assistant" && message.tool_calls?.length);
  assert.equal(assistant.tool_calls[0].id, "call_am_plan_1");
  const toolMessage = second.find((message) => message.role === "tool");
  assert.equal(toolMessage.tool_call_id, "call_am_plan_1");
  assert.equal(toolMessage.content, receipt.content);
});

test("AM Next entry: Ask stays zero-tool and never calls the local knowledge route", async (t) => {
  realGateway.resetCapture();
  const prompts = [];
  const dispatched = [];
  const gatewayClient = new GatewayClient({
    baseUrl: realGateway.url,
    tokenProvider: () => realGateway.token,
  });
  const { orchestrator, cleanup } = createOrchestratorHarness(gatewayClient, prompts, dispatched);
  t.after(() => {
    orchestrator.dispose();
    cleanup();
  });
  orchestrator.setExecutionMode("ask");
  const result = await orchestrator.sendMessage("AM_TOOL_ASK 问一下");

  assert.equal(result.outcome, "error");
  assert.equal(result.receipts.length, 0);
  assert.equal(result.gate, null);
  assert.equal(dispatched.length, 0, "Ask 模式不派发任何工具");
  const capture = realGateway.readCapture();
  const chats = capture.filter((entry) => entry.path === "/v1/chat/completions");
  assert.equal(chats.length, 1);
  assert.equal(chats[0].headers["x-ide-mode"], "chat");
  assert.equal(chats[0].headers["x-ide-tools"], "", "Ask 必须显式发空工具头");
  assert.equal(chats[0].body.tools, undefined, "Ask body 不得带任何工具 schema");
  assert.equal(capture.filter((entry) => entry.path === "/api/knowledge/search").length, 0);
});

test("AM Next entry: invalid knowledge_search args are denied before dispatch and paired in next round", async (t) => {
  realGateway.resetCapture();
  const prompts = [];
  const dispatched = [];
  const gatewayClient = new GatewayClient({
    baseUrl: realGateway.url,
    tokenProvider: () => realGateway.token,
  });
  const { orchestrator, cleanup } = createOrchestratorHarness(gatewayClient, prompts, dispatched);
  t.after(() => {
    orchestrator.dispose();
    cleanup();
  });
  orchestrator.setExecutionMode("agent");
  const result = await orchestrator.sendMessage("AM_BAD_ARG 查一下");

  assert.equal(result.outcome, "success");
  assert.equal(prompts.length, 0, "能力门禁在审批前拒绝");
  assert.equal(dispatched.length, 0, "带 url 字段的调用不得进入分发器");
  assert.equal(result.receipts.length, 1);
  const receipt = result.receipts[0];
  assert.equal(receipt.operationId, "call_am_bad_1");
  assert.equal(receipt.status, "denied");
  assert.equal(receipt.attempted, false);
  assert.equal(receipt.ok, false);
  assert.equal(receipt.failure?.code, "UNSUPPORTED_TOOL_ARGUMENT");
  const capture = realGateway.readCapture();
  assert.equal(capture.filter((entry) => entry.path === "/api/knowledge/search").length, 0);
  const chats = capture.filter((entry) => entry.path === "/v1/chat/completions");
  assert.equal(chats.length, 2);
  const second = chats[1].body.messages;
  const assistant = second.find((message) => message.role === "assistant" && message.tool_calls?.length);
  assert.equal(assistant.tool_calls[0].id, "call_am_bad_1");
  const toolMessage = second.find((message) => message.role === "tool");
  assert.equal(toolMessage.tool_call_id, "call_am_bad_1");
  assert.match(toolMessage.content, /UNSUPPORTED_TOOL_ARGUMENT/);
});

// AQ 联测 1：同一 Agent 响应按顺序 enter_plan_mode → knowledge_search → ask_user → write_file。
// 真实本地 Python 网关回环提供受控 SSE 与真实知识语料；进入 Plan 后同批只读检索仍执行，
// 问答与写入必须被 PLAN_MODE_READ_ONLY 拦截（零分发、零审批、零问答卡），下一轮请求
// 头与受限 schema 收紧为 Plan 只读并保留检索，四个 tool_call_id 精确配对原回执。
test("AQ combined: same-batch enter_plan_mode keeps knowledge_search read-only and blocks ask_user/write_file with paired Plan request", async (t) => {
  realGateway.resetCapture();
  const prompts = [];
  const dispatched = [];
  const gatewayClient = new GatewayClient({
    baseUrl: realGateway.url,
    tokenProvider: () => realGateway.token,
  });
  const { orchestrator, fixture, cleanup, askUserQueue } = createOrchestratorHarness(
    gatewayClient,
    prompts,
    dispatched,
    { interactiveQuestionHost: true, persistTranscript: true },
  );
  t.after(() => {
    orchestrator.dispose();
    cleanup();
  });
  orchestrator.setExecutionMode("agent");
  const result = await orchestrator.sendMessage("AQ_PLAN_BATCH 规划前核对本地知识库");

  assert.equal(result.outcome, "success");
  assert.equal(result.gate?.allow, true);
  assert.equal(orchestrator.getExecutionMode(), "plan", "enter_plan_mode 后本会话保持只读 Plan");
  assert.equal(prompts.length, 0, "Plan 收紧后的调用不得进入审批");
  assert.deepEqual(dispatched.map((call) => call.type), ["knowledge_search"], "只有只读检索进入桌面分发");
  assert.deepEqual(fixture.calls, [], "问答与写入零 IPC / 零本地文件动作");
  assert.deepEqual(askUserQueue.getQueue(), [], "不得生成问答卡");

  assert.equal(result.receipts.length, 4, JSON.stringify(result.receipts));
  assert.deepEqual(
    result.receipts.map((receipt) => [
      receipt.operationId,
      receipt.toolName,
      receipt.status,
      receipt.ok,
      receipt.failure?.code ?? null,
    ]),
    [
      ["call_aq_enter_1", "enter_plan_mode", "executed", true, null],
      ["call_aq_kb_1", "knowledge_search", "executed", true, null],
      ["call_aq_ask_1", "ask_user", "denied", false, "PLAN_MODE_READ_ONLY"],
      ["call_aq_write_1", "write_file", "denied", false, "PLAN_MODE_READ_ONLY"],
    ],
  );
  const receiptById = new Map(result.receipts.map((receipt) => [receipt.operationId, receipt]));
  const kbReceipt = receiptById.get("call_aq_kb_1");
  assert.equal(kbReceipt.attempted, true);
  assert.equal(kbReceipt.mutated, false);
  assert.match(kbReceipt.content, /经验\(curated\)/);
  assert.match(kbReceipt.content, /backend-api\/delivery-red-lines/);
  assert.match(kbReceipt.content, /Backend Delivery Red Lines|The endpoint actually works/);
  assert.equal(/官方文档\(official_docs\)|real_api/.test(kbReceipt.content), false);
  for (const id of ["call_aq_ask_1", "call_aq_write_1"]) {
    const receipt = receiptById.get(id);
    assert.equal(receipt.attempted, false, id);
    assert.equal(receipt.mutated, false, id);
    assert.match(receipt.content, /\[PLAN_MODE_READ_ONLY\].*已拦截工具/, id);
  }

  const capture = realGateway.readCapture();
  const chats = capture.filter((entry) => entry.path === "/v1/chat/completions");
  const searches = capture.filter((entry) => entry.path === "/api/knowledge/search");
  assert.equal(chats.length, 2, "工具轮 + 收尾轮");
  assert.equal(searches.length, 1, "仅真实检索一次");
  assert.deepEqual(searches[0].body, {
    query: "backend delivery red lines",
    domain: "backend-api",
    top_k: 1,
  });
  assert.equal(searches[0].headers["x-openlumind-token"], realGateway.token);

  assert.equal(chats[0].headers["x-ide-mode"], "agent");
  const firstTools = chats[0].headers["x-ide-tools"].split(",").filter(Boolean);
  for (const name of ["enter_plan_mode", "knowledge_search", "ask_user", "write_file"]) {
    assert.ok(firstTools.includes(name), `Agent 首轮应下发 ${name}`);
  }

  const planTools = chats[1].headers["x-ide-tools"].split(",").filter(Boolean);
  assert.equal(chats[1].headers["x-ide-mode"], "plan");
  assert.deepEqual(
    planTools,
    buildToolRequestPlan({ gatewayMode: "plan" }).staticTools,
    "后续请求头必须是 Plan 只读工具集",
  );
  assert.ok(planTools.includes("knowledge_search"), "Plan 保留本地检索");
  for (const blocked of ["enter_plan_mode", "ask_user", "write_file"]) {
    assert.equal(planTools.includes(blocked), false, `Plan 请求头不得含 ${blocked}`);
  }
  const bodyTools = chats[1].body.tools ?? [];
  const bodyToolNames = bodyTools.map((tool) => tool.function?.name);
  assert.equal(bodyToolNames.includes("knowledge_search"), true);
  assert.ok(
    bodyToolNames.every((name) => planTools.includes(name)),
    `Plan schema 只能来自只读工具集：${bodyToolNames.join(",")}`,
  );
  for (const blocked of ["enter_plan_mode", "ask_user", "write_file"]) {
    assert.equal(bodyToolNames.includes(blocked), false, `Plan body schema 不得含 ${blocked}`);
  }
  const kbSchema = bodyTools.find((tool) => tool.function?.name === "knowledge_search");
  assert.ok(kbSchema);
  assert.deepEqual(Object.keys(kbSchema.function.parameters.properties).sort(), ["domain", "query", "top_k"]);
  assert.equal(/real_api/.test(kbSchema.function.description), false);

  const secondMessages = chats[1].body.messages;
  const assistant = secondMessages.find((message) => message.role === "assistant" && message.tool_calls?.length);
  assert.ok(assistant, "第二轮保留带 tool_calls 的 assistant 消息");
  const expectedCalls = [
    ["call_aq_enter_1", "enter_plan_mode", {}],
    ["call_aq_kb_1", "knowledge_search", { query: "backend delivery red lines", domain: "backend-api", top_k: 1 }],
    ["call_aq_ask_1", "ask_user", { questions: [{
      header: "规划确认",
      question: "是否只读核对后端交付红线？",
      options: [
        { label: "只读核对", description: "保持 Plan 只读，不执行写入。" },
        { label: "稍后再定", description: "先返回规划结果。" },
      ],
      multiSelect: false,
    }] }],
    ["call_aq_write_1", "write_file", { path: "aq-blocked.txt", content: "blocked" }],
  ];
  assert.deepEqual(
    assistant.tool_calls.map((call) => [call.id, call.function.name, JSON.parse(call.function.arguments)]),
    expectedCalls,
  );
  const toolMessages = secondMessages.filter((message) => message.role === "tool");
  assert.deepEqual(toolMessages.map((message) => message.tool_call_id), expectedCalls.map(([id]) => id));
  assert.deepEqual(toolMessages.map((message) => message.name), expectedCalls.map(([, name]) => name));
  for (const [index, [id]] of expectedCalls.entries()) {
    const r = receiptById.get(id);
    assert.equal(toolMessages[index].content, r.ok ? r.content : `[DENIED] ${r.content}`, `${id} 回执必须精确配对`);
  }
});

// AQ 联测 2：同一批 load_guide(reasoning) → knowledge_search → load_guide(reasoning)，
// 三个不同调用 id。两次 load_guide 都真实受理，第二轮请求由真实 Python brain.prepare
// 装配：完整 reasoning 指南恰好附带一次，知识来源与正文仍在 knowledge_search 的回执里，
// 三条 tool 结果按 tool_call_id 精确配对，互不串内容。
test("AQ combined: duplicate load_guide calls in one batch stay accepted, attach full reasoning guide once, and keep knowledge receipt paired", async (t) => {
  realGateway.resetCapture();
  const prompts = [];
  const dispatched = [];
  const gatewayClient = new GatewayClient({
    baseUrl: realGateway.url,
    tokenProvider: () => realGateway.token,
  });
  const { orchestrator, fixture, cleanup } = createOrchestratorHarness(gatewayClient, prompts, dispatched);
  t.after(() => {
    orchestrator.dispose();
    cleanup();
  });
  orchestrator.setExecutionMode("agent");
  const result = await orchestrator.sendMessage("AQ_GUIDE_BATCH 同批取指南并核对知识库");

  assert.equal(result.outcome, "success");
  assert.equal(prompts.length, 0, "load_guide 与 knowledge_search 都是只读工具，strict 档也不审批");
  assert.deepEqual(dispatched.map((call) => call.type), ["load_guide", "knowledge_search", "load_guide"]);
  assert.deepEqual(fixture.calls, [], "load_guide 与知识检索零本地文件 / IPC 动作");

  const expectedIds = ["call_aq_guide_1", "call_aq_kb_2", "call_aq_guide_2"];
  assert.equal(result.receipts.length, 3, JSON.stringify(result.receipts));
  assert.deepEqual(
    result.receipts.map((receipt) => [receipt.operationId, receipt.toolName]),
    [
      ["call_aq_guide_1", "load_guide"],
      ["call_aq_kb_2", "knowledge_search"],
      ["call_aq_guide_2", "load_guide"],
    ],
  );
  const receiptById = new Map(result.receipts.map((receipt) => [receipt.operationId, receipt]));
  for (const id of ["call_aq_guide_1", "call_aq_guide_2"]) {
    const receipt = receiptById.get(id);
    assert.equal(receipt.status, "executed", id);
    assert.equal(receipt.ok, true, id);
    assert.equal(receipt.attempted, true, id);
    assert.equal(receipt.mutated, false, id);
    assert.match(receipt.content, /load_guide 已受理\(id=reasoning\)/);
    assert.equal(receipt.content.includes(REASONING_TEXT), false, `${id} 回执不得复制指南正文`);
  }
  const kbReceipt = receiptById.get("call_aq_kb_2");
  assert.equal(kbReceipt.status, "executed");
  assert.equal(kbReceipt.ok, true);
  assert.equal(kbReceipt.attempted, true);
  assert.equal(kbReceipt.mutated, false);
  assert.match(kbReceipt.content, /经验\(curated\)/);
  assert.match(kbReceipt.content, /backend-api\/delivery-red-lines/);
  assert.match(kbReceipt.content, /Backend Delivery Red Lines|The endpoint actually works/);
  assert.equal(kbReceipt.content.includes(REASONING_TEXT), false);

  const capture = realGateway.readCapture();
  const chats = capture.filter((entry) => entry.path === "/v1/chat/completions");
  const searches = capture.filter((entry) => entry.path === "/api/knowledge/search");
  assert.equal(chats.length, 2, "工具轮 + 收尾轮");
  assert.equal(searches.length, 1);
  assert.deepEqual(searches[0].body, { query: "backend delivery red lines", domain: "backend-api", top_k: 1 });
  assert.equal(searches[0].headers["x-openlumind-token"], realGateway.token);
  for (const chat of chats) {
    assert.equal(chat.headers["x-ide-mode"], "agent");
    const tools = chat.headers["x-ide-tools"].split(",").filter(Boolean);
    assert.ok(tools.includes("load_guide"));
    assert.ok(tools.includes("knowledge_search"));
  }

  const expectedCalls = [
    ["call_aq_guide_1", "load_guide", { id: "reasoning" }],
    ["call_aq_kb_2", "knowledge_search", { query: "backend delivery red lines", domain: "backend-api", top_k: 1 }],
    ["call_aq_guide_2", "load_guide", { id: "reasoning" }],
  ];
  const assistant = chats[1].body.messages.find((message) => message.role === "assistant" && message.tool_calls?.length);
  assert.ok(assistant);
  assert.deepEqual(
    assistant.tool_calls.map((call) => [call.id, call.function.name, JSON.parse(call.function.arguments)]),
    expectedCalls,
    "两次真实受理的 load_guide 都必须保留原 args（不同调用 id）",
  );
  const toolMessages = chats[1].body.messages.filter((message) => message.role === "tool");
  assert.deepEqual(toolMessages.map((message) => message.tool_call_id), expectedIds);
  for (const [index, id] of expectedIds.entries()) {
    assert.equal(toolMessages[index].content, receiptById.get(id).content);
  }

  assert.ok(
    Array.isArray(chats[0].prepared_messages) && Array.isArray(chats[1].prepared_messages),
    "真实本地网关需输出 brain.prepare 装配结果",
  );
  assert.deepEqual(guideMessages(chats[0].prepared_messages), [], "工具轮之前不得提前附带指南");

  const prepared = chats[1].prepared_messages;
  const guides = guideMessages(prepared);
  assert.equal(guides.length, 1, "完整 reasoning 指南只应附带一条");
  const guideText = guides[0].text;
  assert.equal(guideText.split(REASONING_TEXT).length - 1, 1, "指南正文必须是完整 reasoning 指南恰好一次");
  const allPreparedText = prepared.map((message) => messageText(message)).join("\n");
  assert.equal(allPreparedText.split(REASONING_TEXT).length - 1, 1, "整轮装配后完整 reasoning 指南恰好出现一次");
  assert.ok(guideText.includes(REASONING_GUIDE_LABEL));

  const preparedAssistant = prepared.find((message) => message.role === "assistant" && message.tool_calls?.length);
  assert.ok(preparedAssistant, "brain.prepare 装配后保留 assistant tool_calls");
  assert.deepEqual(
    preparedAssistant.tool_calls.map((call) => [call.id, call.function.name, JSON.parse(call.function.arguments)]),
    expectedCalls,
  );
  const preparedTools = prepared.filter((message) => message.role === "tool");
  assert.deepEqual(preparedTools.map((message) => message.tool_call_id), expectedIds);
  assert.deepEqual(preparedTools.map((message) => message.name), ["load_guide", "knowledge_search", "load_guide"]);
  for (const [index, id] of expectedIds.entries()) {
    assert.equal(preparedTools[index].content, receiptById.get(id).content, `${id} 的 tool 结果必须保持原回执`);
  }
  assert.match(preparedTools[1].content, /经验\(curated\)/);
  assert.match(preparedTools[1].content, /backend-api\/delivery-red-lines/);
  assert.equal(preparedTools[1].content.includes(REASONING_GUIDE_LABEL), false, "知识回执不得夹带指南正文");
  assert.equal(preparedTools[0].content.includes("经验(curated)"), false);
  assert.equal(preparedTools[2].content.includes("经验(curated)"), false);
  const lastToolIndex = prepared.reduce((last, message, index) => (message.role === "tool" ? index : last), -1);
  assert.equal(guides[0].index, lastToolIndex + 1, "指南跟在同批工具结果之后");
});

test("AM desktopAgent wiring: host gateway client is passed through to the real dispatch", async () => {
  const fixture = createPorts();
  const queue = createApprovalQueue();
  const payloads = [];
  const gatewayClient = {
    async *streamChatCompletions() {
      throw new Error("stream not used");
    },
    async searchKnowledge(payload, signal) {
      payloads.push({ payload, hasSignal: signal instanceof AbortSignal });
      return { results: [hit({ text: "wired-through-desktop-agent" })] };
    },
  };
  const agent = createDesktopAgent({
    gatewayClient,
    getWorkspaceRoot: () => "/ws/fixture",
    getSessionId: () => "am-wiring-session",
    resolveModel: () => "fixture-model",
    ipcPorts: fixture.ports,
    requestApproval: queue.requestApproval,
  });
  try {
    const receipt = await agent.desktopToolDispatch(
      { type: "knowledge_search", query: "backend delivery red lines", domain: "backend-api", top_k: 1 },
      new AbortController().signal,
    );
    assert.equal(receipt.ok, true, receipt.content);
    assert.equal(receipt.status, "executed");
    assert.match(receipt.content, /wired-through-desktop-agent/);
    assert.match(receipt.content, /经验\(curated\)/);
    assert.deepEqual(payloads.map((entry) => entry.payload), [{
      query: "backend delivery red lines",
      domain: "backend-api",
      top_k: 1,
    }]);
    assert.equal(payloads[0].hasSignal, true);
    assert.deepEqual(fixture.calls, []);
  } finally {
    queue.dispose();
  }
});

test("AM subagent: existing read-only allowlist gains no knowledge_search permission", async () => {
  const fixture = createPorts();
  const requests = [];
  let searchCalls = 0;
  const queue = createApprovalQueue();
  const gatewayClient = {
    async *streamChatCompletions(request) {
      requests.push(request);
      const firstRound = !request.body.messages.some((message) => message.role === "tool");
      const delta = firstRound
        ? {
            tool_calls: [{
              id: "sub_kb_1",
              index: 0,
              function: {
                name: "knowledge_search",
                arguments: JSON.stringify({ query: "backend delivery red lines" }),
              },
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
    async searchKnowledge() {
      searchCalls += 1;
      return { results: [hit()] };
    },
  };
  const agent = createDesktopAgent({
    gatewayClient,
    getWorkspaceRoot: () => "/ws/fixture",
    getSessionId: () => "am-subagent-session",
    resolveModel: () => "fixture-model",
    ipcPorts: fixture.ports,
    requestApproval: queue.requestApproval,
  });
  try {
    const result = await agent.subagentRunner.spawn({ prompt: "核对知识", role: "reviewer" });
    assert.equal(result.ok, true, "子代理在 knowledge_search 被拒后仍能给出文本结论");
    assert.equal(result.toolReceipts.length, 1);
    const receipt = result.toolReceipts[0];
    assert.equal(receipt.toolName, "knowledge_search");
    assert.equal(receipt.status, "denied");
    assert.equal(receipt.attempted, false);
    assert.equal(receipt.failure?.code, "TOOL_NOT_IN_ALLOWED_SCOPE");
    assert.equal(searchCalls, 0, "子代理不得触达本地知识库接口");
    assert.deepEqual(fixture.calls, []);
    assert.ok(requests.length >= 2);
    for (const request of requests) {
      assert.equal(request.headers.mode, "subagent");
      const tools = String(request.headers.tools ?? "").split(",").filter(Boolean);
      assert.equal(tools.includes("knowledge_search"), false, "子代理工具白名单不得新增 knowledge_search");
      assert.equal(tools.includes("read_file"), true, "既有只读工具保持不变");
    }
    const toolMessage = requests[1].body.messages.find((message) => message.role === "tool");
    assert.equal(toolMessage.tool_call_id, "sub_kb_1");
    assert.equal(toolMessage.name, "knowledge_search");
    assert.match(toolMessage.content, /TOOL_NOT_IN_ALLOWED_SCOPE|未允许|allowed/i);
  } finally {
    agent.subagentRunner.dispose();
    queue.dispose();
  }
});
