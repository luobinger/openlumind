/**
 * Git 与 Worktree 状态管理存储（纯 TS，脱离 React）。
 * 兼容 `useSyncExternalStore`，通过 `GitIpcPort` 依赖注入对接 `core/ipc` `git` 域。
 * 依赖边界：仅依赖 `core/ipc` 与 `shared/disposable`；禁止依赖 React 或其他 `features/*`。
 */

import { ipc } from "../../core/ipc";
import type { GitFile, GitIncoming, GitStatus } from "../../core/ipc";
import { DisposableStore, type Disposable } from "../../shared/disposable";

export interface GitIpcPort {
  status(args: { root: string }): Promise<GitStatus>;
  diff(args: { root: string; rel?: string | null; staged?: boolean | null }): Promise<string>;
  stage(args: { root: string; rel: string }): Promise<void>;
  unstage(args: { root: string; rel: string }): Promise<void>;
  commit(args: { root: string; message: string }): Promise<string>;
  worktreeList(args: { root: string }): Promise<string>;
  worktreeRemove(args: { root: string; path: string }): Promise<string>;
  fetchIncoming?(args: { root: string }): Promise<GitIncoming>;
  worktreeStale?(args: { root: string }): Promise<string[]>;
}

export interface GitWorktreeEntry {
  readonly path: string;
  readonly head: string;
  readonly branch: string;
  readonly detached: boolean;
  readonly bare: boolean;
  readonly locked: boolean;
  readonly prunable: boolean;
  readonly stale: boolean;
}

export interface GitSelectedDiff {
  readonly rel: string;
  readonly staged: boolean;
}

export interface GitStoreState {
  readonly root: string;
  readonly isRepo: boolean;
  readonly branch: string;
  readonly upstream: string;
  readonly ahead: number;
  readonly behind: number;
  readonly staged: readonly GitFile[];
  readonly unstaged: readonly GitFile[];
  readonly untracked: readonly GitFile[];
  readonly selectedDiff: GitSelectedDiff | null;
  readonly diffText: string;
  readonly diffLoading: boolean;
  readonly worktrees: readonly GitWorktreeEntry[];
  readonly staleWorktrees: readonly string[];
  readonly loading: boolean;
  readonly committing: boolean;
  readonly error: string | null;
  readonly lastCommitSummary: string | null;
}

export function createDefaultGitIpcPort(): GitIpcPort {
  return {
    status: (args) => ipc.git.status(args),
    diff: (args) => ipc.git.diff(args),
    stage: (args) => ipc.git.stage(args),
    unstage: (args) => ipc.git.unstage(args),
    commit: (args) => ipc.git.commit(args),
    worktreeList: (args) => ipc.git.worktreeList(args),
    worktreeRemove: (args) => ipc.git.worktreeRemove(args),
    fetchIncoming: (args) => ipc.git.fetchIncoming(args),
    worktreeStale: (args) => ipc.git.worktreeStale(args),
  };
}

export function classifyGitFiles(files: readonly GitFile[]): {
  staged: GitFile[];
  unstaged: GitFile[];
  untracked: GitFile[];
} {
  const staged: GitFile[] = [];
  const unstaged: GitFile[] = [];
  const untracked: GitFile[] = [];

  for (const file of files) {
    if (file.staged) {
      staged.push(file);
      continue;
    }
    const code = (file.code ?? "").trim();
    const label = (file.label ?? "").trim().toLowerCase();
    if (code === "??" || code === "?" || label === "untracked") {
      untracked.push(file);
    } else {
      unstaged.push(file);
    }
  }

  return { staged, unstaged, untracked };
}

