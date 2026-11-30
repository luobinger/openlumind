import os, sys
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import db_sql as D

def test_read_only_guard_matrix():
    cases = [
        ("postgres","SELECT * FROM t",False),
        ("postgres","  with x as (select 1) select * from x",False),
        ("postgres","WITH d AS (DELETE FROM u RETURNING id) SELECT * FROM d",True),
        ("postgres","EXPLAIN ANALYZE DELETE FROM t WHERE a = 1",True),
        ("postgres","EXPLAIN SELECT 1",False),
        ("mysql","INSERT INTO audit VALUES ('drop table users')",True),
        ("mysql","SELECT 'delete from t' AS s",False),
        ("mysql","show tables",False),
        ("sqlite","PRAGMA table_info(t)",False),
        ("sqlite","PRAGMA journal_mode = WAL",True),
        ("mysql","UPDATE t SET a = 1",True),
        ("redis","GET k",False),
        ("redis","FLUSHALL",True),
        ("redis","hgetall h",False),
        ("mongodb",'{"find": "t"}',False),
        ("mongodb",'{"drop": "t"}',True),
        ("elastic","GET /_cat/indices",False),
        ("elastic","DELETE /idx",True),
    ]
    for drv,q,mut in cases:
        assert D.statement_mutates(drv,q) is mut, (drv,q,D.statement_mutates(drv,q))

def test_redis_args_split():
    assert D.split_args("GET key") == ["GET","key"]
    assert D.split_args('SET k "hello world"') == ["SET","k","hello world"]
    assert D.split_args("KEYS user:*") == ["KEYS","user:*"]

def test_normalize_driver():
    assert D.normalize_driver("MariaDB") == "mysql"
    assert D.normalize_driver("postgresql") == "postgres"
    assert D.normalize_driver("valkey") == "redis"
    assert D.normalize_driver("sqlite") == "sqlite"

if __name__ == "__main__":
    fs=[v for k,v in sorted(globals().items()) if k.startswith("test_")]
    for f in fs: f(); print("PASS", f.__name__)
    print(f"\n{len(fs)}/{len(fs)} passed")
