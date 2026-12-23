/**
 * Public entry point for `core/desktop` native desktop ecosystem adapters.
 * Dependency boundary: pure TypeScript (React-free); delegates all `@tauri-apps/*` access to `core/ipc`.
 */

export {
  createDesktopNotificationIssueReporter,
  createDesktopNotificationController,
  describeDesktopNotificationIssue,
  type DesktopNotificationChannel,
  type DesktopNotificationController,
  type DesktopNotificationControllerOptions,
  type DesktopNotificationIssueHandler,
  type DesktopNotificationKind,
  type DesktopNotificationPayload,
  type DesktopNotificationResult,
  type DesktopNotificationSkipReason,
  type NativeNotificationPort,
  type WebNotificationConstructorLike,
  type WebNotificationInstanceLike,
} from "./notifications";

export {
  classifyDroppedPath,
  classifyDroppedPaths,
  createWindowFileDropController,
  isAttachmentExtension,
  isImageExtension,
  normalizeDroppedPath,
  type ClassifiedFileDrop,
  type ClassifyDroppedPathOptions,
  type DroppedPathCategory,
  type WindowFileDropController,
  type WindowFileDropControllerOptions,
  type WindowFileDropState,
} from "./fileDrop";

export {
  createDesktopPreferencesStore,
  DEFAULT_DESKTOP_STORAGE_PREFIX,
  DEFAULT_DESKTOP_STORE_PATH,
  type DesktopPreferencesStore,
  type DesktopPreferencesStoreOptions,
  type DesktopStoreBackend,
} from "./desktopStore";

export {
  createDesktopUpdater,
  DEFAULT_APP_VERSION,
  DEFAULT_UPDATER_ENDPOINTS,
  UPDATER_DISABLED_NON_DESKTOP_MESSAGE,
  UPDATER_DISABLED_NO_ENDPOINT_MESSAGE,
  type DesktopUpdater,
  type DesktopUpdaterOptions,
  type UpdaterProgress,
  type UpdaterState,
  type UpdaterStatus,
  type UpdaterUpdateInfo,
} from "./updater";
