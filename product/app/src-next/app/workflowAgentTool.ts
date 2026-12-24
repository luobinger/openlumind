import type {
  WorkflowToolHandlerRequest,
  WorkflowToolHandlerResult,
} from "../features/agent";
import { readPreparedWorkflowMetadata } from "../core/security/internalCallMetadata";
import type { WorkflowRunContextSnapshot } from "../core/security/workflowRunContext";
import {
  WorkflowValidationError,
  parseWorkflowDefinition,
} from "../features/workflow/workflowParser";
import type { WorkflowJournalPort } from "../features/workflow/workflowJournal";
import {
  createWorkflowRunId,
  runWorkflowDefinition,
  type WorkflowRunResult,
  type WorkflowStepExecutor,
  type WorkflowStepReceipt,
} from "../features/workflow/workflowRunner";
import { clearWorkflowRunApproval } from "./workflowApprovalRegistry";
import {
  prepareWorkflowExecution,
  WorkflowStepPreflightError,
} from "./workflowStepPreflight";

const ALLOWED_KEYS = new Set(["type", "script", "args"]);

export interface WorkflowRunStartRegistration {
  readonly runId: string;
  readonly contextKey: string;
  readonly abort: (reason: string) => void;
}

export interface CreateWorkflowAgentToolHandlerOptions {
  readonly executor: WorkflowStepExecutor;
  /** 副作用步骤的持久化端口；缺失时 runner 会在真实分发前明确阻断。 */
  readonly journal?: WorkflowJournalPort;
  /** 按本次冻结上下文创建 journal；优先于固定 `journal`，避免跨会话复用。 */
  readonly createJournal?: (
    runContext: WorkflowRunContextSnapshot,
  ) => WorkflowJournalPort;
  /** 供宿主按会话/项目登记取消句柄；缺省由预检快照推导。 */
  readonly getContextKey?: () => string;
  readonly onRunStart?: (
    registration: WorkflowRunStartRegistration,
  ) => (() => void) | void;
}

function failed(
  code: string,
  message: string,
  attempted = false,
): WorkflowToolHandlerResult {
  return { ok: false, code, content: message, attempted };
}

function isPlainRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function defaultContextKey(
  runContext: WorkflowRunContextSnapshot | undefined,
): string {
  return JSON.stringify([
    runContext?.sessionId ?? null,
    runContext?.workspaceRoot ?? null,
  ]);
}

function firstProblemReceipt(
  result: WorkflowRunResult,
): WorkflowStepReceipt | undefined {
  return (
    result.receipts.find(
      (receipt) => receipt.status === "failed" || receipt.status === "blocked",
    ) ?? result.receipts.find((receipt) => receipt.status === "cancelled")
  );
}

interface WorkflowOutcomeSummary {
  readonly attempted: boolean;
  readonly denied: boolean;
  readonly blocked: boolean;
  readonly cancelled: boolean;
  readonly resultUnknown: boolean;
  readonly recheckRequired: boolean;
  readonly originalCode?: string;
  readonly code?: string;
  readonly mutated?: boolean;
  readonly changedFiles?: number;
  readonly mutatedPaths?: readonly string[];
  readonly fileSummary?: string;
  readonly exitCode: number | null;
}

/**
 * 保留首个失败步骤的原始错误码与分类，同时汇总所有步骤的尝试、结果未知和变更证据。
 * 不把“进入过真实分发”误报成“零执行”，也不把未知终态伪装成确认失败。
 */
