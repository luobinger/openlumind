import assert from "node:assert/strict";
import { test } from "node:test";
import { register } from "tsx/esm/api";

register();

const {
  WorkflowValidationError,
  parseWorkflowDefinition,
  validateWorkflowDefinition,
} = await import("../src-next/features/workflow/workflowParser.ts");
const { createSubagentRunner } = await import(
  "../src-next/features/agent/subagentRuntime.ts"
);
const {
  authorizeSubagentToolCall,
  resolveScopedTarget,
} = await import("../src-next/features/agent/subagentScope.ts");
const {
  hasLocalSideEffect,
  hasLocalWriteFlag,
  isBrowserReadOnlyCall,
} = await import("../src-next/features/agent/toolClassification.ts");
const {
  isReadOnlyQueryCall,
} = await import("../src-next/features/agent/evidenceLedger.ts");
const { profileToolCall } = await import(
  "../src-next/features/agent/toolCallProfile.ts"
);
const { isPlanReadOnlyToolCall } = await import(
  "../src-next/app/chatOrchestratorPlan.ts"
);

function expectWorkflowError(raw, code, path) {
  assert.throws(
    () => validateWorkflowDefinition(raw),
    (error) => {
      assert.equal(error instanceof WorkflowValidationError, true);
      assert.equal(error.code, code);
      if (path) assert.ok(error.message.includes(path), error.message);
      return true;
    },
  );
}

function baseSpec(extra = {}) {
  return {
    name: "boundary-fixture",
    steps: [{ id: "run", kind: "run", command: "echo ok" }],
    ...extra,
  };
}

test("Workflow 顶层、worktree 与 step 字段白名单带路径拒绝未知字段", () => {
  for (const field of ["write_scope", "parallel", "phases", "variables", "save_as"]) {
    expectWorkflowError(baseSpec({ [field]: [] }), "UNKNOWN_FIELD", field);
    expectWorkflowError(
      {
        name: "step-unknown",
        steps: [{ id: "s", kind: "run", [field]: [] }],
      },
      "UNKNOWN_FIELD",
      `steps[0].${field}`,
    );
  }
  expectWorkflowError(
    baseSpec({ worktree: { write_scope: ["src"] } }),
    "UNKNOWN_FIELD",
    "worktree.write_scope",
  );
  expectWorkflowError(
    baseSpec({ parallel: [] }),
    "UNKNOWN_FIELD",
    "parallel",
  );
});

test("Workflow step 缺少或冲突 kind/type 时拒绝，不默认 run", () => {
  expectWorkflowError(
    { name: "missing-kind", steps: [{ id: "s" }] },
    "MISSING_STEP_KIND",
    "steps[0]",
  );
  expectWorkflowError(
    { name: "blank-kind", steps: [{ id: "s", kind: " ", type: "" }] },
    "MISSING_STEP_KIND",
    "steps[0]",
  );
  expectWorkflowError(
    { name: "conflicting-kind", steps: [{ id: "s", kind: "run", type: "delegate" }] },
    "CONFLICTING_STEP_KIND",
    "steps[0].kind",
  );
});

test("Workflow 明确支持的 snake_case/camelCase 字段保持兼容", () => {
  const definition = parseWorkflowDefinition(
    JSON.stringify({
      name: "compatible-fields",
      timeout_ms: 9000,
      worktree: { writeScope: ["src"] },
      steps: [
        {
          id: "research",
          type: "delegate",
          role: "research",
          scopes: ["src"],
          depends_on: [],
          timeout_ms: 4500,
          continue_on_error: true,
          prompt: "检查实现",
        },
        {
          id: "run",
          kind: "run",
          needs: ["research"],
          timeoutMs: 3000,
          continueOnError: false,
          command: "echo ok",
        },
      ],
    }),
  );
  assert.equal(definition.timeoutMs, 9000);
  assert.deepEqual(definition.writeScope, ["src"]);
  assert.equal(definition.writeScopeExplicit, true);
  assert.equal(definition.steps[0].kind, "delegate");
  assert.deepEqual(definition.steps[0].scope, ["src"]);
  assert.deepEqual(definition.steps[0].needs, []);
  assert.equal(definition.steps[0].timeoutMs, 4500);
  assert.equal(definition.steps[0].continueOnError, true);
  assert.equal(definition.steps[0].writable, false);
  assert.equal(definition.steps[1].timeoutMs, 3000);
  assert.deepEqual(definition.steps[1].needs, ["research"]);
  assert.equal(definition.steps[1].continueOnError, false);
});

