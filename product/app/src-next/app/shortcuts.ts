/**
 * 全局键盘快捷键分发器（纯 TS，脱离 React）。
 * 默认键位、用户改键与跨平台显示统一来自 core/shortcuts；本文件只保留事件匹配、
 * 输入/弹窗保护与监听器生命周期，并维持既有导出供调用方与测试继续使用。
 */

import { isImeComposing } from "../shared/keyboard";
import {
  SHORTCUT_DEFINITIONS,
  detectShortcutPlatform,
  effectiveBindingMap,
  formatShortcutLabel,
  getDefaultShortcutBindingStore,
  getShortcutDefinition,
  keyboardEventToShortcutCombo,
  normalizeShortcutCombo,
  parseShortcutCombo,
  resolveShortcutActionId,
  type ShortcutBindingStore,
  type ShortcutPlatform,
} from "../core/shortcuts";
import { toDisposable, type Disposable } from "../shared/disposable";
import type { MenuActionId } from "./menus";

export type ShortcutActionId = MenuActionId | "ui.escape" | "view.explorer";

export interface ShortcutSpec {
  readonly actionId: ShortcutActionId;
  readonly key: string;
  readonly mod?: boolean;
  readonly ctrl?: boolean;
  readonly meta?: boolean;
  readonly shift?: boolean;
  readonly alt?: boolean;
  readonly label: string;
  readonly allowInInput?: boolean;
}

function specFromCombo(
  actionId: ShortcutActionId,
  combo: string,
  allowInInput = false,
): ShortcutSpec {
  const parsed = parseShortcutCombo(combo);
  return {
    actionId,
    key: parsed.key,
    ...(parsed.mod ? { mod: true } : {}),
    ...(parsed.ctrl ? { ctrl: true } : {}),
    ...(parsed.meta ? { meta: true } : {}),
    ...(parsed.shift ? { shift: true } : {}),
    ...(parsed.alt ? { alt: true } : {}),
    label: formatShortcutLabel(combo),
    allowInInput,
  };
}

/**
 * 默认键位快照；保留导出名与字段结构，供旧调用方和静态守卫使用。
 * 真实分发时每次按键读取 store，改键无需重装监听器即可生效。
 */
export const SHORTCUT_BINDINGS: readonly ShortcutSpec[] = Object.freeze(
  SHORTCUT_DEFINITIONS.flatMap((definition) =>
    definition.defaultCombos.map((combo) =>
      specFromCombo(
        definition.actionId as ShortcutActionId,
        combo,
        Boolean(definition.allowInInput),
      ),
    ),
  ),
);

export interface KeyboardEventLike {
  readonly key: string;
  readonly keyCode?: number;
  readonly metaKey?: boolean;
  readonly ctrlKey?: boolean;
  readonly shiftKey?: boolean;
  readonly altKey?: boolean;
  readonly defaultPrevented?: boolean;
  readonly isComposing?: boolean;
  readonly target?: unknown;
  preventDefault?(): void;
  stopPropagation?(): void;
  stopImmediatePropagation?(): void;
}

export interface KeydownTargetLike {
  addEventListener(type: "keydown", listener: (event: KeyboardEventLike) => void): void;
  removeEventListener(type: "keydown", listener: (event: KeyboardEventLike) => void): void;
}

function normalizeEventKey(raw: string): string {
  const lower = String(raw ?? "").toLowerCase();
  if (lower === " ") {
    return "space";
  }
  if (lower === "+") {
    return "plus";
  }
  if (lower === "esc") {
    return "escape";
  }
  return lower;
}

/**
 * 判断事件源是否为可编辑输入控件（普通单键快捷键在输入时必须屏蔽）。
 * 除 input/textarea/contenteditable 外，也识别 Monaco、xterm 与 ARIA 文本框；
 * 只读对象或缺失 DOM API 的测试替身不会被误判。
 */
export function isEditableTarget(target: unknown): boolean {
  if (!target || typeof target !== "object") {
    return false;
  }
  const el = target as {
    tagName?: unknown;
    isContentEditable?: unknown;
    getAttribute?: (name: string) => string | null;
    closest?: (selector: string) => unknown;
  };
  if (el.isContentEditable === true) {
    return true;
  }
  if (typeof el.getAttribute === "function") {
    const contentEditable = el.getAttribute("contenteditable");
    if (contentEditable === "" || contentEditable === "true") {
      return true;
    }
    const role = String(el.getAttribute("role") || "").toLowerCase();
    if (role === "textbox" || role === "searchbox" || role === "combobox") {
      return true;
    }
  }
  const tag = typeof el.tagName === "string" ? el.tagName.toUpperCase() : "";
  if (tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT") {
    return true;
  }
  if (typeof el.closest === "function") {
    try {
      if (
        el.closest(
          "input, textarea, select, [contenteditable=''], [contenteditable='true'], [role='textbox'], [role='searchbox'], [role='combobox'], .monaco-editor, .xterm",
        )
      ) {
        return true;
      }
    } catch {
      // 测试替身或跨文档节点可能在 closest 上抛错；按非输入目标继续。
    }
  }
  return false;
}

