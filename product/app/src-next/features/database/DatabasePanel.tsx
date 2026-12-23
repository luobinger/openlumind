/**
 * 真实数据库查询面板（React）。
 * - 依赖边界：仅消费本目录 `dbStore`、`core/ipc` 类型、`shared/ErrorBoundary`、`shared/ui` 与 `lucide-react`；
 * - 严格全 `--ol-*` 语义变量（零硬编码十六进制色值）；
 * - 零假数据：不伪造表清单或结果行，未连接桌面端时诚实提示需连接桌面后端。
 */

import { isImeComposing } from "../../shared/keyboard";
import {
  useEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
  type KeyboardEvent,
} from "react";
import {
  AlertCircle,
  Check,
  Clock,
  Database,
  FolderOpen,
  History,
  Play,
  ShieldAlert,
  Table2,
  Trash2,
  X,
} from "lucide-react";
import type { JsonValue } from "../../core/ipc";
import { ErrorBoundary } from "../../shared/ErrorBoundary";
import { Badge, Button, cn } from "../../shared/ui";
import {
  createDatabaseStore,
  isMutatingSql,
  MAX_DB_QUERY_LIMIT,
  PREVIEW_NOT_CONNECTED_MESSAGE,
  type DatabaseHistoryEntry,
  type DatabaseQueryResult,
  type DatabaseStore,
} from "./dbStore";

export interface DatabasePanelProps {
  readonly store?: DatabaseStore;
  readonly initialDbPath?: string | null;
  readonly onPickDbFile?: () => Promise<string | null | undefined> | string | null | undefined;
  readonly onClose?: () => void;
  readonly className?: string;
}

const LIMIT_OPTIONS = [100, 500, 1000, MAX_DB_QUERY_LIMIT] as const;

function formatCellValue(value: JsonValue | undefined): string {
  if (value === null || value === undefined) {
    return "NULL";
  }
  if (typeof value === "string") {
    return value;
  }
  if (typeof value === "number" || typeof value === "boolean") {
    return String(value);
  }
  try {
    return JSON.stringify(value);
  } catch {
    return String(value);
  }
}

function formatHistoryTime(ts: number): string {
  const d = new Date(ts);
  return `${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}:${String(d.getSeconds()).padStart(2, "0")}`;
}

function truncateSql(sql: string, maxLen = 72): string {
  const singleLine = sql.replace(/\s+/g, " ").trim();
  if (singleLine.length <= maxLen) return singleLine;
  return `${singleLine.slice(0, maxLen)}…`;
}

function isSqliteMasterResult(result: DatabaseQueryResult | null): boolean {
  if (!result || result.kind !== "rows") return false;
  return (
    result.columns.includes("name") &&
    result.columns.includes("type") &&
    /sqlite_master/i.test(result.sql)
  );
}

