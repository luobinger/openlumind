"""Replays handoff.rs's behavioural test suite against the Python port over a real socket."""
import os
import socket
import sys

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from handoff import HandoffServer, State, ALLOWED_ORIGINS, PORTS  # noqa: E402

GOOD = "https://code.mrday.one"


def request(port, raw):
    s = socket.create_connection(("127.0.0.1", port), timeout=5)
    s.sendall(raw.encode())
    out = b""
    while True:
        c = s.recv(4096)
        if not c:
            break
        out += c
    s.close()
    return out.decode("utf-8", "replace")


def get_session(port, origin):
    return request(port, f"GET /session HTTP/1.1\r\nHost: 127.0.0.1\r\nOrigin: {origin}\r\nX-MrDay-Handoff: 1\r\n\r\n")


def run():
    sv = HandoffServer(State())
    p = sv.port
    try:
        # signed out
        sv.state.set_session(None, None)
        r = get_session(p, GOOD)
        assert r.startswith("HTTP/1.1 200"), r
        assert '"signedIn":false' in r, r
        assert f"Access-Control-Allow-Origin: {GOOD}" in r, r
        r = request(p, f"POST /handoff HTTP/1.1\r\nHost: 127.0.0.1\r\nOrigin: {GOOD}\r\nX-MrDay-Handoff: 1\r\n\r\n")
        assert r.startswith("HTTP/1.1 409"), r
        assert "secret-token" not in r

        # half a session is not a session
        sv.state.set_session("secret-token", None)
        assert '"signedIn":false' in get_session(p, GOOD)
        sv.state.set_session(None, "dev@example.com")
        assert '"signedIn":false' in get_session(p, GOOD)
        sv.state.set_session("", "dev@example.com")
        assert '"signedIn":false' in get_session(p, GOOD)

        # signed in: /session reports who, never the token
        sv.state.set_session("secret-token", "dev@example.com")
        r = get_session(p, GOOD)
        assert '"signedIn":true' in r and "dev@example.com" in r, r
        assert "secret-token" not in r, r
        r = request(p, f"POST /handoff HTTP/1.1\r\nHost: 127.0.0.1\r\nOrigin: {GOOD}\r\nX-MrDay-Handoff: 1\r\n\r\n")
        assert r.startswith("HTTP/1.1 200") and "secret-token" in r, r

        # hostile origins get nothing
        for hostile in ["https://evil.example", "null", "http://code.mrday.one"]:
            r = get_session(p, hostile)
            assert r.startswith("HTTP/1.1 403"), (hostile, r)
            assert "Access-Control-Allow-Origin" not in r, r
            assert "dev@example.com" not in r, r
            r = request(p, f"POST /handoff HTTP/1.1\r\nHost: 127.0.0.1\r\nOrigin: {hostile}\r\nX-MrDay-Handoff: 1\r\n\r\n")
            assert "secret-token" not in r, r

        # no Origin at all
        r = request(p, "GET /session HTTP/1.1\r\nHost: 127.0.0.1\r\nX-MrDay-Handoff: 1\r\n\r\n")
        assert r.startswith("HTTP/1.1 403"), r

        # missing handoff header -> 400
        r = request(p, f"GET /session HTTP/1.1\r\nHost: 127.0.0.1\r\nOrigin: {GOOD}\r\n\r\n")
        assert r.startswith("HTTP/1.1 400"), r

        # preflight
        r = request(p, f"OPTIONS /handoff HTTP/1.1\r\nHost: 127.0.0.1\r\nOrigin: {GOOD}\r\nAccess-Control-Request-Method: POST\r\nAccess-Control-Request-Private-Network: true\r\n\r\n")
        assert r.startswith("HTTP/1.1 200"), r
        assert "Access-Control-Allow-Private-Network: true" in r, r
        assert "Access-Control-Allow-Headers: content-type, x-mrday-handoff" in r, r

        # unknown route
        r = request(p, f"GET /../etc/passwd HTTP/1.1\r\nHost: 127.0.0.1\r\nOrigin: {GOOD}\r\nX-MrDay-Handoff: 1\r\n\r\n")
        assert r.startswith("HTTP/1.1 404"), r

        # sign out revokes immediately
        sv.state.set_session(None, None)
        r = request(p, f"POST /handoff HTTP/1.1\r\nHost: 127.0.0.1\r\nOrigin: {GOOD}\r\nX-MrDay-Handoff: 1\r\n\r\n")
        assert r.startswith("HTTP/1.1 409") and "secret-token" not in r, r

        # ports below ephemeral range
        assert all(1024 < x < 49152 for x in PORTS)
        assert ALLOWED_ORIGINS == ["https://code.mrday.one"]
        print("PASS handoff behavioural suite")
        print("1/1 passed")
    finally:
        sv.stop()


if __name__ == "__main__":
    run()
