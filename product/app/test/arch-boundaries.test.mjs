import test from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import ts from "typescript";

const APP_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const SRC_NEXT = join(APP_ROOT, "src-next");
const GATE_SCRIPT = join(APP_ROOT, "scripts", "verify-arch-boundaries.mjs");

/**
 * Compile selected src-next TS modules into a temporary ESM directory so
 * node:test can execute them directly on Node 20+ without external loaders.
 */
async function loadSrcNextModules() {
  const compileDir = mkdtempSync(join(tmpdir(), "ol-src-next-test-"));
  const files = [
    "shared/disposable.ts",
    "core/events/eventBus.ts",
    "core/registry/registry.ts",
    "core/registry/contributions.ts",
  ];

  for (const rel of files) {
    const srcPath = join(SRC_NEXT, rel);
    const source = readFileSync(srcPath, "utf8");
    const { outputText } = ts.transpileModule(source, {
      compilerOptions: {
        module: ts.ModuleKind.ESNext,
        target: ts.ScriptTarget.ES2022,
        moduleResolution: ts.ModuleResolutionKind.Bundler,
      },
      fileName: srcPath,
    });
    // Rewrite relative extensionless imports to `.mjs` for native Node ESM
    const rewritten = outputText.replace(
      /(from\s+["'])(\.\.?\/[^"']+)(["'])/g,
      (_m, p1, spec, p3) => `${p1}${spec.endsWith(".mjs") ? spec : `${spec}.mjs`}${p3}`,
    );
    const outPath = join(compileDir, rel.replace(/\.ts$/, ".mjs"));
    mkdirSync(dirname(outPath), { recursive: true });
    writeFileSync(outPath, rewritten, "utf8");
  }

  const disposable = await import(pathToFileURL(join(compileDir, "shared/disposable.mjs")).href);
  const eventBus = await import(pathToFileURL(join(compileDir, "core/events/eventBus.mjs")).href);
  const registry = await import(pathToFileURL(join(compileDir, "core/registry/registry.mjs")).href);
  const contributions = await import(
    pathToFileURL(join(compileDir, "core/registry/contributions.mjs")).href
  );

  return {
    disposable,
    eventBus,
    registry,
    contributions,
    cleanup: () => rmSync(compileDir, { recursive: true, force: true }),
  };
}

test("DisposableStore, toDisposable, and createAbortScope lifecycle invariants", async (t) => {
  const mods = await loadSrcNextModules();
  t.after(mods.cleanup);

  const { DisposableStore, createAbortScope, toDisposable } = mods.disposable;

  // 1. toDisposable is idempotent
  let count = 0;
  const d = toDisposable(() => {
    count += 1;
  });
  d.dispose();
  d.dispose();
  assert.equal(count, 1);

  // 2. LIFO order + idempotency + add-after-dispose
  const order = [];
  const store = new DisposableStore();
  store.add(toDisposable(() => order.push("first")));
  store.add(toDisposable(() => order.push("second")));
  store.add(toDisposable(() => order.push("third")));
  store.dispose();
  store.dispose();
  assert.deepEqual(order, ["third", "second", "first"]);
  assert.equal(store.isDisposed, true);

  let lateDisposed = false;
  store.add(
    toDisposable(() => {
      lateDisposed = true;
    }),
  );
  assert.equal(lateDisposed, true);

  // 3. Error isolation with AggregateError
  const errStore = new DisposableStore();
  const disposedAfterErr = [];
  errStore.add(toDisposable(() => disposedAfterErr.push("a")));
  errStore.add(
    toDisposable(() => {
      throw new Error("boom-1");
    }),
  );
  errStore.add(
    toDisposable(() => {
      throw new Error("boom-2");
    }),
  );
  errStore.add(toDisposable(() => disposedAfterErr.push("d")));

  assert.throws(
    () => errStore.dispose(),
    (err) => err instanceof AggregateError && err.errors.length === 2,
  );
  assert.deepEqual(disposedAfterErr, ["d", "a"]);

  // 4. createAbortScope aborts signal and disposes attached resources
  const scope = createAbortScope();
  let cleaned = false;
  scope.add(
    toDisposable(() => {
      cleaned = true;
    }),
  );
  assert.equal(scope.signal.aborted, false);
  scope.dispose();
  assert.equal(scope.signal.aborted, true);
  assert.equal(scope.isDisposed, true);
  assert.equal(cleaned, true);
});

