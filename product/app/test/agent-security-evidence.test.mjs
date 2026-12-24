import { describe, test } from "node:test";
import assert from "node:assert/strict";
import { register } from "tsx/esm/api";

register();

const {
  containsRedactedPlaceholder,
  evaluateCommandGate,
  evaluateCredentialGate,
  evaluateEgressGate,
  evaluatePathGate,
  evaluateScopeGate,
  evaluateSecurityGates,
  hasSecretLeakage,
  isDangerousCommand,
  isExternalDataType,
  normalizeCommand,
  redactSecrets,
  shouldAutoAllowSandboxEscape,
} = await import("../src-next/core/security/index.ts");

const {
  classifyTermtaskResult,
  createEvidenceLedger,
  extractFirstActionableError,
  inspectReceipt,
  isExecutionUnknown,
  isReadOnlyQueryCall,
  isTermtaskStarting,
  routeMachineToolCall,
  runToolLoop,
  workspaceMutationFor,
} = await import("../src-next/features/agent/index.ts");

describe("core/security: 5-layer security gates", () => {
  test("1. 命令归一化剥引号/转义/路径前缀并顶出嵌套 shell，准确拦截危险命令", () => {
    const cases = [
      '"/bin/rm" -rf /',
      "r\\m -rf /",
      'bash -c "rm -rf ."',
      "env VAR=1 sudo -u root /bin/rm -rf /tmp/x",
      'sh -lc "git push --force origin main"',
    ];
    for (const cmd of cases) {
      const match = isDangerousCommand(cmd);
      assert.equal(match.dangerous, true, `expected dangerous for: ${cmd}`);
      const decision = evaluateCommandGate({ command: cmd, mode: "auto" });
      assert.equal(decision.action, "require_approval", `auto mode must not exempt dangerous: ${cmd}`);
      assert.equal(decision.dangerous, true);
    }

    assert.equal(normalizeCommand('"/bin/rm" -rf /'), "rm -rf /");
    assert.equal(normalizeCommand('bash -c "rm -rf ."'), "rm -rf .");

    // T-2/T-3: sandboxBroken + requireSandbox must deny without escape
    const broken = evaluateCommandGate({
      command: "echo ok",
      mode: "auto",
      sandboxBroken: true,
      requireSandbox: true,
    });
    assert.equal(broken.action, "deny");
    assert.equal(broken.reason, "SANDBOX_BROKEN_NO_ESCAPE");

    // T-0: autoAllowSandboxEscape defaults to false unless explicitly '1'
    assert.equal(shouldAutoAllowSandboxEscape(undefined), false);
    assert.equal(shouldAutoAllowSandboxEscape("true"), false);
    assert.equal(shouldAutoAllowSandboxEscape("1"), true);
  });

  test("2. 路径边界拦截相对路径逃逸 (../../etc/passwd) 与工作区外写入", () => {
    const roots = ["/Users/dev/project"];

    const escape = evaluatePathGate({
      targets: ["../../etc/passwd"],
      workspaceRoots: roots,
      isWrite: true,
    });
    assert.equal(escape.action, "deny");
    assert.equal(escape.reason, "PATH_ESCAPE_OUTSIDE_WORKSPACE");

    const outside = evaluatePathGate({
      targets: ["/etc/passwd"],
      workspaceRoots: roots,
      isWrite: true,
    });
    assert.equal(outside.action, "deny");
    assert.equal(outside.reason, "PATH_OUTSIDE_WORKSPACE");

    const tilde = evaluatePathGate({
      targets: ["~/.ssh/id_rsa"],
      workspaceRoots: roots,
      isWrite: true,
    });
    assert.equal(tilde.action, "deny");

    const inside = evaluatePathGate({
      targets: ["src/index.ts", "/Users/dev/project/README.md"],
      workspaceRoots: roots,
      isWrite: true,
    });
    assert.equal(inside.action, "allow");
  });

  test("3. 打码渲染零原文前缀 + 非本地出网含 [REDACTED 或明文凭据拦截", () => {
    const openaiKey = "sk-proj-1234567890abcdefABCDEF123456";
    const ghToken = "ghp_1234567890abcdefABCDEF1234567890";
    const red = redactSecrets(`token=${openaiKey} gh=${ghToken}`);
    assert.equal(red.redactedCount, 2);
    // 零原文前缀：绝不能保留 sk-p / ghp_ / 1234 等明文片段
    assert.doesNotMatch(red.text, /sk-p/i);
    assert.doesNotMatch(red.text, /ghp_/i);
    assert.doesNotMatch(red.text, /1234/);
    assert.match(red.text, /\[REDACTED/);

    // 非本地出网含 [REDACTED 拦截
    assert.equal(containsRedactedPlaceholder("payload=[REDACTED:API_KEY]"), true);
    const egressRedacted = evaluateEgressGate({
      url: "https://api.example.com/upload",
      payload: `Authorization: Bearer [REDACTED:TOKEN]`,
    });
    assert.equal(egressRedacted.action, "deny");
    assert.equal(egressRedacted.reason, "EGRESS_REDACTED_PAYLOAD_BLOCKED");

    // 非本地出网含明文凭据拦截
    const egressRaw = evaluateEgressGate({
      url: "https://api.example.com/upload",
      payload: openaiKey,
    });
    assert.equal(egressRaw.action, "deny");
    assert.equal(egressRaw.reason, "EGRESS_SECRET_DETECTED");
    assert.equal(hasSecretLeakage(openaiKey).leaked, true);

    // 本地 loopback 允许
    const local = evaluateEgressGate({
      url: "http://127.0.0.1:8787/api/models",
      payload: "ok",
    });
    assert.equal(local.action, "allow");

    // 凭据门禁与 I-1 外部数据 fail-closed
    assert.equal(evaluateCredentialGate({ content: openaiKey }).action, "deny");
    assert.equal(isExternalDataType("write"), false);
    assert.equal(isExternalDataType("web_fetch"), true);
    assert.equal(isExternalDataType("mcp:github"), true);
    assert.equal(
      evaluateScopeGate({ toolType: "write", blockedReason: "RESULT_UNKNOWN", isReadOnly: false }).action,
      "deny",
    );
  });
});

describe("features/agent: termtask, evidence ledger, machine probe & toolLoop", () => {
  test("4. termtask: not_started 判 CHECK_UNAVAILABLE 且阻止提前完成但不锁死 RESULT_UNKNOWN；shell_exited / null 锁死 RESULT_UNKNOWN", () => {
    const starting = {
      status: "not_started",
      running: false,
      completed: false,
      termtaskStarting: true,
      shellExited: false,
      ok: false,
    };
    assert.equal(isTermtaskStarting(starting), true);
    assert.equal(isExecutionUnknown(starting), false);
    const startingClass = classifyTermtaskResult(starting);
    assert.equal(startingClass.kind, "starting");
    assert.equal(startingClass.checkReason, "CHECK_UNAVAILABLE");
    assert.equal(startingClass.blocksCompletion, true);

    const ledger = createEvidenceLedger("/work");
    const ticket = ledger.start();
    const check = inspectReceipt({ type: "termtask", command: "npm test" }, starting, "/work");
    assert.equal(check?.reason, "CHECK_UNAVAILABLE");
    ledger.pendingStart();
    ledger.record(ticket, check, false);
    assert.equal(ledger.blockedReason(), null);
    const gate = ledger.evaluateCompletionGate();
    assert.equal(gate.allow, false);
    assert.equal(gate.status, "CHECK_UNAVAILABLE");
    assert.equal(gate.startPending, true);

    // shell_exited 与 null 必须落入 RESULT_UNKNOWN
    assert.equal(isExecutionUnknown(null), true);
    assert.equal(
      isExecutionUnknown({ running: false, completed: false, termtaskStarting: false, shellExited: true }),
      true,
    );
    assert.equal(classifyTermtaskResult({ shellExited: true }).checkReason, "RESULT_UNKNOWN");
    assert.equal(classifyTermtaskResult(null).checkReason, "RESULT_UNKNOWN");
  });

  test("5. 外部 scratch 写入不触发 CHECK_MISSING；源码改动缺测试触发 CHECK_MISSING；纯图片/文档通过 artifact 放行但截断/混改源码仍拦", async () => {
    const root = "/Users/dev/project";
    const scratch = "/var/folders/ab/cd/T/openlumind-scratch/out.swift";

    // 外部 scratch 写入：workspaceMutationFor 返回 false，不推进 rev，不触发 CHECK_MISSING
    const externalMutated = await workspaceMutationFor(
      { type: "write", path: scratch },
      true,
      {
        roots: [root],
        resolveTargets: async () => [{ inside: false, known: true }],
      },
    );
    assert.equal(externalMutated, false);

    const scratchLedger = createEvidenceLedger(root);
    scratchLedger.recordExternalMutation([scratch]);
    scratchLedger.record(scratchLedger.start(), null, externalMutated);
    assert.equal(scratchLedger.rev(), 0);
    assert.deepEqual(scratchLedger.externalMutations(), [scratch]);
    assert.equal(scratchLedger.evaluateCompletionGate().allow, true);

    // 工作区源码改动缺测试 -> CHECK_MISSING
    const codeLedger = createEvidenceLedger(root);
    codeLedger.record(codeLedger.start(), null, true, false, { docOnly: false });
    assert.equal(codeLedger.rev(), 1);
    assert.equal(codeLedger.evaluateCompletionGate().status, "CHECK_MISSING");

    // 混改源码 + 仅 artifact 证据 -> 仍拦 CHECK_MISSING
    codeLedger.replaceArtifact(codeLedger.start(), {
      status: "verified",
      files: [{ path: "out.png", sha256: "a".repeat(64), bytes: 1024 }],
    });
    assert.equal(codeLedger.evaluateCompletionGate().status, "CHECK_MISSING");

    // 纯图片/文档交付 -> 通过合法 agent_artifact_probe 放行
    const docLedger = createEvidenceLedger(root);
    docLedger.record(docLedger.start(), null, true, false, { docOnly: true });
    docLedger.replaceArtifact(docLedger.start(), {
      status: "verified",
      files: [{ path: "charts/weather.png", sha256: "b".repeat(64), bytes: 2048 }],
    });
    assert.equal(docLedger.evaluateCompletionGate().status, "pass");
    assert.equal(docLedger.evaluateCompletionGate().allow, true);

    // 截断/损坏的 artifact -> ARTIFACT_MISMATCH 拦截
    docLedger.replaceArtifact(docLedger.start(), { status: "invalid", problem: "charts/weather.png" });
    assert.equal(docLedger.evaluateCompletionGate().status, "ARTIFACT_MISMATCH");

    // 截断测试输出 -> CHECK_UNAVAILABLE 拦截
    const truncatedCheck = inspectReceipt(
      { type: "cmd", command: "npm test" },
      { ok: true, exitCode: 0, content: "5 passed", truncated: true },
      root,
    );
    assert.equal(truncatedCheck?.reason, "CHECK_UNAVAILABLE");
  });

  test("6. 阻塞态 fail-closed 拦写入、放行 app 只读查询，首因锁定不覆盖 RESULT_UNKNOWN", () => {
    const ledger = createEvidenceLedger("/work");
    ledger.block("RESULT_UNKNOWN");
    ledger.block("STORE_UNAVAILABLE"); // 不得覆盖 RESULT_UNKNOWN
    assert.equal(ledger.blockedReason(), "RESULT_UNKNOWN");

    assert.equal(isReadOnlyQueryCall({ type: "app", action: "apps" }), true);
    assert.equal(isReadOnlyQueryCall({ type: "app", action: "windows" }), true);
    assert.equal(isReadOnlyQueryCall({ type: "app", action: "script" }), false);
    assert.equal(isReadOnlyQueryCall({ type: "write", path: "a.ts" }), false);
    assert.equal(isReadOnlyQueryCall({ type: "cmd", command: "ls" }), false);

    const gate = ledger.evaluateCompletionGate();
    assert.equal(gate.allow, false);
    assert.equal(gate.status, "RESULT_UNKNOWN");
  });

  test("7. machine 基础只读动作精确路由至 machine_probe_command", async () => {
    const probed = [];
    const res = await routeMachineToolCall(
      { type: "machine", action: "processes", remote: true },
      {
        invokeMachineProbe: async (args) => {
          probed.push(args.action);
          return { ok: true, text: "PID 123 node" };
        },
      },
    );
    assert.deepEqual(probed, ["processes"]);
    assert.equal(res.ok, true);
    assert.equal(res.route, "machine_probe_command");
    assert.equal(res.label, "进程");
    assert.match(res.content, /PID 123 node/);
  });

  test("8. toolLoop 多轮执行 + 分发后取消锁定 RESULT_UNKNOWN + 门禁拒绝回执 (attempted: false) + 长日志首错提取", async () => {
    assert.equal(
      extractFirstActionableError("info line 1\ninfo line 2\nTypeError: Cannot read properties of null\n  at foo.js:12"),
      "TypeError: Cannot read properties of null",
    );

    // 8a. 多轮执行 + 门禁拒绝回执 (attempted: false) + 补跑测试通过
    const root = "/Users/dev/project";
    const ledger = createEvidenceLedger(root);
    let roundCounter = 0;
    const dispatched = [];

    const loopResult = await runToolLoop("Edit src/a.ts and run tests", {
      root,
      ledger,
      mode: "auto",
      model: async ({ round }) => {
        roundCounter = round + 1;
        if (round === 0) {
          return {
            text: "Trying forbidden path and editing workspace",
            calls: [
              { id: "c1", name: "write", args: { path: "../../etc/passwd", content: "x" } },
              { id: "c2", name: "write", args: { path: "src/a.ts", content: "export const a = 1;" } },
            ],
          };
        }
        if (round === 1) {
          return {
            text: "Running tests",
            calls: [{ id: "c3", name: "cmd", args: { command: "node --test test/a.test.mjs" } }],
          };
        }
        return { text: "All done", calls: [] };
      },
      dispatch: async (call) => {
        dispatched.push(call.type);
        if (call.type === "write") {
          return { ok: true, mutated: true };
        }
        return { ok: true, exitCode: 0, content: "ℹ tests 2\nℹ pass 2\nℹ fail 0" };
      },
    });

    assert.equal(loopResult.outcome, "success");
    assert.equal(roundCounter, 3);
    assert.deepEqual(dispatched, ["write", "cmd"]);
    assert.equal(loopResult.receipts[0]?.status, "denied");
    assert.equal(loopResult.receipts[0]?.attempted, false);
    assert.equal(loopResult.receipts[1]?.status, "executed");
    assert.equal(loopResult.receipts[2]?.passedTests, 2);

    // 8b. 真实分发后取消：旧代际不再继续，但已进入副作用的调用必须锁 RESULT_UNKNOWN
    const cancelLedger = createEvidenceLedger(root);
    const ac = new AbortController();
    const cancelledRes = await runToolLoop("Write file", {
      root,
      ledger: cancelLedger,
      signal: ac.signal,
      model: async () => ({
        text: "Writing",
        calls: [{ id: "c_abort", name: "write", args: { path: "src/b.ts", content: "x" } }],
      }),
      dispatch: async () => {
        ac.abort("USER_STOP");
        return {
          ok: true,
          attempted: true,
          mutated: true,
          recheckRequired: true,
          changedFiles: 2,
          content: "partial write before cancellation",
        };
      },
    });
    assert.equal(cancelledRes.outcome, "cancelled");
    assert.equal(cancelledRes.receipts.length, 1);
    assert.equal(cancelledRes.receipts[0]?.status, "failed");
    assert.equal(cancelledRes.receipts[0]?.failure?.code, "RESULT_UNKNOWN");
    assert.equal(cancelledRes.receipts[0]?.attempted, true);
    assert.equal(cancelledRes.receipts[0]?.mutated, true);
    assert.equal(cancelledRes.receipts[0]?.recheckRequired, true);
    assert.equal(cancelledRes.receipts[0]?.changedFiles, 2);
    assert.equal(cancelledRes.receipts[0]?.raw?.content, "partial write before cancellation");
    assert.equal(cancelLedger.rev(), 1);
    assert.equal(cancelLedger.blockedReason(), "RESULT_UNKNOWN");
    assert.equal(cancelledRes.gate.status, "RESULT_UNKNOWN");
  });
});

// Touch evaluateSecurityGates import so tree-shaking/lint doesn't flag unused
assert.equal(typeof evaluateSecurityGates, "function");
