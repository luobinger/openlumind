import { describe, test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { register } from "tsx/esm/api";
import { auditNextIpc } from "../scripts/audit-next-ipc.mjs";

register();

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
      return (
        overrides.status ?? {
          running: false,
          port: 0,
          mitmdump: "/opt/homebrew/bin/mitmdump",
          caPath: "/Users/demo/.mitmproxy/mitmproxy-ca-cert.pem",
        }
      );
    },
    async start(args) {
      calls.push({ cmd: "proxy_start", port: args.port });
      channels.push(args.onFlow);
      if (overrides.startImpl) {
        return overrides.startImpl(args);
      }
    },
    async stop() {
      calls.push({ cmd: "proxy_stop" });
      if (overrides.stopImpl) {
        return overrides.stopImpl();
      }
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

    const stopped = await store.stopProxy();
    assert.equal(stopped, true);
    assert.equal(store.getSnapshot().runState, "idle");
    assert.equal(store.getSnapshot().activePort, null);

    // 启动报错透传
    failStart = true;
    const failedStart = await store.startProxy(8899);
    assert.equal(failedStart, false);
    assert.equal(store.getSnapshot().runState, "error");
    assert.match(store.getSnapshot().lastError ?? "", /未找到 mitmdump/);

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
