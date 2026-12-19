import { describe, test } from "node:test";
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { register } from "tsx/esm/api";

register();

const APP_ROOT = fileURLToPath(new URL("../", import.meta.url));

const {
  buildSqlitePreviewTableSql,
  buildSqliteTableInfoSql,
  createDatabaseStore,
  isMutatingSql,
  LIST_SQLITE_TABLES_SQL,
  PREVIEW_NOT_CONNECTED_MESSAGE,
  quoteSqliteIdentifier,
  RECENT_DB_PATHS_STORAGE_KEY,
} = await import("../src-next/features/database/dbStore.ts");

const { MemoryStorage } = await import("../src-next/core/storage/safeStorage.ts");

function createMockDatabasePort(handler) {
  const calls = [];
  const port = {
    async dbQuery(args) {
      calls.push(args);
      if (handler) {
        return handler(args, calls.length);
      }
      return {
        driver: args.driver,
        columns: ["id", "name"],
        rows: [
          [1, "alpha"],
          [2, null],
        ],
        row_count: 2,
        truncated: false,
        elapsed_ms: 4,
      };
    },
  };
  return { port, calls };
}

describe("P5-1 isMutatingSql read/write classification", () => {
  test("classifies read-only statements as non-mutating", () => {
    const readCases = [
      "",
      "   \n\t  ",
      "-- comment only",
      "/* block comment only */",
      "SELECT * FROM users;",
      "  select id, name from users where name = 'DROP TABLE users'  ",
      "SELECT 'DELETE FROM t; -- fake' AS note, \"INSERT\" FROM t",
      "SELECT 1 /* ; DROP TABLE t */ FROM dual",
      "SELECT 'escaped ''quote'' DROP TABLE t' AS txt",
      "PRAGMA table_info(users)",
      "PRAGMA table_info(\"my table\")",
      "EXPLAIN QUERY PLAN SELECT * FROM users",
      "WITH cte AS (SELECT id FROM users) SELECT * FROM cte",
      "SHOW TABLES",
      "DESCRIBE users",
      "DESC users",
      "SELECT 1; SELECT 2;",
    ];
    for (const sql of readCases) {
      assert.equal(isMutatingSql(sql), false, `Expected read-only: ${JSON.stringify(sql)}`);
    }
  });

  test("classifies mutating statements and bypass attempts as mutating", () => {
    const writeCases = [
      "INSERT INTO users VALUES (1, 'a')",
      "update users set name = 'b'",
      "DeLeTe FrOm users WHERE id = 1",
      "DROP TABLE users",
      "ALTER TABLE users ADD COLUMN age INT",
      "CREATE TABLE foo (id INT)",
      "TRUNCATE TABLE users",
      "REPLACE INTO users VALUES (1, 'a')",
      "VACUUM",
      "ATTACH DATABASE 'other.db' AS other",
      "DETACH DATABASE other",
      "REINDEX",
      "/* leading comment */ DELETE FROM users",
      "-- line comment\nDROP TABLE users",
      "# hash comment\nUPDATE users SET x = 1",
      "SELECT 1; DROP TABLE users;",
      "SELECT 1; -- safe\nINSERT INTO audit VALUES (1)",
      "WITH d AS (DELETE FROM users RETURNING id) SELECT * FROM d",
      "WITH ins AS (INSERT INTO logs VALUES ('x')) SELECT 1",
      "EXPLAIN ANALYZE DELETE FROM users WHERE id = 1",
      "PRAGMA journal_mode = WAL",
      "pragma foreign_keys = off",
    ];
    for (const sql of writeCases) {
      assert.equal(isMutatingSql(sql), true, `Expected mutating: ${JSON.stringify(sql)}`);
    }
  });

  test("quotes SQLite identifiers safely and rejects invalid names", () => {
    assert.equal(quoteSqliteIdentifier("users"), '"users"');
    assert.equal(quoteSqliteIdentifier('weird"name'), '"weird""name"');
    assert.equal(buildSqliteTableInfoSql("items"), 'PRAGMA table_info("items");');
    assert.equal(buildSqlitePreviewTableSql("items", 25), 'SELECT * FROM "items" LIMIT 25;');
    assert.throws(() => quoteSqliteIdentifier(""));
    assert.throws(() => quoteSqliteIdentifier("   "));
    assert.throws(() => quoteSqliteIdentifier("bad\0name"));
  });
});

