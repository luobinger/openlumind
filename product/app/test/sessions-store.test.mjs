import { describe, test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { register } from "tsx/esm/api";

register();

const APP_ROOT = fileURLToPath(new URL("../", import.meta.url));

const { SessionsStore, createSessionsStore, mapIndexRowToSummary } = await import(
  "../src-next/features/sessions/index.ts"
);
const { groupSessionsByTime } = await import("../src-next/features/sidebar/timeGrouping.ts");

function createFakeIpcPort(initialRows = [], initialSnapshot = null) {
  let rows = [...initialRows];
  let snapshot = initialSnapshot;
  let drafts = [];
  const calls = [];
  const sessionsById = new Map(
    initialRows.map((r) => [
      r.sessionId,
      {
        id: r.sessionId,
        name: r.name,
        project: r.project,
        mode: r.mode,
        created: r.created,
        updatedAt: r.updatedAt,
        memory: { totalTurns: r.totalTurns, recent: [] },
      },
    ]),
  );

  return {
    calls,
    setRows(next) {
      rows = [...next];
    },
    setDrafts(next) {
      drafts = [...next];
    },
    async sessionsIndex() {
      calls.push({ cmd: "conversation_sessions_index" });
      return rows;
    },
    async sessionLoad(args) {
      calls.push({ cmd: "conversation_session_load", args });
      return sessionsById.get(args.sessionId) ?? null;
    },
    async snapshotLoad() {
      calls.push({ cmd: "conversation_snapshot_load" });
      return snapshot ? { revision: 1, snapshot, recoveredFromBackup: false, updatedAt: 100 } : null;
    },
    async snapshotSave(args) {
      calls.push({ cmd: "conversation_snapshot_save", args });
      snapshot = args.snapshot;
      const list = Array.isArray(snapshot?.sessions) ? snapshot.sessions : [];
      for (const s of list) {
        if (s && typeof s === "object" && typeof s.id === "string") {
          sessionsById.set(s.id, s);
          const idx = rows.findIndex((r) => r.sessionId === s.id);
          const row = {
            sessionId: s.id,
            name: String(s.name ?? ""),
            project: String(s.project ?? ""),
            mode: String(s.mode ?? "chat"),
            created: Number(s.created ?? 0),
            closedAt: 0,
            updatedAt: Number(s.updatedAt ?? 0),
            isClosed: false,
            totalTurns: Number(s.memory?.totalTurns ?? 0),
            preview: "",
          };
          if (idx >= 0) {
            rows[idx] = row;
          } else {
            rows.push(row);
          }
        }
      }
      return { revision: 2, unchanged: false, bytes: 128, deferred: false };
    },
    async sessionDelete(args) {
      calls.push({ cmd: "conversation_session_delete", args });
      const before = rows.length;
      rows = rows.filter((r) => r.sessionId !== args.sessionId);
      sessionsById.delete(args.sessionId);
      return { sessionId: args.sessionId, deleted: rows.length < before };
    },
    async sessionFork(args) {
      calls.push({ cmd: "conversation_session_fork", args });
      const forked = args.session;
      sessionsById.set(forked.id, forked);
      rows.push({
        sessionId: forked.id,
        name: String(forked.name ?? ""),
        project: String(forked.project ?? ""),
        mode: String(forked.mode ?? "chat"),
        created: Number(forked.created ?? 0),
        closedAt: 0,
        updatedAt: Number(forked.updatedAt ?? 0),
        isClosed: false,
        totalTurns: 2,
        preview: "forked preview",
      });
      return {
        sourceId: args.sourceId,
        sessionId: forked.id,
        copiedEvents: 2,
        copiedRendered: 1,
      };
    },
    async transcriptWindow(args) {
      calls.push({ cmd: "conversation_transcript_window", args });
      return {
        sessionId: args.sessionId,
        start: args.start,
        end: args.start + args.limit,
        total: 100,
        messages: [{ role: "user", content: `msg@${args.start}` }],
      };
    },
    async transcriptAppend(args) {
      calls.push({ cmd: "conversation_transcript_append", args });
      return {
        sessionId: String(args.session.id),
        sequence: args.sequence,
        segment: 0,
      };
    },
    async search(args) {
      calls.push({ cmd: "conversation_search", args });
      return {
        hits: [
          {
            sessionId: "s-fts",
            name: "FTS 命中会话",
            project: "/repo/fts",
            updatedAt: 5000,
            closed: false,
            role: "assistant",
            snippet: `命中片段: ${args.query}`,
            index: 3,
          },
        ],
        searched: 10,
        unreadable: 0,
        missing: 0,
      };
    },
    async streamDraftAppend(args) {
      calls.push({ cmd: "stream_draft_append", args });
      const existing = drafts.find((d) => d.sessionId === args.sessionId && d.gen === args.gen);
      if (existing) {
        existing.text += args.text;
        existing.reasoning += args.reasoning;
      } else {
        drafts.push({
          sessionId: args.sessionId,
          gen: args.gen,
          text: args.text,
          reasoning: args.reasoning,
        });
      }
    },
    async streamDraftReadAll() {
      calls.push({ cmd: "stream_draft_read_all" });
      return drafts;
    },
    async streamDraftSnapshot(args) {
      calls.push({ cmd: "stream_draft_snapshot", args });
    },
    async streamDraftClear(args) {
      calls.push({ cmd: "stream_draft_clear", args });
      drafts = drafts.filter((d) => d.sessionId !== args.sessionId);
    },
  };
}

describe("P0-3 SessionsStore & SQLite persistence", () => {
  test("loadSessions parses index rows, sorts by updatedAt desc, preserves project & title", async () => {
    const port = createFakeIpcPort([
      {
        sessionId: "s-old",
        name: "旧会话",
        project: "/Users/dev/alpha",
        mode: "ide",
        created: 1000,
        closedAt: 0,
        updatedAt: 1500,
        isClosed: false,
        totalTurns: 4,
        preview: "preview old",
      },
      {
        sessionId: "s-new",
        name: "",
        project: "/Users/dev/beta",
        mode: "chat",
        created: 2000,
        closedAt: 0,
        updatedAt: 3000,
        isClosed: false,
        totalTurns: 2,
        preview: "首条消息摘要",
      },
    ]);

    const store = new SessionsStore({ port, searchDebounceMs: 0 });
    const list = await store.loadSessions();

    assert.equal(list.length, 2);
    assert.equal(list[0].id, "s-new");
    assert.equal(list[0].title, "首条消息摘要");
    assert.equal(list[0].project, "/Users/dev/beta");
    assert.equal(list[1].id, "s-old");
    assert.equal(list[1].title, "旧会话");
    assert.equal(list[1].project, "/Users/dev/alpha");
    assert.equal(store.getSnapshot().error, null);
    assert.equal(store.getSnapshot().loading, false);
    store.dispose();
  });

  test("loadSessions exposes error state on failure and never returns demo sessions", async () => {
    const port = createFakeIpcPort();
    port.sessionsIndex = async () => {
      throw new Error("sqlite database is locked");
    };

    const store = createSessionsStore({ port });
    const list = await store.loadSessions();

    assert.equal(list.length, 0);
    assert.equal(store.getSnapshot().sessions.length, 0);
    assert.equal(store.getSnapshot().error, "sqlite database is locked");
    assert.equal(store.getSnapshot().loading, false);
    store.dispose();
  });

  test("loadTranscriptWindow passes exact pagination args", async () => {
    const port = createFakeIpcPort();
    const store = createSessionsStore({ port });

    const win = await store.loadTranscriptWindow("s-123", 40, 20);
    assert.equal(win.sessionId, "s-123");
    assert.equal(win.start, 40);
    assert.equal(win.end, 60);
    assert.equal(win.total, 100);
    assert.deepEqual(port.calls.at(-1), {
      cmd: "conversation_transcript_window",
      args: { sessionId: "s-123", start: 40, limit: 20 },
    });
    assert.equal(store.getSnapshot().transcriptWindow?.start, 40);
    store.dispose();
  });

  test("createSession, renameSession, forkSession, deleteSession preserve existing snapshot sessions", async () => {
    const existingLegacySession = { id: "legacy-1", name: "历史会话", project: "/legacy" };
    const port = createFakeIpcPort(
      [
        {
          sessionId: "legacy-1",
          name: "历史会话",
          project: "/legacy",
          mode: "chat",
          created: 100,
          closedAt: 0,
          updatedAt: 100,
          isClosed: false,
          totalTurns: 1,
          preview: "",
        },
      ],
      { sessions: [existingLegacySession], extraMeta: "keep-me" },
    );

    let tick = 1000;
    const store = createSessionsStore({ port, now: () => ++tick });
    await store.loadSessions();

    const created = await store.createSession({
      id: "s-created",
      title: "新建对话",
      project: "/repo/app",
      mode: "ide",
    });
    assert.equal(created.id, "s-created");
    assert.equal(store.getSnapshot().activeSessionId, "s-created");

    const savedSnap = port.calls.find((c) => c.cmd === "conversation_snapshot_save")?.args
      .snapshot;
    assert.equal(savedSnap.extraMeta, "keep-me");
    assert.equal(
      savedSnap.sessions.some((s) => s.id === "legacy-1"),
      true,
    );

    await store.renameSession("s-created", "已重命名对话");
    assert.equal(
      store.getSnapshot().sessions.find((s) => s.id === "s-created")?.title,
      "已重命名对话",
    );

    const forkedId = await store.forkSession("s-created", {
      id: "s-forked",
      title: "分叉对话",
    });
    assert.equal(forkedId, "s-forked");
    assert.equal(store.getSnapshot().activeSessionId, "s-forked");
    assert.equal(
      store.getSnapshot().sessions.some((s) => s.id === "s-forked"),
      true,
    );

    const deleted = await store.deleteSession("s-created");
    assert.equal(deleted, true);
    assert.equal(
      store.getSnapshot().sessions.some((s) => s.id === "s-created"),
      false,
    );
    store.dispose();
  });

  test("searchSessions handles empty local filter and non-empty SQLite FTS fusion", async () => {
    const port = createFakeIpcPort([
      {
        sessionId: "s-1",
        name: "Rust IPC 修复",
        project: "/repo/rust",
        mode: "ide",
        created: 100,
        closedAt: 0,
        updatedAt: 2000,
        isClosed: false,
        totalTurns: 1,
        preview: "",
      },
      {
        sessionId: "s-2",
        name: "UI 样式调整",
        project: "/repo/ui",
        mode: "chat",
        created: 100,
        closedAt: 0,
        updatedAt: 1000,
        isClosed: false,
        totalTurns: 1,
        preview: "",
      },
    ]);

    const store = createSessionsStore({ port, searchDebounceMs: 0 });
    await store.loadSessions();

    await store.searchSessions("");
    assert.equal(store.getVisibleSessions().length, 2);
    assert.equal(
      port.calls.some((c) => c.cmd === "conversation_search"),
      false,
    );

    const hits = await store.searchSessions("Rust");
    assert.equal(hits.length, 1);
    assert.equal(
      port.calls.some((c) => c.cmd === "conversation_search"),
      true,
    );

    const visible = store.getVisibleSessions();
    assert.equal(visible.some((s) => s.id === "s-1"), true);
    assert.equal(visible.some((s) => s.id === "s-fts"), true);
    assert.equal(visible.some((s) => s.id === "s-2"), false);
    store.dispose();
  });

  test("stream_draft append, readAll, and clear roundtrip", async () => {
    const port = createFakeIpcPort();
    const store = createSessionsStore({ port });

    await store.appendDraft("s-draft", 3, "你好", "思考中");
    await store.appendDraft("s-draft", 3, "世界", "");

    const drafts = await store.loadPendingDrafts();
    assert.equal(drafts.length, 1);
    assert.equal(drafts[0].sessionId, "s-draft");
    assert.equal(drafts[0].gen, 3);
    assert.equal(drafts[0].text, "你好世界");
    assert.equal(drafts[0].reasoning, "思考中");

    await store.clearDraft("s-draft");
    assert.equal(store.getSnapshot().pendingDrafts.length, 0);
    store.dispose();
  });

  test("Sidebar contains no demo sessions, uses only --ol-* tokens, and preserves time grouping", () => {
    const sidebarSource = readFileSync(
      join(APP_ROOT, "src-next/features/sidebar/Sidebar.tsx"),
      "utf8",
    );
    assert.equal(sidebarSource.includes("createDemoSessions"), false);
    assert.equal(/#[0-9a-fA-F]{3,8}\b/.test(sidebarSource), false);
    for (const token of [
      "onRenameSession",
      "onDeleteSession",
      "onForkSession",
      "onSearchChange",
      "loading",
      "error",
      't("window.quickSettings")',
      "onOpenSettings",
      "onOpenShortcuts",
      't("sidebar.emptyAria")',
      't("sidebar.retry")',
      't("sidebar.renameSessionAria")',
      't("sidebar.forkSessionAria")',
      't("sidebar.deleteSessionAria")',
    ]) {
      assert.equal(sidebarSource.includes(token), true, `Sidebar.tsx 应包含 ${token}`);
    }
    const zhMessages = readFileSync(
      join(APP_ROOT, "src-next/shared/i18n/messages.zh-CN.ts"),
      "utf8",
    );
    for (const [key, text] of [
      ["sidebar.emptyAria", "暂无会话，点击上方开始新对话"],
      ["sidebar.retry", "重试"],
      ["sidebar.renameSessionAria", "重命名会话"],
      ["sidebar.forkSessionAria", "分叉会话"],
      ["sidebar.deleteSessionAria", "删除会话"],
    ]) {
      assert.ok(
        zhMessages.includes(`"${key}": "${text}"`),
        `中文词条 ${key} 应保持原本文案 ${text}`,
      );
    }

    const now = Date.now();
    const summaries = [
      mapIndexRowToSummary({
        sessionId: "s-today",
        name: "今天会话",
        project: "/p1",
        mode: "chat",
        created: now,
        closedAt: 0,
        updatedAt: now - 60_000,
        isClosed: false,
        totalTurns: 1,
        preview: "",
      }),
      mapIndexRowToSummary({
        sessionId: "s-yesterday",
        name: "昨天会话",
        project: "/p2",
        mode: "chat",
        created: now,
        closedAt: 0,
        updatedAt: now - 86_400_000,
        isClosed: false,
        totalTurns: 1,
        preview: "",
      }),
    ];

    const groups = groupSessionsByTime(summaries, { nowMs: now, locale: "zh" });
    assert.equal(groups.length, 2);
    assert.equal(groups[0].bucket, "today");
    assert.equal(groups[0].label, "今天");
    assert.equal(groups[0].items[0].id, "s-today");
    assert.equal(groups[1].bucket, "yesterday");
    assert.equal(groups[1].label, "昨天");
    assert.equal(groups[1].items[0].id, "s-yesterday");
  });
});

test("连续输入、清空和销毁会结束旧检索，迟到的命中不能覆盖新结果", async () => {
  const store = createSessionsStore({port:createFakeIpcPort(), searchDebounceMs:200});
  const queued = store.searchSessions("first");
  const next = store.searchSessions("second");
  store.dispose();
  const tick = () => new Promise(resolve => setImmediate(() => resolve("pending")));
  assert.deepEqual(await Promise.race([Promise.all([queued, next]), tick()]), [[], []]);

  const port = createFakeIpcPort();
  let release;
  const search = port.search;
  port.search = args => args.query === "late"
    ? new Promise(resolve => { release = resolve; })
    : search(args);
  const active = createSessionsStore({port, searchDebounceMs:0});
  const late = active.searchSessions("late");
  await active.searchSessions("");
  assert.deepEqual(await Promise.race([late, tick()]), []);
  const hits = await active.searchSessions("current");
  release({hits:[{sessionId:"stale"}]});
  await Promise.resolve();
  assert.deepEqual(active.getSnapshot().searchHits, hits);
  assert.equal(active.getSnapshot().searchQuery, "current");
  active.dispose();
});

// 生产端合同：与 Rust `conversation_store::recovery` 的
// `next_sessions_store_create_and_rename_publish_and_survive_restart` 钉住同一对 payload。
// Rust 首次保存会补 version:3、closedSessions 与 activeIdx 默认值，重启读取时返回带
// version:3/closedSessions 的快照；重命名基于这份 hydrate 后快照合并，不能丢字段。
test("createSession/renameSession emit the snapshot payloads pinned by the Rust recovery contract", async () => {
  const now = 1700000000000;
  const id = "sess_contract-create-1";
  const saved = [];
  let hydrated = null;
  let tick = now;
  const port = {
    async sessionsIndex() { return []; },
    async deletedSessions() { return []; },
    async sessionLoad() { return hydrated ? structuredClone(hydrated) : null; },
    async snapshotLoad() {
      if (!hydrated) return null;
      return {
        revision: saved.length,
        snapshot: {
          version: 3,
          sessions: [structuredClone(hydrated)],
          closedSessions: [],
        },
        recoveredFromBackup: false,
        updatedAt: now,
      };
    },
    async snapshotSave(args) {
      saved.push(structuredClone(args.snapshot));
      const session = args.snapshot.sessions.find((item) => item.id === id);
      hydrated = {
        ...structuredClone(session),
        memory: { ...session.memory, transcript: [], transcriptCheckpoint: 0 },
      };
      return { revision: saved.length, unchanged: false, bytes: 1, deferred: false };
    },
  };
  const store = new SessionsStore({ port, now: () => tick++ });
  await store.loadSessions();
  await store.createSession({ id, title: "新会话", project: "", mode: "chat" });
  assert.deepEqual(saved[0], {
    sessions: [{
      id,
      name: "新会话",
      project: "",
      mode: "chat",
      created: now,
      updatedAt: now,
      memory: { totalTurns: 0, recent: [], transcript: [], transcriptCheckpoint: 0 },
    }],
  });
  await store.renameSession(id, "已重命名对话");
  assert.deepEqual(saved[1], {
    version: 3,
    sessions: [{
      id,
      name: "已重命名对话",
      project: "",
      mode: "chat",
      created: now,
      updatedAt: now + 1,
      memory: { totalTurns: 0, recent: [], transcript: [], transcriptCheckpoint: 0 },
    }],
    closedSessions: [],
  });
  store.dispose();
});

test("启动会话首次命名只保留开放副本，普通重命名保留已关闭状态", async () => {
  for (const fresh of [true, false]) {
    // 先 append 后第一次加载快照，Rust 会将缺少名册记录的会话回填至 closedSessions。
    const row = { id: "first", memory: { transcriptCheckpoint: 1 } };
    const other = { id: "closed", closedAt: 1 };
    let saved;
    const store = new SessionsStore({ port: {
      sessionLoad: async () => structuredClone(row),
      snapshotLoad: async () => ({ snapshot: { version: 3, sessions: [], closedSessions: [row, other] } }),
      snapshotSave: async args => { saved = args.snapshot; },
      sessionsIndex: async () => [],
    } });
    await store.renameSession(row.id, "求和", fresh ? { initialProject: "/demo" } : undefined);
    assert.deepEqual(saved.sessions.map(s => s.id), fresh ? ["first"] : []);
    assert.deepEqual(saved.closedSessions.map(s => s.id), fresh ? ["closed"] : ["first", "closed"]);
    const updated = (fresh ? saved.sessions : saved.closedSessions)[0];
    assert.equal(updated.name, "求和");
    assert.equal(updated.memory.transcriptCheckpoint, 1);
    if (fresh) assert.equal(updated.project, "/demo");
    assert.deepEqual(saved.closedSessions.at(-1), other);
    store.dispose();
  }
});
