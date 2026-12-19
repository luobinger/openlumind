/**
 * 微内核端到端对话编排器（`app/chatOrchestrator.ts`）。
 * 零耦合串联：`core/gateway` + `core/security` + `features/agent` + `features/context` + `features/chat/engine`。
 * 依赖边界：禁止从 `shared` 顶层 JSX 桶导入，仅从 `@/shared/disposable` 导入。
 */

import type { AppEventMap, TypedEventBus } from "../core/events";
import {
  GatewayClient,
  normalizeContextWindow,
  type GatewayHeaderOptions,
  type SseEvent,
} from "../core/gateway";
import {
  evaluateSecurityGates,
  type ApprovalMode,
  type GateDecision,
  type SecurityGateRequest,
} from "../core/security";
import {
  createEvidenceLedger,
  routeMachineToolCall,
  runToolLoop,
  type AgentToolCall,
  type CompletionGateResult,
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
  replayTranscriptToMessages,
  runCompaction,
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
  createDefaultWave3HostDeps,
  createWave3ContextHost,
  type DefaultWave3HostDepsOptions,
  type Wave3ContextHost,
  type Wave3SessionLike,
} from "../features/context";
import {
  DisposableStore,
  toDisposable,
  type Disposable,
} from "../shared/disposable";
import {
  extractAutoTitle,
  normalizePendingStreamDrafts,
  type SessionsPersistPort,
} from "./chatOrchestratorHelpers";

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
}

export interface ChatOrchestratorOptions {
  readonly sessionId?: string;
  readonly workspaceRoot?: string;
  readonly workspaceRoots?: readonly string[];
  readonly gatewayClient?: GatewayClient;
  readonly gatewayBaseUrl?: string;
  readonly model?: string;
  readonly modelProvider?: () => string | null | undefined;
  readonly mode?: ApprovalMode;
  readonly voiceStyle?: VoiceStyle;
  readonly contextWindow?: number;
  readonly eventBus?: TypedEventBus<AppEventMap>;
  readonly initialStore?: ChatStore;
  readonly wave3Deps?: DefaultWave3HostDepsOptions;
  readonly toolDispatch?: (call: AgentToolCall, signal: AbortSignal) => Promise<ReceiptLike | null | undefined>;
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
  readonly titleSummarizer?: (text: string, signal: AbortSignal) => Promise<string | null | undefined>;
  readonly offlineDemoOnGatewayUnavailable?: boolean;
}

interface ParsedSseTurnResult {
  text: string;
  thinking: string;
  calls: ToolLoopCall[];
}

function serializeReceiptForCard(receipt: ToolReceipt, gateReason?: string): string {
  return JSON.stringify({
    __olReceipt: true,
    status: receipt.status,
    gateReason: gateReason ?? (receipt.status === "denied" ? receipt.firstError : undefined),
    exitCode: receipt.exitCode ?? null,
    firstError: receipt.firstError,
    argsSummary: receipt.argsSummary,
    content: receipt.content,
  });
}

function parseToolArgs(raw: string): Record<string, unknown> {
  const trimmed = raw.trim();
  if (!trimmed) return {};
  try {
    const parsed = JSON.parse(trimmed) as unknown;
    return parsed && typeof parsed === "object" && !Array.isArray(parsed)
      ? (parsed as Record<string, unknown>)
      : {};
  } catch {
    return {};
  }
}

function extractCompactSummaryText(resp: Record<string, unknown>): string {
  if (typeof resp.summary === "string" && resp.summary.trim()) {
    return resp.summary.trim();
  }
  if (typeof resp.content === "string" && resp.content.trim()) {
    return resp.content.trim();
  }
  const choices = resp.choices;
  if (Array.isArray(choices) && choices.length > 0) {
    const first = choices[0] as Record<string, unknown> | undefined;
    const msg = first?.message as Record<string, unknown> | undefined;
    if (typeof msg?.content === "string" && msg.content.trim()) {
      return msg.content.trim();
    }
    if (typeof first?.text === "string" && first.text.trim()) {
      return first.text.trim();
    }
  }
  return "已完成轻量对话压缩。";
}

