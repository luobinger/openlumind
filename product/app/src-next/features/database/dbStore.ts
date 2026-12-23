/**
 * 真实数据库查询状态机（纯 TS，脱离 React）。
 * - 依赖边界：仅依赖 `core/ipc`、`core/storage` 与 `shared/disposable`；零跨 feature 导入；
 * - 严禁导入 `@/shared` 顶层 JSX 桶；
 * - 严格零假数据：不伪造表结构、行数据或查询耗时；浏览器预览模式下诚实提示桌面后端未连接；
 * - 兼容 React `useSyncExternalStore` 与 `Disposable` 生命周期回收。
 */

import { ipc, type JsonValue } from "../../core/ipc";
import {
  readJson,
  resolveBrowserStorage,
  writeJson,
  type StorageLike,
} from "../../core/storage";
import { DisposableStore, type Disposable } from "../../shared/disposable";

export const RECENT_DB_PATHS_STORAGE_KEY = "ol_recent_db_paths_v1";
export const DEFAULT_DB_DRIVER = "sqlite";
export const DEFAULT_DB_QUERY_LIMIT = 500;
export const MAX_DB_QUERY_LIMIT = 2000;
export const DEFAULT_DB_TIMEOUT_MS = 20_000;
export const MAX_RECENT_DB_PATHS = 20;
export const MAX_DB_HISTORY = 50;

export const LIST_SQLITE_TABLES_SQL =
  "SELECT name, type, sql FROM sqlite_master WHERE type IN ('table', 'view') AND name NOT LIKE 'sqlite_%' ORDER BY type, name;";

export const PREVIEW_NOT_CONNECTED_MESSAGE =
  "当前为浏览器预览模式，请连接 OpenLumind 桌面后端后执行数据库查询";

const READ_HEAD_KEYWORDS = new Set([
  "SELECT",
  "SHOW",
  "PRAGMA",
  "EXPLAIN",
  "DESCRIBE",
  "DESC",
  "VALUES",
  "TABLE",
  "WITH",
  "EXISTS",
  "CHECK",
]);

const MUTATING_KEYWORDS = new Set([
  "INSERT",
  "UPDATE",
  "DELETE",
  "MERGE",
  "REPLACE",
  "DROP",
  "TRUNCATE",
  "ALTER",
  "CREATE",
  "VACUUM",
  "ATTACH",
  "DETACH",
  "REINDEX",
]);

export interface DatabaseQueryArgs {
  readonly driver: string;
  readonly url: string;
  readonly query: string;
  readonly limit?: number | null;
  readonly readOnly?: boolean | null;
  readonly timeoutMs?: number | null;
}

export interface DatabaseIpcPort {
  dbQuery(args: DatabaseQueryArgs): Promise<JsonValue>;
}

export type DatabaseResultKind = "rows" | "affected" | "raw";

export interface DatabaseQueryResult {
  readonly kind: DatabaseResultKind;
  readonly driver: string;
  readonly columns: readonly string[];
  readonly rows: readonly (readonly JsonValue[])[];
  readonly rowCount: number;
  readonly rowsAffected: number | null;
  readonly truncated: boolean;
  readonly elapsedMs: number | null;
  readonly rawResult: JsonValue | null;
  readonly sql: string;
  readonly executedAt: number;
}

export interface DatabaseHistoryEntry {
  readonly id: number;
  readonly path: string;
  readonly driver: string;
  readonly sql: string;
  readonly executedAt: number;
  readonly elapsedMs: number | null;
  readonly rowCount: number | null;
  readonly rowsAffected: number | null;
  readonly ok: boolean;
  readonly error: string | null;
}

export interface PendingMutationConfirm {
  readonly path: string;
  readonly driver: string;
  readonly sql: string;
  readonly limit: number;
  readonly timeoutMs: number;
}

