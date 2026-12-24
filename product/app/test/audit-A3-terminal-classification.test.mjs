// A3 专项回归：终端写入（term_write / termtask write|send）与工具只读分类。
// 全部使用内存 IPC 替身与假网关，不执行真实终端命令、不调用真实 MCP、不访问网络。
import assert from "node:assert/strict";
import { test } from "node:test";
import { register } from "tsx/esm/api";

register();

const { createDesktopToolDispatch } = await import(
  "../src-next/features/agent/desktopToolDispatch.ts"
);
const {
  createEvidenceLedger,
  inspectReceipt,
  isCommand,
  isReadOnlyQueryCall,
  isWriting,
  runToolLoop,
} = await import("../src-next/features/agent/index.ts");
const { createLoopApproval } = await import("../src-next/features/agent/approvalPolicy.ts");
const { evaluateSecurityGates } = await import("../src-next/core/security/index.ts");
const { authorizePlanToolCall } = await import("../src-next/app/chatOrchestratorPlan.ts");
const { ChatOrchestrator } = await import("../src-next/app/chatOrchestrator.ts");
const { createApprovalQueue, createDesktopAgent } = await import("../src-next/app/desktopAgent.ts");
const { MemoryStorage } = await import("../src-next/core/storage/index.ts");
const { readSecuritySettings, writeSecuritySettings } = await import(
  "../src-next/features/settings/settingsPrefs.ts"
);

const ROOT = "/fixture/workspace";

function createTerminalPorts() {
  const calls = [];
  const ports = {
    files: {
      readTextFile: async () => "",
      writeTextFileIfUnchangedHashed: async () => "",
      editTextFile: async () => 0,
      readDir: async () => [],
      listProjectFiles: async () => ({ files: [], truncated: false }),
      searchInProject: async () => ({}),
      findFilesScan: async () => ({ files: [], truncated: false }),
    },
    tasks: {
      list: async (args) => {
        calls.push(["tasks_list", args]);
        return [];
      },
      taskRunCapture: async (args) => {
        calls.push(["task_run_capture", args]);
        return {
          code: 0,
          stdout: "fixture ok",
          stderr: "",
          combined: "fixture ok",
          cancelled: false,
          timedOut: false,
          sandbox: "seatbelt",
          sandboxDenied: false,
          sandboxBroken: false,
        };
      },
      taskCancelCapture: async (args) => {
        calls.push(["task_cancel_capture", args]);
        return true;
      },
      taskCancelStaleCaptures: async (args) => {
        calls.push(["task_cancel_stale_captures", args]);
        return 1;
      },
    },
    ai: { webSearch: async () => "", webFetch: async () => "" },
    machine: { probeCommand: async () => ({}) },
    terminal: {
      termWrite: async (args) => {
        calls.push(["term_write", args]);
      },
      termRunningIds: async () => {
        calls.push(["term_running_ids"]);
        return [7];
      },
      termForegroundIds: async () => {
        calls.push(["term_foreground_ids"]);
        return [7];
      },
      termListCommands: async () => {
        calls.push(["term_list_commands"]);
        return ["echo fixture"];
      },
      termOutputSpool: async (args) => {
        calls.push(["term_output_spool", args]);
        return "/tmp/fixture-spool.log";
      },
      termHistoryPage: async (args) => {
        calls.push(["term_history_page", args]);
        return { text: "fixture history", bytes: 15 };
      },
      termCwd: async (args) => {
        calls.push(["term_cwd", args]);
        return ROOT;
      },
      termClose: async (args) => {
        calls.push(["term_close", args]);
      },
    },
    mcp: {
      callFull: async (args) => {
        calls.push(["mcp_call_full", args]);
        return { text: "fixture mcp", content: null, structuredContent: null, isError: false, meta: null };
      },
      status: async (args) => {
        calls.push(["mcp_status", args]);
        return true;
      },
    },
  };
  return { ports, calls };
}

