"""lc1 at-rest envelope codec for Mr. Day One (bundle id ai.devin.ide).

Envelope (reverse-engineered from v0.14.31):
    "lc1:" + base64url_nopad( nonce(12) || ciphertext(N) || tag(16) )
So a sealed record is always 28 bytes longer than its plaintext. Plaintext is
UTF-8 JSON (binary string "local_crypto: 解密后不是有效 UTF-8" confirms this).

Cipher: 32-byte symmetric key (read raw from lck.bin by the app). The binary
links `aes` / `ring` / `aws-lc-rs` (AES-GCM and AES-GCM-SIV) and no HKDF/PBKDF
crate, i.e. the key file value is the key. Both AEADs are implemented here so a
given key can be tried against either.

This module is the replacement `local_crypto`: it can (a) read/emit legacy
`lc1:` blobs once the key is known, and (b) act as our own fail-closed AEAD
store keyed by an lck.bin-style 32-byte file.
"""
from __future__ import annotations

import base64
import json
import os
import time
from dataclasses import dataclass

from cryptography.hazmat.primitives.ciphers import Cipher, algorithms, modes
from cryptography.hazmat.primitives.ciphers.aead import AESGCM

PREFIX = "lc1:"
KEY_LEN = 32
NONCE_LEN = 12
TAG_LEN = 16

# --------------------------------------------------------------------------- #
# base64url (no padding)
# --------------------------------------------------------------------------- #
def b64u_encode(raw: bytes) -> str:
    return base64.urlsafe_b64encode(raw).rstrip(b"=").decode("ascii")


def b64u_decode(text: str) -> bytes:
    return base64.urlsafe_b64decode(text + "=" * ((4 - len(text) % 4) % 4))


# --------------------------------------------------------------------------- #
# AES key block helper (used by GCM-SIV / POLYVAL)
# --------------------------------------------------------------------------- #
def _aes_block(key: bytes, block: bytes) -> bytes:
    enc = Cipher(algorithms.AES(key), modes.ECB()).encryptor()
    return enc.update(block) + enc.finalize()


# --------------------------------------------------------------------------- #
# AES-256-GCM  (matches ring::aead::AES_256_GCM / aws-lc EVP_AEAD)
# --------------------------------------------------------------------------- #
def gcm_seal(key: bytes, plaintext: bytes, nonce: bytes | None = None,
             aad: bytes | None = None) -> bytes:
    """Return the raw envelope body: nonce(12) || ciphertext || tag(16)."""
    nonce = nonce or os.urandom(NONCE_LEN)
    ct_tag = AESGCM(key).encrypt(nonce, plaintext, aad)
    return nonce + ct_tag


def gcm_open(key: bytes, body: bytes, aad: bytes | None = None) -> bytes:
    if len(body) < NONCE_LEN + TAG_LEN:
        raise ValueError("ciphertext too short")
    nonce, ct_tag = body[:NONCE_LEN], body[NONCE_LEN:]
    return AESGCM(key).decrypt(nonce, ct_tag, aad)


def ctr_keystream_xor(key: bytes, nonce12: bytes, ct: bytes) -> bytes:
    """AES-256-CTR keystream XOR (J0=nonce||0x00000001; data blocks from ctr=2)."""
    out = bytearray()
    block = bytearray(nonce12 + (2).to_bytes(4, "big"))
    pos = 0
    while pos < len(ct):
        ks = _aes_block(key, bytes(block))
        c = (int.from_bytes(block[-4:], "big") + 1) & 0xFFFFFFFF
        block[-4:] = c.to_bytes(4, "big")
        take = min(16, len(ct) - pos)
        for j in range(take):
            out.append(ks[j] ^ ct[pos + j])
        pos += take
    return bytes(out)


