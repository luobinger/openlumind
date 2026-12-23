/**
 * Framework-agnostic external chat store (`useSyncExternalStore` compatible).
 * Designed for high-frequency SSE token streaming with batched frame notifications,
 * multi-turn state machine, AbortController cancellation, and Disposable cleanup.
 *
 * Dependency boundary: features/chat/engine -> shared/disposable only.
 */

import { createAbortScope, DisposableStore, type AbortScope, type Disposable } from "../../../shared/disposable";

export type ChatTurnStatus =
  | "idle"
  | "streaming"
  | "tool_running"
  | "compacting"
  | "error"
  | "aborted";

export interface ChatToolCallState {
  id: string;
  name: string;
  argumentsText: string;
  status: "running" | "completed" | "failed" | "aborted";
  output?: string;
}

export interface PendingStreamDraft {
  readonly sessionId: string;
  readonly gen: number;
  readonly text: string;
  readonly reasoning: string;
  readonly html?: string;
  readonly htmlAt?: number;
}

export interface ChatMessageAttachment {
  id: string;
  kind: "image" | "file";
  name: string;
  mimeType: string;
  sizeBytes: number;
  dataUrl?: string;
  textContent?: string;
  path?: string;
  compressed?: boolean;
}

export interface ChatMessageRecord {
  /** 一条气泡可合并多个 assistant 事件。隐藏事件与工具输出不应成为匹配锚点。 */
  transcriptSeqs?: readonly number[];
  transcriptStart?: number;
  id: string;
  role: "user" | "assistant" | "system";
  content: string;
  thinking: string;
  toolCalls: ChatToolCallState[];
  attachments?: readonly ChatMessageAttachment[];
  createdAt: number;
  sentAt?: number;
  settled: boolean;
  error?: string;
  /** 可选真实运行元数据（缺失时不渲染，绝不编造假数值） */
  elapsedMs?: number;
  inputTokens?: number;
  outputTokens?: number;
  feedback?: "up" | "down";
  /** Plan 模式交付的方案，等待用户明确选择是否交给 Agent 执行。 */
  planOffer?: boolean;
  /** 只持久化用户确实选择过的规划模式，未完成的方案重开后仍保持只读。 */
  planRequest?: boolean;
  /** 确认事件关联来源方案，落盘序号在重放后保持稳定。 */
  planSourceId?: string;
  planSourceSeq?: number;
}

export interface ChatStoreState {
  sessionId: string;
  status: ChatTurnStatus;
  activeTurnId: string | null;
  messages: readonly ChatMessageRecord[];
  error: string | null;
  revision: number;
}

export type FlushScheduler = (flush: () => void) => () => void;

export interface ChatStoreOptions {
  sessionId?: string;
  initialMessages?: ChatMessageRecord[];
  scheduleFlush?: FlushScheduler;
}

function defaultScheduleFlush(flush: () => void): () => void {
  if (typeof globalThis.requestAnimationFrame === "function") {
    const id = globalThis.requestAnimationFrame(() => flush());
    return () => globalThis.cancelAnimationFrame?.(id);
  }
  const timer = setTimeout(flush, 16);
  return () => clearTimeout(timer);
}

export class ChatStore implements Disposable {
  private readonly disposables = new DisposableStore();
  private readonly listeners = new Set<() => void>();
  private readonly scheduleFlush: FlushScheduler;

  private sessionId: string;
  private status: ChatTurnStatus = "idle";
  private activeTurnId: string | null = null;
  private messages: ChatMessageRecord[];
  private error: string | null = null;
  private revision = 0;
  private snapshot: ChatStoreState;

  private activeAbort: AbortScope | null = null;
  private cancelPendingFlush: (() => void) | null = null;
  private dirty = false;
  private turnSeq = 0;

  constructor(options: ChatStoreOptions = {}) {
    this.sessionId = options.sessionId ?? "default";
    this.messages = Array.isArray(options.initialMessages)
      ? options.initialMessages.map((m) => ({
          ...m,
          toolCalls: [...m.toolCalls],
          ...(m.attachments ? { attachments: m.attachments.map((a) => ({ ...a })) } : {}),
        }))
      : [];
    // 快照仍含原始 turn 编号，复用会让旧按钮指向新方案，且增量会写进旧气泡。
    for (const message of this.messages) {
      const seq = Number(/^(?:user|assistant)-turn-(\d+)$/.exec(message.id)?.[1]);
      if (Number.isSafeInteger(seq)) this.turnSeq = Math.max(this.turnSeq, seq);
    }
    this.scheduleFlush = options.scheduleFlush ?? defaultScheduleFlush;
    this.snapshot = this.buildSnapshot();
  }

  get isDisposed(): boolean {
    return this.disposables.isDisposed;
  }

