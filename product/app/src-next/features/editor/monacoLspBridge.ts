/**
 * Monaco 编辑器与真实 LspClient 的按需 Provider 绑定与诊断 Marker 同步。
 * - 严禁运行时导入 `monaco-editor`（仅使用 `import type`）；
 * - 所有 Provider、事件监听与 Marker 清理统一托管在 `Disposable` 中，防内存与监听器泄漏；
 * - 无 LSP 或请求失败时安静降级，不抛出未捕获异常。
 */

import type * as Monaco from "monaco-editor";
import { DisposableStore, toDisposable, type Disposable } from "../../shared/disposable";
import { normalizeFileUri, type LspClient } from "./lspClient";
import type {
  LspCompletionItem,
  LspHover,
  LspLocation,
  LspLocationLink,
  LspMarkupContent,
  LspMarkedString,
  LspTextRange,
} from "./lspSession";

export const MONACO_LSP_MARKER_OWNER = "ol-lsp";

type MonacoModuleType = typeof Monaco;

function toMonacoRange(range: LspTextRange): Monaco.IRange {
  return {
    startLineNumber: Math.max(1, range.start.line + 1),
    startColumn: Math.max(1, range.start.character + 1),
    endLineNumber: Math.max(1, range.end.line + 1),
    endColumn: Math.max(1, range.end.character + 1),
  };
}

function mapCompletionItemKind(
  monaco: MonacoModuleType,
  kind?: number,
): Monaco.languages.CompletionItemKind {
  const k = monaco.languages.CompletionItemKind;
  switch (kind) {
    case 1:
      return k.Text;
    case 2:
      return k.Method;
    case 3:
      return k.Function;
    case 4:
      return k.Constructor;
    case 5:
      return k.Field;
    case 6:
      return k.Variable;
    case 7:
      return k.Class;
    case 8:
      return k.Interface;
    case 9:
      return k.Module;
    case 10:
      return k.Property;
    case 11:
      return k.Unit;
    case 12:
      return k.Value;
    case 13:
      return k.Enum;
    case 14:
      return k.Keyword;
    case 15:
      return k.Snippet;
    case 16:
      return k.Color;
    case 17:
      return k.File;
    case 18:
      return k.Reference;
    case 19:
      return k.Folder;
    case 20:
      return k.EnumMember;
    case 21:
      return k.Constant;
    case 22:
      return k.Struct;
    case 23:
      return k.Event;
    case 24:
      return k.Operator;
    case 25:
      return k.TypeParameter;
    default:
      return k.Text;
  }
}

function toMonacoDocumentation(
  doc?: string | LspMarkupContent,
): string | Monaco.IMarkdownString | undefined {
  if (!doc) {
    return undefined;
  }
  if (typeof doc === "string") {
    return doc;
  }
  if (doc.kind === "markdown") {
    return { value: doc.value };
  }
  return doc.value;
}

function toMonacoCompletionItem(
  monaco: MonacoModuleType,
  item: LspCompletionItem,
  defaultRange: Monaco.IRange,
): Monaco.languages.CompletionItem {
  const isSnippet = item.insertTextFormat === 2;
  const insertText = item.textEdit?.newText ?? item.insertText ?? item.label;
  const range = item.textEdit?.range ? toMonacoRange(item.textEdit.range) : defaultRange;
  return {
    label: item.label,
    kind: mapCompletionItemKind(monaco, item.kind),
    insertText,
    ...(isSnippet
      ? { insertTextRules: monaco.languages.CompletionItemInsertTextRule.InsertAsSnippet }
      : {}),
    ...(item.detail !== undefined ? { detail: item.detail } : {}),
    ...(item.documentation !== undefined
      ? { documentation: toMonacoDocumentation(item.documentation) }
      : {}),
    ...(item.sortText !== undefined ? { sortText: item.sortText } : {}),
    ...(item.filterText !== undefined ? { filterText: item.filterText } : {}),
    range,
  };
}

function markedStringToMarkdown(entry: LspMarkedString): Monaco.IMarkdownString {
  if (typeof entry === "string") {
    return { value: entry };
  }
  return { value: `\`\`\`${entry.language}\n${entry.value}\n\`\`\`` };
}

