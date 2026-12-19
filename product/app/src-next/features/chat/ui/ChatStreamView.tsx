import { useEffect, useRef, useState } from "react";
import type {
  CardRendererContribution,
  ContributionRegistry,
} from "../../../core/registry";
import { ErrorBoundary } from "../../../shared/ErrorBoundary";
import { SolarIcon } from "../../../shared/icons";
import { Badge, cn } from "../../../shared/ui";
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
  /** 显式允许展示演示按钮（仅非桌面端预览显式开启，桌面端默认为 false） */
  showDemoButton?: boolean;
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
  showDemoButton = false,
  className,
}: ChatStreamViewProps) {
  const snapshot = useChatStore(store);
  const scrollRef = useRef<HTMLDivElement | null>(null);
  const [autoFollow, setAutoFollow] = useState(true);
  const isEmpty = snapshot.messages.length === 0;

  const handleScroll = () => {
    const el = scrollRef.current;
    if (!el) return;
    const distanceToBottom = el.scrollHeight - el.scrollTop - el.clientHeight;
    setAutoFollow(distanceToBottom <= 48);
  };

  useEffect(() => {
    if (!autoFollow || isEmpty) return;
    const el = scrollRef.current;
    if (!el) return;
    el.scrollTop = el.scrollHeight;
  }, [autoFollow, isEmpty, snapshot.revision, snapshot.messages.length]);

  const demoHandler = showDemoButton ? onRunDemo : undefined;

  const handleSend = (text: string) => {
    setAutoFollow(true);
    onSend(text);
  };

  return (
    <section
      aria-label="流式对话流"
      className={cn("flex h-full min-h-0 flex-1 flex-col overflow-hidden", className)}
    >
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

      {isEmpty ? (
        <div className="flex min-h-0 flex-1 flex-col items-center justify-center overflow-y-auto px-6 py-8">
          <div className="flex w-full max-w-[740px] flex-col items-center">
            <div className="mb-6 flex items-center justify-center gap-2.5">
              <span
                aria-hidden="true"
                className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-[var(--ol-soft)]/70 text-[var(--ol-muted)]"
              >
                <SolarIcon name="assistant" size={15} />
              </span>
              <h1 className="text-center text-[28px] font-semibold tracking-tight text-[var(--ol-ink)]">
                openlumind，接下来做什么？
              </h1>
            </div>

            <ChatComposer
              layout="floating"
              status={snapshot.status}
              voiceStyle={voiceStyle}
              contextUsedTokens={contextUsedTokens}
              contextWindowTokens={contextWindowTokens}
              onSend={handleSend}
              onStop={onStop}
              onChangeVoiceStyle={onChangeVoiceStyle}
              onCompact={onCompact}
              onRunDemo={demoHandler}
            />

            {demoHandler ? (
              <div className="mt-4 flex flex-wrap items-center justify-center gap-2">
                <button
                  type="button"
                  onClick={demoHandler}
                  className="inline-flex cursor-pointer items-center gap-1.5 rounded-full border border-[var(--ol-line)]/70 bg-transparent px-3 py-1 text-[12px] text-[var(--ol-muted)] transition-colors hover:border-[var(--ol-line)] hover:bg-[var(--ol-soft)]/60 hover:text-[var(--ol-ink)]"
                >
                  <SolarIcon name="beaker" size={13} />
                  <span>一键演示流式 + 工具门禁 + 8 类卡片</span>
                </button>
              </div>
            ) : null}
          </div>
        </div>
      ) : (
        <>
          <div
            ref={scrollRef}
            onScroll={handleScroll}
            className="chat min-w-0 flex-1 overflow-y-auto px-4 py-6"
          >
            <div className="chat-session-container mx-auto flex min-w-0 max-w-[760px] flex-col gap-5">
              {snapshot.messages.map((msg) => (
                <MessageBubble
                  key={msg.id}
                  message={msg}
                  cardRegistry={cardRegistry}
                />
              ))}
            </div>
          </div>

          <ChatComposer
            layout="docked"
            status={snapshot.status}
            voiceStyle={voiceStyle}
            contextUsedTokens={contextUsedTokens}
            contextWindowTokens={contextWindowTokens}
            onSend={handleSend}
            onStop={onStop}
            onChangeVoiceStyle={onChangeVoiceStyle}
            onCompact={onCompact}
            onRunDemo={demoHandler}
          />
        </>
      )}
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