describe("P5-1 dbStore execution, confirmation, history, and recent paths", () => {
  test("executes SELECT query, normalizes result, persists recent path, and records history", async () => {
    const storage = new MemoryStorage();
    const { port, calls } = createMockDatabasePort(() => ({
      driver: "sqlite",
      columns: ["id", "name", "score"],
      rows: [
        [1, "alice", 9.5],
        [2, "bob", null],
      ],
      row_count: 2,
      truncated: true,
      elapsed_ms: 12,
    }));
    const store = createDatabaseStore({
      port,
      storage,
      isDesktopRuntime: true,
      initialDbPath: "/data/app.sqlite",
      now: () => 1700000000000,
    });

    let notifications = 0;
    const unsub = store.subscribe(() => {
      notifications += 1;
    });

    const result = await store.executeQuery({ sql: "SELECT id, name, score FROM t", limit: 100 });
    assert.ok(result);
    assert.equal(result.kind, "rows");
    assert.deepEqual(result.columns, ["id", "name", "score"]);
    assert.equal(result.rowCount, 2);
    assert.equal(result.truncated, true);
    assert.equal(result.elapsedMs, 12);
    assert.equal(calls.length, 1);
    assert.deepEqual(calls[0], {
      driver: "sqlite",
      url: "/data/app.sqlite",
      query: "SELECT id, name, score FROM t",
      limit: 100,
      readOnly: true,
      timeoutMs: 20_000,
    });

    const snap = store.getSnapshot();
    assert.equal(snap.lastError, null);
    assert.equal(snap.loading, false);
    assert.deepEqual(snap.recentPaths, ["/data/app.sqlite"]);
    assert.deepEqual(JSON.parse(storage.getItem(RECENT_DB_PATHS_STORAGE_KEY)), [
      "/data/app.sqlite",
    ]);
    assert.equal(snap.history.length, 1);
    assert.equal(snap.history[0].ok, true);
    assert.equal(snap.history[0].rowCount, 2);
    assert.ok(notifications >= 2);

    unsub();
    store.dispose();
  });

  test("requires confirmation before mutating SQL and passes readOnly=false after confirm", async () => {
    const { port, calls } = createMockDatabasePort(() => ({
      driver: "sqlite",
      rows_affected: 3,
      elapsed_ms: 5,
      ok: true,
    }));
    const store = createDatabaseStore({
      port,
      storage: new MemoryStorage(),
      isDesktopRuntime: true,
      initialDbPath: "/data/app.sqlite",
    });

    const blocked = await store.executeQuery({ sql: "DELETE FROM temp_items WHERE expired = 1" });
    assert.equal(blocked, null);
    assert.equal(calls.length, 0);
    assert.ok(store.getSnapshot().pendingConfirmation);

    // Editing SQL clears stale pending confirmation
    store.setSql("DELETE FROM temp_items WHERE id = 99");
    assert.equal(store.getSnapshot().pendingConfirmation, null);

    // Re-trigger confirmation and cancel
    await store.executeQuery();
    assert.ok(store.getSnapshot().pendingConfirmation);
    store.cancelPendingQuery();
    assert.equal(store.getSnapshot().pendingConfirmation, null);
    assert.equal(calls.length, 0);

    // Trigger and confirm
    await store.executeQuery();
    assert.ok(store.getSnapshot().pendingConfirmation);
    const executed = await store.confirmPendingQuery();
    assert.ok(executed);
    assert.equal(executed.kind, "affected");
    assert.equal(executed.rowsAffected, 3);
    assert.equal(calls.length, 1);
    assert.equal(calls[0].readOnly, false);
    assert.equal(store.getSnapshot().pendingConfirmation, null);
    assert.equal(store.getSnapshot().history[0].rowsAffected, 3);

    store.dispose();
  });

  test("passes real backend errors through without faking rows", async () => {
    const { port } = createMockDatabasePort(async () => {
      throw new Error("查询出错: no such table: missing_table");
    });
    const store = createDatabaseStore({
      port,
      storage: new MemoryStorage(),
      isDesktopRuntime: true,
      initialDbPath: "/data/app.sqlite",
    });

    const res = await store.executeQuery({ sql: "SELECT * FROM missing_table" });
    assert.equal(res, null);
    const snap = store.getSnapshot();
    assert.equal(snap.result, null);
    assert.equal(snap.loading, false);
    assert.match(snap.lastError, /no such table: missing_table/);
    assert.equal(snap.history.length, 1);
    assert.equal(snap.history[0].ok, false);
    assert.match(snap.history[0].error, /missing_table/);

    store.clearHistory();
    assert.equal(store.getSnapshot().history.length, 0);
    store.dispose();
  });

  test("deduplicates recent db paths in MRU order and supports removal", () => {
    const storage = new MemoryStorage({
      [RECENT_DB_PATHS_STORAGE_KEY]: JSON.stringify(["/a.db", "/b.db", "/a.db", "  "]),
    });
    const { port } = createMockDatabasePort();
    const store = createDatabaseStore({ port, storage, isDesktopRuntime: true });

    assert.deepEqual(store.getSnapshot().recentPaths, ["/a.db", "/b.db"]);
    store.addRecentPath("/c.db");
    store.addRecentPath("/b.db");
    assert.deepEqual(store.getSnapshot().recentPaths, ["/b.db", "/c.db", "/a.db"]);

    store.removeRecentPath("/c.db");
    assert.deepEqual(store.getSnapshot().recentPaths, ["/b.db", "/a.db"]);
    assert.deepEqual(JSON.parse(storage.getItem(RECENT_DB_PATHS_STORAGE_KEY)), ["/b.db", "/a.db"]);
    store.dispose();
  });

  test("listTables, inspectTable, and previewTable run real SQL queries", async () => {
    const { port, calls } = createMockDatabasePort();
    const store = createDatabaseStore({
      port,
      storage: new MemoryStorage(),
      isDesktopRuntime: true,
      initialDbPath: "/data/app.sqlite",
    });

    await store.listTables();
    await store.inspectTable('user"logs');
    await store.previewTable("orders", 50);

    assert.equal(calls.length, 3);
    assert.equal(calls[0].query, LIST_SQLITE_TABLES_SQL);
    assert.equal(calls[1].query, 'PRAGMA table_info("user""logs");');
    assert.equal(calls[2].query, 'SELECT * FROM "orders" LIMIT 50;');
    assert.equal(calls[0].readOnly, true);
    assert.equal(calls[1].readOnly, true);
    assert.equal(calls[2].readOnly, true);

    store.dispose();
  });

  test("honestly refuses execution in non-desktop preview runtime", async () => {
    const { port, calls } = createMockDatabasePort();
    const store = createDatabaseStore({
      port,
      storage: new MemoryStorage(),
      isDesktopRuntime: false,
      initialDbPath: "/data/app.sqlite",
    });

    const res = await store.executeQuery({ sql: "SELECT 1" });
    assert.equal(res, null);
    assert.equal(calls.length, 0);
    assert.equal(store.getSnapshot().lastError, PREVIEW_NOT_CONNECTED_MESSAGE);
    store.dispose();
  });
});

