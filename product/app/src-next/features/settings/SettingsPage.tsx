/**
 * 全窗口设置主组件：
 * - 右上角极简 × 关闭按钮 + Esc 快捷键退出；
 * - 左栏 244px 可折叠导航（窄条模式持久写入 ol_settings_nav_collapsed_v1）+ 搜索框 + 4 固定分组（搜索自动展开）；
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
  GeneralSettingsPort,
  SecuritySettingsPort,
  SettingsAppMetadata,
  SettingsTabComponentProps,
  UpdaterSettingsPort,
} from "./types";

export interface SettingsPageProps {
  readonly registry: ContributionRegistry<SettingsTabContribution>;
  readonly appearancePort?: AppearanceSettingsPort;
  readonly generalPort?: GeneralSettingsPort;
  readonly securityPort?: SecuritySettingsPort;
  readonly updaterPort?: UpdaterSettingsPort;
  readonly mcpSlot?: ReactNode;
  readonly skillsSlot?: ReactNode;
  readonly extensionsSlot?: ReactNode;
  readonly workspaceRoots?: readonly string[];
  readonly appMetadata?: SettingsAppMetadata;
  readonly initialTabId?: string;
  readonly tabRequest?: number;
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
  generalPort,
  securityPort,
  updaterPort,
  mcpSlot,
  skillsSlot,
  extensionsSlot,
  workspaceRoots,
  appMetadata,
  initialTabId = "appearance",
  tabRequest,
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
  useEffect(() => {
    setActiveTabId(initialTabId);
  }, [initialTabId, tabRequest]);
  const [searchQuery, setSearchQuery] = useState<string>("");
  const [narrowMenu, setNarrowMenu] = useState(false);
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
        "feature-panel flex h-full w-full flex-col overflow-hidden bg-[var(--ol-paper)] text-[var(--ol-text)]",
        className,
      )}
    >
      {/* 主体两栏 */}
      <div
        className="grid min-h-0 flex-1"
        style={{
          gridTemplateColumns: railCollapsed
            ? "58px minmax(0, 1fr)"
            : "var(--settings-width, 244px) minmax(0, 1fr)",
        }}
      >
        {/* 左栏导航 */}
        <aside
          aria-label="设置导航"
          data-expanded={narrowMenu}
          data-rail-collapsed={railCollapsed ? "1" : "0"}
          className="flex min-h-0 flex-col border-r border-[var(--ol-line)] bg-[var(--ol-rail)]"
        >
          <div className="wb-search-row flex items-center gap-1.5 px-2.5 pt-3 pb-2">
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
                  placeholder="搜索设置"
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
              onClick={() => {
                if (window.matchMedia("(max-width: 760px)").matches) {
                  if (railCollapsed) handleToggleRail();
                  setNarrowMenu(!narrowMenu);
                } else handleToggleRail();
              }}
              aria-label={railCollapsed ? "展开设置导航栏" : "折叠设置导航栏"}
              title={railCollapsed ? "展开导航" : "折叠为窄条"}
              data-testid="settings-rail-toggle"
            >
              <SolarIcon name="sidebar-left" size={16} />
            </Button>
          </div>

          <nav className="min-h-0 flex-1 overflow-y-auto px-2.5 pb-4">
            {filterResult.groups.length === 0 ? (
              !railCollapsed ? (
                <div className="px-3 py-6 text-center text-xs text-[var(--text-muted)]">
                  未找到匹配的设置项
                </div>
              ) : null
            ) : (
              filterResult.groups.map(({ group, tabs: groupTabs }, groupIndex) => {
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
                  <div
                    key={group}
                    className={cn(
                      "mb-1.5",
                      groupIndex > 0 && !railCollapsed && "mt-2.5 border-t border-[var(--ol-line)] pt-2",
                    )}
                  >
                    {!railCollapsed ? (
                      <button
                        type="button"
                        aria-expanded={!isGroupCollapsed}
                        data-ol-nav-collapsible="1"
                        data-ol-nav-collapsed={isGroupCollapsed ? "1" : "0"}
                        onClick={() => handleToggleNavGroup(group)}
                        className="flex w-full cursor-pointer items-center justify-between rounded-[6px] px-2 py-1 text-left text-[11px] font-medium text-[var(--text-muted)] transition-colors hover:text-[var(--ol-ink)]"
                      >
                        <span className="truncate">{group}</span>
                        <SolarIcon
                          name="chevron"
                          size={12}
                          className={cn(
                            "ol-nav-group__chev shrink-0 opacity-65 transition-transform",
                            !isGroupCollapsed && "rotate-90",
                          )}
                        />
                      </button>
                    ) : null}

                    {!isGroupCollapsed ? (
                      <div className="mt-0.5 flex flex-col gap-0.5">
                        {[...groupTabs].sort((a,b) => Number(b.id === "general") - Number(a.id === "general")).map((tab) => {
                          const isActive = resolvedActiveTab?.id === tab.id;
                          return (
                            <button
                              key={tab.id}
                              type="button"
                              aria-current={isActive ? "page" : undefined}
                              aria-label={tab.title} title={tab.title}
                              onClick={() => { setActiveTabId(tab.id); setNarrowMenu(false); }}
                              className={cn(
                                "relative flex w-full cursor-pointer items-center gap-2.5 rounded-[7px] px-2.5 py-1.5 text-left text-[13.5px] transition-colors",
                                railCollapsed && "justify-center px-0",
                                isActive
                                  ? "is-active bg-[var(--ol-hover)] font-medium text-[var(--ol-ink)]"
                                  : "text-[var(--ol-text)] hover:bg-[var(--ol-hover)] hover:text-[var(--ol-ink)]",
                              )}
                            >
                              <SolarIcon
                                name={resolveTabIcon(tab.id)}
                                size={16}
                                className={cn(
                                  "ic shrink-0",
                                  isActive
                                    ? "text-[var(--ol-ink)]"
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

        {/* 右侧内容区：右上角极简关闭按钮 + 独立 ErrorBoundary 隔离 */}
        <main className="relative min-h-0 min-w-0 overflow-y-auto bg-[var(--ol-paper)] px-4 pt-9 md:px-12">
          {onClose ? (
            <button
              type="button"
              onClick={onClose}
              aria-label="关闭设置"
              title="关闭设置 (Esc)"
              data-testid="settings-back-btn"
              className="fixed top-[57px] right-4 z-10 inline-flex h-7 w-7 cursor-pointer items-center justify-center rounded-[7px] text-base leading-none text-[var(--text-muted)] transition-colors hover:bg-[var(--ol-hover)] hover:text-[var(--ol-ink)]"
            >
              ×
            </button>
          ) : null}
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
                generalPort={generalPort}
                securityPort={securityPort}
                updaterPort={updaterPort}
                mcpSlot={mcpSlot}
                skillsSlot={skillsSlot}
                extensionsSlot={extensionsSlot}
                workspaceRoots={workspaceRoots}
                storage={storage}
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
