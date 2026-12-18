/**
 * macOS 原生窗口材质同步（严格执行 ADR-008 红线）：
 * - 经由 core/ipc 调用 window_material_sync({ theme })，严禁直连 @tauri-apps/*；
 * - 仅当宿主返回 material === true && reduceTransparency !== true 时写入 data-ol-material="on"；
 * - 其余一切情况（浏览器预览、非 macOS、降透开启、IPC 异常）均移除该属性保持实底；
 * - 同步完成后通过 core/events 发布 material:synced 事件。
 */

import {
  createAppEventBus,
  type AppEventMap,
  type TypedEventBus,
} from "../../core/events";
import { ipc } from "../../core/ipc";
import { DisposableStore, toDisposable, type Disposable } from "../../shared/disposable";
import type { ResolvedTheme } from "./types";

export interface MaterialSyncState {
  readonly material: boolean;
  readonly reduceTransparency: boolean;
}

export interface MaterialRootLike {
  dataset: Record<string, string | undefined>;
  classList?: {
    contains(token: string): boolean;
  };
}

export interface WindowFocusTargetLike {
  addEventListener(type: "focus", listener: () => void): void;
  removeEventListener(type: "focus", listener: () => void): void;
}

export type MaterialSyncInvoker = (theme: ResolvedTheme) => Promise<unknown>;

export interface WindowMaterialSyncOptions {
  readonly root?: MaterialRootLike | null;
  readonly syncIpc?: MaterialSyncInvoker;
  readonly eventBus?: TypedEventBus<AppEventMap>;
  readonly windowTarget?: WindowFocusTargetLike | null;
  readonly observeAttributes?: boolean;
}

export interface WindowMaterialController extends Disposable {
  sync(force?: boolean): Promise<MaterialSyncState>;
}

export function resolveMaterialTheme(root: MaterialRootLike | null | undefined): ResolvedTheme {
  if (!root) {
    return "light";
  }
  const isDark =
    root.dataset.theme === "dark" ||
    (Boolean(root.classList?.contains("dark")) && root.dataset.theme !== "light");
  return isDark ? "dark" : "light";
}

export function normalizeMaterialState(raw: unknown): MaterialSyncState {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
    return { material: false, reduceTransparency: false };
  }
  const record = raw as Record<string, unknown>;
  return {
    material: record.material === true,
    reduceTransparency: record.reduceTransparency === true,
  };
}

export function shouldEnableMaterial(state: MaterialSyncState): boolean {
  return state.material === true && state.reduceTransparency !== true;
}

function applyMaterialAttribute(
  root: MaterialRootLike | null | undefined,
  state: MaterialSyncState,
): void {
  if (!root) {
    return;
  }
  if (shouldEnableMaterial(state)) {
    root.dataset.olMaterial = "on";
  } else {
    delete root.dataset.olMaterial;
  }
}

function defaultRoot(): MaterialRootLike | null {
  const doc = (globalThis as { document?: { documentElement?: MaterialRootLike } }).document;
  return doc?.documentElement ?? null;
}

function defaultWindowTarget(): WindowFocusTargetLike | null {
  const win = (globalThis as { window?: WindowFocusTargetLike }).window;
  if (
    win &&
    typeof win.addEventListener === "function" &&
    typeof win.removeEventListener === "function"
  ) {
    return win;
  }
  return null;
}

export function createWindowMaterialSync(
  options: WindowMaterialSyncOptions = {},
): WindowMaterialController {
  const root = options.root !== undefined ? options.root : defaultRoot();
  const syncIpc: MaterialSyncInvoker =
    options.syncIpc ?? ((theme) => ipc.windowMaterial.sync({ theme }));
  const eventBus = options.eventBus ?? createAppEventBus();
  const windowTarget =
    options.windowTarget !== undefined ? options.windowTarget : defaultWindowTarget();
  const observeAttributes = options.observeAttributes ?? true;

  const disposables = new DisposableStore();
  let disposed = false;
  let lastSentTheme: ResolvedTheme | "" = "";
  let ticket = 0;
  let lastState: MaterialSyncState = { material: false, reduceTransparency: false };

  const sync = async (force = false): Promise<MaterialSyncState> => {
    if (disposed) {
      return lastState;
    }
    const theme = resolveMaterialTheme(root);
    if (!force && theme === lastSentTheme) {
      return lastState;
    }
    lastSentTheme = theme;
    const mine = ++ticket;

    try {
      const raw = await syncIpc(theme);
      if (disposed || mine !== ticket) {
        return lastState;
      }
      const normalized = normalizeMaterialState(raw);
      lastState = normalized;
      applyMaterialAttribute(root, normalized);
      eventBus.emit("material:synced", normalized);
      return normalized;
    } catch {
      if (disposed || mine !== ticket) {
        return lastState;
      }
      const fallback: MaterialSyncState = { material: false, reduceTransparency: false };
      lastState = fallback;
      applyMaterialAttribute(root, fallback);
      eventBus.emit("material:synced", fallback);
      return fallback;
    }
  };

  if (
    observeAttributes &&
    root &&
    typeof MutationObserver !== "undefined" &&
    typeof Node !== "undefined" &&
    root instanceof Node
  ) {
    const observer = new MutationObserver(() => {
      void sync(false);
    });
    observer.observe(root, { attributes: true, attributeFilter: ["data-theme", "class"] });
    disposables.add(toDisposable(() => observer.disconnect()));
  }

  if (windowTarget) {
    const onFocus = (): void => {
      void sync(true);
    };
    windowTarget.addEventListener("focus", onFocus);
    disposables.add(
      toDisposable(() => {
        windowTarget.removeEventListener("focus", onFocus);
      }),
    );
  }

  return {
    sync,
    dispose(): void {
      if (disposed) {
        return;
      }
      disposed = true;
      ticket += 1;
      disposables.dispose();
    },
  };
}
