/**
 * 纯 TS 多轮工具调用执行循环引擎（脱离 React、可独立测试与依赖注入）。
 * 关键特性：
 * - 注入 `securityGate`、`ledger`、工具调度器 `dispatch`、审批回调 `requestApproval` 与 `AbortSignal`；
 * - 支持同轮多工具调用、取消立即作废旧代际 `turnGeneration`（晚到结果不污染账本）；
 * - 门禁拦截与阻塞态拦截自动回传结构化 `denied` 回执（`attempted: false`）而不崩溃；
 * - 收尾自动执行 `agent_artifact_probe`（若配置）并过 `ledger.evaluateCompletionGate()`。
 */

import {
  evaluateSecurityGates,
  type SecurityGateRequest,
} from "../../core/security";
import { createAbortScope } from "../../shared/disposable";
import {
  inspectReceipt,
  isCommand,
  isDocOnlyWrite,
  isReadOnlyQueryCall,
  isWriting,
  keepsEvidence,
  mutationTargets,
  workspaceMutationFor,
  type AgentToolCall,
  type ReceiptLike,
} from "./evidenceLedger";
import {
  extractFirstActionableError,
  makeCancelledReceipt,
  makeDeniedReceipt,
  makeInvalidArgumentsReceipt,
  summarizeToolArgs,
  toolReceiptWireContent,
  type ToolReceipt,
} from "./receipts";
import { isExecutionUnknown, isTermtaskStarting } from "./termtaskState";
import {
  BROWSER_TOOL_NAMES,
  PROJECT_SEARCH_TOOLS,
  TERMINAL_TASK_TOOL_NAMES,
  TEXT_READ_TOOL_TYPES,
  browserActionOf,
  commandForCall,
  dynamicMcpArgs,
  gitActionOf,
  hasLocalSideEffect,
  hasLocalWriteFlag,
  isMcpToolType,
  isWorkspaceReadTool,
  mcpActionOf,
  normalizeAgentToolCall,
  parseDynamicMcpToolName,
  terminalTargetId,
} from "./toolClassification";
import type {
  ToolLoopCall,
  ToolLoopDeps,
  ToolLoopMessage,
  ToolLoopResult,
} from "./toolLoopTypes";

export type {
  ModelTurnOutput,
  ModelTurnProvider,
  ToolAuthorization,
  ToolLoopCall,
  ToolLoopDeps,
  ToolLoopMessage,
  ToolLoopResult,
} from "./toolLoopTypes";

// Python / Rust 都会从 assistant 声明取指南，回执文字不参与判定。仅在发往网关的
// 副本里清空未受理的参数，避免 id 或旧别名触发附加。原历史、调用名和回执原样保留。
function acceptedGuideCalls(
  history: readonly ToolLoopMessage[],
  index: number,
  calls: readonly ToolLoopCall[],
): Set<string> {
  const accepted = new Set<string>();
  if (!calls.some((call) => call.name === "load_guide")) return accepted;

  // 只匹配紧随本轮的结果。跨轮可能复用调用号，轮内重复声明或回执则无法唯一配对。
  const pending = new Map<string, ToolLoopCall>();
  const seen = new Set<string>();
  for (const call of calls) {
    if (seen.has(call.id)) pending.delete(call.id);
    else if (call.name === "load_guide" && call.id?.trim()) pending.set(call.id, call);
    seen.add(call.id);
  }
  for (let i = index + 1; i < history.length; i++) {
    const result = history[i];
    if (result?.role !== "tool") break;
    const { toolCallId, toolName, receipt } = result;
    const call = pending.get(toolCallId);
    if (!call) {
      accepted.delete(toolCallId);
      continue;
    }
    pending.delete(toolCallId);
    if (
      toolName === call.name &&
      receipt.operationId === toolCallId && receipt.toolName === call.name &&
      receipt.status === "executed" && receipt.ok === true && receipt.attempted === true && !receipt.failure &&
      typeof call.args?.id === "string" && call.args.id.trim() && Object.keys(call.args).length === 1
    ) {
      accepted.add(toolCallId);
    }
  }
  return accepted;
}

// Wave3 的内部类型和旧别名都是 skill。只在序列化时恢复目录名，避免污染内部回执或下轮模型的工具列表。
function wireToolName(name: string): string {
  return name === "skill" ? "read_skill" : name;
}

// 网关按 assistant.tool_calls 的 id 配对后续 tool 消息。缺失声明会导致第二轮被拒或丢回执。
export function formatToolLoopMessages(
  history: readonly ToolLoopMessage[],
  systemPrompt?: string,
  initialUserContent?: unknown,
): Array<Record<string, unknown>> {
  const messages: Array<Record<string, unknown>> = [];
  if (systemPrompt?.trim()) messages.push({ role: "system", content: systemPrompt });
  for (const [index, item] of history.entries()) {
    if (item.role === "tool") {
      messages.push({
        role: "tool",
        tool_call_id: item.toolCallId,
        name: wireToolName(item.toolName),
        content: toolReceiptWireContent(item.toolName, item.receipt),
      });
    } else if (item.role === "assistant" && item.calls?.length) {
      const accepted = acceptedGuideCalls(history, index, item.calls);
      messages.push({
        role: "assistant",
        content: item.content,
        tool_calls: item.calls.map(({ id, name, args }) => ({
          id,
          type: "function",
          function: {
            name: wireToolName(name),
            arguments: JSON.stringify(name === "load_guide" && !accepted.has(id) ? {} : args),
          },
        })),
      });
    } else if (item.role === "user" && initialUserContent !== undefined) {
      messages.push({ role: "user", content: initialUserContent });
      initialUserContent = undefined;
    } else {
      messages.push({ role: item.role, content: item.content });
    }
  }
  return messages;
}

