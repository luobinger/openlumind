#!/usr/bin/env python3
"""Audit the 0.14.31 client's `/api/*` surface against the local gateway routes.

Why this exists: the "shape masked by the catch-all" bug class (H-0025, H-0034,
H-0036) is exactly "the client calls an endpoint, it falls through to the generic
`{ok:true,local:true}` handler, and a field mismatch stays invisible". This tool
enumerates the endpoints the *bundle* mentions, guesses the call base from the
helper that precedes each literal (`ll`/`gw`/`RH` reach the local gateway; other
helpers reach external hosts such as skills.sh or the upstream), and diffs the
local ones against the gateway's explicit routes.

Two important caveats, on purpose:

* Static literals include definition sites and template fragments (`/api/keys/`,
  `/api/integrations/`), and endpoints can also be built from variables, so this
  scan both over- and under-reports. It is a *lead generator*, not the final
  word. The authoritative set is the captured runtime traffic, enforced by
  `recon/localapi2`.
* A local endpoint does NOT automatically need a handler. Optional cloud
  features (ads, remote-help remote-control, marketplace relays, data-policy
  tiers) may legitimately fall through to the catch-all *if the client degrades
  gracefully* — that is what ALLOWLIST records, each entry with a reason.

Usage
  python3 scripts/audit_client_endpoints.py            # human report
  python3 scripts/audit_client_endpoints.py --json     # machine readable
  python3 scripts/audit_client_endpoints.py --strict    # exit 1 if an
                                                       # unallowlisted local gap
Exit: 0 ok, 1 strict gap, 2 bundle/route source not found.
"""
from __future__ import annotations

import argparse
import glob
import json
import os
import re
import sys

HERE = os.path.dirname(os.path.abspath(__file__))
REPO = os.path.abspath(os.path.join(HERE, "..", ".."))

# Local-helper names (verified: /api/usage is an explicit gateway route and is
# called via RH(), which pins RH as a local-gateway fetch; ll()/'gw' are the
# tauri gateway invoke). Anything else is treated as external / unknown.
LOCAL_HELPERS = ("ll(", "['gw'](", ".gw(", "gw(", "RH(", "_0x29850c(")

# Local endpoints that are allowed to fall through to the catch-all, each with
# the reason it is safe. Removing an entry here or a route from the gateway will
# make --strict fail, so this doubles as the "deck of known tolerated fallbacks".
ALLOWLIST = {
    "/api/devices/call": "remote-control op; only sent when card.level/control != 'off' (local always off)",
    "/api/devices/poll": "remote-control long-poll; same gate as devices/call, dead locally",
    "/api/help/call": "drive a 'help' (remote) device; no grants locally so never reached",
    "/api/help/claim": "claim a help grant; no grants locally so never reached",
    "/api/ide/ads": "cloud ad slot; client normalizes via F6e() and shows no ad on empty/generic json",
    "/api/ide/ads/impression": "ad impression beacon; accept-and-drop is the honest local answer",
    "/api/integrations/": "provider repo list (cloud git integration); null/[] both handled (isArray? fallback)",
    "/api/open/relays": "marketplace relay catalog (cloud); fetchRelays degrades to empty on failure",
    "/api/public/data-tiers": "data-policy tiers; consumer bails when resp.uses is not an array (graceful)",
    "/api/byo/price-table": "BYO price table; consumer bails when resp.models is not an array; prices are cloud-derived",
}


def find_bundle():
    dist_env = os.environ.get("OPENLUMIND_DIST")
    dist_dir = dist_env if dist_env else os.path.join(REPO, "product", "app", "dist")
    hits = glob.glob(os.path.join(dist_dir, "assets", "main-*.js"))
    for h in sorted(hits, key=os.path.getsize, reverse=True):
        head = open(h, encoding="utf-8", errors="ignore").read(200_000)
        if "_0x5de526=_0x190a" in head:
            return h
    return max(hits, key=os.path.getsize) if hits else None


def _route_paths():
    paths = set()
    for rel in ("product/local_brain_gateway/local_api.py",
                "product/local_brain_gateway/gateway.py"):
        p = os.path.join(REPO, rel)
        if not os.path.exists(p):
            continue
        t = open(p, encoding="utf-8").read()
        for m in re.finditer(r'@(?:r|app)\.(?:get|post|put|delete|patch|api_route)\("(/[^"]+)"', t):
            paths.add(m.group(1))
    return paths


def _classify_base(pre: str) -> str:
    tail = pre[-45:]
    for h in LOCAL_HELPERS:
        if h in tail:
            return "local"
    return "other"


def _norm(v: str) -> str:
    p = v.split("?")[0]
    if p.endswith("/") and p.count("/") > 2:
        p = p[:-1]
    return p


def _handled(v: str, routes: set[str]) -> str | None:
    p = _norm(v)
    for r in routes:
        if r.startswith("/api/{") or r.startswith("/{"):
            continue
        base = r.split("{")[0]
        if p == r or p == r.rstrip("/") or (base.endswith("/") and p.startswith(base)):
            return r
    return None


def audit() -> dict:
    bundle = find_bundle()
    if not bundle:
        return {"error": "bundle not found"}
    src = open(bundle, encoding="utf-8", errors="ignore").read()
    routes = _route_paths()
    if not routes:
        return {"error": "no gateway routes found"}

    lits: dict[str, set[str]] = {}
    for m in re.finditer(r"['\"](/api/[^'\"`]*?)['\"`]", src):
        v = m.group(1)
        if "\\x" in v:
            continue
        pre = src[max(0, m.start() - 45):m.start()]
        lits.setdefault(v, set()).add(_classify_base(pre))

    local, other, handled, gaps, allow_hit = [], [], [], [], []
    for v in sorted(lits):
        if "local" not in lits[v]:
            other.append(v)
            continue
        local.append(v)
        h = _handled(v, routes)
        if h:
            handled.append((v, h))
        elif _norm(v) in {_norm(k) for k in ALLOWLIST} or v in ALLOWLIST:
            allow_hit.append(v)
        else:
            gaps.append(v)
    return {"bundle": os.path.relpath(bundle, REPO), "local": local, "other": other,
            "handled": handled, "allowlisted": allow_hit, "gaps": gaps,
            "allowlist": sorted(ALLOWLIST)}


def main(argv=None) -> int:
    ap = argparse.ArgumentParser(description=__doc__.split("\n")[0])
    ap.add_argument("--json", action="store_true")
    ap.add_argument("--strict", action="store_true")
    args = ap.parse_args(argv)
    r = audit()
    if "error" in r:
        print(r["error"], file=sys.stderr)
        return 2
    if args.json:
        print(json.dumps(r, ensure_ascii=False, indent=1))
    else:
        print(f"bundle: {r['bundle']}")
        print(f"local-gateway endpoints: {len(r['local'])}  "
              f"(handled {len(r['handled'])}, allowlisted {len(r['allowlisted'])}, gaps {len(r['gaps'])})")
        print("\n-- handled --")
        for v, h in r["handled"]:
            print(f"  OK   {v:34} -> {h}")
        print("\n-- allowlisted (tolerated fallback) --")
        for v in r["allowlisted"]:
            print(f"  TOL  {v:34} {ALLOWLIST.get(v, ALLOWLIST.get(_norm(v), ''))}")
        if r["gaps"]:
            print("\n-- GAPS (local endpoint, no handler, not allowlisted) --")
            for v in r["gaps"]:
                print(f"  GAP  {v}")
        else:
            print("\n-- GAPS -- none")
    if args.strict and r["gaps"]:
        return 1
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
