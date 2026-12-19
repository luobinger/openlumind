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
export { McpSettingsView, type McpSettingsViewProps } from "./McpSettingsView";
