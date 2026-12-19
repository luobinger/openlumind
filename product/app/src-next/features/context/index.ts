/**
 * Public entry point for `features/context`.
 * Thin re-export barrel: credential scanner, Wave3 context host, and auto-handoff/resume guards.
 */

export {
  detectSecretCategory,
  scanCredentialBeforePersist,
  type CredentialScanResult,
} from "./credentialScanner";

export {
  AUTO_HANDOFF_CAP_TOKENS,
  AUTO_HANDOFF_RATIO,
  AUTO_RESUME_WINDOW_MS,
  AutoResumeGuard,
  MAX_AUTO_RESUME_IN_24H,
  buildAutoHandoffPacket,
  canAutoHandoff,
  estimateHandoffTokens,
  handoffModelLimit,
  type AutoHandoffPacket,
  type AutoResumeDecision,
  type AutoResumeGuardOptions,
  type CanAutoHandoffParams,
  type HandoffConfigLike,
  type HandoffMessageLike,
  type HandoffSessionLike,
  type HandoffSnapshotLike,
} from "./autoHandoff";

export {
  MEMORY_SETTINGS_STORAGE_KEY,
  WAVE3_SETTINGS_STORAGE_KEY,
  createDefaultWave3HostDeps,
  readWave3SettingsSnapshot,
  type DefaultWave3HostDepsOptions,
  type Wave3StoredSettings,
} from "./defaultWave3Deps";

export { createContextToolExecutor } from "./contextTools";
export type {
  AdvisorStateLike,
  ContextToolCallLike,
  ContextToolExecutionContext,
  ContextToolExecutor,
  ContextToolExecutorDeps,
  ContextToolGateway,
  ContextToolHandlerContext,
  ContextToolInvoke,
  ContextToolResult,
} from "./contextToolTypes";

export {
  CONTEXT_TOOL_TYPES,
  canonicalContextToolType,
  canonicalizeModelToolCall,
  isContextToolType,
  normalizeAllowedTools,
  slugifySkillName,
  type CanonicalToolCall,
  type ContextToolType,
} from "./toolProtocol";

export { checkAdvisorPrecheck } from "./advisorTool";

export {
  Wave3ContextHost,
  contextHeaders,
  createWave3ContextHost,
  manualPersistenceAllowed,
  publicConfig,
  stripNonIntentText,
  type AutomaticFactoryDeps,
  type AutomaticRunner,
  type ContextLifecycleEvent,
  type Wave3ContextRequestResult,
  type Wave3HostDeps,
  type Wave3RunLike,
  type Wave3SessionLike,
  type Wave3ToolCall,
  type Wave3TurnSnapshot,
} from "./wave3Host";
