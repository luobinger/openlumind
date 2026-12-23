/**
 * 真实工作区与文件树状态机（纯 TS，脱离 React，`useSyncExternalStore` 兼容快照 + `DisposableStore`）。
 * - 打开目录必先调用 `ensure_and_register_workspace_root` 注册白名单根路径；
 * - 持久化最近打开项目（`ol_recent_workspaces_v1` / `ol_last_workspace_v1`）；
 * - 懒加载目录展开、文件增删改重命名（优先 `trash_path` 回收站）及 `fs-change` 外部变更监听。
 */

import {
  ipc,
  listenTauriEvent,
  openDirectoryDialog,
  type DirEntry,
} from "../../core/ipc";
import {
  readJson,
  readString,
  resolveBrowserStorage,
  writeJson,
  writeString,
  type StorageLike,
} from "../../core/storage";
import { DisposableStore, toDisposable, type Disposable } from "../../shared/disposable";
import type {
  FileTreeNode,
  FsChangeEventPayload,
  RecentWorkspaceItem,
  WorkspaceIpcPort,
  WorkspaceState,
  WorkspaceStoreOptions,
} from "./types";

export const RECENT_WORKSPACES_STORAGE_KEY = "ol_recent_workspaces_v1";
export const LAST_WORKSPACE_STORAGE_KEY = "ol_last_workspace_v1";
const DEFAULT_MAX_RECENT_WORKSPACES = 10;

const NOISY_DIR_NAMES = new Set([
  "node_modules",
  ".git",
  "target",
  "dist",
  "dist-next",
  "build",
  "out",
  ".next",
  "coverage",
  ".cache",
  ".venv",
  "__pycache__",
  "vendor",
  ".gradle",
  ".idea",
  ".vs",
  "Pods",
  "DerivedData",
]);

export function createDefaultWorkspaceIpcPort(): WorkspaceIpcPort {
  return {
    ensureAndRegisterWorkspaceRoot: (args) =>
      ipc.files.ensureAndRegisterWorkspaceRoot(args),
    readDir: (args) => ipc.files.readDir(args),
    createFile: (args) => ipc.files.createFile(args),
    createDir: (args) => ipc.files.createDir(args),
    renamePath: (args) => ipc.files.renamePath(args),
    trashPath: (args) => ipc.files.trashPath(args),
    deletePath: (args) => ipc.files.deletePath(args),
    fsWatch: (args) => ipc.watcher.fsWatch(args),
    fsUnwatch: (args) => ipc.watcher.fsUnwatch(args),
    openDirectoryDialog: (options) => openDirectoryDialog(options),
    listenFsChange: (handler) => listenTauriEvent<FsChangeEventPayload>("fs-change", handler),
  };
}

function toErrorMessage(err: unknown): string {
  if (err instanceof Error && err.message) {
    return err.message;
  }
  if (typeof err === "string" && err.trim()) {
    return err;
  }
  return "未知工作区错误";
}

function normalizePath(rawPath: string): string {
  const trimmed = rawPath.trim();
  if (trimmed === "/" || /^[a-zA-Z]:[\\/]?$/.test(trimmed)) {
    return trimmed;
  }
  return trimmed.replace(/[\\/]+$/, "");
}

function detectSeparator(path: string): "/" | "\\" {
  return path.includes("\\") && !path.includes("/") ? "\\" : "/";
}

export function baseName(targetPath: string): string {
  const normalized = normalizePath(targetPath);
  if (normalized === "/" || /^[a-zA-Z]:[\\/]?$/.test(normalized)) {
    return normalized;
  }
  const idx = Math.max(normalized.lastIndexOf("/"), normalized.lastIndexOf("\\"));
  return idx >= 0 ? normalized.slice(idx + 1) : normalized;
}

export function parentDir(targetPath: string): string {
  const normalized = normalizePath(targetPath);
  const idx = Math.max(normalized.lastIndexOf("/"), normalized.lastIndexOf("\\"));
  if (idx < 0) {
    return "";
  }
  if (idx === 0) {
    return "/";
  }
  return normalized.slice(0, idx);
}

export function joinPath(dirPath: string, childName: string): string {
  const sep = detectSeparator(dirPath);
  const base = normalizePath(dirPath);
  if (base === "/" || /^[a-zA-Z]:[\\/]?$/.test(base)) {
    return base.endsWith(sep) ? `${base}${childName}` : `${base}${sep}${childName}`;
  }
  return `${base}${sep}${childName}`;
}

