import type { AgentToolCall } from "../features/agent/evidenceLedger";
import {
  TEST_FLOW_ACTIONS,
  parseTestFlowArgs,
  type TestFlowAction,
} from "../features/agent/testFlowToolCapability";
import type {
  TestFlowActionResult,
  TestFlowRequest,
  TestFlowService,
} from "../features/workflow/testFlowService";
import { readApprovedTestFlowExecution } from "../features/workflow/testFlowApprovedExecution";
import type { ApprovalRequestContext } from "../core/security/approvalContext";
import type { WorkflowRunContextSnapshot } from "../core/security/workflowRunContext";
import { prepareTestFlowApproval } from "./testFlowApproval";
import type {
  WorkflowToolAuthorization,
  WorkflowToolContext,
} from "./workflowToolGuard";

export type TestFlowPanelExecutionPort = Pick<TestFlowService, "execute">;
type TestFlowPanelApprovalService = Pick<
  TestFlowService,
  "execute" | "store"
>;

export interface CreateAuthorizedTestFlowPanelExecutorOptions {
  readonly getContext: () => WorkflowToolContext;
  readonly getRunContext?: () => WorkflowRunContextSnapshot;
  readonly trackPendingAbort?: (abort: (reason: string) => void) => () => void;
  readonly resolveService: (
    workspaceRoot: string,
  ) => TestFlowPanelApprovalService | null;
  readonly authorize: (
    call: AgentToolCall,
    signal: AbortSignal,
    approvalContext?: ApprovalRequestContext,
    runContext?: WorkflowRunContextSnapshot,
  ) => Promise<WorkflowToolAuthorization>;
}

function actionOf(value: unknown): TestFlowAction | "unknown" {
  const normalized = String(value ?? "").trim().toLowerCase();
  return (TEST_FLOW_ACTIONS as readonly string[]).includes(normalized)
    ? (normalized as TestFlowAction)
    : "unknown";
}

function failure(
  action: TestFlowAction | "unknown",
  code: string,
  content: string,
): TestFlowActionResult {
  return {
    ok: false,
    action,
    code,
    content,
    attempted: false,
    mutated: false,
  };
}

function contextKey(context: WorkflowToolContext): string {
  return JSON.stringify([
    context.mode,
    context.sessionId,
    context.workspaceRoot,
  ]);
}

/**
 * 面板调用 `test_flow` 时与 Agent 共用能力门禁、审批和实时上下文校验。
 * 参数先校验，避免在审批后才暴露不支持字段；获批后绑定到发起时的项目服务。
 */
