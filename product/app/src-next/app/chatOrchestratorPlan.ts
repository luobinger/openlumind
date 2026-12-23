import {
  isMachineReadOnlyProbeAction,
  type AgentToolCall,
  type ToolLoopResult,
  type ToolLoopCall,
  type ToolReceipt,
} from "../features/agent";
import {
  PLAN_EXECUTION_PROMPT_PREFIX,
  resolveActivePlanOffer,
  type ChatExecutionMode,
  type ChatMessageRecord,
  type ChatStoreState,
} from "../features/chat/engine";

// 仅列出已核对过的读取入口。不能用 !isWriting 反推安全，新工具和脚本默认拒绝。
const READ_TOOLS = new Set([
  "read_file", "read_text_file", "read", "view_file", "list_dir", "read_dir",
  "list_project_files", "list_files", "find_by_name", "find_files", "find_files_scan",
  "search", "search_in_project", "grep_search", "semantic_search", "knowledge_search",
  "web_search", "web_fetch", "package_search", "developer_community_search", "repo", "lookup", "openapi_parser", "read_archive_entry", "read_table_file", "tabular",
  "read_document", "read_file_bytes", "read_log_tail", "current_time", "think", "probe_env",
  // search_tools 会变更后续调用窗口，不能沿用 Agent 的候选清单作为 Plan 的只读查询。
  "load_guide", "read_skill", "guide", "update_plan", "plan", "exit_plan_mode",
  // 跟踪任务的只读查询可在 Plan 中核对现有任务；task_create/task_update 仍是写操作，不在其中。
  "task_get", "task_list",
]);

// browser.check / peek 接受任意脚本。即便名称像查询，也不能按前缀或后缀放行。
const BROWSER_READS = new Set([
  "observe", "snapshot", "extract_ui", "screenshot", "network", "console",
  "wait", "read", "find", "assert", "resolve_ref", "user_tabs", "pane_tabs",
]);
const GIT_READS = new Set(["status", "diff", "show", "log", "blame", "stash_list", "conflicts"]);
const LSP_READS = new Set(["diagnostics", "definition", "references", "hover", "symbols"]);

export function isPlanReadOnlyToolCall(call: AgentToolCall | null | undefined): boolean {
  if (!call || typeof call.type !== "string") return false;
  // ToolLoop 已将参数展开到顶层。拒绝二次嵌套、冲突的别名及脚本，避免检查与分发解读不同。
  if ((call.type === "read_skill" && Object.hasOwn(call, "args")) ||
      call.args != null || call.script != null || call.command != null || call.cmd != null ||
      call.method != null || (call.action != null && call.op != null && call.action !== call.op)) {
    return false;
  }
  const action = call.action ?? call.op;
  if (action != null && typeof action !== "string") return false;
  const type = call.type;
  if (type === "machine") {
    return typeof call.action === "string" && isMachineReadOnlyProbeAction(call.action);
  }
  if (type === "git") {
    if (action === "branch") return !call.branch && !call.create && !call.name && !call.delete;
    if (action === "worktree") return !call.name && !call.path;
    return typeof action === "string" && GIT_READS.has(action);
  }
  if (type === "worktree") return action === "list" && !call.name && !call.path;
  if (type === "repo") return action == null || ["search", "info", "tree", "file", "issues", "releases", "commits"].includes(action);
  if (type === "live") return typeof action === "string" && ["environment", "time", "weather", "air_quality", "marine", "earthquakes", "natural_hazards"].includes(action);
  if (type === "lsp") return typeof action === "string" && LSP_READS.has(action);
  if (type === "browser") return typeof action === "string" && BROWSER_READS.has(action);
  if (action != null) return false;
  if (type.startsWith("browser_")) return BROWSER_READS.has(type.slice("browser_".length));
  return READ_TOOLS.has(type);
}

export function authorizePlanToolCall(call: AgentToolCall) {
  if (isPlanReadOnlyToolCall(call)) return null;
  return {
    allowed: false as const,
    code: "PLAN_MODE_READ_ONLY",
    message: `Plan 只允许只读调查与规划，已拦截工具“${call.type}”。`,
  };
}

export function shouldRestorePlanMode(messages: readonly ChatMessageRecord[]): boolean {
  const last = messages.at(-1);
  return Boolean(resolveActivePlanOffer(messages) || last?.planRequest ||
    (last?.role === "assistant" && (messages.at(-2)?.planRequest ||
      last.toolCalls.some(c => isPlanControl(c.name) && c.status === "completed"))));
}

export function resolveGatewayMode(executionMode: ChatExecutionMode, hasToolDispatch: boolean): string {
  if (executionMode === "plan") return "plan";
  return executionMode === "agent" && hasToolDispatch ? "agent" : "chat";
}

