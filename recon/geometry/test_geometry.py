import os, sys
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import geometry as G

SCREENS = [{"x": 0, "y": 0, "w": 1920, "h": 1080}]

def test_window_on_screen_untouched():
    f = {"x": 100, "y": 80, "w": 800, "h": 600}
    assert G.restore(f, SCREENS) == f

def test_window_offscreen_recentered():
    f = {"x": 5000, "y": 5000, "w": 800, "h": 600}
    r = G.restore(f, SCREENS)
    assert r["x"] == (1920 - 800)//2 and r["y"] == (1080 - 600)//2

def test_window_min_size_enforced():
    r = G.restore({"x": 100, "y": 100, "w": 50, "h": 40}, SCREENS)
    assert r["w"] >= G.MIN_W and r["h"] >= G.MIN_H

def test_image_fit():
    assert G.image_fit(1000, 500, 400, 400) == (400, 200)
    assert G.image_fit(4000, 2000, 800, 800) == (800, 400)
    assert G.image_fit(100, 100, 400, 400) == (100, 100)  # no upscale
    assert G.image_fit(0, 0, 10, 10) == (0, 0)

if __name__ == "__main__":
    fs=[v for k,v in sorted(globals().items()) if k.startswith("test_")]
    for f in fs: f(); print("PASS", f.__name__)
    print(f"\n{len(fs)}/{len(fs)} passed")
