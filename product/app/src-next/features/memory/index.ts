/**
 * features/memory 聚合导出入口。
 */

export { scanMemoryCredential } from "./credentialGuard";
export {
  GLOBAL_MEMORY_INDEX_ID,
  MAX_MEMORY_BYTES,
  MAX_RULES_BYTES,
  MemoryStore,
  PROJECT_RULE_CANDIDATES,
  createDefaultMemoryIpcPort,
  createUnavailableMemoryIpcPort,
  createMemoryStore,
  validateMemoryFilename,
} from "./memoryStore";
export { MemoryRulesView, type MemoryRulesViewProps } from "./MemoryRulesView";
export type {
  CreateMemoryInput,
  MemoryCredentialScanResult,
  MemoryEntry,
  MemoryIpcPort,
  MemoryRulesTab,
  MemoryScope,
  MemoryScopeFilter,
  MemoryStoreOptions,
  MemoryStoreState,
  RuleDocument,
  RuleScope,
  UserRuleKind,
} from "./types";
