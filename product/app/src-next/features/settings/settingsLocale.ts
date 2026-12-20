/**
 * 设置页中英文展示辅助（纯 TS，脱离 React）。
 *
 * 设置页签与搜索索引在中英文下都要能找到真实条目：
 * - 页签标题、分组标题、通用设置页分组/行标签从 shared/i18n 取词；
 * - `general`、`agent`、`security`、`appearance`、`editor` 页提供完整英文翻译；其它页只翻译导航标题，正文仍在 SettingsPage 标出“未翻译”；
 * - 搜索条目保留中文原文并附带可选 labelKey/hintKey/sectionKey，英文查询命中时展示英文，
 *   但检索语料同时包含中英文，避免切英文后中文关键词搜不到。
 */
import { translateFor, type MessageKey, type UiLocale } from "../../shared/i18n";

// 用结构化类型而非 import type settingsModel，避免 verify:arch 把类型导入也计入
// settingsModel <-> settingsLocale 循环依赖；两者字段天然兼容。
export interface SettingsTabLocalizable {
  readonly id: string;
  readonly title: string;
  readonly description?: string;
}

export interface SettingsSearchEntryLocalizable {
  readonly label: string;
  readonly section?: string;
  readonly hint: string;
  readonly labelKey?: MessageKey;
  readonly hintKey?: MessageKey;
  readonly sectionKey?: MessageKey;
}

const SETTINGS_GROUP_KEY_BY_TITLE: Readonly<Record<string, MessageKey>> = Object.freeze({
  设置: "settings.group.settings",
  AI: "settings.group.ai",
  扩展: "settings.group.extensions",
  高级: "settings.group.advanced",
});

const GENERAL_SECTION_KEY_BY_TITLE: Readonly<Record<string, MessageKey>> = Object.freeze({
  语言: "general.section.language",
  对话: "general.section.conversation",
  团队: "general.section.team",
});

const AGENT_SECTION_KEY_BY_TITLE: Readonly<Record<string, MessageKey>> = Object.freeze({
  说话时: "agent.section.speaking",
  干活时: "agent.section.working",
  工作流: "agent.section.workflow",
  留下来的工作树: "agent.section.worktrees",
});

const SECURITY_SECTION_KEY_BY_TITLE: Readonly<Record<string, MessageKey>> = Object.freeze({
  公司资料保护: "security.section.companyData",
  工作与数据: "security.section.workData",
  发给模型之前: "security.section.beforeModel",
  密钥库: "security.section.vault",
  "AI 的网络": "security.section.network",
  我的设备: "security.section.devices",
  运行日志: "security.section.logs",
  桌面权限与沙箱: "security.section.desktop",
});

const APPEARANCE_SECTION_KEY_BY_TITLE: Readonly<Record<string, MessageKey>> = Object.freeze({
  正文阅读: "appearance.section.reading",
  界面模式: "appearance.section.layout",
  小戴: "appearance.section.xiaodai",
  应用图标: "appearance.section.appIcon",
  软件皮肤: "appearance.section.skin",
});

const EDITOR_SECTION_KEY_BY_TITLE: Readonly<Record<string, MessageKey>> = Object.freeze({
  字体: "editor.section.font",
  显示: "editor.section.display",
  自动处理: "editor.section.automation",
  终端: "editor.section.terminal",
});

const SECTION_KEY_BY_PAGE: Readonly<
  Record<string, Readonly<Record<string, MessageKey>>>
> = Object.freeze({
  general: GENERAL_SECTION_KEY_BY_TITLE,
  agent: AGENT_SECTION_KEY_BY_TITLE,
  security: SECURITY_SECTION_KEY_BY_TITLE,
  appearance: APPEARANCE_SECTION_KEY_BY_TITLE,
  editor: EDITOR_SECTION_KEY_BY_TITLE,
});

const APPEARANCE_OPTION_KEYS: Readonly<Record<string, MessageKey>> = Object.freeze({
  系统黑体: "appearance.font.system",
  宋体: "appearance.font.songti",
  楷体: "appearance.font.kaiti",
  紧凑: "appearance.density.compact",
  标准: "appearance.density.standard",
  舒适: "appearance.density.comfortable",
  自定义: "appearance.density.custom",
  松烟玫瑰: "appearance.palette.rose",
  千里青绿: "appearance.palette.teal",
  羊绒焦糖: "appearance.palette.caramel",
  单色: "appearance.palette.mono",
  跟随界面: "appearance.codeTheme.follow",
  瓷白: "appearance.codeTheme.porcelain",
  石墨: "appearance.codeTheme.graphite",
});

const TAB_TITLE_KEYS: Readonly<Record<string, MessageKey>> = Object.freeze({
  general: "settings.tab.general.title",
  appearance: "settings.tab.appearance.title",
  editor: "settings.tab.editor.title",
  shortcuts: "settings.tab.shortcuts.title",
  agent: "settings.tab.agent.title",
  security: "settings.tab.security.title",
  computer: "settings.tab.computer.title",
  memory: "settings.tab.memory.title",
  routing: "settings.tab.routing.title",
  models: "settings.tab.models.title",
  extensions: "settings.tab.extensions.title",
  mcp: "settings.tab.mcp.title",
  skills: "settings.tab.skills.title",
  office: "settings.tab.office.title",
  labs: "settings.tab.labs.title",
  about: "settings.tab.about.title",
  ssh: "settings.tab.ssh.title",
  proxy: "settings.tab.proxy.title",
  diagnostics: "settings.tab.diagnostics.title",
  "rea-module": "settings.tab.rea-module.title",
});

