#!/usr/bin/env python3
"""OpenLumind native messaging host for Chrome (ai.openlumind.browser).

Chrome speaks native messaging on stdio: uint32 LE length + UTF-8 JSON. This
host also exposes a loopback control socket so OpenLumind tools can issue OPS
requests to the extension (tabs.* / dbg.*) and receive events.

It never touches the mdo host ai.mrdayone.browser or its extension.
"""
from __future__ import annotations
import argparse
import hmac
import json
import os
import queue
import socket
import socketserver
import struct
import sys
import threading
import time
import uuid

HOST_NAME = "ai.openlumind.browser"
PROTOCOL_EXT = "1.1.1"
DEFAULT_CTRL_PORT = 48630
TOKEN_FILE_NAME = "browser-bridge.token"


def control_token_path() -> str:
    override = os.environ.get("OPENLUMIND_NM_TOKEN_FILE")
    if override:
        return override
    home = os.path.expanduser("~")
    current = os.path.join(home, ".mrdayone")
    legacy = os.path.join(home, ".michael-ide")
    base = current if os.path.isdir(current) or not os.path.isdir(legacy) else legacy
    return os.path.join(base, TOKEN_FILE_NAME)


def read_control_token() -> str | None:
    try:
        with open(control_token_path(), "r", encoding="utf-8") as f:
            token = f.read().strip()
    except OSError:
        return None
    if 32 <= len(token) <= 128 and all(c in "0123456789abcdefABCDEF" for c in token):
        return token
    return None


class Bridge:
    def __init__(self):
        self.pending = {}
        self.clients = set()
        self.lock = threading.Lock()
        self.stdout_lock = threading.Lock()
        self.seq = 0
        self.ide_up = True
        self.events = []

    def frame(self, obj):
        data = json.dumps(obj, ensure_ascii=False).encode("utf-8")
        with self.stdout_lock:
            sys.stdout.buffer.write(struct.pack("<I", len(data)) + data)
            sys.stdout.buffer.flush()

    def read_frames(self):
        while True:
            head = sys.stdin.buffer.read(4)
            if len(head) < 4:
                break
            n = struct.unpack("<I", head)[0]
            if n <= 0 or n > 10 * 1024 * 1024:
                break
            data = sys.stdin.buffer.read(n)
            if len(data) < n:
                break
            try:
                msg = json.loads(data.decode("utf-8"))
            except Exception:
                continue
            self.on_message(msg)

    def on_message(self, msg):
        t = msg.get("t")
        if t in ("res", "ev"):
            if t == "res":
                rid = msg.get("id")
                with self.lock:
                    waiter = self.pending.pop(rid, None)
                    result = {"ok": bool(msg.get("ok")),
                              "result": msg.get("result"), "error": msg.get("error")}
                if waiter:
                    waiter.put(result)
            else:
                with self.lock:
                    self.events.append(msg)
                    for c in list(self.clients):
                        try:
                            c.sendall(json.dumps(msg, ensure_ascii=False).encode() + b"\n")
                        except Exception:
                            self.clients.discard(c)
            return
        if t == "hello":
            self.frame({"t": "ide", "up": self.ide_up, "ext": PROTOCOL_EXT})

    def request(self, op, args=None, timeout=20):
        with self.lock:
            self.seq += 1
            rid = self.seq
            waiter = queue.Queue()
            self.pending[rid] = waiter
        self.frame({"t": "req", "id": rid, "op": op, "args": args or {}})
        try:
            return waiter.get(timeout=timeout)
        except queue.Empty:
            with self.lock:
                self.pending.pop(rid, None)
            return {"ok": False, "error": "timeout"}


class ControlHandler(socketserver.StreamRequestHandler):
    def handle(self):
        bridge = self.server.bridge
        with bridge.lock:
            bridge.clients.add(self.request)
        try:
            while True:
                line = self.rfile.readline()
                if not line:
                    break
                try:
                    cmd = json.loads(line.decode("utf-8"))
                except Exception as e:
                    self.wfile.write(json.dumps({"ok": False, "error": str(e)}).encode() + b"\n")
                    continue
                expected = read_control_token()
                provided = cmd.get("token")
                if not expected or not isinstance(provided, str) or not hmac.compare_digest(provided, expected):
                    out = {"ok": False, "error": "unauthorized"}
                elif cmd.get("op") == "status":
                    out = {"ok": True, "host": True, "ide": bridge.ide_up,
                           "pending": len(bridge.pending), "events": len(bridge.events)}
                elif cmd.get("op") == "events":
                    with bridge.lock:
                        evs = bridge.events[-int(cmd.get("n") or 20):]
                    out = {"ok": True, "events": evs}
                else:
                    out = bridge.request(cmd.get("op", ""), cmd.get("args") or {},
                                         timeout=int(cmd.get("timeout") or 20))
                self.wfile.write(json.dumps(out, ensure_ascii=False).encode() + b"\n")
                self.wfile.flush()
        finally:
            with bridge.lock:
                bridge.clients.discard(self.request)


class ControlServer(socketserver.ThreadingTCPServer):
    allow_reuse_address = True
    daemon_threads = True


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--control-port", type=int,
                    default=int(os.environ.get("OPENLUMIND_NM_CONTROL_PORT", DEFAULT_CTRL_PORT)))
    args = ap.parse_args()
    bridge = Bridge()
    # Greeting must reach Chrome quickly; the extension disconnects after 10s.
    bridge.frame({"t": "ide", "up": True, "ext": PROTOCOL_EXT})
    srv = ControlServer(("127.0.0.1", args.control_port), ControlHandler)
    srv.bridge = bridge
    t = threading.Thread(target=srv.serve_forever, daemon=True)
    t.start()
    try:
        bridge.read_frames()
    finally:
        srv.shutdown()


if __name__ == "__main__":
    main()
