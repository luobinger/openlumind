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
import avatarUrl from "../../../../release/frontend/superadmin-avatar.webp";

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
  /** 账户弹层里的快捷键入口 */
  onOpenShortcuts?: () => void;
  /** 账户弹层里的快捷设置（与顶栏共用同一份真实控件） */
  quickSettings?: ReactNode;
  /** 是否正在加载会话列表 */
  loading?: boolean;
  /** 加载或检索错误信息 */
  error?: string | null;
  /** 底部账号显示名 */
  accountLabel?: string;
  /** 账号副标题（如「已登录 · 本地超级管理员」），写入按钮 title 与 aria-label */
  accountHint?: string;
  /** 账号方案标记（如 Ultra）；空串不渲染 */
  accountPlan?: string;
  /** 本地管理员使用应用内头像，而不是首字母圆片 */
  showLocalAvatar?: boolean;
  /** 可选：应用事件总线，用于在选中对话时发射 `session:selected` */
  eventBus?: TypedEventBus<AppEventMap>;
  /** 可选：自定义存储适配器（默认使用浏览器 localStorage） */
  storage?: StorageLike | null;
  /** 语言（影响时间分段标题，默认 zh） */
  locale?: SidebarLocale;
  /** 默认分组方式；对话侧栏默认最近，IDE 历史面板默认文件夹 */
  defaultGrouping?: SidebarGrouping;
  /** history：嵌在 IDE 助手历史弹层里，不渲染底部账户栏 */
  variant?: "sidebar" | "history";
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
  accountLabel = "openlumind",
  accountHint = "",
  accountPlan = "",
  showLocalAvatar = false,
  eventBus,
  storage,
  locale = "zh",
  defaultGrouping,
  variant = "sidebar",
  className,
}: SidebarProps) {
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
  const [accountOpen, setAccountOpen] = useState(false);
  const groupMenuRef = useRef<HTMLDivElement | null>(null);
  const accountRef = useRef<HTMLDivElement | null>(null);
  const initialQueryRef = useRef(initialQuery);

  useEffect(() => {
    if (initialQuery === initialQueryRef.current) {
      return;
    }
    initialQueryRef.current = initialQuery;
    setQuery(initialQuery);
  }, [initialQuery]);

  useEffect(() => {
    if (!groupMenuOpen && !accountOpen && !historyOpen) {
      return;
    }
    const handleOutside = (event: PointerEvent) => {
      const target = event.target as Node;
      if (groupMenuOpen && !groupMenuRef.current?.contains(target)) {
        setGroupMenuOpen(false);
      }
      if (accountOpen && !accountRef.current?.contains(target)) {
        setAccountOpen(false);
      }
    };
    const handleEscape = (event: globalThis.KeyboardEvent) => {
      if (event.key !== "Escape") {
        return;
      }
      if (historyOpen) {
        event.preventDefault();
        setHistoryOpen(false);
        return;
      }
      if (groupMenuOpen || accountOpen) {
        event.preventDefault();
        setGroupMenuOpen(false);
        setAccountOpen(false);
      }
    };
    document.addEventListener("pointerdown", handleOutside);
    document.addEventListener("keydown", handleEscape);
    return () => {
      document.removeEventListener("pointerdown", handleOutside);
      document.removeEventListener("keydown", handleEscape);
    };
  }, [accountOpen, groupMenuOpen, historyOpen]);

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
  };

  const handleSetSort = (next: SidebarSort) => {
    setSort(next);
    writeSidebarSort(next, storage);
    setGroupMenuOpen(false);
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
  const accountTitle = accountHint ? `${accountLabel}\n${accountHint}` : accountLabel;
  const sectionLabel =
    grouping === "folder" ? "文件夹" : grouping === "open" ? "已打开的会话" : "最近";
  // 空态文案对齐原版 i18n：desktop.emptyFolders / noOpenSessions / emptyChats。
  const emptyText = query.trim()
    ? "未找到匹配的对话"
    : loading
      ? "正在加载会话..."
      : grouping === "open"
        ? "没有打开着的会话"
        : grouping === "folder"
          ? "新会话会按文件夹列在这里"
          : "新对话会列在这里";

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
            aria-label="重命名会话"
            onChange={(e) => setRenameValue(e.target.value)}
            onKeyDown={(e) => handleRenameKeyDown(e, item.id)}
            onBlur={cancelRename}
            className="desk-sess__rename"
          />
        ) : (
          <div
            className={cn(
              "desk-sess-shell",
              isSelected && "is-active",
              hasRowActions && "has-x",
            )}
          >
            <button
              type="button"
              aria-current={isSelected ? "page" : undefined}
              onClick={() => handleSelect(item.id)}
              className={cn("desk-sess", isSelected && "is-active")}
            >
              <span className="desk-sess__name">{item.title}</span>
              {ageText ? <span className="desk-sess__age">{ageText}</span> : null}
            </button>
            {isConfirmingDelete ? (
              <span className="desk-sess__confirm">
                <button
                  type="button"
                  aria-label="确认删除会话"
                  onClick={() => confirmDelete(item.id)}
                >
                  确认
                </button>
                <button
                  type="button"
                  aria-label="取消删除会话"
                  onClick={() => setConfirmDeleteId(null)}
                >
                  取消
                </button>
              </span>
            ) : hasRowActions ? (
              <span className="desk-sess__actions">
                {onRenameSession ? (
                  <button
                    type="button"
                    aria-label="重命名会话"
                    title="重命名"
                    onClick={() => startRename(item)}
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
        className={cn(
          "desk-folder",
          !isCollapsed && "is-open",
          isCurrent && "is-current",
        )}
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
              title={`在 ${group.label} 里新建会话`}
              aria-label={`在 ${group.label} 里新建会话`}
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
              <p className="desk-folder__hint">还没有会话</p>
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
            加载会话失败：{error}
          </p>
          {onRetry ? (
            <button type="button" onClick={onRetry} className="desk-empty__retry">
              <SolarIcon name="refresh" size={12} />
              <span>重试</span>
            </button>
          ) : null}
        </div>
      );
    }

    if (groups.length === 0) {
      return (
        <div
          className="desk-empty desk-empty--none"
          aria-label={query.trim() ? "未找到匹配的对话" : "暂无会话，点击上方开始新对话"}
        >
          {/* 原版 DOM 顺序是文案在上、插画在下；顺序反了会让窄侧栏的空态上下跳动。 */}
          <p className="desk-empty__text">{emptyText}</p>
          <span className="desk-empty__art" aria-hidden="true">
            <SolarIcon name="chat" size={56} />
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
      aria-label={isHistory ? "会话历史" : "近期对话侧栏"}
      data-ol-sidebar="true"
      data-sidebar-variant={variant}
      className={cn("desk-side", isHistory && "wb-history-side", className)}
    >
      {isHistory ? (
        <div className="session-history-head">
          <h2>会话</h2>
          <p>更早的对话会压成摘要留在上下文里，不只是屏幕上还看得见的那些。</p>
        </div>
      ) : null}

      <div className="desk-side-head">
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
          <span>新会话</span>
        </button>
        {!isHistory ? (
          <button
            type="button"
            className="desk-side-btn"
            data-act="history"
            onClick={() => setHistoryOpen(true)}
          >
            <SolarIcon name="history" size={16} className="ic" />
            <span>全部会话</span>
          </button>
        ) : null}
      </div>

      <div className="desk-sec-wrap" ref={groupMenuRef}>
        <div className="desk-sec">
          <span className="desk-sec__label">{sectionLabel}</span>
          <button
            type="button"
            className="desk-sec__btn"
            title="分组和排序"
            aria-label="分组和排序"
            aria-haspopup="menu"
            aria-expanded={groupMenuOpen}
            onClick={() => setGroupMenuOpen((prev) => !prev)}
          >
            <SolarIcon name="list-filter" size={15} className="ic" />
          </button>
          {grouping === "folder" && onOpenFolder ? (
            <button
              type="button"
              className="desk-sec__btn"
              title="添加文件夹"
              aria-label="添加文件夹"
              onClick={() => {
                setGroupMenuOpen(false);
                onOpenFolder();
              }}
            >
              <SolarIcon name="new-folder" size={15} className="ic" />
            </button>
          ) : null}
        </div>
        {groupMenuOpen ? (
          <div role="menu" className="desk-menu" aria-label="分组和排序">
            <div className="desk-menu__title">分组</div>
            {(
              [
                ["folder", "按文件夹"],
                ["open", "已打开的会话"],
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
                <div className="desk-menu__title">排序</div>
                {(
                  [
                    ["recent", "最近活动"],
                    ["name", "名称"],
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
          <div className="desk-account" ref={accountRef}>
            <button
              type="button"
              className={cn("desk-account__me", accountOpen && "is-open")}
              aria-haspopup="menu"
              aria-expanded={accountOpen}
              title={accountTitle}
              aria-label={accountTitle}
              onClick={() => setAccountOpen((prev) => !prev)}
            >
              <span
                className={cn(
                  "desk-account__avatar",
                  showLocalAvatar && "is-filled has-img",
                )}
                aria-hidden="true"
              >
                {showLocalAvatar ? (
                  <img src={avatarUrl} alt="" referrerPolicy="no-referrer" />
                ) : (
                  avatarInitial
                )}
              </span>
              <span className="desk-account__name" translate="no">
                {accountLabel}
              </span>
              {accountPlan ? (
                <span className="desk-account__plan" translate="no">
                  {accountPlan}
                </span>
              ) : null}
              <SolarIcon name="caret" size={14} className="desk-account__caret" />
            </button>
            <button
              type="button"
              className="desk-account__gear"
              title="设置"
              aria-label="设置"
              onClick={() => {
                setAccountOpen(false);
                onOpenSettings?.();
              }}
            >
              <SolarIcon name="gear" size={19} className="ic" />
            </button>
            {accountOpen ? (
              <div
                className="wb-popup wb-quick desk-account-menu"
                role="menu"
                aria-label="账户与快捷设置"
                onClick={(event) => {
                  if ((event.target as Element).closest("[data-dismiss]")) {
                    setAccountOpen(false);
                  }
                }}
              >
                {quickSettings}
                {onOpenShortcuts ? (
                  <button
                    type="button"
                    data-dismiss
                    className="desk-account-menu__item"
                    onClick={onOpenShortcuts}
                  >
                    <SolarIcon name="command" size={15} />
                    <span>快捷键</span>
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
        ariaLabel="会话操作菜单"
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
              <section role="dialog" aria-label="会话" className="session-dialog">
                <div className="session-dialog__head">
                  <div>
                    <h2>会话</h2>
                    <p>更早的对话会压成摘要留在上下文里，不只是屏幕上还看得见的那些。</p>
                  </div>
                  <button
                    type="button"
                    aria-label="关闭"
                    title="关闭"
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
                    placeholder="搜索会话、项目、文件线索…"
                    aria-label="搜索会话、项目、文件线索"
                  />
                </div>
                <div className="session-dialog__body">
                  {error ? (
                    <div className="session-dialog__empty" role="alert">
                      <p>加载会话失败：{error}</p>
                      {onRetry ? (
                        <button type="button" onClick={onRetry}>
                          重试
                        </button>
                      ) : null}
                    </div>
                  ) : dialogSessions.length === 0 ? (
                    <p className="session-dialog__empty">
                      {loading
                        ? "正在加载会话..."
                        : query.trim()
                          ? "未找到匹配的会话"
                          : "还没有会话"}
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
