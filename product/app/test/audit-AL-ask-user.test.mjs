// AL 组：ask_user 结构化问答端到端（工具契约 → 模型请求 → 工具回执 → 原会话原调用）。
// 只在内存/本机临时夹具中运行；不启动桌面应用、不访问真实用户目录或真实网关。
import assert from "node:assert/strict";
import { test } from "node:test";
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { register } from "tsx/esm/api";
import { assertToolContractBreakdown } from "./helpers/toolContract.mjs";

register();

const { parseAskUserArgs, buildAskUserAnswers } = await import(
  "../src-next/features/agent/askUserTool.ts"
);
const {
  WIRED_TOOL_CONTRACTS,
  advertisedStaticToolNames,
  buildToolContractReport,
  buildToolRequestPlan,
  checkToolCapability,
} = await import("../src-next/features/agent/toolContract.ts");
const { createDesktopToolDispatch } = await import(
  "../src-next/features/agent/desktopToolDispatch.ts"
);
const { createDesktopAgent } = await import("../src-next/app/desktopAgent.ts");
const { createAskUserQueue } = await import("../src-next/app/askUserQueue.ts");
const { ChatOrchestrator } = await import("../src-next/app/chatOrchestrator.ts");
const { ChatStore } = await import("../src-next/features/chat/engine/index.ts");
const { MemoryStorage } = await import("../src-next/core/storage/index.ts");

const catalog = JSON.parse(
  readFileSync(new URL("../../server/prompts/tools_01431.json", import.meta.url), "utf8"),
).map((entry) => entry.function);
const catalogNames = catalog.map((entry) => entry.name);
const originalAskUser = catalog.find((entry) => entry.name === "ask_user");

const Q1 = {
  header: "部署方式",
  question: "要沿用现有数据库原地迁移，还是重建一套新库？",
  options: [
    { label: "原地迁移", description: "保留现有数据，停机窗口约 20 分钟。" },
    { label: "重建新库", description: "数据清零，耗时更短但历史数据会丢失。" },
  ],
  multiSelect: false,
};
const Q2 = {
  header: "验收范围",
  question: "这次要一起验证哪些路径？",
  options: [
    { label: "登录", description: "账号密码与验证码。" },
    { label: "下单", description: "购物车到支付回调。" },
    { label: "报表", description: "每日汇总导出。" },
  ],
  multiSelect: true,
};

function answersQuestions() {
  return [
    {
      header: "确认项",
      question: "请选择继续方式",
      options: [
        { label: "方案甲", description: "先做只读核对。" },
        { label: "方案乙", description: "直接写回变更。" },
      ],
      multiSelect: false,
    },
  ];
}

function makeStore(sessionId) {
  return new ChatStore({
    sessionId,
    scheduleFlush: (flush) => {
      flush();
      return () => {};
    },
  });
}

function makeGateway(turns) {
  const requests = [];
  const gatewayClient = {
    async *streamChatCompletions({ headers, body }) {
      requests.push({ headers, body });
      const turn = turns.shift();
      if (!turn) throw new Error("Unexpected model request");
      if (turn.calls) {
        yield {
          data: JSON.stringify({
            choices: [{
              delta: {
                tool_calls: turn.calls.map((call, index) => ({
                  index,
                  id: call.id,
                  type: "function",
                  function: { name: call.name, arguments: JSON.stringify(call.args) },
                })),
              },
              finish_reason: "tool_calls",
            }],
          }),
        };
      } else {
        yield {
          data: JSON.stringify({
            choices: [{ delta: { content: turn.text ?? "完成" }, finish_reason: "stop" }],
          }),
        };
      }
      yield { isDone: true, data: "[DONE]" };
    },
    async postContextEvent() {
      return { ok: true, context: "", root: "" };
    },
  };
  return { gatewayClient, requests };
}

function createHarness(t, options = {}) {
  const queue = createAskUserQueue();
  t.after(() => queue.dispose());
  let sessionId = options.sessionId ?? "session-a";
  let turnSessions = options.turnSessions ?? null;
  const dispatchCalls = [];
  const dispatch = createDesktopToolDispatch({
    getWorkspaceRoot: () => "/workspace",
    getSessionId: () => sessionId,
    ipcPorts: {},
    requestAskUser: options.withQueue === false
      ? undefined
      : (request, signal) => queue.requestQuestions(request, signal),
  });
  const wrappedDispatch = options.trackDispatch
    ? async (call, signal, beforeWrite) => {
        dispatchCalls.push(call.type);
        return dispatch(call, signal, beforeWrite);
      }
    : dispatch;
  const { gatewayClient, requests } = makeGateway(options.turns ?? []);
  const store = makeStore(sessionId);
  let approvalCalls = 0;
  const orchestrator = new ChatOrchestrator({
    sessionId,
    initialStore: store,
    gatewayClient,
    model: "fixture-model",
    workspaceRoot: "/workspace",
    toolDispatch: wrappedDispatch,
    interactiveQuestionHost: options.interactiveQuestionHost ?? true,
    readSecuritySettings: options.readSecuritySettings,
    requestApproval: options.requestApproval ?? (async () => {
      approvalCalls += 1;
      return false;
    }),
    snapshotLoader: async (id) => (id === "session-b" ? [] : null),
    transcriptLoader: async () => [],
    wave3Deps: {
      storage: new MemoryStorage(),
      invoke: async () => ({ enabled: false }),
      notify: () => {},
    },
  });
  if (options.mode) orchestrator.setExecutionMode(options.mode);
  t.after(() => orchestrator.dispose());
  return {
    queue,
    orchestrator,
    get store() { return orchestrator.store; },
    requests,
    dispatchCalls,
    get approvalCalls() { return approvalCalls; },
    setSessionId: (next) => { sessionId = next; },
    setTurnSessions: (fn) => { turnSessions = fn; },
    getTurnSessions: () => turnSessions,
  };
}

