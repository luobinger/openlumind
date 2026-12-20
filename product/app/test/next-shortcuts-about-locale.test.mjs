// Group G · P1-7：Next 设置「快捷键」「关于」页签的双语渲染、词表一致、搜索定位、受控更新状态与行为守卫。
import { describe, test, afterEach } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { registerHooks } from "node:module";
import { register } from "tsx/esm/api";
import React, { createElement as h } from "react";
import { renderToStaticMarkup } from "react-dom/server";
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

const APP_ROOT = resolve(fileURLToPath(new URL("..", import.meta.url)));
const SETTINGS_DIR = join(APP_ROOT, "src-next", "features", "settings");
const CJK = /[\u4e00-\u9fff]/;

const { MemoryStorage } = await import("../src-next/core/storage/index.ts");
const { createContributionRegistries } = await import("../src-next/core/registry/index.ts");
const { setLocale, translateFor } = await import("../src-next/shared/i18n/index.ts");
const { zhCN } = await import("../src-next/shared/i18n/messages.zh-CN.ts");
const { enUS } = await import("../src-next/shared/i18n/messages.en-US.ts");
const {
  SHORTCUT_DEFINITIONS,
  buildShortcutActionViews,
  detectShortcutPlatform,
} = await import("../src-next/core/shortcuts/index.ts");
const {
  SETTINGS_SEARCH_INDEX,
  planSettingsSearchReveal,
  searchSettings,
} = await import("../src-next/features/settings/settingsModel.ts");
const { SETTINGS_ITEM_INDEX } = await import(
  "../src-next/features/settings/settingsItemIndex.ts"
);
const {
  DEFAULT_SETTINGS_TAB_SPECS,
  registerDefaultSettingsTabs,
} = await import("../src-next/features/settings/defaultSettingsTabs.ts");
const {
  TRANSLATED_SETTINGS_TABS,
  localizeSettingsSearchEntry,
  localizeSettingsSectionTitle,
  localizeShortcutActionLabel,
} = await import("../src-next/features/settings/settingsLocale.ts");
const { SettingsPage } = await import("../src-next/features/settings/SettingsPage.tsx");
const { ShortcutsTab } = await import("../src-next/features/settings/ShortcutsTab.tsx");
const { AboutTab } = await import("../src-next/features/settings/AboutTab.tsx");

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

function createTrackingStorage(initial = {}) {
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
  return { html, root, rows, sections };
}

function shortcutView(html) {
  const root = parse(html);
  const rows = root.querySelectorAll(".shortcut-row").map((el) => {
    const button = el.querySelector("button");
    return {
      anchor: el.getAttribute("data-ol-settings-anchor") ?? "",
      label: el.querySelector(".shortcut-row__label")?.textContent?.trim() ?? "",
      badge: el.querySelector(".shortcut-row__badge")?.textContent?.trim() ?? null,
      unbound: el.querySelector(".shortcut-row__unbound")?.textContent?.trim() ?? null,
      keycaps: el.querySelectorAll("kbd").map((item) => item.textContent.trim()),
      buttonText: button?.textContent?.trim() ?? "",
      ariaLabel: button?.getAttribute("aria-label") ?? "",
      disabled: button?.hasAttribute("disabled") ?? false,
    };
  });
  const reset = root.querySelector('[data-ol-settings-anchor="shortcuts:reset"]');
  return {
    root,
    rows,
    resetText: reset?.textContent?.trim() ?? "",
    resetDisabled: reset?.hasAttribute("disabled") ?? false,
  };
}

function findRow(root, label) {
  const row = root
    .querySelectorAll("[data-settings-row-label]")
    .find((el) => el.getAttribute("data-settings-row-label") === label);
  assert.ok(row, `missing settings row: ${label}`);
  return row;
}

