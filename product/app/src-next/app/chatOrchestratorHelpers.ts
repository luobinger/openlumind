/**
 * Pure helpers & default real IPC persistence wiring for `app/chatOrchestrator.ts`.
 * Dependency boundary: pure TS, no `@/shared` top-level JSX barrel imports.
 */

import { ipc, type JsonValue } from "../core/ipc";
import type {
  ChatMessageAttachment,
  PendingStreamDraft,
} from "../features/chat/engine";

const MAX_AUTO_TITLE_LENGTH = 28;

const LEADING_FILLER_RE = /^(?:请问|请帮我|帮我|麻烦|能不能|可以|请|我想|想要|帮忙)[:：，,\s]*/;

export interface SessionsPersistPort {
  readonly appendTranscriptEvent: (
    sessionId: string,
    message: Record<string, unknown>,
    sequence: number,
  ) => Promise<void>;
  readonly truncateTranscript?: (sessionId: string, length: number) => Promise<void>;
  readonly appendDraft?: (
    sessionId: string,
    gen: number,
    text: string,
    reasoning: string,
  ) => Promise<void>;
  readonly readAllDrafts?: () => Promise<PendingStreamDraft[]>;
  readonly clearDraft?: (sessionId: string) => Promise<void>;
}

/**
 * 将 `stream_draft_read_all` 返回的松散 JSON 数组归一化为强类型 `PendingStreamDraft[]`。
 * 对齐 `src-tauri/src/stream_draft.rs` 输出结构：`[{ sessionId, gen, text, reasoning, html, htmlAt }]`。
 */
export function normalizePendingStreamDrafts(raw: unknown): PendingStreamDraft[] {
  if (!Array.isArray(raw)) {
    return [];
  }
  const results: PendingStreamDraft[] = [];
  for (const item of raw) {
    if (!item || typeof item !== "object" || Array.isArray(item)) {
      continue;
    }
    const rec = item as Record<string, unknown>;
    const sessionId = typeof rec.sessionId === "string" ? rec.sessionId.trim() : "";
    if (!sessionId) continue;

    const gen = typeof rec.gen === "number" && Number.isFinite(rec.gen) ? rec.gen : 0;
    const text = typeof rec.text === "string" ? rec.text : "";
    const reasoning = typeof rec.reasoning === "string" ? rec.reasoning : "";
    const html = typeof rec.html === "string" && rec.html.length > 0 ? rec.html : undefined;
    const htmlAt =
      typeof rec.htmlAt === "number" && Number.isFinite(rec.htmlAt) ? rec.htmlAt : undefined;

    if (!text.trim() && !reasoning.trim() && !html) {
      continue;
    }
    results.push({
      sessionId,
      gen,
      text,
      reasoning,
      ...(html !== undefined ? { html } : {}),
      ...(htmlAt !== undefined ? { htmlAt } : {}),
    });
  }
  return results;
}

/**
 * 基于首条用户消息（及可选附件）清洗并截断生成会话标题。
 */
export function extractAutoTitle(
  text: string,
  attachments?: readonly ChatMessageAttachment[],
  maxLength = MAX_AUTO_TITLE_LENGTH,
): string {
  const cleaned = text
    .replace(/```[\s\S]*?```/g, " ")
    .replace(/`([^`]*)`/g, "$1")
    .replace(/!\[[^\]]*\]\([^)]*\)/g, " ")
    .replace(/\[([^\]]+)\]\([^)]*\)/g, "$1")
    .replace(/https?:\/\/\S+/g, " ")
    .replace(/^[#>\-*+\d.)\s]+/gm, "")
    .replace(/\s+/g, " ")
    .trim()
    .replace(LEADING_FILLER_RE, "")
    .replace(/[。！!？?，,；;：:]+$/, "")
    .trim();

  if (cleaned) {
    if (cleaned.length <= maxLength) {
      return cleaned;
    }
    return `${cleaned.slice(0, maxLength - 1).trimEnd()}…`;
  }

  const firstAtt = attachments?.[0];
  if (firstAtt?.name) {
    const label = firstAtt.kind === "image" ? `图片: ${firstAtt.name}` : `附件: ${firstAtt.name}`;
    return label.length <= maxLength ? label : `${label.slice(0, maxLength - 1)}…`;
  }

  return "新会话";
}

/**
 * 创建真实对接 `core/ipc` (`conversation_transcript_*` / `stream_draft_*`) 的持久化端口。
 */
export function createDefaultSessionsPersist(): SessionsPersistPort {
  return {
    async appendTranscriptEvent(sessionId, message, sequence) {
      await ipc.conversationStore.transcriptAppend({
        session: { id: sessionId } as JsonValue,
        message: message as JsonValue,
        sequence,
      });
    },
    async truncateTranscript(sessionId, length) {
      await ipc.conversationStore.transcriptTruncate({
        sessionId,
        length: Math.max(0, Math.trunc(length)),
      });
    },
    async appendDraft(sessionId, gen, text, reasoning) {
      await ipc.streamDraft.append({
        sessionId,
        gen,
        text,
        reasoning,
      });
    },
    async readAllDrafts() {
      const raw = await ipc.streamDraft.readAll();
      return normalizePendingStreamDrafts(raw);
    },
    async clearDraft(sessionId) {
      await ipc.streamDraft.clear({ sessionId });
    },
  };
}
