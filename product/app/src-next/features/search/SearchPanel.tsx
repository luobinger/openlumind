/**
 * IDE 侧栏全局搜索/替换面板（React）。
 * - 分组展示文件与行号高亮片段，支持替换预览与批量替换（`replace_in_project` / 过滤后逐文件替换）；
 * - 点击任意命中行回调 `onOpenLocation(absPath, line, col)`；
 * - 全部颜色消费 `tokens.css` 语义 CSS 变量（零硬编码十六进制色值），外包 `<ErrorBoundary scope="search-panel" />`。
 */

import { useEffect, useMemo, useState, useSyncExternalStore } from "react";
import {
  AlertCircle,
  CaseSensitive,
  ChevronDown,
  ChevronRight,
  ChevronsDownUp,
  ChevronsUpDown,
  File as FileIcon,
  Regex,
  ReplaceAll,
  Search,
  SlidersHorizontal,
  WholeWord,
  X,
} from "lucide-react";
import { ErrorBoundary } from "../../shared/ErrorBoundary";
import { Badge, Button, cn } from "../../shared/ui";
import { createSearchStore, type SearchStore } from "./searchStore";
import type { SearchMatchMode } from "./types";

export interface SearchPanelProps {
  readonly store?: SearchStore;
  readonly workspaceRoot?: string | null;
  readonly onOpenLocation?: (absPath: string, line: number, column: number) => void;
  readonly className?: string;
}

function renderHighlightedLine(
  lineText: string,
  start: number,
  end: number,
  replacePreview?: string | null,
) {
  const safeStart = Math.max(0, Math.min(start, lineText.length));
  const safeEnd = Math.max(safeStart, Math.min(end, lineText.length));
  const before = lineText.slice(0, safeStart);
  const matched = lineText.slice(safeStart, safeEnd);
  const after = lineText.slice(safeEnd);

  if (!matched) {
    return <span>{lineText}</span>;
  }

  return (
    <>
      <span>{before}</span>
      <mark
        className={cn(
          "rounded-[2px] px-0.5 font-medium",
          replacePreview != null
            ? "bg-[var(--ol-danger-bg)] text-[var(--ol-danger)] line-through"
            : "bg-[var(--accent-soft)] text-[var(--text-primary)]",
        )}
      >
        {matched}
      </mark>
      {replacePreview != null && replacePreview.length > 0 && (
        <span className="ml-0.5 rounded-[2px] bg-[var(--ol-success-bg)] px-0.5 font-medium text-[var(--ol-success)]">
          {replacePreview}
        </span>
      )}
      <span>{after}</span>
    </>
  );
}

