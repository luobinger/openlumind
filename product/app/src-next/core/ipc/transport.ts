/**
 * Tauri IPC transport adapter, dependency-injection interface, and structured `IpcError`.
 * Dependency boundary: this is the ONLY module in `core/ipc` that imports `@tauri-apps/*`.
 */

import { Channel, invoke as tauriInvoke } from "@tauri-apps/api/core";
import { listen as tauriListen } from "@tauri-apps/api/event";
import { open as tauriOpenDialog } from "@tauri-apps/plugin-dialog";
import type { IpcChannel } from "./types";

export interface IpcTransport {
  invoke<TResult = unknown>(
    command: string,
    args?: Record<string, unknown>
  ): Promise<TResult>;
}

export class IpcError extends Error {
  readonly command: string;
  override readonly cause?: unknown;

  constructor(command: string, message: string, cause?: unknown) {
    super(`[IPC:${command}] ${message}`);
    this.name = "IpcError";
    this.command = command;
    this.cause = cause;
  }
}

export function createTauriIpcTransport(): IpcTransport {
  return {
    invoke<TResult = unknown>(
      command: string,
      args?: Record<string, unknown>
    ): Promise<TResult> {
      return tauriInvoke<TResult>(command, args);
    },
  };
}

export function createIpcChannel<T>(
  onmessage: (response: T) => void
): IpcChannel<T> {
  const channel = new Channel<T>();
  channel.onmessage = onmessage;
  return channel;
}

export interface OpenDirectoryDialogOptions {
  readonly title?: string;
  readonly defaultPath?: string;
}

export interface OpenFileDialogFilter {
  readonly name: string;
  readonly extensions: string[];
}

export interface OpenFileDialogOptions {
  readonly title?: string;
  readonly defaultPath?: string;
  readonly filters?: OpenFileDialogFilter[];
}

/**
 * Opens a native Tauri directory picker dialog and returns the selected directory path, or null if cancelled.
 */
export async function openDirectoryDialog(
  options?: OpenDirectoryDialogOptions
): Promise<string | null> {
  const selected = await tauriOpenDialog({
    directory: true,
    multiple: false,
    title: options?.title,
    defaultPath: options?.defaultPath,
  });
  if (typeof selected === "string") {
    return selected;
  }
  if (Array.isArray(selected)) {
    return typeof selected[0] === "string" ? selected[0] : null;
  }
  return null;
}

/**
 * Opens a native Tauri file picker dialog and returns the selected file path, or null if cancelled.
 */
export async function openFileDialog(
  options?: OpenFileDialogOptions
): Promise<string | null> {
  const selected = await tauriOpenDialog({
    directory: false,
    multiple: false,
    title: options?.title,
    defaultPath: options?.defaultPath,
    filters: options?.filters,
  });
  if (typeof selected === "string") {
    return selected;
  }
  if (Array.isArray(selected)) {
    return typeof selected[0] === "string" ? selected[0] : null;
  }
  return null;
}

/**
 * Subscribes to a Tauri backend event and returns an async unlisten function.
 */
export async function listenTauriEvent<T>(
  eventName: string,
  handler: (payload: T) => void
): Promise<() => void> {
  const unlisten = await tauriListen<T>(eventName, (event) => {
    handler(event.payload);
  });
  return unlisten;
}

const NOOP_UNLISTEN = (): void => {};

/**
 * Checks whether the current host environment exposes a Tauri desktop WebView runtime.
 */
export function isTauriRuntime(scope: unknown = globalThis): boolean {
  if (!scope || typeof scope !== "object") {
    return false;
  }
  const candidate = scope as { __TAURI_INTERNALS__?: unknown; __TAURI__?: unknown };
  return Boolean(candidate.__TAURI_INTERNALS__ || candidate.__TAURI__);
}

export type NotificationPermissionState = "granted" | "denied" | "default";

export interface NativeNotificationOptions {
  readonly title: string;
  readonly body?: string;
  readonly id?: number;
  readonly sound?: string;
  readonly silent?: boolean;
  readonly extra?: Record<string, unknown>;
}

