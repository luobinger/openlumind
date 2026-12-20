/**
 * 内置原生子 WKWebView 浏览器模块对外入口。
 * 依赖边界：严禁导入 `features/git` 或其他任何 `features/*`。
 */

export {
  BrowserExecutor,
  assertValidBrowserScope,
  createBrowserExecutor,
  createDefaultBrowserExecutorPort,
  resolveLinkOpenAction,
  type BrowserCookieOptions,
  type BrowserExecutorPort,
  type BrowserSessionScope,
  type LinkOpenAction,
  type LinkOpenDecision,
  type LinkOpenModifiers,
} from "./browserExecutor";

export {
  EmbeddedBrowserBoundsController,
  computePhysicalBounds,
  createBoundsController,
  createDefaultSyncBoundsPort,
  detectHostOverlayObscured,
  readDocumentUiZoom,
  type BoundsRect,
  type BoundsUpdateInput,
  type PhysicalBounds,
  type SyncBoundsPort,
} from "./boundsSync";

export { BROWSER_PANEL_CONTRIBUTION, registerDefaultBrowserPanel } from "./defaultBrowserPanel";

export {
  PREVIEW_BRIDGE_GLOBAL_FLAG,
  PREVIEW_BRIDGE_KEY,
  PREVIEW_BRIDGE_MAX_LOGS,
  PREVIEW_LAST_LOCAL_URL_KEY,
  PreviewBridgeHostController,
  createPreviewBridgeHostController,
  formatPickedElementContext,
  isLocalPreviewUrl,
  normalizePreviewUrl,
  parsePreviewBridgeMessage,
  readLastLocalPreviewUrl,
  redactPreviewLogText,
  rememberLastLocalPreviewUrl,
  sendPreviewBridgeCommand,
  type PreviewBridgeIncomingMessage,
  type PreviewBridgeMessageEventLike,
  type PreviewBridgeOutgoingCommand,
  type PreviewBridgeSnapshot,
  type PreviewBridgeTargetWindowLike,
  type PreviewLogEntry,
  type PreviewLogLevel,
  type PreviewPickedElement,
  type PreviewSourceLocation,
  type PreviewStorageLike,
} from "./previewBridge";
