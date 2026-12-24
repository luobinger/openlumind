/**
 * Workflow Agent 顶层审批预检。
 *
 * 顶层调用参数只有 `script`，真正的命令、URL、写入范围与委派约束藏在步骤里。
 * 本模块必须在安全门禁之前解析并校验完整定义，生成稳定 runId 与可展示上下文；
 * 用户确认后再次解析并核对脚本与运行上下文，随后才登记运行级授权令牌。
 */

import { isAbsoluteFsPath, normalizeFsPath } from "../core/security";
import type {
  ApprovalDelegationContext,
  ApprovalInitiator,
  ApprovalRequestContext,
} from "../core/security/approvalContext";
import {
  attachPreparedWorkflowMetadata,
  readPreparedWorkflowMetadata,
} from "../core/security/internalCallMetadata";
import {
  checkWorkflowRunContext,
  type WorkflowRunContext,
  type WorkflowRunContextSnapshot,
  workflowRunContextFromSnapshot,
} from "../core/security/workflowRunContext";
import type {
  ToolApprovalPreparation,
  ToolAuthorization,
} from "../features/agent";
import type { AgentToolCall } from "../features/agent/evidenceLedger";
import { extractUrlsFromText } from "../features/agent/toolCallProfile";
import {
  formatWorkflowJournalStorageErrorMessage,
  isWorkflowJournalStorageErrorCode,
  resolveWorkflowJournalRpcCode,
  type WorkflowPendingCheckResult,
  type WorkflowPendingWorkspaceRun,
} from "../features/workflow/workflowJournal";
import {
  verifyWorkflowSourceFile,
  type WorkflowSourceFileBinding,
} from "../features/workflow/workflowLoader";
import {
  WorkflowValidationError,
  parseWorkflowDefinition,
  type WorkflowDefinition,
  type WorkflowStepSpec,
} from "../features/workflow/workflowParser";
import {
  createWorkflowRunId,
  type WorkflowStepExecutor,
} from "../features/workflow/workflowRunner";
import { registerWorkflowRunApproval } from "./workflowApprovalRegistry";
import {
  validateWorkflowDefinitionPreflight,
  validateWorkflowStepPreflight,
} from "./workflowStepPreflight";

const ALLOWED_WORKFLOW_KEYS = new Set(["type", "script", "args"]);

export interface PrepareWorkflowApprovalOptions {
  readonly call: AgentToolCall;
  readonly script: string;
  readonly args?: Readonly<Record<string, unknown>>;
  readonly workspaceRoot: string;
  readonly executor?: WorkflowStepExecutor;
  /** 运行开始时冻结的上下文；每个步骤执行时由 workflowToolGuard 再核对。 */
  readonly runContext?: WorkflowRunContext | WorkflowRunContextSnapshot;
  /** 顶层确认后重新捕获实时上下文，用于关闭审批期间上下文变化。 */
  readonly getRunContext?: () =>
    | WorkflowRunContext
    | WorkflowRunContextSnapshot;
  /** 顶层审批前与分发前复查工作区未决冲突，冲突时禁止弹出执行审批。 */
  readonly checkPendingConflict?: (
    runContext: WorkflowRunContextSnapshot,
  ) => Promise<WorkflowPendingCheckResult>;
  /** 磁盘 YAML 源文件绑定；修改或无法读取时作废旧确认与内存快照。 */
  readonly sourceFile?: WorkflowSourceFileBinding;
  /** 读取当前内存脚本，防止等待审批期间草稿被改写后仍沿用旧确认。 */
  readonly getCurrentScript?: () => string;
  /** 审批发起方标识（面板或 Agent），防止弹窗误标来源。 */
  readonly initiator?: ApprovalInitiator;
  readonly runId?: string;
}

export type WorkflowApprovalCheckResult =
  | Extract<ToolAuthorization, { readonly allowed: true }>
  | (Extract<ToolAuthorization, { readonly allowed: false }> & {
      readonly pendingRuns?: readonly WorkflowPendingWorkspaceRun[];
    });

export type WorkflowApprovalPreparation =
  | (Extract<ToolApprovalPreparation, { readonly allowed: true }> & {
      readonly runId: string;
      readonly approvalContext: ApprovalRequestContext;
      readonly beforeDispatch: (
        signal: AbortSignal,
        approvedByHuman?: boolean,
      ) => Promise<WorkflowApprovalCheckResult>;
    })
  | (Extract<ToolApprovalPreparation, { readonly allowed: false }> & {
      readonly pendingRuns?: readonly WorkflowPendingWorkspaceRun[];
    });

