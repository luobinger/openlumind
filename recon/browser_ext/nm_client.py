#!/usr/bin/env python3
"""browser_ext native-messaging client / verifier for Mr. Day One.

The mdo Chrome extension (id nkikgplegbaljbdemdickeadfioopmmb) talks to the app
binary over Chrome native messaging: stdio, each frame = uint32 length
(native/little-endian) + UTF-8 JSON. This tool can:
  --verify-extension   check the installed extension files against known hashes
  --print-protocol     dump the reconstructed message schema / OPS
  --handshake[--force] spawn the host binary as native host, send {t:hello},
                       wait <=10s for the greeting frame, print it.
                       (--force required: while the app is already running a
                        second instance will hand off via deep-link and not
                        act as host; with no host mode it may open the UI.)

Reference: docs/browser_ext_协议与重建.md
"""
from __future__ import annotations

import argparse
import hashlib
import json
import os
import struct
import subprocess
import sys
import time

HOST_NAME = "ai.mrdayone.browser"
HOST_BIN = "/Applications/Mr. Day One.app/Contents/MacOS/Mr. Day One"
EXT_ID = "nkikgplegbaljbdemdickeadfioopmmb"
EXT_DIR = os.path.expanduser(
    f"~/Library/Application Support/Google/Chrome/Profile 6/Extensions/{EXT_ID}/1.0.0_0")
KNOWN_HASHES = {
    "manifest.json": "3034483b71b7b04e8d4288621861f2d9beb6fafb6b3785aad2e6eaae51ad5aa2",
    "background.js": "d8608d95d0a2379f5abf0d011cd4e735b2a9df710786caa0f0e64da9e339a10c",
    "popup.js": "ef18b6bb0d2a0d1d4b622862b13bc68cdd7da974cf82c72dc377c21b6a4422fe",
    "popup.html": "c9c992e10f0c9e4d2ed943503cb8329a76de7c3467deac78d82565494a3a5f58",
}
OPS = ["tabs.list", "tabs.get", "tabs.create", "tabs.adopt", "tabs.navigate",
       "tabs.activate", "tabs.close", "dbg.attach", "dbg.detach", "dbg.send"]
SCHEMA = {
    "framing": "uint32 native-endian length + UTF-8 JSON (Chrome native messaging)",
    "E->H": ["{t:'hello', version, ua, brands[]}", "{t:'res', id, ok, result|error}",
             "{t:'ev', kind:'cdp'|'detached'|'tab', ...}"],
    "H->E": ["greeting (first frame, <=10s)", "{t:'ide', up:bool}",
             "{t:'req', id, op, args}"],
    "ops": OPS,
}


def frame(obj: dict) -> bytes:
    body = json.dumps(obj, ensure_ascii=False).encode("utf-8")
    return struct.pack("@I" if sys.byteorder == "little" else ">I", len(body)) + body


def read_frame(stream) -> dict | None:
    hdr = stream.read(4)
    if len(hdr) < 4:
        return None
    (n,) = struct.unpack("@I" if sys.byteorder == "little" else ">I", hdr)
    buf = b""
    while len(buf) < n:
        chunk = stream.read(n - len(buf))
        if not chunk:
            return None
        buf += chunk
    return json.loads(buf.decode("utf-8"))


def verify_extension() -> int:
    if not os.path.isdir(EXT_DIR):
        print(f"extension dir missing: {EXT_DIR}")
        return 2
    bad = 0
    for name, want in KNOWN_HASHES.items():
        p = os.path.join(EXT_DIR, name)
        got = hashlib.sha256(open(p, "rb").read()).hexdigest() if os.path.exists(p) else "<missing>"
        ok = got == want
        bad += 0 if ok else 1
        print(f"  {'OK ' if ok else 'BAD'} {name:14s} {got}")
    print("extension matches" if bad == 0 else f"{bad} file(s) differ")
    return 0 if bad == 0 else 1


def app_running() -> bool:
    try:
        out = subprocess.run(["pgrep", "-f", "Mr. Day One.app/Contents/MacOS/Mr. Day One"],
                             capture_output=True, text=True).stdout.strip()
        return bool(out)
    except Exception:
        return False


def handshake(force: bool) -> int:
    if app_running() and not force:
        print("app is already running -> a second instance will deep-link hand off, "
              "not act as native host. Re-run with --force to try anyway.")
        return 3
    print(f"spawning host: {HOST_BIN}  arg=chrome-extension://{EXT_ID}/")
    proc = subprocess.Popen([HOST_BIN, f"chrome-extension://{EXT_ID}/"],
                            stdin=subprocess.PIPE, stdout=subprocess.PIPE,
                            stderr=subprocess.DEVNULL)
    try:
        proc.stdin.write(frame({"t": "hello", "version": "1.0.0",
                                "ua": "nm_client/1.0", "brands": []}))
        proc.stdin.flush()
        deadline = time.time() + 10
        while time.time() < deadline:
            msg = read_frame(proc.stdout)
            if msg is not None:
                print("GREETING/RESPONSE:", json.dumps(msg, ensure_ascii=False)[:400])
                return 0
        print("no frame within 10s (host not in native-messaging mode, or app opened UI)")
        return 1
    finally:
        try:
            proc.terminate()
        except Exception:
            pass


def main() -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument("--verify-extension", action="store_true")
    ap.add_argument("--print-protocol", action="store_true")
    ap.add_argument("--handshake", action="store_true")
    ap.add_argument("--force", action="store_true")
    a = ap.parse_args()
    if a.print_protocol:
        print(json.dumps(SCHEMA, ensure_ascii=False, indent=2))
        return 0
    if a.verify_extension:
        return verify_extension()
    if a.handshake:
        return handshake(a.force)
    ap.print_help()
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
