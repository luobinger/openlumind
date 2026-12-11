"""OpenLumind bridge for an app that embeds Python: the template.

Copy it next to the app's other startup scripts (or ~/.openlumind/app-bridges/<app>/), set APP, PORT and SCHEDULE below,
add LOOK / SUMMARY if the app can render or describe its document, and have the app run it: from its startup-script
folder, its Python console (exec(open(path, encoding="utf-8").read())), or its command line. Same contract as every OpenLumind bridge
(app-scripting/SKILL.md):

  HTTP on 127.0.0.1:PORT only. Every request carries the header line stored in ~/.openlumind/app-bridges/auth-header
  (created on first start, readable by this user only; curl sends it with -H @file). Requests from a browser page or
  for another Host are refused.
    GET  /ping     app, pid, this bridge
    POST /run      body = Python, run like a console: names stay for the next call; if the last statement is an
                   expression its value comes back ("value" = repr, "json" = the same as JSON when it is plain data);
                   print() output comes back as "out"; an exception comes back as a 500 with the traceback lines
                   from your code.
    POST /look     JSON body {"out": "/abs/x.png", ...}: only when LOOK is set
    GET  /summary  only when SUMMARY is set

Most app APIs may only be called from the app's main thread, and calling them from another one crashes or corrupts the
app rather than raising. So requests are served on a background thread and every /run is handed to the main thread
through SCHEDULE:
  "inline"   the thread that calls start() serves and runs everything: a host with no event loop of its own
             (blender -b, hython, mayapy, FreeCADCmd). start() blocks.
  "blender"  bpy.app.timers drains the queue every 50 ms (Blender with a window).
  "qt"       a QTimer created by start() drains it every 50 ms: Qt apps (Maya, Houdini, Nuke, FreeCAD, Krita, ...).
             Call start() on the main thread: startup scripts and the app's Python console run there.
  "houdini"  hou.ui.addEventLoopCallback.
  "rhino"    Rhino.RhinoApp.Idle (Rhino 8, Python 3).
Only "inline" has been run end to end (Blender 5.2 in background mode, 2026-11-17); the others use each app's
documented main-thread hook and have not been run by OpenLumind: if one does nothing, check that app's docs before
blaming the code you send.
"""
import ast
import contextlib
import hmac
import http.server
import io
import json
import os
import queue
import re
import secrets
import threading
import time
import traceback

APP = "MyApp"                      # shown in /ping and used for the status file name
PORT = int(os.environ.get("OPENLUMIND_BRIDGE_PORT") or 47650)   # one fixed port per app, 47622-47699; the env var is for tests
SCHEDULE = "inline"                # see above
RUN_TIMEOUT = 600                  # seconds a /run may take before the reply says it is still running
LOOK = None                        # def LOOK(out, opts) -> list of files written; opts is the JSON body
SUMMARY = None                     # def SUMMARY() -> dict describing the open document

DIR = os.path.join(os.path.expanduser("~"), ".openlumind", "app-bridges")
AUTH = os.path.join(DIR, "auth-header")
HEADER = "X-OpenLumind-Token"
MAX_BODY = 16 * 1024 * 1024
MAX_TEXT = 20000

_jobs = queue.Queue()
_names = {"__name__": "__openlumind__"}
_state = {"server": None, "pump": None, "token": None}


def _status_path():
    return os.path.join(DIR, "".join(c if c.isalnum() else "-" for c in APP.lower()) + ".json")


def _write_status(**extra):
    try:
        os.makedirs(DIR, exist_ok=True)
        info = {"app": APP, "bridge": 1, "port": PORT, "pid": os.getpid(), "file": os.path.abspath(__file__) if "__file__" in globals() else None,
                "at": time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime())}
        info.update(extra)
        with open(_status_path(), "w", encoding="utf-8") as fh:
            json.dump(info, fh)
    except OSError:
        pass


def _ensure_token():
    os.makedirs(DIR, exist_ok=True)
    try:
        fd = os.open(AUTH, os.O_WRONLY | os.O_CREAT | os.O_EXCL, 0o600)
        with os.fdopen(fd, "w", encoding="utf-8") as fh:
            fh.write("%s: %s\n" % (HEADER, secrets.token_hex(24)))
    except FileExistsError:
        pass  # every bridge on this computer shares one token
    with open(AUTH, encoding="utf-8") as fh:
        line = fh.read()
    token = line.split(":", 1)[1].strip() if line.startswith(HEADER + ":") else ""
    if len(token) < 32:
        raise RuntimeError(AUTH + " does not hold a token; delete it and start the bridge again")
    return token


