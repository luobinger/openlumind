"""Git-cluster V2 tests. Blame parser is pinned to the REAL porcelain format
(metadata-once, repeated short headers); the merge pins the one-side/both-side
decision table; resolve pins the honest-auto rule (whitespace merges itself,
content clashes stay visible). Mutation check: flip a decision and the test
goes red — verified stepwise, exit codes checked independently.
"""
import os, sys
HERE = os.path.dirname(os.path.abspath(__file__)); sys.path.insert(0, HERE)
import git2 as G


def _porcelain():
    # Commit A metadata once, then two repeated short headers (real git shape).
    # Header fields live on ONE line: `<sha> <orig> <final> [<count>]`.
    A = "a" * 40
    B = "b" * 40
    return "\n".join([
        f"{A} 1 1 2",
        "author Alice", "summary  add hello", "\thello world",
        f"{B} 2 2 1",
        "author Bob", "summary  fix typo", "boundary", "\thello wolrd",
        f"{A} 1 3", "\thello world",
        "",
    ])


def test_blame_porcelain_metadata_once_and_repeats():
    r = G.parse_blame_porcelain(_porcelain())
    assert len(r) == 3
    assert r[0]["author"] == "Alice" and r[0]["content"] == "hello world"
    assert r[1]["author"] == "Bob" and r[1]["boundary"] is True
    assert r[1]["content"] == "hello wolrd"
    # Third line repeats commit A WITHOUT metadata — must still attribute Alice.
    assert r[2]["sha"] == "a" * 12 and r[2]["author"] == "Alice"
    assert r[2]["final_line"] == 3


def test_worktree_add_plan_predicts_git_refusals():
    ok = G.worktree_add_plan(["/w/main"], ["main"], "/w/feat", "feat", "/w/main")
    assert ok["ok"] and ok["cmd"] == ["git", "worktree", "add", "/w/feat", "feat"]
    r = G.worktree_add_plan(["/w/main"], ["main", "feat"], "/w/feat2", "feat", "/w/main")
    assert r["error"] == "branch_in_use"
    n = G.worktree_add_plan(["/w/main"], ["main"], "/w/main/inner", "feat", "/w/main")
    assert n["error"] == "nested_worktree", "inner worktrees poison outer git status"


def test_merge_versions_decision_table():
    # Only theirs moved → take theirs.
    m = G.merge_versions("base\nx", "base\nx", "base\ny")
    assert m["conflicts"] == 0 and m["text"] == "base\ny"
    # Only ours moved → keep ours.
    m2 = G.merge_versions("base\nx", "base\nours", "base\nx")
    assert m2["conflicts"] == 0 and m2["text"] == "base\nours"
    # Both sides moved the same line differently → marked block, ours first.
    m3 = G.merge_versions("base\nx", "base\nA", "base\nB")
    assert m3["conflicts"] == 1
    assert "<<<<<<< ours\nA\n=======\n>>>>>>> theirs\nB" in m3["text"]
    # Both made the SAME change → silent, no conflict.
    m4 = G.merge_versions("base", "base\nadded", "base\nadded")
    assert m4["conflicts"] == 0 and m4["text"] == "base\nadded"


def test_resolve_conflict_auto_honest():
    marked = "top\n<<<<<<< ours\nfoo  \n=======\nfoo\t\n>>>>>>> theirs\nend"
    a = G.resolve_conflict(marked, strategy="auto")
    assert a["resolved"] == 1 and a["left"] == 0 and a["text"] == "top\nfoo  \nend", \
        "trailing-whitespace-only clash must auto-resolve"
    hard = "x\n<<<<<<< ours\nalpha\n=======\nbeta\n>>>>>>> theirs\ny"
    r = G.resolve_conflict(hard, strategy="auto")
    assert r["left"] == 1 and "<<<<<<<" in r["text"], \
        "real content clash stays visible — a tool must not silently pick a side"
    o = G.resolve_conflict(hard, strategy="take-ours")
    assert o["text"] == "x\nalpha\ny" and o["resolved"] == 1


if __name__ == "__main__":
    fns = [v for k, v in sorted(globals().items()) if k.startswith("test_")]
    for fn in fns:
        fn(); print("PASS", fn.__name__)
    print(f"\n{len(fns)}/{len(fns)} passed")
