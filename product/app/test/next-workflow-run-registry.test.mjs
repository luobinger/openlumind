import assert from "node:assert/strict";
import { test } from "node:test";
import { register } from "tsx/esm/api";

register();

const { createWorkflowRunRegistry } = await import(
  "../src-next/app/workflowRunRegistry.ts"
);

test("Workflow 运行登记只取消匹配旧上下文的在途运行", () => {
  const registry = createWorkflowRunRegistry();
  const cancelled = [];
  const unregisterA = registry.register({
    runId: "wf_a",
    contextKey: "session-a|/project-a",
    abort: (reason) => cancelled.push(["a", reason]),
  });
  registry.register({
    runId: "wf_b",
    contextKey: "session-b|/project-b",
    abort: (reason) => cancelled.push(["b", reason]),
  });

  assert.equal(registry.size(), 2);
  assert.equal(
    registry.cancelWhere(
      (run) => run.contextKey !== "session-b|/project-b",
      "workspace_changed",
    ),
    1,
  );
  assert.deepEqual(cancelled, [["a", "workspace_changed"]]);
  unregisterA();
  registry.register({
    runId: "wf_a",
    contextKey: "session-c|/project-c",
    abort: (reason) => cancelled.push(["a2", reason]),
  });
  unregisterA();
  assert.equal(registry.size(), 2, "旧注销回调不能误删后续同号运行");
});

test("Workflow 运行结束后注销，全量取消只触发仍登记的运行", () => {
  const registry = createWorkflowRunRegistry();
  const cancelled = [];
  const unregister = registry.register({
    runId: "wf_done",
    contextKey: "session-a|/project-a",
    abort: (reason) => cancelled.push(reason),
  });
  unregister();
  assert.equal(registry.cancelAll("orchestrator_disposed"), 0);
  assert.deepEqual(cancelled, []);

  registry.register({
    runId: "wf_live",
    contextKey: "session-b|/project-b",
    abort: (reason) => cancelled.push(reason),
  });
  assert.equal(registry.cancelAll("orchestrator_disposed"), 1);
  assert.deepEqual(cancelled, ["orchestrator_disposed"]);
});

test("trackPreparation 随 cancelAll 中止且不计入 active 运行 size()", () => {
  const registry = createWorkflowRunRegistry();
  const prepReasons = [];
  const untrackDone = registry.trackPreparation((reason) =>
    prepReasons.push(["done", reason]),
  );
  untrackDone();
  registry.trackPreparation((reason) => prepReasons.push(["pending", reason]));
  assert.equal(registry.size(), 0);
  assert.equal(registry.cancelAll("session_changed"), 0);
  assert.deepEqual(prepReasons, [["pending", "session_changed"]]);
});
