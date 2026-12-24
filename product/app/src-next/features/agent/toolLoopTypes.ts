/**
 * 工具循环公开类型定义（从 toolLoop.ts 拆出以控制单文件体积）。
 * 调用方继续从 toolLoop 转出口导入，不直接依赖本文件。
 */

import type { ApprovalMode, GateDecision, SecurityGateRequest } from "../../core/security";
import type {
  ApprovalRequestContext,
  ApprovalRequestCorrelation,
} from "../../core/security/approvalContext";
import type {
  AgentToolCall,
  ArtifactProbeReply,
  CompletionGateResult,
  EvidenceLedger,
  ReceiptLike,
  TargetResolver,
} from "./evidenceLedger";
import type { ToolReceipt } from "./receipts";

export interface ToolLoopCall {
  readonly id: string;
  readonly name: string;
  readonly args: Record<string, unknown>;
  /** 参数展开前的校验失败。独立于模型能写入的 args。 */
  readonly argumentError?: string;
}

export interface ModelTurnOutput {
  readonly text: string;
  readonly calls: readonly ToolLoopCall[];
}

export type ModelTurnProvider = (input: {
  readonly round: number;
  readonly generation: number;
  readonly history: readonly ToolLoopMessage[];
  readonly signal: AbortSignal;
}) => Promise<ModelTurnOutput>;

export type ToolAuthorization =
  | { readonly allowed: true }
  | { readonly allowed: false; readonly code: string; readonly message: string };

export type ToolApprovalPreparation =
  | {
      readonly allowed: true;
      /** 预检生成的稳定运行标识，用于把审批与后续执行回执关联到同一次调用。 */
      readonly runId?: string;
      readonly approvalContext?: ApprovalRequestContext;
      /** 用户确认后、真实分发前再次核对审批所见内容未发生变化。 */
      readonly beforeDispatch?: (
        signal: AbortSignal,
        approvedByHuman?: boolean,
      ) => Promise<ToolAuthorization>;
    }
  | {
      readonly allowed: false;
      readonly code: string;
      readonly message: string;
    };

export type ToolLoopMessage =
  | { readonly role: "user"; readonly content: string }
  | { readonly role: "assistant"; readonly content: string; readonly calls?: readonly ToolLoopCall[] }
  | { readonly role: "tool"; readonly toolCallId: string; readonly toolName: string; readonly receipt: ToolReceipt };

export interface ToolLoopDeps {
  readonly root: string;
  readonly workspaceRoots?: readonly string[];
  readonly ledger: EvidenceLedger;
  readonly model: ModelTurnProvider;
  readonly dispatch: (call: AgentToolCall, signal: AbortSignal, operationId: string) => Promise<ReceiptLike | null | undefined>;
  /** 模式级调用前闸门；拒绝时不会进入审批或桌面分发。 */
  readonly authorizeTool?: (call: AgentToolCall) => ToolAuthorization | null | undefined;
  /** 能力门禁：拒绝未接通工具/动作/参数，发生在安全门禁、审批与分发之前。 */
  readonly capabilityGate?: (call: AgentToolCall) => ToolAuthorization | null | undefined;
  readonly securityGate?: (request: SecurityGateRequest) => GateDecision;
  /**
   * 宿主策略门禁：在核心安全门禁之后、人工审批之前执行。
   * 只能收紧（升级为审批/拒绝）或在用户明确授权时取消“仅因写分类触发”的审批；
   * 核心 gate 的 deny 与出网/危险命令审批不能被放宽。
   */
  readonly policyGate?: (
    call: AgentToolCall,
    request: SecurityGateRequest,
    decision: GateDecision,
  ) => GateDecision;
  /**
   * 风险预审：只在判定为 allow（不会弹人工审批）时调用；返回 risky=true 时拦住并回传原因，
   * 连续拦截达到 riskReviewMaxBlocks 次后放行。返回 null 表示预审不可用，不改变原判定。
   */
  readonly riskReview?: (
    call: AgentToolCall,
    request: SecurityGateRequest,
    decision: GateDecision,
    signal: AbortSignal,
  ) => Promise<{ readonly risky: boolean; readonly reason: string } | null>;
  readonly riskReviewMaxBlocks?: number;
  readonly requestApproval?: (
    call: AgentToolCall,
    decision: GateDecision,
    signal: AbortSignal,
    correlation?: ApprovalRequestCorrelation,
    approvalContext?: ApprovalRequestContext,
  ) => Promise<boolean>;
  /**
   * 安全门禁前只读预检。用于读取被引用资源、校验深层参数并生成审批上下文；
   * 预检结果并入安全门禁，返回 allowed=false 时不得审批或分发。
   */
  readonly prepareApproval?: (
    call: AgentToolCall,
    signal: AbortSignal,
  ) => Promise<ToolApprovalPreparation | null | undefined>;
  /** 宿主已接收最终方案时，核对整批回执并走完成门禁，避免再请求模型改写待确认正文。 */
  readonly finalPlan?: (receipts: readonly ToolReceipt[]) => string | undefined;
  readonly probeArtifact?: (action: "begin" | "verify" | "release", token?: string | null) => Promise<ArtifactProbeReply | null>;
  readonly resolveTargets?: TargetResolver;
  /** 本地可信 MCP 只读声明（由宿主按 MCP 发现元数据注入），不读取模型参数。 */
  readonly trustedMcpReadOnly?: (call: AgentToolCall) => boolean;
  readonly mode?: ApprovalMode;
  readonly maxRounds?: number;
  readonly maxRemediationRetries?: number;
  /** 单轮连续人工拒绝上限，达到后本轮不再重复弹窗并直接返回 USER_DENIED。 */
  readonly maxUserDenialsPerTurn?: number;
  /** 本轮已被宿主的新代际替代时，晚到的取消事实不得污染新轮次共享账本。 */
  readonly isSupersededTurn?: () => boolean;
  readonly signal?: AbortSignal;
}

export interface ToolLoopResult {
  readonly outcome: "success" | "incomplete" | "cancelled";
  readonly text: string;
  readonly rounds: number;
  readonly generation: number;
  readonly gate: CompletionGateResult;
  readonly receipts: readonly ToolReceipt[];
  readonly history: readonly ToolLoopMessage[];
}
