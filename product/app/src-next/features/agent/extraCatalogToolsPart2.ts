/**
 * 高价值现成 IPC 工具扩展包（第二批）：
 * - 只读/查询（Plan 可用，免写审批）：live / openapi_parser
 * - 外发/写操作/副作用（Plan 拒绝，Agent 审批，严守安全边界）：
 *   http_request / db_query / scaffold / push_notification
 *
 * 依赖边界：仅导入同域基础类型与 receipts，避免循环依赖。
 */

import type { createIpcClient } from "../../core/ipc";
import type { AgentToolCall } from "./evidenceLedger";
import { makeInvalidArgumentsReceipt, type ToolReceipt } from "./receipts";

export interface ExtraCatalogP2Helpers {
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

type FullIpcClient = ReturnType<typeof createIpcClient>;

export interface DesktopExtraCatalogPorts {
  readonly httpExt?: Partial<Pick<FullIpcClient["httpExt"], "httpRequest">>;
  readonly db?: Partial<Pick<FullIpcClient["db"], "query">>;
  readonly publicData?: Partial<Pick<FullIpcClient["publicData"], "liveEnvironment">>;
  readonly webScaffold?: Partial<Pick<FullIpcClient["webScaffold"], "webScaffold">>;
  readonly game?: Partial<Pick<FullIpcClient["game"], "scaffold">>;
  readonly notify?: (options: { title: string; body?: string }) => Promise<boolean>;
  readonly isNotifyGranted?: () => Promise<boolean>;
}

export const HTTP_METHODS = Object.freeze(["GET", "POST", "PUT", "PATCH", "DELETE", "HEAD", "OPTIONS"] as const);
export const HTTP_IMPERSONATE = Object.freeze(["chrome", "firefox", "safari", "none"] as const);
export const DB_DRIVERS = Object.freeze([
  "mysql", "mariadb", "postgres", "sqlite", "mssql", "mongodb", "redis", "clickhouse", "elastic",
] as const);
export const LIVE_ACTIONS = Object.freeze([
  "environment", "places", "news", "time", "weather", "air_quality", "marine", "earthquakes", "natural_hazards",
] as const);
export const LIVE_ENV_KINDS = Object.freeze([
  "weather", "air_quality", "marine", "earthquakes", "natural_hazards",
] as const);
export const LIVE_SUPPORTED_ACTIONS = Object.freeze([
  "environment", "time", "weather", "air_quality", "marine", "earthquakes", "natural_hazards",
] as const);
export const SCAFFOLD_ACTIONS = Object.freeze(["web", "game", "create", "deploy"] as const);
export const SCAFFOLD_SUPPORTED_ACTIONS = Object.freeze(["web", "game", "create"] as const);
export const SCAFFOLD_GAME_ENGINES = Object.freeze([
  "godot", "godot2d", "godot-arena", "threejs", "threejs-arena", "babylon", "phaser", "phaser-arena", "deckbuilder",
] as const);
export const SCAFFOLD_WEB_FRAMEWORKS = Object.freeze(["react", "vue", "flet", "pyside"] as const);
export const OPENAPI_OUTPUT_FORMATS = Object.freeze(["list", "schema", "client"] as const);

export const EXTRA_CATALOG_P2_READ_TOOLS: ReadonlySet<string> = new Set([
  "live",
  "openapi_parser",
]);

export const EXTRA_CATALOG_P2_WRITE_TOOLS: ReadonlySet<string> = new Set([
  "http_request",
  "db_query",
  "scaffold",
  "push_notification",
]);

export const EXTRA_CATALOG_P2_TOOL_NAMES: ReadonlySet<string> = new Set([
  ...EXTRA_CATALOG_P2_READ_TOOLS,
  ...EXTRA_CATALOG_P2_WRITE_TOOLS,
]);

export const EXTRA_CATALOG_P2_CONTRACTS = Object.freeze({
  http_request: {
    name: "http_request",
    status: "partial" as const,
    gaps: ["仅在 Agent 模式可用（需审批）；session 身份槽、proxy 与 concurrency_check 参数未接通并明确拒绝"],
  },
  db_query: { name: "db_query", status: "complete" as const, gaps: [] },
  live: {
    name: "live",
    status: "partial" as const,
    actions: LIVE_SUPPORTED_ACTIONS,
    planReadOnly: true,
    gaps: ["已接通免密 environment/weather/air_quality/marine/earthquakes/natural_hazards 与本地 time；places/news 无现成免密 Rust IPC 并明确拒绝"],
  },
  scaffold: {
    name: "scaffold",
    status: "partial" as const,
    actions: SCAFFOLD_SUPPORTED_ACTIONS,
    gaps: ["已接通 web/game/create；action=deploy 无静态站点部署服务并明确拒绝"],
  },
  openapi_parser: { name: "openapi_parser", status: "complete" as const, planReadOnly: true, gaps: [] },
  push_notification: {
    name: "push_notification",
    status: "partial" as const,
    gaps: ["依赖宿主 Tauri 通知插件与系统授权；未授权或非桌面运行时诚实失败"],
  },
});

const PROJECT_NAME_RE = /^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/;

function str(raw: Record<string, unknown>, key: string): string | undefined {
  const v = raw[key];
  return typeof v === "string" && v.trim().length > 0 ? v.trim() : undefined;
}

function num(raw: Record<string, unknown>, key: string): number | undefined {
  const v = raw[key];
  if (v === undefined) return undefined;
  return typeof v === "number" && Number.isFinite(v) ? v : NaN;
}

function int(raw: Record<string, unknown>, key: string): number | undefined {
  const v = raw[key];
  if (v === undefined) return undefined;
  return typeof v === "number" && Number.isSafeInteger(v) ? v : NaN;
}

function oneOf(value: string | undefined, list: readonly string[]): boolean {
  return value !== undefined && list.includes(value);
}

function hasCrlf(value: string): boolean {
  return /[\r\n\0]/.test(value);
}

function deny(code: string, message: string) {
  return { allowed: false as const, code, message };
}

/** 隐藏连接串或 URL 中嵌入的 user:pass 凭据，防止回显到回执或错误日志。 */
export function redactUrlCredentials(text: string): string {
  return text.replace(/([a-z][a-z0-9+.-]*:\/\/)([^@\s/]+@)/gi, "$1***@");
}

function isHttpUrl(raw: string): boolean {
  try {
    const parsed = new URL(raw);
    return parsed.protocol === "http:" || parsed.protocol === "https:";
  } catch {
    return false;
  }
}

export function checkExtraCatalogP2Tool(
  type: string,
  raw: Record<string, unknown>,
  gatewayMode?: string,
): { readonly allowed: true } | { readonly allowed: false; readonly code: string; readonly message: string } {
  const mode = String(gatewayMode ?? "").trim().toLowerCase();
  if (mode === "chat" || mode === "ask") {
    return deny("ASK_MODE_NO_TOOLS", `Ask 模式不执行工具，已拦截“${type}”。未执行。`);
  }
  if (mode && !["agent", "ui", "plan"].includes(mode)) {
    return deny("MODE_TOOL_DISABLED", `${type} 在模式 "${mode}" 下未接通。未执行。`);
  }
  if (mode === "plan" && EXTRA_CATALOG_P2_WRITE_TOOLS.has(type)) {
    return deny("PLAN_MODE_READ_ONLY", `Plan 只允许只读调查与规划，已拦截工具“${type}”。未执行。`);
  }

  if (type === "http_request") {
    const url = str(raw, "url");
    if (!url || !isHttpUrl(url)) return deny("INVALID_TOOL_ARGUMENTS", "http_request 需要合法的 http:// 或 https:// url。未执行。");
    const method = (str(raw, "method") ?? "GET").toUpperCase();
    if (!oneOf(method, HTTP_METHODS)) return deny("INVALID_TOOL_ARGUMENTS", `不支持的 HTTP 方法：${method}。未执行。`);
    if (raw.session !== undefined) return deny("UNSUPPORTED_TOOL_ARGUMENT", "http_request 的 session 身份槽未在 Next 接通。未执行。");
    if (raw.proxy !== undefined) return deny("UNSUPPORTED_TOOL_ARGUMENT", "http_request 的 proxy 参数未在 Next 接通。未执行。");
    if (raw.concurrency_check !== undefined) return deny("UNSUPPORTED_TOOL_ARGUMENT", "http_request 的 concurrency_check 未在 Next 接通。未执行。");
    const imp = str(raw, "impersonate")?.toLowerCase();
    if (imp !== undefined && !oneOf(imp, HTTP_IMPERSONATE)) return deny("INVALID_TOOL_ARGUMENTS", `不支持的 impersonate：${imp}。未执行。`);
    const timeout = int(raw, "timeout_secs");
    if (timeout !== undefined && (Number.isNaN(timeout) || timeout < 1 || timeout > 120)) {
      return deny("INVALID_TOOL_ARGUMENTS", "timeout_secs 必须是 1..120 的整数。未执行。");
    }
    if (raw.headers !== undefined) {
      if (!raw.headers || typeof raw.headers !== "object" || Array.isArray(raw.headers)) {
        return deny("INVALID_TOOL_ARGUMENTS", "headers 必须是字符串键值对对象。未执行。");
      }
      for (const [k, v] of Object.entries(raw.headers as Record<string, unknown>)) {
        if (typeof v !== "string" || hasCrlf(k) || hasCrlf(v)) {
          return deny("INVALID_TOOL_ARGUMENTS", `请求头 ${k} 值非法或包含换行符。未执行。`);
        }
      }
    }
    if (raw.cookie !== undefined && (typeof raw.cookie !== "string" || hasCrlf(raw.cookie))) {
      return deny("INVALID_TOOL_ARGUMENTS", "cookie 必须是不含换行符的字符串。未执行。");
    }
    return { allowed: true };
  }

  if (type === "db_query") {
    const driver = str(raw, "driver")?.toLowerCase();
    if (!driver || !oneOf(driver, DB_DRIVERS)) return deny("INVALID_TOOL_ARGUMENTS", `db_query 需要支持的 driver（${DB_DRIVERS.join("/")}）。未执行。`);
    if (!str(raw, "url")) return deny("INVALID_TOOL_ARGUMENTS", "db_query 需要非空连接 url。未执行。");
    if (!str(raw, "query")) return deny("INVALID_TOOL_ARGUMENTS", "db_query 需要非空 query。未执行。");
    const limit = int(raw, "limit");
    if (limit !== undefined && (Number.isNaN(limit) || limit < 1 || limit > 2000)) {
      return deny("INVALID_TOOL_ARGUMENTS", "db_query limit 必须是 1..2000 的整数。未执行。");
    }
    return { allowed: true };
  }

  if (type === "live") {
    const action = str(raw, "action")?.toLowerCase();
    if (!action) return deny("INVALID_TOOL_ARGUMENTS", "live 需要 action。未执行。");
    if (!oneOf(action, LIVE_ACTIONS)) return deny("INVALID_TOOL_ARGUMENTS", `未知 live action：${action}。未执行。`);
    if (!oneOf(action, LIVE_SUPPORTED_ACTIONS)) {
      return deny("UNSUPPORTED_TOOL_ACTION", `live action "${action}" 尚无现成免密 Rust IPC，未在 Next 接通。未执行。`);
    }
    if (action === "time") return { allowed: true };
    const kind = action === "environment" ? str(raw, "kind")?.toLowerCase() : action;
    if (!kind || !oneOf(kind, LIVE_ENV_KINDS)) {
      return deny("INVALID_TOOL_ARGUMENTS", `live environment 需要 kind（${LIVE_ENV_KINDS.join("/")}）。未执行。`);
    }
    if (kind === "weather" || kind === "air_quality" || kind === "marine") {
      const lat = num(raw, "latitude");
      const lon = num(raw, "longitude");
      if (lat === undefined || Number.isNaN(lat) || lat < -90 || lat > 90 || lon === undefined || Number.isNaN(lon) || lon < -180 || lon > 180) {
        return deny("INVALID_TOOL_ARGUMENTS", `live ${kind} 需要合法的 latitude(-90..90) 与 longitude(-180..180)。未执行。`);
      }
    }
    const limit = int(raw, "limit");
    if (limit !== undefined && (Number.isNaN(limit) || limit < 1 || limit > 50)) {
      return deny("INVALID_TOOL_ARGUMENTS", "live limit 必须是 1..50 的整数。未执行。");
    }
    return { allowed: true };
  }

  if (type === "scaffold") {
    const action = str(raw, "action")?.toLowerCase();
    if (!action) return deny("INVALID_TOOL_ARGUMENTS", "scaffold 需要 action。未执行。");
    if (!oneOf(action, SCAFFOLD_ACTIONS)) return deny("INVALID_TOOL_ARGUMENTS", `未知 scaffold action：${action}。未执行。`);
    if (!oneOf(action, SCAFFOLD_SUPPORTED_ACTIONS)) {
      return deny("UNSUPPORTED_TOOL_ACTION", `scaffold action "${action}" 无静态部署服务，未在 Next 接通。未执行。`);
    }
    const name = str(raw, "name");
    if (!name || !PROJECT_NAME_RE.test(name) || name.includes("..")) {
      return deny("INVALID_TOOL_ARGUMENTS", "scaffold 需要合法项目名 name（字母/数字/._-，不以点开头，不含 ..）。未执行。");
    }
    if (action === "web") {
      const fw = str(raw, "framework")?.toLowerCase();
      if (fw !== undefined && !oneOf(fw, SCAFFOLD_WEB_FRAMEWORKS)) {
        return deny("INVALID_TOOL_ARGUMENTS", `不支持的 web framework：${fw}。未执行。`);
      }
    }
    if (action === "game") {
      const engine = (str(raw, "engine") ?? "godot").toLowerCase();
      if (!oneOf(engine, SCAFFOLD_GAME_ENGINES)) {
        return deny("INVALID_TOOL_ARGUMENTS", `不支持的 game engine：${engine}。未执行。`);
      }
    }
    return { allowed: true };
  }

  if (type === "openapi_parser") {
    const target = str(raw, "url");
    if (!target) return deny("INVALID_TOOL_ARGUMENTS", "openapi_parser 需要非空 url（本地路径或 http/https URL）。未执行。");
    const fmt = (str(raw, "outputFormat") ?? "list").toLowerCase();
    if (!oneOf(fmt, OPENAPI_OUTPUT_FORMATS)) {
      return deny("INVALID_TOOL_ARGUMENTS", `不支持的 outputFormat：${fmt}。未执行。`);
    }
    return { allowed: true };
  }

  if (type === "push_notification") {
    if (!str(raw, "message") && !str(raw, "title")) {
      return deny("INVALID_TOOL_ARGUMENTS", "push_notification 至少需要非空 message 或 title。未执行。");
    }
    return { allowed: true };
  }

  return deny("UNSUPPORTED_TOOL", `未知第二批扩展目录工具：${type}`);
}

export function extraCatalogP2ToolSchema(name: string, gatewayMode: string): Record<string, unknown> | null {
  const plan = gatewayMode === "plan";
  const fn = (description: string, properties: Record<string, unknown>, required: string[] = []) => ({
    type: "function",
    function: { name, description, parameters: { type: "object", properties, required, additionalProperties: false } },
  });
  switch (name) {
    case "http_request":
      return plan ? null : fn("Send an HTTP request (GET/POST/PUT/PATCH/DELETE/HEAD/OPTIONS) via Rust net_guard. session/proxy/concurrency_check are not wired.", {
        method: { type: "string" },
        url: { type: "string" },
        headers: { type: "object", additionalProperties: { type: "string" } },
        cookie: { type: "string" },
        cookies: { oneOf: [{ type: "object", additionalProperties: { type: "string" } }, { type: "array", items: { type: "object" } }] },
        body: {},
        body_hex: { type: "string" },
        body_b64: { type: "string" },
        impersonate: { type: "string", enum: [...HTTP_IMPERSONATE] },
        follow_redirects: { type: "boolean" },
        timeout_secs: { type: "integer", minimum: 1, maximum: 120 },
      }, ["url"]);
    case "db_query":
      return plan ? null : fn("Query a database directly (mysql/mariadb/postgres/sqlite/mssql/mongodb/redis/clickhouse/elastic). Credentials in url are redacted from output.", {
        driver: { type: "string", enum: [...DB_DRIVERS] },
        url: { type: "string" },
        query: { type: "string" },
        limit: { type: "integer", minimum: 1, maximum: 2000 },
      }, ["driver", "url", "query"]);
    case "live":
      return fn("Fetch keyless live data: environment, weather, air_quality, marine, earthquakes, natural_hazards, or local time.", {
        action: { type: "string", enum: [...LIVE_SUPPORTED_ACTIONS] },
        kind: { type: "string", enum: [...LIVE_ENV_KINDS] },
        latitude: { type: "number" },
        longitude: { type: "number" },
        radius_km: { type: "number" },
        window: { type: "string" },
        limit: { type: "integer", minimum: 1, maximum: 50 },
      }, ["action"]);
    case "scaffold":
      return plan ? null : fn("Scaffold a web or game project template, or create an empty project directory inside the workspace.", {
        action: { type: "string", enum: [...SCAFFOLD_SUPPORTED_ACTIONS] },
        name: { type: "string" },
        engine: { type: "string", enum: [...SCAFFOLD_GAME_ENGINES] },
        framework: { type: "string", enum: [...SCAFFOLD_WEB_FRAMEWORKS] },
        style: { type: "string" },
        tokens_css: { type: "string" },
      }, ["action"]);
    case "openapi_parser":
      return fn("Extract endpoints from a Swagger/OpenAPI JSON specification (local workspace file or http/https URL).", {
        url: { type: "string" },
        outputFormat: { type: "string", enum: [...OPENAPI_OUTPUT_FORMATS], default: "list" },
      }, ["url"]);
    case "push_notification":
      return plan ? null : fn("Send a local desktop notification via the host OS notification plugin.", {
        title: { type: "string" },
        message: { type: "string" },
      });
    default:
      return null;
  }
}

function buildCookieHeader(raw: Record<string, unknown>): string | null {
  const parts: string[] = [];
  if (typeof raw.cookie === "string" && raw.cookie.trim()) parts.push(raw.cookie.trim());
  if (raw.cookies && typeof raw.cookies === "object") {
    if (Array.isArray(raw.cookies)) {
      for (const item of raw.cookies) {
        if (!item || typeof item !== "object") continue;
        const rec = item as Record<string, unknown>;
        const k = typeof rec.name === "string" ? rec.name.trim() : "";
        const v = typeof rec.value === "string" ? rec.value : "";
        if (k && !hasCrlf(k) && !hasCrlf(v)) parts.push(`${k}=${v}`);
      }
    } else {
      for (const [k, v] of Object.entries(raw.cookies as Record<string, unknown>)) {
        if (typeof v === "string" && k.trim() && !hasCrlf(k) && !hasCrlf(v)) parts.push(`${k.trim()}=${v}`);
      }
    }
  }
  return parts.length > 0 ? parts.join("; ") : null;
}

function stringify(val: unknown): string {
  if (typeof val === "string") return val;
  try { return JSON.stringify(val, null, 2); } catch { return String(val); }
}

function formatOpenApi(spec: Record<string, unknown>, format: string, sourceUrl: string): string {
  if (format === "schema") return JSON.stringify(spec, null, 2);
  const paths = (spec.paths && typeof spec.paths === "object" && !Array.isArray(spec.paths))
    ? (spec.paths as Record<string, Record<string, unknown>>)
    : {};
  const methods = ["get", "post", "put", "patch", "delete", "head", "options"];
  const endpoints: { method: string; path: string; summary: string }[] = [];
  for (const [path, ops] of Object.entries(paths)) {
    if (!ops || typeof ops !== "object") continue;
    for (const m of methods) {
      const op = ops[m];
      if (op && typeof op === "object") {
        const rec = op as Record<string, unknown>;
        const summary = typeof rec.summary === "string" ? rec.summary : typeof rec.operationId === "string" ? rec.operationId : "";
        endpoints.push({ method: m.toUpperCase(), path, summary });
      }
    }
  }
  if (format === "client") {
    const servers = Array.isArray(spec.servers) ? (spec.servers as Record<string, unknown>[]) : [];
    const base = typeof servers[0]?.url === "string" ? servers[0].url.replace(/\/$/, "") : (isHttpUrl(sourceUrl) ? new URL(sourceUrl).origin : "https://api.example.com");
    return endpoints.map((e) => `curl -X ${e.method} "${base}${e.path}"${e.summary ? ` # ${e.summary}` : ""}`).join("\n") || "(未发现端点)";
  }
  return endpoints.map((e) => `${e.method} ${e.path}${e.summary ? ` — ${e.summary}` : ""}`).join("\n") || "(未发现端点)";
}

export async function handleExtraCatalogP2Tool(
  ports: {
    readonly extras?: DesktopExtraCatalogPorts;
    readonly files?: {
      readonly createProjectDir?: (args: { name: string }) => Promise<string>;
      readonly readTextFile: (args: { path: string }) => Promise<string>;
    };
    readonly workspaceRoot?: string | null;
  },
  h: ExtraCatalogP2Helpers,
): Promise<ToolReceipt> {
  const check = checkExtraCatalogP2Tool(h.toolName, h.raw, "agent");
  if (!check.allowed) {
    return check.code === "INVALID_TOOL_ARGUMENTS"
      ? makeInvalidArgumentsReceipt(h.operationId, h.toolName, h.call, check.message)
      : h.fail(check.code, check.message, { attempted: false });
  }
  const ex = ports.extras;
  const missingPort = (m: string) => h.fail("PORT_UNAVAILABLE", `扩展 IPC 端口缺少方法 ${m}。`, { attempted: false });

  if (h.toolName === "http_request") {
    if (!ex?.httpExt?.httpRequest) return missingPort("httpExt.httpRequest");
    const method = (str(h.raw, "method") ?? "GET").toUpperCase();
    const url = str(h.raw, "url")!;
    const headers: Record<string, string> = {};
    if (h.raw.headers && typeof h.raw.headers === "object") {
      for (const [k, v] of Object.entries(h.raw.headers as Record<string, unknown>)) {
        if (typeof v === "string") headers[k] = v;
      }
    }
    const cookieHeader = buildCookieHeader(h.raw);
    if (cookieHeader && !Object.keys(headers).some((k) => k.toLowerCase() === "cookie")) {
      headers.Cookie = cookieHeader;
    }
    const body = typeof h.raw.body === "string"
      ? h.raw.body
      : h.raw.body !== undefined && h.raw.body !== null
        ? JSON.stringify(h.raw.body)
        : null;
    try {
      const res = await ex.httpExt.httpRequest({
        method,
        url,
        headers: Object.keys(headers).length > 0 ? headers : null,
        body,
        timeoutSecs: int(h.raw, "timeout_secs") ?? null,
        options: {
          bodyHex: str(h.raw, "body_hex") ?? null,
          bodyB64: str(h.raw, "body_b64") ?? null,
          followRedirects: typeof h.raw.follow_redirects === "boolean" ? h.raw.follow_redirects : null,
          impersonate: str(h.raw, "impersonate")?.toLowerCase() ?? null,
        },
      });
      return h.ok(stringify(res), {
        mutated: method !== "GET" && method !== "HEAD" && method !== "OPTIONS",
        raw: { command: "http_request", method, url: redactUrlCredentials(url), result: res },
      });
    } catch (err) {
      return h.fail("HTTP_REQUEST_FAILED", redactUrlCredentials(err instanceof Error ? err.message : String(err)), { attempted: true });
    }
  }

  if (h.toolName === "db_query") {
    if (!ex?.db?.query) return missingPort("db.query");
    const driver = str(h.raw, "driver")!.toLowerCase();
    const url = str(h.raw, "url")!;
    const query = str(h.raw, "query")!;
    const limit = int(h.raw, "limit") ?? null;
    try {
      const res = await ex.db.query({ driver, url, query, limit, readOnly: false, timeoutMs: null });
      return h.ok(redactUrlCredentials(stringify(res)), {
        raw: { command: "db_query", driver, url: redactUrlCredentials(url), result: res },
      });
    } catch (err) {
      return h.fail("DB_QUERY_FAILED", redactUrlCredentials(err instanceof Error ? err.message : String(err)), { attempted: true });
    }
  }

  if (h.toolName === "live") {
    const action = str(h.raw, "action")!.toLowerCase();
    if (action === "time") {
      const now = new Date();
      const tz = Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC";
      const payload = {
        iso: now.toISOString(),
        unixSeconds: Math.floor(now.getTime() / 1000),
        timezone: tz,
        localString: now.toLocaleString(),
      };
      return h.ok(stringify(payload), { raw: { command: "live_time", ...payload } });
    }
    if (!ex?.publicData?.liveEnvironment) return missingPort("publicData.liveEnvironment");
    const kind = action === "environment" ? str(h.raw, "kind")!.toLowerCase() : action;
    const res = await ex.publicData.liveEnvironment({
      kind,
      latitude: num(h.raw, "latitude") ?? null,
      longitude: num(h.raw, "longitude") ?? null,
      radiusKm: num(h.raw, "radius_km") ?? null,
      window: str(h.raw, "window") ?? null,
      minimumMagnitude: null,
      category: null,
      limit: int(h.raw, "limit") ?? null,
    });
    return h.ok(stringify(res), { raw: { command: "live_environment", kind, result: res } });
  }

  if (h.toolName === "scaffold") {
    const action = str(h.raw, "action")!.toLowerCase();
    const name = str(h.raw, "name")!;
    if (action === "create") {
      if (!ports.files?.createProjectDir) return missingPort("files.createProjectDir");
      const created = await ports.files.createProjectDir({ name });
      return h.ok(created, { mutated: true, raw: { command: "scaffold_create", name, path: created } });
    }
    const workspace = ports.workspaceRoot?.trim();
    if (!workspace) {
      return h.fail("NO_WORKSPACE", "未打开工作区，无法执行 scaffold。", { attempted: false });
    }
    if (action === "web") {
      if (!ex?.webScaffold?.webScaffold) return missingPort("webScaffold.webScaffold");
      const res = await ex.webScaffold.webScaffold({
        name,
        workspace,
        framework: str(h.raw, "framework")?.toLowerCase() ?? null,
        style: str(h.raw, "style") ?? null,
        tokensCss: str(h.raw, "tokens_css") ?? null,
      });
      return h.ok(stringify(res), { mutated: true, raw: { command: "scaffold_web", name, result: res } });
    }
    if (!ex?.game?.scaffold) return missingPort("game.scaffold");
    const engine = (str(h.raw, "engine") ?? "godot").toLowerCase();
    const res = await ex.game.scaffold({ engine, name, workspace });
    return h.ok(stringify(res), { mutated: true, raw: { command: "scaffold_game", name, engine, result: res } });
  }

  if (h.toolName === "openapi_parser") {
    const target = str(h.raw, "url")!;
    const fmt = (str(h.raw, "outputFormat") ?? "list").toLowerCase();
    let rawJson: string;
    if (isHttpUrl(target)) {
      if (!ex?.httpExt?.httpRequest) return missingPort("httpExt.httpRequest");
      const res = await ex.httpExt.httpRequest({ method: "GET", url: target, headers: { Accept: "application/json" }, timeoutSecs: 20 });
      if (res.status < 200 || res.status >= 300) {
        return h.fail("OPENAPI_FETCH_FAILED", `获取 OpenAPI 规范失败（HTTP ${res.status}）。`, { attempted: true });
      }
      rawJson = res.body;
    } else {
      if (!ports.files?.readTextFile) return missingPort("files.readTextFile");
      const resolved = h.resolvePath(target);
      if (!resolved) return h.fail("NO_WORKSPACE", "未打开工作区且路径为相对路径，无法读取 OpenAPI 文件。", { attempted: false });
      rawJson = await ports.files.readTextFile({ path: resolved });
    }
    let spec: Record<string, unknown>;
    try {
      const parsed = JSON.parse(rawJson);
      if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) throw new Error("根节点不是 JSON 对象");
      const rec = parsed as Record<string, unknown>;
      if (typeof rec.openapi !== "string" && typeof rec.swagger !== "string") throw new Error("缺少 openapi 或 swagger 版本字段");
      if (!rec.paths || typeof rec.paths !== "object" || Array.isArray(rec.paths)) throw new Error("缺少 paths 对象");
      spec = rec;
    } catch (err) {
      return h.fail("INVALID_OPENAPI_SPEC", `无法解析 OpenAPI 规范：${err instanceof Error ? err.message : String(err)}`, { attempted: true });
    }
    return h.ok(formatOpenApi(spec, fmt, target), { raw: { command: "openapi_parser", outputFormat: fmt, source: redactUrlCredentials(target) } });
  }

  // push_notification
  if (!ex?.isNotifyGranted || !ex?.notify) {
    return h.fail("NOTIFICATION_UNAVAILABLE", "宿主通知插件不可用。", { attempted: false });
  }
  const granted = await ex.isNotifyGranted();
  if (!granted) {
    return h.fail("NOTIFICATION_PERMISSION_DENIED", "系统通知权限未授予，未发送通知。", { attempted: false });
  }
  const title = str(h.raw, "title") ?? "OpenLumind";
  const body = str(h.raw, "message") ?? "";
  const sent = await ex.notify({ title, body: body || undefined });
  if (!sent) {
    return h.fail("NOTIFICATION_FAILED", "宿主通知插件发送失败（可能处于非桌面运行时）。", { attempted: true });
  }
  return h.ok(`已发送系统通知：${title}${body ? ` — ${body}` : ""}`, {
    mutated: true,
    raw: { command: "push_notification", title, body },
  });
}
