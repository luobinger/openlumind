import type { ChatMessageRecord } from "./chatStore";

export const CHAT_EXECUTION_OPTIONS = [
  { id: "ask", label: "Ask" },
  { id: "agent", label: "Agent" },
  { id: "plan", label: "Plan" },
] as const;

export type ChatExecutionMode = (typeof CHAT_EXECUTION_OPTIONS)[number]["id"];

export const PLAN_EXECUTION_PROMPT_PREFIX = "按下面这个方案执行，逐条落地并自己验证：";

// 新问题、取消、重做或旧版执行提示都会终止上一轮确认，回放不依赖临时气泡 ID。
export function resolveActivePlanOffer(
  messages: readonly ChatMessageRecord[],
): ChatMessageRecord | null {
  const last = messages.at(-1);
  return last?.role === "assistant" && last.planOffer && last.settled && !last.error && last.content.trim()
    ? last
    : null;
}
