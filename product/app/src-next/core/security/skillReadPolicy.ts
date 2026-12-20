// 模型声明、能力门禁和 Wave3 独立执行器共用模式边界。显式空串也属于传参，只有主 Agent 能传。
export function skillReadDenial(mode: string | undefined, hasArgs: boolean) {
  switch (mode?.trim().toLowerCase() ?? "agent") {
    case "agent":
      return null;
    case "plan":
      return hasArgs ? { code: "PLAN_MODE_READ_ONLY", message: "Plan 只能按名读取技能，不能传入 args。" } : null;
    case "ui":
      return hasArgs ? { code: "MODE_TOOL_DISABLED", message: "只有主 Agent 能向 read_skill 传入 args。" } : null;
    case "ask":
    case "chat":
      return { code: "ASK_MODE_NO_TOOLS", message: "Ask 模式不执行工具，未读取技能。" };
    default:
      return { code: "MODE_TOOL_DISABLED", message: "当前模式不可调用 read_skill，未读取技能。" };
  }
}
