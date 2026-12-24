import { useEffect, useLayoutEffect, useRef, useState } from "react";
import type {
  CardRendererContribution,
  ContributionRegistry,
} from "../../../core/registry";
import { useI18n } from "../../../shared/i18n";
import { ErrorBoundary } from "../../../shared/ErrorBoundary";
import { SolarIcon } from "../../../shared/icons";
import { Badge, cn } from "../../../shared/ui";
import {
  resolveActivePlanOffer,
  type ChatStore,
  type PendingStreamDraft,
} from "../engine";
import type { VoiceStyle } from "../markdown";
import type { ChatAttachment } from "./attachments";
import { ChatComposer, type ChatComposerProps } from "./ChatComposer";
import {
  distanceFromBottom,
  memoryFromScrollMetrics,
  readChatScrollMemory,
  rememberChatScroll,
  resolveRestoredScrollTop,
} from "./chatScrollMemory";
import { composerDraftFor } from "./composerDraft";
import { resolveJumpMessage, type ChatJumpTarget } from "./jumpToMessage";
import { MessageBubble } from "./MessageBubble";
import { PixelMascot } from "./PixelMascot";
import { PlanExecutionAction } from "./PlanExecutionAction";
import { useChatStore } from "./useChatStore";

export interface ChatGateBanner {
  readonly status: string;
  readonly reason?: string | null;
  readonly missingChecks?: readonly string[];
}

export type { ChatJumpTarget } from "./jumpToMessage";

export interface DailyBriefItem {
  readonly id: string;
  readonly label: string;
  readonly detail?: string;
}

export interface ChatStreamViewProps {
  /** 可选顶部会话标签栏槽位（便于宿主直接嵌入 AssistantHeader） */
  headerSlot?: React.ReactNode;
  modelSlot?: React.ReactNode;
  execution?: ChatComposerProps["execution"];
  onExecution?: ChatComposerProps["onExecution"];
  onExecutePlan?: (messageId: string, content: string) => void;
  store: ChatStore;
  showTimeline?: boolean;
  showSendTime?: boolean;
  cardRegistry?: ContributionRegistry<CardRendererContribution>;
  voiceStyle: VoiceStyle;
  contextUsedTokens?: number;
  contextWindowTokens?: number;
  gateBanner?: ChatGateBanner | null;
  compactSummary?: string | null;
  /** 检测到当前会话存在未完成的断流草稿时展示低调恢复提示条 */
  pendingDraft?: PendingStreamDraft | null;
  onRestoreDraft?: (sessionId: string) => void | Promise<void>;
  onDiscardDraft?: (sessionId: string) => void | Promise<void>;
  /** 通用设置「每天一张提醒卡」；仅空会话渲染真实草稿与定时槽摘要。 */
  dailyBrief?: boolean;
  dailyBriefItems?: readonly DailyBriefItem[];
  /** 全文检索命中跳转锚点（由外层在切换至目标会话后透传） */
  jumpTarget?: ChatJumpTarget | null;
  onJumpTargetHandled?: () => void;
  /** 外部（如窗口文件拖放路由）透传待附加的本地文件路径 */
  externalAttachmentPaths?: readonly string[] | null;
  onExternalAttachmentPathsHandled?: () => void;
  onSend: (text: string, attachments?: readonly ChatAttachment[]) => void;
  onEditAndResend?: (messageId: string, newText: string) => void;
  onRegenerate?: (assistantMessageId: string) => void;
  /** 可选：消息赞踩受控状态表 */
  feedbackByMessageId?: Readonly<Record<string, "up" | "down">>;
  /** 可选：消息赞踩反馈回调 */
  onFeedback?: (messageId: string, feedback: "up" | "down") => void;
  /** 可选：是否显示对话态输入框右上方吉祥物（默认 true，可收起） */
  showMascot?: boolean;
  onPickAttachments?: () => Promise<readonly ChatAttachment[] | readonly string[] | null | undefined>;
  loadAttachmentPaths?: (paths: readonly string[]) => Promise<readonly ChatAttachment[]>;
  onStop: () => void;
  onChangeVoiceStyle: (style: VoiceStyle) => void;
  onCompact?: () => void;
  onRunDemo?: () => void;
  /** 显式允许展示演示按钮（仅非桌面端预览显式开启，桌面端默认为 false） */
  showDemoButton?: boolean;
  className?: string;
}