def gcm_ctr_open(key: bytes, body: bytes) -> bytes:
    """Recover the plaintext of an AES-256-GCM record WITHOUT verifying the tag,
    by reproducing the GCM counter-mode keystream (J0=nonce||0x00000001, the
    data blocks start at counter 2). Needed because the app authenticates with
    a non-empty AAD we have not reconstructed, so AESGCM.decrypt() rejects the
    tag even though the ciphertext is plain AES-256-GCM under lck.bin."""
    if len(body) < NONCE_LEN + TAG_LEN:
        raise ValueError("ciphertext too short")
    nonce = body[:NONCE_LEN]
    ct = body[NONCE_LEN:-TAG_LEN]
    out = bytearray()
    block = bytearray(nonce + (2).to_bytes(4, "big"))
    pos = 0
    while pos < len(ct):
        ks = _aes_block(key, bytes(block))
        ctr = (int.from_bytes(block[-4:], "big") + 1) & 0xFFFFFFFF
        block[-4:] = ctr.to_bytes(4, "big")
        take = min(16, len(ct) - pos)
        for j in range(take):
            out.append(ks[j] ^ ct[pos + j])
        pos += take
    return bytes(out)


# --------------------------------------------------------------------------- #
# AES-256-GCM-SIV  (RFC 8452) — pure-python POLYVAL over AES-ECB
# --------------------------------------------------------------------------- #
_POLY = (1 << 128) | (1 << 127) | (1 << 126) | (1 << 121) | 1
_MASK = (1 << 128) - 1
_XINV = int.from_bytes(
    bytes.fromhex("01000000000000000000000000000492"), "little")


def _clmul(a: int, b: int) -> int:
    r = 0
    while b:
        if b & 1:
            r ^= a
        b >>= 1
        a <<= 1
    return r


def _reduce(t: int) -> int:
    for i in range(255, 127, -1):
        if (t >> i) & 1:
            t ^= _POLY << (i - 128)
    return t & _MASK


def _gfmul(a: int, b: int) -> int:
    return _reduce(_clmul(a, b))


def _dot(a: int, b: int) -> int:
    return _gfmul(_gfmul(a, b), _XINV)


def _polyval(h: int, data: bytes) -> int:
    s = 0
    for off in range(0, len(data), 16):
        block = data[off:off + 16]
        s = _dot(s ^ int.from_bytes(block, "little"), h)
    return s


def _pad16(data: bytes) -> bytes:
    return data + b"\x00" * ((16 - len(data) % 16) % 16)


def _siv_derive(key: bytes, nonce: bytes):
    nk = 6 if len(key) == 32 else 4
    enc = [_aes_block(key, c.to_bytes(4, "little") + nonce) for c in range(nk)]
    auth = enc[0][:8] + enc[1][:8]
    if nk == 6:
        enc_key = enc[2][:8] + enc[3][:8] + enc[4][:8] + enc[5][:8]
    else:
        enc_key = enc[2][:8] + enc[3][:8]
    return auth, enc_key


def _siv_ctr(enc_key: bytes, init_block: bytes, data: bytes) -> bytes:
    out = bytearray()
    block = bytearray(init_block)
    pos = 0
    while pos < len(data):
        ks = _aes_block(enc_key, bytes(block))
        ctr = (int.from_bytes(block[:4], "little") + 1) & 0xFFFFFFFF
        block[:4] = ctr.to_bytes(4, "little")
        take = min(16, len(data) - pos)
        for j in range(take):
            out.append(ks[j] ^ data[pos + j])
        pos += take
    return bytes(out)


def _siv_tag(key: bytes, nonce: bytes, plaintext: bytes, aad: bytes):
    auth, enc_key = _siv_derive(key, nonce)
    length_block = (len(aad) * 8).to_bytes(8, "little") + \
                   (len(plaintext) * 8).to_bytes(8, "little")
    s = bytearray(_polyval(
        int.from_bytes(auth, "little"),
        _pad16(aad) + _pad16(plaintext) + length_block
    ).to_bytes(16, "little"))
    for i in range(12):
        s[i] ^= nonce[i]
    s[15] &= 0x7F
    return _aes_block(enc_key, bytes(s)), enc_key


