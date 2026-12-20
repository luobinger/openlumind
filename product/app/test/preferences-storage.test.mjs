import { describe, test } from "node:test";
import assert from "node:assert/strict";
import { register } from "tsx/esm/api";

register();

const {
  FOLLOW_SYSTEM_THEME_KEY,
  MemoryStorage,
  READING_PREFERENCES_KEY,
  SETTINGS_GROUPS_KEY,
  SETTINGS_NAV_COLLAPSED_KEY,
  SIDEBAR_TIME_COLLAPSED_KEY,
  StorageAdapter,
  UI_THEME_KEY,
  UI_ZOOM_KEY,
  USER_STATE_DIR,
  npmInstallPrefix,
  settingsRelativePath,
  userAgentsDir,
  userCredentialsPath,
  userPluginsDir,
  userSkillsDir,
  userStateRoot,
  userStateSubpath,
} = await import("../src-next/core/storage/index.ts");

const { createAppEventBus } = await import("../src-next/core/events/index.ts");

const {
  DEFAULT_READING_PREFERENCES,
  READING_PALETTES,
  applyPreferencesToDocument,
  createPreferencesStore,
  createWindowMaterialSync,
  normalizeReadingPreferences,
  readSettingsGroupsCollapsed,
  readSettingsNavCollapsed,
  readSidebarTimeCollapsed,
  resolveDensityPreset,
  setSettingsGroupCollapsed,
  setSettingsNavCollapsed,
  toggleSidebarTimeBucket,
} = await import("../src-next/features/preferences/index.ts");

function createMockRoot(initialTheme = "light") {
  const styles = new Map();
  const classes = new Set();
  const dataset = { theme: initialTheme };
  return {
    dataset,
    style: {
      setProperty(name, value) {
        styles.set(name, String(value));
      },
      getPropertyValue(name) {
        return styles.get(name) ?? "";
      },
    },
    classList: {
      toggle(token, force) {
        if (force === undefined) {
          if (classes.has(token)) {
            classes.delete(token);
            return false;
          }
          classes.add(token);
          return true;
        }
        if (force) {
          classes.add(token);
          return true;
        }
        classes.delete(token);
        return false;
      },
      contains(token) {
        return classes.has(token);
      },
    },
    _styles: styles,
  };
}

function createMockMediaQuery(initialMatches = false) {
  const listeners = new Set();
  return {
    matches: initialMatches,
    addEventListener(type, fn) {
      if (type === "change") listeners.add(fn);
    },
    removeEventListener(type, fn) {
      if (type === "change") listeners.delete(fn);
    },
    trigger(nextMatches) {
      this.matches = nextMatches;
      for (const fn of Array.from(listeners)) fn();
    },
    listenerCount() {
      return listeners.size;
    },
  };
}

function createMockWindowTarget() {
  const listeners = new Map();
  return {
    addEventListener(type, fn) {
      if (!listeners.has(type)) listeners.set(type, new Set());
      listeners.get(type).add(fn);
    },
    removeEventListener(type, fn) {
      listeners.get(type)?.delete(fn);
    },
    dispatch(type, event = {}) {
      for (const fn of Array.from(listeners.get(type) ?? [])) {
        fn(event);
      }
    },
    listenerCount(type) {
      return listeners.get(type)?.size ?? 0;
    },
  };
}

