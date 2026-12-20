/**
 * list_dir 目录项：参数校验与有界递归遍历的纯逻辑。
 *
 * 目录原件：path 必填，depth 可选整数（缺省 1；0 表示安全上限 10），about 可选说明。
 * 语义与约束：
 * - 结果首行给出解析后的绝对路径，每条目录项也带绝对路径，便于区分同名子项；
 * - depth N 表示最多列出 N 层（深度 0 映射到安全上限 10），第 11 层不读取；
 * - 忽略项照常列出但不展开；子目录读取/解析失败显式报错，绝不伪装成空目录；
 * - 输出受条目数、单行长度与总字符数约束，触顶时回执 truncated；
 * - realpath 用于软链提示和去重，不作授权；只把宿主根与剩余预算交给按句柄校验、枚举的原生接口。
 *   旧文件树 readDir 既不限量也不限于当前工作区，不能用来兜底。
 *
 * 依赖边界：仅纯 TS，无 React、无 Node fs、无 IPC。
 */

import {
  extractFirstActionableError,
  makeCancelledReceipt,
  summarizeToolArgs,
  type ToolReceipt,
} from "./receipts";

export const LIST_DIR_DEFAULT_DEPTH = 1;
export const LIST_DIR_MAX_DEPTH = 10;
export const LIST_DIR_MAX_ENTRIES = 500;
export const LIST_DIR_MAX_LINE_CHARS = 2048;
export const LIST_DIR_MAX_OUTPUT_CHARS = 64_000;

const TRUNCATION_NOTE =
  "[truncated] 已达到上限或存在未展开项（最多 500 条、单行 2048 字符、总输出 64000 字符），后续内容未列出。";

export interface ListDirEntry {
  readonly name: string;
  readonly is_dir: boolean;
  readonly ignored: boolean;
  readonly outside_workspace: boolean;
}

// The dispatcher binds the live workspace. Traversal can only select paths and
// spend its remaining entry budget, never supply an authorization root.
type ReadWorkspaceDir = (args: {
  path: string;
  limit: number;
}) => Promise<{ readonly entries: readonly ListDirEntry[]; readonly truncated: boolean }>;

export type ListDirParseErrorCode = "INVALID_TOOL_ARGUMENTS" | "UNSUPPORTED_TOOL_ARGUMENT";

export type ListDirParseResult =
  | {
      readonly ok: true;
      readonly path: string;
      readonly maxDepth: number;
      readonly about?: string;
    }
  | {
      readonly ok: false;
      readonly code: ListDirParseErrorCode;
      readonly message: string;
    };

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function hasOwn(record: Record<string, unknown>, key: string): boolean {
  return Object.prototype.hasOwnProperty.call(record, key);
}

function parseFail(code: ListDirParseErrorCode, message: string): ListDirParseResult {
  return { ok: false, code, message };
}

/**
 * 解析并校验一次 list_dir 调用。
 * 只接受 type/path/depth/about；非法 depth 或额外字段在读取目录之前 fail-closed。
 */
export function parseListDirArgs(raw: unknown): ListDirParseResult {
  if (!isRecord(raw)) {
    return parseFail("INVALID_TOOL_ARGUMENTS", "list_dir 调用参数必须是对象；未读取目录。");
  }
  const extras = Object.keys(raw)
    .filter((key) => key !== "type" && key !== "path" && key !== "depth" && key !== "about")
    .sort();
  if (extras.length > 0) {
    return parseFail(
      "UNSUPPORTED_TOOL_ARGUMENT",
      `list_dir 只接受 path/depth/about 参数，收到多余参数：${extras.join(", ")}；未读取目录。`,
    );
  }
  if (typeof raw.path !== "string" || raw.path.trim().length === 0) {
    return parseFail("INVALID_TOOL_ARGUMENTS", "list_dir 需要非空的字符串 path 参数；未读取目录。");
  }
  if (hasOwn(raw, "about") && typeof raw.about !== "string") {
    return parseFail("INVALID_TOOL_ARGUMENTS", "list_dir 的 about 必须是字符串；未读取目录。");
  }
  let requestedDepth = LIST_DIR_DEFAULT_DEPTH;
  if (hasOwn(raw, "depth") && raw.depth !== undefined) {
    const depth = raw.depth;
    if (
      typeof depth !== "number" ||
      !Number.isFinite(depth) ||
      !Number.isInteger(depth) ||
      depth < 0 ||
      depth > LIST_DIR_MAX_DEPTH
    ) {
      return parseFail(
        "INVALID_TOOL_ARGUMENTS",
        `list_dir 的 depth 必须是 0 到 ${LIST_DIR_MAX_DEPTH} 的整数（缺省 1），收到非法值；未读取目录。`,
      );
    }
    requestedDepth = depth;
  }
  const maxDepth = requestedDepth === 0 ? LIST_DIR_MAX_DEPTH : requestedDepth;
  return {
    ok: true,
    path: raw.path.trim(),
    maxDepth,
    ...(typeof raw.about === "string" ? { about: raw.about } : {}),
  };
}

