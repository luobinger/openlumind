/**
 * 终端面板侧 `termtask` 运行态视图模型（脱离 React，独立于 `features/agent/*`）。
 * - 明确区分 `starting`（`not_started`）、`running`、`completed`、`failed`、`shell_exited`；
 * - 严禁将 `not_started` 启动等待态误标为异常失败，亦不将未知退出码（`null`）误报为成功（`0`）。
 */

export type TermtaskStateKind =
  | "idle"
  | "starting"
  | "running"
  | "completed"
  | "failed"
  | "shell_exited";

export type TermtaskBadgeTone = "muted" | "accent" | "success" | "warning" | "danger";

export interface TermtaskStatusInput {
  readonly status?: string | null;
  readonly running?: boolean;
  readonly completed?: boolean;
  readonly termtaskStarting?: boolean;
  readonly shellExited?: boolean;
  readonly ok?: boolean;
  readonly exitCode?: number | null;
  readonly signal?: string | null;
  readonly reason?: string | null;
  readonly cancelled?: boolean;
  readonly command?: string | null;
}

export interface TermtaskStatusView {
  readonly kind: TermtaskStateKind;
  readonly label: string;
  readonly detail: string;
  readonly tone: TermtaskBadgeTone;
  readonly isActive: boolean;
  readonly isError: boolean;
  readonly blocksCompletion: boolean;
  readonly exitCode: number | null;
  readonly signal: string | null;
}

const IDLE_STATUS: TermtaskStatusView = Object.freeze({
  kind: "idle",
  label: "就绪",
  detail: "交互终端就绪，等待命令输入",
  tone: "muted",
  isActive: false,
  isError: false,
  blocksCompletion: false,
  exitCode: null,
  signal: null,
});

export function isTermtaskNotStarted(input: TermtaskStatusInput | null | undefined): boolean {
  if (!input) {
    return false;
  }
  if (input.shellExited === true || input.status === "shell_exited") {
    return false;
  }
  if (input.termtaskStarting === true) {
    return true;
  }
  return input.status === "not_started" || input.status === "starting";
}

function formatExitDetail(
  exitCode: number | null,
  signal: string | null,
  reason: string | null,
): string {
  const parts: string[] = [];
  if (exitCode !== null) {
    parts.push(`退出码 ${exitCode}`);
  } else if (signal) {
    parts.push(`信号 ${signal}`);
  } else {
    parts.push("退出状态未知");
  }
  if (reason) {
    parts.push(reason);
  }
  return parts.join(" · ");
}

/**
 * 将后端/命令回执归一化为终端状态条可读视图。
 */
export function resolveTermtaskStatus(
  input: TermtaskStatusInput | null | undefined,
): TermtaskStatusView {
  if (!input) {
    return IDLE_STATUS;
  }

  const exitCode = typeof input.exitCode === "number" ? input.exitCode : null;
  const signal = input.signal ?? null;
  const reason = input.reason ?? null;
  const cmdHint = input.command ? `（${input.command}）` : "";

  if (input.shellExited === true || input.status === "shell_exited") {
    return Object.freeze({
      kind: "shell_exited",
      label: "Shell 异常退出",
      detail: `终端会话已断开：${formatExitDetail(exitCode, signal, reason)}`,
      tone: "danger",
      isActive: false,
      isError: true,
      blocksCompletion: true,
      exitCode,
      signal,
    });
  }

  if (isTermtaskNotStarted(input)) {
    return Object.freeze({
      kind: "starting",
      label: "启动等待中",
      detail: `命令已写入 PTY，等待首个回显${cmdHint}`,
      tone: "warning",
      isActive: true,
      isError: false,
      blocksCompletion: true,
      exitCode: null,
      signal: null,
    });
  }

  if (input.running === true || input.status === "running" || input.completed === false) {
    return Object.freeze({
      kind: "running",
      label: "执行中",
      detail: input.command ? `正在执行：${input.command}` : "后台命令执行中",
      tone: "accent",
      isActive: true,
      isError: false,
      blocksCompletion: true,
      exitCode: null,
      signal: null,
    });
  }

  if (
    input.cancelled === true ||
    input.status === "failed" ||
    input.ok === false ||
    (exitCode !== null && exitCode !== 0) ||
    signal !== null
  ) {
    return Object.freeze({
      kind: "failed",
      label: input.cancelled ? "已取消" : "执行失败",
      detail: formatExitDetail(exitCode, signal, reason),
      tone: "danger",
      isActive: false,
      isError: true,
      blocksCompletion: false,
      exitCode,
      signal,
    });
  }

  if (
    input.completed === true ||
    input.ok === true ||
    input.status === "completed" ||
    exitCode === 0
  ) {
    return Object.freeze({
      kind: "completed",
      label: "已完成",
      detail: exitCode === 0 ? "命令执行成功（退出码 0）" : "命令执行完成",
      tone: "success",
      isActive: false,
      isError: false,
      blocksCompletion: false,
      exitCode,
      signal,
    });
  }

  return IDLE_STATUS;
}
