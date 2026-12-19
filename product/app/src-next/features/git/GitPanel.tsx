/**
 * Git 与 Worktree 面板组件（React）。
 * 展示分支选择/创建、Pull/Push、ahead/behind、提交输入框、Staged/Unstaged/Untracked 分组、
 * 全部暂存/取消、安全丢弃确认、语义 Diff、Worktree 创建/管理与提交历史折叠区。
 * 全部颜色消费 `tokens.css` 的 `--ol-*` 语义变量（零硬编码十六进制），外包 `<ErrorBoundary scope="git-panel" />`。
 */

import { useEffect, useMemo, useState, useSyncExternalStore } from "react";
import type { GitFile } from "../../core/ipc";
import { ErrorBoundary } from "../../shared/ErrorBoundary";
import { Badge, Button, Separator } from "../../shared/ui";
import { createGitStore, type GitStore } from "./gitStore";
import {
  GitArchaeologySection,
  GitCloneSection,
  GitConflictsSection,
  GitFileInspectionSection,
  GitKeptWorktreesList,
} from "./GitAdvancedSections";

export interface GitPanelProps {
  readonly store?: GitStore;
  readonly root?: string;
  readonly onCloned?: (targetPath: string) => void;
}

function getDiffLineStyle(line: string): { color: string; background: string } {
  if (line.startsWith("+") && !line.startsWith("+++")) {
    return { color: "var(--ol-success)", background: "var(--ol-success-bg)" };
  }
  if (line.startsWith("-") && !line.startsWith("---")) {
    return { color: "var(--ol-danger)", background: "var(--ol-danger-bg)" };
  }
  if (line.startsWith("@@")) {
    return { color: "var(--ol-cool)", background: "var(--ol-cool-bg)" };
  }
  return { color: "var(--ol-text)", background: "transparent" };
}

