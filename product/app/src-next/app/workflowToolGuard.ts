import {
  applyApprovalContextToSecurityRequest,
  evaluateEgressGate,
  evaluateSecurityGates,
  isAbsoluteFsPath,
  type SecurityGateRequest,
} from "../core/security";
import {
  checkWorkflowRunContext,
  createSecurityPolicyFingerprint,
  createWorkflowRunContext as createRunContextSnapshot,
  type WorkflowRunContext,
  type WorkflowRunContextSnapshot,
  type WorkflowToolExecutionMode,
  workflowRunContextFromSnapshot,
} from "../core/security/workflowRunContext";
import {
  markNetworkApproved,
  readPreparedWorkflowMetadata,
} from "../core/security/internalCallMetadata";
import {
  createLoopApproval,
  type AgentApprovalOptions,
} from "../features/agent/approvalPolicy";
import type { AgentToolCall } from "../features/agent/evidenceLedger";
import {
  profileToolCall,
  type CallGateProfile,
} from "../features/agent/toolCallProfile";
import { checkToolCapability } from "../features/agent/toolContract";
import type {
  ApprovalDelegationContext,
  ApprovalInitiator,
  ApprovalRequestContext,
} from "../features/chat";
import type {
  WorkflowToolCorrelation,
  WorkflowToolReceipt,
} from "../features/workflow/workflowExecutor";
import { createWorkflowRunId } from "../features/workflow/workflowRunner";
import { getWorkflowRunApproval } from "./workflowApprovalRegistry";

export type {
  WorkflowRunContext,
  WorkflowRunContextChange,
  WorkflowRunContextCheck,
  WorkflowRunContextInput,
  WorkflowRunContextSnapshot,
  WorkflowToolExecutionMode,
} from "../core/security/workflowRunContext";
export {
  checkWorkflowRunContext,
  createSecurityPolicyFingerprint,
  createWorkflowRunContext,
  workflowRunContextFromSnapshot,
} from "../core/security/workflowRunContext";

const DELEGATION_TOOL_TYPES = new Set([
  "subagent",
  "run_subagent",
  "worker",
  "run_worker",
]);

export interface WorkflowToolContext {
  readonly mode: WorkflowToolExecutionMode;
  readonly sessionId: string | null;
  readonly workspaceRoot: string | null;
  /** 宿主实时通用设置；options.getAgentTeamEnabled 优先。 */
  readonly agentTeamEnabled?: boolean;
}

export type WorkflowApprovalCorrelation = WorkflowToolCorrelation & {
  readonly approvalContext?: ApprovalRequestContext;
};

interface AgentTeamResolution {
  readonly enabled?: boolean;
  readonly unavailable: boolean;
}

export interface CreateWorkflowToolAuthorizerOptions {
  readonly getContext: () => WorkflowToolContext;
  readonly getAgentTeamEnabled?: () => boolean | null | undefined;
  readonly readSecuritySettings?: AgentApprovalOptions["readSecuritySettings"];
  /** 可选默认运行快照；调用级 runContextOverride 优先。 */
  readonly runContext?: WorkflowRunContext | WorkflowRunContextSnapshot;
  readonly requestApproval: (
    call: AgentToolCall,
    decision: ReturnType<typeof evaluateSecurityGates>,
    signal: AbortSignal,
    correlation?: WorkflowApprovalCorrelation,
    approvalContext?: ApprovalRequestContext,
  ) => Promise<boolean>;
}

export type WorkflowToolAuthorization =
  | {
      readonly allowed: true;
      /** 仅当本次审批明确覆盖了公网地址时置真，供宿主写入可信网络许可。 */
      readonly networkApproved?: boolean;
      /** 仅当本次裁决经过人工确认时置真，供 Workflow 顶层运行令牌使用。 */
      readonly approvedByHuman?: boolean;
      /** 宿主在真实桌面分发前立即调用，复核实时上下文与策略未漂移。 */
      readonly verifyDispatch?: () => WorkflowToolAuthorization;
    }
  | { readonly allowed: false; readonly receipt: WorkflowToolReceipt };

