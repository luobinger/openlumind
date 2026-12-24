/**
 * 微内核端到端对话编排器（`app/chatOrchestrator.ts`）。
 * 零耦合串联：`core/gateway` + `core/security` + `features/agent` + `features/context` + `features/chat/engine`。
 * 依赖边界：禁止从 `shared` 顶层 JSX 桶导入，仅从 `@/shared/disposable` 导入。
 */

import { InteractiveQuestionScope } from "./interactiveQuestionScope";
import { TurnToolSearch } from "./turnToolSearch";
import { replaySessionHistory, SessionTranscript, transcriptMode, TranscriptWriteError } from "./sessionHistory";
import type { AppEventMap, TypedEventBus } from "../core/events";
import {
  GatewayClient,
  normalizeContextWindow,
} from "../core/gateway";
import {
  type GateDecision,
  type SecurityGateRequest,
} from "../core/security";
import { createLoopApproval, type AgentApprovalOptions } from "../features/agent/approvalPolicy";
import {
  checkToolCapability,
  createEvidenceLedger,
  extractRequiredChecks,
  formatToolLoopMessages,
  routeMachineToolCall,
  runToolLoop,
  type AgentToolCall,
  type CompletionGateResult,
  type EvidenceLedger,
  type MachineToolDeps,
  type ReceiptLike,
  type ToolLoopMessage,
  type ToolReceipt,
} from "../features/agent";
import {
  ChatStore,
  buildCompactionTranscript,
  computeAutoCompactWindow,
  runCompaction,
  type ChatExecutionMode,
  type ChatMessageAttachment,
  type ChatMessageRecord,
  type PendingStreamDraft,
  type TranscriptEvent,
} from "../features/chat/engine";
import {
  buildChatContentParts,
  extractPlainTextFromContent,
  type ChatAttachment,
  type ChatMessageContent,
} from "../features/chat/ui/attachments";
import type { VoiceStyle } from "../features/chat/markdown/voiceStylePrompt";
import {
  AutoResumeGuard,
  canonicalizeModelToolCall,
  createDefaultWave3HostDeps,
  createWave3ContextHost,
  type DefaultWave3HostDepsOptions,
  type Wave3ContextHost,
  type Wave3RunLike,
  type Wave3SessionLike,
} from "../features/context";
import {
  DisposableStore,
  toDisposable,
  type Disposable,
} from "../shared/disposable";
import {
  estimateStoreTokens,
  extractAutoTitle,
  extractCompactSummaryText,
  formatTurnContinuationSeparator,
  parseToolArgs,
  syncReceiptsToStore,
  type SessionsPersistPort,
} from "./chatOrchestratorHelpers";
import { PendingDraftCoordinator } from "./chatOrchestratorDrafts";
import {
  authorizePlanToolCall,
  createPlanControls,
  createPlanStreamGuard,
  isPlanOfferResult,
  resolveGatewayMode,
  resolvePlanExecutionRequest,
  shouldRestorePlanMode,
} from "./chatOrchestratorPlan";
import { createModelTurnRequest, snapshotToolContext } from "./chatOrchestratorRequest";
import {
  buildTurnPreferencePrompt,
  currentTimeZone,
  resolveCountryCode,
} from "./chatPreferencePrompt";
import { applyAgentPolicyGates } from "./agentPolicyGates";
import {
  buildRiskReviewMessages,
  extractRiskReviewText,
  parseRiskReviewReply,
  shouldReviewRisk,
} from "./riskReview";
import type { GeneralSettingsState } from "../features/settings/settingsPrefs";
import {
  bindHostSessionForTaskTools,
  bindHostSessionForUpdatePlan,
  createWave3RunForTurn,
  createWave3SessionForTurn,
  executionConversationMode,
} from "./chatOrchestratorSession";
import {
  createStreamTurnAccumulator,
  runOfflinePreviewTurn,
  shouldUseOfflinePreviewFallback,
  type ParsedSseTurnResult,
} from "./chatOrchestratorStream";

export {
  createDefaultSessionsPersist,
  extractAutoTitle,
  normalizePendingStreamDrafts,
  type SessionsPersistPort,
} from "./chatOrchestratorHelpers";

import type {
  ChatOrchestratorMetaState,
  ChatOrchestratorOptions,
  ChatTurnResult,
} from "./chatOrchestratorTypes";

export type { ChatOrchestratorMetaState, ChatOrchestratorOptions, ChatTurnResult } from "./chatOrchestratorTypes";

function resolveToolActivityPath(rawPath: string, root: string): string {
  const value = rawPath.trim().replace(/\\/g, "/");
  if (
    value.startsWith("/") ||
    /^[a-zA-Z]:\//.test(value)
  ) {
    return value;
  }
  const base = root.trim().replace(/\\/g, "/").replace(/\/+$/, "");
  return base ? `${base}/${value.replace(/^\.\//, "")}` : value;
}

function toolActivityPaths(call: AgentToolCall, root: string): readonly string[] {
  const candidates = [
    call.path,
    call.dest,
    call.to,
    ...(Array.isArray(call.paths) ? call.paths : []),
  ];
  const paths = new Set<string>();
  for (const candidate of candidates) {
    if (typeof candidate !== "string" || !candidate.trim()) continue;
    paths.add(resolveToolActivityPath(candidate, root));
  }
  return [...paths];
}

export class ChatOrchestrator implements Disposable {
  private readonly disposables = new DisposableStore();
  private readonly metaListeners = new Set<() => void>();
  private readonly sessionStores = new Map<string, ChatStore>();

