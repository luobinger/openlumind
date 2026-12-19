import {
  evaluateSecurityGates,
  isDangerousCommand,
  normalizeCommand,
  type ApprovalMode,
  type GateDecision,
  type SecurityGateRequest,
} from "../../core/security";
import type { ReceiptLike } from "./evidenceLedger";

export interface AgentApprovalOptions {
  /** 仅供未接设置的独立调用方使用。桌面端始终以实时设置为准。 */
  readonly mode?: ApprovalMode;
  readonly readSecuritySettings?: () => {
    readonly defaultApprovalMode: "ask" | "strict" | "auto";
    readonly blockDangerousCommands: boolean;
  };
}

/**
 * 设置页档位，必须保留 ask / strict 的原始区别：
 * - 两者传给 core 门禁的都是 `default`，但 strict 收紧时等待中的 ask 同意必须作废；
 * - `legacy` 只用于没接 readSecuritySettings 的独立调用方，保持 core 档位原语义。
 */
type ApprovalTier = "auto" | "ask" | "strict" | "legacy";

interface PolicySnapshot {
  readonly tier: ApprovalTier;
  readonly gateMode: "auto" | "default";
  readonly block: boolean;
}

const TIER_RANK: Record<Exclude<ApprovalTier, "legacy">, number> = {
  auto: 0,
  ask: 1,
  strict: 2,
};

function currentPolicy(options: AgentApprovalOptions): PolicySnapshot {
  if (!options.readSecuritySettings) {
    return {
      tier: "legacy",
      gateMode: options.mode === "auto" ? "auto" : "default",
      // 兼容显式指定执行模式的调用方，危险命令仍须人工审批。
      block: options.mode !== "auto" && options.mode !== "default",
    };
  }
  try {
    const settings = options.readSecuritySettings();
    const raw = settings.defaultApprovalMode;
    const tier: ApprovalTier = raw === "auto" ? "auto" : raw === "strict" ? "strict" : "ask";
    return {
      tier,
      // core 门禁没有 ask 档：default 只对命令弹窗，工作区内的写入由本层补问。
      gateMode: tier === "auto" ? "auto" : "default",
      block: settings.blockDangerousCommands !== false,
    };
  } catch {
    // 存储损坏或不可读时不得沿用之前的 auto。
    return { tier: "ask", gateMode: "default", block: true };
  }
}

/**
 * 审批策略与分类器的契约（toolLoop.buildSecurityRequest 提供字段）：
 * - `isWrite`：文件写入/编辑/删除/移动/复制等修改类调用；
 * - `isReadOnly`：只读查询为 true，可能产生副作用的调用为 false；
 * - `command`：命令字符串；`toolType`/`targets`/`workspaceRoots` 供上层门禁判断。
 *
 * 分类本身由 toolLoop/gates（独立轨）完善，本层不复制工具名录：
 * - ask：`isWrite === true` 与带命令的调用逐次要求审批；
 * - strict：覆盖 ask，且对任何未被明确标为只读（`isReadOnly !== true`）的操作要求审批，
 *   缺失标记时 fail-closed。
 */
function requiredApproval(
  policy: PolicySnapshot,
  request: SecurityGateRequest,
): GateDecision | undefined {
  if (policy.tier !== "ask" && policy.tier !== "strict") {
    return undefined;
  }
  const command = typeof request.command === "string" ? request.command.trim() : "";
  if (command) {
    const match = isDangerousCommand(command);
    return {
      action: "require_approval",
      gate: "command",
      reason: "COMMAND_APPROVAL_REQUIRED",
      approvalKey: `cmd:${match.normalized || normalizeCommand(command)}`,
      normalizedCommand: match.normalized,
      dangerous: match.dangerous,
    };
  }
  if (request.isWrite === true) {
    const targets = (request.targets ?? [])
      .filter((target): target is string => typeof target === "string" && target.trim().length > 0)
      .map((target) => target.trim());
    const targetKey = targets.length > 0 ? targets.join("|") : request.toolType || "write";
    return {
      action: "require_approval",
      gate: "path",
      reason: "WRITE_APPROVAL_REQUIRED",
      approvalKey: `write:${request.toolType || "write"}:${targetKey}`,
    };
  }
  if (policy.tier === "strict" && request.isReadOnly !== true) {
    return {
      action: "require_approval",
      gate: "scope",
      reason: "STRICT_APPROVAL_REQUIRED",
      approvalKey: `strict:${request.toolType || "unknown"}`,
    };
  }
  return undefined;
}

function isTightened(before: PolicySnapshot, after: PolicySnapshot): boolean {
  const tierTightened =
    before.tier !== "legacy" && after.tier !== "legacy" && TIER_RANK[after.tier] > TIER_RANK[before.tier];
  return (
    tierTightened ||
    (before.gateMode === "auto" && after.gateMode !== "auto") ||
    (!before.block && after.block)
  );
}

/** 每个串行 runToolLoop 独享，避免并发子任务或新一轮重试复用旧判定。 */
export function createLoopApproval(
  options: AgentApprovalOptions,
  evaluate: (request: SecurityGateRequest) => GateDecision = evaluateSecurityGates,
) {
  let checked: PolicySnapshot | undefined;
  return {
    get mode() { return currentPolicy(options).gateMode; },
    securityGate(request: SecurityGateRequest): GateDecision {
      const policy = currentPolicy(options);
      checked = policy;
      // ask 和 strict 均逐次确认，旧会话批准记录不能替代本次审批。
      const decision = evaluate({ ...request, mode: policy.gateMode, sessionApprovedKeys: undefined });
      // 拒绝优先：作用域/凭据/路径逃逸/沙箱异常等上层 deny 不得被本层改成审批。
      if (decision.action === "deny") return decision;
      // 路径审批可能先于命令门禁返回，不能让它遮住危险命令硬拦截。
      if (policy.block) {
        const commandDangerous =
          typeof request.command === "string" && request.command.trim().length > 0 &&
          isDangerousCommand(request.command).dangerous;
        if (decision.dangerous === true || commandDangerous) {
          return { action: "deny", gate: "command", dangerous: true, reason: "DANGEROUS_COMMAND_BLOCKED" };
        }
      }
      // 上层已经要求审批时直接沿用，单次调用只产生一个判定，避免重复弹窗。
      if (decision.action === "require_approval") return decision;
      return requiredApproval(policy, request) ?? decision;
    },
    beforeDispatch(signal: AbortSignal): ReceiptLike | undefined {
      // 等待审批、PreToolUse 或上下文工具异步前置处理后收紧策略（auto→ask、ask→strict、开硬拦截）时，
      // 旧决定作废，交给新调用重新过门禁；必须在任何实际副作用前调用。
      const now = currentPolicy(options);
      if (signal.aborted || !checked || isTightened(checked, now)) {
        const cancelled = signal.aborted;
        const code = cancelled ? "CANCELLED" : "APPROVAL_POLICY_CHANGED";
        return {
          ok: false,
          attempted: false,
          status: cancelled ? "cancelled" : "denied",
          content: code,
          failure: { attempted: false, code },
        };
      }
    },
  };
}
