// E2 专项回归（P0-3 第一批）：Next 工具契约对照、按模式/设置下发、终端/fs/mcp_server/
// 动态 MCP/git/update_plan 真实语义映射与能力门禁。
//
// 全部使用本地 127.0.0.1 假网关、内存 IPC 替身与临时目录；不访问真实用户数据、不启动
// 真实模型/MCP/LSP/终端，不访问外网。正例工具轮按真实 SSE 协议在 [DONE] 前发送
// 同候选 finish_reason=tool_calls；拒绝/阻断/取消等负例保持零副作用。
import assert from "node:assert/strict";
import { test } from "node:test";
import http from "node:http";
import { execFileSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { register } from "tsx/esm/api";
import { assertToolContractBreakdown } from "./helpers/toolContract.mjs";

register();

const HERE = dirname(fileURLToPath(import.meta.url));
const APP_DIR = resolve(HERE, "..");
const PRODUCT_DIR = resolve(APP_DIR, "..");

const {
  advertisedStaticToolNames,
  buildDynamicMcpTools,
  buildToolContractReport,
  buildToolRequestPlan,
  checkToolCapability,
  mcpPublicToolName,
  WIRED_TOOL_CONTRACTS,
} = await import("../src-next/features/agent/toolContract.ts");
const { createDesktopToolDispatch } = await import(
  "../src-next/features/agent/desktopToolDispatch.ts"
);
const { ChatOrchestrator } = await import("../src-next/app/chatOrchestrator.ts");
const { GatewayClient } = await import("../src-next/core/gateway/index.ts");
const { ChatStore } = await import("../src-next/features/chat/engine/index.ts");
const { MemoryStorage } = await import("../src-next/core/storage/index.ts");
const { readSecuritySettings, writeSecuritySettings } = await import(
  "../src-next/features/settings/settingsPrefs.ts"
);
const { createLspClient } = await import("../src-next/features/editor/lspClient.ts");
const { createAgentLspPort } = await import("../src-next/app/agentLspPort.ts");
const { buildGatewayHeaders } = await import("../src-next/core/gateway/headers.ts");

const CATALOG = JSON.parse(
  readFileSync(resolve(PRODUCT_DIR, "server/prompts/tools_01431.json"), "utf8"),
);
const CATALOG_NAMES = CATALOG.map((entry) => entry.function?.name ?? entry.name).filter(Boolean);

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
  // 真实协议：同候选 finish_reason=tool_calls 必须出现在 [DONE] 之前。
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
  const checklistState = new Map();
  const agentTaskStorage = new MemoryStorage();
  const agentTasks = {
    read: (key) => {
      calls.push(["agent_task_read", key]);
      return agentTaskStorage.getItem(key);
    },
    write: (key, value) => {
      calls.push(["agent_task_write", key, value]);
      agentTaskStorage.setItem(key, value);
    },
  };
  const files = {
    readTextFile: async (args) => {
      calls.push(["read_text_file", args]);
      return "fixture file\nline2\n";
    },
    writeTextFileIfUnchangedHashed: async (args) => {
      calls.push(["write_text_file_if_unchanged_hashed", args]);
      return "fixture-sha256";
    },
    editTextFile: async (args) => {
      calls.push(["edit_text_file", args]);
      return 1;
    },
    readDir: async (args) => {
      calls.push(["read_dir", args]);
      return [{ name: "a.txt", path: "/ws/fixture/a.txt", is_dir: false, ignored: false }];
    },
    listProjectFiles: async (args) => {
      calls.push(["list_project_files", args]);
      return { files: [], truncated: false };
    },
    searchInProject: async (args) => {
      calls.push(["search_in_project", args]);
      return { files: [], scanned_files: 0, truncated: false, size_skipped: 0 };
    },
    findFilesScan: async (args) => {
      calls.push(["find_files_scan", args]);
      return {
        files: [`${args.root}/a.ts`, `${args.root}/src/b.ts`, `${args.root}/README.md`],
        errors: [],
        truncated: false,
      };
    },
    deletePath: async (args) => {
      calls.push(["delete_path", args]);
    },
    renamePath: async (args) => {
      calls.push(["rename_path", args]);
    },
    copyPath: async (args) => {
      calls.push(["copy_path", args]);
    },
    createDir: async (args) => {
      calls.push(["create_dir", args]);
    },
    readLogTail: async (args) => {
      calls.push(["read_log_tail", args]);
      return "log tail fixture\n";
    },
  };
  const tasks = {
    list: async (args) => {
      calls.push(["tasks_list", args]);
      return [];
    },
    taskRunCapture: async (args) => {
      calls.push(["task_run_capture", args]);
      return {
        code: 0,
        stdout: "ok",
        stderr: "",
        combined: "ok",
        cancelled: false,
        timedOut: false,
        sandboxDenied: false,
        sandboxBroken: false,
      };
    },
    taskCancelCapture: async (args) => {
      calls.push(["task_cancel_capture", args]);
      return true;
    },
    taskCancelStaleCaptures: async (args) => {
      calls.push(["task_cancel_stale_captures", args]);
      return 1;
    },
  };
  const ai = { webSearch: async () => "", webFetch: async () => "" };
  const machine = { probeCommand: async () => ({}) };
  const terminal = {
    termWrite: async (args) => {
      calls.push(["term_write", args]);
    },
    termRunningIds: async () => {
      calls.push(["term_running_ids"]);
      return [7];
    },
    termForegroundIds: async () => {
      calls.push(["term_foreground_ids"]);
      return [7];
    },
    termListCommands: async () => {
      calls.push(["term_list_commands"]);
      return ["echo fixture"];
    },
    termOutputSpool: async (args) => {
      calls.push(["term_output_spool", args]);
      return "/tmp/spool.log";
    },
    termHistoryPage: async (args) => {
      calls.push(["term_history_page", args]);
      return { text: "history fixture", bytes: 15 };
    },
    termCwd: async (args) => {
      calls.push(["term_cwd", args]);
      return "/ws/fixture";
    },
    termClose: async (args) => {
      calls.push(["term_close", args]);
    },
  };
  const mcp = {
    callFull: async (args) => {
      calls.push(["mcp_call_full", args]);
      return {
        text: `mcp:${args.name}/${args.tool}`,
        content: null,
        structuredContent: null,
        isError: false,
        meta: null,
      };
    },
    status: async (args) => {
      calls.push(["mcp_status", args]);
      return true;
    },
    userConfig: async () => {
      calls.push(["mcp_user_config"]);
      return {
        path: "/mem/mcp.json",
        servers: {
          existing: { command: "echo", args: ["old"] },
          other: { url: "https://example.invalid/mcp" },
        },
        disabled: ["other"],
        parseError: null,
      };
    },
    saveUserConfig: async (args) => {
      calls.push(["mcp_save_user_config", args]);
      return "/mem/mcp.json";
    },
  };
  const git = {
    status: async (args) => {
      calls.push(["git_status", args]);
      return { is_repo: true, branch: "main", files: [] };
    },
    diff: async (args) => {
      calls.push(["git_diff", args]);
      return "diff --git a/a.txt b/a.txt";
    },
    show: async (args) => {
      calls.push(["git_show", args]);
      return "commit show fixture";
    },
    log: async (args) => {
      calls.push(["git_log", args]);
      return [];
    },
    commit: async (args) => {
      calls.push(["git_commit", args]);
      return "commit-hash";
    },
    stageAll: async (args) => {
      calls.push(["git_stage_all", args]);
    },
    commitPaths: async (args) => {
      calls.push(["git_commit_paths", args]);
      return "commit-paths-hash";
    },
    branches: async (args) => {
      calls.push(["git_branches", args]);
      return { current: "main", branches: ["main", "dev"] };
    },
    checkout: async (args) => {
      calls.push(["git_checkout", args]);
    },
    push: async (args) => {
      calls.push(["git_push", args]);
      return "pushed";
    },
    pull: async (args) => {
      calls.push(["git_pull", args]);
      return "pulled";
    },
    blame: async (args) => {
      calls.push(["git_blame", args]);
      return [];
    },
    stash: async (args) => {
      calls.push(["git_stash", args]);
      return "saved";
    },
    stashPop: async (args) => {
      calls.push(["git_stash_pop", args]);
      return "popped";
    },
    stashList: async (args) => {
      calls.push(["git_stash_list", args]);
      return [];
    },
    conflicts: async (args) => {
      calls.push(["git_conflicts", args]);
      return [];
    },
    clone: async (args) => {
      calls.push(["git_clone", args]);
      return "cloned";
    },
  };
  const checklist = {
    read: async ({ sessionId }) => {
      calls.push(["conversation_checklist_read", { sessionId }]);
      return [...checklistState.values()]
        .filter((step) => step.sessionId === sessionId)
        .map((step) => ({ ...step }));
    },
    write: async (args) => {
      calls.push(["conversation_checklist_write", args]);
      const key = `${args.sessionId}/${args.stepId}`;
      const prev = checklistState.get(key);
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
      checklistState.set(key, step);
      return { applied: true, reason: null, step };
    },
  };
  const lsp = {
    diagnostics: async (args) => {
      calls.push(["lsp_diagnostics", args]);
      return [{ message: "diag fixture", severity: 1 }];
    },
    definition: async (args) => {
      calls.push(["lsp_definition", args]);
      return [{ uri: "file:///ws/fixture/a.ts", range: {} }];
    },
    references: async (args) => {
      calls.push(["lsp_references", args]);
      return [];
    },
    hover: async (args) => {
      calls.push(["lsp_hover", args]);
      return { contents: "hover fixture" };
    },
    symbols: async (args) => {
      calls.push(["lsp_symbols", args]);
      return [{ name: "fixture", kind: 12 }];
    },
  };
  return {
    ports: { files, tasks, ai, machine, terminal, mcp, git, checklist, lsp, agentTasks },
    calls,
    checklistState,
    agentTaskStorage,
  };
}

const FIXTURE_DYNAMIC_TOOLS = buildDynamicMcpTools([
  {
    name: "fixture",
    enabled: true,
    tools: [
      {
        name: "ping",
        description: "ping fixture tool",
        input_schema: { type: "object", properties: { msg: { type: "string" } } },
      },
    ],
  },
  {
    name: "disabled-svc",
    enabled: false,
    tools: [{ name: "hidden", description: "must not be advertised" }],
  },
]);

async function runScenario(t, options) {
  const fixture = options.fixture ?? createPorts();
  const requests = [];
  const prompts = [];
  const turns = [...(options.turns ?? [])];
  let round = 0;
  const server = await startMockGateway(async (req, res, body) => {
    if (req.url === "/v1/chat/completions") {
      requests.push({ headers: req.headers, body });
      const calls = turns[round] ?? [];
      round += 1;
      if (calls.length > 0) writeToolRound(res, calls);
      else writeTextRound(res, "完成");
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
      defaultApprovalMode: options.approvalMode ?? "auto",
      blockDangerousCommands: true,
    },
    storage,
  );
  const sessionId = `e2-${Math.random().toString(36).slice(2, 10)}`;
  let orchestrator;
  const dispatch = createDesktopToolDispatch({
    getWorkspaceRoot: () => "/ws/fixture",
    getSessionId: () => sessionId,
    ipcPorts: fixture.ports,
    ...(options.resolveMcpToolName ? { resolveMcpToolName: options.resolveMcpToolName } : {}),
  });
  orchestrator = new ChatOrchestrator({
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
      return options.decide
        ? await options.decide({ call, decision, signal, orchestrator, prompts })
        : false;
    },
    toolDispatch: async (call, signal) => dispatch(call, signal),
    mcpToolsProvider: () => options.dynamicMcpTools ?? [],
    ...(options.toolSettings ? { toolSettingsProvider: () => options.toolSettings } : {}),
    wave3Deps: {
      storage,
      invoke: async () => ({ enabled: false }),
      notify: () => {},
    },
  });
  if (options.executionMode) orchestrator.setExecutionMode(options.executionMode);
  if (options.blockLedger) orchestrator.ledger.block(options.blockLedger);
  t.after(() => orchestrator.dispose());
  const result = await orchestrator.sendMessage("fixture prompt");
  return { result, requests, prompts, calls: fixture.calls, fixture, orchestrator, sessionId };
}

// ---------------------------------------------------------------------------
// 1. 可复算的全量契约对照与请求下发计划
// ---------------------------------------------------------------------------