  private workspaceRoot: string;
  private workspaceRoots: readonly string[];
  private readonly gatewayClient: GatewayClient;
  private readonly model: string;
  private readonly modelProvider?: () => string | null | undefined;
  private readonly readGeneralSettings?: () => GeneralSettingsState;
  private readonly approvalOptions: AgentApprovalOptions;
  private readonly eventBus?: TypedEventBus<AppEventMap>;
  private readonly toolDispatch?: ChatOrchestratorOptions["toolDispatch"];
  private readonly toolSettingsProvider?: ChatOrchestratorOptions["toolSettingsProvider"];
  private readonly mcpToolsProvider?: ChatOrchestratorOptions["mcpToolsProvider"];
  private readonly interactiveQuestionHost: boolean;
  private readonly machineProbe?: MachineToolDeps["invokeMachineProbe"];
  private readonly requestApproval?: ChatOrchestratorOptions["requestApproval"];
  private readonly prepareApproval?: ChatOrchestratorOptions["prepareApproval"];
  private readonly transcriptLoader?: ChatOrchestratorOptions["transcriptLoader"];
  private readonly snapshotLoader?: ChatOrchestratorOptions["snapshotLoader"];
  private readonly sessionsPersist?: SessionsPersistPort;
  private readonly onTitleSuggested?: ChatOrchestratorOptions["onTitleSuggested"];
  private readonly onTurnComplete?: ChatOrchestratorOptions["onTurnComplete"];
  private readonly onDispose?: ChatOrchestratorOptions["onDispose"];
  private readonly titleSummarizer?: ChatOrchestratorOptions["titleSummarizer"];
  private readonly offlineDemoOnGatewayUnavailable: boolean;
  private readonly transcript: SessionTranscript;
  private readonly truncating = new Set<string>();
  private selectionGeneration = 0;
  private readonly titledSessions = new Set<string>();
  private readonly draftCoordinator: PendingDraftCoordinator;

  ledger: EvidenceLedger;
  readonly wave3Host: Wave3ContextHost;
  readonly autoResumeGuard: AutoResumeGuard;

  private activeSessionId: string;
  private voiceStyle: VoiceStyle;
  private contextWindowTokens: number;
  private lastCompactSummary: string | null = null;
  private lastCompletionGate: CompletionGateResult | null = null;
  private activeAbortController: AbortController | null = null;
  private activeWave3Session: Wave3SessionLike | null = null;
  private readonly question = new InteractiveQuestionScope();
  private turnGeneration = 0;
  private activeTurnGeneration: number | null = null;
  private readonly supersededLedgerGenerations = new Set<number>();

  private supersede(reason: string): void {
    if (
      (this.activeAbortController || this.question.sessionId !== undefined) &&
      this.activeTurnGeneration !== null
    ) {
      this.supersededLedgerGenerations.add(this.activeTurnGeneration);
    }
    this.stop(reason);
  }

  constructor(options: ChatOrchestratorOptions = {}) {
    this.workspaceRoot = options.workspaceRoot ?? "/workspace";
    this.workspaceRoots = options.workspaceRoots ?? [this.workspaceRoot];
    this.gatewayClient =
      options.gatewayClient ??
      new GatewayClient({ baseUrl: options.gatewayBaseUrl });
    this.model = options.model ?? (options.modelProvider ? "" : "gpt-4o-mini");
    this.modelProvider = options.modelProvider;
    this.readGeneralSettings = options.readGeneralSettings;
    this.approvalOptions = { mode: options.mode, readSecuritySettings: options.readSecuritySettings };
    this.voiceStyle = options.voiceStyle ?? "default";
    this.contextWindowTokens = normalizeContextWindow(options.contextWindow) ?? 128_000;
    this.eventBus = options.eventBus;
    this.toolDispatch = options.toolDispatch;
    this.toolSettingsProvider = options.toolSettingsProvider;
    this.mcpToolsProvider = options.mcpToolsProvider;
    this.interactiveQuestionHost = Boolean(this.toolDispatch) && options.interactiveQuestionHost === true;
    this.machineProbe = options.machineProbe;
    this.requestApproval = options.requestApproval;
    this.prepareApproval = options.prepareApproval;
    this.transcriptLoader = options.transcriptLoader;
    this.snapshotLoader = options.snapshotLoader;
    this.sessionsPersist = options.sessionsPersist;
    this.draftCoordinator = new PendingDraftCoordinator({
      getSessionsPersist: () => this.sessionsPersist,
      loadSessionStore: (sessionId) => this.loadSessionStore(sessionId),
      emitMeta: () => this.emitMeta(),
    });
    this.transcript = new SessionTranscript(options.sessionsPersist);
    this.onTitleSuggested = options.onTitleSuggested;
    this.onTurnComplete = options.onTurnComplete;
    this.onDispose = options.onDispose;
    this.titleSummarizer = options.titleSummarizer;
    this.offlineDemoOnGatewayUnavailable = options.offlineDemoOnGatewayUnavailable ?? false;

    this.activeSessionId = options.sessionId ?? "session-default";
    const initialStore =
      options.initialStore ?? new ChatStore({ sessionId: this.activeSessionId });
    this.sessionStores.set(this.activeSessionId, initialStore);
    this.restorePlanMode(initialStore);
    if (!this.transcriptLoader || initialStore.getSnapshot().messages.length) {
      this.transcript.restore(this.activeSessionId, initialStore.getSnapshot().messages.length);
    }
    if (initialStore.getSnapshot().messages.some((m) => m.role === "user")) {
      this.titledSessions.add(this.activeSessionId);
    }
    this.disposables.add(initialStore);

    this.ledger = createEvidenceLedger(this.workspaceRoot);
    this.wave3Host = createWave3ContextHost(
      createDefaultWave3HostDeps({
        gatewayClient: this.gatewayClient,
        getWorkspaceRoot: () => this.workspaceRoot,
        getSessionId: () => this.activeSessionId,
        ...options.wave3Deps,
      }),
    );
    this.disposables.add(this.wave3Host);
    this.autoResumeGuard = new AutoResumeGuard();
  }

  get store(): ChatStore {
    const existing = this.sessionStores.get(this.activeSessionId);
    if (existing) {
      return existing;
    }
    const created = new ChatStore({ sessionId: this.activeSessionId });
    this.sessionStores.set(this.activeSessionId, created);
    this.disposables.add(created);
    return created;
  }

  getState(): ChatOrchestratorMetaState {
    const currentStore = this.store;
    return {
      sessionId: this.activeSessionId,
      voiceStyle: this.voiceStyle,
      contextUsedTokens: estimateStoreTokens(currentStore.getSnapshot().messages),
      contextWindowTokens: this.contextWindowTokens,
      lastCompactSummary: this.lastCompactSummary,
      lastCompletionGate: this.lastCompletionGate,
      pendingDrafts: this.draftCoordinator.list(),
      activePendingDraft: this.draftCoordinator.get(this.activeSessionId),
      executionMode: this.getExecutionMode(),
      canExecutePlan: Boolean(this.toolDispatch),
    };
  }

