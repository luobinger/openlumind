/**
 * 声明式 Workflow 执行引擎（纯 TS，脱离 React）。
 * 拓扑调度、强制 `worktree` 写范围白名单校验、`AbortSignal` 取消、超时与重试统计。
 * 依赖边界：零外部重依赖，不依赖 React 或其他 `features/*`。
 */

import {
  evaluateWhenCondition,
  type WorkflowDefinition,
  type WorkflowStepSpec,
} from "./workflowParser";
import {
  isWorkflowJournalError,
  type WorkflowJournalPendingAction,
} from "./workflowJournal";
import {
  extractWorkflowMutationEvidence,
  mergeWorkflowMutationEvidence,
  summarizeWorkflowMutation,
} from "./workflowReceiptEvidence";
import {
  WriteScopeViolationError,
  WorkflowStepAbortError,
  WorkflowStepTimeoutError,
  createWorkflowRunId,
  runWithTimeoutAndAbort,
  validateWritePathWithinScope,
} from "./workflowRunnerRuntime";
import { prepareWorkflowExecution } from "./workflowRunnerPreparation";
import {
  buildWorkflowRunResult,
  createStepReceipt,
  extractOutcomeMetadata,
  journalReceiptFor,
  needsJournal,
  operationIdFor,
  uniquePaths,
  type WorkflowStepReceiptFields,
} from "./workflowRunnerSupport";
import type {
  WorkflowRunResult,
  WorkflowRunnerDeps,
  WorkflowStepExecutionDescriptor,
  WorkflowStepReceipt,
  WorkflowStepStatus,
} from "./workflowRunnerTypes";

export {
  WriteScopeViolationError,
  createWorkflowRunId,
  validateWritePathWithinScope,
} from "./workflowRunnerRuntime";
export type {
  WorkflowRunnerDeps,
  WorkflowRunResult,
  WorkflowStepExecContext,
  WorkflowStepExecutionDescriptor,
  WorkflowStepExecutor,
  WorkflowStepReceipt,
  WorkflowStepStatus,
} from "./workflowRunnerTypes";

