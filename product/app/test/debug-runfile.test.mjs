import { describe, test } from "node:test";
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { register } from "tsx/esm/api";

register();

const APP_ROOT = fileURLToPath(new URL("../", import.meta.url));

const {
  getRunUnsupportedMessage,
  NO_ACTIVE_FILE_MESSAGE,
  posixShellQuote,
  resolveRunCommandForFile,
  UNSUPPORTED_RUN_FILE_MESSAGE,
} = await import("../src-next/app/runFile.ts");

const {
  createDebugStore,
  inferAdapterForFile,
  splitCommandArgs,
} = await import("../src-next/features/debug/debugStore.ts");

function createMockDebugPort(overrides = {}) {
  const calls = {
    starts: [],
    sends: [],
    stops: [],
    lists: 0,
  };
  let emitEvent = null;

  const port = {
    async dapStart(args) {
      calls.starts.push(args);
      if (overrides.dapStart) {
        return overrides.dapStart(args);
      }
    },
    async dapSend(args) {
      calls.sends.push(args);
      if (overrides.dapSend) {
        return overrides.dapSend(args);
      }
    },
    async dapStop(args) {
      calls.stops.push(args);
      if (overrides.dapStop) {
        return overrides.dapStop(args);
      }
    },
    async dapList() {
      calls.lists += 1;
      if (overrides.dapList) {
        return overrides.dapList();
      }
      return [
        { adapter: "python", running: false },
        { adapter: "go", running: false },
        { adapter: "lldb", running: false },
        { adapter: "node", running: false },
      ];
    },
    createEventChannel(handler) {
      emitEvent = handler;
      return {
        onmessage: handler,
        id: 1,
      };
    },
  };

  return {
    port,
    calls,
    emit(ev) {
      assert.ok(emitEvent, "Expected event channel to be created");
      emitEvent(ev);
    },
  };
}

describe("P3-2 runFile resolveRunCommandForFile", () => {
  test("maps supported extensions to the expected runner commands", () => {
    assert.equal(resolveRunCommandForFile("/work/app.py"), "python3 '/work/app.py'");
    assert.equal(resolveRunCommandForFile("/work/index.js"), "node '/work/index.js'");
    assert.equal(resolveRunCommandForFile("/work/index.mjs"), "node '/work/index.mjs'");
    assert.equal(resolveRunCommandForFile("/work/index.cjs"), "node '/work/index.cjs'");
    assert.equal(resolveRunCommandForFile("/work/build.sh"), "bash '/work/build.sh'");
    assert.equal(resolveRunCommandForFile("/work/main.ts"), "npx tsx '/work/main.ts'");
    assert.equal(resolveRunCommandForFile("/work/main.mts"), "npx tsx '/work/main.mts'");
    assert.equal(resolveRunCommandForFile("/work/main.cts"), "npx tsx '/work/main.cts'");
    assert.equal(resolveRunCommandForFile("/work/UPPER.PY"), "python3 '/work/UPPER.PY'");
  });

  test("strictly POSIX single-quotes spaces, single quotes, and command injection payloads", () => {
    assert.equal(
      resolveRunCommandForFile("/tmp/my folder/it's test.py"),
      "python3 '/tmp/my folder/it'\\''s test.py'",
    );
    assert.equal(
      resolveRunCommandForFile("/tmp/$(whoami); rm -rf x.sh"),
      "bash '/tmp/$(whoami); rm -rf x.sh'",
    );
    assert.equal(
      resolveRunCommandForFile("/tmp/`id`\"$HOME\".js"),
      "node '/tmp/`id`\"$HOME\".js'",
    );
    assert.equal(posixShellQuote("a'b'c"), "'a'\\''b'\\''c'");
  });

  test("returns null for unsupported extensions, dotfiles, and invalid paths", () => {
    assert.equal(resolveRunCommandForFile("/work/README.md"), null);
    assert.equal(resolveRunCommandForFile("/work/package.json"), null);
    assert.equal(resolveRunCommandForFile("/work/logo.png"), null);
    assert.equal(resolveRunCommandForFile("/work/Makefile"), null);
    assert.equal(resolveRunCommandForFile("/work/.sh"), null);
    assert.equal(resolveRunCommandForFile("/work/bad\0path.py"), null);
    assert.equal(resolveRunCommandForFile(""), null);
    assert.equal(resolveRunCommandForFile("   "), null);
    assert.equal(resolveRunCommandForFile(null), null);
    assert.equal(resolveRunCommandForFile(undefined), null);

    assert.equal(getRunUnsupportedMessage(null), NO_ACTIVE_FILE_MESSAGE);
    assert.equal(getRunUnsupportedMessage("/work/README.md"), UNSUPPORTED_RUN_FILE_MESSAGE);
  });
});