  subscribeMeta(listener: () => void): Disposable {
    if (this.disposables.isDisposed) {
      return toDisposable(() => {});
    }
    this.metaListeners.add(listener);
    return toDisposable(() => {
      this.metaListeners.delete(listener);
    });
  }

  private emitMeta(): void {
    for (const listener of Array.from(this.metaListeners)) {
      listener();
    }
  }

  setVoiceStyle(style: VoiceStyle): void {
    if (this.voiceStyle === style) return;
    this.voiceStyle = style;
    this.emitMeta();
  }

  getWorkspaceRoot(): string {
    return this.workspaceRoot;
  }

  setWorkspaceRoot(root: string): void {
    const trimmed = root.trim();
    if (trimmed === this.workspaceRoot) {
      return;
    }
    // 避免切根后继续在新目录执行旧轮次已批准的相对路径。
    if (this.activeAbortController || this.question.sessionId !== undefined) this.stop("workspace_changed");
    // 已展示方案的相对路径只对原工作区有效，包括当前未选中的会话。
    for (const store of this.sessionStores.values()) store.markPlanOffer(null);
    this.workspaceRoot = trimmed;
    this.workspaceRoots = trimmed ? [trimmed] : [];
    this.ledger = createEvidenceLedger(trimmed);
  }

  private readonly executionModes = new Map<string, ChatExecutionMode>();

  private restorePlanMode(store: ChatStore): void {
    const { sessionId, messages } = store.getSnapshot();
    if (shouldRestorePlanMode(messages)) this.executionModes.set(sessionId, "plan");
  }

  getExecutionMode(sessionId = this.activeSessionId): ChatExecutionMode { return this.executionModes.get(sessionId) ?? "agent"; }

  setExecutionMode(value: ChatExecutionMode, sessionId = this.activeSessionId): void {
    if (this.getExecutionMode(sessionId) === value) return;
    if (value !== "plan") this.sessionStores.get(sessionId)?.markPlanOffer(null);
    this.executionModes.set(sessionId, value);
    // 等待结构化问答时切到 Ask/Plan：旧问题立即失效并停止原 Agent 轮，
    // 防止旧题卡上的迟到确认被当作答案回送，或本轮继续按旧 Agent 权限执行。
    if (this.question.sessionId === sessionId) {
      this.stop("mode_changed");
      return;
    }
    this.emitMeta();
  }

  private resolveModelId(): string {
    const dynamic = this.modelProvider?.();
    if (typeof dynamic === "string" && dynamic.trim()) {
      return dynamic.trim();
    }
    return this.model.trim();
  }

  private async truncateForRetry(message: ChatMessageRecord): Promise<boolean> {
    const store = this.store;
    const id = this.activeSessionId;
    if (this.truncating.has(id)) return false;
    const generation = this.turnGeneration;
    const length = message.transcriptStart ?? this.transcript.length(id);
    this.truncating.add(id);
    try {
      // 重试若截掉了确认事件，批准的正文就不再是本轮依据。
      const messages = store.getSnapshot().messages;
      const removed = messages.slice(messages.findIndex(m => m.id === message.id));
      const mode = this.getExecutionMode(id);
      const preservePlan = mode === "plan" || (mode === "agent" &&
        removed.some(m => m.role === "user" && (m.planSourceId || m.planSourceSeq !== undefined)));
      const current = () => !this.disposables.isDisposed && generation === this.turnGeneration && id === this.activeSessionId;
      if (!await this.transcript.truncate(id, length, preservePlan, current)) return false;
      if (preservePlan) {
        store.markPlanOffer(null);
        if (this.getExecutionMode(id) === "agent") this.setExecutionMode("plan", id);
      }
      store.truncateFrom(message.id);
      return current();
    } catch (error) {
      store.failTurn(`无法更新历史，已停止重试：${String(error)}`);
      return false;
    } finally {
      this.truncating.delete(id);
    }
  }

  /**
   * 风险预审的真实模型调用：走独立 aux 通道（不带 Agent 提示词与工具）。
   * 读不到设置/模型、或回复无法解析时返回 null，由工具循环维持原判定。
   */
  private async reviewToolRisk(
    call: AgentToolCall,
    request: SecurityGateRequest,
    decision: GateDecision,
    signal: AbortSignal,
  ): Promise<{ readonly risky: boolean; readonly reason: string } | null> {
    const settings = this.readGeneralSettings?.();
    if (!settings?.riskReview) return null;
    if (decision.action !== "allow") return null;
    if (!shouldReviewRisk(call, request)) return null;
    const model = this.resolveModelId();
    if (!model) return null;
    const response = await this.gatewayClient.compactSummary({
      body: {
        model,
        messages: buildRiskReviewMessages(call, request),
        max_tokens: 160,
        temperature: 0,
      },
      headers: {
        sessionId: this.activeSessionId,
        contextWindow: this.contextWindowTokens,
      },
      auxKind: "autoreview",
      signal,
    });
    return parseRiskReviewReply(extractRiskReviewText(response));
  }

