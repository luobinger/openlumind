/**
 * Editor feature 对外聚合出口（不含 EditorPanel 静态重导出，保持 Monaco 懒加载分块隔离）。
 */

export {
  computeSha256Hex,
  createEditorStore,
  inferLanguageFromPath,
  normalizeEditorPath,
  type CreateEditorStoreOptions,
  type EditorConflictInfo,
  type EditorFilePort,
  type EditorRevealTarget,
  type EditorStore,
  type EditorStoreSnapshot,
  type EditorTabState,
  type OpenFileOptions,
  type SaveTabOptions,
  type SaveTabResult,
} from "./editorStore";

export {
  createDefaultLspSessionPort,
  createLspClient,
  diagnosticSeverityToMonacoNumber,
  diagnosticsToMonacoMarkers,
  mapLspSeverity,
  normalizeFileUri,
  parseLspEventPayload,
  parseProblems,
  pickProblemMatcher,
  resolveLspServerLang,
  type CheckStatusOptions,
  type CreateLspClientOptions,
  type DiagnosticCounts,
  type DiagnosticSeverity,
  type EditorDiagnostic,
  type EnvProbeOptions,
  type InstallServerOptions,
  type LspClient,
  type LspClientSnapshot,
  type LspCompletionItem,
  type LspDidChangeParams,
  type LspDidCloseParams,
  type LspDidOpenParams,
  type LspDocumentSymbol,
  type LspEventPayload,
  type LspHover,
  type LspLocation,
  type LspLocationLink,
  type LspPort,
  type LspRequestOptions,
  type LspSessionPort,
  type LspSymbolInformation,
  type MonacoMarkerLike,
  type ParsedProblem,
  type ProblemMatcherName,
  type RawLspDiagnostic,
  type RawLspPosition,
  type RawLspRange,
  type StartSessionOptions,
} from "./lspClient";

export {
  MONACO_LSP_MARKER_OWNER,
  attachDocumentLspLifecycle,
  registerMonacoLspProviders,
  toMonacoHover,
  toMonacoLocations,
  type AttachDocumentLspOptions,
  type RegisterMonacoLspProvidersOptions,
} from "./monacoLspBridge";

export {
  createDapClient,
  type CreateDapClientOptions,
  type DapAdapterEventPayload,
  type DapBreakpoint,
  type DapClient,
  type DapClientSnapshot,
  type DapConsoleEntry,
  type DapPort,
  type DapSessionStatus,
} from "./dapClient";

export {
  EDITOR_PANEL_ID,
  createEditorPanelContribution,
  registerDefaultEditorPanel,
} from "./defaultEditorPanel";

export type { EditorPanelProps, MonacoModule } from "./EditorPanel";
