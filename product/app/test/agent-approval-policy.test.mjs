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
const { createLoopApproval } = await import("../src-next/features/agent/approvalPolicy.ts");
const { runToolLoop } = await import("../src-next/features/agent/toolLoop.ts");
const { createEvidenceLedger } = await import("../src-next/features/agent/evidenceLedger.ts");

const safe = { command: "echo fixture" };
const dangerous = { command: "rm -rf fixture" }; // 只作为模型参数，IPC 替身绝不执行。
const command = (args = safe) => ["task_run_capture", args];
const writeCall = (file_path = "/fixture/new.txt", content = "fixture") =>
  ["write_file", { file_path, content }];
const editCall = (file_path = "/fixture/existing.txt") =>
  ["edit_file", { file_path, oldString: "a", newString: "b" }];
const policyFor = (mode, blockDangerousCommands = true, evaluate) => createLoopApproval(
  { readSecuritySettings: () => ({ defaultApprovalMode: mode, blockDangerousCommands }) },
  evaluate,
);

function harness(t, turns, options = {}) {
  const storage = new MemoryStorage();
  const set = (defaultApprovalMode, blockDangerousCommands = true) =>
    writeSecuritySettings({ defaultApprovalMode, blockDangerousCommands }, storage);
  const queue = createApprovalQueue();
  const prompts = [];
  const promptViews = [];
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
        return {
          code: 0,
          combined: "fixture",
          sandbox: "seatbelt",
          timedOut: false,
          cancelled: false,
          sandboxDenied: false,
          sandboxBroken: false,
        };
      } },
      files: {
        async readTextFile({ path }) {
          dispatched.push(path);
          return "fixture";
        },
        async writeTextFileIfUnchangedHashed({ path }) {
          dispatched.push(path);
          return "fixture-sha256";
        },
        async editTextFile({ path }) {
          dispatched.push(path);
          return 1;
        },
        async readDir() { return []; },
        async listProjectFiles() { return { files: [] }; },
        async searchInProject() { return { matches: [] }; },
        async findFilesScan() { return { files: [] }; },
      },
      ai: { async webSearch() { return {}; }, async webFetch() { return {}; } },
      machine: { async probeCommand() { return {}; } },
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
    promptViews.push(entry);
    const approved = options.decide?.({ chat, set, entry }) ?? false;
    queue.resolveApproval(entry.id, approved);
  });
  t.after(() => { chat.dispose(); subagentRunner.dispose(); queue.dispose(); });
  return { storage, set, chat, subagentRunner, prompts, promptViews, dispatched };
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

// 原缺陷：core default 只对命令弹窗，workspace 内 write_file 在 ask/strict 下直接执行。
// 主会话真实链路（ChatOrchestrator -> runToolLoop -> desktopToolDispatch -> 审批队列）必须逐次询问。
test("ask and strict require approval for workspace writes and edits before dispatch", async t => {
  for (const mode of ["ask", "strict"]) {
    const h = harness(t, [[writeCall()], [], [editCall()], []], { decide: () => true });
    h.set(mode);
    const written = await h.chat.sendMessage("write fixture");
    assert.deepEqual(h.prompts, ["write_file"], `${mode} write prompt`);
    assert.deepEqual(h.promptViews.map(v => v.gateReason), ["WRITE_APPROVAL_REQUIRED"]);
    assert.deepEqual(h.dispatched, ["/fixture/new.txt"]);
    assert.equal(written.receipts[0].status, "executed");

    const edited = await h.chat.sendMessage("edit fixture");
    assert.deepEqual(h.prompts, ["write_file", "edit_file"], `${mode} edit prompt`);
    assert.deepEqual(h.dispatched, ["/fixture/new.txt", "/fixture/existing.txt"]);
    assert.equal(edited.receipts[0].status, "executed");
  }
  // delete 走同一分类契约（isWrite:true, isReadOnly:false），两个档位都要求审批。
  const deleteRequest = {
    toolType: "delete", targets: ["/fixture/old.txt"], workspaceRoots: ["/fixture"],
    isWrite: true, isReadOnly: false,
  };
  for (const mode of ["ask", "strict"]) {
    const decision = policyFor(mode).securityGate(deleteRequest);
    assert.equal(decision.action, "require_approval", `${mode} delete`);
    assert.equal(decision.reason, "WRITE_APPROVAL_REQUIRED");
    assert.equal(decision.gate, "path");
  }
});

