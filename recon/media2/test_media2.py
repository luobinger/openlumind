"""Media-cluster V2 tests. Each test pins a decision that prevents a real
defect shape: upscale token waste, lying passthrough, stale-row deletion,
duplicate-instant capture schedules. Mutation check: flip a decision and the
matching test goes red.
"""
import os, sys
HERE = os.path.dirname(os.path.abspath(__file__)); sys.path.insert(0, HERE)
import media2 as M


def test_shrink_never_upscales_and_keeps_aspect():
    r = M.shrink_image_for_vision(4000, 3000, 1024)
    assert r["resized"] and (r["width"], r["height"]) == (1024, 768)
    small = M.shrink_image_for_vision(400, 300, 1024)
    assert not small["resized"] and (small["width"], small["height"]) == (400, 300), \
        "upscaling a small image only buys tokens"
    tall = M.shrink_image_for_vision(1000, 8000, 1024)
    assert (tall["width"], tall["height"]) == (128, 1024)
    assert M.shrink_image_for_vision(0, 10, 1024)["error"] == "bad_dims"


def test_transform_passthrough_only_when_everything_fits():
    p = M.transform_image_plan(800, 600, 300_000, max_kb=1024, size_px=1024)
    assert p["passthrough"], "fits both budgets: re-encoding costs quality for nothing"
    p2 = M.transform_image_plan(4000, 2000, 200_000, max_kb=1024, size_px=1024)
    assert any(o["op"] == "resize" for o in p2["ops"]) and p2["width"] == 1024
    assert not p2.get("passthrough")


def test_transform_bytes_budget_uses_area_sqrt():
    # 16 MB source, 1 MB budget → linear factor 1/4 (sqrt(1/16)), 8000px → 2000px.
    p = M.transform_image_plan(8000, 8000, 16 * 1024 * 1024, max_kb=1024)
    re = [o for o in p["ops"] if o["op"] == "reencode"]
    assert re and (p["width"], p["height"]) == (2000, 2000), p
    # Pixel ask forces a re-encode even when budgets fit.
    p2 = M.transform_image_plan(800, 600, 100_000, max_kb=1024, pixel="gray")
    assert [o["op"] for o in p2["ops"]] == ["pixel"]


def test_photo_search_delete_only_seen_rows():
    lib = ["/pics/IMG_0001.jpg", "/pics/IMG_0002.heic", "/pics/trip/beach.png"]
    r = M.photo_search_plan(lib, query="img_0001", delete_path="/pics/IMG_0001.jpg")
    assert r["hits"] == ["/pics/IMG_0001.jpg"]
    assert r["ops"] == [{"op": "delete", "ok": True, "path": "/pics/IMG_0001.jpg"}]
    # Stale row: delete target not among current hits → refused.
    r2 = M.photo_search_plan(lib, query="trip", delete_path="/pics/IMG_0001.jpg")
    assert r2["ops"][0]["error"] == "not_in_results"
    # Import gate: only real photo extensions.
    bad = M.photo_search_plan([], import_path="/dl/report.pdf")
    assert bad["ops"][0]["error"] == "not_a_photo"
    good = M.photo_search_plan([], import_path="/dl/IMG_9.HEIC")
    assert good["ops"][0]["ok"]


def test_capture_frames_spread_evenly():
    s = M.capture_url_frames(3000, 4)
    assert s["at_ms"] == [0, 1000, 2000, 3000]
    assert M.capture_url_frames(1500, 1) == {"ok": True, "at_ms": [0]}
    r = M.capture_url_frames(2, 10)
    assert r["error"] == "duration_too_short", "zero-step schedule captures duplicates"
    assert M.capture_url_frames(1000, 0)["error"] == "bad_frames"


if __name__ == "__main__":
    fns = [v for k, v in sorted(globals().items()) if k.startswith("test_")]
    for fn in fns:
        fn(); print("PASS", fn.__name__)
    print(f"\n{len(fns)}/{len(fns)} passed")