describe("P5-1 static wiring and visual token guards", () => {
  test("WindowFrame activates wb-db button without hardcoded disabled and keeps voice disabled", () => {
    const windowFrameSrc = readFileSync(
      join(APP_ROOT, "src-next", "app", "WindowFrame.tsx"),
      "utf8",
    );
    assert.equal(windowFrameSrc.includes("数据库工具尚未接入"), false);
    assert.match(windowFrameSrc, /className="wb-db"/);
    assert.match(windowFrameSrc, /data-ol-action="toggle-database"/);
    assert.match(windowFrameSrc, /databaseOpen\?:\s*boolean/);
    assert.match(windowFrameSrc, /onToggleDatabase\?:\s*\(\)\s*=>\s*void/);
    assert.match(windowFrameSrc, /onToggleDatabase\?\.\(\)/);
    // Ensure wb-db button element itself does not carry disabled
    const wbDbBlock = windowFrameSrc.match(/<button\b(?:(?!<button\b)[\s\S])*?className="wb-db"[^>]*>/);
    assert.ok(wbDbBlock, "Expected wb-db button in WindowFrame.tsx");
    assert.equal(/\bdisabled\b/.test(wbDbBlock[0]), false, "wb-db must not be disabled");

    const composerSrc = readFileSync(
      join(APP_ROOT, "src-next", "features", "chat", "ui", "ChatComposer.tsx"),
      "utf8",
    );
    assert.match(composerSrc, /<button\s+disabled\s+title="语音输入尚未接入"\s+className="wb-voice">/);
  });

  test("features/database has zero hardcoded hex colors, zero cross-feature imports, and pure TS store", () => {
    const dbDir = join(APP_ROOT, "src-next", "features", "database");
    for (const file of readdirSync(dbDir)) {
      const content = readFileSync(join(dbDir, file), "utf8");
      assert.equal(
        /#(?:[0-9a-fA-F]{3}|[0-9a-fA-F]{6}|[0-9a-fA-F]{8})\b/.test(content),
        false,
        `Hardcoded hex color found in features/database/${file}`,
      );
      assert.equal(
        /from\s+["'][^"']*features\/(?!database)/.test(content),
        false,
        `Cross-feature import found in features/database/${file}`,
      );
      if (file.endsWith(".ts")) {
        assert.equal(
          /from\s+["']@\/shared["']/.test(content),
          false,
          `Pure TS file features/database/${file} must not import @/shared barrel`,
        );
        assert.equal(
          /from\s+["']react["']/.test(content),
          false,
          `Pure TS file features/database/${file} must not import react`,
        );
      }
    }
  });
});
