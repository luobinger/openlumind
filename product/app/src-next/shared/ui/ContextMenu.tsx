/**
 * 通用可访问右键菜单组件（React + Tailwind + `--ol-*` 语义 CSS 变量）。
 * - 使用 Portal 渲染至 `document.body`，避免被侧栏/容器 `overflow-hidden` 裁切；
 * - 自动执行视口防溢出夹紧（左右/上下边缘留安全边距）；
 * - 支持分隔线、图标、快捷键文案、`danger` 危险色、`disabled` 禁用态；
 * - 支持点击外部、`Esc`、`Tab`、窗口缩放/失焦自动关闭；
 * - 支持 `ArrowDown` / `ArrowUp` / `Home` / `End` / `Enter` / `Space` 键盘导航。
 *
 * 注意：请直接从 `shared/ui/ContextMenu` 导入，避免纯 TS 单测经顶层 JSX 桶触发报错。
 */

import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent as ReactKeyboardEvent,
  type ReactNode,
} from "react";
import { createPortal } from "react-dom";
import { cn } from "./cn";

export interface ContextMenuActionItem {
  readonly type?: "item";
  readonly id: string;
  readonly label: string;
  readonly icon?: ReactNode;
  readonly shortcut?: string;
  readonly danger?: boolean;
  readonly disabled?: boolean;
  readonly onSelect: () => void;
}

export interface ContextMenuSeparatorItem {
  readonly type: "separator";
  readonly id?: string;
}

export type ContextMenuEntry = ContextMenuActionItem | ContextMenuSeparatorItem;

export interface ContextMenuProps {
  readonly open: boolean;
  readonly x: number;
  readonly y: number;
  readonly items: readonly ContextMenuEntry[];
  readonly onClose: () => void;
  readonly ariaLabel?: string;
  readonly className?: string;
}

const DEFAULT_MARGIN = 8;
const FALLBACK_MENU_WIDTH = 188;
const FALLBACK_MENU_HEIGHT = 200;

/**
 * 将右键菜单坐标夹紧在当前视口可见范围内。
 */
export function clampContextMenuPosition(
  x: number,
  y: number,
  menuWidth: number,
  menuHeight: number,
  viewportWidth: number,
  viewportHeight: number,
  margin = DEFAULT_MARGIN,
): { left: number; top: number } {
  const safeWidth = Math.max(0, menuWidth);
  const safeHeight = Math.max(0, menuHeight);
  const maxLeft = Math.max(margin, viewportWidth - safeWidth - margin);
  const maxTop = Math.max(margin, viewportHeight - safeHeight - margin);

  return {
    left: Math.min(Math.max(margin, x), maxLeft),
    top: Math.min(Math.max(margin, y), maxTop),
  };
}

function isActionItem(entry: ContextMenuEntry): entry is ContextMenuActionItem {
  return entry.type !== "separator";
}

function findNextEnabledIndex(
  items: readonly ContextMenuEntry[],
  startIndex: number,
  step: 1 | -1,
): number {
  const len = items.length;
  if (len === 0) {
    return -1;
  }
  for (let offset = 1; offset <= len; offset += 1) {
    const idx = (startIndex + step * offset + len) % len;
    const entry = items[idx];
    if (entry && isActionItem(entry) && !entry.disabled) {
      return idx;
    }
  }
  return -1;
}

function findFirstEnabledIndex(items: readonly ContextMenuEntry[]): number {
  return items.findIndex((entry) => isActionItem(entry) && !entry.disabled);
}

function findLastEnabledIndex(items: readonly ContextMenuEntry[]): number {
  for (let idx = items.length - 1; idx >= 0; idx -= 1) {
    const entry = items[idx];
    if (entry && isActionItem(entry) && !entry.disabled) {
      return idx;
    }
  }
  return -1;
}

