#!/usr/bin/env python3
"""Load the OpenLumind extension into a CDP-enabled Chrome and print its id.

Chrome 158 removed the `--load-extension` switch, so a lab instance has to be
started with `--remote-debugging-port` and the extension has to be loaded over
CDP (`Extensions.loadUnpacked`). This is the same route the V3 attach evidence
uses; keeping it in one script makes the procedure repeatable instead of
re-typed per session.

Native messaging manifest note (H-0021): a custom `--user-data-dir` makes Chrome
look for the host manifest under `<profile>/NativeMessagingHosts/`, NOT the
per-user directory. This script copies the registered manifest there first, or
the extension connects and the native host is never found.

Usage:
  chrome_ext_load.py --port 9223 --extension DIR [--profile DIR]

Exit codes: 0 loaded; 2 CDP unreachable; 3 load failed.
"""
from __future__ import annotations
import argparse
import json
import os
import shutil
import sys
import time
import urllib.request

import websocket  # websocket-client

NM_NAME = "ai.openlumind.browser.json"


def cdp_ws(port: int, timeout: float = 10.0) -> str:
    deadline = time.time() + timeout
    while time.time() < deadline:
        try:
            with urllib.request.urlopen(f"http://127.0.0.1:{port}/json/version", timeout=1) as r:
                return json.load(r)["webSocketDebuggerUrl"]
        except Exception:
            time.sleep(0.3)
    raise TimeoutError(f"no CDP endpoint on :{port}")


def provide_nm_manifest(profile: str) -> str:
    """Copy the registered host manifest into the profile-scoped directory."""
    src = os.path.expanduser(
        "~/Library/Application Support/Google/Chrome/NativeMessagingHosts/" + NM_NAME)
    if not os.path.exists(src):
        return "no registered manifest (host may not be installable)"
    dst_dir = os.path.join(profile, "NativeMessagingHosts")
    os.makedirs(dst_dir, exist_ok=True)
    dst = os.path.join(dst_dir, NM_NAME)
    shutil.copyfile(src, dst)
    return dst


def load_unpacked(ws_url: str, extension: str) -> str:
    ws = websocket.create_connection(ws_url, timeout=15)
    try:
        ws.send(json.dumps({"id": 1, "method": "Extensions.loadUnpacked",
                            "params": {"path": os.path.abspath(extension)}}))
        while True:
            msg = json.loads(ws.recv())
            if msg.get("id") == 1:
                if "error" in msg:
                    raise RuntimeError(json.dumps(msg["error"])[:300])
                return msg["result"]["id"]
    finally:
        ws.close()


def main(argv=None) -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument("--port", type=int, default=9223)
    ap.add_argument("--extension", required=True)
    ap.add_argument("--profile", help="profile dir to receive the NM manifest")
    a = ap.parse_args(argv)

    if a.profile:
        where = provide_nm_manifest(a.profile)
        print(f"[1] NM manifest: {where}")
    try:
        ws_url = cdp_ws(a.port)
    except TimeoutError as e:
        print(f"[2] {e} — start Chrome with --remote-debugging-port={a.port}")
        return 2
    print(f"[2] CDP: {ws_url}")
    try:
        ext_id = load_unpacked(ws_url, a.extension)
    except Exception as e:
        print(f"[3] loadUnpacked failed: {e}")
        return 3
    print(f"[3] extension loaded: {ext_id}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