test("E2 contract: full 92-entry catalog report is recomputable with complete/partial/missing split", () => {
  const report = buildToolContractReport(CATALOG_NAMES);
  assert.equal(CATALOG_NAMES.length, 92);
  assert.equal(report.catalogCount, 92);
  assert.deepEqual(report.duplicates, []);
  assert.deepEqual(report.declaredNotInCatalog, []);
  const union = [...report.complete, ...report.partial, ...report.missing];
  assert.equal(union.length, 92);
  assert.deepEqual([...union].sort(), [...CATALOG_NAMES].sort());
  assert.equal(new Set(union).size, 92);
  assert.equal(report.complete.length + report.partial.length + report.missing.length, 92);

  // 第一批优先接通项必须登记且不是缺失；缺口条目保留在 partial 的 gaps（git 已随 worktree 接通升为 complete）。
  for (const name of ["terminal", "fs", "mcp_server", "lsp", "update_plan"]) {
    assert.ok(report.partial.includes(name), `${name} 应为部分接通`);
    assert.ok(WIRED_TOOL_CONTRACTS[name].gaps.length > 0, `${name} 必须列出缺口`);
  }
  assert.ok(report.complete.includes("git"), "git 应为完整接通");
  assert.deepEqual(WIRED_TOOL_CONTRACTS.git.gaps, [], "git complete 不应有缺口");
  for (const name of ["terminal", "fs", "mcp_server", "git", "lsp"]) {
    assert.ok(report.rows.find((row) => row.name === name).actions.length > 0, `${name} 应列出已接通动作`);
  }
  // 未接通目录项不得被当成已实现；完整项不得带缺口。
  for (const row of report.rows) {
    if (row.status === "missing") {
      assert.equal(row.wired, false);
      assert.equal(row.advertisedInAgent, false);
      assert.equal(row.advertisedInPlan, false);
    }
    if (row.status === "complete") assert.deepEqual(row.gaps, [], `${row.name} complete 不应有缺口`);
    if (row.status === "partial") assert.ok(row.gaps.length > 0, `${row.name} partial 必须有缺口说明`);
  }
  // P1-9 上下文工具仍在契约中。
  for (const name of ["advisor", "read_skill", "save_skill"]) {
    assert.ok(WIRED_TOOL_CONTRACTS[name], `${name} 必须保留`);
  }
  // 不能只改登记状态：目录增参、Agent 少声明参数或 Plan 回落到网关全目录都应转红。
  const original = CATALOG.find(entry => entry.function.name === "read_skill").function.parameters;
  assert.deepEqual(original, {
    type: "object", properties: { name: { type: "string" }, args: { type: "string" } }, required: ["name"],
  });
  const schema = gatewayMode => buildToolRequestPlan({ gatewayMode }).bodyTools
    .find(tool => tool.function.name === "read_skill")?.function.parameters;
  assert.deepEqual(schema("agent"), { ...original, additionalProperties: false });
  for (const mode of ["plan", "ui"]) {
    assert.deepEqual(schema(mode), { ...original, properties: { name: original.properties.name }, additionalProperties: false });
  }
  assert.deepEqual(WIRED_TOOL_CONTRACTS.read_skill, {
    name: "read_skill", status: "complete", planReadOnly: true, gaps: [],
  });
  assert.ok(report.complete.includes("read_skill"));
  assert.ok(!report.partial.includes("read_skill"));
  // 同一份 Agent 请求中，更新参数须与目录一致；创建只能缺没有业务语义的 scope。
  const agentTools = buildToolRequestPlan({ gatewayMode: "agent" }).bodyTools;
  for (const name of ["task_create", "task_update"]) {
    const catalog = CATALOG.find(entry => entry.function.name === name).function.parameters;
    const properties = { ...catalog.properties };
    if (name === "task_create") {
      assert.deepEqual(properties.scope.enum, ["first_task", "continuation", "new_task"]);
      delete properties.scope;
      assert.equal(WIRED_TOOL_CONTRACTS.task_create.gaps.length, 1);
      assert.match(WIRED_TOOL_CONTRACTS.task_create.gaps[0], /scope/);
    }
    assert.deepEqual(agentTools.find(tool => tool.function.name === name)?.function.parameters,
      { ...catalog, properties, additionalProperties: false }, name);
  }
  for (const name of ["task_create", "knowledge_search"]) {
    assert.equal(report.partial.includes(name), true, `${name} 未接线的目录参数必须归入部分支持`);
    assert.ok(WIRED_TOOL_CONTRACTS[name].gaps.length > 0, `${name} 必须列出缺口`);
  }
  for (const name of ["task_get", "task_list", "task_update", "load_guide"]) {
    assert.equal(report.complete.includes(name), true, `${name} 目录参数已全部接线`);
  }
  assertToolContractBreakdown(report);
  assert.equal(report.partial.includes("ask_user"), true, "ask_user 目录含 watch/preview，必须归入部分支持");
  assert.ok(WIRED_TOOL_CONTRACTS.ask_user.gaps.some((gap) => gap.includes("watch")));
  assert.ok(WIRED_TOOL_CONTRACTS.ask_user.gaps.some((gap) => gap.includes("preview")));
  assert.equal(report.partial.includes("knowledge_search"), true, "knowledge_search 只接本地语料，归入部分支持");
  assert.ok(WIRED_TOOL_CONTRACTS.knowledge_search.gaps.some((gap) => gap.includes("real_api")));
  // 训练/目录里明确未接通的高频工具不得出现在下发计划（ask_user 无交互宿主时也不下发）。
  const agentPlan = buildToolRequestPlan({ gatewayMode: "agent" });
  const agentSet = new Set(agentPlan.staticTools);
  assert.equal(agentSet.has("search_tools"), false, "无按需候选时不下发检索入口");
  assert.ok(report.partial.includes("search_tools"), "仅接通主 Agent 超窗动态 MCP 的按需检索");
  // 只比有无 MCP 的两份计划，抓不到同时从两份首包移走常用静态工具。
  const core = [...report.complete, ...report.partial]
    .filter(name => !["ask_user", "exit_plan_mode", "search_tools"].includes(name)).sort();
  assert.deepEqual(agentPlan.staticTools, core);
  assert.deepEqual(agentPlan.loadableTools, []);
  for (const missing of ["gh", "docker_compose_up"]) {
    assert.equal(agentSet.has(missing), false, `缺失工具 ${missing} 不应下发`);
    assert.ok(report.missing.includes(missing), `${missing} 应归入缺失`);
  }
  assert.equal(agentSet.has("workflow"), true, "已接通的声明式子集必须实际下发");
  assert.equal(agentSet.has("test_flow"), true, "已接通的 test_flow 七动作子集必须实际下发");
  assert.ok(report.partial.includes("test_flow"), "test_flow 的未接字段与步骤仍保留在缺口表");
  assert.equal(buildToolRequestPlan({ gatewayMode: "plan" }).staticTools.includes("test_flow"), false);
  assert.equal(agentSet.has("ask_user"), false, "无真实交互宿主时 Agent 不下发 ask_user");
  assert.ok(report.partial.includes("ask_user"), "ask_user 已按实际子集归入部分支持");
  const hostAgent = buildToolRequestPlan({ gatewayMode: "agent", interactiveQuestionHost: true });
  assert.equal(hostAgent.staticTools.includes("ask_user"), true, "有真实交互宿主时 Agent 才下发 ask_user");
  assert.equal(buildToolRequestPlan({ gatewayMode: "plan", interactiveQuestionHost: true }).staticTools.includes("ask_user"), false);
  for (const wired of ["task_create", "task_get", "task_list", "task_update", "load_guide"]) {
    assert.equal(agentSet.has(wired), true, `已接通工具 ${wired} 应下发`);
    assert.equal(report.missing.includes(wired), false, `${wired} 不应再归入缺失`);
  }
  assert.equal(new Set(agentPlan.staticTools).size, agentPlan.staticTools.length, "工具名不得重复");
  for (const name of agentPlan.staticTools) assert.ok(CATALOG_NAMES.includes(name), `${name} 不在现行 92 目录`);
  assert.ok(agentSet.has("terminal") && agentSet.has("fs") && agentSet.has("mcp_server") && agentSet.has("git") && agentSet.has("lsp") && agentSet.has("update_plan"));
  assert.ok(agentSet.has("advisor") && agentSet.has("read_skill") && agentSet.has("save_skill"));
});

// 不可只收窄声明：能力门禁也要拒绝未下发的调用，含内部别名和显式空参数。
test("AS63 read_skill 的能力边界与 Agent、Plan、Ask 和子代理声明一致", () => {
  for (const type of ["skill", "read_skill"]) {
    const check = (gatewayMode, args = {}) => checkToolCapability({ type, name: "docx", ...args }, { gatewayMode });
    for (const gatewayMode of ["ask", "chat", "subagent"]) {
      assert.ok(!advertisedStaticToolNames({ gatewayMode }).includes("read_skill"));
      assert.equal(check(gatewayMode).allowed, false);
      assert.equal(check(gatewayMode, { args: "x" }).allowed, false);
    }
    assert.equal(check("agent", { args: "x" }).allowed, true);
    assert.equal(check("plan").allowed, true);
    for (const args of ["", "x", null, false, {}]) {
      assert.equal(check("plan", { args }).code, "PLAN_MODE_READ_ONLY");
    }
  }
});

// 分发白名单能拦截子代理，但若单独调用能力门禁仍放行，两个入口对同一份任务会给出相反结论。
test("AV63 task permissions match the advertised scope even before desktop dispatch", () => {
  for (const call of [
    { type: "task_create", subject: "校核", description: "", activeForm: "校核中", metadata: {} },
    { type: "task_update", taskId: "A", owner: "甲", metadata: { part: 1 } },
    { type: "task_get", taskId: "A" },
    { type: "task_list" },
  ]) {
    for (const gatewayMode of ["agent", "ui", "plan", "chat", "ask", "subagent", "reviewer", "explorer"]) {
      const decision = checkToolCapability(call, { gatewayMode });
      const read = call.type === "task_get" || call.type === "task_list";
      const allowed = ["agent", "ui"].includes(gatewayMode) || (gatewayMode === "plan" && read);
      assert.equal(advertisedStaticToolNames({ gatewayMode }).includes(call.type), allowed);
      assert.equal(decision.allowed, allowed, `${gatewayMode}.${call.type}`);
      if (!allowed) assert.equal(decision.code, gatewayMode === "plan" ? "PLAN_MODE_READ_ONLY" :
        ["chat", "ask"].includes(gatewayMode) ? "ASK_MODE_NO_TOOLS" : "MODE_TOOL_DISABLED");
    }
  }
});

// enter_plan_mode 后，同批调用看到的仍可能是上一份 Agent 清单；已声明不等于当前模式仍有权调用。
test("BC63: an Agent MCP snapshot cannot grant dynamic tools to Plan, Ask or subagents", () => {
  const type = FIXTURE_DYNAMIC_TOOLS[0].publicName;
  for (const gatewayMode of ["agent", "ui", "plan", "ask", "chat", "subagent", "reviewer", "explorer"]) {
    const context = { gatewayMode, dynamicMcpTools: FIXTURE_DYNAMIC_TOOLS };
    const allowed = gatewayMode === "agent" || gatewayMode === "ui";
    assert.equal(buildToolRequestPlan(context).dynamicTools.some(t => t.publicName === type), allowed, gatewayMode);
    assert.equal(checkToolCapability({ type, msg: "x" }, context).allowed, allowed, gatewayMode);
  }
});

test("E2 contract: plan/ask modes and settings narrow the advertised tool set", () => {
  const plan = buildToolRequestPlan({ gatewayMode: "plan" });
  assert.deepEqual(plan.staticTools, [
    "browser", "developer_community_search", "exit_plan_mode", "find_files", "git", "knowledge_search",
    "list_dir", "live", "load_guide", "lookup", "lsp", "machine", "openapi_parser", "package_search", "probe_env",
    "read_file", "read_skill", "repo", "search", "task_get", "task_list", "update_plan", "web_fetch", "web_search", "worktree",
  ]);
  for (const blocked of ["terminal", "fs", "mcp_server", "write_file", "edit_file", "bash", "save_skill", "advisor", "run_subagent", "task_create", "task_update"]) {
    assert.equal(plan.staticTools.includes(blocked), false, `Plan 不应下发 ${blocked}`);
  }
  assert.deepEqual(plan.dynamicTools, [], "Plan 不下发动态 MCP（生产宿主未接可信只读声明）");

  const chat = buildToolRequestPlan({
    gatewayMode: "chat",
    dynamicMcpTools: FIXTURE_DYNAMIC_TOOLS,
  });
  assert.deepEqual(chat.staticTools, []);
  assert.deepEqual(chat.dynamicToolSchemas, []);
  assert.deepEqual(chat.loadableTools, []);

  const noAdvisor = advertisedStaticToolNames({ gatewayMode: "agent", advisorEnabled: false });
  assert.equal(noAdvisor.includes("advisor"), false);
  const noWall = advertisedStaticToolNames({ gatewayMode: "agent", wallAutoAdvisor: false });
  assert.equal(noWall.includes("advisor"), false);
  assert.ok(advertisedStaticToolNames({ gatewayMode: "agent" }).includes("advisor"));

  const agent = buildToolRequestPlan({
    gatewayMode: "agent",
    dynamicMcpTools: FIXTURE_DYNAMIC_TOOLS,
  });
  assert.equal(agent.dynamicTools.length, 1);
  assert.equal(agent.dynamicToolSchemas.length, 1);
  assert.equal(agent.dynamicToolSchemas[0].function.name, "mcp__fixture__ping");
  assert.equal(agent.dynamicToolSchemas[0].function.parameters.properties.msg.type, "string");
  assert.equal(agent.dynamicToolSchemas.some((schema) => schema.function.name.includes("disabled")), false);
});

// ---------------------------------------------------------------------------
// 2. 实际下发布局：隔离 Python 网关按真实请求头组装后的工具名单
// ---------------------------------------------------------------------------

