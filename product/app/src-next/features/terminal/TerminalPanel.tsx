/**
 * 交互终端面板组件（按需懒加载 `@xterm/xterm` + Fit/WebLinks/WebGL + `ErrorBoundary` 故障隔离）。
 * - 严禁顶层静态导入 `@xterm/*`，全部通过动态 `import(...)` 按需拆包至 `vendor-terminal`；
 * - 尝试挂载 `WebglAddon`，在上下文丢失或浏览器不支持时静默降级至 Canvas/DOM 渲染器；
 * - 无 Tauri 桌面后端时同样挂载空 xterm，不写入模拟输出或预览提示；
 * - 全部颜色消费 CSS 语义变量，零硬编码十六进制色值、零原生 HTML 注入。
 */

import type { FitAddon } from "@xterm/addon-fit";
import { defaultEditor, type EditorPreferences } from "../../core/storage/editorPreferences";
import type { WebLinksAddon } from "@xterm/addon-web-links";
import type { WebglAddon } from "@xterm/addon-webgl";
import type { ITheme, Terminal } from "@xterm/xterm";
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
import { SolarIcon } from "../../shared/icons/solarIcons";
import { isImeComposing } from "../../shared/keyboard";
import { Button } from "../../shared/ui";
import { TerminalStore, type TerminalSessionSnapshot } from "./terminalStore";

export interface LoadedTerminalRuntime {
  readonly xterm: { readonly Terminal: typeof Terminal };
  readonly fitAddon: { readonly FitAddon: typeof FitAddon };
  readonly webLinksAddon: { readonly WebLinksAddon: typeof WebLinksAddon };
  readonly webglAddon: { readonly WebglAddon: typeof WebglAddon };
}

export type TerminalRendererMode = "loading" | "webgl" | "dom";

export interface TerminalPanelProps {
  readonly preferences?: EditorPreferences;
  readonly store?: TerminalStore;
  readonly loadRuntime?: () => Promise<LoadedTerminalRuntime>;
  readonly maximized?: boolean;
  readonly onToggleMaximize?: () => void;
  readonly className?: string;
  readonly onClose?: () => void;
}

const MONO_FONT_STACK =
  "SF Mono, ui-monospace, SFMono-Regular, Menlo, JetBrains Mono, Consolas, " +
  "PingFang SC, Microsoft YaHei UI, Microsoft YaHei, Noto Sans CJK SC, Source Han Sans SC, monospace";

async function loadTerminalRuntimeDefault(): Promise<LoadedTerminalRuntime> {
  const [xterm, fitAddon, webLinksAddon, webglAddon] = await Promise.all([
    import("@xterm/xterm"),
    import("@xterm/addon-fit"),
    import("@xterm/addon-web-links"),
    import("@xterm/addon-webgl"),
  ]);
  try {
    await import("@xterm/xterm/css/xterm.css");
  } catch {
    // 忽略无样式加载器的测试环境
  }
  return { xterm, fitAddon, webLinksAddon, webglAddon };
}

function readCssVar(style: CSSStyleDeclaration, name: string): string | undefined {
  const value = style.getPropertyValue(name).trim();
  return value.length > 0 ? value : undefined;
}

type XtermThemeKey =
  | "background"
  | "foreground"
  | "cursor"
  | "cursorAccent"
  | "selectionBackground"
  | "selectionForeground"
  | "black"
  | "red"
  | "green"
  | "yellow"
  | "blue"
  | "magenta"
  | "cyan"
  | "white"
  | "brightBlack"
  | "brightRed"
  | "brightGreen"
  | "brightYellow"
  | "brightBlue"
  | "brightMagenta"
  | "brightCyan"
  | "brightWhite";

const XTERM_THEME_CSS_VARS: ReadonlyArray<readonly [XtermThemeKey, string]> = [
  ["background", "--term-xterm-bg"],
  ["foreground", "--term-xterm-fg"],
  ["cursor", "--term-xterm-cursor"],
  ["cursorAccent", "--term-xterm-cursor-accent"],
  ["selectionBackground", "--term-xterm-selection-bg"],
  ["selectionForeground", "--term-xterm-selection-fg"],
  ["black", "--term-xterm-black"],
  ["red", "--term-xterm-red"],
  ["green", "--term-xterm-green"],
  ["yellow", "--term-xterm-yellow"],
  ["blue", "--term-xterm-blue"],
  ["magenta", "--term-xterm-magenta"],
  ["cyan", "--term-xterm-cyan"],
  ["white", "--term-xterm-white"],
  ["brightBlack", "--term-xterm-bright-black"],
  ["brightRed", "--term-xterm-bright-red"],
  ["brightGreen", "--term-xterm-bright-green"],
  ["brightYellow", "--term-xterm-bright-yellow"],
  ["brightBlue", "--term-xterm-bright-blue"],
  ["brightMagenta", "--term-xterm-bright-magenta"],
  ["brightCyan", "--term-xterm-bright-cyan"],
  ["brightWhite", "--term-xterm-bright-white"],
];

