/**
 * 声明式 `test_flow` 多步测试流执行器（纯 TS，脱离 React）。
 * 编排 4 个生命周期阶段：setup → run → assert → cleanup。
 *
 * passed / failed / skipped / notRun / cancelledSteps 互斥并必须加总到 total：
 * - skipped 是执行器明确返回“跳过”；
 * - notRun 是前面失败、取消或 setup 失败后从未取得执行权的步骤；
 * - cancelledSteps 是执行期间被中止的当前步骤。
 * 旧实现把失败后的剩余步骤都叫 skipped，导致 run_all 无法区分主动跳过与根本没运行。
 */

import {
  validateTestFlowName,
  validateTestFlowSteps,
  type TestFlowSpec,
  type TestFlowStep,
  type TestFlowStepType,
} from "./testFlowModel";

export type { TestFlowSpec, TestFlowStep, TestFlowStepType };

export type TestFlowPhase = "setup" | "run" | "assert" | "cleanup";
export type TestFlowStepStatus = "passed" | "failed" | "skipped" | "not-run" | "cancelled";

export interface TestFlowStepResult {
  readonly index: number;
  readonly type: TestFlowStepType;
  readonly status: TestFlowStepStatus;
  readonly ok: boolean;
  readonly durationMs: number;
  readonly detail?: string;
  readonly error?: string;
}

export interface TestFlowFailure {
  readonly phase: TestFlowPhase;
  /** 1 基步骤序号；setup/assert/cleanup 阶段失败时为 null。 */
  readonly stepIndex: number | null;
  readonly type: string | null;
  readonly error: string;
}

export interface TestFlowRunResult {
  readonly runId?: string;
  readonly ok: boolean;
  readonly name: string;
  readonly phaseReached: TestFlowPhase;
  readonly tempDir: string | null;
  /** 只有清理回调成功返回才为 true；抛出错误时保留 false 并单列 cleanupError。 */
  readonly cleanupExecuted: boolean;
  readonly cleanupError: string | null;
  readonly cleanupResidualPath: string | null;
  readonly cleanupGuidance: string | null;
  readonly passed: number;
  readonly failed: number;
  readonly skipped: number;
  readonly notRun: number;
  readonly cancelledSteps: number;
  readonly total: number;
  readonly durationMs: number;
  readonly cancelled: boolean;
  readonly stepResults: readonly TestFlowStepResult[];
  readonly firstFailure: TestFlowFailure | null;
  readonly error?: string;
}

export interface TestFlowStepExecutionResult {
  readonly status: "passed" | "skipped";
  readonly detail?: string;
}

export interface TestFlowStepContext {
  readonly tempDir: string;
  readonly signal?: AbortSignal;
  readonly flowName: string;
  /** 0 基步骤序号；面向用户的 1 基序号由结果对象和 baseline 路径表达。 */
  readonly stepIndex: number;
}

export interface TestFlowRunnerDeps {
  readonly createTempDir: (flowName: string) => Promise<string>;
  readonly cleanupTempDir: (tempDir: string) => Promise<void>;
  readonly executeStep: (
    step: TestFlowStep,
    ctx: TestFlowStepContext,
  ) => Promise<string | void | TestFlowStepExecutionResult>;
  readonly setupHook?: (tempDir: string) => Promise<void>;
  readonly assertHook?: (stepResults: readonly TestFlowStepResult[], tempDir: string) => Promise<void>;
  readonly onPhaseChange?: (phase: TestFlowPhase) => void;
  readonly signal?: AbortSignal;
  readonly runId?: string;
}

export { validateTestFlowName };

function errorMessage(error: unknown): string {
  return error instanceof Error && error.message ? error.message : String(error);
}

