/**
 * Git 与 Worktree 状态管理存储（纯 TS，脱离 React）。
 * 兼容 `useSyncExternalStore`，通过 `GitIpcPort` 依赖注入对接 `core/ipc` `git` 域。
 * 依赖边界：仅依赖 `core/ipc` 与 `shared/disposable`；禁止依赖 React 或其他 `features/*`。
 */

import { ipc } from "../../core/ipc";
import type { GitBranches, GitFile, GitIncoming, GitLogEntry, GitStatus } from "../../core/ipc";
import { DisposableStore, type Disposable } from "../../shared/disposable";

export interface GitIpcPort {
  status(args: { root: string }): Promise<GitStatus>;
  diff(args: { root: string; rel?: string | null; staged?: boolean | null }): Promise<string>;
  stage(args: { root: string; rel: string }): Promise<void>;
  unstage(args: { root: string; rel: string }): Promise<void>;
  stageAll?(args: { root: string }): Promise<void>;
  unstageAll?(args: { root: string }): Promise<void>;
  commit(args: { root: string; message: string }): Promise<string>;
  branches?(args: { root: string }): Promise<GitBranches>;
  checkout?(args: { root: string; branch: string; create: boolean }): Promise<void>;
  pull?(args: { root: string }): Promise<string>;
  push?(args: { root: string }): Promise<string>;
  log?(args: { root: string; count?: number | null; all?: boolean | null }): Promise<GitLogEntry[]>;
  fileHead?(args: { root: string; rel: string }): Promise<string>;
  writeTextFile?(args: { path: string; content: string }): Promise<void>;
  trashPath?(args: { path: string }): Promise<unknown>;
  worktreeList(args: { root: string }): Promise<string>;
  worktreeAdd?(args: { root: string; name: string }): Promise<string>;
  worktreeRemove(args: { root: string; path: string }): Promise<string>;
  fetchIncoming?(args: { root: string }): Promise<GitIncoming>;
  worktreeStale?(args: { root: string }): Promise<string[]>;
}

export interface GitDiscardTarget {
  readonly rel: string;
  readonly path?: string;
  readonly code?: string;
  readonly label?: string;
  readonly staged?: boolean;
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
  readonly branches: readonly string[];
  readonly upstream: string;
  readonly ahead: number;
  readonly behind: number;
  readonly staged: readonly GitFile[];
  readonly unstaged: readonly GitFile[];
  readonly untracked: readonly GitFile[];
  readonly selectedDiff: GitSelectedDiff | null;
  readonly diffText: string;
  readonly diffLoading: boolean;
  readonly commits: readonly GitLogEntry[];
  readonly commitsLoading: boolean;
  readonly worktrees: readonly GitWorktreeEntry[];
  readonly staleWorktrees: readonly string[];
  readonly loading: boolean;
  readonly syncing: boolean;
  readonly committing: boolean;
  readonly error: string | null;
  readonly actionMessage: string | null;
  readonly lastCommitSummary: string | null;
}

