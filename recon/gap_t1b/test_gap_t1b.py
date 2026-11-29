import hashlib, os, sys, tempfile
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import gap_t1b as G

def _mk(files):
    d = tempfile.mkdtemp(prefix="g1b.")
    for rel, data in files.items():
        p = os.path.join(d, rel); os.makedirs(os.path.dirname(p), exist_ok=True) if os.path.dirname(p) else None
        open(p, "wb").write(data)
    return d

def test_project_sync_manifest():
    d = _mk({"b.txt": b"BBB", "a.txt": b"A"})
    m = G.collect_manifest(d, ["b.txt", "a.txt"])
    assert [e["rel"] for e in m] == ["a.txt", "b.txt"]
    assert m[0]["sha256"] == hashlib.sha256(b"A").hexdigest() and m[0]["size"] == 1
    dsc = G.describe(m)
    assert dsc["count"] == 2 and dsc["total_bytes"] == 4

def test_lan_transfer():
    assert G.pairing_code(42) == "000042"
    assert len(G.pairing_code(1234567)) == 6
    assert G.chunk_ranges(10, 4) == [(0,4),(4,8),(8,10)]
    assert G.chunk_ranges(0, 4) == []

def test_ui_diff():
    d = G.diff_nodes({"a":1,"b":2}, {"b":3,"c":4})
    assert d["added"] == {"c":4} and d["removed"] == {"a":1} and d["changed"] == {"b":{"from":2,"to":3}}

def test_model_records():
    d = _mk({"a.json": b'{"id":"ma","model":"gpt"}', "b.json": b'{"model":"x"}'})
    recs = G.scan_records(d)
    ids = {r["id"]: r["model"] for r in recs}
    assert ids["ma"] == "gpt" and ids["b"] == "x"
    plan = G.plan_export(["a","b"], ["b","c"])
    assert plan == {"added":["c"], "removed":["a"], "kept":["b"]}

def test_setup_sync_bundle():
    d = _mk({"settings.json": b'{"x":1}', "editor.json": b'{}'})
    m = G.bundle_manifest(d, ["settings.json", "editor.json"])
    assert [e["rel"] for e in m] == ["editor.json", "settings.json"]
    assert m[0]["sha256"] == hashlib.sha256(b"{}").hexdigest()

if __name__ == "__main__":
    fs=[v for k,v in sorted(globals().items()) if k.startswith("test_")]
    for f in fs: f(); print("PASS", f.__name__)
    print(f"\n{len(fs)}/{len(fs)} passed")
