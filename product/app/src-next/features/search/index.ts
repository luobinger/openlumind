/**
 * `features/search` 公共导出入口。
 */

export {
  buildBackendSearchParams,
  compileGlobPatterns,
  createDefaultSearchIpcPort,
  createSearchStore,
  fuzzyScorePath,
  matchesGlobFilter,
  rankQuickOpenFiles,
  type SearchStore,
} from "./searchStore";

export { SearchPanel, type SearchPanelProps } from "./SearchPanel";
export { QuickOpenDialog, type QuickOpenDialogProps } from "./QuickOpenDialog";

export type {
  QuickOpenFileItem,
  RankedQuickOpenItem,
  ReplaceSummary,
  SearchIpcPort,
  SearchMatchMode,
  SearchResultFile,
  SearchState,
  SearchStoreOptions,
} from "./types";