export interface WorkflowToolAuthorizer {
  (
    call: AgentToolCall,
    signal: AbortSignal,
    correlation?: WorkflowToolCorrelation,
    approvalContextOverride?: ApprovalRequestContext,
    runContextOverride?: WorkflowRunContext | WorkflowRunContextSnapshot,
  ): Promise<WorkflowToolAuthorization>;
  /** 在运行开始时冻结当前上下文，供顶层预检与每个步骤共用。 */
  captureRunContext(): WorkflowRunContextSnapshot;
}

export interface CaptureWorkflowRunContextOptions {
  readonly getContext: () => WorkflowToolContext;
  readonly getAgentTeamEnabled?: () => boolean | null | undefined;
  readonly readSecuritySettings?: AgentApprovalOptions["readSecuritySettings"];
}

function denied(
  toolName: string,
  code: string,
  message: string,
  correlation?: WorkflowToolCorrelation,
): WorkflowToolAuthorization {
  return {
    allowed: false,
    receipt: {
      ok: false,
      toolName,
      attempted: false,
      ...(correlation ? { correlation } : {}),
      content: `[${code}] ${message}`,
      exitCode: null,
      firstError: message,
      failure: { code, message },
      raw: {
        attempted: false,
        code,
        ...(correlation ? { correlation } : {}),
      },
    },
  };
}

function trimmedString(value: unknown): string | undefined {
  if (typeof value !== "string") return undefined;
  const trimmed = value.trim();
  return trimmed || undefined;
}

function validSessionId(value: unknown): string | undefined {
  const trimmed = trimmedString(value);
  if (!trimmed || /[\x00-\x1f\x7f]/.test(trimmed)) return undefined;
  return trimmed;
}

function validWorkspaceRoot(value: unknown): string | undefined {
  const trimmed = trimmedString(value);
  if (!trimmed || /[\x00-\x1f\x7f]/.test(trimmed) || !isAbsoluteFsPath(trimmed)) {
    return undefined;
  }
  return trimmed;
}

function stringList(value: unknown): string[] {
  const items = Array.isArray(value) ? value : value == null ? [] : [value];
  const out: string[] = [];
  for (const item of items) {
    const text = trimmedString(item);
    if (text && !out.includes(text)) out.push(text);
  }
  return out;
}

function collectStrings(raw: Record<string, unknown>, keys: readonly string[]): string[] {
  const out: string[] = [];
  for (const key of keys) {
    for (const value of stringList(raw[key])) {
      if (!out.includes(value)) out.push(value);
    }
  }
  return out;
}

function mergeStrings(...groups: ReadonlyArray<readonly string[]>): string[] {
  const out: string[] = [];
  for (const group of groups) {
    for (const value of group) {
      const text = trimmedString(value);
      if (text && !out.includes(text)) out.push(text);
    }
  }
  return out;
}

function resolveAgentTeam(
  options: Pick<CreateWorkflowToolAuthorizerOptions, "getAgentTeamEnabled">,
  context: WorkflowToolContext,
): AgentTeamResolution {
  if (options.getAgentTeamEnabled) {
    try {
      const value = options.getAgentTeamEnabled();
      if (typeof value === "boolean") {
        return { enabled: value, unavailable: false };
      }
      // 实时设置读取器返回空值/异常类型时，不能回退到旧上下文或默认放行委派。
      return { unavailable: true };
    } catch {
      return { unavailable: true };
    }
  }
  if (typeof context.agentTeamEnabled === "boolean") {
    return { enabled: context.agentTeamEnabled, unavailable: false };
  }
  return { unavailable: false };
}

function snapshotLiveRunContext(
  options: Pick<
    CreateWorkflowToolAuthorizerOptions,
    "getAgentTeamEnabled" | "readSecuritySettings"
  >,
  context: WorkflowToolContext,
  resolvedTeam?: AgentTeamResolution,
): WorkflowRunContextSnapshot {
  const team = resolvedTeam ?? resolveAgentTeam(options, context);
  return createRunContextSnapshot({
    mode: context.mode,
    sessionId: context.sessionId,
    workspaceRoot: context.workspaceRoot,
    agentTeamEnabled: team.enabled ?? null,
    agentTeamUnavailable: team.unavailable,
    securityPolicyFingerprint: createSecurityPolicyFingerprint(
      options.readSecuritySettings,
    ),
  });
}

/**
 * 从实时读取器捕获不可变运行快照。读取上下文失败时抛出，由调用方零分发拒绝。
 */