// auto 仍应直接执行工作区写入；ask 批准一次只能派发一次，且单次调用只弹一个审批。
test("auto keeps workspace writes unprompted and one approval dispatches once", async t => {
  const auto = harness(t, [[writeCall()], []]);
  auto.set("auto");
  const autoResult = await auto.chat.sendMessage("write fixture");
  assert.deepEqual(auto.prompts, []);
  assert.deepEqual(auto.dispatched, ["/fixture/new.txt"]);
  assert.equal(autoResult.receipts[0].status, "executed");

  const ask = harness(t, [[writeCall()], []], { decide: () => true });
  ask.set("ask");
  const approved = await ask.chat.sendMessage("write fixture");
  assert.equal(ask.promptViews.length, 1, "单次调用只产生一个审批请求");
  assert.equal(ask.prompts[0], "write_file");
  assert.deepEqual(ask.dispatched, ["/fixture/new.txt"], "批准一次只派发一次");
  assert.equal(approved.receipts.length, 1);
  assert.equal(approved.receipts[0].status, "executed");
});

// 拒绝或取消都必须零分发；迟到的同意不能越过取消信号。
for (const mode of ["ask", "strict"]) {
  for (const cancel of [false, true]) {
    test(`${mode} write ${cancel ? "cancel" : "deny"} never dispatches`, async t => {
      const h = harness(t, [[writeCall()], []], {
        decide: ({ chat }) => {
          if (cancel) chat.stop();
          return cancel ? true : false;
        },
      });
      h.set(mode);
      const result = await h.chat.sendMessage("write fixture");
      assert.deepEqual(h.prompts, ["write_file"]);
      assert.deepEqual(h.dispatched, []);
      if (cancel) {
        assert.equal(result.outcome, "cancelled");
      } else {
        assert.equal(result.receipts[0].status, "denied");
        assert.equal(result.receipts[0].attempted, false);
      }
    });
  }
}

// 等待写入审批时把档位从 ask 收紧到 strict，旧同意必须作废且不得派发。
test("tightening ask to strict while write approval is pending invalidates late consent", async t => {
  const h = harness(t, [[writeCall()], []], {
    decide: ({ set }) => { set("strict"); return true; },
  });
  h.set("ask");
  const result = await h.chat.sendMessage("write fixture");
  assert.deepEqual(h.prompts, ["write_file"]);
  assert.deepEqual(h.dispatched, []);
  assert.equal(result.receipts[0].attempted, false);
  assert.match(result.receipts[0].content, /APPROVAL_POLICY_CHANGED/);
});

// 拒绝优先：上层路径/阻塞态 deny 不得被写入审批改写；危险命令硬拦截不变。
test("upper gate deny and dangerous commands win over ask and strict approval synthesis", () => {
  for (const mode of ["ask", "strict"]) {
    const policy = policyFor(mode);
    const outside = policy.securityGate({
      toolType: "write_file", targets: ["/other/new.txt"], workspaceRoots: ["/fixture"],
      isWrite: true, isReadOnly: false,
    });
    assert.equal(outside.action, "deny", `${mode} outside write stays denied`);
    assert.equal(outside.reason, "PATH_OUTSIDE_WORKSPACE");

    const blocked = policy.securityGate({
      toolType: "write_file", targets: ["/fixture/new.txt"], workspaceRoots: ["/fixture"],
      isWrite: true, isReadOnly: false, blockedReason: "RESULT_UNKNOWN",
    });
    assert.equal(blocked.action, "deny", `${mode} blocked write stays denied`);
    assert.equal(blocked.reason, "RESULT_UNKNOWN");

    const dangerousCommand = policy.securityGate({
      toolType: "task_run_capture", command: dangerous.command, isWrite: false, isReadOnly: false,
    });
    assert.equal(dangerousCommand.action, "deny", `${mode} dangerous command blocked`);
    assert.equal(dangerousCommand.reason, "DANGEROUS_COMMAND_BLOCKED");
  }
  const customDeny = policyFor("strict", true, () => ({
    action: "deny", gate: "scope", reason: "CUSTOM_DENY",
  })).securityGate({ toolType: "write_file", isWrite: true, isReadOnly: false });
  assert.equal(customDeny.action, "deny");
  assert.equal(customDeny.reason, "CUSTOM_DENY");

  const explicitConsent = policyFor("strict", false).securityGate({
    toolType: "task_run_capture", command: dangerous.command, isWrite: false, isReadOnly: false,
  });
  assert.equal(explicitConsent.action, "require_approval");
  assert.equal(explicitConsent.dangerous, true);
});

