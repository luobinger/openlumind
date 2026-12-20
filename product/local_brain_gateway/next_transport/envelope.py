"""AES-256-GCM transport envelope (MSE-1) for the OpenLumind local gateway.

Wire format: `0x01 || nonce(12) || ciphertext || tag(16)` with NUL-delimited AAD
binding matching the desktop host `mse.rs` contract:
  aad_req(sid, seq, ts, method, path) = join_nul("MSE1/req", sid, seq, ts, method, path)
  aad_res(sid, seq, path)             = join_nul("MSE1/res", sid, seq, path)
  aad_sse(sid, seq, frame)            = join_nul("MSE1/sse", sid, seq, frame)

Uses only `cryptography.hazmat.primitives.ciphers.aead.AESGCM`.
"""
from __future__ import annotations

import os

from cryptography.hazmat.primitives.ciphers.aead import AESGCM

FORMAT_VERSION = 1
NONCE_LEN = 12
TAG_LEN = 16


def join_nul(parts) -> bytes:
    """Join string or byte parts with a single NUL (0x00) separator."""
    out = bytearray()
    for i, part in enumerate(parts):
        if i:
            out.append(0)
        out += part if isinstance(part, (bytes, bytearray)) else str(part).encode()
    return bytes(out)


def aad_req(sid, seq, ts, method, path) -> bytes:
    """Build AAD for an encrypted client request body."""
    return join_nul([b"MSE1/req", sid, seq, ts, method, path])


def aad_res(sid, seq, path) -> bytes:
    """Build AAD for an encrypted non-streaming server response body."""
    return join_nul([b"MSE1/res", sid, seq, path])


def aad_sse(sid, seq, frame) -> bytes:
    """Build AAD for an encrypted SSE frame."""
    return join_nul([b"MSE1/sse", sid, seq, frame])


def seal(key: bytes, aad: bytes, plaintext: bytes, nonce: bytes | None = None) -> bytes:
    """Encrypt plaintext into the versioned AES-256-GCM MSE-1 envelope."""
    nonce = nonce if nonce is not None else os.urandom(NONCE_LEN)
    ct_tag = AESGCM(key).encrypt(nonce, plaintext, aad)
    return bytes([FORMAT_VERSION]) + nonce + ct_tag


def open_(key: bytes, aad: bytes, envelope: bytes) -> bytes:
    """Decrypt and authenticate a versioned AES-256-GCM MSE-1 envelope."""
    if len(envelope) < 1 + NONCE_LEN + TAG_LEN:
        raise ValueError("mse: envelope too short")
    if envelope[0] != FORMAT_VERSION:
        raise ValueError("mse: unknown envelope version")
    nonce = envelope[1 : 1 + NONCE_LEN]
    try:
        return AESGCM(key).decrypt(nonce, envelope[1 + NONCE_LEN :], aad)
    except Exception as exc:
        raise ValueError("mse: decrypt failed (key/aad/tamper)") from exc
