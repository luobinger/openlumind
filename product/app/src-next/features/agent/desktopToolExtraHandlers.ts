/**
 * 桌面端 Agent 扩展工具路由辅助模块（`browser`、`termtask`/`term_*`/`task_*`、`mcp`、`archive`、`tabular`）。
 * 依赖边界：仅导入 `core/ipc` 类型与同域 `features/agent` 模块，零 React 依赖，零假数据。
 */

import type { JsonValue, createIpcClient } from "../../core/ipc";
import type { AgentToolCall } from "./evidenceLedger";
import { makeInvalidArgumentsReceipt, type ToolReceipt } from "./receipts";

type FullIpcClient = ReturnType<typeof createIpcClient>;

export interface DesktopBrowserIpcPort
  extends Partial<
    Pick<
      FullIpcClient["browser"],
      | "navigate"
      | "attach"
      | "click"
      | "type"
      | "press"
      | "eval"
      | "scroll"
      | "wait"
      | "screenshot"
      | "cookies"
      | "storage"
      | "console"
      | "network"
      | "route"
      | "downloads"
      | "emulate"
      | "tab"
      | "userTabs"
      | "close"
      | "extractUi"
      | "peek"
      | "check"
      | "resolveRef"
    >
  > {
  readonly browserPaneTabs?: FullIpcClient["browserParity"]["browserPaneTabs"];
}

export interface DesktopTerminalIpcPort
  extends Partial<
    Pick<
      FullIpcClient["terminal"],
      | "termRunningIds"
      | "termForegroundIds"
      | "termListCommands"
      | "termOutputSpool"
      | "termHistoryPage"
      | "termCwd"
      | "termClose"
      | "termWrite"
    >
  > {}

export interface DesktopMcpIpcPort
  extends Partial<
    Pick<
      FullIpcClient["mcp"],
      "call" | "callFull" | "status" | "readResource" | "getPrompt" | "rediscover"
    >
  > {}

export interface DesktopArchiveIpcPort
  extends Partial<Pick<FullIpcClient["archive"], "extractArchive" | "readArchiveEntry">> {}

export interface DesktopTabularIpcPort
  extends Partial<Pick<FullIpcClient["tabular"], "readTableFile">> {}

export interface ExtraHandlerHelpers {
  readonly operationId: string;
  readonly toolName: string;
  readonly call: AgentToolCall;
  readonly raw: Record<string, unknown>;
  readonly workspaceRoot: string | null | undefined;
  readonly resolvePath: (rawPath: string | undefined) => string | null;
  readonly ok: (
    content: string,
    options?: { readonly mutated?: boolean; readonly exitCode?: number | null; readonly raw?: unknown },
  ) => ToolReceipt;
  readonly fail: (
    code: string,
    message: string,
    options?: { readonly attempted?: boolean; readonly exitCode?: number | null; readonly raw?: unknown },
  ) => ToolReceipt;
}

function pickStr(raw: Record<string, unknown>, ...keys: string[]): string | undefined {
  for (const key of keys) {
    const val = raw[key];
    if (typeof val === "string" && val.trim().length > 0) {
      return val;
    }
  }
  return undefined;
}

function pickOptStr(raw: Record<string, unknown>, ...keys: string[]): string | undefined {
  for (const key of keys) {
    const val = raw[key];
    if (typeof val === "string") {
      return val;
    }
  }
  return undefined;
}

function pickNum(raw: Record<string, unknown>, ...keys: string[]): number | undefined {
  for (const key of keys) {
    const val = raw[key];
    if (typeof val === "number" && Number.isFinite(val)) {
      return val;
    }
  }
  return undefined;
}

function pickBool(raw: Record<string, unknown>, ...keys: string[]): boolean | undefined {
  for (const key of keys) {
    const val = raw[key];
    if (typeof val === "boolean") {
      return val;
    }
  }
  return undefined;
}

function pickJson(raw: Record<string, unknown>, ...keys: string[]): JsonValue | null {
  for (const key of keys) {
    if (key in raw && raw[key] !== undefined) {
      return raw[key] as JsonValue;
    }
  }
  return null;
}

function stringifyResult(value: unknown): string {
  if (typeof value === "string") return value;
  try {
    return JSON.stringify(value, null, 2);
  } catch {
    return String(value);
  }
}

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

