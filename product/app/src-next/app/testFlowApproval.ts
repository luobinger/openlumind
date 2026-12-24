/**
 * `test_flow` 审批前只读预检。
 *
 * 审批不能只看 `{action, name}`：运行、批量运行和基准动作会执行已保存流程里的
 * shell、键盘、鼠标与浏览器步骤。本模块在弹审批前读取并校验目标流程，生成完整
 * 操作说明；用户确认后再次读取并比对，流程被改写时使旧确认失效。
 */

import type {
  ApprovalInitiator,
  ApprovalRequestContext,
} from "../core/security/approvalContext";
import { isAbsoluteFsPath, normalizeFsPath } from "../core/security";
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
import type { AgentToolCall } from "../features/agent/evidenceLedger";
import {
  TestFlowError,
  validateTestFlowDescription,
  validateTestFlowName,
  validateTestFlowStepNumber,
  validateTestFlowSteps,
  type TestFlowRecord,
  type TestFlowStep,
} from "../features/workflow/testFlowModel";
import {
  attachApprovedTestFlowExecution,
  createTestFlowApprovedExecution,
  publicUrlTargetsOfTestFlowStep,
  readApprovedTestFlowExecution,
  type TestFlowApprovedExecution,
  type TestFlowExistingState,
} from "../features/workflow/testFlowApprovedExecution";
import {
  testFlowBaselinePath,
  testFlowDirectory,
  testFlowFilePath,
  type TestFlowListEntry,
} from "../features/workflow/testFlowStore";
import type {
  TestFlowRequest,
  TestFlowService,
} from "../features/workflow/testFlowService";
import { createWorkflowRunId } from "../features/workflow/workflowRunner";
import type {
  ToolApprovalPreparation,
  ToolAuthorization,
} from "../features/agent";

interface ApprovalSnapshot {
  readonly context: ApprovalRequestContext;
  readonly execution: TestFlowApprovedExecution;
}

type SnapshotResult =
  | { readonly allowed: true; readonly snapshot: ApprovalSnapshot }
  | { readonly allowed: false; readonly code: string; readonly message: string };

function messageOf(error: unknown): string {
  return error instanceof Error && error.message
    ? error.message
    : String(error);
}

function actionOf(request: TestFlowRequest): string {
  return String(request.action ?? "").trim().toLowerCase();
}

function booleanField(value: unknown, context: string): boolean {
  if (value === undefined) return false;
  if (typeof value !== "boolean") {
    throw new TestFlowError("TEST_FLOW_INVALID_REQUEST", `${context} 必须是布尔值。`);
  }
  return value;
}

function unique(values: readonly string[]): string[] {
  return [...new Set(values.filter((value) => value.trim()))];
}

function canonicalJson(value: unknown): string {
  const visit = (input: unknown): unknown => {
    if (Array.isArray(input)) return input.map(visit);
    if (input && typeof input === "object") {
      const record = input as Record<string, unknown>;
      return Object.fromEntries(
        Object.keys(record)
          .sort()
          .map((key) => [key, visit(record[key])]),
      );
    }
    return input;
  };
  try {
    return JSON.stringify(visit(value));
  } catch {
    return "";
  }
}

function requestFromCall(
  call: AgentToolCall,
): Record<string, unknown> {
  return Object.fromEntries(
    Object.entries(call as Record<string, unknown>).filter(
      ([key]) => key !== "type",
    ),
  );
}

function formatStep(step: TestFlowStep, index: number): string {
  const prefix = `${index + 1}. ${step.type}`;
  switch (step.type) {
    case "shell":
      return `${prefix}: ${step.command ?? ""}`;
    case "navigate":
      return `${prefix}: ${step.url ?? ""}`;
    case "type":
      return `${prefix}: ${JSON.stringify(step.text ?? "")}` +
        (step.interval_ms !== undefined ? `（间隔 ${step.interval_ms}ms）` : "");
    case "key":
      return `${prefix}: ${[
        ...(step.modifiers ?? []),
        step.key ?? "",
      ].filter(Boolean).join(" + ")}`;
    case "click":
      return `${prefix}: (${step.x ?? "?"}, ${step.y ?? "?"})` +
        (step.button ? ` ${step.button}` : "");
    case "move":
      return `${prefix}: (${step.x ?? "?"}, ${step.y ?? "?"})`;
    case "wait":
      return `${prefix}: ${step.ms ?? 0}ms`;
    case "wait_until":
      return `${prefix}: ${JSON.stringify(step.condition ?? "")}` +
        (step.timeout_ms !== undefined ? `（${step.timeout_ms}ms）` : "");
    case "assert_text":
      return `${prefix}: ${JSON.stringify(step.text ?? "")}` +
        (step.timeout_ms !== undefined ? `（${step.timeout_ms}ms）` : "");
    case "assert_screenshot":
      return `${prefix}` +
        (step.threshold !== undefined ? `（阈值 ${step.threshold}）` : "");
  }
}

