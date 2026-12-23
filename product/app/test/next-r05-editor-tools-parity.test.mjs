import { describe, test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import React, { createElement as h } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { register } from "tsx/esm/api";

// solarPaths.tsx 使用 classic JSX transform，Node 下需提前挂载全局 React。
globalThis.React = React;
register();

const { createEditorStore } = await import("../src-next/features/editor/editorStore.ts");
const { EditorTabBar } = await import("../src-next/features/editor/EditorTabBar.tsx");
const { TerminalPanel } = await import("../src-next/features/terminal/TerminalPanel.tsx");
const { TerminalStore } = await import("../src-next/features/terminal/terminalStore.ts");
const { WorkspaceStore } = await import("../src-next/features/workspace/workspaceStore.ts");
const { createSearchStore } = await import("../src-next/features/search/searchStore.ts");

const SRC_NEXT = resolve(import.meta.dirname, "../src-next");

function createMemoryFilePort(initialFiles = {}) {
  const files = new Map(Object.entries(initialFiles));
  const failReads = new Set();
  return {
    files,
    failReads,
    async readTextFile(path) {
      if (failReads.has(path)) {
        throw new Error(`READ_FAILED:${path}`);
      }
      if (!files.has(path)) {
        throw new Error(`ENOENT:${path}`);
      }
      return files.get(path);
    },
    async writeTextFileIfUnchangedHashed({ path, content }) {
      files.set(path, content);
      return "";
    },
  };
}

describe("R05 editor & tools parity guards", () => {
  test("1. editorStore.reorderTab reorders tabs while preserving activeTabId and dirty state", async () => {
    const port = createMemoryFilePort({
      "/ws/a.ts": "const a = 1;",
      "/ws/b.ts": "const b = 2;",
      "/ws/c.ts": "const c = 3;",
    });
    const editor = createEditorStore({ filePort: port });
    try {
      await editor.openFile("/ws/a.ts");
      await editor.openFile("/ws/b.ts");
      await editor.openFile("/ws/c.ts");
      editor.updateContent("/ws/b.ts", "const b = 200;");
      editor.activateTab("/ws/a.ts");

      assert.equal(editor.reorderTab("/ws/c.ts", "/ws/a.ts"), true);
      let snap = editor.getSnapshot();
      assert.deepEqual(snap.tabs.map((t) => t.path), ["/ws/c.ts", "/ws/a.ts", "/ws/b.ts"]);
      assert.equal(snap.activeTabId, "/ws/a.ts");
      assert.equal(snap.tabs.find((t) => t.path === "/ws/b.ts")?.dirty, true);

      assert.equal(editor.reorderTab("/ws/a.ts", "/ws/a.ts"), false);
      assert.equal(editor.reorderTab("/ws/missing.ts", "/ws/a.ts"), false);
      assert.equal(editor.reorderTab("/ws/a.ts", "/ws/missing.ts"), false);
      snap = editor.getSnapshot();
      assert.deepEqual(snap.tabs.map((t) => t.path), ["/ws/c.ts", "/ws/a.ts", "/ws/b.ts"]);
    } finally {
      editor.dispose();
    }
  });

  test("2. editorStore.syncPathRenamed updates file & dir tabs, activeTabId and revealTarget while preserving dirty buffers and skipping collisions", async () => {
    const port = createMemoryFilePort({
      "/ws/dir/one.ts": "export const one = 1;",
      "/ws/dir/two.js": "export const two = 2;",
      "/ws/single.txt": "hello",
      "/ws/occupied.md": "# existing",
    });
    const editor = createEditorStore({ filePort: port });
    try {
      await editor.openFile("/ws/dir/one.ts");
      await editor.openFile("/ws/dir/two.js");
      await editor.openFile("/ws/single.txt");
      await editor.openFile("/ws/occupied.md");

      editor.updateContent("/ws/dir/one.ts", "export const one = 111;");
      editor.setCursor("/ws/dir/one.ts", 5, 9);
      await editor.revealLocation("/ws/dir/two.js", 3, 4);

      // 目录重命名：子标签全部迁移，脏内容、光标、activeTabId 与 revealTarget 同步更新
      assert.equal(editor.syncPathRenamed("/ws/dir", "/ws/renamed"), 2);
      let snap = editor.getSnapshot();
      assert.deepEqual(snap.tabs.map((t) => t.path), [
        "/ws/renamed/one.ts",
        "/ws/renamed/two.js",
        "/ws/single.txt",
        "/ws/occupied.md",
      ]);
      const movedOne = snap.tabs.find((t) => t.path === "/ws/renamed/one.ts");
      assert.equal(movedOne?.dirty, true);
      assert.equal(movedOne?.content, "export const one = 111;");
      assert.equal(movedOne?.cursorLine, 5);
      assert.equal(movedOne?.cursorColumn, 9);
      assert.equal(snap.activeTabId, "/ws/renamed/two.js");
      assert.equal(snap.revealTarget?.path, "/ws/renamed/two.js");

      // 单文件重命名更新标题与语言推断
      assert.equal(editor.syncPathRenamed("/ws/single.txt", "/ws/single.json"), 1);
      snap = editor.getSnapshot();
      const renamedJson = snap.tabs.find((t) => t.path === "/ws/single.json");
      assert.equal(renamedJson?.title, "single.json");
      assert.equal(renamedJson?.language, "json");

      // 目标路径已被其他标签占用时跳过，不覆盖既有标签
      assert.equal(editor.syncPathRenamed("/ws/single.json", "/ws/occupied.md"), 0);
      snap = editor.getSnapshot();
      assert.equal(snap.tabs.find((t) => t.path === "/ws/occupied.md")?.content, "# existing");
      assert.ok(snap.tabs.some((t) => t.path === "/ws/single.json"));
    } finally {
      editor.dispose();
    }
  });

  test("3. editorStore.syncPathDeleted closes clean file/dir tabs only and preserves dirty tabs", async () => {
    const port = createMemoryFilePort({
      "/ws/keep.ts": "keep",
      "/ws/del/clean.ts": "clean",
      "/ws/del/dirty.ts": "dirty-orig",
      "/ws/del-other/file.ts": "other",
    });
    const editor = createEditorStore({ filePort: port });
    try {
      await editor.openFile("/ws/keep.ts");
      await editor.openFile("/ws/del/clean.ts");
      await editor.openFile("/ws/del/dirty.ts");
      await editor.openFile("/ws/del-other/file.ts");
      editor.updateContent("/ws/del/dirty.ts", "dirty-unsaved");
      await editor.revealLocation("/ws/del/clean.ts", 1, 1);

      assert.equal(editor.syncPathDeleted("/ws/del"), 1);
      const snap = editor.getSnapshot();
      assert.deepEqual(snap.tabs.map((t) => t.path), [
        "/ws/keep.ts",
        "/ws/del/dirty.ts",
        "/ws/del-other/file.ts",
      ]);
      assert.equal(snap.activeTabId, "/ws/keep.ts");
      assert.equal(snap.revealTarget, null);
      assert.equal(snap.tabs.find((t) => t.path === "/ws/del/dirty.ts")?.content, "dirty-unsaved");
    } finally {
      editor.dispose();
    }
  });

  test("4. editorStore.reloadCleanTabs reloads clean tabs only and survives individual read errors", async () => {
    const port = createMemoryFilePort({
      "/ws/a.ts": "old-a",
      "/ws/b.ts": "old-b",
      "/ws/c.ts": "old-c",
    });
    const editor = createEditorStore({ filePort: port });
    try {
      await editor.openFile("/ws/a.ts");
      await editor.openFile("/ws/b.ts");
      await editor.openFile("/ws/c.ts");
      editor.updateContent("/ws/b.ts", "dirty-b");

      port.files.set("/ws/a.ts", "new-a");
      port.files.set("/ws/b.ts", "disk-b");
      port.failReads.add("/ws/c.ts");

      const reloaded = await editor.reloadCleanTabs();
      assert.equal(reloaded, 1);
      const snap = editor.getSnapshot();
      assert.equal(snap.tabs.find((t) => t.path === "/ws/a.ts")?.content, "new-a");
      assert.equal(snap.tabs.find((t) => t.path === "/ws/b.ts")?.content, "dirty-b");
      assert.equal(snap.tabs.find((t) => t.path === "/ws/c.ts")?.content, "old-c");
    } finally {
      editor.dispose();
    }
  });

  test("5. WorkspaceStore rename/delete and SearchStore replaceAll propagate to editorStore callbacks", async () => {
    const port = createMemoryFilePort({
      "/ws/old.ts": "hello world",
      "/ws/dirty.ts": "hello dirty",
    });
    const editor = createEditorStore({ filePort: port });
    const ws = new WorkspaceStore({
      storage: null,
      ipc: {
        async ensureAndRegisterWorkspaceRoot({ path }) { return path; },
        async readDir() { return []; },
        async createFile() {},
        async createDir() {},
        async renamePath({ from, to }) {
          port.files.set(to, port.files.get(from) ?? "");
          port.files.delete(from);
        },
        async trashPath({ path }) {
          port.files.delete(path);
          return { gone: true };
        },
        async deletePath() {},
        async fsWatch() {},
        async openDirectoryDialog() { return null; },
        async listenFsChange() { return () => {}; },
      },
      onPathRenamed: (from, to) => editor.syncPathRenamed(from, to),
      onPathDeleted: (target) => editor.syncPathDeleted(target),
    });

    const reloadPromises = [];
    const search = createSearchStore({
      initialWorkspaceRoot: "/ws",
      ipc: {
        async searchInProject() {
          return {
            files: [
              { path: "/ws/new.ts", name: "new.ts", rel: "new.ts", matches: [{ line: 1, column: 1, start: 0, end: 5, text: "hello world" }] },
              { path: "/ws/dirty.ts", name: "dirty.ts", rel: "dirty.ts", matches: [{ line: 1, column: 1, start: 0, end: 5, text: "hello dirty" }] },
            ],
            scanned_files: 2,
            truncated: false,
            size_skipped: 0,
          };
        },
        async replaceInProject() {
          port.files.set("/ws/new.ts", "HI world");
          port.files.set("/ws/dirty.ts", "HI dirty");
          return { files_changed: 2, replacements: 2 };
        },
        async replaceInFile({ filePath }) {
          if (filePath === "/ws/new.ts") {
            port.files.set("/ws/new.ts", "HEY world");
            return 1;
          }
          return 0;
        },
        async listProjectFiles() { return { files: [], truncated: false }; },
        async findFilesScan() { return { files: [], truncated: false }; },
      },
      onFilesReplaced: (_summary, paths) => {
        reloadPromises.push(editor.reloadCleanTabs(paths));
      },
    });

    try {
      await ws.openWorkspace("/ws");
      await editor.openFile("/ws/old.ts");
      await editor.openFile("/ws/dirty.ts");
      editor.updateContent("/ws/dirty.ts", "unsaved local");

      await ws.renamePath("/ws/old.ts", "new.ts");
      assert.deepEqual(editor.getSnapshot().tabs.map((t) => t.path), ["/ws/new.ts", "/ws/dirty.ts"]);

      // project 范围替换 -> 干净标签重载，脏标签保持
      search.setQuery("hello");
      search.setReplaceText("HI");
      await search.replaceAll();
      await Promise.all(reloadPromises);
      assert.equal(editor.getSnapshot().tabs.find((t) => t.path === "/ws/new.ts")?.content, "HI world");
      assert.equal(editor.getSnapshot().tabs.find((t) => t.path === "/ws/dirty.ts")?.content, "unsaved local");

      // filtered_files 范围替换 -> 仅重载 changedPaths
      search.setIncludeGlob("*.ts");
      search.setQuery("HI");
      search.setReplaceText("HEY");
      await search.replaceAll();
      await Promise.all(reloadPromises);
      assert.equal(editor.getSnapshot().tabs.find((t) => t.path === "/ws/new.ts")?.content, "HEY world");

      // 删除干净标签关闭，脏标签保留
      await ws.deletePath("/ws/new.ts");
      await ws.deletePath("/ws/dirty.ts");
      assert.deepEqual(editor.getSnapshot().tabs.map((t) => t.path), ["/ws/dirty.ts"]);
    } finally {
      search.dispose();
      ws.dispose();
      editor.dispose();
    }
  });

  test("6. EditorTabBar renders draggable tabs, dirty dot and wires into EditorPanel", () => {
    const markup = renderToStaticMarkup(
      h(EditorTabBar, {
        tabs: [
          {
            id: "/ws/a.ts",
            path: "/ws/a.ts",
            title: "a.ts",
            language: "typescript",
            content: "a",
            savedContent: "b",
            baselineSha256: null,
            dirty: true,
            cursorLine: 1,
            cursorColumn: 1,
            conflict: null,
            lastSavedAt: null,
          },
          {
            id: "/ws/b.json",
            path: "/ws/b.json",
            title: "b.json",
            language: "json",
            content: "{}",
            savedContent: "{}",
            baselineSha256: null,
            dirty: false,
            cursorLine: 1,
            cursorColumn: 1,
            conflict: null,
            lastSavedAt: null,
          },
        ],
        activeTabId: "/ws/a.ts",
        onActivateTab: () => {},
        onRequestCloseTab: () => {},
        onReorderTab: () => {},
      }),
    );
    assert.match(markup, /draggable="true"/);
    assert.match(markup, /role="tab"/);
    assert.match(markup, /wb-tab-dirty/);
    assert.match(markup, /关闭 a\.ts（未保存修改）/);

    const editorPanelSrc = readFileSync(resolve(SRC_NEXT, "features/editor/EditorPanel.tsx"), "utf8");
    assert.match(editorPanelSrc, /<EditorTabBar/);
    assert.match(editorPanelSrc, /store\.reorderTab/);
  });

  test("7. TerminalPanel wires split/maximize actions with aria-pressed and renders cleanly without hardcoded hex", () => {
    const store = new TerminalStore({ defaultCwd: "/ws", desktopRuntime: false });
    try {
      const html = renderToStaticMarkup(h(TerminalPanel, { store }));
      assert.match(html, /id="termSplitBtn"[^>]*aria-pressed="false"/);
      assert.match(html, /id="termMaxBtn"[^>]*aria-pressed="false"/);
      assert.match(html, /新建终端（当前项目目录）/);
    } finally {
      store.dispose();
    }

    const panelSrc = readFileSync(resolve(SRC_NEXT, "features/terminal/TerminalPanel.tsx"), "utf8");
    assert.match(panelSrc, /onClick=\{\(\) => void handleToggleSplit\(\)\}/);
    assert.match(panelSrc, /onClick=\{handleToggleMaximize\}/);
    assert.match(panelSrc, /data-ol-terminal-split="true"/);
    assert.match(panelSrc, /data-ol-terminal-maximized=/);
    assert.equal(/#[0-9a-fA-F]{3,8}\b/.test(panelSrc), false, "TerminalPanel.tsx must not contain hardcoded hex");
  });

  test("8. R05 panels guard IME composition and bootstrap wires workspace/search callbacks into editorStore", () => {
    for (const rel of [
      "features/workspace/FileTreePanel.tsx",
      "features/terminal/TerminalPanel.tsx",
      "features/git/GitPanel.tsx",
      "features/workbench/WorkbenchCanvas.tsx",
    ]) {
      const src = readFileSync(resolve(SRC_NEXT, rel), "utf8");
      assert.match(src, /isImeComposing/, `${rel} should import and use isImeComposing`);
    }

    const bootstrapSrc = readFileSync(resolve(SRC_NEXT, "app/bootstrap.ts"), "utf8");
    assert.match(bootstrapSrc, /editorStoreRef\?\.syncPathRenamed\(from, to\)/);
    assert.match(bootstrapSrc, /editorStoreRef\?\.syncPathDeleted\(target\)/);
    assert.match(bootstrapSrc, /editorStoreRef\?\.reloadCleanTabs\(paths\)/);
  });
});
