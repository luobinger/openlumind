"""Desktop-cluster V2 tests: pin the decision behavior, not the code shape.

Each test guards the real defect shape the module exists for (locked-screen
no-op inputs, quit truncating tasks, proxy restore stomping user config,
starving coalesce, volatile env leaking into snapshots, update bricking on low
disk). Mutation check: flip any decision constant and its test goes red.
"""
import os, sys
HERE = os.path.dirname(os.path.abspath(__file__)); sys.path.insert(0, HERE)
import desktop2 as D


def test_lock_gate_blocks_input_allows_observe():
    assert D.lock_gate(False, "click") == {"ok": True, "blocked": False}
    r = D.lock_gate(True, "click")
    assert r["blocked"] and r["code"] == "screen_locked"
    assert D.lock_gate(True, "screenshot")["ok"], "observation must pass while locked"
    assert D.lock_gate(True, "mystery_action")["blocked"], "unknown class fails safe (blocked)"


def test_terminate_gate_first_blocker_wins():
    assert D.terminate_gate() == {"allow": True, "reason": "", "detail": ""}
    r = D.terminate_gate(tasks_running=2, unsaved_buffers=3)
    assert r["reason"] == "task", "running tasks must outrank unsaved buffers"
    assert D.terminate_gate(unsaved_buffers=1)["reason"] == "unsaved"
    assert D.terminate_gate(downloads_running=1)["reason"] == "download"


def test_proxy_state_never_stomps_user_proxy():
    p = D.ProxyState()
    assert p.stop() == {"ok": False, "error": "not_running"}
    assert p.start(8888) == {"ok": True, "port": 8888}
    assert p.start(9999)["error"] == "already_running"
    assert p.set_system_proxy(True, system_has_proxy=False) == {"ok": True, "enabled": True}
    assert p.set_system_proxy(True, False)["error"] == "already_set", "double-claim would lose the original state"
    out = p.stop()
    assert out["ok"] and out["restored"] is False, "we enabled → restore to the off state we found"
    # User already had a proxy on: set+stop must record restore_to=True.
    p2 = D.ProxyState(); p2.start(8888)
    p2.set_system_proxy(True, system_has_proxy=True)
    assert p2.stop()["restored"] is True
    # Never flipped the system proxy: stop must not claim a restore.
    p3 = D.ProxyState(); p3.start(8888)
    assert p3.stop()["restored"] is None


def test_coalescer_last_wins_with_deadline():
    c = D.Coalescer(coalesce_ms=200, max_wait_ms=1000)
    assert c.push("t", {"p": 1}, now=0) == {"emit": None}
    assert c.push("t", {"p": 2}, now=100) == {"emit": None}
    # Deadline: first push was at 0, now 1000 → force emit with the LATEST payload.
    e = c.push("t", {"p": 3}, now=1000)["emit"]
    assert e["payload"] == {"p": 3} and e["span_ms"] == 1000
    # Steady flush: window elapsed since last push.
    c.push("x", 1, now=2000)
    assert c.due(now=2199) == []
    got = c.due(now=2200)
    assert len(got) == 1 and got[0]["key"] == "x"
    assert c.due(now=2200) == [], "taken keys must not re-emit"


def test_snapshot_env_drops_volatile_keys():
    env = {"PATH": "/usr/bin", "HOME": "/Users/u", "XPC_FLAGS": "0x1",
           "SSH_AUTH_SOCK": "/tmp/listener", "TMPDIR": "/var/folders/x/",
           "TERM_SESSION_ID": "w0t0p0", "Shell": "/bin/zsh"}
    snap = D.snapshot_env(env)
    assert set(snap) == {"PATH", "HOME", "Shell"}, snap
    d = D.env_diff(snap, {**snap, "PATH": "/usr/bin:/opt/bin"})
    assert d["changed"] == ["PATH"] and d["added"] == [] and d["removed"] == []


def test_update_preflight_blocks_before_bricking():
    ok = D.update_preflight(free_bytes=10_000_000_000, payload_bytes=1_000_000_000,
                            signature_ok=True, tasks_running=0)
    assert ok == {"ok": True, "blockers": []}
    r = D.update_preflight(free_bytes=1_000_000_000, payload_bytes=1_000_000_000,
                           signature_ok=False, tasks_running=2)
    codes = [b["code"] for b in r["blockers"]]
    assert not r["ok"] and codes == ["disk", "signature", "tasks"]
    # Exactly 2x free passes: download+unpack fits, not more.
    assert D.update_preflight(2_000_000_000, 1_000_000_000, True)["ok"]


if __name__ == "__main__":
    fns = [v for k, v in sorted(globals().items()) if k.startswith("test_")]
    for fn in fns:
        fn(); print("PASS", fn.__name__)
    print(f"\n{len(fns)}/{len(fns)} passed")