def siv_seal(key: bytes, plaintext: bytes, nonce: bytes | None = None,
             aad: bytes = b"") -> bytes:
    nonce = nonce or os.urandom(NONCE_LEN)
    tag, enc_key = _siv_tag(key, nonce, plaintext, aad)
    block = bytearray(tag)
    block[15] |= 0x80
    ct = _siv_ctr(enc_key, bytes(block), plaintext)
    return nonce + ct + tag


def siv_open(key: bytes, body: bytes, aad: bytes = b"") -> bytes:
    if len(body) < NONCE_LEN + TAG_LEN:
        raise ValueError("ciphertext too short")
    nonce = body[:NONCE_LEN]
    tag = body[-TAG_LEN:]
    ct = body[NONCE_LEN:-TAG_LEN]
    _, enc_key = _siv_derive(key, nonce)
    block = bytearray(tag)
    block[15] |= 0x80
    pt = _siv_ctr(enc_key, bytes(block), ct)
    exp_tag, _ = _siv_tag(key, nonce, pt, aad)
    if int.from_bytes(exp_tag, "big") ^ int.from_bytes(tag, "big"):
        raise ValueError("authentication failed")
    return pt


# --------------------------------------------------------------------------- #
# High-level envelope API
# --------------------------------------------------------------------------- #
ALGS = {
    "aes-256-gcm": (gcm_seal, gcm_open),
    "aes-256-gcm-siv": (siv_seal, siv_open),
}

# Per-record AAD "context" strings used by the original app (verified against all
# 1807+ records). Same convention as the server's field_crypto.rs (`fc1`): the AAD
# is the field/record identity so ciphertext can't be transplanted across tables.
CONTEXTS = {
    "state": b"state",       # conversation_state / conversation_state_history .payload
    "sessions": b"sessions",  # conversation_sessions .session_json
    "events": b"events",     # conversation_transcript_events .payload
    "rendered": b"rendered",  # conversation_rendered_runs_z .html (raw nonce||ct||tag)
    "chunks": b"chunks",     # conversation_transcript_content_chunks .content
}


def seal_record(text, key: bytes, context: str, alg: str = "aes-256-gcm") -> str:
    return seal(text, key, alg=alg, aad=CONTEXTS[context] if context in CONTEXTS else context.encode())


def open_record(blob, key: bytes, context: str):
    aad = CONTEXTS[context] if context in CONTEXTS else context.encode()
    return open_sealed(blob, key, aad=aad)


def seal(text: str | bytes, key: bytes, alg: str = "aes-256-gcm", aad: bytes | None = None) -> str:
    """Return a full 'lc1:...' string."""
    if isinstance(text, str):
        text = text.encode("utf-8")
    if len(key) not in (16, 24, 32):
        raise ValueError("key must be 16/24/32 bytes")
    if alg.endswith("siv"):
        body = ALGS[alg][0](key, text, aad=aad or b"")
    else:
        body = ALGS[alg][0](key, text, aad=aad)
    return PREFIX + b64u_encode(body)


def _layout_candidates(body: bytes):
    """Yield (label, nonce, ct, tag) interpretations of a 28-overhead body."""
    if len(body) < NONCE_LEN + TAG_LEN:
        return
    yield "n12|ct|t16", body[:12], body[12:-16], body[-16:]
    yield "n12|t16|ct", body[:12], body[28:], body[12:28]
    yield "t16|n12|ct", body[16:28], body[28:], body[:16]
    yield "ct|t16|n12", body[-12:], body[:-28], body[-28:-12]


