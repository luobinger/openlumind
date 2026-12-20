import { describe, test } from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import { register } from "tsx/esm/api";

register();

const {
  ChatOrchestrator,
  extractAutoTitle,
  normalizePendingStreamDrafts,
} = await import("../src-next/app/chatOrchestrator.ts");
const { GatewayClient } = await import("../src-next/core/gateway/index.ts");
const { MemoryStorage } = await import("../src-next/core/storage/index.ts");
const { ChatStore } = await import("../src-next/features/chat/engine/index.ts");
const { WAVE3_SETTINGS_STORAGE_KEY } = await import("../src-next/features/context/index.ts");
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
              finish_reason: "tool_calls",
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
              finish_reason: "tool_calls",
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

  test("9. sendMessage() passes multimodal image_url content array to gateway and stores attachments", async () => {
    let capturedMessages = null;
    const server = await startMockGateway(async (_req, res, body) => {
      capturedMessages = body.messages;
      res.writeHead(200, { "Content-Type": "text/event-stream" });
      writeSseChunk(res, { choices: [{ delta: { content: "已看到截图。" } }] });
      res.write("data: [DONE]\n\n");
      res.end();
    });

    const imageDataUrl = "data:image/png;base64,iVBORw0KGgo=";
    const orchestrator = new ChatOrchestrator({
      sessionId: "s-multimodal",
      initialStore: createSyncStore("s-multimodal"),
      gatewayClient: new GatewayClient({ baseUrl: server.baseUrl }),
    });

    try {
      const result = await orchestrator.sendMessage("分析报错截图", [
        {
          id: "att_img_1",
          kind: "image",
          name: "err.png",
          mimeType: "image/png",
          sizeBytes: 12,
          dataUrl: imageDataUrl,
        },
      ]);
      assert.equal(result.outcome, "success");
      const userPayload = capturedMessages.find((m) => m.role === "user");
      assert.ok(Array.isArray(userPayload.content), "gateway must receive multimodal content array");
      assert.deepEqual(userPayload.content, [
        { type: "text", text: "分析报错截图" },
        { type: "image_url", image_url: { url: imageDataUrl } },
      ]);
      const storedUser = orchestrator.store.getSnapshot().messages[0];
      assert.equal(storedUser.attachments?.length, 1);
      assert.equal(storedUser.attachments?.[0]?.name, "err.png");
    } finally {
      orchestrator.dispose();
      await server.close();
    }
  });

  test("10. editAndResend() and regenerateMessage() truncate store and SQLite sequence accurately", async () => {
    let callCount = 0;
    const server = await startMockGateway(async (_req, res, body) => {
      callCount += 1;
      const lastUser = [...body.messages].reverse().find((m) => m.role === "user");
      res.writeHead(200, { "Content-Type": "text/event-stream" });
      writeSseChunk(res, {
        choices: [{ delta: { content: `reply-${callCount}:${lastUser?.content ?? ""}` } }],
      });
      res.write("data: [DONE]\n\n");
      res.end();
    });

    const truncates = [];
    const appended = [];
    const orchestrator = new ChatOrchestrator({
      sessionId: "s-edit-regen",
      initialStore: createSyncStore("s-edit-regen"),
      gatewayClient: new GatewayClient({ baseUrl: server.baseUrl }),
      sessionsPersist: {
        async appendTranscriptEvent(sid, msg, seq) {
          appended.push({ sid, role: msg.role, content: msg.content, seq });
        },
        async truncateTranscript(sid, length) {
          truncates.push({ sid, length });
        },
      },
    });

    try {
      await orchestrator.sendMessage("第一轮");
      await orchestrator.sendMessage("第二轮");
      const snapBefore = orchestrator.store.getSnapshot();
      assert.equal(snapBefore.messages.length, 4);
      const secondUserId = snapBefore.messages[2].id;

      // Edit second user message and resend
      const editRes = await orchestrator.editAndResend(secondUserId, "第二轮-已编辑");
      assert.equal(editRes.outcome, "success");
      const snapAfterEdit = orchestrator.store.getSnapshot();
      assert.equal(snapAfterEdit.messages.length, 4);
      assert.equal(snapAfterEdit.messages[2].content, "第二轮-已编辑");
      assert.equal(snapAfterEdit.messages[3].content, "reply-3:第二轮-已编辑");
      assert.deepEqual(truncates[0], { sid: "s-edit-regen", length: 2 });

      // Regenerate latest assistant reply
      const regenRes = await orchestrator.regenerateMessage(snapAfterEdit.messages[3].id);
      assert.equal(regenRes.outcome, "success");
      const snapAfterRegen = orchestrator.store.getSnapshot();
      assert.equal(snapAfterRegen.messages.length, 4);
      assert.equal(snapAfterRegen.messages[2].content, "第二轮-已编辑");
      assert.equal(snapAfterRegen.messages[3].content, "reply-4:第二轮-已编辑");
      assert.deepEqual(truncates[1], { sid: "s-edit-regen", length: 3 });
      assert.ok(appended.length >= 6);
    } finally {
      orchestrator.dispose();
      await server.close();
    }
  });

  test("11. checkPendingDrafts(), restoreDraft(), and discardDraft() handle real stream_draft records", async () => {
    const cleared = [];
    let draftRows = [
      {
        sessionId: "s-draft",
        gen: 7,
        text: "中断前已生成的内容",
        reasoning: "中间推理",
        html: "<div>snap</div>",
        htmlAt: 12345,
      },
      { sessionId: "empty-draft", gen: 1, text: "   ", reasoning: "" },
    ];

    const normalized = normalizePendingStreamDrafts(draftRows);
    assert.equal(normalized.length, 1);
    assert.equal(normalized[0].sessionId, "s-draft");

    const orchestrator = new ChatOrchestrator({
      sessionId: "s-draft",
      initialStore: createSyncStore("s-draft"),
      sessionsPersist: {
        async appendTranscriptEvent() {},
        async readAllDrafts() {
          return draftRows;
        },
        async clearDraft(sid) {
          cleared.push(sid);
          draftRows = draftRows.filter((d) => d.sessionId !== sid);
        },
      },
    });

    try {
      const found = await orchestrator.checkPendingDrafts();
      assert.equal(found.length, 1);
      assert.equal(orchestrator.getState().activePendingDraft?.text, "中断前已生成的内容");

      const restored = await orchestrator.restoreDraft("s-draft");
      assert.ok(restored);
      assert.equal(restored.content, "中断前已生成的内容");
      assert.equal(restored.thinking, "中间推理");
      assert.equal(orchestrator.getState().activePendingDraft, null);
      assert.deepEqual(cleared, ["s-draft"]);
      assert.equal(orchestrator.store.getSnapshot().messages.length, 1);

      // Test discard path
      draftRows = [{ sessionId: "s-draft", gen: 8, text: "丢弃草稿", reasoning: "" }];
      await orchestrator.checkPendingDrafts();
      assert.ok(orchestrator.getState().activePendingDraft);
      await orchestrator.discardDraft("s-draft");
      assert.equal(orchestrator.getState().activePendingDraft, null);
      assert.deepEqual(cleared, ["s-draft", "s-draft"]);
    } finally {
      orchestrator.dispose();
    }
  });

  test("12. auto-title extraction and onTitleSuggested + optional titleSummarizer fire on first turn only", async () => {
    assert.equal(
      extractAutoTitle("请帮我排查 `src/app.ts` 的启动崩溃问题 https://example.com 。"),
      "排查 src/app.ts 的启动崩溃问题",
    );
    assert.equal(
      extractAutoTitle("", [
        { id: "a", kind: "image", name: "bug.png", mimeType: "image/png", sizeBytes: 10 },
      ]),
      "图片: bug.png",
    );

    const server = await startMockGateway(async (_req, res) => {
      res.writeHead(200, { "Content-Type": "text/event-stream" });
      writeSseChunk(res, { choices: [{ delta: { content: "好的" } }] });
      res.write("data: [DONE]\n\n");
      res.end();
    });

    const suggested = [];
    const orchestrator = new ChatOrchestrator({
      sessionId: "s-title",
      initialStore: createSyncStore("s-title"),
      gatewayClient: new GatewayClient({ baseUrl: server.baseUrl }),
      onTitleSuggested: (sid, title) => suggested.push({ sid, title }),
      titleSummarizer: async (text) => `摘要:${text.slice(0, 6)}`,
    });

    try {
      await orchestrator.sendMessage("请帮我分析 Rust IPC 签名差异问题");
      await new Promise((resolve) => setTimeout(resolve, 20));
      await orchestrator.sendMessage("第二条消息不应再次触发标题");
      await new Promise((resolve) => setTimeout(resolve, 20));

      assert.equal(suggested.length, 2);
      assert.equal(suggested[0].sid, "s-title");
      assert.equal(suggested[0].title, "分析 Rust IPC 签名差异问题");
      assert.equal(suggested[1].title, "摘要:请帮我分析");
    } finally {
      orchestrator.dispose();
      await server.close();
    }
  });

  test("13. wave3Host uses real injected wave3Deps (storage settings + ipc invoke) with zero empty stubs", async () => {
    const server = await startMockGateway(async (_req, res) => {
      res.writeHead(200, { "Content-Type": "text/event-stream" });
      writeSseChunk(res, { choices: [{ delta: { content: "ok" } }] });
      res.write("data: [DONE]\n\n");
      res.end();
    });

    const storage = new MemoryStorage({
      [WAVE3_SETTINGS_STORAGE_KEY]: JSON.stringify({
        productDocs: false,
        autoMemoryExtraction: true,
        autoHandoffEnabled: true,
      }),
    });
    const invoked = [];
    const notified = [];

    const orchestrator = new ChatOrchestrator({
      sessionId: "s-wave3-real",
      initialStore: createSyncStore("s-wave3-real"),
      gatewayClient: new GatewayClient({ baseUrl: server.baseUrl }),
      wave3Deps: {
        storage,
        invoke: async (command, args) => {
          invoked.push({ command, args });
          if (command === "rea_module_state") {
            return { enabled: true };
          }
          return { ok: true };
        },
        notify: (msg) => notified.push(msg),
      },
    });

    try {
      const flags = orchestrator.wave3Host.flags();
      assert.equal(flags.productDocs, false);
      assert.equal(flags.autoMemoryExtraction, true);

      const res = await orchestrator.sendMessage("检查 wave3 真实接线");
      assert.equal(res.outcome, "success");
      assert.ok(
        invoked.some((entry) => entry.command === "rea_module_state"),
        "wave3Host.prepare() must invoke real rea_module_state IPC",
      );
      assert.equal(orchestrator.wave3Host.skillAllowed("rea-reverse-engineering"), true);
      assert.equal(notified.length, 0);
    } finally {
      orchestrator.dispose();
      await server.close();
    }
  });
});

