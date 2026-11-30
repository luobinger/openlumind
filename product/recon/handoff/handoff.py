"""Port of mdo v0.14.7 `src-tauri/src/handoff.rs` (desktop→browser session handoff).

Loopback HTTP listener (ports 47821/47822/47823, first free) that hands the web
sign-in page the desktop session token — but ONLY to an allowlisted Origin and
only when the non-safelisted `X-MrDay-Handoff` header forces a CORS preflight.

Routes:
  GET  /session  -> {app, version, signedIn, email}   (never the token)
  POST /handoff  -> {token, app} | 409 if signed out
  OPTIONS        -> CORS preflight (Private-Network-Access allowed)
  any other      -> 404 ; disallowed Origin -> 403 (no CORS at all)

Verify: python test_handoff.py  (replays handoff.rs's behavioural test suite).
"""
from __future__ import annotations

import json
import socket
import threading

PORTS = [47821, 47822, 47823]
ALLOWED_ORIGINS = ["https://code.mrday.one"]  # release build; no dev origins
MAX_REQUEST_BYTES = 8192
APP = "mrday-one"
VERSION = "0.14.7"


class State:
    def __init__(self):
        self.token = None
        self.email = None

    def set_session(self, token, email):
        if token and email and not (isinstance(token, str) and token == "") and not (isinstance(email, str) and email == ""):
            self.token, self.email = token, email
        else:
            self.token = self.email = None


def _js(obj) -> str:
    return json.dumps(obj, ensure_ascii=False, separators=(",", ":"))


def _respond(conn, status, allow_origin, body):
    head = (f"HTTP/1.1 {status}\r\nConnection: close\r\nCache-Control: no-store\r\nVary: Origin\r\n")
    if allow_origin is not None:
        head += f"Access-Control-Allow-Origin: {allow_origin}\r\n"
        head += "Access-Control-Allow-Methods: GET, POST, OPTIONS\r\n"
        head += "Access-Control-Allow-Headers: content-type, x-mrday-handoff\r\n"
        head += "Access-Control-Allow-Private-Network: true\r\n"
        head += "Access-Control-Max-Age: 600\r\n"
    head += "Content-Type: application/json\r\n"
    head += f"Content-Length: {len(body.encode())}\r\n\r\n"
    conn.sendall(head.encode() + body.encode())


def _read_request(conn):
    buf = b""
    while True:
        try:
            chunk = conn.recv(512)
        except OSError:
            return None
        if not chunk:
            return None
        buf += chunk
        if b"\r\n\r\n" in buf:
            break
        if len(buf) > MAX_REQUEST_BYTES:
            return None
    text = buf.decode("utf-8", "replace")
    lines = text.split("\r\n")
    parts = lines[0].split()
    if len(parts) < 2:
        return None
    method, path = parts[0], parts[1].split("?")[0]
    headers = {}
    for line in lines[1:]:
        if line == "":
            break
        if ":" in line:
            k, v = line.split(":", 1)
            headers[k.strip().lower()] = v.strip()
    return method, path, headers


def _handle(conn, state: State):
    conn.settimeout(2)
    req = _read_request(conn)
    if req is None:
        conn.close(); return
    method, path, headers = req
    origin = headers.get("origin", "")
    if origin not in ALLOWED_ORIGINS:
        _respond(conn, "403 Forbidden", None, _js({"error": "origin not allowed"}))
        conn.close(); return
    if method == "OPTIONS":
        _respond(conn, "200 OK", origin, "{}")
        conn.close(); return
    if "x-mrday-handoff" not in headers:
        _respond(conn, "400 Bad Request", origin, _js({"error": "missing handoff header"}))
        conn.close(); return
    if method == "GET" and path == "/session":
        body = _js({"app": APP, "version": VERSION,
                    "signedIn": state.token is not None,
                    "email": state.email})
        _respond(conn, "200 OK", origin, body)
    elif method == "POST" and path == "/handoff":
        if state.token is not None:
            _respond(conn, "200 OK", origin, _js({"token": state.token, "app": APP}))
        else:
            _respond(conn, "409 Conflict", origin, _js({"error": "no desktop session"}))
    else:
        _respond(conn, "404 Not Found", origin, _js({"error": "no such route"}))
    conn.close()


class HandoffServer:
    def __init__(self, state=None, port=0):
        self.state = state or State()
        self.sock = socket.socket(socket.AF_INET, socket.SOCK_STREAM)
        self.sock.setsockopt(socket.SOL_SOCKET, socket.SO_REUSEADDR, 1)
        self.sock.bind(("127.0.0.1", port))
        self.sock.listen(16)
        self.port = self.sock.getsockname()[1]
        self._stop = False
        self._t = threading.Thread(target=self._loop, daemon=True)
        self._t.start()

    def _loop(self):
        while not self._stop:
            try:
                conn, _ = self.sock.accept()
            except OSError:
                return
            threading.Thread(target=_handle, args=(conn, self.state), daemon=True).start()

    def stop(self):
        self._stop = True
        try:
            self.sock.close()
        except OSError:
            pass