function normalizePermissionState(value: unknown): NotificationPermissionState {
  if (value === "granted" || value === "denied" || value === "default") {
    return value;
  }
  return "denied";
}

/**
 * Checks whether native OS notification permission is currently granted.
 * Degrades to `false` outside Tauri or on plugin errors.
 */
export async function isNotificationPermissionGranted(): Promise<boolean> {
  if (!isTauriRuntime()) {
    return false;
  }
  try {
    const { isPermissionGranted } = await import("@tauri-apps/plugin-notification");
    return Boolean(await isPermissionGranted());
  } catch {
    return false;
  }
}

/**
 * Requests native OS notification permission.
 * Degrades to `"denied"` outside Tauri or on plugin errors.
 */
export async function requestNotificationPermission(): Promise<NotificationPermissionState> {
  if (!isTauriRuntime()) {
    return "denied";
  }
  try {
    const { requestPermission } = await import("@tauri-apps/plugin-notification");
    return normalizePermissionState(await requestPermission());
  } catch {
    return "denied";
  }
}

/**
 * Sends a native OS notification via `@tauri-apps/plugin-notification`.
 * Degrades to `false` outside Tauri or on plugin errors.
 */
export async function sendNativeNotification(
  options: NativeNotificationOptions
): Promise<boolean> {
  if (!isTauriRuntime()) {
    return false;
  }
  try {
    const { sendNotification } = await import("@tauri-apps/plugin-notification");
    sendNotification({
      title: options.title,
      body: options.body,
      id: options.id,
      sound: options.sound,
      silent: options.silent,
      extra: options.extra,
    });
    return true;
  } catch {
    return false;
  }
}

export interface DesktopStoreOptions {
  readonly defaults?: Record<string, unknown>;
  readonly autoSave?: boolean | number;
  readonly createNew?: boolean;
  readonly overrideDefaults?: boolean;
}

export interface DesktopStoreHandle {
  get<T = unknown>(key: string): Promise<T | undefined>;
  set(key: string, value: unknown): Promise<void>;
  has(key: string): Promise<boolean>;
  delete(key: string): Promise<boolean>;
  clear(): Promise<void>;
  keys(): Promise<string[]>;
  save(): Promise<void>;
  close?(): Promise<void>;
}

/**
 * Opens a persistent desktop key-value store backed by `@tauri-apps/plugin-store`.
 * Returns `null` outside Tauri. The preference adapter reports load failures and provides fallback storage.
 */
export async function openDesktopStore(
  path: string,
  options?: DesktopStoreOptions
): Promise<DesktopStoreHandle | null> {
  if (!isTauriRuntime()) {
    return null;
  }
  const { load } = await import("@tauri-apps/plugin-store");
  const store = await load(path, options);
  return {
    get: <T = unknown>(key: string) => store.get<T>(key),
    set: (key: string, value: unknown) => store.set(key, value),
    has: (key: string) => store.has(key),
    delete: (key: string) => store.delete(key),
    clear: () => store.clear(),
    keys: () => store.keys(),
    save: () => store.save(),
    close: () => store.close(),
  };
}

export interface AppUpdateCheckOptions {
  readonly headers?: HeadersInit;
  readonly timeout?: number;
  readonly proxy?: string;
  readonly target?: string;
  readonly allowDowngrades?: boolean;
}

export type AppUpdateDownloadEvent =
  | { readonly event: "Started"; readonly data: { readonly contentLength?: number } }
  | { readonly event: "Progress"; readonly data: { readonly chunkLength: number } }
  | { readonly event: "Finished" };

export interface AppUpdateHandle {
  readonly currentVersion: string;
  readonly version: string;
  readonly date?: string;
  readonly body?: string;
  readonly rawJson: Record<string, unknown>;
  download(onEvent?: (progress: AppUpdateDownloadEvent) => void): Promise<void>;
  install(): Promise<void>;
  downloadAndInstall(onEvent?: (progress: AppUpdateDownloadEvent) => void): Promise<void>;
  close(): Promise<void>;
}

