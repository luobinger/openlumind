/**
 * 微内核端到端对话编排器（`app/chatOrchestrator.ts`）。
 * 零耦合串联：`core/gateway` + `core/security` + `features/agent` + `features/context` + `features/chat/engine`。
 * 依赖边界：禁止从 `shared` 顶层 JSX 桶导入，仅从 `@/shared/disposable` 导入。
 */

import { replaySessionHistory } from "./sessionHistory";
import type { AppEventMap, TypedEventBus } from "../core/events";
import {
  GatewayClient,
  GatewayStreamProtocolError,
  GatewayStreamResumeError,
  normalizeContextWindow,
  type GatewayHeaderOptions,
  type SseEvent,
} from "../core/gateway";
import { evaluateSecurityGates, type GateDecision } from "../core/security";
import { createLoopApproval, type AgentApprovalOptions } from "../features/agent/approvalPolicy";
import {
  buildToolRequestPlan,
  checkToolCapability,
  createEvidenceLedger,
  formatToolLoopMessages,
  routeMachineToolCall,
  runToolLoop,
  type AgentToolCall,
  type CompletionGateResult,
  type DynamicMcpToolSpec,
  type EvidenceLedger,
  type MachineToolDeps,
  type ReceiptLike,
  type ToolLoopCall,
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
  type ChatAttachment,
  type ChatMessageContent,
} from "../features/chat/ui/attachments";
import {
  buildVoiceStylePrompt,
  type VoiceStyle,
} from "../features/chat/markdown/voiceStylePrompt";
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
  DEMO_CHUNKS,
  estimateStoreTokens,
  extractAutoTitle,
  extractCompactSummaryText,
  normalizePendingStreamDrafts,
  parseToolArgs,
  serializeReceiptForCard,
  type SessionsPersistPort,
} from "./chatOrchestratorHelpers";
import {
  authorizePlanToolCall,
  createPlanStreamGuard,
  isPlanOfferResult,
  resolveGatewayMode,
  resolvePlanExecutionRequest,
  shouldRestorePlanMode,
} from "./chatOrchestratorPlan";

export {
  createDefaultSessionsPersist,
  extractAutoTitle,
  normalizePendingStreamDrafts,
  type SessionsPersistPort,
} from "./chatOrchestratorHelpers";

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
  readonly contextWindow?: number;
  readonly eventBus?: TypedEventBus<AppEventMap>;
  readonly initialStore?: ChatStore;
  readonly wave3Deps?: DefaultWave3HostDepsOptions;
  readonly toolDispatch?: (call: AgentToolCall, signal: AbortSignal) => Promise<ReceiptLike | null | undefined>;
  /** 当前设置（advisor/wallAutoAdvisor）与动态 MCP 清单：只下发设置/模式允许的工具。 */
  readonly toolSettingsProvider?: () => { readonly advisor?: boolean; readonly wallAutoAdvisor?: boolean };
  readonly mcpToolsProvider?: () => readonly DynamicMcpToolSpec[];
  readonly machineProbe?: MachineToolDeps["invokeMachineProbe"];
  readonly requestApproval?: (
    call: AgentToolCall,
    decision: GateDecision,
    signal: AbortSignal,
  ) => Promise<boolean>;
  readonly transcriptLoader?: (sessionId: string) => Promise<TranscriptEvent[]>;
  readonly snapshotLoader?: (sessionId: string) => Promise<ChatMessageRecord[] | null>;
  readonly sessionsPersist?: SessionsPersistPort;
  readonly onTitleSuggested?: (sessionId: string, title: string) => void;
  readonly onTurnComplete?: (info: { sessionId: string; outcome: ChatTurnResult["outcome"]; durationMs: number }) => void;
  readonly onDispose?: () => void;
  readonly titleSummarizer?: (text: string, signal: AbortSignal) => Promise<string | null | undefined>;
  readonly offlineDemoOnGatewayUnavailable?: boolean;
}

interface ParsedSseTurnResult {
  text: string;
  thinking: string;
  calls: ToolLoopCall[];
}

class TranscriptWriteError extends Error {}

