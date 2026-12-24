/**
 * 真实 `subagent` 调度执行器（纯 TS，脱离 React）。
 *
 * 关键特性：
 * - 并发信号量限流（默认 `maxConcurrent = 3`，排队期间支持独立取消）；
 * - 递归深度上限（默认 `maxDepth = 2`，拦截无限递归并回传 `MAX_DEPTH_EXCEEDED`）；
 * - 每个子任务拥有独立 `AbortController` 与独立 `EvidenceLedger` 证据账本；
 * - 真实通过 `GatewayClient`（或注入的 `modelProvider`）与 `runToolLoop` 执行多轮工具循环；
 * - 零假数据铁律：缺 `gatewayClient` 或模型 ID 时诚实失败，严禁返回模拟结果或假文本；
 * - 通过 `SubagentProgressEvent` 回调实时上报子代理状态（排队、启动、轮次、流式增量、工具、完成/失败/取消）。
 *
 * 依赖边界：仅依赖 `core/gateway`、`core/security`、`shared/disposable` 与同域 `features/agent` 模块。
 */

import { GATEWAY_HEADER_NAMES, type GatewayClient, type GatewayHeaderOptions, type SseEvent } from "../../core/gateway";
import { createLoopApproval, type AgentApprovalOptions } from "./approvalPolicy";
import type { GateDecision, SecurityGateRequest } from "../../core/security";
import type { AbortScope } from "../../shared/disposable";
import { createAbortScope } from "../../shared/disposable";
import {
  mergeSubagentReports, parseSubagentRequests, type SubagentSpawnRequest, type SubagentSpawnResult,
} from "./subagentRequests";
import {
  createEvidenceLedger,
  type AgentToolCall,
  type CompletionGateResult,
  type ReceiptLike,
} from "./evidenceLedger";
import type { ToolReceipt } from "./receipts";
import { parseSearchArgs } from "./projectSearch";
import { staticToolSchema } from "./toolSchemas";
import { untilCancelled } from "./untilCancelled";
import {
  authorizeSubagentToolCall,
  type SubagentToolAuthorization,
} from "./subagentScope";
import {
  isReadOnlySubagentRole,
  normalizeScopedPathList,
  subagentWritableIssue,
} from "../../shared/subagentPolicy";
import {
  formatToolLoopMessages,
  runToolLoop,
  type ModelTurnOutput,
  type ModelTurnProvider,
  type ToolLoopCall,
  type ToolLoopMessage,
} from "./toolLoop";

export type SubagentProgressStage =
  | "queued"
  | "started"
  | "round"
  | "delta"
  | "tool_call"
  | "completed"
  | "failed"
  | "cancelled";

export interface SubagentProgressEvent {
  readonly stage: SubagentProgressStage;
  readonly taskId: string;
  readonly role: string;
  readonly depth: number;
  readonly timestamp: number;
  readonly model?: string;
  readonly round?: number;
  readonly toolName?: string;
  readonly delta?: string;
  readonly summary?: string;
  readonly error?: string;
  readonly elapsedMs?: number;
  readonly activeCount: number;
  readonly queuedCount: number;
}

export interface SubagentRunRequest {
  readonly taskId?: string;
  readonly prompt: string;
  readonly role?: string;
  readonly model?: string;
  readonly systemPrompt?: string;
  readonly workspace?: string;
  readonly scope?: readonly string[];
  readonly writable?: boolean;
  readonly isolation?: string;
  readonly depth?: number;
  readonly maxRounds?: number;
  readonly headers?: GatewayHeaderOptions;
  readonly tools?: readonly Record<string, unknown>[];
}

export interface SubagentRunResult {
  readonly ok: boolean;
  readonly taskId: string;
  readonly role: string;
  readonly summary: string;
  readonly toolReceipts: readonly ToolReceipt[];
  readonly error: string | null;
  readonly elapsedMs: number;
  readonly depth?: number;
  readonly rounds?: number;
  readonly outcome?: "success" | "incomplete" | "cancelled" | "failed";
  readonly aborted?: boolean;
  readonly gate?: CompletionGateResult;
}