function hasOpenBlockingLayer(): boolean {
  if (typeof document === "undefined") {
    return false;
  }
  try {
    const candidates = document.querySelectorAll(
      '[aria-label="全窗口设置"], dialog[open], [role="dialog"]',
    );
    for (const element of Array.from(candidates)) {
      if ((element as HTMLElement).hasAttribute?.("hidden")) {
        continue;
      }
      const style =
        typeof getComputedStyle === "function"
          ? getComputedStyle(element as Element)
          : null;
      if (style && (style.display === "none" || style.visibility === "hidden")) {
        continue;
      }
      const rect = (element as Element).getBoundingClientRect?.();
      if (!rect || (rect.width > 0 && rect.height > 0)) {
        return true;
      }
    }
  } catch {
    return false;
  }
  return false;
}

function isModalAllowedAction(actionId: string): boolean {
  return actionId === "ui.escape" || actionId === "file.settings";
}

function isBareTypingShortcut(event: KeyboardEventLike): boolean {
  const hasCommandModifier = Boolean(event.metaKey || event.ctrlKey || event.altKey);
  if (hasCommandModifier) {
    return false;
  }
  return !/^F\d{1,2}$/i.test(String(event.key || ""));
}

// 输入框、文本域、编辑器里的光标移动与文本编辑组合归宿主所有。
// 改键若占用了这些组合（例如把主题切换绑到 ⌘A），输入时仍必须让给原生「全选」。
function isNativeEditShortcut(event: KeyboardEventLike): boolean {
  if (event.altKey || (!event.metaKey && !event.ctrlKey)) {
    return false;
  }
  const key = normalizeEventKey(event.key);
  if (["a", "c", "v", "x", "z", "y"].includes(key)) {
    return true;
  }
  return [
    "backspace",
    "delete",
    "arrowleft",
    "arrowright",
    "arrowup",
    "arrowdown",
    "home",
    "end",
  ].includes(key);
}

function legacySpecMatches(event: KeyboardEventLike, spec: ShortcutSpec): boolean {
  const eventKey = normalizeEventKey(event.key);
  const specKey = normalizeEventKey(spec.key);
  if (specKey !== eventKey) {
    return false;
  }

  const hasMeta = Boolean(event.metaKey);
  const hasCtrl = Boolean(event.ctrlKey);
  const wantsMod = Boolean(spec.mod);
  const wantsCtrl = Boolean(spec.ctrl);
  const wantsMeta = Boolean(spec.meta);
  if (!wantsMod && !wantsCtrl && !wantsMeta) {
    if (hasMeta || hasCtrl) {
      return false;
    }
  } else {
    if (wantsMod && !hasMeta && !hasCtrl) {
      return false;
    }
    if (wantsCtrl && !hasCtrl) {
      return false;
    }
    if (wantsMeta && !hasMeta) {
      return false;
    }
    if (!wantsMod && wantsCtrl && hasMeta) {
      return false;
    }
    if (!wantsMod && wantsMeta && hasCtrl) {
      return false;
    }
  }

  if (Boolean(spec.shift) !== Boolean(event.shiftKey)) {
    return false;
  }
  if (Boolean(spec.alt) !== Boolean(event.altKey)) {
    return false;
  }
  return true;
}

function matchLegacySpecs(
  event: KeyboardEventLike,
  bindings: readonly ShortcutSpec[],
): ShortcutSpec | null {
  const inInput = isEditableTarget(event.target);
  if (inInput && isNativeEditShortcut(event)) {
    return null;
  }
  for (const spec of bindings) {
    if (!legacySpecMatches(event, spec)) {
      continue;
    }
    const hasCommandModifier = Boolean(spec.mod || spec.ctrl || spec.meta || spec.alt);
    const nativeEscape =
      Boolean(spec.allowInInput) && normalizeEventKey(event.key) === "escape";
    if (inInput && !hasCommandModifier && !nativeEscape) {
      return null;
    }
    return spec;
  }
  return null;
}

