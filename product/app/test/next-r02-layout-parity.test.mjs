// R02 窗口壳层、双布局几何与跨工作区编辑器/会话防串位回归守卫。
import { describe, test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { registerHooks } from "node:module";
import { register } from "tsx/esm/api";
import React, { createElement as h } from "react";
import { renderToStaticMarkup } from "react-dom/server";

registerHooks({
  load(url, context, nextLoad) {
    if (url.endsWith(".css")) {
      return { format: "module", source: "export default {};", shortCircuit: true };
    }
    return nextLoad(url, context);
  },
});
register();
globalThis.React = React;

const APP_ROOT = resolve(fileURLToPath(new URL("..", import.meta.url)));
const SRC_NEXT = join(APP_ROOT, "src-next");

const { MemoryStorage } = await import("../src-next/core/storage/index.ts");
const { createEditorStore, isPathInsideRoot } = await import(
  "../src-next/features/editor/editorStore.ts"
);
const { paneSizes } = await import("../src-next/features/workbench/paneSizes.ts");
const {
  WORKBENCH_LAYOUT_KEY,
  DEFAULT_WORKBENCH_LAYOUT,
  normalizeWorkbenchLayout,
  readWorkbenchLayout,
  saveWorkbenchLayout,
} = await import("../src-next/features/workbench/workbenchLayout.ts");
const { syncDesktopDocument } = await import(
  "../src-next/features/workbench/desktopState.ts"
);
const { MODE_KEY, readLayout, saveLayout } = await import(
  "../src-next/app/layoutPreference.ts"
);
const { bindSessionResume } = await import("../src-next/app/sessionResume.ts");
const { WindowFrame } = await import("../src-next/app/WindowFrame.tsx");
const { WorkbenchCanvas } = await import(
  "../src-next/features/workbench/WorkbenchCanvas.tsx"
);
const { AgentBar } = await import("../src-next/features/agentbar/AgentBar.tsx");

function createFakeFilePort(initialFiles) {
  const files = new Map(Object.entries(initialFiles));
  return {
    async readTextFile(path) {
      if (!files.has(path)) throw new Error(`missing ${path}`);
      return files.get(path);
    },
    async writeTextFileIfUnchangedHashed({ path, content }) {
      files.set(path, content);
      return "fake-sha";
    },
  };
}

describe("R02 cross-workspace editor tab isolation", () => {
  test("isPathInsideRoot enforces segment boundaries without prefix collisions", () => {
    assert.equal(isPathInsideRoot("/tmp/sum/a.js", "/tmp/sum"), true);
    assert.equal(isPathInsideRoot("/tmp/sum", "/tmp/sum"), true);
    assert.equal(isPathInsideRoot("/tmp/sum-ide/a.js", "/tmp/sum"), false);
    assert.equal(isPathInsideRoot("/tmp/notes.md", "/tmp/sum"), false);
    assert.equal(isPathInsideRoot("/tmp/a.js", "/"), true);
  });

  test("pruneWorkspaceTabs closes clean old tabs, keeps dirty/external/nested tabs and clears stale revealTarget", async () => {
    const store = createEditorStore({
      filePort: createFakeFilePort({
        "/tmp/sum-desktop/sum.mjs": "export const sum = (a, b) => a + b;\n",
        "/tmp/sum-desktop/draft.mjs": "export const draft = 1;\n",
        "/tmp/sum-desktop/sub/nested.ts": "export const nested = true;\n",
        "/tmp/notes.md": "# external note\n",
      }),
    });
    try {
      await store.openFile("/tmp/sum-desktop/sum.mjs");
      const draftTab = await store.openFile("/tmp/sum-desktop/draft.mjs");
      store.updateContent(draftTab.id, "export const draft = 2;\n");
      await store.openFile("/tmp/notes.md");
      await store.revealLocation("/tmp/sum-desktop/sum.mjs", 1, 1);
      assert.equal(store.getSnapshot().tabs.length, 3);
      assert.equal(store.getSnapshot().revealTarget?.path, "/tmp/sum-desktop/sum.mjs");

      const removed = store.pruneWorkspaceTabs("/tmp/sum-desktop", "/tmp/sum-ide");
      assert.equal(removed, 1, "只应关闭干净的旧工作区标签 sum.mjs");
      const snap = store.getSnapshot();
      assert.deepEqual(
        snap.tabs.map((t) => t.path),
        ["/tmp/sum-desktop/draft.mjs", "/tmp/notes.md"],
      );
      assert.equal(snap.revealTarget, null, "指向已关闭旧标签的 revealTarget 应被清空");
      assert.equal(snap.activeTabId, "/tmp/sum-desktop/draft.mjs");

      // 无可清理项（再次调用）应返回 0
      assert.equal(store.pruneWorkspaceTabs("/tmp/sum-desktop", "/tmp/sum-ide"), 0);

      // 切到子目录时，子目录内干净标签保留
      await store.openFile("/tmp/sum-desktop/sub/nested.ts");
      assert.equal(store.pruneWorkspaceTabs("/tmp/sum-desktop", "/tmp/sum-desktop/sub"), 0);
      assert.ok(store.getSnapshot().tabs.some((t) => t.path === "/tmp/sum-desktop/sub/nested.ts"));
    } finally {
      store.dispose();
    }
  });

  test("bootstrap.ts calls editorStore.pruneWorkspaceTabs on workspace root switch", () => {
    const source = readFileSync(join(SRC_NEXT, "app", "bootstrap.ts"), "utf8");
    assert.match(source, /const previousRoot = lastWorkspaceRoot;/);
    assert.match(source, /editorStore\.pruneWorkspaceTabs\(previousRoot,\s*nextRoot\)/);
  });
});

describe("R02 viewport geometry, layout storage & desktop DOM contract", () => {
  test("paneSizes clamps cleanly across 1440 / 1180 / 880 / 390 viewports", () => {
    for (const [w, h] of [
      [1440, 900],
      [1180, 760],
      [880, 560],
      [390, 844],
    ]) {
      const s = paneSizes(w, h, true, true, false);
      assert.ok(Number.isFinite(s.leftMax) && s.leftMax >= 185 && s.leftMax <= 460);
      assert.ok(Number.isFinite(s.rightMax(250)) && s.rightMax(250) >= 320 && s.rightMax(250) <= 800);
      assert.ok(Number.isFinite(s.terminalMax) && s.terminalMax >= 320);
      assert.ok(Number.isFinite(s.bottomMax) && s.bottomMax >= 120);
      if (w >= 1180) {
        assert.ok(
          w - s.left(250) - Math.min(440, s.rightMax(250)) >= 280,
          `${w}px 视口应为中央编辑区保留 >=280px`,
        );
      }
    }
  });

  test("workbenchLayout & layoutPreference normalize invalid values and reject legacy game mode", () => {
    const storage = new MemoryStorage({
      [WORKBENCH_LAYOUT_KEY]: "{broken",
      [MODE_KEY]: "game",
    });
    assert.deepEqual(readWorkbenchLayout(storage), DEFAULT_WORKBENCH_LAYOUT);
    assert.equal(readLayout(storage), "ide");

    saveLayout("desktop", storage);
    assert.equal(readLayout(storage), "desktop");

    const clamped = normalizeWorkbenchLayout({
      leftWidth: 9999,
      chatWidth: 10,
      bottomHeight: 5000,
      terminalWidth: 10,
      leftTab: "bogus",
      centerTab: "bogus",
      rightTab: "bogus",
      terminalOpen: true,
      rightPanelOpen: "yes",
    });
    assert.equal(clamped.leftWidth, 460);
    assert.equal(clamped.chatWidth, 320);
    assert.equal(clamped.bottomHeight, 600);
    assert.equal(clamped.terminalWidth, 320);
    assert.equal(clamped.leftTab, "files");
    assert.equal(clamped.centerTab, "split");
    assert.equal(clamped.rightTab, "browser");
    assert.equal(clamped.terminalOpen, true);
    assert.equal(clamped.rightPanelOpen, false);

    saveWorkbenchLayout({ leftWidth: 300, terminalOpen: true }, storage);
    assert.equal(readWorkbenchLayout(storage).leftWidth, 300);
    assert.equal(readWorkbenchLayout(storage).terminalOpen, true);
  });

  test("syncDesktopDocument writes all 6 data-desk-* attrs in desktop mode and clears them in ide mode", () => {
    const root = { dataset: {} };
    syncDesktopDocument(root, "desktop", true, false);
    assert.deepEqual(root.dataset, {
      uiMode: "desktop",
      deskPanel: "open",
      deskTerm: "1",
      deskFiles: "0",
      deskBrowser: "0",
      deskSurface: "code",
      deskSide: "collapsed",
    });
    syncDesktopDocument(root, "ide", false, true);
    assert.deepEqual(root.dataset, { uiMode: "ide" });
  });
});

describe("R02 session resume isolation & shell SSR structure", () => {
  test("bindSessionResume blocks cross-project, closed, or deleted sessions and restores valid match", async () => {
    const runCase = async ({ saved, root, rows, deleted = [] }) => {
      const storage = new MemoryStorage({
        "openlumind.last-session.v1": JSON.stringify(saved),
      });
      const selected = [];
      let sessionState = {
        activeSessionId: "s-init",
        sessions: rows,
        deletedSessionIds: deleted,
        loading: false,
        error: null,
        jumpTarget: null,
      };
      const chat = {
        getState: () => ({ sessionId: "s-init" }),
        subscribeMeta: () => ({ dispose() {} }),
        store: { getSnapshot: () => ({ messages: [] }) },
      };
      const sessions = {
        getSnapshot: () => sessionState,
        subscribe: () => () => {},
        loadSessions: async () => {},
        setActiveSession: (id) => selected.push(id),
      };
      const workspace = {
        getSnapshot: () => ({ rootPath: root }),
        restoreLastWorkspace: async () => true,
      };
      const d = bindSessionResume(chat, sessions, workspace, storage);
      await new Promise((r) => setTimeout(r, 10));
      d.dispose();
      return selected;
    };

    assert.deepEqual(
      await runCase({
        saved: { id: "s-old", root: "/tmp/proj-a" },
        root: "/tmp/proj-b",
        rows: [{ id: "s-old", project: "/tmp/proj-a", isClosed: false }],
      }),
      [],
      "不同项目绝不能串恢复旧会话",
    );
    assert.deepEqual(
      await runCase({
        saved: { id: "s-closed", root: "/tmp/proj-a" },
        root: "/tmp/proj-a",
        rows: [{ id: "s-closed", project: "/tmp/proj-a", isClosed: true }],
      }),
      [],
      "已关闭会话绝不能恢复",
    );
    assert.deepEqual(
      await runCase({
        saved: { id: "s-del", root: "/tmp/proj-a" },
        root: "/tmp/proj-a",
        rows: [{ id: "s-del", project: "/tmp/proj-a", isClosed: false }],
        deleted: ["s-del"],
      }),
      [],
      "墓碑会话绝不能恢复",
    );
    assert.deepEqual(
      await runCase({
        saved: { id: "s-ok", root: "/tmp/proj-a" },
        root: "/tmp/proj-a",
        rows: [{ id: "s-ok", project: "/tmp/proj-a", isClosed: false }],
      }),
      ["s-ok"],
      "同项目有效会话应恢复",
    );
  });

  test("WindowFrame, WorkbenchCanvas & AgentBar preserve key layout contracts without Game mode", () => {
    const wfIde = renderToStaticMarkup(
      h(WindowFrame, {
        isMacOs: true,
        mode: "ide",
        assistantOpen: true,
        settingsOpen: false,
        sidebarOpen: true,
        onToggleSidebar() {},
        quickSettings: h("div", null, "qs"),
        onPopupChange() {},
        hasDocument: false,
        notifications: [],
      }),
    );
    assert.match(wfIde, /data-ol-traffic-lights-safe-area="true"/);
    assert.match(wfIde, /calc\(84px \/ var\(--ui-zoom, 1\)\)/);
    assert.match(wfIde, /data-tauri-drag-region/);
    assert.match(wfIde, /role="radiogroup"/);
    assert.equal(/data-mode="game"/.test(wfIde), false);
    assert.match(wfIde, /data-ol-action="toggle-debug"/);
    assert.equal(/class="wb-rail-toggle"/.test(wfIde), false);

    const wfDesktop = renderToStaticMarkup(
      h(WindowFrame, {
        isMacOs: true,
        mode: "desktop",
        assistantOpen: true,
        settingsOpen: false,
        sidebarOpen: false,
        onToggleSidebar() {},
        quickSettings: h("div", null, "qs"),
        onPopupChange() {},
        hasDocument: false,
        notifications: [],
      }),
    );
    assert.match(wfDesktop, /class="wb-rail-toggle"/);
    assert.equal(/data-ol-action="toggle-debug"/.test(wfDesktop), false);

    const recents = Array.from({ length: 8 }, (_, i) => ({
      path: `/tmp/p${i}`,
      name: `p${i}`,
    }));
    const wbIde = renderToStaticMarkup(
      h(WorkbenchCanvas, {
        activeMode: "ide",
        sidebarOpen: true,
        hasDocument: false,
        recentWorkspaces: recents,
      }),
    );
    assert.match(wbIde, /data-ol-statusbar="true"/);
    assert.match(wbIde, /data-ol-welcome-state="empty"/);
    assert.equal((wbIde.match(/class="wb-recent-name"/g) ?? []).length, 6, "最近项目最多展示 6 条");
    assert.equal((wbIde.match(/data-ol-left-tab=/g) ?? []).length, 4);

    const wbDesktop = renderToStaticMarkup(
      h(WorkbenchCanvas, {
        activeMode: "desktop",
        sidebarOpen: true,
        terminalOpen: true,
      }),
    );
    assert.equal(/data-ol-statusbar="true"/.test(wbDesktop), false);
    assert.match(wbDesktop, /editorwrap has-terminal/);

    const barCompact = renderToStaticMarkup(
      h(AgentBar, {
        compact: true,
        activeModelName: "求和助手",
        contextWindowTokens: 128000,
        gatewayStatus: "connected",
        activeToolsCount: 1,
        pendingGatesCount: 2,
      }),
    );
    assert.match(barCompact, /求和助手/);
    assert.match(barCompact, />3</);

    const barStd = renderToStaticMarkup(
      h(AgentBar, {
        activeModelName: "求和助手",
        contextWindowTokens: 128000,
        gatewayStatus: "connected",
        workspaceMode: "ide",
      }),
    );
    assert.match(barStd, /data-testid="agent-bar-capsule"/);
    assert.match(barStd, /128K/);
  });
});
