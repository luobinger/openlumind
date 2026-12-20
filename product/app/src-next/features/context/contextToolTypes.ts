/**
 * Wave3 上下文工具执行层共享类型（无运行时依赖，供 wave3Host 与独立执行模块共用，
 * 避免 wave3Host ↔ 执行器循环导入触发 verify:arch 的 NO_CIRCULAR_DEPENDENCY）。
 */

import type {
  AdvisorRequest,
  AdvisorResponse,
  GatewayHeaderOptions,
  SkillBodyResponse,
} from "../../core/gateway";

export type ContextToolInvoke = (
  command: string,
  args?: Record<string, unknown>,
) => Promise<unknown>;

export interface ContextToolGateway {
  getSkill?: (name: string, signal?: AbortSignal) => Promise<SkillBodyResponse>;
  consultAdvisor?: (
    payload: AdvisorRequest,
    headers?: GatewayHeaderOptions,
    signal?: AbortSignal,
  ) => Promise<AdvisorResponse>;
}

export interface AdvisorStateLike {
  count: number;
  seen: Set<string>;
}

export interface ContextToolSessionLike {
  id?: string;
  project?: string;
  mode?: string;
  model?: string;
  contextWindow?: number;
  wallAutoAdvisor?: boolean;
  _disposed?: boolean;
  _runGen?: number;
  memory?: {
    recent?: unknown[];
    push?: (msg: { role: string; content: string; _ideMeta?: unknown }) => void;
  };
}

export interface ContextToolRunLike {
  session?: ContextToolSessionLike;
  mode?: string;
  model?: string;
  task?: string;
  goal?: string;
  messages?: Array<Record<string, unknown>>;
  config?: Record<string, unknown>;
  wallAutoAdvisor?: boolean;
  signal?: AbortSignal;
  goalRev?: number;
  _goalRev?: number;
  _runId?: string;
  _isWorker?: boolean;
  _olPolicy?: { advisor?: boolean };
  _olAdvisor?: AdvisorStateLike;
  _typedText?: string;
  _originalText?: string;
  root?: string;
}

export interface ContextToolCallLike {
  type: string;
  name?: string;
  content?: string;
  scope?: string;
  slug?: string;
  description?: string;
  body?: string;
  why?: string;
  path?: string;
  args?: string;
  allowedTools?: string[];
}

/** 副作用前最后复核的拒绝原因（取消或审批策略收紧）。 */
export interface ContextToolAuthorizationRefusal {
  readonly code: string;
  readonly message?: string;
}

/** 宿主在执行工具时补充的运行时上下文（非 Wave3HostDeps 的静态依赖）。 */
export interface ContextToolExecutionContext {
  session?: ContextToolSessionLike;
  run?: ContextToolRunLike;
  prompt?: string;
  root?: string;
  signal?: AbortSignal;
  skillAllowed?: (
    skill: string | { name?: string; id?: string; sourcePath?: string; baseDir?: string },
  ) => boolean;
  setting?: (name: string) => unknown;
  skillsChanged?: () => void;
  isCancelled?: () => boolean;
  /**
   * 实际副作用前的最后复核（审批策略收紧/取消）。异步前置读取后策略可能已变化，
   * 执行器必须在真正写入/发起咨询前调用；返回非空即拒绝。
   */
  authorizeSideEffect?: (
    stage: string,
  ) => Promise<ContextToolAuthorizationRefusal | null> | ContextToolAuthorizationRefusal | null;
}

export interface ContextToolHandlerContext extends ContextToolExecutionContext {
  invoke: ContextToolInvoke;
  gatewayClient?: ContextToolGateway;
  getWorkspaceRoot?: () => string;
}

export interface ContextToolResult {
  readonly type?: string;
  readonly status?: string;
  readonly ok: boolean;
  readonly content: string;
  readonly path?: string;
  readonly mutated?: boolean;
  readonly truncated?: boolean;
  readonly attempted?: boolean;
  readonly cancelled?: boolean;
  readonly failure?: {
    readonly attempted: boolean;
    readonly code: string;
    readonly message?: string;
  };
  readonly raw?: unknown;
}

export interface ContextToolExecutorDeps {
  readonly invoke: ContextToolInvoke;
  readonly gatewayClient?: ContextToolGateway;
  readonly setting?: (name: string) => unknown;
  readonly skillsChanged?: () => void;
  readonly getWorkspaceRoot?: () => string;
}

export interface ContextToolExecutor {
  handles(type: string): boolean;
  execute(
    call: ContextToolCallLike,
    context: ContextToolExecutionContext,
  ): Promise<ContextToolResult>;
}

export function errorMessage(error: unknown): string {
  if (error instanceof Error && error.message.trim()) {
    return error.message;
  }
  if (error && typeof error === "object" && "message" in error) {
    const message = String((error as { message?: unknown }).message ?? "");
    if (message.trim()) return message;
  }
  return String(error ?? "未知错误");
}

export function throwIfCancelled(ctx: ContextToolExecutionContext): void {
  if (ctx.signal?.aborted || ctx.isCancelled?.()) {
    throw new Error("任务已取消，工具未执行");
  }
}

/**
 * 实际副作用前的最后复核：先看取消，再问宿主授权（审批策略是否在等待/异步读取后收紧）。
 * 返回非空结果时调用方必须直接返回该拒绝结果，不得再调用 IPC 写入或网关咨询。
 */
export async function refuseBeforeSideEffect(
  type: string,
  ctx: ContextToolHandlerContext,
  stage: string,
): Promise<ContextToolResult | null> {
  throwIfCancelled(ctx);
  if (typeof ctx.authorizeSideEffect !== "function") {
    return null;
  }
  const refusal = await ctx.authorizeSideEffect(stage);
  if (!refusal) {
    return null;
  }
  const code = String(refusal.code || "AUTHORIZATION_REFUSED");
  const message = String(refusal.message || `[DENIED] ${code}`);
  return {
    type,
    status: "denied",
    ok: false,
    attempted: false,
    content: message,
    failure: { attempted: false, code, message },
  };
}
