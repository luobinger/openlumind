/**
 * `test_flow` 七动作服务：参数门禁、项目存储、真实运行、基准比较与批量汇总。
 *
 * 该层不直接接触 IPC、DOM 或 Agent 工具。桌面端只负责把文件读写和自动化能力接到端口；
 * 模型传入的 app/device/dir/gif 等未实现选项会在这里产生副作用前拒绝。
 */

import {
  TEST_FLOW_ACTIONS,
  TestFlowError,
  validateTestFlowDescription,
  validateTestFlowName,
  validateTestFlowStepNumber,
  validateTestFlowSteps,
  type TestFlowAction,
  type TestFlowBaselineRecord,
  type TestFlowRecord,
  type TestFlowStep,
} from "./testFlowModel";
import {
  createTestFlowStore,
  type TestFlowListEntry,
  type TestFlowRemoveResult,
  type TestFlowStoragePort,
  type TestFlowStore,
} from "./testFlowStore";
import {
  runTestFlow,
  type TestFlowRunResult,
  type TestFlowStepExecutionResult,
  type TestFlowStepResult,
} from "./testFlowRunner";
import {
  testFlowApprovedRevision,
  testFlowStepHasApprovedNetwork,
  type TestFlowApprovedExecution,
  type TestFlowExistingState,
} from "./testFlowApprovedExecution";

export interface TestFlowRuntimePort {
  createTempDir(flowName: string): Promise<string>;
  cleanupTempDir(tempDir: string): Promise<void>;
  /** stepIndex 为 1 基步骤序号，与 baseline 路径和工具展示保持一致。 */
  executeStep: (
    step: TestFlowStep,
    ctx: {
      readonly tempDir: string;
      readonly signal?: AbortSignal;
      readonly flowName: string;
      readonly stepIndex: number;
      /** 仅当本次审批明确包含测试流内公网 URL 时由宿主置真。 */
      readonly networkApproved?: boolean;
    },
  ) => Promise<string | void | TestFlowStepExecutionResult>;
  setupHook?(tempDir: string): Promise<void>;
  assertHook?(results: readonly TestFlowStepResult[], tempDir: string): Promise<void>;
  captureBaseline: (
    step: TestFlowStep,
    ctx: {
      readonly signal?: AbortSignal;
      readonly flowName: string;
      readonly stepIndex: number;
    },
  ) => Promise<unknown>;
  compareBaseline: (
    expected: unknown,
    actual: unknown,
    ctx: {
      readonly signal?: AbortSignal;
      readonly flowName: string;
      readonly stepIndex: number;
      /** 完整步骤保留 threshold 等断言参数，由运行时决定实现或明确拒绝。 */
      readonly step: TestFlowStep;
    },
  ) => Promise<{ readonly equal: boolean; readonly diff?: string }>;
}

export interface TestFlowRequest {
  readonly action?: unknown;
  readonly [key: string]: unknown;
}

export interface TestFlowSuiteFlowResult {
  readonly name: string;
  readonly category: "passed" | "failed" | "skipped" | "notRun" | "cancelled";
  readonly ok: boolean;
  readonly run: TestFlowRunResult | null;
  readonly error?: string;
}

export interface TestFlowSuiteResult {
  readonly ok: boolean;
  readonly total: number;
  readonly passed: number;
  readonly failed: number;
  readonly skipped: number;
  readonly notRun: number;
  readonly cancelled: number;
  readonly stepTotals: {
    readonly passed: number;
    readonly failed: number;
    readonly skipped: number;
    readonly notRun: number;
    readonly cancelled: number;
  };
  readonly flows: readonly TestFlowSuiteFlowResult[];
}

