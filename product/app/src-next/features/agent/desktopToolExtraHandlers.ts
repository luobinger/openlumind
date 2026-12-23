/**
 * 桌面端 Agent 扩展工具路由辅助模块（`browser`、`termtask`/`term_*`/`task_*`、`mcp`、`archive`、`tabular`）。
 * 依赖边界：仅导入 `core/ipc` 类型与同域 `features/agent` 模块，零 React 依赖，零假数据。
 */

import type { JsonValue, createIpcClient } from "../../core/ipc";
import type { AgentToolCall, ArtifactProbeFile, ArtifactProbeReply } from "./evidenceLedger";
import { makeInvalidArgumentsReceipt, type ToolReceipt } from "./receipts";
import { BROWSER_DOM_ACTIONS, handleBrowserDomAction } from "./browserDomActions";
import {
  BROWSER_TOOL_NAMES,
  MCP_TOOL_NAMES,
  TERMINAL_TASK_TOOL_NAMES,
  browserActionOf,
  encodeTerminalKeys,
  mcpActionOf,
  terminalTargetId,
  terminalTaskAction,
  terminalWriteData,
} from "./toolClassification";

export { BROWSER_TOOL_NAMES, MCP_TOOL_NAMES, TERMINAL_TASK_TOOL_NAMES };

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
      | "uploadFile"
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
      | "call" | "callFull" | "status" | "readResource" | "getPrompt" | "rediscover"
      | "userConfig" | "saveUserConfig"
    >
  > {}

export interface DesktopArchiveIpcPort
  extends Partial<Pick<FullIpcClient["archive"], "extractArchive" | "readArchiveEntry">> {}

export interface DesktopTabularIpcPort
  extends Partial<Pick<FullIpcClient["tabular"], "readTableFile">> {}

export interface DesktopAgentRuntimeIpcPort
  extends Partial<Pick<FullIpcClient["agentRuntime"], "artifactProbe">> {}

export interface DesktopCompatIpcPort
  extends Partial<Pick<FullIpcClient["openlumindCompat"], "createDirectory">> {}

export interface DesktopExtraFilesIpcPort
  extends Partial<
    Pick<
      FullIpcClient["files"],
      | "readDocument" | "readFileBytes" | "readLogTail" | "createProjectDir"
      | "deletePath" | "renamePath" | "copyPath" | "createDir"
    >
  > {}

