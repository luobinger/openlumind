/**
 * 防假完成账本与证据校验引擎（ADR-007）。
 * 核心不变量：
 * 1. `workspaceMutated` 仅在工作区受验证内容发生净变化时推进 `rev`；外部 scratch 写入记入摘要但不触发 `CHECK_MISSING`；
 * 2. `agent_artifact_probe` 基线前后比对支持图片/文档等非代码交付物完整校验，截断/损坏/混改源码仍拦截；
 * 3. `termtask` `not_started` 通过 `pendingStart()` 阻止提前完成，判 `CHECK_UNAVAILABLE` 而非 `RESULT_UNKNOWN`；
 * 4. 阻塞态首因锁定且幂等（`RESULT_UNKNOWN` 永不被覆盖），阻塞态下对写入/命令/脚本 fail-closed，放行只读查询（如 `app(action="apps")`）。
 */

import {
  isAbsoluteFsPath,
  normalizeFsPath,
  pathIsAtOrUnder,
} from "../../core/security";
import { summarizeToolArgs, type ToolReceipt } from "./receipts";
import { isMachineReadOnlyProbeAction } from "./machineTool";
import { isTermtaskStarting } from "./termtaskState";
import {
  AGENT_TASK_READ_TOOL_NAMES,
  AGENT_TASK_TOOL_NAMES,
  BROWSER_TOOL_NAMES,
  COMMAND_TOOL_TYPES,
  type AgentToolCall,
  LSP_READ_ACTIONS,
  READ_ONLY_TOOL_TYPES,
  TERMINAL_TASK_TOOL_NAMES,
  commandForCall,
  gitActionOf,
  isBrowserReadOnlyCall,
  isGitReadCall,
  isMcpReadOnlyCall,
  isMcpServerReadCall,
  isMcpToolType,
  isTestFlowReadCall,
  isTerminalCommandCall,
  isTerminalReadCall,
  isTerminalWriteCall,
  isWorktreeReadCall,
  normalizeToolType,
} from "./toolClassification";

export type { AgentToolCall };

export interface ReceiptLike {
  readonly ok?: boolean;
  readonly status?: string;
  readonly exitCode?: number | null;
  readonly code?: number | null;
  readonly content?: string;
  readonly stdout?: string;
  readonly stderr?: string;
  readonly combined?: string;
  readonly truncated?: boolean;
  readonly readPage?: import("./readFilePage").ReadPage;
  readonly running?: boolean;
  readonly completed?: boolean;
  readonly cancelled?: boolean;
  readonly timedOut?: boolean;
  readonly termtaskStarting?: boolean;
  readonly shellExited?: boolean;
  readonly starting?: boolean;
  readonly mutated?: boolean; readonly rolledBack?: boolean;
  readonly changedFiles?: number;
  readonly recheckRequired?: boolean;
  readonly attempted?: boolean;
  readonly mutatedPaths?: readonly string[];
  readonly fileSummary?: string;
  readonly artifactVerified?: boolean;
  readonly actualUrl?: string;
  readonly browserUrl?: string;
  readonly buildId?: string;
  readonly stalePage?: boolean;
  readonly checkIssues?: number;
  readonly businessOk?: boolean;
  readonly assertions?: ReadonlyArray<{ ok?: boolean; passed?: boolean }>;
  readonly failure?: { attempted?: boolean; code?: string; message?: string };
  readonly testReport?: {
    discovered: number;
    passed: number;
    failed: number;
    skipped?: number;
    reportComplete?: boolean;
  };
}

function replyWasAttempted(reply: ReceiptLike | null | undefined): boolean | undefined {
  if (!reply) return undefined;
  // 已经报告写入、变更数或核查要求时，不能用矛盾的 attempted=false 把真实分发降级成零执行。
  if (
    reply.mutated === true ||
    Number(reply.changedFiles) > 0 ||
    reply.recheckRequired === true
  ) {
    return true;
  }
  return reply.attempted !== false && reply.failure?.attempted !== false;
}

/**
 * 将已进入真实分发但结果未知的副作用调用收敛为 RESULT_UNKNOWN，并保留原始回执字段。
 */