export type SubagentModelProviderInput = {
  readonly taskId: string;
  readonly role: string;
  readonly model: string;
  readonly depth: number;
  readonly round: number;
  readonly generation: number;
  readonly history: readonly ToolLoopMessage[];
  readonly signal: AbortSignal;
  readonly systemPrompt?: string;
  readonly emitDelta: (delta: string) => void;
  readonly headers?: GatewayHeaderOptions;
  readonly tools?: readonly Record<string, unknown>[];
  readonly scope: readonly string[];
  readonly writable: boolean;
  readonly isolation?: string;
};

export type SubagentModelProvider = (
  input: SubagentModelProviderInput,
) => Promise<ModelTurnOutput>;

export interface SubagentRunnerOptions extends AgentApprovalOptions {
  readonly gatewayClient?: Pick<GatewayClient, "streamChatCompletions">;
  readonly toolDispatch?: (
    call: AgentToolCall,
    signal: AbortSignal,
  ) => Promise<ReceiptLike | null | undefined>;
  readonly modelProvider?: SubagentModelProvider | ModelTurnProvider;
  readonly defaultModel?: string;
  readonly resolveModel?: () => string | null | undefined;
  readonly defaultRole?: string;
  readonly systemPrompt?: string;
  readonly workspaceRoot?: string;
  readonly resolveWorkspaceRoots?: () => readonly string[];
  readonly maxDepth?: number;
  readonly maxRounds?: number;
  readonly maxConcurrent?: number;
  readonly securityGate?: (request: SecurityGateRequest) => GateDecision;
  readonly requestApproval?: (
    call: AgentToolCall,
    decision: GateDecision,
    signal: AbortSignal,
  ) => Promise<boolean>;
  readonly onProgress?: (event: SubagentProgressEvent) => void;
  readonly now?: () => number;
  readonly idPrefix?: string;
}

export interface SubagentRunnerStats {
  readonly activeCount: number;
  readonly queuedCount: number;
  readonly maxConcurrent: number;
  readonly maxDepth: number;
  readonly maxRounds: number;
}

export interface SubagentRunner {
  spawn(request: SubagentRunRequest, signal?: AbortSignal): Promise<SubagentRunResult>;
  cancel(taskId: string, reason?: string): boolean;
  cancelAll(reason?: string): number;
  dispose(): void;
  getStats(): SubagentRunnerStats;
  asSpawnHandler(): (
    request: SubagentSpawnRequest,
    signal: AbortSignal,
  ) => Promise<SubagentSpawnResult>;
}

const DEFAULT_MAX_DEPTH = 2;
const DEFAULT_MAX_ROUNDS = 8;
const DEFAULT_MAX_CONCURRENT = 3;
const DEFAULT_ROLE = "subagent";
/** 子代理无论模型是否伪造工具名、宿主是否误配白名单，都不能启动嵌套工作流。 */
export const SUBAGENT_FORBIDDEN_TOOLS: ReadonlySet<string> = new Set([
  "workflow",
  "test_flow",
]);

/** 工具名进入子代理分发前统一去空白并转小写，防止大小写变体绕过硬拒绝。 */
export function isSubagentForbiddenTool(toolName: unknown): boolean {
  return SUBAGENT_FORBIDDEN_TOOLS.has(String(toolName ?? "").trim().toLowerCase());
}

function toErrorMessage(err: unknown): string {
  if (err instanceof Error && err.message.trim()) {
    return err.message;
  }
  return String(err || "未知错误");
}

function safeJsonParse(raw: string): Record<string, unknown> {
  if (!raw || !raw.trim()) {
    return {};
  }
  try {
    const parsed = JSON.parse(raw) as unknown;
    if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
      return parsed as Record<string, unknown>;
    }
    return { value: parsed };
  } catch {
    return { _raw: raw };
  }
}

