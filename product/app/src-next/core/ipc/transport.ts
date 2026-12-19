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
