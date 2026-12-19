import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { register } from "tsx/esm/api";

register();
const { UI_ZOOM_STORAGE_KEY, syncInitialUiZoom } = await import(
  "../src-next/app/firstFrame.ts"
);

const APP_ROOT = new URL("../", import.meta.url);
const REPO_ROOT = new URL("../../../", import.meta.url);

function readAppFile(relPath) {
  return readFileSync(new URL(relPath, APP_ROOT), "utf8");
}

test("tsconfig.next.json enforces TypeScript 6 strictness and @/* alias", () => {
  const tsconfig = JSON.parse(readAppFile("tsconfig.next.json"));
  const opts = tsconfig.compilerOptions;
  assert.equal(opts.strict, true);
  assert.equal(opts.noUncheckedIndexedAccess, true);
  assert.equal(opts.exactOptionalPropertyTypes, false);
  assert.equal(opts.jsx, "react-jsx");
  assert.equal(opts.moduleResolution, "bundler");
  assert.equal(opts.target, "ES2022");
  assert.equal(opts.noEmit, true);
  assert.deepEqual(opts.paths?.["@/*"], ["./src-next/*"]);
  assert.ok(tsconfig.include.includes("src-next/**/*"));
  assert.ok(tsconfig.include.includes("vite.next.config.ts"));
});

test("package.json exposes :next scripts without altering default scripts", () => {
  const pkg = JSON.parse(readAppFile("package.json"));
  assert.equal(pkg.scripts.dev, "vite");
  assert.equal(pkg.scripts.build, "vite build");
  assert.equal(pkg.scripts.test, "node scripts/run-tests.mjs");
  assert.equal(pkg.scripts["dev:next"], "OPENLUMIND_FRONTEND_TRACK=next vite --config vite.next.config.ts");
  assert.equal(pkg.scripts["build:next"], "OPENLUMIND_FRONTEND_TRACK=next vite build --config vite.next.config.ts");
  assert.equal(pkg.scripts["preview:next"], "OPENLUMIND_FRONTEND_TRACK=next vite preview --config vite.next.config.ts");
  assert.equal(pkg.scripts["typecheck:next"], "tsc --project tsconfig.next.json --noEmit");
});

