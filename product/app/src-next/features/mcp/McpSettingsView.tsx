/**
 * MCP 服务管理视图：
 * - 展示真实已配置的 MCP 服务列表（stdio / sse / http），状态徽章与工具数量；
 * - 支持新增/编辑/删除服务、启用/禁用开关、连接/重新发现工具/断开连接与真实错误提示；
 * - 严格遵守零假数据原则与全 --ol-* 语义变量（零硬编码十六进制色值）。
 */

import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import { SolarIcon } from "../../shared/icons/solarIcons";
import { useSettingsAnchorReveal } from "../../shared/settingsSearch";
import { Badge, Button, Switch, cn } from "../../shared/ui";
import {
  formatMcpChangeLabels,
  hasAnyMcpChange,
} from "./mcpLifecycle";
import {
  McpElicitationCard,
  McpEnvironmentManifestPanel,
  McpPendingAuthBanner,
  McpToolPinReviewBar,
} from "./McpLifecyclePanels";
import {
  parseKeyValueLines,
  type McpConnectionState,
  type McpServerEntry,
  type McpStore,
  type McpTransportType,
} from "./mcpStore";

export interface McpSettingsViewProps {
  readonly store: McpStore;
  readonly className?: string;
  /** 设置搜索守卫在 SSR 下覆盖隐藏「新增服务」表单及其传输协议的初始态；运行时默认关闭。 */
  readonly defaultFormOpen?: boolean;
  readonly defaultFormTransport?: McpTransportType;
}

interface DraftFormState {
  readonly mode: "create" | "edit";
  readonly previousName?: string;
  readonly name: string;
  readonly transport: McpTransportType;
  readonly command: string;
  readonly argsText: string;
  readonly cwd: string;
  readonly url: string;
  readonly envText: string;
  readonly headersText: string;
}

const EMPTY_FORM: DraftFormState = {
  mode: "create",
  name: "",
  transport: "stdio",
  command: "",
  argsText: "",
  cwd: "",
  url: "",
  envText: "",
  headersText: "",
};

function formatKeyValueLines(record: Readonly<Record<string, string>>): string {
  return Object.entries(record)
    .map(([k, v]) => `${k}=${v}`)
    .join("\n");
}

function entryToForm(entry: McpServerEntry): DraftFormState {
  return {
    mode: "edit",
    previousName: entry.config.name,
    name: entry.config.name,
    transport: entry.config.transport,
    command: entry.config.command,
    argsText: entry.config.args.join("\n"),
    cwd: entry.config.cwd,
    url: entry.config.url,
    envText: formatKeyValueLines(entry.config.env),
    headersText: formatKeyValueLines(entry.config.headers),
  };
}

function statusBadgeMeta(state: McpConnectionState): {
  label: string;
  variant: "default" | "accent" | "success" | "warning" | "danger" | "muted";
} {
  switch (state) {
    case "connected":
      return { label: "已连接", variant: "success" };
    case "connecting":
      return { label: "连接中", variant: "warning" };
    case "disconnected":
      return { label: "已断开", variant: "muted" };
    case "error":
      return { label: "错误", variant: "danger" };
    default:
      return { label: "未连接", variant: "default" };
  }
}