export interface TestFlowActionResult {
  readonly ok: boolean;
  readonly action: TestFlowAction | "unknown";
  readonly code?: string;
  readonly content: string;
  readonly attempted: boolean;
  readonly mutated: boolean;
  readonly flows?: readonly TestFlowListEntry[];
  readonly flow?: TestFlowRecord;
  readonly step?: { readonly index: number; readonly step: TestFlowStep };
  readonly run?: TestFlowRunResult;
  readonly suite?: TestFlowSuiteResult;
  readonly baseline?: {
    readonly path: string;
    readonly record: TestFlowBaselineRecord;
    readonly overwritten: boolean;
  };
  readonly removed?: TestFlowRemoveResult;
}

export interface TestFlowExecuteContext {
  readonly workspaceRoot: string;
  readonly sessionId: string;
}

export interface TestFlowExecuteOptions {
  readonly signal?: AbortSignal;
  /** 面板发起时固定的会话与项目；执行器必须在授权前核对实时上下文。 */
  readonly context?: TestFlowExecuteContext;
  /** 本次审批明确覆盖了流程内公网 URL；缺省时 shell 必须断网。 */
  readonly networkApproved?: boolean;
  /**
   * 人工审批时冻结的目标状态。生产路径必须传入；领域服务会再核对实时状态，
   * 并只执行这份已批准快照，关闭预检后的替换窗口。
   */
  readonly approvedExecution?: TestFlowApprovedExecution;
}

export interface TestFlowService {
  readonly store: TestFlowStore;
  execute(
    request: TestFlowRequest,
    options?: TestFlowExecuteOptions,
  ): Promise<TestFlowActionResult>;
}

export interface CreateTestFlowServiceOptions {
  readonly projectRoot: string;
  readonly storePort: TestFlowStoragePort;
  readonly runtime: TestFlowRuntimePort;
  readonly now?: () => string;
  readonly createRunId?: () => string;
}

const NOOP_UNSUPPORTED = new Set(["app", "device", "dir"]);

interface TestFlowRunFacts {
  readonly tempDirCreated: boolean;
  readonly stepEntered: boolean;
}

function messageOf(error: unknown): string {
  return error instanceof Error && error.message ? error.message : String(error);
}

function actionOf(request: TestFlowRequest): TestFlowAction | null {
  const raw = String(request.action ?? "").trim().toLowerCase();
  return TEST_FLOW_ACTIONS.includes(raw as TestFlowAction) ? (raw as TestFlowAction) : null;
}

function failure(
  action: TestFlowAction | "unknown",
  code: string,
  content: string,
  extra: Partial<TestFlowActionResult> = {},
): TestFlowActionResult {
  return {
    ok: false,
    action,
    code,
    content,
    attempted: false,
    mutated: false,
    ...extra,
  };
}

function ensureBoolean(value: unknown, context: string): boolean {
  if (value === undefined) return false;
  if (typeof value !== "boolean") {
    throw new TestFlowError("TEST_FLOW_INVALID_REQUEST", `${context} 必须是布尔值。`);
  }
  return value;
}

function validateUnsupportedOptions(request: TestFlowRequest): void {
  for (const key of NOOP_UNSUPPORTED) {
    if (!(key in request) || request[key] === undefined) {
      continue;
    }
    throw new TestFlowError(
      "TEST_FLOW_UNSUPPORTED_ARGUMENT",
      `test_flow.${key} 当前未接真实执行能力，拒绝在无效果时假装支持。未执行。`,
    );
  }
  if (request.gif !== undefined) {
    if (typeof request.gif !== "boolean") {
      throw new TestFlowError("TEST_FLOW_INVALID_REQUEST", "test_flow.gif 必须是布尔值。");
    }
    if (request.gif) {
      throw new TestFlowError(
        "TEST_FLOW_UNSUPPORTED_ARGUMENT",
        "test_flow.gif=true 当前没有受控录制与编码端口，未执行。",
      );
    }
  }
}