function toAgentToolCall(
  call: ToolLoopCall,
  deps?: Partial<Pick<ToolLoopDeps, "trustedMcpReadOnly">>,
): AgentToolCall {
  const args =
    call.args && typeof call.args === "object" && !Array.isArray(call.args) ? call.args : {};
  const sanitized: Record<string, unknown> = { ...args };
  // 模型参数可以把任意字段塞进 args；mcpReadOnly/mcpAutoApprove 属于本地可信声明，
  // 只能由宿主注入，绝不能从模型输出直接透传到分类器（否则一句 mcpReadOnly:true 就能当只读放行）。
  delete sanitized.mcpReadOnly;
  delete sanitized.mcpAutoApprove;
  const agentCall: AgentToolCall = {
    ...sanitized,
    type: call.name,
  };
  if (deps?.trustedMcpReadOnly) {
    try {
      if (deps.trustedMcpReadOnly(agentCall) === true) {
        return { ...agentCall, mcpReadOnly: true };
      }
    } catch {
      // 本地声明读取失败时按非只读处理，不能因异常放宽门禁。
    }
  }
  return agentCall;
}

// 与 desktopToolDispatch / desktopToolExtraHandlers 的实际字段保持一致，避免门禁看到的
// 参数和分发器执行的不是同一个。终端动作/别名与增删清单在 toolClassification 统一维护，
// 字段顺序按 handler 的 pick 优先级排列（见 toolClassification.TERMINAL_*_KEYS）。
const TARGET_ALIAS_KEYS = [
  "path", "file_path", "filePath", "notebook_path", "target_file", "root", "dir", "directory", "target_dir",
  "search_directory", "search_path", "archivePath", "archive_path", "dest", "destination",
  "outDir", "out_dir", "bodyPath", "body_path", "cwd",
] as const;
const FILE_CONTENT_TOOL_TYPES = new Set([
  "write", "write_file", "write_to_file", "write_text_file", "edit", "edit_file",
  "replace_file_content", "edit_text_file", "multiedit", "multi_edit", "replace_in_file",
]);
const URL_KEY_EXACT = new Set([
  "url", "uri", "endpoint", "href", "link", "baseurl", "webhook", "callback", "callbackurl",
  "targeturl", "apiurl", "serverurl", "remote", "remoteurl", "sourceurl", "downloadurl", "uploadurl",
]);
const PATH_KEY_EXACT = new Set([
  "path", "paths", "notebookpath", "file", "files", "filename", "filepath", "filepaths", "sourcefile", "destfile",
  "root", "dir", "directory", "cwd", "dest", "destination", "outdir", "out", "source", "src", "dst",
  "folder", "foldername", "workdir", "workingdir", "basedir", "basepath", "projectdir",
  "searchdirectory", "searchpath", "targetdir", "targetfile", "archivepath", "bodypath", "entrypath",
  "configpath", "logpath", "outputpath", "inputpath", "scriptpath", "modelpath",
]);
const PAYLOAD_KEYS = [
  "body", "payload", "content", "data", "text", "input", "script", "code", "expr", "command", "cmd",
  "query", "prompt", "newString", "new_string", "newText", "replace", "replacement", "arguments", "args",
] as const;

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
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

function normalizeKeyName(key: string): string {
  return key.toLowerCase().replace(/[^a-z0-9]/g, "");
}

function isNestedPathKey(keyNorm: string): boolean {
  return (
    PATH_KEY_EXACT.has(keyNorm) ||
    keyNorm.endsWith("path") ||
    keyNorm.endsWith("dir") ||
    keyNorm.endsWith("directory") ||
    keyNorm.endsWith("folder")
  );
}

function isNestedUrlKey(keyNorm: string): boolean {
  return URL_KEY_EXACT.has(keyNorm) || keyNorm.endsWith("url") || keyNorm === "uri";
}

function looksLikeAbsoluteUrl(value: string): boolean {
  return /^[a-z][a-z0-9+.-]*:/i.test(value.trim()) || value.trim().startsWith("//");
}

function looksLikePathValue(value: string): boolean {
  if (/^~[\\/]/.test(value)) return true;
  if (/^\.\.[\\/]/.test(value) || /^[\\/]/.test(value)) return true;
  if (/^[A-Za-z]:[\\/]/.test(value)) return true;
  return /(?:^|[\\/])\.\.(?:[\\/]|$)/.test(value);
}