def _plain(value, depth=0):
    """The value as JSON data when it is data (vectors and colours come back as lists), else its repr."""
    if depth > 6:
        return _clip(repr(value))
    if value is None or isinstance(value, (bool, int, str)):
        return _clip(value) if isinstance(value, str) else value
    if isinstance(value, float):
        return value if value == value and value not in (float("inf"), float("-inf")) else repr(value)
    if isinstance(value, dict):
        return {str(k): _plain(v, depth + 1) for k, v in list(value.items())[:500]}
    if isinstance(value, (list, tuple, set, frozenset)):
        return [_plain(v, depth + 1) for v in list(value)[:500]]
    try:
        seq = list(value) if hasattr(value, "__len__") and len(value) <= 16 else None
    except Exception:
        seq = None
    if seq is not None and all(isinstance(v, (int, float)) for v in seq):
        return [float(v) for v in seq]
    return _clip(repr(value))


def _clip(text):
    text = str(text)
    return text if len(text) < MAX_TEXT else text[:MAX_TEXT] + "... (cut at %d characters)" % MAX_TEXT


def _execute(code):
    tree = ast.parse(code, "<openlumind>", "exec")
    last = None
    if tree.body and isinstance(tree.body[-1], ast.Expr):
        last = ast.Expression(tree.body.pop().value)
    out = io.StringIO()
    with contextlib.redirect_stdout(out), contextlib.redirect_stderr(out):
        try:
            exec(compile(tree, "<openlumind>", "exec"), _names)
            value = eval(compile(last, "<openlumind>", "eval"), _names) if last is not None else None
        except BaseException as exc:  # SystemExit from the agent's code must not take the app down
            exc.openlumind_out = out.getvalue()
            raise
    return value, out.getvalue()


def _run(code):
    started = time.time()
    try:
        value, printed = _execute(code)
        return 200, {"ok": True, "value": _clip(repr(value)), "json": _plain(value), "out": _clip(printed),
                     "ms": int((time.time() - started) * 1000)}
    except BaseException as exc:
        # Only the frames of the agent's own code: the bridge's frames say nothing about what to fix.
        frames = [f for f in traceback.extract_tb(exc.__traceback__) if f.filename == "<openlumind>"]
        at = ["line %d, in %s" % (f.lineno, f.name) for f in frames][-5:]
        return 500, {"ok": False, "error": _clip("%s: %s" % (type(exc).__name__, exc)), "at": at,
                     "out": _clip(getattr(exc, "openlumind_out", "")), "ms": int((time.time() - started) * 1000)}


def _on_main_thread(fn):
    """Run fn on the app's main thread and wait for it."""
    if SCHEDULE == "inline":
        return fn()
    box = {}
    done = threading.Event()

    def job():
        try:
            box["result"] = fn()
        except BaseException as exc:  # the pump must survive anything
            box["result"] = (500, {"ok": False, "error": "bridge: %s: %s" % (type(exc).__name__, exc)})
        finally:
            done.set()

    _jobs.put(job)
    if not done.wait(RUN_TIMEOUT):
        return 504, {"ok": False, "error": "still running on %s's main thread after %d s; it keeps running, the app is busy until it ends" % (APP, RUN_TIMEOUT)}
    return box["result"]


def _drain():
    while True:
        try:
            job = _jobs.get_nowait()
        except queue.Empty:
            return
        job()


def _start_pump():
    if SCHEDULE == "inline":
        return None
    if SCHEDULE == "blender":
        import bpy

        def tick():
            _drain()
            return 0.05
        bpy.app.timers.register(tick, first_interval=0.05, persistent=True)
        return tick
    if SCHEDULE == "qt":
        try:
            from PySide6 import QtCore
        except ImportError:
            try:
                from PySide2 import QtCore
            except ImportError:
                from PySide import QtCore  # FreeCAD's shim
        timer = QtCore.QTimer()
        timer.timeout.connect(_drain)
        timer.start(50)
        return timer
    if SCHEDULE == "houdini":
        import hou
        hou.ui.addEventLoopCallback(_drain)
        return _drain
    if SCHEDULE == "rhino":
        import Rhino

        def idle(sender, args):
            _drain()
        Rhino.RhinoApp.Idle += idle
        return idle
    raise ValueError("unknown SCHEDULE %r" % SCHEDULE)


