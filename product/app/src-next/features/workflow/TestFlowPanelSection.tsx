/**
 * Workflow 面板中的 `test_flow` 操作与回执视图。
 *
 * 这里不生成示例流程，也不在缺少宿主端口时假装执行成功。所有动作都经真实
 * `TestFlowService.execute` 端口，并保留项目切换、取消、部分执行和清理失败的真实状态。
 */

import { useCallback, useEffect, useRef, useState } from "react";
import { Badge, Button } from "../../shared/ui";
import type { TestFlowAction } from "./testFlowModel";
import type {
  TestFlowActionResult,
  TestFlowRequest,
  TestFlowService,
  TestFlowSuiteFlowResult,
} from "./testFlowService";
import type {
  TestFlowPhase,
  TestFlowRunResult,
  TestFlowStepResult,
  TestFlowStepStatus,
} from "./testFlowRunner";

export type TestFlowPanelPort = Pick<TestFlowService, "execute">;

export interface TestFlowPanelSectionProps {
  readonly workspaceRoot?: string | null;
  readonly sessionId?: string | null;
  readonly port?: TestFlowPanelPort;
  readonly initialResult?: TestFlowRunResult | null;
}

type BadgeVariant =
  | "default"
  | "accent"
  | "warm"
  | "success"
  | "warning"
  | "danger"
  | "muted";

const PHASES: readonly TestFlowPhase[] = ["setup", "run", "assert", "cleanup"];

function messageOf(error: unknown): string {
  return error instanceof Error && error.message ? error.message : String(error);
}

function parseStepsSource(source: string):
  | { readonly ok: true; readonly value: unknown }
  | { readonly ok: false; readonly error: string } {
  try {
    return { ok: true, value: JSON.parse(source) as unknown };
  } catch (error) {
    return {
      ok: false,
      error: `步骤 JSON 无法解析：${messageOf(error)}`,
    };
  }
}

function cleanupBadge(result: TestFlowRunResult): {
  readonly variant: BadgeVariant;
  readonly label: string;
} {
  if (result.cleanupError) {
    return { variant: "danger", label: "临时目录清理失败" };
  }
  if (result.cleanupExecuted) {
    return { variant: "success", label: "临时目录已清理" };
  }
  if (result.tempDir === null) {
    return { variant: "default", label: "无需清理临时目录" };
  }
  return { variant: "warning", label: "临时目录未清理" };
}

function stepStatusOf(step: TestFlowStepResult): TestFlowStepStatus {
  if (step.status) return step.status;
  return step.ok ? "passed" : "failed";
}

function stepBadgeVariant(status: TestFlowStepStatus): BadgeVariant {
  switch (status) {
    case "passed":
      return "success";
    case "skipped":
      return "muted";
    case "cancelled":
      return "warning";
    case "failed":
      return "danger";
    default:
      return "default";
  }
}

function categoryBadgeVariant(category: TestFlowSuiteFlowResult["category"]): BadgeVariant {
  switch (category) {
    case "passed":
      return "success";
    case "failed":
      return "danger";
    case "skipped":
      return "muted";
    case "cancelled":
      return "warning";
    default:
      return "default";
  }
}

