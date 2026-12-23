/**
 * 懒加载 Monaco 宿主与多标签代码编辑器视图。
 * - 严禁顶层静态导入 `monaco-editor`，仅使用 `import type` 与异步动态 `import("monaco-editor")`；
 * - 加载中展示骨架屏，加载失败或无 DOM 能力时优雅降级为受控 `<textarea>` 等宽代码编辑器；
 * - 外包独立 `<ErrorBoundary scope="editor-panel" />` 防止编辑器异常带崩主窗口；
 * - 零硬编码十六进制色值，全部消费 V3 语义 CSS 变量。
 */

import type * as Monaco from "monaco-editor";
import { FileCode2, FileJson, FileText, X } from "lucide-react";
import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
  type KeyboardEvent as ReactKeyboardEvent,
} from "react";
import { isTauriRuntime } from "../../core/ipc";
import { ErrorBoundary } from "../../shared/ErrorBoundary";
import { loadMonacoRuntimeGuarded } from "../../shared/i18n/nlsPack";
import { isImeComposing } from "../../shared/keyboard";
import { Button } from "../../shared/ui";
import { EditorClosePrompt } from "./EditorClosePrompt";
import { EditorFallback } from "./EditorFallback";
import { applyEditorCloseChoice, type EditorCloseChoice } from "./editorClose";
import { createEditorStore, type EditorStore, type EditorTabState } from "./editorStore";
import {
  createLspClient,
  normalizeFileUri,
  resolveLspServerLang,
  type DiagnosticCounts,
  type LspClient,
} from "./lspClient";
import { attachDocumentLspLifecycle } from "./monacoLspBridge";
import { defaultEditor, monacoOptions, type EditorPreferences } from "../../core/storage/editorPreferences";
import {
  buildRenameEdits,
  collectChineseIdentifiers,
  findKeywordTypoEdits,
  sanitizeIdentifierMapping,
  sanitizeInlineCompletion,
  shouldApplyChineseRename,
  type EditorTextEdit,
} from "./editorAutomation";
import type { EditorAiPort } from "./editorAi";

export type MonacoModule = typeof Monaco;

export interface EditorPanelProps {
  readonly preferences?: EditorPreferences;
  readonly onDiagnostics?: (counts: DiagnosticCounts) => void;
  readonly store?: EditorStore;
  readonly lspClient?: LspClient;
  readonly workspace?: string;
  readonly enableLspBridge?: boolean;
  readonly trustWorkspaceBinaries?: boolean;
  readonly loadMonaco?: () => Promise<MonacoModule>;
  readonly ensureMonacoEnvironment?: () => void;
  readonly theme?: "light" | "dark";
  readonly className?: string;
  /** 模型能力端口：未注入或没有激活模型时，灰字补全与中文标识符翻译静默不执行。 */
  readonly aiPort?: EditorAiPort;
}

type HostPhase = "loading" | "monaco" | "fallback";

const EMPTY_COUNTS: DiagnosticCounts = Object.freeze({
  error: 0,
  warning: 0,
  info: 0,
  hint: 0,
  total: 0,
});

function defaultLoadMonaco(): Promise<MonacoModule> {
  // Same ordering contract as workers/monacoWorkers.ts: NLS pack before monaco evaluates.
  return loadMonacoRuntimeGuarded(() => import("monaco-editor"));
}

function splitBreadcrumbSegments(filePath: string): readonly string[] {
  return filePath.replace(/\\/g, "/").split("/").filter(Boolean);
}

function computeOffsetForLineColumn(text: string, line: number, column: number): number {
  const targetLine = Math.max(1, line);
  const targetCol = Math.max(1, column);
  let curLine = 1;
  let offset = 0;
  while (curLine < targetLine && offset < text.length) {
    const nl = text.indexOf("\n", offset);
    if (nl === -1) {
      return text.length;
    }
    offset = nl + 1;
    curLine += 1;
  }
  const lineEnd = text.indexOf("\n", offset);
  const maxOffset = lineEnd === -1 ? text.length : lineEnd;
  return Math.min(offset + targetCol - 1, maxOffset);
}

