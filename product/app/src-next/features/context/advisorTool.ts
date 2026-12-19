/**
 * Wave3 `advisor` 工具真实执行路径：经 `GatewayClient.consultAdvisor` 调
 * `POST /api/agent/advisor`，对齐旧 `ol_model_dialog.js` 与网关 `agent_policy.evidence`。
 *
 * 硬边界：
 * - 只响应该工具的显式调用，不新增自动顾问或额外付费调用；
 * - 禁用状态（`wallAutoAdvisor=false` / 设置 `advisor=false` / 非 agent·ui·plan 模式 /
 *   worker）在本地就返回 `[advisor-unavailable]`，一条网关请求都不发；
 * - 每任务最多 6 次；同一证据签名不增额，未返回可核验意见时不计数；
 * - 建议文本只作只读参考，不构成授权；请求头不携带 `x-ide-aux`。
 */

import type { AdvisorRequest, GatewayHeaderOptions } from "../../core/gateway";
import {
  errorMessage,
  refuseBeforeSideEffect,
  type AdvisorStateLike,
  type ContextToolCallLike,
  type ContextToolHandlerContext,
  type ContextToolResult,
  type ContextToolRunLike,
  type ContextToolSessionLike,
} from "./contextToolTypes";

const ALLOWED_ADVISOR_MODES = new Set(["agent", "ui", "plan"]);
const MAX_ADVISOR_CONSULTS = 6;

/** run 对象不可扩展时的兜底：按会话对象身份隔离，不跨会话/测试泄漏。 */
const advisorSessionStates = new WeakMap<object, Map<string, AdvisorStateLike>>();

export interface AdvisorPrecheckResult {
  readonly code: string;
  readonly content: string;
}

export interface AdvisorPrecheckContext {
  readonly session?: ContextToolSessionLike | null;
  readonly run?: ContextToolRunLike | null;
  readonly prompt?: string;
  readonly setting?: (name: string) => unknown;
}

function booleanSetting(ctx: AdvisorPrecheckContext, name: string): boolean | undefined {
  const value = ctx.setting?.(name);
  return typeof value === "boolean" ? value : undefined;
}

function configOf(run: ContextToolRunLike | null | undefined): Record<string, unknown> {
  return run?.config && typeof run.config === "object"
    ? (run.config as Record<string, unknown>)
    : {};
}

function firstUserContent(run: ContextToolRunLike | null | undefined): string {
  const messages = Array.isArray(run?.messages) ? run.messages : [];
  for (const message of messages) {
    if (!message || typeof message !== "object") continue;
    const record = message as Record<string, unknown>;
    if (record.role !== "user") continue;
    if (typeof record.content === "string") return record.content;
  }
  return "";
}

/**
 * 同步可判定的顾问禁用/模式门禁；通过返回 null。
 * 供 wave3Host 在派发前生成 `denied` 回执，也供执行器在真正发请求前复核。
 */
export function checkAdvisorPrecheck(
  _call: ContextToolCallLike,
  ctx: AdvisorPrecheckContext,
): AdvisorPrecheckResult | null {
  const run = ctx.run ?? undefined;
  const session = ctx.session ?? run?.session;
  const mode = String(run?.mode || session?.mode || "agent")
    .trim()
    .toLowerCase() || "agent";
  if (run?._isWorker === true || !ALLOWED_ADVISOR_MODES.has(mode)) {
    return { code: "advisor_mode_denied", content: "[DENIED] 当前模式不可调用顾问" };
  }

  const config = configOf(run);
  const wallDisabled =
    run?.wallAutoAdvisor === false ||
    config.wallAutoAdvisor === false ||
    session?.wallAutoAdvisor === false ||
    booleanSetting(ctx, "wallAutoAdvisor") === false;
  const settingDisabled =
    booleanSetting(ctx, "advisor") === false ||
    config.advisor === false ||
    run?._olPolicy?.advisor === false;
  if (wallDisabled) {
    return {
      code: "advisor_disabled",
      content:
        "[advisor-unavailable] wallAutoAdvisor=false：本任务不启用自动顾问；需要二意见请先在设置中开启。",
    };
  }
  if (settingDisabled) {
    return {
      code: "advisor_disabled",
      content: "[advisor-unavailable] 当前设置不允许咨询",
    };
  }
  return null;
}

function taskKey(run: ContextToolRunLike | undefined, ctx: ContextToolHandlerContext): string {
  const sessionId = String(ctx.session?.id || run?.session?.id || "");
  const task = String(
    run?._runId || run?.task || run?.goal || ctx.prompt || firstUserContent(run),
  );
  return `${sessionId}\0${task}`;
}

function advisorState(
  run: ContextToolRunLike | undefined,
  ctx: ContextToolHandlerContext,
): AdvisorStateLike {
  const existing = run?._olAdvisor;
  if (
    existing &&
    typeof existing === "object" &&
    typeof existing.count === "number" &&
    existing.seen instanceof Set
  ) {
    return existing;
  }
  if (run && typeof run === "object") {
    const state: AdvisorStateLike = { count: 0, seen: new Set<string>() };
    try {
      run._olAdvisor = state;
      return state;
    } catch {
      // 冻结的 run 走会话级兜底，保持同一任务内计数。
    }
  }
  const session =
    ctx.session && typeof ctx.session === "object" ? ctx.session : null;
  if (!session) {
    return { count: 0, seen: new Set<string>() };
  }
  let states = advisorSessionStates.get(session);
  if (!states) {
    states = new Map<string, AdvisorStateLike>();
    advisorSessionStates.set(session, states);
  }
  const key = taskKey(run, ctx);
  let state = states.get(key);
  if (!state) {
    state = { count: 0, seen: new Set<string>() };
    states.set(key, state);
  }
  return state;
}