interface WorkflowPreflightSnapshot {
  readonly definition: WorkflowDefinition;
  readonly approvalContext: ApprovalRequestContext;
  readonly fingerprint: string;
}

type SnapshotResult =
  | { readonly allowed: true; readonly snapshot: WorkflowPreflightSnapshot }
  | { readonly allowed: false; readonly code: string; readonly message: string };

function messageOf(error: unknown): string {
  return error instanceof Error && error.message
    ? error.message
    : String(error);
}

function codeOf(error: unknown, fallback: string): string {
  if (
    error &&
    typeof error === "object" &&
    "code" in error &&
    typeof (error as { code?: unknown }).code === "string"
  ) {
    return (error as { code: string }).code;
  }
  return fallback;
}

function isPlainRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function unique(values: readonly string[]): string[] {
  const out: string[] = [];
  for (const value of values) {
    const text = value.trim();
    if (text && !out.includes(text)) out.push(text);
  }
  return out;
}

function commandOfStep(step: WorkflowStepSpec): string | undefined {
  const kind = step.kind.trim().toLowerCase();
  if (kind === "run") {
    return step.command?.trim() || undefined;
  }
  if (kind === "check") {
    const command = step.command?.trim();
    if (command) return command;
    const expr = step.expr?.trim() ?? "";
    if (
      !expr ||
      expr.startsWith("browser:") ||
      expr.startsWith("machine:") ||
      /^https?:\/\//i.test(expr)
    ) {
      return undefined;
    }
    return expr;
  }
  return undefined;
}

function urlsOfStep(step: WorkflowStepSpec): string[] {
  const sources = [
    step.command,
    step.expr,
    step.prompt,
  ].filter((value): value is string => typeof value === "string" && value.length > 0);
  return unique(sources.flatMap((value) => extractUrlsFromText(value)));
}

function targetsOfStep(step: WorkflowStepSpec): string[] {
  return unique([...step.writeTargets]);
}

function readTargetsOfStep(step: WorkflowStepSpec): string[] {
  const kind = step.kind.trim().toLowerCase();
  if (kind !== "read" && kind !== "read_file" && kind !== "file_read") {
    return [];
  }
  const target = (step.command || step.expr || "").trim();
  return target ? [target] : [];
}

function stepMayWriteWorkspace(step: WorkflowStepSpec): boolean {
  if (commandOfStep(step)) return true;
  const kind = step.kind.trim().toLowerCase();
  if (kind === "delegate" || kind === "subagent") return step.writable;
  return (
    kind === "browser" ||
    kind === "browser_navigate" ||
    kind === "browser_eval" ||
    kind === "browser_check"
  );
}

function combinedWriteScope(
  definition: WorkflowDefinition,
): Pick<ApprovalRequestContext, "writeScope" | "writeScopeExplicit"> {
  const mutatingSteps = definition.steps.filter(stepMayWriteWorkspace);
  if (mutatingSteps.some((step) => !step.writeScopeExplicit)) {
    return { writeScope: [], writeScopeExplicit: false };
  }
  if (mutatingSteps.length > 0) {
    return {
      writeScope: unique(
        mutatingSteps.flatMap((step) => [...step.writeScope]),
      ),
      writeScopeExplicit: true,
    };
  }
  if (definition.writeScopeExplicit) {
    return {
      writeScope: unique([...definition.writeScope]),
      writeScopeExplicit: true,
    };
  }
  return { writeScope: [], writeScopeExplicit: false };
}

function combinedDelegation(
  steps: readonly WorkflowStepSpec[],
): ApprovalDelegationContext | undefined {
  const delegates = steps.filter((step) => {
    const kind = step.kind.trim().toLowerCase();
    return kind === "delegate" || kind === "subagent";
  });
  if (delegates.length === 0) return undefined;
  const roles = unique(
    delegates
      .map((step) => step.role ?? "")
      .filter((role) => Boolean(role)),
  );
  const scopes = unique(delegates.flatMap((step) => [...step.scope]));
  const isolation = unique(
    delegates
      .map((step) => step.isolation ?? "")
      .filter((value) => Boolean(value)),
  );
  return {
    ...(roles.length > 0 ? { role: roles.join(", ") } : {}),
    scope: scopes,
    writable: delegates.some((step) => step.writable),
    ...(isolation.length > 0 ? { isolation: isolation.join(", ") } : {}),
  };
}

