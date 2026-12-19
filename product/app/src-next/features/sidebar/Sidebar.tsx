import { useCallback, useMemo, useState, type KeyboardEvent, type MouseEvent } from "react";
import type { AppEventMap, TypedEventBus } from "../../core/events";
import type { StorageLike } from "../../core/storage";
import { ErrorBoundary } from "../../shared/ErrorBoundary";
import { SolarIcon } from "../../shared/icons";
import { Button, cn } from "../../shared/ui";
import { ContextMenu, type ContextMenuEntry } from "../../shared/ui/ContextMenu";
import {
  groupSessionsByTime,
  readCollapsedTimeBuckets,
  toggleCollapsedTimeBucket,
  type SidebarLocale,
  type SidebarSessionItem,
  type TimeBucketKey,
} from "./timeGrouping";

export interface SidebarProps {
  /** 近期对话列表 */
  sessions: readonly SidebarSessionItem[];
  /** 当前选中的对话 ID */
  activeSessionId?: string | null;
  /** 选择对话回调 */
  onSelectSession?: (sessionId: string, sequence?: number) => void;
  initialQuery?: string;
  /** 新建对话回调 */
  onNewSession?: () => void;
  /** 重命名会话回调 */
  onRenameSession?: (sessionId: string, nextTitle: string) => void | Promise<void>;
  /** 删除会话回调 */
  onDeleteSession?: (sessionId: string) => void | Promise<void>;
  /** 分叉会话回调 */
  onForkSession?: (sessionId: string) => void | Promise<void>;
  /** 搜索词变化回调（用于触发 SQLite 全文检索） */
  onSearchChange?: (query: string) => void;
  /** 加载失败时的重试回调 */
  onRetry?: () => void;
  /** 底部设置入口回调 */
  onOpenSettings?: () => void;
  /** 是否正在加载会话列表 */
  loading?: boolean;
  /** 加载或检索错误信息 */
  error?: string | null;
  /** 底部账号显示名 */
  accountLabel?: string;
  /** 可选：应用事件总线，用于在选中对话时发射 `session:selected` */
  eventBus?: TypedEventBus<AppEventMap>;
  /** 可选：自定义存储适配器（默认使用浏览器 localStorage） */
  storage?: StorageLike | null;
  /** 语言（影响时间分段标题，默认 zh） */
  locale?: SidebarLocale;
  className?: string;
}

type SessionContextMenuState = {
  readonly x: number;
  readonly y: number;
  readonly item: SidebarSessionItem;
};

