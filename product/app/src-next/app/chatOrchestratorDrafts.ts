/**
 * 断流草稿（stream_draft）的刷新、恢复与丢弃协调器。
 * 规则：
 * - 同一 sessionId 的恢复/丢弃串行化；并发恢复共享同一 Promise，不重复 clearDraft 也不误报 null；
 * - 使用稳定值键 `${sessionId}:${gen}` 校验草稿身份，避免 checkPendingDrafts 刷新对象引用导致丢草稿；
 * - clearDraft 失败时保留内存草稿并抛错（不挂半成品消息）；
 * - clearDraft 成功后以幂等消息 ID 挂入会话 store，即使并发刷新也不丢草稿、不产生双份消息；
 * - checkPendingDrafts 读盘失败时不清空内存已知草稿。
 */

import type { ChatMessageRecord, ChatStore, PendingStreamDraft } from "../features/chat/engine";
import {
  normalizePendingStreamDrafts,
  type SessionsPersistPort,
} from "./chatOrchestratorHelpers";

export function getPendingDraftKey(
  draft: Pick<PendingStreamDraft, "sessionId" | "gen">,
): string {
  return `${draft.sessionId}:${draft.gen}`;
}

export function buildRecoveredDraftMessageId(sessionId: string, gen: number): string {
  return `draft-recovered-${sessionId}-${gen}`;
}

export interface PendingDraftCoordinatorDeps {
  readonly getSessionsPersist: () => SessionsPersistPort | undefined;
  readonly loadSessionStore: (sessionId: string) => Promise<ChatStore | null>;
  readonly emitMeta: () => void;
}

interface SessionTask {
  readonly kind: "restore" | "discard";
  readonly promise: Promise<ChatMessageRecord | null | void>;
}

export class PendingDraftCoordinator {
  private readonly drafts = new Map<string, PendingStreamDraft>();
  private readonly inFlightBySession = new Map<string, SessionTask>();
  private checkInFlight: Promise<readonly PendingStreamDraft[]> | null = null;

  constructor(private readonly deps: PendingDraftCoordinatorDeps) {}

  list(): readonly PendingStreamDraft[] {
    return Array.from(this.drafts.values());
  }

  get(sessionId: string): PendingStreamDraft | null {
    return this.drafts.get(sessionId) ?? null;
  }

  delete(sessionId: string): void {
    this.drafts.delete(sessionId);
  }

  async checkPendingDrafts(): Promise<readonly PendingStreamDraft[]> {
    const readAllDrafts = this.deps.getSessionsPersist()?.readAllDrafts;
    if (!readAllDrafts) {
      return [];
    }
    if (this.checkInFlight) {
      return this.checkInFlight;
    }
    const task = (async () => {
      try {
        const raw = await readAllDrafts();
        const nextDrafts = normalizePendingStreamDrafts(raw);
        this.drafts.clear();
        for (const draft of nextDrafts) {
          this.drafts.set(draft.sessionId, draft);
        }
        this.deps.emitMeta();
        return nextDrafts;
      } catch (error) {
        console.warn("[drafts] 读取待恢复草稿失败，保留当前已知草稿列表:", error);
        return this.list();
      }
    })();
    this.checkInFlight = task;
    try {
      return await task;
    } finally {
      if (this.checkInFlight === task) {
        this.checkInFlight = null;
      }
    }
  }

  restoreDraft(sessionId: string): Promise<ChatMessageRecord | null> {
    const active = this.inFlightBySession.get(sessionId);
    if (active?.kind === "restore") {
      return active.promise as Promise<ChatMessageRecord | null>;
    }
    const run = async (): Promise<ChatMessageRecord | null> => {
      if (active) {
        await active.promise.catch(() => {});
      }
      return this.runRestoreDraft(sessionId);
    };
    const promise = run();
    const entry: SessionTask = { kind: "restore", promise };
    this.inFlightBySession.set(sessionId, entry);
    const cleanup = () => {
      if (this.inFlightBySession.get(sessionId) === entry) {
        this.inFlightBySession.delete(sessionId);
      }
    };
    promise.then(cleanup, cleanup);
    return promise;
  }

  discardDraft(sessionId: string): Promise<void> {
    const active = this.inFlightBySession.get(sessionId);
    if (active?.kind === "discard") {
      return active.promise as Promise<void>;
    }
    const run = async (): Promise<void> => {
      if (active) {
        await active.promise.catch(() => {});
      }
      return this.runDiscardDraft(sessionId);
    };
    const promise = run();
    const entry: SessionTask = { kind: "discard", promise };
    this.inFlightBySession.set(sessionId, entry);
    const cleanup = () => {
      if (this.inFlightBySession.get(sessionId) === entry) {
        this.inFlightBySession.delete(sessionId);
      }
    };
    promise.then(cleanup, cleanup);
    return promise;
  }

  private async runRestoreDraft(sessionId: string): Promise<ChatMessageRecord | null> {
    const persist = this.deps.getSessionsPersist();
    if (!this.drafts.has(sessionId) && persist?.readAllDrafts) {
      await this.checkPendingDrafts();
    }
    const draft = this.drafts.get(sessionId);
    if (!draft) {
      return null;
    }
    const expectedKey = getPendingDraftKey(draft);
    // 不能让草稿先占一个空 store，导致切换会话时跳过真实历史。
    const targetStore = await this.deps.loadSessionStore(sessionId);
    if (!targetStore) {
      return null;
    }
    const latestBeforeClear = this.drafts.get(sessionId);
    if (!latestBeforeClear || getPendingDraftKey(latestBeforeClear) !== expectedKey) {
      return null;
    }
    // 先清持久化草稿；失败时保留内存草稿并抛错，避免挂出半成品消息。
    if (persist?.clearDraft) {
      await persist.clearDraft(sessionId);
    }
    // clearDraft 已成功：即使期间 checkPendingDrafts 刷新了对象引用，也必须幂等挂载，防止丢草稿。
    const recoveredId = buildRecoveredDraftMessageId(sessionId, draft.gen);
    const existing = targetStore
      .getSnapshot()
      .messages.find((message) => message.id === recoveredId);
    const restored =
      existing ??
      targetStore.appendRecoveredMessage({
        id: recoveredId,
        role: "assistant",
        content: draft.text,
        thinking: draft.reasoning,
        createdAt: Date.now(),
        settled: true,
        error: "已从断流草稿恢复（未完成）",
      });
    const currentAfterClear = this.drafts.get(sessionId);
    if (currentAfterClear && getPendingDraftKey(currentAfterClear) === expectedKey) {
      this.drafts.delete(sessionId);
    }
    this.deps.emitMeta();
    return restored;
  }

  private async runDiscardDraft(sessionId: string): Promise<void> {
    const persist = this.deps.getSessionsPersist();
    if (!this.drafts.has(sessionId) && persist?.readAllDrafts) {
      await this.checkPendingDrafts();
    }
    const draft = this.drafts.get(sessionId);
    if (!draft) {
      return;
    }
    const expectedKey = getPendingDraftKey(draft);
    if (persist?.clearDraft) {
      await persist.clearDraft(sessionId);
    }
    const currentAfterClear = this.drafts.get(sessionId);
    if (currentAfterClear && getPendingDraftKey(currentAfterClear) === expectedKey) {
      this.drafts.delete(sessionId);
      this.deps.emitMeta();
    }
  }
}