describe("P3-2 debugStore lifecycle and error passthrough", () => {
  test("lists, starts, receives events, sends requests, and stops a real DAP session", async () => {
    const mock = createMockDebugPort();
    const store = createDebugStore({ port: mock.port, isDesktopRuntime: true });
    let notifications = 0;
    const unsubscribe = store.subscribe(() => {
      notifications += 1;
    });

    const list = await store.refreshAdapters();
    assert.equal(mock.calls.lists, 1);
    assert.equal(list.length, 4);
    assert.deepEqual(store.getSnapshot().activeAdapterIds, []);

    await store.startSession({
      adapterId: "python",
      cwd: "/repo",
      program: "/repo/main.py",
      programArgs: ["--flag"],
    });
    assert.equal(mock.calls.starts.length, 1);
    assert.deepEqual(mock.calls.starts[0].config, {
      adapterId: "python",
      command: "",
      args: [],
      cwd: "/repo",
    });
    assert.equal(store.getSnapshot().status, "running");
    assert.deepEqual(store.getSnapshot().activeAdapterIds, ["python"]);

    mock.emit({ kind: "started", adapter: "python" });
    mock.emit({
      kind: "message",
      data: JSON.stringify({
        type: "event",
        event: "output",
        body: { category: "stdout", output: "hello from dap\n" },
      }),
    });
    mock.emit({
      kind: "message",
      data: JSON.stringify({
        type: "event",
        event: "stopped",
        body: { reason: "breakpoint", threadId: 7 },
      }),
    });

    let snap = store.getSnapshot();
    assert.equal(snap.status, "stopped");
    assert.equal(snap.sessions.python.threadId, 7);
    assert.equal(snap.sessions.python.stopReason, "breakpoint");
    assert.ok(snap.logs.some((entry) => entry.level === "stdout" && entry.message === "hello from dap"));

    const seq = await store.sendRequest("python", "continue", { threadId: 7 });
    assert.equal(seq, 1);
    assert.equal(mock.calls.sends.length, 1);
    assert.equal(mock.calls.sends[0].adapterId, "python");
    assert.deepEqual(JSON.parse(mock.calls.sends[0].message), {
      seq: 1,
      type: "request",
      command: "continue",
      arguments: { threadId: 7 },
    });

    await store.stopSession("python");
    assert.equal(mock.calls.stops.length, 1);
    assert.deepEqual(mock.calls.stops[0], { adapterId: "python" });
    snap = store.getSnapshot();
    assert.deepEqual(snap.activeAdapterIds, []);
    assert.equal(snap.status, "idle");
    assert.ok(notifications > 0);

    unsubscribe();
    store.dispose();
  });

  test("surfaces real IPC errors honestly on list, start, send, and stop failures", async () => {
    const mock = createMockDebugPort({
      async dapList() {
        throw new Error("dap_list failed");
      },
      async dapStart() {
        throw new Error("debugpy not installed");
      },
      async dapSend() {
        throw new Error("adapter pipe closed");
      },
      async dapStop() {
        throw new Error("stop permission denied");
      },
    });
    const store = createDebugStore({ port: mock.port, isDesktopRuntime: true });

    await assert.rejects(() => store.refreshAdapters(), /dap_list failed/);
    assert.equal(store.getSnapshot().lastError, "dap_list failed");

    await assert.rejects(
      () => store.startSession({ adapterId: "python", program: "/repo/main.py" }),
      /debugpy not installed/,
    );
    assert.equal(store.getSnapshot().status, "error");
    assert.equal(store.getSnapshot().lastError, "debugpy not installed");
    assert.deepEqual(store.getSnapshot().activeAdapterIds, []);

    await assert.rejects(
      () => store.sendRequest("python", "initialize"),
      /adapter pipe closed/,
    );
    assert.equal(store.getSnapshot().lastError, "adapter pipe closed");

    await assert.rejects(
      () => store.stopSession("python"),
      /stop permission denied/,
    );
    assert.equal(store.getSnapshot().lastError, "stop permission denied");
    assert.ok(store.getSnapshot().logs.filter((entry) => entry.level === "error").length >= 4);

    store.dispose();
  });

  test("reports honest unavailable message in browser preview mode", async () => {
    const mock = createMockDebugPort();
    const store = createDebugStore({ port: mock.port, isDesktopRuntime: false });

    const list = await store.refreshAdapters();
    assert.deepEqual(list, []);
    assert.equal(mock.calls.lists, 0);

    await assert.rejects(
      () => store.startSession({ adapterId: "python" }),
      /网页预览模式/,
    );
    assert.equal(mock.calls.starts.length, 0);
    assert.match(store.getSnapshot().lastError ?? "", /网页预览模式/);
    store.dispose();
  });

  test("infers adapter by file extension and splits quoted command arguments", () => {
    assert.equal(inferAdapterForFile("/a/b.py"), "python");
    assert.equal(inferAdapterForFile("/a/b.go"), "go");
    assert.equal(inferAdapterForFile("/a/b.rs"), "lldb");
    assert.equal(inferAdapterForFile("/a/b.ts"), "node");
    assert.equal(inferAdapterForFile("/a/b.unknown"), "python");
    assert.deepEqual(splitCommandArgs(`--port 8080 --msg "hello world" 'a b'`), [
      "--port",
      "8080",
      "--msg",
      "hello world",
      "a b",
    ]);
  });
});