export function makeUnknownResultReceipt(
  operationId: string,
  toolName: string,
  args: unknown,
  reply: ReceiptLike | null | undefined,
  fallback: {
    readonly attempted?: boolean;
    readonly mutated?: boolean;
    readonly cancelled?: boolean;
    readonly content?: string;
    readonly raw?: unknown;
  } = {},
): ToolReceipt {
  const attempted = reply ? replyWasAttempted(reply) === true : fallback.attempted ?? true;
  const changedFiles =
    typeof reply?.changedFiles === "number" ? reply.changedFiles : undefined;
  const reportedMutated =
    typeof reply?.mutated === "boolean"
      ? reply.mutated || (changedFiles ?? 0) > 0
      : changedFiles !== undefined
        ? changedFiles > 0
        : fallback.mutated ?? true;
  const rawContent = String(
    reply?.content ??
      reply?.combined ??
      reply?.stdout ??
      reply?.stderr ??
      reply?.failure?.message ??
      fallback.content ??
      "",
  );
  const failureMessage =
    reply?.failure?.message ??
    fallback.content ??
    (rawContent && rawContent !== "[RESULT_UNKNOWN] Execution result unknown."
      ? rawContent
      : undefined);
  const exitCode =
    reply?.exitCode !== undefined
      ? reply.exitCode
      : reply?.code !== undefined
        ? reply.code
        : null;
  return {
    operationId,
    toolName,
    status: "failed",
    attempted,
    ok: false,
    mutated: reportedMutated,
    argsSummary: summarizeToolArgs(args),
    exitCode,
    firstError: "RESULT_UNKNOWN",
    content: rawContent || "[RESULT_UNKNOWN] Execution result unknown.",
    failure: {
      attempted,
      code: "RESULT_UNKNOWN",
      ...(failureMessage ? { message: failureMessage } : {}),
    },
    recheckRequired: true,
    ...(reply?.cancelled === true || fallback.cancelled === true ? { cancelled: true } : {}),
    ...(changedFiles !== undefined ? { changedFiles } : {}),
    ...(reply?.mutatedPaths?.length ? { mutatedPaths: [...reply.mutatedPaths] } : {}),
    ...(reply?.fileSummary ? { fileSummary: reply.fileSummary } : {}),
    ...(reply?.shellExited === true ? { shellExited: true } : {}),
    ...(reply?.running !== undefined ? { running: reply.running } : {}),
    ...(reply?.completed !== undefined ? { completed: reply.completed } : {}),
    ...(reply?.truncated === true ? { truncated: true } : {}),
    ...(reply?.termtaskStarting === true ? { termtaskStarting: true } : {}),
    ...(reply?.artifactVerified !== undefined
      ? { artifactVerified: reply.artifactVerified }
      : {}),
    ...(reply?.assertions
      ? { assertions: reply.assertions.map((assertion) => ({ ...assertion })) }
      : {}),
    ...(reply?.testReport
      ? { testReport: { ...reply.testReport } }
      : {}),
    ...(reply || fallback.raw !== undefined ? { raw: reply ?? fallback.raw } : {}),
  };
}

export interface ArtifactProbeFile {
  readonly path: string;
  readonly sha256: string;
  readonly bytes: number;
}

export interface ArtifactProbeReply {
  readonly status: "verified" | "invalid" | "mixed" | "empty" | "unavailable" | string;
  readonly token?: string;
  readonly problem?: string;
  readonly files?: readonly ArtifactProbeFile[];
}

export interface CheckInspection {
  readonly key?: string;
  readonly kind?: "test" | "build" | "preview" | "artifact";
  readonly strength?: string;
  readonly interaction?: boolean;
  readonly passed?: number;
  readonly reason: string | null;
}

export interface LedgerTicket {
  readonly rev: number;
  readonly goalRev: number;
  readonly order: number;
  readonly stepId: string;
}

export interface VerdictResult {
  readonly verification: "verified" | "not_required" | "unverified" | "stale" | "failed";
  readonly reason: string | null;
  readonly changeRev: number;
  readonly goalRev: number;
}

export interface CompletionGateResult {
  readonly allow: boolean;
  readonly status:
    | "pass"
    | "CHECK_MISSING"
    | "CHECK_UNAVAILABLE"
    | "CHECK_STALE"
    | "RESULT_UNKNOWN"
    | "TEST_FAILED"
    | "BUILD_FAILED"
    | "ARTIFACT_MISMATCH"
    | "EMPTY_SUITE";
  readonly verification: VerdictResult["verification"];
  readonly missingChecks: readonly string[];
  readonly blockedReason: string | null;
  readonly startPending: boolean;
  readonly changeRev: number;
  readonly goalRev: number;
}

const PURE_DOC_EXT =
  /\.(?:md|markdown|txt|csv|tsv|rst|rtf|pptx|docx|xlsx|pdf|png|jpe?g|webp|gif|bmp|ico|svg)$/i;
const FILE_WRITE_TYPES = new Set([
  "write",
  "edit",
  "multiedit",
  "write_file",
  "write_to_file",
  "write_text_file",
  "edit_file",
  "edit_text_file",
  "replace_file_content",
  "replace_in_file",
  "multi_edit",
  "delete",
  "move",
  "copy",
  "genimage",
  "download",
  "download_asset",
]);
const WRITE_TYPES = new Set([
  "write",
  "edit",
  "multiedit",
  "delete",
  "move",
  "copy",
  "mkdir",
  "format",
  "write_file",
  "write_to_file",
  "write_text_file",
  "edit_file",
  "edit_text_file",
  "replace_file_content",
  "replace_in_file",
  "replace_in_project",
  "multi_edit",
  "notebook",
  "createproject",
  "genimage",
  "download",
  "download_asset",
  "game_scaffold",
  "web_scaffold",
  "saveskill",
  "save_skill",
]);