function FileGroupSection(props: {
  title: string;
  files: readonly GitFile[];
  staged: boolean;
  selectedRel: string | null;
  selectedStaged: boolean | null;
  actionLabel: string;
  actionTitle: string;
  headerActionLabel?: string;
  onHeaderAction?: () => void;
  onAction: (rel: string) => void;
  onSelect: (rel: string, staged: boolean) => void;
  confirmDiscardRel?: string | null;
  onRequestDiscard?: (rel: string) => void;
  onConfirmDiscard?: (file: GitFile) => void;
  onCancelDiscard?: () => void;
}) {
  const {
    title,
    files,
    staged,
    selectedRel,
    selectedStaged,
    actionLabel,
    actionTitle,
    headerActionLabel,
    onHeaderAction,
    onAction,
    onSelect,
    confirmDiscardRel,
    onRequestDiscard,
    onConfirmDiscard,
    onCancelDiscard,
  } = props;
  if (files.length === 0) {
    return null;
  }

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: "4px" }}>
      <div
        style={{
          display: "flex",
          alignItems: "center",
          justifyContent: "space-between",
          gap: "6px",
          fontSize: "11px",
          fontWeight: 600,
          color: "var(--ol-muted)",
          padding: "4px 6px",
        }}
      >
        <div style={{ display: "flex", alignItems: "center", gap: "6px" }}>
          <span>{title}</span>
          <Badge variant="default">{files.length}</Badge>
        </div>
        {headerActionLabel && onHeaderAction && (
          <Button
            type="button"
            size="sm"
            variant="ghost"
            onClick={onHeaderAction}
            style={{ fontSize: "11px", padding: "2px 6px", height: "auto" }}
          >
            {headerActionLabel}
          </Button>
        )}
      </div>
      {files.map((file) => {
        const isSelected = selectedRel === file.rel && selectedStaged === staged;
        const isConfirmingDiscard = !staged && confirmDiscardRel === file.rel;
        return (
          <div
            key={`${staged ? "s" : "u"}:${file.rel}`}
            style={{
              display: "flex",
              alignItems: "center",
              justifyContent: "space-between",
              gap: "6px",
              padding: "4px 6px",
              borderRadius: "var(--ol-radius)",
              background: isSelected ? "var(--ol-selected)" : "transparent",
              cursor: "pointer",
              fontSize: "12px",
            }}
            onClick={() => onSelect(file.rel, staged)}
          >
            <div
              style={{
                display: "flex",
                alignItems: "center",
                gap: "6px",
                minWidth: 0,
                flex: 1,
              }}
            >
              <span
                style={{
                  fontFamily: "var(--ol-mono)",
                  fontSize: "11px",
                  color: staged ? "var(--ol-success)" : "var(--ol-warning)",
                  flexShrink: 0,
                }}
              >
                {file.code || (staged ? "A" : "M")}
              </span>
              <span
                title={file.rel}
                style={{
                  overflow: "hidden",
                  textOverflow: "ellipsis",
                  whiteSpace: "nowrap",
                  color: "var(--ol-ink)",
                }}
              >
                {file.name || file.rel}
              </span>
            </div>
            <div style={{ display: "flex", alignItems: "center", gap: "4px", flexShrink: 0 }}>
              {isConfirmingDiscard ? (
                <>
                  <Button
                    type="button"
                    size="sm"
                    variant="ghost"
                    aria-label={`确认丢弃 ${file.rel}`}
                    onClick={(e) => {
                      e.stopPropagation();
                      onConfirmDiscard?.(file);
                    }}
                    style={{
                      color: "var(--ol-danger)",
                      fontSize: "11px",
                      padding: "2px 6px",
                      height: "auto",
                    }}
                  >
                    确认
                  </Button>
                  <Button
                    type="button"
                    size="sm"
                    variant="ghost"
                    aria-label={`取消丢弃 ${file.rel}`}
                    onClick={(e) => {
                      e.stopPropagation();
                      onCancelDiscard?.();
                    }}
                    style={{ fontSize: "11px", padding: "2px 6px", height: "auto" }}
                  >
                    取消
                  </Button>
                </>
              ) : (
                <>
                  {onRequestDiscard && !staged && (
                    <Button
                      type="button"
                      size="sm"
                      variant="ghost"
                      title={`丢弃 ${file.rel}`}
                      aria-label={`丢弃 ${file.rel}`}
                      onClick={(e) => {
                        e.stopPropagation();
                        onRequestDiscard(file.rel);
                      }}
                      style={{
                        color: "var(--ol-muted)",
                        fontSize: "11px",
                        padding: "2px 5px",
                        height: "auto",
                      }}
                    >
                      ↺
                    </Button>
                  )}
                  <Button
                    type="button"
                    size="sm"
                    variant="ghost"
                    title={`${actionTitle} ${file.rel}`}
                    aria-label={`${actionLabel} ${file.rel}`}
                    onClick={(e) => {
                      e.stopPropagation();
                      onAction(file.rel);
                    }}
                  >
                    {actionLabel}
                  </Button>
                </>
              )}
            </div>
          </div>
        );
      })}
    </div>
  );
}

