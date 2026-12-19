/**
 * Git porcelain 与 `git show --stat` 输出解析纯函数（无副作用，脱离 React）。
 * 依赖边界：仅依赖 `core/ipc` 类型。
 */

import type { GitFile } from "../../core/ipc";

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
    const lines = block
      .split(/\r?\n/)
      .map((line) => line.trim())
      .filter(Boolean);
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

/** 从 `git show --stat --patch` 输出的 stat 段解析真实变更文件路径列表。 */
export function parseCommitPathsFromShow(raw: string): readonly string[] {
  if (!raw) {
    return [];
  }
  const files: string[] = [];
  const seen = new Set<string>();
  const lines = raw.split(/\r?\n/);
  for (const line of lines) {
    if (line.startsWith("diff --git ")) {
      break;
    }
    const statMatch = /^\s+(.+?)\s+\|\s+(?:\d+\s*[+-]*|Bin\b.*)$/.exec(line);
    if (statMatch?.[1]) {
      const path = statMatch[1].trim();
      if (path && !seen.has(path)) {
        seen.add(path);
        files.push(path);
      }
    }
  }
  return Object.freeze(files);
}
