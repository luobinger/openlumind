import { describe, test } from "node:test";
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import ts from "typescript";
import { register } from "tsx/esm/api";

register();

const APP_ROOT = fileURLToPath(new URL("../", import.meta.url));
const TERMINAL_FEATURE_DIR = join(APP_ROOT, "src-next", "features", "terminal");

const {
  BoundedAnsiBuffer,
  createAnsiBatchQueue,
  stripAnsiToPlainText,
} = await import("../src-next/features/terminal/ansiBuffer.ts");
const {
  isTermtaskNotStarted,
  resolveTermtaskStatus,
} = await import("../src-next/features/terminal/termtaskStatus.ts");
const { TerminalStore } = await import("../src-next/features/terminal/terminalStore.ts");
const {
  TERMINAL_PANEL_CONTRIBUTION,
  registerDefaultTerminalPanel,
} = await import("../src-next/features/terminal/defaultTerminalPanel.ts");
const { ContributionRegistry } = await import("../src-next/core/registry/registry.ts");

function collectTerminalSourceFiles(dir) {
  const files = [];
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = join(dir, entry.name);
    if (entry.isDirectory()) {
      files.push(...collectTerminalSourceFiles(full));
    } else if (entry.isFile() && /\.(ts|tsx|mts|js|jsx|mjs)$/.test(entry.name)) {
      files.push(full);
    }
  }
  return files.sort();
}

function createMockIpcPort() {
  const calls = {
    termOpen: [],
    termAttach: [],
    termWrite: [],
    termResize: [],
    termClose: [],
    termFlow: [],
    termCwd: [],
    termRetag: [],
    termAdopt: 0,
    termReviveTake: 0,
    termForegroundIds: 0,
    shellCapabilities: 0,
  };
  const channels = new Map();
  let nextBackendId = 100;

  let adoptedTerms = [];
  let reviveTerms = [];
  let foregroundIds = [100];
  let cwdMap = new Map();

  const port = {
    calls,
    setAdoptedTerms(list) {
      adoptedTerms = list;
    },
    setReviveTerms(list) {
      reviveTerms = list;
    },
    setForegroundIds(list) {
      foregroundIds = list;
    },
    setCwd(id, cwd) {
      cwdMap.set(id, cwd);
    },
    emitEvent(backendId, event) {
      const ch = channels.get(backendId);
      if (ch) {
        ch.onmessage(event);
      }
    },
    async termOpen(args) {
      calls.termOpen.push(args);
      const id = ++nextBackendId;
      channels.set(id, args.onEvent);
      return id;
    },
    async termAttach(args) {
      calls.termAttach.push(args);
      channels.set(args.id, args.onEvent);
    },
    async termWrite(args) {
      calls.termWrite.push(args);
    },
    async termResize(args) {
      calls.termResize.push(args);
    },
    async termClose(args) {
      calls.termClose.push(args);
      channels.delete(args.id);
    },
    async termAdopt() {
      calls.termAdopt += 1;
      return adoptedTerms;
    },
    async termCwd(args) {
      calls.termCwd.push(args);
      return cwdMap.get(args.id) ?? "/workspace/demo";
    },
    async termFlow(args) {
      calls.termFlow.push(args);
    },
    async termForegroundIds() {
      calls.termForegroundIds += 1;
      return foregroundIds;
    },
    async termReviveTake() {
      calls.termReviveTake += 1;
      return reviveTerms;
    },
    async termRetag(args) {
      calls.termRetag.push(args);
    },
    async shellCapabilities() {
      calls.shellCapabilities += 1;
      return {
        default: {
          program: "/bin/zsh",
          oneshot: ["-lc"],
          interactive: ["-i"],
          kind: "zsh",
          label: "zsh",
        },
        bash: null,
        pwsh: null,
      };
    },
    createChannel(onmessage) {
      return { onmessage };
    },
  };

  return port;
}

