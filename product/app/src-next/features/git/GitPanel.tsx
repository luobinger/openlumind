/**
 * Git 与 Worktree 面板组件（React）。
 * 展示分支徽章、ahead/behind、提交输入框、Staged/Unstaged/Untracked 分组、语义 Diff 与 Worktree 清单。
 * 全部颜色消费 `tokens.css` 语义变量（零硬编码十六进制），外包 `<ErrorBoundary scope="git-panel" />`。
 */

import { useEffect, useMemo, useState, useSyncExternalStore } from "react";
import type { GitFile } from "../../core/ipc";
import { ErrorBoundary } from "../../shared/ErrorBoundary";
import { Badge, Button, Separator } from "../../shared/ui";
import { createGitStore, type GitStore } from "./gitStore";

export interface GitPanelProps {
  readonly store?: GitStore;
  readonly root?: string;
}

function getDiffLineStyle(line: string): { color: string; background: string } {
  if (line.startsWith("+") && !line.startsWith("+++")) {
    return { color: "var(--ol-success)", background: "var(--ol-success-bg)" };
  }
  if (line.startsWith("-") && !line.startsWith("---")) {
    return { color: "var(--ol-danger)", background: "var(--ol-danger-bg)" };
  }
  if (line.startsWith("@@")) {
    return { color: "var(--accent)", background: "var(--accent-soft)" };
  }
  return { color: "var(--text-secondary)", background: "transparent" };
}

function FileGroupSection(props: {
  title: string;
  files: readonly GitFile[];
  staged: boolean;
  selectedRel: string | null;
  selectedStaged: boolean | null;
  actionLabel: string;
  onAction: (rel: string) => void;
  onSelect: (rel: string, staged: boolean) => void;
}) {
  const { title, files, staged, selectedRel, selectedStaged, actionLabel, onAction, onSelect } = props;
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
          fontSize: "11px",
          fontWeight: 600,
          color: "var(--text-muted)",
          padding: "4px 6px",
        }}
      >
        <span>{title}</span>
        <Badge variant="default">{files.length}</Badge>
      </div>
      {files.map((file) => {
        const isSelected = selectedRel === file.rel && selectedStaged === staged;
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
              background: isSelected ? "var(--surface-selected)" : "transparent",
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
                  color: "var(--text-primary)",
                }}
              >
                {file.name || file.rel}
              </span>
            </div>
            <Button
              type="button"
              size="sm"
              variant="ghost"
              onClick={(e) => {
                e.stopPropagation();
                onAction(file.rel);
              }}
              aria-label={`${actionLabel} ${file.rel}`}
            >
              {actionLabel}
            </Button>
          </div>
        );
      })}
    </div>
  );
}

