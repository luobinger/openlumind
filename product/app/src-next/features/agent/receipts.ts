/**
 * 统一工具回执模型（`executed` / `denied` / `invalid_arguments` / `failed` / `cancelled`）。
 * 约束：
 * - `denied`（含 `USER_DENIED` 与安全门禁拦截）必须标记 `attempted: false`；
 * - `cancelled` 绝不被误判为零测试假成功（`ok: false`）；
 * - 长日志裁剪只保留首条可行动错误（`extractFirstActionableError`）。
 */

import { TEXT_READ_TOOL_TYPES } from "./toolClassification";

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
  readonly mutatedPaths?: readonly string[];
  readonly fileSummary?: string;
  readonly raw?: unknown;
}

// Python 与 Rust 的 Anthropic 翻译器均按正文开头识别 harness 错误。拒绝可能只有业务码，
// 成功读取的文件也可能第一行就是 [ERROR]。仅在发送副本里消歧，不覆盖卡片或编辑证据。
const HARNESS_PREFIX = /^\s*\[(?:ERROR\]|BLOCKED|DENIED|interrupted\]|未执行\]|失败\]|不可用\]|TIMEOUT\]|WORKSPACE_GONE\]|tool-args-invalid\])/;

export function toolReceiptWireContent(name: string, receipt: ToolReceipt): string {
  const { content, status, readPage: page } = receipt;
  if (!receipt.ok || status !== "executed") {
    const marker = status === "denied" ? "[DENIED]" : status === "cancelled" ? "[interrupted]" : "[ERROR]";
    return content.startsWith(marker) ? content : `${marker} ${content || status}`;
  }
  const ambiguous = HARNESS_PREFIX.test(content);
  if (page && TEXT_READ_TOOL_TYPES.has(name) && (!page.complete || !page.totalLines || ambiguous)) {
    return JSON.stringify({ ...page, content });
  }
  if (ambiguous) return `〔工具输出〕\n${content}`;
  return content || JSON.stringify({ ok: receipt.ok, status });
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
  options?: {
    readonly raw?: unknown;
    readonly recheckRequired?: boolean;
    readonly mutated?: boolean;
    readonly changedFiles?: number;
    readonly mutatedPaths?: readonly string[];
    readonly fileSummary?: string;
  },
): ToolReceipt {
  return {
    operationId,
    toolName,
    status: "cancelled",
    attempted,
    ok: false,
    mutated: options?.mutated ?? false,
    argsSummary: summarizeToolArgs(args),
    firstError: extractFirstActionableError(partialLog) ?? "Cancelled",
    content: partialLog || "[CANCELLED] Operation cancelled.",
    failure: {
      attempted,
      code: "CANCELLED",
      message: "Operation cancelled",
    },
    ...(options?.recheckRequired ? { recheckRequired: true } : {}),
    ...(options?.changedFiles !== undefined
      ? { changedFiles: options.changedFiles }
      : {}),
    ...(options?.mutatedPaths?.length
      ? { mutatedPaths: [...options.mutatedPaths] }
      : {}),
    ...(options?.fileSummary ? { fileSummary: options.fileSummary } : {}),
    ...(options?.raw !== undefined ? { raw: options.raw } : {}),
  };
}

export function makeSuccessReceipt(
  operationId: string,
  toolName: string,
  args: unknown,
  content: string,
  options?: {
    readonly mutated?: boolean;
    readonly attempted?: boolean;
    readonly exitCode?: number | null;
    readonly recheckRequired?: boolean;
    readonly changedFiles?: number;
    readonly mutatedPaths?: readonly string[];
    readonly fileSummary?: string;
    readonly raw?: unknown;
  },
): ToolReceipt {
  return {
    operationId,
    toolName,
    status: "executed",
    attempted: options?.attempted ?? true,
    ok: true,
    mutated: options?.mutated ?? false,
    argsSummary: summarizeToolArgs(args),
    exitCode: options?.exitCode ?? null,
    firstError: null,
    content,
    ...(options?.recheckRequired ? { recheckRequired: true } : {}),
    ...(options?.changedFiles !== undefined
      ? { changedFiles: options.changedFiles }
      : {}),
    ...(options?.mutatedPaths?.length
      ? { mutatedPaths: [...options.mutatedPaths] }
      : {}),
    ...(options?.fileSummary ? { fileSummary: options.fileSummary } : {}),
    raw: options?.raw,
  };
}

export function makeFailedReceipt(
  operationId: string,
  toolName: string,
  args: unknown,
  code: string,
  message: string,
  options?: {
    readonly attempted?: boolean;
    readonly exitCode?: number | null;
    readonly mutated?: boolean;
    readonly recheckRequired?: boolean;
    readonly changedFiles?: number;
    readonly mutatedPaths?: readonly string[];
    readonly fileSummary?: string;
    readonly raw?: unknown;
  },
): ToolReceipt {
  const attempted = options?.attempted ?? true;
  return {
    operationId,
    toolName,
    status: "failed",
    attempted,
    ok: false,
    mutated: options?.mutated ?? false,
    argsSummary: summarizeToolArgs(args),
    exitCode: options?.exitCode ?? null,
    firstError: extractFirstActionableError(message),
    content: message,
    failure: {
      attempted,
      code,
      message,
    },
    ...(options?.recheckRequired ? { recheckRequired: true } : {}),
    ...(options?.changedFiles !== undefined
      ? { changedFiles: options.changedFiles }
      : {}),
    ...(options?.mutatedPaths?.length
      ? { mutatedPaths: [...options.mutatedPaths] }
      : {}),
    ...(options?.fileSummary ? { fileSummary: options.fileSummary } : {}),
    raw: options?.raw,
  };
}