function summarizeOutcome(result: WorkflowRunResult): WorkflowOutcomeSummary {
  const first = firstProblemReceipt(result);
  const attempted = result.receipts.some(
    (receipt) => receipt.attempted === true,
  );
  const resultUnknown =
    result.resultUnknown === true ||
    result.recheckRequired === true ||
    result.receipts.some(
      (receipt) =>
        receipt.resultUnknown === true || receipt.recheckRequired === true,
    );
  const recheckRequired =
    result.recheckRequired === true || resultUnknown;
  const denied = first
    ? first.denied === true
    : result.denied === true;
  const blocked = first
    ? first.blocked === true || first.status === "blocked"
    : result.blocked === true;
  const cancelled =
    result.cancelled === true ||
    first?.cancelled === true ||
    first?.status === "cancelled";
  const anyMutatedTrue = result.receipts.some(
    (receipt) => receipt.mutated === true,
  );
  const allMutatedFalse =
    result.receipts.length > 0 &&
    result.receipts.every((receipt) => receipt.mutated === false);
  const mutated =
    typeof result.mutated === "boolean"
      ? result.mutated
      : anyMutatedTrue
        ? true
        : allMutatedFalse
          ? false
          : undefined;
  const originalCode =
    result.originalCode ??
    first?.originalCode ??
    first?.code ??
    result.code;
  const code = result.code ?? first?.code;
  const mutatedPaths =
    result.mutatedPaths && result.mutatedPaths.length > 0
      ? [...result.mutatedPaths]
      : undefined;

  return {
    attempted,
    denied,
    blocked,
    cancelled,
    resultUnknown,
    recheckRequired,
    ...(originalCode ? { originalCode } : {}),
    ...(code ? { code } : {}),
    ...(mutated !== undefined ? { mutated } : {}),
    ...(result.changedFiles !== undefined
      ? { changedFiles: result.changedFiles }
      : {}),
    ...(mutatedPaths ? { mutatedPaths } : {}),
    ...(result.fileSummary ? { fileSummary: result.fileSummary } : {}),
    exitCode: first?.exitCode ?? result.receipts[0]?.exitCode ?? null,
  };
}