// GatewayClient 最后合并 extra，不能让复用的父请求通过大小写不同的头覆盖子代理声明。
const CHILD_HEADERS = new Set<string>([
  GATEWAY_HEADER_NAMES.MODE, GATEWAY_HEADER_NAMES.TOOLS, GATEWAY_HEADER_NAMES.LOADABLE, GATEWAY_HEADER_NAMES.SUBAGENT_ROLE,
]);

export function createGatewaySubagentModelProvider(
  gateway: Pick<GatewayClient, "streamChatCompletions">,
  allowedTools?: ReadonlySet<string>,
): SubagentModelProvider {
  return async ({ model, taskId, role, history, systemPrompt, signal, emitDelta, headers, tools }) => {
    if (!model) throw new Error("MISSING_MODEL: 当前没有激活的模型。");
    // 只发名字会让网关补回 pages、无上限 depth 或 glob/context/semantic；不扩大宿主白名单。
    const fileSchemas = ["read_file", "list_dir", "search"].flatMap(name => {
      const schema = allowedTools?.has(name) && staticToolSchema(name, undefined, "subagent");
      return schema ? [schema] : [];
    });
    // 有宿主白名单时由宿主独立声明，不能把父请求的动态 MCP / search_tools 或覆盖 schema 带进来。
    const bodyTools = allowedTools ? fileSchemas : (tools ?? []);
    const extra = headers?.extra && Object.fromEntries(
      Object.entries(headers.extra).filter(([key]) => !CHILD_HEADERS.has(key.trim().toLowerCase())),
    );
    const stream = gateway.streamChatCompletions({
      body: {
        model,
        messages: formatToolLoopMessages(history, systemPrompt),
        ...(bodyTools.length ? { tools: bodyTools } : {}),
      },
      signal,
      headers: {
        ...headers,
        extra,
        loadable: undefined,
        mode: "subagent",
        modelId: model,
        subagentRole: role,
        tools: allowedTools ? Array.from(allowedTools).join(",") : headers?.tools,
        sessionId: headers?.sessionId ?? taskId,
      },
    });
    return await consumeGatewayStreamTurn({ stream, onDelta: emitDelta });
  };
}

interface PendingToolCall {
  id: string;
  name: string;
  argsBuffer: string;
}

async function consumeGatewayStreamTurn(params: {
  stream: AsyncGenerator<SseEvent, void, unknown>;
  onDelta: (chunk: string) => void;
}): Promise<ModelTurnOutput> {
  let text = "";
  const toolCallsByIndex = new Map<number, PendingToolCall>();

  for await (const evt of params.stream) {
    if (evt.isDone || !evt.data || evt.data === "[DONE]") {
      break;
    }
    let payload: Record<string, unknown>;
    try {
      const parsed = JSON.parse(evt.data) as unknown;
      if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
        continue;
      }
      payload = parsed as Record<string, unknown>;
    } catch {
      continue;
    }

    if (payload.error) throw new Error("网关返回了子代理流错误。");
    const choices = Array.isArray(payload.choices) ? payload.choices : [];
    const firstChoice =
      choices.length > 0 && choices[0] && typeof choices[0] === "object"
        ? (choices[0] as Record<string, unknown>)
        : null;

    if (firstChoice) {
      const delta =
        firstChoice.delta && typeof firstChoice.delta === "object"
          ? (firstChoice.delta as Record<string, unknown>)
          : firstChoice.message && typeof firstChoice.message === "object"
            ? (firstChoice.message as Record<string, unknown>)
            : null;

      if (delta) {
        if (typeof delta.content === "string" && delta.content.length > 0) {
          text += delta.content;
          params.onDelta(delta.content);
        }
        const deltaCalls = Array.isArray(delta.tool_calls) ? delta.tool_calls : [];
        for (let i = 0; i < deltaCalls.length; i += 1) {
          const entry = deltaCalls[i];
          if (!entry || typeof entry !== "object") {
            continue;
          }
          const rec = entry as Record<string, unknown>;
          const idx = typeof rec.index === "number" && Number.isFinite(rec.index) ? rec.index : i;
          const existing = toolCallsByIndex.get(idx) ?? {
            id: "",
            name: "",
            argsBuffer: "",
          };
          if (typeof rec.id === "string" && rec.id) {
            existing.id = rec.id;
          }
          const fn =
            rec.function && typeof rec.function === "object"
              ? (rec.function as Record<string, unknown>)
              : null;
          if (fn) {
            if (typeof fn.name === "string" && fn.name) {
              existing.name += fn.name;
            }
            if (typeof fn.arguments === "string" && fn.arguments) {
              existing.argsBuffer += fn.arguments;
            }
          }
          toolCallsByIndex.set(idx, existing);
        }
      }
    }
  }

  const calls: ToolLoopCall[] = Array.from(toolCallsByIndex.entries())
    .sort((a, b) => a[0] - b[0])
    .map(([idx, item]) => ({
      id: item.id || `subcall_${idx + 1}`,
      name: item.name,
      args: safeJsonParse(item.argsBuffer),
    }));

  if (!text.trim() && !calls.length) throw new Error("子代理未返回文本或工具调用。");
  return { text, calls };
}