  subscribe = (listener: () => void): (() => void) => {
    if (this.disposables.isDisposed) {
      return () => {};
    }
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  };

  getSnapshot = (): ChatStoreState => {
    return this.snapshot;
  };

  private buildSnapshot(): ChatStoreState {
    return {
      sessionId: this.sessionId,
      status: this.status,
      activeTurnId: this.activeTurnId,
      messages: this.messages.map((m) => ({
        ...m,
        toolCalls: [...m.toolCalls],
        ...(m.attachments ? { attachments: m.attachments.map((a) => ({ ...a })) } : {}),
      })),
      error: this.error,
      revision: this.revision,
    };
  }

  private commitNow(): void {
    if (this.disposables.isDisposed) {
      return;
    }
    if (this.cancelPendingFlush) {
      this.cancelPendingFlush();
      this.cancelPendingFlush = null;
    }
    this.dirty = false;
    this.revision += 1;
    this.snapshot = this.buildSnapshot();
    for (const listener of Array.from(this.listeners)) {
      listener();
    }
  }

  private scheduleBatchedCommit(): void {
    if (this.disposables.isDisposed) {
      return;
    }
    this.dirty = true;
    if (this.cancelPendingFlush) {
      return;
    }
    this.cancelPendingFlush = this.scheduleFlush(() => {
      this.cancelPendingFlush = null;
      if (this.dirty && !this.disposables.isDisposed) {
        this.commitNow();
      }
    });
  }

  flush(): void {
    if (this.dirty && !this.disposables.isDisposed) {
      this.commitNow();
    }
  }

  startTurn(
    options: {
      userContent?: string;
      userSequence?: number;
      assistantSequence?: number;
      userAttachments?: readonly ChatMessageAttachment[];
      assistantMessageId?: string;
      planRequest?: boolean;
      userPlanSource?: { id: string; seq?: number };
    } = {},
  ): {
    turnId: string;
    assistantMessageId: string;
    signal: AbortSignal;
  } {
    if (this.disposables.isDisposed) {
      throw new Error("ChatStore is disposed");
    }
    this.activeAbort?.dispose();
    const scope = createAbortScope();
    this.activeAbort = scope;

    const turnId = `turn-${++this.turnSeq}`;
    this.activeTurnId = turnId;
    this.status = "streaming";
    this.error = null;

    if (options.userContent !== undefined || (options.userAttachments && options.userAttachments.length > 0)) {
      const sentAt = Date.now();
      this.messages.push({
        id: `user-${turnId}`,
        role: "user",
        transcriptStart: options.userSequence,
        transcriptSeqs: options.userSequence === undefined ? undefined : [options.userSequence],
        content: options.userContent ?? "",
        thinking: "",
        toolCalls: [],
        ...(options.userAttachments && options.userAttachments.length > 0
          ? { attachments: options.userAttachments.map((a) => ({ ...a })) }
          : {}),
        ...(options.planRequest ? { planRequest: true } : {}),
        ...(options.userPlanSource
          ? {
              planSourceId: options.userPlanSource.id,
              ...(options.userPlanSource.seq !== undefined
                ? { planSourceSeq: options.userPlanSource.seq }
                : {}),
            }
          : {}),
        createdAt: sentAt,
        sentAt,
        settled: true,
      });
    }

    const assistantMessageId = options.assistantMessageId ?? `assistant-${turnId}`;
    this.messages.push({
      id: assistantMessageId,
      role: "assistant",
      transcriptStart: options.assistantSequence,
      content: "",
      thinking: "",
      toolCalls: [],
      createdAt: Date.now(),
      settled: false,
    });

    this.commitNow();
    return { turnId, assistantMessageId, signal: scope.signal };
  }

  // 流中插入隐藏事件后，即使中断没有 completeTurn，重试也要从事件之后开始截断。
  advanceAssistantSequence(messageId: string, sequence: number): void {
    const message = this.messages.find(m => m.id === messageId && m.role === "assistant");
    if (message) {
      message.transcriptStart = sequence;
      this.commitNow();
    }
  }

  markPlanOffer(messageId: string | null): void {
    if (this.disposables.isDisposed) return;
    let changed = false;
    for (const message of this.messages) {
      if (message.role !== "assistant") continue;
      const next = messageId !== null && message.id === messageId;
      if ((message.planOffer === true) !== next) {
        message.planOffer = next;
        changed = true;
      }
    }
    if (changed) {
      this.commitNow();
    }
  }

  appendTextDelta(messageId: string, delta: string): void {
    if (this.disposables.isDisposed || !delta) return;
    const msg = this.messages.find((m) => m.id === messageId);
    if (!msg) return;
    msg.content += delta;
    this.scheduleBatchedCommit();
  }

