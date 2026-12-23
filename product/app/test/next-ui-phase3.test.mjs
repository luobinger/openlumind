import assert from "node:assert/strict";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import React, { createElement as h } from "react";
import { renderToStaticMarkup as render } from "react-dom/server";
import { parse } from "node-html-parser";
import { register } from "tsx/esm/api";

register();
globalThis.React = React;

const APP_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const SRC_NEXT = join(APP_ROOT, "src-next");
const readSource = (rel) => readFileSync(join(SRC_NEXT, rel), "utf8");
const mount = (component, props = {}) => parse(render(h(component, props)));

const { WorkbenchCanvas } = await import("../src-next/features/workbench/WorkbenchCanvas.tsx");
const {
  DEFAULT_WORKBENCH_LAYOUT,
  WORKBENCH_LAYOUT_KEY,
  normalizeWorkbenchLayout,
  readWorkbenchLayout,
  saveWorkbenchLayout,
} = await import("../src-next/features/workbench/workbenchLayout.ts");
const { MemoryStorage } = await import("../src-next/core/storage/safeStorage.ts");
const {
  createEditorStore,
  computeSha256Hex,
} = await import("../src-next/features/editor/editorStore.ts");
const { applyEditorCloseChoice } = await import("../src-next/features/editor/editorClose.ts");
const { createGitStore } = await import("../src-next/features/git/gitStore.ts");
const { GitPanel } = await import("../src-next/features/git/GitPanel.tsx");
const { TerminalStore } = await import("../src-next/features/terminal/terminalStore.ts");

function withGlobalStorage(storage, fn) {
  const descriptor = Object.getOwnPropertyDescriptor(globalThis, "localStorage");
  Object.defineProperty(globalThis, "localStorage", {
    configurable: true,
    value: storage,
  });
  try {
    return fn();
  } finally {
    if (descriptor) Object.defineProperty(globalThis, "localStorage", descriptor);
    else delete globalThis.localStorage;
  }
}

test("欢迎页空态展示真实最近项目，没有最近项目时不伪造列表", () => {
  const withRecents = mount(WorkbenchCanvas, {
    activeMode: "ide",
    recentWorkspaces: [
      { path: "/tmp/alpha", name: "alpha" },
      { path: "/tmp/beta", name: "beta" },
    ],
  });
  const recent = withRecents.querySelector('[data-ol-recent-workspaces="true"]');
  assert.ok(recent, "未打开项目时应展示最近项目");
  assert.match(recent.text, /alpha/);
  assert.match(recent.text, /\/tmp\/beta/);

  const withoutRecents = mount(WorkbenchCanvas, { activeMode: "ide" });
  assert.equal(withoutRecents.querySelector('[data-ol-recent-workspaces="true"]'), null);
});

test("左栏四个页签始终可发现，选中项与面板语义对应且带 roving tabindex", () => {
  const workbench = mount(WorkbenchCanvas, {
    activeMode: "ide",
    sidebarOpen: true,
    leftTab: "search",
    fileTreeSlot: h("div", { "data-slot": "files" }, "文件槽"),
    searchSlot: h("div", { "data-slot": "search" }, "搜索槽"),
    gitSlot: h("div", { "data-slot": "git" }, "Git槽"),
    debugSlot: h("div", { "data-slot": "debug" }, "调试槽"),
  });
  const tabs = workbench.querySelectorAll("[data-ol-left-tab]");
  assert.equal(tabs.length, 4);
  assert.deepEqual(
    tabs.map((tab) => tab.getAttribute("data-ol-left-tab")),
    ["files", "search", "git", "debug"],
  );
  const selected = tabs.filter((tab) => tab.getAttribute("aria-selected") === "true");
  assert.equal(selected.length, 1);
  assert.equal(selected[0].getAttribute("data-ol-left-tab"), "search");
  for (const tab of tabs) {
    const id = tab.getAttribute("id");
    const controls = tab.getAttribute("aria-controls");
    assert.ok(id && controls);
    assert.equal(tab.getAttribute("tabindex"), tab === selected[0] ? "0" : "-1");
  }
  const panel = workbench.querySelector('[role="tabpanel"][data-ol-left-panel="search"]');
  assert.ok(panel, "搜索页签应渲染对应面板");
  assert.equal(panel.getAttribute("aria-labelledby"), selected[0].getAttribute("id"));
  assert.match(panel.text, /搜索槽/);
  assert.doesNotMatch(workbench.text, /文件槽|Git槽|调试槽/);
});

