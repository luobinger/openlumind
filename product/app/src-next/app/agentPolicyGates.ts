/**
 * 宿主策略门禁：在核心安全门禁之后、人工审批之前执行。
 *
 * 为什么不能把这些规则塞进 core/security：
 * - 核心门禁只管机器安全边界（作用域/凭据/路径/命令/出网），是 fail-closed 的硬底线；
 * - Git 审批档位与 MCP 逐服务权限是用户偏好，可以放宽“逐次确认”，但绝不能放宽核心拒绝。
 *   所以这里只允许在核心判定为 allow 时升级，或在明确策略允许时取消“仅因写分类触发的审批”，
 *   任何 deny / 出网 / 危险命令审批都原样保留。
 */

import type { GateDecision, SecurityGateRequest } from "../core/security";
import type { AgentToolCall } from "../features/agent";
import { gitActionOf, isGitReadCall } from "../features/agent/toolClassification";
import { parseDynamicMcpToolName } from "../features/agent/toolClassification";
import type { GeneralSettingsState } from "../features/settings/settingsPrefs";

function mcpServerOf(call: AgentToolCall): string | null {
  const parsed = parseDynamicMcpToolName(call.type);
  if (parsed?.server) return parsed.server;
  const raw = call as Record<string, unknown>;
  for (const key of ["server", "serverName", "server_name"]) {
    const value = raw[key];
    if (typeof value === "string" && value.trim()) return value.trim();
  }
  return null;
}

function applyMcpPolicy(
  call: AgentToolCall,
  request: SecurityGateRequest,
  decision: GateDecision,
  settings: GeneralSettingsState,
): GateDecision {
  if (decision.action === "deny") return decision;
  const server = mcpServerOf(call);
  if (!server) return decision;
  const policy = settings.mcpPolicies[server] ?? "ask";
  const readOnly = request.isReadOnly === true;
  const approvalKey = `mcp:${server}:${call.type}`;

  if (policy === "read") {
    if (readOnly) return decision;
    return {
      action: "deny",
      gate: "mcp",
      reason: "MCP_POLICY_READ_ONLY",
      approvalKey,
    };
  }

  if (policy === "ask") {
    if (readOnly) return decision;
    if (decision.action === "require_approval") return decision;
    return {
      action: "require_approval",
      gate: "mcp",
      reason: "MCP_POLICY_APPROVAL_REQUIRED",
      approvalKey,
    };
  }

  // policy === "act"：服务已被授权代发，只取消“因为 MCP 调用被归为写入/非只读”触发的审批。
  // 出网、项目外路径、危险命令等核心审批与拒绝原样保留。
  if (
    decision.action === "require_approval" &&
    (decision.reason === "WRITE_APPROVAL_REQUIRED" || decision.reason === "STRICT_APPROVAL_REQUIRED")
  ) {
    return { action: "allow", gate: "mcp", reason: "MCP_POLICY_ACT_ALLOWS" };
  }
  return decision;
}

function applyGitPolicy(
  call: AgentToolCall,
  decision: GateDecision,
  settings: GeneralSettingsState,
): GateDecision {
  const action = gitActionOf(call);
  if (!action) return decision;
  if (decision.action === "deny") return decision;

  // 核心门禁只按“写操作/非只读”给出的审批，正是 Git 档位要接管的范围。
  // 出网、项目外路径、危险命令、凭据等仍是硬约束：它们一旦要求审批就原样保留，
  // 否则 `git clone` 或带远端地址的 push 会被“不问”档悄悄放出去。
  const writeClassificationApproval =
    decision.action === "require_approval" &&
    (decision.reason === "WRITE_APPROVAL_REQUIRED" ||
      decision.reason === "STRICT_APPROVAL_REQUIRED");
  if (decision.action !== "allow" && !writeClassificationApproval) {
    return decision;
  }

  const allow = (reason: string): GateDecision => ({
    action: "allow",
    gate: decision.gate === "git" ? "git" : decision.gate,
    reason,
  });

  // 读取动作在任何档位都不需要审批。
  if (isGitReadCall(call)) {
    return decision.action === "allow" ? decision : allow("GIT_READ_ALLOWED");
  }

  if (settings.gitApproval === "every-step") {
    return {
      action: "require_approval",
      gate: "git",
      reason: "GIT_STEP_APPROVAL_REQUIRED",
      approvalKey: `git:${action}`,
    };
  }
  if (settings.gitApproval === "before-push" && action === "push") {
    return {
      action: "require_approval",
      gate: "git",
      reason: "GIT_PUSH_APPROVAL_REQUIRED",
      approvalKey: "git:push",
    };
  }
  return allow("GIT_POLICY_ALLOWS");
}

export function applyAgentPolicyGates(
  call: AgentToolCall,
  request: SecurityGateRequest,
  decision: GateDecision,
  settings: GeneralSettingsState | null | undefined,
): GateDecision {
  if (!settings) return decision;
  let out = decision;
  if (String(call.type ?? "").startsWith("mcp")) {
    out = applyMcpPolicy(call, request, out, settings);
  }
  if (call.type === "git") {
    out = applyGitPolicy(call, out, settings);
  }
  return out;
}
