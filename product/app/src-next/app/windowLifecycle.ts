/**
 * macOS 主窗口关闭隐藏生命周期（close-to-background）与焦点材质重检。
 *
 * 兼容性与架构红线（15_前端纯源码化重构架构与开发指南 §5.3 / patch_close_to_background.py）：
 * 1. 拦截 Tauri 主窗口 `onCloseRequested` 事件，先调用 `event.preventDefault()`；
 * 2. 通过 `core/ipc` 调用 Rust 命令 `hide_main_window`（由宿主 `MainHideCoordinator` 先退出 macOS 原生全屏再隐藏到后台）；
 * 3. 绝对禁止对主窗口调用 `window.destroy()`，否则会触发 `ExitRequested` 导致进程退出；
 * 4. 非 Tauri 运行时（浏览器预览 / Node 单测）优雅降级为 no-op 并返回 `Disposable`。
 */

import { createIpcClient, type IpcTransport } from "../core/ipc";
import { DisposableStore, toDisposable, type Disposable } from "../shared/disposable";

export type WindowCloseAction = "hide-to-background" | "quit";

export interface WindowCloseRequestedEventLike {
  preventDefault(): void;
}

export interface TauriWindowLike {
  onCloseRequested(
    handler: (event: WindowCloseRequestedEventLike) => void | Promise<void>,
  ): Promise<() => void> | (() => void);
  onFocusChanged?(
    handler: (event: { payload: boolean }) => void | Promise<void>,
  ): Promise<() => void> | (() => void);
}

export interface WindowLifecycleOptions {
  /** 可注入 IPC 传输层，便于 Node 单元测试拦截 `hide_main_window` 调用 */
  transport?: IpcTransport;
  /** 可注入隐藏窗口动作，优先级高于 transport */
  hideWindow?: () => Promise<void>;
  /** 可注入窗口实例，便于 Node 单元测试模拟 `onCloseRequested` */
  targetWindow?: TauriWindowLike | null;
  /** 可选：窗口重新获得焦点时的回调（用于触发 `window_material_sync` 重检） */
  onFocusRecheck?: () => void | Promise<void>;
  /** 可选：在调用 `hide_main_window` 前执行的异步落盘钩子 */
  onBeforeHide?: () => void | Promise<void>;
  /** 可选：错误隔离回调 */
  onError?: (error: unknown) => void;
}

export interface WindowLifecycleHooks {
  onCloseRequested: () => Promise<WindowCloseAction>;
  onFocusRecheck: () => Promise<void>;
}

/**
 * 判断当前是否处于 Tauri WebView 运行时。
 */
export function isTauriRuntime(scope: unknown = globalThis): boolean {
  if (!scope || typeof scope !== "object") {
    return false;
  }
  const candidate = scope as { __TAURI_INTERNALS__?: unknown; __TAURI__?: unknown };
  return Boolean(candidate.__TAURI_INTERNALS__ || candidate.__TAURI__);
}

/**
 * 创建主窗口 `onCloseRequested` 处理器：
 * 严格执行 `event.preventDefault()` -> `onBeforeHide()` -> `hide_main_window`，绝不调用 `destroy()`。
 */
export function createMainWindowCloseHandler(
  options: Pick<WindowLifecycleOptions, "transport" | "hideWindow" | "onBeforeHide" | "onError"> = {},
): (event: WindowCloseRequestedEventLike) => Promise<WindowCloseAction> {
  const hideFn =
    options.hideWindow ??
    (async () => {
      const client = createIpcClient(options.transport);
      await client.root.hideMainWindow();
    });

  return async (event: WindowCloseRequestedEventLike): Promise<WindowCloseAction> => {
    event.preventDefault();
    try {
      if (options.onBeforeHide) {
        await options.onBeforeHide();
      }
      await hideFn();
    } catch (error) {
      options.onError?.(error);
    }
    return "hide-to-background";
  };
}

/**
 * 挂载主窗口关闭隐藏与焦点重检监听器。
 * 浏览器预览环境无 Tauri 运行时且未注入 mock 窗口时，安全降级为 no-op 并返回 `Disposable`。
 */
export async function attachMainWindowLifecycle(
  options: WindowLifecycleOptions = {},
): Promise<Disposable> {
  const store = new DisposableStore();
  let targetWindow = options.targetWindow ?? null;

  if (!targetWindow && isTauriRuntime()) {
    try {
      const { getCurrentWindow } = await import("@tauri-apps/api/window");
      targetWindow = getCurrentWindow() as unknown as TauriWindowLike;
    } catch (error) {
      options.onError?.(error);
      return store;
    }
  }

  if (!targetWindow) {
    return store;
  }

  const closeHandler = createMainWindowCloseHandler(options);
  const unlistenClose = await targetWindow.onCloseRequested(async (event) => {
    await closeHandler(event);
  });
  store.add(toDisposable(unlistenClose));

  if (options.onFocusRecheck && typeof targetWindow.onFocusChanged === "function") {
    const unlistenFocus = await targetWindow.onFocusChanged(async (event) => {
      if (!event.payload) {
        return;
      }
      try {
        await options.onFocusRecheck?.();
      } catch (error) {
        options.onError?.(error);
      }
    });
    store.add(toDisposable(unlistenFocus));
  }

  return store;
}

/**
 * `attachMainWindowLifecycle` 的标准装配别名，供 `app/` 引导层挂载关闭隐藏拦截。
 */
export const installCloseToBackgroundLifecycle = attachMainWindowLifecycle;

/**
 * 兼容 Phase 0-A 入口契约：在 `main.tsx` 尚未统一装配前保持可用。
 */
export function createWindowLifecyclePlaceholder(
  options: WindowLifecycleOptions = {},
): WindowLifecycleHooks {
  const hideFn =
    options.hideWindow ??
    (async () => {
      if (!isTauriRuntime() && !options.transport) {
        return;
      }
      const client = createIpcClient(options.transport);
      await client.root.hideMainWindow();
    });

  return {
    async onCloseRequested() {
      try {
        await options.onBeforeHide?.();
        await hideFn();
      } catch (error) {
        options.onError?.(error);
      }
      return "hide-to-background";
    },
    async onFocusRecheck() {
      try {
        await options.onFocusRecheck?.();
      } catch (error) {
        options.onError?.(error);
      }
    },
  };
}
