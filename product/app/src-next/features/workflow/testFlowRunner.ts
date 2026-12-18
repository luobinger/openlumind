/**
 * 声明式 `test_flow` 多步测试流执行器（纯 TS，脱离 React）。
 * 编排 4 个生命周期阶段：setup → run → assert → cleanup。
 * 硬不变量：无论测试成功、失败或中途取消，`finally` 必定触发临时残留目录清理回调。
 * 依赖边界：零外部重依赖，不依赖 React 或其他 `features/*`。
 */

export type TestFlowPhase = "setup" | "run" | "assert" | "cleanup";

export type TestFlowStepType =
  | "wait"
  | "click"
  | "type"
  | "navigate"
  | "shell"
  | "assert_text"
  | "assert_screenshot"
  | (string & {});

export interface TestFlowStep {
  readonly id?: string;
  readonly type: TestFlowStepType;
  readonly label?: string;
  readonly ms?: number;
  readonly text?: string;
  readonly command?: string;
  readonly url?: string;
  readonly x?: number;
  readonly y?: number;
}

export interface TestFlowSpec {
  readonly name: string;
  readonly steps: readonly TestFlowStep[];
}

export interface TestFlowStepResult {
  readonly index: number;
  readonly type: TestFlowStepType;
  readonly ok: boolean;
  readonly durationMs: number;
  readonly detail?: string;
  readonly error?: string;
}

export interface TestFlowRunResult {
  readonly ok: boolean;
  readonly name: string;
  readonly phaseReached: TestFlowPhase;
  readonly tempDir: string | null;
  readonly cleanupExecuted: boolean;
  readonly cleanupError: string | null;
  readonly passed: number;
  readonly failed: number;
  readonly total: number;
  readonly durationMs: number;
  readonly stepResults: readonly TestFlowStepResult[];
  readonly error?: string;
}

export interface TestFlowRunnerDeps {
  readonly createTempDir: (flowName: string) => Promise<string>;
  readonly cleanupTempDir: (tempDir: string) => Promise<void>;
  readonly executeStep: (step: TestFlowStep, ctx: { tempDir: string; signal?: AbortSignal }) => Promise<string | void>;
  readonly setupHook?: (tempDir: string) => Promise<void>;
  readonly assertHook?: (stepResults: readonly TestFlowStepResult[], tempDir: string) => Promise<void>;
  readonly onPhaseChange?: (phase: TestFlowPhase) => void;
  readonly signal?: AbortSignal;
}

export function validateTestFlowName(name: string): string {
  const n = String(name || "").trim();
  if (!n) {
    throw new Error("test_flow name 不能为空。");
  }
  if (n.startsWith(".") || n.includes("..") || n.includes("/") || n.includes("\\") || !/^[A-Za-z0-9][A-Za-z0-9._-]*$/.test(n)) {
    throw new Error(`无效的 test_flow name「${n}」。`);
  }
  return n;
}

/**
 * 执行 `test_flow` 测试流（setup → run → assert → cleanup）。
 * 无论成功、抛错或取消，`finally` 必定执行 `cleanupTempDir`。
 */
export async function runTestFlow(
  spec: TestFlowSpec,
  deps: TestFlowRunnerDeps,
): Promise<TestFlowRunResult> {
  const startedAt = Date.now();
  const safeName = validateTestFlowName(spec.name);
  if (!Array.isArray(spec.steps) || spec.steps.length === 0) {
    throw new Error("test_flow steps 不能为空。");
  }

  let phaseReached: TestFlowPhase = "setup";
  let tempDir: string | null = null;
  let cleanupExecuted = false;
  let cleanupError: string | null = null;
  let runError: string | undefined;
  const stepResults: TestFlowStepResult[] = [];

  try {
    // 1. Setup 阶段
    deps.onPhaseChange?.("setup");
    if (deps.signal?.aborted) {
      throw new Error("test_flow 在 setup 阶段被取消。");
    }
    tempDir = await deps.createTempDir(safeName);
    if (deps.setupHook) {
      await deps.setupHook(tempDir);
    }

    // 2. Run 阶段
    phaseReached = "run";
    deps.onPhaseChange?.("run");
    for (let i = 0; i < spec.steps.length; i += 1) {
      const step = spec.steps[i]!;
      if (deps.signal?.aborted) {
        throw new Error("test_flow 在 run 阶段被取消。");
      }
      const stepStart = Date.now();
      try {
        const detail = await deps.executeStep(step, { tempDir, signal: deps.signal });
        stepResults.push({
          index: i,
          type: step.type,
          ok: true,
          durationMs: Date.now() - stepStart,
          detail: typeof detail === "string" ? detail : undefined,
        });
      } catch (err) {
        const message = err instanceof Error ? err.message : String(err);
        stepResults.push({
          index: i,
          type: step.type,
          ok: false,
          durationMs: Date.now() - stepStart,
          error: message,
        });
        throw err;
      }
    }

    // 3. Assert 阶段
    phaseReached = "assert";
    deps.onPhaseChange?.("assert");
    if (deps.assertHook) {
      await deps.assertHook(stepResults, tempDir);
    }
  } catch (err) {
    runError = err instanceof Error ? err.message : String(err);
  } finally {
    // 4. Cleanup 阶段（无论成功/失败/取消，必须执行临时目录清理）
    phaseReached = "cleanup";
    deps.onPhaseChange?.("cleanup");
    if (tempDir !== null) {
      try {
        await deps.cleanupTempDir(tempDir);
        cleanupExecuted = true;
      } catch (cleanupErr) {
        cleanupExecuted = true;
        cleanupError = cleanupErr instanceof Error ? cleanupErr.message : String(cleanupErr);
      }
    }
  }

  const passed = stepResults.filter((r) => r.ok).length;
  const failed = stepResults.filter((r) => !r.ok).length;
  const ok = !runError && !cleanupError && failed === 0 && passed === spec.steps.length;

  return {
    ok,
    name: safeName,
    phaseReached,
    tempDir,
    cleanupExecuted,
    cleanupError,
    passed,
    failed,
    total: spec.steps.length,
    durationMs: Date.now() - startedAt,
    stepResults,
    error: runError ?? cleanupError ?? undefined,
  };
}
