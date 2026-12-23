import {
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type ReactNode,
} from "react";
import {
  FileText,
  Globe,
  History,
  PanelRightClose,
  Repeat2,
  ShieldCheck,
  Users,
} from "lucide-react";
import { SolarIcon } from "../../../shared/icons";
import { WorkbenchIcon } from "../../../shared/icons/WorkbenchIcon";
import { useI18n } from "../../../shared/i18n";
import { isImeComposing } from "../../../shared/keyboard";
import { cn } from "../../../shared/ui";
import { ContextMenu, type ContextMenuEntry } from "../../../shared/ui/ContextMenu";
import { normalizeAssistantTabs, type AssistantHeaderTab } from "./assistantMeta";
import { moveMenuFocus } from "./menuNavigation";
import { ReadingDialog } from "./ReadingDialog";

export type { AssistantHeaderTab } from "./assistantMeta";

export interface AssistantHeaderProps {
  /** 默认是多会话标签栏；desktop 使用原版单行标题 + 操作按钮。 */
  variant?: "default" | "desktop";
  /** 回退单标签标题（未传 tabs 或为空时使用） */
  title?: string;
  /** desktop 标题右侧的项目名（无项目时不渲染） */
  projectName?: string | null;
  /** desktop 右侧终端面板是否打开 */
  terminalOpen?: boolean;
  /** desktop 终端按钮回调 */
  onToggleTerminal?: () => void;
  /** 真实会话标签列表（零假数据：空列表仅显示当前会话标签） */
  tabs?: readonly AssistantHeaderTab[];
  onSelectTab?: (id: string) => void;
  onCloseTab?: (id: string) => void;
  /** 标签重命名（提交非空新标题时触发） */
  onRenameTab?: (id: string, title: string) => void | Promise<void>;
  /** 从标签直接分叉会话 */
  onForkTab?: (id: string) => void | Promise<void>;
  /** 标签删除；宿主应负责实际删除，标签栏内部已做二次确认 */
  onDeleteTab?: (id: string) => void | Promise<void>;
  /** 历史会话弹窗内容（如 Sidebar） */
  history?: ReactNode;
  onNew?: () => void;
  onClose?: () => void;
  /** 通用页面打开回调（如 "reading" | "security" | "memory" | "team"） */
  open?: (page: string) => void;
  /** 仅在宿主提供工作流入口时启用团队按钮。 */
  onOpenTeam?: () => void;
  teamLabel?: string;
  /** 可选：电脑/终端图标点击回调（未传时回退 open?.("security")） */
  onOpenMonitor?: () => void;
  /** 可选：更多菜单回调（未传时回退 open?.("memory")） */
  onOpenMore?: () => void;
  /** 可选：阅读设置入口；未传时在聊天层内打开独立阅读弹层 */
  onOpenReading?: () => void;
  onOpenHabits?: () => void;
  onOpenRules?: () => void;
  onOpenModelRecords?: () => void;
  onOpenBrowser?: () => void;
  onOpenCapabilities?: () => void;
  className?: string;
}

interface CapabilityMenuItem {
  readonly id: string;
  readonly label: string;
  readonly icon: ReactNode;
  readonly run: (() => void) | undefined;
}

/**
 * 右侧 AI 助手顶部多会话标签栏 + 「团队」快捷入口 + 工具按钮组。
 */
