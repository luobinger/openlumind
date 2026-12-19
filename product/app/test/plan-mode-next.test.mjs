import { describe, test } from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import { readFileSync } from "node:fs";
import React, { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { register } from "tsx/esm/api";

register();
globalThis.React = React;

const { ChatOrchestrator } = await import("../src-next/app/chatOrchestrator.ts");
const {
  authorizePlanToolCall,
  isPlanReadOnlyToolCall,
} = await import("../src-next/app/chatOrchestratorPlan.ts");
const { replaySessionHistory } = await import("../src-next/app/sessionHistory.ts");
const { GatewayClient } = await import("../src-next/core/gateway/index.ts");
const {
  CHAT_EXECUTION_OPTIONS,
  ChatStore,
  PLAN_EXECUTION_PROMPT_PREFIX,
  resolveActivePlanOffer,
} = await import("../src-next/features/chat/engine/index.ts");
const { PlanExecutionAction } = await import(
  "../src-next/features/chat/ui/PlanExecutionAction.tsx"
);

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
    for await (const chunk of req) {
      chunks.push(chunk);
    }
    const rawBody = Buffer.concat(chunks).toString("utf8");
    const body = rawBody ? JSON.parse(rawBody) : {};
    await handler(req, res, body);
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const address = server.address();
  return {
    baseUrl: `http://127.0.0.1:${address.port}`,
    close: () => new Promise((resolve) => server.close(resolve)),
  };
}

function writeSseChunk(res, payload) {
  res.write(`data: ${JSON.stringify(payload)}\n\n`);
}

function writeSseDone(res) {
  res.end("data: [DONE]\n\n");
}

function stripComments(source) {
  return source.replace(/\/\*[\s\S]*?\*\/|\/\/.*/g, "");
}