function urlsOf(steps: readonly TestFlowStep[]): string[] {
  return unique(
    steps.flatMap((step) => publicUrlTargetsOfTestFlowStep(step)),
  );
}

function executableCommandsOf(steps: readonly TestFlowStep[]): string | undefined {
  const commands = steps.flatMap((step) =>
    step.type === "shell" && step.command ? [step.command] : [],
  );
  return commands.length > 0 ? commands.join("\n") : undefined;
}

function displayCommandOf(
  title: string,
  flows: readonly {
    readonly name: string;
    readonly steps: readonly TestFlowStep[];
  }[],
  notes: readonly string[] = [],
): string {
  const lines = [`[test_flow] ${title}`];
  for (const flow of flows) {
    lines.push(`流程「${flow.name}」：`);
    for (let index = 0; index < flow.steps.length; index += 1) {
      lines.push(`  ${formatStep(flow.steps[index]!, index)}`);
    }
  }
  for (const note of notes) lines.push(`注：${note}`);
  return lines.join("\n");
}

async function inspectExistingFlow(
  service: TestFlowService,
  name: string,
): Promise<
  | { readonly state: "missing" }
  | { readonly state: "valid"; readonly record: TestFlowRecord }
  | { readonly state: "corrupt"; readonly error: string }
> {
  try {
    return { state: "valid", record: (await service.store.show(name)).record };
  } catch (error) {
    if (error instanceof TestFlowError && error.code === "TEST_FLOW_NOT_FOUND") {
      return { state: "missing" };
    }
    if (error instanceof TestFlowError && error.code === "TEST_FLOW_CORRUPT") {
      return { state: "corrupt", error: error.message };
    }
    throw error;
  }
}

function existingState(
  existing: Awaited<ReturnType<typeof inspectExistingFlow>>,
): TestFlowExistingState {
  if (existing.state === "valid") {
    return { state: "valid", record: existing.record };
  }
  if (existing.state === "corrupt") {
    return { state: "corrupt", error: existing.error };
  }
  return { state: "missing" };
}

function failure(code: string, message: string): SnapshotResult {
  return { allowed: false, code, message };
}

const TEST_FLOW_UI_STEP_TYPES = new Set([
  "click",
  "move",
  "key",
  "type",
  "navigate",
  "assert_text",
  "assert_screenshot",
]);

const TEST_FLOW_CONSEQUENCE_SUMMARY =
  "拒绝或按 Esc 不会执行且零写入；运行中取消会终止在途步骤并尝试清理临时目录，清理失败将保留并展示残留路径，不会误报已清理。";

function testFlowNetworkSummary(urls: readonly string[]): string {
  return urls.length > 0
    ? `仅在本次确认后放行所列外部 URL（共 ${urls.length} 个），其余外网访问默认阻断。`
    : "默认断网隔离（无公网出网授权），命令沙箱默认禁止外网访问。";
}

function testFlowExecutionSandboxSummary(steps: readonly TestFlowStep[]): string {
  const hasShell = steps.some((step) => step.type === "shell");
  const hasUi = steps.some((step) => TEST_FLOW_UI_STEP_TYPES.has(step.type));
  if (hasShell && hasUi) {
    return "含 shell 步骤（强制工作区隔离沙箱与独立临时目录 .openlumind/flows/.runs，结束或取消后自动清理）及桌面/浏览器交互步骤（将作用于当前可见窗口）。";
  }
  if (hasShell) {
    return "shell 步骤强制在工作区隔离沙箱与独立临时目录（.openlumind/flows/.runs）内执行，结束或取消后自动清理。";
  }
  if (hasUi) {
    return "不包含 shell 命令；含桌面/浏览器交互步骤，将作用于当前可见窗口，并在 .openlumind/flows/.runs 管理临时目录。";
  }
  return "不包含 shell 命令或桌面交互，仅在独立临时目录（.openlumind/flows/.runs）内执行并尝试清理。";
}

