import { readdirSync, readFileSync, statSync, existsSync } from "node:fs";
import { spawnSync } from "node:child_process";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const APP_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const DIST_NEXT_DIR = join(APP_ROOT, "dist-next");
const ASSETS_DIR = join(DIST_NEXT_DIR, "assets");

const skipBuild = process.argv.includes("--skip-build");

if (!skipBuild) {
  const res = spawnSync("npm", ["run", "build:next"], {
    cwd: APP_ROOT,
    stdio: "inherit",
    env: { ...process.env, OPENLUMIND_FRONTEND_TRACK: "next" },
  });
  if (res.status !== 0) {
    console.error("[verify-next-build] build:next failed");
    process.exit(res.status ?? 1);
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
