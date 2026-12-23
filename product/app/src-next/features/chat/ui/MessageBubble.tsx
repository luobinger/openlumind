import {
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type CSSProperties,
  type KeyboardEvent,
} from "react";
import {
  ArrowUpDown,
  Check,
  Clock,
  Copy,
  MoreHorizontal,
  Pencil,
  RotateCcw,
  ThumbsDown,
  ThumbsUp,
  X,
} from "lucide-react";
import type {
  CardRendererContribution,
  ContributionRegistry,
} from "../../../core/registry";
import { SolarIcon } from "../../../shared/icons";
import { copyTextToClipboard } from "../../../shared/clipboard";
import { isImeComposing } from "../../../shared/keyboard";
import { Badge, cn } from "../../../shared/ui";
import type { ChatMessageRecord } from "../engine";
import { MarkdownView } from "../markdown";
import { buildAssistantMetaSummary } from "./assistantMeta";
import { formatAttachmentSize } from "./attachments";
import { ToolCallCard } from "./ToolCallCard";

export interface MessageBubbleProps {
  message: ChatMessageRecord;
  cardRegistry?: ContributionRegistry<CardRendererContribution>;
  onEditAndResend?: (messageId: string, newText: string) => void;
  onRegenerate?: (assistantMessageId: string) => void | Promise<void>;
  /** 可选赞踩反馈状态（受控覆盖） */
  feedback?: "up" | "down" | null;
  /** 可选赞踩反馈回调 */
  onFeedback?: (messageId: string, feedback: "up" | "down") => void;
  actionsDisabled?: boolean;
  /** 检索跳转命中的临时高亮状态 */
  highlighted?: boolean;
  hitSnippet?: string;
  showSendTime?: boolean;
  className?: string;
}

