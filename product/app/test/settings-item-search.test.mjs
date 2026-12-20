// Group G · P2-5 (G2)：宿主装配型设置页的按项搜索、真实控件锚点、展开/滚动/聚焦/高亮与中英文定位守卫。
import { describe, test } from "node:test";
import assert from "node:assert/strict";
import { registerHooks } from "node:module";
import { register } from "tsx/esm/api";
import React, { createElement as h } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { parse } from "node-html-parser";

// ShortcutsTab 直接 import CSS（Vite 处理）；Node 测试里用空模块短路，保证加载的是同一个真实组件。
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

const { MemoryStorage } = await import("../src-next/core/storage/index.ts");
const { createContributionRegistries } = await import("../src-next/core/registry/index.ts");
const { setLocale } = await import("../src-next/shared/i18n/index.ts");
const {
  SETTINGS_SEARCH_INDEX,
  searchSettings,
} = await import("../src-next/features/settings/settingsModel.ts");
const { SETTINGS_ITEM_INDEX } = await import(
  "../src-next/features/settings/settingsItemIndex.ts"
);
const {
  DEFAULT_SETTINGS_TAB_SPECS,
  registerDefaultSettingsTabs,
} = await import("../src-next/features/settings/defaultSettingsTabs.ts");
const { registerDefaultReaPlugin } = await import(
  "../src-next/features/rea/defaultReaPlugin.ts"
);
const { localizeSettingsSearchEntry, localizeSettingsTabTitle, TRANSLATED_SETTINGS_TABS } = await import(
  "../src-next/features/settings/settingsLocale.ts"
);
const {
  SETTINGS_ANCHOR_ATTR,
  SETTINGS_HIGHLIGHT_ATTR,
  SETTINGS_REVEALED_ATTR,
  clearSettingsAnchorHighlight,
  findSettingsAnchor,
  revealSettingsAnchor,
} = await import("../src-next/shared/settingsSearch.tsx");

const { ShortcutsTab } = await import("../src-next/features/settings/ShortcutsTab.tsx");
const { MemoryRulesView } = await import("../src-next/features/memory/MemoryRulesView.tsx");
const { createMemoryStore } = await import("../src-next/features/memory/memoryStore.ts");
const { ModelsSettingsView } = await import("../src-next/features/models/ModelDialog.tsx");
const { createModelStore } = await import("../src-next/features/models/modelStore.ts");
const { ExtensionsMarketView } = await import(
  "../src-next/features/extensions/ExtensionsMarketView.tsx"
);
const { ExtensionsStore } = await import(
  "../src-next/features/extensions/extensionsStore.ts"
);
const { MarketplaceStore } = await import(
  "../src-next/features/extensions/marketplaceStore.ts"
);
const { McpSettingsView } = await import("../src-next/features/mcp/McpSettingsView.tsx");
const { McpStore } = await import("../src-next/features/mcp/mcpStore.ts");
const { SkillsSettingsView } = await import(
  "../src-next/features/skills/SkillsSettingsView.tsx"
);
const { SkillsStore } = await import("../src-next/features/skills/skillsStore.ts");
const { SshPanel } = await import("../src-next/features/ssh/SshPanel.tsx");
const { createSshStore } = await import("../src-next/features/ssh/sshStore.ts");
const { ProxyPanel } = await import("../src-next/features/proxy/ProxyPanel.tsx");
const { createProxyStore } = await import("../src-next/features/proxy/proxyStore.ts");
const { DiagnosticsView } = await import(
  "../src-next/features/diagnostics/DiagnosticsView.tsx"
);
const { createDiagnosticsStore } = await import(
  "../src-next/features/diagnostics/diagnosticsStore.ts"
);
const { ReaPanel } = await import("../src-next/features/rea/ReaPanel.tsx");
const { createReaStore } = await import("../src-next/features/rea/reaStore.ts");

const GAP_PAGES = [
  "shortcuts",
  "memory",
  "models",
  "extensions",
  "mcp",
  "skills",
  "ssh",
  "proxy",
  "diagnostics",
  "rea-module",
];

