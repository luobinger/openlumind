/**
 * Snapshotless transcript replay engine.
 * Reconstructs renderable multi-turn messages & tool call groups from raw
 * `conversation_transcript_window` events when rendered snapshots are absent.
 *
 * Dependency boundary: features/chat/engine -> no external feature imports.
 */

export interface TranscriptToolCall {
  id?: string;
  name?: string;
  arguments?: unknown;
  function?: {
    name?: string;
    arguments?: unknown;
  };
}

export interface TranscriptEvent {
  role: string;
  content?: unknown;
  reasoning?: string;
  attachments?: unknown[];
  tool_calls?: TranscriptToolCall[];
  tool_call_id?: string;
  model?: string;
  feedback?: string;
  error?: string;
  interrupted?: boolean;
  _ideMeta?: {
    notice?: { quiet?: boolean; [key: string]: unknown };
    kind?: string;
    imported?: boolean;
    heldSteps?: unknown[];
    planOffer?: boolean;
    sentAt?: number;
    [key: string]: unknown;
  };
}

export interface ReplayedToolCall {
  id?: string;
  name: string;
  argumentsText: string;
  outputs: string[];
  errors?: string[];
}

export interface ReplayedMessage {
  role: "user" | "assistant";
  anchorSeq: number;
  messageSeqs: number[];
  firstSeq: number;
  lastSeq: number;
  textParts: string[];
  reasoningParts: string[];
  attachments?: unknown[];
  toolCalls: ReplayedToolCall[];
  orphanToolOutputs: string[];
  errors: string[];
  interrupted: boolean;
  model?: string;
  feedback?: string;
  sentAt?: number;
  imported?: boolean;
}

export interface ReplayWindowEntry {
  skip?: boolean;
  message?: ReplayedMessage;
}

export interface ReplayRecoverOptions {
  from: number;
  to: number;
  page: TranscriptEvent[];
  total: number;
  existing?: ReadonlyMap<number, ReplayWindowEntry>;
  load: (start: number, end: number) => Promise<TranscriptEvent[]>;
}

const HIDDEN_META_KINDS = new Set(["harness_note", "post_compact_files"]);

function getCalls(m: TranscriptEvent | undefined): TranscriptToolCall[] {
  return Array.isArray(m?.tool_calls) ? m.tool_calls : [];
}

function isHidden(m: TranscriptEvent | undefined): boolean {
  if (!m) return true;
  return (
    m.role === "system" ||
    m._ideMeta?.notice?.quiet === true ||
    HIDDEN_META_KINDS.has(String(m._ideMeta?.kind || ""))
  );
}

function isRealUser(m: TranscriptEvent | undefined): boolean {
  return m?.role === "user" && !isHidden(m);
}

function isProtectedMessage(m: TranscriptEvent | undefined): boolean {
  return (
    m?.role === "assistant" &&
    Boolean(m._ideMeta?.imported || m._ideMeta?.heldSteps?.length || m._ideMeta?.planOffer)
  );
}

function isFinished(m: TranscriptEvent | undefined): boolean {
  return m?.role === "assistant" && getCalls(m).length === 0;
}

function isBoundary(m: TranscriptEvent | undefined): boolean {
  return isRealUser(m) || isFinished(m) || isProtectedMessage(m);
}

function cloneAttachmentValue(value: unknown): unknown {
  if (!value || typeof value !== "object") return value;
  return Array.isArray(value) ? [...value] : { ...(value as Record<string, unknown>) };
}

function collectEventAttachments(event: TranscriptEvent, out: unknown[]): void {
  if (!Array.isArray(event.attachments)) return;
  for (const attachment of event.attachments) {
    out.push(cloneAttachmentValue(attachment));
  }
}

function formatText(value: unknown): string {
  if (typeof value === "string") return value;
  if (value == null) return "";
  if (Array.isArray(value)) {
    // 与 conversation_search 的 extract_message_text 一致，避免把旧多模态消息转成 JSON 显示。
    const parts = value.flatMap((item) => {
      if (!item || typeof item !== "object") return [];
      if (typeof item.text === "string") return [item.text];
      return typeof item.content === "string" ? [item.content] : [];
    });
    if (parts.length) return parts.join(" ");
  }
  try {
    return JSON.stringify(value, null, 2);
  } catch {
    return String(value);
  }
}

/**
 * Reconstructs renderable messages for `[from, to)` from raw transcript events,
 * expanding backwards/forwards across page boundaries to keep assistant+tool groups intact.
 * Existing entries in `existing` are never overwritten (idempotent).
 */
