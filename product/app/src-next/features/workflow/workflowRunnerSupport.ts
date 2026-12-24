/**
 * Workflow runner 的支持函数：失败元数据、副作用描述、receipt 持久化投影与结果汇总。
 */

import type { WorkflowDefinition, WorkflowStepSpec } from "./workflowParser";
import type {
  WorkflowJournalEffect,
  WorkflowJournalPendingAction,
  WorkflowJournalReceipt,
  WorkflowJournalVerification,
} from "./workflowJournal";
import {
  extractWorkflowMutationEvidence,
  mergeWorkflowMutationEvidence,
  summarizeWorkflowMutation,
  type WorkflowMutationEvidence,
} from "./workflowReceiptEvidence";
import type {
  WorkflowRunResult,
  WorkflowStepExecutor,
  WorkflowStepExecutionDescriptor,
  WorkflowStepReceipt,
} from "./workflowRunnerTypes";

export function asRecord(value: unknown): Record<string, unknown> | undefined {
  return value !== null && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : undefined;
}

export function stringField(record: Record<string, unknown> | undefined, key: string): string | undefined {
  const value = record?.[key];
  return typeof value === "string" && value.trim() ? value.trim() : undefined;
}

export function booleanField(record: Record<string, unknown> | undefined, key: string): boolean | undefined {
  return typeof record?.[key] === "boolean" ? (record[key] as boolean) : undefined;
}

export function numberField(record: Record<string, unknown> | undefined, key: string): number | undefined {
  const value = record?.[key];
  return typeof value === "number" && Number.isFinite(value) ? value : undefined;
}

export function uniquePaths(...groups: readonly (readonly string[] | undefined)[]): string[] {
  const out: string[] = [];
  for (const group of groups) {
    for (const raw of group ?? []) {
      const clean = raw.trim();
      if (clean && !out.includes(clean)) out.push(clean);
    }
  }
  return out;
}

export interface OutcomeMetadata {
  readonly attempted?: boolean;
  readonly denied?: boolean;
  readonly blocked?: boolean;
  readonly cancelled?: boolean;
  readonly resultUnknown?: boolean;
  readonly recheckRequired?: boolean;
  readonly retryable?: boolean;
  readonly code?: string;
  readonly originalCode?: string;
  readonly toolOperationId?: string;
  readonly toolName?: string;
  readonly exitCode?: number | null;
  readonly hasOutput?: boolean;
  readonly output?: unknown;
  readonly mutated?: boolean;
  readonly changedFiles?: number;
  readonly mutatedPaths?: readonly string[];
  readonly fileSummary?: string;
  readonly message?: string;
}

