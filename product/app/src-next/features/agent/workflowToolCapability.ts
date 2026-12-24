type WorkflowCapabilityDecision =
  | { readonly allowed: true }
  | { readonly allowed: false; readonly code: string; readonly message: string };

function deny(code: string, message: string): WorkflowCapabilityDecision {
  return { allowed: false, code, message };
}

export function checkWorkflowCapability(
  call: Record<string, unknown>,
  gatewayMode: string | undefined,
): WorkflowCapabilityDecision {
  const mode = String(gatewayMode ?? "agent").trim().toLowerCase();
  if (mode === "plan") return deny("PLAN_MODE_READ_ONLY", "Plan 不允许执行 Workflow。未执行。");
  if (mode === "chat" || mode === "ask") return deny("ASK_MODE_NO_TOOLS", "Ask 模式不执行 Workflow。未执行。");
  if (mode !== "agent" && mode !== "ui") {
    return deny("MODE_TOOL_DISABLED", "当前模式不可调用 Workflow。未执行。");
  }
  if (Object.keys(call).some((key) => !["type", "script", "args"].includes(key))) {
    return deny("UNSUPPORTED_TOOL_ARGUMENT", "workflow 只接受 script 与 args。未执行。");
  }
  if (typeof call.script !== "string" || !call.script.trim()) {
    return deny("INVALID_TOOL_ARGUMENTS", "workflow.script 必须是非空声明式 JSON/YAML 文本。未执行。");
  }
  if (
    call.args !== undefined &&
    (typeof call.args !== "object" || call.args === null || Array.isArray(call.args))
  ) {
    return deny("INVALID_TOOL_ARGUMENTS", "workflow.args 必须是对象。未执行。");
  }
  return { allowed: true };
}