async function waitFor(predicate, label = "condition", timeoutMs = 3000) {
  const started = Date.now();
  while (!predicate()) {
    if (Date.now() - started > timeoutMs) throw new Error(`Timed out waiting for ${label}`);
    await new Promise((resolve) => setTimeout(resolve, 5));
  }
}

function withTimeout(promise, label = "turn", timeoutMs = 3000) {
  let timer;
  return Promise.race([
    promise,
    new Promise((_, reject) => {
      timer = setTimeout(() => reject(new Error(`Timed out waiting for ${label}`)), timeoutMs);
    }),
  ]).finally(() => clearTimeout(timer));
}

test("AL contract: ask_user is partial, narrow-advertised only with interactive host, Plan/Ask untouched", () => {
  assert.equal(originalAskUser.parameters.properties.watch.type, "object");
  assert.equal(originalAskUser.parameters.properties.questions.items.properties.options.items.properties.preview.type, "string");
  assert.equal(catalogNames.length, 92);

  const entry = WIRED_TOOL_CONTRACTS.ask_user;
  assert.equal(entry?.status, "partial");
  assert.ok(entry.gaps.some((gap) => gap.includes("watch")));
  assert.ok(entry.gaps.some((gap) => gap.includes("preview")));
  assert.equal(entry.planReadOnly === true, false);

  const report = buildToolContractReport(catalogNames);
  assertToolContractBreakdown(report);
  assert.ok(report.partial.includes("ask_user"));
  assert.equal(report.missing.includes("ask_user"), false);
  for (const name of ["terminal", "fs", "task_create", "task_update", "load_guide", "task_get", "task_list"]) {
    assert.ok(WIRED_TOOL_CONTRACTS[name], `${name} 必须保留`);
  }

  const noHost = buildToolRequestPlan({ gatewayMode: "agent" });
  assert.equal(noHost.staticTools.includes("ask_user"), false);
  const hostAgent = buildToolRequestPlan({ gatewayMode: "agent", interactiveQuestionHost: true });
  assert.equal(hostAgent.staticTools.includes("ask_user"), true);
  const hostPlan = buildToolRequestPlan({ gatewayMode: "plan", interactiveQuestionHost: true });
  assert.equal(hostPlan.staticTools.includes("ask_user"), false);
  const hostChat = buildToolRequestPlan({ gatewayMode: "chat", interactiveQuestionHost: true });
  assert.deepEqual(hostChat.staticTools, []);
  assert.equal(advertisedStaticToolNames({ gatewayMode: "agent", interactiveQuestionHost: false }).includes("ask_user"), false);
  assert.equal(advertisedStaticToolNames({ gatewayMode: "agent", interactiveQuestionHost: true }).includes("ask_user"), true);
  assert.equal(advertisedStaticToolNames({ gatewayMode: "plan", interactiveQuestionHost: true }).includes("ask_user"), false);

  const schema = hostAgent.bodyTools.find((item) => item.function?.name === "ask_user")?.function;
  assert.ok(schema, "交互宿主下应携带窄 schema");
  assert.deepEqual(schema.parameters.required, ["questions"]);
  assert.equal("watch" in schema.parameters.properties, false);
  const questionSchema = schema.parameters.properties.questions.items;
  assert.deepEqual(questionSchema.required, ["question", "header", "options", "multiSelect"]);
  assert.equal("preview" in questionSchema.properties.options.items.properties, false);
  assert.deepEqual(Object.keys(questionSchema.properties.options.items.properties), ["label", "description"]);
});

