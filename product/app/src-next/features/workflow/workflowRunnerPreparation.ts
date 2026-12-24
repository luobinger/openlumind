/**
 * Workflow 运行前检查：静态预检、副作用描述与 durable journal 恢复。
 * 所有失败都在真实工具分发前返回明确 receipt，禁止跳过持久化或自动重放未决动作。
 */

import {
  WorkflowValidationError,
  type WorkflowDefinition,
  type WorkflowStepSpec,
} from "./workflowParser";
import {
  isWorkflowJournalError,
  type WorkflowJournalCandidate,
  type WorkflowJournalPendingAction,
} from "./workflowJournal";
import {
  WriteScopeViolationError,
  validateWritePathWithinScope,
} from "./workflowRunnerRuntime";
import {
  extractOutcomeMetadata,
  needsJournal,
  operationIdFor,
  resolveStepDescriptor,
  type WorkflowStepReceiptFields,
} from "./workflowRunnerSupport";
import type {
  WorkflowRunResult,
  WorkflowRunnerDeps,
  WorkflowStepExecutionDescriptor,
  WorkflowStepReceipt,
} from "./workflowRunnerTypes";

export interface PrepareWorkflowExecutionArgs {
  readonly definition: WorkflowDefinition;
  readonly deps: WorkflowRunnerDeps;
  readonly runId: string;
  readonly publish: (
    step: WorkflowStepSpec,
    fields: WorkflowStepReceiptFields,
  ) => WorkflowStepReceipt;
  readonly finalize: (
    pendingJournalActions?: readonly WorkflowJournalPendingAction[],
  ) => WorkflowRunResult;
}

export type WorkflowPreparationResult =
  | WorkflowRunResult
  | {
      readonly descriptors: ReadonlyMap<string, WorkflowStepExecutionDescriptor>;
    };