export interface RunListDirInput {
  readonly workspaceRoot: string | null | undefined;
  readonly targetPath: string;
  /** 有效递归层数，1..LIST_DIR_MAX_DEPTH。 */
  readonly maxDepth: number;
  readonly readWorkspaceDir?: ReadWorkspaceDir;
  readonly realpath?: (args: { path: string }) => Promise<string>;
  readonly signal?: AbortSignal;
}

export interface RunListDirResult {
  readonly ok: boolean;
  readonly status: "executed" | "failed" | "cancelled";
  readonly attempted: boolean;
  readonly code?: string;
  readonly message?: string;
  readonly content: string;
  readonly truncated: boolean;
  readonly raw?: unknown;
}

function formatError(error: unknown): string {
  if (error instanceof Error) {
    return error.message;
  }
  if (error && typeof error === "object" && "message" in error) {
    return String((error as { message: unknown }).message);
  }
  return String(error);
}

function normalizeAbsolutePath(value: string): string {
  const trimmed = value.trim();
  if (!trimmed) return "";
  const stripped = trimmed.replace(/\/+$/, "");
  return stripped || "/";
}

function isWithinRoot(root: string, candidate: string): boolean {
  if (candidate === root) return true;
  if (root === "/") return candidate.startsWith("/");
  return candidate.startsWith(`${root}/`);
}

function joinAbsolute(parent: string, name: string): string {
  return parent === "/" ? `/${name}` : `${parent}/${name}`;
}

function compareEntries(left: ListDirEntry, right: ListDirEntry): number {
  if (left.ignored !== right.ignored) return left.ignored ? 1 : -1;
  if (left.is_dir !== right.is_dir) return left.is_dir ? -1 : 1;
  const lowerLeft = left.name.toLowerCase();
  const lowerRight = right.name.toLowerCase();
  if (lowerLeft !== lowerRight) return lowerLeft < lowerRight ? -1 : 1;
  if (left.name !== right.name) return left.name < right.name ? -1 : 1;
  return 0;
}

class BoundedOutput {
  private readonly lines: string[] = [];
  private used = 0;
  private entries = 0;
  private truncatedFlag = false;

  get truncated(): boolean {
    return this.truncatedFlag;
  }

  get entryCount(): number {
    return this.entries;
  }

  markTruncated(): void {
    this.truncatedFlag = true;
  }

  private appendLine(rawLine: string): boolean {
    const line =
      rawLine.length > LIST_DIR_MAX_LINE_CHARS
        ? `${rawLine.slice(0, LIST_DIR_MAX_LINE_CHARS - 1)}…`
        : rawLine;
    if (line.length < rawLine.length) this.truncatedFlag = true;
    const separator = this.lines.length > 0 ? 1 : 0;
    const budget = LIST_DIR_MAX_OUTPUT_CHARS - TRUNCATION_NOTE.length - 1;
    if (this.used + separator + line.length > budget) {
      this.truncatedFlag = true;
      return false;
    }
    this.lines.push(line);
    this.used += separator + line.length;
    return true;
  }

