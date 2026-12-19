/**
 * SSH 远程连接与钥匙串凭据管理面板（React）。
 * - 依赖边界：仅消费本目录 `sshStore`、`shared/ErrorBoundary`、`shared/ui` 与 `lucide-react`；
 * - 严格全 `--ol-*` 语义变量（零硬编码十六进制色值）；
 * - 安全铁律：密码/口令输入框提交后立即清空，明文绝不写入 localStorage、日志或 UI 回显；
 * - 零假数据：无 ~/.ssh/config 主机或密钥时诚实展示空态。
 */

import { useEffect, useMemo, useRef, useState, useSyncExternalStore, type FormEvent } from "react";
import {
  Activity,
  AlertCircle,
  Check,
  Copy,
  KeyRound,
  Lock,
  RefreshCw,
  Server,
  ShieldCheck,
  Terminal,
  Trash2,
} from "lucide-react";
import { ErrorBoundary } from "../../shared/ErrorBoundary";
import { useSettingsAnchorReveal } from "../../shared/settingsSearch";
import { Badge, Button, cn } from "../../shared/ui";
import {
  createSshStore,
  probeTargetKey,
  type SshSessionStatus,
  type SshStore,
} from "./sshStore";

export interface SshPanelProps {
  readonly store?: SshStore;
  readonly className?: string;
}

function getSessionStatusLabel(status: SshSessionStatus, exitCode: number | null): string {
  switch (status) {
    case "opening":
      return "连接中";
    case "open":
      return "已连接";
    case "exited":
      return exitCode === null ? "已退出（状态未知）" : `已退出（${exitCode}）`;
    case "error":
      return "异常";
  }
}

function getSessionStatusVariant(
  status: SshSessionStatus,
): "success" | "warning" | "danger" | "muted" {
  switch (status) {
    case "open":
      return "success";
    case "opening":
      return "warning";
    case "error":
      return "danger";
    default:
      return "muted";
  }
}

