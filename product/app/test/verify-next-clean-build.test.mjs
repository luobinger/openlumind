/**
 * Standalone synthetic test suite for scripts/verify-next-clean-build.mjs.
 *
 * All fixtures, isolated HOME/TMPDIR, and work roots are created inside this
 * worktree's git-ignored directory (product/app/target/test-clean-build-verifier).
 * No network calls, no real user config, no real legacy assets, no package installs.
 */
import { describe, test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import {
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  symlinkSync,
  utimesSync,
  writeFileSync,
} from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const HERE = dirname(fileURLToPath(import.meta.url));
const APP_ROOT = resolve(HERE, "..");
const SCRIPT_PATH = join(APP_ROOT, "scripts/verify-next-clean-build.mjs");
const TEST_SCRATCH_BASE = join(APP_ROOT, "target/test-clean-build-verifier");

mkdirSync(TEST_SCRATCH_BASE, { recursive: true });

function withSandbox(fn) {
  const root = mkdtempSync(join(TEST_SCRATCH_BASE, "case-"));
  try {
    return fn(root);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
}

function initSyntheticRepo(root, options = {}) {
  const repo = join(root, "repo");
  const app = join(repo, "product/app");
  const srcNext = join(app, "src-next");
  const tauri = join(app, "src-tauri");
  const pub = join(app, "public");
  const deps = join(root, "offline-deps");
  const binDir = join(deps, ".bin");

  mkdirSync(srcNext, { recursive: true });
  mkdirSync(tauri, { recursive: true });
  mkdirSync(pub, { recursive: true });
  mkdirSync(binDir, { recursive: true });

  // Git repo with ignored build temp directory.
  writeFileSync(join(repo, ".gitignore"), "product/app/target/\nproduct/app/dist-next/\n");
  const gitInit = spawnSync("git", ["-C", repo, "init", "-q"], { encoding: "utf8" });
  assert.equal(gitInit.status, 0, gitInit.stderr);

  // Positive-allowlist minimal inputs.
  const buildScript = options.buildScript ?? "fake-builder";
  writeFileSync(
    join(app, "package.json"),
    JSON.stringify({ name: "synthetic-next", private: true, type: "module", scripts: { "build:next": buildScript } }, null, 2),
  );
  writeFileSync(
    join(app, "vite.next.config.ts"),
    'const outDir = new URL("./dist-next", import.meta.url);\nexport default { root: "./src-next", build: { outDir } };\n',
  );
  writeFileSync(join(app, "tsconfig.next.json"), JSON.stringify({ compilerOptions: { strict: true } }));
  writeFileSync(join(tauri, "tauri.conf.json"), JSON.stringify({ productName: "OpenLumind", plugins: { updater: { endpoints: [] } } }));
  writeFileSync(join(pub, "logo.png"), Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]));

  writeFileSync(
    join(srcNext, "index.html"),
    '<!doctype html><html><head><title>OpenLumind</title></head><body><div id="root"></div><script type="module" src="./main.tsx"></script></body></html>\n',
  );
  writeFileSync(
    join(srcNext, "main.tsx"),
    options.mainSource ?? 'export const appTitle = "OpenLumind";\n',
  );

  // Legacy / forbidden directories & developer secrets that must NEVER be copied.
  mkdirSync(join(app, "src"), { recursive: true });
  writeFileSync(join(app, "src/legacy.js"), "export const legacy = true;\n");
  mkdirSync(join(app, "dist/assets"), { recursive: true });
  writeFileSync(join(app, "dist/index.html"), "<html><title>Legacy</title></html>\n");
  mkdirSync(join(app, "dist-next/assets"), { recursive: true });
  writeFileSync(
    join(app, "dist-next/index.html"),
    '<!doctype html><html><head><title>OpenLumind</title></head><body><script type="module" src="./assets/main-stale.js"></script></body></html>\n',
  );
  writeFileSync(join(app, "dist-next/assets/main-stale.js"), "console.log('preexisting-source-dist');\n");
  mkdirSync(join(repo, "product/release/frontend/ui/icons3d"), { recursive: true });
  writeFileSync(join(repo, "product/release/frontend/legacy.webp"), "fake-webp");
  writeFileSync(join(repo, "product/release/frontend/ui/icons3d/globe.webp"), "fake-icon");
  writeFileSync(join(app, ".env"), "VITE_SECRET=must-not-enter-staging\n");

  // Fake offline node_modules with a cache dir that must be skipped.
  mkdirSync(join(deps, ".vite"), { recursive: true });
  writeFileSync(join(deps, ".vite/stale-cache.json"), "{}\n");
  mkdirSync(join(deps, "tiny-pkg"), { recursive: true });
  writeFileSync(join(deps, "tiny-pkg/index.js"), "export default 42;\n");

  const builderBin = join(binDir, "fake-builder");
  const defaultBuilderCode = options.builderCode ?? `#!/usr/bin/env node
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";

const cwd = process.cwd();
const out = join(cwd, "dist-next");
const assets = join(out, "assets");
mkdirSync(assets, { recursive: true });
writeFileSync(
  join(out, "index.html"),
  '<!doctype html><html><head><title>OpenLumind</title><link rel="stylesheet" href="./assets/style-1.css"></head><body><script type="module" src="./assets/main-1.js"></script></body></html>\\n',
);
writeFileSync(join(assets, "logo-1.png"), "png-bytes");
writeFileSync(join(assets, "style-1.css"), ".logo { background: url(./logo-1.png); }\\n");
writeFileSync(join(assets, "main-1.js"), "console.log('OpenLumind Next');\\n");
writeFileSync(
  join(process.env.TMPDIR, "env-probe.json"),
  JSON.stringify({
    home: process.env.HOME,
    tmpdir: process.env.TMPDIR,
    leakedSecret: process.env.FAKE_CALLER_SECRET ?? null,
    viteSecret: process.env.VITE_SECRET ?? null,
  }) + "\\n",
);
`;
  writeFileSync(builderBin, defaultBuilderCode);
  chmodSync(builderBin, 0o755);

  return { repo, app, srcNext, tauri, pub, deps };
}

