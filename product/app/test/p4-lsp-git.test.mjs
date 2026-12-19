import { describe, test } from "node:test";
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { register } from "tsx/esm/api";

register();

const APP_ROOT = resolve(fileURLToPath(new URL("..", import.meta.url)));
const GIT_DIR = join(APP_ROOT, "src-next", "features", "git");

const {
  MONACO_LSP_MARKER_OWNER,
  attachDocumentLspLifecycle,
  createLspClient,
  diagnosticsToMonacoMarkers,
  parseLspEventPayload,
  registerMonacoLspProviders,
} = await import("../src-next/features/editor/index.ts");

const {
  createGitStore,
  parseCommitPathsFromShow,
} = await import("../src-next/features/git/index.ts");

function createMockLspSessionPort(overrides = {}) {
  const sent = [];
  const startedConfigs = [];
  const stoppedLangs = [];
  let emitEvent = null;

  const port = {
    async start({ config, onEvent }) {
      startedConfigs.push(config);
      emitEvent = (ev) => onEvent.onmessage?.(ev);
      emitEvent({ kind: "started", lang: config.lang });
    },
    async send({ lang, message }) {
      const parsed = JSON.parse(message);
      sent.push({ lang, parsed });
      if (parsed.id === undefined) {
        return;
      }
      if (parsed.method === "initialize") {
        emitEvent?.({
          kind: "message",
          data: JSON.stringify({
            jsonrpc: "2.0",
            id: parsed.id,
            result: { capabilities: { hoverProvider: true, completionProvider: {} } },
          }),
        });
      } else if (parsed.method === "textDocument/completion") {
        emitEvent?.({
          kind: "message",
          data: JSON.stringify({
            jsonrpc: "2.0",
            id: parsed.id,
            result: {
              isIncomplete: false,
              items: [
                {
                  label: "println",
                  kind: 3,
                  detail: "fn println()",
                  insertText: "println!($0)",
                  insertTextFormat: 2,
                },
              ],
            },
          }),
        });
      } else if (parsed.method === "textDocument/hover") {
        emitEvent?.({
          kind: "message",
          data: JSON.stringify({
            jsonrpc: "2.0",
            id: parsed.id,
            result: {
              contents: { kind: "markdown", value: "**fn main()**" },
              range: { start: { line: 0, character: 3 }, end: { line: 0, character: 7 } },
            },
          }),
        });
      } else if (parsed.method === "textDocument/definition") {
        emitEvent?.({
          kind: "message",
          data: JSON.stringify({
            jsonrpc: "2.0",
            id: parsed.id,
            result: {
              uri: "file:///repo/src/lib.rs",
              range: { start: { line: 10, character: 0 }, end: { line: 10, character: 8 } },
            },
          }),
        });
      } else if (parsed.method === "textDocument/documentSymbol") {
        emitEvent?.({
          kind: "message",
          data: JSON.stringify({
            jsonrpc: "2.0",
            id: parsed.id,
            result: [
              {
                name: "main",
                kind: 12,
                range: { start: { line: 0, character: 0 }, end: { line: 5, character: 1 } },
                selectionRange: { start: { line: 0, character: 3 }, end: { line: 0, character: 7 } },
              },
            ],
          }),
        });
      }
    },
    async stop({ lang }) {
      stoppedLangs.push(lang);
    },
    async list() {
      return [{ lang: "rust", running: true }];
    },
    async checkAvailable({ lang }) {
      return lang === "rust" || lang === "typescript";
    },
    async detectPython({ workspace }) {
      return {
        pythonPath: `${workspace ?? ""}/.venv/bin/python3`,
        sitePackages: ["/venv/site-packages"],
        untrustedFallback: false,
      };
    },
    async pythonEnvSymbols({ modules }) {
      return {
        modules: ["json", ...modules],
        symbols: { json: ["dumps", "loads"] },
        cached: false,
      };
    },
    async nodeEnvSymbols({ projectDir }) {
      return {
        packages: ["react"],
        exports: { react: [`from:${projectDir}`] },
      };
    },
    async goEnvSymbols() {
      return { packages: ["fmt", "net/http"] };
    },
    async langEnvSymbols({ lang }) {
      return { symbols: [`${lang}_sym`], apiSymbols: {} };
    },
    createEventChannel(handler) {
      return { onmessage: handler };
    },
    ...overrides,
  };

  return {
    port,
    sent,
    startedConfigs,
    stoppedLangs,
    emit: (ev) => emitEvent?.(ev),
  };
}

