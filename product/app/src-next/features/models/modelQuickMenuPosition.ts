/**
 * 输入栏模型快捷菜单的锚点定位（唯一的定位规则）。
 *
 * 事故形状：quick 分支复用了 DialogContent 的固定居中类（left-1/2 top-1/2
 * -translate-x-1/2 -translate-y-1/2），又用内联 left/bottom/width/maxHeight 定位。
 * Tailwind v4 的 translate 会作为独立 CSS 属性继续生效，把已经算好的 left 再左移
 * 半个菜单宽、把 top:50% 的盒子再上移半个高度：390×800 时菜单 x=-94.86（宽 284，
 * 内联 left=47.14），1440×900 时菜单 y=267（应贴按钮上方 816），与输入区脱离。
 *
 * 这里只保留一套坐标：fixed 视口定位 + 内联 left/width 与「上/下」单侧锚边。
 * 半径内不做隐藏或裁切；纵向空间不足时选空间更大的一侧并让菜单自身可滚动，
 * 横向夹在视口边距内，保证窄屏不出现横向溢出。
 */
import { useLayoutEffect, type RefObject } from "react";

export const QUICK_MENU_EDGE = 8;
export const QUICK_MENU_GAP = 8;
const QUICK_MENU_MIN_WIDTH = 240;
const QUICK_MENU_MAX_WIDTH = 412;
// 输入栏右侧语音/发送按钮预留宽度，菜单右缘避开它们；极窄栏由视口边界兜底。
const COMPOSER_BUTTON_RESERVE = 81;
const FALLBACK_COMPOSER_WIDTH = 493;

export interface QuickMenuRect {
  readonly left: number;
  readonly top: number;
  readonly right: number;
  readonly bottom: number;
  readonly width: number;
  readonly height: number;
}

export interface QuickMenuViewport {
  readonly width: number;
  readonly height: number;
}

export interface QuickMenuPosition {
  readonly placement: "top" | "bottom";
  readonly left: number;
  readonly width: number;
  /** 仅 placement="bottom" 时使用；否则为 null。 */
  readonly top: number | null;
  /** 仅 placement="top" 时使用；否则为 null。 */
  readonly bottom: number | null;
  readonly maxHeight: number;
}

export interface QuickMenuLayoutInput {
  readonly trigger: QuickMenuRect;
  readonly composer: QuickMenuRect | null;
  readonly viewport: QuickMenuViewport;
  readonly contentHeight: number;
}

export function computeQuickMenuPosition({
  trigger,
  composer,
  viewport,
  contentHeight,
}: QuickMenuLayoutInput): QuickMenuPosition {
  const usableWidth = Math.max(0, viewport.width - QUICK_MENU_EDGE * 2);
  const naturalWidth = Math.max(
    QUICK_MENU_MIN_WIDTH,
    (composer?.width ?? FALLBACK_COMPOSER_WIDTH) - COMPOSER_BUTTON_RESERVE,
  );
  const width = Math.max(0, Math.min(QUICK_MENU_MAX_WIDTH, naturalWidth, usableWidth));

  const triggerCenter = trigger.left + trigger.width / 2;
  const preferredLeft = Math.max(composer ? composer.left : QUICK_MENU_EDGE, triggerCenter - width / 2);
  const maxLeft = viewport.width - width - QUICK_MENU_EDGE;
  const left = Math.max(QUICK_MENU_EDGE, Math.min(maxLeft, preferredLeft));

  const spaceAbove = Math.max(0, trigger.top - QUICK_MENU_GAP - QUICK_MENU_EDGE);
  const spaceBelow = Math.max(0, viewport.height - trigger.bottom - QUICK_MENU_GAP - QUICK_MENU_EDGE);
  const desiredHeight = Math.max(0, contentHeight);
  // 优先贴在输入区上方；上方放不下且下方空间更大时翻到下方；两侧都不足时选更大的一侧并滚动。
  const placeAbove = spaceAbove >= desiredHeight || spaceAbove >= spaceBelow;
  const available = placeAbove ? spaceAbove : spaceBelow;
  const maxHeight = Math.max(0, Math.min(available, Math.max(0, viewport.height - QUICK_MENU_EDGE * 2)));

  const maxEdge = Math.max(QUICK_MENU_EDGE, viewport.height - QUICK_MENU_EDGE);
  const top = Math.max(QUICK_MENU_EDGE, Math.min(maxEdge, trigger.bottom + QUICK_MENU_GAP));
  const bottom = Math.max(QUICK_MENU_EDGE, Math.min(maxEdge, viewport.height - trigger.top + QUICK_MENU_GAP));

  return placeAbove
    ? { placement: "top", left, width, top: null, bottom, maxHeight }
    : { placement: "bottom", left, width, top, bottom: null, maxHeight };
}

/**
 * 读取元素受到的累计 CSS zoom（应用界面缩放写在 <html> 的 style.zoom 上）。
 * getBoundingClientRect 返回缩放后的屏幕坐标，而内联 left/top/width 在 zoomed 元素的
 * 本地 CSS 像素里生效；不换算的话 0.8/1.25 缩放下菜单会再次偏移或超宽。
 */
export function readCssZoom(element: HTMLElement): number {
  const current = (element as HTMLElement & { currentCSSZoom?: number }).currentCSSZoom;
  if (typeof current === "number" && Number.isFinite(current) && current > 0) return current;
  let zoom = 1;
  for (let node: Element | null = element; node; node = node.parentElement) {
    const raw = getComputedStyle(node).zoom || "1";
    const value = raw.trim().endsWith("%")
      ? Number.parseFloat(raw) / 100
      : Number.parseFloat(raw);
    if (Number.isFinite(value) && value > 0) zoom *= value;
  }
  return zoom > 0 ? zoom : 1;
}

