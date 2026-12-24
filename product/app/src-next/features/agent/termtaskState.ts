/**
 * 终端任务（termtask）状态机分类。
 * - `not_started`（`termtaskStarting: true`）：命令已写入仍存活的 PTY、等待回显；
 *   不是执行失联，不锁死 `RESULT_UNKNOWN`，但 `ok: false`、判 `CHECK_UNAVAILABLE` 且阻止提前宣称完成；
 * - `recheckRequired` / `shell_exited` / `result == null` / 非 `not_started` 的 `completed === false`：
 *   真正执行失联/异常提前退出，触发 `isExecutionUnknown` -> `RESULT_UNKNOWN`。
 */

export interface TermtaskResultLike {
  readonly status?: string | null;
  readonly running?: boolean;
  readonly completed?: boolean;
  readonly termtaskStarting?: boolean;
  readonly shellExited?: boolean;
  readonly ok?: boolean;
  readonly exitCode?: number | null;
  readonly content?: string;
  readonly stdout?: string;
  readonly stderr?: string;
  readonly cancelled?: boolean;
  readonly recheckRequired?: boolean;
}

export type TermtaskClassificationKind = "starting" | "unknown" | "running" | "completed";

export interface TermtaskClassification {
  readonly kind: TermtaskClassificationKind;
  readonly termtaskStarting: boolean;
  readonly shellExited: boolean;
  readonly ok: boolean;
  readonly executionUnknown: boolean;
  readonly blocksCompletion: boolean;
  readonly checkReason: "CHECK_UNAVAILABLE" | "RESULT_UNKNOWN" | null;
}

/**
 * 判断回执是否处于终端启动等待态（`not_started`）。
 */
export function isTermtaskStarting(result: TermtaskResultLike | null | undefined): boolean {
  if (!result) {
    return false;
  }
  if (result.termtaskStarting === true) {
    return true;
  }
  return result.status === "not_started" && result.shellExited !== true;
}

/**
 * 判断执行结果是否属于失联/未知状态（`RESULT_UNKNOWN`）。
 * `not_started` 启动等待态走独立分支，绝不落入 `RESULT_UNKNOWN`。
 */
export function isExecutionUnknown(result: TermtaskResultLike | null | undefined): boolean {
  if (result == null) {
    return true;
  }
  if (result.recheckRequired === true) {
    return true;
  }
  if (result.shellExited === true || result.status === "shell_exited") {
    return true;
  }
  if (isTermtaskStarting(result)) {
    return false;
  }
  return result.completed === false || result.running === true;
}

/**
 * 归一化原始 termtask 回执字段，确保 `not_started` 与 `shell_exited` 语义一致。
 */
export function normalizeTermtaskResult<T extends TermtaskResultLike>(result: T): T & {
  termtaskStarting: boolean;
  shellExited: boolean;
  ok: boolean;
} {
  const starting = isTermtaskStarting(result);
  const shellExited = result.shellExited === true || result.status === "shell_exited";
  const recheckRequired = result.recheckRequired === true;
  const ok = starting || shellExited || recheckRequired ? false : result.ok === true;
  return {
    ...result,
    termtaskStarting: starting,
    shellExited,
    ok,
  };
}

/**
 * 对 termtask 回执做精确状态分类。
 */
export function classifyTermtaskResult(
  result: TermtaskResultLike | null | undefined,
): TermtaskClassification {
  if (result == null) {
    return {
      kind: "unknown",
      termtaskStarting: false,
      shellExited: false,
      ok: false,
      executionUnknown: true,
      blocksCompletion: true,
      checkReason: "RESULT_UNKNOWN",
    };
  }

  if (result.shellExited === true || result.status === "shell_exited") {
    return {
      kind: "unknown",
      termtaskStarting: false,
      shellExited: true,
      ok: false,
      executionUnknown: true,
      blocksCompletion: true,
      checkReason: "RESULT_UNKNOWN",
    };
  }

  if (result.recheckRequired === true) {
    return {
      kind: "unknown",
      termtaskStarting: false,
      shellExited: false,
      ok: false,
      executionUnknown: true,
      blocksCompletion: true,
      checkReason: "RESULT_UNKNOWN",
    };
  }

  if (isTermtaskStarting(result)) {
    return {
      kind: "starting",
      termtaskStarting: true,
      shellExited: false,
      ok: false,
      executionUnknown: false,
      blocksCompletion: true,
      checkReason: "CHECK_UNAVAILABLE",
    };
  }

  if (result.running === true) {
    return {
      kind: "running",
      termtaskStarting: false,
      shellExited: false,
      ok: result.ok === true,
      executionUnknown: false,
      blocksCompletion: true,
      checkReason: "CHECK_UNAVAILABLE",
    };
  }

  if (result.completed === false) {
    return {
      kind: "unknown",
      termtaskStarting: false,
      shellExited: false,
      ok: false,
      executionUnknown: true,
      blocksCompletion: true,
      checkReason: "RESULT_UNKNOWN",
    };
  }

  return {
    kind: "completed",
    termtaskStarting: false,
    shellExited: false,
    ok: result.ok !== false && (result.exitCode == null || result.exitCode === 0),
    executionUnknown: false,
    blocksCompletion: false,
    checkReason: null,
  };
}