  private async streamModelTurn(params: {
    contextMessages: readonly { role: string; content: string }[];
    toolSearch: TurnToolSearch;
    run: Wave3RunLike;
    executionMode: ChatExecutionMode;
    history: readonly ToolLoopMessage[];
    initialUserContent?: ChatMessageContent;
    assistantMessageId: string;
    signal: AbortSignal;
    generation: number;
  }): Promise<ParsedSseTurnResult> {
    const resolvedModel = this.resolveModelId();
    if (!resolvedModel) {
      throw new Error("尚未配置或激活可用模型，请在输入框内选择模型。");
    }

    const store = this.store;
    const general = this.readGeneralSettings?.();
    const effectiveVoice: VoiceStyle = general?.voiceStyle ?? this.voiceStyle;
    const userText = params.initialUserContent
      ? extractPlainTextFromContent(params.initialUserContent)
      : "";
    const stylePrompt = buildTurnPreferencePrompt(general, effectiveVoice, userText);
    const toolContext = snapshotToolContext(this.toolSettingsProvider, this.mcpToolsProvider);
    const activatedMcpTools = params.toolSearch.advance(params.executionMode, toolContext.dynamicMcpTools, params.history);
    const history = params.toolSearch.forReplay(params.history);
    params.run.messages = formatToolLoopMessages(history, undefined, params.initialUserContent);
    const messages = formatToolLoopMessages(history, stylePrompt, params.initialUserContent);
    messages.splice(messages[0]?.role === "system" ? 1 : 0, 0, ...params.contextMessages);
    const request = createModelTurnRequest({
      executionMode: params.executionMode,
      hasToolDispatch: Boolean(this.toolDispatch),
      activatedMcpTools,
      interactiveQuestionHost: this.interactiveQuestionHost && params.executionMode === "agent",
      resolvedModel,
      messages,
      sessionId: this.activeSessionId,
      contextWindow: this.contextWindowTokens,
      voiceStyle: effectiveVoice,
      workspaceRoot: this.workspaceRoot,
      locale: general?.language,
      country: general ? resolveCountryCode(general.country) ?? undefined : undefined,
      timezone: currentTimeZone(),
      toolContext,
    });
    params.toolSearch.bind(request.toolPlan, toolContext.dynamicMcpTools);

    const stream = createStreamTurnAccumulator();
    const planGuard = createPlanStreamGuard(params.executionMode);
    const isActive = () => !(params.signal.aborted || this.turnGeneration !== params.generation);
    let checkedRoundBreak = false;
    for await (const evt of this.gatewayClient.streamChatCompletions({
      headers: params.run.session.project ? { ...request.headers, contextEvents: "host-v1" } : request.headers,
      body: request.body,
      signal: params.signal,
    })) {
      if (!isActive()) break;
      const { textDelta, thinkingDelta } = stream.consume(evt, {
        isActive,
        onDone: () => planGuard.markDone(),
        onChoice: (choice, error) => planGuard.observe(choice, error),
      });
      let textToAppend = textDelta;
      if (textDelta && !checkedRoundBreak) {
        checkedRoundBreak = true;
        const existing = store.getSnapshot().messages.find((m) => m.id === params.assistantMessageId)?.content ?? "";
        const sep = formatTurnContinuationSeparator(existing, params.history);
        if (sep) textToAppend = sep + textDelta;
      }
      if (textToAppend) {
        store.appendTextDelta(params.assistantMessageId, textToAppend);
        this.emitMeta();
      }
      if (thinkingDelta) {
        store.appendThinkingDelta(params.assistantMessageId, thinkingDelta);
        this.emitMeta();
      }
      if ((textToAppend || thinkingDelta) && this.sessionsPersist?.appendDraft) {
        void this.sessionsPersist
          .appendDraft(this.activeSessionId, params.generation, textToAppend, thinkingDelta)
          .catch(() => {});
      }
    }

    const response = stream.finish(canonicalizeModelToolCall, parseToolArgs);
    planGuard.assertComplete(params.signal, response.calls);
    return response;
  }

  private emitSuggestedTitleIfNeeded(
    sessionId: string,
    text: string,
    attachments?: readonly ChatMessageAttachment[],
    signal?: AbortSignal,
  ): void {
    if (!this.onTitleSuggested || this.titledSessions.has(sessionId)) {
      return;
    }
    this.titledSessions.add(sessionId);
    const immediate = extractAutoTitle(text, attachments);
    this.onTitleSuggested(sessionId, immediate);

    if (this.titleSummarizer && text.trim()) {
      const summarizerSignal = signal ?? new AbortController().signal;
      void this.titleSummarizer(text.trim(), summarizerSignal)
        .then((refined) => {
          const clean = typeof refined === "string" ? refined.trim() : "";
          if (clean && clean !== immediate && !this.disposables.isDisposed) {
            this.onTitleSuggested?.(sessionId, clean);
          }
        })
        .catch(() => {
          // 轻量摘要失败时保留本地清洗标题
        });
    }
  }

