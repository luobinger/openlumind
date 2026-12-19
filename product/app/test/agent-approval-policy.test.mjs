import assert from "node:assert/strict";
import { test } from "node:test";
import { register } from "tsx/esm/api";

register();
const { ChatOrchestrator } = await import("../src-next/app/chatOrchestrator.ts");
const { createApprovalQueue, createDesktopAgent } = await import("../src-next/app/desktopAgent.ts");
const { MemoryStorage } = await import("../src-next/core/storage/index.ts");
const { readSecuritySettings, writeSecuritySettings, SECURITY_SETTINGS_KEY } =
  await import("../src-next/features/settings/settingsPrefs.ts");
const { createSubagentRunner } = await import("../src-next/features/agent/subagentRuntime.ts");

const safe = { command: "echo fixture" };
const dangerous = { command: "rm -rf fixture" }; // 只作为模型参数，IPC 替身绝不执行。
const command = (args = safe) => ["task_run_capture", args];

function harness(t, turns, options = {}) {
  const storage = new MemoryStorage();
  const set = (defaultApprovalMode, blockDangerousCommands = true) =>
    writeSecuritySettings({ defaultApprovalMode, blockDangerousCommands }, storage);
  const queue = createApprovalQueue();
  const prompts = [];
  const dispatched = [];
  const gatewayClient = {
    async *streamChatCompletions({ body }) {
      // 桌面命令回执会触发账本补验回合，不能消耗下一轮用户请求的模型响应。
      const last = body.messages.at(-1);
      const verification = last.role === "user" && String(last.content).includes("Verification required");
      const calls = verification ? [] : turns.shift();
      if (!calls) throw new Error("Unexpected model round");
      const delta = calls.length ? {
        tool_calls: calls.map(([name, args], index) => ({
          index, id: "call-" + index, function: { name, arguments: JSON.stringify(args) },
        })),
      } : { content: "done" };
      yield { data: JSON.stringify({ choices: [{ delta }] }) };
      yield { isDone: true, data: "[DONE]" };
    },
  };
  const shared = {
    gatewayClient,
    readSecuritySettings: () => readSecuritySettings(storage),
    requestApproval: queue.requestApproval,
  };
  const { desktopToolDispatch, subagentRunner } = createDesktopAgent({
    ...shared, resolveModel: () => "fixture", getWorkspaceRoot: () => "/fixture",
    ipcPorts: {
      tasks: { async taskRunCapture({ command }) {
        dispatched.push(command);
        return { code: 0, combined: "fixture" };
      } },
      files: { async readTextFile({ path }) {
        dispatched.push(path);
        return "fixture";
      } },
    },
  });
  const chat = new ChatOrchestrator({
    ...shared, workspaceRoot: "/fixture", toolDispatch: desktopToolDispatch,
    wave3Deps: { storage, invoke: async () => ({ enabled: false }) },
    sessionsPersist: options.sessionsPersist,
  });
  queue.subscribe(() => {
    const entry = queue.getQueue()[0];
    if (!entry) return;
    prompts.push(entry.toolName);
    const approved = options.decide?.({ chat, set, entry }) ?? false;
    queue.resolveApproval(entry.id, approved);
  });
  t.after(() => { chat.dispose(); subagentRunner.dispose(); queue.dispose(); });
  return { storage, set, chat, subagentRunner, prompts, dispatched };
}

// 原先设置默认 ask，主代理却自动分发普通命令。
test("missing or invalid approval settings ask before desktop IPC", async t => {
  const h = harness(t, [[command()], [], [command()], []]);
  for (const raw of [undefined, '{"defaultApprovalMode":"full"}']) {
    if (raw) h.storage.setItem(SECURITY_SETTINGS_KEY, raw);
    const result = await h.chat.sendMessage("fixture");
    assert.deepEqual(h.dispatched, []);
    assert.equal(result.receipts[0].status, "denied");
    assert.equal(result.receipts[0].attempted, false);
  }
  assert.deepEqual(h.prompts, ["task_run_capture", "task_run_capture"]);
});

// 独立 runner 也曾把未指定的模式当成 auto。
test("unconfigured subagent runner fails closed without an approver", async t => {
  const dispatched = [];
  const runner = createSubagentRunner({
    defaultModel: "fixture",
    modelProvider: async ({ round }) => round === 0
      ? { calls: [{ id: "child", name: "cmd", args: safe }], text: "" }
      : { calls: [], text: "done" },
    toolDispatch: async call => { dispatched.push(call.type); return { ok: true }; },
  });
  t.after(() => runner.dispose());
  const result = await runner.spawn({ prompt: "fixture" });
  assert.deepEqual(dispatched, []);
  assert.equal(result.toolReceipts[0].status, "denied");
});

// 同一个 ChatOrchestrator 内，恢复与重试必须重新取设置，不能复用创建时的 auto。
test("restore and regenerate use fresh strict settings over previous auto", async t => {
  const h = harness(t, [[command()], [], [command()], []], {
    sessionsPersist: {
      async appendTranscriptEvent() {},
      async readAllDrafts() {
        return [{ sessionId: "session-default", gen: 7, text: "draft", reasoning: "" }];
      },
    },
  });
  h.set("auto");
  const first = await h.chat.sendMessage("fixture");
  assert.equal(first.receipts[0].status, "executed");
  assert.deepEqual(h.prompts, []);
  const draft = await h.chat.restoreDraft();
  assert.equal(draft.content, "draft");
  h.set("strict");
  const retry = await h.chat.regenerateMessage(draft.id);
  assert.equal(retry.receipts[0].status, "denied");
  assert.deepEqual(h.dispatched, [safe.command]);
  assert.deepEqual(h.prompts, ["task_run_capture"]);
});