/**
 * Checks for desktop app updates via `@tauri-apps/plugin-updater`.
 * Returns `null` outside Tauri or when no update is available.
 * Plugin / network errors propagate so callers can distinguish `error` from `up-to-date`.
 */
export async function checkAppUpdate(
  options?: AppUpdateCheckOptions
): Promise<AppUpdateHandle | null> {
  if (!isTauriRuntime()) {
    return null;
  }
  const { check } = await import("@tauri-apps/plugin-updater");
  const update = await check(options);
  if (!update) {
    return null;
  }
  return {
    currentVersion: update.currentVersion,
    version: update.version,
    date: update.date,
    body: update.body,
    rawJson: update.rawJson,
    download: (onEvent) => update.download(onEvent),
    install: () => update.install(),
    downloadAndInstall: (onEvent) => update.downloadAndInstall(onEvent),
    close: () => update.close(),
  };
}

/**
 * Relaunches the desktop application via `@tauri-apps/plugin-process`.
 * Degrades to `false` outside Tauri or if relaunch fails.
 */
export async function relaunchApp(): Promise<boolean> {
  if (!isTauriRuntime()) {
    return false;
  }
  try {
    const { relaunch } = await import("@tauri-apps/plugin-process");
    await relaunch();
    return true;
  } catch {
    return false;
  }
}

export interface DragDropPosition {
  readonly x: number;
  readonly y: number;
}

export type WindowDragDropEvent =
  | { readonly type: "enter"; readonly paths: readonly string[]; readonly position: DragDropPosition }
  | { readonly type: "over"; readonly position: DragDropPosition }
  | { readonly type: "drop"; readonly paths: readonly string[]; readonly position: DragDropPosition }
  | { readonly type: "leave" };

/**
 * Subscribes to native file drag-and-drop events on the current WebView window.
 * Outside Tauri this is a noop. Native registration errors reach the UI.
 */
export async function listenWindowFileDrop(
  handler: (event: WindowDragDropEvent) => void
): Promise<() => void> {
  if (!isTauriRuntime()) {
    return NOOP_UNLISTEN;
  }
  const { getCurrentWebviewWindow } = await import("@tauri-apps/api/webviewWindow");
  const win = getCurrentWebviewWindow();
  const unlisten = await win.onDragDropEvent((event) => {
    const payload = event.payload;
    if (payload.type === "enter") {
      handler({
        type: "enter",
        paths: [...payload.paths],
        position: { x: payload.position.x, y: payload.position.y },
      });
    } else if (payload.type === "over") {
      handler({
        type: "over",
        position: { x: payload.position.x, y: payload.position.y },
      });
    } else if (payload.type === "drop") {
      handler({
        type: "drop",
        paths: [...payload.paths],
        position: { x: payload.position.x, y: payload.position.y },
      });
    } else {
      handler({ type: "leave" });
    }
  });
  return unlisten;
}

const ALLOWED_EXTERNAL_PROTOCOLS = new Set(["http:", "https:", "mailto:"]);

/**
 * Opens an external URL (`http:`, `https:`, or `mailto:`) via `@tauri-apps/plugin-opener`.
 * Degrades to `false` outside Tauri, for invalid/unsafe URLs, or on plugin errors.
 */
export async function openExternalUrl(
  url: string,
  openWith?: string
): Promise<boolean> {
  if (!isTauriRuntime()) {
    return false;
  }
  const trimmed = url.trim();
  if (!trimmed) {
    return false;
  }
  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    return false;
  }
  if (!ALLOWED_EXTERNAL_PROTOCOLS.has(parsed.protocol)) {
    return false;
  }
  try {
    const { openUrl } = await import("@tauri-apps/plugin-opener");
    await openUrl(parsed.toString(), openWith);
    return true;
  } catch {
    return false;
  }
}
