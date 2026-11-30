#!/usr/bin/env python3
"""FINAL: extract mdo 0.14.31 embedded frontend from arm64 Mach-O via fixups.

Every rebase slot in __DATA_CONST = (target_ptr, length). Keys point at
'/assets/...'; values are brotli streams. Pair key slot with nearest decompressible
value slot, write to out/. Verified: index.html + main JS decode correctly.
"""
import re, struct, subprocess, sys, os, bisect, brotli

BIN = sys.argv[1] if len(sys.argv) > 1 else "/Applications/Mr. Day One.app/Contents/MacOS/Mr. Day One"
OUT = sys.argv[2] if len(sys.argv) > 2 else "recon/frontend_extract/out"
BASE = 0x100000000
DC, DCOFF = 0x103958000, 60129280
data = open(BIN, "rb").read()
def v2o(v): return v - DC + DCOFF

text = subprocess.run(["dyld_info", "-fixups", BIN], capture_output=True, text=True).stdout
fix = {}
for line in text.splitlines():
    m = re.search(r'__(?:DATA_CONST|DATA)\s+__\S+\s+0x([0-9A-F]+)\s+rebase\s+0x([0-9A-F]+)', line)
    if m:
        fix[int(m.group(1), 16)] = int(m.group(2), 16)

keys, vals = [], []
for slot in sorted(fix):
    tgt = fix[slot]
    ln = struct.unpack("<Q", data[v2o(slot)+8:v2o(slot)+16])[0]
    o = tgt - BASE
    if not (0 <= o < len(data)): continue
    m = re.match(rb'^/(?:assets/)?[A-Za-z0-9._-]+\.(?:js|css|html|woff2?|png|svg|ico|json|txt)', data[o:o+200])
    if m:
        keys.append((slot, m.group(0).decode())); continue
    if 0 < ln < 10_000_000 and o + ln <= len(data):
        try:
            out = brotli.decompress(data[o:o+ln])
            if out: vals.append((slot, tgt, out))
        except Exception: pass

os.makedirs(OUT, exist_ok=True)
vs = [v[0] for v in vals]
used, written = set(), 0
for ks, k in keys:
    i = bisect.bisect_left(vs, ks)
    cand = None
    for j in (i-1, i, i+1):
        if 0 <= j < len(vals) and j not in used: cand = j; break
    if cand is None: continue
    used.add(cand); written += 1
    safe = k.lstrip("/").replace("..", "_")
    dest = os.path.join(OUT, safe)
    os.makedirs(os.path.dirname(dest), exist_ok=True)
    open(dest, "wb").write(vals[cand][2])
print(f"extracted {written} assets -> {OUT}")
