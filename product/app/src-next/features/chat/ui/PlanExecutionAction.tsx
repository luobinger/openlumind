import { Play } from "lucide-react";

export interface PlanExecutionActionProps {
  readonly messageId: string;
  readonly disabled?: boolean;
  readonly onExecute?: (messageId: string) => void;
}

export function PlanExecutionAction({
  messageId,
  disabled = false,
  onExecute,
}: PlanExecutionActionProps) {
  if (!onExecute) {
    return (
      <p role="status" className="-mt-2.5 text-center text-xs text-[var(--ol-muted)]">
        当前环境没有桌面工具，只能查看方案。请在桌面端确认执行。
      </p>
    );
  }
  return (
    <div data-ol-plan-action={messageId} className="-mt-2.5 flex justify-center">
      <button
        type="button"
        data-ol-plan-execute={messageId}
        disabled={disabled}
        onClick={() => onExecute(messageId)}
        className="flex w-fit cursor-pointer items-center gap-[7px] rounded-[8px] bg-[var(--accent-solid)] px-[13px] py-[7px] text-[12.5px] font-semibold leading-[18px] text-[var(--accent-on)] transition-[filter,opacity] hover:brightness-[1.08] disabled:cursor-default disabled:opacity-50"
      >
        <Play className="h-3 w-3 shrink-0" fill="currentColor" strokeWidth={0} aria-hidden="true" />
        <span>用 Agent 执行此方案</span>
      </button>
    </div>
  );
}
