"""Final-sweep V2 tests. Cap enforcement, FIFO eviction honesty, downgrade
never re-enabling a feature, and swap-only-when-narrower are the properties
under test. Mutation check: flip a rule, see the exact red, restore, confirm
green — stepwise exit codes.
"""
import os, sys
HERE = os.path.dirname(os.path.abspath(__file__)); sys.path.insert(0, HERE)
import misc2 as X


def test_download_preflight_refuses_traversal_size_redirects():
    assert X.download_plan("https://a/f", "model.bin", root="/dl", content_length=1000)["ok"]
    assert X.download_plan("https://a/f", "../../etc/cron.d/x")["error"] == "unsafe_path"
    r = X.download_plan("https://a/f", "big.bin", root="/dl", content_length=X.MAX_DOWNLOAD_BYTES + 1)
    assert r["error"] == "too_big", "a lying Content-Length must fail before bytes move"
    assert X.download_plan("https://a/f", "f", redirects=6)["error"] == "too_many_redirects"


def test_web_memory_downgrade_never_reenables():
    assert X.resolve_web_memory_level("full", low_disk=False)["level"] == "full"
    r = X.resolve_web_memory_level("full", low_disk=True)
    assert r["level"] == "standard" and r["downgraded"] is True
    assert X.resolve_web_memory_level("off", low_disk=True)["level"] == "off", \
        "a downgrade must never turn a feature back on"
    assert X.resolve_web_memory_level("huge", False)["error"] == "bad_level"


def test_session_memory_fifo_eviction():
    sm = X.SessionMemory(cap=3)
    for i in range(3):
        sm.write(f"k{i}", f"v{i}")
    assert sm.write("k3", "v3")["size"] == 3 and sm.evicted == "k0", "oldest falls off first"
    assert sm.read("k0") is None and sm.read("k3") == "v3"
    # Rewrite refreshes position without growing the store.
    sm.write("k1", "v1-new")
    sm.write("k4", "v4")
    assert sm.read("k1") == "v1-new" and sm.read("k2") is None
    assert sm.delete("k4")["ok"] and not sm.delete("k4")["ok"]


def test_study_cadence_caps_at_40():
    p = X.study_pageshots_plan(10_000, cadence_ms=2000)
    assert p["shots"] == 6 and p["at_ms"][-1] == 10_000, "inclusive both ends"
    long = X.study_pageshots_plan(10 * 60_000, cadence_ms=2000)
    assert long["shots"] == 40, "learning gain flattens, memory cost keeps climbing"
    assert X.study_pageshots_plan(-1)["error"] == "bad_duration"


def test_landscape_swaps_only_when_narrower():
    r = X.viewport_landscape(400, 800, "landscapeLeft")
    assert (r["width"], r["height"]) == (800, 400)
    wide = X.viewport_landscape(800, 400, "landscapePrimary")
    assert (wide["width"], wide["height"]) == (800, 400), "already wide: blind swap would shrink it"
    assert X.viewport_landscape(10, 10, "diagonal")["error"] == "bad_orientation"


if __name__ == "__main__":
    fns = [v for k, v in sorted(globals().items()) if k.startswith("test_")]
    for fn in fns:
        fn(); print("PASS", fn.__name__)
    print(f"\n{len(fns)}/{len(fns)} passed")