interface SemaphoreWaiter {
  readonly grant: () => void;
  readonly cancel: () => void;
}

/**
 * 创建真实 `subagent` 调度器。
 */
export function createSubagentRunner(options: SubagentRunnerOptions = {}): SubagentRunner {
  const maxDepth = Math.max(1, options.maxDepth ?? DEFAULT_MAX_DEPTH);
  const maxRoundsDefault = Math.max(1, options.maxRounds ?? DEFAULT_MAX_ROUNDS);
  const maxConcurrent = Math.max(1, options.maxConcurrent ?? DEFAULT_MAX_CONCURRENT);
  const defaultRole = options.defaultRole?.trim() || DEFAULT_ROLE;
  const now = options.now ?? (() => Date.now());
  const idPrefix = options.idPrefix ?? "subagent";

  const modelProvider: SubagentModelProvider | undefined = options.modelProvider ??
    (options.gatewayClient && createGatewaySubagentModelProvider(options.gatewayClient));
  let disposed = false;
  let seq = 0;
  let activeCount = 0;
  const waitQueue: SemaphoreWaiter[] = [];
  const scopes = new Map<string, AbortScope>();

  const emitProgress = (
    event: Omit<SubagentProgressEvent, "activeCount" | "queuedCount" | "timestamp">,
  ) => {
    if (!options.onProgress) {
      return;
    }
    options.onProgress({
      ...event,
      timestamp: now(),
      activeCount,
      queuedCount: waitQueue.length,
    });
  };

  const releaseSlot = () => {
    activeCount = Math.max(0, activeCount - 1);
    while (activeCount < maxConcurrent && waitQueue.length > 0) {
      const next = waitQueue.shift();
      if (next) {
        activeCount += 1;
        next.grant();
        return;
      }
    }
  };

  const acquireSlot = (signal: AbortSignal): Promise<boolean> => {
    if (signal.aborted) {
      return Promise.resolve(false);
    }
    if (activeCount < maxConcurrent) {
      activeCount += 1;
      return Promise.resolve(true);
    }
    return new Promise<boolean>((resolve) => {
      let settled = false;
      const onAbort = () => {
        if (settled) return;
        settled = true;
        const idx = waitQueue.indexOf(waiter);
        if (idx >= 0) {
          waitQueue.splice(idx, 1);
        }
        resolve(false);
      };
      const waiter: SemaphoreWaiter = {
        grant: () => {
          if (settled) return;
          settled = true;
          signal.removeEventListener("abort", onAbort);
          resolve(true);
        },
        cancel: () => {
          if (settled) return;
          settled = true;
          signal.removeEventListener("abort", onAbort);
          resolve(false);
        },
      };
      signal.addEventListener("abort", onAbort, { once: true });
      waitQueue.push(waiter);
    });
  };

  const resolveModelName = (requestModel?: string): string => {
    const fromReq = requestModel?.trim();
    if (fromReq) return fromReq;
    const fromDefault = options.defaultModel?.trim();
    if (fromDefault) return fromDefault;
    const fromFn = options.resolveModel?.()?.trim();
    return fromFn ?? "";
  };

  const failResult = (params: {
    taskId: string;
    role: string;
    depth: number;
    error: string;
    startedAt: number;
    aborted?: boolean;
    toolReceipts?: readonly ToolReceipt[];
    rounds?: number;
  }): SubagentRunResult => {
    const elapsedMs = Math.max(0, now() - params.startedAt);
    emitProgress({
      stage: params.aborted ? "cancelled" : "failed",
      taskId: params.taskId,
      role: params.role,
      depth: params.depth,
      error: params.error,
      elapsedMs,
    });
    return {
      ok: false,
      taskId: params.taskId,
      role: params.role,
      summary: "",
      toolReceipts: params.toolReceipts ?? [],
      error: params.error,
      elapsedMs,
      depth: params.depth,
      rounds: params.rounds ?? 0,
      outcome: params.aborted ? "cancelled" : "failed",
      aborted: Boolean(params.aborted),
    };
  };

  const run = async (
    request: SubagentRunRequest,
    externalSignal?: AbortSignal,
    inheritedSlot = false,
  ): Promise<SubagentRunResult> => {
    const startedAt = now();
    seq += 1;
    const taskId = request.taskId?.trim() || `${idPrefix}_${seq}`;
    const role = request.role?.trim() || defaultRole;
    const depth = request.depth ?? 0;
    const prompt = String(request.prompt ?? "").trim();
    const requestedWritable = request.writable === true;
    const rawIsolation =
      typeof request.isolation === "string" && request.isolation.trim()
        ? request.isolation.trim()
        : undefined;

    if (disposed || scopes.has(taskId)) {
      return failResult({
        taskId, role, depth, startedAt, aborted: disposed,
        error: disposed ? "CANCELLED: 调度器已释放。" : "DUPLICATE_TASK_ID: 重复的在途任务 ID。",
      });
    }
    if (!prompt) {
      return failResult({
        taskId,
        role,
        depth,
        error: "INVALID_PROMPT: 子代理任务 prompt 不能为空。",
        startedAt,
      });
    }

    if (!Number.isInteger(depth) || depth < 0 || depth >= maxDepth) {
      return failResult({
        taskId,
        role,
        depth,
        error: `MAX_DEPTH_EXCEEDED: 子代理嵌套深度 ${depth} 已达上限 maxDepth=${maxDepth}，已阻止继续派生。`,
        startedAt,
      });
    }

    // 角色优先于 scope/isolation：只读角色不能被提升为可写；当前也没有真实的
    // scoped isolated worker，因此任何 writable:true 都必须在模型启动前拒绝。
    const writableIssue = subagentWritableIssue(role, requestedWritable);
    if (writableIssue) {
      return failResult({
        taskId,
        role,
        depth,
        error: `${
          writableIssue.kind === "read-only-role"
            ? "SUBAGENT_READ_ONLY_ROLE"
            : "SUBAGENT_WRITABLE_UNSUPPORTED"
        }: ${writableIssue.message}`,
        startedAt,
      });
    }

    const normalizedScope = normalizeScopedPathList(request.scope, "scope");
    if (!normalizedScope.ok) {
      return failResult({
        taskId,
        role,
        depth,
        error: `SUBAGENT_INVALID_SCOPE: ${normalizedScope.message}`,
        startedAt,
      });
    }
    const scope = normalizedScope.paths;
    if (rawIsolation) {
      return failResult({
        taskId,
        role,
        depth,
        error:
          `SUBAGENT_ISOLATION_UNSUPPORTED: 当前宿主没有真实 isolated worker，` +
          `不能落实 isolation="${rawIsolation}"，已按 fail-closed 拒绝。`,
        startedAt,
      });
    }
    // 显式 writable:false、只读角色或任意 scope 都按只读子代理执行。
    // writable:true 已在上方拒绝，所以这里不再向模型/工具透传可写承诺。
    const readOnlyMode =
      request.writable === false ||
      isReadOnlySubagentRole(role) ||
      scope.length > 0;
    const writable = false;

    // 桌面运行时的工作区和模型由宿主决定，模型生成的参数不能扩大权限或切换账号。
    const model = resolveModelName(options.resolveModel ? undefined : request.model);
    const trustedRoots = options.resolveWorkspaceRoots?.();
    const workspaceRoot = trustedRoots ? trustedRoots[0] ?? "" :
      options.workspaceRoot?.trim() || request.workspace?.trim() || "";
    const workspaceRoots = trustedRoots ?? (workspaceRoot ? [workspaceRoot] : []);
    if (!modelProvider) {
      return failResult({ taskId, role, depth, startedAt, error: "MISSING_GATEWAY_CLIENT: 没有可用的网关。" });
    }
    if (!model && (!options.modelProvider || options.resolveModel)) {
      return failResult({ taskId, role, depth, startedAt, error: "MISSING_MODEL: 没有激活的模型。" });
    }
    if (request.model && request.model !== model) {
      return failResult({ taskId, role, depth, startedAt, error: "MODEL_MISMATCH: 子代理仅能使用当前模型。" });
    }
    if (request.workspace && request.workspace !== workspaceRoot) {
      return failResult({ taskId, role, depth, startedAt, error: "WORKSPACE_MISMATCH: 子代理工作区不匹配。" });
    }

    const taskAbort = createAbortScope();
    scopes.set(taskId, taskAbort);

    const onExternalAbort = () => {
      taskAbort.abort(externalSignal?.reason ?? "CANCELLED");
    };
    if (externalSignal) {
      if (externalSignal.aborted) {
        onExternalAbort();
      } else {
        externalSignal.addEventListener("abort", onExternalAbort, { once: true });
      }
    }

    let slotHeld = false;
    try {
      if (taskAbort.signal.aborted) {
        return failResult({
          taskId,
          role,
          depth,
          error: "CANCELLED: 子代理任务在启动前已取消。",
          startedAt,
          aborted: true,
        });
      }

      if (!inheritedSlot && activeCount >= maxConcurrent) {
        emitProgress({
          stage: "queued",
          taskId,
          role,
          depth,
          model: model || undefined,
        });
      }

      // 父任务同步等子任务时借出自己的名额，否则所有名额都在等下一层会死锁。
      if (!inheritedSlot) slotHeld = await acquireSlot(taskAbort.signal);
      if ((!slotHeld && !inheritedSlot) || taskAbort.signal.aborted) {
        return failResult({
          taskId,
          role,
          depth,
          error: "CANCELLED: 子代理任务在排队或启动时已取消。",
          startedAt,
          aborted: true,
        });
      }

      emitProgress({
        stage: "started",
        taskId,
        role,
        depth,
        model: model || undefined,
      });

      const ledger = createEvidenceLedger(workspaceRoot || ".");
      const maxRounds = Math.min(maxRoundsDefault, Math.max(1, request.maxRounds ?? maxRoundsDefault));
      const systemPrompt = request.systemPrompt ?? options.systemPrompt;

      const emitDelta = (delta: string) => {
        if (!delta || taskAbort.signal.aborted) return;
        emitProgress({
          stage: "delta",
          taskId,
          role,
          depth,
          model: model || undefined,
          delta,
        });
      };

      const modelTurnProvider: ModelTurnProvider = async (turnInput) => {
        emitProgress({
          stage: "round",
          taskId,
          role,
          depth,
          model: model || undefined,
          round: turnInput.round + 1,
        });

        return await untilCancelled(turnInput.signal, () => modelProvider({
          ...turnInput,
          taskId,
          role,
          model,
          depth,
          systemPrompt,
          emitDelta,
          headers: {
            ...request.headers,
            projectRoot: workspaceRoot ? encodeURI(workspaceRoot) : undefined,
          },
          tools: request.tools,
          scope,
          writable,
        }));
      };

      const approval = createLoopApproval(options, options.securityGate);
      const dispatch = async (
        call: AgentToolCall,
        signal: AbortSignal,
      ): Promise<ReceiptLike | null | undefined> => {
        emitProgress({
          stage: "tool_call",
          taskId,
          role,
          depth,
          model: model || undefined,
          toolName: call.type,
        });

        if (isSubagentForbiddenTool(call.type)) {
          return {
            ok: false,
            status: "denied",
            attempted: false,
            content: `[SUBAGENT_WORKFLOW_DENIED] 子代理不能调用 ${call.type}，未执行。`,
            failure: { attempted: false, code: "SUBAGENT_WORKFLOW_DENIED" },
          };
        }

        const scopeRefusal = authorizeSubagentToolCall(call, {
          scope,
          readOnly: readOnlyMode,
          workspaceRoot,
        });
        if (scopeRefusal && scopeRefusal.allowed === false) {
          return {
            ok: false,
            status: "denied",
            attempted: false,
            content: `[${scopeRefusal.code}] ${scopeRefusal.message}`,
            failure: {
              attempted: false,
              code: scopeRefusal.code,
            },
          };
        }

        const refusal = approval.beforeDispatch(signal);
        if (refusal) return refusal;

        // 递归 subagent 调用自动走本调度器并递增 depth，受 maxDepth 硬拦截。
        if (call.type === "subagent" || call.type === "run_subagent") {
          const children = parseSubagentRequests(call);
          if (typeof children === "string") return { ok: false, attempted: false, content: children };
          const reports: SubagentSpawnResult[] = [];
          // 递归任务共享一个名额，只能串行执行。深度由本地栈决定。
          for (const child of children) {
            if (signal.aborted) return { ok: false, content: "CANCELLED" };
            const result = await run({
              prompt: child.prompt,
              role: child.role,
              model: child.model ?? model,
              workspace: child.workspace ?? workspaceRoot,
              scope: child.scope,
              writable: child.writable,
              ...(child.isolation ? { isolation: child.isolation } : {}),
              depth: depth + 1,
            }, signal, true);
            reports.push({ ok: result.ok, content: result.error ?? result.summary });
          }
          const report = mergeSubagentReports(reports);
          return { ...report, attempted: depth + 1 < maxDepth };
        }

        if (!options.toolDispatch) {
          return {
            ok: false,
            attempted: false,
            content: `TOOL_DISPATCH_UNAVAILABLE: 未注入 toolDispatch，无法执行工具 "${call.type}"。`,
            failure: { attempted: false, code: "TOOL_DISPATCH_UNAVAILABLE" },
          };
        }

        return await untilCancelled(signal, () => options.toolDispatch!(call, signal));
      };

      const loopResult = await runToolLoop(prompt, {
        root: workspaceRoot || ".",
        workspaceRoots,
        ledger,
        model: modelTurnProvider,
        dispatch,
        authorizeTool: (call) => {
          if (isSubagentForbiddenTool(call.type)) {
            return {
              allowed: false,
              code: "SUBAGENT_WORKFLOW_DENIED",
              message: `子代理不能调用 ${call.type}，未执行。`,
            };
          }
          const authorization: SubagentToolAuthorization | null =
            authorizeSubagentToolCall(call, {
              scope,
              readOnly: readOnlyMode,
              workspaceRoot,
            });
          return authorization;
        },
        capabilityGate: call => call.type === "search" ? parseSearchArgs(call) : undefined,
        securityGate: approval.securityGate,
        requestApproval: options.requestApproval,
        mode: approval.mode,
        maxRounds,
        signal: taskAbort.signal,
      });

      const elapsedMs = Math.max(0, now() - startedAt);
      if (taskAbort.signal.aborted || loopResult.outcome === "cancelled") {
        emitProgress({
          stage: "cancelled",
          taskId,
          role,
          depth,
          model: model || undefined,
          summary: loopResult.text,
          error: "CANCELLED",
          elapsedMs,
        });
        return {
          ok: false,
          taskId,
          role,
          summary: loopResult.text,
          toolReceipts: loopResult.receipts,
          error: "CANCELLED: 子代理任务已取消。",
          elapsedMs,
          depth,
          rounds: loopResult.rounds,
          outcome: "cancelled",
          aborted: true,
          gate: loopResult.gate,
        };
      }

      const ok = loopResult.outcome === "success";
      const error = ok
        ? null
        : loopResult.gate.status !== "pass"
          ? `INCOMPLETE: ${loopResult.gate.status}`
          : "INCOMPLETE: 达到最大执行轮次或验证未通过。";

      emitProgress({
        stage: ok ? "completed" : "failed",
        taskId,
        role,
        depth,
        model: model || undefined,
        summary: loopResult.text,
        ...(error ? { error } : {}),
        elapsedMs,
      });

      return {
        ok,
        taskId,
        role,
        summary: loopResult.text,
        toolReceipts: loopResult.receipts,
        error,
        elapsedMs,
        depth,
        rounds: loopResult.rounds,
        outcome: loopResult.outcome,
        aborted: false,
        gate: loopResult.gate,
      };
    } catch (error) {
      const aborted = taskAbort.signal.aborted;
      return failResult({
        taskId,
        role,
        depth,
        error: aborted
          ? `CANCELLED: ${toErrorMessage(error)}`
          : `SUBAGENT_ERROR: ${toErrorMessage(error)}`,
        startedAt,
        aborted,
      });
    } finally {
      if (externalSignal) {
        externalSignal.removeEventListener("abort", onExternalAbort);
      }
      scopes.delete(taskId);
      taskAbort.dispose();
      if (slotHeld) {
        releaseSlot();
      }
    }
  };

  const spawn: SubagentRunner["spawn"] = (request, signal) => run(request, signal);

  const cancel = (taskId: string, reason = "CANCELLED"): boolean => {
    const scope = scopes.get(taskId);
    if (!scope || scope.signal.aborted) {
      return false;
    }
    scope.abort(reason);
    return true;
  };

  const cancelAll = (reason = "CANCELLED"): number => {
    let count = 0;
    for (const scope of Array.from(scopes.values())) {
      if (!scope.signal.aborted) {
        scope.abort(reason);
        count += 1;
      }
    }
    return count;
  };

  const getStats = (): SubagentRunnerStats => ({
    activeCount,
    queuedCount: waitQueue.length,
    maxConcurrent,
    maxDepth,
    maxRounds: maxRoundsDefault,
  });

  const asSpawnHandler =
    () =>
    async (
      request: SubagentSpawnRequest,
      signal: AbortSignal,
    ): Promise<SubagentSpawnResult> => {
      const res = await spawn(
        {
          prompt: request.prompt,
          role: request.role,
          model: request.model,
          workspace: request.workspace,
          scope: request.scope,
          writable: request.writable,
          isolation: request.isolation,
          depth: typeof request.raw.depth === "number" ? request.raw.depth : 0,
        },
        signal,
      );
      return {
        ok: res.ok,
        content: res.ok ? res.summary : res.error ?? "SUBAGENT_FAILED",
        raw: res,
      };
    };

  return {
    spawn,
    cancel,
    cancelAll,
    dispose() {
      disposed = true;
      cancelAll("kernel_disposed");
    },
    getStats,
    asSpawnHandler,
  };
}