export function createDefaultGitIpcPort(): GitIpcPort {
  return {
    status: (args) => ipc.git.status(args),
    diff: (args) => ipc.git.diff(args),
    stage: (args) => ipc.git.stage(args),
    unstage: (args) => ipc.git.unstage(args),
    stageAll: (args) => ipc.git.stageAll(args),
    unstageAll: (args) => ipc.git.unstageAll(args),
    commit: (args) => ipc.git.commit(args),
    branches: (args) => ipc.git.branches(args),
    checkout: (args) => ipc.git.checkout(args),
    pull: (args) => ipc.git.pull(args),
    push: (args) => ipc.git.push(args),
    log: (args) => ipc.git.log(args),
    fileHead: (args) => ipc.git.fileHead(args),
    writeTextFile: (args) => ipc.files.writeTextFile(args),
    trashPath: (args) => ipc.files.trashPath(args),
    worktreeList: (args) => ipc.git.worktreeList(args),
    worktreeAdd: (args) => ipc.git.worktreeAdd(args),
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

function joinRepoPath(root: string, rel: string): string {
  const cleanRoot = root.replace(/[\\/]+$/, "");
  const cleanRel = rel.replace(/^[\\/]+/, "");
  return `${cleanRoot}/${cleanRel}`;
}

function isUntrackedFile(file: Pick<GitDiscardTarget, "code" | "label">): boolean {
  const code = (file.code ?? "").trim();
  const label = (file.label ?? "").trim().toLowerCase();
  return code === "??" || code === "?" || label === "untracked";
}

function createInitialState(root: string): GitStoreState {
  return {
    root,
    isRepo: false,
    branch: "",
    branches: [],
    upstream: "",
    ahead: 0,
    behind: 0,
    staged: [],
    unstaged: [],
    untracked: [],
    selectedDiff: null,
    diffText: "",
    diffLoading: false,
    commits: [],
    commitsLoading: false,
    worktrees: [],
    staleWorktrees: [],
    loading: false,
    syncing: false,
    committing: false,
    error: null,
    actionMessage: null,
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
      let branches: readonly string[] = this.state.branches;
      let currentBranch = status.branch ?? "";

      if (status.is_repo) {
        const [incomingRes, branchesRes] = await Promise.allSettled([
          this.port.fetchIncoming ? this.port.fetchIncoming({ root }) : Promise.resolve(null),
          this.port.branches ? this.port.branches({ root }) : Promise.resolve(null),
        ]);
        if (incomingRes.status === "fulfilled" && incomingRes.value) {
          upstream = incomingRes.value.upstream ?? "";
          ahead = Number.isFinite(incomingRes.value.ahead) ? incomingRes.value.ahead : 0;
          behind = Number.isFinite(incomingRes.value.behind) ? incomingRes.value.behind : 0;
        }
        if (branchesRes.status === "fulfilled" && branchesRes.value) {
          branches = Object.freeze([...(branchesRes.value.branches ?? [])]);
          if (branchesRes.value.current) {
            currentBranch = branchesRes.value.current;
          }
        }
      } else {
        branches = [];
      }

      this.patchState({
        isRepo: Boolean(status.is_repo),
        branch: currentBranch,
        branches,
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

  async stageAll(): Promise<void> {
    const root = this.state.root;
    if (!root) {
      this.patchState({ error: "未指定仓库根目录" });
      return;
    }
    if (!this.port.stageAll) {
      this.patchState({ error: "当前环境不支持全部暂存 (git_stage_all)" });
      return;
    }
    this.patchState({ error: null, actionMessage: null });
    try {
      await this.port.stageAll({ root });
      await this.refresh();
    } catch (err) {
      this.patchState({ error: toErrorMessage(err) });
    }
  }

  async unstageAll(): Promise<void> {
    const root = this.state.root;
    if (!root) {
      this.patchState({ error: "未指定仓库根目录" });
      return;
    }
    if (!this.port.unstageAll) {
      this.patchState({ error: "当前环境不支持全部取消暂存 (git_unstage_all)" });
      return;
    }
    this.patchState({ error: null, actionMessage: null });
    try {
      await this.port.unstageAll({ root });
      await this.refresh();
    } catch (err) {
      this.patchState({ error: toErrorMessage(err) });
    }
  }

  async discardFile(target: GitDiscardTarget): Promise<void> {
    const root = this.state.root;
    const rel = target.rel.trim();
    if (!root || !rel) {
      const errMsg = "文件路径不能为空";
      this.patchState({ error: errMsg });
      throw new Error(errMsg);
    }
    if (target.staged) {
      const errMsg = "已暂存文件请先取消暂存后再丢弃修改";
      this.patchState({ error: errMsg });
      throw new Error(errMsg);
    }

    const absPath = target.path?.trim() || joinRepoPath(root, rel);
    this.patchState({ error: null, actionMessage: null });
    try {
      if (isUntrackedFile(target)) {
        if (!this.port.trashPath) {
          throw new Error("当前环境不支持移入废纸篓 (trash_path)");
        }
        await this.port.trashPath({ path: absPath });
        this.patchState({ actionMessage: `已将未跟踪文件移至废纸篓：${rel}` });
      } else {
        const code = (target.code ?? "").trim().toUpperCase();
        if (code.startsWith("A")) {
          throw new Error("新增文件无 HEAD 版本，请先取消暂存或手动删除");
        }
        if (!this.port.fileHead || !this.port.writeTextFile) {
          throw new Error("当前环境不支持从 HEAD 恢复文件 (git_file_head / write_text_file)");
        }
        const headContent = await this.port.fileHead({ root, rel });
        await this.port.writeTextFile({ path: absPath, content: headContent });
        this.patchState({ actionMessage: `已丢弃未暂存修改并恢复为 HEAD：${rel}` });
      }

      if (this.state.selectedDiff?.rel === rel && !this.state.selectedDiff.staged) {
        this.patchState({ selectedDiff: null, diffText: "" });
      }
      await this.refresh();
    } catch (err) {
      const errMsg = toErrorMessage(err);
      this.patchState({ error: errMsg });
      throw err instanceof Error ? err : new Error(errMsg);
    }
  }

  async refreshBranches(): Promise<void> {
    const root = this.state.root;
    if (!root) {
      this.patchState({ error: "未指定仓库根目录" });
      return;
    }
    if (!this.port.branches) {
      this.patchState({ error: "当前环境不支持分支列表 (git_branches)" });
      return;
    }
    try {
      const res = await this.port.branches({ root });
      this.patchState({
        branch: res.current || this.state.branch,
        branches: Object.freeze([...(res.branches ?? [])]),
      });
    } catch (err) {
      this.patchState({ error: toErrorMessage(err) });
    }
  }

  async checkoutBranch(branch: string, create = false): Promise<void> {
    const root = this.state.root;
    const trimmed = branch.trim();
    if (!root) {
      const errMsg = "未指定仓库根目录";
      this.patchState({ error: errMsg });
      throw new Error(errMsg);
    }
    if (!trimmed) {
      const errMsg = "分支名称不能为空";
      this.patchState({ error: errMsg });
      throw new Error(errMsg);
    }
    if (!this.port.checkout) {
      const errMsg = "当前环境不支持切换/新建分支 (git_checkout)";
      this.patchState({ error: errMsg });
      throw new Error(errMsg);
    }

    this.patchState({ syncing: true, error: null, actionMessage: null });
    try {
      await this.port.checkout({ root, branch: trimmed, create });
      this.patchState({
        syncing: false,
        selectedDiff: null,
        diffText: "",
        actionMessage: create ? `已创建并切换至分支 ${trimmed}` : `已切换至分支 ${trimmed}`,
      });
      await this.refresh();
      if (this.state.commits.length > 0 && this.port.log) {
        await this.refreshCommits();
      }
    } catch (err) {
      const errMsg = toErrorMessage(err);
      this.patchState({ syncing: false, error: errMsg });
      throw err instanceof Error ? err : new Error(errMsg);
    }
  }

  async pull(): Promise<string> {
    const root = this.state.root;
    if (!root) {
      const errMsg = "未指定仓库根目录";
      this.patchState({ error: errMsg });
      throw new Error(errMsg);
    }
    if (!this.port.pull) {
      const errMsg = "当前环境不支持拉取 (git_pull)";
      this.patchState({ error: errMsg });
      throw new Error(errMsg);
    }

    this.patchState({ syncing: true, error: null, actionMessage: null });
    try {
      const result = await this.port.pull({ root });
      const summary = (result || "Already up to date.").trim();
      this.patchState({ syncing: false, actionMessage: summary });
      await this.refresh();
      if (this.state.commits.length > 0 && this.port.log) {
        await this.refreshCommits();
      }
      return summary;
    } catch (err) {
      const errMsg = toErrorMessage(err);
      this.patchState({ syncing: false, error: errMsg });
      throw err instanceof Error ? err : new Error(errMsg);
    }
  }

  async push(): Promise<string> {
    const root = this.state.root;
    if (!root) {
      const errMsg = "未指定仓库根目录";
      this.patchState({ error: errMsg });
      throw new Error(errMsg);
    }
    if (!this.port.push) {
      const errMsg = "当前环境不支持推送 (git_push)";
      this.patchState({ error: errMsg });
      throw new Error(errMsg);
    }

    this.patchState({ syncing: true, error: null, actionMessage: null });
    try {
      const result = await this.port.push({ root });
      const summary = (result || "推送完成").trim();
      this.patchState({ syncing: false, actionMessage: summary });
      await this.refresh();
      return summary;
    } catch (err) {
      const errMsg = toErrorMessage(err);
      this.patchState({ syncing: false, error: errMsg });
      throw err instanceof Error ? err : new Error(errMsg);
    }
  }

  async refreshCommits(count = 20): Promise<void> {
    const root = this.state.root;
    if (!root) {
      this.patchState({ error: "未指定仓库根目录" });
      return;
    }
    if (!this.port.log) {
      this.patchState({ error: "当前环境不支持读取提交历史 (git_log)" });
      return;
    }

    this.patchState({ commitsLoading: true, error: null });
    try {
      const list = await this.port.log({ root, count, all: false });
      this.patchState({
        commits: Object.freeze([...(list ?? [])]),
        commitsLoading: false,
      });
    } catch (err) {
      this.patchState({
        commitsLoading: false,
        error: toErrorMessage(err),
      });
    }
  }

  clearFeedback(): void {
    if (this.state.error === null && this.state.actionMessage === null) {
      return;
    }
    this.patchState({ error: null, actionMessage: null });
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

  async createWorktree(name: string): Promise<string> {
    const root = this.state.root;
    const trimmed = name.trim();
    if (!root) {
      const errMsg = "未指定仓库根目录";
      this.patchState({ error: errMsg });
      throw new Error(errMsg);
    }
    if (!trimmed || !/^[A-Za-z0-9_-]+$/.test(trimmed)) {
      const errMsg = "Worktree 名称仅支持字母、数字、连字符 (-) 与下划线 (_)";
      this.patchState({ error: errMsg });
      throw new Error(errMsg);
    }
    if (!this.port.worktreeAdd) {
      const errMsg = "当前环境不支持创建 Worktree (git_worktree_add)";
      this.patchState({ error: errMsg });
      throw new Error(errMsg);
    }

    this.patchState({ error: null, actionMessage: null });
    try {
      const wtPath = await this.port.worktreeAdd({ root, name: trimmed });
      this.patchState({ actionMessage: `已创建/复用 Worktree：${wtPath}` });
      await this.refreshWorktrees();
      return wtPath;
    } catch (err) {
      const errMsg = toErrorMessage(err);
      this.patchState({ error: errMsg });
      throw err instanceof Error ? err : new Error(errMsg);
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
