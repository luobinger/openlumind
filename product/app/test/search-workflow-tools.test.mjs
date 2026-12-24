import { describe, test } from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { register } from "tsx/esm/api";

register();

const APP_ROOT = fileURLToPath(new URL("../", import.meta.url));

const {
  buildBackendSearchParams,
  createSearchStore,
  matchesGlobFilter,
  rankQuickOpenFiles,
} = await import("../src-next/features/search/searchStore.ts");

const { createDesktopToolDispatch } = await import(
  "../src-next/features/agent/desktopToolDispatch.ts"
);

const {
  buildBlankWorkflowTemplate,
  createWorkflowFile,
  loadWorkspaceWorkflows,
} = await import("../src-next/features/workflow/workflowLoader.ts");
const {
  createDesktopWorkflowExecutor,
} = await import("../src-next/features/workflow/workflowExecutor.ts");
const { parseWorkflowDefinition } = await import(
  "../src-next/features/workflow/workflowParser.ts"
);
const { runWorkflowDefinition } = await import(
  "../src-next/features/workflow/workflowRunner.ts"
);
const { createDurableWorkflowJournalPort } = await import(
  "../src-next/features/workflow/workflowJournal.ts"
);

function memoryJournal() {
  let state;
  return createDurableWorkflowJournalPort({
    load: () => state,
    save: (next) => {
      state = structuredClone(next);
    },
  });
}

function createFakeSearchIpc(overrides = {}) {
  return {
    async searchInProject(args) {
      if (overrides.searchInProject) return overrides.searchInProject(args);
      return {
        files: [
          {
            path: `${args.root}/src/app.ts`,
            name: "app.ts",
            rel: "src/app.ts",
            matches: [{ line: 3, column: 7, text: `const ${args.query} = 1;`, start: 6, end: 6 + args.query.length }],
          },
          {
            path: `${args.root}/test/app.test.ts`,
            name: "app.test.ts",
            rel: "test/app.test.ts",
            matches: [{ line: 1, column: 1, text: `${args.query}()`, start: 0, end: args.query.length }],
          },
        ],
        scanned_files: 12,
        truncated: false,
        size_skipped: 0,
      };
    },
    async replaceInProject(args) {
      if (overrides.replaceInProject) return overrides.replaceInProject(args);
      return { files_changed: 2, replacements: 5 };
    },
    async replaceInFile(args) {
      if (overrides.replaceInFile) return overrides.replaceInFile(args);
      return 3;
    },
    async listProjectFiles(args) {
      if (overrides.listProjectFiles) return overrides.listProjectFiles(args);
      return {
        files: [
          { path: `${args.root}/src/components/SearchPanel.tsx`, name: "SearchPanel.tsx", rel: "src/components/SearchPanel.tsx" },
          { path: `${args.root}/src/index.ts`, name: "index.ts", rel: "src/index.ts" },
          { path: `${args.root}/README.md`, name: "README.md", rel: "README.md" },
        ],
        truncated: false,
      };
    },
    async findFilesScan(args) {
      if (overrides.findFilesScan) return overrides.findFilesScan(args);
      return {
        files: [`${args.root}/src/fallback.ts`],
        errors: [],
        truncated: false,
      };
    },
  };
}

