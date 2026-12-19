/**
 * ask_user 真实交互宿主队列（`app/askUserQueue.ts`）。
 *
 * 为什么等待状态放在独立队列而不是散在工具分发器或 UI 组件：
 * - 工具轮需要一个 Promise 原地等待真实用户回答，同时 UI 要能订阅当前问题卡；
 * - 切换会话/停止/卸载必须把等待中的请求结算为 cancelled，且迟到点击/重复提交不能
 *   再改变任何结果（不能伪造答案，也不能留下永远挂起的 Promise）；
 * - 每个请求带宿主 sessionId、调用 operationId 与自身 id，只把真实选择回送原调用。
 *
 * 依赖边界：app -> features/agent 纯类型/校验，不依赖 React 或 IPC。
 */

import type { Disposable } from "../shared/disposable";
import {
  buildAskUserAnswers,
  type AskUserInteractionOutcome,
  type AskUserQuestion,
} from "../features/agent/askUserTool";

export interface AskUserRequestInput {
  readonly sessionId?: string | null;
  readonly operationId: string;
  readonly questions: readonly AskUserQuestion[];
}

export interface AskUserQueueView {
  readonly id: string;
  readonly sessionId: string | null;
  readonly operationId: string;
  readonly questions: readonly AskUserQuestion[];
}

export type AskUserOutcome = AskUserInteractionOutcome;

export interface AskUserQueueController extends Disposable {
  getQueue(): readonly AskUserQueueView[];
  subscribe(listener: () => void): () => void;
  requestQuestions(
    input: AskUserRequestInput,
    signal?: AbortSignal,
  ): Promise<AskUserOutcome>;
  resolve(id: string, selections: readonly (readonly string[])[]): boolean;
  cancel(id: string, reason?: string): boolean;
  cancelSession(sessionId: string, reason?: string): number;
  cancelAll(reason?: string): number;
}

interface PendingAskUser {
  readonly view: AskUserQueueView;
  readonly resolve: (outcome: AskUserOutcome) => void;
  cleanup: () => void;
}

function signalReason(signal: AbortSignal | undefined): string {
  if (!signal) return "cancelled";
  const raw = signal.reason;
  if (typeof raw === "string" && raw.trim()) return raw.trim();
  return "cancelled";
}

export function createAskUserQueue(): AskUserQueueController {
  let disposed = false;
  let seq = 0;
  let entries: PendingAskUser[] = [];
  let cachedViews: readonly AskUserQueueView[] = [];
  const listeners = new Set<() => void>();

  const emit = () => {
    cachedViews = entries.map((entry) => entry.view);
    for (const listener of Array.from(listeners)) {
      try {
        listener();
      } catch {
        // 订阅者异常不能让等待中的工具 Promise 挂起或重复结算。
      }
    }
  };

  const settle = (id: string, outcome: AskUserOutcome): boolean => {
    const entry = entries.find((item) => item.view.id === id);
    if (!entry) return false;
    // 先从队列移除再结算，确保同一 tick 的重复提交与 UI 订阅都看到已移除状态。
    entries = entries.filter((item) => item !== entry);
    entry.cleanup();
    emit();
    entry.resolve(outcome);
    return true;
  };

  const cancelEntry = (id: string, reason: string): boolean =>
    settle(id, { status: "cancelled", reason });

  const cancelMatching = (
    predicate: (entry: PendingAskUser) => boolean,
    reason: string,
  ): number => {
    const ids = entries.filter(predicate).map((entry) => entry.view.id);
    let count = 0;
    for (const id of ids) {
      if (cancelEntry(id, reason)) count += 1;
    }
    return count;
  };

  return {
    getQueue() {
      return cachedViews;
    },
    subscribe(listener) {
      if (disposed) return () => {};
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    requestQuestions(input, signal) {
      if (disposed) {
        return Promise.resolve({ status: "cancelled", reason: "disposed" });
      }
      if (signal?.aborted) {
        return Promise.resolve({ status: "cancelled", reason: signalReason(signal) });
      }
      seq += 1;
      const id = `ask-user-${seq}`;
      return new Promise<AskUserOutcome>((resolve) => {
        const entry: PendingAskUser = {
          view: {
            id,
            sessionId: input.sessionId ?? null,
            operationId: input.operationId,
            questions: input.questions,
          },
          resolve,
          cleanup: () => {},
        };
        if (!signal) {
          entries = [...entries, entry];
          emit();
          return;
        }
        const onAbort = () => {
          cancelEntry(id, signalReason(signal));
        };
        entry.cleanup = () => {
          signal.removeEventListener("abort", onAbort);
        };
        entries = [...entries, entry];
        emit();
        if (signal.aborted) {
          onAbort();
          return;
        }
        signal.addEventListener("abort", onAbort, { once: true });
      });
    },
    resolve(id, selections) {
      const entry = entries.find((item) => item.view.id === id);
      if (!entry) return false;
      const answers = buildAskUserAnswers(entry.view.questions, selections);
      if (!answers) return false;
      return settle(id, { status: "answered", answers });
    },
    cancel(id, reason = "cancelled") {
      return cancelEntry(id, reason);
    },
    cancelSession(sessionId, reason = "session_changed") {
      if (!sessionId) return 0;
      return cancelMatching((entry) => entry.view.sessionId === sessionId, reason);
    },
    cancelAll(reason = "cancelled") {
      return cancelMatching(() => true, reason);
    },
    dispose() {
      if (disposed) return;
      disposed = true;
      const pending = entries;
      entries = [];
      cachedViews = [];
      const currentListeners = Array.from(listeners);
      listeners.clear();
      for (const listener of currentListeners) {
        try {
          listener();
        } catch {
          // 单个订阅者异常不阻断其余等待请求的取消结算。
        }
      }
      for (const entry of pending) {
        entry.cleanup();
        entry.resolve({ status: "cancelled", reason: "disposed" });
      }
    },
  };
}
