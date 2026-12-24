import type {
  TestFlowToolHandlerRequest,
  TestFlowToolHandlerResult,
} from "../features/agent";
import {
  parseTestFlowArgs,
  type TestFlowToolCommand,
} from "../features/agent/testFlowToolCapability";
import { isNetworkApproved } from "../core/security/internalCallMetadata";
import {
  readApprovedTestFlowExecution,
  type TestFlowApprovedExecution,
} from "../features/workflow/testFlowApprovedExecution";

export interface TestFlowToolExecutionRequest extends TestFlowToolCommand {
  readonly operationId: string;
  readonly workspaceRoot: string | null;
  readonly sessionId: string | null;
  readonly networkApproved?: boolean;
  readonly approvedExecution?: TestFlowApprovedExecution;
  readonly signal: AbortSignal;
}

export type TestFlowToolExecutor = (
  request: TestFlowToolExecutionRequest,
) => Promise<TestFlowToolHandlerResult>;

function failed(
  code: string,
  message: string,
  attempted = false,
): TestFlowToolHandlerResult {
  return { ok: false, code, content: message, attempted };
}

/**
 * Agent `test_flow` 到宿主真实执行器的薄适配层。
 * 这里再次校验参数，防止绕过能力门禁直接调用 handler；项目与会话只从宿主 getter 读取，
 * 不接受模型在参数中指定。
 */
export function createTestFlowAgentToolHandler(options: {
  readonly execute: TestFlowToolExecutor;
  readonly getWorkspaceRoot?: () => string | null | undefined;
  readonly getSessionId?: () => string | null | undefined;
}): (
  request: TestFlowToolHandlerRequest,
) => Promise<TestFlowToolHandlerResult> {
  return async ({ raw, call, operationId, signal }) => {
    if (signal.aborted) {
      return {
        ok: false,
        cancelled: true,
        attempted: false,
        content: "test_flow 调用已取消，未执行。",
      };
    }
    const parsed = parseTestFlowArgs(raw);
    if (!parsed.allowed) {
      return failed(parsed.code, parsed.message);
    }
    const approvedExecution = readApprovedTestFlowExecution(call);
    if (
      parsed.command.action !== "list" &&
      parsed.command.action !== "show" &&
      !approvedExecution
    ) {
      return failed(
        "TEST_FLOW_APPROVAL_CONTEXT_UNAVAILABLE",
        "缺少已批准的 test_flow 执行快照，未执行。",
      );
    }

    let workspaceRoot: string | null;
    let sessionId: string | null;
    try {
      workspaceRoot = options.getWorkspaceRoot?.() ?? null;
      sessionId = options.getSessionId?.() ?? null;
    } catch {
      return failed(
        "TEST_FLOW_CONTEXT_UNAVAILABLE",
        "无法确认当前会话与项目，test_flow 未执行。",
      );
    }
    if (!workspaceRoot) {
      return failed(
        "TEST_FLOW_WORKSPACE_REQUIRED",
        "test_flow 只能在已打开的隔离项目内运行，当前没有工作区，未执行。",
      );
    }

    try {
      return await options.execute({
        ...parsed.command,
        operationId,
        workspaceRoot,
        sessionId,
        networkApproved: isNetworkApproved(call),
        ...(approvedExecution ? { approvedExecution } : {}),
        signal,
      });
    } catch (error) {
      if (signal.aborted) {
        return {
          ok: false,
          cancelled: true,
          attempted: true,
          content: "test_flow 执行时已取消，结果请以宿主回执为准。",
        };
      }
      return failed(
        "TEST_FLOW_EXECUTION_ERROR",
        `test_flow 执行器异常：${error instanceof Error ? error.message : String(error)}`,
        true,
      );
    }
  };
}
