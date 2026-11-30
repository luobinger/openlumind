#!/usr/bin/env python3
"""Protocol test for openlumind_browser/native_host.py using a fake Chrome stdio peer."""
import json
import os
import socket
import struct
import subprocess
import sys
import time

HOST = os.path.join(os.path.dirname(os.path.dirname(os.path.abspath(__file__))),
                    "openlumind_browser", "native_host.py")
PORT = 49991


def send_frame(p, obj):
    data = json.dumps(obj).encode()
    p.stdin.write(struct.pack("<I", len(data)) + data)
    p.stdin.flush()


def recv_frame(p, timeout=3):
    head = p.stdout.read(4)
    if len(head) < 4:
        return None
    n = struct.unpack("<I", head)[0]
    return json.loads(p.stdout.read(n).decode())


def main():
    env = dict(os.environ, OPENLUMIND_NM_CONTROL_PORT=str(PORT))
    p = subprocess.Popen([sys.executable, HOST], stdin=subprocess.PIPE,
                         stdout=subprocess.PIPE, stderr=subprocess.PIPE, env=env)
    time.sleep(0.5)
    greeting = recv_frame(p)
    assert greeting == {"t": "ide", "up": True, "ext": "1.1.1"}, greeting
    send_frame(p, {"t": "hello", "version": "1.0.0", "ua": "fake", "brands": []})
    hello_ack = recv_frame(p)
    assert hello_ack["t"] == "ide" and hello_ack["up"] is True

    s = socket.create_connection(("127.0.0.1", PORT), timeout=3)
    f = s.makefile("rwb")
    f.write(json.dumps({"op": "tabs.list"}).encode() + b"\n"); f.flush()
    req = recv_frame(p)
    assert req["t"] == "req" and req["op"] == "tabs.list", req
    send_frame(p, {"t": "res", "id": req["id"], "ok": True,
                   "result": {"focusedWindowId": 1, "tabs": [{"id": 7, "url": "https://example.com"}]}})
    out = json.loads(f.readline().decode())
    assert out["ok"] and out["result"]["tabs"][0]["id"] == 7, out
    s.close(); p.terminate()
    print("PASS native host greeting/hello/control/ops roundtrip")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
