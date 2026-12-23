import test from "node:test";
import assert from "node:assert/strict";
import { register } from "tsx/esm/api";

register();
const { MemoryStorage } = await import("../src-next/core/storage/index.ts");
const { bindSessionResume } = await import("../src-next/app/sessionResume.ts");
const flush = () => new Promise(resolve => setImmediate(resolve));

function boot(t, prefs, options = {}) {
  const root = options.root ?? "/project";
  const row = { id: "old", project: "/project", ...options.row };
  const state = { activeSessionId: "fresh", sessions: [row, { id: "newest", project: root }],
    deletedSessionIds: [], ...options.state };
  let current = "fresh", meta, change;
  const chat = {
    store: { getSnapshot: () => ({ messages: options.messages ?? [] }) },
    getState: () => ({ sessionId: current }),
    subscribeMeta(fn) { meta = fn; return { dispose() { meta = undefined; } }; },
  };
  const sessions = {
    getSnapshot: () => state,
    subscribe(fn) { change = fn; return () => { change = undefined; }; },
    async loadSessions() { return state.sessions; },
    setActiveSession(id) { state.activeSessionId = id; change?.(); },
  };
  const binding = bindSessionResume(chat, sessions, {
    getSnapshot: () => ({ rootPath: root }),
    async restoreLastWorkspace() { return options.restored ?? true; },
  }, prefs);
  t.after(() => binding.dispose());
  return { state, binding, select: sessions.setActiveSession, commit(id) { current = id; meta?.(); } };
}

async function seed(t) {
  const prefs = new MemoryStorage();
  const first = boot(t, prefs);
  await flush();
  first.select("old");
  first.commit("old");
  first.select("newest"); // 尚未成功重放
  first.binding.dispose();
  return prefs;
}

test("启动恢复上次成功切换的会话，不按最近修改顺序猜测", async t => {
  const f = boot(t, await seed(t));
  await flush();
  assert.equal(f.state.activeSessionId, "old");
});
test("项目错配、墓碑、关闭、索引异常、目录恢复失败或已开始对话时保留当前窗口", async t => {
  const prefs = await seed(t);
  for (const options of [
    { root: "/other", row: { project: "" } }, { row: { project: "/other" } },
    { state: { deletedSessionIds: ["old"] } }, { row: { isClosed: true } },
    { state: { error: "index" } }, { restored: false }, { messages: [{}] },
    { state: { sessions: [] } },
  ]) {
    const f = boot(t, prefs, options);
    await flush();
    assert.equal(f.state.activeSessionId, "fresh", JSON.stringify(options));
  }
});
test("启动读取期间选择其他会话或销毁窗口，迟到的恢复不得抢回焦点", async t => {
  const prefs = await seed(t);
  const f = boot(t, prefs), closed = boot(t, prefs);
  f.select("newest");
  closed.binding.dispose();
  await flush();
  assert.equal(f.state.activeSessionId, "newest");
  assert.equal(closed.state.activeSessionId, "fresh");
});