test("vite.next.config.ts configures src-next track, chunking, and dynamicImportGuard without obfuscation", () => {
  const viteNext = readAppFile("vite.next.config.ts");
  assert.match(viteNext, /@vitejs\/plugin-react/);
  assert.match(viteNext, /@tailwindcss\/vite/);
  assert.match(viteNext, /dist-next/);
  assert.match(viteNext, /base:\s*["']\.\/["']/);
  assert.match(viteNext, /vendor-terminal/);
  assert.match(viteNext, /vendor-3d/);
  assert.match(viteNext, /dynamicImportGuard/);
  assert.doesNotMatch(viteNext, /javascript-obfuscator|obfuscateAppChunks/);
});

test(".gitignore ignores dist-next/", () => {
  const rootIgnore = readFileSync(new URL(".gitignore", REPO_ROOT), "utf8");
  const appIgnore = readAppFile(".gitignore");
  assert.match(rootIgnore, /^product\/app\/dist-next\/$/m);
  assert.match(appIgnore, /^dist-next\/$/m);
});

test("src-next skeleton preserves clean entry, brand contract, and first-frame hook order", () => {
  const html = readAppFile("src-next/index.html");
  assert.match(html, /<title>OpenLumind<\/title>/);
  assert.doesNotMatch(html, /ol_bootstrap|ol-theme\.css/);

  const brand = readAppFile("src-next/app/brand.ts");
  assert.match(brand, /BRAND_NAME\s*=\s*["']OpenLumind["']/);
  assert.match(brand, /__APP_VERSION__/);

  const mainTsx = readAppFile("src-next/main.tsx");
  assert.doesNotMatch(mainTsx, /src\/main\.js|\.\.?\/main\.js/);
  assert.match(mainTsx, /syncInitialUiZoom/);
  assert.match(mainTsx, /flushSync/);
  // initLocale is synchronous first-frame hydration (not awaited); NLS must be awaited before render.
  assert.match(mainTsx, /initLocale\(\)/);
  assert.doesNotMatch(mainTsx, /await\s+initLocale\(/);
  assert.match(mainTsx, /await loadMonacoNls\(\)/);

  const zoomIdx = mainTsx.indexOf("syncInitialUiZoom");
  const localeIdx = mainTsx.indexOf("initLocale()");
  const nlsIdx = mainTsx.indexOf("await loadMonacoNls()");
  const flushIdx = mainTsx.indexOf("flushSync(");
  assert.ok(zoomIdx !== -1 && flushIdx !== -1 && zoomIdx < flushIdx,
    "syncInitialUiZoom must execute before flushSync");
  assert.ok(localeIdx > zoomIdx && localeIdx < flushIdx,
    "initLocale must run synchronously before flushSync (html lang + first-frame locale)");
  assert.ok(nlsIdx > 0 && nlsIdx < flushIdx,
    "loadMonacoNls must finish before flushSync/render");

  for (const dir of ["ipc", "gateway", "storage", "security"]) {
    assert.ok(existsSync(new URL(`src-next/core/${dir}/index.ts`, APP_ROOT)),
      `missing src-next/core/${dir}/index.ts`);
  }
});

test("syncInitialUiZoom handles valid, invalid, and missing michael-ide.ui-zoom values", () => {
  const makeTarget = () => {
    const props = new Map();
    return {
      props,
      style: {
        zoom: "stale",
        setProperty(name, value) {
          props.set(name, value);
        },
      },
    };
  };

  // Valid zoom (e.g. 1.25)
  const validTarget = makeTarget();
  const validStorage = { getItem: (k) => (k === UI_ZOOM_STORAGE_KEY ? "1.25" : null) };
  assert.equal(syncInitialUiZoom(validStorage, validTarget), 1.25);
  assert.equal(validTarget.style.zoom, "1.25");
  assert.equal(validTarget.props.get("--ui-zoom"), "1.25");

  // Invalid zoom (out of range or non-numeric) falls back to 1
  for (const bad of ["abc", "0.2", "3.5", "NaN", "-1"]) {
    const target = makeTarget();
    const storage = { getItem: () => bad };
    assert.equal(syncInitialUiZoom(storage, target), 1);
    assert.equal(target.style.zoom, "");
    assert.equal(target.props.get("--ui-zoom"), "1");
  }

  // Missing zoom falls back to 1
  const missingTarget = makeTarget();
  assert.equal(syncInitialUiZoom({ getItem: () => null }, missingTarget), 1);
  assert.equal(missingTarget.style.zoom, "");
  assert.equal(missingTarget.props.get("--ui-zoom"), "1");
});

test("default desktop release track points to dist-next/ and legacy prepare_dist.sh is archived", () => {
  const tauriConf = JSON.parse(readAppFile("src-tauri/tauri.conf.json"));
  assert.equal(tauriConf.build?.frontendDist, "../dist-next");
  const hook = tauriConf.build?.beforeBuildCommand ?? "";
  assert.match(hook, /next_acceptance_gate\.sh/, "默认正式 Tauri 构建必须先经过验收门禁");
  assert.match(hook, /&&\s*npm run build:next\s*$/, "门禁放行后仍构建 dist-next");
  assert.ok(hook.indexOf("next_acceptance_gate.sh") < hook.indexOf("npm run build:next"));
  assert.ok(existsSync(new URL("dist-next/index.html", APP_ROOT)), "dist-next/index.html must be built");

  const archivedPrepare = readFileSync(
    new URL("design/archive/legacy-frontend-patch/prepare_dist.sh", REPO_ROOT),
    "utf8",
  );
  assert.match(archivedPrepare, /frontend-baseline\.zip/);
  assert.ok(
    existsSync(new URL("design/archive/legacy-frontend-patch/frontend-baseline.zip", REPO_ROOT)),
    "archived frontend-baseline.zip missing",
  );
});