function runVerifier(args, extraEnv = {}) {
  const res = spawnSync(process.execPath, [SCRIPT_PATH, ...args], {
    encoding: "utf8",
    env: {
      ...process.env,
      ...extraEnv,
    },
  });
  let json = null;
  if (args.includes("--json")) {
    json = JSON.parse(res.stdout);
  }
  return { ...res, json };
}

describe("verify-next-clean-build", () => {
  test("passes on self-contained Next synthetic repo and excludes legacy inputs, caches, and caller secrets", () => {
    withSandbox((root) => {
      const fx = initSyntheticRepo(root);
      const res = runVerifier(
        ["--repo-root", fx.repo, "--deps-dir", fx.deps, "--json"],
        { FAKE_CALLER_SECRET: "super-secret-value", VITE_SECRET: "host-vite-secret" },
      );

      assert.equal(res.status, 0, res.stderr + res.stdout);
      assert.equal(res.json.ok, true);
      assert.equal(res.json.stage, "done");
      assert.equal(res.json.output.verified, true);
      assert.deepEqual(res.json.output.entryScripts, ["assets/main-1.js"]);
      assert.ok(res.json.output.referencedAssets.includes("assets/style-1.css"));
      assert.ok(res.json.output.referencedAssets.includes("assets/logo-1.png"));
      assert.equal(res.json.sourceArtifactsUntouched.distNext, true);
      assert.equal(res.json.sourceArtifactsUntouched.dist, true);
      assert.equal(res.json.sourceArtifactsUntouched.depsDir, true);

      const stagedApp = res.json.stagedApp;
      const runDir = res.json.runDir;
      assert.equal(existsSync(join(stagedApp, "src")), false, "legacy src must not be staged");
      assert.equal(existsSync(join(stagedApp, "dist")), false, "legacy dist must not be staged");
      assert.equal(existsSync(join(stagedApp, ".env")), false, "developer .env must not be staged");
      assert.equal(existsSync(join(runDir, "workspace/product/release")), false, "release dir must not be staged");
      assert.equal(existsSync(join(stagedApp, "node_modules/.vite")), false, "stale .vite cache must be skipped");
      assert.equal(existsSync(join(runDir, "report.json")), true, "report.json must be written");

      const envProbe = JSON.parse(readFileSync(join(runDir, "tmp/env-probe.json"), "utf8"));
      assert.equal(envProbe.home, join(runDir, "home"));
      assert.equal(envProbe.tmpdir, join(runDir, "tmp"));
      assert.equal(envProbe.leakedSecret, null);
      assert.equal(envProbe.viteSecret, null);
    });
  });

  test("fails clearly when a required allowlisted input is missing", () => {
    withSandbox((root) => {
      const fx = initSyntheticRepo(root);
      rmSync(join(fx.pub, "logo.png"));

      const res = runVerifier(["--repo-root", fx.repo, "--deps-dir", fx.deps, "--json"]);
      assert.equal(res.status, 1);
      assert.equal(res.json.ok, false);
      assert.equal(res.json.build.attempted, false);
      assert.ok(res.json.failures.some((f) => f.code === "missing_required_input" && f.message.includes("product/app/public/logo.png")));
    });
  });

  test("fails clearly when offline deps dir is missing", () => {
    withSandbox((root) => {
      const fx = initSyntheticRepo(root);
      const missingDeps = join(root, "does-not-exist");

      const res = runVerifier(["--repo-root", fx.repo, "--deps-dir", missingDeps, "--json"]);
      assert.equal(res.status, 1);
      assert.equal(res.json.build.attempted, false);
      assert.ok(res.json.failures.some((f) => f.code === "missing_deps_dir"));
    });
  });

  test("rejects work root outside worktree or inside non-ignored path", () => {
    withSandbox((root) => {
      const fx = initSyntheticRepo(root);

      const outsideWorkRoot = join(root, "outside-work");
      const outRes = runVerifier(["--repo-root", fx.repo, "--work-root", outsideWorkRoot, "--deps-dir", fx.deps, "--json"]);
      assert.equal(outRes.status, 1);
      assert.ok(outRes.json.failures.some((f) => f.code === "work_root_outside_repo"));

      const unignoredWorkRoot = join(fx.srcNext, "unignored-tmp");
      const unigRes = runVerifier(["--repo-root", fx.repo, "--work-root", unignoredWorkRoot, "--deps-dir", fx.deps, "--json"]);
      assert.equal(unigRes.status, 1);
      assert.ok(unigRes.json.failures.some((f) => f.code === "work_root_not_ignored"));
    });
  });

  test("fails on cross-directory legacy references including silent import.meta.glob and product/app/src", () => {
    withSandbox((root) => {
      const fx = initSyntheticRepo(root, {
        mainSource: [
          'import legacyImg from "../../../release/frontend/legacy.webp";',
          'const icons = import.meta.glob("../../../release/frontend/ui/icons3d/*.webp", { eager: true });',
          'import oldMod from "../src/legacy.js";',
          'export const refs = { legacyImg, icons, oldMod };',
          "",
        ].join("\n"),
      });

      // Even though fake-builder exits 0 and emits valid files, reference checks must catch all 3.
      const res = runVerifier(["--repo-root", fx.repo, "--deps-dir", fx.deps, "--json"]);
      assert.equal(res.status, 1);
      assert.equal(res.json.ok, false);
      const codes = res.json.failures.map((f) => f.code);
      assert.ok(codes.includes("outside_app_root_reference"), `expected outside_app_root_reference, got ${codes}`);
      assert.ok(codes.includes("legacy_dir_reference"), `expected legacy_dir_reference, got ${codes}`);
      assert.ok(res.json.failures.some((f) => f.message.includes("legacy.webp")));
      assert.ok(res.json.failures.some((f) => f.message.includes("icons3d/*.webp")));
      assert.ok(res.json.failures.some((f) => f.message.includes("../src/legacy.js")));
    });
  });

  test("rejects symlink escapes in source, deps dir, work root, and workspace-escaping relative imports", () => {
    // 1) Symlink inside src-next pointing to legacy dir
    withSandbox((root) => {
      const fx = initSyntheticRepo(root);
      symlinkSync(join(fx.repo, "product/release/frontend/legacy.webp"), join(fx.srcNext, "sneaky.webp"));

      const res = runVerifier(["--repo-root", fx.repo, "--deps-dir", fx.deps, "--json"]);
      assert.equal(res.status, 1);
      assert.equal(res.json.build.attempted, false);
      assert.ok(res.json.failures.some((f) => f.code === "symlink_in_source" && f.message.includes("sneaky.webp")));
    });

    // 2) Symlink inside deps dir escaping deps root
    withSandbox((root) => {
      const fx = initSyntheticRepo(root);
      symlinkSync(join(fx.repo, "product/release/frontend/legacy.webp"), join(fx.deps, "evil-link"));

      const res = runVerifier(["--repo-root", fx.repo, "--deps-dir", fx.deps, "--json"]);
      assert.equal(res.status, 1);
      assert.equal(res.json.build.attempted, false);
      assert.ok(res.json.failures.some((f) => f.code === "deps_symlink_escape" && f.message.includes("evil-link")));
    });

    // 3) Symlink segment in work root
    withSandbox((root) => {
      const fx = initSyntheticRepo(root);
      const targetDir = join(fx.app, "target");
      const realOutside = join(root, "real-outside");
      mkdirSync(targetDir, { recursive: true });
      mkdirSync(realOutside, { recursive: true });
      symlinkSync(realOutside, join(targetDir, "linked-work"));

      const res = runVerifier([
        "--repo-root", fx.repo,
        "--work-root", join(targetDir, "linked-work/sub"),
        "--deps-dir", fx.deps,
        "--json",
      ]);
      assert.equal(res.status, 1);
      assert.ok(res.json.failures.some((f) => f.code === "symlink_escape"));
    });

    // 4) Deep relative import climbing out of staged workspace back toward source worktree
    withSandbox((root) => {
      const fx = initSyntheticRepo(root, {
        mainSource: 'import escaped from "../../../../../../../../../product/release/frontend/legacy.webp";\nexport { escaped };\n',
      });

      const res = runVerifier(["--repo-root", fx.repo, "--deps-dir", fx.deps, "--json"]);
      assert.equal(res.status, 1);
      assert.equal(res.json.build.attempted, false);
      assert.ok(res.json.failures.some((f) => f.code === "source_repo_readback"));
    });
  });

  test("fails cleanly when build:next exits non-zero or emits INEFFECTIVE_DYNAMIC_IMPORT", () => {
    withSandbox((root) => {
      const fx = initSyntheticRepo(root, {
        builderCode: `#!/usr/bin/env node
console.error("error during build:");
console.error("Build failed with 1 error:");
console.error("\\x1b[31m[UNRESOLVED_IMPORT] \\x1b[0mCould not resolve '../../../release/frontend/missing.webp' in src-next/app/Demo.tsx");
process.exit(2);
`,
      });

      const res = runVerifier(["--repo-root", fx.repo, "--deps-dir", fx.deps, "--json"]);
      assert.equal(res.status, 1);
      assert.equal(res.json.build.attempted, true);
      assert.equal(res.json.build.exitCode, 2);
      assert.ok(res.json.failures.some((f) => f.code === "build_failed" && f.message.includes("UNRESOLVED_IMPORT")));
      assert.equal(existsSync(res.json.build.stderrLog), true);
    });

    withSandbox((root) => {
      const fx = initSyntheticRepo(root, {
        builderCode: `#!/usr/bin/env node
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
console.warn("INEFFECTIVE_DYNAMIC_IMPORT: panel.tsx is statically imported");
const assets = join(process.cwd(), "dist-next/assets");
mkdirSync(assets, { recursive: true });
writeFileSync(join(process.cwd(), "dist-next/index.html"), '<!doctype html><html><head><title>OpenLumind</title></head><body><script type="module" src="./assets/main-1.js"></script></body></html>');
writeFileSync(join(assets, "main-1.js"), "console.log('ok');");
`,
      });

      const res = runVerifier(["--repo-root", fx.repo, "--deps-dir", fx.deps, "--json"]);
      assert.equal(res.status, 1);
      assert.ok(res.json.failures.some((f) => f.code === "ineffective_dynamic_import"));
    });
  });

  test("rejects stale, empty, missing-asset, and legacy-referencing build outputs", () => {
    // A) Pre-existing valid dist-next in source repo must not fool verifier when build writes nothing.
    withSandbox((root) => {
      const fx = initSyntheticRepo(root, {
        builderCode: "#!/usr/bin/env node\nprocess.exit(0);\n",
      });

      const res = runVerifier(["--repo-root", fx.repo, "--deps-dir", fx.deps, "--json"]);
      assert.equal(res.status, 1);
      assert.ok(res.json.failures.some((f) => f.code === "missing_dist_next"));
      assert.equal(res.json.sourceArtifactsUntouched.distNext, true);
    });

    // B) Backdated stale output written by build:next must fail freshness check.
    withSandbox((root) => {
      const fx = initSyntheticRepo(root, {
        builderCode: `#!/usr/bin/env node
import { mkdirSync, utimesSync, writeFileSync } from "node:fs";
import { join } from "node:path";
const out = join(process.cwd(), "dist-next");
const assets = join(out, "assets");
mkdirSync(assets, { recursive: true });
const html = join(out, "index.html");
const js = join(assets, "main-old.js");
writeFileSync(html, '<!doctype html><html><head><title>OpenLumind</title></head><body><script type="module" src="./assets/main-old.js"></script></body></html>');
writeFileSync(js, "console.log('stale');");
const past = new Date(Date.now() - 3600_000);
utimesSync(html, past, past);
utimesSync(js, past, past);
`,
      });

      const res = runVerifier(["--repo-root", fx.repo, "--deps-dir", fx.deps, "--json"]);
      assert.equal(res.status, 1);
      assert.ok(res.json.failures.some((f) => f.code === "stale_output"));
    });

    // C) Missing asset referenced by index.html must fail.
    withSandbox((root) => {
      const fx = initSyntheticRepo(root, {
        builderCode: `#!/usr/bin/env node
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
const out = join(process.cwd(), "dist-next");
const assets = join(out, "assets");
mkdirSync(assets, { recursive: true });
writeFileSync(join(out, "index.html"), '<!doctype html><html><head><title>OpenLumind</title></head><body><script type="module" src="./assets/missing.js"></script></body></html>');
writeFileSync(join(assets, "other.js"), "console.log('other');");
`,
      });

      const res = runVerifier(["--repo-root", fx.repo, "--deps-dir", fx.deps, "--json"]);
      assert.equal(res.status, 1);
      assert.ok(res.json.failures.some((f) => f.code === "missing_output_asset"));
    });

    // D) Emitted JS leaking legacy release/frontend/ path must fail.
    withSandbox((root) => {
      const fx = initSyntheticRepo(root, {
        builderCode: `#!/usr/bin/env node
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
const out = join(process.cwd(), "dist-next");
const assets = join(out, "assets");
mkdirSync(assets, { recursive: true });
writeFileSync(join(out, "index.html"), '<!doctype html><html><head><title>OpenLumind</title></head><body><script type="module" src="./assets/main-1.js"></script></body></html>');
writeFileSync(join(assets, "main-1.js"), 'export const bad = "product/release/frontend/legacy.webp";');
`,
      });

      const res = runVerifier(["--repo-root", fx.repo, "--deps-dir", fx.deps, "--json"]);
      assert.equal(res.status, 1);
      assert.ok(res.json.failures.some((f) => f.code === "output_references_legacy_release"));
    });

    // E) Emitted JS leaking absolute source worktree path must fail.
    withSandbox((root) => {
      const fx = initSyntheticRepo(root, {
        builderCode: `#!/usr/bin/env node
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
const out = join(process.cwd(), "dist-next");
const assets = join(out, "assets");
mkdirSync(assets, { recursive: true });
writeFileSync(join(out, "index.html"), '<!doctype html><html><head><title>OpenLumind</title></head><body><script type="module" src="./assets/main-1.js"></script></body></html>');
writeFileSync(join(assets, "main-1.js"), 'export const leaked = ' + JSON.stringify(${JSON.stringify(join(root, "repo"))}) + ';');
`,
      });

      const res = runVerifier(["--repo-root", fx.repo, "--deps-dir", fx.deps, "--json"]);
      assert.equal(res.status, 1);
      assert.ok(res.json.failures.some((f) => f.code === "output_leaks_source_path"));
    });
  });
});