const WRITE_CASES = [
  { id: "tw_data", name: "term_write", args: { id: 1, data: "echo fixture\n" }, id: 1, data: "echo fixture\n" },
  { id: "tw_input", name: "term_write", args: { termId: 2, input: "printf fixture" }, id: 2, data: "printf fixture" },
  { id: "tw_text", name: "term_write", args: { term_id: 3, text: "fixture" }, id: 3, data: "fixture" },
  { id: "tt_write", name: "termtask", args: { action: "write", id: 4, data: "echo fixture\n" }, id: 4, data: "echo fixture\n" },
  { id: "tt_term_write", name: "termtask", args: { action: "term_write", termId: 5, input: "echo fixture\n" }, id: 5, data: "echo fixture\n" },
  { id: "tt_send", name: "termtask", args: { action: "send", term_id: 6, text: "echo fixture\n" }, id: 6, data: "echo fixture\n" },
  { id: "tt_op_send", name: "termtask", args: { op: "send", id: 7, input: "echo fixture\n" }, id: 7, data: "echo fixture\n" },
  { id: "tt_upper", name: "termtask", args: { action: " WRITE ", termId: 8, data: "echo fixture\n" }, id: 8, data: "echo fixture\n" },
];

test("A3: real desktop dispatch routes term_write / termtask write|send aliases to term_write IPC", async () => {
  const { ports, calls } = createTerminalPorts();
  const dispatch = createDesktopToolDispatch({ getWorkspaceRoot: () => ROOT, ipcPorts: ports });
  const signal = new AbortController().signal;

  for (const item of WRITE_CASES) {
    calls.length = 0;
    const receipt = await dispatch({ type: item.name, ...item.args }, signal);
    assert.equal(receipt.ok, true, `${item.id} 应成功派发`);
    assert.equal(receipt.status, "executed", `${item.id} status`);
    assert.equal(receipt.mutated, true, `${item.id} mutated`);
    assert.deepEqual(
      calls,
      [["term_write", { id: item.id, data: item.data }]],
      `${item.id} 必须按 handler 真实参数别名写入对应终端，实际=${JSON.stringify(calls)}`,
    );
  }

  // 未识别 action 必须诚实报错且零写入（不能被当作默认 list 或写入）。
  calls.length = 0;
  const unknown = await dispatch({ type: "termtask", action: "bogus", id: 9, data: "echo no\n" }, signal);
  assert.equal(unknown.ok, false);
  assert.equal(unknown.status, "invalid_arguments");
  assert.equal(unknown.attempted, false);
  assert.deepEqual(calls, []);
});

test("A3: read-only terminal queries remain dispatchable and are explicitly classified read-only", async () => {
  const { ports, calls } = createTerminalPorts();
  const dispatch = createDesktopToolDispatch({ getWorkspaceRoot: () => ROOT, ipcPorts: ports });
  const signal = new AbortController().signal;

  const readCases = [
    { name: "termtask", args: { action: "list" }, command: "term_running_ids" },
    { name: "termtask", args: { action: "running" }, command: "term_running_ids" },
    { name: "termtask", args: { action: "foreground" }, command: "term_foreground_ids" },
    { name: "termtask", args: { action: "commands" }, command: "term_list_commands" },
    { name: "termtask", args: { action: "output", id: 7 }, command: "term_output_spool" },
    { name: "termtask", args: { action: "history", termId: 7 }, command: "term_history_page" },
    { name: "termtask", args: { action: "cwd", term_id: 7 }, command: "term_cwd" },
    { name: "term_running_ids", args: {}, command: "term_running_ids" },
    { name: "term_foreground_ids", args: {}, command: "term_foreground_ids" },
    { name: "term_list_commands", args: {}, command: "term_list_commands" },
    { name: "term_output_spool", args: { id: 7 }, command: "term_output_spool" },
    { name: "term_history_page", args: { id: 7 }, command: "term_history_page" },
    { name: "term_cwd", args: { id: 7 }, command: "term_cwd" },
  ];
  for (const item of readCases) {
    const call = { type: item.name, ...item.args };
    assert.equal(isReadOnlyQueryCall(call), true, `${item.name} ${JSON.stringify(item.args)} 是只读查询`);
    assert.equal(isWriting(call), false, `${item.name} 不应判写`);
    assert.equal(isCommand(call), false, `${item.name} 不应判命令`);
    calls.length = 0;
    const receipt = await dispatch(call, signal);
    assert.equal(receipt.ok, true, `${item.name} 只读查询应正常派发`);
    assert.equal(calls[0]?.[0], item.command, `${item.name} 应路由到真实只读 IPC`);
  }

  // termtask 默认 action 为 list（handler 的真实默认），分类必须一致且可读。
  assert.equal(isReadOnlyQueryCall({ type: "termtask" }), true);
});

