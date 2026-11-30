import os, sys
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import gap_t1c as G

def test_session_registry_ttl():
    r = G.SessionRegistry()
    r.put("a", 0, 10); r.put("b", 0, 10)
    assert r.list(0) == ["a", "b"]
    r.beat("a", 5, 10)
    assert r.list(12) == ["a"], "b expired at 10, a alive to 15"
    r.put("c", 12, 10)
    r.remove("b")
    assert r.list(12) == ["a", "c"]
    r.prune(20)
    assert r.list(20) == ["c"]
    j = r.to_json()
    assert j["sessionIds"] == ["c"] and "awakeUntil" in j
    assert G.SessionRegistry.from_json(j).to_json() == j

def test_term_tree():
    t = G.TermTree()
    t.open("t1")
    t.open("t2", parent="t1")
    t.open("t3")
    t.adopt("t3", "t1")
    assert t.running_ids() == ["t1", "t2", "t3"]
    assert t.descendants("t1") == ["t2", "t3"]
    t.close("t2")
    assert t.running_ids() == ["t1", "t3"]
    assert t.descendants("t1") == ["t3"]

def test_app_icons():
    k = G.icon_key("/Applications/Safari.app")
    assert len(k) == 16 and k == G.icon_key("/Applications/Safari.app")
    assert k != G.icon_key("/Applications/Notes.app")
    assert G.icon_cache_filename("/Applications/Safari.app") == k + ".png"

if __name__ == "__main__":
    fs=[v for k,v in sorted(globals().items()) if k.startswith("test_")]
    for f in fs: f(); print("PASS", f.__name__)
    print(f"\n{len(fs)}/{len(fs)} passed")
