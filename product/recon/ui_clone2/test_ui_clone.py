"""Guard tests for the ui_clone reconstruction (perceptual image diff).

Mirrors the Rust suite in `app/src-tauri/src/ui_clone.rs`, plus two guards the
Rust side gets for free from its type system: the region cap and the PNG codec.

Run: product/local_brain_gateway/.venv/bin/python recon/ui_clone2/test_ui_clone.py
"""
import base64
import os
import sys

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import ui_clone as U


def solid(w, h, rgb):
    return U.encode_png(w, h, [(rgb[0], rgb[1], rgb[2], 255)] * (w * h))


def half_split(w, h, left, right):
    px = []
    for _y in range(h):
        for x in range(w):
            c = left if x < w // 2 else right
            px.append((c[0], c[1], c[2], 255))
    return U.encode_png(w, h, px)


def checker(w, h, cell=4):
    px = []
    for y in range(h):
        for x in range(w):
            on = ((x // cell) + (y // cell)) % 2 == 0
            v = 255 if on else 0
            px.append((v, v, v, 255))
    return U.encode_png(w, h, px)


def test_identical_images_score_100():
    a = solid(200, 200, (40, 90, 200))
    d = U.diff_images(a, a)
    assert d["similarity"] > 99.9, d["similarity"]
    assert d["worst_regions"] == [], d["worst_regions"]


def test_slightly_off_colour_is_not_a_match():
    """The module's whole reason to exist: 8% lightness off must stay below 100."""
    a = solid(200, 200, (255, 255, 255))
    b = solid(200, 200, (235, 235, 235))
    d = U.diff_images(a, b)
    assert 85.0 < d["similarity"] < 99.0, d["similarity"]
    assert d["worst_regions"], "整块偏色必须报出来"
    worst = d["worst_regions"][0]
    assert worst["kind"] == "color", worst
    assert worst["target_color"] == "#ffffff", worst


def test_wrong_half_is_localised():
    a = half_split(320, 320, (255, 255, 255), (255, 255, 255))
    b = half_split(320, 320, (255, 255, 255), (10, 10, 10))
    d = U.diff_images(a, b)
    assert d["similarity"] < 60.0, d["similarity"]
    assert d["worst_regions"]
    for r in d["worst_regions"]:
        assert r["col"] >= U.GRID // 2, f"问题定位到了左半边 col={r['col']}"
        assert r["x"] < 320 and r["y"] < 320, r


def test_size_mismatch_is_reported():
    a = solid(400, 300, (200, 200, 200))
    b = solid(200, 150, (200, 200, 200))
    d = U.diff_images(a, b)
    assert (d["width"], d["height"]) == (400, 300)
    assert (d["candidate_width"], d["candidate_height"]) == (200, 150)
    assert "尺寸不一致" in d["verdict"], d["verdict"]
    assert "先把画布尺寸对上" in d["verdict"], d["verdict"]


def test_missing_and_extra_are_distinguished():
    busy = checker(160, 160)
    flat = solid(160, 160, (128, 128, 128))
    missing = U.diff_images(busy, flat)
    assert any(r["kind"] == "missing" for r in missing["worst_regions"]), \
        [r["kind"] for r in missing["worst_regions"]]
    extra = U.diff_images(flat, busy)
    assert any(r["kind"] == "extra" for r in extra["worst_regions"]), \
        [r["kind"] for r in extra["worst_regions"]]


def test_region_list_is_capped():
    """16x16 grid can produce 256 bad cells; the model only ever sees MAX_REGIONS."""
    a = checker(320, 320, cell=8)
    b = solid(320, 320, (128, 128, 128))
    d = U.diff_images(a, b)
    assert len(d["worst_regions"]) == U.MAX_REGIONS, len(d["worst_regions"])
    sims = [r["similarity"] for r in d["worst_regions"]]
    assert sims == sorted(sims), "最差的必须排在最前"


def test_base64_and_data_url_both_accepted():
    png = solid(32, 32, (1, 2, 3))
    raw = base64.b64encode(png).decode()
    assert U.from_data_url(raw, "t") == png
    assert U.from_data_url(f"data:image/png;base64,{raw}", "t") == png
    try:
        U.from_data_url("not base64 @@@", "t")
    except ValueError as e:
        assert "base64" in str(e)
    else:
        raise AssertionError("非法 base64 必须报错")


def test_png_codec_round_trip():
    w, h = 7, 5
    px = [((x * 17) % 256, (y * 31) % 256, (x + y) % 256, 200) for y in range(h) for x in range(w)]
    data = U.encode_png(w, h, px)
    dw, dh, dpx = U.decode_png(data)
    assert (dw, dh) == (w, h)
    assert dpx == px


def test_diff_rejects_non_png():
    try:
        U.diff_images(b"not a png", solid(4, 4, (0, 0, 0)))
    except ValueError as e:
        assert "PNG" in str(e)
    else:
        raise AssertionError("非 PNG 必须拒绝，而不是猜")


if __name__ == "__main__":
    fs = [v for k, v in sorted(globals().items()) if k.startswith("test_")]
    for f in fs:
        f()
        print("PASS", f.__name__)
    print(f"\n{len(fs)}/{len(fs)} passed")
