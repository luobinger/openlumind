"""Final offline sweep: download_file / web_memory / session_memory /
browser_study / landscape viewport — 0.14.31-only modules.

Evidence (official binary strings): `download_file` (next to `unpack`),
`web_memory_status / level / release` (+ `write_file_bytes`),
`session_memory_read / write / delete`, `browser_study_pageshots`,
`landscape` orientations (landscapeLeft / landscapePrimary / landscapeSecondary,
alongside browser_set_viewport).

Level: V2 reconstructed deterministic behavior — these cores decide what the
runtime layer executes; the runtime half (real network, real webview) stays
V3-bound. Verify: python test_misc2.py
"""
from __future__ import annotations

import os
import sys

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, os.path.join(HERE, "..", "archive"))

from archive_pathsafe import safe_join  # noqa: E402


# ---- download_file ------------------------------------------------------------

MAX_DOWNLOAD_BYTES = 512 * 1024 * 1024   # a model-weight cap, not a hint


def download_plan(url: str, dest_rel: str, root: str = "/data/downloads",
                  content_length: int = None, redirects: int = 0) -> dict:
    """Preflight a download before any bytes move. Three refusals: a destination
    that escapes the download root (traversal), a declared payload over the cap
    (Content-Length lies cost nothing to check and everything to discover at
    80%), and a redirect chain deeper than a sane bound (open-redirect loops
    burn bandwidth before the guard fires)."""
    if redirects > 5:
        return {"ok": False, "error": "too_many_redirects", "redirects": redirects}
    if safe_join(root, dest_rel) is None:
        return {"ok": False, "error": "unsafe_path", "rel": dest_rel}
    if content_length is not None and content_length > MAX_DOWNLOAD_BYTES:
        return {"ok": False, "error": "too_big", "content_length": content_length,
                "cap": MAX_DOWNLOAD_BYTES}
    return {"ok": True, "url": url, "dest": dest_rel}


# ---- web_memory ----------------------------------------------------------------

WEB_MEMORY_LEVELS = ("off", "minimal", "standard", "full")


def resolve_web_memory_level(requested: str, low_disk: bool) -> dict:
    """Page-memory budget tier. Low disk downgrades `full` → `standard`
    automatically (the memory cache spills to disk); `off` always stays off —
    a downgrade must never silently turn a feature back on."""
    r = str(requested or "").strip().lower()
    if r not in WEB_MEMORY_LEVELS:
        return {"ok": False, "error": "bad_level", "allowed": list(WEB_MEMORY_LEVELS)}
    if low_disk and r == "full":
        r = "standard"
    return {"ok": True, "level": r, "downgraded": low_disk and requested == "full"}


# ---- session_memory ------------------------------------------------------------

SESSION_MEMORY_CAP = 200


class SessionMemory:
    """Per-session key→value store with a write cap. Oldest keys fall off
    first (FIFO, not LRU: these are notes taken in order; evicting the newest
    would silently discard what the agent just learned)."""

    def __init__(self, cap: int = SESSION_MEMORY_CAP):
        self.cap = max(1, int(cap))
        self.data = {}
        self.order = []

    def write(self, key: str, value: str) -> dict:
        if key not in self.data and len(self.order) >= self.cap:
            oldest = self.order.pop(0)
            self.data.pop(oldest, None)
            self.evicted = oldest
        self.data[key] = str(value)
        if key in self.order:
            self.order.remove(key)
        self.order.append(key)
        return {"ok": True, "size": len(self.data)}

    def read(self, key: str):
        return self.data.get(key)

    def delete(self, key: str) -> dict:
        existed = self.data.pop(key, None) is not None
        if existed:
            self.order.remove(key)
        return {"ok": existed}

    evicted = None


# ---- browser_study -------------------------------------------------------------

def study_pageshots_plan(duration_ms: int, cadence_ms: int = 2000) -> dict:
    """A study session takes pageshots at a fixed cadence, at most 40 frames —
    past that the learning gain flattens and the memory cost keeps climbing
    (the mirror ring already proved a chatty page outgrows any cap)."""
    if not (duration_ms >= 0):
        return {"ok": False, "error": "bad_duration"}
    n = min(40, duration_ms // max(1, cadence_ms) + 1)
    return {"ok": True, "shots": n,
            "at_ms": [i * max(1, cadence_ms) for i in range(n)]}


# ---- landscape viewport ---------------------------------------------------------

ORIENTATIONS = {"portrait", "landscape", "landscapeLeft", "landscapeRight",
                "landscapePrimary", "landscapeSecondary"}


def viewport_landscape(width: int, height: int, orientation: str = "landscape") -> dict:
    """Viewport for a rotated page: the LONG edge becomes the width in a
    landscape orientation. Swapping width/height blindly on an already-wide
    viewport would SHRINK it — check, then swap."""
    if orientation not in ORIENTATIONS:
        return {"ok": False, "error": "bad_orientation", "allowed": sorted(ORIENTATIONS)}
    if not (width >= 1 and height >= 1):
        return {"ok": False, "error": "bad_dims"}
    w, h = width, height
    if orientation.startswith("landscape") and h > w:
        w, h = h, w
    return {"ok": True, "width": w, "height": h, "orientation": orientation}
