// R07–R08 A3/A4 专项回归：MCP 配置无损编辑与 Replay 多回复附件/工具归属完整性。
import { describe, test } from "node:test";
import assert from "node:assert/strict";
import { register } from "tsx/esm/api";

register();

const {
  upsertMcpConfigMutation,
  removeMcpConfigMutation,
  setMcpEnabledMutation,
} = await import("../src-next/features/mcp/mcpStoreConfig.ts");
const { McpStore } = await import("../src-next/features/mcp/mcpStore.ts");
const { handleMcpServerConfigTool } = await import(
  "../src-next/features/agent/priorityToolHandlers.ts"
);
const {
  replayTranscriptToMessages,
  recoverTranscriptWindow,
} = await import("../src-next/features/chat/engine/replayEngine.ts");
const { replaySessionHistory } = await import(
  "../src-next/app/sessionHistory.ts"
);

function makeRawFromDocument(doc, overrides = {}) {
  const servers =
    doc && typeof doc === "object" && !Array.isArray(doc)
      ? doc.mcpServers && typeof doc.mcpServers === "object" && !Array.isArray(doc.mcpServers)
        ? doc.mcpServers
        : doc.servers && typeof doc.servers === "object" && !Array.isArray(doc.servers)
          ? doc.servers
          : {}
      : {};
  const disabled =
    doc && typeof doc === "object" && !Array.isArray(doc) && Array.isArray(doc.disabled)
      ? doc.disabled.filter((item) => typeof item === "string" && item.trim())
      : [];
  return {
    path: "/tmp/.openlumind/mcp.json",
    revision: "sha256:rev1",
    servers: structuredClone(servers),
    disabled: structuredClone(disabled),
    document: doc === undefined ? undefined : structuredClone(doc),
    parseError: null,
    ...overrides,
  };
}

function makeToolHelpers(raw) {
  return {
    operationId: "op-a3-test",
    toolName: "mcp_server",
    call: { type: "mcp_server", ...raw },
    raw,
    workspaceRoot: "",
    resolvePath: (value) => value ?? null,
    ok(content, options = {}) {
      return {
        ok: true,
        status: "executed",
        attempted: true,
        mutated: Boolean(options.mutated),
        content,
        raw: options.raw,
      };
    },
    fail(code, message, options = {}) {
      return {
        ok: false,
        status: "failed",
        attempted: options.attempted !== false,
        mutated: false,
        content: message,
        failure: { code, message, attempted: options.attempted !== false },
        raw: options.raw,
      };
    },
  };
}

