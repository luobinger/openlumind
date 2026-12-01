# The database workbench (Michael Premium)
Use Tools → Michael Premium to save database connections, browse tables, edit rows, write SQL and watch server sessions; which databases it supports; how production databases are protected; and how to have the assistant query a database.

On this page - Opening the workbench
- Supported databases
- Adding a connection
- Browsing tables and editing rows
- Writing SQL
- The server view
- Protecting production databases
- Having the assistant query a database
Michael Premium is the database workbench built into the app: saved connections, browsing tables and views, editing rows directly, writing SQL, and seeing the sessions running on a server. This page shows how to use it, and how to have the assistant query a database for you.

Despite the name, nothing has to be unlocked or bought to use it; only its built-in AI helper calls a model, billed as usual for the model you have selected.

## #Opening the workbench

- Choose Tools → Michael Premium, or search for "Michael Premium" in the command palette. In the Editor layout the top toolbar also has a database button (its tooltip reads "Michael Premium — Database Tool"); the Agents layout has no such button, so use the menu or the command palette. The workbench fills the window below the title bar; press Esc or the close button at its top right to leave.

- Open a SQLite database file from the file tree: .sqlite, .sqlite3, .db3 and .sdb go straight to the workbench; a .db file is first tried as text and goes to the workbench when it turns out to be a binary database. In that case the workbench appears in an editor tab.

## #Supported databases

TypeNotesSQLiteLocal files. `.db` and `.sqlite` files in the workspace are listed automatically in the workspace section on the leftMySQL, MariaDBMySQL-compatible systems such as TiDB and OceanBase work tooPostgreSQLCompatible systems such as CockroachDB, TimescaleDB, Supabase and Neon work tooSQL ServerSelf-signed certificates are trusted by default; add `?encrypt=off` to a connection string to turn encryption offMongoDB`mongodb+srv://` is supportedRedisCompatible stores such as Valkey and KeyDB work too; there are no tables, so you type commands in a query tabClickHouseThrough its HTTP interfaceElasticsearchOpenSearch works too
DuckDB, Access, dBase and MySQL table files are recognised but can't be browsed as files; connect to the matching database server to see their data.

## #Adding a connection
- Start a new connectionUse the new-connection button in the workbench toolbar, or the one under your saved connections on the left.
- Pick the type and name itChoose the database type, give it a name (say, "Orders · production"), and optionally a group — connections in the same group are listed together.
- Mark its environmentChoose development, test, staging, production, or leave it unmarked. A connection marked production gets an extra confirmation before any statement that changes data (see below).
- Fill in the address and accountHost and port, user name, password; the database can be left empty and chosen after connecting. You can also switch to pasting a whole connection string. For SQLite, give the file's absolute path.
- OptionsTick SSL / TLS or read-only connection as needed; MongoDB also offers SRV (Atlas).
- Test and saveTest the connection, then save and connect.
Connection details, passwords included, are stored on this computer only. To change one, select it and edit it; the dialog can also duplicate it or delete it — deleting removes only the saved connection, never the database itself.

## #Browsing tables and editing rows

- Select a connection on the left and the middle shows its objects: switch between tables, views and functions; each row shows the row and column counts. Systems with several databases or schemas, such as MySQL and PostgreSQL, let you switch database and schema on the left.

- Double-click a table to open it in a tab, with views for data, structure, indexes, foreign keys and DDL (MongoDB and Elasticsearch have only the first two).

- Data: type a WHERE condition in the filter box and press Enter (a JSON condition for MongoDB); click a column header to sort; page through at 50 to 2,000 rows per page, and use Σ to count all rows. Export copies the current data as CSV, JSON, Markdown or INSERT statements, or saves it as a CSV or JSON file.

- Editing: double-click a cell to change it, add rows, delete rows. Changes are collected first; saving shows you the SQL that will run and executes it statement by statement after you confirm. If one statement fails it stops there, and the ones already run are not rolled back. Discarding throws away unsaved changes.

Only **tables with a primary key** can be edited this way (tables in an opened SQLite file can too). Views, read-only connections and tables without a primary key can't be edited directly — use SQL.

## #Writing SQL

With a connection selected, start a new query (⌘CtrlN):

ActionShortcutRun — if something is selected, only the selection runs⌘Ctrl↩EnterExplain plan⌘CtrlEFormat⌘Ctrl⇧ShiftF

- Separate several statements with semicolons; each statement's result gets its own tab.

- A row limit caps what comes back: 100, 500, 1,000 or 2,000 rows.

- Completion knows the database's SQL dialect and the current tables and columns.

- History lists the statements you have run; click one to put it back in the editor, and use the pin to save the editor's SQL as a snippet.

- The AI helper can generate SQL, explain it, optimise it or fix it. It uses the model you have selected and needs you to be signed in; it sends the table structure and the SQL in the editor, never the data in your tables. SQL in its reply can be put into the editor with one click.

## #The server view

The server view shows an overview of the database server and a list of its sessions or processes. Where the database supports it, you can end a session from there; the confirmation warns that the statement it is running will be interrupted and uncommitted work rolled back.

## #Protecting production databases

SituationWhat happensThe connection is marked read-onlyStatements that change the database never run; the result says soThe connection is marked productionStatements that change the database need confirming, and you must tick a box confirming you mean to run it in productionStatements that delete data or structure (DROP, TRUNCATE, ALTER … DROP, DELETE or UPDATE without WHERE, Redis FLUSHALL and the like)Always confirmed first, whatever the environment

## #Having the assistant query a database

In the chat, tell it which database to use, give it the connection string (for example `postgres://user:pass@host:5432/shop`), and say whether it may change data. It queries with its database tool, and the result appears as a table on the **Database** tool card.

- Supported: MySQL, MariaDB, PostgreSQL, SQLite, SQL Server, MongoDB, Redis, ClickHouse, Elasticsearch.

- By default a query times out after 20 seconds and returns at most 500 rows (up to 2,000 if asked).

- Connections saved in the workbench are not handed to the assistant; tell it in the chat which database to use.

- Read-only queries never ask. Statements that change data ask first when Approve before changes is on; DROP, TRUNCATE, ALTER, GRANT, REVOKE, DELETE or UPDATE without WHERE, Redis FLUSHALL and the like are titled "⚠️ Destructive database operation. Run it?" and must be confirmed every time, with no option to always allow them for the session.

- In Ask and Plan modes it can only run queries that don't change data.

 [Approvals When statements that change data ask you first](/en/docs/approvals)[Tools Every tool the assistant has](/en/docs/tools)[Office files and archives Other files the editor can open](/en/docs/office-files)[Ask, Agent and Plan Ask and Plan modes are read-only](/en/docs/agent-modes)
