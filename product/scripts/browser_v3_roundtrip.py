#!/usr/bin/env python3
"""Browser V3 attach round trip — the runtime evidence harness.

Run AFTER the service window is open (Chrome running with the OpenLumind
extension loaded). Deliberately starts NOTHING: if the control bridge (native
host, port 48630) is not listening this exits 2 with the preflight pointer,
because a script that launches Chrome itself would violate the no-background-
services rule and mask the very precondition it is meant to verify.

Evidence produced on success (each step printed):
  1. bridge reachable → native host alive
  2. tabs.list        → extension↔host channel speaks the OPS protocol
  3. dbg Runtime.evaluate on a tab → real CDP round trip through the extension

Exit codes: 0 round trip complete; 2 bridge/precondition missing; 3 protocol
failure mid-trip.
"""
import json
import os
import socket
import sys

sys.path.insert(0, os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "openlumind_browser"))
from native_host import read_control_token

PORT = 48630
TIMEOUT = 10


def rpc(op, args=None):
    token = read_control_token()
    if not token:
        raise FileNotFoundError("browser bridge token missing; start OpenLumind once to create it")
    s = socket.create_connection(("127.0.0.1", PORT), timeout=TIMEOUT)
    try:
        cmd = {"op": op, "token": token} if op in ("status", "events") else {"op": op, "args": args or {}, "token": token}
        s.sendall(json.dumps(cmd).encode() + b"\n")
        # CDP events (t:"ev") interleave with op responses on this socket —
        # observed live: a DOM.setChildNodes event displaced a querySelector
        # response mid-run. Read until a NON-event message arrives; events are
        # the events channel's business (rpc("events")), not ours.
        data = b""
        while True:
            while b"\n" not in data:
                chunk = s.recv(65536)
                if not chunk:
                    raise RuntimeError("bridge closed mid-response")
                data += chunk
            line, data = data.split(b"\n", 1)
            msg = json.loads(line)
            if msg.get("t") != "ev":
                return msg
    finally:
        s.close()


def main():
    # 1) bridge alive?
    try:
        st = rpc("status")
    except OSError as e:
        print(f"[2] control bridge not listening on {PORT} ({e})")
        print("    preflight:  python3 recon/browser_v3/test_browser_v3.py")
        print("    start the window: load openlumind_browser/extension in Chrome;")
        print("    the extension spawns the native host, which opens the bridge.")
        return 2
    print(f"[1] bridge OK: {json.dumps(st, ensure_ascii=False)[:200]}")

    # 2) extension channel
    # OPS shapes per mock_harness.mjs: response is {ok, result:{tabs:[…],
    # focusedWindowId}}; tab objects carry `id` (NOT tabId).
    tabs = rpc("tabs.list")
    result = tabs.get("result") or {}
    tabs_list = result.get("tabs") or []
    if not (tabs.get("ok") and tabs_list):
        print(f"[3] tabs.list failed: {json.dumps(tabs, ensure_ascii=False)[:300]}")
        return 3
    print(f"[2] extension channel OK: {len(tabs_list)} tab(s), "
          f"focusedWindowId={result.get('focusedWindowId')}")

    # 3) real CDP round trip on the first tab
    tab = tabs_list[0]
    if tab.get("id") is None:
        print("[4] tab has no id — cannot drive CDP")
        return 3
    # CDP requires an explicit attach per tab (OPS: dbg.attach → T<tabId>).
    a = rpc("dbg.attach", {"tabId": tab["id"]})
    if not a.get("ok"):
        print(f"[4] dbg.attach failed: {json.dumps(a, ensure_ascii=False)[:300]}")
        return 3
    print(f"[3] dbg.attach OK: {json.dumps(a.get('result'), ensure_ascii=False)[:120]}")
    expr = "1+1"
    r = rpc("dbg.send", {"tabId": tab["id"], "method": "Runtime.evaluate",
                         "params": {"expression": expr, "returnByValue": True}})
    if not r.get("ok"):
        print(f"[4] CDP round trip failed: {json.dumps(r, ensure_ascii=False)[:300]}")
        rpc("dbg.detach", {"tabId": tab["id"]})
        return 3
    res = r.get("result") or {}
    value = (res.get("result") or {}).get("value", res.get("value"))
    rpc("dbg.detach", {"tabId": tab["id"]})
    if value != 2:
        print(f"[4] evaluate returned {value!r}, expected 2")
        return 3
    print(f"[3] CDP round trip OK: Runtime.evaluate({expr}) == {value} on tab {tab['id']}")
    print("V3 ATTACH EVIDENCE COMPLETE")
    return 0


if __name__ == "__main__":
    sys.exit(main())