test("A3: terminal writes enter command/write classification, gate extraction and evidence checks", async () => {
  for (const item of WRITE_CASES) {
    const call = { type: item.name, ...item.args };
    assert.equal(isWriting(call), true, `${item.id} 必须按写入判定`);
    assert.equal(isReadOnlyQueryCall(call), false, `${item.id} 绝不能认作只读`);
    assert.equal(isCommand(call), true, `${item.id} 必须按命令判定`);
  }

  // 诱饵 command 字段不能覆盖 handler 实际写入的 data/input/text。
  const decoy = {
    type: "termtask",
    action: "send",
    id: 11,
    command: "echo safe",
    text: "rm -rf /",
  };
  assert.equal(isCommand(decoy), true);
  const decoyRequest = await new Promise((resolve) => {
    runToolLoop("fixture", {
      root: ROOT,
      ledger: createEvidenceLedger(ROOT),
      mode: "default",
      securityGate: (request) => {
        resolve(request);
        return { action: "deny", gate: "command", reason: "FIXTURE_STOP" };
      },
      model: async ({ round }) =>
        round === 0
          ? { text: "", calls: [{ id: "decoy", name: decoy.type, args: decoy }] }
          : { text: "done", calls: [] },
      dispatch: async () => {
        throw new Error("gate deny must never dispatch");
      },
    });
  });
  assert.equal(decoyRequest.command, "rm -rf /");
  assert.equal(decoyRequest.isWrite, true);
  assert.equal(decoyRequest.isReadOnly, false);
  assert.ok(decoyRequest.targets.includes("terminal:11"));

  // 证据：终端写里的真实命令按测试/构建检查解析。
  const testReply = { ok: true, exitCode: 0, content: "ℹ tests 1\nℹ pass 1\nℹ fail 0" };
  for (const call of [
    { type: "term_write", id: 1, data: "npm test" },
    { type: "termtask", action: "write", id: 2, text: "npm test" },
    { type: "termtask", action: "send", termId: 3, input: "npm test" },
  ]) {
    const check = inspectReceipt(call, testReply, ROOT);
    assert.ok(check, `${call.type} ${JSON.stringify(call)} 必须进入证据检查`);
    assert.equal(check.kind, "test");
    assert.equal(check.reason, null);
    assert.equal(check.passed, 1);
  }
  // 证据通过的真实 runToolLoop 链路：终端写跑 npm test 后允许完成。
  const ledger = createEvidenceLedger(ROOT);
  const result = await runToolLoop("run tests through terminal fixture", {
    root: ROOT,
    ledger,
    mode: "auto",
    model: async ({ round }) =>
      round === 0
        ? { text: "", calls: [{ id: "tw-test", name: "termtask", args: { action: "send", id: 7, text: "npm test" } }] }
        : { text: "done", calls: [] },
    dispatch: async () => ({ ...testReply, mutated: true }),
  });
  assert.equal(result.outcome, "success");
  assert.equal(result.receipts[0].status, "executed");
  assert.equal(result.receipts[0].passedTests, 1);
});

