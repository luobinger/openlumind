import type { SessionsPersistPort } from "./chatOrchestratorHelpers";
import { ipc, type JsonObject, type JsonValue } from "../core/ipc";
import {
  replayTranscriptToMessages,
  type ChatMessageAttachment,
  type ChatMessageRecord,
  type ChatToolCallState,
  type TranscriptEvent,
} from "../features/chat/engine";

type HistoryReader = Pick<
  typeof ipc.conversationStore,
  "snapshotLoad" | "transcriptWindow" | "transcriptContentSlice"
>;

function isObject(value: unknown): value is JsonObject {
  return !!value && typeof value === "object" && !Array.isArray(value);
}

// Rust 的窗口只给大消息预览；nextOffset 是 UTF-8 字节偏移，不能用 JS 字符数续读。
async function readChunkedContent(
  port: HistoryReader,
  sessionId: string,
  sequence: number,
  contentBytes: JsonValue | undefined,
): Promise<string> {
  const chunks: string[] = [];
  let offset = 0;
  do {
    const slice = await port.transcriptContentSlice({ sessionId, sequence, offset, limit: 256 * 1024 });
    if (slice.sessionId !== sessionId || slice.sequence !== sequence || slice.offset !== offset ||
        slice.totalBytes !== contentBytes || slice.nextOffset <= offset || slice.nextOffset > slice.totalBytes ||
        new TextEncoder().encode(slice.content).length !== slice.nextOffset - offset ||
        slice.complete !== (slice.nextOffset === slice.totalBytes)) {
      throw new Error("历史消息分块不完整，请重新加载。");
    }
    chunks.push(slice.content);
    offset = slice.nextOffset;
  } while (offset !== contentBytes);
  return chunks.join("");
}

// The host supplies a private transcript envelope with a sequence and UTF-8 size.
// Match that contract across host versions; never inspect or rewrite user content.
function transcriptChunk(item: JsonObject, sequence: number): JsonObject | undefined {
  let match: JsonObject | undefined;
  for (const [key, value] of Object.entries(item)) {
    if (!/^_[a-z][a-z0-9]*Transcript$/i.test(key) || !isObject(value) || value.chunked !== true) continue;
    if (match || value.sequence !== sequence || typeof value.contentBytes !== "number" ||
        !Number.isSafeInteger(value.contentBytes) || value.contentBytes <= 0) {
      throw new Error("历史消息分块元数据异常，已停止加载。");
    }
    match = value;
  }
  return match;
}

export function createDesktopTranscriptLoader(
  expectsHistory: (sessionId: string) => boolean,
  port: HistoryReader = {
    snapshotLoad: () => ipc.conversationStore.snapshotLoad(),
    transcriptWindow: (args) => ipc.conversationStore.transcriptWindow(args),
    transcriptContentSlice: (args) => ipc.conversationStore.transcriptContentSlice(args),
  },
) {
  return async (sessionId: string): Promise<TranscriptEvent[]> => {
    const events: TranscriptEvent[] = [];
    // 后端单页最多 128 条。先收齐连续原始事件再重放，避免切断跨页的工具调用组。
    let total: number | undefined;
    let retriedLegacy = false;
    while (total === undefined || events.length < total) {
      const start = events.length;
      const page = await port.transcriptWindow({ sessionId, start, limit: 128 });
      total ??= page.total;
      if (page.sessionId !== sessionId || page.start !== start || !Number.isSafeInteger(total) ||
          page.total !== total || page.end !== start + page.messages.length ||
          page.end > total || (start < total && page.end === start)) {
        throw new Error("会话历史不完整或读取期间已变更，请重新加载。");
      }
      if (total === 0 && expectsHistory(sessionId)) {
        if (retriedLegacy) {
          throw new Error("此会话有历史记录，但未读到转录事件，已保留原会话。");
        }
        // snapshotLoad 会在 Rust 侧迁移无 checkpoint 的内联旧转录。只触发一次并重读真实事件。
        retriedLegacy = true;
        await port.snapshotLoad();
        total = undefined;
        continue;
      }
      for (const item of page.messages) {
        if (!isObject(item) || typeof item.role !== "string") {
          throw new Error("历史消息格式异常，已停止加载以保留原始序号。");
        }
        const event = { ...item, role: item.role } as TranscriptEvent;
        const chunk = transcriptChunk(item, events.length);
        if (chunk) {
          event.content = await readChunkedContent(port, sessionId, events.length, chunk.contentBytes);
        }
        events.push(event);
      }
    }
    return events;
  };
}

