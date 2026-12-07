"""Guard: no local-gateway client endpoint may fall to the catch-all unrecorded.

`scripts/audit_client_endpoints.py` enumerates the bundle's `/api/*` surface,
guesses the call base from the preceding helper, and diffs the local ones against
the gateway routes. This test enforces the outcome:

1. Every local-gateway endpoint is either explicitly handled or on the committed
   ALLOWLIST (with a reason). A new local endpoint, or a dropped route, fails.
2. The ALLOWLIST is not stale: every allowlisted path must still appear in the
   client's local set, so we don't carry dead exemptions forever.
3. The endpoints the runtime capture proves are on the always-on path stay
   handled (devices / usage / me/profile), independent of the bundle scan.

Skips cleanly (and passes) when the bundle is absent — dist is gitignored, CI may
run without it.
"""
import os
import sys

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, os.path.join(HERE, "..", "..", "scripts"))

import audit_client_endpoints as A  # noqa: E402


class _ShrinkSkip(Exception):
    pass


def _audit():
    r = A.audit()
    if "error" in r:
        if os.environ.get("OPENLUMIND_OFFLINE_ALLOW_SHRINK") == "1":
            raise _ShrinkSkip("SKIP no bundle (dist not built)")
        raise AssertionError(f"{r['error']}; run prepare_dist.sh or set OPENLUMIND_OFFLINE_ALLOW_SHRINK=1")
    return r


def test_no_unallowlisted_local_gap():
    r = _audit()
    assert r["gaps"] == [], f"local endpoints with no explicit handler and no allowlist reason: {r['gaps']}"


def test_allowlist_not_stale():
    r = _audit()
    local_norm = {A._norm(v) for v in r["local"]}
    stale = [k for k in A.ALLOWLIST if A._norm(k) not in local_norm]
    assert not stale, f"allowlist entries no longer seen in client surface: {stale}"


def test_critical_surface_handled():
    r = _audit()
    handled = {v for v, _ in r["handled"]}
    for must in ("/api/devices", "/api/usage", "/api/me/profile"):
        assert any(must == h or A._norm(must) == A._norm(h) for h in handled), \
            f"runtime-critical endpoint {must} not explicitly handled"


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