describe("features/search: searchStore search, race cancel, replace & fuzzy quick open", () => {
  test("plain / word / regex modes and glob filtering work accurately", async () => {
    const calls = [];
    const store = createSearchStore({
      initialWorkspaceRoot: "/repo",
      debounceMs: 0,
      ipc: createFakeSearchIpc({
        async searchInProject(args) {
          calls.push(args);
          return {
            files: [
              {
                path: "/repo/src/main.ts",
                name: "main.ts",
                rel: "src/main.ts",
                matches: [{ line: 2, column: 1, text: "foo()", start: 0, end: 3 }],
              },
              {
                path: "/repo/dist/main.js",
                name: "main.js",
                rel: "dist/main.js",
                matches: [{ line: 1, column: 1, text: "foo()", start: 0, end: 3 }],
              },
            ],
            scanned_files: 20,
            truncated: true,
            size_skipped: 1,
          };
        },
      }),
    });

    assert.deepEqual(buildBackendSearchParams("foo.bar", "word"), {
      query: "\\bfoo\\.bar\\b",
      mode: "regex",
    });
    assert.equal(matchesGlobFilter("src/main.ts", "*.ts", "dist/**"), true);
    assert.equal(matchesGlobFilter("dist/main.js", "*.ts", "dist/**"), false);

    store.setIncludeGlob("*.ts");
    store.setExcludeGlob("dist/**");
    store.setCaseSensitive(true);
    store.setMode("word");
    store.setQuery("foo", { immediate: true });
    await store.runSearch();

    const lastCall = calls[calls.length - 1];
    assert.equal(lastCall.caseSensitive, true);
    assert.equal(lastCall.mode, "regex");
    assert.equal(lastCall.query, "\\bfoo\\b");

    const snap = store.getSnapshot();
    assert.equal(snap.files.length, 1);
    assert.equal(snap.files[0].rel, "src/main.ts");
    assert.equal(snap.totalMatches, 1);
    assert.equal(snap.truncated, true);
    assert.equal(snap.sizeSkipped, 1);
    store.dispose();
  });

  test("stale in-flight search response is cancelled and never overwrites newer query", async () => {
    const resolvers = [];
    const store = createSearchStore({
      initialWorkspaceRoot: "/repo",
      debounceMs: 60_000,
      ipc: createFakeSearchIpc({
        searchInProject(args) {
          return new Promise((resolve) => {
            resolvers.push({ query: args.query, resolve });
          });
        },
      }),
    });

    store.setQuery("old");
    const firstPromise = store.runSearch();
    store.setQuery("new");
    const secondPromise = store.runSearch();

    // Resolve newer request first
    resolvers[1].resolve({
      files: [{ path: "/repo/new.ts", name: "new.ts", rel: "new.ts", matches: [{ line: 1, column: 1, text: "new", start: 0, end: 3 }] }],
      scanned_files: 5,
      truncated: false,
      size_skipped: 0,
    });
    await secondPromise;

    // Resolve older request late — must be ignored
    resolvers[0].resolve({
      files: [{ path: "/repo/old.ts", name: "old.ts", rel: "old.ts", matches: [{ line: 1, column: 1, text: "old", start: 0, end: 3 }] }],
      scanned_files: 99,
      truncated: false,
      size_skipped: 0,
    });
    await firstPromise;

    const snap = store.getSnapshot();
    assert.equal(snap.files.length, 1);
    assert.equal(snap.files[0].name, "new.ts");
    assert.equal(snap.scannedFiles, 5);
    assert.equal(snap.searching, false);
    store.dispose();
  });

  test("replaceAll routes to replace_in_project, filtered replace_in_file, and rejects regex mode honestly", async () => {
    const projectCalls = [];
    const fileCalls = [];
    const store = createSearchStore({
      initialWorkspaceRoot: "/repo",
      debounceMs: 0,
      ipc: createFakeSearchIpc({
        async replaceInProject(args) {
          projectCalls.push(args);
          return { files_changed: 2, replacements: 4 };
        },
        async replaceInFile(args) {
          fileCalls.push(args);
          return 2;
        },
      }),
    });

    // 1. Plain project-wide replace
    store.setQuery("alpha", { immediate: true });
    store.setReplaceText("beta");
    await store.runSearch();
    const projRes = await store.replaceAll();
    assert.equal(projRes.filesChanged, 2);
    assert.equal(projRes.replacements, 4);
    assert.equal(projRes.scope, "project");
    assert.equal(projectCalls.length, 1);
    assert.equal(projectCalls[0].query, "alpha");
    assert.equal(projectCalls[0].replacement, "beta");

    // 2. Filtered replace uses replace_in_file only on matched files
    store.setIncludeGlob("src/**");
    await store.runSearch();
    const filtRes = await store.replaceAll();
    assert.equal(filtRes.scope, "filtered_files");
    assert.equal(fileCalls.length, 1);
    assert.equal(fileCalls[0].filePath, "/repo/src/app.ts");
    assert.equal(filtRes.replacements, 2);

    // 3. Regex mode refuses bulk replace honestly
    store.setMode("regex");
    const denied = await store.replaceAll();
    assert.equal(denied, null);
    assert.match(store.getSnapshot().error, /纯文本/);
    store.dispose();
  });

  test("quick open indexes files with fallback and fuzzy ranks exact filename matches first", async () => {
    const ranked = rankQuickOpenFiles(
      [
        { path: "/repo/docs/search_notes_archive.md", name: "search_notes_archive.md", rel: "docs/search_notes_archive.md", dir: "docs" },
        { path: "/repo/src/features/search/SearchPanel.tsx", name: "SearchPanel.tsx", rel: "src/features/search/SearchPanel.tsx", dir: "src/features/search" },
        { path: "/repo/src/search.ts", name: "search.ts", rel: "src/search.ts", dir: "src" },
      ],
      "search.ts",
    );
    assert.equal(ranked[0].item.name, "search.ts");

    const store = createSearchStore({
      initialWorkspaceRoot: "/repo",
      ipc: createFakeSearchIpc({
        async listProjectFiles() {
          throw new Error("list unavailable");
        },
        async findFilesScan(args) {
          return {
            files: [`${args.root}/a.ts`, `${args.root}/src/b.ts`],
            errors: [],
            truncated: false,
          };
        },
      }),
    });

    const indexed = await store.loadFileIndex();
    assert.equal(indexed.length, 2);
    assert.equal(store.getSnapshot().indexedFiles[1].rel, "src/b.ts");
    store.moveQuickOpenSelection(1);
    assert.equal(store.getSelectedQuickOpenItem().name, "b.ts");
    store.moveQuickOpenSelection(1);
    assert.equal(store.getSelectedQuickOpenItem().name, "a.ts");
    store.dispose();
  });
});