function controlledUpdater(state, options = {}) {
  const calls = { check: 0, download: 0, relaunch: 0 };
  const port = {
    state: {
      currentVersion: "9.8.7-rc.1",
      message: null,
      error: null,
      ...state,
    },
    onCheckUpdates() {
      calls.check += 1;
    },
    ...(options.download
      ? {
          onDownloadAndInstall() {
            calls.download += 1;
          },
        }
      : {}),
    ...(options.relaunch
      ? {
          onRelaunch() {
            calls.relaunch += 1;
          },
        }
      : {}),
  };
  return { port, calls };
}

const METADATA = Object.freeze({
  brandName: "OpenLumind",
  version: "9.8.7-rc.1",
  track: "next",
  developer: "Controlled Maintainer",
  platform: "TestOS · React 19",
});

describe("P1-7 Next settings Shortcuts and About localization", () => {
  test("词表键与占位符双向一致，快捷键与关于页标记为已翻译且覆盖说明同步", () => {
    assert.deepEqual(
      [...TRANSLATED_SETTINGS_TABS].sort(),
      ["about", "agent", "appearance", "editor", "general", "labs", "office", "security", "shortcuts"],
    );
    assert.deepEqual(Object.keys(zhCN).sort(), Object.keys(enUS).sort());
    for (const key of Object.keys(zhCN)) {
      assert.deepEqual(
        placeholderNames(zhCN[key]),
        placeholderNames(enUS[key]),
        `占位符不一致: ${key}`,
      );
    }
    assert.match(zhCN["settings.untranslatedBody"], /快捷键/);
    assert.match(zhCN["settings.untranslatedBody"], /关于/);
    assert.match(zhCN["settings.untranslatedBody"], /其他设置页与部分面板仍为中文/);
    assert.match(enUS["settings.untranslatedBody"], /Shortcuts/);
    assert.match(enUS["settings.untranslatedBody"], /About/);
    assert.match(enUS["settings.untranslatedBody"], /Other settings pages and some panels remain in Chinese/);
    assert.match(zhCN["general.language.hint"], /快捷键/);
    assert.match(zhCN["general.language.hint"], /关于/);
    assert.match(zhCN["general.language.hint"], /其他设置页与部分面板仍为中文/);
    assert.match(enUS["general.language.hint"], /Shortcuts/);
    assert.match(enUS["general.language.hint"], /About/);
    assert.match(enUS["general.language.hint"], /other settings pages and some panels remain in Chinese/i);

    assert.equal(localizeSettingsSectionTitle("about", "版本与更新", "en-US"), translateFor("en-US", "about.section.version"));
    assert.equal(localizeSettingsSectionTitle("about", "运行架构", "en-US"), translateFor("en-US", "about.section.architecture"));
    assert.equal(localizeSettingsSectionTitle("about", "尚未接入", "en-US"), translateFor("en-US", "about.section.gaps"));
    assert.equal(localizeSettingsSectionTitle("about", "未知分组", "en-US"), "未知分组");

    for (const definition of SHORTCUT_DEFINITIONS) {
      assert.equal(
        localizeShortcutActionLabel(definition.actionId, definition.label, "zh-CN"),
        definition.label,
        `中文快捷键动作名必须保持原文: ${definition.actionId}`,
      );
      const english = localizeShortcutActionLabel(definition.actionId, definition.label, "en-US");
      assert.ok(english.trim(), `缺少英文快捷键动作名: ${definition.actionId}`);
      assert.equal(CJK.test(english), false, `英文快捷键动作名不得含中文: ${definition.actionId} -> ${english}`);
      assert.notEqual(english, definition.label, `英文快捷键动作名不应回退中文: ${definition.actionId}`);
    }
    assert.equal(localizeShortcutActionLabel("unknown.action", "未知动作", "en-US"), "未知动作");
  });

  test("ShortcutsTab：中文原文保留、英文无中文、平台符号与锚点稳定、来回切换随语言重渲染", () => {
    const storage = createTrackingStorage();
    setLocale("zh-CN", { persist: false });
    const zh = shortcutView(renderTab(ShortcutsTab, "shortcuts", { storage }).html);
    assert.ok(zh.root.textContent.includes("键盘快捷键"));
    assert.ok(zh.root.textContent.includes("查看并自定义快捷键。点击「修改」后按下新的组合键（按 Esc 取消）。"));
    assert.equal(zh.resetText, "全部恢复默认");

    const expectedViews = buildShortcutActionViews({}, detectShortcutPlatform(), false);
    assert.equal(zh.rows.length, expectedViews.length);
    for (const [index, view] of expectedViews.entries()) {
      const row = zh.rows[index];
      assert.equal(row.anchor, `shortcuts:action:${view.actionId}`);
      assert.equal(row.label, view.label);
      assert.deepEqual(row.keycaps, view.keycaps);
      assert.equal(row.buttonText, "修改");
      assert.ok(row.ariaLabel.includes(view.label), `中文录制按钮 aria 应包含动作名: ${row.ariaLabel}`);
      if (view.unbound) {
        assert.equal(row.unbound, "未绑定");
      }
    }

    setLocale("en-US", { persist: false });
    const en = shortcutView(renderTab(ShortcutsTab, "shortcuts", { storage }).html);
    assert.equal(CJK.test(en.root.textContent), false, `英文快捷键页仍含中文: ${en.root.textContent.slice(0, 300)}`);
    assert.ok(en.root.textContent.includes("Keyboard Shortcuts"));
    assert.equal(en.resetText, "Restore all defaults");
    assert.equal(en.rows.length, expectedViews.length);
    for (const [index, view] of expectedViews.entries()) {
      const row = en.rows[index];
      const englishLabel = localizeShortcutActionLabel(view.actionId, view.label, "en-US");
      assert.equal(row.anchor, `shortcuts:action:${view.actionId}`);
      assert.equal(row.label, englishLabel);
      assert.deepEqual(row.keycaps, view.keycaps, `平台符号不得随语言变化: ${view.actionId}`);
      assert.equal(row.buttonText, "Change");
      assert.equal(CJK.test(row.ariaLabel), false, `英文按钮 aria 不得含中文: ${row.ariaLabel}`);
      assert.ok(row.ariaLabel.includes(englishLabel), `英文按钮 aria 应包含动作名: ${row.ariaLabel}`);
      if (view.unbound) {
        assert.equal(row.unbound, "Unbound");
      }
    }
    assert.match(en.root.textContent, /View and customize keyboard shortcuts/);

    setLocale("zh-CN", { persist: false });
    const zhAgain = shortcutView(renderTab(ShortcutsTab, "shortcuts", { storage }).html);
    assert.equal(zhAgain.rows[0].label, zh.rows[0].label);
    assert.equal(zhAgain.resetText, "全部恢复默认");
    assert.deepEqual(storage.writes, [], "仅渲染与切换语言不得写入偏好/快捷键存储");
  });

  test("关于页：中文原文、英文无中文、动态版本与宿主原文透传、只读缺口无按钮", () => {
    const storage = createTrackingStorage({
      "openlumind.general.v1": JSON.stringify({ language: "en-US", theme: "dark" }),
    });
    const originalGeneral = storage.getItem("openlumind.general.v1");

    setLocale("zh-CN", { persist: false });
    const zh = renderTab(AboutTab, "about", { storage, appMetadata: METADATA });
    assert.ok(zh.html.includes("OpenLumind 版本"));
    assert.ok(zh.html.includes(`版本 v${METADATA.version} · ${METADATA.track} · AI 原生代码编辑器与本地开发工作台`));
    assert.deepEqual(zh.sections.map(({ title }) => title), ["版本与更新", "运行架构", "尚未接入"]);
    assert.deepEqual(zh.rows, [
      "应用版本",
      "检查更新",
      "文档",
      "前端运行轨道",
      "开发与维护",
      "运行宿主",
      "在线文档入口",
      "清理旧版残留",
    ]);
    const zhRoot = zh.root;
    assert.equal(findRow(zhRoot, "应用版本").querySelector(".settings-row__control")?.textContent?.trim(), METADATA.version);
    assert.equal(findRow(zhRoot, "检查更新").querySelector(".settings-row__control")?.textContent?.trim(), "未接入");
    assert.equal(findRow(zhRoot, "文档").querySelector(".settings-row__control")?.textContent?.trim(), "待接入");
    assert.equal(findRow(zhRoot, "前端运行轨道").querySelector(".settings-row__control")?.textContent?.trim(), `${METADATA.track}（纯源码构建）`);
    assert.equal(findRow(zhRoot, "开发与维护").querySelector(".settings-row__control")?.textContent?.trim(), METADATA.developer);
    assert.equal(findRow(zhRoot, "运行宿主").querySelector(".settings-row__control")?.textContent?.trim(), METADATA.platform);
    assert.ok(findRow(zhRoot, "检查更新").querySelector(".settings-row__hint")?.textContent?.includes("当前未注入 updaterPort，不能伪造检查结果。"));
    assert.equal(findRow(zhRoot, "在线文档入口").querySelector(".settings-row__control")?.textContent?.trim(), "未接入");
    assert.equal(findRow(zhRoot, "清理旧版残留").querySelector(".settings-row__control")?.textContent?.trim(), "未接入");
    assert.equal(zhRoot.querySelectorAll("button").length, 0, "未注入 updaterPort 时不得出现可点击按钮或缺口开关");
    assert.equal(zhRoot.querySelectorAll("a[href]").length, 0, "缺口项不得伪装成外链");
    assert.equal(zhRoot.querySelectorAll("input,select,textarea,[role=switch]").length, 0, "只读状态不得新增可写控件");

    setLocale("en-US", { persist: false });
    const en = renderTab(AboutTab, "about", { storage, appMetadata: METADATA });
    assert.equal(CJK.test(en.root.textContent), false, `英文关于页仍含中文: ${en.root.textContent.slice(0, 300)}`);
    assert.ok(en.html.includes(`aria-label="${METADATA.brandName} version"`));
    assert.ok(en.html.includes(`Version v${METADATA.version} · ${METADATA.track} · AI-native code editor and local development workbench`));
    assert.deepEqual(en.sections.map(({ title }) => title), [
      translateFor("en-US", "about.section.version"),
      translateFor("en-US", "about.section.architecture"),
      translateFor("en-US", "about.section.gaps"),
    ]);
    assert.deepEqual(en.rows, [
      "App version",
      "Check for Updates",
      "Documentation",
      "Frontend Track",
      "Development & Maintenance",
      "Runtime Host",
      "Online Documentation Entry",
      "Clean Up Legacy Leftovers",
    ]);
    const enRoot = en.root;
    assert.equal(findRow(enRoot, "App version").querySelector(".settings-row__control")?.textContent?.trim(), METADATA.version);
    assert.equal(findRow(enRoot, "Frontend Track").querySelector(".settings-row__control")?.textContent?.trim(), `${METADATA.track} (source-only build)`);
    assert.equal(findRow(enRoot, "Development & Maintenance").querySelector(".settings-row__control")?.textContent?.trim(), METADATA.developer);
    assert.equal(findRow(enRoot, "Runtime Host").querySelector(".settings-row__control")?.textContent?.trim(), METADATA.platform);
    assert.equal(findRow(enRoot, "Documentation").querySelector(".settings-row__control")?.textContent?.trim(), "Pending integration");
    assert.ok(findRow(enRoot, "Check for Updates").querySelector(".settings-row__hint")?.textContent?.includes("updaterPort is not injected"));
    assert.equal(enRoot.querySelectorAll("button").length, 0);
    assert.equal(enRoot.querySelectorAll("a[href]").length, 0);
    assert.equal(enRoot.querySelectorAll("input,select,textarea,[role=switch]").length, 0);

    setLocale("zh-CN", { persist: false });
    const zhAgain = renderTab(AboutTab, "about", { storage, appMetadata: METADATA });
    assert.deepEqual(zhAgain.sections.map(({ title }) => title), ["版本与更新", "运行架构", "尚未接入"]);
    assert.deepEqual(storage.writes, [], "只读渲染与切换语言不得改写设置存储");
    assert.equal(storage.getItem("openlumind.general.v1"), originalGeneral);
  });

  test("关于页受控 updaterPort：所有状态双语、按钮/禁用与原始错误文本保持不变且渲染不触发真实操作", () => {
    const cases = [
      { status: "idle" },
      { status: "checking" },
      { status: "available", options: { download: true } },
      { status: "available" },
      { status: "up-to-date" },
      { status: "downloading" },
      { status: "ready", options: { relaunch: true } },
      { status: "ready" },
      { status: "error", state: { error: "E_UPDATE_OFFLINE: controlled backend raw error" } },
      { status: "disabled" },
    ];

    for (const locale of ["zh-CN", "en-US"]) {
      setLocale(locale, { persist: false });
      const t = (key) => translateFor(locale, key);
      const badgeKeyByStatus = {
        idle: "about.updates.badge.idle",
        checking: "about.updates.badge.checking",
        available: "about.updates.badge.available",
        "up-to-date": "about.updates.badge.upToDate",
        downloading: "about.updates.badge.downloading",
        ready: "about.updates.badge.ready",
        error: "about.updates.badge.error",
        disabled: "about.updates.badge.disabled",
      };

      for (const item of cases) {
        const { port, calls } = controlledUpdater(
          { ...(item.state ?? {}), status: item.status },
          item.options ?? {},
        );
        const { root } = renderTab(AboutTab, "about", { updaterPort: port, appMetadata: METADATA });
        const row = findRow(root, t("about.updates.label"));
        const hint = row.querySelector(".settings-row__hint")?.textContent ?? "";
        const button = row.querySelector("button");
        const expectedBadge = t(badgeKeyByStatus[item.status]);
        assert.ok(row.textContent.includes(expectedBadge), `${locale} ${item.status}: 缺少状态徽标 ${expectedBadge}`);
        assert.equal(calls.check + calls.download + calls.relaunch, 0, `${locale} ${item.status}: 渲染期间不得调用更新回调`);

        if (item.state?.error) {
          assert.equal(hint, item.state.error, "后端原始错误必须原样显示");
        } else {
          assert.equal(hint, t("about.updates.defaultHint"));
        }

        if (item.status === "available" && item.options?.download) {
          assert.equal(button?.textContent?.trim(), t("about.updates.button.downloadAndInstall"));
          assert.equal(button?.hasAttribute("disabled"), false);
        } else if (item.status === "ready" && item.options?.relaunch) {
          assert.equal(button?.textContent?.trim(), t("about.updates.button.relaunch"));
          assert.equal(button?.hasAttribute("disabled"), false);
        } else {
          const expectedButton = item.status === "checking" ? t("about.updates.button.checking") : t("about.updates.button.check");
          assert.equal(button?.textContent?.trim(), expectedButton, `${locale} ${item.status}: 主按钮文案不符`);
          const shouldDisable = item.status === "checking" || item.status === "downloading";
          assert.equal(button?.hasAttribute("disabled"), shouldDisable, `${locale} ${item.status}: 禁用态不符`);
        }

        if (locale === "en-US") {
          assert.equal(CJK.test(root.textContent), false, `en-US ${item.status}: 英文界面仍含中文`);
        }
      }
    }

    setLocale("zh-CN", { persist: false });
    for (const [status, expected] of [
      ["idle", "尚未检查"],
      ["checking", "检查中…"],
      ["available", "发现新版本"],
      ["up-to-date", "已是最新版本"],
      ["downloading", "正在下载"],
      ["ready", "重启后生效"],
      ["error", "检查失败"],
      ["disabled", "已禁用"],
    ]) {
      const { port } = controlledUpdater({ status });
      const { root } = renderTab(AboutTab, "about", { updaterPort: port, appMetadata: METADATA });
      const row = findRow(root, "检查更新");
      assert.ok(row.textContent.includes(expected), `zh-CN ${status}: 状态徽标必须保持原文 ${expected}`);
    }

    setLocale("en-US", { persist: false });
    {
      const rawMessage = "backend message: 中文原文保持不变";
      const { port } = controlledUpdater({ status: "idle", message: rawMessage });
      const { root } = renderTab(AboutTab, "about", { updaterPort: port, appMetadata: METADATA });
      const row = findRow(root, translateFor("en-US", "about.updates.label"));
      assert.equal(row.querySelector(".settings-row__hint")?.textContent, rawMessage, "后端 message 原文必须透传");
    }
    {
      const rawError = "宿主错误：必须原样显示";
      const { port } = controlledUpdater({ status: "error", message: "should be ignored", error: rawError });
      const { root } = renderTab(AboutTab, "about", { updaterPort: port, appMetadata: METADATA });
      const row = findRow(root, translateFor("en-US", "about.updates.label"));
      assert.equal(row.querySelector(".settings-row__hint")?.textContent, rawError, "error 优先于 message 且原文必须透传");
    }
    {
      const { root } = renderTab(AboutTab, "about", { appMetadata: METADATA });
      const row = findRow(root, "Check for Updates");
      assert.equal(row.querySelector(".settings-row__control")?.textContent?.trim(), "Not connected");
      assert.equal(row.querySelector(".settings-row__hint")?.textContent, translateFor("en-US", "about.updates.noPortHint"));
      assert.equal(root.querySelectorAll("button").length, 0);
    }
  });

  test("快捷键与关于搜索索引双向一致，中英文交叉查询可定位真实行/锚点", () => {
    const registries = createContributionRegistries();
    const disposable = registerDefaultSettingsTabs(registries.settingsTabs);
    const tabs = registries.settingsTabs.list();
    try {
      assert.equal(SETTINGS_SEARCH_INDEX.about.length, 8);
      assert.deepEqual(
        SETTINGS_SEARCH_INDEX.about.map((entry) => entry.label),
        [
          "应用版本",
          "检查更新",
          "文档",
          "前端运行轨道",
          "开发与维护",
          "运行宿主",
          "在线文档入口",
          "清理旧版残留",
        ],
      );
      for (const entry of SETTINGS_SEARCH_INDEX.about) {
        assert.ok(entry.labelKey, `about 搜索条目缺少 labelKey: ${entry.label}`);
        assert.ok(entry.hintKey, `about 搜索条目缺少 hintKey: ${entry.label}`);
        assert.ok(entry.sectionKey, `about 搜索条目缺少 sectionKey: ${entry.label}`);
        const zhLocalized = localizeSettingsSearchEntry("about", "关于", entry, "zh-CN");
        assert.equal(zhLocalized.label, entry.label);
        assert.equal(zhLocalized.hint, entry.hint);
        assert.equal(zhLocalized.section, entry.section);
        const enLocalized = localizeSettingsSearchEntry("about", "About", entry, "en-US");
        assert.equal(CJK.test(enLocalized.label), false, `about 英文索引标签仍含中文: ${entry.label}`);
        assert.equal(CJK.test(enLocalized.hint), false, `about 英文索引说明仍含中文: ${entry.label}`);
      }

      const expectedShortcutEntries = SHORTCUT_DEFINITIONS.filter((definition) => definition.actionId !== "view.explorer").length + 1;
      assert.equal(SETTINGS_ITEM_INDEX.shortcuts.length, expectedShortcutEntries);
      for (const entry of SETTINGS_ITEM_INDEX.shortcuts) {
        assert.ok(entry.labelKey, `shortcuts 搜索条目缺少 labelKey: ${entry.anchor}`);
        assert.ok(entry.hintKey, `shortcuts 搜索条目缺少 hintKey: ${entry.anchor}`);
        const zhLocalized = localizeSettingsSearchEntry("shortcuts", "快捷键", entry, "zh-CN");
        assert.equal(zhLocalized.label, entry.label);
        assert.equal(zhLocalized.hint, entry.hint);
        const enLocalized = localizeSettingsSearchEntry("shortcuts", "Shortcuts", entry, "en-US");
        assert.equal(CJK.test(enLocalized.label), false, `shortcuts 英文索引标签仍含中文: ${entry.anchor}`);
        assert.equal(CJK.test(enLocalized.hint), false, `shortcuts 英文索引说明仍含中文: ${entry.anchor}`);
      }

      setLocale("zh-CN", { persist: false });
      const zhAbout = renderTab(AboutTab, "about", { appMetadata: METADATA });
      const zhSectionLikes = zhAbout.sections.map(({ title }) => ({ title }));
      for (const entry of SETTINGS_SEARCH_INDEX.about) {
        const hit = searchSettings(tabs, entry.label, "zh-CN").find(
          (item) => item.id === "about" && item.label === entry.label && item.section === entry.section,
        );
        assert.ok(hit, `zh-CN 搜索 ${entry.label} 未命中关于页真实行`);
        const plan = planSettingsSearchReveal(zhSectionLikes, hit);
        assert.ok(plan && plan.sectionIndex >= 0, `zh-CN ${entry.label} 无法定位到真实分组`);
        assert.equal(zhAbout.sections[plan.sectionIndex].title, entry.section);
        assert.ok(zhAbout.sections[plan.sectionIndex].rows.includes(hit.label));
        const enLabel = localizeSettingsSearchEntry("about", "About", entry, "en-US").label;
        const cross = searchSettings(tabs, enLabel, "zh-CN").find(
          (item) => item.id === "about" && item.label === entry.label && item.section === entry.section,
        );
        assert.ok(cross, `中文界面用英文词 "${enLabel}" 应仍能定位 ${entry.label}`);
      }

      for (const entry of SETTINGS_ITEM_INDEX.shortcuts) {
        const hit = searchSettings(tabs, entry.label, "zh-CN").find(
          (item) => item.id === "shortcuts" && item.anchor === entry.anchor,
        );
        assert.ok(hit, `zh-CN 搜索 ${entry.label} 未命中 ${entry.anchor}`);
        assert.equal(hit.label, entry.label);
        const englishLabel = localizeSettingsSearchEntry("shortcuts", "Shortcuts", entry, "en-US").label;
        const cross = searchSettings(tabs, englishLabel, "zh-CN").find(
          (item) => item.id === "shortcuts" && item.anchor === entry.anchor,
        );
        assert.ok(cross, `中文界面用英文词 "${englishLabel}" 应仍能定位 ${entry.anchor}`);
      }

      setLocale("en-US", { persist: false });
      const enAbout = renderTab(AboutTab, "about", { appMetadata: METADATA });
      const enSectionLikes = enAbout.sections.map(({ title }) => ({ title }));
      const enTitle = translateFor("en-US", "settings.tab.about.title");
      for (const entry of SETTINGS_SEARCH_INDEX.about) {
        const localized = localizeSettingsSearchEntry("about", enTitle, entry, "en-US");
        const hit = searchSettings(tabs, localized.label, "en-US").find(
          (item) => item.id === "about" && item.label === localized.label && item.section === localized.section,
        );
        assert.ok(hit, `en-US 搜索 ${localized.label} 未命中关于页英文行`);
        const plan = planSettingsSearchReveal(enSectionLikes, hit);
        assert.ok(plan && plan.sectionIndex >= 0, `en-US ${localized.label} 无法定位到英文分组`);
        assert.equal(enAbout.sections[plan.sectionIndex].title, localized.section);
        assert.ok(enAbout.sections[plan.sectionIndex].rows.includes(hit.label));
        const zhCross = searchSettings(tabs, entry.label, "en-US").find(
          (item) => item.id === "about" && item.label === localized.label && item.section === localized.section,
        );
        assert.ok(zhCross, `英文界面用中文词 "${entry.label}" 应仍定位到同一关于行并展示英文`);
      }

      const enShortcutsTitle = translateFor("en-US", "settings.tab.shortcuts.title");
      for (const entry of SETTINGS_ITEM_INDEX.shortcuts) {
        const localized = localizeSettingsSearchEntry("shortcuts", enShortcutsTitle, entry, "en-US");
        const hit = searchSettings(tabs, localized.label, "en-US").find(
          (item) => item.id === "shortcuts" && item.anchor === entry.anchor,
        );
        assert.ok(hit, `en-US 搜索 ${localized.label} 未命中 ${entry.anchor}`);
        assert.equal(hit.label, localized.label);
        const zhCross = searchSettings(tabs, entry.label, "en-US").find(
          (item) => item.id === "shortcuts" && item.anchor === entry.anchor,
        );
        assert.ok(zhCross, `英文界面用中文词 "${entry.label}" 应仍定位 ${entry.anchor}`);
        assert.equal(zhCross.label, localized.label, "已翻译页在英文界面下应展示英文标签，同时保留中文检索");
      }
    } finally {
      disposable.dispose();
    }
  });

  test("SettingsPage 英文界面不再对快捷键/关于显示未翻译提示，未翻译页仍保留诚实提示", () => {
    setLocale("en-US", { persist: false });
    const registries = createContributionRegistries();
    const disposable = registerDefaultSettingsTabs(registries.settingsTabs);
    try {
      for (const id of ["shortcuts", "about"]) {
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

  test("源码守卫：两页接入 useI18n、无硬编码中文可见文案，保留快捷键行为与只读更新边界", () => {
    const shortcutsSource = stripComments(
      readFileSync(join(SETTINGS_DIR, "ShortcutsTab.tsx"), "utf8"),
    );
    const aboutSource = stripComments(
      readFileSync(join(SETTINGS_DIR, "AboutTab.tsx"), "utf8"),
    );
    assert.equal(CJK.test(shortcutsSource), false, "ShortcutsTab 不得硬编码中文可见文案");
    assert.equal(CJK.test(aboutSource), false, "AboutTab 不得硬编码中文可见文案");
    assert.match(shortcutsSource, /useI18n\(\)/);
    assert.match(aboutSource, /useI18n\(\)/);

    for (const token of [
      "buildShortcutActionViews",
      "shortcutStore.rebindAction(",
      "shortcutStore.resetAll(",
      'addEventListener("keydown", handleKeyDown, true)',
      "event.stopImmediatePropagation",
      'event.key === "Escape"',
      "event.isComposing || event.keyCode === 229",
      'data-shortcut-recording={isRecording ? "true" : undefined}',
      "data-ol-settings-anchor={`shortcuts:action:${row.actionId}`}",
      'data-ol-settings-anchor="shortcuts:reset"',
      "useSettingsAnchorReveal({ pageId: \"shortcuts\" })",
      "localizeShortcutActionLabel",
      "snapshot.hydrated || snapshot.error !== null",
      "aria-label=",
      "SHORTCUT_STORE_LOAD_ERROR",
    ]) {
      assert.ok(shortcutsSource.includes(token), `ShortcutsTab 缺少关键行为/双语接线: ${token}`);
    }
    assert.equal(shortcutsSource.includes("<Switch"), false, "快捷键页不得把缺口或行为改成开关");

    for (const token of [
      "appMetadata?.version",
      "updaterState.error ??",
      "updaterState.message ??",
      'updaterState.status === "available"',
      "updaterPort.onDownloadAndInstall",
      'updaterState.status === "ready"',
      "updaterPort.onRelaunch",
      'updaterState.status === "checking" ||',
      'updaterState.status === "downloading"',
      "updaterPort.onCheckUpdates()",
      "SettingsGapList",
    ]) {
      assert.ok(aboutSource.includes(token), `AboutTab 缺少真实状态机/只读边界: ${token}`);
    }
    assert.equal((aboutSource.match(/onClick=/g) ?? []).length, 3, "AboutTab 只应保留三个真实更新回调，缺口项不得可点击");
    assert.equal(aboutSource.includes("<Switch"), false, "关于页不得新增开关");
    assert.equal(aboutSource.includes("<a "), false, "关于页缺口项不得伪装成可点击外链");
    assert.equal(/["'`]v?\d+\.\d+\.\d+["'`]/.test(aboutSource), false, "AboutTab 不得硬编码语义版本号");
  });
});
