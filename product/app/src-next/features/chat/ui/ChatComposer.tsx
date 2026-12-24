import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useSyncExternalStore,
  useRef,
  useState,
  type ClipboardEvent,
  type DragEvent,
  type KeyboardEvent,
} from "react";
import { WorkbenchIcon } from "../../../shared/icons/WorkbenchIcon";
import { isImeComposing } from "../../../shared/keyboard";
import { X } from "lucide-react";
import { SolarIcon } from "../../../shared/icons";
import { cn } from "../../../shared/ui";
import type { ChatExecutionMode, ChatTurnStatus } from "../engine";
import { ComposerOptions } from "./ComposerOptions";
import { createComposerDraft } from "./composerDraft";
import { ExecutionModeLabel, ExecutionModeOptions } from "./ExecutionModeOptions";
import type { VoiceStyle } from "../markdown";
import { computeContextRingMetrics } from "./assistantMeta";
import {
  MAX_ATTACHMENT_COUNT,
  formatAttachmentSize,
  loadAttachmentFromFile,
  loadAttachmentsFromPaths,
  validateAttachmentBatch,
  type ChatAttachment,
} from "./attachments";
import { moveMenuFocus } from "./menuNavigation";
import { PixelMascot } from "./PixelMascot";

const VOICE_STYLE_OPTIONS: ReadonlyArray<{ id: VoiceStyle; label: string }> = [
  { id: "default", label: "默认" },
  { id: "professional", label: "专业" },
  { id: "natural", label: "自然" },
  { id: "playful", label: "风趣" },
];

export interface ChatComposerProps {
  draftStore?: ReturnType<typeof createComposerDraft>;
  modelSlot?: React.ReactNode;
  execution?: ChatExecutionMode;
  onExecution?: (value: ChatExecutionMode) => void;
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
  /** 可选：显式控制是否显示环形上下文进度圈（默认 docked 始终显示，floating 仅在有真实用量时显示） */
  showContextRing?: boolean;
  className?: string;
}