/**
 * Wave3 上下文事件只接受宿主确认过的真实项目根：
 * - ChatOrchestrator 的默认 "/workspace" 只是测试/预览占位（目录不存在）；
 * - 桌面 bootstrap 在未打开工作区时传 ""（空 root）；
 * - 单段路径（如 "/fixture"）和相对路径不是桌面注册过的项目根，网关也会拒。
 * 返回规范化后的绝对项目根；不可信时返回 ""，让 wave3Host 走既有 legacy 分支。
 */
function trustedProjectRoot(raw: unknown): string {
  if (typeof raw !== "string") return "";
  const normalized = raw.trim().replace(/\\/g, "/").replace(/\/+$/, "");
  if (!normalized || /[\r\n\0]/.test(normalized)) return "";
  if (normalized.toLowerCase() === "/workspace") return "";
  if (/^[A-Za-z]:/.test(normalized)) {
    return /^[A-Za-z]:\/./.test(normalized) && !normalized.split("/").includes("..") ? normalized : "";
  }
  if (!normalized.startsWith("/")) return "";
  const segments = normalized.split("/").filter(Boolean);
  if (segments.length < 2 || segments.includes("..")) return "";
  return normalized;
}

export class ChatOrchestrator implements Disposable {
  private readonly disposables = new DisposableStore();
  private readonly metaListeners = new Set<() => void>();
  private readonly sessionStores = new Map<string, ChatStore>();
  private readonly startedSessions = new Set<string>();

  private workspaceRoot: string;
  private workspaceRoots: readonly string[];
  private readonly gatewayClient: GatewayClient;
  private readonly model: string;
  private readonly modelProvider?: () => string | null | undefined;
  private readonly approvalOptions: AgentApprovalOptions;
  private readonly eventBus?: TypedEventBus<AppEventMap>;
  private readonly toolDispatch?: ChatOrchestratorOptions["toolDispatch"];
  private readonly toolSettingsProvider?: ChatOrchestratorOptions["toolSettingsProvider"];
  private readonly mcpToolsProvider?: ChatOrchestratorOptions["mcpToolsProvider"];
  private readonly machineProbe?: MachineToolDeps["invokeMachineProbe"];
  private readonly requestApproval?: ChatOrchestratorOptions["requestApproval"];
  private readonly transcriptLoader?: ChatOrchestratorOptions["transcriptLoader"];
  private readonly snapshotLoader?: ChatOrchestratorOptions["snapshotLoader"];
  private readonly sessionsPersist?: SessionsPersistPort;
  private readonly onTitleSuggested?: ChatOrchestratorOptions["onTitleSuggested"];
  private readonly onTurnComplete?: ChatOrchestratorOptions["onTurnComplete"];
  private readonly onDispose?: ChatOrchestratorOptions["onDispose"];
  private readonly titleSummarizer?: ChatOrchestratorOptions["titleSummarizer"];
  private readonly offlineDemoOnGatewayUnavailable: boolean;
  private readonly sessionSequences = new Map<string, number>();
  private readonly sessionWrites = new Map<string, Promise<void>>();
  private readonly truncating = new Set<string>();
  private selectionGeneration = 0;
  private readonly titledSessions = new Set<string>();
  private readonly pendingDraftsMap = new Map<string, PendingStreamDraft>();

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
  private turnGeneration = 0;

  constructor(options: ChatOrchestratorOptions = {}) {
    this.workspaceRoot = options.workspaceRoot ?? "/workspace";
    this.workspaceRoots = options.workspaceRoots ?? [this.workspaceRoot];
    this.gatewayClient =
      options.gatewayClient ??
      new GatewayClient({ baseUrl: options.gatewayBaseUrl });
    this.model = options.model ?? (options.modelProvider ? "" : "gpt-4o-mini");
    this.modelProvider = options.modelProvider;
    this.approvalOptions = { mode: options.mode, readSecuritySettings: options.readSecuritySettings };
    this.voiceStyle = options.voiceStyle ?? "default";
    this.contextWindowTokens = normalizeContextWindow(options.contextWindow) ?? 128_000;
    this.eventBus = options.eventBus;
    this.toolDispatch = options.toolDispatch;
    this.toolSettingsProvider = options.toolSettingsProvider;
    this.mcpToolsProvider = options.mcpToolsProvider;
    this.machineProbe = options.machineProbe;
    this.requestApproval = options.requestApproval;
    this.transcriptLoader = options.transcriptLoader;
    this.snapshotLoader = options.snapshotLoader;
    this.sessionsPersist = options.sessionsPersist;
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
    this.sessionSequences.set(this.activeSessionId, initialStore.getSnapshot().messages.length);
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
      pendingDrafts: Array.from(this.pendingDraftsMap.values()),
      activePendingDraft: this.pendingDraftsMap.get(this.activeSessionId) ?? null,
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
    if (this.activeAbortController) this.stop("workspace_changed");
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
    this.executionModes.set(sessionId, value);
    this.emitMeta();
  }

