import { useCallback, useRef, useState, type KeyboardEvent } from "react";
import { SolarIcon } from "../../../shared/icons";
import { Badge, Button, cn } from "../../../shared/ui";
import type { ChatTurnStatus } from "../engine";
import type { VoiceStyle } from "../markdown";

const VOICE_STYLE_OPTIONS: ReadonlyArray<{ id: VoiceStyle; label: string }> = [
  { id: "default", label: "默认" },
  { id: "professional", label: "专业" },
  { id: "natural", label: "自然" },
  { id: "playful", label: "风趣" },
];

export interface ChatComposerProps {
  status: ChatTurnStatus;
  voiceStyle: VoiceStyle;
  contextUsedTokens?: number;
  contextWindowTokens?: number;
  onSend: (text: string) => void;
  onStop: () => void;
  onChangeVoiceStyle: (style: VoiceStyle) => void;
  onCompact?: () => void;
  onRunDemo?: () => void;
  className?: string;
}

export function ChatComposer({
  status,
  voiceStyle,
  contextUsedTokens = 0,
  contextWindowTokens = 128_000,
  onSend,
  onStop,
  onChangeVoiceStyle,
  onCompact,
  onRunDemo,
  className,
}: ChatComposerProps) {
  const [draft, setDraft] = useState("");
  const textareaRef = useRef<HTMLTextAreaElement | null>(null);
  const isStreaming = status === "streaming" || status === "tool_running";
  const isCompacting = status === "compacting";

  const resizeTextarea = useCallback(() => {
    const el = textareaRef.current;
    if (!el) return;
    el.style.height = "auto";
    el.style.height = `${Math.min(el.scrollHeight, 180)}px`;
  }, []);

  const submitDraft = useCallback(() => {
    const trimmed = draft.trim();
    if (!trimmed || isStreaming) return;
    setDraft("");
    if (textareaRef.current) {
      textareaRef.current.style.height = "auto";
    }
    onSend(trimmed);
  }, [draft, isStreaming, onSend]);

  const handleKeyDown = (event: KeyboardEvent<HTMLTextAreaElement>) => {
    if (event.nativeEvent.isComposing) return;
    if (event.key === "Enter" && !event.shiftKey) {
      event.preventDefault();
      submitDraft();
    }
  };

  const ratio = contextWindowTokens > 0
    ? Math.min(100, Math.round((contextUsedTokens / contextWindowTokens) * 100))
    : 0;

  return (
    <div
      className={cn(
        "shrink-0 border-t border-[var(--ol-line)] bg-[var(--ol-paper)]/95 px-4 py-3",
        className,
      )}
    >
      <div className="mx-auto flex max-w-[var(--ol-width)] flex-col gap-2">
        <div className="flex flex-wrap items-center justify-between gap-2 text-[11.5px] text-[var(--ol-muted)]">
          <div className="flex flex-wrap items-center gap-1">
            <span className="mr-1 text-[11px] font-medium">语气</span>
            {VOICE_STYLE_OPTIONS.map((opt) => (
              <button
                key={opt.id}
                type="button"
                onClick={() => onChangeVoiceStyle(opt.id)}
                className={cn(
                  "cursor-pointer rounded-full px-2 py-0.5 text-[11px] transition-colors",
                  voiceStyle === opt.id
                    ? "bg-[var(--accent-soft)] font-semibold text-[var(--ol-cool)]"
                    : "hover:bg-[var(--ol-soft)] hover:text-[var(--ol-ink)]",
                )}
              >
                {opt.label}
              </button>
            ))}
          </div>

          <div className="flex items-center gap-2">
            {onRunDemo ? (
              <Button
                type="button"
                variant="secondary"
                size="sm"
                disabled={isStreaming}
                onClick={onRunDemo}
                className="h-6 px-2 text-[11px]"
              >
                <SolarIcon name="bot" size={12} />
                <span>演示流式 + 工具 + 8 类卡片</span>
              </Button>
            ) : null}

            <Badge variant="default" title="当前上下文窗口占用">
              {Math.round(contextUsedTokens / 1000)}k / {Math.round(contextWindowTokens / 1000)}k ({ratio}%)
            </Badge>

            {onCompact ? (
              <Button
                type="button"
                variant="ghost"
                size="sm"
                disabled={isStreaming || isCompacting}
                onClick={onCompact}
                className="h-6 px-2 text-[11px]"
              >
                {isCompacting ? "压缩中…" : "轻量压缩"}
              </Button>
            ) : null}
          </div>
        </div>

        <div className="flex items-end gap-2 rounded-[var(--ol-panel-radius)] border border-[var(--ol-line)] bg-[var(--ol-card)] p-2 shadow-[var(--ol-highlight)] focus-within:border-[var(--accent)]">
          <textarea
            ref={textareaRef}
            rows={1}
            value={draft}
            onChange={(e) => {
              setDraft(e.target.value);
              resizeTextarea();
            }}
            onKeyDown={handleKeyDown}
            placeholder="输入指令或问题（Enter 发送，Shift+Enter 换行）…"
            aria-label="对话输入框"
            className="max-h-[180px] min-h-[24px] flex-1 resize-none bg-transparent px-1.5 py-1 text-[13.5px] leading-relaxed text-[var(--ol-ink)] outline-none placeholder:text-[var(--ol-muted)]"
          />

          {isStreaming ? (
            <Button
              type="button"
              variant="danger"
              size="sm"
              onClick={onStop}
              className="shrink-0 bg-[var(--stop-red)] text-[var(--ol-danger-on)]"
            >
              <SolarIcon name="shield" size={14} />
              <span>停止生成</span>
            </Button>
          ) : (
            <Button
              type="button"
              variant="primary"
              size="sm"
              disabled={!draft.trim() || isCompacting}
              onClick={submitDraft}
              className="shrink-0"
            >
              <SolarIcon name="send" size={14} />
              <span>发送</span>
            </Button>
          )}
        </div>
      </div>
    </div>
  );
}