export function parseWorktreePorcelain(
  raw: string,
  stalePaths: readonly string[] = [],
): GitWorktreeEntry[] {
  if (!raw || !raw.trim()) {
    return [];
  }

  const staleSet = new Set(stalePaths.map((p) => p.trim()).filter(Boolean));
  const blocks = raw.trim().split(/\r?\n\r?\n+/);
  const entries: GitWorktreeEntry[] = [];

  for (const block of blocks) {
    const lines = block.split(/\r?\n/).map((line) => line.trim()).filter(Boolean);
    let path = "";
    let head = "";
    let branch = "";
    let detached = false;
    let bare = false;
    let locked = false;
    let prunable = false;

    for (const line of lines) {
      if (line.startsWith("worktree ")) {
        path = line.slice("worktree ".length).trim();
      } else if (line.startsWith("HEAD ")) {
        head = line.slice("HEAD ".length).trim();
      } else if (line.startsWith("branch ")) {
        const ref = line.slice("branch ".length).trim();
        branch = ref.startsWith("refs/heads/") ? ref.slice("refs/heads/".length) : ref;
      } else if (line === "detached") {
        detached = true;
      } else if (line === "bare") {
        bare = true;
      } else if (line === "locked" || line.startsWith("locked ")) {
        locked = true;
      } else if (line === "prunable" || line.startsWith("prunable ")) {
        prunable = true;
      }
    }

    if (!path) {
      continue;
    }

    const leafName = path.split(/[\\/]/).filter(Boolean).pop() ?? "";
    const stale = prunable || staleSet.has(path) || (leafName !== "" && staleSet.has(leafName));

    entries.push({
      path,
      head,
      branch: branch || (detached ? "detached HEAD" : bare ? "bare" : ""),
      detached,
      bare,
      locked,
      prunable,
      stale,
    });
  }

  return entries;
}

function toErrorMessage(err: unknown): string {
  if (err instanceof Error && err.message) {
    return err.message;
  }
  if (typeof err === "string" && err.trim()) {
    return err;
  }
  return "Git 操作失败";
}

function createInitialState(root: string): GitStoreState {
  return {
    root,
    isRepo: false,
    branch: "",
    upstream: "",
    ahead: 0,
    behind: 0,
    staged: [],
    unstaged: [],
    untracked: [],
    selectedDiff: null,
    diffText: "",
    diffLoading: false,
    worktrees: [],
    staleWorktrees: [],
    loading: false,
    committing: false,
    error: null,
    lastCommitSummary: null,
  };
}

export class GitStore implements Disposable {
  private readonly disposables = new DisposableStore();
  private readonly listeners = new Set<() => void>();
  private state: GitStoreState;
  private disposed = false;

  constructor(
    private readonly port: GitIpcPort = createDefaultGitIpcPort(),
    initialRoot = "",
  ) {
    this.state = createInitialState(initialRoot);
  }

  readonly subscribe = (listener: () => void): (() => void) => {
    if (this.disposed) {
      return () => {};
    }
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  };

  readonly getSnapshot = (): GitStoreState => {
    return this.state;
  };

  setRoot(root: string): void {
    const trimmed = root.trim();
    if (trimmed === this.state.root) {
      return;
    }
    this.patchState({
      ...createInitialState(trimmed),
    });
  }

  async refresh(): Promise<void> {
    const root = this.state.root;
    if (!root) {
      this.patchState({ error: "未指定仓库根目录", loading: false });
      return;
    }

    this.patchState({ loading: true, error: null });
    try {
      const status = await this.port.status({ root });
      const grouped = classifyGitFiles(status.files ?? []);

      let upstream = "";
      let ahead = 0;
      let behind = 0;
      if (status.is_repo && this.port.fetchIncoming) {
        try {
          const incoming = await this.port.fetchIncoming({ root });
          upstream = incoming.upstream ?? "";
          ahead = Number.isFinite(incoming.ahead) ? incoming.ahead : 0;
          behind = Number.isFinite(incoming.behind) ? incoming.behind : 0;
        } catch {
          // 离线或无 upstream 时静默回退 0/0，不阻断主状态
        }
      }

      this.patchState({
        isRepo: Boolean(status.is_repo),
        branch: status.branch ?? "",
        upstream,
        ahead,
        behind,
        staged: grouped.staged,
        unstaged: grouped.unstaged,
        untracked: grouped.untracked,
        loading: false,
      });
    } catch (err) {
      this.patchState({
        loading: false,
        error: toErrorMessage(err),
      });
    }
  }