function rejectUnexpectedKeys(
  request: TestFlowRequest,
  allowed: readonly string[],
): void {
  const known = new Set([
    "type",
    "action",
    "app",
    "device",
    "dir",
    "gif",
    ...allowed,
  ]);
  const extra = Object.keys(request).filter((key) => !known.has(key));
  if (extra.length > 0) {
    throw new TestFlowError(
      "TEST_FLOW_UNSUPPORTED_ARGUMENT",
      `test_flow 不接受字段：${extra.join(", ")}。未执行。`,
    );
  }
  if (request.type !== undefined && request.type !== "test_flow") {
    throw new TestFlowError("TEST_FLOW_UNSUPPORTED_ARGUMENT", "test_flow 的 type 必须是 test_flow。");
  }
}

function formatRun(result: TestFlowRunResult): string {
  const cleanup = result.cleanupExecuted
    ? "临时目录已清理"
    : result.cleanupError
      ? `临时目录清理失败（${result.cleanupResidualPath ?? "位置未知"}）：${result.cleanupError}`
      : result.tempDir === null
        ? "未创建临时目录"
        : "临时目录未清理";
  return `${result.ok ? "通过" : "失败"}：${result.passed}/${result.total} 通过，${result.failed} 失败，${result.skipped} 跳过，${result.notRun} 未运行，${result.cancelledSteps} 取消；${cleanup}。${result.error ? ` ${result.error}` : ""}`;
}

function approvalChanged(
  action: TestFlowAction,
  detail = "审批后目标流程、基准或批量列表已变化，旧确认失效，未执行。",
  extra: Partial<TestFlowActionResult> = {},
): TestFlowActionResult {
  return failure(action, "APPROVAL_CONTEXT_CHANGED", detail, extra);
}