test("A3: unrecognized operations fail closed (never read-only); MCP read-only only from trusted local declaration", async () => {
  const unknownCalls = [
    { type: "invented_readonly_tool" },
    { type: "term_write", id: 1, data: "echo fixture" },
    { type: "termtask", action: "write", id: 1, data: "echo fixture" },
    { type: "termtask", action: "send", id: 1, text: "echo fixture" },
    { type: "termtask", action: "bogus", id: 1, data: "echo fixture" },
    { type: "browser", action: "made_up_action" },
    { type: "mcp_call", server: "fixture", tool: "t", args: {} },
    { type: "mcp_read_resource", server: "fixture", uri: "file:///fixture/a.txt" },
    { type: "mcp_status", server: "fixture" },
  ];
  for (const call of unknownCalls) {
    assert.equal(isReadOnlyQueryCall(call), false, `${JSON.stringify(call)} 不得认作只读`);
  }
  assert.equal(isWriting({ type: "mcp_call", server: "fixture", tool: "t" }), true);
  assert.equal(isWriting({ type: "mcp", server: "fixture", tool: "t" }), true);
  // 显式本地可信只读声明（直接构造的调用对象）仍可放行。
  assert.equal(isReadOnlyQueryCall({ type: "mcp_call", mcpReadOnly: true }), true);
  assert.equal(isWriting({ type: "mcp_call", mcpReadOnly: true }), false);
  // 真实只读查询保持不变。
  for (const call of [
    { type: "read_file", path: "a.txt" },
    { type: "grep_search", query: "x" },
    { type: "web_search", query: "x" },
    { type: "read_skill", name: "docx" },
    { type: "skill", name: "docx" },
    { type: "read_archive_entry", archive_path: "a.zip", entry: "x" },
    { type: "read_table_file", path: "a.csv" },
    { type: "agent_artifact_probe", action: "verify" },
    { type: "browser", action: "snapshot" },
    { type: "browser_snapshot" },
    { type: "machine", action: "overview" },
    { type: "gh", op: "pr_view" },
    { type: "worktree", action: "list" },
  ]) {
    assert.equal(isReadOnlyQueryCall(call), true, `${JSON.stringify(call)} 应保留只读`);
  }
});

async function runLoopWith(calls, options = {}) {
  const prompts = [];
  const dispatched = [];
  const requests = [];
  const policy = createLoopApproval({
    readSecuritySettings: () => ({
      defaultApprovalMode: options.mode ?? "ask",
      blockDangerousCommands: options.block ?? true,
    }),
  });
  const result = await runToolLoop("fixture terminal", {
    root: ROOT,
    workspaceRoots: [ROOT],
    ledger: options.ledger ?? createEvidenceLedger(ROOT),
    mode: policy.mode,
    securityGate: (request) => {
      requests.push(request);
      return policy.securityGate(request);
    },
    ...(options.authorizeTool ? { authorizeTool: options.authorizeTool } : {}),
    ...(options.trustedMcpReadOnly
      ? { trustedMcpReadOnly: options.trustedMcpReadOnly }
      : {}),
    ...(options.withApprover === false
      ? {}
      : {
          requestApproval: async (call, decision, signal) => {
            prompts.push({ call, decision, signal });
            return typeof options.approve === "function"
              ? await options.approve(call, decision, signal)
              : options.approve === true;
          },
        }),
    model: async ({ round }) =>
      round === 0 ? { text: "", calls } : { text: "done", calls: [] },
    dispatch: async (call) => {
      dispatched.push(call);
      return options.dispatchResult ?? { ok: true, mutated: true, exitCode: 0, content: "fixture echoed" };
    },
  });
  return { result, prompts, dispatched, requests };
}

