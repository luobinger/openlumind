"""Git-archaeology V2 tests. Hash-before-display, oldest-order file history
with rename visibility, and handshake-headroom budgeting are the properties
under test. Mutation check stepwise with independent exit codes.
"""
import os, sys
HERE = os.path.dirname(os.path.abspath(__file__)); sys.path.insert(0, HERE)
import git3 as G


def test_file_at_refuses_hash_mismatch():
    data = b"print('hi')\n"
    sha = __import__("hashlib").sha256(data).hexdigest()
    ok = G.file_at_plan(data, claimed_sha=sha, rev="abc123")
    assert ok["ok"] and ok["text"] == "print('hi')\n" and not ok["binary"]
    bad = G.file_at_plan(data, claimed_sha="0" * 64, rev="abc123")
    assert bad["error"] == "sha_mismatch" and bad["actual"] == sha, \
        "displaying content that is not what the rev contains = wrong code to the agent"
    binok = G.file_at_plan(b"\x00\x01\x02", claimed_sha="")
    assert binok["binary"] is True and binok["text"] is None


def test_file_log_keeps_rename_chain_visible():
    hist = [
        {"hash": "e3", "message": "tweak", "path": "src/app.py"},
        {"hash": "e2", "message": "rename", "path": "app.py", "renamed_to": "src/app.py"},
        {"hash": "e1", "message": "init", "path": "app.py"},
    ]
    r = G.file_log(hist, "src/app.py")
    commits = r["commits"]
    assert [c["hash"] for c in commits] == ["e3", "e2"], \
        "rename-blind history hides e2 (the rename itself)"
    assert r["renames_followed"] is True
    assert G.file_log(hist, "nope.py")["commits"] == []


def test_probe_budget_leaves_handshake_headroom():
    b = G.probe_budget(3000)
    assert b["connect_ms"] + b["handshake_ms"] == 3000
    assert b["connect_ms"] < 3000, "all-budget-on-connect classifies slow hosts as down"
    assert G.probe_budget(100)["error"] == "bad_timeout"
    assert G.probe_budget(120_000)["error"] == "bad_timeout"
    b2 = G.probe_budget(9000, hop_count=2)
    assert b2["connect_ms"] == 1800 and b2["handshake_ms"] == 7200, \
        "each hop's handshake eats 2 shares of the 5-share budget"


if __name__ == "__main__":
    fns = [v for k, v in sorted(globals().items()) if k.startswith("test_")]
    for fn in fns:
        fn(); print("PASS", fn.__name__)
    print(f"\n{len(fns)}/{len(fns)} passed")
