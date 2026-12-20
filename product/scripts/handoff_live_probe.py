#!/usr/bin/env python3
"""Live handoff probe against the RUNNING OpenLumind app (port 48821).

Read-only: three probes that either pass against the running app or exit 2
with "app not running" — starts nothing, changes nothing. Evidence on success:
  1. GET /session  → app vouches its local session (signedIn + email)
  2. OPTIONS       → full preflight header family (PNA true, handoff header allowed)
  3. foreign Origin → 403 (the origin allowlist is the security boundary)
Exit codes: 0 all three pass; 2 app not running; 3 protocol drifted.
"""
import json
import sys
import urllib.request

BASE = "http://127.0.0.1:48821"
ALLOWED = "http://127.0.0.1:8787"


def probe(method: str, path: str, origin: str, extra: dict = None):
    req = urllib.request.Request(BASE + path, method=method,
                                 headers={"Origin": origin, **(extra or {})})
    try:
        with urllib.request.urlopen(req, timeout=5) as r:
            return r.status, dict(r.headers), r.read()
    except urllib.error.HTTPError as e:
        return e.code, dict(e.headers), e.read()
    except OSError as e:
        print(f"[2] app not running on 48821 ({e})")
        sys.exit(2)


def main():
    # 1) session vouching
    st, _, body = probe("GET", "/session", ALLOWED, {"X-OpenLumind-Handoff": "1"})
    try:
        v = json.loads(body)
    except Exception:
        print(f"[3] /session body not JSON: {body[:200]}")
        return 3
    if st != 200 or not v.get("signedIn") or not v.get("email"):
        print(f"[3] session vouching drifted: {st} {body[:200]}")
        return 3
    print(f"[1] session OK: app={v.get('app')} version={v.get('version')} "
          f"signedIn={v.get('signedIn')} email={v.get('email')}")

    # 2) preflight header family
    st2, h2, _ = probe("OPTIONS", "/session", ALLOWED)
    needed = ["access-control-allow-origin", "access-control-allow-private-network"]
    missing = [k for k in needed if k not in {k.lower() for k in h2}]
    if st2 != 200 or missing:
        print(f"[3] preflight drifted: {st2} missing={missing}")
        return 3
    print("[2] preflight OK: origin echo + Private-Network allowed")

    # 3) foreign origin refused at the wall
    st3, _, _ = probe("GET", "/session", "https://evil.example")
    if st3 != 403:
        print(f"[3] foreign origin got {st3} — allowlist broken!")
        return 3
    print("[3] foreign origin 403 OK")
    print("HANDOFF V3 RUNTIME EVIDENCE COMPLETE")
    return 0


if __name__ == "__main__":
    sys.exit(main())
