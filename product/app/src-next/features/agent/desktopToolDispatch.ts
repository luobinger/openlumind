/**
 * 桌面端真实 Agent 工具分发器（`features/agent/desktopToolDispatch.ts`）。
 * 将模型发出的工具调用参数解析后分发到对应真实 Rust IPC（零假数据、零模拟回执）。
 * 依赖边界：仅导入 `core/ipc` 类型与同域 `features/agent` 模块，不依赖 React。
 */

import { ipc, type createIpcClient } from "../../core/ipc";
import type { AgentToolCall } from "./evidenceLedger";
import {
  mergeSubagentReports, parseSubagentRequests, type SubagentSpawnRequest, type SubagentSpawnResult,
} from "./subagentRequests";
import {
  BROWSER_TOOL_NAMES,
  MCP_TOOL_NAMES,
  TERMINAL_TASK_TOOL_NAMES,
  handleArchiveTabularTool,
  handleBrowserTool,
  handleDocumentArtifactTool,
  handleMcpTool,
  handleTerminalTaskTool,
  type DesktopAgentRuntimeIpcPort,
  type DesktopArchiveIpcPort,
  type DesktopBrowserIpcPort,
  type DesktopCompatIpcPort,
  type DesktopExtraFilesIpcPort,
  type DesktopMcpIpcPort,
  type DesktopTabularIpcPort,
  type DesktopTerminalIpcPort,
} from "./desktopToolExtraHandlers";
import { routeMachineToolCall, type MachineToolCall } from "./machineTool";
import {
  extractFirstActionableError,
  makeCancelledReceipt,
  makeDeniedReceipt,
  makeInvalidArgumentsReceipt,
  summarizeToolArgs,
  type ToolReceipt,
} from "./receipts";

type FullIpcClient = ReturnType<typeof createIpcClient>;

export type { SubagentSpawnRequest, SubagentSpawnResult } from "./subagentRequests";

export interface DesktopToolIpcPorts {
  readonly files: Pick<
    FullIpcClient["files"],
    | "readTextFile"
    | "writeTextFileIfUnchangedHashed"
    | "editTextFile"
    | "readDir"
    | "listProjectFiles"
    | "searchInProject"
    | "findFilesScan"
  > &
    Partial<Pick<FullIpcClient["files"], "replaceInProject" | "replaceInFile">> &
    DesktopExtraFilesIpcPort;
  readonly tasks: Pick<FullIpcClient["tasks"], "taskRunCapture"> &
    Partial<Pick<FullIpcClient["tasks"], "list" | "taskCancelCapture" | "taskCancelStaleCaptures">>;
  readonly ai: Pick<FullIpcClient["ai"], "webSearch" | "webFetch">;
  readonly machine: Pick<FullIpcClient["machine"], "probeCommand">;
  readonly browser?: DesktopBrowserIpcPort;
  readonly terminal?: DesktopTerminalIpcPort;
  readonly mcp?: DesktopMcpIpcPort;
  readonly archive?: DesktopArchiveIpcPort;
  readonly tabular?: DesktopTabularIpcPort;
  readonly agentRuntime?: DesktopAgentRuntimeIpcPort;
  readonly compat?: DesktopCompatIpcPort;
}

export interface CreateDesktopToolDispatchOptions {
  readonly getWorkspaceRoot: () => string | null | undefined;
  readonly getSessionId?: () => string | null | undefined;
  readonly ipcPorts: DesktopToolIpcPorts;
  readonly operationIdPrefix?: string;
  readonly onSpawnSubagent?: (
    request: SubagentSpawnRequest,
    signal: AbortSignal,
  ) => Promise<SubagentSpawnResult>;
}

export function createDefaultDesktopToolIpcPorts(): DesktopToolIpcPorts {
  return {
    files: ipc.files,
    tasks: ipc.tasks,
    ai: ipc.ai,
    machine: ipc.machine,
    browser: {
      ...ipc.browser,
      browserPaneTabs: ipc.browserParity.browserPaneTabs,
    },
    terminal: ipc.terminal,
    mcp: ipc.mcp,
    archive: ipc.archive,
    tabular: ipc.tabular,
    agentRuntime: ipc.agentRuntime,
    compat: ipc.openlumindCompat,
  };
}