function createMockMonaco() {
  const registered = [];
  const markerUpdates = [];

  const monaco = {
    Uri: {
      parse: (s) => ({ toString: () => s }),
    },
    languages: {
      CompletionItemKind: {
        Text: 0,
        Method: 1,
        Function: 2,
        Constructor: 3,
        Field: 4,
        Variable: 5,
        Class: 6,
        Interface: 7,
        Module: 8,
        Property: 9,
        Unit: 10,
        Value: 11,
        Enum: 12,
        Keyword: 13,
        Snippet: 14,
        Color: 15,
        File: 16,
        Reference: 17,
        Folder: 18,
        EnumMember: 19,
        Constant: 20,
        Struct: 21,
        Event: 22,
        Operator: 23,
        TypeParameter: 24,
      },
      CompletionItemInsertTextRule: {
        InsertAsSnippet: 4,
      },
      registerCompletionItemProvider(langId, provider) {
        const entry = { type: "completion", langId, provider, disposed: false };
        registered.push(entry);
        return { dispose: () => { entry.disposed = true; } };
      },
      registerHoverProvider(langId, provider) {
        const entry = { type: "hover", langId, provider, disposed: false };
        registered.push(entry);
        return { dispose: () => { entry.disposed = true; } };
      },
      registerDefinitionProvider(langId, provider) {
        const entry = { type: "definition", langId, provider, disposed: false };
        registered.push(entry);
        return { dispose: () => { entry.disposed = true; } };
      },
    },
    editor: {
      setModelMarkers(model, owner, markers) {
        markerUpdates.push({ model, owner, markers });
      },
    },
  };

  const model = {
    uri: { toString: () => "file:///repo/src/main.rs" },
    getWordUntilPosition: () => ({ startColumn: 1, endColumn: 5 }),
  };

  return { monaco, model, registered, markerUpdates };
}