export function captureWorkflowRunContext(
  options: CaptureWorkflowRunContextOptions,
): WorkflowRunContextSnapshot {
  const context = options.getContext();
  return snapshotLiveRunContext(options, context);
}

function buildDelegationContext(
  raw: Record<string, unknown>,
  normalizedType: string,
): ApprovalDelegationContext | undefined {
  if (!DELEGATION_TOOL_TYPES.has(normalizedType)) return undefined;
  const tasks = Array.isArray(raw.tasks)
    ? raw.tasks.filter(
        (item): item is Record<string, unknown> =>
          typeof item === "object" && item !== null && !Array.isArray(item),
      )
    : [];
  const roles = mergeStrings(
    stringList(raw.role),
    ...tasks.map((task) => stringList(task.role)),
  );
  const scope = mergeStrings(
    collectStrings(raw, ["scope", "scopes", "writeScope", "write_scope"]),
    ...tasks.map((task) => collectStrings(task, ["scope", "scopes"])),
  );
  const explicitWritable = [
    raw.writable,
    raw.write,
    ...tasks.flatMap((task) => [task.writable, task.write]),
  ].filter((value): value is boolean => typeof value === "boolean");
  const writable =
    explicitWritable.includes(true)
      ? true
      : explicitWritable.length > 0
        ? false
        : normalizedType === "worker" ||
          normalizedType === "run_worker" ||
          trimmedString(raw.kind)?.toLowerCase() === "worker";
  const workspace =
    trimmedString(raw.workspace) ??
    tasks.map((task) => trimmedString(task.workspace)).find(Boolean);
  const isolation =
    trimmedString(raw.isolation) ??
    tasks.map((task) => trimmedString(task.isolation)).find(Boolean);

  return {
    ...(roles.length > 0 ? { role: roles.join(", ") } : {}),
    scope,
    writable,
    ...(workspace ? { workspace } : {}),
    ...(isolation ? { isolation } : {}),
  };
}

const READ_ONLY_APPROVAL_TOOLS = new Set([
  "read_file",
  "read",
  "list_dir",
  "read_dir",
  "find_files",
  "list_project_files",
  "search",
]);

function buildApprovalContext(
  call: AgentToolCall,
  context: WorkflowToolContext,
  profile: CallGateProfile,
  normalizedType: string,
  workspaceRoot: string | undefined,
): ApprovalRequestContext {
  const raw = call as Record<string, unknown>;
  const writeScope = collectStrings(raw, ["writeScope", "write_scope"]);
  const rawWriteScopeExplicit =
    typeof raw.writeScopeExplicit === "boolean"
      ? raw.writeScopeExplicit
      : typeof raw.write_scope_explicit === "boolean"
        ? raw.write_scope_explicit
        : undefined;
  const writeScopeFieldPresent =
    Object.prototype.hasOwnProperty.call(raw, "writeScope") ||
    Object.prototype.hasOwnProperty.call(raw, "write_scope");
  const writeScopeExplicit =
    rawWriteScopeExplicit ?? writeScopeFieldPresent;
  const writeTargets = collectStrings(raw, ["writeTargets", "write_targets"]);
  const delegation = buildDelegationContext(raw, normalizedType);
  const urls = mergeStrings(profile.urls);
  const readTargets = READ_ONLY_APPROVAL_TOOLS.has(normalizedType)
    ? mergeStrings(profile.targets)
    : [];
  const sandboxSummary = profile.command
    ? "命令步骤强制在当前工作区隔离沙箱内执行（不可由参数关闭），写入受声明的 writeScope 与工作区边界约束。"
    : delegation
      ? "子智能体委派按声明的 role、scope 与可写属性隔离执行，不可突破工作区与安全门禁。"
      : "受当前工作区路径边界约束，仅在本次授权目标范围内执行。";
  const networkSummary =
    urls.length > 0
      ? `仅在本次确认后放行所列外部 URL（共 ${urls.length} 个），其余外网访问默认阻断。`
      : "默认断网隔离（无公网出网授权），命令沙箱默认禁止外网访问。";
  const consequenceSummary =
    "拒绝或按 Esc 不会派发且零写入；若执行中途取消或失联导致终态未知（RESULT_UNKNOWN），系统不会自动重跑，将保留阻断并要求通过「工作流核查」人工核对磁盘后收束。";
  return {
    workspaceRoot:
      workspaceRoot ??
      (typeof context.workspaceRoot === "string" ? context.workspaceRoot.trim() : ""),
    writeScope,
    writeScopeExplicit,
    targets: mergeStrings(profile.targets, writeTargets),
    urls,
    ...(readTargets.length > 0 ? { readTargets } : {}),
    authorizationScope: "单步执行授权：仅放行当前这一步工具调用，不自动扩大到后续步骤。",
    sandboxSummary,
    networkSummary,
    consequenceSummary,
    ...(profile.command ? { command: profile.command } : {}),
    ...(delegation ? { delegation } : {}),
  };
}