export interface DatabaseStoreSnapshot {
  readonly desktopRuntime: boolean;
  readonly dbPath: string;
  readonly driver: string;
  readonly sql: string;
  readonly limit: number;
  readonly recentPaths: readonly string[];
  readonly history: readonly DatabaseHistoryEntry[];
  readonly loading: boolean;
  readonly result: DatabaseQueryResult | null;
  readonly lastError: string | null;
  readonly pendingConfirmation: PendingMutationConfirm | null;
}

export interface ExecuteDatabaseQueryOptions {
  readonly path?: string;
  readonly driver?: string;
  readonly sql?: string;
  readonly limit?: number;
  readonly timeoutMs?: number;
  readonly confirmed?: boolean;
}

export interface CreateDatabaseStoreOptions {
  readonly port?: DatabaseIpcPort;
  readonly storage?: StorageLike | null;
  readonly isDesktopRuntime?: boolean;
  readonly initialDbPath?: string;
  readonly initialDriver?: string;
  readonly initialSql?: string;
  readonly initialLimit?: number;
  readonly maxRecentPaths?: number;
  readonly maxHistory?: number;
  readonly now?: () => number;
}

export interface DatabaseStore extends Disposable {
  readonly subscribe: (listener: () => void) => () => void;
  readonly getSnapshot: () => DatabaseStoreSnapshot;
  setDbPath(path: string): void;
  setDriver(driver: string): void;
  setSql(sql: string): void;
  setLimit(limit: number): void;
  addRecentPath(path: string): void;
  removeRecentPath(path: string): void;
  clearHistory(): void;
  clearError(): void;
  reportError(error: unknown): void;
  executeQuery(options?: ExecuteDatabaseQueryOptions): Promise<DatabaseQueryResult | null>;
  confirmPendingQuery(): Promise<DatabaseQueryResult | null>;
  cancelPendingQuery(): void;
  listTables(): Promise<DatabaseQueryResult | null>;
  inspectTable(tableName: string): Promise<DatabaseQueryResult | null>;
  previewTable(tableName: string, limit?: number): Promise<DatabaseQueryResult | null>;
}

export function detectDatabaseDesktopRuntime(scope: unknown = globalThis): boolean {
  if (!scope || typeof scope !== "object") {
    return false;
  }
  const candidate = scope as { __TAURI_INTERNALS__?: unknown; __TAURI__?: unknown };
  return Boolean(candidate.__TAURI_INTERNALS__ || candidate.__TAURI__);
}

/**
 * 剥离 SQL 注释与引号字面量，仅保留可执行代码骨架，避免字符串内容干扰读写分类。
 */
export function stripSqlLiteralsAndComments(sql: string): string {
  let out = "";
  let i = 0;
  const len = sql.length;

  while (i < len) {
    const c = sql[i]!;
    const n = i + 1 < len ? sql[i + 1]! : "";

    // 行注释：-- ... 或 # ...
    if ((c === "-" && n === "-") || c === "#") {
      while (i < len && sql[i] !== "\n") {
        i += 1;
      }
      out += " ";
      continue;
    }

    // 块注释：/* ... */
    if (c === "/" && n === "*") {
      i += 2;
      while (i + 1 < len && !(sql[i] === "*" && sql[i + 1] === "/")) {
        i += 1;
      }
      i = i + 1 < len ? i + 2 : len;
      out += " ";
      continue;
    }

    // 引号字面量 / 标识符：'...' "..." `...`
    if (c === "'" || c === '"' || c === "`") {
      const quote = c;
      i += 1;
      while (i < len) {
        const ch = sql[i]!;
        if (ch === "\\" && quote !== "`") {
          i += 2;
          continue;
        }
        if (ch === quote) {
          if (sql[i + 1] === quote) {
            i += 2;
            continue;
          }
          i += 1;
          break;
        }
        i += 1;
      }
      out += " ";
      continue;
    }

    out += c;
    i += 1;
  }

  return out;
}