function EditorPanelInner({
  preferences = defaultEditor,
  store: externalStore,
  lspClient: externalLspClient,
  workspace,
  enableLspBridge,
  trustWorkspaceBinaries = false,
  loadMonaco = defaultLoadMonaco,
  ensureMonacoEnvironment,
  theme = "light",
  className,
  onDiagnostics,
  aiPort,
}: EditorPanelProps) {
  const ownStore = useMemo(
    () => (externalStore ? null : createEditorStore()),
    [externalStore],
  );
  const store = externalStore ?? ownStore!;

  const ownLspClient = useMemo(
    () => (externalLspClient ? null : createLspClient()),
    [externalLspClient],
  );
  const lspClient = externalLspClient ?? ownLspClient!;

  useEffect(() => {
    return () => {
      ownStore?.dispose();
      ownLspClient?.dispose();
    };
  }, [ownStore, ownLspClient]);

  const subscribeEditor = useCallback(
    (onStoreChange: () => void) => {
      const sub = store.subscribe(onStoreChange);
      return () => sub.dispose();
    },
    [store],
  );

  const subscribeLsp = useCallback(
    (onStoreChange: () => void) => {
      const sub = lspClient.subscribe(onStoreChange);
      return () => sub.dispose();
    },
    [lspClient],
  );

  const snapshot = useSyncExternalStore(
    subscribeEditor,
    () => store.getSnapshot(),
    () => store.getSnapshot(),
  );

  const lspSnapshot = useSyncExternalStore(
    subscribeLsp,
    () => lspClient.getSnapshot(),
    () => lspClient.getSnapshot(),
  );

  const activeTab: EditorTabState | null = snapshot.activeTab;

  const activeCounts: DiagnosticCounts = useMemo(() => {
    if (!activeTab) {
      return lspSnapshot.counts;
    }
    return lspClient.getDiagnosticCounts(activeTab.path) ?? EMPTY_COUNTS;
  }, [activeTab, lspClient, lspSnapshot]);

  useEffect(() => onDiagnostics?.(activeCounts), [activeCounts, onDiagnostics]);

  const containerRef = useRef<HTMLDivElement | null>(null);
  const fallbackTextareaRef = useRef<HTMLTextAreaElement | null>(null);
  const monacoRef = useRef<MonacoModule | null>(null);
  const editorRef = useRef<Monaco.editor.IStandaloneCodeEditor | null>(null);
  const activeTabIdRef = useRef<string | null>(null);
  const suppressModelSyncRef = useRef(false);
  const lspDocVersionRef = useRef<Map<string, number>>(new Map());
  const lspBridgeEnabled = enableLspBridge ?? isTauriRuntime();
  const themeRef = useRef<"light" | "dark">(theme);
  const preferencesRef = useRef(preferences);
  preferencesRef.current = preferences;
  themeRef.current = theme;
  const aiPortRef = useRef(aiPort);
  aiPortRef.current = aiPort;
  const applyingAutoEditRef = useRef(false);
  const autoSaveTimersRef = useRef<Map<string, { content: string; timer: number }>>(new Map());

  const [phase, setPhase] = useState<HostPhase>("loading");
  const [fallbackReason, setFallbackReason] = useState<string | null>(null);
  const [saveFeedback, setSaveFeedback] = useState<string | null>(null);
  const [aiNotice, setAiNotice] = useState<string | null>(null);
  const [lspChecking, setLspChecking] = useState(false);
  const [lspInstalling, setLspInstalling] = useState(false);
  const [lspError, setLspError] = useState<string | null>(null);
  const [lspInstallNote, setLspInstallNote] = useState<string | null>(null);
  const [lspSessionActive, setLspSessionActive] = useState(false);
  const [pendingCloseId, setPendingCloseId] = useState<string | null>(null);
  const [closeError, setCloseError] = useState<string | null>(null);
  const [closingBusy, setClosingBusy] = useState(false);

  activeTabIdRef.current = activeTab?.id ?? null;
  const pendingCloseTab =
    pendingCloseId === null
      ? null
      : snapshot.tabs.find((tab) => tab.id === pendingCloseId) ?? null;

  const clearPendingClose = useCallback(() => {
    setPendingCloseId(null);
    setCloseError(null);
  }, []);

  useEffect(() => {
    if (pendingCloseId !== null && !pendingCloseTab) clearPendingClose();
  }, [clearPendingClose, pendingCloseId, pendingCloseTab]);

  useEffect(() => {
    if (!pendingCloseTab) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape" && !isImeComposing(event)) {
        event.preventDefault();
        clearPendingClose();
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [clearPendingClose, pendingCloseTab]);

  const activeServerLang = useMemo(() => {
    const lang = activeTab?.language ?? "";
    if (!lang || lang === "plaintext") {
      return null;
    }
    return resolveLspServerLang(lang);
  }, [activeTab?.language]);

  const activeLspStatus = activeServerLang ? lspSnapshot.statuses[activeServerLang] ?? null : null;
  const activeLspRunning = Boolean(
    activeServerLang &&
      (lspSessionActive || lspSnapshot.runningLangs.includes(activeServerLang)),
  );

  const handleSaveActive = useCallback(async () => {
    const currentId = activeTabIdRef.current;
    if (!currentId) {
      return;
    }
    try {
      const res = await store.saveTab(currentId);
      if (res.status === "saved") {
        setSaveFeedback("已保存");
      } else if (res.status === "conflict") {
        setSaveFeedback("检测到外部修改冲突，已阻止覆盖");
      }
    } catch (err) {
      setSaveFeedback(err instanceof Error ? err.message : "保存失败");
    }
  }, [store]);

  const handleForceOverwrite = useCallback(async (tabId: string) => {
    try {
      const res = await store.saveTab(tabId, { force: true, overwrite: true });
      if (res.status === "saved") {
        setSaveFeedback("已强制覆盖保存");
      }
    } catch (err) {
      setSaveFeedback(err instanceof Error ? err.message : "强制覆盖失败");
    }
  }, [store]);

  const handleReloadConflict = useCallback(async (filePath: string) => {
    try {
      await store.reloadFile(filePath);
      setSaveFeedback("已重载磁盘版本");
    } catch (err) {
      setSaveFeedback(err instanceof Error ? err.message : "重载失败");
    }
  }, [store]);

  const requestCloseTab = useCallback((tab: EditorTabState) => {
    if (!tab.dirty) { clearPendingClose(); store.closeTab(tab.id); return; }
    setCloseError(null); setPendingCloseId(tab.id);
  }, [clearPendingClose, store]);

  const applyCloseChoice = useCallback(async (choice: EditorCloseChoice) => {
    if (!pendingCloseTab || closingBusy) return;
    if (choice === "cancel") { clearPendingClose(); return; }
    if (choice === "discard") { void applyEditorCloseChoice(store, pendingCloseTab.id, "discard"); clearPendingClose(); return; }
    setClosingBusy(true);
    try {
      const outcome = await applyEditorCloseChoice(store, pendingCloseTab.id, "save");
      if (outcome.conflict) {
        const msg = "检测到外部修改冲突，已阻止覆盖";
        setSaveFeedback(msg); setCloseError(msg);
      } else if (outcome.error) {
        const msg = `保存失败：${outcome.error}`;
        setSaveFeedback(msg); setCloseError(msg);
      } else if (outcome.closed) {
        setSaveFeedback("已保存并关闭"); clearPendingClose();
      }
    } finally { setClosingBusy(false); }
  }, [clearPendingClose, closingBusy, pendingCloseTab, store]);

  const handleInstallLsp = useCallback(async () => {
    if (!activeServerLang || lspInstalling) {
      return;
    }
    setLspInstalling(true);
    setLspError(null);
    setLspInstallNote(`正在安装 ${activeServerLang} 语言服务...`);
    try {
      const nextStatus = await lspClient.installServer(activeServerLang, {
        workspace: workspace ?? null,
        onProgress: (ev) => {
          if (ev && typeof ev === "object" && "line" in ev && typeof (ev as { line?: unknown }).line === "string") {
            setLspInstallNote((ev as { line: string }).line);
          }
        },
      });
      setLspInstallNote(nextStatus.installed ? `${nextStatus.command || activeServerLang} 已就绪` : "安装未完成，请检查日志");
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      setLspError(msg);
      setLspInstallNote(null);
    } finally {
      setLspInstalling(false);
    }
  }, [activeServerLang, lspClient, lspInstalling, workspace]);

  // Check real LSP server status when active tab language changes
  useEffect(() => {
    if (!activeServerLang) {
      setLspChecking(false);
      setLspError(null);
      return;
    }
    if (lspClient.getSnapshot().statuses[activeServerLang]) {
      setLspError(null);
      return;
    }
    let cancelled = false;
    setLspChecking(true);
    setLspError(null);
    void lspClient
      .checkServerStatus(activeServerLang, { workspace: workspace ?? null })
      .then(() => {
        if (!cancelled) {
          setLspChecking(false);
        }
      })
      .catch((err) => {
        if (!cancelled) {
          setLspChecking(false);
          setLspError(err instanceof Error ? err.message : String(err));
        }
      });
    return () => {
      cancelled = true;
    };
  }, [activeServerLang, lspClient, workspace]);

  useEffect(() => {
    let cancelled = false;

    async function mountMonaco() {
      const container = containerRef.current;
      if (!container) {
        return;
      }

      try {
        ensureMonacoEnvironment?.();
        const monaco = await loadMonaco();
        if (cancelled || !containerRef.current) {
          return;
        }
        monacoRef.current = monaco;

        const monacoTheme = themeRef.current === "dark" ? "vs-dark" : "vs";
        const initPrefs = preferencesRef.current;
        const initWidth = containerRef.current.clientWidth;
        const instance = monaco.editor.create(containerRef.current, {
          value: "",
          language: "plaintext",
          theme: monacoTheme,
          automaticLayout: true,
          ...monacoOptions(initPrefs),
          minimap: { enabled: initPrefs.minimap && (initWidth === 0 || initWidth >= 760) },
          lineNumbers: "on",
          scrollBeyondLastLine: false,
        });
        monaco.editor.setTheme?.(monacoTheme);
        editorRef.current = instance;

        const contentDisposable = instance.onDidChangeModelContent((event) => {
          if (suppressModelSyncRef.current) {
            return;
          }
          const tabId = activeTabIdRef.current;
          if (!tabId) {
            return;
          }
          store.updateContent(tabId, instance.getValue());
          if (applyingAutoEditRef.current) {
            return;
          }
          const changedLines = new Set<number>();
          for (const change of event.changes) {
            for (
              let line = change.range.startLineNumber;
              line <= change.range.endLineNumber;
              line += 1
            ) {
              changedLines.add(line);
            }
          }
          scheduleAutoEdits(instance, monaco, changedLines);
        });

        const cursorDisposable = instance.onDidChangeCursorPosition((ev) => {
          const tabId = activeTabIdRef.current;
          if (!tabId) {
            return;
          }
          store.setCursor(tabId, ev.position.lineNumber, ev.position.column);
        });

        instance.addCommand(monaco.KeyMod.CtrlCmd | monaco.KeyCode.KeyS, () => {
          void handleSaveActive();
        });

        const applyEdits = (edits: readonly EditorTextEdit[]) => {
          const model = instance.getModel();
          if (!model || edits.length === 0) return 0;
          const operations = edits.map((edit) => ({
            range: new monaco.Range(
              edit.lineNumber,
              edit.startColumn,
              edit.lineNumber,
              edit.endColumn,
            ),
            text: edit.text,
            forceMoveMarkers: true,
          }));
          applyingAutoEditRef.current = true;
          try {
            model.pushEditOperations([], operations, () => null);
          } finally {
            applyingAutoEditRef.current = false;
          }
          return operations.length;
        };

        let fixTimer: number | null = null;
        let renameTimer: number | null = null;
        let renameController: AbortController | null = null;
        let lastRenameText = "";

        const runChineseRename = async () => {
          const model = instance.getModel();
          const port = aiPortRef.current;
          if (!model || !port?.translateIdentifiers) return;
          if (!preferencesRef.current.autoRenameChinese) return;
          const text = model.getValue();
          if (text === lastRenameText) return;
          const languageId = model.getLanguageId();
          const identifiers = collectChineseIdentifiers(text, languageId);
          if (identifiers.length === 0) return;
          const expectedUri = model.uri.toString();
          lastRenameText = text;
          renameController?.abort();
          const controller = new AbortController();
          renameController = controller;
          const timeout = window.setTimeout(() => controller.abort(), 20_000);
          try {
            const raw = await port.translateIdentifiers({
              languageId,
              fileName: model.uri.path.split("/").pop() || "untitled",
              identifiers,
              text,
              signal: controller.signal,
            });
            const latest = instance.getModel();
            if (!shouldApplyChineseRename({
              aborted: controller.signal.aborted,
              expectedUri,
              expectedText: text,
              currentUri: latest?.uri.toString(),
              currentText: latest?.getValue(),
            }) || !latest) return;
            const mapping = sanitizeIdentifierMapping(
              raw,
              latest.getValue(),
              latest.getLanguageId(),
            );
            const edits = buildRenameEdits(latest.getValue(), latest.getLanguageId(), mapping);
            if (edits.length === 0) return;
            applyEdits(edits);
            setAiNotice(`已翻译 ${Object.keys(mapping).length} 个中文标识符`);
          } catch {
            if (!controller.signal.aborted) {
              setAiNotice("中文标识符翻译没有返回可用结果");
            }
          } finally {
            window.clearTimeout(timeout);
          }
        };

        const scheduleAutoEdits = (
          target: Monaco.editor.IStandaloneCodeEditor,
          monacoNs: MonacoModule,
          changedLines: ReadonlySet<number>,
        ) => {
          const model = target.getModel();
          if (!model) return;
          const prefs = preferencesRef.current;
          if (prefs.autoFixTypos) {
            if (fixTimer !== null) window.clearTimeout(fixTimer);
            fixTimer = window.setTimeout(() => {
              fixTimer = null;
              const latest = target.getModel();
              if (!latest || !preferencesRef.current.autoFixTypos) return;
              const lines = latest.getValue().split("\n");
              const edits = findKeywordTypoEdits(lines, changedLines, latest.getLanguageId());
              if (edits.length === 0) return;
              const monacoRange = monacoNs;
              const operations = edits.map((edit) => ({
                range: new monacoRange.Range(
                  edit.lineNumber,
                  edit.startColumn,
                  edit.lineNumber,
                  edit.endColumn,
                ),
                text: edit.text,
                forceMoveMarkers: true,
              }));
              applyingAutoEditRef.current = true;
              try {
                latest.pushEditOperations([], operations, () => null);
              } finally {
                applyingAutoEditRef.current = false;
              }
              setAiNotice(`已修正 ${edits.length} 处关键字拼写`);
            }, 320);
          }
          if (prefs.autoRenameChinese && aiPortRef.current?.translateIdentifiers) {
            if (renameTimer !== null) window.clearTimeout(renameTimer);
            renameTimer = window.setTimeout(() => {
              renameTimer = null;
              void runChineseRename();
            }, 1100);
          }
        };

        const inlineCompletionDisposable = monaco.languages.registerInlineCompletionsProvider("*", {
          provideInlineCompletions: async (model, position, _context, token) => {
            const prefs = preferencesRef.current;
            const port = aiPortRef.current;
            if (!prefs.inlineCompletion || !port?.completeInline) {
              return { items: [] };
            }
            const textBefore = model.getValueInRange({
              startLineNumber: Math.max(1, position.lineNumber - 80),
              startColumn: 1,
              endLineNumber: position.lineNumber,
              endColumn: position.column,
            });
            if (textBefore.trim().length < 3) return { items: [] };
            const endLine = Math.min(model.getLineCount(), position.lineNumber + 20);
            const textAfter = model.getValueInRange({
              startLineNumber: position.lineNumber,
              startColumn: position.column,
              endLineNumber: endLine,
              endColumn: model.getLineMaxColumn(endLine),
            });
            const controller = new AbortController();
            const cancelListener = token.onCancellationRequested(() => controller.abort());
            const timeout = window.setTimeout(() => controller.abort(), 20_000);
            try {
              await new Promise((resolve) => window.setTimeout(resolve, 250));
              if (token.isCancellationRequested || controller.signal.aborted) {
                return { items: [] };
              }
              const raw = await port.completeInline!({
                languageId: model.getLanguageId(),
                fileName: model.uri.path.split("/").pop() || "untitled",
                textBefore,
                textAfter,
                signal: controller.signal,
              });
              if (controller.signal.aborted || !raw) return { items: [] };
              const text = sanitizeInlineCompletion(raw, textBefore, textAfter);
              if (!text.trim()) return { items: [] };
              return {
                items: [{
                  insertText: text,
                  range: {
                    startLineNumber: position.lineNumber,
                    startColumn: position.column,
                    endLineNumber: position.lineNumber,
                    endColumn: position.column,
                  },
                }],
              };
            } catch {
              return { items: [] };
            } finally {
              window.clearTimeout(timeout);
              cancelListener.dispose();
            }
          },
          disposeInlineCompletions: () => {},
        });

        setPhase("monaco");
        setFallbackReason(null);

        let resizeObserver: ResizeObserver | null = null;
        if (typeof ResizeObserver !== "undefined" && containerRef.current) {
          resizeObserver = new ResizeObserver(() => {
            instance.layout();
            const w = containerRef.current?.clientWidth ?? 0;
            instance.updateOptions({ minimap: { enabled: preferencesRef.current.minimap && (w === 0 || w >= 760) } });
          });
          resizeObserver.observe(containerRef.current);
        }

        return () => {
          resizeObserver?.disconnect();
          if (fixTimer !== null) window.clearTimeout(fixTimer);
          if (renameTimer !== null) window.clearTimeout(renameTimer);
          renameController?.abort();
          inlineCompletionDisposable.dispose();
          contentDisposable.dispose();
          cursorDisposable.dispose();
          instance.dispose();
          editorRef.current = null;
        };
      } catch (err) {
        if (!cancelled) {
          setFallbackReason(
            err instanceof Error ? err.message : "Monaco 运行时不可用，已切换基础编辑模式",
          );
          setPhase("fallback");
        }
        return undefined;
      }
    }

    let cleanupEditor: (() => void) | undefined;
    void mountMonaco().then((cleanup) => {
      cleanupEditor = cleanup;
    });

    return () => {
      cancelled = true;
      cleanupEditor?.();
      if (editorRef.current) {
        editorRef.current.dispose();
        editorRef.current = null;
      }
    };
  }, [ensureMonacoEnvironment, handleSaveActive, loadMonaco, store]);

  useEffect(() => {
    const monaco = monacoRef.current;
    if (!monaco?.editor?.setTheme) {
      return;
    }
    monaco.editor.setTheme(theme === "dark" ? "vs-dark" : "vs");
  }, [theme, phase]);

  useEffect(() => {
    if (phase !== "monaco") return;
    const instance = editorRef.current;
    const w = containerRef.current?.clientWidth ?? 0;
    instance?.updateOptions({ ...monacoOptions(preferences), minimap: { enabled: preferences.minimap && (w === 0 || w >= 760) } });
    instance?.getModel()?.updateOptions({ tabSize: preferences.tabSize });
  }, [phase, preferences]);

  // 自动保存每个脏标签各自计时：只盯活动标签会让切走后的标签一直不落盘。
  useEffect(() => {
    const timers = autoSaveTimersRef.current;
    const liveIds = new Set(snapshot.tabs.map((tab) => tab.id));
    for (const [tabId, entry] of Array.from(timers.entries())) {
      if (!liveIds.has(tabId)) {
        window.clearTimeout(entry.timer);
        timers.delete(tabId);
      }
    }
    if (!preferences.autoSave || !isTauriRuntime()) {
      for (const entry of timers.values()) window.clearTimeout(entry.timer);
      timers.clear();
      return;
    }
    for (const tab of snapshot.tabs) {
      if (!tab.dirty || tab.conflict) {
        const existing = timers.get(tab.id);
        if (existing) {
          window.clearTimeout(existing.timer);
          timers.delete(tab.id);
        }
        continue;
      }
      const existing = timers.get(tab.id);
      if (existing && existing.content === tab.content) continue;
      if (existing) window.clearTimeout(existing.timer);
      const timer = window.setTimeout(() => {
        timers.delete(tab.id);
        void store.saveTab(tab.id).then((result) => {
          if (result.status === "saved") setSaveFeedback("已自动保存");
        }).catch(() => {
          setSaveFeedback("自动保存失败");
        });
      }, 900);
      timers.set(tab.id, { content: tab.content, timer });
    }
  }, [preferences.autoSave, snapshot.tabs, store]);

  useEffect(() => () => {
    for (const entry of autoSaveTimersRef.current.values()) window.clearTimeout(entry.timer);
    autoSaveTimersRef.current.clear();
  }, []);

  // Sync active tab content & language into mounted Monaco instance
  useEffect(() => {
    const instance = editorRef.current;
    const monaco = monacoRef.current;
    if (!instance || !monaco || phase !== "monaco") {
      return;
    }

    const model = instance.getModel();
    if (!model) {
      return;
    }

    const targetValue = activeTab?.content ?? "";
    const targetLanguage = activeTab?.language ?? "plaintext";

    if (model.getValue() !== targetValue) {
      suppressModelSyncRef.current = true;
      try {
        model.setValue(targetValue);
        model.detectIndentation?.(true, preferencesRef.current.tabSize);
        model.updateOptions({ tabSize: preferencesRef.current.tabSize });
      } finally {
        suppressModelSyncRef.current = false;
      }
    }
    if (model.getLanguageId() !== targetLanguage) {
      monaco.editor.setModelLanguage(model, targetLanguage);
    }
  }, [activeTab?.content, activeTab?.id, activeTab?.language, phase]);

  // Mount real LSP providers (completion/hover/definition + marker sync) only on desktop with a workspace
  useEffect(() => {
    const monaco = monacoRef.current;
    if (
      !lspBridgeEnabled ||
      !workspace ||
      phase !== "monaco" ||
      !monaco ||
      !activeTab?.path ||
      !activeServerLang
    ) {
      setLspSessionActive(false);
      return;
    }

    const filePath = activeTab.path;
    const uri = normalizeFileUri(filePath);
    lspDocVersionRef.current.set(uri, 1);

    const lifecycle = attachDocumentLspLifecycle({
      monaco,
      lspClient,
      serverLang: activeServerLang,
      languageId: activeTab.language || activeServerLang,
      workspace,
      filePath,
      initialText: activeTab.content ?? "",
      trustWorkspaceBinaries,
      getModel: () => editorRef.current?.getModel() ?? null,
      onSessionState: (active) => setLspSessionActive(active),
    });

    return () => {
      setLspSessionActive(false);
      lifecycle.dispose();
    };
  }, [
    activeServerLang,
    activeTab?.id,
    activeTab?.language,
    activeTab?.path,
    lspBridgeEnabled,
    lspClient,
    phase,
    trustWorkspaceBinaries,
    workspace,
  ]);

  // Debounced textDocument/didChange sync when active tab content changes
  useEffect(() => {
    if (!lspBridgeEnabled || !activeLspRunning || !activeServerLang || !activeTab?.path) {
      return;
    }
    const uri = normalizeFileUri(activeTab.path);
    const timer = setTimeout(() => {
      const nextVersion = (lspDocVersionRef.current.get(uri) ?? 1) + 1;
      lspDocVersionRef.current.set(uri, nextVersion);
      void lspClient
        .didChange(activeServerLang, {
          uri,
          version: nextVersion,
          text: activeTab.content ?? "",
        })
        .catch(() => {});
    }, 150);
    return () => clearTimeout(timer);
  }, [activeLspRunning, activeServerLang, activeTab?.content, activeTab?.path, lspBridgeEnabled, lspClient]);

  // Consume revealTarget from SearchPanel / QuickOpen / LSP jumps
  useEffect(() => {
    const target = snapshot.revealTarget;
    if (!target || !activeTab || activeTab.path !== target.path) {
      return;
    }
    if (phase === "monaco" && editorRef.current) {
      const instance = editorRef.current;
      instance.setPosition({ lineNumber: target.line, column: target.column });
      instance.revealLineInCenter(target.line);
      instance.focus();
      store.clearRevealTarget(target.nonce);
      return;
    }
    if (phase === "fallback" && fallbackTextareaRef.current) {
      const el = fallbackTextareaRef.current;
      const offset = computeOffsetForLineColumn(activeTab.content, target.line, target.column);
      el.focus();
      el.setSelectionRange(offset, offset);
      store.clearRevealTarget(target.nonce);
    }
  }, [activeTab, phase, snapshot.revealTarget, store]);

  const handlePanelKeyDown = useCallback(
    (ev: ReactKeyboardEvent<HTMLDivElement>) => {
      if ((ev.metaKey || ev.ctrlKey) && ev.key.toLowerCase() === "s") {
        ev.preventDefault();
        void handleSaveActive();
      }
    },
    [handleSaveActive],
  );

  const tabListRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    tabListRef.current?.querySelector('[aria-selected="true"]')?.parentElement?.scrollIntoView({
      block: "nearest", inline: "nearest",
    });
  }, [snapshot.activeTabId]);

  const navigateTabs = (event: ReactKeyboardEvent<HTMLButtonElement>, index: number) => {
    const count = snapshot.tabs.length;
    const target = {
      ArrowLeft: (index + count - 1) % count,
      ArrowRight: (index + 1) % count,
      Home: 0,
      End: count - 1,
    }[event.key];
    if (target === undefined || !snapshot.tabs[target]) return;
    event.preventDefault();
    store.activateTab(snapshot.tabs[target].id);
    tabListRef.current?.querySelectorAll<HTMLButtonElement>('[role="tab"]')[target]?.focus();
  };

  const breadcrumbs = activeTab ? splitBreadcrumbSegments(activeTab.path) : [];

  return (
    <div
      data-ol-editor-panel="true"
      onKeyDown={handlePanelKeyDown}
      className={className}
      style={{
        display: "flex",
        flexDirection: "column",
        flex: 1,
        width: "100%",
        minHeight: 0,
        minWidth: 0,
        background: "var(--ol-paper)",
        color: "var(--ol-text)",
        overflow: "hidden",
      }}
    >
      <div className="wb-editor-strip">
        <div ref={tabListRef} className="wb-editor-tabs" role="tablist" aria-label="已打开文件">
          {snapshot.tabs.length === 0 && <span>未打开文件</span>}
          {snapshot.tabs.map((tab, index) => {
            const isActive = tab.id === snapshot.activeTabId;
            const Icon = tab.language === "json" ? FileJson :
              tab.language === "markdown" || tab.language === "plaintext" ? FileText : FileCode2;
            return (
              <div key={tab.id} className="wb-editor-tab" data-active={isActive}>
                <button
                  type="button"
                  role="tab"
                  title={tab.path}
                  tabIndex={isActive ? 0 : -1}
                  aria-selected={isActive}
                  onKeyDown={event => navigateTabs(event, index)}
                  onClick={() => store.activateTab(tab.id)}
                >
                  <Icon aria-hidden size={15} />
                  <span className="truncate">{tab.title}</span>
                </button>
                <button
                  type="button"
                  className="wb-tab-close"
                  aria-label={tab.dirty ? `关闭 ${tab.title}（未保存修改）` : `关闭 ${tab.title}`}
                  onClick={() => requestCloseTab(tab)}
                >
                  {tab.dirty && <span className="wb-tab-dirty" aria-hidden="true" title="未保存修改" />}
                  <X size={13} />
                </button>
              </div>
            );
          })}
        </div>
        {saveFeedback && <span role="status" className="truncate" title={saveFeedback}>{saveFeedback}</span>}
        {aiNotice && (
          <span
            role="status"
            className="truncate"
            title={aiNotice}
            data-ol-editor-ai-notice="true"
            style={{ color: "var(--ol-muted)", fontSize: "11px" }}
          >
            {aiNotice}
          </span>
        )}
        <Button type="button" size="sm" variant="ghost" disabled={!activeTab?.dirty}
          onClick={() => void handleSaveActive()}>
          保存
        </Button>
      </div>

      {pendingCloseTab && (
        <EditorClosePrompt
          title={pendingCloseTab.title}
          busy={closingBusy}
          error={closeError}
          onSave={() => void applyCloseChoice("save")}
          onDiscard={() => void applyCloseChoice("discard")}
          onCancel={() => void applyCloseChoice("cancel")}
        />
      )}

      {/* 光标、语言和诊断计数由工作台底栏统一显示。 */}
      <div
        className="wb-breadcrumbs"
        style={{
          display: "flex",
          alignItems: "center",
          justifyContent: "space-between",
          gap: "12px",
          padding: "4px 10px",
          fontSize: "11px",
          color: "var(--ol-muted)",
          background: "var(--ol-card)",
          borderBottom: "1px solid var(--ol-line)",
        }}
      >
        <div
          style={{
            display: "flex",
            alignItems: "center",
            gap: "4px",
            overflow: "hidden",
            textOverflow: "ellipsis",
            whiteSpace: "nowrap",
          }}
        >
          {breadcrumbs.length === 0
            ? "无活动文档"
            : breadcrumbs.map((seg, idx) => (
                <span key={`${seg}-${idx}`}>
                  {idx > 0 ? " / " : ""}
                  {seg}
                </span>
              ))}
        </div>

        <div style={{ display: "flex", alignItems: "center", gap: "10px", flexShrink: 0 }}>
          {activeServerLang && (
            <span
              data-ol-editor-lsp-status="true"
              style={{
                display: "inline-flex",
                alignItems: "center",
                gap: "5px",
                paddingLeft: "6px",
                borderLeft: "1px solid var(--ol-line)",
              }}
            >
              {lspChecking ? (
                <span>LSP 检测中...</span>
              ) : activeLspStatus?.installed ? (
                <span
                  title={activeLspStatus.path ?? undefined}
                  style={{ display: "inline-flex", alignItems: "center", gap: "4px", color: "var(--ol-cool)" }}
                >
                  <span
                    aria-hidden="true"
                    style={{
                      width: "6px",
                      height: "6px",
                      borderRadius: "9999px",
                      background: "var(--ol-cool)",
                      display: "inline-block",
                    }}
                  />
                  <span>
                    LSP: {activeLspStatus.command || activeServerLang}
                    {activeLspRunning ? " · 运行中" : ""}
                  </span>
                </span>
              ) : activeLspStatus ? (
                <>
                  <span
                    title={activeLspStatus.installHint ?? `${activeServerLang} 语言服务未安装`}
                    style={{ color: "var(--ol-warning)" }}
                  >
                    LSP 未安装
                  </span>
                  <Button
                    type="button"
                    size="sm"
                    variant="ghost"
                    disabled={lspInstalling}
                    onClick={() => void handleInstallLsp()}
                    style={{ fontSize: "11px", padding: "1px 6px", height: "auto", color: "var(--ol-action)" }}
                  >
                    {lspInstalling ? "安装中..." : "安装"}
                  </Button>
                </>
              ) : lspError ? (
                <span title={lspError} style={{ color: "var(--ol-muted)" }}>
                  LSP 未连接
                </span>
              ) : null}
              {lspInstallNote && (
                <span style={{ color: "var(--ol-muted)" }}>{lspInstallNote}</span>
              )}
            </span>
          )}
        </div>
      </div>

      {/* 外部修改冲突提示条 */}
      {activeTab?.conflict && (
        <div
          role="alert"
          data-ol-editor-conflict="true"
          style={{
            display: "flex",
            flexWrap: "wrap",
            overflow: "auto",
            maxHeight: "45%",
            alignItems: "center",
            justifyContent: "space-between",
            gap: "8px",
            padding: "6px 10px",
            fontSize: "12px",
            background: "var(--ol-warning-bg)",
            borderBottom: "1px solid var(--ol-warning-border)",
            color: "var(--ol-ink)",
          }}
        >
          <span title={activeTab.conflict.message}>
            磁盘文件已被外部修改：{activeTab.conflict.message}
          </span>
          <div style={{ display: "flex", gap: "6px", flexShrink: 0 }}>
            <Button
              type="button"
              size="sm"
              variant="secondary"
              onClick={() => void handleReloadConflict(activeTab.path)}
            >
              重载磁盘
            </Button>
            <Button
              type="button"
              size="sm"
              variant="danger"
              onClick={() => void handleForceOverwrite(activeTab.id)}
            >
              强制覆盖
            </Button>
            <Button
              type="button"
              size="sm"
              variant="ghost"
              onClick={() => store.dismissConflict(activeTab.id)}
            >
              忽略
            </Button>
          </div>
        </div>
      )}

      {/* 编辑器宿主区 */}
      <div
        style={{
          position: "relative",
          flex: 1,
          minHeight: 0,
          minWidth: 0,
          width: "100%",
          overflow: "hidden",
        }}
      >
        {phase === "loading" && (
          <div
            data-ol-editor-skeleton="true"
            style={{
              position: "absolute",
              inset: 0,
              padding: "16px",
              display: "flex",
              flexDirection: "column",
              gap: "10px",
              background: "var(--ol-card)",
              zIndex: 1,
            }}
          >
            <div style={{ height: "12px", width: "42%", borderRadius: "4px", background: "var(--ol-soft)" }} />
            <div style={{ height: "12px", width: "68%", borderRadius: "4px", background: "var(--ol-soft)" }} />
            <div style={{ height: "12px", width: "54%", borderRadius: "4px", background: "var(--ol-soft)" }} />
          </div>
        )}

        <div
          ref={containerRef}
          style={{
            position: "absolute",
            inset: 0,
            width: "100%",
            height: "100%",
            overflow: "hidden",
            display: phase === "fallback" ? "none" : "block",
          }}
        />

        {phase === "fallback" && (
          <EditorFallback
            activeTab={activeTab}
            preferences={preferences}
            fallbackReason={fallbackReason}
            textareaRef={fallbackTextareaRef}
            onChange={(content) => {
              if (activeTab) {
                store.updateContent(activeTab.id, content);
              }
            }}
          />
        )}
      </div>
    </div>
  );
}

export function EditorPanel(props: EditorPanelProps) {
  return (
    <ErrorBoundary scope="editor-panel">
      <EditorPanelInner {...props} />
    </ErrorBoundary>
  );
}

export default EditorPanel;