function SshPanelContent({ store: externalStore, className }: SshPanelProps) {
  const ownedStore = useMemo(() => (externalStore ? null : createSshStore()), [externalStore]);
  const store = externalStore ?? ownedStore!;

  useEffect(() => {
    return () => {
      ownedStore?.dispose();
    };
  }, [ownedStore]);

  const snap = useSyncExternalStore(store.subscribe, store.getSnapshot, store.getSnapshot);

  const [customHost, setCustomHost] = useState("");
  const [customUser, setCustomUser] = useState("");
  const [customPort, setCustomPort] = useState("22");
  const [customIdentity, setCustomIdentity] = useState("");
  const [secretKey, setSecretKey] = useState("");
  const [secretDraft, setSecretDraft] = useState("");
  const [copiedPath, setCopiedPath] = useState<string | null>(null);
  const [busySecret, setBusySecret] = useState(false);
  const pageRootRef = useRef<HTMLDivElement | null>(null);

  useSettingsAnchorReveal({ pageId: "ssh", rootRef: pageRootRef });

  useEffect(() => {
    if (snap.desktopRuntime) {
      void store.refreshAll();
    }
  }, [snap.desktopRuntime, store]);

  const handleCopyPath = async (filePath: string) => {
    try {
      await navigator.clipboard.writeText(filePath);
      setCopiedPath(filePath);
      window.setTimeout(() => {
        setCopiedPath((prev) => (prev === filePath ? null : prev));
      }, 1500);
    } catch {
      // Clipboard API unavailable in restricted contexts; keep path visible for manual selection.
    }
  };

  const handleQuickProbe = async () => {
    const portNum = Number.parseInt(customPort, 10);
    await store.probeHost(customHost, Number.isFinite(portNum) ? portNum : 22);
  };

  const handleQuickOpen = async (event: FormEvent) => {
    event.preventDefault();
    const portNum = Number.parseInt(customPort, 10);
    try {
      await store.openSession({
        host: customHost,
        user: customUser || null,
        port: Number.isFinite(portNum) ? portNum : 22,
        identityFile: customIdentity || null,
      });
    } catch {
      // Store already captures and surfaces the error message.
    }
  };

  const handleSaveSecret = async (event: FormEvent) => {
    event.preventDefault();
    const pendingSecret = secretDraft;
    // 安全铁律：提交前立即清空明文输入缓冲，确保不会残留在组件状态中。
    setSecretDraft("");
    setBusySecret(true);
    try {
      await store.saveSecret(secretKey, pendingSecret);
    } finally {
      setBusySecret(false);
    }
  };

  const handleDeleteSecret = async () => {
    setBusySecret(true);
    try {
      await store.deleteSecret(secretKey);
    } finally {
      setBusySecret(false);
    }
  };

  const handleTypeSecret = async (sessionId: number, keyOverride?: string) => {
    const targetKey = (keyOverride ?? secretKey).trim();
    setBusySecret(true);
    try {
      await store.typeSecret(sessionId, targetKey);
    } finally {
      setBusySecret(false);
    }
  };

  const inputClass = cn(
    "w-full rounded-[var(--ol-radius)] border border-[var(--ol-line)] bg-[var(--ol-card)]",
    "px-2.5 py-1.5 text-[12px] text-[var(--ol-ink)] placeholder:text-[var(--ol-muted)]",
    "outline-none focus:border-[var(--ol-cool)] focus:shadow-[var(--ol-focus)]",
  );

  const sectionClass = cn(
    "rounded-[var(--ol-radius)] border border-[var(--ol-line)] bg-[var(--ol-card)] p-3",
    "shadow-[var(--ol-shadow)]",
  );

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
          <Server className="h-4 w-4 text-[var(--ol-cool)]" />
          <h2 className="text-[13px] font-semibold text-[var(--ol-ink)]">SSH 远程连接</h2>
          <Badge variant={snap.desktopRuntime ? "success" : "warning"}>
            {snap.desktopRuntime ? "桌面后端已连接" : "预览模式"}
          </Badge>
        </div>
        <Button
          size="sm"
          variant="secondary"
          data-ol-settings-anchor="ssh:refresh"
          disabled={!snap.desktopRuntime || snap.loadingConfig || snap.loadingKeys}
          onClick={() => void store.refreshAll()}
        >
          <RefreshCw
            className={cn(
              "mr-1 h-3.5 w-3.5",
              (snap.loadingConfig || snap.loadingKeys) && "animate-spin",
            )}
          />
          刷新配置
        </Button>
      </div>

      {!snap.desktopRuntime && (
        <div className="flex items-start gap-2 rounded-[var(--ol-radius)] border border-[var(--ol-warning-border)] bg-[var(--ol-warning-bg)] px-3 py-2 text-[var(--ol-warning)]">
          <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
          <span>当前处于非桌面预览环境，无法读取本机 ~/.ssh 配置、密钥文件或 OS 钥匙串。</span>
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

      {/* 分区 1：SSH 配置主机 */}
      <section className={sectionClass} aria-label="SSH 配置主机" data-ol-settings-anchor="ssh:section:hosts">
        <div className="mb-2 flex items-center justify-between gap-2">
          <div className="flex items-center gap-1.5 font-semibold text-[var(--ol-ink)]">
            <Terminal className="h-3.5 w-3.5 text-[var(--ol-cool)]" />
            <span>SSH 配置主机</span>
          </div>
          <span className="font-[var(--ol-mono)] text-[11px] text-[var(--ol-muted)]">
            ~/.ssh/config · {snap.hosts.length} 项
          </span>
        </div>

        {snap.hosts.length === 0 ? (
          <div className="rounded-[var(--ol-radius)] border border-dashed border-[var(--ol-line)] bg-[var(--ol-soft)] px-3 py-4 text-center text-[var(--ol-muted)]">
            {snap.loadingConfig
              ? "正在读取 ~/.ssh/config…"
              : "未在 ~/.ssh/config 中发现可直连的 Host 配置，可点击右上角刷新或在下方手动填写主机。"}
          </div>
        ) : (
          <ul className="space-y-2">
            {snap.hosts.map((entry) => {
              const targetHost = entry.hostName || entry.host;
              const targetPort = entry.port ?? 22;
              const key = probeTargetKey(targetHost, targetPort);
              const probeRecord = snap.probes[key];
              const isProbing = snap.probingTargets.includes(key);

              return (
                <li
                  key={entry.host}
                  className="flex flex-col gap-2 rounded-[var(--ol-radius)] border border-[var(--ol-line)] bg-[var(--ol-paper)] p-2.5"
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="min-w-0">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <span className="font-semibold text-[var(--ol-ink)]">{entry.host}</span>
                        {entry.user && (
                          <Badge variant="muted">{entry.user}</Badge>
                        )}
                        <span className="font-[var(--ol-mono)] text-[11px] text-[var(--ol-muted)]">
                          {targetHost}:{targetPort}
                        </span>
                      </div>
                      {(entry.identityFile || entry.proxyJump) && (
                        <div className="mt-1 flex flex-wrap gap-3 text-[11px] text-[var(--ol-muted)]">
                          {entry.identityFile && <span>密钥：{entry.identityFile}</span>}
                          {entry.proxyJump && <span>跳板：{entry.proxyJump}</span>}
                        </div>
                      )}
                    </div>
                    <div className="flex items-center gap-1.5">
                      <Button
                        size="sm"
                        variant="secondary"
                        disabled={!snap.desktopRuntime || isProbing}
                        onClick={() => void store.probeHost(targetHost, targetPort)}
                      >
                        <Activity className="mr-1 h-3.5 w-3.5" />
                        {isProbing ? "探测中…" : "探测"}
                      </Button>
                      <Button
                        size="sm"
                        variant="primary"
                        disabled={!snap.desktopRuntime}
                        onClick={() =>
                          void store
                            .openSession({
                              host: entry.host,
                              label: `ssh ${entry.host}`,
                            })
                            .catch(() => {})
                        }
                      >
                        连接
                      </Button>
                    </div>
                  </div>
                  {probeRecord && (
                    <div className="flex flex-wrap items-center gap-2 text-[11px]">
                      <Badge variant={probeRecord.result.ok ? "success" : "danger"}>
                        {probeRecord.result.ok
                          ? `可达 · ${probeRecord.result.latencyMs}ms`
                          : "不可达"}
                      </Badge>
                      {probeRecord.result.banner && (
                        <span className="truncate font-[var(--ol-mono)] text-[var(--ol-muted)]">
                          {probeRecord.result.banner}
                        </span>
                      )}
                      {probeRecord.result.error && (
                        <span className="text-[var(--ol-danger)]">{probeRecord.result.error}</span>
                      )}
                    </div>
                  )}
                </li>
              );
            })}
          </ul>
        )}
      </section>

      {/* 分区 2：本机密钥文件（只读路径） */}
      <section className={sectionClass} aria-label="本机密钥文件" data-ol-settings-anchor="ssh:section:keys">
        <div className="mb-2 flex items-center justify-between gap-2">
          <div className="flex items-center gap-1.5 font-semibold text-[var(--ol-ink)]">
            <KeyRound className="h-3.5 w-3.5 text-[var(--ol-cool)]" />
            <span>本机密钥文件（只读路径）</span>
          </div>
          <Badge variant="muted">仅枚举路径</Badge>
        </div>
        <p className="mb-2 text-[11px] text-[var(--ol-muted)]">
          仅列出 `~/.ssh/` 下检测到私钥头的文件路径，绝不读取或展示私钥正文。
        </p>

        {snap.keyFiles.length === 0 ? (
          <div className="rounded-[var(--ol-radius)] border border-dashed border-[var(--ol-line)] bg-[var(--ol-soft)] px-3 py-3 text-center text-[var(--ol-muted)]">
            {snap.loadingKeys ? "正在扫描 ~/.ssh/…" : "未检测到可用的本机私钥文件。"}
          </div>
        ) : (
          <ul className="space-y-1.5">
            {snap.keyFiles.map((filePath) => (
              <li
                key={filePath}
                className="flex items-center justify-between gap-2 rounded-[var(--ol-radius)] border border-[var(--ol-line)] bg-[var(--ol-paper)] px-2.5 py-1.5"
              >
                <span className="min-w-0 truncate font-[var(--ol-mono)] text-[11px] text-[var(--ol-ink)]">
                  {filePath}
                </span>
                <div className="flex shrink-0 items-center gap-1">
                  <Button
                    size="sm"
                    variant="ghost"
                    onClick={() => setCustomIdentity(filePath)}
                  >
                    填入
                  </Button>
                  <Button
                    size="sm"
                    variant="ghost"
                    aria-label={`复制路径 ${filePath}`}
                    onClick={() => void handleCopyPath(filePath)}
                  >
                    {copiedPath === filePath ? (
                      <Check className="h-3.5 w-3.5 text-[var(--ol-success)]" />
                    ) : (
                      <Copy className="h-3.5 w-3.5" />
                    )}
                  </Button>
                </div>
              </li>
            ))}
          </ul>
        )}
      </section>

      {/* 分区 3：连接与凭据管理 */}
      <section className={sectionClass} aria-label="连接与凭据管理" data-ol-settings-anchor="ssh:section:credentials">
        <div className="mb-2 flex items-center gap-1.5 font-semibold text-[var(--ol-ink)]">
          <ShieldCheck className="h-3.5 w-3.5 text-[var(--ol-cool)]" />
          <span>连接与凭据管理</span>
        </div>

        {/* 快速连接 */}
        <form onSubmit={handleQuickOpen} className="mb-3 space-y-2">
          <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
            <input
              type="text"
              aria-label="主机名或 IP"
              data-ol-settings-anchor="ssh:connect:host"
              className={inputClass}
              placeholder="主机名或 IP"
              value={customHost}
              onChange={(e) => setCustomHost(e.target.value)}
            />
            <input
              type="text"
              aria-label="用户名"
              data-ol-settings-anchor="ssh:connect:user"
              className={inputClass}
              placeholder="用户名（可选）"
              value={customUser}
              onChange={(e) => setCustomUser(e.target.value)}
            />
            <input
              type="number"
              min={1}
              max={65535}
              aria-label="端口"
              data-ol-settings-anchor="ssh:connect:port"
              className={inputClass}
              placeholder="端口"
              value={customPort}
              onChange={(e) => setCustomPort(e.target.value)}
            />
          </div>
          <input
            type="text"
            aria-label="私钥路径"
            data-ol-settings-anchor="ssh:connect:identity"
            className={inputClass}
            placeholder="私钥路径（可选，可从上方一键填入）"
            value={customIdentity}
            onChange={(e) => setCustomIdentity(e.target.value)}
          />
          <div className="flex flex-wrap items-center gap-2">
            <Button
              type="button"
              size="sm"
              variant="secondary"
              data-ol-settings-anchor="ssh:connect:probe"
              disabled={!snap.desktopRuntime || !customHost.trim()}
              onClick={() => void handleQuickProbe()}
            >
              <Activity className="mr-1 h-3.5 w-3.5" />
              探测连通性
            </Button>
            <Button
              type="submit"
              size="sm"
              variant="primary"
              data-ol-settings-anchor="ssh:connect:open"
              disabled={!snap.desktopRuntime || !customHost.trim()}
            >
              打开 SSH 会话
            </Button>
          </div>
        </form>

        {/* 钥匙串凭据管理 */}
        <div
          className="rounded-[var(--ol-radius)] border border-[var(--ol-line)] bg-[var(--ol-paper)] p-2.5"
          data-ol-settings-anchor="ssh:section:keychain"
        >
          <div className="mb-1.5 flex items-center gap-1.5 font-medium text-[var(--ol-ink)]">
            <Lock className="h-3.5 w-3.5 text-[var(--ol-warm)]" />
            <span>系统钥匙串凭据托管</span>
          </div>
          <p className="mb-2 text-[11px] text-[var(--ol-muted)]">
            密码与私钥口令提交后立即清空内存输入框，仅保存在系统钥匙串（macOS Keychain / OpenLumind SSH）中，绝不写入本地缓存或回显明文。
          </p>
          <form onSubmit={handleSaveSecret} className="space-y-2">
            <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
              <input
                type="text"
                aria-label="凭据别名"
                data-ol-settings-anchor="ssh:secret:alias"
                className={inputClass}
                placeholder="凭据别名（如 prod-bastion）"
                autoComplete="off"
                spellCheck={false}
                value={secretKey}
                onChange={(e) => setSecretKey(e.target.value)}
              />
              <input
                type="password"
                aria-label="密码或私钥口令"
                data-ol-settings-anchor="ssh:secret:value"
                className={inputClass}
                placeholder="密码或私钥口令（提交后即清空）"
                autoComplete="new-password"
                spellCheck={false}
                value={secretDraft}
                onChange={(e) => setSecretDraft(e.target.value)}
              />
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <Button
                type="submit"
                size="sm"
                variant="primary"
                data-ol-settings-anchor="ssh:secret:save"
                disabled={!snap.desktopRuntime || busySecret || !secretKey.trim() || !secretDraft}
              >
                保存至钥匙串
              </Button>
              <Button
                type="button"
                size="sm"
                variant="secondary"
                data-ol-settings-anchor="ssh:secret:delete"
                disabled={!snap.desktopRuntime || busySecret || !secretKey.trim()}
                onClick={() => void handleDeleteSecret()}
              >
                <Trash2 className="mr-1 h-3.5 w-3.5" />
                删除凭据
              </Button>
              {snap.activeSessionId !== null && (
                <Button
                  type="button"
                  size="sm"
                  variant="secondary"
                  disabled={!snap.desktopRuntime || busySecret || !secretKey.trim()}
                  onClick={() => void handleTypeSecret(snap.activeSessionId!)}
                >
                  注入当前会话
                </Button>
              )}
            </div>
          </form>

          {snap.lastSecretAction && (
            <div
              className={cn(
                "mt-2 text-[11px]",
                snap.lastSecretAction.ok
                  ? "text-[var(--ol-success)]"
                  : "text-[var(--ol-danger)]",
              )}
            >
              {snap.lastSecretAction.action === "set" &&
                (snap.lastSecretAction.ok
                  ? `已将凭据“${snap.lastSecretAction.key}”安全写入系统钥匙串。`
                  : `保存失败：${snap.lastSecretAction.error ?? "未知错误"}`)}
              {snap.lastSecretAction.action === "delete" &&
                (snap.lastSecretAction.ok
                  ? `已从系统钥匙串移除凭据“${snap.lastSecretAction.key}”。`
                  : `删除失败：${snap.lastSecretAction.error ?? "未知错误"}`)}
              {snap.lastSecretAction.action === "type" &&
                (snap.lastSecretAction.ok && snap.lastSecretAction.found
                  ? `已由后端将凭据“${snap.lastSecretAction.key}”直接写入活动终端（明文未经过前端）。`
                  : `注入未完成：${snap.lastSecretAction.error ?? "钥匙串未找到该凭据"}`)}
            </div>
          )}

          {snap.knownSecretKeys.length > 0 && (
            <div className="mt-2 flex flex-wrap items-center gap-1.5">
              <span className="text-[11px] text-[var(--ol-muted)]">本次已托管别名：</span>
              {snap.knownSecretKeys.map((alias) => (
                <button
                  key={alias}
                  type="button"
                  className="rounded-[var(--ol-radius-pill)] border border-[var(--ol-line)] bg-[var(--ol-card)] px-2 py-0.5 font-[var(--ol-mono)] text-[11px] text-[var(--ol-ink)] hover:bg-[var(--ol-soft)]"
                  onClick={() => setSecretKey(alias)}
                >
                  {alias}
                </button>
              ))}
            </div>
          )}
        </div>

        {/* 活动会话列表 */}
        {snap.sessions.length > 0 && (
          <div className="mt-3 space-y-2">
            <div className="text-[11px] font-medium text-[var(--ol-muted)]">
              SSH 会话（{snap.sessions.length}）
            </div>
            {snap.sessions.map((session) => (
              <div
                key={session.id}
                className={cn(
                  "rounded-[var(--ol-radius)] border p-2",
                  snap.activeSessionId === session.id
                    ? "border-[var(--ol-cool)] bg-[var(--ol-cool-bg)]"
                    : "border-[var(--ol-line)] bg-[var(--ol-paper)]",
                )}
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <button
                    type="button"
                    className="flex min-w-0 items-center gap-1.5 text-left"
                    onClick={() => store.selectSession(session.id)}
                  >
                    <span className="truncate font-semibold text-[var(--ol-ink)]">
                      {session.label}
                    </span>
                    <Badge variant={getSessionStatusVariant(session.status)}>
                      {getSessionStatusLabel(session.status, session.exitCode)}
                    </Badge>
                    {session.sandbox && (
                      <Badge variant="muted">sandbox: {session.sandbox}</Badge>
                    )}
                  </button>
                  {secretKey.trim() && session.status === "open" && (
                    <Button
                      size="sm"
                      variant="secondary"
                      disabled={busySecret}
                      onClick={() => void handleTypeSecret(session.id)}
                    >
                      注入凭据
                    </Button>
                  )}
                </div>
                {session.outputTail && (
                  <pre className="mt-2 max-h-28 overflow-auto whitespace-pre-wrap rounded-[var(--ol-radius)] border border-[var(--ol-line)] bg-[var(--ol-card)] p-2 font-[var(--ol-mono)] text-[11px] text-[var(--ol-text)]">
                    {session.outputTail}
                  </pre>
                )}
                {session.lastError && (
                  <div className="mt-1 text-[11px] text-[var(--ol-danger)]">
                    {session.lastError}
                  </div>
                )}
              </div>
            ))}
          </div>
        )}
      </section>
    </div>
  );
}

export function SshPanel(props: SshPanelProps) {
  return (
    <ErrorBoundary scope="ssh-panel">
      <SshPanelContent {...props} />
    </ErrorBoundary>
  );
}
