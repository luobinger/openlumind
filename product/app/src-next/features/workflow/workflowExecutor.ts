/**
 * 桌面端真实 Workflow 步骤执行器（纯 TS，脱离 React）。
 * 依赖边界：禁止跨 feature 导入 `features/agent`，通过结构化端口 `WorkflowToolDispatchFn`
 * 接收 `desktopToolDispatch`（由 `app/` 层统一装配），零模拟执行、零假成功。
 */

import type { WorkflowStepExecContext, WorkflowStepExecutor } from "./workflowRunner";

export interface WorkflowToolCall {
  readonly type: string;
  readonly [key: string]: unknown;
}

export interface WorkflowToolReceipt {
  readonly ok: boolean;
  readonly toolName?: string;
  readonly content: string;
  readonly exitCode?: number | null;
  readonly firstError?: string | null;
  readonly failure?: {
    readonly code: string;
    readonly message: string;
  };
  readonly raw?: unknown;
}

export type WorkflowToolDispatchFn = (
  call: WorkflowToolCall,
  signal: AbortSignal,
) => Promise<WorkflowToolReceipt>;

export interface WorkflowStepExecutionOutput {
  readonly ok: boolean;
  readonly toolName: string;
  readonly output: string;
  readonly exitCode: number | null;
  readonly durationMs: number;
  readonly raw?: unknown;
}

export class WorkflowStepExecutionError extends Error {
  readonly code: string;
  readonly toolName: string;
  readonly exitCode: number | null;
  readonly output: string;

  constructor(options: {
    readonly message: string;
    readonly code: string;
    readonly toolName: string;
    readonly exitCode?: number | null;
    readonly output?: string;
  }) {
    super(options.message);
    this.name = "WorkflowStepExecutionError";
    this.code = options.code;
    this.toolName = options.toolName;
    this.exitCode = options.exitCode ?? null;
    this.output = options.output ?? options.message;
  }
}

export interface CreateDesktopWorkflowExecutorOptions {
  readonly dispatchTool: WorkflowToolDispatchFn;
}

function buildToolCallForStep(ctx: WorkflowStepExecContext): WorkflowToolCall | { readonly reportOnly: true } {
  const { step } = ctx;
  const kind = step.kind.trim().toLowerCase();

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
      timeoutSecs: Math.max(1, Math.ceil(step.timeoutMs / 1000)),
    };
  }

  if (kind === "check") {
    const command = step.command?.trim();
    if (command) {
      return {
        type: "task_run_capture",
        command,
        timeoutSecs: Math.max(1, Math.ceil(step.timeoutMs / 1000)),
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
        timeoutSecs: Math.max(1, Math.ceil(step.timeoutMs / 1000)),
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
    return { type: "read_file", path };
  }

  if (kind === "probe" || kind === "machine") {
    const action = (step.command || step.expr || "overview").trim();
    return { type: "machine", action };
  }

  if (kind === "browser" || kind.startsWith("browser_")) {
    const commandOrExpression = (step.command || step.expr || "").trim();
    if (kind === "browser") {
      if (/^https?:\/\//i.test(commandOrExpression)) {
        return { type: "browser_navigate", url: commandOrExpression };
      }
      return { type: "browser_check", script: commandOrExpression || undefined };
    }
    if (kind === "browser_navigate") {
      if (!commandOrExpression) {
        throw new WorkflowStepExecutionError({
          code: "MISSING_URL",
          toolName: "browser_navigate",
          message: `步骤「${step.id}」(kind=browser_navigate) 缺少 url。`,
        });
      }
      return { type: "browser_navigate", url: commandOrExpression };
    }
    if (kind === "browser_eval") {
      return { type: "browser_eval", script: commandOrExpression };
    }
    if (kind === "browser_check") {
      return { type: "browser_check", script: commandOrExpression || undefined };
    }
    return { type: kind, command: commandOrExpression || undefined };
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
    return { type: "subagent", prompt };
  }

  if (step.command?.trim()) {
    return { type: kind, command: step.command.trim() };
  }

  throw new WorkflowStepExecutionError({
    code: "UNSUPPORTED_STEP_KIND",
    toolName: kind || "unknown",
    message: `不支持的工作流步骤类型「${step.kind}」（未提供可执行 command）。`,
  });
}

/**
 * 创建将声明式 Workflow 步骤路由到真实桌面工具分发器的执行器。
 */
export function createDesktopWorkflowExecutor(
  options: CreateDesktopWorkflowExecutorOptions,
): WorkflowStepExecutor {
  return async (ctx: WorkflowStepExecContext): Promise<WorkflowStepExecutionOutput> => {
    const startedAt = Date.now();
    const mapped = buildToolCallForStep(ctx);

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
        raw: ctx.results,
      };
    }

    const receipt = await options.dispatchTool(mapped, ctx.signal);
    const durationMs = Date.now() - startedAt;
    const toolName = receipt.toolName || mapped.type;

    if (!receipt.ok) {
      throw new WorkflowStepExecutionError({
        code: receipt.failure?.code || "STEP_TOOL_FAILED",
        toolName,
        exitCode: receipt.exitCode ?? null,
        output: receipt.content,
        message:
          receipt.failure?.message ||
          receipt.firstError ||
          receipt.content ||
          `步骤「${ctx.step.id}」工具 ${toolName} 执行失败`,
      });
    }

    return {
      ok: true,
      toolName,
      output: receipt.content,
      exitCode: receipt.exitCode ?? null,
      durationMs,
      raw: receipt.raw,
    };
  };
}
