import type { AgentToolCall } from "./evidenceLedger";
import {
  makeCancelledReceipt,
  makeDeniedReceipt,
  makeFailedReceipt,
  makeSuccessReceipt,
  type ToolFailureInfo,
  type ToolReceipt,
} from "./receipts";

export interface WorkflowToolHandlerRequest {
  readonly operationId: string;
  readonly toolName: string;
  readonly call: AgentToolCall;
  readonly raw: Record<string, unknown>;
  readonly signal: AbortSignal;
}

export interface WorkflowToolHandlerResult {
  readonly ok: boolean;
  readonly content: string;
  readonly code?: string;
  readonly originalCode?: string;
  readonly denied?: boolean;
  readonly blocked?: boolean;
  readonly cancelled?: boolean;
  readonly attempted?: boolean;
  readonly resultUnknown?: boolean;
  readonly recheckRequired?: boolean;
  readonly mutated?: boolean;
  readonly changedFiles?: number;
  readonly mutatedPaths?: readonly string[];
  readonly fileSummary?: string;
  readonly exitCode?: number | null;
  readonly raw?: unknown;
}

export interface WorkflowDispatchFailure extends ToolFailureInfo {
  readonly originalCode?: string;
}

/**
 * 在标准 ToolReceipt 之外保留 Workflow 首错、阻断与真实变更证据，
 * 供上层 workflowAgentTool / bootstrap 无损映射。
 */
export interface WorkflowDispatchReceipt extends Omit<ToolReceipt, "failure"> {
  readonly failure?: WorkflowDispatchFailure;
  readonly denied?: boolean;
  readonly blocked?: boolean;
  readonly cancelled?: boolean;
  readonly resultUnknown?: boolean;
  readonly originalCode?: string;
  readonly mutatedPaths?: readonly string[];
  readonly fileSummary?: string;
}

function asRecord(value: unknown): Record<string, unknown> | undefined {
  return value !== null && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : undefined;
}

function pathList(value: unknown): string[] {
  const list = Array.isArray(value) ? value : typeof value === "string" ? [value] : [];
  const out: string[] = [];
  for (const item of list) {
    if (typeof item !== "string") continue;
    const clean = item.trim();
    if (clean && !out.includes(clean)) out.push(clean);
  }
  return out;
}

function collectMutationEvidence(result: WorkflowToolHandlerResult): {
  readonly mutated?: boolean;
  readonly changedFiles?: number;
  readonly mutatedPaths: readonly string[];
  readonly fileSummary?: string;
} {
  const raw = asRecord(result.raw);
  const rawPaths = pathList(
    raw?.mutatedPaths ??
      raw?.mutated_paths ??
      raw?.changedPaths ??
      raw?.changed_paths ??
      (Array.isArray(raw?.changedFiles) ? raw.changedFiles : undefined),
  );
  const explicitResultPaths = pathList(result.mutatedPaths);
  const mutatedPaths = [...explicitResultPaths];
  for (const path of rawPaths) {
    if (!mutatedPaths.includes(path)) mutatedPaths.push(path);
  }
  const rawChangedFiles =
    typeof raw?.changedFiles === "number" &&
    Number.isFinite(raw.changedFiles) &&
    raw.changedFiles >= 0
      ? Math.floor(raw.changedFiles)
      : undefined;
  const changedFiles =
    result.changedFiles ??
    rawChangedFiles ??
    (mutatedPaths.length > 0 ? mutatedPaths.length : undefined);
  const explicitMutated =
    typeof result.mutated === "boolean"
      ? result.mutated
      : typeof raw?.mutated === "boolean"
        ? raw.mutated
        : undefined;
  const mutated =
    explicitMutated === true ||
    (changedFiles ?? 0) > 0 ||
    mutatedPaths.length > 0
      ? true
      : explicitMutated === false || changedFiles === 0
        ? false
        : undefined;
  const fileSummary =
    result.fileSummary ??
    (typeof raw?.fileSummary === "string" && raw.fileSummary.trim()
      ? raw.fileSummary.trim()
      : typeof raw?.file_summary === "string" && raw.file_summary.trim()
        ? raw.file_summary.trim()
        : undefined);
  return {
    ...(mutated !== undefined ? { mutated } : {}),
    ...(changedFiles !== undefined ? { changedFiles } : {}),
    mutatedPaths,
    ...(fileSummary ? { fileSummary } : {}),
  };
}

function withDispatchMetadata(
  receipt: ToolReceipt,
  options: {
    readonly originalCode?: string;
    readonly denied?: boolean;
    readonly blocked?: boolean;
    readonly cancelled?: boolean;
    readonly resultUnknown?: boolean;
    readonly changedFiles?: number;
    readonly mutatedPaths?: readonly string[];
    readonly fileSummary?: string;
    readonly raw?: unknown;
  },
): WorkflowDispatchReceipt {
  const { failure, ...base } = receipt;
  return {
    ...base,
    ...(options.raw !== undefined ? { raw: options.raw } : {}),
    ...(options.denied ? { denied: true } : {}),
    ...(options.blocked ? { blocked: true } : {}),
    ...(options.cancelled ? { cancelled: true } : {}),
    ...(options.resultUnknown ? { resultUnknown: true } : {}),
    ...(options.originalCode ? { originalCode: options.originalCode } : {}),
    ...(options.changedFiles !== undefined
      ? { changedFiles: options.changedFiles }
      : {}),
    ...(options.mutatedPaths?.length
      ? { mutatedPaths: options.mutatedPaths }
      : {}),
    ...(options.fileSummary ? { fileSummary: options.fileSummary } : {}),
    ...(failure
      ? {
          failure: {
            ...failure,
            ...(options.originalCode
              ? { originalCode: options.originalCode }
              : {}),
          },
        }
      : {}),
  };
}

