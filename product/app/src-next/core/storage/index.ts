/**
 * core/storage 兼容层聚合导出。
 * 依赖边界：属于 core 层，不依赖 features / app / workers。
 */

export {
  FOLLOW_SYSTEM_THEME_KEY,
  LEGACY_STORAGE_KEYS,
  READING_PREFERENCES_KEY,
  SETTINGS_GROUPS_KEY,
  SETTINGS_NAV_COLLAPSED_KEY,
  SIDEBAR_TIME_COLLAPSED_KEY,
  UI_THEME_KEY,
  UI_ZOOM_KEY,
} from "./legacyKeys";

export {
  MemoryStorage,
  StorageAdapter,
  createStorageAdapter,
  readJson,
  readString,
  readStringArray,
  readStringMap,
  removeKey,
  resolveBrowserStorage,
  writeJson,
  writeString,
  type StorageFailureReason,
  type StorageLike,
  type StorageWriteResult,
} from "./safeStorage";

export {
  PROJECT_STATE_DIR,
  USER_STATE_DIR,
  normalizePosixPath,
  npmInstallPrefix,
  settingsRelativePath,
  userAgentsDir,
  userCredentialsPath,
  userPluginsDir,
  userSkillsDir,
  userStateRoot,
  userStateSubpath,
  type SettingsScope,
} from "./userPaths";

export {
  SnapshotManager,
  compactFileHistory,
  compactMessageForSnapshot,
  compactSessionForSnapshot,
  minPendingTranscriptSeq,
  prepareSnapshotForSave,
  slimStreamDraftPayload,
  type SaveCheckpointOptions,
  type SaveResult,
  type SaveSnapshotOptions,
  type SnapshotFileHistoryEntry,
  type SnapshotMemoryLike,
  type SnapshotMessageLike,
  type SnapshotPayloadLike,
  type SnapshotSessionLike,
  type SnapshotStoragePort,
  type SnapshotTier,
  type StreamDraftSlimOptions,
  type TranscriptPendingOp,
} from "./snapshotManager";
