import { useEffect, useRef, useState, type ReactNode } from "react";
import { Users } from "lucide-react";
import { SolarIcon } from "../../../shared/icons";
import { WorkbenchIcon } from "../../../shared/icons/WorkbenchIcon";
import { cn } from "../../../shared/ui";
import { normalizeAssistantTabs, type AssistantHeaderTab } from "./assistantMeta";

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
  variant = "default",
  title = "新会话",
  projectName,
  terminalOpen = false,
  onToggleTerminal,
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

  if (variant === "desktop") {
    const terminalLabel = terminalOpen ? "隐藏终端" : "打开终端";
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
            title="阅读设置"
            aria-label="阅读设置"
            onClick={() => open?.("reading")}
          >
            Aa
          </button>
          <button
            type="button"
            id="deskTermBtn"
            className={cn("assistant__action desk-term-btn", terminalOpen && "is-on")}
            title={terminalLabel}
            aria-label={terminalLabel}
            aria-pressed={terminalOpen}
            onClick={() => onToggleTerminal?.()}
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
              type="button"
              className="assistant__action"
              title="用户习惯和规则"
              aria-label="更多选项"
              onClick={() => (onOpenMore ? onOpenMore() : open?.("memory"))}
            >
              <WorkbenchIcon name="more" size={18} />
            </button>
          </div>
        </div>
      </div>
    );
  }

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