function GitPanelContent({ store: externalStore, root }: GitPanelProps) {
  const internalStore = useMemo(() => (externalStore ? null : createGitStore(undefined, root ?? "")), [externalStore, root]);
  const store = externalStore ?? internalStore!;

  useEffect(() => {
    if (root && store.getSnapshot().root !== root) {
      store.setRoot(root);
    }
    if (store.getSnapshot().root) {
      void store.refresh();
      void store.refreshWorktrees();
    }
  }, [store, root]);

  useEffect(() => {
    return () => {
      internalStore?.dispose();
    };
  }, [internalStore]);

  const snap = useSyncExternalStore(store.subscribe, store.getSnapshot, store.getSnapshot);
  const [commitMessage, setCommitMessage] = useState("");
  const [worktreesExpanded, setWorktreesExpanded] = useState(false);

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

  const diffLines = useMemo(() => (snap.diffText ? snap.diffText.split(/\r?\n/) : []), [snap.diffText]);

  return (
    <section
      data-ol-panel="git"
      style={{
        display: "flex",
        flexDirection: "column",
        height: "100%",
        gap: "10px",
        padding: "10px",
        background: "var(--surface-paper)",
        color: "var(--text-primary)",
        fontFamily: "var(--ol-ui)",
        overflow: "auto",
      }}
    >
      <header style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: "8px" }}>
        <div style={{ display: "flex", alignItems: "center", gap: "6px", minWidth: 0 }}>
          <Badge variant="accent">{snap.branch || "未检出分支"}</Badge>
          {(snap.ahead > 0 || snap.behind > 0) && (
            <Badge variant="default">
              ↑{snap.ahead} ↓{snap.behind}
            </Badge>
          )}
        </div>
        <Button
          type="button"
          size="sm"
          variant="ghost"
          disabled={snap.loading}
          onClick={() => {
            void store.refresh();
            void store.refreshWorktrees();
          }}
        >
          {snap.loading ? "刷新中..." : "刷新"}
        </Button>
      </header>

      {snap.error && (
        <div
          role="alert"
          style={{
            padding: "6px 8px",
            borderRadius: "var(--ol-radius)",
            border: "1px solid var(--ol-danger-border)",
            background: "var(--ol-danger-bg)",
            color: "var(--ol-danger)",
            fontSize: "12px",
          }}
        >
          {snap.error}
        </div>
      )}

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
            border: "1px solid var(--border-subtle)",
            background: "var(--surface-card)",
            color: "var(--text-primary)",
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
            background: "var(--accent-solid)",
            color: "var(--accent-on)",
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
          onAction={(rel) => void store.stageFile(rel)}
          onSelect={(rel, staged) => void store.selectDiff(rel, staged)}
        />
        <FileGroupSection
          title="未跟踪 (Untracked)"
          files={snap.untracked}
          staged={false}
          selectedRel={snap.selectedDiff?.rel ?? null}
          selectedStaged={snap.selectedDiff?.staged ?? null}
          actionLabel="+"
          onAction={(rel) => void store.stageFile(rel)}
          onSelect={(rel, staged) => void store.selectDiff(rel, staged)}
        />
        {snap.staged.length === 0 && snap.unstaged.length === 0 && snap.untracked.length === 0 && (
          <div style={{ fontSize: "12px", color: "var(--text-muted)", padding: "6px" }}>
            当前工作区干净，无待提交变更。
          </div>
        )}
      </div>

      {snap.selectedDiff && (
        <>
          <Separator />
          <div style={{ display: "flex", flexDirection: "column", gap: "4px" }}>
            <div style={{ fontSize: "11px", color: "var(--text-muted)", fontFamily: "var(--ol-mono)" }}>
              Diff: {snap.selectedDiff.rel} ({snap.selectedDiff.staged ? "Staged" : "Working"})
            </div>
            <pre
              style={{
                margin: 0,
                padding: "6px",
                borderRadius: "var(--ol-radius)",
                border: "1px solid var(--border-subtle)",
                background: "var(--surface-card)",
                fontFamily: "var(--ol-mono)",
                fontSize: "11px",
                lineHeight: 1.5,
                maxHeight: "220px",
                overflow: "auto",
              }}
            >
              {snap.diffLoading ? (
                <span style={{ color: "var(--text-muted)" }}>加载 Diff 中...</span>
              ) : diffLines.length === 0 ? (
                <span style={{ color: "var(--text-muted)" }}>(无差异内容)</span>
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

      <Separator />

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
            color: "var(--text-secondary)",
            fontSize: "12px",
            fontWeight: 600,
            cursor: "pointer",
          }}
        >
          <span>Worktrees ({snap.worktrees.length})</span>
          <span>{worktreesExpanded ? "▾" : "▸"}</span>
        </button>

        {worktreesExpanded && (
          <div style={{ display: "flex", flexDirection: "column", gap: "4px" }}>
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
                  border: "1px solid var(--border-subtle)",
                  background: "var(--surface-card)",
                  fontSize: "12px",
                }}
              >
                <div style={{ display: "flex", flexDirection: "column", minWidth: 0, flex: 1 }}>
                  <div style={{ display: "flex", alignItems: "center", gap: "6px" }}>
                    <span style={{ fontWeight: 500, color: "var(--text-primary)" }}>
                      {wt.branch || "detached"}
                    </span>
                    {wt.stale && <Badge variant="warning">过期</Badge>}
                    {wt.locked && <Badge variant="default">锁定</Badge>}
                  </div>
                  <span
                    title={wt.path}
                    style={{
                      fontSize: "11px",
                      color: "var(--text-muted)",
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
                  onClick={() => void store.removeWorktree(wt.path)}
                >
                  移除
                </Button>
              </div>
            ))}
          </div>
        )}
      </div>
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