export interface ExtraHandlerHelpers {
  readonly operationId: string;
  readonly toolName: string;
  readonly call: AgentToolCall;
  readonly raw: Record<string, unknown>;
  readonly workspaceRoot: string | null | undefined;
  readonly sessionId?: string | null | undefined;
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
  /** 仅 Agent 工具提交路径可注入：是否追加 Co-authored-by: OpenLumind。 */
  readonly commitAttribution?: boolean;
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

export async function handleBrowserTool(
  browser: DesktopBrowserIpcPort | undefined,
  h: ExtraHandlerHelpers,
): Promise<ToolReceipt> {
  if (!browser) {
    return h.fail("PORT_UNAVAILABLE", "当前桌面分发器未挂载 browser IPC 端口，无法执行浏览器工具。", {
      attempted: false,
    });
  }

  const rawAction = browserActionOf(h.toolName, h.raw);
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
    case "upload": {
      if (!browser.uploadFile) return missingMethod("uploadFile");
      const selector = pickStr(h.raw, "selector", "ref", "target");
      const rawPaths = h.raw.paths;
      if (!selector) {
        return makeInvalidArgumentsReceipt(h.operationId, h.toolName, h.call, "missing required argument: selector");
      }
      if (!Array.isArray(rawPaths) || rawPaths.length === 0 || rawPaths.some((item) => typeof item !== "string" || !item.trim())) {
        return makeInvalidArgumentsReceipt(
          h.operationId,
          h.toolName,
          h.call,
          "missing required argument: paths (non-empty string array)",
        );
      }
      const paths: string[] = [];
      for (const item of rawPaths) {
        const resolved = h.resolvePath(item);
        if (!resolved) {
          return h.fail("NO_WORKSPACE", "未打开工作区且上传路径为相对路径，无法解析上传文件。", { attempted: false });
        }
        paths.push(resolved);
      }
      const res = await browser.uploadFile({ selector, paths, on });
      return h.ok(stringifyResult(res), { mutated: true, raw: { command: "browser_upload_file", selector, paths, result: res } });
    }
    case "back":
    case "forward":
    case "reload": {
      if (!browser.eval) return missingMethod("eval");
      const script =
        rawAction === "back"
          ? '(() => { history.back(); return { action: "back", triggered: true }; })()'
          : rawAction === "forward"
            ? '(() => { history.forward(); return { action: "forward", triggered: true }; })()'
            : '(() => { location.reload(); return { action: "reload", triggered: true }; })()';
      const res = await browser.eval({ script, on });
      return h.ok(stringifyResult(res), { mutated: true, raw: { command: `browser_${rawAction}`, result: res } });
    }
    case "hover":
    case "focus":
    case "blur":
    case "clear":
    case "select":
    case "dblclick":
    case "rightclick":
    case "append":
    case "toggle":
    case "uncheck":
    case "wheel":
    case "read":
    case "find":
    case "assert": {
      if (!browser.eval) return missingMethod("eval");
      if (!BROWSER_DOM_ACTIONS.has(rawAction)) return missingMethod("eval");
      return await handleBrowserDomAction(rawAction, (args) => browser.eval!(args as { script: string; on?: JsonValue | null }), on, h);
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

export async function handleTerminalTaskTool(
  ports: {
    readonly terminal?: DesktopTerminalIpcPort;
    readonly tasks: Partial<
      Pick<FullIpcClient["tasks"], "list" | "taskCancelCapture" | "taskCancelStaleCaptures">
    >;
    readonly files?: DesktopExtraFilesIpcPort;
  },
  h: ExtraHandlerHelpers,
): Promise<ToolReceipt> {
  // 动作别名与分类/门禁共用 toolClassification：termtask write/send/term_write 归一为 write。
  const action = terminalTaskAction(h.toolName, h.raw);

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
    case "cancel_stale": {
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
    case "foreground": {
      if (!ports.terminal?.termForegroundIds) return missingTerm("termForegroundIds");
      const ids = await ports.terminal.termForegroundIds();
      return h.ok(stringifyResult({ foregroundIds: ids ?? [] }), {
        raw: { command: "term_foreground_ids", foregroundIds: ids ?? [] },
      });
    }
    case "commands": {
      if (!ports.terminal?.termListCommands) return missingTerm("termListCommands");
      const commands = await ports.terminal.termListCommands();
      return h.ok(stringifyResult(commands), { raw: { command: "term_list_commands", commands } });
    }
    case "output": {
      if (!ports.terminal?.termOutputSpool) return missingTerm("termOutputSpool");
      const id = terminalTargetId(h.raw);
      if (id === undefined) {
        return makeInvalidArgumentsReceipt(h.operationId, h.toolName, h.call, "missing required argument: id");
      }
      const path = await ports.terminal.termOutputSpool({ id });
      return h.ok(path ?? "", { raw: { command: "term_output_spool", id, spoolPath: path } });
    }
    case "history": {
      if (!ports.terminal?.termHistoryPage) return missingTerm("termHistoryPage");
      const id = terminalTargetId(h.raw);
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
    case "cwd": {
      if (!ports.terminal?.termCwd) return missingTerm("termCwd");
      const id = terminalTargetId(h.raw);
      if (id === undefined) {
        return makeInvalidArgumentsReceipt(h.operationId, h.toolName, h.call, "missing required argument: id");
      }
      const cwd = await ports.terminal.termCwd({ id });
      return h.ok(cwd ?? "", { raw: { command: "term_cwd", id, cwd } });
    }
    case "close": {
      const captureId = pickNum(h.raw, "captureId", "capture_id");
      if (captureId !== undefined && ports.tasks.taskCancelCapture) {
        const cancelled = await ports.tasks.taskCancelCapture({ captureId });
        return h.ok(`capture ${captureId} cancel=${String(cancelled)}`, {
          mutated: cancelled,
          raw: { command: "task_cancel_capture", captureId, cancelled },
        });
      }
      if (!ports.terminal?.termClose) return missingTerm("termClose");
      const id = terminalTargetId(h.raw);
      if (id === undefined) {
        return makeInvalidArgumentsReceipt(h.operationId, h.toolName, h.call, "missing required argument: id");
      }
      await ports.terminal.termClose({ id });
      return h.ok(`已停止终端会话 ${id}。`, { mutated: true, raw: { command: "term_close", id } });
    }
    case "logs": {
      // 目录 `terminal logs` 读日志文件尾部；没有对应后端时如实报端口缺失，不假装有输出。
      const rawPath = pickStr(h.raw, "path", "file_path", "filePath");
      if (!rawPath) {
        return makeInvalidArgumentsReceipt(h.operationId, h.toolName, h.call, "missing required argument: path");
      }
      if (!ports.files?.readLogTail) {
        return h.fail("PORT_UNAVAILABLE", "files IPC 端口缺少 readLogTail 方法，无法读取日志尾。", {
          attempted: false,
        });
      }
      const resolved = rawPath.startsWith("~/") ? rawPath : h.resolvePath(rawPath);
      if (!resolved) {
        return h.fail("NO_WORKSPACE", "未打开工作区且路径为相对路径，无法读取日志尾。", { attempted: false });
      }
      const lines = pickNum(h.raw, "lines") ?? null;
      const content = await ports.files.readLogTail({ path: resolved, lines, maxBytes: null });
      return h.ok(content, { raw: { command: "read_log_tail", path: resolved, lines } });
    }
    case "write": {
      if (!ports.terminal?.termWrite) return missingTerm("termWrite");
      const id = terminalTargetId(h.raw);
      let keysEncoded = false;
      if (h.raw.keys !== undefined) {
        const encoded = encodeTerminalKeys(h.raw.keys);
        if (!encoded.ok) {
          return makeInvalidArgumentsReceipt(h.operationId, h.toolName, h.call, encoded.error);
        }
        keysEncoded = encoded.data.length > 0;
      }
      const data = terminalWriteData(h.raw);
      if (id === undefined || data === undefined) {
        return makeInvalidArgumentsReceipt(
          h.operationId,
          h.toolName,
          h.call,
          "missing required arguments: id and data (or keys)",
        );
      }
      await ports.terminal.termWrite({ id, data });
      return h.ok(`已向终端会话 ${id} 写入 ${data.length} 字符。`, {
        mutated: true,
        raw: { command: "term_write", id, bytes: data.length, keysEncoded },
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

  const action = mcpActionOf(h.toolName, h.raw);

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

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function parseArtifactProbeFiles(value: unknown): ArtifactProbeFile[] {
  if (!Array.isArray(value)) {
    return [];
  }
  const files: ArtifactProbeFile[] = [];
  for (const item of value) {
    if (!isRecord(item)) continue;
    const path = typeof item.path === "string" ? item.path : "";
    const sha256 = typeof item.sha256 === "string" ? item.sha256 : "";
    const bytes = typeof item.bytes === "number" && Number.isSafeInteger(item.bytes) ? item.bytes : -1;
    if (path && sha256 && bytes >= 0) {
      files.push({ path, sha256, bytes });
    }
  }
  return files;
}

/**
 * 将 Rust `agent_artifact_probe` 返回的松散 JSON 规范化为与 `evidenceLedger` 对齐的 `ArtifactProbeReply`。
 */
export function normalizeArtifactProbeReply(raw: JsonValue | null | undefined): ArtifactProbeReply {
  if (!isRecord(raw)) {
    return { status: "unavailable" };
  }
  const status =
    typeof raw.status === "string" && raw.status.trim().length > 0
      ? raw.status.trim()
      : typeof raw.token === "string" && raw.token.trim().length > 0
        ? "ok"
        : "unavailable";
  const token = typeof raw.token === "string" ? raw.token : undefined;
  const problem = typeof raw.problem === "string" ? raw.problem : undefined;
  const files = Array.isArray(raw.files) ? parseArtifactProbeFiles(raw.files) : undefined;
  return {
    status,
    ...(token !== undefined ? { token } : {}),
    ...(problem !== undefined ? { problem } : {}),
    ...(files !== undefined ? { files } : {}),
  };
}

function isArtifactProbeReplyStrictlyValid(reply: ArtifactProbeReply): boolean {
  return (
    reply.status === "verified" &&
    Array.isArray(reply.files) &&
    reply.files.length > 0 &&
    reply.files.every(
      (f) =>
        typeof f.path === "string" &&
        f.path.length > 0 &&
        /^[a-f0-9]{64}$/.test(f.sha256) &&
        Number.isSafeInteger(f.bytes) &&
        f.bytes > 0,
    )
  );
}

export async function handleDocumentArtifactTool(
  ports: {
    readonly files?: DesktopExtraFilesIpcPort;
    readonly agentRuntime?: DesktopAgentRuntimeIpcPort;
    readonly compat?: DesktopCompatIpcPort;
  },
  h: ExtraHandlerHelpers,
): Promise<ToolReceipt | null> {
  switch (h.toolName) {
    case "agent_artifact_probe": {
      if (!ports.agentRuntime?.artifactProbe) {
        return h.fail("PORT_UNAVAILABLE", "当前桌面分发器未挂载 agentRuntime.artifactProbe IPC 端口。", {
          attempted: false,
        });
      }
      const action = pickStr(h.raw, "action", "op")?.toLowerCase();
      if (action !== "begin" && action !== "verify" && action !== "release") {
        return makeInvalidArgumentsReceipt(
          h.operationId,
          h.toolName,
          h.call,
          `invalid action for agent_artifact_probe: ${action || "(empty)"} (expected begin | verify | release)`,
        );
      }
      const root = h.resolvePath(pickStr(h.raw, "root", "path") ?? ".");
      if (!root) {
        return h.fail("NO_WORKSPACE", "未打开工作区，无法执行产物校验 agent_artifact_probe。", {
          attempted: false,
        });
      }
      const sessionId = pickStr(h.raw, "sessionId", "session_id") ?? h.sessionId ?? undefined;
      if (!sessionId) {
        return makeInvalidArgumentsReceipt(
          h.operationId,
          h.toolName,
          h.call,
          "missing required argument: sessionId",
        );
      }
      const token = pickStr(h.raw, "token") ?? null;
      if ((action === "verify" || action === "release") && !token) {
        return makeInvalidArgumentsReceipt(
          h.operationId,
          h.toolName,
          h.call,
          `missing required argument: token (for action=${action})`,
        );
      }
      const rawReply = await ports.agentRuntime.artifactProbe({
        root,
        sessionId,
        action,
        token,
      });
      const reply = normalizeArtifactProbeReply(rawReply);

      if (action === "begin") {
        if (!reply.token) {
          return h.fail(
            "ARTIFACT_PROBE_UNAVAILABLE",
            `agent_artifact_probe(begin) 未返回有效基线 token（status=${reply.status}）。`,
            { attempted: true, raw: reply },
          );
        }
        return h.ok(stringifyResult(reply), { raw: reply });
      }
      if (action === "release") {
        if (reply.status !== "released") {
          return h.fail(
            "ARTIFACT_PROBE_UNAVAILABLE",
            `agent_artifact_probe(release) 未能释放基线（status=${reply.status}）。`,
            { attempted: true, raw: reply },
          );
        }
        return h.ok(stringifyResult(reply), { raw: reply });
      }
      if (!isArtifactProbeReplyStrictlyValid(reply)) {
        const problemHint = reply.problem ? `（问题文件：${reply.problem}）` : "";
        return h.fail(
          "ARTIFACT_PROBE_FAILED",
          `产物校验未通过：status=${reply.status}${problemHint}`,
          { attempted: true, raw: reply },
        );
      }
      return h.ok(stringifyResult(reply), {
        raw: { ...reply, command: "agent_artifact_probe", artifactVerified: true },
      });
    }

    case "read_document": {
      if (!ports.files?.readDocument) {
        return h.fail("PORT_UNAVAILABLE", "files IPC 端口缺少 readDocument 方法。", { attempted: false });
      }
      const rawPath = pickStr(h.raw, "path", "filePath", "file_path");
      if (!rawPath) {
        return makeInvalidArgumentsReceipt(h.operationId, h.toolName, h.call, "missing required argument: path");
      }
      const resolved = h.resolvePath(rawPath);
      if (!resolved) {
        return h.fail("NO_WORKSPACE", "未打开工作区且路径为相对路径，无法读取文档。", { attempted: false });
      }
      const text = await ports.files.readDocument({ path: resolved });
      return h.ok(text, { raw: { command: "read_document", path: resolved, chars: text.length } });
    }

    case "read_file_bytes": {
      if (!ports.files?.readFileBytes) {
        return h.fail("PORT_UNAVAILABLE", "files IPC 端口缺少 readFileBytes 方法。", { attempted: false });
      }
      const rawPath = pickStr(h.raw, "path", "filePath", "file_path");
      if (!rawPath) {
        return makeInvalidArgumentsReceipt(h.operationId, h.toolName, h.call, "missing required argument: path");
      }
      const resolved = h.resolvePath(rawPath);
      if (!resolved) {
        return h.fail("NO_WORKSPACE", "未打开工作区且路径为相对路径，无法读取二进制文件。", { attempted: false });
      }
      const base64 = await ports.files.readFileBytes({ path: resolved });
      const maxBytes = pickNum(h.raw, "maxBytes", "max_bytes", "limit");
      if (maxBytes !== undefined && maxBytes > 0) {
        const alignedChars = Math.ceil(Math.trunc(maxBytes) / 3) * 4;
        const truncated = base64.length > alignedChars;
        const slice = truncated ? base64.slice(0, alignedChars) : base64;
        return h.ok(slice, {
          raw: {
            command: "read_file_bytes",
            path: resolved,
            encoding: "base64",
            totalBase64Length: base64.length,
            truncated,
            maxBytes: Math.trunc(maxBytes),
          },
        });
      }
      return h.ok(base64, {
        raw: {
          command: "read_file_bytes",
          path: resolved,
          encoding: "base64",
          totalBase64Length: base64.length,
          truncated: false,
        },
      });
    }

    case "read_log_tail": {
      if (!ports.files?.readLogTail) {
        return h.fail("PORT_UNAVAILABLE", "files IPC 端口缺少 readLogTail 方法。", { attempted: false });
      }
      const rawPath = pickStr(h.raw, "path", "filePath", "file_path");
      if (!rawPath) {
        return makeInvalidArgumentsReceipt(h.operationId, h.toolName, h.call, "missing required argument: path");
      }
      // Rust `read_log_tail` 自行展开 `~/`，不能前置拼接工作区根目录。
      const resolved = rawPath.startsWith("~/") ? rawPath : h.resolvePath(rawPath);
      if (!resolved) {
        return h.fail("NO_WORKSPACE", "未打开工作区且路径为相对路径，无法读取日志尾。", { attempted: false });
      }
      const lines = pickNum(h.raw, "lines") ?? null;
      const maxBytes = pickNum(h.raw, "maxBytes", "max_bytes") ?? null;
      const content = await ports.files.readLogTail({ path: resolved, lines, maxBytes });
      return h.ok(content, {
        raw: { command: "read_log_tail", path: resolved, lines, maxBytes },
      });
    }

    case "create_directory": {
      if (!ports.compat?.createDirectory) {
        return h.fail("PORT_UNAVAILABLE", "openlumindCompat IPC 端口缺少 createDirectory 方法。", {
          attempted: false,
        });
      }
      const rawPath = pickStr(h.raw, "path", "dir", "directory", "target_dir");
      if (!rawPath) {
        return makeInvalidArgumentsReceipt(h.operationId, h.toolName, h.call, "missing required argument: path");
      }
      const resolved = h.resolvePath(rawPath);
      if (!resolved) {
        return h.fail("NO_WORKSPACE", "未打开工作区且路径为相对路径，无法创建目录。", { attempted: false });
      }
      const created = await ports.compat.createDirectory({ path: resolved });
      return h.ok(created ? `已创建目录 ${resolved}` : `未能创建目录 ${resolved}`, {
        mutated: created,
        raw: { command: "create_directory", path: resolved, created },
      });
    }

    case "create_project_dir": {
      if (!ports.files?.createProjectDir) {
        return h.fail("PORT_UNAVAILABLE", "files IPC 端口缺少 createProjectDir 方法。", { attempted: false });
      }
      const name = pickStr(h.raw, "name", "projectName", "project_name");
      if (!name) {
        return makeInvalidArgumentsReceipt(h.operationId, h.toolName, h.call, "missing required argument: name");
      }
      const createdPath = await ports.files.createProjectDir({ name });
      return h.ok(createdPath, {
        mutated: true,
        raw: { command: "create_project_dir", name, path: createdPath },
      });
    }

    default:
      return null;
  }
}
