/**
 * 真实工作区状态、目录树节点与依赖注入 IPC 端口类型定义。
 * 依赖边界：仅依赖 `core/ipc` 与 `core/storage` 类型，不依赖 React 或 `@tauri-apps/*`。
 */

import type { DirEntry, OpenDirectoryDialogOptions, TrashResult } from "../../core/ipc";
import type { StorageLike } from "../../core/storage";

export interface RecentWorkspaceItem {
  readonly path: string;
  readonly name: string;
  readonly lastOpenedAt: number;
}

export interface FileTreeNode {
  readonly name: string;
  readonly path: string;
  readonly isDir: boolean;
  readonly ignored: boolean;
  readonly depth: number;
  readonly expanded: boolean;
  readonly loading: boolean;
  readonly loaded: boolean;
  readonly error: string | null;
  readonly children: readonly FileTreeNode[];
}

export interface FsChangeEventPayload {
  readonly paths: readonly string[];
  readonly missing: readonly string[];
}

export interface WorkspaceState {
  readonly rootPath: string | null;
  readonly rootName: string | null;
  readonly tree: readonly FileTreeNode[];
  readonly recentWorkspaces: readonly RecentWorkspaceItem[];
  readonly selectedPath: string | null;
  readonly loading: boolean;
  readonly error: string | null;
  readonly watching: boolean;
}

export interface WorkspaceIpcPort {
  ensureAndRegisterWorkspaceRoot(args: { path: string }): Promise<string>;
  readDir(args: { path: string }): Promise<DirEntry[]>;
  createFile(args: { path: string }): Promise<void>;
  createDir(args: { path: string }): Promise<void>;
  renamePath(args: { from: string; to: string }): Promise<void>;
  trashPath(args: { path: string; WriteRoots?: string[] | null }): Promise<TrashResult>;
  deletePath(args: { path: string }): Promise<void>;
  fsWatch(args: { paths: string[] }): Promise<void>;
  fsUnwatch?(args: { paths: string[] }): Promise<void>;
  openDirectoryDialog(options?: OpenDirectoryDialogOptions): Promise<string | null>;
  listenFsChange(handler: (payload: FsChangeEventPayload) => void): Promise<() => void>;
}

export interface WorkspaceStoreOptions {
  readonly ipc?: WorkspaceIpcPort;
  readonly storage?: StorageLike | null;
  readonly maxRecentWorkspaces?: number;
  readonly now?: () => number;
  readonly onPathRenamed?: (fromPath: string, toPath: string) => void;
  readonly onPathDeleted?: (targetPath: string) => void;
}
