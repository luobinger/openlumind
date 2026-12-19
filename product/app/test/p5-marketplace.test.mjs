import { describe, test } from "node:test";
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { register } from "tsx/esm/api";

register();

const APP_ROOT = resolve(fileURLToPath(new URL("..", import.meta.url)));

const {
  MarketplaceStore,
  createDefaultMarketplaceIpcPort,
  extractMarketplaceTags,
  filterMarketplaceEntries,
  formatDownloads,
  isLikelyOfflineError,
  isMarketplaceEntryInstalled,
} = await import("../src-next/features/extensions/marketplaceStore.ts");

function makeSampleEntries() {
  return [
    {
      id: "acme.formatter",
      name: "Code Formatter",
      version: "1.2.0",
      description: "Format TypeScript and JSON documents cleanly.",
      author: "Acme Labs",
      download_url: "https://example.com/acme.formatter-1.2.0.zip",
      tags: ["format", "typescript"],
      downloads: 1250,
    },
    {
      id: "dev.git-lens",
      name: "Git History Lens",
      version: "0.9.3",
      description: "Inspect commit blame lines in workspace editors.",
      author: "Open Tools",
      download_url: "https://example.com/dev.git-lens-0.9.3.zip",
      tags: ["git", "productivity"],
      downloads: 14200,
    },
  ];
}

function createFakeMarketplacePort(overrides = {}) {
  const calls = [];
  const entries = makeSampleEntries();

  return {
    calls,
    async list() {
      calls.push(["marketplace_list"]);
      return structuredClone(entries);
    },
    async search({ query }) {
      calls.push(["marketplace_search", query]);
      const q = query.toLowerCase();
      return structuredClone(
        entries.filter(
          (e) =>
            e.name.toLowerCase().includes(q) ||
            e.id.toLowerCase().includes(q) ||
            e.description.toLowerCase().includes(q) ||
            e.tags.some((t) => t.toLowerCase().includes(q)),
        ),
      );
    },
    async install({ entry }) {
      calls.push(["marketplace_install", entry.id]);
      return `Installed ${entry.name} v${entry.version}`;
    },
    async uninstall({ id }) {
      calls.push(["ext_uninstall", id]);
    },
    ...overrides,
  };
}

