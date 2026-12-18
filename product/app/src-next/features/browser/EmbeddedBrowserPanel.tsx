/**
 * 内置原生子 WKWebView 浏览器右侧面板组件（React）。
 * 顶栏含后退、前进、刷新、地址栏与 `[↗]` 外开系统默认浏览器按钮；
 * 主体区为原生子 WKWebView 锚点容器，挂载 `ResizeObserver` 驱动 `boundsSync`，外包 `<ErrorBoundary scope="embedded-browser" />`。
 * 全部颜色消费 `tokens.css` 语义变量，零硬编码十六进制。
 */

import { useEffect, useMemo, useRef, useState, type FormEvent } from "react";
import { ErrorBoundary } from "../../shared/ErrorBoundary";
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

export interface EmbeddedBrowserPanelProps {
  readonly scope?: BrowserSessionScope;
  readonly initialUrl?: string;
  readonly overlayObscured?: boolean;
  readonly executor?: BrowserExecutor;
  readonly boundsController?: EmbeddedBrowserBoundsController;
}

const DEFAULT_SCOPE: BrowserSessionScope = {
  sessionId: "embedded-pane-default",
};

function EmbeddedBrowserContent({
  scope = DEFAULT_SCOPE,
  initialUrl = "https://openlumind.local",
  overlayObscured = false,
  executor: externalExecutor,
  boundsController: externalBounds,
}: EmbeddedBrowserPanelProps) {
  const executor = useMemo(
    () => externalExecutor ?? createBrowserExecutor(),
    [externalExecutor],
  );
  const boundsController = useMemo(
    () => externalBounds ?? createBoundsController(),
    [externalBounds],
  );

  const stageRef = useRef<HTMLDivElement | null>(null);
  const [history, setHistory] = useState<string[]>([initialUrl]);
  const [historyIndex, setHistoryIndex] = useState(0);
  const [addressInput, setAddressInput] = useState(initialUrl);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [syncedBounds, setSyncedBounds] = useState<PhysicalBounds>(
    boundsController.currentBounds,
  );

  const currentUrl = history[historyIndex] ?? initialUrl;

  useEffect(() => {
    const el = stageRef.current;
    if (!el) {
      return;
    }
    const attachment = boundsController.attachElement(el);
    setSyncedBounds(boundsController.currentBounds);
    return () => {
      attachment.dispose();
    };
  }, [boundsController]);

  useEffect(() => {
    boundsController.update({ overlayObscured });
    setSyncedBounds(boundsController.currentBounds);
  }, [boundsController, overlayObscured]);

  useEffect(() => {
    return () => {
      if (!externalBounds) {
        boundsController.dispose();
      }
    };
  }, [boundsController, externalBounds]);

  const navigateTo = async (rawUrl: string, pushHistory = true) => {
    const decision = resolveLinkOpenAction(rawUrl);
    if (decision.action === "reject") {
      setError(decision.reason ?? "无效或被拦截的 URL");
      return;
    }
    setError(null);
    setLoading(true);
    setAddressInput(decision.url);
    try {
      await executor.navigate(scope, decision.url);
      if (pushHistory) {
        setHistory((prev) => [...prev.slice(0, historyIndex + 1), decision.url]);
        setHistoryIndex((prev) => prev + 1);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : "导航失败");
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
      setError(err instanceof Error ? err.message : "打开系统浏览器失败");
    }
  };

  return (
    <section
      data-ol-panel="embedded-browser"
      style={{
        display: "flex",
        flexDirection: "column",
        height: "100%",
        background: "var(--surface-paper)",
        color: "var(--text-primary)",
        fontFamily: "var(--ol-ui)",
      }}
    >
      <form
        onSubmit={handleSubmit}
        style={{
          display: "flex",
          alignItems: "center",
          gap: "6px",
          padding: "8px 10px",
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
          aria-label="后退"
        >
          ←
        </Button>
        <Button
          type="button"
          size="sm"
          variant="ghost"
          disabled={historyIndex + 1 >= history.length}
          onClick={handleForward}
          aria-label="前进"
        >
          →
        </Button>
        <Button
          type="button"
          size="sm"
          variant="ghost"
          disabled={loading}
          onClick={() => void navigateTo(currentUrl, false)}
          aria-label="刷新"
        >
          ↻
        </Button>

        <input
          type="text"
          value={addressInput}
          onChange={(e) => setAddressInput(e.target.value)}
          placeholder="输入 http(s):// 地址并回车..."
          aria-label="浏览器地址栏"
          style={{
            flex: 1,
            minWidth: 0,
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
          variant="ghost"
          onClick={() => void handleOpenExternal()}
          title="在系统默认浏览器中打开 (⌘+Click / 中键)"
          aria-label="在系统默认浏览器中打开"
        >
          ↗
        </Button>
      </form>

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
        <Badge variant="accent">WKWebView 原生子视图锚点</Badge>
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
          同步坐标: x={syncedBounds.x}, y={syncedBounds.y}, {syncedBounds.width}×{syncedBounds.height} (
          {syncedBounds.visible ? "显示" : "隐藏"})
        </div>
        <div style={{ fontSize: "11px", color: "var(--text-muted)" }}>
          左键链接在右侧原生面板打开 · ⌘+Click / 中键 / [↗] 跳系统默认 Chrome
        </div>
      </div>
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