function hasSideEffect(profile: CallGateProfile, normalizedType: string): boolean {
  return (
    profile.isWrite ||
    !profile.isReadOnly ||
    Boolean(profile.command) ||
    profile.urls.length > 0 ||
    DELEGATION_TOOL_TYPES.has(normalizedType)
  );
}

function hasPublicNetworkTarget(request: SecurityGateRequest): boolean {
  const urls = [
    request.url,
    ...(request.urls ?? []),
  ].filter((value): value is string => typeof value === "string" && value.trim().length > 0);
  return urls.some((url) => {
    const decision = evaluateEgressGate({
      url,
      payload: request.payload,
      requireEgressApproval: true,
    });
    return (
      decision.reason === "NON_LOCAL_EGRESS_REQUIRES_APPROVAL" ||
      decision.reason === "NON_LOCAL_EGRESS_ALLOWED"
    );
  });
}

function scopeEntryCovered(
  entry: string,
  topLevelScope: readonly string[],
): boolean {
  const normalized = entry.trim().replace(/\\/g, "/").replace(/\/+$/, "");
  if (!normalized) return false;
  return topLevelScope.some((scope) => {
    const base = scope.trim().replace(/\\/g, "/").replace(/\/+$/, "");
    return normalized === base || normalized.startsWith(`${base}/`);
  });
}

function commandCovered(
  approved: string | undefined,
  step: string,
): boolean {
  if (!approved || !step) return false;
  return (
    approved === step ||
    approved.startsWith(`${step}\n`) ||
    approved.endsWith(`\n${step}`) ||
    approved.includes(`\n${step}\n`)
  );
}

function roleCovered(
  approved: string | undefined,
  step: string,
): boolean {
  if (!approved || !step) return false;
  return approved === step || approved.split(", ").includes(step);
}

/**
 * 运行级令牌只能覆盖顶层审批已经展示过的同一批命令、地址、目标、范围和委派属性。
 * 任何未覆盖的步骤都必须重新进入审批，不能仅凭 runId 复用旧确认。
 */
function approvalContextCoversStep(
  approved: ApprovalRequestContext,
  step: ApprovalRequestContext,
): boolean {
  const coveredCommand = approved.commands
    ? approved.commands.includes(step.command ?? "")
    : commandCovered(approved.command, step.command ?? "");
  if (step.command && !coveredCommand) {
    return false;
  }
  if (step.urls.some((url) => !approved.urls.includes(url))) return false;
  if (step.targets.some((target) => !approved.targets.includes(target))) {
    return false;
  }
  if (step.writeScopeExplicit) {
    if (approved.writeScopeExplicit) {
      if (
        step.writeScope.some(
          (entry) => !scopeEntryCovered(entry, approved.writeScope),
        )
      ) {
        return false;
      }
    }
  } else if (approved.writeScopeExplicit) {
    // 顶层只批准了有限目录，不能覆盖未声明范围（整工作区可写）的步骤。
    return false;
  }
  if (step.delegation) {
    const delegation = approved.delegation;
    if (!delegation) return false;
    if (step.delegation.writable && !delegation.writable) return false;
    if (
      step.delegation.scope.some(
        (entry) => !scopeEntryCovered(entry, delegation.scope),
      )
    ) {
      return false;
    }
    if (
      step.delegation.role &&
      !roleCovered(delegation.role, step.delegation.role)
    ) {
      return false;
    }
    if (
      step.delegation.workspace &&
      step.delegation.workspace !== delegation.workspace
    ) {
      return false;
    }
    if (
      step.delegation.isolation &&
      step.delegation.isolation !== delegation.isolation
    ) {
      return false;
    }
  }
  return true;
}

