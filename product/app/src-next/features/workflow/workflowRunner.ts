/**
 * 声明式 Workflow 执行引擎（纯 TS，脱离 React）。
 * 拓扑调度、强制 `worktree` 写范围白名单校验、`AbortSignal` 取消、超时与重试统计。
 * 依赖边界：零外部重依赖，不依赖 React 或其他 `features/*`。
 */

import {
  WorkflowValidationError,
  evaluateWhenCondition,
  normalizeSafeScopePath,
  type WorkflowDefinition,
  type WorkflowStepSpec,
} from "./workflowParser";

export type WorkflowStepStatus = "pending" | "running" | "done" | "skipped" | "failed" | "blocked" | "cancelled";

export interface WorkflowStepReceipt {
  readonly id: string;
  readonly name: string;
  readonly kind: string;
  readonly status: WorkflowStepStatus;
  readonly attempts: number;
  readonly durationMs: number;
  readonly exitCode?: number | null;
  readonly output?: unknown;
  readonly error?: string;
  readonly mutatedPaths: readonly string[];
}

export interface WorkflowRunResult {
  readonly ok: boolean;
  readonly name: string;
  readonly totalDurationMs: number;
  readonly cancelled: boolean;
  readonly receipts: readonly WorkflowStepReceipt[];
  readonly resultsById: Readonly<Record<string, unknown>>;
}

export interface WorkflowStepExecContext {
  readonly step: WorkflowStepSpec;
  readonly signal: AbortSignal;
  readonly results: Readonly<Record<string, unknown>>;
  readonly assertWriteAllowed: (targetPath: string) => string;
}

export type WorkflowStepExecutor = (ctx: WorkflowStepExecContext) => Promise<unknown>;

export interface WorkflowRunnerDeps {
  readonly executeStep: WorkflowStepExecutor;
  readonly signal?: AbortSignal;
  readonly maxParallel?: number;
  readonly context?: Readonly<Record<string, unknown>>;
  readonly onStepUpdate?: (receipt: WorkflowStepReceipt) => void;
}

export class WriteScopeViolationError extends Error {
  readonly targetPath: string;
  readonly allowedScope: readonly string[];

  constructor(targetPath: string, allowedScope: readonly string[], reason: string) {
    super(reason);
    this.name = "WriteScopeViolationError";
    this.targetPath = targetPath;
    this.allowedScope = allowedScope;
  }
}

function isUnderScope(candidate: string, allowedDir: string): boolean {
  return candidate === allowedDir || candidate.startsWith(`${allowedDir}/`);
}

/**
 * 校验目标写入路径是否安全且完全落在 `writeScope` 白名单内。
 * 任何 `..` 路径逃逸、绝对路径或越界路径都会立即抛出 `WriteScopeViolationError`。
 */
export function validateWritePathWithinScope(
  targetPath: string,
  writeScope: readonly string[],
): string {
  if (!writeScope || writeScope.length === 0) {
    throw new WriteScopeViolationError(
      targetPath,
      [],
      `写范围拒绝：当前步骤未声明 writeScope 白名单，禁止写入「${targetPath}」。`,
    );
  }

  let normalizedTarget: string;
  try {
    normalizedTarget = normalizeSafeScopePath(targetPath);
  } catch (err) {
    const msg = err instanceof WorkflowValidationError ? err.message : String(err);
    throw new WriteScopeViolationError(targetPath, writeScope, `写范围路径非法：${msg}`);
  }

  const normalizedScopes = writeScope.map((s) => normalizeSafeScopePath(s));
  const allowed = normalizedScopes.some((scope) => isUnderScope(normalizedTarget, scope));
  if (!allowed) {
    throw new WriteScopeViolationError(
      normalizedTarget,
      normalizedScopes,
      `写范围越界拒绝：「${normalizedTarget}」超出允许的 writeScope [${normalizedScopes.join(", ")}]。`,
    );
  }

  return normalizedTarget;
}