function toLocalRect(rect: DOMRect, zoom: number): QuickMenuRect {
  return {
    left: rect.left / zoom,
    top: rect.top / zoom,
    right: rect.right / zoom,
    bottom: rect.bottom / zoom,
    width: rect.width / zoom,
    height: rect.height / zoom,
  };
}

function setStyleIfChanged(element: HTMLElement, property: "width" | "left" | "top" | "bottom" | "maxHeight", value: string) {
  if (element.style[property] !== value) element.style[property] = value;
}

function clearStyleIfPresent(element: HTMLElement, property: "width" | "left" | "top" | "bottom" | "maxHeight") {
  if (element.style[property] !== "") element.style[property] = "";
}

/** 清掉本规则写入的内联定位，切回普通居中对话框时恢复纯类名居中。 */
export function clearQuickMenuInlinePosition(element: HTMLElement | null) {
  if (!element) return;
  for (const property of ["left", "top", "bottom", "width", "max-height"]) {
    element.style.removeProperty(property);
  }
}

/** 按当前锚点与视口测量并写入菜单定位，返回本次落点。 */
export function positionQuickMenuElement(
  menu: HTMLElement,
  trigger: HTMLElement,
): QuickMenuPosition {
  const zoom = readCssZoom(menu);
  const viewport: QuickMenuViewport = {
    width: window.innerWidth / zoom,
    height: window.innerHeight / zoom,
  };
  const triggerRect = toLocalRect(trigger.getBoundingClientRect(), zoom);
  const composerElement = trigger.closest(".wb-composer");
  const composerRect = composerElement
    ? toLocalRect(composerElement.getBoundingClientRect(), zoom)
    : null;

  // 先落宽度与左边，再读内容高度：宽度固定后 scrollHeight 才是真实折行/列表高度。
  const horizontal = computeQuickMenuPosition({
    trigger: triggerRect,
    composer: composerRect,
    viewport,
    contentHeight: 0,
  });
  setStyleIfChanged(menu, "width", `${horizontal.width}px`);
  setStyleIfChanged(menu, "left", `${horizontal.left}px`);

  const borderHeight = Math.max(0, menu.offsetHeight - menu.clientHeight);
  const contentHeight = menu.scrollHeight + borderHeight;
  const position = computeQuickMenuPosition({
    trigger: triggerRect,
    composer: composerRect,
    viewport,
    contentHeight,
  });

  if (position.placement === "top") {
    clearStyleIfPresent(menu, "top");
    setStyleIfChanged(menu, "bottom", `${position.bottom}px`);
  } else {
    clearStyleIfPresent(menu, "bottom");
    setStyleIfChanged(menu, "top", `${position.top}px`);
  }
  setStyleIfChanged(menu, "maxHeight", `${position.maxHeight}px`);
  return position;
}

/**
 * quick 菜单打开期间独占定位：首帧同步落位，之后用 rAF 跟随任意锚点移动
 * （布局变化、CSS zoom、滚动），并监听 resize / capture scroll / ResizeObserver。
 * 清理时取消 rAF、断开 observer、移除监听，并清掉内联定位，避免切完整设置后残留偏移。
 *
 * contentRef 指向菜单内部元素而不是 DialogContent 本身：React 的 layout effect 自底向上，
 * 子组件先于父级宿主节点挂载 ref，此时父 ref 仍为 null；从内部 closest('.wb-model-menu')
 * 能在首帧绘制前拿到已被 Radix Portal 挂载的真实菜单节点。
 */
export function useQuickMenuPosition(
  contentRef: RefObject<HTMLElement | null>,
  trigger: HTMLButtonElement | null,
  active: boolean,
): void {
  useLayoutEffect(() => {
    if (!active || !trigger) return undefined;
    const resolveMenu = () =>
      contentRef.current?.closest<HTMLDivElement>(".wb-model-menu") ?? null;
    const menu = resolveMenu();
    if (!menu) return undefined;

    let disposed = false;
    const reposition = () => {
      if (disposed || !trigger.isConnected) return;
      const currentMenu = resolveMenu() ?? menu;
      positionQuickMenuElement(currentMenu, trigger);
    };

    reposition();
    let frame = window.requestAnimationFrame(function watch() {
      if (disposed) return;
      reposition();
      frame = window.requestAnimationFrame(watch);
    });

    const observer =
      typeof ResizeObserver === "function" ? new ResizeObserver(reposition) : null;
    observer?.observe(trigger);
    const composer = trigger.closest(".wb-composer");
    if (composer) observer?.observe(composer);

    window.addEventListener("resize", reposition);
    window.addEventListener("scroll", reposition, true);
    window.visualViewport?.addEventListener("resize", reposition);
    window.visualViewport?.addEventListener("scroll", reposition);

    return () => {
      disposed = true;
      window.cancelAnimationFrame(frame);
      observer?.disconnect();
      window.removeEventListener("resize", reposition);
      window.removeEventListener("scroll", reposition, true);
      window.visualViewport?.removeEventListener("resize", reposition);
      window.visualViewport?.removeEventListener("scroll", reposition);
      clearQuickMenuInlinePosition(menu);
    };
  }, [active, contentRef, trigger]);
}