describe("P3-B ansiBuffer", () => {
  test("strips ANSI SGR/OSC sequences and honors CR + EL overwrite semantics", () => {
    const raw =
      "\x1b]0;build\x07" +
      "\x1b[32mCompiling\x1b[0m foo\r\n" +
      "  Compiling serde v1.0.200\x1b[2K\r    Finished release";
    const plain = stripAnsiToPlainText(raw);
    assert.equal(plain, "Compiling foo\n    Finished release");
  });

  test("evicts oldest chunks when exceeding maxBytes or maxLines", () => {
    const buf = new BoundedAnsiBuffer({ maxLines: 5, maxBytes: 128 });
    for (let i = 1; i <= 20; i += 1) {
      buf.append(`line-${i}: payload\n`);
    }
    const stats = buf.getStats();
    assert.ok(stats.totalBytes <= 128, `expected totalBytes <= 128, got ${stats.totalBytes}`);
    assert.ok(stats.lineCount <= 5, `expected lineCount <= 5, got ${stats.lineCount}`);
    assert.ok(stats.droppedBytes > 0);
    assert.ok(stats.droppedLines > 0);
    const text = buf.getPlainText();
    assert.match(text, /line-20: payload/);
    assert.doesNotMatch(text, /line-1: payload/);
  });

  test("slices single oversized chunk tail without exceeding maxBytes", () => {
    const buf = new BoundedAnsiBuffer({ maxLines: 100, maxBytes: 64 });
    buf.append("A".repeat(200));
    const stats = buf.getStats();
    assert.equal(stats.totalBytes, 64);
    assert.equal(buf.getRawText(), "A".repeat(64));
  });

  test("batch queue coalesces rapid chunks and cancels timer on dispose", async () => {
    const flushed = [];
    const queue = createAnsiBatchQueue({
      flushIntervalMs: 10,
      onFlush: (combined) => flushed.push(combined),
    });
    queue.enqueue("hello ");
    queue.enqueue("world");
    assert.equal(queue.pendingCount(), 2);
    await new Promise((r) => setTimeout(r, 25));
    assert.deepEqual(flushed, ["hello world"]);

    queue.enqueue("should-not-flush");
    queue.dispose();
    await new Promise((r) => setTimeout(r, 25));
    assert.deepEqual(flushed, ["hello world"]);
  });
});

describe("P3-B termtaskStatus", () => {
  test("maps not_started to starting (waiting state) and never failed", () => {
    assert.equal(isTermtaskNotStarted({ status: "not_started" }), true);
    assert.equal(isTermtaskNotStarted({ termtaskStarting: true }), true);

    const view = resolveTermtaskStatus({ status: "not_started", command: "npm test" });
    assert.equal(view.kind, "starting");
    assert.equal(view.isError, false);
    assert.equal(view.isActive, true);
    assert.equal(view.blocksCompletion, true);
    assert.equal(view.tone, "warning");
  });

  test("maps shell_exited to explicit error state and never treats null exitCode as 0", () => {
    assert.equal(isTermtaskNotStarted({ status: "not_started", shellExited: true }), false);

    const view = resolveTermtaskStatus({ status: "shell_exited", exitCode: null });
    assert.equal(view.kind, "shell_exited");
    assert.equal(view.isError, true);
    assert.equal(view.blocksCompletion, true);
    assert.equal(view.exitCode, null);
    assert.match(view.detail, /退出状态未知/);
  });

  test("maps running, completed, failed, and cancelled accurately", () => {
    assert.equal(resolveTermtaskStatus({ running: true }).kind, "running");
    assert.equal(resolveTermtaskStatus({ completed: true, ok: true, exitCode: 0 }).kind, "completed");
    assert.equal(resolveTermtaskStatus({ exitCode: 2 }).kind, "failed");
    assert.equal(resolveTermtaskStatus({ cancelled: true }).kind, "failed");
    assert.equal(resolveTermtaskStatus(null).kind, "idle");
  });
});

