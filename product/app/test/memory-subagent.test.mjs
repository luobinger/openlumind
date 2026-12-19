import { describe, test } from "node:test";
import assert from "node:assert/strict";
import { register } from "tsx/esm/api";

register();

const {
  GLOBAL_MEMORY_INDEX_ID,
  MemoryStore,
  createMemoryStore,
  validateMemoryFilename,
} = await import("../src-next/features/memory/memoryStore.ts");
const { scanMemoryCredential } = await import(
  "../src-next/features/memory/credentialGuard.ts"
);
const { createSubagentRunner } = await import(
  "../src-next/features/agent/subagentRuntime.ts"
);
const { createSessionsStore } = await import(
  "../src-next/features/sessions/sessionsStore.ts"
);

// 构造合成凭据测试样本，避免字面量触发仓库静态密钥扫描。
const SAMPLE_SK = ["sk", "-", "testProj", "1234567890abcdefghij"].join("");
const SAMPLE_GHP = ["ghp", "_", "AbCdEfGhIjKlMnOpQrStUvWxYz0123"].join("");
const SAMPLE_PEM = [
  "-----BEGIN RSA",
  " PRIVATE KEY-----\nMIIEpAIBAAKCAQEAtest\n-----END RSA",
  " PRIVATE KEY-----",
].join("");

function createMemoryPortHarness(seed = {}) {
  const personalDir = seed.personalDir ?? "/home/dev/.openlumind/memory";
  const projectDir = seed.projectDir ?? "/home/dev/.openlumind/projects/demo/memory";
  const workspaceRoot = seed.workspaceRoot ?? "/repo/demo";
  const files = new Map(Object.entries(seed.files ?? {}));
  const sessionMemories = new Map(Object.entries(seed.sessionMemories ?? {}));
  const calls = [];

  let globalIndex = seed.globalIndex ?? "# 全局记忆\n- 默认中文交流";
  let userRules = seed.userRules ?? "# 全局规则\n- 先给结论";
  let userHabits = seed.userHabits ?? "# 用户习惯\n- 简洁直接";

  const listDirFiles = (dir) => {
    const prefix = dir.replace(/\/+$/, "") + "/";
    const out = [];
    for (const key of files.keys()) {
      if (!key.startsWith(prefix)) continue;
      const rest = key.slice(prefix.length);
      if (rest.includes("/")) continue;
      out.push({ name: rest, path: key, is_dir: false });
    }
    return out;
  };

  return {
    calls,
    files,
    sessionMemories,
    personalDir,
    projectDir,
    workspaceRoot,
    getGlobalIndex: () => globalIndex,
    getUserRules: () => userRules,
    getUserHabits: () => userHabits,
    port: {
      async globalMemoryRead() {
        calls.push({ cmd: "global_memory_read" });
        return { path: `${personalDir}/MEMORY.md`, text: globalIndex };
      },
      async globalMemorySave(args) {
        calls.push({ cmd: "global_memory_save", args });
        globalIndex = args.text;
        return `${personalDir}/MEMORY.md`;
      },
      async personalMemoryDir() {
        calls.push({ cmd: "personal_memory_dir" });
        return personalDir;
      },
      async autoMemoryDir(args) {
        calls.push({ cmd: "auto_memory_dir", args });
        return projectDir;
      },
      async userRulesRead(args) {
        calls.push({ cmd: "user_rules_read", args });
        const kind = args?.kind === "habits" ? "habits" : "rules";
        return {
          path: `/home/dev/.openlumind/${kind}.md`,
          text: kind === "habits" ? userHabits : userRules,
        };
      },
      async userRulesSave(args) {
        calls.push({ cmd: "user_rules_save", args });
        if (args.kind === "habits") {
          userHabits = args.text;
        } else {
          userRules = args.text;
        }
        return `/home/dev/.openlumind/${args.kind === "habits" ? "habits" : "rules"}.md`;
      },
      async sessionMemoryRead(args) {
        calls.push({ cmd: "session_memory_read", args });
        return sessionMemories.get(`${args.project}::${args.sessionId}`) ?? null;
      },
      async sessionMemoryWrite(args) {
        calls.push({ cmd: "session_memory_write", args });
        sessionMemories.set(`${args.project}::${args.sessionId}`, args.markdown);
      },
      async sessionMemoryDelete(args) {
        calls.push({ cmd: "session_memory_delete", args });
        sessionMemories.delete(`${args.project}::${args.sessionId}`);
      },
      async readDir(args) {
        calls.push({ cmd: "read_dir", args });
        return listDirFiles(args.path);
      },
      async readTextFile(args) {
        calls.push({ cmd: "read_text_file", args });
        if (!files.has(args.path)) {
          throw new Error(`ENOENT: ${args.path}`);
        }
        return files.get(args.path);
      },
      async writeTextFile(args) {
        calls.push({ cmd: "write_text_file", args });
        files.set(args.path, args.content);
      },
      async deletePath(args) {
        calls.push({ cmd: "delete_path", args });
        files.delete(args.path);
      },
    },
  };
}