const ALLOWED_TABS = {
  memory: new Set(["memories", "rules", "create"]),
  models: new Set(["registry", "editor", "discover"]),
  extensions: new Set(["installed", "builtin", "marketplace"]),
  mcp: new Set(["form", "form-remote"]),
  skills: new Set(["form"]),
};

const ENGLISH_QUERY_BY_PAGE = {
  shortcuts: "shortcut",
  memory: "memory",
  models: "api key",
  extensions: "marketplace",
  mcp: "environment",
  skills: "skill.md",
  ssh: "keychain",
  proxy: "mitmproxy",
  diagnostics: "tcc",
  "rea-module": "doctor",
};

const PRIVACY_MARKERS = [
  "PRIVATE_MEMORY_TOKEN_123",
  "PRIVATE_MODEL_SECRET_MARKER_0000",
  "private-host.internal",
  "https://secret.example/private-path",
  "PRIVATE_LOG_LINE_456",
  "Private Extension Name",
  "private-skill-name",
];

function createRegisteredTabs() {
  const registries = createContributionRegistries();
  const disposables = [
    registerDefaultSettingsTabs(registries.settingsTabs),
    registerDefaultReaPlugin(registries),
  ];
  return {
    tabs: registries.settingsTabs.list(),
    dispose() {
      for (const item of disposables) item.dispose();
    },
  };
}

function ancestorLabelText(el) {
  let current = el;
  while (current) {
    if (current.tagName && current.tagName.toLowerCase() === "label") {
      return current.textContent || "";
    }
    current = current.parentNode;
  }
  return "";
}

function collectAnchors(html) {
  const root = parse(html);
  return root.querySelectorAll(`[${SETTINGS_ANCHOR_ATTR}]`).map((el) => ({
    anchor: el.getAttribute(SETTINGS_ANCHOR_ATTR),
    accessibleText: [
      el.textContent || "",
      el.getAttribute("aria-label") || "",
      el.getAttribute("placeholder") || "",
      ancestorLabelText(el),
    ].join(" "),
    tagName: el.tagName.toLowerCase(),
  }));
}

function renderPage(pageId) {
  const renders = [];
  const push = (html) => {
    renders.push({ html, anchors: collectAnchors(html) });
  };
  switch (pageId) {
    case "shortcuts":
      push(renderToStaticMarkup(h(ShortcutsTab, {})));
      break;
    case "memory": {
      const store = createMemoryStore({ port: {}, workspaceRoot: "" });
      push(renderToStaticMarkup(h(MemoryRulesView, { store })));
      store.setActiveTab("rules");
      push(renderToStaticMarkup(h(MemoryRulesView, { store })));
      store.setActiveTab("memories");
      push(renderToStaticMarkup(h(MemoryRulesView, { store, defaultCreating: true })));
      break;
    }
    case "models": {
      const store = createModelStore({ storage: new MemoryStorage() });
      for (const defaultTab of ["registry", "editor", "discover"]) {
        push(
          renderToStaticMarkup(
            h(ModelsSettingsView, {
              store,
              onRefreshModels: async () => {},
              defaultTab,
            }),
          ),
        );
      }
      break;
    }
    case "extensions": {
      const store = new ExtensionsStore({ port: {} });
      const marketplaceStore = new MarketplaceStore({ port: {} });
      for (const defaultTab of ["installed", "builtin", "marketplace"]) {
        push(
          renderToStaticMarkup(
            h(ExtensionsMarketView, { store, marketplaceStore, defaultTab }),
          ),
        );
      }
      break;
    }
    case "mcp": {
      const store = new McpStore({ port: {}, workspaceRoot: "" });
      push(renderToStaticMarkup(h(McpSettingsView, { store })));
      push(
        renderToStaticMarkup(
          h(McpSettingsView, { store, defaultFormOpen: true, defaultFormTransport: "stdio" }),
        ),
      );
      push(
        renderToStaticMarkup(
          h(McpSettingsView, { store, defaultFormOpen: true, defaultFormTransport: "http" }),
        ),
      );
      break;
    }
    case "skills": {
      const store = new SkillsStore({ port: {}, workspaceRoot: "" });
      push(renderToStaticMarkup(h(SkillsSettingsView, { store })));
      push(renderToStaticMarkup(h(SkillsSettingsView, { store, defaultCreating: true })));
      break;
    }
    case "ssh": {
      const store = createSshStore({ port: {}, isDesktopRuntime: false });
      push(renderToStaticMarkup(h(SshPanel, { store })));
      break;
    }
    case "proxy": {
      const store = createProxyStore({ port: {}, isDesktopRuntime: false });
      push(renderToStaticMarkup(h(ProxyPanel, { store })));
      break;
    }
    case "diagnostics": {
      const store = createDiagnosticsStore({ port: {} });
      push(renderToStaticMarkup(h(DiagnosticsView, { store })));
      break;
    }
    case "rea-module": {
      const store = createReaStore({
        getState: async () => ({}),
        saveState: async () => ({}),
        probeEnv: async () => ({}),
        installManaged: async () => ({}),
        uninstallManaged: async () => {},
        runDoctor: async () => ({}),
      });
      push(renderToStaticMarkup(h(ReaPanel, { store })));
      break;
    }
    default:
      throw new Error(`unknown gap page ${pageId}`);
  }
  return renders;
}