function formatScope(
  step: WorkflowStepSpec,
): string {
  if (!step.writeScopeExplicit) return "未声明（按整工作区可写）";
  if (step.writeScope.length === 0) return "显式空（工作区内零可写目录）";
  return `[${step.writeScope.join(", ")}]`;
}

function displayWorkflow(
  definition: WorkflowDefinition,
  approvalContext: ApprovalRequestContext,
): string {
  const lines = [`[workflow] ${definition.name}`];
  if (definition.description) lines.push(`说明：${definition.description}`);
  for (let index = 0; index < definition.steps.length; index += 1) {
    const step = definition.steps[index]!;
    const kind = step.kind.trim().toLowerCase();
    lines.push(`${index + 1}. ${step.id}（${step.name}，kind=${kind}）`);
    const command = commandOfStep(step);
    if (command) lines.push(`   命令：${command}`);
    if (step.command && !command) lines.push(`   脚本/参数：${step.command}`);
    if (step.expr && !command) lines.push(`   表达式：${step.expr}`);
    if (
      (kind === "read" || kind === "read_file" || kind === "file_read") &&
      (step.command || step.expr)
    ) {
      lines.push(`   读取路径：${(step.command || step.expr || "").trim()}`);
    }
    if (step.prompt) lines.push(`   委派提示：${step.prompt}`);
    if (step.template) lines.push(`   报告模板：${step.template}`);
    if (step.writeTargets.length > 0) {
      lines.push(`   写入目标：${step.writeTargets.join(", ")}`);
    }
    if (stepMayWriteWorkspace(step)) {
      lines.push(`   写入范围：${formatScope(step)}`);
    }
    const urls = urlsOfStep(step);
    if (urls.length > 0) lines.push(`   外部 URL：${urls.join(", ")}`);
    if (kind === "delegate" || kind === "subagent") {
      lines.push(
        `   委派约束：role=${step.role ?? "未指定"}，scope=[${step.scope.join(", ")}]，writable=${step.writable ? "是" : "否"}${
          step.isolation ? `，isolation=${step.isolation}` : ""
        }`,
      );
    }
  }
  if (approvalContext.command) {
    lines.push("实际进入命令门禁的命令：");
    lines.push(approvalContext.command);
  }
  return lines.join("\n");
}

function buildApprovalContext(
  definition: WorkflowDefinition,
  workspaceRoot: string,
  initiator?: ApprovalInitiator,
): ApprovalRequestContext {
  const commands = unique(
    definition.steps
      .map(commandOfStep)
      .filter((value): value is string => Boolean(value)),
  );
  const urls = unique(
    definition.steps.flatMap((step) => urlsOfStep(step)),
  );
  const targets = unique(
    definition.steps.flatMap((step) => targetsOfStep(step)),
  );
  const readTargets = unique(
    definition.steps.flatMap((step) => readTargetsOfStep(step)),
  );
  if (commands.length > 0 && !targets.includes(".")) {
    // Workflow 命令步骤统一在项目根目录执行；把真实 cwd 纳入顶层上下文，
    // 使运行级审批可以覆盖步骤画像中的 cwd，而不是每步重复确认。
    targets.push(".");
  }
  const scope = combinedWriteScope(definition);
  const delegation = combinedDelegation(definition.steps);
  const authorizationScope =
    "单次运行授权：仅覆盖本次 Workflow 运行所列命令、目标与写入范围，不跨运行复用；脚本文件、草稿、会话、项目或安全策略变化即失效。";
  const sandboxSummary =
    commands.length > 0
      ? "命令步骤强制在当前工作区隔离沙箱内执行（不可由参数关闭），写入受声明的 writeScope 与工作区边界约束。"
      : delegation
        ? "子智能体委派按声明的 role、scope 与可写属性隔离执行，不可突破工作区与安全门禁。"
        : "本次不包含终端命令，仅在当前工作区路径受限执行。";
  const networkSummary =
    urls.length > 0
      ? `仅在本次确认后放行所列外部 URL（共 ${urls.length} 个），其余外网访问默认阻断。`
      : "默认断网隔离（无公网出网授权），命令沙箱默认禁止外网访问。";
  const consequenceSummary =
    "拒绝或按 Esc 不会派发且零写入；若执行中途取消或失联导致终态未知（RESULT_UNKNOWN），系统不会自动重跑，将保留阻断并要求通过「工作流核查」人工核对磁盘后收束。";
  const context: ApprovalRequestContext = {
    workspaceRoot,
    writeScope: scope.writeScope,
    writeScopeExplicit: scope.writeScopeExplicit,
    targets,
    urls,
    ...(initiator ? { initiator } : {}),
    readTargets,
    authorizationScope,
    sandboxSummary,
    networkSummary,
    consequenceSummary,
    ...(commands.length > 0 ? { command: commands.join("\n") } : {}),
    ...(commands.length > 0 ? { commands: Object.freeze([...commands]) } : {}),
    ...(delegation ? { delegation } : {}),
  };
  return Object.freeze({
    ...context,
    writeScope: Object.freeze([...context.writeScope]),
    targets: Object.freeze([...context.targets]),
    urls: Object.freeze([...context.urls]),
    readTargets: Object.freeze([...readTargets]),
    ...(delegation
      ? {
          delegation: Object.freeze({
            ...delegation,
            scope: Object.freeze([...delegation.scope]),
          }),
        }
      : {}),
    displayCommand: displayWorkflow(definition, context),
  });
}