describe("features/agent: extended desktopToolDispatch routes", () => {
  function createMockPorts(overrides = {}) {
    const calls = [];
    const fileStore = new Map([["/ws/src/demo.ts", "const a = 1;\nconst b = 2;\n"]]);

    const ports = {
      files: {
        async readTextFile(args) {
          calls.push(["read_text_file", args]);
          const content = fileStore.get(args.path);
          if (content === undefined) throw new Error(`ENOENT: ${args.path}`);
          return content;
        },
        async writeTextFileIfUnchangedHashed(args) {
          calls.push(["write_text_file_if_unchanged_hashed", args]);
          fileStore.set(args.path, args.content);
          return createHash("sha256").update(args.content).digest("hex");
        },
        async editTextFile(args) {
          calls.push(["edit_text_file", args]);
          return 1;
        },
        async readDir(args) {
          calls.push(["read_dir", args]);
          return [];
        },
        async listProjectFiles(args) {
          calls.push(["list_project_files", args]);
          return { files: [], truncated: false };
        },
        async searchInProject(args) {
          calls.push(["search_in_project", args]);
          return { files: [], scanned_files: 0, truncated: false, size_skipped: 0 };
        },
        async findFilesScan(args) {
          calls.push(["find_files_scan", args]);
          return { files: [], errors: [], truncated: false };
        },
        async replaceInProject(args) {
          calls.push(["replace_in_project", args]);
          return { files_changed: 3, replacements: 7 };
        },
        async replaceInFile(args) {
          calls.push(["replace_in_file", args]);
          return 2;
        },
      },
      tasks: {
        async taskRunCapture(args) {
          calls.push(["task_run_capture", args]);
          if (overrides.taskRunCapture) return overrides.taskRunCapture(args);
          return {
            effectiveTimeoutSecs: 30,
            spoolPaths: [],
            code: 0,
            stdout: "ok",
            stderr: "",
            combined: "ok",
            stdoutBytes: 2,
            stderrBytes: 0,
            truncated: false,
            timedOut: false,
            diagnostics: {},
            cancelled: false,
            sandbox: "workspace",
            sandboxDenied: false,
            sandboxBroken: false,
          };
        },
        async list(args) {
          calls.push(["tasks_list", args]);
          return [{ id: "build", label: "Build", command: "npm run build", cwd: args.root, source: "pkg", group: "build" }];
        },
        async taskCancelCapture(args) {
          calls.push(["task_cancel_capture", args]);
          return true;
        },
        async taskCancelStaleCaptures(args) {
          calls.push(["task_cancel_stale_captures", args]);
          return 1;
        },
      },
      ai: {
        async webSearch(args) {
          calls.push(["web_search", args]);
          return "search";
        },
        async webFetch(args) {
          calls.push(["web_fetch", args]);
          return "fetch";
        },
      },
      machine: {
        async probeCommand(args) {
          calls.push(["machine_probe_command", args]);
          return { ok: true, text: "darwin arm64" };
        },
      },
      browser: {
        async navigate(args) {
          calls.push(["browser_navigate", args]);
          return { title: "Demo", url: args.url };
        },
        async extractUi(args) {
          calls.push(["browser_extract_ui", args]);
          return { title: "Demo", elements: [{ ref: 1, tag: "button" }] };
        },
        async click(args) {
          calls.push(["browser_click", args]);
          return { clicked: args.selector };
        },
        async type(args) {
          calls.push(["browser_type", args]);
          return { typed: args.text };
        },
        async screenshot(args) {
          calls.push(["browser_screenshot", args]);
          return { screenshot: "data:image/png;base64,AA==" };
        },
        async cookies(args) {
          calls.push(["browser_cookies", args]);
          return { cookies: [] };
        },
        async console(args) {
          calls.push(["browser_console", args]);
          return { logs: [] };
        },
        async network(args) {
          calls.push(["browser_network", args]);
          return { requests: [] };
        },
        async route(args) {
          calls.push(["browser_route", args]);
          return { routed: args.url };
        },
        async downloads(args) {
          calls.push(["browser_downloads", args]);
          return { downloads: [] };
        },
        async emulate(args) {
          calls.push(["browser_emulate", args]);
          return { scheme: args.scheme };
        },
        async browserPaneTabs(args) {
          calls.push(["browser_pane_tabs", args]);
          return { tabs: [] };
        },
      },
      terminal: {
        async termRunningIds() {
          calls.push(["term_running_ids"]);
          return [1, 2];
        },
        async termOutputSpool(args) {
          calls.push(["term_output_spool", args]);
          return "/tmp/spool-1.log";
        },
        async termClose(args) {
          calls.push(["term_close", args]);
        },
      },
      mcp: {
        async callFull(args) {
          calls.push(["mcp_call_full", args]);
          if (args.tool === "failing_tool") {
            return { text: "boom", content: null, structuredContent: null, isError: true, meta: null };
          }
          return { text: "mcp-ok", content: null, structuredContent: null, isError: false, meta: null };
        },
        async status(args) {
          calls.push(["mcp_status", args]);
          return true;
        },
      },
      archive: {
        async extractArchive(args) {
          calls.push(["extract_archive", args]);
          return { format: "zip", files: 2, directories: 1, bytes: 128, destination: args.dest, skipped: 0 };
        },
        async readArchiveEntry(args) {
          calls.push(["read_archive_entry", args]);
          return { text: "hello", bytes: 5, truncated: false, is_binary: false };
        },
      },
      tabular: {
        async readTableFile(args) {
          calls.push(["read_table_file", args]);
          return { columns: [], rows: [["a", "1"]], total_rows: 1, truncated: false, count_is_partial: false, delimiter: ",", encoding: "utf-8", has_header: true };
        },
      },
    };

    return { ports, calls, fileStore };
  }

  test("multiedit applies multiple edits with SHA-256 guard and aborts before write on miss", async () => {
    const { ports, calls, fileStore } = createMockPorts();
    const expectedHash = createHash("sha256").update(fileStore.get("/ws/src/demo.ts")).digest("hex");
    const dispatch = createDesktopToolDispatch({ getWorkspaceRoot: () => "/ws", ipcPorts: ports });
    const ac = new AbortController();

    const okRes = await dispatch(
      {
        type: "multiedit",
        path: "src/demo.ts",
        edits: [
          { oldString: "const a = 1;", newString: "const a = 10;" },
          { oldString: "const b = 2;", newString: "const b = 20;" },
        ],
      },
      ac.signal,
    );
    assert.equal(okRes.ok, true);
    assert.equal(okRes.mutated, true);
    const writeCall = calls.find(([cmd]) => cmd === "write_text_file_if_unchanged_hashed");
    assert.equal(writeCall[1].expectedSha256, expectedHash);
    assert.equal(fileStore.get("/ws/src/demo.ts"), "const a = 10;\nconst b = 20;\n");

    const beforeWrites = calls.filter(([cmd]) => cmd === "write_text_file_if_unchanged_hashed").length;
    const missRes = await dispatch(
      {
        type: "multiedit",
        path: "src/demo.ts",
        edits: [
          { oldString: "const a = 10;", newString: "const a = 99;" },
          { oldString: "MISSING_TEXT", newString: "x" },
        ],
      },
      ac.signal,
    );
    assert.equal(missRes.ok, false);
    assert.equal(missRes.failure.code, "EDIT_TARGET_NOT_FOUND");
    assert.equal(calls.filter(([cmd]) => cmd === "write_text_file_if_unchanged_hashed").length, beforeWrites);
  });

  test("replace_in_project, browser tools, termtask, mcp, archive/tabular route to real IPC signatures", async () => {
    const { ports, calls } = createMockPorts();
    const dispatch = createDesktopToolDispatch({ getWorkspaceRoot: () => "/ws", ipcPorts: ports });
    const sig = new AbortController().signal;

    const r1 = await dispatch({ type: "replace_in_project", query: "old", replacement: "new", caseSensitive: true }, sig);
    assert.equal(r1.ok, true);
    assert.equal(r1.mutated, true);

    const b1 = await dispatch({ type: "browser_navigate", url: "https://example.com" }, sig);
    assert.equal(b1.ok, true);
    const b2 = await dispatch({ type: "browser_observe", maxNodes: 50 }, sig);
    assert.equal(b2.ok, true);
    assert.equal(b2.raw.command, "browser_extract_ui");
    const b3 = await dispatch({ type: "browser_snapshot" }, sig);
    assert.equal(b3.raw.command, "browser_extract_ui");
    const b4 = await dispatch({ type: "browser_click", selector: "@e1" }, sig);
    assert.equal(b4.ok, true);
    const b5 = await dispatch({ type: "browser_type", selector: "@e2", text: "hi" }, sig);
    assert.equal(b5.ok, true);
    const b6 = await dispatch({ type: "browser_screenshot" }, sig);
    assert.equal(b6.ok, true);
    const b7 = await dispatch({ type: "browser_cookies", domain: "example.com" }, sig);
    assert.equal(b7.ok, true);
    const b8 = await dispatch({ type: "browser_console", errorsOnly: true }, sig);
    assert.equal(b8.ok, true);
    const b9 = await dispatch({ type: "browser_network", problemsOnly: true }, sig);
    assert.equal(b9.ok, true);
    const b10 = await dispatch({ type: "browser_route", url: "*/api/*", status: 200 }, sig);
    assert.equal(b10.ok, true);
    const b11 = await dispatch({ type: "browser_downloads", waitMs: 100 }, sig);
    assert.equal(b11.ok, true);
    const b12 = await dispatch({ type: "browser_emulate", scheme: "dark" }, sig);
    assert.equal(b12.ok, true);
    const b13 = await dispatch({ type: "browser_pane_tabs", conv: "c1" }, sig);
    assert.equal(b13.ok, true);

    const t1 = await dispatch({ type: "termtask", action: "list" }, sig);
    assert.equal(t1.ok, true);
    const t2 = await dispatch({ type: "term_output_spool", id: 1 }, sig);
    assert.equal(t2.ok, true);
    const t3 = await dispatch({ type: "termtask", action: "stop", captureId: 42 }, sig);
    assert.equal(t3.ok, true);
    assert.equal(t3.raw.command, "task_cancel_capture");

    const m1 = await dispatch({ type: "mcp_call_tool", server: "gh", tool: "search_issues", args: { q: "bug" } }, sig);
    assert.equal(m1.ok, true);
    assert.equal(m1.content, "mcp-ok");
    const m2 = await dispatch({ type: "mcp_call_full", server: "gh", tool: "failing_tool" }, sig);
    assert.equal(m2.ok, false);
    assert.equal(m2.failure.code, "MCP_TOOL_ERROR");
    const m3 = await dispatch({ type: "mcp_status", name: "gh" }, sig);
    assert.equal(m3.ok, true);

    const a1 = await dispatch({ type: "extract_archive", path: "a.zip", dest: "out" }, sig);
    assert.equal(a1.ok, true);
    const tab1 = await dispatch({ type: "read_table_file", path: "data.csv", maxRows: 20 }, sig);
    assert.equal(tab1.ok, true);

    const usedCommands = new Set(calls.map(([cmd]) => cmd));
    for (const expected of [
      "replace_in_project",
      "browser_navigate",
      "browser_extract_ui",
      "browser_click",
      "browser_type",
      "browser_screenshot",
      "browser_cookies",
      "browser_console",
      "browser_network",
      "browser_route",
      "browser_downloads",
      "browser_emulate",
      "browser_pane_tabs",
      "term_running_ids",
      "term_output_spool",
      "tasks_list",
      "task_cancel_capture",
      "mcp_call_full",
      "mcp_status",
      "extract_archive",
      "read_table_file",
    ]) {
      assert.equal(usedCommands.has(expected), true, `expected command to be dispatched: ${expected}`);
    }
  });

  test("subagent and unimplemented tools fail honestly without simulation", async () => {
    const { ports } = createMockPorts();
    const dispatchNoSubagent = createDesktopToolDispatch({ getWorkspaceRoot: () => "/ws", ipcPorts: ports });
    const sig = new AbortController().signal;

    const subFail = await dispatchNoSubagent({ type: "subagent", prompt: "do work" }, sig);
    assert.equal(subFail.ok, false);
    assert.equal(subFail.attempted, false);
    assert.equal(subFail.failure.code, "SUBAGENT_UNAVAILABLE");

    const unknownFail = await dispatchNoSubagent({ type: "totally_fake_tool" }, sig);
    assert.equal(unknownFail.ok, false);
    assert.equal(unknownFail.attempted, false);
    assert.equal(unknownFail.failure.code, "UNIMPLEMENTED_TOOL");

    const dispatchWithSubagent = createDesktopToolDispatch({
      getWorkspaceRoot: () => "/ws",
      ipcPorts: ports,
      onSpawnSubagent: async (req) => ({ ok: true, content: `spawned:${req.prompt}` }),
    });
    const subOk = await dispatchWithSubagent({ type: "subagent", prompt: "audit" }, sig);
    assert.equal(subOk.ok, true);
    assert.equal(subOk.content, "spawned:audit");
  });
});