async function copyTextToClipboard(text: string): Promise<boolean> {
  try {
    if (typeof navigator !== "undefined" && navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch {
    // 剪贴板 API 不可用时继续尝试 execCommand 兜底
  }

  if (typeof document === "undefined") {
    return false;
  }

  try {
    const textarea = document.createElement("textarea");
    textarea.value = text;
    textarea.setAttribute("readonly", "true");
    textarea.style.position = "fixed";
    textarea.style.opacity = "0";
    textarea.style.pointerEvents = "none";
    document.body.appendChild(textarea);
    textarea.select();
    const ok = document.execCommand("copy");
    document.body.removeChild(textarea);
    return ok;
  } catch {
    return false;
  }
}

function SidebarContent({
  sessions,
  activeSessionId = null,
  onSelectSession,
  initialQuery = "",
  onNewSession,
  onRenameSession,
  onDeleteSession,
  onForkSession,
  onSearchChange,
  onRetry,
  onOpenSettings,
  loading = false,
  error = null,
  accountLabel = "openlumind",
  eventBus,
  storage,
  locale = "zh",
  className,
}: SidebarProps) {
  const [query, setQuery] = useState(initialQuery);
  const [collapsedBuckets, setCollapsedBuckets] = useState<Set<TimeBucketKey>>(() =>
    readCollapsedTimeBuckets(storage),
  );
  const [renamingId, setRenamingId] = useState<string | null>(null);
  const [renameValue, setRenameValue] = useState("");
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const [contextMenu, setContextMenu] = useState<SessionContextMenuState | null>(null);

  const closeContextMenu = useCallback(() => {
    setContextMenu(null);
  }, []);

  const handleSessionContextMenu = useCallback(
    (event: MouseEvent<HTMLLIElement>, item: SidebarSessionItem) => {
      event.preventDefault();
      event.stopPropagation();
      setContextMenu({ x: event.clientX, y: event.clientY, item });
    },
    [],
  );

  const filteredSessions = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q || onSearchChange) {
      return sessions;
    }
    return sessions.filter(
      (item) =>
        item.title.toLowerCase().includes(q) ||
        (item.preview ? item.preview.toLowerCase().includes(q) : false),
    );
  }, [sessions, query, onSearchChange]);

  const groups = useMemo(
    () => groupSessionsByTime(filteredSessions, { locale }),
    [filteredSessions, locale],
  );

  const handleToggleBucket = (bucket: TimeBucketKey) => {
    const next = toggleCollapsedTimeBucket(bucket, storage);
    setCollapsedBuckets(new Set(next));
  };

  const handleSelect = (sessionId: string, sequence?: number) => {
    setConfirmDeleteId(null);
    onSelectSession?.(sessionId, sequence);
    eventBus?.emit("session:selected", { sessionId });
  };

  const handleSearchInput = (nextQuery: string) => {
    setQuery(nextQuery);
    onSearchChange?.(nextQuery);
  };

  const startRename = (item: SidebarSessionItem) => {
    setConfirmDeleteId(null);
    setRenamingId(item.id);
    setRenameValue(item.title);
  };

  const cancelRename = () => {
    setRenamingId(null);
    setRenameValue("");
  };

  const commitRename = (sessionId: string) => {
    const trimmed = renameValue.trim();
    setRenamingId(null);
    setRenameValue("");
    if (trimmed) {
      void onRenameSession?.(sessionId, trimmed);
    }
  };

  const handleRenameKeyDown = (e: KeyboardEvent<HTMLInputElement>, sessionId: string) => {
    if (e.key === "Enter") {
      e.preventDefault();
      commitRename(sessionId);
    } else if (e.key === "Escape") {
      e.preventDefault();
      cancelRename();
    }
  };

  const confirmDelete = (sessionId: string) => {
    setConfirmDeleteId(null);
    void onDeleteSession?.(sessionId);
  };

  const contextMenuItems = useMemo<readonly ContextMenuEntry[]>(() => {
    if (!contextMenu) {
      return [];
    }
    const target = contextMenu.item;
    const entries: ContextMenuEntry[] = [
      {
        id: "open-session",
        label: "打开对话",
        icon: <SolarIcon name="chat" size={13} />,
        onSelect: () => handleSelect(target.id),
      },
      { type: "separator", id: "sep-session-edit" },
      {
        id: "rename-session",
        label: "重命名",
        icon: <SolarIcon name="rename" size={13} />,
        disabled: !onRenameSession,
        onSelect: () => startRename(target),
      },
    ];

    if (onForkSession) {
      entries.push({
        id: "fork-session",
        label: "分叉",
        icon: <SolarIcon name="copy" size={13} />,
        onSelect: () => void onForkSession(target.id),
      });
    }

    entries.push({
      id: "copy-session-id",
      label: "复制会话 ID",
      icon: <SolarIcon name="copy" size={13} />,
      onSelect: () => void copyTextToClipboard(target.id),
    });

    if (onDeleteSession) {
      entries.push(
        { type: "separator", id: "sep-session-danger" },
        {
          id: "delete-session",
          label: "删除",
          icon: <SolarIcon name="trash" size={13} />,
          danger: true,
          onSelect: () => setConfirmDeleteId(target.id),
        },
      );
    }

    return entries;
  }, [contextMenu, onDeleteSession, onForkSession, onRenameSession]);

  const hasRowActions = Boolean(onRenameSession || onForkSession || onDeleteSession);
  const avatarInitial = (accountLabel.trim()[0] ?? "O").toUpperCase();

  return (
    <aside
      aria-label="近期对话侧栏"
      data-ol-sidebar="true"
      className={cn(
        "desk-side flex h-full w-[260px] shrink-0 flex-col border-r border-[var(--ol-line)] bg-[var(--ol-rail)] text-[var(--ol-text)]",
        className,
      )}
    >
      {/* 顶部操作区：低饱和细描边圆角新会话按钮 + 轻量搜索框 */}
      <div className="desk-side-head flex flex-col gap-2 px-2.5 pt-2.5 pb-2">
        <Button
          variant="ghost"
          size="md"
          onClick={onNewSession}
          className="h-8 w-full justify-start gap-2 rounded-[var(--ol-radius-pill)] border border-[var(--ol-line)] bg-transparent px-3 text-[12.5px] font-medium text-[var(--ol-ink)] hover:bg-[var(--ol-hover)]"
        >
          <SolarIcon name="chat-add" size={15} className="text-[var(--ol-muted)]" />
          <span>新会话</span>
        </Button>

        <label className="desk-files__filter flex h-7 items-center gap-2 rounded-[8px] border border-[var(--ol-line)] bg-transparent px-2.5 text-[12px] text-[var(--ol-muted)] focus-within:border-[var(--ol-muted)] focus-within:text-[var(--ol-ink)]">
          <SolarIcon name="search" size={13} className="shrink-0 text-[var(--ol-muted)]" />
          <input
            type="search"
            value={query}
            onChange={(e) => handleSearchInput(e.target.value)}
            placeholder="筛选近期对话..."
            aria-label="筛选近期对话"
            className="w-full min-w-0 bg-transparent text-[12px] text-[var(--ol-ink)] placeholder:text-[var(--ol-muted)] focus:outline-none"
          />
        </label>
      </div>

      {/* 中部：时间分段可折叠历史对话列表 */}
      <div className="desk-chats flex-1 overflow-y-auto px-2 py-2">
        {error ? (
          <div
            role="alert"
            className="mb-2 flex items-center justify-between gap-2 rounded-[8px] border border-[var(--ol-line)] bg-[var(--ol-hover)] px-2.5 py-1.5 text-[11.5px] text-[var(--ol-ink)]"
          >
            <span className="min-w-0 flex-1 truncate text-[var(--ol-muted)]" title={error}>
              {error}
            </span>
            {onRetry ? (
              <button
                type="button"
                onClick={onRetry}
                className="inline-flex shrink-0 cursor-pointer items-center gap-1 rounded-[6px] border border-[var(--ol-line)] px-1.5 py-0.5 text-[11px] font-medium text-[var(--ol-ink)] hover:bg-[var(--ol-hover)]"
              >
                <SolarIcon name="refresh" size={11} />
                <span>重试</span>
              </button>
            ) : null}
          </div>
        ) : null}

        {groups.length === 0 ? (
          <div className="px-2 py-6 text-center text-[12px] text-[var(--ol-muted)]">
            {loading
              ? "正在加载会话..."
              : query.trim()
                ? "未找到匹配的对话"
                : "暂无会话，点击上方开始新对话"}
          </div>
        ) : (
          <div className="flex flex-col gap-1.5">
            {groups.map((group) => {
              const isCollapsed = collapsedBuckets.has(group.bucket);
              return (
                <section
                  key={group.bucket}
                  className="ol-time-group flex flex-col"
                  data-bucket={group.bucket}
                  data-collapsed={isCollapsed ? "1" : "0"}
                >
                  <button
                    type="button"
                    aria-expanded={!isCollapsed}
                    onClick={() => handleToggleBucket(group.bucket)}
                    className="ol-time-group__head flex h-7 w-full cursor-pointer items-center justify-between rounded-[6px] px-2 text-[11.5px] font-semibold tracking-wide text-[var(--ol-muted)] transition-colors hover:bg-[var(--ol-hover)] hover:text-[var(--ol-ink)]"
                  >
                    <span className="flex items-center gap-1.5">
                      <SolarIcon
                        name="chevron"
                        size={12}
                        className={cn(
                          "ol-time-group__chev transition-transform duration-150",
                          !isCollapsed && "rotate-90",
                        )}
                      />
                      <span>{group.label}</span>
                    </span>
                    <span className="text-[11px] font-normal tabular-nums opacity-75">
                      {group.items.length}
                    </span>
                  </button>

                  {!isCollapsed ? (
                    <ul className="ol-time-group__list mt-0.5 flex flex-col gap-0.5">
                      {group.items.map((item) => {
                        const isSelected = item.id === activeSessionId;
                        const isRenaming = renamingId === item.id;
                        const isConfirmingDelete = confirmDeleteId === item.id;

                        return (
                          <li
                            key={item.id}
                            onContextMenu={(event) => handleSessionContextMenu(event, item)}
                            className={cn(
                              "group/sess relative flex flex-wrap items-center rounded-[8px] transition-colors",
                              isSelected
                                ? "bg-[var(--ol-hover)] text-[var(--ol-ink)]"
                                : "text-[var(--ol-text)] hover:bg-[var(--ol-hover)]",
                            )}
                          >
                            {isRenaming ? (
                              <input
                                type="text"
                                autoFocus
                                value={renameValue}
                                aria-label="重命名会话"
                                onChange={(e) => setRenameValue(e.target.value)}
                                onKeyDown={(e) => handleRenameKeyDown(e, item.id)}
                                onBlur={cancelRename}
                                className="mx-1.5 my-1 h-6 w-full min-w-0 rounded-[6px] border border-[var(--ol-cool)] bg-[var(--ol-paper)] px-2 text-[12.5px] text-[var(--ol-ink)] focus:outline-none"
                              />
                            ) : (
                              <>
                                <button
                                  type="button"
                                  aria-current={isSelected ? "page" : undefined}
                                  onClick={() => handleSelect(item.id)}
                                  className="desk-sess flex min-w-0 flex-1 cursor-pointer items-center justify-between gap-2 px-2.5 py-1.5 text-left"
                                >
                                  <span className="min-w-0 flex-1 truncate text-[13px] font-medium">
                                    {item.title}
                                  </span>
                                  {item.ageText ? (
                                    <span
                                      className={cn(
                                        "desk-sess__age shrink-0 text-[11px] tabular-nums text-[var(--ol-muted)]",
                                        hasRowActions && "group-hover/sess:hidden",
                                      )}
                                    >
                                      {item.ageText}
                                    </span>
                                  ) : null}
                                </button>

                                {isConfirmingDelete ? (
                                  <div className="flex shrink-0 items-center gap-1 pr-1.5">
                                    <button
                                      type="button"
                                      aria-label="确认删除会话"
                                      onClick={() => confirmDelete(item.id)}
                                      className="cursor-pointer rounded-[5px] border border-[var(--ol-line)] bg-[var(--ol-paper)] px-1.5 py-0.5 text-[11px] font-medium text-[var(--ol-ink)] hover:bg-[var(--ol-hover)]"
                                    >
                                      确认
                                    </button>
                                    <button
                                      type="button"
                                      aria-label="取消删除会话"
                                      onClick={() => setConfirmDeleteId(null)}
                                      className="cursor-pointer rounded-[5px] px-1.5 py-0.5 text-[11px] text-[var(--ol-muted)] hover:text-[var(--ol-ink)]"
                                    >
                                      取消
                                    </button>
                                  </div>
                                ) : hasRowActions ? (
                                  <div className="hidden shrink-0 items-center gap-0.5 pr-1 group-hover/sess:flex group-focus-within/sess:flex">
                                    {onRenameSession ? (
                                      <button
                                        type="button"
                                        aria-label="重命名会话"
                                        title="重命名"
                                        onClick={() => startRename(item)}
                                        className="flex h-6 w-6 cursor-pointer items-center justify-center rounded-[6px] text-[var(--ol-muted)] hover:bg-[var(--ol-paper)] hover:text-[var(--ol-ink)]"
                                      >
                                        <SolarIcon name="rename" size={12} />
                                      </button>
                                    ) : null}
                                    {onForkSession ? (
                                      <button
                                        type="button"
                                        aria-label="分叉会话"
                                        title="分叉会话"
                                        onClick={() => void onForkSession(item.id)}
                                        className="flex h-6 w-6 cursor-pointer items-center justify-center rounded-[6px] text-[var(--ol-muted)] hover:bg-[var(--ol-paper)] hover:text-[var(--ol-ink)]"
                                      >
                                        <SolarIcon name="copy" size={12} />
                                      </button>
                                    ) : null}
                                    {onDeleteSession ? (
                                      <button
                                        type="button"
                                        aria-label="删除会话"
                                        title="删除"
                                        onClick={() => setConfirmDeleteId(item.id)}
                                        className="flex h-6 w-6 cursor-pointer items-center justify-center rounded-[6px] text-[var(--ol-muted)] hover:bg-[var(--ol-paper)] hover:text-[var(--ol-ink)]"
                                      >
                                        <SolarIcon name="trash" size={12} />
                                      </button>
                                    ) : null}
                                  </div>
                                ) : null}
                              </>
                            )}
                            {!isRenaming && item.matches?.map((hit) => (
                              <button
                                type="button"
                                key={hit.index}
                                title={hit.snippet}
                                onClick={() => handleSelect(item.id, hit.index)}
                                className="flex w-full min-w-0 items-center gap-1 rounded-[6px] px-2.5 py-1 text-left text-[11.5px] text-[var(--ol-muted)] hover:bg-[var(--ol-paper)]"
                              >
                                <span className="shrink-0 tabular-nums">#{hit.index + 1}</span>
                                <span className="truncate">{hit.snippet}</span>
                              </button>
                            ))}
                          </li>
                        );
                      })}
                    </ul>
                  ) : null}
                </section>
              );
            })}
          </div>
        )}
      </div>

      {/* 底部：固定账号与设置栏 */}
      <div className="flex h-10 shrink-0 items-center justify-between border-t border-[var(--ol-line)] px-2.5">
        <div className="flex min-w-0 items-center gap-2">
          <span
            aria-hidden="true"
            className="flex h-5 w-5 shrink-0 items-center justify-center rounded-full border border-[var(--ol-line)] bg-[var(--ol-hover)] text-[10px] font-medium text-[var(--ol-ink)]"
          >
            {avatarInitial}
          </span>
          <span className="truncate text-[12px] font-medium text-[var(--ol-muted)]">
            {accountLabel}
          </span>
        </div>

        <Button
          variant="icon"
          size="sm"
          aria-label="打开设置"
          title="设置 (⌘,)"
          onClick={onOpenSettings}
          className="h-7 w-7 shrink-0 text-[var(--ol-muted)] hover:text-[var(--ol-ink)]"
        >
          <SolarIcon name="gear" size={15} />
        </Button>
      </div>

      <ContextMenu
        open={contextMenu !== null}
        x={contextMenu?.x ?? 0}
        y={contextMenu?.y ?? 0}
        items={contextMenuItems}
        onClose={closeContextMenu}
        ariaLabel="会话操作菜单"
      />
    </aside>
  );
}

/**
 * 带故障隔离舱（ErrorBoundary scope="sidebar"）的时间分段折叠侧栏。
 */
export function Sidebar(props: SidebarProps) {
  return (
    <ErrorBoundary scope="sidebar">
      <SidebarContent {...props} />
    </ErrorBoundary>
  );
}
