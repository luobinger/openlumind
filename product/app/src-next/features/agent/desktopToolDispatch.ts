/**
 * 桌面端真实 Agent 工具分发器（`features/agent/desktopToolDispatch.ts`）。
 * 将模型发出的工具调用参数解析后分发到对应真实 Rust IPC（零假数据、零模拟回执）。
 * 依赖边界：仅导入 `core/ipc` 类型与同域 `features/agent` 模块，不依赖 React。
 */

import { ipc, isNotificationPermissionGranted, sendNativeNotification, type createIpcClient } from "../../core/ipc";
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
import {
  handleFsTool,
  handleDownloadFileTool,
  handleGitTool,
  handleLspTool,
  handleProbeEnvTool,
  handleWorktreeTool,
  handleMcpServerConfigTool,
  handleUpdatePlanTool,
  type DesktopChecklistIpcPort,
  type DesktopGitIpcPort,
  type DesktopLspIpcPort,
} from "./priorityToolHandlers";
import { routeMachineToolCall, type MachineToolCall } from "./machineTool";
import {
  handleKnowledgeSearchTool,
  type KnowledgeSearchClient,
} from "./knowledgeSearchTool";
import { createDefaultAgentTaskStoragePort, type AgentTaskStoragePort } from "./agentTaskStore";
import { handleAgentTaskTool } from "./taskToolHandlers";
import { handleReadFile } from "./readFilePage";
import { resolveDynamicMcpCall } from "./toolContract";
import { EXTRA_CATALOG_TOOL_NAMES, handleExtraCatalogTool, type DesktopExtraCatalogPorts, type DesktopKnowledgeIpcPort } from "./extraCatalogTools";
import { handleProjectSearch } from "./projectSearch";
import {
  buildAskUserAnswers,
  formatAskUserAnswerContent,
  formatAskUserCancelMessage,
  parseAskUserArgs,
  type AskUserInteractionOutcome,
  type AskUserInteractionRequest,
} from "./askUserTool";
import { executeListDirToolCall } from "./listDirTool";
import { normalizeAgentToolCall, terminalTaskAction } from "./toolClassification";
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
    Partial<Pick<FullIpcClient["files"], "readWorkspaceDir" | "replaceInProject" | "replaceInFile">> &
    DesktopExtraFilesIpcPort;
  readonly tasks: Pick<FullIpcClient["tasks"], "taskRunCapture"> &
    Partial<Pick<FullIpcClient["tasks"], "list" | "taskCancelCapture" | "taskCancelStaleCaptures">>;
  readonly ai: Pick<FullIpcClient["ai"], "webSearch" | "webFetch">;
  readonly net?: Partial<Pick<FullIpcClient["net"], "downloadFile">>;
  readonly knowledge?: DesktopKnowledgeIpcPort;
  readonly extras?: DesktopExtraCatalogPorts;
  readonly machine: Pick<FullIpcClient["machine"], "probeCommand">;
  readonly envProbe?: Partial<Pick<FullIpcClient["envProbe"], "probeEnv">>;
  readonly coreZone?: Pick<FullIpcClient["coreZone"], "realpath">;
  readonly browser?: DesktopBrowserIpcPort;
  readonly terminal?: DesktopTerminalIpcPort;
  readonly mcp?: DesktopMcpIpcPort;
  readonly archive?: DesktopArchiveIpcPort;
  readonly tabular?: DesktopTabularIpcPort;
  readonly agentRuntime?: DesktopAgentRuntimeIpcPort;
  readonly compat?: DesktopCompatIpcPort;
  readonly git?: DesktopGitIpcPort;
  readonly checklist?: DesktopChecklistIpcPort;
  readonly lsp?: DesktopLspIpcPort;
  readonly agentTasks?: AgentTaskStoragePort;
}