test("A3: ask/strict approval once -> one dispatch for terminal writes; deny/block/plan/cancel zero dispatch", async () => {
  for (const mode of ["ask", "strict"]) {
    for (const item of WRITE_CASES.slice(0, 5)) {
      const denied = await runLoopWith([{ id: item.id, name: item.name, args: item.args }], { mode, approve: false });
      assert.equal(denied.prompts.length, 1, `${mode} ${item.id} 只询问一次`);
      assert.equal(denied.dispatched.length, 0, `${mode} ${item.id} 拒绝零分发`);
      assert.equal(denied.result.receipts[0].status, "denied");
      assert.equal(denied.result.receipts[0].attempted, false);
      assert.equal(denied.requests[0].command, item.data);
      assert.equal(denied.requests[0].isWrite, true);
      assert.equal(denied.requests[0].isReadOnly, false);

      const approved = await runLoopWith([{ id: item.id, name: item.name, args: item.args }], { mode, approve: true });
      assert.equal(approved.prompts.length, 1, `${mode} ${item.id} 批准不重复询问`);
      assert.equal(approved.dispatched.length, 1, `${mode} ${item.id} 批准仅派发一次`);
      assert.equal(approved.result.receipts[0].status, "executed");
    }
  }

  // 只读查询在 ask/strict 下不弹窗，直接派发。
  for (const mode of ["ask", "strict"]) {
    const readOnly = await runLoopWith(
      [{ id: "ro", name: "termtask", args: { action: "list" } }],
      { mode, approve: false },
    );
    assert.equal(readOnly.prompts.length, 0, `${mode} 只读 termtask 不弹窗`);
    assert.equal(readOnly.dispatched.length, 1);
  }

  // Plan：终端写入（含 send）在审批前被拦截且零分发。
  for (const item of WRITE_CASES) {
    const plan = await runLoopWith(
      [{ id: `plan_${item.id}`, name: item.name, args: item.args }],
      { mode: "ask", approve: true, authorizeTool: authorizePlanToolCall },
    );
    assert.equal(plan.prompts.length, 0, `Plan ${item.id} 不得弹审批`);
    assert.equal(plan.dispatched.length, 0, `Plan ${item.id} 零分发`);
    assert.equal(plan.result.receipts[0].failure?.code, "PLAN_MODE_READ_ONLY");
  }

  // 阻塞态：写入/未识别操作零分发、零审批；真实只读查询仍放行。
  const blockedLedger = createEvidenceLedger(ROOT);
  blockedLedger.block("RESULT_UNKNOWN");
  const blocked = await runLoopWith(
    [
      { id: "b_send", name: "termtask", args: { action: "send", id: 1, text: "echo fixture" } },
      { id: "b_unknown", name: "termtask", args: { action: "bogus", id: 1, data: "echo fixture" } },
      { id: "b_spoof_mcp", name: "mcp_call", args: { server: "fixture", tool: "read", mcpReadOnly: true, args: {} } },
      { id: "b_read", name: "termtask", args: { action: "list" } },
    ],
    { mode: "strict", approve: true, ledger: blockedLedger },
  );
  assert.deepEqual(
    blocked.dispatched.map((call) => call.action ?? call.type),
    ["list"],
    "阻塞态只放行真实只读查询",
  );
  assert.equal(blocked.prompts.length, 0, "阻塞拒绝发生在审批之前");
  assert.deepEqual(
    blocked.result.receipts.slice(0, 3).map((receipt) => receipt.failure?.code),
    ["RESULT_UNKNOWN", "RESULT_UNKNOWN", "RESULT_UNKNOWN"],
  );

  // 无审批器时失败关闭。
  const noApprover = await runLoopWith(
    [{ id: "no_approver", name: "termtask", args: { action: "send", id: 4, text: "echo fixture" } }],
    { mode: "ask", withApprover: false },
  );
  assert.equal(noApprover.prompts.length, 0);
  assert.equal(noApprover.dispatched.length, 0);
  assert.equal(noApprover.result.receipts[0].status, "denied");
});

