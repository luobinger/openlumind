"""avatar_cache reconstruction (mdo 0.14.21): content-addressed avatar fetch/cache.

fetch(url, cache_dir): download (bounded), sha256 content-addressed filename with
ext from content-type; dedupe (second fetch returns same path, no rewrite).

Verify: python test_avatar_cache.py (uses recon/static_site as origin)
"""
from __future__ import annotations
import hashlib
import os
import urllib.request

MAX_BYTES = 5 * 1024 * 1024
_EXT = {"image/png": ".png", "image/jpeg": ".jpg", "image/webp": ".webp", "image/gif": ".gif"}


def fetch(url: str, cache_dir: str, timeout: float = 5.0) -> dict:
    req = urllib.request.Request(url, headers={"User-Agent": "mdo-avatar/1"})
    with urllib.request.urlopen(req, timeout=timeout) as r:
        ct = (r.headers.get_content_type() if r.headers else "") or ""
        data = r.read(MAX_BYTES)
    key = hashlib.sha256(data).hexdigest()
    ext = _EXT.get(ct, os.path.splitext(url.split("?")[0])[1] or "")
    os.makedirs(cache_dir, exist_ok=True)
    path = os.path.join(cache_dir, key + ext)
    existed = os.path.exists(path)
    if not existed:
        tmp = path + ".tmp"
        with open(tmp, "wb") as f:
            f.write(data)
        os.replace(tmp, path)
    return {"path": path, "key": key, "bytes": len(data), "cached": existed}
