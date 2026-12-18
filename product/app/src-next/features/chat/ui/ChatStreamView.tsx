import { useEffect, useRef, useState } from "react";
import type {
  CardRendererContribution,
  ContributionRegistry,
} from "../../../core/registry";
import { ErrorBoundary } from "../../../shared/ErrorBoundary";
import { SolarIcon } from "../../../shared/icons";
import { Badge, Button, cn } from "../../../shared/ui";
import type { ChatStore } from "../engine";
import type { VoiceStyle } from "../markdown";
import { ChatComposer } from "./ChatComposer";
import { MessageBubble } from "./MessageBubble";
import { useChatStore } from "./useChatStore";

export interface ChatGateBanner {
  readonly status: string;
  readonly reason?: string | null;
  readonly missingChecks?: readonly string[];
}

export interface ChatStreamViewProps {
  store: ChatStore;
  cardRegistry?: ContributionRegistry<CardRendererContribution>;
  voiceStyle: VoiceStyle;
  contextUsedTokens?: number;
  contextWindowTokens?: number;
  gateBanner?: ChatGateBanner | null;
  compactSummary?: string | null;
  onSend: (text: string) => void;
  onStop: () => void;
  onChangeVoiceStyle: (style: VoiceStyle) => void;
  onCompact?: () => void;
  onRunDemo?: () => void;
  className?: string;
}

function ChatStreamViewInner({
  store,
  cardRegistry,
  voiceStyle,
  contextUsedTokens,
  contextWindowTokens,
  gateBanner,
  compactSummary,
  onSend,
  onStop,
  onChangeVoiceStyle,
  onCompact,
  onRunDemo,
  className,
}: ChatStreamViewProps) {
  const snapshot = useChatStore(store);
  const scrollRef = useRef<HTMLDivElement | null>(null);
  const [autoFollow, setAutoFollow] = useState(true);

  const handleScroll = () => {
    const el = scrollRef.current;
    if (!el) return;
    const distanceToBottom = el.scrollHeight - el.scrollTop - el.clientHeight;
    setAutoFollow(distanceToBottom <= 48);
  };

  useEffect(() => {
    if (!autoFollow) return;
    const el = scrollRef.current;
    if (!el) return;
    el.scrollTop = el.scrollHeight;
  }, [autoFollow, snapshot.revision, snapshot.messages.length]);

  return (
    <section
      aria-label="流式对话流"
      className={cn("flex h-full min-h-0 flex-1 flex-col overflow-hidden", className)}
    >
      {gateBanner || compactSummary ? (
        <div className="shrink-0 border-b border-[var(--ol-line)] bg-[var(--ol-rail)]/65 px-4 py-2 text-[12px]">
          <div className="mx-auto flex max-w-[var(--ol-width)] flex-wrap items-center justify-between gap-2">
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

      <div
        ref={scrollRef}
        onScroll={handleScroll}
        className="chat min-w-0 flex-1 overflow-y-auto px-4 py-5"
      >
        <div className="chat-session-container mx-auto flex min-w-0 max-w-[var(--ol-width)] flex-col gap-5">
          {snapshot.messages.length === 0 ? (
            <div className="rounded-[var(--ol-panel-radius)] border border-[var(--ol-line)] bg-[var(--ol-card)] p-5 shadow-[var(--ol-shadow)]">
              <div className="flex items-center gap-2 text-[15px] font-semibold text-[var(--ol-ink)]">
                <SolarIcon name="bot" size={18} className="text-[var(--ol-cool)]" />
                <span>OpenLumind 对话工作台已就绪</span>
              </div>
              <p className="mt-2 text-[13px] leading-relaxed text-[var(--ol-muted)]">
                支持 8787 SSE 流式吐字、五项安全门禁拦截回执、8 类防闪烁信息卡片与快照重放。
              </p>
              {onRunDemo ? (
                <div className="mt-4 flex flex-wrap gap-2">
                  <Button type="button" variant="primary" size="sm" onClick={onRunDemo}>
                    <SolarIcon name="bot" size={14} />
                    <span>一键演示流式 + 工具门禁 + 8 类卡片</span>
                  </Button>
                </div>
              ) : null}
            </div>
          ) : (
            snapshot.messages.map((msg) => (
              <MessageBubble
                key={msg.id}
                message={msg}
                cardRegistry={cardRegistry}
              />
            ))
          )}
        </div>
      </div>

      <ChatComposer
        status={snapshot.status}
        voiceStyle={voiceStyle}
        contextUsedTokens={contextUsedTokens}
        contextWindowTokens={contextWindowTokens}
        onSend={(text) => {
          setAutoFollow(true);
          onSend(text);
        }}
        onStop={onStop}
        onChangeVoiceStyle={onChangeVoiceStyle}
        onCompact={onCompact}
        onRunDemo={onRunDemo}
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