  addInfo(rawLine: string): boolean {
    return this.appendLine(rawLine);
  }

  addEntry(rawLine: string): boolean {
    if (this.entries >= LIST_DIR_MAX_ENTRIES) {
      this.truncatedFlag = true;
      return false;
    }
    this.entries += 1;
    return this.appendLine(rawLine);
  }

  finish(): string {
    if (this.truncatedFlag) {
      const separator = this.lines.length > 0 ? 1 : 0;
      if (this.used + separator + TRUNCATION_NOTE.length <= LIST_DIR_MAX_OUTPUT_CHARS) {
        this.lines.push(TRUNCATION_NOTE);
        this.used += separator + TRUNCATION_NOTE.length;
      }
    }
    return this.lines.join("\n");
  }
}

/**
 * 真实遍历一个目录：入口先校验工作区与目标路径的 realpath 边界，
 * 再按深度、条目数与输出体积有界展开。任何失败/取消都保留已得内容并显式标注。
 */
export async function runListDir(input: RunListDirInput): Promise<RunListDirResult> {
  const signal = input.signal;
  const aborted = (): boolean => Boolean(signal?.aborted);

  const cancelled = (attempted: boolean, content: string): RunListDirResult => ({
    ok: false,
    status: "cancelled",
    attempted,
    code: "CANCELLED",
    message: "Operation cancelled",
    content,
    truncated: false,
  });

  const failed = (
    code: string,
    message: string,
    attempted: boolean,
    content?: string,
    truncated = false,
  ): RunListDirResult => ({
    ok: false,
    status: "failed",
    attempted,
    code,
    message,
    content: content ?? message,
    truncated,
  });

  if (aborted()) {
    return cancelled(false, "[CANCELLED] 操作已取消；未读取目录。");
  }

  const rootInput = String(input.workspaceRoot ?? "").trim();
  if (!rootInput) {
    return failed("NO_WORKSPACE", "未打开工作区；未读取目录。", false);
  }
  const readWorkspaceDir = input.readWorkspaceDir;
  if (typeof readWorkspaceDir !== "function") {
    return failed(
      "WORKSPACE_DIRECTORY_UNAVAILABLE",
      "当前宿主缺少工作区受限目录枚举能力；未读取目录。",
      false,
    );
  }
  if (typeof input.realpath !== "function") {
    return failed(
      "DIRECTORY_REALPATH_UNAVAILABLE",
      "当前宿主缺少目录 realpath 能力，无法验证工作区边界；未读取目录。",
      false,
    );
  }

  const callRealpath = async (
    path: string,
  ): Promise<{ ok: true; path: string } | { ok: false; error: string; aborted: boolean }> => {
    try {
      const resolved = await input.realpath!({ path });
      if (aborted()) return { ok: false, error: "Operation cancelled", aborted: true };
      const normalized = normalizeAbsolutePath(String(resolved ?? ""));
      if (!normalized) return { ok: false, error: "empty realpath result", aborted: false };
      return { ok: true, path: normalized };
    } catch (error) {
      return { ok: false, error: formatError(error), aborted: aborted() };
    }
  };

  const rootReal = await callRealpath(rootInput);
  if (!rootReal.ok) {
    if (rootReal.aborted) return cancelled(false, "[CANCELLED] 操作已取消；未读取目录。");
    return failed(
      "DIRECTORY_REALPATH_FAILED",
      `无法解析工作区真实路径（未读取目录）：${rootReal.error}`,
      false,
    );
  }

  const targetReal = await callRealpath(input.targetPath);
  if (!targetReal.ok) {
    if (targetReal.aborted) return cancelled(false, "[CANCELLED] 操作已取消；未读取目录。");
    return failed(
      "DIRECTORY_REALPATH_FAILED",
      `无法解析目标目录真实路径（未读取目录）：${targetReal.error}`,
      false,
    );
  }
  if (!isWithinRoot(rootReal.path, targetReal.path)) {
    return failed(
      "PATH_OUTSIDE_WORKSPACE",
      `目标目录 ${input.targetPath} 在工作区之外；未读取目录。`,
      false,
    );
  }

  const output = new BoundedOutput();
  output.addInfo(`Resolved path: ${targetReal.path}`);
  const visited = new Set<string>([targetReal.path]);
  const state: { stop: boolean; failure: { code: string; message: string } | null } = {
    stop: false,
    failure: null,
  };
  const maxDepth = Math.min(Math.max(1, Math.trunc(input.maxDepth)), LIST_DIR_MAX_DEPTH);

  const walk = async (displayDir: string, canonicalDir: string, readLevel: number): Promise<void> => {
    if (state.stop) return;
    if (aborted()) {
      state.stop = true;
      return;
    }
    const limit = LIST_DIR_MAX_ENTRIES - output.entryCount;
    if (limit <= 0) {
      output.markTruncated();
      state.stop = true;
      return;
    }
    let entries: readonly ListDirEntry[];
    let nativeTruncated: boolean;
    try {
      const batch = await readWorkspaceDir({ path: canonicalDir, limit });
      if (
        !Array.isArray(batch?.entries) || batch.entries.length > limit ||
        typeof batch.truncated !== "boolean" || (batch.truncated && batch.entries.length === 0)
      ) {
        throw new Error("无效的工作区受限目录回执");
      }
      entries = batch.entries;
      nativeTruncated = batch.truncated;
      if (nativeTruncated) output.markTruncated();
    } catch (error) {
      if (aborted()) {
        state.stop = true;
        return;
      }
      const errMessage = formatError(error);
      output.addInfo(`[error] ${displayDir}: ${errMessage}`);
      state.failure = {
        code: "DIRECTORY_READ_FAILED",
        message:
          readLevel === 1
            ? `读取目录 ${displayDir} 失败：${errMessage}`
            : `读取子目录 ${displayDir} 失败：${errMessage}`,
      };
      // A failed native batch may already have consumed its entire allowance.
      // Keep earlier lines, but never reuse an unknown remainder on a sibling.
      state.stop = true;
      return;
    }
    if (aborted()) {
      state.stop = true;
      return;
    }
    const sorted = [...entries].sort(compareEntries);
    if (sorted.length === 0) {
      if (readLevel === 1) {
        output.addInfo("(empty directory)");
      } else {
        output.addInfo(`[dir] ${displayDir}/ (empty directory)`);
      }
      return;
    }

    const childDirs: string[] = [];
    for (const entry of sorted) {
      if (state.stop || aborted()) {
        state.stop = true;
        return;
      }
      const entryDisplay = joinAbsolute(displayDir, entry.name);
      const suffix = entry.ignored ? " (ignored)" : "";
      const line = entry.outside_workspace
        ? `[skipped] ${entryDisplay} (outside workspace)${suffix}`
        : entry.is_dir
          ? `[dir] ${entryDisplay}/${suffix}`
          : `[file] ${entryDisplay}${suffix}`;
      if (!output.addEntry(line)) {
        state.stop = true;
        return;
      }
      if (entry.outside_workspace) {
        output.markTruncated();
      } else if (entry.is_dir && !entry.ignored && readLevel < maxDepth) {
        childDirs.push(entryDisplay);
      }
    }
    if (nativeTruncated || output.entryCount >= LIST_DIR_MAX_ENTRIES) {
      output.markTruncated();
      state.stop = true;
      return;
    }

    for (const childDisplay of childDirs) {
      if (state.stop || aborted()) {
        state.stop = true;
        return;
      }
      const childReal = await callRealpath(childDisplay);
      if (!childReal.ok) {
        if (childReal.aborted) {
          state.stop = true;
          return;
        }
        output.addInfo(`[error] ${childDisplay}: ${childReal.error}`);
        if (!state.failure) {
          state.failure = {
            code: "DIRECTORY_REALPATH_FAILED",
            message: `解析子目录 ${childDisplay} 真实路径失败：${childReal.error}`,
          };
        }
        continue;
      }
      if (!isWithinRoot(rootReal.path, childReal.path)) {
        output.addInfo(`[skipped] ${childDisplay}/ (outside workspace)`);
        output.markTruncated();
        continue;
      }
      if (visited.has(childReal.path)) {
        output.addInfo(`[skipped] ${childDisplay}/ (already visited)`);
        output.markTruncated();
        continue;
      }
      visited.add(childReal.path);
      await walk(childDisplay, childReal.path, readLevel + 1);
    }
  };

  await walk(targetReal.path, targetReal.path, 1);

  const raw = {
    resolvedPath: targetReal.path,
    entryCount: output.entryCount,
    truncated: output.truncated,
  };

  if (aborted()) {
    output.addInfo("[CANCELLED] 操作已取消，后续目录未读取。");
    return {
      ok: false,
      status: "cancelled",
      attempted: true,
      code: "CANCELLED",
      message: "Operation cancelled",
      content: output.finish(),
      truncated: output.truncated,
      raw,
    };
  }

  if (state.failure) {
    return {
      ok: false,
      status: "failed",
      attempted: true,
      code: state.failure.code,
      message: state.failure.message,
      content: output.finish(),
      truncated: output.truncated,
      raw,
    };
  }

  return {
    ok: true,
    status: "executed",
    attempted: true,
    content: output.finish(),
    truncated: output.truncated,
    raw,
  };
}

