/**
 * Wave3 上下文工具独立执行器：把 `memory` / `skill` / `saveskill` / `advisor`
 * 接到真实 IPC 与 `GatewayClient.consultAdvisor`，供 `createDefaultWave3HostDeps`
 * 注入 `Wave3ContextHost`（在 Wave3 注册点最小接入，不依赖通用工具分发）。
 *
 * 依赖边界：仅依赖 core/gateway 类型、shared 与同域 features/context 模块。
 */

import { executeAdvisorTool } from "./advisorTool";
import type {
  ContextToolCallLike,
  ContextToolExecutionContext,
  ContextToolExecutor,
  ContextToolExecutorDeps,
  ContextToolHandlerContext,
  ContextToolResult,
} from "./contextToolTypes";
import { executeMemoryTool } from "./memoryTools";
import { executeSkillReadTool, executeSkillSaveTool } from "./skillTools";
import {
  CONTEXT_TOOL_TYPES,
  canonicalizeModelToolCall,
  isContextToolType,
} from "./toolProtocol";

function withStatus(result: ContextToolResult): ContextToolResult {
  if (typeof result.status === "string") return result;
  const code = String(result.failure?.code || "");
  const status = result.ok
    ? "executed"
    : result.cancelled
      ? "cancelled"
      : code === "invalid_arguments" || code === "TOOL_CALL_ARGUMENTS_INVALID"
        ? "invalid_arguments"
        : result.failure?.attempted === false
          ? "denied"
          : "failed";
  return { ...result, status };
}

export function createContextToolExecutor(
  deps: ContextToolExecutorDeps,
): ContextToolExecutor {
  return {
    handles(type: string): boolean {
      return isContextToolType(type);
    },

    async execute(
      call: ContextToolCallLike,
      context: ContextToolExecutionContext,
    ): Promise<ContextToolResult> {
      if (context.signal?.aborted || context.isCancelled?.()) {
        throw new Error("任务已取消，工具未执行");
      }
      let normalized = call;
      let type = String(call.type || "").trim();
      if (type && !CONTEXT_TOOL_TYPES.has(type) && isContextToolType(type)) {
        const canonical = canonicalizeModelToolCall(type, call);
        normalized = { ...call, ...canonical.args, type: canonical.name };
        type = canonical.name;
      }
      const handlerContext: ContextToolHandlerContext = {
        ...context,
        invoke: deps.invoke,
        gatewayClient: deps.gatewayClient,
        setting: context.setting ?? deps.setting,
        skillsChanged: context.skillsChanged ?? deps.skillsChanged,
        getWorkspaceRoot: deps.getWorkspaceRoot,
      };
      switch (type) {
        case "memory":
          return withStatus(await executeMemoryTool(normalized, handlerContext));
        case "skill":
          return withStatus(await executeSkillReadTool(normalized, handlerContext));
        case "saveskill":
          return withStatus(await executeSkillSaveTool(normalized, handlerContext));
        case "advisor":
          return withStatus(await executeAdvisorTool(normalized, handlerContext));
        default:
          return withStatus({
            type,
            ok: false,
            attempted: false,
            content: `[ERROR] 未实现的上下文工具：${type || "unknown"}`,
            failure: {
              attempted: false,
              code: "unimplemented_context_tool",
              message: `未实现的上下文工具：${type || "unknown"}`,
            },
          });
      }
    },
  };
}