describe("core/storage compatibility & userPaths", () => {
  test("preserves exact OpenLumind preference key constants", () => {
    assert.equal(READING_PREFERENCES_KEY, "openlumind.reading.v1");
    assert.equal(FOLLOW_SYSTEM_THEME_KEY, "openlumind.followSystem");
    assert.equal(UI_THEME_KEY, "openlumind.ui-theme");
    assert.equal(UI_ZOOM_KEY, "openlumind.ui-zoom");
    assert.equal(SIDEBAR_TIME_COLLAPSED_KEY, "openlumind.sidebar.timeCollapsed.v1");
    assert.equal(SETTINGS_GROUPS_KEY, "openlumind.settings.groups.v1");
    assert.equal(SETTINGS_NAV_COLLAPSED_KEY, "openlumind.settings.navCollapsed.v1");
    assert.equal(new Set([UI_THEME_KEY, UI_ZOOM_KEY, SIDEBAR_TIME_COLLAPSED_KEY, SETTINGS_GROUPS_KEY, SETTINGS_NAV_COLLAPSED_KEY]).size, 5);
  });

  test("StorageAdapter handles corrupted JSON, SecurityError, and QuotaExceededError safely", () => {
    const mem = new MemoryStorage({ broken: "{not-json" });
    const adapter = new StorageAdapter(mem);
    assert.deepEqual(adapter.readJson("broken", { ok: true }), { ok: true });
    assert.deepEqual(adapter.readStringArray("broken"), []);
    assert.deepEqual(adapter.readStringMap("broken"), {});

    const throwingStorage = {
      getItem() {
        const err = new Error("blocked");
        err.name = "SecurityError";
        throw err;
      },
      setItem() {
        const err = new Error("quota");
        err.name = "QuotaExceededError";
        throw err;
      },
      removeItem() {
        throw new Error("blocked");
      },
    };
    const restricted = new StorageAdapter(throwingStorage);
    assert.equal(restricted.getString("any"), null);
    assert.deepEqual(restricted.readJson("any", { fallback: 1 }), { fallback: 1 });
    const writeRes = restricted.writeJson("any", { a: 1 });
    assert.equal(writeRes.ok, false);
    assert.equal(writeRes.reason, "quota");
    assert.equal(restricted.remove("any"), false);
  });

  test("userPaths binds user state strictly to .openlumind and requires an explicit project directory", () => {
    assert.equal(USER_STATE_DIR, ".openlumind");
    assert.equal(settingsRelativePath("user_settings"), ".openlumind/settings.json");
    assert.equal(settingsRelativePath(), ".openlumind/settings.json");
    assert.throws(() => settingsRelativePath("project_settings"), /host-provided/);
    assert.throws(() => settingsRelativePath("project", "../other"), /host-provided/);
    assert.equal(settingsRelativePath("project_settings", ".project"), ".project/settings.json");
    assert.equal(npmInstallPrefix(false), "$HOME/.openlumind/npm-global");
    assert.equal(npmInstallPrefix(true), "%USERPROFILE%\\.openlumind\\npm-global");
    assert.equal(userStateRoot("/Users/alice/"), "/Users/alice/.openlumind");
    assert.equal(userAgentsDir("/Users/alice"), "/Users/alice/.openlumind/agents");
    assert.equal(userSkillsDir("/Users/alice"), "/Users/alice/.openlumind/skills");
    assert.equal(userPluginsDir("/Users/alice"), "/Users/alice/.openlumind/plugins");
    assert.equal(
      userCredentialsPath("/Users/alice"),
      "/Users/alice/.openlumind/model-credentials.json",
    );
    assert.equal(
      userStateSubpath("/Users/alice", "cache", "models.json"),
      "/Users/alice/.openlumind/cache/models.json",
    );
    assert.throws(() => userStateSubpath("/Users/alice", "../secret"), /Invalid user state path/);
  });
});

