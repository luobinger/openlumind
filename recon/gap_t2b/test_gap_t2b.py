import os, sys
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import gap_t2b as G

def test_stagger():
    assert G.stagger(3, 100) == [0, 100, 200]
    assert G.stagger(0, 100) == []

def test_env_snapshot():
    s = G.build_env_snapshot({"B": "2", "A": "a b"}, keys=["A"])
    assert s == "export A='a b'"

def test_proxy_env():
    e = G.proxy_env("127.0.0.1", 8888)
    assert e["HTTP_PROXY"] == "http://127.0.0.1:8888" and "NO_PROXY" in e

def test_quit_plan():
    assert G.quit_plan(active_tasks=2)["action"] == "block"
    p = G.quit_plan(active_tasks=2, force=True, pending_writes=1)
    assert p["action"] == "quit" and p["steps"][0] == "flush" and p["steps"][-1] == "quit"
    assert G.quit_plan()["steps"] == ["save_session", "stop_proxy", "quit"]

def test_build_query():
    assert G.build_query("  cat  ", limit=5, kind="image") == {"q": "cat", "limit": 5, "type": "image"}

if __name__ == "__main__":
    fs=[v for k,v in sorted(globals().items()) if k.startswith("test_")]
    for f in fs: f(); print("PASS", f.__name__)
    print(f"\n{len(fs)}/{len(fs)} passed")