export interface ListDirToolCallInput {
  readonly operationId: string;
  readonly toolName: string;
  readonly call: unknown;
  readonly raw: unknown;
  readonly workspaceRoot: string | null | undefined;
  readonly resolvePath: (rawPath: string) => string | null;
  readonly readWorkspaceDir?: ReadWorkspaceDir;
  readonly realpath?: (args: { path: string }) => Promise<string>;
  readonly signal?: AbortSignal;
}

/** 分发器入口：解析参数、解析路径、真实遍历并组装 ToolReceipt（失败/取消保留部分内容）。 */
export async function executeListDirToolCall(input: ListDirToolCallInput): Promise<ToolReceipt> {
  const argsSummary = summarizeToolArgs(input.call);
  const fail = (
    code: string,
    message: string,
    attempted: boolean,
    extra?: { content?: string; truncated?: boolean; raw?: unknown },
  ): ToolReceipt => ({
    operationId: input.operationId,
    toolName: input.toolName,
    status: "failed",
    attempted,
    ok: false,
    mutated: false,
    argsSummary,
    exitCode: null,
    firstError: extractFirstActionableError(message),
    content: extra?.content ?? message,
    ...(extra?.truncated ? { truncated: true } : {}),
    failure: { attempted, code, message },
    raw: extra?.raw,
  });

  if (input.signal?.aborted) {
    return makeCancelledReceipt(
      input.operationId,
      input.toolName,
      input.call,
      false,
      "aborted before dispatch",
    );
  }
  const parsed = parseListDirArgs(input.raw);
  if (!parsed.ok) {
    return fail(parsed.code, parsed.message, false);
  }
  const resolved = input.resolvePath(parsed.path);
  if (!resolved) {
    return fail("NO_WORKSPACE", "未打开工作区；未读取目录。", false);
  }
  const result = await runListDir({
    workspaceRoot: input.workspaceRoot,
    targetPath: resolved,
    maxDepth: parsed.maxDepth,
    readWorkspaceDir: input.readWorkspaceDir,
    realpath: input.realpath,
    signal: input.signal,
  });
  if (result.status === "cancelled") {
    return makeCancelledReceipt(
      input.operationId,
      input.toolName,
      input.call,
      result.attempted,
      result.content,
    );
  }
  if (result.ok) {
    return {
      operationId: input.operationId,
      toolName: input.toolName,
      status: "executed",
      attempted: true,
      ok: true,
      mutated: false,
      argsSummary,
      exitCode: null,
      firstError: null,
      content: result.content,
      ...(result.truncated ? { truncated: true } : {}),
      raw: result.raw,
    };
  }
  return fail(result.code ?? "DIRECTORY_READ_FAILED", result.message ?? "读取目录失败", result.attempted, {
    content: result.content,
    truncated: result.truncated,
    raw: result.raw,
  });
}
