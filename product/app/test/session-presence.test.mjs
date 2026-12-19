import test from "node:test";
import assert from "node:assert/strict";
import { register } from "tsx/esm/api";

register();
const { createIpcClient } = await import("../src-next/core/ipc/index.ts");
const { bindSessionPresence } = await import("../src-next/app/sessionPresence.ts");
const flush = () => new Promise(resolve => setImmediate(resolve));

function fixture(t, invoke) {
  t.mock.timers.enable({ apis: ["setInterval"] });
  const calls = [];
  let activeSessionId = "a", actual = "a", deletedSessionIds = [];
  let change, meta;
  const client = createIpcClient({
    async invoke(command, args) {
      calls.push([command, args]);
      return invoke?.(command, args) ?? (command === "session_registry_beat" ? [] : undefined);
    },
  });
  const presence = bindSessionPresence({
    getState: () => ({ sessionId: actual }),
    subscribeMeta(fn) { meta = fn; return { dispose() { meta = undefined; } }; },
  }, {
    getSnapshot: () => ({ activeSessionId, deletedSessionIds }),
    subscribe(fn) { change = fn; return () => { change = undefined; }; },
  }, client.sessionRegistry);
  t.after(() => presence.dispose());
  return {
    calls, presence,
    select(id) { activeSessionId = id; change?.(); },
    commit(id) { actual = id; meta?.(); },
    deleted(id) { deletedSessionIds = [id]; change?.(); },
  };
}

const put = id => ["session_registry_put", { record: { sessionId: id } }];
const remove = id => ["session_registry_remove", { sessionId: id }];
const beat = id => ["session_registry_beat", { sessionIds: [id] }];

test("only a committed switch transfers presence; deleted and disposed sessions stop beating", async t => {
  const f = fixture(t);
  await flush();
  f.select("b");
  t.mock.timers.tick(30_000);
  await flush();
  assert.deepEqual(f.calls, [put("a"), beat("a")]);
  f.commit("b");
  await flush();
  f.deleted("b");
  await flush();
  f.presence.dispose();
  t.mock.timers.tick(180_000);
  await flush();
  assert.deepEqual(f.calls, [put("a"), beat("a"), remove("a"), put("b"), remove("b")]);
});

test("late missing heartbeat cannot reclaim old selection or mutate after disposal", async t => {
  const late = Promise.withResolvers();
  const f = fixture(t, cmd => cmd === "session_registry_beat" ? late.promise : undefined);
  await flush();
  t.mock.timers.tick(30_000);
  await flush();
  f.select("b"); f.commit("b");
  f.presence.dispose();
  late.resolve(["a"]);
  await flush();
  assert.deepEqual(f.calls, [put("a"), beat("a"), remove("a")]);
});

test("late put is released before next claim, including rapid reselection", async t => {
  const late = Promise.withResolvers();
  const f = fixture(t, (cmd, args) => args.record?.sessionId === "a" ? late.promise : undefined);
  await flush();
  f.select("b"); f.commit("b");
  f.select("c"); f.commit("c");
  late.resolve();
  await flush();
  f.presence.dispose();
  await flush();
  assert.deepEqual(f.calls, [put("a"), remove("a"), put("c"), remove("c")]);
});

test("lost registry entry is reclaimed on the next live beat only", async t => {
  const f = fixture(t, cmd => cmd === "session_registry_beat" ? ["a"] : undefined);
  await flush();
  t.mock.timers.tick(30_000);
  await flush();
  assert.deepEqual(f.calls, [put("a"), beat("a"), put("a")]);
});

test("a failed beat during disposal still releases ownership without logging IPC details", async t => {
  const late = Promise.withResolvers();
  const warning = t.mock.method(console, "warn", () => {});
  const f = fixture(t, cmd => cmd === "session_registry_beat" ? late.promise : undefined);
  await flush();
  t.mock.timers.tick(30_000);
  await flush();
  f.presence.dispose();
  late.reject(new Error("fixture message body"));
  await flush();
  assert.deepEqual(f.calls, [put("a"), beat("a"), remove("a")]);
  assert.equal(warning.mock.callCount(), 1);
  assert.doesNotMatch(JSON.stringify(warning.mock.calls[0].arguments), /fixture/);
});

test("another window's rejected claim never schedules remove; next tick can claim an orphan", async t => {
  let claimed = true;
  t.mock.method(console, "warn", () => {});
  const f = fixture(t, cmd => {
    if (claimed && cmd === "session_registry_put") throw new Error("busy");
  });
  await flush();
  claimed = false;
  t.mock.timers.tick(30_000);
  await flush();
  f.presence.dispose();
  await flush();
  assert.deepEqual(f.calls, [put("a"), put("a"), remove("a")]);
});

test("real history replay failure and an out-of-order completion never register the requested ID", async t => {
  const { ChatOrchestrator } = await import("../src-next/app/chatOrchestrator.ts");
  const { SessionsStore } = await import("../src-next/features/sessions/index.ts");
  const slow = Promise.withResolvers();
  const chat = new ChatOrchestrator({
    sessionId: "a",
    transcriptLoader: async id => {
      if (id === "failed") throw new Error("load failed");
      return id === "slow" ? slow.promise : [];
    },
  });
  const sessions = new SessionsStore();
  sessions.setActiveSession("a");
  const calls = [];
  const { sessionRegistry } = createIpcClient({
    async invoke(command, args) { calls.push([command, args]); },
  });
  const presence = bindSessionPresence(chat, sessions, sessionRegistry);
  t.after(() => { presence.dispose(); sessions.dispose(); chat.dispose(); });
  sessions.setActiveSession("failed");
  await assert.rejects(chat.switchSession("failed"), /load failed/);
  sessions.setActiveSession("slow");
  const first = chat.switchSession("slow");
  sessions.requestJumpToHit({ sessionId: "latest" });
  await chat.switchSession("latest");
  slow.resolve([]);
  await first;
  await flush();
  assert.deepEqual(calls, [put("a"), remove("a"), put("latest")]);
});
