/**
 * 基于 Radix Dialog 的 `Cmd+P` 文件快搜弹窗（React）。
 * - 实时模糊匹配排序（文件名优先 + 连续命中加权）；
 * - 支持上下方向键移动选中项、Enter 打开文件、Esc 关闭弹窗；
 * - 全部颜色消费 `tokens.css` 语义 CSS 变量（零硬编码十六进制色值）。
 */

import { useEffect, useId, useMemo, useRef, useSyncExternalStore } from "react";
import { AlertCircle, File as FileIcon, RefreshCw } from "lucide-react";
import { ErrorBoundary } from "../../shared/ErrorBoundary";
import { isImeComposing } from "../../shared/keyboard";
import {
  Badge,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogTitle,
  cn,
} from "../../shared/ui";
import { createSearchStore, type SearchStore } from "./searchStore";

export interface QuickOpenDialogProps {
  readonly store?: SearchStore;
  readonly open?: boolean;
  readonly onOpenChange?: (open: boolean) => void;
  readonly workspaceRoot?: string | null;
  readonly onOpenFile?: (absPath: string) => void;
}

function renderMatchedText(text: string, indices: readonly number[]) {
  if (indices.length === 0) {
    return <span>{text}</span>;
  }
  const hitSet = new Set(indices);
  return (
    <>
      {Array.from(text).map((ch, idx) =>
        hitSet.has(idx) ? (
          <mark
            key={idx}
            className="rounded-[2px] bg-[var(--accent-soft)] font-semibold text-[var(--accent-solid)]"
          >
            {ch}
          </mark>
        ) : (
          <span key={idx}>{ch}</span>
        ),
      )}
    </>
  );
}

