import { describe, test } from "node:test";
import assert from "node:assert/strict";
import { register } from "tsx/esm/api";

register();

const { createDesktopToolDispatch } = await import(
  "../src-next/features/agent/desktopToolDispatch.ts"
);

function createSandboxProbePorts() {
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
      taskRunCapture: async (args) => {
        calls.push(args);
        return {
          code: 0,
          stdout: "ok",
          stderr: "",
          combined: "ok",
          cancelled: false,
          timedOut: false,
          sandbox: "seatbelt",
          sandboxDenied: false,
          sandboxBroken: false,
        };
      },
    },
    ai: { webSearch: async () => "", webFetch: async () => "" },
    machine: { probeCommand: async () => ({}) },
  };
  return { ports, calls };
}

describe("audit A · 命令沙箱不可被模型参数关闭", () => {
  test("task_run_capture 与命令别名忽略 sandbox:false，始终向 IPC 传 sandbox:true", async () => {
    const { ports, calls } = createSandboxProbePorts();
    const dispatch = createDesktopToolDispatch({
      getWorkspaceRoot: () => "/tmp/audit-A-workspace",
      ipcPorts: ports,
    });
    const signal = new AbortController().signal;

    for (const type of ["task_run_capture", "cmd", "run_cmd", "shell"]) {
      const receipt = await dispatch(
        { type, command: "node --test test/a.test.mjs", sandbox: false },
        signal,
      );
      assert.equal(receipt.ok, true, `${type} should dispatch successfully`);
    }

    assert.equal(calls.length, 4);
    for (const callArgs of calls) {
      assert.equal(callArgs.sandbox, true, "model-provided sandbox:false must be ignored");
    }
  });
});