function workflowFingerprint(
  script: string,
  args: Readonly<Record<string, unknown>>,
): string {
  return JSON.stringify([script, args]);
}

function validateDefinition(
  definition: WorkflowDefinition,
  executor: WorkflowStepExecutor | undefined,
): { readonly allowed: true } | { readonly allowed: false; readonly code: string; readonly message: string } {
  const preflight = validateWorkflowDefinitionPreflight(definition);
  if (!preflight.allowed) return preflight;
  if (!executor) return { allowed: true };
  try {
    executor.validateRun?.();
    for (const step of definition.steps) {
      const stepCheck = validateWorkflowStepPreflight(step);
      if (!stepCheck.allowed) return stepCheck;
      executor.validateStep?.(step);
    }
  } catch (error) {
    return {
      allowed: false,
      code: codeOf(error, "WORKFLOW_STEP_PREFLIGHT_DENIED"),
      message: `${messageOf(error)} 未执行。`,
    };
  }
  return { allowed: true };
}

async function buildSnapshot(options: {
  readonly script: string;
  readonly args: Readonly<Record<string, unknown>>;
  readonly workspaceRoot: string;
  readonly executor?: WorkflowStepExecutor;
  readonly initiator?: ApprovalInitiator;
}): Promise<SnapshotResult> {
  let definition: WorkflowDefinition;
  try {
    definition = parseWorkflowDefinition(options.script);
  } catch (error) {
    if (error instanceof WorkflowValidationError) {
      return {
        allowed: false,
        code: error.code,
        message: `${error.message} 未执行。`,
      };
    }
    return {
      allowed: false,
      code: "INVALID_WORKFLOW",
      message: `Workflow 定义无效：${messageOf(error)}。未执行。`,
    };
  }
  const validation = validateDefinition(definition, options.executor);
  if (!validation.allowed) return validation;
  const approvalContext = buildApprovalContext(
    definition,
    options.workspaceRoot,
    options.initiator,
  );
  return {
    allowed: true,
    snapshot: {
      definition,
      approvalContext,
      fingerprint: workflowFingerprint(options.script, options.args),
    },
  };
}

/**
 * 顶层预检入口。返回 `allowed=false` 时不得进入安全门禁、审批或分发。
 */
