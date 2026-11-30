import os, sys
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import gap_t2 as G

def test_tee():
    a, b = [], []
    G.Tee([a, b]).write("x")
    G.Tee([a, b]).write("y")
    assert a == ["x", "y"] and b == ["x", "y"]

def test_live_coalesce():
    items = [(0, "a"), (5, "b"), (20, "c"), (25, "d")]
    out = G.coalesce(items, 10)
    assert [o["text"] for o in out] == ["ab", "cd"]
    assert out[0]["t0"] == 0 and out[0]["t1"] == 5

def test_slice_events():
    evs = [{"sequence": 3}, {"sequence": 1}, {"sequence": 2}, {"sequence": 5}]
    got = [e["sequence"] for e in G.slice_events(evs, 1, 4)]
    assert got == [1, 2, 3]

def test_mirror():
    m = G.MirrorState()
    m.sync(["a", "b", "c"], ["b"])
    m.set_active(1)
    assert m.active() == "b"
    r = m.to_roster(123)
    assert r == {"ids": ["a", "b", "c"], "activeIdx": 1, "closed": ["b"], "savedAt": 123}

def test_vision_shrink():
    assert G.shrink_dims(4000, 2000, 1000) == (1000, 500)
    assert G.shrink_dims(100, 100, 1000) == (100, 100)
    assert G.shrink_dims(0, 10, 100) == (0, 0)

def test_update_prepare():
    assert G.compare_versions("0.14.9", "0.14.31") == -1
    assert G.compare_versions("1.2.0", "1.2") == 0
    assert G.needs_update("0.14.9", "0.14.31") is True
    assert G.needs_update("0.15.0", "0.14.31") is False

def test_login_codes():
    assert G.normalize_code(" ab-12 34 ") == "AB1234"
    assert G.is_code("ab-12 34") and not G.is_code("!!")

def test_core_zone_normalize_root():
    assert G.normalize_root("/tmp//a/../b/") == os.path.normpath("/tmp/b")

if __name__ == "__main__":
    fs=[v for k,v in sorted(globals().items()) if k.startswith("test_")]
    for f in fs: f(); print("PASS", f.__name__)
    print(f"\n{len(fs)}/{len(fs)} passed")
