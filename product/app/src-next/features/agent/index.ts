/**
 * Agent feature public entry point (pure TypeScript, React-free).
 * Dependency boundary: thin aggregate export over `./termtaskState`, `./machineTool`, `./receipts`, `./evidenceLedger`, and `./toolLoop`.
 */

export {
  classifyTermtaskResult,
  isExecutionUnknown,
  isTermtaskStarting,
  normalizeTermtaskResult,
  type TermtaskClassification,
  type TermtaskClassificationKind,
  type TermtaskResultLike,
} from "./termtaskState";

export {
  MACHINE_ACTION_LABELS,
  MACHINE_PROBE_ACTIONS,
  isMachineReadOnlyProbeAction,
  routeMachineToolCall,
  type MachineProbeReply,
  type MachineToolCall,
  type MachineToolDeps,
  type MachineToolResult,
} from "./machineTool";

export {
  extractFirstActionableError,
  makeCancelledReceipt,
  makeDeniedReceipt,
  makeInvalidArgumentsReceipt,
  summarizeToolArgs,
  type ReceiptStatus,
  type ToolFailureInfo,
  type ToolReceipt,
} from "./receipts";

export {
  createEvidenceLedger,
  inspectReceipt,
  isCommand,
  isDocOnlyWrite,
  isReadOnlyQueryCall,
  isWriting,
  keepsEvidence,
  mutationTargets,
  workspaceMutationFor,
  type AgentToolCall,
  type ArtifactProbeFile,
  type ArtifactProbeReply,
  type CheckInspection,
  type CompletionGateResult,
  type EvidenceLedger,
  type EvidenceLedgerOptions,
  type LedgerTicket,
  type ReceiptLike,
  type TargetResolution,
  type TargetResolver,
  type VerdictResult,
} from "./evidenceLedger";

export {
  runToolLoop,
  formatToolLoopMessages,
  type ModelTurnOutput,
  type ModelTurnProvider,
  type ToolLoopCall,
  type ToolLoopDeps,
  type ToolLoopMessage,
  type ToolLoopResult,
  type ToolAuthorization,
} from "./toolLoop";

export {
  createDefaultDesktopToolIpcPorts,
  createDesktopToolDispatch,
  type CreateDesktopToolDispatchOptions,
  type DesktopToolIpcPorts,
  type SubagentSpawnRequest,
  type SubagentSpawnResult,
} from "./desktopToolDispatch";

export {
  normalizeArtifactProbeReply,
  type DesktopAgentRuntimeIpcPort,
  type DesktopArchiveIpcPort,
  type DesktopBrowserIpcPort,
  type DesktopCompatIpcPort,
  type DesktopExtraFilesIpcPort,
  type DesktopMcpIpcPort,
  type DesktopTabularIpcPort,
  type DesktopTerminalIpcPort,
} from "./desktopToolExtraHandlers";

export {
  createSubagentRunner,
  createGatewaySubagentModelProvider,
  type SubagentModelProvider,
  type SubagentModelProviderInput,
  type SubagentProgressEvent,
  type SubagentProgressStage,
  type SubagentRunner,
  type SubagentRunnerOptions,
  type SubagentRunnerStats,
  type SubagentRunRequest,
  type SubagentRunResult,
} from "./subagentRuntime";