describe("features/workflow: zero fake execution, real YAML loader & desktop executor", () => {
  test("source code contains zero SAMPLE_WORKFLOW_YAML, zero simulated stubs, and zero hardcoded hex in UI", () => {
    const wfPanel = readFileSync(join(APP_ROOT, "src-next/features/workflow/WorkflowPanel.tsx"), "utf8");
    assert.doesNotMatch(wfPanel, /SAMPLE_WORKFLOW_YAML/);
    assert.doesNotMatch(wfPanel, /simulated\s*:\s*true/);
    assert.match(wfPanel, /未连接执行器/);
    assert.match(wfPanel, /新建 Workflow 文件/);

    for (const rel of [
      "src-next/features/workflow/WorkflowPanel.tsx",
      "src-next/features/search/SearchPanel.tsx",
      "src-next/features/search/QuickOpenDialog.tsx",
    ]) {
      const src = readFileSync(join(APP_ROOT, rel), "utf8");
      assert.doesNotMatch(src, /#[0-9a-fA-F]{3,8}\b/, `hardcoded hex color found in ${rel}`);
    }
  });

  test("loadWorkspaceWorkflows scans project yaml dirs and createWorkflowFile writes template", async () => {
    const files = new Map([
      [
        "/ws/.openlumind/workflows/verify.yaml",
        ["name: verify-flow", "steps:", "  - id: check", "    kind: run", '    command: "npm test"'].join("\n"),
      ],
      ["/ws/workflows/broken.yml", "name: [\n"],
      ["/ws/src/ignored.yaml", "name: not-a-workflow\n"],
    ]);

    const port = {
      async listProjectFiles() {
        return {
          files: Array.from(files.keys()).map((path) => ({
            path,
            name: path.slice(path.lastIndexOf("/") + 1),
            rel: path.slice("/ws/".length),
          })),
          truncated: false,
        };
      },
      async readTextFile({ path }) {
        return files.get(path);
      },
      async writeTextFile({ path, content }) {
        files.set(path, content);
      },
    };

    const res = await loadWorkspaceWorkflows(port, "/ws");
    assert.equal(res.workflows.length, 2);
    assert.equal(res.workflows[0].name, "verify-flow");
    assert.ok(res.workflows[0].definition);
    assert.equal(res.workflows[1].definition, null);
    assert.ok(res.workflows[1].parseError);

    const createdPath = await createWorkflowFile(port, "/ws", "smoke", buildBlankWorkflowTemplate("smoke"));
    assert.equal(createdPath, "/ws/.openlumind/workflows/smoke.yaml");
    assert.equal(files.has(createdPath), true);
  });

  test("createDesktopWorkflowExecutor records real step outputs/exitCode and aborts downstream on failure", async () => {
    const ranCommands = [];
    const dispatch = createDesktopToolDispatch({
      getWorkspaceRoot: () => "/ws",
      ipcPorts: {
        files: {
          readTextFile: async () => "file-content",
          writeTextFileIfUnchangedHashed: async () => "hash",
          editTextFile: async () => 0,
          readDir: async () => [],
          listProjectFiles: async () => ({ files: [], truncated: false }),
          searchInProject: async () => ({ files: [], scanned_files: 0, truncated: false, size_skipped: 0 }),
          findFilesScan: async () => ({ files: [], errors: [], truncated: false }),
        },
        tasks: {
          async taskRunCapture(args) {
            ranCommands.push(args.command);
            const failed = args.command.includes("fail-now");
            return {
              effectiveTimeoutSecs: 30,
              spoolPaths: [],
              code: failed ? 2 : 0,
              stdout: failed ? "" : `ran:${args.command}`,
              stderr: failed ? "real stderr boom" : "",
              combined: failed ? "real stderr boom" : `ran:${args.command}`,
              stdoutBytes: 10,
              stderrBytes: failed ? 16 : 0,
              truncated: false,
              timedOut: false,
              diagnostics: {},
              cancelled: false,
              sandbox: "workspace",
              sandboxDenied: false,
              sandboxBroken: false,
            };
          },
        },
        ai: { webSearch: async () => "", webFetch: async () => "" },
        machine: { probeCommand: async () => ({ ok: true, text: "cpu ok" }) },
      },
    });

    const executor = createDesktopWorkflowExecutor({ dispatchTool: dispatch });

    // Success flow
    const okDef = parseWorkflowDefinition(
      [
        "name: ok-flow",
        "steps:",
        "  - id: s1",
        "    kind: run",
        '    command: "echo hi"',
        "  - id: s2",
        "    kind: probe",
        "    needs: [s1]",
        '    command: "overview"',
        "  - id: s3",
        "    kind: report",
        "    needs: [s2]",
      ].join("\n"),
    );
    const blockedWithoutJournal = await runWorkflowDefinition(okDef, {
      executeStep: executor,
    });
    assert.equal(blockedWithoutJournal.ok, false);
    assert.equal(blockedWithoutJournal.code, "WORKFLOW_JOURNAL_UNAVAILABLE");
    assert.equal(blockedWithoutJournal.receipts[0].status, "blocked");
    assert.equal(blockedWithoutJournal.receipts[0].attempted, false);
    assert.deepEqual(ranCommands, []);

    const okRes = await runWorkflowDefinition(okDef, {
      executeStep: executor,
      journal: memoryJournal(),
    });
    assert.equal(okRes.ok, true);
    assert.equal(okRes.receipts[0].exitCode, 0);
    assert.equal(okRes.receipts[0].output.output, "ran:echo hi");
    assert.equal(okRes.receipts[1].output.output, "cpu ok");
    assert.equal(okRes.receipts[2].status, "done");

    // Failing step aborts downstream step
    const failDef = parseWorkflowDefinition(
      [
        "name: fail-flow",
        "steps:",
        "  - id: bad",
        "    kind: run",
        '    command: "fail-now"',
        "  - id: after",
        "    kind: run",
        "    needs: [bad]",
        '    command: "should-not-run"',
      ].join("\n"),
    );
    const failRes = await runWorkflowDefinition(failDef, {
      executeStep: executor,
      journal: memoryJournal(),
    });
    assert.equal(failRes.ok, false);
    assert.equal(failRes.receipts[0].status, "failed");
    assert.equal(failRes.receipts[0].exitCode, 2);
    assert.match(failRes.receipts[0].error, /real stderr boom/);
    assert.equal(failRes.receipts[1].status, "skipped");
    assert.equal(ranCommands.includes("should-not-run"), false);
  });
});