async function computeSha256Hex(content: string): Promise<string> {
  const bytes = new TextEncoder().encode(content);
  const digest = await globalThis.crypto.subtle.digest("SHA-256", bytes);
  return Array.from(new Uint8Array(digest))
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
}

interface ParsedMultiEditItem {
  readonly oldString: string;
  readonly newString: string;
  readonly replaceAll: boolean;
}

function parseMultiEditItems(raw: Record<string, unknown>): ParsedMultiEditItem[] | null {
  const list = raw.edits;
  if (!Array.isArray(list) || list.length === 0) {
    return null;
  }
  const items: ParsedMultiEditItem[] = [];
  for (const entry of list) {
    if (!entry || typeof entry !== "object") return null;
    const rec = entry as Record<string, unknown>;
    const oldString = pickOptionalString(rec, "oldString", "old_string", "oldText", "Target", "search");
    const newString = pickOptionalString(rec, "newString", "new_string", "newText", "Replacement", "replace");
    if (oldString === undefined || newString === undefined || oldString.length === 0) {
      return null;
    }
    items.push({
      oldString,
      newString,
      replaceAll: Boolean(rec.replaceAll ?? rec.replace_all ?? false),
    });
  }
  return items;
}

function isAbsolutePath(target: string): boolean {
  return target.startsWith("/") || /^[A-Za-z]:[\\/]/.test(target);
}

