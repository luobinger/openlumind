/**
 * Workflow 步骤写入范围预检。
 *
 * `writeScope` 只有在映射为 `task_run_capture` 时才会进入 Rust 沙箱并获得真实约束。
 * 浏览器、委派等非命令步骤若声明 writeScope/writeTargets，不能在审批界面伪装成
 * 已受限后静默执行，因此必须在任何步骤启动前拒绝。
 *
 * 同时按 Rust 语义区分：
 * - `writeScopeExplicit=false`：未声明，整工作区可写；
 * - `writeScopeExplicit=true` 且空数组：显式零可写目录。
 */

import {
  normalizeSafeScopePath,
  type WorkflowDefinition,
  type WorkflowStepSpec,
} from "../features/workflow/workflowParser";
import type { WorkflowStepExecutor } from "../features/workflow/workflowRunner";

export type WorkflowPreflightResult =
  | { readonly allowed: true }
  | { readonly allowed: false; readonly code: string; readonly message: string };

const READ_ONLY_NON_COMMAND_KINDS = new Set([
  "report",
  "read",
  "read_file",
  "file_read",
  "probe",
  "machine",
]);

function failure(code: string, message: string): WorkflowPreflightResult {
  return { allowed: false, code, message };
}

function targetWithinScope(
  target: string,
  scope: readonly string[],
): boolean {
  const normalizedTarget = normalizeSafeScopePath(target);
  return scope.some((entry) => {
    const normalizedScope = normalizeSafeScopePath(entry);
    return (
      normalizedTarget === normalizedScope ||
      normalizedTarget.startsWith(`${normalizedScope}/`)
    );
  });
}

function mappedStepKind(
  step: WorkflowStepSpec,
): { readonly command: boolean; readonly mayWriteWorkspace: boolean } {
  const kind = step.kind.trim().toLowerCase();
  if (kind === "run") {
    return { command: true, mayWriteWorkspace: true };
  }
  if (kind === "check") {
    if (step.command?.trim()) {
      return { command: true, mayWriteWorkspace: true };
    }
    const expr = step.expr?.trim() ?? "";
    if (
      expr.startsWith("browser:") ||
      expr.startsWith("machine:") ||
      /^https?:\/\//i.test(expr)
    ) {
      return { command: false, mayWriteWorkspace: true };
    }
    return { command: Boolean(expr), mayWriteWorkspace: Boolean(expr) };
  }
  if (kind === "delegate" || kind === "subagent") {
    return {
      command: false,
      mayWriteWorkspace: step.writable || step.writeTargets.length > 0,
    };
  }
  if (
    kind === "browser" ||
    kind === "browser_navigate" ||
    kind === "browser_eval" ||
    kind === "browser_check"
  ) {
    return { command: false, mayWriteWorkspace: true };
  }
  if (READ_ONLY_NON_COMMAND_KINDS.has(kind)) {
    return { command: false, mayWriteWorkspace: false };
  }
  return { command: false, mayWriteWorkspace: true };
}

function validateTargets(step: WorkflowStepSpec): WorkflowPreflightResult {
  if (step.writeTargets.length === 0) return { allowed: true };

  for (const target of step.writeTargets) {
    try {
      const normalizedTarget = normalizeSafeScopePath(target);
      if (step.writeScopeExplicit) {
        if (step.writeScope.length === 0) {
          return failure(
            "WRITE_SCOPE_EMPTY_WITH_TARGETS",
            `步骤「${step.id}」声明了显式空 writeScope，不能同时写入目标「${target}」。`,
          );
        }
        if (!targetWithinScope(normalizedTarget, step.writeScope)) {
          return failure(
            "WRITE_TARGET_OUTSIDE_SCOPE",
            `步骤「${step.id}」写入目标「${target}」不在 writeScope [${step.writeScope.join(", ")}] 内。`,
          );
        }
      }
    } catch (error) {
      return failure(
        "INVALID_WRITE_TARGET",
        `步骤「${step.id}」写入目标「${target}」非法：${
          error instanceof Error ? error.message : String(error)
        }`,
      );
    }
  }
  return { allowed: true };
}

export function validateWorkflowStepPreflight(
  step: WorkflowStepSpec,
): WorkflowPreflightResult {
  const targetCheck = validateTargets(step);
  if (!targetCheck.allowed) return targetCheck;

  const mapped = mappedStepKind(step);
  if (mapped.command) return { allowed: true };

  if (step.writeTargets.length > 0) {
    return failure(
      "UNSUPPORTED_WRITE_TARGETS",
      `步骤「${step.id}」(kind=${step.kind}) 不是命令步骤，writeTargets 没有可执行的真实约束；未执行。`,
    );
  }

  // 只读步骤不会写入工作区，继承的全局 writeScope 不需要额外约束，也不应误拒。
  if (!mapped.mayWriteWorkspace) return { allowed: true };

  if (step.writeScopeExplicit) {
    return failure(
      "UNSUPPORTED_WRITE_SCOPE",
      `步骤「${step.id}」(kind=${step.kind}) 不是命令步骤，声明的 writeScope 无法由沙箱执行；未执行。`,
    );
  }
  return { allowed: true };
}