function classifySingleStatementMutating(upperCode: string): boolean {
  const words = upperCode.split(/[^A-Z0-9_]+/).filter(Boolean);
  if (words.length === 0) {
    return false;
  }
  const first = words[0]!;
  if (!READ_HEAD_KEYWORDS.has(first)) {
    return true;
  }
  // 可写 CTE 或 EXPLAIN ANALYZE 内嵌写操作同样视为写操作。
  if (first === "WITH" || first === "EXPLAIN") {
    for (const word of words) {
      if (MUTATING_KEYWORDS.has(word)) {
        return true;
      }
    }
  }
  // SQLite PRAGMA 赋值（例如 PRAGMA journal_mode = WAL）属于写操作。
  if (first === "PRAGMA" && upperCode.includes("=")) {
    return true;
  }
  return false;
}

/**
 * 判断 SQL 是否可能修改数据库（与 src-tauri/src/db.rs `statement_mutates` 同源，并增强多语句检测）。
 * 空字符串或纯注释不判定为写操作；任何非只读语句或多语句中的写语句均返回 true。
 */
export function isMutatingSql(sql: string): boolean {
  if (typeof sql !== "string") {
    return false;
  }
  const stripped = stripSqlLiteralsAndComments(sql).toUpperCase();
  const statements = stripped
    .split(";")
    .map((part) => part.trim())
    .filter(Boolean);

  if (statements.length === 0) {
    return false;
  }

  for (const stmt of statements) {
    if (classifySingleStatementMutating(stmt)) {
      return true;
    }
  }
  return false;
}

/**
 * 使用 SQLite 双引号规则安全转义表名/视图名标识符。
 */
export function quoteSqliteIdentifier(identifier: string): string {
  const trimmed = identifier.trim();
  if (!trimmed || trimmed.includes("\0")) {
    throw new Error("无效的表名标识符");
  }
  return `"${trimmed.replaceAll('"', '""')}"`;
}

export function buildSqliteTableInfoSql(tableName: string): string {
  return `PRAGMA table_info(${quoteSqliteIdentifier(tableName)});`;
}

export function buildSqlitePreviewTableSql(tableName: string, limit = 100): string {
  const safeLimit = clampQueryLimit(limit);
  return `SELECT * FROM ${quoteSqliteIdentifier(tableName)} LIMIT ${safeLimit};`;
}

function clampQueryLimit(limit: number | undefined): number {
  if (typeof limit !== "number" || !Number.isFinite(limit)) {
    return DEFAULT_DB_QUERY_LIMIT;
  }
  return Math.max(1, Math.min(MAX_DB_QUERY_LIMIT, Math.trunc(limit)));
}

function clampTimeoutMs(timeoutMs: number | undefined): number {
  if (typeof timeoutMs !== "number" || !Number.isFinite(timeoutMs)) {
    return DEFAULT_DB_TIMEOUT_MS;
  }
  return Math.max(1_000, Math.min(600_000, Math.trunc(timeoutMs)));
}

function formatError(err: unknown): string {
  if (err instanceof Error && err.message) {
    return err.message;
  }
  return String(err ?? "未知数据库错误");
}

function isPlainObject(value: unknown): value is Record<string, JsonValue> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function numberOrNull(value: unknown): number | null {
  return typeof value === "number" && Number.isFinite(value) ? value : null;
}

