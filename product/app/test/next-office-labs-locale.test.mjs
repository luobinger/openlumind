// P1-7：索引、翻译和页面必须指向同一行；宿主状态只允许从已有的只读查询取得。
import { afterEach, test } from "node:test";
import assert from "node:assert/strict";
import { fileURLToPath } from "node:url";
import { register } from "tsx/esm/api";
import React, { createElement as h } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { parse } from "node-html-parser";
import { launchBrowser, startAppServer } from "./helpers/browser.mjs";

register();
globalThis.React = React;
const { MemoryStorage, LEGACY_STORAGE_KEYS } = await import("../src-next/core/storage/index.ts");
const { setLocale } = await import("../src-next/shared/i18n/index.ts");
const { enUS } = await import("../src-next/shared/i18n/messages.en-US.ts");
const { zhCN } = await import("../src-next/shared/i18n/messages.zh-CN.ts");
const { OfficeTab } = await import("../src-next/features/settings/OfficeTab.tsx");
const { LabsTab } = await import("../src-next/features/settings/LabsTab.tsx");
const { DEFAULT_SETTINGS_TAB_SPECS: tabs } = await import("../src-next/features/settings/defaultSettingsTabs.ts");
const { SETTINGS_SEARCH_INDEX, searchSettings, planSettingsSearchReveal } = await import(
  "../src-next/features/settings/settingsModel.ts"
);
const { TRANSLATED_SETTINGS_TABS, canonicalSettingsSectionTitle, localizeSettingsSearchEntry } = await import(
  "../src-next/features/settings/settingsLocale.ts"
);

const locales = { "zh-CN": zhCN, "en-US": enUS };
const pages = { office: OfficeTab, labs: LabsTab };
const groupsKey = LEGACY_STORAGE_KEYS.settingsGroups;
const render = (id, locale, storage = new MemoryStorage()) => {
  setLocale(locale, { persist: false });
  return parse(renderToStaticMarkup(h(pages[id], { storage, tab: tabs.find(tab => tab.id === id) })));
};
afterEach(() => setLocale("zh-CN", { persist: false }));

test("两页的覆盖声明、词表与插值一致；英文正文、提示和无障碍名不回落到中文", () => {
  for (const id of Object.keys(pages)) {
    assert.ok(TRANSLATED_SETTINGS_TABS.has(id), id);
    for (const [locale, catalog] of Object.entries(locales)) {
      const root = render(id, locale);
      const title = catalog[`settings.tab.${id}.title`];
      assert.equal(root.querySelector("h2").text, title);
      assert.ok(catalog["general.language.hint"].includes(title));
      assert.ok(catalog["settings.untranslatedBody"].includes(title));
      assert.doesNotMatch(root.toString(), /\{\w+\}|\b(?:office|labs)\.[a-zA-Z]+\./);
      if (locale === "en-US") assert.doesNotMatch(root.toString(), /\p{Script=Han}/u);
    }
  }
  const params = text => [...text.matchAll(/\{(\w+)\}/g)].map(m => m[1]).sort();
  assert.deepEqual(Object.keys(zhCN).sort(), Object.keys(enUS).sort());
  for (const key of Object.keys(zhCN).filter(key => /^(?:search\.)?(office|labs)\./.test(key))) {
    assert.ok(zhCN[key].trim() && enUS[key].trim(), key);
    assert.deepEqual(params(zhCN[key]), params(enUS[key]), key);
  }
});

