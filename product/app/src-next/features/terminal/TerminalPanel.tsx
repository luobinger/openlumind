/**
 * 交互终端面板组件（按需懒加载 `@xterm/xterm` + Fit/WebLinks/WebGL + `ErrorBoundary` 故障隔离）。
 * - 严禁顶层静态导入 `@xterm/*`，全部通过动态 `import(...)` 按需拆包至 `vendor-terminal`；
 * - 尝试挂载 `WebglAddon`，在上下文丢失或浏览器不支持时静默降级至 Canvas/DOM 渲染器；
 * - 无 Tauri 桌面后端时展示可读只读模拟终端缓冲与状态提示；
 * - 全部颜色消费 CSS 语义变量，零硬编码十六进制色值、零原生 HTML 注入。
 */

import type { FitAddon } from "@xterm/addon-fit";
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
import { Badge, Button, type BadgeProps } from "../../shared/ui";
import { TerminalStore, type TerminalSessionSnapshot } from "./terminalStore";
import type { TermtaskBadgeTone } from "./termtaskStatus";

export interface LoadedTerminalRuntime {
  readonly xterm: { readonly Terminal: typeof Terminal };
  readonly fitAddon: { readonly FitAddon: typeof FitAddon };
  readonly webLinksAddon: { readonly WebLinksAddon: typeof WebLinksAddon };
  readonly webglAddon: { readonly WebglAddon: typeof WebglAddon };
}

export type TerminalRendererMode = "loading" | "webgl" | "dom" | "preview";

export interface TerminalPanelProps {
  readonly store?: TerminalStore;
  readonly loadRuntime?: () => Promise<LoadedTerminalRuntime>;
  readonly className?: string;
}

const MONO_FONT_STACK =
  "'SF Mono', Menlo, ui-monospace, 'JetBrains Mono', Consolas, " +
  "'PingFang SC', 'Microsoft YaHei UI', 'Microsoft YaHei', 'Noto Sans CJK SC', monospace";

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

function buildXtermThemeFromCss(el: HTMLElement): ITheme {
  if (typeof getComputedStyle !== "function") {
    return {};
  }
  const style = getComputedStyle(el);
  const theme: ITheme = {};
  const bg = readCssVar(style, "--ol-paper");
  const fg = readCssVar(style, "--ol-ink");
  const cursor = readCssVar(style, "--ol-cool");
  const selection = readCssVar(style, "--ol-selected");
  const red = readCssVar(style, "--ol-danger");
  const green = readCssVar(style, "--ol-success");
  const yellow = readCssVar(style, "--ol-warning");
  const blue = readCssVar(style, "--ol-cool");
  const magenta = readCssVar(style, "--ol-warm");
  const brightBlack = readCssVar(style, "--ol-muted");

  if (bg) theme.background = bg;
  if (fg) theme.foreground = fg;
  if (cursor) theme.cursor = cursor;
  if (selection) theme.selectionBackground = selection;
  if (red) theme.red = red;
  if (green) theme.green = green;
  if (yellow) theme.yellow = yellow;
  if (blue) theme.blue = blue;
  if (magenta) theme.magenta = magenta;
  if (brightBlack) theme.brightBlack = brightBlack;
  return theme;
}

function mapToneToBadgeVariant(tone: TermtaskBadgeTone): BadgeProps["variant"] {
  switch (tone) {
    case "accent":
      return "accent";
    case "success":
      return "success";
    case "warning":
      return "warning";
    case "danger":
      return "danger";
    default:
      return "muted";
  }
}

function renderRendererLabel(mode: TerminalRendererMode): string {
  switch (mode) {
    case "webgl":
      return "WebGL";
    case "dom":
      return "Canvas/DOM";
    case "preview":
      return "只读预览";
    default:
      return "加载中";
  }
}