function mapReplayedToChatMessages(
  replayed: Awaited<ReturnType<typeof replayTranscriptToMessages>>,
): ChatMessageRecord[] {
  return replayed.map((item, index) => ({
    id: `replayed-${item.anchorSeq}-${index}`,
    role: item.role,
    content: item.textParts.join("\n"),
    thinking: item.reasoningParts.join("\n"),
    toolCalls: item.toolCalls.map((tc, tcIndex) => ({
      id: tc.id || `tc-${item.anchorSeq}-${tcIndex}`,
      name: tc.name,
      argumentsText: tc.argumentsText,
      status: item.interrupted ? "aborted" : "completed",
      output: tc.outputs.join("\n"),
    })),
    createdAt: item.sentAt ?? Date.now(),
    settled: true,
    error: item.errors.length > 0 ? item.errors.join("; ") : undefined,
  }));
}

function estimateStoreTokens(messages: readonly ChatMessageRecord[]): number {
  let chars = 0;
  for (const msg of messages) {
    chars += msg.content.length + msg.thinking.length;
    for (const tc of msg.toolCalls) {
      chars += tc.argumentsText.length + (tc.output?.length ?? 0);
    }
  }
  return Math.max(0, Math.ceil(chars / 2.5));
}

const DEMO_CHUNKS: readonly string[] = [
  "### 流式排版与 8 类信息卡片实时验收\n\n",
  "正在通过同一个 `ChatStore` + `MarkdownView` 管线逐帧推送未闭合→闭合卡片：\n\n",
  "```ol-summary\ntitle: Phase 2D 微内核对话流\nmeta: Live · 8787 SSE + 安全门禁\ndesc: 8787 SSE 流式吐字、五项安全门禁与 8 类防闪烁卡片已全部接入。\ntags: 微内核, 流式排版, 防闪烁\nicon: sparkle\n```\n\n",
  "```ol-kpi\n架构边界违规 | 0 | AST 门禁通过 | good | shield\n信息卡片类型 | 8 类 | 插件化注册 | accent | layers\n```\n\n",
  "```ol-steps\ndone | 安全门禁拦截高危命令 | denied | rm -rf / 被拦截 (attempted: false)\ndone | 只读硬件探针执行 | executed | machine(overview) 路由至 machine_probe_command\n```\n\n",
  "> [!TIP] 提示\n> 即使在流式未闭合阶段，半截围栏也会先按静态代码块缓冲，闭合瞬间原地升级为富交互卡片，零 DOM 闪烁。\n",
];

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
  private readonly mode: ApprovalMode;
  private readonly eventBus?: TypedEventBus<AppEventMap>;
  private readonly toolDispatch?: ChatOrchestratorOptions["toolDispatch"];
  private readonly machineProbe?: MachineToolDeps["invokeMachineProbe"];
  private readonly requestApproval?: ChatOrchestratorOptions["requestApproval"];
  private readonly transcriptLoader?: ChatOrchestratorOptions["transcriptLoader"];
  private readonly snapshotLoader?: ChatOrchestratorOptions["snapshotLoader"];
  private readonly sessionsPersist?: SessionsPersistPort;
  private readonly onTitleSuggested?: ChatOrchestratorOptions["onTitleSuggested"];
  private readonly titleSummarizer?: ChatOrchestratorOptions["titleSummarizer"];
  private readonly offlineDemoOnGatewayUnavailable: boolean;
  private readonly sessionSequences = new Map<string, number>();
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
  private turnGeneration = 0;

  constructor(options: ChatOrchestratorOptions = {}) {
    this.workspaceRoot = options.workspaceRoot ?? "/workspace";
    this.workspaceRoots = options.workspaceRoots ?? [this.workspaceRoot];
    this.gatewayClient =
      options.gatewayClient ??
      new GatewayClient({ baseUrl: options.gatewayBaseUrl });
    this.model = options.model ?? (options.modelProvider ? "" : "gpt-4o-mini");
    this.modelProvider = options.modelProvider;
    this.mode = options.mode ?? "auto";
    this.voiceStyle = options.voiceStyle ?? "default";
    this.contextWindowTokens = normalizeContextWindow(options.contextWindow) ?? 128_000;
    this.eventBus = options.eventBus;
    this.toolDispatch = options.toolDispatch;
    this.machineProbe = options.machineProbe;
    this.requestApproval = options.requestApproval;
    this.transcriptLoader = options.transcriptLoader;
    this.snapshotLoader = options.snapshotLoader;
    this.sessionsPersist = options.sessionsPersist;
    this.onTitleSuggested = options.onTitleSuggested;
    this.titleSummarizer = options.titleSummarizer;
    this.offlineDemoOnGatewayUnavailable = options.offlineDemoOnGatewayUnavailable ?? false;

    this.activeSessionId = options.sessionId ?? "session-default";
    const initialStore =
      options.initialStore ?? new ChatStore({ sessionId: this.activeSessionId });
    this.sessionStores.set(this.activeSessionId, initialStore);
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
    if (!trimmed || trimmed === this.workspaceRoot) {
      return;
    }
    this.workspaceRoot = trimmed;
    this.workspaceRoots = [trimmed];
    this.ledger = createEvidenceLedger(trimmed);
  }

  private resolveModelId(): string {
    const dynamic = this.modelProvider?.();
    if (typeof dynamic === "string" && dynamic.trim()) {
      return dynamic.trim();
    }
    return this.model.trim();
  }

  private nextSequence(sessionId: string): number {
    const prev =
      this.sessionSequences.get(sessionId) ??
      this.store.getSnapshot().messages.length;
    const next = prev + 1;
    this.sessionSequences.set(sessionId, next);
    return next;
  }

  private async persistEvent(
    sessionId: string,
    message: Record<string, unknown>,
  ): Promise<void> {
    if (!this.sessionsPersist) {
      return;
    }
    const seq = this.nextSequence(sessionId);
    try {
      await this.sessionsPersist.appendTranscriptEvent(sessionId, message, seq);
    } catch {
      // 落盘失败不阻断当前流式交互
    }
  }

  private createWave3Session(): Wave3SessionLike {
    return {
      id: this.activeSessionId,
      mode: this.mode,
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
    history: readonly ToolLoopMessage[];
    initialUserContent?: ChatMessageContent;
    assistantMessageId: string;
    signal: AbortSignal;
    generation: number;
  }): Promise<ParsedSseTurnResult> {
    const resolvedModel = this.resolveModelId();
    if (!resolvedModel) {
      throw new Error("尚未配置或激活可用模型，请点击顶部模型栏前往配置模型。");
    }

    const store = this.store;
    const stylePrompt = buildVoiceStylePrompt(this.voiceStyle);
    const messages: Array<Record<string, unknown>> = [];
    if (stylePrompt) {
      messages.push({ role: "system", content: stylePrompt });
    }
    let replacedInitialUser = false;
    for (const item of params.history) {
      if (item.role === "tool") {
        messages.push({
          role: "tool",
          tool_call_id: item.toolCallId,
          name: item.toolName,
          content: item.receipt.content,
        });
      } else if (
        item.role === "user" &&
        !replacedInitialUser &&
        params.initialUserContent !== undefined
      ) {
        replacedInitialUser = true;
        messages.push({ role: "user", content: params.initialUserContent });
      } else {
        messages.push({ role: item.role, content: item.content });
      }
    }

    const headers: GatewayHeaderOptions = {
      sessionId: this.activeSessionId,
      contextWindow: this.contextWindowTokens,
      voice: this.voiceStyle,
      projectRoot: this.workspaceRoot,
      mode: this.mode,
    };

    const acc = {
      text: "",
      thinking: "",
      toolCalls: new Map<number, { id: string; name: string; argsText: string }>(),
    };

    const consumeEvent = (evt: SseEvent) => {
      if (evt.isDone || !evt.data) return;
      if (params.signal.aborted || this.turnGeneration !== params.generation) return;

      let parsed: Record<string, unknown>;
      try {
        parsed = JSON.parse(evt.data) as Record<string, unknown>;
      } catch {
        return;
      }

      const choices = parsed.choices as Array<Record<string, unknown>> | undefined;
      const choice = choices?.[0];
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
      },
      signal: params.signal,
    })) {
      if (params.signal.aborted || this.turnGeneration !== params.generation) {
        break;
      }
      consumeEvent(evt);
    }

    const calls: ToolLoopCall[] = Array.from(acc.toolCalls.entries())
      .sort(([a], [b]) => a - b)
      .map(([, tc]) => ({
        id: tc.id,
        name: tc.name,
        args: parseToolArgs(tc.argsText),
      }));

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
  }): Promise<ChatTurnResult> {
    if (this.disposables.isDisposed) {
      throw new Error("ChatOrchestrator is disposed");
    }

    const trimmed = params.text.trim();
    const hasAttachments = Boolean(params.attachments && params.attachments.length > 0);
    if (!trimmed && !hasAttachments) {
      return { outcome: "success", gate: this.lastCompletionGate, receipts: [] };
    }

    this.stop("superseded_by_new_turn");

    const generation = ++this.turnGeneration;
    const sessionId = this.activeSessionId;
    const currentStore = this.store;
    const isFirstUserTurn =
      params.appendUserMessage &&
      !this.titledSessions.has(sessionId) &&
      !currentStore.getSnapshot().messages.some((m) => m.role === "user");

    const turn = currentStore.startTurn(
      params.appendUserMessage
        ? { userContent: trimmed, userAttachments: params.attachments }
        : {},
    );
    if (params.appendUserMessage) {
      void this.persistEvent(sessionId, {
        role: "user",
        content: trimmed,
        ...(hasAttachments ? { attachments: params.attachments } : {}),
        ts: Date.now(),
      });
    }
    this.emitMeta();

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

    const session = this.createWave3Session();
    await this.ensureSessionPrepared(session, loopPrompt);

    const gateReasons = new Map<string, string>();
    const pendingGateDecisions = new Map<string, GateDecision>();

    try {
      const result = await runToolLoop(loopPrompt, {
        root: this.workspaceRoot,
        workspaceRoots: this.workspaceRoots,
        ledger: this.ledger,
        mode: this.mode,
        signal: abortController.signal,
        securityGate: (req: SecurityGateRequest) => {
          const decision = evaluateSecurityGates(req);
          if (decision.action !== "allow") {
            const key = `${req.toolType}:${req.command ?? ""}`;
            pendingGateDecisions.set(key, decision);
          }
          return decision;
        },
        requestApproval: this.requestApproval,
        model: async ({ history, signal }) => {
          if (signal.aborted || this.turnGeneration !== generation) {
            return { text: "", calls: [] };
          }
          return await this.streamModelTurn({
            history,
            initialUserContent: modelUserContent,
            assistantMessageId: turn.assistantMessageId,
            signal,
            generation,
          });
        },
        dispatch: async (call, signal) => {
          if (signal.aborted || this.turnGeneration !== generation) {
            return { ok: false, cancelled: true };
          }

          const callId =
            typeof call.id === "string" && call.id
              ? call.id
              : `call_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;

          currentStore.setToolRunning(turn.assistantMessageId, {
            id: callId,
            name: call.type,
            argumentsText: JSON.stringify(call),
          });

          const wave3Run = { session };
          const receipt = (await this.wave3Host.tool(
            { ...call, type: call.type, paths: call.paths ? [...call.paths] : undefined },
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
                const dispatched = await this.toolDispatch(call, signal);
                return dispatched ?? { ok: true, exitCode: 0, content: "ok" };
              }
              return {
                ok: false,
                exitCode: 1,
                content: `未配置桌面端工具分发器，无法执行工具 ${call.type}。`,
              } satisfies ReceiptLike;
            },
          )) as ReceiptLike;

          return receipt;
        },
      });

      if (this.turnGeneration !== generation || abortController.signal.aborted) {
        currentStore.abortTurn("aborted_by_user");
        return {
          outcome: "cancelled",
          gate: result.gate,
          receipts: result.receipts,
        };
      }

      for (const receipt of result.receipts) {
        if (receipt.status === "denied") {
          const matchedDecision = Array.from(pendingGateDecisions.values())[0];
          gateReasons.set(
            receipt.operationId,
            matchedDecision?.reason ?? receipt.firstError ?? "安全门禁拦截",
          );
        }
      }

      this.syncReceiptsToStore(turn.assistantMessageId, result.receipts, gateReasons);
      this.lastCompletionGate = result.gate;
      currentStore.completeTurn(turn.assistantMessageId);
      const completedMsg = currentStore
        .getSnapshot()
        .messages.find((m) => m.id === turn.assistantMessageId);
      void this.persistEvent(sessionId, {
        role: "assistant",
        content: completedMsg?.content ?? result.text,
        reasoning: completedMsg?.thinking ?? "",
        toolCalls: completedMsg?.toolCalls ?? [],
        ts: Date.now(),
      });
      void this.sessionsPersist?.clearDraft?.(sessionId).catch(() => {});
      this.pendingDraftsMap.delete(sessionId);
      if (isFirstUserTurn) {
        this.emitSuggestedTitleIfNeeded(sessionId, trimmed, params.attachments, abortController.signal);
      }
      this.emitMeta();

      return {
        outcome: result.outcome,
        gate: result.gate,
        receipts: result.receipts,
      };
    } catch (error) {
      if (abortController.signal.aborted || this.turnGeneration !== generation) {
        currentStore.abortTurn("aborted_by_user");
        return {
          outcome: "cancelled",
          gate: this.lastCompletionGate,
          receipts: [],
        };
      }

      if (this.offlineDemoOnGatewayUnavailable && !this.toolDispatch) {
        return await this.runOfflinePreviewFallback(loopPrompt, {
          assistantMessageId: turn.assistantMessageId,
        });
      }

      const message = error instanceof Error ? error.message : String(error);
      currentStore.failTurn(message, turn.assistantMessageId);
      void this.sessionsPersist?.clearDraft?.(sessionId).catch(() => {});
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
    const truncateIdx = currentStore.truncateFrom(messageId);
    if (truncateIdx < 0) {
      return { outcome: "error", gate: this.lastCompletionGate, receipts: [] };
    }
    const sessionId = this.activeSessionId;
    this.sessionSequences.set(sessionId, truncateIdx);
    if (this.sessionsPersist?.truncateTranscript) {
      try {
        await this.sessionsPersist.truncateTranscript(sessionId, truncateIdx);
      } catch {
        // SQLite 裁剪失败不阻断内存重试
      }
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
    const truncateIdx = currentStore.truncateFrom(assistantMessageId);
    if (truncateIdx < 0) {
      return { outcome: "error", gate: this.lastCompletionGate, receipts: [] };
    }
    const sessionId = this.activeSessionId;
    this.sessionSequences.set(sessionId, truncateIdx);
    if (this.sessionsPersist?.truncateTranscript) {
      try {
        await this.sessionsPersist.truncateTranscript(sessionId, truncateIdx);
      } catch {
        // SQLite 裁剪失败不阻断内存重生成
      }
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
      mode: this.mode,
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
    if (this.activeSessionId === sessionId && this.sessionStores.has(sessionId)) {
      return this.store;
    }

    this.stop("switch_session");
    this.activeSessionId = sessionId;

    if (!this.sessionStores.has(sessionId)) {
      let initialMessages: ChatMessageRecord[] | null = null;
      if (this.snapshotLoader) {
        initialMessages = await this.snapshotLoader(sessionId);
      }
      if (!initialMessages && this.transcriptLoader) {
        const events = await this.transcriptLoader(sessionId);
        const replayed = await replayTranscriptToMessages(events);
        initialMessages = mapReplayedToChatMessages(replayed);
      }
      const nextStore = new ChatStore({
        sessionId,
        initialMessages: initialMessages ?? [],
      });
      if ((initialMessages ?? []).some((m) => m.role === "user")) {
        this.titledSessions.add(sessionId);
      }
      this.sessionStores.set(sessionId, nextStore);
      this.disposables.add(nextStore);
    }

    this.eventBus?.emit("session:selected", { sessionId });
    this.emitMeta();
    return this.store;
  }

  dispose(): void {
    if (this.disposables.isDisposed) return;
    this.stop("disposed");
    this.metaListeners.clear();
    this.sessionStores.clear();
    this.disposables.dispose();
  }
}