const { createDesktopTranscriptLoader } = await import("../src-next/app/sessionHistory.ts");
const { resolveJumpMessage } = await import("../src-next/features/chat/ui/jumpToMessage.ts");
const { createDefaultSessionsPersist } = await import("../src-next/app/chatOrchestratorHelpers.ts");
const { ipc } = await import("../src-next/core/ipc/index.ts");

describe("P2-4 会话检索、重放和续写", () => {
  test("第 5 页的重复文本按原始序号定位，跨页工具组合并后追加和重试仍按事件数落盘", async () => {
    const events = Array.from({ length: 511 }, () => ({ role: "system", content: "隐藏" }));
    events[0] = { role: "user", content: "相同文本" };
    events[509] = { role: "user", content: [{ text: "相同" }, { content: "文本" }] };
    events.push(
      { role: "assistant", content: "检索过程", tool_calls: [{ id: "t", name: "read" }] },
      { role: "tool", tool_call_id: "t", content: "返回" },
      { role: "assistant", content: "相同文本", _ideMeta: { notice: { quiet: true } } },
      { role: "assistant", content: "相同文本" },
      { role: "system", content: "尾部隐藏" },
    );
    const starts = [];
    const transcriptLoader = createDesktopTranscriptLoader(() => true, {
      async transcriptWindow({ sessionId, start, limit }) {
        starts.push(start);
        const messages = events.slice(start, start + Math.min(limit, 128));
        return { sessionId, start, end: start + messages.length, total: events.length, messages };
      },
    });
    const writes = [];
    const server = await startMockGateway(async (_req, res) => {
      res.writeHead(200, { "Content-Type": "text/event-stream" });
      writeSseChunk(res, { choices: [{ delta: { content: "回复" } }] });
      res.end("data: [DONE]\n\n");
    });
    const orchestrator = new ChatOrchestrator({
      transcriptLoader,
      gatewayClient: new GatewayClient({ baseUrl: server.baseUrl }),
      sessionsPersist: {
        async appendTranscriptEvent(_id, message, sequence) { writes.push([message.role, sequence]); },
        async truncateTranscript(_id, length) { writes.push(["truncate", length]); },
      },
    });
    try {
      const store = await orchestrator.switchSession("s");
      const { messages } = store.getSnapshot();
      assert.deepEqual(starts, [0, 128, 256, 384, 512]);
      assert.equal(messages.length, 3);
      const jump = (messageSeq, snippet = "相同文本") =>
        resolveJumpMessage(messages, { sessionId: "s", messageSeq, snippet });
      assert.equal(jump(514), messages[2]);
      assert.equal(jump(511, "检索过程"), messages[2]);
      assert.equal(jump(509, "相同 文本"), messages[1]);
      assert.equal(jump(513), null, "隐藏事件不能合并成可定位消息");
      assert.equal(jump(514, "已编辑"), null);
      assert.equal(jump(1), null);
      assert.equal(jump(undefined), null, "只有片段且存在多个命中不能猜");
      assert.equal((await orchestrator.sendMessage("续写")).outcome, "success");
      assert.equal(resolveJumpMessage(store.getSnapshot().messages, {
        sessionId: "s", messageSeq: 517, snippet: "回复",
      }).content, "回复");
      assert.equal((await orchestrator.regenerateMessage(messages[2].id)).outcome, "success");
      assert.equal((await orchestrator.editAndResend(messages[1].id, "修改")).outcome, "success");
      assert.deepEqual(writes, [["user", 516], ["assistant", 517], ["truncate", 511],
        ["assistant", 511], ["truncate", 509], ["user", 509], ["assistant", 510]]);
    } finally {
      orchestrator.dispose();
      await server.close();
    }
  });

  test("旧转录仅在有历史且首窗为空时触发一次快照迁移，重读无结果保留原会话", async () => {
    const calls = [];
    const transcriptLoader = createDesktopTranscriptLoader((id) => id !== "new", {
      async transcriptWindow({ sessionId }) {
        const messages = sessionId === "old" && calls.includes("snapshot")
          ? [{ role: "user", content: "迁移后正文" }] : [];
        calls.push(sessionId);
        return { sessionId, start: 0, end: messages.length, total: messages.length, messages };
      },
      async snapshotLoad() { calls.push("snapshot"); },
    });
    const orchestrator = new ChatOrchestrator({ transcriptLoader });
    try {
      await orchestrator.switchSession("new");
      const old = await orchestrator.switchSession("old");
      assert.equal(old.getSnapshot().messages[0].content, "迁移后正文");
      await assert.rejects(orchestrator.switchSession("missing"), /未读到转录/);
      assert.deepEqual(calls, ["new", "old", "snapshot", "old", "missing", "snapshot", "missing"]);
      assert.equal(orchestrator.store, old);
    } finally {
      orchestrator.dispose();
    }
  });

  test("分块按 UTF-8 字节续读，进度停滞和长度变化必须报错", async () => {
    const offsets = [];
    const port = {
      async transcriptWindow({ sessionId }) {
        return { sessionId, start: 0, end: 1, total: 1, messages: [
          { role: "assistant", content: "预览", _openlumindTranscript: { sequence: 0, chunked: true, contentBytes: 6 } },
        ] };
      },
      async transcriptContentSlice({ sessionId, sequence, offset }) {
        offsets.push(offset);
        return { sessionId, sequence, offset, totalBytes: 6, nextOffset: offset + 3,
          complete: offset === 3, content: offset === 0 ? "历" : "史" };
      },
    };
    const load = createDesktopTranscriptLoader(() => true, port);
    assert.equal((await load("s"))[0].content, "历史");
    assert.deepEqual(offsets, [0, 3]);
    const original = port.transcriptWindow;
    port.transcriptWindow = async args => {
      const page = await original(args);
      const event = page.messages[0];
      event._hostTranscript = event._openlumindTranscript;
      delete event._openlumindTranscript;
      return page;
    };
    assert.equal((await load("s"))[0].content, "历史");
    const text = 'User text: {"_hostTranscript":{"chunked":true}}';
    port.transcriptWindow = async args => ({ ...await original(args), messages: [{ role: "user", content: text }] });
    assert.equal((await load("s"))[0].content, text);
    port.transcriptWindow = original;
    port.transcriptContentSlice = async (args) => ({ ...args, totalBytes: 6, nextOffset: 0 });
    await assert.rejects(load("s"), /分块不完整/);
    port.transcriptWindow = async (args) => ({ ...args, total: 5, messages: [], end: 0 });
    await assert.rejects(load("s"), /不完整/);
    port.transcriptWindow = async (args) => ({
      ...args, total: 2 + args.start, messages: [{ role: "assistant" }], end: args.start + 1,
    });
    await assert.rejects(load("s"), /读取期间已变更/);
  });

  test("较慢的历史读取、重新点回当前会话和销毁均不应覆盖最后选择", async () => {
    const slow = Promise.withResolvers();
    let pending = slow;
    const selected = [];
    const orchestrator = new ChatOrchestrator({
      sessionId: "initial",
      eventBus: { emit(_event, payload) { selected.push(payload.sessionId); } },
      transcriptLoader: async (id) => id === "slow" ? pending.promise : [{ role: "user", content: id }],
    });
    const first = orchestrator.switchSession("slow");
    await Promise.resolve();
    assert.equal(orchestrator.getState().sessionId, "initial");
    const latest = await orchestrator.switchSession("latest");
    slow.resolve([{ role: "user", content: "过期" }]);
    await first;
    assert.equal(orchestrator.store, latest);
    pending = Promise.withResolvers();
    const second = orchestrator.switchSession("slow");
    await orchestrator.switchSession("latest");
    pending.resolve([]);
    await second;
    assert.equal(orchestrator.store, latest);
    pending = Promise.withResolvers();
    const third = orchestrator.switchSession("slow");
    orchestrator.dispose();
    pending.resolve([]);
    await third;
    assert.deepEqual(selected, ["latest"]);
  });

  test("首条写入成功才通知近期会话，落盘失败不显示空会话", async (t) => {
    let checkpoint = 0;
    t.mock.method(ipc.conversationStore, "sessionLoad", async () => ({
      id: "s", memory: { transcriptCheckpoint: checkpoint },
    }));
    let unavailable = true;
    t.mock.method(ipc.conversationStore, "transcriptAppend", async () => {
      if (unavailable) throw new Error("写入失败");
      checkpoint++;
    });
    const notifications = [];
    const port = createDefaultSessionsPersist(() => notifications.push(checkpoint));
    await assert.rejects(port.appendTranscriptEvent("s", { role: "user" }, 0), /写入失败/);
    assert.deepEqual(notifications, []);
    unavailable = false;
    await port.appendTranscriptEvent("s", { role: "user" }, 0);
    await port.appendTranscriptEvent("s", { role: "assistant" }, 1);
    assert.deepEqual(notifications, [1]);
  });

  test("桌面 append 复用真实会话元数据并拒绝覆盖已变化的历史", async (t) => {
    const saved = { id: "s", name: "已有标题", project: "/project", memory: { transcriptCheckpoint: 7 } };
    t.mock.method(ipc.conversationStore, "sessionLoad", async () => saved);
    const append = t.mock.method(ipc.conversationStore, "transcriptAppend", async () => {});
    const port = createDefaultSessionsPersist();
    await port.appendTranscriptEvent("s", { role: "user" }, 7);
    const request = append.mock.calls[0].arguments[0];
    assert.deepEqual(request.session.memory, saved.memory);
    assert.equal(request.session.name, saved.name);
    assert.equal(request.session.project, saved.project);
    await assert.rejects(port.appendTranscriptEvent("s", { role: "user" }, 6), /已变更/);
    assert.equal(append.mock.callCount(), 1);
    const truncate = t.mock.method(ipc.conversationStore, "transcriptTruncate", async () => {});
    await assert.rejects(port.truncateTranscript("s", 2, 6), /已变更/);
    assert.equal(truncate.mock.callCount(), 0);
  });

  test("回复落盘失败保留草稿与错误，不得继续跳号写入", async () => {
    const server = await startMockGateway(async (_req, res) => {
      res.writeHead(200, { "Content-Type": "text/event-stream" });
      writeSseChunk(res, { choices: [{ delta: { content: "待保存" } }] });
      res.end("data: [DONE]\n\n");
    });
    const writes = [];
    const orchestrator = new ChatOrchestrator({
      gatewayClient: new GatewayClient({ baseUrl: server.baseUrl }),
      sessionsPersist: {
        async appendTranscriptEvent(_id, message, sequence) {
          writes.push(sequence);
          if (message.role === "assistant") throw new Error("storage unavailable");
        },
        async clearDraft() { writes.push("cleared"); },
      },
    });
    try {
      assert.equal((await orchestrator.sendMessage("问题")).outcome, "error");
      assert.match(orchestrator.store.getSnapshot().error, /storage unavailable/);
      assert.equal((await orchestrator.sendMessage("另一个问题")).outcome, "error");
      assert.deepEqual(writes, [0, 1]);
    } finally {
      orchestrator.dispose();
      await server.close();
    }
  });

  test("裁剪失败时原记录与错误仍在，不继续发请求", async () => {
    const orchestrator = new ChatOrchestrator({
      transcriptLoader: async () => [{ role: "user", content: "原问题" }],
      sessionsPersist: {
        async truncateTranscript() { throw new Error("storage unavailable"); },
        async appendTranscriptEvent() { throw new Error("unexpected append"); },
      },
    });
    try {
      const store = await orchestrator.switchSession("s");
      const first = store.getSnapshot().messages[0];
      const result = await orchestrator.editAndResend(first.id, "修改");
      assert.equal(result.outcome, "error");
      assert.equal(store.getSnapshot().messages[0].content, "原问题");
      assert.match(store.getSnapshot().error, /storage unavailable/);
    } finally {
      orchestrator.dispose();
    }
  });
});

