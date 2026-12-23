// Group G · P1-7：Next 设置「智能体」与「隐私与安全」页签的双语渲染、词表一致、搜索定位与审批行为守卫。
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

const { MemoryStorage } = await import("../src-next/core/storage/index.ts");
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
const {
  DEFAULT_SECURITY_SETTINGS,
  SECURITY_SETTINGS_KEY,
  readSecuritySettings,
  writeSecuritySettings,
} = await import("../src-next/features/settings/settingsPrefs.ts");
const { SettingsPage } = await import("../src-next/features/settings/SettingsPage.tsx");
const { AgentTab } = await import("../src-next/features/settings/AgentTab.tsx");
const { SecurityTab } = await import("../src-next/features/settings/SecurityTab.tsx");

afterEach(() => {
  setLocale("zh-CN", { persist: false });
});

function stripComments(source) {
  return source
    .replace(/\/\*[\s\S]*?\*\//g, "")
    .replace(/(^|[^:])\/\/[^\n]*/g, "$1");
}

function renderTab(Component, id, extraProps = {}) {
  const spec = DEFAULT_SETTINGS_TAB_SPECS.find((item) => item.id === id);
  assert.ok(spec, `missing settings tab spec: ${id}`);
  const html = renderToStaticMarkup(
    h(Component, {
      tab: { ...spec, loadComponent: async () => ({ default: Component }) },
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
    rows: sectionEl
      .querySelectorAll("[data-settings-row-label]")
      .map((el) => el.getAttribute("data-settings-row-label")),
  }));
  return { html, root, rows, sections };
}

function placeholderNames(text) {
  return [...String(text).matchAll(/\{(\w+)\}/g)].map((match) => match[1]).sort();
}

describe("P1-7 Next settings Agent and Security localization", () => {
  test("zh-CN 保留原文，en-US 两页无硬编码中文，来回切换随语言重渲染", () => {
    setLocale("zh-CN", { persist: false });
    const zhAgent = renderTab(AgentTab, "agent");
    const zhSecurity = renderTab(SecurityTab, "security");
    assert.ok(zhAgent.rows.includes("改动前审批"));
    assert.deepEqual(
      zhAgent.sections.map(({ title }) => title),
      ["说话时", "干活时", "它能用的连接", "工作流", "留下来的工作树", "替你盯着的"],
    );
    assert.ok(zhSecurity.rows.includes("高危命令拦截"));
    assert.deepEqual(
      zhSecurity.sections.map(({ title }) => title),
      [
        "公司资料保护",
        "工作与数据",
        "发给模型之前",
        "密钥库",
        "AI 的网络",
        "我的设备",
        "运行日志",
        "桌面权限与沙箱",
      ],
    );
    assert.equal(zhAgent.html.includes("agent.section."), false, "不应把词条 key 漏到界面");
    assert.equal(zhSecurity.html.includes("security.section."), false, "不应把词条 key 漏到界面");

    setLocale("en-US", { persist: false });
    assert.equal(getLocale(), "en-US");
    const enAgent = renderTab(AgentTab, "agent");
    const enSecurity = renderTab(SecurityTab, "security");
    assert.equal(enAgent.html.match(CJK), null, `Agent 英文界面残留中文：${enAgent.html}`);
    assert.equal(
      enSecurity.html.match(CJK),
      null,
      `Privacy & Security 英文界面残留中文：${enSecurity.html}`,
    );
    assert.ok(enAgent.rows.includes("Approval before changes"));
    assert.ok(enAgent.sections.some(({ title }) => title === "Working"));
    assert.ok(enSecurity.rows.includes("Dangerous command blocking"));
    assert.ok(enSecurity.sections.some(({ title }) => title === "Work & Data"));

    // 模块已加载后切回中文，组件不能把首次英文渲染或旧词条缓存住。
    setLocale("zh-CN", { persist: false });
    const backAgent = renderTab(AgentTab, "agent");
    const backSecurity = renderTab(SecurityTab, "security");
    assert.deepEqual(backAgent.rows, zhAgent.rows);
    assert.deepEqual(backAgent.sections, zhAgent.sections);
    assert.deepEqual(backSecurity.rows, zhSecurity.rows);
    assert.deepEqual(backSecurity.sections, zhSecurity.sections);
  });

  test("zh-CN / en-US 词表键集合与插值占位符完全一致，关键插值生效", () => {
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
      "security.vault.errorDetail",
      "security.vault.hintPrefix",
      "sections.itemsCount",
    ]) {
      assert.ok(placeholderNames(zhCN[key]).length > 0, `${key} 应保留插值占位符`);
    }
    assert.equal(
      translateFor("zh-CN", "security.vault.errorDetail", { message: "disk full" }),
      "读取凭据引用列表失败：disk full",
    );
    assert.equal(
      translateFor("en-US", "security.vault.errorDetail", { message: "disk full" }),
      "Failed to read credential reference list: disk full",
    );
    assert.equal(
      translateFor("en-US", "security.vault.hintPrefix", { hint: "touch id" }),
      "Note: touch id",
    );
    assert.equal(translateFor("en-US", "sections.itemsCount", { count: 3 }), "3 items");

    // 两页的可见英文词条不得夹带中文；search.*.hint 允许保留中文别名做跨语言检索。
    const visibleEnKeys = zhKeys.filter(
      (key) =>
        key.startsWith("agent.") ||
        key.startsWith("security.") ||
        key === "settings.tab.agent.description" ||
        key === "settings.tab.security.description",
    );
    for (const key of visibleEnKeys) {
      assert.equal(CJK.test(enUS[key]), false, `en-US 可见词条仍含中文：${key}`);
    }

    // 静态搜索索引保留中文原文，同时每个条目都必须提供双语键且与中文原文逐字一致。
    for (const pageId of ["agent", "security"]) {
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
        ["agent", AgentTab],
        ["security", SecurityTab],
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

          // 本地化标签与中文原词都要能命中，并解析到当前语言实际渲染的分组和行。
          for (const query of new Set([localized.label, entry.label])) {
            const hit = searchSettings(DEFAULT_SETTINGS_TAB_SPECS, query, locale).find(
              (item) =>
                item.id === pageId &&
                item.label === localized.label &&
                item.section === expectedSection,
            );
            assert.ok(
              hit,
              `${locale}/${pageId} 搜索「${query}」应命中 ${localized.label}`,
            );
            assert.equal(
              hit.where,
              expectedSection ? `${pageTitle} · ${expectedSection}` : pageTitle,
            );
            const plan = planSettingsSearchReveal(
              rendered.sections.map(({ title }) => ({ title, collapsible: true })),
              hit,
            );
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

  test("英文界面下英文查询与中文原词都命中正确条目并定位到英文分组/行", () => {
    setLocale("en-US", { persist: false });
    const agent = renderTab(AgentTab, "agent");
    const security = renderTab(SecurityTab, "security");
    const agentSections = agent.sections.map(({ title }) => ({ title, collapsible: true }));
    const securitySections = security.sections.map(({ title }) => ({
      title,
      collapsible: true,
    }));

    const expectHit = (query, id, label, section, rendered, sections) => {
      const hits = searchSettings(DEFAULT_SETTINGS_TAB_SPECS, query, "en-US");
      const hit = hits.find(
        (item) => item.id === id && item.label === label && item.section === section,
      );
      assert.ok(
        hit,
        `搜索「${query}」应命中 ${id}/${label}（实际：${hits
          .map((item) => `${item.id}:${item.label}:${item.section ?? ""}`)
          .join(", ")}）`,
      );
      const plan = planSettingsSearchReveal(sections, hit);
      assert.ok(plan, `搜索「${query}」必须生成定位计划`);
      assert.ok(plan.sectionIndex >= 0);
      assert.equal(plan.sectionTitle, section);
      assert.equal(rendered.sections[plan.sectionIndex].title, section);
      assert.ok(rendered.sections[plan.sectionIndex].rows.includes(label));
      return hit;
    };

    for (const query of ["approval", "approval mode", "改动前审批"]) {
      const hit = expectHit(
        query,
        "security",
        "Approval before changes",
        "Work & Data",
        security,
        securitySections,
      );
      assert.equal(hit.where, "Privacy & Security · Work & Data");
    }
    for (const query of ["dangerous command blocking", "危险", "高危命令拦截"]) {
      expectHit(
        query,
        "security",
        "Dangerous command blocking",
        "Work & Data",
        security,
        securitySections,
      );
    }
    for (const query of ["dynamic workflow", "动态工作流"]) {
      expectHit(
        query,
        "agent",
        "Dynamic workflows",
        "Workflow",
        agent,
        agentSections,
      );
    }
    for (const query of ["工作树", "worktree"]) {
      expectHit(
        query,
        "agent",
        "Remaining worktrees",
        "Remaining Worktrees",
        agent,
        agentSections,
      );
    }
    for (const query of ["说话风格", "speaking style"]) {
      expectHit(query, "agent", "Speaking style", "Speaking", agent, agentSections);
    }
  });

  test("审批三档与高危命令开关默认值和持久化状态不回写，aria 与文案随语言切换", () => {
    assert.deepEqual(DEFAULT_SECURITY_SETTINGS, {
      defaultApprovalMode: "ask",
      blockDangerousCommands: true,
    });
    const storage = new MemoryStorage();
    assert.deepEqual(readSecuritySettings(storage), {
      defaultApprovalMode: "ask",
      blockDangerousCommands: true,
    });

    for (const locale of ["zh-CN", "en-US"]) {
      setLocale(locale, { persist: false });
      const { root, html } = renderTab(SecurityTab, "security", { storage });
      const group = root.querySelector('[data-testid="security-approval-modes"]');
      assert.equal(group?.getAttribute("role"), "group");
      assert.equal(group?.getAttribute("aria-label"), translateFor(locale, "security.approval.groupAria"));
      for (const mode of ["auto", "ask", "strict"]) {
        const button = root.querySelector(`[data-testid="security-approval-${mode}"]`);
        assert.ok(button, `缺少审批档位按钮 ${mode}`);
        assert.equal(button.getAttribute("aria-pressed"), mode === "ask" ? "true" : "false");
        assert.ok(html.includes(translateFor(locale, `security.approval.${mode}.title`)));
        assert.ok(html.includes(translateFor(locale, `security.approval.${mode}.desc`)));
      }
      const dangerous = root.querySelector('[data-testid="security-block-dangerous"]');
      assert.ok(dangerous, "缺少高危命令拦截开关");
      assert.equal(dangerous.getAttribute("aria-checked"), "true");
      assert.equal(
        dangerous.getAttribute("aria-label"),
        translateFor(locale, "security.dangerous.label"),
      );
    }
    assert.equal(storage.getItem(SECURITY_SETTINGS_KEY), null, "仅渲染不得写入偏好");

    // 已保存偏好回显且不被渲染/切语言改写。
    const prefsStorage = new MemoryStorage();
    writeSecuritySettings(
      { defaultApprovalMode: "strict", blockDangerousCommands: false },
      prefsStorage,
    );
    for (const locale of ["zh-CN", "en-US"]) {
      setLocale(locale, { persist: false });
      const { root } = renderTab(SecurityTab, "security", { storage: prefsStorage });
      assert.equal(
        root.querySelector('[data-testid="security-approval-strict"]')?.getAttribute("aria-pressed"),
        "true",
      );
      assert.equal(
        root.querySelector('[data-testid="security-approval-auto"]')?.getAttribute("aria-pressed"),
        "false",
      );
      assert.equal(
        root.querySelector('[data-testid="security-block-dangerous"]')?.getAttribute("aria-checked"),
        "false",
      );
    }
    assert.deepEqual(readSecuritySettings(prefsStorage), {
      defaultApprovalMode: "strict",
      blockDangerousCommands: false,
    });
  });

  test("通用/智能体/隐私安全/外观/编辑器/快捷键/关于标记为已翻译，英文界面不再对已翻译页显示未翻译提示", () => {
    assert.deepEqual(
      [...TRANSLATED_SETTINGS_TABS].sort(),
      ["about", "agent", "appearance", "editor", "general", "labs", "office", "security", "shortcuts"],
    );
    assert.equal(localizeSettingsSectionTitle("agent", "工作流", "en-US"), "Workflow");
    assert.equal(localizeSettingsSectionTitle("security", "工作与数据", "en-US"), "Work & Data");
    assert.equal(
      localizeSettingsSectionTitle("appearance", "正文阅读", "en-US"),
      translateFor("en-US", "appearance.section.reading"),
    );
    assert.equal(
      localizeSettingsSectionTitle("editor", "自动处理", "en-US"),
      translateFor("en-US", "editor.section.automation"),
    );
    assert.equal(localizeSettingsSectionTitle("agent", "未知分组", "en-US"), "未知分组");

    setLocale("en-US", { persist: false });
    const registries = createContributionRegistries();
    const disposable = registerDefaultSettingsTabs(registries.settingsTabs);
    try {
      for (const id of ["agent", "security", "appearance", "editor", "shortcuts", "about"]) {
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

  test("源码守卫：两页接入 useI18n、无硬编码中文、保留用户文本/原始错误与真实控件属性", () => {
    const agentSource = stripComments(
      readFileSync(join(SETTINGS_DIR, "AgentTab.tsx"), "utf8"),
    );
    const securitySource = stripComments(
      readFileSync(join(SETTINGS_DIR, "SecurityTab.tsx"), "utf8"),
    );
    for (const [name, source] of [
      ["AgentTab.tsx", agentSource],
      ["SecurityTab.tsx", securitySource],
    ]) {
      assert.match(source, /useI18n\(\)/, `${name} 必须订阅 useI18n`);
      const visibleCjk = [
        ...source.matchAll(/"([^"\n]*[\u4e00-\u9fff][^"\n]*)"|`([^`\n]*[\u4e00-\u9fff][^`\n]*)`/g),
      ].map((match) => match[1] ?? match[2]);
      assert.deepEqual(visibleCjk, [], `${name} 仍有硬编码中文可见文案`);
    }

    // 审批三档通过 key 渲染，避免模块级缓存某一种语言；选项、描述、aria 都走词表。
    assert.match(securitySource, /titleKey:\s*"security\.approval\./);
    assert.match(securitySource, /descKey:\s*"security\.approval\./);
    assert.match(securitySource, /t\(opt\.titleKey\)/);
    assert.match(securitySource, /t\(opt\.descKey\)/);
    assert.equal(/label:\s*"自动"/.test(securitySource), false);

    for (const token of [
      "readSecuritySettings(storage)",
      "writeSecuritySettings(",
      "securityPort?.onChange?.(next)",
      "aria-pressed={active}",
      'data-testid="security-approval-modes"',
      "data-testid={`security-approval-${opt.id}`}",
      'id: "auto"',
      'id: "ask"',
      'id: "strict"',
      'data-testid="security-block-dangerous"',
      "checked={prefs.blockDangerousCommands}",
    ]) {
      assert.ok(securitySource.includes(token), `SecurityTab 缺少 ${token}`);
    }
    assert.equal(securitySource.includes("当前固定 default"), false);
    assert.equal(securitySource.includes("尚未把设置页偏好注入"), false);
    assert.equal(securitySource.includes("当前真实策略（只读）"), false);

    // 动态用户数据、宿主原文保持原样，只翻译外围界面文案。
    assert.ok(securitySource.includes("label={item.name}"));
    assert.ok(securitySource.includes("item.note"));
    assert.ok(securitySource.includes('t("security.vault.hintPrefix", { hint: item.hint })'));
    assert.ok(securitySource.includes("hint={root}"));
    assert.ok(
      securitySource.includes("setVaultError(error instanceof Error ? error.message : String(error))"),
    );
    assert.ok(securitySource.includes('t("security.vault.errorDetail", { message: vaultError })'));
    assert.equal(/t\(\s*item\./.test(securitySource), false, "不得翻译凭据项名称/备注");

    assert.ok(agentSource.includes('t("agent.approval.hint")'));
    assert.ok(agentSource.includes('t("agent.connections.none")'));
    assert.ok(agentSource.includes('t("agent.pendingDrafts.unavailable")'));
    assert.deepEqual(
      [...agentSource.matchAll(/title:\s*t\("([^"]+)"\)/g)].map((match) => match[1]),
      [
        "agent.section.speaking",
        "agent.section.working",
        "agent.section.connections",
        "agent.section.workflow",
        "agent.section.worktrees",
        "agent.section.watching",
      ],
    );
    assert.deepEqual(
      [...securitySource.matchAll(/title:\s*t\("([^"]+)"\)/g)].map((match) => match[1]),
      [
        "security.section.companyData",
        "security.section.workData",
        "security.section.beforeModel",
        "security.section.vault",
        "security.section.network",
        "security.section.devices",
        "security.section.logs",
        "security.section.desktop",
      ],
    );
  });
});
