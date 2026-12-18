import { describe, test } from "node:test";
import assert from "node:assert/strict";
import { register } from "tsx/esm/api";

register();

const {
  SnapshotManager,
  prepareSnapshotForSave,
  slimStreamDraftPayload,
} = await import("../src-next/core/storage/index.ts");

const {
  AutoResumeGuard,
  Wave3ContextHost,
  buildAutoHandoffPacket,
  canAutoHandoff,
  detectSecretCategory,
  handoffModelLimit,
  manualPersistenceAllowed,
  scanCredentialBeforePersist,
} = await import("../src-next/features/context/index.ts");

const {
  ChatStore,
  buildCompactionTranscript,
  computeAutoCompactWindow,
  computePostCompactFileBudget,
  replayTranscriptToMessages,
  recoverTranscriptWindow,
  resolveEffectiveContextWindow,
  runCompaction,
} = await import("../src-next/features/chat/engine/index.ts");

describe("snapshotManager", () => {
  test("prevents stale revision from overwriting newer checkpoint under concurrent writes", async () => {
    const persisted = [];
    const manager = new SnapshotManager({
      saveSnapshot: async () => {},
    });

    let releaseFirst;
    const firstGate = new Promise((resolve) => {
      releaseFirst = resolve;
    });

    const p1 = manager.saveCheckpoint({
      sessionId: "s1",
      revision: 1,
      checkpoint: { seq: 10 },
      persist: async (cp) => {
        await firstGate;
        persisted.push({ rev: 1, cp });
      },
    });
    const p2 = manager.saveCheckpoint({
      sessionId: "s1",
      revision: 3,
      checkpoint: { seq: 30 },
      persist: async (cp) => {
        persisted.push({ rev: 3, cp });
      },
    });
    const pStale = manager.saveCheckpoint({
      sessionId: "s1",
      revision: 2,
      checkpoint: { seq: 20 },
      persist: async (cp) => {
        persisted.push({ rev: 2, cp });
      },
    });

    releaseFirst();
    const [r1, r2, rStale] = await Promise.all([p1, p2, pStale]);
    assert.equal(r1.saved, false);
    assert.equal(r1.reason, "stale_revision");
    assert.equal(r2.saved, true);
    assert.equal(rStale.saved, false);
    assert.equal(rStale.reason, "stale_revision");
    assert.deepEqual(
      persisted.map((x) => x.rev),
      [3],
    );
    manager.dispose();
  });

  test("refuses primary snapshot overwrite when archiveIncomplete is true unless forced", async () => {
    let saves = 0;
    const manager = new SnapshotManager({
      saveSnapshot: async () => {
        saves += 1;
      },
    });

    const blocked = await manager.savePrimarySnapshot(
      { sessions: [{ id: "s1" }], activeIdx: 0 },
      { archiveIncomplete: true },
    );
    assert.equal(blocked.saved, false);
    assert.equal(blocked.reason, "archive_incomplete");
    assert.equal(saves, 0);

    const forced = await manager.savePrimarySnapshot(
      { sessions: [{ id: "s1" }], activeIdx: 0 },
      { archiveIncomplete: true, force: true },
    );
    assert.equal(forced.saved, true);
    assert.equal(saves, 1);
    manager.dispose();
  });

  test("slims tiered snapshots, clamps transcriptCheckpoint to min pending seq, and slims stream drafts", () => {
    const bigImage = `data:image/png;base64,${"A".repeat(20_000)}`;
    const prepared = prepareSnapshotForSave(
      {
        activeIdx: 0,
        sessions: [
          {
            id: "active-1",
            html: "<div>drop</div>",
            memory: {
              transcriptCheckpoint: 50,
              recent: [{ role: "assistant", content: bigImage }],
            },
          },
        ],
        closedSessions: [
          {
            id: "closed-1",
            fileHistory: [{ files: [{ path: "a.ts" }] }],
            memory: {
              transcriptCheckpoint: 20,
              archive: [{ text: "x" }],
              recent: [
                { role: "user", content: "1" },
                { role: "assistant", content: "2" },
                { role: "user", content: "3", _ideMeta: { internal: true } },
              ],
            },
          },
        ],
      },
      [
        {
          id: "active-1",
          _transcriptUnsaved: { ops: [{ sequence: 42 }] },
        },
      ],
    );

    assert.equal(prepared.sessions[0].html, undefined);
    assert.equal(prepared.sessions[0].memory.transcriptCheckpoint, 42);
    assert.equal(prepared.sessions[0].memory.recent[0].content, "[image omitted from snapshot]");
    assert.equal(prepared.closedSessions[0].fileHistory, undefined);
    assert.equal(prepared.closedSessions[0].memory.archive, undefined);
    assert.equal(prepared.closedSessions[0].memory.recent.length, 2);
    assert.equal(prepared.closedSessions[0].memory.recent[1]._ideMeta, undefined);

    const draft = slimStreamDraftPayload({
      toolOutput: "Z".repeat(25_000),
      screenshot: bigImage,
    });
    const parsed = JSON.parse(draft);
    assert.equal(parsed.screenshot, "[image omitted from stream draft]");
    assert.ok(parsed.toolOutput.includes("truncated"));
    assert.ok(draft.length < 20_000);
  });
});