describe("P4-1 LSP real JSON-RPC bridge & Monaco providers", () => {
  test("executes initialize/didOpen/completion/hover/definition/documentSymbol roundtrips and env probes", async () => {
    const mock = createMockLspSessionPort();
    const client = createLspClient({ sessionPort: mock.port });

    assert.equal(await client.checkAvailable("rust", { workspace: "/repo" }), true);
    assert.equal(await client.checkAvailable("lua", { workspace: "/repo" }), false);
    assert.deepEqual(await client.listServers(), [{ lang: "rust", running: true }]);

    await client.startSession("rust", { workspace: "/repo" });
    assert.equal(client.isSessionRunning("rust"), true);
    assert.equal(mock.startedConfigs[0]?.rootUri, "file:///repo");
    assert.equal(mock.startedConfigs[0]?.trustWorkspaceBinaries, false);
    assert.equal(mock.sent[0]?.parsed.method, "initialize");
    assert.equal(mock.sent[1]?.parsed.method, "initialized");

    await client.didOpen("rust", {
      uri: "/repo/src/main.rs",
      languageId: "rust",
      version: 1,
      text: "fn main() {}",
    });
    await client.didChange("rust", {
      uri: "/repo/src/main.rs",
      version: 2,
      text: "fn main() { println!(); }",
    });

    const completions = await client.completion("rust", "/repo/src/main.rs", 1, 13);
    assert.equal(completions.length, 1);
    assert.equal(completions[0]?.label, "println");

    const hover = await client.hover("rust", "/repo/src/main.rs", 1, 4);
    assert.equal(hover?.contents.value, "**fn main()**");

    const defs = await client.definition("rust", "/repo/src/main.rs", 1, 4);
    assert.equal(defs.length, 1);
    assert.equal(defs[0]?.uri, "file:///repo/src/lib.rs");

    const syms = await client.documentSymbol("rust", "/repo/src/main.rs");
    assert.equal(syms.length, 1);
    assert.equal(syms[0]?.name, "main");

    // Publish diagnostics notification routes automatically into client & Monaco markers
    mock.emit({
      kind: "message",
      data: JSON.stringify({
        jsonrpc: "2.0",
        method: "textDocument/publishDiagnostics",
        params: {
          uri: "file:///repo/src/main.rs",
          diagnostics: [
            {
              range: { start: { line: 2, character: 4 }, end: { line: 2, character: 4 } },
              severity: 1,
              code: "E0425",
              source: "rustc",
              message: "cannot find value `foo`",
            },
            {
              range: { start: { line: 5, character: 0 }, end: { line: 5, character: 3 } },
              severity: 2,
              message: "unused var",
            },
          ],
        },
      }),
    });

    const markers = client.getMonacoMarkers("/repo/src/main.rs");
    assert.equal(markers.length, 2);
    assert.deepEqual(markers[0], {
      startLineNumber: 3,
      startColumn: 5,
      endLineNumber: 3,
      endColumn: 6,
      severity: 8,
      message: "cannot find value `foo`",
      code: "E0425",
      source: "rustc",
    });
    assert.equal(markers[1]?.severity, 4);

    // Language environment probes
    const py = await client.detectPython({ workspace: "/repo" });
    assert.equal(py.pythonPath, "/repo/.venv/bin/python3");
    const pySyms = await client.getPythonEnvSymbols(["requests"], { workspace: "/repo" });
    assert.ok(pySyms.modules.includes("requests"));
    const nodeSyms = await client.getNodeEnvSymbols("/repo", ["react"], false);
    assert.deepEqual(nodeSyms.packages, ["react"]);
    const goSyms = await client.getGoEnvSymbols("/repo", true);
    assert.ok(goSyms.packages.includes("fmt"));
    const langSyms = await client.getLangEnvSymbols("ruby", "/repo", [], false);
    assert.deepEqual(langSyms.symbols, ["ruby_sym"]);

    await client.didClose("rust", { uri: "/repo/src/main.rs" });
    await client.stopSession("rust");
    assert.equal(client.isSessionRunning("rust"), false);
    assert.deepEqual(mock.stoppedLangs, ["rust"]);

    client.dispose();
  });

  test("parses LspEvent payloads safely and rejects pending requests when server stops", async () => {
    assert.equal(parseLspEventPayload(null), null);
    assert.deepEqual(parseLspEventPayload({ kind: "stopped", lang: "go", tail: ["oom"] }), {
      kind: "stopped",
      lang: "go",
      tail: ["oom"],
    });

    const mock = createMockLspSessionPort({
      async send({ message }) {
        const parsed = JSON.parse(message);
        if (parsed.method === "initialize") {
          mock.emit({ kind: "message", data: JSON.stringify({ jsonrpc: "2.0", id: parsed.id, result: {} }) });
        }
        // Leave textDocument/hover unanswered
      },
    });
    const client = createLspClient({ sessionPort: mock.port, defaultTimeoutMs: 5000 });
    await client.startSession("rust", { workspace: "/repo" });

    const pendingHover = client.hover("rust", "/repo/main.rs", 1, 1);
    mock.emit({ kind: "stopped", lang: "rust", tail: ["server crashed"] });

    await assert.rejects(() => pendingHover, /server crashed/);
    assert.equal(client.isSessionRunning("rust"), false);
    assert.equal(client.getSnapshot().lastErrors.rust, "server crashed");
    client.dispose();
  });

  test("converts diagnostics to Monaco markers and verifies Disposable cleanup on providers", async () => {
    const markers = diagnosticsToMonacoMarkers([
      { uri: "file:///a.ts", line: 1, column: 2, endLine: 1, endColumn: 2, severity: "error", message: "boom" },
      { uri: "file:///a.ts", line: 2, column: 1, endLine: 2, endColumn: 5, severity: "info", message: "note" },
      { uri: "file:///a.ts", line: 3, column: 1, endLine: 3, endColumn: 2, severity: "hint", message: "tip" },
    ]);
    assert.equal(markers[0]?.endColumn, 3);
    assert.equal(markers[1]?.severity, 2);
    assert.equal(markers[2]?.severity, 1);

    const mock = createMockLspSessionPort();
    const client = createLspClient({ sessionPort: mock.port });
    const { monaco, model, registered, markerUpdates } = createMockMonaco();

    const disposable = registerMonacoLspProviders(monaco, client, {
      languageId: "rust",
      serverLang: "rust",
      getActiveFilePath: () => "/repo/src/main.rs",
      getModel: () => model,
    });
    assert.equal(registered.length, 3);

    // Before session starts: quiet degradation (empty results, no throws)
    const compBefore = await registered[0].provider.provideCompletionItems(
      model,
      { lineNumber: 1, column: 1 },
      {},
      { isCancellationRequested: false },
    );
    assert.deepEqual(compBefore.suggestions, []);

    await client.startSession("rust", { workspace: "/repo" });
    const compAfter = await registered[0].provider.provideCompletionItems(
      model,
      { lineNumber: 1, column: 5 },
      {},
      { isCancellationRequested: false },
    );
    assert.equal(compAfter.suggestions.length, 1);
    assert.equal(compAfter.suggestions[0]?.label, "println");

    const hoverRes = await registered[1].provider.provideHover(
      model,
      { lineNumber: 1, column: 4 },
      { isCancellationRequested: false },
    );
    assert.equal(hoverRes?.contents[0]?.value, "**fn main()**");

    const defRes = await registered[2].provider.provideDefinition(
      model,
      { lineNumber: 1, column: 4 },
      { isCancellationRequested: false },
    );
    assert.equal(defRes?.[0]?.uri.toString(), "file:///repo/src/lib.rs");

    client.applyPublishDiagnostics("/repo/src/main.rs", [
      { range: { start: { line: 0, character: 0 }, end: { line: 0, character: 4 } }, severity: 1, message: "err" },
    ]);
    assert.equal(markerUpdates.at(-1)?.owner, MONACO_LSP_MARKER_OWNER);
    assert.equal(markerUpdates.at(-1)?.markers.length, 1);

    // Dispose cleans every provider and clears markers
    disposable.dispose();
    assert.ok(registered.every((r) => r.disposed));
    assert.deepEqual(markerUpdates.at(-1)?.markers, []);

    // attachDocumentLspLifecycle quietly degrades when server is unavailable
    let stateFlag = null;
    const lifecycle = attachDocumentLspLifecycle({
      monaco,
      lspClient: client,
      serverLang: "lua",
      languageId: "lua",
      workspace: "/repo",
      filePath: "/repo/init.lua",
      initialText: "print('hi')",
      getModel: () => model,
      onSessionState: (active) => { stateFlag = active; },
    });
    await new Promise((r) => setTimeout(r, 10));
    assert.equal(stateFlag, false);
    lifecycle.dispose();

    client.dispose();
  });
});