export function normalizeDbQueryResult(
  raw: JsonValue,
  fallbackDriver: string,
  sql: string,
  executedAt: number,
): DatabaseQueryResult {
  if (isPlainObject(raw)) {
    const driver = typeof raw.driver === "string" && raw.driver ? raw.driver : fallbackDriver;
    const elapsedMs = numberOrNull(raw.elapsed_ms);

    if (Array.isArray(raw.columns) && Array.isArray(raw.rows)) {
      const columns = raw.columns.map((col) => String(col ?? ""));
      const rows = raw.rows.map((row) =>
        Object.freeze(Array.isArray(row) ? [...row] : [row]),
      );
      const rowCount = numberOrNull(raw.row_count) ?? rows.length;
      return Object.freeze({
        kind: "rows",
        driver,
        columns: Object.freeze(columns),
        rows: Object.freeze(rows),
        rowCount,
        rowsAffected: null,
        truncated: Boolean(raw.truncated),
        elapsedMs,
        rawResult: null,
        sql,
        executedAt,
      });
    }

    if (typeof raw.rows_affected === "number" && Number.isFinite(raw.rows_affected)) {
      return Object.freeze({
        kind: "affected",
        driver,
        columns: Object.freeze([]),
        rows: Object.freeze([]),
        rowCount: 0,
        rowsAffected: raw.rows_affected,
        truncated: false,
        elapsedMs,
        rawResult: null,
        sql,
        executedAt,
      });
    }

    return Object.freeze({
      kind: "raw",
      driver,
      columns: Object.freeze([]),
      rows: Object.freeze([]),
      rowCount: 0,
      rowsAffected: null,
      truncated: false,
      elapsedMs,
      rawResult: raw,
      sql,
      executedAt,
    });
  }

  return Object.freeze({
    kind: "raw",
    driver: fallbackDriver,
    columns: Object.freeze([]),
    rows: Object.freeze([]),
    rowCount: 0,
    rowsAffected: null,
    truncated: false,
    elapsedMs: null,
    rawResult: raw,
    sql,
    executedAt,
  });
}

function loadRecentPaths(storage: StorageLike | null, maxRecentPaths: number): string[] {
  const raw = readJson<unknown>(storage, RECENT_DB_PATHS_STORAGE_KEY, []);
  if (!Array.isArray(raw)) {
    return [];
  }
  const deduped: string[] = [];
  for (const item of raw) {
    if (typeof item !== "string") continue;
    const trimmed = item.trim();
    if (!trimmed || deduped.includes(trimmed)) continue;
    deduped.push(trimmed);
    if (deduped.length >= maxRecentPaths) break;
  }
  return deduped;
}

function createDefaultDatabaseIpcPort(): DatabaseIpcPort {
  return {
    dbQuery: (args) =>
      ipc.db.query({
        driver: args.driver,
        url: args.url,
        query: args.query,
        limit: args.limit ?? null,
        readOnly: args.readOnly ?? null,
        timeoutMs: args.timeoutMs ?? null,
      }),
  };
}

