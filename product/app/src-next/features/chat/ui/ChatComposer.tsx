import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type KeyboardEvent,
} from "react";
import { SolarIcon } from "../../../shared/icons";
import { cn } from "../../../shared/ui";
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
  /** `floating` 用于空态居中直摆；`docked` 用于消息流底部居中锚定 */
  layout?: "floating" | "docked";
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
  layout = "docked",
  className,
}: ChatComposerProps) {
  const [draft, setDraft] = useState("");
  const [menuOpen, setMenuOpen] = useState(false);
  const textareaRef = useRef<HTMLTextAreaElement | null>(null);
  const menuRef = useRef<HTMLDivElement | null>(null);

  const isStreaming = status === "streaming" || status === "tool_running";
  const isCompacting = status === "compacting";
  const hasDraft = draft.trim().length > 0;

  const resizeTextarea = useCallback(() => {
    const el = textareaRef.current;
    if (!el) return;
    el.style.height = "auto";
    el.style.height = `${Math.min(el.scrollHeight, 180)}px`;
  }, []);

  const submitDraft = useCallback(() => {
    const trimmed = draft.trim();
    if (!trimmed || isStreaming || isCompacting) return;
    setDraft("");
    if (textareaRef.current) {
      textareaRef.current.style.height = "auto";
    }
    onSend(trimmed);
  }, [draft, isCompacting, isStreaming, onSend]);

  const handleKeyDown = (event: KeyboardEvent<HTMLTextAreaElement>) => {
    if (event.nativeEvent.isComposing) return;
    if (event.key === "Enter" && !event.shiftKey) {
      event.preventDefault();
      submitDraft();
    }
  };

  useEffect(() => {
    if (!menuOpen) return;
    const handlePointerDown = (event: MouseEvent) => {
      if (!menuRef.current?.contains(event.target as Node)) {
        setMenuOpen(false);
      }
    };
    const handleEscape = (event: globalThis.KeyboardEvent) => {
      if (event.key === "Escape") setMenuOpen(false);
    };
    document.addEventListener("mousedown", handlePointerDown);
    document.addEventListener("keydown", handleEscape);
    return () => {
      document.removeEventListener("mousedown", handlePointerDown);
      document.removeEventListener("keydown", handleEscape);
    };
  }, [menuOpen]);

  const usedK = Math.round(contextUsedTokens / 1000);
  const totalK = Math.round(contextWindowTokens / 1000);
  const ratio = contextWindowTokens > 0
    ? Math.min(100, Math.round((contextUsedTokens / contextWindowTokens) * 100))
    : 0;
  const currentVoiceLabel =
    VOICE_STYLE_OPTIONS.find((opt) => opt.id === voiceStyle)?.label ?? "默认";

  const card = (
    <div
      className={cn(
        "relative flex w-full flex-col rounded-[18px] border border-[var(--ol-line)] bg-[var(--ol-card)] px-4 py-3 shadow-[var(--ol-float)] transition-colors focus-within:border-[var(--accent)]/60",
        layout === "floating" ? className : undefined,
      )}
    >
      <textarea
        ref={textareaRef}
        rows={1}
        value={draft}
        onChange={(e) => {
          setDraft(e.target.value);
          resizeTextarea();
        }}
        onKeyDown={handleKeyDown}
        placeholder="请输入消息…"
        aria-label="对话输入框"
        className="max-h-[180px] min-h-[26px] w-full resize-none border-0 bg-transparent p-0 text-[14px] leading-relaxed text-[var(--ol-ink)] outline-none placeholder:text-[var(--ol-muted)]/75"
      />

      <div className="mt-2.5 flex items-center justify-between gap-2">
        <div className="flex items-center gap-1 text-[12px] text-[var(--ol-muted)]">
          <div ref={menuRef} className="relative">
            <button
              type="button"
              onClick={() => setMenuOpen((prev) => !prev)}
              aria-label="更多操作"
              aria-expanded={menuOpen}
              title="更多操作"
              className="flex h-7 w-7 cursor-pointer items-center justify-center rounded-full text-[16px] leading-none text-[var(--ol-muted)] transition-colors hover:bg-[var(--ol-soft)] hover:text-[var(--ol-ink)]"
            >
              <span aria-hidden="true">+</span>
            </button>

            {menuOpen ? (
              <div
                role="menu"
                aria-label="快捷操作菜单"
                className="absolute bottom-full left-0 z-20 mb-2 min-w-[228px] rounded-[12px] border border-[var(--ol-line)] bg-[var(--ol-card)] p-1.5 shadow-[var(--ol-float)]"
              >
                {onRunDemo ? (
                  <button
                    type="button"
                    role="menuitem"
                    disabled={isStreaming}
                    onClick={() => {
                      setMenuOpen(false);
                      onRunDemo();
                    }}
                    className="flex w-full cursor-pointer items-center gap-2 rounded-[8px] px-2.5 py-1.5 text-left text-[12px] text-[var(--ol-text)] transition-colors hover:bg-[var(--ol-soft)] hover:text-[var(--ol-ink)] disabled:cursor-not-allowed disabled:opacity-45"
                  >
                    <SolarIcon name="beaker" size={13} className="text-[var(--ol-muted)]" />
                    <span>演示流式 + 工具 + 8 类卡片</span>
                  </button>
                ) : null}
                {onCompact ? (
                  <button
                    type="button"
                    role="menuitem"
                    disabled={isStreaming || isCompacting}
                    onClick={() => {
                      setMenuOpen(false);
                      onCompact();
                    }}
                    className="flex w-full cursor-pointer items-center gap-2 rounded-[8px] px-2.5 py-1.5 text-left text-[12px] text-[var(--ol-text)] transition-colors hover:bg-[var(--ol-soft)] hover:text-[var(--ol-ink)] disabled:cursor-not-allowed disabled:opacity-45"
                  >
                    <SolarIcon name="archive" size={13} className="text-[var(--ol-muted)]" />
                    <span>{isCompacting ? "压缩中…" : "轻量压缩上下文"}</span>
                  </button>
                ) : null}
                {!onRunDemo && !onCompact ? (
                  <div className="px-2.5 py-1.5 text-[11.5px] text-[var(--ol-muted)]">
                    暂无更多快捷操作
                  </div>
                ) : null}
              </div>
            ) : null}
          </div>

          <label
            title="切换回复语气"
            className="relative inline-flex cursor-pointer items-center gap-1 rounded-full px-2 py-1 text-[12px] text-[var(--ol-muted)] transition-colors hover:bg-[var(--ol-soft)] hover:text-[var(--ol-ink)]"
          >
            <span>语气</span>
            <span className="font-medium text-[var(--ol-text)]">{currentVoiceLabel}</span>
            <SolarIcon name="caret" size={11} className="opacity-70" />
            <select
              aria-label="语气风格"
              value={voiceStyle}
              onChange={(e) => onChangeVoiceStyle(e.target.value as VoiceStyle)}
              className="absolute inset-0 h-full w-full cursor-pointer appearance-none opacity-0"
            >
              {VOICE_STYLE_OPTIONS.map((opt) => (
                <option key={opt.id} value={opt.id}>
                  {opt.label}
                </option>
              ))}
            </select>
          </label>

          {onCompact ? (
            <button
              type="button"
              disabled={isStreaming || isCompacting}
              onClick={onCompact}
              aria-label={isCompacting ? "压缩中" : "轻量压缩"}
              title={
                isCompacting
                  ? "压缩中…"
                  : `当前上下文 ${usedK}k / ${totalK}k (${ratio}%) · 点击轻量压缩`
              }
              className="inline-flex h-6 cursor-pointer items-center gap-1 rounded-full px-2 text-[11px] tabular-nums text-[var(--ol-muted)]/60 transition-colors hover:bg-[var(--ol-soft)] hover:text-[var(--ol-ink)] disabled:cursor-not-allowed disabled:opacity-40"
            >
              <SolarIcon name="archive" size={11} />
              <span>{isCompacting ? "压缩中…" : `${usedK}k/${totalK}k`}</span>
            </button>
          ) : (
            <span
              title={`当前上下文窗口占用 (${ratio}%)`}
              className="px-1.5 text-[11px] tabular-nums text-[var(--ol-muted)]/60"
            >
              {usedK}k/{totalK}k
            </span>
          )}
        </div>

        <div className="flex items-center gap-1.5">
          {isStreaming ? (
            <button
              type="button"
              onClick={onStop}
              aria-label="停止生成"
              title="停止生成"
              className="flex h-8 w-8 cursor-pointer items-center justify-center rounded-full bg-[var(--ol-ink)] text-[var(--ol-card)] transition-opacity hover:opacity-85"
            >
              <span className="h-2.5 w-2.5 rounded-[2px] bg-current" aria-hidden="true" />
            </button>
          ) : (
            <button
              type="button"
              disabled={!hasDraft || isCompacting}
              onClick={submitDraft}
              aria-label="发送"
              title="发送"
              className={cn(
                "flex h-8 w-8 items-center justify-center rounded-full transition-colors",
                hasDraft && !isCompacting
                  ? "cursor-pointer bg-[var(--ol-ink)] text-[var(--ol-card)] hover:bg-[var(--accent-solid)] hover:text-[var(--accent-on)]"
                  : "cursor-not-allowed bg-[var(--ol-soft)] text-[var(--ol-muted)]/55",
              )}
            >
              <SolarIcon name="arrow-up" size={15} />
            </button>
          )}
        </div>
      </div>
    </div>
  );

  if (layout === "floating") {
    return card;
  }

  return (
    <div className={cn("shrink-0 px-4 pt-2 pb-4", className)}>
      <div className="mx-auto w-full max-w-[760px]">{card}</div>
    </div>
  );
}
