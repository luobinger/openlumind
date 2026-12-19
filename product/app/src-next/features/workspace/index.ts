/**
 * features/workspace 对外聚合导出入口。
 */

export { FileTreePanel, type FileTreePanelProps } from "./FileTreePanel";
export {
  LAST_WORKSPACE_STORAGE_KEY,
  RECENT_WORKSPACES_STORAGE_KEY,
  WorkspaceStore,
  baseName,
  createDefaultWorkspaceIpcPort,
  createWorkspaceStore,
  joinPath,
  parentDir,
  sortDirEntries,
} from "./workspaceStore";
export type {
  FileTreeNode,
  FsChangeEventPayload,
  RecentWorkspaceItem,
  WorkspaceIpcPort,
  WorkspaceState,
  WorkspaceStoreOptions,
} from "./types";
