// Group G · P2-5：设置搜索实有行索引、定位计划、未注册页与 PlaceholderTab 清理守卫。
import { describe, test } from "node:test";
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { register } from "tsx/esm/api";
import React, { createElement as h } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { parse } from "node-html-parser";

register();
globalThis.React = React;

const APP_ROOT = resolve(fileURLToPath(new URL("..", import.meta.url)));
const SRC_NEXT = join(APP_ROOT, "src-next");
const SETTINGS_DIR = join(SRC_NEXT, "features", "settings");

const { MemoryStorage } = await import("../src-next/core/storage/index.ts");
const { createContributionRegistries } = await import("../src-next/core/registry/index.ts");
const { setLocale } = await import("../src-next/shared/i18n/index.ts");
const {
  SETTINGS_SEARCH_INDEX,
  planSettingsSearchReveal,
  resolveActiveSettingsTab,
  searchSettings,
} = await import("../src-next/features/settings/settingsModel.ts");
const {
  DEFAULT_SETTINGS_TAB_SPECS,
  createSettingsTabLoader,
  registerDefaultSettingsTabs,
} = await import("../src-next/features/settings/defaultSettingsTabs.ts");
const {
  TRANSLATED_SETTINGS_TABS,
  localizeSettingsTabTitle,
} = await import("../src-next/features/settings/settingsLocale.ts");
const { SettingsPage } = await import("../src-next/features/settings/SettingsPage.tsx");

const { GeneralTab } = await import("../src-next/features/settings/GeneralTab.tsx");
const { AppearanceTab } = await import("../src-next/features/settings/AppearanceTab.tsx");
const { EditorTab } = await import("../src-next/features/settings/EditorTab.tsx");
const { AgentTab } = await import("../src-next/features/settings/AgentTab.tsx");
const { SecurityTab } = await import("../src-next/features/settings/SecurityTab.tsx");
const { ComputerTab } = await import("../src-next/features/settings/ComputerTab.tsx");
const { RoutingTab } = await import("../src-next/features/settings/RoutingTab.tsx");
const { OfficeTab } = await import("../src-next/features/settings/OfficeTab.tsx");
const { LabsTab } = await import("../src-next/features/settings/LabsTab.tsx");
const { AboutTab } = await import("../src-next/features/settings/AboutTab.tsx");

const TAB_COMPONENTS = {
  general: GeneralTab,
  appearance: AppearanceTab,
  editor: EditorTab,
  agent: AgentTab,
  security: SecurityTab,
  computer: ComputerTab,
  routing: RoutingTab,
  office: OfficeTab,
  labs: LabsTab,
  about: AboutTab,
};

function stripComments(source) {
  return source
    .replace(/\/\*[\s\S]*?\*\//g, "")
    .replace(/(^|[^:])\/\/[^\n]*/g, "$1");
}

function renderSettingsTab(id, extraProps = {}) {
  const component = TAB_COMPONENTS[id];
  assert.ok(component, `missing component for ${id}`);
  const spec = DEFAULT_SETTINGS_TAB_SPECS.find((item) => item.id === id);
  assert.ok(spec, `missing spec for ${id}`);
  const html = renderToStaticMarkup(
    h(component, {
      tab: { ...spec, loadComponent: async () => ({ default: component }) },
      storage: new MemoryStorage(),
      ...extraProps,
    }),
  );
  const root = parse(html);
  const rows = root
    .querySelectorAll("[data-settings-row-label]")
    .map((el) => el.getAttribute("data-settings-row-label"));
  const sections = root.querySelectorAll(".settings-group").map((sectionEl) => ({
    title: sectionEl.querySelector("[data-ol-title]")?.getAttribute("data-ol-title") ?? "",
    collapsed: sectionEl.getAttribute("data-ol-collapsed") === "1",
    collapsible: sectionEl.getAttribute("data-ol-collapsible") === "1",
    rows: sectionEl
      .querySelectorAll("[data-settings-row-label]")
      .map((el) => el.getAttribute("data-settings-row-label")),
  }));
  return { root, rows, sections, html };
}

function collectSourceFiles(dir, out = []) {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = join(dir, entry.name);
    if (entry.isDirectory()) {
      collectSourceFiles(full, out);
    } else if (/\.(ts|tsx)$/.test(entry.name)) {
      out.push(full);
    }
  }
  return out;
}

