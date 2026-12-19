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
        const chunk = item._michaelTranscript;
        if (isObject(chunk) && chunk.chunked) {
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

export async function replaySessionHistory(events: TranscriptEvent[]): Promise<ChatMessageRecord[]> {
  const replayed = await replayTranscriptToMessages(events);
  return replayed.map((item, index) => {
    const original = events[item.anchorSeq] as TranscriptEvent & {
      attachments?: unknown;
      toolCalls?: unknown;
      ts?: number;
      planSourceId?: unknown;
      planSourceSeq?: unknown;
    };
    return {
      id: `replayed-${item.anchorSeq}-${index}`,
      role: item.role,
      transcriptStart: item.firstSeq,
      transcriptSeqs: item.messageSeqs,
      content: item.textParts.join("\n"),
      thinking: item.reasoningParts.join("\n"),
      attachments: Array.isArray(original.attachments) ? original.attachments.filter(isAttachment) : undefined,
      toolCalls: Array.isArray(original.toolCalls) ? original.toolCalls.filter(isToolCall) :
        item.toolCalls.map((tc, tcIndex) => ({
          id: tc.id || `tc-${item.anchorSeq}-${tcIndex}`,
          name: tc.name,
          argumentsText: tc.argumentsText,
          status: item.interrupted ? "aborted" : "completed",
          output: tc.outputs.join("\n"),
        })),
      createdAt: item.sentAt ?? original.ts ?? Date.now(),
      settled: true,
      error: item.errors.length > 0 ? item.errors.join("; ") : undefined,
      ...(item.role === "user" && original._ideMeta?.planRequest === true ? { planRequest: true } : {}),
      ...(item.role === "assistant" && !item.interrupted && original._ideMeta?.planOffer === true &&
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
