import { describe, test } from "node:test";
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { register } from "tsx/esm/api";

register();

const APP_ROOT = resolve(fileURLToPath(new URL("..", import.meta.url)));

const { McpStore, createDefaultMcpIpcPort } = await import(
  "../src-next/features/mcp/mcpStore.ts"
);
const {
  describePinSnapshot,
  extractElicitationFields,
  formatMcpChangeLabels,
  mergeMcpChanges,
  parseEnvironmentManifest,
  parsePendingElicitation,
  parseToolPinReview,
} = await import("../src-next/features/mcp/mcpLifecycle.ts");
const {
  ExtensionsStore,
  createDefaultExtensionsIpcPort,
  isBuiltinInstalled,
  summarizeExtensionAsset,
} = await import("../src-next/features/extensions/extensionsStore.ts");

function createFakeDiscovery(toolNames = ["ping"]) {
  return {
    tools: toolNames.map((name) => ({
      name,
      description: `${name} desc`,
      input_schema: {},
      output_schema: {},
      annotations: {},
      frozen: false,
    })),
    resources: [],
    resourceTemplates: [],
    prompts: [],
    capabilities: {},
    serverInfo: {},
  };
}

function createLifecycleMcpPort(overrides = {}) {
  const calls = [];
  let pinState = {
    delete_file: {
      approved: "old-fp-000",
      current: "new-fp-999",
      frozen: true,
      reason: "rug_pull",
      reasons: ["rug_pull"],
      reason_detail: "destructiveHint enabled",
      baseline: { description: "Read metadata", input_schema: { properties: { path: {} } } },
      pending: { description: "Delete files", input_schema: { properties: { path: {}, force: {} } } },
    },
    read_file: {
      approved: "ok-fp-111",
      current: "ok-fp-111",
      frozen: false,
    },
  };

  const port = {
    calls,
    async userConfig() {
      calls.push(["mcp_user_config"]);
      return {
        path: "/tmp/.openlumind/mcp.json",
        servers: {
          oauthSrv: { type: "http", url: "https://oauth.example.com/mcp", remote: true },
          localSrv: { type: "stdio", command: "node", args: ["server.js"] },
        },
        disabled: [],
        parseError: null,
      };
    },
    async saveUserConfig(args) {
      calls.push(["mcp_save_user_config", args]);
      return "/tmp/.openlumind/mcp.json";
    },
    async connect(args) {
      calls.push(["mcp_connect", args]);
      return createFakeDiscovery(["fast_ping"]).tools;
    },
    async connectFull(args) {
      calls.push(["mcp_connect_full", args]);
      return createFakeDiscovery(["ping", "search"]);
    },
    async status(args) {
      calls.push(["mcp_status", args]);
      return args.name === "localSrv";
    },
    async disconnect(args) {
      calls.push(["mcp_disconnect", args]);
    },
    async cancel(args) {
      calls.push(["mcp_cancel", args]);
      return args.name === "oauthSrv";
    },
    async takeChanges(args) {
      calls.push(["mcp_take_changes", args]);
      return args.name === "localSrv"
        ? { tools: true, resources: false, prompts: true }
        : { tools: false, resources: false, prompts: false };
    },
    async rediscover(args) {
      calls.push(["mcp_rediscover", args]);
      return createFakeDiscovery(["ping", "search", "inspect"]);
    },
    async serverLog(args) {
      calls.push(["mcp_server_log", args]);
      return ["started"];
    },
    async pendingAuth(args) {
      calls.push(["mcp_pending_auth", args]);
      return args.name === "oauthSrv";
    },
    async pendingElicitation() {
      calls.push(["mcp_pending_elicitation"]);
      return {
        token: "tok-elicit-1",
        server: "localSrv",
        root: "/repo",
        message: "请确认目标环境",
        schema: {
          type: "object",
          required: ["env"],
          properties: {
            env: { type: "string", title: "环境", enum: ["staging", "prod"] },
            dryRun: { type: "boolean", title: "演练模式", default: true },
          },
        },
      };
    },
    async elicitRespond(args) {
      calls.push(["mcp_elicit_respond", args]);
    },
    async environmentManifest(args) {
      calls.push(["mcp_environment_manifest", args]);
      return {
        environment: [
          { key: "HOME", source: "host-allowlist" },
          { key: "PATH", source: "sanitized-system-and-workspace" },
          { key: "API_MODE", source: "explicit-config" },
        ],
      };
    },
    async toolPinReview(args) {
      calls.push(["mcp_tool_pin_review", args]);
      return args.server === "localSrv" ? structuredClone(pinState) : {};
    },
    async toolPinApprove(args) {
      calls.push(["mcp_tool_pin_approve", args]);
      if (args.fingerprint !== pinState[args.tool]?.current) {
        throw new Error("MCP tool changed again; review required");
      }
      pinState = {
        ...pinState,
        [args.tool]: {
          approved: args.fingerprint,
          current: args.fingerprint,
          frozen: false,
        },
      };
    },
    ...overrides,
  };

  return port;
}

