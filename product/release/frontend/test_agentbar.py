"""Guard the Agent wake -> real turn connection in ol_agentbar.js.

This test strips comments first: the old implementation had the right command
names in comments/plans while the live code only rescheduled a wake, so a naive
text assertion would have stayed green on the broken version.
"""
import os
import re
import subprocess
import sys

HERE = os.path.dirname(os.path.abspath(__file__))


def strip_comments(src: str) -> str:
    src = re.sub(r"/\*.*?\*/", "", src, flags=re.S)
    src = re.sub(r"//[^\n]*", "", src)
    return src


def test_wake_runs_real_turn():
    src = open(os.path.join(HERE, "ol_agentbar.js"), encoding="utf-8").read()
    code = strip_comments(src)
    assert "ol8_agent_tick" in code, "tick command not called"
    assert "ol8_agent_run_turn" in code, "wake-up does not call the real turn runner"
    assert "v && v.woke" in code, "woke branch missing"
    # The run_turn call must be inside the woke branch, not just somewhere in the file.
    woke = code.split("v && v.woke", 1)[1]
    assert "ol8_agent_run_turn" in woke, "wake branch only reschedules; it never runs a turn"


def test_job_and_inbox_are_wired():
    src = strip_comments(open(os.path.join(HERE, "ol_agentbar.js"), encoding="utf-8").read())
    assert "ol8_agent_set_job" in src, "agent job can never be set from UI"
    assert "ol8_inbox_poll" in src, "inbox polling not wired"


def test_no_visible_agent_status_bar():
    # mdo does not render an "AGENT asleep" overlay. A previous build created a
    # fixed div and wrote status text into it; this guard catches that regression.
    code = strip_comments(open(os.path.join(HERE, "ol_agentbar.js"), encoding="utf-8").read())
    assert "ol-agentbar" not in code, "visible agent bar was reintroduced"
    assert "ol-agentbar-btn" not in code, "visible agent button was reintroduced"
    assert "'AGENT'" not in code and '"AGENT"' not in code, "status text overlay reintroduced"


def test_no_native_browser_dialogs():
    code = strip_comments(open(os.path.join(HERE, "ol_agentbar.js"), encoding="utf-8").read())
    assert not re.search(r"\bwindow\.(prompt|confirm|alert)\b", code), "native window.prompt/confirm/alert reintroduced"
    assert not re.search(r"(?<![.\w$])(prompt|confirm|alert)\s*\(", code), "native dialog call reintroduced"


def test_inapp_modal_regression_passes():
    modal_test = os.path.join(HERE, "test_agentbar_modal.mjs")
    res = subprocess.run(
        ["node", "--test", "--test-reporter=tap", modal_test],
        capture_output=True,
        text=True,
        timeout=30,
    )
    assert res.returncode == 0, f"test_agentbar_modal.mjs failed:\n{res.stdout}\n{res.stderr}"
    pairs = dict(re.findall(r"^# (tests|pass|fail) (\d+)\s*$", res.stdout, re.M))
    assert int(pairs.get("tests", 0)) >= 9, f"unexpected test count: {pairs}"
    assert pairs.get("fail") == "0" and pairs.get("pass") == pairs.get("tests"), f"unexpected TAP summary: {pairs}"


if __name__ == "__main__":
    imports = [v for k, v in sorted(globals().items()) if k.startswith("test_")]
    for fn in imports:
        fn()
        print("PASS", fn.__name__)
    print(f"\n{len(imports)}/{len(imports)} passed")
