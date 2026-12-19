/**
 * Git 与 Worktree 模块对外入口。
 * 依赖边界：严禁导入 `features/browser` 或其他任何 `features/*`。
 */

export {
  GitStore,
  classifyGitFiles,
  createDefaultGitIpcPort,
  parseCommitPathsFromShow,
  parseWorktreePorcelain,
  createGitStore,
  type ConflictResolution,
  type GitCommitDetail,
  type GitDiscardTarget,
  type GitIpcPort,
  type GitSelectedDiff,
  type GitStoreState,
  type GitWorktreeEntry,
} from "./gitStore";

export { GIT_PANEL_CONTRIBUTION, registerDefaultGitPanel } from "./defaultGitPanel";