function messageDigestPart(message: unknown): { role: string; id: string; content: string } {
  if (!message || typeof message !== "object") {
    return { role: "", id: "", content: "" };
  }
  const record = message as Record<string, unknown>;
  let content = "";
  if (typeof record.content === "string") {
    content = record.content;
  } else if (Array.isArray(record.content)) {
    content = record.content
      .map((part) => {
        if (typeof part === "string") return part;
        if (part && typeof part === "object" && "text" in part) {
          return String((part as { text?: unknown }).text ?? "");
        }
        return "";
      })
      .join("");
  } else if (record.content != null) {
    content = String(record.content);
  }
  return {
    role: String(record.role ?? ""),
    id: String(record.tool_call_id ?? record.id ?? ""),
    content: content.slice(0, 800),
  };
}

/**
 * 证据签名 = 任务 + 顾问实际看到的消息尾部（最后 6 条）。
 * 没有新工具输出/新消息时重复咨询不增额，避免同一失败循环烧完 6 次预算。
 */
function advisorEvidence(run: ContextToolRunLike | undefined, ctx: ContextToolHandlerContext): string {
  const messages = Array.isArray(run?.messages) ? run.messages.slice(-6) : [];
  const task = String(run?.task || run?.goal || ctx.prompt || firstUserContent(run) || "");
  return JSON.stringify({
    task,
    messages: messages.map(messageDigestPart),
  });
}

function fail(
  type: string,
  code: string,
  content: string,
  attempted: boolean,
): ContextToolResult {
  return {
    type,
    ok: false,
    attempted,
    content,
    failure: { attempted, code, message: content },
  };
}

export async function executeAdvisorTool(
  call: ContextToolCallLike,
  ctx: ContextToolHandlerContext,
): Promise<ContextToolResult> {
  const type = String(call.type || "advisor");
  const denied = checkAdvisorPrecheck(call, ctx);
  if (denied) {
    return fail(type, denied.code, denied.content, false);
  }

  const client = ctx.gatewayClient;
  if (!client?.consultAdvisor) {
    return fail(type, "advisor_unavailable", "[advisor-unavailable] 本机网关未配置", false);
  }

  const run = ctx.run ?? undefined;
  const state = advisorState(run, ctx);
  if (state.count >= MAX_ADVISOR_CONSULTS) {
    return fail(
      type,
      "advisor_limit",
      "[advisor-unavailable] 本任务顾问次数已达上限（6 次）；凭现有证据给出结论或换一种验证。",
      false,
    );
  }

  const evidence = advisorEvidence(run, ctx);
  if (state.seen.has(evidence)) {
    return fail(
      type,
      "advisor_duplicate",
      "[advisor-unavailable] 没有新证据，不增加顾问额度；先执行一次能改变结论的验证。",
      false,
    );
  }

  const config = configOf(run);
  const session = ctx.session ?? run?.session;
  const messages =
    Array.isArray(run?.messages) && run.messages.length > 0
      ? run.messages
      : [
          {
            role: "user",
            content: String(run?.task || run?.goal || ctx.prompt || ""),
          },
        ];
  const model = String(run?.model || config.model || session?.model || "");
  const wallAutoAdvisor =
    run?.wallAutoAdvisor ?? config.wallAutoAdvisor ?? session?.wallAutoAdvisor;
  const payload: AdvisorRequest = {
    model,
    messages,
    ...(typeof wallAutoAdvisor === "boolean" ? { wallAutoAdvisor } : {}),
  };
  const rev = run?._goalRev ?? run?.goalRev ?? config.ideGoalRev;
  const mode = String(run?.mode || session?.mode || "agent")
    .trim()
    .toLowerCase() || "agent";
  const runId = String(config.ideRunId || run?._runId || "");
  const headers: GatewayHeaderOptions = {
    includeBearerForLocalToken: true,
    mode,
    sessionId: String(session?.id || ""),
    ...(runId ? { runId } : {}),
    ...(rev != null ? { extra: { "x-ide-goal-rev": String(rev) } } : {}),
  };

  // 取消或审批策略在等待/异步前置处理后收紧时，不得再发起顾问请求（外部副作用）。
  const refused = await refuseBeforeSideEffect(type, ctx, "advisor.consultAdvisor");
  if (refused) return refused;
  try {
    const response = await client.consultAdvisor(payload, headers, ctx.signal);
    const advice = String(response?.advice ?? "").trim();
    if (!advice) {
      return fail(
        type,
        "advisor_unavailable",
        "[advisor-unavailable] 顾问没有返回可核验的意见。",
        true,
      );
    }
    const marker = /^\[(advisor-unavailable|advisor-limit|advisor-duplicate|advisor-timeout)\]/i.exec(
      advice,
    );
    if (marker) {
      const code = String(marker[1] ?? "advisor-unavailable").toLowerCase().replace(/-/g, "_");
      return fail(type, code, advice, true);
    }
    state.count += 1;
    state.seen.add(evidence);
    return {
      type,
      ok: true,
      attempted: true,
      content: advice,
      raw: { advice, consults: state.count },
    };
  } catch (error) {
    if (ctx.signal?.aborted || ctx.isCancelled?.()) throw error;
    const status =
      error && typeof error === "object" && "status" in error
        ? (error as { status?: unknown }).status
        : undefined;
    const message =
      typeof status === "number"
        ? `[advisor-unavailable] HTTP ${status}`
        : `[advisor-unavailable] ${errorMessage(error)}`;
    return fail(type, "advisor_unavailable", message, true);
  }
}