describe("G2 per-item settings index covers every registered page with real controls", () => {
  test("coverage guard: all registered tabs have an index, gap pages are item-indexed, unregistered pages stay hidden", () => {
    const { tabs, dispose } = createRegisteredTabs();
    try {
      const registeredIds = tabs.map((tab) => tab.id);
      assert.ok(registeredIds.includes("rea-module"), "REA 插件页签应已注册");
      const staticIds = new Set(Object.keys(SETTINGS_SEARCH_INDEX));
      const itemIds = new Set(Object.keys(SETTINGS_ITEM_INDEX));
      for (const id of registeredIds) {
        assert.ok(
          staticIds.has(id) || itemIds.has(id),
          `已注册设置页 ${id} 既没有静态行索引也没有按项索引（无可定位行时须显式说明事实）`,
        );
      }
      for (const id of [...staticIds, ...itemIds]) {
        assert.ok(registeredIds.includes(id), `索引页 ${id} 未注册，不得出现在搜索中`);
      }
      assert.deepEqual([...itemIds].sort(), [...GAP_PAGES].sort());
      assert.equal(staticIds.has("shortcuts"), false);
      assert.equal(staticIds.has("memory"), false);

      for (const [pageId, entries] of Object.entries(SETTINGS_ITEM_INDEX)) {
        assert.ok(entries.length > 0, `${pageId} 索引为空`);
        const anchors = new Set();
        const labels = new Set();
        for (const entry of entries) {
          assert.match(entry.anchor, new RegExp(`^${pageId}:`), `${pageId} 锚点前缀漂移: ${entry.anchor}`);
          assert.equal(anchors.has(entry.anchor), false, `${pageId} 锚点重复: ${entry.anchor}`);
          anchors.add(entry.anchor);
          assert.ok(entry.label.trim(), `${pageId} 条目 ${entry.anchor} 缺少 label`);
          assert.equal(labels.has(entry.label), false, `${pageId} label 重复: ${entry.label}`);
          labels.add(entry.label);
          // 不允许只堆关键词：每条 hint 都要有描述句（中文句号）和英文检索词。
          assert.match(entry.hint, /[一-鿿]/, `${entry.anchor} hint 缺少中文说明`);
          assert.match(entry.hint, /[a-z]/, `${entry.anchor} hint 缺少英文检索词`);
          assert.ok(entry.hint.includes("。"), `${entry.anchor} hint 应为说明句而非关键词堆砌`);
          if (entry.tab) {
            assert.ok(
              ALLOWED_TABS[pageId]?.has(entry.tab),
              `${pageId} 条目 ${entry.anchor} 声明了未知展开目标 ${entry.tab}`,
            );
          }
          const hits = searchSettings(tabs, entry.label, "zh-CN");
          const hit = hits.find((item) => item.id === pageId && item.anchor === entry.anchor);
          assert.ok(hit, `${pageId} 搜索 "${entry.label}" 未返回带 anchor 的条目命中`);
          assert.notEqual(hit.where, "整页", `${pageId} 条目 "${entry.label}" 仍退化为整页入口`);
          assert.equal(hit.label, entry.label);
          if (entry.section) {
            assert.equal(hit.section, entry.section);
            assert.ok(hit.where.endsWith(entry.section), `where 应包含真实分区 ${entry.section}`);
          }
        }
      }
      // 需要展开子页签/表单的页面必须有显式 tab 声明；纯固定控件页不得乱声明。
      for (const pageId of Object.keys(ALLOWED_TABS)) {
        assert.ok(
          SETTINGS_ITEM_INDEX[pageId].some((entry) => entry.tab),
          `${pageId} 应至少有一条带 tab 展开动作的条目`,
        );
      }
      for (const pageId of ["shortcuts", "ssh", "proxy", "diagnostics", "rea-module"]) {
        assert.equal(
          SETTINGS_ITEM_INDEX[pageId].some((entry) => entry.tab),
          false,
          `${pageId} 没有隐藏子页，不应声明 tab`,
        );
      }
    } finally {
      dispose();
    }
  });

  test("bidirectional SSR guard: every index entry maps to a real rendered control and every anchored control is indexed", () => {
    for (const pageId of GAP_PAGES) {
      const entries = SETTINGS_ITEM_INDEX[pageId];
      const byAnchor = new Map(entries.map((entry) => [entry.anchor, entry]));
      const renders = renderPage(pageId);
      const seenAnchors = new Set();

      for (const { html, anchors } of renders) {
        const inRender = new Set();
        for (const anchor of anchors) {
          assert.equal(
            inRender.has(anchor.anchor),
            false,
            `${pageId} 同一次渲染出现重复锚点 ${anchor.anchor}`,
          );
          inRender.add(anchor.anchor);
          const entry = byAnchor.get(anchor.anchor);
          assert.ok(
            entry,
            `${pageId} 渲染出未索引锚点 ${anchor.anchor}（索引与真实控件漂移）`,
          );
          assert.ok(
            anchor.accessibleText.includes(entry.label),
            `${pageId} 锚点 ${anchor.anchor} 的真实可见/无障碍文案不含索引标签 "${entry.label}"（实际: ${anchor.accessibleText.replace(/\s+/g, " ").slice(0, 120)}）`,
          );
          seenAnchors.add(anchor.anchor);
        }
        for (const entry of entries) {
          if (entry.section && inRender.has(entry.anchor)) {
            assert.ok(
              html.includes(entry.section),
              `${pageId} 锚点 ${entry.anchor} 所在渲染缺少可见分区 "${entry.section}"`,
            );
          }
        }
      }
      for (const entry of entries) {
        assert.ok(
          seenAnchors.has(entry.anchor),
          `${pageId} 索引条目 ${entry.anchor} ("${entry.label}") 没有任何真实组件状态渲染出对应控件`,
        );
      }
    }
  });

  test("locale guard: zh-CN labels and en-US English queries both locate item anchors after language switch", () => {
    const { tabs, dispose } = createRegisteredTabs();
    try {
      for (const pageId of GAP_PAGES) {
        const entries = SETTINGS_ITEM_INDEX[pageId];
        const first = entries[0];
        const zhHits = searchSettings(tabs, first.label, "zh-CN");
        assert.ok(
          zhHits.some((hit) => hit.id === pageId && hit.anchor === first.anchor),
          `${pageId} zh-CN 搜索 ${first.label} 应定位 ${first.anchor}`,
        );
      }
      setLocale("en-US", { persist: false });
      try {
        for (const pageId of GAP_PAGES) {
          const tab = tabs.find((item) => item.id === pageId);
          assert.ok(tab, `missing tab ${pageId}`);
          const displayTitle = localizeSettingsTabTitle(tab, "en-US");
          const query = ENGLISH_QUERY_BY_PAGE[pageId];
          const hits = searchSettings(tabs, query, "en-US");
          const itemHit = hits.find((hit) => hit.id === pageId && Boolean(hit.anchor));
          assert.ok(
            itemHit,
            `${pageId} 英文查询 "${query}" 未命中任何按项锚点（实际: ${hits
              .map((hit) => `${hit.id}:${hit.label}:${hit.anchor ?? "整页"}`)
              .join(",")}）`,
          );
          assert.ok(
            itemHit.where.startsWith(displayTitle),
            `${pageId} 英文结果 where 应使用本地化页名 "${displayTitle}"，实际 "${itemHit.where}"`,
          );
          // 英文界面下中文标签查询仍必须能定位同一个真实控件；已翻译页展示英文标签，未翻译页保持真实中文文案。
          const first = SETTINGS_ITEM_INDEX[pageId][0];
          const zhUnderEn = searchSettings(tabs, first.label, "en-US");
          const zhHit = zhUnderEn.find(
            (hit) => hit.id === pageId && hit.anchor === first.anchor,
          );
          assert.ok(
            zhHit,
            `${pageId} 英文界面下中文查询 "${first.label}" 应仍定位 ${first.anchor}`,
          );
          if (TRANSLATED_SETTINGS_TABS.has(pageId)) {
            assert.equal(
              zhHit.label,
              localizeSettingsSearchEntry(pageId, displayTitle, first, "en-US").label,
              "已翻译页面在英文界面下应展示英文标签并保留中文检索",
            );
          } else {
            assert.equal(zhHit.label, first.label, "未翻译页面应展示真实中文控件文案而非伪造英文");
          }
        }
      } finally {
        setLocale("zh-CN", { persist: false });
      }
    } finally {
      dispose();
    }
  });

  test("privacy guard: dynamic user data markers are never indexed or searchable", () => {
    const { tabs, dispose } = createRegisteredTabs();
    try {
      const serialized = JSON.stringify(SETTINGS_ITEM_INDEX);
      for (const marker of PRIVACY_MARKERS) {
        assert.equal(
          serialized.includes(marker),
          false,
          `索引泄漏了动态数据标记 ${marker}`,
        );
        assert.deepEqual(
          searchSettings(tabs, marker, "zh-CN"),
          [],
          `动态数据标记 ${marker} 不应命中任何设置搜索项`,
        );
      }
      // 未注册页（例如临时卸载 REA 插件）不再返回任何条目。
      const withoutRea = tabs.filter((tab) => tab.id !== "rea-module");
      assert.equal(
        searchSettings(withoutRea, "doctor", "zh-CN").some((hit) => hit.id === "rea-module"),
        false,
      );
    } finally {
      dispose();
    }
  });
});