test("布局偏好拒绝损坏值、钳制尺寸并支持局部往返", () => {
  assert.deepEqual(normalizeWorkbenchLayout(null), DEFAULT_WORKBENCH_LAYOUT);
  assert.deepEqual(normalizeWorkbenchLayout("broken"), DEFAULT_WORKBENCH_LAYOUT);

  const clamped = normalizeWorkbenchLayout({
    leftWidth: 9999,
    chatWidth: 1,
    bottomHeight: -20,
    terminalWidth: 5,
    leftTab: "not-a-tab",
    centerTab: "nope",
    rightTab: 42,
    terminalOpen: "yes",
    rightPanelOpen: true,
  });
  assert.equal(clamped.leftWidth, 460);
  assert.equal(clamped.chatWidth, 320);
  assert.equal(clamped.bottomHeight, 120);
  assert.equal(clamped.terminalWidth, 320);
  assert.equal(clamped.leftTab, "files");
  assert.equal(clamped.centerTab, "split");
  assert.equal(clamped.rightTab, "browser");
  assert.equal(clamped.terminalOpen, false);
  assert.equal(clamped.rightPanelOpen, true);

  const storage = new MemoryStorage();
  assert.equal(saveWorkbenchLayout({
    leftWidth: 333,
    leftTab: "search",
    terminalWidth: 500,
    rightPanelOpen: true,
  }, storage).ok, true);
  assert.equal(saveWorkbenchLayout({ chatWidth: 512 }, storage).ok, true);

  const restored = readWorkbenchLayout(storage);
  assert.equal(restored.leftWidth, 333);
  assert.equal(restored.chatWidth, 512);
  assert.equal(restored.leftTab, "search");
  assert.equal(restored.terminalWidth, 500);
  assert.equal(restored.rightPanelOpen, true);

  const corrupted = new MemoryStorage({ [WORKBENCH_LAYOUT_KEY]: "{not json" });
  assert.deepEqual(readWorkbenchLayout(corrupted), DEFAULT_WORKBENCH_LAYOUT);
});

test("工作台按已保存的宽度渲染，App 侧页签与开关也走同一份布局记忆", () => {
  const storage = new MemoryStorage();
  saveWorkbenchLayout({ leftWidth: 333, leftTab: "debug" }, storage);
  const workbench = withGlobalStorage(storage, () =>
    mount(WorkbenchCanvas, {
      activeMode: "ide",
      sidebarOpen: true,
      centerTab: "editor",
    }),
  );
  const rail = workbench.querySelector("[data-ol-ide-left-rail]");
  assert.match(rail.getAttribute("style"), /width:\s*333px/);

  const appSource = readSource("app/App.tsx");
  assert.match(appSource, /useState\(\(\) => readWorkbenchLayout\(\)\)/);
  assert.match(
    appSource,
    /saveWorkbenchLayout\(\{ leftTab, centerTab, rightTab, terminalOpen, rightPanelOpen \}\)/,
  );
  assert.doesNotMatch(
    appSource,
    /setActiveMode\(modeId\);\s*\n\s*setRightPanelOpen\(false\)/,
    "切换布局模式不应清空预览面板位置",
  );
});

function createDiskFilePort() {
  return {
    readTextFile: (path) => readFile(path, "utf8"),
    async writeTextFileIfUnchangedHashed({ path, expectedSha256, content }) {
      const current = await readFile(path, "utf8");
      const currentSha = await computeSha256Hex(current);
      if (expectedSha256 && currentSha !== expectedSha256) {
        const error = new Error("File was changed after it was read");
        error.code = "CONFLICT";
        throw error;
      }
      await writeFile(path, content, "utf8");
      return computeSha256Hex(content);
    },
    async writeTextFile({ path, content }) {
      await writeFile(path, content, "utf8");
    },
  };
}

