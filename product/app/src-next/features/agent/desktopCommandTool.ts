import type { AgentToolCall } from "./evidenceLedger";
import { isNetworkApproved } from "../../core/security/internalCallMetadata";
import {
  makeCancelledReceipt,
  makeDeniedReceipt,
  makeFailedReceipt,
  makeInvalidArgumentsReceipt,
  makeSuccessReceipt,
  type ToolReceipt,
} from "./receipts";

export interface DesktopCommandTaskPort {
  readonly taskRunCapture: (args: {
    readonly cwd: string;
    readonly command: string;
    readonly timeoutSecs?: number | null;
    readonly sandbox?: boolean | null;
    readonly captureId?: number | null;
    readonly writeTargets?: string[];
    readonly writeScope?: string[] | null;
    readonly noNetwork?: boolean | null;
  }) => Promise<{
    readonly targetChanges?: readonly string[] | null;
    readonly effectiveTimeoutSecs: number;
    readonly spoolPaths: readonly string[];
    readonly code: number;
    readonly stdout: string;
    readonly stderr: string;
    readonly combined: string;
    readonly stdoutBytes: number;
    readonly stderrBytes: number;
    readonly truncated: boolean;
    readonly timedOut: boolean;
    readonly diagnostics: {
      readonly exitCode?: number | null;
      readonly signal?: string | null;
      readonly timedOut: boolean;
      readonly cancelled: boolean;
      readonly waitingForInput: boolean;
      readonly stdinProbeSecs?: number | null;
      readonly truncated: boolean;
      readonly outputBytes: number;
      readonly readError?: string | null;
    };
    readonly cancelled: boolean;
    readonly sandbox: string;
    readonly sandboxDenied: boolean;
    readonly sandboxBroken: boolean;
  }>;
  readonly taskCancelCapture?: (args: { readonly captureId: number }) => Promise<boolean>;
}

export interface HandleDesktopCommandToolOptions {
  readonly operationId: string;
  readonly toolName: string;
  readonly call: AgentToolCall;
  readonly raw: Record<string, unknown>;
  readonly signal: AbortSignal;
  readonly tasks: DesktopCommandTaskPort;
  readonly resolvePath: (rawPath: string | undefined) => string | null;
}

let captureSequence = 0;

/** 生成可安全穿过 JSON/IPC 且不会与同毫秒调用冲突的命令取消编号。 */
export function createCaptureId(now = Date.now()): number {
  captureSequence = (captureSequence + 1) % 1000;
  return now * 1000 + captureSequence;
}

function pickString(
  call: Record<string, unknown>,
  ...keys: string[]
): string | undefined {
  for (const key of keys) {
    const value = call[key];
    if (typeof value === "string" && value.trim()) return value.trim();
  }
  return undefined;
}

function normalizeWriteScope(
  value: unknown,
): string[] | undefined | "invalid" {
  if (value === undefined || value === null) return undefined;
  if (
    !Array.isArray(value) ||
    value.some((item) => typeof item !== "string" || !item.trim())
  ) {
    return "invalid";
  }
  return value.map((item) => item.trim());
}

function readWriteScope(
  raw: Record<string, unknown>,
): string[] | undefined | "invalid" {
  const hasCamel = raw.writeScope !== undefined;
  const hasSnake = raw.write_scope !== undefined;
  if (!hasCamel && !hasSnake) return undefined;
  if (
    hasCamel &&
    hasSnake &&
    JSON.stringify(raw.writeScope) !== JSON.stringify(raw.write_scope)
  ) {
    return "invalid";
  }
  return normalizeWriteScope(hasCamel ? raw.writeScope : raw.write_scope);
}

