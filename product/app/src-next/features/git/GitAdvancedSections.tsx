/**
 * Git 进阶交互区组件：合并冲突提示与解决、单文件历史/快照/Blame 查看、
 * Clone 远端仓库表单、保留 Worktree 列表与仓库考古摘要。
 * 全部颜色消费 `tokens.css` 的 `--ol-*` 语义变量（零硬编码十六进制色值）。
 */

import { useState } from "react";
import { Badge, Button } from "../../shared/ui";
import type { ConflictResolution, GitStore, GitStoreState } from "./gitStore";

export interface GitConflictsSectionProps {
  readonly store: GitStore;
  readonly snap: GitStoreState;
}

export function GitConflictsSection({ store, snap }: GitConflictsSectionProps) {
  if (snap.conflicts.length === 0) {
    return null;
  }

  const handleResolve = (rel: string, resolution: ConflictResolution) => {
    void store.resolveConflict(rel, resolution).catch(() => {});
  };

  return (
    <div
      data-ol-git-conflicts="true"
      role="alert"
      style={{
        display: "flex",
        flexDirection: "column",
        gap: "6px",
        padding: "8px",
        borderRadius: "var(--ol-radius)",
        border: "1px solid var(--ol-danger-border)",
        background: "var(--ol-danger-bg)",
      }}
    >
      <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: "6px" }}>
        <span style={{ fontSize: "12px", fontWeight: 600, color: "var(--ol-danger)" }}>
          未解决合并冲突 ({snap.conflicts.length})
        </span>
        <Button
          type="button"
          size="sm"
          variant="ghost"
          onClick={() => void store.loadConflicts().catch(() => {})}
          style={{ fontSize: "11px", padding: "1px 6px", height: "auto" }}
        >
          刷新
        </Button>
      </div>

      {snap.conflicts.map((conflict) => {
        const isSelected = snap.selectedConflictRel === conflict.rel;
        return (
          <div
            key={conflict.rel}
            style={{
              display: "flex",
              flexDirection: "column",
              gap: "4px",
              padding: "5px 6px",
              borderRadius: "var(--ol-radius)",
              border: "1px solid var(--ol-line)",
              background: "var(--ol-card)",
              fontSize: "11px",
            }}
          >
            <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: "6px" }}>
              <span
                title={conflict.rel}
                style={{
                  fontFamily: "var(--ol-mono)",
                  color: "var(--ol-ink)",
                  overflow: "hidden",
                  textOverflow: "ellipsis",
                  whiteSpace: "nowrap",
                  flex: 1,
                }}
              >
                {conflict.rel}
              </span>
              <div style={{ display: "flex", gap: "4px", flexShrink: 0 }}>
                <Button
                  type="button"
                  size="sm"
                  variant="ghost"
                  onClick={() => void store.loadMergeVersions(conflict.rel).catch(() => {})}
                  style={{ fontSize: "10px", padding: "1px 5px", height: "auto" }}
                >
                  对比
                </Button>
                <Button
                  type="button"
                  size="sm"
                  variant="ghost"
                  onClick={() => handleResolve(conflict.rel, "ours")}
                  style={{ fontSize: "10px", padding: "1px 5px", height: "auto", color: "var(--ol-cool)" }}
                >
                  保留 ours
                </Button>
                <Button
                  type="button"
                  size="sm"
                  variant="ghost"
                  onClick={() => handleResolve(conflict.rel, "theirs")}
                  style={{ fontSize: "10px", padding: "1px 5px", height: "auto", color: "var(--ol-warning)" }}
                >
                  采用 theirs
                </Button>
                <Button
                  type="button"
                  size="sm"
                  variant="ghost"
                  onClick={() => handleResolve(conflict.rel, "manual")}
                  style={{ fontSize: "10px", padding: "1px 5px", height: "auto", color: "var(--ol-success)" }}
                >
                  已手解
                </Button>
              </div>
            </div>
            {isSelected && snap.mergeVersions && (
              <div
                style={{
                  display: "grid",
                  gridTemplateColumns: "1fr 1fr",
                  gap: "4px",
                  marginTop: "2px",
                  fontSize: "10px",
                  fontFamily: "var(--ol-mono)",
                }}
              >
                <pre
                  style={{
                    margin: 0,
                    padding: "4px",
                    maxHeight: "90px",
                    overflow: "auto",
                    border: "1px solid var(--ol-line)",
                    borderRadius: "var(--ol-radius)",
                    background: "var(--ol-paper)",
                  }}
                >
                  {`[OURS]\n${snap.mergeVersions.ours || "(空)"}`}
                </pre>
                <pre
                  style={{
                    margin: 0,
                    padding: "4px",
                    maxHeight: "90px",
                    overflow: "auto",
                    border: "1px solid var(--ol-line)",
                    borderRadius: "var(--ol-radius)",
                    background: "var(--ol-paper)",
                  }}
                >
                  {`[THEIRS]\n${snap.mergeVersions.theirs || "(空)"}`}
                </pre>
              </div>
            )}
          </div>
        );
      })}
    </div>
  );
}

