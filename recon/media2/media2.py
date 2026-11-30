"""Media-cluster pure cores: vision_shrink / media_tools / photo_search /
capture_url — 0.14.31-only modules.

Evidence (official binary strings): commands `shrink_image_for_vision` (param
`maxDim`), `transform_image` (params `src`, `maxKb`, `size`, `pixel`),
`photo_search` (params `import_path`, `delete_path`), `capture_url` (params
`frames`, `durationMs`). music_now / deck_print_pdf / addin_manifest /
preview_ext / image_size_for_model already have V2 cores elsewhere
(gap_v2batch, recon/net) and are not duplicated here.

Level: V2 (reconstructed deterministic behavior; where the binary only gave
param names, the decision rule is inferred and documented at the function).
Byte-level PNG/JPEG recompression itself lives in the OS/image layer — these
cores decide *what* to ask it for, which is the part tests can pin.

Verify: python test_media2.py
"""
from __future__ import annotations

# ---- vision_shrink -----------------------------------------------------------

def shrink_image_for_vision(width: int, height: int, max_dim: int) -> dict:
    """Fit the long edge to maxDim for a vision request. Never upscales (a
    400px image sent as 1024 only costs tokens), never produces a 0px edge,
    preserves aspect exactly on the short edge via rounding with a 1px floor.
    Evidence: command + maxDim param; rule inferred (downscale-only is the
    only choice that never degrades the request)."""
    if not (isinstance(max_dim, int) and max_dim >= 1):
        return {"ok": False, "error": "bad_max_dim"}
    if not (width >= 1 and height >= 1):
        return {"ok": False, "error": "bad_dims"}
    long_edge = max(width, height)
    if long_edge <= max_dim:
        return {"ok": True, "resized": False, "width": width, "height": height}
    scale = max_dim / long_edge
    w = max(1, round(width * scale))
    h = max(1, round(height * scale))
    return {"ok": True, "resized": True, "width": w, "height": h, "max_dim": max_dim}


# ---- media_tools.transform_image --------------------------------------------

def transform_image_plan(src_w: int, src_h: int, src_bytes: int,
                         max_kb: int = 0, size_px: int = 0, pixel: str = "") -> dict:
    """Decide the transform pipeline before touching pixels.

    Rules (inferred, deterministic):
      * dims fit + bytes fit + no pixel-format ask  → passthrough ("copy"):
        re-encoding costs quality for nothing.
      * oversized dims → scale so the long edge lands on size_px (never upscale).
      * oversized bytes → target scale estimated from the byte budget; image
        bytes shrink roughly with the *area*, so the linear factor is the
        square root of the byte ratio — clamped so dims never grow.
      * pixel ask ("gray"/"bw") always forces a re-encode even if both budgets
        fit (the output pixels differ, so "copy" would lie).
    Returns a plan the image layer executes; ops ordering is resize → re-encode.
    """
    if not (src_w >= 1 and src_h >= 1 and src_bytes >= 1):
        return {"ok": False, "error": "bad_input"}
    max_bytes = int(max_kb) * 1024 if max_kb else 0
    ops, out_w, out_h = [], src_w, src_h
    if size_px and max(src_w, src_h) > size_px:
        f = size_px / max(src_w, src_h)
        out_w, out_h = max(1, round(src_w * f)), max(1, round(src_h * f))
        ops.append({"op": "resize", "to": [out_w, out_h]})
    if pixel:
        ops.append({"op": "pixel", "mode": str(pixel)})
    if max_bytes and src_bytes > max_bytes:
        # sqrt: bytes track area, area tracks the square of the linear factor.
        lin = (max_bytes / src_bytes) ** 0.5
        out_w, out_h = max(1, round(out_w * lin)), max(1, round(out_h * lin))
        ops.append({"op": "reencode", "target_bytes": max_bytes})
    if not ops:
        return {"ok": True, "passthrough": True, "ops": []}
    return {"ok": True, "passthrough": False, "ops": ops, "width": out_w, "height": out_h}


# ---- photo_search ------------------------------------------------------------

_PHOTO_EXTS = {".jpg", ".jpeg", ".png", ".heic", ".webp", ".tiff", ".gif", ".dng"}


def photo_search_plan(photos: list, query: str = "",
                      import_path: str = "", delete_path: str = "") -> dict:
    """Search the local photo library + plan the import/delete side-ops.

    Guard rails (the reason this is a pure core at all):
      * import: only real photo extensions — a stray file dropped by path
        would end up embedded in conversations forever.
      * delete: the path must name a photo that is IN the search results, so a
        stale UI row can never delete a file the user did not just see.
    """
    q = str(query or "").strip().lower()
    hits = [p for p in (photos or [])
            if isinstance(p, str) and (not q or q in p.lower())]
    out = {"ok": True, "hits": hits, "ops": []}
    if import_path:
        ext = ("." + import_path.rsplit(".", 1)[-1].lower()) if "." in import_path else ""
        if ext not in _PHOTO_EXTS:
            out["ops"].append({"op": "import", "ok": False,
                               "error": "not_a_photo", "path": import_path})
        else:
            out["ops"].append({"op": "import", "ok": True, "path": import_path})
    if delete_path:
        if delete_path not in hits:
            out["ops"].append({"op": "delete", "ok": False,
                               "error": "not_in_results", "path": delete_path})
        else:
            out["ops"].append({"op": "delete", "ok": True, "path": delete_path})
    return out


# ---- capture_url -------------------------------------------------------------

def capture_url_frames(duration_ms: int, frames: int) -> dict:
    """Evenly spaced frame capture schedule over durationMs.

    Evidence: `frames` + `durationMs` params. Rule: N frames at t=0..duration
    inclusive (step = duration/(N-1)) when N>1; a single frame sits at t=0.
    Rejects frames<1 and durations too short to hold the frames at >=1ms apart
    — a zero-step schedule would capture the same instant N times and waste
    the whole budget on duplicates.
    """
    if not (isinstance(frames, int) and frames >= 1):
        return {"ok": False, "error": "bad_frames"}
    if not (isinstance(duration_ms, int) and duration_ms >= 0):
        return {"ok": False, "error": "bad_duration"}
    if frames > 1 and duration_ms < frames - 1:
        return {"ok": False, "error": "duration_too_short",
                "detail": f"{frames} 帧至少需要 {frames - 1}ms"}
    if frames == 1:
        return {"ok": True, "at_ms": [0]}
    step = duration_ms / (frames - 1)
    return {"ok": True, "at_ms": [round(i * step) for i in range(frames)]}
