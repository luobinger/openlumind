/**
 * 真实 LSP JSON-RPC 会话桥接、事件解析、环境符号探测与 Monaco Marker 转换（纯 TS，脱离 React 与 monaco-editor）。
 * 依赖边界：仅依赖 core/ipc 与 shared/disposable。
 */

import {
  createIpcChannel,
  ipc,
  type GoEnvSymbols,
  type IpcChannel,
  type IpcCommandArgs,
  type LangEnvSymbols,
  type LspInfo,
  type LspServerConfig,
  type NodeEnvSymbols,
  type PythonEnvInfo,
  type PythonModuleSymbols,
} from "../../core/ipc";
import { toDisposable, type Disposable } from "../../shared/disposable";

export type LspEventPayload =
  | { readonly kind: "started"; readonly lang: string }
  | { readonly kind: "message"; readonly data: string }
  | { readonly kind: "error"; readonly message: string }
  | { readonly kind: "stopped"; readonly lang: string; readonly tail: readonly string[] };

export interface LspTextPosition {
  readonly line: number;
  readonly character: number;
}

export interface LspTextRange {
  readonly start: LspTextPosition;
  readonly end: LspTextPosition;
}

export interface LspMarkupContent {
  readonly kind: string;
  readonly value: string;
}

export type LspMarkedString = string | { readonly language: string; readonly value: string };

export interface LspHover {
  readonly contents: LspMarkupContent | LspMarkedString | readonly LspMarkedString[];
  readonly range?: LspTextRange;
}

export interface LspCompletionTextEdit {
  readonly range: LspTextRange;
  readonly newText: string;
}

export interface LspCompletionItem {
  readonly label: string;
  readonly kind?: number;
  readonly detail?: string;
  readonly documentation?: string | LspMarkupContent;
  readonly insertText?: string;
  readonly insertTextFormat?: number;
  readonly sortText?: string;
  readonly filterText?: string;
  readonly textEdit?: LspCompletionTextEdit;
}

export interface LspCompletionList {
  readonly isIncomplete: boolean;
  readonly items: readonly LspCompletionItem[];
}

export interface LspLocation {
  readonly uri: string;
  readonly range: LspTextRange;
}

export interface LspLocationLink {
  readonly originSelectionRange?: LspTextRange;
  readonly targetUri: string;
  readonly targetRange: LspTextRange;
  readonly targetSelectionRange: LspTextRange;
}

export interface LspDocumentSymbol {
  readonly name: string;
  readonly detail?: string;
  readonly kind: number;
  readonly range: LspTextRange;
  readonly selectionRange: LspTextRange;
  readonly children?: readonly LspDocumentSymbol[];
}

export interface LspSymbolInformation {
  readonly name: string;
  readonly kind: number;
  readonly location: LspLocation;
  readonly containerName?: string;
}

export interface LspTextDocumentIdentifier {
  readonly uri: string;
}

export interface LspDidOpenParams {
  readonly uri: string;
  readonly languageId: string;
  readonly version: number;
  readonly text: string;
}

export interface LspDidChangeParams {
  readonly uri: string;
  readonly version: number;
  readonly text: string;
}

export interface LspDidCloseParams {
  readonly uri: string;
}

export interface LspRawDiagnosticLike {
  readonly range?: {
    readonly start?: { readonly line?: number; readonly character?: number };
    readonly end?: { readonly line?: number; readonly character?: number };
  };
  readonly severity?: number;
  readonly code?: string | number;
  readonly source?: string;
  readonly message?: string;
}

export interface EditorDiagnosticLike {
  readonly uri: string;
  readonly line: number;
  readonly column: number;
  readonly endLine: number;
  readonly endColumn: number;
  readonly severity: "error" | "warning" | "info" | "hint";
  readonly message: string;
  readonly code?: string;
  readonly source?: string;
}

/** 结构兼容 `monaco.editor.IMarkerData`，避免运行时导入 monaco-editor。 */
export interface MonacoMarkerLike {
  readonly startLineNumber: number;
  readonly startColumn: number;
  readonly endLineNumber: number;
  readonly endColumn: number;
  readonly severity: number;
  readonly message: string;
  readonly code?: string;
  readonly source?: string;
}

