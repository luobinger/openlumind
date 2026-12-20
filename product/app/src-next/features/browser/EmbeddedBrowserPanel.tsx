/**
 * 内置原生子 WKWebView 浏览器与受限本地测试预览右侧面板组件（React）。
 * 顶栏含后退、前进、刷新、地址栏与 `[↗]` 外开系统默认浏览器按钮；
 * - 默认主体区为原生子 WKWebView 锚点容器，挂载 `ResizeObserver` 驱动 `boundsSync`；
 * - 仅当用户主动打开本地回环地址（localhost / 127.0.0.1 / 0.0.0.0 / [::1]）并切入「本地预览」模式时，
 *   使用受限 `<iframe sandbox="allow-scripts allow-same-origin allow-forms">` 挂载自有预览调试桥，
 *   提供元素拾取与脱敏日志查看；外部 URL 永远不会进入调试桥或 iframe。
 * 外包 `<ErrorBoundary scope="embedded-browser" />`。
 * 全部颜色消费 `tokens.css` 语义变量，零硬编码十六进制。
 */

import { useEffect, useMemo, useRef, useState, type FormEvent } from "react";
import { ErrorBoundary } from "../../shared/ErrorBoundary";
import { useI18n } from "../../shared/i18n";
import { Badge, Button } from "../../shared/ui";
import {
  createBoundsController,
  type EmbeddedBrowserBoundsController,
  type PhysicalBounds,
} from "./boundsSync";
import {
  createBrowserExecutor,
  resolveLinkOpenAction,
  type BrowserExecutor,
  type BrowserSessionScope,
} from "./browserExecutor";
import {
  createPreviewBridgeHostController,
  formatPickedElementContext,
  isLocalPreviewUrl,
  normalizePreviewUrl,
  readLastLocalPreviewUrl,
  rememberLastLocalPreviewUrl,
  type PreviewBridgeSnapshot,
} from "./previewBridge";

export type EmbeddedBrowserViewMode = "native" | "local-preview";

export interface EmbeddedBrowserPanelProps {
  readonly scope?: BrowserSessionScope;
  readonly initialUrl?: string;
  readonly initialMode?: EmbeddedBrowserViewMode;
  readonly overlayObscured?: boolean;
  readonly executor?: BrowserExecutor;
  readonly boundsController?: EmbeddedBrowserBoundsController;
}

const DEFAULT_SCOPE: BrowserSessionScope = {
  sessionId: "embedded-pane-default",
};

const EMPTY_BRIDGE_SNAPSHOT: PreviewBridgeSnapshot = {
  bridgeSeen: false,
  picking: false,
  previewUrl: "",
  logs: [],
  lastPicked: null,
};

