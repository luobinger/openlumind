/**
 * 桌面端 Agent 工具分类、动作与参数别名的单一事实源。
 *
 * 为什么单独抽出来：
 * - 工具循环的门禁请求（`toolLoop.profileToolCall`）、证据账本（`evidenceLedger`）与
 *   真实桌面分发（`desktopToolExtraHandlers`）以前各自维护一份终端/浏览器/MCP 清单。
 *   真实事故形状是：`termtask` 的 `write/send` 把命令写在 `data/input/text`，而门禁或
 *   证据只读 `call.command` 诱饵字段；handler 真正写 PTY 的调用被分类成只读，
 *   在阻塞态/Plan 里放行，或在 ask 档不弹审批。
 * - 参数别名也有同样风险：`id / termId / term_id`、`data / input / text` 的取值顺序
 *   必须与执行器逐字一致，否则门禁检查的是 A，执行器写入的是 B。
 * - `mcpReadOnly` 只能来自本地可信声明；模型参数在 `toAgentToolCall` 入口已被剥离，
 *   这里只把显式的 `mcpReadOnly === true` 当作可信调用对象上的声明。
 *
 * 新增或修改工具名、动作别名时只改本文件，分类、门禁、证据与执行共同引用。
 */

export interface AgentToolCall {
  readonly type: string;
  readonly action?: string;
  readonly op?: string;
  readonly method?: string;
  readonly command?: string;
  readonly cmd?: string;
  readonly cwd?: string;
  readonly path?: string;
  readonly from?: string;
  readonly to?: string;
  readonly dest?: string;
  readonly paths?: readonly string[];
  readonly url?: string;
  readonly branch?: string;
  readonly mode?: string;
  readonly mcpReadOnly?: boolean;
  readonly [key: string]: unknown;
}

export const COMMAND_TOOL_TYPES = new Set([
  "cmd",
  "bash",
  "pwsh",
  "run_cmd",
  "run_command",
  "shell",
  "exec_command",
  "task_run_capture",
  "docker_compose_up",
  "devpreview",
]);

export const TERMINAL_TASK_TOOL_NAMES = new Set([
  "termtask",
  "tasks_list",
  "task_cancel_capture",
  "task_cancel",
  "task_cancel_stale_captures",
  "term_running_ids",
  "term_foreground_ids",
  "term_list_commands",
  "term_output_spool",
  "term_history_page",
  "term_cwd",
  "term_close",
  "term_stop",
  "term_write",
]);

export const MCP_TOOL_NAMES = new Set([
  "mcp",
  "mcp_call",
  "mcp_call_full",
  "mcp_call_tool",
  "mcp_status",
  "mcp_read_resource",
  "mcp_get_prompt",
  "mcp_rediscover",
]);

export const BROWSER_TOOL_NAMES = new Set([
  "browser",
  "browser_navigate",
  "browser_attach",
  "browser_observe",
  "browser_snapshot",
  "browser_extract_ui",
  "browser_click",
  "browser_type",
  "browser_press",
  "browser_eval",
  "browser_scroll",
  "browser_wait",
  "browser_screenshot",
  "browser_cookies",
  "browser_storage",
  "browser_console",
  "browser_network",
  "browser_route",
  "browser_downloads",
  "browser_emulate",
  "browser_tab",
  "browser_user_tabs",
  "browser_close",
  "browser_peek",
  "browser_check",
  "browser_resolve_ref",
  "browser_pane_tabs",
]);

/**
 * 浏览器里纯观察动作。`check` / `peek` 接受任意脚本，`eval` 执行脚本，
 * 都不能按名字像查询就放行；`tab` 的 op 由参数决定，整体按副作用处理。
 */
export const BROWSER_READ_ACTIONS = new Set([
  "observe",
  "snapshot",
  "extract_ui",
  "screenshot",
  "network",
  "console",
  "wait",
  "resolve_ref",
  "user_tabs",
  "pane_tabs",
]);