export async function prepareWorkflowApproval(
  options: PrepareWorkflowApprovalOptions,
): Promise<WorkflowApprovalPreparation> {
  const call = options.call;
  const extra = Object.keys(call).filter(
    (key) => !ALLOWED_WORKFLOW_KEYS.has(key),
  );
  if (extra.length > 0) {
    return {
      allowed: false,
      code: "UNSUPPORTED_WORKFLOW_ARGUMENT",
      message: `workflow 只接受 script 与 args，收到多余参数：${extra.join(", ")}。未执行。`,
    };
  }
  if (typeof options.script !== "string" || !options.script.trim()) {
    return {
      allowed: false,
      code: "MISSING_WORKFLOW_SCRIPT",
      message: "workflow.script 必须是非空声明式 JSON/YAML 文本。未执行。",
    };
  }
  const args =
    options.args !== undefined
      ? options.args
      : call.args !== undefined
        ? call.args
        : {};
  if (!isPlainRecord(args)) {
    return {
      allowed: false,
      code: "INVALID_WORKFLOW_ARGS",
      message: "workflow.args 必须是对象。未执行。",
    };
  }
  const workspaceRoot = options.workspaceRoot.trim();
  if (!workspaceRoot || !isAbsoluteFsPath(workspaceRoot)) {
    return {
      allowed: false,
      code: "WORKFLOW_CONTEXT_UNAVAILABLE",
      message: "Workflow 需要有效的绝对工作区路径，当前上下文无效，未执行。",
    };
  }

  let runContext = options.runContext;
  if (options.getRunContext) {
    try {
      runContext = options.getRunContext();
    } catch (error) {
      return {
        allowed: false,
        code: "WORKFLOW_CONTEXT_UNAVAILABLE",
        message: `无法确认当前 Workflow 运行上下文：${messageOf(error)}。未执行。`,
      };
    }
  }

  const initial = await buildSnapshot({
    script: options.script,
    args,
    workspaceRoot,
    executor: options.executor,
    initiator: options.initiator,
  });
  if (!initial.allowed) return initial;

  const existing = readPreparedWorkflowMetadata(call);
  const runId =
    existing?.runId ??
    (typeof options.runId === "string" && options.runId.trim()
      ? options.runId.trim()
      : createWorkflowRunId());
  const expectedContext = initial.snapshot.approvalContext;
  const expectedFingerprint = initial.snapshot.fingerprint;
  const expectedRunContext = runContext
    ? workflowRunContextFromSnapshot(runContext)
    : undefined;
  if (
    expectedRunContext &&
    normalizeFsPath(expectedRunContext.workspaceRoot ?? "") !==
      normalizeFsPath(workspaceRoot)
  ) {
    return {
      allowed: false,
      code: "APPROVAL_CONTEXT_CHANGED",
      message: "Workflow 审批工作区与当前运行上下文不一致，未执行。",
    };
  }
  if (existing && existing.fingerprint !== expectedFingerprint) {
    return {
      allowed: false,
      code: "APPROVAL_CONTEXT_CHANGED",
      message: "Workflow 预检结果已过期，脚本或参数与旧确认不一致，未执行。",
    };
  }
  const runPendingCheck = async (
    targetContext: WorkflowRunContextSnapshot,
    action: string,
  ): Promise<
    | {
        readonly allowed: false;
        readonly code: string;
        readonly message: string;
        readonly pendingRuns?: readonly WorkflowPendingWorkspaceRun[];
      }
    | undefined
  > => {
    if (!options.checkPendingConflict) return undefined;
    try {
      const pendingCheck = await options.checkPendingConflict(targetContext);
      if (pendingCheck.blocked) {
        const code = pendingCheck.code ?? "WORKFLOW_JOURNAL_PENDING_CONFLICT";
        const message =
          pendingCheck.message ??
          "检测到工作区存在未决运行冲突（WORKFLOW_JOURNAL_PENDING_CONFLICT），已禁止执行。";
        return {
          allowed: false,
          code,
          message,
          ...(pendingCheck.runs?.length ? { pendingRuns: pendingCheck.runs } : {}),
        };
      }
      return undefined;
    } catch (error) {
      const code = resolveWorkflowJournalRpcCode(
        error,
        "WORKFLOW_JOURNAL_UNAVAILABLE",
      );
      const detail = messageOf(error);
      return {
        allowed: false,
        code,
        message: isWorkflowJournalStorageErrorCode(code)
          ? formatWorkflowJournalStorageErrorMessage(code, detail, action)
          : `Workflow ${action}失败（${code}）：${detail}；已停止真实分发。`,
      };
    }
  };
  const verifySourceUnchanged = async (
    phase: "preflight" | "dispatch",
  ): Promise<
    | {
        readonly allowed: false;
        readonly code: string;
        readonly message: string;
      }
    | undefined
  > => {
    const prefix = phase === "dispatch" ? "审批期间" : "审批前";
    if (options.getCurrentScript) {
      let liveScript: string;
      try {
        liveScript = options.getCurrentScript();
      } catch (error) {
        return {
          allowed: false,
          code: "APPROVAL_CONTEXT_CHANGED",
          message: `${prefix}无法确认当前 Workflow 脚本（${messageOf(error)}），旧确认失效，未执行。`,
        };
      }
      if (liveScript !== options.script) {
        return {
          allowed: false,
          code: "APPROVAL_CONTEXT_CHANGED",
          message: `${prefix}内存 Workflow 脚本已变化，旧确认失效，未执行。`,
        };
      }
    }
    if (options.sourceFile) {
      const checked = await verifyWorkflowSourceFile(options.sourceFile);
      if (!checked.valid) {
        return {
          allowed: false,
          code: checked.code,
          message: checked.message,
        };
      }
    }
    return undefined;
  };
  const sourceBlockedBeforeApproval = await verifySourceUnchanged("preflight");
  if (sourceBlockedBeforeApproval) return sourceBlockedBeforeApproval;
  if (expectedRunContext) {
    const blockedBeforeApproval = await runPendingCheck(
      expectedRunContext,
      "审批前预检持久化日志",
    );
    if (blockedBeforeApproval) return blockedBeforeApproval;
  }
  attachPreparedWorkflowMetadata(call, {
    runId,
    fingerprint: expectedFingerprint,
    approvalContext: expectedContext,
    ...(expectedRunContext ? { runContext: expectedRunContext } : {}),
  });
  const attached = readPreparedWorkflowMetadata(call);
  if (
    attached?.runId !== runId ||
    attached.fingerprint !== expectedFingerprint
  ) {
    return {
      allowed: false,
      code: "WORKFLOW_CONTEXT_UNAVAILABLE",
      message: "无法固定本次 Workflow 审批上下文，未执行。",
    };
  }

  return {
    allowed: true,
    runId,
    approvalContext: expectedContext,
    async beforeDispatch(
      signal: AbortSignal,
      approvedByHuman = false,
    ): Promise<ToolAuthorization> {
      if (signal.aborted) {
        return {
          allowed: false,
          code: "CANCELLED",
          message: "Workflow 在审批后、执行前已取消，未执行。",
        };
      }

      const currentScript =
        typeof call.script === "string" ? call.script : "";
      const currentArgs = isPlainRecord(call.args) ? call.args : {};
      if (
        currentScript !== options.script ||
        workflowFingerprint(currentScript, currentArgs) !==
          expectedFingerprint
      ) {
        return {
          allowed: false,
          code: "APPROVAL_CONTEXT_CHANGED",
          message: "审批期间 Workflow 脚本或参数已变化，旧确认失效，未执行。",
        };
      }

      const current = await buildSnapshot({
        script: currentScript,
        args: currentArgs,
        workspaceRoot,
        executor: options.executor,
        initiator: options.initiator,
      });
      if (!current.allowed) {
        return {
          allowed: false,
          code: "APPROVAL_CONTEXT_CHANGED",
          message: `审批后 Workflow 预检失败，旧确认失效：${current.message}`,
        };
      }
      if (
        current.snapshot.fingerprint !== expectedFingerprint ||
        JSON.stringify(current.snapshot.approvalContext) !==
          JSON.stringify(expectedContext)
      ) {
        return {
          allowed: false,
          code: "APPROVAL_CONTEXT_CHANGED",
          message: "审批期间 Workflow 内容、范围或目标状态已变化，旧确认失效，未执行。",
        };
      }
      const sourceBlockedBeforeDispatch = await verifySourceUnchanged("dispatch");
      if (sourceBlockedBeforeDispatch) return sourceBlockedBeforeDispatch;

      if (runContext) {
        let liveRunContext = runContext;
        if (options.getRunContext) {
          try {
            liveRunContext = options.getRunContext();
          } catch (error) {
            return {
              allowed: false,
              code: "APPROVAL_CONTEXT_CHANGED",
              message: `审批后无法确认 Workflow 运行上下文：${messageOf(error)}。旧确认失效，未执行。`,
            };
          }
        }
        const checked = checkWorkflowRunContext(runContext, liveRunContext);
        if (!checked.allowed) {
          return {
            allowed: false,
            code: checked.code,
            message: checked.message,
          };
        }
        const blockedBeforeDispatch = await runPendingCheck(
          checked.snapshot,
          "分发前复核持久化日志",
        );
        if (blockedBeforeDispatch) return blockedBeforeDispatch;
        if (approvedByHuman) {
          registerWorkflowRunApproval({
            runId,
            approvalContext: expectedContext,
            runContext: checked.snapshot,
          });
        }
      }
      return { allowed: true };
    },
  };
}
