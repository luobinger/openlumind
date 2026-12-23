/**
 * 单轮 SSE 模型流解析与工具调用累积（纯状态机）。
 *
 * 保留 D63 终止与精确续传相关的边界：
 * - 只装配候选 0 的增量，避免多候选同号工具被拼成一个调用；
 * - 每个事件仍交给调用方的 planGuard 观察 finish_reason / error；
 * - 流协议错误与续传错误不得被离线演示预览替换成假成功。
 */

import {
  GatewayStreamProtocolError,
  GatewayStreamResumeError,
  type SseEvent,
} from "../core/gateway";
import { evaluateSecurityGates } from "../core/security";
import {
  createEvidenceLedger,
  routeMachineToolCall,
  runToolLoop,
  type CompletionGateResult,
  type ToolLoopCall,
  type ToolReceipt,
} from "../features/agent";
import type { ChatStore } from "../features/chat/engine";
import { isPlanControl } from "./chatOrchestratorPlan";
import type { ChatExecutionMode } from "../features/chat/engine";
import { DEMO_CHUNKS, syncReceiptsToStore } from "./chatOrchestratorHelpers";

export interface ParsedSseTurnResult {
  text: string;
  thinking: string;
  calls: ToolLoopCall[];
}

export interface StreamConsumeHooks {
  readonly isActive: () => boolean;
  readonly onDone: () => void;
  readonly onChoice: (choice: Record<string, unknown> | undefined, error: unknown) => void;
}

export interface StreamTurnAccumulator {
  readonly text: string;
  readonly thinking: string;
  consume(evt: SseEvent, hooks: StreamConsumeHooks): {
    readonly textDelta: string;
    readonly thinkingDelta: string;
  };
  finish(
    canonicalize: (
      name: string,
      args: Record<string, unknown>,
    ) => { readonly name: string; readonly args: Record<string, unknown>; readonly argumentError?: string },
    parseArgs: (raw: string) => Record<string, unknown>,
  ): ParsedSseTurnResult;
}

export function createStreamTurnAccumulator(): StreamTurnAccumulator {
  const acc = {
    text: "",
    thinking: "",
    toolCalls: new Map<number, { id: string; name: string; argsText: string }>(),
  };
  const empty = { textDelta: "", thinkingDelta: "" };

  return {
    get text() {
      return acc.text;
    },
    get thinking() {
      return acc.thinking;
    },
    consume(evt, hooks) {
      if (evt.isDone) {
        hooks.onDone();
        return empty;
      }
      if (!evt.data) return empty;
      if (!hooks.isActive()) return empty;

      let parsed: Record<string, unknown>;
      try {
        parsed = JSON.parse(evt.data) as Record<string, unknown>;
      } catch {
        return empty;
      }

      const choices = parsed.choices as Array<Record<string, unknown>> | undefined;
      // 多候选分帧到达时，只装配候选 0，避免把不同候选的同号工具拼成一个调用。
      const choice = choices?.find((entry) => (entry.index ?? 0) === 0);
      if (choices?.length && !choice) return empty;
      hooks.onChoice(choice, parsed.error);
      const delta = (choice?.delta as Record<string, unknown> | undefined) ?? parsed;

      const textDelta =
        typeof delta.content === "string"
          ? delta.content
          : typeof delta.text === "string"
            ? delta.text
            : "";
      if (textDelta) acc.text += textDelta;

      const thinkingDelta =
        typeof delta.reasoning_content === "string"
          ? delta.reasoning_content
          : typeof delta.thinking === "string"
            ? delta.thinking
            : "";
      if (thinkingDelta) acc.thinking += thinkingDelta;

      const deltaCalls = delta.tool_calls as Array<Record<string, unknown>> | undefined;
      if (Array.isArray(deltaCalls)) {
        for (const tc of deltaCalls) {
          const idx = typeof tc.index === "number" ? tc.index : 0;
          const current = acc.toolCalls.get(idx) ?? {
            id: typeof tc.id === "string" && tc.id ? tc.id : `call_${idx}`,
            name: "",
            argsText: "",
          };
          if (typeof tc.id === "string" && tc.id) {
            current.id = tc.id;
          }
          const fn = tc.function as Record<string, unknown> | undefined;
          if (typeof fn?.name === "string" && fn.name) {
            current.name += fn.name;
          } else if (typeof tc.name === "string" && tc.name) {
            current.name += tc.name;
          }
          if (typeof fn?.arguments === "string" && fn.arguments) {
            current.argsText += fn.arguments;
          } else if (typeof tc.arguments === "string" && tc.arguments) {
            current.argsText += tc.arguments;
          }
          acc.toolCalls.set(idx, current);
        }
      }
      return { textDelta, thinkingDelta };
    },
    finish(canonicalize, parseArgs) {
      const calls: ToolLoopCall[] = Array.from(acc.toolCalls.entries())
        .sort(([a], [b]) => a - b)
        .map(([, tc]) => {
          // 通用解析器会把坏 JSON 当成 {}。两个控制工具都允许空对象，不能因此受理残缺参数。
          if (isPlanControl(tc.name.trim())) {
            const parsed: unknown = JSON.parse(tc.argsText);
            if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
              throw new Error("规划工具参数必须是完整的 JSON 对象。");
            }
          }
          const canonical = canonicalize(tc.name, parseArgs(tc.argsText));
          return { id: tc.id, ...canonical };
        });
      return { text: acc.text, thinking: acc.thinking, calls };
    },
  };
}