export interface MatchShortcutOptions {
  readonly store?: ShortcutBindingStore;
  readonly platform?: ShortcutPlatform;
  readonly hasOpenBlockingLayer?: boolean;
}

function dynamicSpecForAction(
  actionId: string,
  bindings: Readonly<Record<string, string>>,
): ShortcutSpec | null {
  const definition = getShortcutDefinition(actionId);
  if (!definition) {
    return null;
  }
  const combo =
    Object.entries(bindings).find(([, action]) => action === actionId)?.[0] ??
    definition.defaultCombos[0] ??
    "";
  return specFromCombo(
    actionId as ShortcutActionId,
    combo,
    Boolean(definition.allowInInput),
  );
}

/**
 * 将键盘事件匹配到已登记的全局快捷键动作。
 * 规则：
 * - 忽略输入法合成中（isComposing）或已 preventDefault 的事件；
 * - 输入框内屏蔽普通裸键，保留 Esc、功能键与带 Cmd/Ctrl 的组合键；
 * - 设置页或对话框打开时屏蔽其它全局动作，仅保留 Esc 与设置开关。
 */
export function matchShortcutEvent(
  event: KeyboardEventLike,
  bindings?: readonly ShortcutSpec[],
  options?: MatchShortcutOptions,
): ShortcutSpec | null {
  if (!event || event.defaultPrevented || isImeComposing(event)) {
    return null;
  }
  if (!normalizeEventKey(event.key)) {
    return null;
  }

  if (bindings) {
    return matchLegacySpecs(event, bindings);
  }

  const store = options?.store ?? getDefaultShortcutBindingStore();
  const bindingsMap = effectiveBindingMap(store.getOverridesSync());
  const platform =
    options?.platform ??
    (typeof window !== "undefined" ? detectShortcutPlatform() : undefined);
  const actionId = resolveShortcutActionId(event, bindingsMap, platform);
  if (!actionId) {
    return null;
  }

  const spec = dynamicSpecForAction(actionId, bindingsMap);
  if (!spec) {
    return null;
  }
  if (isEditableTarget(event.target)) {
    if (isNativeEditShortcut(event)) {
      return null;
    }
    if (isBareTypingShortcut(event)) {
      // allowInInput 只保护原生 Esc 行为；改绑成普通字符或其它裸键后不能穿进输入框。
      const nativeEscape =
        Boolean(spec.allowInInput) && normalizeEventKey(event.key) === "escape";
      if (!nativeEscape) {
        return null;
      }
    }
  }

  const blockedByLayer = options?.hasOpenBlockingLayer ?? hasOpenBlockingLayer();
  if (blockedByLayer && !isModalAllowedAction(actionId)) {
    return null;
  }
  return spec;
}

export interface InstallGlobalShortcutsOptions {
  readonly onAction: (actionId: ShortcutActionId, event: KeyboardEventLike) => void;
  readonly target?: KeydownTargetLike | null;
  readonly bindings?: readonly ShortcutSpec[];
  readonly store?: ShortcutBindingStore;
  readonly platform?: ShortcutPlatform;
  readonly preventDefault?: boolean;
  readonly onShowExplorer?: () => void;
}

/**
 * 挂载全局键盘快捷键监听器，返回 `Disposable` 便于卸载清理。
 * 不缓存改键快照：设置页写入后，下一次按键立刻命中新组合；桌面端异步水合完成后也自动生效。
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

  const store = options.store ?? getDefaultShortcutBindingStore();
  if (!options.bindings) {
    void store.ensureHydrated();
  }
  // 只有真实接上资源管理器处理器时才向设置页暴露该命令，卸载时同步撤回。
  const disposeExplorer = options.onShowExplorer
    ? store.registerExplorerHandler()
    : null;
  const platform =
    options.platform ??
    (typeof window !== "undefined" ? detectShortcutPlatform() : undefined);
  const shouldPrevent = options.preventDefault !== false;
  const listener = (event: KeyboardEventLike) => {
    const matched = matchShortcutEvent(event, options.bindings, {
      store,
      ...(platform ? { platform } : {}),
    });
    if (!matched) {
      return;
    }
    if (shouldPrevent && typeof event.preventDefault === "function") {
      event.preventDefault();
    }
    if (matched.actionId === "view.explorer" && options.onShowExplorer) {
      options.onShowExplorer();
    } else {
      options.onAction(matched.actionId, event);
    }
  };

  target.addEventListener("keydown", listener);
  return toDisposable(() => {
    target.removeEventListener("keydown", listener);
    disposeExplorer?.();
  });
}

export { keyboardEventToShortcutCombo, normalizeShortcutCombo };
