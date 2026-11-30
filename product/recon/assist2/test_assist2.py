"""Assist-cluster V2 tests. Format-from-magic (not claimed mime), not-multiple
honesty, cooldown politeness, and the rediscover/cancel/disconnect lifecycle
distinctions are the properties under test. Mutation check stepwise.
"""
import os, sys
HERE = os.path.dirname(os.path.abspath(__file__)); sys.path.insert(0, HERE)
import assist2 as A


def test_upload_not_multiple_honesty():
    ok = A.upload_file_plan("input[type=file]", ["/dl/a.png"], multiple=True,
                            roots_exist={"/dl/a.png"})
    assert ok["ok"] and ok["op"] == "DOM.setFileInputFiles"
    r = A.upload_file_plan("input", ["/dl/a.png", "/dl/b.png"], multiple=False,
                           roots_exist={"/dl/a.png", "/dl/b.png"})
    assert r["error"] == "not_multiple", "single-file input silently keeping one is a lie"
    assert A.upload_file_plan("", ["/x"], multiple=True)["error"] == "bad_selector"
    assert A.upload_file_plan("input", ["/nope"], multiple=True,
                              roots_exist=set())["error"] == "missing_files"


def test_image_clipboard_magic_not_mime():
    png = b"\x89PNG\r\n\x1a\n" + b"0" * 100
    r = A.image_clipboard_plan(png)
    assert r["format"] == "png" and r["ext"] == ".png"
    assert A.image_clipboard_plan(b"\xff\xd8" + b"0" * 100)["format"] == "jpeg"
    assert A.image_clipboard_plan(b"RIFF1234WEBP" + b"0" * 40)["format"] == "webp"
    # A file renamed .png that is really text: refuse, don't save a lie.
    assert A.image_clipboard_plan(b"hello world text!")["error"] == "unknown_format"
    assert A.image_clipboard_plan(b"short")["error"] == "too_small"


def test_permission_gate_cooldown():
    g = A.PermissionGate()
    assert g.request(0)["state"] == "requesting"
    r = g.request(10_000)
    assert r["reason"] == "cooldown" and r["retry_in_ms"] == 50_000, \
        "re-asking every turn trains the user to click through"
    g.resolve(False)
    assert g.state == "denied"
    assert g.request(200_000)["state"] == "requesting", "cooldown expired → may ask again"
    g.resolve(True)
    assert g.request(900_000) == {"ok": True, "state": "granted"}


def test_mcp_lifecycle_distinctions():
    s = A.McpServer("files").connect().ready(["read", "write"])
    assert s.rediscover() == {"ok": True, "tools_reset": True}
    assert s.tools == [] and s.state == "ready", "rediscover drops cache, keeps connection"
    assert s.call("read")["ok"] and s.call("write")["error"] == "busy"
    assert s.cancel() == {"ok": True, "cancelled": "read"}, "cancel clears in-flight only"
    assert s.cancel() == {"ok": False, "cancelled": None}
    d = s.disconnect()
    assert d["state"] == "disabled" and s.tools == []
    assert s.rediscover()["error"] == "not_ready", "nothing to rediscover without a connection"


if __name__ == "__main__":
    fns = [v for k, v in sorted(globals().items()) if k.startswith("test_")]
    for fn in fns:
        fn(); print("PASS", fn.__name__)
    print(f"\n{len(fns)}/{len(fns)} passed")
