import { describe, test } from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readdirSync, readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import ts from "typescript";
import { register } from "tsx/esm/api";

register();

const APP_ROOT = resolve(fileURLToPath(new URL("..", import.meta.url)));
const EDITOR_DIR = join(APP_ROOT, "src-next", "features", "editor");

const { createContributionRegistries } = await import(
  "../src-next/core/registry/index.ts"
);

const {
  createEditorStore,
  inferLanguageFromPath,
  createLspClient,
  parseProblems,
  createDapClient,
  EDITOR_PANEL_ID,
  registerDefaultEditorPanel,
} = await import("../src-next/features/editor/index.ts");

function sha256Hex(text) {
  return createHash("sha256").update(text, "utf8").digest("hex");
}

function createMemoryFilePort(initialFiles = {}) {
  const disk = new Map(Object.entries(initialFiles));
  return {
    disk,
    async readTextFile(path) {
      if (!disk.has(path)) {
        throw new Error(`File not found: ${path}`);
      }
      return disk.get(path);
    },
    async writeTextFileIfUnchangedHashed({ path, expectedSha256, content }) {
      const current = disk.get(path);
      if (current === undefined) {
        if (expectedSha256 !== null && expectedSha256 !== undefined) {
          throw new Error("[CONFLICT] file was deleted after it was read");
        }
        disk.set(path, content);
        return sha256Hex(content);
      }
      const currentHash = sha256Hex(current);
      if (!expectedSha256 || currentHash.toLowerCase() !== expectedSha256.trim().toLowerCase()) {
        throw new Error("[CONFLICT] file changed after it was read");
      }
      disk.set(path, content);
      return sha256Hex(content);
    },
    async writeTextFile({ path, content }) {
      disk.set(path, content);
    },
  };
}

function collectEditorFiles(dir) {
  const results = [];
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = join(dir, entry.name);
    if (entry.isDirectory()) {
      results.push(...collectEditorFiles(full));
    } else if (entry.isFile() && /\.(ts|tsx|css)$/.test(entry.name)) {
      results.push(full);
    }
  }
  return results;
}