function isAttachment(value: unknown): value is ChatMessageAttachment {
  return isObject(value) && typeof value.id === "string" && typeof value.name === "string" &&
    (value.kind === "file" || value.kind === "image") && typeof value.mimeType === "string" &&
    typeof value.sizeBytes === "number" &&
    (value.dataUrl === undefined || typeof value.dataUrl === "string");
}

function isToolCall(value: unknown): value is ChatToolCallState {
  return isObject(value) && typeof value.id === "string" && typeof value.name === "string" &&
    typeof value.argumentsText === "string" && typeof value.status === "string" &&
    (value.output === undefined || typeof value.output === "string");
}

// 系统事件占原始序号，但不产生气泡。仅宿主写入的用户轮次模式可结束限制，
// 不从普通文本、工具参数、草稿或助手自称已获批准推断授权。
const PLAN_READ_ONLY = "plan_read_only";

function isPlanMarker(event?: TranscriptEvent) {
  return event?.role === "system" && event._ideMeta?.kind === PLAN_READ_ONLY;
}

function lastPlanMarker(events: readonly TranscriptEvent[]): number {
  let sequence = events.length - 1;
  while (sequence >= 0 && !isPlanMarker(events[sequence])) sequence--;
  return sequence;
}

export function transcriptMode(events: readonly TranscriptEvent[]) {
  for (let i = events.length - 1; i >= 0; i--) {
    const event = events[i];
    if (isPlanMarker(event)) return "plan";
    if (event?.role !== "user") continue;
    // 旧版手动 Plan 的确认后用户事件没有模式字段，仍按末轮气泡恢复。
    if (event._ideMeta?.executionMode === "agent") return "agent";
    if (event._ideMeta?.executionMode === "ask") return "ask";
  }
  return undefined;
}

export async function replaySessionHistory(events: TranscriptEvent[]): Promise<ChatMessageRecord[]> {
  const replayed = await replayTranscriptToMessages(events);
  // 编辑时可能截回上一张已失效的方案卡，不能因后面的事件不可见而重新开放确认。
  const lastMarker = lastPlanMarker(events);
  return replayed.map((item, index) => {
    const original = events[item.anchorSeq] as TranscriptEvent & {
      attachments?: unknown;
      toolCalls?: unknown;
      ts?: number;
      planSourceId?: unknown;
      planSourceSeq?: unknown;
    };
    const mergedAttachments = Array.isArray(item.attachments)
      ? item.attachments.filter(isAttachment)
      : Array.isArray(original.attachments)
        ? original.attachments.filter(isAttachment)
        : undefined;
    const savedToolCallsById = new Map<string, ChatToolCallState>();
    for (const seq of item.messageSeqs) {
      const event = events[seq] as (TranscriptEvent & { toolCalls?: unknown }) | undefined;
      if (!event || !Array.isArray(event.toolCalls)) continue;
      for (const tc of event.toolCalls) {
        if (isToolCall(tc) && !savedToolCallsById.has(tc.id)) {
          savedToolCallsById.set(tc.id, tc);
        }
      }
    }
    const useOriginalToolCalls =
      item.messageSeqs.length === 1 &&
      Array.isArray(original.toolCalls) &&
      original.toolCalls.length > 0;
    const toolCalls: ChatToolCallState[] = useOriginalToolCalls
      ? (original.toolCalls as unknown[]).filter(isToolCall)
      : item.toolCalls.map((tc, tcIndex) => {
          const id = tc.id || `tc-${item.anchorSeq}-${tcIndex}`;
          const saved = tc.id ? savedToolCallsById.get(tc.id) : undefined;
          const hasError = Boolean(tc.errors && tc.errors.length > 0);
          const joinedOutput = tc.outputs.join("\n");
          const status: ChatToolCallState["status"] =
            hasError
              ? "failed"
              : saved
                ? saved.status
                : item.interrupted
                  ? "aborted"
                  : "completed";
          return {
            id,
            name: tc.name,
            argumentsText: tc.argumentsText,
            status,
            output:
              joinedOutput ||
              (hasError ? tc.errors!.join("; ") : saved?.output ?? ""),
          };
        });
    return {
      id: `replayed-${item.anchorSeq}-${index}`,
      role: item.role,
      transcriptStart: item.firstSeq,
      transcriptSeqs: item.messageSeqs,
      content: item.textParts.join("\n"),
      thinking: item.reasoningParts.join("\n"),
      attachments: mergedAttachments && mergedAttachments.length > 0 ? mergedAttachments : undefined,
      toolCalls,
      createdAt: item.sentAt ?? original.ts ?? Date.now(),
      ...(item.role === "user" ? { sentAt: item.sentAt ?? original.ts } : {}),
      settled: true,
      error: item.errors.length > 0 ? item.errors.join("; ") : undefined,
      ...(item.role === "user" && original._ideMeta?.planRequest === true ? { planRequest: true } : {}),
      ...(item.role === "assistant" && item.anchorSeq > lastMarker && !item.interrupted && original._ideMeta?.planOffer === true &&
          !original._ideMeta.planExecutedVia
        ? { planOffer: true }
        : {}),
      ...(typeof original.planSourceId === "string"
        ? { planSourceId: original.planSourceId }
        : {}),
      ...(typeof original.planSourceSeq === "number"
        ? { planSourceSeq: original.planSourceSeq }
        : {}),
    };
  });
}

