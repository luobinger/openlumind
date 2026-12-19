import {
  useCallback,
  useEffect,
  useRef,
  useState,
  useSyncExternalStore,
  type ReactNode,
} from "react";
import type { AppModeId, ModeContribution } from "../core/registry/contributions";
import type { ContributionRegistry } from "../core/registry/registry";
import { SolarIcon, type SolarIconName } from "../shared/icons";
import { Button, cn } from "../shared/ui";
import { WORKSPACE_MENUS, type MenuActionId, type MenuId } from "./menus";

export interface WindowFrameProps {
  /** 微内核 `modes` 注册表，顶栏模式胶囊完全由注册表驱动 */
  modesRegistry: ContributionRegistry<ModeContribution>;
  /** 当前激活的工作区模式 */
  activeMode: AppModeId;
  /** 切换工作区模式回调 */
  onSelectMode: (modeId: AppModeId) => void;
  /** 是否在左侧预留 macOS 红绿灯安全区（默认 true 以匹配 macOS 预览） */
  isMacOs?: boolean;
  /** 左侧栏是否展开 */
  sidebarOpen?: boolean;
  /** 切换左侧栏回调 */
  onToggleSidebar?: () => void;
  /** 右侧栏是否展开 */
  rightPanelOpen?: boolean;
  /** 切换右侧栏回调 */
  onToggleRightPanel?: () => void;
  /** 当前解析后的深浅主题 */
  resolvedTheme?: "light" | "dark";
  /** 快速切换深浅主题回调 */
  onToggleTheme?: () => void;
  /** 打开设置页回调 */
  onOpenSettings?: () => void;
  /** 顶栏下拉菜单项点击回调 */
  onMenuAction?: (actionId: MenuActionId) => void;
  /** 顶栏右侧 AgentBar 胶囊插槽 */
  agentBarSlot?: ReactNode;
  /** 可选窗口标题或工作区名称 */
  title?: string;
  className?: string;
}

function renderModeIcon(icon: ModeContribution["icon"]) {
  if (!icon) {
    return null;
  }
  if (typeof icon === "string") {
    return <SolarIcon name={icon as SolarIconName} size={14} />;
  }
  return icon;
}

/**
 * macOS 红绿灯窗口顶栏框架：
 * - 左侧严格预留 `calc(84px / var(--ui-zoom, 1))` 红绿灯安全区；
 * - 中央消费微内核 `modes` 注册表渲染模式切换胶囊；
 * - 右侧提供侧栏、深浅主题、设置（⌘,）与右栏开关。
 */
