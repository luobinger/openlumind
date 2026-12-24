/**
 * 桌面端真实 Workflow 步骤执行器（纯 TS，脱离 React）。
 * 依赖边界：禁止跨 feature 导入 `features/agent`，通过结构化端口 `WorkflowToolDispatchFn`
 * 接收 `desktopToolDispatch`（由 `app/` 层统一装配），零模拟执行、零假成功。
 */

import type { WorkflowStepExecContext, WorkflowStepExecutor } from "./workflowRunner";
import {
  extractWorkflowMutationEvidence,
  mergeWorkflowMutationEvidence,
  type WorkflowMutationEvidence,
} from "./workflowReceiptEvidence";

export interface WorkflowToolCall {
  readonly type: string;
  readonly [key: string]: unknown;
}

export interface WorkflowToolReceipt {
  readonly ok: boolean;
  readonly toolName?: string;
  readonly status?: string;
  /** 真实桌面工具回执标识；未进入桌面分发时缺省。 */
  readonly operationId?: string;
  /** 是否真正进入工具或业务动作；分发前拒绝、取消与预检失败必须为 false。 */
  readonly attempted?: boolean;
  /** 工具已经进入真实动作，但终态不足以确认副作用是否完整发生。 */
  readonly resultUnknown?: boolean;
  /** 桌面工具要求调用方在继续前核查实际结果。 */
  readonly recheckRequired?: boolean;
  readonly denied?: boolean;
  readonly blocked?: boolean;
  readonly cancelled?: boolean;
  readonly code?: string;
  readonly originalCode?: string;
  readonly mutated?: boolean;
  readonly changedFiles?: number;
  readonly mutatedPaths?: readonly string[];
  readonly fileSummary?: string;
  readonly content: string;
  readonly exitCode?: number | null;
  readonly firstError?: string | null;
  readonly failure?: {
    readonly code: string;
    readonly message: string;
  };
  readonly correlation?: WorkflowToolCorrelation;
  readonly raw?: unknown;
}

export interface WorkflowToolCorrelation {
  readonly runId: string;
  readonly parentOperationId?: string;
  readonly stepId: string;
  readonly stepOperationId: string;
  readonly attempt: number;
}

export type WorkflowToolDispatchFn = (
  call: WorkflowToolCall,
  signal: AbortSignal,
  correlation?: WorkflowToolCorrelation,
  /** 授权通过且即将进入真实桌面分发时调用，用于区分拒绝与已启动操作。 */
  onDispatchStart?: () => void,
  /** 本次运行固定的不透明上下文，执行器原样转发，不读取或改写。 */
  runContext?: unknown,
) => Promise<WorkflowToolReceipt>;

export interface WorkflowStepExecutionOutput {
  readonly ok: boolean;
  readonly toolName: string;
  readonly output: string;
  readonly exitCode: number | null;
  readonly durationMs: number;
  readonly attempted: boolean;
  readonly correlation: WorkflowToolCorrelation;
  readonly toolOperationId?: string;
  readonly mutated?: boolean;
  readonly changedFiles?: number;
  readonly mutatedPaths?: readonly string[];
  readonly fileSummary?: string;
  readonly raw?: unknown;
}

export class WorkflowStepExecutionError extends Error {
  /** 有效终态错误码；真实分发后的失败固定为 RESULT_UNKNOWN。 */
  readonly code: string;
  /** 工具或执行器返回的原始错误码。 */
  readonly originalCode: string;
  readonly toolName: string;
  readonly exitCode: number | null;
  readonly output: string;
  readonly attempted: boolean;
  readonly retryable: boolean;
  readonly denied: boolean;
  readonly blocked: boolean;
  readonly cancelled: boolean;
  readonly resultUnknown: boolean;
  readonly recheckRequired: boolean;
  readonly toolOperationId?: string;
  readonly mutated?: boolean;
  readonly changedFiles?: number;
  readonly mutatedPaths: readonly string[];
  readonly fileSummary?: string;
  readonly raw?: unknown;