export const EXTRA_WRITE_TOOL_TYPES = new Set([
  "extract_archive",
  "create_directory",
  "create_project_dir",
]);

export const COMMAND_KEYS = ["command", "cmd"] as const;
export const TERMINAL_WRITE_DATA_KEYS = ["data", "input", "text"] as const;
export const TERMINAL_ID_KEYS = ["id", "termId", "term_id"] as const;

/**
 * 终端动作别名 → 规范化动作。handler 的 switch、分类与门禁都认这一份：
 * - `send` 是 `termtask` 向既有终端送输入的真实别名，与 `write` / `term_write` 同义；
 * - 单工具名（如 `term_write`、`term_close`）在 `terminalTaskAction` 中同样走此表。
 */
const TERMINAL_ACTION_ALIASES: Readonly<Record<string, string>> = Object.freeze({
  write: "write",
  term_write: "write",
  send: "write",
  close: "close",
  term_close: "close",
  stop: "close",
  term_stop: "close",
  kill: "close",
  cancel: "cancel",
  task_cancel: "cancel",
  task_cancel_capture: "cancel",
  task_cancel_stale_captures: "cancel_stale",
  tasks_list: "tasks_list",
  running: "running",
  term_running_ids: "running",
  list: "list",
  foreground: "foreground",
  term_foreground_ids: "foreground",
  commands: "commands",
  term_list_commands: "commands",
  output: "output",
  spool: "output",
  term_output_spool: "output",
  history: "history",
  term_history_page: "history",
  cwd: "cwd",
  term_cwd: "cwd",
});

const TERMINAL_READ_ACTIONS = new Set([
  "tasks_list",
  "running",
  "list",
  "foreground",
  "commands",
  "output",
  "history",
  "cwd",
]);

const TERMINAL_WRITE_ACTIONS = new Set(["write", "close", "cancel", "cancel_stale"]);

/** LSP 只读查询动作（与 plan 白名单一致）；rename 等变更动作不在其中。 */
export const LSP_READ_ACTIONS = new Set([
  "diagnostics",
  "definition",
  "references",
  "hover",
  "symbols",
]);

/** 明确只读的工具名单；未列入且无专门分支的调用一律 fail-closed 不当只读。 */
export const READ_ONLY_TOOL_TYPES = new Set([
  "read_file",
  "read_text_file",
  "read",
  "view_file",
  "list_dir",
  "read_dir",
  "list_project_files",
  "list_files",
  "find_by_name",
  "find_files",
  "find_files_scan",
  "grep_search",
  "search",
  "search_in_project",
  "semantic_search",
  "knowledge_search",
  "web_search",
  "web_fetch",
  "read_archive_entry",
  "read_table_file",
  "tabular",
  "read_document",
  "read_file_bytes",
  "read_log_tail",
  "read_skill",
  "skill",
  "agent_artifact_probe",
  "screenshot",
  "current_time",
  "think",
  "load_guide",
  "guide",
  "search_tools",
  "update_plan",
  "plan",
  "termlist",
]);

export function normalizeToolType(value: unknown): string {
  return String(value ?? "").trim().toLowerCase();
}

function pickNonEmptyString(
  raw: Record<string, unknown>,
  keys: readonly string[],
): string | undefined {
  for (const key of keys) {
    const value = raw[key];
    if (typeof value === "string" && value.trim().length > 0) {
      return value;
    }
  }
  return undefined;
}

/**
 * 终端工具的实际动作（规范化后）。
 * `termtask` 缺省 action 时与 handler 一致按 `list` 处理；单工具名直接作为动作查别名表。
 * 未识别动作返回原字符串（小写去空白），由分类层按非只读/副作用处理，handler 返回参数错误。
 */
export function terminalTaskAction(
  toolName: unknown,
  raw: Record<string, unknown>,
): string {
  const name = normalizeToolType(toolName);
  const rawAction =
    name === "termtask"
      ? (pickNonEmptyString(raw, ["action", "op"]) ?? "list").trim().toLowerCase()
      : name;
  return TERMINAL_ACTION_ALIASES[rawAction] ?? rawAction;
}

