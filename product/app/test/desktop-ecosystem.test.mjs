import { describe, test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { register } from "tsx/esm/api";

register();

const APP_ROOT = fileURLToPath(new URL("../", import.meta.url));

const ipc = await import("../src-next/core/ipc/index.ts");
const desktop = await import("../src-next/core/desktop/index.ts");
const { MemoryStorage } = await import("../src-next/core/storage/safeStorage.ts");

function createMockNativeStore(initial = {}) {
  const data = new Map(Object.entries(initial));
  let saveCalls = 0;
  let closed = false;
  return {
    data,
    get saveCalls() {
      return saveCalls;
    },
    get closed() {
      return closed;
    },
    handle: {
      async get(key) {
        return data.get(key);
      },
      async set(key, value) {
        data.set(key, value);
      },
      async has(key) {
        return data.has(key);
      },
      async delete(key) {
        return data.delete(key);
      },
      async clear() {
        data.clear();
      },
      async keys() {
        return Array.from(data.keys());
      },
      async save() {
        saveCalls += 1;
      },
      async close() {
        closed = true;
      },
    },
  };
}

describe("core/ipc native plugin safe degradation (non-Tauri)", () => {
  test("all native plugin wrappers safely degrade outside Tauri runtime", async () => {
    assert.equal(ipc.isTauriRuntime({}), false);
    assert.equal(await ipc.isNotificationPermissionGranted(), false);
    assert.equal(await ipc.requestNotificationPermission(), "denied");
    assert.equal(await ipc.sendNativeNotification({ title: "Hello" }), false);
    assert.equal(await ipc.openDesktopStore("openlumind-prefs.json"), null);
    assert.equal(await ipc.checkAppUpdate(), null);
    assert.equal(await ipc.openExternalUrl("https://example.com"), false);
    assert.equal(await ipc.relaunchApp(), false);

    const unlisten = await ipc.listenWindowFileDrop(() => {
      throw new Error("should never fire outside Tauri");
    });
    assert.equal(typeof unlisten, "function");
    assert.doesNotThrow(() => unlisten());
  });
});

describe("core/desktop notifications controller", () => {
  test("sends native notification when unfocused and requests permission automatically", async () => {
    const sent = [];
    let permission = false;
    let requestCount = 0;

    const controller = desktop.createDesktopNotificationController({
      enabled: true,
      onlyWhenUnfocused: true,
      isWindowFocused: () => false,
      isNativeAvailable: () => true,
      native: {
        async isPermissionGranted() {
          return permission;
        },
        async requestPermission() {
          requestCount += 1;
          permission = true;
          return "granted";
        },
        async sendNotification(opts) {
          sent.push(opts);
          return true;
        },
      },
      webNotification: null,
    });

    const res = await controller.notifyTaskComplete("构建完成", "所有检查已通过");
    assert.equal(res.sent, true);
    assert.equal(res.channel, "native");
    assert.equal(requestCount, 1);
    assert.equal(sent.length, 1);
    assert.equal(sent[0].title, "构建完成");
    assert.equal(sent[0].body, "所有检查已通过");
  });

  test("suppresses notification when window is focused", async () => {
    let called = false;
    const controller = desktop.createDesktopNotificationController({
      enabled: true,
      onlyWhenUnfocused: true,
      isWindowFocused: () => true,
      isNativeAvailable: () => true,
      native: {
        async isPermissionGranted() {
          called = true;
          return true;
        },
        async requestPermission() {
          called = true;
          return "granted";
        },
        async sendNotification() {
          called = true;
          return true;
        },
      },
    });

    const res = await controller.notifyApprovalRequired("等待审批", "请确认命令执行");
    assert.equal(res.sent, false);
    assert.equal(res.channel, "none");
    assert.equal(res.reason, "window-focused");
    assert.equal(called, false);

    // Turning off onlyWhenUnfocused allows delivery while focused
    controller.setOnlyWhenUnfocused(false);
    const res2 = await controller.notifyApprovalRequired("等待审批", "请确认命令执行");
    assert.equal(res2.sent, true);
    assert.equal(called, true);
  });

  test("blocks notification when disabled toggle is off", async () => {
    const events = [];
    const controller = desktop.createDesktopNotificationController({
      enabled: false,
      isWindowFocused: () => false,
      onNotify: (result, payload) => events.push({ result, payload }),
    });

    const res = await controller.notify({ title: "测试通知" });
    assert.equal(res.sent, false);
    assert.equal(res.reason, "disabled");
    assert.equal(events.length, 1);

    assert.equal(controller.isEnabled(), false);
    controller.setEnabled(true);
    assert.equal(controller.isEnabled(), true);
  });

  test("returns permission-denied when denied and no fallback grants permission", async () => {
    const controller = desktop.createDesktopNotificationController({
      isWindowFocused: () => false,
      isNativeAvailable: () => true,
      native: {
        async isPermissionGranted() {
          return false;
        },
        async requestPermission() {
          return "denied";
        },
        async sendNotification() {
          throw new Error("should not send when denied");
        },
      },
      webNotification: null,
    });

    const res = await controller.notify({ title: "被拒绝的通知" });
    assert.equal(res.sent, false);
    assert.equal(res.channel, "none");
    assert.equal(res.reason, "permission-denied");
  });

  test("falls back to Web Notification when native is unavailable or denied", async () => {
    const webCalls = [];
    class MockWebNotification {
      static permission = "default";
      static async requestPermission() {
        MockWebNotification.permission = "granted";
        return "granted";
      }
      constructor(title, opts) {
        webCalls.push({ title, opts });
      }
    }

    const controller = desktop.createDesktopNotificationController({
      isWindowFocused: () => false,
      isNativeAvailable: () => true,
      native: {
        async isPermissionGranted() {
          return false;
        },
        async requestPermission() {
          return "denied";
        },
        async sendNotification() {
          return false;
        },
      },
      webNotification: MockWebNotification,
    });

    const res = await controller.notify({ title: "Web 降级通知", body: "回退成功" });
    assert.equal(res.sent, true);
    assert.equal(res.channel, "web");
    assert.equal(webCalls.length, 1);
    assert.equal(webCalls[0].title, "Web 降级通知");
    assert.equal(webCalls[0].opts.body, "回退成功");
  });
});

describe("core/desktop fileDrop router", () => {
  test("normalizes POSIX, Windows, and file:// paths", () => {
    assert.equal(
      desktop.normalizeDroppedPath("  file:///Users/demo/my%20repo//  "),
      "/Users/demo/my repo"
    );
    assert.equal(
      desktop.normalizeDroppedPath("file:///C:/Users/demo/project\\src\\index.ts"),
      "C:/Users/demo/project/src/index.ts"
    );
    assert.equal(desktop.normalizeDroppedPath("C:\\\\work\\\\notes.md"), "C:/work/notes.md");
    assert.equal(desktop.normalizeDroppedPath("   "), "");
  });

  test("classifies directories, images/attachments, and editor source files", async () => {
    const classified = await desktop.classifyDroppedPaths([
      "/workspace/my-project/",
      "/workspace/another-folder",
      "/workspace/screen.png",
      "/workspace/report.pdf",
      "/workspace/archive.tar.gz",
      "/workspace/src/app.ts",
      "/workspace/Makefile",
      "/workspace/.gitignore",
      "/workspace/src/app.ts", // duplicate
    ]);

    assert.deepEqual(classified.workspaces, [
      "/workspace/my-project",
      "/workspace/another-folder",
    ]);
    assert.deepEqual(classified.attachments, [
      "/workspace/screen.png",
      "/workspace/report.pdf",
      "/workspace/archive.tar.gz",
    ]);
    assert.deepEqual(classified.editorFiles, [
      "/workspace/src/app.ts",
      "/workspace/Makefile",
      "/workspace/.gitignore",
    ]);

    // Explicit isDirectory probe overrides extension heuristics
    const probed = await desktop.classifyDroppedPath("/workspace/pkg.v2", {
      isDirectory: async (p) => p === "/workspace/pkg.v2",
    });
    assert.equal(probed, "workspace");
  });

  test("routes drop events, tracks drag state, and suppresses rapid duplicate drops", async () => {
    let listener = null;
    let clock = 1000;
    const workspaces = [];
    const attachments = [];
    const editorFiles = [];
    const states = [];
    let unlistenCalled = 0;

    const controller = desktop.createWindowFileDropController({
      dedupeWindowMs: 400,
      now: () => clock,
      listen: async (handler) => {
        listener = handler;
        return () => {
          unlistenCalled += 1;
        };
      },
      isDirectory: (p) => p.endsWith("/repo"),
      onOpenWorkspace: (paths) => workspaces.push(...paths),
      onAttachFiles: (paths) => attachments.push(...paths),
      onOpenInEditor: (paths) => editorFiles.push(...paths),
      onDragStateChange: (s) => states.push(s),
    });

    const stop = await controller.start();
    assert.equal(typeof listener, "function");

    await controller.handleEvent({
      type: "enter",
      paths: ["/tmp/repo", "/tmp/cat.jpg"],
      position: { x: 10, y: 20 },
    });
    assert.equal(controller.getState().active, true);
    assert.deepEqual(controller.getState().paths, ["/tmp/repo", "/tmp/cat.jpg"]);

    await controller.handleEvent({
      type: "over",
      position: { x: 30, y: 40 },
    });
    assert.deepEqual(controller.getState().position, { x: 30, y: 40 });

    const dropEvent = {
      type: "drop",
      paths: ["/tmp/repo", "/tmp/cat.jpg", "/tmp/main.rs"],
      position: { x: 30, y: 40 },
    };

    const first = await controller.handleEvent(dropEvent);
    assert.ok(first);
    assert.equal(controller.getState().active, false);
    assert.deepEqual(workspaces, ["/tmp/repo"]);
    assert.deepEqual(attachments, ["/tmp/cat.jpg"]);
    assert.deepEqual(editorFiles, ["/tmp/main.rs"]);

    // Duplicate event within 400ms is ignored
    clock = 1200;
    const dup = await controller.handleEvent(dropEvent);
    assert.equal(dup, null);
    assert.equal(workspaces.length, 1);

    // Same paths after dedupe window are accepted again
    clock = 1500;
    const second = await controller.handleEvent(dropEvent);
    assert.ok(second);
    assert.equal(workspaces.length, 2);

    // Leave event resets active state
    await controller.handleEvent({
      type: "enter",
      paths: ["/tmp/a.ts"],
      position: { x: 0, y: 0 },
    });
    await controller.handleEvent({ type: "leave" });
    assert.equal(controller.getState().active, false);
    assert.ok(states.length >= 4);

    stop();
    assert.equal(unlistenCalled, 1);
  });
});

describe("core/desktop desktopStore adapter", () => {
  test("uses plugin-store backend in desktop mode with openlumind-prefs.json", async () => {
    const mock = createMockNativeStore({ theme: "dark" });
    let openedPath = null;
    let openCalls = 0;
    const storage = new MemoryStorage();

    const store = desktop.createDesktopPreferencesStore({
      storage,
      isNativeAvailable: () => true,
      openStore: async (path) => {
        openCalls += 1;
        openedPath = path;
        return mock.handle;
      },
    });

    // Concurrent calls share a single openStore invocation
    const [theme, backend] = await Promise.all([
      store.get("theme", "light"),
      store.init(),
    ]);
    assert.equal(backend, "plugin-store");
    assert.equal(openCalls, 1);
    assert.equal(openedPath, desktop.DEFAULT_DESKTOP_STORE_PATH);
    assert.equal(openedPath, "openlumind-prefs.json");
    assert.equal(theme, "dark");

    assert.equal(await store.set("fontSize", 14), true);
    assert.equal(await store.has("fontSize"), true);
    assert.equal(await store.get("fontSize", 12), 14);
    assert.deepEqual((await store.keys()).sort(), ["fontSize", "theme"]);
    assert.equal(await store.flush(), true);
    assert.equal(mock.saveCalls, 1);

    assert.equal(await store.remove("fontSize"), true);
    assert.equal(await store.getOptional("fontSize"), undefined);
    assert.equal(await store.clear(), true);
    assert.deepEqual(await store.keys(), []);

    await store.close();
    assert.equal(mock.closed, true);
  });

  test("falls back to safeStorage outside Tauri runtime", async () => {
    const storage = new MemoryStorage();
    let openCalled = false;

    const store = desktop.createDesktopPreferencesStore({
      storage,
      isNativeAvailable: () => false,
      openStore: async () => {
        openCalled = true;
        return null;
      },
    });

    assert.equal(await store.init(), "storage");
    assert.equal(openCalled, false);
    assert.equal(await store.get("missing", "fallback-val"), "fallback-val");

    assert.equal(await store.set("prefs.zoom", 1.25), true);
    assert.equal(await store.get("prefs.zoom", 1), 1.25);
    assert.equal(await store.has("prefs.zoom"), true);
    assert.deepEqual(await store.keys(), ["prefs.zoom"]);

    assert.equal(await store.remove("prefs.zoom"), true);
    assert.equal(await store.has("prefs.zoom"), false);

    assert.equal(await store.set("a", { ok: true }), true);
    assert.equal(await store.clear(), true);
    assert.deepEqual(await store.keys(), []);
  });

  test("recovers gracefully when plugin-store fails to open or write", async () => {
    const errors = [];
    const storage = new MemoryStorage();

    // Case 1: openStore throws -> falls back to storage
    const store1 = desktop.createDesktopPreferencesStore({
      storage,
      isNativeAvailable: () => true,
      openStore: async () => {
        throw new Error("store init boom");
      },
      onError: (op, err) => errors.push({ op, err }),
    });

    assert.equal(await store1.init(), "storage");
    assert.equal(await store1.set("recovered", true), true);
    assert.equal(await store1.get("recovered", false), true);
    assert.equal(errors[0].op, "init");

    // Case 2: openStore succeeds, set() throws -> falls back to storage write
    const failingHandle = {
      ...createMockNativeStore().handle,
      async set() {
        throw new Error("disk full");
      },
      async get() {
        throw new Error("read fail");
      },
    };
    const store2 = desktop.createDesktopPreferencesStore({
      storage: new MemoryStorage(),
      isNativeAvailable: () => true,
      openStore: async () => failingHandle,
      onError: (op, err) => errors.push({ op, err }),
    });

    assert.equal(await store2.set("k", "v"), true);
    assert.equal(await store2.get("k", "none"), "v");
    assert.ok(errors.some((e) => e.op === "set"));
    assert.ok(errors.some((e) => e.op === "get"));
  });

  test("falls back to in-memory store when storage is unavailable", async () => {
    const store = desktop.createDesktopPreferencesStore({
      storage: null,
      isNativeAvailable: () => false,
    });
    assert.equal(await store.init(), "memory");
    assert.equal(await store.set("temp", 42), true);
    assert.equal(await store.get("temp", 0), 42);
    assert.equal(await store.flush(), true);
  });
});

describe("core/desktop updater state machine", () => {
  test("honestly reads empty endpoints from tauri.conf.json and reports disabled", async () => {
    const rawConf = JSON.parse(
      readFileSync(join(APP_ROOT, "src-tauri", "tauri.conf.json"), "utf8")
    );
    const confEndpoints = rawConf.plugins?.updater?.endpoints ?? [];
    const { loadConfigFromFile } = await import("vite");
    const build = await loadConfigFromFile({ command: "build", mode: "production" }, join(APP_ROOT, "vite.next.config.ts"));
    assert.deepEqual(JSON.parse(build.config.define.__OPENLUMIND_UPDATE_ENDPOINTS__), confEndpoints);
    assert.equal(build.config.envDir, false);
    assert.equal(build.config.server.proxy, undefined);
    assert.deepEqual(desktop.DEFAULT_UPDATER_ENDPOINTS, confEndpoints);
    assert.equal(desktop.DEFAULT_UPDATER_ENDPOINTS.length, 0);

    let checkCalled = false;
    const updater = desktop.createDesktopUpdater({
      isNativeAvailable: () => true,
      checkUpdate: async () => {
        checkCalled = true;
        return null;
      },
    });

    assert.equal(updater.getState().status, "idle");
    const state = await updater.checkForUpdates();
    assert.equal(state.status, "disabled");
    assert.equal(state.availableUpdate, null);
    assert.equal(state.error, null);
    assert.ok(state.message?.includes("endpoints"));
    assert.equal(checkCalled, false);
  });

  test("reports disabled outside Tauri runtime even with configured endpoints", async () => {
    let checkCalled = false;
    const updater = desktop.createDesktopUpdater({
      endpoints: ["https://updates.example.com/latest.json"],
      isNativeAvailable: () => false,
      checkUpdate: async () => {
        checkCalled = true;
        return null;
      },
    });

    const state = await updater.checkForUpdates();
    assert.equal(state.status, "disabled");
    assert.equal(checkCalled, false);
  });

  test("handles up-to-date response cleanly when endpoint is configured", async () => {
    const states = [];
    const updater = desktop.createDesktopUpdater({
      currentVersion: "1.2.0",
      endpoints: ["https://updates.example.com/latest.json"],
      isNativeAvailable: () => true,
      checkUpdate: async () => null,
    });
    updater.subscribe((s) => states.push(s.status));

    const result = await updater.checkForUpdates();
    assert.equal(result.status, "up-to-date");
    assert.deepEqual(states, ["checking", "up-to-date"]);
  });

  test("handles available -> downloading -> ready lifecycle with progress", async () => {
    const statuses = [];
    const percents = [];
    let closed = false;
    let relaunched = false;

    const fakeHandle = {
      currentVersion: "1.2.0",
      version: "1.3.0",
      date: "2026-12-19T00:00:00Z",
      body: "Bug fixes and native desktop improvements.",
      rawJson: {},
      async download() {},
      async install() {},
      async downloadAndInstall(onEvent) {
        onEvent?.({ event: "Started", data: { contentLength: 100 } });
        onEvent?.({ event: "Progress", data: { chunkLength: 45 } });
        onEvent?.({ event: "Progress", data: { chunkLength: 55 } });
        onEvent?.({ event: "Finished" });
      },
      async close() {
        closed = true;
      },
    };

    const updater = desktop.createDesktopUpdater({
      currentVersion: "1.2.0",
      endpoints: ["https://updates.example.com/latest.json"],
      isNativeAvailable: () => true,
      checkUpdate: async () => fakeHandle,
      relaunch: async () => {
        relaunched = true;
        return true;
      },
    });

    updater.subscribe((s) => {
      statuses.push(s.status);
      if (s.status === "downloading" && s.progress?.percent !== null) {
        percents.push(s.progress.percent);
      }
    });

    const available = await updater.checkForUpdates();
    assert.equal(available.status, "available");
    assert.equal(available.availableUpdate?.version, "1.3.0");

    const ready = await updater.downloadAndInstall();
    assert.equal(ready.status, "ready");
    assert.equal(ready.progress?.percent, 100);
    assert.equal(closed, true);
    assert.ok(percents.includes(45));
    assert.ok(percents.includes(100));
    assert.ok(statuses.includes("checking"));
    assert.ok(statuses.includes("available"));
    assert.ok(statuses.includes("downloading"));
    assert.ok(statuses.includes("ready"));

    assert.equal(await updater.relaunch(), true);
    assert.equal(relaunched, true);
  });

  test("transitions to error on network or download failure", async () => {
    const updater = desktop.createDesktopUpdater({
      currentVersion: "1.2.0",
      endpoints: ["https://updates.example.com/latest.json"],
      isNativeAvailable: () => true,
      checkUpdate: async () => {
        throw new Error("network timeout");
      },
    });

    const errState = await updater.checkForUpdates();
    assert.equal(errState.status, "error");
    assert.equal(errState.error, "network timeout");

    let closed = false;
    const dlUpdater = desktop.createDesktopUpdater({
      currentVersion: "1.2.0",
      endpoints: ["https://updates.example.com/latest.json"],
      isNativeAvailable: () => true,
      checkUpdate: async () => ({
        currentVersion: "1.2.0",
        version: "1.3.0",
        rawJson: {},
        async download() {},
        async install() {},
        async downloadAndInstall() {
          throw new Error("signature mismatch");
        },
        async close() {
          closed = true;
        },
      }),
    });

    await dlUpdater.checkForUpdates();
    const dlErr = await dlUpdater.downloadAndInstall();
    assert.equal(dlErr.status, "error");
    assert.equal(dlErr.error, "signature mismatch");
    assert.equal(dlErr.availableUpdate?.version, "1.3.0");

    const resetState = await dlUpdater.reset();
    assert.equal(resetState.status, "idle");
    assert.equal(closed, true);
  });
});

describe("桌面装配边界", () => {
  test("外部路径按 512 分批探测，目录不枚举，单个文件授权失败不阻断其它文件", async () => {
    const sizes = [], grants = [], errors = [], roots = [], files = [], images = [];
    const drop = desktop.createWindowFileDropController({
      pathKinds: async (paths) => {
        sizes.push(paths.length);
        return paths.map(path => path.endsWith(".v2") ? 2 : path.endsWith("missing") ? 0 : 1);
      },
      grantReadPath: async (path) => {
        grants.push(path);
        if (path.endsWith("denied.ts")) throw Error("拒绝读取");
        return path;
      },
      onOpenWorkspace: paths => roots.push(...paths),
      onOpenInEditor: paths => files.push(...paths),
      onAttachFiles: paths => images.push(...paths),
      onError: error => errors.push(String(error)),
    });
    const paths = ["/outside/project.v2", "/outside/missing", "/outside/denied.ts",
      "/outside/noextension", ...Array.from({length: 508}, (_, i) => "/outside/" + i + ".rs"),
      "/outside/photo.png", "/outside/photo.png"];
    await drop.handleEvent({ type: "drop", paths, position: {x:0,y:0} });
    assert.deepEqual(sizes, [512, 1]);
    assert.deepEqual(roots, [paths[0]]);
    assert.deepEqual(grants, paths.slice(2, -1));
    assert.deepEqual(files, paths.slice(3, -2));
    assert.deepEqual(images, [paths.at(-1)]);
    assert.match(errors.join(), /missing/);
    assert.match(errors.join(), /拒绝读取/);
  });

  test("销毁期间返回的拖放监听和更新句柄都必须释放", async () => {
    let releases = 0, resolveListener, resolveUpdate;
    const drop = desktop.createWindowFileDropController({
      listen: () => new Promise(resolve => { resolveListener = resolve; }),
    });
    const start = drop.start();
    drop.dispose();
    resolveListener(() => releases++);
    await start;
    assert.equal(releases, 1);
    const updater = desktop.createDesktopUpdater({
      endpoints: ["https://updates.invalid"], isNativeAvailable: () => true,
      checkUpdate: () => new Promise(resolve => { resolveUpdate = resolve; }),
    });
    const checking = updater.checkForUpdates();
    await Promise.resolve();
    updater.dispose();
    resolveUpdate({ close: async () => { releases++; } });
    await checking;
    assert.equal(releases, 2);
    assert.equal(updater.getState().availableUpdate, null);
  });

  test("授权等待时回到前台、禁用通知或退出，都取消原通知", async () => {
    for (const action of ["focus", "disable", "dispose"]) {
      let focused = false, sent = 0;
      const controller = desktop.createDesktopNotificationController({
        isNativeAvailable: () => true,
        isWindowFocused: () => focused,
        native: {
          isPermissionGranted: async () => false,
          requestPermission: async () => "granted",
          sendNotification: async () => { sent++; return true; },
        },
      });
      const pending = controller.notifyApprovalRequired("等待审批");
      if (action === "focus") focused = true;
      if (action === "disable") controller.setEnabled(false);
      if (action === "dispose") controller.dispose();
      assert.equal((await pending).sent, false);
      assert.equal(sent, 0);
    }
  });

  test("通用设置按字段恢复，读回期间双击的选择优先，写入使用独立键并排除代理地址", async () => {
    const {createGeneralPreferences} = await import("../src-next/features/settings/generalPreferences.ts");
    const {GENERAL_SETTINGS_KEY, readGeneralSettings} = await import("../src-next/features/settings/settingsPrefs.ts");
    const storage = new MemoryStorage({[GENERAL_SETTINGS_KEY]:JSON.stringify({
      notificationsEnabled:false, proxyUrl:"http://localhost:8765", language:"en-US",
    }), "openlumind.ui-zoom":"1.1"});
    const initial = createMockNativeStore();
    let open;
    const adapter = desktop.createDesktopPreferencesStore({
      storage, isNativeAvailable: () => true,
      openStore: path => new Promise(resolve => { open = () => {
        assert.equal(path,"openlumind-prefs.json"); resolve(initial.handle);
      }; }),
    });
    initial.data.set(GENERAL_SETTINGS_KEY,{notificationsEnabled:true,showTimeline:false,uiZoom:1.25});
    const applied = [];
    const prefs = createGeneralPreferences(adapter, s=>applied.push(s.notificationsEnabled), storage);
    let updates = 0;
    prefs.subscribe(()=>updates++);
    assert.equal(prefs.getSnapshot().uiZoom, 1.1);
    prefs.update({notificationsEnabled:true});
    prefs.update({notificationsEnabled:false});
    open();
    await prefs.flush();
    assert.equal(prefs.getSnapshot().showTimeline,false);
    assert.equal(prefs.getSnapshot().notificationsEnabled,false);
    assert.equal(applied.at(-1),false);
    assert.equal(updates,3);
    assert.equal(storage.getItem("openlumind.ui-zoom"),"1.25");
    assert.equal(readGeneralSettings(storage).proxyUrl,"http://localhost:8765");
    assert.equal(initial.data.get(GENERAL_SETTINGS_KEY).notificationsEnabled,false);
    assert.equal("proxyUrl" in initial.data.get(GENERAL_SETTINGS_KEY),false);
    prefs.update({notificationsEnabled:true});
    await prefs.flush();
    assert.equal(initial.data.get(GENERAL_SETTINGS_KEY).notificationsEnabled,true);
    assert.ok(initial.saveCalls >= 2);
    prefs.dispose();
    await new Promise(resolve=>setImmediate(resolve));
    assert.equal(initial.closed,true);
    const reopened = desktop.createDesktopPreferencesStore({
      isNativeAvailable: () => true, openStore: async () => initial.handle,
    });
    const restored = createGeneralPreferences(reopened, s=>applied.push(s.notificationsEnabled), new MemoryStorage());
    await restored.flush();
    assert.equal(applied.at(-1),true);
    assert.equal(restored.getSnapshot().uiZoom,1.25);
    restored.dispose();
  });
});