describe("P3-B terminalStore", () => {
  test("bootstraps adopt + revive + attach + cwd + flow + resize + exit + dispose", async () => {
    const mockIpc = createMockIpcPort();
    mockIpc.setAdoptedTerms([
      { id: 42, label: "Adopted Shell", cwd: "/tmp", cols: 100, rows: 30, meta: null },
    ]);
    mockIpc.setCwd(42, "/repo/openlumind");
    mockIpc.setReviveTerms([
      {
        label: "Revived Build",
        cwd: "/repo/openlumind",
        content: "previous output\r\n",
        savedAt: 1700000000,
        meta: null,
      },
    ]);

    const store = new TerminalStore({
      ipc: mockIpc,
      batchFlushMs: 0,
      resizeThrottleMs: 10,
    });

    await store.bootstrap();
    let snap = store.getSnapshot();
    assert.equal(snap.bootstrapped, true);
    assert.equal(snap.sessions.length, 2);
    assert.equal(snap.reviveCount, 1);
    assert.equal(mockIpc.calls.termAttach.length, 1);
    assert.equal(mockIpc.calls.termAttach[0].id, 42);
    assert.equal(snap.sessions[0].cwd, "/repo/openlumind");
    assert.equal(snap.sessions[1].revived, true);
    assert.match(snap.sessions[1].previewText, /previous output/);

    // 流控暂停与恢复（term_flow）
    const adoptedId = snap.sessions[0].id;
    await store.setFlowPaused(adoptedId, true);
    assert.equal(store.getSnapshot().sessions[0].paused, true);
    assert.deepEqual(mockIpc.calls.termFlow.at(-1), { id: 42, paused: true });

    await store.setFlowPaused(adoptedId, false);
    assert.equal(store.getSnapshot().sessions[0].paused, false);
    assert.deepEqual(mockIpc.calls.termFlow.at(-1), { id: 42, paused: false });

    // 创建新会话：初始 not_started -> 收到数据后切为 running -> 退出后更新状态
    const createdId = await store.createSession({ cwd: "/repo/app", label: "Test Term" });
    const createdBackendId = store.getSnapshot().sessions.find((s) => s.id === createdId).backendId;
    assert.ok(typeof createdBackendId === "number");
    assert.equal(
      store.getSnapshot().sessions.find((s) => s.id === createdId).termtask.kind,
      "starting",
    );

    const streamed = [];
    const outputSub = store.onOutput(createdId, (chunk) => streamed.push(chunk));
    mockIpc.emitEvent(createdBackendId, { kind: "data", data: "\x1b[32mready\x1b[0m\r\n" });
    assert.deepEqual(streamed, ["\x1b[32mready\x1b[0m\r\n"]);
    assert.equal(
      store.getSnapshot().sessions.find((s) => s.id === createdId).termtask.kind,
      "running",
    );

    // 节流 resize
    store.resizeSession(createdId, 120, 40);
    await new Promise((r) => setTimeout(r, 25));
    assert.deepEqual(mockIpc.calls.termResize.at(-1), {
      id: createdBackendId,
      cols: 120,
      rows: 40,
    });

    // 退出事件（未知退出码 -> shell_exited）
    mockIpc.emitEvent(createdBackendId, {
      kind: "exit",
      code: null,
      signal: null,
      reason: "read_error",
      error: "pty disconnected",
    });
    const exitedSession = store.getSnapshot().sessions.find((s) => s.id === createdId);
    assert.equal(exitedSession.exited, true);
    assert.equal(exitedSession.termtask.kind, "shell_exited");

    outputSub.dispose();
    await store.closeSession(adoptedId);
    assert.equal(mockIpc.calls.termClose.some((c) => c.id === 42), true);

    store.dispose();
    assert.equal(store.isDisposed, true);
    assert.equal(store.getSnapshot().sessions.length, 0);
  });

  test("creates read-only preview session when running outside Tauri desktop runtime", async () => {
    const store = new TerminalStore({ isDesktopRuntime: () => false });
    await store.bootstrap();
    const snap = store.getSnapshot();
    assert.equal(snap.desktopRuntime, false);
    assert.equal(snap.sessions.length, 1);
    assert.equal(snap.sessions[0].label, "Terminal 1");
    assert.equal(snap.sessions[0].previewText, "");
    store.dispose();
  });

  test("syncs defaultCwd for new sessions, renames via termRetag, and manages revive banner", async () => {
    const mockIpc = createMockIpcPort();
    mockIpc.setAdoptedTerms([
      { id: 7, label: "Server", cwd: "/repo/a", cols: 80, rows: 24, meta: null },
    ]);
    mockIpc.setReviveTerms([
      {
        label: "Prev Build",
        cwd: "/repo/a",
        content: "build log\r\n",
        savedAt: 1700000001,
        meta: null,
      },
    ]);

    const store = new TerminalStore({
      ipc: mockIpc,
      defaultCwd: "/repo/initial",
      batchFlushMs: 0,
    });
    assert.equal(store.getSnapshot().defaultCwd, "/repo/initial");

    await store.bootstrap();
    assert.equal(store.getSnapshot().reviveBannerVisible, true);
    assert.equal(store.getSnapshot().adoptedCount, 1);
    assert.equal(store.getSnapshot().reviveCount, 1);

    store.dismissReviveBanner();
    assert.equal(store.getSnapshot().reviveBannerVisible, false);

    // Update defaultCwd as workspaceStore.rootPath changes
    store.setDefaultCwd("/repo/next-project");
    assert.equal(store.getSnapshot().defaultCwd, "/repo/next-project");

    const newId = await store.createSession();
    assert.equal(mockIpc.calls.termOpen.at(-1).cwd, "/repo/next-project");
    // Wait for refreshCwd microtask; since mock returns /workspace/demo by default, check termOpen arg
    // and verify created session uses defaultCwd before async termCwd override.
    assert.ok(store.getSnapshot().sessions.find((s) => s.id === newId));

    // Rename live session triggers termRetag
    await store.renameSession(newId, "Dev Server");
    assert.equal(store.getSnapshot().sessions.find((s) => s.id === newId).label, "Dev Server");
    assert.deepEqual(mockIpc.calls.termRetag.at(-1), {
      id: mockIpc.calls.termOpen.at(-1) ? store.getSnapshot().sessions.find((s) => s.id === newId).backendId : null,
      label: "Dev Server",
      meta: null,
    });

    // Rescan deduplicates already-adopted backendId=7 and picks up new revive item
    mockIpc.setReviveTerms([
      {
        label: "Second Revive",
        cwd: "/repo/next-project",
        content: "restored\r\n",
        savedAt: 1700000002,
        meta: null,
      },
    ]);
    const synced = await store.syncReviveAndAdopt();
    assert.equal(synced.adopted, 0);
    assert.equal(synced.revived, 1);
    assert.equal(store.getSnapshot().reviveBannerVisible, true);

    store.dispose();
  });
});