function DatabasePanelContent({
  store: externalStore,
  initialDbPath,
  onPickDbFile,
  onClose,
  className,
}: DatabasePanelProps) {
  const ownedStore = useMemo(
    () =>
      externalStore
        ? null
        : createDatabaseStore({
            initialDbPath: initialDbPath ?? undefined,
          }),
    [externalStore, initialDbPath],
  );
  const store = externalStore ?? ownedStore!;

  useEffect(() => {
    return () => {
      ownedStore?.dispose();
    };
  }, [ownedStore]);

  const snap = useSyncExternalStore(store.subscribe, store.getSnapshot, store.getSnapshot);
  const [historyOpen, setHistoryOpen] = useState(false);
  const [recentOpen, setRecentOpen] = useState(false);
  const [picking, setPicking] = useState(false);
  const historyRef = useRef<HTMLDivElement>(null);
  const recentRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (initialDbPath && !snap.dbPath) {
      store.setDbPath(initialDbPath);
    }
  }, [initialDbPath, snap.dbPath, store]);

  useEffect(() => {
    if (!historyOpen && !recentOpen) return;
    const handlePointerDown = (event: PointerEvent) => {
      const target = event.target as Node | null;
      if (historyOpen && historyRef.current && !historyRef.current.contains(target)) {
        setHistoryOpen(false);
      }
      if (recentOpen && recentRef.current && !recentRef.current.contains(target)) {
        setRecentOpen(false);
      }
    };
    const handleKeyDown = (event: globalThis.KeyboardEvent) => {
      if (event.key === "Escape" && !isImeComposing(event)) {
        event.preventDefault();
        setHistoryOpen(false);
        setRecentOpen(false);
      }
    };
    document.addEventListener("pointerdown", handlePointerDown);
    document.addEventListener("keydown", handleKeyDown);
    return () => {
      document.removeEventListener("pointerdown", handlePointerDown);
      document.removeEventListener("keydown", handleKeyDown);
    };
  }, [historyOpen, recentOpen]);

  const sqlWillMutate = useMemo(() => {
    if (snap.driver === "redis" || snap.driver === "mongodb" || snap.driver === "elastic") {
      return false;
    }
    return isMutatingSql(snap.sql);
  }, [snap.driver, snap.sql]);

  const canInspectTables = isSqliteMasterResult(snap.result);
  const nameColIndex = canInspectTables ? snap.result!.columns.indexOf("name") : -1;

  const handlePickFile = async () => {
    if (!onPickDbFile || picking) return;
    setPicking(true);
    try {
      const picked = await onPickDbFile();
      if (typeof picked === "string" && picked.trim()) {
        store.clearError();
        store.setDbPath(picked.trim());
        store.addRecentPath(picked.trim());
      }
    } catch (error) {
      const message =
        error instanceof Error && error.message.trim()
          ? error.message.trim()
          : String(error ?? "").trim() || "未知错误";
      store.reportError(`选择数据库文件失败：${message}`);
    } finally {
      setPicking(false);
    }
  };

  const handleEditorKeyDown = (event: KeyboardEvent<HTMLTextAreaElement>) => {
    if ((event.metaKey || event.ctrlKey) && event.key === "Enter") {
      event.preventDefault();
      if (!snap.loading) {
        void store.executeQuery();
      }
    }
  };

  const handleSelectHistory = (entry: DatabaseHistoryEntry) => {
    store.setDbPath(entry.path);
    store.setDriver(entry.driver);
    store.setSql(entry.sql);
    setHistoryOpen(false);
  };

  return (
    <div
      data-ol-database-panel="true"
      className={cn(
        "flex min-h-0 flex-1 flex-col gap-2.5 overflow-y-auto overscroll-contain bg-[var(--ol-paper)] p-3 text-[12px] text-[var(--ol-text)]",
        className,
      )}
    >
      {/* 头部标题栏 */}
      <div className="sticky top-0 z-30 flex shrink-0 items-center justify-between gap-2 border-b border-[var(--ol-line)] bg-[var(--ol-paper)] pb-2">
        <div className="flex min-w-0 items-center gap-1.5 font-medium text-[var(--ol-ink)]">
          <Database className="h-3.5 w-3.5 shrink-0 text-[var(--ol-muted)]" />
          <span className="truncate">数据库工具</span>
          <Badge variant={snap.desktopRuntime ? "success" : "muted"}>
            {snap.desktopRuntime ? "桌面后端" : "预览模式"}
          </Badge>
        </div>
        {onClose && (
          <Button
            type="button"
            size="sm"
            variant="ghost"
            aria-label="关闭数据库面板"
            title="关闭数据库面板"
            onClick={onClose}
            className="h-6 w-6 p-0"
          >
            <X className="h-3.5 w-3.5" />
          </Button>
        )}
      </div>

      {/* 非 Tauri 预览态诚实提示 */}
      {!snap.desktopRuntime && (
        <div
          role="status"
          data-ol-db-preview-notice="true"
          className="flex items-start gap-2 rounded-[6px] border border-[var(--ol-line)] bg-[var(--ol-rail)] px-2.5 py-2 text-[11.5px] leading-relaxed text-[var(--ol-muted)]"
        >
          <AlertCircle className="mt-0.5 h-3.5 w-3.5 shrink-0 text-[var(--ol-warning)]" />
          <span>{PREVIEW_NOT_CONNECTED_MESSAGE}</span>
        </div>
      )}

      {/* 顶部连接与快捷工具栏 */}
      <div className="flex flex-col gap-1.5">
        <div className="flex items-center gap-1.5">
          <div ref={recentRef} className="relative min-w-0 flex-1">
            <input
              type="text"
              value={snap.dbPath}
              onChange={(event) => store.setDbPath(event.target.value)}
              onFocus={() => {
                if (snap.recentPaths.length > 0) setRecentOpen(true);
              }}
              placeholder="输入 SQLite 文件路径（或 sqlite:// URL）"
              aria-label="数据库文件路径"
              className="h-7 w-full rounded-[6px] border border-[var(--ol-line)] bg-[var(--ol-well)] px-2 text-[12px] text-[var(--ol-ink)] placeholder:text-[var(--ol-muted)] focus:border-[var(--ol-cool)] focus:outline-none"
            />
            {recentOpen && snap.recentPaths.length > 0 && (
              <div
                role="listbox"
                aria-label="最近连接的数据库"
                className="absolute top-full right-0 left-0 z-20 mt-1 max-h-48 overflow-y-auto rounded-[6px] border border-[var(--ol-line)] bg-[var(--ol-paper)] p-1 shadow-md"
              >
                <div className="px-2 py-1 text-[10.5px] font-medium text-[var(--ol-muted)]">
                  最近打开
                </div>
                {snap.recentPaths.map((path) => (
                  <div
                    key={path}
                    className="group flex items-center justify-between gap-1 rounded-[4px] px-2 py-1 hover:bg-[var(--ol-hover)]"
                  >
                    <button
                      type="button"
                      onClick={() => {
                        store.setDbPath(path);
                        setRecentOpen(false);
                      }}
                      className="min-w-0 flex-1 truncate text-left text-[11.5px] text-[var(--ol-text)]"
                      title={path}
                    >
                      {path}
                    </button>
                    <button
                      type="button"
                      aria-label={`移除最近路径 ${path}`}
                      onClick={(event) => {
                        event.stopPropagation();
                        store.removeRecentPath(path);
                      }}
                      className="shrink-0 rounded p-0.5 text-[var(--ol-muted)] opacity-0 hover:text-[var(--ol-danger)] group-hover:opacity-100"
                    >
                      <X className="h-3 w-3" />
                    </button>
                  </div>
                ))}
              </div>
            )}
          </div>

          {onPickDbFile && (
            <Button
              type="button"
              size="sm"
              variant="secondary"
              disabled={picking}
              onClick={() => void handlePickFile()}
              className="h-7 shrink-0 gap-1 px-2 text-[11.5px]"
              title="选择本地数据库文件"
            >
              <FolderOpen className="h-3.5 w-3.5" />
              <span>选择文件</span>
            </Button>
          )}
        </div>

        <div className="flex flex-wrap items-center justify-between gap-1.5">
          <div className="flex items-center gap-1.5">
            <Button
              type="button"
              size="sm"
              variant="secondary"
              disabled={!snap.desktopRuntime || snap.loading || !snap.dbPath.trim()}
              onClick={() => void store.listTables()}
              className="h-7 gap-1 px-2 text-[11.5px]"
              title="查询 sqlite_master 列出所有表与视图"
            >
              <Table2 className="h-3.5 w-3.5" />
              <span>表清单</span>
            </Button>

            <div ref={historyRef} className="relative">
              <Button
                type="button"
                size="sm"
                variant="secondary"
                aria-expanded={historyOpen}
                onClick={() => setHistoryOpen((prev) => !prev)}
                className="h-7 gap-1 px-2 text-[11.5px]"
                title="查看执行历史"
              >
                <History className="h-3.5 w-3.5" />
                <span>历史{snap.history.length > 0 ? ` (${snap.history.length})` : ""}</span>
              </Button>
              {historyOpen && (
                <div
                  role="menu"
                  aria-label="SQL 执行历史"
                  className="absolute top-full -left-16 z-20 mt-1 flex max-h-64 w-80 max-w-[76vw] flex-col overflow-hidden rounded-[6px] border border-[var(--ol-line)] bg-[var(--ol-paper)] shadow-md"
                >
                  <div className="flex items-center justify-between border-b border-[var(--ol-line)] px-2.5 py-1.5">
                    <span className="text-[11px] font-medium text-[var(--ol-muted)]">
                      执行历史
                    </span>
                    {snap.history.length > 0 && (
                      <button
                        type="button"
                        onClick={() => {
                          store.clearHistory();
                          setHistoryOpen(false);
                        }}
                        className="inline-flex items-center gap-1 text-[11px] text-[var(--ol-muted)] hover:text-[var(--ol-danger)]"
                      >
                        <Trash2 className="h-3 w-3" />
                        <span>清空</span>
                      </button>
                    )}
                  </div>
                  <div className="flex-1 overflow-y-auto p-1">
                    {snap.history.length === 0 ? (
                      <div className="px-2 py-4 text-center text-[11.5px] text-[var(--ol-muted)]">
                        暂无执行记录
                      </div>
                    ) : (
                      snap.history.map((entry) => (
                        <button
                          key={entry.id}
                          type="button"
                          onClick={() => handleSelectHistory(entry)}
                          className="flex w-full flex-col gap-0.5 rounded-[4px] px-2 py-1.5 text-left hover:bg-[var(--ol-hover)]"
                        >
                          <div className="flex items-center justify-between gap-2 text-[10.5px] text-[var(--ol-muted)]">
                            <span className="inline-flex items-center gap-1">
                              <Clock className="h-3 w-3" />
                              {formatHistoryTime(entry.executedAt)}
                            </span>
                            <span
                              className={
                                entry.ok ? "text-[var(--ol-success)]" : "text-[var(--ol-danger)]"
                              }
                            >
                              {entry.ok
                                ? entry.rowCount !== null
                                  ? `${entry.rowCount} 行`
                                  : `影响 ${entry.rowsAffected ?? 0} 行`
                                : "失败"}
                            </span>
                          </div>
                          <code className="truncate font-mono text-[11px] text-[var(--ol-ink)]">
                            {truncateSql(entry.sql)}
                          </code>
                        </button>
                      ))
                    )}
                  </div>
                </div>
              )}
            </div>
          </div>

          <div className="flex items-center gap-1.5">
            <label className="inline-flex items-center gap-1 text-[11px] text-[var(--ol-muted)]">
              <span>上限</span>
              <select
                value={snap.limit}
                onChange={(event) => store.setLimit(Number(event.target.value))}
                aria-label="最大返回行数"
                className="h-7 rounded-[6px] border border-[var(--ol-line)] bg-[var(--ol-well)] px-1.5 text-[11.5px] text-[var(--ol-text)] focus:border-[var(--ol-cool)] focus:outline-none"
              >
                {LIMIT_OPTIONS.map((opt) => (
                  <option key={opt} value={opt}>
                    {opt} 行
                  </option>
                ))}
              </select>
            </label>
          </div>
        </div>
      </div>

      {/* SQL 编辑区 */}
      <div className="flex flex-col gap-1.5 rounded-[6px] border border-[var(--ol-line)] bg-[var(--ol-well)] p-2">
        <textarea
          value={snap.sql}
          onChange={(event) => store.setSql(event.target.value)}
          onKeyDown={handleEditorKeyDown}
          rows={4}
          spellCheck={false}
          placeholder="输入 SQL 查询（Cmd/Ctrl + Enter 执行）"
          aria-label="SQL 查询编辑器"
          className="w-full resize-y bg-transparent font-mono text-[12px] leading-relaxed text-[var(--ol-ink)] placeholder:text-[var(--ol-muted)] focus:outline-none"
        />
        <div className="flex items-center justify-between gap-2 border-t border-[var(--ol-line)] pt-1.5">
          <div className="flex items-center gap-1.5">
            <Badge variant={sqlWillMutate ? "warning" : "muted"}>
              {sqlWillMutate ? "写操作（需确认）" : "只读查询"}
            </Badge>
            <span className="hidden text-[10.5px] text-[var(--ol-muted)] sm:inline">
              ⌘/Ctrl + Enter 执行
            </span>
          </div>
          <Button
            type="button"
            size="sm"
            variant="primary"
            disabled={!snap.desktopRuntime || snap.loading}
            onClick={() => void store.executeQuery()}
            className="h-7 gap-1 px-2.5 text-[11.5px]"
          >
            <Play className="h-3 w-3" />
            <span>{snap.loading ? "执行中…" : "执行"}</span>
          </Button>
        </div>
      </div>

      {/* 写操作安全确认条 */}
      {snap.pendingConfirmation && (
        <div
          role="alertdialog"
          aria-label="确认执行写操作"
          data-ol-db-mutation-confirm="true"
          className="flex flex-col gap-2 rounded-[6px] border border-[var(--ol-warning)] bg-[var(--ol-rail)] px-2.5 py-2"
        >
          <div className="flex items-start gap-2 text-[11.5px] text-[var(--ol-ink)]">
            <ShieldAlert className="mt-0.5 h-4 w-4 shrink-0 text-[var(--ol-warning)]" />
            <div className="min-w-0 flex-1">
              <div className="font-medium">检测到可能修改数据的 SQL，请确认后执行</div>
              <pre className="mt-1 max-h-20 overflow-auto rounded-[4px] border border-[var(--ol-line)] bg-[var(--ol-paper)] p-1.5 font-mono text-[11px] text-[var(--ol-text)]">
                {snap.pendingConfirmation.sql}
              </pre>
            </div>
          </div>
          <div className="flex items-center justify-end gap-1.5">
            <Button
              type="button"
              size="sm"
              variant="secondary"
              onClick={() => store.cancelPendingQuery()}
              className="h-6 px-2 text-[11px]"
            >
              取消
            </Button>
            <Button
              type="button"
              size="sm"
              variant="danger"
              disabled={snap.loading}
              onClick={() => void store.confirmPendingQuery()}
              className="h-6 gap-1 px-2 text-[11px]"
            >
              <Check className="h-3 w-3" />
              <span>确认执行</span>
            </Button>
          </div>
        </div>
      )}

      {/* 真实错误展示区 */}
      {snap.lastError && (
        <div
          role="alert"
          data-ol-db-error="true"
          className="flex items-start gap-2 rounded-[6px] border border-[var(--ol-danger)] bg-[var(--ol-rail)] px-2.5 py-2 text-[11.5px] text-[var(--ol-danger)]"
        >
          <AlertCircle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
          <span className="min-w-0 flex-1 break-words whitespace-pre-wrap">{snap.lastError}</span>
        </div>
      )}

      {/* 结果表格 / 受影响行数 / 空态 */}
      <div className="flex min-h-[112px] flex-1 flex-col overflow-hidden rounded-[6px] border border-[var(--ol-line)] bg-[var(--ol-paper)]">
        {!snap.result ? (
          <div className="flex flex-1 items-center justify-center p-4 text-center text-[11.5px] text-[var(--ol-muted)]">
            {snap.loading
              ? "正在执行查询…"
              : snap.lastError
                ? "本次查询未返回结果"
                : "选择数据库并执行 SQL 后，此处展示真实查询结果"}
          </div>
        ) : snap.result.kind === "affected" ? (
          <div className="flex flex-1 flex-col items-center justify-center gap-1 p-4 text-center">
            <div className="text-[12.5px] font-medium text-[var(--ol-success)]">
              执行成功，影响 {snap.result.rowsAffected ?? 0} 行
            </div>
            {snap.result.elapsedMs !== null && (
              <div className="text-[11px] text-[var(--ol-muted)]">
                耗时 {snap.result.elapsedMs} ms
              </div>
            )}
          </div>
        ) : snap.result.kind === "raw" ? (
          <div className="flex min-h-0 flex-1 flex-col overflow-hidden">
            <div className="flex items-center justify-between border-b border-[var(--ol-line)] bg-[var(--ol-rail)] px-2.5 py-1 text-[11px] text-[var(--ol-muted)]">
              <span>{snap.result.driver} 原始结果</span>
              {snap.result.elapsedMs !== null && <span>{snap.result.elapsedMs} ms</span>}
            </div>
            <pre className="min-h-0 flex-1 overflow-auto p-2.5 font-mono text-[11px] text-[var(--ol-text)]">
              {JSON.stringify(snap.result.rawResult, null, 2)}
            </pre>
          </div>
        ) : (
          <div className="flex min-h-0 flex-1 flex-col overflow-hidden">
            <div className="flex items-center justify-between gap-2 border-b border-[var(--ol-line)] bg-[var(--ol-rail)] px-2.5 py-1 text-[11px] text-[var(--ol-muted)]">
              <div className="flex items-center gap-2">
                <span>共 {snap.result.rowCount} 行</span>
                {snap.result.truncated && (
                  <Badge variant="warning">已按上限截断</Badge>
                )}
              </div>
              {snap.result.elapsedMs !== null && <span>{snap.result.elapsedMs} ms</span>}
            </div>

            {snap.result.columns.length === 0 ? (
              <div className="flex flex-1 items-center justify-center p-4 text-[11.5px] text-[var(--ol-muted)]">
                查询成功，返回 0 行
              </div>
            ) : (
              <div className="min-h-0 flex-1 overflow-auto">
                <table className="min-w-full border-collapse text-left font-mono text-[11.5px]">
                  <thead className="sticky top-0 z-10 bg-[var(--ol-rail)]">
                    <tr>
                      {snap.result.columns.map((col, idx) => (
                        <th
                          key={`${col}-${idx}`}
                          className="border-r border-b border-[var(--ol-line)] px-2.5 py-1.5 font-semibold whitespace-nowrap text-[var(--ol-ink)] last:border-r-0"
                        >
                          {col}
                        </th>
                      ))}
                      {canInspectTables && nameColIndex >= 0 && (
                        <th className="border-b border-[var(--ol-line)] px-2.5 py-1.5 font-semibold whitespace-nowrap text-[var(--ol-ink)]">
                          操作
                        </th>
                      )}
                    </tr>
                  </thead>
                  <tbody>
                    {snap.result.rows.map((row, rowIdx) => {
                      const tableName =
                        canInspectTables && nameColIndex >= 0
                          ? String(row[nameColIndex] ?? "")
                          : "";
                      return (
                        <tr
                          key={rowIdx}
                          className="border-b border-[var(--ol-line)] last:border-b-0 hover:bg-[var(--ol-hover)]"
                        >
                          {snap.result!.columns.map((_, colIdx) => {
                            const cell = row[colIdx];
                            const isNull = cell === null || cell === undefined;
                            return (
                              <td
                                key={colIdx}
                                className={cn(
                                  "max-w-[320px] truncate border-r border-[var(--ol-line)] px-2.5 py-1 align-top whitespace-nowrap last:border-r-0",
                                  isNull
                                    ? "italic text-[var(--ol-muted)]"
                                    : "text-[var(--ol-text)]",
                                )}
                                title={formatCellValue(cell)}
                              >
                                {formatCellValue(cell)}
                              </td>
                            );
                          })}
                          {canInspectTables && nameColIndex >= 0 && (
                            <td className="px-2 py-1 whitespace-nowrap">
                              {tableName && (
                                <div className="inline-flex items-center gap-1.5 font-sans text-[11px]">
                                  <button
                                    type="button"
                                    onClick={() => void store.inspectTable(tableName)}
                                    className="text-[var(--ol-cool)] hover:underline"
                                  >
                                    结构
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() => void store.previewTable(tableName)}
                                    className="text-[var(--ol-cool)] hover:underline"
                                  >
                                    预览
                                  </button>
                                </div>
                              )}
                            </td>
                          )}
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        )}
      </div>
    </div>
  );
}

export function DatabasePanel(props: DatabasePanelProps) {
  return (
    <ErrorBoundary scope="database-panel">
      <DatabasePanelContent {...props} />
    </ErrorBoundary>
  );
}