// —— 无 jsdom 的轻量 DOM 替身：只实现定位器用到的节点能力，验证展开/滚动/聚焦/高亮真实调用链 ——
function matchesSimple(node, selector) {
  const value = selector.trim();
  if (!value) return false;
  if (value.startsWith("[") && value.endsWith("]")) {
    const inner = value.slice(1, -1);
    if (inner.includes("=")) {
      const [name, raw] = inner.split("=");
      const expected = raw.replace(/^["']|["']$/g, "");
      return node.getAttribute(name.trim()) === expected;
    }
    return node.getAttribute(inner.trim()) !== null;
  }
  if (value === 'a[href]') {
    return node.tagName === "a" && node.getAttribute("href") !== null;
  }
  return node.tagName === value;
}

function matchesSelector(node, selector) {
  return selector
    .split(",")
    .map((part) => part.trim())
    .some((part) => {
      if (part === '[tabindex]:not([tabindex="-1"])') {
        return node.getAttribute("tabindex") !== null && node.getAttribute("tabindex") !== "-1";
      }
      return matchesSimple(node, part);
    });
}

class FakeNode {
  constructor(tagName, attrs = {}, children = []) {
    this.tagName = tagName;
    this.attrs = { ...attrs };
    this.parentNode = null;
    this.children = [];
    this.focused = false;
    this.focusOptions = null;
    this.scrollOptions = null;
    this.animation = null;
    this.clicks = 0;
    for (const child of children) {
      child.parentNode = this;
      this.children.push(child);
    }
  }
  getAttribute(name) {
    return Object.prototype.hasOwnProperty.call(this.attrs, name)
      ? String(this.attrs[name])
      : null;
  }
  setAttribute(name, value) {
    this.attrs[name] = String(value);
  }
  removeAttribute(name) {
    delete this.attrs[name];
  }
  matches(selector) {
    return matchesSelector(this, selector);
  }
  closest(selector) {
    let current = this;
    while (current) {
      if (current.matches(selector)) return current;
      current = current.parentNode;
    }
    return null;
  }
  querySelectorAll(selector) {
    const out = [];
    const walk = (node) => {
      for (const child of node.children) {
        if (child.matches(selector)) out.push(child);
        walk(child);
      }
    };
    walk(this);
    return out;
  }
  querySelector(selector) {
    return this.querySelectorAll(selector)[0] ?? null;
  }
  scrollIntoView(options) {
    this.scrollOptions = options;
  }
  focus(options) {
    this.focused = true;
    this.focusOptions = options;
  }
  animate(keyframes, options) {
    this.animation = { keyframes, options };
    return { cancel() {} };
  }
  click() {
    this.clicks += 1;
  }
}

describe("G2 anchor reveal performs real expand / scroll / focus / highlight", () => {
  test("collapsed container expands via toggle, then scrolls, focuses inner control and highlights", () => {
    const changeButton = new FakeNode("button", {}, []);
    const row = new FakeNode(
      "div",
      { [SETTINGS_ANCHOR_ATTR]: "models:field:apiKey" },
      [changeButton],
    );
    const toggle = new FakeNode("button", { "data-ol-settings-toggle": "1" }, []);
    const collapsed = new FakeNode(
      "div",
      { "data-ol-settings-collapsed": "1" },
      [toggle, row],
    );
    const root = new FakeNode("section", {}, [collapsed]);

    const result = revealSettingsAnchor(root, "models:field:apiKey");
    assert.ok(result);
    assert.equal(result.expanded, true);
    assert.equal(toggle.clicks, 1, "折叠祖先应先点击展开开关");
    assert.deepEqual(row.scrollOptions, { block: "center", inline: "nearest" });
    assert.equal(changeButton.focused, true, "容器锚点应聚焦内部真实可交互控件");
    assert.deepEqual(changeButton.focusOptions, { preventScroll: true });
    assert.equal(row.getAttribute(SETTINGS_HIGHLIGHT_ATTR), "1");
    assert.equal(row.getAttribute(SETTINGS_REVEALED_ATTR), "models:field:apiKey");
    assert.ok(row.animation, "高亮应触发背景动画");
    assert.equal(result.focused, true);
    assert.equal(result.highlighted, true);

    clearSettingsAnchorHighlight(row);
    assert.equal(row.getAttribute(SETTINGS_HIGHLIGHT_ATTR), null);
    assert.equal(row.getAttribute(SETTINGS_REVEALED_ATTR), null);
  });

  test("direct interactive anchor focuses itself; disabled control still scrolls and highlights", () => {
    const input = new FakeNode(
      "input",
      { [SETTINGS_ANCHOR_ATTR]: "proxy:listenPort", "aria-label": "监听端口" },
      [],
    );
    const disabled = new FakeNode(
      "button",
      { [SETTINGS_ANCHOR_ATTR]: "proxy:check", disabled: "" },
      [],
    );
    const root = new FakeNode("div", {}, [input, disabled]);

    const inputResult = revealSettingsAnchor(root, "proxy:listenPort");
    assert.ok(inputResult);
    assert.equal(inputResult.focused, true);
    assert.equal(input.focused, true);
    assert.equal(input.scrollOptions.block, "center");

    const disabledResult = revealSettingsAnchor(root, "proxy:check");
    assert.ok(disabledResult);
    assert.equal(disabledResult.focused, false, "disabled 控件无法聚焦但必须仍高亮");
    assert.equal(disabledResult.highlighted, true);
    assert.equal(disabled.focused, false);
    assert.equal(disabled.getAttribute(SETTINGS_HIGHLIGHT_ATTR), "1");

    assert.equal(findSettingsAnchor(root, "missing:anchor"), null);
    assert.equal(revealSettingsAnchor(root, "missing:anchor"), null);
  });
});
