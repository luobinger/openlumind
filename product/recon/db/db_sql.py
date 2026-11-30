"""Port of pure SQL-command analysis from mdo v0.14.7 `db.rs`.

- normalize_driver: alias -> concrete backend.
- strip_sql_literals: remove '...' "..." `...` -- # /* */ so data words don't fool the verb check.
- statement_mutates(driver, q): does this statement/command modify the DB? (read-only guard)
- split_args: quote-aware whitespace split (redis args).

Verify: python test_db_sql.py  (replays the 18-case read-only guard matrix).
"""
from __future__ import annotations
import json


def normalize_driver(d):
    d = d.strip().lower()
    m = {"mariadb": "mysql", "tidb": "mysql", "oceanbase": "mysql", "doris": "mysql", "starrocks": "mysql",
         "postgresql": "postgres", "cockroach": "postgres", "cockroachdb": "postgres", "timescale": "postgres",
         "timescaledb": "postgres", "supabase": "postgres", "neon": "postgres", "redshift": "postgres",
         "greenplum": "postgres", "yugabyte": "postgres", "opengauss": "postgres",
         "valkey": "redis", "keydb": "redis", "dragonfly": "redis", "kvrocks": "redis", "garnet": "redis",
         "mssql": "mssql", "sqlserver": "mssql", "azuresql": "mssql", "sql-server": "mssql",
         "mongo": "mongodb", "mongodb": "mongodb", "documentdb": "mongodb", "ferretdb": "mongodb", "cosmosdb": "mongodb",
         "clickhouse": "clickhouse", "ch": "clickhouse",
         "elastic": "elastic", "elasticsearch": "elastic", "opensearch": "elastic", "es": "elastic"}
    return m.get(d, d)


def strip_sql_literals(q):
    b = list(q)
    out = []
    i = 0
    n = len(b)
    while i < n:
        c = b[i]
        nxt = b[i + 1] if i + 1 < n else "\0"
        if (c == "-" and nxt == "-") or c == "#":
            while i < n and b[i] != "\n":
                i += 1
            continue
        if c == "/" and nxt == "*":
            i += 2
            while i + 1 < n and not (b[i] == "*" and b[i + 1] == "/"):
                i += 1
            i += 2
            out.append(" ")
            continue
        if c in ("'", '"', "`"):
            i += 1
            while i < n:
                if b[i] == "\\" and c != "`":
                    i += 2
                    continue
                if b[i] == c:
                    if i + 1 < n and b[i + 1] == c:
                        i += 2
                        continue
                    break
                i += 1
            i += 1
            out.append(" ")
            continue
        out.append(c)
        i += 1
    return "".join(out)


def _words(code):
    cur = ""
    res = []
    for ch in code:
        if ch.isalnum() or ch == "_":
            cur += ch
        else:
            if cur:
                res.append(cur); cur = ""
    if cur:
        res.append(cur)
    return res


def statement_mutates(driver, q):
    raw = q.strip()
    driver = normalize_driver(driver)
    if driver == "redis":
        verb = (raw.split()[0].upper() if raw.split() else "")
        return verb not in {
            "GET","MGET","HGET","HGETALL","HMGET","HKEYS","HVALS","HLEN","HEXISTS","KEYS","SCAN",
            "SSCAN","HSCAN","ZSCAN","EXISTS","TYPE","TTL","PTTL","LLEN","LRANGE","LINDEX","SMEMBERS",
            "SCARD","SISMEMBER","ZRANGE","ZREVRANGE","ZCARD","ZSCORE","ZRANGEBYSCORE","STRLEN","INFO",
            "PING","DBSIZE","TIME","ECHO","CLIENT","CONFIG","OBJECT","MEMORY","RANDOMKEY","GETRANGE",
            "BITCOUNT","PFCOUNT","XRANGE","XLEN","XINFO","SELECT"}
    if driver == "mongodb":
        try:
            v = json.loads(raw)
            cmd = next(iter(v.keys())).lower() if isinstance(v, dict) and v else ""
        except Exception:  # noqa: BLE001
            cmd = ""
        return cmd not in {"find","aggregate","count","distinct","listcollections","listdatabases",
                           "listindexes","dbstats","collstats","buildinfo","ping","hello","ismaster",
                           "serverstatus","explain","getmore","","connectionstatus"}
    if driver == "elastic":
        verb = (raw.split()[0].upper() if raw.split() else "")
        return not (verb == "GET" or verb == "HEAD")
    code = strip_sql_literals(raw).upper()
    words = _words(code)
    first = words[0] if words else ""
    read_head = first in {"SELECT","SHOW","PRAGMA","EXPLAIN","DESCRIBE","DESC","VALUES","TABLE","WITH","EXISTS","CHECK"}
    if not read_head:
        return True
    if first in ("WITH", "EXPLAIN"):
        return any(w in {"INSERT","UPDATE","DELETE","MERGE","REPLACE","DROP","TRUNCATE","ALTER","CREATE"} for w in words)
    return first == "PRAGMA" and "=" in code


def split_args(s):
    out = []
    cur = ""
    quote = None
    for ch in s:
        if quote is not None:
            if ch == quote:
                quote = None
            else:
                cur += ch
        else:
            if ch in ('"', "'"):
                quote = ch
            elif ch.isspace():
                if cur:
                    out.append(cur); cur = ""
            else:
                cur += ch
    if cur:
        out.append(cur)
    return out
