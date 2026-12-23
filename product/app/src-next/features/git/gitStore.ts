/**
 * Git 与 Worktree 状态管理存储（纯 TS，脱离 React）。
 * 兼容 `useSyncExternalStore`，通过 `GitIpcPort` 依赖注入对接 `core/ipc` `git` 域。
 * 依赖边界：仅依赖 `core/ipc` 与 `shared/disposable`；禁止依赖 React 或其他 `features/*`。
 */

import { ipc } from "../../core/ipc";
import type {
  BlameLine,
  ConflictFile,
  GitArchaeology,
  GitBranches,
  GitFile,
  GitIncoming,
  GitLogEntry,
  GitStatus,
  KeptWorktree,
  MergeVersions,
} from "../../core/ipc";
import { DisposableStore, type Disposable } from "../../shared/disposable";
import {
  classifyGitFiles,
  parseCommitPathsFromShow,
  parseWorktreePorcelain,
  type GitWorktreeEntry,
} from "./gitParsers";

export {
  classifyGitFiles,
  parseCommitPathsFromShow,
  parseWorktreePorcelain,
  type GitWorktreeEntry,
} from "./gitParsers";

export type ConflictResolution = "ours" | "theirs" | "manual";

export interface GitIpcPort {
  status(args: { root: string }): Promise<GitStatus>;
  diff(args: { root: string; rel?: string | null; staged?: boolean | null }): Promise<string>;
  stage(args: { root: string; rel: string }): Promise<void>;
  unstage(args: { root: string; rel: string }): Promise<void>;
  stageAll?(args: { root: string }): Promise<void>;
  unstageAll?(args: { root: string }): Promise<void>;
  stagePaths?(args: { root: string; rels: string[] }): Promise<void>;
  commit(args: { root: string; message: string }): Promise<string>;
  commitPaths?(args: { root: string; message: string; rels: string[] }): Promise<string>;
  branches?(args: { root: string }): Promise<GitBranches>;
  checkout?(args: { root: string; branch: string; create: boolean }): Promise<void>;
  pull?(args: { root: string }): Promise<string>;
  push?(args: { root: string }): Promise<string>;
  clone?(args: { source: string; target: string }): Promise<string>;
  log?(args: { root: string; count?: number | null; all?: boolean | null }): Promise<GitLogEntry[]>;
  fileLog?(args: { root: string; rel: string; count?: number | null }): Promise<GitLogEntry[]>;
  fileAt?(args: { root: string; rel: string; rev: string }): Promise<string>;
  show?(args: { root: string; rev: string; rel?: string | null }): Promise<string>;
  blame?(args: { root: string; rel: string }): Promise<BlameLine[]>;
  conflicts?(args: { root: string }): Promise<ConflictFile[]>;
  mergeVersions?(args: { root: string; rel: string }): Promise<MergeVersions>;
  resolveConflict?(args: { root: string; rel: string; resolution: ConflictResolution }): Promise<void>;
  archaeology?(args: { root: string }): Promise<GitArchaeology>;
  toplevel?(args: { root: string }): Promise<string>;
  fileHead?(args: { root: string; rel: string }): Promise<string>;
  writeTextFile?(args: { path: string; content: string }): Promise<void>;
  trashPath?(args: { path: string }): Promise<unknown>;
  worktreeList(args: { root: string }): Promise<string>;
  worktreeAdd?(args: { root: string; name: string }): Promise<string>;
  worktreeRemove(args: { root: string; path: string }): Promise<string>;
  keptWorktrees?(args: { root: string }): Promise<KeptWorktree[]>;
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

export interface GitSelectedDiff {
  readonly rel: string;
  readonly staged: boolean;
}

export interface GitCommitDetail {
  readonly rev: string;
  readonly raw: string;
  readonly files: readonly string[];
}

export interface GitStoreState {
  readonly root: string;
  readonly toplevel: string;
  readonly isRepo: boolean;
  readonly branch: string;
  readonly branches: readonly string[];
  readonly upstream: string;
  readonly ahead: number;
  readonly behind: number;
  readonly staged: readonly GitFile[];
  readonly unstaged: readonly GitFile[];
  readonly untracked: readonly GitFile[];
  readonly conflicts: readonly ConflictFile[];
  readonly conflictsLoading: boolean;
  readonly selectedConflictRel: string | null;
  readonly mergeVersions: MergeVersions | null;
  readonly selectedDiff: GitSelectedDiff | null;
  readonly diffText: string;
  readonly diffLoading: boolean;
  readonly commits: readonly GitLogEntry[];
  readonly commitsLoading: boolean;
  readonly selectedCommitDetail: GitCommitDetail | null;
  readonly commitDetailLoading: boolean;
  readonly fileInspectRel: string | null;
  readonly fileHistory: readonly GitLogEntry[];
  readonly fileHistoryLoading: boolean;
  readonly fileSnapshotRev: string | null;
  readonly fileSnapshotText: string;
  readonly blameLines: readonly BlameLine[];
  readonly blameLoading: boolean;
  readonly archaeology: GitArchaeology | null;
  readonly worktrees: readonly GitWorktreeEntry[];
  readonly keptWorktrees: readonly KeptWorktree[];
  readonly staleWorktrees: readonly string[];
  readonly loading: boolean;
  readonly syncing: boolean;
  readonly committing: boolean;
  readonly cloning: boolean;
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
    stagePaths: (args) => ipc.git.stagePaths(args),
    commit: (args) => ipc.git.commit(args),
    commitPaths: (args) => ipc.git.commitPaths(args),
    branches: (args) => ipc.git.branches(args),
    checkout: (args) => ipc.git.checkout(args),
    pull: (args) => ipc.git.pull(args),
    push: (args) => ipc.git.push(args),
    clone: (args) => ipc.git.clone(args),
    log: (args) => ipc.git.log(args),
    fileLog: (args) => ipc.git.fileLog(args),
    fileAt: (args) => ipc.git.fileAt(args),
    show: (args) => ipc.git.show(args),
    blame: (args) => ipc.git.blame(args),
    conflicts: (args) => ipc.git.conflicts(args),
    mergeVersions: (args) => ipc.git.mergeVersions(args),
    resolveConflict: (args) => ipc.git.resolveConflict(args),
    archaeology: (args) => ipc.git.archaeology(args),
    toplevel: (args) => ipc.git.toplevel(args),
    fileHead: (args) => ipc.git.fileHead(args),
    writeTextFile: (args) => ipc.files.writeTextFile(args),
    trashPath: (args) => ipc.files.trashPath(args),
    worktreeList: (args) => ipc.git.worktreeList(args),
    worktreeAdd: (args) => ipc.git.worktreeAdd(args),
    worktreeRemove: (args) => ipc.git.worktreeRemove(args),
    keptWorktrees: (args) => ipc.git.keptWorktrees(args),
    fetchIncoming: (args) => ipc.git.fetchIncoming(args),
    worktreeStale: (args) => ipc.git.worktreeStale(args),
  };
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
    toplevel: "",
    isRepo: false,
    branch: "",
    branches: [],
    upstream: "",
    ahead: 0,
    behind: 0,
    staged: [],
    unstaged: [],
    untracked: [],
    conflicts: [],
    conflictsLoading: false,
    selectedConflictRel: null,
    mergeVersions: null,
    selectedDiff: null,
    diffText: "",
    diffLoading: false,
    commits: [],
    commitsLoading: false,
    selectedCommitDetail: null,
    commitDetailLoading: false,
    fileInspectRel: null,
    fileHistory: [],
    fileHistoryLoading: false,
    fileSnapshotRev: null,
    fileSnapshotText: "",
    blameLines: [],
    blameLoading: false,
    archaeology: null,
    worktrees: [],
    keptWorktrees: [],
    staleWorktrees: [],
    loading: false,
    syncing: false,
    committing: false,
    cloning: false,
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
        const [incomingRes, branchesRes, conflictsRes, topRes] = await Promise.allSettled([
          this.port.fetchIncoming ? this.port.fetchIncoming({ root }) : Promise.resolve(null),
          this.port.branches ? this.port.branches({ root }) : Promise.resolve(null),
          this.port.conflicts ? this.port.conflicts({ root }) : Promise.resolve(null),
          this.port.toplevel ? this.port.toplevel({ root }) : Promise.resolve(null),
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
        const conflicts =
          conflictsRes.status === "fulfilled" && conflictsRes.value
            ? Object.freeze([...conflictsRes.value])
            : this.state.conflicts;
        const toplevel =
          topRes.status === "fulfilled" && typeof topRes.value === "string"
            ? topRes.value
            : this.state.toplevel;
        this.patchState({
          isRepo: true,
          toplevel,
          branch: currentBranch,
          branches,
          upstream,
          ahead,
          behind,
          staged: grouped.staged,
          unstaged: grouped.unstaged,
          untracked: grouped.untracked,
          conflicts,
          loading: false,
        });
        return;
      }
      branches = [];

      this.patchState({
        isRepo: false,
        toplevel: "",
        branch: currentBranch,
        branches,
        upstream,
        ahead,
        behind,
        staged: grouped.staged,
        unstaged: grouped.unstaged,
        untracked: grouped.untracked,
        conflicts: [],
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

  clearDiff(): void {
    if (this.disposed || !this.state.selectedDiff) {
      return;
    }
    this.patchState({
      selectedDiff: null,
      diffText: "",
      diffLoading: false,
    });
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

  async loadConflicts(): Promise<readonly ConflictFile[]> {
    const root = this.state.root;
    if (!root) {
      const errMsg = "未指定仓库根目录";
      this.patchState({ error: errMsg });
      throw new Error(errMsg);
    }
    if (!this.port.conflicts) {
      const errMsg = "当前环境不支持冲突列表 (git_conflicts)";
      this.patchState({ error: errMsg });
      throw new Error(errMsg);
    }
    this.patchState({ conflictsLoading: true, error: null });
    try {
      const list = Object.freeze([...(await this.port.conflicts({ root }))]);
      this.patchState({ conflicts: list, conflictsLoading: false });
      return list;
    } catch (err) {
      const errMsg = toErrorMessage(err);
      this.patchState({ conflictsLoading: false, error: errMsg });
      throw err instanceof Error ? err : new Error(errMsg);
    }
  }

  async loadMergeVersions(rel: string): Promise<MergeVersions> {
    const root = this.state.root;
    const trimmed = rel.trim();
    if (!root || !trimmed) {
      const errMsg = "冲突文件路径不能为空";
      this.patchState({ error: errMsg });
      throw new Error(errMsg);
    }
    if (!this.port.mergeVersions) {
      const errMsg = "当前环境不支持读取冲突版本 (git_merge_versions)";
      this.patchState({ error: errMsg });
      throw new Error(errMsg);
    }
    this.patchState({ error: null, selectedConflictRel: trimmed });
    try {
      const versions = await this.port.mergeVersions({ root, rel: trimmed });
      this.patchState({ mergeVersions: versions });
      return versions;
    } catch (err) {
      const errMsg = toErrorMessage(err);
      this.patchState({ error: errMsg });
      throw err instanceof Error ? err : new Error(errMsg);
    }
  }

  async resolveConflict(rel: string, resolution: ConflictResolution): Promise<void> {
    const root = this.state.root;
    const trimmed = rel.trim();
    if (!root || !trimmed) {
      const errMsg = "冲突文件路径不能为空";
      this.patchState({ error: errMsg });
      throw new Error(errMsg);
    }
    if (!this.port.resolveConflict) {
      const errMsg = "当前环境不支持解决冲突 (git_resolve_conflict)";
      this.patchState({ error: errMsg });
      throw new Error(errMsg);
    }
    this.patchState({ error: null, actionMessage: null });
    try {
      await this.port.resolveConflict({ root, rel: trimmed, resolution });
      this.patchState({
        selectedConflictRel: this.state.selectedConflictRel === trimmed ? null : this.state.selectedConflictRel,
        mergeVersions: this.state.selectedConflictRel === trimmed ? null : this.state.mergeVersions,
        actionMessage: `已按 ${resolution} 标记解决冲突：${trimmed}`,
      });
      await this.refresh();
    } catch (err) {
      const errMsg = toErrorMessage(err);
      this.patchState({ error: errMsg });
      throw err instanceof Error ? err : new Error(errMsg);
    }
  }

  async loadFileHistory(rel: string, count = 30): Promise<readonly GitLogEntry[]> {
    const root = this.state.root;
    const trimmed = rel.trim();
    if (!root || !trimmed) {
      const errMsg = "文件路径不能为空";
      this.patchState({ error: errMsg });
      throw new Error(errMsg);
    }
    if (!this.port.fileLog) {
      const errMsg = "当前环境不支持读取单文件历史 (git_file_log)";
      this.patchState({ error: errMsg });
      throw new Error(errMsg);
    }
    this.patchState({
      fileInspectRel: trimmed,
      fileHistoryLoading: true,
      fileSnapshotRev: null,
      fileSnapshotText: "",
      error: null,
    });
    try {
      const entries = Object.freeze([...(await this.port.fileLog({ root, rel: trimmed, count }))]);
      this.patchState({ fileHistory: entries, fileHistoryLoading: false });
      return entries;
    } catch (err) {
      const errMsg = toErrorMessage(err);
      this.patchState({ fileHistoryLoading: false, error: errMsg });
      throw err instanceof Error ? err : new Error(errMsg);
    }
  }

  async loadFileAt(rel: string, rev: string): Promise<string> {
    const root = this.state.root;
    const cleanRel = rel.trim();
    const cleanRev = rev.trim();
    if (!root || !cleanRel || !cleanRev) {
      const errMsg = "文件路径或版本号不能为空";
      this.patchState({ error: errMsg });
      throw new Error(errMsg);
    }
    if (!this.port.fileAt) {
      const errMsg = "当前环境不支持读取历史版本内容 (git_file_at)";
      this.patchState({ error: errMsg });
      throw new Error(errMsg);
    }
    this.patchState({ error: null, fileInspectRel: cleanRel, fileSnapshotRev: cleanRev });
    try {
      const content = await this.port.fileAt({ root, rel: cleanRel, rev: cleanRev });
      this.patchState({ fileSnapshotText: content ?? "" });
      return content ?? "";
    } catch (err) {
      const errMsg = toErrorMessage(err);
      this.patchState({ fileSnapshotText: "", error: errMsg });
      throw err instanceof Error ? err : new Error(errMsg);
    }
  }

  async loadBlame(rel: string): Promise<readonly BlameLine[]> {
    const root = this.state.root;
    const trimmed = rel.trim();
    if (!root || !trimmed) {
      const errMsg = "文件路径不能为空";
      this.patchState({ error: errMsg });
      throw new Error(errMsg);
    }
    if (!this.port.blame) {
      const errMsg = "当前环境不支持读取逐行 Blame (git_blame)";
      this.patchState({ error: errMsg });
      throw new Error(errMsg);
    }
    this.patchState({ fileInspectRel: trimmed, blameLoading: true, error: null });
    try {
      const lines = Object.freeze([...(await this.port.blame({ root, rel: trimmed }))]);
      this.patchState({ blameLines: lines, blameLoading: false });
      return lines;
    } catch (err) {
      const errMsg = toErrorMessage(err);
      this.patchState({ blameLoading: false, error: errMsg });
      throw err instanceof Error ? err : new Error(errMsg);
    }
  }

  async loadCommitPaths(rev: string): Promise<GitCommitDetail> {
    const root = this.state.root;
    const cleanRev = rev.trim();
    if (!root || !cleanRev) {
      const errMsg = "提交版本号不能为空";
      this.patchState({ error: errMsg });
      throw new Error(errMsg);
    }
    if (!this.port.show) {
      const errMsg = "当前环境不支持查看提交详情 (git_show)";
      this.patchState({ error: errMsg });
      throw new Error(errMsg);
    }
    this.patchState({ commitDetailLoading: true, error: null });
    try {
      const raw = await this.port.show({ root, rev: cleanRev, rel: null });
      const detail: GitCommitDetail = Object.freeze({
        rev: cleanRev,
        raw: raw ?? "",
        files: parseCommitPathsFromShow(raw ?? ""),
      });
      this.patchState({ selectedCommitDetail: detail, commitDetailLoading: false });
      return detail;
    } catch (err) {
      const errMsg = toErrorMessage(err);
      this.patchState({ commitDetailLoading: false, error: errMsg });
      throw err instanceof Error ? err : new Error(errMsg);
    }
  }

  async stagePaths(rels: readonly string[]): Promise<void> {
    const root = this.state.root;
    const clean = rels.map((r) => r.trim()).filter(Boolean);
    if (!root || clean.length === 0) {
      return;
    }
    if (!this.port.stagePaths) {
      this.patchState({ error: "当前环境不支持批量暂存路径 (git_stage_paths)" });
      return;
    }
    this.patchState({ error: null });
    try {
      await this.port.stagePaths({ root, rels: clean });
      await this.refresh();
    } catch (err) {
      this.patchState({ error: toErrorMessage(err) });
    }
  }

  async commitPaths(message: string, rels: readonly string[]): Promise<string> {
    const root = this.state.root;
    const msg = message.trim();
    const clean = rels.map((r) => r.trim()).filter(Boolean);
    if (!root || !msg || clean.length === 0) {
      const errMsg = "仓库路径、提交说明或文件列表不能为空";
      this.patchState({ error: errMsg });
      throw new Error(errMsg);
    }
    if (!this.port.commitPaths) {
      const errMsg = "当前环境不支持按路径提交 (git_commit_paths)";
      this.patchState({ error: errMsg });
      throw new Error(errMsg);
    }
    this.patchState({ committing: true, error: null });
    try {
      const summary = await this.port.commitPaths({ root, message: msg, rels: clean });
      this.patchState({ committing: false, lastCommitSummary: summary, actionMessage: summary });
      await this.refresh();
      return summary;
    } catch (err) {
      const errMsg = toErrorMessage(err);
      this.patchState({ committing: false, error: errMsg });
      throw err instanceof Error ? err : new Error(errMsg);
    }
  }

  async cloneRepository(source: string, targetDir: string): Promise<string> {
    const cleanSource = source.trim();
    const cleanTarget = targetDir.trim();
    if (!cleanSource || !cleanTarget) {
      const errMsg = "仓库地址与目标目录均不能为空";
      this.patchState({ error: errMsg });
      throw new Error(errMsg);
    }
    if (!this.port.clone) {
      const errMsg = "当前环境不支持克隆仓库 (git_clone)";
      this.patchState({ error: errMsg });
      throw new Error(errMsg);
    }
    this.patchState({ cloning: true, error: null, actionMessage: null });
    try {
      const clonedPath = await this.port.clone({ source: cleanSource, target: cleanTarget });
      this.patchState({ cloning: false, actionMessage: `已克隆至：${clonedPath}` });
      return clonedPath;
    } catch (err) {
      const errMsg = toErrorMessage(err);
      this.patchState({ cloning: false, error: errMsg });
      throw err instanceof Error ? err : new Error(errMsg);
    }
  }

  async loadKeptWorktrees(): Promise<readonly KeptWorktree[]> {
    const root = this.state.root;
    if (!root) {
      const errMsg = "未指定仓库根目录";
      this.patchState({ error: errMsg });
      throw new Error(errMsg);
    }
    if (!this.port.keptWorktrees) {
      const errMsg = "当前环境不支持保留 Worktree 列表 (git_kept_worktrees)";
      this.patchState({ error: errMsg });
      throw new Error(errMsg);
    }
    this.patchState({ error: null });
    try {
      const list = Object.freeze([...(await this.port.keptWorktrees({ root }))]);
      this.patchState({ keptWorktrees: list });
      return list;
    } catch (err) {
      const errMsg = toErrorMessage(err);
      this.patchState({ error: errMsg });
      throw err instanceof Error ? err : new Error(errMsg);
    }
  }

  async loadArchaeology(): Promise<GitArchaeology> {
    const root = this.state.root;
    if (!root) {
      const errMsg = "未指定仓库根目录";
      this.patchState({ error: errMsg });
      throw new Error(errMsg);
    }
    if (!this.port.archaeology) {
      const errMsg = "当前环境不支持仓库历史考古 (git_archaeology)";
      this.patchState({ error: errMsg });
      throw new Error(errMsg);
    }
    this.patchState({ error: null });
    try {
      const report = await this.port.archaeology({ root });
      this.patchState({ archaeology: report });
      return report;
    } catch (err) {
      const errMsg = toErrorMessage(err);
      this.patchState({ error: errMsg });
      throw err instanceof Error ? err : new Error(errMsg);
    }
  }

  clearFileInspection(): void {
    this.patchState({
      fileInspectRel: null,
      fileHistory: [],
      fileSnapshotRev: null,
      fileSnapshotText: "",
      blameLines: [],
    });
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
