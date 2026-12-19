/**
 * Right-pane AI assistant multi-session tab mapping and per-session message feedback state.
 */
import { useCallback, useMemo, useState } from "react";
import type { AssistantHeaderTab } from "@/features/chat";

export interface AssistantSessionLike {
  readonly id: string;
  readonly title: string;
  readonly project?: string;
}

export type CloseAssistantTabResult =
  | { readonly action: "close-assistant" }
  | {
      readonly action: "close-tab";
      readonly nextClosedTabIds: readonly string[];
      readonly nextActiveSessionId: string | null;
    };

export type MessageFeedbackMap = Record<string, Record<string, "up" | "down">>;

/**
 * Map real session records into horizontal tabs, excluding locally closed tabs.
 * Returns `undefined` when there are no persisted sessions so the header falls back
 * to a single「新会话」tab with zero fake data.
 */
export function buildAssistantTabs(
  sessions: readonly AssistantSessionLike[],
  activeSessionId: string | null,
  closedTabIds: readonly string[],
): AssistantHeaderTab[] | undefined {
  if (sessions.length === 0) return undefined;
  const closedSet = new Set(closedTabIds);
  const openTabs: AssistantHeaderTab[] = sessions
    .filter((session) => !closedSet.has(session.id))
    .map((session) => ({
      id: session.id,
      title: session.title || "新会话",
      ...(session.project?.trim() ? { project: session.project.trim() } : {}),
      active: session.id === activeSessionId,
      closable: true,
    }));
  if (activeSessionId && !openTabs.some((tab) => tab.id === activeSessionId)) {
    const matched = sessions.find((session) => session.id === activeSessionId);
    openTabs.unshift({
      id: activeSessionId,
      title: matched?.title || "新会话",
      ...(matched?.project?.trim() ? { project: matched.project.trim() } : {}),
      active: true,
      closable: true,
    });
  }
  return openTabs.length > 0 ? openTabs : undefined;
}

/**
 * Compute the result of closing a tab in the horizontal assistant strip.
 * Never deletes session data from disk; closing the last tab collapses the assistant pane.
 */
export function resolveCloseAssistantTab(
  tabs: readonly AssistantHeaderTab[] | undefined,
  activeSessionId: string | null,
  closingTabId: string,
  closedTabIds: readonly string[],
): CloseAssistantTabResult {
  if (!tabs || tabs.length <= 1 || closingTabId === "current") {
    return { action: "close-assistant" };
  }
  const closingIndex = tabs.findIndex((tab) => tab.id === closingTabId);
  const remaining = tabs.filter((tab) => tab.id !== closingTabId);
  if (remaining.length === 0) {
    return { action: "close-assistant" };
  }
  const nextClosedTabIds = closedTabIds.includes(closingTabId)
    ? closedTabIds
    : [...closedTabIds, closingTabId];
  const nextActiveSessionId =
    closingTabId === activeSessionId
      ? remaining[Math.min(Math.max(0, closingIndex), remaining.length - 1)]!.id
      : null;
  return {
    action: "close-tab",
    nextClosedTabIds,
    nextActiveSessionId,
  };
}

/**
 * Record user thumbs-up/down feedback safely scoped by session ID.
 */
export function recordMessageFeedback(
  prev: MessageFeedbackMap,
  sessionId: string,
  messageId: string,
  feedback: "up" | "down",
): MessageFeedbackMap {
  if (!sessionId || !messageId) return prev;
  return {
    ...prev,
    [sessionId]: {
      ...(prev[sessionId] ?? {}),
      [messageId]: feedback,
    },
  };
}

export interface UseAssistantSessionStateArgs {
  readonly sessions: readonly AssistantSessionLike[];
  readonly activeSessionId: string | null;
  readonly feedbackSessionId: string;
  readonly onSelectSession: (sessionId: string) => void;
  readonly onCollapseAssistant: () => void;
}

export function useAssistantSessionState({
  sessions,
  activeSessionId,
  feedbackSessionId,
  onSelectSession,
  onCollapseAssistant,
}: UseAssistantSessionStateArgs) {
  const [closedTabIds, setClosedTabIds] = useState<readonly string[]>([]);
  const [feedbackBySession, setFeedbackBySession] = useState<MessageFeedbackMap>({});

  const assistantTabs = useMemo(
    () => buildAssistantTabs(sessions, activeSessionId, closedTabIds),
    [activeSessionId, closedTabIds, sessions],
  );

  const reopenSessionTab = useCallback((sessionId: string) => {
    setClosedTabIds((prev) =>
      prev.includes(sessionId) ? prev.filter((id) => id !== sessionId) : prev,
    );
  }, []);

  const handleCloseTab = useCallback(
    (tabId: string) => {
      const result = resolveCloseAssistantTab(assistantTabs, activeSessionId, tabId, closedTabIds);
      if (result.action === "close-assistant") {
        onCollapseAssistant();
        return;
      }
      setClosedTabIds(result.nextClosedTabIds);
      if (result.nextActiveSessionId) {
        onSelectSession(result.nextActiveSessionId);
      }
    },
    [activeSessionId, assistantTabs, closedTabIds, onCollapseAssistant, onSelectSession],
  );

  const handleFeedback = useCallback(
    (messageId: string, feedback: "up" | "down") => {
      setFeedbackBySession((prev) =>
        recordMessageFeedback(prev, feedbackSessionId, messageId, feedback),
      );
    },
    [feedbackSessionId],
  );

  return {
    assistantTabs,
    reopenSessionTab,
    handleCloseTab,
    feedbackByMessageId: feedbackBySession[feedbackSessionId],
    handleFeedback,
  };
}
