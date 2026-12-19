/**
 * Public entry point for the OpenLumind strongly-typed Rust IPC SDK (556 commands / 77 modules).
 * Dependency boundary: thin aggregate export over `./types`, `./manifest.generated`, `./transport`, `./invoke`, and `./domains`.
 */

import { createIpcDomains } from "./domains";
import { createInvoke, invokeCommand, type IpcInvoker } from "./invoke";
import {
  createIpcChannel,
  createTauriIpcTransport,
  IpcError,
  listenTauriEvent,
  openDirectoryDialog,
  type IpcTransport,
  type OpenDirectoryDialogOptions,
} from "./transport";

export function createIpcClient(transport?: IpcTransport) {
  const invoke = createInvoke(transport);
  return {
    invoke,
    ...createIpcDomains(invoke),
  } as const;
}

export const ipc = createIpcClient();

export {
  createIpcChannel,
  createIpcDomains,
  createInvoke,
  createTauriIpcTransport,
  invokeCommand,
  IpcError,
  listenTauriEvent,
  openDirectoryDialog,
};
export type { IpcInvoker, IpcTransport, OpenDirectoryDialogOptions };

export {
  IPC_COMMAND_COUNT,
  IPC_COMMAND_SPECS,
  IPC_MODULE_COUNT,
  type IpcCommandArgs,
  type IpcCommandArgsMap,
  type IpcCommandName,
  type IpcCommandResult,
  type IpcCommandResultMap,
} from "./manifest.generated";

export type * from "./types";
