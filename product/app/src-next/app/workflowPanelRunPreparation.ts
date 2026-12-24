import type { ApprovalRequestContext } from "../core/security/approvalContext";
import type { WorkflowRunContextSnapshot } from "../core/security/workflowRunContext";
import type { AgentToolCall } from "../features/agent";
import type {
  WorkflowPanelRunPreparation,
  WorkflowPanelRunPreparationInput,
  WorkflowPendingCheckResult,
  WorkflowStepExecutor,
} from "../features/workflow";
import { prepareWorkflowApproval } from "./workflowApproval";
import { clearWorkflowRunApproval } from "./workflowApprovalRegistry";
import type { WorkflowToolAuthorization } from "./workflowToolGuard";

export interface CreateWorkflowPanelRunPreparerOptions {
  readonly freezeRunContext: (value: unknown) => WorkflowRunContextSnapshot;
  readonly getRunContext?: () => WorkflowRunContextSnapshot;
  readonly trackPendingAbort?: (abort: (reason: string) => void) => () => void;
  readonly checkPendingConflict?: (
    runContext: WorkflowRunContextSnapshot,
  ) => Promise<WorkflowPendingCheckResult>;
  readonly authorize: (
    call: AgentToolCall,
    signal: AbortSignal,
    approvalContext: ApprovalRequestContext,
    runContext: WorkflowRunContextSnapshot,
  ) => Promise<WorkflowToolAuthorization>;
  readonly getExecutor: () => WorkflowStepExecutor | undefined;
}

export type WorkflowPanelRunPreparer = (
  input: WorkflowPanelRunPreparationInput,
) => Promise<WorkflowPanelRunPreparation>;

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

/**
 * 面板与 Agent 共用顶层预检、能力/审批门禁和运行级授权登记。
 * 只有调用方实际经过人工审批时才登记运行级令牌；自动放行仍由后续步骤逐项复核。
 */
export function createWorkflowPanelRunPreparer(
  options: CreateWorkflowPanelRunPreparerOptions,
): WorkflowPanelRunPreparer {
  return async ({
    runId,
    script,
    args = {},
    runContext,
    signal,
    sourceFile,
    getCurrentScript,
  }) => {
    if (signal.aborted) {
      return {
        allowed: false,
        code: "CANCELLED",
        message: "Workflow 在审批前已取消，未执行。",
      };
    }
    let frozen: WorkflowRunContextSnapshot;
    try {
      frozen = options.freezeRunContext(runContext);
    } catch (error) {
      return {
        allowed: false,
        code: "APPROVAL_CONTEXT_CHANGED",
        message: `Workflow 运行上下文无效：${messageOf(error)}。未执行。`,
      };
    }
    const executor = options.getExecutor();
    if (!executor) {
      return {
        allowed: false,
        code: "WORKFLOW_UNAVAILABLE",
        message: "当前宿主尚未接通 Workflow 执行器，未执行。",
      };
    }
    const prepController = new AbortController();
    const onParentAbort = () =>
      prepController.abort(signal.reason ?? "cancelled");
    signal.addEventListener("abort", onParentAbort, { once: true });
    const untrack =
      options.trackPendingAbort?.((reason) => prepController.abort(reason)) ??
      (() => undefined);
    try {
      const call: AgentToolCall = {
        type: "workflow",
        script,
        args: { ...args },
      };
      const preparation = await prepareWorkflowApproval({
        call,
        script,
        args,
        workspaceRoot: frozen.workspaceRoot ?? "",
        executor,
        runContext: frozen,
        getRunContext: options.getRunContext,
        checkPendingConflict: options.checkPendingConflict,
        sourceFile,
        getCurrentScript,
        initiator: "workflow-panel",
        runId,
      });
      if (prepController.signal.aborted) {
        clearWorkflowRunApproval(runId);
        return {
          allowed: false,
          code: "CANCELLED",
          message: "Workflow 在审批前已取消，未执行。",
        };
      }
      if (!preparation.allowed) {
        return {
          allowed: false,
          code: preparation.code,
          message: preparation.message,
          ...(preparation.pendingRuns?.length
            ? { pendingRuns: preparation.pendingRuns }
            : {}),
        };
      }
      let authorization: WorkflowToolAuthorization;
      try {
        authorization = await options.authorize(
          call,
          prepController.signal,
          preparation.approvalContext,
          frozen,
        );
      } catch (error) {
        clearWorkflowRunApproval(runId);
        return {
          allowed: false,
          code: "WORKFLOW_AUTHORIZATION_ERROR",
          message: `无法完成 Workflow 安全授权：${messageOf(error)}。未执行。`,
        };
      }
      if (prepController.signal.aborted) {
        clearWorkflowRunApproval(runId);
        return {
          allowed: false,
          code: "CANCELLED",
          message: "Workflow 在等待审批时已取消，旧确认失效，未执行。",
        };
      }
      if (!authorization.allowed) {
        clearWorkflowRunApproval(runId);
        return {
          allowed: false,
          code: authorization.receipt.failure?.code ?? "WORKFLOW_DENIED",
          message: authorization.receipt.content,
        };
      }
      const verified = authorization.verifyDispatch?.() ?? authorization;
      if (!verified.allowed) {
        clearWorkflowRunApproval(runId);
        return {
          allowed: false,
          code: verified.receipt.failure?.code ?? "WORKFLOW_DENIED",
          message: verified.receipt.content,
        };
      }
      let recheck: Awaited<ReturnType<typeof preparation.beforeDispatch>>;
      try {
        recheck = await preparation.beforeDispatch(
          prepController.signal,
          verified.approvedByHuman === true,
        );
      } catch (error) {
        clearWorkflowRunApproval(runId);
        return {
          allowed: false,
          code: "APPROVAL_CONTEXT_CHANGED",
          message: `Workflow 审批后无法复核：${messageOf(error)}。未执行。`,
        };
      }
      if (prepController.signal.aborted) {
        clearWorkflowRunApproval(runId);
        return {
          allowed: false,
          code: "CANCELLED",
          message: "Workflow 在审批后、执行前已取消，旧确认失效，未执行。",
        };
      }
      if (!recheck.allowed) {
        clearWorkflowRunApproval(runId);
        return {
          allowed: false,
          code: recheck.code,
          message: recheck.message,
          ...(recheck.pendingRuns?.length
            ? { pendingRuns: recheck.pendingRuns }
            : {}),
        };
      }
      return { allowed: true };
    } finally {
      signal.removeEventListener("abort", onParentAbort);
      untrack();
    }
  };
}