/** 按 handler 的 pick 优先级读取终端写入内容（data → input → text）。 */
export function terminalWriteData(raw: Record<string, unknown>): string | undefined {
  for (const key of TERMINAL_WRITE_DATA_KEYS) {
    const value = raw[key];
    if (typeof value === "string") {
      return value;
    }
  }
  return undefined;
}

/** 按 handler 的 pickNum 优先级读取目标终端 id（id → termId → term_id）。 */
export function terminalTargetId(raw: Record<string, unknown>): number | undefined {
  for (const key of TERMINAL_ID_KEYS) {
    const value = raw[key];
    if (typeof value === "number" && Number.isFinite(value)) {
      return value;
    }
  }
  return undefined;
}

export function isTerminalReadAction(action: string): boolean {
  return TERMINAL_READ_ACTIONS.has(action);
}

export function isTerminalWriteAction(action: string): boolean {
  return TERMINAL_WRITE_ACTIONS.has(action);
}

/**
 * 是否真正向终端写入命令/输入（write / send / term_write）。
 * 只有该动作的 `data/input/text` 才是送进 PTY 的命令；诱饵 `command` 字段不参与。
 */
export function isTerminalWriteCall(call: AgentToolCall | null | undefined): boolean {
  if (!call || typeof call !== "object") return false;
  const type = normalizeToolType(call.type);
  if (!TERMINAL_TASK_TOOL_NAMES.has(type)) return false;
  return terminalTaskAction(type, call as Record<string, unknown>) === "write";
}

/**
 * 真实只读终端查询（list / running / output / history / cwd 等）。
 * `termtask` 若夹带 `command/cmd`，按 fail-closed 不当只读（门禁会看到该命令）。
 */
export function isTerminalReadCall(call: AgentToolCall | null | undefined): boolean {
  if (!call || typeof call !== "object") return false;
  const type = normalizeToolType(call.type);
  if (!TERMINAL_TASK_TOOL_NAMES.has(type)) return false;
  const raw = call as Record<string, unknown>;
  if (type === "termtask" && pickNonEmptyString(raw, COMMAND_KEYS) !== undefined) {
    return false;
  }
  return isTerminalReadAction(terminalTaskAction(type, raw));
}

/** 执行命令类终端调用：write/send，或兼容旧 `termtask` 自带 command 字段的调用。 */
export function isTerminalCommandCall(call: AgentToolCall | null | undefined): boolean {
  if (!call || typeof call !== "object") return false;
  const type = normalizeToolType(call.type);
  if (!TERMINAL_TASK_TOOL_NAMES.has(type)) return false;
  if (isTerminalWriteCall(call)) return true;
  if (type === "termtask") {
    return pickNonEmptyString(call as Record<string, unknown>, COMMAND_KEYS) !== undefined;
  }
  return false;
}

/**
 * 门禁与证据应当检查的命令内容。
 * 终端写只看 handler 实际写入的 data/input/text（不读诱饵 command）；
 * 普通命令工具读 command/cmd；兼容旧 `termtask` 的 command 字段。
 */
export function commandForCall(call: AgentToolCall | null | undefined): string | undefined {
  if (!call || typeof call !== "object") return undefined;
  const type = normalizeToolType(call.type);
  const raw = call as Record<string, unknown>;
  if (TERMINAL_TASK_TOOL_NAMES.has(type)) {
    if (isTerminalWriteCall(call)) {
      return terminalWriteData(raw);
    }
    if (type === "termtask") {
      return pickNonEmptyString(raw, COMMAND_KEYS);
    }
    return undefined;
  }
  if (COMMAND_TOOL_TYPES.has(type)) {
    return pickNonEmptyString(raw, COMMAND_KEYS);
  }
  return undefined;
}

export function browserActionOf(type: unknown, raw: Record<string, unknown>): string {
  const normalized = normalizeToolType(type);
  if (normalized === "browser") {
    const value = pickNonEmptyString(raw, ["action", "op", "command"]);
    return value ? value.trim().toLowerCase() : "";
  }
  if (normalized.startsWith("browser_")) {
    return normalized.slice("browser_".length);
  }
  return "";
}

