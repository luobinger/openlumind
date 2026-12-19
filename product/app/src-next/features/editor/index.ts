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
  createLspClient,
  mapLspSeverity,
  normalizeFileUri,
  parseProblems,
  pickProblemMatcher,
  resolveLspServerLang,
  type CheckStatusOptions,
  type CreateLspClientOptions,
  type DiagnosticCounts,
  type DiagnosticSeverity,
  type EditorDiagnostic,
  type InstallServerOptions,
  type LspClient,
  type LspClientSnapshot,
  type LspPort,
  type ParsedProblem,
  type ProblemMatcherName,
  type RawLspDiagnostic,
  type RawLspPosition,
  type RawLspRange,
} from "./lspClient";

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