describe("wave3Host & credentialScanner", () => {
  function createHostFixture(overrides = {}) {
    const events = [];
    const notices = [];
    const writes = [];
    const values = { productDocs: true, autoSkillCrystallize: false };
    let rea = false;

    const host = new Wave3ContextHost({
      setting: (name) => values[name],
      memoryEnabled: () => true,
      refreshSettings: async () => {},
      invoke: async (cmd) => {
        assert.equal(cmd, "rea_module_state");
        return { enabled: rea };
      },
      request: async (endpoint, body, headers) => {
        events.push({ endpoint, body, headers });
        return { ok: true, context: "", root: body.root, diagnostics: [] };
      },
      notify: (msg) => notices.push(msg),
      toolName: (call) => call.type,
      succeeded: (_call, res) => res?.ok === true,
      ...overrides,
    });

    const session = {
      id: "sess-1",
      project: "/tmp/proj",
      _runGen: 1,
      memory: { push: (m) => writes.push(m) },
    };
    const config = { model: "test-model" };
    return { host, events, notices, writes, values, session, config, setRea: (v) => (rea = v) };
  }

  test("credentialScanner blocks API keys, tokens, JWTs, PEM keys, and password URLs without leaking raw secret", () => {
    const samples = [
      "sk-test-FAKECREDENTIAL123456",
      "ghp_FAKE12345678901234567890",
      "AIzaSyFakeGoogleApiKey1234567890",
      "Bearer eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxMjMifQ.sig1234567890",
      "eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxMjM0NTY3OCJ9.sig1234567890",
      "-----BEGIN RSA PRIVATE KEY-----\nMIIBOgIBAAJBALe\n-----END RSA PRIVATE KEY-----",
      "AKIAIOSFODNN7EXAMPLE",
      "https://admin:superSecretPass@db.internal.local:5432/prod",
      'api_key = "FAKE_KEY_VALUE_1234"',
    ];
    for (const secret of samples) {
      const res = scanCredentialBeforePersist(`config: ${secret}`);
      assert.equal(res.blocked, true, `should block: ${secret}`);
      assert.ok(res.category);
      assert.ok(!res.reason.includes(secret), "reason must not echo raw secret");
    }
    assert.equal(detectSecretCategory("normal note: use pnpm and typescript"), null);
    assert.equal(detectSecretCategory("https://user:[REDACTED]@example.com"), null);
  });

  test("wave3Host dispatches 5 lifecycle events in order and blocks secret/unauthorized memory writes", async () => {
    const unit = createHostFixture({ manualPersistence: () => true });
    await unit.host.prepare(unit.session, "记住：更新接口", {}, unit.config);

    await unit.host.run(
      { session: unit.session, root: unit.session.project, config: unit.config, messages: [] },
      async (opts) => {
        const run = { session: opts.session };
        unit.host.bind(run);
        const secretBlocked = await unit.host.tool(
          { type: "memory", content: "token=sk-test-FAKECREDENTIAL123456" },
          run,
          async () => ({ ok: true }),
          true,
        );
        assert.equal(secretBlocked.ok, false);
        assert.equal(secretBlocked.attempted, false);
        assert.equal(secretBlocked.result.failure.code, "secret_in_persistent_write");

        const toolRes = await unit.host.tool(
          { type: "edit", path: "/tmp/proj/a.ts" },
          run,
          async () => ({ ok: true }),
        );
        assert.equal(toolRes.ok, true);
      },
    );

    assert.deepEqual(
      unit.events.map((e) => e.body.event),
      ["SessionStart", "UserPromptSubmit", "PreToolUse", "PostToolUse", "Stop"],
    );
  });

  test("M1/M2/M4 policies, skill gate, and productDocs host false override", async () => {
    const unit = createHostFixture({
      hostFeatureFlags: () => ({ productDocs: false }),
    });
    assert.equal(unit.host.flags().productDocs, false, "host explicit false must override local true");
    const docBlock = await unit.host.productBlock({
      userText: "OpenLumind 当前版本是什么？",
      session: unit.session,
      config: unit.config,
    });
    assert.equal(docBlock.text, "");

    assert.equal(unit.host.skillAllowed("rea-reverse-engineering"), false);
    unit.setRea(true);
    await unit.host.refreshRea();
    assert.equal(unit.host.skillAllowed("rea-reverse-engineering"), true);

    await unit.host.prepare(unit.session, "你记错了，之前记的系数不对", {}, unit.config);
    assert.equal(unit.host.recallAllowed(unit.session), false);
    await unit.host.prepare(unit.session, "继续正常开发", {}, unit.config);
    assert.equal(unit.host.recallAllowed(unit.session), true);

    assert.equal(manualPersistenceAllowed("记住：以后用 pnpm", { type: "memory" }), true);
    assert.equal(manualPersistenceAllowed("不要记住这件事", { type: "memory" }), false);
    assert.equal(manualPersistenceAllowed("保存为技能", { type: "saveskill" }), true);

    let created = 0;
    let writes = 0;
    const automatic = unit.host.automaticFactory(
      (deps) => {
        created += 1;
        let count = 0;
        return {
          async afterRun() {
            count += 1;
            if (count === 2) {
              await deps.writeText("/tmp/mem/a.md", "项目约定：统一使用 pnpm");
              await deps.writeText("/tmp/mem/a.md", "项目约定：统一使用 pnpm");
              return "flushed";
            }
            return `queued:${count}`;
          },
        };
      },
      { writeText: async () => { writes += 1; } },
      "memory",
    );

    await unit.host.prepare(unit.session, "第一轮讨论", {}, unit.config);
    assert.equal(await automatic.afterRun(unit.session), "queued:1");
    await unit.host.prepare(unit.session, "第二轮讨论", {}, unit.config);
    assert.equal(await automatic.afterRun(unit.session), "flushed");
    assert.equal(created, 1);
    assert.equal(writes, 1, "duplicate writeText should be deduplicated");
  });
});