  private async runTurn(params: {
    text: string;
    attachments?: readonly ChatAttachment[];
    appendUserMessage: boolean;
    planSource?: { id: string; seq?: number };
  }): Promise<ChatTurnResult> {
    if (this.disposables.isDisposed) {
      throw new Error("ChatOrchestrator is disposed");
    }

    if (this.truncating.has(this.activeSessionId)) {
      return { outcome: "error", gate: this.lastCompletionGate, receipts: [] };
    }
    const trimmed = params.text.trim();
    const hasAttachments = Boolean(params.attachments && params.attachments.length > 0);
    if (!trimmed && !hasAttachments) {
      return { outcome: "success", gate: this.lastCompletionGate, receipts: [] };
    }

    this.supersede("superseded_by_new_turn");

    const startedAt = Date.now();
    const generation = ++this.turnGeneration;
    const sessionId = this.activeSessionId;
    const currentStore = this.store;
    let executionMode = this.getExecutionMode(sessionId);
    const isFirstUserTurn =
      params.appendUserMessage &&
      !this.titledSessions.has(sessionId) &&
      !currentStore.getSnapshot().messages.some((m) => m.role === "user");

    const startSequence = this.transcript.length(sessionId);
    const turn = currentStore.startTurn({
      ...(params.appendUserMessage ? {
        userContent: trimmed,
        userAttachments: params.attachments,
        userSequence: startSequence,
        planRequest: executionMode === "plan",
        userPlanSource: params.planSource,
      } : {}),
      assistantSequence: startSequence + (params.appendUserMessage ? 1 : 0),
    });
    this.emitMeta();

    const controls = createPlanControls();
    const toolSearch = new TurnToolSearch();
    const modelUserContent = buildChatContentParts(trimmed, params.attachments);
    const loopPrompt = trimmed || "请分析附加的文件或图片。";

    const abortController = new AbortController();
    this.activeAbortController = abortController;
    this.activeTurnGeneration = generation;

    const onStoreAbort = () => {
      abortController.abort(turn.signal.reason ?? "aborted_by_user");
    };
    if (turn.signal.aborted) {
      onStoreAbort();
    } else {
      turn.signal.addEventListener("abort", onStoreAbort, { once: true });
    }

    const approval = createLoopApproval(this.approvalOptions);
    const conversationMode = executionConversationMode(executionMode);
    const session = createWave3SessionForTurn({
      sessionId,
      workspaceRoot: this.workspaceRoot,
      conversationMode,
      model: this.resolveModelId() || "unconfigured",
      contextWindow: this.contextWindowTokens,
    });
    const wave3Run: Wave3RunLike = createWave3RunForTurn({
      session,
      conversationMode,
      sessionId,
      generation,
      loopPrompt,
      trimmed,
      workspaceRoot: this.workspaceRoot,
    });
    this.activeWave3Session = session;

    // 手动放宽只影响新轮次；工具收紧立刻同步许可、Wave3 与下一次模型请求。
    const refreshMode = () => {
      const selected = this.getExecutionMode(sessionId);
      if (selected === "ask" || (selected === "plan" && executionMode === "agent")) executionMode = selected;
      wave3Run.mode = session.mode = executionConversationMode(executionMode);
      return executionMode;
    };
    const modeDenial = (call: AgentToolCall) => {
      const mode = refreshMode();
      if (mode === "ask") return { allowed: false as const, code: "ASK_MODE_NO_TOOLS", message: "Ask 模式不执行工具。" };
      const planCall = call.type === "skill" ? { ...call, type: "read_skill" } : call;
      return (mode === "plan" ? authorizePlanToolCall(planCall) : null) ?? controls.deny(call);
    };

    // N04：Agent 轮进入执行前，从当前提示词/方案正文预登记显式约定的目录与检查命令，防止异目录同名测试误放行。
    if (executionMode === "agent" && this.toolDispatch) {
      for (const spec of extractRequiredChecks(trimmed)) {
        this.ledger.addRequiredCheck(spec.dir, spec.command);
      }
    }

    const capabilityGate = (call: AgentToolCall) => checkToolCapability(call, {
      gatewayMode: resolveGatewayMode(refreshMode(), Boolean(this.toolDispatch)),
      agentTeamEnabled: this.readGeneralSettings?.()?.agentTeam,
      interactiveQuestionHost: this.interactiveQuestionHost,
      ...(call.type === "search_tools" || call.type.startsWith("mcp__")
        ? toolSearch.capability(this.mcpToolsProvider?.() ?? []) : {}),
    });
    const beforeTool = (call: AgentToolCall, signal: AbortSignal) => {
      const refusal = approval.beforeDispatch(signal);
      if (refusal) return refusal;
      const denial = modeDenial(call);
      if (denial || this.getExecutionMode(sessionId) !== executionMode) {
        return {
          ok: false, status: "denied", attempted: false,
          content: denial?.message ?? "模式已变更，请按当前权限重试。",
          failure: { attempted: false, code: denial?.code ?? "MODE_CHANGED" },
        };
      }
      return undefined;
    };

    let entryFailure: TranscriptWriteError | undefined;

    try {
      if (params.appendUserMessage) {
        await this.transcript.append(sessionId, {
          role: "user",
          content: trimmed,
          ...(hasAttachments ? { attachments: params.attachments } : {}),
          _ideMeta: executionMode === "plan" ? { planRequest: true } : { executionMode },
          ...(params.planSource?.id ? { planSourceId: params.planSource.id } : {}),
          ...(params.planSource?.seq !== undefined ? { planSourceSeq: params.planSource.seq } : {}),
          ts: Date.now(),
        });
        if (generation !== this.turnGeneration) return { outcome: "cancelled", gate: null, receipts: [] };
      }
      await this.wave3Host.prepare(session, loopPrompt);
      this.wave3Host.bind(wave3Run);
      const contextMessages: { role: string; content: string }[] = [];
      const execute = () => runToolLoop(loopPrompt, {
        root: this.workspaceRoot,
        workspaceRoots: this.workspaceRoots,
        ledger: this.ledger,
        mode: approval.mode,
        signal: abortController.signal,
        securityGate: approval.securityGate,
        policyGate: (call, request, decision) =>
          applyAgentPolicyGates(call, request, decision, this.readGeneralSettings?.()),
        riskReview: (call, request, decision, signal) =>
          this.reviewToolRisk(call, request, decision, signal),
        requestApproval: this.requestApproval,
        prepareApproval: this.prepareApproval,
        finalPlan: controls.finalPlan,
        isSupersededTurn: () => this.supersededLedgerGenerations.has(generation),
        authorizeTool: (call) => modeDenial(call) ?? this.wave3Host.authorizeTool(call, { session, run: wave3Run }),
        capabilityGate,
        trustedMcpReadOnly: (call) => {
          const specs = this.mcpToolsProvider?.() ?? [];
          const hit = specs.find((spec) => spec.publicName === call.type);
          return hit?.readOnlyHint === true;
        },
        model: async ({ history, signal }) => {
          if (signal.aborted || this.turnGeneration !== generation) {
            return { text: "", calls: [] };
          }
          const requestedMode = refreshMode();
          const response = await this.streamModelTurn({
            contextMessages,
            toolSearch,
            run: wave3Run,
            executionMode: requestedMode,
            history,
            initialUserContent: modelUserContent,
            assistantMessageId: turn.assistantMessageId,
            signal,
            generation,
          });
          controls.observe(requestedMode, response.text, response.calls);
          if (requestedMode === "ask" && response.calls.length) throw new Error("Ask 模式不执行工具，请切换到 Agent 后重试。");
          return response;
        },
        dispatch: async (call, parentSignal, callId) => {
          if (parentSignal.aborted || this.turnGeneration !== generation) {
            return { ok: false, cancelled: true };
          }

          currentStore.setToolRunning(turn.assistantMessageId, {
            id: callId,
            name: call.type,
            argumentsText: JSON.stringify(call),
          });

          const question = call.type === "ask_user" ? this.question.begin(sessionId, parentSignal) : undefined;
          const signal = question?.signal ?? parentSignal;
          try {
            wave3Run.signal = signal;
            wave3Run.goalRev = this.ledger.goalRev();
            // update_plan 与跟踪任务的会话归属由宿主当前会话决定；模型自带的会话/作用域字段一律剥离。
            const dispatchCall: AgentToolCall = bindHostSessionForTaskTools(
              bindHostSessionForUpdatePlan(call, sessionId),
              sessionId,
            );
            const receipt = (await this.wave3Host.tool(
              { ...dispatchCall, type: call.type, paths: call.paths ? [...call.paths] : undefined },
              wave3Run,
              async () => {
                if (signal.aborted || this.turnGeneration !== generation || this.activeSessionId !== sessionId) {
                  return { ok: false, cancelled: true, attempted: false };
                }
                const refusal = beforeTool(call, signal);
                if (refusal) return refusal;
                // 审批和 PreToolUse 都可能跨越服务禁用、冻结或模式收紧。
                if (call.type === "search_tools" || call.type.startsWith("mcp__")) {
                  const decision = capabilityGate(call);
                  if (!decision.allowed) return { ok: false, status: "denied", attempted: false,
                    content: decision.message, failure: { attempted: false, code: decision.code } };
                  if (call.type === "search_tools") {
                    return toolSearch.search(String(call.query), callId, this.mcpToolsProvider?.() ?? []);
                  }
                }
                if (call.type === "enter_plan_mode") {
                  executionMode = "plan";
                  wave3Run.mode = session.mode = "plan";
                  // 先排入同一会话写队列再通知 UI。取消不撤销收紧，回执必须等提交。
                  const committed = this.transcript.enterPlan(sessionId);
                  this.setExecutionMode("plan", sessionId);
                  currentStore.advanceAssistantSequence(turn.assistantMessageId, this.transcript.length(sessionId));
                  try {
                    await committed;
                  } catch (error) {
                    // ToolLoop 会将普通异常转成工具失败后继续，主动终止才能阻止同批工具和后续请求。
                    entryFailure = new TranscriptWriteError(`Plan 只读状态未保存，已停止本轮：${String(error)}`);
                    abortController.abort(entryFailure);
                    currentStore.setToolResult(turn.assistantMessageId, callId, entryFailure.message, false);
                    throw entryFailure;
                  }
                  if (signal.aborted || this.turnGeneration !== generation || this.activeSessionId !== sessionId) {
                    return { ok: false, cancelled: true, attempted: false };
                  }
                  return { ok: true, content: "已进入只读 Plan 模式。调查后用 exit_plan_mode 提交方案，等待用户确认。" };
                }
                if (call.type === "exit_plan_mode") {
                  controls.submit(callId, call.summary);
                  return { ok: true, content: "已收到方案，待完成检查后交用户确认。仍为只读 Plan，未授权执行。" };
                }
                if (call.type === "machine" && this.machineProbe) {
                  const machineRes = await routeMachineToolCall(call, {
                    invokeMachineProbe: this.machineProbe,
                  });
                  return {
                    ok: machineRes.ok,
                    exitCode: machineRes.ok ? 0 : 1,
                    content: machineRes.content,
                  } satisfies ReceiptLike;
                }
                if (this.toolDispatch) {
                  const activity = {
                    tool: call.type,
                    paths: toolActivityPaths(call, this.workspaceRoot),
                    terminal: call.type === "termtask",
                  };
                  this.eventBus?.emit("agent:tool", { ...activity, phase: "start" });
                  try {
                    // 跟踪任务等待其他窗口释放写锁时，原先通过的审批与执行条件可能已失效。
                    const dispatched = await this.toolDispatch(dispatchCall, signal, () => {
                      if (this.turnGeneration !== generation || this.activeSessionId !== sessionId) {
                        return "AGENT_TASK_SCOPE_CHANGED";
                      }
                      const mode = this.getExecutionMode(sessionId);
                      if (mode !== "agent") return mode === "plan" ? "PLAN_MODE_READ_ONLY" : "ASK_MODE_READ_ONLY";
                      const refusal = approval.beforeDispatch(signal);
                      if (refusal) return refusal.failure?.code ?? "APPROVAL_POLICY_CHANGED";
                      return this.ledger.blockedReason() ?? undefined;
                    });
                    if (question?.signal.aborted) {
                      return { ok: false, cancelled: true, attempted: false };
                    }
                    if (dispatched?.failure?.code === "MCP_TOOL_UNAVAILABLE" && call.type.startsWith("mcp__")) {
                      toolSearch.revoke(call.type);
                    }
                    return dispatched ?? { ok: false, content: "桌面工具未返回执行回执。" };
                  } finally {
                    this.eventBus?.emit("agent:tool", { ...activity, phase: "end" });
                  }
                }
                return {
                  ok: false,
                  exitCode: 1,
                  content: `未配置桌面端工具分发器，无法执行工具 ${call.type}。`,
                } satisfies ReceiptLike;
              },
              false,
              { beforeExecute: () => beforeTool(call, signal) },
            )) as ReceiptLike;
            return receipt;
          } finally {
            question?.release();
          }
        },
      });

      // 仅 prepare/bind 不会向 Code Map 登记 turnId，首次 PreToolUse 就会被拒绝。
      const result = await this.wave3Host.run({
        session, root: session.project, typed: loopPrompt, config: wave3Run.config, messages: contextMessages,
      }, execute);
      if (entryFailure) throw entryFailure;
      if (this.turnGeneration !== generation || abortController.signal.aborted) {
        if (this.turnGeneration === generation) currentStore.abortTurn("aborted_by_user");
        return {
          outcome: "cancelled",
          gate: result.gate,
          receipts: result.receipts,
        };
      }

      syncReceiptsToStore(currentStore, turn.assistantMessageId, result.receipts);
      this.lastCompletionGate = result.gate;
      // 正常完成也会释放 ChatStore 的 AbortScope。不要把收尾落盘错误误判为取消。
      turn.signal.removeEventListener("abort", onStoreAbort);
      const finalPlan = controls.finalPlan(result.receipts);
      currentStore.completeTurn(turn.assistantMessageId, this.transcript.length(sessionId), finalPlan);
      const completedMsg = currentStore
        .getSnapshot()
        .messages.find((m) => m.id === turn.assistantMessageId);
      const planOffer = this.getExecutionMode(sessionId) === "plan" && controls.canOffer(finalPlan, completedMsg) &&
        isPlanOfferResult(refreshMode(), result, completedMsg);
      await this.transcript.append(sessionId, {
        role: "assistant",
        content: completedMsg?.content ?? result.text,
        reasoning: completedMsg?.thinking ?? "",
        toolCalls: completedMsg?.toolCalls ?? [],
        ...(planOffer ? { _ideMeta: { planOffer: true } } : {}),
        ts: Date.now(),
      });
      if (generation !== this.turnGeneration) return { outcome: "cancelled", gate: null, receipts: [] };
      if (planOffer && this.getExecutionMode(sessionId) === "plan") currentStore.markPlanOffer(turn.assistantMessageId);
      void this.sessionsPersist?.clearDraft?.(sessionId).catch(() => {});
      this.draftCoordinator.delete(sessionId);
      if (isFirstUserTurn) {
        this.emitSuggestedTitleIfNeeded(sessionId, trimmed, params.attachments, abortController.signal);
      }
      this.emitMeta();
      this.onTurnComplete?.({
        sessionId,
        outcome: result.outcome,
        durationMs: Date.now() - startedAt,
      });

      return {
        outcome: result.outcome,
        gate: result.gate,
        receipts: result.receipts,
      };
    } catch (error) {
      if (entryFailure) {
        if (!currentStore.getSnapshot().activeTurnId || generation === this.turnGeneration) {
          currentStore.failTurn(entryFailure.message, turn.assistantMessageId);
        }
        this.emitMeta();
        return { outcome: "error", gate: null, receipts: [] };
      }
      if (abortController.signal.aborted || this.turnGeneration !== generation) {
        if (this.turnGeneration === generation) currentStore.abortTurn("aborted_by_user");
        return {
          outcome: "cancelled",
          gate: this.lastCompletionGate,
          receipts: [],
        };
      }

      if (shouldUseOfflinePreviewFallback({
        executionMode,
        offlineDemoOnGatewayUnavailable: this.offlineDemoOnGatewayUnavailable,
        hasToolDispatch: Boolean(this.toolDispatch),
        error,
      })) {
        return await this.runOfflinePreviewFallback(loopPrompt, {
          assistantMessageId: turn.assistantMessageId,
        });
      }

      const message = error instanceof Error ? error.message : String(error);
      currentStore.failTurn(message, turn.assistantMessageId);
      if (!(error instanceof TranscriptWriteError)) {
        void this.sessionsPersist?.clearDraft?.(sessionId).catch(() => {});
      }
      this.emitMeta();
      return {
        outcome: "error",
        gate: this.lastCompletionGate,
        receipts: [],
      };
    } finally {
      if (this.activeAbortController === abortController) {
        this.activeAbortController = null;
        this.activeTurnGeneration = null;
      }
      this.supersededLedgerGenerations.delete(generation);
      turn.signal.removeEventListener("abort", onStoreAbort);
    }
  }

