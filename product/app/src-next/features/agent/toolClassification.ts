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
  "terminal",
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

/**
 * Agent 跟踪任务（与终端捕获任务 `TERMINAL_TASK_TOOL_NAMES`、`update_plan` 步骤清单区分）。
 * 读查询只读；创建/更新会写宿主作用域内的应用存储，必须按写操作走授权与审批。
 */
export const AGENT_TASK_TOOL_NAMES = new Set([
  "task_create",
  "task_get",
  "task_list",
  "task_update",
]);

export const AGENT_TASK_READ_TOOL_NAMES = new Set(["task_get", "task_list"]);

/**
 * `test_flow` 的七动作。list/show 只读取已保存流程；其余动作会写流程、
 * 运行真实 UI/命令或移除文件，必须按写操作经过审批。
 */
export const TEST_FLOW_ACTIONS = Object.freeze([
  "save",
  "list",
  "show",
  "run",
  "run_all",
  "baseline",
  "remove",
] as const);

export const TEST_FLOW_READ_ACTIONS = new Set(["list", "show"]);

export function testFlowActionOf(
  call: AgentToolCall | Record<string, unknown> | null | undefined,
): string {
  if (!call || typeof call !== "object") return "";
  const raw = call as Record<string, unknown>;
  if (normalizeToolType(raw.type) !== "test_flow") return "";
  return (pickNonEmptyString(raw, ["action"]) ?? "").trim().toLowerCase();
}

export function isTestFlowReadCall(
  call: AgentToolCall | Record<string, unknown> | null | undefined,
): boolean {
  return TEST_FLOW_READ_ACTIONS.has(testFlowActionOf(call));
}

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
  "read",
  "find",
  "assert",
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
  "logs",
]);

const TERMINAL_WRITE_ACTIONS = new Set(["write", "close", "cancel", "cancel_stale"]);

/**
 * 0.14.31 目录 `terminal` 动作 → 现有终端/任务 handler 的规范动作。
 * 只有这里列出的动作有真实处理路径；其余动作（start/screen/limit/monitor 等）
 * 在能力门禁里显式拒绝，绝不落到默认分支假装成功。
 */
const TERMINAL_CATALOG_ACTION_ALIASES: Readonly<Record<string, string>> = Object.freeze({
  start: "start",
  read: "history",
  list: "list",
  send: "write",
  screen: "screen",
  running: "running",
  cancel: "cancel",
  limit: "limit",
  stop: "close",
  logs: "logs",
  monitor: "monitor",
});

export const TERMINAL_CATALOG_SUPPORTED_ACTIONS = Object.freeze([
  "list",
  "running",
  "read",
  "send",
  "cancel",
  "stop",
  "logs",
] as const);

export const TERMINAL_CATALOG_UNSUPPORTED_ACTIONS = Object.freeze([
  "start",
  "screen",
  "limit",
  "monitor",
] as const);

export const GIT_READ_ACTIONS = new Set([
  "status",
  "diff",
  "show",
  "log",
  "blame",
  "stash_list",
  "conflicts",
]);

export const GIT_MUTATING_ACTIONS = new Set([
  "commit",
  "push",
  "pull",
  "clone",
  "stash",
  "stash_pop",
]);

export const GIT_SUPPORTED_ACTIONS = Object.freeze([
  "status",
  "diff",
  "show",
  "log",
  "commit",
  "branch",
  "push",
  "pull",
  "blame",
  "stash",
  "stash_pop",
  "stash_list",
  "conflicts",
  "clone",
  "worktree",
] as const);

export const WORKTREE_SUPPORTED_ACTIONS = Object.freeze(["add", "list", "remove"] as const);

export const FS_SUPPORTED_ACTIONS = Object.freeze(["delete", "move", "copy", "mkdir"] as const);
export const MCP_SERVER_SUPPORTED_ACTIONS = Object.freeze([
  "list",
  "add",
  "remove",
  "enable",
  "disable",
] as const);

/** LSP 只读查询动作（与 plan 白名单一致）；rename 等变更动作不在其中。 */
export const LSP_READ_ACTIONS = new Set([
  "diagnostics",
  "definition",
  "references",
  "hover",
  "symbols",
]);

export const TEXT_READ_TOOL_TYPES: ReadonlySet<string> = new Set(["read_file", "read_text_file", "read", "view_file"]);
export const PROJECT_SEARCH_TOOLS: ReadonlySet<string> = new Set(["grep_search", "search", "search_in_project"]);

