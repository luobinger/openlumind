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
  test("专用文档把本次打开的原文交给保存命令，连续保存使用上次成功写入的内容", async () => {
    const h = createMemoryPortHarness({ globalIndex: "", userRules: " A\r\n", userHabits: "习惯" });
    const store = new MemoryStore({ port: h.port });
    await store.loadAll();
    for (const [id, original] of [["global:MEMORY.md", ""], ["user:rules", " A\r\n"], ["user:habits", "习惯"]]) {
      const save = (value) => id === GLOBAL_MEMORY_INDEX_ID
        ? store.saveMemory(id, value)
        : store.saveRule(id, value);
      const command = id === GLOBAL_MEMORY_INDEX_ID ? "global_memory_save" : "user_rules_save";
      const last = () => h.calls.filter((c) => c.cmd === command).at(-1).args;
      assert.equal(await save("第一次修改"), true);
      assert.equal(last().expectedContent, original);
      assert.equal(await save("再次修改"), true);
      assert.equal(last().expectedContent, "第一次修改");
    }
    store.dispose();
  });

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

  test("刷新期间和读取失败后不能用旧缓存或空白保存，重试成功后才允许写入", async () => {
    const h = createMemoryPortHarness();
    const store = createMemoryStore({ port: h.port });
    await store.loadAll();
    const { globalMemoryRead, userRulesRead, personalMemoryDir } = h.port;
    const pending = createDeferred();
    h.port.globalMemoryRead = () => pending.promise;
    h.port.userRulesRead = async ({kind}) => {
      if (kind === "habits") return { path: "/habits.md" };
      throw new Error("读取失败");
    };
    h.port.personalMemoryDir = async () => { throw new Error("目录不可读"); };
    const blocked = async () => {
      assert.equal(await store.saveMemory(GLOBAL_MEMORY_INDEX_ID, ""), false);
      assert.equal(await store.saveRule("user:rules", "旧缓存"), false);
      assert.equal(await store.saveRule("user:habits", ""), false);
      assert.equal(await store.createMemory({ scope: "global", filename: "old", content: "" }), false);
      assert.equal(h.calls.some(c => /_save$|^write_/.test(c.cmd)), false);
    };
    const load = store.loadAll();
    await blocked();
    pending.reject(new Error("无效 UTF-8"));
    await load;
    assert.match(store.getSnapshot().error, /UTF-8/);
    await blocked();
    Object.assign(h.port, { globalMemoryRead, userRulesRead, personalMemoryDir });
    await store.loadAll();
    assert.equal(store.getSnapshot().error, null);
    assert.equal(await store.saveRule("user:rules", ""), true);
    assert.equal(await store.saveRule("user:habits", "新习惯"), true);
    assert.equal(await store.saveMemory(GLOBAL_MEMORY_INDEX_ID, "新记忆"), true);
    assert.deepEqual([h.getUserRules(), h.getUserHabits(), h.getGlobalIndex()], ["", "新习惯", "新记忆"]);
    store.dispose();
  });

  test("全局索引读取失败时，目录扫描和新建都不能通过大小写别名绕回普通文件", async () => {
    const h = createMemoryPortHarness();
    h.files.set(h.personalDir + "/Memory.MD", "保留");
    h.port.globalMemoryRead = async () => { throw new Error("不可读"); };
    const store = createMemoryStore({ port: h.port, workspaceRoot: h.workspaceRoot });
    await store.loadAll();
    assert.deepEqual(store.getSnapshot().memories, []);
    for (const filename of ["MEMORY.md", "memory", " Memory.MD ", "mEmOrY.mD"]) {
      assert.equal(await store.createMemory({ scope: "global", filename, content: "" }), false);
    }
    assert.equal(await store.saveMemory("global:Memory.MD", ""), false);
    assert.equal(h.calls.some(c => c.cmd === "write_text_file"), false);
    assert.equal(await store.createMemory({ scope: "project", filename: "MEMORY.md", content: "项目" }), true);
    store.dispose();
  });

  test("读失败的记忆与项目规则即使不在列表，也必须经实际 SDK 发起仅新建并接住冲突", async t => {
    const { createDefaultMemoryIpcPort } = await import("../src-next/features/memory/memoryStore.ts");
    const h = createMemoryPortHarness();
    const files = [h.personalDir + "/note.md", h.projectDir + "/project.md", h.workspaceRoot + "/AGENTS.md"];
    for (const path of files) h.files.set(path, "原文");
    const writes = [];
    // 只替换 Tauri 边界，检查真实适配器的命令和参数。Rust 同组测试验证对应磁盘结果。
    const previous = Object.getOwnPropertyDescriptor(globalThis, "window");
    Object.defineProperty(globalThis, "window", { configurable: true, value: {
      __TAURI_INTERNALS__: { async invoke(command, args) {
        writes.push({ command, args });
        if (command === "write_text_file_if_unchanged" && args.expectedContent === null && h.files.has(args.path)) {
          throw new Error("[CONFLICT] existing file");
        }
        h.files.set(args.path, args.content);
      } },
    } });
    t.after(() => {
      if (previous) Object.defineProperty(globalThis, "window", previous);
      else delete globalThis.window;
    });
    h.port.readTextFile = async () => { throw new Error("不可读"); };
    h.port.writeTextFile = createDefaultMemoryIpcPort().writeTextFile;
    const store = createMemoryStore({ port: h.port, workspaceRoot: h.workspaceRoot });
    await store.loadAll();
    store.clearMessages();
    assert.equal(await store.createMemory({ scope: "global", filename: "note", content: "x" }), false);
    assert.equal(await store.createMemory({ scope: "project", filename: "project", content: "x" }), false);
    assert.equal(await store.createProjectRule("AGENTS.md", "x"), false);
    assert.match(store.getSnapshot().error, /CONFLICT/);
    assert.deepEqual(writes, files.map(path => ({
      command: "write_text_file_if_unchanged", args: { path, expectedContent: null, content: "x" },
    })));
    for (const path of files) assert.equal(h.files.get(path), "原文");
    assert.equal(await store.createProjectRule("CLAUDE.md", "新建"), true);
    assert.equal(h.files.get(h.workspaceRoot + "/CLAUDE.md"), "新建");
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

const { createDesktopAgent, createApprovalQueue } = await import("../src-next/app/desktopAgent.ts");
const { ChatOrchestrator } = await import("../src-next/app/chatOrchestrator.ts");

function toolDelta(name, id, args) {
  return { tool_calls: [{ id, index: 0, function: { name, arguments: JSON.stringify(args) } }] };
}

function desktopSubagentHarness(response, readTextFile) {
  const requests = [];
  const reads = [];
  const queue = createApprovalQueue();
  const gatewayClient = {
    async *streamChatCompletions(request) {
      requests.push(request);
      const delta = await response(request);
      yield { data: JSON.stringify({ choices: [{ delta }] }) };
      yield { isDone: true, data: "[DONE]" };
    },
  };
  const root = "/repo/项目";
  const resolveModel = () => "model-under-test";
  const { desktopToolDispatch, subagentRunner } = createDesktopAgent({
    gatewayClient,
    getWorkspaceRoot: () => root,
    resolveModel,
    requestApproval: queue.requestApproval,
    ipcPorts: {
      files: {
        async readTextFile({ path }) {
          reads.push(path);
          return readTextFile ? readTextFile(path) : "read-result";
        },
      },
    },
  });
  const chat = new ChatOrchestrator({
    gatewayClient, modelProvider: resolveModel,
    workspaceRoot: root,
    toolDispatch: desktopToolDispatch,
    requestApproval: queue.requestApproval,
    onDispose: () => subagentRunner.cancelAll(),
  });
  return {
    requests, reads, queue, chat, desktopToolDispatch, subagentRunner,
    dispose() {
      chat.dispose();
      subagentRunner.dispose();
      queue.dispose();
    },
  };
}

describe("P2-4 desktop subagent wiring", () => {
  // x-ide-mode 误发审批模式、只认 subagent、缺 tool_calls 或丢失调用 ID 都会断开第二轮。
  test("catalog run_subagent reaches the desktop reader, with paired tool IDs on both turns", async () => {
    const harness = desktopSubagentHarness(({ headers, body }) => {
      const first = !body.messages.some((m) => m.role === "tool");
      if (headers.mode === "agent") {
        return first ? toolDelta("run_subagent", "parent", { prompt: "核对文件", role: "reviewer" })
          : { content: "已收齐" };
      }
      return first ? toolDelta("read_file", "lookup", { path: "README.md" }) : { content: "核对结束" };
    });
    try {
      const { chat, reads, requests, subagentRunner } = harness;
      assert.deepEqual(subagentRunner.getStats(), {
        activeCount: 0, queuedCount: 0, maxDepth: 2, maxConcurrent: 3, maxRounds: 8,
      });
      const result = await chat.sendMessage("检查文档");
      assert.deepEqual(requests.map((q) => q.headers.mode), ["agent", "subagent", "subagent", "agent"]);
      assert.equal(requests[1].headers.subagentRole, "reviewer");
      assert.equal(decodeURI(requests[1].headers.projectRoot), "/repo/项目");
      assert.equal(requests[1].body.model, "model-under-test");
      assert.deepEqual(reads, ["/repo/项目/README.md"]);
      assert.equal(result.receipts[0].content, "核对结束");
      for (const [i, name, id, text] of [[2, "read_file", "lookup", "read-result"], [3, "run_subagent", "parent", "核对结束"]]) {
        const messages = requests[i].body.messages;
        const call = messages.at(-2).tool_calls[0];
        assert.equal(call.id, id);
        assert.equal(call.function.name, name);
        assert.equal(messages.at(-1).tool_call_id, id);
        assert.equal(messages.at(-1).content, text);
      }
      const cards = chat.store.getSnapshot().messages.at(-1).toolCalls;
      assert.deepEqual(cards.map((c) => [c.id, c.status]), [["parent", "completed"]]);
    } finally {
      harness.dispose();
    }
  });

  // 三个父任务各占一槽并等待自己的子任务，旧实现会永久留在 3 active + 3 queued。
  test("saturated recursive batch finishes without oversubscription or depth reset", { timeout: 5000 }, async () => {
    const childDepths = [];
    let peak = 0;
    let running = 0;
    const runner = createSubagentRunner({
      maxConcurrent: 3, maxDepth: 2,
      modelProvider: async ({ depth, round, history }) => {
        peak = Math.max(peak, ++running);
        await new Promise((resolve) => setImmediate(resolve));
        running--;
        if (!round) {
          childDepths.push(depth);
          return {
            text: "",
            calls: [{ id: "nested", name: depth === 0 ? "run_subagent" : "subagent",
              args: { tasks: ["核对一", { task: "核对二" }], depth: 0 } }],
          };
        }
        if (depth === 1 && !history.at(-1).receipt.content.includes("MAX_DEPTH_EXCEEDED")) {
          throw new Error("depth limit not enforced");
        }
        return { text: "汇报完成", calls: [] };
      },
    });
    try {
      const results = await Promise.all([1, 2, 3].map(() => runner.spawn({ prompt: "开始" })));
      assert.ok(results.every((r) => r.ok && r.toolReceipts[0].ok));
      assert.equal(peak, 3);
      assert.deepEqual(childDepths.sort(), [0, 0, 0, 1, 1, 1, 1, 1, 1]);
      assert.equal(runner.getStats().activeCount, 0);
      assert.equal(runner.getStats().queuedCount, 0);
    } finally {
      runner.dispose();
    }
  });

  // 取消必须穿透借槽递归和排队任务，dispose 后不得复活。
  test("dispose aborts nested providers, releases queued roots and rejects late work", { timeout: 5000 }, async () => {
    const started = createDeferred();
    let entered = 0;
    const runner = createSubagentRunner({
      modelProvider: async ({ depth, signal }) => {
        if (!depth) return { text: "", calls: [{ id: "a", name: "subagent", args: { task: "子任务" } }] };
        if (++entered === 3) started.resolve();
        await new Promise((resolve) => signal.addEventListener("abort", resolve, { once: true }));
        return { text: "过期回复", calls: [] };
      },
    });
    const tasks = [0, 1, 2, 3].map((i) => runner.spawn({ prompt: "查询", taskId: "job-" + i }));
    try {
      await started.promise;
      assert.equal(runner.getStats().queuedCount, 1);
      assert.match((await runner.spawn({ prompt: "相同 ID", taskId: "job-0" })).error, /DUPLICATE_TASK_ID/);
      runner.dispose();
      assert.ok((await Promise.all(tasks)).every((r) => r.aborted && !r.ok));
      assert.equal((await runner.spawn({ prompt: "迟到的工作" })).aborted, true);
      assert.equal(runner.getStats().activeCount, 0);
      assert.equal(runner.getStats().queuedCount, 0);
    } finally {
      runner.dispose();
    }
  });

  // 未经批准不能跨工作区读取。取消旧请求后点原来的批准按钮也不应触发 IPC。
  test("approval is per request, consumed once, cancelled on workspace change and disposal", { timeout: 5000 }, async () => {
    for (const action of ["approve", "deny", "switch", "dispose"]) {
      const harness = desktopSubagentHarness(({ headers, body }) => {
        if (body.messages.at(-1).role === "tool") return { content: "汇报" };
        return headers.mode === "agent" ? toolDelta("subagent", "manager", { prompt: "读取" }) :
          toolDelta("read_file", "reader", { file_path: "/other/README.md" });
      });
      const { chat, queue, reads, requests, subagentRunner } = harness;
      try {
        const pending = createDeferred();
        queue.subscribe(() => {
          if (queue.getQueue().length) pending.resolve(queue.getQueue()[0].id);
        });
        const turn = chat.sendMessage("跨目录读取");
        const id = await pending.promise;
        assert.deepEqual(reads, []);
        if (action === "dispose") chat.dispose();
        else if (action === "switch") chat.setWorkspaceRoot("");
        else queue.resolveApproval(id, action === "approve");
        queue.resolveApproval(id, true);
        const result = await turn;
        assert.equal(queue.getQueue().length, 0);
        assert.equal(subagentRunner.getStats().activeCount, 0);
        assert.deepEqual(reads, action === "approve" ? ["/other/README.md"] : []);
        if (action === "switch" || action === "dispose") {
          assert.equal(result.outcome, "cancelled");
          assert.equal(requests.length, 2);
        }
        if (action === "deny") assert.match(requests[2].body.messages.at(-1).content, /Approval denied/);
        if (action === "switch") assert.equal(chat.getWorkspaceRoot(), "");
      } finally {
        harness.dispose();
      }
    }
  });

  // 子代理是只读工具，来自模型的工作区、模型 ID 或轮次参数不能突破宿主约束。
  test("desktop batch blocks writes, model and workspace overrides and empty gateway replies", async () => {
    const harness = desktopSubagentHarness(({ body }) => {
      if (body.messages.at(-1).role === "tool") return { content: "已拦截" };
      return body.messages.at(-1).content === "空回复" ? {} : toolDelta("write_file", "write", { path: "data.ts", content: "x" });
    });
    try {
      const dispatch = (args) => harness.desktopToolDispatch({ type: "run_subagent", ...args }, new AbortController().signal);
      assert.match((await dispatch({ prompt: "读取", workspace: "/other" })).content, /WORKSPACE_MISMATCH/);
      assert.match((await dispatch({ prompt: "读取", model: "other" })).content, /MODEL_MISMATCH/);
      assert.equal((await dispatch({ tasks: ["读取", {}] })).status, "invalid_arguments");
      assert.equal(harness.requests.length, 0);
      const batch = await dispatch({ tasks: ["核对一", { role: "research", task: "核对二" }] });
      assert.equal(batch.ok, true);
      assert.ok(batch.raw.every((r) => r.toolReceipts[0].status === "denied" && !r.toolReceipts[0].attempted));
      assert.equal((await dispatch({ prompt: "空回复" })).ok, false);
    } finally {
      harness.dispose();
    }
    const runner = createSubagentRunner({
      maxRounds: 2,
      modelProvider: async () => ({ text: "", calls: [{ id: "r", name: "read_file", args: { path: "a" } }] }),
    });
    const res = await runner.spawn({ prompt: "检查", maxRounds: 99 });
    assert.equal(res.rounds, 2);
    assert.equal(res.ok, false);
    runner.dispose();
  });
});

// 旧任务取消后即使底层只读 IPC 未返回也必须退出，且不能顺手终止同一会话的新轮次。
test("P2-4 superseding a child with a pending IPC does not abort the new turn", { timeout: 5000 }, async () => {
  const entered = createDeferred();
  const late = createDeferred();
  const finish = createDeferred();
  const harness = desktopSubagentHarness(({ headers, body }) => {
    if (headers.mode === "subagent") return toolDelta("read_file", "slow", { path: "a" });
    if (body.messages.at(-1).content === "新任务") return finish.promise;
    return toolDelta("run_subagent", "old", { prompt: "等待" });
  }, () => {
    entered.resolve();
    return late.promise;
  });
  try {
    const old = harness.chat.sendMessage("旧任务");
    await entered.promise;
    const current = harness.chat.sendMessage("新任务");
    assert.equal((await old).outcome, "cancelled");
    assert.equal(harness.subagentRunner.getStats().activeCount, 0);
    late.resolve("旧回执");
    finish.resolve({ content: "新结果" });
    const currentResult = await current;
    assert.equal(currentResult.outcome, "success");
    assert.equal(currentResult.gate.blockedReason, null);
    assert.equal(harness.chat.ledger.blockedReason(), null);
    assert.equal(harness.chat.store.getSnapshot().messages.at(-1).content, "新结果");
  } finally {
    harness.dispose();
  }
});

describe("记忆与规则跨工作区隔离", () => {
  test("无宿主不生成条目，真实空文件可编辑，读取错误单独上报", async () => {
    const { createUnavailableMemoryIpcPort } = await import("../src-next/features/memory/memoryStore.ts");
    const unavailable = createUnavailableMemoryIpcPort();
    const web = createMemoryStore({port: unavailable});
    await web.loadAll();
    assert.match(web.getSnapshot().error, /桌面端/);
    assert.deepEqual(web.getSnapshot().memories, []);
    assert.deepEqual(web.getSnapshot().rules, []);
    await assert.rejects(unavailable.userRulesSave({text:""}), /桌面端/);
    const h = createMemoryPortHarness({ globalIndex:"", userRules:"" });
    h.port.userRulesRead = async ({kind}) => kind === "habits" ? {} : {path:"/rules.md",text:""};
    const native = createMemoryStore({port:h.port});
    await native.loadAll();
    assert.deepEqual(native.getSnapshot().memories.map(m=>m.bytes), [0]);
    assert.deepEqual(native.getSnapshot().rules.map(m=>m.bytes), [0]);
    assert.match(native.getSnapshot().error, /habits.md/);
  });

  test("同名规则与记忆在切根时立即失效，旧的读取、写入回执都不能进入新项目", async () => {
    const h = createMemoryPortHarness({files:{"/A/AGENTS.md":"A", "/B/AGENTS.md":"B",
      "/A/memory/note.md":"A", "/B/memory/note.md":"B"}});
    const pending = createDeferred(), writing = createDeferred();
    let delayed = true;
    h.port.autoMemoryDir = async ({project}) => project + "/memory";
    const read = h.port.readTextFile;
    h.port.readTextFile = async (args) => {
      if (args.path === "/A/AGENTS.md" && delayed) {
        delayed = false;
        pending.resolve();
        await writing.promise;
      }
      return read(args);
    };
    const store = createMemoryStore({port:h.port, workspaceRoot:"/A"});
    const old = store.loadAll();
    await pending.promise;
    store.setWorkspaceRoot("/B");
    await store.loadAll();
    writing.resolve();
    await old;
    const rule = () => store.getSnapshot().rules.find(r=>r.id==="project:AGENTS.md");
    assert.equal(rule().content,"B");
    assert.equal(store.getSnapshot().projectMemoryDir,"/B/memory");
    const saving = createDeferred();
    h.port.writeTextFile = async args => {
      assert.equal(args.path,"/B/AGENTS.md");
      assert.equal(args.expectedContent,"B");
      await saving.promise;
    };
    const write = store.saveRule("project:AGENTS.md","updated");
    store.setWorkspaceRoot("/A");
    assert.equal(store.getSnapshot().projectMemoryDir,"");
    assert.equal(store.getSnapshot().selectedRuleId,null);
    assert.equal(store.getSnapshot().memories.length,0);
    assert.equal(store.getSnapshot().lastLoadedAt,null);
    await store.loadAll();
    saving.resolve();
    assert.equal(await write,false);
    assert.equal(rule().content,"A");
    assert.equal(store.getSnapshot().notice,null);
  });
});