async function buildSnapshot(
  service: TestFlowService,
  request: TestFlowRequest,
  workspaceRoot: string,
  initiator?: ApprovalInitiator,
): Promise<SnapshotResult> {
  const action = actionOf(request);
  const root = service.store.projectRoot;
  const flowDirectory = testFlowDirectory(root);
  const storageScope = [".openlumind/flows"];
  const initiatorField = initiator ? { initiator } : {};

  if (action === "list" || action === "show") {
    return failure(
      "TEST_FLOW_PREFLIGHT_UNEXPECTED",
      `${action} 是只读动作，不应进入人工审批预检。`,
    );
  }

  if (action === "save") {
    const name = validateTestFlowName(request.name);
    const description = validateTestFlowDescription(request.description);
    const steps = validateTestFlowSteps(request.steps);
    const overwrite = booleanField(request.overwrite, "test_flow.overwrite");
    const existing = await inspectExistingFlow(service, name);
    if (existing.state === "corrupt") {
      return failure(
        "TEST_FLOW_CORRUPT",
        `test_flow「${name}」记录损坏，拒绝覆盖：${existing.error}`,
      );
    }
    if (existing.state === "valid" && !overwrite) {
      return failure(
        "TEST_FLOW_ALREADY_EXISTS",
        `test_flow「${name}」已存在；覆盖必须显式传 overwrite=true。`,
      );
    }
    const target = testFlowFilePath(root, name);
    const command = executableCommandsOf(steps);
    const urls = urlsOf(steps);
    const approvedSnapshot = {
      kind: "save" as const,
      name,
      description,
      steps,
      overwrite,
      existing: existingState(existing),
    };
    return {
      allowed: true,
      snapshot: {
        context: {
          workspaceRoot,
          writeScope: storageScope,
          writeScopeExplicit: true,
          targets: [target],
          urls,
          ...initiatorField,
          readTargets: [],
          authorizationScope: overwrite
            ? `单次覆盖保存授权：仅允许覆盖写入流程「${name}」，不跨次复用，内容变动即失效。`
            : `单次保存授权：仅允许新建流程「${name}」，不执行流程步骤，不跨次复用。`,
          sandboxSummary: "纯文件保存动作，仅修改当前项目 .openlumind/flows 目录，不启动 shell 或桌面交互。",
          networkSummary: testFlowNetworkSummary(urls),
          consequenceSummary: TEST_FLOW_CONSEQUENCE_SUMMARY,
          ...(command ? { command } : {}),
          displayCommand: displayCommandOf(`保存 ${name}`, [{ name, steps }]),
        },
        execution: createTestFlowApprovedExecution(approvedSnapshot, urls),
      },
    };
  }

  if (action === "run") {
    const name = validateTestFlowName(request.name);
    const shown = await service.store.show(name);
    const target = testFlowFilePath(root, name);
    const steps = shown.record.steps;
    const command = executableCommandsOf(steps);
    const urls = urlsOf(steps);
    const approvedSnapshot = {
      kind: "run" as const,
      record: shown.record,
    };
    return {
      allowed: true,
      snapshot: {
        context: {
          workspaceRoot,
          writeScope: [],
          writeScopeExplicit: false,
          targets: [target, `${flowDirectory}/.runs`],
          urls,
          ...initiatorField,
          readTargets: [target],
          authorizationScope: `单次运行授权：仅运行流程「${name}」当前版本快照，不跨次复用；流程文件变动即失效。`,
          sandboxSummary: testFlowExecutionSandboxSummary(steps),
          networkSummary: testFlowNetworkSummary(urls),
          consequenceSummary: TEST_FLOW_CONSEQUENCE_SUMMARY,
          ...(command ? { command } : {}),
          displayCommand: displayCommandOf(`运行 ${name}`, [{ name, steps }]),
        },
        execution: createTestFlowApprovedExecution(approvedSnapshot, urls),
      },
    };
  }

  if (action === "baseline") {
    const name = validateTestFlowName(request.name);
    const overwrite = booleanField(request.overwrite, "test_flow.overwrite");
    const shown = await service.store.show(name);
    const stepNumber = validateTestFlowStepNumber(
      request.step,
      shown.record.steps.length,
      "test_flow.step",
    );
    const step = shown.record.steps[stepNumber - 1]!;
    if (step.type !== "assert_screenshot") {
      return failure(
        "TEST_FLOW_INVALID_REQUEST",
        `第 ${stepNumber} 步类型是 ${step.type}，只有 assert_screenshot 可以保存基准。`,
      );
    }
    const existing = await service.store.readBaseline(name, stepNumber);
    if (existing && !overwrite) {
      return failure(
        "TEST_FLOW_ALREADY_EXISTS",
        `test_flow「${name}」第 ${stepNumber} 步基准已存在；替换必须显式传 overwrite=true。`,
      );
    }
    const steps = shown.record.steps.slice(0, stepNumber);
    const baselinePath = testFlowBaselinePath(root, name, stepNumber);
    const flowPath = testFlowFilePath(root, name);
    const command = executableCommandsOf(steps);
    const urls = urlsOf(steps);
    const approvedSnapshot = {
      kind: "baseline" as const,
      name,
      stepNumber,
      overwrite,
      record: shown.record,
      existing,
    };
    return {
      allowed: true,
      snapshot: {
        context: {
          workspaceRoot,
          writeScope: [],
          writeScopeExplicit: false,
          targets: [
            flowPath,
            `${flowDirectory}/.runs`,
            baselinePath,
          ],
          urls,
          ...initiatorField,
          readTargets: [flowPath],
          authorizationScope: overwrite
            ? `单次覆盖基准授权：仅执行「${name}」前 ${stepNumber} 步并替换第 ${stepNumber} 步截图基准，不跨次复用。`
            : `单次基准采集授权：仅执行「${name}」前 ${stepNumber} 步并保存第 ${stepNumber} 步截图基准，不跨次复用。`,
          sandboxSummary: testFlowExecutionSandboxSummary(steps),
          networkSummary: testFlowNetworkSummary(urls),
          consequenceSummary: TEST_FLOW_CONSEQUENCE_SUMMARY,
          ...(command ? { command } : {}),
          displayCommand: displayCommandOf(
            `采集 ${name} 第 ${stepNumber} 步基准`,
            [{ name, steps }],
          ),
        },
        execution: createTestFlowApprovedExecution(approvedSnapshot, urls),
      },
    };
  }

  if (action === "remove") {
    const name = validateTestFlowName(request.name);
    const existing = await inspectExistingFlow(service, name);
    if (existing.state === "missing") {
      return failure(
        "TEST_FLOW_NOT_FOUND",
        `找不到 test_flow「${name}」，未执行删除。`,
      );
    }
    const target = testFlowFilePath(root, name);
    const approvedSnapshot = {
      kind: "remove" as const,
      name,
      existing: existingState(existing),
    };
    return {
      allowed: true,
      snapshot: {
        context: {
          workspaceRoot,
          writeScope: storageScope,
          writeScopeExplicit: true,
          targets: [target],
          urls: [],
          ...initiatorField,
          readTargets: [],
          authorizationScope: `单次删除授权：仅将流程「${name}」移入回收站（保留恢复路径），不跨次复用。`,
          sandboxSummary: "纯文件回收动作，仅操作当前项目 .openlumind/flows 目录，不启动 shell 或桌面交互。",
          networkSummary: testFlowNetworkSummary([]),
          consequenceSummary: TEST_FLOW_CONSEQUENCE_SUMMARY,
          displayCommand: `[test_flow] 删除 ${name}`,
        },
        execution: createTestFlowApprovedExecution(approvedSnapshot, []),
      },
    };
  }

  if (action === "run_all") {
    const listed = await service.store.list();
    if (listed.flows.length === 0) {
      return failure(
        "TEST_FLOW_NO_FLOWS",
        "没有可运行的 test_flow，空目录不能作为验证通过证据。",
      );
    }
    const valid = listed.flows.filter(
      (entry): entry is Extract<TestFlowListEntry, { valid: true }> => entry.valid,
    );
    if (valid.length === 0) {
      return failure(
        "TEST_FLOW_RUN_FAILED",
        "发现的 test_flow 均已损坏，没有任何可运行流程。",
      );
    }
    const steps = valid.flatMap((entry) => entry.record.steps);
    const command = executableCommandsOf(steps);
    const notes = listed.flows
      .filter((entry) => !entry.valid)
      .map((entry) => `损坏流程「${entry.name}」不会运行：${entry.error}`);
    const urls = urlsOf(steps);
    const approvedSnapshot = {
      kind: "run_all" as const,
      flows: listed.flows,
    };
    return {
      allowed: true,
      snapshot: {
        context: {
          workspaceRoot,
          writeScope: [],
          writeScopeExplicit: false,
          targets: [flowDirectory, `${flowDirectory}/.runs`],
          urls,
          ...initiatorField,
          readTargets: valid.map((entry) => testFlowFilePath(root, entry.name)),
          authorizationScope: `单次批量运行授权：仅运行当前快照中的 ${listed.flows.length} 条流程（${valid.length} 条有效），列表或内容变动即失效。`,
          sandboxSummary: testFlowExecutionSandboxSummary(steps),
          networkSummary: testFlowNetworkSummary(urls),
          consequenceSummary: TEST_FLOW_CONSEQUENCE_SUMMARY,
          ...(command ? { command } : {}),
          displayCommand: displayCommandOf(
            `批量运行 ${listed.flows.length} 条 test_flow`,
            valid.map((entry) => entry.record),
            notes,
          ),
        },
        execution: createTestFlowApprovedExecution(approvedSnapshot, urls),
      },
    };
  }

  return failure(
    "TEST_FLOW_INVALID_ACTION",
    `不支持的 test_flow action「${action}」，未执行。`,
  );
}