export interface LspSessionPort {
  start(args: {
    config: LspServerConfig;
    onEvent: IpcChannel<unknown>;
  }): Promise<void>;
  send(args: { lang: string; message: string }): Promise<void>;
  stop(args: { lang: string }): Promise<void>;
  list(): Promise<LspInfo[]>;
  checkAvailable(args: {
    lang: string;
    workspace?: string | null;
    trustWorkspaceBinaries?: boolean | null;
  }): Promise<boolean>;
  detectPython(args?: {
    workspace?: string | null;
    trustWorkspaceBinaries?: boolean | null;
  }): Promise<PythonEnvInfo>;
  pythonEnvSymbols(args: {
    modules: string[];
    workspace?: string | null;
    trustWorkspaceBinaries?: boolean | null;
  }): Promise<PythonModuleSymbols>;
  nodeEnvSymbols(args: {
    projectDir: string;
    modules: string[];
    trustWorkspaceBinaries?: boolean | null;
  }): Promise<NodeEnvSymbols>;
  goEnvSymbols(args: {
    projectDir: string;
    trustWorkspaceBinaries?: boolean | null;
  }): Promise<GoEnvSymbols>;
  langEnvSymbols(args: {
    lang: string;
    projectDir: string;
    modules: string[];
    trustWorkspaceBinaries?: boolean | null;
  }): Promise<LangEnvSymbols>;
  createEventChannel?(onEvent: (event: unknown) => void): IpcChannel<unknown>;
}

export function createDefaultLspSessionPort(): LspSessionPort {
  return {
    start: (args) =>
      ipc.lsp.start({
        config: args.config,
        onEvent: args.onEvent as IpcCommandArgs<"lsp_start">["onEvent"],
      }),
    send: (args) => ipc.lsp.send(args),
    stop: (args) => ipc.lsp.stop(args),
    list: () => ipc.lsp.list(),
    checkAvailable: (args) => ipc.lsp.checkAvailable(args),
    detectPython: (args) => ipc.lsp.detectPython(args),
    pythonEnvSymbols: (args) => ipc.lsp.pythonEnvSymbols(args),
    nodeEnvSymbols: (args) => ipc.lsp.nodeEnvSymbols(args),
    goEnvSymbols: (args) => ipc.lsp.goEnvSymbols(args),
    langEnvSymbols: (args) => ipc.lsp.langEnvSymbols(args),
    createEventChannel: (onEvent) => createIpcChannel(onEvent),
  };
}

export function parseLspEventPayload(raw: unknown): LspEventPayload | null {
  if (!raw || typeof raw !== "object") {
    return null;
  }
  const obj = raw as Record<string, unknown>;
  const kind = obj.kind;
  if (kind === "started" && typeof obj.lang === "string") {
    return { kind: "started", lang: obj.lang };
  }
  if (kind === "message" && typeof obj.data === "string") {
    return { kind: "message", data: obj.data };
  }
  if (kind === "error" && typeof obj.message === "string") {
    return { kind: "error", message: obj.message };
  }
  if (kind === "stopped" && typeof obj.lang === "string") {
    const tail = Array.isArray(obj.tail)
      ? obj.tail.filter((item): item is string => typeof item === "string")
      : [];
    return { kind: "stopped", lang: obj.lang, tail };
  }
  return null;
}

export function diagnosticSeverityToMonacoNumber(
  severity: EditorDiagnosticLike["severity"],
): number {
  switch (severity) {
    case "error":
      return 8;
    case "warning":
      return 4;
    case "info":
      return 2;
    case "hint":
      return 1;
    default:
      return 8;
  }
}

