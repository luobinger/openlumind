"""Port of mdo v0.14.7 `mse.rs` AEAD envelope (subset).

MSE wire envelope: `0x01 || nonce(12) || ciphertext||tag(16)` with AES-256-GCM
and AAD built by NUL-joined parts. Ported from the authoritative source:
  aad_req(sid, seq, ts, method, path) = join_nul("MSE1/req", sid, seq, ts, method, path)
  aad_res(sid, seq, path)             = join_nul("MSE1/res", sid, seq, path)
  aad_sse(sid, seq, frame)            = join_nul("MSE1/sse", sid, seq, frame)

Scope: this covers MSE's AEAD framing + AAD binding only. The full `mse` module
also does X25519/P-384 ECDH session establishment, replay window and mid-stream
session rotation (see mse.rs) — those are separate reconstruction targets.
"""
from __future__ import annotations

import os

from cryptography.hazmat.primitives.ciphers.aead import AESGCM

FORMAT_VERSION = 1
NONCE_LEN = 12
TAG_LEN = 16


def join_nul(parts) -> bytes:
    out = bytearray()
    for i, p in enumerate(parts):
        if i:
            out.append(0)
        out += p if isinstance(p, (bytes, bytearray)) else str(p).encode()
    return bytes(out)


def aad_req(sid, seq, ts, method, path) -> bytes:
    return join_nul([b"MSE1/req", sid, seq, ts, method, path])


def aad_res(sid, seq, path) -> bytes:
    return join_nul([b"MSE1/res", sid, seq, path])


def aad_sse(sid, seq, frame) -> bytes:
    return join_nul([b"MSE1/sse", sid, seq, frame])


def seal(key: bytes, aad: bytes, plaintext: bytes, nonce: bytes | None = None) -> bytes:
    nonce = nonce if nonce is not None else os.urandom(NONCE_LEN)
    ct_tag = AESGCM(key).encrypt(nonce, plaintext, aad)
    return bytes([FORMAT_VERSION]) + nonce + ct_tag


def open_(key: bytes, aad: bytes, envelope: bytes) -> bytes:
    if len(envelope) < 1 + NONCE_LEN + TAG_LEN:
        raise ValueError("mse: envelope too short")
    if envelope[0] != FORMAT_VERSION:
        raise ValueError("mse: unknown envelope version")
    nonce = envelope[1:1 + NONCE_LEN]
    try:
        return AESGCM(key).decrypt(nonce, envelope[1 + NONCE_LEN:], aad)
    except Exception as e:  # InvalidTag -> Rust Err
        raise ValueError("mse: decrypt failed (key/aad/tamper)") from e