function resolvePython() {
  const venv = resolve(PRODUCT_DIR, "local_brain_gateway/.venv/bin/python");
  return existsSync(venv) ? venv : (process.env.PYTHON ?? "python3");
}

function gatewayPrepare(body, headers) {
  const script = [
    "import json, os, sys, tempfile, pathlib, shutil",
    "tmp = tempfile.mkdtemp(prefix='ol-e2-gw-')",
    "os.environ['OPENLUMIND_DATA_DIR'] = tmp",
    "os.environ['OPENLUMIND_APPDATA'] = tmp",
    "os.environ['OPENLUMIND_SKILLS_DIR'] = str(pathlib.Path(tmp) / 'skills')",
    "os.environ['OPENLUMIND_BUNDLED_SKILLS_DIR'] = str(pathlib.Path(tmp) / 'bundled')",
    "os.environ['OPENLUMIND_MODELS_JSON'] = str(pathlib.Path(tmp) / 'models.json')",
    "os.environ['AUTO_KNOWLEDGE'] = '0'",
    `sys.path.insert(0, ${JSON.stringify(resolve(PRODUCT_DIR, "local_brain_gateway"))})`,
    "import brain",
    "payload = json.load(sys.stdin)",
    "out = brain.prepare(payload['body'], payload['headers'])",
    "tools = out.get('tools') or []",
    "names = [(t.get('function') or t).get('name') for t in tools]",
    "sys_out = ''.join(str(m.get('content') or '') for m in out.get('messages') or [] if m.get('role') == 'system')",
    "shutil.rmtree(tmp, ignore_errors=True)",
    "print(json.dumps({'names': names, 'count': len(names), 'hasLoadable': '<loadable_tools>' in sys_out}))",
  ].join("\n");
  const stdout = execFileSync(resolvePython(), ["-c", script], {
    input: JSON.stringify({ body, headers }),
    cwd: APP_DIR,
    encoding: "utf8",
    timeout: 30000,
  });
  return JSON.parse(stdout.trim().split("\n").pop());
}

test("E2 gateway delivery: Next headers deliver only wired+allowed tools; 92 remains legacy default", () => {
  const plan = buildToolRequestPlan({
    gatewayMode: "agent",
    dynamicMcpTools: FIXTURE_DYNAMIC_TOOLS,
  });
  const dynamicName = FIXTURE_DYNAMIC_TOOLS[0].publicName;
  const agentDelivery = gatewayPrepare(
    {
      model: "fixture-model",
      messages: [{ role: "user", content: "hello" }],
      tools: plan.bodyTools,
    },
    { "x-ide-mode": "agent", "x-ide-tools": plan.staticTools.join(",") },
  );
  assert.equal(agentDelivery.count, plan.staticTools.length + 1, "实际下发必须等于 Next 声明 + 动态 MCP");
  assert.deepEqual([...agentDelivery.names].sort(), [...plan.staticTools, dynamicName].sort());
  assert.equal(agentDelivery.names.includes("task_create"), true, "P0-3 第二批已接通 task_create");
  assert.equal(agentDelivery.names.includes("task_update"), true);
  assert.equal(agentDelivery.names.includes("load_guide"), true, "AF 已接通 load_guide，schema 由网关注入");
  assert.equal(agentDelivery.names.includes("lsp"), true);
  assert.equal(agentDelivery.names.includes("gh"), false);
  assert.equal(new Set(agentDelivery.names).size, agentDelivery.names.length, "下发名单不得重复");
  assert.equal(agentDelivery.hasLoadable, false, "没有 loadable 提示段");

  const planPlan = buildToolRequestPlan({ gatewayMode: "plan" });
  const planDelivery = gatewayPrepare(
    { model: "fixture-model", messages: [{ role: "user", content: "plan" }], tools: planPlan.bodyTools },
    { "x-ide-mode": "plan", "x-ide-tools": planPlan.staticTools.join(",") },
  );
  assert.deepEqual([...planDelivery.names].sort(), [...planPlan.staticTools].sort());
  assert.equal(planDelivery.names.includes("write_file"), false);
  assert.equal(planDelivery.names.includes("terminal"), false);
  assert.equal(planDelivery.names.includes("task_get"), true);
  assert.equal(planDelivery.names.includes("task_list"), true);
  assert.equal(planDelivery.names.includes("load_guide"), true, "Plan 只读模式也下发 load_guide");
  assert.equal(planDelivery.names.includes("task_create"), false);
  assert.equal(planDelivery.names.includes("task_update"), false);

  const chatPlan = buildToolRequestPlan({ gatewayMode: "chat" });
  const chatDelivery = gatewayPrepare(
    { model: "fixture-model", messages: [{ role: "user", content: "chat" }] },
    { "x-ide-mode": "chat", "x-ide-tools": chatPlan.staticTools.join(",") },
  );
  assert.equal(chatDelivery.count, 0, "Ask/chat 显式空 x-ide-tools 必须零工具");

  // 其他客户端/旧版协议不受损：不带 x-ide-tools 时网关仍按 92 目录缺省下发。
  const legacy = gatewayPrepare(
    { model: "fixture-model", messages: [{ role: "user", content: "legacy" }] },
    {},
  );
  assert.equal(legacy.count, 92, "目录 92 条是网关缺省全量，只对未声明能力的旧请求生效");
  assert.equal(legacy.names.includes("task_create"), true);
});

// ---------------------------------------------------------------------------
// 3. 真实请求组装 → 隔离分发：正例全链路
// ---------------------------------------------------------------------------

test("E2 request→dispatch: real orchestrator sends wired tool header and dispatches terminal/fs/mcp_server/git/dynamic MCP/update_plan", async (t) => {
  const fixture = createPorts();
  const dynamicName = FIXTURE_DYNAMIC_TOOLS[0].publicName;
  const turnCalls = [
    ["t1", "terminal", { action: "send", id: "7", text: "echo fixture" }],
    ["t2", "terminal", { action: "read", id: 7, lines: 20 }],
    ["t3", "terminal", { action: "logs", path: "logs/app.log", lines: 50 }],
    ["t4", "terminal", { action: "stop", id: 7 }],
    ["f1", "fs", { action: "mkdir", path: "newdir" }],
    ["f2", "fs", { action: "copy", from: "a.txt", to: "b.txt" }],
    ["f3", "fs", { action: "move", from: "b.txt", to: "c.txt" }],
    ["f4", "fs", { action: "delete", path: "c.txt" }],
    ["g1", "git", { action: "status" }],
    ["g2", "git", { action: "log", count: 5 }],
    ["g3", "git", { action: "branch" }],
    ["g4", "git", { action: "commit", message: "fixture commit", paths: ["a.txt"] }],
    ["g5", "git", { action: "clone", source: "upstream-repo", target: "cloned" }],
    ["m1", "mcp_server", { action: "list", why: "fixture" }],
    ["m2", "mcp_server", { action: "add", name: "demo", command: "echo", args: ["hi"], why: "fixture" }],
    ["m3", "mcp_server", { action: "disable", name: "existing", why: "fixture" }],
    ["d1", dynamicName, { msg: "hi", mcpReadOnly: true }],
    ["l1", "lsp", { action: "symbols", path: "a.ts" }],
    ["l2", "lsp", { action: "definition", path: "a.ts", line: 1, symbol: "fixture" }],
    ["l3", "lsp", { action: "hover", path: "a.ts", line: 1, column: 1 }],
    ["l4", "lsp", { action: "references", path: "a.ts", line: 1 }],
    ["l5", "lsp", { action: "diagnostics", path: "a.ts" }],
    ["u1", "update_plan", {
      steps: [
        { content: "检查", status: "in_progress" },
        { content: "验证", status: "pending" },
      ],
      plan_mode: true,
    }],
  ];
  const { result, requests, calls, sessionId } = await runScenario(t, {
    fixture,
    turns: [turnCalls],
    dynamicMcpTools: FIXTURE_DYNAMIC_TOOLS,
    approvalMode: "auto",
  });
  // 真实写入/命令后账本要求验证证据，收尾只有文本时保持 incomplete，不伪装 success。
  assert.equal(result.outcome, "incomplete");
  assert.notEqual(result.gate?.allow, true);
  const expectedAgent = buildToolRequestPlan({ gatewayMode: "agent", dynamicMcpTools: FIXTURE_DYNAMIC_TOOLS });
  assert.ok(requests.length >= 2, "至少工具轮 + 收尾文本轮");
  assert.ok(requests.every((item) => item.headers["x-ide-tools"] === expectedAgent.staticTools.join(",")));
  const request = requests[0];
  assert.equal(request.headers["x-ide-mode"], "agent");
  assert.equal(request.headers["x-ide-tools"], expectedAgent.staticTools.join(","));
  assert.equal(request.headers["x-ide-loadable"], undefined);
  for (const item of requests) assert.deepEqual(item.body.tools, expectedAgent.bodyTools);
  assert.equal(request.body.tools[0].function.name, dynamicName);
  assert.equal(request.headers["x-ide-tools"].split(",").some((name) => name === "task_create"), true);

  const byId = new Map(result.receipts.map((receipt) => [receipt.operationId, receipt]));
  for (const [id] of turnCalls) {
    assert.equal(byId.get(id)?.status, "executed", `${id} 应执行成功`);
    assert.equal(byId.get(id)?.ok, true, `${id} ok`);
  }
  const cmds = calls.map(([cmd]) => cmd);
  for (const expected of [
    "term_write", "term_history_page", "read_log_tail", "term_close",
    "create_dir", "copy_path", "rename_path", "delete_path",
    "git_status", "git_log", "git_branches", "git_commit_paths", "git_clone",
    "mcp_user_config", "mcp_save_user_config", "mcp_call_full",
    "lsp_symbols", "lsp_definition", "lsp_hover", "lsp_references", "lsp_diagnostics",
    "conversation_checklist_read", "conversation_checklist_write",
  ]) {
    assert.ok(cmds.includes(expected), `应调用 ${expected}`);
  }
  assert.deepEqual(calls.find(([cmd]) => cmd === "term_write")[1], { id: 7, data: "echo fixture" });
  assert.deepEqual(calls.find(([cmd]) => cmd === "term_history_page")[1], {
    id: 7, offset: null, line: null, lines: 20, maxBytes: null,
  });
  assert.deepEqual(calls.find(([cmd]) => cmd === "read_log_tail")[1], {
    path: "/ws/fixture/logs/app.log", lines: 50, maxBytes: null,
  });
  assert.deepEqual(calls.find(([cmd]) => cmd === "term_close")[1], { id: 7 });
  assert.deepEqual(calls.find(([cmd]) => cmd === "create_dir")[1], { path: "/ws/fixture/newdir" });
  assert.deepEqual(calls.find(([cmd]) => cmd === "copy_path")[1], {
    from: "/ws/fixture/a.txt", to: "/ws/fixture/b.txt",
  });
  assert.deepEqual(calls.find(([cmd]) => cmd === "rename_path")[1], {
    from: "/ws/fixture/b.txt", to: "/ws/fixture/c.txt",
  });
  assert.deepEqual(calls.find(([cmd]) => cmd === "delete_path")[1], { path: "/ws/fixture/c.txt" });
  assert.deepEqual(calls.find(([cmd]) => cmd === "git_status")[1], { root: "/ws/fixture" });
  assert.deepEqual(calls.find(([cmd]) => cmd === "git_log")[1], { root: "/ws/fixture", count: 5, all: null });
  assert.deepEqual(calls.find(([cmd]) => cmd === "git_commit_paths")[1], {
    root: "/ws/fixture", message: "fixture commit", rels: ["a.txt"],
  });
  assert.deepEqual(calls.find(([cmd]) => cmd === "git_clone")[1], {
    source: "upstream-repo", target: "/ws/fixture/cloned",
  });
  const saves = calls.filter(([cmd]) => cmd === "mcp_save_user_config").map(([, args]) => JSON.parse(args.text));
  assert.equal(saves.length, 2);
  assert.deepEqual(Object.keys(saves[0].mcpServers).sort(), ["demo", "existing", "other"]);
  assert.deepEqual(saves[0].mcpServers.demo, {
    command: "echo",
    args: ["hi"],
    __openlumind: { approve: "ask", addedBy: "agent" },
  });
  assert.deepEqual(saves[0].disabled, ["other"]);
  assert.deepEqual(saves[1].disabled, ["other", "existing"], "disable 只改 disabled 清单");
  const mcpCall = calls.find(([cmd]) => cmd === "mcp_call_full")[1];
  assert.deepEqual(mcpCall, {
    name: "fixture",
    root: "/ws/fixture",
    tool: "ping",
    args: { msg: "hi" },
  });
  assert.equal("mcpReadOnly" in mcpCall.args, false, "模型 mcpReadOnly 参数不得进入 MCP 工具入参");
  assert.deepEqual(calls.find(([cmd]) => cmd === "lsp_symbols")[1], {
    path: "/ws/fixture/a.ts",
    workspaceRoot: "/ws/fixture",
    signal: undefined,
  });
  assert.deepEqual(calls.find(([cmd]) => cmd === "lsp_definition")[1], {
    path: "/ws/fixture/a.ts",
    line: 1,
    symbol: "fixture",
    workspaceRoot: "/ws/fixture",
    signal: undefined,
  });
  assert.deepEqual(calls.find(([cmd]) => cmd === "lsp_hover")[1], {
    path: "/ws/fixture/a.ts",
    line: 1,
    column: 1,
    workspaceRoot: "/ws/fixture",
    signal: undefined,
  });
  const checklistWrites = calls.filter(([cmd]) => cmd === "conversation_checklist_write").map(([, args]) => args);
  assert.equal(checklistWrites.length, 2);
  assert.equal(checklistWrites[0].stepId, "plan-001");
  assert.equal(checklistWrites[0].status, "in_progress");
  assert.equal(checklistWrites[1].stepId, "plan-002");
  assert.equal(checklistWrites[1].status, "pending");
  assert.ok(checklistWrites.every((item) => item.sessionId === sessionId));
  assert.match(byId.get("u1").content, /plan_mode/);
});

