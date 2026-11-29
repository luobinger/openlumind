"""Port of mdo v0.14.7 `src-tauri/src/content_length_frame.rs` (LSP/DAP framing).

Reads one `Content-Length` framed message from a BufRead-like binary stream.
Faithful to the Rust source (case-insensitive header names, extra headers,
leading blank lines ignored, conflicting/oversized/truncated guards).

Verify: python test_content_length_frame.py  (replays the Rust #[test] vectors).
"""
from __future__ import annotations

MAX_FRAME_BYTES = 64 * 1024 * 1024


class FrameError(Exception):
    def __init__(self, kind: str, msg: str):
        super().__init__(msg)
        self.kind = kind  # 'InvalidData' | 'UnexpectedEof'


def read_frame(reader):
    """Return next frame body (bytes), or None at clean EOF."""
    content_length = None
    saw_header = False
    while True:
        line = reader.readline()
        if line == b"" or line == "":
            if saw_header:
                raise FrameError("UnexpectedEof", "protocol stream ended inside a header block")
            return None
        header = line.rstrip("\r\n") if isinstance(line, str) else line.rstrip(b"\r\n")
        if header == b"" or header == "":
            if not saw_header:
                continue
            break
        saw_header = True
        sep = b":" if isinstance(header, bytes) else ":"
        if sep not in header:
            raise FrameError("InvalidData", f"invalid protocol header: {header}")
        name, value = header.split(sep, 1)
        nm = name.strip()
        if isinstance(nm, bytes):
            is_cl = nm.lower() == b"content-length"
        else:
            is_cl = nm.lower() == "content-length"
        if is_cl:
            v = value.strip()
            try:
                parsed = int(v)
            except (ValueError, TypeError):
                raise FrameError("InvalidData", f"invalid Content-Length value: {v}")
            if content_length is not None and content_length != parsed:
                raise FrameError("InvalidData", "conflicting Content-Length headers")
            content_length = parsed
    if content_length is None:
        raise FrameError("InvalidData", "protocol header block is missing Content-Length")
    if content_length > MAX_FRAME_BYTES:
        raise FrameError("InvalidData",
                         f"Content-Length {content_length} exceeds {MAX_FRAME_BYTES} byte limit")
    body = reader.read(content_length)
    if len(body) < content_length:
        raise FrameError("UnexpectedEof", "unexpected end of stream in body")
    return body


def encode_frame(body: bytes) -> bytes:
    return b"Content-Length: %d\r\n\r\n%s" % (len(body), body)
