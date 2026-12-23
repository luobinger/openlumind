// Group G · P1-7：Next 设置「外观」「编辑器」页签的双语渲染、词表一致、搜索定位与真实控件守卫。
import { describe, test, afterEach } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { register } from "tsx/esm/api";
import React, { createElement as h } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { parse } from "node-html-parser";

register();
globalThis.React = React;

const APP_ROOT = resolve(fileURLToPath(new URL("..", import.meta.url)));
const SETTINGS_DIR = join(APP_ROOT, "src-next", "features", "settings");
const CJK = /[\u4e00-\u9fff]/;

const { MemoryStorage, SETTINGS_GROUPS_KEY } = await import("../src-next/core/storage/index.ts");
const { createContributionRegistries } = await import("../src-next/core/registry/index.ts");
const { getLocale, setLocale, translateFor } = await import(
  "../src-next/shared/i18n/index.ts"
);
const { zhCN } = await import("../src-next/shared/i18n/messages.zh-CN.ts");
const { enUS } = await import("../src-next/shared/i18n/messages.en-US.ts");
const {
  DEFAULT_SETTINGS_TAB_SPECS,
  registerDefaultSettingsTabs,
} = await import("../src-next/features/settings/defaultSettingsTabs.ts");
const {
  SETTINGS_SEARCH_INDEX,
  planSettingsSearchReveal,
  searchSettings,
} = await import("../src-next/features/settings/settingsModel.ts");
const {
  TRANSLATED_SETTINGS_TABS,
  localizeSettingsSearchEntry,
  localizeSettingsSectionTitle,
} = await import("../src-next/features/settings/settingsLocale.ts");
const { DEFAULT_APPEARANCE_SNAPSHOT } = await import(
  "../src-next/features/settings/types.ts"
);
const { SettingsPage } = await import("../src-next/features/settings/SettingsPage.tsx");
const { AppearanceTab } = await import("../src-next/features/settings/AppearanceTab.tsx");
const { EditorTab } = await import("../src-next/features/settings/EditorTab.tsx");

afterEach(() => {
  setLocale("zh-CN", { persist: false });
});