export function ChatComposer({
  draftStore,
  modelSlot, execution = "agent", onExecution,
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
  showContextRing,
  className,
}: ChatComposerProps) {
  const [localDraft] = useState(createComposerDraft);
  const composer = draftStore ?? localDraft;
  const { text: draft, attachments, error: attachmentError } = useSyncExternalStore(
    composer.subscribe, composer.getSnapshot, composer.getSnapshot,
  );
  const setAttachmentError = useCallback((error: string | null) => composer.update({ error }), [composer]);
  const [isDragging, setIsDragging] = useState(false);
  const [menuOpen, setMenuOpen] = useState(false);
  const textareaRef = useRef<HTMLTextAreaElement | null>(null);
  const composingRef = useRef(false);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const menuRef = useRef<HTMLDivElement | null>(null);
  const executionButtonRef = useRef<HTMLButtonElement | null>(null);

  const isStreaming = status === "streaming" || status === "tool_running";
  const isCompacting = status === "compacting";
  const hasPayload = draft.trim().length > 0 || attachments.length > 0;

  const resizeTextarea = useCallback(() => {
    const el = textareaRef.current;
    if (!el) return;
    el.style.height = "auto";
    el.style.height = `${Math.min(el.scrollHeight, 168)}px`;
  }, []);

  useLayoutEffect(() => {
    resizeTextarea();
    const element = textareaRef.current;
    if (!element || typeof ResizeObserver === "undefined") return;
    let width = element.clientWidth;
    const observer = new ResizeObserver(() => {
      if (width === element.clientWidth) return;
      width = element.clientWidth;
      resizeTextarea();
    });
    observer.observe(element);
    return () => observer.disconnect();
  }, [resizeTextarea, composer]);

  const appendAttachments = useCallback(
    (incoming: readonly ChatAttachment[]) => {
      if (incoming.length === 0) return;
      const current = composer.getSnapshot().attachments;
      const validation = validateAttachmentBatch(current, incoming, maxAttachments);
      if (!validation.ok) {
        setAttachmentError(validation.reason ?? "附件超出限制");
        return;
      }
      composer.update({ attachments: [...current, ...incoming], error: null });
    },
    [composer, maxAttachments, setAttachmentError],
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
    [appendAttachments, setAttachmentError],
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
    setAttachmentError,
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
  }, [appendAttachments, loadAttachmentPaths, onPickAttachments, setAttachmentError]);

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
    composer.update({ attachments: composer.getSnapshot().attachments.filter(item => item.id !== id), error: null });
  }, [composer]);

  const submitDraft = useCallback(() => {
    const trimmed = draft.trim();
    if ((!trimmed && attachments.length === 0) || isStreaming || isCompacting) return;
    const outgoing = attachments.length > 0 ? attachments : undefined;
    composer.clear();
    if (textareaRef.current) {
      textareaRef.current.style.height = "auto";
    }
    onSend(trimmed, outgoing);
  }, [attachments, composer, draft, isCompacting, isStreaming, onSend]);

  const handleKeyDown = (event: KeyboardEvent<HTMLTextAreaElement>) => {
    if (composingRef.current || isImeComposing(event)) return;
    if (event.key === "Enter" && !event.shiftKey) {
      event.preventDefault();
      submitDraft();
    }
  };

  useEffect(() => {
    if (!menuOpen) return;
    const handlePointerDown = (event: PointerEvent) => {
      if (!menuRef.current?.contains(event.target as Node)) {
        setMenuOpen(false);
      }
    };
    const handleEscape = (event: globalThis.KeyboardEvent) => {
      if (event.key === "Escape" && !isImeComposing(event)) {
        event.preventDefault();
        setMenuOpen(false);
        executionButtonRef.current?.focus({ preventScroll: true });
      }
    };
    document.addEventListener("pointerdown", handlePointerDown);
    document.addEventListener("keydown", handleEscape);
    const frame = requestAnimationFrame(() => {
      const menu = menuRef.current?.querySelector<HTMLElement>('[role="menu"]');
      const active = menu?.querySelector<HTMLElement>('[aria-checked="true"]:enabled');
      (active ?? menu?.querySelector<HTMLElement>("button:enabled, select:enabled"))
        ?.focus({ preventScroll: true });
    });
    return () => {
      cancelAnimationFrame(frame);
      document.removeEventListener("pointerdown", handlePointerDown);
      document.removeEventListener("keydown", handleEscape);
    };
  }, [menuOpen]);

  const ringRadius = 15.5;
  const ring = computeContextRingMetrics(contextUsedTokens, contextWindowTokens, ringRadius);
  const { usedK, totalK, percent: ratio } = ring;
  const shouldShowContextRing =
    showContextRing !== undefined
      ? showContextRing
      : layout === "docked" || contextUsedTokens > 0;
  const currentVoiceLabel =
    VOICE_STYLE_OPTIONS.find((opt) => opt.id === voiceStyle)?.label ?? "默认";
  const card = (
    <div
      onDragOver={handleDragOver}
      onDragLeave={handleDragLeave}
      onDrop={handleDrop}
      data-ol-dragging={isDragging ? "true" : undefined}
      className={cn(
        "wb-composer ol-chat-v2-composer",
        isDragging && "border-dashed border-[var(--accent)] bg-[var(--ol-soft)]/50",
        layout === "floating" ? className : undefined,
      )}
    >
      {layout === "floating" && (
        <span className="ol-composer-mascot-slot" aria-hidden="true">
          <PixelMascot variant="floating" />
        </span>
      )}
      <input
        ref={fileInputRef}
        type="file"
        multiple
        accept="image/*,*/*"
        aria-label="选择附件或图片"
        hidden
        onChange={handleFileInputChange}
      />

      {attachments.length > 0 ? (
        <div
          aria-label="已选附件"
          className="wb-attachments"
        >
          {attachments.map((att) => (
            <div
              key={att.id}
              data-ol-attachment-preview={att.kind}
              className={cn(
                "wb-attachment",
                att.kind === "image" && att.dataUrl
                  ? "wb-attachment--image"
                  : "wb-attachment--file",
              )}
              title={att.name}
            >
              {att.kind === "image" && att.dataUrl ? (
                <img
                  src={att.dataUrl}
                  alt={att.name}
                  className="wb-attachment__image"
                />
              ) : (
                <span className="wb-attachment__file-icon">
                  <SolarIcon name="files" size={14} />
                </span>
              )}
              {att.kind === "image" && att.dataUrl ? null : (
                <div className="wb-attachment__meta">
                  <div className="wb-attachment__name" title={att.name}>
                    {att.name}
                  </div>
                  <div className="wb-attachment__size">
                    {formatAttachmentSize(att.sizeBytes)}
                    {att.compressed ? " · 已压缩" : ""}
                  </div>
                </div>
              )}
              <button
                type="button"
                onClick={() => removeAttachment(att.id)}
                aria-label={`移除附件 ${att.name}`}
                title="移除附件"
                className="wb-attachment__remove"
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
        autoCorrect="off"
        spellCheck={false}
        data-chat-input
        ref={textareaRef}
        rows={1}
        value={draft}
        onChange={(e) => {
          composer.update({ text: e.target.value });
          resizeTextarea();
        }}
        onPaste={handlePaste}
        onKeyDown={handleKeyDown}
        onCompositionStart={() => { composingRef.current = true; }}
        onCompositionEnd={() => { composingRef.current = false; }}
        placeholder={isDragging ? "松开以添加附件或图片…" : "请输入消息…"}
        aria-label="对话输入框"
        className="w-full resize-none border-0 bg-transparent text-[var(--ol-ink)] outline-none placeholder:text-[var(--ol-muted)]/75"
      />

      <div className="wb-composer-tools">
        <button type="button" title="添加文件（支持粘贴和拖放）" aria-label="添加附件或图片"
          disabled={isStreaming || isCompacting} onClick={() => void handleAddAttachmentClick()}>
          <WorkbenchIcon name="attach" size={18} />
        </button>
        <div ref={menuRef} className="wb-mode-picker"
          onBlur={(event) => {
            if (!event.currentTarget.contains(event.relatedTarget as Node | null)) setMenuOpen(false);
          }}>
          <button
            ref={executionButtonRef}
            type="button"
            className="wb-execution"
            data-execution-mode={execution}
            title="切换 AI 执行方式"
            aria-label="切换 AI 执行方式"
            aria-haspopup="menu"
            aria-controls="chat-mode-menu"
            aria-expanded={menuOpen}
            onClick={() => setMenuOpen(!menuOpen)}>
            <ExecutionModeLabel mode={execution} />
            <WorkbenchIcon name="down" size={12} />
          </button>
          {menuOpen && (
            <div
              id="chat-mode-menu"
              role="menu"
              aria-label="AI 执行方式"
              className="wb-popup wb-execution-menu"
              onKeyDown={(event) => moveMenuFocus(event)}
            >
              <ExecutionModeOptions
                execution={execution}
                disabled={isStreaming || isCompacting || !onExecution}
                onSelect={(mode) => {
                  setMenuOpen(false);
                  onExecution?.(mode);
                  executionButtonRef.current?.focus({ preventScroll: true });
                }}
              />
            </div>
          )}
        </div>
        {modelSlot}
        <ComposerOptions>
          {close => <>
            <label>语气 · {currentVoiceLabel}
              <select aria-label="语气风格" value={voiceStyle}
                onChange={e => onChangeVoiceStyle(e.target.value as VoiceStyle)}>
                {VOICE_STYLE_OPTIONS.map(opt => <option key={opt.id} value={opt.id}>{opt.label}</option>)}
              </select>
            </label>
            <button disabled={isStreaming || isCompacting || !onCompact}
              onClick={() => { close(); onCompact?.(); }}
              title={`当前上下文 ${usedK}k / ${totalK}k (${ratio}%)`}>
              {isCompacting ? "压缩中…" : `轻量压缩 · ${usedK}k/${totalK}k`}
            </button>
            {onRunDemo && <button onClick={() => { close(); onRunDemo(); }}>运行演示</button>}
          </>}
        </ComposerOptions>
        <div className="wb-composer-right">
          {shouldShowContextRing ? (
            <button
              type="button"
              data-ol-context-ring="true"
              data-tone={ring.tone}
              className="wb-context-ring"
              disabled={isStreaming || isCompacting || !onCompact}
              onClick={() => onCompact?.()}
              title={
                onCompact
                  ? `上下文 ${usedK}k / ${totalK}k，${ratio}% · 点击触发轻量压缩`
                  : `上下文 ${usedK}k / ${totalK}k，${ratio}%`
              }
              aria-label={`上下文使用率 ${ratio}%，${usedK}k / ${totalK}k`}
            >
              <svg
                className="wb-context-ring__svg"
                viewBox="0 0 36 36"
                aria-hidden="true"
              >
                <circle
                  cx="18"
                  cy="18"
                  r={ringRadius}
                  fill="none"
                  strokeWidth="3"
                  className="wb-context-ring-track"
                />
                <circle
                  cx="18"
                  cy="18"
                  r={ringRadius}
                  fill="none"
                  strokeWidth="3"
                  pathLength="100"
                  strokeLinecap="round"
                  strokeDasharray="100"
                  strokeDashoffset={100 - ratio}
                  className="wb-context-ring-fill"
                />
              </svg>
              <span className="wb-context-ring__label">{ratio}</span>
            </button>
          ) : null}
          <button disabled title="语音输入尚未接入" className="wb-voice"><WorkbenchIcon name="mic" size={17} /></button>
          {isStreaming ? (
            <button className="wb-send" onClick={onStop} title="停止生成" aria-label="停止生成">■</button>
          ) : (
            <button className="wb-send" disabled={!hasPayload || isCompacting} onClick={submitDraft} title="发送" aria-label="发送">
              <WorkbenchIcon name="send" size={18} />
            </button>
          )}
        </div>
      </div>
    </div>
  );

  return <div className={cn("wb-composer-wrap", layout === "floating" && "wb-floating", className)}>{card}</div>;
}
