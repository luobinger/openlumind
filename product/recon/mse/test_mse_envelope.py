"""Replays mse.rs envelope tests against the port (aad binding, version, tamper)."""
import os
import sys

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from mse_envelope import seal, open_, aad_req, aad_res, aad_sse, join_nul, FORMAT_VERSION  # noqa: E402

K = bytes([7]) * 32


def test_roundtrip_and_version_prefix():
    aad = aad_req("sid", 1, 1_700_000_000_000, "POST", "/api/me")
    env = seal(K, aad, b'{"x":1}')
    assert env[0] == FORMAT_VERSION
    assert open_(K, aad, env) == b'{"x":1}'


def test_aad_binds_method_and_path():
    env = seal(K, aad_req("s", 1, 1, "POST", "/api/redeem"), b"{}")
    for wrong in (aad_req("s", 1, 1, "POST", "/api/withdraw"),
                  aad_req("s", 1, 1, "GET", "/api/redeem"),
                  aad_req("s", 2, 1, "POST", "/api/redeem")):
        try:
            open_(K, wrong, env); raise AssertionError("wrong aad must fail")
        except ValueError:
            pass


def test_nul_separator_prevents_field_shifting():
    assert join_nul([b"a", b"12"]) != join_nul([b"a1", b"2"])


def test_tamper_and_bad_version():
    aad = aad_sse("sid", 7, 0)
    env = bytearray(seal(K, aad, b"data: {}\n\n"))
    env[-1] ^= 0xFF
    try:
        open_(K, aad, bytes(env)); raise AssertionError("tamper must fail")
    except ValueError:
        pass
    env2 = bytearray(seal(K, aad, b"x")); env2[0] = 9
    try:
        open_(K, aad, bytes(env2)); raise AssertionError("bad version must fail")
    except ValueError:
        pass


if __name__ == "__main__":
    fs = [v for k, v in sorted(globals().items()) if k.startswith("test_")]
    for f in fs:
        f(); print("PASS", f.__name__)
    print(f"\n{len(fs)}/{len(fs)} passed")
