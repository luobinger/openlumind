#!/usr/bin/env python3
"""Rebrand the obfuscator string table inside the extracted main bundle.

The window title suffix `" — Mr. Day One"` is not a plain literal: it lives in the
obfuscator's base64 string array (decoded at runtime by `_0x55b2(idx)` in 0.14.32), so a
text replacement of the brand in `dist/assets/*.js` cannot touch it — which is why
rebuilding with the i18n pack patched still left the official brand in the window
title. This script rewrites the *encoded* entry instead.

Scheme (reconstructed from the bundle's own decoder and verified by running it):

    stored = custom_b64( utf8(text) )
    alphabet = "abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789+/"

Plain `atob`/`b64decode` yields garbage, which is why a normal base64 pass found
nothing. NOTE: the decoded text is *not* percent-decoded by the runtime; adding a
percent layer here double-encodes every entry (learned the hard way).

Run after unpack/refresh, before `tauri build`. Idempotent (no-op when the table
already carries the local brand).
"""
from __future__ import annotations
import base64
import glob
import os
import re
import sys

ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), "..", ".."))  # product/
DIST = os.environ.get("OPENLUMIND_DIST") or os.path.join(ROOT, "app", "dist")
MAIN_GLOB = os.path.join(DIST, "assets", "main-*.js")
OVERLAY_GLOB = os.path.join(DIST, "assets", "overlay-*.js")
OLD = "Mr. Day One"
NEW = "OpenLumind"


ALPHA = "abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789+/"
STD = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/"
TO_STD = str.maketrans(ALPHA, STD)
TO_CUSTOM = str.maketrans(STD, ALPHA)


def encode(text: str) -> str:
    std = base64.b64encode(text.encode("utf-8")).decode().rstrip("=")
    return std.translate(TO_CUSTOM)


def decode(stored: str) -> str:
    std = stored.rstrip("=").translate(TO_STD)
    std += "=" * (-len(std) % 4)
    return base64.b64decode(std).decode("utf-8", "replace")


def main(argv=None) -> int:
    check_only = "--check" in (argv if argv is not None else sys.argv[1:])
    files = sorted(glob.glob(MAIN_GLOB)) + sorted(glob.glob(OVERLAY_GLOB))
    if not files:
        print("no main-*.js in app/dist/assets", file=sys.stderr)
        return 2
    total = 0
    for path in files:
        total += _patch_file(path, check_only)
    if check_only:
        return 0 if total == 0 else 1
    print(f"done: {total} encoded entr{'y' if total == 1 else 'ies'} patched")
    return 0


def _patch_file(path, check_only):
    with open(path, encoding="utf-8") as fh:
        s = fh.read()

    # The array is a plain literal of base64 strings; find every element that
    # decodes to a string containing the brand and rewrite it in place.
    hits = []
    out = []
    pos = 0
    for m in re.finditer(r"'([A-Za-z0-9+/=]{8,})'", s):
        tok = m.group(1)
        try:
            text = decode(tok)
        except Exception:
            continue
        if OLD not in text:
            continue
        new_text = text.replace(OLD, NEW)
        hits.append((m.start(), text[:60]))
        out.append((m.start(), m.end(), "'" + encode(new_text) + "'"))

    if check_only:
        if hits:
            for off, sample in hits[:10]:
                print(f"{os.path.basename(path)}: encoded entry still branded at {off}: {sample!r}")
            print(f"{os.path.basename(path)}: {len(hits)} entries to patch")
        return len(hits)

    if not hits:
        return 0
    for start, end, repl in reversed(out):
        s = s[:start] + repl + s[end:]
    with open(path, "w", encoding="utf-8") as fh:
        fh.write(s)
    print(f"patched {len(hits)} encoded entr{'y' if len(hits) == 1 else 'ies'} in {os.path.basename(path)}")
    return len(hits)


if __name__ == "__main__":
    raise SystemExit(main())
