/**
 * 本地 HTTP/HTTPS 抓包代理管理面板（React）。
 * - 依赖边界：仅消费本目录 `proxyStore`、`shared/ErrorBoundary`、`shared/ui` 与 `lucide-react`；
 * - 严格全 `--ol-*` 语义变量（零硬编码十六进制色值）；
 * - 零假数据：未安装 mitmproxy / 非桌面预览环境时诚实说明环境限制与安装引导。
 */

import { useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import {
  Activity,
  AlertCircle,
  Check,
  Copy,
  Globe,
  Play,
  RefreshCw,
  ShieldCheck,
  Square,
  Trash2,
} from "lucide-react";
import { ErrorBoundary } from "../../shared/ErrorBoundary";
import { useSettingsAnchorReveal } from "../../shared/settingsSearch";
import { Badge, Button, Switch, cn } from "../../shared/ui";
import { createProxyStore, type ProxyRunState, type ProxyStore } from "./proxyStore";

export interface ProxyPanelProps {
  readonly store?: ProxyStore;
  readonly className?: string;
}

function getRunStateLabel(state: ProxyRunState): string {
  switch (state) {
    case "running":
      return "运行中";
    case "starting":
      return "启动中";
    case "stopping":
      return "停止中";
    case "error":
      return "异常";
    default:
      return "已停止";
  }
}

function getRunStateVariant(state: ProxyRunState): "success" | "warning" | "danger" | "muted" {
  switch (state) {
    case "running":
      return "success";
    case "starting":
    case "stopping":
      return "warning";
    case "error":
      return "danger";
    default:
      return "muted";
  }
}

function getStatusColorClass(status: number): string {
  if (status >= 500 || status === 0) return "text-[var(--ol-danger)]";
  if (status >= 400) return "text-[var(--ol-warning)]";
  if (status >= 300) return "text-[var(--ol-cool)]";
  return "text-[var(--ol-success)]";
}

function ProxyPanelContent({ store: externalStore, className }: ProxyPanelProps) {
  const ownedStore = useMemo(() => (externalStore ? null : createProxyStore()), [externalStore]);
  const store = externalStore ?? ownedStore!;

  useEffect(() => {
    return () => {
      ownedStore?.dispose();
    };
  }, [ownedStore]);

  const snap = useSyncExternalStore(store.subscribe, store.getSnapshot, store.getSnapshot);

  const [portDraft, setPortDraft] = useState<string>(() => String(snap.configuredPort));
  const [copiedCa, setCopiedCa] = useState(false);
  const pageRootRef = useRef<HTMLDivElement | null>(null);

  useSettingsAnchorReveal({ pageId: "proxy", rootRef: pageRootRef });

  useEffect(() => {
    setPortDraft(String(snap.configuredPort));
  }, [snap.configuredPort]);

  useEffect(() => {
    if (snap.desktopRuntime) {
      void store.refreshStatus();
    }
  }, [snap.desktopRuntime, store]);

  const selectedFlow = useMemo(
    () => snap.flows.find((item) => item.id === snap.selectedFlowId) ?? null,
    [snap.flows, snap.selectedFlowId],
  );

  const handleToggleProxy = async () => {
    if (snap.runState === "running") {
      await store.stopProxy();
      return;
    }
    const parsed = Number.parseInt(portDraft, 10);
    await store.startProxy(Number.isFinite(parsed) ? parsed : Number.NaN);
  };

  const handleCopyCaPath = async () => {
    if (!snap.caPath) {
      return;
    }
    try {
      await navigator.clipboard.writeText(snap.caPath);
      setCopiedCa(true);
      window.setTimeout(() => setCopiedCa(false), 1500);
    } catch {
      // Clipboard API unavailable in restricted contexts.
    }
  };

  const sectionClass = cn(
    "rounded-[var(--ol-radius)] border border-[var(--ol-line)] bg-[var(--ol-card)] p-3",
    "shadow-[var(--ol-shadow)]",
  );

  const isRunning = snap.runState === "running";
  const isTransitioning = snap.runState === "starting" || snap.runState === "stopping";

  return (
    <div
      ref={pageRootRef}
      className={cn(
        "flex h-full flex-col gap-3 overflow-y-auto bg-[var(--ol-paper)] p-3 text-[12px] text-[var(--ol-text)]",
        className,
      )}
    >
      {/* 顶栏 */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <Globe className="h-4 w-4 text-[var(--ol-cool)]" />
          <h2 className="text-[13px] font-semibold text-[var(--ol-ink)]">本地抓包代理</h2>
          <Badge
            variant={
              snap.available === null
                ? "muted"
                : snap.available
                  ? "success"
                  : "warning"
            }
          >
            {snap.available === null
              ? "环境未检测"
              : snap.available
                ? "mitmdump 可用"
                : "未安装 mitmproxy"}
          </Badge>
          <Badge variant={getRunStateVariant(snap.runState)}>
            {getRunStateLabel(snap.runState)}
          </Badge>
        </div>
        <Button
          size="sm"
          variant="secondary"
          data-ol-settings-anchor="proxy:check"
          disabled={
            !snap.desktopRuntime ||
            snap.checking ||
            isTransitioning ||
            snap.busySystemProxy
          }
          onClick={() => void store.refreshStatus()}
        >
          <RefreshCw className={cn("mr-1 h-3.5 w-3.5", snap.checking && "animate-spin")} />
          检测环境
        </Button>
      </div>

      {/* 环境说明 */}
      {!snap.desktopRuntime && (
        <div className="flex items-start gap-2 rounded-[var(--ol-radius)] border border-[var(--ol-warning-border)] bg-[var(--ol-warning-bg)] px-3 py-2 text-[var(--ol-warning)]">
          <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
          <span>当前处于非桌面预览环境，无法启动本地 mitmdump 代理或读取 CA 证书路径。</span>
        </div>
      )}

      {snap.desktopRuntime && snap.available === false && (
        <div className="flex items-start gap-2 rounded-[var(--ol-radius)] border border-[var(--ol-warning-border)] bg-[var(--ol-warning-bg)] px-3 py-2 text-[var(--ol-warning)]">
          <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
          <div className="space-y-1">
            <div className="font-medium">未检测到 mitmproxy（mitmdump）</div>
            <div className="text-[11px] opacity-90">
              本功能基于真实 mitmdump 子进程实现 HTTPS 抓包，不提供模拟流量。请先安装 mitmproxy（例如 macOS 可执行{" "}
              <code className="font-[var(--ol-mono)]">brew install mitmproxy</code>），完成后点击右上角「检测环境」。
            </div>
          </div>
        </div>
      )}

      {snap.lastError && (
        <div className="flex items-start justify-between gap-2 rounded-[var(--ol-radius)] border border-[var(--ol-danger-border)] bg-[var(--ol-danger-bg)] px-3 py-2 text-[var(--ol-danger)]">
          <div className="flex items-start gap-2">
            <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
            <span className="break-all">{snap.lastError}</span>
          </div>
          <Button size="sm" variant="ghost" onClick={() => store.clearError()}>
            关闭
          </Button>
        </div>
      )}

      {/* 代理启停与端口配置 */}
      <section className={sectionClass} aria-label="代理控制">
        <div className="mb-2 flex items-center justify-between gap-2">
          <div className="flex items-center gap-1.5 font-semibold text-[var(--ol-ink)]">
            <Activity className="h-3.5 w-3.5 text-[var(--ol-cool)]" />
            <span>代理监听与控制</span>
          </div>
          <span className="font-[var(--ol-mono)] text-[11px] text-[var(--ol-muted)]">
            {snap.listenHost}:{snap.activePort ?? snap.configuredPort}
          </span>
        </div>

        <div className="flex flex-wrap items-end gap-2">
          <label className="flex flex-col gap-1">
            <span className="text-[11px] text-[var(--ol-muted)]">监听地址</span>
            <input
              type="text"
              readOnly
              aria-label="监听地址"
              data-ol-settings-anchor="proxy:listenHost"
              value={snap.listenHost}
              className="w-32 rounded-[var(--ol-radius)] border border-[var(--ol-line)] bg-[var(--ol-soft)] px-2.5 py-1.5 font-[var(--ol-mono)] text-[12px] text-[var(--ol-muted)] outline-none"
            />
          </label>
          <label className="flex flex-col gap-1">
            <span className="text-[11px] text-[var(--ol-muted)]">监听端口</span>
            <input
              type="number"
              min={1}
              max={65535}
              aria-label="监听端口"
              data-ol-settings-anchor="proxy:listenPort"
              disabled={isRunning || isTransitioning}
              value={portDraft}
              onChange={(e) => setPortDraft(e.target.value)}
              className={cn(
                "w-28 rounded-[var(--ol-radius)] border border-[var(--ol-line)] bg-[var(--ol-card)]",
                "px-2.5 py-1.5 font-[var(--ol-mono)] text-[12px] text-[var(--ol-ink)] outline-none",
                "focus:border-[var(--ol-cool)] focus:shadow-[var(--ol-focus)] disabled:opacity-60",
              )}
            />
          </label>
          <Button
            size="sm"
            variant={isRunning ? "danger" : "primary"}
            data-ol-settings-anchor="proxy:toggle"
            disabled={
              !snap.desktopRuntime ||
              isTransitioning ||
              snap.busySystemProxy ||
              (snap.checking && !isRunning) ||
              (snap.systemProxyEnabled && !isRunning)
            }
            onClick={() => void handleToggleProxy()}
          >
            {isRunning ? (
              <>
                <Square className="mr-1 h-3.5 w-3.5" />
                停止代理
              </>
            ) : (
              <>
                <Play className="mr-1 h-3.5 w-3.5" />
                {snap.runState === "starting" ? "启动中…" : "启动代理"}
              </>
            )}
          </Button>
        </div>

        <div
          className="mt-3 flex flex-wrap items-center justify-between gap-2 rounded-[var(--ol-radius)] border border-[var(--ol-line)] bg-[var(--ol-paper)] px-2.5 py-2"
          data-ol-settings-anchor="proxy:systemProxy"
        >
          <div>
            <div className="font-medium text-[var(--ol-ink)]">系统代理联动（macOS）</div>
            <div className="text-[11px] text-[var(--ol-muted)]">
              开启后将当前网络服务的 HTTP/HTTPS 代理指向 {snap.listenHost}:{snap.activePort ?? snap.configuredPort}，停止代理、退出应用或手动关闭时自动还原。
            </div>
            {snap.systemProxyEnabled && !isRunning ? (
              <div className="mt-1 text-[11px] text-[var(--ol-warning)]">
                系统代理仍处于待恢复状态，请先关闭此开关以还原原网络配置。
              </div>
            ) : null}
          </div>
          <Switch
            checked={snap.systemProxyEnabled}
            disabled={
              !snap.desktopRuntime ||
              snap.busySystemProxy ||
              isTransitioning ||
              (!snap.systemProxyEnabled && !isRunning)
            }
            aria-label="切换系统代理"
            onCheckedChange={(checked) => void store.setSystemProxy(Boolean(checked))}
          />
        </div>

        {snap.mitmdumpPath && (
          <div className="mt-2 truncate font-[var(--ol-mono)] text-[11px] text-[var(--ol-muted)]">
            引擎路径：{snap.mitmdumpPath}
          </div>
        )}
      </section>

      {/* CA 证书路径 */}
      <section className={sectionClass} aria-label="CA 证书" data-ol-settings-anchor="proxy:section:ca">
        <div className="mb-2 flex items-center gap-1.5 font-semibold text-[var(--ol-ink)]">
          <ShieldCheck className="h-3.5 w-3.5 text-[var(--ol-cool)]" />
          <span>CA 证书路径</span>
        </div>

        {snap.caPath ? (
          <div className="flex items-center justify-between gap-2 rounded-[var(--ol-radius)] border border-[var(--ol-line)] bg-[var(--ol-paper)] px-2.5 py-2">
            <span className="min-w-0 truncate font-[var(--ol-mono)] text-[11px] text-[var(--ol-ink)]">
              {snap.caPath}
            </span>
            <Button
              size="sm"
              variant="secondary"
              aria-label="复制 CA 证书路径"
              onClick={() => void handleCopyCaPath()}
            >
              {copiedCa ? (
                <>
                  <Check className="mr-1 h-3.5 w-3.5 text-[var(--ol-success)]" />
                  已复制
                </>
              ) : (
                <>
                  <Copy className="mr-1 h-3.5 w-3.5" />
                  复制路径
                </>
              )}
            </Button>
          </div>
        ) : (
          <div className="rounded-[var(--ol-radius)] border border-dashed border-[var(--ol-line)] bg-[var(--ol-soft)] px-3 py-3 text-[11px] text-[var(--ol-muted)]">
            尚未检测到 <code className="font-[var(--ol-mono)]">~/.mitmproxy/mitmproxy-ca-cert.pem</code>。首次启动 mitmproxy 后会自动生成该证书，用于受信任的 HTTPS 抓包。
          </div>
        )}
      </section>

      {/* 实时抓包流 */}
      <section
        className={cn(sectionClass, "flex min-h-[180px] flex-1 flex-col")}
        aria-label="实时抓包流"
        data-ol-settings-anchor="proxy:section:flows"
      >
        <div className="mb-2 flex items-center justify-between gap-2">
          <div className="flex items-center gap-1.5 font-semibold text-[var(--ol-ink)]">
            <Activity className="h-3.5 w-3.5 text-[var(--ol-cool)]" />
            <span>实时抓包流</span>
            <Badge variant="muted">{snap.flows.length}</Badge>
          </div>
          <Button
            size="sm"
            variant="ghost"
            data-ol-settings-anchor="proxy:clear"
            disabled={snap.flows.length === 0}
            onClick={() => store.clearFlows()}
          >
            <Trash2 className="mr-1 h-3.5 w-3.5" />
            清空
          </Button>
        </div>

        {snap.flows.length === 0 ? (
          <div className="flex flex-1 items-center justify-center rounded-[var(--ol-radius)] border border-dashed border-[var(--ol-line)] bg-[var(--ol-soft)] px-3 py-6 text-center text-[var(--ol-muted)]">
            暂无抓包记录。启动代理后，经由 {snap.listenHost}:{snap.activePort ?? snap.configuredPort} 的真实 HTTP/HTTPS 流量将在此实时显示。
          </div>
        ) : (
          <div className="space-y-1.5">
            {snap.flows.map((flow) => {
              const selected = flow.id === snap.selectedFlowId;
              return (
                <button
                  key={flow.id}
                  type="button"
                  onClick={() => store.selectFlow(selected ? null : flow.id)}
                  className={cn(
                    "flex w-full items-center gap-2 rounded-[var(--ol-radius)] border px-2.5 py-1.5 text-left transition-colors",
                    selected
                      ? "border-[var(--ol-cool)] bg-[var(--ol-cool-bg)]"
                      : "border-[var(--ol-line)] bg-[var(--ol-paper)] hover:bg-[var(--ol-soft)]",
                  )}
                >
                  <span className="w-12 shrink-0 font-[var(--ol-mono)] text-[11px] font-semibold text-[var(--ol-ink)]">
                    {flow.method || "REQ"}
                  </span>
                  <span
                    className={cn(
                      "w-10 shrink-0 font-[var(--ol-mono)] text-[11px] font-medium",
                      getStatusColorClass(flow.status),
                    )}
                  >
                    {flow.status || "ERR"}
                  </span>
                  <span className="min-w-0 flex-1 truncate font-[var(--ol-mono)] text-[11px] text-[var(--ol-text)]">
                    {flow.url || `${flow.host}${flow.path}`}
                  </span>
                  <span className="shrink-0 font-[var(--ol-mono)] text-[11px] text-[var(--ol-muted)]">
                    {flow.ms}ms
                  </span>
                </button>
              );
            })}

            {selectedFlow && (
              <div className="mt-2 space-y-2 rounded-[var(--ol-radius)] border border-[var(--ol-line)] bg-[var(--ol-paper)] p-2.5 text-[11px]">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="font-[var(--ol-mono)] font-semibold text-[var(--ol-ink)]">
                    {selectedFlow.method} {selectedFlow.url}
                  </span>
                  <span className="text-[var(--ol-muted)]">
                    {selectedFlow.size} B · {selectedFlow.ms} ms
                  </span>
                </div>
                {selectedFlow.error && (
                  <div className="text-[var(--ol-danger)]">错误：{selectedFlow.error}</div>
                )}
                {selectedFlow.reqBody && (
                  <div>
                    <div className="mb-1 text-[var(--ol-muted)]">请求体</div>
                    <pre className="max-h-28 overflow-auto whitespace-pre-wrap rounded-[var(--ol-radius)] border border-[var(--ol-line)] bg-[var(--ol-card)] p-2 font-[var(--ol-mono)]">
                      {selectedFlow.reqBody}
                    </pre>
                  </div>
                )}
                {selectedFlow.respBody && (
                  <div>
                    <div className="mb-1 text-[var(--ol-muted)]">响应体</div>
                    <pre className="max-h-40 overflow-auto whitespace-pre-wrap rounded-[var(--ol-radius)] border border-[var(--ol-line)] bg-[var(--ol-card)] p-2 font-[var(--ol-mono)]">
                      {selectedFlow.respBody}
                    </pre>
                  </div>
                )}
              </div>
            )}
          </div>
        )}
      </section>
    </div>
  );
}

export function ProxyPanel(props: ProxyPanelProps) {
  return (
    <ErrorBoundary scope="proxy-panel">
      <ProxyPanelContent {...props} />
    </ErrorBoundary>
  );
}