  constructor(options: {
    readonly message: string;
    readonly code: string;
    readonly toolName: string;
    readonly exitCode?: number | null;
    readonly output?: string;
    readonly attempted?: boolean;
    readonly retryable?: boolean;
    readonly resultUnknown?: boolean;
    readonly recheckRequired?: boolean;
    readonly denied?: boolean;
    readonly blocked?: boolean;
    readonly cancelled?: boolean;
    readonly originalCode?: string;
    readonly toolOperationId?: string;
    readonly mutated?: boolean;
    readonly changedFiles?: number;
    readonly mutatedPaths?: readonly string[];
    readonly fileSummary?: string;
    readonly raw?: unknown;
  }) {
    super(options.message);
    this.name = "WorkflowStepExecutionError";
    const originalCode = options.originalCode ?? options.code;
    this.originalCode = originalCode;
    this.toolName = options.toolName;
    this.exitCode = options.exitCode ?? null;
    this.output = options.output ?? options.message;
    this.denied = options.denied === true;
    this.blocked = options.blocked === true;
    this.cancelled = options.cancelled === true;
    this.attempted = this.denied ? false : options.attempted === true;
    const forceUnknown =
      options.resultUnknown === true ||
      options.recheckRequired === true ||
      (this.attempted && !this.denied);
    this.code = forceUnknown ? "RESULT_UNKNOWN" : options.code;
    // 重试必须由调用方显式声明；真实分发后的副作用默认不可重放。
    this.retryable = options.retryable === true && !this.attempted;
    this.recheckRequired = forceUnknown;
    this.resultUnknown = forceUnknown;
    this.toolOperationId = options.toolOperationId;
    this.mutated = options.mutated;
    this.changedFiles = options.changedFiles;
    this.mutatedPaths = options.mutatedPaths ?? [];
    this.fileSummary = options.fileSummary;
    this.raw = options.raw;
  }
}

export interface WorkflowToolValidationResult {
  readonly allowed: boolean;
  readonly code?: string;
  readonly message?: string;
}

export interface CreateDesktopWorkflowExecutorOptions {
  readonly dispatchTool: WorkflowToolDispatchFn;
  /** 与 Agent 运行时一致的静态能力/参数校验；在第一步执行前检查全部步骤。 */
  readonly validateToolCall?: (
    call: WorkflowToolCall,
  ) => WorkflowToolValidationResult;
  /** 整次 Workflow 的实时运行门禁，例如 Ask/Plan 与缺少工作区。 */
  readonly validateRun?: () => WorkflowToolValidationResult;
}

const SUPPORTED_BROWSER_STEP_KINDS = new Set([
  "browser",
  "browser_navigate",
  "browser_eval",
  "browser_check",
]);

const READ_ONLY_TOOL_TYPES = new Set([
  "read_file",
  "machine",
  "web_fetch",
]);

function asRecord(value: unknown): Record<string, unknown> | undefined {
  return value !== null && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : undefined;
}

function uniquePaths(values: readonly string[]): readonly string[] {
  const out: string[] = [];
  for (const value of values) {
    const clean = value.trim();
    if (clean && !out.includes(clean)) out.push(clean);
  }
  return out;
}

function allowedTargetsForStep(
  step: WorkflowStepExecContext["step"],
): readonly string[] {
  const targets = [...step.writeTargets];
  if (
    step.writable &&
    step.scope.length > 0 &&
    (step.writeScopeExplicit || step.writeScope.length > 0)
  ) {
    targets.push(...step.scope);
  }
  return uniquePaths(targets);
}

function describeMappedStep(
  step: WorkflowStepExecContext["step"],
  mapped: WorkflowToolCall | { readonly reportOnly: true },
): {
  readonly effect: "read" | "write" | "command";
  readonly toolName: string;
  readonly targets: readonly string[];
  readonly mutationExpected: boolean;
} {
  if ("reportOnly" in mapped) {
    return {
      effect: "read",
      toolName: "report",
      targets: [],
      mutationExpected: false,
    };
  }
  const toolName = mapped.type;
  const targets = allowedTargetsForStep(step);
  const effect =
    READ_ONLY_TOOL_TYPES.has(toolName)
      ? "read"
      : step.writable && toolName === "subagent"
        ? "write"
        : "command";
  return {
    effect,
    toolName,
    targets,
    mutationExpected: step.writeTargets.length > 0 || step.writable,
  };
}

function booleanField(
  record: Record<string, unknown> | undefined,
  key: string,
): boolean | undefined {
  return typeof record?.[key] === "boolean"
    ? (record[key] as boolean)
    : undefined;
}

function stringField(
  record: Record<string, unknown> | undefined,
  key: string,
): string | undefined {
  const value = record?.[key];
  return typeof value === "string" && value.trim()
    ? value.trim()
    : undefined;
}

interface NormalizedToolReceipt {
  readonly status?: string;
  readonly attempted?: boolean;
  readonly denied: boolean;
  readonly blocked: boolean;
  readonly cancelled: boolean;
  readonly resultUnknown: boolean;
  readonly recheckRequired: boolean;
  readonly originalCode?: string;
  readonly failureCode?: string;
  readonly failureMessage?: string;
  readonly evidence: WorkflowMutationEvidence;
}

