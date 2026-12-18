#!/usr/bin/env python3
"""Wire the pinned frontend's read_skill handler to the gateway skill endpoint.

The baseline bundle is a pinned, minified 0.14.32 build. Its read_skill handler
looks up the user skill directory only; bundled skill bodies live inside the
PyInstaller gateway and are never copied into the app. `ol_bootstrap.js` exposes
`window.__OPENLUMIND_READ_SKILL__`, which fetches `/api/skills/<name>` with the
managed runtime token. This patch inserts one fallback after the handler's local
lookup:

  if (!hit && window.__OPENLUMIND_READ_SKILL__) try { hit = await ... } catch {}

The anchor is deliberately exact: if a future baseline renames the surrounding
minified identifiers, this script fails the build instead of silently shipping a
frontend that still cannot read bundled skills.

Usage:
  OPENLUMIND_DIST=... python3 patch_skill_fallback.py
  OPENLUMIND_DIST=... python3 patch_skill_fallback.py --check
"""
from __future__ import annotations

import glob
import os
import sys
from pathlib import Path

ANCHOR = "_0x102a07=_0xde22e8(_0x2f4f6c,_0x3eb34c);"
FALLBACK = ANCHOR + (
    "if(!_0x102a07&&window.__OPENLUMIND_READ_SKILL__)try{"
    "_0x102a07=await window.__OPENLUMIND_READ_SKILL__(_0x3eb34c);}catch{}"
)
GATE_ANCHOR = "if(_0x155607['type']===_0x1176cc(0x600e)){"
GATE = GATE_ANCHOR + (
    "if(!window.__OPENLUMIND_SKILL_ALLOWED__||!await window.__OPENLUMIND_SKILL_ALLOWED__(_0x155607.name))"
    "return{type:'skill',ok:false,content:'[BLOCKED] REA state unavailable or disabled',failure:{attempted:false,code:'rea_disabled'}};"
)
MARKER = "window.__OPENLUMIND_READ_SKILL__"


def main() -> int:
    raw = os.environ.get("OPENLUMIND_DIST", "").strip()
    if not raw:
        print("OPENLUMIND_DIST is required", file=sys.stderr)
        return 2
    dist = Path(raw).resolve()
    files = [Path(p) for p in glob.glob(str(dist / "assets" / "main-*.js"))]
    if not files:
        print("no assets/main-*.js found", file=sys.stderr)
        return 2
    check = "--check" in sys.argv[1:]

    if check:
        if not any((MARKER in f.read_text(encoding="utf-8") and
                    FALLBACK in f.read_text(encoding="utf-8") and GATE in f.read_text(encoding="utf-8")) for f in files):
            print("skill fallback missing (run prepare_dist.sh)", file=sys.stderr)
            return 1
        print("skill fallback present")
        return 0

    matching = [f for f in files if ANCHOR in f.read_text(encoding="utf-8")]
    if len(matching) != 1:
        print(
            f"expected exactly one main-*.js with the read_skill anchor, found {len(matching)}; "
            "baseline changed — update patch_skill_fallback.py",
            file=sys.stderr,
        )
        return 1
    path = matching[0]
    text = path.read_text(encoding="utf-8")
    if FALLBACK in text and GATE in text:
        print(f"{path.name}: skill fallback already present")
        return 0
    count = text.count(ANCHOR)
    if count != 1:
        print(
            f"{path.name}: expected exactly one read_skill anchor, found {count}; "
            "baseline changed — update patch_skill_fallback.py",
            file=sys.stderr,
        )
        return 1
    if FALLBACK not in text:
        text = text.replace(ANCHOR, FALLBACK, 1)
    if GATE not in text:
        if text.count(GATE_ANCHOR) != 1:
            print("REA local skill gate anchor missing or ambiguous", file=sys.stderr)
            return 1
        text = text.replace(GATE_ANCHOR, GATE, 1)
    path.write_text(text, encoding="utf-8")
    print(f"{path.name}: skill fallback inserted")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
