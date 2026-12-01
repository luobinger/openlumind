#!/usr/bin/env python3
"""Control OpenLumind's browser extension through the native-host TCP bridge.

Examples:
  python scripts/browser_ctl.py status
  python scripts/browser_ctl.py tabs.list
  python scripts/browser_ctl.py dbg.send '{"tabId":7,"method":"Runtime.evaluate","params":{"expression":"1+1"}}'
"""
import json
import os
import socket
import sys

sys.path.insert(0, os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "openlumind_browser"))
from native_host import read_control_token

PORT = 48630


def main():
    if len(sys.argv) < 2:
        print(__doc__)
        return 2
    op = sys.argv[1]
    args = json.loads(sys.argv[2]) if len(sys.argv) > 2 else {}
    token = read_control_token()
    if not token:
        print("browser bridge token missing; start OpenLumind once to create it", file=sys.stderr)
        return 2
    cmd = {"op": op, "args": args, "token": token} if op not in ("status", "events") else {"op": op, "token": token}
    s = socket.create_connection(("127.0.0.1", PORT), timeout=30)
    s.sendall(json.dumps(cmd).encode() + b"\n")
    data = b""
    while True:
        chunk = s.recv(65536)
        if not chunk:
            break
        data += chunk
        if b"\n" in data:
            break
    print(json.dumps(json.loads(data.split(b"\n", 1)[0]), ensure_ascii=False, indent=2))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
