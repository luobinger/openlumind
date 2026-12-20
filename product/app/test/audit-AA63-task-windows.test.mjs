// 两个同源顶层页面，独立模块实例。只在测试页的 Storage 读后用同步请求设断点，
// 让另一个页面确实写完或已经排队才恢复第一个页面，不靠延时碰撞。
import assert from "node:assert/strict";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { launchBrowser, startAppServer } from "./helpers/browser.mjs";

const create = (subject) => ({ type: "task_create", subject, description: "" });
const send = (page, call) => page.evaluate((input) => window.sendTask(input), call);

async function openWindows(t) {
  const browser = await launchBrowser();
  assert.ok(browser.available, browser.reason);
  t.after(() => browser.close());
  const server = await startAppServer(fileURLToPath(new URL("../", import.meta.url)));
  t.after(() => server.close());
  const { context, page: a } = await browser.newPage();
  const b = await context.newPage();
  await context.route(server.url + "/fixture", (route) =>
    route.fulfill({ contentType: "text/html", body: "<!doctype html><title>AA63</title>" }));
  for (const page of [a, b]) {
    await page.goto(server.url + "/fixture");
    await page.evaluate(async () => {
      const { createDesktopToolDispatch, createDefaultDesktopToolIpcPorts } =
        await import("/src-next/features/agent/desktopToolDispatch.ts");
      const { agentTaskScopeKey } = await import("/src-next/features/agent/agentTaskStore.ts");
      window.session = "aa63 / 1";
      window.key = agentTaskScopeKey(window.session);
      window.controller = new AbortController();
      const dispatch = createDesktopToolDispatch({
        getSessionId: () => window.session,
        getWorkspaceRoot: () => null,
        ipcPorts: createDefaultDesktopToolIpcPorts(),
      });
      window.sendTask = (call) => dispatch(call, window.controller.signal, window.beforeTaskWrite);
    });
  }
  return { a, b };
}

async function interleave(a, b, first, second, pauseAt = 1, expectedFailure) {
  let state;
  await a.route("**/pause", async (route) => {
    try {
      state = await b.evaluate(async (input) => {
        let done = false;
        window.other = window.sendTask(input).then((result) => {
          done = true;
          return result;
        });
        while (!done) {
          const { pending } = await navigator.locks.query();
          if (pending.some((lock) => lock.name === window.key)) return "queued";
        }
        return "finished";
      }, second);
    } finally {
      await route.fulfill({ body: "resume" });
    }
  }, { times: 1 });
  await a.evaluate((nth) => {
    const get = Storage.prototype.getItem;
    Storage.prototype.getItem = function (key) {
      const value = get.call(this, key);
      if (key === window.key && --nth === 0) {
        Storage.prototype.getItem = get;
        const barrier = new XMLHttpRequest();
        barrier.open("GET", "/pause", false);
        barrier.send();
      }
      return value;
    };
  }, pauseAt);
  const left = await send(a, first);
  const right = await b.evaluate(() => window.other);
  assert.equal(left.ok, true, left.content);
  if (expectedFailure) {
    assert.equal(right?.ok, false);
    assert.equal(right.failure.code, expectedFailure);
  } else {
    assert.equal(right?.ok, true, right?.content);
  }
  return { left: left.raw, right: right.raw, state };
}

test("AA63: two acknowledged creates survive a stale snapshot in another window", { timeout: 30000 }, async (t) => {
  const { a, b } = await openWindows(t);
  const { state } = await interleave(a, b, create("A"), create("B"));
  for (const page of [a, b]) {
    const list = await send(page, { type: "task_list" });
    assert.deepEqual(list.raw.tasks.map((task) => task.subject).sort(), ["A", "B"]);
  }
  assert.equal(state, "queued");
});

