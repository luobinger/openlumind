import type { KeyboardEvent } from "react";
import { isImeComposing } from "../../../shared/keyboard";

/** 菜单和会话标签均按当前可用的 DOM 顺序移动，不推断模式数量或固定索引。 */
export function moveMenuFocus(event: KeyboardEvent<HTMLElement>, horizontal = false) {
  if (event.altKey || event.ctrlKey || event.metaKey || isImeComposing(event)) return;
  if (event.target instanceof HTMLSelectElement) return;
  const items = Array.from(event.currentTarget.querySelectorAll<HTMLElement>(
    horizontal ? '[role="tab"]:enabled' : 'button:enabled, select:enabled',
  ));
  if (!items.length) return;
  const current = items.indexOf(document.activeElement as HTMLElement);
  const previous = horizontal ? "ArrowLeft" : "ArrowUp";
  const next = horizontal ? "ArrowRight" : "ArrowDown";
  let index: number;
  switch (event.key) {
    case "Home": index = 0; break;
    case "End": index = items.length - 1; break;
    case previous: index = (current < 1 ? items.length : current) - 1; break;
    case next: index = (current + 1) % items.length; break;
    default: return;
  }
  event.preventDefault();
  items[index]?.focus();
}
