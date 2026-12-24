import assert from "node:assert/strict";
import { test } from "node:test";
import { register } from "tsx/esm/api";

register();

const { createDesktopToolDispatch } = await import(
  "../src-next/features/agent/desktopToolDispatch.ts"
);

const ports = {
  files: {
    readTextFile: async () => "",
    writeTextFileIfUnchangedHashed: async () => "",
    editTextFile: async () => 0,
    readDir: async () => [],
    listProjectFiles: async () => ({ files: [], truncated: false }),
    searchInProject: async () => ({ files: [], scanned_files: 0, truncated: false, size_skipped: 0 }),
    findFilesScan: async () => ({ files: [], errors: [], truncated: false }),
  },
  tasks: {
    taskRunCapture: async () => ({
      effectiveTimeoutSecs: 1,
      spoolPaths: [],
      code: 0,
      stdout: "",
      stderr: "",
      combined: "",
      stdoutBytes: 0,
      stderrBytes: 0,
      truncated: false,
      timedOut: false,
      diagnostics: {
        timedOut: false,
        cancelled: false,
        waitingForInput: false,
        truncated: false,
        outputBytes: 0,
      },
      cancelled: false,
      sandbox: "seatbelt",
      sandboxDenied: false,
      sandboxBroken: false,
    }),
  },
  ai: { webSearch: async () => "", webFetch: async () => "" },
  machine: { probeCommand: async () => ({ ok: true, text: "fixture" }) },
};

test("显式分发上下文覆盖运行期动态 getter，Workflow 固定旧会话与项目", async () => {
  let dynamicRoot = "/project-a";
  let dynamicSession = "session-a";
  const observed = [];
  const dispatch = createDesktopToolDispatch({
    getWorkspaceRoot: () => dynamicRoot,
    getSessionId: () => dynamicSession,
    ipcPorts: ports,
    runTestFlowTool: async (request) => {
      observed.push(request);
      return {
        ok: true,
        content: "listed",
        attempted: false,
        mutated: false,
      };
    },
  });

  dynamicRoot = "/project-b";
  dynamicSession = "session-b";
  const receipt = await dispatch(
    { type: "test_flow", action: "list" },
    new AbortController().signal,
    undefined,
    { workspaceRoot: "/pinned-project", sessionId: "pinned-session" },
  );

  assert.equal(receipt.ok, true);
  assert.equal(observed.length, 1);
  assert.equal(observed[0].workspaceRoot, "/pinned-project");
  assert.equal(observed[0].sessionId, "pinned-session");
});