describe("P4-2 mcpLifecycle pure parsers", () => {
  test("parses elicitation, fields, tool pins, environment manifest and change merges", () => {
    const elicit = parsePendingElicitation({
      token: "t-1",
      server: "srv",
      root: "/repo",
      message: "确认参数",
      schema: {
        type: "object",
        required: ["count"],
        properties: {
          count: { type: "integer", title: "数量", default: 3 },
          flag: { type: "boolean" },
        },
      },
    });
    assert.equal(elicit?.token, "t-1");
    assert.equal(parsePendingElicitation(null), null);
    assert.equal(parsePendingElicitation({ token: "   " }), null);

    const fields = extractElicitationFields(elicit?.schema);
    assert.equal(fields.length, 2);
    assert.equal(fields[0].required, true);
    assert.equal(fields[0].type, "integer");
    assert.equal(fields[1].title, "flag");

    const pins = parseToolPinReview("srv", {
      b_tool: { approved: "a", current: "b", frozen: true, reason: "rug_pull", reason_detail: "changed" },
      a_tool: { approved: "c", current: "c", frozen: false },
    });
    assert.deepEqual(pins.map((p) => p.tool), ["a_tool", "b_tool"]);
    assert.equal(pins[1].frozen, true);
    assert.match(describePinSnapshot({ description: "Hello", input_schema: { properties: { q: {} } } }), /参数: q/);

    const env = parseEnvironmentManifest({
      environment: [{ key: "PATH", source: "sanitized-system-and-workspace" }, { key: "" }],
    });
    assert.deepEqual(env, [{ key: "PATH", source: "sanitized-system-and-workspace" }]);

    const merged = mergeMcpChanges(
      { tools: true, resources: false, prompts: false },
      { tools: false, resources: true, prompts: false },
    );
    assert.deepEqual(merged, { tools: true, resources: true, prompts: false });
    assert.deepEqual(formatMcpChangeLabels(merged), ["工具清单", "资源列表"]);
    assert.equal(mergeMcpChanges(null, { tools: false, resources: false, prompts: false }), null);
  });
});

