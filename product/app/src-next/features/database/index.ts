/**
 * features/database 对外聚合导出入口。
 */

export {
  buildSqlitePreviewTableSql,
  buildSqliteTableInfoSql,
  createDatabaseStore,
  DEFAULT_DB_DRIVER,
  DEFAULT_DB_QUERY_LIMIT,
  DEFAULT_DB_TIMEOUT_MS,
  detectDatabaseDesktopRuntime,
  isMutatingSql,
  LIST_SQLITE_TABLES_SQL,
  MAX_DB_HISTORY,
  MAX_DB_QUERY_LIMIT,
  MAX_RECENT_DB_PATHS,
  normalizeDbQueryResult,
  PREVIEW_NOT_CONNECTED_MESSAGE,
  quoteSqliteIdentifier,
  RECENT_DB_PATHS_STORAGE_KEY,
  stripSqlLiteralsAndComments,
  type CreateDatabaseStoreOptions,
  type DatabaseHistoryEntry,
  type DatabaseIpcPort,
  type DatabaseQueryArgs,
  type DatabaseQueryResult,
  type DatabaseResultKind,
  type DatabaseStore,
  type DatabaseStoreSnapshot,
  type ExecuteDatabaseQueryOptions,
  type PendingMutationConfirm,
} from "./dbStore";

export { DatabasePanel, type DatabasePanelProps } from "./DatabasePanel";