function resolveWorkspacePath(rawPath: string | undefined, workspaceRoot: string | null | undefined): string | null {
  const trimmed = String(rawPath ?? "").trim();
  const root = String(workspaceRoot ?? "").trim().replace(/\/+$/, "");
  if (!trimmed) {
    return root || null;
  }
  if (isAbsolutePath(trimmed)) {
    return trimmed;
  }
  if (!root) {
    return null;
  }
  if (trimmed === ".") {
    return root;
  }
  const normalizedRel = trimmed.replace(/^\.\//, "");
  return `${root}/${normalizedRel}`;
}

function pickString(call: Record<string, unknown>, ...keys: string[]): string | undefined {
  for (const key of keys) {
    const val = call[key];
    if (typeof val === "string" && val.trim().length > 0) {
      return val;
    }
  }
  return undefined;
}

function pickOptionalString(call: Record<string, unknown>, ...keys: string[]): string | undefined {
  for (const key of keys) {
    const val = call[key];
    if (typeof val === "string") {
      return val;
    }
  }
  return undefined;
}

function makeSuccessReceipt(
  operationId: string,
  toolName: string,
  args: unknown,
  content: string,
  options?: {
    readonly mutated?: boolean;
    readonly exitCode?: number | null;
    readonly raw?: unknown;
  },
): ToolReceipt {
  return {
    operationId,
    toolName,
    status: "executed",
    attempted: true,
    ok: true,
    mutated: options?.mutated ?? false,
    argsSummary: summarizeToolArgs(args),
    exitCode: options?.exitCode ?? null,
    firstError: null,
    content,
    raw: options?.raw,
  };
}

function makeFailedReceipt(
  operationId: string,
  toolName: string,
  args: unknown,
  code: string,
  message: string,
  options?: {
    readonly attempted?: boolean;
    readonly exitCode?: number | null;
    readonly raw?: unknown;
  },
): ToolReceipt {
  const attempted = options?.attempted ?? true;
  return {
    operationId,
    toolName,
    status: "failed",
    attempted,
    ok: false,
    mutated: false,
    argsSummary: summarizeToolArgs(args),
    exitCode: options?.exitCode ?? null,
    firstError: extractFirstActionableError(message),
    content: message,
    failure: {
      attempted,
      code,
      message,
    },
    raw: options?.raw,
  };
}

function formatErrorMessage(err: unknown): string {
  if (err instanceof Error) {
    return err.message;
  }
  if (err && typeof err === "object" && "message" in err) {
    return String((err as { message: unknown }).message);
  }
  return String(err);
}

/**
 * 创建绑定到真实 Rust IPC 的桌面端 Agent 工具分发器。
 */
export function createDesktopToolDispatch(options: CreateDesktopToolDispatchOptions) {
  let seq = 0;
  const prefix = options.operationIdPrefix ?? "desktop-tool";

  return async function dispatchDesktopTool(
    call: AgentToolCall,
    signal: AbortSignal,
  ): Promise<ToolReceipt> {
    seq += 1;
    const operationId = `${prefix}-${seq}`;
    const toolName = String(call.type ?? "").trim();

    if (signal.aborted) {
      return makeCancelledReceipt(operationId, toolName, call, false, "aborted before dispatch");
    }

    const raw = call as Record<string, unknown>;
    const workspaceRoot = options.getWorkspaceRoot();

    try {
      switch (toolName) {
        case "read_file":
        case "read":
        case "view_file":
        case "read_text_file": {
          const rawPath = pickString(raw, "path", "file_path", "target_file", "filePath");
          if (!rawPath) {
            return makeInvalidArgumentsReceipt(operationId, toolName, call, "missing required argument: path");
          }
          const resolved = resolveWorkspacePath(rawPath, workspaceRoot);
          if (!resolved) {
            return makeFailedReceipt(operationId, toolName, call, "NO_WORKSPACE", "未打开工作区且路径为相对路径，无法解析文件路径。", {
              attempted: false,
            });
          }
          const text = await options.ipcPorts.files.readTextFile({ path: resolved });
          return makeSuccessReceipt(operationId, toolName, call, text);
        }

        case "write_file":
        case "write":
        case "write_to_file":
        case "write_text_file": {
          const rawPath = pickString(raw, "path", "file_path", "target_file", "filePath");
          const content = pickOptionalString(raw, "content", "text");
          if (!rawPath || content === undefined) {
            return makeInvalidArgumentsReceipt(
              operationId,
              toolName,
              call,
              "missing required arguments: path and content",
            );
          }
          const resolved = resolveWorkspacePath(rawPath, workspaceRoot);
          if (!resolved) {
            return makeFailedReceipt(operationId, toolName, call, "NO_WORKSPACE", "未打开工作区且路径为相对路径，无法写入文件。", {
              attempted: false,
            });
          }
          const expectedSha256 = pickString(raw, "expectedSha256", "expected_sha256") ?? null;
          const newHash = await options.ipcPorts.files.writeTextFileIfUnchangedHashed({
            path: resolved,
            expectedSha256,
            content,
          });
          return makeSuccessReceipt(operationId, toolName, call, `已写入 ${resolved} (sha256=${newHash})`, {
            mutated: true,
            raw: { path: resolved, sha256: newHash },
          });
        }

        case "edit_file":
        case "edit":
        case "replace_file_content":
        case "edit_text_file": {
          const rawPath = pickString(raw, "path", "file_path", "target_file", "filePath");
          const oldString = pickOptionalString(raw, "oldString", "old_string", "oldText", "search");
          const newString = pickOptionalString(raw, "newString", "new_string", "newText", "replace");
          if (!rawPath || oldString === undefined || newString === undefined) {
            return makeInvalidArgumentsReceipt(
              operationId,
              toolName,
              call,
              "missing required arguments: path, oldString, newString",
            );
          }
          const resolved = resolveWorkspacePath(rawPath, workspaceRoot);
          if (!resolved) {
            return makeFailedReceipt(operationId, toolName, call, "NO_WORKSPACE", "未打开工作区且路径为相对路径，无法编辑文件。", {
              attempted: false,
            });
          }
          const replaceAll = Boolean(raw.replaceAll ?? raw.replace_all ?? false);
          const count = await options.ipcPorts.files.editTextFile({
            path: resolved,
            oldString,
            newString,
            replaceAll,
          });
          return makeSuccessReceipt(operationId, toolName, call, `已更新 ${resolved}（替换 ${count} 处）`, {
            mutated: count > 0,
            raw: { path: resolved, replacements: count },
          });
        }

        case "read_dir":
        case "list_dir": {
          const rawPath = pickString(raw, "path", "dir", "directory", "target_dir") ?? ".";
          const resolved = resolveWorkspacePath(rawPath, workspaceRoot);
          if (!resolved) {
            return makeFailedReceipt(operationId, toolName, call, "NO_WORKSPACE", "未打开工作区，无法列出目录。", {
              attempted: false,
            });
          }
          const entries = await options.ipcPorts.files.readDir({ path: resolved });
          const lines = entries.map((e) => `${e.is_dir ? "[dir]" : "[file]"} ${e.name}${e.ignored ? " (ignored)" : ""}`);
          return makeSuccessReceipt(operationId, toolName, call, lines.join("\n") || "(empty directory)", {
            raw: entries,
          });
        }

        case "list_project_files":
        case "list_files": {
          const rawRoot = pickString(raw, "root", "path") ?? ".";
          const resolvedRoot = resolveWorkspacePath(rawRoot, workspaceRoot);
          if (!resolvedRoot) {
            return makeFailedReceipt(operationId, toolName, call, "NO_WORKSPACE", "未打开工作区，无法列出项目文件。", {
              attempted: false,
            });
          }
          const limit = typeof raw.limit === "number" && Number.isFinite(raw.limit) ? raw.limit : null;
          const res = await options.ipcPorts.files.listProjectFiles({ root: resolvedRoot, limit });
          const summary = res.files.map((f) => f.path ?? f.name ?? JSON.stringify(f)).join("\n");
          return makeSuccessReceipt(
            operationId,
            toolName,
            call,
            `${summary}${res.truncated ? "\n...(truncated)" : ""}`.trim() || "(no files)",
            { raw: res },
          );
        }

        case "find_by_name":
        case "find_files":
        case "find_files_scan": {
          const rawRoot = pickString(raw, "root", "path", "search_directory") ?? ".";
          const resolvedRoot = resolveWorkspacePath(rawRoot, workspaceRoot);
          if (!resolvedRoot) {
            return makeFailedReceipt(operationId, toolName, call, "NO_WORKSPACE", "未打开工作区，无法扫描文件。", {
              attempted: false,
            });
          }
          const skip = Array.isArray(raw.skip) ? raw.skip.map(String) : null;
          const maxScan = typeof raw.maxScan === "number" && Number.isFinite(raw.maxScan) ? raw.maxScan : null;
          const res = await options.ipcPorts.files.findFilesScan({ root: resolvedRoot, skip, maxScan });
          return makeSuccessReceipt(
            operationId,
            toolName,
            call,
            `${res.files.join("\n")}${res.truncated ? "\n...(truncated)" : ""}`.trim() || "(no files matched)",
            { raw: res },
          );
        }

        case "grep_search":
        case "search":
        case "search_in_project": {
          const query = pickString(raw, "query", "pattern", "text");
          if (!query) {
            return makeInvalidArgumentsReceipt(operationId, toolName, call, "missing required argument: query");
          }
          const rawRoot = pickString(raw, "root", "path", "search_path") ?? ".";
          const resolvedRoot = resolveWorkspacePath(rawRoot, workspaceRoot);
          if (!resolvedRoot) {
            return makeFailedReceipt(operationId, toolName, call, "NO_WORKSPACE", "未打开工作区，无法搜索项目内容。", {
              attempted: false,
            });
          }
          const caseSensitive = Boolean(raw.caseSensitive ?? raw.case_sensitive ?? false);
          const mode = pickString(raw, "mode") ?? null;
          const res = await options.ipcPorts.files.searchInProject({
            root: resolvedRoot,
            query,
            caseSensitive,
            mode,
          });
          return makeSuccessReceipt(operationId, toolName, call, JSON.stringify(res, null, 2), { raw: res });
        }

        case "cmd":
        case "bash":
        case "pwsh":
        case "run_cmd":
        case "run_command":
        case "shell":
        case "exec_command":
        case "task_run_capture": {
          const command = pickString(raw, "command", "cmd");
          if (!command) {
            return makeInvalidArgumentsReceipt(operationId, toolName, call, "missing required argument: command");
          }
          const rawCwd = pickString(raw, "cwd") ?? ".";
          const resolvedCwd = resolveWorkspacePath(rawCwd, workspaceRoot);
          if (!resolvedCwd) {
            return makeFailedReceipt(operationId, toolName, call, "NO_WORKSPACE", "未打开工作区，无法确定命令执行目录 cwd。", {
              attempted: false,
            });
          }
          const timeoutSecs =
            typeof raw.timeoutSecs === "number"
              ? raw.timeoutSecs
              : typeof raw.timeout_secs === "number"
                ? raw.timeout_secs
                : null;
          const sandbox = typeof raw.sandbox === "boolean" ? raw.sandbox : true;
          const res = await options.ipcPorts.tasks.taskRunCapture({
            cwd: resolvedCwd,
            command,
            timeoutSecs,
            sandbox,
          });
          if (res.sandboxDenied) {
            return makeDeniedReceipt(
              operationId,
              toolName,
              call,
              "SANDBOX_DENIED",
              res.stderr || res.combined || "命令被桌面端沙箱策略拒绝执行。",
            );
          }
          if (res.cancelled) {
            return makeCancelledReceipt(operationId, toolName, call, true, res.combined || "command cancelled");
          }
          const ok = res.code === 0 && !res.timedOut && !res.sandboxBroken;
          const output = res.combined || res.stdout || res.stderr || `(exit ${res.code})`;
          if (!ok) {
            return makeFailedReceipt(
              operationId,
              toolName,
              call,
              res.timedOut ? "TIMEOUT" : "NON_ZERO_EXIT",
              output,
              {
                attempted: true,
                exitCode: res.code,
                raw: res,
              },
            );
          }
          return makeSuccessReceipt(operationId, toolName, call, output, {
            mutated: true,
            exitCode: res.code,
            raw: res,
          });
        }

        case "web_search": {
          const query = pickString(raw, "query", "q");
          if (!query) {
            return makeInvalidArgumentsReceipt(operationId, toolName, call, "missing required argument: query");
          }
          const res = await options.ipcPorts.ai.webSearch({ query });
          return makeSuccessReceipt(operationId, toolName, call, res);
        }

        case "web_fetch": {
          const url = pickString(raw, "url");
          if (!url) {
            return makeInvalidArgumentsReceipt(operationId, toolName, call, "missing required argument: url");
          }
          const res = await options.ipcPorts.ai.webFetch({ url });
          return makeSuccessReceipt(operationId, toolName, call, res);
        }

        case "multiedit":
        case "multi_edit": {
          const rawPath = pickString(raw, "path", "file_path", "target_file", "filePath");
          const edits = parseMultiEditItems(raw);
          if (!rawPath || !edits) {
            return makeInvalidArgumentsReceipt(
              operationId,
              toolName,
              call,
              "missing required arguments: path and non-empty edits[{ oldString, newString }]",
            );
          }
          const resolved = resolveWorkspacePath(rawPath, workspaceRoot);
          if (!resolved) {
            return makeFailedReceipt(operationId, toolName, call, "NO_WORKSPACE", "未打开工作区且路径为相对路径，无法执行多处编辑。", {
              attempted: false,
            });
          }
          const original = await options.ipcPorts.files.readTextFile({ path: resolved });
          const expectedSha256 =
            pickString(raw, "expectedSha256", "expected_sha256") ?? (await computeSha256Hex(original));

          let updated = original;
          let totalReplacements = 0;
          for (let i = 0; i < edits.length; i += 1) {
            const item = edits[i]!;
            if (!updated.includes(item.oldString)) {
              return makeFailedReceipt(
                operationId,
                toolName,
                call,
                "EDIT_TARGET_NOT_FOUND",
                `第 ${i + 1} 处替换目标在 ${resolved} 中未找到，已中止写盘（原文件未被修改）。`,
                { attempted: true, raw: { path: resolved, failedEditIndex: i } },
              );
            }
            if (item.replaceAll) {
              const parts = updated.split(item.oldString);
              totalReplacements += parts.length - 1;
              updated = parts.join(item.newString);
            } else {
              const idx = updated.indexOf(item.oldString);
              updated = `${updated.slice(0, idx)}${item.newString}${updated.slice(idx + item.oldString.length)}`;
              totalReplacements += 1;
            }
          }

          const newHash = await options.ipcPorts.files.writeTextFileIfUnchangedHashed({
            path: resolved,
            expectedSha256,
            content: updated,
          });
          return makeSuccessReceipt(
            operationId,
            toolName,
            call,
            `已完成 ${resolved} 的 ${edits.length} 组多处编辑（共替换 ${totalReplacements} 处，sha256=${newHash}）`,
            {
              mutated: totalReplacements > 0,
              raw: {
                command: "write_text_file_if_unchanged_hashed",
                path: resolved,
                edits: edits.length,
                replacements: totalReplacements,
                previousSha256: expectedSha256,
                sha256: newHash,
              },
            },
          );
        }

        case "replace_in_file": {
          if (!options.ipcPorts.files.replaceInFile) {
            return makeFailedReceipt(operationId, toolName, call, "PORT_UNAVAILABLE", "files IPC 端口缺少 replaceInFile 方法。", {
              attempted: false,
            });
          }
          const rawPath = pickString(raw, "filePath", "path", "file_path", "target_file");
          const query = pickOptionalString(raw, "query", "oldString", "search");
          const replacement = pickOptionalString(raw, "replacement", "newString", "replace");
          if (!rawPath || query === undefined || query.length === 0 || replacement === undefined) {
            return makeInvalidArgumentsReceipt(
              operationId,
              toolName,
              call,
              "missing required arguments: filePath, query, replacement",
            );
          }
          const resolved = resolveWorkspacePath(rawPath, workspaceRoot);
          if (!resolved) {
            return makeFailedReceipt(operationId, toolName, call, "NO_WORKSPACE", "未打开工作区且路径为相对路径，无法执行文件内替换。", {
              attempted: false,
            });
          }
          const caseSensitive = Boolean(raw.caseSensitive ?? raw.case_sensitive ?? false);
          const count = await options.ipcPorts.files.replaceInFile({
            filePath: resolved,
            query,
            replacement,
            caseSensitive,
          });
          return makeSuccessReceipt(operationId, toolName, call, `已在 ${resolved} 替换 ${count} 处。`, {
            mutated: count > 0,
            raw: { command: "replace_in_file", filePath: resolved, replacements: count },
          });
        }

        case "replace_in_project": {
          if (!options.ipcPorts.files.replaceInProject) {
            return makeFailedReceipt(operationId, toolName, call, "PORT_UNAVAILABLE", "files IPC 端口缺少 replaceInProject 方法。", {
              attempted: false,
            });
          }
          const query = pickOptionalString(raw, "query", "oldString", "search");
          const replacement = pickOptionalString(raw, "replacement", "newString", "replace");
          if (!query || replacement === undefined) {
            return makeInvalidArgumentsReceipt(
              operationId,
              toolName,
              call,
              "missing required arguments: query and replacement",
            );
          }
          const rawRoot = pickString(raw, "root", "path") ?? ".";
          const resolvedRoot = resolveWorkspacePath(rawRoot, workspaceRoot);
          if (!resolvedRoot) {
            return makeFailedReceipt(operationId, toolName, call, "NO_WORKSPACE", "未打开工作区，无法执行跨文件替换。", {
              attempted: false,
            });
          }
          const caseSensitive = Boolean(raw.caseSensitive ?? raw.case_sensitive ?? false);
          const res = await options.ipcPorts.files.replaceInProject({
            root: resolvedRoot,
            query,
            replacement,
            caseSensitive,
          });
          return makeSuccessReceipt(
            operationId,
            toolName,
            call,
            `已完成跨文件替换：修改 ${res.files_changed} 个文件、共替换 ${res.replacements} 处。`,
            {
              mutated: res.replacements > 0,
              raw: { command: "replace_in_project", ...res },
            },
          );
        }

        case "run_subagent":
        case "subagent": {
          if (!options.onSpawnSubagent) {
            return makeFailedReceipt(
              operationId,
              toolName,
              call,
              "SUBAGENT_UNAVAILABLE",
              "当前环境未注入 subagent 执行回调（Rust 后端无直接 subagent IPC），无法模拟执行。",
              { attempted: false },
            );
          }
          const requests = parseSubagentRequests(raw);
          if (typeof requests === "string") {
            return makeInvalidArgumentsReceipt(operationId, toolName, call, requests);
          }
          const spawn = options.onSpawnSubagent;
          const res = mergeSubagentReports(await Promise.all(requests.map((req) => spawn(req, signal))));
          if (signal.aborted) return makeCancelledReceipt(operationId, toolName, call, true);
          if (!res.ok) {
            return makeFailedReceipt(operationId, toolName, call, "SUBAGENT_FAILED", res.content, {
              attempted: true,
              raw: res.raw,
            });
          }
          return makeSuccessReceipt(operationId, toolName, call, res.content, { raw: res.raw });
        }

        case "machine": {
          const res = await routeMachineToolCall(call as MachineToolCall, {
            invokeMachineProbe: (args) => options.ipcPorts.machine.probeCommand(args),
          });
          if (!res.ok) {
            return makeFailedReceipt(operationId, toolName, call, "MACHINE_PROBE_FAILED", res.content, {
              attempted: true,
              raw: res,
            });
          }
          return makeSuccessReceipt(operationId, toolName, call, res.content, { raw: res });
        }

        default: {
          const helpers = {
            operationId,
            toolName,
            call,
            raw,
            workspaceRoot,
            sessionId: options.getSessionId?.() ?? null,
            resolvePath: (rawPath: string | undefined) => resolveWorkspacePath(rawPath, workspaceRoot),
            ok: (
              content: string,
              opts?: { readonly mutated?: boolean; readonly exitCode?: number | null; readonly raw?: unknown },
            ) => makeSuccessReceipt(operationId, toolName, call, content, opts),
            fail: (
              code: string,
              message: string,
              opts?: { readonly attempted?: boolean; readonly exitCode?: number | null; readonly raw?: unknown },
            ) => makeFailedReceipt(operationId, toolName, call, code, message, opts),
          };

          if (BROWSER_TOOL_NAMES.has(toolName)) {
            return await handleBrowserTool(options.ipcPorts.browser, helpers);
          }
          if (TERMINAL_TASK_TOOL_NAMES.has(toolName)) {
            return await handleTerminalTaskTool(
              { terminal: options.ipcPorts.terminal, tasks: options.ipcPorts.tasks },
              helpers,
            );
          }
          if (MCP_TOOL_NAMES.has(toolName)) {
            return await handleMcpTool(options.ipcPorts.mcp, helpers);
          }
          const extra = await handleArchiveTabularTool(
            { archive: options.ipcPorts.archive, tabular: options.ipcPorts.tabular },
            helpers,
          );
          if (extra) {
            return extra;
          }
          const docArtifact = await handleDocumentArtifactTool(
            {
              files: options.ipcPorts.files,
              agentRuntime: options.ipcPorts.agentRuntime,
              compat: options.ipcPorts.compat,
            },
            helpers,
          );
          if (docArtifact) {
            return docArtifact;
          }

          return makeFailedReceipt(
            operationId,
            toolName || "unknown",
            call,
            "UNIMPLEMENTED_TOOL",
            `工具 "${toolName || "unknown"}" 尚未在桌面端真实工具分发器中实现，无法执行。`,
            { attempted: false },
          );
        }
      }
    } catch (error) {
      if (signal.aborted) {
        return makeCancelledReceipt(operationId, toolName, call, true, formatErrorMessage(error));
      }
      return makeFailedReceipt(operationId, toolName, call, "IPC_ERROR", formatErrorMessage(error), {
        attempted: true,
      });
    }
  };
}