describe("editorStore", () => {
  test("infers languages and deduplicates open tabs while preserving frozen snapshots", async () => {
    assert.equal(inferLanguageFromPath("/repo/src/main.rs"), "rust");
    assert.equal(inferLanguageFromPath("/repo/app.tsx"), "typescript");
    assert.equal(inferLanguageFromPath("/repo/Dockerfile"), "dockerfile");
    assert.equal(inferLanguageFromPath("/repo/notes"), "plaintext");

    const port = createMemoryFilePort({
      "/repo/a.ts": "const a = 1;\n",
      "/repo/b.py": "print('b')\n",
    });
    const store = createEditorStore({ filePort: port });

    const snap0 = store.getSnapshot();
    assert.equal(Object.isFrozen(snap0), true);
    assert.equal(snap0.tabs.length, 0);

    const tabA = await store.openFile("/repo/a.ts");
    assert.equal(tabA.language, "typescript");
    assert.equal(tabA.dirty, false);

    await store.openFile("/repo/b.py");
    assert.equal(store.getSnapshot().activeTabId, "/repo/b.py");

    // Re-opening a.ts should deduplicate and activate without duplicating tab
    await store.openFile("/repo/a.ts");
    const snap = store.getSnapshot();
    assert.equal(snap.tabs.length, 2);
    assert.equal(snap.activeTabId, "/repo/a.ts");

    store.closeOtherTabs("/repo/b.py");
    assert.equal(store.getSnapshot().tabs.length, 1);
    assert.equal(store.getSnapshot().activeTabId, "/repo/b.py");

    store.dispose();
  });

  test("tracks dirty state, clears on save, and rejects silent overwrite on external hash conflict", async () => {
    const port = createMemoryFilePort({
      "/repo/app.ts": "export const v = 1;\n",
    });
    const store = createEditorStore({ filePort: port });

    await store.openFile("/repo/app.ts");
    assert.equal(store.updateContent("/repo/app.ts", "export const v = 2;\n"), true);
    assert.equal(store.getSnapshot().activeTab?.dirty, true);

    const saveOk = await store.saveTab("/repo/app.ts");
    assert.equal(saveOk.status, "saved");
    assert.equal(store.getSnapshot().activeTab?.dirty, false);
    assert.equal(port.disk.get("/repo/app.ts"), "export const v = 2;\n");

    // Edit again in memory
    store.updateContent("/repo/app.ts", "export const v = 3;\n");
    assert.equal(store.getSnapshot().activeTab?.dirty, true);

    // Simulate external modification on disk
    port.disk.set("/repo/app.ts", "export const v = 999; // external\n");

    const saveConflict = await store.saveTab("/repo/app.ts");
    assert.equal(saveConflict.status, "conflict");
    // Must NOT overwrite external disk content
    assert.equal(port.disk.get("/repo/app.ts"), "export const v = 999; // external\n");
    assert.equal(store.getSnapshot().activeTab?.dirty, true);
    assert.ok(store.getSnapshot().activeTab?.conflict);

    // Reloading resolves conflict and picks up disk content
    const reloaded = await store.reloadTab("/repo/app.ts");
    assert.equal(reloaded?.content, "export const v = 999; // external\n");
    assert.equal(reloaded?.dirty, false);
    assert.equal(reloaded?.conflict, null);

    store.dispose();
  });

  test("supports reloadFile by path, force overwrite on conflict, and revealLocation with monotonic nonce", async () => {
    const port = createMemoryFilePort({
      "/repo/target.ts": "line1\nline2\nline3\n",
    });
    const store = createEditorStore({ filePort: port });

    // reloadFile on unopened path returns null
    assert.equal(await store.reloadFile("/repo/missing.ts"), null);

    await store.revealLocation("/repo/target.ts", 3, 5);
    let snap = store.getSnapshot();
    assert.equal(snap.activeTab?.path, "/repo/target.ts");
    assert.equal(snap.activeTab?.cursorLine, 3);
    assert.equal(snap.activeTab?.cursorColumn, 5);
    assert.equal(snap.revealTarget?.line, 3);
    assert.equal(snap.revealTarget?.column, 5);
    const firstNonce = snap.revealTarget?.nonce;

    // Stale nonce must not clear a newer reveal target
    await store.revealLocation("/repo/target.ts", 2, 1);
    const secondNonce = store.getSnapshot().revealTarget?.nonce;
    assert.ok(secondNonce > firstNonce);
    store.clearRevealTarget(firstNonce);
    assert.equal(store.getSnapshot().revealTarget?.nonce, secondNonce);
    store.clearRevealTarget(secondNonce);
    assert.equal(store.getSnapshot().revealTarget, null);

    // Conflict -> force overwrite writes disk content and updates baseline hash
    store.updateContent("/repo/target.ts", "local edit\n");
    port.disk.set("/repo/target.ts", "external edit\n");
    const conflictRes = await store.saveTab("/repo/target.ts");
    assert.equal(conflictRes.status, "conflict");

    const overwriteRes = await store.saveTab("/repo/target.ts", { force: true, overwrite: true });
    assert.equal(overwriteRes.status, "saved");
    assert.equal(port.disk.get("/repo/target.ts"), "local edit\n");
    assert.equal(store.getSnapshot().activeTab?.conflict, null);
    assert.equal(store.getSnapshot().activeTab?.dirty, false);

    // External change -> reloadFile refreshes disk content
    port.disk.set("/repo/target.ts", "reloaded from disk\n");
    const reloaded = await store.reloadFile("/repo/target.ts");
    assert.equal(reloaded?.content, "reloaded from disk\n");
    assert.equal(reloaded?.dirty, false);

    store.dispose();
  });
});

