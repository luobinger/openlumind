import type { ExtraHandlerHelpers } from "./desktopToolExtraHandlers";
import { isWorkspaceReadTool, TEXT_READ_TOOL_TYPES } from "./toolClassification";
import { makeCancelledReceipt, makeDeniedReceipt, makeInvalidArgumentsReceipt, type ToolReceipt } from "./receipts";

// read_text_file 最多读取 5 MiB UTF-8，哪怕全是 LF 也不会有更多行。这里不放宽 IPC 限制。
export const MAX_READ_OFFSET = 5 * 1024 * 1024;
export const WHOLE_FILE_LINES = 2500;
export const DEFAULT_PAGE_LINES = 1800;
const LARGE_PAGE_CHARS = 55_000;

interface ReadRange {
  readonly offset: number;
  readonly limit?: number;
}

type RangeResult =
  | { ok: true; range: ReadRange }
  | { ok: false; code: "INVALID_TOOL_ARGUMENTS" | "UNSUPPORTED_TOOL_ARGUMENT"; message: string };

// 能力门禁与直接分发（包括子代理）共用。不能把 null、字符串或非法数字当成省略参数而整读。
export function parseReadRange(raw: Record<string, unknown>): RangeResult {
  if (Object.hasOwn(raw, "pages")) {
    return { ok: false, code: "UNSUPPORTED_TOOL_ARGUMENT", message: "read_file 只支持文本行范围，未接通文档 pages 精确选页。未执行。" };
  }
  const range: { offset: number; limit?: number } = { offset: 1 };
  for (const key of ["offset", "limit"] as const) {
    if (!Object.hasOwn(raw, key)) continue;
    const value = raw[key];
    const max = key === "offset" ? MAX_READ_OFFSET : WHOLE_FILE_LINES;
    if (typeof value !== "number" || !Number.isSafeInteger(value) || value < 1 || value > max) {
      return { ok: false, code: "INVALID_TOOL_ARGUMENTS", message: `read_file 的 ${key} 必须是 1 到 ${max} 的整数。未执行。` };
    }
    range[key] = value;
  }
  return { ok: true, range };
}

export interface ReadPage {
  readonly startLine: number;
  readonly endLine: number;
  readonly totalLines: number;
  readonly complete: boolean;
  readonly truncated: boolean;
  readonly nextOffset: number | null;
}

// 原文按 LF 的结束位置切片，保留 CRLF、空白与末尾换行；不 split 出几百万个空串或虚构末行。
function sliceReadFile(text: string, { offset, limit }: ReadRange) {
  let totalLines = 0;
  let start = 0;
  for (let pos = 0; pos < text.length;) {
    totalLines++;
    if (totalLines === offset) start = pos;
    const lf = text.indexOf("\n", pos);
    if (lf === -1) break;
    pos = lf + 1;
  }
  if (offset > Math.max(1, totalLines)) {
    // 通过既有协议翻译器把读后越界标为错误，而不是一页可用于编辑的文本。
    return { ok: false as const, totalLines, message: `[ERROR] read_file 的 offset=${offset} 已超过文件末尾（共 ${totalLines} 行），没有更多内容。` };
  }

  const large = totalLines > WHOLE_FILE_LINES;
  const count = limit ?? (large ? DEFAULT_PAGE_LINES : WHOLE_FILE_LINES);
  let end = start;
  let endLine = offset - 1;
  while (end < text.length && endLine < offset - 1 + count) {
    const lf = text.indexOf("\n", end);
    const next = lf === -1 ? text.length : lf + 1;
    // 沿用旧大页字符预算，但不切断一行，否则用下一行续读会永远漏掉半行。
    if (large && end > start && next - start > LARGE_PAGE_CHARS) break;
    end = next;
    endLine++;
  }
  const truncated = endLine < totalLines;
  const page: ReadPage = {
    startLine: totalLines ? offset : 0, endLine, totalLines,
    complete: offset === 1 && !truncated, truncated, nextOffset: truncated ? endLine + 1 : null,
  };
  return { ok: true as const, content: text.slice(start, end), page };
}

export async function handleReadFile(
  files: { readTextFile(args: { path: string }): Promise<string> },
  rawPath: string | undefined,
  signal: AbortSignal,
  h: Pick<ExtraHandlerHelpers, "operationId" | "toolName" | "call" | "raw" | "resolvePath" | "ok" | "fail">,
): Promise<ToolReceipt> {
  if (!rawPath) {
    return makeInvalidArgumentsReceipt(h.operationId, h.toolName, h.call, "missing required argument: path");
  }
  const path = h.resolvePath(rawPath);
  if (!path) {
    return h.fail("NO_WORKSPACE", "未打开工作区且路径为相对路径，无法解析文件路径。", { attempted: false });
  }
  const parsed = parseReadRange(h.raw);
  if (!parsed.ok) {
    return parsed.code === "UNSUPPORTED_TOOL_ARGUMENT"
      ? makeDeniedReceipt(h.operationId, h.toolName, h.call, parsed.code, parsed.message)
      : makeInvalidArgumentsReceipt(h.operationId, h.toolName, h.call, parsed.message);
  }
  const text = await files.readTextFile({ path });
  if (signal.aborted) return makeCancelledReceipt(h.operationId, h.toolName, h.call, true);
  const result = sliceReadFile(text, parsed.range);
  if (!result.ok) {
    return h.fail("READ_OFFSET_OUT_OF_RANGE", result.message, {
      raw: { totalLines: result.totalLines, offset: parsed.range.offset },
    });
  }
  const meta = { command: "read_text_file", path, ...result.page };
  const receipt = h.ok(result.content, { raw: meta });
  return { ...receipt, truncated: meta.truncated, readPage: result.page };
}

// 只改下一轮消息，不在原文/部分目录结果里拼提示。两端协议翻译器按行首标记识别失败，
// [USER_DENIED] 等业务码或以 Resolved path 开头的失败目录本身不会触发 is_error。
export function readFileWireContent(name: string, receipt: ToolReceipt): string | undefined {
  if (!isWorkspaceReadTool(name)) return;
  const { content, readPage: page, status } = receipt;
  if (!receipt.ok || status !== "executed") {
    const marker = status === "denied" ? "[DENIED]" : status === "cancelled" ? "[interrupted]" : "[ERROR]";
    return content.startsWith(marker) ? content : `${marker} ${content || status}`;
  }
  // 普通整读仍回送原文；分页和空文件单独封装，避免行号或占位符变成编辑证据。
  if (!TEXT_READ_TOOL_TYPES.has(name) || !page || (page.complete && page.totalLines)) return;
  return JSON.stringify({ ...page, content });
}

export function readFileSummary(page: ReadPage): string | undefined {
  if (!page.totalLines) return "空文件 · 0 行";
  if (page.complete) return; // 普通整读沿用首行预览。
  const range = page.startLine === page.endLine ? page.startLine : `${page.startLine}–${page.endLine}`;
  const continuation = page.truncated ? `已截断，续读 offset=${page.nextOffset}` : "已到末尾";
  return `第 ${range} 行 / 共 ${page.totalLines} 行 · ${continuation}`;
}