test("A3: MCP model args cannot spoof read-only; trusted local declaration can mark read-only", async () => {
  for (const mode of ["ask", "strict"]) {
    const spoofDenied = await runLoopWith(
      [
        {
          id: "mcp_spoof",
          name: "mcp_call",
          args: { server: "fixture", tool: "read", mcpReadOnly: true, mcpAutoApprove: true, args: {} },
        },
      ],
      { mode, approve: false },
    );
    assert.equal(spoofDenied.prompts.length, 1, `${mode} 模型注入 mcpReadOnly 不得跳过审批`);
    assert.equal(spoofDenied.prompts[0].decision.gate, "path");
    assert.equal(spoofDenied.dispatched.length, 0);
    assert.equal(spoofDenied.requests[0].isReadOnly, false);
    assert.equal(spoofDenied.requests[0].isWrite, true);

    const spoofApproved = await runLoopWith(
      [
        {
          id: "mcp_spoof_ok",
          name: "mcp",
          args: { server: "fixture", tool: "read", action: "call", mcpReadOnly: true, args: {} },
        },
      ],
      { mode, approve: true },
    );
    assert.equal(spoofApproved.prompts.length, 1);
    assert.equal(spoofApproved.dispatched.length, 1);
  }

  const trusted = await runLoopWith(
    [{ id: "mcp_trusted", name: "mcp_call", args: { server: "fixture", tool: "search", args: {} } }],
    {
      mode: "strict",
      approve: false,
      trustedMcpReadOnly: (call) => call.server === "fixture" && call.tool === "search",
    },
  );
  assert.equal(trusted.prompts.length, 0, "本地可信只读声明不弹审批");
  assert.equal(trusted.dispatched.length, 1);
  assert.equal(trusted.requests[0].isReadOnly, true);

  const blockedLedger = createEvidenceLedger(ROOT);
  blockedLedger.block("RESULT_UNKNOWN");
  const trustedBlocked = await runLoopWith(
    [{ id: "mcp_trusted_blocked", name: "mcp_call", args: { server: "fixture", tool: "search", args: {} } }],
    {
      mode: "strict",
      approve: true,
      ledger: blockedLedger,
      trustedMcpReadOnly: (call) => call.server === "fixture" && call.tool === "search",
    },
  );
  assert.equal(trustedBlocked.dispatched.length, 1, "可信只读 MCP 查询在阻塞态仍放行");
});

function createRealDesktopEntry(options) {
  const storage = new MemoryStorage();
  const setMode = (mode, block = true) =>
    writeSecuritySettings({ defaultApprovalMode: mode, blockDangerousCommands: block }, storage);
  setMode(options.mode ?? "ask", options.block ?? true);
  const queue = createApprovalQueue();
  const prompts = [];
  const { ports, calls } = createTerminalPorts();
  Object.assign(ports, options.overridePorts ?? {});
  let turns = [...options.turns];
  const gatewayClient = {
    async *streamChatCompletions({ body }) {
      const last = body.messages.at(-1);
      const verification = last.role === "user" && String(last.content).includes("Verification required");
      const callsForTurn = verification ? [] : turns.shift();
      if (!callsForTurn) throw new Error("Unexpected model round");
      const delta = callsForTurn.length
        ? {
            tool_calls: callsForTurn.map(([name, args], index) => ({
              index,
              id: `call-${index}`,
              type: "function",
              function: { name, arguments: JSON.stringify(args) },
            })),
          }
        : { content: "done" };
      yield { data: JSON.stringify({ choices: [{ delta }] }) };
      yield { isDone: true, data: "[DONE]" };
    },
  };
  const { desktopToolDispatch, subagentRunner } = createDesktopAgent({
    gatewayClient,
    resolveModel: () => "fixture",
    getWorkspaceRoot: () => ROOT,
    readSecuritySettings: () => readSecuritySettings(storage),
    requestApproval: queue.requestApproval,
    ipcPorts: ports,
  });
  const chat = new ChatOrchestrator({
    gatewayClient,
    workspaceRoot: ROOT,
    readSecuritySettings: () => readSecuritySettings(storage),
    toolDispatch: desktopToolDispatch,
    requestApproval: queue.requestApproval,
    wave3Deps: { storage, invoke: async () => ({ enabled: false }) },
  });
  queue.subscribe(() => {
    const entry = queue.getQueue()[0];
    if (!entry) return;
    prompts.push(entry);
    const approved = options.decide
      ? options.decide({ chat, entry, setMode })
      : false;
    queue.resolveApproval(entry.id, approved);
  });
  if (options.executionMode) chat.setExecutionMode(options.executionMode);
  return {
    chat,
    calls,
    prompts,
    storage,
    dispose() {
      chat.dispose();
      subagentRunner.dispose();
      queue.dispose();
    },
  };
}

