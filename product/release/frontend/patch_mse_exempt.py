#!/usr/bin/env python3
"""Patch extracted 0.14.31 bundle: keep local assembly/model discovery plaintext.

Run after unpack_final.py, before tauri build. Idempotent.
"""
import os, sys

ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), "..", ".."))
DIST = os.environ.get("OPENLUMIND_DIST") or os.path.join(ROOT, "app", "dist")
PATH = os.path.join(DIST, "assets", "i18n-Zx_10Oc8.js")
OLD = 'function De(e){return e.startsWith(`/api/crypto/`)}'
NEW = ('function De(e){return e.startsWith(`/api/crypto/`)||e===`/api/ide/assemble`'
       '||e===`/v1/models`||e===`/api/models`||e===`/api/me`}')

def main():
    s = open(PATH, encoding="utf-8").read()
    if NEW in s:
        print("already patched"); return 0
    if OLD not in s:
        print("ERROR: De function not found", file=sys.stderr); return 1
    open(PATH, "w", encoding="utf-8").write(s.replace(OLD, NEW))
    print("patched", PATH); return 0

if __name__ == "__main__":
    raise SystemExit(main())