test("AL parser: accepts standard 1-4 questions and honestly rejects preview/watch/extras", () => {
  const parsed = parseAskUserArgs({ type: "ask_user", questions: [Q1, Q2] });
  assert.equal(parsed.ok, true);
  assert.equal(parsed.questions.length, 2);
  assert.deepEqual(parsed.questions[1].options.map((o) => o.label), ["登录", "下单", "报表"]);
  assert.equal(parsed.questions[0].multiSelect, false);
  assert.equal(parsed.questions[1].multiSelect, true);

  const cases = [
    [{ questions: [] }, "INVALID_TOOL_ARGUMENTS"],
    [{ questions: Array.from({ length: 5 }, () => Q1) }, "INVALID_TOOL_ARGUMENTS"],
    [{ questions: [{ ...Q1, options: [Q1.options[0]] }] }, "INVALID_TOOL_ARGUMENTS"],
    [{ questions: [{ ...Q1, options: [{ ...Q1.options[0] }, { ...Q1.options[1] }, { label: "三", description: "" }, { label: "四", description: "" }, { label: "五", description: "" }] }] }, "INVALID_TOOL_ARGUMENTS"],
    [{ questions: [{ ...Q1, multiSelect: "yes" }] }, "INVALID_TOOL_ARGUMENTS"],
    [{ questions: [{ ...Q1, header: "" }] }, "INVALID_TOOL_ARGUMENTS"],
    [{ questions: [{ ...Q1, question: "  " }] }, "INVALID_TOOL_ARGUMENTS"],
    [{ questions: [{ ...Q1, options: [{ label: "A" }] }] }, "INVALID_TOOL_ARGUMENTS"],
    [{ questions: [{ ...Q1, watch: { on: 1 } }] }, "UNSUPPORTED_TOOL_ARGUMENT"],
    [{ questions: [Q1], watch: { on: 1, command: "echo NO" } }, "UNSUPPORTED_TOOL_ARGUMENT"],
    [{ questions: [{ ...Q1, options: [{ ...Q1.options[0], preview: "hidden" }, Q1.options[1]] }] }, "UNSUPPORTED_TOOL_ARGUMENT"],
    [{ questions: [{ ...Q1, preview: "hidden" }] }, "UNSUPPORTED_TOOL_ARGUMENT"],
    [{ questions: [Q1], allowCustom: true }, "UNSUPPORTED_TOOL_ARGUMENT"],
  ];
  for (const [input, code] of cases) {
    const result = parseAskUserArgs(input);
    assert.equal(result.ok, false, JSON.stringify(input));
    assert.equal(result.code, code, JSON.stringify(input));
  }
  const watch = parseAskUserArgs({ questions: [Q1], watch: { command: "rm -rf /" } });
  assert.equal(watch.ok, false);
  assert.match(watch.message, /watch/);
  assert.match(watch.message, /未.*执行|不会执行/);
  const preview = parseAskUserArgs({
    questions: [{ ...Q1, options: [{ ...Q1.options[0], preview: "x" }, Q1.options[1]] }],
  });
  assert.equal(preview.ok, false);
  assert.match(preview.message, /preview/);
});

test("AL capability gate: host/mode/plan/ask/subagent boundaries and unsupported args fail closed", () => {
  const valid = { type: "ask_user", questions: [Q1] };
  assert.equal(checkToolCapability(valid, { gatewayMode: "agent", interactiveQuestionHost: true }).allowed, true);
  assert.equal(checkToolCapability(valid, { gatewayMode: "agent" }).allowed, false);
  assert.equal(checkToolCapability(valid, { gatewayMode: "plan", interactiveQuestionHost: true }).code, "PLAN_MODE_READ_ONLY");
  assert.equal(checkToolCapability(valid, { gatewayMode: "chat", interactiveQuestionHost: true }).code, "ASK_MODE_NO_TOOLS");
  assert.equal(checkToolCapability(valid, { gatewayMode: "subagent", interactiveQuestionHost: true }).allowed, false);
  const hostDenied = checkToolCapability(
    { type: "ask_user", questions: [Q1], watch: { command: "echo NO" } },
    { gatewayMode: "agent", interactiveQuestionHost: true },
  );
  assert.equal(hostDenied.allowed, false);
  assert.equal(hostDenied.code, "UNSUPPORTED_TOOL_ARGUMENT");
  const previewDenied = checkToolCapability(
    { type: "ask_user", questions: [{ ...Q1, options: [{ ...Q1.options[0], preview: "x" }, Q1.options[1]] }] },
    { gatewayMode: "agent", interactiveQuestionHost: true },
  );
  assert.equal(previewDenied.allowed, false);
  assert.equal(previewDenied.code, "UNSUPPORTED_TOOL_ARGUMENT");
});

test("AL queue: validates real selections, duplicate submit is idempotent, cancel/dispose never fabricate answers", async () => {
  const queue = createAskUserQueue();
  const controller = new AbortController();
  const pending = queue.requestQuestions(
    { sessionId: "session-a", operationId: "op-1", questions: [Q1, Q2] },
    controller.signal,
  );
  assert.equal(queue.getQueue().length, 1);
  const id = queue.getQueue()[0].id;
  assert.equal(queue.getQueue()[0].sessionId, "session-a");
  assert.equal(buildAskUserAnswers([Q1, Q2], [["原地迁移"]]), null);
  assert.equal(buildAskUserAnswers([Q1, Q2], [["不存在"], ["登录"]]), null);
  assert.equal(buildAskUserAnswers([Q1, Q2], [["原地迁移", "重建新库"], ["登录"]]), null);
  assert.equal(queue.resolve(id, [["原地迁移"]]), false, "未答完的提交不能伪造答案");
  assert.equal(queue.getQueue().length, 1, "无效提交后问题仍应等待");
  assert.equal(queue.resolve(id, [["原地迁移"], ["登录", "报表"]]), true);
  assert.equal(queue.resolve(id, [["重建新库"], ["下单"]]), false, "重复提交必须无效");
  const outcome = await pending;
  assert.equal(outcome.status, "answered");
  assert.deepEqual(outcome.answers.map((answer) => answer.selected), [["原地迁移"], ["登录", "报表"]]);
  assert.equal(queue.getQueue().length, 0);

  const aborted = new AbortController();
  const cancelled = queue.requestQuestions(
    { sessionId: "session-a", operationId: "op-2", questions: [Q1] },
    aborted.signal,
  );
  const cancelId = queue.getQueue()[0].id;
  aborted.abort("switch_session");
  const cancelOutcome = await cancelled;
  assert.equal(cancelOutcome.status, "cancelled");
  assert.equal(queue.getQueue().length, 0);
  assert.equal(queue.resolve(cancelId, [["原地迁移"]]), false, "取消后的迟到答案必须无效");

  let settled = false;
  const disposing = queue.requestQuestions(
    { sessionId: "session-b", operationId: "op-3", questions: [Q1] },
    new AbortController().signal,
  ).then((result) => { settled = true; return result; });
  assert.equal(queue.getQueue().length, 1);
  queue.dispose();
  const disposeOutcome = await disposing;
  assert.equal(settled, true, "卸载必须解决等待中的请求，不能挂起");
  assert.equal(disposeOutcome.status, "cancelled");
});

