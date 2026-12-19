/**
 * features/debug 对外聚合导出入口。
 */

export {
  createDebugStore,
  detectDebugDesktopRuntime,
  inferAdapterForFile,
  KNOWN_DEBUG_ADAPTER_IDS,
  splitCommandArgs,
  type CreateDebugStoreOptions,
  type DebugIpcPort,
  type DebugLogEntry,
  type DebugLogLevel,
  type DebugSessionMeta,
  type DebugSessionStatus,
  type DebugStore,
  type DebugStoreSnapshot,
  type StartDebugSessionInput,
} from "./debugStore";

export { DebugPanel, type DebugPanelProps } from "./DebugPanel";
