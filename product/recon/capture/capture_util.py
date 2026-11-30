"""Port of pure helpers from mdo v0.14.7 `capture.rs`.

- b64: standard base64 encoder.
- host_is_local: decide if a URL host is local/loopback/LAN (drives browser capture gating).
- pick_browser: choose an installed Chromium browser honoring explicit pref > system default > list order; report missing pref honestly.

Verify: python test_capture_util.py
"""
from __future__ import annotations
import re

_B64 = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/"


def b64(data: bytes) -> str:
    out = []
    for i in range(0, len(data), 3):
        chunk = data[i:i + 3]
        b0 = chunk[0]
        b1 = chunk[1] if len(chunk) > 1 else 0
        b2 = chunk[2] if len(chunk) > 2 else 0
        out.append(_B64[b0 >> 2])
        out.append(_B64[((b0 & 0x03) << 4) | (b1 >> 4)])
        out.append(_B64[((b1 & 0x0f) << 2) | (b2 >> 6)] if len(chunk) > 1 else "=")
        out.append(_B64[b2 & 0x3f] if len(chunk) > 2 else "=")
    return "".join(out)


def host_is_local(url: str) -> bool:
    after = url.split("://", 1)[1] if "://" in url else url
    authority = re.split(r"[/?#]", after, 1)[0]
    hostport = authority.rsplit("@", 1)[-1]
    if hostport.startswith("["):
        host = hostport[1:].split("]", 1)[0]
    else:
        host = hostport.split(":", 1)[0]
    h = host.strip().lower()
    if not h:
        return False
    if h == "localhost" or h.endswith(".localhost") or h.endswith(".local") or h in ("::1", "0.0.0.0"):
        return True
    if h.startswith("127.") or h.startswith("10.") or h.startswith("192.168.") or h.startswith("169.254."):
        return True
    if h.startswith("172."):
        rest = h[4:].split(".", 1)[0]
        if rest.isdigit() and 16 <= int(rest) <= 31:
            return True
    return "." not in h


def pick_browser(installed, pref, system_default):
    """installed: list of (id, path). Returns (id, path, missing?) or None."""
    want = pref.strip().lower() if isinstance(pref, str) else None
    if want == "":
        want = None
    if want is not None:
        for k, p in installed:
            if k == want:
                return (k, p, None)
        if not installed:
            return None
        k, p = installed[0]
        return (k, p, want)
    if system_default is not None:
        for k, p in installed:
            if k == system_default:
                return (k, p, None)
    if not installed:
        return None
    k, p = installed[0]
    return (k, p, None)
