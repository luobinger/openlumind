/**
 * 原生子 WKWebView 几何坐标同步与防遮挡控制器（纯 TS，脱离 React）。
 * - 结合 `--ui-zoom` 精确换算整数逻辑坐标，避免 1-2px 偏移；
 * - 宿主覆盖态（如设置全窗口页或模态弹窗 `overlayObscured: true`）立即发送 `visible: false`，
 *   彻底杜绝原生子 WKWebView 浮在前端弹窗上方穿透遮挡；
 * - rAF 防抖 + 同坐标去重 + `dispose()` 自动隐藏与释放观察器。
 * 依赖边界：仅依赖 `core/ipc` 与 `shared/disposable`；禁止依赖 React 或其他 `features/*`。
 */

import { ipc } from "../../core/ipc";
import { DisposableStore, toDisposable, type Disposable } from "../../shared/disposable";

export interface BoundsRect {
  readonly left: number;
  readonly top: number;
  readonly width: number;
  readonly height: number;
}

export interface PhysicalBounds {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
  readonly visible: boolean;
}

export type SyncBoundsPort = (bounds: PhysicalBounds) => Promise<unknown> | unknown;

export interface BoundsUpdateInput {
  readonly rect?: BoundsRect | null;
  readonly uiZoom?: number;
  readonly visible?: boolean;
  readonly overlayObscured?: boolean;
}

const HIDDEN_BOUNDS: PhysicalBounds = Object.freeze({
  x: 0,
  y: 0,
  width: 0,
  height: 0,
  visible: false,
});

const MIN_VISIBLE_SIZE = 20;

export function createDefaultSyncBoundsPort(): SyncBoundsPort {
  return (bounds) => ipc.embeddedBrowser.syncBounds(bounds);
}

/**
 * 结合 `--ui-zoom` 换算 DOM 矩形为宿主窗口物理逻辑坐标（整数对齐）。
 */
export function computePhysicalBounds(
  rect: BoundsRect | null | undefined,
  uiZoom = 1,
  visible = true,
): PhysicalBounds {
  if (!visible || !rect) {
    return HIDDEN_BOUNDS;
  }

  const zoom = Number.isFinite(uiZoom) && uiZoom > 0 ? uiZoom : 1;
  const { left, top, width, height } = rect;
  if (
    !Number.isFinite(left) ||
    !Number.isFinite(top) ||
    !Number.isFinite(width) ||
    !Number.isFinite(height)
  ) {
    return HIDDEN_BOUNDS;
  }

  const scaledWidth = Math.round(width * zoom);
  const scaledHeight = Math.round(height * zoom);
  const rawX = Math.round(left * zoom);
  const rawY = Math.round(top * zoom);

  if (scaledWidth < MIN_VISIBLE_SIZE || scaledHeight < MIN_VISIBLE_SIZE || rawX < -4 || rawY < -4) {
    return HIDDEN_BOUNDS;
  }

  return {
    x: Math.max(0, rawX),
    y: Math.max(0, rawY),
    width: scaledWidth,
    height: scaledHeight,
    visible: true,
  };
}

function boundsKey(bounds: PhysicalBounds): string {
  return `${bounds.x}:${bounds.y}:${bounds.width}:${bounds.height}:${bounds.visible ? "1" : "0"}`;
}

export function readDocumentUiZoom(): number {
  if (typeof document === "undefined" || !document.documentElement) {
    return 1;
  }
  const raw =
    typeof getComputedStyle === "function"
      ? getComputedStyle(document.documentElement).getPropertyValue("--ui-zoom")
      : document.documentElement.style.getPropertyValue("--ui-zoom");
  const parsed = Number.parseFloat(raw);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : 1;
}

export function detectHostOverlayObscured(container?: HTMLElement | null): boolean {
  if (typeof document === "undefined") {
    return false;
  }
  if (document.visibilityState === "hidden") {
    return true;
  }
  if (typeof document.querySelectorAll === "function") {
    const overlays = document.querySelectorAll(
      '[role="dialog"],[aria-modal="true"],.modal-backdrop,.settings-overlay',
    );
    for (let i = 0; i < overlays.length; i += 1) {
      const node = overlays[i] as HTMLElement | null;
      if (!node) continue;
      if (container && container.contains(node)) continue;
      if ((node.offsetWidth || 0) > 0 && (node.offsetHeight || 0) > 0) {
        return true;
      }
      if (typeof node.getBoundingClientRect === "function") {
        const rect = node.getBoundingClientRect();
        if (rect.width > 0 && rect.height > 0) {
          return true;
        }
      }
    }
  }
  return false;
}

export class EmbeddedBrowserBoundsController implements Disposable {
  private readonly disposables = new DisposableStore();
  private rect: BoundsRect | null = null;
  private uiZoom = 1;
  private visible = false;
  private overlayObscured = false;
  private lastSentKey: string | null = null;
  private lastSentVisible = false;
  private lastBounds: PhysicalBounds = HIDDEN_BOUNDS;
  private pendingRafId: number | null = null;
  private pendingTimerId: ReturnType<typeof setTimeout> | null = null;
  private disposed = false;

  constructor(private readonly syncPort: SyncBoundsPort = createDefaultSyncBoundsPort()) {}

