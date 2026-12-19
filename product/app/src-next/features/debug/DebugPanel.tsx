/**
 * 极简真实 DAP 调试面板（React）。
 * - 依赖边界：仅消费本目录 `debugStore`、`shared/ErrorBoundary`、`shared/ui` 与 `lucide-react`；
 * - 严格全 `--ol-*` 语义变量（零硬编码十六进制色值）；
 * - 零假数据：无活动会话/未连接桌面端时诚实展示空态与环境提示。
 */

import { useEffect, useMemo, useState, useSyncExternalStore, type FormEvent } from "react";
import { AlertCircle, Bug, Play, RefreshCw, Send, Square, Trash2 } from "lucide-react";
import { ErrorBoundary } from "../../shared/ErrorBoundary";
import { Badge, Button, cn } from "../../shared/ui";
import {
  createDebugStore,
  inferAdapterForFile,
  KNOWN_DEBUG_ADAPTER_IDS,
  splitCommandArgs,
  type DebugLogLevel,
  type DebugStore,
} from "./debugStore";

export interface DebugPanelProps {
  readonly store?: DebugStore;
  readonly activeFilePath?: string | null;
  readonly workspaceRoot?: string | null;
  readonly className?: string;
}

function getLogLevelClass(level: DebugLogLevel): string {
  switch (level) {
    case "error":
    case "stderr":
      return "text-[var(--ol-danger)]";
    case "request":
      return "text-[var(--ol-cool)]";
    case "response":
      return "text-[var(--ol-success)]";
    case "event":
      return "text-[var(--ol-warning)]";
    default:
      return "text-[var(--ol-muted)]";
  }
}

function formatLogTime(ts: number): string {
  const d = new Date(ts);
  return `${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}:${String(d.getSeconds()).padStart(2, "0")}`;
}