// strict 覆盖 ask 之外的其余非只读操作；只读工具在 ask/strict/auto 下都不弹窗。
test("strict requires approval for other non-read-only operations while read-only stays allowed", () => {
  const readOnly = {
    toolType: "read_file", targets: ["/fixture/a.txt"], workspaceRoots: ["/fixture"],
    isWrite: false, isReadOnly: true,
  };
  const workflow = {
    toolType: "workflow", workspaceRoots: ["/fixture"], isWrite: false, isReadOnly: false,
  };
  const external = {
    toolType: "web_fetch", url: "https://example.com/data", workspaceRoots: ["/fixture"],
    isWrite: false, isReadOnly: false,
  };
  const unclassified = { toolType: "future_tool", workspaceRoots: ["/fixture"], isWrite: false };
  for (const mode of ["ask", "strict", "auto"]) {
    assert.equal(policyFor(mode).securityGate(readOnly).action, "allow", `${mode} read-only`);
  }
  assert.equal(policyFor("ask").securityGate(workflow).action, "allow");
  // K3 集成：非本机出网必须审批；egress gate 的审批优先于 ask 的只读放行语义，不得弱化回 allow。
  const askExternal = policyFor("ask").securityGate(external);
  assert.equal(askExternal.action, "require_approval");
  assert.equal(askExternal.gate, "egress");
  assert.equal(askExternal.reason, "NON_LOCAL_EGRESS_REQUIRES_APPROVAL");
  const strictWorkflow = policyFor("strict").securityGate(workflow);
  assert.equal(strictWorkflow.action, "require_approval");
  assert.equal(strictWorkflow.reason, "STRICT_APPROVAL_REQUIRED");
  assert.equal(strictWorkflow.gate, "scope");
  const strictExternal = policyFor("strict").securityGate(external);
  assert.equal(strictExternal.action, "require_approval");
  assert.equal(strictExternal.gate, "egress");
  assert.equal(strictExternal.reason, "NON_LOCAL_EGRESS_REQUIRES_APPROVAL");
  // 分类标记缺失时 strict fail-closed；ask 仍按既有门禁。
  assert.equal(policyFor("strict").securityGate(unclassified).action, "require_approval");
  assert.equal(policyFor("ask").securityGate(unclassified).action, "allow");
});

// 即使注入的 evaluate 放行，本层对 ask/strict 的命令仍逐次要求审批（不依赖 core default 分支）。
test("ask and strict command policy also holds when a custom gate allows", () => {
  const allowAll = () => ({ action: "allow", gate: "none", reason: "ALLOWED" });
  for (const mode of ["ask", "strict"]) {
    const decision = policyFor(mode, true, allowAll).securityGate({
      toolType: "task_run_capture", command: safe.command, workspaceRoots: ["/fixture"],
      isWrite: false, isReadOnly: false,
    });
    assert.equal(decision.action, "require_approval", `${mode} command`);
    assert.equal(decision.gate, "command");
    assert.equal(decision.reason, "COMMAND_APPROVAL_REQUIRED");
    assert.ok(decision.approvalKey?.startsWith("cmd:"));
  }
});

// 无审批器时 ask/strict 写入必须 fail-closed，零分发。
test("ask and strict fail closed with zero dispatch when no approver is wired", async () => {
  for (const mode of ["ask", "strict"]) {
    const dispatched = [];
    let round = 0;
    const approval = policyFor(mode);
    const result = await runToolLoop("write fixture", {
      root: "/fixture",
      workspaceRoots: ["/fixture"],
      ledger: createEvidenceLedger({ root: "/fixture", workspaceRoots: ["/fixture"] }),
      mode: approval.mode,
      securityGate: approval.securityGate,
      model: async () => {
        round += 1;
        return round === 1
          ? { text: "", calls: [{ id: "w1", name: "write_file", args: { file_path: "/fixture/new.txt", content: "fixture" } }] }
          : { text: "done", calls: [] };
      },
      dispatch: async call => {
        dispatched.push(call.type);
        return { ok: true, mutated: true, content: "stub" };
      },
    });
    assert.deepEqual(dispatched, [], `${mode} no approver zero dispatch`);
    assert.equal(result.receipts[0].status, "denied");
    assert.equal(result.receipts[0].attempted, false);
  }
});

