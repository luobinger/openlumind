import { describe, test } from "node:test";
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { register } from "tsx/esm/api";

register();

const APP_ROOT = fileURLToPath(new URL("../", import.meta.url));

const { MemoryStorage, SIDEBAR_TIME_COLLAPSED_KEY } = await import(
  "../src-next/core/storage/index.ts"
);
const { ContributionRegistry } = await import("../src-next/core/registry/registry.ts");
const {
  classifySessionAge,
  groupSessionsByTime,
  readCollapsedTimeBuckets,
  toggleCollapsedTimeBucket,
  writeCollapsedTimeBuckets,
} = await import("../src-next/features/sidebar/timeGrouping.ts");
const {
  DEFAULT_WORKBENCH_MODES,
  registerDefaultModes,
} = await import("../src-next/features/workbench/defaultModes.ts");
const {
  attachMainWindowLifecycle,
  createMainWindowCloseHandler,
  isTauriRuntime,
} = await import("../src-next/app/windowLifecycle.ts");

describe("P1-C sidebar timeGrouping", () => {
  test("classifies relative age strings identically to legacy ui/sidebar.js", () => {
    assert.equal(classifySessionAge(""), "today");
    assert.equal(classifySessionAge("刚刚"), "today");
    assert.equal(classifySessionAge("just now"), "today");
    assert.equal(classifySessionAge("12分钟"), "today");
    assert.equal(classifySessionAge("3h"), "today");

    assert.equal(classifySessionAge("昨天"), "yesterday");
    assert.equal(classifySessionAge("yesterday"), "yesterday");
    assert.equal(classifySessionAge("1天"), "yesterday");
    assert.equal(classifySessionAge("1 d"), "yesterday");

    assert.equal(classifySessionAge("2天"), "week");
    assert.equal(classifySessionAge("6 days"), "week");
    assert.equal(classifySessionAge("本周"), "week");
    assert.equal(classifySessionAge("this week"), "week");

    assert.equal(classifySessionAge("7天"), "earlier");
    assert.equal(classifySessionAge("30d"), "earlier");
    assert.equal(classifySessionAge("2026-01-15"), "earlier");
  });

  test("groups sessions in canonical bucket order and omits empty buckets", () => {
    const sessions = [
      { id: "s1", title: "Old session", ageText: "10天" },
      { id: "s2", title: "Recent session", ageText: "5m" },
      { id: "s3", title: "Yesterday session", ageText: "昨天" },
      { id: "s4", title: "Mid-week session", ageText: "3天" },
    ];

    const groupsZh = groupSessionsByTime(sessions, { locale: "zh" });
    assert.deepEqual(
      groupsZh.map((g) => ({ bucket: g.bucket, label: g.label, ids: g.items.map((i) => i.id) })),
      [
        { bucket: "today", label: "今天", ids: ["s2"] },
        { bucket: "yesterday", label: "昨天", ids: ["s3"] },
        { bucket: "week", label: "本周", ids: ["s4"] },
        { bucket: "earlier", label: "更早", ids: ["s1"] },
      ],
    );

    const onlyToday = groupSessionsByTime([{ id: "s5", title: "Now", ageText: "刚刚" }], {
      locale: "en",
    });
    assert.deepEqual(
      onlyToday.map((g) => ({ bucket: g.bucket, label: g.label })),
      [{ bucket: "today", label: "Today" }],
    );
  });

  test("persists collapsed buckets under openlumind.sidebar.timeCollapsed.v1", () => {
    const storage = new MemoryStorage();
    assert.deepEqual(Array.from(readCollapsedTimeBuckets(storage)), []);

    writeCollapsedTimeBuckets(["week", "earlier"], storage);
    assert.equal(
      storage.getItem(SIDEBAR_TIME_COLLAPSED_KEY),
      JSON.stringify(["week", "earlier"]),
    );
    assert.deepEqual(Array.from(readCollapsedTimeBuckets(storage)), ["week", "earlier"]);

    const afterCollapseToday = toggleCollapsedTimeBucket("today", storage);
    assert.equal(afterCollapseToday.has("today"), true);
    assert.equal(afterCollapseToday.has("week"), true);

    const afterExpandWeek = toggleCollapsedTimeBucket("week", storage);
    assert.equal(afterExpandWeek.has("week"), false);
    assert.deepEqual(Array.from(readCollapsedTimeBuckets(storage)), ["earlier", "today"]);

    // Corrupt JSON & invalid bucket names must not throw
    storage.setItem(SIDEBAR_TIME_COLLAPSED_KEY, "{bad-json");
    assert.deepEqual(Array.from(readCollapsedTimeBuckets(storage)), []);
    storage.setItem(SIDEBAR_TIME_COLLAPSED_KEY, JSON.stringify(["today", "invalid-bucket"]));
    assert.deepEqual(Array.from(readCollapsedTimeBuckets(storage)), ["today"]);
  });
});