test("Ask 按聊天请求发送，即使模型仍请求工具也不会执行桌面操作", async () => {
  // 只改选择器文案或只改网关头，都会让 Ask 仍能调用已挂载的机器探针。
  const requests = [];
  let dispatched = 0;
  const server = await startMockGateway(async (req, res) => {
    requests.push(req.headers["x-ide-mode"]);
    res.writeHead(200, { "Content-Type": "text/event-stream" });
    const delta = requests.length === 1 ? {
      tool_calls: [{ index: 0, id: "ask_probe", function: { name: "machine", arguments: '{"action":"overview"}' } }],
    } : { content: "收到" };
    writeSseChunk(res, { choices: [{ delta, finish_reason: delta.tool_calls ? "tool_calls" : "stop" }] });
    res.end("data: [DONE]\n\n");
  });
  const chat = new ChatOrchestrator({
    sessionId: "execution", initialStore: createSyncStore("execution"),
    gatewayClient: new GatewayClient({ baseUrl: server.baseUrl }),
    offlineDemoOnGatewayUnavailable: false,
    toolDispatch: async () => { dispatched++; return { ok: true }; },
    machineProbe: async () => { dispatched++; return { ok: true, supported: true }; },
  });
  try {
    chat.setExecutionMode("ask");
    const result = await chat.sendMessage("只回答");
    assert.equal(dispatched, 0);
    assert.notEqual(result.outcome, "success");
    assert.deepEqual(requests, ["chat"]);
    chat.setExecutionMode("agent");
    assert.equal((await chat.sendMessage("切回")).outcome, "success");
    assert.deepEqual(requests, ["chat", "agent"]);
  } finally {
    chat.dispose();
    await server.close();
  }
});