describe("P5-3 marketplaceStore (catalog, search, install/uninstall, offline & zero fake data)", () => {
  test("empty registry stays honestly empty with zero fake entries or tags", async () => {
    const port = createFakeMarketplacePort({
      async list() {
        return [];
      },
    });
    const store = new MarketplaceStore({ port });
    await store.loadCatalog();

    const snap = store.getSnapshot();
    assert.deepEqual(snap.entries, []);
    assert.deepEqual(extractMarketplaceTags(snap.entries), []);
    assert.equal(snap.error, null);
    assert.equal(snap.offline, false);
    assert.ok(snap.lastLoadedAt !== null);
    store.dispose();
  });

  test("loadCatalog, tag extraction, local filtering, and download formatting", async () => {
    const port = createFakeMarketplacePort();
    const store = new MarketplaceStore({ port });
    await store.loadCatalog();

    const snap = store.getSnapshot();
    assert.equal(snap.entries.length, 2);
    assert.deepEqual(extractMarketplaceTags(snap.entries), [
      "format",
      "git",
      "productivity",
      "typescript",
    ]);

    assert.equal(filterMarketplaceEntries(snap.entries, "acme", null).length, 1);
    assert.equal(filterMarketplaceEntries(snap.entries, "blame", null).length, 1);
    assert.equal(filterMarketplaceEntries(snap.entries, "", "git").length, 1);
    assert.equal(filterMarketplaceEntries(snap.entries, "formatter", "git").length, 0);

    assert.equal(formatDownloads(0), "0");
    assert.equal(formatDownloads(1250), "1,250");
    assert.equal(formatDownloads(14200), "14.2k");
    assert.equal(formatDownloads(Number.NaN), "0");

    assert.equal(isMarketplaceEntryInstalled("acme.formatter", new Set(["acme.formatter"])), true);
    assert.equal(isMarketplaceEntryInstalled("dev.git-lens", ["acme.formatter"]), false);
    store.dispose();
  });

  test("remote search delegates to marketplace_search and clearFilters reloads catalog", async () => {
    const port = createFakeMarketplacePort();
    const store = new MarketplaceStore({ port });
    await store.loadCatalog();

    await store.search("git");
    let snap = store.getSnapshot();
    assert.equal(snap.usingRemoteSearch, true);
    assert.equal(snap.entries.length, 1);
    assert.equal(snap.entries[0].id, "dev.git-lens");

    store.clearFilters();
    // Wait for triggered reload
    await new Promise((r) => setTimeout(r, 0));
    snap = store.getSnapshot();
    assert.equal(snap.query, "");
    assert.equal(snap.selectedTag, null);
    assert.equal(snap.usingRemoteSearch, false);
    assert.equal(snap.entries.length, 2);

    // Empty search delegates to marketplace_list
    await store.search("   ");
    assert.equal(store.getSnapshot().usingRemoteSearch, false);
    assert.deepEqual(port.calls.at(-1), ["marketplace_list"]);
    store.dispose();
  });

  test("stale loadCatalog response does not overwrite newer search result", async () => {
    let resolveList;
    const port = createFakeMarketplacePort({
      list() {
        return new Promise((resolve) => {
          resolveList = resolve;
        });
      },
    });
    const store = new MarketplaceStore({ port });
    const pendingList = store.loadCatalog();
    await store.search("formatter");
    assert.equal(store.getSnapshot().entries[0]?.id, "acme.formatter");

    resolveList(makeSampleEntries());
    await pendingList;

    assert.equal(store.getSnapshot().entries.length, 1);
    assert.equal(store.getSnapshot().entries[0]?.id, "acme.formatter");
    assert.equal(store.getSnapshot().usingRemoteSearch, true);
    store.dispose();
  });

  test("install tracks progress, invokes onChanged callback, and surfaces errors honestly", async () => {
    const snapshots = [];
    let changedCount = 0;
    const port = createFakeMarketplacePort();
    const store = new MarketplaceStore({
      port,
      onChanged: async () => {
        changedCount += 1;
      },
    });
    store.subscribe(() => snapshots.push(store.getSnapshot()));

    const [entry] = makeSampleEntries();
    const ok = await store.install(entry);
    assert.equal(ok, true);
    assert.equal(changedCount, 1);
    assert.equal(
      snapshots.some((s) => s.installStates[entry.id]?.status === "installing"),
      true,
    );
    assert.equal(store.getSnapshot().installStates[entry.id]?.status, "installed");
    assert.match(store.getSnapshot().notice ?? "", /Installed Code Formatter v1\.2\.0/);

    // Missing download_url fails locally without calling IPC
    const badEntry = { ...entry, id: "acme.broken", download_url: "" };
    assert.equal(await store.install(badEntry), false);
    assert.equal(store.getSnapshot().installStates["acme.broken"]?.status, "error");
    assert.match(store.getSnapshot().error ?? "", /download_url/);

    // Backend install failure surfaces exact reason
    const failingStore = new MarketplaceStore({
      port: createFakeMarketplacePort({
        async install() {
          throw new Error("downloaded extension id does not match the marketplace entry");
        },
      }),
    });
    assert.equal(await failingStore.install(entry), false);
    assert.equal(failingStore.getSnapshot().installStates[entry.id]?.status, "error");
    assert.match(
      failingStore.getSnapshot().installStates[entry.id]?.message ?? "",
      /does not match/,
    );

    // onChanged failure does not falsely claim install failed
    const warnStore = new MarketplaceStore({
      port,
      onChanged: async () => {
        throw new Error("disk busy");
      },
    });
    assert.equal(await warnStore.install(entry), true);
    assert.match(warnStore.getSnapshot().notice ?? "", /Installed/);
    assert.match(warnStore.getSnapshot().error ?? "", /disk busy/);

    store.dispose();
    failingStore.dispose();
    warnStore.dispose();
  });

  test("uninstall reuses ext_uninstall port, triggers onChanged, and handles missing port", async () => {
    let changedCount = 0;
    const port = createFakeMarketplacePort();
    const store = new MarketplaceStore({
      port,
      onChanged: () => {
        changedCount += 1;
      },
    });
    const [entry] = makeSampleEntries();
    await store.install(entry);
    assert.equal(changedCount, 1);

    const ok = await store.uninstall(entry.id, entry.name);
    assert.equal(ok, true);
    assert.equal(changedCount, 2);
    assert.equal(store.getSnapshot().installStates[entry.id], undefined);
    assert.deepEqual(port.calls.at(-1), ["ext_uninstall", entry.id]);

    const readOnlyStore = new MarketplaceStore({
      port: createFakeMarketplacePort({ uninstall: undefined }),
    });
    assert.equal(await readOnlyStore.uninstall(entry.id), false);
    assert.match(readOnlyStore.getSnapshot().error ?? "", /已安装/);

    store.dispose();
    readOnlyStore.dispose();
  });

  test("offline/network errors expose honest offline state with zero fake cards and recover on retry", async () => {
    let attempt = 0;
    const port = createFakeMarketplacePort({
      async list() {
        attempt += 1;
        if (attempt === 1) {
          throw new Error("failed to fetch registry: error sending request (timed out)");
        }
        return makeSampleEntries();
      },
    });
    const store = new MarketplaceStore({ port });
    await store.loadCatalog();

    let snap = store.getSnapshot();
    assert.deepEqual(snap.entries, []);
    assert.equal(snap.offline, true);
    assert.ok(snap.lastLoadedAt !== null);
    assert.match(snap.error ?? "", /timed out/);
    assert.equal(isLikelyOfflineError("registry returned status 503"), true);
    assert.equal(isLikelyOfflineError("invalid registry format: EOF"), false);

    // Retry succeeds and clears offline flag
    await store.loadCatalog();
    snap = store.getSnapshot();
    assert.equal(snap.offline, false);
    assert.equal(snap.error, null);
    assert.equal(snap.entries.length, 2);
    store.dispose();
  });

  test("dispose prevents further subscriber callbacks", async () => {
    const store = new MarketplaceStore({ port: createFakeMarketplacePort() });
    let count = 0;
    store.subscribe(() => {
      count += 1;
    });
    store.dispose();
    store.setQuery("hello");
    assert.equal(count, 0);
  });

  test("default IPC port binds marketplace_* + ext_uninstall; zero hex colors or bad imports", () => {
    const defaultPort = createDefaultMarketplaceIpcPort();
    for (const key of ["list", "search", "install", "uninstall"]) {
      assert.equal(typeof defaultPort[key], "function", `Missing MarketplaceIpcPort.${key}`);
    }

    const dir = join(APP_ROOT, "src-next", "features", "extensions");
    for (const file of readdirSync(dir)) {
      const content = readFileSync(join(dir, file), "utf8");
      assert.equal(
        /#(?:[0-9a-fA-F]{3}|[0-9a-fA-F]{6}|[0-9a-fA-F]{8})\b/.test(content),
        false,
        `Hardcoded hex color found in extensions/${file}`,
      );
      assert.equal(
        /@tauri-apps\//.test(content),
        false,
        `Direct @tauri-apps import found in extensions/${file}`,
      );
    }

    const storeSrc = readFileSync(join(dir, "marketplaceStore.ts"), "utf8");
    assert.equal(
      /from\s+["']react["']/.test(storeSrc),
      false,
      "Pure TS marketplaceStore.ts must not import react",
    );
    assert.equal(
      /from\s+["']@\/shared["']/.test(storeSrc),
      false,
      "Pure TS marketplaceStore.ts must not import @/shared JSX barrel",
    );
  });
});
