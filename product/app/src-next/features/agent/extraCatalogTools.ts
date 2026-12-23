/**
 * 高价值现成 IPC 与原子文件工具扩展包：
 * - 只读/查询（Plan 可用，免写审批）：package_search / developer_community_search / repo / lookup
 * - 写入（Plan 拒绝，需审批，严守工作区路径边界）：create_project / notebook_edit
 *
 * 依赖边界：仅导入同域基础类型与 receipts，避免与 toolContract / desktopToolDispatch 形成循环依赖。
 */

import type { createIpcClient } from "../../core/ipc";
import type { AgentToolCall } from "./evidenceLedger";
import { makeInvalidArgumentsReceipt, type ToolReceipt } from "./receipts";
import {
  EXTRA_CATALOG_P2_CONTRACTS,
  EXTRA_CATALOG_P2_READ_TOOLS,
  EXTRA_CATALOG_P2_TOOL_NAMES,
  EXTRA_CATALOG_P2_WRITE_TOOLS,
  checkExtraCatalogP2Tool,
  extraCatalogP2ToolSchema,
  handleExtraCatalogP2Tool,
  type DesktopExtraCatalogPorts,
} from "./extraCatalogToolsPart2";

export type { DesktopExtraCatalogPorts };

type FullIpcClient = ReturnType<typeof createIpcClient>;

export type DesktopKnowledgeIpcPort = Partial<
  Pick<
    FullIpcClient["knowledge"],
    | "packageSearch"
    | "developerCommunitySearch"
    | "githubSearch"
    | "gitlabSearch"
    | "giteeSearch"
    | "codebergSearch"
    | "githubRepo"
    | "gitlabRepo"
    | "giteeRepo"
    | "codebergRepo"
    | "cveSearch"
    | "wikiSearch"
    | "stackoverflowSearch"
    | "hackernewsSearch"
    | "pubmedSearch"
    | "arxivSearch"
    | "crossrefSearch"
    | "openalexSearch"
    | "pubchemSearch"
    | "clinicalTrialsSearch"
    | "mdnSearch"
    | "bundlephobiaSearch"
    | "steamSearch"
    | "iconifySearch"
    | "codropsSearch"
    | "smashingmagSearch"
    | "awwwardsSearch"
  >
>;

