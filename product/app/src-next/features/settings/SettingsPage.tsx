/**
 * 全窗口设置主组件：
 * - 顶部返回工作区栏 + Esc 快捷键退出；
 * - 左栏可折叠导航（窄条模式持久写入 ol_settings_nav_collapsed_v1）+ 搜索框 + 可折叠分组（搜索自动展开）；
 * - 右侧内容区从 ContributionRegistry<SettingsTabContribution> 动态加载激活页签，包独立 ErrorBoundary。
 */

import {
  useEffect,
  useMemo,
  useState,
  useSyncExternalStore,
  type ComponentType,
  type ReactNode,
} from "react";
import type {
  ContributionRegistry,
  SettingsTabContribution,
} from "../../core/registry";
import type { StorageLike } from "../../core/storage";
import { ErrorBoundary } from "../../shared/ErrorBoundary";
import { SolarIcon, type SolarIconName } from "../../shared/icons";
import { Button, cn } from "../../shared/ui";
import { getSettingsTabVisualSpec } from "./defaultSettingsTabs";
import {
  filterSettingsTabs,
  readSettingsNavCollapsedState,
  readSettingsRailCollapsed,
  resolveNavGroupCollapsed,
  setSettingsNavGroupCollapsedState,
  setSettingsRailCollapsed,
} from "./settingsModel";
import type {
  AppearanceSettingsPort,
  SettingsAppMetadata,
  SettingsTabComponentProps,
} from "./types";

export interface SettingsPageProps {
  readonly registry: ContributionRegistry<SettingsTabContribution>;
  readonly appearancePort?: AppearanceSettingsPort;
  readonly appMetadata?: SettingsAppMetadata;
  readonly initialTabId?: string;
  readonly storage?: StorageLike | null;
  readonly onClose?: () => void;
  readonly customTabRenderers?: Readonly<Record<string, () => ReactNode>>;
  readonly className?: string;
}

type LoadedTabMap = Readonly<Record<string, ComponentType<SettingsTabComponentProps>>>;

function resolveTabIcon(id: string): SolarIconName {
  const spec = getSettingsTabVisualSpec(id);
  return (spec?.iconName as SolarIconName | undefined) ?? "gear";
}

