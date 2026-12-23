import type { ChatStore } from "../engine";

/**
 * 会话阅读位置记忆。
 *
 * 保存“距底部距离”而不是绝对 scrollTop：窗口尺寸、字体或工具栏变化后，
 * 绝对像素会指到别的段落。WeakMap 以 ChatStore 持久对象为键，IDE/Desktop
 * 切换导致 ChatStreamView 重新挂载时仍能读回同一会话的位置。
 */

export const CHAT_FOLLOW_THRESHOLD_PX = 48;

export interface ChatScrollMemory {
  readonly fromBottom: number;
  readonly pinned: boolean;
}

const DEFAULT_MEMORY: ChatScrollMemory = { fromBottom: 0, pinned: true };
const scrollMemories = new WeakMap<ChatStore, ChatScrollMemory>();

export function readChatScrollMemory(store: ChatStore): ChatScrollMemory {
  return scrollMemories.get(store) ?? DEFAULT_MEMORY;
}

export function rememberChatScroll(store: ChatStore, memory: ChatScrollMemory): void {
  const fromBottom = Number.isFinite(memory.fromBottom) ? Math.max(0, memory.fromBottom) : 0;
  scrollMemories.set(store, { fromBottom, pinned: Boolean(memory.pinned) });
}

export function distanceFromBottom(input: {
  readonly scrollHeight: number;
  readonly scrollTop: number;
  readonly clientHeight: number;
}): number {
  return Math.max(0, input.scrollHeight - input.scrollTop - input.clientHeight);
}

export function isPinnedToBottom(distance: number): boolean {
  return distance <= CHAT_FOLLOW_THRESHOLD_PX;
}

export function memoryFromScrollMetrics(input: {
  readonly scrollHeight: number;
  readonly scrollTop: number;
  readonly clientHeight: number;
}): ChatScrollMemory {
  const distance = distanceFromBottom(input);
  const pinned = isPinnedToBottom(distance);
  return { pinned, fromBottom: pinned ? 0 : distance };
}

export function resolveRestoredScrollTop(
  input: {
    readonly scrollHeight: number;
    readonly clientHeight: number;
  },
  memory: ChatScrollMemory,
): number {
  const maxScrollTop = Math.max(0, input.scrollHeight - input.clientHeight);
  if (memory.pinned) return maxScrollTop;
  return Math.max(0, Math.min(maxScrollTop, maxScrollTop - Math.max(0, memory.fromBottom)));
}
