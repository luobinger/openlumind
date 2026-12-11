#!/usr/bin/env python3
"""Patch extracted 0.14.32 bundle: keep local assembly/model discovery plaintext.

Run after unpack_final.py, before tauri build. Idempotent.
Supports `--check` for single-source verification in prepare_dist.sh.
"""
import glob
import os
import sys

ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), "..", ".."))
DIST = os.environ.get("OPENLUMIND_DIST") or os.path.join(ROOT, "app", "dist")
OLD = 'function Te(e){return e.startsWith(`/api/crypto/`)}'
NEW = ('function Te(e){return e.startsWith(`/api/crypto/`)||e===`/api/ide/assemble`'
       '||e===`/v1/models`||e===`/api/models`||e===`/api/me`}')


def find_i18n_chunk(dist_dir: str = DIST) -> str:
    candidates = sorted(glob.glob(os.path.join(dist_dir, "assets", "i18n-*.js")))
    matches = []
    for path in candidates:
        text = open(path, encoding="utf-8").read()
        if OLD in text or NEW in text:
            matches.append(path)
    if len(matches) != 1:
        raise FileNotFoundError(
            f"expected 1 i18n chunk containing Te() in {dist_dir}/assets, found {len(matches)}: {matches}"
        )
    return matches[0]


def main(argv=None):
    check_only = "--check" in (argv if argv is not None else sys.argv[1:])
    try:
        path = find_i18n_chunk(DIST)
    except FileNotFoundError as exc:
        print(f"ERROR: {exc}", file=sys.stderr)
        return 1
    s = open(path, encoding="utf-8").read()
    if NEW in s:
        print("MSE exemption present" if check_only else "already patched")
        return 0
    if check_only:
        print(f"ERROR: {os.path.basename(path)} lacks the MSE exemption patch", file=sys.stderr)
        return 1
    if OLD not in s:
        print("ERROR: Te function not found", file=sys.stderr)
        return 1
    open(path, "w", encoding="utf-8").write(s.replace(OLD, NEW))
    print("patched", path)
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