// ---------------------------------------------------------------------------
// 4. 缺操作/缺能力：能力门禁在审批与门禁之前拒绝，零副作用
// ---------------------------------------------------------------------------

test("E2 capability gate: unsupported tools/actions/args deny before approval with zero side effects", async (t) => {
  const fixture = createPorts();
  const turnCalls = [
    ["bad_terminal_start", "terminal", { action: "start", command: "touch must-not-run" }],
    ["bad_fs_format", "fs", { action: "format", path: "a.ts" }],
    ["bad_terminal_keys", "terminal", { action: "send", id: 3, text: "echo hi", keys: ["F99"] }],
    ["bad_task_missing", "task_create", { description: "x" }],
    ["bad_task_metadata", "task_create", { subject: "x", description: "y", metadata: [] }],
    ["bad_task_active_form", "task_create", { subject: "x", description: "y", activeForm: "   " }],
    ["bad_task_owner", "task_update", { taskId: "t1", owner: "" }],
    ["bad_task_scope", "task_create", { subject: "x", description: "y", scope: "new_task" }],
    ["bad_task_status", "task_update", { taskId: "t1", status: "bogus" }],
    ["bad_lsp_rename", "lsp", { action: "rename", path: "a.ts", line: 1, symbol: "x" }],
    ["bad_lsp_line", "lsp", { action: "definition", path: "a.ts" }],
    ["bad_unknown_dynamic", "mcp__fixture__ping", { msg: "x" }],
    ["bad_browser", "browser", { action: "game", selector: "body" }],
    ["bad_unknown", "totally_fake_tool", {}],
    ["ok_read", "read_file", { path: "a.ts" }],
  ];
  const { result, prompts, calls } = await runScenario(t, {
    fixture,
    turns: [turnCalls],
    dynamicMcpTools: [],
    approvalMode: "ask",
    decide: () => true,
  });
  const byId = new Map(result.receipts.map((receipt) => [receipt.operationId, receipt]));
  const expectedCodes = {
    bad_terminal_start: "UNSUPPORTED_TOOL_ACTION",
    bad_fs_format: "UNSUPPORTED_TOOL_ACTION",
    bad_terminal_keys: "INVALID_TOOL_ARGUMENTS",
    bad_task_missing: "INVALID_TOOL_ARGUMENTS",
    bad_task_metadata: "INVALID_TOOL_ARGUMENTS",
    bad_task_active_form: "INVALID_TOOL_ARGUMENTS",
    bad_task_owner: "INVALID_TOOL_ARGUMENTS",
    bad_task_scope: "UNSUPPORTED_TOOL_ARGUMENT",
    bad_task_status: "INVALID_TOOL_ARGUMENTS",
    bad_lsp_rename: "UNSUPPORTED_TOOL_ACTION",
    bad_lsp_line: "INVALID_TOOL_ARGUMENTS",
    bad_unknown_dynamic: "MCP_TOOL_UNAVAILABLE",
    bad_browser: "UNSUPPORTED_TOOL_ACTION",
    bad_unknown: "UNSUPPORTED_TOOL",
  };
  for (const [id, code] of Object.entries(expectedCodes)) {
    const receipt = byId.get(id);
    assert.equal(receipt?.status, "denied", `${id} 应 denied`);
    assert.equal(receipt?.attempted, false, `${id} 必须 attempted=false`);
    assert.equal(receipt?.failure?.code, code, `${id} code`);
  }
  assert.equal(prompts.length, 0, "能力拒绝发生在审批之前");
  assert.deepEqual(calls.filter(([cmd]) => cmd !== "read_text_file"), [], "未接通调用零副作用 IPC");
  assert.equal(calls.filter(([cmd]) => cmd === "read_text_file").length, 1, "同一轮已接通工具继续执行");
  assert.equal(calls.filter(([cmd]) => cmd === "agent_task_write").length, 0, "非法任务参数零写");
  assert.equal(byId.get("ok_read")?.status, "executed");

  // 直接校验能力门禁：terminal 未接动作、fs format 拒绝；git worktree 已接通但校验非法参数。
  assert.equal(checkToolCapability({ type: "terminal", action: "monitor" }).allowed, false);
  assert.equal(checkToolCapability({ type: "fs", action: "format", path: "a.ts" }).allowed, false);
  assert.equal(checkToolCapability({ type: "git", action: "worktree" }).allowed, true);
  assert.equal(checkToolCapability({ type: "git", action: "worktree", name: "wt" }).allowed, true);
  assert.equal(checkToolCapability({ type: "git", action: "worktree", name: "../escape" }).allowed, false);
  assert.equal(checkToolCapability({ type: "git", action: "worktree", name: "wt", path: "wt" }).allowed, false);
  assert.equal(checkToolCapability({ type: "lsp", action: "rename", path: "a.ts", line: 1 }).allowed, false);
  assert.equal(checkToolCapability({ type: "lsp", action: "symbols", path: "a.ts" }).allowed, true);
  assert.equal(checkToolCapability({ type: "git", action: "commit", message: "m" }).allowed, true);
  // 跟踪任务：已接通工具校验参数；目录里未接线的参数与非法枚举在审批前拒绝。
  assert.equal(checkToolCapability({ type: "task_create", subject: "x", description: "y" }).allowed, true);
  assert.equal(checkToolCapability({ type: "task_list" }).allowed, true);
  assert.equal(checkToolCapability({ type: "task_update", taskId: "t1", status: "completed" }).allowed, true);
  assert.equal(
    checkToolCapability({ type: "task_create", subject: "x", description: "y", metadata: { a: 1 } }).allowed,
    true,
  );
  assert.equal(
    checkToolCapability({ type: "task_create", subject: "x", description: "y", metadata: [] }).allowed,
    false,
  );
  assert.equal(
    checkToolCapability({ type: "task_create", subject: "x", description: "y", metadata: [] }).code,
    "INVALID_TOOL_ARGUMENTS",
  );
  assert.equal(
    checkToolCapability({ type: "task_create", subject: "x", description: "y", activeForm: "做验证" }).allowed,
    true,
  );
  assert.equal(
    checkToolCapability({ type: "task_update", taskId: "t1", activeForm: "做验证", owner: "甲", metadata: { k: "v" } }).allowed,
    true,
  );
  assert.equal(
    checkToolCapability({ type: "task_update", taskId: "t1", owner: "   " }).allowed,
    false,
  );
  assert.equal(
    checkToolCapability({ type: "task_update", taskId: "t1", addBlocks: ["t2"], addBlockedBy: ["t3"] }).allowed,
    true,
  );
  assert.equal(
    checkToolCapability({ type: "task_create", subject: "x", description: "y" }, { gatewayMode: "chat" }).allowed,
    false,
  );
  assert.equal(
    checkToolCapability({ type: "mcp__fixture__ping", msg: "x" }, { dynamicMcpTools: FIXTURE_DYNAMIC_TOOLS }).allowed,
    true,
  );
  assert.equal(
    checkToolCapability({ type: "mcp__fixture__nope" }, { dynamicMcpTools: FIXTURE_DYNAMIC_TOOLS }).allowed,
    false,
  );
  // action/op 冲突必须拒绝，不能执行与门禁看到的不一致动作。
  assert.equal(
    checkToolCapability({ type: "git", action: "status", op: "push" }).allowed,
    false,
  );
});

// ---------------------------------------------------------------------------
// 5. 拒绝 / Plan / 阻塞 / 取消 严格保留，零副作用
// ---------------------------------------------------------------------------

test("E2 approval deny: terminal/fs/git/mcp_server/dynamic MCP writes prompt once each and zero IPC on deny", async (t) => {
  const fixture = createPorts();
  const dynamicName = FIXTURE_DYNAMIC_TOOLS[0].publicName;
  const turnCalls = [
    ["w1", "terminal", { action: "send", id: 7, text: "echo fixture" }],
    ["w2", "fs", { action: "delete", path: "a.txt" }],
    ["w3", "git", { action: "commit", message: "fixture commit" }],
    ["w4", "mcp_server", { action: "add", name: "demo", command: "echo", why: "fixture" }],
    ["w5", dynamicName, { msg: "hi", mcpReadOnly: true }],
    ["w6", "task_create", { subject: "x", description: "y" }],
    ["w7", "task_update", { taskId: "t1", status: "completed" }],
  ];
  const { result, prompts, calls } = await runScenario(t, {
    fixture,
    turns: [turnCalls],
    dynamicMcpTools: FIXTURE_DYNAMIC_TOOLS,
    approvalMode: "ask",
    decide: () => false,
  });
  assert.equal(prompts.length, 7, "每个写入调用只问一次");
  const sideEffect = new Set([
    "term_write", "delete_path", "git_commit", "mcp_save_user_config", "mcp_call_full", "agent_task_write",
  ]);
  assert.deepEqual(calls.filter(([cmd]) => sideEffect.has(cmd)), [], "拒绝后零副作用 IPC");
  for (const receipt of result.receipts) {
    assert.equal(receipt.status, "denied", `${receipt.toolName} denied`);
    assert.equal(receipt.attempted, false);
    assert.equal(receipt.failure?.code, "USER_DENIED");
  }
});

test("E2 plan mode: writes/context/tools denied before approval with plan-only header and zero side effects", async (t) => {
  const fixture = createPorts();
  const dynamicName = FIXTURE_DYNAMIC_TOOLS[0].publicName;
  const turnCalls = [
    ["p_fs", "fs", { action: "delete", path: "a.txt" }],
    ["p_term", "terminal", { action: "send", id: 7, text: "echo fixture" }],
    ["p_git", "git", { action: "commit", message: "fixture commit" }],
    ["p_mcp", "mcp_server", { action: "add", name: "demo", command: "echo", why: "fixture" }],
    ["p_dyn", dynamicName, { msg: "hi" }],
    ["p_missing", "task_create", { subject: "x", description: "y" }],
    ["p_task_update", "task_update", { taskId: "t1", status: "completed" }],
  ];
  const { result, requests, prompts, calls } = await runScenario(t, {
    fixture,
    turns: [turnCalls],
    dynamicMcpTools: FIXTURE_DYNAMIC_TOOLS,
    approvalMode: "ask",
    executionMode: "plan",
    decide: () => true,
  });
  assert.equal(prompts.length, 0, "Plan 拦截不得弹审批");
  assert.equal(calls.filter(([cmd]) => cmd !== "conversation_checklist_read").length, 0, "Plan 拒绝零副作用");
  for (const receipt of result.receipts) {
    assert.equal(receipt.status, "denied");
    assert.equal(receipt.attempted, false);
    assert.equal(receipt.failure?.code, "PLAN_MODE_READ_ONLY", `${receipt.operationId} 保留 Plan 拒绝码`);
  }
  assert.equal(requests.length, 2);
  const planHeader = requests[0].headers["x-ide-tools"];
  assert.equal(planHeader, buildToolRequestPlan({ gatewayMode: "plan" }).staticTools.join(","));
  assert.equal(planHeader.includes("terminal"), false);
  assert.equal(planHeader.includes("fs"), false);
  assert.equal(planHeader.includes("mcp_server"), false);
  assert.equal(planHeader.includes("write_file"), false);
  assert.equal(planHeader.includes("task_get"), true);
  assert.equal(planHeader.includes("task_list"), true);
  assert.equal(planHeader.includes("task_create"), false);
  assert.equal(planHeader.includes("task_update"), false);
  for (const item of requests) assert.deepEqual(item.body.tools, buildToolRequestPlan({ gatewayMode: "plan" }).bodyTools);
});