test("临时项目：取消关闭不写盘， discard 不写盘，保存写盘，外部冲突不覆盖", async () => {
  const dir = await mkdtemp(join(tmpdir(), "ol-next-phase3-"));
  const file = join(dir, "app.ts");
  await writeFile(file, "const value = 1;\n", "utf8");
  const store = createEditorStore({ filePort: createDiskFilePort() });
  try {
    const tab = await store.openFile(file);
    store.updateContent(tab.id, "const value = 2;\n");
    assert.equal(store.getSnapshot().activeTab?.dirty, true);

    const cancelled = await applyEditorCloseChoice(store, tab.id, "cancel");
    assert.deepEqual(cancelled, { closed: false, saved: false });
    assert.equal(store.getSnapshot().tabs.length, 1);
    assert.equal(store.getSnapshot().activeTab?.dirty, true);
    assert.equal(await readFile(file, "utf8"), "const value = 1;\n");

    const discarded = await applyEditorCloseChoice(store, tab.id, "discard");
    assert.deepEqual(discarded, { closed: true, saved: false });
    assert.equal(store.getSnapshot().tabs.length, 0);
    assert.equal(await readFile(file, "utf8"), "const value = 1;\n");

    const saving = await store.openFile(file);
    store.updateContent(saving.id, "const value = 3;\n");
    const saved = await applyEditorCloseChoice(store, saving.id, "save");
    assert.deepEqual(saved, { closed: true, saved: true });
    assert.equal(store.getSnapshot().tabs.length, 0);
    assert.equal(await readFile(file, "utf8"), "const value = 3;\n");

    const conflictedTab = await store.openFile(file);
    store.updateContent(conflictedTab.id, "const value = 4;\n");
    await writeFile(file, "external change\n", "utf8");
    const conflict = await applyEditorCloseChoice(store, conflictedTab.id, "save");
    assert.equal(conflict.closed, false);
    assert.equal(conflict.saved, false);
    assert.match(conflict.conflict ?? "", /changed/i);
    assert.equal(store.getSnapshot().tabs.length, 1);
    assert.ok(store.getSnapshot().activeTab?.conflict);
    assert.equal(await readFile(file, "utf8"), "external change\n");

    const discardConflict = await applyEditorCloseChoice(store, conflictedTab.id, "discard");
    assert.equal(discardConflict.closed, true);
    assert.equal(await readFile(file, "utf8"), "external change\n");
  } finally {
    store.dispose();
    await rm(dir, { recursive: true, force: true });
  }
});

test("差异视图带关闭与在编辑器打开入口，关闭后回到无差异状态", async () => {
  const port = new Proxy(
    {
      diff: async () => "@@ -1 +1 @@\n-old\n+new\n",
      status: async () => ({ is_repo: true, branch: "main", files: [] }),
    },
    {
      get(target, property) {
        if (property in target) return target[property];
        return async () => null;
      },
    },
  );
  const store = createGitStore(port, "/repo");
  try {
    await store.refresh();
    await store.selectDiff("src/a.ts", false);
    assert.equal(store.getSnapshot().selectedDiff?.rel, "src/a.ts");

    const panel = mount(GitPanel, { store, onOpenFile() {} });
    assert.match(panel.text, /Diff: src\/a\.ts/);
    assert.match(panel.text, /在编辑器打开/);
    assert.ok(panel.querySelector('button[aria-label="关闭差异"]'));
    assert.match(panel.text, /\+new/);

    store.clearDiff();
    assert.equal(store.getSnapshot().selectedDiff, null);
    assert.equal(store.getSnapshot().diffText, "");
    assert.equal(store.getSnapshot().diffLoading, false);
  } finally {
    store.dispose();
  }
});

function createTerminalPort() {
  const calls = { adopt: 0, revive: 0, foreground: 0, capabilities: 0 };
  const port = {
    termOpen: async () => 1,
    termAttach: async () => {},
    termWrite: async () => {},
    termResize: async () => {},
    termClose: async () => {},
    termAdopt: async () => {
      calls.adopt += 1;
      await new Promise((done) => setTimeout(done, 5));
      return [];
    },
    termCwd: async () => null,
    termFlow: async () => {},
    termForegroundIds: async () => {
      calls.foreground += 1;
      return [];
    },
    termReviveTake: async () => {
      calls.revive += 1;
      await new Promise((done) => setTimeout(done, 5));
      return [{ label: "恢复 1", cwd: "/tmp", content: "hello", savedAt: 1 }];
    },
    shellCapabilities: async () => {
      calls.capabilities += 1;
      return {
        default: { program: "zsh", oneshot: [], interactive: [], kind: "posix", label: "zsh" },
      };
    },
    createChannel: () => ({ dispose() {} }),
  };
  return { port, calls };
}

test("终端 Store 并发或重复 bootstrap 只恢复一次会话，销毁后不再拉取", async () => {
  const { port, calls } = createTerminalPort();
  const store = new TerminalStore({ ipc: port, isDesktopRuntime: () => true });
  await Promise.all([store.bootstrap(), store.bootstrap()]);
  await store.bootstrap();
  assert.equal(calls.adopt, 1);
  assert.equal(calls.revive, 1);
  assert.equal(calls.foreground, 1);
  assert.equal(calls.capabilities, 1);
  assert.equal(store.getSnapshot().sessions.length, 1, "恢复会话不能重复创建");

  store.dispose();
  assert.equal(store.getSnapshot().sessions.length, 0);
  await store.bootstrap();
  assert.equal(calls.adopt, 1);
  assert.equal(calls.revive, 1);
});
