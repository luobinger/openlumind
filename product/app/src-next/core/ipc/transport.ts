/**
 * Tauri IPC transport adapter, dependency-injection interface, and structured `IpcError`.
 * Dependency boundary: this is the ONLY module in `core/ipc` that imports `@tauri-apps/api/core`.
 */

import { Channel, invoke as tauriInvoke } from "@tauri-apps/api/core";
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