export interface CreateDesktopToolDispatchOptions {
  readonly getWorkspaceRoot: () => string | null | undefined;
  readonly getSessionId?: () => string | null | undefined;
  readonly ipcPorts: DesktopToolIpcPorts;
  readonly operationIdPrefix?: string;
  /** 宿主真实本地网关客户端（knowledge_search 只走它；缺省时诚实报不可用）。 */
  readonly knowledgeSearch?: KnowledgeSearchClient;
  /** 宿主提供的动态 MCP 公开名 → 原始 server/tool 反查（清洗/截断过的名字需要它）。 */
  readonly resolveMcpToolName?: (publicName: string) => { server: string; tool: string } | null;
  /** 测试/宿主可覆盖 knowledge_search 超时；生产默认 30s。 */
  readonly knowledgeSearchTimeoutMs?: number;
  readonly onSpawnSubagent?: (
    request: SubagentSpawnRequest,
    signal: AbortSignal,
  ) => Promise<SubagentSpawnResult>;
  /** 真实交互宿主（问题卡队列）注入的提问回调；缺失时 ask_user 诚实拒绝。 */
  readonly requestAskUser?: (
    request: AskUserInteractionRequest,
    signal: AbortSignal,
  ) => Promise<AskUserInteractionOutcome>;
  /** 通用偏好里的提交署名开关；仅影响 Agent 的 git commit 路径。 */
  readonly getCommitAttribution?: () => boolean;
}