export interface GitFileInspectionSectionProps {
  readonly store: GitStore;
  readonly snap: GitStoreState;
}

export function GitFileInspectionSection({ store, snap }: GitFileInspectionSectionProps) {
  if (!snap.fileInspectRel) {
    return null;
  }
  const rel = snap.fileInspectRel;

  return (
    <div
      data-ol-git-file-inspect="true"
      style={{
        display: "flex",
        flexDirection: "column",
        gap: "6px",
        padding: "8px",
        borderRadius: "var(--ol-radius)",
        border: "1px solid var(--ol-line)",
        background: "var(--ol-card)",
        fontSize: "11px",
      }}
    >
      <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: "6px" }}>
        <span
          title={rel}
          style={{
            fontWeight: 600,
            fontFamily: "var(--ol-mono)",
            color: "var(--ol-ink)",
            overflow: "hidden",
            textOverflow: "ellipsis",
            whiteSpace: "nowrap",
          }}
        >
          文件追溯: {rel}
        </span>
        <div style={{ display: "flex", gap: "4px", flexShrink: 0 }}>
          <Button
            type="button"
            size="sm"
            variant="ghost"
            onClick={() => void store.loadFileHistory(rel).catch(() => {})}
            style={{ fontSize: "10px", padding: "1px 5px", height: "auto" }}
          >
            历史
          </Button>
          <Button
            type="button"
            size="sm"
            variant="ghost"
            onClick={() => void store.loadBlame(rel).catch(() => {})}
            style={{ fontSize: "10px", padding: "1px 5px", height: "auto" }}
          >
            Blame
          </Button>
          <Button
            type="button"
            size="sm"
            variant="ghost"
            onClick={() => store.clearFileInspection()}
            style={{ fontSize: "10px", padding: "1px 5px", height: "auto" }}
          >
            关闭
          </Button>
        </div>
      </div>

      {snap.fileHistoryLoading && (
        <div style={{ color: "var(--ol-muted)" }}>读取单文件历史中...</div>
      )}
      {!snap.fileHistoryLoading && snap.fileHistory.length > 0 && (
        <div style={{ display: "flex", flexDirection: "column", gap: "3px", maxHeight: "140px", overflow: "auto" }}>
          {snap.fileHistory.map((item) => (
            <button
              key={item.hash}
              type="button"
              onClick={() => void store.loadFileAt(rel, item.short_hash).catch(() => {})}
              style={{
                display: "flex",
                alignItems: "center",
                gap: "6px",
                textAlign: "left",
                padding: "3px 5px",
                border: "1px solid var(--ol-line)",
                borderRadius: "var(--ol-radius)",
                background:
                  snap.fileSnapshotRev === item.short_hash ? "var(--ol-selected)" : "var(--ol-paper)",
                color: "var(--ol-ink)",
                cursor: "pointer",
                fontSize: "11px",
              }}
            >
              <span style={{ fontFamily: "var(--ol-mono)", color: "var(--ol-cool)", flexShrink: 0 }}>
                {item.short_hash}
              </span>
              <span style={{ overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap", flex: 1 }}>
                {item.message}
              </span>
              <span style={{ color: "var(--ol-muted)", flexShrink: 0 }}>{item.date}</span>
            </button>
          ))}
        </div>
      )}

      {snap.fileSnapshotRev && (
        <pre
          style={{
            margin: 0,
            padding: "5px",
            maxHeight: "140px",
            overflow: "auto",
            borderRadius: "var(--ol-radius)",
            border: "1px solid var(--ol-line)",
            background: "var(--ol-paper)",
            fontFamily: "var(--ol-mono)",
            fontSize: "10px",
            lineHeight: 1.45,
          }}
        >
          {snap.fileSnapshotText || `(版本 ${snap.fileSnapshotRev} 为空或不可读取)`}
        </pre>
      )}

      {snap.blameLoading && <div style={{ color: "var(--ol-muted)" }}>读取 Blame 中...</div>}
      {!snap.blameLoading && snap.blameLines.length > 0 && (
        <div
          data-ol-git-blame="true"
          style={{
            maxHeight: "140px",
            overflow: "auto",
            border: "1px solid var(--ol-line)",
            borderRadius: "var(--ol-radius)",
            background: "var(--ol-paper)",
            fontFamily: "var(--ol-mono)",
            fontSize: "10px",
          }}
        >
          {snap.blameLines.map((row) => (
            <div
              key={`${row.line}:${row.commit}`}
              style={{
                display: "grid",
                gridTemplateColumns: "36px 68px 1fr 72px",
                gap: "6px",
                padding: "1px 5px",
                borderBottom: "1px solid var(--ol-line)",
              }}
            >
              <span style={{ color: "var(--ol-muted)" }}>{row.line}</span>
              <span style={{ color: "var(--ol-cool)" }}>{row.commit}</span>
              <span style={{ overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
                {row.author}
              </span>
              <span style={{ color: "var(--ol-muted)", textAlign: "right" }}>{row.date}</span>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

export interface GitCloneSectionProps {
  readonly store: GitStore;
  readonly snap: GitStoreState;
  readonly onCloned?: (targetPath: string) => void;
}

export function GitCloneSection({ store, snap, onCloned }: GitCloneSectionProps) {
  const [expanded, setExpanded] = useState(false);
  const [repoUrl, setRepoUrl] = useState("");
  const [destDir, setDestDir] = useState("");

  const handleClone = async () => {
    if (!repoUrl.trim() || !destDir.trim()) {
      return;
    }
    try {
      const targetPath = await store.cloneRepository(repoUrl, destDir);
      setRepoUrl("");
      setDestDir("");
      setExpanded(false);
      onCloned?.(targetPath);
    } catch {
      // 错误已写入 store.error
    }
  };

  return (
    <div data-ol-git-clone="true" style={{ display: "flex", flexDirection: "column", gap: "6px" }}>
      <button
        type="button"
        aria-expanded={expanded}
        onClick={() => setExpanded((prev) => !prev)}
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
        <span>Clone 仓库</span>
        <span>{expanded ? "▾" : "▸"}</span>
      </button>

      {expanded && (
        <div style={{ display: "flex", flexDirection: "column", gap: "4px" }}>
          <input
            type="text"
            value={repoUrl}
            onChange={(e) => setRepoUrl(e.target.value)}
            placeholder="远端 URL 或本地路径"
            aria-label="Clone 仓库地址"
            style={{
              padding: "4px 6px",
              borderRadius: "var(--ol-radius)",
              border: "1px solid var(--ol-line)",
              background: "var(--ol-card)",
              color: "var(--ol-ink)",
              fontSize: "11px",
              fontFamily: "var(--ol-mono)",
            }}
          />
          <input
            type="text"
            value={destDir}
            onChange={(e) => setDestDir(e.target.value)}
            placeholder="目标目录（须在工作区内）"
            aria-label="Clone 目标目录"
            style={{
              padding: "4px 6px",
              borderRadius: "var(--ol-radius)",
              border: "1px solid var(--ol-line)",
              background: "var(--ol-card)",
              color: "var(--ol-ink)",
              fontSize: "11px",
              fontFamily: "var(--ol-mono)",
            }}
          />
          <Button
            type="button"
            size="sm"
            variant="secondary"
            disabled={snap.cloning || !repoUrl.trim() || !destDir.trim()}
            onClick={() => void handleClone()}
          >
            {snap.cloning ? "克隆中..." : "开始 Clone"}
          </Button>
        </div>
      )}
    </div>
  );
}

export function GitKeptWorktreesList({ snap }: { readonly snap: GitStoreState }) {
  if (snap.keptWorktrees.length === 0) {
    return null;
  }
  return (
    <div style={{ display: "flex", flexDirection: "column", gap: "4px", marginTop: "4px" }}>
      <div style={{ fontSize: "11px", fontWeight: 600, color: "var(--ol-muted)" }}>
        保留 Worktree ({snap.keptWorktrees.length})
      </div>
      {snap.keptWorktrees.map((kw) => (
        <div
          key={kw.path}
          style={{
            display: "flex",
            alignItems: "center",
            justifyContent: "space-between",
            gap: "6px",
            padding: "4px 6px",
            borderRadius: "var(--ol-radius)",
            border: "1px solid var(--ol-line)",
            background: "var(--ol-card)",
            fontSize: "11px",
          }}
        >
          <div style={{ display: "flex", flexDirection: "column", minWidth: 0, flex: 1 }}>
            <span style={{ color: "var(--ol-ink)", fontWeight: 500 }}>{kw.name}</span>
            <span style={{ color: "var(--ol-muted)", fontFamily: "var(--ol-mono)", fontSize: "10px" }}>
              {kw.branch || kw.kind}
            </span>
          </div>
          <div style={{ display: "flex", alignItems: "center", gap: "4px", flexShrink: 0 }}>
            {kw.uncommitted > 0 && <Badge variant="warning">未提交 {kw.uncommitted}</Badge>}
            {kw.ahead > 0 && <Badge variant="default">↑{kw.ahead}</Badge>}
          </div>
        </div>
      ))}
    </div>
  );
}

export function GitArchaeologySection({ store, snap }: { readonly store: GitStore; readonly snap: GitStoreState }) {
  const [expanded, setExpanded] = useState(false);

  const handleToggle = () => {
    const next = !expanded;
    setExpanded(next);
    if (next && !snap.archaeology && snap.root) {
      void store.loadArchaeology().catch(() => {});
    }
  };

  return (
    <div data-ol-git-archaeology="true" style={{ display: "flex", flexDirection: "column", gap: "6px" }}>
      <button
        type="button"
        onClick={handleToggle}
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
        <span>仓库考古</span>
        <span>{expanded ? "▾" : "▸"}</span>
      </button>

      {expanded && (
        <div
          style={{
            display: "flex",
            flexDirection: "column",
            gap: "4px",
            padding: "6px",
            borderRadius: "var(--ol-radius)",
            border: "1px solid var(--ol-line)",
            background: "var(--ol-card)",
            fontSize: "11px",
          }}
        >
          {!snap.archaeology ? (
            <span style={{ color: "var(--ol-muted)" }}>暂未加载或非有效仓库</span>
          ) : (
            <>
              <div style={{ color: "var(--ol-ink)" }}>总提交数：{snap.archaeology.total}</div>
              {snap.archaeology.oldest && (
                <div style={{ color: "var(--ol-muted)" }}>
                  最早：{snap.archaeology.oldest.short_hash} ({snap.archaeology.oldest.date})
                </div>
              )}
              {snap.archaeology.hot.length > 0 && (
                <div style={{ display: "flex", flexDirection: "column", gap: "2px" }}>
                  <span style={{ color: "var(--ol-muted)" }}>高频变更文件：</span>
                  {snap.archaeology.hot.slice(0, 5).map((item) => (
                    <div
                      key={item.path}
                      style={{
                        display: "flex",
                        justifyContent: "space-between",
                        fontFamily: "var(--ol-mono)",
                        fontSize: "10px",
                      }}
                    >
                      <span style={{ overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
                        {item.path}
                      </span>
                      <span style={{ color: "var(--ol-cool)" }}>{item.count}</span>
                    </div>
                  ))}
                </div>
              )}
            </>
          )}
        </div>
      )}
    </div>
  );
}