describe("Plan mode execution contract", () => {
  test("Plan sends x-ide-mode=plan and blocks unexpected write/command tools before approval or dispatch", async () => {
    const requests = [];
    const server = await startMockGateway(async (req, res) => {
      requests.push({ mode: req.headers["x-ide-mode"] });
      res.writeHead(200, { "Content-Type": "text/event-stream" });
      if (requests.length === 1) {
        writeSseChunk(res, {
          choices: [{
            finish_reason: "tool_calls",
            delta: {
              tool_calls: [
                {
                  index: 0,
                  id: "call_read",
                  function: { name: "read_file", arguments: '{"path":"README.md"}' },
                },
                {
                  index: 1,
                  id: "call_plan",
                  function: {
                    name: "update_plan",
                    arguments: JSON.stringify({
                      steps: [{ content: "阅读实现", status: "pending" }],
                      plan_mode: true,
                    }),
                  },
                },
                {
                  index: 2,
                  id: "call_write",
                  function: {
                    name: "write_file",
                    arguments: JSON.stringify({ path: "must-not-exist.txt", content: "bad" }),
                  },
                },
                {
                  index: 3,
                  id: "call_bash",
                  function: {
                    name: "bash",
                    arguments: JSON.stringify({ command: "touch must-not-exist.txt" }),
                  },
                },
                {
                  index: 4,
                  id: "call_exit",
                  function: { name: "exit_plan_mode", arguments: "{}" },
                },
              ],
            },
          }],
        });
      } else {
        writeSseChunk(res, {
          choices: [{ delta: { content: "## 实施方案\n\n1. 先读现有实现，再按步骤修改。" } }],
        });
      }
      writeSseDone(res);
    });

    const dispatched = [];
    let approvalCalls = 0;
    const writes = [];
    const store = createSyncStore("plan-contract");
    const orchestrator = new ChatOrchestrator({
      sessionId: "plan-contract",
      initialStore: store,
      gatewayClient: new GatewayClient({ baseUrl: server.baseUrl }),
      offlineDemoOnGatewayUnavailable: false,
      toolDispatch: async (call) => {
        dispatched.push(call.type);
        return { ok: true, content: `${call.type} ok` };
      },
      requestApproval: async () => {
        approvalCalls += 1;
        return true;
      },
      sessionsPersist: {
        async appendTranscriptEvent(_sessionId, message, sequence) {
          writes.push({ message, sequence });
        },
      },
    });

    try {
      orchestrator.setExecutionMode("plan");
      const result = await orchestrator.sendMessage("规划一下这次改造");
      assert.equal(result.outcome, "success");
      assert.deepEqual(requests.map((item) => item.mode), ["plan", "plan"]);
      assert.deepEqual(dispatched, ["read_file", "update_plan"]);
      assert.equal(approvalCalls, 0, "Plan-denied calls must not open an approval dialog");
      assert.equal(orchestrator.getState().executionMode, "plan",
        "update_plan(plan_mode:true) must not silently upgrade the session");

      const byId = new Map(result.receipts.map((receipt) => [receipt.operationId, receipt]));
      assert.equal(byId.get("call_read")?.status, "executed");
      assert.equal(byId.get("call_plan")?.status, "executed");
      for (const id of ["call_write", "call_bash"]) {
        assert.equal(byId.get(id)?.status, "denied", `${id} must be denied`);
        assert.equal(byId.get(id)?.attempted, false, `${id} must not be attempted`);
        assert.equal(byId.get(id)?.failure?.code, "PLAN_MODE_READ_ONLY");
      }

      // 缺少 summary 且调用消息无正文，不能借下一次普通回复自动产生授权入口。
      assert.equal(byId.get("call_exit")?.status, "denied");
      assert.equal(byId.get("call_exit")?.attempted, false);
      assert.equal(byId.get("call_exit")?.failure?.code, "PLAN_CONTROL_DENIED");
      assert.equal(resolveActivePlanOffer(orchestrator.store.getSnapshot().messages), null);
      assert.equal(writes.at(-1).message._ideMeta?.planOffer, undefined);

      // 手动 Plan 入口下一轮仍可直接给出完整文本方案。
      const manual = await orchestrator.sendMessage("重新规划");
      assert.equal(manual.outcome, "success");
      assert.deepEqual(requests.map(item => item.mode), ["plan", "plan", "plan"]);
      const assistant = orchestrator.store.getSnapshot().messages.at(-1);
      assert.equal(assistant?.planOffer, true);
      assert.equal(resolveActivePlanOffer(orchestrator.store.getSnapshot().messages)?.id, assistant?.id);
      const persistedAssistant = writes.findLast((entry) => entry.message.role === "assistant");
      assert.equal(persistedAssistant?.message._ideMeta?.planOffer, true);
    } finally {
      orchestrator.dispose();
      await server.close();
    }
  });

  test("Allowed Plan tools still pass the existing security gates and approval path", async () => {
    const requests = [];
    const server = await startMockGateway(async (_req, res) => {
      requests.push(1);
      res.writeHead(200, { "Content-Type": "text/event-stream" });
      if (requests.length === 1) {
        writeSseChunk(res, {
          choices: [{
            finish_reason: "tool_calls",
            delta: {
              tool_calls: [{
                index: 0,
                id: "call_outside",
                function: {
                  name: "read_file",
                  arguments: JSON.stringify({ path: "/outside/secret.txt" }),
                },
              }],
            },
          }],
        });
      } else {
        writeSseChunk(res, { choices: [{ delta: { content: "## 方案\n\n1. 继续" } }] });
      }
      writeSseDone(res);
    });

    let approvalCalls = 0;
    let dispatched = 0;
    const orchestrator = new ChatOrchestrator({
      sessionId: "plan-gate",
      initialStore: createSyncStore("plan-gate"),
      workspaceRoot: "/workspace",
      gatewayClient: new GatewayClient({ baseUrl: server.baseUrl }),
      offlineDemoOnGatewayUnavailable: false,
      toolDispatch: async () => {
        dispatched += 1;
        return { ok: true, content: "should not run" };
      },
      requestApproval: async () => {
        approvalCalls += 1;
        return false;
      },
    });

    try {
      orchestrator.setExecutionMode("plan");
      const result = await orchestrator.sendMessage("读取外部文件并规划");
      assert.equal(approvalCalls, 1, "Plan must not bypass the existing path gate");
      assert.equal(dispatched, 0, "A denied approval must never reach dispatch");
      const denied = result.receipts.find((receipt) => receipt.operationId === "call_outside");
      assert.equal(denied?.status, "denied");
      assert.equal(denied?.failure?.code, "USER_DENIED");
    } finally {
      orchestrator.dispose();
      await server.close();
    }
  });

  test("Only explicit executePlan switches to Agent; typing execute remains in Plan", async () => {
    const requests = [];
    const server = await startMockGateway(async (req, res, body) => {
      requests.push({
        mode: req.headers["x-ide-mode"],
        messages: body.messages,
      });
      res.writeHead(200, { "Content-Type": "text/event-stream" });
      const content =
        requests.length === 1
          ? "## 方案一\n\n1. 做 A"
          : requests.length === 2
            ? "## 方案二\n\n1. 做 B"
            : "已按方案执行";
      writeSseChunk(res, { choices: [{ delta: { content } }] });
      writeSseDone(res);
    });

    const writes = [];
    const orchestrator = new ChatOrchestrator({
      sessionId: "plan-confirm",
      initialStore: createSyncStore("plan-confirm"),
      gatewayClient: new GatewayClient({ baseUrl: server.baseUrl }),
      offlineDemoOnGatewayUnavailable: false,
      toolDispatch: async () => ({ ok: true, content: "ok" }),
      sessionsPersist: {
        async appendTranscriptEvent(_sessionId, message, sequence) {
          writes.push({ message, sequence });
        },
      },
    });

    try {
      orchestrator.setExecutionMode("plan");
      await orchestrator.sendMessage("规划改造");
      await orchestrator.sendMessage("执行");
      assert.deepEqual(requests.map((item) => item.mode), ["plan", "plan"]);
      assert.equal(orchestrator.getState().executionMode, "plan",
        "A typed execute request must not upgrade Plan without explicit confirmation");

      const messages = orchestrator.store.getSnapshot().messages;
      const active = resolveActivePlanOffer(messages);
      assert.ok(active);
      assert.match(active.content, /方案二/);
      assert.equal(messages.filter((message) => message.planOffer === true).length, 1,
        "Only the latest plan may keep its execution action");

      assert.equal(await orchestrator.executePlan("missing-message"), null);
      assert.equal(orchestrator.getState().executionMode, "plan");

      const sourceSeq = active.transcriptStart;
      const confirmation = orchestrator.executePlan(active.id);
      assert.equal(await orchestrator.executePlan(active.id), null, "double click must not start a second Agent");
      const result = await confirmation;
      assert.equal(result?.outcome, "success");
      assert.equal(orchestrator.getState().executionMode, "agent");
      assert.equal(requests.length, 3);
      assert.equal(requests[2].mode, "agent");
      assert.equal(requests[2].messages.at(-1).content, PLAN_EXECUTION_PROMPT_PREFIX + "\n\n" + active.content);

      const executionUser = orchestrator.store
        .getSnapshot()
        .messages
        .findLast((message) => message.role === "user");
      assert.ok(executionUser.content.startsWith(PLAN_EXECUTION_PROMPT_PREFIX));
      assert.match(executionUser.content, /做 B/);
      assert.equal(executionUser.planSourceSeq, sourceSeq);
      assert.equal(resolveActivePlanOffer(orchestrator.store.getSnapshot().messages), null);

      const persistedExecutionUser = writes.find(
        (entry) => entry.message.role === "user" && entry.message.planSourceSeq === sourceSeq,
      );
      assert.ok(persistedExecutionUser, "The replay link must persist with the user event");
    } finally {
      orchestrator.dispose();
      await server.close();
    }
  });

  test("Switching sessions and cancelling preserve isolated modes and never leave a fake offer", async () => {
    const requestSeen = Promise.withResolvers();
    const server = await startMockGateway(async (_req, res) => {
      res.writeHead(200, { "Content-Type": "text/event-stream" });
      writeSseChunk(res, { choices: [{ delta: { content: "部分方案" } }] });
      requestSeen.resolve();
      await new Promise((resolve) => res.once("close", resolve));
    });

    const orchestrator = new ChatOrchestrator({
      sessionId: "session-a",
      initialStore: createSyncStore("session-a"),
      gatewayClient: new GatewayClient({ baseUrl: server.baseUrl }),
      offlineDemoOnGatewayUnavailable: false,
      transcriptLoader: async () => [],
    });

    try {
      orchestrator.setExecutionMode("plan");
      const pending = orchestrator.sendMessage("做一份慢方案");
      await requestSeen.promise;
      orchestrator.stop("user_cancel");
      const cancelled = await pending;
      assert.equal(cancelled.outcome, "cancelled");
      assert.equal(orchestrator.getState().executionMode, "plan");
      assert.equal(resolveActivePlanOffer(orchestrator.store.getSnapshot().messages), null);

      await orchestrator.switchSession("session-b");
      assert.equal(orchestrator.getState().executionMode, "agent");
      orchestrator.setExecutionMode("ask");
      assert.equal(orchestrator.getState().executionMode, "ask");

      await orchestrator.switchSession("session-a");
      assert.equal(orchestrator.getState().executionMode, "plan");
      await orchestrator.switchSession("session-b");
      assert.equal(orchestrator.getState().executionMode, "ask");
    } finally {
      orchestrator.dispose();
      await server.close();
    }
  });

  test("Replay restores plan offers, including old _ideMeta markers, and hides executed plans", async () => {
    const baseEvents = [
      { role: "user", content: "规划", ts: 1 },
      { role: "assistant", content: "## 方案\n\n1. 修改", _ideMeta: { planOffer: true }, ts: 2 },
    ];
    const replayed = await replaySessionHistory(baseEvents);
    assert.equal(replayed[1].planOffer, true);
    assert.equal(resolveActivePlanOffer(replayed)?.id, replayed[1].id);

    const executedBySeq = await replaySessionHistory([
      ...baseEvents,
      { role: "user", content: "按确认执行", planSourceSeq: 1, ts: 3 },
      { role: "assistant", content: "完成", ts: 4 },
    ]);
    assert.equal(resolveActivePlanOffer(executedBySeq), null);

    const executedByLegacyPrompt = await replaySessionHistory([
      ...baseEvents,
      {
        role: "user",
        content: `${PLAN_EXECUTION_PROMPT_PREFIX}\n\n## 方案\n\n1. 修改`,
        ts: 3,
      },
    ]);
    assert.equal(resolveActivePlanOffer(executedByLegacyPrompt), null);
  });

  // 浏览器没有分发器。不能切换为 Agent 再按 chat 发一条看似执行的回复。
  test("No desktop dispatch means no execution and no second request", async () => {
    const modes = [];
    const server = await startMockGateway(async (req, res) => {
      modes.push(req.headers["x-ide-mode"]);
      res.writeHead(200, { "Content-Type": "text/event-stream" });
      writeSseChunk(res, { choices: [{ delta: { content: "## 方案" } }] });
      writeSseDone(res);
    });
    const chat = new ChatOrchestrator({ gatewayBaseUrl: server.baseUrl });
    try {
      chat.setExecutionMode("plan");
      await chat.sendMessage("核对目录");
      const offer = resolveActivePlanOffer(chat.store.getSnapshot().messages);
      assert.ok(offer);
      assert.equal(await chat.executePlan(offer.id), null);
      assert.deepEqual(modes, ["plan"]);
      assert.equal(chat.getExecutionMode(), "plan");
    } finally {
      chat.dispose();
      await server.close();
    }
  });

  // 两个会话的首个气泡 ID 相同。切换后的旧回调不能执行另一会话的方案。
  test("Replayed pending plans remain read-only and confirmation is session-bound", async () => {
    const events = [
      { role: "user", content: "规划" },
      { role: "assistant", content: "旧方案", _ideMeta: { planOffer: true } },
    ];
    const modes = [];
    const server = await startMockGateway(async (req, res) => {
      modes.push(req.headers["x-ide-mode"]);
      res.writeHead(200, { "Content-Type": "text/event-stream" });
      writeSseChunk(res, { choices: [{ delta: { content: "新方案" } }] });
      writeSseDone(res);
    });
    const chat = new ChatOrchestrator({
      gatewayBaseUrl: server.baseUrl,
      transcriptLoader: async () => events,
      toolDispatch: async () => assert.fail("no tool requested"),
    });
    try {
      await chat.switchSession("a");
      const offer = resolveActivePlanOffer(chat.store.getSnapshot().messages);
      await chat.switchSession("b");
      assert.equal(chat.getExecutionMode(), "plan");
      assert.equal(await chat.executePlan(offer.id, "a"), null);
      assert.deepEqual(modes, []);
      await chat.sendMessage("执行");
      assert.deepEqual(modes, ["plan"]);
      assert.equal(await chat.executePlan(offer.id, "b"), null);
      await chat.switchSession("a");
      await chat.executePlan(offer.id, "a");
      assert.deepEqual(modes, ["plan", "agent"]);
    } finally {
      chat.dispose();
      await server.close();
    }
  });

  // EOF 和长度截断都可能带非空正文，不能只凭正文存在就给执行入口。
  test("Truncated, interrupted, superseded and executed plans cannot be confirmed", async () => {
    const server = await startMockGateway(async (_req, res, body) => {
      res.writeHead(200, {
        "Content-Type": "text/event-stream",
        "x-ide-stream-resume": "0",
      });
      const truncated = body.messages.at(-1).content === "length";
      writeSseChunk(res, { choices: [{ delta: { content: "残缺" }, finish_reason: truncated ? "length" : null }] });
      if (truncated) writeSseDone(res);
      else res.end();
    });
    const chat = new ChatOrchestrator({ gatewayBaseUrl: server.baseUrl });
    try {
      chat.setExecutionMode("plan");
      for (const prompt of ["EOF", "length"]) {
        await chat.sendMessage(prompt);
        assert.equal(resolveActivePlanOffer(chat.store.getSnapshot().messages), null, prompt);
      }
      const plan = { role: "assistant", content: "方案", _ideMeta: { planOffer: true } };
      for (const events of [
        [{ ...plan, interrupted: true }],
        [{ ...plan, _ideMeta: { planOffer: true, planExecutedVia: "button" } }],
        [plan, { role: "user", content: "不要执行，重做" }],
      ]) {
        assert.equal(resolveActivePlanOffer(await replaySessionHistory(events)), null);
      }
    } finally {
      chat.dispose();
      await server.close();
    }
  });

  test("Whitelist is fail-closed for unknown tools and mutation actions", () => {
    const cases = [
      [{ type: "read_file", path: "a.ts" }, true],
      [{ type: "search", query: "plan" }, true],
      [{ type: "update_plan", plan_mode: true }, true],
      [{ type: "git", action: "status" }, true],
      [{ type: "git", action: "branch" }, true],
      [{ type: "git", action: "branch", name: "feature" }, false],
      [{ type: "lsp", action: "references" }, true],
      [{ type: "lsp", action: "rename" }, false],
      [{ type: "browser", action: "snapshot" }, true],
      [{ type: "browser", action: "click" }, false],
      [{ type: "machine", action: "overview" }, true],
      [{ type: "machine", action: "self_updates" }, false],
      [{ type: "write_file", path: "a.ts", content: "x" }, false],
      [{ type: "bash", command: "ls" }, false],
      [{ type: "run_worker", role: "backend" }, false],
      [{ type: "enter_plan_mode" }, false],
      [{ type: "exit_plan_mode" }, true],
      [{ type: "invented_readonly_tool" }, false],
      // 只检查某一层 action 会忽略分发器实际选取的 op 或可执行脚本。
      [{ type: "browser", args: { action: "snapshot" }, op: "click" }, false],
      [{ type: "browser_peek", script: "changePage()" }, false],
      [{ type: "browser", action: "check", script: "changePage()" }, false],
      [{ type: "git", action: "status", op: "push" }, false],
      [{ type: "git", action: "branch", args: { name: "feature" } }, false],
      [{ type: "automation", method: "unregistered.read" }, false],
      [{ type: "browser_snapshot" }, true],
    ];
    for (const [call, expected] of cases) {
      assert.equal(
        isPlanReadOnlyToolCall(call),
        expected,
        `${JSON.stringify(call)} should ${expected ? "pass" : "be denied"}`,
      );
    }
    assert.equal(authorizePlanToolCall({ type: "write_file" })?.code, "PLAN_MODE_READ_ONLY");
    assert.equal(authorizePlanToolCall({ type: "read_file" }), null);
  });

  test("UI exposes Ask/Agent/Plan in the original order and wires the explicit execution button", async () => {
    assert.deepEqual(
      CHAT_EXECUTION_OPTIONS.map((option) => [option.id, option.label]),
      [["ask", "Ask"], ["agent", "Agent"], ["plan", "Plan"]],
    );

    const markup = renderToStaticMarkup(
      createElement(PlanExecutionAction, {
        messageId: "assistant-plan",
        onExecute: () => {},
      }),
    );
    assert.match(markup, /data-ol-plan-execute="assistant-plan"/);
    assert.match(markup, /用 Agent 执行此方案/);
    assert.match(markup, /var\(--accent-solid\)/);

    const { ExecutionModeOptions } = await import("../src-next/features/chat/ui/ExecutionModeOptions.tsx");
    const options = renderToStaticMarkup(createElement(ExecutionModeOptions, {
      execution: "plan", disabled: false, onSelect: () => {},
    }));
    assert.deepEqual(Array.from(options.matchAll(/data-execution-mode="(.*?)"/g), match => match[1]),
      ["ask", "agent", "plan"]);
    assert.match(options, /data-execution-mode="plan" aria-checked="true"/);
    assert.doesNotMatch(options, /aria-pressed|is-active/);

    const previewMarkup = renderToStaticMarkup(
      createElement(PlanExecutionAction, { messageId: "assistant-plan" }),
    );
    assert.match(previewMarkup, /没有桌面工具/);
    assert.doesNotMatch(previewMarkup, /data-ol-plan-execute/);

    // ChatStreamView 依赖 Vite 的 import.meta.glob（shared/icons），纯 Node 里用源码断言核接线。
    const stream = stripComments(
      readFileSync(
        new URL("../src-next/features/chat/ui/ChatStreamView.tsx", import.meta.url),
        "utf8",
      ),
    );
    assert.match(stream, /resolveActivePlanOffer\(snapshot\.messages\)/);
    assert.match(stream, /\{activePlanOffer && \(/);
    assert.match(stream, /<PlanExecutionAction\s+messageId=\{activePlanOffer\.id\}/);
    assert.match(stream, /onExecutePlan\(id, activePlanOffer\.content\)/);
    assert.match(stream, /execution=\{execution\} onExecution=\{onExecution\}/);

    const store = createSyncStore("ui-plan");
    const turn = store.startTurn({ userContent: "规划" });
    store.appendTextDelta(turn.assistantMessageId, "完整方案");
    store.completeTurn(turn.assistantMessageId);
    store.markPlanOffer(turn.assistantMessageId);
    try {
      assert.equal(
        resolveActivePlanOffer(store.getSnapshot().messages)?.id,
        turn.assistantMessageId,
      );
      store.startTurn({ userContent: "重新规划" });
      assert.equal(resolveActivePlanOffer(store.getSnapshot().messages), null);
    } finally {
      store.dispose();
    }

    // 宿主曾只切换本地标签，按钮回调和会话 ID 未传到编排器。
    const app = stripComments(
      readFileSync(new URL("../src-next/app/App.tsx", import.meta.url), "utf8"),
    );
    assert.match(app, /execution=\{chatMeta\.executionMode\}/);
    assert.match(app, /setExecutionMode\(next\)/);
    assert.match(app, /onExecutePlan=\{chatMeta\.canExecutePlan/);
    assert.match(app, /executePlan\(messageId, chatMeta\.sessionId, content\)/);
  });

  test("Plan → explicit execute sends a real second Agent request that can dispatch tools", async () => {
    const requests = [];
    const server = await startMockGateway(async (req, res, body) => {
      requests.push({ mode: req.headers["x-ide-mode"], body });
      res.writeHead(200, { "Content-Type": "text/event-stream" });
      if (requests.length === 1) {
        writeSseChunk(res, { choices: [{ delta: { content: "## 方案\n\n1. 读取 README 并总结" } }] });
        writeSseDone(res);
        return;
      }
      if (requests.length === 2) {
        writeSseChunk(res, {
          choices: [{
            finish_reason: "tool_calls",
            delta: {
              tool_calls: [{
                index: 0,
                id: "call_agent_read",
                function: { name: "read_file", arguments: '{"path":"README.md"}' },
              }],
            },
          }],
        });
        writeSseDone(res);
        return;
      }
      writeSseChunk(res, { choices: [{ delta: { content: "已按方案完成" } }] });
      writeSseDone(res);
    });

    const dispatched = [];
    const orchestrator = new ChatOrchestrator({
      sessionId: "plan-second-agent",
      initialStore: createSyncStore("plan-second-agent"),
      gatewayClient: new GatewayClient({ baseUrl: server.baseUrl }),
      offlineDemoOnGatewayUnavailable: false,
      toolDispatch: async (call) => {
        dispatched.push(call.type);
        return { ok: true, content: "README ok" };
      },
    });

    try {
      orchestrator.setExecutionMode("plan");
      const planned = await orchestrator.sendMessage("规划 README 总结");
      assert.equal(planned.outcome, "success");
      assert.deepEqual(requests.map((item) => item.mode), ["plan"]);
      const offer = resolveActivePlanOffer(orchestrator.store.getSnapshot().messages);
      assert.ok(offer);
      assert.equal(orchestrator.getState().executionMode, "plan");

      const executed = await orchestrator.executePlan(offer.id);
      assert.equal(executed?.outcome, "success");
      assert.equal(orchestrator.getState().executionMode, "agent");
      assert.deepEqual(requests.map((item) => item.mode), ["plan", "agent", "agent"]);
      assert.equal(
        requests[1].body.messages.at(-1).content,
        `${PLAN_EXECUTION_PROMPT_PREFIX}\n\n${offer.content.trim()}`,
      );
      assert.deepEqual(dispatched, ["read_file"]);
      const receipt = executed.receipts.find((item) => item.operationId === "call_agent_read");
      assert.equal(receipt?.status, "executed");
    } finally {
      orchestrator.dispose();
      await server.close();
    }
  });
});
