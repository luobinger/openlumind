import type { ChatMessageRecord } from "../engine";

export interface ChatJumpTarget {
  readonly sessionId: string;
  readonly messageSeq?: number;
  readonly snippet?: string;
}

function normalize(value: string): string {
  return value.replace(/\s+/g, " ").trim().toLowerCase();
}

/** 有序号时绝不回退到相同文本的另一条消息，防止隐藏事件、重放合并或编辑后误跳。 */
export function resolveJumpMessage(
  messages: readonly ChatMessageRecord[],
  target: ChatJumpTarget,
): ChatMessageRecord | null {
  const probe = normalize(target.snippet ?? "").replace(/^…|…$/g, "");
  const seq = target.messageSeq;
  if (seq !== undefined) {
    if (!Number.isSafeInteger(seq) || seq < 0) return null;
    const match = messages.find((message) => message.transcriptSeqs?.includes(seq));
    return match && (!probe || normalize(match.content).includes(probe)) ? match : null;
  }
  if (!probe) return null;
  const candidates = messages.filter((message) => normalize(message.content).includes(probe));
  return candidates.length === 1 ? candidates[0]! : null;
}