  async stageFile(rel: string): Promise<void> {
    const root = this.state.root;
    const trimmed = rel.trim();
    if (!root || !trimmed) {
      return;
    }
    this.patchState({ error: null });
    try {
      await this.port.stage({ root, rel: trimmed });
      await this.refresh();
    } catch (err) {
      this.patchState({ error: toErrorMessage(err) });
    }
  }

  async unstageFile(rel: string): Promise<void> {
    const root = this.state.root;
    const trimmed = rel.trim();
    if (!root || !trimmed) {
      return;
    }
    this.patchState({ error: null });
    try {
      await this.port.unstage({ root, rel: trimmed });
      await this.refresh();
    } catch (err) {
      this.patchState({ error: toErrorMessage(err) });
    }
  }

  async selectDiff(rel: string, staged: boolean): Promise<void> {
    const root = this.state.root;
    const trimmed = rel.trim();
    if (!root || !trimmed) {
      return;
    }
    this.patchState({
      selectedDiff: { rel: trimmed, staged },
      diffLoading: true,
      error: null,
    });
    try {
      const diffText = await this.port.diff({ root, rel: trimmed, staged });
      this.patchState({
        diffText: diffText ?? "",
        diffLoading: false,
      });
    } catch (err) {
      this.patchState({
        diffText: "",
        diffLoading: false,
        error: toErrorMessage(err),
      });
    }
  }

  async commit(message: string): Promise<string> {
    const root = this.state.root;
    const trimmed = message.trim();
    if (!trimmed) {
      const errMsg = "提交说明不能为空";
      this.patchState({ error: errMsg });
      throw new Error(errMsg);
    }
    if (!root) {
      const errMsg = "未指定仓库根目录";
      this.patchState({ error: errMsg });
      throw new Error(errMsg);
    }

    this.patchState({ committing: true, error: null });
    try {
      const summary = await this.port.commit({ root, message: trimmed });
      this.patchState({
        committing: false,
        lastCommitSummary: summary,
        selectedDiff: null,
        diffText: "",
      });
      await this.refresh();
      return summary;
    } catch (err) {
      const errMsg = toErrorMessage(err);
      this.patchState({ committing: false, error: errMsg });
      throw err instanceof Error ? err : new Error(errMsg);
    }
  }

  async refreshWorktrees(): Promise<void> {
    const root = this.state.root;
    if (!root) {
      this.patchState({ error: "未指定仓库根目录" });
      return;
    }
    this.patchState({ error: null });
    try {
      const [rawList, staleList] = await Promise.all([
        this.port.worktreeList({ root }),
        this.port.worktreeStale ? this.port.worktreeStale({ root }).catch(() => []) : Promise.resolve([]),
      ]);
      const worktrees = parseWorktreePorcelain(rawList, staleList);
      this.patchState({
        worktrees,
        staleWorktrees: staleList,
      });
    } catch (err) {
      this.patchState({ error: toErrorMessage(err) });
    }
  }

  async removeWorktree(path: string): Promise<string> {
    const root = this.state.root;
    const trimmed = path.trim();
    if (!root || !trimmed) {
      const errMsg = "Worktree 路径不能为空";
      this.patchState({ error: errMsg });
      throw new Error(errMsg);
    }
    this.patchState({ error: null });
    try {
      // 仅移除本地 worktree，绝不自动强推或触碰远端分支
      const result = await this.port.worktreeRemove({ root, path: trimmed });
      await this.refreshWorktrees();
      return result;
    } catch (err) {
      const errMsg = toErrorMessage(err);
      this.patchState({ error: errMsg });
      throw err instanceof Error ? err : new Error(errMsg);
    }
  }

  dispose(): void {
    if (this.disposed) {
      return;
    }
    this.disposed = true;
    this.listeners.clear();
    this.disposables.dispose();
  }

  private patchState(patch: Partial<GitStoreState>): void {
    if (this.disposed) {
      return;
    }
    this.state = { ...this.state, ...patch };
    for (const listener of this.listeners) {
      listener();
    }
  }
}

export function createGitStore(port?: GitIpcPort, initialRoot = ""): GitStore {
  return new GitStore(port, initialRoot);
}
