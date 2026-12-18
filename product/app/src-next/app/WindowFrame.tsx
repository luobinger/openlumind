import { useCallback, useSyncExternalStore, type ReactNode } from "react";
import type { AppModeId, ModeContribution } from "../core/registry/contributions";
import type { ContributionRegistry } from "../core/registry/registry";
import { SolarIcon, type SolarIconName } from "../shared/icons";
import { Button, cn } from "../shared/ui";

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
  agentBarSlot,
  title = "OpenLumind",
  className,
}: WindowFrameProps) {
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
        "titlebar relative flex h-11 shrink-0 select-none items-center justify-between gap-3 border-b border-[var(--ol-line)] bg-[var(--ol-frame)] px-3 text-[var(--ol-ink)]",
        className,
      )}
    >
      {/* 左侧：macOS 红绿灯安全区 + 侧栏折叠开关 + 标题 */}
      <div className="flex min-w-0 flex-1 items-center gap-2" data-tauri-drag-region>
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
            "text-[var(--ol-muted)] hover:text-[var(--ol-ink)]",
            sidebarOpen && "bg-[var(--ol-hover)] text-[var(--ol-ink)]",
          )}
        >
          <SolarIcon name="sidebar-left" size={16} />
        </Button>

        <span
          data-tauri-drag-region
          className="truncate text-[13px] font-medium text-[var(--ol-muted)]"
        >
          {title}
        </span>
      </div>

      {/* 中间：微内核模式注册表驱动的三模式切换胶囊 */}
      <nav
        aria-label="工作区模式切换"
        role="tablist"
        className="uim-switch flex items-center gap-1 rounded-[var(--ol-radius-pill)] border border-[var(--ol-line)] bg-[var(--ol-rail)] p-0.5 shadow-[var(--ol-inset)]"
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
                "inline-flex h-7 cursor-pointer items-center gap-1.5 rounded-[var(--ol-radius-pill)] px-3 text-[12px] font-medium transition-[background-color,color,box-shadow] duration-150",
                "focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-[var(--ol-cool)]",
                isActive
                  ? "bg-[var(--ol-card)] text-[var(--ol-ink)] shadow-[var(--ol-highlight),var(--ol-shadow)]"
                  : "text-[var(--ol-muted)] hover:text-[var(--ol-ink)]",
              )}
            >
              {renderModeIcon(mode.icon)}
              <span>{mode.title}</span>
            </button>
          );
        })}
      </nav>

      {/* 右侧：AgentBar 胶囊 + 主题深浅快切 + 设置入口 (⌘,) + 右栏开关 */}
      <div className="flex flex-1 items-center justify-end gap-1.5" data-tauri-drag-region>
        {agentBarSlot ? <div className="flex items-center">{agentBarSlot}</div> : null}

        <Button
          variant="ghost"
          size="sm"
          aria-label={resolvedTheme === "dark" ? "切换到亮色主题" : "切换到暗色主题"}
          title={resolvedTheme === "dark" ? "切换到亮色主题" : "切换到暗色主题"}
          onClick={onToggleTheme}
          className="h-7 gap-1.5 px-2 text-[12px] text-[var(--ol-muted)] hover:text-[var(--ol-ink)]"
        >
          <SolarIcon name="appearance" size={15} />
          <span className="hidden sm:inline">{resolvedTheme === "dark" ? "暗色" : "亮色"}</span>
        </Button>

        <Button
          variant="ghost"
          size="sm"
          aria-label="打开设置"
          title="设置 (⌘,)"
          onClick={onOpenSettings}
          className="h-7 gap-1.5 px-2 text-[12px] text-[var(--ol-muted)] hover:text-[var(--ol-ink)]"
        >
          <SolarIcon name="gear" size={15} />
          <span className="hidden sm:inline">设置</span>
          <kbd className="rounded border border-[var(--ol-line)] bg-[var(--ol-key)] px-1 py-0.2 text-[10px] font-medium text-[var(--ol-muted)]">
            ⌘,
          </kbd>
        </Button>

        <Button
          variant="icon"
          size="sm"
          aria-label={rightPanelOpen ? "收起右侧预览栏" : "展开右侧预览栏"}
          aria-pressed={rightPanelOpen}
          title={rightPanelOpen ? "收起右侧预览栏" : "展开右侧预览栏"}
          onClick={onToggleRightPanel}
          className={cn(
            "text-[var(--ol-muted)] hover:text-[var(--ol-ink)]",
            rightPanelOpen && "bg-[var(--ol-hover)] text-[var(--accent-solid)]",
          )}
        >
          <SolarIcon name={rightPanelOpen ? "sidebar-right-on" : "sidebar-right"} size={16} />
        </Button>
      </div>
    </header>
  );
}