export function createPlanStreamGuard(executionMode: ChatExecutionMode) {
  let done = false;
  let finishReason: string | undefined;
  return {
    markDone(): void {
      done = true;
    },
    observe(choice: Record<string, unknown> | undefined, error: unknown): void {
      if (typeof choice?.finish_reason === "string") finishReason = choice.finish_reason;
      if (executionMode === "plan" && error) {
        throw new Error("方案生成出错，无法交给 Agent 执行。");
      }
    },
    assertComplete(signal: AbortSignal, calls: readonly ToolLoopCall[]): void {
      if (signal.aborted) return;
      if (calls.some(c => isPlanControl(c.name)) && (!done || finishReason !== "tool_calls")) {
        throw new Error("规划工具流未完整结束，未提交方案。");
      }
      // [DONE] 是传输终止。截断原因和调用类型也必须与实际结果相符。
      if (executionMode !== "plan") return;
      if (!done || (finishReason !== undefined && finishReason !== (calls.length ? "tool_calls" : "stop"))) {
        throw new Error("方案生成中断，请重新生成完整方案后再执行。");
      }
    },
  };
}

export function isPlanOfferResult(
  executionMode: ChatExecutionMode,
  result: ToolLoopResult,
  completed: ChatMessageRecord | undefined,
): boolean {
  return executionMode === "plan" && result.outcome === "success" &&
    Boolean(result.text.trim() && completed?.content.trim()) && !completed?.error;
}

export function resolvePlanExecutionRequest(snapshot: ChatStoreState, messageId: string, displayed?: string): {
  readonly text: string;
  readonly appendUserMessage: true;
  readonly planSource: { readonly id: string; readonly seq?: number };
} | null {
  if (snapshot.status === "streaming" || snapshot.status === "tool_running" || snapshot.status === "compacting") {
    return null;
  }
  const offer = resolveActivePlanOffer(snapshot.messages);
  if (!offer || offer.id !== messageId || (displayed !== undefined && offer.content !== displayed) ||
      snapshot.messages.some(m => m !== offer && m.id === messageId)) return null;
  const seq = offer.transcriptStart ?? offer.transcriptSeqs?.[0];
  return {
    text: `${PLAN_EXECUTION_PROMPT_PREFIX}\n\n${offer.content.trim()}`,
    appendUserMessage: true,
    planSource: { id: offer.id, ...(seq !== undefined ? { seq } : {}) },
  };
}

export function isPlanControl(name: string): boolean {
  return name === "enter_plan_mode" || name === "exit_plan_mode";
}

// 模型请求按轮声明工具；同批调用共享声明，但 enter 生效后权限只能收紧。
// 只保留当前请求的正文，不能把上一轮调查文字或后续模型回复当作用户确认对象。
export function createPlanControls() {
  let requestedMode: ChatExecutionMode | undefined;
  let message = "";
  let attempted = false;
  let ambiguous = false;
  let submitted: { id: string; text: string } | undefined;
  const seen = new Set<string>();
  return {
    observe(mode: ChatExecutionMode, text: string, calls: readonly ToolLoopCall[]) {
      requestedMode = mode;
      message = text.trim();
      const controls = calls.filter(c => isPlanControl(c.name));
      attempted ||= controls.length > 0;
      ambiguous = controls.filter(c => c.name === "exit_plan_mode").length > 1;
      for (const call of calls) {
        if (seen.has(call.id) && controls.length) ambiguous = true;
        seen.add(call.id);
      }
    },
    deny(call: AgentToolCall) {
      const reject = (message: string) => ({ allowed: false as const, code: "PLAN_CONTROL_DENIED", message });
      if (submitted) return reject("方案已提交，等待用户确认，后续工具未执行。");
      if (!isPlanControl(call.type)) return null;
      if (call.type === "exit_plan_mode") {
        if (requestedMode !== "plan" || ambiguous) return reject("当前请求并非唯一明确的 Plan 方案，请在 Plan 重新提交。");
        if (call.summary === undefined && !message) return reject("缺少方案正文，请提供 summary，未提交确认。");
      }
      return null;
    },
    submit(id: string, summary: unknown) {
      submitted = { id, text: typeof summary === "string" ? summary.trim() : message };
    },
    finalPlan(receipts: readonly ToolReceipt[]) {
      if (!submitted) return undefined;
      const { id, text } = submitted;
      return receipts.some(r => r.operationId === id && r.toolName === "exit_plan_mode" &&
        r.status === "executed" && r.attempted && r.ok && !r.failure) ? text : undefined;
    },
    canOffer(finalPlan: string | undefined, completed?: ChatMessageRecord) {
      // 只有按 Plan 请求且经过相应流校验的正文可确认。工具失败不能退回普通文本方案。
      return requestedMode === "plan" && (!attempted || Boolean(finalPlan && finalPlan === completed?.content));
    },
  };
}