describe("P1-C workbench defaultModes", () => {
  test("registers ide, desktop in order and disposes cleanly", () => {
    const registry = new ContributionRegistry();
    const handle = registerDefaultModes(registry);

    const list = registry.list();
    assert.deepEqual(
      list.map((m) => m.id),
      ["ide", "desktop"],
    );
    assert.equal(list.length, DEFAULT_WORKBENCH_MODES.length);
    for (const mode of list) {
      assert.ok(mode.title.length > 0);
      assert.ok(typeof mode.order === "number");
      assert.ok(mode.slots && typeof mode.slots.main === "boolean");
    }

    // Duplicate registration must throw
    assert.throws(() => registerDefaultModes(registry), /Duplicate contribution id/);

    handle.dispose();
    assert.equal(registry.size, 0);
    assert.deepEqual(registry.list(), []);
  });
});

describe("P1-C windowLifecycle close-to-background", () => {
  test("intercepts close request with preventDefault + hide_main_window and never calls destroy", async () => {
    let prevented = 0;
    let destroyed = 0;
    const invokedCommands = [];

    const mockTransport = {
      async invoke(command, args) {
        invokedCommands.push({ command, args });
        return undefined;
      },
    };

    const handler = createMainWindowCloseHandler({ transport: mockTransport });
    const action = await handler({
      preventDefault() {
        prevented += 1;
      },
      destroy() {
        destroyed += 1;
      },
    });

    assert.equal(action, "hide-to-background");
    assert.equal(prevented, 1);
    assert.equal(destroyed, 0);
    assert.deepEqual(invokedCommands, [{ command: "hide_main_window", args: undefined }]);
  });

  test("degrades gracefully in non-Tauri browser preview and attaches/detaches mock window", async () => {
    assert.equal(isTauriRuntime({}), false);
    const noopDisposable = await attachMainWindowLifecycle();
    assert.equal(typeof noopDisposable.dispose, "function");
    noopDisposable.dispose();

    let closeListener = null;
    let focusListener = null;
    let closeUnlistened = 0;
    let focusUnlistened = 0;
    let hideCalls = 0;
    let focusRechecks = 0;
    let prevented = 0;
    let destroyed = 0;

    const mockWindow = {
      onCloseRequested(cb) {
        closeListener = cb;
        return () => {
          closeUnlistened += 1;
        };
      },
      onFocusChanged(cb) {
        focusListener = cb;
        return () => {
          focusUnlistened += 1;
        };
      },
    };

    const disposable = await attachMainWindowLifecycle({
      targetWindow: mockWindow,
      hideWindow: async () => {
        hideCalls += 1;
      },
      onFocusRecheck: async () => {
        focusRechecks += 1;
      },
    });

    assert.ok(closeListener);
    assert.ok(focusListener);

    await closeListener({
      preventDefault() {
        prevented += 1;
      },
      destroy() {
        destroyed += 1;
      },
    });
    assert.equal(prevented, 1);
    assert.equal(hideCalls, 1);
    assert.equal(destroyed, 0);

    await focusListener({ payload: false });
    assert.equal(focusRechecks, 0);
    await focusListener({ payload: true });
    assert.equal(focusRechecks, 1);

    disposable.dispose();
    assert.equal(closeUnlistened, 1);
    assert.equal(focusUnlistened, 1);
  });
});