export function validateWorkflowDefinitionPreflight(
  definition: WorkflowDefinition,
): WorkflowPreflightResult {
  for (const step of definition.steps) {
    const checked = validateWorkflowStepPreflight(step);
    if (!checked.allowed) return checked;
    const mapped = mappedStepKind(step);
    if (
      !mapped.command &&
      !mapped.mayWriteWorkspace &&
      step.writeScopeExplicit &&
      (!definition.writeScopeExplicit ||
        step.writeScope.length !== definition.writeScope.length ||
        step.writeScope.some(
          (entry, index) => entry !== definition.writeScope[index],
        ))
    ) {
      return failure(
        "UNSUPPORTED_WRITE_SCOPE",
        `步骤「${step.id}」(kind=${step.kind}) 声明了独立 writeScope，但非命令步骤无法由沙箱执行该约束；未执行。`,
      );
    }
  }
  return { allowed: true };
}

export class WorkflowStepPreflightError extends Error {
  readonly code: string;

  constructor(code: string, message: string) {
    super(message);
    this.name = "WorkflowStepPreflightError";
    this.code = code;
  }
}

export function assertWorkflowStepPreflight(step: WorkflowStepSpec): void {
  const checked = validateWorkflowStepPreflight(step);
  if (!checked.allowed) {
    throw new WorkflowStepPreflightError(checked.code, checked.message);
  }
}

export function assertWorkflowDefinitionPreflight(
  definition: WorkflowDefinition,
): void {
  const checked = validateWorkflowDefinitionPreflight(definition);
  if (!checked.allowed) {
    throw new WorkflowStepPreflightError(checked.code, checked.message);
  }
}

/**
 * 包装真实执行器，确保即使调用方只直接调用 executeStep 也先做范围预检。
 */
export function withWorkflowStepPreflight(
  executor: WorkflowStepExecutor,
): WorkflowStepExecutor {
  const wrapped: WorkflowStepExecutor = async (ctx) => {
    assertWorkflowStepPreflight(ctx.step);
    return executor(ctx);
  };
  if (executor.validateRun) {
    wrapped.validateRun = () => executor.validateRun?.();
  }
  wrapped.validateStep = (step) => {
    assertWorkflowStepPreflight(step);
    executor.validateStep?.(step);
  };
  if (executor.describeStep) {
    wrapped.describeStep = (step) => {
      assertWorkflowStepPreflight(step);
      return executor.describeStep!(step);
    };
  }
  return wrapped;
}

/**
 * `workflowRunner` 会把空 writeScope 当成零写目录来校验 writeTargets；但
 * `writeScopeExplicit=false` 在 Rust 语义下是“未声明，整工作区可写”。这里只对
 * runner 预检剥离这些目标，真实执行时再恢复原步骤，并由上方预检完成路径安全检查。
 */
export function prepareWorkflowExecution(
  definition: WorkflowDefinition,
  executor: WorkflowStepExecutor,
): {
  readonly definition: WorkflowDefinition;
  readonly executor: WorkflowStepExecutor;
} {
  assertWorkflowDefinitionPreflight(definition);
  const originals = new Map(definition.steps.map((step) => [step.id, step]));
  const requiresWholeWorkspaceBridge = definition.steps.some(
    (step) => !step.writeScopeExplicit && step.writeTargets.length > 0,
  );
  const runnerDefinition = requiresWholeWorkspaceBridge
    ? {
        ...definition,
        steps: definition.steps.map((step) =>
          !step.writeScopeExplicit && step.writeTargets.length > 0
            ? { ...step, writeTargets: [] as readonly string[] }
            : step,
        ),
      }
    : definition;

  const wrapped: WorkflowStepExecutor = async (ctx) => {
    const original = originals.get(ctx.step.id) ?? ctx.step;
    assertWorkflowStepPreflight(original);
    return executor({
      ...ctx,
      step: original,
      assertWriteAllowed: (targetPath) => {
        if (!original.writeScopeExplicit) {
          return normalizeSafeScopePath(targetPath);
        }
        return ctx.assertWriteAllowed(targetPath);
      },
    });
  };
  if (executor.validateRun) {
    wrapped.validateRun = () => executor.validateRun?.();
  }
  wrapped.validateStep = (step) => {
    const original = originals.get(step.id) ?? step;
    assertWorkflowStepPreflight(original);
    executor.validateStep?.(original);
  };
  if (executor.describeStep) {
    wrapped.describeStep = (step) => {
      const original = originals.get(step.id) ?? step;
      assertWorkflowStepPreflight(original);
      return executor.describeStep!(original);
    };
  }
  return { definition: runnerDefinition, executor: wrapped };
}