export function createDatabaseStore(options: CreateDatabaseStoreOptions = {}): DatabaseStore {
  const port = options.port ?? createDefaultDatabaseIpcPort();
  const storage = resolveBrowserStorage(options.storage);
  const desktopRuntime =
    options.isDesktopRuntime !== undefined
      ? options.isDesktopRuntime
      : options.port !== undefined || detectDatabaseDesktopRuntime();
  const maxRecentPaths = Math.max(1, options.maxRecentPaths ?? MAX_RECENT_DB_PATHS);
  const maxHistory = Math.max(1, options.maxHistory ?? MAX_DB_HISTORY);
  const now = options.now ?? (() => Date.now());

  const disposables = new DisposableStore();
  const listeners = new Set<() => void>();

  let recentPaths: string[] = loadRecentPaths(storage, maxRecentPaths);
  let dbPath = (options.initialDbPath ?? recentPaths[0] ?? "").trim();
  let driver = (options.initialDriver ?? DEFAULT_DB_DRIVER).trim().toLowerCase() || DEFAULT_DB_DRIVER;
  let sql = options.initialSql ?? LIST_SQLITE_TABLES_SQL;
  let limit = clampQueryLimit(options.initialLimit);
  let history: DatabaseHistoryEntry[] = [];
  let historySeq = 1;
  let loading = false;
  let result: DatabaseQueryResult | null = null;
  let lastError: string | null = null;
  let pendingConfirmation: PendingMutationConfirm | null = null;
  let disposed = false;

  function buildSnapshot(): DatabaseStoreSnapshot {
    return Object.freeze({
      desktopRuntime,
      dbPath,
      driver,
      sql,
      limit,
      recentPaths: Object.freeze([...recentPaths]),
      history: Object.freeze([...history]),
      loading,
      result,
      lastError,
      pendingConfirmation: pendingConfirmation ? Object.freeze({ ...pendingConfirmation }) : null,
    });
  }

  let snapshot: DatabaseStoreSnapshot = buildSnapshot();

  function emit(): void {
    if (disposed) return;
    snapshot = buildSnapshot();
    for (const listener of listeners) {
      listener();
    }
  }

  function persistRecentPaths(): void {
    writeJson(storage, RECENT_DB_PATHS_STORAGE_KEY, recentPaths);
  }

  function recordRecentPath(rawPath: string): void {
    const trimmed = rawPath.trim();
    if (!trimmed) return;
    recentPaths = [trimmed, ...recentPaths.filter((p) => p !== trimmed)].slice(0, maxRecentPaths);
    persistRecentPaths();
  }

  function pushHistory(entry: Omit<DatabaseHistoryEntry, "id">): void {
    history = [
      Object.freeze({
        id: historySeq,
        ...entry,
      }),
      ...history,
    ].slice(0, maxHistory);
    historySeq += 1;
  }

  disposables.add({
    dispose() {
      disposed = true;
      listeners.clear();
    },
  });

  async function executeQuery(
    execOptions: ExecuteDatabaseQueryOptions = {},
  ): Promise<DatabaseQueryResult | null> {
    if (disposed) return null;

    if (!desktopRuntime) {
      pendingConfirmation = null;
      lastError = PREVIEW_NOT_CONNECTED_MESSAGE;
      emit();
      return null;
    }

    const targetPath = (execOptions.path ?? dbPath).trim();
    const targetDriver =
      (execOptions.driver ?? driver).trim().toLowerCase() || DEFAULT_DB_DRIVER;
    const targetSql = (execOptions.sql ?? sql).trim();
    const targetLimit = clampQueryLimit(execOptions.limit ?? limit);
    const targetTimeoutMs = clampTimeoutMs(execOptions.timeoutMs);

    if (!targetPath) {
      pendingConfirmation = null;
      lastError = "请先填写或选择数据库文件路径";
      emit();
      return null;
    }

    if (!targetSql) {
      pendingConfirmation = null;
      lastError = "请输入要执行的 SQL 查询语句";
      emit();
      return null;
    }

    // 同步当前编辑状态，确保 UI 展示与实际执行的 SQL/路径一致
    if (execOptions.path !== undefined) dbPath = targetPath;
    if (execOptions.driver !== undefined) driver = targetDriver;
    if (execOptions.sql !== undefined) sql = execOptions.sql;

    const isSqlLike =
      targetDriver !== "redis" && targetDriver !== "mongodb" && targetDriver !== "elastic";
    const needsConfirm = isSqlLike && isMutatingSql(targetSql);

    if (needsConfirm && !execOptions.confirmed) {
      pendingConfirmation = {
        path: targetPath,
        driver: targetDriver,
        sql: targetSql,
        limit: targetLimit,
        timeoutMs: targetTimeoutMs,
      };
      lastError = null;
      emit();
      return null;
    }

    pendingConfirmation = null;
    loading = true;
    lastError = null;
    emit();

    const executedAt = now();
    try {
      const raw = await port.dbQuery({
        driver: targetDriver,
        url: targetPath,
        query: targetSql,
        limit: targetLimit,
        readOnly: !execOptions.confirmed,
        timeoutMs: targetTimeoutMs,
      });

      const normalized = normalizeDbQueryResult(raw, targetDriver, targetSql, executedAt);
      recordRecentPath(targetPath);
      pushHistory({
        path: targetPath,
        driver: targetDriver,
        sql: targetSql,
        executedAt,
        elapsedMs: normalized.elapsedMs,
        rowCount: normalized.kind === "rows" ? normalized.rowCount : null,
        rowsAffected: normalized.kind === "affected" ? normalized.rowsAffected : null,
        ok: true,
        error: null,
      });

      result = normalized;
      loading = false;
      lastError = null;
      emit();
      return normalized;
    } catch (err) {
      const message = formatError(err);
      pushHistory({
        path: targetPath,
        driver: targetDriver,
        sql: targetSql,
        executedAt,
        elapsedMs: null,
        rowCount: null,
        rowsAffected: null,
        ok: false,
        error: message,
      });

      result = null;
      loading = false;
      lastError = message;
      emit();
      return null;
    }
  }

  return {
    subscribe(listener: () => void): () => void {
      if (disposed) {
        return () => {};
      }
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    getSnapshot(): DatabaseStoreSnapshot {
      return snapshot;
    },
    setDbPath(path: string): void {
      if (disposed) return;
      dbPath = path;
      emit();
    },
    setDriver(nextDriver: string): void {
      if (disposed) return;
      driver = nextDriver.trim().toLowerCase() || DEFAULT_DB_DRIVER;
      emit();
    },
    setSql(nextSql: string): void {
      if (disposed) return;
      sql = nextSql;
      if (pendingConfirmation && pendingConfirmation.sql !== nextSql.trim()) {
        pendingConfirmation = null;
      }
      emit();
    },
    setLimit(nextLimit: number): void {
      if (disposed) return;
      limit = clampQueryLimit(nextLimit);
      emit();
    },
    reportError(error: unknown): void {
      if (disposed) return;
      lastError = formatError(error);
      emit();
    },
    clearError(): void {
      if (disposed || lastError === null) return;
      lastError = null;
      emit();
    },
    addRecentPath(path: string): void {
      if (disposed) return;
      const trimmed = path.trim();
      if (!trimmed) return;
      recordRecentPath(trimmed);
      emit();
    },
    removeRecentPath(path: string): void {
      if (disposed) return;
      const trimmed = path.trim();
      const next = recentPaths.filter((item) => item !== trimmed);
      if (next.length === recentPaths.length) return;
      recentPaths = next;
      persistRecentPaths();
      emit();
    },
    clearHistory(): void {
      if (disposed) return;
      history = [];
      emit();
    },
    executeQuery,
    async confirmPendingQuery(): Promise<DatabaseQueryResult | null> {
      if (disposed || !pendingConfirmation) return null;
      const pending = pendingConfirmation;
      return executeQuery({
        path: pending.path,
        driver: pending.driver,
        sql: pending.sql,
        limit: pending.limit,
        timeoutMs: pending.timeoutMs,
        confirmed: true,
      });
    },
    cancelPendingQuery(): void {
      if (disposed || !pendingConfirmation) return;
      pendingConfirmation = null;
      emit();
    },
    async listTables(): Promise<DatabaseQueryResult | null> {
      return executeQuery({ sql: LIST_SQLITE_TABLES_SQL });
    },
    async inspectTable(tableName: string): Promise<DatabaseQueryResult | null> {
      try {
        const tableInfoSql = buildSqliteTableInfoSql(tableName);
        return executeQuery({ sql: tableInfoSql });
      } catch (err) {
        lastError = formatError(err);
        emit();
        return null;
      }
    },
    async previewTable(tableName: string, previewLimit = 100): Promise<DatabaseQueryResult | null> {
      try {
        const previewSql = buildSqlitePreviewTableSql(tableName, previewLimit);
        return executeQuery({ sql: previewSql });
      } catch (err) {
        lastError = formatError(err);
        emit();
        return null;
      }
    },
    dispose(): void {
      disposables.dispose();
    },
  };
}