test("AA63: patch the latest v1 task, retain other records and hold through readback", { timeout: 30000 }, async (t) => {
  const { a, b } = await openWindows(t);
  await a.evaluate(() => {
    const task = { id: "existing", subject: "old", description: "", createdAt: 1, updatedAt: 1, status: "pending" };
    localStorage.setItem(window.key, JSON.stringify({ version: 1, tasks: [task] }));
  });
  const update = (patch) => ({ type: "task_update", taskId: "existing", ...patch });
  const { left, right, state } = await interleave(a, b,
    update({ subject: "edited", status: "in_progress" }),
    update({ description: "note", status: "completed" }));
  assert.equal(state, "queued");
  assert.equal(left.previousStatus, "pending");
  assert.equal(right.previousStatus, "in_progress");
  assert.equal(right.task.subject, "edited");
  assert.equal(right.task.description, "note");
  assert.equal(right.task.status, "completed");

  // 第二次 getItem 是写后确认；若在确认前就释放，B 将先写完。
  const confirmed = await interleave(a, b, create("new"), update({ status: "deleted" }), 2);
  assert.equal(confirmed.state, "queued");
  const tasks = (await send(a, { type: "task_list" })).raw.tasks;
  assert.deepEqual(tasks.map(({ subject, status }) => [subject, status]), [["edited", "deleted"], ["new", "pending"]]);
});

test("AT: two windows serialize activeForm/owner/metadata updates without losing either write", { timeout: 30000 }, async (t) => {
  const { a, b } = await openWindows(t);
  const created = await send(a, {
    type: "task_create",
    subject: "跨窗口字段",
    description: "并发",
    activeForm: "初始形式",
    metadata: { stage: "init", items: ["one"] },
  });
  assert.equal(created.ok, true, created.content);
  const id = created.raw.task.id;
  for (const page of [a, b]) {
    const got = await send(page, { type: "task_get", taskId: id });
    assert.equal(got.ok, true);
    assert.equal(got.raw.task.activeForm, "初始形式");
    assert.deepEqual(got.raw.task.metadata, { stage: "init", items: ["one"] });
  }

  const update = (patch) => ({ type: "task_update", taskId: id, ...patch });
  const { left, right, state } = await interleave(a, b,
    update({ activeForm: "A 的形式", metadata: { stage: "a", items: ["x"] } }),
    update({ owner: "B 负责人", metadata: { stage: "b", items: ["y", "z"] }, status: "in_progress" }));
  assert.equal(state, "queued");
  assert.equal(left.task.metadata.stage, "a");
  assert.equal(right.task.activeForm, "A 的形式", "后提交窗口必须基于前一次提交合并");
  assert.equal(right.task.owner, "B 负责人");
  assert.equal(right.task.status, "in_progress");
  assert.deepEqual(right.task.metadata, { stage: "b", items: ["y", "z"] }, "metadata 按持锁顺序全量替换");

  const tail = await send(b, update({ description: "只改描述" }));
  assert.equal(tail.ok, true, tail.content);
  assert.equal(tail.raw.task.activeForm, "A 的形式");
  assert.equal(tail.raw.task.owner, "B 负责人");
  assert.deepEqual(tail.raw.task.metadata, { stage: "b", items: ["y", "z"] });
  assert.equal(tail.raw.task.description, "只改描述");

  for (const page of [a, b]) {
    const list = await send(page, { type: "task_list" });
    const row = list.raw.tasks.find((task) => task.id === id);
    assert.equal(row.activeForm, "A 的形式");
    assert.equal(row.owner, "B 负责人");
    assert.deepEqual(row.metadata, { stage: "b", items: ["y", "z"] });
    assert.match(list.content, /activeForm=A 的形式/);
    assert.match(list.content, /owner=B 负责人/);
  }

  // 非法新字段在一次写入中原子拒绝：不落任何字节，也不挡住另一页面的后续写入。
  const before = await a.evaluate(() => localStorage.getItem(window.key));
  const bad = await send(a, update({ status: "completed", metadata: [] }));
  assert.equal(bad.ok, false);
  assert.equal(bad.failure.code, "INVALID_TOOL_ARGUMENTS");
  assert.equal(bad.attempted, false);
  assert.equal(await a.evaluate(() => localStorage.getItem(window.key)), before);
  assert.equal((await send(b, update({ activeForm: "非法后仍可写" }))).ok, true);

  // 旧 v1 任务带新字段升级为 v3 后，另一页面可直接读回。
  await a.evaluate(() => {
    const task = { id: "legacy", subject: "v1", description: "", status: "pending", createdAt: 1, updatedAt: 1 };
    localStorage.setItem(window.key, JSON.stringify({ version: 1, tasks: [task] }));
  });
  const promoted = await send(a, {
    type: "task_update",
    taskId: "legacy",
    activeForm: "旧任务升级",
    metadata: { source: "v1" },
  });
  assert.equal(promoted.ok, true, promoted.content);
  const stored = JSON.parse(await a.evaluate(() => localStorage.getItem(window.key)));
  assert.equal(stored.version, 3);
  assert.equal(stored.format, "agent-tasks/fields");
  const fromB = await send(b, { type: "task_get", taskId: "legacy" });
  assert.equal(fromB.ok, true);
  assert.equal(fromB.raw.task.activeForm, "旧任务升级");
  assert.deepEqual(fromB.raw.task.metadata, { source: "v1" });
});

