import { after, before, describe, test } from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import { register } from "tsx/esm/api";

register();

const {
  COMPACT_RETRY_POLICY,
  GATEWAY_HEADER_NAMES,
  GATEWAY_ROUTES,
  GatewayClient,
  GatewayHttpError,
  GatewaySecurityError,
  GatewayStreamResumeError,
  NO_SIMPLIFIED_PROMPT,
  REASONING_KEYS_TO_STRIP,
  assertNoRedactedLeak,
  assertNoSecretInUrl,
  buildAssembleRequest,
  buildAuxCompactRequest,
  buildGatewayHeaders,
  buildGatewayUrl,
  isMseExemptPath,
  normalizeContextWindow,
  parseSseStream,
  prepareMseEnvelope,
  skillPath,
} = await import("../src-next/core/gateway/index.ts");

function makeByteStream(chunks) {
  return new ReadableStream({
    start(controller) {
      for (const chunk of chunks) {
        controller.enqueue(chunk instanceof Uint8Array ? chunk : new TextEncoder().encode(chunk));
      }
      controller.close();
    },
  });
}

describe("gateway pure unit tests", () => {
  test("routes and URL secret guard block query secrets, userinfo, and [REDACTED", () => {
    assert.equal(GATEWAY_ROUTES.HEALTH, "/health");
    assert.equal(GATEWAY_ROUTES.IDE_ASSEMBLE, "/api/ide/assemble");
    assert.equal(GATEWAY_ROUTES.V1_STREAM_RESUME, "/v1/stream/resume");
    assert.equal(skillPath("my skill"), "/api/skills/my%20skill");

    assert.equal(
      buildGatewayUrl("http://127.0.0.1:8787", "/health", { challenge: "abc123" }),
      "http://127.0.0.1:8787/health?challenge=abc123",
    );

    for (const badUrl of [
      "http://127.0.0.1:8787/v1/models?api_key=sk-123",
      "http://127.0.0.1:8787/v1/models?token=secret",
      "http://user:pass@127.0.0.1:8787/health",
      "http://127.0.0.1:8787/health?q=[REDACTED_KEY]",
    ]) {
      assert.throws(() => assertNoSecretInUrl(badUrl), GatewaySecurityError);
    }
  });

  test("msePolicy exempts /api/crypto/*, /api/ide/assemble, /v1/models, /api/models", async () => {
    for (const path of [
      "/api/crypto/pubkey",
      "/api/crypto/session",
      "/api/ide/assemble",
      "/v1/models",
      "/api/models",
      "http://127.0.0.1:8787/api/ide/assemble?foo=bar",
    ]) {
      assert.equal(isMseExemptPath(path), true, `expected ${path} to be MSE-exempt`);
    }

    for (const path of [
      "/v1/chat/completions",
      "/v1/messages",
      "/v1/responses",
      "/api/agent/advisor",
      "/v1/stream/resume",
    ]) {
      assert.equal(isMseExemptPath(path), false, `expected ${path} NOT to be MSE-exempt`);
    }

    let sealCalls = 0;
    const mockAdapter = {
      async sealRequest({ headers, body }) {
        sealCalls += 1;
        return {
          headers: { ...headers, "x-mse": "1", "x-mse-sid": "sid-test" },
          body: JSON.stringify({ sealed: body }),
        };
      },
    };

    const exemptEnv = await prepareMseEnvelope({
      method: "POST",
      path: "/api/ide/assemble",
      headers: { "content-type": "application/json" },
      body: { messages: [] },
      adapter: mockAdapter,
    });
    assert.equal(exemptEnv.encrypted, false);
    assert.equal(sealCalls, 0);

    const sealedEnv = await prepareMseEnvelope({
      method: "POST",
      path: "/v1/chat/completions",
      headers: { "content-type": "application/json" },
      body: { messages: [] },
      adapter: mockAdapter,
    });
    assert.equal(sealedEnv.encrypted, true);
    assert.equal(sealCalls, 1);
    assert.equal(sealedEnv.headers["x-mse"], "1");
  });

  test("headers builder maps all gateway headers, validates contextWindow, and blocks injection/[REDACTED", () => {
    assert.equal(normalizeContextWindow(999), undefined);
    assert.equal(normalizeContextWindow(20_000_001), undefined);
    assert.equal(normalizeContextWindow(128000.4), 128000);

    const headers = buildGatewayHeaders(
      {
        localToken: "tok-local-123",
        modelId: "custom:deepseek",
        byoBase: "https://api.example.com/v1",
        byoKey: "****",
        byoModel: "deepseek-chat",
        byoProto: "openai",
        byoProxy: "http://127.0.0.1:7890",
        contextWindow: 200000,
        mode: "agent",
        tools: "default",
        aux: "compact",
        semantic: "1",
        semanticProfile: "v3",
        subagentRole: "research",
        voice: "natural",
        projectRoot: "/tmp/proj",
        sessionId: "sess-1",
        runId: "run-1",
        loadable: "skills",
        contextEvents: "host-v1",
        streamOffset: 42,
        streamResume: true,
        streamResumeCount: 1,
        mse: "1",
        mseKey: "k1",
        mseQuery: "q1",
        mseSeq: 7,
        mseSid: "sid-1",
        mseStream: true,
        extra: { "x-empty": "   ", "x-custom": "ok" },
      },
      "http://127.0.0.1:8787/v1/chat/completions",
    );

    assert.equal(headers[GATEWAY_HEADER_NAMES.LOCAL_TOKEN], "tok-local-123");
    assert.equal(headers[GATEWAY_HEADER_NAMES.MODEL_ID], "custom:deepseek");
    assert.equal(headers[GATEWAY_HEADER_NAMES.CONTEXT_WINDOW], "200000");
    assert.equal(headers[GATEWAY_HEADER_NAMES.STREAM_OFFSET], "42");
    assert.equal(headers[GATEWAY_HEADER_NAMES.STREAM_RESUME], "1");
    assert.equal(headers[GATEWAY_HEADER_NAMES.STREAM_RESUME_COUNT], "1");
    assert.equal(headers[GATEWAY_HEADER_NAMES.MSE_SID], "sid-1");
    assert.equal(headers[GATEWAY_HEADER_NAMES.MSE_STREAM], "1");
    assert.equal(headers["x-custom"], "ok");
    assert.equal("x-empty" in headers, false);

    const unicodeModelHeaders = buildGatewayHeaders({ modelId: "custom:Agent自定义回归" });
    assert.equal(GATEWAY_HEADER_NAMES.MODEL_ID in unicodeModelHeaders, false);
    assert.doesNotThrow(() => new Headers(unicodeModelHeaders));

    assert.throws(
      () => buildGatewayHeaders({ mode: "agent\r\nx-evil: 1" }),
      GatewaySecurityError,
    );
    assert.throws(
      () => buildGatewayHeaders({ modelId: "custom:Agent\r\nx-evil: 1" }),
      GatewaySecurityError,
    );

    // Non-local outbound [REDACTED] must be blocked.
    assert.throws(
      () =>
        assertNoRedactedLeak(
          "https://api.openai.com/v1/chat/completions",
          { messages: [{ role: "user", content: "key is [REDACTED_API_KEY]" }] },
          {},
        ),
      GatewaySecurityError,
    );

    // Local gateway allows [REDACTED] for local restoration protocol.
    assert.doesNotThrow(() =>
      assertNoRedactedLeak(
        "http://127.0.0.1:8787/v1/chat/completions",
        { messages: [{ role: "user", content: "[REDACTED_API_KEY]" }] },
        {},
      ),
    );
  });

  test("promptAssembler enforces no-simplified-prompt and compact stripping", () => {
    assert.equal(NO_SIMPLIFIED_PROMPT, true);

    const assembled = buildAssembleRequest({
      messages: [{ role: "user", content: "hello" }],
      mode: "agent",
    });
    assert.equal(assembled.localAssemble, true);
    assert.equal(assembled.path, "/api/ide/assemble");
    assert.equal(assembled.body.messages[0].x_ide_k, 0);

    const compactBody = {
      model: "deepseek-chat",
      messages: [{ role: "user", content: "summarize" }],
      tools: [{ name: "bash" }],
      tool_choice: "auto",
      toolSchemas: [1, 2],
      toolRegistry: { a: 1 },
      skillsBlock: "skills",
      mode: "agent",
    };
    for (const k of REASONING_KEYS_TO_STRIP) {
      compactBody[k] = "high";
    }

    const built = buildAuxCompactRequest({
      body: compactBody,
      headers: { mode: "agent", tools: "all", loadable: "1", sessionId: "s1" },
      contextWindow: 128000,
    });

    assert.equal(built.headers.aux, "compact");
    assert.equal(built.headers.contextWindow, 128000);
    assert.equal(built.headers.mode, undefined);
    assert.equal(built.headers.tools, undefined);
    assert.equal(built.headers.loadable, undefined);
    assert.equal(built.retryPolicy.retryLimit, 1);
    assert.equal(COMPACT_RETRY_POLICY.resumeLimit, 0);
    assert.equal("tools" in built.body, false);
    assert.equal("tool_choice" in built.body, false);
    assert.equal("skillsBlock" in built.body, false);
    for (const k of REASONING_KEYS_TO_STRIP) {
      assert.equal(k in built.body, false, `expected ${k} to be stripped`);
    }
  });

  test("parseSseStream handles split multi-byte UTF-8, CRLF, multi-line data, comments, and [DONE]", async () => {
    const encoder = new TextEncoder();
    const chineseBytes = encoder.encode('data: {"text":"你好世界"}\n\n');
    // Split directly in the middle of a multi-byte Chinese UTF-8 character!
    const splitAt = 17;
    const part1 = chineseBytes.subarray(0, splitAt);
    const part2 = chineseBytes.subarray(splitAt);

    const stream = makeByteStream([
      ": heartbeat comment\r\n",
      part1,
      part2,
      "event: delta\r\nid: evt-2\r\nretry: 1500\r\ndata: line1\r\ndata: line2\r\n\r\n",
      "data: [DONE]\n\n",
      "data: should-not-emit\n\n",
    ]);

    const events = [];
    for await (const evt of parseSseStream(stream)) {
      events.push(evt);
    }

    assert.equal(events.length, 3);
    assert.equal(events[0].data, '{"text":"你好世界"}');
    assert.equal(events[0].isDone, false);

    assert.equal(events[1].event, "delta");
    assert.equal(events[1].id, "evt-2");
    assert.equal(events[1].retry, 1500);
    assert.equal(events[1].data, "line1\nline2");

    assert.equal(events[2].data, "[DONE]");
    assert.equal(events[2].isDone, true);
  });

  test("parseSseStream stops immediately on AbortSignal", async () => {
    const ac = new AbortController();
    const stream = new ReadableStream({
      start(controller) {
        controller.enqueue(new TextEncoder().encode("data: first\n\n"));
        setTimeout(() => {
          ac.abort();
        }, 10);
      },
    });

    const received = [];
    for await (const evt of parseSseStream(stream, { signal: ac.signal })) {
      received.push(evt.data);
    }
    assert.deepEqual(received, ["first"]);
  });

  test("parseSseStream drops an unterminated trailing frame so resume offsets stay on frame boundaries", async () => {
    // 干净 EOF 若发生在事件中间，旧实现会把半个事件 flush 出来并把 byteOffset
    // 推进到半帧末尾；随后 /v1/stream/resume 会从帧中间重放，导致乱码或重复 delta。
    const complete = 'data: {"ok":1}\n\n';
    const completeBytes = Buffer.byteLength(complete, "utf8");
    for (const tail of ['data: {"half":', 'data: {"half":1}\n', "event: message_stop"]) {
      const stream = makeByteStream([complete, tail]);
      const events = [];
      for await (const evt of parseSseStream(stream)) {
        events.push(evt);
      }
      assert.equal(events.length, 1, `unterminated tail ${JSON.stringify(tail)} must be dropped`);
      assert.equal(events[0].data, '{"ok":1}');
      assert.equal(events[0].byteOffset, completeBytes);
    }
  });
});