const GH_READS = new Set([
  "pr_view",
  "pr_review_comments",
  "pr_checks",
  "actions_log",
  "pr_diff",
  "pr_list",
  "issue_list",
  "release_list",
  "run_list",
]);
const APP_READ_ONLY_ACTIONS = new Set([
  "apps",
  "windows",
  "read",
  "find",
  "menus",
  "screenshot",
]);
const SYSTEM_READ_ONLY_OPS = new Set(["frontmost", "apps", "windows", "menu_items"]);
const AUTOMATION_READ_ONLY_RE =
  /(?:^|\.)(?:get|read|list|status|inspect|nodes|check|screenshot|capture|position|info|wait|ocr|resolve|probe|elements|marked|displays)$/i;

function callAction(call: AgentToolCall): string {
  const argsAction =
    call.args && typeof call.args === "object"
      ? (call.args as Record<string, unknown>).action
      : undefined;
  return String(call.action ?? argsAction ?? call.op ?? "")
    .trim()
    .toLowerCase();
}

export function isWriting(call: AgentToolCall | null | undefined): boolean {
  if (!call) {
    return false;
  }
  const type = normalizeToolType(call.type);
  // 终端工具按真实动作判定：write/send/close/stop/cancel 与未识别动作都是写入，
  // 只有明确只读动作（list/running/output/history/cwd 等）才不算写。
  if (TERMINAL_TASK_TOOL_NAMES.has(type)) {
    return !isTerminalReadCall(call);
  }
  // 跟踪任务：task_get/task_list 只读，task_create/task_update 写宿主作用域内的应用存储。
  if (AGENT_TASK_TOOL_NAMES.has(type)) {
    return !AGENT_TASK_READ_TOOL_NAMES.has(type);
  }
  if (type === "test_flow") {
    return !isTestFlowReadCall(call);
  }
  // MCP 的只读性只认调用对象上的本地可信声明；普通 mcp_call* 与动态 mcp__* 缺省按会写处理。
  if (isMcpToolType(type)) {
    return !isMcpReadOnlyCall(call);
  }
  if (type === "fs") {
    return true;
  }
  if (type === "mcp_server") {
    return !isMcpServerReadCall(call);
  }
  if (type === "git") {
    return !isGitReadCall(call);
  }
  if (type === "worktree" || type === "sessionworktree") {
    return call.action !== "list";
  }
  if (type === "gh") {
    return !GH_READS.has(String(call.op ?? ""));
  }
  if (type === "app") {
    return !APP_READ_ONLY_ACTIONS.has(callAction(call));
  }
  if (type === "system") {
    return !SYSTEM_READ_ONLY_OPS.has(callAction(call));
  }
  if (type === "automation" || type === "computer") {
    return !AUTOMATION_READ_ONLY_RE.test(String(call.method ?? call.action ?? "").trim());
  }
  if (type === "uiclick") {
    return true;
  }
  return WRITE_TYPES.has(type);
}

export function isCommand(call: AgentToolCall | null | undefined): boolean {
  if (!call) {
    return false;
  }
  const type = normalizeToolType(call.type);
  if (type === "git") {
    return !isWriting(call);
  }
  if (type === "worktree" || type === "sessionworktree") {
    return false;
  }
  // termtask write/send 的 data/input/text 就是送进 PTY 的命令；
  // 旧 termtask 带 command 字段的调用仍按命令处理，保持既有证据链。
  if (TERMINAL_TASK_TOOL_NAMES.has(type)) {
    return isTerminalCommandCall(call);
  }
  return COMMAND_TOOL_TYPES.has(type);
}

export function keepsEvidence(call: AgentToolCall | null | undefined): boolean {
  if (!call) {
    return false;
  }
  if (call.type === "git") {
    const action = gitActionOf(call);
    return action === "commit" || action === "push";
  }
  if (call.type === "gh") {
    return true;
  }
  if (call.type === "sessionworktree") {
    return call.action === "exit" && call.mode !== "remove";
  }
  return call.type === "saveskill";
}

/**
 * 阻塞态（如 `RESULT_UNKNOWN`）下判断该调用是否属于允许放行的只读查询：
 * - `app` 仅放行 `apps` / `windows` / `read` / `find` / `menus` / `screenshot`，拦截 `script` 等副作用动作；
 * - `machine` 仅放行只读探针动作；
 * - 所有写入、命令、脚本执行一律 fail-closed 拦截。
 */