test("AL orchestrator: Agent asks 1-4 questions, waits without auto-answer, returns only real selections to original call", async (t) => {
  const h = createHarness(t, {
    turns: [
      { calls: [{ id: "call_ask_1", name: "ask_user", args: { questions: [Q1, Q2] } }] },
      { text: "已按你的选择继续。" },
    ],
  });
  let resolved = false;
  const turnPromise = h.orchestrator.sendMessage("请先确认方案").then((result) => {
    resolved = true;
    return result;
  });
  await waitFor(() => h.queue.getQueue().length === 1, "ask_user request");
  await new Promise((resolve) => setTimeout(resolve, 20));
  assert.equal(resolved, false, "问题未回答前工具轮必须等待");
  assert.equal(h.requests.length, 1, "等待用户时不应继续请求模型");
  assert.equal(h.queue.getQueue()[0].sessionId, "session-a");
  const firstRequest = h.requests[0];
  assert.match(firstRequest.headers.tools, /\bask_user\b/);
  const askSchema = firstRequest.body.tools.find((item) => item.function?.name === "ask_user")?.function;
  assert.ok(askSchema);
  assert.equal("watch" in askSchema.parameters.properties, false);

  const request = h.queue.getQueue()[0];
  assert.equal(h.queue.resolve(request.id, [["重建新库"], ["登录", "报表"]]), true);
  const result = await withTimeout(turnPromise, "answered ask_user turn");
  assert.equal(result.outcome, "success");
  assert.equal(h.requests.length, 2);
  const secondMessages = h.requests[1].body.messages;
  const assistantMsg = secondMessages.find((message) => message.role === "assistant" && message.tool_calls?.length);
  assert.equal(assistantMsg.tool_calls[0].id, "call_ask_1");
  const toolMsg = secondMessages.find((message) => message.role === "tool");
  assert.equal(toolMsg.tool_call_id, "call_ask_1");
  assert.equal(toolMsg.name, "ask_user");
  const payload = JSON.parse(toolMsg.content);
  assert.deepEqual(payload.answers.map((answer) => answer.selected), [["重建新库"], ["登录", "报表"]]);
  assert.deepEqual(payload.answers.map((answer) => answer.header), ["部署方式", "验收范围"]);
  const receipt = result.receipts.find((item) => item.operationId === "call_ask_1");
  assert.equal(receipt.status, "executed");
  assert.equal(receipt.ok, true);
  assert.equal(receipt.attempted, true);
  assert.equal(receipt.mutated, false);
  assert.equal(receipt.content, toolMsg.content);
  assert.equal(h.queue.getQueue().length, 0);
});

test("AL orchestrator: watch/preview are rejected honestly before any question or background action", async (t) => {
  for (const [label, args] of [
    ["watch", { questions: [Q1], watch: { on: 1, command: "echo MUST_NOT_RUN" } }],
    ["preview", { questions: [{ ...Q1, options: [{ ...Q1.options[0], preview: "hidden" }, Q1.options[1]] }] }],
  ]) {
    const h = createHarness(t, {
      turns: [
        { calls: [{ id: `call_${label}`, name: "ask_user", args }] },
        { text: "已拒绝未支持参数。" },
      ],
    });
    const result = await h.orchestrator.sendMessage("测试拒绝");
    assert.equal(result.outcome, "success");
    assert.equal(h.queue.getQueue().length, 0, `${label} 不应弹出问题卡`);
    assert.equal(h.requests.length, 2);
    const toolMsg = h.requests[1].body.messages.find((message) => message.role === "tool");
    assert.match(toolMsg.content, /UNSUPPORTED_TOOL_ARGUMENT/);
    assert.doesNotMatch(toolMsg.content, /MUST_NOT_RUN/);
    const receipt = result.receipts.find((item) => item.operationId === `call_${label}`);
    assert.equal(receipt.status, "denied");
    assert.equal(receipt.attempted, false);
    assert.equal(receipt.failure?.code, "UNSUPPORTED_TOOL_ARGUMENT");
    assert.equal(h.dispatchCalls.includes("ask_user"), false);
  }
});