export function extractOutcomeMetadata(value: unknown): OutcomeMetadata {
  if (value instanceof Error) {
    const rec = value as unknown as Record<string, unknown>;
    const cause = asRecord(rec.cause);
    const failure = asRecord(rec.failure);
    const code =
      stringField(rec, "code") ??
      stringField(cause, "code") ??
      stringField(failure, "code");
    const originalCode =
      stringField(rec, "originalCode") ??
      stringField(cause, "originalCode") ??
      stringField(failure, "originalCode") ??
      (code && code !== "RESULT_UNKNOWN" ? code : undefined);
    const evidence = extractWorkflowMutationEvidence(value);
    const hasExitCode = "exitCode" in rec;
    const hasOutput = "output" in rec;
    return {
      ...(booleanField(rec, "attempted") !== undefined
        ? { attempted: booleanField(rec, "attempted") }
        : booleanField(cause, "attempted") !== undefined
          ? { attempted: booleanField(cause, "attempted") }
          : booleanField(failure, "attempted") !== undefined
            ? { attempted: booleanField(failure, "attempted") }
            : {}),
      ...(booleanField(rec, "denied") !== undefined
        ? { denied: booleanField(rec, "denied") }
        : {}),
      ...(booleanField(rec, "blocked") !== undefined
        ? { blocked: booleanField(rec, "blocked") }
        : {}),
      ...(booleanField(rec, "cancelled") !== undefined
        ? { cancelled: booleanField(rec, "cancelled") }
        : {}),
      ...(booleanField(rec, "resultUnknown") !== undefined
        ? { resultUnknown: booleanField(rec, "resultUnknown") }
        : {}),
      ...(booleanField(rec, "recheckRequired") !== undefined
        ? { recheckRequired: booleanField(rec, "recheckRequired") }
        : {}),
      ...(booleanField(rec, "retryable") !== undefined
        ? { retryable: booleanField(rec, "retryable") }
        : {}),
      ...(code ? { code } : {}),
      ...(originalCode ? { originalCode } : {}),
      ...(stringField(rec, "toolOperationId")
        ? { toolOperationId: stringField(rec, "toolOperationId") }
        : {}),
      ...(stringField(rec, "toolName")
        ? { toolName: stringField(rec, "toolName") }
        : {}),
      ...(hasExitCode
        ? {
            exitCode:
              rec.exitCode === null
                ? null
                : numberField(rec, "exitCode") ?? null,
          }
        : {}),
      ...(hasOutput ? { hasOutput: true, output: rec.output } : {}),
      ...(evidence.mutated !== undefined ? { mutated: evidence.mutated } : {}),
      ...(evidence.changedFiles !== undefined
        ? { changedFiles: evidence.changedFiles }
        : {}),
      ...(evidence.mutatedPaths?.length
        ? { mutatedPaths: evidence.mutatedPaths }
        : {}),
      ...(evidence.fileSummary ? { fileSummary: evidence.fileSummary } : {}),
      message: value.message,
    };
  }
  const rec = asRecord(value);
  if (!rec) {
    return typeof value === "string" ? { output: value, hasOutput: true } : {};
  }
  const failure = asRecord(rec.failure);
  const code = stringField(rec, "code") ?? stringField(failure, "code");
  const originalCode =
    stringField(rec, "originalCode") ??
    stringField(failure, "originalCode") ??
    (code && code !== "RESULT_UNKNOWN" ? code : undefined);
  const evidence = extractWorkflowMutationEvidence(value);
  const hasOutput = "output" in rec;
  return {
    ...(booleanField(rec, "attempted") !== undefined
      ? { attempted: booleanField(rec, "attempted") }
      : booleanField(failure, "attempted") !== undefined
        ? { attempted: booleanField(failure, "attempted") }
        : {}),
    ...(booleanField(rec, "denied") !== undefined
      ? { denied: booleanField(rec, "denied") }
      : stringField(rec, "status") === "denied"
        ? { denied: true }
        : {}),
    ...(booleanField(rec, "blocked") !== undefined
      ? { blocked: booleanField(rec, "blocked") }
      : {}),
    ...(booleanField(rec, "cancelled") !== undefined
      ? { cancelled: booleanField(rec, "cancelled") }
      : stringField(rec, "status") === "cancelled"
        ? { cancelled: true }
        : {}),
    ...(booleanField(rec, "resultUnknown") !== undefined
      ? { resultUnknown: booleanField(rec, "resultUnknown") }
      : {}),
    ...(booleanField(rec, "recheckRequired") !== undefined
      ? { recheckRequired: booleanField(rec, "recheckRequired") }
      : {}),
    ...(booleanField(rec, "retryable") !== undefined
      ? { retryable: booleanField(rec, "retryable") }
      : {}),
    ...(code ? { code } : {}),
    ...(originalCode ? { originalCode } : {}),
    ...(stringField(rec, "toolOperationId")
      ? { toolOperationId: stringField(rec, "toolOperationId") }
      : {}),
    ...(stringField(rec, "toolName")
      ? { toolName: stringField(rec, "toolName") }
      : {}),
    ...("exitCode" in rec
      ? {
          exitCode:
            rec.exitCode === null
              ? null
              : numberField(rec, "exitCode") ?? null,
        }
      : {}),
    ...(hasOutput ? { hasOutput: true, output: rec.output } : {}),
    ...(evidence.mutated !== undefined ? { mutated: evidence.mutated } : {}),
    ...(evidence.changedFiles !== undefined
      ? { changedFiles: evidence.changedFiles }
      : {}),
    ...(evidence.mutatedPaths?.length
      ? { mutatedPaths: evidence.mutatedPaths }
      : {}),
    ...(evidence.fileSummary ? { fileSummary: evidence.fileSummary } : {}),
    ...(stringField(rec, "message") ? { message: stringField(rec, "message") } : {}),
  };
}

const READ_ONLY_JOURNAL_KINDS = new Set([
  "report",
  "read",
  "read_file",
  "file_read",
  "probe",
  "machine",
]);