describe("features/preferences normalization, DOM sync, and store", () => {
  test("losslessly reads legacy openlumind.reading.v1 and writes back normalized structure", () => {
    const legacyPayload = {
      font: "宋体",
      size: 18,
      width: 48,
      leading: 1.9,
      gap: 16,
      palette: "千里青绿",
      code: "石墨",
    };
    const mem = new MemoryStorage({
      [READING_PREFERENCES_KEY]: JSON.stringify(legacyPayload),
    });
    const root = createMockRoot();
    const store = createPreferencesStore({
      storage: mem,
      root,
      mediaQuery: createMockMediaQuery(false),
      windowTarget: createMockWindowTarget(),
    });

    const snap = store.getSnapshot();
    assert.deepEqual(snap.reading, legacyPayload);
    assert.equal(snap.density, "自定义");

    const writeRes = store.update({ palette: "羊绒焦糖" });
    assert.equal(writeRes.ok, true);
    const persisted = JSON.parse(mem.getItem(READING_PREFERENCES_KEY));
    assert.deepEqual(persisted, { ...legacyPayload, palette: "羊绒焦糖" });
    store.dispose();
  });

  test("clamps out-of-range sizes and falls back on invalid palette/corrupted JSON", () => {
    assert.deepEqual(normalizeReadingPreferences(null), DEFAULT_READING_PREFERENCES);
    assert.deepEqual(normalizeReadingPreferences("corrupted"), DEFAULT_READING_PREFERENCES);

    const tooLarge = normalizeReadingPreferences({
      fontSize: 99,
      width: 120,
      leading: 3.5,
      gap: 100,
      palette: "未知配色",
      font: "Comic Sans",
      code: "Neon",
    });
    assert.equal(tooLarge.size, 20);
    assert.equal(tooLarge.width, 56);
    assert.equal(tooLarge.leading, 2);
    assert.equal(tooLarge.gap, 24);
    assert.equal(tooLarge.palette, "松烟玫瑰");
    assert.equal(tooLarge.font, "系统黑体");
    assert.equal(tooLarge.code, "跟随界面");

    const tooSmall = normalizeReadingPreferences({ size: 5, width: 10, leading: 1.0, gap: 2 });
    assert.equal(tooSmall.size, 14);
    assert.equal(tooSmall.width, 34);
    assert.equal(tooSmall.leading, 1.5);
    assert.equal(tooSmall.gap, 8);

    assert.equal(resolveDensityPreset({ leading: 1.6, gap: 10 }), "紧凑");
    assert.equal(resolveDensityPreset({ leading: 1.7, gap: 12 }), "标准");
    assert.equal(resolveDensityPreset({ leading: 2, gap: 18 }), "舒适");
    assert.deepEqual(READING_PALETTES, ["松烟玫瑰", "千里青绿", "羊绒焦糖", "单色"]);
  });

  test("applyPreferencesToDocument syncs data-ol-* attributes, theme, and --ol-* CSS vars", () => {
    const root = createMockRoot("light");
    applyPreferencesToDocument(
      {
        font: "楷体",
        size: 17,
        width: 48,
        leading: 1.8,
        gap: 14,
        palette: "千里青绿",
        code: "瓷白",
      },
      root,
      "dark",
    );

    assert.equal(root.dataset.olFont, "楷体");
    assert.equal(root.dataset.olPalette, "千里青绿");
    assert.equal(root.dataset.olCode, "瓷白");
    assert.equal(root.dataset.theme, "dark");
    assert.equal(root.classList.contains("dark"), true);
    assert.equal(root.style.getPropertyValue("--ol-size"), "17px");
    assert.equal(root.style.getPropertyValue("--ol-leading"), "1.8");
    assert.equal(root.style.getPropertyValue("--ol-gap"), "14px");
    assert.equal(root.style.getPropertyValue("--ol-width"), "48em");
  });

  test("preferencesStore emits theme:changed, keeps snapshot stable, and disposes cleanly", () => {
    const mem = new MemoryStorage();
    const root = createMockRoot("light");
    const mq = createMockMediaQuery(false);
    const win = createMockWindowTarget();
    const bus = createAppEventBus();

    const events = [];
    const busSub = bus.on("theme:changed", (payload) => events.push(payload));

    const store = createPreferencesStore({
      storage: mem,
      root,
      eventBus: bus,
      mediaQuery: mq,
      windowTarget: win,
    });

    const snap1 = store.getSnapshot();
    assert.equal(Object.isFrozen(snap1), true);
    // No-op update keeps identical snapshot reference
    store.update({ size: snap1.reading.size });
    assert.equal(store.getSnapshot(), snap1);

    let subCalls = 0;
    const sub = store.subscribe(() => {
      subCalls += 1;
    });

    store.setThemeMode("system");
    assert.equal(mem.getItem(FOLLOW_SYSTEM_THEME_KEY), "1");
    assert.equal(mem.getItem(UI_THEME_KEY), "light");

    mq.trigger(true);
    assert.equal(store.getSnapshot().resolvedTheme, "dark");
    assert.equal(root.dataset.theme, "dark");
    assert.equal(mem.getItem(UI_THEME_KEY), "dark");
    assert.ok(subCalls >= 2);
    assert.equal(events.at(-1)?.theme, "system");

    assert.equal(mq.listenerCount(), 1);
    assert.equal(win.listenerCount("storage"), 1);
    assert.equal(store.listenerCount(), 1);

    sub.dispose();
    assert.equal(store.listenerCount(), 0);

    store.dispose();
    busSub.dispose();
    assert.equal(mq.listenerCount(), 0);
    assert.equal(win.listenerCount("storage"), 0);
    assert.equal(bus.listenerCount(), 0);
  });
});

