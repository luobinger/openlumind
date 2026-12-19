/**
 * 会话项目根、Wave3 运行上下文与宿主会话归属的纯逻辑构造。
 *
 * 从 `chatOrchestrator.ts` 按职责抽出，保留两类真实事故的约束：
 * - 桌面上下文事件只认宿主确认过的真实项目根；默认 "/workspace"、空/相对/单段
 *   路径会让 wave3Host 走空 root 的 legacy 分支，网关收不到 PreToolUse/PostToolUse；
 * - `update_plan` 落库到会话 checklist 时必须使用宿主当前会话，模型参数里的
 *   `sessionId`/`session_id` 不能把清单写到其他会话。
 */

import { AGENT_TASK_TOOL_NAMES, type AgentToolCall } from "../features/agent";
import type { ChatExecutionMode } from "../features/chat/engine";
import type { Wave3RunLike, Wave3SessionLike } from "../features/context";

export type ConversationMode = "agent" | "plan" | "chat";

/** Ask 映射为网关 chat，Plan 保持 plan，其余按 agent 处理。 */
export function executionConversationMode(executionMode: ChatExecutionMode): ConversationMode {
  if (executionMode === "plan") return "plan";
  return executionMode === "ask" ? "chat" : "agent";
}

/**
 * Wave3 上下文事件只接受宿主确认过的真实项目根：
 * - ChatOrchestrator 的默认 "/workspace" 只是测试/预览占位（目录不存在）；
 * - 桌面 bootstrap 在未打开工作区时传 ""（空 root）；
 * - 单段路径（如 "/fixture"）和相对路径不是桌面注册过的项目根，网关也会拒。
 * 返回规范化后的绝对项目根；不可信时返回 ""，让 wave3Host 走既有 legacy 分支。
 */
export function trustedProjectRoot(raw: unknown): string {
  if (typeof raw !== "string") return "";
  const normalized = raw.trim().replace(/\\/g, "/").replace(/\/+$/, "");
  if (!normalized || /[\r\n\0]/.test(normalized)) return "";
  if (normalized.toLowerCase() === "/workspace") return "";
  if (/^[A-Za-z]:/.test(normalized)) {
    return /^[A-Za-z]:\/./.test(normalized) && !normalized.split("/").includes("..") ? normalized : "";
  }
  if (!normalized.startsWith("/")) return "";
  const segments = normalized.split("/").filter(Boolean);
  if (segments.length < 2 || segments.includes("..")) return "";
  return normalized;
}

/**
 * 每轮新建 wave3 session，并读取当时的 workspaceRoot；切换项目/会话不会复用旧根。
 * 会话模式供上下文工具/顾问判断 plan/chat/agent；审批档位由 createLoopApproval 独立实时读取。
 */
export function createWave3SessionForTurn(params: {
  readonly sessionId: string;
  readonly workspaceRoot: string;
  readonly conversationMode: ConversationMode;
  readonly model: string;
  readonly contextWindow: number;
}): Wave3SessionLike {
  const project = trustedProjectRoot(params.workspaceRoot);
  return {
    id: params.sessionId,
    ...(project ? { project } : {}),
    mode: params.conversationMode,
    model: params.model,
    contextWindow: params.contextWindow,
  } as Wave3SessionLike;
}

/** 构造本轮 wave3Run 的初始字段；root 只作内部运行态，上下文事件仍读 session.project。 */
export function createWave3RunForTurn(params: {
  readonly session: Wave3SessionLike;
  readonly conversationMode: ConversationMode;
  readonly sessionId: string;
  readonly generation: number;
  readonly loopPrompt: string;
  readonly trimmed: string;
  readonly workspaceRoot: string;
}): Wave3RunLike {
  return {
    session: params.session,
    mode: params.conversationMode,
    model: params.session.model,
    _runId: `${params.sessionId}:${params.generation}`,
    _typedText: params.loopPrompt,
    _originalText: params.trimmed,
    root: params.workspaceRoot,
    task: params.loopPrompt,
    messages: [],
    config: { model: params.session.model || "" },
  };
}

/**
 * `update_plan` 的会话归属只由宿主决定：先剥离模型自带的 `sessionId`/`session_id`，
 * 再写入宿主当前会话。此前只在缺失时补值，模型传别的会话 ID 即可覆盖其他会话的清单。
 */
export function bindHostSessionForUpdatePlan(call: AgentToolCall, sessionId: string): AgentToolCall {
  if (call.type !== "update_plan") return call;
  const { sessionId: _modelSessionId, session_id: _modelSessionIdSnake, ...rest } = call;
  return { ...rest, sessionId } as AgentToolCall;
}

/**
 * 跟踪任务的宿主绑定：剥离模型自带的会话/工作区/项目/profile 字段，写入宿主当前会话。
 * 与 update_plan 同理，模型参数不能把任务读写指向别的会话；真正的存储键仍由分发器
 * 从宿主 getSessionId() 取值，不读 call 上的字段。
 */
export function bindHostSessionForTaskTools(call: AgentToolCall, sessionId: string): AgentToolCall {
  if (!call || typeof call !== "object" || !AGENT_TASK_TOOL_NAMES.has(String(call.type ?? "").trim())) {
    return call;
  }
  const {
    sessionId: _modelSessionId,
    session_id: _modelSessionIdSnake,
    workspaceRoot: _modelWorkspaceRoot,
    workspace_root: _modelWorkspaceRootSnake,
    project: _modelProject,
    profile: _modelProfile,
    ...rest
  } = call;
  return { ...rest, sessionId } as AgentToolCall;
}