test("AL orchestrator: Ask stays zero-tool, Plan stays read-only, missing host is denied before dispatch", async (t) => {
  const ask = createHarness(t, {
    mode: "ask",
    turns: [{ calls: [{ id: "ask0", name: "ask_user", args: { questions: [Q1] } }] }],
    trackDispatch: true,
  });
  const askResult = await ask.orchestrator.sendMessage("Ask 模式测试");
  assert.equal(askResult.outcome, "error");
  assert.equal(ask.requests[0].headers.tools, "");
  assert.equal(ask.requests[0].body.tools, undefined);
  assert.equal(ask.queue.getQueue().length, 0);
  assert.equal(ask.dispatchCalls.length, 0);

  const plan = createHarness(t, {
    mode: "plan",
    turns: [
      { calls: [{ id: "plan_ask", name: "ask_user", args: { questions: [Q1] } }] },
      { text: "## 方案\n\n先只读核对。" },
    ],
    trackDispatch: true,
  });
  const planResult = await plan.orchestrator.sendMessage("Plan 模式测试");
  assert.equal(plan.requests[0].headers.mode, "plan");
  assert.doesNotMatch(String(plan.requests[0].headers.tools), /\bask_user\b/);
  assert.equal(plan.queue.getQueue().length, 0);
  const planReceipt = planResult.receipts.find((item) => item.operationId === "plan_ask");
  assert.equal(planReceipt.status, "denied");
  assert.equal(planReceipt.attempted, false);
  assert.equal(planReceipt.failure?.code, "PLAN_MODE_READ_ONLY");
  assert.equal(plan.dispatchCalls.length, 0);

  const noHost = createHarness(t, {
    interactiveQuestionHost: false,
    turns: [
      { calls: [{ id: "no_host", name: "ask_user", args: { questions: [Q1] } }] },
      { text: "没有宿主。" },
    ],
    trackDispatch: true,
  });
  const noHostResult = await noHost.orchestrator.sendMessage("无宿主测试");
  assert.doesNotMatch(String(noHost.requests[0].headers.tools), /\bask_user\b/);
  assert.equal(noHost.queue.getQueue().length, 0);
  const noHostReceipt = noHostResult.receipts.find((item) => item.operationId === "no_host");
  assert.equal(noHostReceipt.status, "denied");
  assert.equal(noHostReceipt.attempted, false);
  assert.equal(noHostReceipt.failure?.code, "ASK_USER_UNAVAILABLE");
  assert.equal(noHost.dispatchCalls.length, 0);
});

test("AL orchestrator: cancel and session switch clear pending requests and never leak answers into new session", async (t) => {
  const cancelHarness = createHarness(t, {
    turns: [
      { calls: [{ id: "cancel_ask", name: "ask_user", args: { questions: [Q1] } }] },
      { text: "已取消，没有代你选择。" },
    ],
  });
  const cancelTurn = cancelHarness.orchestrator.sendMessage("取消测试");
  await waitFor(() => cancelHarness.queue.getQueue().length === 1, "cancel request");
  const cancelReq = cancelHarness.queue.getQueue()[0];
  assert.equal(cancelHarness.queue.cancel(cancelReq.id, "user_cancelled"), true);
  assert.equal(cancelHarness.queue.cancel(cancelReq.id, "again"), false);
  const cancelResult = await withTimeout(cancelTurn, "cancelled ask_user turn");
  assert.equal(cancelResult.outcome, "success");
  const cancelReceipt = cancelResult.receipts.find((item) => item.operationId === "cancel_ask");
  assert.equal(cancelReceipt.status, "cancelled");
  assert.equal(cancelReceipt.attempted, false);
  assert.equal(cancelReceipt.failure?.code, "ASK_USER_CANCELLED");
  const cancelToolMsg = cancelHarness.requests[1].body.messages.find((message) => message.role === "tool");
  assert.match(cancelToolMsg.content, /ASK_USER_CANCELLED/);
  assert.doesNotMatch(cancelToolMsg.content, /原地迁移|重建新库/);

  const switchHarness = createHarness(t, {
    turns: [{ calls: [{ id: "switch_ask", name: "ask_user", args: { questions: [Q1] } }] }],
  });
  let switchResolved = false;
  const switchTurn = switchHarness.orchestrator.sendMessage("切换会话测试").then((result) => {
    switchResolved = true;
    return result;
  });
  await waitFor(() => switchHarness.queue.getQueue().length === 1, "switch request");
  const oldRequest = switchHarness.queue.getQueue()[0];
  assert.equal(oldRequest.sessionId, "session-a");
  await switchHarness.orchestrator.switchSession("session-b");
  const switched = await withTimeout(switchTurn, "session switch turn");
  assert.equal(switchResolved, true);
  assert.equal(switched.outcome, "cancelled");
  assert.equal(switchHarness.queue.getQueue().length, 0, "切换会话后旧提问必须消失");
  assert.equal(switchHarness.queue.resolve(oldRequest.id, [["原地迁移"]]), false, "旧会话的迟到答案不能生效");
  assert.equal(switchHarness.requests.length, 1, "旧会话不应收到第二轮模型请求");
  assert.equal(switchHarness.orchestrator.getState().sessionId, "session-b");
  assert.equal(switchHarness.orchestrator.store.getSnapshot().messages.length, 0);
  assert.equal(
    JSON.stringify(switchHarness.orchestrator.store.getSnapshot()).includes("原地迁移"),
    false,
    "新会话不能出现旧会话答案",
  );
});