function normalizeExecutionResult(value: unknown): TestFlowStepExecutionResult {
  if (value === undefined) return { status: "passed" };
  if (typeof value === "string") {
    return { status: "passed", detail: value };
  }
  if (value !== null && typeof value === "object" && !Array.isArray(value)) {
    const record = value as Record<string, unknown>;
    if (record.status !== "passed" && record.status !== "skipped") {
      throw new Error(`test_flow 步骤返回了未知状态「${String(record.status)}」。`);
    }
    if (record.detail !== undefined && typeof record.detail !== "string") {
      throw new Error("test_flow 步骤返回的 detail 必须是字符串。");
    }
    return {
      status: record.status,
      ...(record.detail === undefined ? {} : { detail: record.detail }),
    };
  }
  throw new Error(`test_flow 步骤返回了无效结果类型「${typeof value}」。`);
}

function stepResult(
  index: number,
  step: TestFlowStep,
  status: TestFlowStepStatus,
  durationMs: number,
  options: { readonly detail?: string; readonly error?: string } = {},
): TestFlowStepResult {
  return {
    index,
    type: step.type,
    status,
    ok: status === "passed",
    durationMs,
    ...(options.detail === undefined ? {} : { detail: options.detail }),
    ...(options.error === undefined ? {} : { error: options.error }),
  };
}

/**
 * 执行 `test_flow`。即使 setup、步骤、assert 或取消发生，只要临时目录已经创建，
 * finally 仍会尝试清理；清理失败保留真实路径与处理建议，并让整次运行失败。
 */