test("干净 EOF 且缺少 [DONE] 的聊天流不得报成功", async () => {
  let resumeCalls = 0;
  const server = await startMockGateway(async (req, res) => {
    if (req.url === "/v1/stream/resume") {
      resumeCalls += 1;
      res.writeHead(404, { "Content-Type": "application/json" });
      res.end(JSON.stringify({ error: { message: "not found" } }));
      return;
    }
    res.writeHead(200, {
      "Content-Type": "text/event-stream",
      "x-ide-stream-resume": "0",
    });
    writeSseChunk(res, { choices: [{ delta: { content: "半截回答" } }] });
    // 正常 close 但缺少 [DONE]：代理或半关闭连接会把断流表现成干净 EOF。
    res.end();
  });
  const chat = new ChatOrchestrator({
    sessionId: "eof-incomplete",
    initialStore: createSyncStore("eof-incomplete"),
    gatewayClient: new GatewayClient({ baseUrl: server.baseUrl }),
    offlineDemoOnGatewayUnavailable: false,
  });
  try {
    const result = await chat.sendMessage("测试截断");
    assert.equal(result.outcome, "error");
    assert.equal(resumeCalls, 0);
    const snapshot = chat.store.getSnapshot();
    assert.match(snapshot.error ?? "", /terminal|ended|interrupted|中断/i);
    const assistant = snapshot.messages.at(-1);
    assert.equal(assistant?.settled, true);
    assert.match(assistant?.error ?? "", /terminal|ended|interrupted|中断/i);
    assert.equal((assistant?.toolCalls ?? []).length, 0);
  } finally {
    chat.dispose();
    await server.close();
  }
});