export function AssistantHeader({
  variant = "default",
  title: titleProp,
  projectName,
  terminalOpen = false,
  onToggleTerminal,
  tabs,
  onSelectTab,
  onCloseTab,
  onRenameTab,
  onForkTab,
  onDeleteTab,
  history,
  onNew,
  onClose,
  open,
  onOpenTeam,
  teamLabel: teamLabelProp,
  onOpenMonitor,
  onOpenMore,
  onOpenReading,
  onOpenHabits,
  onOpenRules,
  onOpenModelRecords,
  onOpenBrowser,
  onOpenCapabilities,
  className,
}: AssistantHeaderProps) {
  const { t } = useI18n();
  const title = titleProp ?? t("assistant.newSession");
  const teamLabel = teamLabelProp ?? t("assistant.team");
  const [historyOpen, setHistoryOpen] = useState(false);
  const [capabilitiesOpen, setCapabilitiesOpen] = useState(false);
  const [capabilitiesPosition, setCapabilitiesPosition] = useState<{
    top: number;
    left: number;
  } | null>(null);
  const [readingOpen, setReadingOpen] = useState(false);
  const [tabMenu, setTabMenu] = useState<{ id: string; x: number; y: number } | null>(null);
  const [renamingTabId, setRenamingTabId] = useState<string | null>(null);
  const [renameValue, setRenameValue] = useState("");
  const [confirmDeleteTabId, setConfirmDeleteTabId] = useState<string | null>(null);
  const skipRenameBlurRef = useRef(false);
  const historyButtonRef = useRef<HTMLButtonElement | null>(null);
  const historyPanelRef = useRef<HTMLDivElement | null>(null);
  const stripRef = useRef<HTMLDivElement | null>(null);
  const capabilitiesButtonRef = useRef<HTMLButtonElement | null>(null);
  const capabilitiesMenuRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!historyOpen) return;
    historyPanelRef.current?.querySelector<HTMLElement>('input[type="search"], button:enabled')
      ?.focus({ preventScroll: true });
    const handleOutside = (event: PointerEvent) => {
      if (!historyPanelRef.current?.contains(event.target as Node) &&
          !historyButtonRef.current?.contains(event.target as Node)) {
        setHistoryOpen(false);
      }
    };
    const handleEscape = (event: KeyboardEvent) => {
      if (event.key === "Escape" && !isImeComposing(event)) {
        event.preventDefault();
        setHistoryOpen(false);
        historyButtonRef.current?.focus({ preventScroll: true });
      }
    };
    document.addEventListener("pointerdown", handleOutside);
    document.addEventListener("keydown", handleEscape);
    return () => {
      document.removeEventListener("pointerdown", handleOutside);
      document.removeEventListener("keydown", handleEscape);
    };
  }, [historyOpen]);

  useEffect(() => {
    if (!capabilitiesOpen) {
      setCapabilitiesPosition(null);
      return;
    }
    const handleOutside = (event: PointerEvent) => {
      if (
        capabilitiesMenuRef.current?.contains(event.target as Node) ||
        capabilitiesButtonRef.current?.contains(event.target as Node)
      ) {
        return;
      }
      setCapabilitiesOpen(false);
    };
    const handleEscape = (event: KeyboardEvent) => {
      if (event.key !== "Escape" || isImeComposing(event)) {
        return;
      }
      event.preventDefault();
      setCapabilitiesOpen(false);
      capabilitiesButtonRef.current?.focus({ preventScroll: true });
    };
    document.addEventListener("pointerdown", handleOutside);
    document.addEventListener("keydown", handleEscape);
    const frame = requestAnimationFrame(() => {
      capabilitiesMenuRef.current
        ?.querySelector<HTMLButtonElement>('[role="menuitem"]:not(:disabled)')
        ?.focus({ preventScroll: true });
    });
    return () => {
      cancelAnimationFrame(frame);
      document.removeEventListener("pointerdown", handleOutside);
      document.removeEventListener("keydown", handleEscape);
    };
  }, [capabilitiesOpen]);

  useLayoutEffect(() => {
    if (!capabilitiesOpen) {
      return;
    }
    const updatePosition = () => {
      const button = capabilitiesButtonRef.current;
      const menu = capabilitiesMenuRef.current;
      if (!button || !menu) {
        return;
      }
      const buttonRect = button.getBoundingClientRect();
      const menuWidth = menu.offsetWidth || 116;
      const centered = (buttonRect.left + buttonRect.right) / 2 - menuWidth / 2;
      const left = Math.max(8, Math.min(centered, window.innerWidth - menuWidth - 8));
      setCapabilitiesPosition({
        top: Math.round(buttonRect.bottom + 6),
        left: Math.round(left),
      });
    };
    updatePosition();
    window.addEventListener("resize", updatePosition);
    return () => window.removeEventListener("resize", updatePosition);
  }, [capabilitiesOpen]);

  const capabilityItems: CapabilityMenuItem[] = [];
  if (variant !== "desktop" && onClose) {
    capabilityItems.push({
      id: "close-chat",
      label: t("assistant.closeChat"),
      icon: <PanelRightClose className="h-4 w-4" />,
      run: onClose,
    });
  }
  const habitsAction = onOpenHabits ?? (open ? () => open("memory") : undefined);
  if (habitsAction) {
    capabilityItems.push({
      id: "habits",
      label: t("assistant.habits"),
      icon: <Repeat2 className="h-4 w-4" />,
      run: habitsAction,
    });
  }
  const rulesAction = onOpenRules ?? (open ? () => open("memory") : undefined);
  if (rulesAction) {
    capabilityItems.push({
      id: "rules",
      label: t("assistant.rules"),
      icon: <FileText className="h-4 w-4" />,
      run: rulesAction,
    });
  }
  if (onOpenModelRecords || open) {
    capabilityItems.push({
      id: "model-records",
      label: t("assistant.modelRecords"),
      icon: <History className="h-4 w-4" />,
      run: onOpenModelRecords,
    });
  }
  if (onOpenBrowser) {
    capabilityItems.push({
      id: "browser",
      label: t("assistant.browser"),
      icon: <Globe className="h-4 w-4" />,
      run: onOpenBrowser,
    });
  }
  if (onOpenCapabilities) {
    capabilityItems.push({
      id: "capabilities",
      label: t("assistant.capabilities"),
      icon: <ShieldCheck className="h-4 w-4" />,
      run: onOpenCapabilities,
    });
  }

  const closeCapabilities = (restoreFocus = false) => {
    setCapabilitiesOpen(false);
    if (restoreFocus) {
      capabilitiesButtonRef.current?.focus({ preventScroll: true });
    }
  };

  const openCapabilities = () => {
    if (onOpenMore) {
      onOpenMore();
      return;
    }
    setHistoryOpen(false);
    setCapabilitiesOpen((previous) => !previous);
  };

  const openReading = () => {
    if (onOpenReading) {
      onOpenReading();
      return;
    }
    closeCapabilities(false);
    setHistoryOpen(false);
    setReadingOpen(true);
  };

  const capabilitiesMenu = capabilitiesOpen ? (
    <div
      ref={capabilitiesMenuRef}
      className="wb-capabilities-menu"
      role="menu"
      aria-label={t("assistant.capabilitiesMenu")}
      style={{
        top: capabilitiesPosition?.top ?? 0,
        left: capabilitiesPosition?.left ?? 0,
        visibility: capabilitiesPosition ? "visible" : "hidden",
      }}
      onKeyDown={(event) => moveMenuFocus(event)}
      onBlur={(event) => {
        if (!event.currentTarget.contains(event.relatedTarget) &&
            event.relatedTarget !== capabilitiesButtonRef.current) closeCapabilities();
      }}
    >
      {capabilityItems.map((item) => (
        <button
          key={item.id}
          type="button"
          role="menuitem"
          disabled={!item.run}
          title={!item.run ? t("assistant.modelRecordsUnavailable") : undefined}
          onClick={() => {
            closeCapabilities(false);
            item.run?.();
          }}
        >
          <span className="wb-capabilities-menu__icon" aria-hidden="true">
            {item.icon}
          </span>
          <span>{item.label}</span>
        </button>
      ))}
    </div>
  ) : null;

  const readingDialog = readingOpen ? (
    <ReadingDialog onClose={() => setReadingOpen(false)} />
  ) : null;

  const resolvedTabs = normalizeAssistantTabs(tabs, title);
  const hasRealMultiTabs = Array.isArray(tabs) && tabs.length > 0;
  const activeTabId = resolvedTabs.find((tab) => tab.active)?.id;

  const startRenameTab = (tab: AssistantHeaderTab) => {
    skipRenameBlurRef.current = false;
    setRenameValue(tab.title);
    setRenamingTabId(tab.id);
    setConfirmDeleteTabId(null);
  };

  const finishRenameTab = (id: string, commit: boolean) => {
    if (skipRenameBlurRef.current) return;
    skipRenameBlurRef.current = true;
    const nextTitle = renameValue.trim();
    setRenamingTabId(null);
    if (commit && nextTitle) {
      void onRenameTab?.(id, nextTitle);
    }
  };

  const handleRenameKeyDown = (
    event: React.KeyboardEvent<HTMLInputElement>,
    id: string,
  ) => {
    if (isImeComposing(event)) return;
    if (event.key === "Enter") {
      event.preventDefault();
      finishRenameTab(id, true);
    } else if (event.key === "Escape") {
      event.preventDefault();
      finishRenameTab(id, false);
    }
  };

  const requestDeleteTab = (id: string) => {
    setRenamingTabId(null);
    setConfirmDeleteTabId(id);
  };

  const confirmDeleteTab = (id: string) => {
    setConfirmDeleteTabId(null);
    void onDeleteTab?.(id);
  };

  const tabMenuTarget = tabMenu
    ? resolvedTabs.find((tab) => tab.id === tabMenu.id)
    : undefined;
  const tabMenuItems: readonly ContextMenuEntry[] = tabMenuTarget
    ? [
        {
          id: "rename-tab",
          label: t("sidebar.rename"),
          icon: <SolarIcon name="rename" size={13} />,
          disabled: !onRenameTab,
          onSelect: () => startRenameTab(tabMenuTarget),
        },
        {
          id: "fork-tab",
          label: t("sidebar.fork"),
          icon: <SolarIcon name="copy" size={13} />,
          disabled: !onForkTab,
          onSelect: () => {
            void onForkTab?.(tabMenuTarget.id);
          },
        },
        {
          id: "close-tab",
          label: t("assistant.closeSession", { title: tabMenuTarget.title }),
          disabled: !onCloseTab,
          onSelect: () => onCloseTab?.(tabMenuTarget.id),
        },
        ...(onDeleteTab
          ? [
              { type: "separator" as const, id: "sep-tab-danger" },
              {
                id: "delete-tab",
                label: t("sidebar.delete"),
                icon: <SolarIcon name="trash" size={13} />,
                danger: true,
                onSelect: () => requestDeleteTab(tabMenuTarget.id),
              },
            ]
          : []),
      ]
    : [];

  useLayoutEffect(() => {
    stripRef.current
      ?.querySelector('[role="tab"][aria-selected="true"]')
      ?.closest(".wb-session-tab")
      ?.scrollIntoView({ block: "nearest", inline: "nearest" });
  }, [activeTabId]);

  if (variant === "desktop") {
    const terminalLabel = terminalOpen
      ? t("assistant.hideTerminal")
      : t("assistant.openTerminal");
    return (
      <div className={cn("panel__head--assistant", className)} data-ol-assistant-header="desktop">
        <div className="desk-title">
          <span className="desk-title__name" title={title}>{title}</span>
          {projectName ? (
            <span className="desk-title__proj" title={projectName}>{projectName}</span>
          ) : null}
        </div>
        <div className="assistant__actions">
          <button
            type="button"
            className="assistant__action ol-reading-button"
            title={t("assistant.readingSettings")}
            aria-label={t("assistant.readingSettings")}
            aria-haspopup="dialog"
            aria-controls="ol-reading"
            onClick={(event) => {
              // WebKit 鼠标点按按钮不会自动聚焦；先记下返回点，弹层关闭后 Esc 才能回到 Aa。
              event.currentTarget.focus({ preventScroll: true });
              openReading();
            }}
          >
            Aa
          </button>
          <button
            type="button"
            id="deskTermBtn"
            className="assistant__action desk-term-btn"
            title={terminalLabel}
            aria-label={terminalLabel}
            aria-pressed={terminalOpen}
            disabled={!onToggleTerminal}
            onClick={onToggleTerminal}
          >
            <svg className="ic" viewBox="45 45 910 910" aria-hidden="true">
              <path
                fill="currentColor"
                d="M259 304Q249 295 249 281.5Q249 268 259.1 259.1Q268 249 281.2 249Q294.5 249 304 259L523 477Q532 487.3 532 500.1Q532 513 523 523L304 741Q295 751 281.5 751Q268 751 259.1 740.9Q249 732 249 718.8Q249 705.5 259 696L455 500ZM531 751Q518.2 751 508.6 741.5Q499 732 499 719.4Q499 705.5 508.6 696.2Q518.2 687 531 687H844Q856.8 687 866.4 696Q876 705 876 719.1Q876 732 866.4 741.5Q856.8 751 844 751Z"
              />
            </svg>
          </button>
          <div id="capabilitiesMenuWrap" className="relative">
            <button
              ref={capabilitiesButtonRef}
              type="button"
              className="assistant__action assistant__action--capabilities"
              title={t("assistant.capabilitiesMenu")}
              aria-label={t("assistant.openCapabilitiesMenu")}
              aria-haspopup="menu"
              aria-expanded={capabilitiesOpen}
              onClick={openCapabilities}
            >
              <WorkbenchIcon name="more" size={18} />
            </button>
          </div>
        </div>
        {capabilitiesMenu}
        {readingDialog}
      </div>
    );
  }

  return (
    <div
      className={cn("wb-sessions wb-assistant-header", className)}
      data-ol-assistant-header="true"
    >
      <div
        ref={stripRef}
        className="wb-session-strip"
        role="tablist"
        aria-label={t("assistant.sessionTabsAria")}
        onKeyDown={(event) => {
          if ((event.target as HTMLElement).getAttribute("role") === "tab") moveMenuFocus(event, true);
        }}
      >
        {resolvedTabs.map((tab) => {
          const isActive = Boolean(tab.active);
          const isRealTab = hasRealMultiTabs && tab.id !== "current";
          const isRenaming = renamingTabId === tab.id;
          const isConfirmingDelete = confirmDeleteTabId === tab.id;
          const canClose = tab.closable !== false && Boolean(onCloseTab || onClose);
          const hasTabMenu = isRealTab && Boolean(onRenameTab || onForkTab || onDeleteTab || onCloseTab);
          return (
            <div
              key={tab.id}
              role="presentation"
              data-ol-session-tab={tab.id}
              className="wb-session-tab"
              onContextMenu={hasTabMenu
                ? (event) => {
                    event.preventDefault();
                    setTabMenu({ id: tab.id, x: event.clientX, y: event.clientY });
                  }
                : undefined}
            >
              {isConfirmingDelete ? (
                <span
                  className="wb-session-tab-confirm"
                  role="group"
                  aria-label={t("assistant.confirmDeleteTab", { title: tab.title })}
                >
                  <span className="wb-session-tab-confirm__label">
                    {t("assistant.tabDeletePrompt")}
                  </span>
                  <button
                    type="button"
                    className="wb-session-tab-confirm__danger"
                    onClick={() => confirmDeleteTab(tab.id)}
                  >
                    {t("sidebar.confirm")}
                  </button>
                  <button
                    type="button"
                    onClick={() => setConfirmDeleteTabId(null)}
                  >
                    {t("sidebar.cancel")}
                  </button>
                </span>
              ) : isRenaming ? (
                <input
                  className="wb-session-tab-rename"
                  autoFocus
                  value={renameValue}
                  aria-label={t("assistant.tabRenameAria", { title: tab.title })}
                  onChange={(event) => setRenameValue(event.target.value)}
                  onFocus={(event) => event.currentTarget.select()}
                  onKeyDown={(event) => handleRenameKeyDown(event, tab.id)}
                  onBlur={() => finishRenameTab(tab.id, true)}
                />
              ) : (
                <>
                  <button
                    type="button"
                    role="tab"
                    aria-selected={isActive}
                    tabIndex={isActive ? 0 : -1}
                    title={tab.title}
                    onClick={() => onSelectTab?.(tab.id)}
                    className="wb-session-tab-trigger truncate"
                  >
                    <span className="wb-session-tab-label truncate">{tab.title}</span>
                    {tab.project ? (
                      <span className="wb-session-project" title={tab.project}>
                        <SolarIcon name="folder" size={10} />
                        <span className="truncate">{tab.project.split(/[\\/]/).filter(Boolean).pop() ?? tab.project}</span>
                      </span>
                    ) : null}
                  </button>
                  {canClose ? (
                    <button
                      type="button"
                      aria-label={hasRealMultiTabs
                        ? t("assistant.closeSession", { title: tab.title })
                        : t("assistant.closeAssistant")}
                      title={hasRealMultiTabs
                        ? t("assistant.closeSessionTitle", { title: tab.title })
                        : t("assistant.closeAssistant")}
                      onClick={(event) => {
                        event.stopPropagation();
                        if (hasRealMultiTabs && onCloseTab) {
                          onCloseTab(tab.id);
                        } else {
                          onClose?.();
                        }
                      }}
                      className="wb-session-tab-close"
                    >
                      ×
                    </button>
                  ) : null}
                  {hasTabMenu ? (
                    <button
                      type="button"
                      className="wb-session-tab-more"
                      aria-label={t("assistant.tabActions")}
                      title={t("assistant.tabActions")}
                      aria-haspopup="menu"
                      onClick={(event) => {
                        event.stopPropagation();
                        const rect = event.currentTarget.getBoundingClientRect();
                        setTabMenu({ id: tab.id, x: rect.left, y: rect.bottom + 4 });
                      }}
                    >
                      <WorkbenchIcon name="more" size={14} />
                    </button>
                  ) : null}
                </>
              )}
            </div>
          );
        })}
        <button
          type="button"
          title={t("assistant.newChat")}
          aria-label={t("assistant.newChat")}
          onClick={onNew}
          className="wb-session-new"
        >
          +
        </button>
      </div>

      <div className="wb-session-tools">
        <button
          type="button"
          title={onOpenTeam ? teamLabel : t("assistant.teamPending", { team: teamLabel })}
          aria-label={teamLabel}
          disabled={!onOpenTeam}
          onClick={() => onOpenTeam?.()}
          className="wb-team-btn"
        >
          <Users className="h-3.5 w-3.5 shrink-0" />
          <span>{teamLabel}</span>
        </button>
        <button
          type="button"
          className="ol-reading-button"
          title={t("assistant.readingSettings")}
          aria-label={t("assistant.readingSettings")}
          aria-haspopup="dialog"
          aria-controls="ol-reading"
          onClick={(event) => {
              // WebKit 鼠标点按按钮不会自动聚焦；先记下返回点，弹层关闭后 Esc 才能回到 Aa。
              event.currentTarget.focus({ preventScroll: true });
              openReading();
            }}
        >
          Aa
        </button>
        <button
          type="button"
          title={t("assistant.security")}
          aria-label={t("assistant.security")}
          onClick={() => (onOpenMonitor ? onOpenMonitor() : open?.("security"))}
        >
          <WorkbenchIcon name="monitor" size={15} />
        </button>
        <button
          type="button"
          ref={historyButtonRef}
          disabled={!history}
          title={t("assistant.history")}
          aria-label={t("assistant.history")}
          aria-expanded={historyOpen}
          onClick={() => {
            setCapabilitiesOpen(false);
            setHistoryOpen((prev) => !prev);
          }}
        >
          <SolarIcon name="history" size={17} />
        </button>
        <button
          ref={capabilitiesButtonRef}
          type="button"
          className="assistant__action--capabilities"
          title={t("assistant.capabilitiesMenu")}
          aria-label={t("assistant.openCapabilitiesMenu")}
          aria-haspopup="menu"
          aria-expanded={capabilitiesOpen}
          onClick={openCapabilities}
        >
          <WorkbenchIcon name="more" size={18} />
        </button>
        {historyOpen && history ? (
          <div
            ref={historyPanelRef}
            className="wb-popup wb-history"
            onClick={(event) => {
              if ((event.target as Element).closest(".desk-sess, .desk-side-head button")) {
                setHistoryOpen(false);
              }
            }}
          >
            {history}
          </div>
        ) : null}
      </div>
      {capabilitiesMenu}
      {readingDialog}
      <ContextMenu
        open={Boolean(tabMenu && tabMenuTarget)}
        x={tabMenu?.x ?? 0}
        y={tabMenu?.y ?? 0}
        items={tabMenuItems}
        ariaLabel={t("assistant.tabActions")}
        onClose={() => setTabMenu(null)}
      />
    </div>
  );
}