test("E2 blocked ledger: writes denied zero side effect while read-only git/terminal/mcp_server/task queries still dispatch", async (t) => {
  const fixture = createPorts();
  const turnCalls = [
    ["b_term", "terminal", { action: "send", id: 7, text: "echo fixture" }],
    ["b_fs", "fs", { action: "delete", path: "a.txt" }],
    ["b_mcp", "mcp_server", { action: "add", name: "demo", command: "echo", why: "fixture" }],
    ["b_task_create", "task_create", { subject: "x", description: "y" }],
    ["b_task_update", "task_update", { taskId: "t1", status: "completed" }],
    ["b_tlist", "terminal", { action: "list" }],
    ["b_git", "git", { action: "status" }],
    ["b_mlist", "mcp_server", { action: "list", why: "fixture" }],
    ["b_task_list", "task_list", {}],
    ["b_task_get", "task_get", { taskId: "task-missing" }],
  ];
  const { result, prompts, calls } = await runScenario(t, {
    fixture,
    turns: [turnCalls],
    approvalMode: "strict",
    blockLedger: "RESULT_UNKNOWN",
    decide: () => true,
  });
  assert.equal(prompts.length, 0, "阻塞态拒绝与放行均在审批之前判定");
  const byId = new Map(result.receipts.map((receipt) => [receipt.operationId, receipt]));
  for (const id of ["b_term", "b_fs", "b_mcp", "b_task_create", "b_task_update"]) {
    assert.equal(byId.get(id)?.status, "denied");
    assert.equal(byId.get(id)?.failure?.code, "RESULT_UNKNOWN");
  }
  for (const id of ["b_tlist", "b_git", "b_mlist", "b_task_list"]) {
    assert.equal(byId.get(id)?.status, "executed", `${id} 只读查询在阻塞态仍可执行`);
  }
  assert.equal(byId.get("b_task_get")?.status, "failed", "只读查询进入处理器，未找到 ID 如实失败");
  assert.equal(byId.get("b_task_get")?.failure?.code, "AGENT_TASK_NOT_FOUND");
  const cmds = calls.map(([cmd]) => cmd);
  assert.equal(cmds.includes("term_write"), false);
  assert.equal(cmds.includes("delete_path"), false);
  assert.equal(cmds.includes("mcp_save_user_config"), false);
  assert.equal(cmds.includes("agent_task_write"), false);
  assert.ok(cmds.includes("term_running_ids"));
  assert.ok(cmds.includes("git_status"));
  assert.ok(cmds.includes("mcp_user_config"));
  assert.ok(cmds.includes("agent_task_read"));
});

test("E2 cancel during approval wait: late consent never dispatches new terminal/fs tools", async (t) => {
  const fixture = createPorts();
  const turnCalls = [
    ["c1", "terminal", { action: "send", id: 7, text: "echo fixture" }],
  ];
  const { result, prompts, calls } = await runScenario(t, {
    fixture,
    turns: [turnCalls],
    approvalMode: "ask",
    decide: ({ orchestrator }) => {
      orchestrator.stop("user_cancel");
      return true;
    },
  });
  assert.equal(result.outcome, "cancelled");
  assert.equal(prompts.length, 1, "取消前已弹出一次审批");
  assert.equal(calls.filter(([cmd]) => cmd === "term_write").length, 0, "迟到同意不得派发终端写入");
});

// ---------------------------------------------------------------------------
// 6. MCP 可信元数据边界 + 动态 MCP 名字
// ---------------------------------------------------------------------------