function inferStepDescriptor(step: WorkflowStepSpec): WorkflowStepExecutionDescriptor {
  const kind = step.kind.trim().toLowerCase();
  const mutationExpected = step.writeTargets.length > 0 || step.writable;
  return {
    effect: mutationExpected
      ? "write"
      : READ_ONLY_JOURNAL_KINDS.has(kind)
        ? "read"
        : "command",
    toolName: kind || "unknown",
    targets: uniquePaths(step.writeTargets, step.scope),
    mutationExpected,
  };
}

export function resolveStepDescriptor(
  step: WorkflowStepSpec,
  executor: WorkflowStepExecutor,
): WorkflowStepExecutionDescriptor {
  const raw = executor.describeStep?.(step) ?? inferStepDescriptor(step);
  if (raw.effect !== "read" && raw.effect !== "write" && raw.effect !== "command") {
    throw new Error(`步骤「${step.id}」声明了无效的 journal effect：${String(raw.effect)}`);
  }
  const mutationExpected =
    raw.mutationExpected === true || step.writeTargets.length > 0 || step.writable;
  const effect: WorkflowJournalEffect =
    mutationExpected && raw.effect === "read" ? "write" : raw.effect;
  return {
    effect,
    toolName: raw.toolName?.trim() || step.kind,
    targets: uniquePaths(raw.targets, step.writeTargets, step.scope),
    mutationExpected,
  };
}

export function needsJournal(descriptor: WorkflowStepExecutionDescriptor): boolean {
  return descriptor.effect !== "read" || descriptor.mutationExpected;
}

export type WorkflowStepReceiptFields = Omit<
  WorkflowStepReceipt,
  "runId" | "parentOperationId" | "id" | "name" | "kind"
>;

export function createStepReceipt(
  runId: string,
  parentOperationId: string | undefined,
  step: WorkflowStepSpec,
  fields: WorkflowStepReceiptFields,
): WorkflowStepReceipt {
  const mutated =
    fields.mutated !== undefined
      ? fields.mutated
      : fields.attempted === true
        ? undefined
        : false;
  return {
    runId,
    id: step.id,
    name: step.name,
    kind: step.kind,
    ...(parentOperationId ? { parentOperationId } : {}),
    ...fields,
    ...(mutated !== undefined ? { mutated } : {}),
  };
}

export function operationIdFor(runId: string, stepId: string, attempt: number): string {
  return `${runId}:step:${encodeURIComponent(stepId)}:attempt:${attempt}`;
}

export function journalReceiptFor(
  descriptor: WorkflowStepExecutionDescriptor,
  operationId: string,
  receipt: WorkflowStepReceipt,
): WorkflowJournalReceipt {
  const attempted = receipt.attempted === true;
  const unknown =
    receipt.resultUnknown === true || receipt.recheckRequired === true;
  let mutated: boolean | null;
  if (!attempted) {
    mutated = false;
  } else if (receipt.mutated === true || receipt.mutated === false) {
    mutated = receipt.mutated;
  } else if (descriptor.effect === "read") {
    mutated = false;
  } else {
    mutated = null;
  }
  let verification: WorkflowJournalVerification;
  if (unknown) verification = "unverified";
  else if (!attempted || descriptor.effect === "read") verification = "not_required";
  else if (mutated === null) verification = "unverified";
  else verification = "verified";
  return {
    runId: receipt.runId,
    stepId: receipt.id,
    attempt: receipt.attempts,
    operationId,
    effect: descriptor.effect,
    ...(receipt.toolOperationId
      ? { toolOperationId: receipt.toolOperationId }
      : {}),
    status:
      receipt.status === "done"
        ? "done"
        : receipt.status === "blocked"
          ? "blocked"
          : receipt.status === "cancelled"
            ? "cancelled"
            : "failed",
    attempted,
    mutated,
    ...(mutated === true
      ? { workspaceMutated: descriptor.effect !== "read" }
      : {}),
    ok: receipt.status === "done",
    ...(receipt.code ? { code: receipt.code } : {}),
    ...(receipt.originalCode ? { originalCode: receipt.originalCode } : {}),
    ...(receipt.resultUnknown ? { resultUnknown: true } : {}),
    ...(receipt.recheckRequired ? { recheckRequired: true } : {}),
    ...(receipt.changedFiles !== undefined
      ? { changedFiles: receipt.changedFiles }
      : {}),
    ...(receipt.mutatedPaths.length > 0
      ? { mutatedPaths: receipt.mutatedPaths }
      : {}),
    ...(receipt.fileSummary ? { fileSummary: receipt.fileSummary } : {}),
    verification,
    ...(unknown ? { reason: "RESULT_UNKNOWN" } : {}),
  };
}

