"""Guard tests for the computer_lock reconstruction.

The lock itself must never fire in tests — `dry_run` defaults to True and the
tests assert that. What they pin is the decision table (the part that decides
whether unattended automation is allowed to keep the screen awake).

Run: product/local_brain_gateway/.venv/bin/python recon/computer_lock2/test_computer_lock.py
"""
import os
import sys

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import computer_lock as C


def test_should_lock_modes():
    for mode in ("manual", "on_idle", "idle", "auto", "  AUTO  ", "On_Idle"):
        assert C.should_lock(mode) is True, mode
    for mode in ("", None, "never", "off", "on_demand", "garbage"):
        assert C.should_lock(mode) is False, mode


def test_lock_command_is_the_source_command():
    assert C.lock_command() == ["pmset", "displaysleepnow"]


def test_lock_is_dry_run_by_default():
    out = C.lock()
    assert out["ran"] is False and out["cmd"] == ["pmset", "displaysleepnow"], out
    assert "dry-run" in out["note"]


def test_decide_does_not_lock_for_other_modes():
    for mode in ("", None, "never"):
        out = C.decide(mode)
        assert out["locked"] is False, (mode, out)
        assert out.get("cmd") is None


def test_decide_locks_in_dry_run_for_lock_modes():
    out = C.decide("auto")
    assert out["locked"] is True and out["ran"] is False, out
    assert out["cmd"] == ["pmset", "displaysleepnow"]


if __name__ == "__main__":
    fs = [v for k, v in sorted(globals().items()) if k.startswith("test_")]
    for f in fs:
        f()
        print("PASS", f.__name__)
    print(f"\n{len(fs)}/{len(fs)} passed")