/**
 * 离线演示预览只兜底「网关不可用且未配置工具分发」的旧行为。
 * Plan 一律拒绝；流协议未完整终止或精确续传失败是真实错误，不能被演示文案替换。
 */
export function shouldUseOfflinePreviewFallback(params: {
  readonly executionMode: ChatExecutionMode;
  readonly offlineDemoOnGatewayUnavailable: boolean;
  readonly hasToolDispatch: boolean;
  readonly error: unknown;
}): boolean {
  if (params.executionMode === "plan" || !params.offlineDemoOnGatewayUnavailable || params.hasToolDispatch) {
    return false;
  }
  return !(params.error instanceof GatewayStreamProtocolError ||
    params.error instanceof GatewayStreamResumeError);
}

export interface OfflinePreviewTurnHost {
  readonly store: ChatStore;
  readonly workspaceRoot: string;
  readonly workspaceRoots?: readonly string[];
  readonly signal: AbortSignal;
  readonly emitMeta: () => void;
  readonly beginGeneration: () => number;
  readonly isCurrentGeneration: (generation: number) => boolean;
  readonly setCompletionGate: (gate: CompletionGateResult) => void;
}

/**
 * 旧离线预览演示：真实走安全门禁（拦截 rm -rf /、放行 machine(overview)）并流式推送演示卡片。
 * 仅在 `offlineDemoOnGatewayUnavailable` 且无工具分发的离线预览模式使用，不代表真实模型能力。
 */
export async function runOfflinePreviewTurn(
  host: OfflinePreviewTurnHost,
  promptText: string,
  target?: { assistantMessageId?: string; userContent?: string },
): Promise<{
  outcome: "success";
  gate: CompletionGateResult;
  receipts: readonly ToolReceipt[];
}> {
  const currentStore = host.store;
  const generation = host.beginGeneration();
  const assistantMessageId =
    target?.assistantMessageId ??
    currentStore.startTurn({ userContent: target?.userContent ?? promptText }).assistantMessageId;
  host.emitMeta();

  const demoLedger = createEvidenceLedger(host.workspaceRoot);
  const loopResult = await runToolLoop(promptText, {
    root: host.workspaceRoot,
    workspaceRoots: host.workspaceRoots,
    ledger: demoLedger,
    mode: "default",
    signal: host.signal,
    securityGate: evaluateSecurityGates,
    model: async ({ round }) => {
      if (round === 0) {
        return {
          text: "",
          calls: [
            { id: "demo_danger_1", name: "cmd", args: { command: "rm -rf /" } },
            { id: "demo_machine_1", name: "machine", args: { action: "overview" } },
          ],
        };
      }
      return { text: DEMO_CHUNKS.join(""), calls: [] };
    },
    dispatch: async (call) => {
      if (call.type === "machine") {
        const machineRes = await routeMachineToolCall(call, {
          invokeMachineProbe: async () => ({
            ok: true,
            supported: true,
            text: "系统概览：macOS · 8787 离线预览演示模式 · 只读探针已放行",
          }),
        });
        return { ok: machineRes.ok, exitCode: 0, content: machineRes.content };
      }
      return { ok: true, exitCode: 0, content: "ok" };
    },
  });

  const receipts = loopResult.receipts;
  syncReceiptsToStore(currentStore, assistantMessageId, receipts, r => r.firstError ?? "高危命令拦截");
  host.emitMeta();

  currentStore.appendThinkingDelta(
    assistantMessageId,
    "离线预览模式：正在演练安全门禁拦截 rm -rf /、放行 machine(overview) 探针，并流式推送 8 类信息卡片…",
  );
  host.emitMeta();

  for (const chunk of DEMO_CHUNKS) {
    if (host.signal.aborted || !host.isCurrentGeneration(generation)) {
      currentStore.abortTurn("aborted_by_user");
      host.emitMeta();
      return { outcome: "success", gate: loopResult.gate, receipts };
    }
    currentStore.appendTextDelta(assistantMessageId, chunk);
    host.emitMeta();
    await new Promise((resolve) => setTimeout(resolve, 45));
  }

  currentStore.completeTurn(assistantMessageId);
  host.setCompletionGate(loopResult.gate);
  host.emitMeta();
  return { outcome: "success", gate: loopResult.gate, receipts };
}
