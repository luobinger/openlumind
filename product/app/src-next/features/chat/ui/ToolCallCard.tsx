import { useMemo, useState } from "react";
import { ErrorBoundary } from "../../../shared/ErrorBoundary";
import { SolarIcon } from "../../../shared/icons";
import { Badge, cn } from "../../../shared/ui";
import type { ChatToolCallState } from "../engine";
import { isPlanToolName, TodoPlanCard } from "./TodoPlanCard";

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
  readSummary?: string;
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
          readSummary: typeof parsed.readSummary === "string" ? parsed.readSummary : undefined,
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

const STATUS_LABEL: Record<ToolCallDisplayStatus, string> = {
  executed: "已执行",
  denied: "已拒绝",
  invalid_arguments: "参数无效",
  failed: "失败",
  cancelled: "已取消",
  running: "运行中",
};

export interface ToolCallCardProps {
  toolCall: ChatToolCallState;
  className?: string;
}

function ToolCallCardInner({ toolCall, className }: ToolCallCardProps) {
  if (isPlanToolName(toolCall.name)) {
    return <TodoPlanCard toolCall={toolCall} />;
  }
  // ChatStore 的 toolCall 对象在等待/完成时会原地更新字段，快照只浅拷贝数组；
  // useMemo([toolCall]) 会拿旧解析结果，取消后界面误显示 failed。按当前实时字段解析。
  const parsed = parseToolOutput(toolCall);
  const displayStatus = resolveDisplayStatus(toolCall, parsed);
  const argsSummary = parsed.argsSummary ?? summarizeArgs(toolCall.argumentsText);
  const outputText = parsed.content;
  const [expanded, setExpanded] = useState(false);

  const summaryBanner = useMemo(() => {
    if (parsed.gateReason) {
      return { kind: "gate" as const, text: parsed.gateReason };
    }
    if (parsed.firstError) {
      return { kind: "error" as const, text: parsed.firstError };
    }
    if (parsed.readSummary) return { kind: "output" as const, text: parsed.readSummary };
    if (outputText) {
      const firstLine = outputText.split("\n").find((line) => line.trim().length > 0)?.trim() ?? "";
      if (firstLine) {
        return {
          kind: "output" as const,
          text: firstLine.length > 120 ? `${firstLine.slice(0, 119)}…` : firstLine,
        };
      }
    }
    return null;
  }, [parsed.gateReason, parsed.firstError, parsed.readSummary, outputText]);

  return (
    <div
      data-ol-tool-card={displayStatus}
      className={cn(
        "min-w-0 rounded-[var(--ol-radius)] border border-[var(--ol-line)] bg-[var(--ol-card)] p-2.5 text-[12.5px] shadow-[var(--ol-highlight)]",
        displayStatus === "denied" && "border-[var(--ol-danger-border)] bg-[var(--ol-danger-bg)]",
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
              displayStatus === "denied" ? "text-[var(--ol-warm)]" : "text-[var(--ol-cool)]",
            )}
          />
          <span className="truncate font-mono text-[12px] font-semibold text-[var(--ol-ink)]">
            {toolCall.name}
          </span>
          <Badge variant={STATUS_BADGE_VARIANT[displayStatus]}>
            {STATUS_LABEL[displayStatus]}
          </Badge>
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
            {expanded ? "收起详情" : "查看详情"}
          </button>
        ) : null}
      </div>

      <div className="mt-1.5 truncate font-mono text-[11.5px] text-[var(--ol-muted)]" title={toolCall.argumentsText}>
        {argsSummary}
      </div>

      {summaryBanner ? (
        <div
          className={cn(
            "mt-1.5 rounded-[6px] border px-2.5 py-1.5 text-[12px] leading-snug",
            summaryBanner.kind === "gate"
              ? "border-[var(--ol-danger-border)] bg-[var(--ol-danger-bg)] text-[var(--text)]"
              : summaryBanner.kind === "error"
                ? "border-[var(--ol-warning-border)] bg-[var(--ol-warning-bg)] font-mono text-[var(--ol-warm)]"
                : "border-[var(--ol-line)] bg-[var(--ol-soft)] text-[var(--text)]",
          )}
        >
          {summaryBanner.kind === "gate" ? (
            <>
              <span className="font-semibold text-[var(--ol-warm)]">
                {summaryBanner.text === "USER_DENIED" ? "用户已拒绝审批：" : "安全门禁拦截："}
              </span>
              <span className="font-mono text-[var(--ol-ink)]">{summaryBanner.text}</span>
            </>
          ) : (
            <span className="break-words">{summaryBanner.text}</span>
          )}
        </div>
      ) : null}

      {outputText && expanded ? (
        <pre className="mt-2 max-h-60 min-w-0 max-w-full overflow-auto rounded-[6px] border border-[var(--ol-line)] bg-[var(--ol-soft)] p-2 font-[var(--ol-mono)] text-[11.5px] leading-relaxed whitespace-pre-wrap text-[var(--ol-text)]">
          {outputText}
        </pre>
      ) : null}
    </div>
  );
}

export function ToolCallCard(props: ToolCallCardProps) {
  return (
    <ErrorBoundary scope="tool-call-card">
      {isPlanToolName(props.toolCall.name) ? (
        <TodoPlanCard toolCall={props.toolCall} />
      ) : (
        <ToolCallCardInner {...props} />
      )}
    </ErrorBoundary>
  );
}