export function toMonacoHover(hover: LspHover | null): Monaco.languages.Hover | null {
  if (!hover) {
    return null;
  }
  const raw = hover.contents;
  let contents: Monaco.IMarkdownString[] = [];
  if (Array.isArray(raw)) {
    contents = raw.map((item) => markedStringToMarkdown(item));
  } else if (typeof raw === "string") {
    contents = [{ value: raw }];
  } else if ("kind" in raw && typeof raw.value === "string") {
    contents = [{ value: raw.value }];
  } else if ("language" in raw && typeof raw.value === "string") {
    contents = [markedStringToMarkdown(raw)];
  }
  if (contents.length === 0) {
    return null;
  }
  return {
    contents,
    ...(hover.range ? { range: toMonacoRange(hover.range) } : {}),
  };
}

export function toMonacoLocations(
  monaco: MonacoModuleType,
  items: readonly (LspLocation | LspLocationLink)[],
): Monaco.languages.Location[] {
  const out: Monaco.languages.Location[] = [];
  for (const item of items) {
    if ("targetUri" in item) {
      out.push({
        uri: monaco.Uri.parse(item.targetUri),
        range: toMonacoRange(item.targetSelectionRange ?? item.targetRange),
      });
    } else if ("uri" in item) {
      out.push({
        uri: monaco.Uri.parse(item.uri),
        range: toMonacoRange(item.range),
      });
    }
  }
  return out;
}

export interface RegisterMonacoLspProvidersOptions {
  readonly languageId: string;
  readonly serverLang: string;
  readonly getActiveFilePath: () => string | null;
  readonly getModel: () => Monaco.editor.ITextModel | null;
  readonly markerOwner?: string;
}

export function registerMonacoLspProviders(
  monaco: MonacoModuleType,
  lspClient: LspClient,
  options: RegisterMonacoLspProvidersOptions,
): Disposable {
  const disposables = new DisposableStore();
  const markerOwner = options.markerOwner ?? MONACO_LSP_MARKER_OWNER;

  const syncMarkers = () => {
    const model = options.getModel();
    const filePath = options.getActiveFilePath();
    if (!model || !filePath || typeof monaco.editor.setModelMarkers !== "function") {
      return;
    }
    const markers = lspClient.getMonacoMarkers(filePath);
    monaco.editor.setModelMarkers(
      model,
      markerOwner,
      markers as Monaco.editor.IMarkerData[],
    );
  };

  const resolveModelUri = (model: Monaco.editor.ITextModel): string | null => {
    const activePath = options.getActiveFilePath();
    if (!activePath) {
      return model.uri ? model.uri.toString() : null;
    }
    return normalizeFileUri(activePath);
  };

  if (typeof monaco.languages?.registerCompletionItemProvider === "function") {
    disposables.add(
      monaco.languages.registerCompletionItemProvider(options.languageId, {
        triggerCharacters: [".", ":", "/", "<", "@", "#".slice(0)],
        async provideCompletionItems(model, position, _context, token) {
          if (token?.isCancellationRequested || !lspClient.isSessionRunning(options.serverLang)) {
            return { suggestions: [] };
          }
          const uri = resolveModelUri(model);
          if (!uri) {
            return { suggestions: [] };
          }
          try {
            const word = model.getWordUntilPosition(position);
            const defaultRange: Monaco.IRange = {
              startLineNumber: position.lineNumber,
              startColumn: word.startColumn,
              endLineNumber: position.lineNumber,
              endColumn: word.endColumn,
            };
            const items = await lspClient.completion(
              options.serverLang,
              uri,
              position.lineNumber,
              position.column,
            );
            if (token?.isCancellationRequested) {
              return { suggestions: [] };
            }
            return {
              suggestions: items.map((item) => toMonacoCompletionItem(monaco, item, defaultRange)),
            };
          } catch {
            return { suggestions: [] };
          }
        },
      }),
    );
  }

  if (typeof monaco.languages?.registerHoverProvider === "function") {
    disposables.add(
      monaco.languages.registerHoverProvider(options.languageId, {
        async provideHover(model, position, token) {
          if (token?.isCancellationRequested || !lspClient.isSessionRunning(options.serverLang)) {
            return null;
          }
          const uri = resolveModelUri(model);
          if (!uri) {
            return null;
          }
          try {
            const hover = await lspClient.hover(
              options.serverLang,
              uri,
              position.lineNumber,
              position.column,
            );
            if (token?.isCancellationRequested) {
              return null;
            }
            return toMonacoHover(hover);
          } catch {
            return null;
          }
        },
      }),
    );
  }

  if (typeof monaco.languages?.registerDefinitionProvider === "function") {
    disposables.add(
      monaco.languages.registerDefinitionProvider(options.languageId, {
        async provideDefinition(model, position, token) {
          if (token?.isCancellationRequested || !lspClient.isSessionRunning(options.serverLang)) {
            return null;
          }
          const uri = resolveModelUri(model);
          if (!uri) {
            return null;
          }
          try {
            const defs = await lspClient.definition(
              options.serverLang,
              uri,
              position.lineNumber,
              position.column,
            );
            if (token?.isCancellationRequested) {
              return null;
            }
            const locs = toMonacoLocations(monaco, defs);
            return locs.length > 0 ? locs : null;
          } catch {
            return null;
          }
        },
      }),
    );
  }

  disposables.add(lspClient.subscribe(syncMarkers));
  syncMarkers();

  disposables.add(
    toDisposable(() => {
      const model = options.getModel();
      if (model && typeof monaco.editor.setModelMarkers === "function") {
        monaco.editor.setModelMarkers(model, markerOwner, []);
      }
    }),
  );

  return disposables;
}