export async function handleBrowserTool(
  browser: DesktopBrowserIpcPort | undefined,
  h: ExtraHandlerHelpers,
): Promise<ToolReceipt> {
  if (!browser) {
    return h.fail("PORT_UNAVAILABLE", "当前桌面分发器未挂载 browser IPC 端口，无法执行浏览器工具。", {
      attempted: false,
    });
  }

  const rawAction =
    h.toolName === "browser"
      ? pickStr(h.raw, "action", "op", "command")?.toLowerCase() ?? ""
      : h.toolName.slice("browser_".length);
  const on = pickJson(h.raw, "on");

  const missingMethod = (methodName: string) =>
    h.fail("PORT_UNAVAILABLE", `browser IPC 端口缺少方法 ${methodName}，无法执行 ${h.toolName}。`, {
      attempted: false,
    });

  switch (rawAction) {
    case "navigate":
    case "goto": {
      if (!browser.navigate) return missingMethod("navigate");
      const url = pickStr(h.raw, "url");
      if (!url) return makeInvalidArgumentsReceipt(h.operationId, h.toolName, h.call, "missing required argument: url");
      const res = await browser.navigate({ url, on });
      return h.ok(stringifyResult(res), { mutated: true, raw: { command: "browser_navigate", result: res } });
    }
    case "attach": {
      if (!browser.attach) return missingMethod("attach");
      const res = await browser.attach({
        port: pickNum(h.raw, "port") ?? null,
        pid: pickNum(h.raw, "pid") ?? null,
        app: pickStr(h.raw, "app") ?? null,
        on,
      });
      return h.ok(stringifyResult(res), { raw: { command: "browser_attach", result: res } });
    }
    case "observe":
    case "snapshot":
    case "extract_ui": {
      if (!browser.extractUi) return missingMethod("extractUi");
      const res = await browser.extractUi({
        maxNodes: pickNum(h.raw, "maxNodes", "max_nodes") ?? null,
        on,
      });
      return h.ok(stringifyResult(res), { raw: { command: "browser_extract_ui", result: res } });
    }
    case "click": {
      if (!browser.click) return missingMethod("click");
      const selector = pickStr(h.raw, "selector", "ref", "target");
      if (!selector) {
        return makeInvalidArgumentsReceipt(h.operationId, h.toolName, h.call, "missing required argument: selector");
      }
      const res = await browser.click({ selector, on });
      return h.ok(stringifyResult(res), { mutated: true, raw: { command: "browser_click", result: res } });
    }
    case "type": {
      if (!browser.type) return missingMethod("type");
      const selector = pickStr(h.raw, "selector", "ref", "target");
      const text = pickOptStr(h.raw, "text", "value");
      if (!selector || text === undefined) {
        return makeInvalidArgumentsReceipt(
          h.operationId,
          h.toolName,
          h.call,
          "missing required arguments: selector and text",
        );
      }
      const res = await browser.type({ selector, text, on });
      return h.ok(stringifyResult(res), { mutated: true, raw: { command: "browser_type", result: res } });
    }
    case "press": {
      if (!browser.press) return missingMethod("press");
      const key = pickStr(h.raw, "key");
      if (!key) return makeInvalidArgumentsReceipt(h.operationId, h.toolName, h.call, "missing required argument: key");
      const res = await browser.press({ key, on });
      return h.ok(stringifyResult(res), { mutated: true, raw: { command: "browser_press", result: res } });
    }
    case "eval": {
      if (!browser.eval) return missingMethod("eval");
      const script = pickOptStr(h.raw, "script", "code", "expr");
      if (!script) {
        return makeInvalidArgumentsReceipt(h.operationId, h.toolName, h.call, "missing required argument: script");
      }
      const res = await browser.eval({ script, on });
      return h.ok(stringifyResult(res), { raw: { command: "browser_eval", result: res } });
    }
    case "scroll": {
      if (!browser.scroll) return missingMethod("scroll");
      const amount = pickNum(h.raw, "amount", "deltaY", "dy") ?? 0;
      const res = await browser.scroll({ amount, on });
      return h.ok(stringifyResult(res), { raw: { command: "browser_scroll", result: res } });
    }
    case "wait": {
      if (!browser.wait) return missingMethod("wait");
      const res = await browser.wait({
        selector: pickStr(h.raw, "selector") ?? null,
        ms: pickNum(h.raw, "ms", "timeoutMs", "timeout_ms") ?? null,
        on,
      });
      return h.ok(stringifyResult(res), { raw: { command: "browser_wait", result: res } });
    }
    case "screenshot": {
      if (!browser.screenshot) return missingMethod("screenshot");
      const res = await browser.screenshot({ on });
      return h.ok(stringifyResult(res), { raw: { command: "browser_screenshot", result: res } });
    }
    case "cookies": {
      if (!browser.cookies) return missingMethod("cookies");
      const res = await browser.cookies({
        domain: pickStr(h.raw, "domain") ?? null,
        url: pickStr(h.raw, "url") ?? null,
        includeValues: pickBool(h.raw, "includeValues", "include_values") ?? null,
        on,
      });
      return h.ok(stringifyResult(res), { raw: { command: "browser_cookies", result: res } });
    }
    case "storage": {
      if (!browser.storage) return missingMethod("storage");
      const res = await browser.storage({
        storageType: pickStr(h.raw, "storageType", "storage_type", "kind") ?? null,
        on,
      });
      return h.ok(stringifyResult(res), { raw: { command: "browser_storage", result: res } });
    }
    case "console": {
      if (!browser.console) return missingMethod("console");
      const res = await browser.console({
        errorsOnly: pickBool(h.raw, "errorsOnly", "errors_only") ?? null,
        on,
      });
      return h.ok(stringifyResult(res), { raw: { command: "browser_console", result: res } });
    }
    case "network": {
      if (!browser.network) return missingMethod("network");
      const res = await browser.network({
        pick: pickStr(h.raw, "pick") ?? null,
        problemsOnly: pickBool(h.raw, "problemsOnly", "problems_only") ?? null,
        on,
      });
      return h.ok(stringifyResult(res), { raw: { command: "browser_network", result: res } });
    }
    case "route": {
      if (!browser.route) return missingMethod("route");
      const res = await browser.route({
        url: pickStr(h.raw, "url", "pattern") ?? null,
        status: pickNum(h.raw, "status") ?? null,
        body: pickOptStr(h.raw, "body") ?? null,
        bodyPath: pickStr(h.raw, "bodyPath", "body_path") ?? null,
        requestHeaders: pickJson(h.raw, "requestHeaders", "request_headers"),
        responseHeaders: pickJson(h.raw, "responseHeaders", "response_headers"),
        contentType: pickStr(h.raw, "contentType", "content_type") ?? null,
        block: pickBool(h.raw, "block") ?? null,
        clear: pickBool(h.raw, "clear") ?? null,
        on,
      });
      return h.ok(stringifyResult(res), { mutated: true, raw: { command: "browser_route", result: res } });
    }
    case "downloads": {
      if (!browser.downloads) return missingMethod("downloads");
      const res = await browser.downloads({
        waitMs: pickNum(h.raw, "waitMs", "wait_ms") ?? null,
        on,
      });
      return h.ok(stringifyResult(res), { raw: { command: "browser_downloads", result: res } });
    }
    case "emulate": {
      if (!browser.emulate) return missingMethod("emulate");
      const res = await browser.emulate({
        scheme: pickStr(h.raw, "scheme") ?? null,
        network: pickJson(h.raw, "network"),
        timezone: pickStr(h.raw, "timezone") ?? null,
        locale: pickStr(h.raw, "locale") ?? null,
        latitude: pickNum(h.raw, "latitude") ?? null,
        longitude: pickNum(h.raw, "longitude") ?? null,
        userAgent: pickStr(h.raw, "userAgent", "user_agent") ?? null,
        reset: pickBool(h.raw, "reset") ?? null,
        on,
      });
      return h.ok(stringifyResult(res), { mutated: true, raw: { command: "browser_emulate", result: res } });
    }
    case "tab": {
      if (!browser.tab) return missingMethod("tab");
      const op = pickStr(h.raw, "tabOp", "op", "mode") ?? "list";
      const res = await browser.tab({
        op,
        index: pickNum(h.raw, "index") ?? null,
        url: pickStr(h.raw, "url") ?? null,
        on,
      });
      return h.ok(stringifyResult(res), { mutated: op !== "list", raw: { command: "browser_tab", result: res } });
    }
    case "user_tabs": {
      if (!browser.userTabs) return missingMethod("userTabs");
      const res = await browser.userTabs();
      return h.ok(stringifyResult(res), { raw: { command: "browser_user_tabs", result: res } });
    }
    case "pane_tabs": {
      if (!browser.browserPaneTabs) return missingMethod("browserPaneTabs");
      const res = await browser.browserPaneTabs({
        on,
        conv: pickStr(h.raw, "conv", "conversationId") ?? null,
      });
      return h.ok(stringifyResult(res), { raw: { command: "browser_pane_tabs", result: res } });
    }
    case "close": {
      if (!browser.close) return missingMethod("close");
      await browser.close({ on });
      return h.ok("浏览器会话已关闭。", { mutated: true, raw: { command: "browser_close" } });
    }
    case "peek": {
      if (!browser.peek) return missingMethod("peek");
      const res = await browser.peek({ script: pickOptStr(h.raw, "script") ?? null, on });
      return h.ok(res, { raw: { command: "browser_peek", result: res } });
    }
    case "check": {
      if (!browser.check) return missingMethod("check");
      const res = await browser.check({ script: pickOptStr(h.raw, "script") ?? null, on });
      return h.ok(stringifyResult(res), { raw: { command: "browser_check", result: res } });
    }
    case "resolve_ref": {
      if (!browser.resolveRef) return missingMethod("resolveRef");
      const selector = pickStr(h.raw, "selector", "ref");
      if (!selector) {
        return makeInvalidArgumentsReceipt(h.operationId, h.toolName, h.call, "missing required argument: selector");
      }
      const res = await browser.resolveRef({ selector, on });
      return h.ok(stringifyResult(res), { raw: { command: "browser_resolve_ref", result: res } });
    }
    default:
      return makeInvalidArgumentsReceipt(
        h.operationId,
        h.toolName,
        h.call,
        `unsupported browser action: ${rawAction || "(empty)"}`,
      );
  }
}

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