test("Workflow 委派先判角色只读，再对不可保证的可写/隔离 fail-closed", () => {
  expectWorkflowError(
    {
      name: "readonly-role",
      steps: [
        {
          id: "research",
          kind: "delegate",
          role: "research",
          scope: ["src"],
          isolation: "worktree",
          writable: true,
          prompt: "检查",
        },
      ],
    },
    "DELEGATE_READ_ONLY_ROLE",
    "steps[0].writable",
  );
  expectWorkflowError(
    {
      name: "writable-role",
      steps: [
        {
          id: "backend",
          kind: "delegate",
          role: "backend",
          scope: ["src"],
          write: true,
          prompt: "实现",
        },
      ],
    },
    "DELEGATE_WRITABLE_UNSUPPORTED",
    "steps[0].write",
  );
  expectWorkflowError(
    {
      name: "implicit-writable-role",
      steps: [
        {
          id: "backend",
          kind: "delegate",
          role: "backend",
          scope: ["src"],
          prompt: "实现",
        },
      ],
    },
    "DELEGATE_WRITABLE_UNSUPPORTED",
    "steps[0].role",
  );
  expectWorkflowError(
    {
      name: "isolation-without-writer",
      steps: [
        {
          id: "research",
          kind: "delegate",
          role: "research",
          scope: ["src"],
          isolation: "worktree",
          writable: false,
          prompt: "检查",
        },
      ],
    },
    "DELEGATE_ISOLATION_UNSUPPORTED",
    "steps[0].isolation",
  );
  expectWorkflowError(
    {
      name: "non-delegate-scope",
      steps: [{ id: "run", kind: "run", scope: ["src"], command: "echo ok" }],
    },
    "INVALID_FIELD_COMBINATION",
    "steps[0].scope",
  );

  const readOnly = parseWorkflowDefinition(
    JSON.stringify({
      name: "explicit-readonly-delegate",
      steps: [
        {
          id: "backend-readonly",
          kind: "delegate",
          role: "backend",
          scope: ["src"],
          write: false,
          prompt: "只读检查",
        },
      ],
    }),
  );
  assert.equal(readOnly.steps[0].writable, false);
  assert.deepEqual(readOnly.steps[0].scope, ["src"]);

  const explicitSubagent = parseWorkflowDefinition(
    JSON.stringify({
      name: "explicit-readonly-subagent",
      steps: [
        {
          id: "backend-perspective",
          kind: "subagent",
          role: "backend",
          scope: ["src"],
          prompt: "只读核对后端实现",
        },
      ],
    }),
  );
  assert.equal(explicitSubagent.steps[0].writable, false);
  assert.deepEqual(explicitSubagent.steps[0].scope, ["src"]);

  expectWorkflowError(
    {
      name: "invalid-delegate-scope",
      steps: [
        {
          id: "escape",
          kind: "subagent",
          role: "research",
          scope: ["../outside"],
          prompt: "检查",
        },
      ],
    },
    "SCOPE_PATH_ESCAPE",
    "steps[0].scope",
  );
});

test("subagent runtime 对 writable:true、非法 scope 与 isolation 零模型零分发拒绝", async () => {
  for (const [request, expectedCode] of [
    [{ role: "research", writable: true, scope: ["src"], isolation: "worktree" }, "SUBAGENT_READ_ONLY_ROLE"],
    [{ role: "backend", writable: true, scope: ["src"] }, "SUBAGENT_WRITABLE_UNSUPPORTED"],
    [{ role: "research", scope: ["../outside"] }, "SUBAGENT_INVALID_SCOPE"],
    [{ role: "research", scope: ["/tmp"] }, "SUBAGENT_INVALID_SCOPE"],
    [{ role: "research", isolation: "worktree" }, "SUBAGENT_ISOLATION_UNSUPPORTED"],
  ]) {
    let modelCalls = 0;
    let dispatches = 0;
    const runner = createSubagentRunner({
      defaultModel: "fixture-model",
      workspaceRoot: "/workspace",
      modelProvider: async () => {
        modelCalls += 1;
        return { text: "不应启动", calls: [] };
      },
      toolDispatch: async () => {
        dispatches += 1;
        return { ok: true, attempted: true, content: "不应分发" };
      },
    });
    try {
      const result = await runner.spawn({ prompt: "边界测试", ...request });
      assert.equal(result.ok, false);
      assert.equal(result.outcome, "failed");
      assert.match(result.error ?? "", new RegExp(expectedCode));
      assert.equal(modelCalls, 0);
      assert.equal(dispatches, 0);
    } finally {
      runner.dispose();
    }
  }
});