export interface ExtraCatalogHelpers {
  readonly operationId: string;
  readonly toolName: string;
  readonly call: AgentToolCall;
  readonly raw: Record<string, unknown>;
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

export const PACKAGE_ECOSYSTEMS = Object.freeze([
  "npm", "pypi", "crates", "huggingface", "dart", "conda", "cocoapods", "hex",
  "maven", "nuget", "packagist", "rubygems", "homebrew", "dockerhub", "cdnjs",
] as const);

export const COMMUNITY_SCOPES = Object.freeze(["all", "code", "forums", "chinese", "articles"] as const);
export const COMMUNITY_SOURCES = Object.freeze([
  "github", "github_discussions", "github_trending", "stackoverflow", "hackernews", "devto",
  "juejin", "v2ex", "segmentfault", "rust_users", "python_discussions", "swift_forums",
  "kotlin_discussions", "gitlab", "gitee", "codeberg", "sourcegraph", "infoq",
] as const);

export const REPO_HOSTS = Object.freeze(["github", "gitlab", "gitee", "codeberg"] as const);
export const REPO_ACTIONS = Object.freeze([
  "search", "info", "tree", "file", "issues", "releases", "commits",
] as const);

export const LOOKUP_SOURCES = Object.freeze([
  "cve", "wiki", "stackoverflow", "hackernews", "pubmed", "arxiv", "crossref",
  "openalex", "pubchem", "clinical_trials", "mdn", "bundlephobia", "steam",
  "iconify", "codrops", "smashingmag", "awwwards",
] as const);

export const EXTRA_CATALOG_READ_TOOLS: ReadonlySet<string> = new Set([
  "package_search",
  "developer_community_search",
  "repo",
  "lookup",
  ...EXTRA_CATALOG_P2_READ_TOOLS,
]);

export const EXTRA_CATALOG_WRITE_TOOLS: ReadonlySet<string> = new Set([
  "create_project",
  "notebook_edit",
  ...EXTRA_CATALOG_P2_WRITE_TOOLS,
]);

export const EXTRA_CATALOG_TOOL_NAMES: ReadonlySet<string> = new Set([
  ...EXTRA_CATALOG_READ_TOOLS,
  ...EXTRA_CATALOG_WRITE_TOOLS,
]);

export const EXTRA_CATALOG_CONTRACTS = Object.freeze({
  package_search: { name: "package_search", status: "complete" as const, planReadOnly: true, gaps: [] },
  developer_community_search: { name: "developer_community_search", status: "complete" as const, planReadOnly: true, gaps: [] },
  repo: { name: "repo", status: "complete" as const, actions: REPO_ACTIONS, planReadOnly: true, gaps: [] },
  lookup: {
    name: "lookup",
    status: "partial" as const,
    planReadOnly: true,
    gaps: ["仅接通 17 个免密钥公共只读源；osv / photos / game_assets（需外部凭据或无现成免密 IPC）未接通并明确拒绝"],
  },
  create_project: { name: "create_project", status: "complete" as const, gaps: [] },
  notebook_edit: { name: "notebook_edit", status: "complete" as const, gaps: [] },
  ...EXTRA_CATALOG_P2_CONTRACTS,
});

const PROJECT_NAME_RE = /^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/;

function str(raw: Record<string, unknown>, key: string): string | undefined {
  const v = raw[key];
  return typeof v === "string" && v.trim().length > 0 ? v.trim() : undefined;
}

function int(raw: Record<string, unknown>, key: string): number | undefined {
  const v = raw[key];
  if (v === undefined) return undefined;
  return typeof v === "number" && Number.isSafeInteger(v) ? v : NaN;
}

function oneOf(value: string | undefined, list: readonly string[]): boolean {
  return value !== undefined && list.includes(value);
}

function deny(code: string, message: string) {
  return { allowed: false as const, code, message };
}

export function checkExtraCatalogTool(
  type: string,
  raw: Record<string, unknown>,
  gatewayMode?: string,
): { readonly allowed: true } | { readonly allowed: false; readonly code: string; readonly message: string } {
  if (EXTRA_CATALOG_P2_TOOL_NAMES.has(type)) {
    return checkExtraCatalogP2Tool(type, raw, gatewayMode);
  }
  const mode = String(gatewayMode ?? "").trim().toLowerCase();
  if (mode === "chat" || mode === "ask") {
    return deny("ASK_MODE_NO_TOOLS", `Ask 模式不执行工具，已拦截“${type}”。未执行。`);
  }
  if (mode && !["agent", "ui", "plan"].includes(mode)) {
    return deny("MODE_TOOL_DISABLED", `${type} 在模式 "${mode}" 下未接通。未执行。`);
  }
  if (mode === "plan" && EXTRA_CATALOG_WRITE_TOOLS.has(type)) {
    return deny("PLAN_MODE_READ_ONLY", `Plan 只允许只读调查与规划，已拦截工具“${type}”。未执行。`);
  }
  if (type === "package_search") {
    if (!str(raw, "query")) return deny("INVALID_TOOL_ARGUMENTS", "package_search 需要非空 query。未执行。");
    const eco = str(raw, "ecosystem")?.toLowerCase();
    if (eco !== undefined && !oneOf(eco, PACKAGE_ECOSYSTEMS)) return deny("INVALID_TOOL_ARGUMENTS", `不支持的 ecosystem：${eco}。未执行。`);
    const max = int(raw, "max_results");
    if (max !== undefined && (Number.isNaN(max) || max < 1 || max > 50)) return deny("INVALID_TOOL_ARGUMENTS", "max_results 必须是 1..50 的整数。未执行。");
    return { allowed: true };
  }
  if (type === "developer_community_search") {
    if (!str(raw, "query")) return deny("INVALID_TOOL_ARGUMENTS", "developer_community_search 需要非空 query。未执行。");
    const scope = str(raw, "scope")?.toLowerCase();
    if (scope !== undefined && !oneOf(scope, COMMUNITY_SCOPES)) return deny("INVALID_TOOL_ARGUMENTS", `不支持的 scope：${scope}。未执行。`);
    if (raw.sources !== undefined) {
      if (!Array.isArray(raw.sources) || raw.sources.some((s) => typeof s !== "string" || !oneOf(s.trim().toLowerCase(), COMMUNITY_SOURCES))) {
        return deny("INVALID_TOOL_ARGUMENTS", "sources 包含未知来源或不是字符串数组。未执行。");
      }
    }
    const max = int(raw, "max_per_source");
    if (max !== undefined && (Number.isNaN(max) || max < 1 || max > 5)) return deny("INVALID_TOOL_ARGUMENTS", "max_per_source 必须是 1..5 的整数。未执行。");
    return { allowed: true };
  }
  if (type === "repo") {
    const action = (str(raw, "action") ?? (str(raw, "query") ? "search" : "info")).toLowerCase();
    if (!oneOf(action, REPO_ACTIONS)) return deny("UNSUPPORTED_TOOL_ACTION", `repo action "${action}" 未接通。未执行。`);
    const host = (str(raw, "host") ?? "github").toLowerCase();
    if (!oneOf(host, REPO_HOSTS)) return deny("INVALID_TOOL_ARGUMENTS", `不支持的 repo host：${host}。未执行。`);
    if (action === "search" && !str(raw, "query")) return deny("INVALID_TOOL_ARGUMENTS", "repo search 需要 query。未执行。");
    if (action !== "search" && (!str(raw, "owner") || !str(raw, "repo"))) return deny("INVALID_TOOL_ARGUMENTS", `repo ${action} 需要 owner 与 repo。未执行。`);
    return { allowed: true };
  }
  if (type === "lookup") {
    const source = str(raw, "source")?.toLowerCase();
    if (!source) return deny("INVALID_TOOL_ARGUMENTS", "lookup 需要 source。未执行。");
    if (!oneOf(source, LOOKUP_SOURCES)) return deny("UNSUPPORTED_TOOL_ARGUMENT", `lookup source "${source}" 未在 Next 接通。未执行。`);
    if (!str(raw, "query")) return deny("INVALID_TOOL_ARGUMENTS", "lookup 需要非空 query。未执行。");
    const max = int(raw, "max_results");
    if (max !== undefined && (Number.isNaN(max) || max < 1 || max > 50)) return deny("INVALID_TOOL_ARGUMENTS", "max_results 必须是 1..50 的整数。未执行。");
    return { allowed: true };
  }
  if (type === "create_project") {
    const name = str(raw, "name");
    if (!name || !PROJECT_NAME_RE.test(name) || name.includes("..")) {
      return deny("INVALID_TOOL_ARGUMENTS", "create_project 需要合法目录名（仅字母/数字/._-，不以点开头，不含 ..）。未执行。");
    }
    return { allowed: true };
  }
  if (type === "notebook_edit") {
    const nbPath = str(raw, "notebook_path");
    if (!nbPath || !nbPath.toLowerCase().endsWith(".ipynb")) return deny("INVALID_TOOL_ARGUMENTS", "notebook_edit 需要 .ipynb 结尾的 notebook_path。未执行。");
    const editMode = (str(raw, "edit_mode") ?? "replace").toLowerCase();
    if (!["replace", "insert", "delete"].includes(editMode)) return deny("INVALID_TOOL_ARGUMENTS", `未知 edit_mode：${editMode}。未执行。`);
    const idx = int(raw, "cell_index");
    if (idx !== undefined && (Number.isNaN(idx) || idx < 0)) return deny("INVALID_TOOL_ARGUMENTS", "cell_index 必须是 >= 0 的整数。未执行。");
    if (editMode !== "delete" && typeof raw.new_source !== "string") return deny("INVALID_TOOL_ARGUMENTS", `notebook_edit ${editMode} 需要字符串 new_source。未执行。`);
    if (editMode !== "insert" && !str(raw, "cell_id") && idx === undefined) return deny("INVALID_TOOL_ARGUMENTS", `notebook_edit ${editMode} 需要 cell_id 或 cell_index。未执行。`);
    const cellType = str(raw, "cell_type")?.toLowerCase();
    if (cellType !== undefined && cellType !== "code" && cellType !== "markdown") return deny("INVALID_TOOL_ARGUMENTS", `cell_type 仅支持 code/markdown：${cellType}。未执行。`);
    return { allowed: true };
  }
  return deny("UNSUPPORTED_TOOL", `未知扩展目录工具：${type}`);
}

export function extraCatalogToolSchema(name: string, gatewayMode: string): Record<string, unknown> | null {
  if (EXTRA_CATALOG_P2_TOOL_NAMES.has(name)) {
    return extraCatalogP2ToolSchema(name, gatewayMode);
  }
  const plan = gatewayMode === "plan";
  const fn = (description: string, properties: Record<string, unknown>, required: string[] = []) => ({
    type: "function",
    function: { name, description, parameters: { type: "object", properties, required, additionalProperties: false } },
  });
  switch (name) {
    case "package_search":
      return fn("Search packages across npm, PyPI, crates.io, etc.", {
        query: { type: "string" },
        ecosystem: { type: "string", enum: [...PACKAGE_ECOSYSTEMS] },
        max_results: { type: "integer", minimum: 1, maximum: 50 },
      }, ["query"]);
    case "developer_community_search":
      return fn("Search developer communities, Q&A sites and forums in parallel.", {
        query: { type: "string", minLength: 1 },
        scope: { type: "string", enum: [...COMMUNITY_SCOPES] },
        sources: { type: "array", items: { type: "string", enum: [...COMMUNITY_SOURCES] } },
        max_per_source: { type: "integer", minimum: 1, maximum: 5 },
      }, ["query"]);
    case "repo":
      return fn("Search or inspect remote Git repositories on github/gitlab/gitee/codeberg.", {
        action: { type: "string", enum: [...REPO_ACTIONS] },
        host: { type: "string", enum: [...REPO_HOSTS] },
        owner: { type: "string" },
        repo: { type: "string" },
        query: { type: "string" },
        search_type: { type: "string" },
        path: { type: "string" },
        branch: { type: "string" },
        max_results: { type: "integer" },
      });
    case "lookup":
      return fn("Query 17 public read-only registries (cve, wiki, stackoverflow, hackernews, pubmed, arxiv, crossref, openalex, pubchem, clinical_trials, mdn, bundlephobia, steam, iconify, codrops, smashingmag, awwwards).", {
        source: { type: "string", enum: [...LOOKUP_SOURCES] },
        query: { type: "string" },
        max_results: { type: "integer", minimum: 1, maximum: 50 },
        lang: { type: "string" },
        tag: { type: "string" },
      }, ["source", "query"]);
    case "create_project":
      return plan ? null : fn("Create a new project folder using letters, digits, '.', '_', '-' only.", {
        name: { type: "string" },
      }, ["name"]);
    case "notebook_edit":
      return plan ? null : fn("Replace, insert, or delete a cell in a workspace .ipynb Jupyter notebook.", {
        notebook_path: { type: "string" },
        cell_id: { type: "string" },
        cell_index: { type: "integer", minimum: 0 },
        new_source: { type: "string" },
        cell_type: { type: "string", enum: ["code", "markdown"] },
        edit_mode: { type: "string", enum: ["replace", "insert", "delete"] },
      }, ["notebook_path"]);
    default:
      return null;
  }
}

function toNotebookLines(source: string): string[] {
  if (!source) return [];
  const parts = source.split("\n");
  return parts.map((line, i) => (i < parts.length - 1 ? `${line}\n` : line));
}

async function sha256Hex(text: string): Promise<string> {
  const bytes = new TextEncoder().encode(text);
  const digest = await globalThis.crypto.subtle.digest("SHA-256", bytes);
  return Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, "0")).join("");
}

