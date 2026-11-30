"""Port of mdo v0.14.7 `mse.rs` — MseClient session state machine (client side).

Holds the current session plus a bounded retired queue so frames already in
flight keep decrypting after a mid-stream rotation/409. Decodes SSE frames by
the session that sealed them (from x-mse-sid), not "the current one". Replay-
bound by (req_seq, frame_seq) via AAD. EOS marker detection.

Verify: python test_mse_client.py
"""
from __future__ import annotations

import base64

from mse_envelope import seal, open_, aad_sse

RETIRED_KEEP = 4


def _b64u(raw: bytes) -> str:
    return base64.urlsafe_b64encode(raw).rstrip(b"=").decode()


def _b64u_dec(s: str) -> bytes:
    return base64.urlsafe_b64decode(s + "=" * ((4 - len(s) % 4) % 4))


def session_gone_msg(what, sid):
    if sid is not None:
        return (f"MSE: 封这条{what}的会话（sid {sid[:12]}）已经不在本地了——"
                f"会话在收到它之前被轮换或作废了。这不是篡改，重试一次即可。")
    return f"MSE: 会话未建立，无法解开这条{what}"


class _Session:
    def __init__(self, kid, sid, k_c2s, k_s2c):
        self.kid = kid
        self.sid = sid
        self.k_c2s = k_c2s
        self.k_s2c = k_s2c


class MseClient:
    def __init__(self):
        self.current = None
        self.retired = []

    def install(self, session):
        if self.current is not None:
            self.retired.insert(0, self.current)
            self.retired = self.retired[:RETIRED_KEEP]
        self.current = session

    def retire_current(self):
        if self.current is not None:
            self.retired.insert(0, self.current)
            self.retired = self.retired[:RETIRED_KEEP]
            self.current = None

    def invalidate(self):
        self.retire_current()

    def find(self, sid):
        if sid is None:
            return self.current
        if self.current is not None and self.current.sid == sid:
            return self.current
        for s in self.retired:
            if s.sid == sid:
                return s
        return None

    def can_open_sse(self, sid):
        return self.find(sid) is not None

    def install_test_session(self, sid, k_s2c):
        self.install(_Session("test-kid", sid, bytes(32), k_s2c))

    def open_sse_frame(self, sid, frame_data, frame_seq, req_seq):
        session = self.find(sid)
        if session is None:
            raise ValueError(session_gone_msg("流", sid))
        try:
            envelope = _b64u_dec(frame_data.strip())
        except Exception:  # noqa: BLE001
            raise ValueError("MSE: SSE 帧 base64url 不合法")
        aad = aad_sse(session.sid, req_seq, frame_seq)
        return open_(session.k_s2c, aad, envelope)

    @staticmethod
    def is_eos(plaintext: bytes) -> bool:
        return plaintext == b'{"__mse_eos":true}'


def server_frame(sid, k, req_seq, frame, block):
    return _b64u(seal(k, aad_sse(sid, req_seq, frame), block))