export function McpSettingsView({
  store,
  className,
  defaultFormOpen = false,
  defaultFormTransport = "stdio",
}: McpSettingsViewProps) {
  const snapshot = useSyncExternalStore(
    store.subscribe,
    store.getSnapshot,
    store.getSnapshot,
  );

  const [form, setForm] = useState<DraftFormState | null>(() =>
    defaultFormOpen ? { ...EMPTY_FORM, transport: defaultFormTransport } : null,
  );
  const [confirmDelete, setConfirmDelete] = useState<string | null>(null);
  const [expandedTools, setExpandedTools] = useState<string | null>(null);
  const [expandedLog, setExpandedLog] = useState<string | null>(null);
  const [logLoading, setLogLoading] = useState<string | null>(null);
  const pageRootRef = useRef<HTMLDivElement | null>(null);

  useSettingsAnchorReveal({
    pageId: "mcp",
    rootRef: pageRootRef,
    prepare: (target) => {
      if (target.tab === "form") {
        setForm((prev) => prev ?? EMPTY_FORM);
      } else if (target.tab === "form-remote") {
        setForm((prev) => {
          const base = prev ?? EMPTY_FORM;
          return base.transport === "stdio" ? { ...base, transport: "http" } : base;
        });
      }
    },
  });

  useEffect(() => {
    if (snapshot.lastLoadedAt === null && !snapshot.loading) {
      void store.loadConfig();
    }
  }, [store, snapshot.lastLoadedAt, snapshot.loading]);

  const handleSubmit = async (force = false) => {
    if (!form) {
      return;
    }
    const args = form.argsText
      .split(/\r?\n/)
      .map((line) => line.trim())
      .filter(Boolean);
    const ok = await store.upsertServer(
      {
        name: form.name,
        transport: form.transport,
        command: form.command,
        args,
        cwd: form.cwd,
        url: form.url,
        env: parseKeyValueLines(form.envText),
        headers: parseKeyValueLines(form.headersText),
        remote: form.transport !== "stdio",
      },
      { previousName: form.previousName, force },
    );
    if (ok) {
      setForm(null);
    }
  };

  const toggleServerLog = async (name: string) => {
    if (expandedLog === name) {
      setExpandedLog(null);
      return;
    }
    setExpandedLog(name);
    setLogLoading(name);
    try {
      await store.loadServerLog(name);
    } finally {
      setLogLoading((current) => (current === name ? null : current));
    }
  };

  return (
    <div
      ref={pageRootRef}
      className={cn("mx-auto flex w-full max-w-[880px] flex-col gap-4", className)}
    >
      <header className="flex flex-wrap items-start justify-between gap-3 border-b border-[var(--ol-line)] pb-3.5">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-2">
            <h2 className="text-[22px] font-semibold leading-tight tracking-[-0.015em] text-[var(--ol-ink)]">
              MCP
            </h2>
            <Badge variant="default">{snapshot.servers.length} 项</Badge>
            {snapshot.workspaceRoot ? (
              <Badge variant="accent">工作区已关联</Badge>
            ) : (
              <Badge variant="muted">未关联工作区</Badge>
            )}
          </div>
          <p className="mt-1 truncate text-[12.5px] text-[var(--ol-muted)]">
            {snapshot.configPath
              ? `配置文件：${snapshot.configPath}`
              : "管理本机 ~/.openlumind/mcp.json 中的 stdio / SSE / HTTP 服务连接。"}
          </p>
        </div>

        <div className="flex items-center gap-2">
          <Button
            variant="ghost"
            size="sm"
            data-ol-settings-anchor="mcp:checkPending"
            disabled={snapshot.refreshingPending}
            onClick={() => void store.refreshPending()}
          >
            {snapshot.refreshingPending ? "检查中..." : "检查待办"}
          </Button>
          <Button
            variant="secondary"
            size="sm"
            data-ol-settings-anchor="mcp:refresh"
            disabled={snapshot.loading}
            onClick={() => void store.loadConfig()}
          >
            <SolarIcon name="refresh" size={14} />
            刷新
          </Button>
          <Button
            variant="primary"
            size="sm"
            data-ol-settings-anchor="mcp:add"
            onClick={() => {
              store.clearMessages();
              setForm(EMPTY_FORM);
            }}
          >
            新增服务
          </Button>
        </div>
      </header>

      {snapshot.parseError ? (
        <div
          role="alert"
          className="rounded-[12px] border border-[var(--ol-warning-border)] bg-[var(--ol-warning-bg)] p-3.5 text-[12.5px] text-[var(--ol-warning)]"
        >
          <div className="font-semibold">配置文件解析失败，已阻止静默覆盖</div>
          <p className="mt-1 break-words opacity-90">{snapshot.parseError}</p>
        </div>
      ) : null}

      {snapshot.error &&
      !snapshot.servers.some(
        (entry) =>
          entry.lastError &&
          snapshot.error!.includes(entry.lastError),
      ) ? (
        <div
          role="alert"
          className="flex items-start justify-between gap-2 rounded-[12px] border border-[var(--ol-danger-border)] bg-[var(--ol-danger-bg)] px-3.5 py-2.5 text-[12.5px] text-[var(--ol-danger)]"
        >
          <span className="max-h-24 min-w-0 overflow-y-auto whitespace-pre-wrap break-words">{snapshot.error}</span>
          <button
            type="button"
            onClick={() => store.clearMessages()}
            aria-label="关闭错误提示"
            className="shrink-0 cursor-pointer px-1 text-sm opacity-80 hover:opacity-100"
          >
            ×
          </button>
        </div>
      ) : null}

      {snapshot.notice ? (
        <div
          role="status"
          className="rounded-[10px] border border-[var(--ol-success-border)] bg-[var(--ol-success-bg)] px-3.5 py-2 text-[12.5px] text-[var(--ol-success)]"
        >
          {snapshot.notice}
        </div>
      ) : null}

      <McpPendingAuthBanner
        servers={snapshot.pendingAuth}
        busy={snapshot.refreshingPending}
        onCancel={(name) => void store.cancelPending(name)}
        onRefresh={() => void store.refreshPending()}
      />

      {snapshot.pendingElicitation ? (
        <McpElicitationCard
          elicitation={snapshot.pendingElicitation}
          busy={snapshot.respondingElicitation}
          onRespond={(token, action, content) =>
            void store.respondElicitation(token, action, content)
          }
        />
      ) : null}

      <McpToolPinReviewBar
        pins={snapshot.frozenToolPins}
        approvingPinKey={snapshot.approvingPinKey}
        onApprove={(server, tool, fingerprint) =>
          void store.approveToolPin(server, tool, fingerprint)
        }
      />

      <McpEnvironmentManifestPanel entries={snapshot.environmentManifest} />

      {form ? (
        <section
          aria-label={form.mode === "create" ? "新增 MCP 服务" : "编辑 MCP 服务"}
          className="rounded-[12px] border border-[var(--ol-line)] bg-[var(--ol-card)] p-4"
        >
          <div className="mb-3 flex items-center justify-between gap-2">
            <h3 className="text-[14px] font-semibold text-[var(--ol-ink)]">
              {form.mode === "create" ? "新增 MCP 服务" : `编辑服务：${form.previousName}`}
            </h3>
            <Button
              variant="ghost"
              size="sm"
              data-ol-settings-anchor="mcp:form:cancel"
              onClick={() => setForm(null)}
            >
              取消
            </Button>
          </div>

          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <label className="flex flex-col gap-1 text-xs text-[var(--ol-muted)]">
              <span>服务名称</span>
              <input
                type="text"
                aria-label="服务名称"
                data-ol-settings-anchor="mcp:form:name"
                value={form.name}
                placeholder="例如 filesystem"
                onChange={(e) => setForm({ ...form, name: e.currentTarget.value })}
                className="h-8 rounded-[8px] border border-[var(--ol-line)] bg-[var(--ol-paper)] px-2.5 text-[13px] text-[var(--ol-ink)] focus:outline-none focus-visible:outline-2 focus-visible:outline-[var(--ol-cool)]"
              />
            </label>

            <label
              className="flex flex-col gap-1 text-xs text-[var(--ol-muted)]"
              data-ol-settings-anchor="mcp:form:transport"
            >
              <span>传输协议</span>
              <div className="flex h-8 items-center gap-1 rounded-[8px] border border-[var(--ol-line)] bg-[var(--ol-paper)] p-0.5">
                {(["stdio", "sse", "http"] as const).map((transport) => (
                  <button
                    key={transport}
                    type="button"
                    aria-pressed={form.transport === transport}
                    onClick={() => setForm({ ...form, transport })}
                    className={cn(
                      "flex-1 cursor-pointer rounded-[6px] py-1 text-[12px] font-medium uppercase transition-colors",
                      form.transport === transport
                        ? "bg-[var(--ol-selected)] text-[var(--ol-ink)]"
                        : "text-[var(--ol-muted)] hover:text-[var(--ol-ink)]",
                    )}
                  >
                    {transport}
                  </button>
                ))}
              </div>
            </label>

            {form.transport === "stdio" ? (
              <>
                <label className="flex flex-col gap-1 text-xs text-[var(--ol-muted)] sm:col-span-2">
                  <span>启动命令（command）</span>
                  <input
                    type="text"
                    aria-label="启动命令"
                    data-ol-settings-anchor="mcp:form:command"
                    value={form.command}
                    placeholder="例如 npx 或 /usr/local/bin/mcp-server"
                    onChange={(e) => setForm({ ...form, command: e.currentTarget.value })}
                    className="h-8 rounded-[8px] border border-[var(--ol-line)] bg-[var(--ol-paper)] px-2.5 text-[13px] text-[var(--ol-ink)] focus:outline-none"
                  />
                </label>

                <label className="flex flex-col gap-1 text-xs text-[var(--ol-muted)]">
                  <span>参数（每行一个）</span>
                  <textarea
                    rows={3}
                    aria-label="参数"
                    data-ol-settings-anchor="mcp:form:args"
                    value={form.argsText}
                    placeholder={"-y\n@modelcontextprotocol/server-filesystem"}
                    onChange={(e) => setForm({ ...form, argsText: e.currentTarget.value })}
                    className="rounded-[8px] border border-[var(--ol-line)] bg-[var(--ol-paper)] p-2 font-mono text-[12px] text-[var(--ol-ink)] focus:outline-none"
                  />
                </label>

                <label className="flex flex-col gap-1 text-xs text-[var(--ol-muted)]">
                  <span>环境变量（KEY=VALUE，每行一项）</span>
                  <textarea
                    rows={3}
                    aria-label="环境变量"
                    data-ol-settings-anchor="mcp:form:env"
                    value={form.envText}
                    placeholder="API_TOKEN=..."
                    onChange={(e) => setForm({ ...form, envText: e.currentTarget.value })}
                    className="rounded-[8px] border border-[var(--ol-line)] bg-[var(--ol-paper)] p-2 font-mono text-[12px] text-[var(--ol-ink)] focus:outline-none"
                  />
                </label>

                <label className="flex flex-col gap-1 text-xs text-[var(--ol-muted)] sm:col-span-2">
                  <span>工作目录（可选 cwd）</span>
                  <input
                    type="text"
                    aria-label="工作目录"
                    data-ol-settings-anchor="mcp:form:cwd"
                    value={form.cwd}
                    placeholder="留空则默认当前工作区"
                    onChange={(e) => setForm({ ...form, cwd: e.currentTarget.value })}
                    className="h-8 rounded-[8px] border border-[var(--ol-line)] bg-[var(--ol-paper)] px-2.5 text-[13px] text-[var(--ol-ink)] focus:outline-none"
                  />
                </label>
              </>
            ) : (
              <>
                <label className="flex flex-col gap-1 text-xs text-[var(--ol-muted)] sm:col-span-2">
                  <span>远程 URL（http:// 或 https://）</span>
                  <input
                    type="url"
                    aria-label="远程 URL"
                    data-ol-settings-anchor="mcp:form:url"
                    value={form.url}
                    placeholder="https://example.com/mcp"
                    onChange={(e) => setForm({ ...form, url: e.currentTarget.value })}
                    className="h-8 rounded-[8px] border border-[var(--ol-line)] bg-[var(--ol-paper)] px-2.5 text-[13px] text-[var(--ol-ink)] focus:outline-none"
                  />
                </label>

                <label className="flex flex-col gap-1 text-xs text-[var(--ol-muted)] sm:col-span-2">
                  <span>请求头（HeaderName: Value，每行一项，可选）</span>
                  <textarea
                    rows={3}
                    aria-label="请求头"
                    data-ol-settings-anchor="mcp:form:headers"
                    value={form.headersText}
                    placeholder="Authorization: Bearer ..."
                    onChange={(e) => setForm({ ...form, headersText: e.currentTarget.value })}
                    className="rounded-[8px] border border-[var(--ol-line)] bg-[var(--ol-paper)] p-2 font-mono text-[12px] text-[var(--ol-ink)] focus:outline-none"
                  />
                </label>
              </>
            )}
          </div>

          <div className="mt-4 flex flex-wrap items-center justify-end gap-2">
            {snapshot.parseError ? (
              <Button
                variant="danger"
                size="sm"
                disabled={snapshot.saving}
                onClick={() => void handleSubmit(true)}
              >
                强制覆盖保存
              </Button>
            ) : null}
            <Button
              variant="primary"
              size="sm"
              data-ol-settings-anchor="mcp:form:save"
              disabled={snapshot.saving}
              onClick={() => void handleSubmit(false)}
            >
              {snapshot.saving ? "保存中..." : "保存配置"}
            </Button>
          </div>
        </section>
      ) : null}

      {snapshot.loading && snapshot.servers.length === 0 ? (
        <div className="rounded-[12px] border border-[var(--ol-line)] bg-[var(--ol-card)] px-5 py-10 text-center text-sm text-[var(--ol-muted)]">
          正在读取 MCP 服务配置...
        </div>
      ) : snapshot.servers.length === 0 ? (
        <section className="flex flex-col items-center justify-center gap-3 rounded-[12px] border border-dashed border-[var(--ol-line)] bg-[var(--ol-card)] px-6 py-12 text-center">
          <div className="flex h-11 w-11 items-center justify-center rounded-[12px] border border-[var(--ol-line)] bg-[var(--ol-paper)] text-[var(--ol-muted)]">
            <SolarIcon name="mcp" size={22} />
          </div>
          <div>
            <h3 className="text-[14px] font-semibold text-[var(--ol-ink)]">
              尚未配置任何 MCP 服务
            </h3>
            <p className="mt-1 max-w-[420px] text-[12.5px] text-[var(--ol-muted)]">
              添加本地 stdio 或远端 SSE / HTTP 服务后，即可在这里连接、重新发现工具并查看运行状态。
            </p>
          </div>
          <Button variant="primary" size="sm" onClick={() => setForm(EMPTY_FORM)}>
            添加第一个 MCP 服务
          </Button>
        </section>
      ) : (
        <div className="flex flex-col gap-3">
          {snapshot.servers.map((entry) => {
            const statusMeta = statusBadgeMeta(entry.state);
            const isDeleting = confirmDelete === entry.config.name;
            const showTools = expandedTools === entry.config.name;
            const showLog = expandedLog === entry.config.name;
            const endpointSummary =
              entry.config.transport === "stdio"
                ? [entry.config.command, ...entry.config.args].join(" ")
                : entry.config.url;

            return (
              <article
                key={entry.config.name}
                className="rounded-[12px] border border-[var(--ol-line)] bg-[var(--ol-card)] p-4"
              >
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="text-[14px] font-semibold text-[var(--ol-ink)]">
                        {entry.config.name}
                      </span>
                      <Badge variant="default">{entry.config.transport.toUpperCase()}</Badge>
                      <Badge variant={statusMeta.variant}>{statusMeta.label}</Badge>
                      <Badge variant={entry.toolCount > 0 ? "accent" : "muted"}>
                        {entry.toolCount} 工具
                      </Badge>
                      {entry.awaitingAuth ? <Badge variant="warning">等待 OAuth 授权</Badge> : null}
                      {hasAnyMcpChange(entry.pendingChanges) && entry.pendingChanges ? (
                        <Badge variant="warning">
                          变更：{formatMcpChangeLabels(entry.pendingChanges).join("/")}
                        </Badge>
                      ) : null}
                      {entry.toolPins.some((p) => p.frozen) ? (
                        <Badge variant="danger">工具待审批</Badge>
                      ) : null}
                      {!entry.enabled ? <Badge variant="muted">已禁用</Badge> : null}
                    </div>
                    <p className="mt-1.5 truncate font-mono text-[12px] text-[var(--ol-muted)]">
                      {endpointSummary || "未填写入口地址"}
                    </p>
                    {entry.lastError ? (
                      <pre className="mt-1.5 max-h-28 overflow-y-auto whitespace-pre-wrap break-words rounded-[8px] border border-[var(--ol-danger-border)] bg-[var(--ol-danger-bg)] px-2.5 py-2 font-mono text-[11.5px] leading-relaxed text-[var(--ol-danger)]">
                        {entry.lastError}
                      </pre>
                    ) : null}
                  </div>

                  <div className="flex items-center gap-2">
                    <Switch
                      checked={entry.enabled}
                      aria-label={`启用 ${entry.config.name}`}
                      disabled={snapshot.saving}
                      onCheckedChange={(checked) => {
                        void store.setServerEnabled(entry.config.name, checked);
                      }}
                    />
                  </div>
                </div>

                <div className="mt-3 flex flex-wrap items-center justify-between gap-2 border-t border-[var(--ol-line)] pt-3">
                  <div className="flex flex-wrap items-center gap-1.5">
                    <Button
                      variant="secondary"
                      size="sm"
                      disabled={entry.busy || !entry.enabled}
                      onClick={() => void store.connectServer(entry.config.name)}
                    >
                      {entry.state === "connected" ? "重连" : "连接"}
                    </Button>
                    {entry.busy || entry.awaitingAuth ? (
                      <Button
                        variant="secondary"
                        size="sm"
                        className="border-[var(--ol-warning-border)] text-[var(--ol-warning)]"
                        onClick={() => void store.cancelPending(entry.config.name)}
                      >
                        取消
                      </Button>
                    ) : null}
                    <Button
                      variant="secondary"
                      size="sm"
                      disabled={entry.busy || !entry.enabled}
                      onClick={() => void store.rediscoverServer(entry.config.name)}
                    >
                      重新发现
                    </Button>
                    <Button
                      variant="ghost"
                      size="sm"
                      disabled={entry.busy}
                      onClick={() => void store.disconnectServer(entry.config.name)}
                    >
                      断开
                    </Button>
                    {entry.tools.length > 0 ? (
                      <Button
                        variant="ghost"
                        size="sm"
                        onClick={() =>
                          setExpandedTools(showTools ? null : entry.config.name)
                        }
                      >
                        {showTools ? "收起工具" : `查看工具 (${entry.tools.length})`}
                      </Button>
                    ) : null}
                    <Button
                      variant="ghost"
                      size="sm"
                      disabled={entry.busy || logLoading === entry.config.name}
                      onClick={() => void toggleServerLog(entry.config.name)}
                    >
                      {logLoading === entry.config.name
                        ? "读取日志..."
                        : showLog
                          ? "收起日志"
                          : "查看日志"}
                    </Button>
                  </div>

                  <div className="flex items-center gap-1.5">
                    <Button
                      variant="ghost"
                      size="sm"
                      onClick={() => {
                        store.clearMessages();
                        setForm(entryToForm(entry));
                      }}
                    >
                      编辑
                    </Button>
                    {isDeleting ? (
                      <>
                        <Button
                          variant="danger"
                          size="sm"
                          disabled={snapshot.saving}
                          onClick={() => {
                            void store.removeServer(entry.config.name);
                            setConfirmDelete(null);
                          }}
                        >
                          确认删除
                        </Button>
                        <Button
                          variant="ghost"
                          size="sm"
                          onClick={() => setConfirmDelete(null)}
                        >
                          取消
                        </Button>
                      </>
                    ) : (
                      <Button
                        variant="ghost"
                        size="sm"
                        onClick={() => setConfirmDelete(entry.config.name)}
                      >
                        删除
                      </Button>
                    )}
                  </div>
                </div>

                {showTools && entry.tools.length > 0 ? (
                  <div className="mt-3 rounded-[10px] border border-[var(--ol-line)] bg-[var(--ol-paper)] p-3">
                    <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                      {entry.tools.map((tool) => (
                        <div
                          key={tool.name}
                          className="rounded-[8px] border border-[var(--ol-line)] bg-[var(--ol-card)] px-2.5 py-2"
                        >
                          <div className="truncate font-mono text-[12px] font-medium text-[var(--ol-ink)]">
                            {tool.name}
                          </div>
                          {tool.description ? (
                            <p className="mt-0.5 line-clamp-2 text-[11.5px] text-[var(--ol-muted)]">
                              {tool.description}
                            </p>
                          ) : null}
                        </div>
                      ))}
                    </div>
                  </div>
                ) : null}
                {showLog ? (
                  <div
                    className="mt-3 rounded-[10px] border border-[var(--ol-line)] bg-[var(--ol-paper)] p-3"
                    data-ol-mcp-log={entry.config.name}
                  >
                    {logLoading === entry.config.name ? (
                      <p className="text-[12px] text-[var(--ol-muted)]">正在读取服务日志...</p>
                    ) : entry.serverLogError ? (
                      <p className="break-words text-[12px] text-[var(--ol-danger)]">
                        读取服务日志失败：{entry.serverLogError}
                      </p>
                    ) : entry.serverLog.length > 0 ? (
                      <pre className="max-h-56 overflow-auto whitespace-pre-wrap break-words font-mono text-[11.5px] leading-relaxed text-[var(--ol-muted)]">
                        {entry.serverLog.join("\n")}
                      </pre>
                    ) : (
                      <p className="text-[12px] text-[var(--ol-muted)]">暂无服务日志。</p>
                    )}
                  </div>
                ) : null}
              </article>
            );
          })}
        </div>
      )}
    </div>
  );
}