export function isReadOnlyQueryCall(call: AgentToolCall | null | undefined): boolean {
  if (!call) {
    return false;
  }
  const type = normalizeToolType(call.type);
  const raw = call as Record<string, unknown>;
  if (type === "machine") {
    return isMachineReadOnlyProbeAction(callAction(call));
  }
  if (type === "probe_env") {
    return true;
  }
  if (type === "worktree") {
    return isWorktreeReadCall(call);
  }
  // 终端按真实动作分类：只有明确的只读查询放行，write/send/未知动作一律 fail-closed。
  if (TERMINAL_TASK_TOOL_NAMES.has(type)) {
    return isTerminalReadCall(call);
  }
  if (AGENT_TASK_TOOL_NAMES.has(type)) {
    return AGENT_TASK_READ_TOOL_NAMES.has(type);
  }
  if (type === "test_flow") {
    return isTestFlowReadCall(call);
  }
  // MCP 只读性只看调用对象上的本地可信声明（模型参数在 toolLoop 入口已剥离）。
  if (isMcpToolType(type)) {
    return isMcpReadOnlyCall(call);
  }
  if (type === "fs") {
    return false;
  }
  if (type === "mcp_server") {
    return isMcpServerReadCall(call);
  }
  if (type === "git") {
    return isGitReadCall(call);
  }
  // 浏览器只有明确观察动作算只读；check/peek/eval 等脚本入口不可按名字放行。
  if (BROWSER_TOOL_NAMES.has(type)) {
    return isBrowserReadOnlyCall(type, raw);
  }
  if (type === "lsp") {
    return LSP_READ_ACTIONS.has(callAction(call));
  }
  if (READ_ONLY_TOOL_TYPES.has(type)) {
    return true;
  }
  if (isWriting(call) || isCommand(call) || type === "workflow") {
    return false;
  }
  if (type === "app") {
    return APP_READ_ONLY_ACTIONS.has(callAction(call));
  }
  if (type === "system") {
    return SYSTEM_READ_ONLY_OPS.has(callAction(call));
  }
  if (type === "gh") {
    return !isWriting(call);
  }
  if (type === "worktree" || type === "sessionworktree") {
    return !isWriting(call);
  }
  if (type === "automation" || type === "computer") {
    return !isWriting(call);
  }
  // 未识别工具/动作不认作只读：阻塞态拒绝、strict 档继续审批，避免新工具默认绕过门禁。
  return false;
}

export function mutationTargets(call: AgentToolCall | null | undefined): string[] {
  if (!call || typeof call !== "object") {
    return [];
  }
  const values: string[] = [];
  const add = (value: unknown) => {
    if (typeof value === "string" && value.trim()) {
      values.push(value.trim());
    }
  };
  add(call.path);
  add(call.file_path);
  add(call.filePath);
  add(call.target_file);
  add(call.from);
  add(call.to);
  add(call.dest);
  if (Array.isArray(call.paths)) {
    for (const item of call.paths) {
      add(item);
    }
  }
  return Array.from(new Set(values));
}

export function isDocOnlyWrite(
  call: AgentToolCall | null | undefined,
  targets: readonly string[] = [],
): boolean {
  if (!call || !isWriting(call) || keepsEvidence(call)) {
    return false;
  }
  const list =
    targets.length > 0
      ? targets.filter((v) => typeof v === "string" && v.trim())
      : mutationTargets(call).filter((v) => !/^(?:\/|[A-Za-z]:)|(?:^|[\\/])\.\.(?:[\\/]|$)/.test(v));

  if (call.type === "genimage") {
    return list.length === 0 || list.every((p) => PURE_DOC_EXT.test(p.trim()));
  }
  if (!FILE_WRITE_TYPES.has(call.type) || list.length === 0) {
    return false;
  }
  return list.every((p) => PURE_DOC_EXT.test(p.trim()));
}

export interface TargetResolution {
  readonly inside: boolean;
  readonly known: boolean;
}

export type TargetResolver = (
  roots: readonly string[],
  targetPaths: readonly string[],
) => Promise<readonly TargetResolution[]>;

function normalizeWorkspaceRoot(root: string): string {
  const normalized = normalizeFsPath(String(root || ""));
  if (!normalized || !isAbsoluteFsPath(normalized)) {
    return "";
  }
  return normalized === "/" ? normalized : normalized.replace(/\/+$/, "");
}

