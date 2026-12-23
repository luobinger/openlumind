/**
 * App 侧断流草稿与重试动作适配：把真实编排结果转成 UI 可处理的成功或错误。
 * 依赖边界：只依赖 app 内类型；不接触 React、DOM 或 IPC。
 */

import type { AppKernel } from "@/app/bootstrap";

type ChatOrchestratorPort = AppKernel["chatOrchestrator"];

export function formatUiError(error: unknown, fallback = "未知错误"): string {
  if (error instanceof Error && error.message.trim()) {
    return error.message.trim();
  }
  const text = String(error ?? "").trim();
  return text || fallback;
}

export async function restorePendingDraftOrThrow(
  orchestrator: ChatOrchestratorPort,
  sessionId: string,
): Promise<void> {
  let restored: Awaited<ReturnType<ChatOrchestratorPort["restoreDraft"]>>;
  try {
    restored = await orchestrator.restoreDraft(sessionId);
  } catch (error) {
    throw new Error(
      `恢复断流草稿失败：${formatUiError(error)}。草稿提示已保留，可手动重试。`,
    );
  }
  if (!restored) {
    throw new Error("恢复断流草稿失败：未找到可恢复的草稿。请刷新会话后重试。");
  }
}

export async function discardPendingDraftOrThrow(
  orchestrator: ChatOrchestratorPort,
  sessionId: string,
): Promise<void> {
  try {
    await orchestrator.discardDraft(sessionId);
  } catch (error) {
    throw new Error(
      `丢弃断流草稿失败：${formatUiError(error)}。草稿提示已保留，可重试。`,
    );
  }
}

export async function regenerateReplyOrThrow(
  orchestrator: ChatOrchestratorPort,
  assistantMessageId: string,
): Promise<void> {
  const result = await orchestrator.regenerateMessage(assistantMessageId);
  if (result.outcome === "error" && !orchestrator.store.getSnapshot().error) {
    throw new Error("未能启动重试，请刷新会话后再试。");
  }
}