export async function recoverTranscriptWindow(
  options: ReplayRecoverOptions,
): Promise<Map<number, ReplayWindowEntry>> {
  const { from, to, page, total, existing, load } = options;
  const map = new Map<number, ReplayWindowEntry>(existing ?? []);
  if (!(to > from)) {
    return map;
  }

  let start = from;
  let end = to;
  let events = page.slice();

  while (start > 0) {
    const a = Math.max(0, start - 128);
    const previous = await load(a, start);
    if (!previous || previous.length === 0) {
      break;
    }
    events = previous.concat(events);
    start -= previous.length;
    if (previous.some(isBoundary)) {
      break;
    }
  }

  while (end < total && !isRealUser(events[events.length - 1]) && !isFinished(events[events.length - 1])) {
    const b = Math.min(total, end + 128);
    const next = await load(end, b);
    if (!next || next.length === 0) {
      break;
    }
    events = events.concat(next);
    end += next.length;
    if (next.some((m) => isRealUser(m) || isFinished(m))) {
      break;
    }
  }

  let group: Array<{ event: TranscriptEvent; seq: number }> = [];

  const flush = () => {
    if (group.some((entry) => entry.event.role === "assistant")) {
      emitGroup(group, map, from, to);
    }
    group = [];
  };

  events.forEach((event, offset) => {
    const seq = start + offset;
    if (map.has(seq)) {
      flush();
      return;
    }
    if (isRealUser(event)) {
      flush();
      if (seq >= from && seq < to) {
        const userAttachments: unknown[] = [];
        collectEventAttachments(event, userAttachments);
        map.set(seq, {
          message: {
            role: "user",
            anchorSeq: seq,
            messageSeqs: [seq],
            firstSeq: seq,
            lastSeq: seq,
            textParts: [formatText(event.content)],
            reasoningParts: [],
            ...(userAttachments.length > 0 ? { attachments: userAttachments } : {}),
            toolCalls: [],
            orphanToolOutputs: [],
            errors: event.error ? [event.error] : [],
            interrupted: Boolean(event.interrupted),
            sentAt: event._ideMeta?.sentAt,
            imported: event._ideMeta?.imported,
          },
        });
      }
      return;
    }
    if (isHidden(event)) {
      if (seq >= from && seq < to) {
        map.set(seq, { skip: true });
      }
      return;
    }
    if (
      isProtectedMessage(event) ||
      (event.role === "assistant" && group.some((entry) => isProtectedMessage(entry.event)))
    ) {
      flush();
    }
    if (event.role === "assistant" || event.role === "tool") {
      group.push({ event, seq });
    }
    if (isFinished(event)) {
      flush();
    }
  });

  flush();
  return map;
}

function emitGroup(
  entries: Array<{ event: TranscriptEvent; seq: number }>,
  map: Map<number, ReplayWindowEntry>,
  from: number,
  to: number,
): void {
  const firstEntry = entries[0];
  const lastEntry = entries[entries.length - 1];
  const assistants = entries.filter((entry) => entry.event.role === "assistant");
  const lastAssistant = assistants[assistants.length - 1];
  if (!firstEntry || !lastEntry || !lastAssistant) return;

  const anchorSeq = lastAssistant.seq;
  const firstSeq = firstEntry.seq;
  const lastSeq = lastEntry.seq;

  if (anchorSeq < from || anchorSeq >= to) {
    for (const { seq } of entries) {
      if (seq >= from && seq < to) {
        map.set(seq, { skip: true });
      }
    }
    return;
  }

  const textParts: string[] = [];
  const reasoningParts: string[] = [];
  const attachments: unknown[] = [];
  const toolCalls: ReplayedToolCall[] = [];
  const toolById = new Map<string, ReplayedToolCall>();
  const orphanToolOutputs: string[] = [];
  const errors: string[] = [];
  let interrupted = false;

  for (const { event } of entries) {
    if (event.role === "assistant") {
      const contentText = formatText(event.content);
      if (contentText) textParts.push(contentText);
      if (typeof event.reasoning === "string" && event.reasoning) {
        reasoningParts.push(event.reasoning);
      }
      // 保留组内所有助手消息的附件原始顺序与同名不同内容条目，绝不按 name/id 去重。
      collectEventAttachments(event, attachments);
      if (event.error) errors.push(event.error);
      if (event.interrupted) interrupted = true;
      for (const call of getCalls(event)) {
        const tc: ReplayedToolCall = {
          id: call.id,
          name: String(call.function?.name || call.name || "工具"),
          argumentsText: formatText(call.function?.arguments ?? call.arguments),
          outputs: [],
        };
        toolCalls.push(tc);
        if (call.id) {
          toolById.set(call.id, tc);
        }
      }
    } else if (event.role === "tool") {
      const output = formatText(event.content);
      const target = event.tool_call_id ? toolById.get(event.tool_call_id) : undefined;
      if (target) {
        target.outputs.push(output);
        if (event.error) {
          target.errors = [...(target.errors ?? []), event.error];
        }
      } else {
        orphanToolOutputs.push(output);
      }
      if (event.error) errors.push(event.error);
      if (event.interrupted) interrupted = true;
    }
  }

  for (const { seq } of entries) {
    if (seq >= from && seq < to) {
      map.set(seq, { skip: true });
    }
  }

  map.set(anchorSeq, {
    message: {
      role: "assistant",
      anchorSeq,
      messageSeqs: assistants.map(({ seq }) => seq),
      firstSeq,
      lastSeq,
      textParts,
      reasoningParts,
      ...(attachments.length > 0 ? { attachments } : {}),
      toolCalls,
      orphanToolOutputs,
      errors,
      interrupted,
      model: lastAssistant.event.model,
      feedback: lastAssistant.event.feedback,
      sentAt: lastAssistant.event._ideMeta?.sentAt,
      imported: lastAssistant.event._ideMeta?.imported,
    },
  });
}

/**
 * Convenience helper to flatten a recovered `[0, events.length)` window into an ordered message list.
 */
export async function replayTranscriptToMessages(events: TranscriptEvent[]): Promise<ReplayedMessage[]> {
  if (!Array.isArray(events) || events.length === 0) {
    return [];
  }
  const map = await recoverTranscriptWindow({
    from: 0,
    to: events.length,
    page: events,
    total: events.length,
    load: async () => [],
  });
  const messages: ReplayedMessage[] = [];
  for (let seq = 0; seq < events.length; seq += 1) {
    const entry = map.get(seq);
    if (entry?.message && !entry.skip) {
      messages.push(entry.message);
    }
  }
  return messages;
}
