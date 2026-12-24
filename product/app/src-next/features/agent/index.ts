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
  classifyCheckCommand,
  createEvidenceLedger,
  inspectReceipt,
  isCommand,
  isDocOnlyWrite,
  isReadOnlyQueryCall,
  isWriting,
  keepsEvidence,
  mutationTargets,
  splitCd,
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
  extractRequiredChecks,
  type RequiredCheckSpec,
} from "./requiredChecks";

export {
  createTurnApprovalDenialGuard,
  normalizeTargetKey,
  type ApprovalDenialCheckResult,
  type TurnApprovalDenialGuard,
  type TurnApprovalDenialGuardOptions,
} from "./approvalDenialGuard";

export {
  runToolLoop,
  formatToolLoopMessages,
  type ModelTurnOutput,
  type ModelTurnProvider,
  type ToolApprovalPreparation,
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
  type TestFlowToolHandlerRequest,
  type TestFlowToolHandlerResult,
  type WorkflowToolHandlerRequest,
  type WorkflowToolHandlerResult,
} from "./desktopToolDispatch";

export {
  advertisedStaticToolNames,
  buildDynamicMcpTools,
  buildToolContractReport,
  buildToolRequestPlan,
  checkToolCapability,
  mcpPublicToolName,
  resolveDynamicMcpCall,
  MISSING_TOOL_GAP,
  WIRED_TOOL_CONTRACTS,
  type DynamicMcpSourceServer,
  type DynamicMcpSourceTool,
  type DynamicMcpToolSpec,
  type ToolCapabilityContext,
  type ToolCapabilityDecision,
  type ToolContractEntry,
  type ToolContractReport,
  type ToolContractReportRow,
  type ToolContractStatus,
  type ToolRequestOptions,
  type ToolRequestPlan,
} from "./toolContract";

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
  type DesktopChecklistIpcPort,
  type DesktopChecklistStepLike,
  type DesktopChecklistWriteLike,
  type DesktopFsIpcPort,
  type DesktopGitIpcPort,
  type DesktopLspIpcPort,
  type DesktopLspQueryArgs,
  type DesktopMcpServerConfigPort,
} from "./priorityToolHandlers";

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

export {
  AGENT_TASK_STORAGE_PREFIX,
  AGENT_TASK_STATUSES,
  AGENT_TASK_STORAGE_VERSION,
  AgentTaskStoreError,
  agentTaskScopeKey,
  createAgentTaskRepository,
  createDefaultAgentTaskStoragePort,
  createStorageAgentTaskPort,
  validateAgentTaskArgs,
  type AgentTaskArgsValidation,
  type AgentTaskErrorCode,
  type AgentTaskPatch,
  type AgentTaskRecord,
  type AgentTaskRepository,
  type AgentTaskStatus,
  type AgentTaskStoragePort,
} from "./agentTaskStore";

export { handleAgentTaskTool, type DesktopAgentTaskPort } from "./taskToolHandlers";

export {
  ASK_USER_TOOL_NAME,
  ASK_USER_MIN_QUESTIONS,
  ASK_USER_MAX_QUESTIONS,
  ASK_USER_MIN_OPTIONS,
  ASK_USER_MAX_OPTIONS,
  parseAskUserArgs,
  buildAskUserAnswers,
  formatAskUserAnswerContent,
  formatAskUserCancelMessage,
  type AskUserAnswer,
  type AskUserInteractionOutcome,
  type AskUserInteractionRequest,
  type AskUserOption,
  type AskUserParseErrorCode,
  type AskUserParseResult,
  type AskUserQuestion,
} from "./askUserTool";

export { AGENT_TASK_TOOL_NAMES, AGENT_TASK_READ_TOOL_NAMES } from "./toolClassification";

export {
  KNOWLEDGE_SEARCH_DEFAULT_TOP_K,
  KNOWLEDGE_SEARCH_MAX_TOP_K,
  KNOWLEDGE_SEARCH_TIMEOUT_MS,
  formatKnowledgeSearchContent,
  handleKnowledgeSearchTool,
  parseKnowledgeSearchResponse,
  validateKnowledgeSearchArgs,
  type KnowledgeSearchArgs,
  type KnowledgeSearchArgsValidation,
  type KnowledgeSearchClient,
  type KnowledgeSearchHit,
  type KnowledgeSearchParseResult,
  type KnowledgeSearchToolHelpers,
  type KnowledgeSearchToolOptions,
} from "./knowledgeSearchTool";