function normalizeToolReceipt(receipt: WorkflowToolReceipt): NormalizedToolReceipt {
  const raw = asRecord(receipt.raw);
  const rawFailure = asRecord(raw?.failure);
  const status = receipt.status ?? stringField(raw, "status");
  const denied =
    receipt.denied === true ||
    booleanField(raw, "denied") === true ||
    status === "denied";
  const cancelled =
    receipt.cancelled === true ||
    booleanField(raw, "cancelled") === true ||
    status === "cancelled";
  const blocked =
    receipt.blocked === true || booleanField(raw, "blocked") === true;
  const attempted =
    typeof receipt.attempted === "boolean"
      ? receipt.attempted
      : booleanField(raw, "attempted");
  const resultUnknown =
    receipt.resultUnknown === true ||
    booleanField(raw, "resultUnknown") === true;
  const recheckRequired =
    receipt.recheckRequired === true ||
    booleanField(raw, "recheckRequired") === true;
  const failureCode =
    receipt.failure?.code ??
    stringField(rawFailure, "code");
  const failureMessage =
    receipt.failure?.message ??
    stringField(rawFailure, "message");
  const originalCode =
    receipt.originalCode ??
    stringField(raw, "originalCode") ??
    stringField(rawFailure, "originalCode") ??
    receipt.code ??
    failureCode;
  const evidence = extractWorkflowMutationEvidence(receipt, receipt.raw);
  return {
    status,
    attempted,
    denied,
    blocked,
    cancelled,
    resultUnknown,
    recheckRequired,
    originalCode,
    failureCode,
    failureMessage,
    evidence,
  };
}

function withWriteEvidence(
  descriptor: ReturnType<typeof describeMappedStep>,
  evidence: WorkflowMutationEvidence,
  attempted: boolean,
): { readonly evidence: WorkflowMutationEvidence; readonly recheckRequired: boolean } {
  if (!descriptor.mutationExpected || !attempted) {
    return { evidence, recheckRequired: false };
  }
  if (evidence.mutated === false) {
    return { evidence, recheckRequired: false };
  }
  const hasSummary =
    Boolean(evidence.fileSummary) ||
    (evidence.mutatedPaths?.length ?? 0) > 0 ||
    evidence.changedFiles !== undefined;
  return {
    evidence: mergeWorkflowMutationEvidence(evidence),
    recheckRequired: !hasSummary,
  };
}

function approvalContextFields(
  step: WorkflowStepExecContext["step"],
): Record<string, unknown> {
  return {
    // 字段存在本身表示“显式约束”，包括显式空数组；缺省时由命令沙箱保留旧语义。
    ...(step.writeScopeExplicit
      ? { writeScope: [...step.writeScope] }
      : {}),
    ...(step.writeTargets.length > 0
      ? { writeTargets: [...step.writeTargets] }
      : {}),
  };
}

