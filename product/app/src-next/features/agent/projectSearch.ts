import type { createIpcClient, FileMatches, SearchMatch, SearchResponse } from "../../core/ipc";
import type { ExtraHandlerHelpers } from "./desktopToolExtraHandlers";
import { makeCancelledReceipt, makeDeniedReceipt, makeInvalidArgumentsReceipt, type ToolReceipt } from "./receipts";
import { untilCancelled } from "./untilCancelled";

export const SEARCH_OUTPUT_MODES = ["files_with_matches", "content", "count"] as const;
// 旧产品按命中位置计 HIT_CAP；新分页不能越过 files.rs 的单次返回上限。
export const SEARCH_DEFAULT_HEAD = 150;
export const SEARCH_MAX_HEAD = 2000;
export const SEARCH_MAX_CONTEXT = 20;
export const SEARCH_MAX_GLOB_LEN = 256;

type SearchPage = {
  output_mode: typeof SEARCH_OUTPUT_MODES[number];
  head_limit: number;
  offset: number;
};

type SearchArgs = {
  query: string;
  path: string;
  mode: "literal" | "regex" | null;
  caseSensitive: boolean;
  glob?: string;
  context?: number;
  page?: SearchPage;
};

const QUERY_KEYS = ["query", "pattern", "text"];
const PATH_KEYS = ["root", "path", "search_path"];
const CASE_KEYS = ["caseSensitive", "case_sensitive"];
const KEYS = new Set(["type", "about", "mode", "glob", "context", "output_mode", "head_limit", "offset", ...QUERY_KEYS, ...PATH_KEYS, ...CASE_KEYS]);

function invalid(message: string, code = "INVALID_TOOL_ARGUMENTS") {
  return { allowed: false as const, code, message: `search ${message}。未执行。` };
}

function integer(value: unknown, min: number): value is number {
  return typeof value === "number" && Number.isSafeInteger(value) && value >= min;
}