function formatError(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function isPreSpawnBlocked(message: string): boolean {
  return /\[BLOCKED\]|没执行|fail-closed|未执行/i.test(message);
}

/**
 * 执行真实前台命令，并把 AbortSignal 接到 Rust 的 capture 取消端口。
 * 沙箱不可用、写范围非法或启动失败都必须保持零启动；取消后等待最终 TaskRunResult。
 */
export async function handleDesktopCommandTool(
  options: HandleDesktopCommandToolOptions,
): Promise<ToolReceipt> {
  const {
    operationId,
    toolName,
    call,
    raw,
    signal,
    tasks,
  } = options;
  const command = pickString(raw, "command", "cmd");
  if (!command) {
    return makeInvalidArgumentsReceipt(
      operationId,
      toolName,
      call,
      "missing required argument: command",
    );
  }
  const resolvedCwd = options.resolvePath(pickString(raw, "cwd") ?? ".");
  if (!resolvedCwd) {
    return makeFailedReceipt(
      operationId,
      toolName,
      call,
      "NO_WORKSPACE",
      "未打开工作区，无法确定命令执行目录 cwd。",
      { attempted: false },
    );
  }
  const writeTargets = normalizeWriteScope(raw.writeTargets);
  if (writeTargets === "invalid") {
    return makeInvalidArgumentsReceipt(operationId, toolName, call, "writeTargets 必须是字符串数组。");
  }
  const writeScope = readWriteScope(raw);
  if (writeScope === "invalid") {
    return makeInvalidArgumentsReceipt(
      operationId,
      toolName,
      call,
      "writeScope 必须是非空字符串数组。",
    );
  }
  const timeoutSecs =
    typeof raw.timeoutSecs === "number"
      ? raw.timeoutSecs
      : typeof raw.timeout_secs === "number"
        ? raw.timeout_secs
        : null;
  const captureId = createCaptureId();
  let cancelRequest: Promise<boolean> | undefined;
  let cancelRequested = false;

  const requestCancel = () => {
    if (cancelRequested) return;
    cancelRequested = true;
    if (tasks.taskCancelCapture) {
      cancelRequest = Promise.resolve()
        .then(() => tasks.taskCancelCapture!({ captureId }))
        .catch(() => false);
    }
  };
  signal.addEventListener("abort", requestCancel, { once: true });
  if (signal.aborted) {
    signal.removeEventListener("abort", requestCancel);
    return makeCancelledReceipt(
      operationId,
      toolName,
      call,
      false,
      "aborted before command dispatch",
    );
  }

  try {
    const res = await tasks.taskRunCapture({
      cwd: resolvedCwd,
      command,
      timeoutSecs,
      // 模型/工具参数不得关闭命令沙箱；沙箱策略只能由宿主决定。
      sandbox: true,
      captureId,
      // 未获得用户对公网地址的明确许可时必须断网；回环地址仍由 Rust 沙箱放行。
      noNetwork: !isNetworkApproved(call),
      ...(writeTargets?.length ? { writeTargets } : {}),
      ...(writeScope !== undefined ? { writeScope } : {}),
    });
    if (cancelRequest) await cancelRequest;

    if (res.sandboxDenied) {
      return makeDeniedReceipt(
        operationId,
        toolName,
        call,
        "SANDBOX_DENIED",
        res.stderr ||
          res.combined ||
          "命令被桌面端沙箱策略拒绝执行。",
      );
    }
    if (res.sandboxBroken) {
      return makeFailedReceipt(
        operationId,
        toolName,
        call,
        "SANDBOX_BROKEN",
        res.stderr ||
          res.combined ||
          "桌面端沙箱未能可靠应用，结果不可信，请先核查再继续。",
        { attempted: true, mutated: true, recheckRequired: true, raw: res },
      );
    }
    if (res.cancelled || signal.aborted || cancelRequested) {
      return makeCancelledReceipt(
        operationId,
        toolName,
        call,
        true,
        res.combined || "command cancelled",
        { mutated: true, raw: res, recheckRequired: true },
      );
    }
    if (!res.sandbox || res.sandbox.trim().toLowerCase() === "none") {
      return makeFailedReceipt(
        operationId,
        toolName,
        call,
        "SANDBOX_BROKEN",
        "桌面端回执未声明有效沙箱，命令结果不可信，请先核查再继续。",
        { attempted: true, mutated: true, recheckRequired: true, raw: res },
      );
    }
    // 缺少后验快照不能用声明列表或 exit 0 充当变更证明。
    const changes = res.targetChanges;
    const evidence = writeTargets?.length && Array.isArray(changes) &&
      changes.every((path) => typeof path === "string" && writeTargets.includes(path))
      ? { changedFiles: changes.length, mutatedPaths: changes,
          fileSummary: changes.length ? `声明目标变更：${changes.join("、")}` : "声明目标内容未变化" }
      : undefined;
    const ok = res.code === 0 && !res.timedOut;
    const output =
      res.combined ||
      res.stdout ||
      res.stderr ||
      `(exit ${res.code})`;
    if (!ok) {
      return makeFailedReceipt(
        operationId,
        toolName,
        call,
        res.timedOut ? "TIMEOUT" : "NON_ZERO_EXIT",
        output,
        {
          attempted: true,
          exitCode: res.code,
          mutated: true,
          ...evidence,
          recheckRequired: res.timedOut || (!!writeTargets?.length && !evidence),
          raw: res,
        },
      );
    }
    return makeSuccessReceipt(operationId, toolName, call, output, {
      mutated: true,
      ...evidence,
      exitCode: res.code,
      raw: res,
    });
  } catch (error) {
    if (cancelRequest) await cancelRequest;
    const message = formatError(error);
    if (signal.aborted || cancelRequested) {
      return makeCancelledReceipt(
        operationId,
        toolName,
        call,
        true,
        message || "command cancelled",
        { mutated: true, recheckRequired: true },
      );
    }
    if (isPreSpawnBlocked(message)) {
      return makeFailedReceipt(
        operationId,
        toolName,
        call,
        "SANDBOX_BLOCKED",
        message,
        { attempted: false },
      );
    }
    return makeFailedReceipt(
      operationId,
      toolName,
      call,
      "IPC_ERROR",
      message,
      { attempted: true, mutated: true, recheckRequired: true },
    );
  } finally {
    signal.removeEventListener("abort", requestCancel);
  }
}
