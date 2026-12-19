/**
 * Desktop OS notification controller (React-free, fully dependency-injected).
 * Supports enable toggle, unfocused-only gating, automatic permission checks,
 * native `@tauri-apps/plugin-notification` delivery via `core/ipc`, and Web Notification fallback.
 */

import {
  isNotificationPermissionGranted,
  isTauriRuntime,
  requestNotificationPermission,
  sendNativeNotification,
  type NativeNotificationOptions,
  type NotificationPermissionState,
} from "../ipc";

export type DesktopNotificationKind = "task-complete" | "approval-required" | "info";

export interface DesktopNotificationPayload extends NativeNotificationOptions {
  readonly kind?: DesktopNotificationKind;
}

export type DesktopNotificationChannel = "native" | "web" | "none";

export type DesktopNotificationSkipReason =
  | "disabled"
  | "window-focused"
  | "permission-denied"
  | "unavailable"
  | "error";

export interface DesktopNotificationResult {
  readonly sent: boolean;
  readonly channel: DesktopNotificationChannel;
  readonly reason?: DesktopNotificationSkipReason;
  readonly error?: unknown;
}

export interface NativeNotificationPort {
  isPermissionGranted(): Promise<boolean>;
  requestPermission(): Promise<NotificationPermissionState>;
  sendNotification(options: NativeNotificationOptions): Promise<boolean>;
}

export interface WebNotificationInstanceLike {
  close?(): void;
}

export interface WebNotificationConstructorLike {
  readonly permission: NotificationPermissionState;
  requestPermission?(): Promise<NotificationPermissionState>;
  new (title: string, options?: { body?: string; silent?: boolean }): WebNotificationInstanceLike;
}

export interface DesktopNotificationControllerOptions {
  readonly enabled?: boolean;
  readonly onlyWhenUnfocused?: boolean;
  readonly autoRequestPermission?: boolean;
  readonly fallbackToWeb?: boolean;
  readonly isWindowFocused?: () => boolean;
  readonly isNativeAvailable?: () => boolean;
  readonly native?: NativeNotificationPort;
  readonly webNotification?: WebNotificationConstructorLike | null;
  readonly onNotify?: (
    result: DesktopNotificationResult,
    payload: DesktopNotificationPayload
  ) => void;
}

function defaultIsWindowFocused(): boolean {
  const scope = globalThis as {
    document?: { hasFocus?: () => boolean; visibilityState?: string };
  };
  const doc = scope.document;
  if (!doc) {
    return false;
  }
  const visible = doc.visibilityState !== "hidden";
  const focused = typeof doc.hasFocus === "function" ? doc.hasFocus() : false;
  return visible && focused;
}

function resolveDefaultWebNotification(): WebNotificationConstructorLike | null {
  const scope = globalThis as { Notification?: unknown };
  if (typeof scope.Notification === "function") {
    return scope.Notification as unknown as WebNotificationConstructorLike;
  }
  return null;
}

function normalizeWebPermission(value: unknown): NotificationPermissionState {
  if (value === "granted" || value === "denied" || value === "default") {
    return value;
  }
  return "denied";
}

export interface DesktopNotificationController {
  dispose(): void;
  isEnabled(): boolean;
  setEnabled(enabled: boolean): void;
  isOnlyWhenUnfocused(): boolean;
  setOnlyWhenUnfocused(value: boolean): void;
  ensurePermission(): Promise<NotificationPermissionState>;
  notify(payload: DesktopNotificationPayload): Promise<DesktopNotificationResult>;
  notifyTaskComplete(title: string, body?: string): Promise<DesktopNotificationResult>;
  notifyApprovalRequired(title: string, body?: string): Promise<DesktopNotificationResult>;
}

const DEFAULT_NATIVE_PORT: NativeNotificationPort = {
  isPermissionGranted: isNotificationPermissionGranted,
  requestPermission: requestNotificationPermission,
  sendNotification: sendNativeNotification,
};