function GitPanelContent({ store: externalStore, root, onCloned }: GitPanelProps) {
  const internalStore = useMemo(
    () => (externalStore ? null : createGitStore(undefined, root ?? "")),
    [externalStore, root],
  );
  const store = externalStore ?? internalStore!;

  useEffect(() => {
    if (root && store.getSnapshot().root !== root) {
      store.setRoot(root);
    }
    if (store.getSnapshot().root) {
      void store.refresh();
      void store.refreshWorktrees();
      void store.loadKeptWorktrees().catch(() => {});
    }
  }, [store, root]);

  useEffect(() => {
    return () => {
      internalStore?.dispose();
    };
  }, [internalStore]);

  const snap = useSyncExternalStore(store.subscribe, store.getSnapshot, store.getSnapshot);
  const [commitMessage, setCommitMessage] = useState("");
  const [newBranchOpen, setNewBranchOpen] = useState(false);
  const [newBranchName, setNewBranchName] = useState("");
  const [confirmDiscardRel, setConfirmDiscardRel] = useState<string | null>(null);
  const [worktreesExpanded, setWorktreesExpanded] = useState(false);
  const [newWorktreeName, setNewWorktreeName] = useState("");
  const [historyExpanded, setHistoryExpanded] = useState(false);

  const handleCommit = async () => {
    if (!commitMessage.trim()) {
      return;
    }
    try {
      await store.commit(commitMessage);
      setCommitMessage("");
    } catch {
      // 错误已同步写入 store.error
    }
  };

  const handleCreateBranch = async () => {
    const name = newBranchName.trim();
    if (!name) {
      return;
    }
    try {
      await store.checkoutBranch(name, true);
      setNewBranchName("");
      setNewBranchOpen(false);
    } catch {
      // 错误已写入 store.error
    }
  };

  const handleCreateWorktree = async () => {
    const name = newWorktreeName.trim();
    if (!name) {
      return;
    }
    try {
      await store.createWorktree(name);
      setNewWorktreeName("");
    } catch {
      // 错误已写入 store.error
    }
  };

  const handleConfirmDiscard = async (file: GitFile) => {
    try {
      await store.discardFile(file);
    } catch {
      // 错误已写入 store.error
    } finally {
      setConfirmDiscardRel(null);
    }
  };

  const handleToggleHistory = () => {
    const next = !historyExpanded;
    setHistoryExpanded(next);
    if (next && snap.commits.length === 0 && snap.root) {
      void store.refreshCommits(20);
    }
  };

  const diffLines = useMemo(() => (snap.diffText ? snap.diffText.split(/\r?\n/) : []), [snap.diffText]);
  const branchOptions = useMemo(() => {
    const list = [...snap.branches];
    if (snap.branch && !list.includes(snap.branch)) {
      list.unshift(snap.branch);
    }
    return list;
  }, [snap.branch, snap.branches]);

  return (
    <section
      data-ol-panel="git"
      style={{
        display: "flex",
        flexDirection: "column",
        height: "100%",
        gap: "10px",
        padding: "10px",
        background: "var(--ol-paper)",
        color: "var(--ol-ink)",
        fontFamily: "var(--ol-ui)",
        overflow: "auto",
      }}
    >
      {/* 顶部分支选择与拉取/推送操作栏 */}
      <header style={{ display: "flex", flexDirection: "column", gap: "6px" }}>
        <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: "6px" }}>
          <div style={{ display: "flex", alignItems: "center", gap: "4px", minWidth: 0, flex: 1 }}>
            {branchOptions.length > 0 ? (
              <select
                aria-label="切换 Git 分支"
                value={snap.branch}
                disabled={snap.syncing || snap.loading}
                onChange={(e) => {
                  const target = e.target.value;
                  if (target && target !== snap.branch) {
                    void store.checkoutBranch(target, false).catch(() => {});
                  }
                }}
                style={{
                  minWidth: 0,
                  maxWidth: "150px",
                  padding: "3px 6px",
                  borderRadius: "var(--ol-radius)",
                  border: "1px solid var(--ol-line)",
                  background: "var(--ol-card)",
                  color: "var(--ol-ink)",
                  fontSize: "12px",
                  fontFamily: "var(--ol-mono)",
                  cursor: "pointer",
                }}
              >
                {branchOptions.map((b) => (
                  <option key={b} value={b}>
                    {b}
                  </option>
                ))}
              </select>
            ) : (
              <Badge variant="accent">{snap.branch || "未检出分支"}</Badge>
            )}
            <Button
              type="button"
              size="sm"
              variant="ghost"
              title="新建分支"
              aria-label="新建分支"
              onClick={() => setNewBranchOpen((prev) => !prev)}
            >
              +
            </Button>
            {(snap.ahead > 0 || snap.behind > 0) && (
              <Badge variant="default" title={snap.upstream ? `跟踪 ${snap.upstream}` : undefined}>
                ↑{snap.ahead} ↓{snap.behind}
              </Badge>
            )}
          </div>

          <div style={{ display: "flex", alignItems: "center", gap: "2px", flexShrink: 0 }}>
            <Button
              type="button"
              size="sm"
              variant="ghost"
              disabled={snap.syncing || snap.loading || !snap.root}
              title="拉取并合并 (git pull)"
              aria-label="拉取并合并"
              onClick={() => void store.pull().catch(() => {})}
            >
              ↓
            </Button>
            <Button
              type="button"
              size="sm"
              variant="ghost"
              disabled={snap.syncing || snap.loading || !snap.root}
              title="推送到远端 (git push)"
              aria-label="推送到远端"
              onClick={() => void store.push().catch(() => {})}
            >
              ↑
            </Button>
            <Button
              type="button"
              size="sm"
              variant="ghost"
              disabled={snap.loading || snap.syncing}
              title="刷新状态"
              aria-label="刷新状态"
              onClick={() => {
                void store.refresh();
                void store.refreshWorktrees();
                if (historyExpanded) {
                  void store.refreshCommits(20);
                }
              }}
            >
              {snap.loading || snap.syncing ? "…" : "↻"}
            </Button>
          </div>
        </div>

        {newBranchOpen && (
          <div style={{ display: "flex", alignItems: "center", gap: "4px" }}>
            <input
              type="text"
              value={newBranchName}
              onChange={(e) => setNewBranchName(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter") {
                  void handleCreateBranch();
                } else if (e.key === "Escape") {
                  setNewBranchOpen(false);
                }
              }}
              placeholder="新分支名称（如 feat/xxx）"
              aria-label="新分支名称"
              style={{
                flex: 1,
                minWidth: 0,
                padding: "4px 6px",
                borderRadius: "var(--ol-radius)",
                border: "1px solid var(--ol-line)",
                background: "var(--ol-card)",
                color: "var(--ol-ink)",
                fontSize: "12px",
                fontFamily: "var(--ol-mono)",
              }}
            />
            <Button
              type="button"
              size="sm"
              variant="secondary"
              disabled={!newBranchName.trim() || snap.syncing}
              onClick={() => void handleCreateBranch()}
            >
              创建
            </Button>
          </div>
        )}
      </header>

      {snap.error && (
        <div
          role="alert"
          style={{
            display: "flex",
            alignItems: "flex-start",
            justifyContent: "space-between",
            gap: "6px",
            padding: "6px 8px",
            borderRadius: "var(--ol-radius)",
            border: "1px solid var(--ol-danger-border)",
            background: "var(--ol-danger-bg)",
            color: "var(--ol-danger)",
            fontSize: "12px",
          }}
        >
          <span style={{ wordBreak: "break-word" }}>{snap.error}</span>
          <button
            type="button"
            aria-label="关闭错误提示"
            onClick={() => store.clearFeedback()}
            style={{
              background: "transparent",
              border: "none",
              color: "var(--ol-danger)",
              cursor: "pointer",
              padding: "0 2px",
            }}
          >
            ×
          </button>
        </div>
      )}

      {!snap.error && snap.actionMessage && (
        <div
          role="status"
          style={{
            display: "flex",
            alignItems: "flex-start",
            justifyContent: "space-between",
            gap: "6px",
            padding: "6px 8px",
            borderRadius: "var(--ol-radius)",
            border: "1px solid var(--ol-success-border)",
            background: "var(--ol-success-bg)",
            color: "var(--ol-success)",
            fontSize: "12px",
          }}
        >
          <span style={{ wordBreak: "break-word" }}>{snap.actionMessage}</span>
          <button
            type="button"
            aria-label="关闭状态提示"
            onClick={() => store.clearFeedback()}
            style={{
              background: "transparent",
              border: "none",
              color: "var(--ol-success)",
              cursor: "pointer",
              padding: "0 2px",
            }}
          >
            ×
          </button>
        </div>
      )}

      <GitConflictsSection store={store} snap={snap} />

      <div style={{ display: "flex", flexDirection: "column", gap: "6px" }}>
        <textarea
          value={commitMessage}
          onChange={(e) => setCommitMessage(e.target.value)}
          placeholder="输入提交说明..."
          rows={2}
          style={{
            width: "100%",
            resize: "vertical",
            padding: "6px 8px",
            borderRadius: "var(--ol-radius)",
            border: "1px solid var(--ol-line)",
            background: "var(--ol-card)",
            color: "var(--ol-ink)",
            fontSize: "12px",
            fontFamily: "var(--ol-ui)",
            boxSizing: "border-box",
          }}
        />
        <Button
          type="button"
          size="sm"
          disabled={snap.committing || !commitMessage.trim() || snap.staged.length === 0}
          onClick={() => void handleCommit()}
          style={{
            background: "var(--ol-action)",
            color: "var(--ol-on-action)",
            borderColor: "transparent",
          }}
        >
          {snap.committing ? "提交中..." : `提交已暂存 (${snap.staged.length})`}
        </Button>
      </div>

      <Separator />

      <div style={{ display: "flex", flexDirection: "column", gap: "8px" }}>
        <FileGroupSection
          title="已暂存 (Staged)"
          files={snap.staged}
          staged={true}
          selectedRel={snap.selectedDiff?.rel ?? null}
          selectedStaged={snap.selectedDiff?.staged ?? null}
          actionLabel="-"
          actionTitle="取消暂存"
          headerActionLabel="全部取消"
          onHeaderAction={() => void store.unstageAll()}
          onAction={(rel) => void store.unstageFile(rel)}
          onSelect={(rel, staged) => void store.selectDiff(rel, staged)}
        />
        <FileGroupSection
          title="已修改 (Unstaged)"
          files={snap.unstaged}
          staged={false}
          selectedRel={snap.selectedDiff?.rel ?? null}
          selectedStaged={snap.selectedDiff?.staged ?? null}
          actionLabel="+"
          actionTitle="暂存"
          headerActionLabel="全部暂存"
          onHeaderAction={() => void store.stageAll()}
          onAction={(rel) => void store.stageFile(rel)}
          onSelect={(rel, staged) => void store.selectDiff(rel, staged)}
          confirmDiscardRel={confirmDiscardRel}
          onRequestDiscard={(rel) => setConfirmDiscardRel(rel)}
          onConfirmDiscard={(file) => void handleConfirmDiscard(file)}
          onCancelDiscard={() => setConfirmDiscardRel(null)}
        />
        <FileGroupSection
          title="未跟踪 (Untracked)"
          files={snap.untracked}
          staged={false}
          selectedRel={snap.selectedDiff?.rel ?? null}
          selectedStaged={snap.selectedDiff?.staged ?? null}
          actionLabel="+"
          actionTitle="暂存"
          headerActionLabel={snap.unstaged.length === 0 ? "全部暂存" : undefined}
          onHeaderAction={snap.unstaged.length === 0 ? () => void store.stageAll() : undefined}
          onAction={(rel) => void store.stageFile(rel)}
          onSelect={(rel, staged) => void store.selectDiff(rel, staged)}
          confirmDiscardRel={confirmDiscardRel}
          onRequestDiscard={(rel) => setConfirmDiscardRel(rel)}
          onConfirmDiscard={(file) => void handleConfirmDiscard(file)}
          onCancelDiscard={() => setConfirmDiscardRel(null)}
        />
        {snap.staged.length === 0 && snap.unstaged.length === 0 && snap.untracked.length === 0 && (
          <div style={{ fontSize: "12px", color: "var(--ol-muted)", padding: "6px" }}>
            当前工作区干净，无待提交变更。
          </div>
        )}
      </div>

      {snap.selectedDiff && (
        <>
          <Separator />
          <div style={{ display: "flex", flexDirection: "column", gap: "4px" }}>
            <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: "6px" }}>
              <div style={{ fontSize: "11px", color: "var(--ol-muted)", fontFamily: "var(--ol-mono)", overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
                Diff: {snap.selectedDiff.rel} ({snap.selectedDiff.staged ? "Staged" : "Working"})
              </div>
              <div style={{ display: "flex", gap: "4px", flexShrink: 0 }}>
                <Button
                  type="button"
                  size="sm"
                  variant="ghost"
                  onClick={() => void store.loadFileHistory(snap.selectedDiff!.rel).catch(() => {})}
                  style={{ fontSize: "10px", padding: "1px 5px", height: "auto" }}
                >
                  历史
                </Button>
                <Button
                  type="button"
                  size="sm"
                  variant="ghost"
                  onClick={() => void store.loadBlame(snap.selectedDiff!.rel).catch(() => {})}
                  style={{ fontSize: "10px", padding: "1px 5px", height: "auto" }}
                >
                  Blame
                </Button>
              </div>
            </div>
            <pre
              style={{
                margin: 0,
                padding: "6px",
                borderRadius: "var(--ol-radius)",
                border: "1px solid var(--ol-line)",
                background: "var(--ol-card)",
                fontFamily: "var(--ol-mono)",
                fontSize: "11px",
                lineHeight: 1.5,
                maxHeight: "220px",
                overflow: "auto",
              }}
            >
              {snap.diffLoading ? (
                <span style={{ color: "var(--ol-muted)" }}>加载 Diff 中...</span>
              ) : diffLines.length === 0 ? (
                <span style={{ color: "var(--ol-muted)" }}>(无差异内容)</span>
              ) : (
                diffLines.map((line, index) => {
                  const lineStyle = getDiffLineStyle(line);
                  return (
                    <div
                      key={index}
                      style={{
                        color: lineStyle.color,
                        background: lineStyle.background,
                        padding: "0 4px",
                        whiteSpace: "pre",
                      }}
                    >
                      {line}
                    </div>
                  );
                })
              )}
            </pre>
          </div>
        </>
      )}

      <GitFileInspectionSection store={store} snap={snap} />

      <Separator />

      <div style={{ display: "flex", flexDirection: "column", gap: "6px" }}>
        <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between" }}>
          <button
            type="button"
            onClick={handleToggleHistory}
            style={{
              display: "flex",
              alignItems: "center",
              justifyContent: "space-between",
              flex: 1,
              background: "transparent",
              border: "none",
              padding: "4px 2px",
              color: "var(--ol-text)",
              fontSize: "12px",
              fontWeight: 600,
              cursor: "pointer",
            }}
          >
            <span>提交历史 ({snap.commits.length})</span>
            <span>{historyExpanded ? "▾" : "▸"}</span>
          </button>
          {historyExpanded && (
            <Button
              type="button"
              size="sm"
              variant="ghost"
              disabled={snap.commitsLoading}
              onClick={() => void store.refreshCommits(20)}
              style={{ fontSize: "11px", padding: "2px 6px", height: "auto" }}
            >
              {snap.commitsLoading ? "加载中" : "刷新"}
            </Button>
          )}
        </div>

        {historyExpanded && (
          <div style={{ display: "flex", flexDirection: "column", gap: "4px" }}>
            {snap.commitsLoading && snap.commits.length === 0 ? (
              <div style={{ fontSize: "11px", color: "var(--ol-muted)", padding: "4px 6px" }}>
                正在读取提交历史...
              </div>
            ) : snap.commits.length === 0 ? (
              <div style={{ fontSize: "11px", color: "var(--ol-muted)", padding: "4px 6px" }}>
                暂无提交记录
              </div>
            ) : (
              snap.commits.map((entry) => {
                const isCommitSelected = snap.selectedCommitDetail?.rev === entry.short_hash;
                return (
                  <div
                    key={entry.hash}
                    style={{
                      display: "flex",
                      flexDirection: "column",
                      gap: "2px",
                      padding: "5px 7px",
                      borderRadius: "var(--ol-radius)",
                      border: "1px solid var(--ol-line)",
                      background: isCommitSelected ? "var(--ol-selected)" : "var(--ol-card)",
                      fontSize: "11px",
                      cursor: "pointer",
                    }}
                    onClick={() => void store.loadCommitPaths(entry.short_hash).catch(() => {})}
                  >
                    <div style={{ display: "flex", alignItems: "center", gap: "6px", minWidth: 0 }}>
                      <span
                        style={{
                          fontFamily: "var(--ol-mono)",
                          color: "var(--ol-cool)",
                          flexShrink: 0,
                        }}
                      >
                        {entry.short_hash}
                      </span>
                      <span
                        title={entry.message}
                        style={{
                          color: "var(--ol-ink)",
                          overflow: "hidden",
                          textOverflow: "ellipsis",
                          whiteSpace: "nowrap",
                          flex: 1,
                        }}
                      >
                        {entry.message}
                      </span>
                    </div>
                    <div
                      style={{
                        display: "flex",
                        alignItems: "center",
                        justifyContent: "space-between",
                        color: "var(--ol-muted)",
                      }}
                    >
                      <span>{entry.author}</span>
                      <span>{entry.date}</span>
                    </div>
                    {isCommitSelected && snap.selectedCommitDetail && (
                      <div
                        data-ol-git-commit-files="true"
                        style={{
                          marginTop: "4px",
                          paddingTop: "4px",
                          borderTop: "1px solid var(--ol-line)",
                          display: "flex",
                          flexDirection: "column",
                          gap: "2px",
                          fontFamily: "var(--ol-mono)",
                          fontSize: "10px",
                          color: "var(--ol-muted)",
                        }}
                      >
                        {snap.selectedCommitDetail.files.length > 0 ? (
                          snap.selectedCommitDetail.files.map((fp) => (
                            <span key={fp} style={{ color: "var(--ol-text)" }}>
                              {fp}
                            </span>
                          ))
                        ) : (
                          <span>(无文件清单)</span>
                        )}
                      </div>
                    )}
                  </div>
                );
              })
            )}
          </div>
        )}
      </div>

      <Separator />

      {/* Worktrees 折叠区（含新建入口） */}
      <div style={{ display: "flex", flexDirection: "column", gap: "6px" }}>
        <button
          type="button"
          onClick={() => setWorktreesExpanded((prev) => !prev)}
          style={{
            display: "flex",
            alignItems: "center",
            justifyContent: "space-between",
            background: "transparent",
            border: "none",
            padding: "4px 2px",
            color: "var(--ol-text)",
            fontSize: "12px",
            fontWeight: 600,
            cursor: "pointer",
          }}
        >
          <span>Worktrees ({snap.worktrees.length})</span>
          <span>{worktreesExpanded ? "▾" : "▸"}</span>
        </button>

        {worktreesExpanded && (
          <div style={{ display: "flex", flexDirection: "column", gap: "6px" }}>
            <div style={{ display: "flex", alignItems: "center", gap: "4px" }}>
              <input
                type="text"
                value={newWorktreeName}
                onChange={(e) => setNewWorktreeName(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Enter") {
                    void handleCreateWorktree();
                  }
                }}
                placeholder="Worktree 名称（[A-Za-z0-9_-]）"
                aria-label="新建 Worktree 名称"
                style={{
                  flex: 1,
                  minWidth: 0,
                  padding: "4px 6px",
                  borderRadius: "var(--ol-radius)",
                  border: "1px solid var(--ol-line)",
                  background: "var(--ol-card)",
                  color: "var(--ol-ink)",
                  fontSize: "12px",
                  fontFamily: "var(--ol-mono)",
                }}
              />
              <Button
                type="button"
                size="sm"
                variant="secondary"
                disabled={!newWorktreeName.trim()}
                onClick={() => void handleCreateWorktree()}
              >
                新建
              </Button>
            </div>

            {snap.staleWorktrees.length > 0 && (
              <div style={{ fontSize: "11px", color: "var(--ol-warning)" }}>
                发现 {snap.staleWorktrees.length} 个过期/孤立 Worktree
              </div>
            )}
            {snap.worktrees.map((wt) => (
              <div
                key={wt.path}
                style={{
                  display: "flex",
                  alignItems: "center",
                  justifyContent: "space-between",
                  gap: "6px",
                  padding: "6px 8px",
                  borderRadius: "var(--ol-radius)",
                  border: "1px solid var(--ol-line)",
                  background: "var(--ol-card)",
                  fontSize: "12px",
                }}
              >
                <div style={{ display: "flex", flexDirection: "column", minWidth: 0, flex: 1 }}>
                  <div style={{ display: "flex", alignItems: "center", gap: "6px" }}>
                    <span style={{ fontWeight: 500, color: "var(--ol-ink)" }}>
                      {wt.branch || "detached"}
                    </span>
                    {wt.stale && <Badge variant="warning">过期</Badge>}
                    {wt.locked && <Badge variant="default">锁定</Badge>}
                  </div>
                  <span
                    title={wt.path}
                    style={{
                      fontSize: "11px",
                      color: "var(--ol-muted)",
                      fontFamily: "var(--ol-mono)",
                      overflow: "hidden",
                      textOverflow: "ellipsis",
                      whiteSpace: "nowrap",
                    }}
                  >
                    {wt.path}
                  </span>
                </div>
                <Button
                  type="button"
                  size="sm"
                  variant="ghost"
                  onClick={() => void store.removeWorktree(wt.path).catch(() => {})}
                >
                  移除
                </Button>
              </div>
            ))}
            <GitKeptWorktreesList snap={snap} />
          </div>
        )}
      </div>

      <Separator />

      <GitCloneSection store={store} snap={snap} onCloned={onCloned} />

      <Separator />

      <GitArchaeologySection store={store} snap={snap} />
    </section>
  );
}

export function GitPanel(props: GitPanelProps) {
  return (
    <ErrorBoundary scope="git-panel">
      <GitPanelContent {...props} />
    </ErrorBoundary>
  );
}

export default GitPanel;
