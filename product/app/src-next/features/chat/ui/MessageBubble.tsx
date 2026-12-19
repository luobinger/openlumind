import { useState, type KeyboardEvent } from "react";
import { Check, Copy, Pencil, RotateCcw, X } from "lucide-react";
import type {
  CardRendererContribution,
  ContributionRegistry,
} from "../../../core/registry";
import { SolarIcon } from "../../../shared/icons";
import { Badge, cn } from "../../../shared/ui";
import type { ChatMessageRecord } from "../engine";
import { MarkdownView } from "../markdown";
import { formatAttachmentSize } from "./attachments";
import { ToolCallCard } from "./ToolCallCard";

export interface MessageBubbleProps {
  message: ChatMessageRecord;
  cardRegistry?: ContributionRegistry<CardRendererContribution>;
  onEditAndResend?: (messageId: string, newText: string) => void;
  onRegenerate?: (assistantMessageId: string) => void;
  actionsDisabled?: boolean;
  /** 检索跳转命中的临时高亮状态 */
  highlighted?: boolean;
  hitSnippet?: string;
  className?: string;
}

export function MessageBubble({
  message,
  cardRegistry,
  onEditAndResend,
  onRegenerate,
  actionsDisabled = false,
  highlighted = false,
  hitSnippet,
  className,
}: MessageBubbleProps) {
  const [thinkingOpen, setThinkingOpen] = useState(false);
  const [copied, setCopied] = useState(false);
  const [editing, setEditing] = useState(false);
  const [editDraft, setEditDraft] = useState(message.content);
  const [previewImage, setPreviewImage] = useState<{ url: string; name: string } | null>(null);

  const handleCopy = async () => {
    try {
      if (typeof navigator !== "undefined" && navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(message.content);
      }
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1500);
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
    if (event.nativeEvent.isComposing) return;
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
        <div className="max-w-[82%] min-w-0 rounded-[var(--ol-panel-radius)] border border-[var(--ol-line)] bg-[var(--ol-soft)] px-4 py-2.5 text-[14px] leading-relaxed text-[var(--ol-ink)] shadow-[var(--ol-highlight)]">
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
                aria-label="编辑用户消息"
                value={editDraft}
                onChange={(e) => setEditDraft(e.target.value)}
                onKeyDown={handleEditKeyDown}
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
        "msg group flex min-w-0 flex-col gap-2.5 rounded-[var(--ol-panel-radius)] transition-colors duration-300",
        message.role === "assistant" ? "assistant" : "system",
        highlighted && "bg-[var(--ol-selected)]/45 ring-1 ring-[var(--accent-solid)]",
        className,
      )}
    >
      {hit}
      <div className="flex items-center gap-2 text-[12px] text-[var(--ol-muted)]">
        <SolarIcon name="bot" size={14} className="text-[var(--ol-cool)]" />
        <span className="font-medium text-[var(--ol-ink)]">
          {message.role === "system" ? "系统" : "OpenLumind"}
        </span>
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
        />
      ) : !message.settled ? (
        <div className="flex items-center gap-2 py-1 text-[13px] text-[var(--ol-muted)]">
          <span className="h-2 w-2 animate-ping rounded-full bg-[var(--accent)]" />
          <span>等待模型响应…</span>
        </div>
      ) : null}

      {message.error ? (
        <div className="rounded-[var(--ol-radius)] border border-[var(--ol-danger-border)] bg-[var(--ol-danger-bg)] px-3 py-2 text-[12.5px] text-[var(--ol-danger)]">
          {message.error}
        </div>
      ) : null}

      {message.settled && message.role === "assistant" ? (
        <div className="flex items-center gap-1 opacity-0 transition-opacity focus-within:opacity-100 group-hover:opacity-100">
          {onRegenerate ? (
            <button
              type="button"
              disabled={actionsDisabled}
              onClick={() => onRegenerate(message.id)}
              aria-label="重新生成"
              title="重新生成"
              className="inline-flex h-6 cursor-pointer items-center gap-1 rounded-[6px] px-1.5 text-[11px] text-[var(--ol-muted)] transition-colors hover:bg-[var(--ol-soft)] hover:text-[var(--ol-ink)] disabled:cursor-not-allowed disabled:opacity-40"
            >
              <RotateCcw className="h-3 w-3" />
              <span>重新生成</span>
            </button>
          ) : null}
          {message.content ? (
            <button
              type="button"
              onClick={() => void handleCopy()}
              aria-label="复制回复"
              title="复制回复"
              className="inline-flex h-6 cursor-pointer items-center gap-1 rounded-[6px] px-1.5 text-[11px] text-[var(--ol-muted)] transition-colors hover:bg-[var(--ol-soft)] hover:text-[var(--ol-ink)]"
            >
              {copied ? <Check className="h-3 w-3" /> : <Copy className="h-3 w-3" />}
              <span>{copied ? "已复制" : "复制"}</span>
            </button>
          ) : null}
        </div>
      ) : null}
    </article>
  );
}
