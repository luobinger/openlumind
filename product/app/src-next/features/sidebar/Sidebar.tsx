import { useMemo, useState } from "react";
import type { AppEventMap, TypedEventBus } from "../../core/events";
import type { StorageLike } from "../../core/storage";
import { ErrorBoundary } from "../../shared/ErrorBoundary";
import { SolarIcon } from "../../shared/icons";
import { Button, cn } from "../../shared/ui";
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
  onSelectSession?: (sessionId: string) => void;
  /** 新建对话回调 */
  onNewSession?: () => void;
  /** 底部设置入口回调 */
  onOpenSettings?: () => void;
  /** 可选：应用事件总线，用于在选中对话时发射 `session:selected` */
  eventBus?: TypedEventBus<AppEventMap>;
  /** 可选：自定义存储适配器（默认使用浏览器 localStorage） */
  storage?: StorageLike | null;
  /** 语言（影响时间分段标题，默认 zh） */
  locale?: SidebarLocale;
  className?: string;
}

function SidebarContent({
  sessions,
  activeSessionId = null,
  onSelectSession,
  onNewSession,
  onOpenSettings,
  eventBus,
  storage,
  locale = "zh",
  className,
}: SidebarProps) {
  const [query, setQuery] = useState("");
  const [collapsedBuckets, setCollapsedBuckets] = useState<Set<TimeBucketKey>>(() =>
    readCollapsedTimeBuckets(storage),
  );

  const filteredSessions = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) {
      return sessions;
    }
    return sessions.filter(
      (item) =>
        item.title.toLowerCase().includes(q) ||
        (item.preview ? item.preview.toLowerCase().includes(q) : false),
    );
  }, [sessions, query]);

  const groups = useMemo(
    () => groupSessionsByTime(filteredSessions, { locale }),
    [filteredSessions, locale],
  );

  const handleToggleBucket = (bucket: TimeBucketKey) => {
    const next = toggleCollapsedTimeBucket(bucket, storage);
    setCollapsedBuckets(new Set(next));
  };

  const handleSelect = (sessionId: string) => {
    onSelectSession?.(sessionId);
    eventBus?.emit("session:selected", { sessionId });
  };

  return (
    <aside
      aria-label="近期对话侧栏"
      data-ol-sidebar="true"
      className={cn(
        "desk-side flex h-full w-64 shrink-0 flex-col border-r border-[var(--ol-line)] bg-[var(--ol-rail)] text-[var(--ol-text)]",
        className,
      )}
    >
      {/* 顶部操作区：青绿主操作色新建对话按钮 + 搜索筛选框 */}
      <div className="desk-side-head flex flex-col gap-2 border-b border-[var(--ol-line)] p-2.5">
        <Button
          variant="primary"
          size="md"
          onClick={onNewSession}
          className="w-full justify-start gap-2 font-medium"
        >
          <SolarIcon name="chat-add" size={16} />
          <span>新建对话</span>
        </Button>

        <label className="desk-files__filter flex h-8 items-center gap-2 rounded-[var(--ol-radius)] border border-[var(--ol-line)] bg-[var(--ol-paper)] px-2.5 text-[12px] text-[var(--ol-muted)] shadow-[var(--ol-inset)] focus-within:border-[var(--ol-cool)] focus-within:text-[var(--ol-ink)]">
          <SolarIcon name="search" size={14} className="shrink-0 text-[var(--ol-muted)]" />
          <input
            type="search"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="筛选近期对话..."
            aria-label="筛选近期对话"
            className="w-full min-w-0 bg-transparent text-[12.5px] text-[var(--ol-ink)] placeholder:text-[var(--ol-muted)] focus:outline-none"
          />
        </label>
      </div>

      {/* 中部：时间分段可折叠历史对话列表 */}
      <div className="desk-chats flex-1 overflow-y-auto px-2 py-2">
        {groups.length === 0 ? (
          <div className="px-2 py-6 text-center text-[12px] text-[var(--ol-muted)]">
            {query.trim() ? "未找到匹配的对话" : "暂无近期对话"}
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
                        return (
                          <li key={item.id}>
                            <button
                              type="button"
                              aria-current={isSelected ? "page" : undefined}
                              onClick={() => handleSelect(item.id)}
                              className={cn(
                                "desk-sess flex w-full cursor-pointer items-center justify-between gap-2 rounded-[var(--ol-radius)] px-2.5 py-1.5 text-left transition-colors",
                                isSelected
                                  ? "bg-[var(--ol-selected)] text-[var(--ol-ink)] shadow-[var(--ol-highlight)]"
                                  : "text-[var(--ol-text)] hover:bg-[var(--ol-hover)]",
                              )}
                            >
                              <span className="min-w-0 flex-1 truncate text-[13px] font-medium">
                                {item.title}
                              </span>
                              {item.ageText ? (
                                <span className="desk-sess__age shrink-0 text-[11px] tabular-nums text-[var(--ol-muted)]">
                                  {item.ageText}
                                </span>
                              ) : null}
                            </button>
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

      {/* 底部：设置入口 */}
      <div className="border-t border-[var(--ol-line)] p-2">
        <Button
          variant="ghost"
          size="sm"
          onClick={onOpenSettings}
          className="w-full justify-between px-2.5 text-[12.5px] text-[var(--ol-muted)] hover:text-[var(--ol-ink)]"
        >
          <span className="flex items-center gap-2">
            <SolarIcon name="gear" size={15} />
            <span>设置</span>
          </span>
          <kbd className="rounded border border-[var(--ol-line)] bg-[var(--ol-key)] px-1 text-[10px] text-[var(--ol-muted)]">
            ⌘,
          </kbd>
        </Button>
      </div>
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
