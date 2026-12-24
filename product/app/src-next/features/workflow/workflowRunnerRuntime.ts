/**
 * Workflow runner 运行时基础能力：写范围校验、超时与取消控制、运行标识。
 */

import {
  WorkflowValidationError,
  normalizeSafeScopePath,
} from "./workflowParser";

let fallbackRunSequence = 0;

export function createWorkflowRunId(): string {
  const randomUUID = globalThis.crypto?.randomUUID;
  if (typeof randomUUID === "function") {
    return `wf_${randomUUID.call(globalThis.crypto)}`;
  }
  fallbackRunSequence += 1;
  return `wf_${Date.now().toString(36)}_${fallbackRunSequence.toString(36)}`;
}

export class WriteScopeViolationError extends Error {
  readonly code = "WRITE_SCOPE_VIOLATION";
  readonly targetPath: string;
  readonly allowedScope: readonly string[];

  constructor(targetPath: string, allowedScope: readonly string[], reason: string) {
    super(reason);
    this.name = "WriteScopeViolationError";
    this.targetPath = targetPath;
    this.allowedScope = allowedScope;
  }
}

export class WorkflowStepTimeoutError extends Error {
  readonly code = "WORKFLOW_STEP_TIMEOUT";
  readonly settled: boolean;
  readonly outcome?: unknown;
  readonly operationError?: unknown;

  constructor(
    timeoutMs: number,
    settlement: {
      readonly settled: boolean;
      readonly value?: unknown;
      readonly error?: unknown;
    },
  ) {
    super(`Step timed out after ${timeoutMs}ms`);
    this.name = "WorkflowStepTimeoutError";
    this.settled = settlement.settled;
    this.outcome = settlement.value;
    this.operationError = settlement.error;
  }
}

export class WorkflowStepAbortError extends Error {
  readonly code = "WORKFLOW_STEP_CANCELLED";
  readonly settled: boolean;
  readonly outcome?: unknown;
  readonly operationError?: unknown;

  constructor(
    settlement: {
      readonly settled: boolean;
      readonly value?: unknown;
      readonly error?: unknown;
    } = { settled: true },
  ) {
    super("Workflow execution aborted");
    this.name = "WorkflowStepAbortError";
    this.settled = settlement.settled;
    this.outcome = settlement.value;
    this.operationError = settlement.error;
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

export async function runWithTimeoutAndAbort<T>(
  fn: (signal: AbortSignal) => Promise<T>,
  timeoutMs: number,
  parentSignal?: AbortSignal,
  cancellationGraceMs = 5_000,
): Promise<T> {
  if (parentSignal?.aborted) {
    throw new WorkflowStepAbortError({ settled: true });
  }

  const controller = new AbortController();
  let timedOut = false;
  let parentAborted = false;
  const onParentAbort = () => {
    parentAborted = true;
    controller.abort(parentSignal?.reason ?? "aborted");
  };
  parentSignal?.addEventListener("abort", onParentAbort, { once: true });

  let timer: ReturnType<typeof setTimeout> | undefined;
  const controlPromise = new Promise<never>((_, reject) => {
    timer = setTimeout(() => {
      timedOut = true;
      controller.abort("timeout");
      reject(new WorkflowStepTimeoutError(timeoutMs, { settled: false }));
    }, timeoutMs);
    controller.signal.addEventListener(
      "abort",
      () => {
        if (!timedOut) {
          reject(new WorkflowStepAbortError({ settled: false }));
        }
      },
      { once: true },
    );
  });

  const operationPromise = Promise.resolve().then(() => fn(controller.signal));
  const settledPromise = operationPromise.then(
    (value) => ({ settled: true as const, value }),
    (error) => ({ settled: true as const, error }),
  );

  try {
    return await Promise.race([operationPromise, controlPromise]);
  } catch (error) {
    if (!timedOut && !parentAborted) {
      throw error;
    }
    const grace = Math.max(0, cancellationGraceMs);
    let graceTimer: ReturnType<typeof setTimeout> | undefined;
    const settlement = await Promise.race([
      settledPromise,
      new Promise<{ settled: false }>((resolve) => {
        graceTimer = setTimeout(() => resolve({ settled: false }), grace);
      }),
    ]);
    if (graceTimer !== undefined) {
      clearTimeout(graceTimer);
    }
    if (timedOut) {
      throw new WorkflowStepTimeoutError(timeoutMs, settlement);
    }
    throw new WorkflowStepAbortError(settlement);
  } finally {
    if (timer !== undefined) {
      clearTimeout(timer);
    }
    parentSignal?.removeEventListener("abort", onParentAbort);
  }
}
