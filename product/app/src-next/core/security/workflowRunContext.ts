/**
 * Workflow 运行上下文快照。
 *
 * 审批与真实分发之间可能发生会话、项目、模式、智能体团队或安全策略变化。
 * 快照只保存可比较的规范化字段与指纹，不包含凭据或用户数据；任何字段变化
 * 都必须让旧审批与旧运行上下文失效。
 */

export type WorkflowToolExecutionMode = "ask" | "plan" | "agent" | (string & {});

export interface WorkflowRunContext {
  readonly mode: WorkflowToolExecutionMode;
  readonly sessionId: string | null;
  readonly workspaceRoot: string | null;
  readonly agentTeamEnabled: boolean | null;
  readonly agentTeamUnavailable: boolean;
  readonly securityPolicyFingerprint: string;
}

export interface WorkflowRunContextInput {
  readonly mode: WorkflowToolExecutionMode;
  readonly sessionId: string | null;
  readonly workspaceRoot: string | null;
  readonly agentTeamEnabled?: boolean | null;
  readonly agentTeamUnavailable?: boolean;
  readonly securityPolicyFingerprint?: string;
}

export interface WorkflowRunContextSnapshot extends WorkflowRunContext {
  readonly version: 1;
  readonly fingerprint: string;
}

export type WorkflowRunContextChange =
  | "mode"
  | "sessionId"
  | "workspaceRoot"
  | "agentTeam"
  | "securityPolicy";

export type WorkflowRunContextCheck =
  | { readonly allowed: true; readonly snapshot: WorkflowRunContextSnapshot }
  | {
      readonly allowed: false;
      readonly code: "APPROVAL_CONTEXT_CHANGED" | "APPROVAL_POLICY_CHANGED";
      readonly message: string;
      readonly changes: readonly WorkflowRunContextChange[];
    };

export interface SecurityPolicySnapshot {
  readonly defaultApprovalMode: "ask" | "strict" | "auto";
  readonly blockDangerousCommands: boolean;
}

function normalizeNullableString(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  return trimmed || null;
}

/**
 * 与 approvalPolicy 相同的策略字段指纹；读取失败时必须与“旧版未配置”区分。
 */
export function createSecurityPolicyFingerprint(
  read: (() => SecurityPolicySnapshot) | undefined,
): string {
  if (!read) return "legacy";
  try {
    const value = read();
    return JSON.stringify([
      value.defaultApprovalMode,
      value.blockDangerousCommands,
    ]);
  } catch {
    return "unavailable";
  }
}

export function createWorkflowRunContext(
  input: WorkflowRunContextInput,
): WorkflowRunContextSnapshot {
  const normalized: WorkflowRunContext = {
    mode: String(input.mode ?? ""),
    sessionId: normalizeNullableString(input.sessionId),
    workspaceRoot: normalizeNullableString(input.workspaceRoot),
    agentTeamEnabled:
      typeof input.agentTeamEnabled === "boolean"
        ? input.agentTeamEnabled
        : null,
    agentTeamUnavailable: input.agentTeamUnavailable === true,
    securityPolicyFingerprint:
      typeof input.securityPolicyFingerprint === "string"
        ? input.securityPolicyFingerprint
        : "legacy",
  };
  const fingerprint = JSON.stringify([
    1,
    normalized.mode,
    normalized.sessionId,
    normalized.workspaceRoot,
    normalized.agentTeamEnabled,
    normalized.agentTeamUnavailable,
    normalized.securityPolicyFingerprint,
  ]);
  return Object.freeze({
    version: 1 as const,
    ...normalized,
    fingerprint,
  });
}

export function workflowRunContextFromSnapshot(
  context: WorkflowRunContext | WorkflowRunContextSnapshot,
): WorkflowRunContextSnapshot {
  if (
    "version" in context &&
    context.version === 1 &&
    typeof context.fingerprint === "string"
  ) {
    const expected = createWorkflowRunContext(context);
    if (expected.fingerprint === context.fingerprint) {
      return Object.freeze({
        version: 1 as const,
        mode: context.mode,
        sessionId: context.sessionId,
        workspaceRoot: context.workspaceRoot,
        agentTeamEnabled: context.agentTeamEnabled,
        agentTeamUnavailable: context.agentTeamUnavailable,
        securityPolicyFingerprint: context.securityPolicyFingerprint,
        fingerprint: context.fingerprint,
      });
    }
  }
  return createWorkflowRunContext(context);
}

/**
 * 逐字段比较快照与实时上下文。策略变化使用独立错误码，其余变化统一失效旧确认。
 */
export function checkWorkflowRunContext(
  expected: WorkflowRunContext | WorkflowRunContextSnapshot,
  current: WorkflowRunContext | WorkflowRunContextSnapshot,
): WorkflowRunContextCheck {
  const expectedSnapshot = workflowRunContextFromSnapshot(expected);
  const currentSnapshot = workflowRunContextFromSnapshot(current);
  if (expectedSnapshot.fingerprint === currentSnapshot.fingerprint) {
    return { allowed: true, snapshot: currentSnapshot };
  }

  const changes: WorkflowRunContextChange[] = [];
  if (expectedSnapshot.mode !== currentSnapshot.mode) changes.push("mode");
  if (expectedSnapshot.sessionId !== currentSnapshot.sessionId) changes.push("sessionId");
  if (expectedSnapshot.workspaceRoot !== currentSnapshot.workspaceRoot) {
    changes.push("workspaceRoot");
  }
  if (
    expectedSnapshot.agentTeamEnabled !== currentSnapshot.agentTeamEnabled ||
    expectedSnapshot.agentTeamUnavailable !== currentSnapshot.agentTeamUnavailable
  ) {
    changes.push("agentTeam");
  }
  if (
    expectedSnapshot.securityPolicyFingerprint !==
    currentSnapshot.securityPolicyFingerprint
  ) {
    changes.push("securityPolicy");
  }

  if (
    changes.length === 1 &&
    changes[0] === "securityPolicy"
  ) {
    return {
      allowed: false,
      code: "APPROVAL_POLICY_CHANGED",
      message: "安全策略已变化，旧确认与旧运行上下文失效，未执行。",
      changes,
    };
  }
  return {
    allowed: false,
    code: "APPROVAL_CONTEXT_CHANGED",
    message: "会话、项目、执行模式或智能体团队上下文已变化，旧确认与旧运行上下文失效，未执行。",
    changes,
  };
}