  async sendMessage(text: string, attachments?: readonly ChatAttachment[]): Promise<ChatTurnResult> {
    // 构造时指定已有 ID 也可能直接发送，不能把初始空 store 当成已加载。
    if (!this.transcript.loaded(this.activeSessionId)) {
      const generation = ++this.turnGeneration;
      try {
        const store = await this.loadSessionStore(this.activeSessionId, this.selectionGeneration);
        if (!store || generation !== this.turnGeneration) return { outcome: "cancelled", gate: null, receipts: [] };
      } catch (error) {
        if (generation === this.turnGeneration) this.store.failTurn(`无法恢复历史，已停止发送：${String(error)}`);
        return { outcome: "error", gate: null, receipts: [] };
      }
    }
    return await this.runTurn({ text, attachments, appendUserMessage: true });
  }

  async executePlan(messageId: string, sessionId = this.activeSessionId, displayed?: string): Promise<ChatTurnResult | null> {
    // 每个会话的气泡 ID 都从 turn-1 开始。旧回调必须同时匹配会话与末轮方案。
    if (this.disposables.isDisposed || !this.toolDispatch || sessionId !== this.activeSessionId || this.truncating.has(sessionId)) return null;
    const currentStore = this.store;
    if (this.getExecutionMode(sessionId) !== "plan") return null;
    const snapshot = currentStore.getSnapshot();
    const request = resolvePlanExecutionRequest(snapshot, messageId, displayed);
    if (!request) return null;
    // 若用户在原 Plan 请求中显式约定了检查项而方案正文省略，也一并登记。
    const offerIdx = snapshot.messages.findIndex((m) => m.id === messageId);
    for (let i = offerIdx - 1; i >= 0; i -= 1) {
      const msg = snapshot.messages[i];
      if (msg?.role === "user") {
        for (const spec of extractRequiredChecks(msg.content)) {
          this.ledger.addRequiredCheck(spec.dir, spec.command);
        }
        break;
      }
    }
    this.setExecutionMode("agent");
    return await this.runTurn(request);
  }

