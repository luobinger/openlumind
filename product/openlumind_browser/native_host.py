#!/usr/bin/env python3
"""OpenLumind native messaging host for Chrome (ai.openlumind.browser).

Chrome speaks native messaging on stdio: uint32 LE length + UTF-8 JSON. This
host also exposes a loopback control socket so OpenLumind tools can issue OPS
requests to the extension (tabs.* / dbg.*) and receive events.

It never touches the mdo host ai.mrdayone.browser or its extension.
"""
from __future__ import annotations
import argparse
import collections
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

from bridge_registration import extension_origin, register_bundled_host
PROTOCOL_EXT = "1.1.1"
DEFAULT_CTRL_PORT = 48630
TOKEN_FILE_NAME = "browser-bridge.token"


def control_token_path() -> str:
    override = os.environ.get("OPENLUMIND_NM_TOKEN_FILE")
    # Match the Rust launcher: whitespace-only overrides are unset, while a
    # non-empty explicit path is used verbatim (including surrounding spaces).
    if override is not None and override.strip():
        return override
    home = os.path.expanduser("~")
    return os.path.join(home, ".openlumind", TOKEN_FILE_NAME)


def read_control_token() -> str | None:
    try:
        with open(control_token_path(), "r", encoding="utf-8") as f:
            token = f.read().strip()
    except OSError:
        return None
    if 32 <= len(token) <= 128 and all(c in "0123456789abcdefABCDEF" for c in token):
        return token
    return None


class BridgeResponse(dict):
    def __init__(self, payload, request_id):
        super().__init__(payload)
        self.request_id = request_id


class Bridge:
    def __init__(self):
        self.pending = {}
        self.clients = {}
        self.lock = threading.Lock()
        self.stdout_lock = threading.Lock()
        self.seq = 0
        self.ide_up = True
        self.events = collections.deque(maxlen=1000)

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
                    waiter.put(BridgeResponse(result, rid))
                else:
                    self.frame({"t": "ack", "id": rid})
            else:
                payload = json.dumps(msg, ensure_ascii=False).encode("utf-8") + b"\n"
                with self.lock:
                    self.events.append(msg)
                    subscribers = list(self.clients.items())
                dead = []
                for sock, (sock_lock, owner) in subscribers:
                    if msg.get("on") != owner:
                        continue
                    try:
                        with sock_lock:
                            sock.sendall(payload)
                    except Exception:
                        dead.append(sock)
                if dead:
                    with self.lock:
                        for sock in dead:
                            self.clients.pop(sock, None)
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
            result = waiter.get(timeout=timeout)
            if op == "scope.close":
                owner = (args or {}).get("on")
                with self.lock:
                    self.events = collections.deque((event for event in self.events if event.get("on") != owner), maxlen=1000)
                    self.clients = {sock: entry for sock, entry in self.clients.items() if entry[1] != owner}
            return result
        except queue.Empty:
            with self.lock:
                self.pending.pop(rid, None)
            return {"ok": False, "error": "timeout"}


MAX_LINE_BYTES = 1024 * 1024
CLIENT_TIMEOUT_SECONDS = 30
MAX_CLIENTS = 32


def _parse_clamped_int(value, default, low, high):
    if value is None:
        return default
    if isinstance(value, bool):
        raise ValueError("boolean is not a valid integer")
    n = int(value)
    return max(low, min(high, n))


