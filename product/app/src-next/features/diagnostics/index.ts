/**
 * features/diagnostics 聚合导出入口。
 */

export {
  DEFAULT_LOG_LINES,
  DEFAULT_LOG_MAX_BYTES,
  DEFAULT_PROBE_PORTS,
  DiagnosticsStore,
  MAX_LOG_LINES,
  MIN_LOG_LINES,
  clampLogLines,
  createDefaultDiagnosticsIpcPort,
  createDiagnosticsStore,
  evaluateCryptoSeverity,
  type CheckSeverity,
  type CommandStatusDiagState,
  type CryptoHealthState,
  type DiagnosticsIpcPort,
  type DiagnosticsStoreOptions,
  type DiagnosticsStoreState,
  type ErrorsDiagState,
  type LogTailState,
  type MacOsPermissionDetail,
  type PermissionsDiagState,
  type PortProbeResult,
  type RunDiagnosticsOptions,
} from "./diagnosticsStore";
export { DiagnosticsView, type DiagnosticsViewProps } from "./DiagnosticsView";