  async editAndResend(
    messageId: string,
    newText: string,
    attachments?: readonly ChatAttachment[],
  ): Promise<ChatTurnResult> {
    this.supersede("edit_and_resend");
    const currentStore = this.store;
    const messages = currentStore.getSnapshot().messages;
    const target = messages.find((m) => m.id === messageId);
    if (!target || target.role !== "user") {
      return { outcome: "error", gate: this.lastCompletionGate, receipts: [] };
    }
    const effectiveAttachments = attachments ?? target.attachments;
    if ((!newText.trim() && !effectiveAttachments?.length) || !(await this.truncateForRetry(target))) {
      return { outcome: "error", gate: this.lastCompletionGate, receipts: [] };
    }
    return await this.sendMessage(newText, effectiveAttachments);
  }

  async regenerateMessage(assistantMessageId: string): Promise<ChatTurnResult> {
    this.supersede("regenerate");
    const currentStore = this.store;
    const messages = currentStore.getSnapshot().messages;
    const assistantIdx = messages.findIndex((m) => m.id === assistantMessageId);
    if (assistantIdx < 0 || messages[assistantIdx]?.role !== "assistant") {
      return { outcome: "error", gate: this.lastCompletionGate, receipts: [] };
    }
    let userMsg: ChatMessageRecord | undefined;
    for (let i = assistantIdx - 1; i >= 0; i -= 1) {
      if (messages[i]?.role === "user") {
        userMsg = messages[i];
        break;
      }
    }
    if (!userMsg) {
      return { outcome: "error", gate: this.lastCompletionGate, receipts: [] };
    }
    const target = messages[assistantIdx];
    if (!target || !(await this.truncateForRetry(target))) {
      return { outcome: "error", gate: this.lastCompletionGate, receipts: [] };
    }
    return await this.runTurn({
      text: userMsg.content,
      attachments: userMsg.attachments,
      appendUserMessage: false,
    });
  }

