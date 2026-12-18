import { useMemo, useState } from "react";
import { ErrorBoundary } from "../../../shared/ErrorBoundary";
import { SolarIcon } from "../../../shared/icons";
import { Badge, cn } from "../../../shared/ui";
import type { ChatToolCallState } from "../engine";

export type ToolCallDisplayStatus =
  | "executed"
  | "denied"
  | "invalid_arguments"
  | "failed"
  | "cancelled"
  | "running";

interface ParsedToolOutput {
  status?: ToolCallDisplayStatus;
  gateReason?: string;
  exitCode?: number | null;
  firstError?: string | null;
  argsSummary?: string;
  content: string;
}

function summarizeArgs(raw: string, maxLen = 120): string {
  const trimmed = String(raw || "").trim();
  if (!trimmed) return "{}";
  return trimmed.length > maxLen ? `${trimmed.slice(0, maxLen - 1)}…` : trimmed;
}

function parseToolOutput(toolCall: ChatToolCallState): ParsedToolOutput {
  const rawOutput = String(toolCall.output ?? "");
  if (rawOutput.startsWith("{")) {
    try {
      const parsed = JSON.parse(rawOutput) as Record<string, unknown>;
      if (parsed && parsed.__olReceipt === true) {
        const status = parsed.status as ToolCallDisplayStatus | undefined;
        return {
          status,
          gateReason: typeof parsed.gateReason === "string" ? parsed.gateReason : undefined,
          exitCode: typeof parsed.exitCode === "number" ? parsed.exitCode : null,
          firstError: typeof parsed.firstError === "string" ? parsed.firstError : null,
          argsSummary: typeof parsed.argsSummary === "string" ? parsed.argsSummary : undefined,
          content: typeof parsed.content === "string" ? parsed.content : rawOutput,
        };
      }
    } catch {
      // 非结构化 JSON 输出，按纯文本兜底展示
    }
  }
  return { content: rawOutput };
}

function resolveDisplayStatus(
  toolCall: ChatToolCallState,
  parsed: ParsedToolOutput,
): ToolCallDisplayStatus {
  if (parsed.status) {
    return parsed.status;
  }
  switch (toolCall.status) {
    case "running":
      return "running";
    case "completed":
      return "executed";
    case "aborted":
      return "cancelled";
    case "failed":
      return "failed";
  }
}

const STATUS_BADGE_VARIANT: Record<
  ToolCallDisplayStatus,
  "default" | "accent" | "success" | "warning" | "danger"
> = {
  executed: "success",
  denied: "danger",
  invalid_arguments: "warning",
  failed: "danger",
  cancelled: "warning",
  running: "accent",
};

export interface ToolCallCardProps {
  toolCall: ChatToolCallState;
  className?: string;
}

function ToolCallCardInner({ toolCall, className }: ToolCallCardProps) {
  const parsed = useMemo(() => parseToolOutput(toolCall), [toolCall]);
  const displayStatus = resolveDisplayStatus(toolCall, parsed);
  const argsSummary = parsed.argsSummary ?? summarizeArgs(toolCall.argumentsText);
  const outputText = parsed.content;
  const isLongOutput = outputText.length > 180 || outputText.includes("\n");
  const [expanded, setExpanded] = useState(false);

  return (
    <div
      data-ol-tool-card={displayStatus}
      className={cn(
        "rounded-[var(--ol-radius)] border border-[var(--ol-line)] bg-[var(--ol-card)] p-2.5 text-[12.5px] shadow-[var(--ol-highlight)]",
        displayStatus === "denied" && "border-[var(--ol-danger-border)] bg-[var(--ol-danger-bg)]/40",
        className,
      )}
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex min-w-0 items-center gap-2">
          <SolarIcon
            name={displayStatus === "denied" ? "shield" : "terminal"}
            size={14}
            className={cn(
              "shrink-0",
              displayStatus === "denied" ? "text-[var(--ol-danger)]" : "text-[var(--ol-cool)]",
            )}
          />
          <span className="truncate font-mono text-[12px] font-semibold text-[var(--ol-ink)]">
            {toolCall.name}
          </span>
          <Badge variant={STATUS_BADGE_VARIANT[displayStatus]}>{displayStatus}</Badge>
          {typeof parsed.exitCode === "number" ? (
            <span className="font-mono text-[11px] text-[var(--ol-muted)]">
              exit {parsed.exitCode}
            </span>
          ) : null}
        </div>

        {outputText ? (
          <button
            type="button"
            onClick={() => setExpanded((prev) => !prev)}
            className="cursor-pointer rounded-[6px] px-2 py-0.5 text-[11px] font-medium text-[var(--ol-muted)] transition-colors hover:bg-[var(--ol-soft)] hover:text-[var(--ol-ink)]"
          >
            {expanded ? "收起回执" : isLongOutput ? "展开回执" : "查看详情"}
          </button>
        ) : null}
      </div>

      <div className="mt-1.5 truncate font-mono text-[11.5px] text-[var(--ol-muted)]" title={toolCall.argumentsText}>
        {argsSummary}
      </div>

      {parsed.gateReason ? (
        <div className="mt-1.5 rounded-[6px] border border-[var(--ol-danger-border)] bg-[var(--ol-danger-bg)] px-2 py-1 text-[11.5px] text-[var(--ol-danger)]">
          安全门禁拦截：{parsed.gateReason}
        </div>
      ) : null}

      {parsed.firstError ? (
        <div className="mt-1.5 rounded-[6px] border border-[var(--ol-warning-border)] bg-[var(--ol-warning-bg)] px-2 py-1 font-mono text-[11.5px] text-[var(--ol-warm)]">
          {parsed.firstError}
        </div>
      ) : null}

      {outputText && (expanded || !isLongOutput) ? (
        <pre className="mt-2 max-h-60 overflow-auto rounded-[6px] border border-[var(--ol-line)] bg-[var(--ol-soft)] p-2 font-[var(--ol-mono)] text-[11.5px] leading-relaxed whitespace-pre-wrap text-[var(--ol-text)]">
          {outputText}
        </pre>
      ) : null}
    </div>
  );
}

export function ToolCallCard(props: ToolCallCardProps) {
  return (
    <ErrorBoundary scope="tool-call-card">
      <ToolCallCardInner {...props} />
    </ErrorBoundary>
  );
}
