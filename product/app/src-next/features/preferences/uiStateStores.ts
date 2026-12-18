/**
 * 侧栏时间分段折叠与设置分组/左栏折叠持久化 helper。
 * 100% 兼容既有 localStorage 键名与 JSON 格式（ui/sidebar.js、ui/settings.js）。
 */

import {
  SETTINGS_GROUPS_KEY,
  SETTINGS_NAV_COLLAPSED_KEY,
  SIDEBAR_TIME_COLLAPSED_KEY,
  createStorageAdapter,
  type StorageLike,
  type StorageWriteResult,
} from "../../core/storage";

function resolveAdapter(storage?: StorageLike | null) {
  return createStorageAdapter(storage);
}

export function readSidebarTimeCollapsed(storage?: StorageLike | null): Set<string> {
  const adapter = resolveAdapter(storage);
  return new Set(adapter.readStringArray(SIDEBAR_TIME_COLLAPSED_KEY));
}

export function writeSidebarTimeCollapsed(
  collapsed: Iterable<string>,
  storage?: StorageLike | null,
): StorageWriteResult {
  const adapter = resolveAdapter(storage);
  const items = Array.from(new Set(collapsed)).filter((x) => typeof x === "string");
  return adapter.writeJson(SIDEBAR_TIME_COLLAPSED_KEY, items);
}

export function toggleSidebarTimeBucket(
  bucket: string,
  storage?: StorageLike | null,
): Set<string> {
  const current = readSidebarTimeCollapsed(storage);
  if (current.has(bucket)) {
    current.delete(bucket);
  } else {
    current.add(bucket);
  }
  writeSidebarTimeCollapsed(current, storage);
  return current;
}

export function readSettingsGroupsCollapsed(
  storage?: StorageLike | null,
): Record<string, boolean> {
  return resolveAdapter(storage).readStringMap(SETTINGS_GROUPS_KEY);
}

export function writeSettingsGroupsCollapsed(
  map: Record<string, boolean>,
  storage?: StorageLike | null,
): StorageWriteResult {
  return resolveAdapter(storage).writeJson(SETTINGS_GROUPS_KEY, map);
}

export function setSettingsGroupCollapsed(
  groupKey: string,
  collapsed: boolean,
  storage?: StorageLike | null,
): Record<string, boolean> {
  const current = readSettingsGroupsCollapsed(storage);
  const next = { ...current, [groupKey]: Boolean(collapsed) };
  writeSettingsGroupsCollapsed(next, storage);
  return next;
}

export function readSettingsNavCollapsed(
  storage?: StorageLike | null,
): Record<string, boolean> {
  return resolveAdapter(storage).readStringMap(SETTINGS_NAV_COLLAPSED_KEY);
}

export function writeSettingsNavCollapsed(
  map: Record<string, boolean>,
  storage?: StorageLike | null,
): StorageWriteResult {
  return resolveAdapter(storage).writeJson(SETTINGS_NAV_COLLAPSED_KEY, map);
}

export function setSettingsNavCollapsed(
  navKey: string,
  collapsed: boolean,
  storage?: StorageLike | null,
): Record<string, boolean> {
  const current = readSettingsNavCollapsed(storage);
  const next = { ...current, [navKey]: Boolean(collapsed) };
  writeSettingsNavCollapsed(next, storage);
  return next;
}