for (const id of Object.keys(pages)) {
  test(`${id} 中英互搜：逐项核对实际分组与行，不能用整页命中掩盖索引漂移`, () => {
    const entries = SETTINGS_SEARCH_INDEX[id];
    assert.equal(entries.length, id === "office" ? 8 : 9);
    for (const [locale, catalog] of Object.entries(locales)) {
      const title = catalog[`settings.tab.${id}.title`];
      const root = render(id, locale);
      const sections = root.querySelectorAll(".settings-group").map(section => ({
        title: section.querySelector("[data-ol-title]")?.getAttribute("data-ol-title") ?? "",
        rows: section.querySelectorAll(".settings-row__label").map(row => row.text),
      }));
      assert.equal(sections.flatMap(s => s.rows).length, entries.length);
      for (const entry of entries) {
        assert.ok(entry.labelKey && entry.hintKey && (!entry.section || entry.sectionKey), entry.label);
        assert.equal(zhCN[entry.labelKey], entry.label);
        const localized = localizeSettingsSearchEntry(id, title, entry, locale);
        assert.equal(localized.label, catalog[entry.labelKey]);
        assert.equal(localized.section, catalog[entry.sectionKey]);
        if (locale === "en-US") assert.doesNotMatch(localized.hint, /\p{Script=Han}|\{\w+\}/u);
        for (const query of [entry.label, enUS[entry.labelKey]]) {
          const hit = searchSettings(tabs, query, locale).find(item =>
            item.id === id && item.label === localized.label && item.section === localized.section);
          assert.ok(hit, `${locale}: ${query} → ${entry.label}`);
          assert.equal(hit.where, hit.section ? `${title} · ${hit.section}` : title);
          const plan = planSettingsSearchReveal(sections, hit);
          assert.ok(plan);
          const group = hit.section ? sections[plan.sectionIndex] : sections.find(s => !s.title);
          assert.ok(group.rows.includes(plan.rowLabel), `${hit.where}: ${plan.rowLabel}`);
        }
      }
    }
  });
}

test("双语提示词、旧关键词和混合查询仍精确命中；不把宿主数据写入语料", () => {
  for (const [id, label, query] of [
    ["office", "文档读取与预览", "office_preview"],
    ["office", "表格文件生成", "office_xlsx_write"],
    ["office", "Word", "Word 加载项 add-in"],
    ["office", "Office 商店与诊断", "签名 diagnostics"],
    ["labs", "改完马上报出新冒出来的错误", "类型错误 JS"],
    ["labs", "离开时释放界面内存", "释放内存 memory"],
    ["labs", "收起没在看的会话", "十分钟 performance"],
    ["labs", "五项安全门禁", "固定开启 credentials"],
    ["labs", "Workflow / test_flow", "test_flow 工作流"],
  ]) {
    const entry = SETTINGS_SEARCH_INDEX[id].find(e => e.label === label);
    for (const [locale, catalog] of Object.entries(locales)) {
      assert.ok(searchSettings(tabs, query, locale).some(hit =>
        hit.id === id && hit.label === catalog[entry.labelKey]), `${locale}: ${query}`);
    }
  }
  assert.deepEqual(searchSettings(tabs, "controlled-host-37"), []);
});

test("Office 网页只给未知值，既不声称检测过也不提供安装、更新操作", () => {
  for (const [locale, catalog] of Object.entries(locales)) {
    const root = render("office", locale);
    const buttons = root.querySelectorAll("button");
    assert.equal(buttons.length, 1);
    assert.ok(buttons[0].hasAttribute("disabled"));
    assert.equal(buttons[0].text, locale === "en-US" ? "Desktop only" : "仅桌面端可读取");
    assert.match(root.querySelector(".ol-settings-notice").text, /网页预览|Web preview/i);
    assert.doesNotMatch(root.text, /装进这台电脑|应用检测：|已安装|未安装|not installed|detected|supported=false/i);
    for (const name of ["Word", "Excel", "PowerPoint"]) {
      const row = root.querySelector(`[data-settings-row-label="${name}"]`);
      assert.equal(row.querySelector(".ol-settings-readonly").text, locale === "en-US" ? "Unknown" : "未知");
    }
    assert.equal(root.querySelectorAll(".ol-settings-readonly").filter(el =>
      el.text === catalog["sections.notConnected"]).length, 3);
  }
});