export function createDefaultDesktopToolIpcPorts(): DesktopToolIpcPorts {
  return {
    files: ipc.files,
    tasks: ipc.tasks,
    ai: ipc.ai,
    net: ipc.net,
    knowledge: ipc.knowledge,
    extras: { httpExt: ipc.httpExt, db: ipc.db, publicData: ipc.publicData, webScaffold: ipc.webScaffold, game: ipc.game, notify: sendNativeNotification, isNotifyGranted: isNotificationPermissionGranted },
    machine: ipc.machine,
    envProbe: ipc.envProbe,
    coreZone: ipc.coreZone,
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
    git: ipc.git,
    checklist: {
      read: ipc.conversationStore.checklistRead,
      write: ipc.conversationStore.checklistWrite,
    },
    // 任务存储沿用 Next 既有应用本地存储（按 profile 隔离），键再按宿主会话隔离。
    agentTasks: createDefaultAgentTaskStoragePort(),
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

/** 目录 find_files 的 pattern：支持简单 glob（* / ** / ?）与文件名/路径子串匹配。 */
function matchesFilePattern(filePath: string, pattern: string): boolean {
  const raw = String(pattern ?? "").trim();
  if (!raw) return true;
  const clean = filePath.replace(/\\/g, "/");
  const base = clean.split("/").pop() ?? clean;
  if (!/[*?\[\]]/.test(raw)) {
    const needle = raw.toLowerCase();
    return clean.toLowerCase().includes(needle) || base.toLowerCase().includes(needle);
  }
  let regex = "";
  for (let i = 0; i < raw.length; i += 1) {
    const ch = raw[i]!;
    if (ch === "*") {
      if (raw[i + 1] === "*") {
        regex += ".*";
        i += 1;
      } else {
        regex += "[^/]*";
      }
    } else if (ch === "?") {
      regex += "[^/]";
    } else if ("+.^$(){}|[]\\".includes(ch)) {
      regex += `\\${ch}`;
    } else {
      regex += ch;
    }
  }
  try {
    const re = new RegExp(`^${regex}$`, "i");
    return re.test(base) || re.test(clean);
  } catch {
    return base.toLowerCase().includes(raw.toLowerCase());
  }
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
    beforeTaskWrite?: () => string | undefined,
  ): Promise<ToolReceipt> {
    seq += 1;
    const operationId = `${prefix}-${seq}`;
    const normalized = normalizeAgentToolCall(call);
    const toolName = String(normalized.type ?? "").trim();

    if (signal.aborted) {
      return makeCancelledReceipt(operationId, toolName, call, false, "aborted before dispatch");
    }

    const raw = normalized as Record<string, unknown>;
    const workspaceRoot = options.getWorkspaceRoot();

    try {
      switch (toolName) {
        case "knowledge_search": {
          // 只接宿主本地知识库搜索：地址/身份/头由宿主注入的 GatewayClient 决定，
          // 模型参数只允许 query/domain/top_k，读操作不写任何本机状态。
          return await handleKnowledgeSearchTool(
            {
              client: options.knowledgeSearch,
              timeoutMs: options.knowledgeSearchTimeoutMs,
            },
            {
              operationId,
              toolName,
              call,
              raw,
              signal,
              ok: (content, opts) =>
                makeSuccessReceipt(operationId, toolName, call, content, opts),
              fail: (code, message, opts) =>
                makeFailedReceipt(operationId, toolName, call, code, message, opts),
            },
          );
        }

        case "terminal": {
          // 目录 terminal：能力门禁已提前校验；直接调用分发器时这里同样拒绝未接通动作与 keys。
          const action = terminalTaskAction("terminal", raw);
          const supported = new Set(["list", "running", "history", "write", "close", "cancel", "logs"]);
          if (!supported.has(action)) {
            return makeFailedReceipt(
              operationId,
              toolName,
              call,
              "UNSUPPORTED_TOOL_ACTION",
              `terminal action "${String(raw.action ?? "(empty)")}" 尚未在 Next 接通。未执行。`,
              { attempted: false },
            );
          }
          return await handleTerminalTaskTool(
            { terminal: options.ipcPorts.terminal, tasks: options.ipcPorts.tasks, files: options.ipcPorts.files },
            {
              operationId,
              toolName,
              call,
              raw,
              workspaceRoot,
              sessionId: options.getSessionId?.() ?? null,
              resolvePath: (rawPath: string | undefined) => resolveWorkspacePath(rawPath, workspaceRoot),
              ok: (content, opts) => makeSuccessReceipt(operationId, toolName, call, content, opts),
              fail: (code, message, opts) => makeFailedReceipt(operationId, toolName, call, code, message, opts),
            },
          );
        }

        case "fs": {
          return await handleFsTool(options.ipcPorts.files, {
            operationId,
            toolName,
            call,
            raw,
            workspaceRoot,
            sessionId: options.getSessionId?.() ?? null,
            resolvePath: (rawPath: string | undefined) => resolveWorkspacePath(rawPath, workspaceRoot),
            ok: (content, opts) => makeSuccessReceipt(operationId, toolName, call, content, opts),
            fail: (code, message, opts) => makeFailedReceipt(operationId, toolName, call, code, message, opts),
          });
        }

        case "mcp_server": {
          return await handleMcpServerConfigTool(options.ipcPorts.mcp, {
            operationId,
            toolName,
            call,
            raw,
            workspaceRoot,
            sessionId: options.getSessionId?.() ?? null,
            resolvePath: (rawPath: string | undefined) => resolveWorkspacePath(rawPath, workspaceRoot),
            ok: (content, opts) => makeSuccessReceipt(operationId, toolName, call, content, opts),
            fail: (code, message, opts) => makeFailedReceipt(operationId, toolName, call, code, message, opts),
          });
        }

        case "git": {
          return await handleGitTool(options.ipcPorts.git, {
            operationId,
            toolName,
            call,
            raw,
            workspaceRoot,
            sessionId: options.getSessionId?.() ?? null,
            resolvePath: (rawPath: string | undefined) => resolveWorkspacePath(rawPath, workspaceRoot),
            ok: (content, opts) => makeSuccessReceipt(operationId, toolName, call, content, opts),
            fail: (code, message, opts) => makeFailedReceipt(operationId, toolName, call, code, message, opts),
            commitAttribution: options.getCommitAttribution?.() === true,
          });
        }
        case "worktree":
        case "probe_env":
        case "download_file": {
          const h = { operationId, toolName, call, raw, workspaceRoot, sessionId: options.getSessionId?.() ?? null, resolvePath: (p: string | undefined) => resolveWorkspacePath(p, workspaceRoot), ok: (c: string, o?: { readonly mutated?: boolean; readonly exitCode?: number | null; readonly raw?: unknown }) => makeSuccessReceipt(operationId, toolName, call, c, o), fail: (code: string, msg: string, o?: { readonly attempted?: boolean; readonly exitCode?: number | null; readonly raw?: unknown }) => makeFailedReceipt(operationId, toolName, call, code, msg, o) };
          if (toolName === "worktree") return await handleWorktreeTool(options.ipcPorts.git, h);
          return toolName === "probe_env" ? await handleProbeEnvTool(options.ipcPorts.envProbe, h) : await handleDownloadFileTool(options.ipcPorts.net, h);
        }

        case "lsp": {
          return await handleLspTool(options.ipcPorts.lsp, {
            operationId,
            toolName,
            call,
            raw,
            workspaceRoot,
            sessionId: options.getSessionId?.() ?? null,
            resolvePath: (rawPath: string | undefined) => resolveWorkspacePath(rawPath, workspaceRoot),
            ok: (content, opts) => makeSuccessReceipt(operationId, toolName, call, content, opts),
            fail: (code, message, opts) => makeFailedReceipt(operationId, toolName, call, code, message, opts),
          });
        }

        case "update_plan": {
          // 会话归属由宿主决定：有宿主 sessionId 时忽略模型参数里的 sessionId/session_id。
          const hostSessionId = options.getSessionId?.() ?? null;
          const sessionId = hostSessionId ?? pickString(raw, "sessionId", "session_id") ?? null;
          return await handleUpdatePlanTool(options.ipcPorts.checklist, {
            operationId,
            toolName,
            call,
            raw,
            workspaceRoot,
            sessionId,
            resolvePath: (rawPath: string | undefined) => resolveWorkspacePath(rawPath, workspaceRoot),
            ok: (content, opts) => makeSuccessReceipt(operationId, toolName, call, content, opts),
            fail: (code, message, opts) => makeFailedReceipt(operationId, toolName, call, code, message, opts),
          }, sessionId);
        }

        case "load_guide": {
          // 目录 load_guide 只有 id 参数；正文由网关按对话历史里的 tool_call 在后续请求
          // 中附带（prompt_modules::plan_tail），Next 不读本地文件、不复制提示词、不联网。
          // 回执只说「已受理」，不宣称已加载或已附上；未知 id 由网关明确回应。
          const extra = Object.keys(raw)
            .filter((key) => key !== "type" && key !== "id")
            .sort();
          if (extra.length > 0) {
            return makeFailedReceipt(
              operationId,
              toolName,
              call,
              "UNSUPPORTED_TOOL_ARGUMENT",
              `load_guide 只接受 id 参数，收到多余参数：${extra.join(", ")}。未执行。`,
              { attempted: false },
            );
          }
          const id = typeof raw.id === "string" ? raw.id.trim() : "";
          if (!id) {
            return makeFailedReceipt(
              operationId,
              toolName,
              call,
              "INVALID_TOOL_ARGUMENTS",
              "load_guide 需要非空的字符串 id 参数。未执行。",
              { attempted: false },
            );
          }
          return makeSuccessReceipt(
            operationId,
            toolName,
            call,
            `〔load_guide 已受理(id=${id})：本工具不读取或复制指南正文，由网关按其既有规则在后续请求中附带指南或回应未知 id。〕`,
          );
        }

        case "ask_user": {
          // 目录 ask_user 的 watch/preview 未接通：先逐参校验，再确认真实交互宿主与
          // 会话绑定；任何拒绝都发生在提问/后台动作之前。
          const parsed = parseAskUserArgs(raw);
          if (!parsed.ok) {
            return makeFailedReceipt(operationId, toolName, call, parsed.code, parsed.message, {
              attempted: false,
            });
          }
          if (!options.requestAskUser) {
            return makeFailedReceipt(
              operationId,
              toolName,
              call,
              "ASK_USER_UNAVAILABLE",
              "当前没有可用的真实交互宿主，无法向用户提出结构化问题。未询问用户，未执行。",
              { attempted: false },
            );
          }
          if (signal.aborted) {
            return makeCancelledReceipt(operationId, toolName, call, false, "aborted before asking user");
          }
          const requestSessionId = options.getSessionId?.() ?? null;
          let outcome: AskUserInteractionOutcome;
          try {
            outcome = await options.requestAskUser(
              { sessionId: requestSessionId, operationId, questions: parsed.questions },
              signal,
            );
          } catch (error) {
            if (signal.aborted) {
              return makeCancelledReceipt(operationId, toolName, call, false, formatErrorMessage(error));
            }
            return makeFailedReceipt(operationId, toolName, call, "ASK_USER_FAILED", formatErrorMessage(error), {
              attempted: false,
            });
          }
          if (signal.aborted || (options.getSessionId?.() ?? null) !== requestSessionId) {
            // 等待期间被停止/取消/切会话：迟到答案不能回送，也不能算用户实际选择。
            return makeCancelledReceipt(operationId, toolName, call, false, "cancelled while waiting for user");
          }
          if (!outcome || outcome.status !== "answered") {
            const message = formatAskUserCancelMessage();
            return {
              operationId,
              toolName,
              status: "cancelled",
              attempted: false,
              ok: false,
              mutated: false,
              argsSummary: summarizeToolArgs(call),
              exitCode: null,
              firstError: extractFirstActionableError(message),
              content: message,
              failure: { attempted: false, code: "ASK_USER_CANCELLED", message },
              cancelled: true,
              raw: {
                command: "ask_user",
                status: "cancelled",
                reason: outcome?.status === "cancelled" ? outcome.reason : "cancelled",
                questions: parsed.questions,
              },
            };
          }
          const checked = buildAskUserAnswers(
            parsed.questions,
            outcome.answers.map((answer) => answer.selected),
          );
          if (!checked) {
            return makeFailedReceipt(
              operationId,
              toolName,
              call,
              "ASK_USER_ANSWER_INVALID",
              "交互宿主返回的回答未通过校验，未作为答案回送。",
              { attempted: false },
            );
          }
          const content = formatAskUserAnswerContent(checked);
          return makeSuccessReceipt(operationId, toolName, call, content, {
            mutated: false,
            raw: { command: "ask_user", questions: parsed.questions, answers: checked },
          });
        }

        case "task_create":
        case "task_get":
        case "task_list":
        case "task_update": {
          // 跟踪任务作用域只认宿主会话：不回落模型参数里的 sessionId/project/workspaceRoot。
          const hostSessionId = options.getSessionId?.() ?? null;
          if (!hostSessionId || !String(hostSessionId).trim()) {
            return makeFailedReceipt(
              operationId,
              toolName,
              call,
              "NO_SESSION",
              "缺少宿主会话 ID，无法确定跟踪任务的作用域。未执行。",
              { attempted: false },
            );
          }
          return await handleAgentTaskTool(options.ipcPorts.agentTasks, {
            signal,
            getSessionId: options.getSessionId,
            beforeTaskWrite,
            operationId,
            toolName,
            call,
            raw,
            workspaceRoot,
            sessionId: hostSessionId,
            resolvePath: (rawPath: string | undefined) => resolveWorkspacePath(rawPath, workspaceRoot),
            ok: (content, opts) => makeSuccessReceipt(operationId, toolName, call, content, opts),
            fail: (code, message, opts) => makeFailedReceipt(operationId, toolName, call, code, message, opts),
          });
        }

        case "read_file":
        case "read":
        case "view_file":
        case "read_text_file": {
          const rawPath = pickString(raw, "path", "file_path", "target_file", "filePath");
          return await handleReadFile(options.ipcPorts.files, rawPath, signal, {
            operationId, toolName, call, raw,
            resolvePath: path => resolveWorkspacePath(path, workspaceRoot),
            ok: (content, opts) => makeSuccessReceipt(operationId, toolName, call, content, opts),
            fail: (code, message, opts) => makeFailedReceipt(operationId, toolName, call, code, message, opts),
          });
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

        case "read_dir": {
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

        case "list_dir": {
          const { readWorkspaceDir } = options.ipcPorts.files;
          const realpath = options.ipcPorts.coreZone?.realpath;
          return executeListDirToolCall({
            operationId, toolName, call, raw, workspaceRoot, signal,
            resolvePath: (rawPath) => resolveWorkspacePath(rawPath, workspaceRoot),
            readWorkspaceDir: workspaceRoot && readWorkspaceDir ? ({ path, limit }) => {
              if (workspaceRoot !== options.getWorkspaceRoot()) throw new Error("工作区已切换，停止读取目录。");
              return readWorkspaceDir({ workspaceRoot, path, limit });
            } : undefined,
            realpath: realpath && ((args) => realpath(args)),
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
          const pattern = pickString(raw, "pattern", "name", "query");
          const rawRoot = pickString(raw, "root", "path", "search_directory") ?? ".";
          const resolvedRoot = resolveWorkspacePath(rawRoot, workspaceRoot);
          if (!resolvedRoot) {
            return makeFailedReceipt(operationId, toolName, call, "NO_WORKSPACE", "未打开工作区，无法扫描文件。", {
              attempted: false,
            });
          }
          if (toolName === "find_files" && !pattern) {
            return makeInvalidArgumentsReceipt(operationId, toolName, call, "missing required argument: pattern");
          }
          const skip = Array.isArray(raw.skip) ? raw.skip.map(String) : null;
          const maxScan = typeof raw.maxScan === "number" && Number.isFinite(raw.maxScan) ? raw.maxScan : null;
          const res = await options.ipcPorts.files.findFilesScan({ root: resolvedRoot, skip, maxScan });
          const matched = pattern ? res.files.filter((file) => matchesFilePattern(file, pattern)) : res.files;
          const rawLimit = typeof raw.limit === "number" && Number.isFinite(raw.limit) ? Math.max(1, Math.floor(raw.limit)) : null;
          const limited = rawLimit !== null && matched.length > rawLimit ? matched.slice(0, rawLimit) : matched;
          const truncated = res.truncated || limited.length < res.files.length;
          return makeSuccessReceipt(
            operationId,
            toolName,
            call,
            `${limited.join("\n")}${truncated ? "\n...(truncated)" : ""}`.trim() || "(no files matched)",
            { raw: { ...res, files: limited, matchedTotal: matched.length, truncated } },
          );
        }

        case "grep_search":
        case "search":
        case "search_in_project": {
          return await handleProjectSearch(options.ipcPorts.files, signal, {
            operationId, toolName, call, raw,
            resolvePath: path => resolveWorkspacePath(path, workspaceRoot),
            ok: (content, opts) => makeSuccessReceipt(operationId, toolName, call, content, opts),
            fail: (code, message, opts) => makeFailedReceipt(operationId, toolName, call, code, message, opts),
          });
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
          const res = await options.ipcPorts.tasks.taskRunCapture({
            cwd: resolvedCwd,
            command,
            timeoutSecs,
            // 模型/工具参数不得关闭命令沙箱；沙箱策略只能由宿主决定。
            sandbox: true,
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
          if (EXTRA_CATALOG_TOOL_NAMES.has(toolName)) {
            return await handleExtraCatalogTool({ knowledge: options.ipcPorts.knowledge, extras: options.ipcPorts.extras, workspaceRoot, files: options.ipcPorts.files }, { operationId, toolName, call, raw, resolvePath: (p) => resolveWorkspacePath(p, workspaceRoot), ok: (c, o) => makeSuccessReceipt(operationId, toolName, call, c, o), fail: (code, msg, o) => makeFailedReceipt(operationId, toolName, call, code, msg, o) });
          }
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

          // 动态 MCP 工具名 mcp__<server>__<tool>：按公开名解析（清洗过的名字走宿主反查），
          // 把模型给的工具参数整体作为 MCP tool input 交给现有 handleMcpTool/callFull。
          const dynamicMcp = resolveDynamicMcpCall(raw, options.resolveMcpToolName);
          if (!dynamicMcp && toolName.startsWith("mcp__")) {
            return helpers.fail("MCP_TOOL_UNAVAILABLE", "[MCP_TOOL_UNAVAILABLE] 当前宿主无法确认该动态工具，未执行。", { attempted: false });
          }
          if (dynamicMcp) {
            return await handleMcpTool(options.ipcPorts.mcp, {
              ...helpers,
              raw: {
                ...raw,
                server: dynamicMcp.server,
                tool: dynamicMcp.tool,
                args: dynamicMcp.args,
              },
            });
          }
          if (BROWSER_TOOL_NAMES.has(toolName)) {
            return await handleBrowserTool(options.ipcPorts.browser, helpers);
          }
          if (TERMINAL_TASK_TOOL_NAMES.has(toolName)) {
            return await handleTerminalTaskTool(
              { terminal: options.ipcPorts.terminal, tasks: options.ipcPorts.tasks, files: options.ipcPorts.files },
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