function QuickOpenDialogContent({
  store: externalStore,
  open: controlledOpen,
  onOpenChange,
  workspaceRoot,
  onOpenFile,
}: QuickOpenDialogProps) {
  const ownedStore = useMemo(
    () => (externalStore ? null : createSearchStore({ initialWorkspaceRoot: workspaceRoot ?? null })),
    [externalStore],
  );
  const store = externalStore ?? ownedStore!;
  const listId = useId();
  const inputRef = useRef<HTMLInputElement | null>(null);
  const listRef = useRef<HTMLUListElement | null>(null);

  useEffect(() => {
    return () => {
      ownedStore?.dispose();
    };
  }, [ownedStore]);

  useEffect(() => {
    if (workspaceRoot !== undefined) {
      store.setWorkspaceRoot(workspaceRoot ?? null);
    }
  }, [store, workspaceRoot]);

  const snap = useSyncExternalStore(store.subscribe, store.getSnapshot, store.getSnapshot);
  const isOpen = controlledOpen ?? snap.quickOpenOpen;

  useEffect(() => {
    if (controlledOpen !== undefined && controlledOpen !== snap.quickOpenOpen) {
      store.setQuickOpenOpen(controlledOpen);
    }
  }, [controlledOpen, snap.quickOpenOpen, store]);

  useEffect(() => {
    if (!isOpen) return;
    const frame = requestAnimationFrame(() => {
      inputRef.current?.focus();
      inputRef.current?.select();
    });
    return () => cancelAnimationFrame(frame);
  }, [isOpen]);

  useEffect(() => {
    if (!isOpen) return;
    const activeEl = listRef.current?.querySelector<HTMLElement>(
      `[data-quick-open-index="${snap.quickOpenSelectedIndex}"]`,
    );
    activeEl?.scrollIntoView({ block: "nearest" });
  }, [isOpen, snap.quickOpenSelectedIndex, snap.quickOpenQuery]);

  const handleOpenChange = (nextOpen: boolean) => {
    store.setQuickOpenOpen(nextOpen);
    onOpenChange?.(nextOpen);
  };

  const confirmSelection = (index?: number) => {
    const target =
      index !== undefined
        ? snap.quickOpenResults[index]?.item ?? null
        : store.getSelectedQuickOpenItem();
    if (!target) return;
    onOpenFile?.(target.path);
    handleOpenChange(false);
  };

  return (
    <Dialog open={isOpen} onOpenChange={handleOpenChange}>
      <DialogContent
        data-testid="quick-open-dialog"
        aria-modal="true"
        className="flex translate-y-0 flex-col overflow-hidden p-0"
      >
        <DialogTitle className="sr-only">快速打开文件</DialogTitle>
        <DialogDescription className="sr-only">
          输入文件名或路径片段进行模糊搜索，使用上下方向键选择，Enter 打开，Esc 关闭。
        </DialogDescription>

        {/* 搜索输入框 */}
        <div className="flex h-[42px] shrink-0 items-center gap-2 border-b border-[var(--ol-line)] px-3.5">
          <input
            ref={inputRef}
            type="text"
            aria-label="快速打开文件搜索框"
            role="combobox"
            aria-expanded={snap.quickOpenResults.length > 0}
            aria-autocomplete="list"
            aria-controls={snap.quickOpenResults.length ? listId : undefined}
            aria-activedescendant={snap.quickOpenResults.length ? listId + "-" + snap.quickOpenSelectedIndex : undefined}
            placeholder="输入文件名以打开…"
            value={snap.quickOpenQuery}
            onChange={(e) => store.setQuickOpenQuery(e.target.value)}
            onKeyDown={(e) => {
              if (isImeComposing(e)) return;
              if (e.key === "ArrowDown") {
                e.preventDefault();
                store.moveQuickOpenSelection(1);
              } else if (e.key === "ArrowUp") {
                e.preventDefault();
                store.moveQuickOpenSelection(-1);
              } else if (e.key === "Enter") {
                e.preventDefault();
                confirmSelection();
              } else if (e.key === "Escape") {
                e.preventDefault();
                handleOpenChange(false);
              }
            }}
            className="h-7 min-w-0 flex-1 bg-transparent text-[14px] text-[var(--text-primary)] outline-none placeholder:text-[var(--text-muted)]"
          />
          {snap.workspaceRoot && (
            <button
              type="button"
              title="刷新文件索引"
              aria-label="刷新文件索引"
              disabled={snap.fileIndexLoading}
              onClick={() => void store.loadFileIndex({ force: true })}
              className="cursor-pointer rounded-[var(--ol-radius)] p-1 text-[var(--text-muted)] hover:bg-[var(--surface-soft)] hover:text-[var(--text-primary)] disabled:opacity-50"
            >
              <RefreshCw size={13} className={cn(snap.fileIndexLoading && "animate-spin")} />
            </button>
          )}
        </div>

        {/* 候选文件列表 */}
        <div className="min-h-0 overflow-y-auto overscroll-contain p-1">
          {snap.fileIndexError && (
            <div
              role="alert"
              className="m-1 flex items-start gap-1.5 rounded-[var(--ol-radius)] border border-[var(--ol-danger-border)] bg-[var(--ol-danger-bg)] px-2.5 py-2 text-[12px] text-[var(--ol-danger)]"
            >
              <AlertCircle size={14} className="mt-0.5 shrink-0" />
              <span>{snap.fileIndexError}</span>
            </div>
          )}

          {!snap.workspaceRoot && !snap.fileIndexError && (
            <div className="px-3 py-6 text-center text-[12.5px] text-[var(--text-muted)]">
              尚未打开工作区，无法快速搜索文件。
            </div>
          )}

          {snap.workspaceRoot && snap.fileIndexLoading && snap.indexedFiles.length === 0 && (
            <div className="px-3 py-6 text-center text-[12.5px] text-[var(--text-muted)]">
              正在构建项目文件索引...
            </div>
          )}

          {snap.workspaceRoot &&
            !snap.fileIndexLoading &&
            !snap.fileIndexError &&
            snap.quickOpenResults.length === 0 && (
              <div className="px-3 py-6 text-center text-[12.5px] text-[var(--text-muted)]">
                未找到匹配的文件。
              </div>
            )}

          {snap.quickOpenResults.length > 0 && (
            <ul id={listId} ref={listRef} role="listbox" aria-label="匹配文件列表" className="m-0 list-none p-0">
              {snap.quickOpenResults.map((entry, idx) => {
                const selected = idx === snap.quickOpenSelectedIndex;
                return (
                  <li key={entry.item.path} id={listId + "-" + idx} role="option" aria-selected={selected}>
                    <button
                      type="button"
                      tabIndex={-1}
                      data-quick-open-index={idx}
                      onMouseMove={() => {
                        if (idx !== snap.quickOpenSelectedIndex) {
                          store.moveQuickOpenSelection(idx - snap.quickOpenSelectedIndex);
                        }
                      }}
                      onClick={() => confirmSelection(idx)}
                      className={cn(
                        "flex h-7 w-full cursor-pointer items-center gap-2 rounded-[6px] px-2.5 py-1 text-left text-[13px] transition-colors",
                        selected
                          ? "bg-[var(--surface-selected)] text-[var(--text-primary)]"
                          : "text-[var(--text-secondary)] hover:bg-[var(--surface-soft)]",
                      )}
                    >
                      <FileIcon size={14} className="shrink-0 text-[var(--text-muted)]" />
                      <span className="truncate font-medium text-[var(--text-primary)]">
                        {renderMatchedText(entry.item.name, entry.nameMatchedIndices)}
                      </span>
                      {entry.item.dir && (
                        <span className="ml-auto min-w-0 max-w-[48%] truncate text-right text-[13px] text-[var(--text-muted)]">
                          {entry.relMatchedIndices.length > 0
                            ? renderMatchedText(entry.item.rel, entry.relMatchedIndices)
                            : entry.item.dir}
                        </span>
                      )}
                    </button>
                  </li>
                );
              })}
            </ul>
          )}
        </div>

        {snap.fileIndexTruncated && (
          <div role="status" className="shrink-0 px-3 py-1.5">
            <Badge variant="warning">索引已截断 · 已索引 {snap.indexedFiles.length} 个文件</Badge>
          </div>
        )}
      </DialogContent>
    </Dialog>
  );
}

export function QuickOpenDialog(props: QuickOpenDialogProps) {
  return (
    <ErrorBoundary scope="quick-open-dialog">
      <QuickOpenDialogContent {...props} />
    </ErrorBoundary>
  );
}