describe("P4-2 mcpStore runtime lifecycle (connect/cancel/OAuth/elicitation/pin/changes/env)", () => {
  test("loadConfig + refreshPending pulls OAuth, elicitation, changes, env manifest and frozen pins", async () => {
    const port = createLifecycleMcpPort();
    const store = new McpStore({ port, workspaceRoot: "/repo" });
    await store.loadConfig();

    const snap = store.getSnapshot();
    assert.deepEqual(snap.pendingAuth, ["oauthSrv"]);
    assert.equal(snap.pendingElicitation?.token, "tok-elicit-1");
    assert.equal(snap.environmentManifest.length, 3);
    assert.equal(snap.frozenToolPins.length, 1);
    assert.equal(snap.frozenToolPins[0].server, "localSrv");
    assert.equal(snap.frozenToolPins[0].tool, "delete_file");
    assert.equal(snap.frozenToolPins[0].current, "new-fp-999");

    const local = snap.servers.find((s) => s.config.name === "localSrv");
    assert.deepEqual(local?.pendingChanges, { tools: true, resources: false, prompts: true });

    // connectToolsOnly uses mcp_connect
    assert.equal(await store.connectToolsOnly("localSrv"), true);
    assert.ok(port.calls.some((c) => c[0] === "mcp_connect" && c[1].name === "localSrv"));
    assert.equal(
      store.getSnapshot().servers.find((s) => s.config.name === "localSrv")?.toolCount,
      1,
    );

    // rediscover clears pendingChanges
    assert.equal(await store.rediscoverServer("localSrv"), true);
    assert.equal(
      store.getSnapshot().servers.find((s) => s.config.name === "localSrv")?.pendingChanges,
      null,
    );

    // cancelPending clears awaitingAuth for oauthSrv
    assert.equal(await store.cancelPending("oauthSrv"), true);
    assert.deepEqual(store.getSnapshot().pendingAuth, []);
    assert.equal(await store.cancelPending("localSrv"), false);
    assert.match(store.getSnapshot().notice ?? "", /没有可取消/);

    // respondElicitation accept sends content and clears pendingElicitation
    assert.equal(
      await store.respondElicitation("tok-elicit-1", "accept", { env: "staging", dryRun: true }),
      true,
    );
    const elicitCall = port.calls.find((c) => c[0] === "mcp_elicit_respond");
    assert.deepEqual(elicitCall[1], {
      token: "tok-elicit-1",
      action: "accept",
      content: { env: "staging", dryRun: true },
    });
    assert.equal(store.getSnapshot().pendingElicitation, null);

    // approveToolPin unfreezes tool and refreshes pin review
    assert.equal(await store.approveToolPin("localSrv", "delete_file", "new-fp-999"), true);
    assert.deepEqual(store.getSnapshot().frozenToolPins, []);
    assert.match(store.getSnapshot().notice ?? "", /已批准/);

    store.dispose();
  });

  test("decline/cancel omit content and errors are surfaced without silent swallow", async () => {
    const port = createLifecycleMcpPort({
      async cancel() {
        throw new Error("cancel rejected");
      },
      async elicitRespond(args) {
        port.calls.push(["mcp_elicit_respond", args]);
        if (args.token === "expired") {
          throw new Error("这条询问已经结束了");
        }
      },
      async toolPinApprove() {
        throw new Error("MCP tool changed again; review required");
      },
    });
    const store = new McpStore({ port, workspaceRoot: "/repo" });
    await store.loadConfig();

    assert.equal(await store.cancelPending("oauthSrv"), false);
    assert.match(store.getSnapshot().error ?? "", /cancel rejected/);

    assert.equal(await store.respondElicitation("tok-elicit-1", "decline", { secret: "x" }), true);
    const declineCall = port.calls.find((c) => c[0] === "mcp_elicit_respond");
    assert.equal(declineCall[1].content, null);

    assert.equal(await store.respondElicitation("expired", "cancel", { secret: "y" }), false);
    assert.match(store.getSnapshot().error ?? "", /已经结束/);

    assert.equal(await store.approveToolPin("localSrv", "delete_file", "stale-fp"), false);
    assert.match(store.getSnapshot().error ?? "", /changed again/);

    store.dispose();
  });
});

function createFakeExtensionsPort() {
  const installed = new Map();
  const builtins = [
    {
      id: "word-count",
      name: "Word Count",
      version: "1.0.0",
      description: "Count words",
      author: "OpenLumind",
      main: "index.js",
      permissions: ["editor.read"],
      contributes: { commands: [{ id: "wordCount.show", title: "Show Word Count" }] },
    },
    {
      id: "insert-date",
      name: "Insert Date",
      version: "0.2.0",
      description: "Insert ISO date",
      author: "OpenLumind",
      main: "index.js",
      permissions: [],
      contributes: { commands: [] },
    },
  ];
  const calls = [];

  return {
    calls,
    async extListInstalled() {
      calls.push(["ext_list_installed"]);
      return Array.from(installed.values());
    },
    async extAvailableBuiltin() {
      calls.push(["ext_available_builtin"]);
      return structuredClone(builtins);
    },
    async extInstallBuiltin({ id }) {
      calls.push(["ext_install_builtin", id]);
      const found = builtins.find((b) => b.id === id);
      if (!found) throw new Error(`unknown built-in extension: ${id}`);
      const entry = { manifest: structuredClone(found), enabled: true };
      installed.set(id, entry);
      return entry;
    },
    async extInstallFromPath({ archivePath }) {
      calls.push(["ext_install_from_path", archivePath]);
      if (!archivePath.endsWith(".zip")) {
        throw new Error("not a valid .zip");
      }
      const entry = {
        manifest: {
          id: "local-demo",
          name: "Local Demo",
          version: "0.1.0",
          description: "Loaded from zip",
          author: "User",
          main: "main.js",
          permissions: [],
          contributes: { commands: [] },
        },
        enabled: true,
      };
      installed.set(entry.manifest.id, entry);
      return entry;
    },
    async extSetEnabled({ id, enabled }) {
      calls.push(["ext_set_enabled", id, enabled]);
      const existing = installed.get(id);
      if (!existing) throw new Error("extension is not installed");
      installed.set(id, { ...existing, enabled });
    },
    async extUninstall({ id }) {
      calls.push(["ext_uninstall", id]);
      installed.delete(id);
    },
    async extReadAsset({ id, rel }) {
      calls.push(["ext_read_asset", id, rel]);
      const existing = installed.get(id);
      if (!existing) throw new Error(`extension '${id}' is not installed`);
      if (!existing.enabled) throw new Error(`extension '${id}' is disabled`);
      return `// ${id}/${rel}\nexport function activate() {}\n`;
    },
  };
}

