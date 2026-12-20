// 守卫：隔离 HOME 下仍能经由 PATH / NODE_PATH / 显式环境变量解析离线 playwright-core 与独立 Chromium；
// 显式指定了无效覆盖值时必须失败而不是静默回落到别的安装。
import assert from "node:assert/strict";
import { mkdtempSync, mkdirSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { findChromiumExecutable, loadPlaywright } from "./helpers/browser.mjs";

const ENV_KEYS = [
  "OPENLUMIND_PLAYWRIGHT_CORE",
  "OPENLUMIND_TEST_CHROMIUM",
  "PLAYWRIGHT_BROWSERS_PATH",
  "NODE_PATH",
  "npm_config_prefix",
  "NPM_CONFIG_PREFIX",
  "XDG_CACHE_HOME",
  "HOME",
  "PATH",
];

function withEnv(overrides, fn) {
  const saved = new Map(ENV_KEYS.map((k) => [k, process.env[k]]));
  for (const k of ENV_KEYS) {
    if (Object.hasOwn(overrides, k)) {
      const v = overrides[k];
      if (v === undefined) delete process.env[k];
      else process.env[k] = v;
    }
  }
  const restore = () => {
    for (const [k, v] of saved) {
      if (v === undefined) delete process.env[k];
      else process.env[k] = v;
    }
  };
  let result;
  try {
    result = fn();
  } catch (err) {
    restore();
    throw err;
  }
  if (result && typeof result.finally === "function") return result.finally(restore);
  restore();
  return result;
}

function makeFakePw(dir, tag) {
  mkdirSync(dir, { recursive: true });
  const file = join(dir, "index.mjs");
  writeFileSync(file, `export const chromium = { launch() { return "${tag}"; } };\n`);
  return file;
}

function withTemp(fn) {
  const root = mkdtempSync(join(tmpdir(), "ol-browser-helper-"));
  const cleanup = () => rmSync(root, { recursive: true, force: true });
  let result;
  try {
    result = fn(root);
  } catch (err) {
    cleanup();
    throw err;
  }
  if (result && typeof result.finally === "function") return result.finally(cleanup);
  cleanup();
  return result;
}

test("browser helper: OPENLUMIND_PLAYWRIGHT_CORE accepts package dir and fails closed on invalid override", () =>
  withTemp(async (root) => {
    const pkgDir = join(root, "pw-pkg");
    makeFakePw(pkgDir, "explicit-dir");
    const home = join(root, "home");
    mkdirSync(home, { recursive: true });
    const mod = await withEnv({ HOME: home, PATH: "", OPENLUMIND_PLAYWRIGHT_CORE: pkgDir }, () => loadPlaywright());
    assert.equal(mod?.chromium?.launch(), "explicit-dir");

    const missing = await withEnv(
      { HOME: home, PATH: "", OPENLUMIND_PLAYWRIGHT_CORE: join(root, "missing") },
      () => loadPlaywright(),
    );
    assert.equal(missing, null);
  }));

test("browser helper: resolves playwright-cli symlink from PATH and NODE_PATH under isolated HOME", () =>
  withTemp(async (root) => {
    const home = join(root, "home");
    const prefix = join(root, "prefix");
    const binDir = join(prefix, "bin");
    const cliDir = join(prefix, "lib", "node_modules", "@playwright", "cli");
    mkdirSync(home, { recursive: true });
    mkdirSync(binDir, { recursive: true });
    mkdirSync(cliDir, { recursive: true });
    const cliEntry = join(cliDir, "playwright-cli.js");
    writeFileSync(cliEntry, "// fixture\n");
    makeFakePw(join(cliDir, "node_modules", "playwright-core"), "via-path");
    symlinkSync(cliEntry, join(binDir, "playwright-cli"));

    const viaPath = await withEnv(
      {
        HOME: home,
        PATH: binDir,
        OPENLUMIND_PLAYWRIGHT_CORE: undefined,
        NODE_PATH: undefined,
        npm_config_prefix: undefined,
        NPM_CONFIG_PREFIX: undefined,
      },
      () => loadPlaywright(),
    );
    assert.equal(viaPath?.chromium?.launch(), "via-path");

    const nodePathRoot = join(root, "node-path");
    makeFakePw(join(nodePathRoot, "playwright-core"), "via-node-path");
    const viaNodePath = await withEnv(
      {
        HOME: home,
        PATH: binDir,
        OPENLUMIND_PLAYWRIGHT_CORE: undefined,
        NODE_PATH: nodePathRoot,
        npm_config_prefix: undefined,
        NPM_CONFIG_PREFIX: undefined,
      },
      () => loadPlaywright(),
    );
    assert.equal(viaNodePath?.chromium?.launch(), "via-node-path");
  }));

test("browser helper: respects explicit PLAYWRIGHT_BROWSERS_PATH and OPENLUMIND_TEST_CHROMIUM overrides", () =>
  withTemp((root) => {
    const home = join(root, "home");
    const emptyBrowsers = join(root, "empty-browsers");
    const validBrowsers = join(root, "browsers");
    const shell = join(validBrowsers, "chromium_headless_shell-9999", "chrome-headless-shell-mac-arm64", "chrome-headless-shell");
    const explicit = join(root, "explicit-chrome");
    mkdirSync(home, { recursive: true });
    mkdirSync(emptyBrowsers, { recursive: true });
    mkdirSync(join(validBrowsers, "chromium_headless_shell-9999", "chrome-headless-shell-mac-arm64"), { recursive: true });
    writeFileSync(shell, "");
    writeFileSync(explicit, "");

    assert.equal(
      withEnv({ HOME: home, PLAYWRIGHT_BROWSERS_PATH: emptyBrowsers, OPENLUMIND_TEST_CHROMIUM: undefined }, () =>
        findChromiumExecutable(),
      ),
      null,
    );
    assert.equal(
      withEnv({ HOME: home, PLAYWRIGHT_BROWSERS_PATH: validBrowsers, OPENLUMIND_TEST_CHROMIUM: undefined }, () =>
        findChromiumExecutable(),
      ),
      shell,
    );
    assert.equal(
      withEnv({ HOME: home, OPENLUMIND_TEST_CHROMIUM: explicit, PLAYWRIGHT_BROWSERS_PATH: validBrowsers }, () =>
        findChromiumExecutable(),
      ),
      explicit,
    );
    assert.equal(
      withEnv({ HOME: home, OPENLUMIND_TEST_CHROMIUM: join(root, "missing-chrome"), PLAYWRIGHT_BROWSERS_PATH: validBrowsers }, () =>
        findChromiumExecutable(),
      ),
      null,
    );
  }));