export function createDesktopNotificationController(
  options: DesktopNotificationControllerOptions = {}
): DesktopNotificationController {
  let disposed = false;
  let enabled = options.enabled ?? true;
  let onlyWhenUnfocused = options.onlyWhenUnfocused ?? true;
  const autoRequestPermission = options.autoRequestPermission ?? true;
  const fallbackToWeb = options.fallbackToWeb ?? true;
  const isWindowFocused = options.isWindowFocused ?? defaultIsWindowFocused;
  const isNativeAvailable = options.isNativeAvailable ?? (() => isTauriRuntime());
  const nativePort = options.native ?? DEFAULT_NATIVE_PORT;
  const resolveWeb = (): WebNotificationConstructorLike | null =>
    options.webNotification !== undefined
      ? options.webNotification
      : resolveDefaultWebNotification();

  const emit = (
    result: DesktopNotificationResult,
    payload: DesktopNotificationPayload
  ): DesktopNotificationResult => {
    options.onNotify?.(result, payload);
    return result;
  };

  async function ensureNativePermission(): Promise<NotificationPermissionState> {
    if (await nativePort.isPermissionGranted()) {
      return "granted";
    }
    if (!autoRequestPermission) {
      return "denied";
    }
    return normalizeWebPermission(await nativePort.requestPermission());
  }

  async function ensureWebPermission(
    webCtor: WebNotificationConstructorLike
  ): Promise<NotificationPermissionState> {
    const current = normalizeWebPermission(webCtor.permission);
    if (current === "granted" || current === "denied") {
      return current;
    }
    if (!autoRequestPermission || typeof webCtor.requestPermission !== "function") {
      return "default";
    }
    return normalizeWebPermission(await webCtor.requestPermission());
  }

  async function ensurePermission(): Promise<NotificationPermissionState> {
    if (isNativeAvailable()) {
      try {
        const nativeState = await ensureNativePermission();
        if (nativeState === "granted") {
          return "granted";
        }
        if (!fallbackToWeb) {
          return nativeState;
        }
      } catch {
        if (!fallbackToWeb) {
          return "denied";
        }
      }
    }

    const webCtor = resolveWeb();
    if (!webCtor) {
      return "denied";
    }
    try {
      return await ensureWebPermission(webCtor);
    } catch {
      return "denied";
    }
  }

  async function notify(
    payload: DesktopNotificationPayload
  ): Promise<DesktopNotificationResult> {
    if (!enabled || disposed) {
      return emit({ sent: false, channel: "none", reason: "disabled" }, payload);
    }

    if (onlyWhenUnfocused && isWindowFocused()) {
      return emit({ sent: false, channel: "none", reason: "window-focused" }, payload);
    }

    let nativeDenied = false;
    let nativeError: unknown = null;
    let hadNativeError = false;

    if (isNativeAvailable()) {
      try {
        const perm = await ensureNativePermission();
        if (perm === "granted") {
          if (!enabled || disposed) return emit({ sent: false, channel: "none", reason: "disabled" }, payload);
          if (onlyWhenUnfocused && isWindowFocused()) {
            return emit({ sent: false, channel: "none", reason: "window-focused" }, payload);
          }
          const sent = await nativePort.sendNotification({
            title: payload.title,
            body: payload.body,
            id: payload.id,
            sound: payload.sound,
            silent: payload.silent,
            extra: payload.extra,
          });
          if (sent) {
            return emit({ sent: true, channel: "native" }, payload);
          }
          hadNativeError = true;
        } else {
          nativeDenied = true;
        }
      } catch (error) {
        hadNativeError = true;
        nativeError = error;
      }
    }

    if (fallbackToWeb) {
      const webCtor = resolveWeb();
      if (webCtor) {
        try {
          const webPerm = await ensureWebPermission(webCtor);
          if (webPerm === "granted") {
            if (!enabled || disposed) return emit({ sent: false, channel: "none", reason: "disabled" }, payload);
            if (onlyWhenUnfocused && isWindowFocused()) {
              return emit({ sent: false, channel: "none", reason: "window-focused" }, payload);
            }
            new webCtor(payload.title, {
              body: payload.body,
              silent: payload.silent,
            });
            return emit({ sent: true, channel: "web" }, payload);
          }
          return emit(
            { sent: false, channel: "none", reason: "permission-denied" },
            payload
          );
        } catch (error) {
          return emit(
            { sent: false, channel: "none", reason: "error", error },
            payload
          );
        }
      }
    }

    if (nativeDenied) {
      return emit(
        { sent: false, channel: "none", reason: "permission-denied" },
        payload
      );
    }

    if (hadNativeError) {
      return emit(
        { sent: false, channel: "none", reason: "error", error: nativeError },
        payload
      );
    }

    return emit({ sent: false, channel: "none", reason: "unavailable" }, payload);
  }

  return {
    dispose() { disposed = true; },
    isEnabled: () => enabled && !disposed,
    setEnabled(next: boolean) {
      enabled = Boolean(next);
    },
    isOnlyWhenUnfocused: () => onlyWhenUnfocused,
    setOnlyWhenUnfocused(next: boolean) {
      onlyWhenUnfocused = Boolean(next);
    },
    ensurePermission,
    notify,
    notifyTaskComplete(title: string, body?: string) {
      return notify({ kind: "task-complete", title, body });
    },
    notifyApprovalRequired(title: string, body?: string) {
      return notify({ kind: "approval-required", title, body });
    },
  };
}