describe("windowMaterialSync ADR-008 gate & lifecycle", () => {
  test("covers all 4 ADR-008 scenarios plus stale ticket ordering and disposal", async () => {
    const bus = createAppEventBus();
    const syncedEvents = [];
    const busSub = bus.on("material:synced", (p) => syncedEvents.push(p));
    const win = createMockWindowTarget();

    // 1. material: true, reduceTransparency: false -> data-ol-material="on"
    {
      const root = createMockRoot("dark");
      const ctrl = createWindowMaterialSync({
        root,
        eventBus: bus,
        windowTarget: win,
        observeAttributes: false,
        syncIpc: async (theme) => {
          assert.equal(theme, "dark");
          return { material: true, reduceTransparency: false };
        },
      });
      await ctrl.sync(true);
      assert.equal(root.dataset.olMaterial, "on");
      ctrl.dispose();
    }

    // 2. material: true, reduceTransparency: true -> remove data-ol-material
    {
      const root = createMockRoot("light");
      root.dataset.olMaterial = "on";
      const ctrl = createWindowMaterialSync({
        root,
        eventBus: bus,
        windowTarget: win,
        observeAttributes: false,
        syncIpc: async () => ({ material: true, reduceTransparency: true }),
      });
      await ctrl.sync(true);
      assert.equal(root.dataset.olMaterial, undefined);
      ctrl.dispose();
    }

    // 3. material: false -> remove data-ol-material
    {
      const root = createMockRoot("light");
      root.dataset.olMaterial = "on";
      const ctrl = createWindowMaterialSync({
        root,
        eventBus: bus,
        windowTarget: win,
        observeAttributes: false,
        syncIpc: async () => ({ material: false, reduceTransparency: false }),
      });
      await ctrl.sync(true);
      assert.equal(root.dataset.olMaterial, undefined);
      ctrl.dispose();
    }

    // 4. IPC throws (browser preview) -> graceful fallback, removes data-ol-material
    {
      const root = createMockRoot("light");
      root.dataset.olMaterial = "on";
      const ctrl = createWindowMaterialSync({
        root,
        eventBus: bus,
        windowTarget: win,
        observeAttributes: false,
        syncIpc: async () => {
          throw new Error("Tauri internals unavailable");
        },
      });
      const res = await ctrl.sync(true);
      assert.deepEqual(res, { material: false, reduceTransparency: false });
      assert.equal(root.dataset.olMaterial, undefined);
      ctrl.dispose();
    }

    // 5. Out-of-order response: stale ticket must not overwrite newer result
    {
      const root = createMockRoot("light");
      let resolveFirst;
      let resolveSecond;
      let call = 0;
      const ctrl = createWindowMaterialSync({
        root,
        eventBus: bus,
        windowTarget: win,
        observeAttributes: false,
        syncIpc: () => {
          call += 1;
          if (call === 1) return new Promise((r) => { resolveFirst = r; });
          return new Promise((r) => { resolveSecond = r; });
        },
      });
      const p1 = ctrl.sync(true);
      root.dataset.theme = "dark";
      const p2 = ctrl.sync(true);
      resolveSecond({ material: false, reduceTransparency: false });
      await p2;
      resolveFirst({ material: true, reduceTransparency: false });
      await p1;
      assert.equal(root.dataset.olMaterial, undefined);
      assert.equal(win.listenerCount("focus"), 1);
      ctrl.dispose();
      assert.equal(win.listenerCount("focus"), 0);
    }

    assert.ok(syncedEvents.length >= 4);
    busSub.dispose();
  });
});

describe("uiStateStores legacy sidebar & settings persistence", () => {
  test("reads and writes openlumind.sidebar.timeCollapsed.v1, openlumind.settings.groups.v1, and openlumind.settings.navCollapsed.v1", () => {
    const mem = new MemoryStorage({
      [SIDEBAR_TIME_COLLAPSED_KEY]: JSON.stringify(["earlier", 123]),
      [SETTINGS_GROUPS_KEY]: JSON.stringify({ 终端: true, bad: "x" }),
      [SETTINGS_NAV_COLLAPSED_KEY]: JSON.stringify({ 高级: true }),
    });

    const sidebarSet = readSidebarTimeCollapsed(mem);
    assert.deepEqual(Array.from(sidebarSet), ["earlier"]);
    const toggled = toggleSidebarTimeBucket("week", mem);
    assert.deepEqual(Array.from(toggled), ["earlier", "week"]);
    assert.deepEqual(JSON.parse(mem.getItem(SIDEBAR_TIME_COLLAPSED_KEY)), ["earlier", "week"]);

    assert.deepEqual(readSettingsGroupsCollapsed(mem), { 终端: true });
    const nextGroups = setSettingsGroupCollapsed("终端", false, mem);
    assert.deepEqual(nextGroups, { 终端: false });
    assert.deepEqual(JSON.parse(mem.getItem(SETTINGS_GROUPS_KEY)), { 终端: false });

    assert.deepEqual(readSettingsNavCollapsed(mem), { 高级: true });
    const nextNav = setSettingsNavCollapsed("插件", true, mem);
    assert.deepEqual(nextNav, { 高级: true, 插件: true });
    assert.deepEqual(JSON.parse(mem.getItem(SETTINGS_NAV_COLLAPSED_KEY)), {
      高级: true,
      插件: true,
    });
  });
});
