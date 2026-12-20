/**
 * Public entry point for the OpenLumind strongly-typed Rust IPC SDK (counts in manifest.generated.ts).
 * Dependency boundary: thin aggregate export over `./types`, `./manifest.generated`, `./transport`, `./invoke`, and `./domains`.
 */

import { createIpcDomains } from "./domains";
import { createInvoke, invokeCommand, type IpcInvoker } from "./invoke";
import {
  checkAppUpdate,
  createIpcChannel,
  createTauriIpcTransport,
  IpcError,
  isNotificationPermissionGranted,
  isTauriRuntime,
  listenTauriEvent,
  listenWindowFileDrop,
  openDesktopStore,
  openDirectoryDialog,
  openExternalUrl,
  openFileDialog,
  relaunchApp,
  requestNotificationPermission,
  sendNativeNotification,
  type AppUpdateCheckOptions,
  type AppUpdateDownloadEvent,
  type AppUpdateHandle,
  type DesktopStoreHandle,
  type DesktopStoreOptions,
  type DragDropPosition,
  type IpcTransport,
  type NativeNotificationOptions,
  type NotificationPermissionState,
  type OpenDirectoryDialogOptions,
  type OpenFileDialogFilter,
  type OpenFileDialogOptions,
  type WindowDragDropEvent,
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
  checkAppUpdate,
  createIpcChannel,
  createIpcDomains,
  createInvoke,
  createTauriIpcTransport,
  invokeCommand,
  IpcError,
  isNotificationPermissionGranted,
  isTauriRuntime,
  listenTauriEvent,
  listenWindowFileDrop,
  openDesktopStore,
  openDirectoryDialog,
  openExternalUrl,
  openFileDialog,
  relaunchApp,
  requestNotificationPermission,
  sendNativeNotification,
};
export type {
  AppUpdateCheckOptions,
  AppUpdateDownloadEvent,
  AppUpdateHandle,
  DesktopStoreHandle,
  DesktopStoreOptions,
  DragDropPosition,
  IpcInvoker,
  IpcTransport,
  NativeNotificationOptions,
  NotificationPermissionState,
  OpenDirectoryDialogOptions,
  OpenFileDialogFilter,
  OpenFileDialogOptions,
  WindowDragDropEvent,
};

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