describe("A3: MCP 配置无损编辑", () => {
  test("upsert 仅修改目标字段，保留顶层未知字段、servers 键名、其他服务与目标未知元数据", () => {
    const initialDoc = {
      $schema: "https://example.com/mcp.schema.json",
      meta: { version: 2, owner: "lumind", nested: { keep: [1, 2, 3] } },
      servers: {
        alpha: {
          command: "node",
          args: ["alpha.js"],
          timeout: 30000,
          __openlumind: { approve: "ask", customFlag: true },
          extra: { retries: 3 },
        },
        beta: {
          command: "npx",
          args: ["-y", "--", "mcp-remote", "https://example.com/mcp"],
          vendorMeta: { tier: "gold", tags: ["remote", "keep"] },
        },
        malformedKeep: "not-an-object",
      },
      disabled: ["beta", "alpha"],
    };

    const raw = makeRawFromDocument(initialDoc);
    const mutation = upsertMcpConfigMutation(
      raw,
      {
        name: "alpha",
        transport: "stdio",
        command: "node",
        args: ["alpha-v2.js"],
        env: { API_TOKEN: "keychain:abc123" },
        cwd: "/work/alpha",
      },
      { previousName: "alpha" },
    );

    assert.ok(mutation.text);
    const saved = JSON.parse(mutation.text);
    // 保留 VS Code 键名与顶层未知字段
    assert.equal(saved.mcpServers, undefined);
    assert.equal(saved.$schema, initialDoc.$schema);
    assert.deepEqual(saved.meta, initialDoc.meta);
    // 保留其他服务（包括桥接型 stdio npx mcp-remote 与非对象条目）
    assert.deepEqual(saved.servers.beta, initialDoc.servers.beta);
    assert.equal(saved.servers.malformedKeep, "not-an-object");
    // 目标服务仅更新编辑字段，未知元数据完整保留
    assert.deepEqual(saved.servers.alpha.args, ["alpha-v2.js"]);
    assert.deepEqual(saved.servers.alpha.env, { API_TOKEN: "keychain:abc123" });
    assert.equal(saved.servers.alpha.cwd, "/work/alpha");
    assert.equal(saved.servers.alpha.timeout, 30000);
    assert.deepEqual(saved.servers.alpha.__openlumind, initialDoc.servers.alpha.__openlumind);
    assert.deepEqual(saved.servers.alpha.extra, initialDoc.servers.alpha.extra);
    // 启用后从 disabled 移除 alpha，但保留 beta
    assert.deepEqual(saved.disabled, ["beta"]);
  });

  test("setServerEnabled 与 remove 不改写任何未动服务，保留 disabled 原顺序与桥接配置", () => {
    const initialDoc = {
      customTop: { keep: true },
      servers: {
        bridged: {
          command: "npx",
          args: ["-y", "--", "mcp-remote", "https://example.com/sse"],
          timeout: 12000,
        },
        other: {
          type: "http",
          url: "https://other.example.com/mcp",
          headers: { Authorization: "keychain:tok" },
          notes: "keep-me",
        },
      },
      disabled: ["zeta", "other"],
    };

    const raw = makeRawFromDocument(initialDoc);
    const disabledMut = setMcpEnabledMutation(raw, "bridged", false);
    const afterDisable = JSON.parse(disabledMut.text);
    assert.deepEqual(afterDisable.customTop, initialDoc.customTop);
    assert.deepEqual(afterDisable.servers.bridged, initialDoc.servers.bridged);
    assert.deepEqual(afterDisable.servers.other, initialDoc.servers.other);
    assert.deepEqual(afterDisable.disabled, ["zeta", "other", "bridged"]);

    const enabledMut = setMcpEnabledMutation(
      makeRawFromDocument(afterDisable),
      "other",
      true,
    );
    const afterEnable = JSON.parse(enabledMut.text);
    assert.deepEqual(afterEnable.disabled, ["zeta", "bridged"]);
    assert.deepEqual(afterEnable.servers.bridged, initialDoc.servers.bridged);

    const removedMut = removeMcpConfigMutation(
      makeRawFromDocument(afterEnable),
      "other",
    );
    const afterRemove = JSON.parse(removedMut.text);
    assert.equal(afterRemove.servers.other, undefined);
    assert.deepEqual(afterRemove.servers.bridged, initialDoc.servers.bridged);
    assert.deepEqual(afterRemove.customTop, initialDoc.customTop);
    assert.deepEqual(afterRemove.disabled, ["zeta", "bridged"]);
  });

  test("非法结构 fail-closed：非对象 document、非对象 servers、非数组 disabled 拒绝覆盖", () => {
    const nonObjRaw = makeRawFromDocument(["not", "an", "object"]);
    assert.throws(
      () =>
        upsertMcpConfigMutation(nonObjRaw, {
          name: "a",
          transport: "stdio",
          command: "node",
        }),
      /顶层不是 JSON 对象/,
    );

    const badServersRaw = makeRawFromDocument({ mcpServers: 42 });
    assert.throws(
      () =>
        upsertMcpConfigMutation(badServersRaw, {
          name: "a",
          transport: "stdio",
          command: "node",
        }),
      /mcpServers 字段不是 JSON 对象/,
    );

    const badDisabledRaw = makeRawFromDocument({
      mcpServers: { a: { command: "node" } },
      disabled: { wrong: true },
    });
    assert.throws(
      () => setMcpEnabledMutation(badDisabledRaw, "a", false),
      /disabled 字段不是数组/,
    );
  });

  test("McpStore 并发 CAS 冲突重试后保留另一窗口新增的未知字段", async () => {
    let rev = 1;
    let diskDoc = {
      $schema: "https://example.com/s.json",
      mcpServers: {
        alpha: { command: "node", args: ["a.js"], timeout: 1000 },
        beta: { command: "node", args: ["b.js"], extra: { v: 1 } },
      },
      disabled: [],
    };
    let injected = false;
    const port = {
      async userConfig() {
        return makeRawFromDocument(diskDoc, { revision: `rev-${rev}` });
      },
      async saveUserConfig(args) {
        if (!injected) {
          injected = true;
          diskDoc = {
            ...diskDoc,
            concurrentNote: "from-window-b",
            mcpServers: {
              ...diskDoc.mcpServers,
              beta: { ...diskDoc.mcpServers.beta, extra: { v: 2 } },
            },
          };
          rev += 1;
          throw new Error(`MCP_CONFIG_CONFLICT: expected ${args.expectedRevision}, got rev-${rev}`);
        }
        if (args.expectedRevision !== `rev-${rev}`) {
          throw new Error("MCP_CONFIG_CONFLICT");
        }
        diskDoc = JSON.parse(args.text);
        rev += 1;
        return "/tmp/.openlumind/mcp.json";
      },
      async connectFull() {
        return { tools: [], resources: [], resourceTemplates: [], prompts: [], capabilities: {}, serverInfo: {} };
      },
      async status() {
        return false;
      },
      async disconnect() {},
      async rediscover() {
        return { tools: [], resources: [], resourceTemplates: [], prompts: [], capabilities: {}, serverInfo: {} };
      },
    };

    const store = new McpStore({ port });
    await store.loadConfig();
    const ok = await store.setServerEnabled("alpha", false);
    assert.equal(ok, true);
    assert.equal(diskDoc.concurrentNote, "from-window-b");
    assert.deepEqual(diskDoc.mcpServers.beta.extra, { v: 2 });
    assert.equal(diskDoc.mcpServers.alpha.timeout, 1000);
    assert.deepEqual(diskDoc.disabled, ["alpha"]);
    store.dispose();
  });

  test("Agent mcp_server 工具无损保留未知字段，切传输时清理互斥字段，非对象结构拒写", async () => {
    let diskDoc = {
      meta: { keep: 1 },
      servers: {
        svc: {
          command: "node",
          args: ["old.js"],
          cwd: "/tmp/old",
          timeout: 9000,
          __openlumind: { approve: "always", custom: "yes" },
        },
        untouched: { command: "python3", nested: { ok: true } },
      },
      disabled: ["other"],
    };
    const saves = [];
    const port = {
      async userConfig() {
        return makeRawFromDocument(diskDoc, { revision: "rev-1" });
      },
      async saveUserConfig(args) {
        saves.push(args);
        diskDoc = JSON.parse(args.text);
        return "/tmp/.openlumind/mcp.json";
      },
    };

    const receipt = await handleMcpServerConfigTool(
      port,
      makeToolHelpers({ action: "add", name: "svc", url: "https://svc.example.com/mcp" }),
    );
    assert.equal(receipt.ok, true);
    assert.equal(saves.length, 1);
    assert.deepEqual(diskDoc.meta, { keep: 1 });
    assert.equal(diskDoc.mcpServers, undefined);
    assert.deepEqual(diskDoc.servers.untouched, { command: "python3", nested: { ok: true } });
    assert.equal(diskDoc.servers.svc.url, "https://svc.example.com/mcp");
    assert.equal(diskDoc.servers.svc.command, undefined);
    assert.equal(diskDoc.servers.svc.args, undefined);
    assert.equal(diskDoc.servers.svc.cwd, undefined);
    assert.equal(diskDoc.servers.svc.timeout, 9000);
    assert.deepEqual(diskDoc.servers.svc.__openlumind, {
      custom: "yes",
      approve: "ask",
      addedBy: "agent",
    });
    assert.deepEqual(diskDoc.disabled, ["other"]);

    // 非对象文档必须拒绝写入
    const badSaves = [];
    const badPort = {
      async userConfig() {
        return makeRawFromDocument(["bad-root"], { revision: "rev-1" });
      },
      async saveUserConfig(args) {
        badSaves.push(args);
        return "/tmp/.openlumind/mcp.json";
      },
    };
    const blocked = await handleMcpServerConfigTool(
      badPort,
      makeToolHelpers({ action: "disable", name: "svc" }),
    );
    assert.equal(blocked.ok, false);
    assert.equal(blocked.failure?.code, "MCP_CONFIG_UNSUPPORTED_STRUCTURE");
    assert.equal(badSaves.length, 0);
  });
});