function resolveMutationCandidate(
  raw: string,
  roots: readonly string[],
): { path: string; relative: boolean; unresolved: boolean } {
  const text = String(raw || "").trim();
  if (!text || /^~((\/|\\)|$)/.test(text)) {
    return { path: "", relative: true, unresolved: true };
  }
  const normalized = normalizeFsPath(text);
  if (isAbsoluteFsPath(normalized)) {
    return { path: normalized, relative: false, unresolved: false };
  }
  const clean = normalized.replace(/^\.\//, "").replace(/^\/+/, "");
  if (!clean || roots.length === 0) {
    return { path: "", relative: true, unresolved: true };
  }
  return {
    path: normalizeFsPath(`${roots[0]}/${clean}`),
    relative: true,
    unresolved: false,
  };
}

/**
 * 判定一次真实写入是否改变了工作区受验证内容：
 * 只有全部目标都经解析器证明位于工作区之外（例如外部 scratch 目录）时才返回 `false`。
 */
export async function workspaceMutationFor(
  call: AgentToolCall | null | undefined,
  mutated: boolean,
  options: { roots?: readonly string[]; resolveTargets?: TargetResolver } = {},
): Promise<boolean> {
  if (!mutated) {
    return false;
  }
  if (!call || typeof call !== "object") {
    return true;
  }
  if (isCommand(call) || keepsEvidence(call) || call.type === "workflow" || call.type === "worker") {
    return true;
  }
  if (!isWriting(call)) {
    return true;
  }
  const rawTargets = mutationTargets(call);
  if (rawTargets.length === 0) {
    return true;
  }
  const cleanRoots = Array.from(
    new Set((options.roots ?? []).map(normalizeWorkspaceRoot).filter(Boolean)),
  );
  if (cleanRoots.length === 0) {
    return true;
  }

  const candidates = rawTargets.map((raw) => ({
    raw,
    ...resolveMutationCandidate(raw, cleanRoots),
  }));
  if (candidates.some((item) => item.unresolved || !item.path)) {
    return true;
  }
  if (
    candidates.some(
      (item) => item.relative && !cleanRoots.some((root) => pathIsAtOrUnder(item.path, root)),
    )
  ) {
    return true;
  }

  const targetPaths = candidates.map((item) => item.path);
  if (typeof options.resolveTargets === "function") {
    try {
      const resolved = await options.resolveTargets(cleanRoots, targetPaths);
      if (!Array.isArray(resolved) || resolved.length !== candidates.length) {
        return true;
      }
      for (const item of resolved) {
        if (!item || item.known !== true || item.inside !== false) {
          return true;
        }
      }
      return false;
    } catch {
      return true;
    }
  }

  for (const item of candidates) {
    if (cleanRoots.some((root) => pathIsAtOrUnder(item.path, root))) {
      return true;
    }
    if (item.relative) {
      return true;
    }
  }
  return false;
}

export function splitCd(command: string): { dir: string | null; command: string } {
  const text = String(command || "").trim();
  const match = text.match(/^cd\s+(?:"([^"]*)"|'([^']*)'|([^&;\n]+?))\s*&&\s*([\s\S]+)$/);
  if (!match) {
    return { dir: null, command: text };
  }
  const dir = (match[1] ?? match[2] ?? match[3] ?? "").trim();
  const rest = (match[4] ?? "").trim();
  return { dir: dir || null, command: rest };
}

function resolveDir(root: string, dir: string): string {
  const cleanRoot = normalizeWorkspaceRoot(root) || normalizeFsPath(root);
  const cleanDir = normalizeFsPath(dir);
  if (!cleanDir || cleanDir === ".") {
    return cleanRoot;
  }
  if (isAbsoluteFsPath(cleanDir)) {
    return cleanDir;
  }
  return normalizeFsPath(`${cleanRoot}/${cleanDir}`);
}

export function classifyCheckCommand(command: string): "test" | "build" | "typecheck" | null {
  const { command: body } = splitCd(command);
  const trimmed = body.trim();
  if (!trimmed) {
    return null;
  }
  if (
    /\b(?:npm|pnpm|yarn|bun)\s+(?:run\s+)?test\b|\bnode\s+--test\b|\bpytest\b|\bcargo\s+test\b|\bgo\s+test\b|\bvitest\b|\bjest\b/i.test(
      trimmed,
    )
  ) {
    return "test";
  }
  if (/\btsc\b[^\n]*--noEmit|\btypecheck\b|\bnode\s+--check\b|\bcargo\s+check\b|\bpyright\b/i.test(trimmed)) {
    return "typecheck";
  }
  if (/\b(?:npm|pnpm|yarn|bun)\s+(?:run\s+)?build\b|\bvite\s+build\b|\bcargo\s+build\b/i.test(trimmed)) {
    return "build";
  }
  return null;
}

function evaluateTestReport(r: ReceiptLike): string | null {
  const text = `${String(r.combined ?? r.content ?? r.stdout ?? "")}\n${String(r.stderr ?? "")}`;
  if (
    (r.testReport && r.testReport.failed > 0) ||
    /\bFAILED\s*\(|\b[1-9]\d*\s+(?:fail|failed|errors?|failures?)\b|(?:^|\n)\s*[#ℹ]?\s*fail\s+[1-9]\d*\b|\b(?:failures|errors|failed)\s*[:=]\s*[1-9]\d*\b/im.test(
      text,
    )
  ) {
    return "TEST_FAILED";
  }
  for (const match of text.matchAll(/\b(\d+)\/(\d+)\s+passed\b/gi)) {
    if (Number(match[1]) < Number(match[2])) {
      return "TEST_FAILED";
    }
  }
  if (r.testReport) {
    const { discovered, passed, failed, skipped = 0, reportComplete } = r.testReport;
    if (
      reportComplete !== true ||
      ![discovered, passed, failed, skipped].every((n) => Number.isSafeInteger(n) && n >= 0) ||
      passed + failed + skipped !== discovered
    ) {
      return "CHECK_UNAVAILABLE";
    }
    return passed > 0 ? null : "EMPTY_SUITE";
  }
  if (r.truncated) {
    return "CHECK_UNAVAILABLE";
  }
  const cargo = Array.from(text.matchAll(/^test result: ok\. (\d+) passed; 0 failed;/gm));
  if (cargo.length > 0) {
    return cargo.some((m) => Number(m[1]) > 0) ? null : "EMPTY_SUITE";
  }
  if (
    /\b(?:0 tests? ran|Ran 0 tests?|no tests? (?:ran|found|collected)|0 passed|0 pass|passed\s*[:=]\s*0|0\/0 passed|Tests run:\s*0|0 examples?|Executed 0 tests?)\b|^\s*[ℹ#]?\s*(?:tests|pass)\s+0\s*$/im.test(
      text,
    )
  ) {
    return "EMPTY_SUITE";
  }
  const py = /\bRan ([1-9]\d*) tests? in [^\n]+\s+OK(?:\s+\(skipped=(\d+)\))?/i.exec(text);
  if (py && Number(py[2] ?? 0) >= Number(py[1])) {
    return "EMPTY_SUITE";
  }
  if (
    py ||
    (/^\s*[ℹ#]?\s*pass\s+[1-9]\d*\s*$/im.test(text) && /^\s*[ℹ#]?\s*fail\s+0\s*$/im.test(text)) ||
    (/^\s*[1-9]\d*\s+pass\b/im.test(text) && /^\s*0\s+fail\b/im.test(text)) ||
    /\b[1-9]\d* passed\b|\bpassed\s*[:=]\s*[1-9]\d*\b|\b[1-9]\d*\/[1-9]\d* passed\b/im.test(text)
  ) {
    return null;
  }
  return "CHECK_UNAVAILABLE";
}

function evaluateBuildReport(r: ReceiptLike, checkType: "build" | "typecheck"): string | null {
  if (r.artifactVerified === false || r.truncated) {
    return "CHECK_UNAVAILABLE";
  }
  const raw = `${String(r.combined ?? r.content ?? r.stdout ?? "")}\n${String(r.stderr ?? "")}`;
  const body = raw.replace(/^\s*\[exit\s+0\]\s*/i, "").trim();
  if (/\[false-success\]/i.test(raw)) {
    return "CHECK_UNAVAILABLE";
  }
  if (
    /(?:^|:\s*)(?:error(?:\[E\d+\]|\s+TS\d+)|(?:Syntax|Indentation)Error):|\b[1-9]\d*\s+errors?\b|\bFound\s+[1-9]\d*\s+errors?\b/im.test(
      body,
    )
  ) {
    return "BUILD_FAILED";
  }
  if (r.artifactVerified === true || checkType === "typecheck") {
    return null;
  }
  if (!body) {
    return "CHECK_UNAVAILABLE";
  }
  if (
    /\b(?:built in|modules transformed|compiled successfully|successfully compiled|finished|build succeeded|build complete|build successful|bundled|emitted|0 errors?)\b|\bDone in\s+\d/i.test(
      body,
    )
  ) {
    return null;
  }
  return "CHECK_UNAVAILABLE";
}

function extractPassedCount(r: ReceiptLike): number {
  if (r.testReport) {
    return r.testReport.passed;
  }
  const text = `${String(r.combined ?? r.content ?? r.stdout ?? "")}\n${String(r.stderr ?? "")}`;
  const match =
    /^\s*[ℹ#]?\s*pass\s+(\d+)\s*$/im.exec(text) ??
    /\b(\d+)\s+pass(?:ed)?\b/i.exec(text) ??
    /\bpassed\s*[:=]\s*(\d+)/i.exec(text);
  if (match) {
    return Number(match[1]);
  }
  const py = /\bRan (\d+) tests? in [^\n]+\s+OK(?:\s+\(skipped=(\d+)\))?/i.exec(text);
  return py ? Number(py[1]) - Number(py[2] ?? 0) : 0;
}

/**
 * 解析执行器回执为结构化验证证据；区分启动等待（`CHECK_UNAVAILABLE`）、明确失败与有效通过。
 */
export function inspectReceipt(
  call: AgentToolCall,
  receipt: ReceiptLike | null | undefined,
  root: string,
): CheckInspection | null {
  if (receipt?.failure?.attempted === false || receipt?.attempted === false) {
    return null;
  }
  // 与门禁/执行使用同一命令提取：终端写读 data/input/text，不读诱饵 command。
  const command = String(commandForCall(call) ?? "").trim();
  const checkType = isCommand(call) ? classifyCheckCommand(command) : null;
  if (!checkType) {
    return null;
  }

  const kind: "test" | "build" = checkType === "typecheck" ? "build" : checkType;
  // 终端写 handler 不读取 cwd；模型塞进来的 cwd 只是诱饵，不能把证据键挪到别的目录。
  const effectiveCwd = isTerminalWriteCall(call) ? undefined : call.cwd;
  const base = effectiveCwd && effectiveCwd !== "." ? resolveDir(root, effectiveCwd) : normalizeWorkspaceRoot(root) || root;
  const { dir, command: body } = splitCd(command);
  const key = JSON.stringify([dir ? resolveDir(base, dir) : base, body]);
  const code = receipt?.exitCode ?? receipt?.code;
  const starting = isTermtaskStarting(receipt) || receipt?.starting === true;

  let reason: string | null = null;
  if (!receipt || receipt.cancelled || receipt.timedOut || receipt.running || starting || receipt.completed === false) {
    reason = "CHECK_UNAVAILABLE";
  } else if (receipt.failure || receipt.ok === false || (Number.isInteger(code) && code !== 0)) {
    reason = kind === "test" ? "TEST_FAILED" : "BUILD_FAILED";
  } else if (checkType === "test") {
    reason = evaluateTestReport(receipt);
  } else {
    reason = evaluateBuildReport(receipt, checkType);
  }

  if (!reason && (code !== 0 || /[;&|<>`$\n]/.test(body))) {
    reason = "CHECK_UNAVAILABLE";
  }

  const passed = kind === "test" && !reason && !receipt?.truncated ? extractPassedCount(receipt!) : 0;
  return {
    key,
    kind,
    reason,
    ...(passed > 0 ? { passed } : {}),
  };
}

interface StoredEvidence {
  readonly rev: number;
  readonly goalRev: number;
  readonly order: number;
  readonly stepId: string;
  readonly kind: "test" | "build" | "preview" | "artifact" | null;
  readonly passed: number;
  readonly reason: string | null;
  readonly files?: readonly ArtifactProbeFile[];
}

export interface EvidenceLedgerOptions {
  readonly requiredChecks?: readonly string[];
  readonly baselineRev?: number;
}

export interface EvidenceLedger {
  rev(): number;
  goalRev(): number;
  blockedReason(): string | null;
  isStartPending(): boolean;
  externalMutations(): readonly string[];
  changed(): void;
  pendingStart(): void;
  clearPendingStart(): void;
  block(reason: string): void;
  clearBlock(): void;
  recordExternalMutation(paths: readonly string[]): void;
  start(): LedgerTicket;
  record(
    ticket: LedgerTicket,
    check: CheckInspection | null,
    workspaceMutated: boolean,
    recheckRequired?: boolean,
    meta?: { docOnly?: boolean },
  ): void;
  replaceArtifact(ticket: LedgerTicket | null, reply: ArtifactProbeReply | null): void;
  addRequiredCheck(dir: string, command: string): void;
  verdict(): VerdictResult;
  evaluateCompletionGate(): CompletionGateResult;
}

/**
 * 创建纯 TS 验收账本实例。
 */
export function createEvidenceLedger(
  root: string,
  options: EvidenceLedgerOptions = {},
): EvidenceLedger {
  let rev = Number.isSafeInteger(options.baselineRev) ? Math.max(0, options.baselineRev!) : 0;
  let goalRev = 0;
  let serial = 0;
  let verifyRequired = false;
  let startPending = false;
  let blocked: string | null = null;
  let pageIssue: string | null = null;

  const required = new Map<string, number>();
  for (const cmd of options.requiredChecks ?? []) {
    const { dir, command } = splitCd(cmd);
    const resolvedDir = dir ? resolveDir(root, dir) : normalizeWorkspaceRoot(root) || root;
    required.set(JSON.stringify([resolvedDir, command]), goalRev);
  }

  const results = new Map<string, StoredEvidence>();
  const externalPaths: string[] = [];
  const artifactKey = JSON.stringify([normalizeWorkspaceRoot(root) || root, "artifact:workspace"]);

  function changed(): void {
    rev += 1;
    verifyRequired = true;
  }

  function pendingStart(): void {
    startPending = true;
  }

  function clearPendingStart(): void {
    startPending = false;
  }

  /**
   * 阻塞态首因锁定且幂等：一旦锁定（例如 `RESULT_UNKNOWN`），后续错误不得覆盖它。
   */
  function block(reason: string): void {
    if (!reason || blocked) {
      return;
    }
    blocked = reason;
  }

  function clearBlock(): void {
    blocked = null;
  }

  function recordExternalMutation(paths: readonly string[]): void {
    for (const p of paths) {
      if (p && !externalPaths.includes(p)) {
        externalPaths.push(p);
      }
    }
  }

  function start(): LedgerTicket {
    const order = ++serial;
    return {
      rev,
      goalRev,
      order,
      stepId: String(order),
    };
  }

  function record(
    ticket: LedgerTicket,
    check: CheckInspection | null,
    workspaceMutated: boolean,
    recheckRequired = false,
    meta: { docOnly?: boolean } = {},
  ): void {
    if (workspaceMutated) {
      rev += 1;
      if (!meta.docOnly) {
        verifyRequired = true;
      }
    }
    if (recheckRequired) {
      verifyRequired = true;
      if (check?.key) {
        required.set(check.key, Math.max(required.get(check.key) ?? 0, goalRev));
      }
    }
    if (!check) {
      return;
    }
    if (!check.key) {
      pageIssue = check.reason;
      return;
    }
    const previous = results.get(check.key);
    if (previous && previous.order > ticket.order) {
      return;
    }
    results.set(check.key, {
      rev: ticket.rev,
      goalRev: ticket.goalRev,
      order: ticket.order,
      stepId: ticket.stepId,
      kind: check.kind ?? null,
      passed: check.passed ?? 0,
      reason: check.reason ?? null,
    });
  }

  function replaceArtifact(ticket: LedgerTicket | null, reply: ArtifactProbeReply | null): void {
    results.delete(artifactKey);
    if (!ticket || ticket.rev !== rev || ticket.goalRev !== goalRev || !reply) {
      return;
    }
    const files = reply.files;
    const valid =
      reply.status === "verified" &&
      Array.isArray(files) &&
      files.length > 0 &&
      files.every(
        (f) =>
          typeof f?.path === "string" &&
          f.path.length > 0 &&
          /^[a-f0-9]{64}$/.test(f.sha256) &&
          Number.isSafeInteger(f.bytes) &&
          f.bytes > 0,
      );
    if (!valid && reply.status !== "invalid") {
      return;
    }
    results.set(artifactKey, {
      rev: ticket.rev,
      goalRev: ticket.goalRev,
      order: ticket.order,
      stepId: ticket.stepId,
      kind: "artifact",
      passed: valid ? files!.length : 0,
      reason: valid ? null : "ARTIFACT_MISMATCH",
      files: valid ? files : [],
    });
  }

  function addRequiredCheck(dir: string, command: string): void {
    const parsed = splitCd(command);
    const body = parsed.command.trim();
    if (!body) {
      return;
    }
    const base = resolveDir(root, dir);
    const resolvedDir = parsed.dir ? resolveDir(base, parsed.dir) : base;
    required.set(JSON.stringify([resolvedDir, body]), goalRev);
  }

  function missingRequiredKeys(): string[] {
    const missing: string[] = [];
    for (const [reqKey, reqGoal] of required.entries()) {
      const hit = results.get(reqKey);
      if (!hit || hit.rev !== rev || hit.goalRev < reqGoal || hit.reason !== null) {
        missing.push(reqKey);
      }
    }
    return missing;
  }

  function verdict(): VerdictResult {
    const all = Array.from(results.values());
    const current = all.filter((v) => v.rev === rev);
    const failed = current.find(
      (v) => v.reason === "TEST_FAILED" || v.reason === "BUILD_FAILED",
    );
    if (failed) {
      return {
        verification: "failed",
        reason: failed.reason,
        changeRev: rev,
        goalRev,
      };
    }

    if (pageIssue) {
      return { verification: "unverified", reason: pageIssue, changeRev: rev, goalRev };
    }

    const unknown = current.find((v) => v.reason !== null);
    if (unknown) {
      return { verification: "unverified", reason: unknown.reason, changeRev: rev, goalRev };
    }

    if (startPending) {
      return { verification: "unverified", reason: "CHECK_UNAVAILABLE", changeRev: rev, goalRev };
    }

    const missing = missingRequiredKeys();
    const hasCodeVerification = current.some(
      (v) => v.reason === null && (v.kind === "test" || v.kind === "build" || v.kind === "preview"),
    );
    const hasArtifactVerification = current.some(
      (v) => v.reason === null && v.kind === "artifact",
    );

    const stale =
      missing.some((k) => results.has(k)) ||
      (current.length === 0 && all.length > 0);

    // 若工作区发生源码改动（verifyRequired === true），仅凭 artifact 证据不能顶替测试/构建证据。
    if (missing.length > 0 || (verifyRequired && rev > 0 && !hasCodeVerification)) {
      return {
        verification: stale ? "stale" : "unverified",
        reason: stale ? "CHECK_STALE" : "CHECK_MISSING",
        changeRev: rev,
        goalRev,
      };
    }

    if (rev > 0 && !hasCodeVerification && !hasArtifactVerification) {
      return {
        verification: stale ? "stale" : "unverified",
        reason: stale ? "CHECK_STALE" : "CHECK_MISSING",
        changeRev: rev,
        goalRev,
      };
    }

    return {
      verification: current.length > 0 ? "verified" : "not_required",
      reason: null,
      changeRev: rev,
      goalRev,
    };
  }

  function evaluateCompletionGate(): CompletionGateResult {
    const missingChecks = missingRequiredKeys();
    if (blocked) {
      const status = blocked === "RESULT_UNKNOWN" ? "RESULT_UNKNOWN" : "CHECK_UNAVAILABLE";
      return {
        allow: false,
        status,
        verification: "unverified",
        missingChecks,
        blockedReason: blocked,
        startPending,
        changeRev: rev,
        goalRev,
      };
    }

    const v = verdict();
    if (v.reason) {
      const status = (
        [
          "CHECK_MISSING",
          "CHECK_UNAVAILABLE",
          "CHECK_STALE",
          "RESULT_UNKNOWN",
          "TEST_FAILED",
          "BUILD_FAILED",
          "ARTIFACT_MISMATCH",
          "EMPTY_SUITE",
        ].includes(v.reason)
          ? v.reason
          : "CHECK_UNAVAILABLE"
      ) as CompletionGateResult["status"];
      return {
        allow: false,
        status,
        verification: v.verification,
        missingChecks,
        blockedReason: null,
        startPending,
        changeRev: rev,
        goalRev,
      };
    }

    return {
      allow: true,
      status: "pass",
      verification: v.verification,
      missingChecks: [],
      blockedReason: null,
      startPending,
      changeRev: rev,
      goalRev,
    };
  }

  return {
    rev: () => rev,
    goalRev: () => goalRev,
    blockedReason: () => blocked,
    isStartPending: () => startPending,
    externalMutations: () => [...externalPaths],
    changed,
    pendingStart,
    clearPendingStart,
    block,
    clearBlock,
    recordExternalMutation,
    start,
    record,
    replaceArtifact,
    addRequiredCheck,
    verdict,
    evaluateCompletionGate,
  };
}
