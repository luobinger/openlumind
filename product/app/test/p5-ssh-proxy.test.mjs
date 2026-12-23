import { describe, test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { registerHooks } from "node:module";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import React, { createElement as h } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { parse } from "node-html-parser";
import { register } from "tsx/esm/api";
import { auditNextIpc } from "../scripts/audit-next-ipc.mjs";

registerHooks({
  load(url, context, nextLoad) {
    if (url.endsWith(".css")) {
      return { format: "module", source: "export default {};", shortCircuit: true };
    }
    return nextLoad(url, context);
  },
});
register();
globalThis.React = React;

const APP_ROOT = fileURLToPath(new URL("../", import.meta.url));

const {
  buildSshArgs,
  createSshStore,
  probeTargetKey,
  redactSecretFromText,
  validateSshSecretKey,
} = await import("../src-next/features/ssh/sshStore.ts");

const {
  createProxyStore,
  DEFAULT_PROXY_LISTEN_HOST,
  DEFAULT_PROXY_PORT,
  normalizeProxyFlow,
  validateProxyPort,
} = await import("../src-next/features/proxy/proxyStore.ts");
const { ProxyPanel } = await import("../src-next/features/proxy/ProxyPanel.tsx");

function deferred() {
  let resolve;
  let reject;
  const promise = new Promise((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

function createFakeChannel(onmessage) {
  return { onmessage };
}

function createSshTestPort(overrides = {}) {
  const calls = [];
  const channels = [];
  const secrets = new Map();

  const port = {
    calls,
    channels,
    secrets,
    async configRead() {
      calls.push({ cmd: "ssh_config_read" });
      return overrides.hosts ?? [];
    },
    async keyFiles() {
      calls.push({ cmd: "ssh_key_files" });
      return overrides.keyFiles ?? [];
    },
    async probe(args) {
      calls.push({ cmd: "ssh_probe", args });
      if (overrides.probeImpl) {
        return overrides.probeImpl(args);
      }
      return { ok: true, banner: "SSH-2.0-OpenSSH_9.6", latencyMs: 12, error: null };
    },
    async open(args) {
      calls.push({ cmd: "ssh_open", args: { ...args, onEvent: "[channel]" } });
      channels.push(args.onEvent);
      if (overrides.openImpl) {
        return overrides.openImpl(args);
      }
      return 42;
    },
    async secretSet(args) {
      calls.push({ cmd: "ssh_secret_set", key: args.key });
      if (overrides.secretSetImpl) {
        return overrides.secretSetImpl(args);
      }
      secrets.set(args.key, args.secret);
    },
    async secretDelete(args) {
      calls.push({ cmd: "ssh_secret_delete", key: args.key });
      if (overrides.secretDeleteImpl) {
        return overrides.secretDeleteImpl(args);
      }
      secrets.delete(args.key);
    },
    async secretType(args) {
      calls.push({ cmd: "ssh_secret_type", args });
      if (overrides.secretTypeImpl) {
        return overrides.secretTypeImpl(args);
      }
      return secrets.has(args.key);
    },
    createEventChannel: createFakeChannel,
  };

  return port;
}

function createProxyTestPort(overrides = {}) {
  const calls = [];
  const channels = [];
  let nextGeneration = 1;
  let currentRunning = false;
  let currentPort = 0;
  let currentGeneration = 0;

  const port = {
    calls,
    channels,
    async available() {
      calls.push({ cmd: "proxy_available" });
      if (overrides.availableImpl) {
        return overrides.availableImpl();
      }
      return overrides.available ?? true;
    },
    async status() {
      calls.push({ cmd: "proxy_status" });
      if (overrides.statusImpl) {
        return overrides.statusImpl();
      }
      const raw =
        overrides.status ?? {
          running: currentRunning,
          port: currentPort,
          mitmdump: "/opt/homebrew/bin/mitmdump",
          caPath: "/Users/demo/.mitmproxy/mitmproxy-ca-cert.pem",
          systemProxyEnabled: overrides.systemProxyEnabled ?? false,
          generation: currentGeneration,
        };
      return {
        ...raw,
        systemProxyEnabled: raw.systemProxyEnabled ?? overrides.systemProxyEnabled ?? false,
        generation:
          typeof raw.generation === "number"
            ? raw.generation
            : raw.running
              ? nextGeneration
              : 0,
      };
    },
    async start(args) {
      calls.push({ cmd: "proxy_start", port: args.port });
      channels.push(args.onFlow);
      if (overrides.startImpl) {
        const returned = await overrides.startImpl(args);
        if (typeof returned === "number") {
          nextGeneration = Math.max(nextGeneration, returned + 1);
          currentRunning = true;
          currentPort = args.port;
          currentGeneration = returned;
          return returned;
        }
      }
      const generation = nextGeneration;
      nextGeneration += 1;
      currentRunning = true;
      currentPort = args.port;
      currentGeneration = generation;
      return generation;
    },
    async stop() {
      calls.push({ cmd: "proxy_stop" });
      if (overrides.stopImpl) {
        await overrides.stopImpl();
      }
      currentRunning = false;
      currentPort = 0;
      currentGeneration = 0;
    },
    async caPath() {
      calls.push({ cmd: "proxy_ca_path" });
      if (overrides.caPathImpl) {
        return overrides.caPathImpl();
      }
      return overrides.caPath === undefined
        ? "/Users/demo/.mitmproxy/mitmproxy-ca-cert.pem"
        : overrides.caPath;
    },
    async setSystemProxy(args) {
      calls.push({ cmd: "proxy_set_system_proxy", args });
      if (overrides.setSystemProxyImpl) {
        return overrides.setSystemProxyImpl(args);
      }
    },
    createFlowChannel: createFakeChannel,
  };

  return port;
}

describe("P5-2 SSH store", () => {
  test("读取 ~/.ssh/config 主机与私钥路径，且非桌面模式诚实返回空态", async () => {
    const port = createSshTestPort({
      hosts: [
        {
          host: "prod-bastion",
          hostName: "10.0.0.10",
          user: "ops",
          port: 2222,
          identityFile: "~/.ssh/id_ed25519",
          proxyJump: null,
        },
      ],
      keyFiles: ["/Users/demo/.ssh/id_ed25519"],
    });

    const store = createSshStore({ port });
    await store.refreshAll();
    const snap = store.getSnapshot();

    assert.equal(snap.desktopRuntime, true);
    assert.equal(snap.hosts.length, 1);
    assert.equal(snap.hosts[0].host, "prod-bastion");
    assert.deepEqual(snap.keyFiles, ["/Users/demo/.ssh/id_ed25519"]);
    assert.equal(snap.loadingConfig, false);
    assert.equal(snap.loadingKeys, false);
    assert.equal(snap.lastError, null);
    assert.deepEqual(
      port.calls.map((c) => c.cmd),
      ["ssh_config_read", "ssh_key_files"],
    );
    store.dispose();

    const previewStore = createSshStore({ isDesktopRuntime: false });
    await previewStore.refreshAll();
    assert.equal(previewStore.getSnapshot().desktopRuntime, false);
    assert.deepEqual(previewStore.getSnapshot().hosts, []);
    assert.deepEqual(previewStore.getSnapshot().keyFiles, []);
    assert.match(previewStore.getSnapshot().lastError ?? "", /非桌面预览环境/);
    previewStore.dispose();
  });

  test("probe 探测可达/不可达与空主机校验", async () => {
    const port = createSshTestPort({
      probeImpl: async ({ host }) =>
        host === "dead.local"
          ? { ok: false, banner: null, latencyMs: 500, error: "connection refused" }
          : { ok: true, banner: "SSH-2.0-OpenSSH_9.8", latencyMs: 18, error: null },
    });

    const store = createSshStore({ port });
    const okRes = await store.probeHost("ok.local", 2222, 3000);
    assert.equal(okRes.ok, true);
    assert.equal(store.getSnapshot().probes[probeTargetKey("ok.local", 2222)].result.banner, "SSH-2.0-OpenSSH_9.8");

    const deadRes = await store.probeHost("dead.local", 22);
    assert.equal(deadRes.ok, false);
    assert.equal(store.getSnapshot().lastError, "connection refused");

    const emptyRes = await store.probeHost("   ");
    assert.equal(emptyRes.ok, false);
    assert.match(emptyRes.error ?? "", /不能为空/);
    store.dispose();
  });

  test("openSession 构建参数并处理 TermEvent（保留 unknown exitCode=null）", async () => {
    assert.deepEqual(
      buildSshArgs({
        host: "10.0.0.5",
        user: "admin",
        port: 2200,
        identityFile: "/Users/demo/.ssh/id_rsa",
        proxyJump: "bastion",
      }),
      ["-p", "2200", "-i", "/Users/demo/.ssh/id_rsa", "-J", "bastion", "admin@10.0.0.5"],
    );
    assert.deepEqual(buildSshArgs({ host: "prod", port: 22 }), ["prod"]);

    const port = createSshTestPort();
    const store = createSshStore({ port });
    const sessionId = await store.openSession({
      host: "prod-bastion",
      cols: 120,
      rows: 40,
      label: "ssh prod-bastion",
    });

    assert.equal(sessionId, 42);
    assert.equal(store.getSnapshot().activeSessionId, 42);
    const channel = port.channels[0];
    channel.onmessage({ kind: "sandbox", sandbox: "none", requested: false, sandboxBroken: false });
    channel.onmessage({ kind: "data", data: "Welcome to prod\n" });
    channel.onmessage({ kind: "exit", code: null, signal: "SIGTERM", reason: "eof", error: null });

    const session = store.getSnapshot().sessions[0];
    assert.equal(session.sandbox, "none");
    assert.equal(session.outputTail, "Welcome to prod\n");
    assert.equal(session.status, "exited");
    assert.equal(session.exitCode, null);
    assert.equal(session.signal, "SIGTERM");

    store.dispose();
    channel.onmessage({ kind: "data", data: "late data after dispose" });
    assert.deepEqual(store.getSnapshot().sessions[0].outputTail, "Welcome to prod\n");
  });

  test("SSH 参数白名单保留合法主机/IPv6/跳板并拦截 OpenSSH 选项注入", async () => {
    assert.deepEqual(buildSshArgs({ host: "prod.example.com" }), ["prod.example.com"]);
    assert.deepEqual(buildSshArgs({ host: "root@10.0.0.8", port: 22 }), ["root@10.0.0.8"]);
    assert.deepEqual(buildSshArgs({ host: "[2001:db8::8]" }), ["[2001:db8::8]"]);
    assert.deepEqual(buildSshArgs({ host: "fe80::1%en0" }), ["fe80::1%en0"]);
    assert.deepEqual(
      buildSshArgs({
        host: "10.0.0.8",
        user: "ops.user-1",
        port: 2222,
        identityFile: "/Users/demo/密钥 path/id_ed25519",
        proxyJump: "jump-a,ops@[2001:db8::2]:2200",
      }),
      [
        "-p",
        "2222",
        "-i",
        "/Users/demo/密钥 path/id_ed25519",
        "-J",
        "jump-a,ops@[2001:db8::2]:2200",
        "ops.user-1@10.0.0.8",
      ],
    );
    assert.deepEqual(
      buildSshArgs({
        args: ["-4", "-tt", "-p", "2200", "-l", "ops", "-J", "bastion", "git.example.com"],
      }),
      ["-4", "-tt", "-p", "2200", "-l", "ops", "-J", "bastion", "git.example.com"],
    );

    for (const host of [
      "-oProxyCommand=touch /tmp/pwned",
      "host\n-oProxyCommand=id",
      "host;id",
      "host name",
      "@host",
      "user@-oProxyCommand=id",
      "user@host@other",
    ]) {
      assert.throws(() => buildSshArgs({ host }), /无效|只能包含|不能为空|控制字符/, host);
    }
    assert.throws(() => buildSshArgs({ host: "host", user: "-oProxyCommand=id" }), /用户名格式无效/);
    assert.throws(() => buildSshArgs({ host: "user@host", user: "other" }), /重复填写用户名/);
    assert.throws(() => buildSshArgs({ host: "host", port: 0 }), /1–65535/);
    assert.throws(() => buildSshArgs({ host: "host", port: 65536 }), /1–65535/);
    assert.throws(() => buildSshArgs({ host: "host", port: 22.5 }), /整数/);
    assert.throws(() => buildSshArgs({ host: "host", identityFile: "-oProxyCommand=id" }), /私钥路径无效/);
    assert.throws(() => buildSshArgs({ host: "host", identityFile: "/tmp/key\n-p" }), /控制字符/);
    assert.throws(() => buildSshArgs({ host: "host", proxyJump: "-oProxyCommand=id" }), /ProxyJump/);
    assert.throws(() => buildSshArgs({ host: "host", proxyJump: "jump one" }), /空白字符/);
    assert.throws(() => buildSshArgs({ host: "host", proxyJump: "jump:2222:bad" }), /格式无效/);
    assert.throws(() => buildSshArgs({ host: "host", proxyJump: "none,bastion" }), /只能单独使用/);
    for (const args of [
      ["-oProxyCommand=id", "host"],
      ["-W", "evil.example:22", "host"],
      ["-F", "evil.conf", "host"],
      ["-L", "8080:127.0.0.1:80", "host"],
      ["-p", "host"],
      ["-i", "-oProxyCommand=id", "host"],
      ["host", "other-host"],
      ["--", "host", "other-host"],
    ]) {
      assert.throws(() => buildSshArgs({ args }), /参数|端口|私钥|主机/, JSON.stringify(args));
    }

    const port = createSshTestPort();
    const store = createSshStore({ port });
    await assert.rejects(() => store.openSession({ host: "-oProxyCommand=id" }), /主机地址格式无效/);
    assert.equal(port.calls.some((call) => call.cmd === "ssh_open"), false);

    const badProbe = await store.probeHost("host\n-oProxyCommand=id", 22);
    assert.equal(badProbe.ok, false);
    assert.match(badProbe.error ?? "", /控制字符/);
    const badPortProbe = await store.probeHost("ok.local", 70000);
    assert.equal(badPortProbe.ok, false);
    assert.match(badPortProbe.error ?? "", /1–65535/);
    assert.equal(port.calls.some((call) => call.cmd === "ssh_probe"), false);
    store.dispose();
  });

  test("secret 增删改查走后端安全保管，且严禁明文口令残留状态/错误/存储", async () => {
    const PLAIN_SECRET = "S3cr3t!Passphrase#2026_MUST_NOT_LEAK";
    let shouldEchoError = false;
    const port = createSshTestPort({
      secretSetImpl: async (args) => {
        if (shouldEchoError) {
          throw new Error(`keychain failed while handling ${args.secret}`);
        }
        port.secrets.set(args.key, args.secret);
      },
    });

    const originalLocalStorage = globalThis.localStorage;
    const storageWrites = [];
    Object.defineProperty(globalThis, "localStorage", {
      configurable: true,
      value: {
        setItem(k, v) {
          storageWrites.push([k, v]);
        },
        getItem() {
          return null;
        },
        removeItem() {},
      },
    });

    try {
      const store = createSshStore({ port });
      assert.equal(validateSshSecretKey("  prod-key  "), "prod-key");
      assert.throws(() => validateSshSecretKey("   "));
      assert.throws(() => validateSshSecretKey("x".repeat(129)));
      assert.equal(redactSecretFromText(`err: ${PLAIN_SECRET}!`, PLAIN_SECRET), "err: [REDACTED]!");

      const saved = await store.saveSecret("prod-key", PLAIN_SECRET);
      assert.equal(saved, true);
      assert.equal(port.secrets.get("prod-key"), PLAIN_SECRET);
      assert.deepEqual(store.getSnapshot().knownSecretKeys, ["prod-key"]);
      assert.equal(JSON.stringify(store.getSnapshot()).includes(PLAIN_SECRET), false);
      assert.equal(storageWrites.length, 0);

      const typedFound = await store.typeSecret(42, "prod-key");
      assert.equal(typedFound, true);
      assert.equal(store.getSnapshot().lastSecretAction?.found, true);

      const deleted = await store.deleteSecret("prod-key");
      assert.equal(deleted, true);
      assert.deepEqual(store.getSnapshot().knownSecretKeys, []);

      const typedMissing = await store.typeSecret(42, "prod-key");
      assert.equal(typedMissing, false);
      assert.equal(store.getSnapshot().lastSecretAction?.found, false);

      // 即使后端报错意外回显了明文，也必须在进入状态前脱敏
      shouldEchoError = true;
      const failedSave = await store.saveSecret("prod-key", PLAIN_SECRET);
      assert.equal(failedSave, false);
      const serializedAfterErr = JSON.stringify(store.getSnapshot());
      assert.equal(serializedAfterErr.includes(PLAIN_SECRET), false);
      assert.match(store.getSnapshot().lastError ?? "", /\[REDACTED\]/);
      assert.equal(storageWrites.length, 0);

      store.dispose();
    } finally {
      if (originalLocalStorage === undefined) {
        delete globalThis.localStorage;
      } else {
        Object.defineProperty(globalThis, "localStorage", {
          configurable: true,
          value: originalLocalStorage,
        });
      }
    }
  });
});

describe("P5-2 Proxy store", () => {
  test("环境探测、CA 证书路径与 status 汇总（含 mitmproxy 未安装场景）", async () => {
    const port = createProxyTestPort({
      available: false,
      caPath: null,
      status: { running: false, port: 0, mitmdump: null, caPath: null },
    });

    const store = createProxyStore({ port });
    assert.equal(store.getSnapshot().available, null);
    assert.equal(store.getSnapshot().listenHost, DEFAULT_PROXY_LISTEN_HOST);
    assert.equal(store.getSnapshot().configuredPort, DEFAULT_PROXY_PORT);

    await store.refreshStatus();
    const snap = store.getSnapshot();
    assert.equal(snap.available, false);
    assert.equal(snap.caPath, null);
    assert.equal(snap.mitmdumpPath, null);
    assert.equal(snap.runState, "idle");
    assert.deepEqual(
      port.calls.map((c) => c.cmd),
      ["proxy_available", "proxy_ca_path", "proxy_status"],
    );
    store.dispose();
  });

  test("启停生命周期、端口校验、实时 onFlow 流与错误透传", async () => {
    assert.equal(validateProxyPort(8888), 8888);
    assert.throws(() => validateProxyPort(0));
    assert.throws(() => validateProxyPort(70000));
    assert.throws(() => validateProxyPort(80.5));
    assert.equal(normalizeProxyFlow("invalid", 1), null);

    let failStart = false;
    let failSysProxy = true;
    const port = createProxyTestPort({
      startImpl: async () => {
        if (failStart) {
          throw new Error("未找到 mitmdump（请先安装 mitmproxy）");
        }
      },
      setSystemProxyImpl: async () => {
        if (failSysProxy) {
          throw new Error("系统代理自动配置目前仅支持 macOS");
        }
      },
    });

    const store = createProxyStore({ port, defaultPort: 9090, maxFlows: 20 });
    assert.equal(store.setConfiguredPort(0), false);
    assert.match(store.getSnapshot().lastError ?? "", /1–65535/);

    port.calls.length = 0;
    assert.equal(await store.setSystemProxy(true), false);
    assert.match(store.getSnapshot().lastError ?? "", /先启动抓包代理/);
    assert.equal(
      port.calls.some((call) => call.cmd === "proxy_set_system_proxy"),
      false,
      "代理未运行时不得直接改系统代理",
    );

    const started = await store.startProxy(8899);
    assert.equal(started, true);
    assert.equal(store.getSnapshot().runState, "running");
    assert.equal(store.getSnapshot().activePort, 8899);

    // 防止重复启动
    const doubleStart = await store.startProxy(8899);
    assert.equal(doubleStart, false);
    assert.match(store.getSnapshot().lastError ?? "", /已在运行/);

    // 实时流量接收与选中/清空
    const flowChannel = port.channels[0];
    flowChannel.onmessage({
      id: "f-1",
      method: "GET",
      scheme: "https",
      host: "api.example.com",
      path: "/v1/health",
      url: "https://api.example.com/v1/health",
      status: 200,
      size: 12,
      ms: 42,
      respBody: '{"ok":true}',
    });
    assert.equal(store.getSnapshot().flows.length, 1);
    store.selectFlow("f-1");
    assert.equal(store.getSnapshot().selectedFlowId, "f-1");
    store.clearFlows();
    assert.equal(store.getSnapshot().flows.length, 0);
    assert.equal(store.getSnapshot().selectedFlowId, null);

    // 系统代理错误透传且不误改状态
    const sysFail = await store.setSystemProxy(true);
    assert.equal(sysFail, false);
    assert.equal(store.getSnapshot().systemProxyEnabled, false);
    assert.match(store.getSnapshot().lastError ?? "", /仅支持 macOS/);

    failSysProxy = false;
    const sysOk = await store.setSystemProxy(true);
    assert.equal(sysOk, true);
    assert.equal(store.getSnapshot().systemProxyEnabled, true);
    const systemProxyCall = port.calls.find(
      (call) => call.cmd === "proxy_set_system_proxy" && call.args.enable === true,
    );
    assert.ok(systemProxyCall);
    assert.equal(
      typeof systemProxyCall.args.generation,
      "number",
      "开启系统代理必须携带后端运行代次，避免旧操作落到新一代代理",
    );
    assert.ok(systemProxyCall.args.generation > 0);

    const stopped = await store.stopProxy();
    assert.equal(stopped, true);
    assert.equal(store.getSnapshot().runState, "idle");
    assert.equal(store.getSnapshot().activePort, null);
    assert.equal(
      store.getSnapshot().systemProxyEnabled,
      false,
      "停止成功后必须同步清掉系统代理开关，同时由 Rust 负责恢复原配置",
    );
    const stopIndex = port.calls.findIndex((call) => call.cmd === "proxy_stop");
    assert.equal(
      port.calls.slice(stopIndex + 1).some((call) => call.cmd === "proxy_set_system_proxy"),
      false,
      "停止后不得再次调用 setSystemProxy(false)，否则会二次覆盖已恢复的原代理",
    );

    // 启动报错透传
    failStart = true;
    const failedStart = await store.startProxy(8899);
    assert.equal(failedStart, false);
    assert.equal(store.getSnapshot().runState, "error");
    assert.match(store.getSnapshot().lastError ?? "", /未找到 mitmdump/);

    store.dispose();
  });

  test("刷新状态可恢复待处理系统代理，恢复失败时保留开关并允许重试", async () => {
    const port = createProxyTestPort({
      status: {
        running: false,
        port: 0,
        mitmdump: "/opt/homebrew/bin/mitmdump",
        caPath: "/Users/demo/.mitmproxy/mitmproxy-ca-cert.pem",
        systemProxyEnabled: true,
      },
    });
    const store = createProxyStore({ port });
    await store.refreshStatus();
    assert.equal(store.getSnapshot().systemProxyEnabled, true);
    port.calls.length = 0;
    assert.equal(await store.setSystemProxy(false), true);
    assert.equal(store.getSnapshot().systemProxyEnabled, false);
    assert.equal(port.calls.some((call) => call.cmd === "proxy_set_system_proxy"), true);
    store.dispose();

    let failStop = true;
    let restorePending = false;
    const retryPort = createProxyTestPort({
      statusImpl: async () => ({
        running: false,
        port: 0,
        mitmdump: "/opt/homebrew/bin/mitmdump",
        caPath: "/Users/demo/.mitmproxy/mitmproxy-ca-cert.pem",
        systemProxyEnabled: restorePending,
        generation: 0,
      }),
      stopImpl: async () => {
        if (failStop) {
          restorePending = true;
          throw new Error("restore failed");
        }
        restorePending = false;
      },
      setSystemProxyImpl: async ({ enable }) => {
        if (!enable) {
          restorePending = false;
        }
      },
    });
    const retryStore = createProxyStore({ port: retryPort });
    assert.equal(await retryStore.startProxy(8899), true);
    assert.equal(await retryStore.setSystemProxy(true), true);
    assert.equal(await retryStore.stopProxy(), false);
    assert.equal(retryStore.getSnapshot().runState, "idle");
    assert.equal(retryStore.getSnapshot().systemProxyEnabled, true);
    assert.match(retryStore.getSnapshot().lastError ?? "", /restore failed/);
    failStop = false;
    assert.equal(await retryStore.setSystemProxy(false), true);
    assert.equal(retryStore.getSnapshot().systemProxyEnabled, false);
    retryStore.dispose();
  });

  test("停止 IPC 报错但回读确认后端仍运行时保持 running，并允许再次停止", async () => {
    let stopAttempts = 0;
    let stillRunning = false;
    let currentGeneration = 0;
    const port = createProxyTestPort({
      startImpl: async () => {
        stillRunning = true;
        currentGeneration = 7;
        return currentGeneration;
      },
      statusImpl: async () => ({
        running: stillRunning,
        port: stillRunning ? 8899 : 0,
        mitmdump: "/opt/homebrew/bin/mitmdump",
        caPath: "/Users/demo/.mitmproxy/mitmproxy-ca-cert.pem",
        systemProxyEnabled: false,
        generation: stillRunning ? currentGeneration : 0,
      }),
      stopImpl: async () => {
        stopAttempts += 1;
        if (stopAttempts === 1) {
          throw new Error("IPC stop failed");
        }
        stillRunning = false;
        currentGeneration = 0;
      },
    });
    const store = createProxyStore({ port });
    assert.equal(await store.startProxy(8899), true);

    assert.equal(await store.stopProxy(), false);
    const afterFailure = store.getSnapshot();
    assert.equal(
      afterFailure.runState,
      "running",
      "回读确认后端仍在运行时不得显示为 error，否则会隐藏可用的停止入口",
    );
    assert.equal(afterFailure.activePort, 8899);
    assert.match(afterFailure.lastError ?? "", /IPC stop failed/);
    assert.equal(port.calls.filter((call) => call.cmd === "proxy_status").length, 1);

    assert.equal(await store.stopProxy(), true);
    const afterRetry = store.getSnapshot();
    assert.equal(afterRetry.runState, "idle");
    assert.equal(afterRetry.activePort, null);
    assert.equal(afterRetry.lastError, null);
    assert.equal(stopAttempts, 2);
    store.dispose();
  });

  test("停止 IPC 报错且状态回读失败时明确标为未知错误", async () => {
    let firstStop = true;
    const port = createProxyTestPort({
      statusImpl: async () => {
        throw new Error("proxy_status unavailable");
      },
      stopImpl: async () => {
        if (firstStop) {
          firstStop = false;
          throw new Error("IPC stop failed");
        }
      },
    });
    const store = createProxyStore({ port });
    assert.equal(await store.startProxy(8899), true);

    assert.equal(await store.stopProxy(), false);
    const snapshot = store.getSnapshot();
    assert.equal(snapshot.runState, "error");
    assert.equal(snapshot.activePort, null);
    assert.match(snapshot.lastError ?? "", /IPC stop failed/);
    assert.match(snapshot.lastError ?? "", /proxy_status unavailable/);
    assert.match(snapshot.lastError ?? "", /状态未知/);
    store.dispose();
  });

  test("开启系统代理失败且回滚失败时同步后端待恢复状态，并可再次关闭重试", async () => {
    let pendingRestore = false;
    const port = createProxyTestPort({
      statusImpl: async () => ({
        running: true,
        port: 8899,
        mitmdump: "/opt/homebrew/bin/mitmdump",
        caPath: "/Users/demo/.mitmproxy/mitmproxy-ca-cert.pem",
        systemProxyEnabled: pendingRestore,
        generation: 1,
      }),
      setSystemProxyImpl: async ({ enable }) => {
        if (enable) {
          pendingRestore = true;
          throw new Error("设置系统代理失败：secure write failed；回滚失败：restore failed");
        }
        pendingRestore = false;
      },
    });
    const store = createProxyStore({ port });
    assert.equal(await store.startProxy(8899), true);
    assert.equal(await store.setSystemProxy(true), false);
    assert.equal(store.getSnapshot().systemProxyEnabled, true);
    assert.match(store.getSnapshot().lastError ?? "", /回滚失败/);

    assert.equal(await store.setSystemProxy(false), true);
    assert.equal(store.getSnapshot().systemProxyEnabled, false);
    assert.equal(
      port.calls.filter((call) => call.cmd === "proxy_set_system_proxy").length,
      2,
      "回滚失败后必须仍能向仍保留备份的后端发起关闭/重试恢复",
    );
    store.dispose();
  });

  test("系统代理代次过期后回读后端状态，并用新代次重试", async () => {
    let currentGeneration = 2;
    let rejectFirstEnable = true;
    const port = createProxyTestPort({
      startImpl: async () => 1,
      statusImpl: async () => ({
        running: true,
        port: 8899,
        mitmdump: "/opt/homebrew/bin/mitmdump",
        caPath: "/Users/demo/.mitmproxy/mitmproxy-ca-cert.pem",
        systemProxyEnabled: false,
        generation: currentGeneration,
      }),
      setSystemProxyImpl: async ({ enable, generation }) => {
        if (enable && rejectFirstEnable) {
          rejectFirstEnable = false;
          assert.equal(generation, 1);
          throw new Error("PROXY_STALE_GENERATION: 抓包代理已停止或重启");
        }
        assert.equal(generation, currentGeneration);
      },
    });
    const store = createProxyStore({ port });
    assert.equal(await store.startProxy(8899), true);
    assert.equal(await store.setSystemProxy(true), false);
    assert.equal(store.getSnapshot().runState, "running");
    assert.match(store.getSnapshot().lastError ?? "", /PROXY_STALE_GENERATION/);

    assert.equal(await store.setSystemProxy(true), true);
    const enableCalls = port.calls.filter(
      (call) => call.cmd === "proxy_set_system_proxy" && call.args.enable === true,
    );
    assert.deepEqual(
      enableCalls.map((call) => call.args.generation),
      [1, 2],
      "失败回读后应以后端最新代次重试，而不是继续发送旧代次",
    );
    store.dispose();
  });

  test("状态回读缺少有效运行代次时拒绝开启系统代理，不沿用旧代次", async () => {
    let statusGeneration = 1;
    const port = createProxyTestPort({
      statusImpl: async () => ({
        running: true,
        port: 8899,
        mitmdump: "/opt/homebrew/bin/mitmdump",
        caPath: "/Users/demo/.mitmproxy/mitmproxy-ca-cert.pem",
        systemProxyEnabled: false,
        generation: statusGeneration,
      }),
    });
    const store = createProxyStore({ port });
    assert.equal(await store.startProxy(8899), true);
    await store.refreshStatus();
    assert.equal(await store.setSystemProxy(true), true);
    assert.equal(await store.setSystemProxy(false), true);

    statusGeneration = 0;
    await store.refreshStatus();
    const callsBefore = port.calls.length;
    assert.equal(await store.setSystemProxy(true), false);
    assert.match(store.getSnapshot().lastError ?? "", /运行代次尚未就绪/);
    assert.equal(
      port.calls.slice(callsBefore).some((call) => call.cmd === "proxy_set_system_proxy"),
      false,
      "无效状态代次不得回退使用上一轮代次",
    );
    store.dispose();
  });

  test("旧 refreshStatus 响应不得覆盖刚完成的启停和系统代理切换", async () => {
    let resolveOldStatus;
    const oldStatus = new Promise((resolve) => {
      resolveOldStatus = resolve;
    });
    let deferStatus = false;
    const port = createProxyTestPort({
      statusImpl: async () => {
        if (deferStatus) {
          return oldStatus;
        }
        return {
          running: true,
          port: 8899,
          mitmdump: "/opt/homebrew/bin/mitmdump",
          caPath: "/Users/demo/.mitmproxy/mitmproxy-ca-cert.pem",
          systemProxyEnabled: false,
          generation: 1,
        };
      },
    });
    const store = createProxyStore({ port });
    assert.equal(await store.startProxy(8899), true);

    deferStatus = true;
    const staleRefresh = store.refreshStatus();
    assert.equal(store.getSnapshot().checking, true);
    assert.equal(await store.stopProxy(), true);
    assert.equal(store.getSnapshot().runState, "idle");
    resolveOldStatus({
      running: true,
      port: 8899,
      mitmdump: "/opt/homebrew/bin/mitmdump",
      caPath: "/Users/demo/.mitmproxy/mitmproxy-ca-cert.pem",
      systemProxyEnabled: true,
      generation: 1,
    });
    await staleRefresh;
    assert.equal(store.getSnapshot().runState, "idle");
    assert.equal(store.getSnapshot().activePort, null);
    assert.equal(store.getSnapshot().systemProxyEnabled, false);
    assert.equal(store.getSnapshot().checking, false);
    store.dispose();

    let resolveOldProxyStatus;
    const oldProxyStatus = new Promise((resolve) => {
      resolveOldProxyStatus = resolve;
    });
    const proxyPort = createProxyTestPort({
      statusImpl: async () =>
        oldProxyStatus,
    });
    const proxyStore = createProxyStore({ port: proxyPort });
    assert.equal(await proxyStore.startProxy(8899), true);
    assert.equal(await proxyStore.setSystemProxy(true), true);
    const staleProxyRefresh = proxyStore.refreshStatus();
    assert.equal(await proxyStore.setSystemProxy(false), true);
    resolveOldProxyStatus({
      running: true,
      port: 8899,
      mitmdump: "/opt/homebrew/bin/mitmdump",
      caPath: "/Users/demo/.mitmproxy/mitmproxy-ca-cert.pem",
      systemProxyEnabled: true,
      generation: 1,
    });
    await staleProxyRefresh;
    assert.equal(proxyStore.getSnapshot().systemProxyEnabled, false);
    proxyStore.dispose();
  });

  test("初始刷新悬挂时禁止启动，失败后回读真实 running/port/generation", async () => {
    const initialStatus = deferred();
    let statusCalls = 0;
    const port = createProxyTestPort({
      statusImpl: async () => {
        statusCalls += 1;
        if (statusCalls === 1) {
          return initialStatus.promise;
        }
        return {
          running: true,
          port: 8899,
          mitmdump: "/opt/homebrew/bin/mitmdump",
          caPath: "/Users/demo/.mitmproxy/mitmproxy-ca-cert.pem",
          systemProxyEnabled: false,
          generation: 7,
        };
      },
      startImpl: async () => {
        throw new Error("抓包代理已在运行");
      },
    });
    const store = createProxyStore({ port });
    const initialRefresh = store.refreshStatus();
    assert.equal(store.getSnapshot().checking, true);

    const root = parse(renderToStaticMarkup(h(ProxyPanel, { store })));
    const toggle = root.querySelector('[data-ol-settings-anchor="proxy:toggle"]');
    assert.ok(toggle, "代理启停按钮应存在");
    assert.notEqual(
      toggle.getAttribute("disabled"),
      null,
      "初始状态刷新尚未完成时不得允许无依据启动",
    );

    const started = await store.startProxy(8899);
    assert.equal(started, false);
    assert.equal(store.getSnapshot().runState, "running");
    assert.equal(store.getSnapshot().activePort, 8899);
    assert.equal(store.getSnapshot().checking, false);
    assert.match(store.getSnapshot().lastError ?? "", /已在运行/);
    assert.equal(statusCalls, 2);

    assert.equal(await store.setSystemProxy(true), true);
    const systemProxyCall = port.calls.find(
      (call) => call.cmd === "proxy_set_system_proxy" && call.args.enable === true,
    );
    assert.equal(
      systemProxyCall?.args.generation,
      7,
      "启动失败回读后必须采用后端真实运行代次",
    );

    initialStatus.resolve({
      running: false,
      port: 0,
      mitmdump: "/opt/homebrew/bin/mitmdump",
      caPath: "/Users/demo/.mitmproxy/mitmproxy-ca-cert.pem",
      systemProxyEnabled: false,
      generation: 0,
    });
    await initialRefresh;
    assert.equal(store.getSnapshot().runState, "running");
    assert.equal(store.getSnapshot().activePort, 8899);
    assert.equal(store.getSnapshot().systemProxyEnabled, true);
    assert.equal(store.getSnapshot().checking, false);
    store.dispose();
  });

  test("初始刷新悬挂时启动失败可回读待恢复系统代理并重试关闭", async () => {
    const initialStatus = deferred();
    let statusCalls = 0;
    let pendingRestore = true;
    const port = createProxyTestPort({
      statusImpl: async () => {
        statusCalls += 1;
        if (statusCalls === 1) {
          return initialStatus.promise;
        }
        return {
          running: false,
          port: 0,
          mitmdump: "/opt/homebrew/bin/mitmdump",
          caPath: "/Users/demo/.mitmproxy/mitmproxy-ca-cert.pem",
          systemProxyEnabled: pendingRestore,
          generation: 0,
        };
      },
      startImpl: async () => {
        throw new Error(
          "系统代理仍处于待恢复状态，请先关闭系统代理或重试恢复，再启动抓包。",
        );
      },
      setSystemProxyImpl: async ({ enable }) => {
        assert.equal(enable, false);
        pendingRestore = false;
      },
    });
    const store = createProxyStore({ port });
    const initialRefresh = store.refreshStatus();
    assert.equal(store.getSnapshot().checking, true);

    assert.equal(await store.startProxy(8899), false);
    assert.equal(store.getSnapshot().runState, "idle");
    assert.equal(store.getSnapshot().activePort, null);
    assert.equal(store.getSnapshot().systemProxyEnabled, true);
    assert.match(store.getSnapshot().lastError ?? "", /待恢复状态/);
    assert.equal(statusCalls, 2);

    assert.equal(await store.setSystemProxy(false), true);
    assert.equal(store.getSnapshot().systemProxyEnabled, false);
    assert.equal(
      port.calls.filter(
        (call) => call.cmd === "proxy_set_system_proxy" && call.args.enable === false,
      ).length,
      1,
      "回读发现待恢复系统代理后必须保留关闭重试路径",
    );

    initialStatus.resolve({
      running: false,
      port: 0,
      mitmdump: "/opt/homebrew/bin/mitmdump",
      caPath: "/Users/demo/.mitmproxy/mitmproxy-ca-cert.pem",
      systemProxyEnabled: true,
      generation: 0,
    });
    await initialRefresh;
    assert.equal(store.getSnapshot().systemProxyEnabled, false);
    assert.equal(store.getSnapshot().checking, false);
    store.dispose();
  });

  test("启动失败且状态回读失败时保留原始错误并明确状态未知", async () => {
    const initialStatus = deferred();
    let statusCalls = 0;
    const port = createProxyTestPort({
      statusImpl: async () => {
        statusCalls += 1;
        if (statusCalls === 1) {
          return initialStatus.promise;
        }
        throw new Error("proxy_status unavailable");
      },
      startImpl: async () => {
        throw new Error("抓包代理已在运行");
      },
    });
    const store = createProxyStore({ port });
    const initialRefresh = store.refreshStatus();
    assert.equal(store.getSnapshot().checking, true);

    assert.equal(await store.startProxy(8899), false);
    const failed = store.getSnapshot();
    assert.equal(failed.runState, "error");
    assert.equal(failed.activePort, null);
    assert.equal(failed.checking, false);
    assert.match(failed.lastError ?? "", /抓包代理已在运行/);
    assert.match(failed.lastError ?? "", /proxy_status unavailable/);
    assert.match(failed.lastError ?? "", /状态未知/);
    assert.equal(statusCalls, 2);

    initialStatus.resolve({
      running: false,
      port: 0,
      mitmdump: "/opt/homebrew/bin/mitmdump",
      caPath: "/Users/demo/.mitmproxy/mitmproxy-ca-cert.pem",
      systemProxyEnabled: false,
      generation: 0,
    });
    await initialRefresh;
    assert.equal(store.getSnapshot().runState, "error");
    assert.match(store.getSnapshot().lastError ?? "", /状态未知/);
    assert.equal(store.getSnapshot().checking, false);
    store.dispose();
  });

  test("停止等待进行中的系统代理事务，期间刷新不抢读且最终恢复原配置", async () => {
    let releaseEnable;
    const enableGate = new Promise((resolve) => {
      releaseEnable = resolve;
    });
    const ordered = [];
    const port = createProxyTestPort({
      setSystemProxyImpl: async ({ enable }) => {
        ordered.push(`enable-start:${enable}`);
        await enableGate;
        ordered.push(`enable-end:${enable}`);
      },
      stopImpl: async () => {
        ordered.push("stop");
      },
    });
    const store = createProxyStore({ port });
    assert.equal(await store.startProxy(8899), true);

    const enabling = store.setSystemProxy(true);
    await new Promise((resolve) => setTimeout(resolve, 0));
    assert.equal(store.getSnapshot().busySystemProxy, true);
    assert.deepEqual(
      ordered,
      ["enable-start:true"],
      "系统代理事务应先进入后端调用",
    );

    const statusCalls = port.calls.filter((call) => call.cmd === "proxy_status").length;
    const stopping = store.stopProxy();
    await store.refreshStatus();
    assert.equal(
      port.calls.filter((call) => call.cmd === "proxy_status").length,
      statusCalls,
      "系统代理事务进行中时，环境刷新不得发出会污染状态的并发读取",
    );
    assert.equal(
      port.calls.some((call) => call.cmd === "proxy_stop"),
      false,
      "停止必须排在已开始的系统代理事务之后，不能与 networksetup 写入交叉",
    );

    releaseEnable();
    assert.equal(await enabling, true);
    assert.equal(await stopping, true);
    assert.deepEqual(ordered, [
      "enable-start:true",
      "enable-end:true",
      "stop",
    ]);
    assert.equal(store.getSnapshot().systemProxyEnabled, false);
    assert.equal(store.getSnapshot().busySystemProxy, false);
    store.dispose();
  });

  test("非桌面预览环境诚实拦截操作", async () => {
    const store = createProxyStore({ isDesktopRuntime: false });
    assert.equal(await store.checkAvailable(), false);
    assert.equal(await store.fetchCaPath(), null);
    assert.equal(await store.startProxy(8080), false);
    assert.equal(await store.stopProxy(), false);
    assert.equal(await store.setSystemProxy(true), false);
    assert.match(store.getSnapshot().lastError ?? "", /非桌面预览环境/);
    store.dispose();
  });
});

describe("P5-2 静态安全与设计规范校验", () => {
  const files = [
    "src-next/features/ssh/sshStore.ts",
    "src-next/features/ssh/SshPanel.tsx",
    "src-next/features/ssh/index.ts",
    "src-next/features/proxy/proxyStore.ts",
    "src-next/features/proxy/ProxyPanel.tsx",
    "src-next/features/proxy/index.ts",
  ];

  test("两模块零硬编码十六进制色值，纯 TS store 零 React/localStorage/JSX 桶依赖", () => {
    const hexRegex = /#[0-9a-fA-F]{3,8}\b/g;
    for (const rel of files) {
      const content = readFileSync(join(APP_ROOT, rel), "utf8");
      const matches = content.match(hexRegex) ?? [];
      assert.deepEqual(matches, [], `${rel} 不得包含硬编码十六进制色值: ${matches.join(", ")}`);
    }

    for (const rel of [
      "src-next/features/ssh/sshStore.ts",
      "src-next/features/proxy/proxyStore.ts",
    ]) {
      const content = readFileSync(join(APP_ROOT, rel), "utf8");
      assert.equal(/from\s+["']react["']/.test(content), false, `${rel} 不得导入 react`);
      assert.equal(
        /from\s+["']@\/shared["']|from\s+["']\.\.\/\.\.\/shared["']/.test(content),
        false,
        `${rel} 不得导入 shared 顶层 JSX 桶`,
      );
      // 去除注释后校验代码本身不触碰 Web Storage
      const codeOnly = content
        .replace(/\/\*[\s\S]*?\*\//g, "")
        .replace(/\/\/.*$/gm, "");
      assert.equal(/\blocalStorage\b|\bsessionStorage\b/.test(codeOnly), false, `${rel} 不得读写 Web Storage`);
    }

    const sshPanel = readFileSync(join(APP_ROOT, "src-next/features/ssh/SshPanel.tsx"), "utf8");
    assert.match(sshPanel, /setSecretDraft\(""\)/);
  });

  test("IPC 静态审计准确识别全部 7 条 ssh_* 与 6 条 proxy_*（共 13 条）真实调用", () => {
    const audited = auditNextIpc();
    const expected = [
      "proxy_available",
      "proxy_ca_path",
      "proxy_set_system_proxy",
      "proxy_start",
      "proxy_status",
      "proxy_stop",
      "ssh_config_read",
      "ssh_key_files",
      "ssh_open",
      "ssh_probe",
      "ssh_secret_delete",
      "ssh_secret_set",
      "ssh_secret_type",
    ];
    for (const cmd of expected) {
      assert.ok(
        Array.isArray(audited.commands[cmd]) && audited.commands[cmd].length > 0,
        `auditNextIpc 应检测到真实调用: ${cmd}`,
      );
    }
  });
});