function RunDetails({
  result,
  title = "运行回执",
}: {
  readonly result: TestFlowRunResult;
  readonly title?: string;
}) {
  const cleanup = cleanupBadge(result);
  const skipped = result.skipped ?? 0;
  const notRun = result.notRun ?? 0;
  const cancelledSteps = result.cancelledSteps ?? 0;

  return (
    <div
      data-testid="test-flow-run-details"
      style={{
        display: "flex",
        flexDirection: "column",
        gap: "7px",
        padding: "9px 10px",
        borderRadius: "var(--ol-radius)",
        border: "1px solid var(--border-subtle)",
        background: "var(--surface-soft)",
      }}
    >
      <div style={{ display: "flex", alignItems: "center", gap: "7px", flexWrap: "wrap" }}>
        <strong style={{ fontSize: "12px" }}>{title}：{result.name}</strong>
        <Badge variant={result.ok ? "success" : "danger"}>
          {result.ok ? "通过" : "未通过"}
        </Badge>
        <Badge variant="default">
          {result.passed ?? 0}/{result.total ?? 0} 通过
        </Badge>
        <Badge variant={result.failed > 0 ? "danger" : "muted"}>
          {result.failed ?? 0} 失败
        </Badge>
        <Badge variant={skipped > 0 ? "warning" : "muted"}>{skipped} 跳过</Badge>
        <Badge variant={notRun > 0 ? "warning" : "muted"}>{notRun} 未运行</Badge>
        <Badge variant={cancelledSteps > 0 ? "warning" : "muted"}>
          {cancelledSteps} 取消
        </Badge>
        <Badge variant={cleanup.variant}>{cleanup.label}</Badge>
      </div>

      <div style={{ display: "flex", gap: "6px", flexWrap: "wrap", alignItems: "center" }}>
        {PHASES.map((phase) => (
          <Badge
            key={phase}
            variant={result.phaseReached === phase ? "accent" : "default"}
          >
            {phase}
          </Badge>
        ))}
        {typeof result.durationMs === "number" && (
          <span style={{ color: "var(--text-muted)", fontSize: "11px" }}>
            耗时 {result.durationMs}ms
          </span>
        )}
        {result.cancelled && <Badge variant="warning">已取消</Badge>}
      </div>

      {result.error && (
        <div role="alert" style={{ color: "var(--ol-danger)", fontSize: "12px", whiteSpace: "pre-wrap" }}>
          {result.error}
        </div>
      )}

      {result.cleanupError && (
        <div
          role="alert"
          style={{ color: "var(--ol-danger)", fontSize: "12px", whiteSpace: "pre-wrap" }}
        >
          清理失败：{result.cleanupError}
          {result.cleanupResidualPath || result.tempDir
            ? `；残留位置：${result.cleanupResidualPath ?? result.tempDir}`
            : ""}
        </div>
      )}

      {result.cleanupGuidance && (
        <div style={{ color: "var(--text-secondary)", fontSize: "11px", whiteSpace: "pre-wrap" }}>
          处理建议：{result.cleanupGuidance}
        </div>
      )}

      {result.firstFailure && (
        <div style={{ color: "var(--ol-danger)", fontSize: "11px", whiteSpace: "pre-wrap" }}>
          首个失败：{result.firstFailure.phase}
          {result.firstFailure.stepIndex != null
            ? ` 第 ${result.firstFailure.stepIndex} 步`
            : ""}
          {result.firstFailure.type ? ` (${result.firstFailure.type})` : ""}
          {" — "}
          {result.firstFailure.error}
        </div>
      )}

      {Array.isArray(result.stepResults) && result.stepResults.length > 0 && (
        <div style={{ display: "flex", flexDirection: "column", gap: "4px" }}>
          {result.stepResults.map((step, index) => {
            const status = stepStatusOf(step);
            return (
              <div
                key={`${step.index}-${step.type}-${index}`}
                style={{
                  display: "flex",
                  flexDirection: "column",
                  gap: "2px",
                  padding: "5px 7px",
                  borderRadius: "var(--ol-radius)",
                  border: "1px solid var(--border-subtle)",
                  background: "var(--surface-card)",
                  fontSize: "11px",
                }}
              >
                <div style={{ display: "flex", alignItems: "center", gap: "6px", flexWrap: "wrap" }}>
                  <Badge variant={stepBadgeVariant(status)}>{status}</Badge>
                  <strong>第 {(step.index ?? index) + 1} 步</strong>
                  <span style={{ color: "var(--text-muted)", fontFamily: "var(--ol-mono)" }}>
                    {step.type}
                  </span>
                  {typeof step.durationMs === "number" && (
                    <span style={{ color: "var(--text-muted)" }}>{step.durationMs}ms</span>
                  )}
                </div>
                {(step.detail || step.error) && (
                  <div
                    style={{
                      color: step.error ? "var(--ol-danger)" : "var(--text-secondary)",
                      whiteSpace: "pre-wrap",
                      wordBreak: "break-word",
                    }}
                  >
                    {step.error ?? step.detail}
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}

export function TestFlowResultDetails({
  result,
  runResult = null,
}: {
  readonly result: TestFlowActionResult;
  readonly runResult?: TestFlowRunResult | null;
}) {
  return (
    <div
      data-testid="test-flow-result"
      style={{
        display: "flex",
        flexDirection: "column",
        gap: "8px",
        padding: "9px 10px",
        borderRadius: "var(--ol-radius)",
        border: "1px solid var(--border-subtle)",
        background: "var(--surface-card)",
      }}
    >
      <div style={{ display: "flex", alignItems: "center", gap: "7px", flexWrap: "wrap" }}>
        <Badge variant={result.ok ? "success" : "danger"}>
          {result.ok ? "成功" : "失败"}
        </Badge>
        <Badge variant="accent">{result.action}</Badge>
        {result.code && <Badge variant="warning">{result.code}</Badge>}
        <Badge variant={result.attempted ? "warm" : "muted"}>
          {result.attempted ? "已尝试执行" : "未尝试执行"}
        </Badge>
        <Badge variant={result.mutated ? "warning" : "muted"}>
          {result.mutated ? "已尝试变更或已产生变更" : "未确认变更"}
        </Badge>
      </div>

      <div
        role={result.ok ? "status" : "alert"}
        style={{
          color: result.ok ? "var(--text-secondary)" : "var(--ol-danger)",
          fontSize: "12px",
          whiteSpace: "pre-wrap",
          wordBreak: "break-word",
        }}
      >
        {result.content}
      </div>

      {result.flow && (
        <details open>
          <summary style={{ cursor: "pointer", fontSize: "12px" }}>
            流程记录：{result.flow.name}（{result.flow.steps.length} 步）
          </summary>
          {result.flow.description && (
            <div style={{ marginTop: "4px", color: "var(--text-secondary)", fontSize: "11px" }}>
              {result.flow.description}
            </div>
          )}
          <pre
            style={{
              margin: "5px 0 0",
              maxHeight: "180px",
              overflow: "auto",
              fontFamily: "var(--ol-mono)",
              fontSize: "11px",
              whiteSpace: "pre-wrap",
              wordBreak: "break-word",
            }}
          >
            {JSON.stringify(result.flow.steps, null, 2)}
          </pre>
        </details>
      )}

      {result.step && (
        <div style={{ fontSize: "11px", color: "var(--text-secondary)" }}>
          目标步骤：第 {result.step.index} 步（{result.step.step.type}）
          <pre
            style={{
              margin: "4px 0 0",
              fontFamily: "var(--ol-mono)",
              whiteSpace: "pre-wrap",
              wordBreak: "break-word",
            }}
          >
            {JSON.stringify(result.step.step, null, 2)}
          </pre>
        </div>
      )}

      {result.baseline && (
        <div style={{ fontSize: "11px", color: "var(--text-secondary)", whiteSpace: "pre-wrap" }}>
          基准路径：{result.baseline.path}
          {"；"}
          {result.baseline.overwritten ? "已替换" : "新保存"}
        </div>
      )}

      {result.removed && (
        <div style={{ fontSize: "11px", color: "var(--text-secondary)", whiteSpace: "pre-wrap" }}>
          原路径：{result.removed.path}
          {result.removed.restoreFrom ? `；恢复位置：${result.removed.restoreFrom}` : ""}
        </div>
      )}

      {result.suite && (
        <div style={{ display: "flex", flexDirection: "column", gap: "5px" }}>
          <div style={{ display: "flex", gap: "6px", flexWrap: "wrap" }}>
            <Badge variant="default">发现 {result.suite.total}</Badge>
            <Badge variant={result.suite.passed > 0 ? "success" : "muted"}>
              passed {result.suite.passed}
            </Badge>
            <Badge variant={result.suite.failed > 0 ? "danger" : "muted"}>
              failed {result.suite.failed}
            </Badge>
            <Badge variant={result.suite.skipped > 0 ? "warning" : "muted"}>
              skipped {result.suite.skipped}
            </Badge>
            <Badge variant={result.suite.notRun > 0 ? "warning" : "muted"}>
              notRun {result.suite.notRun}
            </Badge>
            <Badge variant={result.suite.cancelled > 0 ? "warning" : "muted"}>
              cancelled {result.suite.cancelled}
            </Badge>
          </div>
          <div style={{ fontSize: "11px", color: "var(--text-muted)" }}>
            步骤合计：通过 {result.suite.stepTotals.passed}，失败 {result.suite.stepTotals.failed}，
            跳过 {result.suite.stepTotals.skipped}，未运行 {result.suite.stepTotals.notRun}，
            取消 {result.suite.stepTotals.cancelled}
          </div>
          {result.suite.flows.map((flow) => {
            const flowCleanup = flow.run ? cleanupBadge(flow.run) : null;
            return (
              <div
                key={flow.name}
                style={{
                  display: "flex",
                  flexDirection: "column",
                  gap: "2px",
                  padding: "5px 7px",
                  borderRadius: "var(--ol-radius)",
                  background: "var(--surface-soft)",
                  fontSize: "11px",
                }}
              >
                <div style={{ display: "flex", alignItems: "center", gap: "6px", flexWrap: "wrap" }}>
                  <Badge variant={categoryBadgeVariant(flow.category)}>{flow.category}</Badge>
                  <strong>{flow.name}</strong>
                  {flowCleanup && <Badge variant={flowCleanup.variant}>{flowCleanup.label}</Badge>}
                  {flow.run && (
                    <span style={{ color: "var(--text-muted)" }}>
                      {flow.run.passed}/{flow.run.total} 通过，{flow.run.failed} 失败，
                      {flow.run.skipped} 跳过，{flow.run.notRun} 未运行，
                      {flow.run.cancelledSteps ?? 0} 取消
                    </span>
                  )}
                </div>
                {flow.error && (
                  <div style={{ color: "var(--ol-danger)", whiteSpace: "pre-wrap" }}>{flow.error}</div>
                )}
                {flow.run?.firstFailure && (
                  <div style={{ color: "var(--ol-danger)", whiteSpace: "pre-wrap" }}>
                    首个失败：{flow.run.firstFailure.phase}
                    {flow.run.firstFailure.stepIndex != null
                      ? ` 第 ${flow.run.firstFailure.stepIndex} 步`
                      : ""}
                    {flow.run.firstFailure.type ? ` (${flow.run.firstFailure.type})` : ""}
                    {" — "}
                    {flow.run.firstFailure.error}
                  </div>
                )}
                {flow.run?.cleanupError && (
                  <div
                    role="alert"
                    style={{ color: "var(--ol-danger)", whiteSpace: "pre-wrap" }}
                  >
                    清理失败：{flow.run.cleanupError}
                    {flow.run.cleanupResidualPath || flow.run.tempDir
                      ? `；残留位置：${flow.run.cleanupResidualPath ?? flow.run.tempDir}`
                      : ""}
                  </div>
                )}
                {flow.run?.cleanupGuidance && (
                  <div style={{ color: "var(--text-secondary)", whiteSpace: "pre-wrap" }}>
                    处理建议：{flow.run.cleanupGuidance}
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}

      {(result.run ?? runResult) && (
        <RunDetails result={result.run ?? runResult!} />
      )}
    </div>
  );
}

export function TestFlowPanelSection({
  workspaceRoot,
  sessionId,
  port,
  initialResult = null,
}: TestFlowPanelSectionProps) {
  const [name, setName] = useState("");
  const [stepsSource, setStepsSource] = useState("[]");
  const [description, setDescription] = useState("");
  const [stepNumber, setStepNumber] = useState("1");
  const [overwrite, setOverwrite] = useState(false);
  const [busyAction, setBusyAction] = useState<TestFlowAction | null>(null);
  const [result, setResult] = useState<TestFlowActionResult | null>(null);
  const [runResult, setRunResult] = useState<TestFlowRunResult | null>(initialResult);
  const [transportError, setTransportError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const abortRef = useRef<AbortController | null>(null);
  const runGenerationRef = useRef(0);
  const contextRef = useRef(
    JSON.stringify([workspaceRoot ?? null, sessionId ?? null]),
  );

  const hasWorkspace = typeof workspaceRoot === "string" && workspaceRoot.trim().length > 0;
  const canExecute = Boolean(port && hasWorkspace);
  const busy = busyAction !== null;

  useEffect(() => {
    if (initialResult) {
      setRunResult(initialResult);
    }
  }, [initialResult]);

  useEffect(() => {
    const nextContext = JSON.stringify([
      workspaceRoot ?? null,
      sessionId ?? null,
    ]);
    if (contextRef.current === nextContext) return;
    contextRef.current = nextContext;
    runGenerationRef.current += 1;
    const controller = abortRef.current;
    abortRef.current = null;
    controller?.abort("workspace-changed");
    setBusyAction(null);
    setResult(null);
    setRunResult(null);
    setTransportError(null);
    setNotice("会话或项目已切换，旧结果已清空；请重新加载当前上下文中的测试流。");
    setName("");
    setStepsSource("[]");
    setDescription("");
    setStepNumber("1");
    setOverwrite(false);
  }, [workspaceRoot, sessionId]);

  useEffect(() => {
    return () => {
      runGenerationRef.current += 1;
      const controller = abortRef.current;
      abortRef.current = null;
      controller?.abort("panel-unmounted");
    };
  }, []);

  const executeAction = useCallback(
    async (action: TestFlowAction, request: TestFlowRequest) => {
      if (!port || !hasWorkspace) {
        setTransportError(
          !hasWorkspace
            ? "当前没有已打开的工作区，test_flow 未执行。"
            : "当前面板未连接 test_flow 执行器，未执行。",
        );
        return;
      }
      if (abortRef.current) return;

      const controller = new AbortController();
      abortRef.current = controller;
      const generation = ++runGenerationRef.current;
      const uiContext = contextRef.current;
      const isCurrent = () =>
        runGenerationRef.current === generation &&
        abortRef.current === controller &&
        contextRef.current === uiContext;
      setBusyAction(action);
      setResult(null);
      setRunResult(null);
      setTransportError(null);
      setNotice(null);

      try {
        const next = await port.execute(request, {
          signal: controller.signal,
          ...(workspaceRoot && sessionId
            ? { context: { workspaceRoot, sessionId } }
            : {}),
        });
        if (!isCurrent()) return;
        setResult(next);
        setRunResult(next.run ?? null);
        if (action === "show" && next.ok && next.flow) {
          setName(next.flow.name);
          setDescription(next.flow.description);
          setStepsSource(JSON.stringify(next.flow.steps, null, 2));
        }
        if (controller.signal.aborted) {
          setNotice("已请求取消；执行器返回了最终回执，请以回执及实际目录、文件状态为准。");
        }
      } catch (error) {
        if (!isCurrent()) return;
        setTransportError(
          controller.signal.aborted
            ? "操作已取消，但执行器没有返回最终回执；请刷新列表并核对实际状态。"
            : `test_flow 执行器异常，结果未知：${messageOf(error)}`,
        );
      } finally {
        if (abortRef.current === controller) {
          abortRef.current = null;
          setBusyAction(null);
        }
      }
    },
    [hasWorkspace, port, workspaceRoot, sessionId],
  );

  const handleSave = () => {
    const parsedSteps = parseStepsSource(stepsSource);
    if (!parsedSteps.ok) {
      setResult(null);
      setRunResult(null);
      setTransportError(parsedSteps.error);
      setNotice(null);
      return;
    }
    void executeAction("save", {
      action: "save",
      name,
      steps: parsedSteps.value,
      description,
      overwrite,
    });
  };

  const handleBaseline = () => {
    const numericStep = stepNumber.trim() === "" ? undefined : Number(stepNumber);
    void executeAction("baseline", {
      action: "baseline",
      name,
      ...(numericStep === undefined ? {} : { step: numericStep }),
      overwrite,
    });
  };

  const handleCancel = () => {
    const controller = abortRef.current;
    if (!controller) return;
    controller.abort("user-cancelled");
    setNotice("已请求取消；等待执行器返回最终回执，未确认前不会宣称已停止或已清理。");
  };

  const handleLoadEntry = (entry: NonNullable<TestFlowActionResult["flows"]>[number]) => {
    setName(entry.name);
    if (entry.valid) {
      setDescription(entry.record.description);
      setStepsSource(JSON.stringify(entry.record.steps, null, 2));
    }
  };

  if (!port && !initialResult && !hasWorkspace) return null;

  return (
    <section
      data-testid="test-flow-panel"
      aria-label="test_flow 测试流"
      style={{ display: "flex", flexDirection: "column", gap: "9px" }}
    >
      <div style={{ display: "flex", alignItems: "center", gap: "8px", flexWrap: "wrap" }}>
        <strong style={{ fontSize: "12px" }}>test_flow 测试流</strong>
        <Badge variant={canExecute ? "accent" : "warning"}>
          {canExecute ? "已连接真实执行器" : !port ? "未连接执行器" : "未打开工作区"}
        </Badge>
      </div>

      {!port && (
        <div role="status" style={{ color: "var(--text-muted)", fontSize: "12px" }}>
          {initialResult
            ? "当前未连接执行器，仅展示已有运行回执。"
            : "当前面板未连接 test_flow 执行器；未提供执行入口，也不会假装运行或保存。"}
        </div>
      )}

      {port && !hasWorkspace && (
        <div
          role="alert"
          style={{
            padding: "7px 9px",
            borderRadius: "var(--ol-radius)",
            border: "1px solid var(--ol-warning-border)",
            background: "var(--ol-warning-bg)",
            color: "var(--ol-warning)",
            fontSize: "12px",
          }}
        >
          请先打开一个项目。test_flow 的流程、基准与临时目录都绑定当前项目，未打开工作区时不会执行。
        </div>
      )}

      {port && (
        <div style={{ display: "flex", flexDirection: "column", gap: "7px" }}>
          <div
            style={{
              display: "grid",
              gridTemplateColumns: "minmax(140px, 1fr) minmax(100px, 0.45fr)",
              gap: "7px",
            }}
          >
            <label style={{ display: "flex", flexDirection: "column", gap: "3px", fontSize: "11px" }}>
              流程名称
              <input
                aria-label="test_flow 流程名称"
                value={name}
                disabled={busy}
                onChange={(event) => setName(event.target.value)}
                placeholder="例如 smoke-login"
                style={{
                  height: "28px",
                  padding: "0 8px",
                  borderRadius: "var(--ol-radius)",
                  border: "1px solid var(--border-subtle)",
                  background: "var(--surface-card)",
                  color: "var(--text-primary)",
                  fontSize: "12px",
                }}
              />
            </label>
            <label style={{ display: "flex", flexDirection: "column", gap: "3px", fontSize: "11px" }}>
              基准目标步骤（1 基）
              <input
                aria-label="test_flow 基准目标步骤"
                type="number"
                min={1}
                step={1}
                value={stepNumber}
                disabled={busy}
                onChange={(event) => setStepNumber(event.target.value)}
                style={{
                  height: "28px",
                  padding: "0 8px",
                  borderRadius: "var(--ol-radius)",
                  border: "1px solid var(--border-subtle)",
                  background: "var(--surface-card)",
                  color: "var(--text-primary)",
                  fontSize: "12px",
                }}
              />
            </label>
          </div>

          <label style={{ display: "flex", flexDirection: "column", gap: "3px", fontSize: "11px" }}>
            描述
            <input
              aria-label="test_flow 描述"
              value={description}
              disabled={busy}
              onChange={(event) => setDescription(event.target.value)}
              placeholder="可选：说明这条测试流验证什么"
              style={{
                height: "28px",
                padding: "0 8px",
                borderRadius: "var(--ol-radius)",
                border: "1px solid var(--border-subtle)",
                background: "var(--surface-card)",
                color: "var(--text-primary)",
                fontSize: "12px",
              }}
            />
          </label>

          <label style={{ display: "flex", flexDirection: "column", gap: "3px", fontSize: "11px" }}>
            步骤 JSON 数组
            <textarea
              aria-label="test_flow 步骤 JSON"
              value={stepsSource}
              disabled={busy}
              rows={7}
              spellCheck={false}
              onChange={(event) => setStepsSource(event.target.value)}
              placeholder='[{"type":"wait","ms":100},{"type":"shell","command":"npm test"}]'
              style={{
                width: "100%",
                padding: "7px 8px",
                borderRadius: "var(--ol-radius)",
                border: "1px solid var(--border-subtle)",
                background: "var(--surface-card)",
                color: "var(--text-primary)",
                fontFamily: "var(--ol-mono)",
                fontSize: "11px",
                resize: "vertical",
              }}
            />
          </label>

          <label style={{ display: "flex", alignItems: "center", gap: "6px", fontSize: "11px" }}>
            <input
              type="checkbox"
              aria-label="允许覆盖已有测试流或基准"
              checked={overwrite}
              disabled={busy}
              onChange={(event) => setOverwrite(event.target.checked)}
            />
            显式允许覆盖已有测试流或基准
          </label>

          <div style={{ display: "flex", alignItems: "center", gap: "6px", flexWrap: "wrap" }}>
            <Button
              size="sm"
              variant="secondary"
              disabled={!canExecute || busy}
              onClick={() => void executeAction("list", { action: "list" })}
            >
              刷新列表
            </Button>
            <Button
              size="sm"
              variant="secondary"
              disabled={!canExecute || busy}
              onClick={() => void executeAction("show", { action: "show", name })}
            >
              查看
            </Button>
            <Button
              size="sm"
              variant="secondary"
              disabled={!canExecute || busy}
              onClick={handleSave}
            >
              保存
            </Button>
            <Button
              size="sm"
              variant="primary"
              disabled={!canExecute || busy}
              onClick={() => void executeAction("run", { action: "run", name })}
            >
              {busyAction === "run" ? "运行中..." : "运行"}
            </Button>
            <Button
              size="sm"
              variant="secondary"
              disabled={!canExecute || busy}
              onClick={() => void executeAction("run_all", { action: "run_all" })}
            >
              全部运行
            </Button>
            <Button
              size="sm"
              variant="secondary"
              disabled={!canExecute || busy}
              onClick={handleBaseline}
            >
              保存基准
            </Button>
            <Button
              size="sm"
              variant="danger"
              disabled={!canExecute || busy}
              onClick={() => void executeAction("remove", { action: "remove", name })}
            >
              移入回收站
            </Button>
            {busy && (
              <Button size="sm" variant="danger" onClick={handleCancel}>
                取消
              </Button>
            )}
          </div>
        </div>
      )}

      {notice && (
        <div role="status" style={{ color: "var(--ol-warning)", fontSize: "12px", whiteSpace: "pre-wrap" }}>
          {notice}
        </div>
      )}

      {transportError && (
        <div
          role="alert"
          style={{
            padding: "7px 9px",
            borderRadius: "var(--ol-radius)",
            border: "1px solid var(--ol-danger-border)",
            background: "var(--ol-danger-bg)",
            color: "var(--ol-danger)",
            fontSize: "12px",
            whiteSpace: "pre-wrap",
          }}
        >
          {transportError}
        </div>
      )}

      {result?.flows && result.flows.length > 0 && (
        <div style={{ display: "flex", flexDirection: "column", gap: "4px" }}>
          {result.flows.map((entry) => (
            <div
              key={`pick-${entry.path}`}
              style={{
                display: "flex",
                alignItems: "center",
                justifyContent: "space-between",
                gap: "7px",
                padding: "5px 7px",
                borderRadius: "var(--ol-radius)",
                background: "var(--surface-soft)",
                fontSize: "11px",
              }}
            >
              <span style={{ display: "flex", alignItems: "center", gap: "6px", flexWrap: "wrap" }}>
                <Badge variant={entry.valid ? "success" : "danger"}>
                  {entry.valid ? "可读" : "损坏"}
                </Badge>
                <strong>{entry.name}</strong>
                {entry.valid && <span>{entry.record.steps.length} 步</span>}
                {!entry.valid && (
                  <span style={{ color: "var(--ol-danger)" }}>{entry.error}</span>
                )}
              </span>
              <Button
                size="sm"
                variant="ghost"
                disabled={busy || !entry.valid}
                onClick={() => handleLoadEntry(entry)}
              >
                载入编辑
              </Button>
            </div>
          ))}
        </div>
      )}

      {result && <TestFlowResultDetails result={result} runResult={runResult} />}
      {!result && runResult && <RunDetails result={runResult} title="已有运行回执" />}
    </section>
  );
}
