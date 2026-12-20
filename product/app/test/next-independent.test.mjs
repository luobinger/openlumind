import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { dirname, join, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { register } from "tsx/esm/api";
import ts from "typescript";

register();
const root = fileURLToPath(new URL("../src-next/", import.meta.url));
const { MemoryStorage } = await import("../src-next/core/storage/index.ts");
const { GatewayClient, GATEWAY_ROUTES } = await import("../src-next/core/gateway/index.ts");
const { ModelStore } = await import("../src-next/features/models/modelStore.ts");
const { syncModelsFromGateway } = await import("../src-next/features/models/modelApiSync.ts");
const { readLayout } = await import("../src-next/app/layoutPreference.ts");
const { initLocale, syncInitialUiZoom } = await import("../src-next/app/firstFrame.ts");
const { readSidebarGrouping, readSidebarSort } = await import("../src-next/features/sidebar/sessionGroups.ts");
const { createPreferencesStore } = await import("../src-next/features/preferences/preferencesStore.ts");
const { ShortcutBindingStore, createBrowserShortcutPersistence } = await import("../src-next/core/shortcuts/index.ts");

// A glob that points outside the source tree quietly returns {} in a clean build.
// Walk real import/glob/URL literals (not comments or strings in tool prompts).
test("Next source, glob and CSS assets stay inside its own root", () => {
  const escaped = new Set();
  for (const file of readdirSync(root, { recursive: true })) {
    if (!/\.(?:tsx?|css)$/.test(file)) continue;
    const path = join(root, file);
    const text = readFileSync(path, "utf8");
    function check(spec) {
      if (!spec.startsWith(".")) return;
      const target = relative(root, resolve(dirname(path), spec));
      if (target.startsWith("..")) escaped.add(file);
    }
    if (file.endsWith(".css")) {
      for (const match of text.replace(/\/\*[\s\S]*?\*\//g, "").matchAll(/(?:url\(\s*|@import\s+|@source\s+)["']?([^'"\s)]+)/g)) check(match[1]);
    } else {
      function visit(node) {
        if (ts.isImportDeclaration(node) || ts.isExportDeclaration(node)) {
          if (node.moduleSpecifier) check(node.moduleSpecifier.text);
        } else if ((ts.isNewExpression(node) || ts.isCallExpression(node)) &&
          (node.expression.kind === ts.SyntaxKind.ImportKeyword || node.expression.getText() === "URL" ||
            (ts.isPropertyAccessExpression(node.expression) && node.expression.name.text === "glob"))) {
          const arg = node.arguments?.[0];
          if (arg) for (const value of ts.isArrayLiteralExpression(arg) ? arg.elements : [arg]) {
            if (ts.isStringLiteralLike(value)) check(value.text);
          }
        }
        ts.forEachChild(node, visit);
      }
      visit(ts.createSourceFile(path, text, ts.ScriptTarget.Latest, true));
    }
  }
  assert.deepEqual([...escaped], []);
});

// A stale endpoint in the SDK makes it possible to reconnect a removed startup gate.
test("gateway exposes no product identity or commerce API for startup", () => {
  assert.deepEqual(Object.values(GATEWAY_ROUTES).filter(path => /^\/api\/(me|account|billing|ads)(\/|$)/.test(path)), []);
  assert.equal("getMe" in GatewayClient.prototype, false);
});

// A 200 with an unexpected envelope used to erase the last known list.
test("malformed lists and revoked runtime permission cannot replace model data", async () => {
  const store = new ModelStore({ storage: new MemoryStorage() });
  const paths = [];
  let managed = [{ id: "example" }], custom = { items: [] };
  const client = new GatewayClient({ fetch: async url => {
    const path = new URL(url).pathname;
    paths.push(path);
    const body = path === "/api/models" ? managed : custom;
    return body instanceof Response ? body : Response.json(body);
  } });
  assert.equal((await syncModelsFromGateway({ client, store })).ok, true);
  for (const invalid of [{}, { data: [null] }, { data: [{ id: " " }] }, new Response(null, { status: 401 }), new Response(null, { status: 403 })]) {
    managed = invalid;
    const result = await syncModelsFromGateway({ client, store });
    assert.equal(result.ok, false);
    if (invalid instanceof Response) assert.equal(result.gatewayStatus, "unauthorized");
    assert.equal(store.getActiveModel().id, "example");
  }
  managed = [];
  custom = { error: "not ready" };
  assert.equal((await syncModelsFromGateway({ client, store })).ok, false);
  assert.equal(store.getActiveModel().id, "example");
  custom = { items: [] };
  assert.equal((await syncModelsFromGateway({ client, store })).ok, true);
  assert.equal(store.getActiveModel(), null);
  assert.deepEqual([...new Set(paths)].sort(), ["/api/custom-models", "/api/models"]);
  store.dispose();
});

// A late or merely HTTP-successful probe must not resurrect a disconnected indicator.
test("only the latest healthy gateway report can set online, never the list result", async () => {
  const { createGatewayProbe } = await import("../src-next/app/gatewayProbe.ts");
  const seen = [];
  let finish;
  let reply = () => new Promise(resolve => { finish = resolve; });
  const probe = createGatewayProbe("http://127.0.0.1:18787/health", online => seen.push(online), async (url, init) => {
    assert.equal(init.redirect, "error");
    assert.equal(url, "http://127.0.0.1:18787/health");
    return reply();
  });
  const stale = probe.check();
  reply = () => Response.json({ status: "error", gateway: "local-brain" });
  await probe.check();
  finish(Response.json({ status: "ok", gateway: "local-brain" }));
  await stale;
  reply = () => Response.json({ status: "ok", gateway: "local-brain" });
  await probe.check();
  reply = () => Response.json({ status: "ok" });
  await probe.check();
  reply = () => { throw new TypeError("offline"); };
  await probe.check();
  assert.deepEqual(seen, [false, true, false, false]);
  probe.dispose();
  await probe.check();
  assert.equal(seen.length, 4);
});

// Fresh launch is not a migration. In particular, a synthesized default locale
// must not turn the first explicit import into a conflict.
test("cold start reads only product keys and does not prepopulate preferences", () => {
  const storage = new MemoryStorage();
  const reads = [];
  storage.getItem = key => { reads.push(key); return null; };
  assert.equal(initLocale({ storage }), "zh-CN");
  assert.equal(syncInitialUiZoom(storage, { style: { setProperty() {} } }), 1);
  assert.equal(readLayout(storage), "ide");
  assert.equal(readSidebarGrouping(storage), "folder");
  assert.equal(readSidebarSort(storage), "recent");
  new ShortcutBindingStore(createBrowserShortcutPersistence(storage));
  createPreferencesStore({ storage }).dispose();
  assert.equal(reads.every(key => key.startsWith("openlumind.")), true);
  assert.deepEqual(storage.snapshot(), {});
});

// The native plugin can expose pending in-memory data after save() fails.
// Retrying must not report that cache as a durable preference.
test("native shortcut save failures remain retryable and preserve an existing mapping", async () => {
  const { createDesktopShortcutPersistence } = await import("../src-next/core/shortcuts/index.ts");
  const { importPreferenceCopy } = await import("../src-next/features/settings/preferenceImport.ts");
  const storage = new MemoryStorage();
  let saved, cache, writes = 0;
  const native = createDesktopShortcutPersistence(async (path, options) => {
    assert.equal(path, "openlumind-shortcuts.json");
    assert.equal(options.autoSave, false);
    return {
      get: async () => cache,
      set: async (key, value) => { assert.ok(key.startsWith("openlumind.")); cache = value; },
      delete: async () => { cache = undefined; },
      save: async () => {
        if (++writes === 1) throw new Error("full");
        saved = Object.fromEntries(Object.entries(cache).reverse());
        cache = saved;
      },
    };
  });
  const shortcuts = new ShortcutBindingStore(native);
  const copy = JSON.stringify({ keybindings: { f1: "file.settings", f2: "file.save" } });
  const retry = () => importPreferenceCopy(copy, storage, { shortcuts });
  await assert.rejects(retry(), /full/);
  assert.equal(saved, undefined);
  assert.deepEqual(await retry(), { written: 1, conflicts: 0 });
  assert.deepEqual(await retry(), { written: 0, conflicts: 0 });
  assert.equal(saved.f2, "file.save");
  const restarted = new ShortcutBindingStore(native);
  await restarted.ensureHydrated();
  assert.equal(restarted.getOverridesSync().f1, "file.settings");
  const different = JSON.stringify({ keybindings: { f2: "file.settings" } });
  assert.equal((await importPreferenceCopy(different, storage, { shortcuts })).conflicts, 1);
  assert.equal(writes, 2);
  assert.deepEqual(storage.snapshot(), {});
});

const snapshot = Object.freeze({
  "archive.ui-theme": "dark", "archive.ui-zoom": "1.25", "archive.ui-mode": "desktop",
  "archive.desk-group": "none", "archive.desk-sort": "name", "archive-locale": "en_US",
  "archive.browser-store.settings.keybindings": JSON.stringify({ "mod+k": "file.settings" }),
  transcript: "not a preference", "openlumind.security.v1": "{}", "archive.secret": "not imported",
});

// Exercise the actual consumers after a restart, not just the importer's return value.
test("explicit offline copy imports seven preferences once, keeping local changes and history intact", async () => {
  const { importPreferenceCopy } = await import("../src-next/features/settings/preferenceImport.ts");
  const storage = new MemoryStorage({ transcript: "unchanged" });
  const copy = JSON.stringify(snapshot);
  assert.equal((await importPreferenceCopy(copy, storage)).written, 7);
  assert.equal(readLayout(storage), "desktop");
  assert.equal(readSidebarGrouping(storage), "open");
  assert.equal(readSidebarSort(storage), "name");
  assert.equal(initLocale({ storage }), "en-US");
  assert.equal(syncInitialUiZoom(storage, { style: { setProperty() {} } }), 1.25);
  const prefs = createPreferencesStore({ storage });
  assert.equal(prefs.getSnapshot().themeMode, "dark");
  prefs.setThemeMode("light");
  prefs.dispose();
  const shortcuts = new ShortcutBindingStore(createBrowserShortcutPersistence(storage));
  assert.equal(shortcuts.getOverridesSync()["mod+k"], "file.settings");
  const before = storage.snapshot();
  assert.equal(before.transcript, "unchanged");
  assert.equal(before["openlumind.security.v1"], undefined);
  assert.equal(Object.keys(before).some(key => key.startsWith("archive")), false);
  const second = await importPreferenceCopy(copy, storage);
  assert.equal(second.written, 0);
  assert.equal(second.conflicts, 1);
  assert.deepEqual(storage.snapshot(), before);
});

// Read failure is not absence; re-running after a partial write only fills the gaps.
test("invalid, ambiguous, unreadable or interrupted preference imports are recoverable", async () => {
  const { importPreferenceCopy } = await import("../src-next/features/settings/preferenceImport.ts");
  const storage = new MemoryStorage();
  for (const value of [null, [], { ...snapshot, "archive.ui-zoom": "Infinity" },
    { ...snapshot, "second.ui-theme": "light" }, { ...snapshot, "archive.browser-store.settings.keybindings": "{" }]) {
    await assert.rejects(importPreferenceCopy(JSON.stringify(value), storage));
    assert.deepEqual(storage.snapshot(), {});
  }
  const copy = JSON.stringify(snapshot);
  const unreadable = { getItem() { throw new Error("unavailable"); }, setItem() { assert.fail(); } };
  await assert.rejects(importPreferenceCopy(copy, unreadable));
  let count = 0;
  const interrupted = Object.create(storage);
  interrupted.setItem = (k, v) => { if (++count === 3) throw new Error("full"); storage.setItem(k, v); };
  await assert.rejects(importPreferenceCopy(copy, interrupted));
  assert.equal(Object.keys(storage.snapshot()).length, 2);
  assert.equal((await importPreferenceCopy(copy, storage)).written, 5);
  assert.equal((await importPreferenceCopy(copy, storage)).written, 0);
});
