import { describe, test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { register } from "tsx/esm/api";

register();

const APP_ROOT = fileURLToPath(new URL("../", import.meta.url));

const { createSessionsStore } = await import("../src-next/features/sessions/index.ts");
const {
  createDiagnosticsStore,
  clampLogLines,
  evaluateCryptoSeverity,
} = await import("../src-next/features/diagnostics/diagnosticsStore.ts");
const {
  createDesktopToolDispatch,
  createEvidenceLedger,
  normalizeArtifactProbeReply,
} = await import("../src-next/features/agent/index.ts");

function createSessionsTestPort({
  rows = [],
  deleted = [],
  searchHits = [],
} = {}) {
  const calls = [];
  let currentRows = [...rows];
  let currentDeleted = [...deleted];
  const checklists = new Map();
  const rendered = new Map();
  const transcripts = new Map();

  return {
    calls,
    setRows(next) {
      currentRows = [...next];
    },
    setDeleted(next) {
      currentDeleted = [...next];
    },
    async sessionsIndex() {
      calls.push({ cmd: "conversation_sessions_index" });
      return currentRows;
    },
    async deletedSessions() {
      calls.push({ cmd: "conversation_deleted_sessions" });
      return currentDeleted;
    },
    async sessionLoad(args) {
      calls.push({ cmd: "conversation_session_load", args });
      return { id: args.sessionId, name: "test", project: "/repo", mode: "ide" };
    },
    async snapshotLoad() {
      return null;
    },
    async snapshotSave() {
      return { revision: 1, unchanged: false, bytes: 0, deferred: false };
    },
    async sessionDelete(args) {
      calls.push({ cmd: "conversation_session_delete", args });
      currentRows = currentRows.filter((r) => r.sessionId !== args.sessionId);
      currentDeleted = [...new Set([...currentDeleted, args.sessionId])];
      return { sessionId: args.sessionId, deleted: true };
    },
    async sessionFork(args) {
      return {
        sourceId: args.sourceId,
        sessionId: String(args.session.id),
        copiedEvents: 0,
        copiedRendered: 0,
      };
    },
    async transcriptWindow(args) {
      return { sessionId: args.sessionId, start: args.start, end: args.start, total: 0, messages: [] };
    },
    async transcriptLoad(args) {
      calls.push({ cmd: "conversation_transcript_load", args });
      const messages = transcripts.get(args.sessionId) ?? [];
      return { sessionId: args.sessionId, length: messages.length, messages };
    },
    async transcriptAppend(args) {
      return { sessionId: String(args.session.id), sequence: args.sequence, segment: 0 };
    },
    async transcriptAppendBatch(args) {
      calls.push({ cmd: "conversation_transcript_append_batch", args });
      const sid = String(args.session.id);
      const existing = transcripts.get(sid) ?? [];
      const next = [...existing, ...args.events.map((e) => e.message)];
      transcripts.set(sid, next);
      const lastSequence = args.events.length > 0 ? args.events.at(-1).sequence : 0;
      return {
        sessionId: sid,
        appended: args.events.length,
        lastSequence,
        segment: 0,
      };
    },
    async renderedLoad(args) {
      calls.push({ cmd: "conversation_rendered_load", args });
      const list = rendered.get(args.sessionId) ?? [];
      return list.filter(
        (item) => item.firstSequence < args.toSequence && item.lastSequence >= args.fromSequence,
      );
    },
    async renderedPut(args) {
      calls.push({ cmd: "conversation_rendered_put", args });
      const list = rendered.get(args.sessionId) ?? [];
      const filtered = list.filter(
        (item) => item.firstSequence > args.lastSequence || item.lastSequence < args.firstSequence,
      );
      filtered.push({
        firstSequence: args.firstSequence,
        lastSequence: args.lastSequence,
        html: args.html,
        probe: args.probe ?? "",
      });
      filtered.sort((a, b) => a.firstSequence - b.firstSequence);
      rendered.set(args.sessionId, filtered);
    },
    async checklistRead(args) {
      calls.push({ cmd: "conversation_checklist_read", args });
      return checklists.get(args.sessionId) ?? [];
    },
    async checklistWrite(args) {
      calls.push({ cmd: "conversation_checklist_write", args });
      const list = checklists.get(args.sessionId) ?? [];
      const existing = list.find((s) => s.stepId === args.stepId);
      if (existing?.userOverride && !args.userOverride) {
        return { applied: false, reason: "user_override", step: existing };
      }
      const nextStep = {
        sessionId: args.sessionId,
        stepId: args.stepId,
        status: args.status,
        version: (existing?.version ?? 0) + 1,
        userOverride: Boolean(args.userOverride ?? existing?.userOverride ?? false),
        lastOperationId: args.lastOperationId ?? existing?.lastOperationId ?? null,
        operationState: args.operationState ?? existing?.operationState ?? "none",
        needsVerification: false,
        safeToRetry: true,
        updatedAt: 12345,
      };
      const updated = existing
        ? list.map((s) => (s.stepId === args.stepId ? nextStep : s))
        : [...list, nextStep];
      checklists.set(args.sessionId, updated);
      return { applied: true, reason: null, step: nextStep };
    },
    async checklistConfirm(args) {
      calls.push({ cmd: "conversation_checklist_confirm", args });
      const list = checklists.get(args.sessionId) ?? [];
      const existing = list.find((s) => s.stepId === args.stepId);
      if (!existing || existing.lastOperationId !== args.operationId) {
        return {
          applied: false,
          reason: "operation_mismatch",
          step: existing ?? {
            sessionId: args.sessionId,
            stepId: args.stepId,
            status: "pending",
            version: 0,
            userOverride: false,
            lastOperationId: null,
            operationState: "unknown",
            needsVerification: true,
            safeToRetry: false,
            updatedAt: 12345,
          },
        };
      }
      const nextStep = {
        ...existing,
        status: args.status ?? existing.status,
        operationState: args.outcome,
        version: existing.version + 1,
        needsVerification: args.outcome === "unknown",
        safeToRetry: args.outcome !== "unknown",
        updatedAt: 12346,
      };
      checklists.set(
        args.sessionId,
        list.map((s) => (s.stepId === args.stepId ? nextStep : s)),
      );
      return { applied: true, reason: null, step: nextStep };
    },
    async search() {
      return { hits: searchHits, searched: searchHits.length, unreadable: 0, missing: 0 };
    },
    async streamDraftAppend() {},
    async streamDraftReadAll() {
      return [];
    },
    async streamDraftSnapshot() {},
    async streamDraftClear() {},
  };
}

describe("P4-3 SessionsStore: deletedSessions, checklist, rendered cache, transcript batch", () => {
  test("loadSessions filters deletedSessions tombstones from both index and FTS search hits", async () => {
    const port = createSessionsTestPort({
      rows: [
        {
          sessionId: "s-alive",
          name: "存活会话",
          project: "/repo",
          mode: "ide",
          created: 1,
          closedAt: 0,
          updatedAt: 200,
          isClosed: false,
          totalTurns: 2,
          preview: "hello",
        },
        {
          sessionId: "s-dead",
          name: "已删旧快照会话",
          project: "/repo",
          mode: "ide",
          created: 1,
          closedAt: 0,
          updatedAt: 300,
          isClosed: false,
          totalTurns: 5,
          preview: "ghost",
        },
      ],
      deleted: ["s-dead", " s-dead "],
      searchHits: [
        {
          sessionId: "s-dead",
          name: "幽灵命中",
          project: "/repo",
          updatedAt: 900,
          closed: false,
          role: "assistant",
          snippet: "match",
          index: 0,
        },
        {
          sessionId: "s-other",
          name: "有效命中",
          project: "/repo",
          updatedAt: 800,
          closed: false,
          role: "assistant",
          snippet: "match",
          index: 1,
        },
      ],
    });

    const store = createSessionsStore({ port, searchDebounceMs: 0 });
    const loaded = await store.loadSessions();
    assert.deepEqual(
      loaded.map((s) => s.id),
      ["s-alive"],
    );
    assert.deepEqual(store.getSnapshot().deletedSessionIds, ["s-dead"]);

    await store.searchSessions("match");
    const visibleIds = store.getVisibleSessions().map((s) => s.id);
    assert.equal(visibleIds.includes("s-dead"), false);
    assert.equal(visibleIds.includes("s-other"), true);
    store.dispose();
  });

  test("loadSessions exposes error honestly if deletedSessions fails without clearing known tombstones", async () => {
    const port = createSessionsTestPort({
      rows: [
        {
          sessionId: "s-alive",
          name: "存活",
          project: "/repo",
          mode: "chat",
          created: 1,
          closedAt: 0,
          updatedAt: 100,
          isClosed: false,
          totalTurns: 1,
          preview: "",
        },
        {
          sessionId: "s-tomb",
          name: "墓碑",
          project: "/repo",
          mode: "chat",
          created: 1,
          closedAt: 0,
          updatedAt: 200,
          isClosed: false,
          totalTurns: 1,
          preview: "",
        },
      ],
      deleted: ["s-tomb"],
    });
    const store = createSessionsStore({ port });
    await store.loadSessions();
    assert.deepEqual(store.getSnapshot().sessions.map((s) => s.id), ["s-alive"]);

    port.deletedSessions = async () => {
      throw new Error("tombstone read failed");
    };
    const next = await store.loadSessions();
    assert.deepEqual(next.map((s) => s.id), ["s-alive"]);
    assert.equal(store.getSnapshot().error, "tombstone read failed");
    store.dispose();
  });

  test("checklist load, save, user_override protection, and confirm roundtrip", async () => {
    const port = createSessionsTestPort();
    const store = createSessionsStore({ port });

    const saved = await store.saveChecklist("s-1", [
      {
        stepId: "step-a",
        status: "in_progress",
        version: 0,
        lastOperationId: "op-1",
        operationState: "dispatched",
      },
      {
        stepId: "step-b",
        status: "completed",
        userOverride: true,
      },
    ]);
    assert.equal(saved.length, 2);
    assert.equal(saved[0].applied, true);
    assert.equal(store.getSnapshot().checklistsBySession["s-1"].length, 2);

    const rejected = await store.saveChecklist("s-1", [
      { stepId: "step-b", status: "pending", userOverride: false },
    ]);
    assert.equal(rejected[0].applied, false);
    assert.equal(rejected[0].reason, "user_override");

    const confirmed = await store.confirmChecklist("s-1", "step-a", "op-1", "confirmed", "completed");
    assert.equal(confirmed.applied, true);
    assert.equal(confirmed.step.operationState, "confirmed");
    assert.equal(confirmed.step.status, "completed");

    const reloaded = await store.loadChecklist("s-1");
    assert.equal(reloaded.find((s) => s.stepId === "step-a")?.status, "completed");
    store.dispose();
  });

  test("rendered cache put/load and overlapping range eviction + full transcript & batch append", async () => {
    const port = createSessionsTestPort({
      rows: [
        {
          sessionId: "s-cache",
          name: "缓存会话",
          project: "/repo",
          mode: "ide",
          created: 1,
          closedAt: 0,
          updatedAt: 10,
          isClosed: false,
          totalTurns: 0,
          preview: "",
        },
      ],
    });
    const store = createSessionsStore({ port });
    await store.loadSessions();

    await store.putRenderedCache("s-cache", {
      firstSequence: 0,
      lastSequence: 2,
      html: "<p>old</p>",
      probe: "p1",
    });
    await store.putRenderedCache("s-cache", {
      firstSequence: 2,
      lastSequence: 4,
      html: "<p>overlap</p>",
      probe: "p2",
    });
    const runs = await store.loadRenderedCache("s-cache", 0, 10);
    assert.equal(runs.length, 1);
    assert.equal(runs[0].html, "<p>overlap</p>");

    const batchRes = await store.appendTranscriptBatch("s-cache", [
      { sequence: 1, message: { role: "user", content: "hi" } },
      { sequence: 2, message: { role: "assistant", content: "hello" } },
    ]);
    assert.equal(batchRes.appended, 2);
    assert.equal(batchRes.lastSequence, 2);

    const full = await store.loadFullTranscript("s-cache");
    assert.equal(full.length, 2);
    assert.equal(store.getSnapshot().fullTranscriptBySession["s-cache"].length, 2);

    await store.deleteSession("s-cache");
    assert.equal(store.getSnapshot().renderedCacheBySession["s-cache"], undefined);
    assert.equal(store.getSnapshot().fullTranscriptBySession["s-cache"], undefined);
    store.dispose();
  });

  test("missing optional port methods reject explicitly instead of faking success", async () => {
    const port = createSessionsTestPort();
    delete port.checklistRead;
    delete port.renderedPut;
    const store = createSessionsStore({ port });
    await assert.rejects(() => store.loadChecklist("s-1"), /checklistRead/);
    await assert.rejects(
      () => store.putRenderedCache("s-1", { firstSequence: 0, lastSequence: 0, html: "x" }),
      /renderedPut/,
    );
    store.dispose();
  });
});

describe("P4-3 DiagnosticsStore & DiagnosticsView", () => {
  test("runAllDiagnostics surfaces crypto key loss, init error, compat stubs, real TCC permissions, ports, and log tail", async () => {
    const port = {
      async checkPermissions() {
        return { granted: [], local: true };
      },
      async permissionStatus() {
        return {
          accessibility: true,
          screen_recording: false,
          apple_events: true,
          identity_pinned_to_build: true,
          advice: "缺少「屏幕录制」权限",
          settings_url: "x-apple.systempreferences:com.apple.preference.security?Privacy_ScreenCapture",
        };
      },
      async checkErrors() {
        return { errors: [], local: true };
      },
      async checkCommandStatus(args) {
        return { id: args?.id ?? "", status: "unknown", local: true };
      },
      async readLogTail(args) {
        return `[tail lines=${args.lines}] ${args.path}`;
      },
      async localPortInUse(args) {
        return args.port === 8765;
      },
      async localCryptoKeyLost() {
        return true;
      },
      async localCryptoInitError() {
        return "keychain access denied (-25293)";
      },
    };

    const store = createDiagnosticsStore({
      port,
      defaultPorts: [1420, 8765],
      defaultLogPath: "logs/app.log",
      defaultLogLines: 5000,
      now: () => 42_000,
    });

    assert.equal(clampLogLines(5000), 2000);
    assert.equal(clampLogLines(0), 1);
    assert.equal(evaluateCryptoSeverity(false, null, null), "ok");
    assert.equal(evaluateCryptoSeverity(true, null, null), "error");

    const snap = await store.runAllDiagnostics({ commandId: "cmd-99" });
    assert.equal(snap.lastCheckedAt, 42_000);
    assert.equal(snap.crypto.keyLost, true);
    assert.equal(snap.crypto.initError, "keychain access denied (-25293)");
    assert.equal(snap.crypto.severity, "error");

    assert.equal(snap.permissions.compatIsLocalStub, true);
    assert.equal(snap.permissions.macosStatus?.screenRecording, false);
    assert.equal(snap.permissions.severity, "warning");

    assert.equal(snap.errors.isLocalStub, true);
    assert.equal(snap.errors.severity, "unknown");

    assert.equal(snap.commandStatus?.id, "cmd-99");
    assert.equal(snap.commandStatus?.isLocalStub, true);

    assert.deepEqual(snap.ports, [
      { port: 1420, inUse: false, error: null },
      { port: 8765, inUse: true, error: null },
    ]);
    assert.equal(snap.logTail.lines, 2000);
    assert.equal(snap.logTail.content, "[tail lines=2000] logs/app.log");
    store.dispose();
  });

  test("refreshLogTail rejects empty path and preserves Rust errors verbatim", async () => {
    const port = {
      async checkPermissions() {
        return {};
      },
      async checkErrors() {
        return { errors: [] };
      },
      async checkCommandStatus() {
        return { status: "unknown" };
      },
      async readLogTail() {
        throw new Error("read_log_tail only reads log-like files (.log/.out/.err/debug*.txt)");
      },
      async localPortInUse() {
        return false;
      },
      async localCryptoKeyLost() {
        return false;
      },
      async localCryptoInitError() {
        return null;
      },
    };
    const store = createDiagnosticsStore({ port });
    const emptyRes = await store.refreshLogTail({ path: "   " });
    assert.equal(emptyRes.content, "");
    assert.ok(emptyRes.error?.includes("日志文件路径"));

    const errRes = await store.refreshLogTail({ path: "README.md", lines: 50 });
    assert.equal(errRes.content, "");
    assert.equal(errRes.error, "read_log_tail only reads log-like files (.log/.out/.err/debug*.txt)");
    store.dispose();
  });

  test("DiagnosticsView uses only --ol-* tokens with zero hardcoded hex colors", () => {
    const viewSrc = readFileSync(
      join(APP_ROOT, "src-next/features/diagnostics/DiagnosticsView.tsx"),
      "utf8",
    );
    const storeSrc = readFileSync(
      join(APP_ROOT, "src-next/features/diagnostics/diagnosticsStore.ts"),
      "utf8",
    );
    const stripComments = (src) => src.replace(/\/\*[\s\S]*?\*\//g, "").replace(/^\s*\/\/.*$/gm, "");
    const viewCode = stripComments(viewSrc);
    const storeCode = stripComments(storeSrc);
    assert.equal(/#[0-9a-fA-F]{3,8}\b/.test(viewCode), false);
    assert.equal(viewCode.includes("一切正常"), false);
    assert.equal(/from\s+["'](?:@\/shared|\.\.\/\.\.\/shared)["']/.test(storeCode), false);
  });
});

describe("P4-3 desktopToolDispatch: agent_artifact_probe, read_document, read_file_bytes, read_log_tail, create_directory", () => {
  function createDispatchForTest(overrides = {}) {
    const calls = [];
    const ipcPorts = {
      files: {
        readTextFile: async () => "",
        writeTextFileIfUnchangedHashed: async () => "abc",
        editTextFile: async () => 0,
        readDir: async () => [],
        listProjectFiles: async () => ({ files: [], truncated: false }),
        searchInProject: async () => ({ matches: [], truncated: false }),
        findFilesScan: async () => ({ files: [], truncated: false }),
        readDocument: async (args) => {
          calls.push({ cmd: "read_document", args });
          return `doc:${args.path}`;
        },
        readFileBytes: async (args) => {
          calls.push({ cmd: "read_file_bytes", args });
          return "SGVsbG8gV29ybGQh"; // "Hello World!"
        },
        readLogTail: async (args) => {
          calls.push({ cmd: "read_log_tail", args });
          return `tail:${args.path}:${args.lines}`;
        },
        createProjectDir: async (args) => {
          calls.push({ cmd: "create_project_dir", args });
          return `/Users/dev/OpenLumind/${args.name}`;
        },
      },
      tasks: { taskRunCapture: async () => ({ code: 0, stdout: "", stderr: "", combined: "", cancelled: false, timedOut: false, sandboxDenied: false, sandboxBroken: false }) },
      ai: { webSearch: async () => "", webFetch: async () => "" },
      machine: { probeCommand: async () => ({ ok: true, output: "" }) },
      agentRuntime: {
        artifactProbe: async (args) => {
          calls.push({ cmd: "agent_artifact_probe", args });
          if (args.action === "begin") return { token: "tok-1" };
          if (args.action === "release") return { status: "released" };
          return {
            status: "verified",
            files: [{ path: "out.png", sha256: "a".repeat(64), bytes: 128 }],
          };
        },
      },
      compat: {
        createDirectory: async (args) => {
          calls.push({ cmd: "create_directory", args });
          return true;
        },
      },
      ...overrides,
    };

    const dispatch = createDesktopToolDispatch({
      getWorkspaceRoot: () => "/repo/app",
      getSessionId: () => "sess-1",
      ipcPorts,
    });
    return { dispatch, calls, ipcPorts };
  }

  test("agent_artifact_probe begin/verify/release aligns with evidenceLedger and rejects invalid/mixed", async () => {
    const { dispatch, calls, ipcPorts } = createDispatchForTest();
    const ac = new AbortController();

    const beginRes = await dispatch({ type: "agent_artifact_probe", action: "begin" }, ac.signal);
    assert.equal(beginRes.ok, true);
    assert.equal(beginRes.raw.token, "tok-1");

    const verifyRes = await dispatch(
      { type: "agent_artifact_probe", action: "verify", token: "tok-1" },
      ac.signal,
    );
    assert.equal(verifyRes.ok, true);
    assert.equal(verifyRes.raw.artifactVerified, true);

    const ledger = createEvidenceLedger("/repo/app");
    ledger.record(ledger.start(), null, true, false, { docOnly: true });
    const ticket = ledger.start();
    ledger.replaceArtifact(ticket, normalizeArtifactProbeReply(verifyRes.raw));
    assert.equal(ledger.evaluateCompletionGate().allow, true);

    ipcPorts.agentRuntime.artifactProbe = async () => ({ status: "invalid", problem: "bad.png" });
    const invalidRes = await dispatch(
      { type: "agent_artifact_probe", action: "verify", token: "tok-1" },
      ac.signal,
    );
    assert.equal(invalidRes.ok, false);
    assert.equal(invalidRes.failure?.code, "ARTIFACT_PROBE_FAILED");
    assert.ok(invalidRes.content.includes("bad.png"));

    const invalidTicket = ledger.start();
    ledger.replaceArtifact(invalidTicket, normalizeArtifactProbeReply(invalidRes.raw));
    assert.equal(ledger.evaluateCompletionGate().allow, false);

    ipcPorts.agentRuntime.artifactProbe = async () => ({ status: "released" });
    const releaseRes = await dispatch(
      { type: "agent_artifact_probe", action: "release", token: "tok-1" },
      ac.signal,
    );
    assert.equal(releaseRes.ok, true);
    assert.equal(calls.filter((c) => c.cmd === "agent_artifact_probe").length, 2);
  });

  test("read_document, read_file_bytes, read_log_tail (incl. ~/ expansion), create_directory, create_project_dir", async () => {
    const { dispatch, calls, ipcPorts } = createDispatchForTest();
    const ac = new AbortController();

    const doc = await dispatch({ type: "read_document", path: "docs/spec.pdf" }, ac.signal);
    assert.equal(doc.ok, true);
    assert.equal(doc.content, "doc:/repo/app/docs/spec.pdf");

    const bytesFull = await dispatch({ type: "read_file_bytes", path: "a.docx" }, ac.signal);
    assert.equal(bytesFull.ok, true);
    assert.equal(bytesFull.content, "SGVsbG8gV29ybGQh");
    assert.equal(bytesFull.raw.truncated, false);

    const bytesSlice = await dispatch({ type: "read_file_bytes", path: "a.docx", maxBytes: 3 }, ac.signal);
    assert.equal(bytesSlice.ok, true);
    assert.equal(bytesSlice.content, "SGVs");
    assert.equal(bytesSlice.raw.truncated, true);

    const homeLog = await dispatch(
      { type: "read_log_tail", path: "~/Library/Logs/app.log", lines: 120 },
      ac.signal,
    );
    assert.equal(homeLog.ok, true);
    assert.equal(homeLog.content, "tail:~/Library/Logs/app.log:120");

    const dirRes = await dispatch({ type: "create_directory", path: "tmp/sub" }, ac.signal);
    assert.equal(dirRes.ok, true);
    assert.equal(dirRes.mutated, true);

    const projRes = await dispatch({ type: "create_project_dir", name: "demo-proj" }, ac.signal);
    assert.equal(projRes.ok, true);
    assert.equal(projRes.content, "/Users/dev/OpenLumind/demo-proj");

    ipcPorts.files.readDocument = async () => {
      throw new Error("PDF 解析失败: corrupted header");
    };
    const docErr = await dispatch({ type: "read_document", path: "bad.pdf" }, ac.signal);
    assert.equal(docErr.ok, false);
    assert.equal(docErr.failure?.code, "IPC_ERROR");
    assert.equal(docErr.content, "PDF 解析失败: corrupted header");

    assert.equal(calls.some((c) => c.cmd === "create_directory"), true);
    assert.equal(calls.some((c) => c.cmd === "create_project_dir"), true);
  });
});
