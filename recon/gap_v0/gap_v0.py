"""Batch reconstruction of 0.14.31-only V0 modules (feasible/offline subset).

Semantics inferred (V1 static) + pure functions with tests. image_clipboard has a
real behavioral test on macOS pasteboard.

Covers: image_clipboard, computer_lock, deep_links, ui_language, assembly_frame,
gateway_route.

Verify: python test_gap_v0.py
"""
from __future__ import annotations
import base64, os, subprocess
from urllib.parse import urlsplit, parse_qs


# ---- image_clipboard: put an image file on the macOS pasteboard ----
def copy_image(path: str) -> bool:
    if not os.path.exists(path):
        return False
    script = f'set the clipboard to (read (POSIX file "{path}") as «class PNGf»)'
    r = subprocess.run(["osascript", "-e", script], capture_output=True, text=True, timeout=8)
    return r.returncode == 0


def clipboard_info() -> str:
    r = subprocess.run(["osascript", "-e", "clipboard info"], capture_output=True, text=True, timeout=8)
    return r.stdout.strip()


# ---- computer_lock: build (not execute) the lock command ----
def lock_command():
    return ["pmset", "displaysleepnow"]


def should_lock(mode: str) -> bool:
    return (mode or "").strip().lower() in ("manual", "on_idle", "idle", "auto")


# ---- deep_links: parse/validate openlumind:// (or legacy mrday://) ----
_ALLOWED_SCHEMES = ("openlumind", "mrday")


def parse_deep_link(url: str):
    u = urlsplit(url.strip())
    scheme = u.scheme.lower()
    if scheme not in _ALLOWED_SCHEMES:
        return None
    return {"scheme": scheme, "host": u.netloc.lower(),
            "path": u.path.lstrip("/"), "query": {k: v[0] if v else "" for k, v in parse_qs(u.query).items()}}


# ---- ui_language: normalize BCP-47 tag / pick best available ----
def normalize_lang(tag: str) -> str:
    parts = str(tag or "").strip().replace("_", "-").split("-")
    if not parts or not parts[0]:
        return "en"
    out = [parts[0].lower()]
    for p in parts[1:]:
        out.append(p.upper() if len(p) == 2 else p)
    return "-".join(out)


def pick_language(available, preferred) -> str:
    pref = normalize_lang(preferred)
    norm = {normalize_lang(a): a for a in available}
    if pref in norm:
        return norm[pref]
    base = pref.split("-")[0]
    for k, v in norm.items():
        if k.split("-")[0] == base:
            return v
    return available[0] if available else "en"


# ---- assembly_frame: 4-byte LE length-prefixed framing ----
def frame(payload: bytes) -> bytes:
    return len(payload).to_bytes(4, "little") + payload


def unframe(buf: bytes):
    out = []
    i = 0
    while i + 4 <= len(buf):
        n = int.from_bytes(buf[i:i + 4], "little")
        if i + 4 + n > len(buf):
            break
        out.append(buf[i + 4:i + 4 + n])
        i += 4 + n
    return out


# ---- gateway_route: local gateway route table ----
_ROUTES = {"/look": "look", "/run": "run", "/api/crypto/pubkey": "mse_pubkey"}


def gateway_route(path: str):
    p = path.split("?")[0]
    return _ROUTES.get(p)