function summarizeDraftPreview(draft: PendingStreamDraft): string {
  const source = (draft.text || draft.reasoning || "").replace(/\s+/g, " ").trim();
  if (!source) return "检测到可恢复的流式快照";
  return source.length > 60 ? `${source.slice(0, 59)}…` : source;
}

function draftActionErrorText(error: unknown): string {
  if (error instanceof Error && error.message.trim()) {
    return error.message.trim();
  }
  const message = String(error ?? "").trim();
  return message || "操作失败，草稿提示已保留，请重试。";
}

function ChatStreamViewInner({
  headerSlot,
  modelSlot, execution, onExecution,
  onExecutePlan,
  store,
  showTimeline,
  showSendTime,
  cardRegistry,
  voiceStyle,
  contextUsedTokens,
  contextWindowTokens,
  gateBanner,
  compactSummary,
  pendingDraft,
  onRestoreDraft,
  onDiscardDraft,
  dailyBrief = false,
  dailyBriefItems,
  jumpTarget,
  onJumpTargetHandled,
  externalAttachmentPaths,
  onExternalAttachmentPathsHandled,
  onSend,
  onEditAndResend,
  onRegenerate,
  feedbackByMessageId,
  onFeedback,
  showMascot = true,
  onPickAttachments,
  loadAttachmentPaths,
  onStop,
  onChangeVoiceStyle,
  onCompact,
  onRunDemo,
  showDemoButton = false,
  className,
}: ChatStreamViewProps) {
  const { t } = useI18n();
  const snapshot = useChatStore(store);
  const scrollRef = useRef<HTMLDivElement | null>(null);
  const pinnedRef = useRef(readChatScrollMemory(store).pinned);
  const fromBottomRef = useRef(readChatScrollMemory(store).fromBottom);
  const lastScrollTopRef = useRef<number | null>(null);
  const [jumpResult, setJumpResult] = useState<{ id?: string; snippet?: string } | null>(null);
  const [mascotCollapsed, setMascotCollapsed] = useState(false);
  const [draftAction, setDraftAction] = useState<"restore" | "discard" | null>(null);
  const [confirmDiscard, setConfirmDiscard] = useState(false);
  const [draftActionError, setDraftActionError] = useState<string | null>(null);
  const [completedDraftKey, setCompletedDraftKey] = useState<string | null>(null);
  const draftActionBusyRef = useRef(false);
  const pendingDraftKeyRef = useRef<string | null>(null);
  const isEmpty = snapshot.messages.length === 0;
  const activePlanOffer = resolveActivePlanOffer(snapshot.messages);
  const isStreaming =
    snapshot.status === "streaming" ||
    snapshot.status === "tool_running" ||
    snapshot.status === "compacting";
  const pendingDraftKey = pendingDraft
    ? `${pendingDraft.sessionId}:${pendingDraft.gen}`
    : null;
  pendingDraftKeyRef.current = pendingDraftKey;

  useEffect(() => {
    draftActionBusyRef.current = false;
    setDraftAction(null);
    setConfirmDiscard(false);
    setDraftActionError(null);
    setCompletedDraftKey(null);
  }, [pendingDraftKey]);

  const runDraftAction = async (action: "restore" | "discard") => {
    if (
      !pendingDraft ||
      !pendingDraftKey ||
      draftAction ||
      draftActionBusyRef.current ||
      completedDraftKey === pendingDraftKey
    ) {
      return;
    }
    const callback = action === "restore" ? onRestoreDraft : onDiscardDraft;
    if (!callback) return;
    const targetKey = pendingDraftKey;
    draftActionBusyRef.current = true;
    setDraftAction(action);
    setConfirmDiscard(false);
    setDraftActionError(null);
    try {
      await callback(pendingDraft.sessionId);
      if (pendingDraftKeyRef.current === targetKey) {
        setCompletedDraftKey(targetKey);
      }
    } catch (error) {
      if (pendingDraftKeyRef.current === targetKey) {
        setDraftActionError(draftActionErrorText(error));
      }
    } finally {
      if (pendingDraftKeyRef.current === targetKey) {
        draftActionBusyRef.current = false;
        setDraftAction(null);
      }
    }
  };

  const rememberCurrentPosition = (pinned: boolean, fromBottom: number) => {
    pinnedRef.current = pinned;
    fromBottomRef.current = fromBottom;
    rememberChatScroll(store, { pinned, fromBottom });
  };

  const handleScroll = () => {
    const el = scrollRef.current;
    if (!el) return;
    // 面板尺寸或流式内容增长只改 scrollHeight，不改 scrollTop；这种变化不算
    // 用户上翻意图。只把明确的滚动位置变化当作跟随/取消跟随的信号。
    const previousTop = lastScrollTopRef.current;
    if (previousTop !== null && Math.abs(el.scrollTop - previousTop) < 0.5) return;
    lastScrollTopRef.current = el.scrollTop;
    const next = memoryFromScrollMetrics({
      scrollHeight: el.scrollHeight,
      scrollTop: el.scrollTop,
      clientHeight: el.clientHeight,
    });
    rememberCurrentPosition(next.pinned, next.fromBottom);
  };

  // 首次挂载（或切换 IDE/Desktop 后重建）恢复上次阅读位置。
  useLayoutEffect(() => {
    const el = scrollRef.current;
    if (!el) return;
    const saved = readChatScrollMemory(store);
    pinnedRef.current = saved.pinned;
    fromBottomRef.current = saved.fromBottom;
    el.scrollTop = resolveRestoredScrollTop(
      { scrollHeight: el.scrollHeight, clientHeight: el.clientHeight },
      saved,
    );
    lastScrollTopRef.current = el.scrollTop;
    return () => {
      rememberChatScroll(store, {
        pinned: pinnedRef.current,
        fromBottom: pinnedRef.current ? 0 : fromBottomRef.current,
      });
    };
  }, [store]);

  // 新内容到达时只在用户处于底部跟随时滚动，不用异步 state 判断。
  useLayoutEffect(() => {
    if (isEmpty) return;
    const el = scrollRef.current;
    if (!el) return;
    if (!pinnedRef.current) {
      fromBottomRef.current = distanceFromBottom({
        scrollHeight: el.scrollHeight,
        scrollTop: el.scrollTop,
        clientHeight: el.clientHeight,
      });
      return;
    }
    el.scrollTop = el.scrollHeight;
    lastScrollTopRef.current = el.scrollTop;
    fromBottomRef.current = 0;
  }, [isEmpty, snapshot.revision, snapshot.messages.length]);

  useEffect(() => {
    if (!jumpTarget || jumpTarget.sessionId !== snapshot.sessionId) return;
    const match = resolveJumpMessage(snapshot.messages, jumpTarget);
    if (match) rememberCurrentPosition(false, fromBottomRef.current);
    setJumpResult({ id: match?.id, snippet: jumpTarget.snippet });
    onJumpTargetHandled?.();
  }, [jumpTarget, onJumpTargetHandled, snapshot.messages, snapshot.sessionId]);

  // 父组件会同步清除 jumpTarget。高亮与定时器只跟随本次定位结果，重复点击可重新计时。
  useLayoutEffect(() => {
    if (!jumpResult) return;
    const pane = scrollRef.current;
    if (jumpResult.id && pane) {
      const target = pane.querySelector('[data-ol-message-highlighted="true"]');
      const focus = target?.querySelector("mark[data-ol-hit]") ?? target;
      // 只移动对话容器。WebView 的平滑滚动可能被初始滚底事件打断，高亮却已开始计时。
      if (focus) {
        const rect = focus.getBoundingClientRect();
        pane.scrollTop += rect.top - pane.getBoundingClientRect().top - (pane.clientHeight - rect.height) / 2;
        lastScrollTopRef.current = pane.scrollTop;
        rememberCurrentPosition(false, distanceFromBottom({
          scrollHeight: pane.scrollHeight,
          scrollTop: pane.scrollTop,
          clientHeight: pane.clientHeight,
        }));
      }
    }
    const timer = setTimeout(() => setJumpResult(null), jumpResult.id ? 2400 : 5000);
    return () => clearTimeout(timer);
  }, [jumpResult]);

  const demoHandler = showDemoButton ? onRunDemo : undefined;

  const handleSend = (text: string, attachments?: readonly ChatAttachment[]) => {
    rememberCurrentPosition(true, 0);
    onSend(text, attachments);
  };

  const draftPreview = pendingDraft ? summarizeDraftPreview(pendingDraft) : "";
  const turns = showTimeline ? snapshot.messages.filter(message => message.role === "user") : [];

  return (
    <section
      aria-label="流式对话流"
      className={cn("ol-chat-v2-stream flex h-full min-h-0 flex-1 flex-col overflow-hidden", className)}
    >
      {headerSlot}
      {jumpResult && !jumpResult.id ? (
        <div role="status" className="bg-[var(--ol-soft)] px-4 py-2 text-xs text-[var(--ol-text)]">
          未能定位该消息，可能已被编辑或隐藏。请重新搜索。
        </div>
      ) : null}
      {snapshot.error && !snapshot.messages.some((msg) => msg.error === snapshot.error) ? (
        <div role="alert" className="bg-[var(--ol-danger-bg)] px-4 py-2 text-xs text-[var(--ol-danger)]">
          {snapshot.error}
        </div>
      ) : null}
      {gateBanner || compactSummary ? (
        <div className="shrink-0 border-b border-[var(--ol-line)] bg-[var(--ol-rail)]/65 px-4 py-2 text-[12px]">
          <div className="mx-auto flex max-w-[760px] flex-wrap items-center justify-between gap-2">
            {gateBanner ? (
              <div className="flex flex-wrap items-center gap-2">
                <Badge variant={gateBanner.status === "pass" ? "success" : "warning"}>
                  {gateBanner.status}
                </Badge>
                <span className="text-[var(--ol-text)]">
                  {gateBanner.reason ?? "交付核验状态已更新"}
                </span>
                {gateBanner.missingChecks && gateBanner.missingChecks.length > 0 ? (
                  <span className="font-mono text-[11px] text-[var(--ol-warm)]">
                    缺失: {gateBanner.missingChecks.join(", ")}
                  </span>
                ) : null}
              </div>
            ) : null}
            {compactSummary ? (
              <span className="truncate text-[11.5px] text-[var(--ol-muted)]" title={compactSummary}>
                压缩摘要: {compactSummary}
              </span>
            ) : null}
          </div>
        </div>
      ) : null}

      {pendingDraft && (onRestoreDraft || onDiscardDraft) ? (
        <div
          role="status"
          data-ol-pending-draft={pendingDraft.sessionId}
          className="shrink-0 border-b border-[var(--ol-line)] bg-[var(--ol-soft)]/55 px-4 py-1.5 text-[12px]"
        >
          <div className="mx-auto flex max-w-[760px] flex-wrap items-center justify-between gap-2">
            <div className="flex min-w-0 items-center gap-2 text-[var(--ol-text)]">
              <SolarIcon name="history" size={13} className="shrink-0 text-[var(--ol-muted)]" />
              <span className="shrink-0 font-medium text-[var(--ol-ink)]">
                检测到未完成的回复草稿
              </span>
              <span className="truncate text-[11.5px] text-[var(--ol-muted)]" title={draftPreview}>
                {draftPreview}
              </span>
            </div>
            <div className="flex shrink-0 items-center gap-1.5">
              {confirmDiscard ? (
                <>
                  {onRestoreDraft ? (
                    <button
                      type="button"
                      disabled={draftAction !== null}
                      onClick={() => void runDraftAction("restore")}
                      className="cursor-pointer rounded-[6px] border border-[var(--ol-line)] bg-[var(--ol-card)] px-2 py-0.5 text-[11.5px] font-medium text-[var(--ol-ink)] disabled:cursor-wait disabled:opacity-55"
                    >
                      {draftAction === "restore" ? "正在恢复…" : "恢复"}
                    </button>
                  ) : null}
                  <span className="text-[11.5px] text-[var(--ol-muted)]">确认丢弃？</span>
                  <button
                    type="button"
                    disabled={draftAction !== null}
                    onClick={() => void runDraftAction("discard")}
                    className="cursor-pointer rounded-[6px] border border-[var(--ol-danger-border)] bg-[var(--ol-danger-bg)] px-2 py-0.5 text-[11.5px] font-medium text-[var(--ol-danger)] disabled:cursor-wait disabled:opacity-55"
                  >
                    {draftAction === "discard" ? "正在丢弃…" : "确认丢弃"}
                  </button>
                  <button
                    type="button"
                    disabled={draftAction !== null}
                    onClick={() => setConfirmDiscard(false)}
                    className="cursor-pointer rounded-[6px] px-2 py-0.5 text-[11.5px] text-[var(--ol-muted)] hover:bg-[var(--ol-soft)] hover:text-[var(--ol-ink)] disabled:cursor-wait disabled:opacity-55"
                  >
                    取消
                  </button>
                </>
              ) : onRestoreDraft ? (
                <button
                  type="button"
                  disabled={
                    draftAction !== null || completedDraftKey === pendingDraftKey
                  }
                  onClick={() => void runDraftAction("restore")}
                  className="cursor-pointer rounded-[6px] border border-[var(--ol-line)] bg-[var(--ol-card)] px-2 py-0.5 text-[11.5px] font-medium text-[var(--ol-ink)] transition-colors hover:bg-[var(--ol-soft)] disabled:cursor-wait disabled:opacity-55"
                >
                  {draftAction === "restore"
                    ? "正在恢复…"
                    : completedDraftKey === pendingDraftKey
                      ? "已恢复"
                      : "恢复"}
                </button>
              ) : null}
              {!confirmDiscard && onDiscardDraft ? (
                <button
                  type="button"
                  disabled={
                    draftAction !== null || completedDraftKey === pendingDraftKey
                  }
                  onClick={() => setConfirmDiscard(true)}
                  className="cursor-pointer rounded-[6px] px-2 py-0.5 text-[11.5px] text-[var(--ol-muted)] transition-colors hover:bg-[var(--ol-soft)] hover:text-[var(--ol-ink)] disabled:cursor-wait disabled:opacity-55"
                >
                  {completedDraftKey === pendingDraftKey ? "已处理" : "丢弃"}
                </button>
              ) : null}
            </div>
          </div>
          {draftActionError ? (
            <div
              role="alert"
              className="mx-auto mt-1 max-w-[760px] rounded-[6px] border border-[var(--ol-danger-border)] bg-[var(--ol-danger-bg)] px-2.5 py-1 text-[11.5px] text-[var(--ol-danger)]"
            >
              {draftActionError}
            </div>
          ) : null}
        </div>
      ) : null}

      {isEmpty ? (
        <div
          className={cn(
            "wb-opening flex items-center justify-center gap-2.5 ol-chat-v2-opening",
            dailyBrief && dailyBriefItems && dailyBriefItems.length > 0 && "wb-opening--with-brief",
          )}
        >
          <div className="ol-chat-v2-greeting">
            <span className="ol-greeting-mascot" aria-hidden="true">
              <PixelMascot variant="floating" />
            </span>
            <h1 className="chat-opening__title">
              <span className="ol-greeting-prefix">openlumind，</span>{t("chat.opening")}
            </h1>
          </div>
          {dailyBrief && dailyBriefItems && dailyBriefItems.length > 0 ? (
            <aside
              className="wb-daily-brief"
              aria-label={t("chat.dailyBrief.aria")}
            >
              {dailyBriefItems.map((item) => (
                <div key={item.id} className="wb-daily-brief__item">
                  <strong>{item.label}</strong>
                  {item.detail ? <span>{item.detail}</span> : null}
                </div>
              ))}
            </aside>
          ) : null}
        </div>
      ) : (
        <div className="relative flex min-h-0 min-w-0 flex-1">
          <div
            ref={scrollRef}
            onScroll={handleScroll}
            className="chat wb-chat min-w-0 flex-1 overflow-y-auto"
          >
            <div className="chat-session-container wb-chat-session-container mx-auto flex min-w-0 flex-col">
              {snapshot.messages.map((msg) => (
                <MessageBubble
                  key={msg.id}
                  message={msg}
                  showSendTime={showSendTime}
                  cardRegistry={cardRegistry}
                  onEditAndResend={onEditAndResend}
                  onRegenerate={onRegenerate}
                  feedback={feedbackByMessageId?.[msg.id]}
                  onFeedback={onFeedback}
                  actionsDisabled={isStreaming}
                  highlighted={jumpResult?.id === msg.id}
                  hitSnippet={jumpResult?.id === msg.id ? jumpResult.snippet : undefined}
                />
              ))}
              {activePlanOffer && (
                <PlanExecutionAction
                  messageId={activePlanOffer.id}
                  disabled={isStreaming}
                  onExecute={onExecutePlan ? id => onExecutePlan(id, activePlanOffer.content) : undefined}
                />
              )}
            </div>
          </div>
          {turns.length > 0 && (
            <nav className="wb-turn-index" aria-label={t("general.timeline.label")}>
              {turns.map((message, index) => {
                const label = message.content.trim().slice(0, 120) || message.attachments?.[0]?.name || "…";
                return (
                  <button type="button" key={message.id} aria-label={`${index + 1}. ${label}`}
                    aria-current={jumpResult?.id === message.id || undefined}
                    onClick={() => { rememberCurrentPosition(false, fromBottomRef.current); setJumpResult({ id: message.id }); }}>
                    <span>{label}</span>
                  </button>
                );
              })}
            </nav>
          )}
        </div>
      )}
      {!isEmpty && showMascot ? (
        <div
          className="wb-mascot-dock-bar self-end mr-3 -mb-1"
          data-ol-mascot-dock={mascotCollapsed ? "collapsed" : "open"}
        >
          {mascotCollapsed ? (
            <button
              type="button"
              onClick={() => setMascotCollapsed(false)}
              aria-label="展开小助手吉祥物"
              title="展开小助手吉祥物"
              className="wb-mascot-peek-btn"
            >
              小助手
            </button>
          ) : (
            <button
              type="button"
              onClick={() => setMascotCollapsed(true)}
              aria-label="收起小助手吉祥物"
              title="点击收起小助手"
              className="wb-mascot-dock-btn"
            >
              <PixelMascot variant="docked" />
            </button>
          )}
        </div>
      ) : null}
          <ChatComposer
            draftStore={composerDraftFor(store)}
            modelSlot={modelSlot} execution={execution} onExecution={onExecution}
            layout={isEmpty ? "floating" : "docked"}
            status={snapshot.status}
            voiceStyle={voiceStyle}
            contextUsedTokens={contextUsedTokens}
            contextWindowTokens={contextWindowTokens}
            onSend={handleSend}
            onPickAttachments={onPickAttachments}
            loadAttachmentPaths={loadAttachmentPaths}
            externalAttachmentPaths={externalAttachmentPaths}
            onExternalAttachmentPathsHandled={onExternalAttachmentPathsHandled}
            onStop={onStop}
            onChangeVoiceStyle={onChangeVoiceStyle}
            onCompact={onCompact}
            onRunDemo={demoHandler}
          />
    </section>
  );
}

export function ChatStreamView(props: ChatStreamViewProps) {
  return (
    <ErrorBoundary scope="chat-stream">
      <ChatStreamViewInner {...props} />
    </ErrorBoundary>
  );
}