export async function prepareWorkflowExecution(
  args: PrepareWorkflowExecutionArgs,
): Promise<WorkflowPreparationResult> {
  const { definition, deps, runId, publish, finalize } = args;
  const blockBeforeExecution = (
    step: WorkflowStepSpec,
    options: {
      readonly code: string;
      readonly originalCode?: string;
      readonly message: string;
      readonly pendingJournalActions?: readonly WorkflowJournalPendingAction[];
    },
  ): WorkflowRunResult => {
    publish(step, {
      status: "blocked",
      attempted: false,
      attempts: 0,
      durationMs: 0,
      blocked: true,
      code: options.code,
      originalCode: options.originalCode ?? options.code,
      error: options.message,
      mutatedPaths: [],
    });
    for (const other of definition.steps) {
      if (other.id === step.id) continue;
      publish(other, {
        status: "skipped",
        attempted: false,
        attempts: 0,
        durationMs: 0,
        error: "运行前检查失败，未执行任何步骤",
        mutatedPaths: [],
      });
    }
    return finalize(options.pendingJournalActions);
  };

  let preflightFailure: WorkflowStepSpec | undefined;
  try {
    deps.executeStep.validateRun?.();
  } catch (err) {
    const meta = extractOutcomeMetadata(err);
    const code =
      meta.originalCode ??
      meta.code ??
      (err instanceof WorkflowValidationError
        ? err.code
        : "WORKFLOW_RUN_PREFLIGHT_FAILED");
    preflightFailure = definition.steps[0]!;
    publish(preflightFailure, {
      status: "blocked",
      attempted: false,
      attempts: 0,
      durationMs: 0,
      blocked: true,
      ...(meta.denied ? { denied: true } : {}),
      code,
      originalCode: code,
      error: meta.message ?? (err instanceof Error ? err.message : String(err)),
      mutatedPaths: [],
    });
    for (const step of definition.steps.slice(1)) {
      publish(step, {
        status: "skipped",
        attempted: false,
        attempts: 0,
        durationMs: 0,
        error: "运行预检失败，未执行任何步骤",
        mutatedPaths: [],
      });
    }
  }

  preflightFailure ??= definition.steps.find((step) => {
    try {
      for (const target of step.writeTargets) {
        validateWritePathWithinScope(target, step.writeScope);
      }
      deps.executeStep.validateStep?.(step);
      return false;
    } catch (err) {
      const meta = extractOutcomeMetadata(err);
      const code =
        meta.originalCode ??
        meta.code ??
        (err instanceof WriteScopeViolationError
          ? err.code
          : err instanceof WorkflowValidationError
            ? err.code
            : "WORKFLOW_STEP_PREFLIGHT_FAILED");
      publish(step, {
        status: "blocked",
        attempted: false,
        attempts: 0,
        durationMs: 0,
        blocked: true,
        ...(meta.denied ? { denied: true } : {}),
        code,
        originalCode: code,
        error: meta.message ?? (err instanceof Error ? err.message : String(err)),
        mutatedPaths: [],
      });
      return true;
    }
  });

  if (preflightFailure) {
    for (const step of definition.steps) {
      if (step.id === preflightFailure.id) continue;
      publish(step, {
        status: "skipped",
        attempted: false,
        attempts: 0,
        durationMs: 0,
        error: "预检失败，未执行任何步骤",
        mutatedPaths: [],
      });
    }
    return finalize();
  }

  let descriptors: ReadonlyMap<string, WorkflowStepExecutionDescriptor>;
  try {
    descriptors = new Map(
      definition.steps.map((step) => [
        step.id,
        resolveStepDescriptor(step, deps.executeStep),
      ]),
    );
  } catch (err) {
    const meta = extractOutcomeMetadata(err);
    const code = meta.originalCode ?? meta.code ?? "INVALID_STEP_DESCRIPTOR";
    return blockBeforeExecution(definition.steps[0]!, {
      code,
      message: meta.message ?? (err instanceof Error ? err.message : String(err)),
    });
  }

  const firstSideEffect =
    definition.steps.find((step) => needsJournal(descriptors.get(step.id)!)) ??
    definition.steps[0]!;
  const hasSideEffects = definition.steps.some((step) =>
    needsJournal(descriptors.get(step.id)!),
  );
  if (hasSideEffects && !deps.journal) {
    return blockBeforeExecution(firstSideEffect, {
      code: "WORKFLOW_JOURNAL_UNAVAILABLE",
      message:
        `步骤「${firstSideEffect.id}」属于副作用步骤，但当前宿主未注入 Workflow journal 端口；` +
        "无法在分发前持久化 intent，已拒绝执行。",
    });
  }

  if (deps.journal) {
    const candidates: WorkflowJournalCandidate[] = [];
    for (const step of definition.steps) {
      const descriptor = descriptors.get(step.id)!;
      if (!needsJournal(descriptor)) continue;
      for (let attempt = 1; attempt <= step.retries + 1; attempt += 1) {
        candidates.push({
          runId,
          stepId: step.id,
          attempt,
          operationId: operationIdFor(runId, step.id, attempt),
          effect: descriptor.effect,
        });
      }
    }
    let pending: readonly WorkflowJournalPendingAction[] = [];
    try {
      pending = await deps.journal.recoverPending({ runId, candidates });
    } catch (err) {
      const code = isWorkflowJournalError(err)
        ? err.code
        : "WORKFLOW_JOURNAL_RECOVERY_FAILED";
      const message = err instanceof Error ? err.message : String(err);
      return blockBeforeExecution(firstSideEffect, {
        code,
        message: `${message}；未分发任何步骤。`,
      });
    }

    if (pending.length > 0) {
      const byOperationId = new Map(
        definition.steps.flatMap((step) =>
          Array.from({ length: step.retries + 1 }, (_, index) => {
            const attempt = index + 1;
            return [
              operationIdFor(runId, step.id, attempt),
              { step, attempt },
            ] as const;
          }),
        ),
      );
      const byStep = new Map(
        definition.steps.map((step) => [step.id, step] as const),
      );
      const matched = pending.map((action) => {
        const hit =
          byOperationId.get(action.operationId) ??
          (() => {
            const step = byStep.get(action.stepId);
            return step
              ? { step, attempt: Math.max(1, action.attempt) }
              : undefined;
          })();
        return { action, hit };
      });
      const unmatched = matched.find((item) => !item.hit);
      if (unmatched) {
        const originRun = unmatched.action.journalRunId
          ? `，原运行标识：${unmatched.action.journalRunId}`
          : "";
        return blockBeforeExecution(firstSideEffect, {
          code: "WORKFLOW_JOURNAL_PENDING_CONFLICT",
          message:
            `持久化日志存在无法映射到本次定义的未决步骤「${unmatched.action.journalStepId ?? unmatched.action.stepId}」` +
            `（state=${unmatched.action.state}${originRun}）；禁止自动重放，请前往「工作流核查」确认。`,
          pendingJournalActions: pending,
        });
      }
      const pendingStepIds = new Set<string>();
      for (const { action, hit } of matched) {
        const step = hit!.step;
        pendingStepIds.add(step.id);
        const descriptor = descriptors.get(step.id)!;
        publish(step, {
          status: "failed",
          attempted: true,
          attempts: hit!.attempt,
          durationMs: 0,
          operationId: action.operationId,
          toolName: descriptor.toolName,
          code: "RESULT_UNKNOWN",
          originalCode: "RECOVERED_INTENT",
          denied: false,
          blocked: false,
          cancelled: false,
          resultUnknown: true,
          recheckRequired: true,
          mutated: null,
          mutatedPaths: [],
          fileSummary: "上次运行留下未决副作用动作，实际文件变更尚未确认。",
          error:
            `恢复发现步骤「${step.id}」存在未决副作用（effect=${action.effect}, state=${action.state}）；` +
            "禁止自动重放，请先核查实际变更后再继续（RESULT_UNKNOWN）。",
        });
      }
      for (const step of definition.steps) {
        if (pendingStepIds.has(step.id)) continue;
        publish(step, {
          status: "skipped",
          attempted: false,
          attempts: 0,
          durationMs: 0,
          error: "存在未决步骤，禁止自动重放后续步骤",
          mutatedPaths: [],
        });
      }
      return finalize(pending);
    }
  }
  return { descriptors };
}