export function SettingsPage({
  registry,
  appearancePort,
  appMetadata,
  initialTabId = "appearance",
  storage,
  onClose,
  customTabRenderers,
  className,
}: SettingsPageProps) {
  const tabs = useSyncExternalStore(
    (listener) => {
      const sub = registry.onDidChange(listener);
      return () => sub.dispose();
    },
    () => registry.getSnapshot(),
    () => registry.getSnapshot(),
  );

  const [activeTabId, setActiveTabId] = useState<string>(initialTabId);
  const [searchQuery, setSearchQuery] = useState<string>("");
  const [railCollapsed, setRailCollapsed] = useState<boolean>(() =>
    readSettingsRailCollapsed(storage),
  );
  const [navCollapsedMap, setNavCollapsedMap] = useState<Record<string, boolean>>(() =>
    readSettingsNavCollapsedState(storage),
  );
  const [loadedComponents, setLoadedComponents] = useState<LoadedTabMap>({});
  const [loadError, setLoadError] = useState<string | null>(null);

  // Esc 快捷键退出设置页（输入框内按 Esc 若有搜索词则先清空搜索，再退出）
  useEffect(() => {
    if (typeof window === "undefined") {
      return;
    }
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key !== "Escape") {
        return;
      }
      if (event.defaultPrevented) {
        return;
      }
      event.preventDefault();
      onClose?.();
    };
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [onClose]);

  const filterResult = useMemo(
    () => filterSettingsTabs(tabs, searchQuery),
    [tabs, searchQuery],
  );

  const resolvedActiveTab = useMemo(() => {
    const exact = tabs.find((item) => item.id === activeTabId);
    if (exact) {
      return exact;
    }
    return filterResult.matchedTabs[0] ?? tabs[0];
  }, [tabs, activeTabId, filterResult.matchedTabs]);

  // 动态加载激活页签组件（若已由 customTabRenderers 接管则跳过）
  useEffect(() => {
    if (!resolvedActiveTab) {
      return;
    }
    if (customTabRenderers?.[resolvedActiveTab.id]) {
      setLoadError(null);
      return;
    }
    if (loadedComponents[resolvedActiveTab.id]) {
      setLoadError(null);
      return;
    }
    let cancelled = false;
    setLoadError(null);
    resolvedActiveTab
      .loadComponent()
      .then((mod) => {
        if (cancelled) {
          return;
        }
        const Comp = mod.default as ComponentType<SettingsTabComponentProps>;
        setLoadedComponents((prev) => ({ ...prev, [resolvedActiveTab.id]: Comp }));
      })
      .catch((err: unknown) => {
        if (cancelled) {
          return;
        }
        setLoadError(err instanceof Error ? err.message : "设置模块加载失败");
      });
    return () => {
      cancelled = true;
    };
  }, [resolvedActiveTab, loadedComponents]);

  const handleToggleRail = () => {
    const next = !railCollapsed;
    setRailCollapsed(next);
    setSettingsRailCollapsed(next, storage);
  };

  const handleToggleNavGroup = (group: string) => {
    const currentlyCollapsed = navCollapsedMap[group] === true;
    const nextMap = setSettingsNavGroupCollapsedState(
      group,
      !currentlyCollapsed,
      storage,
    );
    setNavCollapsedMap(nextMap);
  };

  const ActiveTabComponent = resolvedActiveTab
    ? loadedComponents[resolvedActiveTab.id]
    : undefined;

  return (
    <section
      aria-label="全窗口设置"
      className={cn(
        "feature-panel flex h-full w-full flex-col overflow-hidden bg-[var(--surface-paper)] text-[var(--ol-text)]",
        className,
      )}
    >
      {/* 顶部返回栏 */}
      <header className="flex h-12 shrink-0 items-center justify-between gap-3 border-b border-[var(--border-subtle)] bg-[var(--surface-rail)] px-4">
        <div className="flex items-center gap-2.5">
          {onClose ? (
            <Button
              variant="ghost"
              size="sm"
              onClick={onClose}
              aria-label="返回工作区"
              data-testid="settings-back-btn"
            >
              <SolarIcon name="chevron" size={14} className="rotate-180" />
              返回工作区
            </Button>
          ) : null}
          <h1 className="text-sm font-semibold text-[var(--ol-ink)]">设置</h1>
        </div>
        <div className="flex items-center gap-2 text-xs text-[var(--text-muted)]">
          <span>Esc 退出</span>
        </div>
      </header>

      {/* 主体两栏 */}
      <div
        className={cn(
          "feature-panel__main grid min-h-0 flex-1",
          railCollapsed
            ? "grid-cols-[58px_minmax(0,1fr)]"
            : "grid-cols-[clamp(220px,19vw,248px)_minmax(0,1fr)]",
        )}
      >
        {/* 左栏导航 */}
        <aside
          aria-label="设置导航"
          data-rail-collapsed={railCollapsed ? "1" : "0"}
          className="feature-panel__rail flex min-h-0 flex-col border-r border-[var(--border-subtle)] bg-[var(--surface-rail)]"
        >
          <div className="flex items-center gap-1.5 px-2.5 pt-3 pb-2">
            {!railCollapsed ? (
              <div className="feature-search flex h-8 min-w-0 flex-1 items-center gap-1.5 rounded-[9px] border border-[var(--border-subtle)] bg-[var(--surface-card)] px-2.5">
                <SolarIcon
                  name="search"
                  size={14}
                  className="shrink-0 text-[var(--text-muted)]"
                />
                <input
                  type="search"
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.currentTarget.value)}
                  placeholder="搜索设置..."
                  aria-label="搜索设置"
                  className="feature-search__input min-w-0 flex-1 bg-transparent text-[13px] text-[var(--ol-ink)] placeholder:text-[var(--text-muted)] focus:outline-none"
                />
                {searchQuery.trim().length > 0 ? (
                  <button
                    type="button"
                    aria-label="清空搜索"
                    onClick={() => setSearchQuery("")}
                    className="ol-settings-search-clear inline-flex h-5 w-5 shrink-0 cursor-pointer items-center justify-center rounded-[5px] text-sm text-[var(--text-muted)] hover:bg-[var(--ol-hover)] hover:text-[var(--ol-ink)]"
                  >
                    ×
                  </button>
                ) : null}
              </div>
            ) : null}

            <Button
              variant="icon"
              size="sm"
              onClick={handleToggleRail}
              aria-label={railCollapsed ? "展开设置导航栏" : "折叠设置导航栏"}
              title={railCollapsed ? "展开导航" : "折叠为窄条"}
              data-testid="settings-rail-toggle"
            >
              <SolarIcon name="sidebar-left" size={16} />
            </Button>
          </div>

          <nav className="feature-panel__tabs min-h-0 flex-1 overflow-y-auto px-2 pb-4">
            {filterResult.groups.length === 0 ? (
              !railCollapsed ? (
                <div className="px-3 py-6 text-center text-xs text-[var(--text-muted)]">
                  未找到匹配的设置项
                </div>
              ) : null
            ) : (
              filterResult.groups.map(({ group, tabs: groupTabs }) => {
                const isGroupCollapsed = railCollapsed
                  ? false
                  : resolveNavGroupCollapsed({
                      group,
                      savedNavState: navCollapsedMap,
                      isSearching: filterResult.isSearching,
                      autoExpandedGroups: filterResult.autoExpandedGroups,
                      activeTabGroup: resolvedActiveTab?.group,
                    });

                return (
                  <div key={group} className="mb-1">
                    {!railCollapsed ? (
                      <button
                        type="button"
                        aria-expanded={!isGroupCollapsed}
                        data-ol-nav-collapsible="1"
                        data-ol-nav-collapsed={isGroupCollapsed ? "1" : "0"}
                        onClick={() => handleToggleNavGroup(group)}
                        className="feature-tab__group flex w-full cursor-pointer items-center justify-between rounded-[6px] px-2 py-1.5 text-left text-[11px] font-semibold tracking-wider text-[var(--text-muted)] hover:text-[var(--ol-ink)]"
                      >
                        <span className="truncate">{group}</span>
                        <SolarIcon
                          name="chevron"
                          size={12}
                          className={cn(
                            "ol-nav-group__chev shrink-0 transition-transform",
                            !isGroupCollapsed && "rotate-90",
                          )}
                        />
                      </button>
                    ) : null}

                    {!isGroupCollapsed ? (
                      <div className="flex flex-col gap-0.5">
                        {groupTabs.map((tab) => {
                          const isActive = resolvedActiveTab?.id === tab.id;
                          return (
                            <button
                              key={tab.id}
                              type="button"
                              aria-current={isActive ? "page" : undefined}
                              title={railCollapsed ? tab.title : undefined}
                              onClick={() => setActiveTabId(tab.id)}
                              className={cn(
                                "feature-tab relative flex w-full cursor-pointer items-center gap-2.5 rounded-[7px] px-2.5 py-1.5 text-left text-[13.5px] transition-colors",
                                railCollapsed && "justify-center px-0",
                                isActive
                                  ? "is-active bg-[var(--ol-selected)] font-semibold text-[var(--ol-ink)] shadow-[inset_0_0_0_1px_var(--border-subtle)]"
                                  : "text-[var(--ol-text)] hover:bg-[var(--ol-hover)] hover:text-[var(--ol-ink)]",
                              )}
                            >
                              <SolarIcon
                                name={resolveTabIcon(tab.id)}
                                size={16}
                                className={cn(
                                  "ic shrink-0",
                                  isActive
                                    ? "text-[var(--ol-cool)]"
                                    : "text-[var(--text-muted)]",
                                )}
                              />
                              {!railCollapsed ? (
                                <span className="truncate">{tab.title}</span>
                              ) : null}
                            </button>
                          );
                        })}
                      </div>
                    ) : null}
                  </div>
                );
              })
            )}
          </nav>
        </aside>

        {/* 右侧内容区：独立 ErrorBoundary 隔离 */}
        <main className="feature-panel__body min-h-0 overflow-y-auto bg-[var(--surface-paper)] px-6 py-8 md:px-12">
          <ErrorBoundary
            scope="settings-content"
            resetKeys={[resolvedActiveTab?.id ?? "none"]}
          >
            {resolvedActiveTab && customTabRenderers?.[resolvedActiveTab.id] ? (
              customTabRenderers[resolvedActiveTab.id]!()
            ) : loadError ? (
              <div
                role="alert"
                className="mx-auto max-w-[640px] rounded-[12px] border border-[var(--ol-danger-border)] bg-[var(--ol-danger-bg)] p-4 text-sm text-[var(--ol-danger)]"
              >
                设置页加载失败：{loadError}
              </div>
            ) : resolvedActiveTab && ActiveTabComponent ? (
              <ActiveTabComponent
                tab={resolvedActiveTab}
                appearancePort={appearancePort}
                appMetadata={appMetadata}
              />
            ) : (
              <div className="mx-auto max-w-[880px] py-12 text-center text-sm text-[var(--text-muted)]">
                正在加载设置页...
              </div>
            )}
          </ErrorBoundary>
        </main>
      </div>
    </section>
  );
}
