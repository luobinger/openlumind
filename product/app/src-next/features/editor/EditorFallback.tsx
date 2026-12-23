import type { RefObject } from "react";
import {
  monacoOptions,
  type EditorPreferences,
} from "../../core/storage/editorPreferences";
import type { EditorTabState } from "./editorStore";

export interface EditorFallbackProps {
  readonly activeTab: EditorTabState | null;
  readonly preferences: EditorPreferences;
  readonly fallbackReason: string | null;
  readonly textareaRef: RefObject<HTMLTextAreaElement | null>;
  readonly onChange: (content: string) => void;
}

/** Monaco 不可用时的受控等宽编辑器降级。 */
export function EditorFallback({
  activeTab,
  preferences,
  fallbackReason,
  textareaRef,
  onChange,
}: EditorFallbackProps) {
  return (
    <div
      style={{
        display: "flex",
        flexDirection: "column",
        height: "100%",
        width: "100%",
      }}
    >
      {fallbackReason && (
        <div
          style={{
            padding: "4px 10px",
            fontSize: "11px",
            color: "var(--ol-muted)",
            background: "var(--ol-soft)",
            borderBottom: "1px solid var(--ol-line)",
          }}
        >
          降级等宽编辑器：{fallbackReason}
        </div>
      )}
      <textarea
        ref={textareaRef}
        data-ol-editor-fallback="textarea"
        wrap={preferences.wordWrap === "off" ? "off" : "soft"}
        aria-label="代码编辑器"
        value={activeTab?.content ?? ""}
        disabled={!activeTab}
        onChange={(ev) => onChange(ev.target.value)}
        style={{
          flex: 1,
          width: "100%",
          resize: "none",
          border: "none",
          outline: "none",
          padding: "12px 14px",
          fontFamily: monacoOptions(preferences).fontFamily,
          fontSize: preferences.fontSize,
          lineHeight: preferences.lineHeight || 1.6,
          tabSize: preferences.tabSize,
          background: "var(--ol-card)",
          color: "var(--ol-ink)",
        }}
      />
    </div>
  );
}
