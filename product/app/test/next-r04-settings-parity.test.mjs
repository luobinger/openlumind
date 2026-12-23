// R04 全设置逐字段清点、消费者闭环、零明文持久化与多窗口 storage 同步回归守卫。
import { describe, test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { registerHooks } from "node:module";
import { register } from "tsx/esm/api";
import React, { createElement as h } from "react";
import { renderToStaticMarkup } from "react-dom/server";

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

const APP_ROOT = resolve(fileURLToPath(new URL("..", import.meta.url)));
const SRC_NEXT = join(APP_ROOT, "src-next");
const SETTINGS_DIR = join(SRC_NEXT, "features", "settings");

const { MemoryStorage, UI_ZOOM_KEY, READING_PREFERENCES_KEY, UI_THEME_KEY, FOLLOW_SYSTEM_THEME_KEY } =
  await import("../src-next/core/storage/index.ts");
const { createContributionRegistries } = await import("../src-next/core/registry/index.ts");
const {
  defaultEditor,
  editorChoices,
  monacoOptions,
  readEditorPreferences,
} = await import("../src-next/core/storage/editorPreferences.ts");
const {
  DEFAULT_SETTINGS_TAB_SPECS,
  registerDefaultSettingsTabs,
} = await import("../src-next/features/settings/defaultSettingsTabs.ts");
const { registerDefaultReaPlugin } = await import(
  "../src-next/features/rea/defaultReaPlugin.ts"
);
const {
  SETTINGS_SEARCH_INDEX,
  searchSettings,
} = await import("../src-next/features/settings/settingsModel.ts");
const { SETTINGS_ITEM_INDEX } = await import(
  "../src-next/features/settings/settingsItemIndex.ts"
);
const {
  DEFAULT_GENERAL_SETTINGS,
  DEFAULT_SECURITY_SETTINGS,
  GENERAL_SETTINGS_KEY,
  SECURITY_SETTINGS_KEY,
  applyUiZoomToDocument,
  clampUiZoom,
  maskSecretVaultItems,
  normalizeApprovalMode,
  normalizeCountryPreference,
  normalizeGitApprovalLevel,
  normalizeMcpPolicies,
  normalizeWorkflowScale,
  readGeneralSettings,
  readSecuritySettings,
  subscribeSecuritySettings,
  writeGeneralSettings,
  writeSecuritySettings,
} = await import("../src-next/features/settings/settingsPrefs.ts");
const { createGeneralPreferences } = await import(
  "../src-next/features/settings/generalPreferences.ts"
);
const { createPreferencesStore } = await import(
  "../src-next/features/preferences/preferencesStore.ts"
);
const { createLoopApproval } = await import(
  "../src-next/features/agent/approvalPolicy.ts"
);
const { buildTurnPreferencePrompt } = await import(
  "../src-next/app/chatPreferencePrompt.ts"
);
const {
  SHORTCUT_DEFINITIONS,
  applyShortcutRebind,
  effectiveBindingMap,
} = await import("../src-next/core/shortcuts/keybindings.ts");
const {
  LOCALE_STORAGE_KEY,
  getLocale,
  setLocale,
  subscribeLocaleStorage,
} = await import("../src-next/shared/i18n/index.ts");
const { zhCN } = await import("../src-next/shared/i18n/messages.zh-CN.ts");
const { enUS } = await import("../src-next/shared/i18n/messages.en-US.ts");
const { AgentTab } = await import("../src-next/features/settings/AgentTab.tsx");
const { ChatOrchestrator } = await import("../src-next/app/chatOrchestrator.ts");

function createFakeWindow() {
  const listeners = new Set();
  return {
    addEventListener(type, listener) {
      if (type === "storage") listeners.add(listener);
    },
    removeEventListener(type, listener) {
      if (type === "storage") listeners.delete(listener);
    },
    dispatchStorage(event) {
      for (const listener of [...listeners]) {
        listener(event);
      }
    },
    listenerCount() {
      return listeners.size;
    },
  };
}

function createFakeDomRoot() {
  const props = new Map();
  const classes = new Set();
  return {
    dataset: {},
    style: {
      zoom: "",
      setProperty(name, value) {
        props.set(name, String(value));
      },
      getProperty(name) {
        return props.get(name);
      },
    },
    classList: {
      toggle(token, force) {
        const next = force !== undefined ? Boolean(force) : !classes.has(token);
        if (next) classes.add(token);
        else classes.delete(token);
        return next;
      },
      contains(token) {
        return classes.has(token);
      },
    },
  };
}

function createFakeDesktopStore(initial = {}) {
  const data = new Map(Object.entries(initial));
  const writes = [];
  let closed = false;
  return {
    data,
    writes,
    get closed() {
      return closed;
    },
    async getOptional(key) {
      return data.has(key) ? structuredClone(data.get(key)) : undefined;
    },
    async set(key, value) {
      const cloned = structuredClone(value);
      data.set(key, cloned);
      writes.push({ key, value: cloned });
      return true;
    },
    async flush() {
      return true;
    },
    close() {
      closed = true;
    },
  };
}

describe("R04 20 settings entries coverage & membership boundary", () => {
  test("exactly 20 registered tabs partition cleanly into static and item indexes with 0 membership entries", () => {
    const registries = createContributionRegistries();
    const disposables = [
      registerDefaultSettingsTabs(registries.settingsTabs),
      registerDefaultReaPlugin(registries),
    ];
    try {
      const tabs = registries.settingsTabs.list();
      assert.equal(tabs.length, 20, "应精确注册 20 个设置页签（19 默认 + rea-module 插件）");
      const groupOrder = [...new Set(tabs.map((tab) => tab.group))];
      assert.deepEqual(groupOrder, ["设置", "AI", "扩展", "高级"]);

      const staticIds = new Set(Object.keys(SETTINGS_SEARCH_INDEX));
      const itemIds = new Set(Object.keys(SETTINGS_ITEM_INDEX));
      assert.equal(staticIds.size, 10);
      assert.equal(itemIds.size, 10);
      for (const id of staticIds) {
        assert.equal(itemIds.has(id), false, `${id} 不应同时出现在两套索引中`);
      }
      for (const tab of tabs) {
        assert.ok(
          staticIds.has(tab.id) || itemIds.has(tab.id),
          `未索引的设置页签：${tab.id}`,
        );
      }

      for (const query of ["会员", "套餐", "充值", "账单", "subscription", "billing"]) {
        assert.deepEqual(
          searchSettings(tabs, query, "zh-CN"),
          [],
          `设置搜索不应暴露会员/付费入口：${query}`,
        );
      }
      assert.equal(DEFAULT_SETTINGS_TAB_SPECS.length, 19);
    } finally {
      for (const d of disposables) d.dispose();
    }
  });
});

describe("R04 settings read/write -> real consumer -> reset roundtrip", () => {
  test("general settings persist and feed real prompt/zoom/approval consumers", () => {
    const storage = new MemoryStorage();
    const written = writeGeneralSettings(
      {
        ...DEFAULT_GENERAL_SETTINGS,
        language: "en-US",
        country: "JP",
        uiZoom: 1.25,
        autoRecoverOnCrash: false,
        showTimeline: true,
        showSendTime: true,
        liveFollow: false,
        agentTeam: true,
        voiceStyle: "natural",
        riskReview: true,
        proactivity: "high",
        gitApproval: "before-push",
        commitAttribution: false,
        dynamicWorkflows: true,
        ultracodeKeyword: true,
        workflowScale: "large",
        dailyBrief: true,
        mcpPolicies: { fs: "read", gh: "act" },
      },
      storage,
    );

    const reloaded = readGeneralSettings(storage);
    assert.deepEqual(reloaded, written);
    assert.equal(storage.getItem(UI_ZOOM_KEY), "1.25");

    const domRoot = createFakeDomRoot();
    assert.equal(applyUiZoomToDocument(reloaded.uiZoom, storage, domRoot), 1.25);
    assert.equal(domRoot.style.zoom, "1.25");
    assert.equal(domRoot.style.getProperty("--ui-zoom"), "1.25");

    const prompt = buildTurnPreferencePrompt(reloaded, reloaded.voiceStyle, "请用 ultracode 梳理架构");
    assert.match(prompt, /JP|日本/);
    assert.match(prompt, /natural/i);
    assert.match(prompt, /ultracode/i);
    assert.match(prompt, /动态工作流/);

    const secStorage = new MemoryStorage();
    writeSecuritySettings({ defaultApprovalMode: "strict", blockDangerousCommands: true }, secStorage);
    const loop = createLoopApproval({ readSecuritySettings: () => readSecuritySettings(secStorage) });
    assert.equal(
      loop.securityGate({ toolType: "bash", command: "rm -rf /", workspaceRoots: ["/tmp/work"] }).action,
      "deny",
    );
    assert.equal(
      loop.securityGate({ toolType: "custom_tool", isReadOnly: false, workspaceRoots: ["/tmp/work"] }).action,
      "require_approval",
    );
  });

  test("all 17 editor preferences persist and map cleanly to monacoOptions", () => {
    const custom = {
      font: "Menlo",
      fontSize: 16,
      lineHeight: 24,
      wordWrap: "bounded",
      tabSize: 2,
      renderWhitespace: "all",
      cursorBlinking: "phase",
      minimap: false,
      stickyScroll: false,
      bracketPairColorization: false,
      autoSave: false,
      autoFixTypos: true,
      autoRenameChinese: true,
      inlineCompletion: false,
      terminalFontSize: 15,
      terminalLineHeight: 1.8,
      scrollback: 500000,
    };
    assert.equal(Object.keys(editorChoices).length, 17);
    const storage = new MemoryStorage();
    writeGeneralSettings({ ...DEFAULT_GENERAL_SETTINGS, editor: custom }, storage);
    const reloaded = readGeneralSettings(storage).editor;
    assert.deepEqual(reloaded, custom);

    const mapped = monacoOptions(reloaded);
    assert.match(mapped.fontFamily, /^"Menlo",/);
    assert.equal(mapped.fontSize, 16);
    assert.equal(mapped.lineHeight, 24);
    assert.equal(mapped.tabSize, 2);
    assert.equal(mapped.wordWrap, "bounded");
    assert.equal(mapped.renderWhitespace, "all");
    assert.equal(mapped.cursorBlinking, "phase");
    assert.deepEqual(mapped.minimap, { enabled: false });
    assert.deepEqual(mapped.stickyScroll, { enabled: false });
    assert.deepEqual(mapped.bracketPairColorization, { enabled: false });

    const invalid = readEditorPreferences({ fontSize: 999, tabSize: 99, wordWrap: "bogus", scrollback: 123 });
    assert.deepEqual(invalid, defaultEditor);
  });

  test("reading preferences and themeMode sync DOM and reset() keeps themeMode", () => {
    const storage = new MemoryStorage();
    const root = createFakeDomRoot();
    const fakeWindow = createFakeWindow();
    const store = createPreferencesStore({
      storage,
      root,
      mediaQuery: { matches: false, addEventListener() {}, removeEventListener() {} },
      windowTarget: fakeWindow,
    });
    try {
      store.setThemeMode("dark");
      store.update({ font: "宋体", size: 18, width: 48, leading: 1.9, gap: 20, palette: "千里青绿", code: "石墨" });
      assert.equal(root.dataset.theme, "dark");
      assert.equal(root.classList.contains("dark"), true);
      assert.equal(root.dataset.olFont, "宋体");
      assert.equal(root.dataset.olPalette, "千里青绿");
      assert.equal(root.dataset.olCode, "石墨");
      assert.equal(root.style.getProperty("--ol-size"), "18px");
      assert.equal(storage.getItem(UI_THEME_KEY), "dark");
      assert.equal(storage.getItem(FOLLOW_SYSTEM_THEME_KEY), "0");
      assert.ok(storage.getItem(READING_PREFERENCES_KEY));

      store.reset();
      const afterReset = store.getSnapshot();
      assert.equal(afterReset.reading.font, "系统黑体");
      assert.equal(afterReset.reading.size, 16);
      assert.equal(afterReset.themeMode, "dark", "阅读弹窗重置不应改变当前深浅主题");
      assert.equal(root.dataset.theme, "dark");
    } finally {
      store.dispose();
    }
  });
});

describe("R04 invalid input normalization & secret zero-plaintext guard", () => {
  test("out-of-range zoom, corrupted JSON and invalid enums normalize safely", () => {
    assert.equal(clampUiZoom(0.1), 0.5);
    assert.equal(clampUiZoom(99), 2);
    assert.equal(clampUiZoom(Number.NaN), 1);
    assert.equal(clampUiZoom(Number.POSITIVE_INFINITY), 1);

    const storage = new MemoryStorage({
      [GENERAL_SETTINGS_KEY]: "{broken",
      [SECURITY_SETTINGS_KEY]: "{broken",
      [READING_PREFERENCES_KEY]: "{broken",
    });
    assert.deepEqual(readGeneralSettings(storage), DEFAULT_GENERAL_SETTINGS);
    assert.deepEqual(readSecuritySettings(storage), DEFAULT_SECURITY_SETTINGS);

    assert.equal(normalizeCountryPreference("xx"), "auto");
    assert.equal(normalizeApprovalMode("full"), "ask");
    assert.equal(normalizeWorkflowScale("huge"), "medium");
    assert.equal(normalizeGitApprovalLevel("sometimes"), "never");
    assert.deepEqual(normalizeMcpPolicies({ " ": "act", ok: "read", bad: "sudo" }), { ok: "read" });
  });

  test("maskSecretVaultItems strips all secret fields and desktop mirror excludes proxy/language", async () => {
    const masked = maskSecretVaultItems({
      items: [
        {
          name: "ol_model_test_abcd1234",
          note: "demo",
          hint: "••••99",
          value: "sk-live-secret-must-drop",
          secret: "secret-must-drop",
          token: "tok-must-drop",
          password: "pwd-must-drop",
        },
      ],
    });
    assert.deepEqual(masked, [
      {
        name: "ol_model_test_abcd1234",
        note: "demo",
        hint: "••••99",
        configured: true,
      },
    ]);
    const serialized = JSON.stringify(masked);
    for (const forbidden of ["sk-live-secret", "secret-must-drop", "tok-must-drop", "pwd-must-drop"]) {
      assert.equal(serialized.includes(forbidden), false, `脱敏结果不应包含 ${forbidden}`);
    }

    const storage = new MemoryStorage();
    const desktop = createFakeDesktopStore();
    const prefs = createGeneralPreferences(desktop, () => {}, storage, { windowTarget: null });
    try {
      await prefs.flush();
      prefs.update({
        language: "en-US",
        proxyEnabled: true,
        proxyUrl: "http://user:pass@127.0.0.1:7890",
        proxyPort: 7890,
        showTimeline: true,
      });
      await prefs.flush();
      const mirrored = desktop.data.get(GENERAL_SETTINGS_KEY);
      assert.equal("proxyUrl" in mirrored, false);
      assert.equal("proxyEnabled" in mirrored, false);
      assert.equal("proxyPort" in mirrored, false);
      assert.equal("language" in mirrored, false);
      assert.equal(mirrored.showTimeline, true);
    } finally {
      prefs.dispose();
    }
  });
});

describe("R04 multi-window storage sync & cross-tab security sync", () => {
  test("createGeneralPreferences listens to storage events without echoing writes", async () => {
    const storage = new MemoryStorage();
    const desktop = createFakeDesktopStore();
    const fakeWindow = createFakeWindow();
    const applied = [];
    let notifyCount = 0;

    const prefs = createGeneralPreferences(
      desktop,
      (snap) => applied.push(snap),
      storage,
      { windowTarget: fakeWindow },
    );
    const unsub = prefs.subscribe(() => {
      notifyCount += 1;
    });
    await prefs.flush();
    assert.equal(fakeWindow.listenerCount(), 1);
    const writesBefore = desktop.writes.length;

    let storageSetCalls = 0;
    const origSetItem = storage.setItem.bind(storage);
    storage.setItem = (k, v) => {
      storageSetCalls += 1;
      origSetItem(k, v);
    };

    // 模拟另一窗口修改了 openlumind.general.v1
    origSetItem(
      GENERAL_SETTINGS_KEY,
      JSON.stringify({ ...DEFAULT_GENERAL_SETTINGS, country: "US", showSendTime: true, uiZoom: 1.5 }),
    );
    fakeWindow.dispatchStorage({ key: GENERAL_SETTINGS_KEY });

    assert.equal(prefs.getSnapshot().country, "US");
    assert.equal(prefs.getSnapshot().showSendTime, true);
    assert.equal(prefs.getSnapshot().uiZoom, 1.5);
    assert.equal(notifyCount, 1);
    assert.equal(applied.at(-1)?.country, "US");
    assert.equal(storageSetCalls, 0, "收到 storage 事件后不得回写 localStorage");
    assert.equal(desktop.writes.length, writesBefore, "收到 storage 事件后不得触发 desktop.set");

    // 模拟另一窗口只改了 openlumind.ui-zoom
    origSetItem(UI_ZOOM_KEY, "0.9");
    fakeWindow.dispatchStorage({ key: UI_ZOOM_KEY, newValue: "0.9" });
    assert.equal(prefs.getSnapshot().uiZoom, 0.9);
    assert.equal(storageSetCalls, 0);

    // 无关 key 不触发更新
    const countBeforeUnrelated = notifyCount;
    fakeWindow.dispatchStorage({ key: "unrelated.key" });
    assert.equal(notifyCount, countBeforeUnrelated);

    unsub();
    prefs.dispose();
    assert.equal(fakeWindow.listenerCount(), 0, "dispose 应移除 storage 监听器");

    origSetItem(
      GENERAL_SETTINGS_KEY,
      JSON.stringify({ ...DEFAULT_GENERAL_SETTINGS, country: "DE" }),
    );
    fakeWindow.dispatchStorage({ key: GENERAL_SETTINGS_KEY });
    assert.equal(prefs.getSnapshot().country, "US", "dispose 后不应再响应 storage 事件");
  });

  test("subscribeSecuritySettings syncs same-window writes and cross-window storage events", () => {
    const storage = new MemoryStorage();
    const fakeWindow = createFakeWindow();
    const received = [];

    const unsub = subscribeSecuritySettings(
      (next) => received.push(next),
      { storage, windowTarget: fakeWindow },
    );
    assert.equal(fakeWindow.listenerCount(), 1);

    // 模拟 AgentTab 同窗口修改
    writeSecuritySettings({ defaultApprovalMode: "auto", blockDangerousCommands: false }, storage);
    assert.deepEqual(received.at(-1), {
      defaultApprovalMode: "auto",
      blockDangerousCommands: false,
    });

    // 模拟另一窗口修改 openlumind.security.v1
    storage.setItem(
      SECURITY_SETTINGS_KEY,
      JSON.stringify({ defaultApprovalMode: "strict", blockDangerousCommands: true }),
    );
    fakeWindow.dispatchStorage({ key: SECURITY_SETTINGS_KEY });
    assert.deepEqual(received.at(-1), {
      defaultApprovalMode: "strict",
      blockDangerousCommands: true,
    });

    unsub();
    assert.equal(fakeWindow.listenerCount(), 0);
    const countBefore = received.length;
    writeSecuritySettings({ defaultApprovalMode: "ask", blockDangerousCommands: true }, storage);
    assert.equal(received.length, countBefore, "取消订阅后不应再收到更新");

    const agentSource = readFileSync(join(SETTINGS_DIR, "AgentTab.tsx"), "utf8");
    const securitySource = readFileSync(join(SETTINGS_DIR, "SecurityTab.tsx"), "utf8");
    assert.ok(agentSource.includes("subscribeSecuritySettings("));
    assert.ok(agentSource.includes("securityPort?.onChange?.(next)"));
    assert.ok(securitySource.includes("subscribeSecuritySettings("));
  });
});

describe("R04 shortcut rebind, conflict preemption and reset", () => {
  test("applyShortcutRebind resolves conflict, disables old alias and reset restores defaults", () => {
    assert.ok(SHORTCUT_DEFINITIONS.length >= 34);
    const rebound = applyShortcutRebind({}, "file.settings", "mod+p", "mac");
    const mapped = effectiveBindingMap(rebound, "mac");
    assert.equal(mapped["mod+p"], "file.settings");
    assert.equal(mapped["mod+,"], undefined, "旧默认键应被解除");
    assert.equal(
      Object.values(mapped).includes("view.quickOpen"),
      false,
      "被抢占的动作不应继续占用 mod+p",
    );

    const restored = effectiveBindingMap({}, "mac");
    assert.equal(restored["mod+,"], "file.settings");
    assert.equal(restored["mod+p"], "view.quickOpen");
  });
});

describe("R04 follow-up: unified voiceStyle, reset copy & cross-window locale sync", () => {
  test("AgentTab exposes 4 voiceStyle options including professional and search hits speaking style", () => {
    const storage = new MemoryStorage();
    writeGeneralSettings({ ...DEFAULT_GENERAL_SETTINGS, voiceStyle: "professional" }, storage);
    const registries = createContributionRegistries();
    const registration = registerDefaultSettingsTabs(registries.settingsTabs);
    try {
      const tabs = registries.settingsTabs.list();
      const agentTab = tabs.find((t) => t.id === "agent");
      const html = renderToStaticMarkup(h(AgentTab, { tab: agentTab, storage }));
      assert.match(html, /data-testid="agent-speaking-style"/);
      assert.match(html, /专业/, "AgentTab 在 voiceStyle=professional 时应显示「专业」而非回退为标准");

      const zhHit = searchSettings(tabs, "专业", "zh-CN");
      assert.ok(zhHit.some((item) => item.id === "agent" && item.label === "说话风格"));
      const enHit = searchSettings(tabs, "professional", "en-US");
      assert.ok(enHit.some((item) => item.id === "agent"));
    } finally {
      registration.dispose();
    }
  });

  test("ChatOrchestrator honors professional voiceStyle directly from readGeneralSettings", async () => {
    let capturedHeaders = null;
    const fakeGateway = {
      baseUrl: "http://127.0.0.1:0",
      async *streamChatCompletions(req) {
        capturedHeaders = req.headers;
        yield { choices: [{ delta: { content: "ok" }, finish_reason: "stop" }] };
      },
    };
    const orchestrator = new ChatOrchestrator({
      sessionId: "r04-voice-test",
      gatewayClient: fakeGateway,
      modelProvider: () => "test-model",
      readGeneralSettings: () => ({ ...DEFAULT_GENERAL_SETTINGS, voiceStyle: "professional" }),
      workspaceRoot: "/tmp/ws",
    });
    try {
      await orchestrator.sendMessage("你好");
      assert.equal(capturedHeaders?.voice, "professional", "不应把 general.voiceStyle=professional 静默回退为 default");
    } finally {
      orchestrator.dispose();
    }
  });

  test("general.reset.detail covers conversation display and auto-resume in zh-CN & en-US", () => {
    assert.match(zhCN["general.reset.detail"], /对话显示与自动恢复/);
    assert.match(enUS["general.reset.detail"], /conversation display and auto-resume/i);
  });

  test("subscribeLocaleStorage syncs cross-window locale without echoing storage writes", () => {
    const storage = new MemoryStorage({ [LOCALE_STORAGE_KEY]: "zh-CN" });
    const fakeWindow = createFakeWindow();
    const root = {
      lang: "zh-CN",
      dataset: {},
      setAttribute(name, val) {
        if (name === "lang") this.lang = val;
      },
    };
    let setItemCalls = 0;
    const origSetItem = storage.setItem.bind(storage);
    storage.setItem = (k, v) => {
      setItemCalls += 1;
      origSetItem(k, v);
    };

    const prevLocale = getLocale();
    const unsub = subscribeLocaleStorage({ storage, root, windowTarget: fakeWindow });
    try {
      setLocale("zh-CN", { persist: false, root });
      assert.equal(fakeWindow.listenerCount(), 1);

      origSetItem(LOCALE_STORAGE_KEY, "en-US");
      fakeWindow.dispatchStorage({ key: LOCALE_STORAGE_KEY, newValue: "en-US" });
      assert.equal(getLocale(), "en-US");
      assert.equal(root.lang, "en-US");
      assert.equal(setItemCalls, 0, "收到 storage 事件后不得回写 openlumind.locale");

      unsub();
      assert.equal(fakeWindow.listenerCount(), 0);
      origSetItem(LOCALE_STORAGE_KEY, "zh-CN");
      fakeWindow.dispatchStorage({ key: LOCALE_STORAGE_KEY, newValue: "zh-CN" });
      assert.equal(getLocale(), "en-US", "取消订阅后不应再响应 storage 事件");
    } finally {
      unsub();
      setLocale(prevLocale, { persist: false });
    }
  });
});
