/**
 * 全窗口设置页纯逻辑模型：导航分组、搜索过滤、自动展开与兼容旧键名的折叠状态读写。
 * 依赖边界：纯 TS，不依赖 React / DOM / JSX / 其他 features/*，可直接在 Node 单元测试中运行。
 */

import {
  LEGACY_STORAGE_KEYS,
  readJson,
  resolveBrowserStorage,
  writeJson,
  type StorageLike,
  type StorageWriteResult,
} from "../../core/storage";

export const SETTINGS_RAIL_COLLAPSED_KEY = "__rail__" as const;

export const DEFAULT_COLLAPSED_GROUP_TITLES = new Set<string>([
  "团队",
  "Team",
  "小戴",
  "XiaoDai",
  "应用图标",
  "App Icon",
  "软件皮肤",
  "App Skin",
  "自动处理",
  "Automation",
  "终端",
  "Terminal",
  "工作流",
  "Workflow",
  "Workflows",
  "留下来的工作树",
  "Worktrees",
  "Remaining Worktrees",
  "工作与数据",
  "Work & Data",
  "密钥库",
  "Key Vault",
  "Secrets",
  "AI 的网络",
  "AI Network",
  "我的设备",
  "My Devices",
  "运行日志",
  "Diagnostics",
  "Runtime Logs",
  "截图",
  "Screenshots",
  "性能",
  "Performance",
]);

export interface SettingsTabDescriptor {
  readonly id: string;
  readonly group: string;
  readonly title: string;
  readonly description?: string;
  readonly keywords: readonly string[];
  readonly order?: number;
}

export interface SettingsNavGroup<T extends SettingsTabDescriptor = SettingsTabDescriptor> {
  readonly group: string;
  readonly tabs: readonly T[];
}

export interface SettingsFilterResult<T extends SettingsTabDescriptor = SettingsTabDescriptor> {
  readonly query: string;
  readonly isSearching: boolean;
  readonly matchedTabs: readonly T[];
  readonly groups: readonly SettingsNavGroup<T>[];
  readonly autoExpandedGroups: readonly string[];
}

function normalizeBooleanMap(raw: unknown): Record<string, boolean> {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
    return {};
  }
  const result: Record<string, boolean> = {};
  for (const [key, val] of Object.entries(raw as Record<string, unknown>)) {
    if (typeof val === "boolean") {
      result[key] = val;
    }
  }
  return result;
}

function groupTabsByGroup<T extends SettingsTabDescriptor>(
  tabs: readonly T[],
): readonly SettingsNavGroup<T>[] {
  const buckets = new Map<string, T[]>();
  for (const tab of tabs) {
    const groupName = tab.group || "其他";
    let list = buckets.get(groupName);
    if (!list) {
      list = [];
      buckets.set(groupName, list);
    }
    list.push(tab);
  }
  const result: SettingsNavGroup<T>[] = [];
  for (const [group, items] of buckets.entries()) {
    result.push({ group, tabs: items });
  }
  return result;
}

function buildSearchCorpus(tab: SettingsTabDescriptor): readonly string[] {
  const parts: string[] = [tab.title, tab.group, tab.id];
  if (tab.description) {
    parts.push(tab.description);
  }
  for (const kw of tab.keywords) {
    if (kw) {
      parts.push(kw);
    }
  }
  return parts.map((item) => item.toLowerCase());
}

/**
 * 过滤设置页签并按分组聚合：
 * - 支持中/英文标题、分组、描述、关键词不区分大小写匹配；
 * - query 非空时自动标记所有包含命中项的分组为 autoExpandedGroups（不修改持久化状态）。
 */
export function filterSettingsTabs<T extends SettingsTabDescriptor>(
  tabs: readonly T[],
  rawQuery: string,
): SettingsFilterResult<T> {
  const query = typeof rawQuery === "string" ? rawQuery.trim() : "";
  if (!query) {
    return {
      query: "",
      isSearching: false,
      matchedTabs: tabs,
      groups: groupTabsByGroup(tabs),
      autoExpandedGroups: [],
    };
  }

  const tokens = query
    .toLowerCase()
    .split(/\s+/)
    .filter((token) => token.length > 0);

  const matchedTabs = tabs.filter((tab) => {
    const corpus = buildSearchCorpus(tab);
    return tokens.every((token) => corpus.some((field) => field.includes(token)));
  });

  const groups = groupTabsByGroup(matchedTabs);
  const autoExpandedGroups = groups.map((entry) => entry.group);

  return {
    query,
    isSearching: true,
    matchedTabs,
    groups,
    autoExpandedGroups,
  };
}