export function diagnosticsToMonacoMarkers(
  diagnostics: readonly EditorDiagnosticLike[],
): readonly MonacoMarkerLike[] {
  return Object.freeze(
    diagnostics.map((d) => {
      const startLineNumber = Math.max(1, d.line);
      const startColumn = Math.max(1, d.column);
      const endLineNumber = Math.max(startLineNumber, d.endLine);
      const rawEndCol = Math.max(1, d.endColumn);
      const endColumn =
        endLineNumber === startLineNumber && rawEndCol <= startColumn
          ? startColumn + 1
          : rawEndCol;
      return Object.freeze({
        startLineNumber,
        startColumn,
        endLineNumber,
        endColumn,
        severity: diagnosticSeverityToMonacoNumber(d.severity),
        message: d.message,
        ...(d.code !== undefined ? { code: d.code } : {}),
        ...(d.source !== undefined ? { source: d.source } : {}),
      } satisfies MonacoMarkerLike);
    }),
  );
}

export function toLspZeroBasedPosition(line: number, column: number): LspTextPosition {
  return {
    line: Math.max(0, Math.floor(line) - 1),
    character: Math.max(0, Math.floor(column) - 1),
  };
}

export function extractPublishDiagnosticsParams(
  msg: Record<string, unknown>,
): { readonly uri: string; readonly diagnostics: readonly LspRawDiagnosticLike[] } | null {
  if (msg.method !== "textDocument/publishDiagnostics") {
    return null;
  }
  const params = msg.params;
  if (!params || typeof params !== "object") {
    return null;
  }
  const p = params as Record<string, unknown>;
  if (typeof p.uri !== "string" || !Array.isArray(p.diagnostics)) {
    return null;
  }
  return {
    uri: p.uri,
    diagnostics: p.diagnostics as LspRawDiagnosticLike[],
  };
}

export function normalizeCompletionResult(raw: unknown): readonly LspCompletionItem[] {
  if (!raw) {
    return Object.freeze([]);
  }
  if (Array.isArray(raw)) {
    return Object.freeze(raw as LspCompletionItem[]);
  }
  if (typeof raw === "object" && Array.isArray((raw as { items?: unknown }).items)) {
    return Object.freeze((raw as { items: LspCompletionItem[] }).items);
  }
  return Object.freeze([]);
}

export function normalizeDefinitionResult(
  raw: unknown,
): readonly (LspLocation | LspLocationLink)[] {
  if (!raw) {
    return Object.freeze([]);
  }
  if (Array.isArray(raw)) {
    return Object.freeze(raw as (LspLocation | LspLocationLink)[]);
  }
  if (typeof raw === "object" && ("uri" in raw || "targetUri" in raw)) {
    return Object.freeze([raw as LspLocation | LspLocationLink]);
  }
  return Object.freeze([]);
}

export function normalizeDocumentSymbolResult(
  raw: unknown,
): readonly (LspDocumentSymbol | LspSymbolInformation)[] {
  if (!Array.isArray(raw)) {
    return Object.freeze([]);
  }
  return Object.freeze(raw as (LspDocumentSymbol | LspSymbolInformation)[]);
}

export function withLspTimeoutAndAbort<T>(
  promise: Promise<T>,
  timeoutMs: number,
  signal: AbortSignal,
  label: string,
): Promise<T> {
  if (signal.aborted) {
    return Promise.reject(new Error(`LSP request aborted (${label})`));
  }
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => {
      cleanup();
      reject(new Error(`LSP request timed out after ${timeoutMs}ms (${label})`));
    }, timeoutMs);

    const onAbort = () => {
      cleanup();
      reject(new Error(`LSP request aborted (${label})`));
    };

    const cleanup = () => {
      clearTimeout(timer);
      signal.removeEventListener("abort", onAbort);
    };

    signal.addEventListener("abort", onAbort, { once: true });
    promise.then(
      (value) => {
        cleanup();
        resolve(value);
      },
      (err) => {
        cleanup();
        reject(err);
      },
    );
  });
}

interface PendingRpcEntry {
  readonly resolve: (value: unknown) => void;
  readonly reject: (reason: unknown) => void;
  readonly cleanup: () => void;
}

export interface LspRequestDispatcher extends Disposable {
  request<T = unknown>(
    method: string,
    params?: unknown,
    options?: { readonly timeoutMs?: number; readonly signal?: AbortSignal },
  ): Promise<T>;
  notify(method: string, params?: unknown): Promise<void>;
  handleRawMessage(rawJson: string): void;
  rejectAll(reason: Error): void;
  readonly pendingCount: number;
}