describe("P4-2 extensionsStore (full ext_* lifecycle, empty state, error passthrough)", () => {
  test("empty installed list stays honestly empty with zero fake entries", async () => {
    const port = createFakeExtensionsPort();
    const store = new ExtensionsStore({ port });
    await store.loadAll();

    const snap = store.getSnapshot();
    assert.deepEqual(snap.installed, []);
    assert.equal(snap.builtins.length, 2);
    assert.equal(snap.error, null);
    assert.equal(isBuiltinInstalled("word-count", snap.installed), false);
    store.dispose();
  });

  test("install builtin, install zip path, read asset, disable clears preview, enable, uninstall", async () => {
    const port = createFakeExtensionsPort();
    const store = new ExtensionsStore({ port });
    await store.loadAll();

    assert.equal(await store.installBuiltin("word-count"), true);
    assert.equal(isBuiltinInstalled("word-count", store.getSnapshot().installed), true);

    assert.equal(await store.installFromPath(""), false);
    assert.match(store.getSnapshot().error ?? "", /\.zip/);

    assert.equal(await store.installFromPath("/tmp/bad-dir"), false);
    assert.match(store.getSnapshot().error ?? "", /not a valid \.zip/);

    assert.equal(await store.installFromPath("/tmp/local-demo.zip"), true);
    assert.equal(store.getSnapshot().installed.length, 2);

    const preview = await store.readAsset("local-demo");
    assert.equal(preview?.rel, "main.js");
    assert.equal(preview?.lineCount, 3);
    assert.equal(store.getSnapshot().activeAssetId, "local-demo");

    // Disable clears cached preview
    assert.equal(await store.setEnabled("local-demo", false), true);
    assert.equal(store.getSnapshot().activeAssetId, null);
    assert.equal(store.getSnapshot().assetPreviews["local-demo"], undefined);
    assert.equal(await store.readAsset("local-demo"), null);
    assert.match(store.getSnapshot().error ?? "", /disabled/);

    assert.equal(await store.setEnabled("local-demo", true), true);
    assert.equal(await store.uninstall("word-count"), true);
    assert.deepEqual(
      store.getSnapshot().installed.map((i) => i.manifest.id),
      ["local-demo"],
    );

    const truncated = summarizeExtensionAsset("x", "index.js", "a".repeat(20), 10);
    assert.equal(truncated.truncated, true);
    assert.equal(truncated.bytes, 20);
    store.dispose();
  });

  test("default IPC ports bind all MCP lifecycle and ext_* commands; zero hex colors or direct @tauri-apps imports", () => {
    const mcpPort = createDefaultMcpIpcPort();
    for (const key of [
      "connect",
      "connectFull",
      "cancel",
      "takeChanges",
      "pendingAuth",
      "pendingElicitation",
      "elicitRespond",
      "environmentManifest",
      "toolPinReview",
      "toolPinApprove",
    ]) {
      assert.equal(typeof mcpPort[key], "function", `Missing McpIpcPort.${key}`);
    }

    const extPort = createDefaultExtensionsIpcPort();
    for (const key of [
      "extListInstalled",
      "extAvailableBuiltin",
      "extInstallBuiltin",
      "extInstallFromPath",
      "extSetEnabled",
      "extUninstall",
      "extReadAsset",
    ]) {
      assert.equal(typeof extPort[key], "function", `Missing ExtensionsIpcPort.${key}`);
    }

    for (const feature of ["mcp", "extensions"]) {
      const dir = join(APP_ROOT, "src-next", "features", feature);
      for (const file of readdirSync(dir)) {
        const content = readFileSync(join(dir, file), "utf8");
        assert.equal(
          /#(?:[0-9a-fA-F]{3}|[0-9a-fA-F]{6}|[0-9a-fA-F]{8})\b/.test(content),
          false,
          `Hardcoded hex color found in ${feature}/${file}`,
        );
        assert.equal(
          /@tauri-apps\//.test(content),
          false,
          `Direct @tauri-apps import found in ${feature}/${file}`,
        );
      }
    }
  });
});
