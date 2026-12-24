import type {
  TestFlowToolHandlerResult,
} from "../features/agent";
import type { TestFlowToolCommand } from "../features/agent/testFlowToolCapability";
import type {
  TestFlowActionResult,
  TestFlowRequest,
  TestFlowSuiteResult,
} from "../features/workflow/testFlowService";
import type { TestFlowRunResult } from "../features/workflow/testFlowRunner";
import type { ToolReceipt } from "../features/agent/receipts";

type TestReport = NonNullable<ToolReceipt["testReport"]>;

/** Agent 宿主上下文不能透传进领域请求，否则严格字段校验会误把 operationId 当成模型参数。 */
export function toTestFlowServiceRequest(
  command: TestFlowToolCommand,
): TestFlowRequest {
  return {
    action: command.action,
    ...(command.name !== undefined ? { name: command.name } : {}),
    ...(command.steps !== undefined ? { steps: command.steps } : {}),
    ...(command.description !== undefined
      ? { description: command.description }
      : {}),
    ...(command.overwrite !== undefined ? { overwrite: command.overwrite } : {}),
    ...(command.step !== undefined ? { step: command.step } : {}),
  };
}

function reportFromRun(run: TestFlowRunResult): TestReport {
  return {
    discovered: run.total,
    passed: run.passed,
    failed: run.failed + run.notRun + run.cancelledSteps,
    skipped: run.skipped,
    reportComplete:
      run.stepResults.length === run.total &&
      !run.cleanupError &&
      !run.cancelled,
  };
}

function reportFromSuite(suite: TestFlowSuiteResult): TestReport {
  return {
    discovered: suite.total,
    passed: suite.passed,
    failed: suite.failed + suite.notRun + suite.cancelled,
    skipped: suite.skipped,
    reportComplete:
      suite.flows.length === suite.total &&
      suite.cancelled === 0 &&
      suite.notRun === 0 &&
      suite.flows.every(
        (flow) =>
          !flow.run ||
          (flow.run.stepResults.length === flow.run.total &&
            !flow.run.cleanupError &&
            !flow.run.cancelled),
      ),
  };
}

function testReportOf(result: TestFlowActionResult): TestReport | undefined {
  if (result.suite) return reportFromSuite(result.suite);
  if (result.run) return reportFromRun(result.run);
  return undefined;
}

/**
 * 把领域层回执无损映射到 Agent 工具回执。
 * 失败且已经尝试执行时保留真实副作用状态，要求上层核查，不能把清理失败或部分运行写成未执行。
 */
export function toTestFlowToolHandlerResult(
  result: TestFlowActionResult,
): TestFlowToolHandlerResult {
  const testReport = testReportOf(result);
  return {
    ok: result.ok,
    ...(result.code === "TEST_FLOW_CANCELLED" ? { cancelled: true } : {}),
    content: result.content,
    ...(result.code ? { code: result.code } : {}),
    attempted: result.attempted,
    mutated: result.mutated,
    ...(result.attempted && !result.ok ? { recheckRequired: true } : {}),
    ...(testReport ? { testReport } : {}),
    raw: result,
  };
}