function SearchPanelContent({
  store: externalStore,
  workspaceRoot,
  onOpenLocation,
  className,
}: SearchPanelProps) {
  const ownedStore = useMemo(
    () => (externalStore ? null : createSearchStore({ initialWorkspaceRoot: workspaceRoot ?? null })),
    [externalStore],
  );
  const store = externalStore ?? ownedStore!;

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
  const [showReplace, setShowReplace] = useState(true);
  const [showFilters, setShowFilters] = useState(false);
  const [confirmingReplace, setConfirmingReplace] = useState(false);

  useEffect(() => {
    setConfirmingReplace(false);
  }, [snap.workspaceRoot, snap.includeGlob, snap.excludeGlob, snap.caseSensitive]);

  const toggleMode = (target: SearchMatchMode) => {
    store.setMode(snap.mode === target ? "plain" : target, { immediate: true });
    setConfirmingReplace(false);
  };

  const handleReplaceSubmit = async () => {
    if (!confirmingReplace) {
      setConfirmingReplace(true);
      return;
    }
    setConfirmingReplace(false);
    await store.replaceAll();
  };

  const showReplacePreview = showReplace && snap.mode === "plain" && snap.replaceText.length > 0;
  const allExpanded = snap.files.length > 0 && snap.files.every((f) => f.expanded);

  return (
    <div
      data-testid="search-panel"
      className={cn(
        "flex min-h-0 min-w-0 flex-1 flex-col gap-2 overflow-hidden px-3 pt-2.5 pb-2 text-[12px] text-[var(--ol-text)]",
        className,
      )}
    >
      {/* 搜索输入与模式开关（两行自适应布局，适配 220px-300px 窄栏） */}
      <div className="flex min-w-0 flex-col gap-1.5">
        {/* 搜索框始终用满整行，替换开关与匹配选项共同换行。 */}
        <div className="flex min-w-0 items-center gap-1">
          <form
            className="flex min-w-0 flex-1 items-center gap-1 rounded-[var(--ol-radius)] border border-[var(--ol-line)] bg-[var(--ol-card)] px-2 focus-within:border-[var(--ol-jade)]"
            onSubmit={(e) => {
              e.preventDefault();
              void store.runSearch();
            }}
          >
            <Search size={13} className="shrink-0 text-[var(--ol-muted)]" />
            <input
              type="text"
              aria-label="搜索关键字"
              autoFocus
              placeholder="在文件夹中搜索…"
              value={snap.query}
              onChange={(e) => {
                setConfirmingReplace(false);
                store.setQuery(e.target.value);
              }}
              className="h-[30px] min-w-0 flex-1 bg-transparent text-[13px] text-[var(--ol-ink)] outline-none placeholder:text-[var(--ol-muted)]"
            />
            {snap.query && (
              <button
                type="button"
                title="清空搜索"
                aria-label="清空搜索"
                onClick={() => {
                  setConfirmingReplace(false);
                  store.clearSearch();
                }}
                className="shrink-0 cursor-pointer rounded p-0.5 text-[var(--ol-muted)] hover:text-[var(--ol-ink)]"
              >
                <X size={12} />
              </button>
            )}
          </form>
        </div>

        {/* 第 2 行：紧凑工具栏（左 Aa / ab / .* 标志位，右 文件过滤 切换） */}
        <div
          data-testid="search-toolbar"
          className="flex min-w-0 flex-wrap items-center justify-between gap-1"
        >
          <div className="flex shrink-0 items-center gap-1">
            <button
              type="button"
              title={showReplace ? "收起替换" : "展开替换"}
              aria-label={showReplace ? "收起替换" : "展开替换"}
              onClick={() => {
                setShowReplace((prev) => !prev);
                setConfirmingReplace(false);
              }}
              aria-expanded={showReplace}
              className="flex h-6 w-6 shrink-0 cursor-pointer items-center justify-center rounded-[var(--ol-radius)] text-[var(--ol-muted)] hover:bg-[var(--ol-hover)] hover:text-[var(--ol-ink)]"
            >
              {showReplace ? <ChevronDown size={13} /> : <ChevronRight size={13} />}
            </button>
            <button
              type="button"
              title="区分大小写"
              aria-label="区分大小写"
              aria-pressed={snap.caseSensitive}
              onClick={() => store.setCaseSensitive(!snap.caseSensitive, { immediate: true })}
              className={cn(
                "flex h-6 shrink-0 cursor-pointer items-center justify-center rounded-[var(--ol-radius)] border px-1.5 transition-colors",
                snap.caseSensitive
                  ? "border-[var(--ol-cool)] bg-[var(--ol-cool-bg)] text-[var(--ol-cool)]"
                  : "border-transparent text-[var(--ol-muted)] hover:bg-[var(--ol-hover)] hover:text-[var(--ol-ink)]",
              )}
            >
              <CaseSensitive size={13} />
            </button>
            <button
              type="button"
              title="整词匹配"
              aria-label="整词匹配"
              aria-pressed={snap.mode === "word"}
              onClick={() => toggleMode("word")}
              className={cn(
                "flex h-6 shrink-0 cursor-pointer items-center justify-center rounded-[var(--ol-radius)] border px-1.5 transition-colors",
                snap.mode === "word"
                  ? "border-[var(--ol-cool)] bg-[var(--ol-cool-bg)] text-[var(--ol-cool)]"
                  : "border-transparent text-[var(--ol-muted)] hover:bg-[var(--ol-hover)] hover:text-[var(--ol-ink)]",
              )}
            >
              <WholeWord size={13} />
            </button>
            <button
              type="button"
              title="正则表达式"
              aria-label="正则表达式"
              aria-pressed={snap.mode === "regex"}
              onClick={() => toggleMode("regex")}
              className={cn(
                "flex h-6 shrink-0 cursor-pointer items-center justify-center rounded-[var(--ol-radius)] border px-1.5 transition-colors",
                snap.mode === "regex"
                  ? "border-[var(--ol-cool)] bg-[var(--ol-cool-bg)] text-[var(--ol-cool)]"
                  : "border-transparent text-[var(--ol-muted)] hover:bg-[var(--ol-hover)] hover:text-[var(--ol-ink)]",
              )}
            >
              <Regex size={13} />
            </button>
          </div>

          <button
            type="button"
            title="文件过滤 (glob)"
            aria-label="文件过滤"
            aria-pressed={showFilters}
            onClick={() => setShowFilters((prev) => !prev)}
            className={cn(
              "flex h-6 shrink-0 cursor-pointer items-center gap-1 rounded-[var(--ol-radius)] border px-1.5 text-[11px] whitespace-nowrap transition-colors",
              showFilters || snap.includeGlob || snap.excludeGlob
                ? "border-[var(--ol-cool)] bg-[var(--ol-cool-bg)] text-[var(--ol-cool)]"
                : "border-transparent text-[var(--ol-muted)] hover:bg-[var(--ol-hover)] hover:text-[var(--ol-ink)]",
            )}
          >
            <SlidersHorizontal size={12} />
            <span>过滤</span>
          </button>
        </div>

        {/* 批量替换输入 */}
        {showReplace && (
          <div className="flex min-w-0 flex-wrap items-center gap-1">
            <input
              type="text"
              aria-label="替换为"
              placeholder="替换为…"
              value={snap.replaceText}
              onChange={(e) => {
                setConfirmingReplace(false);
                store.setReplaceText(e.target.value);
              }}
              className="h-7 min-w-[56px] flex-1 rounded-[var(--ol-radius)] border border-[var(--ol-line)] bg-[var(--ol-card)] px-2 text-[12px] text-[var(--ol-ink)] outline-none focus:border-[var(--ol-jade)] placeholder:text-[var(--ol-muted)]"
            />
            <Button
              size="sm"
              variant={confirmingReplace ? "danger" : "secondary"}
              disabled={!snap.query || !snap.workspaceRoot || snap.replacing || snap.searching || snap.mode !== "plain"}
              onClick={() => void handleReplaceSubmit()}
              className="h-7 shrink-0 gap-1 px-1.5 text-[11px] whitespace-nowrap"
              title={
                snap.mode !== "plain"
                  ? "批量替换仅支持纯文本模式"
                  : confirmingReplace
                    ? "再次点击确认替换全部"
                    : "替换全部匹配项"
              }
            >
              <ReplaceAll size={12} />
              {snap.replacing ? "替换中..." : confirmingReplace ? "确认替换" : "全部替换"}
            </Button>
          </div>
        )}

        {/* Glob 过滤 */}
        {showFilters && (
          <div className="flex min-w-0 flex-col gap-1">
            <input
              type="text"
              aria-label="包含文件 glob"
              placeholder="包含文件（如 *.ts, src/**）"
              value={snap.includeGlob}
              onChange={(e) => store.setIncludeGlob(e.target.value)}
              className="h-6 w-full min-w-0 rounded-[var(--ol-radius)] border border-[var(--ol-line)] bg-[var(--ol-card)] px-2 font-mono text-[11px] text-[var(--ol-ink)] outline-none focus:border-[var(--ol-jade)] placeholder:text-[var(--ol-muted)]"
            />
            <input
              type="text"
              aria-label="排除文件 glob"
              placeholder="排除文件（如 *.test.*, dist/**）"
              value={snap.excludeGlob}
              onChange={(e) => store.setExcludeGlob(e.target.value)}
              className="h-6 w-full min-w-0 rounded-[var(--ol-radius)] border border-[var(--ol-line)] bg-[var(--ol-card)] px-2 font-mono text-[11px] text-[var(--ol-ink)] outline-none focus:border-[var(--ol-jade)] placeholder:text-[var(--ol-muted)]"
            />
          </div>
        )}
      </div>

      {/* 替换结果与状态摘要 */}
      {snap.lastReplace && (
        <div
          data-testid="search-replace-summary"
          className="rounded-[var(--ol-radius)] border border-[var(--ol-success-border)] bg-[var(--ol-success-bg)] px-2.5 py-1.5 text-[11.5px] text-[var(--ol-success)]"
        >
          已完成替换：共修改 {snap.lastReplace.filesChanged} 个文件、替换 {snap.lastReplace.replacements} 处
          {snap.lastReplace.scope === "filtered_files" ? "（仅过滤后文件）" : ""}。
        </div>
      )}

      {snap.error && (
        <div
          role="alert"
          className="flex items-start gap-1.5 rounded-[var(--ol-radius)] border border-[var(--ol-danger-border)] bg-[var(--ol-danger-bg)] px-2.5 py-1.5 text-[11.5px] text-[var(--ol-danger)]"
        >
          <AlertCircle size={13} className="mt-0.5 shrink-0" />
          <span className="break-all">{snap.error}</span>
        </div>
      )}

      {snap.hasSearched && !snap.error && (
        <div className="flex items-center justify-between gap-2 px-1 text-[11px] text-[var(--text-muted)]">
          <div className="flex flex-wrap items-center gap-1.5">
            <span>
              {snap.totalMatches} 处匹配 · {snap.files.length} 个文件
            </span>
            {snap.scannedFiles > 0 && <span>（已扫描 {snap.scannedFiles}）</span>}
            {snap.truncated && <Badge variant="warning">结果已截断</Badge>}
            {snap.sizeSkipped > 0 && <Badge variant="muted">跳过大文件 {snap.sizeSkipped}</Badge>}
          </div>
          {snap.files.length > 0 && (
            <button
              type="button"
              title={allExpanded ? "全部折叠" : "全部展开"}
              aria-label={allExpanded ? "全部折叠" : "全部展开"}
              onClick={() => store.setAllFilesExpanded(!allExpanded)}
              className="cursor-pointer rounded p-0.5 text-[var(--text-muted)] hover:bg-[var(--surface-soft)] hover:text-[var(--text-primary)]"
            >
              {allExpanded ? <ChevronsDownUp size={13} /> : <ChevronsUpDown size={13} />}
            </button>
          )}
        </div>
      )}

      {/* 分组结果列表 */}
      <div className="min-h-[70px] flex-1 overflow-y-auto pr-0.5">
        {!snap.workspaceRoot && !snap.error && (
          <div className="rounded-[var(--ol-radius)] border border-dashed border-[var(--border-subtle)] p-4 text-center text-[12px] text-[var(--text-muted)]">
            请先打开工作区文件夹，再执行全局搜索与替换。
          </div>
        )}

        {snap.workspaceRoot && snap.searching && (
          <div className="px-2 py-4 text-center text-[12px] text-[var(--text-muted)]">
            正在检索项目文件...
          </div>
        )}

        {snap.workspaceRoot && !snap.searching && snap.hasSearched && snap.files.length === 0 && !snap.error && (
          <div className="px-2 py-4 text-center text-[12px] text-[var(--text-muted)]">
            未找到匹配结果。
          </div>
        )}

        {snap.workspaceRoot && !snap.searching && !snap.hasSearched && !snap.error && (
          <div className="px-2 py-4 text-center text-[12px] text-[var(--text-muted)]">
            输入关键字即可搜索工作区内容，展开左侧箭头可批量预览替换。
          </div>
        )}

        {snap.files.length > 0 && (
          <ul className="m-0 flex list-none flex-col gap-1 p-0">
            {snap.files.map((file) => {
              const dir = file.rel.includes("/") ? file.rel.slice(0, file.rel.lastIndexOf("/")) : "";
              return (
                <li key={file.path} className="flex flex-col">
                  <button
                    type="button"
                    onClick={() => store.toggleFileExpanded(file.path)}
                    className="flex w-full cursor-pointer items-center justify-between gap-1.5 rounded-[var(--ol-radius)] px-1.5 py-1 text-left hover:bg-[var(--surface-soft)]"
                  >
                    <span className="flex min-w-0 items-center gap-1">
                      {file.expanded ? (
                        <ChevronDown size={13} className="shrink-0 text-[var(--text-muted)]" />
                      ) : (
                        <ChevronRight size={13} className="shrink-0 text-[var(--text-muted)]" />
                      )}
                      <FileIcon size={12} className="shrink-0 text-[var(--text-muted)]" />
                      <span className="truncate font-medium text-[var(--text-primary)]">
                        {file.name}
                      </span>
                      {dir && (
                        <span className="truncate text-[11px] text-[var(--text-muted)]">
                          {dir}
                        </span>
                      )}
                    </span>
                    <Badge variant="muted">{file.matches.length}</Badge>
                  </button>

                  {file.expanded && (
                    <ul className="m-0 flex list-none flex-col gap-0.5 py-0.5 pl-5 pr-0">
                      {file.matches.map((match, idx) => (
                        <li key={`${file.path}:${match.line}:${match.column}:${idx}`}>
                          <button
                            type="button"
                            onClick={() => onOpenLocation?.(file.path, match.line, match.column)}
                            className="flex w-full cursor-pointer items-baseline gap-2 rounded-[var(--ol-radius)] px-1.5 py-1 text-left font-mono text-[11.5px] text-[var(--text-secondary)] hover:bg-[var(--surface-soft)]"
                          >
                            <span className="w-8 shrink-0 text-right text-[10.5px] text-[var(--text-muted)]">
                              {match.line}
                            </span>
                            <span className="min-w-0 flex-1 truncate">
                              {renderHighlightedLine(
                                match.text,
                                match.start,
                                match.end,
                                showReplacePreview ? snap.replaceText : null,
                              )}
                            </span>
                          </button>
                        </li>
                      ))}
                    </ul>
                  )}
                </li>
              );
            })}
          </ul>
        )}
      </div>
    </div>
  );
}

export function SearchPanel(props: SearchPanelProps) {
  return (
    <ErrorBoundary scope="search-panel">
      <SearchPanelContent {...props} />
    </ErrorBoundary>
  );
}
