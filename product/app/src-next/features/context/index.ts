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
  type DefaultWave3HostDepsOptions,
  type Wave3StoredSettings,
} from "./defaultWave3Deps";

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
