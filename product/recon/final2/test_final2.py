"""Final thin-core V2 tests. Guards: byte-exact write plan, bundle-targetable
app filtering, args-size/timeout budget. Mutation check stepwise.
"""
import os, sys
HERE = os.path.dirname(os.path.abspath(__file__)); sys.path.insert(0, HERE)
import final2 as F


def test_write_file_bytes_plan_guards():
    ok = F.write_file_bytes_plan("/w", "out/model.bin", size=1234)
    assert ok["ok"] and ok["mode"] == "bytes" and ok["path"].endswith("/w/out/model.bin")
    assert F.write_file_bytes_plan("/w", "../../x", size=10)["error"] == "unsafe_path"
    assert F.write_file_bytes_plan("/w", "big", size=F.MAX_WRITE_BYTES + 1)["error"] == "too_big"
    d = "/tmp/olfinal2"; os.makedirs(d + "/sub", exist_ok=True)
    open(d + "/sub/f", "wb").write(b"x")
    r = F.write_file_bytes_plan(d, "sub/f", size=1, exists_ok=False)
    assert r["error"] == "exists_no_ack", "silent overwrite loses the agent's earlier bytes"


def test_normalize_app_list_filters():
    rows = [{"pid": 100, "bundleId": "com.a.A", "name": "App A"},
            {"pid": 0, "bundleId": "com.z.Z", "name": "Zombie"},          # pid 0
            {"pid": 101, "bundleId": "", "name": "NoBundle"},             # no bundle
            {"pid": 102, "bundleId": "com.b.B", "name": "Agent",
             "background_agent": True},                                    # UI agent
            "junk"]
    r = F.normalize_app_list(rows)
    assert [a["bundleId"] for a in r["apps"]] == ["com.a.A"]
    assert r["apps"][0]["pid"] == 100


def test_call_full_budget():
    ok = F.call_full_plan(1024)
    assert ok["ok"] and ok["timeout_ms"] == 60_000
    assert F.call_full_plan(F.MAX_ARGS_BYTES + 1)["error"] == "args_too_big", \
        "a DB dump inside args hangs the bridge's 8KB-frame world"
    assert F.call_full_plan(10, timeout_ms=100)["error"] == "bad_timeout"
    assert F.call_full_plan(10, timeout_ms=30_000)["timeout_ms"] == 30_000


if __name__ == "__main__":
    fns = [v for k, v in sorted(globals().items()) if k.startswith("test_")]
    for fn in fns:
        fn(); print("PASS", fn.__name__)
    print(f"\n{len(fns)}/{len(fns)} passed")