function DebugPanelContent({
  store: externalStore,
  activeFilePath,
  workspaceRoot,
  className,
}: DebugPanelProps) {
  const ownedStore = useMemo(() => (externalStore ? null : createDebugStore()), [externalStore]);
  const store = externalStore ?? ownedStore!;

  useEffect(() => {
    return () => {
      ownedStore?.dispose();
    };
  }, [ownedStore]);

  const snap = useSyncExternalStore(store.subscribe, store.getSnapshot, store.getSnapshot);

  const [adapterId, setAdapterId] = useState<string>(() => inferAdapterForFile(activeFilePath));
  const [program, setProgram] = useState<string>(() => activeFilePath ?? "");
  const [cwd, setCwd] = useState<string>(() => workspaceRoot ?? "");
  const [programArgs, setProgramArgs] = useState<string>("");
  const [customCommand, setCustomCommand] = useState<string>("");
  const [customAdapterArgs, setCustomAdapterArgs] = useState<string>("");
  const [dapCommand, setDapCommand] = useState<string>("initialize");
  const [dapArgsJson, setDapArgsJson] = useState<string>(
    '{"clientID":"openlumind","adapterID":"python","linesStartAt1":true,"columnsStartAt1":true,"pathFormat":"path"}',
  );
  const [formError, setFormError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  // 自动跟随当前打开文件与工作区根目录预填表单
  useEffect(() => {
    if (activeFilePath) {
      setProgram(activeFilePath);
      const inferred = inferAdapterForFile(activeFilePath);
      setAdapterId((prev) =>
        (KNOWN_DEBUG_ADAPTER_IDS as readonly string[]).includes(prev) ? inferred : prev,
      );
    }
  }, [activeFilePath]);

  useEffect(() => {
    if (workspaceRoot !== undefined && workspaceRoot !== null) {
      setCwd(workspaceRoot);
    }
  }, [workspaceRoot]);

  // 挂载时自动拉取一次真实 DAP 适配器列表
  useEffect(() => {
    if (snap.desktopRuntime) {
      void store.refreshAdapters().catch(() => {});
    }
  }, [snap.desktopRuntime, store]);

  const runningAdapters = snap.activeAdapterIds;
  const targetAdapterId = snap.activeAdapterId ?? runningAdapters[0] ?? null;

  const handleStart = async (event: FormEvent) => {
    event.preventDefault();
    setBusy(true);
    try {
      await store.startSession({
        adapterId,
        command: customCommand.trim(),
        args: splitCommandArgs(customAdapterArgs),
        cwd: cwd.trim() || null,
        program: program.trim() || null,
        programArgs: splitCommandArgs(programArgs),
      });
    } catch {
      // 真实错误已记录至 store.lastError 与日志区
    } finally {
      setBusy(false);
    }
  };

  const handleStop = async (id: string) => {
    setBusy(true);
    try {
      await store.stopSession(id);
    } catch {
      // 真实错误已记录至 store.lastError 与日志区
    } finally {
      setBusy(false);
    }
  };

  const handleQuickRequest = async (cmd: string, args: Record<string, unknown>) => {
    if (!targetAdapterId) return;
    setBusy(true);
    try {
      await store.sendRequest(targetAdapterId, cmd, args);
    } catch {
      // 真实错误已记录至日志
    } finally {
      setBusy(false);
    }
  };

  const handleSendCustom = async (event: FormEvent) => {
    event.preventDefault();
    if (!targetAdapterId) return;
    const cmd = dapCommand.trim();
    if (!cmd) {
      setFormError("请输入 DAP 命令名");
      return;
    }
    let parsedArgs: Record<string, unknown> = {};
    const trimmed = dapArgsJson.trim();
    if (trimmed) {
      try {
        const value = JSON.parse(trimmed) as unknown;
        if (!value || typeof value !== "object" || Array.isArray(value)) {
          setFormError("DAP 参数必须是 JSON 对象");
          return;
        }
        parsedArgs = value as Record<string, unknown>;
      } catch (err) {
        setFormError(`JSON 解析失败：${err instanceof Error ? err.message : String(err)}`);
        return;
      }
    }
    setFormError(null);
    await handleQuickRequest(cmd, parsedArgs);
  };

  return (
    <div
      data-ol-debug-panel="true"
      className={cn(
        "flex min-h-0 flex-1 flex-col gap-2.5 overflow-y-auto px-2.5 pb-3 text-[12px] text-[var(--ol-text)]",
        className,
      )}
    >
      {/* 头部状态条 */}
      <div className="flex items-center justify-between gap-2 border-b border-[var(--ol-line)] pb-2">
        <div className="flex min-w-0 items-center gap-1.5 font-medium text-[var(--ol-ink)]">
          <Bug className="h-3.5 w-3.5 shrink-0 text-[var(--ol-muted)]" />
          <span className="truncate">DAP 调试</span>
          <Badge variant={runningAdapters.length > 0 ? "success" : "muted"}>
            {runningAdapters.length > 0 ? `运行中 ${runningAdapters.length}` : "未启动"}
          </Badge>
        </div>
        <Button
          type="button"
          size="sm"
          variant="ghost"
          aria-label="刷新调试适配器列表"
          title="刷新调试适配器列表"
          disabled={!snap.desktopRuntime || snap.loading}
          onClick={() => void store.refreshAdapters().catch(() => {})}
          className="h-6 w-6 p-0"
        >
          <RefreshCw className={cn("h-3.5 w-3.5", snap.loading && "animate-spin")} />
        </Button>
      </div>

      {/* 环境诚实提示 */}
      {!snap.desktopRuntime && (
        <div
          role="status"
          className="rounded-[var(--ol-radius)] border border-[var(--ol-line)] bg-[var(--ol-well)] px-2.5 py-2 text-[11.5px] leading-relaxed text-[var(--ol-muted)]"
        >
          当前为浏览器预览模式，未连接桌面端 DAP 调试后端（<code className="font-[var(--ol-mono)]">dap_start</code> /{" "}
          <code className="font-[var(--ol-mono)]">dap_list</code>）。请在桌面端启动真实调试会话。
        </div>
      )}

      {/* 真实错误透传 */}
      {snap.lastError && (
        <div
          role="alert"
          className="flex items-start gap-1.5 rounded-[var(--ol-radius)] border border-[var(--ol-danger)]/40 bg-[var(--ol-danger-bg)] px-2.5 py-2 text-[11.5px] text-[var(--ol-danger)]"
        >
          <AlertCircle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
          <span className="min-w-0 break-all">{snap.lastError}</span>
        </div>
      )}

      {/* 活跃会话列表 */}
      <section className="flex flex-col gap-1.5" aria-label="活跃调试会话">
        <div className="flex items-center justify-between text-[11px] font-medium text-[var(--ol-muted)]">
          <span>活跃会话</span>
          <span>{runningAdapters.length}</span>
        </div>
        {runningAdapters.length === 0 ? (
          <div className="rounded-[var(--ol-radius)] border border-dashed border-[var(--ol-line)] px-2.5 py-2 text-[11.5px] text-[var(--ol-muted)]">
            {snap.desktopRuntime
              ? "暂无活动调试会话，可在下方选择适配器并启动。"
              : "无活动调试会话（预览模式）"}
          </div>
        ) : (
          <ul className="flex flex-col gap-1">
            {runningAdapters.map((id) => {
              const meta = snap.sessions[id];
              return (
                <li
                  key={id}
                  className="flex items-center justify-between gap-2 rounded-[var(--ol-radius)] border border-[var(--ol-line)] bg-[var(--ol-card)] px-2 py-1.5"
                >
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-1.5">
                      <span className="truncate font-medium text-[var(--ol-ink)]">{id}</span>
                      <Badge variant={meta?.status === "stopped" ? "warning" : "success"}>
                        {meta?.status === "stopped"
                          ? meta.stopReason || "已暂停"
                          : "运行中"}
                      </Badge>
                    </div>
                    {meta?.program && (
                      <div className="truncate font-[var(--ol-mono)] text-[10.5px] text-[var(--ol-muted)]" title={meta.program}>
                        {meta.program}
                      </div>
                    )}
                  </div>
                  <Button
                    type="button"
                    size="sm"
                    variant="ghost"
                    disabled={busy}
                    onClick={() => void handleStop(id)}
                    aria-label={`停止 ${id}`}
                    title={`停止 ${id}`}
                    className="h-6 gap-1 px-1.5 text-[11px] text-[var(--ol-danger)]"
                  >
                    <Square className="h-3 w-3" />
                    停止
                  </Button>
                </li>
              );
            })}
          </ul>
        )}
      </section>

      {/* 启动调试表单 */}
      <form
        onSubmit={(e) => void handleStart(e)}
        aria-label="启动调试配置"
        className="flex flex-col gap-2 rounded-[var(--ol-radius)] border border-[var(--ol-line)] bg-[var(--ol-well)]/60 p-2.5"
      >
        <div className="text-[11px] font-medium text-[var(--ol-muted)]">启动调试</div>

        <label className="flex flex-col gap-1">
          <span className="text-[11px] text-[var(--ol-muted)]">适配器</span>
          <select
            value={adapterId}
            onChange={(e) => setAdapterId(e.target.value)}
            aria-label="调试适配器"
            className="h-7 rounded-[6px] border border-[var(--ol-line)] bg-[var(--ol-card)] px-2 text-[12px] text-[var(--ol-ink)] outline-none"
          >
            {KNOWN_DEBUG_ADAPTER_IDS.map((id) => (
              <option key={id} value={id}>
                {id}
              </option>
            ))}
            {snap.adapters
              .filter((info) => !(KNOWN_DEBUG_ADAPTER_IDS as readonly string[]).includes(info.adapter))
              .map((info) => (
                <option key={info.adapter} value={info.adapter}>
                  {info.adapter}
                </option>
              ))}
          </select>
        </label>

        <label className="flex flex-col gap-1">
          <span className="text-[11px] text-[var(--ol-muted)]">目标程序 / 文件</span>
          <input
            type="text"
            value={program}
            onChange={(e) => setProgram(e.target.value)}
            placeholder={activeFilePath || "例如 /path/to/main.py"}
            className="h-7 rounded-[6px] border border-[var(--ol-line)] bg-[var(--ol-card)] px-2 font-[var(--ol-mono)] text-[11.5px] text-[var(--ol-ink)] outline-none"
          />
        </label>

        <label className="flex flex-col gap-1">
          <span className="text-[11px] text-[var(--ol-muted)]">工作目录 (cwd)</span>
          <input
            type="text"
            value={cwd}
            onChange={(e) => setCwd(e.target.value)}
            placeholder={workspaceRoot || "可选，默认跟随工作区"}
            className="h-7 rounded-[6px] border border-[var(--ol-line)] bg-[var(--ol-card)] px-2 font-[var(--ol-mono)] text-[11.5px] text-[var(--ol-ink)] outline-none"
          />
        </label>

        <label className="flex flex-col gap-1">
          <span className="text-[11px] text-[var(--ol-muted)]">程序参数 (args)</span>
          <input
            type="text"
            value={programArgs}
            onChange={(e) => setProgramArgs(e.target.value)}
            placeholder="可选，空格分隔"
            className="h-7 rounded-[6px] border border-[var(--ol-line)] bg-[var(--ol-card)] px-2 font-[var(--ol-mono)] text-[11.5px] text-[var(--ol-ink)] outline-none"
          />
        </label>

        <details className="text-[11px] text-[var(--ol-muted)]">
          <summary className="cursor-pointer select-none py-0.5 hover:text-[var(--ol-ink)]">
            自定义适配器命令（留空使用内置默认）
          </summary>
          <div className="mt-1.5 flex flex-col gap-1.5">
            <input
              type="text"
              value={customCommand}
              onChange={(e) => setCustomCommand(e.target.value)}
              placeholder="如 python3 / dlv / lldb-dap"
              aria-label="自定义适配器命令"
              className="h-7 rounded-[6px] border border-[var(--ol-line)] bg-[var(--ol-card)] px-2 font-[var(--ol-mono)] text-[11.5px] text-[var(--ol-ink)] outline-none"
            />
            <input
              type="text"
              value={customAdapterArgs}
              onChange={(e) => setCustomAdapterArgs(e.target.value)}
              placeholder="如 -m debugpy.adapter"
              aria-label="自定义适配器参数"
              className="h-7 rounded-[6px] border border-[var(--ol-line)] bg-[var(--ol-card)] px-2 font-[var(--ol-mono)] text-[11.5px] text-[var(--ol-ink)] outline-none"
            />
          </div>
        </details>

        <div className="flex items-center gap-1.5 pt-0.5">
          <Button
            type="submit"
            size="sm"
            variant="primary"
            disabled={!snap.desktopRuntime || busy}
            className="h-7 flex-1 gap-1 text-[11.5px]"
          >
            <Play className="h-3 w-3" />
            启动调试
          </Button>
          {targetAdapterId && (
            <Button
              type="button"
              size="sm"
              variant="secondary"
              disabled={busy}
              onClick={() => void handleStop(targetAdapterId)}
              className="h-7 gap-1 px-2.5 text-[11.5px]"
            >
              <Square className="h-3 w-3" />
              停止
            </Button>
          )}
        </div>
      </form>

      {/* 发送 DAP 请求（仅活跃会话时显示） */}
      {targetAdapterId && (
        <form
          onSubmit={(e) => void handleSendCustom(e)}
          aria-label="发送 DAP 命令"
          className="flex flex-col gap-1.5 rounded-[var(--ol-radius)] border border-[var(--ol-line)] bg-[var(--ol-card)] p-2.5"
        >
          <div className="flex items-center justify-between">
            <span className="text-[11px] font-medium text-[var(--ol-muted)]">
              发送 DAP 请求 ({targetAdapterId})
            </span>
          </div>
          <div className="flex flex-wrap gap-1">
            <Button
              type="button"
              size="sm"
              variant="ghost"
              disabled={busy}
              onClick={() =>
                void handleQuickRequest("initialize", {
                  clientID: "openlumind",
                  adapterID: targetAdapterId,
                  linesStartAt1: true,
                  columnsStartAt1: true,
                  pathFormat: "path",
                })
              }
              className="h-6 px-1.5 text-[10.5px]"
            >
              initialize
            </Button>
            <Button
              type="button"
              size="sm"
              variant="ghost"
              disabled={busy || !program.trim()}
              onClick={() =>
                void handleQuickRequest("launch", {
                  program: program.trim(),
                  args: splitCommandArgs(programArgs),
                  cwd: cwd.trim() || undefined,
                  noDebug: false,
                })
              }
              className="h-6 px-1.5 text-[10.5px]"
            >
              launch
            </Button>
            <Button
              type="button"
              size="sm"
              variant="ghost"
              disabled={busy}
              onClick={() => void handleQuickRequest("disconnect", { terminateDebuggee: true })}
              className="h-6 px-1.5 text-[10.5px]"
            >
              disconnect
            </Button>
          </div>
          <input
            type="text"
            value={dapCommand}
            onChange={(e) => setDapCommand(e.target.value)}
            placeholder="DAP command"
            aria-label="DAP 命令名"
            className="h-7 rounded-[6px] border border-[var(--ol-line)] bg-[var(--ol-paper)] px-2 font-[var(--ol-mono)] text-[11px] text-[var(--ol-ink)] outline-none"
          />
          <textarea
            rows={2}
            value={dapArgsJson}
            onChange={(e) => {
              setDapArgsJson(e.target.value);
              if (formError) setFormError(null);
            }}
            aria-label="DAP 参数 JSON"
            className="resize-y rounded-[6px] border border-[var(--ol-line)] bg-[var(--ol-paper)] p-1.5 font-[var(--ol-mono)] text-[10.5px] text-[var(--ol-ink)] outline-none"
          />
          {formError && (
            <div role="alert" className="text-[11px] text-[var(--ol-danger)]">
              {formError}
            </div>
          )}
          <Button type="submit" size="sm" variant="secondary" disabled={busy} className="h-7 gap-1 text-[11.5px]">
            <Send className="h-3 w-3" />
            发送
          </Button>
        </form>
      )}

      {/* 调试日志区 */}
      <section className="flex min-h-[120px] flex-1 flex-col gap-1.5" aria-label="调试日志">
        <div className="flex items-center justify-between">
          <span className="text-[11px] font-medium text-[var(--ol-muted)]">
            调试日志 ({snap.logs.length})
          </span>
          <Button
            type="button"
            size="sm"
            variant="ghost"
            disabled={snap.logs.length === 0}
            onClick={() => store.clearLogs()}
            aria-label="清空调试日志"
            className="h-6 gap-1 px-1.5 text-[10.5px]"
          >
            <Trash2 className="h-3 w-3" />
            清空
          </Button>
        </div>
        <div className="min-h-[96px] flex-1 overflow-auto rounded-[var(--ol-radius)] border border-[var(--ol-line)] bg-[var(--ol-paper)] p-2 font-[var(--ol-mono)] text-[10.5px] leading-relaxed">
          {snap.logs.length === 0 ? (
            <div className="text-[var(--ol-muted)]">暂无调试日志</div>
          ) : (
            <ul className="flex flex-col gap-1">
              {snap.logs.map((entry) => (
                <li key={entry.id} className="break-all whitespace-pre-wrap">
                  <span className="mr-1.5 text-[var(--ol-muted)]">{formatLogTime(entry.ts)}</span>
                  <span className="mr-1.5 font-medium text-[var(--ol-ink)]">[{entry.adapterId}]</span>
                  <span className={getLogLevelClass(entry.level)}>{entry.message}</span>
                </li>
              ))}
            </ul>
          )}
        </div>
      </section>
    </div>
  );
}

export function DebugPanel(props: DebugPanelProps) {
  return (
    <ErrorBoundary scope="debug-panel">
      <DebugPanelContent {...props} />
    </ErrorBoundary>
  );
}