  private resolveModelId(): string {
    const dynamic = this.modelProvider?.();
    if (typeof dynamic === "string" && dynamic.trim()) {
      return dynamic.trim();
    }
    return this.model.trim();
  }

  private persistEvent(sessionId: string, message: Record<string, unknown>): Promise<void> {
    const port = this.sessionsPersist;
    const sequence = this.sessionSequences.get(sessionId) ?? 0;
    this.sessionSequences.set(sessionId, sequence + 1);
    if (!port) return Promise.resolve();
    // 同一会话严格顺序写。前一条失败后禁止跳号落盘，避免产生不可重放的事件洞。
    const previous = this.sessionWrites.get(sessionId) ?? Promise.resolve();
    const write = previous.then(() => port.appendTranscriptEvent(sessionId, message, sequence)
      .catch((error) => {
        throw new TranscriptWriteError(`历史未保存，已暂停此会话的后续写入：${String(error)}`);
      }));
    this.sessionWrites.set(sessionId, write);
    return write;
  }

  private async truncateForRetry(message: ChatMessageRecord): Promise<boolean> {
    const store = this.store;
    const id = this.activeSessionId;
    if (this.truncating.has(id)) return false;
    const generation = this.turnGeneration;
    const length = message.transcriptStart ?? this.sessionSequences.get(id) ?? 0;
    this.truncating.add(id);
    try {
      await this.sessionWrites.get(id);
      if (generation !== this.turnGeneration || this.disposables.isDisposed) return false;
      await this.sessionsPersist?.truncateTranscript?.(id, length, this.sessionSequences.get(id));
      this.sessionSequences.set(id, length);
      store.truncateFrom(message.id);
      return !this.disposables.isDisposed && generation === this.turnGeneration && id === this.activeSessionId;
    } catch (error) {
      store.failTurn(`无法更新历史，已停止重试：${String(error)}`);
      return false;
    } finally {
      this.truncating.delete(id);
    }
  }

  private createWave3Session(conversationMode = "agent"): Wave3SessionLike {
    // wave3Host.prepare 只从 session.project 取 snapshot.root；不接当前项目根时
    // 桌面真实入口的 PreToolUse/PostToolUse 会走空 root legacy 分支，永远不到网关。
    // 每轮新建 session 并读取当时的 workspaceRoot，切换项目/会话不会复用旧根。
    const project = trustedProjectRoot(this.workspaceRoot);
    return {
      id: this.activeSessionId,
      ...(project ? { project } : {}),
      // 会话模式供上下文工具/顾问判断 plan/chat/agent；审批档位由 createLoopApproval 独立实时读取。
      mode: conversationMode,
      model: this.resolveModelId() || "unconfigured",
      contextWindow: this.contextWindowTokens,
    };
  }

  private async ensureSessionPrepared(
    session: Wave3SessionLike,
    prompt: string,
  ): Promise<void> {
    this.startedSessions.add(session.id);
    await this.wave3Host.prepare(session, prompt);
  }

