/**
 * 声明式 Workflow 与 `test_flow` 可视化面板组件（React）。
 * - 零假数据：已彻底移除示例假 YAML 与模拟执行；
 * - 通过注入的 `WorkflowFilePort` 真实加载工作区 `.openlumind/workflows/*.yaml` 或 `workflows/*.yaml`；
 * - 未绑定真实执行器时明确提示「未连接执行器」，严禁假成功；
 * - 全部颜色消费 `tokens.css` 语义变量（零硬编码十六进制），外包 `<ErrorBoundary scope="workflow-panel" />`。
 */

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { AlertCircle, FilePlus2, RefreshCw } from "lucide-react";
import { ErrorBoundary } from "../../shared/ErrorBoundary";
import { Badge, Button, Separator } from "../../shared/ui";
import {
  buildBlankWorkflowTemplate,
  createWorkflowFile,
  loadWorkspaceWorkflows,
  verifyWorkflowSourceFile,
  type LoadedWorkflowEntry,
  type WorkflowFilePort,
} from "./workflowLoader";
import {
  parseWorkflowDefinition,
  type WorkflowDefinition,
  type WorkflowStepSpec,
} from "./workflowParser";
import {
  createWorkflowRunId,
  runWorkflowDefinition,
  type WorkflowRunResult,
  type WorkflowStepExecutor,
  type WorkflowStepReceipt,
  type WorkflowStepStatus,
} from "./workflowRunner";
import type { TestFlowRunResult } from "./testFlowRunner";
import type { TestFlowService } from "./testFlowService";
import { isWorkflowJournalStorageErrorCode } from "./workflowJournal";
import type { WorkflowPanelRuntimePort } from "./workflowPanelRuntime";
import { TestFlowPanelSection } from "./TestFlowPanelSection";

type RuntimeAlert = {
  readonly kind: "conflict" | "storage" | "source-stale" | "review" | "info";
  readonly code?: string;
  readonly message: string;
  readonly runIds?: readonly string[];
};

function extractConflictRunIds(
  candidates: readonly (string | undefined)[],
  message: string,
): string[] {
  const out: string[] = [];
  for (const id of candidates) {
    const clean = id?.trim();
    if (clean && !out.includes(clean)) out.push(clean);
  }
  if (out.length === 0) {
    for (const match of message.matchAll(/\bwf_[A-Za-z0-9_-]+\b/g)) {
      const id = match[0];
      if (!out.includes(id)) out.push(id);
    }
  }
  return out;
}

export function buildRuntimeAlert(
  code: string | undefined,
  message: string,
  runIdCandidates: readonly (string | undefined)[] = [],
): RuntimeAlert {
  if (code === "RESULT_UNKNOWN") {
    const runIds = extractConflictRunIds(runIdCandidates, message);
    return {
      kind: "review",
      code,
      message,
      ...(runIds.length > 0 ? { runIds } : {}),
    };
  }
  if (code === "WORKFLOW_JOURNAL_PENDING_CONFLICT") {
    const runIds = extractConflictRunIds(runIdCandidates, message);
    return {
      kind: "conflict",
      code,
      message,
      ...(runIds.length > 0 ? { runIds } : {}),
    };
  }
  if (isWorkflowJournalStorageErrorCode(code)) {
    return { kind: "storage", code, message };
  }
  if (code === "WORKFLOW_SOURCE_CHANGED") {
    return { kind: "source-stale", code, message };
  }
  const formatted =
    code && !message.includes(code) ? `${message}（${code}）` : message;
  return { kind: "info", ...(code ? { code } : {}), message: formatted };
}

export interface WorkflowPanelProps {
  readonly initialSource?: string;
  readonly workspaceRoot?: string | null;
  readonly sessionId?: string | null;
  readonly filePort?: WorkflowFilePort;
  readonly executor?: WorkflowStepExecutor;
  readonly onExecuteStep?: (stepId: string, kind: string, step: WorkflowStepSpec) => Promise<unknown>;
  readonly onCreateWorkflow?: (suggestedName: string) => Promise<string | void> | string | void;
  readonly testFlow?: Pick<TestFlowService, "execute">;
  readonly testFlowResult?: TestFlowRunResult | null;
  /** 宿主注入的冻结上下文、durable journal 与在途取消登记端口。 */
  readonly runtime?: WorkflowPanelRuntimePort;
}

