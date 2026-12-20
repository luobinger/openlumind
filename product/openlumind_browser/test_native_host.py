#!/usr/bin/env python3
"""Protocol test for openlumind_browser/native_host.py using a fake Chrome stdio peer."""
import json
import os
import socket
import select
import struct
import subprocess
import sys
import tempfile
import time

HOST = os.path.join(os.path.dirname(os.path.dirname(os.path.abspath(__file__))),
                    "openlumind_browser", "native_host.py")


def send_frame(p, obj):
    data = json.dumps(obj).encode()
    p.stdin.write(struct.pack("<I", len(data)) + data)
    p.stdin.flush()


def recv_frame(p, timeout=3):
    deadline = time.monotonic() + timeout

    def read_exact(size):
        data = bytearray()
        while len(data) < size:
            if not select.select([p.stdout], [], [], max(0, deadline - time.monotonic()))[0]:
                raise TimeoutError("native host did not send a complete frame")
            part = os.read(p.stdout.fileno(), size - len(data))
            if not part:
                raise EOFError("native host closed its output mid-frame")
            data.extend(part)
        return data

    n = struct.unpack("<I", read_exact(4))[0]
    assert 0 < n <= 1024 * 1024, n
    return json.loads(read_exact(n))


def main():
    with tempfile.TemporaryDirectory(prefix="ol-nm-test.") as tmp:
        token_file = os.path.join(tmp, "browser-bridge.token")
        token = "0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef"
        with open(token_file, "w", encoding="utf-8") as f:
            f.write(token + "\n")
        os.chmod(token_file, 0o600)
        run_roundtrip(token_file, token)

        # Both decoy roots contain valid tokens. A default-path regression must
        # therefore fail the authenticated request instead of accidentally
        # passing because another app's token file happens to exist.
        home = os.path.join(tmp, "home")
        for root in (".openlumind", ".other-app", ".other-ide"):
            os.makedirs(os.path.join(home, root), exist_ok=True)
        with open(os.path.join(home, ".openlumind", "browser-bridge.token"), "w", encoding="utf-8") as f:
            f.write(token + "\n")
        for root, decoy in ((".other-app", "ab"), (".other-ide", "cd")):
            with open(os.path.join(home, root, "browser-bridge.token"), "w", encoding="utf-8") as f:
                f.write(decoy * 16 + "\n")
        run_roundtrip(None, token, home=home)
        run_roundtrip(None, token, home=home, token_override="   ")
        # Unfrozen origin check: valid sibling manifest origin succeeds, wrong origin fails.
        sys.path.insert(0, os.path.dirname(HOST))
        from bridge_registration import extension_origin
        valid_origin = extension_origin(None)
        run_roundtrip(token_file, token, command=[sys.executable, HOST, valid_origin])
        bad_origin = "chrome-extension://" + "a" * 32 + "/"
        refused = subprocess.run([sys.executable, HOST, bad_origin],
                                 capture_output=True, timeout=10)
        assert refused.returncode == 2 and b"unexpected extension origin" in refused.stderr, refused
        print("Native host credential paths & origin checks: 4/4 passed")
        return 0


def run_roundtrip(token_file, token, home=None, token_override=None, command=None):
    """Drive the real host, either the source entry point or the registered binary."""
    with socket.socket() as probe:
        probe.bind(("127.0.0.1", 0))
        port = probe.getsockname()[1]
    env = dict(os.environ, OPENLUMIND_NM_CONTROL_PORT=str(port))
    if home is None:
        env["OPENLUMIND_NM_TOKEN_FILE"] = token_file
    else:
        env["HOME"] = home
        env["CFFIXED_USER_HOME"] = home
        if token_override is None:
            env.pop("OPENLUMIND_NM_TOKEN_FILE", None)
        else:
            env["OPENLUMIND_NM_TOKEN_FILE"] = token_override
    with subprocess.Popen(command or [sys.executable, HOST], stdin=subprocess.PIPE,
                          stdout=subprocess.PIPE, env=env, cwd=home) as process:
        try:
            exercise_protocol(process, port, token)
        finally:
            process.stdin.close()
            try:
                process.wait(timeout=5)
            except subprocess.TimeoutExpired:
                process.terminate()
                raise
        assert process.returncode == 0, process.returncode


