import { Button } from "../../shared/ui";

export interface EditorClosePromptProps {
  readonly title: string;
  readonly busy: boolean;
  readonly error?: string | null;
  readonly onSave: () => void;
  readonly onDiscard: () => void;
  readonly onCancel: () => void;
}

/** 关闭未保存标签前的保存 / 不保存 / 取消确认条。 */
export function EditorClosePrompt({
  title,
  busy,
  error,
  onSave,
  onDiscard,
  onCancel,
}: EditorClosePromptProps) {
  return (
    <div
      role="alertdialog"
      aria-modal="false"
      aria-label={`关闭未保存的 ${title}`}
      data-ol-unsaved-close="true"
      style={{
        display: "flex",
        flexWrap: "wrap",
        alignItems: "center",
        justifyContent: "space-between",
        gap: "8px",
        padding: "6px 10px",
        fontSize: "12px",
        background: "var(--ol-warning-bg)",
        borderBottom: "1px solid var(--ol-warning-border)",
        color: "var(--ol-ink)",
      }}
    >
      <span role={error ? "alert" : undefined}>
        {error ? `“${title}” ${error}；可点“不保存”放弃修改，或“取消”留在编辑器。` : `“${title}” 有未保存的修改，关闭前要保存吗？`}
      </span>
      <div style={{ display: "flex", gap: "6px", flexShrink: 0 }}>
        <Button
          type="button"
          size="sm"
          variant="secondary"
          disabled={busy}
          onClick={onSave}
        >
          {busy ? "保存中..." : "保存并关闭"}
        </Button>
        <Button
          type="button"
          size="sm"
          variant="danger"
          disabled={busy}
          onClick={onDiscard}
        >
          不保存
        </Button>
        <Button
          type="button"
          size="sm"
          variant="ghost"
          disabled={busy}
          onClick={onCancel}
        >
          取消
        </Button>
      </div>
    </div>
  );
}
