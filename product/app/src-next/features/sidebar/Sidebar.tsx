import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent,
  type MouseEvent,
  type ReactNode,
} from "react";
import { createPortal } from "react-dom";
import type { AppEventMap, TypedEventBus } from "../../core/events";
import type { StorageLike } from "../../core/storage";
import { ErrorBoundary } from "../../shared/ErrorBoundary";
import { SolarIcon } from "../../shared/icons";
import { copyTextToClipboard } from "../../shared/clipboard";
import { isImeComposing } from "../../shared/keyboard";
import { useI18n } from "../../shared/i18n";
import { cn } from "../../shared/ui";
import { ContextMenu, type ContextMenuEntry } from "../../shared/ui/ContextMenu";
import {
  filterSessionItems,
  folderDisplayName,
  formatSessionAge,
  groupSidebarSessions,
  readSidebarGrouping,
  readSidebarSort,
  writeSidebarGrouping,
  writeSidebarSort,
  type SidebarFolderRef,
  type SidebarGroup,
  type SidebarGrouping,
  type SidebarSort,
} from "./sessionGroups";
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
  /** 在指定文件夹里新建对话 */
  onNewSessionInFolder?: (projectPath: string) => void;
  /** 打开/添加文件夹 */
  onOpenFolder?: () => void;
  /** 当前工作区，用于标出当前文件夹 */
  workspaceRoot?: string | null;
  /** 最近打开过的工作区，用于空文件夹入口 */
  recentWorkspaces?: readonly SidebarFolderRef[];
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
  /** 底部设置入口回调（直达设置，不经过界面模式页） */
  onOpenSettings?: () => void;
  /** 本机设置弹层里的快捷键入口 */
  onOpenShortcuts?: () => void;
  /** 本机设置弹层里的快捷设置（与顶栏共用同一份真实控件） */
  quickSettings?: ReactNode;
  /** 是否正在加载会话列表 */
  loading?: boolean;
  /** 加载或检索错误信息 */
  error?: string | null;
  /** 可选：应用事件总线，用于在选中对话时发射 `session:selected` */
  eventBus?: TypedEventBus<AppEventMap>;
  /** 可选：自定义存储适配器（默认使用浏览器 localStorage） */
  storage?: StorageLike | null;
  /** 语言（影响时间分段标题，默认 zh） */
  locale?: SidebarLocale;
  /** 默认分组方式；对话侧栏默认最近，IDE 历史面板默认文件夹 */
  defaultGrouping?: SidebarGrouping;
  /** history：嵌在 IDE 助手历史弹层里，不渲染底部设置栏 */
  variant?: "sidebar" | "history";
  className?: string;
}

type SessionContextMenuState = {
  readonly x: number;
  readonly y: number;
  readonly item: SidebarSessionItem;
};