describe("P4-1 Git advanced operations & error propagation", () => {
  function createAdvancedGitPort(overrides = {}) {
    return {
      async status() {
        return { is_repo: true, branch: "feat/p4-1", files: [] };
      },
      async diff() {
        return "";
      },
      async stage() {},
      async unstage() {},
      async commit({ message }) {
        return `committed: ${message}`;
      },
      async worktreeList() {
        return "";
      },
      async worktreeRemove({ path }) {
        return `removed ${path}`;
      },
      async toplevel() {
        return "/repo";
      },
      async conflicts() {
        return [{ path: "/repo/src/app.ts", rel: "src/app.ts", name: "app.ts" }];
      },
      async mergeVersions({ rel }) {
        return {
          base: `base:${rel}`,
          ours: `ours:${rel}`,
          theirs: `theirs:${rel}`,
          merged: `merged:${rel}`,
        };
      },
      async resolveConflict() {},
      async fileLog({ rel }) {
        return [
          {
            hash: "1111111111111111",
            short_hash: "1111111",
            author: "Alice",
            date: "1 hour ago",
            message: `update ${rel}`,
            parents: [],
            refs: [],
          },
        ];
      },
      async fileAt({ rel, rev }) {
        return `content of ${rel} at ${rev}`;
      },
      async blame() {
        return [
          { commit: "11111111", author: "Alice", date: "2026-12-19", line: 1 },
          { commit: "22222222", author: "Bob", date: "2026-12-18", line: 2 },
        ];
      },
      async show({ rev }) {
        return [
          `commit ${rev}`,
          "Author: Alice <a@example.com>",
          "",
          " src/editor.ts | 10 ++++++----",
          " src/git.ts    |  4 ++--",
          " 2 files changed, 8 insertions(+), 6 deletions(-)",
          "",
          "diff --git a/src/editor.ts b/src/editor.ts",
          "--- a/src/editor.ts",
          "+++ b/src/editor.ts",
        ].join("\n");
      },
      async stagePaths() {},
      async commitPaths({ message, rels }) {
        return `${message} (${rels.length} files)`;
      },
      async clone({ target }) {
        return target;
      },
      async keptWorktrees() {
        return [
          {
            path: "/repo/.openlumind/worktrees/exp-1",
            name: "exp-1",
            branch: "feat/exp-1",
            kind: "kept",
            locked: false,
            uncommitted: 2,
            ahead: 1,
            bytes: 1024,
            bytes_capped: false,
          },
        ];
      },
      async archaeology() {
        return {
          total: 42,
          root: null,
          oldest: {
            hash: "0000000000",
            short_hash: "0000000",
            author: "Init",
            date: "2025-01-01",
            message: "init",
          },
          deleted: ["old.ts"],
          demolition: null,
          hot: [{ path: "src/app.ts", count: 15 }],
        };
      },
      ...overrides,
    };
  }

  test("parses changed paths from real git show --stat output", () => {
    const files = parseCommitPathsFromShow(
      [
        "commit abc1234",
        " src/a.ts | 12 ++++++------",
        " assets/logo.png | Bin 0 -> 2048 bytes",
        " 2 files changed, 6 insertions(+), 6 deletions(-)",
        "diff --git a/src/a.ts b/src/a.ts",
        " not/a/file | 1 +",
      ].join("\n"),
    );
    assert.deepEqual(files, ["src/a.ts", "assets/logo.png"]);
  });

  test("loads conflicts, merge versions, fileHistory, fileAt, blame, commitPaths, clone, keptWorktrees, archaeology", async () => {
    const store = createGitStore(createAdvancedGitPort(), "/repo");
    await store.refresh();
    assert.equal(store.getSnapshot().toplevel, "/repo");
    assert.equal(store.getSnapshot().conflicts.length, 1);

    const conflicts = await store.loadConflicts();
    assert.equal(conflicts[0]?.rel, "src/app.ts");

    const versions = await store.loadMergeVersions("src/app.ts");
    assert.equal(versions.ours, "ours:src/app.ts");
    await store.resolveConflict("src/app.ts", "ours");
    assert.equal(store.getSnapshot().selectedConflictRel, null);

    const history = await store.loadFileHistory("src/app.ts");
    assert.equal(history.length, 1);
    assert.equal(history[0]?.short_hash, "1111111");

    const snapshotText = await store.loadFileAt("src/app.ts", "1111111");
    assert.equal(snapshotText, "content of src/app.ts at 1111111");

    const blame = await store.loadBlame("src/app.ts");
    assert.equal(blame.length, 2);
    assert.equal(blame[0]?.author, "Alice");

    const detail = await store.loadCommitPaths("1111111");
    assert.deepEqual(detail.files, ["src/editor.ts", "src/git.ts"]);

    await store.stagePaths(["src/app.ts"]);
    const summary = await store.commitPaths("chore: partial", ["src/app.ts"]);
    assert.equal(summary, "chore: partial (1 files)");

    const cloned = await store.cloneRepository("https://example.com/repo.git", "/workspace/new-repo");
    assert.equal(cloned, "/workspace/new-repo");

    const kept = await store.loadKeptWorktrees();
    assert.equal(kept.length, 1);
    assert.equal(kept[0]?.name, "exp-1");
    assert.equal(kept[0]?.uncommitted, 2);

    const arch = await store.loadArchaeology();
    assert.equal(arch.total, 42);
    assert.equal(arch.hot[0]?.path, "src/app.ts");

    store.dispose();
  });

  test("propagates real backend errors without swallowing them", async () => {
    const failingStore = createGitStore(
      createAdvancedGitPort({
        async conflicts() {
          throw new Error("git diff failed: index corrupt");
        },
        async blame() {
          throw new Error("fatal: no such path");
        },
        async clone() {
          throw new Error("destination path already exists");
        },
      }),
      "/repo",
    );

    await assert.rejects(() => failingStore.loadConflicts(), /index corrupt/);
    assert.equal(failingStore.getSnapshot().error, "git diff failed: index corrupt");

    await assert.rejects(() => failingStore.loadBlame("missing.ts"), /no such path/);
    assert.equal(failingStore.getSnapshot().error, "fatal: no such path");

    await assert.rejects(
      () => failingStore.cloneRepository("https://example.com/a.git", "/tmp/dup"),
      /already exists/,
    );
    assert.equal(failingStore.getSnapshot().cloning, false);
    assert.equal(failingStore.getSnapshot().error, "destination path already exists");

    failingStore.dispose();
  });

  test("keeps features/git free of hardcoded hex colors", () => {
    for (const name of readdirSync(GIT_DIR)) {
      if (!/\.(ts|tsx|css)$/.test(name)) continue;
      const text = readFileSync(join(GIT_DIR, name), "utf8");
      assert.equal(
        /#[0-9a-fA-F]{3,8}\b/.test(text),
        false,
        `Forbidden hardcoded hex color in features/git/${name}`,
      );
    }
  });
});