export function MessageBubble({
  message,
  cardRegistry,
  onEditAndResend,
  onRegenerate,
  feedback,
  onFeedback,
  actionsDisabled = false,
  highlighted = false,
  hitSnippet,
  showSendTime,
  className,
}: MessageBubbleProps) {
  const [thinkingOpen, setThinkingOpen] = useState(false);
  const [copied, setCopied] = useState(false);
  const [editing, setEditing] = useState(false);
  const [editDraft, setEditDraft] = useState(message.content);
  const [retrying, setRetrying] = useState(false);
  const [retryError, setRetryError] = useState<string | null>(null);
  const [previewImage, setPreviewImage] = useState<{ url: string; name: string } | null>(null);
  const [localFeedback, setLocalFeedback] = useState<"up" | "down" | null>(
    message.feedback ?? null,
  );
  const [moreMenuOpen, setMoreMenuOpen] = useState(false);
  const [moreMenuPosition, setMoreMenuPosition] = useState<{
    top: number;
    left: number;
  } | null>(null);
  const moreMenuRef = useRef<HTMLDivElement | null>(null);
  const moreButtonRef = useRef<HTMLButtonElement | null>(null);
  const editComposingRef = useRef(false);

  const activeFeedback = feedback !== undefined ? feedback : localFeedback;

  useEffect(() => {
    if (!moreMenuOpen) return;
    const onPointerDown = (event: MouseEvent) => {
      // 触发按钮自己负责切换开关；排除它，避免按下时先关闭又被 click 重新打开。
      if (
        !moreMenuRef.current?.contains(event.target as Node) &&
        !moreButtonRef.current?.contains(event.target as Node)
      ) {
        setMoreMenuOpen(false);
      }
    };
    const onKeyDown = (event: globalThis.KeyboardEvent) => {
      if (event.key === "Escape" && !isImeComposing(event)) {
        event.preventDefault();
        setMoreMenuOpen(false);
        moreButtonRef.current?.focus({ preventScroll: true });
      }
    };
    document.addEventListener("mousedown", onPointerDown);
    document.addEventListener("keydown", onKeyDown);
    const frame = requestAnimationFrame(() => {
      moreMenuRef.current
        ?.querySelector<HTMLButtonElement>('[role="menuitem"]:not(:disabled)')
        ?.focus({ preventScroll: true });
    });
    return () => {
      cancelAnimationFrame(frame);
      document.removeEventListener("mousedown", onPointerDown);
      document.removeEventListener("keydown", onKeyDown);
    };
  }, [moreMenuOpen]);

  useLayoutEffect(() => {
    if (!moreMenuOpen) {
      setMoreMenuPosition(null);
      return;
    }
    const updatePosition = () => {
      const button = moreButtonRef.current;
      const menu = moreMenuRef.current;
      if (!button || !menu) {
        return;
      }
      const buttonRect = button.getBoundingClientRect();
      const menuWidth = menu.offsetWidth || 190;
      const menuHeight = menu.offsetHeight || 0;
      const left = Math.max(
        8,
        Math.min(buttonRect.right - menuWidth, window.innerWidth - menuWidth - 8),
      );
      const below = buttonRect.bottom + 6;
      const above = buttonRect.top - menuHeight - 6;
      setMoreMenuPosition({
        top: Math.round(below + menuHeight <= window.innerHeight - 8 ? below : Math.max(8, above)),
        left: Math.round(left),
      });
    };
    updatePosition();
    window.addEventListener("resize", updatePosition);
    return () => window.removeEventListener("resize", updatePosition);
  }, [moreMenuOpen]);

  const handleMoreMenuKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    const menu = moreMenuRef.current?.querySelector<HTMLElement>(".ol-msg-more-menu");
    if (!menu) {
      return;
    }
    const items = Array.from(
      menu.querySelectorAll<HTMLButtonElement>('button[role="menuitem"]:not(:disabled)'),
    );
    if (items.length === 0) {
      return;
    }
    const current = items.indexOf(document.activeElement as HTMLButtonElement);
    let nextIndex: number | null = null;
    if (event.key === "ArrowDown") {
      nextIndex = current < 0 ? 0 : (current + 1) % items.length;
    } else if (event.key === "ArrowUp") {
      nextIndex = current < 0 ? items.length - 1 : (current - 1 + items.length) % items.length;
    } else if (event.key === "Home") {
      nextIndex = 0;
    } else if (event.key === "End") {
      nextIndex = items.length - 1;
    }
    if (nextIndex !== null) {
      event.preventDefault();
      items[nextIndex]?.focus({ preventScroll: true });
    }
  };

  const closeMoreMenu = (restoreFocus = false) => {
    setMoreMenuOpen(false);
    if (restoreFocus) {
      moreButtonRef.current?.focus({ preventScroll: true });
    }
  };

  const handleFeedback = (value: "up" | "down") => {
    setLocalFeedback(value);
    onFeedback?.(message.id, value);
  };

  const handleRetry = async () => {
    if (!onRegenerate || retrying || actionsDisabled) return;
    setRetrying(true);
    setRetryError(null);
    try {
      await onRegenerate(message.id);
    } catch (error) {
      const detail =
        error instanceof Error && error.message.trim()
          ? error.message.trim()
          : String(error ?? "").trim();
      setRetryError(detail || "重试失败，请稍后再试。");
    } finally {
      setRetrying(false);
    }
  };

  const metaSummary =
    message.settled && message.role === "assistant"
      ? buildAssistantMetaSummary({
          elapsedMs: message.elapsedMs,
          inputTokens: message.inputTokens,
          outputTokens: message.outputTokens,
        })
      : null;

  const handleCopy = async () => {
    try {
      const ok = await copyTextToClipboard(message.content);
      if (ok) {
        setCopied(true);
        window.setTimeout(() => setCopied(false), 1500);
      }
    } catch {
      // 忽略无剪贴板权限时的静默失败
    }
  };

  const commitEdit = () => {
    const trimmed = editDraft.trim();
    if (!trimmed && !(message.attachments && message.attachments.length > 0)) return;
    setEditing(false);
    onEditAndResend?.(message.id, trimmed);
  };

  const handleEditKeyDown = (event: KeyboardEvent<HTMLTextAreaElement>) => {
    if (editComposingRef.current || isImeComposing(event)) return;
    if (event.key === "Escape") {
      setEditing(false);
      setEditDraft(message.content);
      return;
    }
    if (event.key === "Enter" && (event.metaKey || event.ctrlKey)) {
      event.preventDefault();
      commitEdit();
    }
  };

  // 用纯文本显示检索片段，避免直接操作 Markdown/卡片内部由 React 管理的 DOM。
  const hit = highlighted && hitSnippet ? (
    <mark data-ol-hit className="max-w-full break-words rounded-[6px] bg-[var(--ol-selected)] px-2 py-1 text-xs text-[var(--ol-ink)]">
      {hitSnippet}
    </mark>
  ) : null;

  if (message.role === "user") {
    const attachments = message.attachments ?? [];
    const sent = showSendTime && typeof message.sentAt === "number" && message.sentAt > 0 && message.sentAt <= 8.64e15
      ? new Date(message.sentAt) : null;
    const imageAttachments = attachments.filter((att) => att.kind === "image" && att.dataUrl);
    const fileAttachments = attachments.filter((att) => att.kind !== "image" || !att.dataUrl);

    return (
      <article
        data-ol-message-role="user"
        data-ol-message-id={message.id}
        data-ol-message-highlighted={highlighted ? "true" : undefined}
        className={cn(
          "msg user group flex min-w-0 flex-col items-end gap-1 rounded-[var(--ol-panel-radius)] transition-colors duration-300",
          highlighted && "bg-[var(--ol-selected)]/45 ring-1 ring-[var(--accent-solid)]",
          className,
        )}
      >
        {hit}
        <div
          className={cn(
            "msg__body max-w-[88%] min-w-0",
            editing &&
              "msg__body--editing rounded-[var(--ol-panel-radius)] border border-[var(--ol-line)] bg-[var(--ol-soft)] px-4 py-2.5 shadow-[var(--ol-highlight)]",
          )}
        >
          {imageAttachments.length > 0 ? (
            <div className="mb-2 flex flex-wrap gap-2" aria-label="图片附件">
              {imageAttachments.map((att) => (
                <button
                  key={att.id}
                  type="button"
                  onClick={() => setPreviewImage({ url: att.dataUrl!, name: att.name })}
                  title={`预览 ${att.name}`}
                  className="overflow-hidden rounded-[8px] border border-[var(--ol-line)] bg-[var(--ol-card)] p-0 transition-opacity hover:opacity-90"
                >
                  <img
                    src={att.dataUrl}
                    alt={att.name}
                    className="max-h-40 max-w-[220px] object-cover"
                  />
                </button>
              ))}
            </div>
          ) : null}

          {fileAttachments.length > 0 ? (
            <div className="mb-2 flex flex-wrap gap-1.5" aria-label="文件附件">
              {fileAttachments.map((att) => (
                <span
                  key={att.id}
                  data-ol-message-file-chip={att.name}
                  className="inline-flex max-w-[260px] items-center gap-1.5 rounded-[8px] border border-[var(--ol-line)] bg-[var(--ol-card)] px-2.5 py-1 text-[11.5px] text-[var(--ol-text)]"
                >
                  <SolarIcon name="files" size={12} className="shrink-0 text-[var(--ol-muted)]" />
                  <span className="truncate font-medium" title={att.name}>
                    {att.name}
                  </span>
                  <span className="shrink-0 text-[10.5px] text-[var(--ol-muted)]">
                    {formatAttachmentSize(att.sizeBytes)}
                  </span>
                </span>
              ))}
            </div>
          ) : null}

          {editing ? (
            <div className="flex min-w-[240px] flex-col gap-2">
              <textarea
                autoCorrect="off"
                spellCheck={false}
                aria-label="编辑用户消息"
                value={editDraft}
                onChange={(e) => setEditDraft(e.target.value)}
                onKeyDown={handleEditKeyDown}
                onCompositionStart={() => { editComposingRef.current = true; }}
                onCompositionEnd={() => { editComposingRef.current = false; }}
                rows={3}
                autoFocus
                className="w-full resize-y rounded-[8px] border border-[var(--ol-line)] bg-[var(--ol-card)] px-2.5 py-1.5 text-[13.5px] leading-relaxed text-[var(--ol-ink)] outline-none focus:border-[var(--accent)]"
              />
              <div className="flex items-center justify-end gap-1.5 text-[11.5px]">
                <button
                  type="button"
                  onClick={() => {
                    setEditing(false);
                    setEditDraft(message.content);
                  }}
                  className="cursor-pointer rounded-[6px] border border-[var(--ol-line)] bg-[var(--ol-card)] px-2.5 py-1 text-[var(--ol-muted)] transition-colors hover:bg-[var(--ol-rail)] hover:text-[var(--ol-ink)]"
                >
                  取消
                </button>
                <button
                  type="button"
                  disabled={actionsDisabled}
                  onClick={commitEdit}
                  className="cursor-pointer rounded-[6px] bg-[var(--ol-ink)] px-2.5 py-1 font-medium text-[var(--ol-card)] transition-opacity hover:opacity-90 disabled:cursor-not-allowed disabled:opacity-45"
                >
                  编辑并重发
                </button>
              </div>
            </div>
          ) : message.content ? (
            <div className="whitespace-pre-wrap break-words">{message.content}</div>
          ) : null}
        </div>

        {sent && !editing && (
          <time dateTime={sent.toISOString()} title={sent.toLocaleString()} className="pr-1 text-[11px] text-[var(--ol-muted)]">
            {sent.toLocaleTimeString(undefined, { hour: "2-digit", minute: "2-digit", hour12: false })}
          </time>
        )}
        {!editing ? (
          <div className="flex items-center gap-1 pr-1 opacity-0 transition-opacity focus-within:opacity-100 group-hover:opacity-100">
            {onEditAndResend ? (
              <button
                type="button"
                disabled={actionsDisabled}
                onClick={() => {
                  setEditDraft(message.content);
                  setEditing(true);
                }}
                aria-label="编辑并重发"
                title="编辑并重发"
                className="inline-flex h-6 cursor-pointer items-center gap-1 rounded-[6px] px-1.5 text-[11px] text-[var(--ol-muted)] transition-colors hover:bg-[var(--ol-soft)] hover:text-[var(--ol-ink)] disabled:cursor-not-allowed disabled:opacity-40"
              >
                <Pencil className="h-3 w-3" />
                <span>编辑</span>
              </button>
            ) : null}
            <button
              type="button"
              onClick={() => void handleCopy()}
              aria-label="复制消息"
              title="复制消息"
              className="inline-flex h-6 cursor-pointer items-center gap-1 rounded-[6px] px-1.5 text-[11px] text-[var(--ol-muted)] transition-colors hover:bg-[var(--ol-soft)] hover:text-[var(--ol-ink)]"
            >
              {copied ? <Check className="h-3 w-3" /> : <Copy className="h-3 w-3" />}
              <span>{copied ? "已复制" : "复制"}</span>
            </button>
          </div>
        ) : null}

        {previewImage ? (
          <div
            role="dialog"
            aria-modal="true"
            aria-label={`预览图片 ${previewImage.name}`}
            onClick={() => setPreviewImage(null)}
            className="fixed inset-0 z-50 flex items-center justify-center bg-[var(--ol-ink)]/55 p-6"
          >
            <div
              onClick={(e) => e.stopPropagation()}
              className="relative max-h-[88vh] max-w-[88vw] overflow-hidden rounded-[12px] border border-[var(--ol-line)] bg-[var(--ol-card)] p-2 shadow-[var(--ol-float)]"
            >
              <button
                type="button"
                onClick={() => setPreviewImage(null)}
                aria-label="关闭预览"
                className="absolute top-3 right-3 flex h-7 w-7 cursor-pointer items-center justify-center rounded-full border border-[var(--ol-line)] bg-[var(--ol-card)] text-[var(--ol-ink)] hover:bg-[var(--ol-soft)]"
              >
                <X className="h-4 w-4" />
              </button>
              <img
                src={previewImage.url}
                alt={previewImage.name}
                className="max-h-[82vh] max-w-[84vw] rounded-[8px] object-contain"
              />
            </div>
          </div>
        ) : null}
      </article>
    );
  }

  return (
    <article
      data-ol-message-role={message.role}
      data-ol-message-id={message.id}
      data-ol-message-highlighted={highlighted ? "true" : undefined}
      className={cn(
        "msg group flex min-w-0 rounded-[var(--ol-panel-radius)] transition-colors duration-300",
        message.role === "assistant" ? "assistant" : "system",
        highlighted && "bg-[var(--ol-selected)]/45 ring-1 ring-[var(--accent-solid)]",
        className,
      )}
    >
      {hit}
      {message.role === "assistant" ? (
        <div className="msg__avatar" aria-hidden="true">
          <SolarIcon name="bot" size={15} />
        </div>
      ) : null}
      <div className="msg__main">
        <div className="msg__who">
          <span>{message.role === "system" ? "系统" : "OpenLumind"}</span>
          {!message.settled ? (
            <span
              aria-label="正在流式输出"
              className="inline-flex items-center gap-1.5 text-[11.5px] text-[var(--ol-cool)]"
            >
              <span className="h-2 w-2 animate-pulse rounded-full bg-[var(--accent)]" />
              <span>生成中</span>
            </span>
          ) : null}
        </div>

      {message.thinking ? (
        <div className="rounded-[var(--ol-radius)] border border-[var(--ol-line)] bg-[var(--ol-rail)]/55 px-3 py-2">
          <button
            type="button"
            onClick={() => setThinkingOpen((prev) => !prev)}
            className="flex w-full cursor-pointer items-center justify-between text-left text-[12px] font-medium text-[var(--ol-muted)] hover:text-[var(--ol-ink)]"
          >
            <span className="flex items-center gap-1.5">
              <SolarIcon name="brain" size={13} />
              <span>思考过程</span>
            </span>
            <Badge variant="default">{thinkingOpen ? "收起" : "展开"}</Badge>
          </button>
          {thinkingOpen ? (
            <pre className="mt-2 max-h-48 overflow-auto whitespace-pre-wrap font-[var(--ol-mono)] text-[11.5px] leading-relaxed text-[var(--ol-muted)]">
              {message.thinking}
            </pre>
          ) : null}
        </div>
      ) : null}

      {message.toolCalls.length > 0 ? (
        <div className="flex flex-col gap-2">
          {message.toolCalls.map((tc) => (
            <ToolCallCard key={tc.id} toolCall={tc} />
          ))}
        </div>
      ) : null}

      {message.content ? (
        <MarkdownView
          content={message.content}
          isStreaming={!message.settled}
          cardRegistry={cardRegistry}
          foldScopeKey={message.id}
        />
      ) : !message.settled ? (
        <div className="flex items-center gap-2 py-1 text-[13px] text-[var(--ol-muted)]">
          <span className="h-2 w-2 animate-ping rounded-full bg-[var(--accent)]" />
          <span>等待模型响应…</span>
        </div>
      ) : null}

      {message.error ? (
        <div
          role="alert"
          className="flex items-start justify-between gap-3 rounded-[var(--ol-radius)] border border-[var(--ol-danger-border)] bg-[var(--ol-danger-bg)] px-3 py-2 text-[12.5px] text-[var(--ol-danger)]"
        >
          <span className="min-w-0 flex-1 whitespace-pre-wrap break-words">
            {message.error}
          </span>
          {onRegenerate ? (
            <button
              type="button"
              data-testid={`message-retry-${message.id}`}
              aria-label="重试生成回复"
              disabled={actionsDisabled || retrying}
              onClick={() => void handleRetry()}
              className="shrink-0 cursor-pointer rounded-[6px] border border-current px-2 py-0.5 text-[11.5px] font-medium transition-opacity hover:opacity-80 disabled:cursor-wait disabled:opacity-45"
            >
              {retrying ? "重试中…" : "重试"}
            </button>
          ) : null}
        </div>
      ) : null}
      {retryError ? (
        <div
          role="alert"
          className="rounded-[var(--ol-radius)] border border-[var(--ol-danger-border)] bg-[var(--ol-danger-bg)] px-3 py-2 text-[12px] text-[var(--ol-danger)]"
        >
          {retryError}
        </div>
      ) : null}

      {message.settled && message.role === "assistant" ? (
        <div className="flex flex-col gap-0.5">
          {metaSummary ? (
            <div className="ol-msg-meta" data-ol-message-meta={message.id}>
              {metaSummary.elapsedLabel ? (
                <span className="ol-msg-meta-item" title="生成耗时">
                  <Clock className="h-3 w-3 shrink-0" />
                  <span>{metaSummary.elapsedLabel}</span>
                </span>
              ) : null}
              {metaSummary.tokensLabel ? (
                <span className="ol-msg-meta-item" title="输入 / 输出 Token">
                  <ArrowUpDown className="h-3 w-3 shrink-0" />
                  <span>{metaSummary.tokensLabel}</span>
                </span>
              ) : null}
            </div>
          ) : null}

          <div className="ol-msg-actions" data-ol-message-actions={message.id}>
            <div className="ol-msg-actions-group">
              <button
                type="button"
                data-feedback="up"
                aria-label="有帮助"
                title="有帮助"
                aria-pressed={activeFeedback === "up"}
                onClick={() => handleFeedback("up")}
                className="ol-msg-action-btn ol-msg-feedback-btn"
              >
                <ThumbsUp className="h-3.5 w-3.5" />
              </button>
              <button
                type="button"
                data-feedback="down"
                aria-label="没帮助"
                title="没帮助"
                aria-pressed={activeFeedback === "down"}
                onClick={() => handleFeedback("down")}
                className="ol-msg-action-btn ol-msg-feedback-btn"
              >
                <ThumbsDown className="h-3.5 w-3.5" />
              </button>
            </div>

            <div className="ol-msg-actions-group">
              {message.content ? (
                <button
                  type="button"
                  onClick={() => void handleCopy()}
                  aria-label={copied ? "已复制" : "复制回复"}
                  title={copied ? "已复制" : "复制回复"}
                  className="ol-msg-action-btn"
                >
                  {copied ? <Check className="h-3.5 w-3.5" /> : <Copy className="h-3.5 w-3.5" />}
                </button>
              ) : null}
              <div ref={moreMenuRef} className="ol-msg-more-wrap">
                <button
                  ref={moreButtonRef}
                  type="button"
                  aria-label="更多"
                  title="更多"
                  aria-expanded={moreMenuOpen}
                  aria-haspopup="menu"
                  aria-controls={`msg-more-${message.id}`}
                  onClick={() => setMoreMenuOpen((prev) => !prev)}
                  className="ol-msg-action-btn"
                >
                  <MoreHorizontal className="h-3.5 w-3.5" />
                </button>
                {moreMenuOpen ? (
                  <div
                    id={`msg-more-${message.id}`}
                    role="menu"
                    aria-label="消息操作"
                    className="ol-msg-more-menu"
                    style={{
                      top: moreMenuPosition?.top ?? 0,
                      left: moreMenuPosition?.left ?? 0,
                      visibility: moreMenuPosition ? "visible" : "hidden",
                    } as CSSProperties}
                    onKeyDown={handleMoreMenuKeyDown}
                  >
                    {onRegenerate ? (
                      <button
                        type="button"
                        role="menuitem"
                        disabled={actionsDisabled || retrying}
                        onClick={() => {
                          closeMoreMenu(true);
                          void handleRetry();
                        }}
                      >
                        <RotateCcw className="h-3.5 w-3.5" />
                        <span>重新生成</span>
                      </button>
                    ) : null}
                    {message.content ? (
                      <button
                        type="button"
                        role="menuitem"
                        onClick={() => {
                          closeMoreMenu(true);
                          void handleCopy();
                        }}
                      >
                        {copied ? (
                          <Check className="h-3.5 w-3.5" />
                        ) : (
                          <Copy className="h-3.5 w-3.5" />
                        )}
                        <span>{copied ? "已复制" : "复制全文"}</span>
                      </button>
                    ) : null}
                  </div>
                ) : null}
              </div>
            </div>
          </div>
        </div>
      ) : null}
      </div>
    </article>
  );
}