function TerminalPanelInner({
  store: externalStore,
  loadRuntime = loadTerminalRuntimeDefault,
  className = "",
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

  const containerRef = useRef<HTMLDivElement | null>(null);
  const [rendererMode, setRendererMode] = useState<TerminalRendererMode>(
    snapshot.desktopRuntime ? "loading" : "preview",
  );
  const [runtimeError, setRuntimeError] = useState<string | null>(null);
  const [renamingId, setRenamingId] = useState<string | null>(null);
  const [renameDraft, setRenameDraft] = useState("");
  const [syncingRevive, setSyncingRevive] = useState(false);

  const activeSessionId = activeSession?.id ?? null;

  useEffect(() => {
    if (!snapshot.desktopRuntime) {
      setRendererMode("preview");
      return;
    }
    const container = containerRef.current;
    if (!container || !activeSessionId) {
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

    setRendererMode("loading");
    setRuntimeError(null);

    void loadRuntime()
      .then((runtime) => {
        if (cancelled || !containerRef.current) {
          return;
        }

        const nextTerm = new runtime.xterm.Terminal({
          fontSize: 13,
          fontFamily: MONO_FONT_STACK,
          lineHeight: 1.4,
          letterSpacing: 0.2,
          cursorBlink: true,
          cursorStyle: "bar",
          cursorWidth: 2,
          scrollback: 4000,
          allowProposedApi: true,
          minimumContrastRatio: 4.5,
          theme: buildXtermThemeFromCss(container),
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
              setRendererMode("dom");
            }
          });
          nextTerm.loadAddon(nextWebgl);
          webglAddon = nextWebgl;
          setRendererMode("webgl");
        } catch {
          // 浏览器不支持 WebGL 或上下文受限时静默降级至 Canvas/DOM
          setRendererMode("dom");
        }

        const existingRaw = store.getRawBuffer(activeSessionId);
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
              store.resizeSession(activeSessionId, nextTerm.cols, nextTerm.rows);
            }
          } catch {
            // 面板折叠或未布局完成时忽略 fit 异常
          }
        };

        syncFit();

        if (typeof ResizeObserver !== "undefined") {
          resizeObserver = new ResizeObserver(() => {
            syncFit();
          });
          resizeObserver.observe(container);
        }

        dataSub = nextTerm.onData((data) => {
          void store.writeInput(activeSessionId, data);
        });
        resizeSub = nextTerm.onResize(({ cols, rows }) => {
          store.resizeSession(activeSessionId, cols, rows);
        });
        outputSub = store.onOutput(activeSessionId, (chunk) => {
          nextTerm.write(chunk);
        });

        term = nextTerm;
        fitAddon = nextFit;
      })
      .catch((err) => {
        if (!cancelled) {
          setRuntimeError(err instanceof Error ? err.message : String(err));
          setRendererMode("dom");
        }
      });

    return () => {
      cancelled = true;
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
  }, [activeSessionId, loadRuntime, snapshot.desktopRuntime, store]);

  const handleCreateTerminal = useCallback(() => {
    const targetCwd = snapshot.defaultCwd || activeSession?.cwd || undefined;
    void store.createSession(targetCwd ? { cwd: targetCwd } : {});
  }, [activeSession?.cwd, snapshot.defaultCwd, store]);

  const handleClear = useCallback(() => {
    if (activeSession) {
      store.clearOutput(activeSession.id);
    }
  }, [activeSession, store]);

  const handleToggleFlow = useCallback(() => {
    if (activeSession) {
      void store.setFlowPaused(activeSession.id, !activeSession.paused);
    }
  }, [activeSession, store]);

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
    <section
      aria-label="交互终端面板"
      data-ol-terminal-panel
      tabIndex={-1}
      onKeyDown={handlePanelKeyDown}
      className={`flex h-full min-h-[220px] flex-col overflow-hidden rounded-[var(--ol-radius)] border border-[var(--ol-line)] bg-[var(--ol-sheet)] text-[var(--ol-ink)] outline-none ${className}`}
    >
      {/* 顶部标签条与操作栏 */}
      <header className="flex items-center justify-between gap-2 border-b border-[var(--ol-line)] bg-[var(--ol-well)] px-2.5 py-1.5">
        <div
          role="tablist"
          aria-label="终端会话标签"
          className="flex min-w-0 flex-1 items-center gap-1 overflow-x-auto"
        >
          {snapshot.sessions.map((session) => {
            const isActive = activeSession?.id === session.id;
            const isRenaming = renamingId === session.id;
            return (
              <div
                key={session.id}
                role="tab"
                aria-selected={isActive}
                className={`group flex max-w-[190px] shrink-0 items-center gap-1.5 rounded-[var(--ol-radius)] border px-2 py-1 text-xs transition-colors ${
                  isActive
                    ? "border-[var(--ol-line)] bg-[var(--ol-selected)] text-[var(--ol-ink)] font-medium"
                    : "border-transparent bg-transparent text-[var(--ol-muted)] hover:bg-[var(--ol-hover)] hover:text-[var(--ol-ink)]"
                }`}
              >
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
                      if (e.key === "Enter") {
                        handleCommitRename();
                      } else if (e.key === "Escape") {
                        handleCancelRename();
                      }
                    }}
                    className="w-28 rounded border border-[var(--ol-line)] bg-[var(--ol-card)] px-1 py-0.5 text-xs text-[var(--ol-ink)] outline-none"
                  />
                ) : (
                  <button
                    type="button"
                    title="双击或按 F2 重命名"
                    onClick={() => store.switchSession(session.id)}
                    onDoubleClick={() => handleStartRename(session)}
                    className="flex min-w-0 flex-1 items-center gap-1.5 truncate text-left cursor-pointer"
                  >
                    <span
                      aria-hidden="true"
                      className={`h-1.5 w-1.5 shrink-0 rounded-full ${
                        session.termtask.isError
                          ? "bg-[var(--ol-danger)]"
                          : session.termtask.isActive
                            ? "bg-[var(--ol-cool)]"
                            : "bg-[var(--ol-muted)]"
                      }`}
                    />
                    <span className="truncate">{session.label}</span>
                  </button>
                )}
                <button
                  type="button"
                  aria-label={`关闭 ${session.label}`}
                  onClick={() => void store.closeSession(session.id)}
                  className="rounded px-1 text-[11px] leading-none text-[var(--ol-muted)] hover:bg-[var(--ol-hover)] hover:text-[var(--ol-ink)] cursor-pointer"
                >
                  ×
                </button>
              </div>
            );
          })}
          {snapshot.sessions.length === 0 && (
            <span className="px-2 text-xs text-[var(--ol-muted)]">暂无活动终端</span>
          )}
        </div>

        <div className="flex shrink-0 items-center gap-1.5">
          {activeSession && snapshot.desktopRuntime && (
            <Button
              size="sm"
              variant="ghost"
              onClick={handleToggleFlow}
              title={activeSession.paused ? "恢复输出流" : "暂停输出流（背压控制）"}
            >
              {activeSession.paused ? "恢复流" : "暂停流"}
            </Button>
          )}
          <Button
            size="sm"
            variant="ghost"
            onClick={handleClear}
            disabled={!activeSession}
            title="清空缓冲 (Cmd/Ctrl+K)"
          >
            清屏
          </Button>
          <Button
            size="sm"
            variant="secondary"
            onClick={handleCreateTerminal}
            title="新建终端 (Cmd/Ctrl+T)"
          >
            新建终端
          </Button>
        </div>
      </header>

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

      {/* cwd 路径 + termtask 运行态状态条 */}
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[var(--ol-line)] bg-[var(--ol-well)] px-3 py-1 text-[11px] text-[var(--ol-muted)]">
        <div className="flex min-w-0 items-center gap-2">
          <span className="shrink-0 font-medium text-[var(--ol-text)]">CWD</span>
          <code
            title={activeSession?.cwd ?? (snapshot.defaultCwd || "~")}
            className="max-w-[340px] truncate font-[var(--ol-mono)] text-[var(--ol-ink)]"
          >
            {activeSession?.cwd ?? (snapshot.defaultCwd || "~")}
          </code>
          {activeSession?.sandboxMode && (
            <Badge variant="default">沙箱: {activeSession.sandboxMode}</Badge>
          )}
          {activeSession?.revived && activeSession.backendId === null && snapshot.desktopRuntime && (
            <Button
              size="sm"
              variant="ghost"
              onClick={() => void store.createSession({ cwd: activeSession.cwd })}
            >
              在新 Shell 中继续
            </Button>
          )}
        </div>

        <div className="flex items-center gap-2">
          {activeSession && (
            <Badge
              variant={mapToneToBadgeVariant(activeSession.termtask.tone)}
              title={activeSession.termtask.detail}
            >
              {activeSession.termtask.label}
            </Badge>
          )}
          {activeSession && (
            <span className="hidden sm:inline truncate max-w-[260px]" title={activeSession.termtask.detail}>
              {activeSession.termtask.detail}
            </span>
          )}
          <Badge variant={rendererMode === "webgl" ? "accent" : "muted"}>
            {renderRendererLabel(rendererMode)}
          </Badge>
        </div>
      </div>

      {/* 终端视口：空态引导 / 浏览器只读预览 / 桌面端 xterm */}
      <div className="relative min-h-0 flex-1 bg-[var(--ol-paper)]">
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
        ) : !snapshot.desktopRuntime ? (
          <div className="flex h-full flex-col justify-between p-3 font-[var(--ol-mono)] text-xs leading-relaxed text-[var(--ol-text)]">
            <pre className="min-h-0 flex-1 overflow-auto whitespace-pre-wrap break-words">
              {activeSession?.previewText || "暂无输出内容"}
            </pre>
            <div className="mt-2 rounded-[var(--ol-radius)] border border-[var(--ol-line)] bg-[var(--ol-well)] px-2.5 py-1.5 text-[11px] text-[var(--ol-muted)]">
              浏览器预览模式（只读模拟缓冲）：xterm.js 与 WebGL 渲染器将在桌面端按需懒加载。
            </div>
          </div>
        ) : runtimeError ? (
          <div className="flex h-full items-center justify-center p-4 text-xs text-[var(--ol-danger)]">
            终端运行时加载失败：{runtimeError}
          </div>
        ) : (
          <div
            ref={containerRef}
            data-ol-terminal-viewport
            className="h-full w-full overflow-hidden p-1.5"
          />
        )}
      </div>
    </section>
  );
}

export function TerminalPanel(props: TerminalPanelProps) {
  return (
    <ErrorBoundary scope="terminal-panel">
      <TerminalPanelInner {...props} />
    </ErrorBoundary>
  );
}
