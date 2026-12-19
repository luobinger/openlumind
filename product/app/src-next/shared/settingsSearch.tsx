/**
 * 设置搜索定位的共享锚点契约（shared 层）。
 *
 * 为什么放在 shared 而不是 features/settings：
 * - 自定义设置页（memory / models / mcp / ssh / proxy / shortcuts ...）由各自 feature 组件渲染，
 *   按架构门禁 features/* 不能反向导入 features/settings；
 * - 搜索命中结果里带 anchor（以及可选的 tab），由 SettingsPage 注入 context，业务组件用同一份
 *   hook 完成「展开子页/表单 → 滚动 → 聚焦或高亮」，避免每页再写一套 DOM 轮询。
 *
 * 事故形状：早期只有 10 个静态页接入了行级定位，其余 10 个宿主装配页搜到后只切整页，
 * 命中「API 密钥」「日志行数」等真实控件时既不开子页签也不滚动，用户以为没有这个设置项。
 */

import {
  createContext,
  useContext,
  useEffect,
  useRef,
  type RefObject,
} from "react";

export interface SettingsSearchRevealTarget {
  readonly id: string;
  readonly label: string;
  readonly section?: string;
  readonly anchor?: string;
  readonly tab?: string;
}

export const SETTINGS_ANCHOR_ATTR = "data-ol-settings-anchor";
export const SETTINGS_REVEALED_ATTR = "data-ol-settings-revealed";
export const SETTINGS_HIGHLIGHT_ATTR = "data-ol-settings-highlight";

export const SettingsSearchTargetContext =
  createContext<SettingsSearchRevealTarget | null>(null);

export function useSettingsSearchTarget(): SettingsSearchRevealTarget | null {
  return useContext(SettingsSearchTargetContext);
}

/** 只描述定位器真正用到的 DOM 能力，便于在无 jsdom 的 Node 单测里注入轻量节点。 */
export interface SettingsAnchorNode {
  getAttribute(name: string): string | null;
  setAttribute(name: string, value: string): void;
  removeAttribute(name: string): void;
  scrollIntoView?(options?: { block?: string; inline?: string; behavior?: string }): void;
  focus?(options?: { preventScroll?: boolean }): void;
  animate?(keyframes: unknown, options?: unknown): unknown;
  closest?(selector: string): SettingsAnchorNode | null;
  matches?(selector: string): boolean;
  querySelector?(selector: string): SettingsAnchorNode | null;
  click?(): void;
  tagName?: string;
}

export interface SettingsAnchorRoot {
  querySelectorAll(selector: string): ArrayLike<SettingsAnchorNode>;
}

export const SETTINGS_INTERACTIVE_SELECTOR =
  'button, input, select, textarea, a[href], [tabindex]:not([tabindex="-1"]), [role="switch"], [role="tab"]';

const COLLAPSED_ANCESTOR_SELECTOR = '[data-ol-settings-collapsed="1"]';
const COLLAPSED_TOGGLE_SELECTOR = "[data-ol-settings-toggle]";

export function findSettingsAnchor(
  root: SettingsAnchorRoot | null | undefined,
  anchorId: string,
): SettingsAnchorNode | null {
  if (!root || !anchorId) {
    return null;
  }
  const nodes = Array.from(root.querySelectorAll(`[${SETTINGS_ANCHOR_ATTR}]`));
  for (const node of nodes) {
    if (node.getAttribute(SETTINGS_ANCHOR_ATTR) === anchorId) {
      return node;
    }
  }
  return null;
}

function isDisabled(node: SettingsAnchorNode): boolean {
  return (
    node.getAttribute("disabled") !== null ||
    node.getAttribute("aria-disabled") === "true"
  );
}

export function focusSettingsAnchor(element: SettingsAnchorNode): boolean {
  if (typeof element.focus !== "function") {
    return false;
  }
  if (element.matches?.(SETTINGS_INTERACTIVE_SELECTOR)) {
    if (isDisabled(element)) {
      return false;
    }
    element.focus({ preventScroll: true });
    return true;
  }
  const child = element.querySelector?.(SETTINGS_INTERACTIVE_SELECTOR);
  if (child && typeof child.focus === "function" && !isDisabled(child)) {
    child.focus({ preventScroll: true });
    return true;
  }
  return false;
}

export function highlightSettingsAnchor(
  element: SettingsAnchorNode,
  anchorId: string,
): void {
  element.setAttribute(SETTINGS_HIGHLIGHT_ATTR, "1");
  element.setAttribute(SETTINGS_REVEALED_ATTR, anchorId);
  try {
    element.animate?.(
      [{ backgroundColor: "var(--ol-selected)" }, { backgroundColor: "transparent" }],
      1200,
    );
  } catch {
    // 动画不可用不影响滚动/聚焦定位。
  }
}