function EmbeddedBrowserContent({
  scope = DEFAULT_SCOPE,
  initialUrl = "https://openlumind.local",
  initialMode = "native",
  overlayObscured = false,
  executor: externalExecutor,
  boundsController: externalBounds,
}: EmbeddedBrowserPanelProps) {
  const { t } = useI18n();
  const executor = useMemo(
    () => externalExecutor ?? createBrowserExecutor(),
    [externalExecutor],
  );
  const boundsController = useMemo(
    () => externalBounds ?? createBoundsController(),
    [externalBounds],
  );
  const bridgeController = useMemo(() => createPreviewBridgeHostController(), []);

  const stageRef = useRef<HTMLDivElement | null>(null);
  const iframeRef = useRef<HTMLIFrameElement | null>(null);
  const [history, setHistory] = useState<string[]>([initialUrl]);
  const [historyIndex, setHistoryIndex] = useState(0);
  const [addressInput, setAddressInput] = useState(initialUrl);
  const [viewMode, setViewMode] = useState<EmbeddedBrowserViewMode>(() =>
    initialMode === "local-preview" && isLocalPreviewUrl(initialUrl) ? "local-preview" : "native",
  );
  const [reloadNonce, setReloadNonce] = useState(0);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [logsOpen, setLogsOpen] = useState(false);
  const [copiedPicked, setCopiedPicked] = useState(false);
  const [bridgeSnap, setBridgeSnap] = useState<PreviewBridgeSnapshot>(EMPTY_BRIDGE_SNAPSHOT);
  const [lastLocalCandidate, setLastLocalCandidate] = useState<string>(() => readLastLocalPreviewUrl());
  const [syncedBounds, setSyncedBounds] = useState<PhysicalBounds>(
    boundsController.currentBounds,
  );

  const currentUrl = history[historyIndex] ?? initialUrl;
  const currentIsLocal = isLocalPreviewUrl(currentUrl);
  const activeLocalPreview = viewMode === "local-preview" && currentIsLocal;

  useEffect(() => {
    const unsubscribe = bridgeController.subscribe(setBridgeSnap);
    const listener = bridgeController.attachWindow();
    return () => {
      unsubscribe();
      listener.dispose();
      bridgeController.dispose();
    };
  }, [bridgeController]);

  useEffect(() => {
    if (!activeLocalPreview) {
      bridgeController.detachFrame();
      return;
    }
    bridgeController.attachFrame(iframeRef.current?.contentWindow ?? null, currentUrl);
  }, [activeLocalPreview, bridgeController, currentUrl, reloadNonce]);

  useEffect(() => {
    if (activeLocalPreview) {
      boundsController.update({ visible: false, overlayObscured: true });
      setSyncedBounds(boundsController.currentBounds);
      return;
    }
    const el = stageRef.current;
    if (!el) {
      return;
    }
    const attachment = boundsController.attachElement(el);
    setSyncedBounds(boundsController.currentBounds);
    return () => {
      attachment.dispose();
    };
  }, [activeLocalPreview, boundsController]);

  useEffect(() => {
    if (activeLocalPreview) return;
    boundsController.update({ overlayObscured });
    setSyncedBounds(boundsController.currentBounds);
  }, [activeLocalPreview, boundsController, overlayObscured]);

  useEffect(() => {
    return () => {
      if (!externalBounds) {
        boundsController.dispose();
      }
    };
  }, [boundsController, externalBounds]);

  useEffect(() => {
    if (!copiedPicked) return;
    const timer = setTimeout(() => setCopiedPicked(false), 1800);
    return () => clearTimeout(timer);
  }, [copiedPicked]);

  const navigateTo = async (
    rawUrl: string,
    pushHistory = true,
    modeOverride?: EmbeddedBrowserViewMode,
  ) => {
    const normalized = normalizePreviewUrl(rawUrl, currentIsLocal ? currentUrl : "");
    const decision = resolveLinkOpenAction(normalized || rawUrl);
    if (decision.action === "reject") {
      setError(decision.reason ?? t("browser.invalidUrl"));
      return;
    }
    const effectiveMode = modeOverride ?? viewMode;
    const nextIsLocal = isLocalPreviewUrl(decision.url);
    setError(null);
    setAddressInput(decision.url);
    if (nextIsLocal) {
      rememberLastLocalPreviewUrl(decision.url);
      setLastLocalCandidate(decision.url);
    } else if (effectiveMode === "local-preview") {
      // 外部地址严禁留在本地调试桥 iframe 模式
      setViewMode("native");
    }

    const useLocalIframe = nextIsLocal && effectiveMode === "local-preview";
    if (pushHistory) {
      if (decision.url === currentUrl) {
        setReloadNonce((n) => n + 1);
      } else {
        setHistory((prev) => [...prev.slice(0, historyIndex + 1), decision.url]);
        setHistoryIndex((prev) => prev + 1);
      }
    } else if (useLocalIframe) {
      setReloadNonce((n) => n + 1);
    }

    if (useLocalIframe) {
      setLoading(false);
      return;
    }

    setLoading(true);
    try {
      await executor.navigate(scope, decision.url);
    } catch (err) {
      setError(err instanceof Error ? err.message : t("browser.navigateFailed"));
    } finally {
      setLoading(false);
    }
  };

  const handleSubmit = (event: FormEvent) => {
    event.preventDefault();
    void navigateTo(addressInput, true);
  };

  const handleBack = () => {
    if (historyIndex <= 0) return;
    const nextIdx = historyIndex - 1;
    const targetUrl = history[nextIdx];
    setHistoryIndex(nextIdx);
    if (targetUrl) {
      void navigateTo(targetUrl, false);
    }
  };

  const handleForward = () => {
    if (historyIndex + 1 >= history.length) return;
    const nextIdx = historyIndex + 1;
    const targetUrl = history[nextIdx];
    setHistoryIndex(nextIdx);
    if (targetUrl) {
      void navigateTo(targetUrl, false);
    }
  };

  const handleOpenExternal = async () => {
    try {
      setError(null);
      await executor.openLink(scope, currentUrl, { explicitExternal: true });
    } catch (err) {
      setError(err instanceof Error ? err.message : t("browser.openExternalFailed"));
    }
  };

  const handleCopyPicked = async () => {
    const text = formatPickedElementContext(bridgeSnap.lastPicked);
    if (!text) return;
    try {
      await navigator.clipboard.writeText(text);
      setCopiedPicked(true);
    } catch {
      setCopiedPicked(false);
    }
  };

  const handleIframeLoad = () => {
    bridgeController.attachFrame(iframeRef.current?.contentWindow ?? null, currentUrl);
    bridgeController.sendHandshake();
  };

  const handleToggleMode = () => {
    setError(null);
    if (activeLocalPreview) {
      setViewMode("native");
      return;
    }
    if (currentIsLocal) {
      setViewMode("local-preview");
    }
  };

  return (
    <section
      data-ol-panel="embedded-browser"
      style={{
        display: "flex",
        flexDirection: "column",
        height: "100%",
        minWidth: 0,
        background: "var(--surface-paper)",
        color: "var(--text-primary)",
        fontFamily: "var(--ol-ui)",
      }}
    >
      <form
        onSubmit={handleSubmit}
        style={{
          display: "flex",
          flexWrap: "nowrap",
          alignItems: "center",
          gap: "6px",
          padding: "8px 10px",
          overflowX: "auto",
          borderBottom: "1px solid var(--border-subtle)",
          background: "var(--surface-rail)",
        }}
      >
        <Button
          type="button"
          size="sm"
          variant="ghost"
          disabled={historyIndex <= 0}
          onClick={handleBack}
          aria-label={t("browser.back")}
          style={{ flexShrink: 0, whiteSpace: "nowrap" }}
        >
          ←
        </Button>
        <Button
          type="button"
          size="sm"
          variant="ghost"
          disabled={historyIndex + 1 >= history.length}
          onClick={handleForward}
          aria-label={t("browser.forward")}
          style={{ flexShrink: 0, whiteSpace: "nowrap" }}
        >
          →
        </Button>
        <Button
          type="button"
          size="sm"
          variant="ghost"
          disabled={loading}
          onClick={() => void navigateTo(currentUrl, false)}
          aria-label={t("browser.reload")}
          style={{ flexShrink: 0, whiteSpace: "nowrap" }}
        >
          ↻
        </Button>

        <input
          type="text"
          value={addressInput}
          onChange={(e) => setAddressInput(e.target.value)}
          placeholder={t("browser.addressPlaceholder")}
          aria-label={t("browser.addressAria")}
          style={{
            flex: 1,
            minWidth: "120px",
            padding: "4px 8px",
            borderRadius: "var(--ol-radius)",
            border: "1px solid var(--border-subtle)",
            background: "var(--surface-card)",
            color: "var(--text-primary)",
            fontSize: "12px",
            fontFamily: "var(--ol-mono)",
          }}
        />

        <Button
          type="button"
          size="sm"
          variant={activeLocalPreview ? "secondary" : "ghost"}
          disabled={!currentIsLocal}
          onClick={handleToggleMode}
          title={currentIsLocal ? t("browser.modeLocalPreview") : t("browser.bridgeLocalOnly")}
          style={{ flexShrink: 0, whiteSpace: "nowrap" }}
        >
          {activeLocalPreview ? t("browser.modeNative") : t("browser.modeLocalPreview")}
        </Button>

        <Button
          type="button"
          size="sm"
          variant="ghost"
          onClick={() => void handleOpenExternal()}
          title={t("browser.openExternalTitle")}
          aria-label={t("browser.openExternalAria")}
          style={{ flexShrink: 0, whiteSpace: "nowrap" }}
        >
          ↗
        </Button>
      </form>

      {activeLocalPreview && (
        <div
          data-ol-preview-bridge-bar="true"
          style={{
            display: "flex",
            flexWrap: "nowrap",
            alignItems: "center",
            gap: "6px",
            padding: "6px 10px",
            overflowX: "auto",
            borderBottom: "1px solid var(--border-subtle)",
            background: "var(--surface-card)",
            fontSize: "11px",
          }}
        >
          <Badge variant={bridgeSnap.bridgeSeen ? "accent" : "muted"}>
            {bridgeSnap.bridgeSeen ? t("browser.bridgeConnected") : t("browser.bridgeWaiting")}
          </Badge>
          <Button
            type="button"
            size="sm"
            variant={bridgeSnap.picking ? "secondary" : "ghost"}
            disabled={!bridgeSnap.bridgeSeen}
            onClick={() => bridgeController.setPicking(!bridgeSnap.picking)}
            style={{ flexShrink: 0, whiteSpace: "nowrap" }}
          >
            {bridgeSnap.picking ? t("browser.pickCancel") : t("browser.pickElement")}
          </Button>
          <Button
            type="button"
            size="sm"
            variant={logsOpen ? "secondary" : "ghost"}
            onClick={() => setLogsOpen((open) => !open)}
            style={{ flexShrink: 0, whiteSpace: "nowrap" }}
          >
            {`${t("browser.logs")} (${bridgeSnap.logs.length})`}
          </Button>
        </div>
      )}

      {error && (
        <div
          role="alert"
          style={{
            margin: "8px 10px 0",
            padding: "6px 8px",
            borderRadius: "var(--ol-radius)",
            border: "1px solid var(--ol-danger-border)",
            background: "var(--ol-danger-bg)",
            color: "var(--ol-danger)",
            fontSize: "12px",
          }}
        >
          {error}
        </div>
      )}

      {activeLocalPreview ? (
        <div
          style={{
            flex: 1,
            minHeight: 0,
            display: "flex",
            flexDirection: "column",
          }}
        >
          <iframe
            key={`${currentUrl}#${reloadNonce}`}
            ref={iframeRef}
            src={currentUrl}
            title={t("browser.localIframeTitle")}
            sandbox="allow-scripts allow-same-origin allow-forms"
            onLoad={handleIframeLoad}
            style={{
              flex: 1,
              width: "100%",
              minHeight: "180px",
              border: 0,
              background: "var(--surface-card)",
            }}
          />

          {bridgeSnap.lastPicked && (
            <div
              data-ol-preview-picked="true"
              style={{
                borderTop: "1px solid var(--border-subtle)",
                padding: "8px 10px",
                background: "var(--surface-rail)",
                fontSize: "11.5px",
                display: "flex",
                flexDirection: "column",
                gap: "4px",
              }}
            >
              <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: "8px" }}>
                <strong style={{ color: "var(--text-primary)" }}>
                  {`${t("browser.pickedTitle")}: <${bridgeSnap.lastPicked.tag}>`}
                </strong>
                <Button
                  type="button"
                  size="sm"
                  variant="ghost"
                  onClick={() => void handleCopyPicked()}
                  style={{ flexShrink: 0, whiteSpace: "nowrap" }}
                >
                  {copiedPicked ? t("browser.pickedCopied") : t("browser.pickedCopy")}
                </Button>
              </div>
              <div style={{ fontFamily: "var(--ol-mono)", color: "var(--text-secondary)", wordBreak: "break-all" }}>
                {bridgeSnap.lastPicked.selector}
              </div>
              <div style={{ color: "var(--text-muted)" }}>
                {bridgeSnap.lastPicked.source
                  ? `${t("browser.pickedSource")}: ${bridgeSnap.lastPicked.source.file}:${bridgeSnap.lastPicked.source.line}`
                  : t("browser.pickedNoSource")}
              </div>
            </div>
          )}

          {logsOpen && (
            <div
              data-ol-preview-logs="true"
              style={{
                maxHeight: "160px",
                overflowY: "auto",
                borderTop: "1px solid var(--border-subtle)",
                background: "var(--surface-rail)",
                padding: "6px 10px",
                fontSize: "11px",
                fontFamily: "var(--ol-mono)",
              }}
            >
              <div style={{ display: "flex", justifyContent: "flex-end", marginBottom: "4px" }}>
                <Button
                  type="button"
                  size="sm"
                  variant="ghost"
                  onClick={() => bridgeController.clearLogs()}
                >
                  {t("browser.logsClear")}
                </Button>
              </div>
              {bridgeSnap.logs.length === 0 ? (
                <div style={{ color: "var(--text-muted)" }}>{t("browser.logsEmpty")}</div>
              ) : (
                bridgeSnap.logs.map((entry) => (
                  <div
                    key={entry.id}
                    style={{
                      padding: "2px 0",
                      color:
                        entry.level === "error"
                          ? "var(--ol-danger)"
                          : entry.level === "warn"
                            ? "var(--text-primary)"
                            : "var(--text-secondary)",
                      wordBreak: "break-word",
                    }}
                  >
                    {`[${entry.level}] ${entry.message}`}
                  </div>
                ))
              )}
            </div>
          )}
        </div>
      ) : (
        <div
          ref={stageRef}
          className="lp__mirror"
          data-ol-browser-stage="wkwebview"
          style={{
            flex: 1,
            position: "relative",
            display: "flex",
            flexDirection: "column",
            alignItems: "center",
            justifyContent: "center",
            gap: "8px",
            padding: "16px",
            background: "var(--surface-card)",
            color: "var(--text-secondary)",
            textAlign: "center",
          }}
        >
          <Badge variant="accent">{t("browser.nativeBadge")}</Badge>
          <div
            style={{
              fontFamily: "var(--ol-mono)",
              fontSize: "12px",
              color: "var(--text-primary)",
              wordBreak: "break-all",
            }}
          >
            {currentUrl}
          </div>
          <div style={{ fontSize: "11px", color: "var(--text-muted)" }}>
            {t("browser.syncedBounds", {
              x: syncedBounds.x,
              y: syncedBounds.y,
              width: syncedBounds.width,
              height: syncedBounds.height,
              state: syncedBounds.visible ? t("browser.stateVisible") : t("browser.stateHidden"),
            })}
          </div>
          <div style={{ fontSize: "11px", color: "var(--text-muted)" }}>
            {t("browser.nativeHint")}
          </div>
          {lastLocalCandidate && lastLocalCandidate !== currentUrl && (
            <Button
              type="button"
              size="sm"
              variant="secondary"
              onClick={() => {
                setViewMode("local-preview");
                void navigateTo(lastLocalCandidate, true, "local-preview");
              }}
            >
              {`${t("browser.lastLocalCandidate")}: ${lastLocalCandidate}`}
            </Button>
          )}
        </div>
      )}
    </section>
  );
}

export function EmbeddedBrowserPanel(props: EmbeddedBrowserPanelProps) {
  return (
    <ErrorBoundary scope="embedded-browser">
      <EmbeddedBrowserContent {...props} />
    </ErrorBoundary>
  );
}

export default EmbeddedBrowserPanel;
