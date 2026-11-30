"""Geometry reconstructions for mdo gaps (behavior inferred; pure & testable).

- window_geometry: save/restore a window frame; clamp off-screen frames back onto
  the primary screen; enforce a minimum size. (0.14.29 gap)
- image_fit: scale an image to fit a box preserving aspect ratio, never upscaling.
  (0.14.27 gap)

Verify: python test_geometry.py
"""
from __future__ import annotations

MIN_W, MIN_H = 320, 240


def _intersection_area(f, s):
    x1 = max(f["x"], s["x"]); y1 = max(f["y"], s["y"])
    x2 = min(f["x"] + f["w"], s["x"] + s["w"]); y2 = min(f["y"] + f["h"], s["y"] + s["h"])
    if x2 <= x1 or y2 <= y1:
        return 0
    return (x2 - x1) * (y2 - y1)


def _centered(screen, w, h):
    return {"x": screen["x"] + (screen["w"] - w) // 2,
            "y": screen["y"] + (screen["h"] - h) // 2, "w": w, "h": h}


def save(frame):
    if not frame or frame.get("w", 0) <= 0 or frame.get("h", 0) <= 0:
        return None
    return {"x": int(frame["x"]), "y": int(frame["y"]), "w": int(frame["w"]), "h": int(frame["h"])}


def restore(stored, screens, default=None):
    screens = screens or [{"x": 0, "y": 0, "w": 1024, "h": 768}]
    primary = screens[0]
    f = save(stored) if stored else None
    if f is None:
        d = default or {"x": 0, "y": 0, "w": 1024, "h": 768}
        return _centered(primary, max(d["w"], MIN_W), max(d["h"], MIN_H))
    f["w"] = max(f["w"], MIN_W)
    f["h"] = max(f["h"], MIN_H)
    # visible if a meaningful chunk overlaps some screen (title bar reachable)
    if any(_intersection_area(f, s) >= 100 * 50 for s in screens):
        return f
    return _centered(primary, f["w"], f["h"])


def image_fit(w, h, maxw, maxh):
    if w <= 0 or h <= 0 or maxw <= 0 or maxh <= 0:
        return (0, 0)
    scale = min(maxw / w, maxh / h, 1.0)
    return (max(1, round(w * scale)), max(1, round(h * scale)))
