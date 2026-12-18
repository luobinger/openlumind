/**
 * 懒加载 Monaco 宿主与多标签代码编辑器视图。
 * - 严禁顶层静态导入 `monaco-editor`，仅使用 `import type` 与异步动态 `import("monaco-editor")`；
 * - 加载中展示骨架屏，加载失败或无 DOM 能力时优雅降级为受控 `<textarea>` 等宽代码编辑器；
 * - 外包独立 `<ErrorBoundary scope="editor-panel" />` 防止编辑器异常带崩主窗口；
 * - 零硬编码十六进制色值，全部消费 V3 语义 CSS 变量。
 */

import type * as Monaco from "monaco-editor";
import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
  type KeyboardEvent as ReactKeyboardEvent,
} from "react";
import { ErrorBoundary } from "../../shared/ErrorBoundary";
import { Button } from "../../shared/ui";
import { createEditorStore, type EditorStore, type EditorTabState } from "./editorStore";
import { createLspClient, type DiagnosticCounts, type LspClient } from "./lspClient";

export type MonacoModule = typeof Monaco;

export interface EditorPanelProps {
  readonly store?: EditorStore;
  readonly lspClient?: LspClient;
  readonly loadMonaco?: () => Promise<MonacoModule>;
  readonly ensureMonacoEnvironment?: () => void;
  readonly theme?: "light" | "dark";
  readonly className?: string;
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
  return import("monaco-editor");
}

function splitBreadcrumbSegments(filePath: string): readonly string[] {
  return filePath.replace(/\\/g, "/").split("/").filter(Boolean);
}