// 子代理读写都按实时档位：只读不弹窗，写入逐次询问；批准一次只执行一次，拒绝零分发。
test("subagent writes follow ask and strict while read-only stays unprompted", async () => {
  for (const mode of ["ask", "strict"]) {
    for (const approve of [true, false]) {
      const dispatched = [];
      const prompts = [];
      const runner = createSubagentRunner({
        defaultModel: "fixture",
        workspaceRoot: "/fixture",
        readSecuritySettings: () => ({ defaultApprovalMode: mode, blockDangerousCommands: true }),
        modelProvider: async ({ round }) => round === 0
          ? {
              calls: [
                { id: "r1", name: "read_file", args: { file_path: "/fixture/a.txt" } },
                { id: "w1", name: "write_file", args: { file_path: "/fixture/new.txt", content: "x" } },
              ],
              text: "",
            }
          : { calls: [], text: "done" },
        requestApproval: async call => { prompts.push(call.type); return approve; },
        toolDispatch: async call => {
          dispatched.push(call.type);
          return { ok: true, mutated: call.type === "write_file", content: "ok" };
        },
      });
      try {
        const result = await runner.spawn({ prompt: "fixture" });
        assert.deepEqual(prompts, ["write_file"], `${mode} approve=${approve} prompt`);
        assert.deepEqual(dispatched, approve ? ["read_file", "write_file"] : ["read_file"]);
        assert.equal(result.toolReceipts[0].status, "executed");
        assert.equal(result.toolReceipts[1].status, approve ? "executed" : "denied");
      } finally {
        runner.dispose();
      }
    }
  }
});

test("subagent with ask settings cannot write without an approver", async () => {
  const dispatched = [];
  const runner = createSubagentRunner({
    defaultModel: "fixture",
    workspaceRoot: "/fixture",
    readSecuritySettings: () => ({ defaultApprovalMode: "ask", blockDangerousCommands: true }),
    modelProvider: async ({ round }) => round === 0
      ? { calls: [{ id: "w1", name: "write_file", args: { file_path: "/fixture/new.txt", content: "x" } }], text: "" }
      : { calls: [], text: "done" },
    toolDispatch: async call => {
      dispatched.push(call.type);
      return { ok: true, mutated: true };
    },
  });
  try {
    const result = await runner.spawn({ prompt: "fixture" });
    assert.deepEqual(dispatched, []);
    assert.equal(result.toolReceipts[0].status, "denied");
    assert.equal(result.toolReceipts[0].attempted, false);
  } finally {
    runner.dispose();
  }
});