function contextChangeDenial(
  toolName: string,
  expected: WorkflowRunContext | WorkflowRunContextSnapshot,
  current: WorkflowRunContext | WorkflowRunContextSnapshot,
  correlation: WorkflowToolCorrelation | undefined,
  isDelegation: boolean,
  phase: "current" | "approval" | "dispatch",
): WorkflowToolAuthorization | undefined {
  const checked = checkWorkflowRunContext(expected, current);
  if (checked.allowed) return undefined;
  const expectedContext = workflowRunContextFromSnapshot(expected);
  const currentContext = workflowRunContextFromSnapshot(current);
  const prefix =
    phase === "approval"
      ? "审批期间"
      : phase === "dispatch"
        ? "分发前"
        : "当前";
  if (
    isDelegation &&
    (currentContext.agentTeamUnavailable ||
      (currentContext.agentTeamEnabled === false &&
        expectedContext.agentTeamEnabled !== false))
  ) {
    return denied(
      toolName,
      "AGENT_TEAM_DISABLED",
      currentContext.agentTeamUnavailable
        ? `${prefix}无法确认「智能体团队」设置，旧确认失效，未执行。`
        : `${prefix}「智能体团队」已关闭，旧确认失效，未执行。`,
      correlation,
    );
  }
  if (checked.code === "APPROVAL_POLICY_CHANGED") {
    return denied(
      toolName,
      "APPROVAL_POLICY_CHANGED",
      `${prefix}安全策略已变化，旧确认失效，未执行。`,
      correlation,
    );
  }
  return denied(
    toolName,
    "APPROVAL_CONTEXT_CHANGED",
    `${prefix}会话、项目或执行模式已变化，旧确认失效，未执行。`,
    correlation,
  );
}

/**
 * Workflow 面板绕过工具循环时必须经过同一组实时模式、安全门禁和人工审批。
 * 任何上下文或审批策略变化都会使等待中的旧确认失效，且拒绝回执明确标记未执行。
 */