export async function runWorkflowDefinition(
  definition: WorkflowDefinition,
  deps: WorkflowRunnerDeps,
): Promise<WorkflowRunResult> {
  const startedAt = Date.now();
  const runId = deps.runId?.trim() || createWorkflowRunId();
  const parentOperationId = deps.parentOperationId?.trim() || undefined;
  const fixedRunContext = deps.runContext;
  const maxParallel = Math.max(1, Math.min(8, deps.maxParallel ?? 4));
  const cancellationGraceMs =
    typeof deps.cancellationGraceMs === "number" &&
    Number.isFinite(deps.cancellationGraceMs)
      ? Math.max(0, Math.min(60_000, deps.cancellationGraceMs))
      : 5_000;
  const receiptMap = new Map<string, WorkflowStepReceipt>();
  const resultsById: Record<string, unknown> = {};
  const sharedContext: Record<string, unknown> = { ...(deps.context ?? {}) };

  const publish = (
    step: WorkflowStepSpec,
    fields: WorkflowStepReceiptFields,
  ): WorkflowStepReceipt => {
    const receipt = createStepReceipt(
      runId,
      parentOperationId,
      step,
      fields,
    );
    receiptMap.set(step.id, receipt);
    deps.onStepUpdate?.(receipt);
    return receipt;
  };

  for (const step of definition.steps) {
    receiptMap.set(
      step.id,
      createStepReceipt(runId, parentOperationId, step, {
        attempted: false,
        status: "pending",
        attempts: 0,
        durationMs: 0,
        mutatedPaths: [],
      }),
    );
  }

  const finalize = (
    pendingJournalActions?: readonly WorkflowJournalPendingAction[],
  ) =>
    buildWorkflowRunResult({
      definition,
      runId,
      parentOperationId,
      startedAt,
      receiptMap,
      resultsById,
      signalAborted: deps.signal?.aborted === true,
      pendingJournalActions,
    });

  const preparation = await prepareWorkflowExecution({
    definition,
    deps,
    runId,
    publish,
    finalize,
  });
  if (!("descriptors" in preparation)) {
    return preparation;
  }
  const descriptors = preparation.descriptors;


  let fatalAbort = false;
  const completed = new Set<string>();
  const inFlight = new Set<string>();

  async function executeSingleStep(step: WorkflowStepSpec): Promise<void> {
    const stepStart = Date.now();
    const descriptor = descriptors.get(step.id)!;
    const journalRequired = needsJournal(descriptor);
    let everAttempted = false;

    if (deps.signal?.aborted) {
      publish(step, {
        status: "cancelled",
        attempted: false,
        attempts: 0,
        durationMs: 0,
        cancelled: true,
        code: "WORKFLOW_STEP_CANCELLED",
        originalCode: "WORKFLOW_STEP_CANCELLED",
        error: "已取消",
        mutatedPaths: [],
      });
      return;
    }

    for (const depId of step.needs) {
      const dep = receiptMap.get(depId);
      if (
        !dep ||
        dep.status === "failed" ||
        dep.status === "blocked" ||
        dep.status === "cancelled"
      ) {
        publish(step, {
          status: "skipped",
          attempted: false,
          attempts: 0,
          durationMs: 0,
          error: `前置步骤「${depId}」未成功 (${dep?.status ?? "unknown"})`,
          mutatedPaths: [],
        });
        return;
      }
    }
    if (
      step.when &&
      !evaluateWhenCondition(step.when, {
        ...sharedContext,
        steps: resultsById,
      })
    ) {
      publish(step, {
        status: "skipped",
        attempted: false,
        attempts: 0,
        durationMs: 0,
        mutatedPaths: [],
      });
      return;
    }

    if (step.writeTargets.length > 0) {
      try {
        for (const target of step.writeTargets) {
          validateWritePathWithinScope(target, step.writeScope);
        }
      } catch (err) {
        const message = err instanceof Error ? err.message : String(err);
        publish(step, {
          status: "blocked",
          attempted: false,
          attempts: 0,
          durationMs: Date.now() - stepStart,
          blocked: true,
          code:
            err instanceof WriteScopeViolationError
              ? err.code
              : "WRITE_SCOPE_VIOLATION",
          originalCode:
            err instanceof WriteScopeViolationError
              ? err.code
              : "WRITE_SCOPE_VIOLATION",
          error: message,
          mutatedPaths: [],
        });
        if (!step.continueOnError) fatalAbort = true;
        return;
      }
    }

    const assertWriteAllowed = (targetPath: string): string => {
      // 允许写入的路径不能当成实际变更证据。
      return validateWritePathWithinScope(targetPath, step.writeScope);
    };

    const persistTerminalReceipt = async (
      operationId: string,
      receipt: WorkflowStepReceipt,
      journaled: boolean,
    ): Promise<WorkflowStepReceipt> => {
      if (!journaled || !deps.journal) return receipt;
      try {
        await deps.journal.recordReceipt(
          journalReceiptFor(descriptor, operationId, receipt),
        );
        return receipt;
      } catch (err) {
        const journalCode = isWorkflowJournalError(err)
          ? err.code
          : "WORKFLOW_JOURNAL_RECEIPT_FAILED";
        const message = err instanceof Error ? err.message : String(err);
        return {
          ...receipt,
          status: "failed",
          denied: false,
          blocked: false,
          cancelled: false,
          resultUnknown: true,
          recheckRequired: true,
          code: "RESULT_UNKNOWN",
          originalCode:
            receipt.originalCode ?? receipt.code ?? journalCode,
          error:
            `${receipt.error ?? "步骤已返回"}；终态 receipt 持久化失败` +
            `（${journalCode}：${message}），结果未知（RESULT_UNKNOWN）。`,
          mutated:
            receipt.mutated === true || receipt.mutated === false
              ? receipt.mutated
              : receipt.attempted
                ? null
                : false,
        };
      }
    };

    const maxAttempts = step.retries + 1;
    let attempts = 0;
    let lastReceipt: WorkflowStepReceipt | undefined;

    for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
      attempts = attempt;
      const operationId = operationIdFor(runId, step.id, attempt);
      let attemptAttempted = false;
      let attemptActive = true;
      let journaled = false;

      const reconcileAttempted = (
        terminal: unknown,
        assumeAttemptedWhenMissing = false,
      ) => {
        const meta = extractOutcomeMetadata(terminal);
        if (meta.attempted !== undefined) {
          attemptAttempted = meta.attempted;
          // 可信工具回执显式声明“未启动”（例如沙箱 spawn 前拒绝）时，
          // 允许撤销 onDispatchStart 的乐观记账；缺省 attempted 的异常仍保守保留。
          everAttempted = meta.attempted;
          return;
        }
        if (assumeAttemptedWhenMissing || attemptAttempted) {
          attemptAttempted = true;
          everAttempted = true;
        }
      };
      const markAttempted = () => {
        if (!attemptActive || attemptAttempted) return;
        attemptAttempted = true;
        everAttempted = true;
        publish(step, {
          operationId,
          toolName: descriptor.toolName,
          status: "running",
          attempted: true,
          attempts,
          durationMs: Date.now() - stepStart,
          mutatedPaths: [],
        });
      };

      if (journalRequired) {
        if (!deps.journal) {
          lastReceipt = publish(step, {
            operationId,
            toolName: descriptor.toolName,
            status: "blocked",
            attempted: false,
            attempts,
            durationMs: Date.now() - stepStart,
            blocked: true,
            code: "WORKFLOW_JOURNAL_UNAVAILABLE",
            originalCode: "WORKFLOW_JOURNAL_UNAVAILABLE",
            error:
              `步骤「${step.id}」缺少持久化 journal 端口，未进入真实分发。`,
            mutatedPaths: [],
          });
          fatalAbort = true;
          return;
        }
        try {
          await deps.journal.recordIntent({
            stepNumber: definition.steps.indexOf(step) + 1,
            runId,
            stepId: step.id,
            attempt,
            operationId,
            effect: descriptor.effect,
            toolName: descriptor.toolName,
            targets: descriptor.targets,
          });
          journaled = true;
        } catch (err) {
          const code = isWorkflowJournalError(err)
            ? err.code
            : "WORKFLOW_JOURNAL_INTENT_FAILED";
          const message = err instanceof Error ? err.message : String(err);
          lastReceipt = publish(step, {
            operationId,
            toolName: descriptor.toolName,
            status: "blocked",
            attempted: false,
            attempts,
            durationMs: Date.now() - stepStart,
            blocked: true,
            code,
            originalCode: code,
            error: `${message}；intent 未持久化，禁止真实分发。`,
            mutatedPaths: [],
          });
          fatalAbort = true;
          return;
        }
      }

      publish(step, {
        operationId,
        toolName: descriptor.toolName,
        status: "running",
        attempted: everAttempted,
        attempts,
        durationMs: Date.now() - stepStart,
        mutatedPaths: [],
      });

      try {
        const output = await runWithTimeoutAndAbort(
          (stepSignal) =>
            deps.executeStep({
              step,
              signal: stepSignal,
              results: { ...resultsById },
              runId,
              ...(parentOperationId ? { parentOperationId } : {}),
              attempt,
              operationId,
              assertWriteAllowed,
              markAttempted,
              runContext: fixedRunContext,
            }),
          step.timeoutMs,
          deps.signal,
          cancellationGraceMs,
        );
        attemptActive = false;
        reconcileAttempted(output, true);
        const meta = extractOutcomeMetadata(output);
        const evidence = mergeWorkflowMutationEvidence(
          extractWorkflowMutationEvidence(output),
          {
            ...(meta.mutated !== undefined ? { mutated: meta.mutated } : {}),
            ...(meta.changedFiles !== undefined
              ? { changedFiles: meta.changedFiles }
              : {}),
            ...(meta.mutatedPaths?.length
              ? { mutatedPaths: meta.mutatedPaths }
              : {}),
            ...(meta.fileSummary ? { fileSummary: meta.fileSummary } : {}),
          },
        );
        const receiptPaths = uniquePaths(evidence.mutatedPaths);
        const hasWriteSummary =
          Boolean(evidence.fileSummary) ||
          (evidence.mutatedPaths?.length ?? 0) > 0 ||
          evidence.changedFiles !== undefined;
        const writeRecheck =
          descriptor.mutationExpected &&
          everAttempted &&
          evidence.mutated !== false &&
          !hasWriteSummary;
        const unknown =
          meta.resultUnknown === true ||
          meta.recheckRequired === true ||
          writeRecheck;
        const fileSummary =
          evidence.fileSummary ??
          summarizeWorkflowMutation({
            ...(evidence.mutated !== undefined
              ? { mutated: evidence.mutated }
              : {}),
            ...(evidence.changedFiles !== undefined
              ? { changedFiles: evidence.changedFiles }
              : {}),
            ...(receiptPaths.length > 0
              ? { mutatedPaths: receiptPaths }
              : {}),
          });
        const exitCode = meta.exitCode ?? null;
        const toolOperationId = meta.toolOperationId;
        let receipt = createStepReceipt(runId, parentOperationId, step, {
          operationId,
          ...(toolOperationId ? { toolOperationId } : {}),
          toolName: meta.toolName ?? descriptor.toolName,
          status: unknown ? "failed" : "done",
          attempted: everAttempted,
          attempts,
          durationMs: Date.now() - stepStart,
          exitCode,
          output,
          ...(unknown
            ? {
                code: "RESULT_UNKNOWN",
                originalCode:
                  meta.originalCode ??
                  (writeRecheck ? "WRITE_RESULT_UNVERIFIED" : "RECHECK_REQUIRED"),
                resultUnknown: true,
                recheckRequired: true,
                error:
                  `步骤「${step.id}」已返回，但终态不足以确认副作用是否完整发生` +
                  "（RESULT_UNKNOWN），已停止后续步骤。",
              }
            : {}),
          ...(evidence.mutated !== undefined
            ? { mutated: evidence.mutated }
            : {}),
          ...(evidence.changedFiles !== undefined
            ? { changedFiles: evidence.changedFiles }
            : {}),
          mutatedPaths: receiptPaths,
          ...(fileSummary ? { fileSummary } : {}),
        });
        receipt = await persistTerminalReceipt(operationId, receipt, journaled);
        lastReceipt = publish(step, {
          operationId: receipt.operationId,
          ...(receipt.toolOperationId
            ? { toolOperationId: receipt.toolOperationId }
            : {}),
          ...(receipt.toolName ? { toolName: receipt.toolName } : {}),
          status: receipt.status,
          attempted: receipt.attempted,
          attempts: receipt.attempts,
          durationMs: receipt.durationMs,
          exitCode: receipt.exitCode,
          output: receipt.output,
          ...(receipt.error ? { error: receipt.error } : {}),
          ...(receipt.code ? { code: receipt.code } : {}),
          ...(receipt.originalCode
            ? { originalCode: receipt.originalCode }
            : {}),
          ...(receipt.denied ? { denied: true } : {}),
          ...(receipt.blocked ? { blocked: true } : {}),
          ...(receipt.cancelled ? { cancelled: true } : {}),
          ...(receipt.resultUnknown ? { resultUnknown: true } : {}),
          ...(receipt.recheckRequired ? { recheckRequired: true } : {}),
          ...(receipt.mutated !== undefined
            ? { mutated: receipt.mutated }
            : {}),
          ...(receipt.changedFiles !== undefined
            ? { changedFiles: receipt.changedFiles }
            : {}),
          mutatedPaths: receipt.mutatedPaths,
          ...(receipt.fileSummary ? { fileSummary: receipt.fileSummary } : {}),
        });
        if (receipt.resultUnknown || receipt.recheckRequired) fatalAbort = true;
        return;
      } catch (err) {
        attemptActive = false;
        reconcileAttempted(err);

        if (err instanceof WorkflowStepTimeoutError) {
          const terminalOutcome =
            err.outcome ??
            (err.operationError && typeof err.operationError === "object"
              ? err.operationError
              : undefined);
          reconcileAttempted(terminalOutcome);
          const meta = extractOutcomeMetadata(terminalOutcome ?? err);
          const attempted = everAttempted;
          const evidence = mergeWorkflowMutationEvidence(
            meta.mutated !== undefined ||
              meta.changedFiles !== undefined ||
              meta.mutatedPaths?.length ||
              meta.fileSummary
              ? {
                  ...(meta.mutated !== undefined
                    ? { mutated: meta.mutated }
                    : {}),
                  ...(meta.changedFiles !== undefined
                    ? { changedFiles: meta.changedFiles }
                    : {}),
                  ...(meta.mutatedPaths?.length
                    ? { mutatedPaths: meta.mutatedPaths }
                    : {}),
                  ...(meta.fileSummary
                    ? { fileSummary: meta.fileSummary }
                    : {}),
                }
              : {},
            extractWorkflowMutationEvidence(terminalOutcome),
          );
          const receiptPaths = uniquePaths(evidence.mutatedPaths);
          const unknown =
            attempted ||
            meta.resultUnknown === true ||
            meta.recheckRequired === true;
          const originalCode =
            meta.originalCode ?? meta.code ?? "WORKFLOW_STEP_TIMEOUT";
          let receipt = createStepReceipt(runId, parentOperationId, step, {
            operationId,
            ...(meta.toolOperationId
              ? { toolOperationId: meta.toolOperationId }
              : {}),
            toolName: meta.toolName ?? descriptor.toolName,
            status: "failed",
            attempted,
            attempts,
            durationMs: Date.now() - stepStart,
            ...(meta.exitCode !== undefined ? { exitCode: meta.exitCode } : {}),
            ...(terminalOutcome !== undefined ? { output: terminalOutcome } : {}),
            code: unknown ? "RESULT_UNKNOWN" : originalCode,
            originalCode,
            ...(unknown ? { resultUnknown: true, recheckRequired: true } : {}),
            ...(evidence.mutated !== undefined
              ? { mutated: evidence.mutated }
              : {}),
            ...(evidence.changedFiles !== undefined
              ? { changedFiles: evidence.changedFiles }
              : {}),
            mutatedPaths: receiptPaths,
            ...(evidence.fileSummary
              ? { fileSummary: evidence.fileSummary }
              : {}),
            error:
              `${err.message}；` +
              (unknown
                ? err.settled
                  ? "已发出取消请求并收到终态，但副作用仍需核查（RESULT_UNKNOWN）。"
                  : "取消回执在等待上限内未返回，结果未知（RESULT_UNKNOWN）。"
                : "尚未进入真实工具分发。"),
          });
          receipt = await persistTerminalReceipt(operationId, receipt, journaled);
          lastReceipt = publish(step, {
            operationId: receipt.operationId,
            ...(receipt.toolOperationId
              ? { toolOperationId: receipt.toolOperationId }
              : {}),
            ...(receipt.toolName ? { toolName: receipt.toolName } : {}),
            status: receipt.status,
            attempted: receipt.attempted,
            attempts: receipt.attempts,
            durationMs: receipt.durationMs,
            exitCode: receipt.exitCode,
            ...(receipt.output !== undefined ? { output: receipt.output } : {}),
            ...(receipt.error ? { error: receipt.error } : {}),
            ...(receipt.code ? { code: receipt.code } : {}),
            ...(receipt.originalCode
              ? { originalCode: receipt.originalCode }
              : {}),
            ...(receipt.resultUnknown ? { resultUnknown: true } : {}),
            ...(receipt.recheckRequired ? { recheckRequired: true } : {}),
            ...(receipt.mutated !== undefined
              ? { mutated: receipt.mutated }
              : {}),
            ...(receipt.changedFiles !== undefined
              ? { changedFiles: receipt.changedFiles }
              : {}),
            mutatedPaths: receipt.mutatedPaths,
            ...(receipt.fileSummary ? { fileSummary: receipt.fileSummary } : {}),
          });
          fatalAbort = true;
          return;
        }

        if (err instanceof WriteScopeViolationError) {
          const attempted = everAttempted;
          const unknown = attempted;
          const originalCode = err.code;
          let receipt = createStepReceipt(runId, parentOperationId, step, {
            operationId,
            toolName: descriptor.toolName,
            status: unknown ? "failed" : "blocked",
            attempted,
            attempts,
            durationMs: Date.now() - stepStart,
            ...(unknown
              ? { resultUnknown: true, recheckRequired: true }
              : { blocked: true }),
            code: unknown ? "RESULT_UNKNOWN" : originalCode,
            originalCode,
            error: err.message,
            mutatedPaths: [],
          });
          receipt = await persistTerminalReceipt(operationId, receipt, journaled);
          lastReceipt = publish(step, {
            operationId: receipt.operationId,
            toolName: receipt.toolName,
            status: receipt.status,
            attempted: receipt.attempted,
            attempts: receipt.attempts,
            durationMs: receipt.durationMs,
            ...(receipt.error ? { error: receipt.error } : {}),
            ...(receipt.code ? { code: receipt.code } : {}),
            ...(receipt.originalCode
              ? { originalCode: receipt.originalCode }
              : {}),
            ...(receipt.blocked ? { blocked: true } : {}),
            ...(receipt.resultUnknown ? { resultUnknown: true } : {}),
            ...(receipt.recheckRequired ? { recheckRequired: true } : {}),
            mutatedPaths: receipt.mutatedPaths,
          });
          if (unknown || !step.continueOnError) fatalAbort = true;
          return;
        }

        if (err instanceof WorkflowStepAbortError || deps.signal?.aborted) {
          const abortError =
            err instanceof WorkflowStepAbortError ? err : undefined;
          const terminalOutcome =
            abortError?.outcome ??
            (abortError?.operationError &&
            typeof abortError.operationError === "object"
              ? abortError.operationError
              : undefined);
          reconcileAttempted(terminalOutcome);
          const meta = extractOutcomeMetadata(terminalOutcome ?? err);
          const attempted = everAttempted;
          const evidence = mergeWorkflowMutationEvidence(
            extractWorkflowMutationEvidence(terminalOutcome),
            meta.mutated !== undefined ||
              meta.changedFiles !== undefined ||
              meta.mutatedPaths?.length ||
              meta.fileSummary
              ? {
                  ...(meta.mutated !== undefined
                    ? { mutated: meta.mutated }
                    : {}),
                  ...(meta.changedFiles !== undefined
                    ? { changedFiles: meta.changedFiles }
                    : {}),
                  ...(meta.mutatedPaths?.length
                    ? { mutatedPaths: meta.mutatedPaths }
                    : {}),
                  ...(meta.fileSummary
                    ? { fileSummary: meta.fileSummary }
                    : {}),
                }
              : {},
          );
          const receiptPaths = uniquePaths(evidence.mutatedPaths);
          const unknown =
            attempted ||
            meta.resultUnknown === true ||
            meta.recheckRequired === true;
          const originalCode =
            meta.originalCode ?? meta.code ?? "WORKFLOW_STEP_CANCELLED";
          let receipt = createStepReceipt(runId, parentOperationId, step, {
            operationId,
            ...(meta.toolOperationId
              ? { toolOperationId: meta.toolOperationId }
              : {}),
            toolName: meta.toolName ?? descriptor.toolName,
            status: "cancelled",
            attempted,
            attempts,
            durationMs: Date.now() - stepStart,
            cancelled: true,
            ...(terminalOutcome !== undefined ? { output: terminalOutcome } : {}),
            code: unknown ? "RESULT_UNKNOWN" : originalCode,
            originalCode,
            ...(unknown ? { resultUnknown: true, recheckRequired: true } : {}),
            ...(evidence.mutated !== undefined
              ? { mutated: evidence.mutated }
              : {}),
            ...(evidence.changedFiles !== undefined
              ? { changedFiles: evidence.changedFiles }
              : {}),
            mutatedPaths: receiptPaths,
            ...(evidence.fileSummary
              ? { fileSummary: evidence.fileSummary }
              : {}),
            error: unknown
              ? abortError?.settled === false
                ? "执行中已取消，取消回执未在等待上限内返回（RESULT_UNKNOWN）。"
                : "执行中已取消，已等待真实工具收敛，副作用仍需核查（RESULT_UNKNOWN）。"
              : "已取消",
          });
          receipt = await persistTerminalReceipt(operationId, receipt, journaled);
          lastReceipt = publish(step, {
            operationId: receipt.operationId,
            ...(receipt.toolOperationId
              ? { toolOperationId: receipt.toolOperationId }
              : {}),
            ...(receipt.toolName ? { toolName: receipt.toolName } : {}),
            status: receipt.status,
            attempted: receipt.attempted,
            attempts: receipt.attempts,
            durationMs: receipt.durationMs,
            ...(receipt.output !== undefined ? { output: receipt.output } : {}),
            ...(receipt.error ? { error: receipt.error } : {}),
            ...(receipt.code ? { code: receipt.code } : {}),
            ...(receipt.originalCode
              ? { originalCode: receipt.originalCode }
              : {}),
            ...(receipt.cancelled ? { cancelled: true } : {}),
            ...(receipt.resultUnknown ? { resultUnknown: true } : {}),
            ...(receipt.recheckRequired ? { recheckRequired: true } : {}),
            ...(receipt.mutated !== undefined
              ? { mutated: receipt.mutated }
              : {}),
            ...(receipt.changedFiles !== undefined
              ? { changedFiles: receipt.changedFiles }
              : {}),
            mutatedPaths: receipt.mutatedPaths,
            ...(receipt.fileSummary ? { fileSummary: receipt.fileSummary } : {}),
          });
          fatalAbort = true;
          return;
        }

        const meta = extractOutcomeMetadata(err);
        const attempted = everAttempted;
        const evidence = mergeWorkflowMutationEvidence(
          extractWorkflowMutationEvidence(err),
          meta.mutated !== undefined ||
            meta.changedFiles !== undefined ||
            meta.mutatedPaths?.length ||
            meta.fileSummary
            ? {
                ...(meta.mutated !== undefined
                  ? { mutated: meta.mutated }
                  : {}),
                ...(meta.changedFiles !== undefined
                  ? { changedFiles: meta.changedFiles }
                  : {}),
                ...(meta.mutatedPaths?.length
                  ? { mutatedPaths: meta.mutatedPaths }
                  : {}),
                ...(meta.fileSummary ? { fileSummary: meta.fileSummary } : {}),
              }
            : {},
        );
        const receiptPaths = uniquePaths(evidence.mutatedPaths);
        const hasWriteSummary =
          Boolean(evidence.fileSummary) ||
          (evidence.mutatedPaths?.length ?? 0) > 0 ||
          evidence.changedFiles !== undefined;
        const writeRecheck =
          descriptor.mutationExpected &&
          attempted &&
          evidence.mutated !== false &&
          !hasWriteSummary;
        const unknown =
          attemptAttempted ||
          attempted ||
          meta.resultUnknown === true ||
          meta.recheckRequired === true ||
          writeRecheck;
        const fallbackCode = "STEP_EXECUTION_FAILED";
        const originalCode =
          meta.originalCode ??
          meta.code ??
          fallbackCode;
        const effectiveCode = unknown
          ? "RESULT_UNKNOWN"
          : meta.code ?? originalCode;
        const denied = meta.denied === true;
        const cancelled = meta.cancelled === true;
        const blocked = meta.blocked === true && !unknown && !denied;
        const status: WorkflowStepStatus = cancelled
          ? "cancelled"
          : blocked
            ? "blocked"
            : "failed";
        const fileSummary =
          evidence.fileSummary ??
          summarizeWorkflowMutation({
            ...(evidence.mutated !== undefined
              ? { mutated: evidence.mutated }
              : {}),
            ...(evidence.changedFiles !== undefined
              ? { changedFiles: evidence.changedFiles }
              : {}),
            ...(receiptPaths.length > 0
              ? { mutatedPaths: receiptPaths }
              : {}),
          });
        const baseMessage =
          meta.message ?? (err instanceof Error ? err.message : String(err));
        let receipt = createStepReceipt(runId, parentOperationId, step, {
          operationId,
          ...(meta.toolOperationId
            ? { toolOperationId: meta.toolOperationId }
            : {}),
          toolName: meta.toolName ?? descriptor.toolName,
          status,
          attempted,
          attempts,
          durationMs: Date.now() - stepStart,
          ...(meta.exitCode !== undefined ? { exitCode: meta.exitCode } : {}),
          ...(meta.hasOutput ? { output: meta.output } : {}),
          code: effectiveCode,
          originalCode,
          ...(denied ? { denied: true } : {}),
          ...(blocked ? { blocked: true } : {}),
          ...(cancelled ? { cancelled: true } : {}),
          ...(unknown ? { resultUnknown: true, recheckRequired: true } : {}),
          ...(evidence.mutated !== undefined
            ? { mutated: evidence.mutated }
            : {}),
          ...(evidence.changedFiles !== undefined
            ? { changedFiles: evidence.changedFiles }
            : {}),
          mutatedPaths: receiptPaths,
          ...(fileSummary ? { fileSummary } : {}),
          error:
            baseMessage +
            (unknown
              ? `（原始错误：${originalCode}；RESULT_UNKNOWN），已停止后续步骤。`
              : ""),
        });
        receipt = await persistTerminalReceipt(operationId, receipt, journaled);
        lastReceipt = publish(step, {
          operationId: receipt.operationId,
          ...(receipt.toolOperationId
            ? { toolOperationId: receipt.toolOperationId }
            : {}),
          ...(receipt.toolName ? { toolName: receipt.toolName } : {}),
          status: receipt.status,
          attempted: receipt.attempted,
          attempts: receipt.attempts,
          durationMs: receipt.durationMs,
          ...(receipt.exitCode !== undefined
            ? { exitCode: receipt.exitCode }
            : {}),
          ...(receipt.output !== undefined ? { output: receipt.output } : {}),
          ...(receipt.error ? { error: receipt.error } : {}),
          ...(receipt.code ? { code: receipt.code } : {}),
          ...(receipt.originalCode
            ? { originalCode: receipt.originalCode }
            : {}),
          ...(receipt.denied ? { denied: true } : {}),
          ...(receipt.blocked ? { blocked: true } : {}),
          ...(receipt.cancelled ? { cancelled: true } : {}),
          ...(receipt.resultUnknown ? { resultUnknown: true } : {}),
          ...(receipt.recheckRequired ? { recheckRequired: true } : {}),
          ...(receipt.mutated !== undefined
            ? { mutated: receipt.mutated }
            : {}),
          ...(receipt.changedFiles !== undefined
            ? { changedFiles: receipt.changedFiles }
            : {}),
          mutatedPaths: receipt.mutatedPaths,
          ...(receipt.fileSummary ? { fileSummary: receipt.fileSummary } : {}),
        });
        const retryable =
          !receipt.resultUnknown &&
          !receipt.recheckRequired &&
          !receipt.denied &&
          !receipt.cancelled &&
          receipt.status === "failed" &&
          meta.retryable === true &&
          !everAttempted;
        if (retryable && attempt < maxAttempts) {
          continue;
        }
        break;
      } finally {
        attemptActive = false;
      }
    }

    const terminal = lastReceipt;
    if (terminal) {
      if (
        terminal.resultUnknown ||
        terminal.recheckRequired ||
        terminal.status === "cancelled"
      ) {
        fatalAbort = true;
      } else if (
        (terminal.status === "failed" || terminal.status === "blocked") &&
        !step.continueOnError
      ) {
        fatalAbort = true;
      }
    }
  }

  while (completed.size < definition.steps.length) {
    if (fatalAbort || deps.signal?.aborted) {
      for (const step of definition.steps) {
        if (!completed.has(step.id) && !inFlight.has(step.id)) {
          const cur = receiptMap.get(step.id)!;
          publish(step, {
            attempted: false,
            status: deps.signal?.aborted ? "cancelled" : "skipped",
            attempts: cur.attempts,
            durationMs: cur.durationMs,
            ...(deps.signal?.aborted ? { cancelled: true } : {}),
            error: deps.signal?.aborted ? "已取消" : "前置步骤失败导致跳过",
            mutatedPaths: cur.mutatedPaths,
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
    if (ready.length === 0) break;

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

  const result = finalize();
  // 未决 intent 必须留给人工核查，尤其不能用取消终态覆盖未知结果。
  if (!result.resultUnknown && !result.recheckRequired && deps.journal?.finish) {
    try {
      await deps.journal.finish(result.cancelled ? "cancelled" : result.ok ? "success" : "failed");
    } catch (error) {
      if (
        result.receipts.every((receipt) => !receipt.attempted) &&
        result.code?.startsWith("WORKFLOW_JOURNAL_")
      ) {
        return result;
      }
      return { ...result, ok: false, code: "RESULT_UNKNOWN",
        originalCode: isWorkflowJournalError(error) ? error.code : "WORKFLOW_JOURNAL_FINISH_FAILED",
        resultUnknown: true, recheckRequired: true };
    }
  }
  return result;
}