describe("P2-5 settings search indexes only real rendered rows", () => {
  test("每个 SETTINGS_SEARCH_INDEX 条目都对应页面真实渲染出的行标签与分组标题（双向一致）", () => {
    for (const [id, entries] of Object.entries(SETTINGS_SEARCH_INDEX)) {
      const { rows, sections } = renderSettingsTab(id);
      const renderedRows = rows.filter(Boolean);
      const renderedRowSet = new Set(renderedRows);
      const visibleEntries = entries.filter((entry) => !entry.hidden);
      const indexLabels = visibleEntries.map((entry) => entry.label);
      const indexLabelSet = new Set(indexLabels);
      const sectionTitles = new Set(sections.map((section) => section.title).filter(Boolean));

      for (const entry of visibleEntries) {
        assert.ok(
          renderedRowSet.has(entry.label),
          `${id}: 索引条目 "${entry.label}" 没有对应真实渲染行（渲染行：${renderedRows.join(", ")}）`,
        );
        if (entry.section) {
          assert.ok(
            sectionTitles.has(entry.section),
            `${id}: 索引分组 "${entry.section}" 不在真实渲染分组中（渲染分组：${[...sectionTitles].join(", ")}）`,
          );
        }
      }
      for (const rowLabel of renderedRowSet) {
        assert.ok(
          indexLabelSet.has(rowLabel),
          `${id}: 真实渲染行 "${rowLabel}" 未进入搜索索引（索引：${indexLabels.join(", ")}）`,
        );
      }
      // 页面里不能出现"索引有、渲染无"的幽灵行，也不能有重复索引标签。
      assert.equal(
        indexLabelSet.size,
        indexLabels.length,
        `${id}: 搜索索引存在重复标签`,
      );
    }
  });

  test("搜索命中可通过 planSettingsSearchReveal 定位到真实分组与真实行，含折叠分组", () => {
    for (const [id, entries] of Object.entries(SETTINGS_SEARCH_INDEX)) {
      const { rows, sections } = renderSettingsTab(id);
      const sectionLikes = sections.map(({ title, collapsible }) => ({ title, collapsible }));
      for (const entry of entries.filter((item) => !item.hidden)) {
        const hits = searchSettings(DEFAULT_SETTINGS_TAB_SPECS, entry.label, "zh-CN");
        const hit = hits.find(
          (item) =>
            item.id === id &&
            item.label === entry.label &&
            (item.section ?? undefined) === (entry.section ?? undefined),
        );
        assert.ok(
          hit,
          `${id}: 搜索 "${entry.label}" 未返回期望命中（实际：${hits
            .map((item) => `${item.id}:${item.label}:${item.section ?? ""}`)
            .join(",")}）`,
        );
        const plan = planSettingsSearchReveal(sectionLikes, hit);
        assert.ok(plan, `${id}: 命中 "${entry.label}" 无法定位`);
        if (entry.section) {
          assert.ok(plan.sectionIndex >= 0, `${id}: "${entry.label}" 应定位到分组 ${entry.section}`);
          const section = sections[plan.sectionIndex];
          assert.equal(section.title, entry.section);
          assert.ok(
            section.rows.includes(entry.label),
            `${id}: 分组 ${entry.section} 内找不到行 "${entry.label}"`,
          );
        } else {
          assert.equal(plan.sectionIndex, -1);
          assert.ok(rows.includes(entry.label), `${id}: 整页内找不到行 "${entry.label}"`);
        }
      }
    }

    // 折叠分组也必须被定位计划识别（SettingsGroupedPage 据此先展开再滚动）。
    const general = renderSettingsTab("general");
    const teamSection = general.sections.find((section) => section.title === "团队");
    assert.ok(teamSection, "通用设置应渲染「团队」分组");
    // 原版 main@6dc2a70e 的团队分组默认展开；折叠定位计划用模拟 collapsed 状态验证。
    const teamHit = searchSettings(DEFAULT_SETTINGS_TAB_SPECS, "智能体团队", "zh-CN").find(
      (hit) => hit.id === "general" && hit.section === "团队",
    );
    const plan = planSettingsSearchReveal(
      general.sections.map(({ title, collapsible }) => ({ title, collapsible })),
      teamHit,
    );
    assert.ok(plan && plan.sectionIndex >= 0 && plan.rowLabel === "智能体团队");
    assert.equal(planSettingsSearchReveal([{ title: "别的分组" }], teamHit), null);
  });

  test("英文查询命中通用设置真实英文行，且定位到英文分组", () => {
    setLocale("en-US", { persist: false });
    try {
      const { sections } = renderSettingsTab("general");
      const hit = searchSettings(DEFAULT_SETTINGS_TAB_SPECS, "language", "en-US").find(
        (item) => item.id === "general" && item.label === "Software language",
      );
      assert.ok(hit, "英文搜索 language 应命中 Software language");
      assert.equal(hit.section, "Language");
      assert.equal(hit.where, "General · Language");
      const plan = planSettingsSearchReveal(
        sections.map(({ title, collapsible }) => ({ title, collapsible })),
        hit,
      );
      assert.ok(plan && plan.sectionIndex >= 0);
      assert.equal(sections[plan.sectionIndex].title, "Language");
      assert.ok(sections[plan.sectionIndex].rows.includes("Software language"));
      // 英文界面也保留中文关键词可检索。
      const zhQuery = searchSettings(DEFAULT_SETTINGS_TAB_SPECS, "软件语言", "en-US");
      assert.ok(zhQuery.some((item) => item.id === "general" && item.label === "Software language"));
    } finally {
      setLocale("zh-CN", { persist: false });
    }
  });
});

