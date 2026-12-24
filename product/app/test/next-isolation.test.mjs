// Next 运行时隔离守卫（全部无网络替身 / 临时目录，不访问真实服务或用户目录）：
// 1) Next 身份独立判定；缺失/非法受管地址不回落正式版 8787；
// 2) 受管令牌只随与当前 runtime 声明一致的 origin 发送（isLocalUrl 仅按主机判断）；
// 3) 正式版原有网关与探活行为保持；
// 4) build_next_app.sh 干跑在临时副本里验证配置身份/协议/侧车，不打包不安装。
import { afterEach, describe, test } from "node:test";
import assert from "node:assert/strict";
import {
  chmodSync,
  copyFileSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { spawnSync } from "node:child_process";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { register } from "tsx/esm/api";

register();

const HERE = dirname(fileURLToPath(import.meta.url));
const APP_ROOT = join(HERE, "..");
const REPO_ROOT = join(HERE, "..", "..", "..");

const {
  DEFAULT_GATEWAY_BASE_URL,
  GatewayClient,
  NEXT_GATEWAY_BASE_URL,
  createRuntimeGatewayClient,
  createRuntimeTokenProvider,
  isLocalUrl,
  readOpenLumindRuntime,
  readRuntimeProfile,
} = await import("../src-next/core/gateway/index.ts");
const {
  DEFAULT_GATEWAY_HEALTH_URL,
  NEXT_GATEWAY_HEALTH_URL,
  resolveGatewayAutoProbeTarget,
} = await import("../src-next/app/gatewayProbe.ts");

const originalProfile = Object.getOwnPropertyDescriptor(globalThis, "__OPENLUMIND_PROFILE__");
const originalRuntime = Object.getOwnPropertyDescriptor(globalThis, "__OPENLUMIND_RUNTIME__");

function setGlobal(key, value, descriptor) {
  if (value === undefined) {
    delete globalThis[key];
  } else {
    globalThis[key] = value;
  }
  return descriptor;
}

function setGlobals(profile, runtime) {
  setGlobal("__OPENLUMIND_PROFILE__", profile, originalProfile);
  setGlobal("__OPENLUMIND_RUNTIME__", runtime, originalRuntime);
}

afterEach(() => {
  if (originalProfile) {
    Object.defineProperty(globalThis, "__OPENLUMIND_PROFILE__", originalProfile);
  } else {
    delete globalThis.__OPENLUMIND_PROFILE__;
  }
  if (originalRuntime) {
    Object.defineProperty(globalThis, "__OPENLUMIND_RUNTIME__", originalRuntime);
  } else {
    delete globalThis.__OPENLUMIND_RUNTIME__;
  }
});

function jsonResponse(payload) {
  return new Response(JSON.stringify(payload), {
    status: 200,
    statusText: "OK",
    headers: { "content-type": "application/json" },
  });
}

describe("Next runtime profile and gateway trust", () => {
  test("Next identity is independently readable from the profile marker or runtime", () => {
    assert.equal(readRuntimeProfile({}), "release");
    assert.equal(readRuntimeProfile({ __OPENLUMIND_PROFILE__: "next" }), "next");
    assert.equal(
      readRuntimeProfile({ __OPENLUMIND_PROFILE__: "release", __OPENLUMIND_RUNTIME__: { profile: "next" } }),
      "release",
    );
    assert.equal(readRuntimeProfile({ __OPENLUMIND_RUNTIME__: { profile: "next" } }), "next");
  });

  test("Next missing or invalid managed config never falls back to release 8787", async () => {
    const missing = { __OPENLUMIND_PROFILE__: "next" };
    assert.deepEqual(readOpenLumindRuntime(missing), {
      managed: false,
      baseUrl: NEXT_GATEWAY_BASE_URL,
      token: null,
    });
    assert.equal(new URL(readOpenLumindRuntime(missing).baseUrl).port, "18787");
    assert.notEqual(readOpenLumindRuntime(missing).baseUrl, DEFAULT_GATEWAY_BASE_URL);

    const invalidBases = [
      "",
      "   ",
      "not-a-url",
      "http://127.0.0.1:8787",
      "http://127.0.0.1:8788",
      "http://localhost:18787",
      "http://user:pass@127.0.0.1:18787",
      "https://127.0.0.1:18787",
      "http://127.0.0.1:18787/v1",
      "http://127.0.0.1:18787/?x=1",
    ];
    for (const baseUrl of invalidBases) {
      const scope = {
        __OPENLUMIND_PROFILE__: "next",
        __OPENLUMIND_RUNTIME__: { managed: true, baseUrl, token: "must-not-leak" },
      };
      const runtime = readOpenLumindRuntime(scope);
      assert.equal(runtime.baseUrl, NEXT_GATEWAY_BASE_URL, `base ${JSON.stringify(baseUrl)}`);
      assert.equal(runtime.token, null, `token must be withheld for ${JSON.stringify(baseUrl)}`);
      assert.equal(createRuntimeTokenProvider(undefined, scope)(), null);
      assert.equal(createRuntimeTokenProvider("http://127.0.0.1:18787", scope)(), null);
      assert.equal(createRuntimeTokenProvider("http://127.0.0.1:8787", scope)(), null);
      assert.equal(
        resolveGatewayAutoProbeTarget({ ...scope, __TAURI_INTERNALS__: { invoke() {} } }),
        NEXT_GATEWAY_HEALTH_URL,
      );
      assert.equal(
        resolveGatewayAutoProbeTarget({ ...scope, __OPENLUMIND_GATEWAY_AUTO_PROBE__: true }),
        NEXT_GATEWAY_HEALTH_URL,
      );
    }

    // 全局 Next 身份下，客户端与 GatewayClient 默认目标都是 Next 的 18787，且不带令牌。
    setGlobals("next", { managed: true, baseUrl: "http://127.0.0.1:8787", token: "must-not-leak" });
    const calls = [];
    const client = createRuntimeGatewayClient({
      fetch: async (url, init) => {
        calls.push({ url: String(url), headers: init.headers });
        return jsonResponse({ ok: true });
      },
    });
    await client.listModels();
    assert.equal(new URL(calls[0].url).origin, "http://127.0.0.1:18787");
    assert.equal(calls[0].headers["x-openlumind-token"], undefined);

    const direct = new GatewayClient({
      fetch: async (url, init) => {
        calls.push({ url: String(url), headers: init.headers });
        return jsonResponse({});
      },
    });
    await direct.listModels();
    assert.equal(new URL(calls[1].url).origin, "http://127.0.0.1:18787");
    assert.equal(calls[1].headers["x-openlumind-token"], undefined);

    assert.equal(
      resolveGatewayAutoProbeTarget({ __OPENLUMIND_PROFILE__: "next", __TAURI_INTERNALS__: { invoke() {} } }),
      NEXT_GATEWAY_HEALTH_URL,
    );
    assert.notEqual(
      resolveGatewayAutoProbeTarget({ __OPENLUMIND_PROFILE__: "next", __TAURI_INTERNALS__: { invoke() {} } }),
      DEFAULT_GATEWAY_HEALTH_URL,
    );
    assert.equal(
      resolveGatewayAutoProbeTarget({
        __OPENLUMIND_PROFILE__: "next",
        location: { search: "?gateway=http://127.0.0.1:8787/" },
      }),
      null,
    );
  });

  test("Next valid managed runtime sends token only to its exact bound origin", async () => {
    const scope = {
      __OPENLUMIND_PROFILE__: "next",
      __OPENLUMIND_RUNTIME__: {
        managed: true,
        baseUrl: "http://127.0.0.1:18787/",
        token: "tok-next",
      },
    };
    assert.deepEqual(readOpenLumindRuntime(scope), {
      managed: true,
      baseUrl: "http://127.0.0.1:18787",
      token: "tok-next",
    });
    assert.equal(createRuntimeTokenProvider(undefined, scope)(), "tok-next");
    assert.equal(createRuntimeTokenProvider("http://127.0.0.1:18787/v1", scope)(), "tok-next");
    assert.equal(createRuntimeTokenProvider("http://127.0.0.1:18787", scope)(), "tok-next");

    // isLocalUrl 仅按主机判断：8788 也是 local；令牌注入必须靠 origin 精确匹配拒绝。
    assert.equal(isLocalUrl("http://127.0.0.1:8788"), true);
    for (const target of [
      "http://127.0.0.1:8787",
      "http://127.0.0.1:8788",
      "http://localhost:18787",
      "https://127.0.0.1:18787",
      "http://user@127.0.0.1:18787",
      "https://evil.example",
    ]) {
      assert.equal(createRuntimeTokenProvider(target, scope)(), null, target);
    }
    assert.equal(
      resolveGatewayAutoProbeTarget({ ...scope, __TAURI_INTERNALS__: { invoke() {} } }),
      NEXT_GATEWAY_HEALTH_URL,
    );

    setGlobals("next", { managed: true, baseUrl: "http://127.0.0.1:18787", token: "tok-next" });
    const calls = [];
    const client = createRuntimeGatewayClient({
      fetch: async (url, init) => {
        calls.push({ url: String(url), headers: init.headers });
        return jsonResponse({ id: "next-local" });
      },
    });
    await client.listModels();
    assert.equal(new URL(calls[0].url).origin, "http://127.0.0.1:18787");
    assert.equal(calls[0].headers["x-openlumind-token"], "tok-next");

    // 显式传入正式版或远端 baseUrl 也不能把 Next 客户端带离 18787。
    const redirectedCalls = [];
    const redirected = createRuntimeGatewayClient({
      baseUrl: "http://127.0.0.1:8787",
      fetch: async (url, init) => {
        redirectedCalls.push({ url: String(url), headers: init.headers });
        return jsonResponse({});
      },
    });
    await redirected.listModels();
    assert.equal(new URL(redirectedCalls[0].url).origin, "http://127.0.0.1:18787");

    const remoteCalls = [];
    const remote = createRuntimeGatewayClient({
      baseUrl: "https://remote.example.com",
      fetch: async (url, init) => {
        remoteCalls.push({ url: String(url), headers: init.headers });
        return jsonResponse({});
      },
    });
    await remote.listModels();
    assert.equal(new URL(remoteCalls[0].url).origin, "http://127.0.0.1:18787");
    assert.equal(remoteCalls[0].headers["x-openlumind-token"], "tok-next");
  });

  test("Release runtime keeps its gateway defaults while tokens stay origin-pinned", async () => {
    assert.deepEqual(readOpenLumindRuntime({}), {
      managed: false,
      baseUrl: DEFAULT_GATEWAY_BASE_URL,
      token: null,
    });
    const scope = {
      __OPENLUMIND_RUNTIME__: {
        managed: true,
        baseUrl: "http://127.0.0.1:8787",
        token: "tok-release",
      },
    };
    assert.deepEqual(readOpenLumindRuntime(scope), {
      managed: true,
      baseUrl: "http://127.0.0.1:8787",
      token: "tok-release",
    });
    assert.equal(createRuntimeTokenProvider(undefined, scope)(), "tok-release");
    assert.equal(createRuntimeTokenProvider("http://127.0.0.1:8787/v1", scope)(), "tok-release");
    assert.equal(createRuntimeTokenProvider("http://127.0.0.1:8788", scope)(), null);
    assert.equal(createRuntimeTokenProvider("http://localhost:8787", scope)(), null);
    assert.equal(createRuntimeTokenProvider("https://remote.example.com", scope)(), null);

    const remote = {
      __OPENLUMIND_RUNTIME__: {
        managed: true,
        baseUrl: "https://remote.example.com",
        token: "should-not-leak",
      },
    };
    assert.deepEqual(readOpenLumindRuntime(remote), {
      managed: true,
      baseUrl: "https://remote.example.com",
      token: null,
    });

    const invalid = readOpenLumindRuntime({
      __OPENLUMIND_RUNTIME__: { managed: true, baseUrl: "not-a-url", token: "leak" },
    });
    assert.equal(invalid.baseUrl, DEFAULT_GATEWAY_BASE_URL);
    assert.equal(invalid.token, null);

    assert.equal(resolveGatewayAutoProbeTarget({}), null);
    assert.equal(
      resolveGatewayAutoProbeTarget({ __TAURI_INTERNALS__: { invoke() {} } }),
      DEFAULT_GATEWAY_HEALTH_URL,
    );
    assert.equal(
      resolveGatewayAutoProbeTarget({
        __TAURI_INTERNALS__: { invoke() {} },
        __OPENLUMIND_RUNTIME__: { baseUrl: "http://127.0.0.1:9797/" },
      }),
      "http://127.0.0.1:9797/health",
    );
    assert.equal(
      resolveGatewayAutoProbeTarget({ __OPENLUMIND_RUNTIME__: { baseUrl: "http://127.0.0.1:8787" } }),
      "http://127.0.0.1:8787/health",
    );
    assert.equal(
      resolveGatewayAutoProbeTarget({ __OPENLUMIND_GATEWAY_AUTO_PROBE__: true }),
      DEFAULT_GATEWAY_HEALTH_URL,
    );
    assert.equal(
      resolveGatewayAutoProbeTarget({ location: { search: "?probeGateway=1" } }),
      DEFAULT_GATEWAY_HEALTH_URL,
    );
    assert.equal(
      resolveGatewayAutoProbeTarget({ location: { search: "?gateway=http://127.0.0.1:8888/" } }),
      "http://127.0.0.1:8888/health",
    );

    setGlobals(undefined, {
      managed: true,
      baseUrl: "http://127.0.0.1:8787",
      token: "tok-release",
    });
    const calls = [];
    const client = createRuntimeGatewayClient({
      fetch: async (url, init) => {
        calls.push({ url: String(url), headers: init.headers });
        return jsonResponse({});
      },
    });
    await client.listModels();
    assert.equal(new URL(calls[0].url).origin, "http://127.0.0.1:8787");
    assert.equal(calls[0].headers["x-openlumind-token"], "tok-release");
  });
});

describe("Next build configuration and dry-run", () => {
  test("Next tauri config and build script keep production identity untouched", () => {
    const base = JSON.parse(readFileSync(join(REPO_ROOT, "product/app/src-tauri/tauri.conf.json"), "utf8"));
    const next = JSON.parse(readFileSync(join(REPO_ROOT, "product/app/src-tauri/tauri.next.conf.json"), "utf8"));
    assert.equal(base.identifier, "ai.openlumind");
    assert.equal(base.productName, "OpenLumind");
    assert.deepEqual(base.plugins["deep-link"].desktop.schemes, ["openlumind"]);
    assert.equal(next.identifier, "ai.openlumind.next");
    assert.equal(next.productName, "OpenLumind Next");
    assert.deepEqual(next.plugins["deep-link"].desktop.schemes, ["openlumind-next"]);
    assert.equal(next.app?.macOSPrivateApi, true);
    assert.equal(next.build?.frontendDist, "../dist-next");
    assert.equal(next.build?.beforeBuildCommand, "npm run build:next");
    assert.deepEqual(next.bundle.externalBin, [
      "binaries/automation-server",
      "binaries/openlumind-brain",
      "binaries/openlumind-browser-host",
    ]);
    assert.ok(next.bundle.resources["../../openlumind_browser/extension-next/"]);
    assert.equal(next.bundle.resources["../../openlumind_browser/extension/"], undefined,
      "Next bundle must not reuse the release-targeted extension");
    const releaseBridge = JSON.parse(readFileSync(join(REPO_ROOT, "product/app/src-tauri/tauri.browser-bridge.conf.json"), "utf8"));
    assert.ok(releaseBridge.bundle.resources["../../openlumind_browser/extension/"],
      "release bundle must keep its own release-targeted extension resource");

    const script = readFileSync(join(REPO_ROOT, "product/scripts/build_next_app.sh"), "utf8");
    assert.match(script, /OPENLUMIND_NEXT_DRY_RUN/);
    assert.match(script, /--dry-run/);
    assert.match(script, /validate_next_config/);
    assert.match(script, /ai\.openlumind\.next/);
    assert.match(script, /never touched/);
  });

  test("build_next_app.sh dry-run validates Next config in a temp copy and never builds/installs", () => {
    const tmp = mkdtempSync(join(tmpdir(), "next-build-dryrun-"));
    try {
      const scriptsDir = join(tmp, "product", "scripts");
      const appDir = join(tmp, "product", "app");
      const tauriDir = join(appDir, "src-tauri");
      const binDir = join(tauriDir, "binaries");
      mkdirSync(scriptsDir, { recursive: true });
      mkdirSync(binDir, { recursive: true });
      copyFileSync(
        join(REPO_ROOT, "product", "scripts", "build_next_app.sh"),
        join(scriptsDir, "build_next_app.sh"),
      );
      for (const name of ["tauri.conf.json", "tauri.next.conf.json"]) {
        copyFileSync(
          join(REPO_ROOT, "product", "app", "src-tauri", name),
          join(tauriDir, name),
        );
      }
      for (const sidecar of ["automation-server", "openlumind-brain", "openlumind-browser-host"]) {
        const binPath = join(binDir, `${sidecar}-aarch64-apple-darwin`);
        writeFileSync(binPath, "#!/bin/sh\nexit 0\n");
        chmodSync(binPath, 0o755);
      }
      const homeDir = join(tmp, "home");
      mkdirSync(homeDir, { recursive: true });
      const run = (binOverride = "", ...args) =>
        spawnSync("bash", [join(scriptsDir, "build_next_app.sh"), "--dry-run", ...args], {
          env: {
            ...process.env,
            HOME: homeDir,
            CARGO_TARGET_DIR: join(tmp, "target"),
            OPENLUMIND_NEXT_BIN_DIR: binOverride,
            OPENLUMIND_NEXT_DRY_RUN: "1",
          },
          encoding: "utf8",
        });

      let result = run();
      assert.equal(result.status, 0, result.stderr + result.stdout);
      assert.match(result.stdout, /dry-run: config validated/);
      assert.match(result.stdout, /OpenLumind Next\.app/);
      assert.equal(existsSync(join(tmp, "target")), false, "dry-run must not create build artifacts");
      assert.equal(existsSync(join(homeDir, "Applications")), false, "dry-run must not touch ~/Applications");

      // 自定义目录通过检查时，Tauri 仍会从 binaries/ 打包另一套同名文件。
      const staged = join(tmp, "staged");
      mkdirSync(staged);
      for (const sidecar of ["automation-server", "openlumind-brain", "openlumind-browser-host"]) {
        const stagedPath = join(staged, `${sidecar}-aarch64-apple-darwin`);
        writeFileSync(stagedPath, "#!/bin/sh\nexit 42\n", { mode: 0o755 });
      }
      for (const args of [[], ["--build-sidecars"]]) {
        result = run(staged, ...args);
        assert.equal(result.status, 2, result.stderr + result.stdout);
        assert.match(result.stdout, /OPENLUMIND_NEXT_BIN_DIR.*externalBin/);
      }
      result = run(binDir, "--build-sidecars");
      assert.equal(result.status, 0, result.stderr + result.stdout);
      assert.equal(existsSync(join(tmp, "target")), false);

      const nextConfPath = join(tauriDir, "tauri.next.conf.json");
      const original = readFileSync(nextConfPath, "utf8");

      writeFileSync(nextConfPath, original.replace('"ai.openlumind.next"', '"ai.openlumind"'));
      result = run();
      assert.equal(result.status, 3, result.stderr + result.stdout);
      assert.match(result.stderr, /config error/);
      writeFileSync(nextConfPath, original);

      writeFileSync(nextConfPath, original.replace('"openlumind-next"', '"openlumind"'));
      result = run();
      assert.equal(result.status, 3, result.stderr + result.stdout);
      assert.match(result.stderr, /config error/);
      writeFileSync(nextConfPath, original);

      rmSync(join(binDir, "openlumind-brain-aarch64-apple-darwin"));
      result = run();
      assert.equal(result.status, 2, result.stderr + result.stdout);
      assert.match(result.stdout, /missing sidecar/);
      result = run(staged);
      assert.equal(result.status, 2, result.stderr + result.stdout);
      assert.match(result.stdout, /OPENLUMIND_NEXT_BIN_DIR.*externalBin/);
    } finally {
      rmSync(tmp, { recursive: true, force: true });
    }
  });
});

// macOS /var 别名和 Cargo 增量复用曾分别导致包扫描误报。执行真实的路径解析和资源选择片段，
// 不运行签名或打包。内容与本次 dist 的匹配仍由 bundle 扫描器独立判定。
test("隔离构建从逻辑路径进入时解析物理根目录并传递旧版 Cargo 缓存", { skip: process.platform === "win32" }, async () => {
  const { realpathSync, symlinkSync, utimesSync } = await import("node:fs");
  const tmp = realpathSync(mkdtempSync(join(tmpdir(), "next-incremental-")));
  try {
    const scripts = join(tmp, "repo/product/scripts");
    mkdirSync(scripts, { recursive: true });
    symlinkSync(join(tmp, "repo"), join(tmp, "alias"));
    const assets = join(tmp, "release/build/lumind-ide/abc/out/tauri-codegen-assets");
    mkdirSync(assets, { recursive: true });
    const cached = join(assets, "cached.js");
    writeFileSync(cached, "fixture");
    utimesSync(cached, 1, 1);
    const src = readFileSync(join(REPO_ROOT, "product/scripts/build_next_app.sh"), "utf8");
    const root = src.match(/^ROOT=.*$/m)[0];
    const select = src.slice(src.indexOf("EXTRA_AUDIT_ARGS=()"), src.indexOf('if [ -n "${OPENLUMIND_TRUSTED_RUNTIME_MANIFEST:-}"'));
    writeFileSync(join(scripts, "probe"), [
      "set -eu", root, 'TARGET_DIR="$1"', 'BUILD_MODE=release', "BUILD_START_MS=2000000",
      "say() { :; }", select, 'echo "$ROOT" "${EXTRA_AUDIT_ARGS[@]}"',
    ].join("\n"));
    const result = spawnSync("bash", [join(tmp, "alias/product/scripts/probe"), tmp], { encoding: "utf8" });
    assert.equal(result.status, 0, result.stderr);
    assert.equal(result.stdout.trim(), join(tmp, "repo") + " --codegen-assets-dir " + assets);
  } finally {
    rmSync(tmp, { recursive: true, force: true });
  }
});