test("TypedEventBus on/once/emit/error-isolation/dispose", async (t) => {
  const mods = await loadSrcNextModules();
  t.after(mods.cleanup);

  const { TypedEventBus } = mods.eventBus;

  const capturedErrors = [];
  const bus = new TypedEventBus({
    onError: (err, event) => {
      capturedErrors.push({ err, event });
    },
  });

  const received = [];
  const sub1 = bus.on("mode:changed", (payload) => {
    received.push(`sub1:${payload.mode}`);
  });
  bus.on("mode:changed", () => {
    throw new Error("listener failure");
  });
  bus.once("mode:changed", (payload) => {
    received.push(`once:${payload.mode}`);
  });

  assert.equal(bus.listenerCount("mode:changed"), 3);
  assert.equal(bus.listenerCount(), 3);

  bus.emit("mode:changed", { mode: "desktop" });
  assert.deepEqual(received, ["sub1:desktop", "once:desktop"]);
  assert.equal(capturedErrors.length, 1);
  assert.equal(capturedErrors[0].event, "mode:changed");
  assert.equal(bus.listenerCount("mode:changed"), 2);

  bus.emit("mode:changed", { mode: "game" });
  assert.deepEqual(received, ["sub1:desktop", "once:desktop", "sub1:game"]);

  sub1.dispose();
  assert.equal(bus.listenerCount("mode:changed"), 1);

  bus.dispose();
  assert.equal(bus.listenerCount(), 0);
  bus.emit("mode:changed", { mode: "ide" });
  assert.equal(received.length, 3);
});

test("ContributionRegistry ordering, duplicate rejection, hot-unload, and stable getSnapshot", async (t) => {
  const mods = await loadSrcNextModules();
  t.after(mods.cleanup);

  const { ContributionRegistry } = mods.registry;
  const { createContributionRegistries } = mods.contributions;

  const reg = new ContributionRegistry();
  const initialSnap = reg.getSnapshot();
  assert.equal(reg.getSnapshot(), initialSnap);
  assert.deepEqual(initialSnap, []);

  let changeCount = 0;
  const unsub = reg.onDidChange(() => {
    changeCount += 1;
  });

  const d1 = reg.register({ id: "b", order: 20 });
  const d2 = reg.register({ id: "a", order: 10 });
  const d3 = reg.register({ id: "c", order: 10 });

  assert.equal(changeCount, 3);
  assert.equal(reg.has("a"), true);
  assert.equal(reg.get("b")?.order, 20);
  assert.deepEqual(
    reg.list().map((x) => x.id),
    ["a", "c", "b"],
  );

  // Snapshot reference must remain strictly identical when no mutation occurred
  const snapAfterReg = reg.getSnapshot();
  assert.equal(reg.getSnapshot(), snapAfterReg);
  assert.notEqual(snapAfterReg, initialSnap);

  // Duplicate id must throw
  assert.throws(() => reg.register({ id: "a" }), /Duplicate contribution id/);

  // Hot-unload updates snapshot and fires change listener
  d2.dispose();
  assert.equal(changeCount, 4);
  assert.equal(reg.has("a"), false);
  assert.deepEqual(
    reg.list().map((x) => x.id),
    ["c", "b"],
  );
  assert.notEqual(reg.getSnapshot(), snapAfterReg);

  unsub.dispose();
  d1.dispose();
  d3.dispose();
  assert.equal(changeCount, 4);

  const registries = createContributionRegistries();
  assert.ok(registries.modes instanceof ContributionRegistry);
  assert.ok(registries.panels instanceof ContributionRegistry);
  assert.ok(registries.settingsTabs instanceof ContributionRegistry);
  assert.ok(registries.cardRenderers instanceof ContributionRegistry);
  assert.ok(registries.toolPresentations instanceof ContributionRegistry);
});

test("verify-arch-boundaries passes with 0 violations on real product/app/src-next", () => {
  const res = spawnSync(process.execPath, [GATE_SCRIPT], {
    cwd: APP_ROOT,
    encoding: "utf8",
  });
  assert.equal(res.status, 0, `Expected exit 0, got ${res.status}:\n${res.stderr}`);
  assert.match(res.stdout, /0 violations/);
});