function stringify(val: unknown): string {
  if (typeof val === "string") return val;
  try { return JSON.stringify(val, null, 2); } catch { return String(val); }
}

export async function handleExtraCatalogTool(
  ports: {
    readonly knowledge?: DesktopKnowledgeIpcPort;
    readonly extras?: DesktopExtraCatalogPorts;
    readonly workspaceRoot?: string | null;
    readonly files?: {
      readonly createProjectDir?: (args: { name: string }) => Promise<string>;
      readonly readTextFile: (args: { path: string }) => Promise<string>;
      readonly writeTextFileIfUnchangedHashed: (args: { path: string; content: string; expectedHash: string }) => Promise<string>;
    };
  },
  h: ExtraCatalogHelpers,
): Promise<ToolReceipt> {
  if (EXTRA_CATALOG_P2_TOOL_NAMES.has(h.toolName)) {
    return handleExtraCatalogP2Tool(ports, h);
  }
  const check = checkExtraCatalogTool(h.toolName, h.raw, "agent");
  if (!check.allowed) {
    return check.code === "INVALID_TOOL_ARGUMENTS"
      ? makeInvalidArgumentsReceipt(h.operationId, h.toolName, h.call, check.message)
      : h.fail(check.code, check.message, { attempted: false });
  }
  const knowledge = ports.knowledge;
  const missingK = (m: string) => h.fail("PORT_UNAVAILABLE", `knowledge IPC 端口缺少方法 ${m}。`, { attempted: false });

  if (h.toolName === "package_search") {
    if (!knowledge?.packageSearch) return missingK("packageSearch");
    const res = await knowledge.packageSearch({
      query: str(h.raw, "query")!,
      ecosystem: str(h.raw, "ecosystem")?.toLowerCase() ?? null,
      maxResults: int(h.raw, "max_results") ?? null,
    });
    return h.ok(stringify(res), { raw: { command: "package_search", result: res } });
  }

  if (h.toolName === "developer_community_search") {
    if (!knowledge?.developerCommunitySearch) return missingK("developerCommunitySearch");
    const res = await knowledge.developerCommunitySearch({
      query: str(h.raw, "query")!,
      scope: str(h.raw, "scope")?.toLowerCase() ?? null,
      sources: Array.isArray(h.raw.sources) ? (h.raw.sources as string[]).map((s) => s.trim().toLowerCase()) : null,
      maxPerSource: int(h.raw, "max_per_source") ?? null,
    });
    return h.ok(stringify(res), { raw: { command: "developer_community_search", result: res } });
  }

  if (h.toolName === "repo") {
    if (!knowledge) return missingK("repo");
    const action = (str(h.raw, "action") ?? (str(h.raw, "query") ? "search" : "info")).toLowerCase();
    const host = (str(h.raw, "host") ?? "github").toLowerCase();
    const maxResults = int(h.raw, "max_results") ?? null;
    if (action === "search") {
      const query = str(h.raw, "query")!;
      if (host === "github") {
        if (!knowledge.githubSearch) return missingK("githubSearch");
        const res = await knowledge.githubSearch({ query, searchType: str(h.raw, "search_type") ?? null, maxResults });
        return h.ok(stringify(res), { raw: { command: "github_search", result: res } });
      }
      const fn = host === "gitlab" ? knowledge.gitlabSearch : host === "gitee" ? knowledge.giteeSearch : knowledge.codebergSearch;
      if (!fn) return missingK(`${host}Search`);
      const res = await fn({ query, maxResults });
      return h.ok(stringify(res), { raw: { command: `${host}_search`, result: res } });
    }
    const repoFn = host === "github" ? knowledge.githubRepo : host === "gitlab" ? knowledge.gitlabRepo : host === "gitee" ? knowledge.giteeRepo : knowledge.codebergRepo;
    if (!repoFn) return missingK(`${host}Repo`);
    const res = await repoFn({
      owner: str(h.raw, "owner")!,
      repo: str(h.raw, "repo")!,
      action,
      path: str(h.raw, "path") ?? null,
      branch: str(h.raw, "branch") ?? null,
      maxResults,
    });
    return h.ok(stringify(res), { raw: { command: `${host}_repo`, result: res } });
  }

  if (h.toolName === "lookup") {
    if (!knowledge) return missingK("lookup");
    const source = str(h.raw, "source")!.toLowerCase();
    const query = str(h.raw, "query")!;
    const maxResults = int(h.raw, "max_results") ?? null;
    const callLookup = async (): Promise<unknown> => {
      switch (source) {
        case "cve": return knowledge.cveSearch?.({ query, maxResults });
        case "wiki": return knowledge.wikiSearch?.({ query, lang: str(h.raw, "lang") ?? null, maxResults });
        case "stackoverflow": return knowledge.stackoverflowSearch?.({ query, tag: str(h.raw, "tag") ?? null, maxResults });
        case "hackernews": return knowledge.hackernewsSearch?.({ query, maxResults });
        case "pubmed": return knowledge.pubmedSearch?.({ query, maxResults });
        case "arxiv": return knowledge.arxivSearch?.({ query, maxResults });
        case "crossref": return knowledge.crossrefSearch?.({ query, maxResults });
        case "openalex": return knowledge.openalexSearch?.({ query, maxResults });
        case "pubchem": return knowledge.pubchemSearch?.({ query });
        case "clinical_trials": return knowledge.clinicalTrialsSearch?.({ query, maxResults });
        case "mdn": return knowledge.mdnSearch?.({ query, maxResults });
        case "bundlephobia": return knowledge.bundlephobiaSearch?.({ package: query });
        case "steam": return knowledge.steamSearch?.({ query, maxResults });
        case "iconify": return knowledge.iconifySearch?.({ query, maxResults });
        case "codrops": return knowledge.codropsSearch?.({ query, maxResults });
        case "smashingmag": return knowledge.smashingmagSearch?.({ query, maxResults });
        case "awwwards": return knowledge.awwwardsSearch?.({ query, maxResults });
        default: return undefined;
      }
    };
    const res = await callLookup();
    if (res === undefined) return missingK(`${source}Search`);
    return h.ok(stringify(res), { raw: { command: `lookup_${source}`, source, result: res } });
  }

  if (h.toolName === "create_project") {
    if (!ports.files?.createProjectDir) {
      return h.fail("PORT_UNAVAILABLE", "files IPC 端口缺少 createProjectDir 方法。", { attempted: false });
    }
    const name = str(h.raw, "name")!;
    const createdPath = await ports.files.createProjectDir({ name });
    return h.ok(createdPath, { mutated: true, raw: { command: "create_project", name, path: createdPath } });
  }

  // notebook_edit
  if (!ports.files) {
    return h.fail("PORT_UNAVAILABLE", "files IPC 端口不可用，无法执行 notebook_edit。", { attempted: false });
  }
  const nbPath = h.resolvePath(str(h.raw, "notebook_path")!);
  if (!nbPath) {
    return h.fail("NO_WORKSPACE", "未打开工作区且路径为相对路径，无法编辑 notebook。", { attempted: false });
  }
  const rawText = await ports.files.readTextFile({ path: nbPath });
  const expectedHash = await sha256Hex(rawText);
  let doc: Record<string, unknown>;
  try {
    const parsed = JSON.parse(rawText);
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed) || !Array.isArray((parsed as { cells?: unknown }).cells)) {
      throw new Error("缺少 cells 数组");
    }
    doc = parsed as Record<string, unknown>;
  } catch (err) {
    return h.fail("INVALID_NOTEBOOK", `无法解析 .ipynb 文件：${err instanceof Error ? err.message : String(err)}`, { attempted: true });
  }
  const cells = [...(doc.cells as Record<string, unknown>[])];
  const editMode = (str(h.raw, "edit_mode") ?? "replace").toLowerCase();
  const cellId = str(h.raw, "cell_id");
  const cellIndex = int(h.raw, "cell_index");
  const findIdx = () => {
    if (cellId) return cells.findIndex((c) => c && c.id === cellId);
    return cellIndex !== undefined && cellIndex >= 0 && cellIndex < cells.length ? cellIndex : -1;
  };
  let targetIdx = findIdx();
  if (editMode === "insert") {
    const cellType = (str(h.raw, "cell_type") ?? "code").toLowerCase();
    const newCell: Record<string, unknown> = {
      id: cellId ?? `cell-${Date.now().toString(36)}-${cells.length}`,
      cell_type: cellType,
      metadata: {},
      source: toNotebookLines(String(h.raw.new_source ?? "")),
      ...(cellType === "code" ? { execution_count: null, outputs: [] } : {}),
    };
    const pos = cellIndex !== undefined ? Math.min(Math.max(0, cellIndex), cells.length) : targetIdx >= 0 ? targetIdx + 1 : cells.length;
    cells.splice(pos, 0, newCell);
    targetIdx = pos;
  } else {
    if (targetIdx < 0) return h.fail("NOTEBOOK_CELL_NOT_FOUND", `未找到目标单元格（cell_id=${cellId ?? "-"}, cell_index=${cellIndex ?? "-"}）。`, { attempted: true });
    if (editMode === "delete") {
      cells.splice(targetIdx, 1);
    } else {
      const prev = cells[targetIdx]!;
      const nextType = (str(h.raw, "cell_type") ?? String(prev.cell_type ?? "code")).toLowerCase();
      cells[targetIdx] = {
        ...prev,
        cell_type: nextType,
        source: toNotebookLines(String(h.raw.new_source ?? "")),
        ...(nextType === "code" ? { execution_count: prev.execution_count ?? null, outputs: Array.isArray(prev.outputs) ? prev.outputs : [] } : {}),
      };
    }
  }
  const updated = `${JSON.stringify({ ...doc, cells }, null, 1)}\n`;
  const newHash = await ports.files.writeTextFileIfUnchangedHashed({ path: nbPath, content: updated, expectedHash });
  return h.ok(`notebook_edit(${editMode}) 已更新 ${nbPath}（index=${targetIdx}, cells=${cells.length}）`, {
    mutated: true,
    raw: { command: "notebook_edit", path: nbPath, editMode, index: targetIdx, totalCells: cells.length, newHash },
  });
}
