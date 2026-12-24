/**
 * 对话编排器公开类型定义（从 chatOrchestrator.ts 拆出以控制单文件体积）。
 * 调用方继续从 chatOrchestrator 转出口导入，不直接依赖本文件。
 */

import type { TypedEventBus } from "../core/events";
import type { AppEventMap } from "../core/events";
import type { GatewayClient } from "../core/gateway";
import type { GateDecision } from "../core/security";
import type {
  ApprovalRequestContext,
  ApprovalRequestCorrelation,
} from "../core/security/approvalContext";
import type { AgentApprovalOptions } from "../features/agent/approvalPolicy";
import type {
  AgentToolCall,
  CompletionGateResult,
  DynamicMcpToolSpec,
  MachineToolDeps,
  ReceiptLike,
  ToolApprovalPreparation,
  ToolReceipt,
} from "../features/agent";
import type {
  ChatExecutionMode,
  ChatMessageRecord,
  PendingStreamDraft,
  TranscriptEvent,
} from "../features/chat/engine";
import type { VoiceStyle } from "../features/chat/markdown/voiceStylePrompt";
import type { DefaultWave3HostDepsOptions } from "../features/context";
import type { GeneralSettingsState } from "../features/settings/settingsPrefs";
import type { SessionsPersistPort } from "./chatOrchestratorHelpers";

export interface ChatTurnResult {
  outcome: "success" | "incomplete" | "cancelled" | "error";
  gate: CompletionGateResult | null;
  receipts: readonly ToolReceipt[];
}

export interface ChatOrchestratorMetaState {
  readonly sessionId: string;
  readonly voiceStyle: VoiceStyle;
  readonly contextUsedTokens: number;
  readonly contextWindowTokens: number;
  readonly lastCompactSummary: string | null;
  readonly lastCompletionGate: CompletionGateResult | null;
  readonly pendingDrafts: readonly PendingStreamDraft[];
  readonly activePendingDraft: PendingStreamDraft | null;
  readonly executionMode: ChatExecutionMode;
  readonly canExecutePlan: boolean;
}

export interface ChatOrchestratorOptions extends AgentApprovalOptions {
  readonly sessionId?: string;
  readonly workspaceRoot?: string;
  readonly workspaceRoots?: readonly string[];
  readonly gatewayClient?: GatewayClient;
  readonly gatewayBaseUrl?: string;
  readonly model?: string;
  readonly modelProvider?: () => string | null | undefined;
  readonly voiceStyle?: VoiceStyle;
  /** 每轮模型请求前读取当前通用/智能体设置；设置页改完下一句话起生效。 */
  readonly readGeneralSettings?: () => GeneralSettingsState;
  readonly contextWindow?: number;
  readonly eventBus?: TypedEventBus<AppEventMap>;
  readonly initialStore?: import("../features/chat/engine").ChatStore;
  readonly wave3Deps?: DefaultWave3HostDepsOptions;
  readonly toolDispatch?: (
    call: AgentToolCall,
    signal: AbortSignal,
    beforeTaskWrite?: () => string | undefined,
  ) => Promise<ReceiptLike | null | undefined>;
  /** 当前设置（advisor/wallAutoAdvisor）与动态 MCP 清单：只下发设置/模式允许的工具。 */
  readonly toolSettingsProvider?: () => {
    readonly advisor?: boolean;
    readonly wallAutoAdvisor?: boolean;
    readonly agentTeam?: boolean;
  };
  readonly mcpToolsProvider?: () => readonly DynamicMcpToolSpec[];
  /** 真实交互宿主（问题卡队列）已接入时才在 Agent 模式下发 ask_user。 */
  readonly interactiveQuestionHost?: boolean;
  readonly machineProbe?: MachineToolDeps["invokeMachineProbe"];
  readonly requestApproval?: (
    call: AgentToolCall,
    decision: GateDecision,
    signal: AbortSignal,
    correlation?: ApprovalRequestCorrelation,
    approvalContext?: ApprovalRequestContext,
  ) => Promise<boolean>;
  /** 审批前只读预检；可读取被引用流程并返回实际审批上下文与执行前复核。 */
  readonly prepareApproval?: (
    call: AgentToolCall,
    signal: AbortSignal,
  ) => Promise<ToolApprovalPreparation | null | undefined>;
  readonly transcriptLoader?: (sessionId: string) => Promise<TranscriptEvent[]>;
  readonly snapshotLoader?: (sessionId: string) => Promise<ChatMessageRecord[] | null>;
  readonly sessionsPersist?: SessionsPersistPort;
  readonly onTitleSuggested?: (sessionId: string, title: string) => void;
  readonly onTurnComplete?: (info: { sessionId: string; outcome: ChatTurnResult["outcome"]; durationMs: number }) => void;
  readonly onDispose?: () => void;
  readonly titleSummarizer?: (text: string, signal: AbortSignal) => Promise<string | null | undefined>;
  readonly offlineDemoOnGatewayUnavailable?: boolean;
}