/**
 * 计算左栏导航分组是否处于折叠态：
 * - 搜索命中时强制展开（不写回存储），清空搜索后自然恢复用户保存的折叠态；
 * - 当前激活页签所在分组强制展开，防止误藏当前页签（对齐 ui/settings.js）。
 */
export function resolveNavGroupCollapsed(options: {
  group: string;
  savedNavState: Readonly<Record<string, boolean>>;
  isSearching: boolean;
  autoExpandedGroups: readonly string[];
  activeTabGroup?: string;
}): boolean {
  const { group, savedNavState, isSearching, autoExpandedGroups, activeTabGroup } = options;
  if (isSearching && autoExpandedGroups.includes(group)) {
    return false;
  }
  if (activeTabGroup && activeTabGroup === group) {
    return false;
  }
  return savedNavState[group] === true;
}

export function makeSettingsGroupKey(pageId: string, groupTitle: string): string {
  return `${pageId || "general"}::${groupTitle}`;
}

export function shouldDefaultCollapseSettingsGroup(
  titleText: string,
  indexOnPage: number,
): boolean {
  if (!titleText) {
    return false;
  }
  if (DEFAULT_COLLAPSED_GROUP_TITLES.has(titleText)) {
    return true;
  }
  return indexOnPage >= 3;
}

export function readSettingsGroupsState(
  storage?: StorageLike | null,
): Record<string, boolean> {
  const store = resolveBrowserStorage(storage);
  const parsed = readJson<unknown>(store, LEGACY_STORAGE_KEYS.settingsGroups, {});
  return normalizeBooleanMap(parsed);
}

export function writeSettingsGroupsState(
  state: Record<string, boolean>,
  storage?: StorageLike | null,
): StorageWriteResult {
  const store = resolveBrowserStorage(storage);
  return writeJson(
    store,
    LEGACY_STORAGE_KEYS.settingsGroups,
    normalizeBooleanMap(state),
  );
}

export function setSettingsGroupCollapsedState(
  groupKey: string,
  collapsed: boolean,
  storage?: StorageLike | null,
): Record<string, boolean> {
  const current = readSettingsGroupsState(storage);
  const next = { ...current, [groupKey]: Boolean(collapsed) };
  writeSettingsGroupsState(next, storage);
  return next;
}

export function readSettingsNavCollapsedState(
  storage?: StorageLike | null,
): Record<string, boolean> {
  const store = resolveBrowserStorage(storage);
  const parsed = readJson<unknown>(store, LEGACY_STORAGE_KEYS.settingsNavCollapsed, {});
  return normalizeBooleanMap(parsed);
}

export function writeSettingsNavCollapsedState(
  state: Record<string, boolean>,
  storage?: StorageLike | null,
): StorageWriteResult {
  const store = resolveBrowserStorage(storage);
  return writeJson(
    store,
    LEGACY_STORAGE_KEYS.settingsNavCollapsed,
    normalizeBooleanMap(state),
  );
}

export function setSettingsNavGroupCollapsedState(
  groupKey: string,
  collapsed: boolean,
  storage?: StorageLike | null,
): Record<string, boolean> {
  const current = readSettingsNavCollapsedState(storage);
  const next = { ...current, [groupKey]: Boolean(collapsed) };
  writeSettingsNavCollapsedState(next, storage);
  return next;
}

export function readSettingsRailCollapsed(storage?: StorageLike | null): boolean {
  const state = readSettingsNavCollapsedState(storage);
  return state[SETTINGS_RAIL_COLLAPSED_KEY] === true;
}

export function setSettingsRailCollapsed(
  collapsed: boolean,
  storage?: StorageLike | null,
): StorageWriteResult {
  const current = readSettingsNavCollapsedState(storage);
  const next = { ...current, [SETTINGS_RAIL_COLLAPSED_KEY]: Boolean(collapsed) };
  return writeSettingsNavCollapsedState(next, storage);
}
