import { execFileSync } from "node:child_process";
import { register } from "tsx/esm/api";

register();
const { ChatOrchestrator } = await import("../../src-next/app/chatOrchestrator.ts");
const { createDesktopAgent } = await import("../../src-next/app/desktopAgent.ts");
const { GatewayClient } = await import("../../src-next/core/gateway/index.ts");
const { MemoryStorage } = await import("../../src-next/core/storage/index.ts");

// 使用真实的 GatewayClient 序列化与 SSE 解析、编排器、安全门禁、桌面分发和子代理；
// 只在 fetch 与文件 IPC 边界截断，不读真实工作区，也不发模型请求。
export function session(t, turns, text, options = {}) {
  const root = options.root ?? "/ws/fixture";
  const requests = [], reads = [], writes = [], prompts = [];
  const gatewayClient = new GatewayClient({
    baseUrl: "http://127.0.0.1:1",
    fetch: async (url, init) => {
      if (new URL(url).pathname !== "/v1/chat/completions") return Response.json({});
      const body = JSON.parse(init.body);
      requests.push({ body, headers: init.headers });
      const next = turns.shift();
      const calls = typeof next === "function" ? next(body.messages) : next;
      const delta = calls?.length ? { tool_calls: calls.map(([id, name, args], index) => ({
        index, id, type: "function", function: { name, arguments: JSON.stringify(args) },
      })) } : { content: "完成" };
      const event = { choices: [{ index: 0, delta, finish_reason: calls?.length ? "tool_calls" : "stop" }] };
      return new Response(`data: ${JSON.stringify(event)}\n\ndata: [DONE]\n\n`, {
        headers: { "Content-Type": "text/event-stream" },
      });
    },
  });
  const shared = {
    gatewayClient,
    readSecuritySettings: () => ({ defaultApprovalMode: "strict", blockDangerousCommands: true }),
    requestApproval: async (call) => { prompts.push(call); return options.approve?.(chat) ?? false; },
  };
  const { desktopToolDispatch, subagentRunner } = createDesktopAgent({
    ...shared, getWorkspaceRoot: () => root, resolveModel: () => "fixture",
    ipcPorts: options.ipcPorts ?? { files: {
      async readTextFile(args) { reads.push(args); return typeof text === "function" ? text(chat, args) : text; },
      async editTextFile(args) { writes.push(args); return 1; },
      async writeTextFileIfUnchangedHashed(args) { writes.push(args); return "fixture"; },
    } },
  });
  const chat = new ChatOrchestrator({
    ...shared, model: "fixture", sessionId: "file-session", workspaceRoot: root,
    sessionsPersist: options.sessionsPersist,
    offlineDemoOnGatewayUnavailable: false, toolDispatch: desktopToolDispatch,
    wave3Deps: { storage: new MemoryStorage(), invoke: async () => ({ enabled: false }) },
  });
  t.after(() => { chat.dispose(); subagentRunner.dispose(); });
  return { chat, requests, reads, prompts, writes, subagentRunner, desktopToolDispatch };
}

// 复用网关的实际 Chat → 上游翻译器，不在测试里重新实现它。只转发隔离夹具的两个工具头。
export function translateFileRequests(requests) {
  const batch = requests.map(({ body, headers }) => ({
    body, headers: { "x-ide-mode": headers["x-ide-mode"], "x-ide-tools": headers["x-ide-tools"] },
  }));
  const script = String.raw`
import json, os, sys, tempfile
with tempfile.TemporaryDirectory() as tmp:
    os.environ.update(HOME=tmp, OPENLUMIND_DATA_DIR=tmp, OPENLUMIND_APPDATA=tmp,
                      OPENLUMIND_SKILLS_DIR=tmp+"/skills", OPENLUMIND_BUNDLED_SKILLS_DIR=tmp+"/bundled",
                      OPENLUMIND_MODELS_JSON=tmp+"/models.json", AUTO_KNOWLEDGE="0")
    sys.path.insert(0, os.path.abspath("../recon/protocol"))
    import brain, protocol_wire as P
    cases = []
    for req in json.load(sys.stdin):
        prepared = brain.prepare(req["body"], req["headers"])
        cases.append([P.translate_request(w, prepared) for w in (P.OPENAI, P.XAI, P.ANTHROPIC)])
    print(json.dumps(cases))`;
  return JSON.parse(execFileSync(process.env.PYTHON ?? "python3", ["-B", "-c", script], {
    cwd: new URL("../../../local_brain_gateway/", import.meta.url), input: JSON.stringify(batch),
    env: { PATH: process.env.PATH, TMPDIR: process.env.TMPDIR }, encoding: "utf8", timeout: 30000,
    maxBuffer: 4 * 1024 * 1024,
  }));
}