function buildToolCallForStep(ctx: WorkflowStepExecContext): WorkflowToolCall | { readonly reportOnly: true } {
  const { step } = ctx;
  const kind = step.kind.trim().toLowerCase();
  const approvalFields = approvalContextFields(step);

  if (kind === "report") {
    return { reportOnly: true };
  }

  if (kind === "run") {
    const command = step.command?.trim();
    if (!command) {
      throw new WorkflowStepExecutionError({
        code: "MISSING_COMMAND",
        toolName: "task_run_capture",
        message: `步骤「${step.id}」(kind=run) 缺少 command 字段，无法执行。`,
      });
    }
    return {
      type: "task_run_capture",
      command,
      cwd: ".",
      timeoutSecs: Math.max(1, Math.ceil(step.timeoutMs / 1000)),
      ...approvalFields,
    };
  }

  if (kind === "check") {
    const command = step.command?.trim();
    if (command) {
      return {
        type: "task_run_capture",
        command,
        cwd: ".",
        timeoutSecs: Math.max(1, Math.ceil(step.timeoutMs / 1000)),
        ...approvalFields,
      };
    }
    const expr = step.expr?.trim();
    if (expr) {
      if (expr.startsWith("browser:")) {
        return {
          type: "browser_check",
          script: expr.slice("browser:".length).trim() || undefined,
        };
      }
      if (expr.startsWith("machine:")) {
        return {
          type: "machine",
          action: expr.slice("machine:".length).trim() || "overview",
        };
      }
      if (/^https?:\/\//i.test(expr)) {
        return {
          type: "web_fetch",
          url: expr,
        };
      }
      return {
        type: "task_run_capture",
        command: expr,
        cwd: ".",
        timeoutSecs: Math.max(1, Math.ceil(step.timeoutMs / 1000)),
        ...approvalFields,
      };
    }
    throw new WorkflowStepExecutionError({
      code: "MISSING_CHECK_TARGET",
      toolName: "check",
      message: `步骤「${step.id}」(kind=check) 缺少 command 或 expr，无法执行检查。`,
    });
  }

  if (kind === "read" || kind === "read_file" || kind === "file_read") {
    const path = (step.command || step.expr || "").trim();
    if (!path) {
      throw new WorkflowStepExecutionError({
        code: "MISSING_PATH",
        toolName: "read_file",
        message: `步骤「${step.id}」(kind=${step.kind}) 缺少目标文件路径。`,
      });
    }
    return { type: "read_file", path, ...approvalFields };
  }

  if (kind === "probe" || kind === "machine") {
    const action = (step.command || step.expr || "overview").trim();
    return { type: "machine", action, ...approvalFields };
  }

  if (SUPPORTED_BROWSER_STEP_KINDS.has(kind)) {
    const commandOrExpression = (step.command || step.expr || "").trim();
    if (kind === "browser") {
      if (/^https?:\/\//i.test(commandOrExpression)) {
        return {
          type: "browser_navigate",
          url: commandOrExpression,
          ...approvalFields,
        };
      }
      return {
        type: "browser_check",
        script: commandOrExpression || undefined,
        ...approvalFields,
      };
    }
    if (kind === "browser_navigate") {
      if (!commandOrExpression) {
        throw new WorkflowStepExecutionError({
          code: "MISSING_URL",
          toolName: "browser_navigate",
          message: `步骤「${step.id}」(kind=browser_navigate) 缺少 url。`,
        });
      }
      return {
        type: "browser_navigate",
        url: commandOrExpression,
        ...approvalFields,
      };
    }
    if (kind === "browser_eval") {
      return {
        type: "browser_eval",
        script: commandOrExpression,
        ...approvalFields,
      };
    }
    if (kind === "browser_check") {
      return {
        type: "browser_check",
        script: commandOrExpression || undefined,
        ...approvalFields,
      };
    }
    return {
      type: kind,
      command: commandOrExpression || undefined,
      ...approvalFields,
    };
  }

  if (kind === "delegate" || kind === "subagent") {
    const prompt = (step.prompt || step.command || step.name || "").trim();
    if (!prompt) {
      throw new WorkflowStepExecutionError({
        code: "MISSING_PROMPT",
        toolName: "subagent",
        message: `步骤「${step.id}」(kind=${step.kind}) 缺少 prompt。`,
      });
    }
    return {
      type: "subagent",
      prompt,
      ...(step.role ? { role: step.role } : {}),
      scope: [...step.scope],
      writable: step.writable,
      ...(step.isolation ? { isolation: step.isolation } : {}),
      ...approvalFields,
    };
  }

  throw new WorkflowStepExecutionError({
    code: "UNSUPPORTED_STEP_KIND",
    toolName: kind || "unknown",
    message:
      `不支持的工作流步骤类型「${step.kind}」。` +
      "支持 report / run / check / read / probe / machine / delegate / subagent / browser_navigate / browser_eval / browser_check。",
  });
}

/**
 * 创建将声明式 Workflow 步骤路由到真实桌面工具分发器的执行器。
 */