def exercise_protocol(p, port, token):
    """Check that Chrome's stdio and the IDE's loopback controls meet at the host."""
    greeting = recv_frame(p, timeout=15)
    assert greeting == {"t": "ide", "up": True, "ext": "1.1.1"}, greeting
    send_frame(p, {"t": "hello", "version": "1.0.0", "ua": "fake", "brands": []})
    hello_ack = recv_frame(p)
    assert hello_ack["t"] == "ide" and hello_ack["up"] is True

    s = socket.create_connection(("127.0.0.1", port), timeout=3)
    f = s.makefile("rwb")
    # 未授权请求必须在进入 Chrome 之前被拒。用 dbg.send 做探针：如果 host 仍把它转发成
    # native req，下面收到的第一帧就不会是 tabs.list，守卫会红。
    f.write(json.dumps({"op": "dbg.send", "args": {"tabId": 1, "method": "Runtime.evaluate"}}).encode() + b"\n")
    f.flush()
    denied = json.loads(f.readline().decode())
    assert denied.get("ok") is False and "unauthorized" in denied.get("error", ""), denied
    f.write(json.dumps({"op": "tabs.list", "token": "wrong"}).encode() + b"\n"); f.flush()
    denied = json.loads(f.readline().decode())
    assert denied.get("ok") is False and "unauthorized" in denied.get("error", ""), denied
    f.write(json.dumps({"op": "tabs.list", "token": token}).encode() + b"\n"); f.flush()
    req = recv_frame(p)
    assert req["t"] == "req" and req["op"] == "tabs.list", req
    send_frame(p, {"t": "res", "id": req["id"], "ok": True,
                   "result": {"focusedWindowId": 1, "tabs": [{"id": 7, "url": "https://example.com"}]}})
    out = json.loads(f.readline().decode())
    assert out["ok"] and out["result"]["tabs"][0]["id"] == 7, out
    assert recv_frame(p) == {"t": "ack", "id": req["id"]}

    cookie_args = {"url": "https://example.com/login", "includeValues": False}
    f.write(json.dumps({"op": "cookies.getAll", "args": cookie_args, "token": token}).encode() + b"\n")
    f.flush()
    cookie_req = recv_frame(p)
    assert cookie_req["op"] == "cookies.getAll" and cookie_req["args"] == cookie_args, cookie_req
    cookie_result = {"url": cookie_args["url"], "valuesIncluded": False,
                     "cookies": [{"name": "mock", "httpOnly": True}]}
    send_frame(p, {"t": "res", "id": cookie_req["id"], "ok": True, "result": cookie_result})
    assert json.loads(f.readline().decode()) == {"ok": True, "result": cookie_result, "error": None}
    assert recv_frame(p) == {"t": "ack", "id": cookie_req["id"]}

    # Non-dict JSON and invalid numeric args return errors without killing the connection.
    f.write(b"[]\n"); f.flush()
    bad_obj = json.loads(f.readline().decode())
    assert bad_obj.get("ok") is False, bad_obj
    f.write(json.dumps({"op": "events", "n": "bad", "token": token}).encode() + b"\n"); f.flush()
    bad_n = json.loads(f.readline().decode())
    assert bad_n.get("ok") is False, bad_n
    f.write(json.dumps({"op": "tabs.list", "timeout": "bad", "token": token}).encode() + b"\n"); f.flush()
    bad_to = json.loads(f.readline().decode())
    assert bad_to.get("ok") is False, bad_to

    # Subscribe on a separate socket; RPC socket must NOT receive unsolicited events.
    sub_s = socket.create_connection(("127.0.0.1", port), timeout=3)
    sub_f = sub_s.makefile("rwb")
    sub_f.write(json.dumps({"op": "subscribe", "on": 71, "token": token}).encode() + b"\n"); sub_f.flush()
    sub_ack = json.loads(sub_f.readline().decode())
    assert sub_ack.get("ok") is True and sub_ack.get("subscribed") is True, sub_ack

    event = {"t": "ev", "on": 71, "method": "tabs.onUpdated", "tabId": 7}
    send_frame(p, {**event, "on": 81, "tabId": 8})
    send_frame(p, event)
    assert json.loads(sub_f.readline().decode()) == event

    # RPC socket receives its own status response cleanly, not the event.
    f.write(json.dumps({"op": "status", "token": token}).encode() + b"\n"); f.flush()
    status_out = json.loads(f.readline().decode())
    assert status_out.get("ok") is True and status_out.get("host") is True and status_out.get("events", 0) >= 1, status_out

    # events op works with deque backing and clamps n.
    f.write(json.dumps({"op": "events", "on": 71, "n": 99999, "token": token}).encode() + b"\n"); f.flush()
    evs_out = json.loads(f.readline().decode())
    assert evs_out.get("ok") is True and evs_out.get("events") == [event], evs_out
    f.write(json.dumps({"op": "events", "token": token}).encode() + b"\n"); f.flush()
    assert json.loads(f.readline().decode())["ok"] is False

    sub_f.close()
    sub_s.close()
    f.close()
    s.close()
    print("PASS native host greeting/hello/control/ops roundtrip")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