export function createWorkflowToolAuthorizer(
  options: CreateWorkflowToolAuthorizerOptions,
): WorkflowToolAuthorizer {
  const authorizer = (async (
    call,
    signal,
    correlation,
    approvalContextOverride,
    runContextOverride,
  ) => {
    const toolName = String(call.type || "unknown");
    if (!correlation) {
      const prepared = readPreparedWorkflowMetadata(call);
      if (approvalContextOverride || prepared) {
        const runId = prepared?.runId ?? createWorkflowRunId();
        const stepId =
          toolName.trim().toLowerCase() === "test_flow"
            ? "test_flow"
            : "workflow";
        correlation = {
          runId,
          stepId,
          stepOperationId: `${runId}:${stepId}:attempt:1`,
          attempt: 1,
        };
      }
    }
    if (signal.aborted) {
      return denied(toolName, "CANCELLED", "操作已取消，未执行。", correlation);
    }
    let context: WorkflowToolContext;
    try {
      context = options.getContext();
    } catch {
      return denied(toolName, "WORKFLOW_CONTEXT_UNAVAILABLE", "无法确认当前会话与项目，未执行。", correlation);
    }
    if (context.mode === "ask") {
      return denied(toolName, "ASK_MODE_NO_TOOLS", "Ask 模式不执行工具。", correlation);
    }
    if (context.mode === "plan") {
      return denied(
        toolName,
        "PLAN_MODE_READ_ONLY",
        "Plan 不允许执行 Workflow，即使步骤看起来只读也不能启动流程。",
        correlation,
      );
    } else if (context.mode !== "agent") {
      return denied(toolName, "UNKNOWN_EXECUTION_MODE", "无法确认当前执行模式，未执行。", correlation);
    }
    const normalizedType = toolName.trim().toLowerCase();
    const isDelegation = DELEGATION_TOOL_TYPES.has(normalizedType);
    const initialTeam = resolveAgentTeam(options, context);
    if (isDelegation && initialTeam.unavailable) {
      return denied(
        toolName,
        "AGENT_TEAM_DISABLED",
        "无法确认「智能体团队」设置，未派发子智能体任务。未执行。",
        correlation,
      );
    }
    if (isDelegation && initialTeam.enabled === false) {
      return denied(
        toolName,
        "AGENT_TEAM_DISABLED",
        "「智能体团队」已关闭，当前会话不派发子智能体任务。未执行。",
        correlation,
      );
    }
    const capability = checkToolCapability(call, {
      gatewayMode: "agent",
      ...(initialTeam.enabled !== undefined
        ? { agentTeamEnabled: initialTeam.enabled }
        : {}),
    });
    if (!capability.allowed) {
      return denied(toolName, capability.code, capability.message, correlation);
    }

    const liveRunContext = snapshotLiveRunContext(
      options,
      context,
      initialTeam,
    );
    const requestedRunContext = runContextOverride ?? options.runContext;
    if (requestedRunContext) {
      const mismatch = contextChangeDenial(
        toolName,
        requestedRunContext,
        liveRunContext,
        correlation,
        isDelegation,
        "current",
      );
      if (mismatch) return mismatch;
    }

    const approval = createLoopApproval({
      mode: "default",
      readSecuritySettings: options.readSecuritySettings,
    });
    const profile = profileToolCall(call);
    const sessionId = validSessionId(context.sessionId);
    const workspaceRoot = validWorkspaceRoot(context.workspaceRoot);
    if (hasSideEffect(profile, normalizedType) && (!sessionId || !workspaceRoot)) {
      return denied(
        toolName,
        "WORKFLOW_CONTEXT_UNAVAILABLE",
        "当前会话或工作区上下文无效，未执行有副作用的步骤。",
        correlation,
      );
    }
    const approvalContext =
      approvalContextOverride ??
      buildApprovalContext(
        call,
        context,
        profile,
        normalizedType,
        workspaceRoot,
      );
    const baseRequest: SecurityGateRequest = {
      toolType: toolName,
      command: profile.command,
      targets: [...profile.targets],
      workspaceRoots: workspaceRoot ? [workspaceRoot] : [],
      url: profile.urls[0],
      urls: [...profile.urls],
      payload: profile.payload,
      contentToCheck: profile.contentToCheck,
      mode: approval.mode,
      isWrite: profile.isWrite,
      isReadOnly: profile.isReadOnly,
      blockedReason: null,
      requireEgressApproval: true,
    };
    const request = applyApprovalContextToSecurityRequest(
      baseRequest,
      approvalContext,
    );
    const decision = approval.securityGate(request);
    if (decision.action === "deny") {
      return denied(
        toolName,
        decision.reason,
        `安全门禁（${decision.gate}）拒绝：${decision.reason}`,
        correlation,
      );
    }

    let runApprovalLookup:
      | ReturnType<typeof getWorkflowRunApproval>
      | undefined;
    if (correlation?.runId) {
      runApprovalLookup = getWorkflowRunApproval(
        correlation.runId,
        liveRunContext,
      );
      if (runApprovalLookup.status === "expired") {
        return denied(
          toolName,
          "APPROVAL_EXPIRED",
          "Workflow 运行级审批已过期，旧确认失效，未执行。",
          correlation,
        );
      }
      if (runApprovalLookup.status === "context_changed") {
        if (
          isDelegation &&
          (liveRunContext.agentTeamUnavailable ||
            liveRunContext.agentTeamEnabled === false)
        ) {
          return denied(
            toolName,
            "AGENT_TEAM_DISABLED",
            liveRunContext.agentTeamUnavailable
              ? "无法确认「智能体团队」设置，旧确认失效，未执行。"
              : "「智能体团队」已关闭，旧确认失效，未执行。",
            correlation,
          );
        }
        return denied(
          toolName,
          runApprovalLookup.code,
          runApprovalLookup.message,
          correlation,
        );
      }
    }
    const coveredByRunApproval =
      runApprovalLookup?.status === "valid" &&
      approvalContextCoversStep(
        runApprovalLookup.approval.approvalContext,
        approvalContext,
      );
    let approvedByHuman = false;

    if (decision.action === "require_approval" && !coveredByRunApproval) {
      if (signal.aborted) {
        return denied(toolName, "CANCELLED", "审批前操作已取消，未执行。", correlation);
      }
      const resolvedInitiator: ApprovalInitiator =
        approvalContextOverride?.initiator ??
        (runApprovalLookup?.status === "valid"
          ? runApprovalLookup.approval.approvalContext.initiator
          : undefined) ??
        (correlation
          ? correlation.parentOperationId
            ? "agent"
            : "workflow-panel"
          : "agent");
      const promptApprovalContext: ApprovalRequestContext =
        approvalContextOverride
          ? approvalContextOverride
          : { ...approvalContext, initiator: resolvedInitiator };
      const approvalCorrelation: WorkflowApprovalCorrelation | undefined = correlation
        ? { ...correlation, approvalContext: promptApprovalContext }
        : undefined;
      let approved = false;
      try {
        approved = await options.requestApproval(
          call,
          decision,
          signal,
          approvalCorrelation,
          promptApprovalContext,
        );
      } catch {
        return denied(toolName, "APPROVAL_REQUEST_FAILED", "无法取得人工确认，未执行。", correlation);
      }
      if (signal.aborted) {
        return denied(toolName, "CANCELLED", "等待审批时操作已取消，未执行。", correlation);
      }
      if (!approved) {
        return denied(toolName, "USER_DENIED", "用户拒绝或审批已失效，未执行。", correlation);
      }
      approvedByHuman = true;
      let currentContext: WorkflowToolContext;
      try {
        currentContext = options.getContext();
      } catch {
        return denied(
          toolName,
          "APPROVAL_CONTEXT_CHANGED",
          "审批期间无法确认当前上下文，未执行。",
          correlation,
        );
      }
      const currentRunContext = snapshotLiveRunContext(options, currentContext);
      const mismatch = contextChangeDenial(
        toolName,
        liveRunContext,
        currentRunContext,
        correlation,
        isDelegation,
        "approval",
      );
      if (mismatch) return mismatch;
    }

    // 自动放行路径同样在返回前核对实时上下文，关闭 gate 与分发之间的 TOCTOU。
    let currentContext: WorkflowToolContext;
    try {
      currentContext = options.getContext();
    } catch {
      return denied(
        toolName,
        "APPROVAL_CONTEXT_CHANGED",
        "分发前无法确认当前上下文，旧确认失效，未执行。",
        correlation,
      );
    }
    const currentRunContext = snapshotLiveRunContext(options, currentContext);
    const dispatchMismatch = contextChangeDenial(
      toolName,
      liveRunContext,
      currentRunContext,
      correlation,
      isDelegation,
      "dispatch",
    );
    if (dispatchMismatch) return dispatchMismatch;

    const stale = approval.beforeDispatch(signal);
    if (stale) {
      const code = stale.failure?.code ?? "APPROVAL_INVALIDATED";
      return denied(toolName, code, stale.content || code, correlation);
    }
    const networkApproved =
      hasPublicNetworkTarget(request) &&
      (approvedByHuman || coveredByRunApproval);
    const allowedResult = (): WorkflowToolAuthorization => {
      if (networkApproved) markNetworkApproved(call);
      return {
        allowed: true,
        ...(networkApproved ? { networkApproved: true } : {}),
        ...(approvedByHuman ? { approvedByHuman: true } : {}),
      };
    };
    return {
      ...allowedResult(),
      verifyDispatch: () => {
        if (signal.aborted) {
          return denied(toolName, "CANCELLED", "分发前操作已取消，未执行。", correlation);
        }
        let latestContext: WorkflowToolContext;
        try {
          latestContext = options.getContext();
        } catch {
          return denied(
            toolName,
            "APPROVAL_CONTEXT_CHANGED",
            "分发前无法确认当前上下文，旧确认失效，未执行。",
            correlation,
          );
        }
        const latestRunContext = snapshotLiveRunContext(options, latestContext);
        const latestMismatch = contextChangeDenial(
          toolName,
          liveRunContext,
          latestRunContext,
          correlation,
          isDelegation,
          "dispatch",
        );
        if (latestMismatch) return latestMismatch;
        const latestStale = approval.beforeDispatch(signal);
        if (latestStale) {
          const code = latestStale.failure?.code ?? "APPROVAL_INVALIDATED";
          return denied(toolName, code, latestStale.content || code, correlation);
        }
        return allowedResult();
      },
    };
  }) as WorkflowToolAuthorizer;
  authorizer.captureRunContext = () => {
    const context = options.getContext();
    return snapshotLiveRunContext(options, context);
  };
  return authorizer;
}