function getStatusBadgeVariant(
  status: WorkflowStepStatus,
): "default" | "accent" | "success" | "warning" | "danger" | "muted" {
  switch (status) {
    case "done":
      return "success";
    case "running":
      return "accent";
    case "failed":
    case "blocked":
      return "danger";
    case "cancelled":
      return "warning";
    case "skipped":
      return "muted";
    default:
      return "default";
  }
}

function formatReceiptOutputPreview(output: unknown): string | null {
  if (output == null) return null;
  if (typeof output === "string") return output.trim() || null;
  if (typeof output === "object" && "output" in output) {
    const inner = (output as { output?: unknown }).output;
    if (typeof inner === "string") return inner.trim() || null;
  }
  try {
    return JSON.stringify(output);
  } catch {
    return String(output);
  }
}

function WorkflowPanelContent({
  initialSource,
  workspaceRoot,
  sessionId,
  filePort,
  executor,
  onExecuteStep,
  onCreateWorkflow,
  testFlow,
  testFlowResult,
  runtime,
}: WorkflowPanelProps) {
  const [loadedWorkflows, setLoadedWorkflows] = useState<readonly LoadedWorkflowEntry[]>([]);
  const [selectedPath, setSelectedPath] = useState<string>("");
  const [loadingFiles, setLoadingFiles] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [source, setSource] = useState(initialSource ?? "");
  const [creatingDraft, setCreatingDraft] = useState(Boolean(initialSource));
  const [receipts, setReceipts] = useState<readonly WorkflowStepReceipt[]>([]);
  const [runResult, setRunResult] = useState<WorkflowRunResult | null>(null);
  const [running, setRunning] = useState(false);
  const [runtimeAlert, setRuntimeAlert] = useState<RuntimeAlert | null>(null);
  const [logs, setLogs] = useState<readonly string[]>([]);
  const abortRef = useRef<AbortController | null>(null);
  const runGenerationRef = useRef(0);
  const latestSourceRef = useRef(source);
  latestSourceRef.current = source;
  const refreshGenerationRef = useRef(0);
  const latestWorkspaceRootRef = useRef(workspaceRoot ?? null);
  const contextRef = useRef(
    JSON.stringify([workspaceRoot ?? null, sessionId ?? null]),
  );
  latestWorkspaceRootRef.current = workspaceRoot ?? null;

  // 面板卸载（关闭标签/退出工作台）时中止仍在执行的步骤，释放真实工具调用。
  useEffect(() => {
    return () => {
      abortRef.current?.abort("panel-unmounted");
    };
  }, []);

  useEffect(() => {
    const nextContext = JSON.stringify([
      workspaceRoot ?? null,
      sessionId ?? null,
    ]);
    if (contextRef.current === nextContext) return;
    contextRef.current = nextContext;
    // 旧项目的扫描请求即使晚返回，也不能把旧脚本或错误回填到新上下文。
    refreshGenerationRef.current += 1;
    runGenerationRef.current += 1;
    const controller = abortRef.current;
    abortRef.current = null;
    controller?.abort("context-changed");
    setRunning(false);
    setLoadedWorkflows([]);
    setSelectedPath("");
    setSource(initialSource ?? "");
    setCreatingDraft(Boolean(initialSource));
    setLoadingFiles(false);
    setLoadError(null);
    setReceipts([]);
    setRunResult(null);
    setLogs([]);
    setRuntimeAlert({ kind: "info", message: "会话或项目已切换，旧 Workflow 运行已中止，结果已清空。" });
  }, [workspaceRoot, sessionId, initialSource]);

  const canCreateFile = Boolean(workspaceRoot && filePort?.writeTextFile);
  const createLabel = onCreateWorkflow ? "新建工作流" : canCreateFile ? "新建 Workflow 文件" : "新建草稿";
  const hasExecutor = Boolean(executor || onExecuteStep);

  const refreshWorkflows = useCallback(async (preferredPath = selectedPath) => {
    if (!workspaceRoot || !filePort) {
      refreshGenerationRef.current += 1;
      setLoadedWorkflows([]);
      setSelectedPath("");
      setLoadingFiles(false);
      setLoadError(null);
      return;
    }
    const generation = ++refreshGenerationRef.current;
    const requestRoot = workspaceRoot;
    const isCurrent = () =>
      refreshGenerationRef.current === generation &&
      latestWorkspaceRootRef.current === requestRoot;
    setLoadingFiles(true);
    setLoadError(null);
    try {
      const result = await loadWorkspaceWorkflows(filePort, requestRoot);
      if (!isCurrent()) return;
      setLoadedWorkflows(result.workflows);
      if (result.errors.length > 0) {
        setLoadError(result.errors.join("；"));
      }
      if (result.workflows.length > 0) {
        const nextSelected =
          result.workflows.find((w) => w.path === preferredPath) ?? result.workflows[0]!;
        runGenerationRef.current += 1;
        setSelectedPath(nextSelected.path);
        setSource(nextSelected.source);
        setCreatingDraft(false);
        if (!abortRef.current) {
          setReceipts([]);
          setRunResult(null);
          setLogs([]);
          setRuntimeAlert(null);
        }
      } else if (!initialSource) {
        runGenerationRef.current += 1;
        setSelectedPath("");
        setSource("");
        if (!abortRef.current) {
          setReceipts([]);
          setRunResult(null);
          setLogs([]);
          setRuntimeAlert(null);
        }
      }
    } catch (err) {
      if (!isCurrent()) return;
      setLoadError(err instanceof Error ? err.message : String(err));
      setLoadedWorkflows([]);
    } finally {
      if (isCurrent()) setLoadingFiles(false);
    }
  }, [workspaceRoot, filePort, selectedPath, initialSource]);

  useEffect(() => {
    if (workspaceRoot && filePort) {
      void refreshWorkflows();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [workspaceRoot, filePort]);

  const parsed = useMemo<{
    definition: WorkflowDefinition | null;
    error: string | null;
  }>(() => {
    if (!source.trim()) {
      return { definition: null, error: null };
    }
    try {
      return { definition: parseWorkflowDefinition(source), error: null };
    } catch (err) {
      return {
        definition: null,
        error: err instanceof Error ? err.message : String(err),
      };
    }
  }, [source]);

  const handleSelectWorkflow = (path: string) => {
    runGenerationRef.current += 1;
    setSelectedPath(path);
    const entry = loadedWorkflows.find((w) => w.path === path);
    if (entry) {
      setSource(entry.source);
      setCreatingDraft(false);
      setReceipts([]);
      setRunResult(null);
      setLogs([]);
      setRuntimeAlert(null);
    }
  };

  const handleCreateWorkflow = async () => {
    const suggestedName = `workflow-${Date.now().toString(36).slice(-4)}`;
    const template = buildBlankWorkflowTemplate(suggestedName);
    setLoadError(null);
    setRuntimeAlert(null);

    if (onCreateWorkflow) {
      try {
        const created = await onCreateWorkflow(suggestedName);
        if (typeof created === "string" && created.trim()) {
          setSource(created);
          setCreatingDraft(true);
          return;
        }
        if (workspaceRoot && filePort) {
          await refreshWorkflows();
        }
        return;
      } catch (err) {
        setLoadError(err instanceof Error ? err.message : String(err));
        return;
      }
    }

    if (workspaceRoot && filePort?.writeTextFile) {
      try {
        const createdPath = await createWorkflowFile(filePort, workspaceRoot, suggestedName, template);
        setSelectedPath(createdPath);
        setSource(template);
        setCreatingDraft(true);
        await refreshWorkflows(createdPath);
        return;
      } catch (err) {
        setLoadError(err instanceof Error ? err.message : String(err));
        return;
      }
    }

    setSource(template);
    setCreatingDraft(true);
    setRuntimeAlert({ kind: "info", message: "草稿仅保留在当前面板，关闭后不会保存。" });
  };

  const handleOpenReview = () => {
    if (runtime?.openReview) {
      runtime.openReview();
      return;
    }
    if (typeof window !== "undefined") {
      const event =
        typeof CustomEvent === "function"
          ? new CustomEvent("workflow-review", { detail: { focus: true } })
          : new Event("workflow-review");
      window.dispatchEvent(event);
    }
  };

  const handleRun = async () => {
    if (!parsed.definition || running || abortRef.current) return;
    if (!hasExecutor) {
      setRuntimeAlert({ kind: "info", message: "未连接执行器：当前面板未绑定真实工具执行器，无法执行工作流。" });
      return;
    }

    const controller = new AbortController();
    abortRef.current = controller;
    const runGeneration = ++runGenerationRef.current;
    const uiContext = contextRef.current;
    const isCurrentRun = () =>
      runGenerationRef.current === runGeneration &&
      abortRef.current === controller &&
      contextRef.current === uiContext;
    const runId = createWorkflowRunId();
    const selectedEntry = selectedPath
      ? loadedWorkflows.find((w) => w.path === selectedPath)
      : undefined;
    const sourceFile =
      selectedEntry &&
      filePort &&
      !creatingDraft &&
      source === selectedEntry.source
        ? {
            path: selectedEntry.path,
            rel: selectedEntry.rel,
            expectedContent: selectedEntry.source,
            readCurrentContent: () =>
              filePort.readTextFile({ path: selectedEntry.path }),
          }
        : undefined;
    let capturedRunContext:
      | ReturnType<WorkflowPanelRuntimePort["captureRunContext"]>
      | undefined;
    let journal:
      | ReturnType<WorkflowPanelRuntimePort["createJournal"]>
      | undefined;
    let unregisterRun: () => void = () => undefined;
    try {
      if (runtime) {
        capturedRunContext = runtime.captureRunContext();
      }
      if (runtime?.prepareRun) {
        setRunning(true);
        const preparation = await runtime.prepareRun({
          runId,
          script: source,
          args: {},
          runContext: capturedRunContext?.runContext,
          signal: controller.signal,
          sourceFile,
          getCurrentScript: () => latestSourceRef.current,
        });
        if (!isCurrentRun()) {
          return;
        }
        if (!preparation.allowed) {
          setRuntimeAlert(
            buildRuntimeAlert(
              preparation.code,
              preparation.message,
              preparation.pendingRuns?.map((run) => run.runId) ?? [],
            ),
          );
          return;
        }
      } else if (sourceFile) {
        const checked = await verifyWorkflowSourceFile(sourceFile);
        if (!isCurrentRun()) {
          return;
        }
        if (!checked.valid) {
          setRuntimeAlert(buildRuntimeAlert(checked.code, checked.message));
          return;
        }
      }
      if (runtime && capturedRunContext) {
        journal = runtime.createJournal(capturedRunContext.runContext);
        unregisterRun = runtime.registerRun({
          runId,
          contextKey: capturedRunContext.contextKey,
          abort: (reason) => controller.abort(reason),
        });
      }
      setRunning(true);
      setRunResult(null);
      setReceipts([]);
      setRuntimeAlert(null);
      setLogs([`[${new Date().toLocaleTimeString()}] 启动工作流：${parsed.definition.name}`]);

      const prepared = executor && runtime?.prepareExecution?.(parsed.definition, executor);
      const result = await runWorkflowDefinition(prepared?.definition ?? parsed.definition, {
        signal: controller.signal,
        runId,
        ...(capturedRunContext
          ? { runContext: capturedRunContext.runContext }
          : {}),
        ...(journal ? { journal } : {}),
        onStepUpdate: (receipt) => {
          if (!isCurrentRun()) return;
          setReceipts((prev) => {
            const idx = prev.findIndex((r) => r.id === receipt.id);
            if (idx === -1) return [...prev, receipt];
            const next = prev.slice();
            next[idx] = receipt;
            return next;
          });
          const exitPart = receipt.exitCode != null ? ` (exit=${receipt.exitCode})` : "";
          setLogs((prev) => [
            ...prev,
            `[${receipt.id}] ${receipt.status}${exitPart}${receipt.error ? ` — ${receipt.error}` : ""}`,
          ]);
        },
        executeStep: prepared?.executor ?? executor ?? (async (ctx) => {
          if (onExecuteStep) {
            return onExecuteStep(ctx.step.id, ctx.step.kind, ctx.step);
          }
          throw new Error("未连接执行器：无法执行工作流步骤。");
        }),
      });
      if (!isCurrentRun()) return;
      setRunResult(result);
      setReceipts(result.receipts);
      if (
        !result.ok &&
        (result.resultUnknown ||
          result.recheckRequired ||
          result.code === "RESULT_UNKNOWN")
      ) {
        const firstProblem = result.receipts.find(
          (receipt) =>
            receipt.resultUnknown ||
            receipt.recheckRequired ||
            receipt.status === "failed" ||
            receipt.status === "blocked" ||
            receipt.status === "cancelled",
        );
        setRuntimeAlert(
          buildRuntimeAlert(
            "RESULT_UNKNOWN",
            `运行 ${result.runId} 结果未知（RESULT_UNKNOWN），系统不会自动重跑，请通过「工作流核查」确认磁盘实际状态后收束。` +
              (firstProblem?.error ? ` ${firstProblem.error}` : ""),
            [result.runId],
          ),
        );
      } else if (
        !result.ok &&
        (result.code === "WORKFLOW_JOURNAL_PENDING_CONFLICT" ||
          isWorkflowJournalStorageErrorCode(result.code) ||
          result.code === "WORKFLOW_SOURCE_CHANGED")
      ) {
        const firstProblem = result.receipts.find(
          (receipt) => receipt.status === "blocked" || receipt.status === "failed",
        );
        setRuntimeAlert(
          buildRuntimeAlert(
            result.code,
            firstProblem?.error ?? `Workflow 未执行（${result.code}）。`,
            result.pendingJournalActions?.map((action) => action.journalRunId) ?? [],
          ),
        );
      }
      setLogs((prev) => [
        ...prev,
        `运行标识：${result.runId}`,
        ...(result.code ? [`结果：${result.code} ${result.originalCode ?? ""}`] : []),
        `完成：ok=${String(result.ok)}，总耗时 ${result.totalDurationMs}ms`,
      ]);
    } catch (err) {
      if (!isCurrentRun()) return;
      const message = err instanceof Error ? err.message : String(err);
      setRuntimeAlert({ kind: "info", message: `Workflow 执行异常：${message}` });
      setLogs((prev) => [
        ...prev,
        `[workflow] 执行异常：${message}`,
      ]);
    } finally {
      runtime?.clearRunApproval?.(runId);
      unregisterRun();
      if (abortRef.current === controller) {
        setRunning(false);
        abortRef.current = null;
      }
    }
  };

  const handleCancel = () => {
    abortRef.current?.abort("user-cancelled");
  };

  const showEmptyState = !source.trim() && !creatingDraft;

  return (
    <div
      data-testid="workflow-panel"
      style={{
        display: "flex",
        flexDirection: "column",
        gap: "12px",
        padding: "12px",
        color: "var(--text-primary)",
        fontSize: "13px",
      }}
    >
      {/* 头部摘要与操作 */}
      <div
        style={{
          display: "flex",
          alignItems: "center",
          justifyContent: "space-between",
          gap: "8px",
          flexWrap: "wrap",
        }}
      >
        <div style={{ display: "flex", alignItems: "center", gap: "8px", flexWrap: "wrap" }}>
          <strong style={{ fontSize: "13px" }}>
            {parsed.definition?.name || "声明式 Workflow 执行器"}
          </strong>
          {!hasExecutor && (
            <Badge variant="warning">未连接执行器</Badge>
          )}
          {parsed.definition && (
            <Badge variant="accent">{parsed.definition.steps.length} 步骤</Badge>
          )}
          {parsed.definition?.writeScope.map((scope) => (
            <Badge key={scope} variant="warm">
              writeScope: {scope}
            </Badge>
          ))}
        </div>

        <div style={{ display: "flex", alignItems: "center", gap: "6px", flexWrap: "wrap" }}>
          {loadedWorkflows.length > 0 && (
            <select
              aria-label="选择工作流文件"
              disabled={loadingFiles || running}
              value={selectedPath}
              onChange={(e) => handleSelectWorkflow(e.target.value)}
              style={{
                height: "28px",
                padding: "0 8px",
                borderRadius: "var(--ol-radius)",
                border: "1px solid var(--border-subtle)",
                background: "var(--surface-card)",
                color: "var(--text-primary)",
                fontSize: "12px",
              }}
            >
              {loadedWorkflows.map((wf) => (
                <option key={wf.path} value={wf.path}>
                  {wf.rel}
                </option>
              ))}
            </select>
          )}

          {workspaceRoot && filePort && (
            <Button
              size="sm"
              variant="secondary"
              disabled={loadingFiles || running}
              onClick={() => void refreshWorkflows()}
              title="重新扫描工作区 Workflow 文件"
            >
              <RefreshCw size={12} />
              刷新
            </Button>
          )}

          {!showEmptyState && (
            <Button size="sm" variant="secondary" disabled={running || loadingFiles}
              onClick={() => void handleCreateWorkflow()}>
              <FilePlus2 size={12} />
              {createLabel}
            </Button>
          )}

          {!showEmptyState && (
            <Button
              size="sm"
              variant="primary"
              disabled={!parsed.definition || running || !hasExecutor}
              title={!hasExecutor ? "未连接执行器，无法运行工作流" : undefined}
              onClick={() => void handleRun()}
            >
              {running ? "执行中..." : "运行工作流"}
            </Button>
          )}

          {running && (
            <Button size="sm" variant="danger" onClick={handleCancel}>
              取消
            </Button>
          )}
        </div>
      </div>

      {loadError && (
        <div
          role="alert"
          style={{
            display: "flex",
            alignItems: "flex-start",
            gap: "6px",
            padding: "8px 10px",
            borderRadius: "var(--ol-radius)",
            border: "1px solid var(--ol-danger-border)",
            background: "var(--ol-danger-bg)",
            color: "var(--ol-danger)",
            fontSize: "12px",
          }}
        >
          <AlertCircle size={14} style={{ flexShrink: 0, marginTop: "1px" }} />
          <span>{loadError}</span>
        </div>
      )}

      {runtimeAlert?.kind === "conflict" && (
        <div
          role="alert"
          style={{
            display: "flex",
            flexDirection: "column",
            gap: "6px",
            padding: "8px 10px",
            borderRadius: "var(--ol-radius)",
            border: "1px solid var(--ol-warning-border)",
            background: "var(--ol-warning-bg)",
            color: "var(--ol-warning)",
            fontSize: "12px",
          }}
        >
          <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: "8px", flexWrap: "wrap" }}>
            <strong>未决运行冲突（{runtimeAlert.code ?? "WORKFLOW_JOURNAL_PENDING_CONFLICT"}）</strong>
            <Button size="sm" variant="secondary" onClick={handleOpenReview}>
              打开工作流核查
            </Button>
          </div>
          {runtimeAlert.runIds && runtimeAlert.runIds.length > 0 && (
            <div style={{ fontFamily: "var(--ol-mono)", fontSize: "11px" }}>
              原运行标识：{runtimeAlert.runIds.join("、")}
            </div>
          )}
          <span>{runtimeAlert.message}</span>
        </div>
      )}

      {runtimeAlert?.kind === "review" && (
        <div
          role="alert"
          data-testid="workflow-review-alert"
          style={{
            display: "flex",
            flexDirection: "column",
            gap: "6px",
            padding: "8px 10px",
            borderRadius: "var(--ol-radius)",
            border: "1px solid var(--ol-warning-border)",
            background: "var(--ol-warning-bg)",
            color: "var(--ol-warning)",
            fontSize: "12px",
          }}
        >
          <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: "8px", flexWrap: "wrap" }}>
            <strong>需要人工核查（{runtimeAlert.code ?? "RESULT_UNKNOWN"}）</strong>
            <Button size="sm" variant="secondary" onClick={handleOpenReview}>
              打开工作流核查
            </Button>
          </div>
          {runtimeAlert.runIds && runtimeAlert.runIds.length > 0 && (
            <div style={{ fontFamily: "var(--ol-mono)", fontSize: "11px" }}>
              运行标识：{runtimeAlert.runIds.join("、")}
            </div>
          )}
          <span>{runtimeAlert.message}</span>
        </div>
      )}

      {runtimeAlert?.kind === "storage" && (
        <div
          role="alert"
          style={{
            display: "flex",
            flexDirection: "column",
            gap: "4px",
            padding: "8px 10px",
            borderRadius: "var(--ol-radius)",
            border: "1px solid var(--ol-danger-border)",
            background: "var(--ol-danger-bg)",
            color: "var(--ol-danger)",
            fontSize: "12px",
          }}
        >
          <strong>持久化日志存储不可用，已禁止执行（{runtimeAlert.code}）</strong>
          <span>{runtimeAlert.message}</span>
        </div>
      )}

      {runtimeAlert?.kind === "source-stale" && (
        <div
          role="alert"
          style={{
            display: "flex",
            flexDirection: "column",
            gap: "6px",
            padding: "8px 10px",
            borderRadius: "var(--ol-radius)",
            border: "1px solid var(--ol-warning-border)",
            background: "var(--ol-warning-bg)",
            color: "var(--ol-warning)",
            fontSize: "12px",
          }}
        >
          <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: "8px", flexWrap: "wrap" }}>
            <strong>工作流源文件已变更（{runtimeAlert.code ?? "WORKFLOW_SOURCE_CHANGED"}）</strong>
            {workspaceRoot && filePort && (
              <Button
                size="sm"
                variant="secondary"
                disabled={loadingFiles || running}
                onClick={() => void refreshWorkflows(selectedPath)}
              >
                <RefreshCw size={12} />
                重新加载
              </Button>
            )}
          </div>
          <span>{runtimeAlert.message}</span>
        </div>
      )}

      {runtimeAlert?.kind === "info" && (
        <div
          role="status"
          style={{
            padding: "8px 10px",
            borderRadius: "var(--ol-radius)",
            border: "1px solid var(--ol-warning-border)",
            background: "var(--ol-warning-bg)",
            color: "var(--ol-warning)",
            fontSize: "12px",
          }}
        >
          {runtimeAlert.message}
        </div>
      )}

      {/* 清爽空态引导 */}
      {showEmptyState && loadingFiles ? (
        <p role="status">正在读取项目工作流…</p>
      ) : showEmptyState ? (
        <div
          data-testid="workflow-empty-state"
          style={{
            display: "flex",
            flexDirection: "column",
            alignItems: "center",
            justifyContent: "center",
            gap: "10px",
            padding: "28px 16px",
            borderRadius: "var(--ol-radius)",
            border: "1px dashed var(--border-subtle)",
            background: "var(--surface-soft)",
            textAlign: "center",
          }}
        >
          <strong style={{ fontSize: "13px", color: "var(--text-primary)" }}>
            {workspaceRoot ? "未找到项目工作流" : "尚未打开工作区"}
          </strong>
          <span style={{ fontSize: "12px", color: "var(--text-muted)", maxWidth: "420px" }}>
            {workspaceRoot
              ? "从 .openlumind/workflows/ 或 workflows/ 加载 YAML 工作流。"
              : "打开项目后可加载工作流，也可以先在这里编写草稿。"}
          </span>
          <Button size="sm" variant="primary" onClick={() => void handleCreateWorkflow()}>
            <FilePlus2 size={13} />
            {createLabel}
          </Button>
        </div>
      ) : (
        <>
          {/* YAML/JSON 声明编辑器 */}
          <textarea
            value={source}
            readOnly={running}
            onChange={(e) => setSource(e.target.value)}
            rows={8}
            spellCheck={false}
            aria-label="声明式工作流定义"
            placeholder="在此输入 JSON 或 YAML 格式的 Workflow 定义..."
            style={{
              width: "100%",
              padding: "8px 10px",
              borderRadius: "var(--ol-radius)",
              border: "1px solid var(--border-subtle)",
              background: "var(--surface-card)",
              color: "var(--text-primary)",
              fontFamily: "var(--ol-mono)",
              fontSize: "12px",
              resize: "vertical",
            }}
          />

          {parsed.error && (
            <div
              role="alert"
              style={{
                padding: "8px 10px",
                borderRadius: "var(--ol-radius)",
                border: "1px solid var(--ol-danger-border)",
                background: "var(--ol-danger-bg)",
                color: "var(--ol-danger)",
                fontSize: "12px",
              }}
            >
              校验失败：{parsed.error}
            </div>
          )}

          {/* 步骤流水线状态 */}
          {parsed.definition && (
            <div style={{ display: "flex", flexDirection: "column", gap: "6px" }}>
              <div style={{ fontSize: "12px", fontWeight: 600, color: "var(--text-secondary)" }}>
                步骤流水线
              </div>
              {parsed.definition.steps.map((step) => {
                const receipt = receipts.find((r) => r.id === step.id);
                const status: WorkflowStepStatus = receipt?.status ?? "pending";
                const outputPreview = receipt ? formatReceiptOutputPreview(receipt.output) : null;
                return (
                  <div
                    key={step.id}
                    style={{
                      display: "flex",
                      flexDirection: "column",
                      gap: "4px",
                      padding: "6px 10px",
                      borderRadius: "var(--ol-radius)",
                      border: "1px solid var(--border-subtle)",
                      background: "var(--surface-soft)",
                      fontSize: "12px",
                    }}
                  >
                    <div
                      style={{
                        display: "flex",
                        alignItems: "center",
                        justifyContent: "space-between",
                        gap: "8px",
                      }}
                    >
                      <div style={{ display: "flex", alignItems: "center", gap: "8px", flexWrap: "wrap" }}>
                        <Badge variant={getStatusBadgeVariant(status)}>{status}</Badge>
                        <strong>{step.name}</strong>
                        <span style={{ color: "var(--text-muted)", fontFamily: "var(--ol-mono)" }}>
                          ({step.kind})
                        </span>
                        {step.needs.length > 0 && (
                          <span style={{ color: "var(--text-muted)" }}>
                            needs: {step.needs.join(", ")}
                          </span>
                        )}
                        {receipt?.exitCode != null && (
                          <Badge variant={receipt.exitCode === 0 ? "muted" : "danger"}>
                            exit {receipt.exitCode}
                          </Badge>
                        )}
                      </div>
                      <span style={{ color: "var(--text-muted)", fontFamily: "var(--ol-mono)" }}>
                        {receipt ? `${receipt.durationMs}ms` : "-"}
                      </span>
                    </div>

                    {receipt?.fileSummary && <div>{receipt.fileSummary}</div>}
                    {receipt?.error && (
                      <div
                        style={{
                          fontFamily: "var(--ol-mono)",
                          fontSize: "11px",
                          color: "var(--ol-danger)",
                          whiteSpace: "pre-wrap",
                          wordBreak: "break-word",
                        }}
                      >
                        {receipt.error}
                      </div>
                    )}

                    {outputPreview && status === "done" && (
                      <pre
                        style={{
                          margin: 0,
                          maxHeight: "96px",
                          overflowY: "auto",
                          fontFamily: "var(--ol-mono)",
                          fontSize: "11px",
                          color: "var(--text-secondary)",
                          whiteSpace: "pre-wrap",
                          wordBreak: "break-word",
                        }}
                      >
                        {outputPreview}
                      </pre>
                    )}
                  </div>
                );
              })}
            </div>
          )}
        </>
      )}

      {/* test_flow 七动作与真实回执 */}
      {(testFlow || testFlowResult || workspaceRoot) && (
        <>
          <Separator />
          <TestFlowPanelSection
            workspaceRoot={workspaceRoot}
            sessionId={sessionId}
            port={testFlow}
            initialResult={testFlowResult}
          />
        </>
      )}

      {/* 执行日志 */}
      {(logs.length > 0 || runResult) && (
        <div
          style={{
            padding: "8px 10px",
            borderRadius: "var(--ol-radius)",
            border: "1px solid var(--border-subtle)",
            background: "var(--surface-card)",
            fontFamily: "var(--ol-mono)",
            fontSize: "11px",
            color: "var(--text-secondary)",
            maxHeight: "140px",
            overflowY: "auto",
          }}
        >
          {logs.map((line, i) => (
            <div key={i}>{line}</div>
          ))}
        </div>
      )}
    </div>
  );
}

export function WorkflowPanel(props: WorkflowPanelProps) {
  return (
    <ErrorBoundary scope="workflow-panel">
      <WorkflowPanelContent {...props} />
    </ErrorBoundary>
  );
}
