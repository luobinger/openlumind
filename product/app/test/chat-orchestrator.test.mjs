import { describe, test } from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import { register } from "tsx/esm/api";

register();

const { ChatOrchestrator } = await import("../src-next/app/chatOrchestrator.ts");
const { GatewayClient } = await import("../src-next/core/gateway/index.ts");
const { ChatStore } = await import("../src-next/features/chat/engine/index.ts");
const { parseMarkdown } = await import("../src-next/features/chat/markdown/markdownParser.ts");

function createSyncStore(sessionId = "test-session") {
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
  const baseUrl = `http://127.0.0.1:${address.port}`;
  return {
    baseUrl,
    close: () => new Promise((resolve) => server.close(resolve)),
  };
}

function writeSseChunk(res, payload) {
  res.write(`data: ${JSON.stringify(payload)}\n\n`);
}

describe("ChatOrchestrator end-to-end", () => {
  test("1. streams SSE deltas from mock 8787 gateway into ChatStore and settles", async () => {
    const server = await startMockGateway(async (req, res) => {
      assert.equal(req.url, "/v1/chat/completions");
      res.writeHead(200, {
        "Content-Type": "text/event-stream",
        "Cache-Control": "no-cache",
      });
      writeSseChunk(res, { choices: [{ delta: { reasoning_content: "思考中" } }] });
      writeSseChunk(res, { choices: [{ delta: { content: "你好，" } }] });
      writeSseChunk(res, { choices: [{ delta: { content: "OpenLumind!" } }] });
      res.write("data: [DONE]\n\n");
      res.end();
    });

    const store = createSyncStore("s1");
    const orchestrator = new ChatOrchestrator({
      sessionId: "s1",
      initialStore: store,
      gatewayClient: new GatewayClient({ baseUrl: server.baseUrl }),
      offlineDemoOnGatewayUnavailable: false,
    });

    try {
      const result = await orchestrator.sendMessage("测试流式");
      assert.equal(result.outcome, "success");

      const snap = orchestrator.store.getSnapshot();
      assert.equal(snap.status, "idle");
      assert.equal(snap.messages.length, 2);
      assert.equal(snap.messages[0].role, "user");
      assert.equal(snap.messages[0].content, "测试流式");
      assert.equal(snap.messages[1].role, "assistant");
      assert.equal(snap.messages[1].thinking, "思考中");
      assert.equal(snap.messages[1].content, "你好，OpenLumind!");
      assert.equal(snap.messages[1].settled, true);
    } finally {
      orchestrator.dispose();
      await server.close();
    }
  });

  test("2. stop() aborts active SSE stream immediately, sets aborted, and ignores late chunks", async () => {
    let secondChunkSent = false;
    const server = await startMockGateway(async (_req, res) => {
      res.writeHead(200, { "Content-Type": "text/event-stream" });
      writeSseChunk(res, { choices: [{ delta: { content: "第一段" } }] });
      setTimeout(() => {
        if (!res.writableEnded) {
          secondChunkSent = true;
          writeSseChunk(res, { choices: [{ delta: { content: "不应到达的后续内容" } }] });
          res.write("data: [DONE]\n\n");
          res.end();
        }
      }, 250);
    });

    const store = createSyncStore("s2");
    const orchestrator = new ChatOrchestrator({
      sessionId: "s2",
      initialStore: store,
      gatewayClient: new GatewayClient({ baseUrl: server.baseUrl }),
      offlineDemoOnGatewayUnavailable: false,
    });

    try {
      const sendPromise = orchestrator.sendMessage("开始长输出");
      await new Promise((resolve) => setTimeout(resolve, 60));

      orchestrator.stop();
      const result = await sendPromise;

      assert.equal(result.outcome, "cancelled");
      assert.equal(secondChunkSent, false);
      const snap = orchestrator.store.getSnapshot();
      assert.equal(snap.status, "aborted");
      const assistant = snap.messages.find((m) => m.role === "assistant");
      assert.ok(assistant);
      assert.equal(assistant.settled, true);
      assert.ok(!assistant.content.includes("不应到达的后续内容"));
    } finally {
      orchestrator.dispose();
      await server.close();
    }
  });

  test("3. denies dangerous command via security gates (attempted=false) and routes safe machine probe", async () => {
    let round = 0;
    let dangerousExecuted = false;
    let machineProbeCalled = false;

    const server = await startMockGateway(async (_req, res) => {
      round += 1;
      res.writeHead(200, { "Content-Type": "text/event-stream" });
      if (round === 1) {
        writeSseChunk(res, {
          choices: [
            {
              delta: {
                tool_calls: [
                  {
                    index: 0,
                    id: "call_danger",
                    function: { name: "cmd", arguments: JSON.stringify({ command: "rm -rf /" }) },
                  },
                  {
                    index: 1,
                    id: "call_machine",
                    function: { name: "machine", arguments: JSON.stringify({ action: "overview" }) },
                  },
                ],
              },
            },
          ],
        });
      } else {
        writeSseChunk(res, { choices: [{ delta: { content: "已完成安全拦截与探针探测。" } }] });
      }
      res.write("data: [DONE]\n\n");
      res.end();
    });

    const store = createSyncStore("s3");
    const orchestrator = new ChatOrchestrator({
      sessionId: "s3",
      initialStore: store,
      gatewayClient: new GatewayClient({ baseUrl: server.baseUrl }),
      offlineDemoOnGatewayUnavailable: false,
      toolDispatch: async (call) => {
        if (call.type === "cmd") {
          dangerousExecuted = true;
        }
        return { ok: true, content: "unexpected" };
      },
      machineProbe: async ({ action }) => {
        machineProbeCalled = true;
        assert.equal(action, "overview");
        return { ok: true, supported: true, text: "macOS CPU OK" };
      },
    });

    try {
      const result = await orchestrator.sendMessage("检查系统并执行");
      assert.equal(result.outcome, "success");
      assert.equal(dangerousExecuted, false, "dangerous command must never be dispatched");
      assert.equal(machineProbeCalled, true, "read-only machine probe must route to machine_probe_command");

      const denied = result.receipts.find((r) => r.operationId === "call_danger");
      const machine = result.receipts.find((r) => r.operationId === "call_machine");
      assert.ok(denied);
      assert.equal(denied.status, "denied");
      assert.equal(denied.attempted, false);
      assert.ok(machine);
      assert.equal(machine.status, "executed");
      assert.equal(machine.ok, true);
    } finally {
      orchestrator.dispose();
      await server.close();
    }
  });

  test("4. blocks completion with CHECK_MISSING when workspace code is mutated without verification evidence", async () => {
    let round = 0;
    const server = await startMockGateway(async (_req, res) => {
      round += 1;
      res.writeHead(200, { "Content-Type": "text/event-stream" });
      if (round === 1) {
        writeSseChunk(res, {
          choices: [
            {
              delta: {
                tool_calls: [
                  {
                    index: 0,
                    id: "call_write_code",
                    function: {
                      name: "write",
                      arguments: JSON.stringify({
                        path: "/workspace/src/app.ts",
                        content: "export const ok = true;",
                      }),
                    },
                  },
                ],
              },
            },
          ],
        });
      } else {
        writeSseChunk(res, { choices: [{ delta: { content: "已写入代码。" } }] });
      }
      res.write("data: [DONE]\n\n");
      res.end();
    });

    const store = createSyncStore("s4");
    const orchestrator = new ChatOrchestrator({
      sessionId: "s4",
      initialStore: store,
      gatewayClient: new GatewayClient({ baseUrl: server.baseUrl }),
      offlineDemoOnGatewayUnavailable: false,
      toolDispatch: async () => ({ ok: true, mutated: true, changedFiles: 1, content: "written" }),
    });

    try {
      const result = await orchestrator.sendMessage("修改核心代码");
      assert.equal(result.outcome, "incomplete");
      assert.ok(result.gate);
      assert.equal(result.gate.allow, false);
      assert.equal(result.gate.status, "CHECK_MISSING");
    } finally {
      orchestrator.dispose();
      await server.close();
    }
  });

  test("5. compact() sends x-ide-aux: compact lightweight request and updates summary", async () => {
    let seenAuxHeader = null;
    const server = await startMockGateway(async (req, res) => {
      seenAuxHeader = req.headers["x-ide-aux"];
      res.writeHead(200, { "Content-Type": "application/json" });
      res.end(
        JSON.stringify({
          choices: [{ message: { content: "摘要：已完成安全门禁与流式对话验证。" } }],
        }),
      );
    });

    const store = createSyncStore("s5");
    store.startTurn({ userContent: "上下文 1" });
    store.appendTextDelta(store.getSnapshot().messages[1].id, "回复 1");
    store.completeTurn();

    const orchestrator = new ChatOrchestrator({
      sessionId: "s5",
      initialStore: store,
      gatewayClient: new GatewayClient({ baseUrl: server.baseUrl }),
      offlineDemoOnGatewayUnavailable: false,
    });

    try {
      const summary = await orchestrator.compact();
      assert.equal(seenAuxHeader, "compact");
      assert.equal(summary, "摘要：已完成安全门禁与流式对话验证。");
      assert.equal(orchestrator.getState().lastCompactSummary, summary);
    } finally {
      orchestrator.dispose();
      await server.close();
    }
  });

  test("6. switchSession() reconstructs messages via ReplayEngine when rendered snapshot is absent", async () => {
    const orchestrator = new ChatOrchestrator({
      sessionId: "initial",
      snapshotLoader: async () => null,
      transcriptLoader: async (sessionId) => {
        assert.equal(sessionId, "history-without-snapshot");
        return [
          { role: "user", content: "历史问题：检查端口" },
          {
            role: "assistant",
            reasoning: "调用只读探针",
            content: "我来查一下。",
            tool_calls: [
              {
                id: "hist_tc_1",
                name: "machine",
                arguments: { action: "ports" },
              },
            ],
          },
          {
            role: "tool",
            tool_call_id: "hist_tc_1",
            content: "8787 LISTEN",
          },
          {
            role: "assistant",
            content: "端口 8787 正在监听。",
          },
        ];
      },
    });

    try {
      const nextStore = await orchestrator.switchSession("history-without-snapshot");
      const snap = nextStore.getSnapshot();
      assert.equal(snap.sessionId, "history-without-snapshot");
      assert.equal(snap.messages.length, 2);
      assert.equal(snap.messages[0].role, "user");
      assert.equal(snap.messages[0].content, "历史问题：检查端口");
      assert.equal(snap.messages[1].role, "assistant");
      assert.ok(snap.messages[1].content.includes("端口 8787 正在监听。"));
      assert.equal(snap.messages[1].toolCalls.length, 1);
      assert.equal(snap.messages[1].toolCalls[0].name, "machine");
      assert.equal(snap.messages[1].toolCalls[0].output, "8787 LISTEN");
    } finally {
      orchestrator.dispose();
    }
  });

  test("7. runDemoSequence() creates single user+assistant turn, parses real info cards, and updates contextUsedTokens", async () => {
    const store = createSyncStore("demo-check");
    const orchestrator = new ChatOrchestrator({
      sessionId: "demo-check",
      initialStore: store,
      offlineDemoOnGatewayUnavailable: true,
    });

    const observedTokens = [];
    const sub = orchestrator.subscribeMeta(() => {
      observedTokens.push(orchestrator.getState().contextUsedTokens);
    });

    try {
      await orchestrator.runDemoSequence();
      const snap = orchestrator.store.getSnapshot();
      assert.equal(snap.messages.length, 2, "demo sequence must produce exactly 1 user + 1 assistant message");
      assert.equal(snap.messages[0].role, "user");
      assert.equal(snap.messages[1].role, "assistant");
      assert.equal(snap.messages[1].settled, true);
      assert.ok(snap.messages[1].content.trim().length > 0);
      assert.equal(snap.messages[1].toolCalls.length, 2);

      const blocks = parseMarkdown(snap.messages[1].content, { isStreaming: false });
      const cardBlocks = blocks.filter((b) => b.type === "card");
      const codeFallbackBlocks = blocks.filter((b) => b.type === "code");
      const calloutBlocks = blocks.filter((b) => b.type === "callout");

      assert.equal(codeFallbackBlocks.length, 0, "demo cards must not fall back to plain code blocks");
      assert.deepEqual(
        cardBlocks.map((b) => b.fenceType),
        ["summary", "kpi", "steps"],
      );
      assert.equal(calloutBlocks.length, 1);

      const finalTokens = orchestrator.getState().contextUsedTokens;
      assert.ok(finalTokens > 0, "contextUsedTokens must reflect demo message content");
      assert.ok(observedTokens.length >= 2, "subscribeMeta should emit live contextUsedTokens updates");
      assert.ok(
        observedTokens[observedTokens.length - 1] >= observedTokens[0],
        "contextUsedTokens should grow as demo streams",
      );
    } finally {
      sub.dispose();
      orchestrator.dispose();
    }
  });

  test("8. sendMessage() offline fallback reuses existing turn without duplicate empty assistant bubble", async () => {
    const store = createSyncStore("offline-fallback");
    const orchestrator = new ChatOrchestrator({
      sessionId: "offline-fallback",
      initialStore: store,
      gatewayClient: new GatewayClient({ baseUrl: "http://127.0.0.1:1" }),
      offlineDemoOnGatewayUnavailable: true,
    });

    try {
      const result = await orchestrator.sendMessage("测试离线回退单轮气泡");
      assert.equal(result.outcome, "success");
      const snap = orchestrator.store.getSnapshot();
      assert.equal(snap.messages.length, 2);
      assert.equal(snap.messages[0].role, "user");
      assert.equal(snap.messages[0].content, "测试离线回退单轮气泡");
      assert.equal(snap.messages[1].role, "assistant");
      assert.ok(snap.messages[1].content.length > 0);
      assert.ok(orchestrator.getState().contextUsedTokens > 0);
    } finally {
      orchestrator.dispose();
    }
  });
});
