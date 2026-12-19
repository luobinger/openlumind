import { describe, test } from "node:test";
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { register } from "tsx/esm/api";

register();

const APP_ROOT = resolve(fileURLToPath(new URL("..", import.meta.url)));

const { MemoryStorage, UI_ZOOM_KEY } = await import(
  "../src-next/core/storage/index.ts"
);

const {
  McpStore,
  buildConnectArgs,
  parseMcpUserConfig,
  serializeMcpUserConfig,
  validateMcpServerDraft,
} = await import("../src-next/features/mcp/mcpStore.ts");

const {
  SkillsStore,
  parseSkillFrontmatter,
  validateSkillName,
} = await import("../src-next/features/skills/skillsStore.ts");

const {
  GENERAL_SETTINGS_KEY,
  SECURITY_SETTINGS_KEY,
  applyUiZoomToDocument,
  maskSecretVaultItems,
  readGeneralSettings,
  readSecuritySettings,
  writeGeneralSettings,
  writeSecuritySettings,
} = await import("../src-next/features/settings/settingsPrefs.ts");

const {
  DEFAULT_SETTINGS_TAB_SPECS,
  createSettingsTabLoader,
} = await import("../src-next/features/settings/defaultSettingsTabs.ts");

const { WORKSPACE_MENUS, getAllMenuItems, findMenuItem } = await import(
  "../src-next/app/menus.ts"
);

const {
  SHORTCUT_BINDINGS,
  installGlobalShortcuts,
  isEditableTarget,
  matchShortcutEvent,
} = await import("../src-next/app/shortcuts.ts");

