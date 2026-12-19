/**
 * 侧栏「近期对话」时间分段归类与折叠态持久化（纯 TS，脱离 React）。
 *
 * 100% 对齐 `product/release/frontend/ui/sidebar.js` 的分组规则与
 * `ol_sidebar_time_collapsed_v1` localStorage 存储格式。
 */

import {
  SIDEBAR_TIME_COLLAPSED_KEY,
  createStorageAdapter,
  type StorageLike,
  type StorageWriteResult,
} from "../../core/storage";

export type TimeBucketKey = "today" | "yesterday" | "week" | "earlier";
export type SidebarLocale = "zh" | "en";

export const TIME_BUCKET_ORDER: readonly TimeBucketKey[] = [
  "today",
  "yesterday",
  "week",
  "earlier",
];

export const TIME_BUCKET_LABELS: Readonly<
  Record<SidebarLocale, Readonly<Record<TimeBucketKey, string>>>
> = {
  zh: { today: "今天", yesterday: "昨天", week: "本周", earlier: "更早" },
  en: { today: "Today", yesterday: "Yesterday", week: "This week", earlier: "Earlier" },
};

export interface SidebarSessionItem {
  id: string;
  title: string;
  ageText?: string;
  updatedAt?: number;
  preview?: string;
  project?: string;
  mode?: string;
  isClosed?: boolean;
  matches?: readonly { index: number; snippet: string }[];
  pinned?: boolean;
}

export interface TimeGroup<T extends SidebarSessionItem = SidebarSessionItem> {
  bucket: TimeBucketKey;
  label: string;
  items: readonly T[];
}

/**
 * 精确对齐 `ui/sidebar.js` 的 `classifyAge` 规则。
 */
export function classifySessionAge(ageText?: string | null): TimeBucketKey {
  const text = String(ageText ?? "").trim().toLowerCase();
  if (!text) {
    return "today";
  }
  if (/^(now|just\s*now|刚刚|刚才|今天|today)$/.test(text)) {
    return "today";
  }
  if (/^\d+\s*(s|sec|m|min|h|hr|hrs|秒|分钟?|小时)$/.test(text)) {
    return "today";
  }
  if (/^(1\s*(d|day|天)|yesterday|昨天)$/.test(text)) {
    return "yesterday";
  }
  const daysMatch = text.match(/^(\d+)\s*(d|days|天)$/);
  if (daysMatch) {
    const days = Number(daysMatch[1]);
    if (days >= 2 && days <= 6) {
      return "week";
    }
    if (days <= 1) {
      return days === 1 ? "yesterday" : "today";
    }
    return "earlier";
  }
  if (/^(this\s*week|本周)$/.test(text)) {
    return "week";
  }
  return "earlier";
}

/**
 * 当对话仅提供时间戳而无 `ageText` 时，按本地日历或时间差推导归类。
 */
export function resolveSessionBucket(
  item: Pick<SidebarSessionItem, "ageText" | "updatedAt">,
  nowMs = Date.now(),
): TimeBucketKey {
  if (item.ageText !== undefined && item.ageText !== null && String(item.ageText).trim() !== "") {
    return classifySessionAge(item.ageText);
  }
  if (typeof item.updatedAt === "number" && Number.isFinite(item.updatedAt)) {
    const diffDays = Math.max(0, Math.floor((nowMs - item.updatedAt) / 86_400_000));
    if (diffDays === 0) return "today";
    if (diffDays === 1) return "yesterday";
    if (diffDays <= 6) return "week";
    return "earlier";
  }
  return "today";
}

/**
 * 将对话列表按 `today` / `yesterday` / `week` / `earlier` 顺序分组（仅保留非空分组）。
 */
export function groupSessionsByTime<T extends SidebarSessionItem>(
  sessions: readonly T[],
  options: { locale?: SidebarLocale; nowMs?: number } = {},
): TimeGroup<T>[] {
  const locale = options.locale ?? "zh";
  const dict = TIME_BUCKET_LABELS[locale] ?? TIME_BUCKET_LABELS.zh;
  const buckets: Record<TimeBucketKey, T[]> = {
    today: [],
    yesterday: [],
    week: [],
    earlier: [],
  };

  for (const session of sessions) {
    const bucket = resolveSessionBucket(session, options.nowMs);
    buckets[bucket].push(session);
  }

  const groups: TimeGroup<T>[] = [];
  for (const key of TIME_BUCKET_ORDER) {
    if (buckets[key].length > 0) {
      groups.push({
        bucket: key,
        label: dict[key],
        items: buckets[key],
      });
    }
  }
  return groups;
}

const VALID_BUCKETS = new Set<string>(TIME_BUCKET_ORDER);

/**
 * 从 `ol_sidebar_time_collapsed_v1` 读取已折叠的时间分段集合。
 */
export function readCollapsedTimeBuckets(storage?: StorageLike | null): Set<TimeBucketKey> {
  const adapter = createStorageAdapter(storage);
  const rawList = adapter.readStringArray(SIDEBAR_TIME_COLLAPSED_KEY);
  const result = new Set<TimeBucketKey>();
  for (const entry of rawList) {
    if (VALID_BUCKETS.has(entry)) {
      result.add(entry as TimeBucketKey);
    }
  }
  return result;
}

/**
 * 将折叠的时间分段集合写回 `ol_sidebar_time_collapsed_v1`（JSON string[]）。
 */
export function writeCollapsedTimeBuckets(
  buckets: Iterable<TimeBucketKey>,
  storage?: StorageLike | null,
): StorageWriteResult {
  const adapter = createStorageAdapter(storage);
  const normalized = Array.from(new Set(buckets)).filter((b) => VALID_BUCKETS.has(b));
  return adapter.writeJson(SIDEBAR_TIME_COLLAPSED_KEY, normalized);
}

/**
 * 切换单个时间分段的折叠状态并持久化到 `ol_sidebar_time_collapsed_v1`。
 */
export function toggleCollapsedTimeBucket(
  bucket: TimeBucketKey,
  storage?: StorageLike | null,
): Set<TimeBucketKey> {
  const next = readCollapsedTimeBuckets(storage);
  if (next.has(bucket)) {
    next.delete(bucket);
  } else {
    next.add(bucket);
  }
  writeCollapsedTimeBuckets(next, storage);
  return next;
}