async function hold(a, b, input = create("must not persist")) {
  await a.evaluate(() => new Promise((ready) => {
    window.holding = navigator.locks.request(window.key, () => new Promise((release) => {
      window.release = release;
      ready();
    }));
  }));
  await b.evaluate((call) => {
    window.waiting = window.sendTask(call);
  }, input);
  await b.waitForFunction(async () =>
    (await navigator.locks.query()).pending.some((lock) => lock.name === window.key));
}

async function release(a) {
  await a.evaluate(() => {
    window.release();
    return window.holding;
  });
}

test("AA63: queued writes respect cancellation and scope changes, unrelated keys and reads stay free", { timeout: 30000 }, async (t) => {
  const { a, b } = await openWindows(t);
  await hold(a, b);
  assert.equal((await send(b, { type: "task_list" })).raw.tasks.length, 0);
  await b.evaluate(() => { window.session = "other"; });
  const other = await send(b, create("other session"));
  assert.equal(other.ok, true);
  await release(a);
  const changed = await b.evaluate(() => window.waiting);
  assert.equal(changed.failure?.code, "AGENT_TASK_SCOPE_CHANGED");
  assert.equal(changed.attempted, false);
  assert.equal((await send(b, { type: "task_list" })).raw.tasks.length, 1);

  await b.evaluate(() => { window.session = "aa63 / 1"; });
  await hold(a, b);
  await b.evaluate(() => { window.__OPENLUMIND_PROFILE__ = "next"; });
  const next = await send(b, create("other profile"));
  assert.equal(next.ok, true);
  assert.notEqual(next.raw.key, other.raw.key);
  await release(a);
  assert.equal((await b.evaluate(() => window.waiting)).failure?.code, "AGENT_TASK_SCOPE_CHANGED");
  assert.equal((await send(b, { type: "task_list" })).raw.tasks.length, 1);

  await b.evaluate(() => { window.__OPENLUMIND_PROFILE__ = "release"; });
  await hold(a, b);
  const cancelled = await b.evaluate(() => {
    window.controller.abort("session closed");
    return window.waiting;
  });
  assert.equal(cancelled.status, "cancelled");
  assert.equal(cancelled.attempted, false);
  await release(a);
  assert.deepEqual((await send(a, { type: "task_list" })).raw.tasks, []);
  assert.equal((await send(a, create("after release"))).ok, true);
});

test("AA63: unavailable locks and failed writes cannot report success or strand the lock", { timeout: 30000 }, async (t) => {
  const { a, b } = await openWindows(t);
  for (const missing of [true, false]) {
    await a.evaluate((absent) => {
      Object.defineProperty(navigator, "locks", {
        configurable: true,
        value: absent ? undefined : { request: () => Promise.reject(new DOMException("blocked", "SecurityError")) },
      });
    }, missing);
    const failed = await send(a, create("unsafe"));
    assert.equal(failed.failure?.code, "AGENT_TASK_LOCK_UNAVAILABLE");
    assert.equal(failed.attempted, false);
    assert.deepEqual((await send(a, { type: "task_list" })).raw.tasks, []);
  }
  await a.evaluate(() => {
    delete navigator.locks;
    Storage.prototype.setItem = () => { throw new DOMException("full", "QuotaExceededError"); };
  });
  const failed = await send(a, create("full"));
  assert.equal(failed.failure?.code, "AGENT_TASK_STORE_WRITE_FAILED");
  assert.equal(failed.attempted, true);
  assert.equal((await send(b, create("after failure"))).ok, true);
  assert.deepEqual((await send(a, { type: "task_list" })).raw.tasks.map((task) => task.subject), ["after failure"]);
});