function extractUrlsFromText(text: string): string[] {
  const found: string[] = [];
  const pattern = /https?:\/\/[^\s"'`<>)\]}]+/gi;
  for (const match of text.matchAll(pattern)) {
    const value = match[0].replace(/[.,;:!?]+$/, "");
    if (value) {
      found.push(value);
    }
  }
  return found;
}

function walkNestedMcpArgs(
  value: unknown,
  keyHint: string,
  addTarget: (value: string) => void,
  addUrl: (value: string) => void,
  seen: WeakSet<object>,
  depth: number,
): void {
  if (depth > 8) {
    return;
  }
  if (typeof value === "string") {
    const text = value.trim();
    if (!text) {
      return;
    }
    if (/^file:\/\//i.test(text)) {
      try {
        const parsed = new URL(text);
        let pathname = parsed.pathname || "";
        try {
          pathname = decodeURIComponent(pathname);
        } catch {
          // Keep raw pathname when decoding fails.
        }
        if (pathname) {
          addTarget(pathname);
        }
      } catch {
        addTarget(text);
      }
      return;
    }
    const keyNorm = keyHint ? normalizeKeyName(keyHint) : "";
    if (/^[a-z][a-z0-9+.-]*:\/\//i.test(text)) {
      addUrl(text);
    } else if (keyNorm && isNestedUrlKey(keyNorm)) {
      addUrl(text);
    }
    if (keyNorm && isNestedPathKey(keyNorm)) {
      addTarget(text);
    } else if (looksLikePathValue(text)) {
      addTarget(text);
    }
    return;
  }
  if (Array.isArray(value)) {
    for (const item of value) {
      walkNestedMcpArgs(item, keyHint, addTarget, addUrl, seen, depth + 1);
    }
    return;
  }
  if (isPlainObject(value)) {
    if (seen.has(value)) {
      return;
    }
    seen.add(value);
    for (const [key, child] of Object.entries(value)) {
      walkNestedMcpArgs(child, key, addTarget, addUrl, seen, depth + 1);
    }
  }
}

function walkMcpArgValue(
  value: unknown,
  addTarget: (value: string) => void,
  addUrl: (value: string) => void,
): void {
  if (typeof value === "string") {
    const trimmed = value.trim();
    if (
      (trimmed.startsWith("{") && trimmed.endsWith("}")) ||
      (trimmed.startsWith("[") && trimmed.endsWith("]"))
    ) {
      try {
        walkNestedMcpArgs(JSON.parse(trimmed), "", addTarget, addUrl, new WeakSet<object>(), 0);
        return;
      } catch {
        // Not JSON; fall through to plain string handling.
      }
    }
  }
  walkNestedMcpArgs(value, "", addTarget, addUrl, new WeakSet<object>(), 0);
}

function recordUriOrUrl(
  value: string,
  addTarget: (value: string) => void,
  addUrl: (value: string) => void,
): void {
  if (/^file:\/\//i.test(value.trim())) {
    walkNestedMcpArgs(value, "uri", addTarget, addUrl, new WeakSet<object>(), 0);
    return;
  }
  addUrl(value);
}

interface CallGateProfile {
  readonly type: string;
  readonly command?: string;
  readonly targets: readonly string[];
  readonly urls: readonly string[];
  readonly payload?: string;
  readonly contentToCheck?: string;
  readonly isWrite: boolean;
  readonly isReadOnly: boolean;
}

function profileToolCall(call: AgentToolCall): CallGateProfile {
  const raw = call as Record<string, unknown>;
  const type = String(call?.type ?? "").trim().toLowerCase();
  const targets: string[] = [];
  const urls: string[] = [];
  const addTarget = (value: unknown): void => {
    if (typeof value === "string" && value.trim() && !targets.includes(value)) {
      targets.push(value);
    }
  };
  const addUrl = (value: unknown): void => {
    if (typeof value === "string" && value.trim() && !urls.includes(value)) {
      urls.push(value);
    }
  };

  // 路径目标：先收 evidenceLedger 的统一目标，再补齐 desktopToolDispatch/ExtraHandlers 实际字段。
  for (const target of mutationTargets(call)) {
    addTarget(target);
  }
  for (const key of TARGET_ALIAS_KEYS) {
    addTarget(raw[key]);
  }
  if (TERMINAL_TASK_TOOL_NAMES.has(type)) {
    const terminalId = terminalTargetId(raw);
    if (terminalId !== undefined) {
      addTarget(`terminal:${terminalId}`);
    }
  }

  // 终端写只读 handler 实际写入的 data/input/text（不读 command 诱饵）；普通命令读 command/cmd。
  const command = commandForCall(call);

  const isBrowser = BROWSER_TOOL_NAMES.has(type);
  const browserAction = isBrowser ? browserActionOf(type, raw) : "";
  if (isBrowser && browserAction === "route") {
    for (const key of ["url", "pattern"]) {
      const value = raw[key];
      if (typeof value === "string" && value.trim() && looksLikeAbsoluteUrl(value)) {
        // 路由通配 pattern（如 `*/api/*`、`https://*/*`）不是具体出网目标；
        // 只有能按标准 URL 解析出确定主机的地址才进入出网门禁。
        try {
          const parsed = new URL(value);
          if (parsed.hostname && !parsed.hostname.includes("*")) {
            addUrl(value);
          }
        } catch {
          // Pattern rather than a concrete URL.
        }
      }
    }
  } else {
    addUrl(raw.url);
  }
  if (isBrowser && browserAction === "upload" && Array.isArray(raw.paths)) raw.paths.forEach(addTarget); if (isBrowser && (browserAction === "eval" || browserAction === "check" || browserAction === "peek")) {
    for (const key of ["script", "code", "expr"]) {
      const value = raw[key];
      if (typeof value === "string") {
        for (const found of extractUrlsFromText(value)) {
          addUrl(found);
        }
      }
    }
  }

  let nestedMcpValue: unknown;
  if (isMcpToolType(type)) {
    const mcpAction = mcpActionOf(type, raw);
    if (parseDynamicMcpToolName(type)) {
      nestedMcpValue = dynamicMcpArgs(raw);
      walkMcpArgValue(nestedMcpValue, addTarget, addUrl);
    } else if (mcpAction === "read_resource") {
      const uri = pickNonEmptyString(raw, ["uri"]);
      if (uri) {
        recordUriOrUrl(uri, addTarget, addUrl);
      }
    } else {
      const nestedKeys =
        mcpAction === "call"
          ? ["args", "arguments", "input"]
          : mcpAction === "get_prompt"
            ? ["args", "arguments"]
            : [];
      for (const key of nestedKeys) {
        if (key in raw && raw[key] !== undefined) {
          nestedMcpValue = raw[key];
          break;
        }
      }
      if (nestedMcpValue !== undefined) {
        walkMcpArgValue(nestedMcpValue, addTarget, addUrl);
      }
    }
  }
  if (type === "git") {
    const gitAction = gitActionOf(call) || "status";
    if (gitAction === "clone") {
      const source = pickNonEmptyString(raw, ["source"]);
      const target = pickNonEmptyString(raw, ["target", "dest", "path"]);
      if (source) {
        if (/^[a-z][a-z0-9+.-]*:\/\//i.test(source) || /^[^\s/]+@[^\s:]+:/i.test(source)) addUrl(source);
        else addTarget(source);
      }
      if (target) addTarget(target);
    } else if (gitAction === "worktree") { const wt = pickNonEmptyString(raw, ["path"]); if (wt) addTarget(wt); }
  } else if (type === "worktree") { const wt = pickNonEmptyString(raw, ["path"]); if (wt) addTarget(wt); }

  let payload: string | undefined;
  {
    const parts: string[] = [];
    const pushPayload = (value: unknown): void => {
      if (typeof value === "string") {
        if (value) parts.push(value);
      } else if (typeof value === "number" || typeof value === "boolean") {
        parts.push(String(value));
      } else if (value !== null && value !== undefined && typeof value === "object") {
        try {
          parts.push(JSON.stringify(value));
        } catch {
          // Ignore unserializable payload fragments.
        }
      }
    };
    for (const key of PAYLOAD_KEYS) {
      if (key in raw && raw[key] !== undefined) {
        pushPayload(raw[key]);
      }
    }
    if (nestedMcpValue !== undefined) {
      pushPayload(nestedMcpValue);
    }
    if (parts.length > 0) {
      payload = parts.join("\n");
    }
  }

  let contentToCheck: string | undefined;
  if (FILE_CONTENT_TOOL_TYPES.has(type)) {
    const parts: string[] = [];
    for (const key of ["content", "text", "newString", "new_string", "newText", "replace", "replacement"]) {
      const value = raw[key];
      if (typeof value === "string") {
        parts.push(value);
      }
    }
    if ((type === "multiedit" || type === "multi_edit") && Array.isArray(raw.edits)) {
      try {
        parts.push(JSON.stringify(raw.edits));
      } catch {
        // Ignore malformed edits payload.
      }
    }
    if (parts.length > 0) {
      contentToCheck = parts.join("\n");
    }
  } else if (typeof raw.content === "string") {
    contentToCheck = raw.content;
  }

  const isReadOnly = !hasLocalSideEffect(call, type, raw) && isReadOnlyQueryCall(call);
  const isWrite = isWriting(call) || hasLocalWriteFlag(call, type, raw);

  return {
    type,
    command,
    targets,
    urls,
    payload,
    contentToCheck,
    isWrite,
    isReadOnly,
  };
}

function buildSecurityRequest(
  call: AgentToolCall,
  deps: ToolLoopDeps,
  blockedReason: string | null,
  profile: CallGateProfile = profileToolCall(call),
): SecurityGateRequest {
  return {
    toolType: call.type,
    command: profile.command,
    targets: [...profile.targets],
    workspaceRoots: deps.workspaceRoots ?? [deps.root],
    url: profile.urls[0],
    urls: [...profile.urls],
    payload: profile.payload,
    contentToCheck: profile.contentToCheck,
    // 缺省必须保守：未显式传入模式时按 default 逐次审批，不能退回 auto 静默放行。
    mode: deps.mode ?? "default",
    isWrite: profile.isWrite,
    isReadOnly: profile.isReadOnly,
    blockedReason,
    // 非本机出网按既有设计进入审批回调；本机/私网由 egress gate 自行裁决。
    requireEgressApproval: true,
  };
}

/**
 * 运行纯 TS 多轮工具调用执行循环。
 */
export async function runToolLoop(
  prompt: string,
  deps: ToolLoopDeps,
): Promise<ToolLoopResult> {
  const maxRounds = deps.maxRounds ?? 12;
  const maxRemediationRetries = deps.maxRemediationRetries ?? 2;
  const maxRiskBlocks = Math.max(0, deps.riskReviewMaxBlocks ?? 3);
  const gateFn = deps.securityGate ?? evaluateSecurityGates;
  const workspaceRoots = deps.workspaceRoots ?? [deps.root];

  const scope = createAbortScope();
  const generation = 1;
  let activeGeneration = generation;

  const onExternalAbort = () => {
    activeGeneration += 1;
    scope.abort(deps.signal?.reason ?? "CANCELLED");
  };
  if (deps.signal) {
    if (deps.signal.aborted) {
      onExternalAbort();
    } else {
      deps.signal.addEventListener("abort", onExternalAbort, { once: true });
    }
  }

  const isStaleOrAborted = (): boolean =>
    scope.signal.aborted || activeGeneration !== generation;

  const history: ToolLoopMessage[] = [{ role: "user", content: prompt }];
  const receipts: ToolReceipt[] = [];
  let artifactToken: string | null = null;
  let baselineStarted = false;
  let remediationCount = 0;
  let riskBlockCount = 0;
  let lastText = "";
  let rounds = 0;

  async function ensureArtifactBaseline(): Promise<void> {
    if (!deps.probeArtifact || baselineStarted || workspaceRoots.length !== 1) {
      return;
    }
    baselineStarted = true;
    try {
      const reply = await deps.probeArtifact("begin", null);
      if (reply?.token) {
        artifactToken = reply.token;
      }
    } catch {
      // Probe unavailable; ledger handles fallback.
    }
  }

  async function verifyArtifactsIfNeeded(): Promise<void> {
    if (!deps.probeArtifact || !artifactToken || deps.ledger.rev() <= 0) {
      return;
    }
    const ticket = deps.ledger.start();
    try {
      const reply = await deps.probeArtifact("verify", artifactToken);
      if (!isStaleOrAborted()) {
        deps.ledger.replaceArtifact(ticket, reply);
      }
    } catch {
      // Ignore transient probe error; completion gate will inspect verdict.
    }
  }

  try {
    for (let round = 0; round < maxRounds; round += 1) {
      if (isStaleOrAborted()) {
        return {
          outcome: "cancelled",
          text: lastText,
          rounds,
          generation,
          gate: deps.ledger.evaluateCompletionGate(),
          receipts,
          history,
        };
      }

      rounds = round + 1;
      const turn = await deps.model({
        round,
        generation,
        history,
        signal: scope.signal,
      });

      if (isStaleOrAborted()) {
        return {
          outcome: "cancelled",
          text: lastText,
          rounds,
          generation,
          gate: deps.ledger.evaluateCompletionGate(),
          receipts,
          history,
        };
      }

      lastText = turn.text;

      if (turn.calls.length === 0) {
        await verifyArtifactsIfNeeded();
        const gate = deps.ledger.evaluateCompletionGate();
        if (gate.allow) {
          return {
            outcome: "success",
            text: lastText,
            rounds,
            generation,
            gate,
            receipts,
            history,
          };
        }

        const retryable =
          gate.status === "CHECK_MISSING" ||
          gate.status === "CHECK_STALE" ||
          gate.status === "TEST_FAILED" ||
          gate.status === "BUILD_FAILED" ||
          gate.status === "EMPTY_SUITE";

        const stoppedAfterDenial = gate.changeRev === 0 && receipts.some(r => r.status === "denied" && r.attempted === false) && !receipts.some(r => r.mutated || (r.status === "executed" && r.exitCode !== undefined));
        if (retryable && !stoppedAfterDenial && remediationCount < maxRemediationRetries && round + 1 < maxRounds) {
          remediationCount += 1;
          history.push({ role: "assistant", content: turn.text });
          history.push({
            role: "user",
            content: `[${gate.status}] Verification required before completion. Missing: ${gate.missingChecks.join(", ") || "workspace verification"}.`,
          });
          continue;
        }

        return {
          outcome: "incomplete",
          text: lastText,
          rounds,
          generation,
          gate,
          receipts,
          history,
        };
      }

      history.push({ role: "assistant", content: turn.text, calls: turn.calls });

      for (const rawCall of turn.calls) {
        if (isStaleOrAborted()) {
          const cancelledReceipt = makeCancelledReceipt(
            rawCall.id,
            rawCall.name,
            rawCall.args,
            false,
          );
          receipts.push(cancelledReceipt);
          return {
            outcome: "cancelled",
            text: lastText,
            rounds,
            generation,
            gate: deps.ledger.evaluateCompletionGate(),
            receipts,
            history,
          };
        }

        if (!rawCall.id || !rawCall.name || typeof rawCall.args !== "object" || Array.isArray(rawCall.args)) {
          const invalid = makeInvalidArgumentsReceipt(
            rawCall.id || "invalid",
            rawCall.name || "unknown",
            rawCall.args,
          );
          receipts.push(invalid);
          history.push({
            role: "tool",
            toolCallId: rawCall.id || "invalid",
            toolName: rawCall.name || "unknown",
            receipt: invalid,
          });
          continue;
        }

        const call = normalizeAgentToolCall(toAgentToolCall(rawCall, deps));
        const authorization = deps.authorizeTool?.(call);
        if (authorization && authorization.allowed === false) {
          const denied = makeDeniedReceipt(
            rawCall.id,
            rawCall.name,
            rawCall.args,
            authorization.code,
            authorization.message,
          );
          receipts.push(denied);
          history.push({
            role: "tool",
            toolCallId: rawCall.id,
            toolName: rawCall.name,
            receipt: denied,
          });
          continue;
        }

        // 先应用实时模式收紧（包括同批 enter_plan_mode），再按原调用号回传输入错误。
        if (rawCall.argumentError) {
          const invalid = makeInvalidArgumentsReceipt(rawCall.id, rawCall.name, rawCall.args, rawCall.argumentError);
          receipts.push(invalid);
          history.push({ role: "tool", toolCallId: rawCall.id, toolName: rawCall.name, receipt: invalid });
          continue;
        }
        let capability = deps.capabilityGate?.(call);
        // toAgentToolCall 会覆盖 type、剥离 MCP 声明。不能让这些额外参数因此变成合法请求。
        const isSearch = PROJECT_SEARCH_TOOLS.has(call.type);
        if ((isSearch || call.type === "enter_plan_mode" || call.type === "exit_plan_mode") &&
            capability?.allowed !== false && Object.keys(rawCall.args).some(key =>
              key === "type" || key === "mcpReadOnly" || key === "mcpAutoApprove")) {
          capability = {
            allowed: false,
            code: "UNSUPPORTED_TOOL_ARGUMENT",
            message: `${isSearch ? "搜索" : "规划"}工具含未声明的控制字段，未执行。`,
          };
        }
        if ((call.type === "load_guide" || call.type === "search_tools") && capability?.allowed !== false) {
          const field = call.type === "load_guide" ? "id" : "query";
          const extra = Object.keys(rawCall.args).filter((key) => key !== field);
          if (extra.length) {
            capability = {
              allowed: false,
              code: "UNSUPPORTED_TOOL_ARGUMENT",
              message: `${call.type} 只接受 ${field} 参数，收到多余参数：${extra.join(", ")}。未执行。`,
            };
          }
        }
        if (capability && capability.allowed === false) {
          const denied = makeDeniedReceipt(
            rawCall.id,
            rawCall.name,
            rawCall.args,
            capability.code,
            capability.message,
          );
          receipts.push(denied);
          history.push({
            role: "tool",
            toolCallId: rawCall.id,
            toolName: rawCall.name,
            receipt: denied,
          });
          continue;
        }

        const blockedReason = deps.ledger.blockedReason();
        const gateProfile = profileToolCall(call);
        const readOnly = gateProfile.isReadOnly;

        // 阻塞态 fail-closed 拦截写入/命令/脚本，放行只读查询。
        if (blockedReason && !readOnly) {
          const denied = makeDeniedReceipt(
            rawCall.id,
            rawCall.name,
            rawCall.args,
            blockedReason,
            `Execution blocked by ${blockedReason}; only read-only queries are permitted.`,
          );
          receipts.push(denied);
          history.push({
            role: "tool",
            toolCallId: rawCall.id,
            toolName: rawCall.name,
            receipt: denied,
          });
          continue;
        }

        const securityRequest = buildSecurityRequest(call, deps, blockedReason, gateProfile);
        let gateDecision = gateFn(securityRequest);
        if (gateDecision.action !== "deny" && deps.policyGate) {
          try {
            gateDecision = deps.policyGate(call, securityRequest, gateDecision);
          } catch {
            // 策略读取失败不能放宽判定：保留核心门禁的原结果。
          }
        }
        if (gateDecision.action === "deny") {
          const denied = makeDeniedReceipt(
            rawCall.id,
            rawCall.name,
            rawCall.args,
            gateDecision.reason,
            `Security gate (${gateDecision.gate}) denied: ${gateDecision.reason}`,
          );
          receipts.push(denied);
          history.push({
            role: "tool",
            toolCallId: rawCall.id,
            toolName: rawCall.name,
            receipt: denied,
          });
          continue;
        }

        if (gateDecision.action === "allow" && deps.riskReview) {
          let verdict: { readonly risky: boolean; readonly reason: string } | null = null;
          try {
            verdict = await deps.riskReview(call, securityRequest, gateDecision, scope.signal);
          } catch {
            verdict = null;
          }
          if (isStaleOrAborted()) {
            const cancelled = makeCancelledReceipt(rawCall.id, rawCall.name, rawCall.args, false);
            receipts.push(cancelled);
            return {
              outcome: "cancelled",
              text: lastText,
              rounds,
              generation,
              gate: deps.ledger.evaluateCompletionGate(),
              receipts,
              history,
            };
          }
          if (verdict?.risky === true && riskBlockCount < maxRiskBlocks) {
            riskBlockCount += 1;
            const denied = makeDeniedReceipt(
              rawCall.id,
              rawCall.name,
              rawCall.args,
              "RISK_REVIEW_BLOCKED",
              `风险预审拦截（第 ${riskBlockCount}/${maxRiskBlocks} 次）：${verdict.reason || "这一步可能有风险，请换一种更安全的方式。"}`,
            );
            receipts.push(denied);
            history.push({
              role: "tool",
              toolCallId: rawCall.id,
              toolName: rawCall.name,
              receipt: denied,
            });
            continue;
          }
          if (verdict && !verdict.risky) {
            riskBlockCount = 0;
          }
        }

        if (gateDecision.action === "require_approval") {
          const approved = deps.requestApproval
            ? await deps.requestApproval(call, gateDecision, scope.signal)
            : false;
          if (isStaleOrAborted()) {
            const cancelled = makeCancelledReceipt(rawCall.id, rawCall.name, rawCall.args, false);
            receipts.push(cancelled);
            return {
              outcome: "cancelled",
              text: lastText,
              rounds,
              generation,
              gate: deps.ledger.evaluateCompletionGate(),
              receipts,
              history,
            };
          }
          if (!approved) {
            const denied = makeDeniedReceipt(
              rawCall.id,
              rawCall.name,
              rawCall.args,
              "USER_DENIED",
              `Approval denied for ${gateDecision.approvalKey ?? rawCall.name}`,
            );
            receipts.push(denied);
            history.push({
              role: "tool",
              toolCallId: rawCall.id,
              toolName: rawCall.name,
              receipt: denied,
            });
            continue;
          }
        }

        const write = isWriting(call);
        riskBlockCount = 0;
        const command = isCommand(call);
        const contentWrite = write && !keepsEvidence(call);
        if (contentWrite || command || call.type === "workflow") {
          await ensureArtifactBaseline();
        }

        const ticket = deps.ledger.start();
        let rawReply: ReceiptLike | null | undefined;
        try {
          rawReply = await deps.dispatch(call, scope.signal, rawCall.id);
        } catch (error) {
          if (isStaleOrAborted()) {
            const cancelled = makeCancelledReceipt(rawCall.id, rawCall.name, rawCall.args, true);
            receipts.push(cancelled);
            return {
              outcome: "cancelled",
              text: lastText,
              rounds,
              generation,
              gate: deps.ledger.evaluateCompletionGate(),
              receipts,
              history,
            };
          }
          if (write || command) {
            deps.ledger.changed();
            deps.ledger.block("RESULT_UNKNOWN");
          }
          const errMsg = error instanceof Error ? error.message : String(error);
          const failedReceipt: ToolReceipt = {
            operationId: rawCall.id,
            toolName: rawCall.name,
            status: "failed",
            attempted: true,
            ok: false,
            mutated: false,
            argsSummary: summarizeToolArgs(rawCall.args),
            firstError: extractFirstActionableError(errMsg),
            content: errMsg,
            failure: { attempted: true, code: "EXECUTION_ERROR", message: errMsg },
          };
          receipts.push(failedReceipt);
          history.push({
            role: "tool",
            toolCallId: rawCall.id,
            toolName: rawCall.name,
            receipt: failedReceipt,
          });
          continue;
        }

        if (isStaleOrAborted()) {
          // 旧代际取消后晚到的结果不得污染账本。
          const cancelled = makeCancelledReceipt(rawCall.id, rawCall.name, rawCall.args, true);
          receipts.push(cancelled);
          return {
            outcome: "cancelled",
            text: lastText,
            rounds,
            generation,
            gate: deps.ledger.evaluateCompletionGate(),
            receipts,
            history,
          };
        }

        const effect = write || command || call.type === "workflow";
        const background = command && rawReply?.running === true;
        const starting = command && isTermtaskStarting(rawReply);

        if (effect && !background && isExecutionUnknown(rawReply)) {
          deps.ledger.changed();
          deps.ledger.block("RESULT_UNKNOWN");
          const unknownReceipt: ToolReceipt = {
            operationId: rawCall.id,
            toolName: rawCall.name,
            status: "failed",
            attempted: true,
            ok: false,
            mutated: rawReply?.mutated === true || Number(rawReply?.changedFiles) > 0,
            argsSummary: summarizeToolArgs(rawCall.args),
            firstError: "RESULT_UNKNOWN",
            content: String(rawReply?.content ?? "[RESULT_UNKNOWN] Execution result unknown."),
            failure: { attempted: true, code: "RESULT_UNKNOWN" },
            shellExited: rawReply?.shellExited,
          };
          receipts.push(unknownReceipt);
          history.push({
            role: "tool",
            toolCallId: rawCall.id,
            toolName: rawCall.name,
            receipt: unknownReceipt,
          });
          continue;
        }

        if (starting) {
          deps.ledger.pendingStart();
        }

        const targets = mutationTargets(call);
        const check = inspectReceipt(call, rawReply, deps.root);
        let ok = !starting && rawReply?.ok !== false && !rawReply?.failure && !check?.reason;
        // 宿主可能只给出 status 或 cancelled。拒绝、未执行和取消优先于稀疏回执中的默认成功。
        const workspaceRead = isSearch || isWorkspaceReadTool(call.type);
        if (workspaceRead) {
          ok = ok && !!rawReply && !rawReply.cancelled && rawReply.attempted !== false &&
            (rawReply.status === undefined || rawReply.status === "executed");
        }
        // 通用工具允许省略状态；会影响下一轮装配的检索和指南必须明确受理。
        if (call.type === "load_guide" || call.type === "search_tools") {
          ok = ok && rawReply?.ok === true && rawReply.status === "executed" &&
            rawReply.attempted === true && !rawReply.cancelled;
        }
        const recheckRequired = rawReply?.recheckRequired === true;
        let mutated =
          rawReply?.mutated === true ||
          Number(rawReply?.changedFiles) > 0 ||
          (ok && contentWrite && rawReply?.mutated !== false) ||
          recheckRequired;

        if (ok && check?.key && !check.reason && !recheckRequired && deps.ledger.rev() === ticket.rev) {
          mutated = false;
        }

        const docOnly = mutated && isDocOnlyWrite(call, targets);
        const workspaceMutated =
          mutated &&
          (recheckRequired ||
            (await workspaceMutationFor(call, mutated, {
              roots: workspaceRoots,
              resolveTargets: deps.resolveTargets,
            })));

        if (mutated && !workspaceMutated && targets.length > 0) {
          deps.ledger.recordExternalMutation(targets);
        }

        deps.ledger.record(ticket, check, workspaceMutated, recheckRequired, { docOnly });

        const content = String(rawReply?.content ?? rawReply?.stdout ?? "");
        const rawFailure = rawReply?.failure;
        const dispatchFailure = check?.reason
          ? { attempted: true, code: check.reason }
          : rawFailure
            ? {
                attempted: rawFailure.attempted !== false,
                code: String(rawFailure.code || "EXECUTION_ERROR"),
                ...(rawFailure.message ? { message: rawFailure.message } : {}),
              }
            : undefined;
        const rawStatus = String(rawReply?.status ?? "");
        const receiptStatus: ToolReceipt["status"] = ok
          ? "executed"
          : rawReply?.cancelled === true
            ? "cancelled"
            : rawStatus === "denied" ||
                rawStatus === "invalid_arguments" ||
                rawStatus === "failed" ||
                rawStatus === "cancelled"
              ? rawStatus
              : dispatchFailure?.attempted === false && dispatchFailure.code === "TOOL_CALL_ARGUMENTS_INVALID"
                ? "invalid_arguments"
                : "failed";
        const attempted =
          rawReply?.attempted !== false && rawFailure?.attempted !== false &&
          !(workspaceRead && (receiptStatus === "denied" || receiptStatus === "invalid_arguments"));
        const receipt: ToolReceipt = {
          operationId: rawCall.id,
          toolName: rawCall.name,
          status: receiptStatus,
          attempted,
          ok,
          mutated,
          argsSummary: summarizeToolArgs(rawCall.args),
          exitCode: rawReply?.exitCode ?? rawReply?.code ?? null,
          passedTests: check?.passed,
          firstError: ok
            ? null
            : extractFirstActionableError(content || dispatchFailure?.message || check?.reason),
          content,
          termtaskStarting: starting,
          shellExited: rawReply?.shellExited,
          running: rawReply?.running,
          completed: rawReply?.completed,
          truncated: rawReply?.truncated,
          ...(ok && TEXT_READ_TOOL_TYPES.has(call.type) && rawReply?.readPage ? { readPage: rawReply.readPage } : {}),
          recheckRequired,
          ...(dispatchFailure ? { failure: dispatchFailure } : {}),
          raw: rawReply,
        };
        receipts.push(receipt);
        history.push({
          role: "tool",
          toolCallId: rawCall.id,
          toolName: rawCall.name,
          receipt,
        });
      }

      const plan = deps.finalPlan?.(receipts);
      if (plan) {
        await verifyArtifactsIfNeeded();
        const gate = deps.ledger.evaluateCompletionGate();
        return {
          outcome: isStaleOrAborted() ? "cancelled" : gate.allow ? "success" : "incomplete",
          text: plan, rounds, generation, gate, receipts, history,
        };
      }
    }

    return {
      outcome: "incomplete",
      text: lastText,
      rounds,
      generation,
      gate: deps.ledger.evaluateCompletionGate(),
      receipts,
      history,
    };
  } finally {
    if (artifactToken && deps.probeArtifact) {
      try {
        await deps.probeArtifact("release", artifactToken);
      } catch {
        // Best effort release.
      }
    }
    if (deps.signal) {
      deps.signal.removeEventListener("abort", onExternalAbort);
    }
    scope.dispose();
  }
}