export interface AttachDocumentLspOptions {
  readonly monaco: MonacoModuleType;
  readonly lspClient: LspClient;
  readonly serverLang: string;
  readonly languageId: string;
  readonly workspace: string;
  readonly filePath: string;
  readonly initialText: string;
  readonly getModel: () => Monaco.editor.ITextModel | null;
  readonly trustWorkspaceBinaries?: boolean;
  readonly onSessionState?: (active: boolean) => void;
}

/**
 * 按需启动语言服务器并绑定文档生命周期：
 * - 无可用服务器时安静降级，不报错；
 * - 返回的 Disposable 会完整清理 provider、marker、didClose 与取消未完成启动。
 */
export function attachDocumentLspLifecycle(options: AttachDocumentLspOptions): Disposable {
  const disposables = new DisposableStore();
  let disposed = false;
  let openedUri: string | null = null;

  const providerDisposable = disposables.add(
    registerMonacoLspProviders(options.monaco, options.lspClient, {
      languageId: options.languageId,
      serverLang: options.serverLang,
      getActiveFilePath: () => options.filePath,
      getModel: options.getModel,
    }),
  );
  void providerDisposable;

  const start = async () => {
    try {
      const available = await options.lspClient.checkAvailable(options.serverLang, {
        workspace: options.workspace,
        trustWorkspaceBinaries: options.trustWorkspaceBinaries ?? false,
      });
      if (disposed || !available) {
        options.onSessionState?.(false);
        return;
      }

      if (!options.lspClient.isSessionRunning(options.serverLang)) {
        await options.lspClient.startSession(options.serverLang, {
          workspace: options.workspace,
          trustWorkspaceBinaries: options.trustWorkspaceBinaries ?? false,
        });
      }
      if (disposed) {
        return;
      }

      const uri = normalizeFileUri(options.filePath);
      await options.lspClient.didOpen(options.serverLang, {
        uri,
        languageId: options.languageId,
        version: 1,
        text: options.initialText,
      });
      openedUri = uri;
      options.onSessionState?.(true);
    } catch {
      if (!disposed) {
        options.onSessionState?.(false);
      }
    }
  };

  void start();

  disposables.add(
    toDisposable(() => {
      disposed = true;
      if (openedUri && options.lspClient.isSessionRunning(options.serverLang)) {
        void options.lspClient.didClose(options.serverLang, { uri: openedUri }).catch(() => {});
      }
    }),
  );

  return disposables;
}