test("Labs 六项仅说明未接入，三项运行态独立，不能把折叠按钮当实验开关", () => {
  for (const [locale, catalog] of Object.entries(locales)) {
    const root = render("labs", locale);
    assert.match(root.querySelector(".tool-head p").text, /只读|read.only/i);
    assert.doesNotMatch(root.text, /单独关掉|关掉就|turn (it|each|them) off|disable individually/i);
    assert.equal(root.querySelectorAll('input, select, [role="switch"], .settings-row button').length, 0);
    const values = root.querySelectorAll(".settings-row__control").map(el => el.text.trim());
    assert.deepEqual(values.slice(0, 6), Array(6).fill(catalog["sections.notConnected"]));
    assert.deepEqual(values.slice(6), locale === "en-US"
      ? ["Connected", "Always on", "Connected"] : ["已接入", "固定开启", "已接入"]);
    assert.match(root.text, /Workflow \/ test_flow/);
  }
});

test("性能分组默认折叠；中英文旧键都可恢复，重渲染不写入偏好", () => {
  for (const locale of Object.keys(locales)) {
    const toggle = storage => render("labs", locale, storage).querySelector("button[data-ol-title]");
    assert.equal(toggle().getAttribute("aria-expanded"), "false");
    assert.equal(canonicalSettingsSectionTitle("labs", toggle().getAttribute("data-ol-title")), "性能");
    for (const title of ["性能", "Performance"]) {
      const storage = new MemoryStorage({ [groupsKey]: JSON.stringify({ [`labs::${title}`]: false }) });
      storage.setItem = () => assert.fail("渲染时不应写偏好");
      assert.equal(toggle(storage).getAttribute("aria-expanded"), "true", `${locale}: ${title}`);
    }
    // 按钮只写规范键。旧英文键不应覆盖用户随后操作保存的新状态。
    const updated = new MemoryStorage({
      [groupsKey]: JSON.stringify({ "labs::Performance": true, "labs::性能": false }),
    });
    assert.equal(toggle(updated).getAttribute("aria-expanded"), "true", `${locale}: 规范键优先`);
  }
});

