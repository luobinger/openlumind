/**
 * 「自动恢复未完成任务」：只恢复当前会话中断的回复草稿文本，不重新执行工具。
 * 同一草稿只自动尝试一次；连续恢复中断由 AutoResumeGuard 熔断。
 */

import { useEffect, useRef, useSyncExternalStore } from "react";
import type { AppKernel } from "@/app/bootstrap";
import type { PendingStreamDraft } from "@/features/chat/engine";

export type DraftAutoResumeAttemptResult = "skipped" | "restored" | "failed";

export interface DraftAutoResumeAttemptOptions {
  readonly draft: PendingStreamDraft;
  readonly paused?: boolean;
  readonly attempted: Set<string>;
  readonly recordResume: (attempted: boolean) => { readonly allowed: boolean };
  readonly restoreDraft: (sessionId: string) => Promise<unknown | null>;
  readonly onError?: (message: string) => void;
}

function describeError(error: unknown): string {
  if (error instanceof Error && error.message.trim()) {
    return error.message.trim();
  }
  const text = String(error ?? "").trim();
  return text || "未找到可恢复的草稿";
}

/**
 * 自动恢复失败留在界面里，不能只写控制台注释。
 * 每个 `sessionId:gen` 仍只自动尝试一次，失败后由用户通过可见的草稿提示手动重试。
 */
export async function tryAutoResumeDraft(
  options: DraftAutoResumeAttemptOptions,
): Promise<DraftAutoResumeAttemptResult> {
  if (options.paused) {
    return "skipped";
  }
  const key = `${options.draft.sessionId}:${options.draft.gen}`;
  if (options.attempted.has(key)) {
    return "skipped";
  }
  const decision = options.recordResume(true);
  if (!decision.allowed) {
    return "skipped";
  }
  options.attempted.add(key);
  try {
    const restored = await options.restoreDraft(options.draft.sessionId);
    if (!restored) {
      options.onError?.(
        "自动恢复断流草稿失败：未找到可恢复的草稿。草稿提示已保留，可手动重试。",
      );
      return "failed";
    }
    return "restored";
  } catch (error) {
    options.onError?.(
      `自动恢复断流草稿失败：${describeError(error)}。草稿提示已保留，可手动重试。`,
    );
    return "failed";
  }
}

export function useDraftAutoResume(
  kernel: AppKernel,
  enabled: boolean,
  draft: PendingStreamDraft | null | undefined,
  onError?: (message: string) => void,
): void {
  const attempted = useRef(new Set<string>());
  const store = kernel.chatOrchestrator.store;
  const chatStatus = useSyncExternalStore(
    store.subscribe,
    () => store.getSnapshot().status,
    () => store.getSnapshot().status,
  );
  const paused =
    chatStatus === "streaming" ||
    chatStatus === "tool_running" ||
    chatStatus === "compacting";
  useEffect(() => {
    if (!enabled || !draft || paused) {
      return;
    }
    void tryAutoResumeDraft({
      draft,
      paused,
      attempted: attempted.current,
      recordResume: (value) =>
        kernel.chatOrchestrator.autoResumeGuard.recordResume(value),
      restoreDraft: (sessionId) =>
        kernel.chatOrchestrator.restoreDraft(sessionId),
      onError,
    });
  }, [draft, enabled, kernel, onError, paused]);
}
