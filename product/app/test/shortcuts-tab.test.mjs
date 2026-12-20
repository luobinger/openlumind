import { describe, test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import ts from "typescript";
import { register } from "tsx/esm/api";

register();

const APP_ROOT = resolve(fileURLToPath(new URL("..", import.meta.url)));
const { MemoryStorage } = await import("../src-next/core/storage/index.ts");
const {
  DISABLED_BINDING,
  KEYBINDINGS_BROWSER_STORAGE_KEY,
  SHORTCUT_DEFINITIONS,
  ShortcutBindingStore,
  applyShortcutRebind,
  buildShortcutActionViews,
  createBrowserShortcutPersistence,
  effectiveBindingMap,
  formatShortcutCombo,
  keyboardEventToShortcutCombo,
  resolveShortcutActionId,
} = await import("../src-next/core/shortcuts/index.ts");
const { getAllMenuItems } = await import("../src-next/app/menus.ts");
const { installGlobalShortcuts, matchShortcutEvent } = await import(
  "../src-next/app/shortcuts.ts"
);

function createMemoryStore(initial = {}) {
  const storage = new MemoryStorage(initial);
  return {
    storage,
    store: new ShortcutBindingStore(createBrowserShortcutPersistence(storage)),
  };
}

describe("ShortcutsTab real model, persistence and dispatch", () => {
  test("exposes every non-native menu action plus Escape with no fake rows", () => {
    const exposed = buildShortcutActionViews({}, "mac").map((item) => item.actionId);
    assert.equal(new Set(exposed).size, exposed.length);
    const realActions = getAllMenuItems()
      .map((item) => item.id)
      .filter((id) => !id.startsWith("edit."));
    assert.equal(exposed.length, realActions.length + 1);
    for (const actionId of realActions) {
      assert.ok(exposed.includes(actionId), `real menu action missing from shortcut page: ${actionId}`);
    }
    assert.ok(exposed.every((id) => id === "ui.escape" || realActions.includes(id)), "fake shortcut row");
    assert.ok(exposed.includes("ui.escape"));
    for (const definition of SHORTCUT_DEFINITIONS) {
      assert.ok(definition.label.trim(), `empty label for ${definition.actionId}`);
    }
  });

  test("formats Mac glyphs and Windows words, including enter/backspace/arrows", () => {
    assert.deepEqual(formatShortcutCombo("mod+shift+p", "mac"), ["⌘", "⇧", "P"]);
    assert.deepEqual(formatShortcutCombo("mod+shift+p", "other"), ["Ctrl", "Shift", "P"]);
    assert.deepEqual(formatShortcutCombo("ctrl+shift+g", "mac"), ["⌃", "⇧", "G"]);
    assert.deepEqual(formatShortcutCombo("ctrl+shift+g", "other"), ["Ctrl", "Shift", "G"]);
    assert.deepEqual(formatShortcutCombo("mod+backspace", "mac"), ["⌘", "⌫"]);
    assert.deepEqual(formatShortcutCombo("mod+backspace", "other"), ["Ctrl", "Backspace"]);
    assert.deepEqual(formatShortcutCombo("alt+enter", "mac"), ["⌥", "↩"]);
    assert.deepEqual(formatShortcutCombo("alt+enter", "other"), ["Alt", "Enter"]);
    assert.deepEqual(formatShortcutCombo("alt+arrowleft", "other"), ["Alt", "Left"]);

    assert.equal(
      keyboardEventToShortcutCombo(
        { key: "p", metaKey: true, shiftKey: true },
        "mac",
      ),
      "mod+shift+p",
    );
    assert.equal(
      keyboardEventToShortcutCombo(
        { key: "p", ctrlKey: true, shiftKey: true },
        "other",
      ),
      "mod+shift+p",
    );
    assert.equal(
      keyboardEventToShortcutCombo({ key: "g", ctrlKey: true, shiftKey: true }, "mac"),
      "ctrl+shift+g",
    );
    assert.equal(
      keyboardEventToShortcutCombo({ key: "Meta", metaKey: true }, "mac"),
      null,
    );
    assert.equal(
      keyboardEventToShortcutCombo(
        { key: "p", metaKey: true, isComposing: true },
        "mac",
      ),
      null,
    );
  });

  test("reads and writes the OpenLumind browser-store key and survives restart", async () => {
    const originalOverrides = {
      "mod+o": DISABLED_BINDING,
      "mod+shift+o": "file.openFolder",
    };
    const { storage, store } = createMemoryStore({
      [KEYBINDINGS_BROWSER_STORAGE_KEY]: JSON.stringify(originalOverrides),
    });

    assert.equal(store.getSnapshot().hydrated, true);
    assert.deepEqual(store.getSnapshot().overrides, originalOverrides);
    let rows = buildShortcutActionViews(store.getSnapshot().overrides, "mac");
    let openFolder = rows.find((row) => row.actionId === "file.openFolder");
    assert.equal(openFolder?.custom, true);
    assert.deepEqual(openFolder?.keycaps, ["⌘", "⇧", "O"]);
    assert.equal(
      matchShortcutEvent({ key: "o", metaKey: true }, undefined, {
        store,
        platform: "mac",
        hasOpenBlockingLayer: false,
      }),
      null,
    );
    assert.equal(
      matchShortcutEvent({ key: "o", metaKey: true, shiftKey: true }, undefined, {
        store,
        platform: "mac",
        hasOpenBlockingLayer: false,
      })?.actionId,
      "file.openFolder",
    );

    const result = await store.rebindAction("view.toggleTerminal", "mod+n");
    assert.equal(result.ok, true);
    const persisted = JSON.parse(storage.getItem(KEYBINDINGS_BROWSER_STORAGE_KEY));
    assert.deepEqual(persisted, {
      ...originalOverrides,
      "ctrl+`": DISABLED_BINDING,
      "mod+j": DISABLED_BINDING,
      "mod+n": "terminal.toggle",
    });

    const restarted = new ShortcutBindingStore(createBrowserShortcutPersistence(storage));
    rows = buildShortcutActionViews(restarted.getSnapshot().overrides, "mac");
    assert.equal(rows.find((row) => row.actionId === "file.newChat")?.unbound, true);
    assert.deepEqual(
      rows.find((row) => row.actionId === "view.toggleTerminal")?.keycaps,
      ["⌘", "N"],
    );

    const movedAgain = await restarted.rebindAction("view.toggleTerminal", "t");
    assert.equal(movedAgain.ok, true);
    rows = buildShortcutActionViews(restarted.getSnapshot().overrides, "mac");
    assert.deepEqual(
      rows.find((row) => row.actionId === "file.newChat")?.keycaps,
      ["⌘", "N"],
    );
    assert.deepEqual(
      rows.find((row) => row.actionId === "view.toggleTerminal")?.keycaps,
      ["T"],
    );

    const reset = await restarted.resetAll();
    assert.equal(reset.ok, true);
    assert.equal(storage.getItem(KEYBINDINGS_BROWSER_STORAGE_KEY), null);
    assert.deepEqual(restarted.getSnapshot().overrides, {});
  });

  test("conflicts steal the combo and restore the displaced default when moved away", async () => {
    const { storage, store } = createMemoryStore();
    await store.rebindAction("view.toggleTheme", "mod+s");
    let rows = buildShortcutActionViews(store.getSnapshot().overrides, "mac");
    assert.equal(rows.find((row) => row.actionId === "file.save")?.unbound, true);
    assert.deepEqual(
      rows.find((row) => row.actionId === "view.toggleTheme")?.keycaps,
      ["⌘", "S"],
    );

    await store.rebindAction("view.toggleTheme", "mod+shift+9");
    rows = buildShortcutActionViews(store.getSnapshot().overrides, "mac");
    assert.deepEqual(
      rows.find((row) => row.actionId === "file.save")?.keycaps,
      ["⌘", "S"],
    );
    assert.deepEqual(
      rows.find((row) => row.actionId === "view.toggleTheme")?.keycaps,
      ["⌘", "⇧", "9"],
    );
    assert.deepEqual(JSON.parse(storage.getItem(KEYBINDINGS_BROWSER_STORAGE_KEY)), {
      "mod+shift+9": "view.toggleTheme",
    });

    const map = effectiveBindingMap(store.getSnapshot().overrides);
    assert.equal(
      resolveShortcutActionId({ key: "s", metaKey: true }, map, "mac"),
      "file.save",
    );
    assert.equal(
      resolveShortcutActionId(
        { key: "9", metaKey: true, shiftKey: true },
        map,
        "mac",
      ),
      "view.toggleTheme",
    );
  });

  test("preserves Ctrl defaults and legacy Windows ctrl aliases", () => {
    const { store } = createMemoryStore();
    assert.equal(
      matchShortcutEvent({ key: "g", ctrlKey: true, shiftKey: true }, undefined, {
        store,
        platform: "other",
        hasOpenBlockingLayer: false,
      })?.actionId,
      "tools.openGit",
    );
    assert.equal(
      matchShortcutEvent({ key: "`", ctrlKey: true }, undefined, {
        store,
        platform: "other",
        hasOpenBlockingLayer: false,
      })?.actionId,
      "view.toggleTerminal",
    );
    assert.equal(
      matchShortcutEvent({ key: "j", ctrlKey: true }, undefined, {
        store,
        platform: "other",
        hasOpenBlockingLayer: false,
      })?.actionId,
      "view.toggleTerminal",
    );

    const legacyOverrides = {
      "mod+shift+p": DISABLED_BINDING,
      "ctrl+shift+p": "view.commands",
    };
    const legacyStore = createMemoryStore({
      [KEYBINDINGS_BROWSER_STORAGE_KEY]: JSON.stringify(legacyOverrides),
    }).store;
    assert.equal(
      matchShortcutEvent({ key: "p", ctrlKey: true, shiftKey: true }, undefined, {
        store: legacyStore,
        platform: "other",
        hasOpenBlockingLayer: false,
      })?.actionId,
      "view.commands",
    );
    assert.equal(
      matchShortcutEvent({ key: "p", ctrlKey: true, shiftKey: true }, undefined, {
        store,
        platform: "mac",
        hasOpenBlockingLayer: false,
      }),
      null,
    );
  });

  test("protects editable inputs and open dialogs while keeping allowed commands", async () => {
    const { store } = createMemoryStore();
    await store.rebindAction("view.toggleTheme", "t");
    const input = {
      tagName: "TEXTAREA",
      closest(selector) {
        return selector.includes("textarea") ? this : null;
      },
    };

    assert.equal(
      matchShortcutEvent({ key: "t", target: input }, undefined, {
        store,
        platform: "mac",
        hasOpenBlockingLayer: false,
      }),
      null,
    );
    assert.equal(
      matchShortcutEvent({ key: "t", target: { tagName: "BODY" } }, undefined, {
        store,
        platform: "mac",
        hasOpenBlockingLayer: false,
      })?.actionId,
      "view.toggleTheme",
    );
    assert.equal(
      matchShortcutEvent({ key: "s", metaKey: true, target: input }, undefined, {
        store,
        platform: "mac",
        hasOpenBlockingLayer: false,
      })?.actionId,
      "file.save",
    );
    assert.equal(
      matchShortcutEvent({ key: "s", metaKey: true }, undefined, {
        store,
        platform: "mac",
        hasOpenBlockingLayer: true,
      }),
      null,
    );
    assert.equal(
      matchShortcutEvent({ key: ",", metaKey: true }, undefined, {
        store,
        platform: "mac",
        hasOpenBlockingLayer: true,
      })?.actionId,
      "file.settings",
    );
    assert.equal(
      matchShortcutEvent({ key: "Escape" }, undefined, {
        store,
        platform: "mac",
        hasOpenBlockingLayer: true,
      })?.actionId,
      "ui.escape",
    );
  });

  test("rolls back memory and reports failure when persistence throws", async () => {
    class FailingStorage extends MemoryStorage {
      setItem() {
        throw new Error("quota");
      }
      removeItem() {
        throw new Error("blocked");
      }
    }
    const storage = new FailingStorage({
      [KEYBINDINGS_BROWSER_STORAGE_KEY]: JSON.stringify({
        "mod+o": DISABLED_BINDING,
      }),
    });
    const store = new ShortcutBindingStore(createBrowserShortcutPersistence(storage));
    const before = store.getSnapshot().overrides;
    const rebind = await store.rebindAction("view.toggleTheme", "mod+shift+9");
    assert.equal(rebind.ok, false);
    assert.match(rebind.error ?? "", /浏览器存储写入失败/);
    assert.deepEqual(store.getSnapshot().overrides, before);

    const reset = await store.resetAll();
    assert.equal(reset.ok, false);
    assert.match(reset.error ?? "", /浏览器存储/);
    assert.deepEqual(store.getSnapshot().overrides, before);
  });

  test("installed dispatcher reads live rebinds and respects inputs", async () => {
    const { store } = createMemoryStore();
    await store.rebindAction("view.toggleTheme", "t");
    const listeners = new Set();
    const fakeTarget = {
      addEventListener: (_type, listener) => listeners.add(listener),
      removeEventListener: (_type, listener) => listeners.delete(listener),
    };
    const actions = [];
    const disposable = installGlobalShortcuts({
      target: fakeTarget,
      store,
      platform: "mac",
      onAction: (actionId) => actions.push(actionId),
    });
    assert.equal(listeners.size, 1);

    const inputEvent = {
      key: "t",
      target: { tagName: "INPUT" },
      preventDefault() {
        throw new Error("plain key inside input must not be prevented");
      },
    };
    for (const listener of listeners) {
      listener(inputEvent);
    }
    assert.deepEqual(actions, []);

    let prevented = false;
    for (const listener of listeners) {
      listener({
        key: "t",
        target: { tagName: "BODY" },
        preventDefault() {
          prevented = true;
        },
      });
    }
    assert.equal(prevented, true);
    assert.deepEqual(actions, ["view.toggleTheme"]);

    disposable.dispose();
    assert.equal(listeners.size, 0);
  });

  test("settings UI is connected to capture recording, persistence and reset actions", () => {
    const raw = readFileSync(
      join(APP_ROOT, "src-next", "features", "settings", "ShortcutsTab.tsx"),
      "utf8",
    );
    const source = ts.transpileModule(raw, {
      fileName: "ShortcutsTab.tsx",
      compilerOptions: { removeComments: true, jsx: ts.JsxEmit.Preserve, target: ts.ScriptTarget.ESNext },
    }).outputText;
    // 防回归：上一版只有静态表格，删掉 store 或 capture 监听后 UI 仍能构建但改键不会生效。
    assert.match(source, /buildShortcutActionViews/);
    assert.match(source, /shortcutStore\.rebindAction\(/);
    assert.match(source, /shortcutStore\.resetAll\(/);
    assert.match(source, /addEventListener\("keydown", handleKeyDown, true\)/);
    assert.match(source, /shortcuts\.recording/);
    assert.match(source, /shortcuts\.resetAll/);
  });
});

describe("shortcut integration regressions", () => {
  // 旧版保存的是动作名，直接交给新菜单会显示默认键且改键无效。
  test("legacy IDs round-trip, supersede every default alias and survive reload", async () => {
    const aliases = {
      "terminal.toggle": "view.toggleTerminal",
      "app.settings": "file.settings",
      "file.quickOpen": "view.quickOpen",
      "file.close": "file.closeTab",
      "view.search": "view.globalSearch",
      "view.git": "tools.openGit",
      commandPalette: "view.commands",
      "view.extensions": "tools.openExtensions",
    };
    const initial = { "ctrl+`": DISABLED_BINDING, "mod+r": "code.runCurrentFile" };
    Object.keys(aliases).forEach((name, i) => { initial["f" + (i + 1)] = name; });
    const { store, storage } = createMemoryStore({
      [KEYBINDINGS_BROWSER_STORAGE_KEY]: JSON.stringify(initial),
    });
    const match = (key, flags = {}) => matchShortcutEvent({ key, ...flags }, undefined, { store, platform: "mac" })?.actionId;
    const rows = buildShortcutActionViews(store.getOverridesSync(), "mac");
    Object.values(aliases).forEach((id, i) => {
      assert.equal(match("F" + (i + 1)), id);
      assert.equal(rows.find(row => row.actionId === id)?.combo, "f" + (i + 1));
    });
    assert.equal(match("j", { metaKey: true }), undefined);
    assert.equal(match("r", { metaKey: true }), undefined);
    await store.rebindAction("view.toggleTerminal", "F10");
    const raw = JSON.parse(storage.getItem(KEYBINDINGS_BROWSER_STORAGE_KEY));
    assert.equal(raw.f10, "terminal.toggle");
    assert.equal(raw["mod+r"], "code.runCurrentFile");
    assert.equal(raw.f1, undefined);
    const reloaded = new ShortcutBindingStore(createBrowserShortcutPersistence(storage));
    for (const key of ["`", "j"]) {
      assert.equal(matchShortcutEvent({ key, ctrlKey: true }, undefined, { store: reloaded, platform: "other" }), null);
    }
  });

  // 非 Mac 的 ctrl 和 mod 是同一物理键；冲突后不能仍在两行都显示已绑定。
  test("canonicalizes physical aliases for conflict, dispatch, and displacement recovery", () => {
    const git = "tools.openGit";
    const theme = "view.toggleTheme";
    const key = { key: "G", ctrlKey: true, shiftKey: true };
    const rows = overrides => buildShortcutActionViews(overrides, "other");
    const stolen = applyShortcutRebind({}, theme, "mod+shift+g", "other");
    assert.equal(rows(stolen).find(r => r.actionId === git).unbound, true);
    assert.equal(resolveShortcutActionId(key, effectiveBindingMap(stolen, "other"), "other"), theme);
    const moved = applyShortcutRebind(stolen, theme, "t", "other");
    assert.equal(resolveShortcutActionId(key, effectiveBindingMap(moved, "other"), "other"), git);
    const old = { "ctrl+s": theme, "alt+left": git, "mod+ ": "file.save" };
    const map = effectiveBindingMap(old, "other");
    assert.equal(resolveShortcutActionId({ key: "s", ctrlKey: true }, map, "other"), theme);
    assert.equal(resolveShortcutActionId({ key: "ArrowLeft", altKey: true }, map, "other"), git);
    assert.equal(resolveShortcutActionId({ key: " ", ctrlKey: true }, map, "other"), "file.save");
    // Mac 上 ctrl 与 mod 是不同物理键：⌃S 不应顶掉 file.save 的默认 ⌘S。
    const macOld = { "ctrl+s": theme };
    assert.equal(resolveShortcutActionId({ key: "s", metaKey: true }, effectiveBindingMap(macOld, "mac"), "mac"), "file.save");
    assert.equal(resolveShortcutActionId({ key: "s", ctrlKey: true }, effectiveBindingMap(macOld, "mac"), "mac"), theme);
    assert.equal(resolveShortcutActionId({ key: "s", metaKey: true }, effectiveBindingMap({ "meta+s": theme }, "mac"), "mac"), theme);
  });

  // 被抢占时另改了键，抢占者移走不能复活已淘汰的默认键。
  test("moving the winner never revives another action's obsolete default", () => {
    let overrides = applyShortcutRebind({}, "view.toggleTheme", "mod+s");
    overrides = applyShortcutRebind(overrides, "file.save", "F2");
    overrides = applyShortcutRebind(overrides, "view.toggleTheme", "F3");
    const map = effectiveBindingMap(overrides);
    assert.equal(map["mod+s"], undefined);
    assert.equal(map.f2, "file.save");
  });

  // 重新绑定关闭浮层不能让普通字符进入输入框时变成全局 Esc。
  test("custom bare keys, native edit commands, IME and prevented input stay local", async () => {
    const { store } = createMemoryStore();
    await store.rebindAction("ui.escape", "x");
    await store.rebindAction("view.toggleTheme", "mod+a");
    const target = { tagName: "textarea" };
    for (const event of [
      { key: "x", target }, { key: "a", metaKey: true, target },
      { key: "x", target: { closest: selector => selector.includes(".xterm") } },
      { key: "x", target: { isContentEditable: true } },
      { key: "x", keyCode: 229 }, { key: "x", defaultPrevented: true },
    ]) assert.equal(matchShortcutEvent(event, undefined, { store, platform: "mac" }), null);
  });

  // 工作台新增监听若绕过改键表，旧组合会同时触发文件树和抢占者。
  test("explorer registration enables editing, obeys conflicts, and unregisters on disposal", async () => {
    const { store } = createMemoryStore();
    const calls = [];
    const target = new EventTarget();
    const press = () => target.dispatchEvent(Object.assign(new Event("keydown", { cancelable: true }),
      { key: "e", metaKey: true, shiftKey: true }));
    const enabled = () => buildShortcutActionViews(store.getOverridesSync(), "mac", store.getSnapshot().explorerEnabled)
      .some(row => row.actionId === "view.explorer");
    assert.equal(enabled(), false);
    const sub = installGlobalShortcuts({
      target, store, platform: "mac",
      onAction: id => calls.push(id),
      onShowExplorer: () => calls.push("files"),
    });
    assert.equal(enabled(), true);
    press();
    await store.rebindAction("view.toggleTheme", "mod+shift+e");
    press();
    await store.rebindAction("view.toggleTheme", "F2");
    press();
    await store.rebindAction("view.explorer", "F3");
    assert.equal(press(), true);
    target.dispatchEvent(Object.assign(new Event("keydown"), { key: "F3" }));
    assert.deepEqual(calls, ["files", "view.toggleTheme", "files", "files"]);
    sub.dispose();
    assert.equal(enabled(), false);
  });

  // 损坏或不可读的旧设置不可在下一次录制时被空对象覆盖。
  test("unreadable storage is never overwritten by a rebind", async () => {
    const { store, storage } = createMemoryStore({ [KEYBINDINGS_BROWSER_STORAGE_KEY]: "{" });
    assert.equal((await store.rebindAction("file.save", "f5")).ok, false);
    assert.equal(storage.getItem(KEYBINDINGS_BROWSER_STORAGE_KEY), "{");
    assert.ok(store.getSnapshot().error);
    assert.equal((await store.resetAll()).ok, true);
    assert.equal(storage.getItem(KEYBINDINGS_BROWSER_STORAGE_KEY), null);
  });
});
