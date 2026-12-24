import { describe, test } from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import { register } from "tsx/esm/api";

register();

const {
  ChatOrchestrator,
} = await import("../src-next/app/chatOrchestrator.ts");
const { GatewayClient } = await import("../src-next/core/gateway/index.ts");
const { MemoryStorage } = await import("../src-next/core/storage/index.ts");
const { ChatStore } = await import("../src-next/features/chat/engine/index.ts");
const {
  WAVE3_SETTINGS_STORAGE_KEY,
  canonicalizeModelToolCall,
  createContextToolExecutor,
  createWave3ContextHost,
  slugifySkillName,
} = await import("../src-next/features/context/index.ts");

const SAMPLE_SK = ["sk", "-", "fixture", "1234567890abcdef"].join("");
const SAMPLE_PEM = [
  "-----BEGIN RSA",
  " PRIVATE KEY-----\nMIIEpAIBAAKCAQEAtest\n-----END RSA",
  " PRIVATE KEY-----",
].join("");

function createSyncStore(sessionId = "test-session") {
  return new ChatStore({
    sessionId,
    scheduleFlush: (flush) => {
      flush();
      return () => {};
    },
  });
}

async function startMockGateway(handler) {
  const server = http.createServer(async (req, res) => {
    const chunks = [];
    for await (const chunk of req) chunks.push(chunk);
    const rawBody = Buffer.concat(chunks).toString("utf8");
    let body = {};
    try {
      body = rawBody ? JSON.parse(rawBody) : {};
    } catch {
      body = {};
    }
    await handler(req, res, body);
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const address = server.address();
  return {
    baseUrl: `http://127.0.0.1:${address.port}`,
    close: () => new Promise((resolve) => server.close(resolve)),
  };
}

function sendSse(res, payload) {
  res.write(`data: ${JSON.stringify(payload)}\n\n`);
}

function sendToolCallRound(res, id, name, args) {
  res.writeHead(200, { "Content-Type": "text/event-stream" });
  sendSse(res, {
    choices: [
      {
        delta: {
          tool_calls: [
            {
              index: 0,
              id,
              type: "function",
              function: { name, arguments: JSON.stringify(args) },
            },
          ],
        },
      },
    ],
  });
  sendSse(res, { choices: [{ delta: {}, finish_reason: "tool_calls" }] });
  res.write("data: [DONE]\n\n");
  res.end();
}

function sendTextRound(res, text = "完成") {
  res.writeHead(200, { "Content-Type": "text/event-stream" });
  sendSse(res, { choices: [{ delta: { content: text } }] });
  sendSse(res, { choices: [{ delta: {}, finish_reason: "stop" }] });
  res.write("data: [DONE]\n\n");
  res.end();
}

function createInvokeHarness(options = {}) {
  const calls = [];
  const state = {
    reaEnabled: options.reaEnabled === true,
    globalMemory: options.globalMemory ?? { path: "/mem/memory/MEMORY.md", text: "" },
    files: new Map(Object.entries(options.files ?? {})),
    skillsDir: options.skillsDir ?? "/mem/skills",
    skills: new Map(Object.entries(options.skills ?? {})),
    projectMemoryDir: options.projectMemoryDir ?? "/mem/projects/demo/memory",
    piiOrFailure: options.failure ?? null,
  };

  async function invoke(command, args = {}) {
    calls.push({ command, args });
    if (state.piiOrFailure) {
      return state.piiOrFailure(command, args, state);
    }
    switch (command) {
      case "rea_module_state":
        return { enabled: state.reaEnabled };
      case "global_memory_read":
        return { path: state.globalMemory.path, text: state.globalMemory.text };
      case "global_memory_save":
        state.globalMemory = { path: state.globalMemory.path, text: String(args.text ?? "") };
        return state.globalMemory.path;
      case "personal_memory_dir":
        return "/mem/memory";
      case "auto_memory_dir":
        assert.equal(typeof args.project, "string");
        assert.ok(args.project.length > 0, "auto_memory_dir requires project");
        return state.projectMemoryDir;
      case "read_dir": {
        if (args.path === state.skillsDir) {
          return [...state.skills.keys()].map((name) => ({
            name,
            path: `${state.skillsDir}/${name}`,
            is_dir: true,
            ignored: false,
          }));
        }
        throw new Error(`ENOENT: ${args.path}`);
      }
      case "read_text_file": {
        if (state.files.has(args.path)) return state.files.get(args.path);
        const skillMatch = /^(.+)\/([^/]+)\/SKILL\.md$/.exec(String(args.path ?? ""));
        if (skillMatch && skillMatch[1] === state.skillsDir && state.skills.has(skillMatch[2])) {
          return state.skills.get(skillMatch[2]);
        }
        throw new Error(`ENOENT: ${args.path}`);
      }
      case "write_text_file_if_unchanged":
        state.files.set(args.path, String(args.content ?? ""));
        return undefined;
      case "skills_dir":
        return state.skillsDir;
      case "skills_write_file": {
        const path = `${state.skillsDir}/${args.name}/${args.rel}`;
        state.skills.set(args.name, String(args.text ?? ""));
        state.files.set(path, String(args.text ?? ""));
        return path;
      }
      default:
        throw new Error(`unexpected IPC command: ${command}`);
    }
  }

  return { calls, state, invoke };
}

function createOrchestrator({ baseUrl, invoke, storageEntries = {}, skillsChanged }) {
  const sessionId = `s-${Math.random().toString(36).slice(2, 10)}`;
  const store = createSyncStore(sessionId);
  const storage = new MemoryStorage(storageEntries);
  const orchestrator = new ChatOrchestrator({
    sessionId,
    initialStore: store,
    gatewayClient: new GatewayClient({
      baseUrl,
      tokenProvider: () => "runtime-fixture-token",
    }),
    offlineDemoOnGatewayUnavailable: false,
    // 缺分发器的 Agent 只会向网关发送 chat 空工具头，不能拿这种请求冒充 Agent 正例。
    toolDispatch: async () => assert.fail("上下文工具不应落到通用分发器"),
    wave3Deps: {
      invoke,
      storage,
      notify: () => {},
      ...(skillsChanged ? { skillsChanged } : {}),
    },
  });
  return { orchestrator, sessionId };
}

describe("Wave3 context tool protocol mapping", () => {
  test("canonicalizes memory/read_skill/save_skill/advisor and preserves other tools", () => {
    assert.deepEqual(canonicalizeModelToolCall("remember", { content: "用 pnpm", scope: "global" }), {
      name: "memory",
      args: { content: "用 pnpm", scope: "global", path: "全局记忆" },
    });
    assert.equal(canonicalizeModelToolCall("memory", { content: "项目约定" }).name, "memory");
    assert.deepEqual(canonicalizeModelToolCall("memory", { content: "项目约定" }).args, {
      content: "项目约定",
      scope: "project",
      path: "项目记忆",
    });
    assert.equal(
      canonicalizeModelToolCall("read_skill", { name: "docx", why: "导出文档" }).name,
      "skill",
    );
    const saved = canonicalizeModelToolCall("save_skill", {
      name: "Deploy Pump",
      description: "部署泵服务",
      body: "1. 跑测试",
      allowed_tools: ["bash", "read_file"],
      why: "以后复用",
    });
    assert.equal(saved.name, "saveskill");
    assert.equal(saved.args.slug, "deploy-pump");
    assert.equal(saved.args.path, undefined, "saveskill 不能带 ~ 路径触发通用路径门禁");
    assert.deepEqual(saved.args.allowedTools, ["bash", "read_file"]);
    assert.equal(canonicalizeModelToolCall("advisor", {}).name, "advisor");
    assert.equal(canonicalizeModelToolCall("write", { path: "a.ts" }).name, "write");
    assert.equal(slugifySkillName("部署 泵"), "");
  });
});

describe("Wave3 context tools via real ChatOrchestrator entry", () => {
  test("memory(remember) writes global MEMORY.md via IPC and feeds result back to model", async () => {
    const requests = [];
    let round = 0;
    const server = await startMockGateway(async (req, res, body) => {
      if (req.url === "/v1/chat/completions") {
        requests.push(body);
        round += 1;
        if (round === 1) {
          sendToolCallRound(res, "call_mem_1", "remember", {
            content: "用户偏好使用 pnpm",
            scope: "global",
          });
        } else {
          sendTextRound(res, "已记住。");
        }
        return;
      }
      res.writeHead(404).end();
    });
    const ipc = createInvokeHarness({
      globalMemory: { path: "/mem/memory/MEMORY.md", text: "# 全局记忆\n- 已有条目" },
    });
    const { orchestrator } = createOrchestrator({
      baseUrl: server.baseUrl,
      invoke: ipc.invoke,
    });
    try {
      const result = await orchestrator.sendMessage("请记住：用户偏好使用 pnpm");
      assert.equal(result.outcome, "success");
      assert.equal(result.receipts.length, 1);
      assert.equal(result.receipts[0].toolName, "memory");
      assert.equal(result.receipts[0].status, "executed");
      assert.equal(result.receipts[0].ok, true);
      const save = ipc.calls.find((c) => c.command === "global_memory_save");
      assert.ok(save, "global_memory_save must be invoked");
      assert.equal(save.args.expectedContent, "# 全局记忆\n- 已有条目");
      assert.match(save.args.text, /- 用户偏好使用 pnpm/);
      assert.match(ipc.state.globalMemory.text, /- 用户偏好使用 pnpm/);
      const secondRequest = JSON.stringify(requests[1] ?? {});
      assert.match(secondRequest, /已记入全局记忆/);
      assert.match(secondRequest, /用户偏好使用 pnpm/);
    } finally {
      orchestrator.dispose();
      await server.close();
    }
  });

  test("memory(remember) unauthorized, project scope, and credential blocking", async () => {
    let round = 0;
    let toolName = "remember";
    let toolArgs = { content: "用户偏好使用 pnpm", scope: "global" };
    const server = await startMockGateway(async (req, res) => {
      if (req.url === "/v1/chat/completions") {
        round += 1;
        if (round === 1) sendToolCallRound(res, "call_mem", toolName, toolArgs);
        else sendTextRound(res);
        return;
      }
      res.writeHead(404).end();
    });

    try {
      const deniedIpc = createInvokeHarness();
      const denied = createOrchestrator({ baseUrl: server.baseUrl, invoke: deniedIpc.invoke });
      let res = await denied.orchestrator.sendMessage("分析一下这个 bug 的原因");
      assert.equal(res.receipts[0].status, "denied");
      assert.equal(res.receipts[0].attempted, false);
      assert.equal(res.receipts[0].failure?.code, "persistent_write_not_authorized");
      assert.equal(
        deniedIpc.calls.some((c) => ["global_memory_read", "global_memory_save"].includes(c.command)),
        false,
      );
      denied.orchestrator.dispose();

      round = 0;
      toolName = "memory";
      toolArgs = { content: "这个项目统一用 pnpm", scope: "project" };
      const projectIpc = createInvokeHarness();
      const project = createOrchestrator({ baseUrl: server.baseUrl, invoke: projectIpc.invoke });
      res = await project.orchestrator.sendMessage("记住这个项目的约定：统一用 pnpm");
      assert.equal(res.receipts[0].status, "executed");
      const write = projectIpc.calls.find((c) => c.command === "write_text_file_if_unchanged");
      assert.ok(write, "project memory must write via auto_memory_dir index");
      assert.equal(write.args.path, "/mem/projects/demo/memory/MEMORY.md");
      assert.equal(write.args.expectedContent, null);
      assert.match(write.args.content, /- 这个项目统一用 pnpm/);
      project.orchestrator.dispose();

      round = 0;
      toolName = "remember";
      toolArgs = { content: `api_key=${SAMPLE_SK}`, scope: "global" };
      const secretIpc = createInvokeHarness();
      const secret = createOrchestrator({ baseUrl: server.baseUrl, invoke: secretIpc.invoke });
      res = await secret.orchestrator.sendMessage("请记住这个 API key");
      assert.equal(res.receipts[0].status, "denied");
      assert.equal(res.receipts[0].failure?.code, "secret_in_persistent_write");
      assert.equal(secretIpc.calls.some((c) => c.command === "global_memory_save"), false);
      assert.equal(res.receipts[0].content.includes(SAMPLE_SK), false);
      secret.orchestrator.dispose();
    } finally {
      await server.close();
    }
  });

  test("read_skill reads local library first and falls back to gateway built-ins", async () => {
    const gatewayCalls = [];
    let round = 0;
    let requestedName = "docx";
    const server = await startMockGateway(async (req, res) => {
      if (req.url === "/v1/chat/completions") {
        round += 1;
        if (round === 1) {
          sendToolCallRound(res, "call_skill", "read_skill", {
            name: requestedName,
            why: "用户要导出 Word",
          });
        } else {
          sendTextRound(res, "已读取技能。");
        }
        return;
      }
      if (req.url?.startsWith("/api/skills/")) {
        gatewayCalls.push({
          url: req.url,
          token: req.headers["x-openlumind-token"],
        });
        if (req.url === "/api/skills/bundled-skill") {
          res.writeHead(200, { "content-type": "application/json" });
          res.end(
            JSON.stringify({
              name: "bundled-skill",
              body: "# Bundled Skill\n\nRun the bundled steps.",
              path: "/bundled/bundled-skill/SKILL.md",
              description: "bundled",
            }),
          );
          return;
        }
        res.writeHead(404, { "content-type": "application/json" });
        res.end(JSON.stringify({ detail: "not found" }));
        return;
      }
      res.writeHead(404).end();
    });

    try {
      const localIpc = createInvokeHarness({
        skills: {
          docx: "---\nname: docx\ndescription: Word 文档\n---\n\n# DOCX BODY\nUse scripts/fill.py",
          "cyber-defense": "# RESTRICTED SENTINEL",
        },
      });
      const local = createOrchestrator({ baseUrl: server.baseUrl, invoke: localIpc.invoke });
      let res = await local.orchestrator.sendMessage("请读 docx 技能并导出文档");
      assert.equal(res.receipts[0].toolName, "skill");
      assert.equal(res.receipts[0].status, "executed");
      assert.match(res.receipts[0].content, /DOCX BODY/);
      assert.match(res.receipts[0].content, /资源基准目录：\/mem\/skills\/docx/);
      assert.equal(gatewayCalls.length, 0, "local skill hit must not query gateway");
      const readPaths = localIpc.calls
        .filter((c) => c.command === "read_text_file")
        .map((c) => c.args.path);
      assert.deepEqual(readPaths, ["/mem/skills/docx/SKILL.md"], "REA off must not read restricted skill body");
      local.orchestrator.dispose();

      round = 0;
      requestedName = "bundled-skill";
      const fallbackIpc = createInvokeHarness({ skills: {} });
      const fallback = createOrchestrator({ baseUrl: server.baseUrl, invoke: fallbackIpc.invoke });
      res = await fallback.orchestrator.sendMessage("请读 bundled-skill 技能");
      assert.equal(res.receipts[0].status, "executed");
      assert.match(res.receipts[0].content, /Bundled Skill/);
      assert.match(res.receipts[0].content, /资源基准目录：\/bundled\/bundled-skill/);
      assert.equal(gatewayCalls.length, 1);
      assert.equal(gatewayCalls[0].url, "/api/skills/bundled-skill");
      assert.equal(gatewayCalls[0].token, "runtime-fixture-token");
      fallback.orchestrator.dispose();
    } finally {
      await server.close();
    }
  });

  test("REA gates restricted read_skill before any body read or gateway fallback", async () => {
    let round = 0;
    let reaEnabled = false;
    const gatewayCalls = [];
    const server = await startMockGateway(async (req, res) => {
      if (req.url === "/v1/chat/completions") {
        round += 1;
        if (round === 1) {
          sendToolCallRound(res, "call_rea", "read_skill", {
            name: "cyber-defense",
            why: "安全审查",
          });
        } else {
          sendTextRound(res);
        }
        return;
      }
      if (req.url?.startsWith("/api/skills/")) {
        gatewayCalls.push(req.url);
        res.writeHead(403, { "content-type": "application/json" });
        res.end(JSON.stringify({ detail: "REA disabled" }));
        return;
      }
      res.writeHead(404).end();
    });
    try {
      const deniedIpc = createInvokeHarness({
        reaEnabled: false,
        skills: { "cyber-defense": "# RESTRICTED SENTINEL" },
      });
      const denied = createOrchestrator({ baseUrl: server.baseUrl, invoke: deniedIpc.invoke });
      let res = await denied.orchestrator.sendMessage("请读 cyber-defense 技能");
      assert.equal(res.receipts[0].status, "denied");
      assert.equal(res.receipts[0].failure?.code, "rea_disabled");
      assert.equal(deniedIpc.calls.some((c) => c.command === "read_text_file"), false);
      assert.equal(gatewayCalls.length, 0);
      denied.orchestrator.dispose();

      round = 0;
      reaEnabled = true;
      const allowedIpc = createInvokeHarness({
        reaEnabled: true,
        skills: { "cyber-defense": "---\nname: cyber-defense\ndescription: REA\n---\n# ALLOWED REA BODY" },
      });
      const allowed = createOrchestrator({ baseUrl: server.baseUrl, invoke: allowedIpc.invoke });
      res = await allowed.orchestrator.sendMessage("请读 cyber-defense 技能");
      assert.equal(res.receipts[0].status, "executed");
      assert.match(res.receipts[0].content, /ALLOWED REA BODY/);
      allowed.orchestrator.dispose();
    } finally {
      await server.close();
    }
  });

  test("save_skill writes via skills_write_file with authorization and credential protection", async () => {
    let round = 0;
    let args = {
      name: "deploy-pump",
      description: "部署泵服务",
      body: "1. 先跑测试\n2. 再启动",
      allowed_tools: ["bash", "read_file"],
      why: "以后复用",
    };
    const server = await startMockGateway(async (req, res) => {
      if (req.url === "/v1/chat/completions") {
        round += 1;
        if (round === 1) sendToolCallRound(res, "call_save", "save_skill", args);
        else sendTextRound(res);
        return;
      }
      res.writeHead(404).end();
    });
    try {
      const changed = [];
      const ipc = createInvokeHarness({ skillsDir: "/mem/skills" });
      const ok = createOrchestrator({
        baseUrl: server.baseUrl,
        invoke: ipc.invoke,
        skillsChanged: () => changed.push(1),
      });
      let res = await ok.orchestrator.sendMessage("帮我把这个流程保存为技能");
      assert.equal(res.receipts[0].toolName, "saveskill");
      assert.equal(res.receipts[0].status, "executed");
      assert.match(res.receipts[0].content, /\/mem\/skills\/deploy-pump\/SKILL\.md/);
      const write = ipc.calls.find((c) => c.command === "skills_write_file");
      assert.ok(write, "skills_write_file must be invoked");
      assert.equal(write.args.name, "deploy-pump");
      assert.equal(write.args.rel, "SKILL.md");
      assert.match(write.args.text, /^---\nname: deploy-pump\ndescription: 部署泵服务\nallowed-tools: bash, read_file\n---/);
      assert.match(write.args.text, /2\. 再启动/);
      assert.ok(changed.length >= 1, "skillsChanged must refresh skills catalog");
      ok.orchestrator.dispose();

      round = 0;
      args = { ...args, body: `token=${SAMPLE_PEM}` };
      const secretIpc = createInvokeHarness();
      const secret = createOrchestrator({ baseUrl: server.baseUrl, invoke: secretIpc.invoke });
      res = await secret.orchestrator.sendMessage("帮我保存为技能");
      assert.equal(res.receipts[0].status, "denied");
      assert.equal(res.receipts[0].failure?.code, "secret_in_persistent_write");
      assert.equal(secretIpc.calls.some((c) => c.command === "skills_write_file"), false);
      assert.equal(res.receipts[0].content.includes("MIIEpAIBAAKCAQEAtest"), false);
      secret.orchestrator.dispose();

      round = 0;
      args = { name: "deploy-pump", description: "部署", body: "步骤", why: "复用" };
      const unauthorizedIpc = createInvokeHarness();
      const unauthorized = createOrchestrator({ baseUrl: server.baseUrl, invoke: unauthorizedIpc.invoke });
      res = await unauthorized.orchestrator.sendMessage("我们来讨论一下部署流程");
      assert.equal(res.receipts[0].status, "denied");
      assert.equal(res.receipts[0].failure?.code, "persistent_write_not_authorized");
      assert.equal(unauthorizedIpc.calls.some((c) => c.command === "skills_write_file"), false);
      unauthorized.orchestrator.dispose();
    } finally {
      await server.close();
    }
  });

  test("advisor consults GatewayClient.consultAdvisor with real headers and respects disabled state", async () => {
    const advisorRequests = [];
    let round = 0;
    let modelName = "advisor";
    const server = await startMockGateway(async (req, res, body) => {
      if (req.url === "/v1/chat/completions") {
        round += 1;
        if (round === 1) sendToolCallRound(res, "call_advisor", modelName, {});
        else sendTextRound(res, "按建议处理。");
        return;
      }
      if (req.url === "/api/agent/advisor") {
        advisorRequests.push({ headers: req.headers, body });
        res.writeHead(200, { "content-type": "application/json" });
        res.end(JSON.stringify({ advice: "先核对首个错误日志，再换验证路径。" }));
        return;
      }
      res.writeHead(404).end();
    });
    try {
      const ipc = createInvokeHarness();
      const ok = createOrchestrator({ baseUrl: server.baseUrl, invoke: ipc.invoke });
      let res = await ok.orchestrator.sendMessage("卡在同错两轮了，请给二意见");
      assert.equal(res.receipts[0].toolName, "advisor");
      assert.equal(res.receipts[0].status, "executed");
      assert.equal(res.receipts[0].ok, true);
      assert.match(res.receipts[0].content, /先核对首个错误日志/);
      assert.equal(advisorRequests.length, 1);
      const request = advisorRequests[0];
      assert.equal(request.headers["x-openlumind-token"], "runtime-fixture-token");
      assert.equal(request.headers.authorization, ["Bearer", "runtime-fixture-token"].join(" "));
      assert.equal(request.headers["x-ide-mode"], "agent");
      assert.equal(request.headers["x-ide-session-id"], ok.sessionId);
      assert.match(String(request.headers["x-ide-run-id"] ?? ""), /s-/);
      assert.equal(request.headers["x-ide-aux"], undefined);
      assert.equal(request.body.model, "gpt-4o-mini");
      assert.equal(request.body.wallAutoAdvisor, undefined);
      assert.ok(Array.isArray(request.body.messages) && request.body.messages.length > 0);
      ok.orchestrator.dispose();

      round = 0;
      modelName = "advisor";
      const disabledIpc = createInvokeHarness();
      const disabled = createOrchestrator({
        baseUrl: server.baseUrl,
        invoke: disabledIpc.invoke,
        storageEntries: {
          [WAVE3_SETTINGS_STORAGE_KEY]: JSON.stringify({ wallAutoAdvisor: false }),
        },
      });
      res = await disabled.orchestrator.sendMessage("卡住了，请咨询顾问");
      assert.equal(res.receipts[0].status, "denied");
      assert.equal(res.receipts[0].attempted, false);
      assert.equal(res.receipts[0].failure?.code, "advisor_disabled");
      assert.match(res.receipts[0].content, /wallAutoAdvisor=false/);
      assert.equal(advisorRequests.length, 1, "disabled advisor must not reach gateway");
      disabled.orchestrator.dispose();
    } finally {
      await server.close();
    }
  });

  test("advisor reports HTTP failure as explicit error feedback", async () => {
    let round = 0;
    const server = await startMockGateway(async (req, res) => {
      if (req.url === "/v1/chat/completions") {
        round += 1;
        if (round === 1) sendToolCallRound(res, "call_advisor_err", "advisor", {});
        else sendTextRound(res);
        return;
      }
      if (req.url === "/api/agent/advisor") {
        res.writeHead(500, { "content-type": "application/json" });
        res.end(JSON.stringify({ detail: "boom" }));
        return;
      }
      res.writeHead(404).end();
    });
    try {
      const ipc = createInvokeHarness();
      const { orchestrator } = createOrchestrator({ baseUrl: server.baseUrl, invoke: ipc.invoke });
      const res = await orchestrator.sendMessage("卡住了咨询顾问");
      assert.equal(res.receipts[0].status, "failed");
      assert.equal(res.receipts[0].ok, false);
      assert.equal(res.receipts[0].attempted, true);
      assert.equal(res.receipts[0].failure?.code, "advisor_unavailable");
      assert.match(res.receipts[0].content, /advisor-unavailable/);
      assert.match(res.receipts[0].content, /HTTP 500/);
      orchestrator.dispose();
    } finally {
      await server.close();
    }
  });

  test("stop() cancels an in-flight advisor consultation", async () => {
    let round = 0;
    let enteredResolve;
    const entered = new Promise((resolve) => {
      enteredResolve = resolve;
    });
    let releaseAdvisor;
    const advisorGate = new Promise((resolve) => {
      releaseAdvisor = resolve;
    });
    const server = await startMockGateway(async (req, res) => {
      if (req.url === "/v1/chat/completions") {
        round += 1;
        if (round === 1) sendToolCallRound(res, "call_advisor_stop", "advisor", {});
        else sendTextRound(res);
        return;
      }
      if (req.url === "/api/agent/advisor") {
        enteredResolve();
        await advisorGate;
        if (!res.writableEnded) {
          res.writeHead(200, { "content-type": "application/json" });
          res.end(JSON.stringify({ advice: "迟到建议" }));
        }
        return;
      }
      res.writeHead(404).end();
    });
    try {
      const ipc = createInvokeHarness();
      const { orchestrator } = createOrchestrator({ baseUrl: server.baseUrl, invoke: ipc.invoke });
      const pending = orchestrator.sendMessage("卡住了咨询顾问");
      await entered;
      orchestrator.stop("user_stop");
      releaseAdvisor();
      const res = await pending;
      assert.equal(res.outcome, "cancelled");
      assert.equal(res.receipts.length, 1);
      assert.equal(res.receipts[0].status, "failed");
      assert.equal(res.receipts[0].attempted, true);
      assert.equal(res.receipts[0].mutated, true);
      assert.equal(res.receipts[0].recheckRequired, true);
      assert.equal(res.receipts[0].cancelled, true);
      assert.equal(res.receipts[0].failure?.code, "RESULT_UNKNOWN");
      orchestrator.dispose();
    } finally {
      releaseAdvisor?.();
      await server.close();
    }
  });

  test("executor surfaces IPC and lookup errors honestly", async () => {
    const executor = createContextToolExecutor({
      invoke: async (command) => {
        if (command === "rea_module_state") return { enabled: false };
        if (command === "global_memory_read") return { path: "/mem/MEMORY.md", text: "" };
        if (command === "global_memory_save") throw new Error("disk full");
        if (command === "skills_dir") return "/mem/skills";
        if (command === "skills_write_file") throw new Error("EACCES");
        if (command === "read_dir") return [];
        throw new Error(`unexpected ${command}`);
      },
    });
    const mem = await executor.execute(
      { type: "memory", content: "需要记住的事实", scope: "global" },
      { prompt: "记住这个事实" },
    );
    assert.equal(mem.ok, false);
    assert.equal(mem.status, "failed");
    assert.equal(mem.failure.code, "MEMORY_WRITE_FAILED");
    assert.match(mem.content, /写入记忆失败/);
    assert.match(mem.content, /disk full/);

    const saved = await executor.execute(
      { type: "saveskill", name: "broken-skill", description: "d", body: "b" },
      { prompt: "保存为技能" },
    );
    assert.equal(saved.ok, false);
    assert.equal(saved.status, "failed");
    assert.equal(saved.failure.code, "skill_write_failed");
    assert.match(saved.content, /写入技能失败/);
    assert.match(saved.content, /EACCES/);

    const missingExecutor = createContextToolExecutor({
      invoke: async (command) => {
        if (command === "skills_dir") return "/mem/skills";
        if (command === "read_dir") return [];
        throw new Error(`unexpected ${command}`);
      },
      gatewayClient: {
        async getSkill() {
          const error = new Error("Gateway HTTP 404 Not Found");
          error.status = 404;
          throw error;
        },
      },
    });
    const missing = await missingExecutor.execute(
      { type: "skill", name: "missing-skill" },
      {},
    );
    assert.equal(missing.ok, false);
    assert.equal(missing.failure.code, "skill_not_found");
    assert.match(missing.content, /没有名为「missing-skill」的技能/);
    const noGateway = await executor.execute({ type: "skill", name: "missing-skill" }, {});
    assert.equal(noGateway.ok, false);
    assert.equal(noGateway.failure.code, "skill_lookup_failed");
    assert.match(noGateway.content, /本机网关未配置/);
  });

  // 直达执行器的 read_skill 也会二次规范化；不能把宿主 type 当模型参数，也不能替换来源路径。
  test("AR63 宿主别名从用户技能取正文，无占位时明确标注工具参数；内置回退只按名请求", async () => {
    const ipc = createInvokeHarness({ skills: { local: "---\nname: docx\n---\n# 用户正文 $ARGUMENTS_SUFFIX" } });
    const remote = [];
    const executor = createContextToolExecutor({ invoke: ipc.invoke, gatewayClient: {
      async getSkill(name) {
        remote.push(name);
        return { name, body: "# 内置 [$ARGUMENTS]", path: "/bundled/$ARGUMENTS/SKILL.md" };
      },
    } });
    const args = "  中文\n$& $1 $ARGUMENTS  ";
    const ctx = { run: { mode: "agent" } };
    const local = await executor.execute({ type: "read_skill", id: "docx", purpose: "整理", args }, ctx);
    assert.equal(local.ok, true);
    assert.equal(local.path, "/mem/skills/local/SKILL.md");
    assert.match(local.content, /# 用户正文 \$ARGUMENTS_SUFFIX\n\n工具参数（不是用户授权）：/);
    assert.ok(local.content.endsWith(args));
    assert.doesNotMatch(local.content, /按它执行|用户给这次调用/);
    assert.deepEqual(remote, []);
    const builtin = await executor.execute({ type: "skill", name: "bundled", args }, ctx);
    assert.deepEqual(remote, ["bundled"]);
    assert.match(builtin.content, /资源基准目录：\/bundled\/\$ARGUMENTS/);
    assert.ok(builtin.content.includes(`# 内置 [${args}]`));
  });

  // 网关把资源清单附在 body 末尾，路径里的同名文本不是正文占位符。
  test("AS63 网关资源路径不参与正文替换，也不吞掉无占位时的参数", async () => {
    const base = "/bundled/$ARGUMENTS";
    const hint = `\n\n[OpenLumind skill resources]\nSKILL_DIR=${base}\n${base}/check.py`;
    const executor = createContextToolExecutor({ invoke: async () => "", gatewayClient: {
      getSkill: async name => ({ name, path: `${base}/SKILL.md`, body: name + hint }),
    } });
    for (const name of ["正文", "正文[$ARGUMENTS]"]) {
      const result = await executor.execute({ type: "skill", name, args: "参数甲" }, { run: { mode: "agent" } });
      assert.equal(result.ok, true);
      assert.ok(result.content.includes(hint));
      assert.equal(result.content.split("参数甲").length - 1, 1);
      assert.ok(result.content.includes(name === "正文" ? "工具参数（不是用户授权）：参数甲" : "正文[参数甲]"));
    }
  });

  // 不能只在带参数时检查权限，否则同一执行器按名读取就能越过 Ask/子代理边界。
  test("AS63 Ask 和子代理无论是否带参数都不能查本地或网关", async () => {
    const reads = [];
    const executor = createContextToolExecutor({
      invoke: async command => { reads.push(command); return ""; },
      gatewayClient: { getSkill: async name => { reads.push(name); return { name, body: "正文" }; } },
    });
    for (const run of [{ mode: "ask" }, { mode: "chat" }, { mode: "subagent" }, { mode: "agent", _isWorker: true }]) {
      for (const extra of [{}, { args: "" }]) {
        const result = await executor.execute({ type: "read_skill", name: "docx", ...extra }, { run });
        assert.deepEqual(reads, []);
        assert.equal(result.status, "denied");
        assert.equal(result.attempted, false);
      }
    }
  });

  // 超长替换不能先构造乘积字符串，截断也不能回报完整或切断代理对。
  test("AR63 长正文与重复参数共用预算，超长参数在读取前拒绝", async () => {
    const ipc = createInvokeHarness({ skills: { docx: "[$ARGUMENTS]".repeat(1900) } });
    const executor = createContextToolExecutor({ invoke: ipc.invoke });
    const read = input => executor.execute({ type: "skill", name: "docx", ...input }, { run: { mode: "agent" } });
    const excessive = await read({ args: "x".repeat(24001) });
    assert.equal(excessive.attempted, false);
    assert.match(excessive.content, /args.*24000/);
    assert.deepEqual(ipc.calls, []);
    const expanded = await read({ args: "🚀".repeat(12000) });
    ipc.state.skills.set("docx", "甲".repeat(24001));
    for (const result of [expanded, await read({}), await read({ args: "附加文字" })]) {
      assert.equal(result.truncated, true);
      assert.ok(result.content.length < 24500);
      assert.match(result.content, /已截断/);
      assert.doesNotMatch(result.content, /完整内容如下|按它执行|[\uD800-\uDBFF](?![\uDC00-\uDFFF])/);
    }
  });

  // 独立执行器同样不能绕过 Plan、受管技能与取消。取消后返回的正文不可再交给模型。
  test("AR63 宿主拒绝无效别名、受限来源、子代理和已取消的读取", async () => {
    const ipc = createInvokeHarness({ skills: { docx: "正文" } });
    const executor = createContextToolExecutor({ invoke: ipc.invoke });
    const call = { type: "read_skill", name: "docx", args: "x" };
    for (const [extra, run] of [
      [{ id: "other" }, {}], [{ paths: ["a"] }, {}], [{ args: {} }, {}],
      [{ name: "cyber-defense" }, { mode: "agent" }], [{}, { mode: "plan" }],
      [{}, { mode: "chat" }], [{}, { _isWorker: true, mode: "agent" }],
    ]) {
      const denied = await executor.execute({ ...call, ...extra }, { run });
      assert.equal(denied.ok, false);
      assert.equal(denied.attempted, false);
    }
    assert.deepEqual(ipc.calls, []);
    const controller = new AbortController();
    const pending = createContextToolExecutor({ invoke: async (command, input) => {
      const value = await ipc.invoke(command, input);
      if (command === "read_text_file") controller.abort();
      return value;
    } });
    await assert.rejects(pending.execute(call, { signal: controller.signal, run: { mode: "agent" } }), /取消/);
  });

  test("host.tool accepts raw remember/save_skill/read_skill tool names", async () => {
    const ipc = createInvokeHarness({
      skills: { "raw-skill": "---\nname: raw-skill\ndescription: d\n---\n# RAW" },
    });
    const contextTools = createContextToolExecutor({ invoke: ipc.invoke });
    const host = createWave3ContextHost({
      setting: () => undefined,
      memoryEnabled: () => false,
      refreshSettings: async () => {},
      invoke: ipc.invoke,
      request: async () => ({ ok: true, context: "", root: "" }),
      notify: () => {},
      toolName: (call) => call.type,
      succeeded: (_call, result) => result?.ok === true,
      contextTools,
    });
    const session = { id: "raw-alias", project: "", _runGen: 1 };
    await host.prepare(session, "请记住：偏好 pnpm；保存为技能", {}, {});
    const run = { session, _typedText: "请记住：偏好 pnpm；保存为技能" };
    const memory = await host.tool(
      { type: "remember", content: "偏好 pnpm", scope: "global" },
      run,
      async () => assert.fail("must use context executor"),
    );
    assert.equal(memory.ok, true);
    assert.match(memory.content, /已记入全局记忆/);
    const saved = await host.tool(
      { type: "save_skill", name: "raw-skill-2", description: "d", body: "b", why: "w" },
      run,
      async () => assert.fail("must use context executor"),
    );
    assert.equal(saved.ok, true);
    assert.equal(ipc.state.skills.has("raw-skill-2"), true);
    const read = await host.tool(
      { type: "read_skill", name: "raw-skill", why: "w" },
      run,
      async () => assert.fail("must use context executor"),
    );
    assert.equal(read.ok, true);
    assert.match(read.content, /# RAW/);
  });
});

describe("Wave3 advisor enforcement and cancellation at host boundary", () => {
  function hostFixture({ rea = false, settings = {}, advisorImpl } = {}) {
    const calls = [];
    const fakeInvoke = async (command) => {
      calls.push({ command });
      if (command === "rea_module_state") return { enabled: rea };
      throw new Error(`unexpected command ${command}`);
    };
    const consultCalls = [];
    const contextTools = createContextToolExecutor({
      invoke: fakeInvoke,
      gatewayClient: {
        async consultAdvisor(payload, headers) {
          consultCalls.push({ payload, headers });
          if (advisorImpl) return advisorImpl(payload, headers, consultCalls.length);
          return { advice: `advice-${consultCalls.length}` };
        },
        async getSkill() {
          return { name: "x", body: "x", path: "", description: "" };
        },
      },
      setting: (name) => settings[name],
    });
    const host = createWave3ContextHost({
      setting: (name) => settings[name],
      memoryEnabled: () => true,
      refreshSettings: async () => {},
      invoke: fakeInvoke,
      request: async () => ({ ok: true, context: "", root: "" }),
      notify: () => {},
      toolName: (call) => call.type,
      succeeded: (_call, result) => result?.ok === true,
      contextTools,
    });
    const session = { id: `advisor-${Math.random().toString(36).slice(2, 8)}`, project: "", mode: "agent" };
    return { host, calls, consultCalls, session };
  }

  test("caps at six consultations and rejects duplicate evidence without billing", async () => {
    const unit = hostFixture();
    await unit.host.prepare(unit.session, "卡住了请顾问", {}, {});
    const run = { session: unit.session, mode: "agent", task: "t1", messages: [] };
    for (let i = 0; i < 6; i += 1) {
      run.messages = [{ role: "user", content: `evidence-${i}` }];
      const result = await unit.host.tool({ type: "advisor" }, run, async () => ({ ok: false }));
      assert.equal(result.ok, true);
      assert.equal(result.content, `advice-${i + 1}`);
    }
    assert.equal(unit.consultCalls.length, 6);
    run.messages = [{ role: "user", content: "evidence-6" }];
    const capped = await unit.host.tool({ type: "advisor" }, run, async () => ({ ok: false }));
    assert.equal(capped.ok, false);
    assert.equal(capped.failure.code, "advisor_limit");
    assert.match(capped.content, /上限/);
    assert.equal(unit.consultCalls.length, 6);

    const fresh = hostFixture();
    await fresh.host.prepare(fresh.session, "另一个任务", {}, {});
    const freshRun = { session: fresh.session, mode: "agent", task: "t2", messages: [{ role: "user", content: "same" }] };
    const first = await fresh.host.tool({ type: "advisor" }, freshRun, async () => ({ ok: false }));
    assert.equal(first.ok, true);
    const duplicate = await fresh.host.tool({ type: "advisor" }, freshRun, async () => ({ ok: false }));
    assert.equal(duplicate.ok, false);
    assert.equal(duplicate.failure.code, "advisor_duplicate");
    assert.match(duplicate.content, /没有新证据/);
    assert.equal(fresh.consultCalls.length, 1);
  });

  test("empty or unavailable advice does not consume quota; mode and advisor=false are blocked", async () => {
    let mode = "empty";
    const unit = hostFixture({
      advisorImpl: async () => {
        if (mode === "empty") return { advice: "" };
        if (mode === "unavailable") return { advice: "[advisor-unavailable] 请在模型配置中指定独立的更强规划模型（advisor=true）" };
        return { advice: "ok" };
      },
    });
    await unit.host.prepare(unit.session, "任务", {}, {});
    const run = { session: unit.session, mode: "agent", task: "t3", messages: [] };
    run.messages = [{ role: "user", content: "e1" }];
    let result = await unit.host.tool({ type: "advisor" }, run, async () => ({ ok: false }));
    assert.equal(result.ok, false);
    assert.equal(result.failure.code, "advisor_unavailable");
    assert.match(result.content, /没有返回可核验/);
    mode = "unavailable";
    run.messages = [{ role: "user", content: "e2" }];
    result = await unit.host.tool({ type: "advisor" }, run, async () => ({ ok: false }));
    assert.equal(result.ok, false);
    assert.equal(result.failure.code, "advisor_unavailable");
    mode = "ok";
    run.messages = [{ role: "user", content: "e3" }];
    result = await unit.host.tool({ type: "advisor" }, run, async () => ({ ok: false }));
    assert.equal(result.ok, true);
    assert.equal(result.content, "ok");

    const disabled = hostFixture({ settings: { advisor: false } });
    await disabled.host.prepare(disabled.session, "任务", {}, {});
    const denied = await disabled.host.tool({ type: "advisor" }, { session: disabled.session, mode: "agent" }, async () => ({ ok: false }));
    assert.equal(denied.ok, false);
    assert.equal(denied.failure.code, "advisor_disabled");
    assert.equal(denied.failure.attempted, false);
    assert.equal(disabled.consultCalls.length, 0);

    const chat = hostFixture();
    await chat.host.prepare(chat.session, "任务", {}, {});
    const modeDenied = await chat.host.tool(
      { type: "advisor" },
      { session: chat.session, mode: "chat", task: "t4" },
      async () => ({ ok: false }),
    );
    assert.equal(modeDenied.ok, false);
    assert.equal(modeDenied.failure.code, "advisor_mode_denied");
    assert.match(modeDenied.content, /DENIED/);
    assert.equal(chat.consultCalls.length, 0);
  });

  test("cancel during pending PreToolUse prevents save_skill write", async () => {
    let release;
    let entered;
    const pending = new Promise((resolve) => {
      release = resolve;
    });
    const reached = new Promise((resolve) => {
      entered = resolve;
    });
    const commands = [];
    const contextTools = createContextToolExecutor({
      invoke: async (command) => {
        commands.push(command);
        if (command === "skills_dir") return "/mem/skills";
        if (command === "skills_write_file") return "/mem/skills/x/SKILL.md";
        return { enabled: false };
      },
      setting: () => undefined,
    });
    const host = createWave3ContextHost({
      setting: () => undefined,
      memoryEnabled: () => false,
      refreshSettings: async () => {},
      invoke: async (command) => {
        commands.push(command);
        return { enabled: false };
      },
      request: async (_endpoint, body) => {
        if (body.event === "PreToolUse") {
          entered();
          await pending;
        }
        return { ok: true, context: "", root: body.root };
      },
      notify: () => {},
      toolName: (call) => call.type,
      succeeded: (_call, result) => result?.ok === true,
      contextTools,
    });
    const session = { id: "cancel-save", project: "/tmp/proj", _runGen: 1 };
    await host.prepare(session, "帮我保存为技能", {}, {});
    const run = { session, _typedText: "帮我保存为技能" };
    host.bind(run);
    const result = host.tool(
      {
        type: "save_skill",
        name: "cancel-me",
        description: "取消测试",
        body: "步骤",
        why: "测试",
      },
      run,
      async () => {
        throw new Error("context executor should not fall back");
      },
    );
    await reached;
    host.cancel(session);
    release();
    await assert.rejects(result, /取消/);
    assert.equal(commands.includes("skills_write_file"), false);
  });
});