test("AL orchestrator: stop and dispose settle pending questions without fabricated answers or hangs", async (t) => {
  const stopHarness = createHarness(t, {
    turns: [{ calls: [{ id: "stop_ask", name: "ask_user", args: { questions: [Q1] } }] }],
  });
  const stopTurn = stopHarness.orchestrator.sendMessage("停止测试");
  await waitFor(() => stopHarness.queue.getQueue().length === 1, "stop request");
  const stopReq = stopHarness.queue.getQueue()[0];
  stopHarness.orchestrator.stop("user_stop");
  const stopped = await withTimeout(stopTurn, "stopped ask_user turn");
  assert.equal(stopped.outcome, "cancelled");
  assert.equal(stopHarness.queue.getQueue().length, 0);
  assert.equal(stopHarness.queue.resolve(stopReq.id, [["原地迁移"]]), false);
  assert.equal(stopHarness.requests.length, 1);

  const disposeHarness = createHarness(t, {
    turns: [{ calls: [{ id: "dispose_ask", name: "ask_user", args: { questions: [Q1] } }] }],
  });
  let disposeSettled = false;
  const disposeTurn = disposeHarness.orchestrator.sendMessage("卸载测试").then((result) => {
    disposeSettled = true;
    return result;
  });
  await waitFor(() => disposeHarness.queue.getQueue().length === 1, "dispose request");
  disposeHarness.orchestrator.dispose();
  disposeHarness.queue.dispose();
  const disposed = await withTimeout(disposeTurn, "disposed ask_user turn");
  assert.equal(disposeSettled, true, "卸载必须结束等待中的工具请求");
  assert.equal(disposed.outcome, "cancelled");
  assert.equal(disposeHarness.queue.getQueue().length, 0);
  assert.equal(disposeHarness.requests.length, 1);
});

test("AL strict approval: asking a question is not a privileged write and never opens approval", async (t) => {
  const h = createHarness(t, {
    readSecuritySettings: () => ({ defaultApprovalMode: "strict", blockDangerousCommands: true }),
    turns: [
      { calls: [{ id: "strict_ask", name: "ask_user", args: { questions: [Q1] } }] },
      { text: "收到回答。" },
    ],
  });
  const turn = h.orchestrator.sendMessage("严格模式提问");
  await waitFor(() => h.queue.getQueue().length === 1, "strict ask request");
  assert.equal(h.approvalCalls, 0, "ask_user 不应触发执行审批");
  assert.equal(h.queue.resolve(h.queue.getQueue()[0].id, [["原地迁移"]]), true);
  const result = await withTimeout(turn, "strict ask_user turn");
  assert.equal(result.outcome, "success");
  assert.equal(result.receipts.find((item) => item.operationId === "strict_ask")?.status, "executed");
});

// 桌面子代理有独立的网关工具白名单，不继承主 Agent 的技能或交互权限。
test("AS63 子代理既不声明也不分发 read_skill、其别名或跟踪任务", async t => {
  const calls = [
    { id: "sub-name", name: "read_skill", args: { name: "docx" } },
    { id: "sub-args", name: "skill", args: { name: "docx", args: "x" } },
    { id: "sub-create", name: "task_create", args: { subject: "X", description: "", metadata: {} } },
    { id: "sub-update", name: "task_update", args: { taskId: "A", owner: "甲", activeForm: "处理中" } },
    { id: "sub-get", name: "task_get", args: { taskId: "A" } },
    { id: "sub-list", name: "task_list", args: {} },
  ];
  const { gatewayClient, requests } = makeGateway([{ calls }, { text: "完成" }]);
  const { subagentRunner } = createDesktopAgent({
    gatewayClient, ipcPorts: {}, resolveModel: () => "fixture", getWorkspaceRoot: () => "/ws/fixture",
    requestApproval: async () => assert.fail("子代理范围外调用不应进入审批"),
  });
  t.after(() => subagentRunner.dispose());
  const result = await subagentRunner.spawn({ prompt: "检查只读范围" });
  assert.equal(result.ok, true);
  assert.equal(requests.length, 2);
  for (const request of requests) {
    assert.equal(request.headers.mode, "subagent");
    const names = request.headers.tools.split(",");
    assert.ok(names.includes("read_file"));
    assert.ok(!names.includes("read_skill") && !names.includes("skill"));
    assert.ok(!names.some(name => name.startsWith("task_")));
  }
  assert.deepEqual(result.toolReceipts.map(r => [r.operationId, r.status, r.attempted, r.failure?.code]),
    calls.map(c => [c.id, "denied", false, "TOOL_NOT_IN_ALLOWED_SCOPE"]));
});