export class TranscriptWriteError extends Error {}

// 原始事件与气泡不再一一对应。分配序号和排队必须同步完成，取消 UI 不能取消已排队的限制。
export class SessionTranscript {
  private readonly sessionSequences = new Map<string, number>();
  private readonly markers = new Map<string, number>();
  private readonly sessionWrites = new Map<string, Promise<void>>();

  constructor(private readonly port?: SessionsPersistPort) {}

  length(id: string): number { return this.sessionSequences.get(id) ?? 0; }
  loaded(id: string): boolean { return this.sessionSequences.has(id); }

  restore(id: string, visibleCount: number, events?: readonly TranscriptEvent[]): void {
    this.sessionSequences.set(id, events?.length ?? visibleCount);
    if (events) this.markers.set(id, lastPlanMarker(events));
  }

  append(sessionId: string, message: Record<string, unknown>): Promise<void> {
    const port = this.port;
    const sequence = this.length(sessionId);
    this.sessionSequences.set(sessionId, sequence + 1);
    if (!port) return Promise.resolve();
    // 同一会话严格顺序写。前一条失败后禁止跳号落盘，避免产生不可重放的事件洞。
    const previous = this.sessionWrites.get(sessionId) ?? Promise.resolve();
    const write = previous.then(async () => {
      try {
        await port.appendTranscriptEvent(sessionId, message, sequence);
      } catch (error) {
        throw new TranscriptWriteError(`历史未保存，已暂停此会话的后续写入：${String(error)}`);
      }
    });
    this.sessionWrites.set(sessionId, write);
    return write;
  }

  enterPlan(id: string): Promise<void> {
    if (!this.port) return Promise.reject(new TranscriptWriteError("会话存储不可用"));
    this.markers.set(id, this.length(id));
    return this.append(id, { role: "system", content: "", _ideMeta: { kind: PLAN_READ_ONLY } });
  }

  async truncate(id: string, length: number, preservePlan: boolean, isCurrent: () => boolean): Promise<boolean> {
    await this.sessionWrites.get(id);
    if (!isCurrent()) return false;
    const total = this.length(id);
    if (length === total) return true;
    // 保留前缀已以标记结尾时不再补一条，避免每次重新生成都多占一个序号。
    const previous = this.markers.get(id) ?? -1;
    const addMarker = preservePlan && !!this.port && (previous < 0 || previous !== length - 1);
    if (this.port) {
      if (!this.port.truncateTranscript) throw new Error("当前会话不支持截断历史。");
      await this.port.truncateTranscript(id, length, total, addMarker);
    }
    if (addMarker) this.markers.set(id, length);
    else if (previous >= length) this.markers.delete(id);
    this.sessionSequences.set(id, length + (addMarker ? 1 : 0));
    return true;
  }
}