// 同一批工具调用内从 auto 收紧到 ask，第二个调用也必须经过队列。
test("same turn rechecks policy at each gate", async t => {
  const h = harness(t, [[command(dangerous), command()], []], {
    decide: ({ set }) => { set("ask", false); return false; },
  });
  h.set("auto", false);
  const result = await h.chat.sendMessage("fixture");
  assert.deepEqual(h.prompts, ["task_run_capture", "task_run_capture"]);
  assert.deepEqual(result.receipts.map(r => r.status), ["denied", "denied"]);
  assert.deepEqual(h.dispatched, []);
});

// 关闭硬拦截仍需审批；开启时连批准回调也不能放行。
test("dangerous commands are blocked or require explicit consent, never full", async t => {
  const h = harness(t, [[command(dangerous)], [], [command(dangerous)], []]);
  h.set("auto", true);
  const blocked = await h.chat.sendMessage("fixture");
  assert.equal(blocked.receipts[0].status, "denied");
  assert.deepEqual(h.prompts, []);
  h.set("strict", false);
  const denied = await h.chat.sendMessage("fixture");
  assert.equal(denied.receipts[0].status, "denied");
  assert.deepEqual(h.prompts, ["task_run_capture"]);
  assert.deepEqual(h.dispatched, []);
});

// 用户点击批准前收紧硬拦截，原弹窗不可覆盖新设置。
test("tightening while approval is pending invalidates late approval", async t => {
  const h = harness(t, [[command(dangerous)], []], {
    decide: ({ set }) => { set("auto", true); return true; },
  });
  h.set("auto", false);
  const result = await h.chat.sendMessage("fixture");
  assert.equal(h.prompts.length, 1);
  assert.deepEqual(h.dispatched, []);
  assert.equal(result.receipts[0].attempted, false);
});

// 停止后队列清空，迟到的同意无效。正常同意仅派发一次。
for (const cancel of [true, false]) {
  test(cancel ? "cancel wins over late consent" : "ask allows exactly one approved IPC", async t => {
    const h = harness(t, [[command()], []], {
      decide: ({ chat }) => { if (cancel) chat.stop(); return true; },
    });
    h.set("ask");
    const result = await h.chat.sendMessage("fixture");
    assert.equal(h.prompts.length, 1);
    assert.deepEqual(h.dispatched, cancel ? [] : [safe.command]);
    if (cancel) assert.equal(result.outcome, "cancelled");
    else assert.equal(result.receipts[0].status, "executed");
  });
}

// 桌面子代理白名单独立于审批设置。即使允许自动审批也不能执行命令。
test("desktop delegation preserves read-only scope and path approvals", async t => {
  const h = harness(t, [
    [["run_subagent", { prompt: "fixture" }]],
    [command(), ["read_file", { file_path: "/other/file" }], ["read_file", { file_path: "ok" }]],
    [], [],
  ]);
  h.set("auto");
  const result = await h.chat.sendMessage("fixture");
  assert.equal(result.receipts[0].toolName, "run_subagent");
  assert.deepEqual(h.prompts, ["read_file"]);
  assert.deepEqual(h.dispatched, ["/fixture/ok"]);
});

// 独立子代理的真实循环支持命令测试替身，无须扩大桌面端只读工具集合。
test("child gates re-read settings within a batch and override legacy mode", async t => {
  const storage = new MemoryStorage();
  const set = defaultApprovalMode =>
    writeSecuritySettings({ defaultApprovalMode, blockDangerousCommands: true }, storage);
  set("auto");
  const dispatched = [];
  const prompts = [];
  const runner = createSubagentRunner({
    defaultModel: "fixture", mode: "full",
    readSecuritySettings: () => readSecuritySettings(storage),
    modelProvider: async ({ round }) => round === 0 ? {
      calls: [safe, safe, dangerous].map((args, id) => ({ id: String(id), name: "cmd", args })),
      text: "",
    } : { calls: [], text: "done" },
    requestApproval: async call => { prompts.push(call.command); return false; },
    toolDispatch: async call => {
      dispatched.push(call.command);
      set("strict");
      return { ok: true, exitCode: 0, content: "fixture" };
    },
  });
  t.after(() => runner.dispose());
  const result = await runner.spawn({ prompt: "fixture" });
  assert.deepEqual(dispatched, [safe.command]);
  assert.deepEqual(prompts, [safe.command]);
  assert.deepEqual(result.toolReceipts.map(r => r.status), ["executed", "denied", "denied"]);
});

// 只读子代理不能靠等待中的跨目录批准延用旧策略，能抓住 desktopAgent 漏传读取函数。
test("desktop child invalidates pending approval when auto changes to strict", async t => {
  const h = harness(t, [[["read_file", { file_path: "/other/file" }]], []], {
    decide: ({ set }) => { set("strict"); return true; },
  });
  h.set("auto");
  const result = await h.subagentRunner.spawn({ prompt: "fixture" });
  assert.deepEqual(h.prompts, ["read_file"]);
  assert.deepEqual(h.dispatched, []);
  assert.equal(result.toolReceipts[0].attempted, false);
});

// 读取失败后不能沿用上次成功读取的 auto。JSON null 会触发现有读取器异常。
test("unreadable settings after auto fall back to ask with dangerous blocking", async t => {
  const h = harness(t, [[command()], [], [command(), command(dangerous)], []]);
  h.set("auto", false);
  await h.chat.sendMessage("fixture");
  h.storage.setItem(SECURITY_SETTINGS_KEY, "null");
  const result = await h.chat.sendMessage("fixture");
  assert.deepEqual(h.prompts, ["task_run_capture"]);
  assert.deepEqual(h.dispatched, [safe.command]);
  assert.deepEqual(result.receipts.map(r => r.status), ["denied", "denied"]);
});