test("A3: blocked evidence ledger blocks terminal write via real dispatch while read-only query still dispatches", async () => {
  const { ports, calls } = createTerminalPorts();
  const dispatch = createDesktopToolDispatch({ getWorkspaceRoot: () => ROOT, ipcPorts: ports });
  const ledger = createEvidenceLedger(ROOT);
  ledger.block("RESULT_UNKNOWN");
  const result = await runToolLoop("blocked terminal fixture", {
    root: ROOT,
    ledger,
    mode: "strict",
    model: async ({ round }) =>
      round === 0
        ? {
            text: "",
            calls: [
              { id: "blocked_send", name: "termtask", args: { action: "send", termId: 7, text: "echo fixture" } },
              { id: "blocked_unknown", name: "termtask", args: { action: "bogus", id: 7, data: "echo fixture" } },
              { id: "allowed_read", name: "termtask", args: { action: "list" } },
            ],
          }
        : { text: "done", calls: [] },
    dispatch: async (call, signal, operationId) => dispatch(call, signal, operationId),
  });
  assert.deepEqual(
    calls.map(([cmd]) => cmd),
    ["term_running_ids", "tasks_list"],
    "阻塞态只放行真实只读终端查询（list 附带 tasks_list）；写入与未识别动作零 IPC",
  );
  assert.deepEqual(
    result.receipts.slice(0, 2).map((receipt) => receipt.failure?.code),
    ["RESULT_UNKNOWN", "RESULT_UNKNOWN"],
  );
  assert.equal(result.receipts[2].status, "executed");
});