// 第二页必须基于第一页的提交判环，旧快照会使相反加边都成功。
test("AE63: independent pages serialize links, creates and cycle checks through readback", { timeout: 30000 }, async (t) => {
  const { a, b } = await openWindows(t);
  const x = (await send(a, create("X"))).raw.task.id;
  const y = (await send(b, create("Y"))).raw.task.id;
  const link = (taskId, target) => ({ type: "task_update", taskId, addBlocks: [target] });
  const first = await interleave(a, b, link(x, y), create("Z"));
  assert.equal(first.state, "queued");
  const z = first.right.task.id;
  const race = await interleave(a, b, link(y, z), { ...link(z, y), subject: "lost" }, 1, "AGENT_TASK_INVALID_DEPENDENCY");
  assert.equal(race.state, "queued");
  await hold(a, b, { ...link(x, z), status: "completed" });
  const cancelled = await b.evaluate(() => {
    window.controller.abort();
    return window.waiting;
  });
  assert.equal(cancelled.status, "cancelled");
  await release(a);
  await b.evaluate(() => { window.controller = new AbortController(); });
  assert.deepEqual((await send(a, { type: "task_get", taskId: x })).raw.task.blocks, [y]);
  const both = await interleave(a, b, link(x, z), { type: "task_update", taskId: z, description: "note" }, 2);
  assert.equal(both.state, "queued");
  assert.deepEqual(both.right.task.blockedBy, [x, y]);
  for (const page of [a, b]) {
    const list = (await send(page, { type: "task_list" })).raw.tasks;
    assert.deepEqual(list.map(task => [task.subject, task.blocks, task.blockedBy, task.status]), [
      ["X", [y, z], [], "pending"], ["Y", [z], [x], "pending"], ["Z", [], [x, y], "pending"],
    ]);
    assert.equal(list[2].description, "note");
  }
});

// 第一页在锁内拒绝提交后，第二页必须能立即写同一键，且不能看见被拒的部分补丁。
test("AG63: another page can commit after a cycle, cancellation or tighter approval", { timeout: 30000 }, async (t) => {
  const { a, b } = await openWindows(t);
  const x = (await send(a, create("X"))).raw.task.id;
  const y = (await send(b, create("Y"))).raw.task.id;
  assert.ok((await send(a, { type: "task_update", taskId: x, addBlocks: [y] })).ok);
  for (const code of ["AGENT_TASK_INVALID_DEPENDENCY", "CANCELLED", "APPROVAL_POLICY_CHANGED"]) {
    await a.evaluate((reason) => {
      window.controller = new AbortController();
      let checks = 0;
      window.beforeTaskWrite = () => {
        if (++checks === 1 && reason === "CANCELLED") window.controller.abort();
        if (checks === 2 && reason === "APPROVAL_POLICY_CHANGED") return reason;
      };
    }, code);
    const failed = await send(a, {
      type: "task_update", taskId: y, subject: "lost",
      ...(code === "AGENT_TASK_INVALID_DEPENDENCY" ? { addBlocks: [x] } : {}),
    });
    assert.equal(failed.ok, false);
    if (code === "CANCELLED") assert.equal(failed.status, "cancelled");
    else assert.equal(failed.failure?.code, code);
    const retry = await send(b, { type: "task_update", taskId: y, description: code });
    assert.equal(retry.ok, true);
    assert.equal(retry.raw.task.subject, "Y");
    assert.deepEqual(retry.raw.task.blockedBy, [x]);
    assert.equal((await send(b, { type: "task_get", taskId: y })).raw.task.description, code);
  }
});
