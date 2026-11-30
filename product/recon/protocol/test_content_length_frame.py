"""Replays the Rust #[test] vectors of content_length_frame.rs against the port."""
import io
import os
import sys

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from content_length_frame import read_frame, encode_frame, FrameError, MAX_FRAME_BYTES  # noqa: E402


def test_extra_headers_case_insensitive():
    body = b'{"jsonrpc":"2.0","id":1}'
    framed = (b"Content-Type: application/vscode-jsonrpc; charset=utf-8\r\n"
              b"content-length: " + str(len(body)).encode() + b"\r\n"
              b"X-Trace: abc\r\n\r\n" + body)
    r = io.BytesIO(framed)
    assert read_frame(r) == body
    assert read_frame(r) is None


def test_consecutive_frames():
    inp = b"\r\nContent-Length: 3\r\nContent-Type: x\r\n\r\noneCONTENT-LENGTH: 3\n\ntwo"
    r = io.BytesIO(inp)
    assert read_frame(r) == b"one"
    assert read_frame(r) == b"two"
    assert read_frame(r) is None


def test_rejects_oversized_and_truncated():
    oversized = b"Content-Length: " + str(MAX_FRAME_BYTES + 1).encode() + b"\r\n\r\n"
    try:
        read_frame(io.BytesIO(oversized)); raise AssertionError("oversized should fail")
    except FrameError as e:
        assert e.kind == "InvalidData"
    try:
        read_frame(io.BytesIO(b"Content-Length: 5\r\n\r\nabc")); raise AssertionError("truncated should fail")
    except FrameError as e:
        assert e.kind == "UnexpectedEof"


def test_roundtrip_encode():
    for body in (b"", b"x", b'{"a":1}' * 100, bytes(range(256))):
        r = io.BytesIO(encode_frame(body))
        assert read_frame(r) == body
        assert read_frame(r) is None


if __name__ == "__main__":
    fs = [v for k, v in sorted(globals().items()) if k.startswith("test_")]
    for f in fs:
        f(); print("PASS", f.__name__)
    print(f"\n{len(fs)}/{len(fs)} passed")