export function ContextMenu({
  open,
  x,
  y,
  items,
  onClose,
  ariaLabel = "上下文菜单",
  className,
}: ContextMenuProps) {
  const menuRef = useRef<HTMLDivElement | null>(null);
  const itemRefs = useRef<Map<number, HTMLButtonElement>>(new Map());
  const [activeIndex, setActiveIndex] = useState<number>(-1);
  const [position, setPosition] = useState<{ left: number; top: number }>({ left: x, top: y });

  const hasEnabledItem = useMemo(() => findFirstEnabledIndex(items) !== -1, [items]);

  const focusMenuItem = useCallback((idx: number) => {
    setActiveIndex(idx);
    const btn = itemRefs.current.get(idx);
    if (btn) {
      btn.focus({ preventScroll: true });
    }
  }, []);

  // 打开时重置高亮索引并将焦点移入菜单容器，便于直接键盘操作
  useEffect(() => {
    if (!open) {
      setActiveIndex(-1);
      return;
    }
    setActiveIndex(-1);
    const menuEl = menuRef.current;
    if (menuEl) {
      menuEl.focus({ preventScroll: true });
    }
  }, [open, x, y]);

  // 测量实际尺寸并夹紧到视口内
  useLayoutEffect(() => {
    if (!open || typeof window === "undefined") {
      return;
    }
    const menuEl = menuRef.current;
    const rect = menuEl?.getBoundingClientRect();
    const width = rect && rect.width > 0 ? rect.width : FALLBACK_MENU_WIDTH;
    const height = rect && rect.height > 0 ? rect.height : FALLBACK_MENU_HEIGHT;
    setPosition(clampContextMenuPosition(x, y, width, height, window.innerWidth, window.innerHeight));
  }, [open, x, y, items]);

  // 监听点击外部、Esc、滚轮/缩放/失焦
  useEffect(() => {
    if (!open || typeof window === "undefined" || typeof document === "undefined") {
      return;
    }

    const handlePointerDown = (event: PointerEvent) => {
      const target = event.target as Node | null;
      if (target && menuRef.current?.contains(target)) {
        return;
      }
      onClose();
    };

    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        event.preventDefault();
        event.stopPropagation();
        onClose();
      }
    };

    const handleViewportChange = () => {
      onClose();
    };

    document.addEventListener("pointerdown", handlePointerDown, true);
    document.addEventListener("keydown", handleKeyDown, true);
    window.addEventListener("resize", handleViewportChange);
    window.addEventListener("scroll", handleViewportChange, true);
    window.addEventListener("blur", handleViewportChange);

    return () => {
      document.removeEventListener("pointerdown", handlePointerDown, true);
      document.removeEventListener("keydown", handleKeyDown, true);
      window.removeEventListener("resize", handleViewportChange);
      window.removeEventListener("scroll", handleViewportChange, true);
      window.removeEventListener("blur", handleViewportChange);
    };
  }, [open, onClose]);

  const handleMenuKeyDown = (event: ReactKeyboardEvent<HTMLDivElement>) => {
    if (event.key === "Escape") {
      event.preventDefault();
      event.stopPropagation();
      onClose();
      return;
    }
    if (event.key === "Tab") {
      onClose();
      return;
    }
    if (!hasEnabledItem) {
      return;
    }

    if (event.key === "ArrowDown") {
      event.preventDefault();
      const base = activeIndex >= 0 ? activeIndex : -1;
      const next = findNextEnabledIndex(items, base, 1);
      if (next >= 0) {
        focusMenuItem(next);
      }
      return;
    }

    if (event.key === "ArrowUp") {
      event.preventDefault();
      const base = activeIndex >= 0 ? activeIndex : items.length;
      const prev = findNextEnabledIndex(items, base, -1);
      if (prev >= 0) {
        focusMenuItem(prev);
      }
      return;
    }

    if (event.key === "Home") {
      event.preventDefault();
      const first = findFirstEnabledIndex(items);
      if (first >= 0) {
        focusMenuItem(first);
      }
      return;
    }

    if (event.key === "End") {
      event.preventDefault();
      const last = findLastEnabledIndex(items);
      if (last >= 0) {
        focusMenuItem(last);
      }
      return;
    }

    if ((event.key === "Enter" || event.key === " ") && activeIndex >= 0) {
      const entry = items[activeIndex];
      if (entry && isActionItem(entry) && !entry.disabled) {
        event.preventDefault();
        onClose();
        entry.onSelect();
      }
    }
  };

  if (!open || items.length === 0 || typeof document === "undefined") {
    return null;
  }

  return createPortal(
    <div
      ref={menuRef}
      role="menu"
      aria-label={ariaLabel}
      tabIndex={-1}
      data-ol-context-menu="true"
      style={{ left: `${position.left}px`, top: `${position.top}px` }}
      onKeyDown={handleMenuKeyDown}
      onContextMenu={(event) => {
        event.preventDefault();
        event.stopPropagation();
      }}
      className={cn(
        "fixed z-[100] min-w-[176px] max-w-[260px] rounded-[var(--ol-radius)] border border-[var(--ol-line)]",
        "bg-[var(--ol-card)] p-1 text-[12px] text-[var(--ol-ink)]",
        "shadow-[var(--ol-highlight),var(--ol-float)] outline-none select-none",
        className,
      )}
    >
      {items.map((entry, idx) => {
        if (!isActionItem(entry)) {
          return (
            <div
              key={entry.id ?? `sep-${idx}`}
              role="separator"
              className="my-1 h-px bg-[var(--ol-line)]"
            />
          );
        }

        const isActive = activeIndex === idx && !entry.disabled;

        return (
          <button
            key={entry.id}
            ref={(el) => {
              if (el) {
                itemRefs.current.set(idx, el);
              } else {
                itemRefs.current.delete(idx);
              }
            }}
            type="button"
            role="menuitem"
            tabIndex={-1}
            disabled={entry.disabled}
            aria-disabled={entry.disabled || undefined}
            onMouseEnter={() => {
              if (!entry.disabled) {
                setActiveIndex(idx);
              }
            }}
            onClick={() => {
              if (entry.disabled) {
                return;
              }
              onClose();
              entry.onSelect();
            }}
            className={cn(
              "flex w-full cursor-pointer items-center justify-between gap-3 rounded-[6px] px-2 py-1.5 text-left text-[12px] outline-none transition-colors",
              entry.disabled
                ? "cursor-not-allowed text-[var(--ol-muted)] opacity-50"
                : entry.danger
                  ? cn(
                      "text-[var(--ol-danger)]",
                      isActive ? "bg-[var(--ol-danger-bg)]" : "hover:bg-[var(--ol-danger-bg)]",
                    )
                  : cn(
                      "text-[var(--ol-text)]",
                      isActive
                        ? "bg-[var(--ol-hover)] text-[var(--ol-ink)]"
                        : "hover:bg-[var(--ol-hover)] hover:text-[var(--ol-ink)]",
                    ),
            )}
          >
            <span className="flex min-w-0 items-center gap-2">
              {entry.icon ? (
                <span
                  aria-hidden="true"
                  className={cn(
                    "flex h-3.5 w-3.5 shrink-0 items-center justify-center",
                    entry.danger ? "text-[var(--ol-danger)]" : "text-[var(--ol-muted)]",
                  )}
                >
                  {entry.icon}
                </span>
              ) : null}
              <span className="truncate">{entry.label}</span>
            </span>
            {entry.shortcut ? (
              <span className="shrink-0 font-mono text-[10.5px] text-[var(--ol-muted)]">
                {entry.shortcut}
              </span>
            ) : null}
          </button>
        );
      })}
    </div>,
    document.body,
  );
}
