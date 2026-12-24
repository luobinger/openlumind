/**
 * 一次 Workflow 顶层审批覆盖其内部步骤的短期运行级授权。
 *
 * 令牌只保存在当前进程内，并绑定顶层预检的不可变上下文快照；步骤执行时仍会
 * 重新经过安全门禁和实时上下文比对。上下文、策略变化或过期都会使令牌失效，
 * 不能被下一次运行复用。
 */

import type { ApprovalRequestContext } from "../core/security/approvalContext";
import {
  checkWorkflowRunContext,
  type WorkflowRunContext,
  type WorkflowRunContextSnapshot,
  workflowRunContextFromSnapshot,
} from "../core/security/workflowRunContext";

export interface WorkflowRunApproval {
  readonly runId: string;
  readonly approvalContext: ApprovalRequestContext;
  readonly runContext: WorkflowRunContextSnapshot;
  readonly expiresAt: number;
}

export type WorkflowRunApprovalLookup =
  | { readonly status: "missing" }
  | { readonly status: "valid"; readonly approval: WorkflowRunApproval }
  | { readonly status: "expired" }
  | {
      readonly status: "context_changed";
      readonly code: "APPROVAL_CONTEXT_CHANGED" | "APPROVAL_POLICY_CHANGED";
      readonly message: string;
    };

const DEFAULT_TTL_MS = 5 * 60_000;
const approvals = new Map<string, WorkflowRunApproval>();

function freezeApprovalContext(
  context: ApprovalRequestContext,
): ApprovalRequestContext {
  return Object.freeze({
    ...context,
    ...(context.commands
      ? { commands: Object.freeze([...context.commands]) }
      : {}),
    writeScope: Object.freeze([...context.writeScope]),
    targets: Object.freeze([...context.targets]),
    urls: Object.freeze([...context.urls]),
    ...(context.delegation
      ? {
          delegation: Object.freeze({
            ...context.delegation,
            scope: Object.freeze([...context.delegation.scope]),
          }),
        }
      : {}),
  });
}

export function registerWorkflowRunApproval(options: {
  readonly runId: string;
  readonly approvalContext: ApprovalRequestContext;
  readonly runContext: WorkflowRunContext | WorkflowRunContextSnapshot;
  readonly now?: number;
  readonly ttlMs?: number;
}): () => void {
  const runId = options.runId.trim();
  if (!runId) return () => undefined;
  const now = options.now ?? Date.now();
  const ttl =
    typeof options.ttlMs === "number" && Number.isFinite(options.ttlMs)
      ? Math.max(0, options.ttlMs)
      : DEFAULT_TTL_MS;
  const approval: WorkflowRunApproval = Object.freeze({
    runId,
    approvalContext: freezeApprovalContext(options.approvalContext),
    runContext: workflowRunContextFromSnapshot(options.runContext),
    expiresAt: now + ttl,
  });
  approvals.set(runId, approval);
  return () => {
    if (approvals.get(runId) === approval) approvals.delete(runId);
  };
}

export function getWorkflowRunApproval(
  runId: string | null | undefined,
  currentRunContext: WorkflowRunContext | WorkflowRunContextSnapshot,
  now = Date.now(),
): WorkflowRunApprovalLookup {
  const key = typeof runId === "string" ? runId.trim() : "";
  if (!key) return { status: "missing" };
  const approval = approvals.get(key);
  if (!approval) return { status: "missing" };
  if (now > approval.expiresAt) {
    approvals.delete(key);
    return { status: "expired" };
  }
  const checked = checkWorkflowRunContext(
    approval.runContext,
    currentRunContext,
  );
  if (!checked.allowed) {
    approvals.delete(key);
    return {
      status: "context_changed",
      code: checked.code,
      message: checked.message,
    };
  }
  return { status: "valid", approval };
}

export function clearWorkflowRunApproval(
  runId: string | null | undefined,
): void {
  const key = typeof runId === "string" ? runId.trim() : "";
  if (key) approvals.delete(key);
}

export function clearAllWorkflowRunApprovals(): void {
  approvals.clear();
}