describe("A4: Replay 附件与工具调用完整性", () => {
  test("同组三条助手回复：保留较早两条同名不同内容附件、工具失败状态且不被锚点空 toolCalls 覆盖", async () => {
    const att1 = {
      id: "att-1",
      kind: "image",
      name: "report.png",
      mimeType: "image/png",
      sizeBytes: 111,
      dataUrl: "data:image/png;base64,AAAA1111",
    };
    const att2 = {
      id: "att-2",
      kind: "image",
      name: "report.png",
      mimeType: "image/png",
      sizeBytes: 222,
      dataUrl: "data:image/png;base64,BBBB2222",
    };
    const events = [
      { role: "system", content: "hidden-system" },
      { role: "user", content: "请排查", _ideMeta: { sentAt: 1000 } },
      {
        role: "assistant",
        content: "第一阶段图",
        attachments: [att1],
        tool_calls: [{ id: "tc-fail", function: { name: "run_cmd", arguments: '{"cmd":"false"}' } }],
      },
      { role: "tool", tool_call_id: "tc-fail", content: "command exited 1", error: "exit 1" },
      {
        role: "assistant",
        content: "第二阶段图",
        attachments: [att2],
        tool_calls: [{ id: "tc-ok", function: { name: "run_cmd", arguments: '{"cmd":"true"}' } }],
      },
      { role: "tool", tool_call_id: "tc-ok", content: "ok" },
      {
        role: "assistant",
        content: "总结完成",
        toolCalls: [],
        _ideMeta: { sentAt: 2000 },
      },
    ];

    const first = await replaySessionHistory(events);
    const second = await replaySessionHistory(events);
    assert.deepEqual(first, second, "回放必须幂等");
    assert.equal(first.length, 2);

    const reply = first[1];
    assert.equal(reply.role, "assistant");
    assert.deepEqual(reply.transcriptSeqs, [2, 4, 6]);
    assert.equal(reply.attachments?.length, 2);
    assert.deepEqual(reply.attachments, [att1, att2]);
    // 修改返回值不得污染原始事件
    reply.attachments[0].name = "mutated.png";
    assert.equal(events[2].attachments[0].name, "report.png");

    // 两个工具回执各自出现一次且保留失败状态
    assert.equal(reply.toolCalls.length, 2);
    assert.equal(reply.toolCalls[0].id, "tc-fail");
    assert.equal(reply.toolCalls[0].status, "failed");
    assert.equal(reply.toolCalls[0].output, "command exited 1");
    assert.equal(reply.toolCalls[1].id, "tc-ok");
    assert.equal(reply.toolCalls[1].status, "completed");
    assert.equal(reply.toolCalls[1].output, "ok");
    assert.equal(reply.error, "exit 1");
  });

  test("跨页恢复窗口同样保留窗口前较早助手消息附件，且不跨越受保护消息边界", async () => {
    const attEarlier = {
      id: "att-early",
      kind: "file",
      name: "diff.txt",
      mimeType: "text/plain",
      sizeBytes: 10,
      dataUrl: "data:text/plain;base64,MQ==",
    };
    const attProtected = {
      id: "att-plan",
      kind: "file",
      name: "plan.txt",
      mimeType: "text/plain",
      sizeBytes: 20,
      dataUrl: "data:text/plain;base64,Mg==",
    };
    const full = [
      { role: "user", content: "开始" },
      {
        role: "assistant",
        content: "受保护方案",
        attachments: [attProtected],
        _ideMeta: { planOffer: true },
        tool_calls: [{ id: "t0", function: { name: "plan", arguments: "{}" } }],
      },
      {
        role: "assistant",
        content: "步骤1",
        attachments: [attEarlier],
        tool_calls: [{ id: "t1", function: { name: "read", arguments: "{}" } }],
      },
      { role: "tool", tool_call_id: "t1", content: "content" },
      { role: "assistant", content: "完成" },
    ];

    // 仅请求 [3, 5) 窗口，replayEngine 需回拉到受保护消息后并保留 attEarlier，但不得合并 attProtected
    const recovered = await recoverTranscriptWindow({
      from: 3,
      to: 5,
      page: full.slice(3, 5),
      total: full.length,
      load: async (a, b) => full.slice(a, b),
    });
    const anchor = recovered.get(4)?.message;
    assert.ok(anchor);
    assert.deepEqual(anchor.attachments, [attEarlier]);

    const all = await replayTranscriptToMessages(full);
    assert.equal(all.length, 3);
    assert.deepEqual(all[1].attachments, [attProtected]);
    assert.deepEqual(all[2].attachments, [attEarlier]);
  });

  test("隐藏消息不泄漏附件，同名同 id 不同内容亦按顺序全部保留", async () => {
    const dupA = {
      id: "same-id",
      kind: "file",
      name: "same.txt",
      mimeType: "text/plain",
      sizeBytes: 3,
      dataUrl: "data:text/plain;base64,QUFB",
    };
    const dupB = {
      id: "same-id",
      kind: "file",
      name: "same.txt",
      mimeType: "text/plain",
      sizeBytes: 3,
      dataUrl: "data:text/plain;base64,QkJC",
    };
    const messages = await replaySessionHistory([
      { role: "user", content: "quiet", attachments: [dupA], _ideMeta: { notice: { quiet: true } } },
      { role: "assistant", content: "a", attachments: [dupA], tool_calls: [{ id: "x", function: { name: "t", arguments: "{}" } }] },
      { role: "tool", tool_call_id: "x", content: "ok" },
      { role: "assistant", content: "b", attachments: [dupB] },
    ]);
    assert.equal(messages.length, 1);
    assert.deepEqual(messages[0].attachments, [dupA, dupB]);
  });
});