  private async streamModelTurn(params: {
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
    const stylePrompt = buildVoiceStylePrompt(this.voiceStyle);
    const messages = formatToolLoopMessages(params.history, stylePrompt, params.initialUserContent);
    const gatewayMode = resolveGatewayMode(params.executionMode, Boolean(this.toolDispatch));
    const toolSettings = this.toolSettingsProvider?.() ?? {};
    const dynamicMcpTools = this.mcpToolsProvider?.() ?? [];
    // 只下发 Next 已接通且当前模式/设置允许的工具；空列表显式发 `x-ide-tools: ""`
    // 通知网关本轮禁用工具（Ask 模式），不能省略头让网关回退到 92 项目录缺省。
    const toolPlan = buildToolRequestPlan({
      gatewayMode,
      advisorEnabled: toolSettings.advisor,
      wallAutoAdvisor: toolSettings.wallAutoAdvisor,
      dynamicMcpTools,
    });

    const headers: GatewayHeaderOptions = {
      sessionId: this.activeSessionId,
      contextWindow: this.contextWindowTokens,
      voice: this.voiceStyle,
      projectRoot: encodeURI(this.workspaceRoot),
      // 网关按模式装配提示词与工具目录；本地审批按每次调用的安全设置执行。
      mode: gatewayMode,
      modelId: resolvedModel,
      tools: toolPlan.staticTools.join(","),
    };

    const acc = {
      text: "",
      thinking: "",
      toolCalls: new Map<number, { id: string; name: string; argsText: string }>(),
    };

    const planGuard = createPlanStreamGuard(params.executionMode);
    const consumeEvent = (evt: SseEvent) => {
      if (evt.isDone) { planGuard.markDone(); return; }
      if (!evt.data) return;
      if (params.signal.aborted || this.turnGeneration !== params.generation) return;

      let parsed: Record<string, unknown>;
      try {
        parsed = JSON.parse(evt.data) as Record<string, unknown>;
      } catch {
        return;
      }

      const choices = parsed.choices as Array<Record<string, unknown>> | undefined;
      // 多候选分帧到达时，只装配候选 0，避免把不同候选的同号工具拼成一个调用。
      const choice = choices?.find((entry) => (entry.index ?? 0) === 0);
      if (choices?.length && !choice) return;
      planGuard.observe(choice, parsed.error);
      const delta = (choice?.delta as Record<string, unknown> | undefined) ?? parsed;

      const textDelta =
        typeof delta.content === "string"
          ? delta.content
          : typeof delta.text === "string"
            ? delta.text
            : "";
      if (textDelta) {
        acc.text += textDelta;
        store.appendTextDelta(params.assistantMessageId, textDelta);
        this.emitMeta();
      }

      const thinkingDelta =
        typeof delta.reasoning_content === "string"
          ? delta.reasoning_content
          : typeof delta.thinking === "string"
            ? delta.thinking
            : "";
      if (thinkingDelta) {
        acc.thinking += thinkingDelta;
        store.appendThinkingDelta(params.assistantMessageId, thinkingDelta);
        this.emitMeta();
      }

      if ((textDelta || thinkingDelta) && this.sessionsPersist?.appendDraft) {
        void this.sessionsPersist
          .appendDraft(this.activeSessionId, params.generation, textDelta, thinkingDelta)
          .catch(() => {});
      }

      const deltaCalls = delta.tool_calls as Array<Record<string, unknown>> | undefined;
      if (Array.isArray(deltaCalls)) {
        for (const tc of deltaCalls) {
          const idx = typeof tc.index === "number" ? tc.index : 0;
          const current = acc.toolCalls.get(idx) ?? {
            id: typeof tc.id === "string" && tc.id ? tc.id : `call_${idx}`,
            name: "",
            argsText: "",
          };
          if (typeof tc.id === "string" && tc.id) {
            current.id = tc.id;
          }
          const fn = tc.function as Record<string, unknown> | undefined;
          if (typeof fn?.name === "string" && fn.name) {
            current.name += fn.name;
          } else if (typeof tc.name === "string" && tc.name) {
            current.name += tc.name;
          }
          if (typeof fn?.arguments === "string" && fn.arguments) {
            current.argsText += fn.arguments;
          } else if (typeof tc.arguments === "string" && tc.arguments) {
            current.argsText += tc.arguments;
          }
          acc.toolCalls.set(idx, current);
        }
      }
    };

    for await (const evt of this.gatewayClient.streamChatCompletions({
      headers,
      body: {
        model: resolvedModel,
        messages,
        // 网关遇到重复失败还会独立判断是否咨询，关闭时同步阻止这条路径。
        ...(toolPlan.staticTools.includes("advisor") ? {} : { wallAutoAdvisor: false }),
        ...(toolPlan.bodyTools.length > 0 ? { tools: [...toolPlan.bodyTools] } : {}),
      },
      signal: params.signal,
    })) {
      if (params.signal.aborted || this.turnGeneration !== params.generation) {
        break;
      }
      consumeEvent(evt);
    }

    planGuard.assertComplete(params.signal);

    const calls: ToolLoopCall[] = Array.from(acc.toolCalls.entries())
      .sort(([a], [b]) => a - b)
      .map(([, tc]) => {
        const canonical = canonicalizeModelToolCall(tc.name, parseToolArgs(tc.argsText));
        return { id: tc.id, name: canonical.name, args: canonical.args };
      });

    return {
      text: acc.text,
      thinking: acc.thinking,
      calls,
    };
  }

  private syncReceiptsToStore(
    assistantMessageId: string,
    receipts: readonly ToolReceipt[],
    gateReasons: ReadonlyMap<string, string>,
  ): void {
    const store = this.store;
    const existing = store
      .getSnapshot()
      .messages.find((m) => m.id === assistantMessageId)?.toolCalls;

    for (const receipt of receipts) {
      const already = existing?.find((tc) => tc.id === receipt.operationId);
      if (!already) {
        store.setToolRunning(assistantMessageId, {
          id: receipt.operationId,
          name: receipt.toolName,
          argumentsText: receipt.argsSummary,
        });
      }
      store.setToolResult(
        assistantMessageId,
        receipt.operationId,
        serializeReceiptForCard(receipt, gateReasons.get(receipt.operationId)),
        receipt.ok,
      );
    }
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

    this.stop("superseded_by_new_turn");

    const startedAt = Date.now();
    const generation = ++this.turnGeneration;
    const sessionId = this.activeSessionId;
    const currentStore = this.store;
    const executionMode = this.getExecutionMode(sessionId);
    const isFirstUserTurn =
      params.appendUserMessage &&
      !this.titledSessions.has(sessionId) &&
      !currentStore.getSnapshot().messages.some((m) => m.role === "user");

    const startSequence = this.sessionSequences.get(sessionId) ?? 0;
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

    // 轮次开始时固定执行方式：中途切模式或切会话都不改变本轮权限。
    const askOnly = executionMode === "ask";
    const modelUserContent = buildChatContentParts(trimmed, params.attachments);
    const loopPrompt = trimmed || "请分析附加的文件或图片。";

    const abortController = new AbortController();
    this.activeAbortController = abortController;

    const onStoreAbort = () => {
      abortController.abort(turn.signal.reason ?? "aborted_by_user");
    };
    if (turn.signal.aborted) {
      onStoreAbort();
    } else {
      turn.signal.addEventListener("abort", onStoreAbort, { once: true });
    }

    const approval = createLoopApproval(this.approvalOptions);
    const conversationMode = executionMode === "plan" ? "plan" : executionMode === "ask" ? "chat" : "agent";
    const session = this.createWave3Session(conversationMode);
    const wave3Run: Wave3RunLike = {
      session, mode: conversationMode, model: session.model,
      _runId: `${sessionId}:${generation}`, _typedText: loopPrompt, _originalText: trimmed,
      root: this.workspaceRoot,
      task: loopPrompt, messages: [], config: { model: session.model || "" },
    };
    this.activeWave3Session = session;

    const gateReasons = new Map<string, string>();

    try {
      if (params.appendUserMessage) {
        await this.persistEvent(sessionId, {
          role: "user",
          content: trimmed,
          ...(hasAttachments ? { attachments: params.attachments } : {}),
          ...(executionMode === "plan" ? { _ideMeta: { planRequest: true } } : {}),
          ...(params.planSource?.id ? { planSourceId: params.planSource.id } : {}),
          ...(params.planSource?.seq !== undefined ? { planSourceSeq: params.planSource.seq } : {}),
          ts: Date.now(),
        });
        if (generation !== this.turnGeneration) return { outcome: "cancelled", gate: null, receipts: [] };
      }
      await this.ensureSessionPrepared(session, loopPrompt);
      this.wave3Host.bind(wave3Run);
      const capabilityGatewayMode = resolveGatewayMode(executionMode, Boolean(this.toolDispatch));
      const result = await runToolLoop(loopPrompt, {
        root: this.workspaceRoot,
        workspaceRoots: this.workspaceRoots,
        ledger: this.ledger,
        mode: approval.mode,
        signal: abortController.signal,
        securityGate: approval.securityGate,
        requestApproval: this.requestApproval,
        authorizeTool: (call) => {
          const planCall = call.type === "skill" ? { ...call, type: "read_skill" } : call;
          const plan = executionMode === "plan" ? authorizePlanToolCall(planCall) : null;
          return plan ?? this.wave3Host.authorizeTool(call, { session, run: wave3Run });
        },
        capabilityGate: (call) =>
          checkToolCapability(call as Record<string, unknown>, {
            gatewayMode: capabilityGatewayMode,
            dynamicMcpTools: this.mcpToolsProvider?.() ?? [],
          }),
        model: async ({ history, signal }) => {
          if (signal.aborted || this.turnGeneration !== generation) {
            return { text: "", calls: [] };
          }
          wave3Run.messages = formatToolLoopMessages(history, undefined, modelUserContent);
          const response = await this.streamModelTurn({
            executionMode,
            history,
            initialUserContent: modelUserContent,
            assistantMessageId: turn.assistantMessageId,
            signal,
            generation,
          });
          if (askOnly && response.calls.length) throw new Error("Ask 模式不执行工具，请切换到 Agent 后重试。");
          return response;
        },
        dispatch: async (call, signal, callId) => {
          if (signal.aborted || this.turnGeneration !== generation) {
            return { ok: false, cancelled: true };
          }

          currentStore.setToolRunning(turn.assistantMessageId, {
            id: callId,
            name: call.type,
            argumentsText: JSON.stringify(call),
          });

          wave3Run.signal = signal;
          wave3Run.goalRev = this.ledger.goalRev();
          // update_plan 落到会话 checklist IPC 时需要当前会话 ID；分发入口注入，避免模型伪造。
          const dispatchCall: AgentToolCall = call.type === "update_plan" && !call.sessionId ? { ...call, sessionId } : call;
          const receipt = (await this.wave3Host.tool(
            { ...dispatchCall, type: call.type, paths: call.paths ? [...call.paths] : undefined },
            wave3Run,
            async () => {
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
                const dispatched = await this.toolDispatch(dispatchCall, signal);
                return dispatched ?? { ok: false, content: "桌面工具未返回执行回执。" };
              }
              return {
                ok: false,
                exitCode: 1,
                content: `未配置桌面端工具分发器，无法执行工具 ${call.type}。`,
              } satisfies ReceiptLike;
            },
            false,
            { beforeExecute: () => approval.beforeDispatch(signal) },
          )) as ReceiptLike;

          return receipt;
        },
      });

      if (this.turnGeneration !== generation || abortController.signal.aborted) {
        if (this.turnGeneration === generation) currentStore.abortTurn("aborted_by_user");
        return {
          outcome: "cancelled",
          gate: result.gate,
          receipts: result.receipts,
        };
      }

      for (const receipt of result.receipts) {
        if (receipt.status === "denied") {
          gateReasons.set(
            receipt.operationId,
            receipt.failure?.code ?? receipt.firstError ?? "安全门禁拦截",
          );
        }
      }

      this.syncReceiptsToStore(turn.assistantMessageId, result.receipts, gateReasons);
      this.lastCompletionGate = result.gate;
      // 正常完成也会释放 ChatStore 的 AbortScope。不要把收尾落盘错误误判为取消。
      turn.signal.removeEventListener("abort", onStoreAbort);
      currentStore.completeTurn(turn.assistantMessageId, this.sessionSequences.get(sessionId));
      const completedMsg = currentStore
        .getSnapshot()
        .messages.find((m) => m.id === turn.assistantMessageId);
      const planOffer = isPlanOfferResult(executionMode, result, completedMsg);
      await this.persistEvent(sessionId, {
        role: "assistant",
        content: completedMsg?.content ?? result.text,
        reasoning: completedMsg?.thinking ?? "",
        toolCalls: completedMsg?.toolCalls ?? [],
        ...(planOffer ? { _ideMeta: { planOffer: true } } : {}),
        ts: Date.now(),
      });
      if (generation !== this.turnGeneration) return { outcome: "cancelled", gate: null, receipts: [] };
      if (planOffer) currentStore.markPlanOffer(turn.assistantMessageId);
      void this.sessionsPersist?.clearDraft?.(sessionId).catch(() => {});
      this.pendingDraftsMap.delete(sessionId);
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
      if (abortController.signal.aborted || this.turnGeneration !== generation) {
        if (this.turnGeneration === generation) currentStore.abortTurn("aborted_by_user");
        return {
          outcome: "cancelled",
          gate: this.lastCompletionGate,
          receipts: [],
        };
      }

      if (executionMode !== "plan" && this.offlineDemoOnGatewayUnavailable && !this.toolDispatch &&
          !(error instanceof GatewayStreamProtocolError || error instanceof GatewayStreamResumeError)) {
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
      }
      turn.signal.removeEventListener("abort", onStoreAbort);
    }
  }

