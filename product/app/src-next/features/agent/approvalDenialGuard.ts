/**
 * 单轮审批拒绝防骚扰守卫（`features/agent/approvalDenialGuard.ts`）。
 *
 * 目标：
 * - 仅在单次 `runToolLoop` 生命周期内存活，绝不跨轮缓存批准，也不影响只读查询；
 * - 某写目标或命令被用户显式拒绝后，同一轮模型重复请求该目标（含换壳工具/不同路径写法）
 *   或连续拒绝次数达到上限时，直接自动返回 `USER_DENIED` 回执且不再重复弹窗；
 * - 保留 AW63/ask 契约：非写/非命令调用首次拒绝后不封禁再次审批；批准不同目标后重置连续计数。
 *
 * 依赖边界：纯 TS，不依赖 Node `path` 或 React。
 */

import type { GateDecision } from "../../core/security";
import type { AgentToolCall } from "./evidenceLedger";
import type { CallGateProfile } from "./toolCallProfile";

export interface TurnApprovalDenialGuardOptions {
  readonly root: string;
  readonly maxConsecutiveDenials?: number;
}

export interface ApprovalDenialCheckResult {
  readonly blocked: boolean;
  readonly reason?: string;
}

export interface TurnApprovalDenialGuard {
  checkBlocked(
    call: AgentToolCall,
    decision: GateDecision,
    profile: CallGateProfile,
  ): ApprovalDenialCheckResult;
  recordApproved(): void;
  recordDenied(
    call: AgentToolCall,
    decision: GateDecision,
    profile: CallGateProfile,
    prompted: boolean,
  ): string;
  finishRound(): void;
}

export function normalizeTargetKey(target: string, root: string): string {
  const trimmed = String(target ?? "").trim().replace(/\\/g, "/");
  if (!trimmed) return "";
  if (trimmed.startsWith("terminal:")) return trimmed;

  const isAbsolute = /^(?:\/|~\/|[A-Za-z]:\/)/.test(trimmed);
  const normalizedRoot = String(root ?? "").trim().replace(/\\/g, "/").replace(/\/+$/, "");
  const combined = !isAbsolute && normalizedRoot ? `${normalizedRoot}/${trimmed}` : trimmed;

  let prefix = "";
  let rest = combined;
  const driveMatch = /^([A-Za-z]:)\//.exec(combined);
  if (driveMatch) {
    prefix = `${driveMatch[1]}/`;
    rest = combined.slice(prefix.length);
  } else if (combined.startsWith("~/")) {
    prefix = "~/";
    rest = combined.slice(2);
  } else if (combined.startsWith("/")) {
    prefix = "/";
    rest = combined.slice(1);
  }

  const stack: string[] = [];
  for (const part of rest.split("/")) {
    if (!part || part === ".") continue;
    if (part === "..") {
      if (stack.length > 0 && stack[stack.length - 1] !== "..") {
        stack.pop();
      } else if (!prefix) {
        stack.push("..");
      }
      continue;
    }
    stack.push(part);
  }

  const joined = stack.join("/");
  if (!prefix) return joined;
  return joined ? `${prefix}${joined}` : prefix;
}

function formatAutoDeniedMessage(key: string, kind: "write" | "command" | "limit"): string {
  const detail =
    kind === "write"
      ? "this write target was already explicitly rejected in the current turn"
      : kind === "command"
        ? "this command was already explicitly rejected in the current turn"
        : "the consecutive approval rejection limit for the current turn has been reached";
  return `Approval denied for ${key}. Auto-blocked without re-prompting because ${detail}. Stop making further approval-gated tool calls now, summarize what was blocked, and wait for further user instructions.`;
}

export function createTurnApprovalDenialGuard(
  options: TurnApprovalDenialGuardOptions,
): TurnApprovalDenialGuard {
  const root = options.root;
  const maxConsecutiveDenials = Math.max(1, options.maxConsecutiveDenials ?? 2);
  const deniedWriteTargets = new Set<string>();
  const deniedCommandKeys = new Set<string>();
  let consecutiveDeniedRounds = 0;
  let roundHadApproval = false;
  let roundHadPromptedDenial = false;

  const classify = (call: AgentToolCall, decision: GateDecision, profile: CallGateProfile) => {
    const key = decision.approvalKey ?? call.type;
    const isWriteApproval = profile.isWrite || decision.reason === "WRITE_APPROVAL_REQUIRED";
    const isCommandApproval =
      decision.gate === "command" ||
      decision.reason === "COMMAND_APPROVAL_REQUIRED" ||
      Boolean(profile.command);
    const normalizedTargets = profile.targets
      .map((target) => normalizeTargetKey(target, root))
      .filter((target) => target.length > 0);
    return { key, isWriteApproval, isCommandApproval, normalizedTargets };
  };

  return {
    checkBlocked(call, decision, profile) {
      const { key, isWriteApproval, isCommandApproval, normalizedTargets } = classify(
        call,
        decision,
        profile,
      );
      // 仅锁定带真实路径目标的本地写操作（不锁定无本地路径目标的动态 MCP 工具，保留 AW63 复批语义）。
      if (
        isWriteApproval &&
        normalizedTargets.length > 0 &&
        normalizedTargets.some((target) => deniedWriteTargets.has(target))
      ) {
        return { blocked: true, reason: formatAutoDeniedMessage(key, "write") };
      }
      if (isCommandApproval && deniedCommandKeys.has(key)) {
        return { blocked: true, reason: formatAutoDeniedMessage(key, "command") };
      }
      // 按跨轮连续拒绝轮数封顶，确保同批多个不同操作仍逐次询问（保留 E2 7/7 断言）。
      if (consecutiveDeniedRounds >= maxConsecutiveDenials) {
        return { blocked: true, reason: formatAutoDeniedMessage(key, "limit") };
      }
      return { blocked: false };
    },
    recordApproved() {
      consecutiveDeniedRounds = 0;
      roundHadApproval = true;
    },
    recordDenied(call, decision, profile, prompted) {
      const { key, isWriteApproval, isCommandApproval, normalizedTargets } = classify(
        call,
        decision,
        profile,
      );
      if (prompted) {
        roundHadPromptedDenial = true;
      }
      if (isWriteApproval && normalizedTargets.length > 0) {
        for (const target of normalizedTargets) {
          deniedWriteTargets.add(target);
        }
      }
      if (isCommandApproval) {
        deniedCommandKeys.add(key);
      }
      return `Approval denied for ${key}. User explicitly rejected this action in the current turn; do not retry this modification or circumvent it with alternative write/command tools—explain the status and wait for further user instructions.`;
    },
    finishRound() {
      if (roundHadApproval) {
        consecutiveDeniedRounds = 0;
      } else if (roundHadPromptedDenial) {
        consecutiveDeniedRounds += 1;
      }
      roundHadApproval = false;
      roundHadPromptedDenial = false;
    },
  };
}
