#!/usr/bin/env python3
"""Rebrand the extracted 0.14.32 frontend assets (idempotent).

The window title comes from the bundle's i18n table (`titlebar.title`), not from
`index.html`: `tauri.conf.json` says title "OpenLumind" with `hiddenTitle: true`,
yet the running window still reads `temp — Mr. Day One` because the frontend
overwrites the title with the official brand string. The bootstrap can rewrite
`document.title`, but the native window title is already composed by then.

So the brand has to go at the asset level, like `patch_mse_exempt.py`:

    "Mr. Day One" / "Mr.\\x20Day\\x20One" -> "OpenLumind" in dist/*.html + dist/assets/*.{js,css}

Run after any `unpack_final.py` refresh, before `tauri build`. Idempotent.
"""
from __future__ import annotations
import glob
import os
import sys

ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), "..", ".."))  # product/
DIST = os.environ.get("OPENLUMIND_DIST") or os.path.join(ROOT, "app", "dist")
BRAND = "Mr. Day One"
BRAND_ESCAPED = r"Mr.\x20Day\x20One"
NEW = "OpenLumind"
# Only display copy: the domain `mrday.one` is handled at runtime by the bootstrap
# (official-domain rewrite), and binary/target names are out of scope here.
# ol_bootstrap.js is generated from recon/frontend_extract/ol_bootstrap.js and is
# guarded by node --check + the behavioural harness; never rewrite it here.


def targets_for(dist_dir: str = DIST) -> list[str]:
    return (
        sorted(glob.glob(os.path.join(dist_dir, "*.html")))
        + [
            p
            for p in sorted(glob.glob(os.path.join(dist_dir, "assets", "*.js")))
            if not p.endswith("ol_bootstrap.js")
        ]
        + sorted(glob.glob(os.path.join(dist_dir, "assets", "*.css")))
    )


def main(argv=None) -> int:
    check_only = "--check" in (argv if argv is not None else sys.argv[1:])
    total_files = 0
    total_hits = 0
    leftovers = []
    for path in targets_for(DIST):
        if not os.path.exists(path):
            continue
        with open(path, encoding="utf-8") as fh:
            s = fh.read()
        hits = s.count(BRAND) + s.count(BRAND_ESCAPED)
        if not hits:
            continue
        total_files += 1
        total_hits += hits
        if check_only:
            leftovers.append((path, hits))
            continue
        with open(path, "w", encoding="utf-8") as fh:
            fh.write(s.replace(BRAND, NEW).replace(BRAND_ESCAPED, NEW))
        print(f"patched {os.path.relpath(path, ROOT)}: {hits} occurrence(s)")
    if check_only:
        if leftovers:
            for path, hits in leftovers:
                print(f"LEFTOVER {os.path.relpath(path, ROOT)}: {hits}")
            return 1
        print("clean: no official brand in dist shell/assets")
        return 0
    print(f"done: {total_files} file(s), {total_hits} occurrence(s)")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