export function createAuthorizedTestFlowPanelExecutor(
  options: CreateAuthorizedTestFlowPanelExecutorOptions,
): TestFlowPanelExecutionPort {
  return {
    async execute(
      request: TestFlowRequest,
      runOptions: {
        readonly signal?: AbortSignal;
        readonly context?: {
          readonly workspaceRoot: string;
          readonly sessionId: string;
        };
      } = {},
    ): Promise<TestFlowActionResult> {
      const action = actionOf(request?.action);
      const signal = runOptions.signal ?? new AbortController().signal;
      if (signal.aborted) {
        return failure(action, "TEST_FLOW_CANCELLED", "test_flow 运行前已取消，未执行。");
      }

      // 面板请求不带模型侧的 type 字段；补齐宿主已知的工具名后再走与 Agent
      // 相同的严格参数解析，避免合法面板动作被误判为缺少 action。
      const parsed = parseTestFlowArgs({ ...request, type: "test_flow" });
      if (!parsed.allowed) {
        return failure(action, parsed.code, parsed.message);
      }

      let context: WorkflowToolContext;
      try {
        context = options.getContext();
      } catch {
        return failure(
          parsed.command.action,
          "TEST_FLOW_CONTEXT_UNAVAILABLE",
          "无法确认当前会话与项目，test_flow 未执行。",
        );
      }
      if (!context.workspaceRoot) {
        return failure(
          parsed.command.action,
          "TEST_FLOW_WORKSPACE_REQUIRED",
          "test_flow 只能在已打开的隔离项目内运行，当前没有工作区，未执行。",
        );
      }
      if (
        runOptions.context &&
        (runOptions.context.workspaceRoot !== context.workspaceRoot ||
          runOptions.context.sessionId !== context.sessionId)
      ) {
        return failure(
          parsed.command.action,
          "APPROVAL_CONTEXT_CHANGED",
          "面板显示的会话或项目与实时宿主不一致，test_flow 未执行；请等待切换完成或重试。",
        );
      }

      const service = options.resolveService(context.workspaceRoot);
      if (!service) {
        return failure(
          parsed.command.action,
          "TEST_FLOW_UNAVAILABLE",
          "当前桌面宿主尚未接通 test_flow 执行器，未执行。",
        );
      }

      let frozenRunContext: WorkflowRunContextSnapshot | undefined;
      if (options.getRunContext) {
        try {
          frozenRunContext = options.getRunContext();
        } catch {
          return failure(
            parsed.command.action,
            "TEST_FLOW_CONTEXT_UNAVAILABLE",
            "无法确认当前会话、项目或安全策略，test_flow 未执行。",
          );
        }
      }

      const call: AgentToolCall = {
        ...parsed.command,
        type: "test_flow",
      };
      const prepController = new AbortController();
      const onParentAbort = () =>
        prepController.abort(signal.reason ?? "cancelled");
      signal.addEventListener("abort", onParentAbort, { once: true });
      const untrack =
        options.trackPendingAbort?.((reason) => prepController.abort(reason)) ??
        (() => undefined);
      let approvedExecution: ReturnType<typeof readApprovedTestFlowExecution>;
      let networkApproved = false;
      try {
        const preparation = await prepareTestFlowApproval({
          service,
          request: { ...parsed.command },
          workspaceRoot: context.workspaceRoot,
          call,
          initiator: "test-flow-panel",
          ...(frozenRunContext
            ? {
                runContext: frozenRunContext,
                getRunContext: options.getRunContext,
              }
            : {}),
        });
        if (prepController.signal.aborted) {
          return failure(
            parsed.command.action,
            "TEST_FLOW_CANCELLED",
            "test_flow 在审批前已取消，未执行。",
          );
        }
        if (preparation && !preparation.allowed) {
          return failure(
            parsed.command.action,
            preparation.code,
            preparation.message,
          );
        }
        approvedExecution = readApprovedTestFlowExecution(call);
        if (preparation?.allowed && !approvedExecution) {
          return failure(
            parsed.command.action,
            "TEST_FLOW_APPROVAL_CONTEXT_UNAVAILABLE",
            "无法固定已批准的 test_flow 执行内容，未执行。",
          );
        }
        let authorization: WorkflowToolAuthorization;
        try {
          authorization = await options.authorize(
            call,
            prepController.signal,
            preparation?.allowed
              ? preparation.approvalContext
              : undefined,
            frozenRunContext,
          );
        } catch {
          return failure(
            parsed.command.action,
            "TEST_FLOW_AUTHORIZATION_ERROR",
            "无法完成 test_flow 安全授权，未执行。",
          );
        }
        if (prepController.signal.aborted) {
          return failure(
            parsed.command.action,
            "TEST_FLOW_CANCELLED",
            "test_flow 在等待审批时已取消，旧确认失效，未执行。",
          );
        }
        if (!authorization.allowed) {
          const code = authorization.receipt.failure?.code ?? "TEST_FLOW_DENIED";
          return failure(parsed.command.action, code, authorization.receipt.content);
        }
        let current: WorkflowToolContext;
        try {
          current = options.getContext();
        } catch {
          return failure(
            parsed.command.action,
            "APPROVAL_CONTEXT_CHANGED",
            "执行前无法确认当前上下文，test_flow 未执行。",
          );
        }
        if (contextKey(current) !== contextKey(context)) {
          return failure(
            parsed.command.action,
            "APPROVAL_CONTEXT_CHANGED",
            "授权期间会话、项目或执行模式已变化，旧确认失效，test_flow 未执行。",
          );
        }
        if (preparation?.allowed && preparation.beforeDispatch) {
          const recheck = await preparation.beforeDispatch(prepController.signal);
          if (prepController.signal.aborted) {
            return failure(
              parsed.command.action,
              "TEST_FLOW_CANCELLED",
              "test_flow 在审批后、执行前已取消，旧确认失效，未执行。",
            );
          }
          if (!recheck.allowed) {
            return failure(
              parsed.command.action,
              recheck.code,
              recheck.message,
            );
          }
        }
        const verified =
          authorization.verifyDispatch?.() ?? authorization;
        if (!verified.allowed) {
          const code = verified.receipt.failure?.code ?? "TEST_FLOW_DENIED";
          return failure(
            parsed.command.action,
            code,
            verified.receipt.content,
          );
        }
        networkApproved = verified.networkApproved === true;
      } finally {
        signal.removeEventListener("abort", onParentAbort);
        untrack();
      }
      return service.execute(
        { ...parsed.command },
        {
          signal,
          ...(approvedExecution ? { approvedExecution } : {}),
          ...(networkApproved
            ? { networkApproved: true }
            : {}),
        },
      );
    },
  };
}