function buildXtermThemeFromCss(el: HTMLElement): ITheme {
  if (typeof getComputedStyle !== "function") {
    return {};
  }
  const style = getComputedStyle(el);
  const theme: ITheme = {};
  for (const [key, cssVar] of XTERM_THEME_CSS_VARS) {
    const value = readCssVar(style, cssVar);
    if (value) {
      theme[key] = value;
    }
  }
  return theme;
}

interface TerminalViewportProps {
  readonly sessionId: string;
  readonly store: TerminalStore;
  readonly loadRuntime: () => Promise<LoadedTerminalRuntime>;
  readonly preferences: EditorPreferences;
  readonly onRendererMode: (mode: TerminalRendererMode) => void;
  readonly onRuntimeError: (error: string | null) => void;
}

function TerminalViewport({
  sessionId,
  store,
  loadRuntime,
  preferences,
  onRendererMode,
  onRuntimeError,
}: TerminalViewportProps) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const currentPrefs = useRef(preferences);
  currentPrefs.current = preferences;
  const refreshDisplay = useRef<(() => void) | null>(null);

  useEffect(() => {
    refreshDisplay.current?.();
  }, [preferences.terminalFontSize, preferences.terminalLineHeight, preferences.scrollback]);

  useEffect(() => {
    const container = containerRef.current;
    if (!container || !sessionId) {
      return;
    }

    let cancelled = false;
    let term: Terminal | null = null;
    let fitAddon: FitAddon | null = null;
    let webglAddon: WebglAddon | null = null;
    let resizeObserver: ResizeObserver | null = null;
    let outputSub: { dispose(): void } | null = null;
    let dataSub: { dispose(): void } | null = null;
    let resizeSub: { dispose(): void } | null = null;

    onRendererMode("loading");
    onRuntimeError(null);

    void loadRuntime()
      .then((runtime) => {
        if (cancelled || !containerRef.current) {
          return;
        }

        const nextTerm = new runtime.xterm.Terminal({
          fontSize: currentPrefs.current.terminalFontSize,
          fontFamily: MONO_FONT_STACK,
          fontWeight: "normal",
          fontWeightBold: "bold",
          lineHeight: currentPrefs.current.terminalLineHeight,
          letterSpacing: 0.2,
          theme: buildXtermThemeFromCss(container),
          cursorBlink: true,
          cursorStyle: "bar",
          cursorWidth: 2,
          scrollback: currentPrefs.current.scrollback,
          allowProposedApi: true,
          drawBoldTextInBrightColors: false,
          minimumContrastRatio: 4.5,
        });

        const nextFit = new runtime.fitAddon.FitAddon();
        const nextLinks = new runtime.webLinksAddon.WebLinksAddon();
        nextTerm.loadAddon(nextFit);
        nextTerm.loadAddon(nextLinks);
        nextTerm.open(container);

        try {
          const nextWebgl = new runtime.webglAddon.WebglAddon();
          nextWebgl.onContextLoss(() => {
            try {
              nextWebgl.dispose();
            } catch {
              // ignore dispose error on context loss
            }
            if (!cancelled) {
              onRendererMode("dom");
            }
          });
          nextTerm.loadAddon(nextWebgl);
          webglAddon = nextWebgl;
          onRendererMode("webgl");
        } catch {
          // 浏览器不支持 WebGL 或上下文受限时静默降级至 Canvas/DOM
          onRendererMode("dom");
        }

        const existingRaw = store.getRawBuffer(sessionId);
        if (existingRaw) {
          nextTerm.write(existingRaw);
        }

        const syncFit = () => {
          if (cancelled) {
            return;
          }
          try {
            if (container.clientWidth > 4 && container.clientHeight > 4) {
              nextFit.fit();
              store.resizeSession(sessionId, nextTerm.cols, nextTerm.rows);
            }
          } catch {
            // 面板折叠或未布局完成时忽略 fit 异常
          }
        };

        refreshDisplay.current = () => {
          const prefs = currentPrefs.current;
          nextTerm.options = {
            fontSize: prefs.terminalFontSize,
            lineHeight: prefs.terminalLineHeight,
            scrollback: prefs.scrollback,
          };
          syncFit();
        };
        syncFit();

        if (typeof ResizeObserver !== "undefined") {
          resizeObserver = new ResizeObserver(() => {
            syncFit();
          });
          resizeObserver.observe(container);
        }

        dataSub = nextTerm.onData((data) => {
          void store.writeInput(sessionId, data);
        });
        resizeSub = nextTerm.onResize(({ cols, rows }) => {
          store.resizeSession(sessionId, cols, rows);
        });
        outputSub = store.onOutput(sessionId, (chunk) => {
          nextTerm.write(chunk);
        });

        term = nextTerm;
        fitAddon = nextFit;
      })
      .catch((err) => {
        if (!cancelled) {
          onRuntimeError(err instanceof Error ? err.message : String(err));
          onRendererMode("dom");
        }
      });

    return () => {
      cancelled = true;
      refreshDisplay.current = null;
      outputSub?.dispose();
      dataSub?.dispose();
      resizeSub?.dispose();
      resizeObserver?.disconnect();
      try {
        webglAddon?.dispose();
      } catch {
        // ignore
      }
      try {
        fitAddon?.dispose();
      } catch {
        // ignore
      }
      try {
        term?.dispose();
      } catch {
        // ignore
      }
      container.replaceChildren();
    };
  }, [loadRuntime, onRendererMode, onRuntimeError, sessionId, store]);

  return (
    <div
      ref={containerRef}
      data-ol-terminal-viewport
      className="terminal-panel__instance"
    />
  );
}

