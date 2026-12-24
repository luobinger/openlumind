import { useEffect, useMemo, useRef, useState, type KeyboardEvent as ReactKeyboardEvent, type ReactNode } from "react";
import { SolarIcon } from "../shared/icons/solarIcons";
import { WorkbenchIcon } from "../shared/icons/WorkbenchIcon";
import { useI18n } from "../shared/i18n";
import { isImeComposing } from "../shared/keyboard";
import {
  WORKSPACE_MENUS,
  localizeMenuGroupLabel,
  resolveWorkspaceMenuItems,
  type MenuIconName,
  type MenuActionId,
  type MenuId,
  type MenuMode,
  type ThemeMode,
  type WorkspaceMenuState,
} from "./menus";

export interface WindowNotification {
  readonly id: string;
  readonly message: string;
  readonly tone?: "error" | "info";
}

export interface WindowFrameProps {
  isMacOs?: boolean;
  /** 兼容只传 desktop 的旧壳。两者同传时以 mode 为准。 */
  desktop?: boolean;
  mode?: MenuMode;
  onSelectMode?: (mode: MenuMode) => void;
  assistantOpen: boolean;
  settingsOpen: boolean;
  sidebarOpen: boolean;
  rightPanelOpen?: boolean;
  terminalOpen?: boolean;
  themeMode?: ThemeMode;
  onToggleSidebar: () => void;
  onMenuAction?: (actionId: MenuActionId) => void;
  quickSettings: ReactNode;
  onPopupChange: (open: boolean) => void;
  hasDocument: boolean;
  hasWorkspace?: boolean;
  workspaceName?: string | null;
  recentWorkspaces?: readonly { path: string; name?: string }[];
  onOpenRecentWorkspace?: (path: string) => void;
  notifications: readonly WindowNotification[] | string;
  onClearNotifications?: () => void;
  debugOpen?: boolean;
  onToggleDebug?: () => void;
  canRunActiveFile?: boolean;
  runFileTooltip?: string;
  onRunActiveFile?: () => void;
  databaseOpen?: boolean;
  onToggleDatabase?: () => void;
}

function MenuItemIcon({ icon }: { icon?: MenuIconName }) {
  if (!icon) {
    return null;
  }
  if (icon === "play" || icon === "git") {
    return <WorkbenchIcon name={icon} size={14} />;
  }
  return <SolarIcon name={icon} size={16} className="wb-menu__icon" />;
}

function normalizeNotifications(
  notifications: readonly WindowNotification[] | string,
  emptyLabels: readonly string[],
): readonly WindowNotification[] {
  if (typeof notifications === "string") {
    const message = notifications.trim();
    return message && !emptyLabels.includes(message) ? [{ id: "notice", message }] : [];
  }
  return notifications;
}

function isDropdownMenu(menu: MenuId | "quick" | "notifications" | null): menu is MenuId {
  return menu !== null && menu !== "quick" && menu !== "notifications";
}

/** 只取顶层菜单项，不把展开的「最近打开」子菜单按钮混进同一个焦点循环。 */
function topLevelMenuItems(panel: ParentNode | null | undefined): HTMLElement[] {
  if (!panel) return [];
  return Array.from(
    panel.querySelectorAll<HTMLElement>(":scope > div > button:enabled, :scope > button:enabled"),
  );
}

function cycleFocus(items: readonly HTMLElement[], key: string): boolean {
  if (!items.length) return false;
  const current = items.indexOf(document.activeElement as HTMLElement);
  let index: number;
  switch (key) {
    case "Home": index = 0; break;
    case "End": index = items.length - 1; break;
    case "ArrowDown": index = current < 0 ? 0 : (current + 1) % items.length; break;
    case "ArrowUp": index = current <= 0 ? items.length - 1 : current - 1; break;
    default: return false;
  }
  items[index]?.focus({ preventScroll: true });
  return true;
}

