"""Session/browser-assist V2 tests. Cursor exclusivity is the defect shape
under test everywhere (double-render on refresh, double-claim on watch).
Mutation check: make a cursor inclusive and the matching test goes red.
"""
import os, sys
HERE = os.path.dirname(os.path.abspath(__file__)); sys.path.insert(0, HERE)
import mirror2 as M


def test_appearance_follows_system_and_validates():
    assert M.resolve_appearance("appearanceBased", True)["value"] == "ultraDark"
    assert M.resolve_appearance("appearanceBased", False)["value"] == "light"
    assert M.resolve_appearance("mediumLight", True)["value"] == "mediumLight"
    r = M.resolve_appearance("pitch-black", False)
    assert not r["ok"] and "ultraDark" in r["allowed"]


def test_fs_watch_token_monotonic():
    entries = [{"path": "a", "mtime": 100}, {"path": "b", "mtime": 200}, {"path": "c", "mtime": 50}]
    r = M.fs_watch_since(entries, since=0)
    assert r["changed"] == ["a", "b", "c"] and r["since"] == 200
    # Next scan from the token: only genuinely newer files surface.
    r2 = M.fs_watch_since(entries + [{"path": "d", "mtime": 300}], since=200)
    assert r2["changed"] == ["d"] and r2["since"] == 300
    # Empty dir: token must not go backwards.
    assert M.fs_watch_since([], since=300)["since"] == 300


def test_render_window_cursor_exclusive():
    evs = [{"seq": i, "kind": "msg"} for i in range(1, 11)]
    p1 = M.render_window(evs, from_seq=0, max_items=4)
    assert [e["seq"] for e in p1["items"]] == [1, 2, 3, 4] and p1["has_more"] and p1["next_seq"] == 4
    p2 = M.render_window(evs, from_seq=p1["next_seq"], max_items=4)
    assert [e["seq"] for e in p2["items"]] == [5, 6, 7, 8], "exclusive cursor: no double-render"
    p3 = M.render_window(evs, from_seq=p2["next_seq"], max_items=4)
    assert [e["seq"] for e in p3["items"]] == [9, 10] and not p3["has_more"]
    tail = M.render_window(evs, from_seq=10, max_items=4)
    assert tail["items"] == [] and not tail["has_more"]
    assert M.render_window(evs, from_seq=-1)["error"] == "bad_from_seq"


def test_truncate_drops_oldest():
    evs = [{"seq": i} for i in range(1, 8)]
    r = M.truncate_events(evs, cap=3)
    assert [e["seq"] for e in r["events"]] == [5, 6, 7] and r["dropped"] == 4
    assert M.truncate_events(evs, cap=100)["dropped"] == 0
    assert M.truncate_events(evs, cap=0) == {"events": [], "dropped": 7}


def test_mirror_console_ring_and_bad_entries():
    lines = [{"seq": i, "level": "error" if i % 3 == 0 else "log", "text": f"line{i}"}
             for i in range(1, 21)]
    lines.append({"no_seq": True})             # malformed → skipped, not fatal
    lines.append({"seq": "NaN", "text": "?"})  # malformed → skipped
    r = M.mirror_console(lines, cap=5, last_seq=0)
    assert len(r["lines"]) == 5 and r["lines"][0]["seq"] == 20, "newest first"
    assert r["dropped"] == 15 and r["next_seq"] == 20
    # Exclusive cursor: refresh after last_seq=20 yields nothing new.
    r2 = M.mirror_console(lines + [{"seq": 21, "text": "new"}], cap=5, last_seq=20)
    assert [x["seq"] for x in r2["lines"]] == [21] and r2["next_seq"] == 21


if __name__ == "__main__":
    fns = [v for k, v in sorted(globals().items()) if k.startswith("test_")]
    for fn in fns:
        fn(); print("PASS", fn.__name__)
    print(f"\n{len(fns)}/{len(fns)} passed")
