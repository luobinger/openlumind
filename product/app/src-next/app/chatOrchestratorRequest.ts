/**
 * 每轮模型请求的纯组装：在同一时点快照设置与动态 MCP，算出工具声明、请求头与 body。
 *
 * 为什么快照必须与工具计划一起取：
 * - 网关只按 `x-ide-tools` 和 body.tools 下发工具；Ask 模式显式空头不能退化成缺省目录；
 * - advisor/wallAutoAdvisor 关闭时既不下发 advisor，也要在 body 里关掉网关独立的自动咨询；
 * - 动态 MCP 的工具名与 schema 必须来自同一份清单，避免头、schema 与实际注册表错位。
 */

import type { GatewayHeaderOptions } from "../core/gateway";
import { loadableHint } from "../features/agent/toolSearch";
import {
  buildToolRequestPlan,
  type DynamicMcpToolSpec,
  type ToolRequestPlan,
} from "../features/agent";
import type { ChatExecutionMode } from "../features/chat/engine";
import type { VoiceStyle } from "../features/chat/markdown/voiceStylePrompt";
import { resolveGatewayMode } from "./chatOrchestratorPlan";

export interface ToolSettingsSnapshot {
  readonly advisor?: boolean;
  readonly wallAutoAdvisor?: boolean;
  readonly agentTeam?: boolean;
}

export interface ToolContextSnapshot {
  readonly toolSettings: ToolSettingsSnapshot;
  readonly dynamicMcpTools: readonly DynamicMcpToolSpec[];
}

/** 每轮模型请求开始时各取一次设置与动态 MCP 快照。 */
export function snapshotToolContext(
  toolSettingsProvider?: () => ToolSettingsSnapshot,
  mcpToolsProvider?: () => readonly DynamicMcpToolSpec[],
): ToolContextSnapshot {
  return {
    toolSettings: toolSettingsProvider?.() ?? {},
    dynamicMcpTools: mcpToolsProvider?.() ?? [],
  };
}

export interface ModelTurnRequestInput {
  readonly executionMode: ChatExecutionMode;
  readonly hasToolDispatch: boolean;
  readonly interactiveQuestionHost?: boolean;
  readonly resolvedModel: string;
  readonly messages: readonly Record<string, unknown>[];
  readonly sessionId: string;
  readonly contextWindow: number;
  readonly voiceStyle: VoiceStyle;
  readonly workspaceRoot: string;
  readonly locale?: string;
  readonly country?: string;
  readonly timezone?: string;
  readonly toolContext: ToolContextSnapshot;
  readonly activatedMcpTools?: ReadonlySet<string>;
}

export interface ModelTurnRequest {
  readonly toolPlan: ToolRequestPlan;
  readonly headers: GatewayHeaderOptions;
  readonly body: Record<string, unknown>;
}

export function createModelTurnRequest(params: ModelTurnRequestInput): ModelTurnRequest {
  const gatewayMode = resolveGatewayMode(params.executionMode, params.hasToolDispatch);
  const { toolSettings, dynamicMcpTools } = params.toolContext;
  // 只下发 Next 已接通且当前模式/设置允许的工具；空列表显式发 `x-ide-tools: ""`
  // 通知网关本轮禁用工具（Ask 模式），不能省略头让网关回退到 92 项目录缺省。
  const toolPlan = buildToolRequestPlan({
    gatewayMode,
    advisorEnabled: toolSettings.advisor,
    wallAutoAdvisor: toolSettings.wallAutoAdvisor,
    agentTeamEnabled: toolSettings.agentTeam,
    interactiveQuestionHost: params.interactiveQuestionHost === true,
    dynamicMcpTools,
    activatedMcpTools: params.activatedMcpTools,
  });

  const extra: Record<string, string | undefined> = {};
  if (params.locale) extra["x-ide-language"] = params.locale;
  if (params.timezone) {
    extra["x-ide-timezone"] = params.timezone;
    try {
      extra["x-ide-utc-offset-minutes"] = String(-new Date().getTimezoneOffset());
    } catch {
      // Intl/Date 不可用时省略偏移头，不影响请求正文。
    }
  }
  if (params.country && params.country !== "auto") {
    extra["x-ide-region"] = params.country.toLowerCase();
  }

  const headers: GatewayHeaderOptions = {
    sessionId: params.sessionId,
    contextWindow: params.contextWindow,
    voice: params.voiceStyle,
    projectRoot: encodeURI(params.workspaceRoot),
    // 网关按模式装配提示词与工具目录；本地审批按每次调用的安全设置执行。
    mode: gatewayMode,
    modelId: params.resolvedModel,
    tools: toolPlan.staticTools.join(","),
    loadable: loadableHint(toolPlan.loadableTools) || undefined,
    ...(Object.keys(extra).length > 0 ? { extra } : {}),
  };

  const body: Record<string, unknown> = {
    model: params.resolvedModel,
    messages: params.messages,
    // 网关遇到重复失败还会独立判断是否咨询，关闭时同步阻止这条路径。
    ...(toolPlan.staticTools.includes("advisor") ? {} : { wallAutoAdvisor: false }),
    ...(toolPlan.bodyTools.length > 0 ? { tools: [...toolPlan.bodyTools] } : {}),
  };

  return { toolPlan, headers, body };
}
