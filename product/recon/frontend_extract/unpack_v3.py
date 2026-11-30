#!/usr/bin/env python3
"""Extract ALL mdo 0.14.31 embedded frontend assets (Tauri 2 / phf 0.13).

Each rebase slot in __DATA_CONST holds (target_ptr, length). Key slots point at
'/assets/...' strings; value slots hold brotli-compressed bytes. Pair by slot
address order (phf interleaves key/val), verify by brotli decompress.
"""
import re, struct, subprocess, sys, os, brotli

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

def read_slot(slot):
    if slot + 16 > len(data): return 0
    ln = struct.unpack("<Q", data[v2o(slot)+8:v2o(slot)+16])[0]
    return ln

def key_of(tgt):
    o = tgt - BASE
    if o < 0 or o >= len(data): return None
    m = re.match(rb'^/(?:assets/)?[A-Za-z0-9._-]+\.(?:js|css|html|woff2?|png|svg|ico|json|txt)', data[o:o+200])
    return m.group(0).decode() if m else None

def decompress(tgt, ln):
    o = tgt - BASE
    if o < 0 or ln <= 0 or o + ln > len(data): return None
    try: return brotli.decompress(data[o:o+ln])
    except Exception: return None

os.makedirs(OUT, exist_ok=True)
slots = sorted(fix)
pending_key = None
written = 0
for slot in slots:
    tgt = fix[slot]
    ln = read_slot(slot)
    k = key_of(tgt)
    if k:
        pending_key = k
        continue
    if pending_key:
        out = decompress(tgt, ln)
        if out is not None:
            safe = pending_key.lstrip("/").replace("..", "_")
            dest = os.path.join(OUT, safe)
            os.makedirs(os.path.dirname(dest), exist_ok=True)
            open(dest, "wb").write(out)
            written += 1
            if written <= 12:
                print("OK", pending_key, len(out))
        pending_key = None
print(f"\nextracted {written} frontend assets to {OUT}")
