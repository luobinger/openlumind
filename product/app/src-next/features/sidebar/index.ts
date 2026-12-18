/**
 * features/sidebar 薄聚合导出入口。
 */

export { Sidebar, type SidebarProps } from "./Sidebar";
export {
  TIME_BUCKET_LABELS,
  TIME_BUCKET_ORDER,
  classifySessionAge,
  groupSessionsByTime,
  readCollapsedTimeBuckets,
  resolveSessionBucket,
  toggleCollapsedTimeBucket,
  writeCollapsedTimeBuckets,
  type SidebarLocale,
  type SidebarSessionItem,
  type TimeBucketKey,
  type TimeGroup,
} from "./timeGrouping";