describe("lspClient", () => {
  test("queries server status with request deduplication and manages URI diagnostics", async () => {
    let statusCalls = 0;
    const client = createLspClient({
      port: {
        async serverStatus({ lang }) {
          statusCalls += 1;
          return {
            lang,
            command: "rust-analyzer",
            installed: true,
            path: "/usr/local/bin/rust-analyzer",
            installHint: null,
          };
        },
        async install() {},
      },
    });

    const [s1, s2] = await Promise.all([
      client.checkServerStatus("rust", { workspace: "/repo" }),
      client.checkServerStatus("rust", { workspace: "/repo" }),
    ]);
    assert.equal(statusCalls, 1);
    assert.equal(s1.installed, true);
    assert.equal(s2.command, "rust-analyzer");

    const mapped = client.applyPublishDiagnostics("/repo/src/lib.rs", [
      {
        range: { start: { line: 4, character: 2 }, end: { line: 4, character: 10 } },
        severity: 1,
        code: "E0425",
        source: "rustc",
        message: "cannot find value `x` in this scope",
      },
      {
        range: { start: { line: 8, character: 0 }, end: { line: 8, character: 5 } },
        severity: 2,
        message: "unused variable",
      },
    ]);

    assert.equal(mapped.length, 2);
    assert.equal(mapped[0]?.line, 5);
    assert.equal(mapped[0]?.column, 3);
    assert.equal(mapped[0]?.severity, "error");
    assert.equal(client.getDiagnosticCounts("/repo/src/lib.rs").error, 1);
    assert.equal(client.getDiagnosticCounts("/repo/src/lib.rs").warning, 1);

    client.clearDiagnostics("/repo/src/lib.rs");
    assert.equal(client.getDiagnostics("/repo/src/lib.rs").length, 0);
    assert.equal(client.getDiagnosticCounts().total, 0);

    client.dispose();
  });

  test("extracts line and column from compiler problem outputs", () => {
    const tscOut = "src/index.ts(12,5): error TS2322: Type 'string' is not assignable to type 'number'.";
    const rustOut = "error[E0308]: mismatched types\n --> src/main.rs:24:9";
    const problems = parseProblems(`${tscOut}\n${rustOut}`);

    assert.equal(problems.length, 2);
    assert.deepEqual(
      problems.map((p) => ({ file: p.file, line: p.line, col: p.col, severity: p.severity })),
      [
        { file: "src/index.ts", line: 12, col: 5, severity: "error" },
        { file: "src/main.rs", line: 24, col: 9, severity: "error" },
      ],
    );
  });
});

describe("dapClient", () => {
  test("manages breakpoints and debug session lifecycle", async () => {
    const sentMessages = [];
    let emitAdapterEvent = null;
    let stopCalls = 0;

    const dap = createDapClient({
      port: {
        async dapStart({ onEvent }) {
          emitAdapterEvent = (ev) => onEvent.onmessage?.(ev);
        },
        async dapSend({ adapterId, message }) {
          const parsed = JSON.parse(message);
          sentMessages.push({ adapterId, parsed });
          // Immediately reply to request
          emitAdapterEvent?.({
            kind: "message",
            data: JSON.stringify({
              type: "response",
              request_seq: parsed.seq,
              success: true,
              command: parsed.command,
              body: { allThreadsContinued: true },
            }),
          });
        },
        async dapStop() {
          stopCalls += 1;
        },
        async dapList() {
          return [{ adapter: "codelldb", running: true }];
        },
        createEventChannel(handler) {
          return { onmessage: handler };
        },
      },
    });

    assert.equal(dap.toggleBreakpoint("/repo/main.rs", 15), true);
    assert.equal(dap.getBreakpoints("/repo/main.rs").length, 1);
    assert.equal(dap.toggleBreakpoint("/repo/main.rs", 15), false);
    assert.equal(dap.getBreakpoints("/repo/main.rs").length, 0);

    dap.addBreakpoint("/repo/main.rs", 42, "i > 3");
    assert.equal(dap.getBreakpoints("/repo/main.rs")[0]?.condition, "i > 3");

    await dap.startSession({
      adapterId: "codelldb",
      command: "codelldb",
      args: [],
      cwd: "/repo",
    });
    assert.equal(dap.getSnapshot().status, "running");

    emitAdapterEvent?.({
      kind: "message",
      data: JSON.stringify({
        type: "event",
        event: "stopped",
        body: { reason: "breakpoint", threadId: 7 },
      }),
    });
    assert.equal(dap.getSnapshot().status, "stopped");
    assert.equal(dap.getSnapshot().threadId, 7);

    const contRes = await dap.continueExecution();
    assert.deepEqual(contRes, { allThreadsContinued: true });
    assert.equal(sentMessages[0]?.parsed.command, "continue");
    assert.equal(sentMessages[0]?.parsed.arguments.threadId, 7);

    await dap.stopSession();
    assert.equal(stopCalls, 1);
    assert.equal(dap.getSnapshot().status, "terminated");

    dap.dispose();
  });
});

