/** 桌面工具和审批装配。单独保留纯 TS 入口，确保可验收到真实分发器和审批队列。 */
import type { GatewayClient } from "../core/gateway";
import { evaluateSecurityGates, type GateDecision } from "../core/security";
import {
  createDesktopToolDispatch,
  createGatewaySubagentModelProvider,
  createSubagentRunner,
  summarizeToolArgs,
  type AgentToolCall,
  type DesktopToolIpcPorts,
  type KnowledgeSearchClient,
  type TestFlowToolHandlerRequest,
  type TestFlowToolHandlerResult,
  type WorkflowToolHandlerRequest,
  type WorkflowToolHandlerResult,
} from "../features/agent";
import type { AgentApprovalOptions } from "../features/agent/approvalPolicy";
import { isSubagentForbiddenTool } from "../features/agent/subagentRuntime";
import type {
  ApprovalRequestContext,
  ApprovalRequestCorrelation,
  ApprovalRequestView,
} from "../features/chat";
import type { AskUserQueueController } from "./askUserQueue";

// 网关 run_subagent 合同限定为只读。声明和实际派发使用同一白名单，递归时继续生效。
const SUBAGENT_TOOLS = new Set([
  "run_subagent", "subagent", "read_file", "read", "list_dir", "read_dir",
  "find_files", "list_project_files", "search", "web_search", "web_fetch", "machine",
]);

export function createDesktopAgent(options: {
  gatewayClient: Pick<GatewayClient, "streamChatCompletions"> &
    Partial<Pick<GatewayClient, "searchKnowledge">>;
  ipcPorts: DesktopToolIpcPorts;
  resolveModel: () => string | null;
  getWorkspaceRoot: () => string | null;
  getSessionId?: () => string | null | undefined;
  readSecuritySettings?: AgentApprovalOptions["readSecuritySettings"];
  requestApproval: ApprovalQueueController["requestApproval"];
  resolveMcpToolName?: (publicName: string) => { server: string; tool: string } | null;
  /** 真实交互宿主：只有传入问题卡队列时主 Agent 的 ask_user 才可提问。 */
  askUserQueue?: AskUserQueueController;
  getCommitAttribution?: () => boolean;
  runWorkflowTool?: (
    request: WorkflowToolHandlerRequest,
  ) => Promise<WorkflowToolHandlerResult>;
  runTestFlowTool?: (
    request: TestFlowToolHandlerRequest,
  ) => Promise<TestFlowToolHandlerResult>;
}) {
  const { gatewayClient, ipcPorts, resolveModel, getWorkspaceRoot, requestApproval } = options;
  const modelProvider = createGatewaySubagentModelProvider(gatewayClient, SUBAGENT_TOOLS);
  const subagentRunner = createSubagentRunner({
    gatewayClient,
    modelProvider,
    resolveModel,
    resolveWorkspaceRoots: () => {
      const root = getWorkspaceRoot();
      return root ? [root] : [];
    },
    // 子代理保持既有只读权限，不继承主会话交互宿主；即使绕过门禁也拒绝弹提问卡。
    toolDispatch: async (call, signal) => {
      if (call.type === "ask_user") {
        return {
          ok: false,
          status: "denied",
          attempted: false,
          content: "[SUBAGENT_INTERACTIVE_DENIED] 子代理没有交互提问权限，未询问用户，未执行。",
          failure: { attempted: false, code: "SUBAGENT_INTERACTIVE_DENIED" },
        };
      }
      if (isSubagentForbiddenTool(call.type)) {
        return {
          ok: false,
          status: "denied",
          attempted: false,
          content: `[SUBAGENT_WORKFLOW_DENIED] 子代理不能调用 ${call.type}，未执行。`,
          failure: { attempted: false, code: "SUBAGENT_WORKFLOW_DENIED" },
        };
      }
      return desktopToolDispatch(call, signal);
    },
    readSecuritySettings: options.readSecuritySettings,
    securityGate: (request) => evaluateSecurityGates({ ...request, allowedTools: SUBAGENT_TOOLS }),
    requestApproval,
    maxDepth: 2,
    maxRounds: 8,
    maxConcurrent: 3,
  });
  // 只把宿主已配置的本地网关客户端交给 knowledge_search；模型参数不能改地址或身份。
  const knowledgeSearchClient: KnowledgeSearchClient | undefined =
    typeof gatewayClient.searchKnowledge === "function"
      ? {
          searchKnowledge: (payload, signal) =>
            gatewayClient.searchKnowledge!(payload, signal),
        }
      : undefined;
  const desktopToolDispatch = createDesktopToolDispatch({
    getWorkspaceRoot,
    getSessionId: options.getSessionId,
    ipcPorts,
    resolveMcpToolName: options.resolveMcpToolName,
    knowledgeSearch: knowledgeSearchClient,
    onSpawnSubagent: subagentRunner.asSpawnHandler(),
    requestAskUser: options.askUserQueue
      ? (request, signal) => options.askUserQueue!.requestQuestions(request, signal)
      : undefined,
    getCommitAttribution: options.getCommitAttribution,
    runWorkflowTool: options.runWorkflowTool,
    runTestFlowTool: options.runTestFlowTool,
  });
  return { subagentRunner, desktopToolDispatch };
}

