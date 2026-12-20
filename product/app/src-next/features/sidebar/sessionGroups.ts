// 分组、排序与会话时间展示。缺键时按文件夹分组，不因列表为空改变用户选择。
import {
  SIDEBAR_GROUP_KEY,
  SIDEBAR_SORT_KEY,
  createStorageAdapter,
  type StorageLike,
  type StorageWriteResult,
} from "../../core/storage";
import {
  groupSessionsByTime,
  type SidebarLocale,
  type SidebarSessionItem,
} from "./timeGrouping";

export { SIDEBAR_GROUP_KEY, SIDEBAR_SORT_KEY };

export type SidebarGrouping = "folder" | "recent" | "open";
export type SidebarSort = "recent" | "name";

export interface SidebarFolderRef {
  readonly path: string;
  readonly name?: string;
}

export interface SidebarGroup {
  readonly key: string;
  readonly label: string;
  readonly path?: string;
  readonly items: readonly SidebarSessionItem[];
}

export interface GroupSidebarSessionsOptions {
  readonly grouping?: SidebarGrouping;
  readonly sort?: SidebarSort;
  readonly locale?: SidebarLocale;
  readonly nowMs?: number;
  readonly folders?: readonly SidebarFolderRef[];
}

/**
 * 原版用 now / 5m / 2h / 3d / 1w / 1mo / 1y 这类紧凑时间；侧栏宽度有限，
 * 统一英文缩写可在中英文界面保持相同宽度，避免会话标题被挤压抖动。
 */
export function formatSessionAge(updatedAt?: number, nowMs = Date.now()): string {
  const timestamp = Number(updatedAt) || 0;
  if (!timestamp) {
    return "";
  }
  const minutes = Math.max(0, nowMs - timestamp) / 60_000;
  if (minutes < 1) {
    return "now";
  }
  if (minutes < 60) {
    return `${Math.floor(minutes)}m`;
  }
  const hours = minutes / 60;
  if (hours < 24) {
    return `${Math.floor(hours)}h`;
  }
  const days = hours / 24;
  if (days < 7) {
    return `${Math.floor(days)}d`;
  }
  if (days < 30) {
    return `${Math.floor(days / 7)}w`;
  }
  if (days < 365) {
    return `${Math.floor(days / 30)}mo`;
  }
  return `${Math.floor(days / 365)}y`;
}

export function folderDisplayName(path?: string | null): string {
  const normalized = String(path ?? "")
    .trim()
    .replace(/\\/g, "/")
    .replace(/\/+$/, "");
  if (!normalized) {
    return "未设目录";
  }
  const segments = normalized.split("/").filter(Boolean);
  return segments[segments.length - 1] || normalized;
}

export function sortSessionItems<T extends SidebarSessionItem>(
  items: readonly T[],
  sort: SidebarSort,
): T[] {
  const copy = [...items];
  if (sort === "name") {
    copy.sort((a, b) => a.title.localeCompare(b.title, "zh"));
    return copy;
  }
  copy.sort((a, b) => (Number(b.updatedAt) || 0) - (Number(a.updatedAt) || 0));
  return copy;
}

export function filterSessionItems<T extends SidebarSessionItem>(
  items: readonly T[],
  query: string,
): T[] {
  const needle = query.trim().toLowerCase();
  if (!needle) {
    return [...items];
  }
  return items.filter((item) => {
    if (
      item.title.toLowerCase().includes(needle) ||
      (item.preview ?? "").toLowerCase().includes(needle) ||
      (item.project ?? "").toLowerCase().includes(needle)
    ) {
      return true;
    }
    return Boolean(item.matches?.some((hit) => hit.snippet.toLowerCase().includes(needle)));
  });
}

function latestActivity(items: readonly SidebarSessionItem[]): number {
  let latest = 0;
  for (const item of items) {
    latest = Math.max(latest, Number(item.updatedAt) || 0);
  }
  return latest;
}

export function groupSidebarSessions(
  sessions: readonly SidebarSessionItem[],
  options: GroupSidebarSessionsOptions = {},
): SidebarGroup[] {
  const grouping = options.grouping ?? "folder";
  const sort = options.sort ?? "recent";
  const locale = options.locale ?? "zh";
  const nowMs = options.nowMs ?? Date.now();

  if (grouping === "recent") {
    return groupSessionsByTime(sessions, { locale, nowMs }).map((group) => ({
      key: group.bucket,
      label: group.label,
      items: sortSessionItems(group.items, sort),
    }));
  }

  if (grouping === "open") {
    const open = sessions.filter((item) => item.isClosed !== true);
    if (open.length === 0) {
      return [];
    }
    return [
      {
        key: "open",
        label: "已打开的会话",
        items: sortSessionItems(open, sort),
      },
    ];
  }

  const folders = new Map<string, { path: string; items: SidebarSessionItem[] }>();
  for (const folder of options.folders ?? []) {
    const path = folder.path.trim();
    if (!path) {
      continue;
    }
    folders.set(path, { path, items: [] });
  }
  for (const session of sessions) {
    const path = (session.project ?? "").trim();
    const entry = folders.get(path) ?? { path, items: [] };
    entry.items.push(session);
    folders.set(path, entry);
  }

  const groups: SidebarGroup[] = Array.from(folders.values()).map((entry) => ({
    key: entry.path || "__unfiled__",
    label: entry.path ? folderDisplayName(entry.path) : "未设目录",
    path: entry.path || undefined,
    items: sortSessionItems(entry.items, sort),
  }));

  if (sort === "name") {
    groups.sort((a, b) => a.label.localeCompare(b.label, "zh"));
  } else {
    groups.sort((a, b) => latestActivity(b.items) - latestActivity(a.items));
  }
  return groups;
}

export function readSidebarGrouping(
  storage?: StorageLike | null,
  fallback: SidebarGrouping = "folder",
): SidebarGrouping {
  const raw = createStorageAdapter(storage).getString(SIDEBAR_GROUP_KEY)?.trim();
  return raw === "folder" || raw === "open" || raw === "recent" ? raw : fallback;
}

export function writeSidebarGrouping(
  grouping: SidebarGrouping,
  storage?: StorageLike | null,
): StorageWriteResult {
  return createStorageAdapter(storage).setString(SIDEBAR_GROUP_KEY, grouping);
}

export function readSidebarSort(
  storage?: StorageLike | null,
  fallback: SidebarSort = "recent",
): SidebarSort {
  const raw = createStorageAdapter(storage).getString(SIDEBAR_SORT_KEY)?.trim();
  return raw === "name" || raw === "recent" ? raw : fallback;
}

export function writeSidebarSort(
  sort: SidebarSort,
  storage?: StorageLike | null,
): StorageWriteResult {
  return createStorageAdapter(storage).setString(SIDEBAR_SORT_KEY, sort);
}