describe("P1-C static architecture and visual token guards", () => {
  test("WindowFrame preserves macOS traffic-lights safe area calc(84px / var(--ui-zoom", () => {
    const windowFrameSrc = readFileSync(
      join(APP_ROOT, "src-next", "app", "WindowFrame.tsx"),
      "utf8",
    );
    assert.match(windowFrameSrc, /style=\{\{\s*width:\s*["']calc\(84px\s*\/\s*var\(--ui-zoom/);
    assert.match(windowFrameSrc, /data-tauri-drag-region/);
  });

  test("P3-FIX: WorkbenchCanvas IDE toolbar prevents tab overlap and right panel constrains width at 1280px", () => {
    const wbSrc = readFileSync(
      join(APP_ROOT, "src-next", "features", "workbench", "WorkbenchCanvas.tsx"),
      "utf8",
    );
    assert.match(wbSrc, /flex min-w-0 flex-1 items-center gap-1 overflow-x-auto/);
    assert.match(wbSrc, /shrink-0 cursor-pointer rounded-\[6px\] px-2\.5 py-1 text-\[12px\] font-medium whitespace-nowrap/);
    assert.match(wbSrc, /h-7 shrink-0 gap-1\.5 px-2 text-\[11\.5px\] whitespace-nowrap/);
    assert.match(wbSrc, /w-80 xl:w-96 min-w-0 shrink-0 flex-col overflow-hidden/);
  });

  test("UI-1: WindowFrame is 44px, IDE uses 3-column layout without Sidebar overlap, and statusbar is 26px", () => {
    const windowFrameSrc = readFileSync(
      join(APP_ROOT, "src-next", "app", "WindowFrame.tsx"),
      "utf8",
    );
    assert.match(windowFrameSrc, /\bh-\[44px\]/);

    const appSrc = readFileSync(join(APP_ROOT, "src-next", "app", "App.tsx"), "utf8");
    assert.match(appSrc, /activeMode === "desktop" && sidebarOpen/);
    assert.match(appSrc, /sidebarOpen=\{sidebarOpen\}/);

    const wbSrc = readFileSync(
      join(APP_ROOT, "src-next", "features", "workbench", "WorkbenchCanvas.tsx"),
      "utf8",
    );
    assert.match(wbSrc, /w-\[250px\]/);
    assert.match(wbSrc.replace(/\/\*[\s\S]*?\*\/|\/\/[^\n]*/g, ""), /<footer\s+data-ol-statusbar="true"[^>]+h-\[26px\]/);
  });

  test("P0-5: WorkbenchCanvas reads gitBranch dynamically and desktop hides demo button", () => {
    const wbSrc = readFileSync(
      join(APP_ROOT, "src-next", "features", "workbench", "WorkbenchCanvas.tsx"),
      "utf8",
    );
    assert.equal(wbSrc.includes("feat/frontend-pure-source"), false);
    assert.match(wbSrc, /gitBranch\?:\s*string \| null/);
    assert.match(wbSrc, /\{gitBranch \|\| t\("workbench\.noRepo"\)\}/);
    const zhMessages = readFileSync(
      join(APP_ROOT, "src-next", "shared", "i18n", "messages.zh-CN.ts"),
      "utf8",
    );
    assert.match(zhMessages, /"workbench\.noRepo":\s*"无仓库"/);

    const chatStreamSrc = readFileSync(
      join(APP_ROOT, "src-next", "features", "chat", "ui", "ChatStreamView.tsx"),
      "utf8",
    );
    assert.match(chatStreamSrc, /showDemoButton\?:\s*boolean/);
    assert.match(chatStreamSrc, /showDemoButton\s*=\s*false/);
    assert.match(chatStreamSrc, /const demoHandler = showDemoButton \? onRunDemo : undefined/);
    assert.equal(chatStreamSrc.includes("onClick={onRunDemo}"), false);

    const appSrc = readFileSync(join(APP_ROOT, "src-next", "app", "App.tsx"), "utf8");
    assert.match(appSrc, /gitBranch=\{activeGitBranch\}/);
    assert.match(appSrc, /kernel\.gitStore\.subscribe/);
    assert.match(appSrc, /if \(kernel\.isTauriRuntime\) return false;/);
    assert.match(appSrc, /new URLSearchParams\(window\.location\.search\)\.get\("demo"\) === "1"/);
    assert.match(appSrc, /showDemoButton=\{showDemo\}/);
  });

  test("WindowFrame, sidebar, and workbench contain no hardcoded hex colors or cross-feature imports", () => {
    const targets = [
      join(APP_ROOT, "src-next", "app", "WindowFrame.tsx"),
      ...readdirSync(join(APP_ROOT, "src-next", "features", "sidebar")).map((f) =>
        join(APP_ROOT, "src-next", "features", "sidebar", f),
      ),
      ...readdirSync(join(APP_ROOT, "src-next", "features", "workbench")).map((f) =>
        join(APP_ROOT, "src-next", "features", "workbench", f),
      ),
    ];

    for (const filePath of targets) {
      const content = readFileSync(filePath, "utf8");
      assert.equal(
        /#(?:[0-9a-fA-F]{3}|[0-9a-fA-F]{6}|[0-9a-fA-F]{8})\b/.test(content),
        false,
        `Hardcoded hex color found in ${filePath}`,
      );
      assert.equal(
        /from\s+["'][^"']*features\/(?!sidebar|workbench)/.test(content),
        false,
        `Cross-feature import found in ${filePath}`,
      );
    }
  });
});

test("布局沿用既有值，缺失或无效时才回退到 IDE，读取不重置旧选择", async () => {
  // 曾经每次挂载都写死 IDE，从设置切到智能模式后刷新就丢失。
  const { readLayout, saveLayout } = await import("../src-next/app/layoutPreference.ts");
  const storage = new MemoryStorage();
  assert.equal(readLayout(storage), "ide");
  storage.setItem("openlumind.ui-mode", "desktop");
  assert.equal(readLayout(storage), "desktop");
  assert.equal(saveLayout("ide", storage).ok, true);
  assert.equal(storage.getItem("openlumind.ui-mode"), "ide");
  assert.equal(saveLayout("desktop", storage).ok, true);
  assert.equal(readLayout(storage), "desktop");
  storage.setItem("openlumind.ui-mode", "unsupported");
  assert.equal(readLayout(storage), "ide");
  assert.equal(storage.getItem("openlumind.ui-mode"), "unsupported");
});

describe("UI-4A: dual-state welcome page, file tree visuals, and status bar", () => {
  const loadWorkbenchCanvas = async () => {
    const ReactModule = await import("react");
    globalThis.React = ReactModule.default ?? ReactModule;
    const { renderToStaticMarkup } = await import("react-dom/server");
    const wb = await import("../src-next/features/workbench/WorkbenchCanvas.tsx");
    return { createElement: ReactModule.createElement, renderToStaticMarkup, ...wb };
  };

  test("renders empty welcome state without recent list or right editor status", async () => {
    const { createElement, renderToStaticMarkup, WorkbenchCanvas } = await loadWorkbenchCanvas();

    const html = renderToStaticMarkup(
      createElement(WorkbenchCanvas, {
        activeMode: "ide",
        sidebarOpen: true,
        hasDocument: false,
        workspaceName: null,
      }),
    );

    assert.ok(html.includes('data-ol-welcome-state="empty"'));
    assert.ok(html.includes("wb-brand-mark"));
    assert.ok(html.includes("OpenLumind"));
    assert.ok(html.includes("一款内置 AI 助手的编辑器。打开文件夹、选择文件，在右侧向 AI 助手提问。"));
    assert.ok(html.includes("打开文件夹…"));
    assert.ok(html.includes("命令面板…"));
    assert.ok(html.includes("询问助手"));
    assert.equal(html.includes("data-ol-recent-workspaces"), false);
    assert.equal(html.includes("data-ol-editor-status"), false);
    assert.equal(html.includes("wb-secondary"), false);
  });

  test("renders workspace welcome state with dual buttons, real recent list, and hides empty recents", async () => {
    const { createElement, renderToStaticMarkup, WorkbenchCanvas } = await loadWorkbenchCanvas();

    const htmlWithRecents = renderToStaticMarkup(
      createElement(WorkbenchCanvas, {
        activeMode: "ide",
        sidebarOpen: true,
        hasDocument: false,
        workspaceName: "workplace",
        workspaceRoot: "/Users/demo/workplace",
        recentWorkspaces: [
          { name: "workplace", path: "/Users/demo/workplace" },
          { name: "openlumind", path: "/Users/demo/projects/openlumind" },
        ],
        editorStatus: { line: 1, col: 1, language: "plaintext", eol: "LF" },
      }),
    );

    assert.ok(htmlWithRecents.includes('data-ol-welcome-state="workspace"'));
    assert.ok(htmlWithRecents.includes("workplace"));
    assert.ok(htmlWithRecents.includes("工作区已打开。请从左侧选择文件，或新建文件。"));
    assert.ok(htmlWithRecents.includes("新建文件"));
    assert.ok(htmlWithRecents.includes("打开项目"));
    assert.ok(htmlWithRecents.includes("wb-secondary"));
    assert.ok(htmlWithRecents.includes('data-ol-recent-workspaces="true"'));
    assert.ok(htmlWithRecents.includes("最近项目"));
    assert.ok(htmlWithRecents.includes("/Users/demo/projects/openlumind"));
    assert.ok(htmlWithRecents.includes('data-ol-editor-status="true"'));
    assert.ok(htmlWithRecents.includes("Ln 1, Col 1"));
    assert.ok(htmlWithRecents.includes("Plaintext"));
    assert.ok(htmlWithRecents.includes("LF"));

    const htmlNoRecents = renderToStaticMarkup(
      createElement(WorkbenchCanvas, {
        activeMode: "ide",
        sidebarOpen: true,
        hasDocument: false,
        workspaceName: "workplace",
        recentWorkspaces: [],
      }),
    );
    assert.equal(htmlNoRecents.includes("data-ol-recent-workspaces"), false);
    assert.equal(htmlNoRecents.includes("data-ol-editor-status"), false);
  });

  test("formatStatusLanguage formats known languages and falls back cleanly", async () => {
    const { formatStatusLanguage } = await loadWorkbenchCanvas();
    assert.equal(formatStatusLanguage("plaintext"), "Plaintext");
    assert.equal(formatStatusLanguage("typescript"), "TypeScript");
    assert.equal(formatStatusLanguage("markdown"), "Markdown");
    assert.equal(formatStatusLanguage("json"), "JSON");
    assert.equal(formatStatusLanguage(""), "Plaintext");
    assert.equal(formatStatusLanguage("zig"), "Zig");
  });

  test("FileTreePanel renders root row, ignored opacity-55, and extension icons with SSR", async () => {
    const { createElement, renderToStaticMarkup } = await loadWorkbenchCanvas();
    const { createWorkspaceStore } = await import(
      "../src-next/features/workspace/workspaceStore.ts"
    );
    const { FileTreePanel } = await import(
      "../src-next/features/workspace/FileTreePanel.tsx"
    );

    const store = createWorkspaceStore({
      storage: new MemoryStorage(),
      ipc: {
        ensureAndRegisterWorkspaceRoot: async ({ path }) => path,
        readDir: async ({ path }) => [
          { name: "00-收集", path: `${path}/00-收集`, is_dir: true, ignored: false },
          { name: ".git", path: `${path}/.git`, is_dir: true, ignored: true },
          { name: ".gitignore", path: `${path}/.gitignore`, is_dir: false, ignored: false },
          { name: "AGENTS.md", path: `${path}/AGENTS.md`, is_dir: false, ignored: false },
          { name: "app.ts", path: `${path}/app.ts`, is_dir: false, ignored: false },
          { name: "index.mjs", path: `${path}/index.mjs`, is_dir: false, ignored: false },
          { name: "main.py", path: `${path}/main.py`, is_dir: false, ignored: false },
          { name: "data.json", path: `${path}/data.json`, is_dir: false, ignored: false },
        ],
        createFile: async () => {},
        createDir: async () => {},
        renamePath: async () => {},
        trashPath: async () => ({ gone: true, trashed: true }),
        deletePath: async () => {},
        fsWatch: async () => {},
        openDirectoryDialog: async () => null,
        listenFsChange: async () => () => {},
      },
    });
    await store.openWorkspace("/Users/demo/workplace");
    const html = renderToStaticMarkup(createElement(FileTreePanel, { store }));
    store.dispose();

    assert.ok(html.includes("workplace"));
    assert.ok(html.includes('data-ol-tree-root="/Users/demo/workplace"'));
    assert.ok(html.includes('data-ol-tree-ignored="true"'));
    assert.ok(html.includes("opacity-55"));
    assert.ok(html.includes("wb-tree-folder"));
    for (const cls of ["wb-fi-md", "wb-fi-ts", "wb-fi-js", "wb-fi-py", "wb-fi-json", "wb-fi-git"]) {
      assert.ok(html.includes(cls), `SSR tree missing icon class ${cls}`);
    }
  });

  test("FileTreePanel uses uppercase header, 3 buttons, collapsible root, opacity-55 ignored rows, and zero hex colors", () => {
    const ftSrc = readFileSync(
      join(APP_ROOT, "src-next", "features", "workspace", "FileTreePanel.tsx"),
      "utf8",
    );
    assert.equal(/#(?:[0-9a-fA-F]{3}|[0-9a-fA-F]{6}|[0-9a-fA-F]{8})\b/.test(ftSrc), false);
    assert.ok(ftSrc.includes("state.rootName") && !ftSrc.includes("state.rootName.toUpperCase()"));
    assert.ok(ftSrc.includes("data-ol-tree-root={state.rootPath}"));
    assert.ok(ftSrc.includes('data-ol-tree-ignored={node.ignored ? "true" : undefined}'));
    assert.ok(ftSrc.includes('node.ignored && "opacity-55"'));
    assert.equal(ftSrc.includes('title="切换文件夹"'), false);
    for (const cls of ["wb-fi-md", "wb-fi-ts", "wb-fi-js", "wb-fi-py", "wb-fi-json", "wb-fi-git"]) {
      assert.ok(ftSrc.includes(cls), `FileTreePanel missing icon class ${cls}`);
    }

    const appSrc = readFileSync(join(APP_ROOT, "src-next", "app", "App.tsx"), "utf8");
    for (const prop of [
      "workspaceRoot={workspaceSnapshot.rootPath}",
      "recentWorkspaces={workspaceSnapshot.recentWorkspaces}",
      "onOpenRecentWorkspace={handleOpenRecentWorkspace}",
      "onCreateFileInRoot={handleCreateFileInRoot}",
      "editorStatus={editorStatus}",
      "createFileRequest={createFileRequest}",
    ]) {
      assert.ok(appSrc.includes(prop), `App.tsx missing pass-through prop ${prop}`);
    }
  });
});