function createDeferred() {
  let resolve;
  let reject;
  const promise = new Promise((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

function makeSseStream(events) {
  return (async function* () {
    for (const evt of events) {
      yield evt;
    }
  })();
}

describe("P2-2 MemoryStore & credential guard", () => {
  test("loadAll reads global index, personal/project memories, user & project rules", async () => {
    const h = createMemoryPortHarness({
      files: {
        "/home/dev/.openlumind/memory/alpha.md": "# Alpha\n全局偏好",
        "/home/dev/.openlumind/projects/demo/memory/beta.md": "# Beta\n项目约定",
        "/repo/demo/AGENTS.md": "# AGENTS\n仓库规则",
      },
    });
    const store = new MemoryStore({ port: h.port, workspaceRoot: h.workspaceRoot });
    await store.loadAll();

    const snap = store.getSnapshot();
    assert.equal(snap.error, null);
    assert.equal(snap.loading, false);
    assert.deepEqual(
      snap.memories.map((m) => m.id),
      [GLOBAL_MEMORY_INDEX_ID, "global:alpha.md", "project:beta.md"],
    );
    assert.deepEqual(
      snap.rules.map((r) => r.id),
      ["user:rules", "user:habits", "project:AGENTS.md"],
    );
    assert.equal(snap.selectedMemoryId, GLOBAL_MEMORY_INDEX_ID);
    assert.equal(snap.selectedRuleId, "user:rules");
    store.dispose();
  });

  test("createMemory, saveMemory, deleteMemory roundtrip and protect MEMORY.md", async () => {
    const h = createMemoryPortHarness();
    const store = createMemoryStore({ port: h.port, workspaceRoot: h.workspaceRoot });
    await store.loadAll();

    // 文件名非法拒绝
    assert.notEqual(validateMemoryFilename("../escape.md"), null);
    assert.notEqual(validateMemoryFilename(".hidden.md"), null);
    assert.equal(
      await store.createMemory({ scope: "project", filename: "../bad.md", content: "x" }),
      false,
    );

    // 新建（自动补全 .md）
    const created = await store.createMemory({
      scope: "project",
      filename: "architecture-note",
      content: "# 架构笔记\n微内核边界",
    });
    assert.equal(created, true);
    assert.equal(
      h.files.get(`${h.projectDir}/architecture-note.md`),
      "# 架构笔记\n微内核边界",
    );

    // 编辑保存普通记忆走 write_text_file
    const saved = await store.saveMemory(
      "project:architecture-note.md",
      "# 架构笔记 v2\n纯 TS 内核",
    );
    assert.equal(saved, true);
    assert.equal(
      h.files.get(`${h.projectDir}/architecture-note.md`),
      "# 架构笔记 v2\n纯 TS 内核",
    );
    assert.equal(
      store.getSnapshot().memories.find((m) => m.id === "project:architecture-note.md")?.title,
      "架构笔记 v2",
    );

    // 编辑保存全局索引走 global_memory_save
    const savedIndex = await store.saveMemory(GLOBAL_MEMORY_INDEX_ID, "# 更新后的索引");
    assert.equal(savedIndex, true);
    assert.equal(h.getGlobalIndex(), "# 更新后的索引");
    assert.equal(
      h.calls.some((c) => c.cmd === "global_memory_save"),
      true,
    );

    // 禁止删除全局索引 MEMORY.md
    assert.equal(await store.deleteMemory(GLOBAL_MEMORY_INDEX_ID), false);
    assert.match(store.getSnapshot().error ?? "", /不可删除/);

    // 删除普通记忆
    assert.equal(await store.deleteMemory("project:architecture-note.md"), true);
    assert.equal(h.files.has(`${h.projectDir}/architecture-note.md`), false);
    assert.equal(
      store.getSnapshot().memories.some((m) => m.id === "project:architecture-note.md"),
      false,
    );
    store.dispose();
  });

  test("blocks plaintext credentials (sk-, ghp_, PEM) across memory and rule writes without leaking secrets", async () => {
    const cases = [
      { label: "sk-", secret: SAMPLE_SK, content: `key=${SAMPLE_SK}` },
      { label: "ghp_", secret: SAMPLE_GHP, content: `GitHub token: ${SAMPLE_GHP}` },
      { label: "PEM", secret: "MIIEpAIBAAKCAQEAtest", content: SAMPLE_PEM },
    ];

    for (const item of cases) {
      const scan = scanMemoryCredential(item.content);
      assert.equal(scan.blocked, true, `${item.label} should be blocked`);
      assert.equal(
        scan.reason?.includes(item.secret),
        false,
        `${item.label} reason must not echo secret`,
      );
    }

    const h = createMemoryPortHarness({
      files: {
        "/repo/demo/AGENTS.md": "# AGENTS\n初始规则",
      },
    });
    const store = createMemoryStore({ port: h.port, workspaceRoot: h.workspaceRoot });
    await store.loadAll();
    const writesBefore = h.calls.filter((c) =>
      ["write_text_file", "global_memory_save", "user_rules_save", "session_memory_write"].includes(
        c.cmd,
      ),
    ).length;

    assert.equal(
      await store.createMemory({
        scope: "global",
        filename: "leak.md",
        content: `token: ${SAMPLE_SK}`,
      }),
      false,
    );
    assert.equal(store.getSnapshot().lastCredentialBlock?.blocked, true);

    assert.equal(
      await store.saveMemory(GLOBAL_MEMORY_INDEX_ID, `gh=${SAMPLE_GHP}`),
      false,
    );
    assert.equal(store.getSnapshot().lastCredentialBlock?.blocked, true);

    assert.equal(await store.saveRule("user:rules", SAMPLE_PEM), false);
    assert.equal(store.getSnapshot().lastCredentialBlock?.blocked, true);

    assert.equal(await store.createProjectRule("CLAUDE.md", `secret: ${SAMPLE_SK}`), false);
    assert.equal(
      await store.writeSessionMemory(h.workspaceRoot, "sess-1", `key: ${SAMPLE_GHP}`),
      false,
    );
    assert.equal(store.getSnapshot().error?.includes(SAMPLE_GHP), false);

    const writesAfter = h.calls.filter((c) =>
      ["write_text_file", "global_memory_save", "user_rules_save", "session_memory_write"].includes(
        c.cmd,
      ),
    ).length;
    assert.equal(writesAfter, writesBefore, "blocked credential writes must never reach IPC");
    store.dispose();
  });

  test("loadAll reports IPC errors honestly and never fabricates fallback memories", async () => {
    const h = createMemoryPortHarness();
    h.port.globalMemoryRead = async () => {
      throw new Error("permission denied");
    };
    const store = createMemoryStore({ port: h.port, workspaceRoot: h.workspaceRoot });
    await store.loadAll();

    const snap = store.getSnapshot();
    assert.match(snap.error ?? "", /permission denied/);
    assert.equal(
      snap.memories.some((m) => m.id === GLOBAL_MEMORY_INDEX_ID),
      false,
    );
    store.dispose();
  });
});

describe("P2-2 SubagentRuntime", () => {
  test("fails honestly when gatewayClient or model is missing or prompt is empty", async () => {
    const noGateway = createSubagentRunner({});
    const resNoGw = await noGateway.spawn({ prompt: "分析仓库" });
    assert.equal(resNoGw.ok, false);
    assert.equal(resNoGw.outcome, "failed");
    assert.match(resNoGw.error ?? "", /MISSING_GATEWAY_CLIENT/);

    const noModel = createSubagentRunner({
      gatewayClient: {
        streamChatCompletions: () => makeSseStream([]),
      },
    });
    const resNoModel = await noModel.spawn({ prompt: "分析仓库" });
    assert.equal(resNoModel.ok, false);
    assert.match(resNoModel.error ?? "", /MISSING_MODEL/);

    const resEmpty = await noModel.spawn({ prompt: "   " });
    assert.equal(resEmpty.ok, false);
    assert.match(resEmpty.error ?? "", /INVALID_PROMPT/);
  });

  test("executes real multi-round tool loop via modelProvider and emits progress events", async () => {
    const events = [];
    const dispatched = [];
    const runner = createSubagentRunner({
      defaultModel: "test-model",
      workspaceRoot: "/repo/demo",
      onProgress: (evt) => events.push(evt),
      modelProvider: async ({ round, emitDelta }) => {
        if (round === 0) {
          emitDelta("正在读取文件...");
          return {
            text: "先检查 README",
            calls: [{ id: "c1", name: "read", args: { path: "README.md" } }],
          };
        }
        emitDelta("完成");
        return { text: "README 检查完成", calls: [] };
      },
      toolDispatch: async (call) => {
        dispatched.push(call);
        return { ok: true, content: "# OpenLumind", attempted: true };
      },
    });

    const result = await runner.spawn({ prompt: "检查 README", role: "reader" });
    assert.equal(result.ok, true);
    assert.equal(result.outcome, "success");
    assert.equal(result.role, "reader");
    assert.equal(result.rounds, 2);
    assert.equal(result.summary, "README 检查完成");
    assert.equal(result.toolReceipts.length, 1);
    assert.equal(result.gate?.status, "pass");
    assert.equal(dispatched.length, 1);
    assert.equal(dispatched[0].type, "read");

    const stages = events.map((e) => e.stage);
    assert.equal(stages.includes("started"), true);
    assert.equal(stages.includes("round"), true);
    assert.equal(stages.includes("tool_call"), true);
    assert.equal(stages.includes("delta"), true);
    assert.equal(stages.at(-1), "completed");
  });

  test("streams via gatewayClient and formats role=tool messages on follow-up round", async () => {
    const seenBodies = [];
    const seenHeaders = [];
    let callCount = 0;

    const runner = createSubagentRunner({
      defaultModel: "gateway-model",
      systemPrompt: "你是子代理",
      gatewayClient: {
        streamChatCompletions({ body, headers }) {
          seenBodies.push(body);
          seenHeaders.push(headers);
          callCount += 1;
          if (callCount === 1) {
            return makeSseStream([
              {
                isDone: false,
                data: JSON.stringify({
                  choices: [
                    {
                      delta: {
                        tool_calls: [
                          {
                            index: 0,
                            id: "tc_1",
                            function: { name: "read", arguments: '{"path":"a.txt"}' },
                          },
                        ],
                      },
                    },
                  ],
                }),
              },
              { isDone: true, data: "[DONE]" },
            ]);
          }
          return makeSseStream([
            {
              isDone: false,
              data: JSON.stringify({ choices: [{ delta: { content: "网关闭环完成" } }] }),
            },
            { isDone: true, data: "[DONE]" },
          ]);
        },
      },
      toolDispatch: async () => ({ ok: true, content: "file-content", attempted: true }),
    });

    const result = await runner.spawn({ prompt: "读取 a.txt", role: "analyst", taskId: "sub_gw" });
    assert.equal(result.ok, true);
    assert.equal(result.summary, "网关闭环完成");
    assert.equal(seenBodies.length, 2);
    assert.equal(seenHeaders[0].modelId, "gateway-model");
    assert.equal(seenHeaders[0].subagentRole, "analyst");
    assert.equal(seenHeaders[0].sessionId, "sub_gw");

    const secondMessages = seenBodies[1].messages;
    const toolMsg = secondMessages.find((m) => m.role === "tool");
    assert.deepEqual(toolMsg, {
      role: "tool",
      tool_call_id: "tc_1",
      name: "read",
      content: "file-content",
    });
  });

  test("enforces maxDepth on direct spawn and recursive subagent calls", async () => {
    const runner = createSubagentRunner({
      maxDepth: 2,
      defaultModel: "m1",
      modelProvider: async ({ depth, round }) => {
        if (round === 0) {
          return {
            text: `depth=${depth}`,
            calls: [{ id: `sub_${depth}`, name: "subagent", args: { prompt: "继续递归" } }],
          };
        }
        return { text: `done@${depth}`, calls: [] };
      },
    });

    const directBlocked = await runner.spawn({ prompt: "越界", depth: 2 });
    assert.equal(directBlocked.ok, false);
    assert.match(directBlocked.error ?? "", /MAX_DEPTH_EXCEEDED/);

    const rootRes = await runner.spawn({ prompt: "启动根任务", depth: 0 });
    assert.equal(rootRes.ok, true);
    assert.equal(rootRes.toolReceipts.length, 1);
    assert.equal(rootRes.toolReceipts[0].toolName, "subagent");
    // depth 0 -> depth 1 -> depth 2 (blocked with MAX_DEPTH_EXCEEDED)
    assert.equal(rootRes.toolReceipts[0].ok, true);
  });

  test("enforces maxConcurrent semaphore limit and queues overflow tasks", async () => {
    const gates = [createDeferred(), createDeferred(), createDeferred(), createDeferred()];
    const events = [];
    let currentRunning = 0;
    let peakRunning = 0;

    const runner = createSubagentRunner({
      maxConcurrent: 2,
      defaultModel: "m1",
      onProgress: (e) => events.push(e),
      modelProvider: async ({ taskId }) => {
        const idx = Number(taskId.split("_")[1]);
        currentRunning += 1;
        peakRunning = Math.max(peakRunning, currentRunning);
        await gates[idx].promise;
        currentRunning -= 1;
        return { text: `ok-${idx}`, calls: [] };
      },
    });

    const tasks = [0, 1, 2, 3].map((i) => runner.spawn({ taskId: `t_${i}`, prompt: `job ${i}` }));
    await new Promise((r) => setTimeout(r, 15));

    const stats = runner.getStats();
    assert.equal(stats.activeCount, 2);
    assert.equal(stats.queuedCount, 2);
    assert.equal(peakRunning, 2);
    assert.equal(events.filter((e) => e.stage === "queued").length, 2);

    gates.forEach((g) => g.resolve());
    const results = await Promise.all(tasks);
    assert.equal(results.every((r) => r.ok), true);
    assert.equal(runner.getStats().activeCount, 0);
    assert.equal(runner.getStats().queuedCount, 0);
  });

  test("supports cancelling active, queued, and all tasks via AbortScope", async () => {
    const started = createDeferred();
    const runner = createSubagentRunner({
      maxConcurrent: 1,
      defaultModel: "m1",
      modelProvider: async ({ taskId, signal }) => {
        if (taskId === "active_1") {
          started.resolve();
        }
        await new Promise((resolve) => {
          const timer = setTimeout(resolve, 5000);
          signal.addEventListener(
            "abort",
            () => {
              clearTimeout(timer);
              resolve();
            },
            { once: true },
          );
        });
        return { text: "", calls: [] };
      },
    });

    const pActive = runner.spawn({ taskId: "active_1", prompt: "运行中" });
    await started.promise;

    const externalCtrl = new AbortController();
    const pQueued = runner.spawn({ taskId: "queued_1", prompt: "排队中" }, externalCtrl.signal);
    await new Promise((r) => setTimeout(r, 10));

    externalCtrl.abort("USER_ABORT");
    const queuedRes = await pQueued;
    assert.equal(queuedRes.ok, false);
    assert.equal(queuedRes.outcome, "cancelled");
    assert.equal(queuedRes.aborted, true);

    assert.equal(runner.cancel("active_1", "STOP"), true);
    assert.equal(runner.cancel("active_1", "STOP"), false);
    const activeRes = await pActive;
    assert.equal(activeRes.ok, false);
    assert.equal(activeRes.outcome, "cancelled");
    assert.equal(activeRes.aborted, true);

    // cancelAll cancels multiple concurrent tasks
    const p1 = runner.spawn({ taskId: "all_1", prompt: "a" });
    assert.equal(runner.cancelAll("SHUTDOWN"), 1);
    const r1 = await p1;
    assert.equal(r1.outcome, "cancelled");

    // asSpawnHandler wraps spawn result
    const handler = runner.asSpawnHandler();
    const wrapped = await handler(
      { prompt: "bad", raw: { depth: 5 } },
      new AbortController().signal,
    );
    assert.equal(wrapped.ok, false);
    assert.match(wrapped.content, /MAX_DEPTH_EXCEEDED/);
  });
});

describe("P2-2 SessionsStore jumpTarget lifecycle", () => {
  test("requestJumpToHit and clearJumpTarget update activeSessionId, jumpTarget, and listeners", async () => {
    const port = {
      async sessionsIndex() {
        return [
          {
            sessionId: "s-hit",
            name: "目标会话",
            project: "/repo/demo",
            mode: "chat",
            created: 10,
            closedAt: 0,
            updatedAt: 20,
            isClosed: false,
            totalTurns: 5,
            preview: "hi",
          },
        ];
      },
      async sessionLoad() {
        return null;
      },
      async snapshotLoad() {
        return null;
      },
      async snapshotSave() {
        return { revision: 1, unchanged: false, bytes: 0, deferred: false };
      },
      async sessionDelete(args) {
        return { sessionId: args.sessionId, deleted: true };
      },
      async sessionFork(args) {
        return { sourceId: args.sourceId, sessionId: "f", copiedEvents: 0, copiedRendered: 0 };
      },
      async transcriptWindow(args) {
        return { sessionId: args.sessionId, start: 0, end: 0, total: 0, messages: [] };
      },
      async transcriptAppend(args) {
        return { sessionId: "s-hit", sequence: args.sequence, segment: 0 };
      },
      async search() {
        return { hits: [], searched: 0, unreadable: 0, missing: 0 };
      },
      async streamDraftAppend() {},
      async streamDraftReadAll() {
        return [];
      },
      async streamDraftSnapshot() {},
      async streamDraftClear() {},
    };

    const store = createSessionsStore({ port });
    let notifications = 0;
    const unsub = store.subscribe(() => {
      notifications += 1;
    });

    assert.equal(store.getSnapshot().jumpTarget, null);

    // 空 sessionId 安全忽略
    store.requestJumpToHit({ sessionId: "   ", index: 1, snippet: "ignored" });
    assert.equal(store.getSnapshot().jumpTarget, null);
    assert.equal(notifications, 0);

    // 传入 FTS SearchHit，自动切换 activeSessionId 并记录 messageSeq 与 snippet
    store.requestJumpToHit({
      sessionId: "s-hit",
      name: "目标会话",
      project: "/repo/demo",
      updatedAt: 20,
      closed: false,
      role: "assistant",
      snippet: "关键结论片段",
      index: 7,
    });
    assert.equal(store.getSnapshot().activeSessionId, "s-hit");
    assert.deepEqual(store.getSnapshot().jumpTarget, {
      sessionId: "s-hit",
      messageSeq: 7,
      snippet: "关键结论片段",
    });
    assert.equal(notifications, 1);

    // 显式 messageSeq 优先级高于 index，且空 snippet 不写入字段
    store.requestJumpToHit({ sessionId: "s-hit", index: 2, messageSeq: 12, snippet: "" });
    assert.deepEqual(store.getSnapshot().jumpTarget, {
      sessionId: "s-hit",
      messageSeq: 12,
    });

    // clearJumpTarget 幂等
    store.clearJumpTarget();
    assert.equal(store.getSnapshot().jumpTarget, null);
    const countAfterClear = notifications;
    store.clearJumpTarget();
    assert.equal(notifications, countAfterClear);

    // 删除命中目标会话时自动清理孤儿 jumpTarget
    store.requestJumpToHit({ sessionId: "s-hit", messageSeq: 3 });
    assert.notEqual(store.getSnapshot().jumpTarget, null);
    await store.deleteSession("s-hit");
    assert.equal(store.getSnapshot().jumpTarget, null);
    assert.equal(store.getSnapshot().activeSessionId, null);

    unsub();
    store.dispose();
  });
});