function createFakeDiscovery(toolNames = []) {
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

function createFakeMcpPort(initial = { path: "/tmp/.openlumind/mcp.json", servers: {}, disabled: [], parseError: null }) {
  let savedText = null;
  let disk = structuredClone(initial);
  const calls = [];

  const port = {
    calls,
    getSavedText: () => savedText,
    async userConfig() {
      calls.push(["mcp_user_config"]);
      return structuredClone(disk);
    },
    async saveUserConfig(args) {
      calls.push(["mcp_save_user_config", args]);
      savedText = args.text;
      const parsed = JSON.parse(args.text);
      disk = {
        path: disk.path,
        servers: parsed.mcpServers ?? {},
        disabled: parsed.disabled ?? [],
        parseError: null,
      };
      return disk.path;
    },
    async connectFull(args) {
      calls.push(["mcp_connect_full", args]);
      return createFakeDiscovery(["ping", "search"]);
    },
    async status(args) {
      calls.push(["mcp_status", args]);
      return args.name === "live-server";
    },
    async disconnect(args) {
      calls.push(["mcp_disconnect", args]);
    },
    async rediscover(args) {
      calls.push(["mcp_rediscover", args]);
      return createFakeDiscovery(["ping", "search", "inspect"]);
    },
    async serverLog(args) {
      calls.push(["mcp_server_log", args]);
      return ["ready"];
    },
  };

  return port;
}

describe("P1-4 mcpStore (zero fake data, CRUD, rediscover, disconnect)", () => {
  test("empty userConfig yields empty servers list with zero fake entries", async () => {
    const port = createFakeMcpPort();
    const store = new McpStore({ port, workspaceRoot: "/repo" });
    await store.loadConfig();

    const snap = store.getSnapshot();
    assert.deepEqual(snap.servers, []);
    assert.equal(snap.configPath, "/tmp/.openlumind/mcp.json");
    assert.equal(snap.parseError, null);
    assert.equal(snap.error, null);
    store.dispose();
  });

  test("upsert (stdio + sse + http), toggle enable, connect, rediscover, disconnect, remove", async () => {
    const port = createFakeMcpPort();
    const store = new McpStore({ port, workspaceRoot: "/repo" });
    await store.loadConfig();

    // Create stdio server
    assert.equal(
      await store.upsertServer({
        name: "local-fs",
        transport: "stdio",
        command: "npx",
        args: ["-y", "server-fs"],
      }),
      true,
    );
    // Create http server
    assert.equal(
      await store.upsertServer({
        name: "remote-http",
        transport: "http",
        url: "https://example.com/mcp",
        headers: { Authorization: "Bearer test-ref" },
      }),
      true,
    );
    assert.equal(store.getSnapshot().servers.length, 2);

    // Edit server
    assert.equal(
      await store.upsertServer(
        {
          name: "local-fs",
          transport: "stdio",
          command: "node",
          args: ["server.js"],
        },
        { previousName: "local-fs" },
      ),
      true,
    );
    assert.equal(
      store.getSnapshot().servers.find((s) => s.config.name === "local-fs")?.config.command,
      "node",
    );

    // Validate duplicate & bad URL
    assert.ok(
      validateMcpServerDraft(
        { name: "local-fs", transport: "stdio", command: "node" },
        ["local-fs"],
      ),
    );
    assert.ok(
      validateMcpServerDraft(
        { name: "bad-sse", transport: "sse", url: "ftp://invalid" },
        [],
      ),
    );

    // Connect & verify remote http bridges to npx mcp-remote
    assert.equal(await store.connectServer("remote-http"), true);
    const connectCall = port.calls.find(
      (c) => c[0] === "mcp_connect_full" && c[1].name === "remote-http",
    );
    assert.equal(connectCall[1].command, "npx");
    assert.equal(connectCall[1].remote, true);
    assert.deepEqual(connectCall[1].args, [
      "-y",
      "--",
      "mcp-remote",
      "https://example.com/mcp",
      "--header",
      "Authorization: Bearer test-ref",
    ]);
    assert.equal(
      store.getSnapshot().servers.find((s) => s.config.name === "remote-http")?.toolCount,
      2,
    );

    // Rediscover updates tool count to 3
    assert.equal(await store.rediscoverServer("remote-http"), true);
    assert.equal(
      store.getSnapshot().servers.find((s) => s.config.name === "remote-http")?.toolCount,
      3,
    );

    // Disable disconnects connected server
    assert.equal(await store.setServerEnabled("remote-http", false), true);
    assert.equal(
      store.getSnapshot().servers.find((s) => s.config.name === "remote-http")?.enabled,
      false,
    );
    assert.equal(
      store.getSnapshot().servers.find((s) => s.config.name === "remote-http")?.state,
      "disconnected",
    );

    // Remove server
    assert.equal(await store.removeServer("local-fs"), true);
    assert.deepEqual(
      store.getSnapshot().servers.map((s) => s.config.name),
      ["remote-http"],
    );

    const serialized = serializeMcpUserConfig(
      store.getSnapshot().servers.map((s) => s.config),
      store.getSnapshot().disabled,
    );
    const reparsed = parseMcpUserConfig({
      path: "/tmp/mcp.json",
      servers: JSON.parse(serialized).mcpServers,
      disabled: JSON.parse(serialized).disabled,
      parseError: null,
    });
    assert.equal(reparsed.servers.length, 1);
    assert.deepEqual(reparsed.disabled, ["remote-http"]);

    const stdioArgs = buildConnectArgs(
      {
        name: "s1",
        transport: "stdio",
        command: "node",
        args: ["a.js"],
        env: { FOO: "bar" },
        cwd: "/work",
        url: "",
        headers: {},
        remote: false,
      },
      "/repo",
    );
    assert.equal(stdioArgs.command, "node");
    assert.equal(stdioArgs.cwd, "/work");
    assert.deepEqual(stdioArgs.env, { FOO: "bar" });
    store.dispose();
  });

  test("refuses silent overwrite when mcp.json has parseError", async () => {
    const port = createFakeMcpPort({
      path: "/tmp/.openlumind/mcp.json",
      servers: {},
      disabled: [],
      parseError: "expected comma at line 3",
    });
    const store = new McpStore({ port, workspaceRoot: "/repo" });
    await store.loadConfig();

    const ok = await store.upsertServer({
      name: "new-srv",
      transport: "stdio",
      command: "npx",
    });
    assert.equal(ok, false);
    assert.match(store.getSnapshot().error ?? "", /解析错误/);
    assert.equal(port.getSavedText(), null);
    store.dispose();
  });
});

describe("P1-4 skillsStore (scan, read/write, create, delete)", () => {
  test("scans real user and project skills, reads/edits SKILL.md, creates and deletes", async () => {
    const files = new Map([
      [
        "/home/u/.openlumind/skills/hydraulic-check/SKILL.md",
        "---\nname: hydraulic-check\ndescription: 液压回路校验\n---\n\n# Check",
      ],
      [
        "/repo/.openlumind/skills/repo-lint/SKILL.md",
        "---\nname: repo-lint\ndescription: 项目规范检查\n---\n\n# Lint",
      ],
    ]);
    const calls = [];
    const port = {
      async skillsDir() {
        return "/home/u/.openlumind/skills";
      },
      async registerWorkspaceRoot(args) {
        calls.push(["register_workspace_root", args]);
      },
      async readDir({ path }) {
        calls.push(["read_dir", path]);
        const prefix = path.endsWith("/") ? path : `${path}/`;
        const dirs = new Set();
        for (const key of files.keys()) {
          if (key.startsWith(prefix)) {
            const rest = key.slice(prefix.length);
            const seg = rest.split("/")[0];
            if (seg) dirs.add(seg);
          }
        }
        return Array.from(dirs).map((name) => ({
          name,
          path: `${prefix}${name}`,
          is_dir: true,
          ignored: false,
        }));
      },
      async readTextFile({ path }) {
        calls.push(["read_text_file", path]);
        if (!files.has(path)) throw new Error("ENOENT");
        return files.get(path);
      },
      async writeFile({ name, rel, text }) {
        calls.push(["skills_write_file", { name, rel, text }]);
        const target = `/home/u/.openlumind/skills/${name}/${rel}`;
        files.set(target, text);
        return target;
      },
      async deleteSkill({ name }) {
        calls.push(["skills_delete", { name }]);
        const prefix = `/home/u/.openlumind/skills/${name}/`;
        for (const key of Array.from(files.keys())) {
          if (key.startsWith(prefix)) files.delete(key);
        }
        return `/home/u/.openlumind/skills/${name}`;
      },
    };

    const store = new SkillsStore({ port, workspaceRoot: "/repo" });
    await store.scanSkills();

    const snap = store.getSnapshot();
    assert.equal(snap.skills.length, 2);
    assert.equal(snap.skills[0].name, "hydraulic-check");
    assert.equal(snap.skills[0].scope, "user");
    assert.equal(snap.skills[0].readonly, false);
    assert.equal(snap.skills[1].name, "repo-lint");
    assert.equal(snap.skills[1].scope, "project");
    assert.equal(snap.skills[1].readonly, true);

    const content = await store.selectSkill("user:hydraulic-check");
    assert.match(content ?? "", /液压回路校验/);

    assert.equal(
      await store.saveSkill("hydraulic-check", "---\nname: hydraulic-check\ndescription: 已更新\n---\n\n# Updated"),
      true,
    );
    assert.equal(
      store.getSnapshot().skills.find((s) => s.name === "hydraulic-check")?.description,
      "已更新",
    );

    assert.equal(
      await store.createSkill({ name: "cad-review", description: "图纸评审" }),
      true,
    );
    assert.equal(store.getSnapshot().skills.length, 3);

    assert.equal(await store.deleteSkill("cad-review"), true);
    assert.equal(store.getSnapshot().skills.length, 2);
    assert.ok(validateSkillName("../escape"));
    assert.ok(validateSkillName(".hidden"));
    assert.equal(validateSkillName("valid-skill_1"), null);

    const meta = parseSkillFrontmatter("---\nname: demo\ndescription: \"desc\"\n---\nbody");
    assert.deepEqual(meta, { name: "demo", description: "desc" });
    store.dispose();
  });

  test("empty skills dir renders empty list without fake skills", async () => {
    const store = new SkillsStore({
      port: {
        skillsDir: async () => "/home/u/.openlumind/skills",
        readDir: async () => [],
        readTextFile: async () => {
          throw new Error("ENOENT");
        },
        writeFile: async () => "",
        deleteSkill: async () => "",
      },
    });
    await store.scanSkills();
    assert.deepEqual(store.getSnapshot().skills, []);
    store.dispose();
  });
});

describe("P1-4 settingsPrefs, zero plaintext secrets & no PlaceholderTab", () => {
  test("GeneralTab & SecurityTab persistence and UI zoom sync", () => {
    const storage = new MemoryStorage();
    const vars = new Map();
    const rootStyle = {
      style: {
        zoom: "",
        setProperty(k, v) {
          vars.set(k, v);
        },
      },
    };

    const applied = applyUiZoomToDocument(1.25, storage, rootStyle);
    assert.equal(applied, 1.25);
    assert.equal(storage.getItem(UI_ZOOM_KEY), "1.25");
    assert.equal(rootStyle.style.zoom, "1.25");
    assert.equal(vars.get("--ui-zoom"), "1.25");

    // Clamps out-of-range zoom
    assert.equal(applyUiZoomToDocument(99, storage, rootStyle), 2);
    assert.equal(applyUiZoomToDocument(0.1, storage, rootStyle), 0.5);

    writeGeneralSettings(
      {
        language: "en-US",
        uiZoom: 1.1,
        closeToBackground: false,
        autoRecoverOnCrash: true,
        showTimeline: false,
        proxyEnabled: true,
        proxyUrl: "http://127.0.0.1:7890",
        proxyPort: 7890,
      },
      storage,
    );
    const loadedGeneral = readGeneralSettings(storage);
    assert.equal(loadedGeneral.language, "en-US");
    assert.equal(loadedGeneral.uiZoom, 1.1);
    assert.equal(loadedGeneral.closeToBackground, false);
    assert.equal(loadedGeneral.showTimeline, false);
    assert.equal(loadedGeneral.proxyEnabled, true);
    assert.equal(loadedGeneral.proxyPort, 7890);
    assert.ok(storage.getItem(GENERAL_SETTINGS_KEY));

    writeSecuritySettings(
      { defaultApprovalMode: "strict", blockDangerousCommands: true },
      storage,
    );
    const loadedSec = readSecuritySettings(storage);
    assert.equal(loadedSec.defaultApprovalMode, "strict");
    assert.equal(loadedSec.blockDangerousCommands, true);
    assert.ok(storage.getItem(SECURITY_SETTINGS_KEY));
  });

  test("maskSecretVaultItems strips all secret/value/token fields (zero plaintext leak)", () => {
    const masked = maskSecretVaultItems({
      armed: true,
      items: [
        {
          name: "OPENAI_API_KEY",
          note: "主网关",
          hint: "sk-...9a",
          value: "sk-SUPER-SECRET-SHOULD-NOT-LEAK",
          secret: "secret-value",
          token: "tok-123",
          password: "pwd",
        },
        {
          name: "ANTHROPIC_KEY",
          note: "",
          hint: "",
        },
      ],
    });

    assert.equal(masked.length, 2);
    assert.deepEqual(Object.keys(masked[0]).sort(), ["configured", "hint", "name", "note"]);
    assert.equal(JSON.stringify(masked).includes("SUPER-SECRET"), false);
    assert.equal(JSON.stringify(masked).includes("secret-value"), false);
    assert.equal(JSON.stringify(masked).includes("tok-123"), false);
    assert.equal(masked[0].name, "ANTHROPIC_KEY");
    assert.equal(masked[1].name, "OPENAI_API_KEY");
    assert.equal(masked[1].configured, true);
  });

  test("defaultSettingsTabs does not route general/security/extensions/mcp/skills/shortcuts to PlaceholderTab", () => {
    const src = readFileSync(
      join(APP_ROOT, "src-next", "features", "settings", "defaultSettingsTabs.ts"),
      "utf8",
    );
    const expectedModules = {
      appearance: "./AppearanceTab",
      general: "./GeneralTab",
      security: "./SecurityTab",
      extensions: "./ExtensionsTab",
      mcp: "./ExtensionsTab",
      skills: "./ExtensionsTab",
      shortcuts: "./ShortcutsTab",
      about: "./AboutTab",
    };
    for (const [id, modulePath] of Object.entries(expectedModules)) {
      assert.match(src, new RegExp(`case "${id}":`));
      assert.ok(src.includes(`import("${modulePath}")`), `Missing dynamic import ${modulePath}`);
      assert.equal(typeof createSettingsTabLoader(id), "function");
    }
    assert.ok(DEFAULT_SETTINGS_TAB_SPECS.some((s) => s.id === "shortcuts"));
    assert.equal(DEFAULT_SETTINGS_TAB_SPECS.some((s) => s.id === "general"), true);
    assert.equal(DEFAULT_SETTINGS_TAB_SPECS.some((s) => s.id === "security"), true);
    assert.equal(DEFAULT_SETTINGS_TAB_SPECS.some((s) => s.id === "extensions"), true);
  });
});

describe("P1-4 menus, global shortcuts engine & WindowFrame static checks", () => {
  test("WORKSPACE_MENUS covers all 5 groups and required actions with unique IDs", () => {
    assert.deepEqual(
      WORKSPACE_MENUS.map((m) => m.label),
      ["文件", "编辑", "视图", "工具", "帮助"],
    );
    const allItems = getAllMenuItems();
    const uniqueIds = new Set(allItems.map((i) => i.id));
    assert.equal(uniqueIds.size, allItems.length, "menu action IDs must be unique");

    const requiredActions = [
      "edit.undo", "edit.redo", "edit.selectAll", "view.commands", "view.assistant", "view.focusChat",
      "file.openFolder",
      "file.newChat",
      "file.save",
      "file.closeTab",
      "file.settings",
      "view.toggleMode",
      "view.toggleSidebar",
      "view.toggleRightPanel",
      "view.toggleTerminal",
      "view.quickOpen",
      "view.globalSearch",
      "view.toggleTheme",
      "tools.refreshModels",
      "tools.openGit",
      "tools.openWorkflow",
      "tools.openExtensions",
      "tools.openRea",
      "help.shortcuts",
      "help.about",
      "help.checkUpdates",
    ];
    for (const id of requiredActions) {
      assert.ok(findMenuItem(id), `Missing menu action: ${id}`);
    }
  });

  test("shortcuts dispatcher matches Cmd/Ctrl combos, isolates editable targets, and disposes cleanly", () => {
    assert.equal(isEditableTarget({ tagName: "INPUT" }), true);
    assert.equal(isEditableTarget({ tagName: "textarea" }), true);
    assert.equal(isEditableTarget({ tagName: "DIV", isContentEditable: true }), true);
    assert.equal(isEditableTarget({ tagName: "DIV" }), false);

    // Cmd/Ctrl combos work even inside inputs
    assert.equal(
      matchShortcutEvent({ key: "o", metaKey: true, target: { tagName: "INPUT" } })?.actionId,
      "file.openFolder",
    );
    assert.equal(
      matchShortcutEvent({ key: "f", ctrlKey: true, shiftKey: true, target: { tagName: "TEXTAREA" } })?.actionId,
      "view.globalSearch",
    );
    assert.equal(
      matchShortcutEvent({ key: ",", metaKey: true })?.actionId,
      "file.settings",
    );
    // Plain keys inside input are ignored when allowInInput is false
    const customBindings = [
      ...SHORTCUT_BINDINGS,
      { actionId: "view.toggleSidebar", key: "b", label: "B", allowInInput: false },
    ];
    assert.equal(
      matchShortcutEvent({ key: "b", target: { tagName: "INPUT" } }, customBindings),
      null,
    );
    assert.equal(
      matchShortcutEvent({ key: "Escape", isComposing: true }),
      null,
    );

    const listeners = new Set();
    const fakeTarget = {
      addEventListener: (_type, fn) => listeners.add(fn),
      removeEventListener: (_type, fn) => listeners.delete(fn),
    };
    const triggered = [];
    const disposable = installGlobalShortcuts({
      target: fakeTarget,
      onAction: (id) => triggered.push(id),
    });
    assert.equal(listeners.size, 1);

    let prevented = false;
    for (const fn of listeners) {
      fn({
        key: "p",
        metaKey: true,
        preventDefault: () => {
          prevented = true;
        },
      });
    }
    assert.equal(prevented, true);
    assert.deepEqual(triggered, ["view.quickOpen"]);

    disposable.dispose();
    assert.equal(listeners.size, 0);
  });

  test("WindowFrame renders real dropdown menus and zero hardcoded hex colors in new modules", () => {
    const windowFrameSrc = readFileSync(
      join(APP_ROOT, "src-next", "app", "WindowFrame.tsx"),
      "utf8",
    );
    assert.match(windowFrameSrc, /WORKSPACE_MENUS/);
    assert.match(windowFrameSrc, /onMenuAction\?\.\(item\.id\)/);
    assert.match(windowFrameSrc, /role="menu"/);
    assert.match(windowFrameSrc, /role="menuitem"/);
    assert.match(windowFrameSrc, /event\.key === "Escape"/);

    const dirsToCheck = [
      join(APP_ROOT, "src-next", "features", "mcp"),
      join(APP_ROOT, "src-next", "features", "skills"),
    ];
    for (const dir of dirsToCheck) {
      for (const file of readdirSync(dir)) {
        const content = readFileSync(join(dir, file), "utf8");
        assert.equal(
          /#(?:[0-9a-fA-F]{3}|[0-9a-fA-F]{6}|[0-9a-fA-F]{8})\b/.test(content),
          false,
          `Hardcoded hex color found in ${dir}/${file}`,
        );
        assert.equal(
          /@tauri-apps\//.test(content),
          false,
          `Direct @tauri-apps import found in ${dir}/${file}`,
        );
      }
    }
  });
});
