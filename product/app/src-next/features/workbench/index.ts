/**
 * features/workbench 薄聚合导出入口。
 */

export {
  DEFAULT_WORKBENCH_MODES,
  registerDefaultModes,
  type DefaultModeContribution,
} from "./defaultModes";
export { ReadingShowcase, type ReadingShowcaseProps } from "./ReadingShowcase";
export {
  WorkbenchCanvas,
  formatStatusLanguage,
  type EditorStatusInfo,
  type IdeCenterTab,
  type IdeLeftTab,
  type IdeRightTab,
  type RecentWorkspaceEntry,
  type WorkbenchCanvasProps,
} from "./WorkbenchCanvas";