describe("autoHandoff & AutoResumeGuard", () => {
  test("default OFF prevents auto-handoff even at high token usage; explicit true enables it", () => {
    const messages = Array.from({ length: 6 }, (_, i) => ({
      role: i % 2 === 0 ? "user" : "assistant",
      content: `turn ${i}`,
    }));
    const session = {
      id: "s-off",
      name: "调试会话",
      memory: { recent: messages },
      _ctxRealFloor: { total: 960_000 },
    };

    assert.equal(
      canAutoHandoff({ session, snapshot: {}, config: { reportedContext: 960_000 } }),
      false,
      "autoHandoff must be OFF by default",
    );
    assert.equal(
      canAutoHandoff({
        session,
        snapshot: {},
        config: { reportedContext: 960_000, autoHandoffEnabled: true },
      }),
      true,
    );

    assert.equal(handoffModelLimit("custom-pro2"), 128_000);
    const pkt = buildAutoHandoffPacket(session, {}, { reportedContext: 960_000 });
    assert.ok(pkt);
    assert.equal(pkt.limit, 960_000);
    assert.equal(pkt.title, "调试会话 · 续");
  });

  test("AutoResumeGuard caps at 2 consecutive resumes within 24h and resets after 24h", () => {
    let nowMs = 1_700_000_000_000;
    const guard = new AutoResumeGuard({ now: () => nowMs });

    const r1 = guard.recordResume(true);
    assert.equal(r1.allowed, true);
    assert.equal(r1.countInWindow, 1);
    assert.equal(r1.remaining, 1);

    nowMs += 60 * 60 * 1000; // +1h
    const r2 = guard.recordResume(true);
    assert.equal(r2.allowed, true);
    assert.equal(r2.countInWindow, 2);
    assert.equal(r2.remaining, 0);

    nowMs += 60 * 60 * 1000; // +2h total
    const r3 = guard.recordResume(true);
    assert.equal(r3.allowed, false);
    assert.equal(r3.reason, "auto_resume_cap_reached");
    assert.equal(r3.requiresUserInput, true);

    nowMs += 24 * 60 * 60 * 1000; // past 24h window
    const r4 = guard.recordResume(true);
    assert.equal(r4.allowed, true);
    assert.equal(r4.countInWindow, 1);
  });
});

