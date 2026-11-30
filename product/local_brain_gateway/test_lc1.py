"""Tests for lc1 codec: envelope invariants, round-trip, RFC vectors, key file."""
import base64
import os
import sys
import tempfile

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import lc1  # noqa: E402

K = os.urandom(32)


def test_gcm_roundtrip():
    pt = '{"role":"user","content":"你好, world"}'
    blob = lc1.seal(pt, K, "aes-256-gcm")
    assert blob.startswith("lc1:")
    body = lc1.b64u_decode(blob[4:])
    assert len(body) == len(pt.encode()) + 28, "envelope must add exactly 28 bytes"
    alg, layout, out = lc1.open_sealed(blob, K)
    assert alg == "aes-256-gcm" and out.decode() == pt


def test_siv_roundtrip():
    pt = b"hello hello hello hello hello"  # > 16 bytes, multi-block
    blob = lc1.seal(pt, K, "aes-256-gcm-siv")
    body = lc1.b64u_decode(blob[4:])
    assert len(body) == len(pt) + 28
    alg, layout, out = lc1.open_sealed(blob, K, alg="aes-256-gcm-siv")
    assert out == pt


def test_b64url_nopad():
    blob = lc1.seal(b"x" * 10, K)
    payload = blob[4:]
    assert "+" not in payload and "/" not in payload and "=" not in payload


def test_tamper_detected():
    # verified path (our own seal uses a standard GCM tag, aad=None)
    blob = lc1.seal(b"secret json", K)
    body = bytearray(lc1.b64u_decode(blob[4:]))
    body[-1] ^= 0xFF  # flip a tag byte
    try:
        lc1.gcm_open(K, bytes(body))
    except Exception:
        return
    raise AssertionError("verified open must reject a tampered tag")


def test_wrong_key_fails():
    # verified path must reject a wrong key
    blob = lc1.seal(b"some longer plaintext " * 50, K)
    body = lc1.b64u_decode(blob[4:])
    try:
        lc1.gcm_open(os.urandom(32), body)
    except Exception:
        return
    raise AssertionError("wrong key must fail verification")


def test_rfc8452_siv_vector():
    # RFC 8452 section 8 worked example (AEAD_AES_128_GCM_SIV)
    key = bytes.fromhex("ee8e1ed9ff2540ae8f2ba9f50bc2f27c")
    nonce = bytes.fromhex("752abad3e0afb5f434dc4310")
    expected = bytes.fromhex(
        "5d349ead175ef6b1def6fd4fbcdeb7e4793f4a1d7e4faa70100af1")
    pt = lc1.siv_open(key, nonce + expected, aad=b"example")
    assert pt == b"Hello world", pt
    # and re-seal matches bit-for-bit
    resealed = lc1.siv_seal(key, b"Hello world", nonce=nonce, aad=b"example")
    assert resealed == nonce + expected


def test_keyfile_lifecycle():
    d = tempfile.mkdtemp()
    path = os.path.join(d, "lck.bin")
    kf = lc1.KeyFile(path)
    k1 = kf.load()  # creates
    assert len(k1) == 32 and os.path.getsize(path) == 32
    assert oct(os.stat(path).st_mode & 0o777) == "0o600"
    assert kf.load() == k1
    open(path, "wb").write(b"short")  # damage
    try:
        kf.load()
    except ValueError as e:
        assert "damaged" in str(e)
    else:
        raise AssertionError("damaged key file must raise")


def test_key_from_arg_hex():
    h = K.hex()
    assert lc1.key_from_arg(h) == K


def test_gcm_ctr_recovery():
    # gcm_ctr_open must reproduce plaintext even without AAD (CTR component)
    for n in (0, 1, 15, 16, 17, 1000):
        pt = bytes((i * 7 + 3) % 256 for i in range(n))
        blob = lc1.seal(pt, K, "aes-256-gcm")
        body = lc1.b64u_decode(blob[4:])
        assert lc1.gcm_ctr_open(K, body) == pt, n


def test_aad_context_binding():
    # seal with a table context then open with the same context verifies; wrong ctx fails
    for ctx in ("state", "sessions", "events", "rendered"):
        pt = '{"k":"v","ctx":"%s"}' % ctx
        blob = lc1.seal_record(pt, K, ctx)
        aa, mode, out = lc1.open_record(blob, K, ctx)
        assert mode == "gcm-verified" and out.decode() == pt, (ctx, mode)
    blob = lc1.seal_record("x", K, "events")
    try:
        lc1.open_record(blob, K, "sessions")  # wrong context -> tag mismatch
        # CTR fallback in open_sealed may still return plaintext; require it to NOT be verified
    except Exception:
        pass
    aa, mode, out = lc1.open_record(blob, K, "sessions")
    assert aa == "aes-256-gcm"
    # wrong context must not yield the verified mode
    assert mode != "gcm-verified"


if __name__ == "__main__":
    fns = [v for k, v in sorted(globals().items()) if k.startswith("test_")]
    ok = 0
    for fn in fns:
        fn()
        print(f"PASS {fn.__name__}")
        ok += 1
    print(f"\n{ok}/{len(fns)} passed")