describe("P3-2 static wiring & visual token guards", () => {
  test("WindowFrame activates debug, run, and db buttons while keeping voice honestly disabled", () => {
    const windowFrameSrc = readFileSync(
      join(APP_ROOT, "src-next", "app", "WindowFrame.tsx"),
      "utf8",
    );
    // Debug and run buttons are no longer hardcoded disabled
    assert.equal(windowFrameSrc.includes("调试面板尚未接入"), false);
    assert.equal(windowFrameSrc.includes("暂不支持直接运行文件，请使用终端"), false);
    assert.match(windowFrameSrc, /data-ol-action="toggle-debug"/);
    assert.match(windowFrameSrc, /data-ol-action="run-active-file"/);
    assert.match(windowFrameSrc, /onToggleDebug\?\.\(\)/);
    assert.match(windowFrameSrc, /onRunActiveFile\?\.\(\)/);

    // Database button is now activated (P5-1) and no longer hardcoded disabled
    assert.equal(windowFrameSrc.includes("数据库工具尚未接入"), false);
    assert.match(windowFrameSrc, /data-ol-action="toggle-database"/);
    assert.match(windowFrameSrc, /onToggleDatabase\?\.\(\)/);

    // Voice button in ChatComposer remains honestly disabled
    const composerSrc = readFileSync(
      join(APP_ROOT, "src-next", "features", "chat", "ui", "ChatComposer.tsx"),
      "utf8",
    );
    assert.match(composerSrc, /<button\s+disabled\s+title="语音输入尚未接入"\s+className="wb-voice">/);
  });

  test("features/debug has zero hardcoded hex colors, zero cross-feature imports, and pure TS has no JSX barrel import", () => {
    const debugDir = join(APP_ROOT, "src-next", "features", "debug");
    for (const file of readdirSync(debugDir)) {
      const content = readFileSync(join(debugDir, file), "utf8");
      assert.equal(
        /#(?:[0-9a-fA-F]{3}|[0-9a-fA-F]{6}|[0-9a-fA-F]{8})\b/.test(content),
        false,
        `Hardcoded hex color found in features/debug/${file}`,
      );
      assert.equal(
        /from\s+["'][^"']*features\/(?!debug)/.test(content),
        false,
        `Cross-feature import found in features/debug/${file}`,
      );
      if (file.endsWith(".ts")) {
        assert.equal(
          /from\s+["']@\/shared["']/.test(content),
          false,
          `Pure TS file features/debug/${file} must not import @/shared barrel`,
        );
      }
    }

    const runFileSrc = readFileSync(join(APP_ROOT, "src-next", "app", "runFile.ts"), "utf8");
    assert.equal(/from\s+["']@\/shared["']/.test(runFileSrc), false);
  });

  test("ide.css removes unconditional dimmed opacity on run play button", () => {
    const ideCss = readFileSync(
      join(APP_ROOT, "src-next", "styles", "workbench", "ide.css"),
      "utf8",
    );
    assert.equal(ideCss.includes(".wb-run button:last-child { opacity:.36; }"), false);
  });
});
