/**
 * 系统权限、加密钥匙与日志尾诊断中心视图（React）。
 * - 依赖边界：仅消费本目录 `diagnosticsStore`、`shared/ErrorBoundary`、`shared/ui` 与 `lucide-react`；
 * - 严格全 `--ol-*` 语义变量（零硬编码十六进制色值）；
 * - 零假数据：未体检、探测失败、加密异常与 compat 占位返回值全部如实展示。
 */

import { useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import {
  Activity,
  AlertTriangle,
  CheckCircle2,
  FileText,
  KeyRound,
  RefreshCw,
  ShieldCheck,
} from "lucide-react";
import { ErrorBoundary } from "../../shared/ErrorBoundary";
import { useSettingsAnchorReveal } from "../../shared/settingsSearch";
import { Badge, Button, cn } from "../../shared/ui";
import {
  createDiagnosticsStore,
  type CheckSeverity,
  type DiagnosticsStore,
} from "./diagnosticsStore";

export interface DiagnosticsViewProps {
  readonly store?: DiagnosticsStore;
  readonly defaultLogPath?: string;
  readonly className?: string;
}

const LOG_LINE_OPTIONS: readonly number[] = [50, 200, 500, 1000, 2000];

function severityBadgeVariant(severity: CheckSeverity): "default" | "success" | "warning" | "danger" {
  switch (severity) {
    case "ok":
      return "success";
    case "warning":
      return "warning";
    case "error":
      return "danger";
    default:
      return "default";
  }
}

function severityLabel(severity: CheckSeverity): string {
  switch (severity) {
    case "ok":
      return "正常";
    case "warning":
      return "需注意";
    case "error":
      return "异常";
    default:
      return "未确认";
  }
}

function formatTimestamp(ts: number | null): string {
  if (!ts) {
    return "尚未检测";
  }
  const d = new Date(ts);
  return `${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}:${String(d.getSeconds()).padStart(2, "0")}`;
}

function DiagnosticsViewContent({
  store: externalStore,
  defaultLogPath,
  className,
}: DiagnosticsViewProps) {
  const ownedStore = useMemo(
    () => (externalStore ? null : createDiagnosticsStore({ defaultLogPath })),
    [externalStore, defaultLogPath],
  );
  const store = externalStore ?? ownedStore!;

  useEffect(() => {
    return () => {
      ownedStore?.dispose();
    };
  }, [ownedStore]);

  const snap = useSyncExternalStore(store.subscribe, store.getSnapshot, store.getSnapshot);
  const [commandIdInput, setCommandIdInput] = useState("");
  const [portsInput, setPortsInput] = useState(() => snap.probePorts.join(", "));
  const pageRootRef = useRef<HTMLDivElement | null>(null);

  useSettingsAnchorReveal({ pageId: "diagnostics", rootRef: pageRootRef });

  const handleRunAll = async () => {
    const parsedPorts = portsInput
      .split(",")
      .map((s) => Number.parseInt(s.trim(), 10))
      .filter((n) => Number.isInteger(n) && n >= 1 && n <= 65535);
    await store.runAllDiagnostics({
      ports: parsedPorts.length > 0 ? parsedPorts : undefined,
      commandId: commandIdInput.trim() || undefined,
    });
  };

  return (
    <div
      ref={pageRootRef}
      className={cn(
        "flex h-full flex-col gap-4 overflow-auto bg-[var(--ol-paper)] p-4 text-[var(--ol-text)]",
        className,
      )}
    >
      <header className="flex flex-wrap items-center justify-between gap-3 border-b border-[var(--ol-line)] pb-3">
        <div className="flex items-center gap-2">
          <Activity className="h-4 w-4 text-[var(--ol-cool)]" aria-hidden="true" />
          <div>
            <h2 className="text-sm font-semibold text-[var(--ol-ink)]">系统与运行诊断中心</h2>
            <p className="text-xs text-[var(--ol-muted)]">
              上次综合体检：{formatTimestamp(snap.lastCheckedAt)}
            </p>
          </div>
        </div>
        <div className="flex items-center gap-2">
          <input
            type="text"
            value={portsInput}
            onChange={(e) => setPortsInput(e.target.value)}
            placeholder="端口如 1420, 8765"
            aria-label="探测端口列表"
            data-ol-settings-anchor="diagnostics:portsInput"
            className="h-8 w-36 rounded-[var(--ol-radius)] border border-[var(--ol-line)] bg-[var(--ol-card)] px-2 text-xs text-[var(--ol-ink)] placeholder:text-[var(--ol-muted)]"
          />
          <Button
            variant="primary"
            size="sm"
            data-ol-settings-anchor="diagnostics:runAll"
            disabled={snap.running}
            onClick={() => void handleRunAll()}
          >
            <RefreshCw className={cn("mr-1.5 h-3.5 w-3.5", snap.running && "animate-spin")} />
            {snap.running ? "体检中…" : "一键运行综合体检"}
          </Button>
        </div>
      </header>

      {/* 分区 1：运行健康与加密钥匙 */}
      <section
        className="rounded-[var(--ol-panel-radius)] border border-[var(--ol-line)] bg-[var(--ol-card)] p-4"
        data-ol-settings-anchor="diagnostics:section:health"
      >
        <div className="mb-3 flex items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <KeyRound className="h-4 w-4 text-[var(--ol-muted)]" aria-hidden="true" />
            <h3 className="text-sm font-medium text-[var(--ol-ink)]">运行健康与加密钥匙</h3>
          </div>
          <Badge variant={severityBadgeVariant(snap.crypto.severity)}>
            {severityLabel(snap.crypto.severity)}
          </Badge>
        </div>

        <div className="grid gap-3 md:grid-cols-2">
          <div
            className="rounded-[var(--ol-radius)] border border-[var(--ol-line)] bg-[var(--ol-soft)] p-3 text-xs"
            data-ol-settings-anchor="diagnostics:card:crypto"
          >
            <div className="mb-1 flex items-center justify-between">
              <span className="font-medium text-[var(--ol-ink)]">本地加密钥匙状态</span>
              <span className="text-[var(--ol-muted)]">local_crypto_key_lost</span>
            </div>
            {!snap.crypto.checked ? (
              <p className="text-[var(--ol-muted)]">尚未检测</p>
            ) : snap.crypto.keyLost === true ? (
              <p className="flex items-center gap-1.5 text-[var(--ol-danger)]">
                <AlertTriangle className="h-3.5 w-3.5 shrink-0" />
                检测到本地加密钥匙缺失（lck.bin 丢失）
              </p>
            ) : snap.crypto.keyLost === false ? (
              <p className="flex items-center gap-1.5 text-[var(--ol-success)]">
                <CheckCircle2 className="h-3.5 w-3.5 shrink-0" />
                钥匙文件未丢失
              </p>
            ) : (
              <p className="text-[var(--ol-warning)]">无法获取钥匙状态</p>
            )}
            {snap.crypto.initError && (
              <pre className="mt-2 overflow-auto rounded border border-[var(--ol-danger-border)] bg-[var(--ol-danger-bg)] p-2 font-[var(--ol-mono)] text-[11px] text-[var(--ol-danger)]">
                {snap.crypto.initError}
              </pre>
            )}
            {snap.crypto.probeError && (
              <p className="mt-2 text-[var(--ol-warning)]">{snap.crypto.probeError}</p>
            )}
          </div>

          <div
            className="rounded-[var(--ol-radius)] border border-[var(--ol-line)] bg-[var(--ol-soft)] p-3 text-xs"
            data-ol-settings-anchor="diagnostics:card:ports"
          >
            <div className="mb-1 flex items-center justify-between">
              <span className="font-medium text-[var(--ol-ink)]">本地端口占用探测</span>
              <span className="text-[var(--ol-muted)]">local_port_in_use</span>
            </div>
            {snap.ports.length === 0 ? (
              <p className="text-[var(--ol-muted)]">尚未探测端口</p>
            ) : (
              <ul className="space-y-1">
                {snap.ports.map((entry) => (
                  <li key={entry.port} className="flex items-center justify-between gap-2">
                    <span className="font-[var(--ol-mono)] text-[var(--ol-ink)]">:{entry.port}</span>
                    {entry.error ? (
                      <span className="text-[var(--ol-danger)]">{entry.error}</span>
                    ) : entry.inUse ? (
                      <Badge variant="warning">已占用</Badge>
                    ) : (
                      <Badge variant="success">空闲</Badge>
                    )}
                  </li>
                ))}
              </ul>
            )}
          </div>
        </div>

        <div className="mt-3 grid gap-3 md:grid-cols-2">
          <div
            className="rounded-[var(--ol-radius)] border border-[var(--ol-line)] bg-[var(--ol-soft)] p-3 text-xs"
            data-ol-settings-anchor="diagnostics:card:errors"
          >
            <div className="mb-1 flex items-center justify-between">
              <span className="font-medium text-[var(--ol-ink)]">项目错误检查</span>
              <Badge variant={severityBadgeVariant(snap.errors.severity)}>
                {severityLabel(snap.errors.severity)}
              </Badge>
            </div>
            {snap.errors.error ? (
              <p className="text-[var(--ol-danger)]">{snap.errors.error}</p>
            ) : !snap.errors.checked ? (
              <p className="text-[var(--ol-muted)]">尚未检测</p>
            ) : (
              <>
                {snap.errors.isLocalStub && (
                  <p className="mb-1 text-[var(--ol-warning)]">
                    注意：后端 check_errors 当前为本地占位实现（local: true），返回空列表不代表全项目无错误。
                  </p>
                )}
                <pre className="max-h-28 overflow-auto font-[var(--ol-mono)] text-[11px] text-[var(--ol-text)]">
                  {JSON.stringify(snap.errors.raw, null, 2)}
                </pre>
              </>
            )}
          </div>

          <div
            className="rounded-[var(--ol-radius)] border border-[var(--ol-line)] bg-[var(--ol-soft)] p-3 text-xs"
            data-ol-settings-anchor="diagnostics:card:command"
          >
            <div className="mb-1 flex items-center justify-between gap-2">
              <span className="font-medium text-[var(--ol-ink)]">命令状态查询</span>
              <div className="flex items-center gap-1.5">
                <input
                  type="text"
                  value={commandIdInput}
                  onChange={(e) => setCommandIdInput(e.target.value)}
                  placeholder="命令 ID"
                  aria-label="查询命令 ID"
                  data-ol-settings-anchor="diagnostics:commandInput"
                  className="h-6 w-28 rounded border border-[var(--ol-line)] bg-[var(--ol-card)] px-1.5 text-[11px] text-[var(--ol-ink)]"
                />
                <Button
                  variant="ghost"
                  size="sm"
                  data-ol-settings-anchor="diagnostics:commandQuery"
                  onClick={() => void store.checkCommand(commandIdInput)}
                >
                  查询
                </Button>
              </div>
            </div>
            {snap.commandStatus ? (
              <>
                {snap.commandStatus.error ? (
                  <p className="text-[var(--ol-danger)]">{snap.commandStatus.error}</p>
                ) : (
                  <pre className="max-h-24 overflow-auto font-[var(--ol-mono)] text-[11px] text-[var(--ol-text)]">
                    {JSON.stringify(snap.commandStatus.raw, null, 2)}
                  </pre>
                )}
              </>
            ) : (
              <p className="text-[var(--ol-muted)]">输入命令 ID 后调用 check_command_status 查询</p>
            )}
          </div>
        </div>
      </section>

      {/* 分区 2：系统权限体检 */}
      <section
        className="rounded-[var(--ol-panel-radius)] border border-[var(--ol-line)] bg-[var(--ol-card)] p-4"
        data-ol-settings-anchor="diagnostics:section:permissions"
      >
        <div className="mb-3 flex items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <ShieldCheck className="h-4 w-4 text-[var(--ol-muted)]" aria-hidden="true" />
            <h3 className="text-sm font-medium text-[var(--ol-ink)]">系统权限体检</h3>
          </div>
          <Badge variant={severityBadgeVariant(snap.permissions.severity)}>
            {severityLabel(snap.permissions.severity)}
          </Badge>
        </div>

        {snap.permissions.error && (
          <p className="mb-2 text-xs text-[var(--ol-danger)]">{snap.permissions.error}</p>
        )}

        {snap.permissions.macosStatus ? (
          <div className="space-y-2 text-xs">
            <div className="grid gap-2 sm:grid-cols-3">
              <div className="flex items-center justify-between rounded-[var(--ol-radius)] border border-[var(--ol-line)] bg-[var(--ol-soft)] px-3 py-2">
                <span>辅助功能</span>
                <Badge variant={snap.permissions.macosStatus.accessibility ? "success" : "warning"}>
                  {snap.permissions.macosStatus.accessibility ? "已授权" : "缺失"}
                </Badge>
              </div>
              <div className="flex items-center justify-between rounded-[var(--ol-radius)] border border-[var(--ol-line)] bg-[var(--ol-soft)] px-3 py-2">
                <span>屏幕录制</span>
                <Badge variant={snap.permissions.macosStatus.screenRecording ? "success" : "warning"}>
                  {snap.permissions.macosStatus.screenRecording ? "已授权" : "缺失"}
                </Badge>
              </div>
              <div className="flex items-center justify-between rounded-[var(--ol-radius)] border border-[var(--ol-line)] bg-[var(--ol-soft)] px-3 py-2">
                <span>自动化 (Apple Events)</span>
                <Badge variant={snap.permissions.macosStatus.appleEvents ? "success" : "warning"}>
                  {snap.permissions.macosStatus.appleEvents ? "已授权" : "缺失"}
                </Badge>
              </div>
            </div>
            {snap.permissions.macosStatus.advice && (
              <pre className="whitespace-pre-wrap rounded-[var(--ol-radius)] border border-[var(--ol-warning-border)] bg-[var(--ol-warning-bg)] p-3 text-[11px] text-[var(--ol-text)]">
                {snap.permissions.macosStatus.advice}
              </pre>
            )}
          </div>
        ) : !snap.permissions.checked ? (
          <p className="text-xs text-[var(--ol-muted)]">点击「一键运行综合体检」读取真实权限状态。</p>
        ) : (
          <p className="text-xs text-[var(--ol-warning)]">
            {snap.permissions.compatIsLocalStub
              ? "注意：当前仅收到 check_permissions 本地占位返回（local: true），未能确认真实系统授权。"
              : "未获取到 macOS 权限详情。"}
          </p>
        )}

        {snap.permissions.rawCompat !== null && (
          <pre className="mt-2 max-h-24 overflow-auto rounded-[var(--ol-radius)] border border-[var(--ol-line)] bg-[var(--ol-soft)] p-2 font-[var(--ol-mono)] text-[11px] text-[var(--ol-muted)]">
            {JSON.stringify(snap.permissions.rawCompat, null, 2)}
          </pre>
        )}
      </section>

      {/* 分区 3：日志尾查看器 */}
      <section
        className="flex min-h-[220px] flex-1 flex-col rounded-[var(--ol-panel-radius)] border border-[var(--ol-line)] bg-[var(--ol-card)] p-4"
        data-ol-settings-anchor="diagnostics:section:logs"
      >
        <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <FileText className="h-4 w-4 text-[var(--ol-muted)]" aria-hidden="true" />
            <h3 className="text-sm font-medium text-[var(--ol-ink)]">日志尾查看器</h3>
            {snap.logTail.loadedAt && (
              <span className="text-xs text-[var(--ol-muted)]">
                刷新于 {formatTimestamp(snap.logTail.loadedAt)}
              </span>
            )}
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <input
              type="text"
              value={snap.logTail.path}
              onChange={(e) => store.setLogPath(e.target.value)}
              placeholder="工作区内日志路径（如 logs/app.log）"
              aria-label="日志文件路径"
              data-ol-settings-anchor="diagnostics:logPath"
              className="h-8 w-64 rounded-[var(--ol-radius)] border border-[var(--ol-line)] bg-[var(--ol-paper)] px-2 text-xs text-[var(--ol-ink)] placeholder:text-[var(--ol-muted)]"
            />
            <select
              value={snap.logTail.lines}
              onChange={(e) => store.setLogLines(Number.parseInt(e.target.value, 10))}
              aria-label="日志行数"
              data-ol-settings-anchor="diagnostics:logLines"
              className="h-8 rounded-[var(--ol-radius)] border border-[var(--ol-line)] bg-[var(--ol-paper)] px-2 text-xs text-[var(--ol-ink)]"
            >
              {LOG_LINE_OPTIONS.map((count) => (
                <option key={count} value={count}>
                  {count} 行
                </option>
              ))}
            </select>
            <Button
              variant="secondary"
              size="sm"
              data-ol-settings-anchor="diagnostics:logRefresh"
              disabled={snap.logTail.loading}
              onClick={() => void store.refreshLogTail()}
            >
              <RefreshCw className={cn("mr-1.5 h-3.5 w-3.5", snap.logTail.loading && "animate-spin")} />
              刷新日志
            </Button>
          </div>
        </div>

        {snap.logTail.error && (
          <p className="mb-2 text-xs text-[var(--ol-danger)]">{snap.logTail.error}</p>
        )}

        <pre className="flex-1 overflow-auto rounded-[var(--ol-radius)] border border-[var(--ol-line)] bg-[var(--ol-rail)] p-3 font-[var(--ol-mono)] text-[11px] leading-relaxed text-[var(--ol-text)]">
          {snap.logTail.content || (snap.logTail.loading ? "正在读取日志…" : "暂无日志输出")}
        </pre>
      </section>
    </div>
  );
}

export function DiagnosticsView(props: DiagnosticsViewProps) {
  return (
    <ErrorBoundary scope="diagnostics-view">
      <DiagnosticsViewContent {...props} />
    </ErrorBoundary>
  );
}
