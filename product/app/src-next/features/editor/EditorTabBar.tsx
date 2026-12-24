/**
 * 多标签编辑器标签栏组件（支持拖拽重排、键盘重排与中键关闭）。
 * 依赖边界：仅依赖 lucide-react 与同域 ./editorStore，零硬编码十六进制色值。
 */

import { FileCode2, FileJson, FileText, X } from "lucide-react";
import {
  useEffect,
  useRef,
  useState,
  type DragEvent,
  type KeyboardEvent as ReactKeyboardEvent,
  type MouseEvent,
} from "react";
import type { EditorTabState } from "./editorStore";

export interface EditorTabBarProps {
  readonly tabs: readonly EditorTabState[];
  readonly activeTabId: string | null;
  readonly onActivateTab: (tabId: string) => void;
  readonly onRequestCloseTab: (tab: EditorTabState) => void;
  readonly onReorderTab: (sourceTabId: string, targetTabId: string) => void;
}

export function EditorTabBar({
  tabs,
  activeTabId,
  onActivateTab,
  onRequestCloseTab,
  onReorderTab,
}: EditorTabBarProps) {
  const tabListRef = useRef<HTMLDivElement>(null);
  const draggingIdRef = useRef<string | null>(null);
  const [draggingId, setDraggingId] = useState<string | null>(null);
  const [dropTargetId, setDropTargetId] = useState<string | null>(null);

  useEffect(() => {
    tabListRef.current
      ?.querySelector('[aria-selected="true"]')
      ?.parentElement?.scrollIntoView({
        block: "nearest",
        inline: "nearest",
      });
  }, [activeTabId]);

  const clearDragState = () => {
    draggingIdRef.current = null;
    setDraggingId(null);
    setDropTargetId(null);
  };

  const handleDragStart = (event: DragEvent<HTMLDivElement>, tabId: string) => {
    draggingIdRef.current = tabId;
    setDraggingId(tabId);
    event.dataTransfer?.setData("text/plain", tabId);
    if (event.dataTransfer) {
      event.dataTransfer.effectAllowed = "move";
    }
  };

  const handleDragOver = (event: DragEvent<HTMLDivElement>, tabId: string) => {
    const sourceId = draggingIdRef.current;
    if (!sourceId || sourceId === tabId) {
      return;
    }
    event.preventDefault();
    if (event.dataTransfer) {
      event.dataTransfer.dropEffect = "move";
    }
    if (dropTargetId !== tabId) {
      setDropTargetId(tabId);
    }
  };

  const handleDrop = (event: DragEvent<HTMLDivElement>, targetTabId: string) => {
    event.preventDefault();
    const sourceId =
      event.dataTransfer?.getData("text/plain") || draggingIdRef.current;
    clearDragState();
    if (sourceId && sourceId !== targetTabId) {
      onReorderTab(sourceId, targetTabId);
    }
  };

  const handleAuxClick = (event: MouseEvent<HTMLDivElement>, tab: EditorTabState) => {
    if (event.button === 1) {
      event.preventDefault();
      onRequestCloseTab(tab);
    }
  };

  const navigateTabs = (event: ReactKeyboardEvent<HTMLButtonElement>, index: number) => {
    const count = tabs.length;
    if (count === 0) return;

    // Alt+Shift+ArrowLeft/Right 支持纯键盘调整标签顺序。
    if (event.altKey && event.shiftKey && (event.key === "ArrowLeft" || event.key === "ArrowRight")) {
      const target =
        event.key === "ArrowLeft" ? (index + count - 1) % count : (index + 1) % count;
      const sourceTab = tabs[index];
      const targetTab = tabs[target];
      if (sourceTab && targetTab && sourceTab.id !== targetTab.id) {
        event.preventDefault();
        onReorderTab(sourceTab.id, targetTab.id);
        requestAnimationFrame(() => {
          tabListRef.current?.querySelectorAll<HTMLButtonElement>('[role="tab"]')[target]?.focus();
        });
      }
      return;
    }

    const target = {
      ArrowLeft: (index + count - 1) % count,
      ArrowRight: (index + 1) % count,
      Home: 0,
      End: count - 1,
    }[event.key];
    if (target === undefined || !tabs[target]) return;
    event.preventDefault();
    onActivateTab(tabs[target].id);
    tabListRef.current?.querySelectorAll<HTMLButtonElement>('[role="tab"]')[target]?.focus();
  };

  return (
    <div ref={tabListRef} className="wb-editor-tabs" role="tablist" aria-label="已打开文件">
      {tabs.length === 0 && <span>未打开文件</span>}
      {tabs.map((tab, index) => {
        const isActive = tab.id === activeTabId;
        const isDragging = tab.id === draggingId;
        const isDropTarget = tab.id === dropTargetId && tab.id !== draggingId;
        const Icon =
          tab.language === "json"
            ? FileJson
            : tab.language === "markdown" || tab.language === "plaintext"
              ? FileText
              : FileCode2;
        const iconTone =
          tab.language === "json"
            ? "json"
            : tab.language === "typescript"
              ? "ts"
              : tab.language === "javascript"
                ? "js"
                : tab.language === "markdown" || tab.language === "plaintext"
                  ? "text"
                  : "code";
        return (
          <div
            key={tab.id}
            className="wb-editor-tab"
            data-active={isActive}
            draggable
            data-dragging={isDragging ? "true" : undefined}
            data-drop-target={isDropTarget ? "true" : undefined}
            onDragStart={(event) => handleDragStart(event, tab.id)}
            onDragOver={(event) => handleDragOver(event, tab.id)}
            onDragLeave={() => {
              if (dropTargetId === tab.id) {
                setDropTargetId(null);
              }
            }}
            onDrop={(event) => handleDrop(event, tab.id)}
            onDragEnd={clearDragState}
            onAuxClick={(event) => handleAuxClick(event, tab)}
          >
            <button
              type="button"
              role="tab"
              title={tab.path}
              tabIndex={isActive ? 0 : -1}
              aria-selected={isActive}
              onKeyDown={(event) => navigateTabs(event, index)}
              onClick={() => onActivateTab(tab.id)}
            >
              <Icon aria-hidden size={14} className={`wb-tab-icon wb-tab-icon--${iconTone}`} />
              <span className="truncate">{tab.title}</span>
            </button>
            <button
              type="button"
              className="wb-tab-close"
              aria-label={tab.dirty ? `关闭 ${tab.title}（未保存修改）` : `关闭 ${tab.title}`}
              onClick={() => onRequestCloseTab(tab)}
            >
              {tab.dirty && (
                <span className="wb-tab-dirty" aria-hidden="true" title="未保存修改" />
              )}
              <X size={13} />
            </button>
          </div>
        );
      })}
    </div>
  );
}
