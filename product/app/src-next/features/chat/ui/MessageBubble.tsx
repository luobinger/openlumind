import { useState } from "react";
import type {
  CardRendererContribution,
  ContributionRegistry,
} from "../../../core/registry";
import { SolarIcon } from "../../../shared/icons";
import { Badge, cn } from "../../../shared/ui";
import type { ChatMessageRecord } from "../engine";
import { MarkdownView } from "../markdown";
import { ToolCallCard } from "./ToolCallCard";

export interface MessageBubbleProps {
  message: ChatMessageRecord;
  cardRegistry?: ContributionRegistry<CardRendererContribution>;
  className?: string;
}

export function MessageBubble({
  message,
  cardRegistry,
  className,
}: MessageBubbleProps) {
  const [thinkingOpen, setThinkingOpen] = useState(false);

  if (message.role === "user") {
    return (
      <article
        data-ol-message-role="user"
        className={cn("msg user flex min-w-0 justify-end", className)}
      >
        <div className="max-w-[82%] min-w-0 rounded-[var(--ol-panel-radius)] border border-[var(--ol-line)] bg-[var(--ol-soft)] px-4 py-2.5 text-[14px] leading-relaxed text-[var(--ol-ink)] shadow-[var(--ol-highlight)]">
          <div className="whitespace-pre-wrap break-words">{message.content}</div>
        </div>
      </article>
    );
  }

  return (
    <article
      data-ol-message-role={message.role}
      className={cn(
        "msg flex min-w-0 flex-col gap-2.5",
        message.role === "assistant" ? "assistant" : "system",
        className,
      )}
    >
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
    </article>
  );
}
