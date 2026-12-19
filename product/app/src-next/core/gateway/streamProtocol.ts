import { GATEWAY_ROUTES } from "./routes";
import type { SseEvent } from "./types";

export type StreamEndpoint =
  | typeof GATEWAY_ROUTES.V1_CHAT_COMPLETIONS
  | typeof GATEWAY_ROUTES.V1_MESSAGES
  | typeof GATEWAY_ROUTES.V1_RESPONSES;

export class GatewayStreamProtocolError extends Error {
  constructor(message = "网关返回了无效的流事件。") {
    super(message);
    this.name = "GatewayStreamProtocolError";
  }
}

function record(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== "object" || Array.isArray(value)) throw new GatewayStreamProtocolError();
  return value as Record<string, unknown>;
}

function parseRecord(data: string) {
  try {
    return record(JSON.parse(data));
  } catch {
    // 不把原始模型输出或工具参数带入错误消息。
    throw new GatewayStreamProtocolError();
  }
}

function streamIndex(value: unknown): number {
  if (value === undefined) return 0;
  if (typeof value !== "number" || !Number.isSafeInteger(value) || value < 0) throw new GatewayStreamProtocolError();
  return value;
}

function unfinished(): never {
  throw new GatewayStreamProtocolError("模型未完整结束工具调用，已停止执行。");
}

/** 同一请求跨续传共享。按 agent_policy.StreamGuard 区分传输结束和工具轮完成。 */
export function createStreamGuard(endpoint: StreamEndpoint) {
  const finishes = new Map<number, unknown>();
  const toolCandidates = new Set<number>();
  const tools = new Map<string, { id: string; args: string }>();
  const ids = new Set<string>();
  const closed = new Set<string>();

  function start(key: string, id: unknown) {
    if (typeof id !== "string" || !id || id.trim() !== id || ids.has(id) || tools.has(key)) unfinished();
    ids.add(id);
    const tool = { id, args: "" };
    tools.set(key, tool);
    return tool;
  }

  function append(key: string, args: unknown) {
    const tool = tools.get(key);
    if (!tool || closed.has(key) || typeof args !== "string") unfinished();
    tool.args += args;
  }

  function complete() {
    for (const tool of tools.values()) parseRecord(tool.args);
    return true;
  }

  function observeChat(payload: Record<string, unknown>) {
    const choices = payload.choices ?? [];
    if (!Array.isArray(choices) || payload.tool_calls) unfinished();
    for (const entry of choices) {
      const choice = record(entry);
      const candidate = streamIndex(choice.index);
      const delta = record(choice.delta ?? choice.message ?? {});
      const calls = delta.tool_calls ?? [];
      const reason = choice.finish_reason;
      if (!Array.isArray(calls) || (finishes.has(candidate) && (calls.length || reason != null))) unfinished();
      if (calls.length) toolCandidates.add(candidate);
      for (const entry of calls) {
        const call = record(entry);
        const key = candidate + ":" + streamIndex(call.index);
        const fn = record(call.function ?? call);
        const previous = tools.get(key);
        if (!previous) start(key, call.id);
        else if (fn.name || (call.id != null && call.id !== "" && call.id !== previous.id)) unfinished();
        append(key, fn.arguments ?? "");
      }
      if (reason != null) finishes.set(candidate, reason);
    }
  }

  function observeMessages(kind: unknown, payload: Record<string, unknown>) {
    const key = String(streamIndex(payload.index));
    const block = record(payload.content_block ?? {});
    const delta = record(payload.delta ?? {});
    if (kind === "content_block_start" && block.type === "tool_use") {
      const tool = start(key, block.id);
      if (block.input && Object.keys(record(block.input)).length) tool.args = JSON.stringify(block.input);
    }
    if (delta.type === "input_json_delta") append(key, delta.partial_json);
    const tool = tools.get(key);
    if (kind === "content_block_stop" && tool) {
      closed.add(key);
      tool.args ||= "{}";
    }
    if (kind === "message_delta" && tools.size && delta.stop_reason !== "tool_use") unfinished();
    if (kind !== "message_stop") return false;
    if (closed.size !== tools.size) unfinished();
    return complete();
  }

  function observeResponses(kind: unknown, payload: Record<string, unknown>) {
    const key = String(streamIndex(payload.output_index));
    const item = record(payload.item ?? {});
    if (kind === "response.output_item.added" && item.type === "function_call") start(key, item.call_id);
    if (kind === "response.function_call_arguments.delta") append(key, payload.delta);
    if (kind !== "response.completed" && kind !== "response.incomplete") return false;
    const response = record(payload.response ?? {});
    if (response.error) throw new GatewayStreamProtocolError("模型返回了错误响应。");
    if (kind === "response.incomplete") {
      if (tools.size || (response.status != null && response.status !== "incomplete")) unfinished();
      return true;
    }
    if (response.status !== "completed") throw new GatewayStreamProtocolError("模型响应未完成。");
    return complete();
  }

  return (event: SseEvent): boolean => {
    const label = event.event;
    if (label === "error" || label === "response.failed") throw new GatewayStreamProtocolError("网关返回了流错误。");
    const namedTerminal = label === "message_stop" || label === "response.completed" || label === "response.incomplete";
    if (namedTerminal && (event.isDone || !event.data.trim())) throw new GatewayStreamProtocolError();
    if (event.isDone) {
      if (endpoint !== GATEWAY_ROUTES.V1_CHAT_COMPLETIONS) throw new GatewayStreamProtocolError();
      // [DONE] 只表示传输结束，其他候选的 finish_reason 不能替当前调用确认。
      for (const candidate of toolCandidates) {
        if (finishes.get(candidate) !== "tool_calls") unfinished();
      }
      return complete();
    }
    if (!event.data.trim()) return false;
    const payload = parseRecord(event.data);
    const kind = payload.type;
    if (namedTerminal && label !== kind) throw new GatewayStreamProtocolError("网关终止事件与内容不符。");
    if (payload.error || kind === "error" || kind === "response.failed") {
      throw new GatewayStreamProtocolError("模型返回了流错误。");
    }
    if ((kind === "message_stop" && endpoint !== GATEWAY_ROUTES.V1_MESSAGES) ||
        ((kind === "response.completed" || kind === "response.incomplete") && endpoint !== GATEWAY_ROUTES.V1_RESPONSES)) {
      throw new GatewayStreamProtocolError("网关终止事件与请求协议不符。");
    }
    if (endpoint === GATEWAY_ROUTES.V1_MESSAGES) return observeMessages(kind, payload);
    if (endpoint === GATEWAY_ROUTES.V1_RESPONSES) return observeResponses(kind, payload);
    observeChat(payload);
    return false;
  };
}