export function isWorkspaceReadTool(type: string): boolean {
  return type === "list_dir" || TEXT_READ_TOOL_TYPES.has(type);
}

/** 明确只读的工具名单；未列入且无专门分支的调用一律 fail-closed 不当只读。 */
export const READ_ONLY_TOOL_TYPES = new Set([
  ...TEXT_READ_TOOL_TYPES,
  "list_dir",
  "read_dir",
  "list_project_files",
  "list_files",
  "find_by_name",
  "find_files",
  "find_files_scan",
  ...PROJECT_SEARCH_TOOLS,
  "semantic_search",
  "knowledge_search",
  "web_search",
  "web_fetch",
  "package_search",
  "developer_community_search",
  "repo",
  "lookup",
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
  "enter_plan_mode",
  "exit_plan_mode",
  "guide",
  "search_tools",
  "update_plan",
  "plan",
  "termlist",
  "task_get",
  "task_list",
  // 结构化问答只读取真实用户选择，不改工作区；不因此获得任何执行权限。
  "ask_user",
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
export function terminalCatalogAction(raw: Record<string, unknown>): string {
  const value = (pickNonEmptyString(raw, ["action", "op"]) ?? "read").trim().toLowerCase();
  return TERMINAL_CATALOG_ACTION_ALIASES[value] ?? value;
}

export function terminalTaskAction(
  toolName: unknown,
  raw: Record<string, unknown>,
): string {
  const name = normalizeToolType(toolName);
  if (name === "terminal") {
    const canonical = terminalCatalogAction(raw);
    // 规范化后的动作（write/history/close/logs）直接放行；再查一次别名表保证幂等。
    return TERMINAL_ACTION_ALIASES[canonical] ?? canonical;
  }
  const rawAction =
    name === "termtask"
      ? (pickNonEmptyString(raw, ["action", "op"]) ?? "list").trim().toLowerCase()
      : name;
  return TERMINAL_ACTION_ALIASES[rawAction] ?? rawAction;
}

const TERMINAL_KEY_SEQUENCES: Readonly<Record<string, string>> = Object.freeze({
  enter: "\r",
  return: "\r",
  tab: "\t",
  "shift-tab": "\x1b[Z",
  "s-tab": "\x1b[Z",
  backtab: "\x1b[Z",
  escape: "\x1b",
  esc: "\x1b",
  backspace: "\x7f",
  bs: "\x7f",
  space: " ",
  up: "\x1b[A",
  down: "\x1b[B",
  right: "\x1b[C",
  left: "\x1b[D",
  home: "\x1b[H",
  end: "\x1b[F",
  pageup: "\x1b[5~",
  pgup: "\x1b[5~",
  pagedown: "\x1b[6~",
  pgdn: "\x1b[6~",
  delete: "\x1b[3~",
  del: "\x1b[3~",
  insert: "\x1b[2~",
  ins: "\x1b[2~",
});

/**
 * 将目录 `terminal send` 的 `keys` 按键名数组编码为 PTY 字节序列（fail-closed）。
 * 未知键名、非字符串项或非数组一律拒绝，避免悄悄丢键导致误操作。
 */
export function encodeTerminalKeys(
  keys: unknown,
): { readonly ok: true; readonly data: string } | { readonly ok: false; readonly error: string } {
  if (!Array.isArray(keys)) {
    return { ok: false, error: "terminal send 的 keys 必须是字符串数组。" };
  }
  let out = "";
  for (const item of keys) {
    if (typeof item !== "string" || !item.trim()) {
      return { ok: false, error: "terminal send 的 keys 元素必须是非空字符串。" };
    }
    const norm = item.trim().toLowerCase().replace(/\+/g, "-");
    const fixed = TERMINAL_KEY_SEQUENCES[norm];
    if (fixed !== undefined) {
      out += fixed;
      continue;
    }
    const ctrlMatch = /^(?:ctrl|c)-([a-z])$/.exec(norm);
    if (ctrlMatch) {
      out += String.fromCharCode(ctrlMatch[1]!.charCodeAt(0) - 96);
      continue;
    }
    return { ok: false, error: `不支持的按键名 "${item}"。` };
  }
  return { ok: true, data: out };
}

/** 按 handler 的 pick 优先级读取终端写入内容（data → input → text），并拼接合法 keys。 */
export function terminalWriteData(raw: Record<string, unknown>): string | undefined {
  let base: string | undefined;
  for (const key of TERMINAL_WRITE_DATA_KEYS) {
    const value = raw[key];
    if (typeof value === "string") {
      base = value;
      break;
    }
  }
  if (raw.keys === undefined) {
    return base;
  }
  const encoded = encodeTerminalKeys(raw.keys);
  if (!encoded.ok) {
    return undefined;
  }
  if (encoded.data.length === 0) {
    return base;
  }
  return (base ?? "") + encoded.data;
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
  // 目录 `terminal` 的 read 动作映射到 history；send 映射到 write，均按规范化动作判定。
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
    if (type === "terminal") {
      // 未接通动作（如 start）若带 command，同样交给门禁看见，避免分类与执行各说各话。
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
    const candidates = ["action", "op", "command"]
      .map((key) => raw[key])
      .filter((value): value is string => typeof value === "string" && value.trim().length > 0)
      .map((value) => value.trim().toLowerCase());
    // 冲突别名不能被“取第一个”静默解释成只读动作；交回能力门禁拒绝，
    // 分类层也按无动作（有副作用/未知）处理。
    if (new Set(candidates).size > 1) return "";
    return candidates[0] ?? "";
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
  if (normalized.startsWith("mcp__")) {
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
 * 动态 MCP 工具名 `mcp__<server>__<tool>`。
 * 只接受公开名字符集（与 Legacy `_mcpPublicToolName` 的清洗结果一致），
 * 无法反解的名字返回 null，由调用方按不可用能力拒绝。
 */
export function parseDynamicMcpToolName(type: unknown): { server: string; tool: string } | null {
  const normalized = normalizeToolType(type);
  if (!normalized.startsWith("mcp__")) return null;
  const rest = normalized.slice("mcp__".length);
  const cut = rest.indexOf("__");
  if (cut <= 0) return null;
  const server = rest.slice(0, cut);
  const tool = rest.slice(cut + 2);
  if (!server || !tool) return null;
  if (!/^[a-z0-9_-]+$/i.test(server) || !/^[a-z0-9_.-]+$/i.test(tool)) return null;
  return { server, tool };
}

export function isDynamicMcpToolType(type: unknown): boolean {
  return parseDynamicMcpToolName(type) !== null;
}

export function isMcpToolType(type: unknown): boolean {
  const normalized = normalizeToolType(type);
  return MCP_TOOL_NAMES.has(normalized) || normalized.startsWith("mcp__");
}

/** 动态 MCP 工具调用把模型给的参数整体作为 MCP tool input，不夹带控制字段。 */
export function dynamicMcpArgs(raw: Record<string, unknown>): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(raw)) {
    if (key === "type" || key === "mcpReadOnly" || key === "mcpAutoApprove" || key.startsWith("__")) {
      continue;
    }
    out[key] = value;
  }
  return out;
}

export function mcpServerActionOf(raw: Record<string, unknown>): string {
  return (pickNonEmptyString(raw, ["action", "op"]) ?? "list").trim().toLowerCase();
}

export function isMcpServerReadCall(call: AgentToolCall | null | undefined): boolean {
  if (!call || typeof call !== "object") return false;
  if (normalizeToolType(call.type) !== "mcp_server") return false;
  return mcpServerActionOf(call as Record<string, unknown>) === "list";
}

export function gitActionOf(
  call: AgentToolCall | Record<string, unknown> | null | undefined,
): string {
  if (!call || typeof call !== "object") return "";
  if (normalizeToolType((call as Record<string, unknown>).type) !== "git") return "";
  const raw = call as Record<string, unknown>;
  return (pickNonEmptyString(raw, ["action", "op"]) ?? "status").trim().toLowerCase();
}

export function worktreeActionOf(
  call: AgentToolCall | Record<string, unknown> | null | undefined,
): string {
  if (!call || typeof call !== "object") return "";
  if (normalizeToolType((call as Record<string, unknown>).type) !== "worktree") return "";
  const raw = call as Record<string, unknown>;
  return (pickNonEmptyString(raw, ["action", "op"]) ?? "list").trim().toLowerCase();
}

export function isWorktreeReadCall(call: AgentToolCall | null | undefined): boolean {
  if (!call || typeof call !== "object") return false;
  if (normalizeToolType(call.type) !== "worktree") return false;
  const raw = call as Record<string, unknown>;
  return worktreeActionOf(call) === "list" && !raw.name && !raw.path;
}

export function isGitReadCall(call: AgentToolCall | null | undefined): boolean {
  if (!call || typeof call !== "object") return false;
  if (normalizeToolType(call.type) !== "git") return false;
  const action = gitActionOf(call);
  if (action === "branch") {
    const raw = call as Record<string, unknown>;
    return !raw.branch && !raw.create && !raw.name && !raw.delete;
  }
  if (action === "worktree") {
    const raw = call as Record<string, unknown>;
    return !raw.name && !raw.path;
  }
  return GIT_READ_ACTIONS.has(action);
}

/**
 * 门禁、能力判断与真实分发共用的调用规范化：
 * - 目录 `terminal` 动作映射为现有 handler 规范动作（send→write / read→history / stop→close）；
 * - 目录 `terminal` 的数字字符串 id 归一为 number（handler 的 pickNum 只认 number）；
 * - 多动作工具 action/op 小写去空白；两者一致时同步为规范动作，冲突时保持原样由门禁拒绝；
 * - `git`/`fs`/`mcp_server` 等动作名在进入授权与能力门禁前完成规范化。
 * 不改变 `type` 原名，回执/卡片仍显示模型调用的工具名。
 */
export function normalizeAgentToolCall<T extends AgentToolCall | Record<string, unknown>>(call: T): T {
  if (!call || typeof call !== "object") return call;
  const raw = call as Record<string, unknown>;
  const type = normalizeToolType(raw.type);
  const out: Record<string, unknown> = { ...raw };
  const setAction = (canonical: string, rawAction: string | undefined): void => {
    out.action = canonical;
    if (rawAction !== undefined && typeof out.op === "string" && out.op.trim().toLowerCase() === rawAction) {
      out.op = canonical;
    }
  };
  if (type === "terminal") {
    const rawAction = (pickNonEmptyString(raw, ["action", "op"]) ?? "read").trim().toLowerCase();
    const mapped = TERMINAL_CATALOG_ACTION_ALIASES[rawAction] ?? rawAction;
    setAction(mapped, rawAction);
    for (const key of TERMINAL_ID_KEYS) {
      const value = out[key];
      if (typeof value === "string" && /^\d+$/.test(value.trim())) {
        out[key] = Number(value.trim());
      }
    }
  } else if (type === "termtask") {
    const rawAction = (pickNonEmptyString(raw, ["action", "op"]) ?? "list").trim().toLowerCase();
    const mapped = TERMINAL_ACTION_ALIASES[rawAction] ?? rawAction;
    setAction(mapped, rawAction);
  } else if (type === "git" || type === "fs" || type === "mcp_server" || type === "lsp" || type === "worktree") {
    const rawAction = pickNonEmptyString(raw, ["action", "op"]);
    if (rawAction !== undefined) {
      const normalized = rawAction.trim().toLowerCase();
      setAction(normalized, rawAction.trim().toLowerCase());
    }
  } else if (type === "test_flow") {
    const rawAction = pickNonEmptyString(raw, ["action"]);
    if (rawAction !== undefined) {
      setAction(rawAction.trim().toLowerCase(), rawAction.trim().toLowerCase());
    }
  }
  return out as T;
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
  if (AGENT_TASK_TOOL_NAMES.has(normalized)) {
    return !AGENT_TASK_READ_TOOL_NAMES.has(normalized);
  }
  if (normalized === "test_flow") return !isTestFlowReadCall(call);
  if (normalized === "fs" || normalized === "download_file" || normalized === "create_project" || normalized === "notebook_edit" || normalized === "http_request" || normalized === "db_query" || normalized === "scaffold" || normalized === "push_notification") return true;
  if (normalized === "worktree") return !isWorktreeReadCall(call);
  if (normalized === "mcp_server") return !isMcpServerReadCall(call);
  if (EXTRA_WRITE_TOOL_TYPES.has(normalized)) {
    return true;
  }
  if (isMcpToolType(normalized)) {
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
  if (AGENT_TASK_TOOL_NAMES.has(normalized)) {
    return !AGENT_TASK_READ_TOOL_NAMES.has(normalized);
  }
  if (normalized === "test_flow") return !isTestFlowReadCall(call);
  if (normalized === "fs" || normalized === "download_file" || normalized === "create_project" || normalized === "notebook_edit" || normalized === "http_request" || normalized === "db_query" || normalized === "scaffold" || normalized === "push_notification") return true;
  if (normalized === "worktree") return !isWorktreeReadCall(call);
  if (normalized === "mcp_server") return !isMcpServerReadCall(call);
  if (EXTRA_WRITE_TOOL_TYPES.has(normalized)) {
    return true;
  }
  if (isMcpToolType(normalized)) {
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
