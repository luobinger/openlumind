/**
 * 全窗口设置主组件：
 * - 原版同构的左栏分组、搜索、快捷跳转与右侧滚动内容区；
 * - 兼容旧内部 tab ID（layout / reading / privacy / personalization / plugins / experiments 等）；
 * - 动态加载 ContributionRegistry<SettingsTabContribution>，并保留现有 customTabRenderers / slot。
 */

import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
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
import { SolarIcon, type SolarIconName } from "../../shared/icons/solarIcons";
import { useI18n } from "../../shared/i18n";
import { isImeComposing } from "../../shared/keyboard";
import { cn } from "../../shared/ui";
import { SettingsHeader, SettingsInlineNotice, SettingsSearchTarget } from "./SettingsSections";
import { getSettingsTabVisualSpec } from "./defaultSettingsTabs";
import {
  filterSettingsTabs,
  resolveActiveSettingsTab,
  searchSettings,
  type SettingsHit,
  readSettingsRailCollapsed,
  resolveSettingsTabId,
  setSettingsRailCollapsed,
} from "./settingsModel";
import {
  TRANSLATED_SETTINGS_TABS,
  localizeSettingsGroupLabel,
  localizeSettingsTabTitle,
} from "./settingsLocale";
import type {
  AppearanceSettingsPort,
  GeneralSettingsPort,
  SecuritySettingsPort,
  AgentSettingsPort,
  SettingsAppMetadata,
  SettingsTabComponentProps,
  UpdaterSettingsPort,
} from "./types";
import { localizeSettingsTabDescription } from "./settingsLocale";

const MAIN_RAIL_TAB_IDS: ReadonlySet<string> = new Set([
  "general", "appearance", "editor", "shortcuts",
  "agent", "security", "computer", "memory", "routing", "models",
  "extensions", "mcp", "skills", "office",
  "labs", "about",
]);

function resolveSettingsHeaderCopy(
  tab: { readonly id: string; readonly title: string } | null | undefined,
  locale: "zh-CN" | "en-US",
): { readonly title: string; readonly description: string } {
  if (!tab) return { title: "", description: "" };
  const fallbackDesc = getSettingsTabVisualSpec(tab.id)?.description ?? "";
  const localized = localizeSettingsTabDescription(tab as never, locale);
  return {
    title: localizeSettingsTabTitle(tab as never, locale) || tab.title,
    description: localized || fallbackDesc,
  };
}


export interface SettingsPageProps {
  readonly registry: ContributionRegistry<SettingsTabContribution>;
  readonly appearancePort?: AppearanceSettingsPort;
  readonly generalPort?: GeneralSettingsPort;
  readonly securityPort?: SecuritySettingsPort;
  readonly agentPort?: AgentSettingsPort;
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
  return spec?.iconName ?? "gear";
}