function validateChildName(name: string): string {
  const trimmed = name.trim();
  if (!trimmed) {
    throw new Error("名称不能为空");
  }
  if (trimmed === "." || trimmed === "..") {
    throw new Error("名称不能为 . 或 ..");
  }
  if (trimmed.includes("/") || trimmed.includes("\\")) {
    throw new Error("名称不能包含路径分隔符");
  }
  return trimmed;
}

export function sortDirEntries(entries: readonly DirEntry[]): DirEntry[] {
  return [...entries].sort((a, b) => {
    if (a.is_dir !== b.is_dir) {
      return a.is_dir ? -1 : 1;
    }
    return a.name.localeCompare(b.name, undefined, { sensitivity: "base" });
  });
}

function toFileTreeNodes(
  entries: readonly DirEntry[],
  depth: number,
  previousChildren?: readonly FileTreeNode[],
): FileTreeNode[] {
  const prevByPath = new Map<string, FileTreeNode>();
  if (previousChildren) {
    for (const prev of previousChildren) {
      prevByPath.set(normalizePath(prev.path), prev);
    }
  }

  return sortDirEntries(entries).map((entry) => {
    const entryPath = normalizePath(entry.path);
    const prev = prevByPath.get(entryPath);
    const isNoisy = entry.ignored || (entry.is_dir && NOISY_DIR_NAMES.has(entry.name));
    if (prev && prev.isDir === entry.is_dir) {
      return {
        name: entry.name,
        path: entryPath,
        isDir: entry.is_dir,
        ignored: isNoisy,
        depth,
        expanded: prev.expanded,
        loading: false,
        loaded: prev.loaded,
        error: null,
        children: prev.children,
      };
    }
    return {
      name: entry.name,
      path: entryPath,
      isDir: entry.is_dir,
      ignored: isNoisy,
      depth,
      expanded: false,
      loading: false,
      loaded: false,
      error: null,
      children: [],
    };
  });
}

function findNode(nodes: readonly FileTreeNode[], targetPath: string): FileTreeNode | null {
  const normalized = normalizePath(targetPath);
  for (const node of nodes) {
    if (node.path === normalized) {
      return node;
    }
    if (node.isDir && node.children.length > 0) {
      const found = findNode(node.children, normalized);
      if (found) {
        return found;
      }
    }
  }
  return null;
}

function updateNode(
  nodes: readonly FileTreeNode[],
  targetPath: string,
  updater: (node: FileTreeNode) => FileTreeNode,
): readonly FileTreeNode[] {
  const normalized = normalizePath(targetPath);
  let changed = false;
  const next = nodes.map((node) => {
    if (node.path === normalized) {
      changed = true;
      return updater(node);
    }
    if (node.isDir && node.children.length > 0) {
      const nextChildren = updateNode(node.children, normalized, updater);
      if (nextChildren !== node.children) {
        changed = true;
        return { ...node, children: nextChildren };
      }
    }
    return node;
  });
  return changed ? next : nodes;
}

function collectExpandedDirPaths(nodes: readonly FileTreeNode[]): string[] {
  const result: string[] = [];
  for (const node of nodes) {
    if (node.isDir && node.expanded) {
      result.push(node.path);
      if (node.children.length > 0) {
        result.push(...collectExpandedDirPaths(node.children));
      }
    }
  }
  return result;
}

function parseRecentWorkspaces(raw: unknown): RecentWorkspaceItem[] {
  if (!Array.isArray(raw)) {
    return [];
  }
  const items: RecentWorkspaceItem[] = [];
  const seen = new Set<string>();
  for (const item of raw) {
    if (!item || typeof item !== "object") {
      continue;
    }
    const candidate = item as { path?: unknown; name?: unknown; lastOpenedAt?: unknown };
    if (typeof candidate.path !== "string" || !candidate.path.trim()) {
      continue;
    }
    const path = normalizePath(candidate.path);
    if (seen.has(path)) {
      continue;
    }
    seen.add(path);
    items.push({
      path,
      name:
        typeof candidate.name === "string" && candidate.name.trim()
          ? candidate.name.trim()
          : baseName(path),
      lastOpenedAt:
        typeof candidate.lastOpenedAt === "number" && Number.isFinite(candidate.lastOpenedAt)
          ? candidate.lastOpenedAt
          : 0,
    });
  }
  return items;
}