  async sendMessage(
    text: string,
    attachments?: readonly ChatAttachment[],
  ): Promise<ChatTurnResult> {
    return await this.runTurn({
      text,
      attachments,
      appendUserMessage: true,
    });
  }

  async executePlan(messageId: string, sessionId = this.activeSessionId): Promise<ChatTurnResult | null> {
    // 每个会话的气泡 ID 都从 turn-1 开始。旧回调必须同时匹配会话与末轮方案。
    if (this.disposables.isDisposed || !this.toolDispatch || sessionId !== this.activeSessionId || this.truncating.has(sessionId)) return null;
    const currentStore = this.store;
    const request = resolvePlanExecutionRequest(currentStore.getSnapshot(), messageId);
    if (!request) return null;
    currentStore.markPlanOffer(null);
    this.setExecutionMode("agent");
    return await this.runTurn(request);
  }

  async editAndResend(
    messageId: string,
    newText: string,
    attachments?: readonly ChatAttachment[],
  ): Promise<ChatTurnResult> {
    this.stop("edit_and_resend");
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
    this.stop("regenerate");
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

  async checkPendingDrafts(): Promise<readonly PendingStreamDraft[]> {
    if (!this.sessionsPersist?.readAllDrafts) {
      return [];
    }
    try {
      const raw = await this.sessionsPersist.readAllDrafts();
      const drafts = normalizePendingStreamDrafts(raw);
      this.pendingDraftsMap.clear();
      for (const draft of drafts) {
        this.pendingDraftsMap.set(draft.sessionId, draft);
      }
      this.emitMeta();
      return drafts;
    } catch {
      return [];
    }
  }

  async restoreDraft(sessionId = this.activeSessionId): Promise<ChatMessageRecord | null> {
    if (!this.pendingDraftsMap.has(sessionId) && this.sessionsPersist?.readAllDrafts) {
      await this.checkPendingDrafts();
    }
    const draft = this.pendingDraftsMap.get(sessionId);
    if (!draft) {
      return null;
    }
    let targetStore = this.sessionStores.get(sessionId);
    if (!targetStore) {
      targetStore = new ChatStore({ sessionId });
      this.sessionStores.set(sessionId, targetStore);
      this.disposables.add(targetStore);
    }
    const restored = targetStore.appendRecoveredMessage({
      id: `draft-recovered-${sessionId}-${draft.gen}-${Date.now()}`,
      role: "assistant",
      content: draft.text,
      thinking: draft.reasoning,
      createdAt: Date.now(),
      settled: true,
      error: "已从断流草稿恢复（未完成）",
    });
    this.pendingDraftsMap.delete(sessionId);
    if (this.sessionsPersist?.clearDraft) {
      try {
        await this.sessionsPersist.clearDraft(sessionId);
      } catch {
        // 清理失败不阻断本地已恢复文本
      }
    }
    this.emitMeta();
    return restored;
  }

  async discardDraft(sessionId = this.activeSessionId): Promise<void> {
    this.pendingDraftsMap.delete(sessionId);
    if (this.sessionsPersist?.clearDraft) {
      try {
        await this.sessionsPersist.clearDraft(sessionId);
      } catch {
        // 忽略清理错误
      }
    }
    this.emitMeta();
  }

  private async runOfflinePreviewFallback(
    promptText: string,
    target?: { assistantMessageId?: string; userContent?: string },
  ): Promise<{
    outcome: "success";
    gate: CompletionGateResult;
    receipts: readonly ToolReceipt[];
  }> {
    const currentStore = this.store;
    const generation = ++this.turnGeneration;
    const assistantMessageId =
      target?.assistantMessageId ??
      currentStore.startTurn({ userContent: target?.userContent ?? promptText }).assistantMessageId;
    this.emitMeta();
    const abortController = new AbortController();
    this.activeAbortController = abortController;

    const demoLedger = createEvidenceLedger(this.workspaceRoot);
    const receipts: ToolReceipt[] = [];
    const gateReasons = new Map<string, string>();

    const loopResult = await runToolLoop(promptText, {
      root: this.workspaceRoot,
      workspaceRoots: this.workspaceRoots,
      ledger: demoLedger,
      mode: "default",
      signal: abortController.signal,
      securityGate: evaluateSecurityGates,
      model: async ({ round }) => {
        if (round === 0) {
          return {
            text: "",
            calls: [
              { id: "demo_danger_1", name: "cmd", args: { command: "rm -rf /" } },
              { id: "demo_machine_1", name: "machine", args: { action: "overview" } },
            ],
          };
        }
        return { text: DEMO_CHUNKS.join(""), calls: [] };
      },
      dispatch: async (call) => {
        if (call.type === "machine") {
          const machineRes = await routeMachineToolCall(call, {
            invokeMachineProbe: async () => ({
              ok: true,
              supported: true,
              text: "系统概览：macOS · 8787 离线预览演示模式 · 只读探针已放行",
            }),
          });
          return { ok: machineRes.ok, exitCode: 0, content: machineRes.content };
        }
        return { ok: true, exitCode: 0, content: "ok" };
      },
    });

    for (const r of loopResult.receipts) {
      receipts.push(r);
      if (r.status === "denied") {
        gateReasons.set(r.operationId, r.firstError ?? "高危命令拦截");
      }
    }
    this.syncReceiptsToStore(assistantMessageId, receipts, gateReasons);
    this.emitMeta();

    currentStore.appendThinkingDelta(
      assistantMessageId,
      "离线预览模式：正在演练安全门禁拦截 rm -rf /、放行 machine(overview) 探针，并流式推送 8 类信息卡片…",
    );
    this.emitMeta();

    for (const chunk of DEMO_CHUNKS) {
      if (abortController.signal.aborted || this.turnGeneration !== generation) {
        currentStore.abortTurn("aborted_by_user");
        this.emitMeta();
        return { outcome: "success", gate: loopResult.gate, receipts };
      }
      currentStore.appendTextDelta(assistantMessageId, chunk);
      this.emitMeta();
      await new Promise((resolve) => setTimeout(resolve, 45));
    }

    currentStore.completeTurn(assistantMessageId);
    this.lastCompletionGate = loopResult.gate;
    this.emitMeta();
    return { outcome: "success", gate: loopResult.gate, receipts };
  }

  async runDemoSequence(): Promise<void> {
    if (!this.offlineDemoOnGatewayUnavailable) {
      this.store.failTurn("当前为真实桌面模式，已禁用离线演示序列。");
      this.emitMeta();
      return;
    }
    this.stop("start_demo");
    const demoPrompt = "请演示流式吐字、安全门禁拦截与 8 类信息卡片";
    await this.runOfflinePreviewFallback(demoPrompt, { userContent: demoPrompt });
  }

  stop(reason = "aborted_by_user"): void {
    this.turnGeneration += 1;
    if (this.activeWave3Session) {
      this.wave3Host.cancel(this.activeWave3Session);
      this.activeWave3Session = null;
    }
    if (this.activeAbortController) {
      this.activeAbortController.abort(reason);
      this.activeAbortController = null;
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

  async switchSession(sessionId: string): Promise<ChatStore> {
    const selection = ++this.selectionGeneration;
    const previous = this.store;
    if (this.activeSessionId === sessionId) return previous;
    this.stop("switch_session");

    // 读取期间保留旧 store。抢先发布新 ID 会让 getState() 创建空白 store 并截断后续重放。
    if (!this.sessionStores.has(sessionId)) {
      let messages = await this.snapshotLoader?.(sessionId);
      let total = messages?.length ?? 0;
      if (!messages && this.transcriptLoader) {
        const events = await this.transcriptLoader(sessionId);
        total = events.length;
        messages = await replaySessionHistory(events);
      }
      if (this.disposables.isDisposed || selection !== this.selectionGeneration) return previous;
      const nextStore = new ChatStore({ sessionId, initialMessages: messages ?? [] });
      if (messages?.some((m) => m.role === "user")) this.titledSessions.add(sessionId);
      this.sessionSequences.set(sessionId, total);
      this.sessionStores.set(sessionId, nextStore);
      this.restorePlanMode(nextStore);
      this.disposables.add(nextStore);
    }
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
