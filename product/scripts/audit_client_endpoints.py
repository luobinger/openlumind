#!/usr/bin/env python3
"""Audit the 0.14.32 client's `/api/*` surface against the local gateway routes.

Why this exists: the "shape masked by the catch-all" bug class (H-0025, H-0034,
H-0036) is exactly "the client calls an endpoint, it falls through to the generic
`{ok:true,local:true}` handler, and a field mismatch stays invisible". This tool
enumerates the endpoints the *bundle* mentions (both plaintext literals and
obfuscator string-table entries adjacent to local gateway helpers), diffs them
against the gateway's explicit routes, and requires every remaining local call
to have an explicit graceful-degradation reason in `ALLOWLIST`.

Usage
  python3 scripts/audit_client_endpoints.py            # human report
  python3 scripts/audit_client_endpoints.py --json     # machine readable
  python3 scripts/audit_client_endpoints.py --strict    # exit 1 if an
                                                       # unallowlisted local gap
Exit: 0 ok, 1 strict gap, 2 bundle/route source not found.
"""
from __future__ import annotations

import argparse
import json
import os
import re
import sys

HERE = os.path.dirname(os.path.abspath(__file__))
REPO = os.path.abspath(os.path.join(HERE, "..", ".."))
if HERE not in sys.path:
    sys.path.insert(0, HERE)
import decode_client_strings as DCS  # noqa: E402

# Local-helper names / call prefixes verified against 0.14.32 main.deobf.js:
# - `uu(`: device / remote-help local gateway fetch
# - `IH(`: auth / profile / usage / skills / deep-link gateway fetch
# - `['gw'](` / `.gw(` / `gw(` / `ll(` / `RH(`: tauri/gateway bridge calls
# - `_0x1447a4(_0x247d61()+`: BYO/gateway helper for price-table/relays/me
LOCAL_HELPERS = (
    "ll(",
    "['gw'](",
    ".gw(",
    "gw(",
    "RH(",
    "uu(",
    "IH(",
    "_0x1447a4(_0x247d61()+",
)

# Local endpoints that are allowed to fall through to the catch-all, each with
# the reason it is safe. Removing an entry here or a route from the gateway will
# make --strict fail, so this doubles as the "deck of known tolerated fallbacks".
ALLOWLIST = {
    "/api/auth/": "cloud web auth action prefix; only triggered on interactive login submit and throws clean error",
    "/api/byo/price-table": "BYO price table; wrapped in try/catch and falls back to null when absent",
    "/api/byo/relay-stats": "BYO relay stats; .then(ok?json:null).catch(()=>null) degrades cleanly",
    "/api/byo/requests": "BYO relay request log; .then(ok?json:null).catch(()=>null) degrades cleanly",
    "/api/desktop/deep-link": "cloud deep-link handshake; wrapped in try/catch, local app uses native deep links",
    "/api/devices/": "cloud device management template (/api/devices/{id}); interactive device action only",
    "/api/devices/call": "remote-control op; only sent when card.level/control != 'off' (local always off)",
    "/api/devices/poll": "remote-control long-poll; same gate as devices/call, dead locally",
    "/api/devices/result": "remote-control result post; only sent in response to a devices/poll command",
    "/api/devices/wait": "remote-control waiter; only sent while remote-control session is active",
    "/api/help/call": "drive a 'help' (remote) device; no grants locally so never reached",
    "/api/help/cancel": "cancel remote-help offer; wrapped in try/catch and resets local offer state",
    "/api/help/claim": "claim a help grant; explicit user action, safe offline error",
    "/api/help/end": "end remote-help session; wrapped in try/catch and clears local grant state",
    "/api/help/offer": "create remote-help code; only reads resp.code on user trigger",
    "/api/help/wait": "remote-help long-poll waiter; only reached with active grant",
    "/api/ide/ads": "cloud ad slot; client normalizes response and shows no ad on empty/generic json",
    "/api/ide/ads/impression": "ad impression beacon; accept-and-drop is the honest local answer",
    "/api/integrations/": "provider repo list (cloud git integration); null/[] both handled (isArray fallback)",
    "/api/me/price-mode": "cloud subscription price-mode endpoint; explicit toggle only",
    "/api/me/work-profile": "cloud privacy/data-tier profile PUT; explicit toggle only",
    "/api/open/relays": "marketplace relay catalog (cloud); fetchRelays degrades to empty on failure",
    "/api/public/data-tiers": "data-policy tiers; consumer bails when resp.uses is not an array (graceful)",
}


def find_bundle():
    return DCS.find_bundle(None)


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
        if p == r or p == r.rstrip("/") or (base.endswith("/") and (p.startswith(base) or (p + "/") == base)):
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
    for m in re.finditer(r"['\"`](/api/[^'\"`]*?)['\"`]", src):
        v = m.group(1)
        if "\\x" in v:
            continue
        pre = src[max(0, m.start() - 45):m.start()]
        lits.setdefault(v, set()).add(_classify_base(pre))

    # In 0.14.32 many `/api/*` strings live in the obfuscator table. Decode the
    # unique token calls that sit immediately after a recognized local helper.
    parts = DCS._extract(src)
    if parts:
        tok_candidates: list[int] = []
        seen_tok: set[int] = set()
        tok_positions: list[str] = []
        for m in DCS.TOKEN_CALL.finditer(src):
            pre = src[max(0, m.start() - 45):m.start()]
            if _classify_base(pre) != "local":
                continue
            idx = int(m.group(2), 16)
            tok_positions.append("0x" + m.group(2)[2:].lower())
            if idx not in seen_tok:
                seen_tok.add(idx)
                tok_candidates.append(idx)
        if tok_candidates:
            decoded = DCS._decode_indices(*parts, tok_candidates)
            for key in tok_positions:
                val = decoded.get(key)
                if isinstance(val, str) and val.startswith("/api/"):
                    lits.setdefault(val, set()).add("local")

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