export async function runTestFlow(
  spec: TestFlowSpec,
  deps: TestFlowRunnerDeps,
): Promise<TestFlowRunResult> {
  const startedAt = Date.now();
  const safeName = validateTestFlowName(spec.name);
  const steps = validateTestFlowSteps(spec.steps);

  let phaseReached: TestFlowPhase = "setup";
  let tempDir: string | null = null;
  let cleanupExecuted = false;
  let cleanupError: string | null = null;
  let runError: string | undefined;
  let cancelled = Boolean(deps.signal?.aborted);
  let firstFailure: TestFlowFailure | null = null;
  const results: TestFlowStepResult[] = [];

  const setFailure = (
    phase: TestFlowPhase,
    stepIndex: number | null,
    type: string | null,
    error: string,
  ) => {
    if (!firstFailure) firstFailure = { phase, stepIndex, type, error };
    if (!runError) runError = error;
  };

  const markNotRun = (fromIndex: number, reason: string) => {
    for (let index = fromIndex; index < steps.length; index += 1) {
      results.push(stepResult(index, steps[index]!, "not-run", 0, { error: reason }));
    }
  };

  try {
    deps.onPhaseChange?.("setup");
    if (deps.signal?.aborted) {
      cancelled = true;
      setFailure("setup", null, null, "test_flow 在 setup 阶段被取消，未运行任何步骤。");
      markNotRun(0, "setup 阶段已取消");
    } else {
      try {
        tempDir = await deps.createTempDir(safeName);
        if (deps.signal?.aborted) {
          cancelled = true;
          setFailure("setup", null, null, "test_flow 在创建临时目录后被取消，未运行任何步骤。");
          markNotRun(0, "setup 阶段已取消");
        } else if (deps.setupHook) {
          await deps.setupHook(tempDir);
        }
      } catch (error) {
        cancelled = Boolean(deps.signal?.aborted);
        const message = errorMessage(error);
        setFailure("setup", null, null, `setup 失败：${message}`);
        markNotRun(0, `setup 失败，未运行：${message}`);
      }
    }

    if (!runError && !cancelled && tempDir !== null) {
      phaseReached = "run";
      deps.onPhaseChange?.("run");
      for (let index = 0; index < steps.length; index += 1) {
        const step = steps[index]!;
        if (deps.signal?.aborted) {
          cancelled = true;
          results.push(stepResult(index, step, "cancelled", 0, { error: "步骤执行前已取消" }));
          setFailure("run", index + 1, step.type, "test_flow 在 run 阶段被取消。");
          markNotRun(index + 1, "前一步取消后未运行");
          break;
        }

        const stepStartedAt = Date.now();
        try {
          const value = await deps.executeStep(step, {
            tempDir,
            signal: deps.signal,
            flowName: safeName,
            stepIndex: index,
          });
          const execution = normalizeExecutionResult(value);
          results.push(
            stepResult(index, step, execution.status, Date.now() - stepStartedAt, {
              ...(execution.detail === undefined ? {} : { detail: execution.detail }),
            }),
          );
        } catch (error) {
          const message = errorMessage(error);
          if (deps.signal?.aborted) {
            cancelled = true;
            results.push(stepResult(index, step, "cancelled", Date.now() - stepStartedAt, {
              error: message || "步骤执行时已取消",
            }));
            setFailure("run", index + 1, step.type, `第 ${index + 1} 步取消：${message}`);
            markNotRun(index + 1, "取消后未运行");
            break;
          }
          results.push(stepResult(index, step, "failed", Date.now() - stepStartedAt, {
            error: message,
          }));
          setFailure("run", index + 1, step.type, `第 ${index + 1} 步失败：${message}`);
          markNotRun(index + 1, `第 ${index + 1} 步失败后未运行`);
          break;
        }
      }

      if (!runError && !cancelled && deps.signal?.aborted) {
        cancelled = true;
        setFailure("run", null, null, "test_flow 在步骤完成后、assert 前被取消。");
      }
      if (!runError && !cancelled) {
        phaseReached = "assert";
        deps.onPhaseChange?.("assert");
        try {
          await deps.assertHook?.(results, tempDir);
        } catch (error) {
          setFailure("assert", null, null, `assert 失败：${errorMessage(error)}`);
        }
      }
    }
  } finally {
    phaseReached = "cleanup";
    try {
      deps.onPhaseChange?.("cleanup");
    } catch {
      // 生命周期通知属于观测层，不能让它的异常跳过真实的临时目录清理。
    }
    if (tempDir !== null) {
      try {
        await deps.cleanupTempDir(tempDir);
        cleanupExecuted = true;
      } catch (error) {
        cleanupError = errorMessage(error);
        if (!firstFailure) {
          firstFailure = {
            phase: "cleanup",
            stepIndex: null,
            type: null,
            error: `cleanup 失败：${cleanupError}`,
          };
        }
      }
    }
  }

  if (cancelled || deps.signal?.aborted) {
    cancelled = true;
    if (!firstFailure) {
      setFailure("cleanup", null, null, "test_flow 在 cleanup 阶段被取消。");
    }
  }
  const passed = results.filter((result) => result.status === "passed").length;
  const failed = results.filter((result) => result.status === "failed").length;
  const skipped = results.filter((result) => result.status === "skipped").length;
  const notRun = results.filter((result) => result.status === "not-run").length;
  const cancelledSteps = results.filter((result) => result.status === "cancelled").length;
  if (passed === 0 && skipped > 0 && !runError) {
    runError = "所有步骤均已跳过，未形成验证证据。";
  } else if (skipped > 0 && !runError) {
    runError = "存在跳过的步骤，未完成全部验证。";
  }
  const ok =
    !runError &&
    !cleanupError &&
    !cancelled &&
    failed === 0 &&
    skipped === 0 &&
    notRun === 0 &&
    cancelledSteps === 0 &&
    passed === steps.length;

  return {
    ...(deps.runId ? { runId: deps.runId } : {}),
    ok,
    name: safeName,
    phaseReached,
    tempDir,
    cleanupExecuted,
    cleanupError,
    cleanupResidualPath: cleanupError ? tempDir : null,
    cleanupGuidance: cleanupError
      ? "请先核对残留目录内容，再由用户确认移入回收站或清理；在确认前不要重跑会复用该路径的步骤。"
      : null,
    passed,
    failed,
    skipped,
    notRun,
    cancelledSteps,
    total: steps.length,
    durationMs: Date.now() - startedAt,
    cancelled,
    stepResults: results,
    firstFailure,
    error: runError ?? cleanupError ?? undefined,
  };
}
