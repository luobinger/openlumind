import { readdirSync, readFileSync, statSync, existsSync } from "node:fs";
import { spawnSync } from "node:child_process";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const APP_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const DIST_NEXT_DIR = join(APP_ROOT, "dist-next");
const ASSETS_DIR = join(DIST_NEXT_DIR, "assets");

const skipBuild = process.argv.includes("--skip-build");

if (!skipBuild) {
  // Capture output so warnings are auditable instead of scrolling past: an
  // INEFFECTIVE_DYNAMIC_IMPORT warning means a lazy module was also reachable
  // statically and stayed in the entry chunk (the 2026-12 P2-6 regression).
  const res = spawnSync("npm", ["run", "build:next"], {
    cwd: APP_ROOT,
    encoding: "utf8",
    maxBuffer: 64 * 1024 * 1024,
    env: { ...process.env, OPENLUMIND_FRONTEND_TRACK: "next" },
  });
  if (res.stdout) process.stdout.write(res.stdout);
  if (res.stderr) process.stderr.write(res.stderr);
  if (res.status !== 0) {
    console.error("[verify-next-build] build:next failed");
    process.exit(res.status ?? 1);
  }
  const buildOutput = `${res.stdout ?? ""}\n${res.stderr ?? ""}`;
  if (buildOutput.includes("INEFFECTIVE_DYNAMIC_IMPORT")) {
    fail(
      "build emitted INEFFECTIVE_DYNAMIC_IMPORT — a lazily loaded module is also statically imported and was not split out of the entry chunk",
    );
  }
}

function fail(msg) {
  console.error(`[verify-next-build] FAIL: ${msg}`);
  process.exit(1);
}

if (!existsSync(DIST_NEXT_DIR)) {
  fail(`missing dist-next directory at ${DIST_NEXT_DIR}`);
}

const indexPath = join(DIST_NEXT_DIR, "index.html");
if (!existsSync(indexPath)) {
  fail("missing dist-next/index.html");
}

const indexHtml = readFileSync(indexPath, "utf8");
if (!/<title>OpenLumind<\/title>/.test(indexHtml)) {
  fail("dist-next/index.html missing <title>OpenLumind</title>");
}
if (/ol_bootstrap|ol-theme\.css|_0x[0-9a-f]{4,}/.test(indexHtml)) {
  fail("dist-next/index.html contains legacy patch/obfuscator residue");
}
if (/modulepreload[^>]+(?:editor\.api|monaco|vendor-terminal|vendor-3d)/.test(indexHtml)) {
  fail("dist-next/index.html preloads heavy lazy chunk on cold start");
}

// Panels and settings tabs load via React.lazy / contribution loadComponent on
// first open; each must stay an independent chunk and must never be preloaded
// from index.html.
const LAZY_CHUNK_NAMES = [
  "GitPanel",
  "EmbeddedBrowserPanel",
  "WorkflowPanel",
  "ReaPanel",
  "ModelDialog",
  "GeneralTab",
  "AppearanceTab",
  "EditorTab",
  "ShortcutsTab",
  "AgentTab",
  "SecurityTab",
  "ComputerTab",
  "RoutingTab",
  "ExtensionsTab",
  "OfficeTab",
  "LabsTab",
  "AboutTab",
  "InjectedSettingsTab",
];
const lazyPreloadRe = new RegExp(
  `modulepreload[^>]+(?:${LAZY_CHUNK_NAMES.join("|")})-[A-Za-z0-9_-]+\\.js`,
);
if (lazyPreloadRe.test(indexHtml)) {
  fail("dist-next/index.html preloads a lazy panel/settings-tab chunk on cold start");
}

if (!existsSync(ASSETS_DIR)) {
  fail("missing dist-next/assets directory");
}

const assetFiles = readdirSync(ASSETS_DIR);
const jsChunks = assetFiles.filter((f) => f.endsWith(".js"));