export function createTestFlowService(
  options: CreateTestFlowServiceOptions,
): TestFlowService {
  const store = createTestFlowStore({
    projectRoot: options.projectRoot,
    port: options.storePort,
    ...(options.now ? { now: options.now } : {}),
  });
  const runtime = options.runtime;
  let runSequence = 0;
  const createRunId = options.createRunId ?? (() =>
    `testflow-${Date.now().toString(36)}-${(runSequence += 1).toString(36)}`);

  async function liveExistingState(
    name: string,
  ): Promise<TestFlowExistingState> {
    try {
      return {
        state: "valid",
        record: (await store.show(name)).record,
      };
    } catch (error) {
      if (error instanceof TestFlowError) {
        if (error.code === "TEST_FLOW_NOT_FOUND") {
          return { state: "missing" };
        }
        if (error.code === "TEST_FLOW_CORRUPT") {
          return { state: "corrupt", error: error.message };
        }
      }
      throw error;
    }
  }

  async function runRecord(
    record: TestFlowRecord,
    signal: AbortSignal | undefined,
    captureOnlyStep?: number,
    networkApproved = false,
    approvedExecution?: TestFlowApprovedExecution,
  ): Promise<{
    readonly result: TestFlowRunResult;
    readonly captured: unknown;
    readonly facts: TestFlowRunFacts;
  }> {
    let captured: unknown;
    let tempDirCreated = false;
    let stepEntered = false;
    const selectedSteps = captureOnlyStep === undefined
      ? record.steps
      : record.steps.slice(0, captureOnlyStep);
    const result = await runTestFlow(
      { name: record.name, steps: selectedSteps },
      {
        runId: createRunId(),
        ...(signal ? { signal } : {}),
        createTempDir: async (name) => {
          const tempDir = await runtime.createTempDir(name);
          if (typeof tempDir === "string" && tempDir.length > 0) {
            tempDirCreated = true;
          }
          return tempDir;
        },
        cleanupTempDir: (tempDir) => runtime.cleanupTempDir(tempDir),
        ...(runtime.setupHook ? { setupHook: (tempDir) => runtime.setupHook!(tempDir) } : {}),
        ...(runtime.assertHook
          ? { assertHook: (steps, tempDir) => runtime.assertHook!(steps, tempDir) }
          : {}),
        executeStep: async (step, ctx) => {
          stepEntered = true;
          const stepNumber = ctx.stepIndex + 1;
          if (captureOnlyStep === stepNumber) {
            if (step.type !== "assert_screenshot") {
              throw new TestFlowError(
                "TEST_FLOW_INVALID_REQUEST",
                `第 ${stepNumber} 步不是 assert_screenshot，不能采集基准。`,
              );
            }
            captured = await runtime.captureBaseline(step, {
              ...(ctx.signal ? { signal: ctx.signal } : {}),
              flowName: record.name,
              stepIndex: stepNumber,
            });
            return { status: "passed", detail: `已采集第 ${stepNumber} 步基准` };
          }
          if (step.type === "assert_screenshot") {
            const baseline = await store.readBaseline(record.name, stepNumber);
            if (!baseline) {
              throw new TestFlowError(
                "TEST_FLOW_BASELINE_MISSING",
                `test_flow「${record.name}」第 ${stepNumber} 步缺少基准；请先显式执行 baseline。`,
              );
            }
            const actual = await runtime.captureBaseline(step, {
              ...(ctx.signal ? { signal: ctx.signal } : {}),
              flowName: record.name,
              stepIndex: stepNumber,
            });
            const compared = await runtime.compareBaseline(baseline.snapshot, actual, {
              ...(ctx.signal ? { signal: ctx.signal } : {}),
              flowName: record.name,
              stepIndex: stepNumber,
              step,
            });
            if (!compared.equal) {
              throw new Error(
                `第 ${stepNumber} 步截图基准不一致${compared.diff ? `：${compared.diff}` : "。"}`,
              );
            }
            return { status: "passed", detail: compared.diff || `第 ${stepNumber} 步与基准一致` };
          }
          const stepNetworkApproved = approvedExecution
            ? testFlowStepHasApprovedNetwork(step, approvedExecution)
            : networkApproved;
          return runtime.executeStep(step, {
            tempDir: ctx.tempDir,
            ...(ctx.signal ? { signal: ctx.signal } : {}),
            flowName: record.name,
            stepIndex: stepNumber,
            ...(stepNetworkApproved ? { networkApproved: true } : {}),
          });
        },
      },
    );
    return {
      result,
      captured,
      facts: { tempDirCreated, stepEntered },
    };
  }

  async function execute(
    request: TestFlowRequest,
    runOptions: TestFlowExecuteOptions = {},
  ): Promise<TestFlowActionResult> {
    if (!request || typeof request !== "object" || Array.isArray(request)) {
      return failure(
        "unknown",
        "TEST_FLOW_INVALID_REQUEST",
        "test_flow 请求必须是对象，未执行。",
      );
    }
    const action = actionOf(request);
    if (!action) {
      return failure(
        "unknown",
        "TEST_FLOW_INVALID_ACTION",
        `不支持的 test_flow action「${String(request.action ?? "")}」；支持：${TEST_FLOW_ACTIONS.join(" / ")}。`,
      );
    }
    let attempted = false;
    let mutationAttempted = false;
    try {
      validateUnsupportedOptions(request);
      if (action === "save") {
        rejectUnexpectedKeys(request, ["name", "steps", "description", "overwrite"]);
        const name = validateTestFlowName(request.name);
        const description = validateTestFlowDescription(request.description);
        const steps = validateTestFlowSteps(request.steps);
        const overwrite = ensureBoolean(request.overwrite, "test_flow.overwrite");
        const approved = runOptions.approvedExecution;
        if (approved) {
          if (
            approved.action !== "save" ||
            approved.snapshot.kind !== "save"
          ) {
            return approvalChanged(action);
          }
          const liveSnapshot = {
            kind: "save" as const,
            name,
            description,
            steps,
            overwrite,
            existing: await liveExistingState(name),
          };
          if (
            testFlowApprovedRevision(liveSnapshot) !== approved.revision
          ) {
            return approvalChanged(
              action,
              "审批后保存目标或已有流程已变化，旧确认失效，未保存。",
            );
          }
        }
        attempted = true;
        mutationAttempted = true;
        const saved = await store.save({ name, description, steps }, overwrite);
        return {
          ok: true,
          action,
          content: `${saved.created ? "已保存" : "已覆盖"} test_flow「${name}」（${steps.length} 步）：${saved.path}`,
          attempted: true,
          mutated: true,
          flow: saved.record,
        };
      }
      if (action === "list") {
        rejectUnexpectedKeys(request, []);
        const listed = await store.list();
        const valid = listed.flows.filter((entry) => entry.valid).length;
        return {
          ok: true,
          action,
          content: `发现 ${listed.flows.length} 条 test_flow，其中 ${valid} 条可读、${listed.corruptCount} 条损坏。`,
          attempted: false,
          mutated: false,
          flows: listed.flows,
        };
      }
      if (action === "show") {
        rejectUnexpectedKeys(request, ["name", "step"]);
        const name = validateTestFlowName(request.name);
        const shown = await store.show(name);
        if (request.step !== undefined) {
          const index = validateTestFlowStepNumber(request.step, shown.record.steps.length, "test_flow.step");
          const step = shown.record.steps[index - 1]!;
          return {
            ok: true,
            action,
            content: JSON.stringify({ name, step: index, ...step }, null, 2),
            attempted: false,
            mutated: false,
            flow: shown.record,
            step: { index, step },
          };
        }
        return {
          ok: true,
          action,
          content: JSON.stringify(shown.record, null, 2),
          attempted: false,
          mutated: false,
          flow: shown.record,
        };
      }
      if (action === "run") {
        rejectUnexpectedKeys(request, ["name"]);
        if (runOptions.signal?.aborted) {
          return failure(action, "TEST_FLOW_CANCELLED", "test_flow 运行前已取消，未执行。");
        }
        const name = validateTestFlowName(request.name);
        const shown = await store.show(name);
        const approved = runOptions.approvedExecution;
        let record = shown.record;
        if (approved) {
          if (approved.action !== "run" || approved.snapshot.kind !== "run") {
            return approvalChanged(action);
          }
          if (
            approved.snapshot.record.name !== name ||
            testFlowApprovedRevision({
              kind: "run",
              record: shown.record,
            }) !== approved.revision
          ) {
            return approvalChanged(
              action,
              "审批后运行流程内容已变化，旧确认失效，未执行。",
            );
          }
          record = approved.snapshot.record;
        }
        const { result, facts } = await runRecord(
          record,
          runOptions.signal,
          undefined,
          runOptions.networkApproved === true,
          approved,
        );
        attempted = facts.tempDirCreated || facts.stepEntered;
        mutationAttempted = attempted;
        return {
          ok: result.ok,
          action,
          ...(result.ok ? {} : { code: result.cancelled ? "TEST_FLOW_CANCELLED" : "TEST_FLOW_RUN_FAILED" }),
          content: formatRun(result),
          attempted,
          mutated: mutationAttempted,
          flow: record,
          run: result,
        };
      }
      if (action === "baseline") {
        rejectUnexpectedKeys(request, ["name", "step", "overwrite"]);
        if (request.step === undefined) {
          throw new TestFlowError(
            "TEST_FLOW_INVALID_REQUEST",
            "baseline 必须显式指定 1 基 step，不能猜测要替换哪一个基准。",
          );
        }
        const name = validateTestFlowName(request.name);
        const overwrite = ensureBoolean(request.overwrite, "test_flow.overwrite");
        const shown = await store.show(name);
        const stepNumber = validateTestFlowStepNumber(
          request.step,
          shown.record.steps.length,
          "test_flow.step",
        );
        const existing = await store.readBaseline(name, stepNumber);
        const approved = runOptions.approvedExecution;
        let record = shown.record;
        let approvedExisting = existing;
        if (approved) {
          if (
            approved.action !== "baseline" ||
            approved.snapshot.kind !== "baseline" ||
            approved.snapshot.name !== name ||
            approved.snapshot.stepNumber !== stepNumber ||
            approved.snapshot.overwrite !== overwrite
          ) {
            return approvalChanged(action);
          }
          const liveSnapshot = {
            kind: "baseline" as const,
            name,
            stepNumber,
            overwrite,
            record: shown.record,
            existing,
          };
          if (
            testFlowApprovedRevision(liveSnapshot) !== approved.revision
          ) {
            return approvalChanged(
              action,
              "审批后流程步骤或目标基准已变化，旧确认失效，未执行。",
            );
          }
          record = approved.snapshot.record;
          approvedExisting = approved.snapshot.existing;
        }
        const step = record.steps[stepNumber - 1]!;
        if (step.type !== "assert_screenshot") {
          throw new TestFlowError(
            "TEST_FLOW_INVALID_REQUEST",
            `第 ${stepNumber} 步类型是 ${step.type}，只有 assert_screenshot 可以保存基准。`,
          );
        }
        if (approvedExisting && !overwrite) {
          throw new TestFlowError(
            "TEST_FLOW_ALREADY_EXISTS",
            `test_flow「${name}」第 ${stepNumber} 步基准已存在；替换必须显式传 overwrite=true。未执行流程。`,
          );
        }
        if (runOptions.signal?.aborted) {
          return failure(action, "TEST_FLOW_CANCELLED", "baseline 运行前已取消，未修改基准。");
        }
        const { result, captured, facts } = await runRecord(
          record,
          runOptions.signal,
          stepNumber,
          runOptions.networkApproved === true,
          approved,
        );
        attempted = facts.tempDirCreated || facts.stepEntered;
        if (!result.ok || runOptions.signal?.aborted) {
          return {
            ok: false,
            action,
            code: result.cancelled ? "TEST_FLOW_CANCELLED" : "TEST_FLOW_RUN_FAILED",
            content: `baseline 未写入。${formatRun(result)}`,
            attempted,
            mutated: mutationAttempted,
            flow: record,
            run: result,
          };
        }
        if (approved) {
          const afterRun = {
            kind: "baseline" as const,
            name,
            stepNumber,
            overwrite,
            record: (await store.show(name)).record,
            existing: await store.readBaseline(name, stepNumber),
          };
          if (
            testFlowApprovedRevision(afterRun) !== approved.revision
          ) {
            return approvalChanged(
              action,
              "基准采集期间流程或目标基准已变化，旧确认失效，未写入基准。",
              { attempted, mutated: mutationAttempted },
            );
          }
        }
        if (captured === undefined) {
          return {
            ok: false,
            action,
            code: "TEST_FLOW_BASELINE_MISSING",
            content: "流程已结束，但没有取得目标步骤的基准快照；未写入。",
            attempted,
            mutated: mutationAttempted,
            flow: record,
            run: result,
          };
        }
        mutationAttempted = true;
        const written = await store.writeBaseline(
          { name, step: stepNumber, snapshot: captured },
          overwrite,
        );
        return {
          ok: true,
          action,
          content: `${approvedExisting ? "已替换" : "已保存"} test_flow「${name}」第 ${stepNumber} 步基准：${written.path}`,
          attempted,
          mutated: mutationAttempted,
          flow: record,
          run: result,
          baseline: {
            path: written.path,
            record: written.record,
            overwritten: Boolean(approvedExisting),
          },
        };
      }
      if (action === "remove") {
        rejectUnexpectedKeys(request, ["name"]);
        if (runOptions.signal?.aborted) {
          return failure(
            action,
            "TEST_FLOW_CANCELLED",
            "test_flow 移除前已取消，未移入回收站。",
          );
        }
        const name = validateTestFlowName(request.name);
        const approved = runOptions.approvedExecution;
        if (approved) {
          if (
            approved.action !== "remove" ||
            approved.snapshot.kind !== "remove" ||
            approved.snapshot.name !== name
          ) {
            return approvalChanged(action);
          }
          const liveSnapshot = {
            kind: "remove" as const,
            name,
            existing: await liveExistingState(name),
          };
          if (
            testFlowApprovedRevision(liveSnapshot) !== approved.revision
          ) {
            return approvalChanged(
              action,
              "审批后待删除流程已变化，旧确认失效，未移入回收站。",
            );
          }
        }
        const removed = await store.remove(name, {
          ...(runOptions.signal ? { signal: runOptions.signal } : {}),
          onTrashStart: () => {
            attempted = true;
            mutationAttempted = true;
          },
        });
        if (runOptions.signal?.aborted) {
          return {
            ok: false,
            action,
            code: "TEST_FLOW_CANCELLED",
            content:
              `取消到达时 test_flow「${removed.name}」已进入回收站并完成，无法中途撤销：` +
              `${removed.path}${removed.restoreFrom ? `；可恢复位置：${removed.restoreFrom}` : ""}`,
            attempted,
            mutated: mutationAttempted,
            removed,
          };
        }
        return {
          ok: true,
          action,
          content: `已将 test_flow「${removed.name}」移入回收站：${removed.path}${removed.restoreFrom ? `；可恢复位置：${removed.restoreFrom}` : ""}`,
          attempted,
          mutated: mutationAttempted,
          removed,
        };
      }

      // run_all
      rejectUnexpectedKeys(request, []);
      const listed = await store.list();
      const approved = runOptions.approvedExecution;
      let suiteFlows = listed.flows;
      if (approved) {
        if (approved.action !== "run_all" || approved.snapshot.kind !== "run_all") {
          return approvalChanged(action);
        }
        if (
          testFlowApprovedRevision({
            kind: "run_all",
            flows: listed.flows,
          }) !== approved.revision
        ) {
          return approvalChanged(
            action,
            "审批后批量运行列表已变化，旧确认失效，未执行任何流程。",
          );
        }
        suiteFlows = approved.snapshot.flows;
      }
      if (suiteFlows.length === 0) {
        return failure(
          action,
          "TEST_FLOW_NO_FLOWS",
          "没有可运行的 test_flow，空目录不能作为验证通过证据。",
          {
            attempted: false,
            mutated: false,
            suite: {
              ok: false,
              total: 0,
              passed: 0,
              failed: 0,
              skipped: 0,
              notRun: 0,
              cancelled: 0,
              stepTotals: { passed: 0, failed: 0, skipped: 0, notRun: 0, cancelled: 0 },
              flows: [],
            },
          },
        );
      }

      const flows: TestFlowSuiteFlowResult[] = [];
      const totals = { passed: 0, failed: 0, skipped: 0, notRun: 0, cancelled: 0 };
      const steps = { passed: 0, failed: 0, skipped: 0, notRun: 0, cancelled: 0 };
      let stopped = false;
      for (const entry of suiteFlows) {
        if (runOptions.signal?.aborted) {
          stopped = true;
        }
        if (stopped) {
          totals.notRun += 1;
          flows.push({
            name: entry.name,
            category: "notRun",
            ok: false,
            run: null,
            error: "取消后未运行",
          });
          continue;
        }
        if (!entry.valid) {
          totals.failed += 1;
          flows.push({
            name: entry.name,
            category: "failed",
            ok: false,
            run: null,
            error: entry.error,
          });
          continue;
        }
        const { result, facts } = await runRecord(
          entry.record,
          runOptions.signal,
          undefined,
          runOptions.networkApproved === true,
          approved,
        );
        const flowAttempted = facts.tempDirCreated || facts.stepEntered;
        attempted = attempted || flowAttempted;
        mutationAttempted = mutationAttempted || flowAttempted;
        steps.passed += result.passed;
        steps.failed += result.failed;
        steps.skipped += result.skipped;
        steps.notRun += result.notRun;
        steps.cancelled += result.cancelledSteps;
        let category: TestFlowSuiteFlowResult["category"];
        if (result.cancelled) {
          category = "cancelled";
        } else if (result.ok) {
          category = "passed";
        } else if (
          result.passed === 0 &&
          result.failed === 0 &&
          result.notRun === 0 &&
          result.skipped === result.total &&
          result.skipped > 0
        ) {
          category = "skipped";
        } else {
          category = "failed";
        }
        totals[category] += 1;
        flows.push({
          name: entry.name,
          category,
          ok: result.ok,
          run: result,
          ...(result.ok ? {} : { error: result.error || "流程未通过" }),
        });
        if (result.cancelled) stopped = true;
      }
      const suite: TestFlowSuiteResult = {
        ok:
          totals.passed === suiteFlows.length &&
          totals.failed === 0 &&
          totals.skipped === 0 &&
          totals.notRun === 0 &&
          totals.cancelled === 0,
        total: suiteFlows.length,
        ...totals,
        stepTotals: steps,
        flows,
      };
      const sum = totals.passed + totals.failed + totals.skipped + totals.notRun + totals.cancelled;
      if (sum !== suite.total) {
        throw new TestFlowError(
          "TEST_FLOW_STORAGE_ERROR",
          `run_all 汇总不一致：分项 ${sum} 与总数 ${suite.total} 不符。`,
        );
      }
      const cleanupFailures = flows
        .filter((flow) => Boolean(flow.run?.cleanupError))
        .map((flow) => {
          const run = flow.run!;
          const residual = run.cleanupResidualPath ?? run.tempDir;
          return `${flow.name}: ${run.cleanupError}${residual ? `（残留路径：${residual}）` : ""}`;
        });
      const firstFailures = flows
        .filter((flow) => Boolean(flow.run?.firstFailure))
        .map((flow) => {
          const failure = flow.run!.firstFailure!;
          const stepPart = failure.stepIndex != null ? `第 ${failure.stepIndex} 步` : "";
          const typePart = failure.type ? `(${failure.type})` : "";
          return `${flow.name} [${failure.phase}${stepPart}${typePart}] ${failure.error}`;
        });
      const details: string[] = [];
      if (cleanupFailures.length > 0) {
        details.push(`清理失败（未清理）：${cleanupFailures.join("；")}。`);
      }
      if (!suite.ok && firstFailures.length > 0) {
        details.push(`首个失败：${firstFailures.join("；")}。`);
      }
      return {
        ok: suite.ok,
        action,
        ...(!suite.ok
          ? {
              code:
                totals.cancelled > 0 || runOptions.signal?.aborted
                  ? "TEST_FLOW_CANCELLED"
                  : totals.skipped === suite.total
                    ? "TEST_FLOW_ALL_SKIPPED"
                    : "TEST_FLOW_RUN_FAILED",
            }
          : {}),
        content:
          `${suite.ok ? "全部 test_flow 通过" : "test_flow 未全部通过"}：共 ${suite.total} 条（passed=${suite.passed}，failed=${suite.failed}，skipped=${suite.skipped}，notRun=${suite.notRun}，cancelled=${suite.cancelled}；步骤 ${steps.passed} 通过 / ${steps.failed} 失败 / ${steps.skipped} 跳过 / ${steps.notRun} 未运行 / ${steps.cancelled} 取消）。` +
          (details.length > 0 ? ` ${details.join(" ")}` : ""),
        attempted,
        mutated: mutationAttempted,
        suite,
      };
    } catch (error) {
      const code = error instanceof TestFlowError ? error.code : "TEST_FLOW_ERROR";
      return failure(action, code, messageOf(error), {
        attempted,
        mutated: mutationAttempted,
      });
    }
  }

  return { store, execute };
}
