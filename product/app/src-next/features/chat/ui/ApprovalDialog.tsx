/**
 * Agent 高风险工具执行审批弹窗（`features/chat/ui/ApprovalDialog.tsx`）。
 * 基于 `shared/ui` Radix Dialog 原语与纯 `--ol-*` 语义 CSS 变量，零硬编码色值。
 * 按 Esc 或关闭弹窗均视为「拒绝」（回传 `false`）。
 */

import {
  Badge,
  Button,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "../../../shared/ui";

export type ApprovalRiskLevel = "high" | "medium" | "low";

export interface ApprovalRequestView {
  readonly id: string;
  readonly toolName: string;
  readonly argsSummary: string;
  readonly gateReason: string;
  readonly riskLevel: ApprovalRiskLevel;
  readonly ruleId?: string;
}

export interface ApprovalDialogProps {
  readonly request: ApprovalRequestView | null;
  readonly pendingCount?: number;
  readonly onResolve: (approved: boolean) => void;
}

const RISK_LABEL: Record<ApprovalRiskLevel, string> = {
  high: "高风险",
  medium: "中风险",
  low: "低风险",
};

const RISK_BADGE_VARIANT: Record<ApprovalRiskLevel, "danger" | "warning" | "muted"> = {
  high: "danger",
  medium: "warning",
  low: "muted",
};

export function ApprovalDialog({
  request,
  pendingCount = 0,
  onResolve,
}: ApprovalDialogProps) {
  const open = request !== null;

  return (
    <Dialog
      open={open}
      onOpenChange={(nextOpen) => {
        if (!nextOpen && request) {
          onResolve(false);
        }
      }}
    >
      <DialogContent
        className="max-w-[520px]"
        data-testid="approval-dialog"
      >
        <DialogHeader>
          <div className="flex items-center justify-between gap-2 pr-6">
            <DialogTitle>需要安全审批</DialogTitle>
            {request ? (
              <Badge variant={RISK_BADGE_VARIANT[request.riskLevel]}>
                {RISK_LABEL[request.riskLevel]}
              </Badge>
            ) : null}
          </div>
          <DialogDescription>
            Agent 请求执行受安全门禁拦截的操作，请核对以下参数摘要后决定是否放行。
            {pendingCount > 1 ? `（当前队列共 ${pendingCount} 项待审批）` : ""}
          </DialogDescription>
        </DialogHeader>

        {request ? (
          <div className="flex flex-col gap-3 py-1 text-xs text-[var(--ol-text)]">
            <div className="rounded-[var(--ol-radius-md)] border border-[var(--ol-border)] bg-[var(--ol-surface-2)] p-3">
              <div className="mb-1 flex items-center justify-between gap-2">
                <span className="font-medium text-[var(--ol-text-muted)]">工具名称</span>
                {request.ruleId ? (
                  <span className="font-mono text-[11px] text-[var(--ol-text-subtle)]">
                    规则: {request.ruleId}
                  </span>
                ) : null}
              </div>
              <div className="font-mono text-[13px] font-semibold text-[var(--ol-text)]">
                {request.toolName}
              </div>
            </div>

            <div className="rounded-[var(--ol-radius-md)] border border-[var(--ol-border)] bg-[var(--ol-surface-2)] p-3">
              <div className="mb-1 font-medium text-[var(--ol-text-muted)]">参数摘要</div>
              <pre className="max-h-36 overflow-auto whitespace-pre-wrap break-all font-mono text-[12px] leading-relaxed text-[var(--ol-text)]">
                {request.argsSummary}
              </pre>
            </div>

            <div className="rounded-[var(--ol-radius-md)] border border-[var(--ol-warn)]/40 bg-[var(--ol-warn-soft)] p-3">
              <div className="mb-1 font-medium text-[var(--ol-warn)]">安全门禁拦截原因</div>
              <p className="leading-relaxed text-[var(--ol-text)]">{request.gateReason}</p>
            </div>
          </div>
        ) : null}

        <DialogFooter className="gap-2 pt-2">
          <Button
            type="button"
            variant="secondary"
            data-testid="approval-deny-btn"
            onClick={() => onResolve(false)}
          >
            拒绝 (Esc)
          </Button>
          <Button
            type="button"
            variant="danger"
            data-testid="approval-allow-btn"
            onClick={() => onResolve(true)}
          >
            允许本次执行
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
