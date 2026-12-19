import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type ClipboardEvent,
  type DragEvent,
  type KeyboardEvent,
} from "react";
import { Paperclip, X } from "lucide-react";
import { SolarIcon } from "../../../shared/icons";
import { cn } from "../../../shared/ui";
import type { ChatTurnStatus } from "../engine";
import type { VoiceStyle } from "../markdown";
import {
  MAX_ATTACHMENT_COUNT,
  formatAttachmentSize,
  loadAttachmentFromFile,
  loadAttachmentsFromPaths,
  validateAttachmentBatch,
  type ChatAttachment,
} from "./attachments";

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
  onSend: (text: string, attachments?: readonly ChatAttachment[]) => void;
  onStop: () => void;
  onChangeVoiceStyle: (style: VoiceStyle) => void;
  onCompact?: () => void;
  onRunDemo?: () => void;
  /** 可选：由宿主注入原生文件选择对话框（如 Tauri dialog），返回附件或本地路径数组 */
  onPickAttachments?: () => Promise<readonly ChatAttachment[] | readonly string[] | null | undefined>;
  /** 可选：自定义本地路径到附件的加载函数（默认走真实 Rust IPC read_file_data_url / read_text_file） */
  loadAttachmentPaths?: (paths: readonly string[]) => Promise<readonly ChatAttachment[]>;
  /** 可选：外部（如窗口文件拖放路由）透传待附加的本地文件路径列表 */
  externalAttachmentPaths?: readonly string[] | null;
  onExternalAttachmentPathsHandled?: () => void;
  maxAttachments?: number;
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
  onPickAttachments,
  loadAttachmentPaths,
  externalAttachmentPaths,
  onExternalAttachmentPathsHandled,
  maxAttachments = MAX_ATTACHMENT_COUNT,
  layout = "docked",
  className,
}: ChatComposerProps) {
  const [draft, setDraft] = useState("");
  const [attachments, setAttachments] = useState<readonly ChatAttachment[]>([]);
  const [attachmentError, setAttachmentError] = useState<string | null>(null);
  const [isDragging, setIsDragging] = useState(false);
  const [menuOpen, setMenuOpen] = useState(false);
  const textareaRef = useRef<HTMLTextAreaElement | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const menuRef = useRef<HTMLDivElement | null>(null);

  const isStreaming = status === "streaming" || status === "tool_running";
  const isCompacting = status === "compacting";
  const hasPayload = draft.trim().length > 0 || attachments.length > 0;

  const resizeTextarea = useCallback(() => {
    const el = textareaRef.current;
    if (!el) return;
    el.style.height = "auto";
    el.style.height = `${Math.min(el.scrollHeight, 180)}px`;
  }, []);

  const appendAttachments = useCallback(
    (incoming: readonly ChatAttachment[]) => {
      if (incoming.length === 0) return;
      setAttachments((prev) => {
        const validation = validateAttachmentBatch(prev, incoming, maxAttachments);
        if (!validation.ok) {
          setAttachmentError(validation.reason ?? "附件超出限制");
          return prev;
        }
        setAttachmentError(null);
        return [...prev, ...incoming];
      });
    },
    [maxAttachments],
  );

  const ingestFiles = useCallback(
    async (files: readonly File[]) => {
      if (files.length === 0) return;
      setAttachmentError(null);
      const loaded: ChatAttachment[] = [];
      const errors: string[] = [];
      for (const file of files) {
        try {
          loaded.push(await loadAttachmentFromFile(file));
        } catch (err) {
          errors.push(err instanceof Error ? err.message : String(err));
        }
      }
      if (loaded.length > 0) {
        appendAttachments(loaded);
      }
      if (errors.length > 0) {
        setAttachmentError(errors[0] ?? "部分附件读取失败");
      }
    },
    [appendAttachments],
  );

  useEffect(() => {
    if (!externalAttachmentPaths || externalAttachmentPaths.length === 0) {
      return;
    }
    const paths = [...externalAttachmentPaths];
    onExternalAttachmentPathsHandled?.();
    const loader = loadAttachmentPaths ?? loadAttachmentsFromPaths;
    void loader(paths)
      .then((loaded) => {
        if (loaded.length > 0) {
          appendAttachments(loaded);
        }
      })
      .catch((err) => {
        setAttachmentError(err instanceof Error ? err.message : String(err));
      });
  }, [
    appendAttachments,
    externalAttachmentPaths,
    loadAttachmentPaths,
    onExternalAttachmentPathsHandled,
  ]);

  const handleAddAttachmentClick = useCallback(async () => {
    setMenuOpen(false);
    if (onPickAttachments) {
      try {
        const picked = await onPickAttachments();
        if (!picked || picked.length === 0) return;
        if (typeof picked[0] === "string") {
          const paths = picked as readonly string[];
          const loaded = loadAttachmentPaths
            ? await loadAttachmentPaths(paths)
            : await loadAttachmentsFromPaths(paths);
          appendAttachments(loaded);
        } else {
          appendAttachments(picked as readonly ChatAttachment[]);
        }
      } catch (err) {
        setAttachmentError(err instanceof Error ? err.message : String(err));
      }
      return;
    }
    fileInputRef.current?.click();
  }, [appendAttachments, loadAttachmentPaths, onPickAttachments]);

  const handleFileInputChange = useCallback(
    (event: React.ChangeEvent<HTMLInputElement>) => {
      const files = event.target.files ? Array.from(event.target.files) : [];
      event.target.value = "";
      void ingestFiles(files);
    },
    [ingestFiles],
  );

  const handlePaste = useCallback(
    (event: ClipboardEvent<HTMLTextAreaElement>) => {
      const items = event.clipboardData?.items;
      const files: File[] = [];
      if (items) {
        for (const item of Array.from(items)) {
          if (item.kind === "file") {
            const file = item.getAsFile();
            if (file) files.push(file);
          }
        }
      } else if (event.clipboardData?.files) {
        files.push(...Array.from(event.clipboardData.files));
      }
      const imageOrBinaryFiles = files.filter(
        (file) => file.type.startsWith("image/") || file.size > 0,
      );
      if (imageOrBinaryFiles.length > 0) {
        event.preventDefault();
        void ingestFiles(imageOrBinaryFiles);
      }
    },
    [ingestFiles],
  );

  const handleDragOver = useCallback((event: DragEvent<HTMLDivElement>) => {
    if (event.dataTransfer?.types?.includes("Files")) {
      event.preventDefault();
      setIsDragging(true);
    }
  }, []);

  const handleDragLeave = useCallback((event: DragEvent<HTMLDivElement>) => {
    if (!event.currentTarget.contains(event.relatedTarget as Node | null)) {
      setIsDragging(false);
    }
  }, []);

  const handleDrop = useCallback(
    (event: DragEvent<HTMLDivElement>) => {
      if (!event.dataTransfer?.files || event.dataTransfer.files.length === 0) {
        setIsDragging(false);
        return;
      }
      event.preventDefault();
      setIsDragging(false);
      void ingestFiles(Array.from(event.dataTransfer.files));
    },
    [ingestFiles],
  );

  const removeAttachment = useCallback((id: string) => {
    setAttachments((prev) => prev.filter((item) => item.id !== id));
    setAttachmentError(null);
  }, []);

  const submitDraft = useCallback(() => {
    const trimmed = draft.trim();
    if ((!trimmed && attachments.length === 0) || isStreaming || isCompacting) return;
    const outgoing = attachments.length > 0 ? attachments : undefined;
    setDraft("");
    setAttachments([]);
    setAttachmentError(null);
    if (textareaRef.current) {
      textareaRef.current.style.height = "auto";
    }
    onSend(trimmed, outgoing);
  }, [attachments, draft, isCompacting, isStreaming, onSend]);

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
  const ratio =
    contextWindowTokens > 0
      ? Math.min(100, Math.round((contextUsedTokens / contextWindowTokens) * 100))
      : 0;
  const currentVoiceLabel =
    VOICE_STYLE_OPTIONS.find((opt) => opt.id === voiceStyle)?.label ?? "默认";

  const card = (
    <div
      onDragOver={handleDragOver}
      onDragLeave={handleDragLeave}
      onDrop={handleDrop}
      data-ol-dragging={isDragging ? "true" : undefined}
      className={cn(
        "relative flex w-full flex-col rounded-[18px] border border-[var(--ol-line)] bg-[var(--ol-card)] px-4 py-3 shadow-[var(--ol-float)] transition-colors focus-within:border-[var(--accent)]/60",
        isDragging && "border-dashed border-[var(--accent)] bg-[var(--ol-soft)]/50",
        layout === "floating" ? className : undefined,
      )}
    >
      <input
        ref={fileInputRef}
        type="file"
        multiple
        accept="image/*,*/*"
        aria-label="选择附件或图片"
        className="sr-only"
        onChange={handleFileInputChange}
      />

      {attachments.length > 0 ? (
        <div
          aria-label="已选附件"
          className="mb-2.5 flex flex-wrap items-center gap-2"
        >
          {attachments.map((att) => (
            <div
              key={att.id}
              data-ol-attachment-preview={att.kind}
              className="group relative flex max-w-[210px] items-center gap-2 rounded-[10px] border border-[var(--ol-line)] bg-[var(--ol-soft)] px-2 py-1.5 text-[11.5px] text-[var(--ol-ink)]"
            >
              {att.kind === "image" && att.dataUrl ? (
                <img
                  src={att.dataUrl}
                  alt={att.name}
                  className="h-9 w-9 shrink-0 rounded-[6px] border border-[var(--ol-line)] object-cover"
                />
              ) : (
                <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-[6px] border border-[var(--ol-line)] bg-[var(--ol-card)] text-[var(--ol-muted)]">
                  <SolarIcon name="files" size={14} />
                </span>
              )}
              <div className="min-w-0 flex-1">
                <div className="truncate font-medium" title={att.name}>
                  {att.name}
                </div>
                <div className="text-[10.5px] text-[var(--ol-muted)]">
                  {formatAttachmentSize(att.sizeBytes)}
                  {att.compressed ? " · 已压缩" : ""}
                </div>
              </div>
              <button
                type="button"
                onClick={() => removeAttachment(att.id)}
                aria-label={`移除附件 ${att.name}`}
                title="移除附件"
                className="flex h-5 w-5 shrink-0 cursor-pointer items-center justify-center rounded-full text-[var(--ol-muted)] transition-colors hover:bg-[var(--ol-card)] hover:text-[var(--ol-ink)]"
              >
                <X className="h-3 w-3" />
              </button>
            </div>
          ))}
        </div>
      ) : null}

      {attachmentError ? (
        <div
          role="alert"
          className="mb-2 rounded-[8px] border border-[var(--ol-danger-border)] bg-[var(--ol-danger-bg)] px-2.5 py-1 text-[11.5px] text-[var(--ol-danger)]"
        >
          {attachmentError}
        </div>
      ) : null}

      <textarea
        ref={textareaRef}
        rows={1}
        value={draft}
        onChange={(e) => {
          setDraft(e.target.value);
          resizeTextarea();
        }}
        onPaste={handlePaste}
        onKeyDown={handleKeyDown}
        placeholder={isDragging ? "松开以添加附件或图片…" : "请输入消息…（支持粘贴/拖拽图片与文件）"}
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
                <button
                  type="button"
                  role="menuitem"
                  disabled={isStreaming || isCompacting}
                  onClick={() => void handleAddAttachmentClick()}
                  className="flex w-full cursor-pointer items-center gap-2 rounded-[8px] px-2.5 py-1.5 text-left text-[12px] text-[var(--ol-text)] transition-colors hover:bg-[var(--ol-soft)] hover:text-[var(--ol-ink)] disabled:cursor-not-allowed disabled:opacity-45"
                >
                  <Paperclip className="h-3.5 w-3.5 text-[var(--ol-muted)]" />
                  <span>添加附件或图片</span>
                </button>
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
              </div>
            ) : null}
          </div>

          <button
            type="button"
            disabled={isStreaming || isCompacting}
            onClick={() => void handleAddAttachmentClick()}
            aria-label="添加附件或图片"
            title="添加附件或图片（支持剪贴板粘贴与拖拽）"
            className="flex h-7 w-7 cursor-pointer items-center justify-center rounded-full text-[var(--ol-muted)] transition-colors hover:bg-[var(--ol-soft)] hover:text-[var(--ol-ink)] disabled:cursor-not-allowed disabled:opacity-45"
          >
            <Paperclip className="h-3.5 w-3.5" />
          </button>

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
              disabled={!hasPayload || isCompacting}
              onClick={submitDraft}
              aria-label="发送"
              title="发送"
              className={cn(
                "flex h-8 w-8 items-center justify-center rounded-full transition-colors",
                hasPayload && !isCompacting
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
