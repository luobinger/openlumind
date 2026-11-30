"""Batch reconstruction of hand-written / pure-logic T1 gap modules (0.14.31).

Semantics are INFERRED from module role + command surface (V1 static), then
implemented as deterministic pure functions with tests (validating the
reconstruction against its own spec). Not byte-verified against the original.

Modules covered: image_region, pixel_grid, old_copies, body_delta, toolchains,
traffic_lights, doc_text.

Verify: python test_gap_t1.py
"""
from __future__ import annotations
import os
import re


# ---- image_region: clamp a crop rectangle to image bounds ----
def clamp_region(x, y, w, h, img_w, img_h):
    x = max(0, min(int(x), img_w))
    y = max(0, min(int(y), img_h))
    w = max(1, min(int(w), img_w - x)) if img_w > x else 1
    h = max(1, min(int(h), img_h - y)) if img_h > y else 1
    return {"x": x, "y": y, "w": w, "h": h}


# ---- pixel_grid: grid line positions and cell count over a length ----
def grid_coords(length, step):
    step = int(step)
    if step <= 0 or length <= 0:
        return [0]
    return list(range(0, int(length) + 1, step))


def grid_cells(length, step):
    return max(0, len(grid_coords(length, step)) - 1)


# ---- old_copies: is this filename a stale duplicate? ----
_COPY_PAT = re.compile(
    r"(?:\bcopy\b(?:\s*\d+)?|\bcopy\s*\(\d+\)|\(\d+\)|\s-\s*copy|副本(?:\s*\d+)?|_old\d*|~$|\.bak$)",
    re.IGNORECASE)


def is_old_copy(name: str) -> bool:
    base = os.path.basename(name)
    return bool(_COPY_PAT.search(base))


# ---- body_delta: shallow dict delta ----
def diff(a: dict, b: dict) -> dict:
    a = a or {}
    b = b or {}
    return {
        "added": {k: b[k] for k in b if k not in a},
        "removed": {k: a[k] for k in a if k not in b},
        "changed": {k: {"from": a[k], "to": b[k]} for k in a if k in b and a[k] != b[k]},
    }


# ---- toolchains: which languages/toolchains present, from available commands ----
_TOOLCHAIN = [
    ("node", "javascript"), ("npm", "javascript"), ("pnpm", "javascript"), ("yarn", "javascript"),
    ("python3", "python"), ("python", "python"), ("pip3", "python"), ("poetry", "python"), ("uv", "python"),
    ("cargo", "rust"), ("rustc", "rust"), ("go", "go"), ("java", "java"), ("mvn", "java"), ("gradle", "java"),
    ("ruby", "ruby"), ("gem", "ruby"), ("composer", "php"), ("php", "php"), ("dotnet", "dotnet"),
]


def toolchains(available):
    avail = set(available)
    out = []
    for cmd, lang in _TOOLCHAIN:
        if cmd in avail and lang not in out:
            out.append(lang)
    return out


# ---- traffic_lights: status state -> light ----
def light_for(state: str) -> str:
    s = (state or "").strip().lower()
    if s in ("idle", "done", "complete", "ready", "ok", ""):
        return "green"
    if s in ("running", "busy", "working", "thinking", "pending"):
        return "amber"
    if s in ("error", "failed", "blocked", "timeout"):
        return "red"
    return "grey"


# ---- doc_text: choose extractor by extension ----
_EXTRACTOR = {
    "pdf": "pdf", "docx": "docx", "doc": "doc-legacy", "xlsx": "xlsx", "xls": "xls-legacy",
    "pptx": "pptx", "ppt": "ppt-legacy", "odt": "odf", "ods": "odf", "odp": "odf",
    "txt": "text", "md": "text", "csv": "text", "tsv": "text", "json": "text",
    "html": "html", "htm": "html", "rtf": "rtf", "epub": "epub",
}


def extractor_for(ext: str):
    return _EXTRACTOR.get((ext or "").lower().lstrip("."))
