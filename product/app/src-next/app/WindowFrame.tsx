import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { SolarIcon } from "../shared/icons/solarIcons";
import { WorkbenchIcon } from "../shared/icons/WorkbenchIcon";
import { useI18n } from "../shared/i18n";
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
import avatar from "../../../release/frontend/superadmin-avatar.webp";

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
  const visibleNotifications = normalizeNotifications(notifications, [
    "暂无通知",
    t("window.noNotificationsShort"),
  ]);
  const showQuickSettings = mode === "ide" || !sidebarOpen;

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
        setMenu(null);
        setRecentOpen(false);
      }
    };
    document.addEventListener("pointerdown", outside);
    document.addEventListener("keydown", close);
    return () => {
      document.removeEventListener("pointerdown", outside);
      document.removeEventListener("keydown", close);
    };
  }, [menu, onPopupChange]);

  useEffect(() => {
    setMenu(null);
    setRecentOpen(false);
  }, [settingsOpen, mode, sidebarOpen]);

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
          <div key={group.id} data-popup className="relative">
            <button
              role="menuitem"
              aria-haspopup="menu"
              aria-expanded={menu === group.id}
              onMouseDown={(e) => e.preventDefault()}
              onMouseEnter={() => {
                if (group.id !== menu && visibleMenus.some((entry) => entry.menu.id === menu)) {
                  setMenu(group.id);
                  setRecentOpen(false);
                }
              }}
              onClick={() => {
                setRecentOpen(false);
                setMenu(menu === group.id ? null : group.id);
              }}
            >
              {label}
            </button>
            {menu === group.id && (
              <div
                role="menu"
                className="wb-popup wb-menu"
                aria-label={t("window.menuAria", { label })}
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
                          data-menu-action={item.id}
                          title={item.hint}
                          onMouseDown={(e) => e.preventDefault()}
                          onClick={() => setRecentOpen(true)}
                        >
                          <MenuItemIcon icon={item.icon} />
                          <span className="wb-menu__label">{item.label}</span>
                          <SolarIcon name="chevron" size={12} className="wb-menu__chevron" />
                        </button>
                        {recentOpen && (
                          <div
                            role="menu"
                            className="wb-popup wb-menu wb-menu--sub"
                            aria-label={t("window.recentFolders")}
                          >
                            {recentWorkspaces.length > 0 ? (
                              recentWorkspaces.map((folder) => (
                                <button
                                  key={folder.path}
                                  role="menuitem"
                                  title={folder.path}
                                  onMouseDown={(e) => e.preventDefault()}
                                  onClick={() => {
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
        {mode === "ide" && (
          <button
            type="button"
            title={assistantOpen ? t("window.closeAssistant") : t("window.openAssistant")}
            aria-label={assistantOpen ? t("window.closeAssistant") : t("window.openAssistant")}
            aria-pressed={assistantOpen}
            onClick={() => onMenuAction?.("view.assistant")}
          >
            <SolarIcon name={assistantOpen ? "sidebar-right-on" : "sidebar-right"} size={20} />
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
              <SolarIcon name="bug" size={20} />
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
              <WorkbenchIcon name="play" size={20} />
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
            <SolarIcon name="lu-database" size={20} />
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
            <SolarIcon name="terminal" size={20} />
          </button>
        )}
        <div data-popup className="relative wb-notifications">
          <button
            type="button"
            title={t("window.notifications")}
            aria-label={t("window.notifications")}
            aria-expanded={menu === "notifications"}
            onClick={() => setMenu(menu === "notifications" ? null : "notifications")}
          >
            <SolarIcon name="bell" size={20} />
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
              title={t("window.settings")}
              aria-label={t("window.settings")}
              aria-expanded={menu === "quick"}
              onClick={() => setMenu(menu === "quick" ? null : "quick")}
            >
              {/* 原版收起侧栏/IDE 模式都用同一枚账号头像作为快捷设置入口。 */}
              <img src={avatar} alt="" width={26} height={26} className="rounded-full" />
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
              </div>
            )}
          </div>
        )}
        <div
          className="uim-switch wb-mode-switch"
          role="radiogroup"
          aria-label={t("window.modeSwitchAria")}
        >
          <button
            type="button"
            role="radio"
            aria-checked={mode === "desktop"}
            aria-label={t("window.modeChat")}
            title={t("window.modeChat")}
            className={mode === "desktop" ? "uim-seg is-on" : "uim-seg"}
            onClick={() => {
              if (mode !== "desktop") {
                onSelectMode?.("desktop");
              }
            }}
          >
            <SolarIcon name="chat" size={16} />
            <span className="uim-seg__label">{t("window.modeChat")}</span>
          </button>
          <button
            type="button"
            role="radio"
            aria-checked={mode === "ide"}
            aria-label={t("window.modeCode")}
            title={t("window.modeCode")}
            className={mode === "ide" ? "uim-seg is-on" : "uim-seg"}
            onClick={() => {
              if (mode !== "ide") {
                onSelectMode?.("ide");
              }
            }}
          >
            <SolarIcon name="terminal" size={16} />
            <span className="uim-seg__label">{t("window.modeCode")}</span>
          </button>
        </div>
      </div>
    </header>
  );
}