function isWithinRoot(targetPath: string, rootPath: string): boolean {
  const t = normalizePath(targetPath);
  const r = normalizePath(rootPath);
  if (t === r) {
    return true;
  }
  return t.startsWith(`${r}/`) || t.startsWith(`${r}\\`);
}

export class WorkspaceStore implements Disposable {
  private readonly ipc: WorkspaceIpcPort;
  private readonly storage: StorageLike | null;
  private readonly maxRecentWorkspaces: number;
  private readonly now: () => number;
  private readonly onPathRenamed?: (fromPath: string, toPath: string) => void;
  private readonly onPathDeleted?: (targetPath: string) => void;
  private readonly disposables = new DisposableStore();
  private readonly listeners = new Set<() => void>();
  private watcherDisposable: Disposable | null = null;
  private state: WorkspaceState;

  constructor(options: WorkspaceStoreOptions = {}) {
    this.ipc = options.ipc ?? createDefaultWorkspaceIpcPort();
    this.storage = resolveBrowserStorage(options.storage);
    this.maxRecentWorkspaces = options.maxRecentWorkspaces ?? DEFAULT_MAX_RECENT_WORKSPACES;
    this.now = options.now ?? (() => Date.now());
    this.onPathRenamed = options.onPathRenamed;
    this.onPathDeleted = options.onPathDeleted;

    const recent = parseRecentWorkspaces(
      readJson<unknown>(this.storage, RECENT_WORKSPACES_STORAGE_KEY, []),
    );

    this.state = {
      rootPath: null,
      rootName: null,
      tree: [],
      recentWorkspaces: recent,
      selectedPath: null,
      loading: false,
      error: null,
      watching: false,
    };
  }

  getSnapshot = (): WorkspaceState => this.state;

  subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  };

  private setState(patch: Partial<WorkspaceState>): void {
    this.state = { ...this.state, ...patch };
    for (const listener of this.listeners) {
      listener();
    }
  }

  private persistRecentWorkspace(rootPath: string): RecentWorkspaceItem[] {
    const normalized = normalizePath(rootPath);
    const nextItem: RecentWorkspaceItem = {
      path: normalized,
      name: baseName(normalized),
      lastOpenedAt: this.now(),
    };
    const filtered = this.state.recentWorkspaces.filter((item) => item.path !== normalized);
    const nextRecent = [nextItem, ...filtered].slice(0, this.maxRecentWorkspaces);
    writeJson(this.storage, RECENT_WORKSPACES_STORAGE_KEY, nextRecent);
    writeString(this.storage, LAST_WORKSPACE_STORAGE_KEY, normalized);
    return nextRecent;
  }

  private async ensureFsWatcher(rootPath: string): Promise<boolean> {
    if (!this.watcherDisposable && !this.disposables.isDisposed) {
      try {
        const unlisten = await this.ipc.listenFsChange((payload) => {
          void this.handleFsChange(payload);
        });
        this.watcherDisposable = this.disposables.add(toDisposable(unlisten));
      } catch {
        return false;
      }
    }

    try {
      await this.ipc.fsWatch({ paths: [rootPath] });
      return true;
    } catch {
      return false;
    }
  }

  async restoreLastWorkspace(): Promise<boolean> {
    const lastPath = readString(this.storage, LAST_WORKSPACE_STORAGE_KEY);
    if (!lastPath || !lastPath.trim()) {
      return false;
    }
    try {
      await this.openWorkspace(lastPath);
      return true;
    } catch {
      return false;
    }
  }

  async pickAndOpenWorkspace(): Promise<string | null> {
    try {
      const selected = await this.ipc.openDirectoryDialog({
        title: "打开工作区文件夹",
        defaultPath: this.state.rootPath ?? undefined,
      });
      if (!selected) {
        return null;
      }
      await this.openWorkspace(selected);
      return this.state.rootPath;
    } catch (err) {
      const message = toErrorMessage(err);
      this.setState({ error: message });
      throw err;
    }
  }

  async openWorkspace(rawPath: string): Promise<void> {
    const requestedPath = normalizePath(rawPath);
    if (!requestedPath) {
      const err = new Error("工作区路径不能为空");
      this.setState({ error: err.message });
      throw err;
    }

    this.setState({ loading: true, error: null });

    try {
      // 必须先登记白名单根路径，否则后续 read_dir / Git / LSP 会拒绝访问
      const registeredRaw = await this.ipc.ensureAndRegisterWorkspaceRoot({ path: requestedPath });
      const rootPath = normalizePath(registeredRaw || requestedPath);
      const entries = await this.ipc.readDir({ path: rootPath });
      const tree = toFileTreeNodes(entries, 0);
      const recentWorkspaces = this.persistRecentWorkspace(rootPath);
      const watching = await this.ensureFsWatcher(rootPath);

      this.setState({
        rootPath,
        rootName: baseName(rootPath),
        tree,
        recentWorkspaces,
        selectedPath: null,
        loading: false,
        error: null,
        watching,
      });
    } catch (err) {
      const message = toErrorMessage(err);
      this.setState({
        loading: false,
        error: message,
      });
      throw err;
    }
  }

  async toggleDir(rawDirPath: string): Promise<void> {
    const dirPath = normalizePath(rawDirPath);
    const node = findNode(this.state.tree, dirPath);
    if (!node || !node.isDir) {
      return;
    }

    if (node.expanded) {
      this.setState({
        tree: updateNode(this.state.tree, dirPath, (item) => ({
          ...item,
          expanded: false,
        })),
      });
      return;
    }

    if (node.loaded) {
      this.setState({
        tree: updateNode(this.state.tree, dirPath, (item) => ({
          ...item,
          expanded: true,
          error: null,
        })),
      });
      return;
    }

    this.setState({
      error: null,
      tree: updateNode(this.state.tree, dirPath, (item) => ({
        ...item,
        loading: true,
        error: null,
      })),
    });

    try {
      const entries = await this.ipc.readDir({ path: dirPath });
      const children = toFileTreeNodes(entries, node.depth + 1);
      this.setState({
        tree: updateNode(this.state.tree, dirPath, (item) => ({
          ...item,
          expanded: true,
          loading: false,
          loaded: true,
          error: null,
          children,
        })),
      });
    } catch (err) {
      const message = toErrorMessage(err);
      this.setState({
        error: message,
        tree: updateNode(this.state.tree, dirPath, (item) => ({
          ...item,
          loading: false,
          error: message,
        })),
      });
      throw err;
    }
  }

  async refreshDir(rawDirPath?: string): Promise<void> {
    const rootPath = this.state.rootPath;
    if (!rootPath) {
      return;
    }

    const targetDir = rawDirPath ? normalizePath(rawDirPath) : rootPath;

    if (targetDir === rootPath) {
      try {
        const expandedDirs = collectExpandedDirPaths(this.state.tree);
        const rootEntries = await this.ipc.readDir({ path: rootPath });
        let nextTree: readonly FileTreeNode[] = toFileTreeNodes(rootEntries, 0, this.state.tree);

        for (const expandedDir of expandedDirs) {
          const dirNode = findNode(nextTree, expandedDir);
          if (!dirNode || !dirNode.isDir) {
            continue;
          }
          try {
            const subEntries = await this.ipc.readDir({ path: expandedDir });
            const nextChildren = toFileTreeNodes(subEntries, dirNode.depth + 1, dirNode.children);
            nextTree = updateNode(nextTree, expandedDir, (item) => ({
              ...item,
              expanded: true,
              loaded: true,
              loading: false,
              error: null,
              children: nextChildren,
            }));
          } catch (subErr) {
            const msg = toErrorMessage(subErr);
            nextTree = updateNode(nextTree, expandedDir, (item) => ({
              ...item,
              loading: false,
              error: msg,
            }));
          }
        }

        this.setState({ tree: nextTree, error: null });
      } catch (err) {
        const message = toErrorMessage(err);
        this.setState({ error: message });
        throw err;
      }
      return;
    }

    const targetNode = findNode(this.state.tree, targetDir);
    if (!targetNode || !targetNode.isDir) {
      return;
    }

    try {
      const entries = await this.ipc.readDir({ path: targetDir });
      const nextChildren = toFileTreeNodes(entries, targetNode.depth + 1, targetNode.children);
      this.setState({
        error: null,
        tree: updateNode(this.state.tree, targetDir, (item) => ({
          ...item,
          expanded: true,
          loaded: true,
          loading: false,
          error: null,
          children: nextChildren,
        })),
      });
    } catch (err) {
      const message = toErrorMessage(err);
      this.setState({ error: message });
      throw err;
    }
  }

  async createFile(rawParentDir: string, rawName: string): Promise<string> {
    const parent = normalizePath(rawParentDir);
    const name = validateChildName(rawName);
    const targetPath = joinPath(parent, name);

    try {
      await this.ipc.createFile({ path: targetPath });
      await this.refreshDir(parent);
      this.setState({ selectedPath: targetPath, error: null });
      return targetPath;
    } catch (err) {
      const message = toErrorMessage(err);
      this.setState({ error: message });
      throw err;
    }
  }

  async createDir(rawParentDir: string, rawName: string): Promise<string> {
    const parent = normalizePath(rawParentDir);
    const name = validateChildName(rawName);
    const targetPath = joinPath(parent, name);

    try {
      await this.ipc.createDir({ path: targetPath });
      await this.refreshDir(parent);
      this.setState({ selectedPath: targetPath, error: null });
      return targetPath;
    } catch (err) {
      const message = toErrorMessage(err);
      this.setState({ error: message });
      throw err;
    }
  }

  async renamePath(rawFromPath: string, rawNewName: string): Promise<string> {
    const fromPath = normalizePath(rawFromPath);
    const newName = validateChildName(rawNewName);
    const parent = parentDir(fromPath);
    const toPath = parent ? joinPath(parent, newName) : newName;

    try {
      await this.ipc.renamePath({ from: fromPath, to: toPath });
      if (parent) {
        await this.refreshDir(parent);
      } else {
        await this.refreshDir();
      }
      const nextSelected = this.state.selectedPath === fromPath ? toPath : this.state.selectedPath;
      this.setState({ selectedPath: nextSelected, error: null });
      try {
        this.onPathRenamed?.(fromPath, toPath);
      } catch {
        // 联动回调异常不影响工作区主状态。
      }
      return toPath;
    } catch (err) {
      const message = toErrorMessage(err);
      this.setState({ error: message });
      throw err;
    }
  }

  async deletePath(rawTargetPath: string): Promise<void> {
    const targetPath = normalizePath(rawTargetPath);
    const parent = parentDir(targetPath);

    try {
      const result = await this.ipc.trashPath({
        path: targetPath,
        WriteRoots: this.state.rootPath ? [this.state.rootPath] : null,
      });
      if (!result.gone) {
        throw new Error(`移入回收站失败：${targetPath}`);
      }
      if (parent) {
        await this.refreshDir(parent);
      } else {
        await this.refreshDir();
      }
      const nextSelected = this.state.selectedPath === targetPath ? null : this.state.selectedPath;
      this.setState({ selectedPath: nextSelected, error: null });
      try {
        this.onPathDeleted?.(targetPath);
      } catch {
        // 联动回调异常不影响工作区主状态。
      }
    } catch (err) {
      const message = toErrorMessage(err);
      this.setState({ error: message });
      throw err;
    }
  }

  async handleFsChange(payload: FsChangeEventPayload): Promise<void> {
    const rootPath = this.state.rootPath;
    if (!rootPath) {
      return;
    }

    const allChanged = [...payload.paths, ...payload.missing]
      .map(normalizePath)
      .filter((p) => isWithinRoot(p, rootPath));

    if (allChanged.length === 0) {
      return;
    }

    const affectedParents = new Set<string>();
    for (const p of allChanged) {
      if (p === rootPath) {
        affectedParents.add(rootPath);
      } else {
        affectedParents.add(parentDir(p) || rootPath);
      }
    }

    if (affectedParents.has(rootPath)) {
      await this.refreshDir(rootPath).catch(() => {});
      return;
    }

    for (const dir of affectedParents) {
      const node = findNode(this.state.tree, dir);
      if (node && node.isDir && node.expanded) {
        await this.refreshDir(dir).catch(() => {});
      }
    }
  }

  selectPath(targetPath: string | null): void {
    this.setState({ selectedPath: targetPath ? normalizePath(targetPath) : null });
  }

  clearError(): void {
    this.setState({ error: null });
  }

  dispose(): void {
    this.disposables.dispose();
    this.listeners.clear();
  }
}

export function createWorkspaceStore(options?: WorkspaceStoreOptions): WorkspaceStore {
  return new WorkspaceStore(options);
}