function stripComments(source) {
  return source
    .replace(/\/\*[\s\S]*?\*\//g, "")
    .replace(/(^|[^:])\/\/[^\n]*/g, "$1");
}

function placeholderNames(text) {
  return [...String(text).matchAll(/\{(\w+)\}/g)].map((match) => match[1]).sort();
}

function createTrackingStorage(initial) {
  const memory = new MemoryStorage(initial);
  const writes = [];
  return {
    writes,
    getItem(key) {
      return memory.getItem(key);
    },
    setItem(key, value) {
      writes.push(["set", key]);
      memory.setItem(key, value);
    },
    removeItem(key) {
      writes.push(["remove", key]);
      memory.removeItem(key);
    },
    clear() {
      writes.push(["clear", "*"]);
      memory.clear();
    },
  };
}

function renderTab(Component, id, extraProps = {}) {
  const spec = DEFAULT_SETTINGS_TAB_SPECS.find((item) => item.id === id);
  assert.ok(spec, `missing settings tab spec: ${id}`);
  const storage = extraProps.storage ?? new MemoryStorage();
  const html = renderToStaticMarkup(
    h(Component, {
      tab: { ...spec, loadComponent: async () => ({ default: Component }) },
      storage,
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
    rows: sectionEl
      .querySelectorAll("[data-settings-row-label]")
      .map((el) => el.getAttribute("data-settings-row-label")),
  }));
  const ariaLabels = root
    .querySelectorAll("[aria-label]")
    .map((el) => el.getAttribute("aria-label"))
    .filter(Boolean);
  return { html, root, rows, sections, ariaLabels };
}

function sectionLikes(rendered) {
  return rendered.sections.map(({ title }) => ({ title, collapsible: true }));
}

describe("P1-7 Next settings Appearance and Editor localization", () => {
  test("zh-CN 保留原文，en-US 两页可见文案与 aria 无中文，来回切换随语言重渲染", () => {
    setLocale("zh-CN", { persist: false });
    const zhAppearance = renderTab(AppearanceTab, "appearance");
    const zhEditor = renderTab(EditorTab, "editor");
    assert.deepEqual(zhAppearance.rows, [
      "浅色",
      "深色",
      "正文字号",
      "阅读设置",
      "布局",
      "新外观",
      "界面缩放",
      "开场动画",
      "重看开场",
      "显示桌面伙伴",
      "桌面伙伴工坊",
      "天气",
      "提醒",
      "软件图标",
      "自定义软件皮肤",
      "跟随系统",
      "窗口材质",
    ]);
    assert.deepEqual(
      zhAppearance.sections.map(({ title }) => title),
      ["正文阅读", "界面模式", "桌面伙伴", "应用图标", "软件皮肤", ""],
    );
    assert.deepEqual(zhEditor.rows, [
      "字体",
      "编辑器字号",
      "行高",
      "自动换行",
      "Tab 宽度",
      "显示空白字符",
      "光标动画",
      "代码缩略图",
      "粘性滚动",
      "括号配对着色",
      "自动保存",
      "自动改写标识符拼写",
      "AI 自动翻译中文标识符",
      "编辑器灰字补全",
      "回滚行数",
    ]);
    assert.deepEqual(
      zhEditor.sections.map(({ title }) => title),
      ["字体", "显示", "自动处理", "终端"],
    );
    assert.equal(zhAppearance.html.includes("appearance.section."), false);
    assert.equal(zhEditor.html.includes("editor.section."), false);
    assert.ok(zhAppearance.html.includes("阅读设置 · 系统黑体 · 16 px"));
    assert.ok(zhAppearance.html.includes("IDE 和 Agent 共用"));
    assert.ok(zhAppearance.html.includes("实时预览 · 示例"));
    assert.ok(zhEditor.html.includes("0 = 自动"));
    assert.ok(zhEditor.html.includes("100,000 行"));

    setLocale("en-US", { persist: false });
    assert.equal(getLocale(), "en-US");
    const enAppearance = renderTab(AppearanceTab, "appearance");
    const enEditor = renderTab(EditorTab, "editor");
    assert.equal(
      enAppearance.root.text.match(CJK),
      null,
      `Appearance 英文可见文案残留中文：${enAppearance.root.text}`,
    );
    assert.equal(
      enEditor.root.text.match(CJK),
      null,
      `Editor 英文可见文案残留中文：${enEditor.root.text}`,
    );
    for (const label of [
      ...enAppearance.rows,
      ...enAppearance.ariaLabels,
      ...enEditor.rows,
      ...enEditor.ariaLabels,
    ]) {
      assert.equal(CJK.test(label), false, `en-US 标签/aria 仍含中文：${label}`);
    }
    assert.equal(
      enAppearance.rows.includes("Body font size"),
      true,
      "Appearance 应渲染英文行标签",
    );
    assert.equal(enAppearance.rows.includes("App icon"), true);
    assert.equal(enAppearance.rows.includes("Follow system"), true);
    assert.equal(enEditor.rows.includes("Editor font size"), true);
    assert.equal(enEditor.rows.includes("Scrollback lines"), true);
    assert.deepEqual(
      enAppearance.sections.map(({ title }) => title),
      [
        translateFor("en-US", "appearance.section.reading"),
        translateFor("en-US", "appearance.section.layout"),
        translateFor("en-US", "appearance.section.companion"),
        translateFor("en-US", "appearance.section.appIcon"),
        translateFor("en-US", "appearance.section.skin"),
        "",
      ],
    );
    assert.deepEqual(
      enEditor.sections.map(({ title }) => title),
      [
        translateFor("en-US", "editor.section.font"),
        translateFor("en-US", "editor.section.display"),
        translateFor("en-US", "editor.section.automation"),
        translateFor("en-US", "editor.section.terminal"),
      ],
    );
    assert.ok(enAppearance.html.includes("Reading settings · System sans-serif · 16 px"));
    assert.ok(enAppearance.html.includes("Live preview · Sample"));
    assert.ok(enEditor.html.includes("0 = Auto"));
    assert.ok(enEditor.html.includes("100,000 lines"));

    // 原始枚举值属于持久化数据，不得随语言翻译；英文可见选项文案不得含中文。
    const zhOptionValues = zhAppearance.root
      .querySelectorAll("option")
      .map((el) => el.getAttribute("value"));
    const enOptionValues = enAppearance.root
      .querySelectorAll("option")
      .map((el) => el.getAttribute("value"));
    assert.deepEqual(enOptionValues, zhOptionValues, "Appearance 选项枚举值不应随语言改变");
    for (const rawValue of [
      "系统黑体",
      "宋体",
      "楷体",
      "紧凑",
      "标准",
      "舒适",
      "自定义",
      "松烟玫瑰",
      "千里青绿",
      "羊绒焦糖",
      "单色",
      "跟随界面",
      "瓷白",
      "石墨",
    ]) {
      assert.ok(zhOptionValues.includes(rawValue), `缺少原始枚举值：${rawValue}`);
    }
    for (const option of enAppearance.root.querySelectorAll("option")) {
      assert.equal(CJK.test(option.text), false, `英文选项仍含中文：${option.text}`);
    }

    setLocale("zh-CN", { persist: false });
    const backAppearance = renderTab(AppearanceTab, "appearance");
    const backEditor = renderTab(EditorTab, "editor");
    assert.deepEqual(backAppearance.rows, zhAppearance.rows);
    assert.deepEqual(backAppearance.sections, zhAppearance.sections);
    assert.deepEqual(backEditor.rows, zhEditor.rows);
    assert.deepEqual(backEditor.sections, zhEditor.sections);
  });

  test("宿主动态 storageStatus 原样透传，不翻译", () => {
    setLocale("en-US", { persist: false });
    const appearancePort = {
      snapshot: DEFAULT_APPEARANCE_SNAPSHOT,
      storageStatus: "已保存到本机",
      onUpdate() {},
      onReset() {},
      onSetThemeMode() {},
    };
    const { html } = renderTab(AppearanceTab, "appearance", { appearancePort });
    assert.ok(html.includes("已保存到本机"), "宿主动态状态文案不得被翻译");
  });

  test("zh-CN / en-US 词表键集合与插值占位符完全一致，搜索索引键与中文原文逐字一致", () => {
    const zhKeys = Object.keys(zhCN).sort();
    const enKeys = Object.keys(enUS).sort();
    assert.deepEqual(enKeys, zhKeys, "zh-CN 与 en-US 词表键集合必须完全一致");
    for (const key of zhKeys) {
      assert.deepEqual(
        placeholderNames(enUS[key]),
        placeholderNames(zhCN[key]),
        `占位符不一致：${key}`,
      );
    }
    for (const key of [
      "appearance.readingSettings.button",
      "appearance.step.decrease",
      "appearance.step.increase",
      "appearance.step.valueAria",
      "appearance.step.valueAriaPlain",
    ]) {
      assert.ok(placeholderNames(zhCN[key]).length > 0, `${key} 应保留插值占位符`);
    }
    assert.equal(
      translateFor("en-US", "appearance.readingSettings.button", {
        font: "Songti serif",
        size: 16,
      }),
      "Reading settings · Songti serif · 16 px",
    );
    assert.equal(
      translateFor("en-US", "appearance.step.decrease", { label: "Body font size" }),
      "Decrease Body font size",
    );

    // 两页可见英文词条不得夹带中文；search.*.hint 允许保留中文别名做跨语言检索。
    const visibleEnKeys = zhKeys.filter(
      (key) =>
        key.startsWith("appearance.") ||
        key.startsWith("editor.") ||
        key === "settings.tab.appearance.description" ||
        key === "settings.tab.editor.description",
    );
    assert.ok(visibleEnKeys.length > 0);
    for (const key of visibleEnKeys) {
      assert.equal(CJK.test(enUS[key]), false, `en-US 可见词条仍含中文：${key}`);
    }

    for (const pageId of ["appearance", "editor"]) {
      const entries = SETTINGS_SEARCH_INDEX[pageId] ?? [];
      assert.ok(entries.length > 0, `${pageId} 搜索索引不能为空`);
      for (const entry of entries) {
        assert.ok(entry.labelKey, `${pageId}/${entry.label} 缺 labelKey`);
        assert.ok(entry.hintKey, `${pageId}/${entry.label} 缺 hintKey`);
        assert.equal(zhCN[entry.labelKey], entry.label, `${pageId}/${entry.label} labelKey 漂移`);
        assert.equal(zhCN[entry.hintKey], entry.hint, `${pageId}/${entry.label} hintKey 漂移`);
        if (entry.section) {
          assert.ok(entry.sectionKey, `${pageId}/${entry.label} 缺 sectionKey`);
          assert.equal(
            zhCN[entry.sectionKey],
            entry.section,
            `${pageId}/${entry.label} sectionKey 漂移`,
          );
        }
      }
    }
  });

  test("双语下两页渲染行/分组与搜索索引逐项一致，中英文标签都能命中并定位", () => {
    for (const locale of ["zh-CN", "en-US"]) {
      setLocale(locale, { persist: false });
      for (const [pageId, Component] of [
        ["appearance", AppearanceTab],
        ["editor", EditorTab],
      ]) {
        const rendered = renderTab(Component, pageId);
        const entries = (SETTINGS_SEARCH_INDEX[pageId] ?? []).filter((entry) => !entry.hidden);
        const pageTitle = translateFor(locale, `settings.tab.${pageId}.title`);
        const localizedEntries = entries.map((entry) =>
          localizeSettingsSearchEntry(pageId, pageTitle, entry, locale),
        );

        assert.deepEqual(
          rendered.rows,
          localizedEntries.map(({ label }) => label),
          `${locale}/${pageId} 渲染行顺序与搜索索引不一致`,
        );
        assert.equal(new Set(rendered.rows).size, rendered.rows.length);

        for (let index = 0; index < entries.length; index += 1) {
          const entry = entries[index];
          const localized = localizedEntries[index];
          const expectedSection = entry.section
            ? locale === "zh-CN"
              ? entry.section
              : translateFor(locale, entry.sectionKey)
            : undefined;
          assert.equal(localized.section, expectedSection);
          if (expectedSection) {
            const section = rendered.sections.find(({ title }) => title === expectedSection);
            assert.ok(section, `${locale}/${pageId} 缺少分组 ${expectedSection}`);
            assert.ok(
              section.rows.includes(localized.label),
              `${locale}/${pageId} 分组 ${expectedSection} 缺少行 ${localized.label}`,
            );
          }

          for (const query of new Set([localized.label, entry.label])) {
            const hit = searchSettings(DEFAULT_SETTINGS_TAB_SPECS, query, locale).find(
              (item) =>
                item.id === pageId &&
                item.label === localized.label &&
                item.section === expectedSection,
            );
            assert.ok(hit, `${locale}/${pageId} 搜索「${query}」应命中 ${localized.label}`);
            assert.equal(
              hit.where,
              expectedSection ? `${pageTitle} · ${expectedSection}` : pageTitle,
            );
            const plan = planSettingsSearchReveal(sectionLikes(rendered), hit);
            assert.ok(plan, `${locale}/${pageId} 搜索「${query}」缺少定位计划`);
            if (expectedSection) {
              assert.ok(plan.sectionIndex >= 0);
              assert.equal(rendered.sections[plan.sectionIndex].title, expectedSection);
              assert.ok(rendered.sections[plan.sectionIndex].rows.includes(localized.label));
            } else {
              assert.equal(plan.sectionIndex, -1);
              assert.ok(rendered.rows.includes(plan.rowLabel));
            }
          }
        }
      }
    }
  });

  test("Appearance 无分组定位、Editor 重复「字体/Font」定位与中英文交叉检索", () => {
    for (const locale of ["zh-CN", "en-US"]) {
      setLocale(locale, { persist: false });
      const pageTitle = translateFor(locale, "settings.tab.appearance.title");
      const appearance = renderTab(AppearanceTab, "appearance");
      for (const rawLabel of ["浅色", "深色", "跟随系统", "窗口材质"]) {
        const entry = SETTINGS_SEARCH_INDEX.appearance.find(
          (item) => item.label === rawLabel && !item.section,
        );
        assert.ok(entry, `缺少无分组条目 ${rawLabel}`);
        const localized = localizeSettingsSearchEntry("appearance", pageTitle, entry, locale);
        for (const query of new Set([localized.label, entry.label])) {
          const hit = searchSettings(DEFAULT_SETTINGS_TAB_SPECS, query, locale).find(
            (item) => item.id === "appearance" && item.label === localized.label && !item.section,
          );
          assert.ok(hit, `${locale} 搜索「${query}」应命中无分组行 ${localized.label}`);
          const plan = planSettingsSearchReveal(sectionLikes(appearance), hit);
          assert.ok(plan);
          assert.equal(plan.sectionIndex, -1);
          assert.equal(plan.rowLabel, localized.label);
          assert.ok(appearance.rows.includes(localized.label));
        }
      }

      const editorTitle = translateFor(locale, "settings.tab.editor.title");
      const editor = renderTab(EditorTab, "editor");
      const fontEntry = SETTINGS_SEARCH_INDEX.editor.find(
        (item) => item.label === "字体" && item.section === "字体",
      );
      assert.ok(fontEntry);
      const localizedFont = localizeSettingsSearchEntry("editor", editorTitle, fontEntry, locale);
      for (const query of new Set([localizedFont.label, fontEntry.label])) {
        const hits = searchSettings(DEFAULT_SETTINGS_TAB_SPECS, query, locale);
        const hit = hits.find(
          (item) =>
            item.id === "editor" &&
            item.label === localizedFont.label &&
            item.section === localizedFont.section,
        );
        assert.ok(hit, `${locale} 搜索「${query}」应命中 Editor 的字体行`);
        const plan = planSettingsSearchReveal(sectionLikes(editor), hit);
        assert.ok(plan);
        assert.equal(plan.sectionIndex, 0);
        assert.equal(plan.sectionTitle, localizedFont.section);
        assert.equal(editor.sections[0].title, localizedFont.section);
        assert.ok(editor.sections[0].rows.includes(localizedFont.label));
      }
    }

    // 中文界面用英文关键词也能命中；英文界面用中文原词也能命中。
    const zhTheme = searchSettings(DEFAULT_SETTINGS_TAB_SPECS, "theme", "zh-CN");
    assert.ok(zhTheme.some((hit) => hit.id === "appearance" && hit.label === "浅色"));
    assert.ok(zhTheme.some((hit) => hit.id === "appearance" && hit.label === "深色"));
    assert.ok(
      searchSettings(DEFAULT_SETTINGS_TAB_SPECS, "scrollback", "zh-CN").some(
        (hit) => hit.id === "editor" && hit.label === "回滚行数",
      ),
    );
    const enChineseQuery = searchSettings(DEFAULT_SETTINGS_TAB_SPECS, "正文字号", "en-US");
    assert.ok(
      enChineseQuery.some(
        (hit) => hit.id === "appearance" && hit.label === "Body font size",
      ),
    );
    assert.ok(
      searchSettings(DEFAULT_SETTINGS_TAB_SPECS, "回滚行数", "en-US").some(
        (hit) => hit.id === "editor" && hit.label === "Scrollback lines",
      ),
    );
    assert.ok(
      searchSettings(DEFAULT_SETTINGS_TAB_SPECS, "reading settings", "en-US").some(
        (hit) => hit.id === "appearance" && hit.label === "Reading settings",
      ),
    );
    assert.ok(
      searchSettings(DEFAULT_SETTINGS_TAB_SPECS, "自动处理", "en-US").some(
        (hit) => hit.id === "editor" && hit.label === "Auto save",
      ),
    );
  });

  test("同一设置项的中英文标签在任一界面语言下交叉搜索都能命中并定位", () => {
    for (const locale of ["zh-CN", "en-US"]) {
      const otherLocale = locale === "zh-CN" ? "en-US" : "zh-CN";
      setLocale(locale, { persist: false });
      for (const [pageId, Component] of [
        ["appearance", AppearanceTab],
        ["editor", EditorTab],
      ]) {
        const rendered = renderTab(Component, pageId);
        const pageTitle = translateFor(locale, `settings.tab.${pageId}.title`);
        const otherTitle = translateFor(otherLocale, `settings.tab.${pageId}.title`);
        for (const entry of (SETTINGS_SEARCH_INDEX[pageId] ?? []).filter((item) => !item.hidden)) {
          const localized = localizeSettingsSearchEntry(pageId, pageTitle, entry, locale);
          const other = localizeSettingsSearchEntry(pageId, otherTitle, entry, otherLocale);
          const hit = searchSettings(DEFAULT_SETTINGS_TAB_SPECS, other.label, locale).find(
            (item) =>
              item.id === pageId &&
              item.label === localized.label &&
              item.section === localized.section,
          );
          assert.ok(
            hit,
            `${locale} 搜索另一语言标签「${other.label}」应命中 ${pageId}/${localized.label}`,
          );
          const plan = planSettingsSearchReveal(sectionLikes(rendered), hit);
          assert.ok(plan, `${locale} 搜索「${other.label}」缺少定位计划`);
          if (localized.section) {
            assert.equal(plan.sectionTitle, localized.section);
            assert.ok(rendered.sections[plan.sectionIndex].rows.includes(localized.label));
          } else {
            assert.equal(plan.sectionIndex, -1);
            assert.ok(rendered.rows.includes(plan.rowLabel));
          }
        }
      }
    }
  });

  test("编辑器真实控件齐全、缺口仍显式标注，渲染和切换语言不写偏好", () => {
    assert.deepEqual(DEFAULT_APPEARANCE_SNAPSHOT, {
      reading: {
        font: "系统黑体",
        size: 16,
        width: 42,
        leading: 1.7,
        gap: 12,
        palette: "松烟玫瑰",
        code: "跟随界面",
      },
      density: "标准",
      themeMode: "system",
      resolvedTheme: "light",
    });

    const storage = createTrackingStorage();
    for (const locale of ["zh-CN", "en-US"]) {
      setLocale(locale, { persist: false });
      const appearance = renderTab(AppearanceTab, "appearance", { storage });
      const editor = renderTab(EditorTab, "editor", { storage });

      const switches = appearance.root.querySelectorAll('[role="switch"]');
      assert.equal(switches.length, 1, "Appearance 仅保留原有的「跟随系统」开关");
      assert.equal(
        switches[0].getAttribute("aria-label"),
        translateFor(locale, "appearance.followSystem.label"),
      );
      assert.equal(switches[0].getAttribute("aria-checked"), "true");
      const switchRow = appearance.root
        .querySelectorAll("[data-settings-row-label]")
        .find(
          (el) =>
            el.getAttribute("data-settings-row-label") ===
            translateFor(locale, "appearance.followSystem.label"),
        );
      assert.ok(switchRow?.querySelector('[role="switch"]'));
      for (const row of appearance.root.querySelectorAll("[data-settings-row-label]")) {
        if (row === switchRow) continue;
        if (row.querySelector('[role="switch"]')) {
          assert.fail(`Appearance 不得新增开关：${row.getAttribute("data-settings-row-label")}`);
        }
      }

      assert.equal(editor.root.querySelectorAll('[role="switch"]').length, 7);
      const editorRows = editor.root.querySelectorAll("[data-settings-row-label]");
      assert.equal(
        editorRows.length,
        SETTINGS_SEARCH_INDEX.editor.filter((entry) => !entry.hidden).length,
      );
      const controlledLabels = new Set(
        [
          "editor.font.label",
          "editor.fontSize.label",
          "editor.lineHeight.label",
          "editor.wordWrap.label",
          "editor.tabSize.label",
          "editor.renderWhitespace.label",
          "editor.cursorBlinking.label",
          "editor.minimap.label",
          "editor.stickyScroll.label",
          "editor.bracketPairColorization.label",
          "editor.autosave.label",
          "editor.rewriteIdentifiers.label",
          "editor.translateIdentifiers.label",
          "editor.inlineCompletion.label",
          "editor.terminalFontSize.label",
          "editor.terminalLineHeight.label",
          "editor.scrollback.label",
        ].map((key) => translateFor(locale, key)),
      );
      for (const row of editorRows) {
        const label = row.getAttribute("data-settings-row-label");
        if (controlledLabels.has(label)) {
          assert.ok(
            row.querySelector("button, input, select, textarea, [role='switch']"),
            `Editor 真实设置行缺少可写控件：${label}`,
          );
          assert.equal(
            row.querySelector(".ol-settings-readonly"),
            null,
            `Editor 已接线行不得伪装成只读：${label}`,
          );
        } else {
          assert.ok(
            row.querySelector(".ol-settings-readonly"),
            `Editor 未接入项必须保持诚实只读状态：${label}`,
          );
        }
      }

      // 主题卡片仍触发原主题枚举，不回写读写行为。
      const lightCard = appearance.root.querySelector('[data-testid="theme-card-light"]');
      assert.ok(lightCard);
      assert.equal(lightCard.getAttribute("aria-pressed"), "true");
      assert.equal(
        lightCard.getAttribute("data-settings-row-label"),
        translateFor(locale, "appearance.theme.light"),
      );
    }
    assert.deepEqual(storage.writes, [], "仅渲染或切换语言不得写入任何偏好");
  });

  test("折叠状态跨语言保持，并兼容旧中文键与旧英文键", () => {
    const storage = new MemoryStorage({
      [SETTINGS_GROUPS_KEY]: JSON.stringify({
        "appearance::正文阅读": true,
        "editor::字体": true,
      }),
    });
    setLocale("en-US", { persist: false });
    const enAppearance = renderTab(AppearanceTab, "appearance", { storage });
    assert.equal(
      enAppearance.sections.find(
        ({ title }) => title === translateFor("en-US", "appearance.section.reading"),
      )?.collapsed,
      true,
      "旧中文折叠键在英文界面下应保持折叠",
    );
    assert.equal(
      enAppearance.sections.find(
        ({ title }) => title === translateFor("en-US", "appearance.section.layout"),
      )?.collapsed,
      false,
    );
    const enEditor = renderTab(EditorTab, "editor", { storage });
    assert.equal(
      enEditor.sections.find(({ title }) => title === translateFor("en-US", "editor.section.font"))
        ?.collapsed,
      true,
      "Editor 旧中文折叠键在英文界面下应保持折叠",
    );

    const englishKeyStorage = new MemoryStorage({
      [SETTINGS_GROUPS_KEY]: JSON.stringify({
        "editor::Font": true,
        "appearance::Reading typography": true,
      }),
    });
    setLocale("zh-CN", { persist: false });
    const zhEditor = renderTab(EditorTab, "editor", { storage: englishKeyStorage });
    assert.equal(
      zhEditor.sections.find(({ title }) => title === "字体")?.collapsed,
      true,
      "旧英文折叠键应被中文界面兼容读取",
    );
    const zhAppearance = renderTab(AppearanceTab, "appearance", { storage: englishKeyStorage });
    assert.equal(
      zhAppearance.sections.find(({ title }) => title === "正文阅读")?.collapsed,
      true,
    );
  });

  test("外观与编辑器标记为已翻译，其他页仍显示诚实提示，覆盖范围说明同步", () => {
    assert.deepEqual([...TRANSLATED_SETTINGS_TABS].sort(), [
      "about",
      "agent",
      "appearance",
      "editor",
      "general",
      "labs",
      "office",
      "security",
      "shortcuts",
    ]);
    assert.equal(
      localizeSettingsSectionTitle("appearance", "正文阅读", "en-US"),
      translateFor("en-US", "appearance.section.reading"),
    );
    assert.equal(
      localizeSettingsSectionTitle("editor", "字体", "en-US"),
      translateFor("en-US", "editor.section.font"),
    );
    assert.equal(localizeSettingsSectionTitle("appearance", "未知分组", "en-US"), "未知分组");

    assert.match(zhCN["settings.untranslatedBody"], /外观/);
    assert.match(zhCN["settings.untranslatedBody"], /编辑器/);
    assert.match(zhCN["settings.untranslatedBody"], /其他设置页与部分面板仍为中文/);
    assert.match(enUS["settings.untranslatedBody"], /Appearance/);
    assert.match(enUS["settings.untranslatedBody"], /Editor/);
    assert.match(enUS["settings.untranslatedBody"], /Other settings pages and some panels remain in Chinese/);
    assert.match(zhCN["general.language.hint"], /外观/);
    assert.match(zhCN["general.language.hint"], /编辑器/);
    assert.match(zhCN["general.language.hint"], /其他设置页与部分面板仍为中文/);
    assert.match(enUS["general.language.hint"], /Appearance/);
    assert.match(enUS["general.language.hint"], /Editor/);
    assert.match(
      enUS["general.language.hint"].toLowerCase(),
      /other settings pages and some panels remain in chinese/,
    );

    setLocale("en-US", { persist: false });
    const registries = createContributionRegistries();
    const disposable = registerDefaultSettingsTabs(registries.settingsTabs);
    try {
      for (const id of ["appearance", "editor"]) {
        const html = renderToStaticMarkup(
          h(SettingsPage, {
            registry: registries.settingsTabs,
            initialTabId: id,
            storage: new MemoryStorage(),
            customTabRenderers: { [id]: () => h("div", null, `${id}-body`) },
          }),
        );
        assert.match(html, new RegExp(`${id}-body`));
        assert.doesNotMatch(html, /This page is not translated into English yet/);
      }
      const computerHtml = renderToStaticMarkup(
        h(SettingsPage, {
          registry: registries.settingsTabs,
          initialTabId: "computer",
          storage: new MemoryStorage(),
          customTabRenderers: { computer: () => h("div", null, "computer-body") },
        }),
      );
      assert.match(computerHtml, /This page is not translated into English yet/);
      assert.match(computerHtml, /Other settings pages and some panels remain in Chinese/);
    } finally {
      disposable.dispose();
    }
  });

  test("源码守卫：两页接入 useI18n、编辑器真实写入端口与枚举，折叠与搜索目标跨语言稳定", () => {
    const appearanceSource = stripComments(
      readFileSync(join(SETTINGS_DIR, "AppearanceTab.tsx"), "utf8"),
    );
    const editorSource = stripComments(
      readFileSync(join(SETTINGS_DIR, "EditorTab.tsx"), "utf8"),
    );
    assert.match(appearanceSource, /useI18n\(\)/);
    assert.match(editorSource, /useI18n\(\)/);

    assert.deepEqual(
      [...appearanceSource.matchAll(/title:\s*t\("((?:appearance|editor)\.section\.[^"]+)"\)/g)].map((match) => match[1]),
      [
        "appearance.section.reading",
        "appearance.section.layout",
        "appearance.section.companion",
        "appearance.section.appIcon",
        "appearance.section.skin",
      ],
    );
    assert.deepEqual(
      [...editorSource.matchAll(/title:\s*t\("((?:appearance|editor)\.section\.[^"]+)"\)/g)].map((match) => match[1]),
      [
        "editor.section.font",
        "editor.section.display",
        "editor.section.automation",
        "editor.section.terminal",
      ],
    );

    const appearanceCjkLiterals = [
      ...appearanceSource.matchAll(
        /"([^"\n]*[\u4e00-\u9fff][^"\n]*)"|`([^`\n]*[\u4e00-\u9fff][^`\n]*)`/g,
      ),
    ].map((match) => match[1] ?? match[2]);
    assert.deepEqual(
      appearanceCjkLiterals,
      ["自定义"],
      "Appearance 仅允许保留原始枚举值「自定义」作为数据，不得硬编码可见中文",
    );
    const editorCjkLiterals = [
      ...editorSource.matchAll(
        /"([^"\n]*[\u4e00-\u9fff][^"\n]*)"|`([^`\n]*[\u4e00-\u9fff][^`\n]*)`/g,
      ),
    ].map((match) => match[1] ?? match[2]);
    assert.deepEqual(editorCjkLiterals, [], "Editor 不得硬编码中文可见文案");

    assert.equal((appearanceSource.match(/<Switch\b/g) ?? []).length, 1);
    assert.equal((editorSource.match(/<Switch\b/g) ?? []).length, 7);
    assert.equal(editorSource.includes("SettingsReadOnlyValue"), false);
    for (const token of [
      "generalPort?.preferences",
      "prefs.update({ editor: next })",
      "writeGeneralSettings(",
      "editorChoices.fontSize",
      "editorChoices.tabSize",
      "editorChoices.terminalFontSize",
      "editorChoices.scrollback",
      'data-testid="editor-font-select"',
      'data-testid="editor-scrollback-select"',
    ]) {
      assert.ok(editorSource.includes(token), `EditorTab 缺少真实接线 ${token}`);
    }
    for (const token of [
      "onSetThemeMode",
      "onUpdate",
      "onLayout",
      "onReset",
      "appearancePort?.storageStatus",
      "SETTINGS_READING_FONTS",
      "SETTINGS_READING_PALETTES",
      "SETTINGS_READING_CODE_THEMES",
      "SETTINGS_READING_DENSITIES",
      'data-testid="appearance-reset-btn"',
      "aria-pressed={active}",
    ]) {
      assert.ok(appearanceSource.includes(token), `AppearanceTab 缺少 ${token}`);
    }
    for (const locale of ["zh-CN", "en-US"]) {
      setLocale(locale, { persist: false });
      const appearanceHtml = renderTab(AppearanceTab, "appearance").html;
      for (const token of ["IDE", "Agent", "OpenLumind", "ΔQ = Q₂ − Q₁", "6.7%", "8 °C", "±0.2%"]) {
        assert.ok(appearanceHtml.includes(token), `${locale} Appearance 渲染结果缺少技术/数值内容 ${token}`);
      }
      const editorHtml = renderTab(EditorTab, "editor").html;
      for (const token of [
        "SF Mono",
        "px",
        "Tab",
        locale === "zh-CN" ? "0 = 自动" : "0 = Auto",
        locale === "zh-CN" ? "100,000 行" : "100,000 lines",
        locale === "zh-CN" ? "自动保存" : "Auto save",
        "editor-renderWhitespace-select".replace("editor-renderWhitespace", "editor-whitespace"),
      ]) {
        assert.ok(editorHtml.includes(token), `${locale} Editor 渲染结果缺少真实控件标识 ${token}`);
      }
    }
    setLocale("zh-CN", { persist: false });

    const sectionsSource = stripComments(
      readFileSync(join(SETTINGS_DIR, "SettingsSections.tsx"), "utf8"),
    );
    assert.match(
      sectionsSource,
      /settingsSectionCollapseKey|canonicalSettingsSectionTitle/,
      "SettingsSections 必须用稳定折叠键，避免切换语言丢失折叠状态",
    );
    const pageSource = stripComments(
      readFileSync(join(SETTINGS_DIR, "SettingsPage.tsx"), "utf8"),
    );
    assert.match(
      pageSource,
      /setTarget\(null\)[\s\S]{0,80}\[locale\]/,
      "SettingsPage 切换语言时应清掉旧语言搜索定位目标",
    );
  });
});