test("AL subagent: no new interactive permission, no ask_user in scope, main queue untouched", async (t) => {
  const queue = createAskUserQueue();
  t.after(() => queue.dispose());
  const requests = [];
  let round = 0;
  const gatewayClient = {
    async *streamChatCompletions({ headers, body }) {
      requests.push({ headers, body });
      round += 1;
      if (round === 1) {
        yield {
          data: JSON.stringify({
            choices: [{
              delta: {
                tool_calls: [{
                  index: 0,
                  id: "child_ask",
                  type: "function",
                  function: { name: "ask_user", arguments: JSON.stringify({ questions: [Q1] }) },
                }],
              },
              finish_reason: "tool_calls",
            }],
          }),
        };
      } else {
        yield {
          data: JSON.stringify({
            choices: [{ delta: { content: "子代理完成" }, finish_reason: "stop" }],
          }),
        };
      }
      yield { isDone: true, data: "[DONE]" };
    },
  };
  const { subagentRunner, desktopToolDispatch } = createDesktopAgent({
    gatewayClient,
    ipcPorts: { tasks: {}, files: {}, ai: {}, machine: {} },
    resolveModel: () => "fixture-model",
    getWorkspaceRoot: () => "/workspace",
    getSessionId: () => "session-a",
    readSecuritySettings: () => ({ defaultApprovalMode: "auto", blockDangerousCommands: true }),
    requestApproval: async () => true,
    askUserQueue: queue,
  });
  t.after(() => { subagentRunner.dispose(); });
  assert.ok(desktopToolDispatch);
  const result = await subagentRunner.spawn({ prompt: "子代理不要提问" });
  assert.equal(result.ok, true);
  assert.equal(queue.getQueue().length, 0, "子代理不得占用主会话交互宿主");
  assert.equal(result.toolReceipts.length, 1);
  assert.equal(result.toolReceipts[0].status, "denied");
  assert.equal(result.toolReceipts[0].attempted, false);
  assert.match(String(result.toolReceipts[0].content), /TOOL_NOT_IN_ALLOWED_SCOPE|SUBAGENT/i);
  const subHeaders = requests.map((request) => String(request.headers.tools ?? ""));
  assert.ok(subHeaders.length > 0);
  for (const tools of subHeaders) {
    assert.doesNotMatch(tools, /\bask_user\b/, "子代理请求不得包含 ask_user");
  }
});

test("AL lifecycle: changing to Ask/Plan or workspace while waiting invalidates the old question", async (t) => {
  for (const [kind, mutate] of [
    ["ask", (h) => h.orchestrator.setExecutionMode("ask")],
    ["plan", (h) => h.orchestrator.setExecutionMode("plan")],
    ["workspace", (h) => h.orchestrator.setWorkspaceRoot("/tmp/other-workspace")],
  ]) {
    const h = createHarness(t, {
      turns: [
        { calls: [{ id: `lifecycle_${kind}`, name: "ask_user", args: { questions: [Q1] } }] },
        { text: "不应继续到第二轮" },
      ],
    });
    let settled = false;
    const turn = h.orchestrator.sendMessage("生命周期测试").then((result) => {
      settled = true;
      return result;
    });
    await waitFor(() => h.queue.getQueue().length === 1, `${kind} request`);
    const oldRequest = h.queue.getQueue()[0];
    mutate(h);
    const result = await withTimeout(turn, `${kind} lifecycle turn`);
    assert.equal(settled, true, `${kind}: 旧问题必须立即结算，不能遗留挂起请求`);
    assert.equal(result.outcome, "cancelled", `${kind}: 旧轮必须取消`);
    assert.equal(h.queue.getQueue().length, 0, `${kind}: 旧问题卡必须消失`);
    assert.equal(h.queue.resolve(oldRequest.id, [["原地迁移"]]), false, `${kind}: 迟到确认必须失效`);
    assert.equal(h.requests.length, 1, `${kind}: 取消后不应继续请求模型`);
    assert.equal(h.store.getSnapshot().messages.some((m) => m.content.includes("原地迁移")), false);
  }
});

test("AL independence: answering ask_user never calls executePlan or approvals and carries no approval/plan ids", async (t) => {
  const h = createHarness(t, {
    turns: [
      { calls: [{ id: "independence_ask", name: "ask_user", args: { questions: [Q1] } }] },
      { text: "只回送回答。" },
    ],
  });
  let executePlanCalls = 0;
  const originalExecutePlan = h.orchestrator.executePlan.bind(h.orchestrator);
  h.orchestrator.executePlan = async (...args) => {
    executePlanCalls += 1;
    return await originalExecutePlan(...args);
  };
  const turn = h.orchestrator.sendMessage("独立通道测试");
  await waitFor(() => h.queue.getQueue().length === 1, "independence request");
  const request = h.queue.getQueue()[0];
  assert.match(request.id, /^ask-user-/);
  assert.doesNotMatch(request.id, /approval/);
  assert.equal(h.queue.resolve(request.id, [["重建新库"]]), true);
  const result = await withTimeout(turn, "independence ask_user turn");
  assert.equal(result.outcome, "success");
  assert.equal(executePlanCalls, 0, "作答不能触发 executePlan 或方案确认");
  assert.equal(h.approvalCalls, 0, "作答不能触发执行审批");
  const receipt = result.receipts.find((item) => item.operationId === "independence_ask");
  assert.equal(receipt.status, "executed");
  assert.equal(receipt.raw?.raw?.command, "ask_user");
  assert.equal(JSON.stringify(result).includes("approvalQueue"), false);
});