export function SettingsPage({
  registry,
  appearancePort,
  generalPort,
  securityPort,
  agentPort,
  updaterPort,
  mcpSlot,
  skillsSlot,
  extensionsSlot,
  workspaceRoots,
  appMetadata,
  initialTabId = "general",
  tabRequest,
  storage,
  onClose,
  customTabRenderers,
  className,
}: SettingsPageProps) {
  const { locale, t } = useI18n();
  const tabs = useSyncExternalStore(
    (listener) => {
      const sub = registry.onDidChange(listener);
      return () => sub.dispose();
    },
    () => registry.getSnapshot(),
    () => registry.getSnapshot(),
  );

  const normalizedInitialTab = resolveSettingsTabId(initialTabId);
  const [activeTabId, setActiveTabId] = useState<string>(normalizedInitialTab);
  useEffect(() => {
    setActiveTabId(normalizedInitialTab);
  }, [normalizedInitialTab, tabRequest]);

  const [searchQuery, setSearchQuery] = useState("");
  const [hitIndex, setHitIndex] = useState(0);
  const [target, setTarget] = useState<SettingsHit | null>(null);
  const hits = useMemo(
    () => searchSettings(tabs, searchQuery, locale),
    [tabs, searchQuery, locale],
  );
  const selected = Math.min(hitIndex, hits.length - 1);

  useEffect(() => {
    setTarget(null);
    setSearchQuery("");
  }, [initialTabId, tabRequest]);

  useEffect(() => {
    setTarget(null);
  }, [locale]);

  useEffect(() => {
    if (selected >= 0) {
      document.getElementById("settings-hit-" + selected)?.scrollIntoView({ block: "nearest" });
    }
  }, [selected, hits]);
  const [railCollapsed, setRailCollapsed] = useState<boolean>(() =>
    readSettingsRailCollapsed(storage),
  );
  const [loadedComponents, setLoadedComponents] = useState<LoadedTabMap>({});
  const [loadError, setLoadError] = useState<string | null>(null);
  const searchInputRef = useRef<HTMLInputElement | null>(null);
  const dialogRef = useRef<HTMLElement>(null);
  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;
    const previous = document.activeElement;
    const focusable = () => Array.from(dialog.querySelectorAll<HTMLElement>(
      'button, input, select, textarea, a[href], [tabindex]',
    )).filter(element => element.tabIndex >= 0 && !element.matches(":disabled") &&
      !element.closest("[inert]") && element.getClientRects().length > 0);
    const cycle = (event: KeyboardEvent) => {
      if (event.key !== "Tab" || event.defaultPrevented || isImeComposing(event)) return;
      const items = focusable();
      const first = items[0];
      const last = items.at(-1);
      if (!first || !last || document.activeElement !== (event.shiftKey ? first : last)) return;
      event.preventDefault();
      (event.shiftKey ? last : first).focus();
    };
    dialog.addEventListener("keydown", cycle);
    (searchInputRef.current ?? focusable()[0])?.focus({ preventScroll: true });
    return () => {
      dialog.removeEventListener("keydown", cycle);
      if (previous instanceof HTMLElement && previous.isConnected && previous !== document.body) {
        previous.focus({ preventScroll: true });
      }
    };
  }, []);
  const contentRef = useRef<HTMLElement | null>(null);

  const filterResult = useMemo(
    () => filterSettingsTabs(tabs, searchQuery),
    [tabs, searchQuery],
  );

  const resolvedActiveTab = useMemo(
    () => resolveActiveSettingsTab(tabs, activeTabId, filterResult.matchedTabs),
    [tabs, activeTabId, filterResult.matchedTabs],
  );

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
        setLoadedComponents((prev) => ({
          ...prev,
          [resolvedActiveTab.id]: mod.default as ComponentType<SettingsTabComponentProps>,
        }));
      })
      .catch((error: unknown) => {
        if (cancelled) {
          return;
        }
        setLoadError(error instanceof Error ? error.message : t("settings.loadFailedDefault"));
      });
    return () => {
      cancelled = true;
    };
  }, [resolvedActiveTab, loadedComponents, customTabRenderers]);

  useEffect(() => {
    if (contentRef.current) {
      contentRef.current.scrollTop = 0;
    }
  }, [resolvedActiveTab?.id, tabRequest]);

  // Esc：先关闭页面内菜单；搜索框内有词时先清空；否则退出设置页。
  useEffect(() => {
    if (typeof window === "undefined") {
      return;
    }
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key !== "Escape" || event.defaultPrevented || isImeComposing(event)) {
        return;
      }
      const target = event.target;
      if (
        document.querySelector('dialog[open], [role="dialog"][data-state="open"], [role="alertdialog"]') ||
        (target instanceof Element && target.closest(".ol-settings-select.is-open")) ||
        // 改键录入中的 Esc 只取消录入；父级监听可能先于快捷键页的 capture 注册。
        document.querySelector('[data-shortcut-recording="true"]')
      ) {
        return;
      }
      if (searchQuery.trim()) {
        event.preventDefault();
        event.stopImmediatePropagation();
        setSearchQuery("");
        requestAnimationFrame(() => searchInputRef.current?.focus());
        return;
      }
      event.preventDefault();
      event.stopImmediatePropagation();
      onClose?.();
    };
    window.addEventListener("keydown", handleKeyDown, true);
    return () => window.removeEventListener("keydown", handleKeyDown, true);
  }, [onClose, searchQuery]);

  const openTab = useCallback((rawId: string) => {
    setActiveTabId(resolveSettingsTabId(rawId));
    setSearchQuery("");
    setTarget(null);
  }, []);

  const handleToggleRail = () => {
    setSearchQuery("");
    const next = !railCollapsed;
    setRailCollapsed(next);
    setSettingsRailCollapsed(next, storage);
  };

  const chooseHit = (hit: SettingsHit) => {
    setActiveTabId(hit.id);
    setTarget({ ...hit });
    // 携带 anchor 的宿主装配页由组件内 useSettingsAnchorReveal 负责展开/滚动/聚焦/高亮，
    // 这里不能先把内容区滚回顶部再让它定位到下方控件。
    if (!hit.section && !hit.anchor && contentRef.current) contentRef.current.scrollTop = 0;
  };

  const ActiveTabComponent = resolvedActiveTab
    ? loadedComponents[resolvedActiveTab.id]
    : undefined;
  const isSearching = filterResult.isSearching;

  const headerCopy = resolveSettingsHeaderCopy(resolvedActiveTab, locale);
  const hasCustomPage = Boolean(
    resolvedActiveTab &&
    ((customTabRenderers?.[resolvedActiveTab.id] && resolvedActiveTab.id !== "rea-module" && resolvedActiveTab.id !== "rea") ||
      resolvedActiveTab.id === "models" ||
      resolvedActiveTab.id === "mcp" ||
      resolvedActiveTab.id === "skills" ||
      resolvedActiveTab.id === "extensions"),
  );

  return (
    <section
      ref={dialogRef}
      role="dialog"
      aria-modal="true"
      aria-label={t("settings.title")}
      className={cn(
        "feature-panel ol-settings-v2 fixed z-[70] flex flex-col overflow-hidden text-[var(--ol-text)]",
        className,
      )}
      data-ol-settings-page={resolvedActiveTab?.id ?? "none"}
      onMouseDown={(event) => {
        if (event.target === event.currentTarget && onClose) onClose();
      }}
    >
      <div className="feature-panel__sheet ol-settings-v2__sheet relative flex w-full flex-col overflow-hidden">
        {onClose ? (
          <button
            type="button"
            onClick={onClose}
            aria-label={t("settings.closeAria")}
            title={`${t("settings.closeTitle")} (Esc)`}
            data-testid="settings-back-btn"
            className="feature-panel__close ol-settings-v2__close"
          >
            ×
          </button>
        ) : null}

        <div
          className="feature-panel__main grid min-h-0 flex-1"
          style={
            railCollapsed
              ? { gridTemplateColumns: "58px minmax(0, 1fr)" }
              : undefined
          }
        >
          <aside
            aria-label={t("settings.navAria")}
            data-rail-collapsed={railCollapsed ? "1" : "0"}
            className="feature-panel__rail flex min-h-0 flex-col border-r border-[var(--ol-line)]"
          >
            <div className="wb-search-row ol-settings-v2__search-row">
              {!railCollapsed ? (
                <div className="feature-search ol-settings-v2__search">
                  <SolarIcon name="search" size={14} className="shrink-0 text-[var(--ol-muted)]" />
                  <input
                    ref={searchInputRef}
                    type="search"
                    value={searchQuery}
                    aria-controls={isSearching ? "settings-hits" : undefined}
                    aria-activedescendant={selected >= 0 ? "settings-hit-" + selected : undefined}
                    onChange={(event) => {
                      setHitIndex(0);
                      setSearchQuery(event.currentTarget.value);
                    }}
                    onKeyDown={(event) => {
                      if (isImeComposing(event) || !hits.length) return;
                      if (event.key === "Enter") {
                        event.preventDefault();
                        chooseHit(hits[selected]!);
                      } else if (event.key === "ArrowDown" || event.key === "ArrowUp") {
                        event.preventDefault();
                        setHitIndex((selected + (event.key === "ArrowDown" ? 1 : -1) + hits.length) % hits.length);
                      }
                    }}
                    placeholder={t("settings.searchPlaceholder")}
                    aria-label={t("settings.searchAria")}
                    className="feature-search__input min-w-0 flex-1 bg-transparent"
                  />
                  {searchQuery.trim().length > 0 ? (
                    <button
                      type="button"
                      aria-label={t("settings.clearSearch")}
                      onClick={() => {
                        setSearchQuery("");
                        searchInputRef.current?.focus();
                      }}
                      className="ol-settings-search-clear"
                    >
                      ×
                    </button>
                  ) : null}
                </div>
              ) : null}
            </div>

            {isSearching ? (
              <div id="settings-hits" role="listbox" aria-label={t("settings.searchResultsAria")}
                className="feature-search__results min-h-0 flex-1 overflow-y-auto">
                {!hits.length && <div className="feature-search__empty px-3 py-6 text-center text-xs text-[var(--ol-muted)]">{t("settings.noResults")}</div>}
                {hits.map((hit, index) => (
                  <button type="button" role="option" id={"settings-hit-" + index}
                    key={[hit.id, hit.section, hit.label, index].join("-")} aria-selected={index === selected}
                    className={cn("feature-search__hit", index === selected && "is-active")}
                    onMouseEnter={() => setHitIndex(index)} onClick={() => {
                      setHitIndex(index);
                      chooseHit(hit);
                    }}>
                    <span className="feature-search__name">{hit.label}</span>
                    <span className="feature-search__where">{hit.where}</span>
                  </button>
                ))}
              </div>
            ) : (
              <nav
                className="feature-panel__tabs ol-settings-v2__nav min-h-0 flex-1 overflow-y-auto"
                aria-label={t("settings.pagesAria")}
              >
                {filterResult.groups.map(({ group, tabs: groupTabs }) => {
                  const visibleTabs = groupTabs.filter(tab =>
                    MAIN_RAIL_TAB_IDS.has(tab.id) || tab.id === resolvedActiveTab?.id,
                  );
                  if (visibleTabs.length === 0) return null;
                  return (
                  <div key={group} className="ol-settings-v2__nav-group">
                    {!railCollapsed ? (
                      <div
                        role="presentation"
                        aria-hidden="true"
                        data-ol-nav-group-label={group}
                        className="feature-tab__group ol-settings-v2__group-label"
                      >
                        {localizeSettingsGroupLabel(group, locale)}
                      </div>
                    ) : null}
                    {visibleTabs.map((tab) => {
                      const isActive = resolvedActiveTab?.id === tab.id;
                      const displayTitle = localizeSettingsTabTitle(tab, locale);
                      return (
                        <button
                          key={tab.id}
                          type="button"
                          aria-current={isActive ? "page" : undefined}
                          aria-label={displayTitle}
                          title={displayTitle}
                          data-ol-tab-id={tab.id}
                          onClick={() => openTab(tab.id)}
                          className={cn(
                            "feature-tab ol-settings-v2__tab",
                            isActive && "is-active",
                            railCollapsed && "is-rail",
                          )}
                        >
                          <SolarIcon name={resolveTabIcon(tab.id)} size={16} className="ic shrink-0" />
                          {!railCollapsed ? <span className="truncate">{displayTitle}</span> : null}
                        </button>
                      );
                    })}
                  </div>
                  );
                })}
              </nav>
            )}

            <div className="feature-panel__rail-footer ol-settings-v2__rail-footer">
              <button
                type="button"
                data-testid="settings-rail-toggle"
                aria-label={railCollapsed ? t("settings.railExpandAria") : t("settings.railCollapseAria")}
                title={railCollapsed ? t("settings.railExpandTitle") : t("settings.railCollapseTitle")}
                onClick={handleToggleRail}
                className="feature-panel__rail-toggle"
              >
                <SolarIcon name="sidebar-left" size={15} />
                {!railCollapsed ? <span>{t("settings.collapseNav")}</span> : null}
              </button>
            </div>
          </aside>

          <main
            ref={contentRef}
            className="feature-panel__body ol-settings-v2__body min-h-0 min-w-0 overflow-y-auto"
            data-page={resolvedActiveTab?.id ?? ""}
            data-searching={isSearching ? "1" : "0"}
          >
            <SettingsSearchTarget.Provider value={target}>
              <ErrorBoundary scope="settings-content" resetKeys={[resolvedActiveTab?.id ?? "none"]}>
                {locale === "en-US" && resolvedActiveTab && !TRANSLATED_SETTINGS_TABS.has(resolvedActiveTab.id) ? (
                  <div className="mx-auto mb-4 w-full max-w-[761px]">
                    <SettingsInlineNotice title={t("settings.untranslatedTitle")} tone="warning">
                      {t("settings.untranslatedBody")}
                    </SettingsInlineNotice>
                  </div>
                ) : null}
                {hasCustomPage ? (
                  <div className="ol-settings-v2-custom-page">
                    {resolvedActiveTab?.id === "models" ? null : (
                      <SettingsHeader
title={headerCopy.title}
                        description={headerCopy.description}
                      />
                    )}
                    <div className="ol-settings-v2-custom-page__body" data-ol-custom-body={resolvedActiveTab?.id ?? ""}>
                      {resolvedActiveTab && customTabRenderers?.[resolvedActiveTab.id]
                        ? customTabRenderers[resolvedActiveTab.id]!()
                        : resolvedActiveTab?.id === "mcp"
                          ? mcpSlot
                          : resolvedActiveTab?.id === "skills"
                            ? skillsSlot
                            : extensionsSlot}
                    </div>
                  </div>
                ) : loadError ? (
                  <div role="alert" className="mx-auto max-w-[640px] rounded-[12px] border border-[var(--ol-danger-border)] bg-[var(--ol-danger-bg)] p-4 text-sm text-[var(--ol-danger)]">
                    {t("settings.loadFailed", { message: loadError })}
                  </div>
                ) : resolvedActiveTab && ActiveTabComponent ? (
                  <ActiveTabComponent
                    tab={resolvedActiveTab}
                    key={resolvedActiveTab.id}
                    appearancePort={appearancePort && {
                      ...appearancePort,
                      entry: !target && initialTabId === "reading" ? "reading"
                        : !target && initialTabId === "layout" ? "layout"
                        : target ? undefined : appearancePort.entry,
                    }}
                    generalPort={generalPort}
                    securityPort={securityPort}
                    agentPort={agentPort}
                    updaterPort={updaterPort}
                    mcpSlot={mcpSlot}
                    skillsSlot={skillsSlot}
                    extensionsSlot={extensionsSlot}
                    workspaceRoots={workspaceRoots}
                    storage={storage}
                    appMetadata={appMetadata}
                    onOpenTab={openTab}
                  />
                ) : (
                  <div className="mx-auto max-w-[761px] py-12 text-center text-sm text-[var(--ol-muted)]">
                    {t("settings.loading")}
                  </div>
                )}
              </ErrorBoundary>
            </SettingsSearchTarget.Provider>
          </main>
        </div>
      </div>
    </section>
  );
}