export interface CreateLspRequestDispatcherOptions {
  readonly defaultTimeoutMs?: number;
  readonly onNotification?: (method: string, params: unknown, raw: Record<string, unknown>) => void;
}

export function createLspRequestDispatcher(
  sendRaw: (payload: string) => Promise<void>,
  options: CreateLspRequestDispatcherOptions = {},
): LspRequestDispatcher {
  const defaultTimeoutMs = options.defaultTimeoutMs ?? 15000;
  const pending = new Map<number, PendingRpcEntry>();
  let nextId = 1;
  let disposed = false;

  function rejectAll(reason: Error): void {
    const entries = Array.from(pending.values());
    pending.clear();
    for (const entry of entries) {
      entry.cleanup();
      entry.reject(reason);
    }
  }

  return {
    get pendingCount(): number {
      return pending.size;
    },

    async request<T = unknown>(
      method: string,
      params?: unknown,
      reqOptions: { readonly timeoutMs?: number; readonly signal?: AbortSignal } = {},
    ): Promise<T> {
      if (disposed) {
        throw new Error(`LSP dispatcher disposed (${method})`);
      }
      if (reqOptions.signal?.aborted) {
        throw new Error(`LSP request aborted (${method})`);
      }

      const id = nextId;
      nextId += 1;
      const timeoutMs = reqOptions.timeoutMs ?? defaultTimeoutMs;
      const payload = JSON.stringify({
        jsonrpc: "2.0",
        id,
        method,
        ...(params !== undefined ? { params } : {}),
      });

      const responsePromise = new Promise<T>((resolve, reject) => {
        const timer = setTimeout(() => {
          pending.delete(id);
          cleanup();
          reject(new Error(`LSP request timed out after ${timeoutMs}ms (${method})`));
        }, timeoutMs);

        const onAbort = () => {
          pending.delete(id);
          cleanup();
          reject(new Error(`LSP request aborted (${method})`));
        };

        const cleanup = () => {
          clearTimeout(timer);
          reqOptions.signal?.removeEventListener("abort", onAbort);
        };

        reqOptions.signal?.addEventListener("abort", onAbort, { once: true });
        pending.set(id, {
          resolve: resolve as (value: unknown) => void,
          reject,
          cleanup,
        });
      });

      try {
        await sendRaw(payload);
      } catch (err) {
        const entry = pending.get(id);
        if (entry) {
          pending.delete(id);
          entry.cleanup();
          entry.reject(err);
        }
      }

      return responsePromise;
    },

    async notify(method: string, params?: unknown): Promise<void> {
      if (disposed) {
        return;
      }
      const payload = JSON.stringify({
        jsonrpc: "2.0",
        method,
        ...(params !== undefined ? { params } : {}),
      });
      await sendRaw(payload);
    },

    handleRawMessage(rawJson: string): void {
      let parsed: unknown;
      try {
        parsed = JSON.parse(rawJson);
      } catch {
        return;
      }
      if (!parsed || typeof parsed !== "object") {
        return;
      }
      const msg = parsed as Record<string, unknown>;
      const id = msg.id;

      if (typeof id === "number" && pending.has(id) && !("method" in msg)) {
        const entry = pending.get(id)!;
        pending.delete(id);
        entry.cleanup();
        if (msg.error && typeof msg.error === "object") {
          const errObj = msg.error as { code?: unknown; message?: unknown };
          const text =
            typeof errObj.message === "string" ? errObj.message : "LSP JSON-RPC error";
          entry.reject(new Error(text));
        } else {
          entry.resolve(msg.result);
        }
        return;
      }

      if (typeof msg.method === "string") {
        options.onNotification?.(msg.method, msg.params, msg);
      }
    },

    rejectAll,

    dispose(): void {
      if (disposed) {
        return;
      }
      disposed = true;
      rejectAll(new Error("LSP dispatcher disposed"));
    },
  };
}

export function createDisposableFromCleanup(fn: () => void): Disposable {
  return toDisposable(fn);
}