  checkPendingDrafts(): Promise<readonly PendingStreamDraft[]> {
    return this.draftCoordinator.checkPendingDrafts();
  }

  restoreDraft(sessionId = this.activeSessionId): Promise<ChatMessageRecord | null> {
    return this.draftCoordinator.restoreDraft(sessionId);
  }

  discardDraft(sessionId = this.activeSessionId): Promise<void> {
    return this.draftCoordinator.discardDraft(sessionId);
  }

  private async runOfflinePreviewFallback(
    promptText: string,
    target?: { assistantMessageId?: string; userContent?: string },
  ): Promise<{
    outcome: "success";
    gate: CompletionGateResult;
    receipts: readonly ToolReceipt[];
  }> {
    const abortController = new AbortController();
    this.activeAbortController = abortController;
    return runOfflinePreviewTurn({
      store: this.store,
      workspaceRoot: this.workspaceRoot,
      workspaceRoots: this.workspaceRoots,
      signal: abortController.signal,
      emitMeta: () => this.emitMeta(),
      beginGeneration: () => ++this.turnGeneration,
      isCurrentGeneration: (generation) => this.turnGeneration === generation,
      setCompletionGate: (gate) => {
        this.lastCompletionGate = gate;
      },
    }, promptText, target);
  }

  async runDemoSequence(): Promise<void> {
    if (!this.offlineDemoOnGatewayUnavailable) {
      this.store.failTurn("当前为真实桌面模式，已禁用离线演示序列。");
      this.emitMeta();
      return;
    }
    this.supersede("start_demo");
    const demoPrompt = "请演示流式吐字、安全门禁拦截与 8 类信息卡片";
    await this.runOfflinePreviewFallback(demoPrompt, { userContent: demoPrompt });
  }

  stop(reason = "aborted_by_user"): void {
    this.turnGeneration += 1;
    this.question.abort(reason);
    if (this.activeWave3Session) {
      this.wave3Host.cancel(this.activeWave3Session);
      this.activeWave3Session = null;
    }
    if (this.activeAbortController) {
      this.activeAbortController.abort(reason);
      this.activeAbortController = null;
      this.activeTurnGeneration = null;
    }
    this.store.abortTurn(reason);
    this.emitMeta();
  }

  async compact(): Promise<string> {
    const currentStore = this.store;
    const messages = currentStore.getSnapshot().messages;
    const { transcript } = buildCompactionTranscript(
      messages.map((m) => ({ role: m.role, content: m.content })),
      computeAutoCompactWindow(this.contextWindowTokens),
    );

    currentStore.setCompacting(true);
    try {
      const result = await runCompaction({
        body: {
          model: this.resolveModelId() || "gpt-4o-mini",
          messages: [
            {
              role: "user",
              content: `请用简练中文总结以下对话上下文：\n\n${transcript}`,
            },
          ],
        },
        config: { ideContextWindow: this.contextWindowTokens },
        headers: {
          sessionId: this.activeSessionId,
          contextWindow: this.contextWindowTokens,
        },
        transport: async (req) => {
          const resp = await this.gatewayClient.compactSummary({
            body: req.body,
            headers: req.headers,
          });
          return extractCompactSummaryText(resp);
        },
      });
      this.lastCompactSummary = result.summary;
      this.emitMeta();
      return result.summary;
    } finally {
      currentStore.setCompacting(false);
    }
  }

  private async loadSessionStore(sessionId: string, selection?: number): Promise<ChatStore | null> {
    const existing = this.sessionStores.get(sessionId);
    if (existing && this.transcript.loaded(sessionId)) return existing;
    // 可见快照不含系统事件，不能用它的消息数替代原始 checkpoint。
    const events = await this.transcriptLoader?.(sessionId);
    const messages = events ? await replaySessionHistory(events) : await this.snapshotLoader?.(sessionId);
    if (this.disposables.isDisposed || (selection !== undefined && selection !== this.selectionGeneration)) return null;
    const current = this.sessionStores.get(sessionId);
    if (current && (current !== existing || current.getSnapshot().messages.length)) return current;
    const store = new ChatStore({ sessionId, initialMessages: messages ?? [] });
    if (messages?.some(m => m.role === "user")) this.titledSessions.add(sessionId);
    this.transcript.restore(sessionId, messages?.length ?? 0, events);
    this.sessionStores.set(sessionId, store);
    const mode = events && transcriptMode(events);
    if (mode && (mode === "plan" || !this.executionModes.has(sessionId))) this.executionModes.set(sessionId, mode);
    this.restorePlanMode(store);
    this.disposables.add(store);
    return store;
  }

  async switchSession(sessionId: string): Promise<ChatStore> {
    const selection = ++this.selectionGeneration;
    const previous = this.store;
    if (this.activeSessionId === sessionId && this.transcript.loaded(sessionId)) return previous;
    this.supersede("switch_session");

    // 读取期间保留旧 store。抢先发布新 ID 会让 getState() 创建空白 store 并截断后续重放。
    if (!await this.loadSessionStore(sessionId, selection) ||
        this.disposables.isDisposed || selection !== this.selectionGeneration) return previous;
    // 等待读取期间旧会话仍可发送，发布新会话前也要取消这段时间打开的问题。
    if (this.activeAbortController) this.supersede("switch_session");
    this.activeSessionId = sessionId;
    this.lastCompletionGate = null;
    this.lastCompactSummary = null;
    this.eventBus?.emit("session:selected", { sessionId });
    this.emitMeta();
    return this.store;
  }

  dispose(): void {
    if (this.disposables.isDisposed) return;
    this.stop("disposed");
    this.onDispose?.();
    this.metaListeners.clear();
    this.executionModes.clear();
    this.sessionStores.clear();
    this.disposables.dispose();
  }
}
