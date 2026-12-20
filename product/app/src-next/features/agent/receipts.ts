/**
 * 统一工具回执模型（`executed` / `denied` / `invalid_arguments` / `failed` / `cancelled`）。
 * 约束：
 * - `denied`（含 `USER_DENIED` 与安全门禁拦截）必须标记 `attempted: false`；
 * - `cancelled` 绝不被误判为零测试假成功（`ok: false`）；
 * - 长日志裁剪只保留首条可行动错误（`extractFirstActionableError`）。
 */

export type ReceiptStatus = "executed" | "denied" | "invalid_arguments" | "failed" | "cancelled";

export interface ToolFailureInfo {
  readonly attempted: boolean;
  readonly code: string;
  readonly message?: string;
}

export interface ToolReceipt {
  readonly operationId: string;
  readonly toolName: string;
  readonly status: ReceiptStatus;
  readonly attempted: boolean;
  readonly ok: boolean;
  readonly mutated: boolean;
  readonly argsSummary: string;
  readonly exitCode?: number | null;
  readonly passedTests?: number;
  readonly artifactBytes?: number;
  readonly firstError: string | null;
  readonly content: string;
  readonly failure?: ToolFailureInfo;
  readonly termtaskStarting?: boolean;
  readonly shellExited?: boolean;
  readonly running?: boolean;
  readonly completed?: boolean;
  readonly truncated?: boolean;
  readonly readPage?: import("./readFilePage").ReadPage;
  readonly recheckRequired?: boolean;
  /** 交互提问取消等非执行失败状态；toolLoop 据此生成 cancelled 回执。 */
  readonly cancelled?: boolean;
  readonly actualUrl?: string;
  readonly browserUrl?: string;
  readonly buildId?: string;
  readonly stalePage?: boolean;
  readonly checkIssues?: number;
  readonly businessOk?: boolean;
  readonly assertions?: ReadonlyArray<{ ok?: boolean; passed?: boolean }>;
  readonly testReport?: {
    discovered: number;
    passed: number;
    failed: number;
    skipped?: number;
    reportComplete?: boolean;
  };
  readonly artifactVerified?: boolean;
  readonly changedFiles?: number;
  readonly raw?: unknown;
}

const ERROR_LINE_PATTERN =
  /(?:^|\s)(?:Error|TypeError|ReferenceError|SyntaxError|RangeError|AssertionError|IndentationError|FAIL(?:ED)?|error\[E\d+\]|error\s+TS\d+|ERR_[A-Z0-9_]+|\[ERROR\]|panicked at|Traceback)/i;

/**
 * 从长日志中提取首条可行动错误并裁剪至 `maxLen`，避免上下文被冗长堆栈淹没。
 */
export function extractFirstActionableError(log: string | null | undefined, maxLen = 240): string | null {
  const text = String(log ?? "").trim();
  if (!text) {
    return null;
  }
  const lines = text.split(/\r?\n/).map((line) => line.trim()).filter(Boolean);
  if (lines.length === 0) {
    return null;
  }
  const matched = lines.find((line) => ERROR_LINE_PATTERN.test(line)) ?? lines[0]!;
  return matched.length > maxLen ? `${matched.slice(0, maxLen - 1)}…` : matched;
}

/**
 * 生成安全的参数摘要（裁剪超长文本）。
 */
export function summarizeToolArgs(args: unknown, maxLen = 160): string {
  if (args == null) {
    return "{}";
  }
  if (typeof args === "string") {
    return args.length > maxLen ? `${args.slice(0, maxLen - 1)}…` : args;
  }
  try {
    const json = JSON.stringify(args);
    return json.length > maxLen ? `${json.slice(0, maxLen - 1)}…` : json;
  } catch {
    return "[unserializable args]";
  }
}

export function makeDeniedReceipt(
  operationId: string,
  toolName: string,
  args: unknown,
  code: string,
  message: string,
): ToolReceipt {
  return {
    operationId,
    toolName,
    status: "denied",
    attempted: false,
    ok: false,
    mutated: false,
    argsSummary: summarizeToolArgs(args),
    firstError: extractFirstActionableError(message),
    content: `[${code}] ${message}`,
    failure: {
      attempted: false,
      code,
      message,
    },
  };
}

export function makeInvalidArgumentsReceipt(
  operationId: string,
  toolName: string,
  args: unknown,
  message = "Tool call arguments are invalid or incomplete.",
): ToolReceipt {
  return {
    operationId,
    toolName,
    status: "invalid_arguments",
    attempted: false,
    ok: false,
    mutated: false,
    argsSummary: summarizeToolArgs(args),
    firstError: extractFirstActionableError(message),
    content: `[TOOL_CALL_ARGUMENTS_INVALID] ${message}`,
    failure: {
      attempted: false,
      code: "TOOL_CALL_ARGUMENTS_INVALID",
      message,
    },
  };
}

export function makeCancelledReceipt(
  operationId: string,
  toolName: string,
  args: unknown,
  attempted: boolean,
  partialLog = "",
): ToolReceipt {
  return {
    operationId,
    toolName,
    status: "cancelled",
    attempted,
    ok: false,
    mutated: false,
    argsSummary: summarizeToolArgs(args),
    firstError: extractFirstActionableError(partialLog) ?? "Cancelled",
    content: partialLog || "[CANCELLED] Operation cancelled.",
    failure: {
      attempted,
      code: "CANCELLED",
      message: "Operation cancelled",
    },
  };
}