// SSR 不执行 effect。用现有独立 Chromium 夹具挂载真实 SettingsPage，在测试边界控制唯一的宿主读取。
test("挂载、切语言、刷新、失败与搜索定位走真实 React 生命周期", async t => {
  const browser = await launchBrowser();
  if (!browser.available) return t.skip(browser.reason);
  t.after(() => browser.close());
  const server = await startAppServer(fileURLToPath(new URL("..", import.meta.url)));
  t.after(() => server.close());
  const { context, page, errors } = await browser.newPage({ width: 390, height: 844 }, () => {
    window.calls = [];
    window.pulses = [];
    const animate = Element.prototype.animate;
    Element.prototype.animate = function (...args) {
      if (this.dataset.settingsRowLabel) {
        // 折叠中的行也在 DOM 里，会触发动画但没有布局，不能误判成定位成功。
        const row = this.getBoundingClientRect();
        const body = this.closest("main").getBoundingClientRect();
        window.pulses.push({
          label: this.dataset.settingsRowLabel,
          visible: row.height > 0 && row.top >= body.top - 1 && row.bottom <= body.bottom + 1,
        });
      }
      return animate.apply(this, args);
    };
    if (location.search.includes("host")) {
      window.__TAURI_INTERNALS__ = { invoke(command) {
        window.calls.push(command);
        return new Promise((resolve, reject) => { window.reply = { resolve, reject }; });
      } };
    }
  });
  t.after(() => context.close());
  const url = `${server.url}/test/office-labs-harness/index.html`;
  const language = locale => page.evaluate(value => window.changeLanguage(value), locale);
  const calls = () => page.evaluate(() => window.calls);
  const header = page.locator(".tool-head button");
  const value = name => page.locator(`[data-settings-row-label="${name}"] .ol-settings-readonly`).innerText();
  const waitText = text => page.getByText(text, { exact: true }).first().waitFor({ timeout: 5000 });
  await page.goto(`${url}?host`);
  await page.waitForFunction(() => window.calls.length === 1, null, { timeout: 10000 });
  await language("en-US");
  assert.equal(await header.isDisabled(), true);
  assert.equal(await header.getAttribute("aria-busy"), "true");
  assert.match(await header.innerText(), /Reading|Loading/);
  // 窄屏上关闭按钮悬浮于右上，Office 按钮不能盖住它或把说明挤成一条窄列。
  const checkHeader = async () => {
    assert.ok(await header.evaluate(button => {
      const action = button.getBoundingClientRect();
      const close = document.querySelector('.feature-panel__close').getBoundingClientRect();
      const body = document.querySelector('main[data-page]');
      return body.scrollWidth === body.clientWidth &&
        (action.top >= close.bottom || action.right <= close.left) &&
        document.querySelector('.tool-head p').clientWidth >= body.clientWidth * 0.7;
    }), "390px Office 标题和按钮应完整可见");
  };
  await checkHeader();
  await page.evaluate(() => window.reply.resolve({
    platform: "controlled-host-37", supported: false,
    apps: [{ app: "word", name: "Word", found: false, installed: false, current: false }],
  }));
  await waitText("Not installed");
  await checkHeader();
  assert.match(await page.locator(".ol-settings-notice").innerText(), /controlled-host-37/);
  assert.match(await page.locator('[data-settings-row-label="Word"]').innerText(), /not found/i);
  await language("zh-CN");
  await waitText("未安装");
  assert.match(await page.locator(".ol-settings-notice").innerText(), /controlled-host-37/);
  assert.deepEqual(await calls(), ["office_addin_status"]);
  await header.click();
  await page.evaluate(() => window.reply.resolve({
    platform: "controlled-host-37", supported: true,
    apps: [{ app: "excel", name: "Excel 365", found: true, installed: true, current: true },
      { app: "word", name: "Word", found: true, installed: false, current: false }],
  }));
  await waitText("已安装");
  await language("en-US");
  assert.equal(await value("Excel 365"), "Installed");
  assert.equal(await value("Word"), "Not installed");
  assert.match(await page.locator('[data-settings-row-label="Word"]').innerText(), /Found/);
  assert.equal(await page.locator(".ol-settings-notice--warning").count(), 0);
  await header.click();
  await page.evaluate(() => window.reply.reject("宿主原文 $& <E37>"));
  const alert = page.getByRole("alert");
  await alert.waitFor({ timeout: 5000 });
  assert.match(await alert.innerText(), /Failed to read Office/);
  await language("zh-CN");
  assert.match(await alert.innerText(), /读取 Office 加载项状态失败/);
  assert.ok((await alert.innerText()).includes("宿主原文 $& <E37>"));
  assert.equal(await value("Word"), "未知");
  assert.deepEqual(await calls(), Array(3).fill("office_addin_status"));
  assert.deepEqual(await page.evaluate(() => Object.keys(localStorage)), []);

  await page.goto(`${url}?tab=labs`);
  const search = page.getByRole("searchbox");
  const toggle = page.locator("button[data-ol-title]");
  await toggle.waitFor();
  assert.equal(await toggle.getAttribute("aria-expanded"), "false");
  await search.fill("release memory");
  await page.getByRole("option", { name: /离开时释放界面内存/ }).click({ timeout: 5000 });
  const checkPulse = async (index, label) => {
    await page.waitForFunction(i => window.pulses.length > i, index, { timeout: 5000 });
    assert.deepEqual(await page.evaluate(i => window.pulses[i], index), { label, visible: true });
  };
  await checkPulse(0, "离开时释放界面内存");
  await language("en-US");
  assert.equal(await search.inputValue(), "release memory");
  assert.equal(await toggle.getAttribute("aria-expanded"), "true");
  await toggle.click();
  assert.equal(await toggle.getAttribute("aria-expanded"), "false");
  await search.fill("收起没在看的会话");
  await search.press("Enter");
  await checkPulse(1, "Suspend inactive sessions");
  await search.fill("商店与诊断");
  await page.getByRole("option", { name: /Office Store/ }).click({ timeout: 5000 });
  await checkPulse(2, "Office Store and diagnostics");
  assert.equal(await header.isDisabled(), true);
  assert.equal(await value("Word"), "Unknown");
  assert.deepEqual(await calls(), []);
  assert.deepEqual(await page.evaluate(key => JSON.parse(localStorage.getItem(key)), groupsKey), { "labs::性能": false });
  await page.reload();
  await toggle.waitFor();
  assert.equal(await toggle.getAttribute("aria-expanded"), "true");
  assert.deepEqual(errors, []);
});
