import { useEffect, useRef, useState, type ReactNode } from "react";
import { Users } from "lucide-react";
import { SolarIcon } from "../../../shared/icons";
import { WorkbenchIcon } from "../../../shared/icons/WorkbenchIcon";
import { cn } from "../../../shared/ui";
import { normalizeAssistantTabs, type AssistantHeaderTab } from "./assistantMeta";

export type { AssistantHeaderTab } from "./assistantMeta";

export interface AssistantHeaderProps {
  /** 回退单标签标题（未传 tabs 或为空时使用） */
  title?: string;
  /** 真实会话标签列表（零假数据：空列表仅显示当前会话标签） */
  tabs?: readonly AssistantHeaderTab[];
  onSelectTab?: (id: string) => void;
  onCloseTab?: (id: string) => void;
  /** 历史会话弹窗内容（如 Sidebar） */
  history?: ReactNode;
  onNew?: () => void;
  onClose?: () => void;
  /** 通用页面打开回调（如 "reading" | "security" | "memory" | "team"） */
  open?: (page: string) => void;
  /** 可选：「团队」快捷入口回调（未传时回退 open?.("team")） */
  onOpenTeam?: () => void;
  teamLabel?: string;
  /** 可选：电脑/终端图标点击回调（未传时回退 open?.("security")） */
  onOpenMonitor?: () => void;
  /** 可选：更多菜单回调（未传时回退 open?.("memory")） */
  onOpenMore?: () => void;
  className?: string;
}

/**
 * 右侧 AI 助手顶部多会话标签栏 + 「团队」快捷入口 + 工具按钮组。
 */
export function AssistantHeader({
  title = "新会话",
  tabs,
  onSelectTab,
  onCloseTab,
  history,
  onNew,
  onClose,
  open,
  onOpenTeam,
  teamLabel = "团队",
  onOpenMonitor,
  onOpenMore,
  className,
}: AssistantHeaderProps) {
  const [historyOpen, setHistoryOpen] = useState(false);
  const toolsRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!historyOpen) return;
    const handleOutside = (event: PointerEvent) => {
      if (!toolsRef.current?.contains(event.target as Node)) {
        setHistoryOpen(false);
      }
    };
    const handleEscape = (event: KeyboardEvent) => {
      if (event.key === "Escape") setHistoryOpen(false);
    };
    document.addEventListener("pointerdown", handleOutside);
    document.addEventListener("keydown", handleEscape);
    return () => {
      document.removeEventListener("pointerdown", handleOutside);
      document.removeEventListener("keydown", handleEscape);
    };
  }, [historyOpen]);

  const resolvedTabs = normalizeAssistantTabs(tabs, title);
  const hasRealMultiTabs = Array.isArray(tabs) && tabs.length > 0;

  return (
    <div
      className={cn("wb-sessions wb-assistant-header", className)}
      data-ol-assistant-header="true"
    >
      <div className="wb-session-strip" role="tablist" aria-label="助手会话标签">
        {resolvedTabs.map((tab) => {
          const isActive = Boolean(tab.active);
          const canClose = tab.closable !== false && Boolean(onCloseTab || onClose);
          return (
            <div
              key={tab.id}
              role="presentation"
              data-ol-session-tab={tab.id}
              data-active={isActive ? "true" : "false"}
              className={cn("wb-session-tab", isActive && "wb-session-tab--active")}
            >
              <button
                type="button"
                role="tab"
                aria-selected={isActive}
                title={tab.title}
                onClick={() => onSelectTab?.(tab.id)}
                className="wb-session-tab-trigger truncate"
              >
                {tab.title}
              </button>
              {canClose ? (
                <button
                  type="button"
                  aria-label={hasRealMultiTabs ? `关闭会话 ${tab.title}` : "关闭助手"}
                  title={hasRealMultiTabs ? `关闭 ${tab.title}` : "关闭助手"}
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
            </div>
          );
        })}
        <button
          type="button"
          title="新建对话"
          aria-label="新建对话"
          onClick={onNew}
          className="wb-session-new"
        >
          +
        </button>
      </div>

      <div className="wb-session-tools" ref={toolsRef}>
        <button
          type="button"
          title={onOpenTeam ? teamLabel : `${teamLabel}（待接入）`}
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
          title="阅读设置"
          aria-label="阅读设置"
          onClick={() => open?.("reading")}
        >
          Aa
        </button>
        <button
          type="button"
          title="安全与门禁"
          aria-label="安全与门禁"
          onClick={() => (onOpenMonitor ? onOpenMonitor() : open?.("security"))}
        >
          <WorkbenchIcon name="monitor" size={15} />
        </button>
        <button
          type="button"
          title="历史会话"
          aria-label="历史会话"
          aria-expanded={historyOpen}
          onClick={() => setHistoryOpen((prev) => !prev)}
        >
          <SolarIcon name="history" size={17} />
        </button>
        <button
          type="button"
          title="用户习惯和规则"
          aria-label="更多选项"
          onClick={() => (onOpenMore ? onOpenMore() : open?.("memory"))}
        >
          <WorkbenchIcon name="more" size={18} />
        </button>
        {historyOpen && history ? (
          <div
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
    </div>
  );
}
