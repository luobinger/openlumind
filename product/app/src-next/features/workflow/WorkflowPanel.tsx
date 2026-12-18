/**
 * 声明式 Workflow 与 `test_flow` 可视化面板组件（React）。
 * 展示工作流步骤流水线状态、写范围约束标签与执行日志。
 * 全部颜色消费 `tokens.css` 语义变量（零硬编码十六进制），外包 `<ErrorBoundary scope="workflow-panel" />`。
 */

import { useMemo, useRef, useState } from "react";
import { ErrorBoundary } from "../../shared/ErrorBoundary";
import { Badge, Button, Separator } from "../../shared/ui";
import {
  parseWorkflowDefinition,
  type WorkflowDefinition,
} from "./workflowParser";
import {
  runWorkflowDefinition,
  type WorkflowRunResult,
  type WorkflowStepReceipt,
  type WorkflowStepStatus,
} from "./workflowRunner";
import type { TestFlowPhase, TestFlowRunResult } from "./testFlowRunner";

export interface WorkflowPanelProps {
  readonly initialSource?: string;
  readonly onExecuteStep?: (stepId: string, kind: string) => Promise<unknown>;
  readonly testFlowResult?: TestFlowRunResult | null;
}

const SAMPLE_WORKFLOW_YAML = [
  "name: sample-verification-flow",
  "description: 示例声明式工作流与 worktree 写范围约束",
  "writeScope:",
  "  - product/app/src-next/features/workflow",
  "steps:",
  "  - id: inspect",
  "    name: 静态检查",
  "    kind: check",
  "  - id: test",
  "    name: 执行验证",
  "    kind: run",
  "    needs: [inspect]",
  "    writeTargets: [product/app/src-next/features/workflow/report.log]",
].join("\n");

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

function WorkflowPanelContent({
  initialSource,
  onExecuteStep,
  testFlowResult,
}: WorkflowPanelProps) {
  const [source, setSource] = useState(initialSource ?? SAMPLE_WORKFLOW_YAML);
  const [receipts, setReceipts] = useState<readonly WorkflowStepReceipt[]>([]);
  const [runResult, setRunResult] = useState<WorkflowRunResult | null>(null);
  const [running, setRunning] = useState(false);
  const [logs, setLogs] = useState<readonly string[]>([]);
  const abortRef = useRef<AbortController | null>(null);

  const parsed = useMemo<{
    definition: WorkflowDefinition | null;
    error: string | null;
  }>(() => {
    try {
      return { definition: parseWorkflowDefinition(source), error: null };
    } catch (err) {
      return {
        definition: null,
        error: err instanceof Error ? err.message : String(err),
      };
    }
  }, [source]);

  const handleRun = async () => {
    if (!parsed.definition || running) return;
    const controller = new AbortController();
    abortRef.current = controller;
    setRunning(true);
    setRunResult(null);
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
          setLogs((prev) => [
            ...prev,
            `[${receipt.id}] ${receipt.status}${receipt.error ? ` — ${receipt.error}` : ""}`,
          ]);
        },
        executeStep: async ({ step }) => {
          if (onExecuteStep) {
            return onExecuteStep(step.id, step.kind);
          }
          return { simulated: true, stepId: step.id };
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
        }}
      >
        <div style={{ display: "flex", alignItems: "center", gap: "8px", flexWrap: "wrap" }}>
          <strong style={{ fontSize: "13px" }}>
            {parsed.definition?.name || "声明式 Workflow 执行器"}
          </strong>
          {parsed.definition && (
            <Badge variant="accent">{parsed.definition.steps.length} 步骤</Badge>
          )}
          {parsed.definition?.writeScope.map((scope) => (
            <Badge key={scope} variant="warm">
              writeScope: {scope}
            </Badge>
          ))}
        </div>
        <div style={{ display: "flex", gap: "6px" }}>
          <Button
            size="sm"
            variant="primary"
            disabled={!parsed.definition || running}
            onClick={() => void handleRun()}
          >
            {running ? "执行中..." : "运行工作流"}
          </Button>
          {running && (
            <Button size="sm" variant="danger" onClick={handleCancel}>
              取消
            </Button>
          )}
        </div>
      </div>

      {/* YAML/JSON 声明编辑器 */}
      <textarea
        value={source}
        onChange={(e) => setSource(e.target.value)}
        rows={8}
        spellCheck={false}
        aria-label="声明式工作流定义"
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
            return (
              <div
                key={step.id}
                style={{
                  display: "flex",
                  alignItems: "center",
                  justifyContent: "space-between",
                  gap: "8px",
                  padding: "6px 10px",
                  borderRadius: "var(--ol-radius)",
                  border: "1px solid var(--border-subtle)",
                  background: "var(--surface-soft)",
                  fontSize: "12px",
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
                </div>
                <span style={{ color: "var(--text-muted)", fontFamily: "var(--ol-mono)" }}>
                  {receipt ? `${receipt.durationMs}ms` : "-"}
                </span>
              </div>
            );
          })}
        </div>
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
