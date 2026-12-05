"""MSE server side for the local gateway (matches mdo 0.14.7 server/src/mse.rs).

The desktop client establishes a session from GET /api/crypto/pubkey, then seals
each request body with AES-256-GCM; the gateway must unseal the request, run the
normal handler, and seal the response (or every SSE event block). Without this,
the client logs "MSE establish" warnings and falls back to plaintext.

Key facts pinned by the Rust source:
- envelope: 0x01 || nonce12 || ct+tag16
- aad_req = NUL(MSE1/req, sid, seq, ts, method, path)
- aad_res = NUL(MSE1/res, sid, seq, path)
- aad_sse = NUL(MSE1/sse, sid, seq, frame)
- sid_of(epk_spki) = b64u(SHA384(spki)[:18])
- tx = SHA384(epk_spki || server_spki)
- k = HKDF-SHA384(z, salt=None, info=b"MSE1/v1|" + dir + b"|" + kid + b"|" + tx)
"""
from __future__ import annotations
import base64
import hashlib
import json
import os
import struct
import threading
import time
import uuid

from cryptography.hazmat.primitives import hashes
from cryptography.hazmat.primitives.asymmetric import ec
from cryptography.hazmat.primitives.kdf.hkdf import HKDF
from cryptography.hazmat.primitives.serialization import (
    Encoding, NoEncryption, PrivateFormat, PublicFormat,
    load_der_private_key, load_der_public_key,
)

from mse_envelope import aad_req, aad_res, aad_sse, open_, seal


def b64u(b: bytes) -> str:
    return base64.urlsafe_b64encode(b).rstrip(b"=").decode()


def b64u_d(s: str) -> bytes:
    return base64.urlsafe_b64decode(s + "=" * ((4 - len(s) % 4) % 4))


def kid_of(spki: bytes) -> str:
    return b64u(hashlib.sha384(spki).digest())[:24]


def sid_of(spki: bytes) -> str:
    return b64u(hashlib.sha384(spki).digest()[:18])


def now_ms() -> int:
    return int(time.time() * 1000)


APPDATA = os.environ.get("OPENLUMIND_APPDATA", os.path.expanduser("~/Library/Application Support/ai.openlumind"))
KEY_PATH = os.environ.get("OPENLUMIND_MSE_KEY_PATH", os.path.join(APPDATA, "mse_static_key.der"))
_KEY = None
_EPH = None
_PREV_EPH = None
_CACHE = {}
_LOCK = threading.Lock()
MAX_SKEW_MS = 5 * 60 * 1000
MAX_REPLAY_CACHE = 10_000
SESSION_TTL = 1800
EPH_TTL_MS = 3600 * 1000
EPH_REFRESH_MARGIN_MS = 10 * 60 * 1000


def _load_or_create_key():
    global _KEY
    if _KEY is not None:
        return _KEY
    with _LOCK:
        if _KEY is not None:
            return _KEY
        if os.path.exists(KEY_PATH):
            with open(KEY_PATH, "rb") as fh:
                der = fh.read()
        else:
            key = ec.generate_private_key(ec.SECP384R1())
            der = key.private_bytes(Encoding.DER, PrivateFormat.PKCS8, NoEncryption())
            key_dir = os.path.dirname(os.path.abspath(KEY_PATH))
            os.makedirs(key_dir, mode=0o700, exist_ok=True)
            tmp = KEY_PATH + "." + uuid.uuid4().hex + ".tmp"
            try:
                fd = os.open(tmp, os.O_WRONLY | os.O_CREAT | os.O_EXCL, 0o600)
                with os.fdopen(fd, "wb") as fh:
                    fh.write(der)
                    fh.flush()
                    os.fsync(fh.fileno())
                os.replace(tmp, KEY_PATH)
            finally:
                if os.path.exists(tmp):
                    os.unlink(tmp)
        priv = load_der_private_key(der, None)
        spki = priv.public_key().public_bytes(Encoding.DER, PublicFormat.SubjectPublicKeyInfo)
        _KEY = {"priv": priv, "spki": spki, "kid": kid_of(spki), "pub": b64u(spki)}
        return _KEY


def _sign_eph(static_priv, eph_spki: bytes, exp_ms: int) -> str:
    msg = b"MSE-EPH-v1\x00" + eph_spki + struct.pack(">q", exp_ms)
    sig_der = static_priv.sign(msg, ec.ECDSA(hashes.SHA384()))
    return b64u(sig_der)


def _current_eph(static_key: dict) -> dict:
    """Return a valid rotating P-384 ephemeral key certified by the static key."""
    global _EPH, _PREV_EPH
    now = now_ms()
    with _LOCK:
        if _EPH is not None and _EPH["exp"] - now > EPH_REFRESH_MARGIN_MS:
            return _EPH
        eph_priv = ec.generate_private_key(ec.SECP384R1())
        eph_spki = eph_priv.public_key().public_bytes(Encoding.DER, PublicFormat.SubjectPublicKeyInfo)
        exp_ms = now + EPH_TTL_MS
        fresh = {
            "priv": eph_priv,
            "spki": eph_spki,
            "kid": kid_of(eph_spki),
            "pub": b64u(eph_spki),
            "exp": exp_ms,
            "sig": _sign_eph(static_key["priv"], eph_spki, exp_ms),
        }
        if _EPH is not None:
            _PREV_EPH = _EPH
        _EPH = fresh
        return _EPH