export async function dispatchWorkflowToolCall(options: {
  readonly handler?: (
    request: WorkflowToolHandlerRequest,
  ) => Promise<WorkflowToolHandlerResult>;
  readonly operationId: string;
  readonly toolName: string;
  readonly call: AgentToolCall;
  readonly raw: Record<string, unknown>;
  readonly signal: AbortSignal;
}): Promise<WorkflowDispatchReceipt> {
  const { handler, operationId, toolName, call, raw, signal } = options;
  if (!handler) {
    return withDispatchMetadata(
      makeFailedReceipt(
        operationId,
        toolName,
        call,
        "WORKFLOW_UNAVAILABLE",
        "当前宿主没有可用的 Workflow 执行器，未执行。",
        { attempted: false },
      ),
      { originalCode: "WORKFLOW_UNAVAILABLE", blocked: true },
    );
  }

  let result: WorkflowToolHandlerResult;
  try {
    result = await handler({ operationId, toolName, call, raw, signal });
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    const evidence = collectMutationEvidence({ ok: false, content: message });
    return withDispatchMetadata(
      makeFailedReceipt(
        operationId,
        toolName,
        call,
        "RESULT_UNKNOWN",
        message || "Workflow 执行器异常退出，结果未知。",
        {
          attempted: true,
          mutated: evidence.mutated ?? true,
          recheckRequired: true,
          raw: error,
        },
      ),
      {
        originalCode: "WORKFLOW_HANDLER_ERROR",
        resultUnknown: true,
        changedFiles: evidence.changedFiles,
        mutatedPaths: evidence.mutatedPaths,
        fileSummary: evidence.fileSummary,
        raw: error,
      },
    );
  }

  const evidence = collectMutationEvidence(result);

  if (result.cancelled) {
    const attempted = result.attempted ?? true;
    const resultUnknown =
      result.resultUnknown === true ||
      result.recheckRequired === true ||
      attempted;
    const originalCode =
      result.originalCode ?? result.code ?? "CANCELLED";
    const effectiveCode = resultUnknown ? "RESULT_UNKNOWN" : originalCode;
    const mutated =
      evidence.mutated ?? (resultUnknown ? true : false);
    const receipt = makeCancelledReceipt(
      operationId,
      toolName,
      call,
      attempted,
      result.content,
      {
        mutated,
        recheckRequired: resultUnknown,
        raw: result.raw,
      },
    );
    return withDispatchMetadata(
      {
        ...receipt,
        failure: {
          attempted,
          code: effectiveCode,
          message: result.content || "Operation cancelled",
        },
      },
      {
        originalCode,
        blocked: result.blocked,
        cancelled: true,
        resultUnknown,
        changedFiles: evidence.changedFiles,
        mutatedPaths: evidence.mutatedPaths,
        fileSummary: evidence.fileSummary,
        raw: result.raw,
      },
    );
  }

  if (result.denied) {
    const originalCode =
      result.originalCode ?? result.code ?? "WORKFLOW_DENIED";
    return withDispatchMetadata(
      makeDeniedReceipt(
        operationId,
        toolName,
        call,
        originalCode,
        result.content,
      ),
      {
        originalCode,
        denied: true,
        blocked: result.blocked,
        changedFiles: evidence.changedFiles,
        mutatedPaths: evidence.mutatedPaths,
        fileSummary: evidence.fileSummary,
        raw: result.raw,
      },
    );
  }

  if (
    !result.ok ||
    result.resultUnknown === true ||
    result.recheckRequired === true
  ) {
    const blocked = result.blocked === true;
    const attempted = result.attempted ?? !blocked;
    const resultUnknown =
      result.resultUnknown === true ||
      result.recheckRequired === true ||
      attempted;
    const originalCode =
      result.originalCode ?? result.code ?? "WORKFLOW_FAILED";
    const effectiveCode = resultUnknown ? "RESULT_UNKNOWN" : originalCode;
    const mutated =
      evidence.mutated ?? (resultUnknown ? true : false);
    const receipt = makeFailedReceipt(
      operationId,
      toolName,
      call,
      effectiveCode,
      result.content,
      {
        attempted,
        exitCode: result.exitCode ?? null,
        mutated,
        recheckRequired: resultUnknown,
        raw: result.raw,
      },
    );
    return withDispatchMetadata(
      {
        ...receipt,
        failure: {
          attempted,
          code: effectiveCode,
          message: result.content,
        },
      },
      {
        originalCode,
        blocked,
        resultUnknown,
        changedFiles: evidence.changedFiles,
        mutatedPaths: evidence.mutatedPaths,
        fileSummary: evidence.fileSummary,
        raw: result.raw,
      },
    );
  }

  const attempted = result.attempted ?? true;
  const mutated = evidence.mutated ?? false;
  const receipt = makeSuccessReceipt(
    operationId,
    toolName,
    call,
    result.content,
    {
      attempted,
      mutated,
      exitCode: result.exitCode ?? null,
      recheckRequired: result.recheckRequired,
      raw: result.raw,
    },
  );
  return withDispatchMetadata(receipt, {
    originalCode: result.originalCode,
    blocked: result.blocked,
    resultUnknown: result.resultUnknown,
    changedFiles: evidence.changedFiles,
    mutatedPaths: evidence.mutatedPaths,
    fileSummary: evidence.fileSummary,
    raw: result.raw,
  });
}