  appendThinkingDelta(messageId: string, delta: string): void {
    if (this.disposables.isDisposed || !delta) return;
    const msg = this.messages.find((m) => m.id === messageId);
    if (!msg) return;
    msg.thinking += delta;
    this.scheduleBatchedCommit();
  }

  setToolRunning(messageId: string, toolCall: Omit<ChatToolCallState, "status">): void {
    if (this.disposables.isDisposed) return;
    const msg = this.messages.find((m) => m.id === messageId);
    if (!msg) return;
    this.status = "tool_running";
    const existing = msg.toolCalls.find((tc) => tc.id === toolCall.id);
    if (existing) {
      existing.name = toolCall.name;
      existing.argumentsText = toolCall.argumentsText;
      existing.status = "running";
    } else {
      msg.toolCalls.push({ ...toolCall, status: "running" });
    }
    this.commitNow();
  }

  setToolResult(messageId: string, toolCallId: string, output: string, ok = true): void {
    if (this.disposables.isDisposed) return;
    const msg = this.messages.find((m) => m.id === messageId);
    if (!msg) return;
    const tc = msg.toolCalls.find((item) => item.id === toolCallId);
    if (tc) {
      tc.status = ok ? "completed" : "failed";
      tc.output = output;
    }
    if (this.status === "tool_running") {
      this.status = "streaming";
    }
    this.commitNow();
  }

  setCompacting(compacting: boolean): void {
    if (this.disposables.isDisposed) return;
    if (compacting) {
      this.status = "compacting";
    } else if (this.status === "compacting") {
      this.status = this.activeTurnId ? "streaming" : "idle";
    }
    this.commitNow();
  }

  completeTurn(assistantMessageId?: string, sequence?: number, finalPlan?: string): void {
    if (this.disposables.isDisposed) return;
    const targetId = assistantMessageId ?? (this.activeTurnId ? `assistant-${this.activeTurnId}` : undefined);
    if (targetId) {
      const msg = this.messages.find((m) => m.id === targetId);
      if (msg) {
        // 流式前言、调查过程都不是最终提交的方案。展示、历史与执行共用这一份正文。
        if (finalPlan !== undefined) msg.content = finalPlan;
        if (sequence !== undefined) {
          msg.transcriptStart = sequence;
          msg.transcriptSeqs = [sequence];
        }
        msg.settled = true;
      }
    }
    this.activeAbort?.dispose();
    this.activeAbort = null;
    this.activeTurnId = null;
    this.status = "idle";
    this.commitNow();
  }

  failTurn(errorMessage: string, assistantMessageId?: string): void {
    if (this.disposables.isDisposed) return;
    const targetId = assistantMessageId ?? (this.activeTurnId ? `assistant-${this.activeTurnId}` : undefined);
    if (targetId) {
      const msg = this.messages.find((m) => m.id === targetId);
      if (msg) {
        msg.settled = true;
        msg.error = errorMessage;
      }
    }
    this.activeAbort?.dispose();
    this.activeAbort = null;
    this.activeTurnId = null;
    this.error = errorMessage;
    this.status = "error";
    this.commitNow();
  }

  truncateFrom(messageId: string): number {
    if (this.disposables.isDisposed) return this.messages.length;
    const idx = this.messages.findIndex((m) => m.id === messageId);
    if (idx < 0) return -1;
    this.messages.splice(idx);
    this.activeTurnId = null;
    this.status = "idle";
    this.error = null;
    this.commitNow();
    return idx;
  }

  appendRecoveredMessage(record: Omit<ChatMessageRecord, "toolCalls"> & { toolCalls?: ChatToolCallState[] }): ChatMessageRecord {
    const entry: ChatMessageRecord = {
      ...record,
      toolCalls: record.toolCalls ? [...record.toolCalls] : [],
      ...(record.attachments ? { attachments: record.attachments.map((a) => ({ ...a })) } : {}),
    };
    this.messages.push(entry);
    this.commitNow();
    return entry;
  }

  abortTurn(reason = "aborted_by_user"): void {
    if (this.disposables.isDisposed) return;
    if (this.activeAbort) {
      this.activeAbort.abort(reason);
      this.activeAbort.dispose();
      this.activeAbort = null;
    }
    for (const msg of this.messages) {
      if (!msg.settled) {
        msg.settled = true;
        for (const tc of msg.toolCalls) {
          if (tc.status === "running") {
            tc.status = "aborted";
          }
        }
      }
    }
    this.activeTurnId = null;
    this.status = "aborted";
    this.commitNow();
  }

  dispose(): void {
    if (this.disposables.isDisposed) {
      return;
    }
    if (this.cancelPendingFlush) {
      this.cancelPendingFlush();
      this.cancelPendingFlush = null;
    }
    this.activeAbort?.dispose();
    this.activeAbort = null;
    this.listeners.clear();
    this.dirty = false;
    this.disposables.dispose();
  }
}
