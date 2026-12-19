/**
 * 全局键盘快捷键分发器（纯 TS，脱离 React）。
 * 依赖边界：仅依赖 `shared/disposable` 与 `./menus`；可直接被 Node 单测导入。
 */

import { toDisposable, type Disposable } from "../shared/disposable";
import type { MenuActionId } from "./menus";

export type ShortcutActionId = MenuActionId | "ui.escape";

export interface ShortcutSpec {
  readonly actionId: ShortcutActionId;
  readonly key: string;
  readonly mod?: boolean;
  readonly shift?: boolean;
  readonly alt?: boolean;
  readonly label: string;
  readonly allowInInput?: boolean;
}

export const SHORTCUT_BINDINGS: readonly ShortcutSpec[] = Object.freeze([
  { actionId: "file.openFolder", key: "o", mod: true, label: "⌘O", allowInInput: true },
  { actionId: "file.newChat", key: "n", mod: true, label: "⌘N", allowInInput: true },
  { actionId: "file.save", key: "s", mod: true, label: "⌘S", allowInInput: true },
  { actionId: "file.closeTab", key: "w", mod: true, label: "⌘W", allowInInput: true },
  { actionId: "file.settings", key: ",", mod: true, label: "⌘,", allowInInput: true },
  { actionId: "view.commands", key: "p", mod: true, shift: true, label: "⇧⌘P", allowInInput: true },
  { actionId: "view.assistant", key: "l", mod: true, label: "⌘L", allowInInput: true },
  { actionId: "tools.openGit", key: "g", mod: true, shift: true, label: "⌃⇧G", allowInInput: true },
  { actionId: "view.toggleTerminal", key: "`", mod: true, label: "⌃`", allowInInput: true },
  { actionId: "view.quickOpen", key: "p", mod: true, label: "⌘P", allowInInput: true },
  {
    actionId: "view.globalSearch",
    key: "f",
    mod: true,
    shift: true,
    label: "⌘⇧F",
    allowInInput: true,
  },
  { actionId: "view.toggleSidebar", key: "b", mod: true, label: "⌘B", allowInInput: true },
  { actionId: "view.toggleTerminal", key: "j", mod: true, label: "⌘J", allowInInput: true },
  { actionId: "ui.escape", key: "escape", label: "Esc", allowInInput: true },
]);

export interface KeyboardEventLike {
  readonly key: string;
  readonly metaKey?: boolean;
  readonly ctrlKey?: boolean;
  readonly shiftKey?: boolean;
  readonly altKey?: boolean;
  readonly defaultPrevented?: boolean;
  readonly isComposing?: boolean;
  readonly target?: unknown;
  preventDefault?(): void;
}

export interface KeydownTargetLike {
  addEventListener(type: "keydown", listener: (event: KeyboardEventLike) => void): void;
  removeEventListener(type: "keydown", listener: (event: KeyboardEventLike) => void): void;
}

/**
 * 判断事件源是否为可编辑输入控件（普通单键快捷键在输入时必须屏蔽）。
 */
export function isEditableTarget(target: unknown): boolean {
  if (!target || typeof target !== "object") {
    return false;
  }
  const el = target as {
    tagName?: unknown;
    isContentEditable?: unknown;
    getAttribute?: (name: string) => string | null;
  };
  if (el.isContentEditable === true) {
    return true;
  }
  if (typeof el.getAttribute === "function") {
    const contentEditable = el.getAttribute("contenteditable");
    if (contentEditable === "" || contentEditable === "true") {
      return true;
    }
  }
  const tag = typeof el.tagName === "string" ? el.tagName.toUpperCase() : "";
  return tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT";
}

/**
 * 将键盘事件匹配到已登记的全局快捷键动作。
 * 规则：
 * - 忽略输入法合成中（isComposing）或已 preventDefault 的事件；
 * - 处于输入框内时，忽略无 Cmd/Ctrl 修饰键的普通按键（保留 Esc 与 Cmd/Ctrl 组合键）。
 */
export function matchShortcutEvent(
  event: KeyboardEventLike,
  bindings: readonly ShortcutSpec[] = SHORTCUT_BINDINGS,
): ShortcutSpec | null {
  if (!event || event.defaultPrevented || event.isComposing) {
    return null;
  }

  const key = String(event.key ?? "").toLowerCase();
  if (!key) {
    return null;
  }

  const hasMod = Boolean(event.metaKey || event.ctrlKey);
  const hasShift = Boolean(event.shiftKey);
  const hasAlt = Boolean(event.altKey);
  const inInput = isEditableTarget(event.target);

  for (const spec of bindings) {
    const expectMod = Boolean(spec.mod);
    const expectShift = Boolean(spec.shift);
    const expectAlt = Boolean(spec.alt);

    if (spec.key.toLowerCase() !== key) {
      continue;
    }
    if (expectMod !== hasMod || expectShift !== hasShift || expectAlt !== hasAlt) {
      continue;
    }
    if (inInput && !expectMod && !spec.allowInInput) {
      return null;
    }
    return spec;
  }

  return null;
}

export interface InstallGlobalShortcutsOptions {
  readonly onAction: (actionId: ShortcutActionId, event: KeyboardEventLike) => void;
  readonly target?: KeydownTargetLike | null;
  readonly bindings?: readonly ShortcutSpec[];
  readonly preventDefault?: boolean;
}

/**
 * 挂载全局键盘快捷键监听器，返回 `Disposable` 便于卸载清理。
 */
export function installGlobalShortcuts(
  options: InstallGlobalShortcutsOptions,
): Disposable {
  const target =
    options.target ??
    (typeof window !== "undefined" ? (window as unknown as KeydownTargetLike) : null);
  if (!target) {
    return toDisposable(() => {});
  }

  const shouldPrevent = options.preventDefault !== false;
  const listener = (event: KeyboardEventLike) => {
    const matched = matchShortcutEvent(event, options.bindings);
    if (!matched) {
      return;
    }
    if (shouldPrevent && typeof event.preventDefault === "function") {
      event.preventDefault();
    }
    options.onAction(matched.actionId, event);
  };

  target.addEventListener("keydown", listener);
  return toDisposable(() => {
    target.removeEventListener("keydown", listener);
  });
}