const TAB_DESCRIPTION_KEYS: Readonly<Record<string, MessageKey>> = Object.freeze({
  general: "settings.tab.general.description",
  appearance: "settings.tab.appearance.description",
  editor: "settings.tab.editor.description",
  shortcuts: "settings.tab.shortcuts.description",
  agent: "settings.tab.agent.description",
  security: "settings.tab.security.description",
  computer: "settings.tab.computer.description",
  memory: "settings.tab.memory.description",
  routing: "settings.tab.routing.description",
  models: "settings.tab.models.description",
  extensions: "settings.tab.extensions.description",
  mcp: "settings.tab.mcp.description",
  skills: "settings.tab.skills.description",
  office: "settings.tab.office.description",
  labs: "settings.tab.labs.description",
  about: "settings.tab.about.description",
  ssh: "settings.tab.ssh.description",
  proxy: "settings.tab.proxy.description",
  diagnostics: "settings.tab.diagnostics.description",
  "rea-module": "settings.tab.rea-module.description",
});

/** 已完成英文翻译的设置页正文；SettingsPage 据此显示诚实提示。 */
export const TRANSLATED_SETTINGS_TABS: ReadonlySet<string> = new Set([
  "general",
  "agent",
  "security",
  "appearance",
  "editor",
]);

export function localizeSettingsGroupLabel(group: string, locale: UiLocale): string {
  const key = SETTINGS_GROUP_KEY_BY_TITLE[group];
  if (!key) {
    return group;
  }
  return translateFor(locale, key);
}

export function localizeSettingsSectionTitle(
  pageId: string,
  title: string,
  locale: UiLocale,
): string {
  const sectionKeys = SECTION_KEY_BY_PAGE[pageId];
  if (!sectionKeys) {
    return title;
  }
  const key = sectionKeys[title];
  if (!key) {
    return title;
  }
  return translateFor(locale, key);
}

export function canonicalSettingsSectionTitle(pageId: string, title: string): string {
  const sectionKeys = SECTION_KEY_BY_PAGE[pageId];
  if (!sectionKeys || !title) {
    return title;
  }
  if (sectionKeys[title]) {
    return title;
  }
  for (const [canonicalTitle, key] of Object.entries(sectionKeys)) {
    if (translateFor("zh-CN", key) === title || translateFor("en-US", key) === title) {
      return canonicalTitle;
    }
  }
  return title;
}

export function settingsSectionCollapseCandidates(
  pageId: string,
  title: string,
): readonly string[] {
  const canonical = canonicalSettingsSectionTitle(pageId, title);
  const key = SECTION_KEY_BY_PAGE[pageId]?.[canonical];
  const candidates = new Set<string>([title, canonical]);
  if (key) {
    candidates.add(translateFor("zh-CN", key));
    candidates.add(translateFor("en-US", key));
  }
  return [...candidates];
}

export function localizeAppearanceOption(value: string, locale: UiLocale): string {
  if (locale === "zh-CN") {
    return value;
  }
  const key = APPEARANCE_OPTION_KEYS[value];
  return key ? translateFor(locale, key) : value;
}

export function localizeSettingsTabTitle(
  tab: Pick<SettingsTabLocalizable, "id" | "title">,
  locale: UiLocale,
): string {
  const key = TAB_TITLE_KEYS[tab.id];
  if (!key) {
    return tab.title;
  }
  const translated = translateFor(locale, key);
  return translated === key ? tab.title : translated;
}

export function localizeSettingsTabDescription(
  tab: Pick<SettingsTabLocalizable, "id" | "description">,
  locale: UiLocale,
): string {
  const key = TAB_DESCRIPTION_KEYS[tab.id];
  if (!key || !tab.description) {
    return tab.description ?? "";
  }
  const translated = translateFor(locale, key);
  return translated === key ? tab.description : translated;
}

export interface LocalizedSettingsSearchEntry {
  readonly label: string;
  readonly section?: string;
  readonly hint: string;
  /** 检索语料同时包含中英文原文，避免切英文后中文关键词或反之搜不到。 */
  readonly searchText: string;
}

export function localizeSettingsSearchEntry(
  pageId: string,
  tabTitle: string,
  entry: SettingsSearchEntryLocalizable,
  locale: UiLocale,
): LocalizedSettingsSearchEntry {
  const label =
    entry.labelKey && locale !== "zh-CN"
      ? translateFor(locale, entry.labelKey)
      : entry.label;
  const rawSection = entry.section;
  const section =
    entry.sectionKey && locale !== "zh-CN"
      ? translateFor(locale, entry.sectionKey)
      : rawSection
        ? localizeSettingsSectionTitle(pageId, rawSection, locale)
        : undefined;
  const hint =
    entry.hintKey && locale !== "zh-CN"
      ? translateFor(locale, entry.hintKey)
      : entry.hint;
  const searchParts = new Set<string>();
  const addSearchText = (value: string | undefined, key?: MessageKey) => {
    if (value) {
      searchParts.add(value);
    }
    if (!key) {
      return;
    }
    for (const searchLocale of ["zh-CN", "en-US"] as const) {
      const translated = translateFor(searchLocale, key);
      if (translated !== key) {
        searchParts.add(translated);
      }
    }
  };
  addSearchText(tabTitle, TAB_TITLE_KEYS[pageId]);
  addSearchText(label);
  addSearchText(section);
  addSearchText(hint);
  addSearchText(entry.label, entry.labelKey);
  addSearchText(rawSection, entry.sectionKey);
  addSearchText(entry.hint, entry.hintKey);
  const searchText = [...searchParts].join(" ").toLowerCase();
  return {
    label,
    ...(section ? { section } : {}),
    hint,
    searchText,
  };
}