test("AL three protocols: narrow ask_user schema is not backfilled with watch/preview; legacy catalog stays original", async (t) => {
  async function capture(mode, interactiveQuestionHost) {
    const h = createHarness(t, {
      mode,
      interactiveQuestionHost,
      turns: [{ text: "fixture" }],
    });
    await h.orchestrator.sendMessage("protocol fixture");
    return h.requests[0];
  }
  const agentHost = await capture("agent", true);
  const planHost = await capture("plan", true);
  const askHost = await capture("ask", true);
  const legacy = { headers: {}, tools: [] };
  const toCase = (request) => ({
    headers: {
      "x-ide-mode": String(request.headers.mode ?? ""),
      "x-ide-tools": String(request.headers.tools ?? ""),
    },
    tools: request.body.tools ?? [],
  });
  const cases = {
    agentHost: toCase(agentHost),
    agentWithoutHost: toCase(await capture("agent", false)),
    planHost: toCase(planHost),
    askHost: toCase(askHost),
    legacy,
  };
  assert.match(cases.agentHost.headers["x-ide-tools"], /\bask_user\b/);
  assert.doesNotMatch(cases.planHost.headers["x-ide-tools"], /\bask_user\b/);
  assert.equal(cases.askHost.headers["x-ide-tools"], "");

  const script = String.raw`
import json, os, sys, tempfile
with tempfile.TemporaryDirectory() as tmp:
    os.environ.update(HOME=tmp, OPENLUMIND_DATA_DIR=tmp, OPENLUMIND_APPDATA=tmp,
                      OPENLUMIND_SKILLS_DIR=tmp+"/skills", OPENLUMIND_BUNDLED_SKILLS_DIR=tmp+"/bundled",
                      OPENLUMIND_MODELS_JSON=tmp+"/models.json", AUTO_KNOWLEDGE="0")
    import brain
    cases = json.load(sys.stdin)
    out = {}
    for key, req in cases.items():
        out[key] = {}
        for wire, prepare in [("chat", brain.prepare), ("responses", brain.prepare_responses),
                              ("anthropic", brain.prepare_anthropic)]:
            body = {"model": "fixture", "messages": [{"role": "user", "content": "protocol fixture"}]}
            if wire == "responses":
                body["input"] = body.pop("messages")
            tools = []
            for tool in req["tools"]:
                f = tool["function"]
                if wire == "chat":
                    tools.append(tool)
                elif wire == "responses":
                    tools.append({"type": "function", **f})
                else:
                    tools.append(dict(name=f["name"], description=f["description"], input_schema=f["parameters"]))
            if tools:
                body["tools"] = tools
            prepared = prepare(body, req["headers"])
            out[key][wire] = prepared.get("tools", [])
    print(json.dumps(out))
`;
  const result = JSON.parse(execFileSync(process.env.PYTHON ?? "python3", ["-B", "-c", script], {
    cwd: fileURLToPath(new URL("../../local_brain_gateway/", import.meta.url)),
    input: JSON.stringify(cases),
    env: { PATH: process.env.PATH, TMPDIR: process.env.TMPDIR },
    encoding: "utf8",
    maxBuffer: 8 * 1024 * 1024,
    timeout: 30000,
  }));
  const functions = (key, wire) => {
    const tools = result[key][wire].map((tool) => {
      if (wire === "chat") return tool.function;
      const { name, description } = tool;
      return { name, description, parameters: wire === "responses" ? tool.parameters : tool.input_schema };
    });
    return Object.fromEntries(tools.map((tool) => [tool.name, tool]));
  };
  const narrow = agentHost.body.tools.find((item) => item.function?.name === "ask_user").function.parameters;
  for (const wire of ["chat", "responses", "anthropic"]) {
    // 头部与模型实际收到的名称逐项相等，避免只检查前端清单漏掉网关回填。
    for (const [key, count] of [["agentHost", 31], ["agentWithoutHost", 30], ["planHost", 17], ["askHost", 0]]) {
      const names = cases[key].headers["x-ide-tools"].split(",").filter(Boolean);
      const actual = functions(key, wire);
      assert.equal(result[key][wire].length, count, wire + " " + key);
      assert.deepEqual(Object.keys(actual).sort(), names.sort(), wire + " " + key);
      assert.equal("ask_user" in actual, key === "agentHost");
      for (const [control, allowed] of [
        ["enter_plan_mode", key.startsWith("agent")],
        ["exit_plan_mode", key === "planHost"],
      ]) {
        assert.equal(control in actual, allowed);
        if (allowed) assert.deepEqual(actual[control].parameters, catalog.find(f => f.name === control).parameters);
      }
    }
    const fns = functions("agentHost", wire);
    assert.ok(fns.ask_user, `${wire} 应包含 ask_user`);
    assert.deepEqual(fns.ask_user.parameters, narrow, `${wire} ask_user 参数必须等于前端窄 schema`);
    assert.equal("watch" in fns.ask_user.parameters.properties, false, `${wire} 不得回填 watch`);
    const optionProps = fns.ask_user.parameters.properties.questions.items.properties.options.items.properties;
    assert.deepEqual(Object.keys(optionProps), ["label", "description"], `${wire} 不得回填 preview`);
    assert.equal("ask_user" in functions("planHost", wire), false, `${wire} Plan 不下发 ask_user`);
    assert.equal(Object.keys(functions("askHost", wire)).length, 0, `${wire} Ask 仍是零工具`);
    const legacyAsk = functions("legacy", wire).ask_user;
    assert.deepEqual(legacyAsk.parameters, originalAskUser.parameters, `${wire} 旧客户端目录保持原样`);
    assert.equal(Object.keys(functions("legacy", wire)).length, 92, `${wire} 旧客户端仍保留全部 92 工具`);
    assert.equal("watch" in legacyAsk.parameters.properties, true);
  }
});