export function WindowFrame({
  isMacOs,
  desktop,
  mode: modeProp,
  onSelectMode,
  assistantOpen,
  settingsOpen,
  sidebarOpen,
  rightPanelOpen = false,
  terminalOpen = false,
  themeMode = "system",
  onToggleSidebar,
  onMenuAction,
  quickSettings,
  onPopupChange,
  hasDocument,
  hasWorkspace = false,
  recentWorkspaces = [],
  onOpenRecentWorkspace,
  notifications,
  onClearNotifications,
  debugOpen,
  onToggleDebug,
  canRunActiveFile,
  runFileTooltip,
  onRunActiveFile,
  databaseOpen,
  onToggleDatabase,
}: WindowFrameProps) {
  const { locale, t } = useI18n();
  const mode: MenuMode = modeProp ?? (desktop ? "desktop" : "ide");
  const [menu, setMenu] = useState<MenuId | "quick" | "notifications" | null>(null);
  const [recentOpen, setRecentOpen] = useState(false);
  const bar = useRef<HTMLElement>(null);
  const pendingMenuFocus = useRef<"first" | "last" | null>(null);
  const pendingSubmenuFocus = useRef(false);
  const visibleNotifications = normalizeNotifications(notifications, [
    "暂无通知",
    t("window.noNotificationsShort"),
  ]);
  const showQuickSettings = true;

  // 菜单打开后把焦点送进菜单；Esc 关闭时再送回触发按钮，避免焦点掉到 body。
  useEffect(() => {
    if (!isDropdownMenu(menu)) {
      pendingMenuFocus.current = null;
      return;
    }
    const edge = pendingMenuFocus.current;
    pendingMenuFocus.current = null;
    if (!edge) return;
    const frame = requestAnimationFrame(() => {
      const panel = bar.current?.querySelector<HTMLElement>(".wb-menu[data-menu-panel]");
      const items = topLevelMenuItems(panel);
      (edge === "last" ? items[items.length - 1] : items[0])?.focus({ preventScroll: true });
    });
    return () => cancelAnimationFrame(frame);
  }, [menu]);

  useEffect(() => {
    if (!recentOpen || !pendingSubmenuFocus.current) return;
    pendingSubmenuFocus.current = false;
    const frame = requestAnimationFrame(() => {
      const submenu = bar.current?.querySelector<HTMLElement>(".wb-menu--sub");
      submenu?.querySelector<HTMLElement>("button:enabled")?.focus({ preventScroll: true });
    });
    return () => cancelAnimationFrame(frame);
  }, [recentOpen]);

  useEffect(() => {
    onPopupChange(!!menu);
    if (!menu) {
      return;
    }
    const outside = (e: PointerEvent) => {
      if (
        !bar.current?.contains(e.target as Node) ||
        !(e.target as Element).closest("[data-popup]")
      ) {
        setMenu(null);
        setRecentOpen(false);
      }
    };
    const close = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        event.preventDefault();
        if (recentOpen) {
          setRecentOpen(false);
          bar.current
            ?.querySelector<HTMLElement>('[data-menu-action="file.recent"]')
            ?.focus({ preventScroll: true });
          return;
        }
        const trigger = bar.current?.querySelector<HTMLElement>(
          menu === "quick" || menu === "notifications"
            ? `[data-popup-trigger="${menu}"]`
            : `[data-menu-trigger="${menu}"]`,
        );
        setMenu(null);
        setRecentOpen(false);
        trigger?.focus({ preventScroll: true });
      }
    };
    document.addEventListener("pointerdown", outside);
    document.addEventListener("keydown", close);
    return () => {
      document.removeEventListener("pointerdown", outside);
      document.removeEventListener("keydown", close);
    };
  }, [menu, onPopupChange, recentOpen]);

  useEffect(() => {
    setMenu(null);
    setRecentOpen(false);
  }, [settingsOpen, mode, sidebarOpen]);

  const handleMenuTriggerKeyDown = (
    event: ReactKeyboardEvent<HTMLButtonElement>,
    groupId: MenuId,
  ) => {
    if (event.altKey || event.ctrlKey || event.metaKey || isImeComposing(event)) return;
    const triggers = Array.from(
      bar.current?.querySelectorAll<HTMLButtonElement>(
        ".wb-frame nav > div > button[data-menu-trigger]",
      ) ?? [],
    );
    const index = triggers.indexOf(event.currentTarget);
    if (event.key === "ArrowDown" || event.key === "ArrowUp") {
      event.preventDefault();
      const edge = event.key === "ArrowUp" ? "last" : "first";
      setRecentOpen(false);
      if (menu === groupId) {
        const panel = bar.current?.querySelector<HTMLElement>(".wb-menu[data-menu-panel]");
        const items = topLevelMenuItems(panel);
        (edge === "last" ? items[items.length - 1] : items[0])?.focus({ preventScroll: true });
      } else {
        pendingMenuFocus.current = edge;
        setMenu(groupId);
      }
      return;
    }
    if (event.key === "ArrowRight" || event.key === "ArrowLeft") {
      event.preventDefault();
      const delta = event.key === "ArrowRight" ? 1 : -1;
      const next = triggers[(index + delta + triggers.length) % triggers.length];
      next?.focus({ preventScroll: true });
      if (isDropdownMenu(menu)) {
        const nextId = next?.getAttribute("data-menu-trigger") as MenuId | null;
        if (nextId) {
          pendingMenuFocus.current = "first";
          setRecentOpen(false);
          setMenu(nextId);
        }
      }
    }
  };

  const handleMenuPanelKeyDown = (
    event: ReactKeyboardEvent<HTMLDivElement>,
    groupId: MenuId,
  ) => {
    if (event.altKey || event.ctrlKey || event.metaKey || isImeComposing(event)) return;
    if (event.key === "ArrowLeft" || event.key === "ArrowRight") {
      event.preventDefault();
      event.stopPropagation();
      const triggers = Array.from(
        bar.current?.querySelectorAll<HTMLButtonElement>(
          ".wb-frame nav > div > button[data-menu-trigger]",
        ) ?? [],
      );
      const index = triggers.findIndex((el) => el.getAttribute("data-menu-trigger") === groupId);
      const delta = event.key === "ArrowRight" ? 1 : -1;
      const next = triggers[(index + delta + triggers.length) % triggers.length];
      next?.focus({ preventScroll: true });
      const nextId = next?.getAttribute("data-menu-trigger") as MenuId | null;
      if (nextId) {
        pendingMenuFocus.current = "first";
        setRecentOpen(false);
        setMenu(nextId);
      }
      return;
    }
    if (cycleFocus(topLevelMenuItems(event.currentTarget), event.key)) {
      event.preventDefault();
    }
  };

  const handleSubmenuKeyDown = (event: ReactKeyboardEvent<HTMLDivElement>) => {
    if (event.altKey || event.ctrlKey || event.metaKey || isImeComposing(event)) return;
    if (event.key === "ArrowLeft" || event.key === "Escape") {
      event.preventDefault();
      event.stopPropagation();
      setRecentOpen(false);
      bar.current
        ?.querySelector<HTMLElement>('[data-menu-action="file.recent"]')
        ?.focus({ preventScroll: true });
      return;
    }
    const items = Array.from(
      event.currentTarget.querySelectorAll<HTMLElement>(":scope > button:enabled"),
    );
    if (cycleFocus(items, event.key)) {
      event.preventDefault();
      event.stopPropagation();
    }
  };

  const handleModeKeyDown = (event: ReactKeyboardEvent<HTMLDivElement>) => {
    if (event.altKey || event.ctrlKey || event.metaKey || isImeComposing(event)) return;
    const radios = Array.from(
      event.currentTarget.querySelectorAll<HTMLButtonElement>('[role="radio"]'),
    );
    const current = radios.indexOf(document.activeElement as HTMLButtonElement);
    let index: number;
    switch (event.key) {
      case "ArrowRight":
      case "ArrowDown": index = (current + 1) % radios.length; break;
      case "ArrowLeft":
      case "ArrowUp": index = (current - 1 + radios.length) % radios.length; break;
      case "Home": index = 0; break;
      case "End": index = radios.length - 1; break;
      default: return;
    }
    event.preventDefault();
    const next = radios[index];
    next?.focus({ preventScroll: true });
    const nextMode = next?.getAttribute("data-mode") as MenuMode | null;
    if (nextMode && nextMode !== mode) onSelectMode?.(nextMode);
  };

  const menuState = useMemo<WorkspaceMenuState>(
    () => ({
      mode,
      sidebarOpen,
      assistantOpen,
      rightPanelOpen,
      terminalOpen,
      themeMode,
      hasDocument,
      hasWorkspace,
      canRunActiveFile: canRunActiveFile ?? hasDocument,
      hasRecentWorkspaces: recentWorkspaces.length > 0,
    }),
    [
      assistantOpen,
      canRunActiveFile,
      hasDocument,
      hasWorkspace,
      mode,
      recentWorkspaces.length,
      rightPanelOpen,
      sidebarOpen,
      terminalOpen,
      themeMode,
    ],
  );
  const visibleMenus = useMemo(
    () =>
      WORKSPACE_MENUS.map((group) => ({
        menu: group,
        label: localizeMenuGroupLabel(group, locale),
        items: resolveWorkspaceMenuItems(group, menuState, locale),
      })).filter((entry) => entry.items.length > 0),
    [locale, menuState],
  );

  return (
    <header
      ref={bar}
      data-tauri-drag-region
      data-ol-window-frame="true"
      data-mode={mode}
      className="titlebar wb-frame h-[44px]"
      data-sidebar={sidebarOpen ? "open" : "collapsed"}
      inert={settingsOpen}
    >
      {isMacOs && (
        <div
          data-tauri-drag-region
          data-ol-traffic-lights-safe-area="true"
          style={{ width: "calc(84px / var(--ui-zoom, 1))", flexShrink: 0 }}
        />
      )}
      {mode === "desktop" && (
        <button
          type="button"
          className="wb-rail-toggle"
          title={sidebarOpen ? t("window.hideSessionList") : t("window.showSessionList")}
          aria-label={sidebarOpen ? t("window.hideSessionList") : t("window.showSessionList")}
          aria-pressed={sidebarOpen}
          onClick={onToggleSidebar}
        >
          <SolarIcon name="sidebar-left" size={20} />
        </button>
      )}
      <nav role="menubar" aria-label={t("window.mainMenu")}>
        {visibleMenus.map(({ menu: group, label, items }) => (
          <div key={group.id} data-popup className="relative" role="none">
            <button
              role="menuitem"
              data-menu-trigger={group.id}
              aria-haspopup="menu"
              aria-expanded={menu === group.id}
              aria-controls={`window-menu-${group.id}`}
              onKeyDown={(event) => handleMenuTriggerKeyDown(event, group.id)}
              onMouseDown={(e) => e.preventDefault()}
              onMouseEnter={() => {
                if (group.id !== menu && isDropdownMenu(menu)) {
                  // 菜单已打开时悬停切换到相邻菜单：焦点跟随到新菜单首项，不落在已卸载的旧项上。
                  pendingMenuFocus.current = "first";
                  setMenu(group.id);
                  setRecentOpen(false);
                }
              }}
              onClick={(event) => {
                setRecentOpen(false);
                if (menu === group.id) {
                  event.currentTarget.focus({ preventScroll: true });
                  setMenu(null);
                  return;
                }
                pendingMenuFocus.current = "first";
                setMenu(group.id);
              }}
            >
              {label}
            </button>
            {menu === group.id && (
              <div
                id={`window-menu-${group.id}`}
                role="menu"
                data-menu-panel="true"
                className="wb-popup wb-menu"
                aria-label={t("window.menuAria", { label })}
                onKeyDown={(event) => handleMenuPanelKeyDown(event, group.id)}
              >
                {items.map((item) => {
                  if (item.submenu === "recent") {
                    return (
                      <div
                        key={item.id}
                        className="wb-menu-subwrap"
                        onMouseEnter={() => setRecentOpen(true)}
                        onMouseLeave={() => setRecentOpen(false)}
                      >
                        <button
                          role="menuitem"
                          aria-haspopup="menu"
                          aria-expanded={recentOpen}
                          aria-controls="window-menu-recent"
                          data-menu-action={item.id}
                          title={item.hint}
                          onMouseDown={(e) => e.preventDefault()}
                          onKeyDown={(event) => {
                            if (event.key === "ArrowRight") {
                              event.preventDefault();
                              event.stopPropagation();
                              pendingSubmenuFocus.current = true;
                              setRecentOpen(true);
                            } else if (event.key === "ArrowLeft") {
                              event.preventDefault();
                              event.stopPropagation();
                              setRecentOpen(false);
                            }
                          }}
                          onClick={() => {
                            const next = !recentOpen;
                            pendingSubmenuFocus.current = next;
                            setRecentOpen(next);
                          }}
                        >
                          <MenuItemIcon icon={item.icon} />
                          <span className="wb-menu__label">{item.label}</span>
                          <SolarIcon name="chevron" size={12} className="wb-menu__chevron" />
                        </button>
                        {recentOpen && (
                          <div
                            id="window-menu-recent"
                            role="menu"
                            className="wb-popup wb-menu wb-menu--sub"
                            aria-label={t("window.recentFolders")}
                            onKeyDown={handleSubmenuKeyDown}
                          >
                            {recentWorkspaces.length > 0 ? (
                              recentWorkspaces.map((folder) => (
                                <button
                                  key={folder.path}
                                  role="menuitem"
                                  title={folder.path}
                                  onMouseDown={(e) => e.preventDefault()}
                                  onClick={() => {
                                    bar.current
                                      ?.querySelector<HTMLElement>(".wb-frame nav > div > button[aria-expanded='true']")
                                      ?.focus({ preventScroll: true });
                                    setMenu(null);
                                    setRecentOpen(false);
                                    onOpenRecentWorkspace?.(folder.path);
                                  }}
                                >
                                  <SolarIcon name="folder" size={14} />
                                  <span className="wb-menu__label">
                                    {folder.name || folder.path}
                                  </span>
                                </button>
                              ))
                            ) : (
                              <button role="menuitem" disabled>
                                <span className="wb-menu__label">{t("window.noRecentFolders")}</span>
                              </button>
                            )}
                          </div>
                        )}
                      </div>
                    );
                  }

                  return (
                    <div key={item.id}>
                      {item.dividerBefore && <hr />}
                      <button
                        role="menuitem"
                        disabled={item.disabled}
                        data-menu-action={item.id}
                        title={item.hint}
                        onMouseDown={(e) => e.preventDefault()}
                        onClick={() => {
                          bar.current
                            ?.querySelector<HTMLElement>(".wb-frame nav > div > button[aria-expanded='true']")
                            ?.focus({ preventScroll: true });
                          setMenu(null);
                          setRecentOpen(false);
                          onMenuAction?.(item.id);
                        }}
                      >
                        <MenuItemIcon icon={item.icon} />
                        <span className="wb-menu__label">{item.label}</span>
                        {item.shortcut ? (
                          <span className="wb-menu__shortcut">{item.shortcut}</span>
                        ) : null}
                      </button>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        ))}
      </nav>
      <div className="min-w-0 flex-1 self-stretch" data-tauri-drag-region />
      <div className="wb-tools">
        <div
          className="uim-switch wb-mode-switch"
          role="radiogroup"
          aria-label={t("window.modeSwitchAria")}
          onKeyDown={handleModeKeyDown}
        >
          <button
            type="button"
            role="radio"
            data-mode="desktop"
            aria-checked={mode === "desktop"}
            aria-label={t("window.modeChat")}
            title={t("window.modeChat")}
            tabIndex={mode === "desktop" ? 0 : -1}
            className="uim-seg"
            onClick={() => {
              if (mode !== "desktop") {
                onSelectMode?.("desktop");
              }
            }}
          >
            <SolarIcon name="chat" size={15} />
            <span className="uim-seg__label">{t("window.modeChat")}</span>
          </button>
          <button
            type="button"
            role="radio"
            data-mode="ide"
            aria-checked={mode === "ide"}
            aria-label={t("window.modeCode")}
            title={t("window.modeCode")}
            tabIndex={mode === "ide" ? 0 : -1}
            className="uim-seg"
            onClick={() => {
              if (mode !== "ide") {
                onSelectMode?.("ide");
              }
            }}
          >
            <SolarIcon name="code" size={15} />
            <span className="uim-seg__label">{t("window.modeCode")}</span>
          </button>
        </div>
        {mode === "ide" && (
          <button
            type="button"
            className="wb-assistant-toggle"
            title={assistantOpen ? t("window.closeAssistant") : t("window.openAssistant")}
            aria-label={assistantOpen ? t("window.closeAssistant") : t("window.openAssistant")}
            aria-pressed={assistantOpen}
            onClick={() => onMenuAction?.("view.assistant")}
          >
            <SolarIcon name={assistantOpen ? "sidebar-right-on" : "sidebar-right"} size={17} />
          </button>
        )}
        {mode === "ide" && (
          <div className="wb-run">
            <button
              type="button"
              data-ol-action="toggle-debug"
              title={t("window.debugPanel")}
              aria-label={t("window.debugPanel")}
              aria-pressed={Boolean(debugOpen)}
              onClick={() => onToggleDebug?.()}
            >
              <SolarIcon name="bug" size={17} />
            </button>
            <button
              type="button"
              data-ol-action="run-active-file"
              disabled={!(canRunActiveFile ?? hasDocument)}
              title={
                runFileTooltip ||
                ((canRunActiveFile ?? hasDocument)
                  ? t("window.runActiveFile")
                  : t("window.runActiveFileDisabled"))
              }
              aria-label={t("window.runActiveFile")}
              onClick={() => onRunActiveFile?.()}
            >
              <WorkbenchIcon name="play" size={17} />
            </button>
          </div>
        )}
        {mode === "ide" && (
          <button
            type="button"
            className="wb-db"
            data-ol-action="toggle-database"
            aria-label={t("window.databaseTool")}
            aria-pressed={Boolean(databaseOpen)}
            title={
              onToggleDatabase
                ? databaseOpen
                  ? t("window.closeDatabaseTool")
                  : t("window.openDatabaseTool")
                : t("window.databaseTool")
            }
            onClick={() => onToggleDatabase?.()}
          >
            <SolarIcon name="lu-database" size={17} />
          </button>
        )}
        {mode === "ide" && (
          <button
            type="button"
            title={t("window.toggleTerminalTitle")}
            aria-label={t("window.toggleTerminal")}
            aria-pressed={terminalOpen}
            onClick={() => onMenuAction?.("view.toggleTerminal")}
          >
            <SolarIcon name="terminal" size={17} />
          </button>
        )}
        <div data-popup className="relative wb-notifications">
          <button
            type="button"
            data-popup-trigger="notifications"
            title={t("window.notifications")}
            aria-label={t("window.notifications")}
            aria-expanded={menu === "notifications"}
            onClick={() => setMenu(menu === "notifications" ? null : "notifications")}
          >
            <SolarIcon name="bell" size={17} />
            {visibleNotifications.length > 0 ? <span className="notif-badge" /> : null}
          </button>
          {menu === "notifications" && (
            <div
              className="wb-popup notif-center"
              role="region"
              aria-label={t("window.notifications")}
            >
              <div className="notif-center__head">
                <span>{t("window.notifications")}</span>
                <button
                  type="button"
                  className="iconbtn"
                  title={t("window.clearAll")}
                  aria-label={t("window.clearAll")}
                  onClick={onClearNotifications}
                  disabled={!visibleNotifications.length || !onClearNotifications}
                >
                  <SolarIcon name="trash" size={14} />
                </button>
              </div>
              <div className="notif-center__list">
                {visibleNotifications.length > 0 ? (
                  visibleNotifications.map((item) => (
                    <div
                      key={item.id}
                      className="notif-center__item"
                      data-tone={item.tone ?? "info"}
                    >
                      {item.message}
                    </div>
                  ))
                ) : (
                  <div className="empty">
                    <p>{t("window.noNotifications")}</p>
                  </div>
                )}
              </div>
            </div>
          )}
        </div>
        {showQuickSettings && (
          <div data-popup className="relative wb-settings">
            <button
              type="button"
              data-popup-trigger="quick"
              title={t("window.settings")}
              aria-label={t("window.settings")}
              aria-haspopup="menu"
              aria-expanded={menu === "quick"}
              onClick={() => setMenu(menu === "quick" ? null : "quick")}
            >
              <SolarIcon name="gear" size={18} />
            </button>
            {menu === "quick" && (
              <div
                className="wb-popup wb-quick"
                role="menu"
                aria-label={t("window.quickSettings")}
                onClick={(e) => {
                  if ((e.target as Element).closest("[data-dismiss]")) {
                    setMenu(null);
                  }
                }}
              >
                {quickSettings}
                <div className="wb-quick-links">
                  <button
                    type="button"
                    role="menuitem"
                    onClick={() => {
                      setMenu(null);
                      onMenuAction?.("view.toggleMode");
                    }}
                  >
                    <SolarIcon name="appearance" size={14} />
                    <span>{t("settings.tab.appearance.title")}</span>
                  </button>
                  <button
                    type="button"
                    role="menuitem"
                    onClick={() => {
                      setMenu(null);
                      onMenuAction?.("file.settings");
                    }}
                  >
                    <SolarIcon name="gear" size={14} />
                    <span>{t("window.settings")}</span>
                  </button>
                </div>
              </div>
            )}
          </div>
        )}
      </div>
    </header>
  );
}
