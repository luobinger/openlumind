"""Replays MseClient session-state tests of mse.rs against the port."""
import os, sys
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from mse_client import MseClient, server_frame, RETIRED_KEEP

def test_rotation_mid_stream():
    c = MseClient(); k_a = bytes([11]) * 32
    c.install_test_session("sid-A", k_a)
    f0 = server_frame("sid-A", k_a, 7, 0, b'data: {"i":0}\n\n')
    f1 = server_frame("sid-A", k_a, 7, 1, b'data: {"i":1}\n\n')
    assert c.open_sse_frame("sid-A", f0, 0, 7) == b'data: {"i":0}\n\n'
    c.install_test_session("sid-B", bytes([22]) * 32)
    assert c.open_sse_frame("sid-A", f1, 1, 7) == b'data: {"i":1}\n\n'
    c.invalidate()
    assert c.open_sse_frame("sid-A", f1, 1, 7) == b'data: {"i":1}\n\n'

def test_current_session_wrong_key_after_rotation():
    c = MseClient(); k_a = bytes([11]) * 32
    c.install_test_session("sid-A", k_a)
    f = server_frame("sid-A", k_a, 1, 0, b"x")
    c.install_test_session("sid-B", bytes([22]) * 32)
    try:
        c.open_sse_frame(None, f, 0, 1); raise AssertionError("None should use current(new) and fail")
    except ValueError:
        pass
    assert c.open_sse_frame("sid-A", f, 0, 1) == b"x"

def test_long_gone_session_says_rotated_not_tampered():
    c = MseClient(); k_a = bytes([11]) * 32
    c.install_test_session("sid-A", k_a)
    f = server_frame("sid-A", k_a, 1, 0, b"x")
    assert c.can_open_sse("sid-A")
    for i in range(0, RETIRED_KEEP + 1):
        c.install_test_session(f"sid-{i}", bytes([33]) * 32)
    assert not c.can_open_sse("sid-A")
    try:
        c.open_sse_frame("sid-A", f, 0, 1); raise AssertionError("must raise")
    except ValueError as e:
        s = str(e)
        assert "轮换" in s and "重试" in s and "解密失败" not in s, s

def test_frames_bound_to_order_and_request():
    c = MseClient(); k = bytes([11]) * 32
    c.install_test_session("sid-A", k)
    f2 = server_frame("sid-A", k, 7, 2, b"x")
    assert c.open_sse_frame("sid-A", f2, 2, 7) == b"x"
    try:
        c.open_sse_frame("sid-A", f2, 3, 7); raise AssertionError("frame seq must bind")
    except ValueError: pass
    try:
        c.open_sse_frame("sid-A", f2, 2, 8); raise AssertionError("req seq must bind")
    except ValueError: pass

def test_eos_detection():
    assert MseClient.is_eos(b'{"__mse_eos":true}')
    assert not MseClient.is_eos(b'{"content":"hello"}')

if __name__ == "__main__":
    fs=[v for k,v in sorted(globals().items()) if k.startswith("test_")]
    for f in fs: f(); print("PASS", f.__name__)
    print(f"\n{len(fs)}/{len(fs)} passed")
