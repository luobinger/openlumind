#!/usr/bin/env python3
"""OpenLumind native messaging host for Chrome.

Release registers ``ai.openlumind.browser`` (control port 48630, token under
``~/.openlumind``). The isolated Next trial registers
``ai.openlumind.next.browser`` (control port 18630, token under
``~/.openlumind-next/.openlumind``). Chrome speaks native messaging on stdio:
uint32 LE length + UTF-8 JSON. This host also exposes a loopback control socket
so OpenLumind tools can issue OPS requests to the extension (tabs.* / dbg.*)
and receive events.

It never touches another product's browser host manifest or extension.
"""
from __future__ import annotations
import argparse
import collections
import hmac
import json
import os
from pathlib import Path
import queue
import socket
import socketserver
import struct
import sys
import threading
import time
import uuid

from bridge_registration import (
    NEXT_CONTROL_PORT,
    RELEASE_CONTROL_PORT,
    build_host_manifest,
    detect_profile,
    extension_origin,
    extension_origin_for,
    normalize_profile,
    profile_home,
    register_bundled_host,
    token_path as profile_token_path,
    validate_registration_manifest,
)
PROTOCOL_EXT = "1.1.1"
DEFAULT_CTRL_PORT = RELEASE_CONTROL_PORT
NEXT_CTRL_PORT = NEXT_CONTROL_PORT
TOKEN_FILE_NAME = "browser-bridge.token"


def control_token_path(profile="release", home=None) -> str:
    """Credential file shared with the active profile's app process.

    Release keeps the historical ``OPENLUMIND_NM_TOKEN_FILE`` override and
    legacy defaults. Next deliberately ignores that inherited override: the
    host is started by Chrome, so an exported release path must never make the
    trial read or accept the release app's token.
    """
    profile = normalize_profile(profile)
    if profile == "release":
        override = os.environ.get("OPENLUMIND_NM_TOKEN_FILE")
        # Match the Rust launcher: whitespace-only overrides are unset, while a
        # non-empty explicit path is used verbatim (including surrounding spaces).
        if override is not None and override.strip():
            return override
    return str(profile_token_path(profile, home=home))


def resolve_control_port(profile="release", cli_value=None) -> int:
    """Loopback control port: 48630 for release, 18630 for Next.

    Next pins its port from the profile contract and ignores an inherited
    ``OPENLUMIND_NM_CONTROL_PORT`` (which may point at the release host); an
    explicit ``--control-port`` is still honored for isolated tests.
    """
    profile = normalize_profile(profile)
    if cli_value is not None:
        return int(cli_value)
    if profile == "next":
        return NEXT_CTRL_PORT
    env_value = os.environ.get("OPENLUMIND_NM_CONTROL_PORT")
    if env_value is not None:
        return int(env_value)
    return DEFAULT_CTRL_PORT


def read_control_token(profile="release", home=None) -> str | None:
    path = control_token_path(profile, home=home)
    # A symlinked token in the Next profile could point back at the release
    # credential file; never follow it (the Next app always creates a real 0600 file).
    if normalize_profile(profile) == "next" and os.path.islink(path):
        return None
    try:
        with open(path, "r", encoding="utf-8") as f:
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
                expected = read_control_token(self.server.profile)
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
    ap.add_argument("--control-port", type=int, default=None,
                    help="Explicit control port override (tests); Next defaults to 18630")
    ap.add_argument("--profile", choices=("release", "next"), default=None,
                    help="Explicit profile for source hosts; bundled hosts use their bundle identity")
    ap.add_argument("--extension-dir", default=None,
                    help="Explicit extension directory (source hosts only; never accepted when bundled)")
    ap.add_argument("--executable", default=None,
                    help="Host executable path for source-mode prepare/validate")
    mode = ap.add_mutually_exclusive_group()
    mode.add_argument("--register", action="store_true", help="Register this installed OpenLumind bundle")
    mode.add_argument("--check-extension", action="store_true", help="Read the packaged extension identity")
    mode.add_argument("--prepare-registration", action="store_true",
                      help="Print this profile's native messaging manifest without writing")
    mode.add_argument("--validate-registration", metavar="FILE",
                      help="Validate a prepared native messaging manifest without writing")
    ap.add_argument("origin", nargs="?", help="Extension origin supplied by Chrome")
    args = ap.parse_args()
    frozen = bool(getattr(sys, "frozen", False))
    try:
        profile = detect_profile(args.profile, frozen=frozen, executable=sys.executable if frozen else None)
        if frozen and args.extension_dir:
            raise ValueError("bundled browser host always uses the packaged extension")
        if frozen and args.executable and Path(args.executable).resolve() != Path(sys.executable).resolve():
            raise ValueError("bundled browser host cannot spoof its executable path")
        host_executable = sys.executable if frozen else (args.executable or str(Path(__file__).resolve()))
        if args.register or args.check_extension:
            if not frozen:
                ap.error("this operation requires the bundled host")
            if args.origin:
                ap.error("an extension origin is only accepted in stdio mode")
            if args.register:
                register_bundled_host(sys.executable, profile=profile, frozen=True)
                return
            print(extension_origin_for(profile, executable=sys.executable, frozen=True))
            return
        if args.prepare_registration:
            if args.origin:
                ap.error("an extension origin is only accepted in stdio mode")
            manifest = build_host_manifest(profile, host_executable, extension_dir=args.extension_dir, frozen=frozen)
            json.dump(manifest, sys.stdout, ensure_ascii=False, indent=2)
            sys.stdout.write("\n")
            return
        if args.validate_registration:
            if args.origin:
                ap.error("an extension origin is only accepted in stdio mode")
            with open(args.validate_registration, encoding="utf-8") as file:
                manifest = json.load(file)
            validate_registration_manifest(manifest, profile=profile, executable=host_executable,
                                           extension_dir=args.extension_dir, frozen=frozen)
            print("valid")
            return
        if profile == "next":
            # Fail closed before binding: the Next host must have an isolated
            # home and a Next-targeted packaged extension, never release files.
            profile_home("next")
            profile_token_path("next")
            origin = extension_origin_for(profile, executable=sys.executable if frozen else None,
                                          extension_dir=args.extension_dir, frozen=frozen)
            if args.origin and args.origin != origin:
                ap.error("unexpected extension origin")
        elif args.origin:
            origin = extension_origin_for(profile, executable=sys.executable if frozen else None,
                                          extension_dir=args.extension_dir, frozen=frozen)
            if args.origin != origin:
                ap.error("unexpected extension origin")
        port = resolve_control_port(profile, args.control_port)
    except (OSError, ValueError) as error:
        ap.error(str(error))
    bridge = Bridge()
    srv = ControlServer(("127.0.0.1", port), ControlHandler)
    srv.bridge = bridge
    srv.profile = profile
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