async function runWithTimeoutAndAbort<T>(
  fn: (signal: AbortSignal) => Promise<T>,
  timeoutMs: number,
  parentSignal?: AbortSignal,
): Promise<T> {
  if (parentSignal?.aborted) {
    throw new Error("Workflow execution aborted");
  }

  const controller = new AbortController();
  const onParentAbort = () => controller.abort(parentSignal?.reason ?? "aborted");
  parentSignal?.addEventListener("abort", onParentAbort, { once: true });

  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeoutPromise = new Promise<never>((_, reject) => {
    timer = setTimeout(() => {
      controller.abort("timeout");
      reject(new Error(`Step timed out after ${timeoutMs}ms`));
    }, timeoutMs);
  });

  const abortPromise = new Promise<never>((_, reject) => {
    controller.signal.addEventListener(
      "abort",
      () => {
        reject(new Error("Workflow execution aborted"));
      },
      { once: true },
    );
  });

  try {
    return await Promise.race([fn(controller.signal), timeoutPromise, abortPromise]);
  } finally {
    if (timer !== undefined) {
      clearTimeout(timer);
    }
    parentSignal?.removeEventListener("abort", onParentAbort);
  }
}

export async function runWorkflowDefinition(
  definition: WorkflowDefinition,
  deps: WorkflowRunnerDeps,
): Promise<WorkflowRunResult> {
  const startedAt = Date.now();
  const maxParallel = Math.max(1, Math.min(8, deps.maxParallel ?? 4));
  const receiptMap = new Map<string, WorkflowStepReceipt>();
  const resultsById: Record<string, unknown> = {};
  const sharedContext: Record<string, unknown> = { ...(deps.context ?? {}) };

  for (const step of definition.steps) {
    const initial: WorkflowStepReceipt = {
      id: step.id,
      name: step.name,
      kind: step.kind,
      status: "pending",
      attempts: 0,
      durationMs: 0,
      mutatedPaths: [],
    };
    receiptMap.set(step.id, initial);
  }

  const updateReceipt = (receipt: WorkflowStepReceipt) => {
    receiptMap.set(receipt.id, receipt);
    deps.onStepUpdate?.(receipt);
  };

  let fatalAbort = false;
  const completed = new Set<string>();
  const inFlight = new Set<string>();

  async function executeSingleStep(step: WorkflowStepSpec): Promise<void> {
    const stepStart = Date.now();
    const mutatedPaths: string[] = [];

    if (deps.signal?.aborted) {
      updateReceipt({
        id: step.id,
        name: step.name,
        kind: step.kind,
        status: "cancelled",
        attempts: 0,
        durationMs: 0,
        error: "已取消",
        mutatedPaths,
      });
      return;
    }

    // 检查前置依赖是否有失败/被拦截/已取消
    for (const depId of step.needs) {
      const dep = receiptMap.get(depId);
      if (!dep || dep.status === "failed" || dep.status === "blocked" || dep.status === "cancelled") {
        updateReceipt({
          id: step.id,
          name: step.name,
          kind: step.kind,
          status: "skipped",
          attempts: 0,
          durationMs: 0,
          error: `前置步骤「${depId}」未成功 (${dep?.status ?? "unknown"})`,
          mutatedPaths,
        });
        return;
      }
    }

    // `when` 条件求值
    if (step.when && !evaluateWhenCondition(step.when, { ...sharedContext, steps: resultsById })) {
      updateReceipt({
        id: step.id,
        name: step.name,
        kind: step.kind,
        status: "skipped",
        attempts: 0,
        durationMs: 0,
        mutatedPaths,
      });
      return;
    }

    // 执行前强制校验所有声明的 writeTargets 是否在 writeScope 白名单内
    if (step.writeTargets.length > 0) {
      try {
        for (const target of step.writeTargets) {
          validateWritePathWithinScope(target, step.writeScope);
        }
      } catch (err) {
        const message = err instanceof Error ? err.message : String(err);
        updateReceipt({
          id: step.id,
          name: step.name,
          kind: step.kind,
          status: "blocked",
          attempts: 0,
          durationMs: Date.now() - stepStart,
          error: message,
          mutatedPaths,
        });
        if (!step.continueOnError) {
          fatalAbort = true;
        }
        return;
      }
    }

    const assertWriteAllowed = (targetPath: string): string => {
      const verified = validateWritePathWithinScope(targetPath, step.writeScope);
      if (!mutatedPaths.includes(verified)) {
        mutatedPaths.push(verified);
      }
      return verified;
    };

    const maxAttempts = step.retries + 1;
    let attempts = 0;
    let lastError: string | undefined;
    let lastExitCode: number | null | undefined;
    let lastOutput: unknown;

    for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
      attempts = attempt;
      updateReceipt({
        id: step.id,
        name: step.name,
        kind: step.kind,
        status: "running",
        attempts,
        durationMs: Date.now() - stepStart,
        mutatedPaths,
      });

      try {
        const output = await runWithTimeoutAndAbort(
          (stepSignal) =>
            deps.executeStep({
              step,
              signal: stepSignal,
              results: { ...resultsById },
              assertWriteAllowed,
            }),
          step.timeoutMs,
          deps.signal,
        );
        resultsById[step.id] = output;
        const exitCode =
          output && typeof output === "object" && "exitCode" in output
            ? ((output as { exitCode?: number | null }).exitCode ?? null)
            : undefined;
        updateReceipt({
          id: step.id,
          name: step.name,
          kind: step.kind,
          status: "done",
          attempts,
          durationMs: Date.now() - stepStart,
          exitCode,
          output,
          mutatedPaths,
        });
        return;
      } catch (err) {
        if (err instanceof WriteScopeViolationError) {
          updateReceipt({
            id: step.id,
            name: step.name,
            kind: step.kind,
            status: "blocked",
            attempts,
            durationMs: Date.now() - stepStart,
            error: err.message,
            mutatedPaths,
          });
          if (!step.continueOnError) {
            fatalAbort = true;
          }
          return;
        }
        if (deps.signal?.aborted) {
          updateReceipt({
            id: step.id,
            name: step.name,
            kind: step.kind,
            status: "cancelled",
            attempts,
            durationMs: Date.now() - stepStart,
            error: "已取消",
            mutatedPaths,
          });
          return;
        }
        lastError = err instanceof Error ? err.message : String(err);
        if (err && typeof err === "object") {
          if ("exitCode" in err) {
            lastExitCode = (err as { exitCode?: number | null }).exitCode ?? null;
          }
          if ("output" in err) {
            lastOutput = (err as { output?: unknown }).output;
          }
        }
      }
    }

    updateReceipt({
      id: step.id,
      name: step.name,
      kind: step.kind,
      status: "failed",
      attempts,
      durationMs: Date.now() - stepStart,
      exitCode: lastExitCode,
      output: lastOutput,
      error: lastError || "步骤执行失败",
      mutatedPaths,
    });
    if (!step.continueOnError) {
      fatalAbort = true;
    }
  }

  while (completed.size < definition.steps.length) {
    if (fatalAbort || deps.signal?.aborted) {
      for (const step of definition.steps) {
        if (!completed.has(step.id) && !inFlight.has(step.id)) {
          const cur = receiptMap.get(step.id)!;
          updateReceipt({
            ...cur,
            status: deps.signal?.aborted ? "cancelled" : "skipped",
            error: deps.signal?.aborted ? "已取消" : "前置步骤失败导致跳过",
          });
          completed.add(step.id);
        }
      }
      break;
    }

    const ready = definition.steps.filter(
      (step) =>
        !completed.has(step.id) &&
        !inFlight.has(step.id) &&
        step.needs.every((dep) => completed.has(dep)),
    );

    if (ready.length === 0) {
      break;
    }

    const batch = ready.slice(0, maxParallel);
    await Promise.all(
      batch.map(async (step) => {
        inFlight.add(step.id);
        try {
          await executeSingleStep(step);
        } finally {
          inFlight.delete(step.id);
          completed.add(step.id);
        }
      }),
    );
  }

  const receipts = definition.steps.map((s) => receiptMap.get(s.id)!);
  const cancelled = Boolean(deps.signal?.aborted) || receipts.some((r) => r.status === "cancelled");
  const hasFailure = receipts.some((r) => r.status === "failed" || r.status === "blocked");

  return {
    ok: !hasFailure && !cancelled,
    name: definition.name,
    totalDurationMs: Date.now() - startedAt,
    cancelled,
    receipts,
    resultsById,
  };
}