interface PendingApprovalEntry {
  readonly view: ApprovalRequestView;
  readonly resolve: (approved: boolean) => void;
}

export interface ApprovalQueueController {
  getQueue(): readonly ApprovalRequestView[];
  subscribe(listener: () => void): () => void;
  requestApproval(
    call: AgentToolCall,
    decision: GateDecision,
    signal: AbortSignal,
    correlation?: ApprovalRequestCorrelation,
    approvalContext?: ApprovalRequestContext,
  ): Promise<boolean>;
  resolveApproval(id: string, approved: boolean): void;
  dispose(): void;
}

export function createApprovalQueue(): ApprovalQueueController {
  let disposed = false;
  let seq = 0;
  let entries: PendingApprovalEntry[] = [];
  let cachedViews: readonly ApprovalRequestView[] = [];
  const listeners = new Set<() => void>();

  const emit = () => {
    cachedViews = entries.map((e) => e.view);
    for (const listener of Array.from(listeners)) {
      listener();
    }
  };

  const removeAndResolve = (id: string, approved: boolean) => {
    const idx = entries.findIndex((e) => e.view.id === id);
    if (idx < 0) return;
    const [removed] = entries.splice(idx, 1);
    emit();
    removed?.resolve(approved);
  };

  return {
    getQueue() {
      return cachedViews;
    },
    subscribe(listener) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    requestApproval(call, decision, signal, correlation, approvalContextOverride) {
      if (disposed || signal.aborted) {
        return Promise.resolve(false);
      }
      seq += 1;
      const id = `approval-${Date.now()}-${seq}`;
      const {
        approvalContext: correlatedApprovalContext,
        ...baseCorrelation
      } = correlation ?? {};
      const approvalContext =
        approvalContextOverride ?? correlatedApprovalContext;
      const plainCorrelation = correlation
        ? (baseCorrelation as ApprovalRequestCorrelation)
        : undefined;
      const view: ApprovalRequestView = {
        id,
        toolName: call.type || "unknown",
        argsSummary: summarizeToolArgs(call, 600),
        gateReason: decision.reason || "受安全门禁拦截，需人工确认后执行。",
        riskLevel: decision.action === "deny" || decision.dangerous ? "high" : "medium",
        ruleId: decision.gate,
        ...(plainCorrelation ? { correlation: plainCorrelation } : {}),
        ...(approvalContext ? { approvalContext } : {}),
      };
      return new Promise<boolean>((resolve) => {
        const onAbort = () => {
          removeAndResolve(id, false);
        };
        const wrappedResolve = (approved: boolean) => {
          signal.removeEventListener("abort", onAbort);
          resolve(approved);
        };
        signal.addEventListener("abort", onAbort, { once: true });
        entries = [...entries, { view, resolve: wrappedResolve }];
        emit();
      });
    },
    resolveApproval(id, approved) {
      removeAndResolve(id, approved);
    },
    dispose() {
      if (disposed) return;
      disposed = true;
      const remaining = entries;
      entries = [];
      emit();
      for (const entry of remaining) {
        entry.resolve(false);
      }
      listeners.clear();
    },
  };
}