def open_sealed(blob: str | bytes, key: bytes, alg: str | None = None,
                aad: bytes | None = None) -> tuple[str, str, bytes]:
    """Decrypt a full 'lc1:...' string. Returns (alg, mode, plaintext).

    mode: 'gcm-verified' (AAD tag OK) | 'gcm-ctr' (tag not re-checked, AAD
    unknown, plaintext recovered via CTR) | 'siv' | layout label.
    """
    raw = blob.encode() if isinstance(blob, str) else bytes(blob)
    if not raw.startswith(PREFIX.encode()):
        raise ValueError("not an lc1: envelope")
    body = b64u_decode(raw[len(PREFIX):].decode())
    order = [alg] if alg else ["aes-256-gcm", "aes-256-gcm-siv"]
    for a in order:
        if a == "aes-256-gcm":
            # 1) fully authenticated (needs correct AAD)
            try:
                return a, "gcm-verified", AESGCM(key).decrypt(body[:NONCE_LEN], body[NONCE_LEN:], aad)
            except Exception:  # noqa: BLE001
                pass
            # 1b) authenticated with alternate layouts
            for label, nonce, ct, tag in _layout_candidates(body):
                try:
                    return a, label, AESGCM(key).decrypt(nonce, ct + tag, aad)
                except Exception:  # noqa: BLE001
                    pass
            # 2) CTR recovery (tag/AAD not replicated) — must be valid UTF-8
            try:
                pt = gcm_ctr_open(key, body)
                pt.decode("utf-8")
                return a, "gcm-ctr", pt
            except Exception:  # noqa: BLE001
                pass
        else:  # aes-256-gcm-siv
            try:
                return a, "siv", siv_open(key, body, aad or b"")
            except Exception:  # noqa: BLE001
                pass
            for label, nonce, ct, tag in _layout_candidates(body):
                try:
                    return a, label, siv_open(key, nonce + ct + tag, aad or b"")
                except Exception:  # noqa: BLE001
                    pass
    raise ValueError("decrypt failed with this key for all algorithms/layouts")


def is_lc1(value) -> bool:
    if isinstance(value, (bytes, bytearray)):
        return bytes(value[:4]) == b"lc1:"
    return isinstance(value, str) and value.startswith(PREFIX)


# --------------------------------------------------------------------------- #
# lck.bin key-file handling (mirrors local_crypto: create dirs, 32B key,
# rename damaged file to "<path>.damaged-<unix>", fail-closed on read errors)
# --------------------------------------------------------------------------- #
@dataclass
class KeyFile:
    path: str
    auto_create: bool = True

    def load(self) -> bytes:
        try:
            data = open(self.path, "rb").read()
        except FileNotFoundError:
            if not self.auto_create:
                raise
            return self.create()
        if len(data) != KEY_LEN:
            damaged = f"{self.path}.damaged-{int(time.time())}"
            try:
                os.replace(self.path, damaged)
            except OSError:
                pass
            raise ValueError(
                f"lck.bin damaged (len={len(data)} != {KEY_LEN}); moved to {damaged}")
        return data

    def create(self) -> bytes:
        d = os.path.dirname(os.path.abspath(self.path))
        os.makedirs(d, exist_ok=True)
        key = os.urandom(KEY_LEN)
        tmp = self.path + ".tmp"
        fd = os.open(tmp, os.O_WRONLY | os.O_CREAT | os.O_TRUNC, 0o600)
        try:
            os.write(fd, key)
        finally:
            os.close(fd)
        os.replace(tmp, self.path)
        return key


def key_from_arg(value: str) -> bytes:
    """Parse a key given as hex, base64, or a file path."""
    if os.path.isfile(value) and os.path.getsize(value) == KEY_LEN:
        return open(value, "rb").read()
    s = value.strip()
    if len(s) == 2 * KEY_LEN:
        try:
            return bytes.fromhex(s)
        except ValueError:
            pass
    try:
        raw = base64.b64decode(s + "=" * ((4 - len(s) % 4) % 4))
        if len(raw) == KEY_LEN:
            return raw
    except Exception:  # noqa: BLE001
        pass
    raise ValueError("could not parse key (need 64-hex, base64-32B, or a 32-byte file)")


__all__ = [
    "PREFIX", "KEY_LEN", "seal", "open_sealed", "is_lc1", "key_from_arg",
    "KeyFile", "gcm_seal", "gcm_open", "gcm_ctr_open", "ctr_keystream_xor", "siv_seal", "siv_open", "ALGS",
]