describe("GatewayClient mock HTTP/SSE integration tests", () => {
  let server;
  let baseUrl;
  const recordedRequests = [];
  let streamDropMode = "none";
  let compactFailCount = 0;

  before(async () => {
    server = http.createServer(async (req, res) => {
      const url = new URL(req.url, "http://127.0.0.1");
      const chunks = [];
      for await (const c of req) chunks.push(c);
      const rawBody = Buffer.concat(chunks).toString("utf8");
      let jsonBody = null;
      if (rawBody) {
        try {
          jsonBody = JSON.parse(rawBody);
        } catch {
          jsonBody = rawBody;
        }
      }

      recordedRequests.push({
        method: req.method,
        pathname: url.pathname,
        search: url.search,
        headers: { ...req.headers },
        body: jsonBody,
      });

      if (url.pathname === "/health") {
        res.writeHead(200, { "content-type": "application/json" });
        res.end(JSON.stringify({ status: "ok", gateway: "local-brain", tools: 92 }));
        return;
      }

      if (url.pathname === "/api/models") {
        res.writeHead(200, { "content-type": "application/json" });
        res.end(JSON.stringify({ object: "list", data: [{ id: "deepseek-chat" }] }));
        return;
      }

      if (url.pathname === "/api/ide/assemble") {
        res.writeHead(200, { "content-type": "application/json" });
        res.end(
          JSON.stringify({
            messages: jsonBody.messages,
            version: "1.0.0",
            tools: [{ name: "bash" }],
          }),
        );
        return;
      }

      if (url.pathname === "/api/skills/my-skill") {
        res.writeHead(200, { "content-type": "application/json" });
        res.end(
          JSON.stringify({
            name: "my-skill",
            body: "# Skill Body",
            path: "/bundled/my-skill/SKILL.md",
            description: "desc",
          }),
        );
        return;
      }

      if (url.pathname === "/api/agent/advisor") {
        res.writeHead(200, { "content-type": "application/json" });
        res.end(JSON.stringify({ advice: "check logs" }));
        return;
      }

      if (url.pathname === "/v1/chat/completions" && req.headers["x-ide-aux"] === "compact") {
        if (compactFailCount > 0) {
          compactFailCount -= 1;
          res.writeHead(503, { "content-type": "application/json" });
          res.end(JSON.stringify({ error: { message: "busy", code: "gateway_busy" } }));
          return;
        }
        res.writeHead(200, { "content-type": "application/json" });
        res.end(JSON.stringify({ id: "compact-1", choices: [{ message: { content: "summary" } }] }));
        return;
      }

      if (url.pathname === "/v1/messages") {
        if (streamDropMode === "protocol-terminal") {
          res.writeHead(200, { "content-type": "text/event-stream" });
          res.end('event: message_stop\ndata: {"type":"message_stop"}\n\n');
          return;
        }
        res.writeHead(401, { "content-type": "application/json" });
        res.end(JSON.stringify({ error: { message: "invalid api key", code: "invalid_api_key" } }));
        return;
      }

      if (url.pathname === "/v1/responses") {
        if (streamDropMode === "protocol-terminal") {
          res.writeHead(200, { "content-type": "text/event-stream" });
          res.end('data: {"type":"response.completed","response":{"status":"completed"}}\n\n');
          return;
        }
        res.writeHead(403, { "content-type": "application/json" });
        res.end(JSON.stringify({ error: { message: "forbidden", code: "forbidden" } }));
        return;
      }

      if (url.pathname === "/v1/chat/completions") {
        if (streamDropMode === "clean-eof-once" || streamDropMode === "clean-eof-always") {
          res.writeHead(200, {
            "content-type": "text/event-stream",
            "x-ide-stream-resume": "1",
            "x-ide-session-id": String(req.headers["x-ide-session-id"] || "sess-mock"),
            "x-ide-run-id": String(req.headers["x-ide-run-id"] || "run-mock"),
          });
          res.write('data: {"chunk":1}\n\n');
          // Graceful EOF without [DONE]: a proxy or half-closed TCP peer can surface a
          // mid-flight drop as a normal stream end instead of a socket error.
          res.end();
          return;
        }
        if (streamDropMode === "clean-eof-nonresumable") {
          res.writeHead(200, {
            "content-type": "text/event-stream",
            "x-ide-stream-resume": "0",
          });
          res.write('data: {"chunk":1}\n\n');
          res.end();
          return;
        }
        if (streamDropMode === "clean-eof-half-frame") {
          res.writeHead(200, {
            "content-type": "text/event-stream",
            "x-ide-stream-resume": "1",
            "x-ide-session-id": String(req.headers["x-ide-session-id"] || "sess-mock"),
            "x-ide-run-id": String(req.headers["x-ide-run-id"] || "run-mock"),
          });
          res.write('data: {"chunk":1}\n\ndata: {"chunk":2');
          res.end();
          return;
        }
        if (streamDropMode === "hang-after-first") {
          res.writeHead(200, {
            "content-type": "text/event-stream",
            "x-ide-stream-resume": "1",
            "x-ide-session-id": String(req.headers["x-ide-session-id"] || "sess-mock"),
            "x-ide-run-id": String(req.headers["x-ide-run-id"] || "run-mock"),
          });
          res.write('data: {"chunk":1}\n\n');
          // Safety valve: never let the shared test server leak an open response.
          setTimeout(() => { try { res.end(); } catch { /* socket already closed */ } }, 1000).unref();
          return;
        }
        if (streamDropMode === "drop-once" || streamDropMode === "drop-always") {
          res.writeHead(200, {
            "content-type": "text/event-stream",
            "x-ide-stream-resume": "1",
            "x-ide-session-id": String(req.headers["x-ide-session-id"] || "sess-mock"),
            "x-ide-run-id": String(req.headers["x-ide-run-id"] || "run-mock"),
          });
          res.write('data: {"chunk":1}\n\n');
          // Force TCP socket drop mid-stream before [DONE].
          setTimeout(() => {
            res.socket?.destroy();
          }, 15);
          return;
        }
        res.writeHead(200, { "content-type": "text/event-stream" });
        res.end('data: {"chunk":1}\n\ndata: [DONE]\n\n');
        return;
      }

      if (url.pathname === "/v1/stream/resume") {
        if (streamDropMode === "clean-eof-always") {
          res.writeHead(200, {
            "content-type": "text/event-stream",
            "x-ide-stream-resume": "1",
            "x-ide-session-id": jsonBody.session,
            "x-ide-run-id": jsonBody.run,
          });
          res.write('data: {"chunk":"partial"}\n\n');
          res.end();
          return;
        }
        if (streamDropMode === "drop-always") {
          res.writeHead(200, {
            "content-type": "text/event-stream",
            "x-ide-stream-resume": "1",
            "x-ide-session-id": jsonBody.session,
            "x-ide-run-id": jsonBody.run,
          });
          res.write('data: {"chunk":"partial"}\n\n');
          setTimeout(() => {
            res.socket?.destroy();
          }, 15);
          return;
        }
        res.writeHead(200, {
          "content-type": "text/event-stream",
          "x-ide-stream-resume": "1",
          "x-ide-session-id": jsonBody.session,
          "x-ide-run-id": jsonBody.run,
          "x-ide-stream-resume-count": String(req.headers["x-ide-stream-resume-count"] || "1"),
          "x-ide-stream-offset": String(jsonBody.offset),
        });
        res.end('data: {"chunk":2}\n\ndata: [DONE]\n\n');
        return;
      }

      res.writeHead(404);
      res.end("not found");
    });

    await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
    const addr = server.address();
    baseUrl = `http://127.0.0.1:${addr.port}`;
  });

  after(async () => {
    await new Promise((resolve) => server.close(resolve));
  });

  test("默认传输保持 Window 接收者，WebKit 才会发出网关请求", async () => {
    const original = globalThis.fetch;
    try {
      // Node 不检查 this，显式模拟 WebKit 的接收者约束并继续真实回环请求。
      globalThis.fetch = function (...args) {
        if (this !== globalThis) throw new TypeError("Window.fetch requires Window");
        return original(...args);
      };
      const client = new GatewayClient({ baseUrl });
      assert.equal((await client.health()).status, "ok");
    } finally {
      globalThis.fetch = original;
    }
  });



  test("health, listModels, assemblePrompt, getSkill, and consultAdvisor send expected paths and headers", async () => {
    recordedRequests.length = 0;
    const client = new GatewayClient({
      baseUrl,
      tokenProvider: () => "runtime-secret-token",
    });

    const health = await client.health("chk1");
    assert.equal(health.status, "ok");

    const models = await client.listModels({
      modelId: "custom:m1",
      contextWindow: 128000,
    });
    assert.equal(models.data[0].id, "deepseek-chat");

    const assembled = await client.assemblePrompt(
      { messages: [{ role: "user", content: "hi" }], mode: "agent" },
      {
        modelId: "custom:m1",
        contextWindow: 128000,
        mode: "agent",
        sessionId: "sess-abc",
        runId: "run-xyz",
      },
    );
    assert.equal(assembled.tools.length, 1);

    const skill = await client.getSkill("my-skill");
    assert.equal(skill.body, "# Skill Body");

    const advice = await client.consultAdvisor(
      { messages: [{ role: "user", content: "stuck" }] },
      { mode: "agent", sessionId: "sess-abc" },
    );
    assert.equal(advice.advice, "check logs");

    const assembleReq = recordedRequests.find((r) => r.pathname === "/api/ide/assemble");
    assert.ok(assembleReq);
    assert.equal(assembleReq.headers["x-openlumind-token"], "runtime-secret-token");
    assert.equal(assembleReq.headers["x-openlumind-model-id"], "custom:m1");
    assert.equal(assembleReq.headers["x-ide-context-window"], "128000");
    assert.equal(assembleReq.headers["x-ide-mode"], "agent");
    assert.equal(assembleReq.headers["x-ide-session-id"], "sess-abc");
    assert.equal(assembleReq.headers["x-ide-run-id"], "run-xyz");
  });

  test("401 and 403 pass through immediately as GatewayHttpError with isAuthError=true and zero retries", async () => {
    recordedRequests.length = 0;
    const client = new GatewayClient({ baseUrl, tokenProvider: () => "tok" });

    await assert.rejects(
      async () => {
        for await (const _evt of client.streamMessages({
          body: { model: "claude", messages: [{ role: "user", content: "hi" }] },
        })) {
          // no-op
        }
      },
      (err) => {
        assert.ok(err instanceof GatewayHttpError);
        assert.equal(err.status, 401);
        assert.equal(err.isAuthError, true);
        assert.equal(err.code, "invalid_api_key");
        return true;
      },
    );

    assert.equal(recordedRequests.filter((r) => r.pathname === "/v1/messages").length, 1);

    await assert.rejects(
      async () => {
        for await (const _evt of client.streamResponses({
          body: { model: "grok", input: "hi" },
        })) {
          // no-op
        }
      },
      (err) => {
        assert.ok(err instanceof GatewayHttpError);
        assert.equal(err.status, 403);
        assert.equal(err.isAuthError, true);
        return true;
      },
    );

    assert.equal(recordedRequests.filter((r) => r.pathname === "/v1/responses").length, 1);
  });

  test("streamChatCompletions resumes mid-flight drop via /v1/stream/resume and enforces maxResumes cap", async () => {
    recordedRequests.length = 0;
    streamDropMode = "drop-once";
    const client = new GatewayClient({
      baseUrl,
      tokenProvider: () => "tok",
      maxStreamResumes: 2,
    });

    const events = [];
    for await (const evt of client.streamChatCompletions({
      body: { model: "deepseek-chat", messages: [{ role: "user", content: "hi" }] },
      headers: { sessionId: "sess-r1", runId: "run-r1" },
    })) {
      events.push(evt);
    }

    assert.deepEqual(
      events.map((e) => e.data),
      ['{"chunk":1}', '{"chunk":2}', "[DONE]"],
    );

    const resumeReq = recordedRequests.find((r) => r.pathname === "/v1/stream/resume");
    assert.ok(resumeReq);
    assert.equal(resumeReq.body.session, "sess-r1");
    assert.equal(resumeReq.body.run, "run-r1");
    assert.ok(resumeReq.body.offset > 0);
    assert.equal(resumeReq.headers["x-ide-stream-resume"], "1");
    assert.equal(resumeReq.headers["x-ide-stream-resume-count"], "1");
    assert.equal(resumeReq.headers["x-ide-stream-offset"], String(resumeReq.body.offset));

    // Now test bounded cap: drop-always with maxStreamResumes=2 must fail with GatewayStreamResumeError.
    recordedRequests.length = 0;
    streamDropMode = "drop-always";
    await assert.rejects(
      async () => {
        for await (const _evt of client.streamChatCompletions({
          body: { model: "deepseek-chat", messages: [{ role: "user", content: "hi" }] },
          headers: { sessionId: "sess-r2", runId: "run-r2" },
          maxResumes: 2,
        })) {
          // consume
        }
      },
      (err) => {
        assert.ok(err instanceof GatewayStreamResumeError);
        assert.equal(err.resumeCount, 2);
        return true;
      },
    );
    assert.equal(recordedRequests.filter((r) => r.pathname === "/v1/stream/resume").length, 2);
    streamDropMode = "none";
  });

  test("clean EOF without [DONE] resumes from the last complete SSE frame", async () => {
    recordedRequests.length = 0;
    streamDropMode = "clean-eof-once";
    const firstFrameBytes = Buffer.byteLength('data: {"chunk":1}\n\n', "utf8");
    try {
      const client = new GatewayClient({ baseUrl, tokenProvider: () => "tok", maxStreamResumes: 2 });
      const events = [];
      for await (const evt of client.streamChatCompletions({
        body: { model: "deepseek-chat", messages: [{ role: "user", content: "hi" }] },
        headers: { sessionId: "sess-eof", runId: "run-eof" },
      })) {
        events.push(evt.data);
      }

      assert.deepEqual(events, ['{"chunk":1}', '{"chunk":2}', "[DONE]"]);
      const resumes = recordedRequests.filter((r) => r.pathname === "/v1/stream/resume");
      assert.equal(resumes.length, 1);
      assert.equal(resumes[0].body.session, "sess-eof");
      assert.equal(resumes[0].body.run, "run-eof");
      assert.equal(resumes[0].body.offset, firstFrameBytes);
      assert.equal(resumes[0].headers["x-ide-stream-offset"], String(firstFrameBytes));
      assert.equal(resumes[0].headers["x-ide-stream-resume-count"], "1");
    } finally {
      streamDropMode = "none";
    }
  });

  test("clean EOF that persists across resumes fails with GatewayStreamResumeError", async () => {
    recordedRequests.length = 0;
    streamDropMode = "clean-eof-always";
    try {
      const client = new GatewayClient({ baseUrl, tokenProvider: () => "tok", maxStreamResumes: 2 });
      await assert.rejects(
        async () => {
          for await (const _evt of client.streamChatCompletions({
            body: { model: "deepseek-chat", messages: [{ role: "user", content: "hi" }] },
            headers: { sessionId: "sess-eof2", runId: "run-eof2" },
            maxResumes: 2,
          })) {
            // consume
          }
        },
        (err) => {
          assert.ok(err instanceof GatewayStreamResumeError);
          assert.equal(err.resumeCount, 2);
          assert.ok(err.offset > 0);
          return true;
        },
      );
      assert.equal(recordedRequests.filter((r) => r.pathname === "/v1/stream/resume").length, 2);
    } finally {
      streamDropMode = "none";
    }
  });

  test("clean EOF on a non-resumable stream fails closed without requesting resume", async () => {
    recordedRequests.length = 0;
    streamDropMode = "clean-eof-nonresumable";
    try {
      const client = new GatewayClient({ baseUrl, tokenProvider: () => "tok", maxStreamResumes: 2 });
      await assert.rejects(
        async () => {
          for await (const _evt of client.streamChatCompletions({
            body: { model: "deepseek-chat", messages: [{ role: "user", content: "hi" }] },
            headers: { sessionId: "sess-nr", runId: "run-nr" },
          })) {
            // consume
          }
        },
        (err) => {
          assert.ok(err instanceof GatewayStreamResumeError);
          assert.equal(err.resumeCount, 0);
          assert.equal(err.offset, Buffer.byteLength('data: {"chunk":1}\n\n', "utf8"));
          return true;
        },
      );
      assert.equal(recordedRequests.filter((r) => r.pathname === "/v1/stream/resume").length, 0);
    } finally {
      streamDropMode = "none";
    }
  });

  test("clean EOF mid-frame resumes from the previous complete frame, not the partial frame", async () => {
    recordedRequests.length = 0;
    streamDropMode = "clean-eof-half-frame";
    const firstFrameBytes = Buffer.byteLength('data: {"chunk":1}\n\n', "utf8");
    try {
      const client = new GatewayClient({ baseUrl, tokenProvider: () => "tok", maxStreamResumes: 2 });
      const events = [];
      for await (const evt of client.streamChatCompletions({
        body: { model: "deepseek-chat", messages: [{ role: "user", content: "hi" }] },
        headers: { sessionId: "sess-half", runId: "run-half" },
      })) {
        events.push(evt.data);
      }
      assert.deepEqual(events, ['{"chunk":1}', '{"chunk":2}', "[DONE]"]);
      const resumes = recordedRequests.filter((r) => r.pathname === "/v1/stream/resume");
      assert.equal(resumes.length, 1);
      assert.equal(resumes[0].body.offset, firstFrameBytes);
    } finally {
      streamDropMode = "none";
    }
  });

  test("terminal markers and aborts never trigger a false resume", async () => {
    recordedRequests.length = 0;
    const client = new GatewayClient({ baseUrl, tokenProvider: () => "tok", maxStreamResumes: 2 });

    // [DONE] is a legal chat terminal.
    const chatEvents = [];
    for await (const evt of client.streamChatCompletions({
      body: { model: "deepseek-chat", messages: [{ role: "user", content: "hi" }] },
    })) {
      chatEvents.push(evt.data);
    }
    assert.deepEqual(chatEvents, ['{"chunk":1}', "[DONE]"]);

    // Anthropic message_stop / Responses response.completed are legal terminals too.
    streamDropMode = "protocol-terminal";
    try {
      const messageEvents = [];
      for await (const evt of client.streamMessages({
        body: { model: "claude", messages: [{ role: "user", content: "hi" }] },
      })) {
        messageEvents.push(evt.data);
      }
      assert.deepEqual(messageEvents, ['{"type":"message_stop"}']);

      const responseEvents = [];
      for await (const evt of client.streamResponses({
        body: { model: "grok", input: "hi" },
      })) {
        responseEvents.push(evt.data);
      }
      assert.deepEqual(responseEvents, ['{"type":"response.completed","response":{"status":"completed"}}']);
    } finally {
      streamDropMode = "none";
    }
    assert.equal(recordedRequests.filter((r) => r.pathname === "/v1/stream/resume").length, 0);

    // User cancellation stops cleanly without resume or error.
    streamDropMode = "hang-after-first";
    try {
      const ac = new AbortController();
      const abortedEvents = [];
      for await (const evt of client.streamChatCompletions({
        body: { model: "deepseek-chat", messages: [{ role: "user", content: "hi" }] },
        headers: { sessionId: "sess-abort", runId: "run-abort" },
        signal: ac.signal,
      })) {
        abortedEvents.push(evt.data);
        ac.abort();
      }
      assert.deepEqual(abortedEvents, ['{"chunk":1}']);
    } finally {
      streamDropMode = "none";
    }
    assert.equal(recordedRequests.filter((r) => r.pathname === "/v1/stream/resume").length, 0);
  });

  test("compactSummary sends x-ide-aux, strips tools/reasoning, and respects bounded retryLimit=1", async () => {
    recordedRequests.length = 0;
    compactFailCount = 1; // 1 transient 503, then 200 on retry #1
    const client = new GatewayClient({ baseUrl, tokenProvider: () => "tok" });

    const res = await client.compactSummary({
      contextWindow: 64000,
      headers: { mode: "agent", tools: "default" },
      body: {
        model: "deepseek-chat",
        messages: [{ role: "user", content: "compact" }],
        tools: [{ name: "bash" }],
        reasoning_effort: "high",
        thinking: { type: "enabled" },
      },
    });
    assert.equal(res.id, "compact-1");
    assert.equal(recordedRequests.length, 2);
    assert.equal(recordedRequests[0].headers["x-ide-aux"], "compact");
    assert.equal(recordedRequests[0].headers["x-ide-context-window"], "64000");
    assert.equal(recordedRequests[0].headers["x-ide-mode"], undefined);
    assert.equal(recordedRequests[0].headers["x-ide-tools"], undefined);
    assert.equal("tools" in recordedRequests[0].body, false);
    assert.equal("reasoning_effort" in recordedRequests[0].body, false);
    assert.equal("thinking" in recordedRequests[0].body, false);

    // 3 consecutive failures must stop after 2 attempts (1 initial + 1 retry).
    recordedRequests.length = 0;
    compactFailCount = 3;
    await assert.rejects(
      () =>
        client.compactSummary({
          body: { model: "deepseek-chat", messages: [{ role: "user", content: "compact" }] },
        }),
      (err) => err instanceof GatewayHttpError && err.status === 503,
    );
    assert.equal(recordedRequests.length, 2);
    compactFailCount = 0;
  });

  test("security redlines reject secret in URL and [REDACTED to non-local host without sending", async () => {
    recordedRequests.length = 0;
    const client = new GatewayClient({ baseUrl, tokenProvider: () => "tok" });

    assert.throws(
      () => buildGatewayUrl(baseUrl, "/health", { api_key: "sk-leak" }),
      GatewaySecurityError,
    );
    assert.throws(
      () => buildGatewayUrl(baseUrl, "/v1/models?token=tok-leak"),
      GatewaySecurityError,
    );

    const remoteClient = new GatewayClient({
      baseUrl: "https://api.example.com",
      tokenProvider: () => "tok",
    });
    await assert.rejects(
      () =>
        remoteClient.consultAdvisor({
          messages: [{ role: "user", content: "secret=[REDACTED_VALUE]" }],
        }),
      GatewaySecurityError,
    );
    assert.equal(recordedRequests.length, 0);
  });
});