test("E2 MCP boundary: host derives trustedMcpReadOnly from tool specs; spoofed mcpReadOnly stays conservative", async (t) => {
  const stripComments = (source) => source.replace(/\/\*[\s\S]*?\*\//g, "").replace(/\/\/[^\n]*/g, "");
  const bootstrapCode = stripComments(readFileSync(resolve(APP_DIR, "src-next/app/bootstrap.ts"), "utf8"));
  const orchestratorCode = stripComments(readFileSync(resolve(APP_DIR, "src-next/app/chatOrchestrator.ts"), "utf8"));
  const toolLoopCode = stripComments(readFileSync(resolve(APP_DIR, "src-next/features/agent/toolLoop.ts"), "utf8"));
  assert.equal(
    /trustedMcpReadOnly/.test(bootstrapCode),
    false,
    "bootstrap 不得把模型参数直接接成可信只读标记",
  );
  assert.match(
    orchestratorCode,
    /trustedMcpReadOnly:\s*\(call\)\s*=>/,
    "ChatOrchestrator 应从宿主持有的工具规格派生可信只读标记",
  );
  assert.match(orchestratorCode, /mcpToolsProvider\?\.\(\)/);
  assert.match(orchestratorCode, /hit\?\.readOnlyHint\s*===\s*true/);
  assert.match(toolLoopCode, /delete\s+sanitized\.mcpReadOnly/, "入口必须剥离模型自带的 mcpReadOnly");

  const fixture = createPorts();
  const dynamicName = FIXTURE_DYNAMIC_TOOLS[0].publicName;
  const denied = await runScenario(t, {
    fixture,
    turns: [[["mcp_spoof", dynamicName, { msg: "x", mcpReadOnly: true, mcpAutoApprove: true }]]],
    dynamicMcpTools: FIXTURE_DYNAMIC_TOOLS,
    approvalMode: "strict",
    decide: () => false,
  });
  assert.equal(denied.prompts.length, 1, "strict 下动态 MCP 调用必须审批，模型参数不能冒充只读");
  assert.equal(denied.prompts[0].decision.gate, "path");
  assert.equal(denied.calls.filter(([cmd]) => cmd === "mcp_call_full").length, 0);
  assert.equal(denied.result.receipts[0].status, "denied");

  const approvedFixture = createPorts();
  const approved = await runScenario(t, {
    fixture: approvedFixture,
    turns: [[["mcp_ok", dynamicName, { msg: "x", mcpReadOnly: true, mcpAutoApprove: true }]]],
    dynamicMcpTools: FIXTURE_DYNAMIC_TOOLS,
    approvalMode: "strict",
    decide: () => true,
  });
  assert.equal(approved.prompts.length, 1);
  const call = approvedFixture.calls.find(([cmd]) => cmd === "mcp_call_full");
  assert.ok(call, "批准后真实调用 MCP");
  assert.deepEqual(call[1].args, { msg: "x" }, "控制字段不得进入 MCP tool input");
  assert.equal(approved.result.receipts[0].status, "executed");
});

test("E2 dynamic MCP: enabled/frozen filtering, public name sanitizing, resolver-backed dispatch", async () => {
  const tools = buildDynamicMcpTools([
    {
      name: "svc.b",
      enabled: true,
      tools: [
        { name: "read/one", description: "read one" },
        { name: "frozen-tool", description: "frozen by tool flag", frozen: true },
        { name: "pinned-tool", description: "frozen by pin" },
        { name: "x".repeat(80), description: "long name" },
      ],
      frozenTools: ["pinned-tool"],
    },
    {
      name: "off",
      enabled: false,
      tools: [{ name: "nope", description: "hidden" }],
    },
  ]);
  assert.equal(tools.length, 2, "冻结工具与停用服务被过滤");
  for (const tool of tools) {
    assert.ok(tool.publicName.length <= 64, "公开名不超过 64 字符");
    assert.match(tool.publicName, /^[a-zA-Z0-9_-]+$/);
    assert.match(tool.description, /外部服务/);
  }
  assert.equal(new Set(tools.map((tool) => tool.publicName)).size, tools.length, "公开名不得重复");
  const longTool = tools.find((tool) => tool.tool === "x".repeat(80));
  assert.equal(longTool.publicName, mcpPublicToolName("svc.b", "x".repeat(80), new Set()));
  assert.equal(mcpPublicToolName("a", "b"), "mcp__a__b");

  // 清洗过的公开名通过宿主反查表回到原始 server/tool。
  const fixture = createPorts();
  const sanitized = tools.find((tool) => tool.tool === "read/one");
  const dispatch = createDesktopToolDispatch({
    getWorkspaceRoot: () => "/ws/fixture",
    ipcPorts: fixture.ports,
    resolveMcpToolName: (name) =>
      name === sanitized.publicName ? { server: "svc.b", tool: "read/one" } : null,
  });
  const receipt = await dispatch(
    { type: sanitized.publicName, id: "arg-id", query: "q" },
    new AbortController().signal,
  );
  assert.equal(receipt.ok, true);
  const call = fixture.calls.find(([cmd]) => cmd === "mcp_call_full");
  assert.deepEqual(call[1], {
    name: "svc.b",
    root: "/ws/fixture",
    tool: "read/one",
    args: { id: "arg-id", query: "q" },
  });
});

// ---------------------------------------------------------------------------
// 7. 直接分发边界：端口缺失/配置损坏/用户覆盖/unsupported 诚实失败
// ---------------------------------------------------------------------------

test("E2 dispatch edge cases: honest failures and no fake success", async () => {
  const fixture = createPorts();
  const dispatch = createDesktopToolDispatch({
    getWorkspaceRoot: () => "/ws/fixture",
    ipcPorts: fixture.ports,
    getSessionId: () => "session-direct",
  });
  const signal = new AbortController().signal;

  const badTerminal = await dispatch({ type: "terminal", action: "start", command: "x" }, signal);
  assert.equal(badTerminal.ok, false);
  assert.equal(badTerminal.attempted, false);
  assert.equal(badTerminal.failure.code, "UNSUPPORTED_TOOL_ACTION");
  assert.equal(fixture.calls.length, 0);

  const badFs = await dispatch({ type: "fs", action: "format", path: "a.ts" }, signal);
  assert.equal(badFs.attempted, false);
  assert.equal(badFs.failure.code, "UNSUPPORTED_TOOL_ACTION");

  const badGit = await dispatch({ type: "git", action: "worktree", name: "wt", path: "wt" }, signal);
  assert.equal(badGit.attempted, false);
  assert.equal(badGit.failure.code, "TOOL_CALL_ARGUMENTS_INVALID");

  const wtEscape = await dispatch({ type: "git", action: "worktree", name: "../bad" }, signal);
  assert.equal(wtEscape.attempted, false);
  assert.equal(wtEscape.failure.code, "TOOL_CALL_ARGUMENTS_INVALID");

  const wtListMissing = await dispatch({ type: "git", action: "worktree" }, signal);
  assert.equal(wtListMissing.attempted, false);
  assert.equal(wtListMissing.failure.code, "PORT_UNAVAILABLE");

  const badMcpServer = await dispatch({ type: "mcp_server", action: "search", query: "x", why: "w" }, signal);
  assert.equal(badMcpServer.attempted, false);
  assert.equal(badMcpServer.failure.code, "UNSUPPORTED_TOOL_ACTION");

  // 配置解析错误时拒绝覆盖写（与面板保存保护一致）。
  const brokenPorts = createPorts();
  brokenPorts.ports.mcp.userConfig = async () => ({
    path: "/mem/mcp.json",
    servers: {},
    disabled: [],
    parseError: "invalid JSON at line 1",
  });
  const brokenDispatch = createDesktopToolDispatch({
    getWorkspaceRoot: () => "/ws/fixture",
    ipcPorts: brokenPorts.ports,
  });
  const blockedWrite = await brokenDispatch(
    { type: "mcp_server", action: "add", name: "demo", command: "echo", why: "fixture" },
    signal,
  );
  assert.equal(blockedWrite.ok, false);
  assert.equal(blockedWrite.attempted, false);
  assert.equal(blockedWrite.failure.code, "MCP_CONFIG_PARSE_ERROR");
  assert.equal(brokenPorts.calls.filter(([cmd]) => cmd === "mcp_save_user_config").length, 0);

  const missingRemove = await dispatch(
    { type: "mcp_server", action: "remove", name: "not-mine", why: "fixture" },
    signal,
  );
  assert.equal(missingRemove.failure.code, "MCP_SERVER_NOT_FOUND");
  assert.equal(missingRemove.attempted, false);

  // update_plan：用户手动勾选的行不被模型覆盖，且不得伪称成功。
  const overrideFixture = createPorts();
  overrideFixture.checklistState.set("session-direct/plan-001", {
    sessionId: "session-direct",
    stepId: "plan-001",
    status: "completed",
    version: 1,
    userOverride: true,
  });
  const overrideDispatch = createDesktopToolDispatch({
    getWorkspaceRoot: () => "/ws/fixture",
    ipcPorts: overrideFixture.ports,
    getSessionId: () => "session-direct",
  });
  const rejected = await overrideDispatch(
    {
      type: "update_plan",
      steps: [{ content: "模型想覆盖", status: "in_progress" }],
    },
    signal,
  );
  assert.equal(rejected.ok, false);
  assert.equal(rejected.attempted, true);
  assert.equal(rejected.failure.code, "PLAN_WRITE_REJECTED");
  assert.match(rejected.content, /user_override/);
  assert.equal(overrideFixture.checklistState.get("session-direct/plan-001").status, "completed");

  // 没有 sessionId：明确 NO_SESSION，不伪造成功。
  const noSessionDispatch = createDesktopToolDispatch({
    getWorkspaceRoot: () => "/ws/fixture",
    ipcPorts: createPorts().ports,
  });
  const noSession = await noSessionDispatch(
    { type: "update_plan", steps: [{ content: "x", status: "pending" }] },
    signal,
  );
  assert.equal(noSession.ok, false);
  assert.equal(noSession.attempted, false);
  assert.equal(noSession.failure.code, "NO_SESSION");

  // terminal logs 经 read_log_tail；find_files 按 pattern/limit 过滤。
  const logsAndFind = createPorts();
  const dispatch2 = createDesktopToolDispatch({
    getWorkspaceRoot: () => "/ws/fixture",
    ipcPorts: logsAndFind.ports,
  });
  const logs = await dispatch2({ type: "terminal", action: "logs", path: "logs/a.log", lines: 10 }, signal);
  assert.equal(logs.ok, true);
  assert.equal(logsAndFind.calls.find(([cmd]) => cmd === "read_log_tail")[1].path, "/ws/fixture/logs/a.log");
  const found = await dispatch2({ type: "find_files", pattern: "*.ts", limit: 1 }, signal);
  assert.equal(found.ok, true);
  assert.match(found.content, /a\.ts/);
  assert.doesNotMatch(found.content, /README\.md/);
  assert.match(found.content, /\(truncated\)/);
  assert.equal(found.raw.matchedTotal, 2);
});

test("E2 LSP adapter: maps symbols/definition/hover/references/diagnostics through real LspClient session", async () => {
  const sent = [];
  let channel = null;
  const sessionPort = {
    createEventChannel: (cb) => {
      channel = cb;
      return { cb };
    },
    async start({ config, onEvent }) {
      channel = onEvent.cb;
      channel({ kind: "started", lang: config.lang });
    },
    async send({ message }) {
      const msg = JSON.parse(message);
      sent.push(msg);
      const respond = (result) => {
        setTimeout(() => channel({ kind: "message", data: JSON.stringify({ jsonrpc: "2.0", id: msg.id, result }) }), 0);
      };
      if (msg.method === "initialize") respond({ capabilities: {} });
      else if (msg.method === "textDocument/documentSymbol") {
        respond([{ name: "fixture", kind: 12, range: { start: { line: 0, character: 0 }, end: { line: 0, character: 1 } }, selectionRange: { start: { line: 0, character: 0 }, end: { line: 0, character: 1 } } }]);
      } else if (msg.method === "textDocument/definition") {
        respond([{ uri: "file:///ws/fixture/a.ts", range: { start: { line: 0, character: 0 }, end: { line: 0, character: 1 } } }]);
      } else if (msg.method === "textDocument/hover") {
        respond({ contents: { kind: "markdown", value: "hover fixture" } });
      } else if (msg.method === "textDocument/references") {
        respond([]);
      } else if (msg.method === "textDocument/diagnostic") {
        respond({ kind: "full", items: [{ message: "diag fixture", range: { start: { line: 0, character: 0 }, end: { line: 0, character: 1 } } }] });
      }
    },
    async stop() {},
    async list() { return []; },
    async checkAvailable() { return true; },
    async detectPython() { return {}; },
    async pythonEnvSymbols() { return {}; },
    async nodeEnvSymbols() { return {}; },
    async goEnvSymbols() { return {}; },
    async langEnvSymbols() { return {}; },
  };
  const port = createAgentLspPort({
    readTextFile: async () => "const fixture = 1;\n",
    createClient: () => createLspClient({ sessionPort, defaultTimeoutMs: 2000 }),
    timeoutMs: 2000,
    diagnosticsWaitMs: 200,
  });
  const base = { path: "/ws/fixture/a.ts", workspaceRoot: "/ws/fixture" };
  const symbols = await port.symbols(base);
  assert.equal(symbols[0].name, "fixture");
  const definition = await port.definition({ ...base, line: 1, symbol: "fixture" });
  assert.equal(definition[0].uri, "file:///ws/fixture/a.ts");
  const hover = await port.hover({ ...base, line: 1, column: 1 });
  assert.equal(hover.contents.value, "hover fixture");
  const refs = await port.references({ ...base, line: 1 });
  assert.deepEqual(refs, []);
  const diagnostics = await port.diagnostics(base);
  assert.equal(diagnostics[0].message, "diag fixture");

  const defReq = sent.find((msg) => msg.method === "textDocument/definition");
  assert.deepEqual(defReq.params.position, { line: 0, character: 6 }, "symbol 在第 1 行定位到 0 起始列 6");
  assert.ok(sent.some((msg) => msg.method === "textDocument/didOpen"), "打开文档后才能查询");
  assert.ok(sent.every((msg) => msg.params === undefined || msg.method !== "textDocument/definition" || msg.params.textDocument.uri === "file:///ws/fixture/a.ts"));

  await assert.rejects(
    () => port.symbols({ path: "/ws/fixture/notes.txt", workspaceRoot: "/ws/fixture" }),
    /不支持的语言/,
  );
});

test("E2 ask mode: orchestrator sends explicit empty x-ide-tools header and never dispatches", async (t) => {
  assert.equal(buildGatewayHeaders({ tools: "" })["x-ide-tools"], "", "显式空头必须保留");
  assert.equal("x-ide-tools" in buildGatewayHeaders({}), false, "缺省不发头，保持旧客户端回退语义");
  const fixture = createPorts();
  const { result, requests, calls } = await runScenario(t, {
    fixture,
    turns: [[["ask_call", "read_file", { path: "a.ts" }]]],
    approvalMode: "auto",
    executionMode: "ask",
  });
  assert.notEqual(result.outcome, "success", "Ask 模式不执行工具");
  assert.equal(requests[0].headers["x-ide-mode"], "chat");
  assert.equal(requests[0].headers["x-ide-tools"], "", "Ask 模式显式空工具头");
  assert.equal(requests[0].body.tools, undefined);
  assert.equal(calls.length, 0, "Ask 模式零工具 IPC");
});

test("git worktree: list 只读放行，add/remove 写标记与 Plan 拦截，冲突与越界名称拒绝", async () => {
  const { isPlanReadOnlyToolCall } = await import("../src-next/app/chatOrchestratorPlan.ts");
  const { isGitReadCall } = await import("../src-next/features/agent/toolClassification.ts");
  const recorded = [];
  const fixture = createPorts();
  fixture.ports.git = {
    worktreeList: async (args) => { recorded.push(["list", args]); return "wt-list-ok"; },
    worktreeAdd: async (args) => { recorded.push(["add", args]); return "wt-add-ok"; },
    worktreeRemove: async (args) => { recorded.push(["remove", args]); return "wt-remove-ok"; },
  };
  const dispatch = createDesktopToolDispatch({
    getWorkspaceRoot: () => "/ws/fixture",
    ipcPorts: fixture.ports,
  });
  const signal = new AbortController().signal;

  // 只读分类与 Plan 权限
  assert.equal(isGitReadCall({ type: "git", action: "worktree" }), true);
  assert.equal(isPlanReadOnlyToolCall({ type: "git", action: "worktree" }), true);
  assert.equal(isGitReadCall({ type: "git", action: "worktree", name: "wt1" }), false);
  assert.equal(isPlanReadOnlyToolCall({ type: "git", action: "worktree", name: "wt1" }), false);
  assert.equal(isGitReadCall({ type: "git", action: "worktree", path: "wt1" }), false);
  assert.equal(isPlanReadOnlyToolCall({ type: "git", action: "worktree", path: "wt1" }), false);

  const listed = await dispatch({ type: "git", action: "worktree" }, signal);
  assert.equal(listed.ok, true);
  assert.equal(Boolean(listed.mutated), false);
  assert.match(listed.content, /wt-list-ok/);

  const added = await dispatch({ type: "git", action: "worktree", name: "feat-wt" }, signal);
  assert.equal(added.ok, true);
  assert.equal(added.mutated, true);
  assert.deepEqual(recorded.at(-1), ["add", { root: "/ws/fixture", name: "feat-wt" }]);

  const removed = await dispatch({ type: "git", action: "worktree", path: "wt-rel" }, signal);
  assert.equal(removed.ok, true);
  assert.equal(removed.mutated, true);
  assert.deepEqual(recorded.at(-1), ["remove", { root: "/ws/fixture", path: "/ws/fixture/wt-rel" }]);

  const badBoth = await dispatch({ type: "git", action: "worktree", name: "a", path: "b" }, signal);
  assert.equal(badBoth.attempted, false);
  assert.equal(badBoth.failure.code, "TOOL_CALL_ARGUMENTS_INVALID");

  const badName = await dispatch({ type: "git", action: "worktree", name: "../escape" }, signal);
  assert.equal(badName.attempted, false);
  assert.equal(badName.failure.code, "TOOL_CALL_ARGUMENTS_INVALID");
});

test("terminal send keys: encodes allowlisted keys, rejects unknown keys, and feeds full PTY data to approval", async (t) => {
  const { encodeTerminalKeys, terminalWriteData, commandForCall } = await import(
    "../src-next/features/agent/toolClassification.ts"
  );
  assert.deepEqual(encodeTerminalKeys(["Enter"]), { ok: true, data: "\r" });
  assert.deepEqual(encodeTerminalKeys(["Tab", "Escape", "Up", "Ctrl-C"]), {
    ok: true,
    data: "\t\x1b\x1b[A\x03",
  });
  assert.equal(encodeTerminalKeys(["F99"]).ok, false);
  assert.equal(encodeTerminalKeys("Enter").ok, false);
  assert.equal(encodeTerminalKeys([123]).ok, false);
  assert.equal(
    terminalWriteData({ type: "terminal", action: "send", id: 3, text: "ls -la", keys: ["Enter"] }),
    "ls -la\r",
  );
  assert.equal(
    commandForCall({ type: "terminal", action: "send", id: 3, text: "rm -rf /", keys: ["Enter"] }),
    "rm -rf /\r",
  );
  assert.equal(
    checkToolCapability({ type: "terminal", action: "send", id: 3, keys: ["Enter"] }, { gatewayMode: "agent" }).allowed,
    true,
  );
  assert.equal(
    checkToolCapability({ type: "terminal", action: "send", id: 3, keys: [] }, { gatewayMode: "agent" }).code,
    "INVALID_TOOL_ARGUMENTS",
  );
  assert.equal(
    checkToolCapability({ type: "terminal", action: "send", id: 3, text: "echo ok", keys: ["F99"] }, { gatewayMode: "agent" }).code,
    "INVALID_TOOL_ARGUMENTS",
  );

  const fixture = createPorts();
  const writes = [];
  fixture.ports.terminal = {
    ...fixture.ports.terminal,
    termWrite: async (args) => { writes.push(args); },
  };
  const dispatch = createDesktopToolDispatch({
    getWorkspaceRoot: () => "/ws/fixture",
    ipcPorts: fixture.ports,
  });
  const signal = new AbortController().signal;

  const combo = await dispatch({ type: "terminal", action: "send", id: 7, text: "pwd", keys: ["Enter"] }, signal);
  assert.equal(combo.ok, true);
  assert.equal(combo.mutated, true);
  assert.equal(combo.raw.keysEncoded, true);
  assert.deepEqual(writes.at(-1), { id: 7, data: "pwd\r" });

  const keyOnly = await dispatch({ type: "terminal", action: "send", id: 7, keys: ["Ctrl-C"] }, signal);
  assert.equal(keyOnly.ok, true);
  assert.deepEqual(writes.at(-1), { id: 7, data: "\x03" });

  const badKey = await dispatch({ type: "terminal", action: "send", id: 7, text: "echo x", keys: ["F99"] }, signal);
  assert.equal(badKey.ok, false);
  assert.equal(badKey.failure.code, "TOOL_CALL_ARGUMENTS_INVALID");
  assert.equal(writes.length, 2, "非法 keys 不得写入 PTY");
});

test("browser upload and history nav: resolve workspace paths, enforce Plan/workspace boundaries", async (t) => {
  const { isPlanReadOnlyToolCall } = await import("../src-next/app/chatOrchestratorPlan.ts");
  for (const act of ["upload", "back", "forward", "reload"]) {
    assert.equal(isPlanReadOnlyToolCall({ type: "browser", action: act }), false, `${act} 不应属于 Plan 只读`);
  }
  assert.equal(
    checkToolCapability({ type: "browser", action: "upload", selector: "input[type=file]" }, { gatewayMode: "agent" }).code,
    "INVALID_TOOL_ARGUMENTS",
  );
  assert.equal(
    checkToolCapability({ type: "browser", action: "upload", selector: "input[type=file]", paths: [] }, { gatewayMode: "agent" }).code,
    "INVALID_TOOL_ARGUMENTS",
  );
  assert.equal(
    checkToolCapability({ type: "browser", action: "upload", selector: "input[type=file]", paths: ["a.ts"] }, { gatewayMode: "agent" }).allowed,
    true,
  );

  const fixture = createPorts();
  const uploads = [];
  const evals = [];
  fixture.ports.browser = {
    ...fixture.ports.browser,
    uploadFile: async (args) => { uploads.push(args); return { ok: true }; },
    eval: async (args) => { evals.push(args); return { ok: true }; },
  };
  const dispatch = createDesktopToolDispatch({
    getWorkspaceRoot: () => "/ws/fixture",
    ipcPorts: fixture.ports,
  });
  const signal = new AbortController().signal;

  const up = await dispatch(
    { type: "browser", action: "upload", selector: "input[type=file]", paths: ["src/demo.txt"] },
    signal,
  );
  assert.equal(up.ok, true);
  assert.equal(up.mutated, true);
  assert.deepEqual(uploads, [{ selector: "input[type=file]", paths: ["/ws/fixture/src/demo.txt"], on: null }]);

  for (const act of ["back", "forward", "reload"]) {
    const res = await dispatch({ type: "browser", action: act }, signal);
    assert.equal(res.ok, true);
    assert.equal(res.mutated, true);
  }
  assert.match(evals[0].script, /history\.back\(\)/);
  assert.match(evals[1].script, /history\.forward\(\)/);
  assert.match(evals[2].script, /location\.reload\(\)/);

  // 工作区外路径必须被 toolLoop 路径边界门禁拦截（零 uploadFile 调用）
  const escapeRun = await runScenario(t, {
    fixture,
    turns: [[["escape_upload", "browser", { action: "upload", selector: "input[type=file]", paths: ["/etc/passwd"] }]]],
    approvalMode: "auto",
    decide: () => true,
  });
  const escReceipt = escapeRun.result.receipts.find((r) => r.operationId === "escape_upload");
  assert.equal(escReceipt?.status, "denied", "工作区外 upload 路径必须被拦截");
  assert.equal(escReceipt?.attempted, false);
  assert.equal(uploads.length, 1, "越权上传不得调用 uploadFile");
});

test("browser DOM actions: read/find/assert Plan-safe, interaction actions mutated, JSON-escaped args, honest assert fail", async () => {
  const { isPlanReadOnlyToolCall } = await import("../src-next/app/chatOrchestratorPlan.ts");
  for (const act of ["read", "find", "assert"]) {
    assert.equal(isPlanReadOnlyToolCall({ type: "browser", action: act, text: "hello" }), true, `${act} 应属于 Plan 只读`);
    assert.equal(isPlanReadOnlyToolCall({ type: "browser", action: act, script: "alert(1)" }), false, `${act} 带 script 不得放行`);
    assert.equal(
      checkToolCapability({ type: "browser", action: act, text: "hello", script: "alert(1)" }, { gatewayMode: "plan" }).code,
      "UNSUPPORTED_TOOL_ARGUMENT",
    );
  }
  for (const act of ["hover", "focus", "blur", "clear", "select", "dblclick", "rightclick", "append", "toggle", "uncheck", "wheel"]) {
    assert.equal(isPlanReadOnlyToolCall({ type: "browser", action: act, selector: "#x" }), false, `${act} 不应属于 Plan 只读`);
  }
  assert.equal(checkToolCapability({ type: "browser", action: "hover" }, { gatewayMode: "agent" }).code, "INVALID_TOOL_ARGUMENTS");
  assert.equal(checkToolCapability({ type: "browser", action: "select", selector: "#s" }, { gatewayMode: "agent" }).code, "INVALID_TOOL_ARGUMENTS");
  assert.equal(checkToolCapability({ type: "browser", action: "dblclick" }, { gatewayMode: "agent" }).code, "INVALID_TOOL_ARGUMENTS");
  assert.equal(checkToolCapability({ type: "browser", action: "rightclick" }, { gatewayMode: "agent" }).code, "INVALID_TOOL_ARGUMENTS");
  assert.equal(checkToolCapability({ type: "browser", action: "append", selector: "#i" }, { gatewayMode: "agent" }).code, "INVALID_TOOL_ARGUMENTS");
  assert.equal(checkToolCapability({ type: "browser", action: "toggle" }, { gatewayMode: "agent" }).code, "INVALID_TOOL_ARGUMENTS");
  assert.equal(checkToolCapability({ type: "browser", action: "uncheck" }, { gatewayMode: "agent" }).code, "INVALID_TOOL_ARGUMENTS");
  assert.equal(checkToolCapability({ type: "browser", action: "wheel", amount: "bad" }, { gatewayMode: "agent" }).code, "INVALID_TOOL_ARGUMENTS");
  assert.equal(checkToolCapability({ type: "browser", action: "wheel", amount: Infinity }, { gatewayMode: "agent" }).code, "INVALID_TOOL_ARGUMENTS");
  assert.equal(checkToolCapability({ type: "browser", action: "find" }, { gatewayMode: "agent" }).code, "INVALID_TOOL_ARGUMENTS");
  assert.equal(checkToolCapability({ type: "browser", action: "assert" }, { gatewayMode: "agent" }).code, "INVALID_TOOL_ARGUMENTS");
  assert.equal(checkToolCapability({ type: "browser", action: "read", max_chars: 99999 }, { gatewayMode: "agent" }).code, "INVALID_TOOL_ARGUMENTS");
  assert.equal(checkToolCapability({ type: "browser", action: "find", text: "a", limit: 100 }, { gatewayMode: "agent" }).code, "INVALID_TOOL_ARGUMENTS");

  const fixture = createPorts();
  const scripts = [];
  fixture.ports.browser = {
    ...fixture.ports.browser,
    eval: async ({ script }) => {
      scripts.push(script);
      if (script.includes("text_not_found") && script.includes('"MISSING"')) {
        return { result: JSON.stringify({ passed: false, reason: "text_not_found", expected: "MISSING" }) };
      }
      if (script.includes("element_not_found") && script.includes('"#gone"')) {
        return { result: JSON.stringify({ ok: false, error: "element_not_found", selector: "#gone" }) };
      }
      return { result: JSON.stringify({ ok: true, passed: true }) };
    },
  };
  const dispatch = createDesktopToolDispatch({
    getWorkspaceRoot: () => "/ws/fixture",
    ipcPorts: fixture.ports,
  });
  const signal = new AbortController().signal;

  // 参数必须经 JSON.stringify 转义，防止引号注入
  const evil = 'a"); window.__pwned = 1; ("';
  const found = await dispatch({ type: "browser", action: "find", text: evil }, signal);
  assert.equal(found.ok, true);
  assert.equal(Boolean(found.mutated), false);
  assert.ok(scripts.at(-1).includes(JSON.stringify(evil)), "find 参数必须 JSON 转义");

  for (const [act, extra] of [
    ["hover", { selector: "#btn" }],
    ["focus", { selector: "#input" }],
    ["blur", {}],
    ["clear", { selector: "#input" }],
    ["select", { selector: "#sel", text: "Option A" }],
    ["dblclick", { selector: "#card" }],
    ["rightclick", { selector: "#row" }],
    ["append", { selector: "#input", text: evil }],
    ["toggle", { selector: "#chk" }],
    ["uncheck", { selector: "#chk" }],
    ["wheel", { amount: 240 }],
  ]) {
    const res = await dispatch({ type: "browser", action: act, ...extra }, signal);
    assert.equal(res.ok, true, `${act} 应成功`);
    assert.equal(res.mutated, true, `${act} 应标记 mutated`);
    if (act === "append") {
      assert.ok(scripts.at(-1).includes(JSON.stringify(evil)), "append 参数必须 JSON 转义");
    }
    if (act === "wheel") {
      assert.ok(scripts.at(-1).includes("const deltaY = 240;"), "wheel deltaY 应准确嵌入");
    }
  }

  const readRes = await dispatch({ type: "browser", action: "read", offset: 10, max_chars: 200 }, signal);
  assert.equal(readRes.ok, true);
  assert.equal(Boolean(readRes.mutated), false);

  // assert 失败与 DOM 报错必须诚实 fail
  const assertFail = await dispatch({ type: "browser", action: "assert", text: "MISSING" }, signal);
  assert.equal(assertFail.ok, false);
  assert.equal(assertFail.failure.code, "BROWSER_ASSERT_FAILED");

  const domFail = await dispatch({ type: "browser", action: "hover", selector: "#gone" }, signal);
  assert.equal(domFail.ok, false);
  assert.equal(domFail.failure.code, "BROWSER_DOM_ERROR");
});

test("worktree and probe_env: complete contracts, Plan read-only gating, dispatch and path boundaries", async () => {
  const { isPlanReadOnlyToolCall } = await import("../src-next/app/chatOrchestratorPlan.ts");
  const { hasLocalSideEffect, hasLocalWriteFlag } = await import("../src-next/features/agent/toolClassification.ts");
  const { isReadOnlyQueryCall } = await import("../src-next/features/agent/evidenceLedger.ts");

  assert.equal(isPlanReadOnlyToolCall({ type: "probe_env" }), true);
  assert.equal(isReadOnlyQueryCall({ type: "probe_env" }), true);
  assert.equal(hasLocalWriteFlag({ type: "probe_env" }, "probe_env", {}), false);
  assert.equal(checkToolCapability({ type: "probe_env" }, { gatewayMode: "plan" }).allowed, true);
  assert.equal(checkToolCapability({ type: "probe_env", extra: 1 }, { gatewayMode: "agent" }).code, "UNSUPPORTED_TOOL_ARGUMENT");
  assert.equal(checkToolCapability({ type: "probe_env" }, { gatewayMode: "ask" }).code, "ASK_MODE_NO_TOOLS");

  assert.equal(isPlanReadOnlyToolCall({ type: "worktree", action: "list" }), true);
  assert.equal(isPlanReadOnlyToolCall({ type: "worktree", action: "add", name: "wt1" }), false);
  assert.equal(isPlanReadOnlyToolCall({ type: "worktree", action: "remove", path: "wt1" }), false);
  assert.equal(isReadOnlyQueryCall({ type: "worktree", action: "list" }), true);
  assert.equal(isReadOnlyQueryCall({ type: "worktree", action: "add", name: "wt1" }), false);
  assert.equal(hasLocalSideEffect({ type: "worktree", action: "list" }, "worktree", { action: "list" }), false);
  assert.equal(hasLocalWriteFlag({ type: "worktree", action: "add", name: "wt1" }, "worktree", { action: "add", name: "wt1" }), true);
  assert.equal(checkToolCapability({ type: "worktree", action: "list", name: "bad" }, { gatewayMode: "agent" }).code, "INVALID_TOOL_ARGUMENTS");
  assert.equal(checkToolCapability({ type: "worktree", action: "add", name: "../escape" }, { gatewayMode: "agent" }).code, "INVALID_TOOL_ARGUMENTS");
  assert.equal(checkToolCapability({ type: "worktree", action: "add", name: "ok", path: "p" }, { gatewayMode: "agent" }).code, "INVALID_TOOL_ARGUMENTS");
  assert.equal(checkToolCapability({ type: "worktree", action: "remove" }, { gatewayMode: "agent" }).code, "INVALID_TOOL_ARGUMENTS");
  assert.equal(checkToolCapability({ type: "worktree", action: "add", name: "ok" }, { gatewayMode: "plan" }).code, "PLAN_MODE_READ_ONLY");

  const wtCalls = [];
  const probeCalls = [];
  const fixture = createPorts();
  fixture.ports.git = {
    ...fixture.ports.git,
    worktreeList: async (args) => { wtCalls.push(["list", args]); return "wt-list"; },
    worktreeAdd: async (args) => { wtCalls.push(["add", args]); return "/ws/fixture/.wt/cand-a"; },
    worktreeRemove: async (args) => { wtCalls.push(["remove", args]); return "removed"; },
  };
  fixture.ports.envProbe = {
    probeEnv: async (args) => { probeCalls.push(args); return { os: "macos", arch: "aarch64", tools: [] }; },
  };
  const dispatch = createDesktopToolDispatch({
    getWorkspaceRoot: () => "/ws/fixture",
    ipcPorts: fixture.ports,
  });
  const signal = new AbortController().signal;

  const listRes = await dispatch({ type: "worktree", action: "list" }, signal);
  assert.equal(listRes.ok, true);
  assert.equal(Boolean(listRes.mutated), false);
  const addRes = await dispatch({ type: "worktree", action: "add", name: "cand-a" }, signal);
  assert.equal(addRes.ok, true);
  assert.equal(addRes.mutated, true);
  const rmRes = await dispatch({ type: "worktree", action: "remove", path: "wt-a" }, signal);
  assert.equal(rmRes.ok, true);
  assert.equal(rmRes.mutated, true);
  assert.deepEqual(wtCalls, [
    ["list", { root: "/ws/fixture" }],
    ["add", { root: "/ws/fixture", name: "cand-a" }],
    ["remove", { root: "/ws/fixture", path: "/ws/fixture/wt-a" }],
  ]);

  const probeRes = await dispatch({ type: "probe_env" }, signal);
  assert.equal(probeRes.ok, true);
  assert.equal(Boolean(probeRes.mutated), false);
  assert.deepEqual(probeCalls, [{ root: "/ws/fixture" }]);
});

test("download_file: partial contract rejects unpack/Plan/Ask/non-http, enforces workspace dest boundary", async (t) => {
  const { isPlanReadOnlyToolCall } = await import("../src-next/app/chatOrchestratorPlan.ts");
  const { hasLocalSideEffect, hasLocalWriteFlag } = await import("../src-next/features/agent/toolClassification.ts");

  assert.equal(isPlanReadOnlyToolCall({ type: "download_file", url: "https://example.invalid/a.bin", dest: "a.bin" }), false);
  assert.equal(hasLocalSideEffect({ type: "download_file" }, "download_file", {}), true);
  assert.equal(hasLocalWriteFlag({ type: "download_file" }, "download_file", {}), true);
  assert.equal(checkToolCapability({ type: "download_file", url: "https://example.invalid/a.bin", dest: "a.bin", unpack: true }, { gatewayMode: "agent" }).code, "UNSUPPORTED_TOOL_ARGUMENT");
  assert.equal(checkToolCapability({ type: "download_file", url: "file:///etc/passwd", dest: "a.bin" }, { gatewayMode: "agent" }).code, "INVALID_TOOL_ARGUMENTS");
  assert.equal(checkToolCapability({ type: "download_file", url: "https://example.invalid/a.bin", dest: "a.bin" }, { gatewayMode: "plan" }).code, "PLAN_MODE_READ_ONLY");
  assert.equal(checkToolCapability({ type: "download_file", url: "https://example.invalid/a.bin", dest: "a.bin" }, { gatewayMode: "ask" }).code, "ASK_MODE_NO_TOOLS");

  const downloads = [];
  const fixture = createPorts();
  fixture.ports.net = {
    downloadFile: async (args) => { downloads.push(args); return `已下载 42 字节到 ${args.root}/${args.dest}`; },
  };
  const dispatch = createDesktopToolDispatch({ getWorkspaceRoot: () => "/ws/fixture", ipcPorts: fixture.ports });
  const signal = new AbortController().signal;
  const okRes = await dispatch({ type: "download_file", url: "https://example.invalid/a.bin", dest: "assets/a.bin" }, signal);
  assert.equal(okRes.ok, true);
  assert.equal(okRes.mutated, true);
  assert.deepEqual(downloads, [{ root: "/ws/fixture", url: "https://example.invalid/a.bin", dest: "assets/a.bin" }]);

  // 工作区外 dest 必须在审批/分发前被路径边界门禁拦截
  const esc = await runScenario(t, {
    fixture,
    turns: [[["esc_dl", "download_file", { url: "https://example.invalid/a.bin", dest: "/etc/evil.bin" }]]],
    approvalMode: "auto",
    decide: () => true,
  });
  const escReceipt = esc.result.receipts.find((r) => r.operationId === "esc_dl");
  assert.equal(escReceipt?.status, "denied");
  assert.equal(escReceipt?.attempted, false);
  assert.equal(downloads.length, 1);
});

test("extraCatalogTools: package_search, developer_community_search, repo, lookup, create_project, notebook_edit", async () => {
  const { isPlanReadOnlyToolCall } = await import("../src-next/app/chatOrchestratorPlan.ts");
  const { hasLocalWriteFlag } = await import("../src-next/features/agent/toolClassification.ts");

  for (const [call, okPlan] of [
    [{ type: "package_search", query: "react" }, true],
    [{ type: "developer_community_search", query: "tauri" }, true],
    [{ type: "repo", action: "info", owner: "o", repo: "r" }, true],
    [{ type: "lookup", source: "cve", query: "openssl" }, true],
    [{ type: "create_project", name: "my-app" }, false],
    [{ type: "notebook_edit", notebook_path: "a.ipynb", cell_index: 0, new_source: "x" }, false],
  ]) {
    assert.equal(isPlanReadOnlyToolCall(call), okPlan, call.type);
    assert.equal(hasLocalWriteFlag(call, call.type, call), !okPlan, call.type);
  }
  assert.equal(checkToolCapability({ type: "lookup", source: "osv", query: "pkg" }, { gatewayMode: "agent" }).code, "UNSUPPORTED_TOOL_ARGUMENT");
  assert.equal(checkToolCapability({ type: "create_project", name: "../bad" }, { gatewayMode: "agent" }).code, "INVALID_TOOL_ARGUMENTS");
  assert.equal(checkToolCapability({ type: "notebook_edit", notebook_path: "a.txt", cell_index: 0, new_source: "x" }, { gatewayMode: "agent" }).code, "INVALID_TOOL_ARGUMENTS");
  assert.equal(checkToolCapability({ type: "create_project", name: "ok" }, { gatewayMode: "plan" }).code, "PLAN_MODE_READ_ONLY");

  const calls = [];
  let nbDoc = JSON.stringify({ nbformat: 4, nbformat_minor: 5, metadata: {}, cells: [{ id: "c1", cell_type: "code", metadata: {}, source: ["a = 1\n"], execution_count: null, outputs: [] }] });
  const fixture = createPorts();
  fixture.ports.knowledge = {
    packageSearch: async (args) => { calls.push(["pkg", args]); return "ok-pkg"; },
    developerCommunitySearch: async (args) => { calls.push(["comm", args]); return "ok-comm"; },
    githubSearch: async (args) => { calls.push(["ghs", args]); return "ok-ghs"; },
    gitlabRepo: async (args) => { calls.push(["glr", args]); return "ok-glr"; },
    cveSearch: async (args) => { calls.push(["cve", args]); return "ok-cve"; },
  };
  fixture.ports.files = {
    ...fixture.ports.files,
    createProjectDir: async (args) => { calls.push(["mkproj", args]); return "/ws/demo-app"; },
    readTextFile: async () => nbDoc,
    writeTextFileIfUnchangedHashed: async ({ content }) => { nbDoc = content; return "newhash"; },
  };
  const dispatch = createDesktopToolDispatch({ getWorkspaceRoot: () => "/ws/fixture", ipcPorts: fixture.ports });
  const signal = new AbortController().signal;

  assert.equal((await dispatch({ type: "package_search", query: "react", ecosystem: "npm", max_results: 3 }, signal)).ok, true);
  assert.equal((await dispatch({ type: "developer_community_search", query: "rust", scope: "forums", max_per_source: 2 }, signal)).ok, true);
  assert.equal((await dispatch({ type: "repo", action: "search", query: "tauri" }, signal)).ok, true);
  assert.equal((await dispatch({ type: "repo", action: "info", host: "gitlab", owner: "o", repo: "r" }, signal)).ok, true);
  assert.equal((await dispatch({ type: "lookup", source: "cve", query: "openssl" }, signal)).ok, true);
  assert.equal((await dispatch({ type: "create_project", name: "demo-app" }, signal)).mutated, true);

  const editRes = await dispatch({ type: "notebook_edit", notebook_path: "demo.ipynb", cell_id: "c1", new_source: "a = 2\nprint(a)" }, signal);
  assert.equal(editRes.ok, true);
  assert.equal(editRes.mutated, true);
  assert.deepEqual(JSON.parse(nbDoc).cells[0].source, ["a = 2\n", "print(a)"]);

  const insRes = await dispatch({ type: "notebook_edit", notebook_path: "demo.ipynb", edit_mode: "insert", cell_index: 1, cell_type: "markdown", new_source: "# title" }, signal);
  assert.equal(insRes.ok, true);
  assert.equal(JSON.parse(nbDoc).cells.length, 2);

  const delRes = await dispatch({ type: "notebook_edit", notebook_path: "demo.ipynb", edit_mode: "delete", cell_id: "c1" }, signal);
  assert.equal(delRes.ok, true);
  assert.equal(JSON.parse(nbDoc).cells.length, 1);
  assert.equal(calls.length, 6);
});

test("extraCatalogToolsP2: http_request, db_query, live, scaffold, openapi_parser, push_notification", async () => {
  const { isPlanReadOnlyToolCall } = await import("../src-next/app/chatOrchestratorPlan.ts");
  const { hasLocalWriteFlag } = await import("../src-next/features/agent/toolClassification.ts");

  for (const [call, okPlan] of [
    [{ type: "live", action: "time" }, true],
    [{ type: "openapi_parser", url: "./api.json" }, true],
    [{ type: "http_request", url: "https://example.com" }, false],
    [{ type: "db_query", driver: "sqlite", url: "sqlite://a.db", query: "SELECT 1" }, false],
    [{ type: "scaffold", action: "web", name: "demo" }, false],
    [{ type: "push_notification", title: "hi", message: "done" }, false],
  ]) {
    assert.equal(isPlanReadOnlyToolCall(call), okPlan, call.type);
    assert.equal(hasLocalWriteFlag(call, call.type, call), !okPlan, call.type);
  }
  assert.equal(checkToolCapability({ type: "http_request", url: "https://example.com", session: "slot:a" }, { gatewayMode: "agent" }).code, "UNSUPPORTED_TOOL_ARGUMENT");
  assert.equal(checkToolCapability({ type: "http_request", url: "https://example.com", proxy: "socks5://127.0.0.1:1080" }, { gatewayMode: "agent" }).code, "UNSUPPORTED_TOOL_ARGUMENT");
  assert.equal(checkToolCapability({ type: "http_request", url: "https://example.com", concurrency_check: 4 }, { gatewayMode: "agent" }).code, "UNSUPPORTED_TOOL_ARGUMENT");
  assert.equal(checkToolCapability({ type: "http_request", url: "ftp://example.com" }, { gatewayMode: "agent" }).code, "INVALID_TOOL_ARGUMENTS");
  assert.equal(checkToolCapability({ type: "http_request", url: "https://example.com", cookie: "a=1\r\nb=2" }, { gatewayMode: "agent" }).code, "INVALID_TOOL_ARGUMENTS");
  assert.equal(checkToolCapability({ type: "live", action: "places", near: "Beijing" }, { gatewayMode: "agent" }).code, "UNSUPPORTED_TOOL_ACTION");
  assert.equal(checkToolCapability({ type: "live", action: "weather" }, { gatewayMode: "agent" }).code, "INVALID_TOOL_ARGUMENTS");
  assert.equal(checkToolCapability({ type: "scaffold", action: "deploy", name: "x" }, { gatewayMode: "agent" }).code, "UNSUPPORTED_TOOL_ACTION");
  assert.equal(checkToolCapability({ type: "scaffold", action: "web", name: "../bad" }, { gatewayMode: "agent" }).code, "INVALID_TOOL_ARGUMENTS");
  assert.equal(checkToolCapability({ type: "db_query", driver: "sqlite", url: "sqlite://a.db", query: "SELECT 1" }, { gatewayMode: "plan" }).code, "PLAN_MODE_READ_ONLY");

  const calls = [];
  let notifyGranted = false;
  const fixture = createPorts();
  const sampleSpec = JSON.stringify({
    openapi: "3.0.3",
    servers: [{ url: "https://api.example.com" }],
    paths: { "/health": { get: { summary: "health check" } }, "/items": { post: { operationId: "createItem" } } },
  });
  fixture.ports.files = {
    ...fixture.ports.files,
    createProjectDir: async (args) => { calls.push(["create", args]); return "/ws/empty-proj"; },
    readTextFile: async (args) => { calls.push(["read", args]); return sampleSpec; },
  };
  fixture.ports.extras = {
    httpExt: {
      httpRequest: async (args) => { calls.push(["http", args]); return { status: 200, body: sampleSpec, finalUrl: args.url, headers: {}, truncated: false }; },
    },
    db: {
      query: async (args) => { calls.push(["db", args]); return { error: "failed connecting postgres://admin:s3cr3t@db.local/app" }; },
    },
    publicData: {
      liveEnvironment: async (args) => { calls.push(["live", args]); return { kind: args.kind, records: [] }; },
    },
    webScaffold: {
      webScaffold: async (args) => { calls.push(["web", args]); return { ok: true, dir: `/ws/${args.name}` }; },
    },
    game: {
      scaffold: async (args) => { calls.push(["game", args]); return `/ws/${args.name}`; },
    },
    isNotifyGranted: async () => notifyGranted,
    notify: async (opts) => { calls.push(["notify", opts]); return true; },
  };
  const dispatch = createDesktopToolDispatch({ getWorkspaceRoot: () => "/ws/fixture", ipcPorts: fixture.ports });
  const signal = new AbortController().signal;

  const httpRes = await dispatch({ type: "http_request", method: "POST", url: "https://example.com/hook", cookies: { sid: "abc" }, body: { ok: true }, follow_redirects: true }, signal);
  assert.equal(httpRes.ok, true);
  assert.equal(httpRes.mutated, true);
  assert.equal(calls.find((c) => c[0] === "http")[1].headers.Cookie, "sid=abc");

  const dbRes = await dispatch({ type: "db_query", driver: "postgres", url: "postgres://admin:s3cr3t@db.local/app", query: "SELECT 1", limit: 10 }, signal);
  assert.equal(dbRes.ok, true);
  assert.ok(!dbRes.content.includes("s3cr3t"), "db_query 返回值不得回显凭据");
  assert.ok(dbRes.content.includes("postgres://***@db.local/app"));

  const timeRes = await dispatch({ type: "live", action: "time" }, signal);
  assert.equal(timeRes.ok, true);
  assert.ok(JSON.parse(timeRes.content).iso);
  const envRes = await dispatch({ type: "live", action: "earthquakes", limit: 3 }, signal);
  assert.equal(envRes.ok, true);

  assert.equal((await dispatch({ type: "scaffold", action: "web", name: "demo-web", framework: "react" }, signal)).mutated, true);
  assert.equal((await dispatch({ type: "scaffold", action: "game", name: "demo-game", engine: "godot" }, signal)).mutated, true);
  assert.equal((await dispatch({ type: "scaffold", action: "create", name: "empty-proj" }, signal)).mutated, true);

  const oasList = await dispatch({ type: "openapi_parser", url: "./api.json", outputFormat: "list" }, signal);
  assert.equal(oasList.ok, true);
  assert.match(oasList.content, /GET \/health — health check/);
  const oasClient = await dispatch({ type: "openapi_parser", url: "https://api.example.com/openapi.json", outputFormat: "client" }, signal);
  assert.equal(oasClient.ok, true);
  assert.match(oasClient.content, /curl -X POST "https:\/\/api\.example\.com\/items"/);

  const deniedNotify = await dispatch({ type: "push_notification", title: "T", message: "M" }, signal);
  assert.equal(deniedNotify.ok, false);
  assert.equal(deniedNotify.failure.code, "NOTIFICATION_PERMISSION_DENIED");
  notifyGranted = true;
  const okNotify = await dispatch({ type: "push_notification", title: "T", message: "M" }, signal);
  assert.equal(okNotify.ok, true);
  assert.equal(okNotify.mutated, true);
});