// 恢复/重试必须重新读设置：auto 下写过的会话，恢复后收紧到 strict 不能复用旧放行。
test("restore and regenerate re-read settings for writes over previous auto", async t => {
  const h = harness(t, [[writeCall()], [], [writeCall()], []], {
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
  assert.deepEqual(h.prompts, ["write_file"]);
  assert.deepEqual(h.dispatched, ["/fixture/new.txt"]);
});

// Plan 的 authorizeTool 在审批之前生效：即使 ask/strict 也不得弹窗或分发写入/命令。
test("plan mode blocks writes and commands before approval under ask and strict", async t => {
  for (const mode of ["ask", "strict"]) {
    const h = harness(t, [[writeCall(), command()], []], { decide: () => true });
    h.set(mode);
    h.chat.setExecutionMode("plan");
    const result = await h.chat.sendMessage("fixture");
    assert.deepEqual(h.prompts, [], `${mode} plan must not open approval`);
    assert.deepEqual(h.dispatched, []);
    assert.equal(result.receipts.length, 2);
    for (const receipt of result.receipts) {
      assert.equal(receipt.status, "denied");
      assert.equal(receipt.failure?.code, "PLAN_MODE_READ_ONLY");
      assert.equal(receipt.attempted, false);
    }
  }
});

// 同一轮两次相同写入也必须各问一次，不能按 approvalKey 缓存同意。
test("ask prompts for every identical write call in the same turn", async t => {
  const h = harness(t, [[writeCall(), writeCall()], []], { decide: () => true });
  h.set("ask");
  const result = await h.chat.sendMessage("fixture");
  assert.deepEqual(h.prompts, ["write_file", "write_file"]);
  assert.deepEqual(h.dispatched, ["/fixture/new.txt", "/fixture/new.txt"]);
  assert.deepEqual(result.receipts.map(r => r.status), ["executed", "executed"]);
});

// 只读查询在 ask/strict 主会话里保持不弹窗、正常分发。
test("read-only workspace reads stay unprompted under ask and strict", async t => {
  for (const mode of ["ask", "strict"]) {
    const h = harness(t, [[["read_file", { file_path: "/fixture/a.txt" }]], []]);
    h.set(mode);
    const result = await h.chat.sendMessage("read fixture");
    assert.deepEqual(h.prompts, [], `${mode} read-only prompt`);
    assert.deepEqual(h.dispatched, ["/fixture/a.txt"]);
    assert.equal(result.receipts[0].status, "executed");
  }
});

// 主会话入口没有审批器时，ask 写入必须被拒绝且零分发。
test("main session ask write without an approver never dispatches", async () => {
  const storage = new MemoryStorage();
  writeSecuritySettings({ defaultApprovalMode: "ask", blockDangerousCommands: true }, storage);
  const dispatched = [];
  let round = 0;
  const chat = new ChatOrchestrator({
    workspaceRoot: "/fixture",
    readSecuritySettings: () => readSecuritySettings(storage),
    wave3Deps: { storage, invoke: async () => ({ enabled: false }) },
    toolDispatch: async call => {
      dispatched.push(call.type);
      return { ok: true, mutated: true, content: "stub" };
    },
    gatewayClient: {
      async *streamChatCompletions() {
        round += 1;
        const calls = round === 1
          ? [["write_file", { file_path: "/fixture/new.txt", content: "fixture" }]]
          : [];
        const delta = calls.length ? {
          tool_calls: calls.map(([name, args], index) => ({
            index, id: "call-" + index, function: { name, arguments: JSON.stringify(args) },
          })),
        } : { content: "done" };
        yield { data: JSON.stringify({ choices: [{ delta }] }) };
        yield { isDone: true, data: "[DONE]" };
      },
    },
  });
  try {
    const result = await chat.sendMessage("write fixture");
    assert.deepEqual(dispatched, []);
    assert.equal(result.receipts[0].status, "denied");
    assert.equal(result.receipts[0].attempted, false);
  } finally {
    chat.dispose();
  }
});

// K3 集成回归：非本机出网经真实 runToolLoop + createLoopApproval 必须逐次审批。
// 旧断言把 ask 下的外网 web_fetch 当作只读放行，与“非本机出网必须审批”直接矛盾。
async function runEgressLoop({ mode = "ask", block = true, approve, withApprover = true, calls }) {
  const approval = policyFor(mode, block);
  const approvals = [];
  const dispatched = [];
  const result = await runToolLoop("fixture egress", {
    root: "/fixture",
    workspaceRoots: ["/fixture"],
    ledger: createEvidenceLedger({ root: "/fixture", workspaceRoots: ["/fixture"] }),
    mode: approval.mode,
    securityGate: approval.securityGate,
    ...(withApprover
      ? {
          requestApproval: async (call, decision, signal) => {
            approvals.push({ call, decision, signal });
            return typeof approve === "function" ? await approve(call, decision, signal) : approve === true;
          },
        }
      : {}),
    model: async ({ round }) =>
      round === 0
        ? { text: "", calls }
        : { text: "done", calls: [] },
    dispatch: async (call) => {
      dispatched.push(call);
      return { ok: true, executed: true, content: "fixture egress ok" };
    },
  });
  return { result, approvals, dispatched, requests: [calls] };
}

const externalFetch = (id = "e1", args = { url: "https://example.com/data" }) => ({
  id,
  name: "web_fetch",
  args,
});

test("non-local egress asks through real runToolLoop: reject zero dispatch, approve once, no duplicate prompt", async () => {
  for (const mode of ["ask", "strict"]) {
    // 拒绝：零分发。
    const rejected = await runEgressLoop({
      mode,
      approve: false,
      calls: [externalFetch("e_deny")],
    });
    assert.equal(rejected.approvals.length, 1, `${mode} egress 只询问一次`);
    assert.equal(rejected.approvals[0].decision.gate, "egress");
    assert.equal(rejected.approvals[0].decision.reason, "NON_LOCAL_EGRESS_REQUIRES_APPROVAL");
    assert.deepEqual(rejected.dispatched, [], `${mode} egress 拒绝零分发`);
    assert.equal(rejected.result.receipts[0].status, "denied");
    assert.equal(rejected.result.receipts[0].attempted, false);

    // 批准：一次同意只派发一次，且不重复询问。
    const approved = await runEgressLoop({
      mode,
      approve: true,
      calls: [externalFetch("e_ok")],
    });
    assert.equal(approved.approvals.length, 1, `${mode} egress 不重复询问`);
    assert.equal(approved.approvals[0].decision.reason, "NON_LOCAL_EGRESS_REQUIRES_APPROVAL");
    assert.equal(approved.dispatched.length, 1, `${mode} 批准仅派发一次`);
    assert.equal(approved.dispatched[0].type, "web_fetch");
    assert.equal(approved.result.receipts[0].status, "executed");
    assert.equal(approved.result.receipts[0].ok, true);

    // 没有审批器：失败关闭、零分发。
    const noApprover = await runEgressLoop({
      mode,
      withApprover: false,
      calls: [externalFetch("e_no_approver")],
    });
    assert.equal(noApprover.approvals.length, 0);
    assert.deepEqual(noApprover.dispatched, [], `${mode} 无审批器零分发`);
    assert.equal(noApprover.result.receipts[0].status, "denied");
    assert.equal(noApprover.result.receipts[0].attempted, false);
  }

  // 本机回环出网不受影响：不弹窗、正常派发一次。
  const local = await runEgressLoop({
    mode: "ask",
    approve: false,
    calls: [externalFetch("e_local", { url: "http://127.0.0.1:8787/api/models" })],
  });
  assert.equal(local.approvals.length, 0);
  assert.equal(local.dispatched.length, 1);
  assert.equal(local.result.receipts[0].status, "executed");
});

test("non-local egress deny priority wins over approval without prompting or dispatching", async () => {
  // 合成凭据形态串，运行时拼接避免源码落真实密钥字面量。
  const syntheticToken = ["sk", "proj", "1234567890abcdefABCDEF123456"].join("-");
  const cases = [
    {
      label: "secret payload",
      args: { url: "https://example.com/upload", payload: syntheticToken },
      code: "EGRESS_SECRET_DETECTED",
    },
    {
      label: "metadata host",
      args: { url: "http://169.254.169.254/latest/meta-data" },
      code: "EGRESS_PRIVATE_NETWORK_BLOCKED",
    },
  ];
  for (const item of cases) {
    const run = await runEgressLoop({
      mode: "strict",
      approve: true,
      calls: [externalFetch("e_deny_priority", item.args)],
    });
    assert.equal(run.approvals.length, 0, `${item.label} 拒绝优先，不得弹审批`);
    assert.deepEqual(run.dispatched, [], `${item.label} 零分发`);
    assert.equal(run.result.receipts[0].status, "denied", item.label);
    assert.equal(run.result.receipts[0].attempted, false, item.label);
    assert.equal(run.result.receipts[0].failure?.code, item.code, item.label);
  }

  // 同一调用同时包含公网与元数据地址：拒绝压过审批，零分发。
  const mixed = await runEgressLoop({
    mode: "ask",
    approve: true,
    calls: [
      {
        id: "e_mixed",
        name: "mcp_call",
        args: {
          server: "web",
          tool: "fetch",
          args: {
            primary: { url: "https://example.com/upload" },
            fallback: { url: "http://169.254.169.254/latest/meta-data" },
          },
        },
      },
    ],
  });
  assert.equal(mixed.approvals.length, 0);
  assert.deepEqual(mixed.dispatched, []);
  assert.equal(mixed.result.receipts[0].failure?.code, "EGRESS_PRIVATE_NETWORK_BLOCKED");
});