def pubkey_json() -> dict:
    k = _load_or_create_key()
    e = _current_eph(k)
    return {
        "v": 1,
        "suite": "MSE1-P384-HKDF-SHA384-AES256GCM",
        "kid": k["kid"],
        "pub": k["pub"],
        "eph": {
            "id": e["kid"],
            "pub": e["pub"],
            "exp": e["exp"],
            "sig": e["sig"],
        },
        "mode": "on",
        "session_ttl": SESSION_TTL,
        "max_skew_ms": MAX_SKEW_MS,
        "server_time": now_ms(),
    }


def _resolve_server_key(kid: str) -> dict | None:
    k = _load_or_create_key()
    with _LOCK:
        candidates = [_EPH, _PREV_EPH, k]
    for cand in candidates:
        if cand is not None and cand["kid"] == kid:
            return cand
    return None


def derive(kid: str, epk_spki: bytes, sid: str):
    k = _resolve_server_key(kid)
    if k is None:
        raise ValueError("MSE: unknown kid")
    if sid != sid_of(epk_spki):
        raise ValueError("MSE: sid does not match epk")
    peer = load_der_public_key(epk_spki)
    z = k["priv"].exchange(ec.ECDH(), peer)
    tx = hashlib.sha384(epk_spki + k["spki"]).digest()
    def expand(direction):
        info = b"MSE1/v1|" + direction.encode() + b"|" + kid.encode() + b"|" + tx
        return HKDF(algorithm=hashes.SHA384(), length=32, salt=None, info=info).derive(z)
    return expand("c2s"), expand("s2c")


def replay_guard(sid: str, seq: int):
    """Local in-memory replay window; official uses Redis SET NX PX(2*skew)."""
    key = (sid, seq)
    now = now_ms()
    with _LOCK:
        for old, ts in list(_CACHE.items()):
            if now - ts > MAX_SKEW_MS * 2:
                _CACHE.pop(old, None)
        if key in _CACHE:
            raise ValueError("MSE: replay")
        while len(_CACHE) >= MAX_REPLAY_CACHE:
            _CACHE.pop(next(iter(_CACHE)))
        _CACHE[key] = now


def _decode_header_envelope(headers, raw: bytes) -> bytes:
    """GET/HEAD cannot carry a body; mdo puts the sealed envelope in x-mse-q."""
    candidates = [k for k in headers if k.lower() == "x-mse-q"]
    if candidates:
        q = headers[candidates[0]].strip()
        return b64u_d(q)
    return raw


def unseal_request(headers, body: bytes, method: str, path: str):
    h = {k.lower(): v for k, v in headers.items()}
    version = h.get("x-mse-v")
    if version != "1":
        raise ValueError("MSE: unsupported x-mse-v")
    kid = h.get("x-mse-kid", "")
    epk = b64u_d(h.get("x-mse-epk", ""))
    sid = h.get("x-mse-sid", "")
    seq = int(h.get("x-mse-seq", "0"))
    ts = int(h.get("x-mse-ts", "0"))
    if abs(now_ms() - ts) > MAX_SKEW_MS:
        raise ValueError("MSE: timestamp skew")
    k_c2s, k_s2c = derive(kid, epk, sid)
    plaintext = open_(k_c2s, aad_req(sid, seq, ts, method, path), _decode_header_envelope(headers, body))
    replay_guard(sid, seq)
    inner = json.loads(plaintext.decode("utf-8"))
    return inner, {"sid": sid, "seq": seq, "k_s2c": k_s2c, "path": path,
                   "seal_stream": h.get("x-mse-stream") != "0"}


def seal_response(ctx, status: int, content_type: str, body: bytes):
    inner = {"s": status, "ct": content_type, "h": {}}
    if content_type.startswith("application/json"):
        try:
            inner["b"] = json.loads(body.decode("utf-8")) if body else None
        except Exception:
            inner["raw"] = b64u(body)
    elif body:
        inner["raw"] = b64u(body)
    plaintext = json.dumps(inner, ensure_ascii=False, separators=(",", ":")).encode()
    env = seal(ctx["k_s2c"], aad_res(ctx["sid"], ctx["seq"], ctx["path"]), plaintext)
    return 200, "application/mse-sealed", env, {"x-mse-sid": ctx["sid"], "x-mse-seq": str(ctx["seq"])}


def seal_sse_frame(ctx, frame: int, block: bytes):
    env = seal(ctx["k_s2c"], aad_sse(ctx["sid"], ctx["seq"], frame), block)
    return b"data: " + b64u(env).encode() + b"\n\n"


def seal_sse_eos(ctx, frame: int):
    return seal_sse_frame(ctx, frame, b'{"__mse_eos":true}')
