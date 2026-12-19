import {
  evaluateSecurityGates,
  isDangerousCommand,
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

function currentPolicy(options: AgentApprovalOptions) {
  if (!options.readSecuritySettings) {
    return {
      mode: options.mode === "auto" ? "auto" : "default",
      // 兼容显式指定执行模式的调用方，危险命令仍须人工审批。
      block: options.mode !== "auto" && options.mode !== "default",
    } as const;
  }
  try {
    const settings = options.readSecuritySettings();
    return {
      mode: settings.defaultApprovalMode === "auto" ? "auto" : "default",
      block: settings.blockDangerousCommands !== false,
    } as const;
  } catch {
    // 存储损坏或不可读时不得沿用之前的 auto。
    return { mode: "default", block: true } as const;
  }
}

/** 每个串行 runToolLoop 独享，避免并发子任务或新一轮重试复用旧判定。 */
export function createLoopApproval(
  options: AgentApprovalOptions,
  evaluate: (request: SecurityGateRequest) => GateDecision = evaluateSecurityGates,
) {
  let checked: ReturnType<typeof currentPolicy> | undefined;
  return {
    get mode() { return currentPolicy(options).mode; },
    securityGate(request: SecurityGateRequest): GateDecision {
      checked = currentPolicy(options);
      // ask 和 strict 均逐次确认，旧会话批准记录不能替代本次审批。
      const decision = evaluate({ ...request, mode: checked.mode, sessionApprovedKeys: undefined });
      if (decision.action === "deny") return decision;
      // 路径审批可能先于命令门禁返回，不能让它遮住危险命令硬拦截。
      if (checked.block && decision.action === "require_approval") {
        const dangerous = decision.dangerous ||
          (decision.gate !== "command" && request.command && isDangerousCommand(request.command).dangerous);
        if (dangerous) {
          return { action: "deny", gate: "command", dangerous: true, reason: "DANGEROUS_COMMAND_BLOCKED" };
        }
      }
      return decision;
    },
    beforeDispatch(signal: AbortSignal): ReceiptLike | undefined {
      // 等待审批或 PreToolUse 期间收紧策略时，旧决定作废，交给新调用重新过门禁。
      const now = currentPolicy(options);
      if (signal.aborted || !checked || (checked.mode === "auto" && now.mode !== "auto") ||
          (!checked.block && now.block)) {
        const code = signal.aborted ? "CANCELLED" : "APPROVAL_POLICY_CHANGED";
        return { ok: false, attempted: false, content: code, failure: { attempted: false, code } };
      }
    },
  };
}
