/**
 * features/terminal 聚合导出入口。
 */

export {
  BoundedAnsiBuffer,
  createAnsiBatchQueue,
  stripAnsiToPlainText,
  utf8ByteLength,
  type AnsiBatchQueue,
  type AnsiBatchQueueOptions,
  type AnsiBufferOptions,
  type AnsiBufferStats,
} from "./ansiBuffer";

export {
  isTermtaskNotStarted,
  resolveTermtaskStatus,
  type TermtaskBadgeTone,
  type TermtaskStateKind,
  type TermtaskStatusInput,
  type TermtaskStatusView,
} from "./termtaskStatus";

export {
  createDefaultTerminalIpcPort,
  detectTauriDesktopRuntime,
  TerminalStore,
  type CreateTerminalSessionOptions,
  type TerminalIpcPort,
  type TerminalSessionSnapshot,
  type TerminalStoreOptions,
  type TerminalStoreSnapshot,
  type TermEventPayload,
} from "./terminalStore";

export {
  TERMINAL_PANEL_CONTRIBUTION,
  registerDefaultTerminalPanel,
} from "./defaultTerminalPanel";

export {
  TerminalPanel,
  type LoadedTerminalRuntime,
  type TerminalPanelProps,
  type TerminalRendererMode,
} from "./TerminalPanel";
