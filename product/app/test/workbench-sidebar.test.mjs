import { describe, test } from "node:test";
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { register } from "tsx/esm/api";

register();

const APP_ROOT = new URL("../", import.meta.url).pathname;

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

  test("persists collapsed buckets under ol_sidebar_time_collapsed_v1", () => {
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
    assert.match(wbSrc, /\{gitBranch \|\| "无仓库"\}/);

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
  storage.setItem("michael-ide.ui-mode", "desktop");
  assert.equal(readLayout(storage), "desktop");
  assert.equal(saveLayout("ide", storage).ok, true);
  assert.equal(storage.getItem("michael-ide.ui-mode"), "ide");
  assert.equal(saveLayout("desktop", storage).ok, true);
  assert.equal(readLayout(storage), "desktop");
  storage.setItem("michael-ide.ui-mode", "unsupported");
  assert.equal(readLayout(storage), "ide");
  assert.equal(storage.getItem("michael-ide.ui-mode"), "unsupported");
});