const mainChunk = jsChunks.find((f) => /^main-.*\.js$/.test(f));
if (!mainChunk) {
  fail("missing entry chunk main-*.js in dist-next/assets");
}

const mainCode = readFileSync(join(ASSETS_DIR, mainChunk), "utf8");
if (/_0x[0-9a-f]{4,}/.test(mainCode)) {
  fail(`${mainChunk} appears obfuscated (_0x markers found)`);
}

// Strip comments (`//#region ...`, `/* ... */`, `// ...`) before scanning for
// leaked runtime code so JSDoc or Vite region headers don't trigger false positives.
const mainRuntimeCode = mainCode
  .replace(/\/\*[\s\S]*?\*\//g, "")
  .replace(/\/\/[^\n]*/g, "");

// Ensure heavy libraries are not bundled into the entry chunk.
const forbiddenInMain = [
  { label: "monaco-editor", pattern: /StandaloneServices|TextModel|registerEditorOpener|vs\/editor\/common/ },
  { label: "@xterm/xterm", pattern: /xterm-screen|Terminal\.prototype|BufferSet/ },
  { label: "three/globe.gl", pattern: /WebGLRenderer|GlobeGeometry|PerspectiveCamera/ },
];
for (const check of forbiddenInMain) {
  if (check.pattern.test(mainRuntimeCode)) {
    fail(`${mainChunk} contains ${check.label} code — heavy runtime leaked into entry chunk`);
  }
}

// Verify heavy chunks and all 5 Monaco workers were emitted independently.
const requiredChunks = [
  { label: "vendor", pattern: /^vendor-(?!terminal-|3d-)[A-Za-z0-9_-]+\.js$/ },
  { label: "vendor-terminal", pattern: /^vendor-terminal-[A-Za-z0-9_-]+\.js$/ },
  { label: "vendor-3d", pattern: /^vendor-3d-[A-Za-z0-9_-]+\.js$/ },
  { label: "monaco-core", pattern: /^(?:monaco|editor\.api\d*)-[A-Za-z0-9_-]+\.js$/ },
  { label: "monaco-editor.worker", pattern: /^editor\.worker-[A-Za-z0-9_-]+\.js$/ },
  { label: "monaco-json.worker", pattern: /^json\.worker-[A-Za-z0-9_-]+\.js$/ },
  { label: "monaco-css.worker", pattern: /^css\.worker-[A-Za-z0-9_-]+\.js$/ },
  { label: "monaco-html.worker", pattern: /^html\.worker-[A-Za-z0-9_-]+\.js$/ },
  { label: "monaco-ts.worker", pattern: /^ts\.worker-[A-Za-z0-9_-]+\.js$/ },
];

const missingLazyChunks = LAZY_CHUNK_NAMES.filter(
  (name) => !jsChunks.some((file) => new RegExp(`^${name}-[A-Za-z0-9_-]+\\.js$`).test(file)),
);
if (missingLazyChunks.length > 0) {
  fail(
    `expected independent lazy chunk(s) were not emitted: ${missingLazyChunks.join(", ")}`,
  );
}

const summary = [];
const mainBytes = statSync(join(ASSETS_DIR, mainChunk)).size;
summary.push({ role: "entry (main)", file: mainChunk, bytes: mainBytes });

for (const req of requiredChunks) {
  const matched = jsChunks.find((f) => req.pattern.test(f));
  if (!matched) {
    fail(`expected independent chunk for ${req.label} (${req.pattern}) was not emitted`);
  }
  summary.push({
    role: req.label,
    file: matched,
    bytes: statSync(join(ASSETS_DIR, matched)).size,
  });
}

console.log("[verify-next-build] OK — chunk isolation and worker splitting verified:");
for (const row of summary) {
  const kb = (row.bytes / 1024).toFixed(2);
  console.log(`  ${row.role.padEnd(22)} ${row.file.padEnd(36)} ${kb.padStart(10)} kB`);
}
