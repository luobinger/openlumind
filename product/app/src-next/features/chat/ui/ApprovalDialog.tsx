/**
 * Agent 高风险工具执行审批弹窗（`features/chat/ui/ApprovalDialog.tsx`）。
 * 基于 `shared/ui` Radix Dialog 原语与纯 `--ol-*` 语义 CSS 变量，零硬编码色值。
 * 按 Esc 或关闭弹窗均视为「拒绝」（回传 `false`）。
 */

import { useEffect, useRef, useState } from "react";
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
import type {
  ApprovalDelegationContext,
  ApprovalInitiator,
  ApprovalRequestContext,
  ApprovalRequestCorrelation,
} from "../../../core/security/approvalContext";

export type {
  ApprovalDelegationContext,
  ApprovalInitiator,
  ApprovalRequestContext,
  ApprovalRequestCorrelation,
} from "../../../core/security/approvalContext";

export type ApprovalRiskLevel = "high" | "medium" | "low";

export interface ApprovalRequestView {
  readonly id: string;
  readonly toolName: string;
  readonly argsSummary: string;
  readonly gateReason: string;
  readonly riskLevel: ApprovalRiskLevel;
  readonly ruleId?: string;
  /** Workflow 步骤审批时携带，供用户核对运行、父调用与步骤。 */
  readonly correlation?: ApprovalRequestCorrelation;
  /** Workflow 步骤的实际工作区、范围、目标、出网与委派信息。 */
  readonly approvalContext?: ApprovalRequestContext;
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

const GATE_REASON_LABELS: Readonly<Record<string, string>> = {
  WRITE_APPROVAL_REQUIRED: "写入或修改文件需人工确认（WRITE_APPROVAL_REQUIRED）",
  COMMAND_APPROVAL_REQUIRED: "执行终端命令需人工确认（COMMAND_APPROVAL_REQUIRED）",
  STRICT_APPROVAL_REQUIRED: "严格安全模式要求逐次确认非只读操作（STRICT_APPROVAL_REQUIRED）",
  NON_LOCAL_EGRESS_REQUIRES_APPROVAL: "访问外部网络地址需人工确认（NON_LOCAL_EGRESS_REQUIRES_APPROVAL）",
  PATH_APPROVAL_REQUIRED: "访问工作区外路径需人工确认（PATH_APPROVAL_REQUIRED）",
};

export function formatApprovalGateReason(reason: string): string {
  return GATE_REASON_LABELS[reason] ?? reason;
}

export function resolveApprovalInitiator(
  request: ApprovalRequestView,
): ApprovalInitiator {
  const approvalContext =
    request.approvalContext ?? request.correlation?.approvalContext;
  if (approvalContext?.initiator) {
    return approvalContext.initiator;
  }
  if (request.correlation && !request.correlation.parentOperationId) {
    return "workflow-panel";
  }
  return "agent";
}

export function formatApprovalInitiator(initiator: ApprovalInitiator): {
  readonly badge: string;
  readonly sourceLabel: string;
  readonly descriptionPrefix: string;
} {
  switch (initiator) {
    case "workflow-panel":
      return {
        badge: "Workflow 面板",
        sourceLabel: "Workflow 面板（人工触发）",
        descriptionPrefix: "Workflow 面板请求执行受安全门禁拦截的操作",
      };
    case "test-flow-panel":
      return {
        badge: "测试流面板 (test_flow)",
        sourceLabel: "测试流面板（test_flow 人工触发）",
        descriptionPrefix: "测试流面板（test_flow）请求执行受安全门禁拦截的操作",
      };
    default:
      return {
        badge: "Agent 会话",
        sourceLabel: "Agent 会话工具调用",
        descriptionPrefix: "Agent 请求执行受安全门禁拦截的操作",
      };
  }
}

const DEFAULT_COMMAND_TOOLS = new Set([
  "run_command",
  "bash",
  "shell",
  "terminal",
  "exec",
  "task_run_capture",
]);

function defaultSandboxSummary(request: ApprovalRequestView): string {
  const tool = request.toolName.trim().toLowerCase();
  if (DEFAULT_COMMAND_TOOLS.has(tool)) {
    return "命令强制在当前工作区隔离沙箱内执行（不可由参数关闭），写入受工作区边界约束。";
  }
  return "受当前工作区路径边界与安全门禁约束。";
}

function defaultNetworkSummary(
  request: ApprovalRequestView,
  approvalContext: ApprovalRequestContext | undefined,
): string {
  const urls = approvalContext?.urls ?? [];
  if (urls.length > 0) {
    return `仅在本次确认后放行所列外部 URL（共 ${urls.length} 个），其余外网访问默认阻断。`;
  }
  if (
    request.ruleId === "egress" ||
    request.gateReason === "NON_LOCAL_EGRESS_REQUIRES_APPROVAL"
  ) {
    return "涉及外部网络请求，请核对目标地址后再决定是否放行。";
  }
  return "默认断网隔离（无公网出网授权），命令沙箱默认禁止外网访问。";
}

const DEFAULT_CONSEQUENCE_SUMMARY =
  "拒绝或按 Esc 不会派发且零写入；若执行中途取消或失联导致终态未知（RESULT_UNKNOWN），系统不会自动重跑，将保留阻断并要求通过「工作流核查」人工核对磁盘后收束。";

function ContextList({
  values,
  emptyLabel,
}: {
  readonly values: readonly string[];
  readonly emptyLabel: string;
}) {
  if (values.length === 0) {
    return <span className="text-[var(--ol-muted)]">{emptyLabel}</span>;
  }
  return (
    <div className="flex flex-col gap-1">
      {values.map((value, index) => (
        <code
          key={`${value}-${index}`}
          className="block whitespace-pre-wrap break-all font-mono text-[11px] text-[var(--ol-text)]"
        >
          {value}
        </code>
      ))}
    </div>
  );
}

export function ApprovalRequestDetails({
  request,
}: {
  readonly request: ApprovalRequestView;
}) {
  const approvalContext =
    request.approvalContext ?? request.correlation?.approvalContext;
  const delegation = approvalContext?.delegation;
  const initiatorInfo = formatApprovalInitiator(
    resolveApprovalInitiator(request),
  );
  const [commandExpanded, setCommandExpanded] = useState(false);

  useEffect(() => {
    setCommandExpanded(false);
  }, [request.id]);

  const authorizationScope =
    approvalContext?.authorizationScope ??
    "单步执行授权：仅放行本次受门禁拦截的这一次工具调用，不自动扩大到后续步骤或跨运行复用。";
  const sandboxSummary =
    approvalContext?.sandboxSummary ?? defaultSandboxSummary(request);
  const networkSummary =
    approvalContext?.networkSummary ??
    defaultNetworkSummary(request, approvalContext);
  const consequenceSummary =
    approvalContext?.consequenceSummary ?? DEFAULT_CONSEQUENCE_SUMMARY;
  const fullCommand = approvalContext?.displayCommand || approvalContext?.command;

  return (
    <>
      <div className="rounded-[var(--ol-radius)] border border-[var(--ol-line)] bg-[var(--ol-soft)] p-3">
        <div className="mb-1 flex items-center justify-between gap-2">
          <span className="font-medium text-[var(--ol-muted)]">工具名称</span>
          {request.ruleId ? (
            <span className="font-mono text-[11px] text-[var(--ol-muted)]">
              规则: {request.ruleId}
            </span>
          ) : null}
        </div>
        <div className="font-mono text-[13px] font-semibold text-[var(--ol-text)]">
          {request.toolName}
        </div>
        <dl className="m-0 mt-2 grid grid-cols-[96px_minmax(0,1fr)] gap-x-3 gap-y-1.5 border-t border-[var(--ol-line)] pt-2 text-[11px] leading-relaxed">
          <dt className="text-[var(--ol-muted)]">发起来源</dt>
          <dd
            data-testid="approval-initiator"
            className="m-0 min-w-0 font-medium text-[var(--ol-text)]"
          >
            {initiatorInfo.sourceLabel}
          </dd>

          <dt className="text-[var(--ol-muted)]">授权范围</dt>
          <dd
            data-testid="approval-scope"
            className="m-0 min-w-0 text-[var(--ol-text)]"
          >
            {authorizationScope}
          </dd>

          <dt className="text-[var(--ol-muted)]">沙箱权限</dt>
          <dd
            data-testid="approval-sandbox-summary"
            className="m-0 min-w-0 text-[var(--ol-text)]"
          >
            {sandboxSummary}
          </dd>

          <dt className="text-[var(--ol-muted)]">网络权限</dt>
          <dd
            data-testid="approval-network-summary"
            className="m-0 min-w-0 text-[var(--ol-text)]"
          >
            {networkSummary}
          </dd>
        </dl>
      </div>

      <div className="rounded-[var(--ol-radius)] border border-[var(--ol-line)] bg-[var(--ol-soft)] p-3">
        <div className="mb-1 font-medium text-[var(--ol-muted)]">参数摘要</div>
        <pre
          data-testid="approval-args-summary"
          className="m-0 max-h-36 overflow-auto whitespace-pre-wrap break-all font-mono text-[12px] leading-relaxed text-[var(--ol-text)]"
        >
          {request.argsSummary}
        </pre>
      </div>

      {approvalContext ? (
        <div
          data-testid="approval-workflow-context"
          className="rounded-[var(--ol-radius)] border border-[var(--ol-line)] bg-[var(--ol-soft)] p-3"
        >
          <div className="mb-2 font-medium text-[var(--ol-muted)]">
            Workflow 执行上下文
          </div>
          <dl className="m-0 grid grid-cols-[96px_minmax(0,1fr)] gap-x-3 gap-y-2 text-[11px] leading-relaxed">
            <dt className="text-[var(--ol-muted)]">实际工作区</dt>
            <dd className="m-0 min-w-0">
              <code
                data-testid="approval-workspace-root"
                className="block whitespace-pre-wrap break-all font-mono text-[11px] text-[var(--ol-text)]"
              >
                {approvalContext.workspaceRoot}
              </code>
            </dd>

            <dt className="text-[var(--ol-muted)]">读取路径</dt>
            <dd data-testid="approval-read-targets" className="m-0 min-w-0">
              <ContextList
                values={approvalContext.readTargets ?? []}
                emptyLabel="无"
              />
            </dd>

            <dt className="text-[var(--ol-muted)]">写入范围</dt>
            <dd className="m-0 min-w-0">
              <ContextList
                values={approvalContext.writeScope}
                emptyLabel={
                  approvalContext.writeScopeExplicit
                    ? "显式空（工作区内零可写目录）"
                    : "未声明（按整工作区可写）"
                }
              />
            </dd>

            <dt className="text-[var(--ol-muted)]">目标路径</dt>
            <dd className="m-0 min-w-0">
              <ContextList values={approvalContext.targets} emptyLabel="无" />
            </dd>

            <dt className="text-[var(--ol-muted)]">外部 URL</dt>
            <dd className="m-0 min-w-0">
              <ContextList values={approvalContext.urls} emptyLabel="无" />
            </dd>

            {delegation ? (
              <>
                <dt className="text-[var(--ol-muted)]">委派角色</dt>
                <dd
                  data-testid="approval-delegation-role"
                  className="m-0 min-w-0 break-all font-mono text-[11px] text-[var(--ol-text)]"
                >
                  {delegation.role || "未指定"}
                </dd>

                <dt className="text-[var(--ol-muted)]">委派范围</dt>
                <dd className="m-0 min-w-0">
                  <ContextList values={delegation.scope} emptyLabel="未声明 scope" />
                </dd>

                <dt className="text-[var(--ol-muted)]">可写属性</dt>
                <dd
                  data-testid="approval-delegation-writable"
                  className="m-0 min-w-0 text-[var(--ol-text)]"
                >
                  {delegation.writable ? "是（声明可写）" : "否（只读）"}
                </dd>

                {delegation.workspace ? (
                  <>
                    <dt className="text-[var(--ol-muted)]">委派工作区</dt>
                    <dd className="m-0 min-w-0 whitespace-pre-wrap break-all font-mono text-[11px] text-[var(--ol-text)]">
                      {delegation.workspace}
                    </dd>
                  </>
                ) : null}

                {delegation.isolation ? (
                  <>
                    <dt className="text-[var(--ol-muted)]">隔离方式</dt>
                    <dd className="m-0 min-w-0 break-all font-mono text-[11px] text-[var(--ol-text)]">
                      {delegation.isolation}
                    </dd>
                  </>
                ) : null}
              </>
            ) : null}
          </dl>

          {fullCommand ? (
            <div className="mt-3">
              <div className="mb-1 flex items-center justify-between gap-2">
                <span className="font-medium text-[var(--ol-muted)]">
                  完整命令 / 操作
                </span>
                <button
                  type="button"
                  data-testid="approval-command-toggle"
                  aria-expanded={commandExpanded}
                  onClick={() => setCommandExpanded((prev) => !prev)}
                  className="cursor-pointer rounded border border-[var(--ol-line)] bg-[var(--ol-paper)] px-2 py-0.5 text-[11px] text-[var(--ol-text)] hover:bg-[var(--surface-card)]"
                >
                  {commandExpanded ? "收起" : "展开完整命令"}
                </button>
              </div>
              <pre
                data-testid="approval-full-command"
                className={
                  commandExpanded
                    ? "m-0 max-h-none overflow-x-auto whitespace-pre-wrap break-all rounded-[var(--ol-radius)] border border-[var(--ol-line)] bg-[var(--ol-paper)] p-2 font-mono text-[11px] leading-relaxed text-[var(--ol-text)]"
                    : "m-0 max-h-48 overflow-auto whitespace-pre-wrap break-all rounded-[var(--ol-radius)] border border-[var(--ol-line)] bg-[var(--ol-paper)] p-2 font-mono text-[11px] leading-relaxed text-[var(--ol-text)]"
                }
              >
                {fullCommand}
              </pre>
            </div>
          ) : null}
        </div>
      ) : null}

      {request.correlation ? (
        <div className="rounded-[var(--ol-radius)] border border-[var(--ol-line)] bg-[var(--ol-soft)] p-3 font-mono text-[11px] leading-relaxed text-[var(--ol-muted)]">
          <div>Workflow 运行：{request.correlation.runId}</div>
          <div>
            步骤：{request.correlation.stepId} · 尝试 {request.correlation.attempt}
          </div>
          <div>步骤操作：{request.correlation.stepOperationId}</div>
          {request.correlation.parentOperationId ? (
            <div>父调用：{request.correlation.parentOperationId}</div>
          ) : null}
        </div>
      ) : null}

      <div className="rounded-[var(--ol-radius)] border border-[var(--ol-warning-border)] bg-[var(--ol-warning-bg)] p-3">
        <div className="mb-1 font-medium text-[var(--ol-warning)]">安全门禁拦截原因</div>
        <p className="leading-relaxed text-[var(--ol-text)]">
          {formatApprovalGateReason(request.gateReason)}
        </p>
        <p
          data-testid="approval-consequence"
          className="mt-2 border-t border-[var(--ol-warning-border)] pt-2 text-[11px] leading-relaxed text-[var(--ol-text)]"
        >
          拒绝与中断后果：{consequenceSummary}
        </p>
      </div>
    </>
  );
}

export function ApprovalDialog({
  request,
  pendingCount = 0,
  onResolve,
}: ApprovalDialogProps) {
  const open = request !== null;
  const previousFocusRef = useRef<HTMLElement | null>(null);
  const wasOpenRef = useRef(false);
  const denyButtonRef = useRef<HTMLButtonElement | null>(null);

  if (open && !wasOpenRef.current) {
    if (typeof document !== "undefined") {
      const active = document.activeElement;
      if (
        active instanceof HTMLElement &&
        !active.closest?.('[data-testid="approval-dialog"]')
      ) {
        previousFocusRef.current = active;
      }
    }
    wasOpenRef.current = true;
  } else if (!open && wasOpenRef.current) {
    wasOpenRef.current = false;
  }

  useEffect(() => {
    if (open) return;
    const target = previousFocusRef.current;
    if (!target) return;
    previousFocusRef.current = null;
    if (typeof document === "undefined") return;
    const active = document.activeElement;
    if (
      (active === null || active === document.body) &&
      target.isConnected &&
      typeof target.focus === "function"
    ) {
      target.focus();
    }
  }, [open]);

  const initiatorInfo = request
    ? formatApprovalInitiator(resolveApprovalInitiator(request))
    : null;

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
        className="ol-approval-v2 max-h-[85vh] w-[min(640px,94vw)] max-w-[640px] overflow-y-auto"
        data-testid="approval-dialog"
        onOpenAutoFocus={(event) => {
          if (denyButtonRef.current) {
            event.preventDefault();
            denyButtonRef.current.focus();
          }
        }}
        onCloseAutoFocus={(event) => {
          const target = previousFocusRef.current;
          previousFocusRef.current = null;
          if (
            target &&
            target.isConnected &&
            typeof target.focus === "function"
          ) {
            event.preventDefault();
            target.focus();
          }
        }}
      >
        <DialogHeader>
          <div className="flex flex-wrap items-center justify-between gap-2 pr-6">
            <DialogTitle>需要安全审批</DialogTitle>
            {request && initiatorInfo ? (
              <div className="flex items-center gap-1.5">
                <Badge
                  data-testid="approval-initiator-badge"
                  variant="accent"
                >
                  {initiatorInfo.badge}
                </Badge>
                <Badge variant={RISK_BADGE_VARIANT[request.riskLevel]}>
                  {RISK_LABEL[request.riskLevel]}
                </Badge>
              </div>
            ) : null}
          </div>
          <DialogDescription data-testid="approval-description">
            {initiatorInfo
              ? `${initiatorInfo.descriptionPrefix}，请核对以下来源、权限范围与完整命令后决定是否放行。`
              : "请求执行受安全门禁拦截的操作，请核对以下参数摘要后决定是否放行。"}
            {pendingCount > 1 ? `（当前队列共 ${pendingCount} 项待审批）` : ""}
          </DialogDescription>
        </DialogHeader>

        {request ? (
          <div className="ol-approval-details flex flex-col gap-2.5 py-1 text-xs text-[var(--ol-text)]">
            <ApprovalRequestDetails request={request} />
          </div>
        ) : null}

        <DialogFooter className="ol-approval-footer gap-2.5 border-t border-[var(--ol-line)] pt-4">
          <Button
            ref={denyButtonRef}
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
