#!/usr/bin/env python3
"""Extract Tauri v2 embedded frontend from an arm64 Mach-O binary.

Format (tauri-codegen embedded_assets.rs): phf_map!{ key => include_bytes!(brotli) },
each phf entry is (key_ptr:u64, key_len:u64, val_ptr:u64, val_len:u64) in the binary.
key strings are plain; values are brotli-compressed. __TEXT vmaddr - fileoff gives
the slide: virtual = 0x100000000 + file_offset when __TEXT fileoff=0.
"""
import os, sys, struct, re, brotli

BASE = 0x100000000

def load(path):
    data = open(path, "rb").read()
    return data

def key_offsets(data):
    # find all "/assets/<name>.<ext>" and "/index.html" style keys with byte offsets
    out = {}
    for m in re.finditer(rb'/(?:assets/)?[A-Za-z0-9._-]+\.(?:js|css|html|woff2?|png|svg|ico|json)', data):
        s = m.group(0).decode("ascii", "ignore")
        if s not in out:
            out[s] = m.start()
    return out

def find_entry(data, key, key_off, base=BASE):
    addr = base + key_off
    n = len(key)
    pat = struct.pack("<QQ", addr, n)
    pos = data.find(pat)
    found = []
    while pos >= 0:
        found.append(pos)
        pos = data.find(pat, pos + 1)
        if len(found) > 8: break
    return found

def extract(data, key, key_off, entry_pos, base=BASE):
    # entry layout: 8 key_ptr, 8 key_len, 8 val_ptr, 8 val_len
    val_ptr, val_len = struct.unpack("<QQ", data[entry_pos+16:entry_pos+32])
    off = val_ptr - base
    if off < 0 or off + val_len > len(data):
        return None
    raw = data[off:off+val_len]
    try:
        out = brotli.decompress(raw)
        return out
    except Exception:
        return None

def main():
    binpath = sys.argv[1] if len(sys.argv) > 1 else "/Applications/Mr. Day One.app/Contents/MacOS/Mr. Day One"
    outdir = sys.argv[2] if len(sys.argv) > 2 else "recon/frontend_extract/out"
    data = load(binpath)
    keys = key_offsets(data)
    print(f"binary {len(data)} bytes; {len(keys)} candidate keys")
    os.makedirs(outdir, exist_ok=True)
    ok = 0; tried = 0
    for key, off in sorted(keys.items()):
        entries = find_entry(data, key, off)
        if not entries: continue
        for ep in entries:
            tried += 1
            content = extract(data, key, off, ep)
            if content is None: continue
            # sanity: JS/CSS/HTML/woff should be printable-ish or have magic
            safe = key.lstrip("/").replace("..", "_")
            dest = os.path.join(outdir, safe)
            os.makedirs(os.path.dirname(dest), exist_ok=True)
            open(dest, "wb").write(content)
            ok += 1
            print(f"OK  {key} -> {len(content)} bytes")
            break
    print(f"\nextracted {ok} assets (tried {tried} entries)")

if __name__ == "__main__":
    main()
