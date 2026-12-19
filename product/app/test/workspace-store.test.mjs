import { describe, test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { register } from "tsx/esm/api";

register();

const APP_ROOT = fileURLToPath(new URL("../", import.meta.url));

const {
  WorkspaceStore,
  RECENT_WORKSPACES_STORAGE_KEY,
  LAST_WORKSPACE_STORAGE_KEY,
} = await import("../src-next/features/workspace/workspaceStore.ts");
const { MemoryStorage } = await import("../src-next/core/storage/safeStorage.ts");

function createMockWorkspaceIpc(initialFs = {}) {
  const calls = [];
  const dirs = new Map();
  let fsChangeHandler = null;
  let unlistenCount = 0;

  for (const [dirPath, entries] of Object.entries(initialFs)) {
    dirs.set(dirPath, [...entries]);
  }

  const ipc = {
    async ensureAndRegisterWorkspaceRoot(args) {
      calls.push({ cmd: "ensure_and_register_workspace_root", args });
      return args.path;
    },
    async readDir(args) {
      calls.push({ cmd: "read_dir", args });
      const entries = dirs.get(args.path);
      if (!entries) {
        throw new Error(`Directory not found: ${args.path}`);
      }
      return [...entries];
    },
    async createFile(args) {
      calls.push({ cmd: "create_file", args });
      const idx = args.path.lastIndexOf("/");
      const parent = args.path.slice(0, idx);
      const name = args.path.slice(idx + 1);
      const list = dirs.get(parent) ?? [];
      list.push({ name, path: args.path, is_dir: false, ignored: false });
      dirs.set(parent, list);
    },
    async createDir(args) {
      calls.push({ cmd: "create_dir", args });
      const idx = args.path.lastIndexOf("/");
      const parent = args.path.slice(0, idx);
      const name = args.path.slice(idx + 1);
      const list = dirs.get(parent) ?? [];
      list.push({ name, path: args.path, is_dir: true, ignored: false });
      dirs.set(parent, list);
      dirs.set(args.path, []);
    },
    async renamePath(args) {
      calls.push({ cmd: "rename_path", args });
      const idx = args.from.lastIndexOf("/");
      const parent = args.from.slice(0, idx);
      const newName = args.to.slice(args.to.lastIndexOf("/") + 1);
      const list = dirs.get(parent) ?? [];
      const target = list.find((e) => e.path === args.from);
      if (!target) {
        throw new Error(`Missing source: ${args.from}`);
      }
      target.name = newName;
      target.path = args.to;
    },
    async trashPath(args) {
      calls.push({ cmd: "trash_path", args });
      const idx = args.path.lastIndexOf("/");
      const parent = args.path.slice(0, idx);
      const list = dirs.get(parent) ?? [];
      const next = list.filter((e) => e.path !== args.path);
      dirs.set(parent, next);
      return { gone: true, restoreFrom: null };
    },
    async deletePath(args) {
      calls.push({ cmd: "delete_path", args });
    },
    async fsWatch(args) {
      calls.push({ cmd: "fs_watch", args });
    },
    async fsUnwatch(args) {
      calls.push({ cmd: "fs_unwatch", args });
    },
    async openDirectoryDialog(options) {
      calls.push({ cmd: "open_directory_dialog", args: options });
      return null;
    },
    async listenFsChange(handler) {
      calls.push({ cmd: "listen_fs_change" });
      fsChangeHandler = handler;
      return () => {
        unlistenCount += 1;
        fsChangeHandler = null;
      };
    },
  };

  return {
    ipc,
    calls,
    dirs,
    emitFsChange(payload) {
      if (fsChangeHandler) {
        return fsChangeHandler(payload);
      }
      return Promise.resolve();
    },
    getUnlistenCount() {
      return unlistenCount;
    },
  };
}

describe("WorkspaceStore", () => {
  test("openWorkspace 必先调用 ensureAndRegisterWorkspaceRoot 再 readDir 与 fsWatch", async () => {
    const mock = createMockWorkspaceIpc({
      "/repo/demo": [
        { name: "README.md", path: "/repo/demo/README.md", is_dir: false, ignored: false },
        { name: "src", path: "/repo/demo/src", is_dir: true, ignored: false },
      ],
    });
    const storage = new MemoryStorage();
    const store = new WorkspaceStore({ ipc: mock.ipc, storage, now: () => 1000 });

    await store.openWorkspace("/repo/demo");

    assert.equal(mock.calls[0].cmd, "ensure_and_register_workspace_root");
    assert.deepEqual(mock.calls[0].args, { path: "/repo/demo" });
    assert.equal(mock.calls[1].cmd, "read_dir");
    assert.ok(mock.calls.some((c) => c.cmd === "fs_watch"));

    const snap = store.getSnapshot();
    assert.equal(snap.rootPath, "/repo/demo");
    assert.equal(snap.rootName, "demo");
    assert.equal(snap.watching, true);
    assert.deepEqual(
      snap.tree.map((n) => n.name),
      ["src", "README.md"],
    );

    store.dispose();
    assert.equal(mock.getUnlistenCount(), 1);
  });

  test("最近项目去重、持久化与启动恢复 restoreLastWorkspace", async () => {
    let clock = 100;
    const mock = createMockWorkspaceIpc({
      "/repo/alpha": [{ name: "a.ts", path: "/repo/alpha/a.ts", is_dir: false, ignored: false }],
      "/repo/beta": [{ name: "b.ts", path: "/repo/beta/b.ts", is_dir: false, ignored: false }],
    });
    const storage = new MemoryStorage();
    const store1 = new WorkspaceStore({ ipc: mock.ipc, storage, now: () => (clock += 10) });

    await store1.openWorkspace("/repo/alpha");
    await store1.openWorkspace("/repo/beta");
    await store1.openWorkspace("/repo/alpha");

    const recent = store1.getSnapshot().recentWorkspaces;
    assert.equal(recent.length, 2);
    assert.deepEqual(
      recent.map((r) => r.path),
      ["/repo/alpha", "/repo/beta"],
    );
    assert.equal(storage.getItem(LAST_WORKSPACE_STORAGE_KEY), "/repo/alpha");
    assert.ok(storage.getItem(RECENT_WORKSPACES_STORAGE_KEY));
    store1.dispose();

    const store2 = new WorkspaceStore({ ipc: mock.ipc, storage });
    const restored = await store2.restoreLastWorkspace();
    assert.equal(restored, true);
    assert.equal(store2.getSnapshot().rootPath, "/repo/alpha");
    assert.equal(store2.getSnapshot().recentWorkspaces.length, 2);
    store2.dispose();
  });

  test("toggleDir 懒加载排序（目录优先、字母序）与错误态处理", async () => {
    const mock = createMockWorkspaceIpc({
      "/repo/proj": [
        { name: "z.ts", path: "/repo/proj/z.ts", is_dir: false, ignored: false },
        { name: "src", path: "/repo/proj/src", is_dir: true, ignored: false },
        { name: "broken", path: "/repo/proj/broken", is_dir: true, ignored: false },
      ],
      "/repo/proj/src": [
        { name: "index.ts", path: "/repo/proj/src/index.ts", is_dir: false, ignored: false },
        { name: "app.ts", path: "/repo/proj/src/app.ts", is_dir: false, ignored: false },
        { name: "utils", path: "/repo/proj/src/utils", is_dir: true, ignored: false },
      ],
    });
    const store = new WorkspaceStore({ ipc: mock.ipc, storage: new MemoryStorage() });
    await store.openWorkspace("/repo/proj");

    await store.toggleDir("/repo/proj/src");
    const srcNode = store.getSnapshot().tree.find((n) => n.name === "src");
    assert.equal(srcNode?.expanded, true);
    assert.equal(srcNode?.loaded, true);
    assert.deepEqual(
      srcNode?.children.map((c) => c.name),
      ["utils", "app.ts", "index.ts"],
    );

    // 折叠与再次展开不重复发 readDir
    const readDirCountBefore = mock.calls.filter((c) => c.cmd === "read_dir").length;
    await store.toggleDir("/repo/proj/src");
    assert.equal(store.getSnapshot().tree.find((n) => n.name === "src")?.expanded, false);
    await store.toggleDir("/repo/proj/src");
    assert.equal(store.getSnapshot().tree.find((n) => n.name === "src")?.expanded, true);
    const readDirCountAfter = mock.calls.filter((c) => c.cmd === "read_dir").length;
    assert.equal(readDirCountAfter, readDirCountBefore);

    // 读取失败时如实记录错误态
    await assert.rejects(() => store.toggleDir("/repo/proj/broken"), /Directory not found/);
    const brokenNode = store.getSnapshot().tree.find((n) => n.name === "broken");
    assert.equal(brokenNode?.loading, false);
    assert.match(brokenNode?.error ?? "", /Directory not found/);
    assert.match(store.getSnapshot().error ?? "", /Directory not found/);

    store.dispose();
  });

  test("createFile / createDir / renamePath / deletePath 真实操作与回收站语义", async () => {
    const mock = createMockWorkspaceIpc({
      "/repo/ws": [],
    });
    const store = new WorkspaceStore({ ipc: mock.ipc, storage: new MemoryStorage() });
    await store.openWorkspace("/repo/ws");

    const filePath = await store.createFile("/repo/ws", "hello.ts");
    assert.equal(filePath, "/repo/ws/hello.ts");
    assert.equal(store.getSnapshot().tree.some((n) => n.name === "hello.ts"), true);

    const dirPath = await store.createDir("/repo/ws", "docs");
    assert.equal(dirPath, "/repo/ws/docs");
    assert.equal(store.getSnapshot().tree.some((n) => n.name === "docs" && n.isDir), true);

    const renamed = await store.renamePath("/repo/ws/hello.ts", "world.ts");
    assert.equal(renamed, "/repo/ws/world.ts");
    assert.equal(store.getSnapshot().tree.some((n) => n.name === "world.ts"), true);
    assert.equal(store.getSnapshot().tree.some((n) => n.name === "hello.ts"), false);

    await store.deletePath("/repo/ws/world.ts");
    const trashCall = mock.calls.find((c) => c.cmd === "trash_path");
    assert.ok(trashCall);
    assert.deepEqual(trashCall.args, {
      path: "/repo/ws/world.ts",
      WriteRoots: ["/repo/ws"],
    });
    assert.equal(store.getSnapshot().tree.some((n) => n.name === "world.ts"), false);

    store.dispose();
  });

  test("fs-change 外部事件触发已展开目录自动刷新", async () => {
    const mock = createMockWorkspaceIpc({
      "/repo/watch": [{ name: "src", path: "/repo/watch/src", is_dir: true, ignored: false }],
      "/repo/watch/src": [{ name: "a.ts", path: "/repo/watch/src/a.ts", is_dir: false, ignored: false }],
    });
    const store = new WorkspaceStore({ ipc: mock.ipc, storage: new MemoryStorage() });
    await store.openWorkspace("/repo/watch");
    await store.toggleDir("/repo/watch/src");

    mock.dirs.get("/repo/watch/src").push({
      name: "b.ts",
      path: "/repo/watch/src/b.ts",
      is_dir: false,
      ignored: false,
    });

    await mock.emitFsChange({
      paths: ["/repo/watch/src/b.ts"],
      missing: [],
    });

    const srcNode = store.getSnapshot().tree.find((n) => n.name === "src");
    assert.deepEqual(
      srcNode?.children.map((c) => c.name),
      ["a.ts", "b.ts"],
    );

    store.dispose();
  });

  test("WorkbenchCanvas.tsx 不再包含写死的 IDE_TREE_ITEMS 假文件树，且 FileTreePanel 零硬编码十六进制色值", () => {
    const workbenchSrc = readFileSync(
      join(APP_ROOT, "src-next", "features", "workbench", "WorkbenchCanvas.tsx"),
      "utf8",
    );
    assert.equal(workbenchSrc.includes("IDE_TREE_ITEMS"), false);
    assert.equal(workbenchSrc.includes("fileTreeSlot"), true);

    const fileTreePanelSrc = readFileSync(
      join(APP_ROOT, "src-next", "features", "workspace", "FileTreePanel.tsx"),
      "utf8",
    );
    assert.equal(/#[0-9a-fA-F]{3,8}\b/.test(fileTreePanelSrc), false);
  });
});