export function WindowFrame({
  modesRegistry,
  activeMode,
  onSelectMode,
  isMacOs = true,
  sidebarOpen = true,
  onToggleSidebar,
  rightPanelOpen = false,
  onToggleRightPanel,
  resolvedTheme = "light",
  onToggleTheme,
  onOpenSettings,
  onMenuAction,
  agentBarSlot,
  title = "OpenLumind",
  className,
}: WindowFrameProps) {
  const [openMenuId, setOpenMenuId] = useState<MenuId | null>(null);
  const menuBarRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!openMenuId || typeof window === "undefined") {
      return;
    }
    const handlePointerDown = (event: MouseEvent) => {
      if (menuBarRef.current && event.target instanceof Node) {
        if (!menuBarRef.current.contains(event.target)) {
          setOpenMenuId(null);
        }
      }
    };
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        event.preventDefault();
        setOpenMenuId(null);
      }
    };
    window.addEventListener("mousedown", handlePointerDown);
    window.addEventListener("keydown", handleKeyDown);
    return () => {
      window.removeEventListener("mousedown", handlePointerDown);
      window.removeEventListener("keydown", handleKeyDown);
    };
  }, [openMenuId]);

  const subscribe = useCallback(
    (onStoreChange: () => void) => {
      const disposable = modesRegistry.onDidChange(onStoreChange);
      return () => disposable.dispose();
    },
    [modesRegistry],
  );

  const modes = useSyncExternalStore(
    subscribe,
    modesRegistry.getSnapshot,
    modesRegistry.getSnapshot,
  );

  return (
    <header
      data-tauri-drag-region
      data-ol-window-frame="true"
      className={cn(
        "titlebar relative flex h-[44px] shrink-0 select-none items-center justify-between gap-2 border-b border-[var(--ol-line)] bg-transparent px-3 text-[var(--ol-ink)]",
        className,
      )}
    >
      {/* 左侧：macOS 红绿灯安全区 + 侧栏折叠开关 + 克制品牌/轻量菜单 */}
      <div className="flex min-w-0 flex-1 items-center gap-1.5" data-tauri-drag-region>
        {isMacOs ? (
          <div
            aria-hidden="true"
            data-ol-traffic-lights-safe-area="true"
            data-tauri-drag-region
            className="h-full shrink-0"
            style={{ width: "calc(84px / var(--ui-zoom, 1))" }}
          />
        ) : null}

        <Button
          variant="icon"
          size="sm"
          aria-label={sidebarOpen ? "收起侧边栏" : "展开侧边栏"}
          aria-pressed={sidebarOpen}
          title={sidebarOpen ? "收起侧边栏" : "展开侧边栏"}
          onClick={onToggleSidebar}
          className={cn(
            "h-7 w-7 text-[var(--ol-muted)] hover:text-[var(--ol-ink)]",
            sidebarOpen && "text-[var(--ol-ink)]",
          )}
        >
          <SolarIcon name="sidebar-left" size={16} />
        </Button>

        <span
          data-tauri-drag-region
          className="truncate px-1 text-[12.5px] font-medium text-[var(--ol-muted)]"
        >
          {title}
        </span>

        <div
          ref={menuBarRef}
          className="relative hidden items-center gap-0.5 md:flex"
          role="menubar"
          aria-label="工作区快捷菜单"
        >
          {WORKSPACE_MENUS.map((menu) => {
            const isOpen = openMenuId === menu.id;
            return (
              <div key={menu.id} className="relative">
                <Button
                  variant="ghost"
                  size="sm"
                  role="menuitem"
                  aria-haspopup="menu"
                  aria-expanded={isOpen}
                  data-menu-trigger={menu.id}
                  onClick={() => setOpenMenuId(isOpen ? null : menu.id)}
                  onMouseEnter={() => {
                    if (openMenuId !== null && openMenuId !== menu.id) {
                      setOpenMenuId(menu.id);
                    }
                  }}
                  className={cn(
                    "h-6 px-1.5 text-[12px] font-normal text-[var(--ol-muted)] hover:text-[var(--ol-ink)]",
                    isOpen && "bg-[var(--ol-hover)] text-[var(--ol-ink)]",
                  )}
                >
                  {menu.label}
                </Button>

                {isOpen ? (
                  <div
                    role="menu"
                    aria-label={`${menu.label}菜单`}
                    data-menu-popup={menu.id}
                    className="absolute top-[calc(100%+4px)] left-0 z-50 min-w-[208px] rounded-[10px] border border-[var(--ol-line)] bg-[var(--ol-card)] p-1 shadow-[var(--ol-float)]"
                  >
                    {menu.items.map((item) => (
                      <div key={item.id}>
                        {item.dividerBefore ? (
                          <div className="my-1 h-px bg-[var(--ol-line)]" role="separator" />
                        ) : null}
                        <button
                          type="button"
                          role="menuitem"
                          data-menu-action={item.id}
                          title={item.hint}
                          onClick={() => {
                            setOpenMenuId(null);
                            onMenuAction?.(item.id);
                          }}
                          className="flex w-full cursor-pointer items-center justify-between gap-4 rounded-[7px] px-2.5 py-1.5 text-left text-[12.5px] text-[var(--ol-text)] transition-colors hover:bg-[var(--ol-hover)] hover:text-[var(--ol-ink)] focus-visible:outline-2 focus-visible:outline-[var(--ol-cool)]"
                        >
                          <span className="truncate">{item.label}</span>
                          {item.shortcut ? (
                            <span className="shrink-0 font-mono text-[11px] text-[var(--ol-muted)]">
                              {item.shortcut}
                            </span>
                          ) : null}
                        </button>
                      </div>
                    ))}
                  </div>
                ) : null}
              </div>
            );
          })}
        </div>
      </div>

      {/* 右侧：紧凑模式分段开关 + 极简模型触发器 + 主题/设置/右栏图标按钮 */}
      <div className="flex shrink-0 items-center justify-end gap-1" data-tauri-drag-region>
        <nav
          aria-label="工作区模式切换"
          role="tablist"
          className="uim-switch flex items-center gap-0.5 rounded-[var(--ol-radius-pill)] border border-[var(--ol-line)] bg-[var(--ol-rail)]/80 p-0.5"
        >
          {modes.map((mode) => {
            const isActive = mode.id === activeMode;
            return (
              <button
                key={mode.id}
                type="button"
                role="tab"
                aria-selected={isActive}
                data-mode-id={mode.id}
                onClick={() => onSelectMode(mode.id)}
                className={cn(
                  "inline-flex h-6 cursor-pointer items-center gap-1 rounded-[var(--ol-radius-pill)] px-2.5 text-[11.5px] font-medium transition-[background-color,color] duration-150",
                  "focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-[var(--ol-cool)]",
                  isActive
                    ? "bg-[var(--ol-hover)] text-[var(--ol-ink)]"
                    : "text-[var(--ol-muted)] hover:text-[var(--ol-ink)]",
                )}
              >
                {renderModeIcon(mode.icon)}
                <span>{mode.title}</span>
              </button>
            );
          })}
        </nav>

        {agentBarSlot ? <div className="flex items-center">{agentBarSlot}</div> : null}

        <Button
          variant="icon"
          size="sm"
          aria-label={resolvedTheme === "dark" ? "切换到亮色主题" : "切换到暗色主题"}
          title={resolvedTheme === "dark" ? "切换到亮色主题" : "切换到暗色主题"}
          onClick={onToggleTheme}
          className="h-7 w-7 text-[var(--ol-muted)] hover:text-[var(--ol-ink)]"
        >
          <SolarIcon name="appearance" size={15} />
        </Button>

        <Button
          variant="icon"
          size="sm"
          aria-label="打开设置"
          title="设置 (⌘,)"
          onClick={onOpenSettings}
          className="h-7 w-7 text-[var(--ol-muted)] hover:text-[var(--ol-ink)]"
        >
          <SolarIcon name="gear" size={15} />
        </Button>

        <Button
          variant="icon"
          size="sm"
          aria-label={rightPanelOpen ? "收起右侧预览栏" : "展开右侧预览栏"}
          aria-pressed={rightPanelOpen}
          title={rightPanelOpen ? "收起右侧预览栏" : "展开右侧预览栏"}
          onClick={onToggleRightPanel}
          className={cn(
            "h-7 w-7 text-[var(--ol-muted)] hover:text-[var(--ol-ink)]",
            rightPanelOpen && "bg-[var(--ol-hover)] text-[var(--accent-solid)]",
          )}
        >
          <SolarIcon name={rightPanelOpen ? "sidebar-right-on" : "sidebar-right"} size={16} />
        </Button>
      </div>
    </header>
  );
}