/**
 * 返回 `null` 表示无需额外审批预检（例如只读动作）。其他情况要么给出审批上下文
 * 和确认后的复核函数，要么在弹窗之前明确拒绝。
 */
export async function prepareTestFlowApproval(options: {
  readonly service: TestFlowService;
  readonly request: TestFlowRequest;
  readonly workspaceRoot: string;
  readonly call?: AgentToolCall;
  readonly initiator?: ApprovalInitiator;
  readonly runId?: string;
  readonly runContext?: WorkflowRunContext | WorkflowRunContextSnapshot;
  readonly getRunContext?: () =>
    | WorkflowRunContext
    | WorkflowRunContextSnapshot;
}): Promise<
  | (ToolApprovalPreparation & { readonly runId?: string })
  | null
> {
  const action = actionOf(options.request);
  if (action === "list" || action === "show") return null;
  const workspaceRoot = options.workspaceRoot.trim();
  if (!workspaceRoot || !isAbsoluteFsPath(workspaceRoot)) {
    return {
      allowed: false,
      code: "TEST_FLOW_CONTEXT_UNAVAILABLE",
      message: "test_flow 需要有效的绝对工作区路径，当前上下文无效，未执行。",
    };
  }

  let runContext = options.runContext;
  if (options.getRunContext) {
    try {
      runContext = options.getRunContext();
    } catch (error) {
      return {
        allowed: false,
        code: "TEST_FLOW_CONTEXT_UNAVAILABLE",
        message: `无法确认当前 test_flow 运行上下文：${messageOf(error)}。未执行。`,
      };
    }
  }

  const requestFingerprint = canonicalJson(options.request);
  if (
    options.call &&
    canonicalJson(requestFromCall(options.call)) !== requestFingerprint
  ) {
    return {
      allowed: false,
      code: "TEST_FLOW_PREFLIGHT_MISMATCH",
      message: "test_flow 预检请求与待审批调用不一致，未执行。",
    };
  }
  if (
    runContext &&
    normalizeFsPath(
      workflowRunContextFromSnapshot(runContext).workspaceRoot ?? "",
    ) !== normalizeFsPath(workspaceRoot)
  ) {
    return {
      allowed: false,
      code: "APPROVAL_CONTEXT_CHANGED",
      message: "test_flow 审批工作区与当前运行上下文不一致，未执行。",
    };
  }

  let initial: SnapshotResult;
  try {
    initial = await buildSnapshot(
      options.service,
      options.request,
      workspaceRoot,
      options.initiator,
    );
  } catch (error) {
    if (error instanceof TestFlowError) {
      return { allowed: false, code: error.code, message: error.message };
    }
    return {
      allowed: false,
      code: "TEST_FLOW_PREFLIGHT_FAILED",
      message: `test_flow 审批前校验失败：${messageOf(error)}`,
    };
  }
  if (!initial.allowed) return initial;

  const existing = options.call
    ? readPreparedWorkflowMetadata(options.call)
    : undefined;
  const runId =
    existing?.runId ??
    (typeof options.runId === "string" && options.runId.trim()
      ? options.runId.trim()
      : createWorkflowRunId());
  if (existing && existing.fingerprint !== requestFingerprint) {
    return {
      allowed: false,
      code: "APPROVAL_CONTEXT_CHANGED",
      message: "test_flow 预检结果已过期，请求与旧确认不一致，未执行。",
    };
  }
  if (options.call) {
    attachPreparedWorkflowMetadata(options.call, {
      runId,
      fingerprint: requestFingerprint,
      approvalContext: initial.snapshot.context,
      ...(runContext
        ? { runContext: workflowRunContextFromSnapshot(runContext) }
        : {}),
    });
    attachApprovedTestFlowExecution(
      options.call,
      initial.snapshot.execution,
    );
    const attached = readPreparedWorkflowMetadata(options.call);
    const attachedExecution = readApprovedTestFlowExecution(options.call);
    if (
      attached?.runId !== runId ||
      attached.fingerprint !== requestFingerprint ||
      attachedExecution?.revision !== initial.snapshot.execution.revision
    ) {
      return {
        allowed: false,
        code: "TEST_FLOW_CONTEXT_UNAVAILABLE",
        message: "无法固定本次 test_flow 审批上下文，未执行。",
      };
    }
  }

  const expectedRevision = initial.snapshot.execution.revision;
  const expectedUrls = JSON.stringify(
    initial.snapshot.execution.approvedUrls,
  );
  const expectedContext = JSON.stringify(initial.snapshot.context);
  return {
    allowed: true,
    runId,
    approvalContext: initial.snapshot.context,
    async beforeDispatch(signal: AbortSignal): Promise<ToolAuthorization> {
      if (signal.aborted) {
        return {
          allowed: false,
          code: "CANCELLED",
          message: "test_flow 在审批后、执行前已取消。",
        };
      }
      if (canonicalJson(options.request) !== requestFingerprint) {
        return {
          allowed: false,
          code: "APPROVAL_CONTEXT_CHANGED",
          message: "审批期间 test_flow 请求已变化，旧确认失效，未执行。",
        };
      }
      if (
        options.call &&
        canonicalJson(requestFromCall(options.call)) !== requestFingerprint
      ) {
        return {
          allowed: false,
          code: "APPROVAL_CONTEXT_CHANGED",
          message: "审批期间 test_flow 调用已变化，旧确认失效，未执行。",
        };
      }
      let current: SnapshotResult;
      try {
        current = await buildSnapshot(
          options.service,
          options.request,
          workspaceRoot,
          options.initiator,
        );
      } catch (error) {
        return {
          allowed: false,
          code: "APPROVAL_CONTEXT_CHANGED",
          message: `审批后无法重新校验 test_flow，旧确认失效：${messageOf(error)}`,
        };
      }
      if (!current.allowed) {
        return {
          allowed: false,
          code: "APPROVAL_CONTEXT_CHANGED",
          message: `审批后 test_flow 状态已变化，旧确认失效：${current.message}`,
        };
      }
      if (
        current.snapshot.execution.revision !== expectedRevision ||
        JSON.stringify(current.snapshot.execution.approvedUrls) !== expectedUrls ||
        JSON.stringify(current.snapshot.context) !== expectedContext
      ) {
        return {
          allowed: false,
          code: "APPROVAL_CONTEXT_CHANGED",
          message: "审批期间 test_flow 内容或目标状态已变化，旧确认失效，未执行。",
        };
      }
      if (runContext) {
        let liveRunContext = runContext;
        if (options.getRunContext) {
          try {
            liveRunContext = options.getRunContext();
          } catch (error) {
            return {
              allowed: false,
              code: "APPROVAL_CONTEXT_CHANGED",
              message: `审批后无法确认 test_flow 运行上下文：${messageOf(error)}。旧确认失效，未执行。`,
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
      }
      return { allowed: true };
    },
  };
}