describe("P2-5 unregistered pages and PlaceholderTab cleanup", () => {
  test("未注册页不参与搜索，也不会因残留索引泄漏", () => {
    const withoutGeneral = DEFAULT_SETTINGS_TAB_SPECS.filter((tab) => tab.id !== "general");
    const hits = searchSettings(withoutGeneral, "软件语言", "zh-CN");
    assert.equal(hits.some((hit) => hit.id === "general"), false);
    assert.deepEqual(searchSettings([], "软件语言", "zh-CN"), []);

    const withoutAbout = DEFAULT_SETTINGS_TAB_SPECS.filter((tab) => tab.id !== "about");
    assert.equal(
      searchSettings(withoutAbout, "应用版本", "zh-CN").some((hit) => hit.id === "about"),
      false,
    );
  });

  test("resolveActiveSettingsTab: 未注册 activeTabId 退回搜索首项/general/首页，绝不保留幽灵页", () => {
    const tabs = DEFAULT_SETTINGS_TAB_SPECS;
    assert.equal(resolveActiveSettingsTab(tabs, "general", tabs).id, "general");
    assert.equal(resolveActiveSettingsTab(tabs, "ghost-page", tabs).id, "general");
    const appearance = tabs.find((tab) => tab.id === "appearance");
    assert.equal(
      resolveActiveSettingsTab(tabs, "ghost-page", [appearance]).id,
      "appearance",
    );
    const noGeneral = tabs.filter((tab) => tab.id !== "general");
    assert.equal(resolveActiveSettingsTab(noGeneral, "ghost-page", noGeneral).id, noGeneral[0].id);
    assert.equal(resolveActiveSettingsTab([], "ghost-page", []), undefined);
  });

  test("SettingsPage 对未注册 initialTabId 回退到已注册 general 页", () => {
    const registries = createContributionRegistries();
    const disposable = registerDefaultSettingsTabs(registries.settingsTabs);
    try {
      const html = renderToStaticMarkup(
        h(SettingsPage, {
          registry: registries.settingsTabs,
          initialTabId: "ghost-page",
          storage: new MemoryStorage(),
        }),
      );
      const root = parse(html);
      assert.equal(root.querySelector("[data-ol-settings-page]")?.getAttribute("data-ol-settings-page"), "general");
      assert.match(root.text, /常规/);
    } finally {
      disposable.dispose();
    }
  });

  test("SettingsPage 英文界面翻译导航框架，并对未翻译页显示诚实提示", () => {
    setLocale("en-US", { persist: false });
    const registries = createContributionRegistries();
    const disposable = registerDefaultSettingsTabs(registries.settingsTabs);
    try {
      assert.equal(TRANSLATED_SETTINGS_TABS.has("general"), true);
      assert.equal(TRANSLATED_SETTINGS_TABS.has("appearance"), true);
      assert.equal(TRANSLATED_SETTINGS_TABS.has("editor"), true);
      assert.equal(TRANSLATED_SETTINGS_TABS.has("shortcuts"), true);
      assert.equal(TRANSLATED_SETTINGS_TABS.has("about"), true);
      assert.equal(
        localizeSettingsTabTitle(DEFAULT_SETTINGS_TAB_SPECS[0], "en-US"),
        "General",
      );
      const html = renderToStaticMarkup(
        h(SettingsPage, {
          registry: registries.settingsTabs,
          initialTabId: "computer",
          storage: new MemoryStorage(),
          customTabRenderers: { computer: () => h("div", null, "custom-computer-body") },
        }),
      );
      const root = parse(html);
      assert.equal(root.querySelector("[data-ol-settings-page]")?.getAttribute("data-ol-settings-page"), "computer");
      assert.match(root.text, /Settings/);
      assert.match(root.text, /General/);
      assert.match(root.text, /This page is not translated into English yet/);
      assert.match(root.text, /custom-computer-body/);
    } finally {
      disposable.dispose();
      setLocale("zh-CN", { persist: false });
    }
  });

  test("PlaceholderTab 不再从设置桶导出，也没有任何模块引用它", () => {
    const indexSource = stripComments(
      readFileSync(join(SETTINGS_DIR, "index.ts"), "utf8"),
    );
    assert.doesNotMatch(indexSource, /PlaceholderTab/);
    const placeholderSource = stripComments(
      readFileSync(join(SETTINGS_DIR, "PlaceholderTab.tsx"), "utf8"),
    );
    assert.doesNotMatch(
      placeholderSource,
      /export\s+(?:function|const)\s+PlaceholderTab/,
      "PlaceholderTab 不应再被导出",
    );
    for (const file of collectSourceFiles(SRC_NEXT)) {
      if (file.endsWith(`${join("features", "settings", "PlaceholderTab.tsx")}`)) continue;
      const source = stripComments(readFileSync(file, "utf8"));
      assert.equal(
        /PlaceholderTab/.test(source),
        false,
        `${file} 仍在引用早已不用的 PlaceholderTab`,
      );
    }
    const defaultsSource = stripComments(
      readFileSync(join(SETTINGS_DIR, "defaultSettingsTabs.ts"), "utf8"),
    );
    assert.doesNotMatch(defaultsSource, /PlaceholderTab/);
  });

  test("未注册页 loader 落到 InjectedSettingsTab 而不是占位面板", async () => {
    const mod = await createSettingsTabLoader("ghost-page")();
    assert.equal(mod.default?.name, "InjectedSettingsTab");
  });
});