  get currentBounds(): PhysicalBounds {
    return this.lastBounds;
  }

  get isOverlayObscured(): boolean {
    return this.overlayObscured;
  }

  update(input: BoundsUpdateInput): void {
    if (this.disposed) {
      return;
    }

    if (input.rect !== undefined) {
      this.rect = input.rect;
    }
    if (input.uiZoom !== undefined) {
      this.uiZoom = Number.isFinite(input.uiZoom) && input.uiZoom > 0 ? input.uiZoom : 1;
    }
    if (input.visible !== undefined) {
      this.visible = Boolean(input.visible);
    }
    if (input.overlayObscured !== undefined) {
      this.overlayObscured = Boolean(input.overlayObscured);
    }

    // 宿主遮挡或面板不可见时立即同步隐藏，防止原生子 WKWebView 穿透浮在弹窗/设置页上方
    if (this.overlayObscured || !this.visible) {
      this.syncNow();
      return;
    }

    this.scheduleSync();
  }

  scheduleSync(): void {
    if (this.disposed) {
      return;
    }
    if (this.pendingRafId !== null || this.pendingTimerId !== null) {
      return;
    }

    if (typeof requestAnimationFrame === "function") {
      this.pendingRafId = requestAnimationFrame(() => {
        this.pendingRafId = null;
        this.syncNow();
      });
    } else {
      this.pendingTimerId = setTimeout(() => {
        this.pendingTimerId = null;
        this.syncNow();
      }, 0);
    }
  }

  syncNow(): PhysicalBounds {
    this.cancelScheduled();

    const effectiveVisible = !this.disposed && this.visible && !this.overlayObscured;
    const bounds = computePhysicalBounds(this.rect, this.uiZoom, effectiveVisible);
    const key = boundsKey(bounds);

    if (key === this.lastSentKey) {
      return bounds;
    }
    if (!bounds.visible && !this.lastSentVisible && this.lastSentKey === null) {
      this.lastBounds = bounds;
      return bounds;
    }

    this.lastSentKey = key;
    this.lastSentVisible = bounds.visible;
    this.lastBounds = bounds;

    try {
      Promise.resolve(this.syncPort(bounds)).catch(() => {});
    } catch {
      // 忽略宿主尚未就绪时的瞬时异常
    }

    return bounds;
  }

  attachElement(element: HTMLElement): Disposable {
    if (this.disposed) {
      return toDisposable(() => {});
    }

    const attachmentStore = new DisposableStore();
    const measureAndUpdate = () => {
      const rect = element.getBoundingClientRect();
      this.update({
        rect: {
          left: rect.left,
          top: rect.top,
          width: rect.width,
          height: rect.height,
        },
        uiZoom: readDocumentUiZoom(),
        visible: element.isConnected !== false,
        overlayObscured: detectHostOverlayObscured(element),
      });
    };

    if (typeof ResizeObserver === "function") {
      const observer = new ResizeObserver(measureAndUpdate);
      observer.observe(element);
      attachmentStore.add(toDisposable(() => observer.disconnect()));
    }

    if (typeof window !== "undefined" && typeof window.addEventListener === "function") {
      window.addEventListener("resize", measureAndUpdate);
      attachmentStore.add(toDisposable(() => window.removeEventListener("resize", measureAndUpdate)));
    }

    if (typeof document !== "undefined" && typeof document.addEventListener === "function") {
      document.addEventListener("visibilitychange", measureAndUpdate);
      attachmentStore.add(
        toDisposable(() => document.removeEventListener("visibilitychange", measureAndUpdate)),
      );
    }

    if (typeof MutationObserver === "function" && typeof document !== "undefined" && document.documentElement) {
      const mutObserver = new MutationObserver(measureAndUpdate);
      mutObserver.observe(document.documentElement, {
        childList: true,
        subtree: true,
        attributes: true,
        attributeFilter: ["class", "style", "hidden", "aria-hidden"],
      });
      attachmentStore.add(toDisposable(() => mutObserver.disconnect()));
    }

    measureAndUpdate();
    this.disposables.add(attachmentStore);
    return attachmentStore;
  }

  dispose(): void {
    if (this.disposed) {
      return;
    }
    this.disposed = true;
    this.visible = false;
    this.cancelScheduled();
    this.disposables.dispose();

    if (this.lastSentVisible) {
      this.lastSentKey = boundsKey(HIDDEN_BOUNDS);
      this.lastSentVisible = false;
      this.lastBounds = HIDDEN_BOUNDS;
      try {
        Promise.resolve(this.syncPort(HIDDEN_BOUNDS)).catch(() => {});
      } catch {
        // 忽略释放阶段的宿主错误
      }
    }
  }

  private cancelScheduled(): void {
    if (this.pendingRafId !== null && typeof cancelAnimationFrame === "function") {
      cancelAnimationFrame(this.pendingRafId);
      this.pendingRafId = null;
    }
    if (this.pendingTimerId !== null) {
      clearTimeout(this.pendingTimerId);
      this.pendingTimerId = null;
    }
  }
}

export function createBoundsController(
  syncPort?: SyncBoundsPort,
): EmbeddedBrowserBoundsController {
  return new EmbeddedBrowserBoundsController(syncPort);
}