/** 门禁和直接分发都要校验：不允许把更窄的搜索请求悄悄扩成整个目录。 */
export function parseSearchArgs(raw: Record<string, unknown>):
  | { allowed: true; args: SearchArgs } | ReturnType<typeof invalid> {
  const extra = Object.keys(raw).filter(key => !KEYS.has(key));
  if (extra.length) return invalid(`不支持参数 ${extra.join(", ")}`, "UNSUPPORTED_TOOL_ARGUMENT");
  for (const keys of [QUERY_KEYS, PATH_KEYS, CASE_KEYS]) {
    const values = keys.filter(key => Object.hasOwn(raw, key)).map(key => raw[key]);
    if (new Set(values).size > 1) return invalid(`${keys.join("/")} 别名冲突`);
  }
  const query = raw.query ?? raw.pattern ?? raw.text;
  if (typeof query !== "string" || !query.trim()) return invalid("需要非空字符串 query");
  if ("about" in raw && typeof raw.about !== "string") return invalid("about 必须是字符串");
  for (const key of PATH_KEYS) {
    const path = raw[key];
    if (key in raw && (typeof path !== "string" || !path.trim())) return invalid(`${key} 必须是非空路径`);
  }
  for (const key of CASE_KEYS) {
    if (key in raw && typeof raw[key] !== "boolean") return invalid(`${key} 必须是布尔值`);
  }
  const mode = raw.mode;
  if (mode === "semantic") return invalid("不支持 mode=semantic", "UNSUPPORTED_TOOL_ARGUMENT");
  if (mode !== undefined && mode !== "literal" && mode !== "regex") return invalid("mode 只接受 literal 或 regex");
  const args: SearchArgs = {
    query,
    path: String(raw.root ?? raw.path ?? raw.search_path ?? "."),
    caseSensitive: Boolean(raw.caseSensitive ?? raw.case_sensitive),
    mode: mode ?? null,
  };
  if (Object.hasOwn(raw, "glob")) {
    const glob = raw.glob;
    if (typeof glob !== "string" || !glob.trim()) return invalid("glob 必须是非空字符串");
    if (glob.trim().length > SEARCH_MAX_GLOB_LEN) return invalid(`glob 长度不得超过 ${SEARCH_MAX_GLOB_LEN} 字节`);
    if (glob.includes("\0")) return invalid("glob 不能包含 NUL 字符");
    const norm = glob.trim().replaceAll("\\", "/").replace(/^\.\//, "");
    if (norm.split("/").some(seg => seg === "..")) return invalid("glob 不能包含 '..' 路径穿越段");
    args.glob = glob.trim();
  }
  if (Object.hasOwn(raw, "context")) {
    const context = raw.context;
    if (!integer(context, 0) || context > SEARCH_MAX_CONTEXT) {
      return invalid(`context 须为 0 到 ${SEARCH_MAX_CONTEXT} 的整数`);
    }
    args.context = context;
  }
  if ("output_mode" in raw || "head_limit" in raw || "offset" in raw) {
    const output_mode = "output_mode" in raw ? raw.output_mode : "content";
    const head_limit = "head_limit" in raw ? raw.head_limit : SEARCH_DEFAULT_HEAD;
    const offset = "offset" in raw ? raw.offset : 0;
    if (output_mode !== "content" && output_mode !== "files_with_matches" && output_mode !== "count") {
      return invalid(`output_mode 只接受 ${SEARCH_OUTPUT_MODES.join(" / ")}`);
    }
    if (!integer(head_limit, 1) || head_limit > SEARCH_MAX_HEAD) return invalid(`head_limit 须为 1 到 ${SEARCH_MAX_HEAD} 的整数`);
    if (!integer(offset, 0)) return invalid("offset 须为从 0 起的安全整数");
    args.page = { output_mode, head_limit, offset };
  }
  return { allowed: true, args };
}

function validContextLines(value: unknown): boolean {
  return value === undefined || value === null || (Array.isArray(value) && value.every(line => typeof line === "string"));
}

function validMatch(hit: SearchMatch): boolean {
  // Rust 的 start/end 按原行字符计，正则可零宽，长行展示仅前 500 字符，不能用 JS text.length 限制位置。
  return !!hit && integer(hit.line, 1) && integer(hit.column, 1) && typeof hit.text === "string" &&
    integer(hit.start, 0) && hit.column === hit.start + 1 && integer(hit.end, hit.start) &&
    validContextLines((hit as { before_context?: unknown }).before_context) &&
    validContextLines((hit as { after_context?: unknown }).after_context);
}

/** 即使只列文件，也不能把坏数据当成零命中，或用损坏的页外记录计算总数。 */
export function validSearchResponse(res: SearchResponse, allowEmptyScope = false): boolean {
  const minScanned = allowEmptyScope ? 0 : 1;
  if (!res || !Array.isArray(res.files) || typeof res.truncated !== "boolean" ||
      !integer(res.scanned_files, minScanned) || !integer(res.size_skipped, 0) || res.files.length > res.scanned_files) return false;
  let hits = 0;
  for (const file of res.files) {
    if (!file || ![file.path, file.name, file.rel].every(s => typeof s === "string" && s.length > 0) ||
        !Array.isArray(file.matches) || !file.matches.length || file.matches.length > 50) return false;
    hits += file.matches.length;
    if (hits > SEARCH_MAX_HEAD || !file.matches.every(validMatch)) return false;
  }
  return true;
}

// files.rs 已按命中次数降序、同分按 rel 升序，文件内按行、列输出。先在完整 IPC 窗口上
// 确定排名，再按位置切片；跨页的文件不能拿本页命中数重排，同一行的不同列不能合并。
function contentPage(files: FileMatches[], offset: number, limit: number) {
  const result: FileMatches[] = [];
  for (const { path, name, rel, matches } of files) {
    if (offset >= matches.length) {
      offset -= matches.length;
      continue;
    }
    const selected = matches.slice(offset, offset + limit);
    result.push({ path, name, rel, matches: selected });
    offset = 0;
    limit -= selected.length;
    if (!limit) break;
  }
  return result;
}

export function searchResult(res: SearchResponse, page?: SearchPage) {
  // 无新增参数时保留原始 SearchResponse 及其完整文件分组，不把默认页长强加给旧调用。
  if (!page) return res;
  const { files, scanned_files, truncated, size_skipped } = res;
  const { output_mode, offset, head_limit } = page;
  const content = output_mode === "content";
  const observed_matches = files.reduce((n, file) => n + file.matches.length, 0);
  const available = content ? observed_matches : files.length;
  const returned = Math.min(head_limit, Math.max(0, available - offset));
  const next = offset + returned;
  const partial = truncated || size_skipped > 0;
  return {
    output_mode, scanned_files, truncated, size_skipped,
    coverage: {
      scope: "scanned_files", partial, observed_matches, observed_files: files.length,
      counts: partial ? "lower_bound" : "scanned_only",
      ...(partial ? { warning: "后端截断或跳过大文件，未覆盖部分的命中数未知。翻页只能取回本次返回范围内的记录。" } : {}),
    },
    page: {
      unit: content ? "match" : "file", offset, head_limit, returned,
      has_more: next < available, next_offset: next < available ? next : null,
    },
    files: content ? contentPage(files, offset, returned) : files.slice(offset, next).map(({ path, name, rel, matches }) =>
      output_mode === "count" ? { path, name, rel, count: matches.length } : { path, name, rel }),
  };
}

export async function handleProjectSearch(
  files: Pick<ReturnType<typeof createIpcClient>["files"], "searchInProject">,
  signal: AbortSignal,
  h: Pick<ExtraHandlerHelpers, "operationId" | "toolName" | "call" | "raw" | "resolvePath" | "ok" | "fail">,
): Promise<ToolReceipt> {
  const parsed = parseSearchArgs(h.raw);
  if (!parsed.allowed) {
    return parsed.code === "UNSUPPORTED_TOOL_ARGUMENT"
      ? makeDeniedReceipt(h.operationId, h.toolName, h.call, parsed.code, parsed.message)
      : makeInvalidArgumentsReceipt(h.operationId, h.toolName, h.call, parsed.message);
  }
  const { query, path, mode, caseSensitive, glob, context, page } = parsed.args;
  const root = h.resolvePath(path);
  if (!root) return h.fail("NO_WORKSPACE", "未打开工作区，无法搜索项目内容。", { attempted: false });
  if (typeof files?.searchInProject !== "function") {
    return h.fail("SEARCH_UNAVAILABLE", "当前宿主不支持项目搜索。", { attempted: false });
  }
  const ipcArgs = {
    root,
    query,
    caseSensitive,
    mode,
    ...(glob !== undefined ? { glob } : {}),
    ...(context !== undefined ? { context } : {}),
  };
  const res = await untilCancelled(signal, () => files.searchInProject(ipcArgs));
  if (signal.aborted) return makeCancelledReceipt(h.operationId, h.toolName, h.call, true);
  if (!validSearchResponse(res, glob !== undefined)) {
    return h.fail("SEARCH_INVALID_RESPONSE", "项目搜索未返回有效的扫描范围或匹配记录，无法判断命中情况。");
  }
  const result = searchResult(res, page);
  return h.ok(JSON.stringify(result, null, page ? 0 : 2), { raw: result });
}