test("未完整终止的流不得分发工具调用（完整参数与半个参数都不得执行）", async () => {
  let mode = "full-args";
  const server = await startMockGateway(async (req, res) => {
    if (req.url === "/v1/stream/resume") {
      res.writeHead(404, { "Content-Type": "application/json" });
      res.end(JSON.stringify({ error: { message: "not found" } }));
      return;
    }
    res.writeHead(200, {
      "Content-Type": "text/event-stream",
      "x-ide-stream-resume": "0",
    });
    const args = mode === "full-args" ? '{"path":"README.md"}' : '{"path":"READ';
    writeSseChunk(res, {
      choices: [{
        delta: {
          tool_calls: [{ index: 0, id: `call_${mode}`, function: { name: "read_file", arguments: args } }],
        },
      }],
    });
    // 没有 finish_reason 也没有 [DONE]：模型轮尚未完整终止。
    res.end();
  });

  try {
    for (const currentMode of ["full-args", "half-args"]) {
      mode = currentMode;
      let dispatched = 0;
      const chat = new ChatOrchestrator({
        sessionId: `unterminated-${currentMode}`,
        initialStore: createSyncStore(`unterminated-${currentMode}`),
        gatewayClient: new GatewayClient({ baseUrl: server.baseUrl }),
        offlineDemoOnGatewayUnavailable: false,
        toolDispatch: async () => {
          dispatched += 1;
          return { ok: true, content: "不应执行" };
        },
      });
      try {
        chat.setExecutionMode("agent");
        const result = await chat.sendMessage("读取文件");
        assert.equal(result.outcome, "error", `${currentMode} must fail closed`);
        assert.equal(dispatched, 0, `${currentMode} must not dispatch a tool call`);
        assert.equal(result.receipts.length, 0);
        const assistant = chat.store.getSnapshot().messages.at(-1);
        assert.equal((assistant?.toolCalls ?? []).length, 0);
      } finally {
        chat.dispose();
      }
    }
  } finally {
    await server.close();
  }
});