export function isBrowserReadOnlyCall(
  type: unknown,
  raw: Record<string, unknown>,
): boolean {
  return BROWSER_READ_ACTIONS.has(browserActionOf(type, raw));
}

export function mcpActionOf(type: unknown, raw: Record<string, unknown>): string {
  const normalized = normalizeToolType(type);
  if (normalized === "mcp") {
    const value = pickNonEmptyString(raw, ["action", "op"]);
    return value ? value.trim().toLowerCase() : "call";
  }
  if (
    normalized === "mcp_call" ||
    normalized === "mcp_call_tool" ||
    normalized === "mcp_call_full"
  ) {
    return "call";
  }
  if (normalized.startsWith("mcp_")) {
    return normalized.slice("mcp_".length);
  }
  return "";
}

/** 仅信任调用对象上由本地宿主注入的 `mcpReadOnly: true`。 */
export function isMcpReadOnlyCall(call: AgentToolCall | null | undefined): boolean {
  return Boolean(call) && call!.mcpReadOnly === true;
}

/**
 * 工具循环里用于判断「是否产生本地/外部副作用」的补充分类：
 * 这些调用不属于普通文件写或命令，但同样不能当只读查询放行。
 */
export function hasLocalSideEffect(
  call: AgentToolCall,
  type: unknown,
  raw: Record<string, unknown>,
): boolean {
  const normalized = normalizeToolType(type);
  if (normalized === "memory" || normalized === "remember" || normalized === "advisor") {
    return true;
  }
  if (normalized === "saveskill" || normalized === "save_skill") {
    return true;
  }
  if (
    normalized === "subagent" ||
    normalized === "run_subagent" ||
    normalized === "worker" ||
    normalized === "run_worker"
  ) {
    return true;
  }
  if (TERMINAL_TASK_TOOL_NAMES.has(normalized)) {
    return !isTerminalReadCall(call);
  }
  if (EXTRA_WRITE_TOOL_TYPES.has(normalized)) {
    return true;
  }
  if (MCP_TOOL_NAMES.has(normalized)) {
    return !isMcpReadOnlyCall(call);
  }
  if (BROWSER_TOOL_NAMES.has(normalized)) {
    return !isBrowserReadOnlyCall(normalized, raw);
  }
  return false;
}

/**
 * 审批策略使用的写操作标记：`advisor` 只产生外部咨询不在其中（strict 走 scope 审批），
 * 终端 write/send/close/stop/cancel 与未识别终端动作都在其中，ask 档也必须逐次确认。
 */
export function hasLocalWriteFlag(
  call: AgentToolCall,
  type: unknown,
  raw: Record<string, unknown>,
): boolean {
  const normalized = normalizeToolType(type);
  if (normalized === "memory" || normalized === "remember") {
    return true;
  }
  if (normalized === "saveskill" || normalized === "save_skill") {
    return true;
  }
  if (
    normalized === "subagent" ||
    normalized === "run_subagent" ||
    normalized === "worker" ||
    normalized === "run_worker"
  ) {
    return true;
  }
  if (TERMINAL_TASK_TOOL_NAMES.has(normalized)) {
    return !isTerminalReadCall(call);
  }
  if (EXTRA_WRITE_TOOL_TYPES.has(normalized)) {
    return true;
  }
  if (MCP_TOOL_NAMES.has(normalized)) {
    return !isMcpReadOnlyCall(call);
  }
  if (BROWSER_TOOL_NAMES.has(normalized)) {
    // browser_route 的 bodyPath 是读取本机文件作为响应体（路径门禁按读取审批），
    // 不能把 isWrite 置真，否则工作区外文件会被直接判越界写拒绝而非审批。
    const action = browserActionOf(normalized, raw);
    return !BROWSER_READ_ACTIONS.has(action) && action !== "route";
  }
  return false;
}
