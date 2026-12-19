/**
 * features/mcp 对外导出桶。
 * 依赖边界：禁止跨 feature 导入其他 features/*。
 */

export {
  McpStore,
  buildConnectArgs,
  createDefaultMcpIpcPort,
  parseKeyValueLines,
  parseMcpUserConfig,
  serializeMcpUserConfig,
  validateMcpServerDraft,
  type McpConnectionState,
  type McpIpcPort,
  type McpServerConfig,
  type McpServerDraft,
  type McpServerEntry,
  type McpStoreState,
  type McpTransportType,
} from "./mcpStore";
export {
  describePinSnapshot,
  extractElicitationFields,
  formatMcpChangeLabels,
  hasAnyMcpChange,
  mergeMcpChanges,
  parseEnvironmentManifest,
  parsePendingElicitation,
  parseToolPinReview,
  type McpElicitationAction,
  type McpElicitationField,
  type McpEnvironmentEntry,
  type McpPendingElicitation,
  type McpToolPinEntry,
} from "./mcpLifecycle";
export { McpSettingsView, type McpSettingsViewProps } from "./McpSettingsView";
export {
  McpElicitationCard,
  McpEnvironmentManifestPanel,
  McpPendingAuthBanner,
  McpToolPinReviewBar,
  type McpElicitationCardProps,
  type McpEnvironmentManifestPanelProps,
  type McpPendingAuthBannerProps,
  type McpToolPinReviewBarProps,
} from "./McpLifecyclePanels";