export function buildWorkflowRunResult(args: {
  readonly definition: WorkflowDefinition;
  readonly runId: string;
  readonly parentOperationId?: string;
  readonly startedAt: number;
  readonly receiptMap: ReadonlyMap<string, WorkflowStepReceipt>;
  readonly resultsById: Readonly<Record<string, unknown>>;
  readonly signalAborted: boolean;
  readonly pendingJournalActions?: readonly WorkflowJournalPendingAction[];
}): WorkflowRunResult {
  const receipts = args.definition.steps.map((step) => args.receiptMap.get(step.id)!);
  const cancelled =
    args.signalAborted || receipts.some((receipt) => receipt.status === "cancelled");
  const hasFailure = receipts.some(
    (receipt) => receipt.status === "failed" || receipt.status === "blocked",
  );
  const firstFailure =
    receipts.find(
      (receipt) => receipt.status === "failed" || receipt.status === "blocked",
    ) ?? receipts.find((receipt) => receipt.status === "cancelled");
  const resultUnknown = receipts.some((receipt) => receipt.resultUnknown === true);
  const recheckRequired = receipts.some((receipt) => receipt.recheckRequired === true);
  const denied = receipts.some((receipt) => receipt.denied === true);
  const blocked = receipts.some(
    (receipt) => receipt.blocked === true || receipt.status === "blocked",
  );
  const mutatedPaths = uniquePaths(
    ...receipts.map((receipt) => receipt.mutatedPaths),
  );
  const counts = receipts
    .map((receipt) => receipt.changedFiles)
    .filter((count): count is number => typeof count === "number");
  const changedFiles =
    counts.length > 0
      ? counts.reduce((sum, count) => sum + count, 0)
      : mutatedPaths.length > 0
        ? mutatedPaths.length
        : undefined;
  const summaries: string[] = [];
  for (const receipt of receipts) {
    if (receipt.fileSummary && !summaries.includes(receipt.fileSummary)) {
      summaries.push(receipt.fileSummary);
    }
  }
  const anyMutatedTrue = receipts.some((receipt) => receipt.mutated === true);
  const anyMutatedFalse = receipts.some((receipt) => receipt.mutated === false);
  const anyMutationUnknown =
    receipts.some((receipt) => receipt.mutated === null) ||
    receipts.some(
      (receipt) => receipt.resultUnknown === true && receipt.mutated === undefined,
    );
  const mutated = anyMutatedTrue
    ? true
    : anyMutatedFalse && !anyMutationUnknown
      ? false
      : undefined;
  const mutationUnknown = !anyMutatedTrue && anyMutationUnknown ? true : undefined;

  return {
    ok: !hasFailure && !cancelled && !resultUnknown && !recheckRequired,
    name: args.definition.name,
    runId: args.runId,
    ...(args.parentOperationId
      ? { parentOperationId: args.parentOperationId }
      : {}),
    totalDurationMs: Date.now() - args.startedAt,
    cancelled,
    ...(firstFailure?.code ? { code: firstFailure.code } : {}),
    ...(firstFailure?.originalCode || firstFailure?.code
      ? { originalCode: firstFailure.originalCode ?? firstFailure.code }
      : {}),
    ...(denied ? { denied: true } : {}),
    ...(blocked ? { blocked: true } : {}),
    ...(resultUnknown ? { resultUnknown: true } : {}),
    ...(recheckRequired ? { recheckRequired: true } : {}),
    ...(mutated !== undefined ? { mutated } : {}),
    ...(mutationUnknown ? { mutationUnknown: true } : {}),
    ...(changedFiles !== undefined ? { changedFiles } : {}),
    ...(mutatedPaths.length > 0 ? { mutatedPaths } : {}),
    ...(summaries.length > 0 ? { fileSummary: summaries.join("；").slice(0, 4096) } : {}),
    ...(firstFailure ? { failureStepId: firstFailure.id } : {}),
    ...(args.pendingJournalActions?.length
      ? { pendingJournalActions: [...args.pendingJournalActions] }
      : {}),
    receipts,
    resultsById: args.resultsById,
  };
}