class _Handler(http.server.BaseHTTPRequestHandler):
    server_version = "OpenLumindBridge/1"

    def log_message(self, *args):  # keep the app's console clean
        pass

    def _reply(self, status, body):
        data = json.dumps(body, ensure_ascii=False).encode("utf-8", errors="replace")
        self.send_response(status)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Content-Length", str(len(data)))
        self.send_header("Connection", "close")
        self.end_headers()
        self.wfile.write(data)

    def _refused(self):
        h = self.headers
        if h.get("Origin") or h.get("Sec-Fetch-Site") or h.get("Sec-Fetch-Mode"):
            return 403, "requests from a web page are refused"
        host = re.sub(r":\d+$", "", h.get("Host") or "")
        if host not in ("127.0.0.1", "localhost", "[::1]"):
            return 403, "refused Host %r" % h.get("Host")
        if not hmac.compare_digest((h.get(HEADER) or "").encode(), _state["token"].encode()):
            return 401, 'missing or wrong %s: send the header file, curl -H @"$HOME/.openlumind/app-bridges/auth-header"' % HEADER
        return None

    def _body(self):
        length = int(self.headers.get("Content-Length") or 0)
        if length < 0 or length > MAX_BODY:
            raise ValueError("body too large")
        return self.rfile.read(length).decode("utf-8", errors="replace") if length else ""

    def _route(self, verb):
        refused = self._refused()
        if refused:
            return self._reply(refused[0], {"ok": False, "error": refused[1]})
        path = self.path.split("?", 1)[0]
        try:
            if verb == "GET" and path == "/ping":
                return self._reply(200, {"ok": True, "app": APP, "bridge": 1, "pid": os.getpid(), "schedule": SCHEDULE,
                                         "look": LOOK is not None, "summary": SUMMARY is not None})
            if verb == "POST" and path == "/run":
                code = self._body()
                return self._reply(*_on_main_thread(lambda: _run(code)))
            if path == "/look":
                if LOOK is None:
                    return self._reply(501, {"ok": False, "error": "this bridge has no LOOK: render or screenshot from /run"})
                opts = json.loads(self._body() or "{}")
                if not isinstance(opts, dict) or not os.path.isabs(str(opts.get("out", ""))):
                    return self._reply(400, {"ok": False, "error": '"out" must be an absolute path'})
                return self._reply(*_on_main_thread(lambda: (200, {"ok": True, "files": LOOK(opts["out"], opts)})))
            if path == "/summary":
                if SUMMARY is None:
                    return self._reply(501, {"ok": False, "error": "this bridge has no SUMMARY: describe the document from /run"})
                return self._reply(*_on_main_thread(lambda: (200, dict({"ok": True}, **SUMMARY()))))
            return self._reply(404, {"ok": False, "error": "no %s %s: use GET /ping, POST /run, POST /look, GET /summary" % (verb, path)})
        except Exception as exc:
            return self._reply(400, {"ok": False, "error": "%s: %s" % (type(exc).__name__, exc)})

    def do_GET(self):
        self._route("GET")

    def do_POST(self):
        self._route("POST")


def stop():
    server = _state["server"]
    if server is not None:
        if SCHEDULE != "inline":  # inline serves on the caller's thread: shutdown() from there would wait for itself
            server.shutdown()
        server.server_close()
        _state["server"] = None
    _write_status(listening=False)


def start():
    """Start serving. With SCHEDULE "inline" this blocks (serve until the process ends); otherwise it returns."""
    if _state["server"] is not None:
        stop()
    try:
        _state["token"] = _ensure_token()
        server = http.server.HTTPServer(("127.0.0.1", PORT), _Handler)
    except Exception as exc:
        _write_status(listening=False, error="%s: %s" % (type(exc).__name__, exc))
        raise
    _state["server"] = server
    _state["pump"] = _start_pump()
    _write_status(listening=True, schedule=SCHEDULE)
    if SCHEDULE == "inline":
        server.serve_forever()
    else:
        threading.Thread(target=server.serve_forever, name="openlumind-bridge", daemon=True).start()
    return server


if __name__ == "__main__":
    start()