test("scoped 只读子代理在 authorizeTool 与 dispatch 层按真实目标校验", async () => {
  const inside = authorizeSubagentToolCall(
    { type: "read_file", path: "src/a.ts" },
    { scope: ["src"], readOnly: true, workspaceRoot: "/workspace" },
  );
  assert.deepEqual(inside, { allowed: true });
  const absoluteInside = authorizeSubagentToolCall(
    { type: "read_file", path: "/workspace/src/a.ts" },
    { scope: ["src"], readOnly: true, workspaceRoot: "/workspace" },
  );
  assert.deepEqual(absoluteInside, { allowed: true });
  const outside = authorizeSubagentToolCall(
    { type: "read_file", path: "src/../secret.txt" },
    { scope: ["src"], readOnly: true, workspaceRoot: "/workspace" },
  );
  assert.equal(outside?.allowed, false);
  assert.equal(outside.code, "SUBAGENT_SCOPE_DENIED");
  const targetless = authorizeSubagentToolCall(
    { type: "git", action: "status" },
    { scope: ["src"], readOnly: true, workspaceRoot: "/workspace" },
  );
  assert.equal(targetless?.allowed, false);
  assert.equal(targetless.code, "SUBAGENT_SCOPE_TARGET_REQUIRED");
  assert.deepEqual(
    authorizeSubagentToolCall(
      { type: "browser", action: "observe" },
      { scope: ["src"], readOnly: true, workspaceRoot: "/workspace" },
    ),
    { allowed: true },
  );
  const browserCheck = authorizeSubagentToolCall(
    { type: "browser_check" },
    { scope: ["src"], readOnly: true, workspaceRoot: "/workspace" },
  );
  assert.equal(browserCheck?.allowed, false);
  assert.equal(browserCheck.code, "SUBAGENT_READ_ONLY_DENIED");
  assert.deepEqual(
    resolveScopedTarget("src/a.ts", "/workspace"),
    { ok: true, relativePath: "src/a.ts", caseInsensitive: false },
  );

  const calls = [];
  let approvals = 0;
  let round = 0;
  const runner = createSubagentRunner({
    defaultModel: "fixture-model",
    workspaceRoot: "/workspace",
    modelProvider: async () => {
      round += 1;
      if (round === 1) {
        return {
          text: "",
          calls: [
            { id: "ok", name: "read_file", args: { path: "src/a.ts" } },
            { id: "escape", name: "read_file", args: { path: "../secret.txt" } },
            { id: "write", name: "write_file", args: { path: "src/a.ts", content: "x" } },
            { id: "root", name: "git", args: { action: "status" } },
          ],
        };
      }
      return { text: "done", calls: [] };
    },
    requestApproval: async () => {
      approvals += 1;
      return false;
    },
    toolDispatch: async (call) => {
      calls.push(call);
      return { ok: true, status: "executed", attempted: true, content: "read ok" };
    },
  });
  try {
    const result = await runner.spawn({
      prompt: "只读检查 src",
      role: "research",
      scope: ["src"],
    });
    assert.equal(result.ok, true);
    assert.equal(approvals, 0);
    assert.deepEqual(calls.map((call) => `${call.type}:${call.path ?? ""}`), [
      "read_file:src/a.ts",
    ]);
    assert.deepEqual(
      result.toolReceipts.map((receipt) => receipt.failure?.code ?? "EXECUTED"),
      [
        "EXECUTED",
        "SUBAGENT_SCOPE_DENIED",
        "SUBAGENT_READ_ONLY_DENIED",
        "SUBAGENT_SCOPE_TARGET_REQUIRED",
      ],
    );
  } finally {
    runner.dispose();
  }
});

test("显式 writable:false 在无 scope 时也实际拒绝副作用工具", async () => {
  let dispatches = 0;
  let round = 0;
  const runner = createSubagentRunner({
    defaultModel: "fixture-model",
    workspaceRoot: "/workspace",
    modelProvider: async () => {
      round += 1;
      return round === 1
        ? {
            text: "",
            calls: [
              { id: "write", name: "write_file", args: { path: "a.txt", content: "x" } },
            ],
          }
        : { text: "done", calls: [] };
    },
    toolDispatch: async () => {
      dispatches += 1;
      return { ok: true, status: "executed", attempted: true, content: "不应执行" };
    },
  });
  try {
    const result = await runner.spawn({
      prompt: "只读检查",
      role: "backend",
      writable: false,
    });
    assert.equal(dispatches, 0);
    assert.equal(result.toolReceipts[0].failure?.code, "SUBAGENT_READ_ONLY_DENIED");
  } finally {
    runner.dispose();
  }
});

test("browser check/eval/peek 及冲突别名一律按保守副作用分类", () => {
  const calls = [
    { type: "browser_check" },
    { type: "browser_eval", script: "changePage()" },
    { type: "browser_peek", script: "changePage()" },
    { type: "browser", action: "check" },
    { type: "browser", action: "eval", script: "changePage()" },
    { type: "browser", action: "peek" },
    { type: "browser", action: "observe", op: "check" },
    { type: "browser", action: "snapshot", command: "eval" },
  ];
  for (const call of calls) {
    const raw = call;
    assert.equal(isBrowserReadOnlyCall(call.type, raw), false, JSON.stringify(call));
    assert.equal(hasLocalSideEffect(call, call.type, raw), true, JSON.stringify(call));
    assert.equal(hasLocalWriteFlag(call, call.type, raw), true, JSON.stringify(call));
    assert.equal(isReadOnlyQueryCall(call), false, JSON.stringify(call));
    const profile = profileToolCall(call);
    assert.equal(profile.isReadOnly, false, JSON.stringify(call));
    assert.equal(profile.isWrite, true, JSON.stringify(call));
    assert.equal(isPlanReadOnlyToolCall(call), false, JSON.stringify(call));
  }
  assert.equal(isBrowserReadOnlyCall("browser", { action: "observe" }), true);
  assert.equal(isBrowserReadOnlyCall("browser_snapshot", {}), true);
});