class ControlHandler(socketserver.StreamRequestHandler):
    def handle(self):
        if not self.server.client_sem.acquire(blocking=False):
            try:
                self.request.sendall(b'{"ok": false, "error": "too many clients"}\n')
            except Exception:
                pass
            return
        bridge = self.server.bridge
        write_lock = threading.Lock()
        subscribed = False

        def send_json(obj):
            data = json.dumps(obj, ensure_ascii=False).encode("utf-8") + b"\n"
            try:
                with write_lock:
                    self.request.sendall(data)
            finally:
                if isinstance(obj, BridgeResponse):
                    bridge.frame({"t": "ack", "id": obj.request_id})

        try:
            self.request.settimeout(CLIENT_TIMEOUT_SECONDS)
            while True:
                try:
                    line = self.rfile.readline(MAX_LINE_BYTES + 1)
                except (TimeoutError, socket.timeout):
                    if subscribed:
                        continue
                    break
                if not line:
                    break
                if len(line) > MAX_LINE_BYTES:
                    send_json({"ok": False, "error": "request too large"})
                    break
                try:
                    cmd = json.loads(line.decode("utf-8"))
                except Exception as e:
                    send_json({"ok": False, "error": str(e)})
                    continue
                if not isinstance(cmd, dict):
                    send_json({"ok": False, "error": "invalid request: expected JSON object"})
                    continue
                expected = read_control_token()
                provided = cmd.get("token")
                if not expected or not isinstance(provided, str) or not hmac.compare_digest(provided, expected):
                    subscribed = False
                    with bridge.lock:
                        bridge.clients.pop(self.request, None)
                    out = {"ok": False, "error": "unauthorized"}
                else:
                    op = cmd.get("op")
                    owner = cmd.get("on")
                    if op in ("subscribe", "events") and (type(owner) is not int or not 0 < owner < 2**53):
                        send_json({"ok": False, "error": "events require a numeric conversation handle"})
                        continue
                    if op == "subscribe":
                        with bridge.lock:
                            bridge.clients[self.request] = (write_lock, owner)
                        subscribed = True
                        out = {"ok": True, "subscribed": True}
                    elif op == "status":
                        with bridge.lock:
                            out = {"ok": True, "host": True, "ide": bridge.ide_up,
                                   "pending": len(bridge.pending), "events": len(bridge.events)}
                    elif op == "events":
                        try:
                            n = _parse_clamped_int(cmd.get("n"), 20, 1, 1000)
                        except (TypeError, ValueError):
                            send_json({"ok": False, "error": "invalid n"})
                            continue
                        with bridge.lock:
                            evs = [event for event in bridge.events if event.get("on") == owner][-n:]
                        out = {"ok": True, "events": evs}
                    elif not isinstance(op, str) or not op:
                        out = {"ok": False, "error": "invalid op"}
                    else:
                        args = cmd.get("args")
                        if args is None:
                            args = {}
                        elif not isinstance(args, dict):
                            send_json({"ok": False, "error": "invalid args"})
                            continue
                        try:
                            timeout = _parse_clamped_int(cmd.get("timeout"), 20, 1, 120)
                        except (TypeError, ValueError):
                            send_json({"ok": False, "error": "invalid timeout"})
                            continue
                        out = bridge.request(op, args, timeout=timeout)
                send_json(out)
        finally:
            with bridge.lock:
                bridge.clients.pop(self.request, None)
            self.server.client_sem.release()


class ControlServer(socketserver.ThreadingTCPServer):
    allow_reuse_address = True
    daemon_threads = True

    def __init__(self, *args, **kwargs):
        self.client_sem = threading.BoundedSemaphore(MAX_CLIENTS)
        super().__init__(*args, **kwargs)


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--control-port", type=int,
                    default=int(os.environ.get("OPENLUMIND_NM_CONTROL_PORT", DEFAULT_CTRL_PORT)))
    mode = ap.add_mutually_exclusive_group()
    mode.add_argument("--register", action="store_true", help="Register this installed OpenLumind bundle")
    mode.add_argument("--check-extension", action="store_true", help="Read the packaged extension identity")
    ap.add_argument("origin", nargs="?", help="Extension origin supplied by Chrome")
    args = ap.parse_args()
    try:
        if args.register or args.check_extension:
            if not getattr(sys, "frozen", False):
                ap.error("this operation requires the bundled host")
            if args.origin:
                ap.error("an extension origin is only accepted in stdio mode")
            if args.register:
                register_bundled_host(sys.executable)
                return
            print(extension_origin(sys.executable))
            return
        if args.origin:
            origin = extension_origin(sys.executable if getattr(sys, "frozen", False) else None)
            if args.origin != origin:
                ap.error("unexpected extension origin")
    except (OSError, ValueError) as error:
        ap.error(str(error))
    bridge = Bridge()
    srv = ControlServer(("127.0.0.1", args.control_port), ControlHandler)
    srv.bridge = bridge
    # Do not advertise readiness if the control port could not bind.
    bridge.frame({"t": "ide", "up": True, "ext": PROTOCOL_EXT})
    t = threading.Thread(target=srv.serve_forever, daemon=True)
    t.start()
    try:
        bridge.read_frames()
    finally:
        srv.shutdown()


if __name__ == "__main__":
    main()