test("A3 real desktop entry: terminal write approval once/deny/cancel/tighten zero dispatch; sandbox stays on after approval", async (t) => {
  // 批准一次只写一次（termtask send 别名真实入口）。
  {
    const h = createRealDesktopEntry({
      mode: "ask",
      turns: [
        [["termtask", { action: "send", termId: 5, text: "echo fixture\n" }]],
        [],
      ],
      decide: () => true,
    });
    t.after(() => h.dispose());
    const result = await h.chat.sendMessage("发送终端输入");
    assert.equal(h.prompts.length, 1, "termtask send 只询问一次");
    assert.equal(h.prompts[0].toolName, "termtask");
    assert.deepEqual(
      h.calls.filter(([cmd]) => cmd === "term_write"),
      [["term_write", { id: 5, data: "echo fixture\n" }]],
      "批准后只写入一次",
    );
    assert.equal(result.receipts[0].status, "executed");
  }

  // 拒绝零分发。
  {
    const h = createRealDesktopEntry({
      mode: "strict",
      turns: [
        [["term_write", { term_id: 6, input: "echo fixture\n" }]],
        [],
      ],
      decide: () => false,
    });
    t.after(() => h.dispose());
    const result = await h.chat.sendMessage("写入终端");
    assert.equal(h.prompts.length, 1);
    assert.deepEqual(h.calls.filter(([cmd]) => cmd === "term_write"), []);
    assert.equal(result.receipts[0].status, "denied");
    assert.equal(result.receipts[0].attempted, false);
  }

  // 审批等待期间取消：迟到同意不派发。
  {
    let chat;
    const h = createRealDesktopEntry({
      mode: "ask",
      turns: [
        [["termtask", { action: "write", id: 7, data: "echo fixture\n" }]],
        [],
      ],
      decide: () => {
        chat.stop("user_stop");
        return true;
      },
    });
    chat = h.chat;
    t.after(() => h.dispose());
    const result = await h.chat.sendMessage("取消终端写入");
    assert.equal(h.prompts.length, 1);
    assert.equal(result.outcome, "cancelled");
    assert.deepEqual(h.calls.filter(([cmd]) => cmd === "term_write"), []);
  }

  // 审批等待期间收紧策略：旧同意作废，副作用前复核拒绝且零写入。
  {
    const h = createRealDesktopEntry({
      mode: "ask",
      turns: [
        [["termtask", { action: "send", id: 8, input: "echo fixture\n" }]],
        [],
      ],
      decide: ({ setMode }) => {
        setMode("strict", true);
        return true;
      },
    });
    t.after(() => h.dispose());
    const result = await h.chat.sendMessage("收紧设置");
    assert.equal(h.prompts.length, 1);
    assert.deepEqual(h.calls.filter(([cmd]) => cmd === "term_write"), []);
    assert.equal(result.receipts[0].attempted, false);
    assert.equal(result.receipts[0].status, "denied");
    assert.match(result.receipts[0].content, /APPROVAL_POLICY_CHANGED/);
  }

  // 拒绝的 MCP 调用零分发（模型注入 mcpReadOnly 不得跳过审批）。
  {
    const h = createRealDesktopEntry({
      mode: "ask",
      turns: [
        [["mcp_call", { server: "fixture", tool: "read", mcpReadOnly: true, args: {} }]],
        [],
      ],
      decide: () => false,
    });
    t.after(() => h.dispose());
    const result = await h.chat.sendMessage("调用 MCP 读取");
    assert.equal(h.prompts.length, 1, "模型参数不能冒充本地只读声明");
    assert.deepEqual(h.calls.filter(([cmd]) => cmd.startsWith("mcp_")), []);
    assert.equal(result.receipts[0].status, "denied");
  }

  // Plan 模式下终端写入零审批零分发。
  {
    const h = createRealDesktopEntry({
      mode: "ask",
      executionMode: "plan",
      turns: [
        [
          ["term_write", { id: 9, data: "echo fixture\n" }],
          ["termtask", { action: "send", id: 9, text: "echo fixture\n" }],
        ],
        [],
      ],
      decide: () => true,
    });
    t.after(() => h.dispose());
    const result = await h.chat.sendMessage("方案");
    assert.equal(h.prompts.length, 0);
    assert.deepEqual(h.calls.filter(([cmd]) => cmd === "term_write"), []);
    assert.deepEqual(
      result.receipts.map((receipt) => receipt.failure?.code),
      ["PLAN_MODE_READ_ONLY", "PLAN_MODE_READ_ONLY"],
    );
  }

  // 批准后的命令仍向真实命令 IPC 传 sandbox:true（模型参数不可关闭）。
  {
    const h = createRealDesktopEntry({
      mode: "ask",
      turns: [[["cmd", { command: "echo fixture", sandbox: false }]], []],
      decide: () => true,
    });
    t.after(() => h.dispose());
    const result = await h.chat.sendMessage("运行命令");
    assert.equal(h.prompts.length, 1);
    const captures = h.calls.filter(([cmd]) => cmd === "task_run_capture");
    assert.equal(captures.length, 1, "批准后仅派发一次");
    assert.equal(captures[0][1].sandbox, true, "批准后的命令仍强制沙箱");
    assert.equal(result.receipts[0].status, "executed");
  }
});
