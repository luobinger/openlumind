#!/usr/bin/env python3
"""Extract mdo 0.14.31 Tauri frontend via chained-fixup rebase table.

Strategy: Tauri embeds assets as phf_map{key => include_bytes!(brotli)}. On arm64
macOS the key/value pointers are stored in __DATA_CONST and rebased via
LC_DYLD_CHAINED_FIXUPS. `dyld_info -fixups` gives (slot_addr -> target_vaddr).
Iterate slots in address order; a slot whose target begins with '/assets/' or
'/index.html' is a key; a slot whose target is a decompressible brotli stream is
a value. Pair them by encounter order (key then its value) and write files.
"""
import re, struct, subprocess, sys, os, brotli

BIN = sys.argv[1] if len(sys.argv) > 1 else "/Applications/Mr. Day One.app/Contents/MacOS/Mr. Day One"
OUT = sys.argv[2] if len(sys.argv) > 2 else "recon/frontend_extract/out"
BASE = 0x100000000

data = open(BIN, "rb").read()
text = subprocess.run(["dyld_info", "-fixups", BIN], capture_output=True, text=True).stdout
fix = {}
for line in text.splitlines():
    m = re.search(r'__(?:DATA_CONST|DATA)\s+__\S+\s+0x([0-9A-F]+)\s+rebase\s+0x([0-9A-F]+)', line)
    if m:
        fix[int(m.group(1), 16)] = int(m.group(2), 16)

def key_at(v):
    o = v - BASE
    if o < 0 or o >= len(data): return None
    m = re.match(rb'^/(?:assets/)?[A-Za-z0-9._-]+\.(?:js|css|html|woff2?|png|svg|ico|json)', data[o:o+160])
    return m.group(0).decode() if m else None

def try_brotli(v):
    o = v - BASE
    if o < 0 or o >= len(data) - 16: return None
    if data[o] not in (0x1b,0x3b,0x5b,0x7b,0x9b,0xbb,0xdb,0xfb): return None
    d = brotli.Decompressor()
    try:
        out = d.process(data[o:o+4_000_000])
        return out if out and len(out) > 100 else None
    except Exception:
        return None

os.makedirs(OUT, exist_ok=True)
keys = []
vals = []
for slot in sorted(fix):
    v = fix[slot]
    k = key_at(v)
    if k:
        keys.append((slot, k)); continue
    b = try_brotli(v)
    if b:
        vals.append((slot, v, b))

print(f"keys={len(keys)} vals={len(vals)}")
# Pair by slot order: each key slot followed by its value slot (phf keys array then vals array? observed interleaved)
# Use nearest value slot after key slot first; fallback index pairing.
used = set(); paired = 0
for slot, k in keys:
    cand = None
    for vs, vv, vb in vals:
        if vs > slot and (vs, vv) not in used and (vs - slot) < 0x2000:
            cand = (vs, vv, vb); break
    if cand is None:
        continue
    used.add((cand[0], cand[1])); paired += 1
    safe = k.lstrip("/").replace("..", "_")
    dest = os.path.join(OUT, safe)
    os.makedirs(os.path.dirname(dest), exist_ok=True)
    open(dest, "wb").write(cand[2])
    if paired <= 10:
        print("OK", k, len(cand[2]), "from", hex(cand[1]))
print(f"paired+written {paired} assets to {OUT}")