export function clearSettingsAnchorHighlight(element: SettingsAnchorNode): void {
  element.removeAttribute(SETTINGS_HIGHLIGHT_ATTR);
  element.removeAttribute(SETTINGS_REVEALED_ATTR);
}

export interface RevealSettingsAnchorResult {
  readonly anchorId: string;
  readonly element: SettingsAnchorNode;
  readonly expanded: boolean;
  readonly focused: boolean;
  readonly highlighted: boolean;
}

/**
 * 定位单个锚点：先展开被折叠的祖先容器（如存在 data-ol-settings-toggle），再滚动、
 * 聚焦真实控件（容器则取首个可交互后代）并打上高亮标记。
 */
export function revealSettingsAnchor(
  root: SettingsAnchorRoot | null | undefined,
  anchorId: string,
): RevealSettingsAnchorResult | null {
  const element = findSettingsAnchor(root, anchorId);
  if (!element) {
    return null;
  }
  let expanded = false;
  const collapsed = element.closest?.(COLLAPSED_ANCESTOR_SELECTOR) ?? null;
  if (collapsed) {
    const toggle = collapsed.querySelector?.(COLLAPSED_TOGGLE_SELECTOR);
    if (toggle && typeof toggle.click === "function") {
      toggle.click();
      expanded = true;
    }
  }
  element.scrollIntoView?.({ block: "center", inline: "nearest" });
  const focused = focusSettingsAnchor(element);
  highlightSettingsAnchor(element, anchorId);
  return {
    anchorId,
    element,
    expanded,
    focused,
    highlighted: true,
  };
}

function scheduleFrame(callback: () => void): () => void {
  if (typeof requestAnimationFrame === "function") {
    const id = requestAnimationFrame(callback);
    return () => cancelAnimationFrame(id);
  }
  const id = setTimeout(callback, 0);
  return () => clearTimeout(id);
}

export interface UseSettingsAnchorRevealOptions {
  readonly pageId: string;
  readonly rootRef?: RefObject<HTMLElement | null>;
  /**
   * 命中位于隐藏子页签/表单里的锚点时先执行展开动作（切 tab、打开表单）。
   * 同一次命中只调用一次；随后 hook 按帧重试直到真实控件挂载。
   */
  readonly prepare?: (target: SettingsSearchRevealTarget) => void;
}

function defaultRevealRoot(): HTMLElement | null {
  if (typeof document === "undefined") {
    return null;
  }
  return (
    document.querySelector<HTMLElement>("[data-ol-settings-page]") ??
    document.body ??
    document.documentElement
  );
}

const REVEAL_MAX_ATTEMPTS = 20;

export function useSettingsAnchorReveal({
  pageId,
  rootRef,
  prepare,
}: UseSettingsAnchorRevealOptions): void {
  const target = useSettingsSearchTarget();
  const prepareRef = useRef(prepare);
  prepareRef.current = prepare;
  const rootRefHolder = useRef(rootRef);
  rootRefHolder.current = rootRef;
  const preparedRef = useRef<SettingsSearchRevealTarget | null>(null);
  const revealedRef = useRef<{
    target: SettingsSearchRevealTarget;
    element: SettingsAnchorNode;
  } | null>(null);

  useEffect(() => {
    const previous = revealedRef.current;
    if (previous && previous.target !== target) {
      clearSettingsAnchorHighlight(previous.element);
      revealedRef.current = null;
    }
    if (!target || target.id !== pageId || !target.anchor) {
      return;
    }
    if (preparedRef.current !== target) {
      preparedRef.current = target;
      prepareRef.current?.(target);
    }
    let cancelled = false;
    let cancelFrame: (() => void) | null = null;
    let attempts = 0;
    const tryLocate = () => {
      if (cancelled) {
        return;
      }
      const rootCandidate = rootRefHolder.current?.current ?? defaultRevealRoot();
      const root = rootCandidate as unknown as SettingsAnchorRoot | null;
      const anchor = target.anchor!;
      const result = revealSettingsAnchor(root, anchor);
      if (result) {
        revealedRef.current = { target, element: result.element };
        return;
      }
      attempts += 1;
      if (attempts <= REVEAL_MAX_ATTEMPTS) {
        cancelFrame = scheduleFrame(tryLocate);
      }
    };
    cancelFrame = scheduleFrame(tryLocate);
    return () => {
      cancelled = true;
      cancelFrame?.();
    };
  }, [target, pageId]);
}