function SidebarContent({
  sessions,
  activeSessionId = null,
  onSelectSession,
  initialQuery = "",
  onNewSession,
  onNewSessionInFolder,
  onOpenFolder,
  workspaceRoot,
  recentWorkspaces,
  onRenameSession,
  onDeleteSession,
  onForkSession,
  onSearchChange,
  onRetry,
  onOpenSettings,
  onOpenShortcuts,
  quickSettings,
  loading = false,
  error = null,
  eventBus,
  storage,
  locale: localeProp,
  defaultGrouping,
  variant = "sidebar",
  className,
}: SidebarProps) {
  const { locale: uiLocale, t } = useI18n();
  const locale: SidebarLocale = localeProp ?? (uiLocale === "en-US" ? "en" : "zh");
  const isHistory = variant === "history";
  const [query, setQuery] = useState(initialQuery);
  const [grouping, setGrouping] = useState<SidebarGrouping>(() =>
    readSidebarGrouping(storage, defaultGrouping ?? "folder"),
  );
  const [sort, setSort] = useState<SidebarSort>(() => readSidebarSort(storage));
  const [collapsedBuckets, setCollapsedBuckets] = useState<Set<TimeBucketKey>>(() =>
    readCollapsedTimeBuckets(storage),
  );
  const [collapsedFolders, setCollapsedFolders] = useState<Set<string>>(() => new Set());
  const [renamingId, setRenamingId] = useState<string | null>(null);
  const [renameValue, setRenameValue] = useState("");
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const [contextMenu, setContextMenu] = useState<SessionContextMenuState | null>(null);
  const [groupMenuOpen, setGroupMenuOpen] = useState(false);
  const [historyOpen, setHistoryOpen] = useState(false);
  const [quickOpen, setQuickOpen] = useState(false);
  const groupMenuRef = useRef<HTMLDivElement | null>(null);
  const groupButtonRef = useRef<HTMLButtonElement | null>(null);
  const quickRef = useRef<HTMLDivElement | null>(null);
  const quickButtonRef = useRef<HTMLButtonElement | null>(null);
  const historyButtonRef = useRef<HTMLButtonElement | null>(null);
  const pendingGroupFocus = useRef(false);
  const initialQueryRef = useRef(initialQuery);

  useEffect(() => {
    if (initialQuery === initialQueryRef.current) {
      return;
    }
    initialQueryRef.current = initialQuery;
    setQuery(initialQuery);
  }, [initialQuery]);

  useEffect(() => {
    if (!groupMenuOpen || !pendingGroupFocus.current) {
      return;
    }
    pendingGroupFocus.current = false;
    const frame = requestAnimationFrame(() => {
      const panel = groupMenuRef.current?.querySelector<HTMLElement>(".desk-menu");
      const checked = panel?.querySelector<HTMLElement>('[role="menuitemradio"][aria-checked="true"]:enabled');
      (checked ?? panel?.querySelector<HTMLElement>('[role="menuitemradio"]:enabled'))
        ?.focus({ preventScroll: true });
    });
    return () => cancelAnimationFrame(frame);
  }, [groupMenuOpen]);

  useEffect(() => {
    if (!groupMenuOpen && !quickOpen && !historyOpen) {
      return;
    }
    const handleOutside = (event: PointerEvent) => {
      const target = event.target as Node;
      if (groupMenuOpen && !groupMenuRef.current?.contains(target)) {
        setGroupMenuOpen(false);
      }
      if (quickOpen && !quickRef.current?.contains(target)) {
        setQuickOpen(false);
      }
    };
    const handleEscape = (event: globalThis.KeyboardEvent) => {
      if (event.key !== "Escape") {
        return;
      }
      if (historyOpen) {
        event.preventDefault();
        setHistoryOpen(false);
        historyButtonRef.current?.focus({ preventScroll: true });
        return;
      }
      if (groupMenuOpen) {
        event.preventDefault();
        setGroupMenuOpen(false);
        groupButtonRef.current?.focus({ preventScroll: true });
        return;
      }
      if (quickOpen) {
        event.preventDefault();
        setQuickOpen(false);
        quickButtonRef.current?.focus({ preventScroll: true });
      }
    };
    document.addEventListener("pointerdown", handleOutside);
    document.addEventListener("keydown", handleEscape);
    return () => {
      document.removeEventListener("pointerdown", handleOutside);
      document.removeEventListener("keydown", handleEscape);
    };
  }, [quickOpen, groupMenuOpen, historyOpen]);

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

  const filteredSessions = useMemo(
    () => filterSessionItems(sessions, query),
    [sessions, query],
  );

  const folderRefs = useMemo<SidebarFolderRef[]>(() => {
    const map = new Map<string, SidebarFolderRef>();
    const root = workspaceRoot?.trim();
    if (root) {
      map.set(root, { path: root });
    }
    for (const folder of recentWorkspaces ?? []) {
      const path = folder.path.trim();
      if (path) {
        map.set(path, { path, name: folder.name });
      }
    }
    return Array.from(map.values());
  }, [recentWorkspaces, workspaceRoot]);

  const groups = useMemo<SidebarGroup[]>(
    () =>
      groupSidebarSessions(filteredSessions, {
        grouping,
        sort,
        locale,
        folders: folderRefs,
      }),
    [filteredSessions, folderRefs, grouping, locale, sort],
  );

  const timeGroups = useMemo(
    () => groupSessionsByTime(filteredSessions, { locale }),
    [filteredSessions, locale],
  );

  const handleToggleBucket = (bucket: TimeBucketKey) => {
    const next = toggleCollapsedTimeBucket(bucket, storage);
    setCollapsedBuckets(new Set(next));
  };

  const handleToggleFolder = (key: string) => {
    setCollapsedFolders((prev) => {
      const next = new Set(prev);
      if (next.has(key)) {
        next.delete(key);
      } else {
        next.add(key);
      }
      return next;
    });
  };

  const handleSetGrouping = (next: SidebarGrouping) => {
    setGrouping(next);
    writeSidebarGrouping(next, storage);
    setGroupMenuOpen(false);
    groupButtonRef.current?.focus({ preventScroll: true });
  };

  const handleSetSort = (next: SidebarSort) => {
    setSort(next);
    writeSidebarSort(next, storage);
    setGroupMenuOpen(false);
    groupButtonRef.current?.focus({ preventScroll: true });
  };

  const handleGroupMenuKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    if (event.altKey || event.ctrlKey || event.metaKey || isImeComposing(event)) return;
    if (event.key === "Escape") {
      event.preventDefault();
      event.stopPropagation();
      setGroupMenuOpen(false);
      groupButtonRef.current?.focus({ preventScroll: true });
      return;
    }
    const items = Array.from(
      event.currentTarget.querySelectorAll<HTMLElement>('[role="menuitemradio"]:enabled'),
    );
    if (!items.length) return;
    const current = items.indexOf(document.activeElement as HTMLElement);
    let index: number;
    switch (event.key) {
      case "ArrowDown": index = current < 0 ? 0 : (current + 1) % items.length; break;
      case "ArrowUp": index = current <= 0 ? items.length - 1 : current - 1; break;
      case "Home": index = 0; break;
      case "End": index = items.length - 1; break;
      default: return;
    }
    event.preventDefault();
    items[index]?.focus({ preventScroll: true });
  };

  const handleSelect = (sessionId: string, sequence?: number) => {
    setConfirmDeleteId(null);
    setHistoryOpen(false);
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
        label: t("sidebar.openSession"),
        icon: <SolarIcon name="chat" size={13} />,
        onSelect: () => handleSelect(target.id),
      },
      { type: "separator", id: "sep-session-edit" },
      {
        id: "rename-session",
        label: t("sidebar.rename"),
        icon: <SolarIcon name="rename" size={13} />,
        disabled: !onRenameSession,
        onSelect: () => startRename(target),
      },
    ];

    if (onForkSession) {
      entries.push({
        id: "fork-session",
        label: t("sidebar.fork"),
        icon: <SolarIcon name="copy" size={13} />,
        onSelect: () => void onForkSession(target.id),
      });
    }

    entries.push({
      id: "copy-session-id",
      label: t("sidebar.copySessionId"),
      icon: <SolarIcon name="copy" size={13} />,
      onSelect: () => void copyTextToClipboard(target.id),
    });

    if (onDeleteSession) {
      entries.push(
        { type: "separator", id: "sep-session-danger" },
        {
          id: "delete-session",
          label: t("sidebar.delete"),
          icon: <SolarIcon name="trash" size={13} />,
          danger: true,
          onSelect: () => setConfirmDeleteId(target.id),
        },
      );
    }

    return entries;
  }, [contextMenu, onDeleteSession, onForkSession, onRenameSession]);

  const hasRowActions = Boolean(onRenameSession || onForkSession || onDeleteSession);
  const sectionLabel =
    grouping === "folder"
      ? t("sidebar.section.folders")
      : grouping === "open"
        ? t("sidebar.section.open")
        : t("sidebar.section.recent");
  // 空态文案对齐原版 i18n：desktop.emptyFolders / noOpenSessions / emptyChats。
  const emptyText = query.trim()
    ? t("sidebar.empty.search")
    : loading
      ? t("sidebar.empty.loading")
      : grouping === "open"
        ? t("sidebar.empty.open")
        : grouping === "folder"
          ? t("sidebar.empty.folder")
          : t("sidebar.empty.recent");

  const renderSessionRow = (item: SidebarSessionItem) => {
    const isSelected = item.id === activeSessionId;
    const isRenaming = renamingId === item.id;
    const isConfirmingDelete = confirmDeleteId === item.id;
    const ageText = item.ageText || formatSessionAge(item.updatedAt);

    return (
      <li
        key={item.id}
        className="desk-sess-item"
        onContextMenu={(event) => handleSessionContextMenu(event, item)}
      >
        {isRenaming ? (
          <input
            type="text"
            autoFocus
            value={renameValue}
            aria-label={t("sidebar.renameSessionAria")}
            onChange={(e) => setRenameValue(e.target.value)}
            onKeyDown={(e) => handleRenameKeyDown(e, item.id)}
            onBlur={cancelRename}
            className="desk-sess__rename"
          />
        ) : (
          <div
            className={cn(
              "desk-sess-shell",
              hasRowActions && "has-x",
            )}
          >
            <button
              type="button"
              aria-current={isSelected ? "page" : undefined}
              onClick={() => handleSelect(item.id)}
              className="desk-sess"
            >
              <span className="desk-sess__name">{item.title}</span>
              {ageText ? <span className="desk-sess__age">{ageText}</span> : null}
            </button>
            {isConfirmingDelete ? (
              <span className="desk-sess__confirm">
                <button
                  type="button"
                  aria-label={t("sidebar.confirmDeleteAria")}
                  onClick={() => confirmDelete(item.id)}
                >
                  {t("sidebar.confirm")}
                </button>
                <button
                  type="button"
                  aria-label={t("sidebar.cancelDeleteAria")}
                  onClick={() => setConfirmDeleteId(null)}
                >
                  {t("sidebar.cancel")}
                </button>
              </span>
            ) : hasRowActions ? (
              <span className="desk-sess__actions">
                {onRenameSession ? (
                  <button
                    type="button"
                    aria-label={t("sidebar.renameSessionAria")}
                    title={t("sidebar.rename")}
                    onClick={() => startRename(item)}
                  >
                    <SolarIcon name="rename" size={12} />
                  </button>
                ) : null}
                {onForkSession ? (
                  <button
                    type="button"
                    aria-label={t("sidebar.forkSessionAria")}
                    title={t("sidebar.forkSessionAria")}
                    onClick={() => void onForkSession(item.id)}
                  >
                    <SolarIcon name="copy" size={12} />
                  </button>
                ) : null}
                {onDeleteSession ? (
                  <button
                    type="button"
                    aria-label={t("sidebar.deleteSessionAria")}
                    title={t("sidebar.delete")}
                    onClick={() => setConfirmDeleteId(item.id)}
                  >
                    <SolarIcon name="trash" size={12} />
                  </button>
                ) : null}
              </span>
            ) : null}
          </div>
        )}
        {!isRenaming &&
          item.matches?.map((hit) => (
            <button
              type="button"
              key={hit.index}
              title={hit.snippet}
              onClick={() => handleSelect(item.id, hit.index)}
              className="desk-sess__hit"
            >
              <span className="desk-sess__hit-index">#{hit.index + 1}</span>
              <span className="desk-sess__hit-text">{hit.snippet}</span>
            </button>
          ))}
      </li>
    );
  };

  const renderFolderGroup = (group: SidebarGroup) => {
    const isCollapsed = collapsedFolders.has(group.key);
    const isCurrent = Boolean(group.path && workspaceRoot && group.path === workspaceRoot);
    return (
      <section
        key={group.key}
        className="desk-folder"
        data-folder={group.path ?? ""}
      >
        <div className="desk-folder__row">
          <button
            type="button"
            className="desk-folder__head"
            aria-expanded={!isCollapsed}
            title={group.path ?? group.label}
            aria-current={isCurrent ? "true" : undefined}
            onClick={() => handleToggleFolder(group.key)}
          >
            <span className="desk-folder__ic">
              <SolarIcon
                name={!isCollapsed ? "folder-open" : "folder"}
                size={15}
                className="desk-folder__glyph"
              />
              <SolarIcon name="chevron" size={12} className="desk-folder__chev" />
            </span>
            <span className="desk-folder__name" translate="no">
              {group.label}
            </span>
          </button>
          {group.path && onNewSessionInFolder ? (
            <button
              type="button"
              className="desk-folder__add"
              title={t("sidebar.newSessionInFolder", { name: group.label })}
              aria-label={t("sidebar.newSessionInFolder", { name: group.label })}
              onClick={() => onNewSessionInFolder(group.path!)}
            >
              <SolarIcon name="chat-add" size={13} />
            </button>
          ) : null}
        </div>
        {!isCollapsed ? (
          <div className="desk-folder__list">
            {group.items.length > 0 ? (
              group.items.map(renderSessionRow)
            ) : (
              <p className="desk-folder__hint">{t("sidebar.noSessionsInFolder")}</p>
            )}
          </div>
        ) : null}
      </section>
    );
  };

  const renderList = () => {
    if (error) {
      return (
        <div role="alert" className="desk-empty desk-empty--error">
          <p className="desk-empty__text" title={error}>
            {t("sidebar.loadFailed", { error })}
          </p>
          {onRetry ? (
            <button type="button" onClick={onRetry} className="desk-empty__retry">
              <SolarIcon name="refresh" size={12} />
              <span>{t("sidebar.retry")}</span>
            </button>
          ) : null}
        </div>
      );
    }

    if (groups.length === 0) {
      return (
        <div
          className="desk-empty desk-empty--none"
          aria-label={query.trim() ? t("sidebar.empty.search") : t("sidebar.emptyAria")}
        >
          {/* 原版 DOM 顺序是文案在上、插画在下；顺序反了会让窄侧栏的空态上下跳动。 */}
          <p className="desk-empty__text">{emptyText}</p>
          <span className="desk-empty__art" aria-hidden="true">
            <svg viewBox="0 0 44 30" width="92" height="64" fill="currentColor" shapeRendering="crispEdges">
              <path d="M2 26h40v1H2zM6 23h2v2H6zM34 24h5v1h-5zM9 15h2v4h3v-7h2v14h-2v-5H9zM18 17h2v5h-4v-2h2zM11 9h3v3h-3zM16 8h3v3h-3z"/>
              <path d="M30 12h2v14h-2v-4h-5v-4h2v2h3zM34 15h2v4h-4v-2h2zM28 9h6v3h-6zM30 7h2v2h-2zM21 24h2v2h-2zM4 13h2v2H4zM23 6h2v2h-2zM38 10h2v2h-2z"/>
            </svg>
          </span>
        </div>
      );
    }

    if (grouping === "recent") {
      return (
        <div className="desk-chats">
          {timeGroups.map((group) => {
            const isCollapsed = collapsedBuckets.has(group.bucket);
            return (
              <section
                key={group.bucket}
                className="ol-time-group"
                data-bucket={group.bucket}
                data-collapsed={isCollapsed ? "1" : "0"}
              >
                <button
                  type="button"
                  aria-expanded={!isCollapsed}
                  onClick={() => handleToggleBucket(group.bucket)}
                  className="ol-time-group__head"
                >
                  <SolarIcon name="chevron" size={12} className="ol-time-group__chev" />
                  <span className="ol-time-group__label">{group.label}</span>
                  <span className="ol-time-group__count">{group.items.length}</span>
                </button>
                {!isCollapsed ? (
                  <ul className="ol-time-group__list">
                    {group.items.map(renderSessionRow)}
                  </ul>
                ) : null}
              </section>
            );
          })}
        </div>
      );
    }

    if (grouping === "open") {
      return (
        <ul className="desk-open-list">
          {(groups[0]?.items ?? []).map(renderSessionRow)}
        </ul>
      );
    }

    return <div className="desk-folders">{groups.map(renderFolderGroup)}</div>;
  };

  const dialogSessions = useMemo(
    () => groupSessionsByTime(filteredSessions, { locale }),
    [filteredSessions, locale],
  );

  return (
    <aside
      ref={groupMenuRef}
      aria-label={isHistory ? t("sidebar.historyAria") : t("sidebar.sidebarAria")}
      data-ol-sidebar="true"
      data-sidebar-variant={variant}
      className={cn("desk-side", isHistory && "wb-history-side", className)}
    >
      {isHistory ? (
        <div className="session-history-head">
          <h2>{t("sidebar.history.heading")}</h2>
          <p>{t("sidebar.history.description")}</p>
        </div>
      ) : null}

      <div className="desk-side-head">
        <div className="ol-side-topbar">
        <button
          type="button"
          className="desk-side-btn"
          data-act="new"
          onClick={onNewSession}
        >
          {/* 原版新会话按钮用裸加号（#i-plus），不是编辑笔或会话气泡。 */}
          <svg className="ic" viewBox="0 0 16 16" fill="none" aria-hidden="true">
            <path
              d="M8 3.2v9.6M3.2 8h9.6"
              stroke="currentColor"
              strokeWidth="1.6"
              strokeLinecap="round"
            />
          </svg>
          <span>{t("sidebar.newSession")}</span>
        </button>
        {!isHistory ? (
          <div className="ol-side-topbar-tools">
            <button
              type="button"
              className="ol-side-icon-btn"
              title={t("sidebar.searchAria")}
              aria-label={t("sidebar.searchAria")}
              onClick={() => {
                setGroupMenuOpen(false);
                setHistoryOpen(true);
              }}
            >
              <SolarIcon name="search" size={16} className="ic" />
            </button>
            <button
              type="button"
              className="ol-side-icon-btn"
              title={t("sidebar.groupSortTitle")}
              aria-label={t("sidebar.groupSortTitle")}
              aria-haspopup="menu"
              aria-expanded={groupMenuOpen}
              onClick={() => {
                const next = !groupMenuOpen;
                pendingGroupFocus.current = next;
                setGroupMenuOpen(next);
              }}
            >
              <SolarIcon name="list-filter" size={16} className="ic" />
            </button>
          </div>
        ) : null}
        </div>
        {!isHistory ? (
          <button
            type="button"
            ref={historyButtonRef}
            className="desk-side-btn"
            data-act="history"
            onClick={() => {
              setGroupMenuOpen(false);
              setHistoryOpen(true);
            }}
          >
            <SolarIcon name="history" size={16} className="ic" />
            <span>{t("sidebar.allSessions")}</span>
          </button>
        ) : null}
      </div>

      <div className="desk-sec-wrap">
        <div className="desk-sec">
          <span className="desk-sec__label" data-grouping-label={sectionLabel}>{t("sidebar.section.folders")}</span>
          <div className="ol-side-sec-tools">
            <button
              type="button"
              ref={groupButtonRef}
              className="desk-sec__btn"
              title={t("sidebar.groupSortTitle")}
              aria-label={t("sidebar.groupSortTitle")}
              aria-haspopup="menu"
              aria-expanded={groupMenuOpen}
              aria-controls="sidebar-group-menu"
              onClick={() => {
                const next = !groupMenuOpen;
                pendingGroupFocus.current = next;
                setGroupMenuOpen(next);
              }}
            >
              <SolarIcon name="list-filter" size={15} className="ic" />
            </button>
            {onOpenFolder ? (
              <button
                type="button"
                className="desk-sec__btn"
                title={t("sidebar.addFolder")}
                aria-label={t("sidebar.addFolder")}
                onClick={() => {
                  setGroupMenuOpen(false);
                  onOpenFolder();
                }}
              >
                <SolarIcon name="new-folder" size={15} className="ic" />
              </button>
            ) : null}
          </div>
        </div>
        {groupMenuOpen ? (
          <div
            id="sidebar-group-menu"
            role="menu"
            className="desk-menu"
            aria-label={t("sidebar.groupSortTitle")}
            onKeyDown={handleGroupMenuKeyDown}
          >
            <div className="desk-menu__title">{t("sidebar.menu.group")}</div>
            {(
              [
                ["folder", t("sidebar.menu.byFolder")],
                ["open", t("sidebar.menu.openSessions")],
              ] as const
            ).map(([value, label]) => (
              <button
                key={value}
                type="button"
                role="menuitemradio"
                aria-checked={grouping === value}
                className="desk-menu__item"
                onClick={() => handleSetGrouping(value)}
              >
                <span className="desk-menu__check" aria-hidden="true">
                  <SolarIcon name="check-circle" size={14} />
                </span>
                <span>{label}</span>
              </button>
            ))}
            {grouping !== "open" ? (
              <>
                <div className="desk-menu__sep" />
                <div className="desk-menu__title">{t("sidebar.menu.sort")}</div>
                {(
                  [
                    ["recent", t("sidebar.menu.recentActivity")],
                    ["name", t("sidebar.menu.name")],
                  ] as const
                ).map(([value, label]) => (
                  <button
                    key={value}
                    type="button"
                    role="menuitemradio"
                    aria-checked={sort === value}
                    className="desk-menu__item"
                    onClick={() => handleSetSort(value)}
                  >
                    <span className="desk-menu__check" aria-hidden="true">
                      <SolarIcon name="check-circle" size={14} />
                    </span>
                    <span>{label}</span>
                  </button>
                ))}
              </>
            ) : null}
          </div>
        ) : null}
      </div>

      <div className="desk-side-body">{renderList()}</div>

      {!isHistory ? (
        <div className="desk-foot">
          <div className="desk-quick" ref={quickRef}>
            <button
              type="button"
              ref={quickButtonRef}
              className="desk-quick__trigger"
              aria-haspopup="menu"
              aria-expanded={quickOpen}
              title={t("window.quickSettings")}
              aria-label={t("window.quickSettings")}
              onClick={() => setQuickOpen((prev) => !prev)}
            >
              <SolarIcon name="personalize" size={22} className="shrink-0" />
              <span className="desk-quick__label">{t("window.quickSettings")}</span>
            </button>
            <button
              type="button"
              className="desk-quick__gear"
              title={t("sidebar.settings")}
              aria-label={t("sidebar.settings")}
              onClick={() => {
                setQuickOpen(false);
                onOpenSettings?.();
              }}
            >
              <SolarIcon name="gear" size={19} className="ic" />
            </button>
            {quickOpen ? (
              <div
                className="wb-popup wb-quick desk-quick-menu"
                role="menu"
                aria-label={t("window.quickSettings")}
                onClick={(event) => {
                  if ((event.target as Element).closest("[data-dismiss]")) {
                    setQuickOpen(false);
                  }
                }}
              >
                {quickSettings}
                {onOpenShortcuts ? (
                  <button
                    type="button"
                    data-dismiss
                    className="desk-quick-menu__item"
                    onClick={onOpenShortcuts}
                  >
                    <SolarIcon name="command" size={15} />
                    <span>{t("sidebar.shortcuts")}</span>
                  </button>
                ) : null}
              </div>
            ) : null}
          </div>
        </div>
      ) : null}

      <ContextMenu
        open={contextMenu !== null}
        x={contextMenu?.x ?? 0}
        y={contextMenu?.y ?? 0}
        items={contextMenuItems}
        onClose={closeContextMenu}
        ariaLabel={t("sidebar.actionsMenuAria")}
      />

      {historyOpen && typeof document !== "undefined"
        ? createPortal(
            <div
              className="session-dialog-backdrop"
              onMouseDown={(event) => {
                if (event.target === event.currentTarget) {
                  setHistoryOpen(false);
                }
              }}
            >
              <section role="dialog" aria-modal="true" aria-label={t("sidebar.history.heading")} className="session-dialog">
                <div className="session-dialog__head">
                  <div>
                    <h2>{t("sidebar.history.heading")}</h2>
                    <p>{t("sidebar.history.description")}</p>
                  </div>
                  <button
                    type="button"
                    aria-label={t("sidebar.close")}
                    title={t("sidebar.close")}
                    onClick={() => setHistoryOpen(false)}
                  >
                    ×
                  </button>
                </div>
                <div className="session-dialog__search">
                  <input
                    type="search"
                    value={query}
                    autoFocus
                    onChange={(e) => handleSearchInput(e.target.value)}
                    placeholder={t("sidebar.searchPlaceholder")}
                    aria-label={t("sidebar.searchAria")}
                  />
                </div>
                <div className="session-dialog__body">
                  {error ? (
                    <div className="session-dialog__empty" role="alert">
                      <p>{t("sidebar.loadFailed", { error })}</p>
                      {onRetry ? (
                        <button type="button" onClick={onRetry}>
                          {t("sidebar.retry")}
                        </button>
                      ) : null}
                    </div>
                  ) : dialogSessions.length === 0 ? (
                    <p className="session-dialog__empty">
                      {loading
                        ? t("sidebar.empty.loading")
                        : query.trim()
                          ? t("sidebar.dialog.emptySearch")
                          : t("sidebar.dialog.empty")}
                    </p>
                  ) : (
                    dialogSessions.map((group) => (
                      <section key={group.bucket} className="session-dialog__group">
                        <h3>{group.label}</h3>
                        {group.items.map((item) => {
                          const ageText = item.ageText || formatSessionAge(item.updatedAt);
                          return (
                            <button
                              key={item.id}
                              type="button"
                              className="session-dialog__row"
                              onClick={() => handleSelect(item.id)}
                            >
                              <span className="session-dialog__main">
                                <span className="session-dialog__title">{item.title}</span>
                                {item.preview ? (
                                  <span className="session-dialog__preview">{item.preview}</span>
                                ) : null}
                              </span>
                              <span className="session-dialog__meta">
                                {item.project ? folderDisplayName(item.project) : ""}
                                {item.project && ageText ? " · " : ""}
                                {ageText}
                              </span>
                            </button>
                          );
                        })}
                      </section>
                    ))
                  )}
                </div>
              </section>
            </div>,
            document.body,
          )
        : null}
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
