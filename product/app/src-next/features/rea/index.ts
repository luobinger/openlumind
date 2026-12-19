export {
  REA_COMPLIANCE_VERSION,
  REA_DEFAULT_PINNED_VERSION,
  REA_SKILL_NAME,
  REA_SKILL_TEMPLATE,
  createDefaultReaIpcPort,
  createReaStore,
  summarizeDoctorReport,
  type ReaCapsuleSummary,
  type ReaDoctorProviderSummary,
  type ReaDoctorSummary,
  type ReaIpcPort,
  type ReaStore,
  type ReaStoreState,
} from "./reaStore";

export {
  REA_SERVER_NAME,
  REA_TOOL_PREFIX,
  computeToolAutoApprove,
  createTurnToolSyncState,
  evaluateReaMcpApproval,
  shouldAutoApproveAnnotationGated,
  syncDiscoveredReaTools,
  type McpToolAnnotations,
  type ReaApprovalDecision,
  type ReaRiskLevel,
  type ReaRunToolSyncTarget,
  type ReaServerApprovalConfig,
  type ReaToolDefinition,
  type ReaToolSchemaEntry,
} from "./reaMcpBridge";

export {
  REA_PANEL_CONTRIBUTION,
  REA_SETTINGS_TAB_CONTRIBUTION,
  registerDefaultReaPlugin,
} from "./defaultReaPlugin";

// ReaPanel 由各入口按需动态加载；桶里静态重导出会把面板拉回首屏主包。