export function createWorkflowAgentToolHandler(
  options: CreateWorkflowAgentToolHandlerOptions,
): (
  request: WorkflowToolHandlerRequest,
) => Promise<WorkflowToolHandlerResult> {
  return async ({ operationId, call, raw, signal }) => {
    if (signal.aborted) {
      return {
        ok: false,
        cancelled: true,
        attempted: false,
        content: "Workflow 调用已取消，未执行。",
      };
    }
    const extra = Object.keys(raw).filter((key) => !ALLOWED_KEYS.has(key));
    if (extra.length > 0) {
      return failed(
        "UNSUPPORTED_WORKFLOW_ARGUMENT",
        `workflow 只接受 script 与 args，收到多余参数：${extra.join(", ")}。未执行。`,
      );
    }
    if (typeof raw.script !== "string" || !raw.script.trim()) {
      return failed(
        "MISSING_WORKFLOW_SCRIPT",
        "workflow.script 必须是非空声明式 JSON/YAML 文本。未执行。",
      );
    }
    if (raw.args !== undefined && !isPlainRecord(raw.args)) {
      return failed(
        "INVALID_WORKFLOW_ARGS",
        "workflow.args 必须是对象。未执行。",
      );
    }

    const prepared =
      readPreparedWorkflowMetadata(call) ??
      readPreparedWorkflowMetadata(raw);
    let resolvedRunId = prepared?.runId;
    try {
      if (prepared) {
        const currentFingerprint = JSON.stringify([
          raw.script,
          raw.args ?? {},
        ]);
        if (currentFingerprint !== prepared.fingerprint) {
          return failed(
            "APPROVAL_CONTEXT_CHANGED",
            "Workflow 脚本或参数在预检后发生变化，旧确认失效，未执行。",
          );
        }
      }

      let definition;
      try {
        definition = parseWorkflowDefinition(raw.script);
      } catch (error) {
        if (error instanceof WorkflowValidationError) {
          return failed(error.code, `${error.message} 未执行。`);
        }
        return failed(
          "INVALID_WORKFLOW",
          `${error instanceof Error ? error.message : String(error)}。未执行。`,
        );
      }

      let preparedExecution;
      try {
        preparedExecution = prepareWorkflowExecution(
          definition,
          options.executor,
        );
      } catch (error) {
        if (error instanceof WorkflowStepPreflightError) {
          return failed(error.code, `${error.message} 未执行。`);
        }
        return failed(
          "WORKFLOW_PREFLIGHT_FAILED",
          `${error instanceof Error ? error.message : String(error)}。未执行。`,
        );
      }

      resolvedRunId = prepared?.runId ?? createWorkflowRunId();
      const runId = resolvedRunId;
      let journal = options.journal;
      let requiresJournal = true;
      try {
        requiresJournal = definition.steps.some((step) => {
          const descriptor = options.executor.describeStep?.(step);
          return (
            !descriptor ||
            descriptor.effect !== "read" ||
            descriptor.mutationExpected
          );
        });
      } catch {
        requiresJournal = true;
      }
      if (
        requiresJournal &&
        prepared?.runContext &&
        options.createJournal
      ) {
        try {
          journal = options.createJournal(prepared.runContext);
        } catch (error) {
          return failed(
            "WORKFLOW_JOURNAL_UNAVAILABLE",
            `无法创建 Workflow 持久化端口：${
              error instanceof Error ? error.message : String(error)
            }。未执行。`,
          );
        }
      }
      let contextKey: string;
      try {
        contextKey =
          prepared?.runContext?.fingerprint ??
          (options.getContextKey
            ? options.getContextKey()
            : defaultContextKey(prepared?.runContext));
      } catch (error) {
        return failed(
          "WORKFLOW_CONTEXT_UNAVAILABLE",
          `无法确认当前 Workflow 运行上下文：${
            error instanceof Error ? error.message : String(error)
          }。未执行。`,
        );
      }

      const controller = new AbortController();
      const onParentAbort = () =>
        controller.abort(signal.reason ?? "cancelled");
      signal.addEventListener("abort", onParentAbort, { once: true });
      let unregister: (() => void) | undefined;
      let result: WorkflowRunResult;
      try {
        try {
          unregister = options.onRunStart?.({
            runId,
            contextKey,
            abort: (reason) => controller.abort(reason),
          }) ?? undefined;
        } catch (error) {
          return {
            ok: false,
            code: "WORKFLOW_RUN_REGISTRATION_FAILED",
            blocked: true,
            attempted: false,
            content:
              `无法登记 Workflow 运行取消句柄：${
                error instanceof Error ? error.message : String(error)
              }。未执行。`,
          };
        }
        result = await runWorkflowDefinition(preparedExecution.definition, {
          signal: controller.signal,
          runId,
          parentOperationId: operationId,
          context: { args: raw.args ?? {} },
          ...(prepared?.runContext
            ? { runContext: prepared.runContext }
            : {}),
          ...(journal ? { journal } : {}),
          executeStep: preparedExecution.executor,
        });
        resolvedRunId = result.runId;
      } finally {
        signal.removeEventListener("abort", onParentAbort);
        unregister?.();
      }

      const summary = {
        runId: result.runId,
        parentOperationId: result.parentOperationId,
        name: result.name,
        ok: result.ok,
        cancelled: result.cancelled,
        totalDurationMs: result.totalDurationMs,
        receipts: result.receipts,
      };
      const outcome = summarizeOutcome(result);
      const evidenceFields = {
        ...(outcome.mutated !== undefined
          ? { mutated: outcome.mutated }
          : {}),
        ...(outcome.changedFiles !== undefined
          ? { changedFiles: outcome.changedFiles }
          : {}),
        ...(outcome.mutatedPaths
          ? { mutatedPaths: outcome.mutatedPaths }
          : {}),
        ...(outcome.fileSummary
          ? { fileSummary: outcome.fileSummary }
          : {}),
      };
      const failureFields = {
        ...(outcome.code ? { code: outcome.code } : {}),
        ...(outcome.originalCode
          ? { originalCode: outcome.originalCode }
          : {}),
        attempted: outcome.attempted,
        ...(outcome.denied ? { denied: true } : {}),
        ...(outcome.blocked ? { blocked: true } : {}),
        ...(outcome.resultUnknown ? { resultUnknown: true } : {}),
        ...(outcome.recheckRequired ? { recheckRequired: true } : {}),
        ...evidenceFields,
        exitCode: outcome.exitCode,
        raw: result,
      };

      if (signal.aborted || controller.signal.aborted || result.cancelled) {
        const originalCode =
          outcome.originalCode ?? outcome.code ?? "WORKFLOW_STEP_CANCELLED";
        return {
          ok: false,
          cancelled: true,
          ...failureFields,
          code: outcome.code ?? originalCode,
          originalCode,
          content: `Workflow ${result.name}（${result.runId}）已取消${
            outcome.originalCode ? `（${outcome.originalCode}）` : ""
          }。`,
        };
      }
      if (!result.ok) {
        const originalCode =
          outcome.originalCode ?? outcome.code ?? "WORKFLOW_FAILED";
        return {
          ok: false,
          ...failureFields,
          code: outcome.code ?? "WORKFLOW_FAILED",
          originalCode,
          content: `Workflow ${result.name}（${result.runId}）失败：${
            firstProblemReceipt(result)?.error ??
            outcome.originalCode ??
            "步骤未通过"
          }`,
        };
      }

      return {
        ok: true,
        content: `Workflow ${result.name}（${result.runId}）完成：${result.receipts.length} 步。\n${JSON.stringify(summary)}`,
        attempted: outcome.attempted,
        ...evidenceFields,
        exitCode: 0,
        raw: result,
      };
    } finally {
      clearWorkflowRunApproval(resolvedRunId);
    }
  };
}