function runGateOnFixture(files, maxLines = 1200) {
  const root = mkdtempSync(join(tmpdir(), "ol-arch-fixture-"));
  try {
    for (const [relPath, content] of Object.entries(files)) {
      const absPath = join(root, relPath);
      mkdirSync(dirname(absPath), { recursive: true });
      writeFileSync(absPath, content, "utf8");
    }
    return spawnSync(
      process.execPath,
      [GATE_SCRIPT, "--root", root, "--max-lines", String(maxLines)],
      { cwd: APP_ROOT, encoding: "utf8" },
    );
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
}

test("verify-arch-boundaries intercepts all 5 violation classes via AST", () => {
  // 1. NO_CIRCULAR_DEPENDENCY (+ verify comment/string literal does not false-positive)
  const circularRes = runGateOnFixture({
    "core/a.ts": `
      // import { x } from "./b";
      const fake = 'import { y } from "./b"';
      import { b } from "./b";
      export const a = b + fake.length;
    `,
    "core/b.ts": `
      import { a } from "./a";
      export const b = a;
    `,
  });
  assert.notEqual(circularRes.status, 0);
  assert.match(circularRes.stderr, /\[NO_CIRCULAR_DEPENDENCY\]/);
  assert.match(circularRes.stderr, /core\/a\.ts -> core\/b\.ts -> core\/a\.ts/);

  // 2. LAYER_DIRECTION
  const layerRes = runGateOnFixture({
    "core/service.ts": `export const svc = 1;\n`,
    "shared/bad.ts": `import { svc } from "../core/service";\nexport const bad = svc;\n`,
  });
  assert.notEqual(layerRes.status, 0);
  assert.match(layerRes.stderr, /\[LAYER_DIRECTION\]/);

  // 3. NO_CROSS_FEATURE_IMPORT
  const crossFeatureRes = runGateOnFixture({
    "features/editor/api.ts": `export const editorApi = 1;\n`,
    "features/chat/bad.ts": `import { editorApi } from "../editor/api";\nexport const x = editorApi;\n`,
  });
  assert.notEqual(crossFeatureRes.status, 0);
  assert.match(crossFeatureRes.stderr, /\[NO_CROSS_FEATURE_IMPORT\]/);

  // 4. TAURI_IMPORT_BOUNDARY (reject non-whitelisted, allow whitelisted)
  const tauriBadRes = runGateOnFixture({
    "features/chat/bad.ts": `import { invoke } from "@tauri-apps/api/core";\nexport { invoke };\n`,
  });
  assert.notEqual(tauriBadRes.status, 0);
  assert.match(tauriBadRes.stderr, /\[TAURI_IMPORT_BOUNDARY\]/);

  const tauriWhitelistRes = runGateOnFixture({
    "core/ipc/transport.ts": `import { invoke } from "@tauri-apps/api/core";\nexport { invoke };\n`,
    "core/ipc/invoke.ts": `import { invoke } from "@tauri-apps/api/core";\nexport { invoke };\n`,
    "app/windowLifecycle.ts": `import { getCurrentWindow } from "@tauri-apps/api/window";\nexport { getCurrentWindow };\n`,
  });
  assert.equal(tauriWhitelistRes.status, 0, tauriWhitelistRes.stderr);

  // 5. MAX_FILE_LINES (and *.generated.ts exemption)
  const tooLong = `${"export const x = 1;\n".repeat(1201)}`;
  const maxLinesRes = runGateOnFixture({
    "shared/too-long.ts": tooLong,
    "shared/ok.generated.ts": tooLong,
  });
  assert.notEqual(maxLinesRes.status, 0);
  assert.match(maxLinesRes.stderr, /\[MAX_FILE_LINES\]/);
  assert.match(maxLinesRes.stderr, /shared\/too-long\.ts/);
  assert.doesNotMatch(maxLinesRes.stderr, /ok\.generated\.ts/);
});

/**
 * M6/M7/M8 回归（审核 P3 盲区）：
 * - 模板字符串动态导入 import(`…`) 以前只认 StringLiteral 而漏判；
 * - 路径大小写 ../App/brand 在 macOS 不敏感文件系统上解析到 app/brand，但层判定按书写大小写直接放行；
 * - 变量/别名间接路径（const target=…; import(target)、wrapper 别名、globalThis 别名上的路径调用）以前不进入依赖图。
 * 每条都必须命中目标规则（LAYER_DIRECTION / TAURI_IMPORT_BOUNDARY），不是无关异常。
 */
test("verify-arch-boundaries catches template-string, case-variant, and variable/alias indirect module paths", () => {
  const base = {
    "app/brand.ts": `export const APP_VERSION = "1.2.0";\n`,
    "features/editor/api.ts": `export const editorApi = 1;\n`,
    "features/chat/ok.ts": `export const ok = 1;\n`,
  };

  const cases = [
    {
      name: "M6 template-string dynamic import core→app",
      files: {
        ...base,
        "core/security/bad.ts": "export const load = () => import(`../../app/brand`);\n",
      },
      pattern: /\[LAYER_DIRECTION\].*core\/security\/bad\.ts.*app\/brand\.ts/,
    },
    {
      name: "template interpolation with const specifier",
      files: {
        ...base,
        "core/security/bad.ts":
          'const name = "brand";\nexport const load = () => import(`../../app/${name}`);\n',
      },
      pattern: /\[LAYER_DIRECTION\].*core\/security\/bad\.ts.*app\/brand\.ts/,
    },
    {
      name: "partially-dynamic template keeps static directory prefix",
      files: {
        ...base,
        "core/security/bad.ts":
          "export const load = (name: string) => import(`../../app/${name}`);\n",
      },
      pattern: /\[LAYER_DIRECTION\].*core\/security\/bad\.ts.*app\//,
    },
    {
      name: "M7 case-variant path resolves to canonical app/brand.ts",
      files: {
        ...base,
        "core/security/bad.ts": 'import { APP_VERSION } from "../../App/brand";\nexport const v = APP_VERSION;\n',
      },
      pattern: /\[LAYER_DIRECTION\].*core\/security\/bad\.ts.*app\/brand\.ts/,
    },
    {
      name: "case-variant @/ alias resolves to canonical target layer",
      files: {
        ...base,
        "core/security/bad.ts": 'import { APP_VERSION } from "@/App/brand";\nexport const v = APP_VERSION;\n',
      },
      pattern: /\[LAYER_DIRECTION\].*core\/security\/bad\.ts.*app\/brand\.ts/,
    },
    {
      name: "case-variant cross-feature import resolves to canonical feature",
      files: {
        ...base,
        "features/chat/bad.ts": 'import { editorApi } from "../Editor/api";\nexport const v = editorApi;\n',
      },
      pattern: /\[NO_CROSS_FEATURE_IMPORT\].*features\/chat\/bad\.ts.*features\/editor\/api\.ts/,
    },
    {
      name: "template-string Tauri import still hits whitelist rule",
      files: {
        "features/chat/bad.ts": "export const load = () => import(`@tauri-apps/api/core`);\n",
      },
      pattern: /\[TAURI_IMPORT_BOUNDARY\].*features\/chat\/bad\.ts/,
    },
    {
      name: "M8 globalThis alias indirect path call",
      files: {
        ...base,
        "core/security/bad.ts":
          'const req = globalThis.__req;\nexport const load = () => req("../../app/brand");\n',
      },
      pattern: /\[LAYER_DIRECTION\].*core\/security\/bad\.ts.*app\/brand\.ts/,
    },
    {
      name: "alias chain to globalThis loader",
      files: {
        ...base,
        "core/security/bad.ts":
          'const req = (globalThis as any).__req;\nconst load = req;\nexport const run = () => load("../../app/brand");\n',
      },
      pattern: /\[LAYER_DIRECTION\].*core\/security\/bad\.ts.*app\/brand\.ts/,
    },
    {
      name: "variable module specifier",
      files: {
        ...base,
        "core/security/bad.ts":
          'const target = "../../app/brand";\nexport const load = () => import(target);\n',
      },
      pattern: /\[LAYER_DIRECTION\].*core\/security\/bad\.ts.*app\/brand\.ts/,
    },
    {
      name: "alias of dynamic-import wrapper",
      files: {
        ...base,
        "core/security/bad.ts":
          'const load = (p: string) => import(p);\nexport const run = () => load("../../app/brand");\n',
      },
      pattern: /\[LAYER_DIRECTION\].*core\/security\/bad\.ts.*app\/brand\.ts/,
    },
    {
      name: "alias of wrapper through second binding",
      files: {
        ...base,
        "core/security/bad.ts":
          'const load = (p: string) => import(p);\nconst load2 = load;\nexport const run = () => load2("../../app/brand");\n',
      },
      pattern: /\[LAYER_DIRECTION\].*core\/security\/bad\.ts.*app\/brand\.ts/,
    },
  ];

  for (const testCase of cases) {
    const res = runGateOnFixture(testCase.files);
    assert.notEqual(res.status, 0, `${testCase.name}: expected gate failure, got:\n${res.stdout}${res.stderr}`);
    assert.match(res.stderr, testCase.pattern, `${testCase.name}: wrong rule or target:\n${res.stderr}`);
  }
});

test("verify-arch-boundaries keeps indirect-path detection free of false positives", () => {
  const fixture = {
    "app/brand.ts": `export const APP_VERSION = "1.2.0";\n`,
    "core/helper.ts": `export const helper = 1;\n`,
    "features/chat/parts/a.ts": `export const part = 1;\n`,
    "core/ok.ts": [
      '// import("../../app/brand") in a comment must stay ignored',
      'export const text = "import(\\"../../app/brand\\")";',
      'export const ext = () => import("react");',
      'export const sameLayer = () => import(`./helper`);',
      'const label = "../../app/brand";',
      'export const unused = label.length;',
      'const log = console.log;',
      'log("../../app/brand");',
      'declare const obj: { load: (p: string) => void };',
      'const loader = obj.load;',
      'loader("../../app/brand");',
      'const req = globalThis.__req;',
      'export const plain = () => req("not-a-module");',
      'export const joined = ["..", "app"].join("/");',
    ].join("\n"),
    "features/chat/ok.ts": [
      'export const local = () => import(`./parts/${name}`);',
      'const name = "a";',
    ].join("\n"),
  };
  const res = runGateOnFixture(fixture);
  assert.equal(res.status, 0, `unexpected violations:\n${res.stdout}${res.stderr}`);
});
