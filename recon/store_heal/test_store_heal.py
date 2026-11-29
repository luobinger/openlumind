import os, sqlite3, sys, tempfile
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import store_heal as S

def _good_db():
    d = tempfile.mkdtemp(prefix="sh.")
    p = os.path.join(d, "good.sqlite3")
    con = sqlite3.connect(p)
    con.execute("CREATE TABLE t(id INTEGER PRIMARY KEY, v TEXT)")
    con.executemany("INSERT INTO t(v) VALUES(?)", [("a",), ("b",), ("c",)])
    con.commit(); con.close()
    return p

def test_good_db_heals():
    p = _good_db()
    assert S.integrity_check(p) == ["ok"]
    r = S.heal(p)
    assert r["ok"] is True and r["vacuumed"] is True

def test_corrupt_db_reports_not_ok_without_vacuum():
    d = tempfile.mkdtemp(prefix="shc.")
    p = os.path.join(d, "bad.sqlite3")
    open(p, "wb").write(b"this is definitely not a sqlite database header" * 50)
    r = S.heal(p)
    assert r["ok"] is False and r["vacuumed"] is False
    assert any("error" in x.lower() or "not a database" in x.lower() for x in r["integrity"]), r

if __name__ == "__main__":
    fs=[v for k,v in sorted(globals().items()) if k.startswith("test_")]
    for f in fs: f(); print("PASS", f.__name__)
    print(f"\n{len(fs)}/{len(fs)} passed")
