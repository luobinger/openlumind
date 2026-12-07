#!/usr/bin/env python3
"""Decode the javascript-obfuscator string table inside the shipped 0.14.31 bundle.

Why this exists: several client contracts (`/api/model-windows`, `/api/office-link/
wanted`, `/api/devices`, `/api/help/grants`) had field names that could only be
guessed from runtime captures. The property names live in a custom-base64 string
table indexed by an obfuscator decoder (`_0x190a`) whose array is *rotated* at
module load. Reading them off the bundle turns a guess into evidence without
needing a live probe run.

The obfuscated shape (verified against `app/dist/assets/main-DJf8tMan.js`):

    const _0x5de526=_0x190a;                       # alias
    (function(_a,_b){ ... _a().push(_a().shift()) })(_0x2a6e, TARGET);  # rotate
    function _0x2a6e(){ ... return _0x35de49; }    # the string array
    function _0x190a(i,k){ i=i-OFFSET; ... }        # the decoder (base64 + cache)

The rotation loop mutates the array until a checksum equals TARGET, so the raw
array order is NOT the final index order — you must run the rotation before you
decode. Rather than re-derive the checksum arithmetic in Python (fragile), this
tool extracts those three snippets verbatim and evaluates them in Node, then
resolves the indices you ask for. Node is already a project dependency (browser
harness + localapi2 JS-truthiness test).

Usage
  python3 scripts/decode_client_strings.py --index 0x42ce,0x1cc2
  python3 scripts/decode_client_strings.py --around "/api/devices"      # show deobfuscated window
  python3 scripts/decode_client_strings.py --around "/api/help/grants" --window 600
  python3 scripts/decode_client_strings.py --index 0x42ce --json
  python3 scripts/decode_client_strings.py --self-check                 # exit 0 iff table decodes

Exit codes: 0 ok, 2 bundle/snippet not found, 3 node failed.
"""
from __future__ import annotations

import argparse
import glob
import json
import os
import re
import subprocess
import sys
import tempfile

HERE = os.path.dirname(os.path.abspath(__file__))
REPO = os.path.abspath(os.path.join(HERE, "..", ".."))  # repo root
DEFAULT_BUNDLE_GLOB = os.path.join(REPO, "product", "app", "dist", "assets", "main-*.js")

# token call form used throughout the bundle, e.g. _0x4a55be(0x42ce)
TOKEN_CALL = re.compile(r"(_0x[0-9a-zA-Z]+)\((0x[0-9a-fA-F]+)\)")


def find_bundle(explicit: str | None) -> str | None:
    if explicit:
        return explicit if os.path.isfile(explicit) else None
    dist_env = os.environ.get("OPENLUMIND_DIST")
    pattern = os.path.join(dist_env, "assets", "main-*.js") if dist_env else DEFAULT_BUNDLE_GLOB
    hits = glob.glob(pattern)
    if not hits:
        return None
    # dist can hold more than one main-*.js (a small entry shim plus the big
    # chunk). The obfuscator table lives in the one that defines _0x190a; fall
    # back to the largest file if none carries the marker.
    for h in sorted(hits, key=os.path.getsize, reverse=True):
        try:
            head = open(h, encoding="utf-8", errors="ignore").read(200_000)
        except OSError:
            continue
        if "function _0x190a(" in head or "_0x5de526=_0x190a" in head:
            return h
    return max(hits, key=os.path.getsize)


def _balanced(src: str, sig_start: int) -> str | None:
    """Return the function body starting at the first '{' after sig_start."""
    try:
        i = src.index("{", sig_start)
    except ValueError:
        return None
    depth = 0
    while i < len(src):
        c = src[i]
        if c == "{":
            depth += 1
        elif c == "}":
            depth -= 1
            if depth == 0:
                return src[sig_start:i + 1]
        i += 1
    return None


def _extract(src: str) -> tuple[str, str, str] | None:
    """Extract (array_fn, decoder_fn, rotation_iife) from the bundle text."""
    m_dec = re.search(r"function _0x190a\(", src)
    m_arr = re.search(r"function _0x2a6e\(", src)
    if not m_dec or not m_arr:
        return None
    dec = _balanced(src, m_dec.start())
    arr = _balanced(src, m_arr.start())
    # rotation IIFE = the first (function(...){...}(_0x2a6e, EXPR)) after the alias
    st = src.find("(function(")
    if st < 0:
        return None
    i = st
    depth = 0
    end = None
    while i < len(src):
        c = src[i]
        if c == "(":
            depth += 1
        elif c == ")":
            depth -= 1
            if depth == 0:
                end = i + 1
                break
        i += 1
    if end is None:
        return None
    rot = src[st:end + 1] if src[end:end + 1] == ";" else src[st:end]
    if not (dec and arr and rot):
        return None
    return arr, dec, rot


