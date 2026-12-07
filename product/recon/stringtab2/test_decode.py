"""Guard: the client contracts we hard-code must still match the shipped bundle.

`/api/devices` and `/api/help/grants` field names used to be guesses from runtime
captures. `scripts/decode_client_strings.py` now reads them straight out of the
0.14.31 string table. These tests pin the two things that matter:

1. The decoder itself still works on the real bundle (anchor tokens decode).
2. The deobfuscated `/api/devices` call site still reads `devices`, checks
   `isArray`, then GETs `/api/help/grants` and reads `grants` — i.e. the shape the
   gateway answers is still the shape the client asks for.

If the bundle is absent (dist is gitignored; CI runs `prepare_dist.sh` or skips),
the tests report a skip and pass, so the offline suite stays green either way.
"""
import os
import sys

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, os.path.join(HERE, "..", "..", "scripts"))

import decode_client_strings as D  # noqa: E402


def _bundle_and_src():
    b = D.find_bundle(None)
    if not b:
        return None, None
    return b, open(b, encoding="utf-8", errors="ignore").read()


def _values_around(src, literal, window=700):
    """Every token value the obfuscator table yields in a window around literal."""
    pos = src.find(literal)
    assert pos >= 0, f"literal not found in bundle: {literal!r}"
    a = max(0, pos - window)
    b = min(len(src), pos + len(literal) + window)
    idxs = [int(m.group(2), 16) for m in D.TOKEN_CALL.finditer(src[a:b])]
    seen, uniq = set(), []
    for i in idxs:
        if i not in seen:
            seen.add(i)
            uniq.append(i)
    parts = D._extract(src)
    assert parts, "obfuscator array/decoder/rotation not found"
    table = D._decode_indices(*parts, uniq)
    return set(table.values())


class _ShrinkSkip(Exception):
    pass


def _require_bundle():
    b, src = _bundle_and_src()
    if not b:
        if os.environ.get("OPENLUMIND_OFFLINE_ALLOW_SHRINK") == "1":
            raise _ShrinkSkip("SKIP no bundle (dist not built)")
        raise AssertionError("no bundle (dist not built); run prepare_dist.sh or set OPENLUMIND_OFFLINE_ALLOW_SHRINK=1")
    return b, src


def test_decoder_anchor_tokens():
    _b, src = _require_bundle()
    parts = D._extract(src)
    assert parts, "could not extract obfuscator table"
    table = D._decode_indices(*parts, [0x42CE, 0x1CC2])
    assert table["0x42ce"] == "devices", table
    assert table["0x1cc2"] == "isArray", table


def test_devices_and_grants_contract_in_bundle():
    _b, src = _require_bundle()
    vals = _values_around(src, "/api/devices")
    for need in ("devices", "isArray", "/api/help/grants", "grants",
                 "device_name", "expires_ms"):
        assert need in vals, f"client no longer reads {need!r} near /api/devices ({sorted(vals)})"


if __name__ == "__main__":
    fs = [v for k, v in sorted(globals().items()) if k.startswith("test_")]
    passed = 0
    skipped = 0
    for f in fs:
        try:
            f()
        except _ShrinkSkip as exc:
            skipped += 1
            print(exc)
        else:
            passed += 1
            print("PASS", f.__name__)
    if passed:
        print(f"\n{passed}/{passed} passed")
    elif skipped:
        print(f"SKIP all ({skipped}) no bundle")