describe("P3-B defaultTerminalPanel & static bundle guards", () => {
  test("registers terminal bottom panel contribution and supports hot dispose", () => {
    const registry = new ContributionRegistry();
    const disposable = registerDefaultTerminalPanel(registry);

    const registered = registry.get(TERMINAL_PANEL_CONTRIBUTION.id);
    assert.ok(registered);
    assert.equal(registered.position, "bottom");
    assert.equal(registered.title, "终端");

    disposable.dispose();
    assert.equal(registry.get("terminal"), undefined);
  });

  test("features/terminal/** has zero static non-type @xterm/* imports, zero hex colors, and zero dangerouslySetInnerHTML", () => {
    const files = collectTerminalSourceFiles(TERMINAL_FEATURE_DIR);
    assert.ok(files.length >= 5, `expected >= 5 files in features/terminal, got ${files.length}`);

    for (const filePath of files) {
      const code = readFileSync(filePath, "utf8");
      const kind = filePath.endsWith(".tsx") ? ts.ScriptKind.TSX : ts.ScriptKind.TS;
      const sf = ts.createSourceFile(filePath, code, ts.ScriptTarget.Latest, true, kind);

      ts.forEachChild(sf, (node) => {
        if (ts.isImportDeclaration(node) && ts.isStringLiteral(node.moduleSpecifier)) {
          const spec = node.moduleSpecifier.text;
          const isTypeOnly = node.importClause?.isTypeOnly === true;
          if (spec.startsWith("@xterm/") && !isTypeOnly) {
            assert.fail(
              `${filePath}: forbidden top-level non-type static import "${spec}" — would leak @xterm into main chunk`,
            );
          }
          if (spec.startsWith("@tauri-apps/")) {
            assert.fail(`${filePath}: forbidden direct @tauri-apps import "${spec}"`);
          }
          if (spec.includes("../agent/") || spec.includes("termtaskState")) {
            assert.fail(`${filePath}: forbidden cross-feature import "${spec}"`);
          }
        }
      });

      assert.equal(
        /#[0-9a-fA-F]{3,8}\b/.test(code),
        false,
        `${filePath}: must not contain hardcoded hex color values`,
      );
      assert.equal(
        /dangerouslySetInnerHTML/.test(code),
        false,
        `${filePath}: must not use dangerouslySetInnerHTML`,
      );
    }

    const panelSrc = readFileSync(join(TERMINAL_FEATURE_DIR, "TerminalPanel.tsx"), "utf8");
    assert.match(panelSrc, /新建终端（当前项目目录）/);
    assert.match(panelSrc, /data-ol-terminal-revive-banner/);
    assert.match(panelSrc, /renameSession/);
    assert.match(panelSrc, /id="terminalPanel"/);
    assert.match(panelSrc, /terminal-panel__head/);
    assert.match(panelSrc, /id="termTabBar"/);
    assert.match(panelSrc, /term-tab__label/);
    assert.match(panelSrc, /id="terminalBody"/);
    assert.match(panelSrc, /id="termSplitBtn"/);
    assert.match(panelSrc, /id="termNewBtn"/);
    assert.match(panelSrc, /id="termMaxBtn"/);
    assert.match(panelSrc, /id="terminalClose"/);
    assert.doesNotMatch(panelSrc, /只读预览/);
    assert.doesNotMatch(panelSrc, />CWD</);
  });
});