def _decode_indices(arr: str, dec: str, rot: str, indices: list[int]) -> dict[str, str]:
    js = arr + "\n" + dec + "\n" + rot + "\n"
    js += "const OUT={};\n"
    js += "for(const i of %s){try{OUT['0x'+i.toString(16)]=_0x190a(i);}catch(e){OUT['0x'+i.toString(16)]='<ERR>';}}\n" % json.dumps(indices)
    js += "console.log(JSON.stringify(OUT));\n"
    fd, path = tempfile.mkstemp(suffix=".js")
    try:
        with os.fdopen(fd, "w", encoding="utf-8") as fh:
            fh.write(js)
        r = subprocess.run(["node", path], capture_output=True, text=True)
    finally:
        try:
            os.unlink(path)
        except OSError:
            pass
    if r.returncode != 0:
        raise RuntimeError("node failed: " + (r.stderr or "").strip()[:400])
    return json.loads(r.stdout)


def deobfuscate_window(src: str, literal: str, window: int, table: dict[str, str]) -> str:
    pos = src.find(literal)
    if pos < 0:
        return ""
    a = max(0, pos - window)
    b = min(len(src), pos + len(literal) + window)
    seg = src[a:b]

    def repl(m: re.Match) -> str:
        key = "0x" + m.group(2)[2:].lower()
        val = table.get(key)
        return f"{m.group(1)}({m.group(2)})=«{val}»" if val is not None else m.group(0)

    return TOKEN_CALL.sub(repl, seg)


def main(argv=None) -> int:
    ap = argparse.ArgumentParser(description=__doc__.split("\n")[0])
    ap.add_argument("--bundle", help="path to the obfuscated main-*.js (default: app/dist/assets/main-*.js)")
    ap.add_argument("--index", help="comma-separated hex indices to decode, e.g. 0x42ce,0x1cc2")
    ap.add_argument("--around", help="literal to locate; decode every token in a window around it")
    ap.add_argument("--window", type=int, default=900, help="chars on each side for --around (default 900)")
    ap.add_argument("--json", action="store_true", help="machine-readable output")
    ap.add_argument("--self-check", action="store_true", help="decode a few anchor indices and exit 0/3")
    args = ap.parse_args(argv)

    bundle = find_bundle(args.bundle)
    if not bundle:
        print("bundle not found (build app/dist first, or pass --bundle)", file=sys.stderr)
        return 2
    src = open(bundle, encoding="utf-8", errors="ignore").read()
    parts = _extract(src)
    if not parts:
        print("could not locate obfuscator array/decoder/rotation in bundle", file=sys.stderr)
        return 2
    arr, dec, rot = parts

    indices: list[int] = []
    if args.index:
        for tok in args.index.split(","):
            tok = tok.strip()
            if tok:
                indices.append(int(tok, 0))
    if args.around:
        pos = src.find(args.around)
        if pos < 0:
            print(f"literal not found: {args.around!r}", file=sys.stderr)
            return 2
        a = max(0, pos - args.window)
        b = min(len(src), pos + len(args.around) + args.window)
        for m in TOKEN_CALL.finditer(src[a:b]):
            indices.append(int(m.group(2), 16))
    if args.self_check and not indices:
        indices = [0x42ce, 0x1cc2]
    # de-dup, keep order
    seen = set()
    uniq = [i for i in indices if not (i in seen or seen.add(i))]

    if not uniq:
        print("nothing to decode: pass --index or --around", file=sys.stderr)
        return 2

    try:
        table = _decode_indices(arr, dec, rot, uniq)
    except RuntimeError as e:
        print(str(e), file=sys.stderr)
        return 3

    if args.self_check:
        # anchors from the shipped bundle: 0x42ce->devices, 0x1cc2->isArray
        ok = table.get("0x42ce") == "devices" and table.get("0x1cc2") == "isArray"
        print("self-check:", "OK" if ok else "FAIL", json.dumps(table, ensure_ascii=False))
        return 0 if ok else 3

    if args.json:
        out = {"bundle": bundle, "table": table}
        if args.around:
            out["window"] = deobfuscate_window(src, args.around, args.window, table)
        print(json.dumps(out, ensure_ascii=False, indent=1))
        return 0

    for i in uniq:
        key = "0x%x" % i
        print(f"{key:>8}  {table.get(key)}")
    if args.around:
        print("\n--- deobfuscated window ---")
        print(deobfuscate_window(src, args.around, args.window, table))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