describe("compactionEngine", () => {
  test("computes dynamic window, wide mode, 35% clamp [128K, 320K], and 3%/15% file restore budget", () => {
    const win = resolveEffectiveContextWindow(
      { model: "workbuddy/hy4flash-free" },
      null,
      [{ id: "custom:hy4", name: "workbuddy/hy4flash-free", reportedContext: 960_000 }],
    );
    assert.equal(win, 960_000);
    assert.equal(computeAutoCompactWindow(200_000), 128_000);
    assert.equal(computeAutoCompactWindow(600_000), 210_000);
    assert.equal(computeAutoCompactWindow(960_000), 320_000);
    assert.equal(computeAutoCompactWindow(960_000, { wide: true }), 336_000);

    assert.deepEqual(computePostCompactFileBudget(128_000), {
      window: 128_000,
      maxPerFileTokens: 3840,
      maxTotalTokens: 19200,
    });
    assert.deepEqual(computePostCompactFileBudget(320_000), {
      window: 320_000,
      maxPerFileTokens: 5000,
      maxTotalTokens: 48000,
    });

    const transcript = buildCompactionTranscript([{ role: "user", content: "A".repeat(5000) }], 100);
    assert.equal(transcript.fitCount, 1);
  });

  test("runCompaction sends x-ide-aux: compact, strips tools/reasoning, and retries at most once", async () => {
    let attempts = 0;
    let captured;
    const sleeps = [];

    const result = await runCompaction({
      body: {
        messages: [{ role: "user", content: "hi" }],
        tools: [{ name: "edit" }],
        toolRegistry: {},
        skillsBlock: "skills",
        mode: "agent",
        reasoning_effort: "high",
        thinking: { type: "enabled" },
      },
      config: { reportedContext: 960_000 },
      sleep: async (ms) => {
        sleeps.push(ms);
      },
      transport: async (req, attempt) => {
        attempts += 1;
        captured = req;
        if (attempt === 0) {
          throw new Error("transient 502");
        }
        return "compacted summary";
      },
    });

    assert.equal(attempts, 2);
    assert.deepEqual(sleeps, [3000]);
    assert.equal(result.summary, "compacted summary");
    assert.equal(captured.headers.aux, "compact");
    assert.equal(captured.headers.contextWindow, 960_000);
    assert.equal(captured.body.tools, undefined);
    assert.equal(captured.body.toolRegistry, undefined);
    assert.equal(captured.body.skillsBlock, undefined);
    assert.equal(captured.body.mode, undefined);
    assert.equal(captured.body.reasoning_effort, undefined);
    assert.equal(captured.body.thinking, undefined);
  });
});