describe("defaultEditorPanel & bundle isolation guards", () => {
  test("registers editor panel into ContributionRegistry and supports hot disposal", () => {
    const registries = createContributionRegistries();
    const reg = registerDefaultEditorPanel(registries.panels);

    const item = registries.panels.get(EDITOR_PANEL_ID);
    assert.ok(item);
    assert.equal(item.position, "left");
    assert.equal(typeof item.loadComponent, "function");

    reg.dispose();
    assert.equal(registries.panels.get(EDITOR_PANEL_ID), undefined);
  });

  test("forbids any non-type-only top-level static import of monaco-editor in features/editor", () => {
    const files = collectEditorFiles(EDITOR_DIR);
    assert.ok(files.length >= 5);

    for (const filePath of files) {
      const source = readFileSync(filePath, "utf8");
      assert.equal(
        /dangerouslySetInnerHTML/.test(source),
        false,
        `Forbidden dangerouslySetInnerHTML in ${filePath}`,
      );
      assert.equal(
        /#[0-9a-fA-F]{3,8}\b/.test(source),
        false,
        `Forbidden hardcoded hex color in ${filePath}`,
      );

      if (!/\.(ts|tsx)$/.test(filePath)) continue;

      const sf = ts.createSourceFile(
        filePath,
        source,
        ts.ScriptTarget.Latest,
        true,
        filePath.endsWith(".tsx") ? ts.ScriptKind.TSX : ts.ScriptKind.TS,
      );

      for (const stmt of sf.statements) {
        if (
          ts.isImportDeclaration(stmt) &&
          ts.isStringLiteral(stmt.moduleSpecifier) &&
          (stmt.moduleSpecifier.text === "monaco-editor" ||
            stmt.moduleSpecifier.text.startsWith("monaco-editor/"))
        ) {
          const isTypeOnly = stmt.importClause?.isTypeOnly === true;
          assert.equal(
            isTypeOnly,
            true,
            `Forbidden static non-type import from "${stmt.moduleSpecifier.text}" in ${filePath}`,
          );
        }
        if (
          ts.isExportDeclaration(stmt) &&
          stmt.moduleSpecifier &&
          ts.isStringLiteral(stmt.moduleSpecifier) &&
          (stmt.moduleSpecifier.text === "monaco-editor" ||
            stmt.moduleSpecifier.text.startsWith("monaco-editor/"))
        ) {
          assert.equal(
            stmt.isTypeOnly === true,
            true,
            `Forbidden static non-type re-export from "${stmt.moduleSpecifier.text}" in ${filePath}`,
          );
        }
      }
    }
  });

  test("P3-FIX: EditorPanel enables automaticLayout, ResizeObserver layout(), and minWidth: 0 overflow-hidden", () => {
    const editorPanelSrc = readFileSync(
      join(APP_ROOT, "src-next", "features", "editor", "EditorPanel.tsx"),
      "utf8",
    );
    assert.match(editorPanelSrc, /automaticLayout:\s*true/);
    assert.match(editorPanelSrc, /ResizeObserver/);
    assert.match(editorPanelSrc, /instance\.layout\(\)/);
    assert.match(editorPanelSrc, /minWidth:\s*0/);
  });

  test("UI-1: EditorPanel syncs Monaco light/dark theme via setTheme and App passes resolvedTheme", () => {
    const editorPanelSrc = readFileSync(
      join(APP_ROOT, "src-next", "features", "editor", "EditorPanel.tsx"),
      "utf8",
    );
    assert.match(editorPanelSrc, /readonly theme\?:\s*"light"\s*\|\s*"dark"/);
    assert.match(editorPanelSrc, /setTheme\s*\(/);
    assert.match(editorPanelSrc, /"vs-dark"\s*:\s*"vs"/);

    const appSrc = readFileSync(join(APP_ROOT, "src-next", "app", "App.tsx"), "utf8");
    assert.match(appSrc, /theme=\{prefsSnapshot\.resolvedTheme\}/);
  });

  test("P1-3: EditorPanel handles conflict reload/overwrite, revealLocation Monaco jump, and real LSP status/install", () => {
    const editorPanelSrc = readFileSync(
      join(APP_ROOT, "src-next", "features", "editor", "EditorPanel.tsx"),
      "utf8",
    );
    assert.match(editorPanelSrc, /重载磁盘/);
    assert.match(editorPanelSrc, /强制覆盖/);
    assert.match(editorPanelSrc, /revealLineInCenter\s*\(/);
    assert.match(editorPanelSrc, /setPosition\s*\(/);
    assert.match(editorPanelSrc, /instance\.focus\s*\(/);
    assert.match(editorPanelSrc, /data-ol-editor-lsp-status/);
    assert.match(editorPanelSrc, /installServer\s*\(/);
  });
});
