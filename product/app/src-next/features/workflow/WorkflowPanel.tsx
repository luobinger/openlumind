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
  type LoadedWorkflowEntry,
  type WorkflowFilePort,
} from "./workflowLoader";
import {
  parseWorkflowDefinition,
  type WorkflowDefinition,
  type WorkflowStepSpec,
} from "./workflowParser";
import {
  runWorkflowDefinition,
  type WorkflowRunResult,
  type WorkflowStepExecutor,
  type WorkflowStepReceipt,
  type WorkflowStepStatus,
} from "./workflowRunner";
import type { TestFlowPhase, TestFlowRunResult } from "./testFlowRunner";

export interface WorkflowPanelProps {
  readonly initialSource?: string;
  readonly workspaceRoot?: string | null;
  readonly filePort?: WorkflowFilePort;
  readonly executor?: WorkflowStepExecutor;
  readonly onExecuteStep?: (stepId: string, kind: string, step: WorkflowStepSpec) => Promise<unknown>;
  readonly onCreateWorkflow?: (suggestedName: string) => Promise<string | void> | string | void;
  readonly testFlowResult?: TestFlowRunResult | null;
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
  filePort,
  executor,
  onExecuteStep,
  onCreateWorkflow,
  testFlowResult,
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
  const [runtimeNotice, setRuntimeNotice] = useState<string | null>(null);
  const [logs, setLogs] = useState<readonly string[]>([]);
  const abortRef = useRef<AbortController | null>(null);

  // 面板卸载（关闭标签/退出工作台）时中止仍在执行的步骤，释放真实工具调用。
  useEffect(() => {
    return () => {
      abortRef.current?.abort("panel-unmounted");
    };
  }, []);

  const canCreateFile = Boolean(workspaceRoot && filePort?.writeTextFile);
  const createLabel = onCreateWorkflow ? "新建工作流" : canCreateFile ? "新建 Workflow 文件" : "新建草稿";
  const hasExecutor = Boolean(executor || onExecuteStep);

  const refreshWorkflows = useCallback(async (preferredPath = selectedPath) => {
    if (!workspaceRoot || !filePort) {
      setLoadedWorkflows([]);
      setSelectedPath("");
      return;
    }
    setLoadingFiles(true);
    setLoadError(null);
    try {
      const result = await loadWorkspaceWorkflows(filePort, workspaceRoot);
      setLoadedWorkflows(result.workflows);
      if (result.errors.length > 0) {
        setLoadError(result.errors.join("；"));
      }
      if (result.workflows.length > 0) {
        const nextSelected =
          result.workflows.find((w) => w.path === preferredPath) ?? result.workflows[0]!;
        setSelectedPath(nextSelected.path);
        setSource(nextSelected.source);
        setCreatingDraft(false);
      } else if (!initialSource) {
        setSelectedPath("");
        setSource("");
      }
    } catch (err) {
      setLoadError(err instanceof Error ? err.message : String(err));
      setLoadedWorkflows([]);
    } finally {
      setLoadingFiles(false);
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
    setSelectedPath(path);
    const entry = loadedWorkflows.find((w) => w.path === path);
    if (entry) {
      setSource(entry.source);
      setCreatingDraft(false);
      setReceipts([]);
      setRunResult(null);
      setLogs([]);
      setRuntimeNotice(null);
    }
  };

  const handleCreateWorkflow = async () => {
    const suggestedName = `workflow-${Date.now().toString(36).slice(-4)}`;
    const template = buildBlankWorkflowTemplate(suggestedName);
    setLoadError(null);
    setRuntimeNotice(null);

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
    setRuntimeNotice("草稿仅保留在当前面板，关闭后不会保存。");
  };

  const handleRun = async () => {
    if (!parsed.definition || running) return;
    if (!hasExecutor) {
      setRuntimeNotice("未连接执行器：当前面板未绑定真实工具执行器，无法执行工作流。");
      return;
    }

    const controller = new AbortController();
    abortRef.current = controller;
    setRunning(true);
    setRunResult(null);
    setReceipts([]);
    setRuntimeNotice(null);
    setLogs([`[${new Date().toLocaleTimeString()}] 启动工作流：${parsed.definition.name}`]);

    try {
      const result = await runWorkflowDefinition(parsed.definition, {
        signal: controller.signal,
        onStepUpdate: (receipt) => {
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
        executeStep: async (ctx) => {
          if (executor) {
            return executor(ctx);
          }
          if (onExecuteStep) {
            return onExecuteStep(ctx.step.id, ctx.step.kind, ctx.step);
          }
          throw new Error("未连接执行器：无法执行工作流步骤。");
        },
      });
      setRunResult(result);
      setReceipts(result.receipts);
      setLogs((prev) => [
        ...prev,
        `完成：ok=${String(result.ok)}，总耗时 ${result.totalDurationMs}ms`,
      ]);
    } finally {
      setRunning(false);
      abortRef.current = null;
    }
  };

  const handleCancel = () => {
    abortRef.current?.abort("user-cancelled");
  };

  const phases: readonly TestFlowPhase[] = ["setup", "run", "assert", "cleanup"];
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

      {runtimeNotice && (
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
          {runtimeNotice}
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

      {/* test_flow 4 阶段状态展示 */}
      {testFlowResult && (
        <>
          <Separator />
          <div style={{ display: "flex", flexDirection: "column", gap: "6px" }}>
            <div style={{ display: "flex", alignItems: "center", gap: "8px" }}>
              <strong style={{ fontSize: "12px" }}>test_flow：{testFlowResult.name}</strong>
              <Badge variant={testFlowResult.ok ? "success" : "danger"}>
                {testFlowResult.passed}/{testFlowResult.total} 通过
              </Badge>
              <Badge variant={testFlowResult.cleanupExecuted ? "accent" : "warning"}>
                {testFlowResult.cleanupExecuted ? "临时目录已清理" : "未清理"}
              </Badge>
            </div>
            <div style={{ display: "flex", gap: "6px", flexWrap: "wrap" }}>
              {phases.map((p) => (
                <Badge
                  key={p}
                  variant={testFlowResult.phaseReached === p ? "accent" : "default"}
                >
                  {p}
                </Badge>
              ))}
            </div>
          </div>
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