describe("replayEngine", () => {
  test("reconstructs multi-turn conversation, tool outputs, thinking, and skips hidden notices", async () => {
    const events = [
      { role: "system", content: "sys" },
      { role: "user", content: "检查配置" },
      { role: "user", content: "quiet", _ideMeta: { notice: { quiet: true } } },
      {
        role: "assistant",
        content: "我来读取配置",
        reasoning: "先看 package.json",
        tool_calls: [{ id: "tc1", function: { name: "read_file", arguments: '{"path":"package.json"}' } }],
      },
      { role: "tool", tool_call_id: "tc1", content: '{"name":"lumind"}' },
      { role: "tool", tool_call_id: "missing", content: "orphan output" },
      { role: "assistant", content: "读取完成", interrupted: true },
    ];

    const msgs = await replayTranscriptToMessages(events);
    assert.equal(msgs.length, 2);
    assert.equal(msgs[0].role, "user");
    assert.equal(msgs[0].textParts[0], "检查配置");
    assert.equal(msgs[1].role, "assistant");
    assert.deepEqual(msgs[1].textParts, ["我来读取配置", "读取完成"]);
    assert.deepEqual(msgs[1].reasoningParts, ["先看 package.json"]);
    assert.equal(msgs[1].toolCalls[0].name, "read_file");
    assert.deepEqual(msgs[1].toolCalls[0].outputs, ['{"name":"lumind"}']);
    assert.deepEqual(msgs[1].orphanToolOutputs, ["orphan output"]);
    assert.equal(msgs[1].interrupted, true);

    const existing = new Map([[1, { message: { role: "user", anchorSeq: 1, firstSeq: 1, lastSeq: 1, textParts: ["kept"], reasoningParts: [], toolCalls: [], orphanToolOutputs: [], errors: [], interrupted: false } }]]);
    const recovered = await recoverTranscriptWindow({
      from: 0,
      to: events.length,
      page: events,
      total: events.length,
      existing,
      load: async () => [],
    });
    assert.equal(recovered.get(1).message.textParts[0], "kept");
  });
});

describe("chatStore", () => {
  test("batches high-frequency SSE deltas, supports AbortController stop, and disposes cleanly", () => {
    let scheduledFlush = null;
    const store = new ChatStore({
      sessionId: "chat-1",
      scheduleFlush: (fn) => {
        scheduledFlush = fn;
        return () => {
          scheduledFlush = null;
        };
      },
    });

    let notifications = 0;
    const unsub = store.subscribe(() => {
      notifications += 1;
    });

    const { assistantMessageId, signal } = store.startTurn({ userContent: "hello" });
    assert.equal(store.getSnapshot().status, "streaming");
    assert.equal(notifications, 1);

    for (let i = 0; i < 200; i += 1) {
      store.appendTextDelta(assistantMessageId, "x");
    }
    store.appendThinkingDelta(assistantMessageId, "think");
    assert.equal(notifications, 1, "deltas should be batched until flush");

    scheduledFlush?.();
    assert.equal(notifications, 2);
    const snap = store.getSnapshot();
    assert.equal(snap.messages[1].content.length, 200);
    assert.equal(snap.messages[1].thinking, "think");

    store.setToolRunning(assistantMessageId, {
      id: "call-1",
      name: "read_file",
      argumentsText: "{}",
    });
    assert.equal(store.getSnapshot().status, "tool_running");

    store.abortTurn("user_stop");
    assert.equal(signal.aborted, true);
    assert.equal(store.getSnapshot().status, "aborted");
    assert.equal(store.getSnapshot().messages[1].toolCalls[0].status, "aborted");

    unsub();
    store.dispose();
    assert.equal(store.isDisposed, true);
    const beforeDisposeCount = notifications;
    store.appendTextDelta(assistantMessageId, "after-dispose");
    assert.equal(notifications, beforeDisposeCount);
  });
});
