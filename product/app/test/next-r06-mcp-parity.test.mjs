// R06 MCP 原版对齐：无工作区仍运行全局服务、编辑后断开重连、销毁旧状态并展示服务日志。
import { describe, test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { registerHooks } from "node:module";
import { register } from "tsx/esm/api";
import React, { createElement as h } from "react";
import { renderToStaticMarkup as render } from "react-dom/server";
import { parse } from "node-html-parser";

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

const APP_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const readSource = (rel) => readFileSync(join(APP_ROOT, "src-next", rel), "utf8");
const mount = (component, props = {}) => parse(render(h(component, props)));

const { McpStore } = await import("../src-next/features/mcp/mcpStore.ts");
const { McpSettingsView } = await import("../src-next/features/mcp/McpSettingsView.tsx");
const { handleMcpServerConfigTool } = await import(
  "../src-next/features/agent/priorityToolHandlers.ts"
);

function discovery(toolNames = ["ping"]) {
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

function createPort(options = {}) {
  const calls = [];
  let revision = 0;
  const nextRevision = () => `rev-${++revision}`;
  let disk = structuredClone(
    options.initial ?? {
      path: "/tmp/.openlumind/mcp.json",
      servers: {
        global: { type: "stdio", command: "node", args: ["server.js"] },
      },
      disabled: [],
      parseError: null,
    },
  );
  disk.revision = typeof disk.revision === "string" ? disk.revision : nextRevision();
  let pinned = options.pinned ?? false;
  let failSave = options.failSave ?? false;
  let beforeSaveImpl = options.beforeSave ?? null;
  let connectFullImpl = options.connectFullImpl ?? null;
  let serverLogImpl = options.serverLogImpl ?? null;
  let disconnectImpl = options.disconnectImpl ?? null;
  let cancelImpl = options.cancelImpl ?? null;
  let pendingAuthImpl = options.pendingAuthImpl ?? null;
  let takeChangesImpl = options.takeChangesImpl ?? null;
  let toolPinReviewImpl = options.toolPinReviewImpl ?? null;
  let toolPinApproveImpl = options.toolPinApproveImpl ?? null;

  const port = {
    calls,
    set failSave(value) {
      failSave = Boolean(value);
    },
    set beforeSave(value) {
      beforeSaveImpl = value;
    },
    set connectFullImpl(value) {
      connectFullImpl = value;
    },
    set serverLogImpl(value) {
      serverLogImpl = value;
    },
    set disconnectImpl(value) {
      disconnectImpl = value;
    },
    set cancelImpl(value) {
      cancelImpl = value;
    },
    set pendingAuthImpl(value) {
      pendingAuthImpl = value;
    },
    set takeChangesImpl(value) {
      takeChangesImpl = value;
    },
    set toolPinReviewImpl(value) {
      toolPinReviewImpl = value;
    },
    set toolPinApproveImpl(value) {
      toolPinApproveImpl = value;
    },
    setDisabled(names) {
      disk.disabled = [...names];
      disk.revision = nextRevision();
    },
    mutateDisk(updater) {
      updater(disk);
      disk.revision = nextRevision();
    },
    async userConfig() {
      calls.push(["mcp_user_config"]);
      return structuredClone(disk);
    },
    async saveUserConfig(args) {
      calls.push(["mcp_save_user_config", args]);
      if (beforeSaveImpl) await beforeSaveImpl(args, port);
      if (failSave) throw new Error("save denied");
      if (
        typeof args.expectedRevision === "string" &&
        args.expectedRevision !== disk.revision
      ) {
        throw new Error(
          `MCP_CONFIG_CONFLICT: expected ${args.expectedRevision}, got ${disk.revision}`,
        );
      }
      const parsed = JSON.parse(args.text);
      disk = {
        path: disk.path,
        servers: parsed.mcpServers ?? {},
        disabled: parsed.disabled ?? [],
        parseError: null,
        revision: nextRevision(),
      };
      return disk.path;
    },
    async connectFull(args) {
      calls.push(["mcp_connect_full", args]);
      if (connectFullImpl) return connectFullImpl(args);
      return discovery(["ping", "search"]);
    },
    async status(args) {
      calls.push(["mcp_status", args]);
      return true;
    },
    async disconnect(args) {
      calls.push(["mcp_disconnect", args]);
      if (disconnectImpl) return disconnectImpl(args);
    },
    async cancel(args) {
      calls.push(["mcp_cancel", args]);
      if (cancelImpl) return cancelImpl(args);
      return true;
    },
    async rediscover(args) {
      calls.push(["mcp_rediscover", args]);
      return discovery(["ping", "search", "inspect"]);
    },
    async serverLog(args) {
      calls.push(["mcp_server_log", args]);
      if (serverLogImpl) return serverLogImpl(args);
      return ["server ready", "tool registered"];
    },
    async pendingAuth(args) {
      calls.push(["mcp_pending_auth", args]);
      if (pendingAuthImpl) return pendingAuthImpl(args);
      return false;
    },
    async takeChanges(args) {
      calls.push(["mcp_take_changes", args]);
      if (takeChangesImpl) return takeChangesImpl(args);
      return { tools: false, resources: false, prompts: false };
    },
    async toolPinReview(args) {
      calls.push(["mcp_tool_pin_review", args]);
      if (toolPinReviewImpl) return toolPinReviewImpl(args);
      return pinned
        ? {
            ping: {
              approved: "old-fp",
              current: "new-fp",
              frozen: true,
              reason: "rug_pull",
            },
          }
        : {};
    },
    async toolPinApprove(args) {
      calls.push(["mcp_tool_pin_approve", args]);
      if (toolPinApproveImpl) return toolPinApproveImpl(args);
      pinned = false;
    },
  };

  return port;
}

function deferred() {
  let resolve;
  let reject;
  const promise = new Promise((ok, fail) => {
    resolve = ok;
    reject = fail;
  });
  return { promise, resolve, reject };
}

function makeMcpToolHelpers(raw) {
  return {
    operationId: "op-mcp-test",
    toolName: "mcp_server",
    call: { type: "mcp_server", ...raw },
    raw,
    workspaceRoot: "",
    resolvePath: (value) => value ?? null,
    ok(content, options = {}) {
      return {
        ok: true,
        status: "executed",
        attempted: true,
        mutated: Boolean(options.mutated),
        content,
        raw: options.raw,
      };
    },
    fail(code, message, options = {}) {
      return {
        ok: false,
        status: "failed",
        attempted: options.attempted !== false,
        mutated: false,
        content: message,
        failure: { code, message, attempted: options.attempted !== false },
        raw: options.raw,
      };
    },
  };
}

async function waitFor(predicate, label) {
  for (let i = 0; i < 100; i += 1) {
    if (predicate()) return;
    await new Promise((resolve) => setImmediate(resolve));
  }
  assert.fail(`等待超时：${label}`);
}

describe("R06 MCP：空工作区全局服务", () => {
  test("未打开工作区时仍可探测、连接、拉日志、重发现、取消、断开和审批工具钉扎", async () => {
    const port = createPort({ pinned: true });
    const store = new McpStore({ port, workspaceRoot: "" });
    await store.loadConfig();

    assert.ok(
      port.calls.some(([name, args]) => name === "mcp_status" && args.root === ""),
      "无人工作区时应按空根探测全局服务状态",
    );
    assert.ok(
      port.calls.some(([name, args]) => name === "mcp_tool_pin_review" && args.root === ""),
      "空根仍需读取全局工具钉扎状态",
    );

    assert.equal(await store.connectServer("global"), true);
    assert.ok(
      port.calls.some(
        ([name, args]) => name === "mcp_connect_full" && args.name === "global" && args.root === "",
      ),
    );
    assert.equal((await store.loadServerLog("global")).length, 2);
    assert.ok(
      port.calls.some(
        ([name, args]) => name === "mcp_server_log" && args.name === "global" && args.root === "",
      ),
    );
    assert.equal(await store.rediscoverServer("global"), true);
    assert.ok(
      port.calls.some(
        ([name, args]) => name === "mcp_rediscover" && args.name === "global" && args.root === "",
      ),
    );
    assert.equal(await store.cancelPending("global"), true);
    assert.ok(
      port.calls.some(
        ([name, args]) => name === "mcp_cancel" && args.name === "global" && args.root === "",
      ),
    );
    assert.equal(await store.approveToolPin("global", "ping", "new-fp"), true);
    assert.ok(
      port.calls.some(
        ([name, args]) =>
          name === "mcp_tool_pin_approve" &&
          args.server === "global" &&
          args.tool === "ping" &&
          args.root === "",
      ),
    );
    assert.equal(await store.disconnectServer("global"), true);
    assert.ok(
      port.calls.some(
        ([name, args]) => name === "mcp_disconnect" && args.name === "global" && args.root === "",
      ),
    );
    store.dispose();
  });

  test("视图在空工作区不再禁用连接、重新发现或断开按钮，并提供服务日志入口", async () => {
    const port = createPort();
    const store = new McpStore({ port, workspaceRoot: "" });
    await store.loadConfig();
    const root = mount(McpSettingsView, { store });
    const buttons = root.querySelectorAll("button");
    const findButton = (label) => buttons.find((button) => button.textContent.includes(label));

    assert.equal(findButton("连接")?.getAttribute("disabled"), undefined);
    assert.equal(findButton("重新发现")?.getAttribute("disabled"), undefined);
    assert.equal(findButton("断开")?.getAttribute("disabled"), undefined);
    assert.ok(findButton("查看日志"), "应渲染原版缺失的服务日志入口");
    assert.match(readSource("features/mcp/McpSettingsView.tsx"), /data-ol-mcp-log=/);
    store.dispose();
  });
});

describe("R06 MCP：编辑与状态清理", () => {
  test("改名和同名校验均先保存新配置、断开旧会话，再用新命令重连并恢复停用记录", async () => {
    const port = createPort({
      initial: {
        path: "/tmp/.openlumind/mcp.json",
        servers: {
          old: { type: "stdio", command: "node", args: ["old.js"] },
        },
        disabled: ["old", "orphan"],
        parseError: null,
      },
    });
    const store = new McpStore({ port, workspaceRoot: "" });
    await store.loadConfig();
    port.calls.length = 0;

    assert.equal(
      await store.upsertServer(
        { name: "renamed", transport: "stdio", command: "node", args: ["new.js"] },
        { previousName: "old" },
      ),
      true,
    );
    const saveIndex = port.calls.findIndex(([name]) => name === "mcp_save_user_config");
    const disconnectIndex = port.calls.findIndex(
      ([name, args]) => name === "mcp_disconnect" && args.name === "old",
    );
    const connectIndex = port.calls.findIndex(
      ([name, args]) => name === "mcp_connect_full" && args.name === "renamed",
    );
    assert.ok(
      saveIndex >= 0 && disconnectIndex > saveIndex && connectIndex > disconnectIndex,
      JSON.stringify({ saveIndex, disconnectIndex, connectIndex, calls: port.calls.map(([n]) => n) }),
    );
    assert.equal(port.calls[connectIndex][1].root, "");
    assert.deepEqual(port.calls[connectIndex][1].args, ["new.js"]);
    assert.deepEqual(store.getSnapshot().disabled, ["orphan"], "编辑同一记录时应恢复停用项");
    assert.equal(
      store.getSnapshot().servers.find((entry) => entry.config.name === "renamed")?.state,
      "connected",
    );

    port.calls.length = 0;
    assert.equal(
      await store.upsertServer(
        { name: "renamed", transport: "stdio", command: "node", args: ["updated.js"] },
        { previousName: "renamed" },
      ),
      true,
    );
    const secondConnect = port.calls.find(
      ([name, args]) => name === "mcp_connect_full" && args.name === "renamed",
    );
    assert.deepEqual(secondConnect?.[1].args, ["updated.js"]);
    assert.ok(
      port.calls.some(
        ([name, args]) => name === "mcp_disconnect" && args.name === "renamed",
      ),
    );
    store.dispose();
  });

  test("停用记录按名称忽略大小写匹配，恢复启用后自动连接", async () => {
    const port = createPort({
      initial: {
        path: "/tmp/.openlumind/mcp.json",
        servers: {
          global: { type: "stdio", command: "node", args: ["server.js"] },
        },
        disabled: ["GlObAl"],
        parseError: null,
      },
    });
    const store = new McpStore({ port, workspaceRoot: "" });
    await store.loadConfig();
    assert.equal(store.getSnapshot().servers[0].enabled, false);
    port.calls.length = 0;

    assert.equal(await store.setServerEnabled("global", true), true);
    const saveIndex = port.calls.findIndex(([name]) => name === "mcp_save_user_config");
    const connectIndex = port.calls.findIndex(([name]) => name === "mcp_connect_full");
    assert.ok(saveIndex >= 0 && connectIndex > saveIndex, JSON.stringify(port.calls));
    assert.deepEqual(store.getSnapshot().disabled, []);
    assert.equal(store.getSnapshot().servers[0].enabled, true);
    assert.equal(store.getSnapshot().servers[0].state, "connected");
    store.dispose();
  });

  test("新配置拒绝仅大小写不同的重名，已有冲突记录只按精确名称停用且不串生命周期", async () => {
    const globalConnect = deferred();
    const port = createPort({
      initial: {
        path: "/tmp/.openlumind/mcp.json",
        servers: {
          global: { type: "stdio", command: "node", args: ["one.js"] },
          Global: { type: "stdio", command: "node", args: ["two.js"] },
        },
        disabled: ["Global"],
        parseError: null,
      },
      connectFullImpl: ({ name }) =>
        name === "global" ? globalConnect.promise : Promise.resolve(discovery(["global_tool"])),
    });
    const store = new McpStore({ port, workspaceRoot: "" });
    await store.loadConfig();

    const byName = () =>
      Object.fromEntries(store.getSnapshot().servers.map((entry) => [entry.config.name, entry]));
    assert.equal(byName().global.enabled, true);
    assert.equal(byName().Global.enabled, false);
    assert.equal(
      await store.upsertServer({
        name: "gLoBaL",
        transport: "stdio",
        command: "node",
        args: ["duplicate.js"],
      }),
      false,
      "新建配置必须拒绝仅大小写不同的重名",
    );
    assert.match(store.getSnapshot().error ?? "", /已存在/);

    const connectingGlobal = store.connectServer("global");
    assert.equal(await store.setServerEnabled("Global", true), true);
    globalConnect.resolve(discovery(["still_mine"]));
    assert.equal(
      await connectingGlobal,
      true,
      "禁用 Global 不得推进 global 的生命周期版本并丢弃其连接结果",
    );
    assert.equal(byName().global.state, "connected");
    assert.equal(byName().Global.enabled, true);
    assert.equal(await store.setServerEnabled("Global", false), true);
    assert.equal(byName().Global.enabled, false);
    assert.equal(byName().global.enabled, true);
    const persisted = JSON.parse(
      port.calls
        .filter(([name]) => name === "mcp_save_user_config")
        .at(-1)[1].text,
    );
    assert.deepEqual(persisted.disabled, ["Global"]);
    assert.deepEqual(
      port.calls
        .filter(([name]) => name === "mcp_save_user_config")
        .at(-1)?.[1]?.expectedRevision?.startsWith("rev-"),
      true,
    );
    store.dispose();
  });

  test("CAS 冲突后重读并重放单操作，保留并发写入的其他服务", async () => {
    const port = createPort({
      initial: {
        path: "/tmp/.openlumind/mcp.json",
        servers: {
          existing: { type: "stdio", command: "node", args: ["existing.js"] },
        },
        disabled: [],
        parseError: null,
      },
    });
    let injected = false;
    port.beforeSave = async (_args, currentPort) => {
      if (injected) return;
      injected = true;
      currentPort.mutateDisk((disk) => {
        disk.servers = {
          ...disk.servers,
          addedByOther: { type: "stdio", command: "node", args: ["other.js"] },
        };
      });
    };
    const store = new McpStore({ port, workspaceRoot: "" });
    await store.loadConfig();

    assert.equal(
      await store.upsertServer({
        name: "mine",
        transport: "stdio",
        command: "node",
        args: ["mine.js"],
      }),
      true,
    );
    const saves = port.calls.filter(([name]) => name === "mcp_save_user_config");
    assert.equal(saves.length, 2, "首次冲突后应重新读取并重放一次");
    assert.notEqual(saves[0][1].expectedRevision, saves[1][1].expectedRevision);
    assert.deepEqual(
      store.getSnapshot().servers.map((entry) => entry.config.name).sort(),
      ["addedByOther", "existing", "mine"],
      "最终内存状态也必须采用重放后的完整配置",
    );
    const persisted = JSON.parse(saves[1][1].text);
    assert.deepEqual(Object.keys(persisted.mcpServers).sort(), [
      "addedByOther",
      "existing",
      "mine",
    ]);
    store.dispose();
  });

  test("force 不绕过 expectedRevision，持续冲突时有限重试并保留旧会话", async () => {
    const port = createPort();
    let mutations = 0;
    port.beforeSave = async (_args, currentPort) => {
      mutations += 1;
      currentPort.mutateDisk((disk) => {
        disk.servers = {
          ...disk.servers,
          [`other-${mutations}`]: {
            type: "stdio",
            command: "node",
            args: [`${mutations}.js`],
          },
        };
      });
    };
    const store = new McpStore({ port, workspaceRoot: "" });
    await store.loadConfig();
    port.calls.length = 0;

    assert.equal(
      await store.upsertServer(
        {
          name: "global",
          transport: "stdio",
          command: "node",
          args: ["changed.js"],
        },
        { previousName: "global", force: true },
      ),
      false,
    );
    const saves = port.calls.filter(([name]) => name === "mcp_save_user_config");
    assert.equal(saves.length, 5);
    assert.ok(saves.every(([, args]) => typeof args.expectedRevision === "string"));
    assert.ok(saves.every(([, args]) => args.force === true));
    assert.equal(
      port.calls.some(([name]) => name === "mcp_disconnect"),
      false,
      "CAS 最终失败时不得提前断开仍在工作的旧会话",
    );
    assert.match(store.getSnapshot().error ?? "", /MCP_CONFIG_CONFLICT/);
    store.dispose();
  });

  test("连接中或空闲时删除/禁用也会清理后端，迟到的连接结果不复活已删记录", async () => {
    let resolveConnect;
    const lateConnect = new Promise((resolve) => {
      resolveConnect = resolve;
    });
    const port = createPort({
      connectFullImpl: async () => lateConnect,
    });
    const store = new McpStore({ port, workspaceRoot: "" });
    await store.loadConfig();
    const pendingConnect = store.connectServer("global");
    assert.equal(store.getSnapshot().servers[0].state, "connecting");
    port.calls.length = 0;

    assert.equal(await store.removeServer("global"), true);
    assert.ok(
      port.calls.some(([name, args]) => name === "mcp_disconnect" && args.name === "global"),
    );
    resolveConnect(discovery(["late"]));
    assert.equal(await pendingConnect, false);
    assert.equal(store.getSnapshot().servers.length, 0);
    store.dispose();

    const idlePort = createPort();
    const idleStore = new McpStore({ port: idlePort, workspaceRoot: "" });
    await idleStore.loadConfig();
    idlePort.calls.length = 0;
    assert.equal(await idleStore.setServerEnabled("global", false), true);
    assert.ok(
      idlePort.calls.some(
        ([name, args]) => name === "mcp_disconnect" && args.name === "global",
      ),
      "状态仍为 idle 时禁用也必须清理可能已拉起的后端会话",
    );
    idleStore.dispose();
  });

  test("读取服务日志失败时保留错误态，不伪装成暂无日志", async () => {
    const port = createPort({
      serverLogImpl: async () => {
        throw new Error("permission denied");
      },
    });
    const store = new McpStore({ port, workspaceRoot: "" });
    await store.loadConfig();
    assert.deepEqual(await store.loadServerLog("global"), []);
    assert.match(store.getSnapshot().servers[0].serverLogError ?? "", /permission denied/);
    assert.match(store.getSnapshot().error ?? "", /读取「global」服务日志失败/);
    assert.match(
      readSource("features/mcp/McpSettingsView.tsx"),
      /entry\.serverLogError/,
      "日志区域必须展示真实错误，而不是固定回落为暂无日志",
    );
    store.dispose();
  });

  test("配置保存失败时不断开旧会话；禁用后清除冻结工具审批状态", async () => {
    const port = createPort({
      initial: {
        path: "/tmp/.openlumind/mcp.json",
        servers: {
          global: { type: "stdio", command: "node", args: ["server.js"] },
        },
        disabled: [],
        parseError: null,
      },
      failSave: true,
      pinned: true,
    });
    const store = new McpStore({ port, workspaceRoot: "" });
    await store.loadConfig();
    await store.connectServer("global");
    port.calls.length = 0;

    assert.equal(
      await store.upsertServer(
        { name: "global", transport: "stdio", command: "node", args: ["changed.js"] },
        { previousName: "global" },
      ),
      false,
    );
    assert.equal(
      port.calls.some(([name]) => name === "mcp_disconnect"),
      false,
      "持久化失败不得提前破坏仍有效的旧会话",
    );

    port.failSave = undefined;
    port.calls.length = 0;
    await store.connectServer("global");
    assert.equal(store.getSnapshot().frozenToolPins.length, 1);
    assert.equal(await store.setServerEnabled("global", false), true);
    assert.equal(store.getSnapshot().frozenToolPins.length, 0);
    store.dispose();
  });
});

describe("R06 MCP：连接取消与迟到结果隔离", () => {
  test("禁用、删除、改名先落前端状态，旧连接迟到失败不得覆盖", async () => {
    const lateConnect = deferred();
    const lateDisconnect = deferred();
    const port = createPort({
      connectFullImpl: () => lateConnect.promise,
      disconnectImpl: () => lateDisconnect.promise,
    });
    const store = new McpStore({ port, workspaceRoot: "" });
    await store.loadConfig();
    const connecting = store.connectServer("global");
    const disabling = store.setServerEnabled("global", false);
    await waitFor(() => store.getSnapshot().servers[0]?.enabled === false, "禁用状态");
    assert.equal(store.getSnapshot().servers[0].state, "disconnected");
    assert.equal(store.getSnapshot().servers[0].busy, false);
    lateConnect.reject(new Error("cancelled old"));
    assert.equal(await connecting, false);
    lateDisconnect.resolve();
    assert.equal(await disabling, true);
    assert.equal(store.getSnapshot().servers[0].enabled, false);
    store.dispose();

    const removeConnect = deferred();
    const removeDisconnect = deferred();
    const removePort = createPort({
      connectFullImpl: () => removeConnect.promise,
      disconnectImpl: () => removeDisconnect.promise,
    });
    const removeStore = new McpStore({ port: removePort, workspaceRoot: "" });
    await removeStore.loadConfig();
    const oldConnection = removeStore.connectServer("global");
    let removalFinished = false;
    const removing = removeStore.removeServer("global").then((ok) => {
      removalFinished = true;
      return ok;
    });
    await waitFor(() => removeStore.getSnapshot().servers.length === 0, "删除状态");
    assert.equal(removalFinished, false);
    removeConnect.reject(new Error("cancelled delete"));
    assert.equal(await oldConnection, false);
    removeDisconnect.resolve();
    assert.equal(await removing, true);

    const renameConnect = deferred();
    let connectCalls = 0;
    const renameDisconnect = deferred();
    const renamePort = createPort({
      connectFullImpl: () => {
        connectCalls += 1;
        return connectCalls === 1
          ? renameConnect.promise
          : Promise.resolve(discovery(["renamed_tool"]));
      },
      disconnectImpl: () => renameDisconnect.promise,
    });
    const renameStore = new McpStore({ port: renamePort, workspaceRoot: "" });
    await renameStore.loadConfig();
    const oldRenamedConnection = renameStore.connectServer("global");
    const renaming = renameStore.upsertServer(
      { name: "renamed", transport: "stdio", command: "node", args: ["new.js"] },
      { previousName: "global" },
    );
    await waitFor(
      () => renameStore.getSnapshot().servers[0]?.config.name === "renamed",
      "改名状态",
    );
    assert.equal(renameStore.getSnapshot().servers[0].state, "idle");
    renameConnect.reject(new Error("cancelled rename"));
    assert.equal(await oldRenamedConnection, false);
    renameDisconnect.resolve();
    assert.equal(await renaming, true);
    assert.equal(renameStore.getSnapshot().servers[0].state, "connected");
    renameStore.dispose();
  });

  test("取消尚未命中 Rust 槽位时保留原连接，迟到成功或失败仍正常收口", async () => {
    const lateSuccess = deferred();
    const successPort = createPort({
      connectFullImpl: () => lateSuccess.promise,
      cancelImpl: async () => false,
    });
    const successStore = new McpStore({ port: successPort, workspaceRoot: "" });
    await successStore.loadConfig();
    const connecting = successStore.connectServer("global");
    assert.equal(await successStore.cancelPending("global"), false);
    assert.equal(successStore.getSnapshot().servers[0].state, "connecting");
    assert.equal(successStore.getSnapshot().servers[0].busy, true);
    lateSuccess.resolve(discovery(["kept_tool"]));
    assert.equal(await connecting, true);
    assert.equal(successStore.getSnapshot().servers[0].state, "connected");
    assert.deepEqual(
      successStore.getSnapshot().servers[0].tools.map((tool) => tool.name),
      ["kept_tool"],
    );
    successStore.dispose();

    const lateFailure = deferred();
    const failurePort = createPort({
      connectFullImpl: () => lateFailure.promise,
      cancelImpl: async () => false,
    });
    const failureStore = new McpStore({ port: failurePort, workspaceRoot: "" });
    await failureStore.loadConfig();
    const failing = failureStore.connectServer("global");
    assert.equal(await failureStore.cancelPending("global"), false);
    lateFailure.reject(new Error("connect later failed"));
    assert.equal(await failing, false);
    assert.equal(failureStore.getSnapshot().servers[0].state, "error");
    assert.equal(failureStore.getSnapshot().servers[0].busy, false);
    assert.match(failureStore.getSnapshot().servers[0].lastError ?? "", /connect later failed/);
    failureStore.dispose();
  });

  test("取消命中的连接必须等后端断开，连接抢先完成也不能造成状态分叉", async () => {
    const connectGate = deferred();
    const cancelGate = deferred();
    const disconnectGate = deferred();
    const port = createPort({
      connectFullImpl: () => connectGate.promise,
      cancelImpl: () => cancelGate.promise,
      disconnectImpl: () => disconnectGate.promise,
    });
    const store = new McpStore({ port, workspaceRoot: "" });
    await store.loadConfig();

    const connecting = store.connectServer("global");
    const cancelling = store.cancelPending("global");
    assert.equal(store.getSnapshot().servers[0].state, "connecting");

    connectGate.resolve(discovery(["late_tool"]));
    await waitFor(
      () => store.getSnapshot().servers[0].state === "connected",
      "连接先完成前端回写",
    );
    cancelGate.resolve(true);
    await waitFor(
      () => port.calls.filter(([name]) => name === "mcp_disconnect").length === 1,
      "取消后等待后端断开",
    );
    const duringDisconnect = store.getSnapshot().servers[0];
    assert.equal(duringDisconnect.busy, true);
    assert.notEqual(
      duringDisconnect.state,
      "disconnected",
      "后端 disconnect 尚未完成时不得先宣称已经断开",
    );

    disconnectGate.resolve();
    assert.equal(await cancelling, true);
    assert.equal(await connecting, true);
    const settled = store.getSnapshot().servers[0];
    assert.equal(settled.state, "disconnected");
    assert.equal(settled.busy, false);
    assert.deepEqual(settled.tools, []);
    assert.equal(
      port.calls.findIndex(([name]) => name === "mcp_disconnect") >
        port.calls.findIndex(([name]) => name === "mcp_cancel"),
      true,
    );
    store.dispose();
  });

  test("取消后的旧连接错误与断开后的迟到钉扎结果都不覆盖新状态", async () => {
    const first = deferred();
    const second = deferred();
    let call = 0;
    const port = createPort({
      connectFullImpl: () => (++call === 1 ? first.promise : second.promise),
    });
    const store = new McpStore({ port, workspaceRoot: "" });
    await store.loadConfig();
    const connectingA = store.connectServer("global");
    assert.equal(await store.cancelPending("global"), true);
    const connectingB = store.connectServer("global");
    first.reject(new Error("old request cancelled"));
    assert.equal(await connectingA, false);
    assert.equal(store.getSnapshot().servers[0].state, "connecting");
    assert.equal(store.getSnapshot().servers[0].busy, true);
    assert.equal(store.getSnapshot().servers[0].lastError, null);
    second.resolve(discovery(["fresh_tool"]));
    assert.equal(await connectingB, true);
    assert.deepEqual(store.getSnapshot().servers[0].tools.map((tool) => tool.name), ["fresh_tool"]);

    const latePin = deferred();
    port.toolPinReviewImpl = () => latePin.promise;
    const reconnecting = store.connectServer("global");
    await waitFor(() => store.getSnapshot().servers[0].state === "connected", "重连完成");
    assert.equal(await store.disconnectServer("global"), true);
    latePin.resolve({
      old_tool: { current: "fp", frozen: true, reason: "rug_pull" },
    });
    await reconnecting;
    assert.equal(store.getSnapshot().servers[0].state, "disconnected");
    assert.deepEqual(store.getSnapshot().servers[0].toolPins, []);
    assert.deepEqual(store.getSnapshot().frozenToolPins, []);
    store.dispose();
  });

  test("refreshPending 迟到结果不写回已禁用或已删除服务", async () => {
    const port = createPort({
      initial: {
        path: "/tmp/.openlumind/mcp.json",
        servers: {
          global: { type: "stdio", command: "node", args: ["one.js"] },
          second: { type: "stdio", command: "node", args: ["two.js"] },
        },
        disabled: [],
        parseError: null,
      },
    });
    const store = new McpStore({ port, workspaceRoot: "" });
    await store.loadConfig();
    const pendingAuth = new Map([
      ["global", deferred()],
      ["second", deferred()],
    ]);
    const changes = new Map([
      ["global", deferred()],
      ["second", deferred()],
    ]);
    const reviews = new Map([
      ["global", deferred()],
      ["second", deferred()],
    ]);
    port.pendingAuthImpl = ({ name }) => pendingAuth.get(name).promise;
    port.takeChangesImpl = ({ name }) => changes.get(name).promise;
    port.toolPinReviewImpl = ({ server }) => reviews.get(server).promise;

    const refreshing = store.refreshPending();
    await waitFor(
      () => port.calls.filter(([name]) => name === "mcp_tool_pin_review").length >= 4,
      "pending 请求发出",
    );
    assert.equal(await store.setServerEnabled("global", false), true);
    assert.equal(await store.removeServer("second"), true);

    pendingAuth.get("global").resolve(true);
    pendingAuth.get("second").resolve(true);
    changes.get("global").resolve({ tools: true, resources: true, prompts: true });
    changes.get("second").resolve({ tools: true, resources: true, prompts: true });
    for (const review of reviews.values()) {
      review.resolve({ stale_tool: { current: "fp", frozen: true, reason: "rug_pull" } });
    }
    await refreshing;

    assert.ok(store.getSnapshot().servers.every((entry) => !entry.enabled));
    assert.equal(store.getSnapshot().servers.length, 1);
    const disabled = store.getSnapshot().servers[0];
    assert.equal(disabled.awaitingAuth, false);
    assert.equal(disabled.pendingChanges, null);
    assert.deepEqual(disabled.toolPins, []);
    assert.deepEqual(store.getSnapshot().pendingAuth, []);
    assert.deepEqual(store.getSnapshot().frozenToolPins, []);
    store.dispose();
  });

  test("审批提交期间的 refreshPending 不打断审批，迟到审查也不覆盖批准结果", async () => {
    const approveGate = deferred();
    const staleReview = deferred();
    let backendApproved = false;
    const port = createPort({
      pinned: true,
      toolPinApproveImpl: async () => {
        await approveGate.promise;
        backendApproved = true;
      },
    });
    const store = new McpStore({ port, workspaceRoot: "" });
    await store.loadConfig();
    assert.equal(store.getSnapshot().frozenToolPins.length, 1);

    let reviewCalls = 0;
    port.toolPinReviewImpl = () => {
      reviewCalls += 1;
      if (reviewCalls === 1) {
        return staleReview.promise;
      }
      return backendApproved
        ? {}
        : {
            ping: {
              approved: "old-fp",
              current: "new-fp",
              frozen: true,
              reason: "rug_pull",
            },
          };
    };

    const approving = store.approveToolPin("global", "ping", "new-fp");
    assert.equal(store.getSnapshot().approvingPinKey, "global:ping");
    const refreshing = store.refreshPending();
    await waitFor(() => reviewCalls >= 1, "审批期间刷新发出审查");

    approveGate.resolve();
    assert.equal(await approving, true);
    assert.equal(store.getSnapshot().approvingPinKey, null);
    assert.deepEqual(store.getSnapshot().frozenToolPins, []);

    staleReview.resolve({
      ping: {
        approved: "old-fp",
        current: "new-fp",
        frozen: true,
        reason: "rug_pull",
      },
    });
    await refreshing;
    assert.deepEqual(store.getSnapshot().frozenToolPins, []);
    assert.equal(
      store.getSnapshot().servers[0].toolPins.every((pin) => !pin.frozen),
      true,
    );
    store.dispose();
  });

  test("没有 toolPinReview 时 refreshPending 也不会污染审批版本", async () => {
    const approveGate = deferred();
    const port = createPort({
      toolPinApproveImpl: () => approveGate.promise,
    });
    delete port.toolPinReview;
    const store = new McpStore({ port, workspaceRoot: "" });
    await store.loadConfig();

    const approving = store.approveToolPin("global", "ping", "new-fp");
    await store.refreshPending();
    approveGate.resolve();
    assert.equal(await approving, true);
    assert.equal(store.getSnapshot().approvingPinKey, null);
    store.dispose();
  });

  test("旧审批响应不覆盖新审批，且不会提前清掉仍待处理的新审批加载态", async () => {
    const olderGate = deferred();
    const newerGate = deferred();
    let backendPin = {
      approved: "old-fp",
      current: "new-fp",
      frozen: true,
      reason: "rug_pull",
    };
    const port = createPort({
      toolPinReviewImpl: () => ({ ping: structuredClone(backendPin) }),
      toolPinApproveImpl: async ({ fingerprint }) => {
        if (fingerprint === "new-fp") {
          await olderGate.promise;
          backendPin = {
            approved: "new-fp",
            current: "new-fp",
            frozen: false,
          };
        } else {
          await newerGate.promise;
          backendPin = {
            approved: "newer-fp",
            current: "newer-fp",
            frozen: false,
          };
        }
      },
    });
    const store = new McpStore({ port, workspaceRoot: "" });
    await store.loadConfig();

    const older = store.approveToolPin("global", "ping", "new-fp");
    const newer = store.approveToolPin("global", "ping", "newer-fp");
    newerGate.resolve();
    assert.equal(await newer, true);
    assert.equal(store.getSnapshot().approvingPinKey, "global:ping");
    assert.equal(store.getSnapshot().servers[0].toolPins[0].current, "newer-fp");

    olderGate.resolve();
    assert.equal(await older, false);
    assert.equal(store.getSnapshot().approvingPinKey, null);
    assert.equal(store.getSnapshot().servers[0].toolPins[0].current, "newer-fp");
    assert.equal(store.getSnapshot().servers[0].toolPins[0].frozen, false);
    store.dispose();
  });

  test("外部配置刷新把新禁用项清为空闲态并移除审批与钉扎", async () => {
    const port = createPort({ pinned: true });
    const store = new McpStore({ port, workspaceRoot: "" });
    await store.loadConfig();
    await store.connectServer("global");
    assert.equal(store.getSnapshot().servers[0].state, "connected");
    assert.equal(store.getSnapshot().servers[0].toolPins.length, 1);
    assert.equal(store.getSnapshot().frozenToolPins.length, 1);

    port.setDisabled(["GlObAl"]);
    await store.loadConfig();
    const entry = store.getSnapshot().servers[0];
    assert.equal(entry.enabled, false);
    assert.equal(entry.state, "disconnected");
    assert.equal(entry.toolCount, 0);
    assert.deepEqual(entry.tools, []);
    assert.equal(entry.awaitingAuth, false);
    assert.equal(entry.pendingChanges, null);
    assert.deepEqual(entry.toolPins, []);
    assert.deepEqual(store.getSnapshot().pendingAuth, []);
    assert.deepEqual(store.getSnapshot().frozenToolPins, []);
    store.dispose();
  });
});

describe("R06 MCP：Agent mcp_server 配置工具 CAS 与大小写隔离", () => {
  test("add 拒绝仅大小写不同的重名且不调用保存", async () => {
    let saves = 0;
    const port = {
      async userConfig() {
        return {
          path: "/tmp/mcp.json",
          revision: "rev-1",
          servers: { Global: { command: "node", args: ["global.js"] } },
          disabled: [],
          parseError: null,
        };
      },
      async saveUserConfig() {
        saves += 1;
        return "/tmp/mcp.json";
      },
    };
    const result = await handleMcpServerConfigTool(
      port,
      makeMcpToolHelpers({ action: "add", name: "global", command: "node" }),
    );
    assert.equal(result.ok, false);
    assert.equal(result.failure.code, "MCP_CONFIG_NAME_CONFLICT");
    assert.equal(saves, 0);
  });

  test("CAS 冲突后重读并重放单操作，保留并发新增服务", async () => {
    let revision = 1;
    let disk = {
      path: "/tmp/mcp.json",
      revision: "rev-1",
      servers: { existing: { command: "node", args: ["existing.js"] } },
      disabled: ["existing"],
      parseError: null,
    };
    const saveRevisions = [];
    const port = {
      async userConfig() {
        return structuredClone(disk);
      },
      async saveUserConfig(args) {
        saveRevisions.push(args.expectedRevision);
        if (saveRevisions.length === 1) {
          disk = {
            ...disk,
            revision: "rev-2",
            servers: {
              ...disk.servers,
              concurrent: { command: "node", args: ["concurrent.js"] },
            },
          };
          throw new Error("MCP_CONFIG_CONFLICT: concurrent update");
        }
        assert.equal(args.force, null);
        assert.equal(args.expectedRevision, "rev-2");
        const parsed = JSON.parse(args.text);
        disk = {
          ...disk,
          revision: `rev-${++revision + 1}`,
          servers: parsed.mcpServers,
          disabled: parsed.disabled ?? [],
        };
        return disk.path;
      },
    };
    const result = await handleMcpServerConfigTool(
      port,
      makeMcpToolHelpers({ action: "add", name: "added", command: "node" }),
    );
    assert.equal(result.ok, true);
    assert.equal(result.mutated, true);
    assert.deepEqual(saveRevisions, ["rev-1", "rev-2"]);
    assert.deepEqual(Object.keys(disk.servers).sort(), [
      "added",
      "concurrent",
      "existing",
    ]);
    assert.deepEqual(disk.disabled, ["existing"]);
  });

  test("add 冲突重放时若目标名被并发创建则拒绝覆盖", async () => {
    let saveCalls = 0;
    let disk = {
      path: "/tmp/mcp.json",
      revision: "rev-1",
      servers: {},
      disabled: [],
      parseError: null,
    };
    const port = {
      async userConfig() {
        return structuredClone(disk);
      },
      async saveUserConfig() {
        saveCalls += 1;
        disk = {
          ...disk,
          revision: "rev-2",
          servers: {
            demo: { command: "other-process", args: ["keep.js"] },
          },
        };
        throw new Error("MCP_CONFIG_CONFLICT: created concurrently");
      },
    };
    const result = await handleMcpServerConfigTool(
      port,
      makeMcpToolHelpers({ action: "add", name: "demo", command: "node" }),
    );
    assert.equal(result.ok, false);
    assert.equal(result.failure.code, "MCP_CONFIG_CONFLICT");
    assert.equal(saveCalls, 1);
    assert.equal(disk.servers.demo.command, "other-process");
  });

  test("已有 global/Global 冲突数据时停用与启用只操作精确名称", async () => {
    let disk = {
      path: "/tmp/mcp.json",
      revision: "rev-1",
      servers: {
        global: { command: "node", args: ["lower.js"] },
        Global: { command: "node", args: ["upper.js"] },
      },
      disabled: ["GLOBAL"],
      parseError: null,
    };
    const port = {
      async userConfig() {
        return structuredClone(disk);
      },
      async saveUserConfig(args) {
        const parsed = JSON.parse(args.text);
        disk = {
          ...disk,
          revision: "rev-2",
          servers: parsed.mcpServers,
          disabled: parsed.disabled ?? [],
        };
        return disk.path;
      },
    };

    const ambiguousList = await handleMcpServerConfigTool(
      port,
      makeMcpToolHelpers({ action: "list" }),
    );
    assert.match(ambiguousList.content, /- global:.*\[已启用\]/);
    assert.match(ambiguousList.content, /- Global:.*\[已启用\]/);

    const disabledLower = await handleMcpServerConfigTool(
      port,
      makeMcpToolHelpers({ action: "disable", name: "global" }),
    );
    assert.equal(disabledLower.ok, true);
    assert.deepEqual(disk.disabled, ["GLOBAL", "global"]);

    const exactList = await handleMcpServerConfigTool(
      port,
      makeMcpToolHelpers({ action: "list" }),
    );
    assert.match(exactList.content, /- global:.*\[已停用\]/);
    assert.match(exactList.content, /- Global:.*\[已启用\]/);

    const disabledUpper = await handleMcpServerConfigTool(
      port,
      makeMcpToolHelpers({ action: "disable", name: "Global" }),
    );
    assert.equal(disabledUpper.ok, true);
    assert.deepEqual(disk.disabled, ["GLOBAL", "global", "Global"]);

    const enabledUpper = await handleMcpServerConfigTool(
      port,
      makeMcpToolHelpers({ action: "enable", name: "Global" }),
    );
    assert.equal(enabledUpper.ok, true);
    assert.deepEqual(disk.disabled, ["GLOBAL", "global"]);

    const afterUpper = await handleMcpServerConfigTool(
      port,
      makeMcpToolHelpers({ action: "list" }),
    );
    assert.match(afterUpper.content, /- global:.*\[已停用\]/);
    assert.match(afterUpper.content, /- Global:.*\[已启用\]/);
  });
});
