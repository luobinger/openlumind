"""text_encoding reconstruction: detect + decode text bytes, else mark binary.

Order: BOM (UTF-8/UTF-16) -> NUL heuristic -> UTF-8 -> GB18030(GBK) -> binary,
guarding each non-BOM guess with a printable-ratio check so random bytes don't
get mis-read as GBK.

Verify: python test_text_encoding.py
"""
from __future__ import annotations


def _printable_ratio(s: str) -> float:
    if not s:
        return 0.0
    ok = sum(1 for ch in s if ch.isprintable() or ch in "\t\r\n")
    return ok / len(s)


def _try(data: bytes, enc: str):
    try:
        s = data.decode(enc)
    except (UnicodeDecodeError, LookupError):
        return None
    return s if _printable_ratio(s) >= 0.9 else None


def detect(data: bytes) -> str:
    if data[:3] == b"\xef\xbb\xbf":
        return "UTF-8"
    if data[:2] in (b"\xff\xfe", b"\xfe\xff"):
        return "UTF-16"
    if not data:
        return "UTF-8"
    if b"\x00" in data[:4096]:
        return "binary"
    if _try(data, "utf-8") is not None:
        return "UTF-8"
    if _try(data, "gb18030") is not None:
        return "GBK"
    return "binary"


def decode(data: bytes):
    enc = detect(data)
    if enc == "UTF-8":
        text = data[3:].decode("utf-8") if data[:3] == b"\xef\xbb\xbf" else data.decode("utf-8")
    elif enc == "UTF-16":
        text = data.decode("utf-16")
    elif enc == "GBK":
        text = data.decode("gb18030")
    else:
        return None, "binary"
    return text, enc
