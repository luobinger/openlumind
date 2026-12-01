"""Roundtrip harness success-path test: a local fake bridge speaking the REAL
OPS shapes (from mock_harness.mjs — {ok, result:{tabs,focusedWindowId}}; dbg
echo) proves the harness completes the 3-step evidence run offline. The fake
bridge lives on an EPHEMERAL port and dies with the test — no services started.
"""
import json, os, socket, sys, tempfile, threading
HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)
sys.path.insert(0, os.path.join(HERE, "..", "..", "scripts"))

import importlib.util
spec = importlib.util.spec_from_file_location(
    "rt", os.path.join(HERE, "..", "..", "scripts", "browser_v3_roundtrip.py"))
rt = importlib.util.module_from_spec(spec)
spec.loader.exec_module(rt)


def _fake_bridge(port_holder):
    srv = socket.socket()
    srv.setsockopt(socket.SOL_SOCKET, socket.SO_REUSEADDR, 1)
    srv.bind(("127.0.0.1", 0))
    srv.listen(4)
    port_holder.append(srv.getsockname()[1])

    def serve():
        while True:
            try:
                conn, _ = srv.accept()
            except OSError:
                return
            with conn:
                buf = b""
                while b"\n" not in buf:
                    c = conn.recv(4096)
                    if not c:
                        return
                    buf += c
                cmd = json.loads(buf.split(b"\n", 1)[0])
                if cmd.get("token") != "0123456789abcdef0123456789abcdef":
                    resp = {"ok": False, "error": "unauthorized"}
                else:
                    op = cmd.get("op")
                    if op == "status":
                        resp = {"host": True, "ide": True, "attached": 1}
                    elif op == "tabs.list":
                        resp = {"ok": True, "result": {"focusedWindowId": 10, "tabs": [
                            {"id": 42, "windowId": 10, "title": "T", "url": "https://x"}]}}
                    elif op == "dbg.attach":
                        resp = {"ok": True, "result": {"attached": cmd["args"]["tabId"], "targetId": "T%d" % cmd["args"]["tabId"]}}
                    elif op == "dbg.detach":
                        resp = {"ok": True, "result": {"detached": cmd["args"]["tabId"]}}
                    elif op == "dbg.send":
                        resp = {"ok": True, "result": {"result": {"value": 2}}}
                    else:
                        resp = {"ok": False, "error": "unknown op"}
                conn.sendall(json.dumps(resp).encode() + b"\n")
    threading.Thread(target=serve, daemon=True).start()


def test_roundtrip_success_path_and_offline_exit():
    holder = []
    _fake_bridge(holder)
    port = holder[0]
    saved_port, saved_timeout = rt.PORT, rt.TIMEOUT
    saved_token_file = os.environ.get("OPENLUMIND_NM_TOKEN_FILE")
    rt.PORT = port
    with tempfile.TemporaryDirectory(prefix="ol-rt-test.") as tmp:
        token_file = os.path.join(tmp, "browser-bridge.token")
        with open(token_file, "w", encoding="utf-8") as f:
            f.write("0123456789abcdef0123456789abcdef\n")
        os.environ["OPENLUMIND_NM_TOKEN_FILE"] = token_file
        try:
            assert rt.main() == 0, "success path must complete the 3-step evidence run"
            # Offline: nothing listening → exit 2, no crash, pointers printed.
            rt.PORT = 1  # port 1: refused instantly, no service started
            assert rt.main() == 2
        finally:
            rt.PORT, rt.TIMEOUT = saved_port, saved_timeout
            if saved_token_file is None:
                os.environ.pop("OPENLUMIND_NM_TOKEN_FILE", None)
            else:
                os.environ["OPENLUMIND_NM_TOKEN_FILE"] = saved_token_file


if __name__ == "__main__":
    fns = [v for k, v in sorted(globals().items()) if k.startswith("test_")]
    for fn in fns:
        fn(); print("PASS", fn.__name__)
    print(f"\n{len(fns)}/{len(fns)} passed")