function EditorPanelInner({
  store: externalStore,
  lspClient: externalLspClient,
  loadMonaco = defaultLoadMonaco,
  ensureMonacoEnvironment,
  theme = "light",
  className,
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

  const containerRef = useRef<HTMLDivElement | null>(null);
  const monacoRef = useRef<MonacoModule | null>(null);
  const editorRef = useRef<Monaco.editor.IStandaloneCodeEditor | null>(null);
  const activeTabIdRef = useRef<string | null>(null);
  const suppressModelSyncRef = useRef(false);
  const themeRef = useRef<"light" | "dark">(theme);
  themeRef.current = theme;

  const [phase, setPhase] = useState<HostPhase>("loading");
  const [fallbackReason, setFallbackReason] = useState<string | null>(null);
  const [saveFeedback, setSaveFeedback] = useState<string | null>(null);

  activeTabIdRef.current = activeTab?.id ?? null;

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
        const instance = monaco.editor.create(containerRef.current, {
          value: "",
          language: "plaintext",
          theme: monacoTheme,
          automaticLayout: true,
          minimap: { enabled: false },
          fontSize: 13,
          lineNumbers: "on",
          scrollBeyondLastLine: false,
          tabSize: 2,
        });
        monaco.editor.setTheme?.(monacoTheme);
        editorRef.current = instance;

        const contentDisposable = instance.onDidChangeModelContent(() => {
          if (suppressModelSyncRef.current) {
            return;
          }
          const tabId = activeTabIdRef.current;
          if (!tabId) {
            return;
          }
          store.updateContent(tabId, instance.getValue());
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

        setPhase("monaco");
        setFallbackReason(null);

        let resizeObserver: ResizeObserver | null = null;
        if (typeof ResizeObserver !== "undefined" && containerRef.current) {
          resizeObserver = new ResizeObserver(() => {
            instance.layout();
          });
          resizeObserver.observe(containerRef.current);
        }

        return () => {
          resizeObserver?.disconnect();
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
      } finally {
        suppressModelSyncRef.current = false;
      }
    }
    if (model.getLanguageId() !== targetLanguage) {
      monaco.editor.setModelLanguage(model, targetLanguage);
    }
  }, [activeTab?.content, activeTab?.id, activeTab?.language, phase]);

  const handlePanelKeyDown = useCallback(
    (ev: ReactKeyboardEvent<HTMLDivElement>) => {
      if ((ev.metaKey || ev.ctrlKey) && ev.key.toLowerCase() === "s") {
        ev.preventDefault();
        void handleSaveActive();
      }
    },
    [handleSaveActive],
  );

  const breadcrumbs = activeTab ? splitBreadcrumbSegments(activeTab.path) : [];

  return (
    <div
      data-ol-editor-panel="true"
      onKeyDown={handlePanelKeyDown}
      className={className}
      style={{
        display: "flex",
        flexDirection: "column",
        height: "100%",
        width: "100%",
        minHeight: 0,
        minWidth: 0,
        background: "var(--ol-paper)",
        color: "var(--ol-text)",
        border: "1px solid var(--ol-line)",
        borderRadius: "8px",
        overflow: "hidden",
      }}
    >
      {/* 多标签栏 */}
      <div
        role="tablist"
        aria-label="已打开文件"
        style={{
          display: "flex",
          alignItems: "center",
          gap: "2px",
          padding: "4px 6px",
          background: "var(--ol-rail)",
          borderBottom: "1px solid var(--ol-line)",
          overflowX: "auto",
          minHeight: "36px",
        }}
      >
        {snapshot.tabs.length === 0 ? (
          <span
            style={{
              fontSize: "12px",
              color: "var(--ol-muted)",
              padding: "0 6px",
            }}
          >
            未打开文件
          </span>
        ) : (
          snapshot.tabs.map((tab) => {
            const isActive = tab.id === snapshot.activeTabId;
            return (
              <div
                key={tab.id}
                role="tab"
                aria-selected={isActive}
                onClick={() => store.activateTab(tab.id)}
                style={{
                  display: "inline-flex",
                  alignItems: "center",
                  gap: "6px",
                  padding: "4px 10px",
                  borderRadius: "6px",
                  cursor: "pointer",
                  fontSize: "12px",
                  whiteSpace: "nowrap",
                  background: isActive ? "var(--ol-card)" : "transparent",
                  color: isActive ? "var(--ol-ink)" : "var(--ol-muted)",
                  border: isActive
                    ? "1px solid var(--ol-line)"
                    : "1px solid transparent",
                }}
              >
                <span title={tab.path}>{tab.title}</span>
                {tab.dirty && (
                  <span
                    aria-label="未保存修改"
                    title="未保存修改"
                    style={{
                      width: "6px",
                      height: "6px",
                      borderRadius: "9999px",
                      background: "var(--accent-solid)",
                      display: "inline-block",
                    }}
                  />
                )}
                <button
                  type="button"
                  aria-label={`关闭 ${tab.title}`}
                  onClick={(ev) => {
                    ev.stopPropagation();
                    store.closeTab(tab.id);
                  }}
                  style={{
                    background: "transparent",
                    border: "none",
                    color: "var(--ol-muted)",
                    cursor: "pointer",
                    padding: "0 2px",
                    fontSize: "12px",
                    lineHeight: 1,
                  }}
                >
                  ×
                </button>
              </div>
            );
          })
        )}

        <div style={{ marginLeft: "auto", display: "flex", alignItems: "center", gap: "6px" }}>
          {saveFeedback && (
            <span style={{ fontSize: "11px", color: "var(--ol-muted)" }}>
              {saveFeedback}
            </span>
          )}
          <Button
            type="button"
            size="sm"
            variant="ghost"
            disabled={!activeTab || !activeTab.dirty}
            onClick={() => void handleSaveActive()}
          >
            保存
          </Button>
        </div>
      </div>

      {/* 面包屑与诊断计数条 */}
      <div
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
          {activeTab && (
            <>
              <span>{activeTab.language}</span>
              <span>
                Ln {activeTab.cursorLine}, Col {activeTab.cursorColumn}
              </span>
            </>
          )}
          <span
            data-ol-editor-diagnostics="true"
            style={{
              display: "inline-flex",
              alignItems: "center",
              gap: "6px",
            }}
          >
            <span style={{ color: activeCounts.error > 0 ? "var(--ol-danger)" : "inherit" }}>
              错误 {activeCounts.error}
            </span>
            <span style={{ color: activeCounts.warning > 0 ? "var(--ol-warning)" : "inherit" }}>
              警告 {activeCounts.warning}
            </span>
          </span>
        </div>
      </div>

      {/* 外部修改冲突提示条 */}
      {activeTab?.conflict && (
        <div
          role="alert"
          style={{
            display: "flex",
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
          <span>文件已在磁盘上被外部修改：{activeTab.conflict.message}</span>
          <div style={{ display: "flex", gap: "6px" }}>
            <Button
              type="button"
              size="sm"
              variant="secondary"
              onClick={() => void store.reloadTab(activeTab.id)}
            >
              重新加载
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
          <div
            style={{
              display: "flex",
              flexDirection: "column",
              height: "100%",
              width: "100%",
            }}
          >
            {fallbackReason && (
              <div
                style={{
                  padding: "4px 10px",
                  fontSize: "11px",
                  color: "var(--ol-muted)",
                  background: "var(--ol-soft)",
                  borderBottom: "1px solid var(--ol-line)",
                }}
              >
                降级等宽编辑器：{fallbackReason}
              </div>
            )}
            <textarea
              data-ol-editor-fallback="textarea"
              aria-label="代码编辑器"
              value={activeTab?.content ?? ""}
              disabled={!activeTab}
              onChange={(ev) => {
                if (activeTab) {
                  store.updateContent(activeTab.id, ev.target.value);
                }
              }}
              style={{
                flex: 1,
                width: "100%",
                resize: "none",
                border: "none",
                outline: "none",
                padding: "12px 14px",
                fontFamily: "var(--ol-mono)",
                fontSize: "13px",
                lineHeight: 1.6,
                background: "var(--ol-card)",
                color: "var(--ol-ink)",
              }}
            />
          </div>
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
