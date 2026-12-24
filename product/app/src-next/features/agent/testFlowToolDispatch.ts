import type { AgentToolCall } from "./evidenceLedger";
import {
  makeCancelledReceipt,
  makeDeniedReceipt,
  makeFailedReceipt,
  makeSuccessReceipt,
  type ToolReceipt,
} from "./receipts";
import {
  parseTestFlowArgs,
  type TestFlowToolCommand,
} from "./testFlowToolCapability";
import { TEST_FLOW_READ_ACTIONS } from "./toolClassification";

export interface TestFlowToolHandlerRequest {
  readonly operationId: string;
  readonly toolName: string;
  readonly call: AgentToolCall;
  readonly raw: Record<string, unknown>;
  readonly command: TestFlowToolCommand;
  readonly workspaceRoot: string | null;
  readonly sessionId: string | null;
  readonly signal: AbortSignal;
}

export interface TestFlowToolHandlerResult {
  readonly ok: boolean;
  readonly content: string;
  readonly code?: string;
  readonly denied?: boolean;
  readonly cancelled?: boolean;
  readonly attempted?: boolean;
  readonly mutated?: boolean;
  readonly changedFiles?: number;
  readonly mutatedPaths?: readonly string[];
  readonly fileSummary?: string;
  readonly recheckRequired?: boolean;
  readonly exitCode?: number | null;
  readonly testReport?: ToolReceipt["testReport"];
  readonly raw?: unknown;
}

function withResultFields(
  receipt: ToolReceipt,
  result: TestFlowToolHandlerResult,
): ToolReceipt {
  return {
    ...receipt,
    ...(result.mutated !== undefined ? { mutated: result.mutated } : {}),
    ...(result.changedFiles !== undefined
      ? { changedFiles: result.changedFiles }
      : {}),
    ...(result.mutatedPaths?.length
      ? { mutatedPaths: [...result.mutatedPaths] }
      : {}),
    ...(result.fileSummary ? { fileSummary: result.fileSummary } : {}),
    ...(result.exitCode !== undefined ? { exitCode: result.exitCode } : {}),
    ...(result.testReport !== undefined ? { testReport: result.testReport } : {}),
    ...(result.recheckRequired !== undefined
      ? { recheckRequired: result.recheckRequired }
      : {}),
    ...(result.raw !== undefined ? { raw: result.raw } : {}),
  };
}

/**
 * `test_flow` 的结构化分发端口。参数校验在调用宿主 handler 之前完成，
 * 因而缺宿主、参数不支持与能力拒绝都不会产生任何副作用。
 */
export async function dispatchTestFlowToolCall(options: {
  readonly handler?: (
    request: TestFlowToolHandlerRequest,
  ) => Promise<TestFlowToolHandlerResult>;
  readonly operationId: string;
  readonly toolName: string;
  readonly call: AgentToolCall;
  readonly raw: Record<string, unknown>;
  readonly workspaceRoot: string | null;
  readonly sessionId: string | null;
  readonly signal: AbortSignal;
}): Promise<ToolReceipt> {
  const {
    handler,
    operationId,
    toolName,
    call,
    raw,
    workspaceRoot,
    sessionId,
    signal,
  } = options;
  const parsed = parseTestFlowArgs(raw);
  if (!parsed.allowed) {
    return makeFailedReceipt(
      operationId,
      toolName,
      call,
      parsed.code,
      parsed.message,
      { attempted: false },
    );
  }
  if (!handler) {
    return makeFailedReceipt(
      operationId,
      toolName,
      call,
      "TEST_FLOW_UNAVAILABLE",
      "当前宿主没有可用的 test_flow 执行器，未执行。",
      { attempted: false },
    );
  }
  if (signal.aborted) {
    return makeCancelledReceipt(operationId, toolName, call, false, "test_flow 分发前已取消。");
  }

  const result = await handler({
    operationId,
    toolName,
    call,
    raw,
    command: parsed.command,
    workspaceRoot,
    sessionId,
    signal,
  });
  if (result.cancelled) {
    return withResultFields(
      makeCancelledReceipt(
        operationId,
        toolName,
        call,
        result.attempted ?? false,
        result.content,
      ),
      result,
    );
  }
  if (result.denied) {
    return makeDeniedReceipt(
      operationId,
      toolName,
      call,
      result.code ?? "TEST_FLOW_DENIED",
      result.content,
    );
  }
  if (!result.ok) {
    return withResultFields(
      makeFailedReceipt(
        operationId,
        toolName,
        call,
        result.code ?? "TEST_FLOW_FAILED",
        result.content,
        {
          attempted: result.attempted ?? true,
          exitCode: result.exitCode ?? null,
          raw: result.raw,
        },
      ),
      result,
    );
  }

  const mutated =
    result.mutated ?? !TEST_FLOW_READ_ACTIONS.has(parsed.command.action);
  return withResultFields(
    makeSuccessReceipt(operationId, toolName, call, result.content, {
      mutated,
      exitCode: result.exitCode ?? null,
      raw: result.raw,
    }),
    result,
  );
}