function TerminalPanelInner({
  preferences = defaultEditor,
  store: externalStore,
  loadRuntime = loadTerminalRuntimeDefault,
  maximized: controlledMaximized,
  onToggleMaximize,
  className = "",
  onClose,
}: TerminalPanelProps) {
  const internalStore = useMemo(
    () => (externalStore ? null : new TerminalStore()),
    [externalStore],
  );
  const store = externalStore ?? internalStore!;

  useEffect(() => {
    void store.bootstrap();
    return () => {
      if (internalStore) {
        internalStore.dispose();
      }
    };
  }, [store, internalStore]);

  const snapshot = useSyncExternalStore(store.subscribe, store.getSnapshot, store.getSnapshot);
  const activeSession: TerminalSessionSnapshot | null = useMemo(() => {
    if (!snapshot.activeSessionId) {
      return snapshot.sessions[0] ?? null;
    }
    return (
      snapshot.sessions.find((s) => s.id === snapshot.activeSessionId) ??
      snapshot.sessions[0] ??
      null
    );
  }, [snapshot]);

  const [rendererMode, setRendererMode] = useState<TerminalRendererMode>("loading");
  const [runtimeError, setRuntimeError] = useState<string | null>(null);
  const [renamingId, setRenamingId] = useState<string | null>(null);
  const [renameDraft, setRenameDraft] = useState("");
  const [syncingRevive, setSyncingRevive] = useState(false);
  const [splitPair, setSplitPair] = useState<readonly [string, string] | null>(null);
  const [localMaximized, setLocalMaximized] = useState(false);

  const activeSessionId = activeSession?.id ?? null;
  const maximized = controlledMaximized ?? localMaximized;

  const validSplitPair = useMemo<readonly [string, string] | null>(() => {
    if (!splitPair) return null;
    const [leftId, rightId] = splitPair;
    if (!leftId || !rightId || leftId === rightId) return null;
    const ids = new Set(snapshot.sessions.map((s) => s.id));
    return ids.has(leftId) && ids.has(rightId) ? splitPair : null;
  }, [snapshot.sessions, splitPair]);

  const isSplit = validSplitPair !== null;

  useEffect(() => {
    if (splitPair && !validSplitPair) {
      setSplitPair(null);
    }
  }, [splitPair, validSplitPair]);

  useEffect(() => {
    if (!activeSessionId || !validSplitPair) return;
    if (validSplitPair[0] !== activeSessionId && validSplitPair[1] !== activeSessionId) {
      setSplitPair([validSplitPair[0], activeSessionId]);
    }
  }, [activeSessionId, validSplitPair]);

  const handleCreateTerminal = useCallback(() => {
    const targetCwd = snapshot.defaultCwd || activeSession?.cwd || undefined;
    void store.createSession(targetCwd ? { cwd: targetCwd } : {});
  }, [activeSession?.cwd, snapshot.defaultCwd, store]);

  const handleToggleSplit = useCallback(async () => {
    if (isSplit) {
      setSplitPair(null);
      return;
    }
    const targetCwd = snapshot.defaultCwd || activeSession?.cwd || undefined;
    if (snapshot.sessions.length >= 2) {
      const currentId = activeSession?.id ?? snapshot.sessions[0]!.id;
      const other = snapshot.sessions.find((s) => s.id !== currentId);
      if (other) {
        setSplitPair([currentId, other.id]);
      }
      return;
    }
    if (snapshot.sessions.length === 1) {
      const firstId = snapshot.sessions[0]!.id;
      const createdId = await store.createSession(targetCwd ? { cwd: targetCwd } : {});
      if (createdId && createdId !== firstId) {
        setSplitPair([firstId, createdId]);
      }
      return;
    }
    await store.createSession(targetCwd ? { cwd: targetCwd } : {});
  }, [activeSession?.cwd, activeSession?.id, isSplit, snapshot.defaultCwd, snapshot.sessions, store]);

  const handleToggleMaximize = useCallback(() => {
    if (onToggleMaximize) {
      onToggleMaximize();
      return;
    }
    setLocalMaximized((prev) => !prev);
  }, [onToggleMaximize]);

  const handleStartRename = useCallback((session: TerminalSessionSnapshot) => {
    setRenamingId(session.id);
    setRenameDraft(session.label);
  }, []);

  const handleCommitRename = useCallback(() => {
    if (renamingId && renameDraft.trim()) {
      void store.renameSession(renamingId, renameDraft);
    }
    setRenamingId(null);
    setRenameDraft("");
  }, [renameDraft, renamingId, store]);

  const handleCancelRename = useCallback(() => {
    setRenamingId(null);
    setRenameDraft("");
  }, []);

  const handleSyncRevive = useCallback(() => {
    setSyncingRevive(true);
    void store.syncReviveAndAdopt().finally(() => {
      setSyncingRevive(false);
    });
  }, [store]);

  const handleClose = useCallback(() => {
    setLocalMaximized(false);
    onClose?.();
  }, [onClose]);

  const handlePanelKeyDown = useCallback(
    (ev: ReactKeyboardEvent<HTMLElement>) => {
      if (renamingId) {
        return;
      }
      const mod = ev.metaKey || ev.ctrlKey;
      if (mod && ev.key.toLowerCase() === "t") {
        ev.preventDefault();
        handleCreateTerminal();
        return;
      }
      if (mod && ev.key.toLowerCase() === "w" && activeSession) {
        ev.preventDefault();
        void store.closeSession(activeSession.id);
        return;
      }
      if (mod && ev.key.toLowerCase() === "k" && activeSession) {
        ev.preventDefault();
        store.clearOutput(activeSession.id);
        return;
      }
      if (ev.key === "F2" && activeSession) {
        ev.preventDefault();
        handleStartRename(activeSession);
        return;
      }
      if (mod && ev.shiftKey && (ev.key === "]" || ev.key === "[") && snapshot.sessions.length > 1) {
        ev.preventDefault();
        const curIdx = snapshot.sessions.findIndex((s) => s.id === activeSession?.id);
        const delta = ev.key === "]" ? 1 : -1;
        const nextIdx = (curIdx + delta + snapshot.sessions.length) % snapshot.sessions.length;
        const nextSession = snapshot.sessions[nextIdx];
        if (nextSession) {
          store.switchSession(nextSession.id);
        }
      }
    },
    [activeSession, handleCreateTerminal, handleStartRename, renamingId, snapshot.sessions, store],
  );

  return (
    <div
      id="terminalPanel"
      aria-label="交互终端面板"
      data-ol-terminal-panel
      data-terminal-renderer={rendererMode}
      data-ol-terminal-maximized={maximized ? "true" : undefined}
      tabIndex={-1}
      onKeyDown={handlePanelKeyDown}
      className={`terminal-panel ${className}`}
    >
      <div className="terminal-panel__head">
        <div id="termTabBar" className="term-tabs" role="tablist" aria-label="终端会话标签">
          {snapshot.sessions.map((session) => {
            const isActive = activeSession?.id === session.id;
            const isRenaming = renamingId === session.id;
            return (
              <button
                key={session.id}
                type="button"
                role="tab"
                aria-selected={isActive}
                title={session.label}
                className={`term-tab${isActive ? " is-active" : ""}${isRenaming ? " term-tab--editing" : ""}${session.termtask.isActive ? " is-running" : ""}`}
                onClick={() => store.switchSession(session.id)}
                onDoubleClick={() => handleStartRename(session)}
              >
                <SolarIcon name="terminal" size={14} className="term-tab__icon" />
                <span className="term-tab__live" aria-hidden="true" />
                {isRenaming ? (
                  <input
                    type="text"
                    autoFocus
                    aria-label={`重命名 ${session.label}`}
                    value={renameDraft}
                    onChange={(e) => setRenameDraft(e.target.value)}
                    onBlur={handleCommitRename}
                    onKeyDown={(e) => {
                      e.stopPropagation();
                      if (isImeComposing(e)) return;
                      if (e.key === "Enter") {
                        handleCommitRename();
                      } else if (e.key === "Escape") {
                        handleCancelRename();
                      }
                    }}
                    className="term-tab__rename"
                  />
                ) : (
                  <span className="term-tab__label">{session.label}</span>
                )}
                <span
                  role="button"
                  tabIndex={0}
                  title="关闭"
                  aria-label="关闭终端"
                  className="term-tab__x"
                  onClick={(e) => {
                    e.stopPropagation();
                    void store.closeSession(session.id);
                  }}
                  onKeyDown={(e) => {
                    if (e.key === "Enter" || e.key === " ") {
                      e.preventDefault();
                      e.stopPropagation();
                      void store.closeSession(session.id);
                    }
                  }}
                >
                  <svg
                    viewBox="0 0 16 16"
                    width="11"
                    height="11"
                    fill="none"
                    stroke="currentColor"
                    strokeWidth="1.4"
                    strokeLinecap="round"
                    aria-hidden="true"
                  >
                    <path d="M4.5 4.5l7 7M11.5 4.5l-7 7" />
                  </svg>
                </span>
              </button>
            );
          })}
          {snapshot.sessions.length === 0 && (
            <span className="term-tabs__empty">暂无活动终端</span>
          )}
        </div>

        <div className="terminal-panel__actions">
          <button
            id="termSplitBtn"
            type="button"
            className="terminal-panel__action"
            title={isSplit ? "取消拆分终端" : "拆分终端"}
            aria-label={isSplit ? "取消拆分终端" : "拆分终端"}
            aria-pressed={isSplit}
            onClick={() => void handleToggleSplit()}
          >
            <svg
              viewBox="0 0 16 16"
              fill="none"
              stroke="currentColor"
              strokeWidth="1.3"
              strokeLinecap="round"
              strokeLinejoin="round"
              aria-hidden="true"
            >
              <rect x="2" y="2" width="12" height="12" rx="1.5" />
              <line x1="8" y1="2" x2="8" y2="14" />
            </svg>
          </button>
          <button
            id="termNewBtn"
            type="button"
            className="terminal-panel__action"
            title="新建终端"
            aria-label="新建终端"
            onClick={handleCreateTerminal}
          >
            <svg
              viewBox="0 0 16 16"
              fill="none"
              stroke="currentColor"
              strokeWidth="1.3"
              strokeLinecap="round"
              aria-hidden="true"
            >
              <path d="M8 3v10M3 8h10" />
            </svg>
          </button>
          <button
            id="termMaxBtn"
            type="button"
            className="terminal-panel__action"
            title={maximized ? "还原面板尺寸" : "最大化面板"}
            aria-label={maximized ? "还原面板尺寸" : "最大化面板"}
            aria-pressed={maximized}
            onClick={handleToggleMaximize}
          >
            <svg
              viewBox="0 0 16 16"
              fill="none"
              stroke="currentColor"
              strokeWidth="1.3"
              strokeLinecap="round"
              strokeLinejoin="round"
              aria-hidden="true"
            >
              <rect x="3" y="3" width="10" height="10" rx="1.5" />
            </svg>
          </button>
          <button
            id="terminalClose"
            type="button"
            className="terminal-panel__action terminal-panel__action--close"
            title="隐藏面板 (⌃`)"
            aria-label="隐藏面板 (⌃`)"
            onClick={handleClose}
          >
            <svg
              viewBox="0 0 16 16"
              fill="none"
              stroke="currentColor"
              strokeWidth="1.4"
              strokeLinecap="round"
              aria-hidden="true"
            >
              <path d="M4.5 4.5l7 7M11.5 4.5l-7 7" />
            </svg>
          </button>
        </div>
      </div>

      {/* Revive / Adopt 恢复提示条 */}
      {snapshot.reviveBannerVisible && (snapshot.reviveCount > 0 || snapshot.adoptedCount > 0) && (
        <div
          role="status"
          data-ol-terminal-revive-banner
          className="flex flex-wrap items-center justify-between gap-2 border-b border-[var(--ol-line)] bg-[var(--ol-cool-bg)] px-3 py-1.5 text-[11px] text-[var(--ol-ink)]"
        >
          <span>
            {snapshot.adoptedCount > 0 ? `已接管 ${snapshot.adoptedCount} 个运行中终端` : ""}
            {snapshot.adoptedCount > 0 && snapshot.reviveCount > 0 ? "，" : ""}
            {snapshot.reviveCount > 0 ? `已恢复 ${snapshot.reviveCount} 个重启前历史输出` : ""}
          </span>
          <div className="flex items-center gap-1.5">
            {snapshot.desktopRuntime && (
              <Button
                size="sm"
                variant="ghost"
                disabled={syncingRevive}
                onClick={handleSyncRevive}
              >
                {syncingRevive ? "扫描中..." : "重新扫描"}
              </Button>
            )}
            <Button
              size="sm"
              variant="ghost"
              onClick={() => store.dismissReviveBanner()}
            >
              知道了
            </Button>
          </div>
        </div>
      )}

      {/* 终端视口：空态引导 / 真实 xterm */}
      <div id="terminalBody" className="terminal-panel__body">
        {snapshot.sessions.length === 0 ? (
          <div
            data-ol-terminal-empty
            className="flex h-full flex-col items-center justify-center gap-3 p-6 text-center"
          >
            <div className="text-sm font-medium text-[var(--ol-ink)]">暂无打开的终端会话</div>
            <div className="max-w-[420px] truncate font-[var(--ol-mono)] text-xs text-[var(--ol-muted)]">
              默认工作目录：{snapshot.defaultCwd || "用户主目录 (~)"}
            </div>
            <div className="flex items-center gap-2">
              <Button size="sm" variant="primary" onClick={handleCreateTerminal}>
                新建终端（当前项目目录）
              </Button>
              {snapshot.desktopRuntime && (
                <Button size="sm" variant="ghost" disabled={syncingRevive} onClick={handleSyncRevive}>
                  {syncingRevive ? "恢复中..." : "检查可恢复终端"}
                </Button>
              )}
            </div>
          </div>
        ) : runtimeError ? (
          <div className="flex h-full items-center justify-center p-4 text-xs text-[var(--ol-danger)]">
            终端运行时加载失败：{runtimeError}
          </div>
        ) : validSplitPair ? (
          <div data-ol-terminal-split="true" className="terminal-panel__split-grid">
            {validSplitPair.map((paneId) => (
              <div
                key={paneId}
                className="terminal-panel__pane"
                data-active={paneId === activeSessionId ? "true" : undefined}
                onMouseDown={() => {
                  if (paneId !== activeSessionId) {
                    store.switchSession(paneId);
                  }
                }}
              >
                <TerminalViewport
                  sessionId={paneId}
                  store={store}
                  loadRuntime={loadRuntime}
                  preferences={preferences}
                  onRendererMode={setRendererMode}
                  onRuntimeError={setRuntimeError}
                />
              </div>
            ))}
          </div>
        ) : activeSessionId ? (
          <TerminalViewport
            sessionId={activeSessionId}
            store={store}
            loadRuntime={loadRuntime}
            preferences={preferences}
            onRendererMode={setRendererMode}
            onRuntimeError={setRuntimeError}
          />
        ) : null}
      </div>
    </div>
  );
}

export function TerminalPanel(props: TerminalPanelProps) {
  return (
    <ErrorBoundary scope="terminal-panel">
      <TerminalPanelInner {...props} />
    </ErrorBoundary>
  );
}
