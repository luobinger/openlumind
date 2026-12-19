/**
 * features/models 薄导出入口。
 */

export {
  STORED_IN_VAULT_PLACEHOLDER,
  type DiscoveredModelEntry,
  type GatewaySyncStatus,
  type ModelDefinition,
  type ModelDiscoveryResult,
  type ModelInput,
  type ModelProtocol,
  type ModelSource,
  type ModelStoreEventMap,
  type ModelStoreState,
  type ModelVaultPort,
  type PersistedModelRegistryCache,
  type PersistedModelSnapshot,
  type RemoteModelFetchOptions,
} from "./types";

export {
  DEFAULT_CONTEXT_WINDOW,
  MAX_CONTEXT_WINDOW,
  MIN_CONTEXT_WINDOW,
  MODEL_REGISTRY_STORAGE_KEY,
  ModelStore,
  buildCredentialRef,
  createIpcModelVaultPort,
  createMemoryModelVaultPort,
  createModelStore,
  isPlaceholderSecret,
  normalizeModelContextWindow,
  sanitizeModelForCache,
  type CreateModelStoreOptions,
  type SecurityDomainPort,
} from "./modelStore";

export {
  createModelDiscoveryPort,
  discoverAllModels,
  discoverLocalModels,
  extractModelsAndContexts,
  fetchRemoteModels,
  normalizeValidatedBaseUrl,
  parseContextTokens,
  sanitizeProxyString,
  type ModelDiscoveryPort,
} from "./modelDiscovery";

export {
  ModelDialog,
  ModelsSettingsView,
  type ModelDialogProps,
  type ModelsSettingsViewProps,
} from "./ModelDialog";

export {
  MODELS_SETTINGS_TAB_CONTRIBUTION,
  MODELS_SETTINGS_TAB_ID,
  registerDefaultModelsSettingsTab,
} from "./defaultModelsSettingsTab";

export {
  classifyGatewayError,
  deleteCustomModelFromGateway,
  discoverLocalModelsFromGateway,
  extractGatewayErrorDetail,
  fetchAccountMe,
  saveCustomModelToGateway,
  selectActiveModelInGateway,
  syncModelsFromGateway,
  type AccountMeProfile,
  type AccountMeResult,
  type DiscoverLocalGatewayResult,
  type SyncModelsResult,
} from "./modelApiSync";
