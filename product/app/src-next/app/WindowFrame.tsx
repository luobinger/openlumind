import { useEffect, useRef, useState, type ReactNode } from "react";
import { SolarIcon } from "../shared/icons";
import { WorkbenchIcon } from "../shared/icons/WorkbenchIcon";
import { WORKSPACE_MENUS, type MenuActionId, type MenuId } from "./menus";
import avatar from "../../../release/frontend/superadmin-avatar.webp";

export interface WindowFrameProps {
  isMacOs?: boolean;
  desktop: boolean;
  assistantOpen: boolean;
  settingsOpen: boolean;
  sidebarOpen: boolean;
  onToggleSidebar: () => void;
  onMenuAction?: (actionId: MenuActionId) => void;
  quickSettings: ReactNode;
  onPopupChange: (open: boolean) => void;
  hasDocument: boolean;
  notifications: string;
  debugOpen?: boolean;
  onToggleDebug?: () => void;
  canRunActiveFile?: boolean;
  runFileTooltip?: string;
  onRunActiveFile?: () => void;
  databaseOpen?: boolean;
  onToggleDatabase?: () => void;
}

export function WindowFrame({
  isMacOs, desktop, assistantOpen, settingsOpen, sidebarOpen, onToggleSidebar, onMenuAction, quickSettings,
  onPopupChange, hasDocument, notifications,
  debugOpen, onToggleDebug, canRunActiveFile, runFileTooltip, onRunActiveFile,
  databaseOpen, onToggleDatabase,
}: WindowFrameProps) {
  const [menu, setMenu] = useState<MenuId | "quick" | "notifications" | null>(null);
  const bar = useRef<HTMLElement>(null);
  useEffect(() => {
    onPopupChange(!!menu);
    if (!menu) return;
    const outside = (e: PointerEvent) => {
      if (!bar.current?.contains(e.target as Node) || !(e.target as Element).closest("[data-popup]")) setMenu(null);
    };
    const close = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        event.preventDefault();
        setMenu(null);
      }
    };
    document.addEventListener("pointerdown", outside);
    document.addEventListener("keydown", close);
    return () => {
      document.removeEventListener("pointerdown", outside);
      document.removeEventListener("keydown", close);
    };
  }, [menu, onPopupChange]);
  useEffect(() => setMenu(null), [settingsOpen]);

  return <header ref={bar} data-tauri-drag-region data-ol-window-frame="true"
    className="titlebar wb-frame h-[44px]" inert={settingsOpen}>
    {isMacOs && <div data-tauri-drag-region data-ol-traffic-lights-safe-area="true" style={{ width: "calc(84px / var(--ui-zoom, 1))" }} />}
    <button className="wb-rail-toggle" title="切换侧边栏" aria-pressed={sidebarOpen} onClick={onToggleSidebar}>
      <SolarIcon name="sidebar-left" />
    </button>
    <nav role="menubar" aria-label="主菜单">
      {WORKSPACE_MENUS.map(group => <div key={group.id} data-popup className="relative">
        <button role="menuitem" aria-expanded={menu === group.id} aria-haspopup="menu"
          onMouseDown={e => e.preventDefault()}
          onMouseEnter={() => { if (WORKSPACE_MENUS.some(item => item.id === menu)) setMenu(group.id); }}
          onClick={() => setMenu(menu === group.id ? null : group.id)}>{group.label}</button>
        {menu === group.id && <div role="menu" className="wb-popup wb-menu" aria-label={group.label + "菜单"}>
          {group.items.map(item => <div key={item.id}>
            {item.dividerBefore && <hr />}
            <button role="menuitem" disabled={!hasDocument && (item.id === "file.save" || item.id === "file.closeTab")}
              data-menu-action={item.id} title={item.hint}
              onMouseDown={e => e.preventDefault()}
              onClick={() => { setMenu(null); onMenuAction?.(item.id); }}>
              {item.label}<span>{item.shortcut}</span>
            </button>
          </div>)}
        </div>}
      </div>)}
    </nav>
    <div className="min-w-0 flex-1 self-stretch" data-tauri-drag-region />
    <div className="wb-tools">
      <button title={desktop ? "切换会话侧栏" : assistantOpen ? "关闭 AI 助手" : "打开 AI 助手"} aria-pressed={assistantOpen} onClick={() => onMenuAction?.("view.assistant")}>
        <SolarIcon name={assistantOpen ? "sidebar-right-on" : "sidebar-right"} size={20} />
      </button>
      {!desktop && <div className="wb-run">
        <button
          type="button"
          data-ol-action="toggle-debug"
          title="调试面板"
          aria-label="调试面板"
          aria-pressed={Boolean(debugOpen)}
          onClick={() => onToggleDebug?.()}
        ><SolarIcon name="bug" size={20} /></button>
        <button
          type="button"
          data-ol-action="run-active-file"
          disabled={!(canRunActiveFile ?? hasDocument)}
          title={runFileTooltip || ((canRunActiveFile ?? hasDocument) ? "运行当前文件" : "请先在编辑器中打开要运行的文件")}
          aria-label="运行当前文件"
          onClick={() => onRunActiveFile?.()}
        ><WorkbenchIcon name="play" size={20} /></button>
      </div>}
      <button
        type="button"
        className="wb-db"
        data-ol-action="toggle-database"
        aria-label="数据库工具"
        aria-pressed={Boolean(databaseOpen)}
        title={onToggleDatabase ? (databaseOpen ? "关闭数据库工具" : "打开数据库工具") : "数据库工具"}
        onClick={() => onToggleDatabase?.()}
      ><SolarIcon name="lu-database" size={20} /></button>
      {!desktop && <button title="切换终端 (⌃`)" onClick={() => onMenuAction?.("view.toggleTerminal")}><SolarIcon name="terminal" size={20} /></button>}
      <div data-popup className="relative wb-notifications">
        <button title="通知" aria-expanded={menu === "notifications"} onClick={() => setMenu(menu === "notifications" ? null : "notifications")}>
          <SolarIcon name="bell" size={20} />
        </button>
        {menu === "notifications" && <div className="wb-popup wb-notice">{notifications}</div>}
      </div>
      <div data-popup className="relative">
        <button title="设置" aria-label="设置" aria-expanded={menu === "quick"} onClick={() => setMenu(menu === "quick" ? null : "quick")}>
          <img src={avatar} alt="" width={26} height={26} className="rounded-full" />
        </button>
        {menu === "quick" && <div className="wb-popup wb-quick" onClick={e => {
          if ((e.target as Element).closest("[data-dismiss]")) setMenu(null);
        }}>{quickSettings}</div>}
      </div>
    </div>
  </header>;
}