export async function handleTerminalTaskTool(
  ports: {
    readonly terminal?: DesktopTerminalIpcPort;
    readonly tasks: Partial<
      Pick<FullIpcClient["tasks"], "list" | "taskCancelCapture" | "taskCancelStaleCaptures">
    >;
  },
  h: ExtraHandlerHelpers,
): Promise<ToolReceipt> {
  const action =
    h.toolName === "termtask"
      ? pickStr(h.raw, "action", "op")?.toLowerCase() ?? "list"
      : h.toolName;

  const missingTerm = (methodName: string) =>
    h.fail("PORT_UNAVAILABLE", `terminal IPC 端口缺少方法 ${methodName}，无法执行 ${h.toolName}。`, {
      attempted: false,
    });

  switch (action) {
    case "tasks_list": {
      if (!ports.tasks.list) {
        return h.fail("PORT_UNAVAILABLE", "tasks IPC 端口缺少方法 list。", { attempted: false });
      }
      const root = h.resolvePath(pickStr(h.raw, "root", "path") ?? ".");
      if (!root) {
        return h.fail("NO_WORKSPACE", "未打开工作区，无法列出项目任务。", { attempted: false });
      }
      const res = await ports.tasks.list({ root });
      return h.ok(stringifyResult(res), { raw: { command: "tasks_list", result: res } });
    }
    case "task_cancel_capture":
    case "task_cancel":
    case "cancel": {
      if (!ports.tasks.taskCancelCapture) {
        return h.fail("PORT_UNAVAILABLE", "tasks IPC 端口缺少方法 taskCancelCapture。", { attempted: false });
      }
      const captureId = pickNum(h.raw, "captureId", "capture_id", "id");
      if (captureId === undefined) {
        return makeInvalidArgumentsReceipt(h.operationId, h.toolName, h.call, "missing required argument: captureId");
      }
      const cancelled = await ports.tasks.taskCancelCapture({ captureId });
      return h.ok(`capture ${captureId} cancel=${String(cancelled)}`, {
        mutated: cancelled,
        raw: { command: "task_cancel_capture", captureId, cancelled },
      });
    }
    case "task_cancel_stale_captures": {
      if (!ports.tasks.taskCancelStaleCaptures) {
        return h.fail("PORT_UNAVAILABLE", "tasks IPC 端口缺少方法 taskCancelStaleCaptures。", { attempted: false });
      }
      const through = pickNum(h.raw, "through");
      if (through === undefined) {
        return makeInvalidArgumentsReceipt(h.operationId, h.toolName, h.call, "missing required argument: through");
      }
      const count = await ports.tasks.taskCancelStaleCaptures({ through });
      return h.ok(`已取消 ${count} 个过期后台捕获任务。`, {
        mutated: count > 0,
        raw: { command: "task_cancel_stale_captures", count },
      });
    }
    case "term_running_ids":
    case "running":
    case "list": {
      if (!ports.terminal?.termRunningIds) return missingTerm("termRunningIds");
      const ids = await ports.terminal.termRunningIds();
      const tasksList =
        action === "list" && ports.tasks.list && h.workspaceRoot
          ? await ports.tasks.list({ root: h.workspaceRoot }).catch(() => null)
          : null;
      const payload = tasksList !== null ? { runningIds: ids ?? [], tasks: tasksList } : { runningIds: ids ?? [] };
      return h.ok(stringifyResult(payload), { raw: { command: "term_running_ids", ...payload } });
    }
    case "term_foreground_ids":
    case "foreground": {
      if (!ports.terminal?.termForegroundIds) return missingTerm("termForegroundIds");
      const ids = await ports.terminal.termForegroundIds();
      return h.ok(stringifyResult({ foregroundIds: ids ?? [] }), {
        raw: { command: "term_foreground_ids", foregroundIds: ids ?? [] },
      });
    }
    case "term_list_commands":
    case "commands": {
      if (!ports.terminal?.termListCommands) return missingTerm("termListCommands");
      const commands = await ports.terminal.termListCommands();
      return h.ok(stringifyResult(commands), { raw: { command: "term_list_commands", commands } });
    }
    case "term_output_spool":
    case "output":
    case "spool": {
      if (!ports.terminal?.termOutputSpool) return missingTerm("termOutputSpool");
      const id = pickNum(h.raw, "id", "termId", "term_id");
      if (id === undefined) {
        return makeInvalidArgumentsReceipt(h.operationId, h.toolName, h.call, "missing required argument: id");
      }
      const path = await ports.terminal.termOutputSpool({ id });
      return h.ok(path ?? "", { raw: { command: "term_output_spool", id, spoolPath: path } });
    }
    case "term_history_page":
    case "history": {
      if (!ports.terminal?.termHistoryPage) return missingTerm("termHistoryPage");
      const id = pickNum(h.raw, "id", "termId", "term_id");
      if (id === undefined) {
        return makeInvalidArgumentsReceipt(h.operationId, h.toolName, h.call, "missing required argument: id");
      }
      const page = await ports.terminal.termHistoryPage({
        id,
        offset: pickNum(h.raw, "offset") ?? null,
        line: pickNum(h.raw, "line") ?? null,
        lines: pickNum(h.raw, "lines") ?? null,
        maxBytes: pickNum(h.raw, "maxBytes", "max_bytes") ?? null,
      });
      return h.ok(page.text || stringifyResult(page), { raw: { command: "term_history_page", page } });
    }
    case "term_cwd":
    case "cwd": {
      if (!ports.terminal?.termCwd) return missingTerm("termCwd");
      const id = pickNum(h.raw, "id", "termId", "term_id");
      if (id === undefined) {
        return makeInvalidArgumentsReceipt(h.operationId, h.toolName, h.call, "missing required argument: id");
      }
      const cwd = await ports.terminal.termCwd({ id });
      return h.ok(cwd ?? "", { raw: { command: "term_cwd", id, cwd } });
    }
    case "term_close":
    case "term_stop":
    case "close":
    case "stop":
    case "kill": {
      const captureId = pickNum(h.raw, "captureId", "capture_id");
      if (captureId !== undefined && ports.tasks.taskCancelCapture) {
        const cancelled = await ports.tasks.taskCancelCapture({ captureId });
        return h.ok(`capture ${captureId} cancel=${String(cancelled)}`, {
          mutated: cancelled,
          raw: { command: "task_cancel_capture", captureId, cancelled },
        });
      }
      if (!ports.terminal?.termClose) return missingTerm("termClose");
      const id = pickNum(h.raw, "id", "termId", "term_id");
      if (id === undefined) {
        return makeInvalidArgumentsReceipt(h.operationId, h.toolName, h.call, "missing required argument: id");
      }
      await ports.terminal.termClose({ id });
      return h.ok(`已停止终端会话 ${id}。`, { mutated: true, raw: { command: "term_close", id } });
    }
    case "term_write":
    case "write": {
      if (!ports.terminal?.termWrite) return missingTerm("termWrite");
      const id = pickNum(h.raw, "id", "termId", "term_id");
      const data = pickOptStr(h.raw, "data", "input", "text");
      if (id === undefined || data === undefined) {
        return makeInvalidArgumentsReceipt(
          h.operationId,
          h.toolName,
          h.call,
          "missing required arguments: id and data",
        );
      }
      await ports.terminal.termWrite({ id, data });
      return h.ok(`已向终端会话 ${id} 写入 ${data.length} 字符。`, {
        mutated: true,
        raw: { command: "term_write", id, bytes: data.length },
      });
    }
    default:
      return makeInvalidArgumentsReceipt(
        h.operationId,
        h.toolName,
        h.call,
        `unsupported termtask action: ${action}`,
      );
  }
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

export async function handleMcpTool(
  mcp: DesktopMcpIpcPort | undefined,
  h: ExtraHandlerHelpers,
): Promise<ToolReceipt> {
  if (!mcp) {
    return h.fail("PORT_UNAVAILABLE", "当前桌面分发器未挂载 mcp IPC 端口，无法调用 MCP 工具。", {
      attempted: false,
    });
  }

  const name = pickStr(h.raw, "server", "name", "serverName", "server_name");
  const root = h.resolvePath(pickStr(h.raw, "root") ?? ".") ?? "";
  if (!name) {
    return makeInvalidArgumentsReceipt(h.operationId, h.toolName, h.call, "missing required argument: name (MCP server)");
  }

  const action =
    h.toolName === "mcp"
      ? pickStr(h.raw, "action", "op")?.toLowerCase() ?? "call"
      : h.toolName === "mcp_call_tool" || h.toolName === "mcp_call_full" || h.toolName === "mcp_call"
        ? "call"
        : h.toolName.slice("mcp_".length);

  switch (action) {
    case "call": {
      const tool = pickStr(h.raw, "tool", "toolName", "tool_name");
      if (!tool) {
        return makeInvalidArgumentsReceipt(h.operationId, h.toolName, h.call, "missing required argument: tool");
      }
      const args = pickJson(h.raw, "args", "arguments", "input");
      if (mcp.callFull) {
        const res = await mcp.callFull({ name, root, tool, args });
        const content = res.text || stringifyResult(res.structuredContent ?? res.content);
        if (res.isError) {
          return h.fail("MCP_TOOL_ERROR", content || `MCP 工具 ${name}/${tool} 返回错误。`, {
            attempted: true,
            raw: { command: "mcp_call_full", result: res },
          });
        }
        return h.ok(content, { raw: { command: "mcp_call_full", result: res } });
      }
      if (mcp.call) {
        const res = await mcp.call({ name, root, tool, args });
        return h.ok(res, { raw: { command: "mcp_call", result: res } });
      }
      return h.fail("PORT_UNAVAILABLE", "mcp IPC 端口缺少 callFull/call 方法。", { attempted: false });
    }
    case "status": {
      if (!mcp.status) {
        return h.fail("PORT_UNAVAILABLE", "mcp IPC 端口缺少 status 方法。", { attempted: false });
      }
      const connected = await mcp.status({ name, root });
      return h.ok(stringifyResult({ name, connected }), { raw: { command: "mcp_status", name, connected } });
    }
    case "read_resource": {
      if (!mcp.readResource) {
        return h.fail("PORT_UNAVAILABLE", "mcp IPC 端口缺少 readResource 方法。", { attempted: false });
      }
      const uri = pickStr(h.raw, "uri");
      if (!uri) {
        return makeInvalidArgumentsReceipt(h.operationId, h.toolName, h.call, "missing required argument: uri");
      }
      const res = await mcp.readResource({ name, root, uri });
      return h.ok(stringifyResult(res), { raw: { command: "mcp_read_resource", result: res } });
    }
    case "get_prompt": {
      if (!mcp.getPrompt) {
        return h.fail("PORT_UNAVAILABLE", "mcp IPC 端口缺少 getPrompt 方法。", { attempted: false });
      }
      const prompt = pickStr(h.raw, "prompt", "promptName", "prompt_name");
      if (!prompt) {
        return makeInvalidArgumentsReceipt(h.operationId, h.toolName, h.call, "missing required argument: prompt");
      }
      const res = await mcp.getPrompt({ name, root, prompt, args: pickJson(h.raw, "args", "arguments") });
      return h.ok(stringifyResult(res), { raw: { command: "mcp_get_prompt", result: res } });
    }
    case "rediscover": {
      if (!mcp.rediscover) {
        return h.fail("PORT_UNAVAILABLE", "mcp IPC 端口缺少 rediscover 方法。", { attempted: false });
      }
      const res = await mcp.rediscover({ name, root });
      return h.ok(stringifyResult(res), { raw: { command: "mcp_rediscover", result: res } });
    }
    default:
      return makeInvalidArgumentsReceipt(h.operationId, h.toolName, h.call, `unsupported mcp action: ${action}`);
  }
}

export async function handleArchiveTabularTool(
  ports: {
    readonly archive?: DesktopArchiveIpcPort;
    readonly tabular?: DesktopTabularIpcPort;
  },
  h: ExtraHandlerHelpers,
): Promise<ToolReceipt | null> {
  switch (h.toolName) {
    case "extract_archive": {
      if (!ports.archive?.extractArchive) {
        return h.fail("PORT_UNAVAILABLE", "当前桌面分发器未挂载 archive IPC 端口。", { attempted: false });
      }
      const path = h.resolvePath(pickStr(h.raw, "path", "archivePath", "archive_path"));
      const dest = h.resolvePath(pickStr(h.raw, "dest", "destination", "outDir"));
      if (!path || !dest) {
        return makeInvalidArgumentsReceipt(
          h.operationId,
          h.toolName,
          h.call,
          "missing required arguments: path and dest",
        );
      }
      const res = await ports.archive.extractArchive({
        path,
        dest,
        budget: pickNum(h.raw, "budget") ?? null,
      });
      return h.ok(stringifyResult(res), { mutated: true, raw: { command: "extract_archive", result: res } });
    }
    case "read_archive_entry": {
      if (!ports.archive?.readArchiveEntry) {
        return h.fail("PORT_UNAVAILABLE", "当前桌面分发器未挂载 archive IPC 端口。", { attempted: false });
      }
      const path = h.resolvePath(pickStr(h.raw, "path", "archivePath", "archive_path"));
      const entry = pickStr(h.raw, "entry", "entryPath", "entry_path");
      if (!path || !entry) {
        return makeInvalidArgumentsReceipt(
          h.operationId,
          h.toolName,
          h.call,
          "missing required arguments: path and entry",
        );
      }
      const res = await ports.archive.readArchiveEntry({
        path,
        entry,
        maxBytes: pickNum(h.raw, "maxBytes", "max_bytes") ?? null,
      });
      return h.ok(res.text ?? stringifyResult(res), { raw: { command: "read_archive_entry", result: res } });
    }
    case "read_table_file":
    case "tabular": {
      if (!ports.tabular?.readTableFile) {
        return h.fail("PORT_UNAVAILABLE", "当前桌面分发器未挂载 tabular IPC 端口。", { attempted: false });
      }
      const path = h.resolvePath(pickStr(h.raw, "path", "filePath", "file_path"));
      if (!path) {
        return makeInvalidArgumentsReceipt(h.operationId, h.toolName, h.call, "missing required argument: path");
      }
      const res = await ports.tabular.readTableFile({
        path,
        maxRows: pickNum(h.raw, "maxRows", "max_rows") ?? null,
      });
      return h.ok(stringifyResult(res), { raw: { command: "read_table_file", result: res } });
    }
    default:
      return null;
  }
}