export function createDesktopWorkflowExecutor(
  options: CreateDesktopWorkflowExecutorOptions,
): WorkflowStepExecutor {
  const executor: WorkflowStepExecutor = async (
    ctx: WorkflowStepExecContext,
  ): Promise<WorkflowStepExecutionOutput> => {
    const startedAt = Date.now();
    const mapped = buildToolCallForStep(ctx);
    const descriptor = describeMappedStep(ctx.step, mapped);
    const correlation: WorkflowToolCorrelation = {
      runId: ctx.runId,
      ...(ctx.parentOperationId ? { parentOperationId: ctx.parentOperationId } : {}),
      stepId: ctx.step.id,
      stepOperationId: ctx.operationId,
      attempt: ctx.attempt,
    };

    if ("reportOnly" in mapped) {
      const summary = ctx.step.template?.trim()
        ? ctx.step.template
        : JSON.stringify(ctx.results, null, 2);
      return {
        ok: true,
        toolName: "report",
        output: summary,
        exitCode: 0,
        durationMs: Date.now() - startedAt,
        attempted: false,
        correlation,
        raw: ctx.results,
      };
    }

    for (const target of descriptor.targets) {
      ctx.assertWriteAllowed(target);
    }

    const receipt = await options.dispatchTool(
      mapped,
      ctx.signal,
      correlation,
      ctx.markAttempted,
      ctx.runContext,
    );
    const durationMs = Date.now() - startedAt;
    const toolName = receipt.toolName || mapped.type;
    const normalized = normalizeToolReceipt(receipt);
    const attempted =
      normalized.attempted ??
      !(normalized.denied || normalized.blocked);
    const mutation = withWriteEvidence(
      descriptor,
      normalized.evidence,
      attempted,
    );

    if (!receipt.ok) {
      throw new WorkflowStepExecutionError({
        code: normalized.originalCode ?? "STEP_TOOL_FAILED",
        originalCode: normalized.originalCode,
        toolName,
        exitCode: receipt.exitCode ?? null,
        output: receipt.content,
        attempted,
        retryable: false,
        denied: normalized.denied,
        blocked: normalized.blocked,
        cancelled: normalized.cancelled,
        resultUnknown: normalized.resultUnknown,
        recheckRequired: normalized.recheckRequired || mutation.recheckRequired,
        toolOperationId: receipt.operationId,
        mutated: mutation.evidence.mutated,
        changedFiles: mutation.evidence.changedFiles,
        mutatedPaths: mutation.evidence.mutatedPaths,
        fileSummary: mutation.evidence.fileSummary,
        raw: receipt.raw,
        message:
          normalized.failureMessage ||
          receipt.firstError ||
          receipt.content ||
          `步骤「${ctx.step.id}」工具 ${toolName} 执行失败`,
      });
    }

    if (
      normalized.resultUnknown ||
      normalized.recheckRequired ||
      mutation.recheckRequired
    ) {
      throw new WorkflowStepExecutionError({
        code: normalized.originalCode ?? "WRITE_RESULT_UNVERIFIED",
        originalCode: normalized.originalCode,
        toolName,
        exitCode: receipt.exitCode ?? null,
        output: receipt.content,
        attempted,
        retryable: false,
        resultUnknown: true,
        recheckRequired: true,
        toolOperationId: receipt.operationId,
        mutated: mutation.evidence.mutated,
        changedFiles: mutation.evidence.changedFiles,
        mutatedPaths: mutation.evidence.mutatedPaths,
        fileSummary: mutation.evidence.fileSummary,
        raw: receipt.raw,
        message:
          receipt.content ||
          `步骤「${ctx.step.id}」工具 ${toolName} 已返回，但缺少可核验终态，需先核查。`,
      });
    }

    return {
      ok: true,
      toolName,
      output: receipt.content,
      exitCode: receipt.exitCode ?? null,
      durationMs,
      attempted,
      correlation: receipt.correlation ?? correlation,
      ...(receipt.operationId ? { toolOperationId: receipt.operationId } : {}),
      ...(mutation.evidence.mutated !== undefined
        ? { mutated: mutation.evidence.mutated }
        : {}),
      ...(mutation.evidence.changedFiles !== undefined
        ? { changedFiles: mutation.evidence.changedFiles }
        : {}),
      ...(mutation.evidence.mutatedPaths?.length
        ? { mutatedPaths: mutation.evidence.mutatedPaths }
        : {}),
      ...(mutation.evidence.fileSummary
        ? { fileSummary: mutation.evidence.fileSummary }
        : {}),
      raw: receipt.raw,
    };
  };
  executor.validateRun = () => {
    const validation = options.validateRun?.();
    if (validation && !validation.allowed) {
      throw new WorkflowStepExecutionError({
        code: validation.code ?? "WORKFLOW_RUN_DENIED",
        toolName: "workflow",
        attempted: false,
        retryable: false,
        blocked: true,
        message: validation.message ?? "当前上下文不允许执行 Workflow，未执行。",
      });
    }
  };
  executor.describeStep = (step) => {
    const mapped = buildToolCallForStep({ step } as WorkflowStepExecContext);
    return describeMappedStep(step, mapped);
  };
  executor.validateStep = (step) => {
    const mapped = buildToolCallForStep({ step } as WorkflowStepExecContext);
    if ("reportOnly" in mapped) return;
    const validation = options.validateToolCall?.(mapped);
    if (validation && !validation.allowed) {
      throw new WorkflowStepExecutionError({
        code: validation.code ?? "WORKFLOW_STEP_PREFLIGHT_DENIED",
        toolName: mapped.type,
        attempted: false,
        retryable: false,
        blocked: true,
        message:
          validation.message ??
          `步骤「${step.id}」未通过能力或参数预检。`,
      });
    }
  };
  return executor;
}
